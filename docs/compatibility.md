# 相容性：WCE、Responsive／HSC 與 Bondage Club 版本

## WCE／LCE 共存

比對基準：WCE 6.3.19（2026-09-05，來源檢查加模擬測試）；之後尚未重新比對 WCE 新版。僅修改 LCE，不修改 WCE。以下不代表雙插件實機驗收已完成。

### 原則

相同操作以 WCE 已載入且該功能即時開啟時優先；WCE 關閉該功能，LCE 才接手。不能只判斷插件存在，也不能以 hook 優先權代替事件所有權。保留使用者兩邊的設定，只抑制重複執行。`WCE_OVERLAPS` 是說明表，不會自動套用避讓；執行點仍須呼叫相容判斷（`core/wce-compat.js` 的 `shouldLceHandle`）。

### 已處理的重複功能

| 功能 | 處理 |
| --- | --- |
| 手動角色快取 | WCE `manualCacheClear` 開啟時不插入 LCE 按鈕（避免兩顆按鈕）；重建選單清除自己的舊按鈕，舊按鈕事件亦重新檢查 |
| 自動角色快取 | LCE 每次計時及等待安全時機時重查 WCE `automateCacheClear`，交接後不執行舊任務。貼圖品質調整所需的 `reloadTextures` 不屬於週期清理，仍保留 |
| 私聊目標解除 | `whisperTargetReset` 的事件入口與逾時回呼均避讓 WCE `whisperTargetFixes` |
| 好友離線通知 | 僅 WCE `friendPresenceNotifications` ＋ `friendOfflineNotifications` 同時開啟時避讓；WCE 只開上線通知時 LCE 離線通知仍工作 |
| 好友查詢 | LCE 共用 socket 查詢回應，不再發自己的重複查詢 |
| Uwall | 共享旗標使用 LCE 或 WCE 任一啟用（狀態合併，不套用一般「避讓後 false」公式），LCE 關閉值不得覆寫 WCE 已開啟的旗標 |
| 聊天對比色 | WCE `chatColors` 開啟時移除 LCE 自己的 class |
| 私聊輸入斜體 | WCE `whisperInput` 開啟時不套用 LCE 自己的 class |
| 表情引擎 | 統一查詢 Responsive／WCE 所有權；WCE `animationEngine` 啟用時 LCE 避讓。保留 `lceAnimationEngineEnabled`、`lcePushEvent` 公開入口，不覆寫已存在的 `bceAnimationEngineEnabled` |
| 表情計時與驗證 | 改為 hook，不再 patch `TimerInventoryRemove`、`ValidationSanitizeProperties` |
| 圖層隱藏與玩家外觀同步 | 仍需兩處 patch；替換字串與 WCE 一致，共用 `wceServerAppearance` 入口 |

WCE 對應實作：`functions/cacheClearer.ts`、`chatRoomWhisperFixes.ts`、`friendPresenceNotifications.js`、`util/settings.ts`。

### 已有避讓、仍需共存實測

聊天嵌入、pending 訊息、IM、歷史 Profile、富文字 Profile；延伸衣櫃、保存確認、圖層隱藏；重連、離房確認、自訂內容來源檢查、自動屏蔽新玩家；防亂碼、防聾、口吃、撬鎖、自動掙扎、綁縛時分層、物品反作弊；通用指令在註冊時依 WCE 狀態過濾（WCE 晚載入或後續啟停的交接未完整保證）。

部分名稱不同：`antiCheatLevelEnabled` 對 `itemAntiCheat`，上／下線通知需組合判斷。不要直接遍歷同名表就假設已避讓。

### 非完全相同，不自動關閉

- LCE `arousalGrowthAmount` 是增長倍率；WCE `alternateArousal` 是整套慾望演算法，可能疊加，需先決定預期效果。
- LCE 圖像染色、直式介面、容量管理與 WCE 不應按名稱相似就停用。
- `allowIMBypassBCX` 兩邊都有，各自 IM 原則上已避讓；BCX 攔截的整體順序仍需檢查。
- LCE `urlAsOoc` 在 WCE 設定表找不到同名 key，不能與 `ctrlEnterOoc` 視為等價。

### 啟動分流與資料互通

登入介面與帳號記憶不避讓 WCE。主題 hook 在 BC 核心就緒時安裝，避免錯過按鈕建立。帳號設定載入後先安裝獨立功能與可即時避讓的混合模組，再等待 WCE 就緒（最多 3 秒），安裝其餘共存模組（見 [架構](./architecture.md) 的啟動順序）。

- 筆記維持 WCE 共用資料庫與 schema：只合併進行中的讀取，不快取已完成讀取；WCE 接管時不由 LCE 背景更新旗標；LCE 明確儲存成功仍立即發布旗標。
- 徽章由 LCE 優先控制，保留暫藏 FBC 的相容方式；已測試 WCE hook 先／後註冊，但仍依賴已知的 WCE hook 優先序，不代表所有第三方版本皆已驗證。
- 衣櫃額外格與圖層隱藏沿用 WCE 的 `FBCWardrobe`、`WCEOverrides` 鍵。

驗收清單見 [未完工作](./unfinished-work.md)。

## Responsive／LCE／HSC 表情與口型分工

兩套表情功能各自維護，不建立表情事件橋接、不自動改設定。

- Responsive 設定頁在 `enabled` 與 `reactions` 都開啟時，即時讀取 WCE `fbcSettingValue` 與 LCE `getFeature` 的 `animationEngine`、`activityExpressions`；對方兩個開關都開啟才提示「請關閉其中一方，否則可能發生衝突」，不要求 LCE 暫停。
- 口型不提示：LCE `autoMouthOnTalk` 啟用時 Responsive 直接避讓，停用後可恢復。本機 WCE 沒有對等的口型功能，不以 `animationEngine` 代替。
- 實作差異保留：Responsive 使用原生表情函式與還原計時器，LCE 使用表情／姿勢佇列；口型都是暫時覆蓋繪圖、完成後還原（Responsive 逐字交替，LCE 有字母映射與 CJK 後備節奏）。不複製或合併演算法。
- HSC 已公開唯讀的 `Liko.HSC.expressions`（`apiVersion: 1`，`getState()` 回傳 active／count／groups）。LCE（`core/hsc-compat.js`）依受控部位讓位，並丟棄催眠期間的低優先表情；建議的優先序是 HSC 高於一般自動表情，Responsive／LCE 同級採最後有效事件優先。

**Responsive 端已知問題**（由 BC-Responsive 倉庫追蹤，不在 LCE 處理）：同值新效果被舊計時器提前撤銷、已過期表情復活、Responsive 與 LCE 對期限的理解不同（Responsive 不傳 `Timer` 而另用 `setTimeout`，LCE 視為無限期 ManualOverride）、尚未讀取 HSC 表情狀態、口型有獨立繪圖路徑且沒有 HSC 檢查。跨插件協調方式尚未實作，不能只調整 hook 順位或提高刷新頻率。

## Bondage Club 版本相容

### 原生功能與 LCE 的分工

- **支援範圍**：只支援目前的 BC 版本（基準見 `scripts/bc-compat-baseline.json`，現為 R135 正式版；BC 釋出新版後請重新 `--update`）。BC 不會退版，因此 R132／R133 以前才有的差異（`Icons/Small/`、`DrawGetImage` 回傳 `<img>`、`ControllerAddActiveArea`、畫布式 `OnlineProfile`、R129 圖層版面、`LoginDoLogin` 缺席、表情佇列缺失等）都已移除，不再提供退路。
- **衣櫃（R132 起）**：原生衣櫃已內建角色預覽、身體部位選項與覆蓋確認，LCE 的「私人衣櫃」與「確認覆蓋」已移除，不再接管這個畫面。保留延伸衣櫃（`FBCWardrobe` 額外 72 格，與前 24 格分開保存）、圖層隱藏與直接獲得衣櫃。
- **圖示與圖片**：表情與活動圖示在 `Icons/Expressions/`、`Icons/Activity/`，染色政策見 `features/theme/image-policy.js`；`DrawGetImage` 回傳 `ImageBitmap`（尚未載入時為 `undefined`）。
- **表情佇列**：採用 WCE commit `e276826`（`KittenApps/WCE`）的修正，`Player.ExpressionQueue` 清除時設成空陣列而不是刪除屬性。R134 的 `StruggleMinigameHandleExpression` 已自行處理缺失佇列（`?? []`），不再需要額外 hook。
- **姿勢**：`PoseSetActive` 是正式入口，`CharacterSetActivePose` 只是轉呼叫它的棄用別名，所以 LCE 只掛 `PoseSetActive`。
- **個人檔案頁（R134 起為 DOM 畫面）**：`social/profile.js`、`social/past-profiles.js` 只掛 `OnlineProfileLoad`／`OnlineProfileSetMode`／`OnlineProfileExit`／`OnlineProfileUnload`，輸入框 id 見 `OnlineProfile.IDs`（`online-profile-description-input`、`online-profile-owners-notes-input`）。
- **物品 Craft 序列化（R133 起）與屬性壓縮（R134 起）**：影響 BCX 詛咒資料格式，LCE 以不看日期的同一條路處理（見 [bcx-curse-hotfix](./bcx-curse-hotfix.md)）。
- **R135**：
  - `ChatRoomSyncSingle` 變成空的棄用函式（socket 的 `ChatRoomSyncSingle` 與 `ChatRoomSyncCharacter` 事件都轉到 `ChatRoomSyncCharacter`）。反作弊（整體外觀）、歷史 Profile 因此改掛 `ChatRoomSyncCharacter`；表情引擎的 socket 監聽兩個事件名都綁。
  - `DrawRect`／`DrawEmptyRect`／`DrawText`／`DrawArousalMeter`／`DrawCharacter` 多了離屏 `canvas` 參數（`DrawCharacter` 改為 options 物件）。主題 hook 改色時原樣轉傳尾端參數，且不再強制 `DrawEmptyRect` 粗細為 2。
  - `LoginLoad` 為 async；登入頁 hook 改為 await 後才 `checkScene`。
  - `ChatRoomClick`／`ChatRoomKeyDown`／`ChatRoomResize` 改為委派 `ChatRoomActiveView`；`ChatRoomKeyDown` 回傳布林（LCE 的 Enter 相容 hook 已相容）。
  - `Layering._ResetClickListener` 改為只重設「目前分頁」（priority／translation／scale／rotate）；`layering-hide.js` 的重設 hook 因此只在 LCE 自己的 Hide 分頁（`activeTab === 'lce-hide'`）才清除 `wceOverrideHide`，在其他分頁按重設不會洗掉隱藏設定。
  - `ItemPropertiesValidate` 對 `PropertyData` 沒有條目的欄位改為原樣保留（且 `Item.js`／`Crafting.js` 白名單已收錄 `wceOverrideHide`），`layering-hide.js` 的還原 hook 在 R135 變成多餘但無害的保險。
  - `DrawCharacterName` 為新函式（#7037 字級整合）：名稱字級由 `fontSizeZoom` 決定、預設等於角色縮放，房內人多時名稱變小。`chatNameSize` 設定（`features/chat/name-size.js`）只攔這個函式調整字級或隱藏，不改 `DrawCharacter`。
  - `ChatRoomMessageDisplay`（回覆元素改以 `ElementButton` 建構）、`Layering.Load`（root 已存在時直接重新顯示）函式本體有變，但 LCE 用到的參數與 DOM 結構不變，已逐項核對無需修改。
- **R134**：`ExtendedItemInit`／`ValidationSanitizeProperties` 會以 `ItemPropertiesValidate` 驗證，`layering-hide.js` 為此保留 `wceOverrideHide` 相容處理（可移除時機：`PropertyData` 補上 `wceOverrideHide` 條目後）；原生資料頁 `InformationSheet` 的重新排版見 `social/info-sheet-layout.js`。

### BC 掛鉤檢查（`npm run check:bc`）

移植自 AEE 的 `check-bc-compat.mjs`，提早發現 BC 改版造成的掛鉤失效。

```sh
# 與已提交的基準（scripts/bc-compat-baseline.json）比對
npm run check:bc -- --bc-dir <BC 原始碼資料夾>
# 確認過 BC 的變動後更新基準
npm run check:bc -- --bc-dir <BC 原始碼資料夾> --update
```

- 以 AST 找出 LCE 所有掛鉤名稱：`hook`／`registerHook`／`patch`、ModSDK 原生 API、`createHook('x')('Name')` 行內形式；`for (const fn of [...]) hook(fn)` 視為「擇一」（BC 改名時只會有其中一個名稱存在；目前沒有程式碼使用）。
- 三項檢查：函式是否還在、函式本體雜湊（與 ModSDK `originalHash` 相同的 CRC32）是否變動、`patchFunction` 的取代字串是否仍在函式本體（不在時 ModSDK 只會警告，功能卻靜默失效）。支援 `var X = new class {…}` 這類單例（例如 `ToastManager._process`）。
- 結束碼：0 = 一致、1 = 有差異、2 = 用法或解析錯誤。
- 新增或移除 hook 後請重新 `--update`；`tests/bc-compat.test.mjs` 會檢查基準是否涵蓋目前所有 hook。目前基準的 BC 版本與函式清單以 `scripts/bc-compat-baseline.json` 為準。
- `bc-compat.yml` 每週檢查 BC 程式碼鏡像並開 issue，見 [自動檢查與建置](./automation.md)。
