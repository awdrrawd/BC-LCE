import { readRoot } from '../core/settings-root.js';
// ════════════════════════════════════════════════════════════════════════════
// 共用可變狀態 + 設定存取
// 模組化後各模組共享同一個 S 物件，取代原本 IIFE 的模組層級變數。
// ════════════════════════════════════════════════════════════════════════════

import { DEFAULT_SETTINGS, SETTINGS_KEY } from '../core/constants.js';

// lce_settings 這一格有兩個主人：
//   根層級的欄位  → 登入頁自己的設定（本檔的 S.settings）
//   features 子物件 → 全域功能設定（core/feature-settings.js 的 ui / theme）
// 兩邊各存各的，誰都不能整包覆寫，否則會把對方的資料洗掉。

// lce_settings 整包（登入頁設定 + features 子物件）的唯一讀取點。
// feature-settings.js 也讀同一格，共用這份以免兩邊的解析邏輯日後各改各的。
export { readRoot } from '../core/settings-root.js';

// 本分頁最後一次讀到／寫出的值，存檔時用來分辨哪些欄位是本分頁改的。
let baseline = {};

export function loadSettings() {
    const root = readRoot();
    delete root.features;   // 那是 feature-settings.js 的地盤，S.settings 不該持有它
    const settings = Object.assign({}, DEFAULT_SETTINGS, root);
    baseline = { ...settings };
    return settings;
}

/**
 * 存回登入頁設定。
 *
 * 一定要 read-modify-write，不能直接 JSON.stringify(S.settings)：
 * S.settings 是頁面載入時的快照，裡面沒有 features（loadSettings 已剝掉），
 * 整包覆寫等於把 feature-settings 後來寫進去的 features 整個刪掉 ——
 * 使用者只要在登入頁動一下「顯示頭像」或背景，主題與登入介面的共用設定就全沒了。
 * 這正是「共用設定常常失效」的原因。
 */
export function saveSettings() {
    const root = readRoot();
    // 只寫本分頁改過的欄位（以及儲存區缺少的預設欄位），不蓋掉另一個分頁剛改的值。
    for (const [key, value] of Object.entries(S.settings)) {
        if (value !== baseline[key] || (key in DEFAULT_SETTINGS && !(key in root))) root[key] = value;
    }
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(root));
    baseline = { ...S.settings };
}

export function reloadSettings() {
    S.settings = loadSettings();
    return S.settings;
}

export const S = {
    active:          false,
    stageEl:         null,
    selectedIdx:     null,
    settingsOpen:    false,
    statusTimer:     null,
    lastLayout:      null,
    lastStatusMsg:   null,
    lastStatusError: null,
    settings:        loadSettings(),
};
