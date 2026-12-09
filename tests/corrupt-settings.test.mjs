import test from 'node:test';
import assert from 'node:assert/strict';
import { resetReportedErrors } from '../src/core/diagnostics.js';
import { backupCorruptValue, CORRUPT_PREFIX } from '../src/core/corrupt-backup.js';
import { readRoot } from '../src/core/settings-root.js';
import { parseJSON } from '../src/core/serialization.js';

function installStorage(initial = {}) {
    const data = new Map(Object.entries(initial));
    globalThis.localStorage = {
        get length() { return data.size; },
        key: i => [...data.keys()][i] ?? null,
        getItem: k => (data.has(k) ? data.get(k) : null),
        setItem: (k, v) => { data.set(k, String(v)); },
        removeItem: k => { data.delete(k); },
    };
    return data;
}
function silenced(fn) {
    const warn = console.warn, error = console.error, calls = { warn: [], error: [] };
    console.warn = (...a) => calls.warn.push(a); console.error = (...a) => calls.error.push(a);
    try { return { value: fn(), calls }; } finally { console.warn = warn; console.error = error; }
}
const backups = data => [...data.keys()].filter(k => k.startsWith(CORRUPT_PREFIX));

test('a corrupt lce_settings is backed up before falling back to defaults, and reported', () => {
    resetReportedErrors();
    const data = installStorage({ lce_settings: '{"features":{"theme":' });   // 被截斷的 JSON
    const { value, calls } = silenced(() => readRoot());
    assert.deepEqual(value, {});
    const [key] = backups(data);
    assert.ok(key, 'a backup key must exist');
    assert.equal(data.get(key), '{"features":{"theme":', 'the original raw string is preserved');
    assert.ok(calls.warn.length >= 1, 'the parse error is reported');
});

test('re-reading the same corrupt value does not pile up duplicate backups', () => {
    resetReportedErrors();
    const data = installStorage({ lce_settings: 'not json' });
    silenced(() => { readRoot(); readRoot(); readRoot(); });
    assert.equal(backups(data).length, 1);
});

test('wrong-shape JSON (array / string) counts as corrupt; null and missing do not', () => {
    resetReportedErrors();
    let data = installStorage({ lce_settings: '[1,2]' });
    assert.deepEqual(silenced(() => readRoot()).value, {});
    assert.equal(backups(data).length, 1);

    data = installStorage({ lce_settings: 'null' });
    assert.deepEqual(silenced(() => readRoot()).value, {});
    assert.equal(backups(data).length, 0);

    data = installStorage({});
    assert.deepEqual(silenced(() => readRoot()).value, {});
    assert.equal(backups(data).length, 0);
});

test('valid settings are returned untouched with no backup', () => {
    resetReportedErrors();
    const data = installStorage({ lce_settings: '{"enhance":true,"features":{"a":1}}' });
    assert.deepEqual(silenced(() => readRoot()).value, { enhance: true, features: { a: 1 } });
    assert.equal(backups(data).length, 0);
});

test('only the newest few backups per source are kept', () => {
    resetReportedErrors();
    const data = installStorage();
    silenced(() => { for (let i = 1; i <= 6; i++) backupCorruptValue('root', `bad-${i}`, 1_000_000_000_000 + i); });
    const kept = backups(data).sort();
    assert.equal(kept.length, 3);
    assert.deepEqual(kept.map(k => data.get(k)), ['bad-4', 'bad-5', 'bad-6']);
});

test('backing up never throws, even when storage refuses the write', () => {
    resetReportedErrors();
    installStorage();
    globalThis.localStorage.setItem = () => { throw new DOMException('full', 'QuotaExceededError'); };
    const { value, calls } = silenced(() => backupCorruptValue('root', 'x'));
    assert.equal(value, null);
    assert.ok(calls.warn.length >= 1, 'the failed backup is itself reported');
});

test('parseJSON stays silent without a scope and reports once with one; empty input is not an error', () => {
    resetReportedErrors();
    assert.equal(silenced(() => parseJSON('{bad')).calls.warn.length, 0);
    assert.equal(silenced(() => parseJSON('{bad', 'scoped parse')).calls.warn.length, 1);
    assert.equal(silenced(() => parseJSON('', 'scoped parse')).calls.warn.length, 0);
    assert.deepEqual(parseJSON('{"a":1}', 'scoped parse'), { a: 1 });
});

test('loadFeatureSettings backs up unreadable per-account data instead of silently replacing it', async () => {
    resetReportedErrors();
    const { loadFeatureSettings } = await import('../src/core/feature-settings.js');
    const { LCE_EXT_KEY } = await import('../src/core/constants.js');
    const data = installStorage();
    globalThis.LZString = { decompressFromBase64: b => (b === 'GOOD' ? '{"chatEmoticons":false}' : b === 'BADJSON' ? '{oops' : null) };

    for (const [raw, shouldBackup] of [['GOOD', false], ['BADJSON', true], ['GARBAGE', true], ['', false]]) {
        for (const k of backups(data)) data.delete(k);
        globalThis.Player = { AccountName: 'TESTER', ExtensionSettings: { [LCE_EXT_KEY]: raw } };
        const warn = console.warn, error = console.error;
        console.warn = () => {}; console.error = () => {};
        try { await loadFeatureSettings(); } finally { console.warn = warn; console.error = error; }
        const kept = backups(data);
        assert.equal(kept.length, shouldBackup ? 1 : 0, `raw=${JSON.stringify(raw)}`);
        if (shouldBackup) {
            assert.ok(kept[0].startsWith(`${CORRUPT_PREFIX}account-TESTER.`));
            assert.equal(data.get(kept[0]), raw);
        }
    }
    delete globalThis.Player; delete globalThis.LZString;
});
