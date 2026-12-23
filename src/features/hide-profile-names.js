// 在個人資料等頁面隱藏角色名稱（hideProfileNames，misc 分類）。
//
// BC R135 的 DrawCharacter 預設 drawName = true，只有 InformationSheet 等少數呼叫端傳 drawName: false，
// 所以偏好設定等頁面的角色腳下也會出現名稱。名稱一律經 DrawCharacterName 繪製，攔這裡即可。
// 聊天室（含角色對話、地圖視圖）不受影響。
import { createHook } from '../core/hooks.js';
import { getFeature } from '../core/feature-settings.js';

const hook = createHook('hide-profile-names');

/** CurrentModule 不是 Character、但同樣屬於預覽用途的畫面。 */
const PREVIEW_SCREENS = new Set(['Crafting', 'Shop2', 'NicknameManagement']);

export function shouldHideName(module, screen) {
    return module === 'Character' || PREVIEW_SCREENS.has(screen);
}

let installed = false;

export function installHideProfileNames() {
    if (installed) return;
    installed = true;
    hook('DrawCharacterName', 0, (args, next) => {
        if (getFeature('hideProfileNames') && shouldHideName(CurrentModule, CurrentScreen)) return undefined;
        return next(args);
    });
}
