import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = file => fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');

test('R135: ChatRoomSyncSingle is an empty deprecated stub, so hooks must target ChatRoomSyncCharacter', () => {
  for (const file of ['src/features/safety/cheats.js', 'src/features/social/past-profiles.js']) {
    const source = read(file);
    assert.doesNotMatch(source, /hook\(\s*['"]ChatRoomSyncSingle['"]/, `${file} still hooks the dead stub`);
    assert.match(source, /hook\(\s*['"]ChatRoomSyncCharacter['"]/, `${file} must hook ChatRoomSyncCharacter`);
  }
  const expressions = read('src/features/expressions/index.js');
  assert.match(expressions, /'ChatRoomSyncCharacter'/);
  assert.match(expressions, /'ChatRoomSyncSingle'/);
});

test('R135: theme hooks forward the trailing canvas argument of DrawRect / DrawEmptyRect', () => {
  const source = read('src/features/theme/index.js');
  assert.match(source, /\.\.\.args\.slice\(5\)/);
  assert.doesNotMatch(source, /thickness \?\? 2/);
});

test('R135: LoginLoad hook awaits the async BC function before touching the DOM', () => {
  assert.match(read('src/loginpage/index.js'), /hookFunction\('LoginLoad', 0, async \(args, next\) => \{\s*const r = await next\(args\)/);
});
