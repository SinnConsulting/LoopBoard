'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { openBoard, entry, payload, assertSame } = require('./board-page.js');
const { sanitizePanelPosition, sanitizePanelSizes } = require('../out-test/storypanel.js');

const TASKS = () => [entry('t-a', 'Alpha', 'new'), entry('t-b', 'Beta', 'backlog'), entry('t-r', 'Rho', 'review')];
const DONE = () => [entry('t-z', '[x] Zeta', 'done')];
const web = (storyPanel, tasks = TASKS()) => ({ ...payload(tasks, DONE()), storyPanel });
function boardWith(storyPanel) {
  const page = openBoard(TASKS(), DONE());
  page.send({ type: 'board', board: web(storyPanel) });
  page.open('t-a');
  page.posted.length = 0;
  return page;
}
const size = (page) => page.all('.stage')[0].style['--panel-size'];
const edge = (page) => page.all('.panel-edge')[0];
function measured(page, stage, panel) {
  page.all('.stage')[0].getBoundingClientRect = () => ({ width: stage, height: stage });
  page.all('.drawer')[0].getBoundingClientRect = () => ({ width: panel, height: panel });
}
const columns = (page) => page.all('.col').map((c) => c.dataset.phase);
const unfolded = (page) => page.all('.col').filter((c) => !c.classes.includes('folded')).map((c) => c.dataset.phase);

test('a phase from the sidebar shows only that column, "all" the whole board with its usual folds', () => {
  const page = openBoard(TASKS(), DONE(), { openId: 't-a', userQuery: 'x', waitingOnly: true, overviewTag: 'api', folds: { backlog: true } });
  page.send({ type: 'reveal', columns: 'review' });
  assert.deepEqual(columns(page), ['review']);
  assert.deepEqual([page.story, page.input.value, page.ids()], [null, '', ['t-r']]);
  assert.equal(page.saved.waitingOnly, false);
  assert.deepEqual(page.saved.folds, { backlog: true }, 'the look at one phase folds nothing');
  assert.deepEqual(columns(openBoard(TASKS(), DONE(), page.saved)), ['review'], 'a reload keeps the view');
  page.send({ type: 'reveal', columns: 'done' });
  assert.deepEqual([columns(page), page.ids()], [['done'], ['t-z']]);
  page.send({ type: 'reveal', columns: 'all' });
  assert.equal(page.all('.col').length, 6);
  assert.deepEqual(unfolded(page), ['new', 'backlog', 'inprogress', 'feedback', 'review'], 'Done is folded as on a fresh board');
});

test('search, its count, the switch and next story stay in the shown phase and cover all on the whole board', () => {
  const page = openBoard(TASKS(), DONE());
  const seen = () => [page.input.getAttribute('placeholder'), page.all('.waits-count')[0].textContent, page.ids()];
  page.send({ type: 'reveal', columns: 'new' });
  assert.deepEqual(seen(), ['Search in New', '1', ['t-a']]);
  page.open('t-a');
  assert.ok(page.button('Next story').disabled);
  page.input.focus();
  page.type('t-');
  assert.deepEqual([page.ids(), page.all('.search-count')[0].textContent], [['t-a'], '1 of 1 match']);
  page.input.blur();
  page.column('new').querySelector('.col-head').dispatch('click');
  assert.deepEqual(seen(), ['Search all stories', '2', ['t-a', 't-b', 't-r']], 'the heading leads back to the whole board');
  page.input.focus();
  page.type('t-');
  assert.equal(page.all('.search-count')[0].textContent, '4 of 4 matches');
});

test('the questions search, a tag overview and a saved draft leave a phase that would hide them', () => {
  for (const msg of [{ type: 'reveal', search: 'is:unanswered' }, { type: 'reveal', tag: 'api' }]) {
    const page = openBoard(TASKS(), DONE(), { onlyPhase: 'review' });
    page.send(msg);
    assert.equal(page.saved.onlyPhase, null);
  }
  for (const [from, to] of [['review', null], ['new', 'new']]) {
    const page = openBoard(TASKS(), DONE(), { onlyPhase: from, composerOpen: true, composerText: 'Idea' });
    page.button('Save Draft').dispatch('click');
    page.send({ type: 'draftResult', status: 'applied' });
    assert.equal(page.saved.onlyPhase, to);
  }
});

test('an empty phase shown alone still says so', () => {
  const page = openBoard(TASKS(), DONE(), { onlyPhase: 'feedback' });
  assert.equal(page.all('.col.bare').length, 0);
  assert.equal(page.all('.col-note')[0].textContent, 'Empty');
});

test('the panel opens where the setting says, right without one, and only an open panel has an edge', () => {
  assert.ok(boardWith(undefined).all('.stage')[0].classes.includes('right'));
  const page = boardWith({ position: 'bottom', sizes: { bottom: 410 } });
  assert.ok(page.all('.stage')[0].classes.includes('bottom'));
  assert.equal(size(page), '410px');
  assert.equal(edge(page).getAttribute('aria-orientation'), 'horizontal');
  page.button('Close').dispatch('click');
  assert.equal(edge(page), undefined);
});

test('the button moves the panel at once, tells the host and keeps the focus; the form has it too', () => {
  const page = boardWith({ position: 'right', sizes: { right: 600, bottom: 250 } });
  assert.equal(size(page), '600px');
  const button = page.button('Move the panel to the bottom');
  button.focus();
  button.dispatch('click');
  assert.deepEqual(page.posted, [{ type: 'panelPosition', position: 'bottom' }]);
  assert.equal(size(page), '250px', 'each position has its own size');
  assert.equal(page.story.dataset.task, 't-a');
  assertSame(page.doc.activeElement, page.button('Move the panel to the right'));
  page.button('New Story').dispatch('click');
  assert.ok(page.button('Move the panel to the right'));
});

test('dragging the edge resizes within limits, holds a refresh and saves once at the end', () => {
  for (const [position, axis, min, max] of [['right', 'clientX', 300, 952], ['bottom', 'clientY', 160, 952]]) {
    const page = boardWith({ position, sizes: {} });
    measured(page, 1000, 400);
    const e = edge(page);
    e.dispatch('pointerdown', { button: 0, pointerId: 1, [axis]: 500 });
    e.dispatch('pointermove', { [axis]: 450 });
    assert.equal(size(page), '450px');
    page.send({ type: 'board', board: web({ position, sizes: {} }, [entry('t-a', 'Renamed', 'new')]) });
    assertSame(edge(page), e, 'the refresh waits for the drag');
    e.dispatch('pointermove', { [axis]: -900 });
    assert.equal(size(page), max + 'px');
    e.dispatch('pointermove', { [axis]: 990 });
    assert.equal(size(page), min + 'px');
    assert.deepEqual(page.posted, []);
    e.dispatch('lostpointercapture');
    assert.deepEqual(page.posted, [{ type: 'panelSize', position, size: min }]);
    assert.equal(page.card('t-a').querySelector('.card-name').textContent, 'Renamed');
    assert.equal(size(page), min + 'px', 'an older size from the host does not win');
  }
});

test('a click on the edge saves nothing; arrow keys resize and a double-click resets', () => {
  const page = boardWith({ position: 'right', sizes: { right: 500 } });
  measured(page, 2000, 500);
  edge(page).dispatch('pointerdown', { button: 0, pointerId: 1, clientX: 9 });
  edge(page).dispatch('lostpointercapture');
  assert.deepEqual(page.posted, []);
  assert.equal(edge(page).dispatch('keydown', { key: 'ArrowLeft' }).prevented, true);
  assert.equal(edge(page).dispatch('keydown', { key: 'ArrowRight' }).prevented, true);
  assert.equal(edge(page).dispatch('keydown', { key: 'Tab' }).prevented, false);
  edge(page).dispatch('dblclick');
  assert.deepEqual(page.posted.map((m) => m.size), [524, 476, 470]);
  assert.equal(edge(page).getAttribute('aria-valuenow'), '470');
});

test('position and sizes from settings and globalState are read tolerantly', () => {
  assert.deepEqual(['bottom', 'right', 'left', undefined, 3].map(sanitizePanelPosition), ['bottom', 'right', 'right', 'right', 'right']);
  assert.deepEqual(sanitizePanelSizes({ right: 500.4, bottom: 'x', left: 3 }), { right: 500 });
  assert.deepEqual(sanitizePanelSizes({ right: -1, bottom: Infinity }), {});
  for (const bad of [undefined, null, 'x', 4]) assert.deepEqual(sanitizePanelSizes(bad), {});
});

test('the host writes the setting, keeps the sizes in globalState and logs the size', () => {
  const ctl = fs.readFileSync(path.join(__dirname, '..', 'src', 'controller.ts'), 'utf8');
  assert.match(ctl, /writeConfig\(\{ key: STORY_PANEL_KEY, value: sanitizePanelPosition\(msg\.position\) \}\)/);
  assert.match(ctl, /globalState\.update\(STORY_PANEL_SIZES_KEY, sizes\)/);
  assert.match(ctl, /debugLog\('verbose', 'panel-size'/);
});

test('the resize handle names its smallest, largest and current size, also after the window changed', () => {
  const page = boardWith({ position: 'right', sizes: { right: 500 } });
  const aria = () => ['min', 'max', 'now'].map((k) => Number(edge(page).getAttribute('aria-value' + k)));
  measured(page, 1000, 500);
  edge(page).dispatch('focus');
  assert.deepEqual(aria(), [300, 952, 500]);
  edge(page).dispatch('keydown', { key: 'ArrowLeft' });
  assert.deepEqual(aria(), [300, 952, 524]);
  measured(page, 400, 352);
  edge(page).dispatch('focus');
  assert.deepEqual(aria(), [300, 352, 352], 'never more than what is drawn');
});

test('below 700 px the edge belongs to a panel at the bottom only', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'media', 'board.css'), 'utf8');
  const narrow = css.slice(css.indexOf('@media (max-width: 699px)'));
  assert.match(narrow, /\.stage\.right \.panel-edge \{ display: none; \}/);
  assert.doesNotMatch(narrow, /\.stage\.bottom \.panel-edge|\n\s*\.panel-edge/);
});

test('a tag overview without any tag changes nothing, also not the phase shown alone', () => {
  const page = openBoard(TASKS(), DONE(), { onlyPhase: 'review' });
  page.send({ type: 'reveal', tag: '' });
  page.send({ type: 'board', board: web(undefined) });
  assert.deepEqual(columns(page), ['review']);
});

test('the host puts the position from the setting and the kept sizes into the board payload', () => {
  const ctl = fs.readFileSync(path.join(__dirname, '..', 'src', 'controller.ts'), 'utf8');
  assert.match(ctl, /storyPanel: sanitizePanelPosition\(c\.get<string>\('storyPanel', 'right'\)\)/);
  assert.match(ctl, /web\.storyPanel = \{ position: cfg\.storyPanel, sizes: sanitizePanelSizes\(this\.globalState\.get<unknown>\(STORY_PANEL_SIZES_KEY\)\) \};/);
});
