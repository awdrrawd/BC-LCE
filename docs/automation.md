# 自動檢查與建置

## 工作流程

| 工作流程 | 觸發 | 內容 |
| --- | --- | --- |
| `LCE checks`（`checks.yml`）→ `Test and build` | PR、手動 | `check:i18n`、`npm test`、`npm run build`；另建置 PR 的 base SHA，比較全部 JS 的原始與 gzip 大小並貼成 PR 留言（fork 與 Dependabot 沒有寫入權限時略過，結果仍在 Job Summary）。大小變化僅報告，不阻擋合併；base 建置失敗仍會讓檢查失敗，避免顯示不完整比較。手動執行只有絕對值。不部署、不需額外 secrets |
| `Deploy GitHub Pages`（`static.yml`） | push 到 `main`、手動 | 先 `check:i18n`、測試、建置，再把 `dist/` 部署到 GitHub Pages。`dist/` 包含 `loader.user.js`、`loader.local.user.js`、`assets/`、[翻譯編輯頁](https://awdrrawd.github.io/BC-LCE/translation/)（`translation/`）與互動式架構圖 [`lce-architecture.html`](https://awdrrawd.github.io/BC-LCE/lce-architecture.html)。`cancel-in-progress: false`，避免新推送中途取消部署 |
| `BC compatibility`（`bc-compat.yml`） | 週一 09:07（台北）、手動 | 步驟在 Bondage-College-Mirror 的共用 workflow：比對 BC 程式碼鏡像與 `scripts/bc-compat-baseline.json`，有差異時開一個 `bc-compat` issue，差異內容改變時更新並留言，差異消失後自動關閉（`scripts/bc-compat-issue.mjs`）。不擋 PR 或部署。細節見 [相容性](./compatibility.md) |
| `Security checks`（`security.yml`） | 週一 09:30（台北）、PR、push 到 `main`、手動 | `npm audit`、CodeQL（JavaScript），PR 另有 dependency review。CodeQL 警報在 Security 分頁查看 |
| `Dependabot` | 週六 08:07（台北） | npm 與 GitHub Actions 相依更新，小版本與修補版合併成一個 PR，新版本發布滿 7 天才提出（安全性更新不受影響） |
| `Manually sync shared i18n`（`sync-i18n.yml`） | 手動 | 手動從上游下載共用 i18n 引擎並與目前副本比對：相同就不做任何事；有差異才跑完整檢查，推到 `sync-i18n/<版本>-<sha>` 分支並開 PR（不自動合併、不觸發部署） |

所有 workflow 使用 Node 24、checkout 不保留 token（`persist-credentials: false`）、`npm ci --ignore-scripts`，並設有 `timeout-minutes`。`package.json` 的 `engines` 為 `>=22.12.0`（Vite 8 本身要求 `^20.19 || >=22.12`）。

尚未加入瀏覽器截圖回歸：直式版面只有座標／尺寸的模擬回歸測試，不能代替 iPhone 或實際遊戲截圖。

## 管理者設定

1. 提交並推送 workflow；本地建立檔案不會啟用遠端檢查。
2. 確認 repository 允許 GitHub Actions，且 `assets` 分支可讀。
3. 將 `Test and build` 加入 `main` 的 required status checks，要求 PR 合併前通過。
4. Settings → Pages → Source 選 GitHub Actions，並保留 environment 權限。

## 建置與部署產物

- `dist/` 不進 Git，一律由 CI 生成。
- `main.js` 是固定入口（loader 以 `?v=<時間>` 取新）；`app` chunk 與圖片／影片輸出都採 content hash（見 `vite.config.js`）。**部署時舊 chunk 要保留一段時間**，讓仍快取舊 `main.js` 的分頁還能載入。
- 正式版 loader 只有根目錄的 `loader.user.js` 一份，由 `vite.config.js` 的 `emit-static-files` 在建置時原樣輸出到 `dist/`；本機開發用的 `loader.local.user.js` 也一併部署，方便用網址安裝。loader 採獨立版本，只有載入機制變更時才手動更新，build／dev 不會改寫它的 `@version`。
- Vite 設定的 `Access-Control-Allow-Private-Network` header 是必要的，否則 Chrome 會擋下 HTTPS 的 BC 頁面去 fetch localhost 的 bundle。

## 素材與 Source ZIP

素材由 `assets.lock.json` 固定 commit（`assets` 分支）。Git clone 下的 `predev`／`prebuild` 執行 `scripts/verify-assets.mjs`，逐檔驗證 Git blob hash；缺少的素材自動補齊，內容不符會停止，不會覆蓋本地素材，也不修改 Git index。更新素材時需明確更新 lock commit，並先備份或移走不符的檔案再建置。

GitHub 的 Source ZIP 不含 `.git`，無法驗證 pinned commit，腳本會警告並略過素材同步；這時只有 ZIP 內自行提供的 `assets/` 會參與建置，不會抓取登入圖片／影片。GitHub Actions 的 checkout 仍保有 Git metadata，會走完整驗證。需要可重現且包含完整登入背景／影片的建置，請用 Git clone；Source ZIP 主要適合閱讀、修改與不依賴外部素材的測試。

## 共用 i18n 引擎

`src/core/i18n-engine.js` 來自上游 `liko-Plugin-Repository` 的 `Plugins/expand/BC_i18n.js`，不在本倉庫修改。`scripts/i18n-source.json` 記錄來源、版本與 sha256。

```sh
npm run sync:i18n    # 從上游下載、驗證 API 後替換並更新記錄（需明確執行，建置不會下載）
npm run check:i18n   # 離線檢查本地副本與記錄相符且 API 完整（CI 會執行）
```

上游改了內容但版本號沒變時，`sync:i18n` 仍會更新；同步後請跑完整測試。

## 內建的第三方程式

`core/responsive-compat.js`（最初取自 Responsive，現由 LCE 維護）是外來來源的程式，保留理由見 [架構與維護指南](./architecture.md)。授權見 [THIRD-PARTY-NOTICES](../THIRD-PARTY-NOTICES.md)。
