'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { startBoard, entry, payload: payloadOf, assertSame } = require('./board-page.js');

const TASKS = [
  entry('t-0001', 'model alpha', 'new'),
  entry('t-0002', 'model beta', 'new'),
  entry('t-0003', 'model alpha beta', 'new'),
  entry('t-0004', 'other', 'new'),
];
const DONE = [entry('t-0101', 'model done', 'done'), entry('t-0102', 'shipped', 'done')];
const payload = () => payloadOf(TASKS, DONE);

function openPage(state) {
  const page = startBoard(state);
  page.send({ type: 'board', board: payload() });
  page.input.focus();
  return page;
}

test('a search repaint keeps the field: same element, attached, focused, never refocused or reselected', () => {
  const page = openPage();
  const input = page.input;
  const before = [input.focusCalls, input.selectionCalls];
  for (const text of ['m', 'mo', 'model a', 'zzz', 'model', '']) {
    page.type(text);
    assertSame(page.input, input, text);
    assert.ok(input.isConnected);
    assertSame(page.doc.activeElement, input, 'the field has the focus');
    assert.equal(input.value, text);
  }
  assert.deepEqual([input.focusCalls, input.selectionCalls], before);
  assert.equal(page.saved.userQuery, '');
});

test('nothing repaints before the pause, and one burst of keys is one repaint', () => {
  const page = openPage();
  page.key('a');
  page.key('al');
  assert.equal(page.ids().length, 4);
  assert.equal(page.tick(120), 1);
  assert.deepEqual(page.ids(), ['t-0001', 't-0003']);
});

test('narrowing and widening keeps every card that still matches and puts the others back in order', () => {
  const page = openPage();
  page.type('model');
  const [one, two, three] = page.all('.card');
  assert.deepEqual(page.ids(), ['t-0001', 't-0002', 't-0003']);
  page.type('model a');
  assertSame(page.all('.card'), [one, three]);
  page.type('model alpha b');
  assertSame(page.all('.card'), [three]);
  page.type('model');
  const back = page.all('.card');
  assert.deepEqual(page.ids(), ['t-0001', 't-0002', 't-0003']);
  assertSame(back[2], three);
  assert.ok(back[0] !== one && back[1] !== two, 'cards that match again are built');
});

test('the drag handles go when the filter starts and come back when it ends', () => {
  const page = openPage();
  assert.equal(page.all('.drag-handle').length, 4);
  page.type('model');
  assert.equal(page.all('.drag-handle').length, 0);
  page.type('  ');
  assert.equal(page.all('.drag-handle').length, 4);
  assert.ok(page.all('.cards')[0].listeners.drop, 'the list takes drops again');
});

test('counter, clear button and every column equal a full repaint, with Done open, folded, or another column folded', () => {
  for (const folds of [{}, { done: false }, { done: false, new: true }]) {
    const page = openPage({ folds });
    for (const text of ['model', 'model d', 'no such', 'no such task', 'shipped', '']) {
      page.type(text);
      const partial = page.shown();
      page.doc.activeElement.blur();
      page.send({ type: 'board', board: payload() });
      assert.deepEqual(partial, page.shown(), JSON.stringify(folds) + ' "' + text + '"');
      page.input.focus();
    }
  }
});

test('one search covers all phases: the counter and each column heading count their matches', () => {
  const page = openPage({ folds: { done: false } });
  page.type('no such');
  assert.deepEqual(page.shown(), ['0 of 6 matches', 1, ['New0/4Ready to promote0Needs answers0Being planned0On hold0No match', 'Backlog0Empty', 'In Progress0Empty', 'Feedback0Empty', 'Review0Empty', 'Done0/2No match']]);
  page.type('model');
  assert.equal(page.shown()[0], '4 of 6 matches');
  assert.deepEqual(page.ids(), ['t-0001', 't-0002', 't-0003', 't-0101']);
  page.type('task:t-0102');
  assert.equal(page.shown()[0], '1 of 6 match');
  assert.deepEqual(page.ids(), ['t-0102']);
});

test('a search repaint keeps the field while a column is folded or a story is open, and leaves the story alone', () => {
  for (const state of [{ folds: { new: true, done: false } }, { openId: 't-0003' }]) {
    const page = openPage(state);
    const input = page.input;
    const story = page.story;
    page.type('model done');
    page.type('shipped');
    assertSame(page.input, input);
    assertSame(page.doc.activeElement, input, 'the field has the focus');
    assert.equal(page.story, story);
  }
});

test('a full repaint returns with focus, text and selection in the new field, before any frame', () => {
  const page = openPage();
  page.type('model');
  page.input.setSelectionRange(1, 3, 'backward');
  const old = page.input;
  page.frames.length = 0;
  page.send({ type: 'toast', kind: 'sameFieldConflict', level: 'warning', text: 'x' });
  page.send({ type: 'board', board: payload() });
  assert.ok(page.input !== old, 'the forced refresh rebuilt the board');
  assertSame(page.doc.activeElement, page.input, 'the new field has the focus');
  assert.deepEqual([page.input.value, page.input.selectionStart, page.input.selectionEnd, page.input.selectionDirection], ['model', 1, 3, 'backward']);
});

test('a full repaint takes no focus while the page itself has none', () => {
  const page = openPage();
  page.send({ type: 'toast', kind: 'sameFieldConflict', level: 'warning', text: 'x' });
  page.doc.focused = false;
  page.send({ type: 'board', board: payload() });
  assert.equal(page.input.focusCalls, 0);
});

test('leaving the field with a repaint pending applies the filter and keeps the top bar and the clear button', () => {
  const page = openPage();
  page.type('model');
  const story = page.all('.tb-new')[0];
  const clear = page.all('.search-clear')[0];
  page.key('model a');
  page.input.blur();
  assert.deepEqual(page.ids(), ['t-0001', 't-0003']);
  assert.equal(page.saved.userQuery, 'model a');
  assertSame(page.all('.tb-new'), [story]);
  assertSame(page.all('.search-clear'), [clear]);
  assert.equal(page.tick(120), 0, 'the pending repaint is spent');
  page.column('backlog').querySelector('.col-head').dispatch('click');
  assert.equal(page.input.value, 'model a');
});

test('a toast raised while typing is drawn by the next search repaint, and an unchanged stack stays', () => {
  const page = openPage();
  page.send({ type: 'toast', level: 'info', text: 'Saved' });
  assert.equal(page.all('.toast').length, 0);
  page.type('m');
  const toast = page.all('.toast')[0];
  assert.ok(toast.textContent.includes('Saved'));
  page.type('mo');
  assertSame(page.all('.toast'), [toast]);
});

test('Cmd+F focuses the existing field with the caret at the end and repaints nothing', () => {
  const page = openPage({ userQuery: 'model' });
  page.input.blur();
  const input = page.input;
  const cards = page.all('.card');
  page.doc.listeners.keydown[0]({ metaKey: true, key: 'f', preventDefault() {} });
  assertSame(page.input, input);
  assertSame(page.doc.activeElement, input, 'the field has the focus');
  assert.deepEqual([input.selectionStart, input.selectionEnd], [5, 5]);
  assertSame(page.all('.card'), cards);
});
