# LCE 架構與維護指南

互動式架構圖：[開啟 LCE 功能分支圖（GitHub Pages 線上版）](https://awdrrawd.github.io/BC-LCE/lce-architecture.html)，原始檔為 [`lce-architecture.html`](./lce-architecture.html)。

GitHub 的檔案頁只會顯示 HTML 原始碼，請用線上版開啟。線上版由 `vite.config.js` 的 `emit-architecture-page` 在建置時輸出到 `dist/`，合併到 `main` 後由 `Deploy GitHub Pages` 部署；本機預覽可執行 `npm run build && npm run preview`，再開 `http://localhost:5174/lce-architecture.html`。左側選擇功能，右側顯示「功能 → 模組責任 → 實際檔案」，點擊節點可查看完整路徑。互動圖呈現責任分組與主要事件流程，不代表完整 import 關係。

## 資料夾配置

```text
src/
├─ app.js / main.js       組裝與載入入口
├─ modsdk.js              向 BC 本體的 bcModSdk 註冊
├─ assets/                自有圖示
├─ commands/              指令入口
├─ core/                  設定、相容、API 與基礎工具
├─ game/                  BC 呼叫適配
├─ storage/               資料庫、帳號、憑證、重連憑證與桌布
├─ loginpage/             登入頁與登入狀態
├─ settings/              設定頁、選擇器與管理介面
├─ ui/
│  ├─ chat/               通知、標記與增量監聽（pipeline.js）
│  └─ transition.js       動畫完成與取消
└─ features/
   ├─ animal/             動物動畫：播放、姿勢邏輯、七語言觸發詞與設定頁預覽
   ├─ chat/               聊天功能
   ├─ social/             好友、Profile、歡迎、徽章、個資分享
   ├─ messenger/          IM 入口、編解碼與歷史
   ├─ theme/              染色、字型、圖示政策與 styles/
   ├─ expressions/        引擎、資料表、計算及相關表情功能
   ├─ wardrobe/           衣櫃與圖層
   ├─ performance/        效能入口與四個子系統（chat-capacity、textures、frames、character-load）
   ├─ safety/             重連、作弊控制與安全詞
   ├─ hotfix/             BCX 詛咒修復
   ├─ vertical/           直式版面
   └─ *.js                尚無需另立資料夾的獨立功能
                          （behaviors、chat-qol、echo-mouth-pull、misc、petsuit-render、
                          region-switch、trusted-domains）
```

功能入口使用該資料夾的 `index.js`；資料夾整理不代表再拆分函式。

## 模組邊界

- `loginpage/`：橫式登入、帳號、背景及登入設定。
- `features/`：聊天、社交、主題、沉浸、衣櫃、效能與安全功能。
- `features/animal/`：耳朵／尾巴／翅膀動畫。`index.js` 負責觸發與逐格播放，`actions.js` 是不依賴其他模組的純姿勢邏輯，`triggers.js` 是七語言文字觸發詞（見 [animal-trigger-words](./animal-trigger-words.md)），`preview.js` 是設定頁預覽。設定項目的 schema 在 `core/settings-schema.js`，由它引用 `actions.js` 的存檔動作。
- `features/chat/name-size.js`：`chatNameSize`（ui 分類，預設 `default`＝BC 原生）。只掛 `DrawCharacterName`（R135 新增，字級 `Math.floor(30 * fontSizeZoom)`，人多時名稱隨角色縮小）：`hidden` 不畫；`small`／`large`／`max` 把 `fontSizeZoom` 乘 0.75／1.5／2 並夾在 8–30／36／44px；僅作用於 `CurrentScreen === 'ChatRoom'`（含角色對話與地圖視圖），其他畫面維持原生。
- `features/social/info-sheet-layout.js`：`profileLegacyUI`（ui 分類，預設關閉）開啟時，在 `InformationSheetLoad` 之後把 R134 原生資料頁的節點搬成兩欄（左：身分＋主人＋權限下拉；右：分頁）。只搬移不重建，必要節點缺失就保留原生版面；選擇器集中在檔案頂端，BC 改版只需改那一段。
- `features/social/addon-dialog.js`：`addonQueryDialog`（misc，預設關閉）。比照 AFC，把「查詢用戶插件」按鈕注入 R134 主對話表（Stage 0）「離開」行之前；是否顯示交給 BC 的 Prerequisite（`DialogLceAddonQueryVisible()`），點擊呼叫 `queryVersionsOf()` 等同 `/versions <編號>`。
- `features/performance/`：聊天容量、貼圖快取、幀率／FPS、角色載入分流，各自管理 hooks 與狀態。聊天容量的清除只會移除 `.ChatMessage`，不會刪掉其他插件插入的 DOM 節點。
- `features/vertical/`：直式聊天與房間介面（API 見 [vertical-api](./vertical-api.md)）。
- `features/hotfix/`：BCX 詛咒修復（見 [bcx-curse-hotfix](./bcx-curse-hotfix.md)）。`bcx-curse.js` 分別管理暫時熱修與 SUB 按鈕，`bcx-curse-core.js` 處理格式與內容比對，`bcx-curse-service.js` 負責原生壓縮備份、完整分類匯入及寫入後驗證，`bcx-curse-dialog.js` 擁有本地置中視窗與取消流程，`bcx-curse-sub.js` 適配 BCX 詛咒列表。設定頁透過 `actions.js` 呼叫，避免 schema 循環依賴。
- `settings/`：遊戲內設定、容量及信任來源管理。選擇器在 `pickers.js`，主題操作在 `theme-actions.js`。
- `core/`：設定 schema／驗證與更新交易、hook／生命週期工具、相容層、i18n 註冊與公開 API。
- `storage/`：資料庫連線、帳號資料、加密憑證、桌布；寫入成功以交易完成為準。
- `game/`：遊戲語言、動作訊息、房間導覽等 BC 呼叫適配。`room-search.js` 共用原生區域讀寫、性別限制與搜尋呼叫；橫式／直式介面各自負責呈現。
- `ui/`：本地聊天通知、文字節點標記與共用聊天增量監聽。`ui/chat/pipeline.js` 擁有容器 observer 與處理器訂閱；各功能保留自己的啟用條件和冪等標記，不承擔指令註冊。
- `commands/`：LCE 指令入口。
- 登入狀態與頭像擷取由 `loginpage/state.js`、`loginpage/profile-capture.js` 擁有。

依賴方向：入口 `app.js` 組裝 → feature／command／page → game 適配、UI 元件、領域服務 → 無副作用的共用工具。靜態 import 目前沒有循環相依，但事件、全域函式 patch 與 socket 回呼不在此保證內。

`core/` 仍有幾處反向依賴外層（`settings-schema.js` → `settings/theme-actions.js`、`game/setting-effects.js`、`features/animal/actions.js`；`settings-values.js` → `game/language.js`；`state.js` → `loginpage/state.js`；`theme-api.js` → `features/theme/`）。根本做法是讓各功能自己提供 schema 片段、由 core 組合，工程較大，列在 [未完工作](./unfinished-work.md)。

## 啟動順序

`app.js` 先安裝登入前必備項目（全域設定、配色、FUSAM、登入頁），等 BC 核心就緒後安裝主題 hook；帳號設定載入後先安裝獨立功能與可即時避讓的混合模組（`immediateSteps`），再等待 WCE 就緒（最多 3 秒），安裝其餘共存模組（`sharedSteps`）。每一步由 `safe()` 隔離，單一功能失敗不影響其他功能；最後掛上公開 API。3 秒等待不取代執行時的功能判斷。

## 設定與狀態流程

- 設定頁、指令與公開 API 都透過 `setFeature`／`updateSettings` 修改：驗證 → 預覽或批次更新 → 副作用 → 事件（含整筆交易的 `changes`）→ 保存。滑桿的預覽只改記憶體，結束才保存。
- 設定操作的布林結果表示「本機套用與保存是否成功」，**不代表伺服器已確認持久化**；目前沒有伺服器確認協定，不要在介面上宣稱已遠端保存。
- IM 收訊先排隊；歷史讀取共用同一個載入 Promise（`messenger/history.js`），讀取失敗時不覆寫資料，下次收訊或開啟視窗重試。還原與保存都會重新檢查帳號鍵，帳號在非同步期間改變時不會把 A 的內容寫進 B。
- 筆記沿用 WCE 共用資料庫與 schema（見 [profile-data](./profile-data.md)）。
- AccountUpdate 的 `ExtensionSettings` 處理見 [extension-settings-account-update](./extension-settings-account-update.md)。

## 資料庫與儲存格式

| 名稱 | 版本 | 內容 | 注意 |
| --- | --- | --- | --- |
| `mpl-profiles`（IndexedDB） | 2 | `profiles`（鍵 `accountName`：帳號與頭像快照）、`cryptokeys`（鍵 `id`：AES-GCM 金鑰） | 與 MPL 共用，不得升版、合併或更換金鑰格式 |
| `bce-past-profiles`（IndexedDB） | 31 | `profiles`、`notes`（鍵 `memberNumber`） | 與 WCE 對齊，未經明確指定不得升版 |
| `lce-im`（IndexedDB） | 1 | `history`（鍵 `im-<帳號小寫>`） | 不升版、不搬移 |
| `lce-assets`（IndexedDB） | 1 | `wallpapers`（自訂桌布，只留最新一張） | |
| localStorage `lce_settings` | — | 跨帳號設定（登入頁、主題等） | 讀不回來時先備份再回預設，見下節 |
| localStorage `lce.settings.corrupt.<來源>.<時間>` | — | 損毀設定的原字串備份 | 每個來源保留 3 份，相同內容不重複 |
| `Player.ExtensionSettings.LCE` | — | 每帳號設定 | 另沿用 WCE 的 `FBCWardrobe`、`WCEOverrides` 鍵 |

## 刻意保留的設計（不是死碼，也不是待修）

- `core/responsive-compat.js` 最初取自 Responsive 專案，現在由 LCE 自己維護、出貨與測試（`tests/responsive-compat.test.mjs`）；Responsive 倉庫已移除對應的參考檔，沒有同步流程，直接在此修改。其中 `getResponsiveGeneration` 目前未被 LCE 使用，保留為公開協定的一部分。
- `core/theme-api.js` 的 `getMainColor` 等舊式取色函式是 `window.Liko.LCE` 的對外 API，README 有列出。
- `features/theme/theme-test.js` 是除錯工具，由 `/lceThemetest` 使用。
- `core/i18n-engine.js` 沒有直接 import 它的模組，實際由 `i18n-registry.js`／Echo L10N 路徑載入。它來自上游 `liko-Plugin-Repository` 的 `BC_i18n.js`，以 sha256 鎖定（`scripts/i18n-source.json`），不在本倉庫修改；更新方式見 [自動檢查與建置](./automation.md)。
- `loginpage/language-picker.js` 的下拉選單與共用引擎的 `bindSelect` 大致相同，但多了登入頁樣式、字級隨畫布縮放、位置修正與關閉方法，也避免被其他插件較舊的 Flags 引擎取代。要收攏時先在上游補齊這些能力（並讓 LCE 能辨識版本），同步後再刪除本地副本；不要直接修改 `i18n-engine.js`。
- `modsdk.js` 不內嵌 SDK：使用 BC 本體在 `index.html` 載入的 `window.bcModSdk`（R128 起），只負責註冊 LCE 並匯出共用的 `modApi`。
- 大量 feature 層級的 `setInterval`／事件 listener 屬於「一次安裝、頁面生命週期存在」的設計；沒有證據顯示會重複安裝或累積。LCE 沒有整個插件的卸載介面（直式版面等少數功能有自己的卸載）。
- `settings/` 中 `positionStorageManager`、`positionTrustedDomainManager`、`resizeRich` 雖是對 `positionElement` 的單行轉呼叫，但各自是被設定頁呼叫、也被測試以名稱模擬的具名介面，不為了少幾行而合併。
- `chat-scroll-freeze.js` 關閉時不 teardown，因為實體與其他插件共用。
- `features/` 根目錄的獨立檔案維持現狀；整理性重構的候選見 [未完工作](./unfinished-work.md)。

## 設計原則

- 拆分目標是每個模組有清楚的狀態擁有者，不以行數或檔案數為目標；只有實測或事件流程分析證明責任混雜，才整理大模組。大型資料檔與純樣式檔不因行數多就拆。
- 不因共用 helper 就合併不同資料庫；本地通知與伺服器訊息不要合成一個容易混用的 send；動畫 tick 與登入輪詢不強行共用單一 timer；看到同名 `cleanup()` 不當作重複功能。
- 不在 `util.js` 塞所有共用函式；不引入大型框架、不全面改 TypeScript、不重寫 ModSDK。
- 自有 SVG 保留 inline／URL 既有形式，圖示集中於 `assets/icons.js`；圖像染色政策在 `features/theme/image-policy.js`，本地路徑先正規化再比對，外部 URL、data URL 與本地資產保持可區分。外部聊天圖片一律經 `<img>` 顯示，不抓取外部 SVG 再塞進 `innerHTML`。
- 暫時修改 BC 全域狀態（例如暫換 `Player`、暫改 `Mouth` 繪製）一律用 `try/finally` 還原，並記住欄位原本是否存在。
- 不要為了遵循舊註解而改壞程式：註解與實作不一致時，以已確認的語意為準並更新註解。

## 錯誤處理與診斷

`core/diagnostics.js` 的 `reportOnce(scope, error)` 對同一範圍＋同一訊息只輸出一次 `console.warn`（保留原始錯誤物件與 stack），上限 100 筆，本身絕不拋出。適合每幀或每則訊息的 hook：保護主流程是對的，但不能把 LCE 自己的 bug 一起吞掉，也不能每幀印警告。

- **合理的探測或解析**（`new URL()`、`JSON.parse`、`structuredClone`、剪貼簿、移除已不存在的元素等）：失敗本身就是預期結果，可以不處理，但空 `catch` 必須寫註解說明原因。
- **儲存／設定層不可把「讀取失敗」偽裝成「沒有資料」**：讀不回來（JSON／壓縮損毀、形狀不對）時，`core/corrupt-backup.js` 先把原字串備份到 `lce.settings.corrupt.<來源>.<時間>`，再回到預設值並回報。每帳號的 `ExtensionSettings.LCE` 同樣處理。讀取自己儲存的資料時，`parseJSON(text, scope)` 要帶 `scope`。
- **權限／規則查詢失敗要 fail-closed**：`expressions/index.js` 的 `bcxRule()` 在沒有 BCX 或沒有該 API 時視為「沒有規則」，查詢拋錯則視為規則生效並以 `reportOnce` 回報；Emoticon 以外的群組不查詢 BCX。
- **內層吞掉、外層形同虛設**是過廣 `catch` 的典型：新增保護時要看整條呼叫鏈，不要在內層先吞掉錯誤。
- 分享內容被拒絕時，`profile-share.js` 的 `rejected` 結果帶 `reason`（`bad-sender`／`chunk-too-long`／`bad-format`／`bad-index`／`total-mismatch`／`too-large`／`base64`／`json`／`validation`）；格式／尺寸類拒絕多半是亂送的訊息，不洗版。

`tests/catch-audit.test.mjs` 以 acorn 掃描 `src/`、`scripts/`（略過上游鎖定的 `i18n-engine.js`）防止復發：空 `catch` 必須有註解；包住 5 個以上敘述的 `catch` 必須使用錯誤物件、記錄或重新拋出；空的 `.catch(() => {})` 只允許清單內並寫明原因的位置。

## 測試與驗證

```sh
npm test          # Node VM 測試
npm run build     # 建置（含素材驗證）
npm run check:i18n
```

- 測試以 Node VM 載入實際模組，模擬 BC、DOM、socket 和 IndexedDB，涵蓋設定交易、非同步競態、信任來源、hook 還原與卸載。**不能取代**實際 BC、手機操作與其他插件並存時的驗收；仍需實機驗收的項目列在 [未完工作](./unfinished-work.md)。
- 聊天房間標記與指令按鈕以 `createElement`、`dataset`、`textContent` 建立，提示框也用 `textContent`，不重新解析 `innerHTML`（`tests/chat-buttons.test.mjs`）。關閉 `commandButtons` 時只在狀態切換時還原自己建立的按鈕，不每 500ms 掃描全部訊息；獨立的 Chat TtoB 啟用時由它負責轉換，LCE 略過對方建立的節點。
- `tests/native-compat.test.mjs` 使用 `tests/fixtures/native-r134-runtime.txt`（BC R134 原生函式摘錄，檔頭記錄來源與 SHA256），只保留 `AppearanceRun`，用來驗證主題 patch 的替換字串仍存在於原生函式。
- 動畫測試的假計時器在執行排程時一併推進 `Date.now()`，避免發送間隔判斷空轉。
- LCE 只支援目前的 BC 版本（見 [相容性](./compatibility.md)）：BC 不會退版，不再為舊版 BC 保留分支。BC 改版時以 `npm run check:bc` 發現差異並直接跟進，不新增舊版退路。
- `tests/architecture-page.test.mjs` 檢查互動架構圖頁面不使用 `innerHTML`、沒有會在 Pages 上 404 的相對連結，且建置會輸出該頁面。
- `tests/translation-parity.test.mjs` 檢查各語系的 key 與 EN 一致且沒有空字串。新測試應驗證行為，避免比對 CSS、schema 或文件裡的字串。
- 測試項目數以 `npm test` 的執行結果為準，文件不記錄數字。
