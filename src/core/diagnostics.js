// ════════════════════════════════════════════════════════════════════════════
// 診斷：讓「刻意不中斷主流程」的 catch 仍留下線索
// ════════════════════════════════════════════════════════════════════════════
// 每幀執行的 hook 與儲存層常用 `catch {}` 保護主流程；問題是自己的 bug 也會被一起吞掉。
// reportOnce 只負責「同一個錯誤只警告一次」：不改變任何流程，也不會在每幀洗版。

const MAX_REMEMBERED = 100;
const seen = new Set();

/**
 * 記錄一個被吞掉的錯誤（相同範圍＋相同訊息只輸出一次）。永遠不會拋出。
 * @param {string} scope 發生位置，例如 'timezone overlay'
 * @param {unknown} error 被捕捉的例外
 */
export function reportOnce(scope, error) {
    try {
        const key = `${scope}\u0000${error?.message ?? error}`;
        if (seen.has(key)) return;
        if (seen.size >= MAX_REMEMBERED) seen.clear();   // 有上限，長時間執行不會無限成長
        seen.add(key);
        console.warn('🐈‍⬛ [LCE]', `${scope} 失敗（已略過，不影響主流程）:`, error);
    } catch { /* 診斷本身絕不能再製造錯誤 */ }
}

/** 僅供測試：清掉已回報紀錄。 */
export function resetReportedErrors() { seen.clear(); }
