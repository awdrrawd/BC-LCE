import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { runtime, Element } from './helpers/runtime.mjs';

const LANGS = ['CN', 'DE', 'EN', 'FR', 'RU', 'TW', 'UA'];

async function setup(enabled = true) {
    const flags = { enabled };
    const rt = runtime({
        globals: { document: undefined },
        mocks: {
            'src/core/feature-settings.js': { getFeature: key => key === 'profileLegacyUI' && flags.enabled },
            'src/core/util.js': { injectStyle() {}, removeStyle() {} },
        },
    });
    const mod = await rt.load('src/features/social/info-sheet-layout.js');
    return { rt, mod, flags };
}

function sheet({ perms = true, tabs = ['lovers', 'skills', 'reputation'] } = {}) {
    const el = (cls, tag = 'div') => { const e = new Element(tag); e.classList.add(...cls.split(' ')); return e; };
    const body = el('information-sheet-body');
    const identity = el('information-sheet-identity-slot');
    const slot = el('information-sheet-relations-slot');
    const owner = el('information-sheet-column information-sheet-area-owner', 'section');
    slot.append(owner);
    body.append(identity, slot);
    const areas = {};
    for (const k of tabs) {
        const s = el(`information-sheet-column information-sheet-area-${k}`, 'section');
        const h = new Element('h3'); h.textContent = `T-${k}`;
        s.append(h); body.append(s); areas[k] = s;
    }
    if (perms) body.append(el('information-sheet-permissions'));
    const doc = { querySelector: () => body, createElement: tag => new Element(tag) };
    return { body, doc, identity, owner, slot, areas };
}

test('setting defaults to off in the shared ui category and is translated in every language', async () => {
    const schema = fs.readFileSync('src/core/settings-schema.js', 'utf8');
    const entry = schema.match(/profileLegacyUI: \{[^}]*\}/)?.[0] ?? '';
    assert.match(entry, /type: 'checkbox', value: false, category: 'ui'/);
    for (const lang of LANGS) {
        const dict = JSON.parse(fs.readFileSync(`Translation/${lang}.json`, 'utf8'));
        assert.ok(dict.s_profileLegacyUI, `${lang} label`);
        assert.ok(dict.sd_profileLegacyUI, `${lang} description`);
    }
});

test('relayout moves native nodes into two columns, uses native titles as tabs and pins permissions', async () => {
    const { mod } = await setup();
    const s = sheet();
    const r = mod.relayoutInfoSheet(s.doc);
    assert.equal(r.ok, true);
    const [left, right] = s.body.children.slice(-2);
    assert.ok(left.classList.contains('lce-is-left') && left.dataset.lcePerms);
    assert.equal(left.children[0], s.identity);
    assert.equal(left.children[1], s.owner);
    assert.ok(left.children[2].classList.contains('information-sheet-permissions'));
    const bar = right.children[0];
    assert.deepEqual(bar.children.map(b => b.textContent), ['T-lovers', 'T-skills', 'T-reputation']);
    assert.equal(s.areas.lovers.classList.contains('lce-is-off'), false);
    assert.equal(s.areas.skills.classList.contains('lce-is-off'), true);
    assert.ok(s.slot.classList.contains('lce-is-off'));
    [...bar.children[1].listeners.get('click')][0]();
    assert.equal(s.areas.skills.classList.contains('lce-is-off'), false);
    assert.equal(s.areas.lovers.classList.contains('lce-is-off'), true);
});

test('relayout is idempotent and falls back to the native layout when required nodes are missing', async () => {
    const { mod } = await setup();
    const s = sheet({ perms: false });
    assert.equal(mod.relayoutInfoSheet(s.doc).ok, true);
    const count = s.body.children.length;
    assert.equal(mod.relayoutInfoSheet(s.doc).reason, 'already applied');
    assert.equal(s.body.children.length, count);
    const bad = sheet();
    bad.identity.remove();
    const before = bad.body.children.length;
    const r = mod.relayoutInfoSheet(bad.doc);
    assert.equal(r.ok, false);
    assert.equal(bad.body.children.length, before);
    assert.equal(bad.body.dataset.lceLegacy, undefined);
});

test('hook runs after the native load and is inert while the setting is off', async () => {
    const { rt, mod, flags } = await setup(false);
    mod.installInfoSheetLayout();
    const hook = rt.hooks.get('InformationSheetLoad');
    assert.ok(hook, 'InformationSheetLoad hooked');
    let nativeRan = 0;
    await hook([], async () => { nativeRan++; });
    assert.equal(nativeRan, 1);
    flags.enabled = true;
    const result = await hook([], async () => 'native');
    assert.equal(result, 'native');
    assert.deepEqual(rt.warnings.filter(w => String(w).includes('failed')), []);
    mod.uninstallInfoSheetLayout();
});

test('tabs are borderless buttons with a label and aria-checked for the selected state', async () => {
    const { mod } = await setup();
    const s = sheet();
    mod.relayoutInfoSheet(s.doc);
    const bar = s.body.children.at(-1).children[0];
    for (const b of bar.children) {
        assert.ok(b.classList.contains('lce-is-tab') && !b.classList.contains('button-styling'));
        assert.ok(b.children[0].classList.contains('button-label'));
    }
    assert.deepEqual(bar.children.map(b => b.attributes['aria-checked']), ['true', 'false', 'false']);
});

test('the last clicked tab survives visits to sheets that lack that tab', async () => {
    const { mod } = await setup();
    const click = (s, i) => [...s.body.children.at(-1).children[0].children[i].listeners.get('click')][0]();
    const own = sheet();
    mod.relayoutInfoSheet(own.doc);
    click(own, 2);                                   // reputation
    const other = sheet({ perms: false, tabs: ['lovers'] });   // no reputation tab here
    mod.relayoutInfoSheet(other.doc);
    assert.equal(other.areas.lovers.classList.contains('lce-is-off'), false);
    const again = sheet();
    mod.relayoutInfoSheet(again.doc);
    assert.equal(again.areas.reputation.classList.contains('lce-is-off'), false);
    assert.equal(again.areas.lovers.classList.contains('lce-is-off'), true);
});
