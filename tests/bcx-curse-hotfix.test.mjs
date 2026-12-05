import test from 'node:test';
import assert from 'node:assert/strict';
import { runtime } from './helpers/runtime.mjs';

// ── 假的 BC / BCX 環境 ─────────────────────────────────────────────────────
// 「新格式」＝屬性鍵 Legacy 被 BC 重寫成 Modern（字串）；Craft 只留白名單欄位（R133 起的行為）。
// 這不是真的 BC，只是讓「舊資料經 bundle 往返後會變」這件事可重現。
const CRAFT_KEEP = ['Name', 'MemberName', 'MemberNumber', 'Description', 'Effects', 'Private'];
const json = x => JSON.stringify(x);
const copy = x => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));

function migrateProperty(p) {
    if (!p) return p;
    const out = { ...p };
    if ('Legacy' in out) { out.Modern = String(out.Legacy); delete out.Legacy; }
    return out;
}
function migrateCraft(c) {
    if (!c) return c;
    return Object.fromEntries(Object.entries(c).filter(([k]) => CRAFT_KEEP.includes(k)));
}

const itemGroup = { Name: 'ItemArms', Category: 'Item', Family: 'Female3DCG', AllowNone: true, ColorSchema: ['Default'] };
const clothGroup = { Name: 'Cloth', Category: 'Appearance', Family: 'Female3DCG', AllowCustomize: true, ColorSchema: ['Default'] };
const asset = (Name, Group = itemGroup) => ({ Name, Group, DefaultColor: ['Default'], Extended: true });

function env({ worn = [], allow = true, permissions = { curses_normal: true, curses_limited: true, curses_global_configuration: true } } = {}) {
    const player = { AssetFamily: 'Female3DCG', MemberNumber: 1, Appearance: worn };
    const queries = [];
    const curses = {};
    const category = { access_normal: true, access_limited: true, limits: {}, data: { itemRemove: false }, conditions: {} };
    const exportData = () => ({ __bcxExport: 1, cursesCurrent: {
        categoryConfig: { data: category.data, timer: null, timerRemove: false, requirements: {} },
        conditions: Object.fromEntries(Object.entries(curses).map(([g, c]) => {
            const { addedBy, ...meta } = category.conditions[g];
            return [g, { ...meta, data: { Name: c.asset.Name, Property: c.property, Craft: c.craft, Color: c.color, Difficulty: c.difficulty, curseProperty: !!c.curseProperty, ...(category.conditions[g]?.data?.itemRemove ? { itemRemove: true } : {}) } }];
        }))
    } });
    const api = {
        getCurseInfo: g => curses[g] ?? null,
        async sendQuery(type, data) {
            queries.push([type, copy(data)]);
            if (type === 'conditionsGet') return copy(category);
            if (type === 'export_import_do_export') return JSON.stringify(exportData());
            if (type === 'permissionAccess') {
                if (permissions instanceof Error) throw permissions;
                return permissions[data] === true;
            }
            if (type === 'export_import_do_import') {
                if (!allow) return 'Missing permissions';
                const imported = JSON.parse(data.data).cursesCurrent;
                for (const [group, row] of Object.entries(imported.conditions)) {
                    curses[group] = { ...curses[group], property: copy(row.data.Property), craft: copy(row.data.Craft) };
                }
                return 'Done!';
            }
            return undefined;
        },
        on: () => () => {},
    };
    const globals = {
        Player: player,
        ValidationModifiableProperties: ['Effect', 'Expression', 'LockedBy'],
        CraftingPropertyExclude: new Set(['HeartRate']),
        CraftingStatusType: { OK: 2, ERROR: 1, CRITICAL_ERROR: 0 },
        CraftingValidate: (c) => (c && c.Name ? 2 : 0),
        AppearanceItem: { fromAsset: (a, o) => ({ Asset: a, Property: copy(o?.property) ?? {}, Craft: copy(o?.craft), Color: copy(o?.color), Difficulty: o?.difficulty }) },
        ExtendedItemInit() {},
        ServerBundledItemFromAppearanceItem: item => ({ Property: copy(item.Property), Craft: copy(item.Craft) }),
        ServerBundledItemToAppearanceItem: (_f, bundle) => ({ Property: migrateProperty(bundle.Property), Craft: migrateCraft(bundle.Craft) }),
        InventoryGet: (C, group) => C.Appearance.find(i => i.Asset.Group.Name === group) ?? null,
        CommonArraysEqual: (a, b) => json(a) === json(b),
        ServerParseColor: (_a, c) => (Array.isArray(c) ? c : [c]),
        AssetGroup: [itemGroup, clothGroup],
        AssetGet: (_family, group, name) => asset(name, group === 'Cloth' ? clothGroup : itemGroup),
    };
    return { player, queries, curses, api, globals, category, exportData, add(c) { curses[c.group] = c; category.conditions[c.group] = { active: true, timer: 123456, timerRemove: false, requirements: null, favorite: false, addedBy: 42, data: { Name: c.asset.Name, curseProperties: !!c.curseProperty, itemRemove: false } }; } };
}
const wornItem = (a, Property = {}, Craft, Color) => ({ Asset: a, Property, Craft, Color });
async function loadCore(e) { return runtime({ globals: e.globals }).load('src/features/hotfix/bcx-curse-core.js'); }
const cursed = (a, extra = {}) => ({ group: a.Group.Name, asset: a, active: true, curseProperty: false, ...extra });


async function loadService(e) { return runtime({ globals: e.globals }).load('src/features/hotfix/bcx-curse-service.js'); }
function stale(options = {}) {
    const a = asset('Cuffs');
    const e = env({ worn: [wornItem(a, { Legacy: 5 }, { Name: 'x', Legacy: true })], ...options });
    e.add(cursed(a, { curseProperty: true, property: { Legacy: 5 }, craft: { Name: 'x', Legacy: true } }));
    return e;
}
test('normalisation includes craft context and reports unneeded properties as healthy', async () => {
    const e = stale(), seen = [], original = e.globals.ServerBundledItemToAppearanceItem;
    e.globals.ServerBundledItemToAppearanceItem = (family, bundle, options) => { seen.push(options.C); return original(family, bundle); };
    const core = await loadCore(e), target = { ...e.player, MemberNumber: 2 };
    assert.equal(core.inspectCurseData('ItemArms', e.curses.ItemArms, target).state, 'stale');
    assert.ok(seen.every(c => c === target));
    assert.equal(core.inspectCurseData('ItemArms', cursed(asset('Cuffs'), { property: { Legacy: 5 } })).state, 'ok');
    assert.equal(json(core.makeSaved({ Difficulty: 5, Effect: ['Lock', 'Freeze'] }, clothGroup)), json({ Effect: ['Freeze'] }));
});

test('unworn or different worn items are repairable without touching appearance', async () => {
    for (const worn of [[], [wornItem(asset('Other'), { Tight: false }, { Name: 'other' }, ['Red'])]]) {
        const e = stale({ worn }), svc = await loadService(e), before = json(e.player.Appearance);
        const report = await svc.scan(e.api);
        assert.equal(report.fixable.length, 1);
        assert.equal(await svc.repairAll(e.api, e.player, report), 'fixed');
        assert.equal(json(e.player.Appearance), before);
        assert.equal((await svc.scan(e.api)).stale.length, 0);
        assert.equal(e.queries.filter(q => q[0] === 'curseItem').length, 0);
    }
});

test('native import requires configuration, normal and limited rights; blocked slots are excluded', async () => {
    for (const missing of ['curses_global_configuration', 'curses_normal', 'curses_limited']) {
        const permissions = { curses_global_configuration: true, curses_normal: true, curses_limited: true }; delete permissions[missing];
        const e = stale({ permissions }), svc = await loadService(e), report = await svc.scan(e.api);
        assert.equal(report.fixable.length, 0); assert.equal(report.stale[0].reason, 'permission');
        assert.equal(await svc.repairAll(e.api, e.player, report), 'blocked');
        assert.equal(e.queries.filter(q => q[0] === 'export_import_do_import').length, 0);
    }
    const e = stale(), svc = await loadService(e); e.category.limits.ItemArms = 2;
    assert.equal((await svc.scan(e.api)).fixable.length, 0);
});

test('one full native import preserves healthy curses, metadata, limits, colour and difficulty', async () => {
    const e = stale(), svc = await loadService(e);
    e.curses.ItemArms.color = ['Red']; e.curses.ItemArms.difficulty = 8;
    e.category.conditions.ItemArms.data.itemRemove = true;
    e.add(cursed(asset('Dress', clothGroup), { curseProperty: true, property: { Modern: '2' } }));
    const report = await svc.scan(e.api), before = copy(e.exportData()), category = json(e.category);
    const payload = svc.prepareImport(report);
    const expected = copy(before); expected.cursesCurrent.conditions.ItemArms.data.Property = { Modern: '5' }; expected.cursesCurrent.conditions.ItemArms.data.Craft = { Name: 'x' };
    assert.equal(json(payload), json(expected));
    let backup;
    assert.equal(await svc.repairAll(e.api, e.player, report, () => false, data => { backup = copy(data); }), 'fixed');
    assert.equal(json(backup), json(before));
    assert.equal(json(e.category), category);
    assert.equal(e.queries.filter(q => q[0] === 'export_import_do_import').length, 1);
    assert.equal(e.queries.find(q => q[0] === 'export_import_do_import')[1].category, 'cursesCurrent');
    assert.deepEqual(Object.keys(payload), ['__bcxExport', 'cursesCurrent']);
});

test('new, removed or changed curses during confirmation never get overwritten', async () => {
    for (const mutate of [e => e.category.conditions.ItemArms.timer++, e => e.add(cursed(asset('Dress', clothGroup))), e => { delete e.curses.ItemArms; delete e.category.conditions.ItemArms; }]) {
        const e = stale(), svc = await loadService(e), report = await svc.scan(e.api); mutate(e);
        assert.equal(await svc.repairAll(e.api, e.player, report), 'changed');
        assert.equal(e.queries.filter(q => q[0] === 'export_import_do_import').length, 0);
    }
});

test('cancel, failed backup, or concurrent edits during backup prevent import', async () => {
    const e = stale(), svc = await loadService(e), report = await svc.scan(e.api);
    assert.equal(await svc.repairAll(e.api, e.player, report, () => true), 'cancelled');
    await assert.rejects(svc.repairAll(e.api, e.player, report, () => false, () => { throw new Error('download failed'); }));
    assert.equal(await svc.repairAll(e.api, e.player, report, () => false, () => { e.category.conditions.ItemArms.timer++; }), 'changed');
    assert.equal(e.queries.filter(q => q[0] === 'export_import_do_import').length, 0);
});

test('remote import targets the SUB and does not require worn items', async () => {
    const e = stale({ worn: [] }), target = { MemberNumber: 2, AssetFamily: 'Female3DCG', Appearance: [] }, ids = [], query = e.api.sendQuery;
    e.api.sendQuery = (type, data, id) => { ids.push(id); return query(type, data, id); };
    const svc = await loadService(e);
    assert.equal(await svc.repairAll(e.api, target, await svc.scan(e.api, target)), 'fixed');
    assert.ok(ids.every(id => id === 2));
    assert.equal(target.Appearance.length, 0);
});

test('partial native import or unrelated metadata changes never report success', async () => {
    const e = stale(), svc = await loadService(e), query = e.api.sendQuery;
    e.api.sendQuery = async (type, ...args) => {
        const result = await query(type, ...args);
        if (type === 'export_import_do_import') { e.category.conditions.ItemArms.timer++; return 'Done!'; }
        return result;
    };
    assert.equal(await svc.repairAll(e.api, e.player, await svc.scan(e.api)), 'unresolved');
    const e2 = stale(), svc2 = await loadService(e2), query2 = e2.api.sendQuery;
    e2.api.sendQuery = async (type, ...args) => { const result = await query2(type, ...args); return type === 'export_import_do_import' ? 'Failed to load one item\nDone!' : result; };
    assert.equal(await svc2.repairAll(e2.api, e2.player, await svc2.scan(e2.api)), 'refused');
});

test('export failure remains a permissions result locally, while invalid assets fail the check', async () => {
    const e = stale(), svc = await loadService(e), query = e.api.sendQuery;
    e.api.sendQuery = (type, ...args) => type === 'export_import_do_export' ? Promise.reject(new Error('denied')) : query(type, ...args);
    assert.equal((await svc.scan(e.api)).stale[0].reason, 'permission');
    const other = stale(); other.globals.AssetGet = () => null;
    await assert.rejects((await loadService(other)).scan(other.api), /hf_unknown_asset/);
});

const settle = async () => { for (let i = 0; i < 12; i++) await new Promise(r => setImmediate(r)); };
async function installed(settings = {}) {
    const e = stale(), opened = [];
    const rt = runtime({ globals: e.globals, mocks: {
        'src/core/feature-settings.js': { getFeature: key => settings[key] },
        'src/features/hotfix/bcx-curse-dialog.js': { openCurseRepair: () => { opened.push(true); }, isCurseDialogOpen: () => false },
    } });
    rt.window.bcx = { getModApi: () => e.api };
    const mod = await rt.load('src/features/hotfix/bcx-curse.js');
    const actions = await rt.load('src/features/hotfix/actions.js');
    const { SETTING_CHANGED_EVENT } = await rt.load('src/core/constants.js');
    const change = (key, value) => { settings[key] = value; rt.window.dispatchEvent({ type: SETTING_CHANGED_EVENT, detail: { key, value } }); };
    mod.installBcxCurseHotfix();
    return { e, rt, mod, actions, opened, change };
}
test('all switches off: no hooks, but check and confirmed repair entry remain available', async () => {
    const t = await installed();
    assert.equal(t.rt.hooks.size, 0);
    t.actions.runBcxCurseCheck(); t.actions.runBcxCurseFix();
    assert.equal(t.opened.length, 2);
    const report = await t.mod.bcxCurseHotfixApi.check();
    assert.equal(report.fixable.length, 1);
    assert.equal(t.e.queries.filter(q => q[0] === 'curseItem').length, 0);
});
test('temporary hotfix installs and removes hooks without permanent writes or Auto behaviour', async () => {
    const t = await installed({ bcxCurseHotfixAuto: true });
    assert.equal(t.rt.hooks.size, 0);
    t.change('bcxCurseHotfix', true);
    assert.ok(t.rt.hooks.has('ServerAppearanceLoadFromBundle'));
    assert.ok(t.rt.hooks.has('ChatRoomSyncItem'));
    assert.equal(t.e.queries.length, 0);
    t.change('bcxCurseHotfix', false);
    assert.equal(t.rt.hooks.size, 0);
    t.actions.runBcxCurseCheck();
    assert.equal(t.opened.length, 1);
});




test('known native metadata normalisation is rejected before import', async () => {
    const e = stale(), svc = await loadService(e);
    e.category.conditions.ItemArms.active = false; e.category.conditions.ItemArms.timerRemove = true;
    await assert.rejects(svc.repairAll(e.api, e.player, await svc.scan(e.api)), /hf_import_unsafe/);
    assert.equal(e.queries.filter(q => q[0] === 'export_import_do_import').length, 0);
    assert.throws(() => svc.parseExport('null'), /hf_bad_export/);
    assert.throws(() => svc.parseExport('not JSON'), /hf_bad_export/);
});
