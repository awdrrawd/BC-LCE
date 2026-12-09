import { SETTING_CHANGED_EVENT } from '../../core/constants.js';
import { getFeature } from '../../core/feature-settings.js';
import { createHook } from '../../core/hooks.js';
import { createScope } from '../../core/lifecycle.js';
import { registerHotfixHandlers } from './actions.js';
import * as core from './bcx-curse-core.js';
import { getApi, scan, isRepairing } from './bcx-curse-service.js';
import { openCurseRepair } from './bcx-curse-dialog.js';
import { installSubButton } from './bcx-curse-sub.js';
import { reportOnce } from '../../core/diagnostics.js';

let installed = false, thermalScope = null, stopSub = null;
const accommodated = new Set();
function stopThermal() { thermalScope?.dispose(); thermalScope = null; accommodated.clear(); }
function startThermal() {
    if (thermalScope) return;
    const scope = thermalScope = createScope();
    let api = null;
    const refresh = () => {
        if (thermalScope !== scope || !api) return;
        accommodated.clear();
        for (const group of AssetGroup.filter(g => g.Family === Player.AssetFamily)) {
            try {
                if (isRepairing(group.Name)) continue;
                const status = core.inspectGroup(api, group.Name);
                if (status.state !== 'stale') continue;
                const match = core.wornItemMatches(status.info);
                if (!match.ok || !core.wornContentMatchesCurse(status.info, match.worn).ok) continue;
                accommodated.add(group.Name);
                core.accommodateGroup(api, group.Name);
            } catch (error) { reportOnce('BCX curse accommodation', error); }
        }
    };
    const wait = () => {
        if (thermalScope !== scope) return;
        try { api = getApi(); } catch { scope.timeout(wait, 1000); return; }   // BCX 還沒載入：預期內的失敗，每秒重試直到有 API
        const hook = createHook('hotfix-bcx', () => getFeature('bcxCurseHotfix') === true);
        scope.add(hook('ServerAppearanceLoadFromBundle', 0, (args, next) => {
            const result = next(args); if (args[0] === Player && !args[4]) refresh(); return result;
        }));
        scope.add(hook('ChatRoomSyncItem', 0, (args, next) => {
            const result = next(args); if (args[0]?.Item?.Target === Player.MemberNumber) refresh(); return result;
        }));
        scope.add(api.on('curseTrigger', () => scope.timeout(refresh, 0)));
        // Discover remote repairs even if no appearance event fires.
        const tick = () => { refresh(); scope.timeout(tick, 2000); };
        tick();
    };
    wait();
}
export function installBcxCurseHotfix() {
    if (installed) return;
    installed = true;
    registerHotfixHandlers({ check: () => openCurseRepair(), fix: () => openCurseRepair() });
    window.addEventListener(SETTING_CHANGED_EVENT, event => {
        if (event.detail?.key === 'bcxCurseHotfix') {
            if (event.detail.value) startThermal(); else stopThermal();
        }
        if (event.detail?.key === 'bcxCurseHotfixSub') {
            stopSub?.(); stopSub = event.detail.value ? installSubButton() : null;
        }
    });
    if (getFeature('bcxCurseHotfix')) startThermal();
    if (getFeature('bcxCurseHotfixSub')) stopSub = installSubButton();
}
export const bcxCurseHotfixApi = Object.freeze({
    check: () => scan(getApi(), Player),
    fix: () => openCurseRepair(),
    accommodated: () => [...accommodated],
});
