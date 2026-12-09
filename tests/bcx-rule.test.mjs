import test from 'node:test';
import assert from 'node:assert/strict';
import { runtime } from './helpers/runtime.mjs';

async function loadRule(bcx) {
    const rt = runtime({ globals: { Player: { MemberNumber: 1, Appearance: [], ActivePose: [] }, CurrentScreen: 'ChatRoom' } });
    rt.window.bcx = bcx;
    const ex = await rt.load('src/features/expressions/index.js');
    return { bcxRule: ex.bcxRule, warnings: rt.warnings };
}

test('bcxRule: no BCX, or BCX without getRuleState, means "no rule" without any warning', async () => {
    for (const bcx of [undefined, {}, { getRuleState: 'nope' }]) {
        const { bcxRule, warnings } = await loadRule(bcx);
        assert.equal(bcxRule('block_changing_emoticon'), null);
        assert.equal(warnings.length, 0);
    }
});

test('bcxRule: a working BCX is passed through unchanged', async () => {
    const { bcxRule } = await loadRule({ getRuleState: name => (name === 'r' ? { isEnforced: false } : undefined) });
    assert.deepEqual(bcxRule('r'), { isEnforced: false });
    assert.equal(bcxRule('missing'), null);
});

test('bcxRule: a throwing lookup is fail-closed (rule treated as enforced) and reported once', async () => {
    const boom = new Error('bcx broke');
    const { bcxRule, warnings } = await loadRule({ getRuleState() { throw boom; } });
    bcxRule('x'); bcxRule('x');
    const value = bcxRule('x');
    assert.equal(value.isEnforced, true);
    assert.equal(value.lookupFailed, true);
    assert.equal(warnings.length, 1, 'reported once, not per frame');
    assert.ok(warnings[0].includes(boom), 'original error object preserved');
});
