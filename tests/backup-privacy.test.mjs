import test from 'node:test';
import assert from 'node:assert/strict';
import { runtime } from './helpers/runtime.mjs';

async function setup() {
    const files = [], alerts = [], data = new Map([
        ['mpl_accounts', '[{"accountName":"ALICE","password":"secret-cipher"}]'],
        ['lce.settings.corrupt.account-Alice.1', 'broken'],
        ['lce_settings', '{"lastAccount":"ALICE","showName":false}'],
        ['other', 'kept'],
    ]);
    const rt = runtime({
        globals: {
            Player: { AccountName: 'Alice', MemberNumber: 4242 },
            localStorage: { get length() { return data.size; }, key: i => [...data.keys()][i], getItem: k => data.get(k) ?? null },
            URL: { createObjectURL: blob => { files.push({ blob }); return 'blob:x'; }, revokeObjectURL() {} },
        },
        mocks: { idb: { openDB: async () => { throw Error('the account database must not be opened'); } } },
        append: { 'src/settings/storage-manager.js': 'export { downloadBackup, backupPlugin, storeRows };' },
    });
    rt.window.alert = message => alerts.push(message);
    const create = rt.document.createElement;
    rt.document.createElement = tag => {
        const element = create(tag);
        element.click = () => { files.at(-1).name = element.download; };
        return element;
    };
    return { manager: await rt.load('src/settings/storage-manager.js'), files, alerts };
}

function assertNoAccountData(text) {
    for (const secret of ['secret-cipher', 'ALICE', 'Alice', '4242', 'mpl_accounts', 'mpl-profiles', 'corrupt']) {
        assert.ok(!text.includes(secret), `backup leaked ${secret}`);
    }
}

test('storage backup leaves out account data and identity', async () => {
    const { manager, files, alerts } = await setup();
    manager.downloadBackup('localStorage', manager.storeRows('localStorage'), 'all');
    const text = await files[0].blob.text();
    assertNoAccountData(text + files[0].name);
    assert.deepEqual(JSON.parse(text).data, { lce_settings: '{"showName":false}', other: 'kept' });
    assert.equal(alerts.length, 1);
});

test('plugin backup leaves out account data, including the account database', async () => {
    const { manager, files, alerts } = await setup();
    await manager.backupPlugin([
        { source: 'indexedDB', key: 'mpl-profiles' },
        { source: 'localStorage', key: 'mpl_accounts' },
        { source: 'localStorage', key: 'other' },
    ], 'query');
    const text = await files[0].blob.text();
    assertNoAccountData(text + files[0].name);
    assert.deepEqual(JSON.parse(text).items, [{ source: 'localStorage', key: 'other', value: 'kept' }]);
    assert.equal(alerts.length, 1);
    await manager.backupPlugin([{ source: 'localStorage', key: 'mpl_accounts' }], 'query');
    assert.equal(files.length, 1, 'nothing is downloaded when only account data was selected');
});
