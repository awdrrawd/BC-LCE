import { SETTINGS_KEY } from './constants.js';
import { reportOnce } from './diagnostics.js';

/** Shared localStorage root, independent of login UI state. */
export function readRoot() {
    try {
        const root = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
        return root && typeof root === 'object' && !Array.isArray(root) ? root : {};
    } catch (e) { reportOnce('settings root parse', e); return {}; }
}
