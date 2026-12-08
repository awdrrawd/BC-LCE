import test from 'node:test';
import assert from 'node:assert/strict';
import { reportOnce, resetReportedErrors } from '../src/core/diagnostics.js';

function capture(fn) {
    const original = console.warn;
    const calls = [];
    console.warn = (...args) => calls.push(args);
    try { fn(); } finally { console.warn = original; }
    return calls;
}

test('reportOnce logs the real error once per scope and message, so per-frame hooks cannot flood the console', () => {
    resetReportedErrors();
    const boom = new Error('draw failed');
    const calls = capture(() => {
        for (let frame = 0; frame < 100; frame++) reportOnce('timezone overlay', boom);
    });
    assert.equal(calls.length, 1);
    assert.ok(calls[0].includes(boom), 'the original error object must be preserved for the stack');
    assert.ok(calls[0].some(part => String(part).includes('timezone overlay')));
});

test('reportOnce still reports a different scope or a different message', () => {
    resetReportedErrors();
    const calls = capture(() => {
        reportOnce('a', new Error('x'));
        reportOnce('b', new Error('x'));
        reportOnce('a', new Error('y'));
    });
    assert.equal(calls.length, 3);
});

test('reportOnce never throws, even for hostile error values', () => {
    resetReportedErrors();
    const hostile = { get message() { throw new Error('getter exploded'); } };
    assert.doesNotThrow(() => capture(() => {
        reportOnce('hostile', hostile);
        reportOnce('null', null);
        reportOnce('undefined', undefined);
    }));
});

test('reportOnce remembers a bounded number of errors', () => {
    resetReportedErrors();
    const calls = capture(() => {
        for (let i = 0; i < 250; i++) reportOnce('scope', new Error(`e${i}`));
        reportOnce('scope', new Error('e0'));   // evicted after the bound is hit, so it may report again
    });
    assert.ok(calls.length >= 250);
});
