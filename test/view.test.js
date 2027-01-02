'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { parseDone } = require('../out-test/parser.js');
const { computeBadge, waitsFor, toWebviewBoard, computeConcurrency } = require('../out-test/view.js');
const { TASK_DEFAULTS } = require('../out-test/model.js');
const D = { ...TASK_DEFAULTS, worker: 'opus' };

function task(over) {
  return Object.assign(
    {
      id: 't-x', title: 'T', phase: 'backlog', checked: false, isDraft: false,
      questions: [], hasDetailFile: true,
      worklog: [], links: [], dependsOn: [], feedback: [], unknownLines: [],
      raw: '',
    },
    over
  );
}

const OPEN = { text: 'q', answer: '  ' };
const GIVEN = { text: 'q', answer: 'yes' };
const WAITS = [
  ['an unanswered question in New', { phase: 'new', questions: [GIVEN, OPEN] }, 'questions'],
  ['an unanswered question in Feedback', { phase: 'feedback', questions: [OPEN] }, 'questions'],
  ['an unanswered question on a draft', { phase: 'new', isDraft: true, questions: [OPEN] }, 'questions'],
  ['an unanswered question on a New story on hold', { phase: 'new', groomer: 'none', questions: [OPEN] }, null],
  ['an unanswered question on a draft on hold', { phase: 'new', isDraft: true, groomer: 'none', questions: [GIVEN, OPEN] }, null],
  ['an unanswered question on a Feedback story on hold', { phase: 'feedback', groomer: 'none', questions: [OPEN] }, 'questions'],
  ['an unanswered question beside feedback on a Feedback story on hold', { phase: 'feedback', groomer: 'none', questions: [OPEN], feedback: ['x'] }, 'questions'],
  ['an unanswered question beside pending feedback', { phase: 'feedback', questions: [OPEN], feedback: ['x'] }, 'questions'],
  ['a delivery in Review', { phase: 'review' }, 'review'],
  ['a groomed New story with nothing open', { phase: 'new' }, 'promote'],
  ['a Review story with pending feedback goes back to work', { phase: 'review', feedback: ['x'] }, null],
  ['a New story with answers that are not folded in', { phase: 'new', questions: [GIVEN] }, null],
  ['a New story with pending feedback', { phase: 'new', feedback: ['x'] }, null],
  ['a New story on hold', { phase: 'new', groomer: 'none' }, null],
  ['a New story on hold with every answer given', { phase: 'new', groomer: 'none', questions: [GIVEN] }, null],
  ['a New story on hold with pending feedback', { phase: 'new', groomer: 'none', feedback: ['x'] }, null],
  ['a Feedback story on hold with every answer given', { phase: 'feedback', groomer: 'none', questions: [GIVEN] }, null],
  ['a Feedback story on hold with pending feedback', { phase: 'feedback', groomer: 'none', feedback: ['x'] }, null],
  ['a delivery in Review whose groomer is none', { phase: 'review', groomer: 'none' }, 'review'],
  ['a draft without a question', { phase: 'new', isDraft: true }, null],
  ['a Feedback story with every answer given', { phase: 'feedback', questions: [GIVEN] }, null],
  ['a Backlog story', { phase: 'backlog' }, null],
  ['a Backlog story with a leftover blank question', { phase: 'backlog', questions: [OPEN] }, null],
  ['a story In Progress', { phase: 'inprogress' }, null],
];

test('waitsFor: each of the three rules and each reason not to wait', () => {
  for (const [name, over, want] of WAITS) assert.equal(waitsFor(task(over)), want, name);
});

test('the badge counts exactly the waiting stories, and the payload carries the same answer per story', () => {
  const board = { preamble: '', done: parseDone('## Tasks\n\n- [x] D\n  - id: t-done\n'), tasks: WAITS.map(([, over], i) => task({ id: `t-${i}`, ...over })) };
  const b = computeBadge(board);
  assert.deepEqual(b, { count: 9, questions: 6, review: 2, promote: 1 });
  const web = toWebviewBoard(board, 'ws', D, []);
  assert.deepEqual(web.badge, b);
  const sent = Object.values(web.phases).flat();
  assert.equal(sent.filter((t) => t.waitsFor !== null).length, b.count);
  for (const [i, [name, , want]] of WAITS.entries()) assert.equal(sent.find((t) => t.id === `t-${i}`).waitsFor, want, name);
  assert.equal(web.phases.done[0].waitsFor, null);
});

test('dependency marked met when its id is in DONE (IndexEntry[])', () => {
  const board = {
    preamble: '',
    done: parseDone('## Tasks\n\n- [x] dep\n  - id: t-9c2e\n  - completed: 2026-07-01'),
    tasks: [task({ id: 't-dd01', dependsOn: ['t-9c2e', 't-missing'] })],
  };
  const web = toWebviewBoard(board, 'ws', D, []);
  const card = web.phases.backlog[0];
  assert.equal(card.dependsOn[0].met, true);
  assert.equal(card.dependsOn[1].met, false);
});

test('hasDetailFile flows to the webview payload', () => {
  const board = {
    preamble: '', done: [],
    tasks: [task({ id: 't-1', phase: 'new', hasDetailFile: false })],
  };
  const web = toWebviewBoard(board, 'ws', D, []);
  assert.equal(web.phases.new[0].hasDetailFile, false);
});

test('groomer: none reaches the webview payload uncoerced', () => {
  const board = {
    preamble: '', done: [],
    tasks: [task({ id: 't-1', phase: 'new', groomer: 'none' })],
  };
  const web = toWebviewBoard(board, 'ws', D, []);
  assert.equal(web.phases.new[0].groomer, 'none');
});

test('feedback maps to the feedback[] item list on every phase (t-ae10); the note field is gone', () => {
  const board = {
    preamble: '', done: [],
    tasks: [
      task({ id: 't-1', phase: 'inprogress', feedback: ['a', 'b'] }),
      task({ id: 't-2', phase: 'review', feedback: ['c'] }),
      task({ id: 't-3', phase: 'backlog' }),
    ],
  };
  const web = toWebviewBoard(board, 'ws', D, []);
  assert.deepEqual(web.phases.inprogress[0].feedback, ['a', 'b']);
  assert.deepEqual(web.phases.review[0].feedback, ['c']);
  assert.deepEqual(web.phases.backlog[0].feedback, [], 'no feedback = empty list, not null');
  assert.equal('note' in web.phases.inprogress[0], false);
});

test('computeConcurrency: nothing In Progress → empty status, no message, not breached', () => {
  const board = {
    preamble: '', done: [],
    tasks: [task({ id: 't-1', phase: 'backlog' }), task({ id: 't-2', phase: 'new' })],
  };
  const c = computeConcurrency(board, 'opus');
  assert.equal(c.inProgress.length, 0);
  assert.equal(c.skipped.length, 0);
  assert.equal(c.breached, false);
  assert.equal(c.message, null);
});

test('computeConcurrency: one In Progress + a Backlog task → Active Queue names the in-progress task', () => {
  const board = {
    preamble: '', done: [],
    tasks: [
      task({ id: 't-run', title: 'Running', phase: 'inprogress', model: 'sonnet' }),
      task({ id: 't-prep', title: 'Prepared', phase: 'backlog' }),
    ],
  };
  const c = computeConcurrency(board, 'opus');
  assert.deepEqual(c.inProgress, [{ id: 't-run', title: 'Running', model: 'sonnet', effort: 'medium', head: 'Sonnet Medium' }]);
  assert.deepEqual(c.skipped, [{ id: 't-prep', title: 'Prepared' }]);
  assert.equal(c.breached, false);
  assert.equal(c.message, 'Active Queue: t-run (sonnet)');
});

test('computeConcurrency: in-progress task with no model: falls back to the default model', () => {
  const board = {
    preamble: '', done: [],
    tasks: [task({ id: 't-run', phase: 'inprogress' }), task({ id: 't-prep', phase: 'backlog' })],
  };
  const c = computeConcurrency(board, 'opus');
  assert.equal(c.inProgress[0].model, 'opus');
  assert.equal(c.message, 'Active Queue: t-run (opus)');
});

test('computeConcurrency: In Progress but no Backlog waiting → no Active Queue message', () => {
  const board = {
    preamble: '', done: [],
    tasks: [task({ id: 't-run', phase: 'inprogress' }), task({ id: 't-n', phase: 'new' })],
  };
  const c = computeConcurrency(board, 'opus');
  assert.equal(c.inProgress.length, 1);
  assert.equal(c.skipped.length, 0);
  assert.equal(c.message, null);
});

test('computeConcurrency: more than one In Progress → breached, Active Queue lists all of them', () => {
  const board = {
    preamble: '', done: [],
    tasks: [
      task({ id: 't-a', phase: 'inprogress', model: 'opus' }),
      task({ id: 't-b', phase: 'inprogress', model: 'fable' }),
      task({ id: 't-prep', phase: 'backlog' }),
    ],
  };
  const c = computeConcurrency(board, 'opus');
  assert.equal(c.inProgress.length, 2);
  assert.equal(c.breached, true);
  assert.equal(c.message, 'Active Queue: t-a (opus), t-b (fable)');
});

test('computeConcurrency flows onto the WebBoard payload', () => {
  const board = {
    preamble: '', done: [],
    tasks: [task({ id: 't-run', phase: 'inprogress', model: 'sonnet' }), task({ id: 't-prep', phase: 'backlog' })],
  };
  const web = toWebviewBoard(board, 'ws', D, []);
  assert.equal(web.concurrency.message, 'Active Queue: t-run (sonnet)');
});

test('DONE entries render from the slim IndexEntry (no detail)', () => {
  const board = {
    preamble: '',
    done: parseDone('## Tasks\n\n- [x] Shipped\n  - id: t-1\n  - model: sonnet\n  - completed: 2026-07-01'),
    tasks: [],
  };
  const web = toWebviewBoard(board, 'ws', D, []);
  assert.equal(web.phases.done.length, 1);
  assert.equal(web.phases.done[0].title, 'Shipped');
  assert.equal(web.phases.done[0].completed, '2026-07-01');
  assert.equal(web.phases.done[0].model, 'sonnet');
});

test('DONE entries carry description/delivered through from their task file', () => {
  const [entry] = parseDone('## Tasks\n\n- [x] Shipped\n  - id: t-1\n  - model: sonnet\n  - completed: 2026-07-01');
  const board = {
    preamble: '',
    done: [{ ...entry, description: 'Story text.', delivered: 'What shipped.' }],
    tasks: [],
  };
  const web = toWebviewBoard(board, 'ws', D, []);
  assert.equal(web.phases.done[0].description, 'Story text.');
  assert.equal(web.phases.done[0].delivered, 'What shipped.');
});

test('WebTask carries problem/goals for an active task, defaulting to empty strings (t-2191)', () => {
  const board = {
    preamble: '', done: [],
    tasks: [
      task({ id: 't-1', problem: 'It is broken.', description: 'Story.', goals: '- Fix it.' }),
      task({ id: 't-2' }),
    ],
  };
  const web = toWebviewBoard(board, 'ws', D, []);
  const [withSections, without] = web.phases.backlog;
  assert.equal(withSections.problem, 'It is broken.');
  assert.equal(withSections.goals, '- Fix it.');
  assert.equal(without.problem, '');
  assert.equal(without.goals, '');
});

test('DONE entries carry problem/goals through as well, so the Done card can show them (t-2191)', () => {
  const [entry] = parseDone('## Tasks\n\n- [x] Shipped\n  - id: t-1\n  - completed: 2026-07-01');
  const board = {
    preamble: '',
    done: [{ ...entry, problem: 'It was broken.', description: 'Story.', goals: '- Fixed.', delivered: 'What shipped.' }],
    tasks: [],
  };
  const web = toWebviewBoard(board, 'ws', D, []);
  assert.equal(web.phases.done[0].problem, 'It was broken.');
  assert.equal(web.phases.done[0].goals, '- Fixed.');
});

test('WebTask carries approach for active tasks and Done entries, empty string when absent (t-24da)', () => {
  const [entry] = parseDone('## Tasks\n\n- [x] Shipped\n  - id: t-9\n  - completed: 2026-07-01');
  const board = {
    preamble: '',
    done: [{ ...entry, goals: '- Fixed.', approach: 'Copy the goals path.' }, { ...entry, id: 't-8' }],
    tasks: [task({ id: 't-1', goals: '- g', approach: 'Touch points: taskfile.ts.' }), task({ id: 't-2' })],
  };
  const web = toWebviewBoard(board, 'ws', D, []);
  const [withApproach, without] = web.phases.backlog;
  assert.equal(withApproach.approach, 'Touch points: taskfile.ts.');
  assert.equal(without.approach, '');
  assert.equal(web.phases.done[0].approach, 'Copy the goals path.');
  assert.equal(web.phases.done[1].approach, '');
});

test('autoPromote flags exactly the armed task ids, DRAFTs included', () => {
  const board = {
    preamble: '',
    done: parseDone('## Tasks\n\n- [x] old\n  - id: t-d1\n  - completed: 2026-07-01'),
    tasks: [
      task({ id: 't-1', phase: 'new' }),
      task({ id: 't-2', phase: 'new' }),
      task({ id: 't-3', phase: 'new', isDraft: true }),
      task({ id: 't-4', phase: 'new', isDraft: true }),
      task({ id: 't-5', phase: 'backlog' }),
    ],
  };
  const web = toWebviewBoard(board, 'ws', D, [], [], new Set(['t-1', 't-3']));
  const flagged = Object.values(web.phases).flat().filter((t) => t.autoPromote).map((t) => t.id);
  assert.deepEqual(flagged, ['t-1', 't-3']);
  for (const t of Object.values(web.phases).flat()) assert.equal(typeof t.autoPromote, 'boolean', t.id);
  const plain = toWebviewBoard(board, 'ws', D, []);
  assert.equal(Object.values(plain.phases).flat().some((t) => t.autoPromote), false);
});

const { tagsInUse, tagCatalogue, tagOverview } = require('../out-test/view.js');

function doneEntry(over) {
  return Object.assign({ id: 't-d', title: 'D', phase: 'done', checked: true, isDraft: false, questions: [], unknownLines: [], raw: '', tags: [] }, over);
}

const tagBoard = () => ({
  preamble: '',
  tagRegistry: [{ name: 'bug', color: 'red' }, { name: 'docs' }, { name: 'unused', color: 'blue' }],
  tasks: [
    task({ id: 't-1', phase: 'new', isDraft: true, tags: ['bug'] }),
    task({ id: 't-2', phase: 'backlog', tags: ['feature', 'bug'], model: 'sonnet' }),
    task({ id: 't-3', phase: 'feedback', tags: ['bug'], questions: [{ text: 'q', answer: '' }, { text: 'r', answer: 'x' }] }),
    task({ id: 't-4', phase: 'review', tags: [] }),
  ],
  done: [doneEntry({ id: 't-5', tags: ['bug', 'docs'] }), doneEntry({ id: 't-6', tags: ['feature'] })],
});

test('WebTask.tags is filled for active tasks and for Done entries', () => {
  const web = toWebviewBoard(tagBoard(), 'ws', D, []);
  assert.deepEqual(web.phases.new[0].tags, ['bug']);
  assert.deepEqual(web.phases.backlog[0].tags, ['feature', 'bug']);
  assert.deepEqual(web.phases.review[0].tags, []);
  assert.deepEqual(web.phases.done.map((t) => t.tags), [['bug', 'docs'], ['feature']]);
});

test('the payload carries the catalogue: registry plus tags in use, sorted, with color, open and Done counts', () => {
  const web = toWebviewBoard(tagBoard(), 'ws', D, []);
  assert.deepEqual(web.tags, [
    { name: 'bug', color: 'red', open: 3, done: 1 },
    { name: 'docs', color: null, open: 0, done: 1 },
    { name: 'feature', color: null, open: 1, done: 1 },
    { name: 'unused', color: 'blue', open: 0, done: 0 },
  ]);
  assert.deepEqual(tagCatalogue(tagBoard()), web.tags);
  assert.deepEqual(web.tagsInUse, ['bug', 'docs', 'feature'], 'a registry-only tag is not in use');
});

test('the Done count covers every DONE.md entry, not only the 50 the Done tab shows', () => {
  const board = tagBoard();
  board.done = Array.from({ length: 60 }, (_, i) => doneEntry({ id: `t-x${i}`, tags: ['bug'] }));
  const web = toWebviewBoard(board, 'ws', D, []);
  assert.equal(web.phases.done.length, 50);
  assert.equal(web.tags.find((t) => t.name === 'bug').done, 60);
  assert.equal(web.tagOverviews.bug.phases.done.length, 60);
});

test('tagOverview: total, done and the tagged ids per phase in pipeline order (draft = New, Done entries = Done)', () => {
  const o = tagOverview(tagBoard(), 'bug');
  assert.deepEqual(Object.keys(o.phases), ['new', 'backlog', 'inprogress', 'feedback', 'review', 'done']);
  assert.deepEqual(o.phases, { new: ['t-1'], backlog: ['t-2'], inprogress: [], feedback: ['t-3'], review: [], done: ['t-5'] });
  assert.equal(o.total, 4);
  assert.equal(o.done, 1);
  assert.equal(tagOverview(tagBoard(), ' BUG ').total, 4, 'the name is normalized');
  const none = tagOverview(tagBoard(), 'nobody');
  assert.equal(none.total, 0);
  assert.equal(none.done, 0);
  assert.deepEqual(Object.values(none.phases), [[], [], [], [], [], []]);
});

test('the overview rows carry the other tags, unanswered count and the owning model', () => {
  const web = toWebviewBoard(tagBoard(), 'ws', D, []);
  const ov = web.tagOverviews.bug;
  assert.equal(ov.total, 4);
  assert.equal(ov.done, 1);
  assert.deepEqual(ov.phases.backlog, [{ id: 't-2', isDraft: false, title: 'T', tags: ['feature'], unanswered: 0, model: 'sonnet' }]);
  assert.equal(ov.phases.new[0].isDraft, true);
  assert.equal(ov.phases.new[0].model, 'opus', 'no model: falls back to the default worker model');
  assert.equal(ov.phases.feedback[0].unanswered, 1);
  assert.deepEqual(ov.phases.done[0].tags, ['docs']);
  assert.equal(web.tagOverviews.unused, undefined, 'only tags in use have an overview');
});

test('tagsInUse is empty when no task carries a tag, even with a non-empty registry', () => {
  const board = { preamble: '', tasks: [task({ id: 't-1' })], done: [doneEntry({ id: 't-2' })], tagRegistry: [{ name: 'bug', color: 'red' }] };
  assert.deepEqual(tagsInUse(board), []);
  const web = toWebviewBoard(board, 'ws', D, []);
  assert.deepEqual(web.tagsInUse, []);
  assert.deepEqual(web.tagOverviews, {});
  assert.deepEqual(web.tags, [{ name: 'bug', color: 'red', open: 0, done: 0 }]);
});

test('the five defaults ride the payload, and each task carries effort, groomer-effort and reviewer', () => {
  const board = {
    preamble: '', done: [],
    tasks: [
      task({ id: 't-1', phase: 'backlog', model: 'haiku', effort: 'high', groomer: 'fable', groomerEffort: 'xhigh', reviewer: 'none' }),
      task({ id: 't-2', phase: 'backlog' }),
    ],
  };
  const defaults = { groomer: 'sonnet', groomerEffort: 'low', worker: 'haiku', workerEffort: 'max', reviewer: 'fable' };
  const web = toWebviewBoard(board, 'ws', defaults, [], ['opus', 'haiku']);
  assert.equal(web.defaultGroomerModel, 'sonnet');
  assert.equal(web.defaultGroomerEffort, 'low');
  assert.equal(web.defaultWorkerModel, 'haiku');
  assert.equal(web.defaultWorkerEffort, 'max');
  assert.equal(web.defaultReviewerModel, 'fable');
  assert.deepEqual(web.models, ['opus', 'haiku']);
  const [set, unset] = web.phases.backlog;
  assert.deepEqual([set.model, set.effort, set.groomer, set.groomerEffort, set.reviewer], ['haiku', 'high', 'fable', 'xhigh', 'none']);
  assert.deepEqual([unset.model, unset.effort, unset.groomer, unset.groomerEffort, unset.reviewer], [null, null, null, null, null], 'absent = default, never filled in on the card');
});

test('the In Progress rows show the worker model and effort, resolved against the defaults', () => {
  const board = {
    preamble: '', done: [],
    tasks: [task({ id: 't-1', title: 'A', phase: 'inprogress', effort: 'xhigh' })],
  };
  const web = toWebviewBoard(board, 'ws', { ...D, worker: 'sonnet', workerEffort: 'medium' }, []);
  assert.deepEqual(web.concurrency.inProgress, [{ id: 't-1', title: 'A', model: 'sonnet', effort: 'xhigh', head: 'Sonnet Xhigh' }]);
});

test('the In Progress effort is clamped into the worker model range, as the orchestrator spawns it (FB7)', () => {
  const { resolveModels } = require('../out-test/model.js');
  const board = {
    preamble: '', done: [],
    tasks: [task({ id: 't-1', title: 'A', phase: 'inprogress', effort: 'xhigh' }), task({ id: 't-2', title: 'B', phase: 'inprogress', model: 'haiku' })],
  };
  const resolved = resolveModels({ sonnet: { maxEffort: 'high' }, haiku: { minEffort: 'high' } });
  const web = toWebviewBoard(board, 'ws', { ...D, worker: 'sonnet', workerEffort: 'low' }, [], [], new Set(), resolved);
  assert.deepEqual(web.concurrency.inProgress.map((t) => [t.model, t.effort]), [['sonnet', 'high'], ['haiku', 'high']]);
});
