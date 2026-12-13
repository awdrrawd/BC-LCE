import test from 'node:test';
import assert from 'node:assert/strict';
import { runtime, Element } from './helpers/runtime.mjs';

const plain = v => JSON.parse(JSON.stringify(v));   // vm 內建立的物件原型不同，比對前先轉成本地物件

// 插件查詢：走原廠 ModSdkModsQuery / ModSdkModsReply（與 /versions 相同的協定）
async function setup({ inRoom = true, self = 1, mods } = {}) {
    const sent = [], timers = [], handlers = new Set();
    const win = new Element('window'); win.location = { href: 'https://example.com/R/' };
    if (mods) win.bcModSdk = { getModsInfo: () => mods };
    const rt = runtime({
        globals: {
            window: win,
            Player: { MemberNumber: self },
            ServerPlayerIsInChatRoom: () => inRoom,
            ChatRoomCharacter: [{ MemberNumber: 2 }],
            ServerSocket: { on: (_e, fn) => handlers.add(fn), off: (_e, fn) => handlers.delete(fn) },
            ServerSend: (event, data) => sent.push([event, data]),
            CommonGenerateUniqueID: () => 'rid-1',
            setTimeout: fn => { timers.push(fn); return timers.length; },
            clearTimeout() {},
        },
    });
    const mod = await rt.load('src/features/social/addon-query.js');
    const reply = (payload, sender = 2) => { for (const h of [...handlers]) h({ Type: 'Hidden', Content: 'ModSdkModsReply', Sender: sender, Dictionary: [{ Tag: 'ModSdkModsReplyPayload', ...payload }] }); };
    return { mod, sent, timers, handlers, reply };
}

test('querying another player sends a targeted ModSdkModsQuery and resolves with the cleaned list', async () => {
    const { mod, sent, handlers, reply } = await setup();
    const p = mod.queryAddons({ MemberNumber: 2 });
    assert.equal(sent.length, 1);
    const [event, data] = sent[0];
    assert.equal(event, 'ChatRoomChat');
    assert.deepEqual([data.Content, data.Type, data.Target], ['ModSdkModsQuery', 'Hidden', 2]);
    assert.equal(data.Dictionary[0].RequestId, 'rid-1');
    reply({ RequestId: 'other', Status: 'ok', ModsJson: '[]' });   // 別人的請求編號：忽略
    reply({ RequestId: 'rid-1', Status: 'ok', ModsJson: JSON.stringify([
        { name: 'LCE', version: '1.0', repository: 'https://github.com/x/y' },
        { name: 'Evil', version: 2, repository: 'javascript:alert(1)' },
        { version: '0' },
    ]) });
    const r = await p;
    assert.equal(r.status, 'ok');
    assert.deepEqual(plain(r.mods), [
        { name: 'LCE', version: '1.0', repository: 'https://github.com/x/y' },
        { name: 'Evil', version: '2', repository: null },
    ]);
    assert.equal(handlers.size, 0, 'socket listener removed');
});

test('replies from other senders are ignored; declined / error / bad JSON are reported, never shown as an empty list', async () => {
    for (const [payload, status] of [
        [{ Status: 'declined' }, 'declined'],
        [{ Status: 'error' }, 'error'],
        [{ Status: 'ok', ModsJson: '{oops' }, 'error'],
        [{ Status: 'ok', ModsJson: '{"a":1}' }, 'error'],
    ]) {
        const { mod, handlers, reply } = await setup();
        const p = mod.queryAddons({ MemberNumber: 2 });
        reply({ RequestId: 'rid-1', Status: 'ok', ModsJson: '[]' }, 99);
        assert.equal(handlers.size, 1);
        reply({ RequestId: 'rid-1', ...payload });
        assert.equal((await p).status, status);
    }
});

test('no reply within the timeout resolves as timeout and removes the listener', async () => {
    const { mod, timers, handlers } = await setup();
    const p = mod.queryAddons({ MemberNumber: 2 });
    timers[0]();
    assert.equal((await p).status, 'timeout');
    assert.equal(handlers.size, 0);
});

test('someone outside the current chat room is reported without sending anything', async () => {
    const { mod, sent } = await setup();
    assert.equal((await mod.queryAddons({ MemberNumber: 3 })).status, 'not-in-room');
    const out = await setup({ inRoom: false });
    assert.equal((await out.mod.queryAddons({ MemberNumber: 2 })).status, 'not-in-room');
    assert.equal(sent.length + out.sent.length, 0);
});

test('looking at yourself reads the local mod list and sends nothing', async () => {
    const { mod, sent } = await setup({ mods: [{ name: 'Me', version: '1' }] });
    const r = await mod.queryAddons({ MemberNumber: 1 });
    assert.deepEqual(plain(r), { status: 'ok', mods: [{ name: 'Me', version: '1', repository: null }] });
    assert.equal(sent.length, 0);
});
