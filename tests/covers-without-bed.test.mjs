import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const source = readFileSync(new URL('../src/features/misc.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const body = source.match(/hook\('InventoryPrerequisiteMessage', 0, ([\s\S]*?\n    \})\);/)[1];

function run(enabled, name, prerequisite = 'OnBed', group = 'ItemAddon') {
    const callback = new Function('getFeature', `return ${body}`)(() => enabled);
    return callback([{}, prerequisite, { Name: name, Group: { Name: group } }], () => 'original');
}

test('coversWithoutBed only lifts the bed requirement of the blanket', () => {
    assert.equal(run(true, 'Covers'), '');
    assert.equal(run(false, 'Covers'), 'original');
    assert.equal(run(true, 'BedRopes'), 'original');
    assert.equal(run(true, 'Covers', 'NotSuspended'), 'original');
    assert.equal(run(true, 'Covers', 'OnBed', 'ItemDevices'), 'original');
});
