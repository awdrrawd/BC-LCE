# 隱藏對話畫面興奮條

偏好設定 → 熱修 →「隱藏對話畫面興奮條」，預設關閉。設定鍵為 `hideArousalMeter`（沿用舊鍵，已開啟的使用者不需重設）。

## 範圍

只在聊天室內打開角色對話時隱藏（`CurrentScreen === 'ChatRoom'` 且 `CurrentCharacter` 不為空）。
掛鉤 `DrawArousalMeter`，所以其他模組掛在其上的 HUD 也會一併隱藏。

## 為什麼收斂範圍

依 BC R135 原始碼，各畫面原版行為如下：

| 畫面 | 原版是否畫興奮條 | LCE 是否隱藏 |
|---|---|---|
| 衣櫃（Appearance） | 否 | 否（原本有，已移除） |
| 個人資料（InformationSheet） | 否 | 否（原本有，已移除） |
| 聊天室角色對話 | 是 | 是 |

若其他模組在衣櫃或個人資料頁自行呼叫 `DrawArousalMeter`，LCE 不會再擋下。

## 與其他模組共用

`window.Liko.__hotfix_HiddenArousal` 由 LCE、HHA、AEE 共用，任一方要求隱藏就會隱藏。
因此本次只改變 LCE 自己的判斷範圍。

## 待評估

是否整個移除。移除後，對話畫面的興奮條與附掛的 HUD 會恢復顯示。
若日後 BC 原版在對話畫面也不再畫興奮條，即可移除本功能。
