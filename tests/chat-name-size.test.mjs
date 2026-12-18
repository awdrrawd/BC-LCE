import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { runtime } from './helpers/runtime.mjs';

const json = file => JSON.parse(fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'));

async function setup(mode, screen = 'ChatRoom') {
    const state = { mode };
    const rt = runtime({
        globals: { CurrentScreen: screen },
        mocks: { 'src/core/feature-settings.js': { getFeature: key => (key === 'chatNameSize' ? state.mode : undefined) } },
    });
    const mod = await rt.load('src/features/chat/name-size.js');
    mod.installChatNameSize();
    const hook = rt.hooks.get('DrawCharacterName');
    const calls = [];
    const next = args => { calls.push(args); return 'drawn'; };
    return { state, mod, hook, calls, next };
}

test('default leaves BC arguments untouched', async () => {
    const { hook, calls, next } = await setup('default');
    const args = [{}, 10, 20, 0.5, { canvas: 'c' }];
    assert.equal(hook(args, next), 'drawn');
    assert.equal(calls[0], args);
});

test('hidden skips drawing the name in the chat room only', async () => {
    const room = await setup('hidden');
    assert.equal(room.hook([{}, 0, 0, 1], room.next), undefined);
    assert.equal(room.calls.length, 0);
    const other = await setup('hidden', 'Private');
    assert.equal(other.hook([{}, 0, 0, 1], other.next), 'drawn');
    assert.equal(other.calls.length, 1);
});

test('small / large / max scale fontSizeZoom and keep the other options', async () => {
    const { state, hook, calls, next } = await setup('small');
    // Zoom 0.4 → BC default is Math.floor(30 * 0.4) = 12px
    const run = () => { hook([{}, 1, 2, 0.4, { canvas: 'c' }], next); return calls.at(-1); };
    let [, , , zoom, options] = run();
    assert.equal(zoom, 0.4, 'character Zoom itself is never changed');
    assert.equal(options.canvas, 'c');
    const px = () => Math.round(options.fontSizeZoom * 30);
    assert.equal(px(), 9);
    state.mode = 'large'; [, , , , options] = run(); assert.equal(px(), 18);
    state.mode = 'max'; [, , , , options] = run(); assert.equal(px(), 24);
});

test('explicit fontSizeZoom (map view) is the base, and sizes are clamped', async () => {
    const { state, hook, calls, next } = await setup('max');
    hook([{}, 0, 0, 0.3, { fontSizeZoom: 1 }], next);
    assert.equal(Math.round(calls[0][4].fontSizeZoom * 30), 44, 'max caps at 44px');
    state.mode = 'small';
    hook([{}, 0, 0, 0.1], next);
    assert.equal(Math.round(calls[1][4].fontSizeZoom * 30), 8, 'never below 8px');
});

test('scaleFontSizeZoom ignores default / hidden / unknown modes and bad input', async () => {
    const { mod } = await setup('default');
    for (const mode of ['default', 'hidden', 'bogus', undefined]) assert.equal(mod.scaleFontSizeZoom(mode, 1), null);
    assert.equal(mod.scaleFontSizeZoom('large', NaN), null);
    assert.equal(mod.scaleFontSizeZoom('large', 0), null);
});

test('chatNameSize is a shared ui select defaulting to the native size, with strings in every language', async () => {
    const src = fs.readFileSync(new URL('../src/core/settings-schema.js', import.meta.url), 'utf8');
    assert.match(src, /chatNameSize:\s*\{[^}]*type: 'select', value: 'default', options: NAME_SIZE[^}]*category: 'ui'/s);
    assert.match(src, /NAME_SIZE\s*=\s*\['hidden', 'small', 'default', 'large', 'max'\]/);
    const keys = ['s_chatNameSize', 'sd_chatNameSize', 'so_ns_hidden', 'so_ns_small', 'so_ns_default', 'so_ns_large', 'so_ns_max'];
    for (const lang of ['TW', 'CN', 'EN', 'DE', 'FR', 'RU', 'UA']) {
        const table = json(`Translation/${lang}.json`);
        for (const key of keys) assert.ok(table[key]?.trim(), `${lang} lacks ${key}`);
    }
});
