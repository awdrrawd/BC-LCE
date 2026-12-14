import test from 'node:test';
import assert from 'node:assert/strict';
import { runtime } from './helpers/runtime.mjs';

// 對話選單「查詢用戶插件」按鈕：注入位置、冪等、顯示條件與點擊行為
const line = (Stage, Option, Function = '') => ({ Stage, NextStage: null, Option, Result: '', Function, Prerequisite: '', Group: null });
const mainDialog = () => [
    line('0', '(Change clothes.)', 'DialogChangeClothes()'),
    line('0', '(Manage your relationship.)'),
    line('0', '(Leave this menu.)', 'DialogLeave()'),
    line('10', '(Back to main menu.)'),
];

async function setup({ feature = true, inRoom = true, character } = {}) {
    const sent = [];
    const player = { MemberNumber: 1 };
    const rt = runtime({
        globals: {
            Player: player,
            CurrentCharacter: character ?? { MemberNumber: 7, Dialog: mainDialog() },
            ServerPlayerIsInChatRoom: () => inRoom,
            CommandParse: msg => sent.push(msg),
            DialogLeave: () => sent.push('leave'),
        },
        mocks: {
            'src/core/feature-settings.js': { getFeature: key => key === 'addonQueryDialog' && feature },
            'src/commands/commander.js': { queryVersionsOf: n => { sent.push(`versions ${n}`); return true; } },
        },
    });
    const mod = await rt.load('src/features/social/addon-dialog.js');
    return { rt, mod, sent, player };
}

test('the button is injected right above "Leave this menu" (second to last of the main menu) and only once', async () => {
    const { mod, rt } = await setup();
    const C = rt.context.CurrentCharacter;
    assert.equal(mod.injectAddonDialog(C), true);
    const main = C.Dialog.filter(d => d.Stage === '0');
    assert.equal(main.at(-1).Function, 'DialogLeave()');
    assert.equal(main.at(-2).Function, 'DialogLceAddonQuery()');
    assert.equal(main.at(-2).Prerequisite, 'DialogLceAddonQueryVisible()');
    assert.equal(main.at(-2).Group, 'LCE');
    assert.equal(mod.injectAddonDialog(C), false, 'idempotent');
    assert.equal(C.Dialog.filter(d => d.__LCE_ADDON_QUERY__).length, 1);
    assert.equal(mod.removeAddonDialog(C), true);
    assert.equal(C.Dialog.some(d => d.__LCE_ADDON_QUERY__), false);
});

test('visibility follows the setting, the target and the room; clicking runs /versions for the target', async () => {
    const on = await setup();
    on.mod.installAddonDialog();
    assert.equal(on.rt.window.DialogLceAddonQueryVisible(), true);
    on.rt.window.DialogLceAddonQuery();
    assert.deepEqual(on.sent, ['versions 7', 'leave'], 'queries, then leaves the dialog');

    const off = await setup({ feature: false }); off.mod.installAddonDialog();
    assert.equal(off.rt.window.DialogLceAddonQueryVisible(), false);
    const out = await setup({ inRoom: false }); out.mod.installAddonDialog();
    assert.equal(out.rt.window.DialogLceAddonQueryVisible(), false);
    const npc = await setup({ character: { Dialog: mainDialog() } }); npc.mod.installAddonDialog();
    assert.equal(npc.rt.window.DialogLceAddonQueryVisible(), false);
    const self = await setup({ character: { MemberNumber: 1, Dialog: mainDialog() } }); self.mod.installAddonDialog();
    assert.equal(self.rt.window.DialogLceAddonQueryVisible(), false);
    self.rt.window.DialogLceAddonQuery();
    assert.deepEqual(self.sent, []);
});
