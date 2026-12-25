import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const html = readFileSync(new URL('../docs/lce-architecture.html', import.meta.url), 'utf8');
const scriptMatch = html.match(/<script\b[^>]*>([\s\S]*?)<\/script\b[^>]*>/i);
assert.ok(scriptMatch, 'architecture page should contain an inline <script> block');
const script = scriptMatch[1];

// 互動式架構圖會被 vite.config.js 輸出到 dist/ 並經 Pages 發布，
// 這幾項檢查避免它悄悄過時、失效或重新引入 DOM XSS（CodeQL js/xss-through-dom）。

test('architecture page renders without innerHTML so DOM text is never reparsed as HTML', () => {
    assert.equal(/innerHTML|insertAdjacentHTML|outerHTML|document\.write/.test(script), false);
});

test('architecture page has no relative links that would 404 on GitHub Pages', () => {
    const relative = [...html.matchAll(/href="(?!https?:|#)([^"]+)"/g)].map(m => m[1]);
    assert.deepEqual(relative, []);
});

test('the build emits every static page and script that Pages serves', async () => {
    const {default: config} = await import('../vite.config.js');
    const emitted = [];
    for (const plugin of config.plugins) plugin.generateBundle?.call({emitFile: file => emitted.push(file.fileName)});
    for (const name of ['loader.user.js', 'loader.local.user.js', 'lce-architecture.html', 'translation/index.html', 'translation/languages.json', 'translation/EN.json']) {
        assert.ok(emitted.includes(name), name);
    }
});
