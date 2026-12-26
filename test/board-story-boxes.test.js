'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { openBoard, entry, assertSame } = require('./board-page.js');

const css = fs.readFileSync(path.resolve(__dirname, '..', 'media', 'board.css'), 'utf8');
const LINK = '[a.png](.loopboard/cache/t-a/a.png)';
const TASKS = () => [
  entry('t-a', 'Alpha', 'new', { questions: [{ text: 'Why?', answer: '', suggestions: [] }], feedback: ['Use *less* text', 'Second'], description: 'Text ' + LINK + ' [b.txt](.loopboard/cache/t-a/b.txt)' }),
  entry('t-b', 'Beta', 'backlog'),
  entry('t-d', 'DRAFT: Idea', 'new', { isDraft: true, description: 'First line\n\nSecond **line** [c.png](.loopboard/cache/t-d/c.png)' }),
];
const opened = (id, state) => { const page = openBoard(TASKS(), [], state); page.open(id); return page; };
const box = (page, name) => page.story.querySelector('.' + name + '-wrap');
const toggle = (page, name) => box(page, name).querySelector('.collapse-toggle');
const type = (el, text) => { el.focus(); el.value = text; el.dispatch('input'); };

test('feedback starts folded with the number of entries and a preview; its head unfolds it and the choice is kept', () => {
  const page = opened('t-a');
  assert.equal(box(page, 'feedback').querySelectorAll('.feedback-row').length, 0);
  assert.equal(box(page, 'feedback').querySelector('.qa-count').textContent, '2 entries');
  assert.equal(box(page, 'feedback').querySelector('.desc-preview').textContent, 'Use less text');
  assert.equal(toggle(page, 'feedback').getAttribute('aria-expanded'), 'false');
  toggle(page, 'feedback').dispatch('click');
  assert.equal(box(page, 'feedback').querySelectorAll('.feedback-row').length, 2);
  assert.equal(toggle(page, 'feedback').getAttribute('aria-expanded'), 'true');
  const again = opened('t-a', page.saved);
  assert.equal(box(again, 'feedback').querySelectorAll('.feedback-row').length, 2, 'kept per story');
  toggle(again, 'feedback').dispatch('click');
  assert.equal(box(again, 'feedback').querySelectorAll('.feedback-row').length, 0);
});

test('adding feedback opens the editor in one step: from the empty box, from a folded one and by a dropped file', () => {
  for (const id of ['t-b', 't-a']) {
    const page = opened(id);
    page.story.querySelector('.feedback-add').dispatch('click');
    page.flushFrames();
    assertSame(page.doc.activeElement, page.story.querySelector('textarea[data-field="feedback"]'), id);
  }
  const page = opened('t-a');
  page.story.querySelector('.feedback-add').dispatch('click');
  type(page.story.querySelector('textarea[data-field="feedback"]'), 'Half');
  toggle(page, 'feedback').dispatch('click');
  assert.equal(page.story.querySelector('textarea[data-field="feedback"]'), null);
  assert.equal(box(page, 'feedback').querySelector('.desc-preview').textContent, 'Not saved: Half');
  page.story.querySelector('.feedback-add').dispatch('click');
  assert.equal(page.story.querySelector('textarea[data-field="feedback"]').value, 'Half', 'the typed text is back');
  const board = fs.readFileSync(path.resolve(__dirname, '..', 'media', 'board.js'), 'utf8');
  const link = board.slice(board.indexOf('function linkIntoFeedback('), board.indexOf('function findIn('));
  assert.match(link, /unfoldSection\(taskId, 'feedback'\);\n\s+render\(\);/, 'a file dropped on a story with a folded editor shows it');
});

test('a box without feedback is the add button alone; an empty editor folded by key leaves the focus on it', () => {
  const page = opened('t-b');
  assert.equal(toggle(page, 'feedback'), null);
  page.story.querySelector('.feedback-add').dispatch('click');
  toggle(page, 'feedback').focus();
  toggle(page, 'feedback').dispatch('click');
  assert.equal(toggle(page, 'feedback'), null);
  assertSame(page.doc.activeElement, page.story.querySelector('.feedback-add'));
});

test('a refused feedback comes back in an unfolded box', () => {
  const page = opened('t-b');
  page.story.querySelector('.feedback-add').dispatch('click');
  type(page.story.querySelector('textarea[data-field="feedback"]'), 'Fix it');
  page.story.querySelector('.field-save-btn').dispatch('click');
  toggle(page, 'feedback').dispatch('click');
  const reqId = page.take('patch').pop().reqId;
  page.send({ type: 'patchResult', reqId, status: 'conflict' });
  page.send({ type: 'board', board: require('./board-page.js').payload(TASKS()) });
  assert.equal(page.story.querySelector('textarea[data-field="feedback"]').value, 'Fix it');
});

test('attachments fold like every box: number and names in the head, the chips inside', () => {
  const page = opened('t-a');
  assert.equal(box(page, 'attachments').querySelectorAll('.qa-attachment').length, 0);
  assert.equal(box(page, 'attachments').querySelector('.qa-count').textContent, '2 files');
  assert.equal(box(page, 'attachments').querySelector('.desc-preview').textContent, 'a.png, b.txt');
  toggle(page, 'attachments').dispatch('click');
  assert.equal(box(page, 'attachments').querySelectorAll('.qa-attachment').length, 2);
  assert.deepEqual(page.saved.sections, { 't-a': { attachments: false } });
});

test('a draft shows its text in the same folded, read-only box', () => {
  const page = opened('t-d');
  const wrap = page.story.querySelector('.desc-wrap');
  assert.equal(wrap.querySelector('.section-title').textContent, 'Description');
  assert.equal(wrap.querySelector('.desc-preview').textContent, 'First line');
  wrap.querySelector('.collapse-toggle').dispatch('click');
  const text = page.story.querySelector('.desc-wrap .done-detail-text');
  assert.match(text.textContent, /<strong>line<\/strong>/);
  assert.doesNotMatch(text.textContent, /c\.png/, 'the file is in the attachments box');
  assert.equal(page.story.querySelector('.desc-wrap').querySelectorAll('textarea, input').length, 0);
});

test('every head of an opened story folds and unfolds with the focus staying on it', () => {
  for (const id of ['t-a', 't-d']) {
    const page = opened(id);
    const heads = () => page.story.querySelectorAll('.collapse-toggle, .model-picks-btn');
    const count = heads().length;
    assert.ok(count >= 3, id);
    for (let i = 0; i < count; i++) {
      for (const open of ['true', 'false']) {
        heads()[i].focus();
        heads()[i].dispatch('click');
        assert.equal(heads()[i].getAttribute('aria-expanded'), open, id + ' ' + i);
        assertSame(page.doc.activeElement, heads()[i], id + ' ' + i);
      }
    }
  }
});

test('the Models fold is kept per story and over a reload', () => {
  const page = opened('t-b');
  page.story.querySelector('.model-picks-btn').dispatch('click');
  const again = opened('t-b', page.saved);
  assert.equal(again.story.querySelectorAll('select').length, 6);
  again.open('t-a');
  assert.equal(again.story.querySelectorAll('select').length, 0);
});

test('a folded feedback box carries its add button in the head', () => {
  assert.match(css, /\.feedback-wrap\.folded > \.feedback-add \{ position: absolute; top: 0; right: 0; width: auto;/);
  assert.ok(opened('t-a').story.querySelector('.feedback-wrap').classes.includes('folded'));
  assert.ok(!opened('t-b').story.querySelector('.feedback-wrap').classes.includes('folded'), 'the empty box is the full-width button');
});
