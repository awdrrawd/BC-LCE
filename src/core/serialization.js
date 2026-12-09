import { reportOnce } from './diagnostics.js';

/**
 * Parse optional JSON; callers remain responsible for validating its shape.
 * 傳入 scope 時，解析失敗會以 reportOnce 留下線索（沒有內容仍回傳 null，不算失敗）。
 */
export function parseJSON(text, scope) {
    try { return text ? JSON.parse(text) : null; }
    catch (e) { if (scope) reportOnce(scope, e); return null; }
}
