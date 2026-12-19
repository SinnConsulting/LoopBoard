const test = require('node:test');
const assert = require('node:assert/strict');
const F = require('../out-test/roleloopsform');
const R = require('../out-test/roleloops');
const { APPLIES_RESTART_TAIL } = require('../out-test/settingsform');

const text = (obj) => JSON.stringify(obj, null, 2) + '\n';
const base = () => ({
  version: 3,
  loops: [
    { id: 'steward', name: 'Steward', command: '/steward run', extra: { keep: true } },
    { id: 'bill', command: '/bill', model: 'sonnet' },
  ],
});
const set = (index, id, field, value, baseValue) => ({ kind: 'set', index, id, field, value, base: baseValue });

test('rows: no file, blank file and empty loops give no rows; a file error gives the error', () => {
  for (const t of [undefined, '', '  \n', text({ loops: [] })]) assert.deepEqual(F.roleLoopRows(t), { ok: true, rows: [] });
  const bad = F.roleLoopRows('{ nope');
  assert.equal(bad.ok, false);
  assert.equal(bad.error, R.parseRoleLoops('{ nope').error);
  assert.deepEqual(F.roleLoopRows('[]'), { ok: false, error: 'the top level is not an object' });
});

test('rows carry the raw strings, the host reasons and non-object elements', () => {
  const r = F.roleLoopRows(text({ loops: [{ id: 'a', command: 'nope', model: 'gpt' }, 7, { id: 'b', command: '/b', state: 5 }] }));
  assert.equal(r.ok, true);
  assert.equal(r.rows.length, 3);
  assert.equal(r.rows[0].command, 'nope');
  assert.equal(r.rows[0].model, 'gpt');
  assert.ok(r.rows[0].problems.length >= 2);
  assert.equal(r.rows[1].isObject, false);
  assert.deepEqual(r.rows[1].problems, ['entry is not an object']);
  assert.equal(r.rows[2].state, '');
  assert.deepEqual(r.rows[2].problems, ['state is not a string']);
});

test('set: applies one field, keeps unknown keys and positions, canonical and a fixpoint', () => {
  const r = F.editRoleLoops(text(base()), set(1, 'bill', 'name', '  Billing  ', ''));
  assert.equal(r.status, 'applied');
  const out = JSON.parse(r.text);
  assert.equal(out.version, 3);
  assert.deepEqual(out.loops[0], base().loops[0]);
  assert.deepEqual(out.loops[1], { id: 'bill', command: '/bill', model: 'sonnet', name: 'Billing' });
  assert.ok(r.text.endsWith('}\n') && r.text.includes('\n  "loops": ['));
  assert.ok(R.parseRoleLoops(r.text).ok);
  assert.equal(F.serializeRoleLoops(JSON.parse(r.text)), r.text);
  assert.equal(r.detail, 'bill name = "Billing"');
});

test('set: clearing an optional field deletes the key, never writes an empty string', () => {
  const r = F.editRoleLoops(text(base()), set(1, 'bill', 'model', '', 'sonnet'));
  assert.equal(r.status, 'applied');
  assert.deepEqual(JSON.parse(r.text).loops[1], { id: 'bill', command: '/bill' });
  assert.ok(!r.text.includes('""'));
  assert.equal(F.editRoleLoops(text(base()), set(1, 'bill', 'command', ' ', '/bill')).status, 'refused');
});

test('set: same value is a noop; another value on disk is a conflict; a moved entry is a conflict', () => {
  assert.equal(F.editRoleLoops(text(base()), set(1, 'bill', 'model', 'sonnet', 'opus')).status, 'noop');
  assert.equal(F.editRoleLoops(text(base()), set(1, 'bill', 'effort', '', '')).status, 'noop');
  const c = F.editRoleLoops(text(base()), set(1, 'bill', 'model', 'fable', 'opus'));
  assert.equal(c.status, 'conflict');
  assert.match(c.reason, /disk wins/);
  assert.equal(F.editRoleLoops(text(base()), set(0, 'bill', 'model', 'fable', 'sonnet')).status, 'conflict');
  assert.equal(F.editRoleLoops(text(base()), set(5, 'bill', 'model', 'fable', 'sonnet')).status, 'conflict');
  assert.equal(F.editRoleLoops(undefined, set(0, 'bill', 'model', 'fable', 'sonnet')).status, 'conflict');
});

test('refusals: every rule a page edit or add can break, with the host reason, writes nothing', () => {
  const t = text(base());
  const refused = [
    [set(0, 'steward', 'command', 'steward', '/steward run'), /command must be one line/],
    [set(0, 'steward', 'command', '/' + 'x'.repeat(300), '/steward run'), /at most 300/],
    [set(0, 'steward', 'command', '/a\u0007b', '/steward run'), /control characters/],
    [set(0, 'steward', 'name', 'x'.repeat(41), 'Steward'), /name must be 1 to 40/],
    [set(0, 'steward', 'name', 'a\u0001b', 'Steward'), /name must be/],
    [set(0, 'steward', 'name', 'Orchestrator', 'Steward'), /label "Orchestrator" is reserved/],
    [set(0, 'steward', 'name', 'fable', 'Steward'), /reserved/],
    [set(0, 'steward', 'name', 'BILL', 'Steward'), /^bill: label "bill" is used by an earlier entry$/],
    [set(0, 'steward', 'model', 'gpt', ''), /model must be one of/],
    [set(0, 'steward', 'effort', 'huge', ''), /effort must be one of/],
    [set(0, 'steward', 'state', '../x.md', ''), /state must be a workspace-relative path/],
    [set(0, 'steward', 'state', '/abs.md', ''), /state must be/],
    [{ kind: 'add', entry: { id: 'Bad', command: '/x' } }, /id must be 1 to 24/],
    [{ kind: 'add', entry: { id: 'orchestrator', command: '/x' } }, /id "orchestrator" is reserved/],
    [{ kind: 'add', entry: { id: 'x'.repeat(25), command: '/x' } }, /id must be/],
    [{ kind: 'add', entry: { id: 'steward', command: '/x' } }, /id "steward" is used by an earlier entry/],
    [{ kind: 'add', entry: { id: 'opus', command: '/x' } }, /label "opus" is reserved/],
    [{ kind: 'add', entry: { id: 'other', name: 'steward', command: '/x' } }, /used by an earlier entry/],
    [{ kind: 'add', entry: { id: 'other' } }, /command is required/],
    [{ kind: 'add', entry: { command: '/x' } }, /id is required/],
  ];
  for (const [edit, re] of refused) {
    const r = F.editRoleLoops(t, edit);
    assert.equal(r.status, 'refused', JSON.stringify(edit));
    assert.match(r.reason, re, JSON.stringify(edit));
    assert.equal(r.text, undefined);
  }
});

test('refusal: an edit that would flag ANOTHER entry is refused', () => {
  const t = text({ loops: [{ id: 'a', command: '/a' }, { id: 'b', name: 'Zed', command: '/b' }] });
  const r = F.editRoleLoops(t, set(0, 'a', 'name', 'zed', ''));
  assert.equal(r.status, 'refused');
  assert.match(r.reason, /used by an earlier entry/);
});

test('refusal: an invalid value replacing an invalid value is still refused', () => {
  const t = text({ loops: [{ id: 'a', command: 'bad' }] });
  assert.equal(F.editRoleLoops(t, set(0, 'a', 'command', 'worse', 'bad')).status, 'refused');
  const fixed = F.editRoleLoops(t, set(0, 'a', 'command', '/good', 'bad'));
  assert.equal(fixed.status, 'applied');
});

test('add: appends in schema key order; the first add creates the file shape', () => {
  const r = F.editRoleLoops(text(base()), { kind: 'add', entry: { state: 'a.md', command: ' /n ', id: 'next', effort: 'high', name: '', model: '' } });
  assert.equal(r.status, 'applied');
  const loops = JSON.parse(r.text).loops;
  assert.equal(loops.length, 3);
  assert.deepEqual(Object.keys(loops[2]), ['id', 'command', 'effort', 'state']);
  assert.equal(loops[2].command, '/n');
  assert.equal(r.detail, 'next added');
  for (const empty of [undefined, '', ' \n']) {
    const first = F.editRoleLoops(empty, { kind: 'add', entry: { id: 'one', command: '/one' } });
    assert.equal(first.text, text({ loops: [{ id: 'one', command: '/one' }] }));
  }
});

test('remove: by position and id; the last one leaves an empty loops array; a moved entry conflicts', () => {
  const r = F.editRoleLoops(text(base()), { kind: 'remove', index: 0, id: 'steward' });
  assert.equal(r.status, 'applied');
  assert.deepEqual(JSON.parse(r.text), { version: 3, loops: [base().loops[1]] });
  const last = F.editRoleLoops(text({ loops: [{ id: 'a', command: '/a' }] }), { kind: 'remove', index: 0, id: 'a' });
  assert.equal(last.text, text({ loops: [] }));
  assert.equal(F.editRoleLoops(text(base()), { kind: 'remove', index: 0, id: 'bill' }).status, 'conflict');
  const odd = F.editRoleLoops(text({ loops: [7, { id: 'a', command: '/a' }] }), { kind: 'remove', index: 0, id: '' });
  assert.deepEqual(JSON.parse(odd.text).loops, [{ id: 'a', command: '/a' }]);
});

test('a file with a file-level error is never written', () => {
  for (const t of ['{ "loops": [', '[]', '{"loops": 3}', '{}']) {
    for (const edit of [{ kind: 'add', entry: { id: 'a', command: '/a' } }, { kind: 'remove', index: 0, id: 'a' }, set(0, 'a', 'name', 'x', '')]) {
      const r = F.editRoleLoops(t, edit);
      assert.equal(r.status, 'unparseable');
      assert.match(r.reason, /^LOOP\.json does not parse: /);
    }
  }
});

test('message shapes are validated before anything else', () => {
  assert.equal(F.toRoleLoopEdit('set', { index: 0, id: 'a', field: 'name', value: 'x', base: '' }).ok, true);
  assert.equal(F.toRoleLoopEdit('set', { index: 0, id: 'a', field: 'id', value: 'x', base: '' }).ok, false);
  assert.equal(F.toRoleLoopEdit('set', { index: 1.5, id: 'a', field: 'name', value: 'x', base: '' }).ok, false);
  assert.equal(F.toRoleLoopEdit('set', { index: -1, id: 'a', field: 'name', value: 'x', base: '' }).ok, false);
  assert.equal(F.toRoleLoopEdit('set', { index: 0, id: 'a', field: 'name', value: 3, base: '' }).ok, false);
  assert.equal(F.toRoleLoopEdit('remove', { index: '0', id: 'a' }).ok, false);
  assert.equal(F.toRoleLoopEdit('add', { entry: { id: 'a', command: 5 } }).ok, false);
  assert.deepEqual(F.toRoleLoopEdit('add', { entry: { id: 'a', command: '/a', evil: 'x' } }), { ok: true, edit: { kind: 'add', entry: { id: 'a', command: '/a' } } });
  assert.equal(F.toRoleLoopEdit('rename', {}).ok, false);
});

test('section model: rows, error, no directory; default options show the Orchestrator values', () => {
  const orch = { model: 'opus', effort: 'medium' };
  const s = F.buildRoleLoopsSection(text(base()), true, 'repo', orch);
  assert.equal(s.state, 'rows');
  assert.equal(s.rows.length, 2);
  assert.deepEqual(s.models, R.ROLE_MODELS);
  assert.deepEqual(s.efforts, R.ROLE_EFFORTS);
  assert.equal(s.defaultModel, 'opus');
  assert.equal(s.defaultEffort, 'medium');
  const e = F.buildRoleLoopsSection('{', true, 'repo', orch);
  assert.equal(e.state, 'error');
  assert.equal(e.error, `LOOP.json: ${R.parseRoleLoops('{').error}`);
  assert.equal(F.buildRoleLoopsSection(text(base()), false, 'repo', orch).state, 'nodir');
});

test('page texts name the section and the file, without an em dash', () => {
  for (const t of [F.SETTINGS_SCOPE_TEXT, F.SETTINGS_FOOTER_TEXT]) {
    assert.match(t, /Role loops/);
    assert.match(t, /\.loopboard\/LOOP\.json/);
  }
  const note = F.roleLoopsProjectNote('my-repo');
  assert.match(note, /my-repo/);
  assert.match(note, /LOOP\.json/);
  assert.match(note, /id of a row is fixed/);
  assert.ok(F.ROLE_LOOPS_APPLIES_TEXT.includes(APPLIES_RESTART_TAIL));
  for (const t of [F.SETTINGS_SCOPE_TEXT, F.SETTINGS_FOOTER_TEXT, note, F.ROLE_LOOPS_APPLIES_TEXT]) assert.ok(!/[\u2013\u2014\u2015]/.test(t));
});

test('contextLimit on the page: set, clear, refusal with the host reason, add writes it last, placeholder shows the global value', () => {
  const t = text(base());
  const setIt = F.editRoleLoops(t, set(1, 'bill', 'contextLimit', ' 40% ', ''));
  assert.equal(setIt.status, 'applied');
  assert.equal(JSON.parse(setIt.text).loops[1].contextLimit, '40%');
  const cleared = F.editRoleLoops(setIt.text, set(1, 'bill', 'contextLimit', '', '40%'));
  assert.equal(cleared.status, 'applied');
  assert.ok(!('contextLimit' in JSON.parse(cleared.text).loops[1]));
  for (const bad of ['40', '0%', '101%', '120K', '1.5k']) {
    const r = F.editRoleLoops(t, set(1, 'bill', 'contextLimit', bad, ''));
    assert.equal(r.status, 'refused', bad);
    assert.equal(r.reason, R.CONTEXT_LIMIT_PROBLEM, bad);
  }
  const added = F.editRoleLoops(t, { kind: 'add', entry: { contextLimit: '120k', id: 'next', command: '/n', state: 'a.md' } });
  assert.equal(added.status, 'applied');
  assert.deepEqual(Object.keys(JSON.parse(added.text).loops[2]), ['id', 'command', 'state', 'contextLimit']);
  assert.equal(F.editRoleLoops(t, { kind: 'add', entry: { id: 'next', command: '/n', contextLimit: '40' } }).status, 'refused');
  const rows = F.roleLoopRows(setIt.text);
  assert.equal(rows.rows[1].contextLimit, '40%');
  assert.equal(F.buildRoleLoopsSection(t, true, 'p', { model: 'opus', effort: 'low' }, 35).contextLimitPlaceholder, '35% (global)');
  assert.ok(F.ROLE_LOOP_FIELDS.includes('contextLimit'));
  assert.equal(F.toRoleLoopEdit('set', { index: 0, id: 'steward', field: 'contextLimit', value: '40%', base: '' }).ok, true);
});
