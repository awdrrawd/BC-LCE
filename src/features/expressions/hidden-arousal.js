// Shared hidden-arousal coordinator used by LCE, HHA, and AEE.

import modApi from '../../modsdk.js';
import { getFeature } from '../../core/feature-settings.js';
import { LOG } from '../../core/constants.js';
import { reportOnce } from '../../core/diagnostics.js';

// 隱藏範圍：只有「聊天室內的角色對話畫面」。詳見 docs/hidden-arousal.md。
// R135 的衣櫃（Appearance）與個人資料（InformationSheet）原版已不畫興奮條，故不再處理；
// 對話畫面仍會畫（Scripts/Dialog.js 傳 drawArousalMeter: true）。
// TODO：之後評估是否整個移除本功能。

const REGISTRY_KEY = '__hotfix_HiddenArousal';

function shouldHide() {
    if (!getFeature('hideArousalMeter')) return false;
    try {
        return CurrentScreen === 'ChatRoom'
            && typeof CurrentCharacter !== 'undefined'
            && CurrentCharacter !== null;
    } catch { return false; }
}

function getRegistry() {
    window.Liko = window.Liko ?? {};
    const current = window.Liko[REGISTRY_KEY];
    if (current?.version === 1 && current.providers) return current;
    return window.Liko[REGISTRY_KEY] = { version: 1, installed: false, providers: {} };
}

let installed = false;

export function installHiddenArousal() {
    if (installed) return;
    installed = true;

    const registry = getRegistry();
    registry.providers.LCE = shouldHide;
    if (registry.installed) return;

    try {
        modApi.hookFunction('DrawArousalMeter', 10, (args, next) => {
            for (const provider of Object.values(registry.providers)) {
                try { if (provider()) return; } catch (e) { reportOnce('arousal meter provider', e); }   // 卸載中的 provider 不該影響其他 provider
            }
            return next(args);
        });
        registry.installed = true;
    } catch (e) {
        console.warn(LOG, 'Shared hidden-arousal hook unavailable:', e?.message ?? e);
    }
}
