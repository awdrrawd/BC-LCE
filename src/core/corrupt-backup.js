// ════════════════════════════════════════════════════════════════════════════
// 損毀資料備份
// ════════════════════════════════════════════════════════════════════════════
// 設定讀取失敗時回傳預設值是對的，但「下一次儲存會把還救得回來的原始內容蓋掉」。
// 在回到預設值之前先把原字串留一份，使用者（或我們）之後還有機會手動救回。
//
// 備份存在 localStorage：lce.settings.corrupt.<來源>.<毫秒時間>
// 每個來源最多保留 KEEP 份，相同內容不重複備份（頁面每次載入都會讀到同一份壞資料）。

import { LOG } from './constants.js';
import { reportOnce } from './diagnostics.js';

export const CORRUPT_PREFIX = 'lce.settings.corrupt.';
const KEEP = 3;

function backupKeys(source) {
    const prefix = `${CORRUPT_PREFIX}${source}.`;
    const keys = [];
    for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key?.startsWith(prefix)) keys.push(key);
    }
    return keys.sort();   // 時間戳位數固定，字典序即時間序
}

/**
 * 備份一份讀不回來的原始字串。永遠不會拋出。
 * @returns {string|null} 備份用的 key；內容為空、已備份過或備份本身失敗時回傳 null
 */
export function backupCorruptValue(source, raw, now = Date.now()) {
    try {
        if (typeof raw !== 'string' || !raw) return null;
        const existing = backupKeys(source);
        if (existing.some(key => localStorage.getItem(key) === raw)) return null;
        const key = `${CORRUPT_PREFIX}${source}.${now}`;
        localStorage.setItem(key, raw);
        for (const old of existing.slice(0, Math.max(0, existing.length + 1 - KEEP))) localStorage.removeItem(old);
        console.error(LOG, `${source} 設定資料損毀，已回到預設值；原始內容備份在 localStorage["${key}"]`);
        return key;
    } catch (e) {
        reportOnce(`corrupt settings backup (${source})`, e);   // 配額不足等：至少留下線索
        return null;
    }
}
