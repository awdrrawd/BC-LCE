# 自動重連與 ChatLog 保護

LCE 的 `src/features/safety/relogin.js` 參考 WCE 的 automatic reconnect 行為，但沒有直接複製其帳號儲存層。WCE 已接管 `relogin` 時 LCE 避讓（見 [相容性](./compatibility.md)）。

## 重新登入時序

斷線後 `ServerDisconnect` 以 priority 6 接手：先把聊天訊息快照下來，再交還 BC 的正常流程；強制斷線（`force`）時由 LCE 自己控制 `ServerSocket.disconnect()`／`ServerInit()`。

真正的 `LoginDoLogin()` 不應在 `RelogRun` hook 裡等待 WebCrypto。WCE 可以直接從記憶體帳號表同步取得密碼，但 LCE 的密碼來自自己的加密帳號庫；若在斷線當下才第一次解密，就會把非同步解密引入 `RelogRun` 的生命週期。因此 LCE 把「預熱」與「真正登入」拆開（`src/storage/reconnect-credentials.js`）：

1. 使用 LCE 登入頁登入時，先把本次登入密碼放入**僅存在記憶體**的 session cache。
2. `installRelogin()` 啟動後，背景預熱目前帳號的加密密碼；`LoginResponse`／socket `connect` 也會再次預熱。
3. `RelogRun` 優先直接讀 session cache，因此可以同步呼叫 `LoginDoLogin()`。
4. 極少數冷啟動來不及預熱時，背景解密完成後再提交登入，但不會讓 hook 本身 `await` WebCrypto。
5. 沒有保存密碼時只警告並停止自動重連（使用者需先在登入頁保存此帳號），不會一直重試。

持久化帳號仍維持既有 AES-GCM 儲存格式，session cache 不會寫回 localStorage／IndexedDB；保存密碼的保護範圍見 [安全說明](./security-notes.md)。

## 重試節流與伺服器狀態

`RelogRun` 每幀都會呼叫 `relog()`，只有同時符合下列條件才會送出登入：LCE 負責重連（WCE 未接管）、有帳號名稱、未被中斷（`breakCircuit`）、沒有登入進行中、`ServerSocket.connected` 為真，且距離上次送出已超過目前的間隔。

- **最短間隔 10 秒**（`RELOG_MIN_INTERVAL`）：兩次「真正送出登入」之間至少相隔 10 秒，避免連線不穩時 socket 反覆 `connect`／`disconnect`、登入請求擠成一團而被伺服器限流（`ErrorRateLimited`）。第一次重連不等待。
- **等待結果**：送出後最多等約 60 秒，看畫面是否離開 `Relog`。離開代表成功，間隔歸零；逾時就把間隔加倍（10 → 20 → 40 → 60 秒，上限 60 秒）並重新允許嘗試。由於逾時本身已不小於上限，**登入失敗後的實際間隔以約 60 秒的逾時為準**；間隔真正限制的是「登入很快成功、隨即又斷線」的閃斷情境。
- **看伺服器狀態**：socket 未連上時不送出登入。伺服器還沒回來時由 socket.io 自行重連，LCE 不等待、不計為一次嘗試，也沒有「放棄」的期限。
- **被限流（`ErrorRateLimited`，強制斷線）**：中斷 socket，隔 3～6 秒（隨機抖動，避開同時重連）呼叫 `ServerInit()` 重建連線；之後的登入仍受上面的最短間隔限制。
- **在別處登入（`ErrorDuplicatedLogin`）**：永久停止自動重連並提示一次，避免兩邊互相踢；使用者重新整理頁面即可恢復。
- `ServerInit()` 會建立全新的 socket，舊 socket 上的監聽全部作廢，所以 `connect` 監聽在每次 `ServerInit` 後重新綁定；少了這一步，限流後斷路器會卡死、使用者只能手動重打密碼。

## ChatLog 恢復

BC 的聊天室歷史主要存在 `#TextAreaChatLog` DOM，完整重登可能重建 ChatLog。LCE 在 `ServerDisconnect` 時保存 `.ChatMessage` 節點的複本與輕量識別資訊（不保存 separator 或其他插件的 DOM），回房後不再依賴固定時序，而是事件驅動：

- 在 `ChatRoomSync`、`LoginStatusReset`、socket `connect`、`RelogExit` 等生命週期事件嘗試恢復；新的 `TextAreaChatLog` 尚未建立時，暫時保留快照並監看 ChatLog／DOM 建立事件。
- 原本同一個 ChatLog 還有訊息、或 BC 已恢復至少相同數量的訊息 → 不重播。
- 新 ChatLog 只有部分訊息 → 以 `class + data-time/sender/target/msgid/type + text` 做計數式去重，只補缺少的訊息。
- 沒有等待超時：伺服器長時間離線時快照不會失效，LCE 也不會停止重連。只有成功判定 ChatLog 已保留／補回，或使用者完成新的手動登入流程後，才清理舊快照。
- 還原使用節點複本，不把字串重新當 HTML 解析（`tests/security-patches.test.mjs`）。

## 診斷

```js
Liko.LCE.debugRelogSnapshot()
```

顯示是否仍有待恢復快照、快照訊息數、目前 ChatLog 是否存在，以及目前訊息數。斷線後（回房前）`pendingSnapshot` 應為 `true`；若一直是 `false`，代表斷線沒經過 `ServerDisconnect`、快照沒觸發。
