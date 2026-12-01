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
  observeVersion, afterOwnWrite, staleLoad, isBoardCopyName, isCopyTempName,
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
  assert.match(m, /Board edits stay refused until TODO\.md holds these entries again or the window is reloaded\.$/);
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
  assert.match(store, /this\.guard = afterOwnWrite\(this\.guard, writeIds\);/, 'the baseline moves on an own write');
});

test('the watcher pattern only matches *.md, so a copy never refreshes the board', () => {
  assert.match(store, /new vscode\.RelativePattern\(this\.folder, '\.loopboard\/\*\*\/\*\.md'\)/);
  assert.ok(!copyName(Date.now()).endsWith('.md'));
});

// Review fix (t-24da): the baseline never moves onto a damaged version.
test('observeVersion: the first observation sets the baseline; a loss is reported once and held', () => {
  const start = observeVersion({ baseline: undefined, outstanding: [] }, ['t-aaaa', 't-bbbb'], []);
  assert.deepEqual(start, { state: { baseline: ['t-aaaa', 't-bbbb'], outstanding: [] }, lost: [], fresh: [] });

  const damaged = observeVersion(start.state, ['t-dddd'], []);
  assert.deepEqual(damaged.fresh, ['t-aaaa', 't-bbbb'], 'the reported case: all ids replaced by one draft');
  assert.deepEqual(damaged.state.baseline, ['t-aaaa', 't-bbbb', 't-dddd'], 'baseline keeps the lost ids and adds the new one');

  const refresh = observeVersion(damaged.state, ['t-dddd'], []);
  assert.deepEqual(refresh.fresh, [], 'a refresh of the damaged index reports nothing new');
  assert.deepEqual(refresh.lost, ['t-aaaa', 't-bbbb'], 'but the loss is still outstanding');
  assert.equal(pruneHold(false, 1, refresh.lost.length) !== undefined, true, 'so the cache prune stays held');

  const emptied = observeVersion(damaged.state, [], []);
  assert.equal(checkIndexWrite(emptied.state.baseline, [], ['t-eeee'], []).ok, false,
    'a draft on the emptied index is refused after the refresh too, not only inside the debounce');

  const restored = observeVersion(refresh.state, ['t-aaaa', 't-bbbb', 't-dddd'], []);
  assert.deepEqual(restored.state, { baseline: ['t-aaaa', 't-bbbb', 't-dddd'], outstanding: [] }, 'restore releases the hold');
  const restoredWithoutDraft = observeVersion(refresh.state, ['t-aaaa', 't-bbbb'], []);
  assert.deepEqual(restoredWithoutDraft.fresh, ['t-dddd'], 'a restore that drops an id the damaged version added is a loss too');
});

test('observeVersion: an id that reached DONE.md is not lost; a new loss on top is fresh', () => {
  const o = observeVersion({ baseline: ['t-aaaa', 't-bbbb', 't-cccc'], outstanding: ['t-cccc'] }, ['t-aaaa'], ['t-bbbb']);
  assert.deepEqual(o.lost, ['t-cccc']);
  assert.deepEqual(o.fresh, []);
  const more = observeVersion({ baseline: ['t-aaaa', 't-cccc'], outstanding: ['t-cccc'] }, [], []);
  assert.deepEqual(more.fresh, ['t-aaaa']);
});

// The review's failed scenario: TODO.md emptied while no window was open. Activation heals it
// (a template write) BEFORE the first load; the session must still report the loss once.
test('a loss before activation is reported once although heal writes before the first load', () => {
  const fromCopy = { baseline: ['t-aaaa', 't-bbbb'], outstanding: [] }; // newest copy at session start
  const heal = observeVersion(fromCopy, indexIds(''), []); // writeIndex observes its read first
  assert.deepEqual(heal.fresh, ['t-aaaa', 't-bbbb']);
  assert.deepEqual(checkIndexWrite(undefined, [], indexIds('# TODO\n'), []), { ok: true }, 'the template write itself passes');
  const afterHeal = afterOwnWrite(heal.state, indexIds('# TODO\n'));
  assert.deepEqual(afterHeal, { baseline: ['t-aaaa', 't-bbbb'], outstanding: ['t-aaaa', 't-bbbb'] }, 'heal does not absorb the loss');
  const firstLoad = observeVersion(afterHeal, [], []);
  assert.deepEqual(firstLoad.fresh, [], 'not reported a second time');
  assert.equal(checkIndexWrite(firstLoad.state.baseline, [], ['t-eeee'], []).ok, false, 'a board draft stays refused');
});

test('afterOwnWrite: a clean write becomes the baseline', () => {
  assert.deepEqual(afterOwnWrite({ baseline: ['t-aaaa', 't-bbbb'], outstanding: [] }, ['t-aaaa']), { baseline: ['t-aaaa'], outstanding: [] });
});

test('staleLoad: a load that read before a later load or an own write does not observe', () => {
  // load A (seq 1) reads V1, entry X is added (V2), load B (seq 2) observes V2, then A arrives.
  assert.equal(staleLoad(1, 2, 0, 0), true, 'A would report X lost and move the baseline back');
  assert.equal(staleLoad(2, 1, 0, 0), false);
  assert.equal(staleLoad(3, 3, 0, 0), false);
  assert.equal(staleLoad(4, 3, 0, 1), true, 'an own write landed while the load read');
});

test('board copies and orphaned temp files are recognised; rotation counts board copies as rolling', () => {
  const board = copyName(Date.UTC(2026, 11, 1, 9, 0, 0, 1), 'copy', true);
  assert.equal(board, 'TODO-20261201-090000-001-board.copy');
  assert.ok(isBoardCopyName(board));
  assert.ok(isCopyName(board));
  assert.ok(!isBoardCopyName(copyName(0)));
  assert.ok(isCopyTempName(board + '.tmp-1-2-abc'));
  assert.ok(isCopyTempName(copyName(0, 'kept') + '.tmp-1'));
  assert.ok(!isCopyTempName('.gitignore.tmp-1'));
  assert.ok(!isCopyTempName(board));
  const names = [];
  for (let i = 0; i < 21; i++) names.push(copyName(Date.UTC(2026, 11, 1, 10, 0, i), 'copy', i % 2 === 0));
  assert.deepEqual(planRotation(names), [names[0]]);
  assert.equal(newestCopy(names), names[20]);
});

test('store.ts: the first guard step observes the activation read; template writes skip the baseline; prune waits', () => {
  assert.match(store, /if \(!this\.guardStarted\) \{\n\s*await this\.startGuard\(\);\n\s*await this\.observe\(read, readDone\);/);
  for (const op of ['scaffold', 'syncTemplates', 'autoHeal']) {
    assert.match(store, new RegExp(`this\\.writeIndex\\('${op}', [^;]*, \\[\\], true\\)`), op);
  }
  assert.match(store, /if \(staleLoad\(seq, this\.observedSeq, gen, this\.indexGen\)\)/);
  assert.match(store, /this\.lossReported \? 'entries were lost this session'/, 'prune held for the rest of the session');
  assert.match(store, /if \(!this\.prunedOrphans && observed && !hold\)/, 'a skipped load never prunes');
});

const { copyTime, planRetention, sanitizeBackupDays, DEFAULT_BACKUP_DAYS, MAX_COPIES } = require('../out-test/indexguard.js');

const DAY = 86400000;
const NOW = Date.UTC(2026, 11, 2, 12, 0, 0, 0);
// `count` copies, one every `stepMs`, the newest at `newest`, oldest first.
function copies(count, newest, stepMs, board = false) {
  const out = [];
  for (let i = count - 1; i >= 0; i--) out.push(copyName(newest - i * stepMs, 'copy', board));
  return out;
}

test('copyTime reads back the time copyName was called with; other names give undefined', () => {
  const t = Date.UTC(2026, 11, 1, 9, 5, 7, 3);
  assert.equal(copyTime(copyName(t)), t);
  assert.equal(copyTime(copyName(t, 'copy', true)), t);
  assert.equal(copyTime(copyName(t, 'kept')), t);
  assert.equal(copyTime(copyName(0)), 0);
  for (const name of ['.gitignore', 'TODO.md', 'notes.copy', 'TODO-20261301-000000-000.copy', copyName(t) + '.tmp-1']) {
    assert.equal(copyTime(name), undefined, name);
  }
});

test('the backup days setting: a whole number from 1 to 365 stays, anything else is 7', () => {
  assert.equal(DEFAULT_BACKUP_DAYS, 7);
  for (const v of [1, 7, 30, 365]) assert.equal(sanitizeBackupDays(v), v);
  for (const v of [0, -1, 1.5, '7', NaN, null, undefined, 366, Infinity]) assert.equal(sanitizeBackupDays(v), 7, String(v));
});

test('retention: 30 copies of the last 3 days at 7 days plan nothing', () => {
  const names = copies(30, NOW, 2 * 3600000);
  assert.deepEqual(planRetention(names, NOW, 7), { expired: [], overflow: [] });
});

test('retention: of 25 copies exactly the 3 older than 7 days are planned', () => {
  const recent = copies(22, NOW, 3600000);
  const old = copies(3, NOW - 8 * DAY, 3600000);
  const shuffled = [...recent, ...old].reverse();
  assert.deepEqual(planRetention(shuffled, NOW, 7), { expired: old, overflow: [] });
});

test('retention: of 21 copies all older than the window only the oldest goes; the 20 newest stay', () => {
  const names = copies(21, NOW - 30 * DAY, 3600000);
  assert.deepEqual(planRetention(names, NOW, 7), { expired: [names[0]], overflow: [] });
  assert.deepEqual(planRetention(names.slice(1), NOW, 7), { expired: [], overflow: [] });
});

test('retention: a copy at the window edge stays, one 1 ms older is planned', () => {
  const edge = NOW - 7 * DAY;
  const atEdge = copyName(edge);
  const before = copyName(edge - 1);
  const names = [before, atEdge, ...copies(20, NOW, 1000)];
  assert.deepEqual(planRetention(names, NOW, 7).expired, [before]);
});

test('retention: the same names give a larger plan at 1 day than at 30 days; future names are inside', () => {
  // 40 copies 12 h apart reach back 19.5 days; the name 5 s ahead of the clock is one of the 20 newest.
  const future = copyName(NOW + 5000);
  const names = [...copies(40, NOW, 12 * 3600000), future];
  const short = planRetention(names, NOW, 1).expired;
  const long = planRetention(names, NOW, 30).expired;
  assert.deepEqual(short, names.slice(0, 21));
  assert.deepEqual(long, []);
  assert.ok(!short.includes(future));
});

test('retention: over the bound the oldest in the window go, never the newest copy of a day', () => {
  assert.equal(MAX_COPIES, 2000);
  // 3 days x 10 copies, bound 12: 18 would have to go, but only day 1 lies outside the 20 newest,
  // and its last copy is the newest of its day.
  const day1 = copies(10, NOW - 2 * DAY, 60000);
  const names = [...day1, ...copies(10, NOW - DAY, 60000), ...copies(10, NOW, 60000)];
  assert.deepEqual(planRetention(names, NOW, 7, 12), { expired: [], overflow: day1.slice(0, 9) });
  // 60 hourly copies from 2026-11-30 01:00 to 2026-12-02 12:00 UTC, bound 30: the 30 oldest go,
  // skipping 2026-11-30 23:00, the last copy of that day.
  const hourly = copies(60, NOW, 3600000);
  assert.equal(hourly[22], 'TODO-20261130-230000-000.copy');
  const plan = planRetention(hourly, NOW, 7, 30);
  assert.deepEqual(plan.expired, []);
  assert.deepEqual(plan.overflow, [...hourly.slice(0, 22), ...hourly.slice(23, 31)]);
});

test('retention: board copies count like plain ones; kept, temp and foreign names are never planned', () => {
  const mixed = copies(21, NOW - 30 * DAY, 3600000).map((n, i) => (i % 2 ? n.replace('.copy', '-board.copy') : n));
  assert.deepEqual(planRetention(mixed, NOW, 7), { expired: [mixed[0]], overflow: [] });
  const foreign = ['.gitignore', 'TODO.md', 'notes.copy', copyName(NOW - 100 * DAY) + '.tmp-1', copyName(NOW - 100 * DAY, 'kept'), copyName(NOW, 'kept')];
  for (const [days, max] of [[1, MAX_COPIES], [7, 2], [365, 1]]) {
    const plan = planRetention([...foreign, ...copies(25, NOW - 2 * DAY, 3600000)], NOW, days, max);
    assert.deepEqual([...plan.expired, ...plan.overflow].filter((n) => foreign.includes(n)), [], `${days} days, bound ${max}`);
  }
});

test('store.ts: rolling copies rotate by the retention plan, kept copies by count, the days through a getter', () => {
  assert.ok(!store.includes('getConfiguration('), 'the store reads no configuration itself');
  assert.match(store, /private getBackupDays: \(\) => unknown/);
  assert.match(store, /planRetention\(names, Date\.now\(\), days\)/);
  assert.match(store, /for \(const name of planRotation\(names, kind\)\)/);
  assert.match(store, /this\.debugLog\('info', 'backup-days'/);
  assert.match(store, /this\.debugLog\('info', 'backup-bound'/);
  assert.equal(store.split('this.rotateCopies(').length - 1, 2, 'only after a new copy or a new kept copy');
  assert.equal(store.split('planRetention(').length - 1, 1);
});
