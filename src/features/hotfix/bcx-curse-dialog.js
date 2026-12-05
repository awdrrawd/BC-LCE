import { T } from '../../core/i18n.js';
import { getFeature, setFeature } from '../../core/feature-settings.js';
import { getApi, scan, downloadBackup, repairAll } from './bcx-curse-service.js';

let busy = false;
export const isCurseDialogOpen = () => !!document.getElementById('lce-curse-dialog');

// This workflow intentionally stays in LCE, even when PCM provides its own modals.
function dialog(character) {
    const previousFocus = document.activeElement;
    const root = document.createElement('div'); root.id = 'lce-curse-dialog';
    root.style.cssText = 'position:fixed;inset:0;z-index:10000;background:#0009;display:flex;align-items:center;justify-content:center;padding:20px;color:var(--lce-text,#eee);font:16px Arial,sans-serif';
    const panel = document.createElement('section');
    panel.style.cssText = 'box-sizing:border-box;width:min(760px,100%);max-height:90vh;display:flex;flex-direction:column;overflow:hidden;background:var(--lce-main,#202124);border:1px solid var(--lce-accent,#8ab4f8);border-radius:14px;padding:24px;box-shadow:0 15px 50px #0008';
    panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-modal', 'true'); panel.setAttribute('aria-labelledby', 'lce-curse-title');
    const title = document.createElement('h2'); title.id = 'lce-curse-title'; title.textContent = `${T('hf_title')} — ${character.Name} (${character.MemberNumber})`;
    const text = document.createElement('div'); text.style.cssText = 'white-space:pre-wrap;line-height:1.6;overflow-wrap:anywhere;overflow:auto;min-height:0'; text.setAttribute('aria-live', 'polite');
    const actions = document.createElement('div'); actions.className = 'lce-curse-actions'; actions.style.cssText = 'flex-shrink:0;display:flex;flex-wrap:wrap;justify-content:center;align-items:center;gap:12px;margin-top:20px;padding-top:16px;border-top:1px solid #ffffff30';
    let resolveChoice = null;
    const state = { cancelled: false };
    const button = (label, fn) => {
        const b = document.createElement('button'); b.type = 'button'; b.textContent = label;
        b.style.cssText = 'flex:1 1 160px;max-width:240px;min-height:44px;padding:10px 16px;border:1px solid #888;border-radius:8px;background:#33465c;color:#fff;cursor:pointer;font:inherit';
        b.addEventListener('click', fn); return b;
    };
    const close = () => {
        state.cancelled = true; resolveChoice?.('cancel'); resolveChoice = null;
        root.remove(); previousFocus?.focus?.();
    };
    const cancel = button(T('hf_cancel'), close);
    const x = button('×', close); x.setAttribute('aria-label', T('hf_cancel')); x.style.cssText += ';flex:0 0 auto;min-width:44px;max-width:44px;min-height:44px;padding:8px';
    const header = document.createElement('div'); header.style.cssText = 'display:flex;align-items:flex-start;gap:16px;margin-bottom:20px;flex-shrink:0';
    title.style.cssText = 'flex:1;margin:0;font-size:24px;overflow-wrap:anywhere';
    header.append(title, x);
    actions.append(cancel); panel.append(header, text, actions); root.append(panel);
    root.addEventListener('keydown', event => {
        event.stopPropagation();
        if (event.key === 'Escape') { event.preventDefault(); close(); }
        if (event.key === 'Tab') {
            const buttons = [...panel.querySelectorAll('button')].filter(b => !b.disabled);
            const first = buttons[0], last = buttons.at(-1);
            if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
            else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
        }
    });
    for (const event of ['click', 'pointerdown', 'pointerup', 'mousedown', 'mouseup', 'touchstart', 'touchend']) root.addEventListener(event, e => e.stopPropagation());
    document.body.append(root); cancel.focus();
    const show = message => { if (!state.cancelled) { text.textContent = message; actions.replaceChildren(cancel); } };
    const choose = (message, choices, includeCancel = true) => {
        if (state.cancelled) return Promise.resolve('cancel');
        show(message);
        if (!includeCancel) cancel.remove();
        return new Promise(resolve => {
            resolveChoice = resolve;
            for (const [value, label, disabled = false, hint] of choices) {
                const action = button(T(label), () => { if (disabled) return; resolveChoice = null; actions.replaceChildren(cancel); cancel.focus(); resolve(value); });
                action.disabled = disabled;
                if (disabled) action.style.opacity = '0.45';
                if (hint) action.title = T(hint);
                actions.insertBefore(action, includeCancel ? cancel : null);
            }
            [...actions.querySelectorAll('button')].find(b => !b.disabled)?.focus();
        });
    };
    return { state, show, choose, close };
}

function grouped(rows, label) {
    const groups = new Map();
    for (const row of rows) {
        const heading = label(row);
        const names = groups.get(heading) || [];
        names.push(row.info?.asset?.Group?.Description || row.group);
        groups.set(heading, names);
    }
    return [...groups].map(([heading, names]) => `${heading} (${names.length})\n    ${names.join('、')}`).join('\n\n');
}

export function describe(report) {
    if (!report.results.length) return T('hf_empty');
    return grouped(report.results, r => T(r.state === 'ok' ? 'hf_status_ok' : r.permission ? 'hf_status_fixable' : 'hf_status_permission'));
}

export async function openCurseRepair(character = Player, valid = () => true) {
    if (busy) return;
    busy = true;
    const ui = dialog(character);
    const operator = Player, operatorId = Player.MemberNumber, memberId = character.MemberNumber;
    const cancelled = () => ui.state.cancelled || Player !== operator || Player.MemberNumber !== operatorId || character.MemberNumber !== memberId || !valid();
    try {
        ui.show(T('hf_scanning'));
        const api = getApi();
        let report = await scan(api, character);
        if (cancelled()) return;
        const choice = await ui.choose(`${describe(report)}\n\n${T('hf_repair_question')}`, [
            ['repair', 'hf_repair', !report.fixable.length],
            ['hotfix', 'hf_only_hotfix', character !== Player || !report.stale.length, character !== Player ? 'hf_remote_hotfix' : undefined],
        ]);
        if (choice === 'cancel' || cancelled()) return;
        if (choice === 'hotfix') {
            if (setFeature('bcxCurseHotfix', true) === false) throw new Error('hf_setting_failed');
            await ui.choose(`${T('hf_hotfix_enabled')}\n\n${T('sd_bcxCurseHotfix')}`, []);
            return;
        }
        const backupChoice = await ui.choose(T('hf_repair_question'), [['backup', 'hf_backup_repair'], ['direct', 'hf_direct_repair']], false);
        if (backupChoice === 'cancel' || cancelled()) return;
        ui.show(`${T('hf_repairing')}\n${T('hf_cancel_inflight')}`);
        const result = await repairAll(api, character, report, cancelled, backupChoice === 'backup' ? async data => {
            if (cancelled()) return;
            ui.show(T('hf_backing_up'));
            await downloadBackup(data, character, api, cancelled);
            ui.show(`${T('hf_repairing')}\n${T('hf_cancel_inflight')}`);
        } : null);
        if (cancelled()) return;
        report = await scan(api, character);
        if (cancelled()) return;
        if (result === 'fixed' && character === Player && !report.stale.length && getFeature('bcxCurseHotfix')) setFeature('bcxCurseHotfix', false);
        await ui.choose(`${T(`hf_result_${result}`)}\n\n${describe(report)}`, []);
    } catch (error) {
        console.warn('[LCE] curse repair', error);
        if (!cancelled()) await ui.choose(`${T('hf_operation_failed')}\n${T(error?.message?.startsWith('hf_') ? error.message : 'hf_unknown')}`, []);
    } finally { ui.close(); busy = false; }
}
