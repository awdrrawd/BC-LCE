import assert from 'node:assert/strict';
import test from 'node:test';
import { runtime } from './helpers/runtime.mjs';

async function run(enabled, name, prerequisite = 'OnBed', group = 'ItemAddon') {
    const rt = runtime({ mocks: { 'src/core/feature-settings.js': { getFeature: () => enabled } } });
    (await rt.load('src/features/misc.js')).installMisc();
    return rt.hooks.get('InventoryPrerequisiteMessage')([{}, prerequisite, { Name: name, Group: { Name: group } }], () => 'original');
}

test('coversWithoutBed only lifts the bed requirement of the blanket', async () => {
    assert.equal(await run(true, 'Covers'), '');
    assert.equal(await run(false, 'Covers'), 'original');
    assert.equal(await run(true, 'BedRopes'), 'original');
    assert.equal(await run(true, 'Covers', 'NotSuspended'), 'original');
    assert.equal(await run(true, 'Covers', 'OnBed', 'ItemDevices'), 'original');
});
