import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// 只比對各語系彼此是否一致，不寫死 key 清單：新增、改名或移除文字時不必回頭改測試。
const dir = new URL('../Translation/', import.meta.url);
const load = file => JSON.parse(fs.readFileSync(new URL(file, dir), 'utf8'));

test('every language has the same non-empty keys as EN', () => {
    const expected = Object.keys(load('EN.json')).sort();
    for (const file of fs.readdirSync(dir).filter(name => name.endsWith('.json'))) {
        const table = load(file);
        assert.deepEqual(Object.keys(table).sort(), expected, file);
        assert.deepEqual(expected.filter(key => !String(table[key]).trim()), [], `${file}: empty strings`);
    }
});
