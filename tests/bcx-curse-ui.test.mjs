import { readFileSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { runtime } from './helpers/runtime.mjs';

const settle = async () => { for (let i = 0; i < 12; i++) await new Promise(r => setImmediate(r)); };
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
const item = { group: 'ItemArms', state: 'stale', reason: null, canHotfix: true, permission: true };
const broken = { results: [item], stale: [item], fixable: [item] };
const healthy = { results: [{ group: 'ItemArms', state: 'ok' }], stale: [], fixable: [] };
async function setup({ scan, repair, backup } = {}) {
    const calls = [], settings = {};
    const player = { MemberNumber: 1, Name: 'Player' };
    const rt = runtime({ globals: { Player: player, setTimeout: fn => { setImmediate(fn); return 1; } }, mocks: {
        'src/core/feature-settings.js': { getFeature: k => settings[k], setFeature: (k, v) => { calls.push('setting'); settings[k] = v; } },
        'src/features/hotfix/bcx-curse-service.js': {
            getApi: () => ({}),
            scan: scan || (async () => calls.includes('import') ? healthy : broken),
            downloadBackup: data => { calls.push('download'); if (backup) backup(data); },
            repairAll: async (api, character, report, cancelled, beforeImport) => {
                if (beforeImport) await beforeImport({ __bcxExport: 1, cursesCurrent: {} });
                if (cancelled()) return 'cancelled';
                calls.push('import'); return repair ? repair() : 'fixed';
            },
        },
    } });
    const mod = await rt.load('src/features/hotfix/bcx-curse-dialog.js');
    const click = label => {
        const button = rt.document.querySelectorAll('button').find(b => b.textContent === label);
        assert.ok(button, `button ${label} exists`); button.dispatchEvent({ type: 'click' });
    };
    return { rt, mod, calls, settings, player, click };
}

test('check offers repair, temporary hotfix and cancel; repair asks for backup in a second stage', async () => {
    for (const remote of [false, true]) {
        const t = await setup(), done = t.mod.openCurseRepair(remote ? { MemberNumber: 2, Name: 'SUB' } : t.player);
        await settle();
        const root = t.rt.document.getElementById('lce-curse-dialog');
        const footer = root.querySelector('.lce-curse-actions');
        assert.deepEqual(footer.querySelectorAll('button').map(b => b.textContent), ['hf_repair','hf_only_hotfix','hf_cancel']);
        assert.equal(footer.querySelectorAll('button')[1].disabled, remote);
        assert.equal(t.calls.length, 0);
        t.click('hf_repair'); await settle();
        assert.deepEqual(footer.querySelectorAll('button').map(b => b.textContent), ['hf_backup_repair','hf_direct_repair']);
        assert.ok(root.querySelectorAll('button').some(b => b.textContent === '×'));
        t.click('hf_backup_repair'); await settle();
        assert.deepEqual(t.calls, ['download','import']);
        t.click('hf_cancel'); await done;
    }
});

test('backup failure prevents import; direct repair skips backup download', async () => {
    const t = await setup({ backup: () => { throw new Error('download failed'); } });
    const done = t.mod.openCurseRepair(); await settle(); t.click('hf_repair'); await settle();
    t.click('hf_backup_repair'); await settle();
    assert.deepEqual(t.calls, ['download']);
    assert.match(t.rt.document.getElementById('lce-curse-dialog').textContent, /hf_operation_failed/);
    t.click('hf_cancel'); await done;
    const other = await setup(), work = other.mod.openCurseRepair(); await settle();
    other.click('hf_repair'); await settle(); other.click('hf_direct_repair'); await settle();
    assert.deepEqual(other.calls, ['import']); other.click('×'); await work;
});

test('cancel during scan or second confirmation prevents import', async () => {
    const wait = deferred(), t = await setup({ scan: () => wait.promise });
    const done = t.mod.openCurseRepair(); await settle(); t.click('×'); wait.resolve(broken); await done;
    assert.equal(t.calls.length, 0);
    const other = await setup(), work = other.mod.openCurseRepair(); await settle();
    other.click('hf_repair'); await settle(); other.click('×'); await work;
    assert.equal(other.calls.length, 0);
});

test('cancel during native import closes the window and prevents duplicate operations', async () => {
    const wait = deferred(), t = await setup({ repair: () => wait.promise });
    const done = t.mod.openCurseRepair(); await settle(); t.click('hf_repair'); await settle();
    t.click('hf_direct_repair'); await settle(); await t.mod.openCurseRepair();
    assert.equal(t.rt.document.querySelectorAll('#lce-curse-dialog').length, 1);
    t.click('×'); wait.resolve('fixed'); await done;
    assert.deepEqual(t.calls, ['import']);
});

test('temporary-only action never imports; a check alone never changes the hotfix switch', async () => {
    const t = await setup({ scan: async () => ({ ...broken, fixable: [] }) });
    let done = t.mod.openCurseRepair(); await settle(); t.click('hf_cancel'); await done;
    assert.equal(t.calls.length, 0);
    done = t.mod.openCurseRepair(); await settle(); t.click('hf_only_hotfix'); await settle();
    assert.deepEqual(t.calls, ['setting']); assert.equal(t.settings.bcxCurseHotfix, true);
    t.click('hf_cancel'); await done;
    const clean = await setup({ scan: async () => healthy }); clean.settings.bcxCurseHotfix = true;
    done = clean.mod.openCurseRepair(); await settle();
    const buttons = clean.rt.document.querySelector('.lce-curse-actions').querySelectorAll('button');
    assert.equal(buttons[0].disabled, true); assert.equal(buttons[1].disabled, true);
    assert.equal(clean.calls.length, 0); clean.click('hf_cancel'); await done;
});

test('target invalidation before either confirmation stops writes', async () => {
    const t = await setup(); let valid = true;
    const done = t.mod.openCurseRepair(t.player, () => valid); await settle();
    t.click('hf_repair'); await settle(); valid = false; t.click('hf_direct_repair'); await done;
    assert.equal(t.calls.length, 0);
});

test('SUB button only appears on the curse list; stale permission responses cannot target another character', async () => {
    const player = { MemberNumber: 1 }, sub = { MemberNumber: 2 }, opened = [], draws = [], pending = [];
    const rt = runtime({ globals: {
        Player: player, InformationSheetSelection: sub, CurrentScreen: 'InformationSheet', MouseIn: () => true,
        DrawButton: (...args) => draws.push(args),
    }, mocks: {
        'src/features/hotfix/bcx-curse-service.js': { getApi: () => ({ sendQuery: () => { const p = deferred(); pending.push(p); return p.promise; } }) },
        'src/features/hotfix/bcx-curse-dialog.js': { openCurseRepair: (target, valid) => opened.push({ target, valid }), isCurseDialogOpen: () => false },
    } });
    rt.window.bcx = { inBcxSubscreen: () => true };
    const mod = await rt.load('src/features/hotfix/bcx-curse-sub.js');
    const stop = mod.installSubButton();
    const frame = list => rt.hooks.get('InformationSheetRun')([], () => {
        if (list) for (const [x, label] of [[120, 'Add new curse'], [400, 'Lift all curses']]) rt.hooks.get('DrawButton')([x, 820, 250, 90, label], () => {});
    });
    frame(false); await settle(); assert.equal(pending.length, 0);
    frame(true); await settle(); assert.equal(pending.length, 3);
    frame(false); pending.splice(0).forEach(p => p.resolve(true)); await settle();
    frame(true); await settle(); assert.equal(draws.length, 0);
    pending.splice(0).forEach(p => p.resolve(true)); await settle(); frame(true);
    assert.deepEqual(draws[0].slice(0, 4), [1815, 305, 90, 90]);
    assert.equal(draws[0][6], 'Icons/Crafting.png');
    rt.hooks.get('InformationSheetClick')([], () => assert.fail('repair click leaked to BCX'));
    assert.equal(opened[0].target, sub); assert.equal(opened[0].valid(), true);
    stop(); assert.equal(opened[0].valid(), false); assert.equal(rt.hooks.size, 0);
});


test('results group eight repairable and two healthy slots without repeating status labels', async () => {
    const t = await setup();
    const results = Array.from({ length: 10 }, (_, i) => ({ ...item, group: `slot${i}`, state: i < 8 ? 'stale' : 'ok' }));
    const text = t.mod.describe({ results });
    assert.equal(text.split('hf_status_fixable').length - 1, 1);
    assert.equal(text.split('hf_status_ok').length - 1, 1);
    assert.match(text, /hf_status_fixable \(8\)/);
    assert.match(text, /hf_status_ok \(2\)/);
});

test('the only three groups are repairable, healthy and permissions; footer buttons are centred', async () => {
    const t = await setup();
    const text = t.mod.describe({ results: [{ ...item, permission: false }, { ...item }, { ...item, state: 'ok' }] });
    assert.match(text, /hf_status_permission/); assert.match(text, /hf_status_fixable/); assert.match(text, /hf_status_ok/);
    const done = t.mod.openCurseRepair(); await settle();
    const footer = t.rt.document.querySelector('.lce-curse-actions');
    assert.match(footer.style.cssText, /justify-content:center/);
    for (const button of footer.querySelectorAll('button')) assert.match(button.style.cssText, /flex:1 1 160px/);
    t.click('hf_cancel'); await done;
});

test('all seven languages translate every active curse label without English placeholders', () => {
    const load = language => JSON.parse(readFileSync(new URL(`../Translation/${language}.json`, import.meta.url), 'utf8'));
    const en = load('EN');
    const keys = Object.keys(en).filter(k => k.startsWith('hf_') || k.includes('bcxCurseHotfix'));
    for (const lang of ['TW', 'CN', 'DE', 'FR', 'RU', 'UA']) {
        const translated = load(lang);
        for (const key of keys) {
            assert.ok(translated[key]?.trim(), `${lang}: missing ${key}`);
            assert.notEqual(translated[key], en[key], `${lang}: English placeholder ${key}`);
            assert.ok(!translated[key].includes('�'), `${lang}: invalid encoding ${key}`);
        }
    }
});
