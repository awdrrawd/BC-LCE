import { createHook } from '../../core/hooks.js';
import { createScope } from '../../core/lifecycle.js';
import { T } from '../../core/i18n.js';
import { getApi } from './bcx-curse-service.js';
import { openCurseRepair, isCurseDialogOpen } from './bcx-curse-dialog.js';
import { reportOnce } from '../../core/diagnostics.js';

const RECT = [1815, 305, 90, 90];

// BCX has no page extension API. Recognise its list only during its own draw.
export function installSubButton() {
    const scope = createScope();
    const hook = createHook('hotfix-bcx-sub');
    let drawing = false, markers = 0, pageTarget = null, alive = true;
    let permission = null, checkedAt = 0, pending = false, generation = 0;
    const selection = () => typeof InformationSheetSelection !== 'undefined' ? InformationSheetSelection : null;
    const clear = () => { pageTarget = null; permission = null; checkedAt = 0; pending = false; generation++; };
    scope.add(() => { alive = false; clear(); });
    scope.add(hook('DrawButton', 20, (args, next) => {
        if (drawing) {
            if (args[0] === 120 && args[1] === 820 && args[4] === 'Add new curse') markers |= 1;
            if (args[0] === 400 && args[1] === 820 && args[4] === 'Lift all curses') markers |= 2;
        }
        return next(args);
    }));
    scope.add(hook('InformationSheetRun', 20, (args, next) => {
        markers = 0; drawing = true;
        let result;
        try { result = next(args); } finally { drawing = false; }
        const target = selection();
        if (markers !== 3 || !window.bcx?.inBcxSubscreen?.() || !target?.MemberNumber || target.MemberNumber === Player.MemberNumber) {
            if (pageTarget) clear();
            return result;
        }
        if (pageTarget?.MemberNumber !== target.MemberNumber) { clear(); pageTarget = target; }
        if (!pending && Date.now() - checkedAt > 10000) {
            pending = true; checkedAt = Date.now();
            const version = generation;
            Promise.resolve().then(async () => {
                const api = getApi();
                const values = await Promise.all(['exportimport_export', 'curses_normal', 'curses_limited'].map(p => api.sendQuery('permissionAccess', p, target.MemberNumber)));
                if (alive && version === generation) permission = values[0] === true && (values[1] === true || values[2] === true);
            }).catch((e) => { reportOnce('BCX curse permission check', e); if (alive && version === generation) permission = false; })
                .finally(() => { if (alive && version === generation) pending = false; });
        }
        if (permission) DrawButton(...RECT, '', 'White', 'Icons/Crafting.png', T('hf_title'));
        return result;
    }));
    scope.add(hook('InformationSheetClick', 20, (args, next) => {
        if (isCurseDialogOpen()) return;
        if (permission && pageTarget && selection()?.MemberNumber === pageTarget.MemberNumber && window.bcx?.inBcxSubscreen?.() && MouseIn(...RECT)) {
            const target = pageTarget, version = generation;
            void openCurseRepair(target, () => alive && version === generation && selection()?.MemberNumber === target.MemberNumber && CurrentScreen === 'InformationSheet');
            return;
        }
        return next(args);
    }));
    scope.add(hook('InformationSheetExit', 20, (args, next) => { clear(); return next(args); }));
    return () => scope.dispose();
}
