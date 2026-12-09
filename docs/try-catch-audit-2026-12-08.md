# try / catch 濫用檢查（2026-12-08）

## 範圍與方法

掃描 `src/`、`scripts/` 全部 282 處 `catch` 與 `.catch()`（共用引擎 `src/core/i18n-engine.js` 由 `scripts/sync-i18n.mjs` 以 sha256 鎖定，不在本倉庫修改，另列待辦）。

先用腳本把每個 catch 分類：

| 類型 | 數量 | 說明 |
| --- | ---: | --- |
| 使用了錯誤物件（記錄、重新拋出、回報） | 127 | 多數合理 |
| 完全空白 | 67 | 逐一人工檢視 |
| 有處理但沒用到錯誤物件（回傳預設值） | 48 | 逐一人工檢視 |

再人工檢視後分成三種：

- **合理的探測／解析**：`new URL()`、`JSON.parse`、`structuredClone`、剪貼簿、Pointer Capture、`Date`、移除已不存在的元素等，失敗本身就是預期結果，不處理。
- **設定／儲存層把「讀取失敗」偽裝成「沒有資料」**：呼叫端無法分辨，也沒有任何線索。
- **每幀或每則訊息的 hook 以 `catch {}` 保護主流程**：保護是對的，但 LCE 自己的 bug 也被一起吞掉，且不能每幀印警告。

## 本次已修（低風險：只補診斷，不改任何流程或回傳值）

新增 `src/core/diagnostics.js` 的 `reportOnce(scope, error)`：同一範圍＋同一訊息只輸出一次 `console.warn`（保留原始錯誤物件與 stack），上限 100 筆，本身絕不拋出。

**每幀／每則訊息 hook**

- `chat/index.js`：時區覆蓋層、悄悄話斜體、輸入歷史按鍵
- `social/profile.js`、`social/badges.js`：個資頁 hook、徽章繪製
- `performance/frames.js`：FPS 顯示
- `misc.js`：`ServerSend` 守衛、房間媒體信任檢查（fail-closed 維持）
- `safety/relogin.js`、`safety/cheats.js`：登入／重連 hook、自動掙扎、UWALL 同步
- `chat/whisper-target.js`、`chat/pending-messages.js`、`chat/local-messages.js`
- `wardrobe/layering-hide.js`：分層同步（失敗時其他玩家看不到遮蔽）
- `vertical/chatroom.js`、`vertical/index.js`、`performance/chat-capacity.js`、`performance/textures.js`：設定變更後未生效
- `chat-qol.js`、`social/hello.js`、`animal/index.js`：`ServerInit` 重掛 hook 失敗（重連後監聽失效）
- `hotfix/bcx-curse-sub.js`：權限檢查失敗被當成「沒有權限」

**儲存／設定層**

- `storage/accounts.js`、`storage/wallpaper.js`：IndexedDB 讀寫／刪除失敗不再與「沒有資料」無法區分
- `storage/reconnect-credentials.js`：重連密碼解密失敗
- `core/settings-root.js`、`core/feature-settings.js`：設定 JSON／壓縮資料損毀

**需特別注意的 fail-open**

- `expressions/index.js` 的 `bcxRule()`：BCX 規則查詢拋錯時回傳 `null`，等同「沒有規則」，表情引擎會照常執行（與 Responsive 的 fail-closed 相反）。本次只補記錄，行為是否改為 fail-closed 見待辦。

另新增 `tests/diagnostics.test.mjs` 驗證：只輸出一次、保留原始錯誤、不同範圍／訊息仍會輸出、對異常值不會拋出、紀錄有上限。

## 待辦（未動，需要判斷或影響行為）

### 優先序高

1. **`core/settings-root.js`、`core/feature-settings.js`：損毀資料之後會被覆寫。** 讀取失敗回傳 `{}`／`null` 後，下一次儲存會把（可能還救得回來的）原始內容蓋掉。建議：偵測到解析失敗時先備份原字串（例如 `lce.settings.corrupt.<時間>`）再回到預設值，並在設定頁提示。
2. **`expressions/index.js` 的 `bcxRule()` fail-open。** 建議改為：查詢拋錯時視為「規則生效」（跳過表情）或至少只放行一次並警告，需與 BCX 行為對照後決定。
3. **`core/i18n-engine.js`（上游 `liko-Plugin-Repository` 的 `BC_i18n.js`）。** `msg_send`、`msg_localize` 等 `catch {}` 靜默失敗，需在上游修正再同步。
4. **`storage/accounts.js` 的 `dbPut` 回傳 `false` 後，呼叫端是否告知使用者。** 目前只多了日誌；若使用者以為帳號已儲存但實際失敗（配額不足），需要 UI 提示。

### 優先序中

5. **`features/social/note-state.js`。** 此模組刻意不 import 其他檔案以便注入測試，本次未加 `reportOnce`；建議改為注入 `report` 回呼。
6. **`features/social/profile-share.js:172`。** 分享內容被拒絕時只回 `{ status: 'rejected' }`，看不出是 JSON、Base64 還是驗證失敗。建議回傳 `reason`。
7. **`features/hotfix/bcx-curse-core.js`（行 111、126、161）。** 以 `String(e?.message ?? e)` 保存詳情，stack 遺失；建議 `console.warn` 帶原始錯誤。
8. **`features/hotfix/bcx-curse.js:30`。** 只用 `console.debug`，預設主控台隱藏。建議提升為 `reportOnce`。
9. **`settings/pickers.js:166`。** 以 `String(e?.message ?? e)` 顯示在畫面上，沒有 console 紀錄。
10. **`loginpage/*`。** `background.js` 的 `v.pause()`／`v.load()` 與 `language-picker.js:46` 的空 `.catch(() => {})`，影片載入失敗無法追查。

### 優先序低

11. `trusted-domains.js:80` 的 `promptChain = result.catch(() => {})`：確認詢問流程失敗時呼叫端有收到錯誤（目前只是不讓串鏈中斷）。
12. `commands/commander.js:81` 的剪貼簿 `.catch(() => {})`：複製失敗時使用者沒有提示。
13. `scripts/verify-assets.mjs:12/27`、`scripts/check-bc-compat.mjs:201`、`scripts/bc-compat-issue.mjs:51`：與 Responsive 專案相同的腳本問題（兩種解析都失敗只報一種、建立 label 的錯誤一律忽略）。

### 確認為合理，不需處理

`game/language.js`、`game/room-search.js`、`features/trusted-domains.js` 的 URL 解析、`core/util.js` 的 `deepCopy`／`byteSize`、`core/hsc-compat.js`、`core/wce-compat.js`、`features/animal/actions.js` 的 `safeClone`／簽章、`features/hotfix/bcx-curse-core.js:68`（刻意暫時靜音 console）、`theme/*` 的字型與顏色探測、`storage-manager.js` 的 `displayValue`，以及 `catch (e) { console.warn(...) }` 這類已經記錄的區塊。

## 待辦處理結果（分支 `fix/narrow-catch-diagnostics`）

| # | 項目 | 結果 |
| ---: | --- | --- |
| 1 | `settings-root.js`／`feature-settings.js` 損毀後被覆寫 | **已處理。** 新增 `core/corrupt-backup.js`：讀不回來（JSON／壓縮損毀、形狀不對）時先把原字串備份到 `lce.settings.corrupt.<來源>.<時間>`（每個來源保留 3 份、相同內容不重複），再回到預設值並回報。每帳號的 `ExtensionSettings.LCE` 同樣處理。**未做：** 設定頁提示。 |
| 2 | `bcxRule()` fail-open | **已處理（行為變更，獨立 commit）。** 沒有 BCX／沒有該 API 仍視為「沒有規則」；查詢拋錯改為 fail-closed（視為規則生效），並以 `reportOnce` 回報。**仍需與 BCX 實際行為對照確認。** 同時調整成先判斷 `Emoticon` 再查規則，其他群組不再每幀查詢 BCX。 |
| 3 | `i18n-engine.js` | **未動。** sha256 鎖定、來自上游，需在 `liko-Plugin-Repository` 修正後同步。 |
| 4 | `dbPut` 回傳 `false` 是否告知使用者 | **診斷後未改。** `dbPut` 只在背景頭像快照使用（`profile-capture.js`），不是使用者按下儲存觸發；使用者實際的「儲存帳號」是 `addOrUpdateAccount`（localStorage），失敗時會成為 unhandled rejection（主控台看得到，但畫面沒有提示）。是否加 UI 提示需另外決定。 |
| 5 | `note-state.js` | **已處理。** 新增選用的 `report` 回呼，模組仍不 import 其他檔案；`past-profiles.js` 傳入 `reportOnce`。 |
| 6 | `profile-share.js` 拒絕原因 | **已處理。** `rejected` 結果帶 `reason`（`bad-sender`／`chunk-too-long`／`bad-format`／`bad-index`／`total-mismatch`／`too-large`／`base64`／`json`／`validation`），解碼階段另附原始 `error`。分塊收齊卻解不開時由 `past-profiles.js` 回報；格式／尺寸類拒絕多半是亂送的訊息，不洗版。 |
| 7 | `bcx-curse-core.js` stack 遺失 | **已處理。** 三處 catch 加 `reportOnce`（回傳的 `detail` 不變）。 |
| 8 | `bcx-curse.js` 只用 `console.debug` | **已處理。** 改 `reportOnce`。 |
| 9 | `pickers.js` 只畫在畫面上 | **已處理。** 加 `reportOnce`。 |
| 10 | `loginpage/*` | **已處理。** 背景影片 `play()` 失敗與 `onerror`（含錯誤碼與網址）、語言旗幟圖片載入失敗改為回報一次；`v.pause()`／`v.load()` 屬 DOM 清理，保留。 |
| 11 | `trusted-domains.js:80` | **確認合理。** 錯誤仍經由回傳的 `result` 交給呼叫端（兩個呼叫端沒接，會是主控台可見的 unhandled rejection）；已補註解。 |
| 12 | `commander.js` 剪貼簿 | **已處理。** 複製失敗時不再宣稱「已複製」，改顯示失敗並可手動複製；另外 SDK Mods 讀取失敗會寫進除錯報告，`ModsJson` 解析失敗顯示「資料格式錯誤」而不是「沒有外掛」。 |
| 13 | `scripts/*` | **已處理。** `verify-assets.mjs` 區分「不是 git 倉庫」與「找不到 git／其他失敗」；`check-bc-compat.mjs` 兩種解析都失敗時兩個訊息都保留；`bc-compat-issue.mjs` 建立標籤失敗改為警告。 |

### 本次複查另外發現

- **時區覆蓋層的 `reportOnce` 實際收不到錯誤。** 本文「已修」清單列了 `chat/index.js` 的時區覆蓋層，但 `drawTimezoneOverlay`／`detectTimezone` 內層各有一個 `catch` 先把錯誤吞掉，外層 hook 的 `reportOnce` 永遠不會觸發。已拿掉內層 `try/catch`（唯一呼叫點已有 `reportOnce` 保護）。這類「內層吞掉、外層形同虛設」是過廣 catch 的典型，之後新增保護時要看整條呼叫鏈。
- **其餘 LCE 自身邏輯的空 catch** 已補 `reportOnce`：`animal/index.js`、`send-budget.js`（兩處）、`core/i18n.js`、`expressions/hidden-arousal.js`、`expressions/index.js`、`misc.js`、`vertical/chatroom.js`、`safety/cheats.js`、`safety/relogin.js`（三處）、`social/badges.js`、`social/friend-presence.js`（兩處）、`loginpage/index.js`（兩處）、`loginpage/profile-capture.js`、`commander.js` 的 socket 監聽與輸入框填入。
- `parseJSON(text, scope)` 新增選用的 `scope`，讀取自己儲存的資料（衣櫃、分層遮蔽、過往個資）時改為帶 scope，損毀不再靜默變成 `null`。

### 防止復發

`tests/catch-audit.test.mjs` 以 acorn 掃描 `src/`、`scripts/`（略過上游鎖定的 `i18n-engine.js`）：

1. 空 `catch` 必須有註解說明為何可以忽略；
2. 包住 5 個以上敘述的 `catch` 必須使用錯誤物件、記錄或重新拋出；
3. 空的 `.catch(() => {})` 只允許清單內、並寫明原因的位置。

### 仍待決定

- 設定損毀備份的設定頁提示（待辦 1 的後半）。
- `bcxRule()` fail-closed 與 BCX 實際行為對照（待辦 2）。
- 帳號儲存失敗的 UI 提示（待辦 4）。
- `i18n-engine.js` 的 `msg_send`、`msg_localize` 等靜默 `catch {}`（待辦 3，需上游修正）。
