'use strict';
// Index guard for .loopboard/TODO.md (t-24da): the refusal, the loss and cut checks, the copy
// rotation and the prune hold are pure (src/indexguard.ts); the single write site in src/store.ts
// is pinned as source text, since the store cannot run in this suite.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
  indexIds, lostIds, checkIndexWrite, findCutLines, copyName, isCopyName, planRotation, newestCopy,
  pruneHold, describeLoss, describeCut, cutKey, ROLLING_COPIES, KEPT_COPIES,
} = require('../out-test/indexguard.js');

const store = fs.readFileSync(path.join(__dirname, '..', 'src', 'store.ts'), 'utf8');

function entry(id, title) {
  return `- [ ] ${title || 'Task ' + id}\n  - id: ${id}\n  - phase: backlog\n`;
}
function index(...ids) {
  return '# TODO\n\n## Tasks\n\n' + ids.map((id) => entry(id)).join('');
}

test('indexIds reads the entry ids of an index text, nothing for an empty one', () => {
  assert.deepEqual(indexIds(index('t-aaaa', 't-bbbb')), ['t-aaaa', 't-bbbb']);
  assert.deepEqual(indexIds(''), []);
});

test('lostIds: ids of before in neither after, done nor intended', () => {
  assert.deepEqual(lostIds(['a', 'b', 'c'], ['a'], ['b']), ['c']);
  assert.deepEqual(lostIds(['a', 'b'], ['a'], [], ['b']), []);
  assert.deepEqual(lostIds(['a'], ['a', 'z'], []), []);
});

test('a draft created on an emptied read is refused', () => {
  const observed = ['t-aaaa', 't-bbbb', 't-cccc'];
  const read = indexIds('');
  const toWrite = indexIds(index('t-dddd'));
  assert.deepEqual(checkIndexWrite(observed, read, toWrite, []), { ok: false, stage: 'read', missing: observed });
});

test('the reported case: every id replaced by one new draft is refused', () => {
  const observed = ['t-aaaa', 't-bbbb'];
  const read = indexIds(index('t-dddd'));
  const v = checkIndexWrite(observed, read, indexIds(index('t-dddd', 't-eeee')), []);
  assert.equal(v.ok, false);
  assert.deepEqual(v.missing, ['t-aaaa', 't-bbbb']);
});

test('a patch on a half-read file is refused', () => {
  const full = index('t-aaaa', 't-bbbb', 't-cccc');
  const half = full.slice(0, full.indexOf('t-bbbb'));
  const read = indexIds(half);
  const v = checkIndexWrite(indexIds(full), read, read, []);
  assert.equal(v.ok, false);
  assert.equal(v.stage, 'read');
  assert.deepEqual(v.missing, ['t-bbbb', 't-cccc']);
});

test('an id that moved to DONE.md is not counted as lost', () => {
  const read = ['t-aaaa'];
  assert.deepEqual(checkIndexWrite(['t-aaaa', 't-bbbb'], read, read, ['t-bbbb']), { ok: true });
});

test('accept and delete pass with exactly their id missing and are refused when a second id is missing', () => {
  const read = ['t-aaaa', 't-bbbb', 't-cccc'];
  assert.deepEqual(checkIndexWrite(read, read, ['t-bbbb', 't-cccc'], [], ['t-aaaa']), { ok: true });
  assert.deepEqual(checkIndexWrite(read, read, ['t-cccc'], [], ['t-aaaa']), { ok: false, stage: 'write', missing: ['t-bbbb'] });
  assert.deepEqual(checkIndexWrite(read, read, ['t-bbbb', 't-cccc'], []), { ok: false, stage: 'write', missing: ['t-aaaa'] },
    'any other operation removes nothing');
});

test('with no version observed yet the read stage passes (an emptied index can be healed)', () => {
  assert.deepEqual(checkIndexWrite(undefined, [], indexIds(index('t-aaaa')), []), { ok: true });
  assert.deepEqual(checkIndexWrite(undefined, [], [], []), { ok: true });
});

// `grep -n ... | cut -c1-220`: the `NN:` prefix is stripped again, so every long line of a
// two-digit line number ends at 217 characters.
test('long lines cut by cut -c1-220 behind a grep -n prefix are flagged', () => {
  const lines = ['# TODO', '', '## Tasks', ''];
  for (let i = 0; i < 20; i++) lines.push(`  - question: ${'why does this need a long explanation number ' + i + ' '.repeat(1)}`.padEnd(300, 'x'));
  const cut = lines.map((l, i) => `${i + 1}:${l}`.slice(0, 220).replace(/^\d+:/, '')).join('\n');
  const f = findCutLines(cut);
  assert.ok(f, 'flagged');
  assert.equal(f.width, 217);
  assert.ok(f.lines.length >= 3);
  assert.ok(f.lines.every((n) => n >= 10));
  assert.match(describeCut(f), /end at exactly 217 characters \(line \d+, \d+, \d+, \d+, \d+, \.\.\.\)/);
});

test('long lines of different lengths are not flagged', () => {
  const text = [180, 190, 200, 220, 250].map((n, i) => String(i).padEnd(n, 'y')).join('\n');
  assert.equal(findCutLines(text), undefined, 'single lines at typical widths are not a finding');
});

test('three identical long lines are not flagged; three different ones of one length are', () => {
  const same = 'q'.repeat(200);
  assert.equal(findCutLines([same, same, same].join('\n')), undefined);
  const diff = ['a', 'b', 'c'].map((c) => c.repeat(200)).join('\n');
  assert.deepEqual(findCutLines(diff), { width: 200, unit: 'characters', lines: [1, 2, 3] });
  const short = ['a', 'b', 'c'].map((c) => c.repeat(149)).join('\n');
  assert.equal(findCutLines(short), undefined, 'below 150');
});

test('the cut check also counts UTF-8 bytes', () => {
  // Same byte length (200), different character lengths: only a byte count sees them.
  const lines = ['ä'.repeat(100), 'a'.repeat(200), 'ä'.repeat(50) + 'b'.repeat(100)];
  const f = findCutLines(lines.join('\n'));
  assert.deepEqual(f, { width: 200, unit: 'bytes', lines: [1, 2, 3] });
  assert.notEqual(cutKey(f), cutKey(undefined));
  assert.equal(cutKey(undefined), '');
});

test('copy names sort by time, never end in .md, and are recognised by kind', () => {
  const a = copyName(Date.UTC(2026, 11, 1, 9, 5, 7, 3));
  const b = copyName(Date.UTC(2026, 11, 1, 9, 5, 7, 4));
  assert.equal(a, 'TODO-20261201-090507-003.copy');
  assert.ok(a < b);
  assert.ok(!a.endsWith('.md'));
  assert.equal(copyName(0, 'kept'), 'TODO-19700101-000000-000.kept');
  assert.ok(isCopyName(a));
  assert.ok(!isCopyName(a, 'kept'));
  assert.ok(isCopyName(copyName(0, 'kept'), 'kept'));
  assert.ok(!isCopyName('.gitignore'));
});

test('rotation: of 21 copies the oldest one is planned for deletion; other names never', () => {
  const names = [];
  for (let i = 0; i < 21; i++) names.push(copyName(Date.UTC(2026, 11, 1, 10, 0, i)));
  const shuffled = [...names].reverse().concat(['.gitignore', 'TODO.md', 'notes.copy', copyName(0, 'kept')]);
  assert.equal(ROLLING_COPIES, 20);
  assert.deepEqual(planRotation(shuffled), [names[0]]);
  assert.deepEqual(planRotation(names.slice(1)), []);
  assert.equal(newestCopy(shuffled), names[20]);
});

test('kept copies rotate at 5, oldest first, and never touch rolling copies', () => {
  const kept = [];
  for (let i = 0; i < 6; i++) kept.push(copyName(Date.UTC(2026, 0, 1, 0, 0, i), 'kept'));
  assert.equal(KEPT_COPIES, 5);
  assert.deepEqual(planRotation([...kept, copyName(0)], 'kept'), [kept[0]]);
});

test('the cache prune is held on a missing, empty or lossy index', () => {
  assert.match(pruneHold(true, 0, 0), /missing or unreadable/);
  assert.match(pruneHold(false, 0, 0), /no entries/);
  assert.match(pruneHold(false, 3, 2), /2 entries lost/);
  assert.equal(pruneHold(false, 3, 0), undefined);
});

test('the loss warning names the count, up to 5 ids and the kept copy', () => {
  const ids = ['t-0001', 't-0002', 't-0003', 't-0004', 't-0005', 't-0006'];
  const m = describeLoss(ids, '.loopboard/backup/TODO-20261201-090507-003.kept');
  assert.match(m, /^LoopBoard: 6 entries vanished/);
  assert.match(m, /t-0005, and 1 more\)/);
  assert.ok(!m.includes('t-0006'));
  assert.match(m, /kept at \.loopboard\/backup\/TODO-20261201-090507-003\.kept/);
  assert.match(describeLoss(['t-0001'], undefined), /1 entry vanished.*No copy/);
});

test('store.ts writes TODO.md at exactly one site, the guarded writer', () => {
  assert.equal(store.split('atomicWrite(this.todoUri').length - 1, 1);
  assert.match(store, /private async writeIndex\([^)]*\): Promise<boolean> \{\n    return this\.guardLock\.run\(async \(\) => \{[\s\S]*?await this\.atomicWrite\(this\.todoUri, text\);/);
  assert.equal(store.split('this.writeIndex(').length - 1, 14, 'every index writer goes through it');
  const writes = store.split('\n').filter((l) => l.includes('workspace.fs.writeFile('));
  assert.equal(writes.length, 3);
  assert.ok(writes.some((l) => l.includes('writeFile(tmp,')), 'atomicWrite temp file');
  assert.ok(writes.some((l) => l.includes('writeFile(this.debugLogUri,')), 'debug.log');
  assert.ok(writes.some((l) => l.includes('safeName), bytes)')), 'attachment bytes');
});

test('store.ts: accept and delete name their own id, a refusal is a conflict, copies use the backup dir', () => {
  assert.match(store, /this\.writeIndex\('accept', indexText, serializeTodo\(doc\), \[entry\.id\]\)/);
  assert.match(store, /this\.writeIndex\('deleteTask', indexText, serializeTodo\(doc\), \[taskId\]\)/);
  const refusals = store.split('\n').filter((l) => l.includes('this.writeIndex(') && l.includes("return { status: 'conflict'"));
  assert.equal(refusals.length, 9);
  assert.match(store, /vscode\.Uri\.joinPath\(this\.loopboardUri, 'backup'\)/);
  assert.match(store, /this\.atomicWrite\(ignore, '\*\\n'\)/);
  assert.match(store, /this\.debugLog\('info', 'index-refused'/);
  assert.match(store, /this\.debugLog\('verbose', 'backup-copy'/);
  assert.match(store, /this\.debugLog\('verbose', 'backup-rotate'/);
  assert.match(store, /this\.debugLog\('info', 'prune-held'/);
  assert.match(store, /this\.debugLog\('info', 'index-lost'/);
  assert.match(store, /this\.debugLog\('info', 'index-cut'/);
  assert.match(store, /this\.observedIds = writeIds;/, 'the baseline moves on an own write');
});

test('the watcher pattern only matches *.md, so a copy never refreshes the board', () => {
  assert.match(store, /new vscode\.RelativePattern\(this\.folder, '\.loopboard\/\*\*\/\*\.md'\)/);
  assert.ok(!copyName(Date.now()).endsWith('.md'));
});
