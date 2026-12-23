'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { openBoard, entry, assertSame } = require('./board-page.js');

const TASKS = () => [
  entry('t-a', 'Alpha', 'new', { questions: [{ text: 'Why?', answer: '', suggestions: [] }, { text: 'When?', answer: '', suggestions: [] }], tags: ['api'] }),
  entry('t-d', 'DRAFT: Idea', 'new', { isDraft: true }),
];
const opened = (id = 't-a') => { const page = openBoard(TASKS()); page.open(id); return page; };
const type = (el, text) => { el.focus(); el.value = text; el.dispatch('input'); };

test('Escape closes an opened story and gives the focus back to its card', () => {
  const page = opened();
  page.escape();
  assert.equal(page.story, null);
  assertSame(page.doc.activeElement, page.card('t-a').querySelector('.card-open'));
  page.escape();
  assert.equal(page.all('.toast').length, 0, 'nothing open, nothing happens');
});

test('it also closes from an empty answer field, but not from the search', () => {
  const page = opened();
  page.openQuestions();
  page.input.focus();
  page.escape();
  assert.ok(page.story);
  page.story.querySelector('textarea').focus();
  page.escape();
  assert.equal(page.story, null);
});

test('with unsaved text Escape in the field discards it and the next one closes', () => {
  const page = opened();
  page.openQuestions();
  type(page.story.querySelector('textarea'), 'Because');
  page.escape();
  assert.ok(page.story, 'the first press belongs to the field');
  assert.equal(page.story.querySelector('textarea').value, '');
  page.escape();
  assert.equal(page.story, null);
});

test('with unsaved text and the focus elsewhere the story stays, keeps the text and says why, once', () => {
  const start = {
    answer: (page) => { page.openQuestions(); return page.story.querySelector('textarea[data-field="answer"]'); },
    title: (page) => { page.story.querySelector('.card-title').dispatch('click'); return page.story.querySelector('.card-title-input'); },
    feedback: (page) => { page.story.querySelector('.feedback-add').dispatch('click'); return page.story.querySelector('textarea[data-field="feedback"]'); },
  };
  for (const [name, field] of Object.entries(start)) {
    const page = opened();
    type(field(page), 'Half a text');
    page.button('Close').focus();
    for (let i = 0; i < 2; i++) page.escape();
    assert.ok(page.story, name);
    assert.ok(page.story.querySelectorAll('textarea, input').some((el) => el.value === 'Half a text'), name);
    assert.equal(page.all('.toast').length, 1, name);
  }
  const page = opened('t-d');
  page.story.querySelector('.draft-text-btn').dispatch('click');
  type(page.story.querySelector('textarea.draft-edit'), 'DRAFT: Other');
  page.escape(page.button('Close'));
  assert.ok(page.story, 'draft text');
});

test('an answer saved but held for the other questions is not unsaved', () => {
  const page = opened();
  page.openQuestions();
  const area = page.story.querySelector('textarea');
  type(area, 'Because');
  area.dispatch('keydown', { key: 'Enter' });
  page.escape(page.button('Close'));
  assert.equal(page.story, null);
  page.open('t-a');
  assert.match(page.story.textContent, /1 \/ 2 answered/);
});

test('an open tag palette closes first', () => {
  const page = opened();
  page.story.querySelectorAll('button').find((b) => b.getAttribute('aria-haspopup') === 'menu').dispatch('click');
  page.escape(page.button('Close'));
  assert.ok(page.story);
  page.escape(page.button('Close'));
  assert.equal(page.story, null);
});

test('New Story: Escape outside the text closes an empty form and leaves a filled one open', () => {
  const page = openBoard(TASKS());
  page.button('New Story').dispatch('click');
  page.escape(page.button('Cancel'));
  assert.equal(page.all('.composer').length, 0);
  page.button('New Story').dispatch('click');
  type(page.all('textarea.composer-area')[0], 'Idea');
  page.escape(page.button('Cancel'));
  assert.equal(page.all('textarea.composer-area')[0].value, 'Idea');
});

const hints = (page) => page.all('.toast').map((x) => x.querySelectorAll('span')[0].textContent);

test('Escape in a clean field says which other text keeps the story open, at once', () => {
  const page = opened();
  page.openQuestions();
  const [first, second] = page.story.querySelectorAll('textarea[data-field="answer"]');
  type(second, 'Tomorrow');
  first.focus();
  page.escape();
  assert.ok(page.story);
  assert.equal(page.story.querySelectorAll('textarea[data-field="answer"]')[1].value, 'Tomorrow');
  assert.deepEqual(hints(page), ['This story stays open: answer 2 is not saved. Save it, or press Escape in its field to discard it.']);
});

test('Escape that discards one text is silent while another one still holds the story', () => {
  const page = opened();
  page.openQuestions();
  const [first, second] = page.story.querySelectorAll('textarea[data-field="answer"]');
  type(second, 'Tomorrow');
  type(first, 'Because');
  page.escape();
  assert.ok(page.story);
  assert.deepEqual(hints(page), []);
  page.escape(page.button('Close'));
  assert.match(hints(page)[0], /answer 2 is not saved/);
});

test('an unsaved tag holds the story, and the hint names it', () => {
  const page = opened();
  page.button('Add a tag').dispatch('click');
  type(page.story.querySelector('.tag-input'), 'billing');
  page.escape(page.button('Close'));
  assert.ok(page.story);
  assert.match(hints(page)[0], /the new tag is not saved/);
  page.escape(page.story.querySelector('.tag-input'));
  assert.ok(page.story, 'the first press in the field discards the tag');
  page.escape();
  assert.equal(page.story, null);
});

test('New Story: Escape in the title field of a filled form keeps the form and says so in its own words', () => {
  const page = openBoard(TASKS());
  page.button('New Story').dispatch('click');
  type(page.all('.composer-title')[0], 'Idea');
  page.escape();
  assert.equal(page.all('.composer-title')[0].value, 'Idea');
  assert.deepEqual(hints(page), ['New Story holds your text. Save Draft keeps it as a story, Cancel discards it, Close leaves it for later.']);
});

test('the hint goes away on time while the cursor is still in a field', () => {
  const page = opened();
  page.openQuestions();
  const [first, second] = page.story.querySelectorAll('textarea[data-field="answer"]');
  type(second, 'Tomorrow');
  first.focus();
  page.escape(page.button('Close'));
  first.focus();
  assert.equal(hints(page).length, 1);
  page.tick(4000);
  assert.equal(hints(page).length, 0);
});
