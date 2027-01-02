'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { openSidebar, openBoard, entry, payload } = require('./board-page.js');

const root = path.resolve(__dirname, '..');
const ask = { text: 'Q?', answer: '', suggestions: [] };
const ORCHESTRATOR = { id: 'orchestrator', name: 'Orchestrator', running: true, hint: 'opus · low', agents: [{ id: 'a', label: 'x', head: 'Opus High', title: 't-w: Work', duration: '2m' }] };
const NEWS = { id: 'news', name: 'News radar', role: true, running: false, hint: 'haiku · low', command: '/loop 30m /news-fetch' };

const TASKS = () => [
  entry('t-p', 'Ready to promote', 'new', { tags: ['api'] }),
  entry('t-q', 'DRAFT: A draft with a question [a.png](.loopboard/cache/t-q/a.png)', 'new', { isDraft: true, questions: [ask, ask] }),
  entry('t-n', 'DRAFT: A silent draft', 'new', { isDraft: true }),
  entry('t-w', 'In work', 'inprogress'),
  entry('t-f', 'Parked', 'feedback', { questions: [ask] }),
  entry('t-r', 'Delivered', 'review'),
];
function sidebar(tasks, over) {
  return openSidebar({ ...payload(tasks), loops: [ORCHESTRATOR, NEWS], love: { count: 12, final: false, onDemand: false, loved: false }, helpUrl: 'x', ...over });
}

test('sidebar, board switch and icon show the same number, and no story is listed', () => {
  const web = payload(TASKS());
  const page = sidebar(TASKS());
  const shown = page.all('.phase-waits.short').reduce((sum, e) => sum + parseInt(e.textContent, 10), 0);
  assert.equal(shown, web.badge.count);
  assert.equal(openBoard(TASKS()).all('.waits-count')[0].textContent, String(shown));
  assert.match(fs.readFileSync(path.join(root, 'src', 'sidebar.ts'), 'utf8'), /value: badge\.count,/);
  assert.ok(!page.all('.sb')[0].textContent.includes('Ready to promote'));
});

test('New stories and drafts on hold with open questions are in none of the three numbers; a Feedback story on hold is', () => {
  const quiet = [
    entry('t-h', 'Held', 'new', { groomer: 'none', questions: [ask] }),
    entry('t-i', 'DRAFT: Held idea', 'new', { isDraft: true, groomer: 'none', questions: [ask, ask] }),
  ];
  const numbers = (tasks) => [
    payload(tasks).badge.count,
    sidebar(tasks).all('.phase-waits.short').reduce((sum, e) => sum + parseInt(e.textContent, 10), 0),
    Number((openBoard(tasks).all('.waits-count')[0] || { textContent: '0' }).textContent),
  ];
  assert.deepEqual(numbers(quiet), [0, 0, 0]);
  assert.equal(sidebar(quiet).all('.sb-attn-title')[0].textContent, 'You are all set');
  assert.deepEqual(numbers([...quiet, ...TASKS()]), numbers(TASKS()));
  const parked = [...quiet, entry('t-k', 'Parked on hold', 'feedback', { groomer: 'none', questions: [ask] })];
  assert.deepEqual(numbers(parked), [1, 1, 1]);
  assert.equal(sidebar(parked).all('.sb-attn-title').length, 0);
  assert.deepEqual(openBoard(parked, [], { waitingOnly: true }).ids(), ['t-k'], 'the switch shows only the story that waits');
});

test('from top to bottom: board, tags, loops, in progress, agents, thank-you card, links, New Story', () => {
  const page = sidebar(TASKS());
  const labels = page.all('.sb-label, .love-card, .sb-links, .btn-primary').map((e) => {
    const cls = e.className.split(' ')[0];
    return cls === 'sb-label' ? e.childNodes[0].textContent : cls;
  });
  assert.deepEqual(labels, ['Board', 'Tags', 'Loops', 'In Progress', 'Agents', 'love-card', 'sb-links', 'btn-primary']);
  assert.equal(page.all('.sb-attn-title').length, 0, 'something waits');
  assert.equal(sidebar([]).all('.sb-attn-title')[0].textContent, 'You are all set');
});

test('the board section counts every phase and names what waits on you', () => {
  const page = sidebar([...TASKS(), entry('t-g', 'Answered', 'feedback', { questions: [{ ...ask, answer: 'yes' }] })]);
  const shown = page.all('.phase-row').filter((r) => !r.classes.includes('tags-row')).map((r) => [r.querySelector('.phase-name').textContent, (r.querySelector('.phase-waits') || { textContent: '' }).textContent, r.querySelector('.count').textContent]);
  assert.deepEqual(shown, [
    ['New', '1 ready · 1 to answer', '3'], ['Backlog', '', '0'], ['In Progress', '', '1'], ['Feedback', '1 to answer', '2'], ['Review', '1 to read', '1'], ['Done', '', '0'],
  ]);
  assert.deepEqual(page.all('.phase-waits.short').map((e) => e.textContent), ['2 /', '1 /', '1 /'], 'a narrow sidebar shows waiting / all');
  assert.equal(page.all('.phase-row')[0].getAttribute('aria-label'), 'New: 1 ready · 1 to answer, 3 stories');
});

test('a phase row opens that phase, the Board heading opens all, also with nothing on the board', () => {
  const page = sidebar([]);
  assert.equal(page.all('.phase-row.empty').length, 6);
  page.all('.phase-row')[3].dispatch('click');
  page.all('.sb-board')[0].dispatch('click');
  assert.deepEqual(page.posted, [{ type: 'reveal', columns: 'feedback' }, { type: 'reveal', columns: 'all' }]);
});

test('the Tags section shows while a tag is defined or in use, and opens the overview', () => {
  const page = openSidebar({ ...payload(TASKS(), [], [{ name: 'later', color: null }]), loops: [] });
  const row = page.all('.phase-row').pop();
  assert.equal(row.textContent, 'Tag overview2');
  row.dispatch('click');
  assert.deepEqual(page.posted, [{ type: 'reveal', tag: '' }]);
  assert.equal(sidebar([]).all('.tags-row').length, 0);
});

test('a loop row keeps its content and never shows its command; only a role loop that asks in its terminal is marked', () => {
  const page = sidebar(TASKS(), { loops: [ORCHESTRATOR, { ...NEWS, running: true, mark: { label: 'waiting for you' } }] });
  const [orchestrator, news] = page.all('.loop-wrap');
  assert.deepEqual(news.querySelector('.loop').children.map((c) => c.tagName), ['SPAN', 'BUTTON', 'BUTTON', 'BUTTON']);
  assert.equal(news.querySelector('.loop-body').textContent, 'News radarhaiku · low');
  assert.ok(!page.all('.sb')[0].outerHTML.includes('/news-fetch'));
  assert.equal(orchestrator.querySelector('.loop-mark'), null, 'open questions are counted beside the phases');
  assert.equal(news.querySelector('.loop-mark').textContent, 'waiting for you');
  news.querySelector('.loop-mark').dispatch('click');
  assert.deepEqual(page.posted, [{ type: 'revealTerminal', loop: 'news' }]);
  const ctl = fs.readFileSync(path.join(root, 'src', 'controller.ts'), 'utf8');
  assert.match(ctl, /l\.mark = l\.role && l\.running && !l\.problem && this\.roleStatus\.get\(l\.id\) === 'waiting' \?/);
});

test('the host copies every reveal field the sidebar sends', () => {
  const ctl = fs.readFileSync(path.join(root, 'src', 'controller.ts'), 'utf8');
  const line = ctl.split('\n').find((l) => l.includes('this.pendingReveal = { taskId: msg.taskId'));
  const source = fs.readFileSync(path.join(root, 'media', 'sidebar.js'), 'utf8');
  const sent = new Set([...source.matchAll(/\{ type: 'reveal', ([^}]*)\}/g)].flatMap((m) => [...m[1].matchAll(/(?:^|, )(\w+):/g)].map((x) => x[1])));
  assert.ok(sent.has('columns') && sent.has('taskId'));
  for (const field of sent) assert.match(line, new RegExp('\\b' + field + ': '), field);
});

test('an In Progress row in the sidebar opens its story by id', () => {
  const page = sidebar(TASKS());
  const row = page.all('.sb-section').find((s) => s.querySelector('.sb-label').textContent === 'In Progress').querySelector('button');
  row.dispatch('click');
  assert.deepEqual(page.posted, [{ type: 'reveal', taskId: 't-w', phase: 'inprogress' }]);
});

test('Done stands below Review with the total of the whole archive, no waiting words, and opens alone', () => {
  const done = Array.from({ length: 73 }, (_, i) => entry('t-z' + i, '[x] Old ' + i, 'done'));
  const web = payload(TASKS(), done);
  assert.deepEqual([web.phases.done.length, web.doneTotal], [50, 73], 'the count comes without the stories');
  const page = openSidebar({ ...web, loops: [] });
  const row = page.all('.phase-row')[5];
  assert.equal(row.textContent, 'Done73');
  assert.equal(row.getAttribute('aria-label'), 'Done: 73 stories');
  row.dispatch('click');
  assert.deepEqual(page.posted, [{ type: 'reveal', columns: 'done' }]);
  assert.equal(web.badge.count, payload(TASKS()).badge.count, 'the archive never waits');
  const board = openBoard(TASKS(), done);
  board.send(page.posted[0]);
  assert.deepEqual(board.all('.col').map((c) => [c.dataset.phase, c.classes.includes('folded')]), [['done', false]]);
  assert.equal(board.all('.card').length, 50);
  assert.equal(board.saved.folds.done, undefined, 'Done stays folded on the whole board');
});
