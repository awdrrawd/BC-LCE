// 設定頁「熱修」分類的動作按鈕入口。
// 只做轉接：實際處理常式由 bcx-curse.js 安裝時註冊，不依賴熱修開關。
// 這層存在是為了避免 settings-schema.js ↔ bcx-curse.js（它要讀 getFeature）形成循環匯入。
const handlers = { check: null, fix: null };

export function registerHotfixHandlers(next) {
    Object.assign(handlers, next);
    return () => { handlers.check = null; handlers.fix = null; };
}

/** 檢測：唯讀掃描並給建議。未安裝回傳 false（設定頁不顯示完成回饋）。 */
export function runBcxCurseCheck() {
    if (!handlers.check) return false;
    return handlers.check();
}

/** 立即修復。 */
export function runBcxCurseFix() {
    if (!handlers.fix) return false;
    return handlers.fix();
}
