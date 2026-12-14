import test from 'node:test';
import assert from 'node:assert/strict';
import { runtime } from './helpers/runtime.mjs';

// /lce 說明：每個指令一顆按鈕。曾因 chatButton 未定義而整個指令報 ReferenceError。
test('/lce prints one clickable button per command without throwing', async () => {
    const registered = [], shown = [];
    const rt = runtime({
        globals: {
            Commands: [], CommandCombine: list => registered.push(...list),
            setTimeout: fn => { fn(); return 1; },
        },
        mocks: {
            'src/ui/chat/notification.js': { lceChatNotify: node => { shown.push(node); } },
        },
    });
    const mod = await rt.load('src/commands/commander.js');
    mod.installCommander();
    const lce = registered.find(c => c.Tag === 'lce');
    assert.ok(lce, 'lce command registered');
    assert.doesNotThrow(() => lce.Action('', '/lce', []));
    const wrap = shown.at(-1);
    const buttons = wrap.querySelectorAll('button');
    assert.ok(buttons.length >= 5);
    assert.ok(buttons.some(b => b.textContent === '/versions'));
    assert.equal(buttons[0].className, 'lce-cmd-btn');
});

// 指定對象時查整個房間，而不是只查目前畫面上畫得出來的人（分頁／感官剝奪時 Drawlist 只是一部分）
test('/versions <id> finds players that are not in the drawn list', async () => {
    const lines = [], sent = [];
    const everyone = [{ MemberNumber: 1, Name: 'Me' }, { MemberNumber: 15, Name: 'Far' }];
    const rt = runtime({
        globals: {
            Commands: [], CommandCombine() {}, Player: { MemberNumber: 1 },
            ServerPlayerIsInChatRoom: () => true, ChatRoomCharacter: everyone,
            ChatRoomCharacterDrawlist: [everyone[0]], CharacterNickname: c => c.Name,
            ServerSend: (_e, d) => sent.push(d), ServerSocket: { on() {}, off() {} },
            setTimeout: () => 1, clearTimeout() {},
        },
        mocks: { 'src/ui/chat/notification.js': { lceChatNotify: n => { lines.push(n); } } },
    });
    const mod = await rt.load('src/commands/commander.js');
    mod.queryVersionsOf(15);
    assert.equal(sent.at(-1)?.Target, 15);
});
