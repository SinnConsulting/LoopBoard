'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { openSidebar, openBoard, entry, payload } = require('./board-page.js');

const root = path.resolve(__dirname, '..');
const ask = { text: 'Q?', answer: '', suggestions: [] };
const ORCHESTRATOR = { id: 'orchestrator', name: 'Orchestrator', running: true, hint: 'opus · low', agents: [{ id: 'a', label: 'x', head: 'Opus High', title: 't-w: Work', duration: '2m' }], mark: { kind: 'questions', label: '1 task waits on your answers' } };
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
const rows = (page) => page.all('.attn-row').map((r) => r.textContent);

test('the list names the waiting stories, what each waits for, and opens a story by its id', () => {
  const page = sidebar(TASKS());
  assert.deepEqual(rows(page), ['A draft with a question2 questions', 'Parked1 question', 'DeliveredRead and approve', 'Ready to promotePromote?']);
  page.all('.attn-row')[1].dispatch('click');
  assert.deepEqual(page.posted, [{ type: 'reveal', taskId: 't-f', phase: 'feedback' }]);
});

test('at most six stories, then "N more" opens the board with the switch on', () => {
  const many = (n) => Array.from({ length: n }, (_, i) => entry('t-' + i, 'Story ' + i, 'review'));
  assert.equal(rows(sidebar(many(6))).length, 6);
  const page = sidebar(many(9));
  assert.equal(rows(page).length, 7);
  assert.equal(rows(page)[6], '3 more');
  page.all('.attn-row')[6].dispatch('click');
  assert.deepEqual(page.posted, [{ type: 'reveal', waiting: true }]);
});

test('sidebar, board switch and icon show the same number', () => {
  const web = payload(TASKS());
  const shown = sidebar(TASKS()).all('.sb-waits .count')[0].textContent;
  assert.equal(shown, String(web.badge.count));
  assert.equal(openBoard(TASKS()).all('.waits-count')[0].textContent, shown);
  assert.match(fs.readFileSync(path.join(root, 'src', 'sidebar.ts'), 'utf8'), /value: badge\.count,/);
});

test('from top to bottom: waits, loops, in progress, agents, tags, thank-you card, links, New Story; no phase list', () => {
  const page = sidebar(TASKS());
  const labels = page.all('.sb-label, .love-card, .sb-links, .btn-primary').map((e) => {
    const cls = e.className.split(' ')[0];
    return cls === 'sb-label' ? e.childNodes[0].textContent : cls;
  });
  assert.deepEqual(labels, ['Waits on you', 'Loops', 'In Progress', 'Agents', 'Tags', 'love-card', 'sb-links', 'btn-primary']);
  assert.ok(!page.all('.label').some((l) => ['Backlog', 'Feedback', 'Review', 'Done'].includes(l.textContent)));
  assert.equal(rows(sidebar([])).length, 0);
  assert.equal(sidebar([]).all('.sb-attn-title')[0].textContent, 'You are all set');
});

test('a loop row keeps its content and never shows its command; the questions mark searches the whole board', () => {
  const page = sidebar(TASKS());
  const [orchestrator, news] = page.all('.loop-wrap');
  assert.deepEqual(news.querySelector('.loop').children.map((c) => c.tagName), ['SPAN', 'BUTTON', 'BUTTON', 'BUTTON']);
  assert.equal(news.querySelector('.loop-body').textContent, 'News radarhaiku · low');
  assert.ok(!page.all('.sb')[0].outerHTML.includes('/news-fetch'));
  orchestrator.querySelector('.loop-mark').dispatch('click');
  assert.deepEqual(page.posted, [{ type: 'reveal', search: 'is:unanswered' }]);
});

test('the host copies every reveal field the sidebar sends', () => {
  const ctl = fs.readFileSync(path.join(root, 'src', 'controller.ts'), 'utf8');
  const line = ctl.split('\n').find((l) => l.includes('this.pendingReveal = { taskId: msg.taskId'));
  const source = fs.readFileSync(path.join(root, 'media', 'sidebar.js'), 'utf8');
  const sent = new Set([...source.matchAll(/\{ type: 'reveal', ([^}]*)\}/g)].flatMap((m) => [...m[1].matchAll(/(?:^|, )(\w+):/g)].map((x) => x[1])));
  assert.ok(sent.has('waiting') && sent.has('taskId'));
  for (const field of sent) assert.match(line, new RegExp('\\b' + field + ': '), field);
});
