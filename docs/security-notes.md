# 安全說明

LCE 是瀏覽器端 userscript（JavaScript／Vite），專案內沒有 PHP 或 Java。風險面以同源儲存、遠端內容、房內他人送來的資料與 CI 供應鏈為主。

## 已記住密碼的保護程度（刻意維持現狀）

`src/storage/credentials.js` 以 AES-GCM 加密帳號密碼後存進 IndexedDB，但**金鑰（JWK）存放在同一個資料庫**（`mpl-profiles` 的 `cryptokeys` store，`mainKey`）。

- 能做到：密碼不以明文出現在儲存區、匯出或備份檔裡。
- 做不到：抵禦能讀取同源儲存區、或能在頁面內執行程式碼的攻擊者——他們能同時取得密文與金鑰，也可以直接呼叫解密。
- 不要把它宣稱成「安全保管密碼」。使用者若在不信任的裝置上，應不要使用「記住密碼」。

重連時使用的密碼只存在記憶體的 session cache，不會寫回儲存區（見 [自動重連](./automatic-reconnect.md)）。

### 為什麼不調整儲存格式

資料庫結構與 MPL 共用，且使用者已記住的密碼是用現有金鑰加密的。

- **改存為不可匯出的 `CryptoKey`**：金鑰材料不變，已保存的密碼不會失效；但同源腳本仍可用該 `CryptoKey` 直接解密，實際增益很小。更重要的是 `mpl-profiles` 與 MPL 共用，改 `mainKey` 的存放格式會讓 MPL 讀不到金鑰、已保存的密碼失效，也無法回滾。
- **主密碼或 WebAuthn 保護金鑰**：能提供真正的保護，但一定要使用者重新輸入或重新註冊。

若日後要做，需與 MPL 一起協調新格式與資料庫版本，並提供「重新輸入」的遷移流程：以舊金鑰解出所有帳號密碼（任何一筆失敗都保留舊資料並中止）→ 產生新的不可匯出 `CryptoKey`、重新加密並在單一交易內寫回 → 驗證完成前不要刪除舊金鑰。

## 遠端程式碼載入

- **`loadScript`**（`core/i18n-engine.js`，上游共用引擎）以 `new Function` 執行下載的腳本，只允許下列來源，其餘一律拒絕且不發出請求：
  - `https://awdrrawd.github.io`（整個網域）；
  - `https://raw.githubusercontent.com/awdrrawd/` 底下的路徑；
  - `https://cdn.jsdelivr.net/gh/awdrrawd/` 底下的路徑（**不含** jsDelivr 的 `/npm/`）；
  - `localhost`、`127.0.0.1`、`[::1]`，允許 `http:` 或 `https:`（供本機開發）。

  帶帳號密碼的網址（userinfo）、非 https（本機以外）、網域後綴偽裝與相對路徑都會被拒絕。測試：`tests/security-patches.test.mjs`。本機例外存在於正式版，若要收斂需在上游修改後同步。
- `_loadJsonLang` 只下載純資料 JSON、不執行程式碼，沒有套用上面的來源白名單；公開的 `Liko.__Sys_i18n__` 若被其他插件呼叫，可讓頁面對任意網址發出 GET。其他 Liko 插件可能把翻譯檔放在其他網域，收緊前需先確認各插件的用法。
- 信息凍結插件仍由 jsDelivr `@main` 載入（使用者明示開啟才載入）。改釘 commit 並加 SRI 的待辦見 [未完工作](./unfinished-work.md)。
- 載入器與外掛每次都下載最新版（`import(...?v=<時間>)`），這是專案的更新機制，不列為待修項目。

## 房內他人資料的驗證

房內任何玩家都能送出 Dictionary 與 Hidden 訊息，伺服器原樣轉發，一律視為不可信：

- `pending-messages.js`：`lce_nonce` 只接受純數字再放進選擇器，避免惡意內容讓 LCE 移除頁面上任意元素。
- `social/hello.js`：`BCEMsg`／`LCEMsg` 的 `version` 與 `lce` 只接受長度 ≤ 32 的非空字串（否則視為 `0.0`），`capabilities` 只接受字串陣列（最多 32 項、每項 ≤ 64 字）。測試：`tests/hello-validation.test.mjs`。
- 個資分享接收端：嚴格解析、容量有界、逐欄驗證，顯示的來源名稱取自伺服器附的送出者（見 [個資資料庫與分享](./profile-data.md)）。
- 動物動畫的遠端姿勢資料經過白名單、型別、深度與大小檢查，並過濾危險鍵。
- 聊天室連結的 `target="_blank"` 帶 `rel="noopener noreferrer"`，避免把 BC 網址當 Referer 洩漏給外部網站。
- 聊天房間標記與指令按鈕以 DOM API 建立節點，不把聊天文字當 HTML 重新解析。

## 危險 API 與相依套件

- `src/` 沒有 `eval`、`document.write`、`insertAdjacentHTML`；`innerHTML` 只用來清空或寫入內建的靜態圖示常數；`new Function` 只出現在 `loadScript`。互動架構圖頁面同樣不使用 `innerHTML`（`tests/architecture-page.test.mjs` 把關，避免重新引入 CodeQL `js/xss-through-dom`）。
- 相依套件由每週 `npm audit` 與 Dependabot 檢查，細節與 CI 加固見 [自動檢查與建置](./automation.md)。
