import test from 'node:test';
import assert from 'node:assert/strict';
import { runtime, Element } from './helpers/runtime.mjs';

const tick = () => new Promise(resolve => setImmediate(resolve));

function memoryStorage(data = new Map()) {
    return {
        get length() { return data.size; },
        key: i => [...data.keys()][i] ?? null,
        getItem: k => data.get(k) ?? null,
        setItem: (k, v) => { data.set(k, String(v)); },
        removeItem: k => { data.delete(k); },
    };
}

test('IM keeps one copy of each message across consecutive beeps', async () => {
    let stored = { 2: { historyRaw: [{ message: 'old', authorId: 2, author: 'friend', createdAt: 1 }] } };
    let reads = 0;
    const rt = runtime({
        globals: { Player: { MemberNumber: 1, AccountName: 'Alice', FriendNames: new Map() }, CharacterNickname: () => 'Alice' },
        mocks: {
            idb: { openDB: async () => ({ get: async () => { reads++; return structuredClone(stored); }, put: async (_, value) => { stored = structuredClone(value); } }) },
            'src/features/chat/chat-augments.js': { processChatAugmentsForLine() {} },
        },
        append: { 'src/features/messenger/index.js': 'export const inspect = id => friendMessages.get(id);' },
    });
    (await rt.load('src/core/feature-settings.js')).setFeature('instantMessenger', true);
    const im = await rt.load('src/features/messenger/index.js');
    await im.installInstantMessenger();
    const receive = rt.hooks.get('ServerAccountBeep');
    for (const text of ['one', 'two']) { receive([{ Message: text, MemberNumber: 2 }], () => {}); await tick(); }
    assert.equal(reads, 1);
    assert.equal(im.inspect(2).history.querySelectorAll('.lce-msg').length, 3);
    assert.deepEqual(Array.from(stored[2].historyRaw, h => h.message), ['old', 'one', 'two']);
});

test('layering overrides are restored onto the already loaded appearance at install', async () => {
    const item = { Property: {} };
    const Player = {
        IsPlayer: () => true, Appearance: [item],
        ExtensionSettings: { WCEOverrides: JSON.stringify({ Hide: { Cloth: ['Bra'] } }) },
    };
    let refreshed = 0;
    const rt = runtime({
        globals: { Player, InventoryGet: (_, group) => (group === 'Cloth' ? item : null),
            LZString: { decompressFromUTF16: v => v, compressToUTF16: v => v }, CharacterRefresh: () => { refreshed++; } },
        mocks: {
            'src/core/feature-settings.js': { getFeature: () => true },
            'src/core/wce-compat.js': { isWceFeatureEnabled: () => false, shouldLceHandle: () => true },
            'src/core/util.js': { injectStyle() {}, removeStyle() {} },
        },
    });
    (await rt.load('src/features/wardrobe/layering-hide.js')).installLayeringHide();
    assert.deepEqual(Array.from(item.Property.wceOverrideHide), ['Bra']);
    assert.equal(refreshed, 1);
});

test('one tab saving does not revert global settings changed in another tab', async () => {
    const storage = memoryStorage();
    const tab = async () => {
        const rt = runtime({ globals: { localStorage: storage } });
        const settings = await rt.load('src/core/feature-settings.js');
        settings.initGlobalFeatures();
        return { settings, login: await rt.load('src/loginpage/state.js') };
    };
    const first = await tab(), second = await tab();
    first.settings.setFeature('verticalLogin', !first.settings.getFeature('verticalLogin'));
    const chosen = first.settings.getFeature('verticalLogin');
    first.login.S.settings.showAvatar = false; first.login.saveSettings();
    second.settings.saveFeatureSettings();
    second.login.S.settings.showName = false; second.login.saveSettings();
    const root = JSON.parse(storage.getItem('lce_settings'));
    assert.equal(root.features.verticalLogin, chosen);
    assert.equal(root.showAvatar, false);
    assert.equal(root.showName, false);
});

test('a note cannot be saved while loading or after a failed read', async () => {
    for (const read of [() => new Promise(() => {}), async () => { throw Error('read failed'); }]) {
        const writes = [], input = new Element('textarea');
        let open;
        const rt = runtime({
            globals: { InformationSheetSelection: { MemberNumber: 2 }, MouseIn: x => x === 1720,
                OnlineProfile: { IDs: {} }, ElementWrap: () => ({ after() {}, setAttribute() {}, removeAttribute() {} }),
                ElementButton: { Create: (_, click) => { open = click; } },
                ElementCreateTextArea: id => { input.id = id; rt.document.body.append(input); } },
            mocks: {
                idb: { openDB: async () => ({ get: read, put: async (...args) => writes.push(args) }) },
                'src/ui/chat/notification.js': { lceChatNotify() {} },
            },
        });
        (await rt.load('src/core/feature-settings.js')).setFeature('pastProfiles', true);
        await (await rt.load('src/features/social/past-profiles.js')).installPastProfiles();
        await rt.hooks.get('OnlineProfileLoad')([], async () => {});
        open();
        await tick();
        rt.hooks.get('OnlineProfileClick')([], () => {});
        await tick();
        assert.equal(writes.length, 0);
    }
});

test('a queued character that stops being drawn does not block the others', async () => {
    let now = 0, builds = [];
    const [a, b, c] = ['a', 'b', 'c'].map(id => ({ id, Canvas: {}, CanvasBlink: {}, MustDraw: true }));
    const rt = runtime({
        globals: { CurrentScreen: 'ChatRoom', CurrentCharacter: null, Player: {}, ChatRoomCharacter: [a, b, c], performance: { now: () => now } },
        mocks: { 'src/core/feature-settings.js': { getFeature: () => true } },
    });
    (await rt.load('src/features/performance/character-load.js')).installCharacterLoadPerformance();
    const draw = x => rt.hooks.get('DrawCharacter')([x], () => {
        rt.hooks.get('CharacterLoadCanvas')([x], () => builds.push(x.id));
        x.MustDraw = false;
    });
    draw(a); draw(b);            // b is now at the head of the queue and is never drawn again
    now = 1000; draw(c);
    assert.deepEqual(builds, ['a', 'c']);
    assert.equal(b.MustDraw, true);
});

test('another user\'s nonce does not remove our pending message', async () => {
    const rt = runtime({ globals: { Player: { MemberNumber: 1 } }, mocks: { 'src/core/wce-compat.js': { shouldLceHandle: () => true } } });
    let lookups = 0;
    (await rt.load('src/features/chat/pending-messages.js')).installPendingMessages();
    rt.document.querySelector = () => { lookups++; return null; };
    const receive = Sender => rt.hooks.get('ChatRoomMessage')([{ Sender, Content: 'hi', Type: 'Chat', Dictionary: [{ Tag: 'lce_nonce', Text: 1 }] }], () => {});
    receive(2); assert.equal(lookups, 0);
    receive(1); assert.equal(lookups, 1);
});

test('a corrupt account list is neither overwritten nor copied elsewhere', async () => {
    const data = new Map();
    const rt = runtime({ globals: { localStorage: memoryStorage(data) },
        mocks: { idb: { openDB: async () => ({}) }, 'src/storage/credentials.js': { encryptPassword: async () => 'cipher', decryptPassword: async () => '', getCryptoKey: async () => null } } });
    const { ACCT_KEY } = await rt.load('src/core/constants.js');
    data.set(ACCT_KEY, '[{"accountName":"A"');
    const accounts = await rt.load('src/storage/accounts.js');
    accounts.removeAccount('B');
    await assert.rejects(accounts.addOrUpdateAccount('B', 'pw'), error => error.code === 'account_list_corrupt');
    assert.deepEqual([...data], [[ACCT_KEY, '[{"accountName":"A"']]);
});

test('auto prune recounts after messages are cleared by someone else', async () => {
    let notify;
    const rt = runtime({
        globals: { MutationObserver: class { constructor(cb) { notify = cb; } observe() {} disconnect() {} }, Node: { ELEMENT_NODE: 1, TEXT_NODE: 3 } },
        mocks: { 'src/core/feature-settings.js': { getFeature: k => k === 'autoPruneMessagesEnabled', getBarFeature: k => (k === 'autoPruneMessages' ? 500 : 50) } },
    });
    const log = rt.document.createElement('div'); log.id = 'TextAreaChatLog'; rt.document.body.append(log);
    const make = (className = 'ChatMessage') => { const el = rt.document.createElement('div'); el.className = className; return el; };
    const messages = Array.from({ length: 500 }, () => make());
    log.append(...messages, make('chat-room-sep-last'));
    (await rt.load('src/features/performance/chat-capacity.js')).installChatCapacity();
    const removed = messages.slice(0, 200); for (const m of removed) m.remove();
    notify([{ addedNodes: [], removedNodes: removed }]);
    const added = make(); log.append(added);
    notify([{ addedNodes: [added], removedNodes: [] }]);
    assert.equal(log.querySelectorAll('.ChatMessage').length, 301);
});
