// ════════════════════════════════════════════════════════════════════════════
// 對話選單「查詢用戶插件」按鈕（addonQueryDialog）
//
//   在聊天室點開某位玩家的對話選單時，在主選單最底下的「(離開本選單)」上方（倒數第二顆）
//   多一顆按鈕；點下去等同輸入 `/versions <對方會員編號>`，結果顯示在聊天室，並自動離開對話。
//   對方需要開啟「在線／回應他人的模組列表查詢」才查得到（走原廠 ModSdkModsQuery）。
//
// 作法比照 AFC 對話注入（R134 對話選單是依 C.Dialog 建出的 DOM 按鈕格線）：
//   1. 選項是靜態的：永遠放在 C.Dialog 裡，要不要顯示交給 BC 原生的 Prerequisite
//      （每次 Reload 重新求值），所以不必追蹤設定開關或對象是否還在房間，也不必輪詢。
//   2. 注入一定要早於按鈕格線建立（格線只在 reset 時依 C.Dialog 重建，事後插入會讓
//      data-index 與陣列錯位），所以掛在對話表重建（CharacterBuildDialog）與進入對話模式
//      （DialogChangeMode）之後，兩者都是冪等的。
//   3. 選項帶 Group = 'LCE'，R134 會輸出成按鈕的 data-group，方便主題／樣式辨識。
// ════════════════════════════════════════════════════════════════════════════

import { LOG } from '../../core/constants.js';
import { T } from '../../core/i18n.js';
import { getFeature } from '../../core/feature-settings.js';
import { createHook } from '../../core/hooks.js';
import { reportOnce } from '../../core/diagnostics.js';
import { queryVersionsOf } from '../../commands/commander.js';

export const ADDON_DIALOG_MARKER = '__LCE_ADDON_QUERY__';
export const ADDON_DIALOG_GROUP = 'LCE';
const FN_QUERY = 'DialogLceAddonQuery';
const FN_VISIBLE = 'DialogLceAddonQueryVisible';

/** 主選單（Stage 0）的「離開」行：Function 為 DialogLeave() 的那一行。 */
const isLeaveLine = d => String(d?.Stage) === '0' && typeof d.Function === 'string' && d.Function.trim() === 'DialogLeave()';
const isMarked = d => !!d?.[ADDON_DIALOG_MARKER];

function makeEntry() {
    return {
        Stage: '0',
        NextStage: '0',
        Option: T('addonQuery_dialogOption'),
        Result: '',
        Function: `${FN_QUERY}()`,
        Prerequisite: `${FN_VISIBLE}()`,
        Group: ADDON_DIALOG_GROUP,
        Trait: null,
        [ADDON_DIALOG_MARKER]: true,
    };
}

/**
 * 確保角色的主對話表含有查詢按鈕，且緊貼在「離開」之前。冪等：已就緒時不動陣列，回傳 false。
 * @returns {boolean} 是否修改了 C.Dialog（呼叫端據此決定要不要重建按鈕格線）
 */
export function injectAddonDialog(C) {
    const dialog = C?.Dialog;
    if (!Array.isArray(dialog) || dialog.length === 0) return false;
    const leave = dialog.findIndex(isLeaveLine);
    if (leave === -1) return false;                       // 這個對話沒有「離開」行（NPC 劇情、本人…）：不插
    const option = T('addonQuery_dialogOption');
    const marked = dialog.filter(isMarked);
    if (marked.length === 1 && isMarked(dialog[leave - 1]) && dialog[leave - 1].Option === option) return false;

    removeAddonDialog(C);
    dialog.splice(dialog.findIndex(isLeaveLine), 0, makeEntry());   // 語言切換後文字會更新
    return true;
}

/** 移除注入的選項。@returns {boolean} 是否有移除 */
export function removeAddonDialog(C) {
    const dialog = C?.Dialog;
    if (!Array.isArray(dialog)) return false;
    let removed = false;
    for (let i = dialog.length - 1; i >= 0; i--) {
        if (isMarked(dialog[i])) { dialog.splice(i, 1); removed = true; }
    }
    return removed;
}

/** 對話對象：真人（有會員編號）、不是自己，且仍在同一個聊天室。 */
function dialogTarget() {
    const C = typeof CurrentCharacter !== 'undefined' ? CurrentCharacter : null;
    if (!C || C.MemberNumber == null) return null;
    if (typeof Player !== 'undefined' && C.MemberNumber === Player.MemberNumber) return null;
    return C;
}

// BC 的對話 Prerequisite / Function 是以全域函式名稱呼叫（名稱以 Dialog 開頭時不加畫面前綴）
function visible() {
    try {
        if (getFeature('addonQueryDialog') !== true) return false;
        if (!dialogTarget()) return false;
        return typeof ServerPlayerIsInChatRoom === 'function' && ServerPlayerIsInChatRoom();
    } catch { return false; }
}

function query() {
    try {
        const target = dialogTarget();
        if (!target) return;
        queryVersionsOf(target.MemberNumber);
        // 結果輸出在聊天室，順便關掉對話回到聊天室，免得還要手動退出
        if (typeof DialogLeave === 'function') DialogLeave();
    } catch (e) { console.warn(LOG, '對話選單查詢插件失敗:', e); }
}

// 已開啟中的對話被改了 C.Dialog：格線只在 reset 時重建，要重建一次才不會錯位。
function rebuildDialogGrid() {
    try {
        if (typeof DialogMenuMode === 'undefined' || DialogMenuMode !== 'dialog') return;
        const menu = typeof DialogMenuMapping !== 'undefined' ? DialogMenuMapping?.dialog : null;
        menu?.Reload?.(null, { reset: true })?.catch?.(e => reportOnce('addon dialog grid reload', e));
    } catch (e) { reportOnce('addon dialog grid reload', e); }
}

let installed = false;

export function installAddonDialog() {
    if (installed) return;
    installed = true;
    window[FN_QUERY] = query;
    window[FN_VISIBLE] = visible;

    const hook = createHook('addon-dialog');
    const inject = C => {
        try { return injectAddonDialog(C); } catch (e) { reportOnce('addon dialog inject', e); return false; }
    };
    // ① 對話表重建（進房／角色刷新／換語言）：BC 在 CharacterBuildDialog 內只是把按鈕重載排進
    //    Promise 佇列，這裡同步補上選項一定早於按鈕建立。
    hook('CharacterBuildDialog', 5, (args, next) => {
        const result = next(args);
        inject(args[0]);
        return result;
    });
    // ② 進入／重置對話模式：涵蓋 LCE 晚於對話表載入、換語言、從物品選單返回等情況。
    hook('DialogChangeMode', 5, (args, next) => {
        if (args[0] === 'dialog' && typeof CurrentCharacter !== 'undefined') inject(CurrentCharacter);
        return next(args);
    });
    if (typeof CurrentCharacter !== 'undefined' && inject(CurrentCharacter)) rebuildDialogGrid();
}
