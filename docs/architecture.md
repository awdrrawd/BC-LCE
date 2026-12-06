# LCE 架構與功能分支圖

互動式架構圖：[開啟 LCE 功能分支圖（GitHub Pages 線上版）](https://awdrrawd.github.io/BC-LCE/lce-architecture.html)，原始檔為 [`lce-architecture.html`](./lce-architecture.html)。

GitHub 的檔案頁只會顯示 HTML 原始碼，請用線上版開啟。線上版由 `vite.config.js` 的 `emit-architecture-page` 在建置時輸出到 `dist/`，合併到 `main` 後由 `Deploy GitHub Pages` 部署；本機預覽可執行 `npm run build && npm run preview`，再開 `http://localhost:5174/lce-architecture.html`。

左側選擇功能，右側顯示「功能 → 模組責任 → 實際檔案」。點擊節點可查看完整路徑。

## 資料夾配置

```text
src/
├─ app.js / main.js       組裝與載入入口
├─ modsdk.js             內建 bcModSdk
├─ assets/               自有圖示
├─ commands/             指令入口
├─ core/                 設定、相容、API 與基礎工具
├─ game/                 BC 呼叫適配
├─ storage/              資料庫、帳號、憑證與桌布
├─ loginpage/            登入頁與登入狀態
├─ settings/             設定頁、選擇器與管理介面
├─ ui/
│  ├─ chat/              通知、標記與增量監聽
│  └─ transition.js      動畫完成與取消
└─ features/
   ├─ animal/            動物動畫：播放、姿勢邏輯、七語言觸發詞與設定頁預覽
   ├─ chat/              聊天功能
   ├─ social/            好友、Profile、歡迎與徽章
   ├─ messenger/         IM 入口、編解碼與歷史
   ├─ theme/             染色、字型、圖示政策與 styles/
   ├─ expressions/       引擎、資料表、計算及相關表情功能
   ├─ wardrobe/          衣櫃與圖層
   ├─ performance/       效能入口與三個子系統
   ├─ safety/            重連、作弊控制與安全詞
   ├─ vertical/          直式版面
   └─ *.js               尚無需另立資料夾的獨立功能
```

功能入口使用該資料夾的 `index.js`；資料夾整理不代表再拆分函式。路徑搬移對照見 [file-moves.json](./file-moves.json)，歷史審查文件中的原路徑可依此查找。

## 模組邊界

- `loginpage/`：橫式登入、帳號、背景及登入設定。
- `features/`：聊天、社交、主題、沉浸、衣櫃、效能與安全功能。
- `features/animal/`：耳朵／尾巴／翅膀動畫。`index.js` 負責觸發與逐格播放，`actions.js` 是不依賴其他模組的純姿勢邏輯，`triggers.js` 是七語言文字觸發詞（見 [animal-trigger-words](./animal-trigger-words.md)），`preview.js` 是設定頁預覽。設定項目的 schema 仍在 `core/settings-schema.js`，由它引用 `actions.js` 的存檔動作。
- `features/social/info-sheet-layout.js`：`profileLegacyUI`（ui 分類，預設關閉）開啟時，在 `InformationSheetLoad` 之後把 R134 原生資料頁的節點搬成兩欄（左：身分＋主人＋權限下拉；右：分頁）。只搬移不重建，必要節點缺失就保留原生版面；選擇器集中在檔案頂端，BC 改版只需改那一段。
- `features/performance/`：聊天容量、貼圖快取、幀率與 FPS 三個子模組，各自管理 hooks 與狀態。
- `features/vertical/`：直式聊天與房間介面。
- `settings/`：遊戲內設定、容量及信任來源管理。
- `core/`：設定 schema／驗證與更新交易、hook／生命週期工具、相容層、i18n 註冊與公開 API。帳號／憑證／桌布實作集中在 `storage/`，不再保留未使用的 `core/storage.js` 轉匯出檔。
- `storage/`：資料庫連線、帳號資料、加密憑證、桌布；寫入成功以交易完成為準。
- `game/`：遊戲語言、動作訊息、房間導覽等 BC 呼叫適配。`room-search.js` 共用原生區域讀寫、性別限制與搜尋呼叫；橫式／直式介面各自負責呈現。
- `ui/`：本地聊天通知、文字節點標記與共用聊天增量監聽。`chat-pipeline.js` 擁有容器 observer 與處理器訂閱；各功能保留自己的啟用條件和冪等標記，不承擔指令註冊。
- `assets/icons.js`：自有內嵌 SVG；圖像染色政策位於 `features/theme/image-policy.js`。
- `commands/`：LCE 指令入口。

登入狀態與頭像擷取由 `loginpage/state.js`、`loginpage/profile-capture.js` 擁有。設定選擇器位於 `settings/pickers.js`，主題操作位於 `settings/theme-actions.js`；設定頁與 API 均透過 `setFeature`／`updateSettings` 更新，批次事件的 `changes` 包含整筆交易，預覽可延後保存。IM 歷史讀取由 `features/messenger/history.js` 共用同一個載入 Promise；`codec.js` 管理通訊格式與輸入簡寫，單則訊息呈現回到主模組的區域函式。主模組負責對話狀態、未讀、捲動及 BC hooks。

## 驗證

執行 `npm test`（測試數以本次執行結果為準）與 `npm run build`。測試以 Node VM 載入實際模組，模擬 BC、DOM、socket 和 IndexedDB，涵蓋設定交易、非同步競態、信任來源、hook 還原與卸載；不能取代實際 BC 和其他插件並存時的介面驗收。Pages 工作流程會先測試再建置；`tests/architecture-page.test.mjs` 另外檢查互動架構圖引用的檔案都存在、頁面不使用 `innerHTML`、沒有會在 Pages 上 404 的相對連結，且建置會輸出該頁面。

詳細問題與實施狀態見 [程式碼檢視報告](./code-review-2026-09-05.md)。互動圖已更新為目前的責任分組與主要事件流程，不代表完整 import 關係。未完工作以 [未完工作與驗收](./unfinished-work.md) 為準。

本輪收斂：表情事件準備、時間與衝突計算集中於 `features/expressions/calculations.js`；schema 觸發的遊戲操作集中於 `game/setting-effects.js`。IM 收訊先排隊，歷史讀取失敗時不覆寫資料，下次收訊或開啟視窗重試。設定操作的布林結果表示本次本機套用與保存是否成功，不代表伺服器已確認持久化。

## 2026-10-06 維護補強

- `features/performance/chat-capacity.js` 的舊訊息清除現在只會移除 `.ChatMessage`，不會順手刪掉其他插件插入的 DOM 節點。
- `scripts/verify-assets.mjs` 可在沒有 `.git` 的 Source ZIP 中安全結束；完整 Git clone 仍會照 `assets.lock.json` 驗證／補齊素材。
- 移除沒有任何執行時 import 的 `src/core/storage.js`，避免保留已分拆到 `src/storage/` 的死碼。
- 測試新增聊天容量清除邊界案例；所有 Node VM 測試需保持全數通過。

## 2026-10-27 文件核對

- 測試數量更新為 229 項（原寫 208 項）；新增 `tests/architecture-page.test.mjs`。
- 互動架構圖補上遺漏的 `core/send-budget.js`（動物動畫與個資分享共用的發送預算）與 `features/social/profile-share.js`，頁尾連結改為 GitHub 絕對網址（相對的 `.md` 連結在 Pages 上不存在）。
- 修正 CodeQL `js/xss-through-dom` 警報：架構圖的 `draw()`／`show()` 改以 DOM API 建立節點，不再把從 DOM 讀回的文字當 HTML 重新解析（見 [安全說明](./security-notes.md)）。
- 互動架構圖納入 Pages 發布。

## BCX 詛咒修復

`features/hotfix/bcx-curse.js` 分別管理暫時熱修與 SUB 按鈕；檢測入口不依賴開關。`bcx-curse-core.js` 處理格式與內容比對，`bcx-curse-service.js` 負責原生壓縮備份、完整分類匯入及寫入後驗證，`bcx-curse-dialog.js` 擁有 LCE 本地置中視窗與取消流程，`bcx-curse-sub.js` 適配 BCX 詛咒列表。設定頁透過 `actions.js` 呼叫，避免 schema 循環依賴。詳見 [功能說明](bcx-curse-hotfix.md)。
