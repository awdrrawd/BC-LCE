import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../src/features/hotfix/bcx-seeing-whitelist.js', import.meta.url), 'utf8')
    .replace(/^import .*$/gm, '').replace('export function', 'function');

// 依 priority 由高到低串接，模擬 ModSDK
function run({ count, offset, whitelist = [], enabled = true, mode = 'whitelist' }) {
    const room = Array.from({ length: count }, (_, i) => i + 1);
    const hooks = [];
    const context = vm.createContext({
        createHook: (_label, gate) => (_name, priority, callback) => hooks.push({ priority, callback: (args, next) => gate() ? callback(args, next) : next(args) }),
        getFeature: key => key === 'bcxSeeingWhitelistEnabled' ? enabled : mode,
        Player: 1,
        ChatRoomCharacter: room,
        ChatRoomCharacterViewIsActive: () => true,
        ChatRoomCharacter: room,
        Player: 1,
    });
    vm.runInContext(`${source}; installBcxSeeingWhitelistHotfix();`, context);
    // BCX alt_seeing_whitelist 的現行行為（priority 0）
    hooks.push({ priority: 0, callback: (args, next) => {
        next(args);
        if (context.ChatRoomCharacterViewCharacterCount === 1) context.ChatRoomCharacterDrawlist = [1];
        const list = context.ChatRoomCharacterDrawlist;
        for (const c of whitelist) if (!list.includes(c)) list.push(c);
        list.sort((a, b) => a - b);
        context.ChatRoomCharacterViewCharacterCount = list.length;
    } });
    const vanilla = () => {
        const list = count <= 10 ? room.slice() : offset ? room.slice(10 - count) : room.slice(0, 10);
        context.ChatRoomCharacterDrawlist = list;
        context.ChatRoomCharacterViewCharacterCount = list.length;
        context.ChatRoomCharacterViewCharacterCountTotal = count;
    };
    hooks.sort((a, b) => b.priority - a.priority);
    hooks.reduceRight((next, hook) => args => hook.callback(args, next), vanilla)([]);
    assert.equal(context.ChatRoomCharacterViewCharacterCount, context.ChatRoomCharacterDrawlist.length);
    return Array.from(context.ChatRoomCharacterDrawlist);
}

test('白名單優先：11 人時第 2 頁是第 11 人加白名單成員', () => {
    assert.deepEqual(run({ count: 11, offset: 10 }), [11]);
    assert.deepEqual(run({ count: 11, offset: 10, whitelist: [2] }), [2, 11]);
    assert.deepEqual(run({ count: 11, offset: 10, whitelist: [11] }), [11]);
    assert.deepEqual(run({ count: 11, offset: 10, enabled: false }), [1]);
});

test('白名單優先：12 人以上同 BCX', () => {
    for (const options of [{ count: 12, offset: 10, whitelist: [1] }, { count: 20, offset: 10, whitelist: [1] }, { count: 11, offset: 0, whitelist: [11] }]) {
        assert.deepEqual(run(options), run({ ...options, enabled: false }));
    }
});

test('所有人：只保留本頁', () => {
    assert.deepEqual(run({ count: 11, offset: 10, whitelist: [2], mode: 'all' }), [11]);
    assert.deepEqual(run({ count: 12, offset: 10, whitelist: [1], mode: 'all' }), [11, 12]);
    assert.equal(run({ count: 11, offset: 0, whitelist: [11], mode: 'all' }).length, 10);
});

test('10 人以下保留 BCX 原行為', () => {
    assert.deepEqual(run({ count: 3, offset: 0, whitelist: [2] }), [1, 2, 3]);
});
