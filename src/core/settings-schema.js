import { createThemeActions } from '../settings/theme-actions.js';
import { saveAnimalPose, clearAnimalAnim, MAX_CYCLES, MIN_DELAY, MAX_DELAY } from '../features/animal/actions.js';
import { applyAnimationEngineSetting } from '../game/setting-effects.js';
import { grantWardrobe } from '../game/setting-effects.js';
import { runBcxCurseCheck } from '../features/hotfix/actions.js';
// ════════════════════════════════════════════════════════════════════════════
// 功能設定 Schema（仿 WCE src/util/settings.ts 的 defaultSettings）
// 每一項描述一個設定：型別、預設值、所屬分類、停用條件、切換副作用。
//
//   label / desc / optionLabels / actionLabel… 都是 i18n key（見 core/i18n.js），
//   由設定頁透過 T() 翻譯後顯示，故此表不含硬編碼顯示字串。
//
//   disabled(s)                → 傳入目前設定物件，回傳 true 表示不可操作
//   sideEffects(newValue, init, s) → 值變更（或載入 init=true）時執行
//   type: 'checkbox' | 'select' | 'input' | 'bar' | 'action'
//     select 的 options 是實際儲存值，optionLabels 是平行的 i18n key（省略則直接顯示值）
//     bar 是數值滑桿，須填 min / max / step，值一律以數字儲存（見 clampBar）
//     action 沒有值，顯示成按鈕，點擊呼叫 run()
//   withToggle: true → 該 select/input 左側附一個勾選箱，狀態存於 `<key>Enabled`，
//                      關閉時右側控制項停用（見 settings-page.js）。toggleDefault 為其預設。
//   withSound: true  → 控制項右側再附一顆音效開關（Icons/Audio2=開 / Audio0=靜音），
//                      狀態存於 `<key>Sound`，soundDefault 為其預設。
//   pageBreakBefore: true → 此項強制換到新的一頁（設定頁分頁用）
//
// 絕大多數設定不需要 sideEffects：功能都是在使用時直接讀 getFeature()，改了立刻生效，
// 故它們只掛 logChange() 記一筆。只有「切換當下就得動手」的才寫真的副作用
// （例如 animationEngine 要關掉 BC 原生的慾望表情）。
//
// 寫 sideEffects 時務必留意 init 參數：postFeatureSettings() 每次載入都會用當下的值
// 跑一遍所有 sideEffects 並存檔。在 init 時改動其他設定 = 每次登入都覆寫使用者的選擇。
// ════════════════════════════════════════════════════════════════════════════

// 設定頁分類（順序即設定頁清單順序）
export const CATEGORIES = [
    'chat', 'theme', 'ui', 'immersion', 'wardrobe', 'performance', 'cheats', 'misc', 'animal', 'hotfix', 'storage'
];

// Explicit panel groups keep display order independent of stored setting keys.
export const IMMERSION_SECTIONS = [
    ['animationEngine', 'autoArousalExpression', 'activityExpressions', 'chatEmoticons',
        'autoMouthOnTalk', 'arousalGrowthAmount'],
    ['stutters', 'antiDeaf', 'antiGarble', 'antiGarbleChatLevel', 'antiGarbleChatStutter',
        'antiGarbleChatBabyTalk', 'antiGarbleWhisperLevel', 'antiGarbleWhisperStutter', 'antiGarbleWhisperBabyTalk'],
    ['urlAsOoc', 'echoMouthPull', 'richerActivitySounds', 'petsuitAnimation', 'petsuitAnimationCycles',
        'petsuitAnimationDelay', 'petsuitAnimationPosition', 'petsuitAlternate'],
];

// 主題所有顏色鍵（供紀錄快照 / 恢復預設 / 染色引擎使用）
export const THEME_COLOR_KEYS = [
    'themeMainColor', 'themeAccentColor', 'themeTextColor',
    'themeAccentHover', 'themeAccentDisabled',
    'themeElement', 'themeElementHover', 'themeElementDisabled', 'themeElementHint',
    'themeTextDisabled', 'themeTextShadow',
    'themeInvalid', 'themeEquipped', 'themeCrafted', 'themeBlocked', 'themeLimited',
    'themeAllowed', 'themeRoomFriend', 'themeRoomBlocked', 'themeRoomGame',
];

const themeActions = createThemeActions(THEME_COLOR_KEYS, () => DEFAULT_FEATURE_SETTINGS);

// 無副作用的設定用這個：載入時不吵，變更時記一筆。
// （功能自己在使用時讀 getFeature()，不需要在這裡做任何事 —— 這不是待辦。）
const logChange = (key) => (newValue, init) => {
    if (!init) console.debug('🐈‍⬛ [LCE] setting changed:', key, '=', newValue);
};

/**
 * 這些分類的設定「不分帳號、全域共用」，存 localStorage 而非 Player.ExtensionSettings。
 * 原因有二：
 *   1. 使用者要求外觀類設定跨帳號共用（換帳號不用重設主題）。
 *   2. 登入頁在 LoginLoad 就要套用（此時還沒有 Player），DB 根本讀不到。
 * 其餘分類一律留在 DB（每帳號 + 伺服器同步）。
 */
const GLOBAL_CATEGORIES = ['ui', 'theme'];

/**
 * 全域共用的設定鍵集合（含 withToggle / withSound 動態產生的鍵）。
 * 分類屬於 GLOBAL_CATEGORIES，或個別標了 `global: true` 的都算。
 */
export function globalKeys() {
    const out = new Set();
    for (const [key, def] of Object.entries(DEFAULT_FEATURE_SETTINGS)) {
        if (!GLOBAL_CATEGORIES.includes(def.category) && !def.global) continue;
        if (def.type === 'action') continue;
        out.add(key);
        if (def.withToggle) out.add(`${key}Enabled`);
        if (def.withSound) out.add(`${key}Sound`);
    }
    return out;
}

// 共用 select 選項
const GARBLE_LEVEL     = ['none', 'low', 'medium', 'high', 'full'];
const GARBLE_LEVEL_LBL = ['so_g_none', 'so_g_low', 'so_g_medium', 'so_g_high', 'so_g_full'];
const WHISPER_LEVEL     = ['none', 'low', 'medium', 'high', 'full', 'off'];
const WHISPER_LEVEL_LBL = ['so_g_none', 'so_g_low', 'so_g_medium', 'so_g_high', 'so_g_full', 'so_g_off'];
const TALK_MODE     = ['remove', 'ignore', 'preserve'];
const TALK_MODE_LBL = ['so_t_remove', 'so_t_ignore', 'so_t_preserve'];
const NOTIFY_STYLE     = ['bubble', 'message', 'both'];         // 已有啟用勾選箱，故不需「關閉」
const NOTIFY_STYLE_LBL = ['so_n_bubble', 'so_n_message', 'so_n_both'];
const NOTIFY_DURATION_MAX = 999;

// 聊天室玩家名稱大小：倍率與字級上下限見 features/chat/name-size.js
const NAME_SIZE     = ['hidden', 'small', 'default', 'large', 'max'];
const NAME_SIZE_LBL = ['so_ns_hidden', 'so_ns_small', 'so_ns_default', 'so_ns_large', 'so_ns_max'];

// 貼圖畫質：值即縮放比例的代號，實際比例見 features/performance.js 的 TEXTURE_SCALE
const TEX_QUALITY     = ['normal', 'low', 'lowest'];
const TEX_QUALITY_LBL = ['so_tq_normal', 'so_tq_low', 'so_tq_lowest'];

// FPS 顯示位置。刻意沒有「正中央」—— 那裡是角色與對話框，擋著沒人想要。
const FPS_POS     = ['tl', 'ml', 'bl', 'tc', 'bc', 'tr', 'mr', 'br'];
const FPS_POS_LBL = ['so_fp_tl', 'so_fp_ml', 'so_fp_bl', 'so_fp_tc', 'so_fp_bc', 'so_fp_tr', 'so_fp_mr', 'so_fp_br'];

/**
 * 把 bar 的值正規化：轉數字 → 對齊 step → 夾在 [min, max]。
 * 存檔可能留著舊版 select 的字串（例如 '50'），或使用者手動改壞的值，
 * 一律經過這裡才會拿去用或畫出來。
 */
export function clampBar(def, raw) {
    const min = def.min ?? 0, max = def.max ?? 100, step = def.step || 1;
    let v = Number(raw);
    if (!Number.isFinite(v)) v = Number(def.value);
    v = min + Math.round((v - min) / step) * step;
    return Math.max(min, Math.min(max, v));
}

// 主題色停用條件
const themeOff  = (s) => !s.themeEnabled;                         // 未開主題 → 全部停用
const themeAdv  = (s) => !s.themeEnabled || s.themeMode !== 'advanced'; // 進階色僅進階模式可改

/**
 * 完整設定表。key 即儲存鍵。
 */
export const DEFAULT_FEATURE_SETTINGS = {
    // ───────────────────────── chat 聊天與社交 ─────────────────────────
    instantMessenger: {
        label: 's_instantMessenger', desc: 'sd_instantMessenger',
        type: 'checkbox', value: false, category: 'chat', disabled: () => false, sideEffects: logChange('instantMessenger'),
    },
    augmentChat: {
        label: 's_augmentChat', desc: 'sd_augmentChat',
        type: 'checkbox', value: true, category: 'chat', disabled: () => false, sideEffects: logChange('augmentChat'),
    },
    richOnlineProfile: {
        label: 's_richOnlineProfile', desc: 'sd_richOnlineProfile',
        type: 'checkbox', value: true, category: 'chat', disabled: () => false, sideEffects: logChange('richOnlineProfile'),
    },
    profileEditProtect: {
        label: 's_profileEditProtect', desc: 'sd_profileEditProtect',
        type: 'checkbox', value: true, category: 'chat', disabled: () => false, sideEffects: logChange('profileEditProtect'),
    },
    profileTimezoneOverhead: {
        label: 's_profileTimezoneOverhead', desc: 'sd_profileTimezoneOverhead',
        type: 'checkbox', value: false, category: 'chat', disabled: () => false, sideEffects: logChange('profileTimezoneOverhead'),
    },
    atMentionSelfName: {
        label: 's_atMentionSelfName', desc: 'sd_atMentionSelfName',
        type: 'checkbox', value: false, category: 'chat', disabled: () => false, sideEffects: logChange('atMentionSelfName'),
    },
    changeOthersPose: {
        label: 's_changeOthersPose', desc: 'sd_changeOthersPose',
        type: 'checkbox', value: false, category: 'chat', disabled: () => false, sideEffects: logChange('changeOthersPose'),
    },
    chatInputHistory: {
        label: 's_chatInputHistory', desc: 'sd_chatInputHistory',
        type: 'checkbox', value: false, category: 'chat', disabled: () => false, sideEffects: logChange('chatInputHistory'),
    },
    commandButtons: {
        label: 's_commandButtons', desc: 'sd_commandButtons',
        type: 'checkbox', value: false, category: 'chat', disabled: () => false, sideEffects: logChange('commandButtons'),
    },
    whisperItalic: {
        label: 's_whisperItalic', desc: 'sd_whisperItalic',
        type: 'checkbox', value: true, category: 'chat', disabled: () => false, sideEffects: logChange('whisperItalic'),
    },
    whisperTargetReset: {
        label: 's_whisperTargetReset', desc: 'sd_whisperTargetReset',
        type: 'checkbox', value: true, category: 'chat', disabled: () => false, sideEffects: logChange('whisperTargetReset'),
    },
    persistentWhisper: {
        label: 's_persistentWhisper', desc: 'sd_persistentWhisper',
        type: 'checkbox', value: false, category: 'chat', disabled: () => false, sideEffects: logChange('persistentWhisper'),
    },
    chatColors: {
        label: 's_chatColors', desc: 'sd_chatColors',
        type: 'checkbox', value: true, category: 'chat', disabled: () => false, sideEffects: logChange('chatColors'),
    },
    // 左側勾選箱=啟用通知，右側=樣式（氣泡/信息）。啟用時右側才可切換。
    friendOnlineNotify: {
        label: 's_friendOnlineNotify', desc: 'sd_friendOnlineNotify',
        type: 'select', value: 'bubble', options: NOTIFY_STYLE, optionLabels: NOTIFY_STYLE_LBL, category: 'chat',
        withToggle: true, toggleDefault: false, withSound: true, soundDefault: true,
        disabled: () => false, sideEffects: logChange('friendOnlineNotify'),
    },
    friendOfflineNotify: {
        label: 's_friendOfflineNotify', desc: 'sd_friendOfflineNotify',
        type: 'select', value: 'bubble', options: NOTIFY_STYLE, optionLabels: NOTIFY_STYLE_LBL, category: 'chat',
        withToggle: true, toggleDefault: false, withSound: true, soundDefault: true,
        disabled: () => false, sideEffects: logChange('friendOfflineNotify'),
    },
    friendOnlineNotifyDuration: { label: 's_friendNotifyDuration', desc: 'sd_friendNotifyDuration', type: 'input', subtype: 'number', value: 5, min: 0, max: NOTIFY_DURATION_MAX, step: 1, category: 'chat', hidden: true, disabled: () => false, sideEffects: logChange('friendOnlineNotifyDuration') },
    friendOfflineNotifyDuration: { label: 's_friendNotifyDuration', desc: 'sd_friendNotifyDuration', type: 'input', subtype: 'number', value: 5, min: 0, max: NOTIFY_DURATION_MAX, step: 1, category: 'chat', hidden: true, disabled: () => false, sideEffects: logChange('friendOfflineNotifyDuration') },
    pastProfiles: {
        label: 's_pastProfiles', desc: 'sd_pastProfiles',
        type: 'checkbox', value: false, category: 'chat', disabled: () => false, sideEffects: logChange('pastProfiles'),
    },
    pendingMessages: {
        label: 's_pendingMessages', desc: 'sd_pendingMessages',
        type: 'checkbox', value: true, category: 'chat', disabled: () => false, sideEffects: logChange('pendingMessages'),
    },
    // 信息凍結：捲上去看歷史時凍結新訊息、不被別的插件把畫面拉到底。功能本體是外部插件，
    // 開啟才動態載入，關閉不卸載其他插件共用的實體 —— 開關流程全在 features/chat-scroll-freeze.js，
    // 它掛 lce-setting-changed 監聽，故這裡照舊只記一筆即可。
    chatScrollFreeze: {
        label: 's_chatScrollFreeze', desc: 'sd_chatScrollFreeze',
        type: 'checkbox', value: false, category: 'chat', disabled: () => false, sideEffects: logChange('chatScrollFreeze'),
    },

    // ───────────────────────── theme 主題 ─────────────────────────
    themeEnabled: {
        label: 's_themeEnabled', desc: 'sd_themeEnabled',
        type: 'checkbox', value: false, category: 'theme', disabled: () => false, sideEffects: logChange('themeEnabled'),
    },
    themeMode: {
        // simple = 只填主/強調/文字色，其餘自動衍生；advanced = 逐項填入所有顏色
        label: 's_themeMode', desc: 'sd_themeMode',
        type: 'select', value: 'simple', options: ['simple', 'advanced'], optionLabels: ['so_tm_simple', 'so_tm_advanced'],
        category: 'theme', disabled: themeOff, sideEffects: logChange('themeMode'),
    },
    themeFlatColor: {
        // 開：背景直接填滿主色；關：保留原背景圖並以主色 multiply 疊色（同 Themed）
        label: 's_themeFlatColor', desc: 'sd_themeFlatColor',
        type: 'checkbox', value: false, category: 'theme', disabled: themeOff, sideEffects: logChange('themeFlatColor'),
    },
    // 介面字型：左側勾選啟用，右側填字型名稱（見 features/theme-font.js）。
    // 刻意獨立於 themeEnabled（disabled 恆 false）—— 換字型不必連染色一起開。
    // 缺字時瀏覽器沿 font stack 逐字後退到萬用字型，不需要特別的「雙字元」處理。
    themeFont: {
        // subtype 'font'：點右側欄位會開出「系統已安裝字型」的下拉清單（見 settings-page 的 openFontPicker）。
        label: 's_themeFont', desc: 'sd_themeFont',
        type: 'input', subtype: 'font', value: '', category: 'theme',
        withToggle: true, toggleDefault: false,
        disabled: () => false, sideEffects: logChange('themeFont'),
    },
    // 中文/CJK 字型：獨立於 themeFont 的第二個字型欄位。西文字型（themeFont）常常沒有中文字符，
    // 光靠它換不到中文；這欄專填中文字型，套用時排在西文字型之後、萬用後備之前 ——
    // 於是西文用你選的西文字型、中文用你選的中文字型（見 features/theme-font.js）。同樣獨立於染色開關。
    themeFontCJK: {
        label: 's_themeFontCJK', desc: 'sd_themeFontCJK',
        type: 'input', subtype: 'font', value: '', category: 'theme',
        withToggle: true, toggleDefault: false,
        disabled: () => false, sideEffects: logChange('themeFontCJK'),
    },
    themeMainColor:     { label: 's_c_main',     desc: 'sd_c_main',     type: 'input', subtype: 'color', value: '#202020', category: 'theme', disabled: themeOff, sideEffects: logChange('themeMainColor') },
    themeAccentColor:   { label: 's_c_accent',   desc: 'sd_c_accent',   type: 'input', subtype: 'color', value: '#440171', category: 'theme', disabled: themeOff, sideEffects: logChange('themeAccentColor') },
    themeTextColor:     { label: 's_c_text',     desc: 'sd_c_text',     type: 'input', subtype: 'color', value: '#cccccc', category: 'theme', disabled: themeOff, sideEffects: logChange('themeTextColor') },
    // 進階：強調色狀態
    themeAccentHover:   { label: 's_c_accentHover',   desc: 'sd_c_state', type: 'input', subtype: 'color', value: '#5a0194', category: 'theme', sectionBreakBefore: true, disabled: themeAdv, sideEffects: logChange('themeAccentHover') },
    themeAccentDisabled:{ label: 's_c_accentDisabled',desc: 'sd_c_state', type: 'input', subtype: 'color', value: '#2e014d', category: 'theme', disabled: themeAdv, sideEffects: logChange('themeAccentDisabled') },
    // 進階：元件（按鈕）狀態
    themeElement:       { label: 's_c_element',       desc: 'sd_c_button',type: 'input', subtype: 'color', value: '#2e2e2e', category: 'theme', disabled: themeAdv, sideEffects: logChange('themeElement') },
    themeElementHover:  { label: 's_c_elementHover',  desc: 'sd_c_button',type: 'input', subtype: 'color', value: '#4a4a4a', category: 'theme', disabled: themeAdv, sideEffects: logChange('themeElementHover') },
    themeElementDisabled:{label: 's_c_elementDisabled',desc:'sd_c_button',type: 'input', subtype: 'color', value: '#1a1a1a', category: 'theme', disabled: themeAdv, sideEffects: logChange('themeElementDisabled') },
    themeElementHint:   { label: 's_c_elementHint',   desc: 'sd_c_button',type: 'input', subtype: 'color', value: '#4a4a4a', category: 'theme', disabled: themeAdv, sideEffects: logChange('themeElementHint') },
    // 進階：文字狀態
    themeTextDisabled:  { label: 's_c_textDisabled',  desc: 'sd_c_text2', type: 'input', subtype: 'color', value: '#a3a3a3', category: 'theme', disabled: themeAdv, sideEffects: logChange('themeTextDisabled') },
    themeTextShadow:    { label: 's_c_textShadow',    desc: 'sd_c_text2', type: 'input', subtype: 'color', value: '#a3a3a3', category: 'theme', disabled: themeAdv, sideEffects: logChange('themeTextShadow') },
    // 進階：狀態色（房間/物品）
    themeInvalid:    { label: 's_c_invalid',    desc: 'sd_c_status', type: 'input', subtype: 'color', value: '#870c0c', category: 'theme', disabled: themeAdv, sideEffects: logChange('themeInvalid') },
    themeEquipped:   { label: 's_c_equipped',   desc: 'sd_c_status', type: 'input', subtype: 'color', value: '#3575b5', category: 'theme', disabled: themeAdv, sideEffects: logChange('themeEquipped') },
    themeCrafted:    { label: 's_c_crafted',    desc: 'sd_c_status', type: 'input', subtype: 'color', value: '#aaa235', category: 'theme', disabled: themeAdv, sideEffects: logChange('themeCrafted') },
    themeBlocked:    { label: 's_c_blocked',    desc: 'sd_c_status', type: 'input', subtype: 'color', value: '#870c0c', category: 'theme', disabled: themeAdv, sideEffects: logChange('themeBlocked') },
    themeLimited:    { label: 's_c_limited',    desc: 'sd_c_status', type: 'input', subtype: 'color', value: '#9d6600', category: 'theme', disabled: themeAdv, sideEffects: logChange('themeLimited') },
    themeAllowed:    { label: 's_c_allowed',    desc: 'sd_c_status', type: 'input', subtype: 'color', value: '#008800', category: 'theme', disabled: themeAdv, sideEffects: logChange('themeAllowed') },
    themeRoomFriend: { label: 's_c_roomFriend', desc: 'sd_c_status', type: 'input', subtype: 'color', value: '#008800', category: 'theme', disabled: themeAdv, sideEffects: logChange('themeRoomFriend') },
    themeRoomBlocked:{ label: 's_c_roomBlocked',desc: 'sd_c_status', type: 'input', subtype: 'color', value: '#870c0c', category: 'theme', disabled: themeAdv, sideEffects: logChange('themeRoomBlocked') },
    themeRoomGame:   { label: 's_c_roomGame',   desc: 'sd_c_status', type: 'input', subtype: 'color', value: '#3575b5', category: 'theme', disabled: themeAdv, sideEffects: logChange('themeRoomGame') },
    // 紀錄（3 組）+ 恢復預設。run(s) 收到目前設定物件進行快照/還原。
    themeSlot: {
        label: 's_themeSlot', desc: 'sd_themeSlot',
        type: 'select', value: '1', options: ['1', '2', '3'], category: 'theme',
        sectionBreakBefore: true,
        disabled: themeOff, sideEffects: logChange('themeSlot'),
    },
    saveThemeSlot: {
        label: 's_saveThemeSlot', desc: 'sd_saveThemeSlot', type: 'action', category: 'theme',
        actionLabel: 's_saveThemeSlot_btn', actionDoneLabel: 's_saveThemeSlot_done', disabled: themeOff,
        run: themeActions.saveThemeSlot,
    },
    loadThemeSlot: {
        label: 's_loadThemeSlot', desc: 'sd_loadThemeSlot', type: 'action', category: 'theme',
        actionLabel: 's_loadThemeSlot_btn', actionDoneLabel: 's_loadThemeSlot_done', disabled: themeOff,
        run: themeActions.loadThemeSlot,
    },
    resetTheme: {
        label: 's_resetTheme', desc: 'sd_resetTheme', type: 'action', category: 'theme',
        actionLabel: 's_resetTheme_btn', actionDoneLabel: 's_resetTheme_done', disabled: themeOff,
        run: themeActions.resetTheme,
    },

    // ───────────────────────── ui UI 替換 ─────────────────────────
    // 橫式 / 直式登入是一對：依螢幕方向各自決定要不要用 LCE 的登入頁，
    // 關掉的那個方向會退回 BC 原生登入頁。兩者都是全域設定（ui 分類），
    // 所以登入頁的設定浮層與遊戲內設定頁改的是同一份值。
    horizontalLogin: {
        label: 's_horizontalLogin', desc: 'sd_horizontalLogin',
        type: 'checkbox', value: true, category: 'ui', disabled: () => false, sideEffects: logChange('horizontalLogin'),
    },
    verticalLogin: {
        label: 's_verticalLogin', desc: 'sd_verticalLogin',
        type: 'checkbox', value: false, category: 'ui', disabled: () => false, sideEffects: logChange('verticalLogin'),
    },
    verticalChatSearch: {
        label: 's_verticalChatSearch', desc: 'sd_verticalChatSearch',
        type: 'checkbox', value: false, category: 'ui', disabled: () => false, sideEffects: logChange('verticalChatSearch'),
    },
    verticalChatRoom: {
        label: 's_verticalChatRoom', desc: 'sd_verticalChatRoom',
        type: 'checkbox', value: false, category: 'ui', disabled: () => false, sideEffects: logChange('verticalChatRoom'),
    },
    // BC R134+ 資料頁（InformationSheet）舊式兩欄版面，實作在 features/social/info-sheet-layout.js。
    // 預設關閉＝原生三欄；開啟後需重新開啟資料頁才生效。
    profileLegacyUI: {
        label: 's_profileLegacyUI', desc: 'sd_profileLegacyUI',
        type: 'checkbox', value: false, category: 'ui', disabled: () => false, sideEffects: logChange('profileLegacyUI'),
    },
    // BC R135 起聊天室角色名稱字級隨角色縮放（人多時變小）。預設＝BC 原生，
    // 其餘檔位由 features/chat/name-size.js 攔 DrawCharacterName 處理，改完即時生效。
    chatNameSize: {
        label: 's_chatNameSize', desc: 'sd_chatNameSize',
        type: 'select', value: 'default', options: NAME_SIZE, optionLabels: NAME_SIZE_LBL,
        category: 'ui', disabled: () => false, sideEffects: logChange('chatNameSize'),
    },
    // LCE 自己的介面配色。與 theme 分類（BC 主題）無關 —— 那邊染的是 BC 本體，
    // 這幾個染的是 LCE 自己畫出來的東西，所以主題關著也有效。
    // 套用在 features/ui-colors.js，改完即時生效。
    loginAccentColor: {
        label: 's_loginAccentColor', desc: 'sd_loginAccentColor',
        type: 'input', subtype: 'color', value: '#7214ff', category: 'ui',
        sectionBreakBefore: true,
        disabled: () => false, sideEffects: logChange('loginAccentColor'),
    },
    sysMsgBgColor: {
        label: 's_sysMsgBgColor', desc: 'sd_sysMsgBgColor',
        type: 'input', subtype: 'color', value: '#ba9eff', category: 'ui',
        disabled: () => false, sideEffects: logChange('sysMsgBgColor'),
    },
    sysMsgTextColor: {
        label: 's_sysMsgTextColor', desc: 'sd_sysMsgTextColor',
        type: 'input', subtype: 'color', value: '#000000', category: 'ui',
        disabled: () => false, sideEffects: logChange('sysMsgTextColor'),
    },
    commanderBtnColor: {
        label: 's_commanderBtnColor', desc: 'sd_commanderBtnColor',
        type: 'input', subtype: 'color', value: '#4b0082', category: 'ui',
        disabled: () => false, sideEffects: logChange('commanderBtnColor'),
    },
    notifyBubbleColor: {
        label: 's_notifyBubbleColor', desc: 'sd_notifyBubbleColor',
        type: 'input', subtype: 'color', value: '#ba9eff', category: 'ui',
        disabled: () => false, sideEffects: logChange('notifyBubbleColor'),
    },
    notifyBubbleTextColor: {
        label: 's_notifyBubbleTextColor', desc: 'sd_notifyBubbleTextColor',
        type: 'input', subtype: 'color', value: '#1a0033', category: 'ui',
        disabled: () => false, sideEffects: logChange('notifyBubbleTextColor'),
    },
    // 設定頁下方的說明框（drawTooltip）。這兩個是 canvas 繪製，不吃 CSS 變數，
    // 由 settings-page.js 自己讀。
    //
    // 預設值刻意保持 BC/WCE 原本的黃底黑字，而且必須是「這兩個值」——
    // BC 主題的染色引擎是靠比對顏色來換色的（#ffff88 → element、#000000 → text，
    // 見 features/theme.js 的 KNOWN 對照表）。維持原值，開主題時說明框才會跟著染色；
    // 一旦改成別的顏色，就等於明講「我要這個顏色」，主題不會再插手。
    tooltipBgColor: {
        label: 's_tooltipBgColor', desc: 'sd_tooltipBgColor',
        type: 'input', subtype: 'color', value: '#ffff88', category: 'ui',
        disabled: () => false, sideEffects: logChange('tooltipBgColor'),
    },
    tooltipTextColor: {
        label: 's_tooltipTextColor', desc: 'sd_tooltipTextColor',
        type: 'input', subtype: 'color', value: '#000000', category: 'ui',
        disabled: () => false, sideEffects: logChange('tooltipTextColor'),
    },

    // ───────────────────────── immersion 沉浸體驗 ─────────────────────────
    // 表情引擎總開關。開啟後 LCE 會接管 BC 的表情與姿勢系統：CharacterSetFacialExpression
    // 被改導進 250ms 佇列引擎，BC 原本的函式本體不再執行。因此預設關閉、需明示同意，
    // 下面兩項表情功能也必須靠它才能開（同 WCE 的 animationEngine）。
    animationEngine: {
        label: 's_animationEngine', desc: 'sd_animationEngine',
        type: 'checkbox', value: false, category: 'immersion', disabled: () => false,
        sideEffects: applyAnimationEngineSetting,
    },
    autoArousalExpression: {
        label: 's_autoArousalExpression', desc: 'sd_autoArousalExpression',
        type: 'checkbox', value: false, category: 'immersion',
        disabled: (s) => !s.animationEngine, sideEffects: logChange('autoArousalExpression'),
    },
    autoMouthOnTalk: {
        label: 's_autoMouthOnTalk', desc: 'sd_autoMouthOnTalk',
        type: 'checkbox', value: false, category: 'immersion', disabled: () => false, sideEffects: logChange('autoMouthOnTalk'),
    },
    urlAsOoc: {
        label: 's_urlAsOoc', desc: 'sd_urlAsOoc',
        type: 'checkbox', value: true, category: 'immersion', disabled: () => false, sideEffects: logChange('urlAsOoc'),
    },
    activityExpressions: {
        label: 's_activityExpressions', desc: 'sd_activityExpressions',
        type: 'checkbox', value: false, category: 'immersion',
        disabled: (s) => !s.animationEngine, sideEffects: logChange('activityExpressions'),
    },
    arousalGrowthAmount: {
        // 左側開關（arousalGrowthAmountEnabled），關閉時右側無法填值。0~100，100 = 原本 10 倍。
        label: 's_arousalGrowthAmount', desc: 'sd_arousalGrowthAmount',
        type: 'input', value: '0', category: 'immersion',
        withToggle: true, toggleDefault: false, disabled: () => false, sideEffects: logChange('arousalGrowthAmount'),
    },
    stutters: {
        label: 's_stutters', desc: 'sd_stutters',
        type: 'checkbox', value: false, category: 'immersion', disabled: () => false, sideEffects: logChange('stutters'),
    },
    antiDeaf: {
        label: 's_antiDeaf', desc: 'sd_antiDeaf',
        type: 'checkbox', value: false, category: 'immersion',
        disabled: () => false, sideEffects: logChange('antiDeaf'),
    },
    echoMouthPull: {
        label: 's_echoMouthPull', desc: 'sd_echoMouthPull',
        type: 'checkbox', value: true, category: 'immersion',
        disabled: () => false, sideEffects: logChange('echoMouthPull'),
    },
    chatEmoticons: {
        label: 's_chatEmoticons', desc: 'sd_chatEmoticons', type: 'checkbox', value: false,
        category: 'immersion', disabled: s => !s.animationEngine,
    },
    richerActivitySounds: {
        label: 's_richerActivitySounds', desc: 'sd_richerActivitySounds', type: 'checkbox', value: false,
        category: 'immersion', disabled: () => false,
    },
    petsuitAnimation: {
        label: 's_petsuitAnimation', desc: 'sd_petsuitAnimation', type: 'checkbox', value: false,
        category: 'immersion', disabled: s => !s.animationEngine,
    },
    petsuitAnimationCycles: {
        label: 's_petsuitAnimationCycles', desc: 'sd_petsuitAnimationCycles', type: 'bar', value: 4,
        min: 1, max: 20, step: 1, category: 'immersion', disabled: s => !s.animationEngine || !s.petsuitAnimation,
    },
    petsuitAnimationDelay: {
        label: 's_petsuitAnimationDelay', desc: 'sd_petsuitAnimationDelay', type: 'bar', value: 350,
        min: 100, max: 1000, step: 50, category: 'immersion', disabled: s => !s.animationEngine || !s.petsuitAnimation,
    },
    petsuitAnimationPosition: {
        label: 's_petsuitAnimationPosition', desc: 'sd_petsuitAnimationPosition', type: 'select', value: 'bl',
        options: ['tl', 'bl', 'tr', 'br'], optionLabels: ['so_fp_tl', 'so_fp_bl', 'so_fp_tr', 'so_fp_br'],
        dropdown: true, category: 'immersion', disabled: s => !s.animationEngine || !s.petsuitAnimation,
    },
    // 獨立於「寵物服動作」：即使沒開動作按鈕，也能接收並顯示他人的左右交替。
    petsuitAlternate: {
        label: 's_petsuitAlternate', desc: 'sd_petsuitAlternate', type: 'checkbox', value: true,
        category: 'immersion', disabled: () => false,
    },
    antiGarble: {
        label: 's_antiGarble', desc: 'sd_antiGarble',
        type: 'checkbox', value: false, category: 'immersion', disabled: () => false, sideEffects: logChange('antiGarble'),
    },
    antiGarbleChatLevel: {
        label: 's_antiGarbleChatLevel', desc: 'sd_antiGarbleChatLevel',
        type: 'select', value: 'full', options: GARBLE_LEVEL, optionLabels: GARBLE_LEVEL_LBL, category: 'immersion',
        disabled: (s) => !s.antiGarble, sideEffects: logChange('antiGarbleChatLevel'),
    },
    antiGarbleChatStutter: {
        label: 's_antiGarbleChatStutter', desc: 'sd_antiGarbleChatStutter',
        type: 'select', value: 'preserve', options: TALK_MODE, optionLabels: TALK_MODE_LBL, category: 'immersion',
        disabled: (s) => !s.antiGarble || s.antiGarbleChatLevel === 'full', sideEffects: logChange('antiGarbleChatStutter'),
    },
    antiGarbleChatBabyTalk: {
        label: 's_antiGarbleChatBabyTalk', desc: 'sd_antiGarbleChatBabyTalk',
        type: 'select', value: 'preserve', options: TALK_MODE, optionLabels: TALK_MODE_LBL, category: 'immersion',
        disabled: (s) => !s.antiGarble || s.antiGarbleChatLevel === 'full', sideEffects: logChange('antiGarbleChatBabyTalk'),
    },
    antiGarbleWhisperLevel: {
        label: 's_antiGarbleWhisperLevel', desc: 'sd_antiGarbleWhisperLevel',
        type: 'select', value: 'full', options: WHISPER_LEVEL, optionLabels: WHISPER_LEVEL_LBL, category: 'immersion',
        disabled: (s) => !s.antiGarble, sideEffects: logChange('antiGarbleWhisperLevel'),
    },
    antiGarbleWhisperStutter: {
        label: 's_antiGarbleWhisperStutter', desc: 'sd_antiGarbleWhisperStutter',
        type: 'select', value: 'preserve', options: TALK_MODE, optionLabels: TALK_MODE_LBL, category: 'immersion',
        disabled: (s) => !s.antiGarble || ['off', 'full'].includes(s.antiGarbleWhisperLevel), sideEffects: logChange('antiGarbleWhisperStutter'),
    },
    antiGarbleWhisperBabyTalk: {
        label: 's_antiGarbleWhisperBabyTalk', desc: 'sd_antiGarbleWhisperBabyTalk',
        type: 'select', value: 'preserve', options: TALK_MODE, optionLabels: TALK_MODE_LBL, category: 'immersion',
        disabled: (s) => !s.antiGarble || ['off', 'full'].includes(s.antiGarbleWhisperLevel), sideEffects: logChange('antiGarbleWhisperBabyTalk'),
    },

    // ───────────────────────── animal 動物動畫 ─────────────────────────
    animalEars: { label: 's_animalEars', desc: 'sd_animalEars', type: 'checkbox', value: false, category: 'animal', disabled: () => false },
    animalEarsInterval: { label: 's_animalEarsInterval', desc: 'sd_animalEarsInterval', type: 'bar', value: 30, min: 10, max: 999, step: 1, category: 'animal', disabled: s => !s.animalEars },
    animalEarsCycles: { label: 's_animalEarsCycles', desc: 'sd_animalEarsCycles', type: 'bar', value: 9, min: 1, max: MAX_CYCLES, step: 1, category: 'animal', disabled: s => !s.animalEars },
    animalEarsDelay: { label: 's_animalEarsDelay', desc: 'sd_animalEarsDelay', type: 'bar', value: 150, min: MIN_DELAY, max: MAX_DELAY, step: 10, category: 'animal', disabled: s => !s.animalEars },
    animalEarsSave1: { label: 's_animalEarsSave1', desc: 'sd_animalEarsSave1', type: 'action', category: 'animal', actionLabel: 's_btn_save_pose', actionDoneLabel: 's_msg_anim_saved', disabled: () => false, run: (draft) => saveAnimalPose('Ears', 1, draft) },
    animalEarsSave2: { label: 's_animalEarsSave2', desc: 'sd_animalEarsSave2', type: 'action', category: 'animal', actionLabel: 's_btn_save_pose', actionDoneLabel: 's_msg_anim_saved', disabled: () => false, run: (draft) => saveAnimalPose('Ears', 2, draft) },
    animalEarsClear: { label: 's_animalEarsClear', desc: 'sd_animalEarsClear', type: 'action', category: 'animal', actionLabel: 's_btn_clear_anim', actionDoneLabel: 's_msg_anim_cleared', disabled: () => false, run: (draft) => clearAnimalAnim('Ears', draft) },

    animalTails: { label: 's_animalTails', desc: 'sd_animalTails', type: 'checkbox', value: false, category: 'animal', disabled: () => false, sectionBreakBefore: true },
    animalTailsInterval: { label: 's_animalTailsInterval', desc: 'sd_animalTailsInterval', type: 'bar', value: 30, min: 10, max: 999, step: 1, category: 'animal', disabled: s => !s.animalTails },
    animalTailsCycles: { label: 's_animalTailsCycles', desc: 'sd_animalTailsCycles', type: 'bar', value: 9, min: 1, max: MAX_CYCLES, step: 1, category: 'animal', disabled: s => !s.animalTails },
    animalTailsDelay: { label: 's_animalTailsDelay', desc: 'sd_animalTailsDelay', type: 'bar', value: 200, min: MIN_DELAY, max: MAX_DELAY, step: 10, category: 'animal', disabled: s => !s.animalTails },
    animalTailsSave1: { label: 's_animalTailsSave1', desc: 'sd_animalTailsSave1', type: 'action', category: 'animal', actionLabel: 's_btn_save_pose', actionDoneLabel: 's_msg_anim_saved', disabled: () => false, run: (draft) => saveAnimalPose('Tails', 1, draft) },
    animalTailsSave2: { label: 's_animalTailsSave2', desc: 'sd_animalTailsSave2', type: 'action', category: 'animal', actionLabel: 's_btn_save_pose', actionDoneLabel: 's_msg_anim_saved', disabled: () => false, run: (draft) => saveAnimalPose('Tails', 2, draft) },
    animalTailsClear: { label: 's_animalTailsClear', desc: 'sd_animalTailsClear', type: 'action', category: 'animal', actionLabel: 's_btn_clear_anim', actionDoneLabel: 's_msg_anim_cleared', disabled: () => false, run: (draft) => clearAnimalAnim('Tails', draft) },

    animalWings: { label: 's_animalWings', desc: 'sd_animalWings', type: 'checkbox', value: false, category: 'animal', disabled: () => false, sectionBreakBefore: true },
    animalWingsInterval: { label: 's_animalWingsInterval', desc: 'sd_animalWingsInterval', type: 'bar', value: 30, min: 10, max: 999, step: 1, category: 'animal', disabled: s => !s.animalWings },
    animalWingsCycles: { label: 's_animalWingsCycles', desc: 'sd_animalWingsCycles', type: 'bar', value: 3, min: 1, max: MAX_CYCLES, step: 1, category: 'animal', disabled: s => !s.animalWings },
    animalWingsDelay: { label: 's_animalWingsDelay', desc: 'sd_animalWingsDelay', type: 'bar', value: 500, min: MIN_DELAY, max: MAX_DELAY, step: 10, category: 'animal', disabled: s => !s.animalWings },
    animalWingsSave1: { label: 's_animalWingsSave1', desc: 'sd_animalWingsSave1', type: 'action', category: 'animal', actionLabel: 's_btn_save_pose', actionDoneLabel: 's_msg_anim_saved', disabled: () => false, run: (draft) => saveAnimalPose('Wings', 1, draft) },
    animalWingsSave2: { label: 's_animalWingsSave2', desc: 'sd_animalWingsSave2', type: 'action', category: 'animal', actionLabel: 's_btn_save_pose', actionDoneLabel: 's_msg_anim_saved', disabled: () => false, run: (draft) => saveAnimalPose('Wings', 2, draft) },
    animalWingsClear: { label: 's_animalWingsClear', desc: 'sd_animalWingsClear', type: 'action', category: 'animal', actionLabel: 's_btn_clear_anim', actionDoneLabel: 's_msg_anim_cleared', disabled: () => false, run: (draft) => clearAnimalAnim('Wings', draft) },

    // ───────────────────────── wardrobe 衣櫃 ─────────────────────────
    extendedWardrobe: {
        label: 's_extendedWardrobe', desc: 'sd_extendedWardrobe',
        type: 'checkbox', value: false, category: 'wardrobe', disabled: () => false, sideEffects: logChange('extendedWardrobe'),
    },
    layeringHide: {
        label: 's_layeringHide', desc: 'sd_layeringHide',
        type: 'checkbox', value: false, category: 'wardrobe', disabled: () => false, sideEffects: logChange('layeringHide'),
    },
    grantWardrobe: {
        // 動作按鈕（座標同其他項）：直接取得私人房間衣櫃，點下顯示回饋。
        label: 's_grantWardrobe', desc: 'sd_grantWardrobe',
        type: 'action', category: 'wardrobe', disabled: () => false,
        actionLabel: 's_grantWardrobe_btn', actionDoneLabel: 's_grantWardrobe_done',
        run: grantWardrobe,
    },

    // ───────────────────────── performance 性能 ─────────────────────────
    automateCacheClear: {
        label: 's_automateCacheClear', desc: 'sd_automateCacheClear',
        type: 'checkbox', value: true, category: 'performance', disabled: () => false, sideEffects: logChange('automateCacheClear'),
    },
    manualCacheClear: {
        label: 's_manualCacheClear', desc: 'sd_manualCacheClear',
        type: 'checkbox', value: false, category: 'performance', disabled: () => false, sideEffects: logChange('manualCacheClear'),
    },
    // 以下為性能細項（預設：全關）。每項都是「左側勾選箱＝開關、右側＝參數」的複合控制項。
    //
    // 訊息節約分成兩段，對應兩種成本（移植自 Liko - CCM）：
    //   scrollMaxMessages  可見數。超出的舊訊息掛 content-visibility:auto，讓瀏覽器跳過
    //                      排版與繪製 —— 訊息仍在 DOM 裡，其他插件照樣抓得到。
    //   autoPruneMessages  自動清除。訊息數真的多到吃記憶體時才物理移除最舊的，
    //                      一律停在目前房間分隔線之前，且清完固定留 PRUNE_KEEP 條。
    // 往回捲看歷史時兩者都會暫停，不會把正在看的內容藏起來或刪掉。
    scrollMaxMessages: {
        label: 's_scrollMaxMessages', desc: 'sd_scrollMaxMessages',
        type: 'bar', value: 50, min: 25, max: 100, step: 5, category: 'performance',
        withToggle: true, toggleDefault: false,
        disabled: () => false, sideEffects: logChange('scrollMaxMessages'),
    },
    autoPruneMessages: {
        label: 's_autoPruneMessages', desc: 'sd_autoPruneMessages',
        type: 'bar', value: 1000, min: 500, max: 5000, step: 100, category: 'performance',
        withToggle: true, toggleDefault: false,
        disabled: () => false, sideEffects: logChange('autoPruneMessages'),
    },
    // 舊版的 reduceTextureQuality 是布林、且實際上只設了 LINEAR 過濾（BC 本來就設了，等於沒作用）。
    // 改名換型別，讓載入時的未知鍵清理順手把舊值丟掉，不必寫遷移。
    textureQuality: {
        label: 's_textureQuality', desc: 'sd_textureQuality',
        type: 'select', value: 'normal', options: TEX_QUALITY, optionLabels: TEX_QUALITY_LBL,
        category: 'performance', withToggle: true, toggleDefault: false,
        disabled: () => false, sideEffects: logChange('textureQuality'),
    },
    staggerCharacterBuild: {
        label: 's_staggerCharacterBuild', desc: 'sd_staggerCharacterBuild',
        type: 'checkbox', value: false, category: 'performance', disabled: () => false,
        sideEffects: logChange('staggerCharacterBuild'),
    },
    // 同上：舊版 lowFrameRate 是布林（固定 30fps），改名成可調上限。
    lowFrameRateFps: {
        label: 's_lowFrameRateFps', desc: 'sd_lowFrameRateFps',
        type: 'bar', value: 30, min: 10, max: 45, step: 5, category: 'performance',
        withToggle: true, toggleDefault: false,
        disabled: () => false, sideEffects: logChange('lowFrameRateFps'),
    },
    showFps: {
        label: 's_showFps', desc: 'sd_showFps',
        type: 'select', value: 'tl', options: FPS_POS, optionLabels: FPS_POS_LBL,
        category: 'performance', withToggle: true, toggleDefault: false,
        disabled: () => false, sideEffects: logChange('showFps'),
    },

    // ───────────────────────── cheats 作弊與反作弊 ─────────────────────────
    antiCheatLevel: {
        // 左側開關（antiCheatLevelEnabled），關閉 = 不啟用；已移除「停用」選項。
        label: 's_antiCheatLevel', desc: 'sd_antiCheatLevel',
        type: 'select', value: 'whitelist', dropdown: true,
        options:      ['blacklist', 'friend', 'whitelist', 'lover', 'owner', 'self'],
        optionLabels: ['so_ac_blacklist', 'so_ac_friend', 'so_ac_whitelist', 'so_ac_lover', 'so_ac_owner', 'so_ac_self'],
        category: 'cheats', withToggle: true, toggleDefault: false, disabled: () => false, sideEffects: logChange('antiCheatLevel'),
    },
    antiCheatBlacklist: {
        label: 's_antiCheatBlacklist', desc: 'sd_antiCheatBlacklist',
        type: 'checkbox', value: false, category: 'cheats', disabled: () => false, sideEffects: logChange('antiCheatBlacklist'),
    },
    uwall: {
        label: 's_uwall', desc: 'sd_uwall',
        type: 'checkbox', value: false, category: 'cheats', disabled: () => false, sideEffects: logChange('uwall'),
    },
    lockpick: {
        label: 's_lockpick', desc: 'sd_lockpick',
        type: 'checkbox', value: false, category: 'cheats', disabled: () => false, sideEffects: logChange('lockpick'),
    },
    allowLayeringWhileBound: {
        label: 's_allowLayeringWhileBound', desc: 'sd_allowLayeringWhileBound',
        type: 'checkbox', value: false, category: 'cheats', disabled: () => false, sideEffects: logChange('allowLayeringWhileBound'),
    },
    autoStruggle: {
        label: 's_autoStruggle', desc: 'sd_autoStruggle',
        type: 'checkbox', value: false, category: 'cheats', disabled: () => false, sideEffects: logChange('autoStruggle'),
    },
    allowIMBypassBCX: {
        label: 's_allowIMBypassBCX', desc: 'sd_allowIMBypassBCX',
        type: 'checkbox', value: false, category: 'cheats', disabled: () => false, sideEffects: logChange('allowIMBypassBCX'),
    },

    // ───────────────────────── misc 雜項 ─────────────────────────
    relogin: {
        label: 's_relogin', desc: 'sd_relogin',
        type: 'checkbox', value: true, category: 'misc', disabled: () => false, sideEffects: logChange('relogin'),
    },
    confirmLeave: {
        label: 's_confirmLeave', desc: 'sd_confirmLeave',
        type: 'checkbox', value: true, category: 'misc', disabled: () => false, sideEffects: logChange('confirmLeave'),
    },
    customContentDomainCheck: {
        label: 's_customContentDomainCheck', desc: 'sd_customContentDomainCheck',
        type: 'checkbox', value: true, category: 'misc', disabled: () => false, sideEffects: logChange('customContentDomainCheck'),
    },
    ghostNewUsers: {
        label: 's_ghostNewUsers', desc: 'sd_ghostNewUsers',
        type: 'checkbox', value: false, category: 'misc', disabled: () => false, sideEffects: logChange('ghostNewUsers'),
    },
    // 安全詞回復時不自動收緊互動權限（見 features/safeword.js）。預設關閉。
    safewordKeepPermission: {
        label: 's_safewordKeepPermission', desc: 'sd_safewordKeepPermission',
        type: 'checkbox', value: false, category: 'misc', disabled: () => false, sideEffects: logChange('safewordKeepPermission'),
    },
    // 混合區／女性區快速切換：在聊天搜尋畫面加一顆切換鈕（見 features/region-switch.js）。預設關閉。
    regionSwitch: {
        label: 's_regionSwitch', desc: 'sd_regionSwitch',
        type: 'checkbox', value: false, category: 'misc', disabled: () => false, sideEffects: logChange('regionSwitch'),
    },
    // 「查詢他人插件」群組（設定頁上是一列：標題文字 + 兩個勾選箱，標題本身沒有勾選箱）。
    // 指令 /versions 一律可用；這兩個是額外的入口按鈕。查詢走原廠 ModSdkModsQuery，對方需開啟
    // 「在線／回應他人的模組列表查詢」。預設關閉。
    // 對話選單按鈕：點開玩家對話時，在「離開本選單」上方多一顆查詢按鈕（見 features/social/addon-dialog.js）。
    addonQueryDialog: {
        label: 's_addonQueryDialog', desc: 'sd_addonQueryDialog',
        type: 'checkbox', value: false, category: 'misc', disabled: () => false, sideEffects: logChange('addonQueryDialog'),
    },
    // 個人頁面按鈕：資料頁分頁列新增「插件」分頁，查詢並列出對方的插件清單（見 features/social/addon-query.js）。
    // 分頁列由 profileLegacyUI（舊式 Profile UI）產生，所以兩個都開才會出現。
    profileAddonQuery: {
        label: 's_profileAddonQuery', desc: 'sd_profileAddonQuery',
        type: 'checkbox', value: false, category: 'misc', disabled: () => false, sideEffects: logChange('profileAddonQuery'),
    },
    // 沒有床／嬰兒床也能使用被子（ItemAddon 的 Covers，見 features/misc.js）。預設關閉。
    coversWithoutBed: {
        label: 's_coversWithoutBed', desc: 'sd_coversWithoutBed',
        type: 'checkbox', value: false, category: 'misc', disabled: () => false, sideEffects: logChange('coversWithoutBed'),
    },
    // 註：指令系統（/lce、/w、/beep…）沒有開關 —— 它是必要功能，一律啟用。
    // 個人資料、偏好設定等頁面不畫角色腳下的名稱（見 features/hide-profile-names.js）。預設啟用。
    hideProfileNames: {
        label: 's_hideProfileNames', desc: 'sd_hideProfileNames',
        type: 'checkbox', value: true, category: 'misc', disabled: () => false, sideEffects: logChange('hideProfileNames'),
    },

    // ───────────────────────── hotfix 熱修 ─────────────────────────
    // 這一頁不只放 BCX 熱修，所以頁面第一列留給其他熱修／修正項（版面座標見 settings-page.js 的 settingLayouts）。
    // 隱藏興奮條（含掛在 DrawArousalMeter 上的第三方 HUD）於聊天室角色對話畫面（見 docs/hidden-arousal.md）。預設關閉。
    hideArousalMeter: {
        label: 's_hideArousalMeter', desc: 'sd_hideArousalMeter',
        type: 'checkbox', value: false, category: 'hotfix', disabled: () => false, sideEffects: logChange('hideArousalMeter'),
    },
    // 檢測永遠可用；熱修與遠端修復按鈕各自獨立。
    bcxCurseHotfixCheck: {
        label: 's_bcxCurseHotfixCheck', desc: 'sd_bcxCurseHotfixCheck',
        type: 'action', category: 'hotfix', disabled: () => false,
        actionLabel: 's_bcxCurseHotfixCheck', actionDoneLabel: 's_bcxCurseHotfixCheck', run: runBcxCurseCheck,
    },
    bcxCurseHotfix: {
        label: 's_bcxCurseHotfix', desc: 'sd_bcxCurseHotfix',
        type: 'checkbox', value: false, category: 'hotfix', disabled: () => false, sideEffects: logChange('bcxCurseHotfix'),
    },
    bcxCurseHotfixSub: {
        label: 's_bcxCurseHotfixSub', desc: 'sd_bcxCurseHotfixSub',
        type: 'checkbox', value: false, category: 'hotfix', disabled: () => false, sideEffects: logChange('bcxCurseHotfixSub'),
    },

    // ───────────────────────── hidden 隱藏（不顯示於設定頁）─────────────────────────
    // 3 組主題紀錄快照；由 saveThemeSlot / loadThemeSlot 存取。
    // global: true —— 分類是 hidden，但內容純粹是主題色。主題已改全域共用，
    // 快照若留在各帳號，會變成「在 A 帳號存的主題到 B 帳號讀不到」。
    themeSlots: { type: 'hidden', value: [null, null, null], category: 'hidden', global: true, disabled: () => false },
    // BCX 視覺白名單在超過 10 人時的分頁錯誤（見 features/hotfix/bcx-seeing-whitelist.js）。
    bcxSeeingWhitelist: {
        label: 's_bcxSeeingWhitelistHotfix', desc: 'sd_bcxSeeingWhitelistHotfix',
        type: 'select', value: 'whitelist', options: ['whitelist', 'all'], optionLabels: ['so_bcxwl_whitelist', 'so_bcxwl_all'],
        category: 'hotfix', withToggle: true, toggleDefault: false, disabled: () => false, sideEffects: logChange('bcxSeeingWhitelist'),
    },
    
    // 動物動畫的狀態儲存 (Ears, Tails, Wings)
    animalEarsState1: { type: 'object', value: null, category: 'hidden', disabled: () => false },
    animalEarsState2: { type: 'object', value: null, category: 'hidden', disabled: () => false },
    animalTailsState1: { type: 'object', value: null, category: 'hidden', disabled: () => false },
    animalTailsState2: { type: 'object', value: null, category: 'hidden', disabled: () => false },
    animalWingsState1: { type: 'object', value: null, category: 'hidden', disabled: () => false },
    animalWingsState2: { type: 'object', value: null, category: 'hidden', disabled: () => false },
};

/**
 * 產生只含預設值的物件（用於初始化 / 補齊缺漏）。
 * action 型別無值；withToggle 會額外產生 `<key>Enabled` 布林。
 */
export function defaultValues() {
    const out = {};
    for (const [key, def] of Object.entries(DEFAULT_FEATURE_SETTINGS)) {
        if (def.type === 'action') continue;
        // 陣列/物件預設值淺拷貝，避免多個設定物件共用同一參考
        out[key] = Array.isArray(def.value) ? def.value.slice() : def.value;
        if (def.withToggle) out[`${key}Enabled`] = def.toggleDefault ?? false;
        if (def.withSound) out[`${key}Sound`] = def.soundDefault ?? true;
    }
    return out;
}
