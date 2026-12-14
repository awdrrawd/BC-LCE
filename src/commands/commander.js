import { gotoRoom } from '../game/room-navigation.js';
import { getHookFailures } from '../core/hooks.js';
import { parseJSON } from '../core/serialization.js';
// ════════════════════════════════════════════════════════════════════════════
// Commander —— WCE 指令系統移植（src/functions/commands.ts）
// 排除：toy（buttplug）、uwall/ulist、r/anim/pose（動畫引擎），依需求不搬。
// 保留並改名為 lce 前綴：lcedebug、lcegotoroom；通用指令：exportlooks / importlooks / beep / w / versions。
// 由 misc 的 `commander` 設定開關；於登入後、Commands 就緒時註冊。
// ════════════════════════════════════════════════════════════════════════════

import { MOD_VER, LCE_EXT_KEY, LOG } from '../core/constants.js';
import { getFeature } from '../core/feature-settings.js';
import { openModal, openModalAsync } from '../core/modal-service.js';
import { isWceLoaded } from '../core/wce-compat.js';
import { isExpressionEngineStarted } from '../features/expressions/index.js';
import { lceChatNotify } from '../ui/chat/notification.js';
import { toggleThemeTestBalloon } from '../features/theme/theme-test.js';
import { reportOnce } from '../core/diagnostics.js';



/**
 * 在聊天室輸出一則本地訊息（不送伺服器）。移植自 WCE fbcChatNotify。
 * lce-local 是給 features/local-messages.js 認的標記（淡紫底 + 黑字）。
 */
export { lceChatNotify } from '../ui/chat/notification.js';

/** 依名稱/會員編號找出房間內角色。移植自 WCE findDrawnCharacters。 */
function findDrawnCharacters(target, limitVisible = false) {
    // 指定對象（名稱／編號）時一律查整個房間：畫面上只畫得出一部分人（分頁／地圖／感官剝奪），
    // 但隱藏訊息送得到房內任何人，不該因為對方不在目前畫面就說找不到。
    let baseList = limitVisible && target == null ? ChatRoomCharacterDrawlist : ChatRoomCharacter;
    if (target == null && typeof ChatRoomMapViewIsActive === 'function' && ChatRoomMapViewIsActive()) {
        baseList = baseList.filter(ChatRoomMapViewCharacterIsVisible);
    }
    if (target == null) return baseList;
    let members;
    if (/^\d+$/u.test(target)) {
        members = [baseList.find(c => c.MemberNumber === parseInt(target))];
    } else {
        members = baseList.filter(c =>
            CharacterNickname(c).split(' ')[0]?.toLowerCase() === target?.toLowerCase()
            || c.Name.split(' ')[0].toLowerCase() === target?.toLowerCase());
    }
    return members.filter(Boolean);
}

/**
 * 直接跳到 LCE 設定頁。
 * 參數必須是 PreferenceRegisterExtensionSetting 時註冊的 Identifier（見 settings-page.js）。
 * 這個函式自己會處理畫面切換，不需要先 CommonSetScreen。
 */
function openSettings() {
    try {
        PreferenceSubscreenExtensionsOpen(LCE_EXT_KEY);
    } catch (e) {
        console.warn(LOG, '開啟設定頁失敗:', e);
        lceChatNotify('開啟設定頁失敗，請改從偏好設定 → 擴充組件進入。');
    }
}

function buildLceDebugReport() {
    const info = [];
    info.push(`Browser: ${navigator.userAgent}`);
    info.push(`Game Version: ${typeof GameVersion !== 'undefined' ? GameVersion : '?'}`);
    info.push(`LCE Version: ${MOD_VER}`);
    try {
        const mods = window.bcModSdk?.getModsInfo?.() ?? [];
        info.push(`SDK Mods:\n- ${mods.map(m => `${m.name} @ ${m.version}`).join('\n- ')}`);
    } catch (e) {
        reportOnce('debug report: SDK mods', e);
        info.push(`SDK Mods: （讀取失敗：${e?.message ?? e}）`);   // 除錯報告本身不能把失敗藏起來
    }
    info.push(`表情引擎: ${isExpressionEngineStarted() ? '已啟動' : '未啟動'}`
        + ` (自動慾望表情=${getFeature('autoArousalExpression')}, 活動表情=${getFeature('activityExpressions')})`);
    return info.join('\n');
}

function lceDebug() {
    const print = buildLceDebugReport();
    // 先等剪貼簿的結果再顯示：複製失敗時不能還說「已複製」。聊天室裡的那份 10 秒後自動移除，免得洗版。
    const copy = navigator.clipboard?.writeText
        ? navigator.clipboard.writeText(print)
        : Promise.reject(new Error('Clipboard API unavailable'));
    copy.then(() => true, (e) => { reportOnce('debug report clipboard', e); return false; }).then((copied) => {
        const status = copied ? '**已複製到剪貼簿。**' : '**複製到剪貼簿失敗，請手動複製上方內容。**';
        lceChatNotify(`${print}\n\n${status}（10 秒後自動移除）`, { autoRemoveMs: 10000 });
    });
    return print;
}

async function exportLooks(target) {
    const targetCharacter = (target ? Character.find(c => c.MemberNumber === parseInt(target)) : Player) ?? null;
    if (!targetCharacter) { lceChatNotify(`找不到會員 ${target}`); return; }
    try {
        const [bindSubmit] = await openModalAsync({ prompt: '包含綑綁物品？', buttons: { cancel: 'No', submit: 'Yes' } });
        const includeBinds = bindSubmit === 'submit';
        let includeLocks = false;
        if (includeBinds) {
            const [lockSubmit] = await openModalAsync({ prompt: '包含鎖？', buttons: { cancel: 'No', submit: 'Yes' } });
            includeLocks = lockSubmit === 'submit';
        }
        const [baseSubmit] = await openModalAsync({ prompt: '包含身高、體型、髮型等？', buttons: { cancel: 'No', submit: 'Yes' } });
        const includeBase = baseSubmit === 'submit';
        const base = targetCharacter.Appearance.filter(a => a.Asset.Group.IsDefault && !a.Asset.Group.Clothing);
        const clothes = targetCharacter.Appearance.filter(a => a.Asset.Group.Category === 'Appearance' && a.Asset.Group.Clothing);
        const binds = targetCharacter.Appearance.filter(a => a.Asset.Group.Category === 'Item' && !a.Asset.Group.BodyCosplay);
        const appearance = [...clothes];
        if (includeBinds) appearance.push(...binds);
        if (includeBase) appearance.push(...base);
        const looks = appearance.map(i => {
            const property = i.Property ? { ...i.Property } : {};
            if (!includeLocks && property.LockedBy) { delete property.LockedBy; delete property.LockMemberNumber; }
            if (property?.LockMemberNumber) property.LockMemberNumber = Player.MemberNumber;
            return { Group: i.Asset.Group.Name, Name: i.Asset.Name, Color: i.Color, Difficulty: i.Difficulty, Property: property, Craft: i.Craft };
        });
        const exportString = LZString.compressToBase64(JSON.stringify(looks));
        openModal({
            prompt: '複製下方外觀字串', input: { initial: exportString, readonly: true, type: 'textarea' }, buttons: { submit: 'Done' },
        });
        await navigator.clipboard.writeText(exportString);
        lceChatNotify('外觀字串已複製到剪貼簿。');
    } catch (e) { console.warn(LOG, 'exportlooks 失敗:', e); }
}

async function importLooks() {
    if (!Player.CanChangeOwnClothes() || !OnlineGameAllowChange()) {
        lceChatNotify('綑綁中或線上遊戲時無法變更外觀。'); return;
    }
    const [act, bundleString] = await openModalAsync({
        prompt: '貼上你的外觀字串', input: { initial: '', readonly: false, type: 'textarea' },
        buttons: { cancel: '取消', submit: '匯入' },
    });
    if (act !== 'submit') return;
    if (!bundleString) { lceChatNotify('未提供外觀字串。'); return; }
    try {
        const bundle = bundleString.startsWith('[') ? parseJSON(bundleString) : parseJSON(LZString.decompressFromBase64(bundleString));
        if (!Array.isArray(bundle) || bundle.length === 0 || !bundle[0].Group) throw new Error('Invalid bundle');
        for (const item of Player.Appearance) {
            if (item.Property?.LockedBy && !DialogCanUnlock(Player, item)) {
                const itemBundle = { Group: item.Asset.Group.Name, Name: item.Asset.Name, Color: item.Color, Difficulty: item.Difficulty, Property: item.Property };
                const idx = bundle.findIndex(v => v.Group === item.Asset.Group.Name);
                if (idx < 0) bundle.push(itemBundle); else bundle[idx] = itemBundle;
            }
        }
        ServerAppearanceLoadFromBundle(Player, 'Female3DCG', bundle, Player.MemberNumber);
        ChatRoomCharacterUpdate(Player);
        lceChatNotify('已套用外觀。');
    } catch (e) { console.error(e); lceChatNotify('無法解析外觀字串。'); }
}

function beep(command, target) {
    const [, , ...message] = command.split(' ');
    const msg = message?.join(' ');
    if (!target || !msg || !/^\d+$/u.test(target)) { lceChatNotify('未提供 beep 對象或訊息。'); return; }
    const targetMemberNumber = parseInt(target);
    if (!Player.FriendList?.includes(targetMemberNumber)) { lceChatNotify(`${target} 不在你的好友清單。`); return; }
    const targetName = Player.FriendNames?.get(targetMemberNumber);
    ServerSend('AccountBeep', { BeepType: '', MemberNumber: targetMemberNumber, Message: msg, IsSecret: true });
    FriendListBeepLog.push({ MemberNumber: targetMemberNumber, MemberName: targetName ?? `unknown (${targetMemberNumber})`, Sent: true, Private: false, Time: new Date(), Message: msg });
    const beepId = FriendListBeepLog.length - 1;
    const link = document.createElement('a');
    link.href = `#beep-${beepId}`;
    link.onclick = (e) => { e.preventDefault(); FriendListShowBeep(beepId); };
    link.textContent = `(→ ${targetName ?? 'unknown'} (${targetMemberNumber}): ${msg.length > 150 ? `${msg.substring(0, 150)}...` : msg})`;
    link.classList.add('lce-beep-from');   // 與收件顯示共用主題自適應配色
    lceChatNotify(link);
}

function whisper(command, args) {
    if (args.length < 2) { lceChatNotify('未提供悄悄話對象或訊息。'); return; }
    const [target] = args;
    const [, , ...message] = command.split(' ');
    const msg = message?.join(' ');
    const targetMembers = findDrawnCharacters(target);
    if (!target || !targetMembers || targetMembers.length === 0) {
        lceChatNotify(`找不到悄悄話對象：${target}`);
    } else if (targetMembers.length > 1) {
        lceChatNotify(`找到多個對象：${targetMembers.map(c => `${CharacterNickname(c)} (${c.MemberNumber ?? ''})`).join(', ')}`);
    } else if (targetMembers[0].IsPlayer()) {
        lceChatNotify('不能對自己說悄悄話！');
    } else if (msg) {
        const targetMemberNumber = targetMembers[0].MemberNumber;
        const originalTarget = ChatRoomTargetMemberNumber;
        ChatRoomTargetMemberNumber = targetMemberNumber ?? -1;
        ElementValue('InputChat', `${msg.length > 0 && ['.', '/'].includes(msg[0]) ? '​' : ''}${msg}`);
        ChatRoomSendChat();
        ChatRoomLastMessage.pop();
        ChatRoomTargetMemberNumber = originalTarget;
    } else {
        lceChatNotify('未提供訊息。');
    }
}

// ───────────────── /versions —— 混合式：徽章走 hello，插件清單走原廠 ModSdkModsQuery ─────────────────
// 徽章（club / BCX / WCE / LCE 版本）：由 features/hello.js 被動蒐集在 character 上，查得到就直接列。
// 插件清單：送原廠 ModSdkModsQuery，每個 vanilla BC 客戶端（含「沒裝 WCE/LCE」的人）都會由
//   BC 本體的 CommandsModsList 自動回 ModSdkModsReply（附 bcModSdk.getModsInfo()）——這是能查到
//   「所有人」的關鍵。回覆受對方 RespondRemoteModListQueries 開關控制；沒回應的人退回 hello
//   帶來的清單（若有）。非同步：先畫出徽章與「查詢中…」，回覆到達或 5 秒逾時再補上。

const VERSIONS_TIMEOUT_MS = 5000;
let activeVersionsReq = null;

/** 收掉進行中的查詢：移除臨時 socket 監聽並清計時器。 */
function cancelActiveVersions() {
    if (!activeVersionsReq) return;
    try { ServerSocket?.off?.('ChatRoomMessage', activeVersionsReq.handler); } catch (e) { reportOnce('versions query: socket off', e); }
    clearTimeout(activeVersionsReq.timeoutId);
    activeVersionsReq = null;
}

/** 版本徽章行（club / BCX / WCE / LCE），資料全來自 hello 被動蒐集。 */
function versionBadgeLine(character) {
    const bcVersion = character.OnlineSharedSettings?.GameVersion ?? 'R0';
    const bcxVer = window.bcx?.getCharacterVersion?.(character.MemberNumber);
    const bcx = bcxVer ? ` · BCX ${bcxVer}` : '';
    // WCE 主版號 1~5 是舊名 FBC，之後才改叫 WCE（判斷方式同 WCE 自己的徽章）。
    const wceLabel = character.FBC && ['1', '2', '3', '4', '5'].includes(character.FBC.split('.')[0]) ? 'FBC' : 'WCE';
    const wce = character.FBC ? ` · ${wceLabel} v${character.FBC}` : '';
    const lce = character.LCE ? ` · LCE v${character.LCE}` : '';
    return `${CharacterNickname(character)} (${character.MemberNumber ?? ''}) · club ${bcVersion}${bcx}${wce}${lce}`;
}

/** 一份插件清單 → DOM；有 repository 網址的名稱做成可點連結（回報做成連結）。 */
function renderAddonList(mods) {
    const wrap = document.createElement('div');
    wrap.className = 'lce-versions-addons';
    for (const m of mods) {
        const row = document.createElement('div');
        row.appendChild(document.createTextNode('- '));
        const repo = typeof m.repository === 'string' && /^https?:\/\//i.test(m.repository) ? m.repository : null;
        const label = `${m.name} v${m.version}`;
        if (repo) {
            const a = document.createElement('a');
            a.href = repo; a.target = '_blank'; a.rel = 'noopener noreferrer';
            a.textContent = label;
            row.appendChild(a);
        } else {
            row.appendChild(document.createTextNode(label));
        }
        wrap.appendChild(row);
    }
    return wrap;
}

/** 把某人的外掛區塊填成清單。 */
function fillAddons(b, mods) {
    b.addonsHost.replaceChildren();
    const label = document.createElement('span');
    label.textContent = mods.length ? `　外掛（${mods.length}）：` : '　外掛：（無）';
    b.addonsHost.appendChild(label);
    if (mods.length) b.addonsHost.appendChild(renderAddonList(mods));
    b.filled = true;
}

/** 把某人的外掛區塊填成一段純文字（未開放查詢／查詢失敗／無回應）。 */
function fillAddonsText(b, text) {
    b.addonsHost.replaceChildren(document.createTextNode(text));
    b.filled = true;
}

function updateVersionsHeader(header, total, pendingCount) {
    header.textContent = pendingCount > 0
        ? `LCE /versions —— 房內 ${total} 人（插件清單查詢中… 尚待 ${pendingCount}）`
        : `LCE /versions —— 房內 ${total} 人`;
}

function versions(args) {
    if (typeof ServerPlayerIsInChatRoom !== 'function' || !ServerPlayerIsInChatRoom()) {
        lceChatNotify('必須在聊天室內才能查詢版本。'); return;
    }
    cancelActiveVersions();

    const spec = (args?.[0] ?? '').trim();
    const targetChar = spec ? findDrawnCharacters(spec.replace(/^@/, ''), true)[0] : null;
    if (spec && !targetChar) { lceChatNotify(`找不到對象：${spec}`); return; }
    const targets = targetChar ? [targetChar] : findDrawnCharacters(null, true);
    if (!targets.length) { lceChatNotify('房間內沒有可查詢的對象。'); return; }

    const requestId = typeof CommonGenerateUniqueID === 'function'
        ? CommonGenerateUniqueID()
        : `lce-${Date.now()}-${Math.random().toString(36).slice(2)}`;

    const header = document.createElement('div');
    header.className = 'lce-collapse-keep';

    const body = document.createElement('div');
    const blocks = new Map();   // memberNumber → { addonsHost, char, filled }
    for (const c of targets) {
        const block = document.createElement('div');
        block.className = 'lce-versions-block';
        const line = document.createElement('div');
        line.textContent = versionBadgeLine(c);
        const addonsHost = document.createElement('div');
        addonsHost.textContent = '　外掛：查詢中…';
        block.append(line, addonsHost);
        body.appendChild(block);
        blocks.set(c.MemberNumber, { addonsHost, char: c, filled: false });
    }
    lceChatNotify([header, body], { closable: true, collapsible: true });

    // 自己：直接填本地清單，不必查
    const selfBlock = blocks.get(Player.MemberNumber);
    if (selfBlock) fillAddons(selfBlock, window.bcModSdk?.getModsInfo?.() ?? []);

    const pending = new Set(targets.filter(c => c.MemberNumber !== Player.MemberNumber).map(c => c.MemberNumber));
    updateVersionsHeader(header, targets.length, pending.size);
    if (pending.size === 0) return;   // 只有自己，不必送查詢

    const handler = (data) => {
        try {
            if (data?.Type !== 'Hidden' || data.Content !== 'ModSdkModsReply') return;
            const payload = Array.isArray(data.Dictionary)
                ? data.Dictionary.find(t => t?.Tag === 'ModSdkModsReplyPayload') : null;
            if (!payload || payload.RequestId !== requestId) return;
            const mn = data.Sender;
            if (!pending.has(mn)) return;
            pending.delete(mn);
            const b = blocks.get(mn);
            if (b) {
                if (payload.Status === 'declined') fillAddonsText(b, '　外掛：（對方未開放查詢）');
                else if (payload.Status === 'error' || !payload.ModsJson) fillAddonsText(b, '　外掛：（查詢失敗）');
                else {
                    let mods = null;
                    try { mods = JSON.parse(payload.ModsJson); } catch (e) { reportOnce('versions query: ModsJson parse', e); }
                    if (Array.isArray(mods)) fillAddons(b, mods);
                    else fillAddonsText(b, '　外掛：（資料格式錯誤）');   // 不再把壞資料當成「沒有外掛」
                }
            }
            updateVersionsHeader(header, targets.length, pending.size);
            if (pending.size === 0) cancelActiveVersions();
        } catch (e) { console.warn(LOG, '/versions 回覆處理失敗:', e); }
    };

    const timeoutId = setTimeout(() => {
        for (const mn of pending) {
            const b = blocks.get(mn);
            if (b && !b.filled) fillAddonsText(b, '　外掛：（無回應或未開放查詢）');
        }
        pending.clear();
        updateVersionsHeader(header, targets.length, 0);
        cancelActiveVersions();
    }, VERSIONS_TIMEOUT_MS);

    activeVersionsReq = { requestId, handler, timeoutId };
    try { ServerSocket?.on?.('ChatRoomMessage', handler); } catch (e) { reportOnce('versions query: socket on', e); }

    // 送原廠查詢：Target 省略 = 廣播給整房；指定對象時只問他一個（同 CommandsModsList.StartRemote）
    ServerSend('ChatRoomChat', {
        Content: 'ModSdkModsQuery',
        Type: 'Hidden',
        Dictionary: [{ Tag: 'ModSdkModsQueryPayload', RequestId: requestId }],
        Target: targetChar?.MemberNumber,
    });
}

// 指令清單（同時供 CommandCombine 註冊與 /lce 說明列出）
// NeedsArg：這些指令要接參數（或可查別人，如 profiles/versions），/lce 的按鈕只把指令
//           填進輸入框讓你接著打，不直接執行 —— 與 /w、/beep 的行為一致。
// HelpHidden：只註冊、不列進 /lce 說明清單（/lce 本身沒必要列自己）。
// HelpOnly：只列進 /lce 說明、不由這裡註冊（/profiles 實際由 features/past-profiles.js 註冊）。
// 陣列順序即 /lce 說明的顯示順序。
const COMMAND_LIST = [
    { Tag: 'lce', HelpHidden: true, Description: '檢視所有 LCE 指令與功能說明', Action: () => { showHelp(); } },
    { Tag: 'w', NeedsArg: true, Description: '[名稱] [訊息]：悄悄話房間內第一個符合名稱的人', Action: (_, command, args) => { whisper(command, args); } },
    { Tag: 'beep', NeedsArg: true, Description: '[會員編號] [訊息]：beep 某人', Action: (_, command, [target]) => { beep(command, target); } },
    { Tag: 'cum', Description: '引起高潮', Action: () => { doOrgasm(); } },
    { Tag: 'lcegotoroom', NeedsArg: true, Description: '[房名或空]：無視限制切換房間，空白則離開', Action: (_, command) => { gotoRoom(command.substring(12).trim()); } },
    { Tag: 'exportlooks', NeedsArg: true, Description: '[會員編號]：複製你或他人的外觀字串（可用 LCE/BCX 匯入）', Action: (_, _c, [target]) => { exportLooks(target); } },
    { Tag: 'importlooks', Description: '從字串匯入外觀（LCE/BCX 匯出）', Action: () => { importLooks(); } },
    { Tag: 'profiles', NeedsArg: true, HelpOnly: true, Description: '<關鍵字>：列出已保存的個人資料，可用會員編號或名稱搜尋' },
    { Tag: 'versions', NeedsArg: true, Description: '[名稱]：查詢房內玩家的俱樂部/BCX/插件版本（走原廠查詢，未裝 LCE/WCE 也查得到）', Action: (_, _c, args) => { versions(args); } },
    { Tag: 'lcesetting', Description: '快速前往 LCE 設定頁', Action: () => { openSettings(); } },
    { Tag: 'lceThemetest', Description: '主題開關測試，呼叫一個懸浮球，點擊即時開/關主題，再次輸入收起', Action: () => { toggleThemeTestBalloon(); } },
    { Tag: 'lcedebug', Description: '取得除錯資訊並複製到剪貼簿', Action: () => { lceDebug(); } },
];

const WCE_COMMANDS = new Set(['exportlooks', 'importlooks', 'beep', 'w', 'versions']);
const commandOwnedByWce = command => isWceLoaded() && WCE_COMMANDS.has(command.Tag);

/**
 * 對話選單的「查詢用戶插件」按鈕：等同在聊天室打 `/versions <會員編號>`，結果輸出到聊天室。
 * 載入 WCE 時 /versions 由 WCE 接手，所以改走 CommandParse 讓擁有者自己處理，
 * 並保留輸入框裡打到一半的草稿（指令執行後預設會清空輸入框）。
 */
export function queryVersionsOf(memberNumber) {
    if (memberNumber == null) return false;
    if (!commandOwnedByWce({ Tag: 'versions' })) { versions([String(memberNumber)]); return true; }
    const input = document.getElementById('InputChat');
    const draft = input?.value;
    try { CommandParse(`/versions ${memberNumber}`); }
    finally { if (input && draft !== undefined) input.value = draft; }
    return true;
}

/** 引起高潮（移植自 CRA）。 */
function doOrgasm() {
    try {
        ActivityOrgasmRuined = false;
        ActivityOrgasmStart(Player);
    } catch (e) { console.warn(LOG, '/cum 失敗:', e); }
}

/** 聊天訊息內的可點文字按鈕（樣式見 local-messages.js 的 .lce-cmd-btn）。 */
function chatButton(label, onClick) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'lce-cmd-btn';
    button.textContent = label;
    button.addEventListener('click', event => {
        event.preventDefault();
        try { onClick(event); } catch (e) { console.warn(LOG, `聊天按鈕「${label}」執行失敗:`, e); }
    });
    return button;
}

/**
 * 在聊天室輸出說明：每個指令一顆按鈕，免得要一個字一個字打。
 * 不用帶參數的直接執行；要帶參數的只把 "/指令 " 填進輸入框並聚焦，讓使用者接著打。
 */
function showHelp() {
    const wrap = document.createElement('div');

    const head = document.createElement('div');
    head.textContent = `LCE v${MOD_VER} — 指令清單`;
    wrap.appendChild(head);

    for (const c of COMMAND_LIST) {
        if (c.HelpHidden || commandOwnedByWce(c)) continue;
        const row = document.createElement('div');
        row.className = 'lce-help-row';
        row.appendChild(chatButton(`/${c.Tag}`, () => {
            if (c.NeedsArg) {
                // 只填指令前綴：參數還得靠使用者自己打
                try {
                    ElementValue('InputChat', `/${c.Tag} `);
                    document.getElementById('InputChat')?.focus();
                } catch (e) { reportOnce('command suggestion fill', e); }
            } else {
                try { c.Action.call(c, '', `/${c.Tag}`, []); }
                catch (e) { console.warn(LOG, `/${c.Tag} 失敗:`, e); }
            }
        }));
        const desc = document.createElement('span');
        desc.textContent = ` — ${c.Description}`;
        row.appendChild(desc);
        wrap.appendChild(row);
    }
    // BC 改版導致的掛鉤失敗：以前只會印在 console，使用者看不到功能為何失效
    const failures = getHookFailures();
    if (failures.length) {
        const warn = document.createElement('div');
        warn.textContent = `⚠ ${failures.length} 個 BC 掛鉤未掛上（相關功能可能失效）：` +
            failures.map(f => `${f.feature}/${f.name}`).join('、');
        wrap.appendChild(warn);
    }
    lceChatNotify(wrap);
}

let installed = false;
let debugRegistered = false;

function installDebugProvider() {
    (function wait(n = 120) {
        if (debugRegistered) return;
        const register = window.FUSAM?.registerDebugMethod;
        if (typeof register === 'function') {
            try { register.call(window.FUSAM, 'LCE', buildLceDebugReport); debugRegistered = true; }
            catch (error) { console.warn(LOG, '註冊 LCE 診斷失敗:', error); }
            return;
        }
        if (n > 0) setTimeout(() => wait(n - 1), 500);
    })();
}

/** 等 Commands 就緒後註冊 LCE 指令。指令系統是必要功能，沒有開關。 */
export function installCommander() {
    if (installed) return;
    installDebugProvider();
    (function wait(n = 240) {
        if (typeof Commands === 'undefined' || !Commands || typeof CommandCombine !== 'function') {
            if (n <= 0) { console.warn(LOG, '找不到 Commands，指令未註冊'); return; }
            setTimeout(() => wait(n - 1), 500);
            return;
        }
        // HelpOnly（如 profiles）只出現在說明清單，實際指令由各自的 feature 註冊，這裡不重複註冊。
        CommandCombine(COMMAND_LIST.filter(c => !c.HelpOnly && !commandOwnedByWce(c)));
        installed = true;
    })();
}
