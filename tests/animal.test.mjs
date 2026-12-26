import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { runtime } from './helpers/runtime.mjs';
import { fakeClock } from './helpers/clock.mjs';

function makeItem(name, extra = {}) {
    return { Asset: { Name: name, Group: { Name: 'HairAccessory2' } }, Color: 'Default', ...extra };
}

async function animalRuntime({ player: playerOverride, sent, updates, globals: extraGlobals } = {}) {
    const timers = [];
    let now = 0;
    const refreshes = [];
    const remote = { MemberNumber: 7, Appearance: [makeItem('Orig', { Property: { Keep: 1 } })] };
    const player = playerOverride ?? { MemberNumber: 1, Appearance: [] };
    const rt = runtime({ append: { 'src/features/animal/index.js': 'export { triggerAnimation };' }, globals: {
        Player: player, CurrentScreen: 'ChatRoom', ServerSend: (...a) => sent?.push(a), ChatRoomData: {}, ChatRoomCharacterItemUpdate: (c, g) => updates?.push([c.MemberNumber, g]), ChatRoomCharacter: [player, remote],
        // Advance fixture time with scheduled work instead of busy-looping on real Date.now().
        Date: class extends Date { static now() { return now; } },
        setTimeout: (fn, delay = 0) => {
            const at = now + Math.max(0, delay);
            const scheduled = () => { now = Math.max(now, at); fn(); };
            timers.push(scheduled); return scheduled;
        },
        clearTimeout: fn => { const i = timers.indexOf(fn); if (i >= 0) timers.splice(i, 1); },
        AssetGet: (_g, _slot, name) => (['A', 'B', 'Orig'].includes(name) ? { Name: name } : null),
        CharacterRefresh: c => refreshes.push(c.MemberNumber),
        InventoryWear: (char, name, slot, color) => {
            const item = makeItem(name, { Color: color });
            char.Appearance = char.Appearance.filter(i => i.Asset.Group.Name !== slot).concat(item);
            return item;
        },
        ...extraGlobals,
    } });
    const settings = await rt.load('src/core/feature-settings.js');
    settings.setFeature('animalEars', true);
    rt.settings = settings;
    const mod = await rt.load('src/features/animal/index.js');
    const run = () => { while (timers.length) timers.shift()(); };
    return { rt, mod, remote, player, timers, refreshes, run };
}

const packet = (state1, state2, extra = {}) => ({
    Type: 'Hidden', Sender: 7, Content: 'LCEAnimalAnim_Ears',
    Dictionary: [{ type: 'Ears', state1, state2, delay: 200, cycles: 2, ...extra }],
});

test('remote animation keeps ordinary object properties and appearance extension fields', async () => {
    const { mod, remote, timers, run } = await animalRuntime();
    mod.onAnimalMessage(packet(
        { Name: 'A', Color: ['#fff'], Property: { Type: 'x', Nested: { a: [1, 2] } }, Rotate: 15, Layer: { Top: 1 }, Bogus: 1 },
        { Name: 'B', Property: { Type: 'y' }, Craft: { Name: 'n' }, Difficulty: 2 }));
    // 第一個畫面是 state2（B）、第二個才是 state1（A）
    assert.equal(remote.Appearance[0].Asset.Name, 'B');
    assert.deepEqual(remote.Appearance[0].Craft, { Name: 'n' });
    assert.equal(remote.Appearance[0].Difficulty, 2);
    timers.shift()();
    const item = remote.Appearance[0];
    assert.equal(item.Asset.Name, 'A');
    assert.deepEqual(item.Property.Nested, { a: [1, 2] });
    assert.equal(item.Rotate, 15);
    assert.deepEqual(item.Layer, { Top: 1 });
    assert.equal('Bogus' in item, false, 'keys outside the whitelist are dropped');
    run();   // finish remaining cycles
    assert.equal(remote.Appearance[0].Asset.Name, 'A', 'playback ends on A (resting pose), not on the previous item');
    assert.equal(remote.Appearance[0].Rotate, 15);
    assert.equal('Keep' in remote.Appearance[0].Property, false, 'leftover properties of the previous item are cleaned');
});

test('own dangerous keys are rejected recursively without rejecting normal objects', async () => {
    const { rt } = await animalRuntime();
    const { sanitizeAnimalState } = await rt.load('src/features/animal/actions.js');
    const evil = JSON.parse('{"Name":"A","Property":{"x":{"__proto__":{"polluted":1}}}}');
    assert.equal('Property' in sanitizeAnimalState(evil), false);
    const evilTop = JSON.parse('{"Name":"A","Property":{"constructor":{"a":1}}}');
    assert.equal('Property' in sanitizeAnimalState(evilTop), false);
    assert.equal(JSON.stringify(sanitizeAnimalState({ Name: 'A', Property: { ok: { deep: true } } }).Property), '{"ok":{"deep":true}}');
    assert.equal('Property' in sanitizeAnimalState({ Name: 'A', Property: () => 1 }), false);
    assert.equal('Property' in sanitizeAnimalState({ Name: 'A', Property: { big: 'x'.repeat(1001) } }), false);
    assert.equal(({}).polluted, undefined);
});

test('cycles are capped at 20 in settings, sender clamp and receiver', async () => {
    const { rt, mod, remote, timers, refreshes, run } = await animalRuntime();
    const schema = await rt.load('src/core/settings-schema.js');
    const actions = await rt.load('src/features/animal/actions.js');
    for (const t of ['Ears', 'Tails', 'Wings']) assert.equal(schema.DEFAULT_FEATURE_SETTINGS[`animal${t}Cycles`].max, 20);
    assert.equal(actions.clampAnimalCycles(40), 20);
    assert.equal(actions.clampAnimalCycles(21 + 1), 20);
    assert.equal(actions.clampAnimalDelay(5), 100);
    mod.onAnimalMessage(packet({ Name: 'A' }, { Name: 'B' }, { cycles: 40 }));
    run();
    // 20 cycles = 40 frames, ending on A
    assert.equal(refreshes.filter(id => id === 7).length, 40);
    assert.equal(remote.Appearance[0].Asset.Name, 'A');
    assert.equal(timers.length, 0);
});

test('a user swap is never overwritten by restoring the old snapshot', async () => {
    const { mod, remote, timers, run } = await animalRuntime();
    mod.onAnimalMessage(packet({ Name: 'A' }, { Name: 'B' }, { cycles: 5 }));
    timers.shift()();
    remote.Appearance = [makeItem('UserPick')];       // user swapped the item
    globalThis.CurrentScreen = 'x';
    run();
    assert.equal(remote.Appearance[0].Asset.Name, 'UserPick');
});

test('leaving the screen freezes on A when the animation still owns the slot', async () => {
    const { rt, mod, remote, timers, run } = await animalRuntime();
    mod.onAnimalMessage(packet({ Name: 'A' }, { Name: 'B' }, { cycles: 5 }));
    rt.context.CurrentScreen = 'Online';
    run();
    assert.equal(remote.Appearance[0].Asset.Name, 'A');
});

test('uncloneable third-party fields do not break saving a pose', async () => {
    const { rt, player } = await animalRuntime();
    const { saveAnimalPose } = await rt.load('src/features/animal/actions.js');
    player.Appearance = [makeItem('A', { Property: { a: 1 }, Rotate: 3 })];
    player.Appearance[0].Layer = { fn() {} };         // structuredClone throws on functions
    const draft = {};
    assert.equal(saveAnimalPose('Ears', 1, draft), true);
    assert.equal(draft.animalEarsState1.Rotate, 3);
    assert.equal('Layer' in draft.animalEarsState1, false);
});

test('animal page: three part tabs, shared layout for each trigger mode', async () => {
    const rt = runtime({ mocks: {
        'src/settings/pickers.js': { langFlag() {}, openLanguageDropdown() {}, openFontPicker() {}, promptInput() {}, openColorPicker() {} },
        'src/settings/storage-manager.js': { openStorageManager() {}, closeStorageManager() {}, closeStorageManagerLayer: () => false, isStorageManagerOpen: () => false, positionStorageManager() {} },
        'src/settings/trusted-domain-manager.js': { openTrustedDomainManager() {}, closeTrustedDomainManager() {}, isTrustedDomainManagerOpen: () => false, positionTrustedDomainManager() {} },
    }, append: { 'src/settings/settings-page.js': `
        export function testAnimal(section, mode = '') { animalMode = mode; currentCategory = 'animal'; currentSection = section; return { sections: computeSections('animal').length, rows: settingLayouts(), labels: SECTION_LABELS.animal }; }
    ` } });
    const view = await rt.load('src/settings/settings-page.js');
    for (const [i, type] of ['Ears', 'Tails', 'Wings'].entries()) {
        const { sections, rows, labels } = view.testAnimal(i);
        assert.equal(sections, 3);
        assert.equal(rows.length, 7);   // 啟用、間隔、次數、延遲、三個按鈕
        assert.ok(rows.every(r => r.entry[0].startsWith(`animal${type}`)));
        assert.equal(new Set(rows.slice(0, 4).map(r => r.x)).size, 1);
        assert.equal(new Set(rows.slice(4).map(r => r.y)).size, 1, 'save / save / clear share a row');
        assert.equal(labels.length, 3);
        const btn = view.testAnimal(i, 'Btn').rows;
        const position = btn.find(r => r.entry[0] === 'animalBtnPosition');
        assert.ok(position.y > btn.find(r => r.entry[0] === `animal${type}BtnDelay`).y, 'position sits under the delay');
        assert.ok(position.y < btn.find(r => r.entry[0] === `animal${type}BtnSave2`).y, 'position sits above the pose row');
        assert.ok(rows.every(r => r.entry[1].disabled({ [`animal${type}`]: false })));
        assert.ok(rows.every(r => !r.entry[1].disabled({ [`animal${type}`]: true })));
    }
});

test('playback ignores whatever is currently equipped', async () => {
    const { mod, remote, timers, run } = await animalRuntime();
    remote.Appearance = [makeItem('Other')];
    mod.onAnimalMessage(packet({ Name: 'A' }, { Name: 'B' }, { cycles: 2 }));
    assert.equal(remote.Appearance[0].Asset.Name, 'B');
    run();
    assert.equal(remote.Appearance[0].Asset.Name, 'A');
    assert.equal(timers.length, 0);
});

test('automatic triggers do not put back an item the user took off', async () => {
    const sent = [];
    const player = { MemberNumber: 1, Appearance: [] };
    const { rt, mod } = await animalRuntime({ player, sent });
    rt.settings.updateSettings({ animalEarsState1: { Name: 'A' }, animalEarsState2: { Name: 'B' } });
    mod.triggerAnimation('Ears', { auto: true });
    assert.equal(sent.length, 0);
    assert.equal(player.Appearance.length, 0);
});


test('own animation sends one item update per frame and no Hidden trigger packet, so non-LCE players see it too', async () => {
    const sent = [], updates = [];
    const player = { MemberNumber: 1, Appearance: [makeItem('Other')] };
    const { rt, mod, run, refreshes } = await animalRuntime({ player, sent, updates });
    rt.settings.updateSettings({ animalEarsState1: { Name: 'A' }, animalEarsState2: { Name: 'B' } });
    mod.triggerAnimation('Ears');
    assert.equal(sent.length, 0, 'no Hidden trigger packet any more');
    assert.equal(updates.length, 1, 'first frame is sent immediately');
    run();
    assert.equal(player.Appearance[0].Asset.Name, 'A', 'ends on the resting pose');
    assert.equal(updates.length, refreshes.length, 'exactly one update per frame, no extra duplicate at the end');
    assert.ok(updates.every(u => u[0] === 1 && u[1] === 'HairAccessory2'));

    // starting already on A: frames are still sent (viewers need to see the motion)
    updates.length = 0; refreshes.length = 0;
    mod.triggerAnimation('Ears');
    run();
    assert.equal(player.Appearance[0].Asset.Name, 'A');
    assert.equal(updates.length, refreshes.length);
    assert.ok(updates.length >= 2);
});

test('receiving an animation does not depend on the local setting (the setting only controls whether I animate)', async () => {
    const { rt, mod, remote, run } = await animalRuntime();
    rt.settings.setFeature('animalEars', false);
    mod.onAnimalMessage(packet({ Name: 'A' }, { Name: 'B' }, { cycles: 1 }));
    assert.equal(remote.Appearance[0].Asset.Name, 'B', 'plays even though my own ear animation is off');
    run();
    assert.equal(remote.Appearance[0].Asset.Name, 'A');
});

test('remote characters never send updates', async () => {
    const updates = [];
    const { mod, remote, run } = await animalRuntime({ updates });
    remote.Appearance = [makeItem('Other')];
    mod.onAnimalMessage(packet({ Name: 'A' }, { Name: 'B' }, { cycles: 1 }));
    run();
    assert.equal(updates.length, 0);
});

test('manual trigger (*wag* etc.) plays without equipment; random trigger needs equipment', async () => {
    const sent = [], updates = [];
    const player = { MemberNumber: 1, Appearance: [] };
    const { rt, mod, run } = await animalRuntime({ player, sent, updates });
    rt.settings.updateSettings({ animalEarsState1: { Name: 'A' }, animalEarsState2: { Name: 'B' } });
    mod.triggerAnimation('Ears', { auto: true });
    assert.equal(sent.length, 0);
    assert.equal(player.Appearance.length, 0);
    mod.triggerAnimation('Ears');
    assert.equal(sent.length, 0);
    assert.equal(player.Appearance[0].Asset.Name, 'B');
    run();
    assert.equal(player.Appearance[0].Asset.Name, 'A');
    assert.ok(updates.length >= 2, 'every frame is sent');
});

// ───────────────────────── 設定頁右側擺動預覽 ─────────────────────────

async function previewRuntime({ states = {}, settings = {} } = {}) {
    let time = 0;
    const calls = { refresh: 0, draws: [] };
    const player = { Name: 'Me', AssetFamily: 'Female3DCG', ActivePose: ['Kneel'], Appearance: [makeItem('Other', { Property: { x: 1 } })] };
    const preview = {};
    const rt = runtime({ globals: {
        Player: player,
        CharacterLoadSimple: () => preview,
        CharacterRefresh: (c) => { assert.equal(c, preview); calls.refresh++; },
        DrawCharacter: (...a) => calls.draws.push(a),
        InventoryWear(c, name, slot, color) { const item = makeItem(name); c.Appearance = c.Appearance.filter(i => i.Asset.Group.Name !== slot); c.Appearance.push(item); item.Asset.Group.Name = slot; item.Color = color; return item; },
    } });
    const feature = await rt.load('src/core/feature-settings.js');
    feature.initGlobalFeatures();
    rt.settings = feature;
    feature.updateSettings({ animalEarsState1: { Name: 'A' }, animalEarsState2: { Name: 'B' }, animalEarsCycles: 2, animalEarsDelay: 100, ...states, ...settings });
    const { createAnimalPreview } = await rt.load('src/features/animal/preview.js');
    const ctl = createAnimalPreview(() => time);
    return { rt, ctl, player, preview, calls, tick: ms => { time = ms; ctl.update(); } };
}

test('preview plays B, A, B, A on its own copy, ends on A, and never touches the player', async () => {
    const { ctl, player, preview, calls, tick } = await previewRuntime();
    const original = player.Appearance[0];
    assert.equal(ctl.rebuild(), true);
    assert.deepEqual(preview.ActivePose, ['Kneel']);
    assert.notEqual(preview.Appearance[0], original, 'appearance is copied');
    assert.equal(ctl.play('Ears'), true);
    const ears = () => preview.Appearance.find(i => i.Asset.Group.Name === 'HairAccessory2')?.Asset.Name;
    assert.equal(ears(), 'B');                // 第一格就動
    tick(99);  assert.equal(ears(), 'B');
    tick(100); assert.equal(ears(), 'A');
    tick(200); assert.equal(ears(), 'B');
    tick(300); assert.equal(ears(), 'A');
    assert.equal(ctl.isPlaying(), true);
    tick(400); assert.equal(ears(), 'A');     // 2 個循環 = 4 格，之後停在 A
    assert.equal(ctl.isPlaying(), false);
    const refreshes = calls.refresh;
    tick(900); assert.equal(calls.refresh, refreshes, 'idle after finish: no more rebuilds');
    assert.equal(player.Appearance.length, 1);
    assert.equal(player.Appearance[0], original);
    assert.equal(original.Asset.Name, 'Other');
});

test('preview needs both poses; clear stops drawing; draw forwards to DrawCharacter without height scaling', async () => {
    const { ctl, calls } = await previewRuntime({ states: { animalEarsState2: null } });
    ctl.rebuild();
    assert.equal(ctl.hasAnimation('Ears'), false);
    assert.equal(ctl.play('Ears'), false);
    ctl.draw(1490, 180, 0.6);
    assert.equal(calls.draws.length, 1);
    assert.equal(JSON.stringify(calls.draws[0].slice(1)), JSON.stringify([1490, 180, 0.6, { respectHeightRatio: false, drawName: false }]));
    ctl.clear();
    ctl.draw(1490, 180, 0.6);
    assert.equal(calls.draws.length, 1);
});

test('preview only plays the part of the current tab, and does not require it to be worn', async () => {
    const { ctl, player, preview, tick } = await previewRuntime({ states: { animalTailsState1: { Name: 'T1' }, animalTailsState2: { Name: 'T2' }, animalTailsCycles: 1, animalTailsDelay: 300 } });
    const name = slot => preview.Appearance.find(i => i.Asset.Group.Name === slot)?.Asset.Name;
    assert.equal(player.Appearance.some(i => i.Asset.Group.Name === 'TailStraps'), false, 'player wears no tail');
    ctl.rebuild();
    assert.equal(ctl.play('Ears'), true);
    assert.equal(name('HairAccessory2'), 'B');
    assert.equal(name('TailStraps'), undefined, 'ears tab never touches the tail');
    ctl.rebuild();
    assert.equal(ctl.play('Tails'), true);          // manual-trigger semantics: wearing not required
    assert.equal(name('TailStraps'), 'T2');
    assert.equal(name('HairAccessory2'), 'Other', 'tails tab leaves the ears as they were');
    tick(300); assert.equal(name('TailStraps'), 'T1');
    assert.equal(ctl.play('Wings'), false, 'unsaved part is not playable');
});

test('animal page: preview block sits at X1480 Y180 W320 and the settings panel narrows to make room', async () => {
    const layout = await runtime().load('src/settings/layout.js');
    assert.deepEqual([layout.ANIMAL_SIDE_X, layout.ANIMAL_SIDE_W, layout.ANIMAL_PANEL_W, layout.ANIMAL_CHAR_H, layout.ANIMAL_BTN_H], [1480, 320, 1260, 600, 50]);
    assert.equal(layout.PANEL_X + layout.ANIMAL_PANEL_W + layout.ANIMAL_SIDE_GAP, layout.ANIMAL_SIDE_X);
    assert.equal(layout.ANIMAL_CHAR_H + layout.ANIMAL_BTN_H, layout.PANEL_H);
});

test('animal / preview strings exist in all 7 languages and are translated (not English fallbacks)', async () => {
    const fs = await import('node:fs');
    const load = c => JSON.parse(fs.readFileSync(new URL(`../Translation/${c}.json`, import.meta.url), 'utf8'));
    const en = load('EN');
    const mine = k => /^(s_animal|sd_animal|animal_preview|settings_tab_animal|cat_animal|settings_reset_animal|s_msg_anim|s_btn_(clear_anim|save_pose)|s_staggerCharacterBuild|sd_staggerCharacterBuild)/.test(k);
    const keys = Object.keys(en).filter(mine);
    assert.ok(keys.length > 50);
    const sameWord = new Set(['DE:animal_preview_test']);   // 德文也叫 Test
    for (const code of ['TW', 'CN', 'DE', 'FR', 'RU', 'UA']) {
        const table = load(code);
        for (const k of keys) {
            assert.ok(typeof table[k] === 'string' && table[k], `${code} missing ${k}`);
            if (!sameWord.has(`${code}:${k}`)) assert.notEqual(table[k], en[k], `${code} ${k} is still English`);
        }
    }
    assert.equal(load('TW').animal_preview_none, '目前尚無保存外觀，無法測試');
});

test('animal parts keep their cycle defaults and re-saving a pose refreshes the preview', async () => {
    const actions = await runtime().load('src/features/animal/actions.js');
    assert.deepEqual([...actions.ANIMAL_TYPES], ['Ears', 'Tails', 'Wings']);
    assert.deepEqual(['Ears', 'Tails', 'Wings'].map(actions.fallbackCycles), [9, 9, 3]);
    const { ctl, preview, rt } = await previewRuntime();
    const ears = () => preview.Appearance.find(i => i.Asset.Group.Name === 'HairAccessory2')?.Asset.Name;
    ctl.rebuild(); ctl.play('Ears'); assert.equal(ears(), 'B');
    rt.settings.updateSettings({ animalEarsState2: { Name: 'B2' } });   // 重新儲存姿勢：快取必須失效
    ctl.rebuild(); ctl.play('Ears'); assert.equal(ears(), 'B2');
});

test('a repeated trigger while playing restarts from the beginning (latest one wins)', async () => {
    const { mod, remote, timers, refreshes, run } = await animalRuntime();
    mod.onAnimalMessage(packet({ Name: 'A' }, { Name: 'B' }, { cycles: 3 }));
    timers.shift()();                                   // frame 1: now on A
    assert.equal(remote.Appearance[0].Asset.Name, 'A');
    const before = refreshes.length;
    mod.onAnimalMessage(packet({ Name: 'A' }, { Name: 'B' }, { cycles: 2 }));
    assert.equal(remote.Appearance[0].Asset.Name, 'B', 'restarted on the first frame (B)');
    assert.equal(timers.length, 1, 'the old timer was cleared, only one is pending');
    run();
    assert.equal(refreshes.length - before, 4, 'the new run plays its own 2 cycles');
    assert.equal(remote.Appearance[0].Asset.Name, 'A');
});

test('the 20-renderer cap does not block a restart of an existing one', async () => {
    const { rt, mod, remote, timers } = await animalRuntime();
    mod.onAnimalMessage(packet({ Name: 'A' }, { Name: 'B' }, { cycles: 3 }));
    for (let n = 100; n < 125; n++) {
        rt.context.ChatRoomCharacter.push({ MemberNumber: n, Appearance: [] });
        mod.onAnimalMessage({ ...packet({ Name: 'A' }, { Name: 'B' }), Sender: n });
    }
    timers.shift()();
    mod.onAnimalMessage(packet({ Name: 'A' }, { Name: 'B' }, { cycles: 3 }));
    assert.equal(remote.Appearance[0].Asset.Name, 'B');
});

test('removing the item mid-play stops the animation without putting it back', async () => {
    const { mod, remote, timers, run } = await animalRuntime();
    mod.onAnimalMessage(packet({ Name: 'A' }, { Name: 'B' }, { cycles: 5 }));
    timers.shift()();
    remote.Appearance = [];
    run();
    assert.equal(remote.Appearance.length, 0);
    assert.equal(timers.length, 0);
});

test('final sync also notices a change that is only in appearance extension fields', async () => {
    const updates = [];
    const player = { MemberNumber: 1, Appearance: [makeItem('A', { Rotate: 0 })] };
    const { rt, mod, run } = await animalRuntime({ player, updates });
    rt.settings.updateSettings({ animalEarsState1: { Name: 'A', Rotate: 15 }, animalEarsState2: { Name: 'B' } });
    mod.triggerAnimation('Ears');
    run();
    assert.equal(player.Appearance[0].Rotate, 15);
    assert.ok(updates.length >= 2 && updates.every(u => u[0] === 1 && u[1] === 'HairAccessory2'), 'frames are synced, ending on A with Rotate 15');
});

test('item signature follows every whitelisted field', async () => {
    const { rt } = await animalRuntime();
    const { animalItemSignature, ANIMAL_STATE_KEYS } = await rt.load('src/features/animal/actions.js');
    const base = makeItem('A');
    for (const key of ANIMAL_STATE_KEYS) {
        assert.notEqual(animalItemSignature({ ...base, [key]: key === 'Difficulty' ? 2 : { x: 1 } }), animalItemSignature(base), key);
    }
});

// ───────────────────────── 七種語言的文字觸發詞 ─────────────────────────

test('every trigger word in all 7 languages maps to its own part, with no cross-part collisions', async () => {
    const rt = runtime();
    const { ANIMAL_TRIGGER_WORDS, ANIMAL_TRIGGER_LANGS, getAnimTypeFromMsg } = await rt.load('src/features/animal/triggers.js');
    for (const type of ['Ears', 'Tails', 'Wings']) {
        for (const lang of ANIMAL_TRIGGER_LANGS) {
            const words = ANIMAL_TRIGGER_WORDS[type][lang];
            assert.ok(words?.length >= 3, `${type}/${lang} has trigger words`);
            for (const w of words) assert.equal(getAnimTypeFromMsg(`*${w}*`), type, `${lang}: *${w}*`);
        }
    }
});

test('trigger matching ignores case, accents, extra spaces and accepts full-width asterisks', async () => {
    const rt = runtime();
    const { getAnimTypeFromMsg } = await rt.load('src/features/animal/triggers.js');
    assert.equal(getAnimTypeFromMsg('*WIGGLE*'), 'Ears');
    assert.equal(getAnimTypeFromMsg('*  wags   tail  *'), 'Tails');
    assert.equal(getAnimTypeFromMsg('*bat des AILES*'), 'Wings');
    assert.equal(getAnimTypeFromMsg('*frétille de la queue*'), 'Tails');
    assert.equal(getAnimTypeFromMsg('*fretille de la queue*'), 'Tails', 'accents optional');
    assert.equal(getAnimTypeFromMsg('*flattert mit den flugeln*'), 'Wings', 'umlaut optional');
    assert.equal(getAnimTypeFromMsg('*шевелит ушами*'), 'Ears');
    assert.equal(getAnimTypeFromMsg('＊搖尾巴＊'), 'Tails', 'full-width asterisks from CJK input');
    assert.equal(getAnimTypeFromMsg(' *摇耳朵* '), 'Ears', 'surrounding spaces');
});

test('closing asterisk is optional, as BC treats any message starting with * as an emote', async () => {
    const rt = runtime();
    const { getAnimTypeFromMsg } = await rt.load('src/features/animal/triggers.js');
    assert.equal(getAnimTypeFromMsg('*wiggle'), 'Ears');
    assert.equal(getAnimTypeFromMsg('*wiggle*'), 'Ears');
    assert.equal(getAnimTypeFromMsg('*  Wags   Tail  '), 'Tails');
    assert.equal(getAnimTypeFromMsg('＊搖尾巴'), 'Tails', 'full-width, no closing star');
    assert.equal(getAnimTypeFromMsg('*шевелит ушами'), 'Ears');
    assert.equal(getAnimTypeFromMsg('wiggle*'), null, 'the opening asterisk is still required');
    assert.equal(getAnimTypeFromMsg('wiggle'), null);
});

test('trigger text must be the whole message and exactly a keyword', async () => {
    const rt = runtime();
    const { getAnimTypeFromMsg } = await rt.load('src/features/animal/triggers.js');
    for (const bad of ['*please wag*', "*doesn't wag*", '*he wags his tail*', 'wag', 'wags', '搖尾巴', '*搖尾巴*啊', '我 *搖尾巴*', '*慢慢搖尾巴*', '*remue la queue de son chat*', '**', '*', '', '*wag*wag*', '*wag**', '*慢慢搖尾巴']) {
        assert.equal(getAnimTypeFromMsg(bad), null, bad);
    }
    assert.equal(getAnimTypeFromMsg(null), null);
    assert.equal(getAnimTypeFromMsg(42), null);
});

test('trigger matching tolerates trailing mood marks but not extra words', async () => {
    const rt = runtime();
    const { getAnimTypeFromMsg } = await rt.load('src/features/animal/triggers.js');
    for (const [msg, type] of [['*搖尾巴~*', 'Tails'], ['*搖尾巴～', 'Tails'], ['*wag!', 'Tails'], ['*wag tail.*', 'Tails'],
        ['*拍翅膀！！*', 'Wings'], ['*wiggle...*', 'Ears'], ['*摇耳朵。', 'Ears']]) {
        assert.equal(getAnimTypeFromMsg(msg), type, msg);
    }
    for (const bad of ['*~*', '*!*', '*wag!*wag*', '*wag ok!*']) assert.equal(getAnimTypeFromMsg(bad), null, bad);
});

test('Chinese and English phrasing covers the verb x part grid, so the natural variants all hit', async () => {
    const rt = runtime();
    const { getAnimTypeFromMsg } = await rt.load('src/features/animal/triggers.js');
    const cases = {
        Ears: ['搖耳朵', '晃耳朵', '抖耳朵', '動耳朵', '甩耳朵', '搖搖耳朵', '擺動耳朵', '抖動耳朵', '摇耳朵', '甩耳朵', 'wiggling', 'twitch ear', 'flicks ears'],
        Tails: ['搖尾巴', '動尾巴', '晃尾巴', '擺擺尾巴', '搖動尾巴', '摇尾巴', '动尾巴', 'wagging tail', 'swishes tail'],
        Wings: ['擺動翅膀', '搖翅膀', '動翅膀', '拍拍翅膀', '振翅', '摆动翅膀', '扇动翅膀', 'flapping', 'flutters wings'],
    };
    for (const [type, words] of Object.entries(cases)) {
        for (const w of words) {
            assert.equal(getAnimTypeFromMsg(`*${w}*`), type, `*${w}*`);
            assert.equal(getAnimTypeFromMsg(`*${w}`), type, `*${w}`);
        }
    }
});

// ───────────────────────── 聊天送出 → 觸發（接線） ─────────────────────────
async function chatTriggerRuntime({ enabled = true, poses = true, extra = {} } = {}) {
    const updates = [];
    let input = '';
    const player = { MemberNumber: 1, Appearance: [] };
    const clock = fakeClock();
    const ctx = await animalRuntime({ player, updates, globals: { ...clock.globals, ElementValue: (_id, v) => (v === undefined ? input : (input = v)), ...extra } });
    ctx.rt.settings.setFeature('animalEars', enabled);
    if (poses) {
        ctx.rt.settings.setFeature('animalEarsActState1', { Name: 'A' });
        ctx.rt.settings.setFeature('animalEarsActState2', { Name: 'B' });
    }
    ctx.mod.installAnimalAnimations();
    let sentOriginal = 0;
    const send = msg => {
        clock.advance(500);   // 動畫提交之間有全域最小間隔；連續觸發之間要隔開
        input = msg; updates.length = 0; sentOriginal = 0;
        ctx.rt.hooks.get('ChatRoomSendChat')([], () => { sentOriginal++; input = ''; });
        clock.advance(150);   // 重新觸發的第一格可能被最小間隔延後一下
        return { played: updates.length > 0, sentOriginal };
    };
    return { ...ctx, send };
}

test('chat send hook: *wiggle and *wiggle* both play and the message is still sent exactly once', async () => {
    const { send } = await chatTriggerRuntime();
    for (const msg of ['*wiggle*', '*wiggle', '＊搖耳朵', '*搖耳朵~*']) assert.deepEqual(send(msg), { played: true, sentOriginal: 1 }, msg);
});

test('chat send hook: ordinary chat, other words, switch off, or missing poses do not play but never block the message', async () => {
    const ok = await chatTriggerRuntime();
    for (const msg of ['hello', '(wiggle)', '/wiggle', 'wiggle*', '*smiles*']) assert.deepEqual(ok.send(msg), { played: false, sentOriginal: 1 }, msg);
    const off = await chatTriggerRuntime({ enabled: false });
    assert.deepEqual(off.send('*wiggle*'), { played: false, sentOriginal: 1 });
    const noPose = await chatTriggerRuntime({ poses: false });
    assert.deepEqual(noPose.send('*wiggle*'), { played: false, sentOriginal: 1 });
});

// ───────────────────────── 自動觸發計時器 ─────────────────────────
test('auto-trigger timer runs only while at least one part is enabled', async () => {
    let started = 0, cleared = 0;
    const { rt, mod } = await animalRuntime({ globals: { setInterval: () => ++started, clearInterval: () => { cleared++; } } });
    rt.settings.setFeature('animalEars', false);
    mod.installAnimalAnimations();
    assert.equal(started, 0, 'nothing enabled → no timer at install');
    rt.settings.setFeature('animalTails', true);
    assert.equal(started, 1, 'enabling a part starts it');
    rt.settings.setFeature('animalWings', true);
    assert.equal(started, 1, 'enabling a second part does not start another timer');
    rt.settings.setFeature('animalTails', false);
    assert.equal(cleared, 0, 'one part is still on');
    rt.settings.setFeature('animalWings', false);
    assert.equal(cleared, 1, 'all parts off → timer cleared');
    rt.settings.setFeature('animalEars', true);
    assert.equal(started, 2, 're-enabling starts it again');
});

// ───────────────────────── 讓位給遠端玩家的外觀變更 ─────────────────────────
test('external item sync on Player immediately aborts ongoing animation without sending further updates', async () => {
    const sent = [], updates = [];
    const player = { MemberNumber: 1, Appearance: [makeItem('Other')] };
    const { rt, mod, timers } = await animalRuntime({ player, sent, updates });
    rt.settings.updateSettings({ animalEarsState1: { Name: 'A' }, animalEarsState2: { Name: 'B' } });
    mod.triggerAnimation('Ears');
    assert.equal(updates.length, 1, 'first frame is sent');
    assert.equal(timers.length, 1, 'timer is pending for next frame');

    // Remote player (7) changes an item on Player (1)
    mod.onSyncItem({ Source: 7, Item: { Target: 1, Group: 'Cloth' } });
    assert.equal(timers.length, 0, 'animation timer was cancelled');
    assert.equal(updates.length, 1, 'no further frames sent after abort');
});

test('external character sync on Player immediately aborts ongoing animation', async () => {
    const sent = [], updates = [];
    const player = { MemberNumber: 1, Appearance: [makeItem('Other')] };
    const { rt, mod, timers } = await animalRuntime({ player, sent, updates });
    rt.settings.updateSettings({ animalEarsState1: { Name: 'A' }, animalEarsState2: { Name: 'B' } });
    mod.triggerAnimation('Ears');
    assert.equal(updates.length, 1);
    assert.equal(timers.length, 1);

    // Remote player (7) exits wardrobe on Player (1)
    mod.onSyncCharacter({ SourceMemberNumber: 7, Character: { MemberNumber: 1 } });
    assert.equal(timers.length, 0, 'timer cancelled');
    assert.equal(updates.length, 1, 'no further updates sent');
});

test('external sync on a different character does not interrupt Player animation', async () => {
    const sent = [], updates = [];
    const player = { MemberNumber: 1, Appearance: [makeItem('Other')] };
    const { rt, mod, timers } = await animalRuntime({ player, sent, updates });
    rt.settings.updateSettings({ animalEarsState1: { Name: 'A' }, animalEarsState2: { Name: 'B' } });
    mod.triggerAnimation('Ears');
    assert.equal(timers.length, 1);

    // Remote player (7) changes an item on someone else (99)
    mod.onSyncItem({ Source: 7, Item: { Target: 99, Group: 'Cloth' } });
    assert.equal(timers.length, 1, 'Player animation continues');
});

// ───────────────────────── 發送預算閘門（core/send-budget.js） ─────────────────────────

/** 以假時鐘與可控的 BC 發送紀錄建立閘門；bc = null 表示讀不到 BC 內部變數。 */
async function budgetFixture({ bc = null, ...options } = {}) {
    const clock = fakeClock();
    const rt = runtime({ globals: clock.globals });
    const { createSendBudget } = await rt.load('src/core/send-budget.js');
    const state = bc ? { times: [], queueLength: 0, ...bc } : null;
    const budget = createSendBudget({ now: () => clock.globals.performance.now(), readBc: () => state, ...options });
    return { clock, budget, bc: state };
}

test('send budget: waits at least minGap between submissions and recovers after it', async () => {
    const { clock, budget } = await budgetFixture();
    assert.equal(budget.requestSlot(), true);
    budget.markSubmitted();
    assert.equal(budget.requestSlot(), false, 'minGap not elapsed');
    assert.equal(budget.nextAllowedAt(), 100);
    clock.advance(100);
    assert.equal(budget.requestSlot(), true);
});

test('send budget: fallback mode never exceeds limit - reserve per window', async () => {
    const { clock, budget } = await budgetFixture();
    let sent = 0;
    for (let t = 0; t < 12000; t += 10) {
        clock.advance(10);
        if (budget.requestSlot()) { budget.markSubmitted(); sent++; }
    }
    // 任一個 1200ms 視窗內最多 10 則（14 - 4）；12 秒內不會超過 10 * 10 + 邊界
    assert.ok(sent <= 10 * 10 + 1, `sent ${sent}`);
    assert.ok(sent >= 80, `still makes progress: ${sent}`);
});

test('send budget: a non-empty BC queue blocks submissions; actual window usage is respected', async () => {
    const { clock, budget, bc } = await budgetFixture({ bc: {} });
    bc.queueLength = 3;
    assert.equal(budget.requestSlot(), false);
    assert.equal(budget.nextAllowedAt(), 50, 'retry soon while the queue drains');
    assert.equal(budget.stats.maxQueue, 3);
    bc.queueLength = 0;
    clock.advance(1000);
    bc.times = Array.from({ length: 10 }, (_, i) => 900 + i);   // 視窗內已有 10 則（chat 等）
    assert.equal(budget.requestSlot(), false, 'window already at limit - reserve');
    const at = budget.nextAllowedAt();
    assert.ok(at >= 900 + 1200 && at <= 900 + 1200 + 5, `waits for the oldest to expire, got ${at}`);
    clock.advance(at - 1000);
    bc.times = bc.times.filter(x => 1000 + (at - 1000) - x < 1200);
    assert.equal(budget.requestSlot(), true);
});

test('send budget: external ServerSend requests make animation yield; own sends do not', async () => {
    const { clock, budget } = await budgetFixture();
    budget.withOwnSend(() => budget.noteServerSend());
    assert.equal(budget.requestSlot(), true, 'own call is not external demand');
    budget.noteServerSend();
    assert.equal(budget.requestSlot(), false, 'someone else just asked to send');
    clock.advance(100);
    assert.equal(budget.requestSlot(), true);
});

test('send budget: unreadable BC state falls back to the static budget instead of throwing', async () => {
    const rt = runtime({ globals: {} });
    const { createSendBudget } = await rt.load('src/core/send-budget.js');
    const budget = createSendBudget();               // 預設 readBc：BC 全域不存在
    assert.equal(budget.requestSlot(), true);
});

// ───────────────────────── 動物動畫 × 閘門 ─────────────────────────
async function gatedRuntime({ items = [makeItem('Orig')], bc } = {}) {
    const clock = fakeClock();
    const updates = [];
    const ctl = { fail: false, inRoom: true };   // 測試中可切換：提交丟例外／不在房間
    const player = { MemberNumber: 1, Appearance: items };
    const globals = {
        ...clock.globals,
        ServerPlayerIsInChatRoom: () => ctl.inRoom,
        ChatRoomCharacterItemUpdate: (c, g) => {
            if (ctl.fail) throw new Error('boom');
            updates.push({ g, name: findName(c, g), t: clock.globals.performance.now() });
        },
        // 與 animalRuntime 的版本相同，但物件放進「要求的部位」，多部位測試才不會互相覆蓋
        InventoryWear: (char, name, slot, color) => {
            const item = { Asset: { Name: name, Group: { Name: slot } }, Color: color };
            char.Appearance = char.Appearance.filter(i => i.Asset.Group.Name !== slot).concat(item);
            return item;
        },
    };
    if (bc) {
        // 讓 BC 的 const / let 以全域詞法變數的樣子出現
        globals.ServerSendRateLimitQueue = bc.queue; globals.ServerSendRateLimitTimes = bc.times;
    }
    const ctx = await animalRuntime({ player, globals });
    ctx.rt.settings.updateSettings({
        animalEarsState1: { Name: 'A' }, animalEarsState2: { Name: 'B' }, animalEarsDelay: 100, animalEarsCycles: 3,
        animalTailsState1: { Name: 'A' }, animalTailsState2: { Name: 'B' }, animalTailsDelay: 100, animalTailsCycles: 3,
    });
    return { ...ctx, clock, updates, player, ctl };
}
function findName(c, g) { return c.Appearance.find(i => i.Asset.Group.Name === g)?.Asset.Name; }

test('animation frames are spaced by the global minimum gap, even for several parts at once', async () => {
    const tail = { Asset: { Name: 'TailOrig', Group: { Name: 'TailStraps' } } };
    const { mod, clock, updates } = await gatedRuntime({ items: [makeItem('Orig'), tail] });
    mod.triggerAnimation('Ears');
    mod.triggerAnimation('Tails');
    clock.advance(10000);
    assert.ok(updates.some(u => u.g === 'TailStraps') && updates.some(u => u.g === 'HairAccessory2'), 'both parts eventually play');
    for (let i = 1; i < updates.length; i++) assert.ok(updates[i].t - updates[i - 1].t >= 100, `gap at ${i}`);
});

test('a deferred frame does not change the local pose and A/B keep alternating', async () => {
    const { mod, clock, updates, player } = await gatedRuntime();
    mod.triggerAnimation('Ears');
    const names = [];
    names.push(updates.at(-1).name);
    for (let i = 0; i < 40 && updates.length < 6; i++) {
        clock.advance(25);
        if (updates.length > names.length) names.push(updates.at(-1).name);
        // 每次延後期間本機姿勢必須等於最後一次提交的姿勢
        assert.equal(findName(player, 'HairAccessory2'), updates.at(-1).name);
    }
    clock.advance(5000);
    const seq = updates.map(u => u.name);
    for (let i = 1; i < seq.length; i++) assert.notEqual(seq[i], seq[i - 1], 'strict A/B alternation');
    assert.equal(seq.at(-1), 'A', 'ends on A');
});

test('a backed-up BC queue defers frames, then a timeout settles on A and syncs it once', async () => {
    const queue = [1, 2, 3], times = [];
    const { mod, clock, updates, player } = await gatedRuntime({ bc: { queue, times } });
    // 第一格就被擋住：從頭到尾佇列都滿
    mod.triggerAnimation('Ears');
    assert.equal(updates.length, 0, 'nothing is applied or sent while blocked');
    assert.equal(findName(player, 'HairAccessory2'), 'Orig', 'local pose untouched while waiting');
    clock.advance(2900);
    assert.equal(updates.length, 0);
    clock.advance(400);
    // 超時：定格 A；本機 A 與起始姿勢不同，補送一次最終狀態
    assert.equal(findName(player, 'HairAccessory2'), 'A');
    assert.equal(updates.length, 1, 'final A is submitted exactly once, bypassing the gate');
    assert.equal(updates[0].name, 'A');
    clock.advance(5000);
    assert.equal(updates.length, 1, 'the expired animation does not keep playing');
});

test('final sync follows the last submitted pose, not the starting pose', async () => {
    // 起始就是 A：舊邏輯 (sig === startSig) 會在動畫中途被取代時略過補送，伺服器卡在 B
    const { mod, clock, updates, player, rt } = await gatedRuntime({ items: [makeItem('A')] });
    mod.triggerAnimation('Ears');                     // 第一格 = B，已提交
    assert.equal(updates.at(-1).name, 'B');
    mod.installAnimalAnimations();
    rt.context.CurrentScreen = 'Online';              // 離開畫面 → 定格 A
    clock.advance(200);
    assert.equal(findName(player, 'HairAccessory2'), 'A');
    assert.equal(updates.at(-1).name, 'A', 'server is told about A even though the start pose was A');
});

test('retriggering supersedes the old animation: no stale timer touches the slot, no extra final sync', async () => {
    const { mod, clock, updates } = await gatedRuntime();
    mod.triggerAnimation('Ears');
    clock.advance(150);
    mod.triggerAnimation('Ears');                     // 取代舊的
    clock.advance(10000);
    const seq = updates.map(u => u.name);
    for (let i = 1; i < seq.length; i++) assert.notEqual(seq[i], seq[i - 1], 'no duplicate or out-of-order frames');
    assert.equal(seq.at(-1), 'A');
});

test('pushFrame reports not-submitted when BC would silently ignore it (not in a chat room)', async () => {
    const { rt, mod, clock, updates } = await gatedRuntime({});
    // 不在房間：BC 的 ChatRoomCharacterItemUpdate 會直接 return；LCE 不能把它當成已提交
    rt.context.ServerPlayerIsInChatRoom = () => false;
    mod.triggerAnimation('Ears');
    clock.advance(3000);
    assert.equal(updates.length, 0, 'nothing is submitted, so no budget is consumed and no packet is claimed');
    assert.equal((await rt.load('src/core/send-budget.js')).sendBudget.stats.submitted, 0);
});

// ───────────────────────── PR #33 審查後補強 ─────────────────────────
const slotName = (player, group) => findName(player, group);

test('not in a room at the start: nothing is applied, nothing is claimed as submitted, and the next trigger works', async () => {
    const { rt, mod, clock, updates, player, ctl } = await gatedRuntime();
    ctl.inRoom = false;
    mod.triggerAnimation('Ears');
    clock.advance(2000);
    assert.equal(updates.length, 0);
    assert.equal(slotName(player, 'HairAccessory2'), 'Orig', 'the slot is untouched');
    ctl.inRoom = true;
    mod.triggerAnimation('Ears');                       // 登記表沒有被卡住
    clock.advance(3000);
    assert.ok(updates.length >= 4 && updates.at(-1).name === 'A');
    assert.equal((await rt.load('src/core/send-budget.js')).sendBudget.stats.submitted, updates.length);
});

test('losing the room mid-animation freezes on A without playing on, and the final A is delivered once the room is back', async () => {
    const { mod, clock, updates, player, ctl } = await gatedRuntime();
    mod.triggerAnimation('Ears');
    assert.equal(updates.length, 1);
    ctl.inRoom = false;
    clock.advance(130);
    assert.equal(slotName(player, 'HairAccessory2'), 'A', 'local rest pose');
    assert.equal(updates.length, 1, 'no packet while out of the room');
    ctl.inRoom = true;
    clock.advance(400);
    assert.equal(updates.at(-1).name, 'A', 'pending final A is submitted after recovery');
    const n = updates.length;
    clock.advance(10000);
    assert.equal(updates.length, n, 'and nothing else is sent afterwards');
});

test('a failed frame submission aborts in a controlled way instead of advancing the animation', async () => {
    const { mod, clock, updates, player, ctl } = await gatedRuntime();
    mod.triggerAnimation('Ears');                       // B submitted
    ctl.fail = true;
    clock.advance(130);                                 // next frame: applies, submit throws
    assert.equal(slotName(player, 'HairAccessory2'), 'A', 'frozen on A, not left mid-animation');
    assert.equal(updates.length, 1, 'the failed frame was never counted as submitted');
    ctl.fail = false;
    clock.advance(300);
    assert.equal(updates.length, 2);
    assert.equal(updates.at(-1).name, 'A', 'final A is retried and delivered');
    clock.advance(10000);
    assert.equal(updates.length, 2, 'the aborted animation does not come back to life');
});

test('final sync gives up after a bounded number of retries and leaves no timers behind', async () => {
    const { rt, mod, clock, updates, ctl } = await gatedRuntime();
    mod.triggerAnimation('Ears');
    ctl.fail = true;
    clock.advance(20000);
    ctl.fail = false;
    clock.advance(20000);
    assert.equal(updates.length, 1, 'no zombie retries after giving up');
    assert.equal((await rt.load('src/core/send-budget.js')).sendBudget.stats.finalFailed, 1);
});

test('a pending final sync never overwrites what the user or a remote player changed meanwhile', async () => {
    const { mod, clock, updates, player, ctl } = await gatedRuntime();
    mod.triggerAnimation('Ears');
    ctl.fail = true;
    clock.advance(130);                                 // abort → final A pending
    player.Appearance = [makeItem('UserPick')];         // 使用者換了物件
    ctl.fail = false;
    clock.advance(5000);
    assert.equal(updates.length, 1, 'nothing is sent for a slot we no longer own');
    // 遠端改外觀時也取消補送
    const second = await gatedRuntime();
    second.mod.triggerAnimation('Ears');
    second.ctl.fail = true;
    second.clock.advance(130);
    second.mod.onSyncItem({ Source: 7, Item: { Target: 1, Group: 'HairAccessory2' } });
    second.ctl.fail = false;
    second.clock.advance(5000);
    assert.equal(second.updates.length, 1);
});

test('retriggering cancels a pending final sync; the new animation is the only sender', async () => {
    const { mod, clock, updates, ctl } = await gatedRuntime();
    mod.triggerAnimation('Ears');
    ctl.fail = true;
    clock.advance(130);                                 // 中止，補送待處理
    ctl.fail = false;
    mod.triggerAnimation('Ears');                       // 取代
    clock.advance(10000);
    const seq = updates.map(u => u.name).slice(1);      // 第一筆是舊動畫的 B
    for (let i = 1; i < seq.length; i++) assert.notEqual(seq[i], seq[i - 1], 'strict alternation, no stray A');
    assert.equal(seq[0], 'B');
    assert.equal(seq.at(-1), 'A');
});

test('per-frame wait timeout: frozen on A, renderer cleaned up, the next trigger plays normally', async () => {
    const queue = [1], times = [];
    const { mod, clock, updates, player } = await gatedRuntime({ bc: { queue, times } });
    mod.triggerAnimation('Ears');
    clock.advance(3500);
    assert.equal(slotName(player, 'HairAccessory2'), 'A');
    const sent = updates.length;
    queue.length = 0;
    clock.advance(10000);
    assert.equal(updates.length, sent, 'expired animation stays dead');
    mod.triggerAnimation('Ears');
    clock.advance(3000);
    assert.ok(updates.length > sent + 2, 'a fresh trigger is not blocked by the expired renderer');
});

test('whole-animation lifetime: repeated short waits that each stay under the per-frame limit still end in A', async () => {
    const queue = [], times = [];
    const { rt, mod, clock, updates, player } = await gatedRuntime({ bc: { queue, times } });
    // 循環數有 ±1 的隨機抖動；取 3 保證至少 4 格，動畫不會因為只有兩格而在放行的那一格正常結束
    rt.settings.updateSettings({ animalEarsCycles: 3, animalEarsDelay: 100 });
    mod.triggerAnimation('Ears');                       // 第一格 B 立即送出
    assert.equal(updates.length, 1);
    queue.push(1);
    clock.advance(2500);                                // 單格等待 < 3 秒
    queue.length = 0;
    for (let i = 0; i < 60 && updates.length < 2; i++) clock.advance(10);   // 放行一格
    assert.ok(updates.length >= 2, 'one more frame got through');
    queue.push(1);
    clock.advance(2900);                                // 又等 2.9 秒（仍 < 3 秒）：累計 > 5 秒，超過 maxLife（最多約 4.9 秒）
    queue.length = 0;
    clock.advance(3000);
    assert.equal(slotName(player, 'HairAccessory2'), 'A');
    assert.equal(updates.at(-1).name, 'A', 'final A delivered');
    const n = updates.length;
    clock.advance(20000);
    assert.equal(updates.length, n, 'nothing is sent after the lifetime expired');
    assert.ok((await rt.load('src/core/send-budget.js')).sendBudget.stats.timeouts >= 1);
});

test('three parts competing for a long time: none starves, none times out, rate stays within the window budget', async () => {
    const tail = { Asset: { Name: 'TailOrig', Group: { Name: 'TailStraps' } } };
    const wings = { Asset: { Name: 'WingOrig', Group: { Name: 'Wings' } } };
    const { rt, mod, clock, updates } = await gatedRuntime({ items: [makeItem('Orig'), tail, wings] });
    rt.settings.updateSettings({
        animalEarsDelay: 150, animalEarsCycles: 9, animalTailsDelay: 200, animalTailsCycles: 9,
        animalWingsState1: { Name: 'A' }, animalWingsState2: { Name: 'B' }, animalWingsDelay: 500, animalWingsCycles: 3,
    });
    mod.triggerAnimation('Ears'); mod.triggerAnimation('Tails'); mod.triggerAnimation('Wings');
    clock.advance(90000);
    const stats = (await rt.load('src/core/send-budget.js')).sendBudget.stats;
    for (const g of ['HairAccessory2', 'TailStraps', 'Wings']) {
        const mine = updates.filter(u => u.g === g);
        assert.ok(mine.length >= 4, `${g} played`);
        assert.equal(mine.at(-1).name, 'A', `${g} ends on A`);
    }
    assert.equal(stats.timeouts, 0, 'nobody gave up');
    for (const u of updates) {
        const inWindow = updates.filter(v => v.t >= u.t && v.t < u.t + 1200).length;
        assert.ok(inWindow <= 10, `at most limit - reserve per 1200ms, got ${inWindow}`);
    }
});

test('send budget reports which signal it used, and the fallback estimate is deliberately conservative', async () => {
    const fb = await budgetFixture();
    fb.budget.requestSlot();
    assert.equal(fb.budget.stats.mode, 'fallback');
    for (let i = 0; i < 10; i++) { fb.budget.noteServerSend(); fb.clock.advance(5); }   // 10 個外部「呼叫」（可能還在排隊）
    fb.clock.advance(100);
    assert.equal(fb.budget.requestSlot(), false, 'calls are counted as demand even though they may not have been sent yet');
    fb.clock.advance(1200);
    assert.equal(fb.budget.requestSlot(), true, 'and the estimate recovers once they leave the window');
    const bc = await budgetFixture({ bc: {} });
    bc.budget.requestSlot();
    assert.equal(bc.budget.stats.mode, 'bc');
});

test('master switch off makes every trigger ineffective even when its own switch is on', async () => {
    const player = { MemberNumber: 1, Appearance: [makeItem('Other')] };
    const clicks = { x: 960, y: 150 };
    const { rt, mod, run } = await animalRuntime({ player, globals: { MouseIn: (x, y, w, h) => clicks.x >= x && clicks.x < x + w && clicks.y >= y && clicks.y < y + h } });
    rt.settings.updateSettings({ animalEarsBtn: true, animalEarsBtnState1: { Name: 'A' }, animalEarsBtnState2: { Name: 'B' } });
    mod.installAnimalAnimations();
    let passed = 0;
    const click = () => rt.hooks.get('ChatRoomClick')([], () => passed++);
    rt.settings.setFeature('animalEars', false);
    click();
    assert.equal(passed, 1, 'no button when the part is off');
    assert.equal(player.Appearance[0].Asset.Name, 'Other');
    rt.settings.setFeature('animalEars', true);
    click();
    assert.equal(player.Appearance[0].Asset.Name, 'B');
    run();
    assert.equal(player.Appearance[0].Asset.Name, 'A');
});

test('chat buttons follow BCAR coordinates in all four corners', async () => {
    const { mod } = await animalRuntime();
    const rect = (type, position) => Array.from(mod.animalButtonRect(type, position));
    assert.deepEqual(rect('Ears', 'tl'), [0, 135, 45, 45]);
    assert.deepEqual(rect('Wings', 'bl'), [0, 950, 45, 45]);
    assert.deepEqual(rect('Tails', 'tr'), [955, 180, 45, 45]);
    assert.deepEqual(rect('Ears', 'br'), [955, 860, 45, 45]);
});

test('copying settings targets only other modes of the same part; timer interval keeps its floor', async () => {
    const { rt } = await animalRuntime();
    const { buildCopyPatch } = await rt.load('src/features/animal/actions.js');
    const values = { animalEarsActInterval: 0, animalEarsActCycles: 4, animalEarsActDelay: 300, animalEarsActState1: { Name: 'A' }, animalEarsActState2: { Name: 'B' } };
    const patch = buildCopyPatch(k => values[k], 'Ears', 'Act', ['', 'Act', 'Btn']);
    assert.equal(patch.animalEarsInterval, 10);
    assert.equal(patch.animalEarsBtnInterval, 0);
    assert.equal(patch.animalEarsBtnState2.Name, 'B');
    assert.equal(Object.keys(patch).length, 10);
    assert.ok(Object.keys(patch).every(k => k.startsWith('animalEars') && !k.startsWith('animalEarsAct')));
    assert.equal(rt.settings.updateSettings(patch), true);
});

test('BCAR import covers only the requested part and converts frame count to cycles', async () => {
    const { rt } = await animalRuntime();
    const { buildBcarPatch } = await rt.load('src/features/animal/actions.js');
    const player = { ExtensionSettings: { BCAR: { bcarSettings: {
        earsDefault: { ears1: 'A', ears2: 'B', earsColor1: ['#fff'], earsProperty1: { x: 1 }, earsCount: 12, earsDelay: 175 },
        wingsDefault: { wings1: 'A', wings2: 'B', wingsState1: 'Default', wingsState2: 1, wingsCount: 6, wingsDelay: 500 },
    } } } };
    const ears = buildBcarPatch(player, 'Ears', 'Btn');
    assert.equal(ears.animalEarsBtnCycles, 6);
    assert.equal(ears.animalEarsBtnDelay, 175);
    assert.equal(ears.animalEarsBtnState1.Property.x, 1);
    assert.ok(Object.keys(ears).every(k => k.startsWith('animalEarsBtn')));
    const wings = buildBcarPatch(player, 'Wings', '');
    assert.equal(wings.animalWingsState2.Property.TypeRecord.typed, 1);
    assert.equal('Property' in wings.animalWingsState1, false);
    assert.equal(buildBcarPatch(player, 'Tails', ''), null);
});

test('BCAR import fills missing item fields without touching user settings', async () => {
    const { rt } = await animalRuntime();
    const { buildBcarPatch } = await rt.load('src/features/animal/actions.js');
    const player = { ExtensionSettings: { BCAR: { bcarSettings: {
        earsDefault: { ears1: 'A', ears2: 'B', earsColor1: ['#123456'], earsProperty1: { LayerOverrides: [{ DrawingLeft: { '': 5 } }] } },
    } } } };
    const patch = buildBcarPatch(player, 'Ears', '', () => ({ Difficulty: 3, DefaultColor: ['Default'] }));
    const { animalEarsState1: a, animalEarsState2: b } = patch;
    assert.equal(a.Difficulty, 3);
    assert.equal(a.Color[0], '#123456');
    assert.equal(a.Property.LayerOverrides[0].DrawingLeft[''], 5);
    assert.equal(b.Difficulty, 3);
    assert.equal(b.Color[0], 'Default');
});

test('already imported states without Difficulty or Color apply to protected BC items', async () => {
    const { rt } = await animalRuntime();
    const { applyAnimalState } = await rt.load('src/features/animal/actions.js');
    // 比照 R135 的 AppearanceItem：必要欄位不可刪除、不可清空
    const guarded = new Set(['Asset', 'Color', 'Difficulty', 'Property']);
    const item = new Proxy({ Asset: { Name: 'A', Group: { Name: 'HairAccessory2' } }, Color: ['#fff'], Difficulty: 4, Property: {}, Craft: { Name: 'n' } }, {
        set(target, key, value) { assert.ok(value != null || !guarded.has(key), `nullish ${key}`); target[key] = value; return true; },
        deleteProperty(target, key) { assert.ok(!guarded.has(key), `delete ${key}`); return delete target[key]; },
    });
    applyAnimalState({ Appearance: [item] }, 'HairAccessory2', { Name: 'A' }, new Set());
    assert.equal(item.Difficulty, 4);
    assert.equal(item.Color[0], '#fff');
    assert.equal('Craft' in item, false);
});

test('renamed assets play through on the first trigger', async () => {
    // 比照服裝拓展的改名相容：AssetGet 把舊名稱轉到新名稱，穿上的是新名稱
    const resolve = name => (name === 'B_old' ? 'B' : name);
    const player = { MemberNumber: 1, Appearance: [makeItem('A')] };
    const { mod, remote, run } = await animalRuntime({ player, globals: {
        AssetGet: (_g, _slot, name) => ({ Name: resolve(name) }),
        InventoryWear: (char, name, _slot, color) => {
            const item = makeItem(resolve(name), { Color: color });
            char.Appearance = [item];
            return item;
        },
    } });
    mod.onAnimalMessage(packet({ Name: 'A' }, { Name: 'B_old' }));
    assert.equal(remote.Appearance[0].Asset.Name, 'B');
    run();
    assert.equal(remote.Appearance[0].Asset.Name, 'A');
});

test('LCE yields to BCAR only for events BCAR actually handles', async () => {
    const player = { MemberNumber: 1, Appearance: [], BCAR: { bcarSettings: {
        earWigglingEnable: true, earEmoteEnable: true, earsDefault: { ears1: 'A', ears2: 'B' },
    } } };
    const { rt } = await animalRuntime({ player, globals: { BCAR_VERSION: '0.7.10' } });
    const bcar = await rt.load('src/features/animal/bcar.js');
    assert.equal(bcar.bcarHandlesMessage('Ears', '*wiggles ears'), true);
    assert.equal(bcar.bcarHandlesMessage('Ears', '*搖耳朵'), false);
    assert.equal(bcar.bcarHandlesActivity('Ears', 'ChatOther-ItemHead-Pet'), true);
    assert.equal(bcar.bcarHandlesMessage('Tails', '*wags tail'), false);
    player.BCAR.bcarSettings.earWigglingEnable = false;
    assert.equal(bcar.bcarHandlesActivity('Ears', 'ChatOther-ItemHead-Pet'), false);
});

test('reaction trigger: only others touching me, and never re-wears a removed part', async () => {
    const handlers = [];
    const player = { MemberNumber: 1, Appearance: [] };
    const { rt, mod } = await animalRuntime({ player, globals: { ChatRoomRegisterMessageHandler: h => handlers.push(h) } });
    rt.settings.updateSettings({ animalEarsActState1: { Name: 'A' }, animalEarsActState2: { Name: 'B' } });
    mod.installAnimalAnimations();
    const pet = target => handlers[0].Callback({ Type: 'Activity', Content: 'ChatOther-ItemHead-Pet', Dictionary: [{ TargetCharacter: target }] });
    pet(1);
    assert.equal(player.Appearance.length, 0);
    player.Appearance = [makeItem('Other')];
    pet(7);
    assert.equal(player.Appearance[0].Asset.Name, 'Other');
    pet(1);
    assert.equal(player.Appearance[0].Asset.Name, 'B');
});
