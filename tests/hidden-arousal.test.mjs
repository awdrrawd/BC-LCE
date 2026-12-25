import assert from 'node:assert/strict';
import test from 'node:test';
import { runtime } from './helpers/runtime.mjs';

async function drawn(screen, character, enabled = true) {
    const rt = runtime({
        globals: { CurrentScreen: screen, CurrentCharacter: character },
        mocks: { 'src/core/feature-settings.js': { getFeature: () => enabled } },
    });
    (await rt.load('src/features/expressions/hidden-arousal.js')).installHiddenArousal();
    let called = false;
    rt.hooks.get('DrawArousalMeter')([], () => { called = true; });
    return called;
}

test('arousal meter is hidden only in the chat room character dialog', async () => {
    assert.equal(await drawn('ChatRoom', {}), false);
    assert.equal(await drawn('ChatRoom', null), true);
    assert.equal(await drawn('Appearance', null), true);
    assert.equal(await drawn('InformationSheet', null), true);
    assert.equal(await drawn('ChatRoom', {}, false), true);
});
