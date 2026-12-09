import { SETTINGS_KEY } from './constants.js';
import { reportOnce } from './diagnostics.js';
import { backupCorruptValue } from './corrupt-backup.js';

/** Shared localStorage root, independent of login UI state. */
export function readRoot() {
    let raw = null;
    try { raw = localStorage.getItem(SETTINGS_KEY); }
    catch (e) { reportOnce('settings root read', e); return {}; }   // 儲存空間不可讀：沒有可備份的內容
    if (!raw) return {};
    try {
        const root = JSON.parse(raw);
        if (root && typeof root === 'object' && !Array.isArray(root)) return root;
        if (root === null) return {};
        throw new TypeError('lce_settings is not a JSON object');
    } catch (e) {
        backupCorruptValue('root', raw);   // 下一次儲存會覆寫這一格，先留一份
        reportOnce('settings root parse', e);
        return {};
    }
}
