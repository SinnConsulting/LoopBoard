'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { openBoard, entry, payload, assertSame } = require('./board-page.js');

const css = fs.readFileSync(path.resolve(__dirname, '..', 'media', 'board.css'), 'utf8');
const TASKS = () => [
  entry('t-new', 'Needed', 'new', { tags: ['api', 'plain'] }),
  entry('t-w', 'Waits', 'backlog', { dependsOn: ['t-z', 't-new', 't-gone'], tags: ['api', 'plain'] }),
  entry('t-ok', 'Free', 'backlog', { dependsOn: ['t-z'] }),
  entry('t-two', 'Two', 'backlog', { dependsOn: ['t-new', 't-ok'] }),
  entry('t-lost', 'Lost', 'backlog', { dependsOn: ['t-z', 't-gone'] }),
];
const DONE = () => [entry('t-z', '[x] Zeta', 'done', { tags: ['api'] })];
const TAGS = [{ name: 'api', color: 'blue' }, { name: 'later', color: 'red' }];
function colored(state) {
  const page = openBoard(TASKS(), DONE(), { folds: { done: false }, ...state });
  page.send({ type: 'board', board: payload(TASKS(), DONE(), TAGS) });
  return page;
}
const look = (root) => root.querySelectorAll('.dep').map((c) => [c.textContent, c.className, c.getAttribute('title'), ...c.querySelectorAll('.tag-status, .codicon').map((k) => k.style.background || k.className)]);
const tags = (root) => root.querySelectorAll('.tagchip').filter((c) => c.dataset.tag).map((c) => [c.dataset.tag, c.classes[1]]);

test('a small card shows the same dependency chips as the opened story, with state and color', () => {
  const page = colored();
  const small = look(page.card('t-w'));
  assert.deepEqual(small, [
    ['depends on t-z ', 'chip dep', 'Open t-z (Done)', 'codicon codicon-check'],
    ['depends on t-new New', 'chip dep unmet', 'Open t-new (New)', 'var(--vscode-charts-purple, #b180d7)'],
    ['depends on t-gone  not found', 'chip dep unmet', 'Open t-gone (not found)', 'codicon codicon-warning'],
  ]);
  page.open('t-w');
  assert.deepEqual(look(page.story), small);
  assert.match(css, /\.card \.chip\.dep,[^{]*\{ position: relative; z-index: 1; \}/, 'the chip lies above the button that covers the card');
});

test('a click on the chip of a small card opens the dependency, and says so when it is gone', () => {
  const page = colored();
  const chips = page.card('t-w').querySelectorAll('.dep');
  chips[1].dispatch('click');
  assert.equal(page.story.dataset.task, 't-new');
  assertSame(page.doc.activeElement, page.button('Close'));
  page.card('t-w').querySelectorAll('.dep')[2].dispatch('click');
  assert.match(page.all('.toast')[0].textContent, /t-gone not found/);
});

test('the status line counts the stories a story waits for, leaves the names to the chips and never calls a missing one a story', () => {
  const page = colored();
  const status = (id) => page.card(id).querySelector('.card-status').textContent;
  assert.equal(status('t-w'), 'Waits for another story', 'the missing one is on its chip');
  assert.equal(status('t-two'), 'Waits for 2 stories');
  assert.equal(status('t-lost'), 'Dependency not found', 'not in line: an id outside DONE.md is unmet');
  assert.equal(status('t-ok'), 'In line');
});

test('a tag has its color from tags.md on small cards, in the story, on Done and in the overview; one without a color stays grey', () => {
  const page = colored();
  for (const id of ['t-new', 't-w']) assert.deepEqual(tags(page.card(id)), [['api', 'tagc-blue'], ['plain', 'tagc-none']], id);
  assert.deepEqual(tags(page.card('t-z')), [['api', 'tagc-blue']]);
  page.open('t-w');
  assert.deepEqual(tags(page.story), [['api', 'tagc-blue'], ['plain', 'tagc-none']]);
  page.all('.tags-toggle')[0].dispatch('click');
  assert.deepEqual(page.all('.tag-pick').map((b) => [b.textContent, b.classes[1]]), [['api1/3', 'tagc-blue'], ['later0/0', 'tagc-red'], ['plain0/2', 'tagc-none']]);
  assert.ok(page.all('.tagpill')[0].classes.includes('tagc-blue'));
});

test('a color picked in the story is on every small card at once', () => {
  const page = colored();
  page.open('t-w');
  page.button('Set the color of plain').dispatch('click');
  page.button('green').dispatch('click');
  assert.deepEqual(page.take('setTagColor'), [{ type: 'setTagColor', tag: 'plain', color: 'green', base: '' }]);
  for (const id of ['t-new', 't-w']) assert.deepEqual(tags(page.card(id))[1], ['plain', 'tagc-green'], id);
});
