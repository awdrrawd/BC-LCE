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
