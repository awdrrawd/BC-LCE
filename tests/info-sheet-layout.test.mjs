import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { runtime, Element } from './helpers/runtime.mjs';

const LANGS = ['CN', 'DE', 'EN', 'FR', 'RU', 'TW', 'UA'];

// room：聊天室內的成員編號（資料頁「插件」分頁只在對方與你同房時顯示，所以多數測試要先放人進房）
async function setup(enabled = true, { room = [7], self = 1, extra = {} } = {}) {
    const flags = { enabled };
    const rt = runtime({
        globals: {
            document: undefined,
            Player: { MemberNumber: self },
            ServerPlayerIsInChatRoom: () => true,
            ChatRoomCharacter: room.map(MemberNumber => ({ MemberNumber })),
            ...extra,
        },
        mocks: {
            'src/core/feature-settings.js': { getFeature: key => key === 'profileLegacyUI' && flags.enabled },
            'src/core/util.js': { injectStyle() {}, removeStyle() {} },
        },
    });
    const mod = await rt.load('src/features/social/info-sheet-layout.js');
    return { rt, mod, flags, room: rt.context.ChatRoomCharacter };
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
        assert.ok(b.children.some(c => c.classList.contains('button-label')));
    }
    assert.deepEqual(bar.children.map(b => b.attributes['aria-checked']), ['true', 'false', 'false']);
});

test('every visit starts on the first tab, whatever tab was selected last time', async () => {
    const { mod } = await setup();
    const click = (s, i) => [...s.body.children.at(-1).children[0].children[i].listeners.get('click')][0]();
    const first = sheet();
    mod.relayoutInfoSheet(first.doc);
    click(first, 2);                                  // reputation
    assert.equal(first.areas.reputation.classList.contains('lce-is-off'), false);
    const again = sheet();
    mod.relayoutInfoSheet(again.doc);
    assert.equal(again.areas.lovers.classList.contains('lce-is-off'), false);
    assert.equal(again.areas.reputation.classList.contains('lce-is-off'), true);
    assert.equal(again.body.children.at(-1).children[0].children[0].attributes['aria-checked'], 'true');
});

test('tabs are icon + name: icons sized in em, full name kept in the DOM for the expand-on-select/hover CSS', async () => {
    const { mod } = await setup();
    const s = sheet();
    mod.relayoutInfoSheet(s.doc);
    const bar = s.body.children.at(-1).children[0];
    const icons = bar.children.map(b => b.children.find(c => c.tagName === 'IMG'));
    assert.deepEqual(icons.map(i => i.src), ['Icons/Lover.png', 'Icons/Admin.png', 'Icons/WhiteList.png']);
    assert.deepEqual(bar.children.map(b => b.children.find(c => c.classList.contains('button-label')).textContent),
        ['T-lovers', 'T-skills', 'T-reputation']);
    assert.deepEqual(bar.children.map(b => b.attributes.title), ['T-lovers', 'T-skills', 'T-reputation']);
});

test('hot tab: follows real pointer moves, ignores stationary re-fires, sticks 2px past its edges, clears on leave', async () => {
    const { mod } = await setup();
    const s = sheet();
    mod.relayoutInfoSheet(s.doc);
    const bar = s.body.children.at(-1).children[0];
    const [a, b] = bar.children;
    // 假的版面：a 在 0~50、b 在 56~106；a 展開後會變寬到 0~120（模擬位移）
    let aRight = 50;
    a.getBoundingClientRect = () => ({ left: 0, right: aRight, top: 0, bottom: 40 });
    b.getBoundingClientRect = () => ({ left: 56, right: 106, top: 0, bottom: 40 });
    const fire = (type, target, x = 0, y = 0) => { for (const fn of [...(bar.listeners.get(type) ?? [])]) fn({ type, target: { closest: () => target }, clientX: x, clientY: y }); };
    const hot = () => bar.children.filter(c => c.classList.contains('lce-is-hot')).map(c => c.dataset.tab);
    fire('pointermove', a, 20, 10);
    assert.deepEqual(hot(), ['lovers']);
    // 在 a 的右緣外 1px（黏滯範圍內）移到 b：不換手
    fire('pointermove', b, 51, 10);
    assert.deepEqual(hot(), ['lovers']);
    // 超出 2px 才換手
    fire('pointermove', b, 53, 10);
    assert.deepEqual(hot(), ['skills']);
    // 位移後同座標重發：忽略，不會又換回去
    fire('pointermove', a, 53, 10);
    assert.deepEqual(hot(), ['skills']);
    // 縫隙（沒有 tab）：維持現狀
    fire('pointermove', null, 54, 10);
    assert.deepEqual(hot(), ['skills']);
    fire('pointerleave', null);
    assert.deepEqual(hot(), []);
});

test('plugin panel refresh is a ↻ text-glyph button (inherits the count line size/colour) that expands on hover', async () => {
    const { mod } = await setup();
    const s = sheet();
    mod.relayoutInfoSheet(s.doc, { addons: true, character: { MemberNumber: 7 } });
    const right = s.body.children.at(-1);
    const panel = right.children.find(c => c.classList.contains('information-sheet-area-addons'));
    [...right.children[0].children[3].listeners.get('click')][0]();
    await new Promise(r => setImmediate(r));
    const btn = panel.querySelector('.lce-is-addons-refresh');
    assert.equal(btn.children.some(c => c.tagName === 'IMG'), false);
    assert.equal(btn.children[0].textContent, '↻');
    assert.equal(btn.children.find(c => c.classList.contains('button-label')).textContent, 'is_addons_refresh');
});

test('a tab whose icon fails to load falls back to showing its name', async () => {
    const { mod } = await setup();
    const s = sheet();
    mod.relayoutInfoSheet(s.doc);
    const first = s.body.children.at(-1).children[0].children[0];
    const img = first.children.find(c => c.tagName === 'IMG');
    assert.equal(first.dataset.noIcon, undefined);
    [...img.listeners.get('error')][0]();
    assert.equal(first.dataset.noIcon, '1');
    assert.equal(first.children.some(c => c.tagName === 'IMG'), false);
});

test('a tab without a configured icon (traits) always shows its name', async () => {
    const { mod } = await setup();
    const s = sheet({ tabs: ['lovers', 'traits'] });
    mod.relayoutInfoSheet(s.doc);
    const bar = s.body.children.at(-1).children[0];
    assert.equal(bar.children[0].dataset.noIcon, undefined);
    assert.equal(bar.children[1].dataset.noIcon, '1');
});

test('plugin tab is absent by default and appended last when profileAddonQuery is on', async () => {
    const { mod } = await setup();
    const off = sheet();
    mod.relayoutInfoSheet(off.doc, { character: { MemberNumber: 7 } });
    assert.equal(off.body.children.at(-1).children[0].children.length, 3);

    const on = sheet();
    mod.relayoutInfoSheet(on.doc, { addons: true, character: { MemberNumber: 7 } });
    const right = on.body.children.at(-1);
    const bar = right.children[0];
    assert.deepEqual(bar.children.map(b => b.dataset.tab), ['lovers', 'skills', 'reputation', 'addons']);
    const img = bar.children[3].children.find(c => c.tagName === 'IMG');
    assert.equal(img.src, 'Icons/Extensions.png');
    const panel = right.children.find(c => c.classList.contains('information-sheet-area-addons'));
    assert.ok(panel && panel.classList.contains('information-sheet-column') && panel.classList.contains('lce-is-off'));
    // 沒有角色資料時不加分頁，也不影響其他分頁
    const none = sheet();
    mod.relayoutInfoSheet(none.doc, { addons: true, character: null });
    assert.equal(none.body.children.at(-1).children[0].children.length, 3);
});

test('plugin tab is hidden when the other player is not in the same room, but always shown for yourself', async () => {
    const { mod } = await setup(true, { room: [9], self: 1 });
    const away = sheet();
    mod.relayoutInfoSheet(away.doc, { addons: true, character: { MemberNumber: 7 } });
    assert.deepEqual(away.body.children.at(-1).children[0].children.map(b => b.dataset.tab), ['lovers', 'skills', 'reputation']);
    const here = sheet();
    mod.relayoutInfoSheet(here.doc, { addons: true, character: { MemberNumber: 9 } });
    assert.equal(here.body.children.at(-1).children[0].children.at(-1).dataset.tab, 'addons');
    const self = sheet();
    mod.relayoutInfoSheet(self.doc, { addons: true, character: { MemberNumber: 1 } });
    assert.equal(self.body.children.at(-1).children[0].children.at(-1).dataset.tab, 'addons');
});

test('selecting the plugin tab starts the query once; a player who left the room is reported', async () => {
    const { mod, room } = await setup();
    const s = sheet();
    mod.relayoutInfoSheet(s.doc, { addons: true, character: { MemberNumber: 7 } });
    const right = s.body.children.at(-1);
    const bar = right.children[0];
    const panel = right.children.find(c => c.classList.contains('information-sheet-area-addons'));
    const click = () => [...bar.children[3].listeners.get('click')][0]();
    room.length = 0;                            // 分頁顯示後對方才離開
    click();
    assert.equal(panel.classList.contains('lce-is-off'), false);
    await new Promise(r => setImmediate(r));
    assert.match(panel.textContent, /is_addons_not_in_room/);
    const body = panel.children.find(c => c.classList.contains('lce-is-addons-body'));
    const firstRender = body.children[0];
    click();                                    // 再切回來不重查
    await new Promise(r => setImmediate(r));
    assert.equal(body.children[0], firstRender);
});

