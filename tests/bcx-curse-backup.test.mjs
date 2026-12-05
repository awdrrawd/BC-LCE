import test from 'node:test';
import assert from 'node:assert/strict';
import { runtime } from './helpers/runtime.mjs';

// Generated with BC R134's LZString.compressToBase64, the codec BCX uses.
const compressed = 'N4Ig+mBGDGAeCisAOB7ATgFxALgIwBoRoBXNAZwFMyBhUtCgOy21GgEMMKBzdAT2pQMAZgEsuOYAF9C0QQBMRGEYLITJ6oA=';
const data = { __bcxExport: 1, cursesCurrent: { categoryConfig: {}, conditions: {} } };

async function setup(reply = compressed) {
    const player = { MemberNumber: 42 }, downloads = [], queries = [], blobs = [];
    const rt = runtime({ globals: {
        Player: player,
        LZString: { decompressFromBase64: text => { assert.equal(text, compressed); return JSON.stringify(data); } },
        URL: { createObjectURL: blob => { blobs.push(blob); return 'blob:backup'; }, revokeObjectURL() {} },
    } });
    const createElement = rt.document.createElement;
    rt.document.createElement = tag => {
        const element = createElement(tag);
        if (tag === 'a') element.click = () => downloads.push(element.download);
        return element;
    };
    const api = { sendQuery: async (...args) => { queries.push(args); return reply; } };
    const service = await rt.load('src/features/hotfix/bcx-curse-service.js');
    return { service, player, api, downloads, queries, blobs };
}

test('backup requests native compression and downloads its exact text, not JSON or plain Base64', async () => {
    const t = await setup();
    await t.service.downloadBackup(data, t.player, t.api);
    assert.equal(t.queries[0][0], 'export_import_do_export');
    assert.equal(t.queries[0][1].compress, true);
    assert.equal(t.queries[0][1].category, 'cursesCurrent');
    assert.equal(t.queries[0][2], 'Player');
    assert.match(t.downloads[0], /^BCX-curses-42-.+\.txt$/);
    assert.equal(await t.blobs[0].text(), compressed);
    assert.equal(t.blobs[0].type, 'text/plain;charset=utf-8');
    assert.equal(JSON.stringify(t.service.parseExport(compressed)), JSON.stringify(data));
    assert.equal(JSON.stringify(t.service.parseExport(JSON.stringify(data))), JSON.stringify(data));
});

test('changed, cancelled, uncompressed or malformed backup responses never download', async () => {
    const t = await setup();
    const changed = structuredClone(data); changed.cursesCurrent.conditions.ItemArms = {};
    await assert.rejects(t.service.downloadBackup(changed, t.player, t.api), /hf_result_changed/);
    await t.service.downloadBackup(data, t.player, t.api, () => true);
    assert.equal(t.downloads.length, 0);
    for (const invalid of [JSON.stringify(data), '', 'not compressed!']) {
        const other = await setup(invalid);
        await assert.rejects(other.service.downloadBackup(data, other.player, other.api), /hf_bad_export/);
        assert.equal(other.downloads.length, 0);
    }
});
