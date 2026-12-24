import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as acorn from 'acorn';

// 防止錯誤處理準則（docs/architecture.md「錯誤處理與診斷」）整理過的問題回來：
//   1. 空的 catch 必須用註解說明「為什麼失敗是可以接受的」。
//   2. 包住 5 個以上敘述的 catch，必須使用錯誤物件、記錄或重新拋出 —— 範圍這麼廣，
//      就不能再假設「失敗一定是預期的那一種」。
//   3. 空的 `.catch(() => {})` 只允許清單內的位置（每一項都寫明原因）。

// src/core/i18n-engine.js 來自上游並由 scripts/sync-i18n.mjs 以 sha256 鎖定，不在本倉庫修改；
// 它的 URL 解析 catch（isTrustedScriptUrl）屬合理的探測，所以略過。
const SKIP = new Set(['src/core/i18n-engine.js']);
const BROAD_TRY_STATEMENTS = 5;
const EMPTY_PROMISE_CATCH_ALLOWED = {
    'src/features/trusted-domains.js': 1,   // promptChain 只是不讓串鏈中斷；錯誤經由回傳的 result 交給呼叫端
    'src/storage/credentials.js': 1,        // 清理交易時的次要失敗；真正的錯誤緊接著 throw
    'src/storage/databases.js': 1,          // 關閉舊連線；開啟失敗由 pending 的呼叫端收到
    'src/storage/plugin-data.js': 4,        // 中止交易時的次要失敗；原始錯誤照樣拋給呼叫端
};

const walk = dir => fs.readdirSync(dir, { withFileTypes: true })
    .flatMap(e => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));

function analyse(file) {
    const source = fs.readFileSync(file, 'utf8');
    const comments = [];
    const ast = acorn.parse(source, { ecmaVersion: 'latest', sourceType: 'module', locations: true, onComment: comments });
    const out = { emptyNoComment: [], broadSilent: [], emptyPromise: 0 };
    const hasComment = node => comments.some(c => c.start >= node.start && c.end <= node.end);
    (function visit(node) {
        if (!node || typeof node.type !== 'string') return;
        if (node.type === 'TryStatement' && node.handler) {
            const { handler } = node, text = source.slice(handler.body.start, handler.body.end);
            const where = `${file}:${handler.loc.start.line}`;
            if (handler.body.body.length === 0 && !hasComment(handler.body)) out.emptyNoComment.push(where);
            const param = handler.param?.name;
            const handled = (param && new RegExp(`\\b${param}\\b`).test(text)) || /reportOnce|console\.|throw\b/.test(text);
            if (handler.body.body.length > 0 && !handled && node.block.body.length >= BROAD_TRY_STATEMENTS) out.broadSilent.push(where);
        }
        if (node.type === 'CallExpression' && node.callee.property?.name === 'catch') {
            const fn = node.arguments[0];
            if (fn && /Function/.test(fn.type) && fn.body.type === 'BlockStatement' && fn.body.body.length === 0) out.emptyPromise++;
        }
        for (const key in node) {
            const v = node[key];
            if (Array.isArray(v)) v.forEach(visit); else if (v && typeof v.type === 'string') visit(v);
        }
    })(ast);
    return out;
}

const files = ['src', 'scripts'].flatMap(walk)
    .filter(f => /\.m?js$/.test(f))
    .map(f => f.split(path.sep).join('/'))
    .filter(f => !SKIP.has(f));
const results = new Map(files.map(f => [f, analyse(f)]));

test('empty catch blocks explain why the failure is acceptable', () => {
    const bad = [...results.values()].flatMap(r => r.emptyNoComment);
    assert.deepEqual(bad, [], 'add a comment saying why ignoring this error is safe (or report it with reportOnce)');
});

test('a catch around a broad try block must use, log or rethrow the error', () => {
    const bad = [...results.values()].flatMap(r => r.broadSilent);
    assert.deepEqual(bad, [], `try blocks of ${BROAD_TRY_STATEMENTS}+ statements hide LCE's own bugs; narrow the try or call reportOnce(scope, error)`);
});

test('empty .catch(() => {}) handlers only exist where they are justified', () => {
    for (const [file, r] of results) {
        assert.ok(r.emptyPromise <= (EMPTY_PROMISE_CATCH_ALLOWED[file] ?? 0),
            `${file}: ${r.emptyPromise} empty promise catch handler(s); report with reportOnce or justify in this test's allowlist`);
    }
});
