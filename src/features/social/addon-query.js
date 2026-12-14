// ════════════════════════════════════════════════════════════════════════════
// 資料頁「插件」分頁：查詢並列出某個角色的插件清單
//
//   資料來源與 /versions 相同 —— 原廠 ModSdkModsQuery / ModSdkModsReply。
//   每個 vanilla BC 客戶端都會由 BC 本體回覆，回覆受對方「允許遠端查詢插件清單」的設定控制，
//   所以沒裝 LCE/WCE 的人也查得到；對方關閉查詢時會回 declined。
//   查詢只能問「同一個聊天室」的人（Hidden 聊天訊息帶 Target），不在房間內就直接回報，不白等逾時。
//   查自己不用送訊息，直接讀本地 bcModSdk.getModsInfo()。
//
//   本檔只負責資料與面板 DOM；版面（分頁按鈕、顯示切換）在 info-sheet-layout.js。
// ════════════════════════════════════════════════════════════════════════════

import { LOG } from '../../core/constants.js';
import { T } from '../../core/i18n.js';
import { reportOnce } from '../../core/diagnostics.js';

const QUERY_TIMEOUT_MS = 5000;

const newRequestId = () => (typeof CommonGenerateUniqueID === 'function'
    ? CommonGenerateUniqueID()
    : `lce-${Date.now()}-${Math.random().toString(36).slice(2)}`);

/** 只留下看得懂的欄位，避免對方回傳的怪資料進到畫面上。 */
function cleanMods(list) {
    return list
        .filter(m => m && typeof m.name === 'string' && m.name)
        .map(m => ({
            name: m.name,
            version: m.version == null ? '' : String(m.version),
            repository: typeof m.repository === 'string' && /^https?:\/\//i.test(m.repository) ? m.repository : null,
        }));
}

/** 角色是否在目前的聊天室內（自己不算「別人」，另有本地路徑）。 */
export function isInSameRoom(character) {
    const memberNumber = character?.MemberNumber;
    if (memberNumber == null) return false;
    return typeof ServerPlayerIsInChatRoom === 'function' && !!ServerPlayerIsInChatRoom()
        && Array.isArray(ChatRoomCharacter) && ChatRoomCharacter.some(c => c.MemberNumber === memberNumber);
}

/** 資料頁「插件」分頁要不要顯示：自己一律可看（讀本地清單）；別人必須與你在同一個聊天室。 */
export function canShowAddonsTab(character) {
    const memberNumber = character?.MemberNumber;
    if (memberNumber == null) return false;
    if (typeof Player !== 'undefined' && memberNumber === Player.MemberNumber) return true;
    return isInSameRoom(character);
}

/**
 * 查詢角色的插件清單。永遠 resolve（不 reject），status：
 *   ok / declined / error / timeout / not-in-room
 * @returns {Promise<{status: string, mods?: Array<{name: string, version: string, repository: string|null}>}>}
 */
export function queryAddons(character, timeoutMs = QUERY_TIMEOUT_MS) {
    return new Promise(resolve => {
        const memberNumber = character?.MemberNumber;
        if (memberNumber == null) { resolve({ status: 'error' }); return; }

        if (typeof Player !== 'undefined' && memberNumber === Player.MemberNumber) {
            let mods = [];
            try { mods = window.bcModSdk?.getModsInfo?.() ?? []; } catch (e) { reportOnce('addon query: local mods', e); }
            resolve({ status: 'ok', mods: cleanMods(Array.isArray(mods) ? mods : []) });
            return;
        }

        if (!isInSameRoom(character)) { resolve({ status: 'not-in-room' }); return; }

        const requestId = newRequestId();
        let timeoutId = null;
        let done = false;
        const finish = result => {
            if (done) return;
            done = true;
            clearTimeout(timeoutId);
            try { ServerSocket?.off?.('ChatRoomMessage', handler); } catch (e) { reportOnce('addon query: socket off', e); }
            resolve(result);
        };
        const handler = data => {
            try {
                if (data?.Type !== 'Hidden' || data.Content !== 'ModSdkModsReply' || data.Sender !== memberNumber) return;
                const payload = Array.isArray(data.Dictionary)
                    ? data.Dictionary.find(t => t?.Tag === 'ModSdkModsReplyPayload') : null;
                if (!payload || payload.RequestId !== requestId) return;
                if (payload.Status === 'declined') { finish({ status: 'declined' }); return; }
                if (payload.Status === 'error' || !payload.ModsJson) { finish({ status: 'error' }); return; }
                let mods = null;
                try { mods = JSON.parse(payload.ModsJson); } catch (e) { reportOnce('addon query: ModsJson parse', e); }
                finish(Array.isArray(mods) ? { status: 'ok', mods: cleanMods(mods) } : { status: 'error' });   // 壞資料不當成「沒有插件」
            } catch (e) { console.warn(LOG, '插件查詢回覆處理失敗:', e); }
        };

        timeoutId = setTimeout(() => finish({ status: 'timeout' }), timeoutMs);
        try { ServerSocket?.on?.('ChatRoomMessage', handler); } catch (e) { reportOnce('addon query: socket on', e); }
        try {
            ServerSend('ChatRoomChat', {
                Content: 'ModSdkModsQuery',
                Type: 'Hidden',
                Dictionary: [{ Tag: 'ModSdkModsQueryPayload', RequestId: requestId }],
                Target: memberNumber,
            });
        } catch (e) { reportOnce('addon query: send', e); finish({ status: 'error' }); }
    });
}

const STATUS_TEXT = {
    declined: 'is_addons_declined',
    error: 'is_addons_error',
    timeout: 'is_addons_timeout',
    'not-in-room': 'is_addons_not_in_room',
};

/**
 * 建立「插件」面板。回傳的 section 要放進資料頁右欄；第一次切到這個分頁時呼叫 activate() 才會真的送查詢。
 * 面板模仿原生區塊（.information-sheet-column），h3 標題會被版面隱藏，分頁按鈕的名稱用 label。
 */
export function buildAddonsPanel(doc, character) {
    const section = doc.createElement('section');
    section.className = 'information-sheet-column information-sheet-area-addons lce-is-addons';
    const title = doc.createElement('h3');
    const label = T('is_tab_addons');
    title.textContent = label;
    const body = doc.createElement('div');
    body.className = 'lce-is-addons-body';
    section.append(title, body);

    let started = false;
    let token = 0;

    const addHead = (text, busy) => {
        const head = doc.createElement('div');
        head.className = 'lce-is-addons-head';
        const span = doc.createElement('span');
        span.textContent = text;
        const refresh = doc.createElement('button');
        refresh.type = 'button';
        refresh.className = 'button lce-is-addons-refresh';
        const refreshName = T('is_addons_refresh');
        refresh.setAttribute('title', refreshName);
        refresh.setAttribute('aria-label', refreshName);
        const glyph = doc.createElement('span');
        glyph.className = 'lce-is-addons-glyph';
        glyph.textContent = '↻';   // 字元而非圖片：大小與顏色都跟著文字走（隨主題染色）
        const refreshLabel = doc.createElement('span');
        refreshLabel.className = 'button-label';
        refreshLabel.textContent = refreshName;
        refresh.append(glyph, refreshLabel);
        refresh.disabled = busy;
        refresh.addEventListener('click', () => run());
        head.append(span, refresh);
        body.append(head);
    };
    const addNote = text => {
        const note = doc.createElement('div');
        note.className = 'lce-is-addons-note';
        note.textContent = text;
        body.append(note);
    };
    const render = (result, busy) => {
        body.replaceChildren();
        if (busy) { addHead(T('is_addons_querying'), true); return; }
        if (result.status !== 'ok') {
            addHead(label, false);
            addNote(T(STATUS_TEXT[result.status] ?? 'is_addons_error'));
            return;
        }
        addHead(`${T('is_addons_count')}${result.mods.length}`, false);
        if (!result.mods.length) { addNote(T('is_addons_none')); return; }
        for (const m of result.mods) {
            const row = doc.createElement('div');
            row.className = 'lce-is-addons-row';
            const text = m.version ? `${m.name} v${m.version}` : m.name;
            if (m.repository) {
                const a = doc.createElement('a');
                a.href = m.repository; a.target = '_blank'; a.rel = 'noopener noreferrer';
                a.textContent = text;
                row.append(a);
            } else {
                row.textContent = text;
            }
            body.append(row);
        }
    };
    const run = async () => {
        const mine = ++token;
        render(null, true);
        const result = await queryAddons(character);
        if (mine === token) render(result, false);   // 期間又按了重新查詢就丟掉舊結果
    };

    return {
        section,
        label,
        activate() { if (!started) { started = true; run(); } },
    };
}
