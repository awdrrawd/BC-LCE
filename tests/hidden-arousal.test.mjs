import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const source = readFileSync(new URL('../src/features/expressions/hidden-arousal.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const body = source.match(/function shouldHide\(\) \{[\s\S]*?\n\}/)[0];

const shouldHide = (screen, character, enabled = true) =>
    new Function('getFeature', 'CurrentScreen', 'CurrentCharacter', `${body}\nreturn shouldHide();`)(() => enabled, screen, character);

test('arousal meter is hidden only in the chat room character dialog', () => {
    assert.equal(shouldHide('ChatRoom', {}), true);
    assert.equal(shouldHide('ChatRoom', null), false);
    assert.equal(shouldHide('Appearance', null), false);
    assert.equal(shouldHide('InformationSheet', null), false);
    assert.equal(shouldHide('ChatRoom', {}, false), false);
});
