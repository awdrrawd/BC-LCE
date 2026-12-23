import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const source = readFileSync(new URL('../src/features/hide-profile-names.js', import.meta.url), 'utf8')
    .replace(/\r\n/g, '\n').replace(/^import .*$/gm, '').replace(/^export /gm, '');

function setup(enabled, CurrentModule, CurrentScreen) {
    let callback;
    new Function('createHook', 'getFeature', 'CurrentModule', 'CurrentScreen', `${source}\ninstallHideProfileNames();`)(
        () => (name, priority, fn) => { callback = fn; }, () => enabled, CurrentModule, CurrentScreen);
    return callback([], () => 'drawn');
}

test('names are hidden only on profile-like screens when enabled', () => {
    for (const [module, screen] of [['Character', 'Preference'], ['Character', 'Appearance'], ['Room', 'Crafting'], ['Room', 'Shop2']]) {
        assert.equal(setup(true, module, screen), undefined, screen);
        assert.equal(setup(false, module, screen), 'drawn', screen);
    }
    assert.equal(setup(true, 'Online', 'ChatRoom'), 'drawn');
});
