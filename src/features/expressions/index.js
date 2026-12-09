import { isWceFeatureEnabled } from '../../core/wce-compat.js';
import { hscExpressionGroups } from '../../core/hsc-compat.js';
import { resolvePoseConflicts, activeStepIndex, isEventActive, prepareExpressionEvent } from './calculations.js';
import { createSocketBinding } from '../../core/lifecycle.js';
import { createHook } from '../../core/hooks.js';
import { observeResponsive, responsiveOwns } from '../../core/responsive-compat.js';
// ════════════════════════════════════════════════════════════════════════════
// 自動慾望表情（autoArousalExpression）＋ 活動表示（activityExpressions）
// 移植自 WCE automaticExpressions.js（資料表見 expressions-data.js）
//
// animationEngine 是總開關，且必須存在：引擎一旦運作就會接管整張臉 ——
// CharacterSetFacialExpression 被改導進佇列（鉤子不呼叫 next），BC 的函式本體
// 從此不再執行，連 BC 自己的表情面板都只能透過佇列生效。這種程度的接管必須由
// 使用者明示同意，故預設關閉；上述兩項功能只在它開啟時可用，各自控制自己的
// 事件類型（見 pushEvent）。
// （曾為「簡化」而砍掉此開關，導致只勾活動表示就整臉被鎖死，勿再移除。）
// 未移植：/r、/anim、/pose 指令（依需求排除）。
//
// 機制：
//   • 所有表情/姿勢變化都進一個佇列，每筆有 優先權 + 持續時間
//   • 每 250ms 掃佇列算出「此刻該是什麼表情/姿勢」，比對目前狀態後才送出變更
//   • 玩家手動改的表情會記成 MANUAL_OVERRIDE 事件，不會被自動表情蓋掉
//   • 姿勢與表情綁在一起（活動事件可同時帶 Poses），故姿勢引擎一併移植
//
// 與其他模組共存 —— 本檔的核心難題，改動前務必讀懂：
//   接管 CharacterSetFacialExpression 會同時砍斷兩條別人賴以維生的路徑，
//   因為鉤子不呼叫 next，BC 的函式本體從此不執行：
//     1. 鉤子鏈：排在我們後面的模組再也收不到通知     → ENGINE_HOOK_PRIORITY
//     2. BC 本體內的 Eyes → Eyes2 遞迴：只剩單眼會被通知 → 見 CharacterSetFacialExpression 鉤子
//     3. 引擎自己的套用走 setExpression，根本不經過該函式 → notifyMods()
//   三者缺一，靠鉤子鏡射自家群組的模組（如「服装拓展」的 左眼_Luzi/右眼_Luzi）
//   就會壞掉，且症狀各不相同（全不動 / 只動一眼 / 只有手動能動）。
//   WCE 這三項全錯，開了 animationEngine 就會鎖死這類模組的眼睛，別拿它當標準。
// ════════════════════════════════════════════════════════════════════════════

import { getFeature } from '../../core/feature-settings.js';
import { deepCopy } from '../../core/util.js';
import { ArousalExpressionStages, EventExpressions, ActivityTriggers } from './data.js';
import { echoExpressionEvent } from './qol-rules.js';
import { reactionEvent } from './reactions.js';
import { LOG } from '../../core/constants.js';
import { reportOnce } from '../../core/diagnostics.js';


const AROUSAL_EVT = 'AutomatedByArousal';
const DEFAULT_EVT = 'DEFAULT';
const GAME_TIMED_EVT = 'GameTimer';
const MANUAL_EVT = 'ManualOverride';
const POST_ORGASM_EVT = 'PostOrgasm';

const MODIFIER_MAP = Object.freeze({ Blush: [null, 'Low', 'Medium', 'High', 'VeryHigh', 'Extreme'] });

// 引擎的表情／姿勢鉤子專用優先權：務必排在所有模組之後。
//
// ModSDK 依優先權由大到小串接鉤子，而這些鉤子在引擎開啟時「不呼叫 next」——
// 排在我們後面的模組會一個都跑不到。其他模組正是靠掛在這些函式上做自己的事，
// 例如「服装拓展」把 Eyes 的表情鏡射到它自己新增的 左眼_Luzi / 右眼_Luzi 群組。
// WCE 用 OverrideBehaviour(10) 搶在最前面，實測 hookedByMods 為
// ['WCE', 'LSCG', '服装拓展'] —— 它把後兩者活活餓死，開了 animationEngine 後
// 模組的眼睛就不會動。這是 WCE 的缺陷，不要對齊它。
// 我們終止呼叫鏈，就必須讓所有人先跑完；負值確保排在最末端（BC 本體仍在我們之後）。
const ENGINE_HOOK_PRIORITY = -100;
// 手動表情的步驟優先權。帶 Timer 的 CharacterSetFacialExpression（BC 原生活動表情都走這條）要能壓過
// 顏文字的 HOLD_PRIORITY(100)；沒帶 Timer 的是持續性手動基準，維持最低，由顏文字／活動覆蓋。
// 注意：任何帶 Timer 的呼叫（含其他模組）都會套用 TIMED_MANUAL_PRIORITY，並壓過優先權 ≤200 的 LCE 活動事件。
export const TIMED_MANUAL_PRIORITY = 200;
export const DEFAULT_MANUAL_PRIORITY = 1;
// BC 內建的表情部位（＝WCE 的 faceComponents）。當保底用，實際清單見 faceComponents()。
const BASE_FACE_COMPONENTS = ['Eyes', 'Eyes2', 'Eyebrows', 'Mouth', 'Fluids', 'Emoticon', 'Blush', 'Pussy'];

/**
 * 本角色實際可用的表情部位 = 內建清單 ∪ 身上所有帶 AllowExpression 的群組。
 *
 * 不寫死的理由：模組會自己新增帶 AllowExpression 的群組（如「服装拓展」的
 * 左眼_Luzi / 右眼_Luzi，資產名「眼睛6」），而 BC 的表情面板是列出所有這種群組。
 * 只要有任何一通 CharacterSetFacialExpression 帶著這種群組名進到我們的鉤子，
 * 引擎開著時就會被吃進佇列（鉤子不呼叫 next）—— 套用迴圈若只認寫死的 8 個部位，
 * 它就永遠寫不回去，表情進得去出不來。凡是進得了佇列的部位，都必須出得來。
 * （WCE 寫死同一份清單，此處是刻意的分歧，勿改回。）
 */
export function faceComponents() {
    const found = new Set(BASE_FACE_COMPONENTS);
    for (const a of Player.Appearance ?? []) {
        const g = a.Asset?.Group;
        if (g?.AllowExpression?.length) found.add(g.Name);
    }
    return [...found];
}
const POSE_CATEGORIES = {
    BodyFull: { Conflicts: ['BodyUpper', 'BodyLower', 'BodyAddon'] },
    BodyUpper: { Conflicts: ['BodyFull'] },
    BodyLower: { Conflicts: ['BodyFull', 'BodyAddon'] },
};
const DIR = { None: 0, Down: 1, Up: 2 };

const queue = [];
const pendingSettle = new Set();
const manualComponents = {};
// If installed during hypnosis, the visible face is not the underlying baseline.
const pendingHscBaseline = new Set();
// broadcast[t] = 引擎「上一次真的送給伺服器」的表情值（見 customArousalExpression 末尾的對外校正）。
// 用來偵測「本地被引擎以外的路徑改掉、但沒補送」造成的 self/others 表情不同步。
const broadcast = {};
// lastSentAt[t] = 該部位上次真的送出 ChatRoomCharacterExpressionUpdate 的時間。
// 引擎每 250ms 會把同一張臉重算重套（部分服裝拓展會每 tick 洗掉底層表情，逼引擎重來），
// 若每次都送就是 4 發/秒 → 灌爆 socket、斷線重連。這裡加「值變了立刻送、沒變則最多每
// EXPR_KEEPALIVE_MS 補送一次」的節流：既大幅降頻，又持續餵 echo 服裝拓展的鏡射（它靠這發
// 訊息把 Eyes 複製到自家群組，全停會讓鏡射的臉凍在預設）。
const lastSentAt = {};
const EXPR_KEEPALIVE_MS = 1000;   // 同值最短補送間隔；echo 鏡射在兩次補送間會自行持住
// 伺服器端被別人改掉的群組（見 sendOwn / installExpressionIntegration 的 ServerSend 鉤子）。
// 引擎只在「本機值有變」時才送封包；若別的模組直接對伺服器送了一發舊值（不經過 CharacterSetFacialExpression），
// 本機會被引擎改回正確、伺服器卻停在舊值 —— 自己看正常、別人看到一瞬間就復原。這裡記下被弄髒的群組，
// 引擎每一輪把「目前本機值」補送一次，讓伺服器收斂回本機。
const staleOnServer = new Set();
const lastResyncAt = {};
// lastAppliedId[t] = 引擎最後一次寫進模組群組（非內建部位）的事件 Id，見 customArousalExpression。
const lastAppliedId = {};
const RESYNC_MIN_MS = 400;   // 同一群組最短重送間隔：兩個模組互相覆寫時不致灌爆 socket
let sendingOwn = false;      // 引擎自己的封包不可被當成「別人送的」

/** 引擎送表情封包的唯一出口：標記為自家封包，並登記「伺服器現在是這個值」。 */
function sendExpression(group, value) {
    sendingOwn = true;
    try {
        ServerSend('ChatRoomCharacterExpressionUpdate', {
            Name: value ?? null, Group: group,
            Appearance: ServerAppearanceBundle(Player.Appearance),
        });
    } finally { sendingOwn = false; }
    broadcast[group] = value ?? null;
    lastSentAt[group] = Date.now();
    staleOnServer.delete(group);
}

let lastUniqueId = 0;
let lastOrgasm = 0, orgasmCount = 0;
let PreviousArousal = null;
let PreviousDirection = DIR.Up;
let engineStarted = false;   // 進過聊天室、250ms 迴圈已在跑（canUseExpressionEngine 用）
let notifying = false;       // 引擎正在通知其他模組，此時鉤子必須放行（見 notifyMods）

// ───────────────────────── 小工具 ─────────────────────────
const newUniqueId = () => (lastUniqueId = (lastUniqueId + 1) % (Number.MAX_SAFE_INTEGER - 1));
const isString = (s) => typeof s === 'string';
const isCharacter = (c) => !!c && typeof c === 'object' && typeof c.MemberNumber !== 'undefined';
const mustNum = (v, d = 0) => (typeof v === 'number' && !isNaN(v) ? v : d);

/**
 * 引擎是否運作。兩個條件缺一不可：
 *   1. 使用者開了總開關 —— 沒開就完全不碰 BC 的表情系統。
 *   2. 引擎真的啟動了（已進過聊天室）—— 否則鉤子會吞掉表情變更卻沒有引擎能套用，
 *      表情就這樣憑空消失。未啟動時一律讓 BC 走自己的原生路徑。
 */
const anotherEngineOwnsExpressions = () =>
    responsiveOwns('expressions') || isWceFeatureEnabled('animationEngine');
export const canUseExpressionEngine = () => engineStarted
    && Array.isArray(globalThis.Player?.Appearance)
    && !!globalThis.Player?.AppearanceLayers
    && !!globalThis.Player?.ArousalSettings
    && !!getFeature('animationEngine')
    && !anotherEngineOwnsExpressions();

const hook = createHook('expressions');

/** 取得某部位目前的表情。 */
function expression(t) {
    const p = Player.Appearance.find(a => a.Asset.Group.Name === t)?.Property ?? null;
    return [p?.Expression || null, !p?.RemoveTimer];
}

function setExpression(t, n, color) {
    if (!n) n = null;
    for (const a of Player.Appearance) {
        if (a.Asset.Group.Name !== t) continue;
        if (!a.Property) a.Property = {};
        a.Property.Expression = n;
        if (color) a.Color = Array.isArray(color) ? color : [color];
        break;
    }
}

/**
 * 引擎套用完表情後，通知其他掛在 CharacterSetFacialExpression 上的模組。
 *
 * 引擎是直接寫 Player.Appearance（setExpression），不經過 CharacterSetFacialExpression，
 * 所以像「服装拓展」那種靠鉤子把 Eyes 鏡射到自家群組（左眼_Luzi/右眼_Luzi）的模組
 * 完全收不到通知 —— 手動點面板會動，但打屁股之類由引擎驅動的表情就不會鏡射。
 * 這裡補一通完整的鉤子鏈呼叫；notifying 期間我們自己的鉤子會放行（否則引擎的每個
 * 表情都會被自己當成手動覆寫再推回佇列，變成無窮迴圈）。
 *
 * 必須在 setExpression 之後呼叫：Property 已是目標值，BC 本體會在
 * `item.Property.Expression == Expression` 早退而不重複刷新，但排在我們前面的
 * 模組鉤子早已跑完 —— 通知到了，副作用是零。
 */
function notifyMods(t, expression, color) {
    if (notifying) return;
    notifying = true;
    try { CharacterSetFacialExpression(Player, t, expression, undefined, color); }
    catch (e) { console.warn(LOG, '通知其他模組表情變更失敗:', t, e); }
    finally { notifying = false; }
}

const getPoseCategory = (pose) => PoseFemale3DCG.find(a => a.Name === pose)?.Category;
const isStringOrStringArray = (v) => isString(v) || (Array.isArray(v) && v.every(isString));

/** 伺服器同步回來的姿勢 → 套進佇列（清掉舊的手動姿勢再重設）。 */
function setPoses(poses) {
    poses = poses.filter(p => p).map(p => p.toLowerCase());
    queue.forEach(e => {
        if (e.Type === MANUAL_EVT) {
            e.Poses = [];
        } else if (e.Poses?.length > 0) {
            e.Poses.forEach(p => {
                if (p.Pose.length === 0) return;
                if (typeof p.Pose[0] === 'string') return;
                p.Pose = p.Pose.filter(pp => !!getPoseCategory(pp));
            });
        }
    });
    const poseNames = PoseFemale3DCG.filter(p => poses.includes(p.Name.toLowerCase())).map(p => p.Name);
    for (const poseName of poseNames) PoseSetActive(Player, poseName, false);
}

/** BCX 規則查詢（沒裝 BCX 就當作沒有規則）。 */
/**
 * 查 BCX 規則狀態。沒有 BCX（或它沒有這個 API）回傳 null = 沒有規則。
 * 查詢本身拋錯時不能當成「沒有規則」：那會讓一個壞掉的 BCX 默默放行被規則禁止的表情，
 * 所以 fail-closed —— 視為規則生效（跳過受規則限制的項目），並回報一次。
 */
export function bcxRule(name) {
    const api = typeof window === 'undefined' ? undefined : window.bcx;
    if (typeof api?.getRuleState !== 'function') return null;
    try { return api.getRuleState(name) ?? null; }
    catch (e) {
        reportOnce('BCX rule lookup (treated as enforced)', e);
        return { isEnforced: true, lookupFailed: true };
    }
}

// ───────────────────────── 佇列 ─────────────────────────
export function pushEvent(evt) {
    if (anotherEngineOwnsExpressions()) { queue.length = 0; pendingSettle.clear(); return; }
    if (!evt) return;
    // 依事件來源套用各自的功能開關。
    switch (evt.Type) {
        case 'LceEmoticon':
            if (!getFeature('chatEmoticons')) return;
            break;
        case 'LcePetsuit':
            if (!getFeature('petsuitAnimation')) return;
            break;
        case 'LceEchoActivity':
            if (!getFeature('activityExpressions')) return;
            break;
        case AROUSAL_EVT:
        case POST_ORGASM_EVT:
            if (!getFeature('autoArousalExpression')) return;
            break;
        case GAME_TIMED_EVT:
        case MANUAL_EVT:
            break;   // 手動覆寫一律接受
        default:
            if (!getFeature('activityExpressions')) return;
    }

    const event = prepareExpressionEvent(evt, Date.now(), newUniqueId);
    // Hypnosis owns these groups until its own effect stack releases them.
    // Filter after eye expansion; never replay suppressed events after hypnosis ends.
    for (const group of hscExpressionGroups()) delete event.Expression?.[group];
    if (!Object.keys(event.Expression || {}).length && !event.Poses?.length) return;
    queue.push(event);
}

export function cancelExpressionEvent(type) {
    for (let i = queue.length - 1; i >= 0; i--) if (queue[i].Type === type) queue.splice(i, 1);
}

/** 目前玩家某個臉部群組的表情（沒有則 null）。 */
export const readFace = (group) => (globalThis.Player ? expression(group)[0] : null);

function isGroupControlled(group, now = Date.now()) {
    return queue.some(e => {
        if (e.Type === AROUSAL_EVT || e.Type === DEFAULT_EVT) return false;
        if (!isEventActive(e, now)) return false;
        const steps = e.Expression?.[group];
        if (!steps?.length) return false;
        const i = activeStepIndex(steps, now - (e.At ?? 0));
        if (i < 0) return false;
        const step = steps[i];
        if (step.Skip) return false;
        return step.Duration > 0 || e.Duration > 0;
    });
}

/**
 * 臨時表情結束、引擎收回後，把這些群組的「最終值」補送給伺服器一次，並記成已同步。
 * 引擎只在本地值改變時才送；那一發若被伺服器丟掉，別人（以及重新整理後的自己）
 * 會一直停在臨時表情。這裡不改本地的臉，只負責讓伺服器收斂到本地。
 */
export function settleFace(groups) {
    if (anotherEngineOwnsExpressions() || !globalThis.Player) return;
    const now = Date.now();
    for (const group of groups) {
        if (hscExpressionGroups().has(group)) continue;
        if (isGroupControlled(group, now)) {
            pendingSettle.add(group);
            continue;
        }
        sendExpression(group, expression(group)[0]);
    }
}

export function restoreQolPose(pose) {
    if (anotherEngineOwnsExpressions() || !globalThis.Player) return;
    pushEvent({ Type: MANUAL_EVT, Duration: -1, Poses: [{ Pose: pose, Duration: -1 }] });
}

function resetExpressionQueue(types, skippedTypes = []) {
    Player.ExpressionQueue = [];
    pendingSettle.clear();
    queue.push(...queue.splice(0).map(e => {
        if (types.includes(e.Type) || (e.Duration <= 0 && e.Type !== AROUSAL_EVT && !skippedTypes.includes(e.Type))) {
            delete e.Expression;
        }
        return e;
    }));
    if (types.includes(MANUAL_EVT)) {
        for (const k of Object.keys(manualComponents)) delete manualComponents[k];
    } else {
        pushEvent({
            Type: MANUAL_EVT, Duration: -1,
            Expression: Object.entries(manualComponents).reduce((a, [k, v]) => { a[k] = [{ Expression: v }]; return a; }, {}),
        });
    }
}

// ───────────────────────── 活動觸發 ─────────────────────────
const dictHasPlayerTarget = (dict) =>
    dict?.some(t => t && 'TargetCharacter' in t && t.TargetCharacter === Player.MemberNumber) || false;

/**
 * 診斷用：在 console 執行 `Liko.LCE.debugExpressions(true)` 就會把
 * 「收到什麼活動訊息 / 有沒有配到觸發 / 最後套用了什麼表情」全部印出來。
 * 預設關閉，不影響效能。
 */
let debugOn = false;
export function debugExpressions(on = true) {
    debugOn = !!on;
    console.info(LOG, `表情診斷 ${debugOn ? '開啟' : '關閉'}`);
    return debugOn;
}
const dbg = (...a) => { if (debugOn) console.info(LOG, '[expr]', ...a); };

/**
 * 診斷用：目前佇列快照（深拷貝，改它不會影響引擎）。
 * 表情不如預期時，先看事件到底有沒有進來、優先權與剩餘時間各是多少。
 */
export const getExpressionQueue = () => deepCopy(queue);

/**
 * 診斷用：本檔所有鉤子的實際執行順序（ModSDK 依優先權由大到小排序，此陣列即執行順序）。
 *
 * 這是與其他模組衝突時的第一個該看的地方 —— 我們的鉤子會終止呼叫鏈，
 * 'Liko - LCE' 必須排在最後，否則排在我們後面的模組全部收不到通知。
 * 排錯的症狀是「BC 內建的臉會動、模組加的臉不動」（見檔頭「與其他模組共存」）。
 */
export function getExpressionHookOrder() {
    const info = bcModSdk.getPatchingInfo();
    return ['CharacterSetFacialExpression', 'CharacterSetActivePose', 'PoseSetActive']
        .reduce((a, fn) => { a[fn] = info.get(fn)?.hookedByMods ?? []; return a; }, {});
}

/** 收到聊天/活動訊息 → 比對觸發表 → 推送對應表情事件。 */
function handleChatMessage(data) {
    if (debugOn && (data?.Type === 'Activity' || data?.Type === 'Action')) {
        dbg('收到', data.Type, data.Content, 'Dictionary=', data.Dictionary);
    }
    if (!getFeature('activityExpressions')) { dbg('activityExpressions 關閉，略過'); return; }
    let matched = false;
    activityTriggers:
    for (const trigger of ActivityTriggers) {
        if (trigger.Type !== data.Type) continue;
        for (const matcher of trigger.Matchers) {
            if (!matcher.Tester.test(data.Content)) continue;
            dbg(`Tester 命中 ${trigger.Event}（${matcher.Tester}）`);
            if (matcher.Criteria) {
                if (matcher.Criteria.SenderIsPlayer && data.Sender !== Player.MemberNumber) { dbg('  ✗ SenderIsPlayer 不符'); continue; }
                if (matcher.Criteria.TargetIsPlayer && !dictHasPlayerTarget(data.Dictionary)) { dbg('  ✗ TargetIsPlayer 不符'); continue; }
                if (matcher.Criteria.DictionaryMatchers
                    && !matcher.Criteria.DictionaryMatchers.some(m => data.Dictionary?.find(t => Object.keys(m).every(k => m[k] === t[k])))) { dbg('  ✗ DictionaryMatchers 不符'); continue; }
                dbg(`  ✓ 推送事件 ${trigger.Event}`, EventExpressions[trigger.Event]);
                pushEvent(EventExpressions[trigger.Event]);
                matched = true;
            } else if (data.Sender === Player.MemberNumber || dictHasPlayerTarget(data.Dictionary)) {
                dbg(`  ✓ 推送事件 ${trigger.Event}`, EventExpressions[trigger.Event]);
                pushEvent(EventExpressions[trigger.Event]);
                matched = true;
                break activityTriggers;
            } else {
                dbg('  ✗ 玩家既不是發送者也不是目標');
            }
        }
    }
    if (!matched) {
        // 反應規則表優先（含 BC 原生活動，例如被舔耳朵）；沒命中再走 Echo 自訂活動的對應。
        const event = reactionEvent(data, Player.MemberNumber) ?? echoExpressionEvent(data, Player.MemberNumber);
        if (event && EventExpressions[event]) {
            const reaction = deepCopy(EventExpressions[event]);
            reaction.Type = 'LceEchoActivity';
            if (reaction.Duration < 0) reaction.Duration = 4000;
            for (const steps of Object.values(reaction.Expression || {})) {
                for (const step of steps) if (step.Duration < 0) step.Duration = reaction.Duration;
            }
            pushEvent(reaction);
        }
    }
}

// ───────────────────────── 主引擎 ─────────────────────────
function customArousalExpression() {
    if (!getFeature('chatEmoticons')) cancelExpressionEvent('LceEmoticon');
    if (!getFeature('petsuitAnimation')) cancelExpressionEvent('LcePetsuit');
    if (!getFeature('activityExpressions')) cancelExpressionEvent('LceEchoActivity');
    if (!canUseExpressionEngine() || !Player?.AppearanceLayers || !Player.ArousalSettings) return;
    if (!PreviousArousal) PreviousArousal = { ...Player.ArousalSettings };

    const faceParts = faceComponents();
    const protectedGroups = hscExpressionGroups();
    for (const group of pendingHscBaseline) {
        if (protectedGroups.has(group)) continue;
        pushEvent({ Type: MANUAL_EVT, Duration: -1,
            Expression: { [group]: [{ Expression: expression(group)[0], Duration: -1 }] } });
        pendingHscBaseline.delete(group);
    }

    // 我們自己管理計時，清掉 BC 的移除計時器。
    // 只碰內建部位：模組新增的表情群組由該模組自己維護，它的計時器不歸我們管。
    for (const item of Player.Appearance) {
        if (BASE_FACE_COMPONENTS.includes(item.Asset.Group.Name)
            && !protectedGroups.has(item.Asset.Group.Name) && item.Property?.RemoveTimer) {
            delete item.Property.RemoveTimer;
        }
    }

    Player.ArousalSettings.AffectExpression = false;   // 取代 BC 原生的慾望表情

    const oCount = Player.ArousalSettings.OrgasmCount ?? 0;
    if (orgasmCount < oCount) orgasmCount = oCount;
    else if (orgasmCount > oCount) { Player.ArousalSettings.OrgasmCount = orgasmCount; ActivityChatRoomArousalSync(Player); }

    // 表情為空不代表使用者要求清空事件。手動事件尚未套用時，臉也可能仍是預設。
    // 清除操作由明確的 null 表情事件處理，不依目前外觀丟棄剛入列的事件。

    const arousal = Player.ArousalSettings.Progress;
    let direction = PreviousDirection;
    if (arousal < PreviousArousal.Progress) direction = DIR.Down;
    else if (arousal > PreviousArousal.Progress) direction = DIR.Up;
    PreviousDirection = direction;

    /** 高潮後短時間內把表情往上拉（最多拉到慾望 90 的表情）。 */
    function lastOrgasmAdjustment() {
        const maxArousal = 90, maxBoost = 30;
        const orgasms = Player.ArousalSettings?.OrgasmCount || 0;
        const boostDuration = Math.min(300, 60 + orgasms * 5);
        const since = ((Date.now() - lastOrgasm) / 10000) | 0;
        if (since > boostDuration) return 0;
        return Math.min(Math.max(0, maxArousal - arousal), (maxBoost * (boostDuration - since)) / boostDuration);
    }

    // 高潮 → 推送 PostOrgasm 事件
    const ORGASM_RECOVERY = 2;
    if (PreviousArousal.OrgasmStage !== ORGASM_RECOVERY && Player.ArousalSettings.OrgasmStage === ORGASM_RECOVERY
        && !queue.some(a => a.Type === POST_ORGASM_EVT)) {
        pushEvent(EventExpressions.PostOrgasm);
        lastOrgasm = Date.now();
    }

    const desiredExpression = {};
    let desiredPose = {};
    const nextExpression = {};

    const trySetNext = (e, exp, next, t) => {
        const priority = exp.Priority || next.Priority || 0;
        if (!nextExpression[t] || (nextExpression[t].Priority ?? 0) <= priority) {
            nextExpression[t] = { Id: exp.Id, Expression: e, Duration: exp.Duration, Priority: priority, Color: exp.Color };
        }
    };

    // 同一輪以同一個時間點仲裁所有部位。
    const frameTime = Date.now();
    // 掃佇列，算出此刻每個部位該是什麼
    for (let j = 0; j < queue.length; j++) {
        const next = queue[j];
        const at = next.At ?? 0;
        let active = false;

        if (isEventActive(next, frameTime)) {
            const expr = next.Expression ?? {};
            for (const t of Object.keys(expr)) {
                const i = activeStepIndex(expr[t], frameTime - at);
                if (i >= 0) {
                    const exp = expr[t][i];
                    active = true;
                    if (!exp.Skip) {
                        if (exp.ExpressionModifier && t in MODIFIER_MAP) {
                            const [current] = expression(t);
                            if (!exp.Applied) {
                                let idx = MODIFIER_MAP[t].indexOf(current) + exp.ExpressionModifier;
                                idx = Math.max(0, Math.min(MODIFIER_MAP[t].length - 1, idx));
                                trySetNext(MODIFIER_MAP[t][idx], exp, next, t);
                                queue[j].Expression[t][i].Applied = true;
                            } else {
                                trySetNext(current, exp, next, t);   // 佔住優先權但不改變
                            }
                        } else {
                            trySetNext(exp.Expression ?? null, exp, next, t);
                        }
                    }
                }
            }

            if (next.Poses?.length) {
                const index = activeStepIndex(next.Poses, frameTime - at);
                if (index >= 0) {
                    const pose = next.Poses[index];
                    active = true;
                    for (const p of pose.Pose) {
                        const priority = pose.Priority || next.Priority || 0;
                        const category = getPoseCategory(p);
                        if (!category) continue;
                        if (!pose.Id) pose.Id = newUniqueId();
                        if (!desiredPose[category] || desiredPose[category].Priority <= priority) {
                            desiredPose[category] = { Id: pose.Id, Pose: p, Category: category, Duration: pose.Duration, Priority: priority, Type: next.Type };
                        }
                    }
                }
            }
        }

        if (!active) {
            const last = queue.splice(j, 1);
            j--;
            if (!getFeature('autoArousalExpression') && last.length > 0 && last[0].Expression) {
                for (const t of Object.keys(last[0].Expression)) {
                    trySetNext(null, { Duration: -1 }, { Priority: 0, Type: DEFAULT_EVT, Duration: 500 }, t);
                }
            }
        }
    }

    // 回收已被更高優先權取代的項目
    for (let j = 0; j < queue.length; j++) {
        const qExpr = queue[j].Expression;
        const qPoses = queue[j].Poses;
        if (qExpr) {
            for (const t of Object.keys(qExpr)) {
                if (!nextExpression[t] || nextExpression[t].Duration > 0) continue;
                const nextId = mustNum(nextExpression[t].Id), nextPriority = mustNum(nextExpression[t].Priority, 0);
                for (let i = 0; i < qExpr[t].length; i++) {
                    const exp = qExpr[t][i];
                    if (exp.Duration < 0 && (mustNum(exp.Id) < nextId || mustNum(exp.Priority, 0) < nextPriority)) {
                        qExpr[t].splice(i, 1); i--;
                    }
                }
                if (qExpr[t].length === 0) delete qExpr[t];
            }
        }
        if (qPoses) {
            for (let k = 0; k < qPoses.length; k++) {
                const pose = qPoses[k];
                const newerInfinite = pose.Pose.every(p => {
                    const c = getPoseCategory(p);
                    return !!c && desiredPose[c]?.Duration < 0 && desiredPose[c]?.Id > mustNum(pose.Id)
                        && (desiredPose[c]?.Type === MANUAL_EVT || queue[j].Type !== MANUAL_EVT);
                });
                if (pose.Duration < 0 && newerInfinite) { qPoses.splice(k, 1); k--; }
            }
        }
        if (Object.keys(queue[j].Expression || {}).length === 0 && !queue[j].Poses?.length) { queue.splice(j, 1); j--; }
    }

    let needsRefresh = false;

    // 慾望 → 表情分級
    const adjustedArousal = arousal + lastOrgasmAdjustment();
    outer:
    for (const t of Object.keys(ArousalExpressionStages)) {
        if (protectedGroups.has(t)) continue;
        const [exp] = expression(t);
        let chosen = null, chose = false;
        for (const face of ArousalExpressionStages[t]) {
            const limit = face.Limit - (direction === DIR.Up ? 0 : 1);
            if (adjustedArousal >= limit) {
                if (face.Expression !== exp) { chosen = face.Expression; chose = true; break; }
                continue outer;
            }
        }
        if (chose) {
            pushEvent({ Type: AROUSAL_EVT, Duration: -1, Priority: 0, Expression: { [t]: [{ Expression: chosen, Duration: -1, Priority: 0 }] } });
        }
    }

    for (const t of faceParts) {
        if (protectedGroups.has(t)) continue;
        // 內建部位一律由引擎作主：佇列沒東西就代表「該回到無表情」，強制歸零。
        // 模組新增的群組不能這樣對待 —— 它們由該模組自己維護（「服装拓展」是在自己的
        // 鉤子裡寫 Property，不經過我們的佇列）。若比照內建部位歸零，引擎每 250ms
        // 就會把它剛鏡射過去的表情擦掉。故：佇列裡真的有事件才寫，沒有就完全不碰。
        if (!nextExpression[t] && !BASE_FACE_COMPONENTS.includes(t)) continue;
        const [exp] = expression(t);
        const nextExp = nextExpression[t] || { Duration: -1, Expression: null };
        // 模組新增的群組（左眼_Luzi 等）：同一筆事件只套用一次。之後值被模組改掉（例如它把 Eyes 鏡射過去），
        // 那是模組的意圖，不是「漂移」；若每 250ms 都把它改回舊事件的值，就會與鏡射互相覆寫，
        // 別人看到的眼睛在鏡射後 0.1 秒又被打回去。
        if (!BASE_FACE_COMPONENTS.includes(t) && nextExp.Id !== undefined && lastAppliedId[t] === nextExp.Id) continue;
        if (nextExp.Expression !== exp && typeof nextExp.Expression !== 'undefined') desiredExpression[t] = { ...nextExp };
    }

    // 套用表情
    if (Object.keys(desiredExpression).length > 0) {
        if (debugOn) dbg('套用表情', JSON.parse(JSON.stringify(desiredExpression)), '佇列長度=', queue.length);
        let refreshScreen = false;
        const now = Date.now();
        for (const t of Object.keys(desiredExpression)) {
            if (t === 'Emoticon' && bcxRule('block_changing_emoticon')?.isEnforced) continue;
            const newVal = desiredExpression[t].Expression ?? null;
            setExpression(t, newVal, desiredExpression[t].Color);   // 本地一律套用（不受節流影響）
            if (desiredExpression[t].Id !== undefined) lastAppliedId[t] = desiredExpression[t].Id;
            notifyMods(t, newVal, desiredExpression[t].Color);
            // 模組新增的群組由該模組自行同步（見下方校正段的說明）；引擎代送會把過期值寫到伺服器，
            // 別人看到的鏡射眼睛就會閃一下又復原。
            // 值變了立刻送；沒變則最多每 EXPR_KEEPALIVE_MS 補送一次（餵 echo 鏡射，避免每秒 4 發）。
            if (BASE_FACE_COMPONENTS.includes(t)
                && (broadcast[t] !== newVal || now - (lastSentAt[t] || 0) >= EXPR_KEEPALIVE_MS)) {
                sendExpression(t, newVal);   // 同時記下已同步值，供末尾校正比對（避免重送）
            }
            if (desiredExpression[t].Duration < 0 && newVal !== 'Closed') {
                refreshScreen = true;
                Player.ActiveExpression?.setWithoutReload?.(t, newVal);
            }
        }
        if (refreshScreen && DialogSelfMenuSelected === 'Expression' && DialogSelfMenuMapping.Expression.C.IsPlayer()) {
            DialogSelfMenuMapping.Expression.Reload();
        }
        needsRefresh = true;
    }

    // ── 對外同步校正（server reconciliation）──────────────────────────────
    // 引擎只在「本地值有變」時才送 ChatRoomCharacterExpressionUpdate（見上方套用區塊）。
    // 但本地表情可能被「引擎以外」的路徑改掉而沒補送 —— 最典型是 BC 的
    // ValidationSanitizeProperties 在換裝／增減帶 AllowExpression 的物品時 delete
    // property.Expression（見 installExpressionIntegration），或其他模組直接改 Property。此時本地已是
    // 新值、伺服器卻停在舊值，而引擎下一輪比對「本地==期望」判定沒變，於是永遠不補送 ——
    // 症狀就是「自己看正常、別人看到卡住的舊表情，連 dialog-expression-menubar-clear
    // 都救不回（因為本地本來就正常，clear 不產生本地變化 → 一樣不送）」。
    //
    // 這裡以 broadcast[t]（引擎上次真的送出的值）比對目前本地值，不一致就補一發，讓伺服器
    // 收斂到本地 —— 等同 BC 原生 CharacterSetFacialExpression 的那發訊息，屬合法補送。
    // 只認 BASE_FACE_COMPONENTS：模組新增的群組（如服装拓展的 左眼_Luzi）由該模組自行同步
    // （見 bceAnimationEngineEnabled 那段），我們不越界代送以免打架。
    for (const t of BASE_FACE_COMPONENTS) {
        if (protectedGroups.has(t)) continue;
        const cur = expression(t)[0];
        if (!(t in broadcast)) { broadcast[t] = cur; continue; }   // 首見僅記錄，不送（避免開場亂送）
        if (broadcast[t] === cur) continue;
        sendExpression(t, cur);
    }
    // 伺服器被別的模組改髒的群組：以本機目前值補送（有最短間隔，見 RESYNC_MIN_MS）。
    // 模組自行新增的群組（Luzi 等）由該模組同步，不在此越界代送，與上方一致。
    if (staleOnServer.size) {
        const at = Date.now();
        for (const t of [...staleOnServer]) {
            if (protectedGroups.has(t) || !BASE_FACE_COMPONENTS.includes(t)) { staleOnServer.delete(t); continue; }
            if (at - (lastResyncAt[t] || 0) < RESYNC_MIN_MS) continue;
            lastResyncAt[t] = at;
            dbg('伺服器端與本機不一致，補送', t, expression(t)[0]);
            sendExpression(t, expression(t)[0]);
        }
    }

    if (pendingSettle.size) {
        const now = Date.now();
        for (const group of [...pendingSettle]) {
            if (hscExpressionGroups().has(group) || !isGroupControlled(group, now)) {
                pendingSettle.delete(group);
                if (!hscExpressionGroups().has(group) && globalThis.Player) {
                    sendExpression(group, expression(group)[0]);
                }
            }
        }
    }

    desiredPose = resolvePoseConflicts(desiredPose, POSE_CATEGORIES);

    if (Object.keys(desiredPose).length === 0) {
        desiredPose = {
            BodyUpper: { Pose: 'BaseUpper', Duration: -1, Id: newUniqueId(), Priority: 0, Type: DEFAULT_EVT },
            BodyLower: { Pose: 'BaseLower', Duration: -1, Id: newUniqueId(), Priority: 0, Type: DEFAULT_EVT },
        };
    }
    const newPose = Object.values(desiredPose).map(p => p.Pose);
    if (Player.ActivePose?.length !== newPose.length || newPose.some((pose, i) => pose !== Player.ActivePose[i])) {
        needsRefresh = true;
        Player.ActivePose = newPose;
        ServerSend('ChatRoomCharacterPoseUpdate', { Pose: newPose });
        if (DialogSelfMenuSelected === 'Pose' && DialogSelfMenuMapping.Pose.C.IsPlayer()) DialogSelfMenuMapping.Pose.Reload();
    }

    if (needsRefresh) {
        // 引擎自己觸發的刷新：模組常在刷新時重新同步自家群組（呼叫 CharacterSetFacialExpression），
        // 那不是玩家手動操作，不可入佇列（否則每輪多出兩筆 Luzi 手動事件，互相觸發而失控）。
        const wasNotifying = notifying;
        notifying = true;
        try { CharacterRefresh(Player, false, false); } finally { notifying = wasNotifying; }
    }
    PreviousArousal = { ...Player.ArousalSettings };
}

/**
 * BC 的兩個函式會「直接」改臉，繞過我們的佇列，必須改導進引擎（同 WCE）。
 * 使用 hook 處理計時事件與驗證結果，不替換原始碼，以便與 WCE patch 共存。
 *
 *   TimerInventoryRemove
 *     BC 的限時表情到期時會直接呼叫 CharacterSetFacialExpression。不改導的話，
 *     BC 的計時器與我們的引擎會互相搶同一張臉 —— 引擎每 250ms 寫回自己的表情，
 *     BC 又把它清掉，結果就是活動表情（例如拍屁股的 Lewd 眼）看起來沒生效。
 *
 *   ValidationSanitizeProperties
 *     其他插件塞了非法表情時 BC 會 delete property.Expression，而引擎不知情、
 *     下一幀又寫回去，兩邊無限互踢。這裡通知引擎「這個部位已被清掉」。
 */
function installExpressionIntegration() {
    // WCE e276826: older clients/plugins can leave this absent. Beta3 still
    // iterates it without a guard; preserve existing timed events when present.
    hook('StruggleMinigameHandleExpression', 10, (args, next) => {
        if (typeof Player !== 'undefined' && Player && !Array.isArray(Player.ExpressionQueue)) {
            Player.ExpressionQueue = [];
        }
        return next(args);
    });
    // 偵測「不是引擎送的」表情／外觀封包。與本機不一致就記為伺服器端已過期，引擎下一輪補送。
    //   • ChatRoomCharacterExpressionUpdate：單一群組的值
    //   • ChatRoomCharacterUpdate：整份外觀快照（帶 Property.Expression），快照過期時同樣會蓋掉別人看到的臉
    // 先放行（next）再比對；本鉤子只記帳，不攔截、不改封包。
    hook('ServerSend', 100, (args, next) => {
        const result = next(args);
        try {
            if (sendingOwn || !canUseExpressionEngine()) return result;
            const [kind, data] = args;
            if (kind === 'ChatRoomCharacterExpressionUpdate' && data && typeof data.Group === 'string') {
                // 只比對封包指名的群組（伺服器也只改那一個；Eyes2 另有自己的封包）。
                const g = data.Group;
                if (BASE_FACE_COMPONENTS.includes(g) && (data.Name ?? null) !== expression(g)[0]) staleOnServer.add(g);
            } else if (kind === 'ChatRoomCharacterUpdate' && Array.isArray(data?.Appearance)) {
                for (const item of data.Appearance) {
                    const g = item?.Group;
                    if (BASE_FACE_COMPONENTS.includes(g) && (item?.Property?.Expression ?? null) !== expression(g)[0]) staleOnServer.add(g);
                }
            }
        } catch (e) { console.warn(LOG, '外送封包比對失敗:', e); }
        return result;
    });

    // 保留已公開的 LCE 入口供外部整合使用；內部 hook 直接呼叫模組函式。
    window.lceAnimationEngineEnabled = canUseExpressionEngine;
    window.lcePushEvent = pushEvent;
    // 不覆寫 WCE 的旗標；WCE 尚未載入時才提供 LCE 的相容入口。
    if (typeof window.bceAnimationEngineEnabled !== 'function') {
        window.bceAnimationEngineEnabled = canUseExpressionEngine;
    }

    // 先消費玩家到期事件，再讓 BC 處理 NPC、物品與鎖；不修改函式原始碼。
    hook('TimerInventoryRemove', 10, (args, next) => {
        if (isWceFeatureEnabled('animationEngine')) queue.length = 0;
        if (canUseExpressionEngine() && Player?.OnlineSharedSettings?.ItemsAffectExpressions
            && Array.isArray(Player.ExpressionQueue)) {
            Player.ExpressionQueue.sort((a, b) => a.Time - b.Time);
            while (Player.ExpressionQueue.length && Player.ExpressionQueue[0].Time <= CurrentTime) {
                const entry = Player.ExpressionQueue.shift();
                pushEvent({ Type: GAME_TIMED_EVT, Duration: -1,
                    Expression: { [entry.Group]: [{ Expression: entry.Expression, Duration: -1 }] } });
            }
        }
        return next(args);
    });

    // 由實際驗證結果判定是否清除了表情，不替換 delete 敘述。
    hook('ValidationSanitizeProperties', 10, (args, next) => {
        const [C, item] = args;
        const previous = item?.Property?.Expression;
        const result = next(args);
        if (canUseExpressionEngine() && C?.IsPlayer?.() && previous != null
            && item?.Property?.Expression == null && item?.Asset?.Group?.Name) {
            CharacterSetFacialExpression(C, item.Asset.Group.Name, null);
        }
        return result;
    });
}

let installed = false;

/** 供 /lcedebug 檢查引擎是否已經啟動。 */
export const isExpressionEngineStarted = () => engineStarted;

export function installExpressions() {
    if (installed) return;
    installed = true;
    observeResponsive((next, previous) => {
        if (next.expressions === previous.expressions) return;
        queue.length = 0;
        for (const map of [manualComponents, broadcast, lastSentAt, lastResyncAt, lastAppliedId]) {
            for (const key of Object.keys(map)) delete map[key];
        }
        staleOnServer.clear();
        if (!next.expressions && engineStarted && globalThis.Player?.ArousalSettings) {
            PreviousArousal = { ...Player.ArousalSettings };
            // Adopt the present face/pose after handoff rather than replaying stale events.
            pushEvent({ Type: MANUAL_EVT, Duration: -1,
                Expression: Object.fromEntries(faceComponents().map(t => [t, [{ Expression: expression(t)[0], Duration: -1 }]])),
                Poses: [{ Pose: [...(Player.ActivePose || [])], Duration: -1 }],
            });
        }
    });

    // 等到第一次進聊天室才啟動。不設次數上限 —— 使用者可能登入後過很久才進房，
    // 一旦放棄就再也不會綁 socket，整個引擎會靜靜地失效（同 WCE 的 waitFor，無逾時）。
    (function wait() {
        if (typeof CurrentScreen === 'undefined' || CurrentScreen !== 'ChatRoom' || !Player?.ArousalSettings) {
            setTimeout(wait, 500);
            return;
        }
        engineStarted = true;
        console.info(LOG, '表情引擎已啟動');
        PreviousArousal = { ...Player.ArousalSettings };

        // 初始化時把目前臉部記成手動覆寫，避免一開場就被自動表情蓋掉
        for (const group of hscExpressionGroups()) pendingHscBaseline.add(group);
        pushEvent({
            Type: MANUAL_EVT, Duration: -1,
            Expression: faceComponents()
                .map(t => [t, expression(t)[0]])
                .filter(v => v[1] !== null)
                .reduce((a, [k, v]) => { a[k] = [{ Expression: v }]; return a; }, {}),
        });

        // socket 監聽（重連後要重掛）：活動觸發 + 伺服器同步回來的姿勢
        const socketBinding = createSocketBinding({
            ChatRoomMessage: handleChatMessage,
            ChatRoomSyncPose: data => {
                if (canUseExpressionEngine() && data && Array.isArray(data.Pose) && data.MemberNumber === Player.MemberNumber) setPoses(data.Pose);
            },
            ChatRoomSyncSingle: data => {
                if (canUseExpressionEngine() && data?.Character?.MemberNumber === Player.MemberNumber) setPoses(data.Character.ActivePose ?? []);
            },
        });
        const bind = () => socketBinding.bind(typeof ServerSocket === 'undefined' ? null : ServerSocket);
        bind();
        hook('ServerInit', 10, (args, next) => { const r = next(args); bind(); return r; });

        // 保留剛採樣的表情與 BC 計時器；不可在初始化時清除。
        setInterval(() => { try { customArousalExpression(); } catch (e) { console.warn(LOG, 'expressions:', e); } }, 250);
    })();

    installExpressionIntegration();

    // 玩家手動改姿勢 → 記成手動覆寫。
    // 少了這段，引擎每 250ms 會把 ActivePose 打回預設的 BaseUpper/BaseLower，姿勢根本改不動。
    // 優先權見 ENGINE_HOOK_PRIORITY 的說明，勿調高。
    for (const poseFunc of ['CharacterSetActivePose', 'PoseSetActive']) {
        hook(poseFunc, ENGINE_HOOK_PRIORITY, (args, next) => {
            const [C, Pose] = args;
            if (!isCharacter(C) || (!isStringOrStringArray(Pose) && Pose !== null) || !C.IsPlayer() || !canUseExpressionEngine()) {
                return next(args);
            }
            const p = !Pose || (Array.isArray(Pose) && Pose.every(pp => !pp)) ? ['BaseUpper', 'BaseLower'] : [Pose];
            pushEvent({ Type: MANUAL_EVT, Duration: -1, Poses: [{ Pose: p, Duration: -1 }] });
            return customArousalExpression();
        });
    }

    // 掙扎結束 → 清掉遊戲計時類表情
    hook('StruggleMinigameStop', 5, (args, next) => {
        if (canUseExpressionEngine()) {
            try { StruggleExpressionStore = undefined; } catch (e) { reportOnce('struggle expression reset', e); }
            resetExpressionQueue([GAME_TIMED_EVT], [MANUAL_EVT]);
        }
        return next(args);
    });

    // 玩家手動改表情 → 記成手動覆寫，之後不被自動表情蓋掉。
    // 優先權見 ENGINE_HOOK_PRIORITY 的說明，勿調高。
    hook('CharacterSetFacialExpression', ENGINE_HOOK_PRIORITY, (args, next) => {
        let [C, AssetGroup, Expression, Timer, Color] = args;
        // 診斷：`Liko.LCE.debugExpressions(true)` 後，每通「非引擎自己發的」玩家表情呼叫都會連同呼叫端一起印出。
        // 眼睛莫名被蓋回去時，從這裡直接看出是誰在寫（見 getExpressionQueue 的優先權欄位對照）。
        if (debugOn && !notifying && isCharacter(C) && C.IsPlayer()) {
            dbg('CharacterSetFacialExpression', AssetGroup, Expression, Timer,
                String(new Error().stack).split('\n').slice(2, 7).map(l => l.trim()).join(' ← '));
        }
        // BC 的簽名明列 Expression 可為 undefined（＝清除，等同 null）。內建的 blink（閉眼/睜眼）按鈕
        // 睜眼時就是把「已記住的手動表情」傳回來，沒記住時是 undefined。若在此被當成「非法參數」放行，
        // BC 本體會直接把眼睛寫回預設、完全繞過佇列，而佇列裡那筆「閉眼」手動事件仍在 ——
        // 引擎下一輪（250ms）就把眼睛重新閉上：表現為「閉得了、睜不開」。引擎停用時走 BC 原生，所以正常。
        if (Expression === undefined) Expression = null;
        // notifying：這通是引擎自己發的通知（見 notifyMods），一律放行，不可再入佇列
        if (!isCharacter(C) || !isString(AssetGroup) || (!isString(Expression) && Expression !== null)
            || !C.IsPlayer() || !canUseExpressionEngine() || notifying) {
            return next(args);
        }
        const duration = typeof Timer === 'number' && Timer > 0 ? Timer * 1000 : -1;
        const priority = duration > 0 ? TIMED_MANUAL_PRIORITY : DEFAULT_MANUAL_PRIORITY;
        if (!Color || !CommonColorIsValid(Color)) Color = undefined;
        const e = {};

        // 兩眼必須「原子性」地一起套用（同 BC 本體語意：AssetGroup==="Eyes" 代表雙眼、
        // Eyes1 只左眼、Eyes2 只右眼）。把 Eyes+Eyes2 放進「同一個」MANUAL 事件、只跑一次
        // 引擎，兩眼才會在同一輪一起變。
        //
        // 【曾踩過的坑，勿改回】舊版用 `if (AssetGroup==='Eyes') CharacterSetFacialExpression
        //   (C,'Eyes2',…)` 補遞迴，但那通會再進本鉤子並在末尾 return customArousalExpression()
        //   先跑一輪引擎 —— 此刻只有 Eyes2 進了佇列、Eyes 還停在舊的慾望值，引擎就把
        //   「Eyes=舊值、Eyes2=新值」這個大小眼中間態 setExpression＋notifyMods＋ServerSend
        //   全廣播出去，之後外層才補上 Eyes 收斂。自己畫面多半同一 tick 收斂看不到，但整房
        //   其他人與遠端的 echo-clothing-ext 鏡射會 latch 到那個中間態 → 常態性大小眼。
        //   補遞迴當年是為了讓排在前面、靠鉤子鏡射的模組（服装拓展的 左眼_Luzi/右眼_Luzi）
        //   也收到 "Eyes2"；但 notifyMods（WCE 沒有、LCE 後加）在套用後會走完整鉤子鏈重發，
        //   BC 本體的 Eyes→Eyes2 遞迴會在其中觸發，右眼照樣收得到 —— 補遞迴已多餘，只剩害處。
        const types = AssetGroup === 'Eyes' ? ['Eyes', 'Eyes2'] : AssetGroup === 'Eyes1' ? ['Eyes'] : [AssetGroup];
        const protectedGroups = hscExpressionGroups();
        for (const t of types) {
            if (protectedGroups.has(t)) continue;
            e[t] = [{ Expression, Duration: duration, Color }];
            if (duration < 0) manualComponents[t] = Expression;
        }
        if (!Object.keys(e).length) return;
        pushEvent({ Type: MANUAL_EVT, Duration: duration, Priority: priority, Expression: e });
        return customArousalExpression();
    });
}
