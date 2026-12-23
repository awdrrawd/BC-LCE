// BCX「Seeing whitelist」(alt_seeing_whitelist) 分頁熱修。
// BCX 在 BC 分頁之後用「本頁人數 === 1」判斷只畫自己，房間恰好 11 人時第 2 頁的第 11 人會被換掉。
// 做法：在 BCX（priority 0）內側記下 BC 原本的分頁結果，外側於總人數 > 10 時依顯示行為修正：
//   whitelist（白名單優先）：保留 BCX 每一頁加入白名單成員的行為，只把被換掉的那 1 人補回來。
//   all（所有人）：還原 BC 原本的分頁，每個人只出現在自己那一頁。

import { createHook } from '../../core/hooks.js';
import { getFeature } from '../../core/feature-settings.js';

let installed = false;

export function installBcxSeeingWhitelistHotfix() {
    if (installed) return;
    installed = true;

    const hook = createHook('hotfix-bcx-whitelist', () => getFeature('bcxSeeingWhitelistEnabled') === true);
    let page = null;

    hook('ChatRoomUpdateDisplay', -10, (args, next) => {
        const result = next(args);
        // 必須複製：BCX 會直接 push 進同一個陣列
        page = ChatRoomCharacterDrawlist.slice();
        return result;
    });
    hook('ChatRoomUpdateDisplay', 10, (args, next) => {
        page = null;
        const result = next(args);
        if (page && ChatRoomCharacterViewIsActive() && ChatRoomCharacterViewCharacterCountTotal > 10) {
            if (getFeature('bcxSeeingWhitelist') === 'all') {
                ChatRoomCharacterDrawlist = page;
            } else if (page.length === 1) {
                // BCX 把本頁唯一的人換成了 Player：拿掉誤塞的 Player，補回本頁的人
                const extras = ChatRoomCharacterDrawlist.filter(C => C !== page[0] && C !== Player);
                ChatRoomCharacterDrawlist = page.concat(extras)
                    .sort((a, b) => ChatRoomCharacter.indexOf(a) - ChatRoomCharacter.indexOf(b));
            }
            ChatRoomCharacterViewCharacterCount = ChatRoomCharacterDrawlist.length;
        }
        return result;
    });
}
