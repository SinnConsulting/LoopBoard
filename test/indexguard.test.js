'use strict';
// Index guard for .loopboard/TODO.md (t-24da): the refusal, the loss check, the copy
// rotation and the prune hold are pure (src/indexguard.ts); the single write site in src/store.ts
// is pinned as source text, since the store cannot run in this suite.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
  indexIds, lostIds, checkIndexWrite, copyName, isCopyName, planRotation, newestCopy,
  pruneHold, describeLoss, ROLLING_COPIES, KEPT_COPIES,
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
  // Part 9 (t-24da): the held baseline was reversed by the human, so the board carries on.
  assert.match(m, /The board carries on with TODO\.md as it is now\.$/);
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
  assert.match(store, /this\.guard = afterOwnWrite\(this\.guard, writeIds\);/, 'the baseline moves on an own write');
});

// Part 8 (t-24da): a cut line and a complete one can have the same length, so nothing checks by length.
test('no cut-line check: indexguard.ts and store.ts name none of its parts, the loss warning is the only one', () => {
  const guard = fs.readFileSync(path.join(__dirname, '..', 'src', 'indexguard.ts'), 'utf8');
  for (const name of ['findCutLines', 'CutFinding', 'describeCut', 'cutKey', 'CUT_MIN_LENGTH', 'CUT_MIN_LINES', 'utf8Length']) {
    assert.ok(!guard.includes(name), `indexguard.ts: ${name}`);
    assert.ok(!store.includes(name), `store.ts: ${name}`);
  }
  assert.ok(!/look cut|lines? cut|cut lines/i.test(guard.split('\nimport ')[0]), 'header comment lists no cut lines');
  assert.ok(!store.includes('lastCutKey'));
  assert.ok(!store.includes('index-cut'));
  const pushes = store.split('\n').filter((l) => l.includes('indexWarnings.push('));
  assert.equal(pushes.length, 1);
  assert.match(pushes[0], /indexWarnings\.push\(describeLoss\(/);
});

test('the watcher pattern only matches *.md, so a copy never refreshes the board', () => {
  assert.match(store, /new vscode\.RelativePattern\(this\.folder, '\.loopboard\/\*\*\/\*\.md'\)/);
  assert.ok(!copyName(Date.now()).endsWith('.md'));
});

// Part 9 (t-24da, feedback 6): the held baseline of the review fix is reversed by the human. A
// readable version with a loss is reported once and accepted; only a blank one is held.
test('observeVersion: the first observation sets the baseline; a readable loss is reported once and accepted', () => {
  const start = observeVersion({ baseline: undefined, outstanding: [] }, ['t-aaaa', 't-bbbb'], []);
  assert.deepEqual(start, { state: { baseline: ['t-aaaa', 't-bbbb'], outstanding: [] }, lost: [], fresh: [] });

  const damaged = observeVersion(start.state, ['t-dddd'], []);
  assert.deepEqual(damaged.fresh, ['t-aaaa', 't-bbbb'], 'the reported case: all ids replaced by one draft');
  assert.deepEqual(damaged.state, { baseline: ['t-dddd'], outstanding: [] }, 'the loaded version is the baseline');

  const refresh = observeVersion(damaged.state, ['t-dddd'], []);
  assert.deepEqual(refresh, { state: { baseline: ['t-dddd'], outstanding: [] }, lost: [], fresh: [] }, 'a refresh reports nothing');

  const emptied = observeVersion(start.state, [], [], true);
  assert.deepEqual(emptied.state, { baseline: ['t-aaaa', 't-bbbb'], outstanding: ['t-aaaa', 't-bbbb'] }, 'a blank version is held');
  assert.equal(checkIndexWrite(emptied.state.baseline, [], ['t-eeee'], []).ok, false,
    'a draft on the emptied index is refused after the refresh too, not only inside the debounce');
});

test('the reported case: one entry removed by hand, then a draft in the same session is accepted', () => {
  const base = observeVersion({ baseline: undefined, outstanding: [] }, ['t-aaaa', 't-bbbb', 't-cccc'], []).state;
  const removed = observeVersion(base, ['t-aaaa', 't-cccc'], []);
  assert.deepEqual(removed.fresh, ['t-bbbb']);
  const again = observeVersion(removed.state, ['t-aaaa', 't-cccc'], []);
  assert.deepEqual(again.lost, []);
  assert.deepEqual(again.fresh, []);
  assert.deepEqual(checkIndexWrite(again.state.baseline, ['t-aaaa', 't-cccc'], ['t-aaaa', 't-cccc', 't-dddd'], []), { ok: true });
});

test('every id replaced by one new draft outside the board: reported once, then a board draft is accepted', () => {
  const base = { baseline: ['t-aaaa', 't-bbbb'], outstanding: [] };
  const replaced = observeVersion(base, ['t-dddd'], []);
  assert.deepEqual(replaced.fresh, ['t-aaaa', 't-bbbb']);
  const again = observeVersion(replaced.state, ['t-dddd'], []);
  assert.deepEqual([again.lost, again.fresh], [[], []]);
  assert.deepEqual(checkIndexWrite(again.state.baseline, ['t-dddd'], ['t-dddd', 't-eeee'], []), { ok: true });
});

test('a blank or unreadable version is held: the lost ids stay outstanding and in the baseline', () => {
  const base = { baseline: ['t-aaaa', 't-bbbb'], outstanding: [] };
  const blank = observeVersion(base, [], [], true);
  assert.deepEqual(blank, { state: { baseline: ['t-aaaa', 't-bbbb'], outstanding: ['t-aaaa', 't-bbbb'] }, lost: ['t-aaaa', 't-bbbb'], fresh: ['t-aaaa', 't-bbbb'] });
  const partly = observeVersion({ baseline: ['t-aaaa', 't-bbbb'], outstanding: ['t-aaaa'] }, [], [], true);
  assert.deepEqual(partly.fresh, ['t-bbbb'], 'fresh: the lost ids that were not outstanding before');
});

test('a draft on a held blank version is refused, also after a second blank observation', () => {
  const first = observeVersion({ baseline: ['t-aaaa', 't-bbbb'], outstanding: [] }, [], [], true);
  assert.equal(checkIndexWrite(first.state.baseline, [], ['t-eeee'], []).ok, false);
  const second = observeVersion(first.state, [], [], true);
  assert.deepEqual(second.fresh, [], 'not reported again');
  assert.deepEqual(checkIndexWrite(second.state.baseline, [], ['t-eeee'], []), { ok: false, stage: 'read', missing: ['t-aaaa', 't-bbbb'] });
});

test('the next readable version after a held blank one becomes the baseline; only new losses are fresh', () => {
  const held = observeVersion({ baseline: ['t-aaaa', 't-bbbb', 't-cccc'], outstanding: [] }, [], [], true).state;
  const readable = observeVersion(held, ['t-aaaa'], []);
  assert.deepEqual(readable.state, { baseline: ['t-aaaa'], outstanding: [] });
  assert.deepEqual(readable.fresh, [], 't-bbbb and t-cccc were reported with the blank version');
  const heldOne = observeVersion({ baseline: ['t-aaaa', 't-bbbb'], outstanding: [] }, [], [], true).state;
  const withNew = observeVersion({ baseline: [...heldOne.baseline, 't-cccc'], outstanding: heldOne.outstanding }, ['t-aaaa'], []);
  assert.deepEqual(withNew.fresh, ['t-cccc'], 'an id that was never outstanding is fresh');
  assert.deepEqual(withNew.state, { baseline: ['t-aaaa'], outstanding: [] });
});

test('observeVersion: an id that reached DONE.md is not lost; a new loss on top is fresh', () => {
  const o = observeVersion({ baseline: ['t-aaaa', 't-bbbb', 't-cccc'], outstanding: ['t-cccc'] }, ['t-aaaa'], ['t-bbbb']);
  assert.deepEqual(o.lost, ['t-cccc']);
  assert.deepEqual(o.fresh, []);
  const more = observeVersion({ baseline: ['t-aaaa', 't-cccc'], outstanding: ['t-cccc'] }, [], []);
  assert.deepEqual(more.fresh, ['t-aaaa']);
});

// The review's failed scenario: TODO.md emptied while no window was open. Activation heals it
// (a template write) BEFORE the first load; the session must still report the loss once. Part 9:
// the read is passed as blank, and the healed file, a readable version, ends the hold.
test('a loss before activation is reported once although heal writes before the first load', () => {
  const fromCopy = { baseline: ['t-aaaa', 't-bbbb'], outstanding: [] }; // newest copy at session start
  const heal = observeVersion(fromCopy, indexIds(''), [], true); // writeIndex observes its read first
  assert.deepEqual(heal.fresh, ['t-aaaa', 't-bbbb']);
  assert.deepEqual(checkIndexWrite(undefined, [], indexIds('# TODO\n'), []), { ok: true }, 'the template write itself passes');
  const afterHeal = afterOwnWrite(heal.state, indexIds('# TODO\n'));
  assert.deepEqual(afterHeal, { baseline: ['t-aaaa', 't-bbbb'], outstanding: ['t-aaaa', 't-bbbb'] }, 'heal does not absorb the loss');
  const firstLoad = observeVersion(afterHeal, indexIds('# TODO\n'), [], false);
  assert.deepEqual(firstLoad.fresh, [], 'not reported a second time');
  assert.deepEqual(firstLoad.state.outstanding, [], 'nothing is outstanding');
  assert.deepEqual(checkIndexWrite(firstLoad.state.baseline, [], ['t-eeee'], []), { ok: true }, 'a board draft is accepted');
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

// ---- part 9 (t-24da, feedback 6): no lock after an outside removal, a refusal says why ----

const { describeRefusal } = require('../out-test/indexguard.js');
const DASHES = /[\u2013\u2014]/;

test('the loss warning: an accepted version carries on, a held one says edits stay refused while empty', () => {
  const accepted = describeLoss(['t-0001'], '.loopboard/backup/TODO-20261201-090507-003.kept');
  assert.match(accepted, /^LoopBoard: 1 entry vanished .*\(t-0001\)\. A full copy from before is kept at \.loopboard\/backup\/TODO-20261201-090507-003\.kept/);
  assert.match(accepted, /The board carries on with TODO\.md as it is now\.$/);
  assert.ok(!accepted.includes('refused'));
  const held = describeLoss(['t-0001', 't-0002'], undefined, true);
  assert.match(held, /2 entries vanished.*No copy of the earlier version exists\. Board edits stay refused while TODO\.md is empty or unreadable\.$/);
  assert.ok(!DASHES.test(accepted + held));
});

test('describeRefusal: a lossy read names up to 5 ids, a blank read says empty or unreadable, a dropping write names its ids', () => {
  const ids = ['t-0001', 't-0002', 't-0003', 't-0004', 't-0005', 't-0006'];
  const read = describeRefusal({ stage: 'read', missing: ids }, false);
  assert.equal(read, 'TODO.md lost entries on disk since the board last read it (t-0001, t-0002, t-0003, t-0004, t-0005, and 1 more).');
  assert.equal(describeRefusal({ stage: 'read', missing: ['t-0001'] }, true), 'TODO.md is empty or could not be read.');
  assert.equal(describeRefusal({ stage: 'write', missing: ['t-0002'] }, false), 'The write would have dropped entries from TODO.md (t-0002).');
  for (const [v, b] of [[{ stage: 'read', missing: ids }, false], [{ stage: 'read', missing: ids }, true], [{ stage: 'write', missing: ids }, false]]) {
    assert.ok(!DASHES.test(describeRefusal(v, b)));
  }
});

test('store.ts: observe passes blankness to the guard and the warning; index-lost names its decision; index-restored says readable again', () => {
  assert.match(store, /const blank = text === undefined \|\| !text\.trim\(\);/);
  assert.match(store, /const o = observeVersion\(this\.guard, loaded, done, blank\);/);
  assert.match(store, /this\.indexWarnings\.push\(describeLoss\(o\.fresh, kept, blank\)\);/);
  const lost = store.split('\n').find((l) => l.includes("this.debugLog('info', 'index-lost'"));
  assert.ok(lost.includes('${decision}'), 'the line says whether the version became the baseline or is held');
  assert.match(store, /'version held, board edits refused while TODO\.md is empty or unreadable' : 'version accepted as the baseline, board edits go on'/);
  const restored = store.split('\n').find((l) => l.includes("this.debugLog('info', 'index-restored'"));
  assert.match(restored, /TODO\.md is readable again/);
  assert.ok(!/back in TODO\.md/.test(restored), 'no claim that the lost ids are back');
});

test('store.ts: every refused index write returns its reason as message; other conflicts carry none', () => {
  const refusals = store.split('\n').filter((l) => l.includes('this.writeIndex(') && l.includes("return { status: 'conflict'"));
  assert.equal(refusals.length, 9);
  for (const l of refusals) assert.ok(l.includes('message: this.refusal'), l.trim());
  assert.match(store, /this\.refusal = describeRefusal\(verdict, read === undefined \|\| !read\.trim\(\)\);\n\s*return false;/);
  assert.match(store, /if \(!written\) return \{ status: 'conflict', message: this\.refusal \};/, 'resolvePendingLinks');
  assert.match(store, /async resolvePendingLinks\([^)]*\): Promise<SaveOutcome> \{/);
  assert.match(store, /status = 'conflict';\n\s*message = this\.refusal;/, 'reorder');
  assert.match(store, /export type ReorderOutcome = \{ status: MoveOutcome; message\?: string \};/);
  assert.match(store, /detail = `conflict \(index write refused: \$\{message\}\)`;/, 'the reorder line names the reason');
  assert.match(store, /this\.debugLog\('info', 'demote', `\$\{taskId\} -> conflict \(not backlog\)`\);\n\s*return \{ status: 'conflict' \};/);
  assert.match(store, /no longer ready to auto-promote\)`\);\n\s*return \{ status: 'conflict' \};/);
});
