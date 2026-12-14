import test from 'node:test';
import assert from 'node:assert/strict';
import { runtime, documentFixture, Element } from './helpers/runtime.mjs';

test('expression integration preserves WCE flag and uses pass-through hooks instead of patches', async () => {
    const wceFlag = () => true;
    const patches = [];
    const hooks = new Map();
    const rt = runtime({ globals: { bceAnimationEngineEnabled: wceFlag, addEventListener() {}, removeEventListener() {} },
        mocks: { 'src/modsdk.js': { default: {
            hookFunction: (name, priority, callback) => { hooks.set(name, callback); return () => {}; },
            patchFunction: name => patches.push(name),
        } } } });
    const expressions = await rt.load('src/features/expressions/index.js');
    expressions.installExpressions();
    assert.equal(rt.context.bceAnimationEngineEnabled, wceFlag);
    assert.deepEqual(patches, []);
    for (const name of ['TimerInventoryRemove', 'ValidationSanitizeProperties']) {
        const args = [{ IsPlayer: () => true }, { Property: { Expression: 'Happy' } }];
        assert.equal(hooks.get(name)(args, received => { assert.equal(received, args); return 42; }), 42);
    }
});

test('post-login WCE wait continues immediately, on readiness, or at the 3 second deadline', async () => {
    for (const readyAt of [0, 750, Infinity]) {
        let now = 0;
        const pending = [];
        const player = {};
        const rt = runtime({ globals: {
            Player: player, FBC_VERSION: '6.3.19', fbcSettingValue: () => false,
            Date: { now: () => now },
            setTimeout: (callback, delay) => { pending.push({ callback, delay }); return 1; },
        } });
        if (readyAt === 0) player.FBC = '6.3.19';
        const compat = await rt.load('src/core/wce-compat.js');
        const result = compat.waitForWceReady();
        while (pending.length) {
            const { callback, delay } = pending.shift();
            now += delay;
            assert.ok(now <= 3000);
            if (now >= readyAt) player.FBC = '6.3.19';
            callback();
        }
        assert.equal(await result, readyAt !== Infinity);
        assert.equal(now, Math.min(readyAt, 3000));
    }
});

test('cache controls yield dynamically to WCE and cancel a waiting automatic clear', async () => {
    const wce = { manualCacheClear: true, automateCacheClear: true };
    let interval, retry, refreshes = 0;
    const player = { FBC: '6.3.19', MemberNumber: 1, IsOnline: () => true };
    const rt = runtime({ globals: { Player: player, FBC_VERSION: '6.3.19', fbcSettingValue: key => wce[key],
        Character: [player], ChatRoomCharacter: [player], CurrentScreen: 'ChatRoom', CurrentCharacter: null,
        CharacterRefresh: () => refreshes++, CharacterDelete: () => assert.fail('player removed'),
        ChatRoomMenuButtons: ['Cut', 'clearCache', 'lceClearCache'],
        setInterval: callback => { interval = callback; return 1; }, setTimeout: callback => { retry = callback; return 2; } } });
    rt.document.hasFocus = () => true;
    const settings = await rt.load('src/core/feature-settings.js');
    settings.setFeature('manualCacheClear', true); settings.setFeature('automateCacheClear', true);
    const textures = await rt.load('src/features/performance/textures.js'); textures.installTexturePerformance();
    const build = rt.hooks.get('ChatRoomMenuBuild'); build([], () => {});
    assert.deepEqual(Array.from(rt.context.ChatRoomMenuButtons), ['Cut', 'clearCache']);
    interval(); assert.equal(refreshes, 0);
    wce.manualCacheClear = false; build([], () => {});
    assert.equal(rt.context.ChatRoomMenuButtons.filter(x => x === 'lceClearCache').length, 1);
    wce.automateCacheClear = false; interval(); assert.equal(refreshes, 1);
    rt.context.CurrentScreen = 'Preference'; interval(); assert.equal(typeof retry, 'function');
    wce.automateCacheClear = true; rt.context.CurrentScreen = 'ChatRoom'; retry(); assert.equal(refreshes, 1);
});

test('lceClearCache menu button uses the R132 Icons/Reset.png path', async () => {
    const rt = runtime({ globals: { Player: { FBC: '6.3.19' }, setInterval: () => 1 } });
    const textures = await rt.load('src/features/performance/textures.js'); textures.installTexturePerformance();
    const state = rt.hooks.get('ChatRoomMenuButtonVisualState')(['lceClearCache'], () => assert.fail('should not fall through'));
    assert.equal(state.image, 'Icons/Reset.png');
    let passed = false;
    rt.hooks.get('ChatRoomMenuButtonVisualState')(['Cut'], () => { passed = true; });
    assert.ok(passed);
});

test('whisper reset yields to WCE even if WCE takes ownership after the timer starts', async () => {
    let wceEnabled = false, callback, resets = 0;
    const rt = runtime({ globals: { Player: { FBC: '6.3.19' }, FBC_VERSION: '6.3.19',
        fbcSettingValue: key => key === 'whisperTargetFixes' && wceEnabled,
        ChatRoomTargetMemberNumber: 2, ChatRoomSetTarget: () => resets++,
        setTimeout: cb => { callback = cb; return 1; } } });
    const settings = await rt.load('src/core/feature-settings.js'); settings.setFeature('whisperTargetReset', true);
    const feature = await rt.load('src/features/chat/whisper-target.js'); feature.installWhisperTarget();
    rt.hooks.get('ChatRoomMessageDisplay')([{ Type: 'Action', Sender: 2, Content: 'ServerLeave' }], () => {});
    wceEnabled = true; callback(); assert.equal(resets, 0);
    wceEnabled = false;
    rt.hooks.get('ChatRoomMessageDisplay')([{ Type: 'Action', Sender: 2, Content: 'ServerLeave' }], () => {});
    callback(); assert.equal(resets, 1);
});

test('persistent whisper keeps target locked on send/reply, strips prefill on Esc, validates recipients, and preserves target on leave', async () => {
    let currentTarget = -1;
    let localMessages = [];
    let chatSendChatCalls = 0;
    let leaveTimerCallback = null;
    const inputChat = new Element('input');
    inputChat.id = 'InputChat';

    const otherElement = new Element('div');
    otherElement.id = 'OtherElement';

    const rt = runtime({ globals: {
        Player: { MemberNumber: 100 },
        CurrentScreen: 'ChatRoom',
        ChatRoomCharacter: [{ MemberNumber: 100 }, { MemberNumber: 200 }, { MemberNumber: 300 }],
        ChatRoomSetTarget: (num) => {
            currentTarget = num;
            rt.window.ChatRoomTargetMemberNumber = num;
            if (rt.context) rt.context.ChatRoomTargetMemberNumber = num;
        },
        ChatRoomMessageGetType: (id) => id === 'w1' ? 'Whisper' : 'Chat',
        ChatRoomMessageGetById: (id) => ({
            getAttribute: (attr) => attr === 'data-sender' ? '200' : attr === 'data-target' ? '100' : null
        }),
        ChatRoomSendLocal: (msg) => localMessages.push(msg),
        ChatRoomSendChat: () => { chatSendChatCalls++; },
        CommandChangeChatInputContent: (val) => { inputChat.value = val; },
        setTimeout: (cb) => { leaveTimerCallback = cb; return 1; },
        clearTimeout: () => { leaveTimerCallback = null; },
    } });
    rt.document.body.append(inputChat, otherElement);

    const settings = await rt.load('src/core/feature-settings.js');
    settings.setFeature('whisperTargetReset', true);
    settings.setFeature('persistentWhisper', true);
    const feature = await rt.load('src/features/chat/whisper-target.js');
    feature.installWhisperTarget();

    // 1. Reply to whisper locks target to sender
    rt.hooks.get('ChatRoomMessageSetReply')(['w1'], () => {});
    assert.equal(currentTarget, 200);

    // 2. Sending whisper keeps target locked
    rt.hooks.get('ChatRoomSendWhisper')([200, 'hello'], () => true);
    assert.equal(currentTarget, 200);

    // 3. NameClick recipient validation:
    // 3a. Clicking self must not lock target
    const selfMsgEl = new Element('div');
    selfMsgEl.dataset.sender = '100';
    const nameBtnSelf = new Element('span');
    selfMsgEl.append(nameBtnSelf);
    rt.hooks.get('ChatRoomMessageNameClick').call(nameBtnSelf, [], () => {});
    assert.equal(currentTarget, 200, 'Self click did not overwrite target');

    // 3b. Clicking absent member (not in ChatRoomCharacter) must not lock target
    const absentMsgEl = new Element('div');
    absentMsgEl.dataset.sender = '999';
    const nameBtnAbsent = new Element('span');
    absentMsgEl.append(nameBtnAbsent);
    rt.hooks.get('ChatRoomMessageNameClick').call(nameBtnAbsent, [], () => {});
    assert.equal(currentTarget, 200, 'Absent member click did not overwrite target');

    // 3c. Clicking another present member successfully locks target
    const presentMsgEl = new Element('div');
    presentMsgEl.dataset.sender = '300';
    const nameBtnPresent = new Element('span');
    presentMsgEl.append(nameBtnPresent);
    rt.hooks.get('ChatRoomMessageNameClick').call(nameBtnPresent, [], () => {});
    assert.equal(currentTarget, 300, 'Present member click locks target');

    // 4. Escape handling:
    // 4a. Escape on another element does NOT unlock target
    rt.document.dispatchEvent({ type: 'keydown', key: 'Escape', target: otherElement });
    assert.equal(currentTarget, 300, 'Escape outside InputChat does not clear target');

    // 4b. Escape on InputChat clears target AND strips /whisper N prefill while preserving message body
    inputChat.value = '/whisper 300 my important draft';
    rt.document.dispatchEvent({ type: 'keydown', key: 'Escape', target: inputChat });
    assert.equal(currentTarget, -1, 'Escape inside InputChat clears target');
    assert.equal(inputChat.value, 'my important draft', 'Prefilled /whisper prefix was stripped');

    // 4c. Escape on InputChat when no target is selected (e.g. replied to absent member) strips prefill and preserves draft
    inputChat.value = '/whisper 999 unselected draft';
    assert.equal(currentTarget, -1);
    rt.document.dispatchEvent({ type: 'keydown', key: 'Escape', target: inputChat });
    assert.equal(currentTarget, -1);
    assert.equal(inputChat.value, 'unselected draft', 'Prefilled /whisper prefix was stripped without selected target');

    // 5. Command /p and /public:
    // Relock target first
    rt.hooks.get('ChatRoomSendWhisper')([200, 'hello'], () => true);
    assert.equal(currentTarget, 200);

    // 5a. /p standalone returns to public and clears the command from InputChat
    inputChat.value = '/p';
    const handledP = rt.hooks.get('CommandParse')(['/p'], () => false);
    assert.equal(handledP, true);
    assert.equal(currentTarget, -1);
    assert.equal(inputChat.value, '', 'Standalone /p command is cleared from InputChat');

    // 5b. /public with text unlocks target and returns message body without calling ChatRoomSendChat
    rt.hooks.get('ChatRoomSendWhisper')([200, 'hello'], () => true);
    assert.equal(currentTarget, 200);
    inputChat.value = '/public Hello room!';
    chatSendChatCalls = 0;
    const handledPublicText = rt.hooks.get('CommandParse')(['/public Hello room!'], () => false);
    assert.equal(handledPublicText, 'Hello room!');
    assert.equal(currentTarget, -1);
    assert.equal(chatSendChatCalls, 0, 'CommandParse hook does not recursively call ChatRoomSendChat');

    // 6. Absent-target hint:
    // When target is absent, BC returns 'target-gone' and hook sends local warning hint
    localMessages = [];
    const absentResult = rt.hooks.get('ChatRoomSendWhisper')([999, 'hello'], () => 'target-gone');
    assert.equal(absentResult, 'target-gone');
    assert.ok(localMessages.some(m => m.includes('whisper_absent_hint')), 'Absent target hint displayed on target-gone');

    // 7. Leave timer precedence:
    // When persistentWhisper is ON, partner leaving does not start clear timer, target remains preserved
    rt.hooks.get('ChatRoomSendWhisper')([200, 'hello'], () => true);
    assert.equal(currentTarget, 200);
    leaveTimerCallback = null;
    rt.hooks.get('ChatRoomMessageDisplay')([{ Type: 'Action', Sender: 200, Content: 'ServerLeave' }], () => {});
    assert.equal(leaveTimerCallback, null, 'Persistent mode does not schedule leave clear timer');
    assert.equal(currentTarget, 200, 'Target remains locked in persistent mode after partner leaves');

    // 8. Disabled mode: when persistentWhisper is FALSE, whisper reply and send do NOT lock target
    settings.setFeature('persistentWhisper', false);
    currentTarget = -1;
    rt.hooks.get('ChatRoomMessageSetReply')(['w1'], () => {});
    assert.equal(currentTarget, -1, 'Disabled mode does not lock on reply');
    rt.hooks.get('ChatRoomSendWhisper')([200, 'hello'], () => true);
    assert.equal(currentTarget, -1, 'Disabled mode does not lock on send');
});

test('hook registration exposes failures and clears them after successful retry', async () => {
    let fail = true;
    const rt = runtime({ mocks: { 'src/modsdk.js': { default: { hookFunction() {
        if (fail) throw Error('missing target'); return () => {};
    } } } } });
    const { createHook } = await rt.load('src/core/hooks.js');
    const hook = createHook('test');
    assert.equal(typeof hook('Missing', 1, () => {}), 'function');
    assert.equal(hook.getFailures()[0].name, 'Missing');
    fail = false; hook('Missing', 1, () => {}); assert.equal(hook.getFailures().length, 0);
});

test('IM history read failure blocks writes and can retry without erasing saved history', async () => {
    let fail = true, writes = 0;
    const rt = runtime({ mocks: { idb: { openDB: async () => ({
        get: async () => { if (fail) throw Error('read failed'); return { saved: true }; },
        put: async () => { writes++; },
    }) } } });
    const { createHistoryRepository } = await rt.load('src/features/messenger/history.js');
    const repo = createHistoryRepository(() => 'alice');
    await assert.rejects(repo.restore(() => assert.fail('must not render empty history')), /read failed/);
    assert.equal(await repo.save({}), false); assert.equal(writes, 0);
    fail = false; let restored;
    await repo.restore(value => { restored = value; }); assert.equal(restored.saved, true);
    assert.equal(await repo.save(restored), true); assert.equal(writes, 1);
});

test('IM history is isolated when the account changes during restore or save', async () => {
    let account = 'alice';
    let releaseOpen;
    const writes = [];
    const rt = runtime({ mocks: { idb: { openDB: () => new Promise(resolve => {
        releaseOpen = () => resolve({
            get: async () => ({ old: true }),
            put: async (store, value, key) => writes.push({ value, key }),
        });
    }) } } });
    const { createHistoryRepository } = await rt.load('src/features/messenger/history.js');
    const repo = createHistoryRepository(() => account);
    const restore = repo.restore(() => assert.fail('stale account must not render history'));
    account = 'bob';
    releaseOpen();
    assert.equal(await restore, false);
    assert.equal(await repo.save({ wrong: true }), false);
    account = 'alice';
    const fresh = repo.restore(value => assert.deepEqual(value, { old: true }));
    // The repository is already opening the same DB promise; release it only once.
    await fresh;
    assert.equal(await repo.save({ ok: true }), true);
    assert.deepEqual(writes[0], { value: { ok: true }, key: 'im-alice' });
});

test('settings keep applied values and report persistence failures only to the console', async () => {
    const warnings = [];
    const rt = runtime({ globals: {
        Player: { AccountName: 'Alice', ExtensionSettings: {} },
        LZString: { compressToBase64: value => value },
        ServerPlayerExtensionSettingsSync() {},
        console: { warn: (...args) => warnings.push(args) },
    } });
    const settings = await rt.load('src/core/feature-settings.js');
    settings.initGlobalFeatures();
    settings.setFeature('themeMainColor', '#123456');
    warnings.length = 0;
    rt.context.localStorage.setItem = () => { throw Error('quota'); };
    assert.equal(settings.setFeature('themeMainColor', '#654321'), false);
    assert.equal(settings.getFeature('themeMainColor'), '#654321');
    assert.ok(warnings.length > 0);
});

test('settings report local persistence and action failures instead of success', async () => {
    const rt = runtime({ globals: { LogAdd() { throw Error('denied'); } } });
    const settings = await rt.load('src/core/feature-settings.js'); settings.initGlobalFeatures();
    assert.equal(settings.runSettingAction('grantWardrobe'), false);
    rt.context.localStorage.setItem = () => { throw Error('quota'); };
    assert.equal(settings.setFeature('themeMainColor', '#123456'), false);
    assert.equal(settings.getFeature('themeMainColor'), '#123456'); // Applied in memory, not falsely rolled back.
});

test('pose selection also resolves conflicts below the highest priority', async () => {
    const { resolvePoseConflicts } = await runtime().load('src/features/expressions/calculations.js');
    const result = resolvePoseConflicts({ BodyUpper: { Priority: 3, Id: 3 },
        BodyLower: { Priority: 2, Id: 2 }, BodyAddon: { Priority: 1, Id: 1 } },
        { BodyUpper: { Conflicts: ['BodyFull'] }, BodyLower: { Conflicts: ['BodyFull', 'BodyAddon'] } });
    assert.deepEqual(Object.keys(result), ['BodyUpper', 'BodyLower']);
});

test('pose conflicts prefer priority, then newest ID, without mutating selection', async () => {
    const { resolvePoseConflicts } = await runtime().load('src/features/expressions/calculations.js');
    const categories = { BodyFull: { Conflicts: ['BodyUpper', 'BodyLower'] },
        BodyUpper: { Conflicts: ['BodyFull'] }, BodyLower: { Conflicts: ['BodyFull'] } };
    const original = { BodyFull: { Priority: 2, Id: 1 }, BodyUpper: { Priority: 1, Id: 9 }, BodyLower: { Priority: 1, Id: 10 } };
    assert.deepEqual(Object.keys(resolvePoseConflicts(original, categories)), ['BodyFull']);
    assert.equal(Object.keys(original).length, 3);
    const tied = { ...original, BodyUpper: { Priority: 2, Id: 9 } };
    assert.deepEqual(Object.keys(resolvePoseConflicts(tied, categories)), ['BodyUpper', 'BodyLower']);
    assert.deepEqual(Object.keys(resolvePoseConflicts({}, categories)), []);
    const custom = { Custom: { Priority: 3, Id: 1 } };
    assert.deepEqual(Object.keys(resolvePoseConflicts(custom, categories)), ['Custom']);
});

test('expression timeline handles boundaries, zero steps and indefinite holds consistently', async () => {
    const { activeStepIndex, isEventActive } = await runtime().load('src/features/expressions/calculations.js');
    const steps = [{ Duration: 0 }, { Duration: 100 }, { Duration: 200 }, { Duration: -1 }];
    assert.equal(activeStepIndex(steps, 0), 1);
    assert.equal(activeStepIndex(steps, 99), 1);
    assert.equal(activeStepIndex(steps, 100), 2);
    assert.equal(activeStepIndex(steps, 300), 3);
    assert.equal(activeStepIndex(steps, 999999), 3);
    assert.equal(activeStepIndex(steps.slice(0, 3), 300), -1);
    assert.equal(activeStepIndex([], 0), -1);
    assert.equal(isEventActive({ At: 100, Until: 200 }, 199), true);
    assert.equal(isEventActive({ At: 100, Until: 200 }, 200), false);
    assert.equal(isEventActive({ At: 100, Until: 99 }, 999999), true);
});

test('expression events isolate templates, mirror eyes and preserve timing and explicit priorities', async () => {
    const { prepareExpressionEvent } = await runtime().load('src/features/expressions/calculations.js');
    let id = 0;
    const source = { Type: 'Activity', Duration: 1000, Priority: 0,
        Expression: { Eyes: [{ Expression: 'Closed', Priority: 0 }] }, Poses: [{ Pose: 'Kneel' }] };
    const event = prepareExpressionEvent(source, 500, () => ++id);
    assert.equal(event.At, 500); assert.equal(event.Until, 1500); assert.equal(event.Priority, 0);
    assert.equal(event.Expression.Eyes2[0].Expression, 'Closed');
    assert.equal(event.Expression.Eyes[0].Duration, 1000); assert.equal(event.Expression.Eyes[0].Priority, 0);
    assert.equal(event.Poses[0].Priority, 1);
    assert.equal(new Set([event.Id, event.Expression.Eyes[0].Id, event.Expression.Eyes2[0].Id, event.Poses[0].Id]).size, 4);
    event.Expression.Eyes2[0].Expression = 'Open';
    assert.equal(event.Expression.Eyes[0].Expression, 'Closed');
    assert.equal(source.Expression.Eyes2, undefined); assert.equal(source.Expression.Eyes[0].Id, undefined);
    for (const patch of [{ SingleEye: true }, { Type: 'ManualOverride' }, { Type: 'AutomatedByArousal' }]) {
        const single = prepareExpressionEvent({ ...source, ...patch, Duration: -1 }, 500, () => ++id);
        assert.equal(single.Expression.Eyes2, undefined); assert.equal(single.Expression.Eyes[0].Duration, -1);
    }
});

test('transform completion ignores child events, runs once, and supports timeout and cancellation', async () => {
    const timers = new Map(); let id = 0, completed = 0;
    const rt = runtime({ globals: { setTimeout: callback => { timers.set(++id, callback); return id; },
        clearTimeout: key => timers.delete(key) } });
    const { finishTransform } = await rt.load('src/ui/transition.js');
    const track = new Element('div'); const child = new Element('div');
    finishTransform(track, () => completed++);
    track.dispatchEvent({ type: 'transitionend', target: child, propertyName: 'transform' });
    track.dispatchEvent({ type: 'transitionend', target: track, propertyName: 'opacity' });
    assert.equal(completed, 0);
    track.dispatchEvent({ type: 'transitionend', target: track, propertyName: 'transform' });
    assert.equal(completed, 1); assert.equal(timers.size, 0);
    track.dispatchEvent({ type: 'transitioncancel', target: track, propertyName: 'transform' });
    assert.equal(completed, 1);
    finishTransform(track, () => completed++); [...timers.values()][0]();
    assert.equal(completed, 2); assert.equal(timers.size, 0);
    const cancel = finishTransform(track, () => completed++); const late = [...timers.values()][0];
    cancel(); late(); assert.equal(completed, 2); assert.equal(timers.size, 0);
});

test('room cards render text safely and resolve replaced native join buttons at click time', async () => {
    const document = documentFixture(true);
    let oldClicks = 0, newClicks = 0, fallback = 0;
    const rt = runtime({ globals: { document, ChatSearchClickRoom: () => { fallback++; } },
        mocks: { 'src/features/vertical/relations.js': { getRoomRelations: () => [] } } });
    const old = document.createElement('button'); old.id = 'chat-search-room-join-button-7'; old.click = () => { oldClicks++; };
    document.body.append(old);
    const view = await rt.load('src/features/vertical/room-view.js');
    const card = view.buildRoomCard({ Order: 7, Name: '<img src=x>', Description: '<b>room</b>', CanJoin: true });
    assert.equal(card.querySelector('.lce-csh-card-name').textContent, '<img src=x>');
    assert.equal(card.querySelector('img'), null);
    old.remove();
    const replacement = document.createElement('button'); replacement.id = old.id; replacement.click = () => { newClicks++; };
    document.body.append(replacement);
    card.dispatchEvent({ type: 'click' }); assert.equal(oldClicks, 0); assert.equal(newClicks, 1);
    replacement.remove(); card.dispatchEvent({ type: 'click' }); assert.equal(fallback, 1);
    card.querySelector('.lce-csh-card-info').dispatchEvent({ type: 'click', stopPropagation() {} });
    assert.ok(document.getElementById('lce-csh-info-backdrop'));
    view.cshCloseRoomInfo(); assert.equal(document.getElementById('lce-csh-info-backdrop'), null);
});

test('frame performance skips only game frames and restores canvas state after a drawing failure', async () => {
    let scheduled = 0;
    const ctx = { textAlign: 'original', textBaseline: 'alphabetic', font: '36px sans-serif' };
    const rt = runtime({ globals: { TimerLastTime: 100, requestAnimationFrame: () => { scheduled++; return 7; },
        CommonGetFont: () => '26px sans-serif', DrawText: () => { throw Error('draw failed'); } } });
    rt.window.MainCanvas = { getContext: () => ctx };
    const settings = await rt.load('src/core/feature-settings.js'); settings.initGlobalFeatures();
    const frames = await rt.load('src/features/performance/frames.js'); frames.installFramePerformance();
    settings.setFeature('lowFrameRateFpsEnabled', true);
    let runs = 0; const next = () => { runs++; return 'drawn'; };
    rt.hooks.get('GameRun')([110], next); assert.equal(runs, 0); assert.equal(scheduled, 1);
    assert.equal(rt.hooks.get('GameRun')([150], next), 'drawn');
    settings.setFeature('showFpsEnabled', true);
    rt.hooks.get('DrawProcess')([100], next); rt.hooks.get('DrawProcess')([120], next);
    assert.equal(ctx.textAlign, 'original'); assert.equal(ctx.textBaseline, 'alphabetic');
    assert.equal(ctx.font, '36px sans-serif');
    assert.equal(rt.hooks.get('DrawTextFit')(['50', 15, 12, 30], next), undefined);
    settings.setFeature('showFpsEnabled', false);
    assert.equal(rt.hooks.get('DrawTextFit')(['50', 15, 12, 30], next), 'drawn');
});

test('performance entry installs independent subsystems once and preserves cache API', async () => {
    let intervals = 0;
    const rt = runtime({ globals: { setInterval: () => ++intervals } });
    const entry = await rt.load('src/features/performance/index.js');
    const textures = await rt.load('src/features/performance/textures.js');
    entry.installPerformance(); const count = rt.hooks.size; entry.installPerformance();
    assert.equal(rt.hooks.size, count); assert.equal(intervals, 1);
    for (const name of ['GameRun', 'DrawProcess', 'ChatRoomSync', 'GLDrawLoad']) assert.ok(rt.hooks.has(name));
    assert.equal(entry.doClearCaches, textures.doClearCaches);
});

test('texture quality wraps the live GLDrawImageCache decoder once and defers to BC when disabled', async () => {
    const calls = [];
    const cache = { _decode: async (blob) => { calls.push(blob); return { width: 1, height: 1, texture: 't' }; } };
    const rt = runtime({ globals: { setInterval: () => 1, GLDrawImageCache: cache } });
    const entry = await rt.load('src/features/performance/index.js');
    entry.installPerformance();
    assert.equal(cache._lceDecodeWrapped, true);
    const wrapped = cache._decode;
    // 新快取（GLDrawResetCanvas → GLDrawLoad）建立後要重新包裝，且同一個實例不會重複包
    rt.hooks.get('GLDrawLoad')([], () => undefined);
    assert.equal(cache._decode, wrapped);
    assert.deepEqual(await cache._decode('blob'), { width: 1, height: 1, texture: 't' });
    assert.deepEqual(calls, ['blob']);
});

test('theme actions restore only theme keys and reject malformed snapshots atomically', async () => {
    const rt = runtime();
    const settings = await rt.load('src/core/feature-settings.js'); settings.initGlobalFeatures();
    settings.setFeature('themeEnabled', true);
    settings.setFeature('themeMainColor', '#123456'); settings.runSettingAction('saveThemeSlot');
    settings.setFeature('themeMainColor', '#abcdef'); settings.runSettingAction('loadThemeSlot');
    assert.equal(settings.getFeature('themeMainColor'), '#123456');
    settings.setFeature('themeSlots', [{ themeMainColor: '#654321', themeAccentColor: 123, animationEngine: true }, null, null]);
    assert.equal(settings.runSettingAction('loadThemeSlot'), false);
    assert.equal(settings.getFeature('themeMainColor'), '#123456');
    assert.equal(settings.getFeature('animationEngine'), false);
    settings.runSettingAction('resetTheme');
    assert.equal(settings.getFeature('themeMainColor'), '#202020');
    assert.equal(settings.getFeature('themeEnabled'), true);
});

test('animation settings preserve dependent features on initialization and disable them on manual shutdown', async () => {
    const player = { ArousalSettings: { AffectExpression: true } };
    const rt = runtime({ globals: { Player: player } });
    const { applyAnimationEngineSetting } = await rt.load('src/game/setting-effects.js');
    const draft = { autoArousalExpression: true, activityExpressions: true };
    applyAnimationEngineSetting(false, true, draft);
    assert.equal(draft.activityExpressions, true); assert.equal(draft.autoArousalExpression, true);
    applyAnimationEngineSetting(true, false, draft); assert.equal(player.ArousalSettings.AffectExpression, false);
    applyAnimationEngineSetting(false, false, draft);
    assert.equal(draft.activityExpressions, false); assert.equal(draft.autoArousalExpression, false);
    const absent = await runtime().load('src/game/setting-effects.js');
    assert.doesNotThrow(() => absent.applyAnimationEngineSetting(true, true, draft));
});

test('IM codec preserves interoperable metadata, shorthand and multiline text', async () => {
    const codec = await runtime().load('src/features/messenger/codec.js');
    for (const [input, text, type] of [
        ['hello\nworld', 'hello\nworld', 'Message'], ['/me waves', ' waves', 'Emote'],
        ["/me 's hat", "'s hat", 'Emote'], ['*waves', ' waves', 'Emote'],
        ['/action door opens', 'door opens', 'Action'], ['**door opens', 'door opens', 'Action'],
    ]) {
        const wire = codec.composeMessage(input, '#123456');
        const decoded = codec.decodeMessage(wire);
        assert.equal(decoded.messageText, text); assert.equal(decoded.messageType, type);
        assert.equal(decoded.messageColor, '#123456');
        assert.equal(wire, `${text}\n\n${JSON.stringify({ messageType: type, messageColor: '#123456' })}`);
        assert.equal(codec.stripBeepMetadata(wire), text.trimEnd());
    }
    for (const metadata of ['null', 'false', '{broken', '{"messageType":"unexpected","messageColor":{}}']) {
        const result = codec.decodeMessage(`hello\n${metadata}`);
        assert.equal(result.messageText, 'hello'); assert.equal(result.messageType, 'Message');
        assert.equal(result.messageColor, '#ffffff');
    }
});

test('IM message view renders untrusted names and text without HTML interpretation', async () => {
    const rt = runtime({ globals: { document: documentFixture(true) }, mocks: { idb: { openDB: async () => ({}) } }, append: { 'src/features/messenger/index.js': '\nexport { renderMessage };' } });
    const { renderMessage } = await rt.load('src/features/messenger/index.js');
    const base = { messageText: '<img src=x>', messageColor: '#123456', author: '<b>name</b>',
        sent: false, createdAt: new Date(0) };
    const normal = renderMessage({ ...base, messageType: 'Message' });
    assert.equal(normal.textContent, '<b>name</b>: <img src=x>'); assert.equal(normal.querySelector('img'), null);
    assert.equal(normal.querySelector('span').style.color, '#123456');
    assert.equal(renderMessage({ ...base, messageType: 'Action' }).textContent, '*<img src=x>*');
    assert.equal(renderMessage({ ...base, messageType: 'Emote' }).textContent, '*<b>name</b><img src=x>*');
});

test('chat pipeline processes only changed messages and rescans on enable or log replacement', async () => {
    const observers = []; let tick; let intervals = 0; let cleared = 0;
    class Observer {
        constructor(callback) { this.callback = callback; observers.push(this); }
        observe(root) { this.root = root; }
        disconnect() { this.disconnected = true; }
    }
    const rt = runtime({ globals: { MutationObserver: Observer,
        setInterval: callback => { tick = callback; return ++intervals; }, clearInterval: () => { cleared++; } } });
    const log = rt.document.createElement('div'); log.id = 'TextAreaChatLog'; rt.document.body.append(log);
    const old = rt.document.createElement('div'); old.className = 'ChatMessage'; log.append(old);
    const { registerChatProcessor } = await rt.load('src/ui/chat/pipeline.js');
    const seen = []; let enabled = true;
    const stop = registerChatProcessor({ selector: '.ChatMessage', enabled: () => enabled, process: node => seen.push(node) });
    assert.deepEqual(seen, [old]); seen.length = 0;
    tick(); tick(); assert.equal(seen.length, 0);
    const added = rt.document.createElement('div'); added.className = 'ChatMessage'; log.append(added);
    observers[0].callback([{ type: 'childList', target: log, addedNodes: [added, added] }]);
    assert.deepEqual(seen, [added]); seen.length = 0;
    enabled = false; tick();
    observers[0].callback([{ type: 'childList', target: added, addedNodes: [] }]); assert.equal(seen.length, 0);
    enabled = true; tick(); assert.deepEqual(seen, [old, added]); seen.length = 0;
    log.remove();
    const replacement = rt.document.createElement('div'); replacement.id = 'TextAreaChatLog';
    const restored = rt.document.createElement('div'); restored.className = 'ChatMessage'; replacement.append(restored);
    rt.document.body.append(replacement); tick(); assert.deepEqual(seen, [restored]);
    assert.equal(observers[0].disconnected, true);
    const stopSecond = registerChatProcessor({ selector: '.ChatMessage', enabled: () => true, process() {} });
    assert.equal(intervals, 1); stop(); assert.equal(cleared, 0);
    stopSecond(); assert.equal(cleared, 1); assert.equal(observers[1].disconnected, true);
});

test('pending chat messages are augmented after confirmation, without duplicate processing', async () => {
    let callback;
    const rt = runtime({ globals: { CurrentScreen: 'ChatRoom', ElementIsScrolledToEnd: () => false,
        MutationObserver: class { constructor(cb) { callback = cb; } observe() {} disconnect() {} } },
        mocks: { 'src/core/wce-compat.js': { shouldLceHandle: () => true } } });
    const log = rt.document.createElement('div'); log.id = 'TextAreaChatLog'; rt.document.body.append(log);
    const msg = rt.document.createElement('div'); msg.className = 'ChatMessage ChatMessageChat lce-pending';
    msg.append('https://example.com/page'); log.append(msg);
    const { installChatAugments } = await rt.load('src/features/chat/chat-augments.js'); installChatAugments();
    assert.equal(msg.getAttribute('data-lce-handled'), null); assert.equal(msg.querySelector('a'), null);
    msg.classList.remove('lce-pending'); callback([{ type: 'attributes', target: msg }]);
    const link = msg.querySelector('a'); assert.ok(link); assert.equal(msg.getAttribute('data-lce-handled'), 'true');
    callback([{ type: 'childList', target: msg, addedNodes: [link] }]);
    assert.equal(msg.querySelector('a'), link); assert.equal(msg.querySelectorAll('a').length, 1);
    msg.textContent = 'https://example.com/changed';
    callback([{ type: 'childList', target: msg, addedNodes: [...msg.childNodes] }]);
    assert.equal(msg.querySelector('a').href, 'https://example.com/changed');
});

test('room search shares native state, enforces gender restrictions and guards stale screens', async () => {
    const queries = [];
    const player = { ChatSearchSettings: { Space: '' }, GetGenders: () => ['F'] };
    const rt = runtime({ globals: { Player: player, ChatSearchSpace: 'X', CurrentScreen: 'ChatSearch',
        ChatSearchQuery: async query => { queries.push(query); } } });
    const search = await rt.load('src/game/room-search.js');
    assert.equal(search.getCurrentSpace(), 'X');
    assert.equal(await search.applySpace('', 'missing DOM'), false);
    const input = rt.document.createElement('input'); input.id = 'InputSearch'; rt.document.body.append(input);
    assert.equal(await search.applySpace(search.getToggleTargetSpace(), 'room name'), true);
    assert.equal(rt.context.ChatSearchSpace, ''); assert.equal(player.ChatSearchSettings.Space, '');
    player.GetGenders = () => ['M'];
    assert.equal(await search.applySpace('', 'restricted'), true);
    assert.equal(rt.context.ChatSearchSpace, 'X'); assert.equal(player.ChatSearchSettings.Space, 'X');
    assert.equal(await search.applySpace('invalid'), false);
    rt.context.CurrentScreen = 'ChatRoom';
    assert.equal(await search.applySpace('', 'late click'), false);
    assert.deepEqual(queries, ['room name', 'restricted']);
});

test('room search prefers the BC accessor and handles rejected queries', async () => {
    const rt = runtime({ globals: { ChatSearchSpace: 'X', ChatSearchGetSpace: () => '',
        CurrentScreen: 'ChatSearch', ChatSearchQuery: async () => { throw Error('offline'); } } });
    const search = await rt.load('src/game/room-search.js');
    assert.equal(search.getCurrentSpace(), '');
    const input = rt.document.createElement('input'); input.id = 'InputSearch'; rt.document.body.append(input);
    assert.equal(await search.applySpace('X'), false); assert.equal(rt.warnings.length, 1);
    const absent = await runtime().load('src/game/room-search.js');
    assert.equal(absent.getCurrentSpace(), 'X'); assert.equal(absent.playerHasMaleGender(), false);
});

test('horizontal region switching drives the native lobby radio and re-searches without keeping its own preference', async () => {
    const player = { ChatSearchSettings: { Space: 'X' }, ExtensionSettings: {}, GetGenders: () => ['F'] };
    const queries = [];
    let syncs = 0;
    const rt = runtime({ globals: { Player: player, ChatSearchSpace: 'X', CurrentScreen: 'ChatSearch',
        ChatSearchQuery: async q => { queries.push(q); }, ServerPlayerExtensionSettingsSync: () => { syncs++; } },
        append: { 'src/features/region-switch.js': '\nexport { switchZone };' } });
    const search = await rt.load('src/game/room-search.js');
    const region = await rt.load('src/features/region-switch.js');
    const input = rt.document.createElement('input'); input.id = 'InputSearch'; rt.document.body.append(input);
    // 原生大廳單選群組：點擊時 BC 自己寫入區域（這裡模擬）
    const clicked = [];
    const radios = ['', 'X'].map(value => {
        const b = rt.document.createElement('button'); b.setAttribute('role', 'radio'); b.setAttribute('value', value);
        b.click = () => { clicked.push(value); player.ChatSearchSettings.Space = rt.context.ChatSearchSpace = value; };
        return b;
    });
    const originalQuery = rt.document.querySelectorAll;
    rt.document.querySelectorAll = sel => /lobby-radio-group/.test(sel) ? radios : originalQuery.call(rt.document, sel);
    await search.applySpace(''); region.switchZone();
    assert.deepEqual(clicked, ['X']); assert.equal(rt.context.ChatSearchSpace, 'X');
    region.switchZone();
    assert.deepEqual(clicked, ['X', '']); assert.equal(rt.context.ChatSearchSpace, '');
    assert.equal(queries.length, 3);
    // 不再自己存偏好
    assert.equal(player.ExtensionSettings.RegionSwitch, undefined); assert.equal(syncs, 0);
});

test('chat markup treats quotes and HTML as text, preserves existing links, and is idempotent', async () => {
    const document = documentFixture(true);
    const rt = runtime({ globals: { document } });
    const { decorateChatText } = await rt.load('src/ui/chat/markup.js');
    const root = document.createElement('div');
    const payload = 'room" onmouseover="void(0)';
    root.append(document.createTextNode(`#${payload}# /help <img src=x>`));
    const existing = document.createElement('a'); existing.textContent = '#keep#'; root.append(existing);
    const find = key => key === 'help' ? { Description: '<b>plain</b>' } : null;
    decorateChatText(root, find); decorateChatText(root, find);
    const room = root.querySelector('.lceRoom');
    assert.equal(room.dataset.room, payload); assert.equal(room.getAttribute('onmouseover'), null);
    assert.equal(root.querySelectorAll('.lceRoom').length, 1);
    assert.equal(root.querySelector('.lceCmd').dataset.desc, '<b>plain</b>');
    assert.equal(existing.textContent, '#keep#'); assert.equal(root.querySelector('img'), null);
});

test('settings reject invalid keys atomically, normalize bars, and preserve account data before load', async () => {
    const player = { AccountName: 'Alice', ExtensionSettings: { LCE: 'untouched' } };
    const rt = runtime({ globals: { Player: player } });
    const settings = await rt.load('src/core/feature-settings.js');
    settings.initGlobalFeatures();
    assert.equal(settings.getFeature('friendOnlineNotifySound'), true);
    assert.equal(settings.setFeature('textureQualitySound', true), false);
    assert.equal(settings.setFeature('themeEnabled', 'false'), false);
    assert.equal(settings.updateSettings({ themeEnabled: true, nonexistent: true }), false);
    assert.equal(settings.getFeature('themeEnabled'), false);
    settings.setFeature('scrollMaxMessages', -999);
    const schema = await rt.load('src/core/settings-schema.js');
    assert.equal(settings.getFeature('scrollMaxMessages'), schema.DEFAULT_FEATURE_SETTINGS.scrollMaxMessages.min);
    assert.equal(player.ExtensionSettings.LCE, 'untouched');
    settings.setFeature('themeFontEnabled', true);
    assert.equal(rt.events.at(-1).detail.key, 'themeFontEnabled');
    assert.equal(rt.events.at(-1).detail.ownerKey, 'themeFont');
});

test('settings preview emits a complete batch once per owner and commits only when requested', async () => {
    const rt = runtime(); const settings = await rt.load('src/core/feature-settings.js'); settings.initGlobalFeatures();
    const { settingChangeAffects } = await rt.load('src/core/settings-values.js');
    let applies = 0;
    rt.window.addEventListener('lce-setting-changed', e => { if (settingChangeAffects(e, ['themeMainColor', 'themeAccentColor'])) applies++; });
    settings.updateSettings({ themeMainColor: '#123456', themeAccentColor: '#654321' }, { persist: false });
    assert.equal(applies, 1); assert.equal(rt.storage.size, 0);
    settings.saveFeatureSettings(); assert.equal(JSON.parse(rt.storage.get('lce_settings')).features.themeMainColor, '#123456');
    settings.setFeature('themeEnabled', true);
    assert.equal(settings.runSettingAction('saveThemeSlot'), true);
    settings.setFeature('themeMainColor', '#abcdef');
    settings.runSettingAction('loadThemeSlot'); assert.equal(settings.getFeature('themeMainColor'), '#123456');
});

test('permanent image trust survives a fresh session but does not authorize music', async () => {
    const rt = runtime({ mocks: { 'src/core/modal-service.js': { openModalAsync: async () => ['cancel'] } } });
    const trust = await rt.load('src/features/trusted-domains.js');
    trust.addTrustedOrigin('https://images.example/a.svg'); trust.sessionCustomOrigins.clear();
    assert.equal(trust.isTrustedOrigin('https://images.example/b.svg'), true);
    assert.equal(trust.isTrustedOrigin('https://images.example/b.mp3', { persistent: false }), false);
    const settings = await rt.load('src/core/feature-settings.js'); settings.setFeature('customContentDomainCheck', true);
    const misc = await rt.load('src/features/misc.js'); misc.installMisc();
    let called = 0;
    rt.hooks.get('ChatAdminRoomCustomizationProcess')([{ ImageURL: 'https://images.example/a.svg', MusicURL: '' }], () => ++called);
    assert.equal(called, 1);
});


test('R134 checks room media trust only when native customization is active', async () => {
    const room = { Custom: { ImageURL: 'https://images.example/a.svg', MusicURL: '' } };
    const rt = runtime({ globals: { ChatRoomData: room, ChatAdminRoomCustomizationRefreshPreview() {} } });
    const settings = await rt.load('src/core/feature-settings.js');
    settings.setFeature('customContentDomainCheck', true);
    const trust = await rt.load('src/features/trusted-domains.js');
    const misc = await rt.load('src/features/misc.js');
    misc.installMisc();
    const check = rt.hooks.get('ChatRoomIsCustomized');
    trust.sessionCustomOrigins.set('https://images.example', 'denied');
    assert.equal(check([], () => true), false);
    trust.sessionCustomOrigins.set('https://images.example', 'allowed');
    assert.equal(check([], () => true), true);
    assert.equal(check([], () => false), false);
});

test('IM receives both arrivals after exactly one pending history read', async () => {
    let release, reads = 0;
    const pending = new Promise(resolve => { release = resolve; });
    const rt = runtime({ globals: { Player: { MemberNumber: 1, AccountName: 'Alice', FriendNames: new Map() }, CharacterNickname: () => 'Alice' }, mocks: {
        idb: { openDB: async () => ({ get: () => { reads++; return pending; }, put: async () => {} }) },
        'src/features/chat/chat-augments.js': { processChatAugmentsForLine() {} },
    }, append: { 'src/features/messenger/index.js': 'export const inspectHistory = id => friendMessages.get(id)?.historyRaw;' } });
    const settings = await rt.load('src/core/feature-settings.js'); settings.setFeature('instantMessenger', true);
    const im = await rt.load('src/features/messenger/index.js'); await im.installInstantMessenger();
    const receive = rt.hooks.get('ServerAccountBeep');
    receive([{ Message: 'new one', MemberNumber: 2 }], () => {});
    receive([{ Message: 'new two', MemberNumber: 2 }], () => {});
    await new Promise(resolve => setImmediate(resolve)); assert.equal(reads, 1);
    release({ 2: { historyRaw: [{ message: 'old', authorId: 2, author: 'friend', createdAt: 1 }] } });
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(Array.from(im.inspectHistory(2), h => h.message), ['old', 'new one', 'new two']);
});

test('socket binding handles reuse, replacement and disposal without touching other consumers', async () => {
    const { createSocketBinding } = await runtime().load('src/core/lifecycle.js');
    const makeSocket = () => { const e = new Element(); e.on = e.addEventListener; e.off = e.removeEventListener; return e; };
    const first = makeSocket(), second = makeSocket(); let ours = 0, theirs = 0;
    first.on('message', () => theirs++);
    const binding = createSocketBinding({ message: () => ours++ });
    binding.bind(first); binding.bind(first); first.dispatchEvent({ type: 'message' });
    assert.equal(ours, 1); assert.equal(theirs, 1);
    binding.bind(second); first.dispatchEvent({ type: 'message' }); second.dispatchEvent({ type: 'message' });
    assert.equal(ours, 2); assert.equal(theirs, 2);
    binding.dispose(); second.dispatchEvent({ type: 'message' }); assert.equal(ours, 2);
});

test('async installation errors are caught and later installers still execute', async () => {
    const rt = runtime(); const { runSafely } = await rt.load('src/core/lifecycle.js');
    await runSafely('failed', async () => { throw Error('failure after await'); });
    let ran = false; runSafely('next', () => { ran = true; });
    assert.equal(ran, true); assert.equal(rt.warnings.length, 1);
});

test('SVG exclusion normalizes ./ and query strings while external images remain excluded', async () => {
    const policy = await runtime().load('src/features/theme/image-policy.js');
    for (const path of ['Icons/Female.svg', './Icons/Female.svg', '././Icons/Female.svg?v=2', 'https://example.com/icon.svg', 'data:image/svg+xml,test']) {
        assert.equal(policy.doColorizeHTMLImage(path), false, path);
    }
    assert.equal(policy.doColorizeHTMLImage('./Icons/Custom.svg'), true);
    assert.equal(policy.doColorizeImage('data:image/png;base64,AAAA'), true);
    assert.equal(policy.doColorizeImage('blob:https://example.com/id'), true);
    assert.equal(policy.doColorizeHTMLImage('blob:https://example.com/id'), true);
    assert.equal(policy.doColorizeImage('https://example.com/icon.png'), false);
});

test('vertical uninstall removes hooks, events and delayed work, and supports reinstall', async () => {
    let active = false, applied = 0;
    const callbacks = new Map(); let timerId = 0;
    const noop = () => {};
    const rt = runtime({ globals: {
        CurrentScreen: 'ChatRoom', CurrentCharacter: null,
        setTimeout: fn => { callbacks.set(++timerId, fn); return timerId; },
        clearTimeout: id => callbacks.delete(id),
    }, mocks: {
        'src/features/vertical/chatroom.js': {
            crApply: () => { active = true; applied++; }, crRemove: () => { active = false; },
            crMaintain: noop, crUpdateViewport: noop, isCrActive: () => active,
            isKeyboardLayoutLocked: () => false, getDialogRect: () => null,
            drApply: noop, drRemove: noop, drMaintain: noop, drMoveDomElements: noop, isDrActive: () => false,
            injectChatRoomStyles: noop, removeChatRoomStyles: noop,
        },
        'src/features/vertical/chatsearch.js': {
            csApply: noop, csRemove: noop, buildCsBg: noop, isCsActive: () => false,
            cshApply: noop, cshRemove: noop, renderCshList: noop, isCshActive: () => false,
            cshMarkNeedSync: noop, cshSyncIfNeeded: noop,
        },
    } });
    rt.window.innerWidth = 400; rt.window.innerHeight = 800;
    const settings = await rt.load('src/core/feature-settings.js'); settings.setFeature('verticalChatRoom', true);
    const vertical = await rt.load('src/features/vertical/index.js'); vertical.installVertical();
    rt.hooks.get('DrawProcess')([], noop); assert.equal(applied, 1);
    rt.window.dispatchEvent({ type: 'orientationchange' }); assert.equal(callbacks.size, 1);
    vertical.uninstallVertical(); assert.equal(active, false); assert.equal(rt.hooks.size, 0); assert.equal(callbacks.size, 0);
    rt.window.dispatchEvent({ type: 'resize' }); assert.equal(applied, 1);
    vertical.installVertical(); rt.hooks.get('DrawProcess')([], noop); assert.equal(applied, 2);
});

test('vertical chat canvas keeps the 1000 by 1000 character area square on tall and short portraits', async () => {
    for (const [width, canvasHeight] of [[400, 450], [500, 350]]) {
        const rt = runtime();
        rt.window.innerWidth = width;
        const canvas = rt.document.createElement('canvas'); canvas.id = 'MainCanvas'; rt.document.body.append(canvas);
        const { forceCanvasStyle, clearCanvasStyle } = await rt.load('src/features/vertical/common.js');
        forceCanvasStyle(canvasHeight, true);
        assert.equal(Number.parseFloat(canvas.style.width) / 2, Number.parseFloat(canvas.style.height));
        assert.ok(Number.parseFloat(canvas.style.height) <= canvasHeight);
        assert.ok(Number.parseFloat(canvas.style.height) <= width);
        assert.equal(canvas.style['clip-path'], 'inset(0 50% 0 0)');
        clearCanvasStyle();
    }
});

test('vertical dialog bounds stay square on both portrait aspect ratios', async () => {
    const rt = runtime();
    const room = await rt.load('src/features/vertical/chatroom.js');
    for (const [w, h] of [[400, 900], [500, 700]]) {
        rt.window.innerWidth = w; rt.window.innerHeight = h;
        const d = room.getDialogRect();
        assert.equal(d.width, d.height);
        assert.ok(d.left >= 0 && d.left + d.width <= w);
        assert.ok(d.top >= h / 2 && d.top + d.height <= h);
    }
});

test('vertical chat resizes one flex container while keyboard leaves canvas unchanged', async () => {
    const rt = runtime();
    rt.window.innerWidth = 400; rt.window.innerHeight = 800;
    rt.window.visualViewport.height = 800; rt.window.visualViewport.offsetTop = 0;
    const canvas = rt.document.createElement('canvas'); canvas.id = 'MainCanvas';
    const chat = rt.document.createElement('div'); chat.id = 'chat-room-div';
    const menu = rt.document.createElement('div'); menu.id = 'chat-room-top-menu';
    const log = rt.document.createElement('div'); log.id = 'TextAreaChatLog';
    const bot = rt.document.createElement('div'); bot.id = 'chat-room-bot';
    const input = rt.document.createElement('textarea'); input.id = 'InputChat';
    bot.append(input); chat.append(menu, log, bot); rt.document.body.append(canvas, chat);

    const room = await rt.load('src/features/vertical/chatroom.js');
    room.crApply(); room.crMaintain();
    const style = rt.document.documentElement.style;
    assert.equal(style['--lce-cr-top'], '400px');
    assert.equal(style['--lce-cr-menu-h'], '32px');
    assert.equal(style['--lce-cr-height'], '400px');

    rt.document.dispatchEvent({ type: 'focusin', target: input });
    rt.window.visualViewport.height = 600;
    room.crUpdateViewport();
    assert.equal(style['--lce-cr-top'], '400px');
    assert.equal(style['--lce-cr-height'], '200px');
    assert.equal(canvas.style.height, '400px');
    rt.window.visualViewport.height = 300;
    room.crMaintain();
    assert.equal(style['--lce-cr-top'], '204px');
    assert.equal(style['--lce-cr-height'], '96px');
    assert.equal(canvas.style.height, '400px');
    assert.equal(room.isKeyboardLayoutLocked(), true);
    room.crRemove();
    assert.equal(style['--lce-cr-top'], undefined);
    assert.equal(rt.document.listeners.get('focusin').size, 0);
});

test('an old uploaded wallpaper read cannot replace a newer URL or allocate a stale object URL', async () => {
    let release, created = 0;
    const pending = new Promise(resolve => { release = resolve; });
    const settings = { bgMode: 'custom', bgCustomUrl: 'lce://uploaded' };
    class TestURL extends URL { static createObjectURL() { created++; return 'blob:test'; } static revokeObjectURL() {} }
    const rt = runtime({ globals: { URL: TestURL }, mocks: {
        'src/loginpage/state.js': { S: { settings } },
        'src/storage/wallpaper.js': { loadWallpaper: () => pending },
    } });
    const image = rt.document.createElement('img'); image.id = 'lce-bg-img'; rt.document.body.append(image);
    const background = await rt.load('src/loginpage/background.js');
    const old = background.applyBackground(); settings.bgCustomUrl = 'https://example.com/new.png';
    await background.applyBackground(); release(new Blob(['image'], { type: 'image/png' })); await old;
    assert.equal(image.src, 'https://example.com/new.png'); assert.equal(created, 0);
    background.disposeBackground();
});

test('credential writes wait for commit, reject aborts and allow retry without changing the ciphertext format', async () => {
    let fail = true, committed = null, transactions = 0;
    const db = {
        get: async () => null,
        transaction() {
            transactions++;
            let record;
            return {
                store: { get: async () => committed, put: async value => { record = value; } },
                get done() { return fail ? Promise.reject(Error('transaction aborted')) : Promise.resolve().then(() => { committed = record || committed; }); },
            };
        },
    };
    const rt = runtime({ mocks: { 'src/storage/databases.js': { openProfilesDB: async () => db } } });
    const credentials = await rt.load('src/storage/credentials.js');
    await assert.rejects(credentials.encryptPassword('example password'), /transaction aborted/);
    assert.equal(committed, null); fail = false;
    const encrypted = await credentials.encryptPassword('example password');
    assert.match(encrypted, /^[\w+/]+=*:[\w+/]+=*$/);
    assert.equal(await credentials.decryptPassword(encrypted), 'example password'); assert.equal(transactions, 2);
});

test('theme API changes apply and remove CSS without visiting the settings page', async () => {
    const rt = runtime({ mocks: { 'src/features/theme/theme-colors.js': {
        plainColors: { main: '#222222', accent: '#777777' }, specialColors: {}, composeColors() {},
        composeRootCss: () => ':root{--lce-main:#222222}', getHexComputed: v => v,
        lighten: v => v, darken: v => v, isDark: () => true,
    } } });
    const settings = await rt.load('src/core/feature-settings.js'); settings.initGlobalFeatures();
    const theme = await rt.load('src/features/theme/index.js'); theme.installThemeEngine();
    settings.setFeature('themeEnabled', true); assert.ok(rt.document.getElementById('lce-theme-style'));
    settings.setFeature('themeEnabled', false); assert.equal(rt.document.getElementById('lce-theme-style'), null);
});

test('trusting an embedded image preserves surrounding text and controls', async () => {
    const rt = runtime({ mocks: { 'src/core/modal-service.js': { openModalAsync: async () => ['submit'] } } });
    const { processChatAugmentsForLine } = await rt.load('src/features/chat/chat-augments.js');
    const line = rt.document.createElement('div');
    const control = rt.document.createElement('button'); control.textContent = 'existing control';
    line.append('before https://new.example/image.svg after ', control); rt.document.body.append(line);
    processChatAugmentsForLine(line, () => {});
    const prompt = line.querySelector('[data-lce-embed-url]'); assert.ok(prompt);
    rt.document.dispatchEvent({ type: 'click', target: prompt, preventDefault() {}, stopPropagation() {} });
    await new Promise(resolve => setImmediate(resolve));
    assert.ok(line.querySelector('img')); assert.ok(line.textContent.includes('before')); assert.ok(line.textContent.includes('after'));
    assert.equal(line.querySelector('button'), control); assert.equal(line.querySelector('[data-lce-embed-url]'), null);
});

test('restored notification controls respond without per-node listeners', async () => {
    const rt = runtime({ globals: { Player: { MemberNumber: 1 }, ChatRoomAppendChat() {} }, mocks: {
        'src/features/chat/local-messages.js': { LOCAL_MARKER: 'lce-local' },
    } });
    const { lceChatNotify } = await rt.load('src/ui/chat/notification.js');
    lceChatNotify('install delegation', { collapsible: true });
    const restored = rt.document.createElement('div'); restored.className = 'lce-notification';
    const collapse = rt.document.createElement('button'); collapse.className = 'lce-notify-collapse';
    const close = rt.document.createElement('button'); close.className = 'lce-notify-close';
    restored.append(collapse, close); rt.document.body.append(restored);
    rt.document.dispatchEvent({ type: 'click', target: collapse, preventDefault() {} });
    assert.equal(restored.classList.contains('lce-collapsed'), true);
    rt.document.dispatchEvent({ type: 'click', target: close, preventDefault() {} }); assert.equal(restored.parentElement, null);
});

test('past profiles can be enabled after initial opt-out and retry a failed database open', async () => {
    let opens = 0;
    const rt = runtime({ mocks: {
        idb: { openDB: async () => { opens++; if (opens === 1) throw Error('unavailable'); return {}; } },
        'src/ui/chat/notification.js': { lceChatNotify() {} },
    } });
    const settings = await rt.load('src/core/feature-settings.js');
    const profiles = await rt.load('src/features/social/past-profiles.js'); await profiles.installPastProfiles(); assert.equal(opens, 0);
    settings.setFeature('pastProfiles', true); await new Promise(resolve => setImmediate(resolve)); assert.equal(opens, 1);
    settings.setFeature('pastProfiles', false); settings.setFeature('pastProfiles', true);
    await new Promise(resolve => setImmediate(resolve)); assert.equal(opens, 2);
    assert.ok(rt.hooks.has('OnlineProfileRun')); assert.ok(rt.window.Liko.LCE.pastProfiles);
});


 test('standalone expression engine applies the first manual face and subsequent changes', async () => {
    let tick;
    const player = { MemberNumber: 1, IsPlayer: () => true,
        Appearance: ['Eyes', 'Eyes2', 'Mouth'].map(Name => ({ Asset: { Group: { Name, AllowExpression: ['Happy', 'Closed'] } }, Property: {} })),
        AppearanceLayers: [], ActivePose: ['BaseUpper', 'BaseLower'], ArousalSettings: { Progress: 0 },
    };
    const rt = runtime({ globals: { Player: player, CurrentScreen: 'ChatRoom',
        addEventListener() {}, removeEventListener() {}, setInterval: cb => { tick = cb; return 1; },
        PoseFemale3DCG: [{ Name: 'BaseUpper', Category: 'BodyUpper' }, { Name: 'BaseLower', Category: 'BodyLower' }], DialogSelfMenuSelected: '', CharacterRefresh() {}, ServerSend() {},
        ServerAppearanceBundle: x => x, CharacterSetFacialExpression() {},
    } });
    const settings = await rt.load('src/core/feature-settings.js');
    settings.setFeature('animationEngine', true);
    settings.setFeature('autoArousalExpression', false);
    const ex = await rt.load('src/features/expressions/index.js'); ex.installExpressions();
    const change = rt.hooks.get('CharacterSetFacialExpression');
    for (const value of ['Happy', null, 'Closed']) {
        change([player, 'Eyes', value], () => { throw Error('unexpected fallback'); });
        assert.equal(player.Appearance[0].Property.Expression, value);
        assert.equal(player.Appearance[1].Property.Expression, value);
        tick();
        assert.equal(player.Appearance[0].Property.Expression, value);
    }
    player.ActivePose.push('UnknownAddonPose');
    tick(); // Previously looped forever while removing a pose without a category.
    assert.ok(!player.ActivePose.includes('UnknownAddonPose'));
    settings.setFeature('activityExpressions', false);
    player.OnlineSharedSettings = { ItemsAffectExpressions: true };
    player.ExpressionQueue = [{ Group: 'Eyes', Expression: 'Happy', Time: 0 }];
    rt.context.CurrentTime = 1;
    rt.hooks.get('TimerInventoryRemove')([], () => {});
    tick();
    assert.equal(player.Appearance[0].Property.Expression, 'Happy');
    delete player.AppearanceLayers;
    let forwarded = false;
    change([player, 'Eyes', null], () => { forwarded = true; });
    assert.equal(forwarded, true);
});

// R134's profile screen is a DOM screen (OnlineProfile.IDs, OnlineProfileSetMode), not canvas draw/click hooks.
async function bioRuntime({ wce = false, canEdit = true, features = { richOnlineProfile: false, profileEditProtect: true } } = {}) {
    const doc = documentFixture();
    const ids = { screen: 'online-profile-screen', saveButton: 'online-profile-save-button',
        description: 'online-profile-description-input', ownersNotes: 'online-profile-owners-notes-input' };
    const add = (id, tag) => { const el = doc.createElement(tag); el.id = id; doc.body.appendChild(el); return el; };
    for (const el of [add(ids.description, 'textarea'), add(ids.saveButton, 'button')]) {
        el.before = node => el.parentElement.insertBefore(node, el);
        el.after = node => el.parentElement.insertBefore(node, el.nextElementSibling);
    }
    const input = doc.getElementById(ids.description); input.value = 'saved bio'; input.readOnly = !canEdit;
    const save = doc.getElementById(ids.saveButton); save.hidden = !canEdit;
    const player = { FBC: '6', IsPlayer: () => true };
    const calls = { saved: [], mode: [] };
    const state = { wce };
    let rt;
    rt = runtime({ globals: {
        document: doc, Player: player, InformationSheetSelection: player, FBC_VERSION: '6',
        fbcSettingValue: key => key === 'richOnlineProfile' && state.wce,
        OnlineProfile: { IDs: ids, mode: 'description', canEdit: () => canEdit, description: () => 'saved bio', ownersNotes: () => '' },
        OnlineProfileTextDescMaxLen: 10000, OnlineProfileTextOwnersNotesMaxLen: 4000,
        ElementWrap: id => doc.getElementById(id),
        ElementButton: { Create: (id, onClick) => { const el = doc.createElement('button'); el.id = id; el.click = onClick; return el; } },
        OnlineProfileSetMode: mode => { calls.mode.push(mode); return rt.hooks.get('OnlineProfileSetMode')([mode], () => {}); },
        OnlineProfileSaveDescription: text => calls.saved.push(text), CharacterSetOwnersNotes() {},
    } });
    const settings = await rt.load('src/core/feature-settings.js');
    for (const [key, value] of Object.entries(features)) settings.setFeature(key, value);
    const profile = await rt.load('src/features/social/profile.js'); profile.installProfile();
    return { rt, doc, input, save, state, calls, setMode: () => rt.hooks.get('OnlineProfileSetMode')(['description'], () => {}) };
}

test('BIO protection makes the R134 input read-only until the edit button is pressed, and Exit leaves edit mode first', async () => {
    const { rt, doc, input, save, calls, setMode } = await bioRuntime();
    setMode();
    assert.equal(input.readOnly, true); assert.equal(save.hidden, true);
    assert.equal(doc.body.classList.contains('lce-owns-bio'), true);
    const edit = doc.getElementById('lce-profile-edit');
    assert.ok(edit, 'edit button is inserted before the save button'); assert.equal(edit.nextElementSibling, save);
    edit.click();
    assert.equal(input.readOnly, false); assert.equal(save.hidden, false);
    // Exit without saving while editing: discard the edit and stay on the screen (back to the view state).
    input.value = 'unsaved change';
    let exited = false;
    rt.hooks.get('OnlineProfileExit')([false], () => { exited = true; });
    assert.equal(exited, false); assert.equal(input.value, 'saved bio'); assert.equal(input.readOnly, true);
    // Exit from the view state falls through to BC.
    rt.hooks.get('OnlineProfileExit')([false], () => { exited = true; });
    assert.equal(exited, true);
    // Saving while editing stores the current text.
    edit.click(); input.value = 'new bio';
    rt.hooks.get('OnlineProfileExit')([true], () => assert.fail('save must stay on the profile screen'));
    assert.deepEqual(calls.saved, ['new bio']);
    rt.hooks.get('OnlineProfileUnload')([], () => {});
    assert.equal(doc.body.classList.contains('lce-owns-bio'), false);
});

test('BIO rich view replaces the input with a read-only preview and edit mode brings the input back', async () => {
    const { doc, input, setMode } = await bioRuntime({ features: { richOnlineProfile: true, profileEditProtect: false } });
    setMode();
    assert.equal(input.style.display, 'none');
    const preview = doc.getElementById('lceRichOnlineProfile');
    assert.ok(preview); assert.equal(preview.textContent, 'saved bio');
    doc.getElementById('lce-profile-edit').click();
    assert.equal(doc.getElementById('lceRichOnlineProfile'), null);
    assert.equal(input.style.display, ''); assert.equal(input.readOnly, false);
});

test('BIO yields protection and rendering to WCE and leaves other players profiles alone', async () => {
    const wce = await bioRuntime({ wce: true });
    wce.setMode();
    assert.equal(wce.doc.getElementById('lce-profile-edit'), null);
    assert.equal(wce.input.readOnly, false); assert.equal(wce.save.hidden, false);
    assert.equal(wce.doc.body.classList.contains('lce-owns-bio'), false);
    const other = await bioRuntime({ canEdit: false });
    other.setMode();
    assert.equal(other.doc.getElementById('lce-profile-edit'), null, 'no edit button when the profile cannot be edited');
    assert.equal(other.input.readOnly, true);
});

test('login video reveals on playback, hides on buffering, and releases resources on rejection', async () => {
    const rt = runtime({ append: { 'src/loginpage/background.js': 'export { applyVideo };' }, mocks: {
        'src/loginpage/state.js': { S: { settings: {} } },
        'src/storage/wallpaper.js': { loadWallpaper: async () => null },
    } });
    const stage = rt.document.createElement('div'); stage.id = 'lce-stage';
    const video = rt.document.createElement('video'); video.id = 'lce-bg-video';
    let rejectPlay = false, pauses = 0;
    video.play = () => rejectPlay ? Promise.reject(new Error('blocked')) : Promise.resolve();
    video.pause = () => pauses++;
    video.load = () => {};
    rt.document.body.append(stage, video);
    const background = await rt.load('src/loginpage/background.js');
    background.applyVideo('test.mp4');
    video.oncanplaythrough();
    assert.equal(video.style.opacity, '0');
    video.onplaying();
    assert.equal(video.style.opacity, '1');
    assert.equal(stage.classList.contains('lce-video-playing'), true);
    video.onwaiting();
    assert.equal(video.style.opacity, '0');
    const stalePlaying = video.onplaying;
    rejectPlay = true;
    video.oncanplaythrough();
    await Promise.resolve();
    assert.equal(video.style.display, 'none');
    assert.equal(stage.classList.contains('lce-video-playing'), false);
    stalePlaying();
    assert.equal(video.style.opacity, '0');
    assert.ok(pauses > 0);
    background.disposeBackground();
});

test('chat capacity pruning removes only ChatMessage nodes before the current-room separator', async () => {
    const rt = runtime({ append: {
        'src/features/performance/chat-capacity.js': '\nexport { pruneOldest };',
    } });
    const log = rt.document.createElement('div');
    log.id = 'TextAreaChatLog';
    rt.document.body.append(log);
    const marker = rt.document.createElement('div');
    marker.className = 'lce-plugin-marker';
    const oldest = rt.document.createElement('div');
    oldest.className = 'ChatMessage';
    const middle = rt.document.createElement('div');
    middle.className = 'lce-plugin-marker';
    const second = rt.document.createElement('div');
    second.className = 'ChatMessage';
    const separator = rt.document.createElement('div');
    separator.className = 'chat-room-sep-last';
    const current = rt.document.createElement('div');
    current.className = 'ChatMessage';
    log.append(marker, oldest, middle, second, separator, current);

    const { pruneOldest } = await rt.load('src/features/performance/chat-capacity.js');
    assert.equal(pruneOldest(1), 1);
    assert.equal(log.contains(marker), true);
    assert.equal(log.contains(middle), true);
    assert.equal(log.contains(oldest), false);
    assert.equal(log.contains(second), true);
    assert.equal(log.contains(separator), true);
    assert.equal(log.contains(current), true);
});

test('reconnect credential cache is session-only and shares concurrent warmups', async () => {
    let decrypts = 0;
    const rt = runtime({
        mocks: {
            'src/storage/accounts.js': {
                loadAccounts: () => [{ accountName: 'Alice', password: 'enc' }],
                decryptPassword: async value => { decrypts++; return value === 'enc' ? 'pw' : null; },
            },
        },
    });
    const creds = await rt.load('src/storage/reconnect-credentials.js');
    assert.equal(creds.getReconnectPassword('Alice'), null);
    const a = creds.warmReconnectPassword('Alice');
    const b = creds.warmReconnectPassword('ALICE');
    assert.equal(a, b);
    assert.equal(await a, 'pw');
    assert.equal(await b, 'pw');
    assert.equal(decrypts, 1);
    assert.equal(creds.getReconnectPassword('ALICE'), 'pw');
});

test('automatic reconnect submits cached credentials synchronously in RelogRun', async () => {
    let loginCalls = 0;
    let passedArgs;
    const serverSocket = { connected: true, on() {}, off() {}, disconnect() {} };
    const rt = runtime({
        globals: {
            Player: { AccountName: 'Alice', MemberNumber: 7 },
            CurrentScreen: 'Relog',
            LoginSubmitted: false,
            ServerSocket: serverSocket,
            LoginDoLogin: (...args) => { loginCalls++; passedArgs = args; },
            Date: { now: () => 10000 },
        },
        mocks: {
            'src/core/feature-settings.js': { getFeature: key => key === 'relogin' },
            'src/core/wce-compat.js': { shouldLceHandle: () => true },
            'src/storage/reconnect-credentials.js': {
                cacheReconnectPassword() { return true; },
                getReconnectPassword: account => account === 'Alice' ? 'secret' : null,
                warmReconnectPassword: async () => 'secret',
            },
            'src/core/i18n.js': { T: key => key },
        },
    });
    const relog = await rt.load('src/features/safety/relogin.js');
    relog.installRelogin();
    rt.hooks.get('RelogRun')([], args => args);
    assert.equal(loginCalls, 1);
    assert.deepEqual(passedArgs, ['Alice', 'secret']);
});

test('automatic reconnect waits at least 10 seconds between login submissions', async () => {
    let loginCalls = 0;
    let now = 100000;
    const serverSocket = { connected: true, on() {}, off() {}, disconnect() {} };
    const rt = runtime({
        globals: {
            Player: { AccountName: 'Alice', MemberNumber: 7 },
            CurrentScreen: 'Relog',
            LoginSubmitted: false,
            ServerSocket: serverSocket,
            LoginDoLogin: () => { loginCalls++; },
            Date: { now: () => now },
        },
        mocks: {
            'src/core/feature-settings.js': { getFeature: key => key === 'relogin' },
            'src/core/wce-compat.js': { shouldLceHandle: () => true },
            'src/storage/reconnect-credentials.js': {
                cacheReconnectPassword() { return true; },
                getReconnectPassword: () => 'secret',
                warmReconnectPassword: async () => 'secret',
            },
            'src/core/i18n.js': { T: key => key },
        },
    });
    const relog = await rt.load('src/features/safety/relogin.js');
    relog.installRelogin();
    const run = () => rt.hooks.get('RelogRun')([], args => args);
    const exitRelog = () => rt.hooks.get('RelogExit')([], args => args);

    run();
    assert.equal(loginCalls, 1, 'the first reconnect is not delayed');

    exitRelog();                 // 登入成功後離開重連畫面，隨即又斷線
    now += 9000;
    run();
    assert.equal(loginCalls, 1, 'a flapping connection must not log in again within 10 seconds');

    now += 1000;
    run();
    assert.equal(loginCalls, 2, 'the next login is allowed once 10 seconds have passed');
    exitRelog();
});
