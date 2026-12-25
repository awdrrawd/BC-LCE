import assert from 'node:assert/strict';
import test from 'node:test';
import { runtime } from './helpers/runtime.mjs';

async function draw(enabled, CurrentModule, CurrentScreen) {
    const rt = runtime({
        globals: { CurrentModule, CurrentScreen },
        mocks: { 'src/core/feature-settings.js': { getFeature: () => enabled } },
    });
    (await rt.load('src/features/hide-profile-names.js')).installHideProfileNames();
    return rt.hooks.get('DrawCharacterName')([], () => 'drawn');
}

test('names are hidden only on profile-like screens when enabled', async () => {
    for (const [module, screen] of [['Character', 'Preference'], ['Character', 'Appearance'], ['Room', 'Crafting'], ['Room', 'Shop2']]) {
        assert.equal(await draw(true, module, screen), undefined, screen);
        assert.equal(await draw(false, module, screen), 'drawn', screen);
    }
    assert.equal(await draw(true, 'Online', 'ChatRoom'), 'drawn');
});
