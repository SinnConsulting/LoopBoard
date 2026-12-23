'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const { toWebviewBoard } = require('../out-test/view.js');
const { TASK_DEFAULTS } = require('../out-test/model.js');

const source = fs.readFileSync(path.resolve(__dirname, '..', 'media', 'board.js'), 'utf8');

function extractBlock(marker, open, close) {
  const start = source.indexOf(marker);
  assert.ok(start >= 0, 'media/board.js must define ' + marker);
  let depth = 0;
  for (let i = source.indexOf(open, start); i < source.length; i++) {
    if (source[i] === open) depth++;
    else if (source[i] === close && --depth === 0) return source.slice(start, i + 1);
  }
  throw new Error('unbalanced ' + marker);
}

const calls = [];
const ctx = {
  h: (tag, props, ...kids) => ({
    tag, props, kids: kids.flat().filter((k) => k != null && k !== false),
    append(...more) { this.kids.push(...more); },
  }),
  idChip: () => 'id',
  questionChip: () => null,
  holdBadge: () => null,
  linkAnchor: () => null,
  tagNodes: () => null,
  pushToast: (...args) => calls.push(['toast', ...args]),
  revealTask: (...args) => calls.push(['reveal', ...args]),
};
vm.createContext(ctx);
vm.runInContext([
  extractBlock('const PHASE_META = [', '[', ']'),
  extractBlock('const TAG_PHASE_COLOR = {', '{', '}'),
  extractBlock('function dependencyState(', '{', '}'),
  extractBlock('function dependencyChips(', '{', '}'),
  extractBlock('function renderChips(', '{', '}'),
  'this.PHASE_META = PHASE_META; this.TAG_PHASE_COLOR = TAG_PHASE_COLOR;',
].join('\n'), ctx);
const { PHASE_META, TAG_PHASE_COLOR, dependencyState, renderChips } = ctx;

function entry(id, phase, over) {
  return Object.assign({
    id, title: id, phase, checked: false, isDraft: false, questions: [], hasDetailFile: true,
    worklog: [], links: [], dependsOn: [], feedback: [], unknownLines: [], raw: '',
  }, over);
}

const CASES = [
  { id: 't-draft', phase: 'new', draft: true, label: 'Draft' },
  { id: 't-new', phase: 'new', draft: false, label: 'New' },
  { id: 't-backlog', phase: 'backlog', draft: false, label: 'Backlog' },
  { id: 't-inprogress', phase: 'inprogress', draft: false, label: 'In Progress' },
  { id: 't-feedback', phase: 'feedback', draft: false, label: 'Feedback' },
  { id: 't-review', phase: 'review', draft: false, label: 'Review' },
  { id: 't-done', phase: 'done', draft: false, label: 'Done' },
  { id: 't-old', phase: 'done', draft: false, label: 'Done' },
  { id: 't-gone', phase: null, draft: false, label: 'not found' },
];

function dependencies(extraTasks = []) {
  const recent = Array.from({ length: 60 }, (_, i) => entry('t-r' + i, 'done'));
  const board = {
    preamble: '',
    done: [entry('t-done', 'done'), ...recent, entry('t-old', 'done')],
    tasks: [
      ...CASES.filter((c) => c.phase && c.phase !== 'done').map((c) => entry(c.id, c.phase, { isDraft: c.draft })),
      ...extraTasks,
      entry('t-waits', 'backlog', { dependsOn: [...CASES.map((c) => c.id), ...extraTasks.map((t) => t.id)] }),
    ],
  };
  const web = toWebviewBoard(board, 'ws', TASK_DEFAULTS, []);
  assert.equal(web.phases.done.some((t) => t.id === 't-old'), false, 't-old lies outside the 50 shown');
  return web.phases.backlog.find((t) => t.id === 't-waits').dependsOn;
}

test('the payload tells every dependency state apart and met stays "in DONE.md"', () => {
  assert.deepEqual(dependencies(), CASES.map((c) => ({ id: c.id, met: c.phase === 'done', phase: c.phase, draft: c.draft })));
});

test('an id in DONE.md is Done even while still in the index; a done index entry missing from DONE.md is unknown', () => {
  const [twice, stray] = dependencies([entry('t-r3', 'review', { isDraft: true }), entry('t-stray', 'done')]).slice(-2);
  assert.deepEqual(twice, { id: 't-r3', met: true, phase: 'done', draft: false });
  assert.deepEqual(stray, { id: 't-stray', met: false, phase: null, draft: false });
});

test('each state maps to its label, color, icon and border', () => {
  for (const [i, dep] of dependencies().entries()) {
    const { phase, label } = CASES[i];
    const active = phase !== null && phase !== 'done';
    assert.deepEqual({ ...dependencyState(dep, PHASE_META, TAG_PHASE_COLOR) }, {
      label,
      color: active ? TAG_PHASE_COLOR[phase] : null,
      icon: phase === 'done' ? 'check' : active ? null : 'warning',
      unmet: phase !== 'done',
    }, dep.id);
  }
  assert.equal(new Set(Object.values(TAG_PHASE_COLOR)).size, PHASE_META.length);
});

test('the chip draws the state, names it for screen readers and opens the target', () => {
  const chips = renderChips({ id: 't-waits', dependsOn: dependencies() }).kids.slice(1);
  assert.equal(chips.length, CASES.length);
  for (const [i, chip] of chips.entries()) {
    const { id, phase, label } = CASES[i];
    const [text, ...rest] = chip.kids;
    assert.equal(text, 'depends on ' + id + ' ');
    assert.equal(chip.props.class, phase === 'done' ? 'chip dep' : 'chip dep unmet', id);
    assert.equal(chip.props.title, 'Open ' + id + ' (' + label + ')');
    assert.equal(chip.props['aria-label'], chip.props.title);
    if (phase === 'done') {
      assert.deepEqual(rest.map((k) => k.props.class), ['codicon codicon-check']);
    } else if (phase === null) {
      assert.equal(rest[0].props.class, 'codicon codicon-warning');
      assert.equal(rest[1], ' not found');
    } else {
      assert.equal(rest.length, 1);
      assert.equal(rest[0].props.class, 'tag-status');
      assert.equal(rest[0].props.style.background, TAG_PHASE_COLOR[phase]);
      assert.deepEqual([...rest[0].kids], [label]);
    }
    calls.length = 0;
    chip.props.onclick();
    assert.deepEqual(calls, [phase === null
      ? ['toast', 'warning', id + ' not found']
      : ['reveal', id, phase]]);
  }
});
