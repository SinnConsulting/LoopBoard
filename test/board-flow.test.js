'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { startBoard, openBoard, entry, payload, assertSame } = require('./board-page.js');

const css = fs.readFileSync(path.resolve(__dirname, '..', 'media', 'board.css'), 'utf8');
const question = (text, answer = '', suggestions = []) => ({ text, answer, suggestions });
const TYPE = 'application/x-loopboard-task';
const drag = (over) => ({ dataTransfer: { types: [TYPE], files: [], setData() {}, setDragImage() {} }, clientY: 0, ...over });
const headings = (page) => page.all('.col').map((c) => [c.querySelector('.col-name').textContent, c.querySelector('.phase-count').textContent]);
const sectionsOf = (page) => page.story.querySelectorAll('.desc-head, .qa-head').filter((head) => head.querySelector('.collapse-toggle')).map((head) => {
  const title = head.querySelector('.section-title') || head.querySelector('.qa-title');
  return [title.textContent, head.querySelector('.collapse-toggle').getAttribute('aria-expanded') === 'true'];
});
const status = (page, id) => page.card(id).querySelector('.card-status').textContent;

const TASKS = () => [
  entry('t-a', 'Alpha', 'new'),
  entry('t-b', 'Beta', 'new', { questions: [question('Why?'), question('When?')] }),
  entry('t-c', 'DRAFT: Gamma idea', 'new', { isDraft: true }),
  entry('t-d', 'Delta', 'backlog', { dependsOn: ['t-a'] }),
  entry('t-e', 'Epsilon', 'backlog', { tags: ['api'] }),
  entry('t-f', 'Phi', 'inprogress'),
  entry('t-g', 'Gimel', 'feedback', { questions: [question('Q?', 'yes')] }),
  entry('t-h', 'Eta', 'review', { delivered: 'Built it', goals: 'G', problem: 'P', description: 'D', approach: 'A' }),
];
const READY = () => [entry('t-a', 'Alpha', 'new'), entry('t-b', 'Beta', 'new'), entry('t-c', 'Gamma', 'new'), ...TASKS().slice(3)];
const DONE = () => [entry('t-z', '[x] Zeta', 'done', { completed: '2026-12-01', delivered: 'Shipped', goals: 'G', problem: 'P', description: 'D', approach: 'A', tags: ['api'] })];

test('six columns in phase order, each with its count and explainer, Done folded; a heading folds and unfolds', () => {
  const page = openBoard(TASKS(), DONE());
  assert.deepEqual(headings(page), [['New', '3'], ['Backlog', '2'], ['In Progress', '1'], ['Feedback', '1'], ['Review', '1'], ['Done', '1']]);
  assert.deepEqual(page.all('.col').map((c) => c.classes.includes('folded')), [false, false, false, false, false, true]);
  assert.ok(page.all('.col-head').every((b) => b.getAttribute('title').length > 10));
  assert.equal(page.card('t-z'), null);
  page.column('done').querySelector('.col-head').dispatch('click');
  assert.ok(page.card('t-z'));
  page.column('new').querySelector('.col-head').dispatch('click');
  assert.equal(page.card('t-a'), null);
  assert.deepEqual(page.saved.folds, { done: false, new: true });
  const again = openBoard(TASKS(), DONE(), page.saved);
  assert.equal(again.card('t-a'), null);
  assert.ok(again.card('t-z'));
});

test('a click on the questions of a small card opens the story with that box unfolded; a click on the card leaves it folded', () => {
  const page = openBoard(TASKS(), DONE());
  const unfolded = () => sectionsOf(page).find(([title]) => title === 'Open questions')[1];
  page.open('t-b');
  assert.equal(unfolded(), false);
  page.card('t-b').querySelector('.card-questions').dispatch('click');
  assert.equal(page.story.dataset.task, 't-b');
  assert.equal(unfolded(), true, 'also when the story is open already');
  assertSame(page.doc.activeElement, page.story.querySelector('.qa-panel').querySelector('.collapse-toggle'));
  page.card('t-b').querySelector('.card-questions').dispatch('click');
  assert.equal(unfolded(), true, 'a second click does not fold it');
  assert.deepEqual(page.all('.card-questions').length, 1, 'only a story with open questions has the button');
  assert.match(css, /\.card \.card-questions,[^{]*\{ position: relative; z-index: 1; \}/, 'it lies above the button that covers the card');
});

test('Approve on a small card in Review accepts the story once; a story with open feedback has no such button', () => {
  const page = openBoard(TASKS(), DONE());
  const approve = page.card('t-h').querySelector('.approve-btn');
  approve.dispatch('click');
  approve.dispatch('click');
  assert.deepEqual(page.take('gate'), [{ type: 'gate', taskId: 't-h', action: 'accept' }]);
  assert.ok(page.card('t-h').classes.includes('acting'), 'the card stays until the file says so');
  const fixing = openBoard([entry('t-h', 'Eta', 'review', { feedback: ['fix'] })]);
  assert.equal(fixing.card('t-h').querySelector('.approve-btn'), null);
});

test('Demote on a small Backlog card sends the story back to New without opening it', () => {
  const page = openBoard(TASKS(), DONE());
  page.card('t-e').querySelector('.demote-btn').dispatch('click');
  assert.deepEqual(page.take('gate'), [{ type: 'gate', taskId: 't-e', action: 'demote' }]);
  assert.ok(page.card('t-e').classes.includes('acting'));
  assert.equal(page.story, null);
});

test('a small card shows title, id, dependencies, tags and one status line; the edge follows waitsFor; Promote, Demote and Approve stand where they apply', () => {
  const page = openBoard(TASKS(), DONE(), { folds: { done: false } });
  assert.equal(page.card('t-c').querySelector('.card-name').textContent, 'Gamma idea');
  assert.equal(page.card('t-e').querySelector('.card-id').textContent, 't-e');
  assert.equal(page.card('t-e').querySelector('.tagchip').dataset.tag, 'api');
  const lines = { 't-a': 'Ready', 't-b': '2 questions', 't-c': 'Will be planned', 't-d': 'Waits for another story', 't-e': 'In line', 't-f': 'Working', 't-g': 'Answers get folded in', 't-h': 'Read and approve', 't-z': '2026-12-01' };
  for (const [id, text] of Object.entries(lines)) assert.equal(status(page, id), text, id);
  assert.deepEqual(page.all('.card').filter((c) => c.classes.includes('waits')).map((c) => c.dataset.card), ['t-a', 't-b', 't-h']);
  assert.deepEqual(page.all('.card').filter((c) => c.querySelector('.btn-sm')).map((c) => [c.dataset.card, c.querySelector('.btn-sm').textContent.replace(/<svg.*<\/svg>/, '')]), [['t-a', 'Promote'], ['t-d', 'Demote'], ['t-e', 'Demote'], ['t-h', 'Approve']]);
  assert.ok(page.card('t-a').querySelector('.card-foot').querySelector('.approve-btn'), 'the button shares the line of the status');
  assert.match(css, /\.cards \{ container-type: inline-size;/);
  assert.match(css, /@container \(min-width: 480px\) \{\n  \.card-foot > \.btn-sm \{ position: absolute; top: 8px; right: 10px; \}\n  \.card:has\(\.card-foot > \.btn-sm\) \.card-top \{ padding-right: 96px; \}/, 'top right in a wide column, clear of the title');
  assert.doesNotMatch(css, /\.card-foot > \.btn-sm \{[^}]*width: 100%/, 'and never spans the card');
});

test('the status line of a story that does not wait: hold, feedback and Feedback without questions', () => {
  const page = openBoard([
    entry('t-1', 'One', 'new', { groomer: 'none' }), entry('t-2', 'DRAFT: Two', 'new', { isDraft: true, groomer: 'none' }),
    entry('t-3', 'Three', 'review', { feedback: ['fix'] }), entry('t-4', 'Four', 'new', { feedback: ['fold'] }),
    entry('t-5', 'Five', 'feedback'), entry('t-6', 'Six', 'backlog', { dependsOn: ['t-z'] }),
  ], DONE(), { folds: { 'new:hold': false } });
  const lines = { 't-1': 'On hold', 't-2': 'On hold', 't-3': 'Goes back to work', 't-4': 'Feedback gets folded in', 't-5': 'Returns to Backlog', 't-6': 'In line' };
  for (const [id, text] of Object.entries(lines)) assert.equal(status(page, id), text, id);
  assert.equal(page.all('.card.waits').length, 0);
  assert.deepEqual(page.all('.card').filter((c) => c.classes.includes('on-hold')).map((c) => c.dataset.card), ['t-1', 't-2'], 'only a card that reads "On hold" is dashed, a draft waiting to be planned is not');
  assert.match(css, /\n\.card\.on-hold \{ background: none; border: 1px dashed /);
});

test('a card opens the story in the panel through a real button; Close puts the focus back on the card', () => {
  const page = openBoard(TASKS(), DONE());
  const opener = page.card('t-h').querySelector('.card-open');
  assert.equal(opener.tagName, 'BUTTON', 'Enter and Space come with a native button');
  assert.match(css, /\.card-open::before \{ content: ''; position: absolute; inset: 0;/, 'it covers the whole card');
  page.open('t-h');
  assert.equal(page.story.dataset.task, 't-h');
  assert.equal(page.all('[data-task="t-h"]').length, 1, 'one element per story carries data-task');
  assertSame(page.doc.activeElement, page.button('Close'));
  assert.ok(page.card('t-h').classes.includes('on'));
  assert.equal(page.saved.openId, 't-h');
  page.button('Close').dispatch('click');
  assert.equal(page.story, null);
  assertSame(page.doc.activeElement, page.card('t-h').querySelector('.card-open'));
});

test('the sections stand in the agreed order, all folded, for a review, a done and a question story', () => {
  const wanted = [['Delivered', false], ['Problem', false], ['Description', false], ['Goals', false], ['Approach', false]];
  const page = openBoard(TASKS(), DONE(), { folds: { done: false } });
  page.open('t-h');
  assert.deepEqual(sectionsOf(page), wanted);
  page.open('t-z');
  assert.deepEqual(sectionsOf(page), wanted);
  assert.equal(page.story.querySelectorAll('textarea, input, select').length, 0, 'the archive is read-only');
  page.story.querySelectorAll('.collapse-toggle')[1].dispatch('click');
  assert.deepEqual(sectionsOf(page)[1], ['Problem', true], 'every section keeps its chevron');
  page.open('t-h');
  assert.deepEqual(sectionsOf(page), wanted, 'a fold belongs to one story');
  const asked = openBoard([entry('t-1', 'One', 'feedback', { questions: [question('Q?')], goals: 'G', problem: 'P', description: 'D [a.png](.loopboard/cache/t-1/a.png)', approach: 'A' })]);
  asked.open('t-1');
  assert.deepEqual(sectionsOf(asked), [['Open questions', false], ['Problem', false], ['Description', false], ['Goals', false], ['Approach', false], ['Attachments', false]]);
  const body = asked.story.querySelector('.story-body').children.map((c) => c.className || c.textContent.slice(0, 11));
  assert.deepEqual(body.slice(2), ['model-picks', 'qa-panel', 'feedback-wrap', 'desc-wrap', 'desc-wrap', 'desc-wrap', 'desc-wrap', 'attachments-wrap'], 'what you act on first, then what you read');
  assert.match(css, /\.story-body > \.feedback-wrap \+ \* \{ margin-top: 26px; \}/, 'a gap between the two');
  assert.match(css, /\.desc-head > \.collapse-toggle::before[^{]*\{ content: ''; position: absolute; inset: 0;/, 'the whole head folds');
});

test('a story groomed without some sections keeps the outline and says which are not written; Done and drafts do not', () => {
  const page = openBoard([entry('t-1', 'One', 'new', { description: 'D' }), entry('t-2', 'DRAFT: Two', 'new', { isDraft: true })], [entry('t-3', '[x] Three', 'done', { description: 'D' })], { folds: { done: false } });
  page.open('t-1');
  const outline = () => page.story.querySelectorAll('.desc-wrap').map((w) => w.querySelector('.section-title').textContent + (w.classes.includes('missing') ? ': ' + w.querySelector('.desc-preview').textContent : ''));
  assert.deepEqual(outline(), ['Problem: Not written yet', 'Description', 'Goals: Not written yet', 'Approach: Not written yet']);
  page.open('t-2');
  assert.deepEqual(outline(), []);
  page.open('t-3');
  assert.deepEqual(outline(), ['Description']);
});

const HELD = (phase, over) => entry('t-1', 'One', phase, { groomer: 'none', ...over });
const look = (page) => [status(page, 't-1'), ...['waits', 'on-hold'].filter((c) => page.card('t-1').classes.includes(c))];

test('a story on hold with open questions says both on its card, and a click opens it at the questions (t-73ef)', () => {
  const four = ['a', 'b', 'c', 'd'].map((text) => question(text));
  for (const [phase, over, edge] of [['new', {}, 'on-hold'], ['new', { isDraft: true }, 'on-hold'], ['feedback', {}, 'waits'], ['feedback', { feedback: ['x'] }, 'waits']]) {
    const page = openBoard([HELD(phase, { questions: four, ...over })], [], { folds: { 'new:hold': false } });
    assert.deepEqual(look(page), ['On hold \u00b7 4 questions', edge]);
    page.card('t-1').querySelector('.card-questions').dispatch('click');
    assert.equal(sectionsOf(page).find(([title]) => title === 'Open questions')[1], true);
    page.send({ type: 'board', board: payload([HELD(phase, { questions: [question('a', 'yes'), question('b')], ...over })]) });
    assert.equal(status(page, 't-1'), 'On hold \u00b7 1 question');
  }
});

test('a Feedback story on hold without an open question reads "On hold" and is dashed, also with feedback (t-73ef)', () => {
  for (const over of [{}, { feedback: ['x'] }, { questions: [question('a', 'yes')] }, { questions: [question('a', 'yes')], feedback: ['x'] }]) {
    const page = openBoard([HELD('feedback', over)]);
    assert.deepEqual(look(page), ['On hold', 'on-hold']);
    assert.equal(page.card('t-1').querySelector('.card-questions'), null);
  }
});

test('a pick in Groom with changes the words of the card at once, before the file says so (t-73ef)', () => {
  const page = openBoard([HELD('new', { questions: [question('a'), question('b')] })], [], { openId: 't-1', folds: { 'new:hold': false }, sections: { 't-1': { models: false } } });
  const pick = (value) => {
    const select = page.all('select').find((s) => s.dataset.field === 'groomer');
    select.value = value;
    select.dispatch('change', { target: select });
  };
  pick('default (opus)');
  assert.equal(status(page, 't-1'), '2 questions');
  assert.ok(page.card('t-1').querySelector('.card-questions'));
  pick('On hold');
  assert.equal(status(page, 't-1'), 'On hold \u00b7 2 questions');
});

test('an opened story on hold never says "re-groom pending" and promises no groomer; count and badge stay (t-73ef)', () => {
  const texts = (page) => [page.story.textContent, ...page.story.querySelectorAll('span, div, textarea, button').flatMap((e) => [e.getAttribute('title'), e.getAttribute('placeholder')])].filter(Boolean).join('\n');
  const shown = (page) => page.story.querySelectorAll('.qa-pending').filter((e) => !e.hidden).map((e) => e.textContent);
  for (const phase of ['new', 'feedback']) {
    for (const answer of ['yes', '']) {
      const story = (groomer) => openBoard([HELD(phase, { groomer, questions: [question('a', answer)] })], [], { openId: 't-1', sections: { 't-1': { questions: false } } });
      const held = story('none');
      const count = (answer ? '1' : '0') + ' / 1 answered';
      assert.deepEqual(shown(held), answer ? ['on hold \u2014 not groomed'] : [count, 'on hold \u2014 not groomed']);
      assert.equal(held.story.querySelector('.qa-count').textContent, count);
      assert.equal(held.story.querySelector('.chips').querySelectorAll('.chip, .qa-pending').filter((e) => e.textContent === count).length, 1);
      assert.doesNotMatch(texts(held), /The groomer (folds|waits|loop)|the groomer loop|guides how this story is groomed/);
      assert.match(texts(held), /after you pick a groomer/);
      const planned = story('opus');
      assert.equal(shown(planned).includes('re-groom pending'), !!answer);
      assert.match(texts(planned), /groomer/);
      assert.doesNotMatch(texts(planned), /after you pick a groomer/);
    }
  }
});

test('the Models head names all three picks, also on hold and without a review', () => {
  const page = openBoard([entry('t-1', 'One', 'new', { groomer: 'none', model: 'fable', effort: 'high', reviewer: 'none' })], [], { folds: { 'new:hold': false } });
  page.open('t-1');
  assert.equal(page.story.querySelector('.model-picks-btn .desc-preview').textContent, 'Groom on hold · Work fable high · Review none');
});

test('the six picks sit behind one Models head and commit from there', () => {
  const page = openBoard(TASKS(), DONE());
  for (const id of ['t-c', 't-h']) {
    page.open(id);
    assert.equal(page.story.querySelectorAll('select').length, 0);
    page.story.querySelector('.model-picks-btn').dispatch('click');
    assert.deepEqual(page.story.querySelectorAll('select').map((s) => s.getAttribute('data-field')), ['groomer', 'groomerEffort', 'model', 'effort', 'reviewer', 'reviewerEffort']);
    const effort = page.story.querySelector('select[data-field="effort"]');
    effort.value = 'xhigh';
    effort.dispatch('change');
    assert.equal(page.take('patch').pop().patch.value, 'xhigh');
    assert.ok(page.story.querySelector('.model-picks-btn').textContent.includes('xhigh'), 'the panel repaints with the pick, still open');
    assert.equal(page.story.querySelectorAll('select').length, 6);
  }
});

test('previous and next walk the visible stories in column order and stop at the ends', () => {
  const page = openBoard(TASKS(), DONE());
  page.open('t-a');
  assert.ok(page.button('Previous story').disabled);
  const walked = ['t-a'];
  while (!page.button('Next story').disabled) {
    page.button('Next story').dispatch('click');
    walked.push(page.story.dataset.task);
  }
  assert.deepEqual(walked, ['t-a', 't-b', 't-c', 't-d', 't-e', 't-f', 't-g', 't-h'], 'the folded Done column is skipped');
  assertSame(page.doc.activeElement, page.button('Close'), 'the last step leaves the focus in the panel');
  page.button('Previous story').dispatch('click');
  assert.equal(page.story.dataset.task, 't-g');
  assertSame(page.doc.activeElement, page.button('Previous story'));
});

test('another story starts at the top; a refresh keeps the place of every column, the columns and the open story', () => {
  const page = openBoard(TASKS(), DONE());
  page.open('t-h');
  const scrollers = () => Object.fromEntries(page.all('[data-scroll]').map((el) => [el.getAttribute('data-scroll'), el]));
  scrollers()['col:new'].scrollTop = 40;
  scrollers()['col:backlog'].scrollTop = 7;
  scrollers().columns.scrollLeft = 90;
  scrollers()['story:t-h'].scrollTop = 300;
  page.send({ type: 'board', board: payload(TASKS(), DONE()) });
  const after = scrollers();
  assert.deepEqual([after['col:new'].scrollTop, after['col:backlog'].scrollTop, after.columns.scrollLeft, after['story:t-h'].scrollTop], [40, 7, 90, 300]);
  page.open('t-a');
  assert.equal(scrollers()['story:t-a'].scrollTop, 0);
  assert.equal(scrollers()['col:new'].scrollTop, 40);
});

test('a refresh waits while a field has the focus, then lands with the panel on the same story', () => {
  const page = openBoard(TASKS(), DONE());
  page.open('t-b');
  page.openQuestions();
  const answer = page.story.querySelector('textarea');
  answer.focus();
  const moved = TASKS();
  moved[0].title = 'Alpha, renamed on disk';
  page.send({ type: 'board', board: payload(moved, DONE()) });
  assert.equal(page.card('t-a').querySelector('.card-name').textContent, 'Alpha');
  answer.blur();
  page.doc.listeners.focusout.forEach((fn) => fn());
  page.tick(50);
  assert.equal(page.card('t-a').querySelector('.card-name').textContent, 'Alpha, renamed on disk');
  assert.equal(page.story.dataset.task, 't-b');
});

test('the panel stays on a story that changes phase and closes when the story is gone', () => {
  const page = openBoard(TASKS(), DONE());
  page.open('t-h');
  page.button('Approve: accept and archive to DONE.md').dispatch('click');
  assert.deepEqual(page.take('gate'), [{ type: 'gate', taskId: 't-h', action: 'accept' }]);
  assert.ok(page.column('review').querySelector('.card'), 'nothing moves before the host wrote the file');
  const left = TASKS().filter((t) => t.id !== 't-h');
  page.send({ type: 'board', board: payload(left, [entry('t-h', 'Eta', 'done', { delivered: 'Built it' }), ...DONE()]) });
  assert.equal(page.story.dataset.task, 't-h');
  assert.equal(page.story.querySelector('.tag-status').textContent, 'Done');
  page.send({ type: 'board', board: payload(left, DONE()) });
  assert.equal(page.story, null);
  assert.equal(page.saved.openId, null);
});

test('Promote, Demote and Approve post one gate from card and panel; open questions leave the asking to the host', () => {
  const page = openBoard(TASKS(), DONE());
  page.card('t-a').querySelector('.approve-btn').dispatch('click');
  assert.deepEqual(page.take('gate').pop(), { type: 'gate', taskId: 't-a', action: 'promote' });
  assert.ok(page.card('t-a').classes.includes('acting'));
  page.open('t-d');
  page.button('Demote to New').dispatch('click');
  assert.equal(page.take('gate').length, 1, 'one gate at a time');
  page.pause(1000);
  page.send({ type: 'board', board: payload(TASKS(), DONE()) });
  page.button('Demote to New').dispatch('click');
  assert.deepEqual(page.take('gate').pop(), { type: 'gate', taskId: 't-d', action: 'demote' });
  page.pause(1000);
  page.send({ type: 'board', board: payload(TASKS(), DONE()) });
  page.open('t-b');
  const promote = page.story.querySelector('.approve-btn');
  promote.dispatch('click');
  assert.deepEqual(page.take('gate').pop(), { type: 'gate', taskId: 't-b', action: 'promote' });
  assert.ok(!page.story.classes.includes('acting'), 'the host still asks for a confirmation');
  promote.dispatch('contextmenu');
  assert.deepEqual(page.take('armPromote'), [{ type: 'armPromote', taskId: 't-b' }]);
  page.open('t-a');
  page.card('t-a').querySelector('.approve-btn').dispatch('contextmenu');
  assert.equal(page.take('armPromote').pop().taskId, 't-a');
});

test('arrow keys on the grip send the same reorder message as a drop and nothing at the ends', () => {
  const page = openBoard(READY(), DONE());
  const press = (id, key) => {
    page.posted.length = 0;
    const e = page.card(id).querySelector('.drag-handle').dispatch('keydown', { key });
    const sent = page.take('reorder');
    page.send({ type: 'board', board: payload(READY(), DONE()) });
    return [e.prevented, sent.map((m) => [m.taskId, m.phase, m.beforeId])];
  };
  assert.deepEqual(press('t-b', 'ArrowUp'), [true, [['t-b', 'new', 't-a']]]);
  assert.deepEqual(press('t-a', 'ArrowDown'), [true, [['t-a', 'new', 't-c']]]);
  assert.deepEqual(press('t-b', 'ArrowDown'), [true, [['t-b', 'new', null]]]);
  assert.deepEqual(press('t-a', 'ArrowUp'), [true, []]);
  assert.deepEqual(press('t-c', 'ArrowDown'), [true, []]);
  assert.deepEqual(press('t-a', 'Tab'), [false, []]);
});

test('after a reorder by key the grip has the focus again, in the new order from the host', () => {
  const page = openBoard(READY(), DONE());
  page.card('t-b').querySelector('.drag-handle').focus();
  page.card('t-b').querySelector('.drag-handle').dispatch('keydown', { key: 'ArrowUp' });
  assert.deepEqual(page.ids().slice(0, 3), ['t-a', 't-b', 't-c'], 'nothing moves before the file was written');
  const [a, b, ...rest] = READY();
  page.send({ type: 'board', board: payload([b, a, ...rest], DONE()) });
  assert.deepEqual(page.ids().slice(0, 3), ['t-b', 't-a', 't-c']);
  assertSame(page.doc.activeElement, page.card('t-b').querySelector('.drag-handle'));
});

test('no grip outside New and Backlog, in a column with one story, during a search or with the switch on', () => {
  const page = openBoard([...READY(), entry('t-h2', 'Eta two', 'review')], DONE());
  const grips = () => page.all('.card').filter((c) => c.querySelector('.drag-handle')).map((c) => c.dataset.card);
  assert.deepEqual(grips(), ['t-a', 't-b', 't-c', 't-d', 't-e']);
  page.input.focus();
  page.type('t-');
  assert.deepEqual(grips(), []);
  page.type('');
  page.all('.waits-toggle')[0].dispatch('click');
  assert.deepEqual(grips(), []);
  assert.deepEqual(openBoard([entry('t-a', 'Alone', 'new')]).all('.drag-handle').length, 0);
  const two = openBoard([entry('t-a', 'One', 'new'), entry('t-b', 'Two', 'new')]);
  assert.ok(two.card('t-a').querySelector('.card-top').children[0].classes.includes('drag-handle'), 'the grip starts the line');
  assert.match(css, /\.card-top:has\(> \.drag-handle\) ~ \* \{ padding-left: 18px; \}/, 'the lines below stay flush with the title');
});

test('a card dropped on another column, also a folded one, writes nothing and says how phases change', () => {
  for (const target of ['review', 'done', 'backlog']) {
    const page = openBoard(READY(), DONE());
    page.card('t-a').querySelector('.drag-handle').dispatch('dragstart', drag());
    assert.equal(page.column(target).dispatch('dragover', drag()).prevented, true);
    page.column(target).dispatch('drop', drag());
    assert.deepEqual(page.posted, [], target);
    assert.match(page.all('.toast')[0].textContent, /Phases change with Promote, Approve or Demote/);
  }
  const page = openBoard(READY(), DONE());
  page.column('backlog').dispatch('drop', { dataTransfer: { types: ['Files'], files: [{}] } });
  assert.equal(page.all('.toast').length, 0, 'a file is not a card');
});

test('New stands in four groups by what each story needs; an empty group is gone, On hold starts folded, a choice is kept', () => {
  const held = entry('t-i', 'Iota', 'new', { groomer: 'none' });
  const page = openBoard([held, ...TASKS()], DONE());
  const groups = (p) => p.all('.group').filter((g) => !g.hidden).map((g) => [g.querySelector('.group-name').textContent, g.querySelector('.phase-count').textContent, g.querySelectorAll('.card').map((c) => c.dataset.card)]);
  assert.deepEqual(groups(page), [['Ready to promote', '1', ['t-a']], ['Needs answers', '1', ['t-b']], ['Being planned', '1', ['t-c']], ['On hold', '1', []]]);
  assert.equal(page.column('backlog').querySelectorAll('.group').length, 0);
  page.all('.group-head')[3].dispatch('click');
  page.all('.group-head')[0].dispatch('click');
  const open = [['Ready to promote', '1', []], ['Needs answers', '1', ['t-b']], ['Being planned', '1', ['t-c']], ['On hold', '1', ['t-i']]];
  assert.deepEqual(groups(page), open);
  assert.deepEqual(groups(openBoard([held, ...TASKS()], DONE(), page.saved)), open);
  assert.deepEqual(groups(openBoard([entry('t-a', 'Alone', 'new')])).map(([name]) => name), ['Ready to promote']);
});

test('a search looks into folded groups too and hides the ones without a match', () => {
  const page = openBoard([entry('t-i', 'Iota', 'new', { groomer: 'none' }), ...TASKS()], DONE());
  page.input.focus();
  page.type('iota');
  assert.deepEqual(page.ids(), ['t-i']);
  assert.deepEqual(page.all('.group').map((g) => !!g.hidden), [true, true, true, false]);
  page.type('');
  assert.equal(page.card('t-i'), null, 'folded again');
});

test('a move stays inside its group: the end of a group is the entry after its last story in the file', () => {
  const ask = { questions: [question('Why?')] };
  const list = [entry('r1', 'R1', 'new'), entry('q1', 'Q1', 'new', ask), entry('r2', 'R2', 'new'), entry('q2', 'Q2', 'new', ask), entry('r3', 'R3', 'new'), entry('p1', 'P1', 'new', { isDraft: true })];
  const page = openBoard(list, []);
  const press = (id, key) => {
    page.card(id).querySelector('.drag-handle').dispatch('keydown', { key });
    const sent = page.take('reorder').map((m) => m.beforeId);
    page.posted.length = 0;
    page.send({ type: 'board', board: payload(list, []) });
    return sent;
  };
  assert.deepEqual(press('r1', 'ArrowDown'), ['r3']);
  assert.deepEqual(press('r3', 'ArrowUp'), ['r2']);
  assert.deepEqual(press('r2', 'ArrowDown'), ['p1']);
  assert.deepEqual(press('q1', 'ArrowDown'), ['r3'], 'right after q2, not at the end of New');
  assert.deepEqual(press('q1', 'ArrowUp'), []);
  assert.equal(page.card('p1').querySelector('.drag-handle'), null, 'alone in its group');
});

test('Waits on you: the switch shows the number, keeps only waiting stories and survives a reload', () => {
  const page = openBoard(TASKS(), DONE(), { folds: { done: false } });
  const toggle = () => page.all('.waits-toggle')[0];
  assert.equal(toggle().querySelector('.waits-count').textContent, '3');
  toggle().dispatch('click');
  assert.deepEqual(page.ids(), ['t-a', 't-b', 't-h']);
  assert.deepEqual(headings(page).map(([, n]) => n), ['2/3', '0/2', '0/1', '0/1', '1', '0/1']);
  assert.equal(toggle().getAttribute('aria-pressed'), 'true');
  assert.deepEqual(openBoard(TASKS(), DONE(), page.saved).ids(), ['t-a', 't-b', 't-h']);
  page.input.focus();
  page.type('is:unanswered');
  assert.deepEqual(page.ids(), ['t-b']);
  toggle().dispatch('click');
  assert.equal(toggle().querySelector('.waits-count').textContent, '3', 'the number ignores the search');
});

test('New Story opens the composer in the panel; it closes on applied, keeps text on a refusal, a visit elsewhere and a reload', () => {
  const page = openBoard(TASKS(), DONE(), { waitingOnly: true, folds: { new: true } });
  page.button('New Story').dispatch('click');
  assert.equal(page.all('.drawer .composer').length, 1);
  assert.equal(page.all('.composer select').length, 0, 'the picks sit behind the same Models head as on a story');
  page.all('.composer .model-picks-btn')[0].dispatch('click');
  assert.equal(page.all('.composer select').length, 6);
  const work = page.all('.composer select').find((s) => s.getAttribute('aria-label') === 'Work effort');
  work.value = 'xhigh';
  work.dispatch('change');
  assert.match(page.all('.composer .desc-preview')[0].textContent, /Work opus xhigh/);
  const area = () => page.all('textarea.composer-area')[0];
  area().value = 'A better search';
  area().dispatch('input');
  page.all('.waits-toggle')[0].dispatch('click');
  page.open('t-e');
  assert.equal(page.all('.composer').length, 0);
  page.button('New Story').dispatch('click');
  assert.equal(area().value, 'A better search', 'kept while another story was open');
  assert.equal(openBoard(TASKS(), DONE(), page.saved).all('textarea.composer-area')[0].value, 'A better search');
  page.button('Save Draft').dispatch('click');
  assert.equal(page.take('createDraft')[0].text, 'A better search');
  page.send({ type: 'draftResult', status: 'conflict' });
  assert.equal(area().value, 'A better search');
  page.button('Save Draft').dispatch('click');
  page.open('t-e');
  page.send({ type: 'draftResult', status: 'applied' });
  assert.equal(page.story.dataset.task, 't-e', 'a late answer does not close the story opened meanwhile');
  page.button('New Story').dispatch('click');
  assert.equal(area().value, '');
  assert.ok(page.column('new').querySelector('.card'), 'New is unfolded so the draft can be seen');
});

test('typed text survives another story, a refresh and coming back: title, answer, feedback, draft', () => {
  const page = openBoard(TASKS(), DONE());
  const field = (sel) => page.story.querySelector(sel);
  const type = (sel, text) => { field(sel).value = text; field(sel).dispatch('input'); };
  page.open('t-b');
  page.openQuestions();
  field('.card-title').dispatch('click');
  type('.card-title-input', 'Beta two');
  type('textarea[data-field="answer"]', 'Because');
  field('.feedback-add').dispatch('click');
  type('textarea[data-field="feedback"]', 'One more thing');
  page.open('t-c');
  field('.draft-text-btn').dispatch('click');
  type('textarea.draft-edit', 'DRAFT: Gamma two');
  page.send({ type: 'board', board: payload(TASKS(), DONE()) });
  page.open('t-b');
  assert.equal(field('.card-title-input').value, 'Beta two');
  assert.equal(field('textarea[data-field="answer"]').value, 'Because');
  assert.equal(field('textarea[data-field="feedback"]').value, 'One more thing');
  page.open('t-c');
  assert.equal(field('textarea.draft-edit').value, 'DRAFT: Gamma two');
});

test('a refused title comes back in its open editor, on a story and on a draft', () => {
  for (const [id, view, input] of [['t-b', '.card-title', '.card-title-input'], ['t-c', '.draft-text-btn', 'textarea.draft-edit']]) {
    const page = openBoard(TASKS(), DONE());
    page.open(id);
    page.story.querySelector(view).dispatch('click');
    page.story.querySelector(input).value = 'My wording';
    page.story.querySelector(input).dispatch('input');
    page.story.querySelector('.field-save-btn').dispatch('click');
    const sent = page.take('patch')[0];
    assert.equal(sent.patch.value, 'My wording');
    page.send({ type: 'patchResult', reqId: sent.reqId, status: 'conflict', taskId: id });
    page.send({ type: 'toast', kind: 'sameFieldConflict', level: 'warning', text: 'Changed on disk', taskId: id });
    const disk = TASKS();
    disk.find((t) => t.id === id).title = 'On disk';
    page.send({ type: 'board', board: payload(disk, DONE()) });
    assert.equal(page.card(id).querySelector('.card-name').textContent, 'On disk', 'disk wins');
    assert.equal(page.story.querySelector(input).value, 'My wording');
    page.button('Close').dispatch('click');
    page.all('.toast-action')[0].dispatch('click');
    assert.equal(page.story.dataset.task, id, 'Review opens the story');
  }
});

test('a dependency, a reveal and a tag row open the story whatever search or switch is active; an old Done story gives a message', () => {
  const many = [...DONE(), ...Array.from({ length: 55 }, (_, i) => entry('t-old' + i, 'Old ' + i, 'done', { tags: ['api'] }))];
  const page = openBoard(TASKS(), many, { userQuery: 'nothing matches', waitingOnly: true });
  page.send({ type: 'reveal', taskId: 't-d', phase: 'backlog' });
  assert.equal(page.story.dataset.task, 't-d');
  page.story.querySelector('.chip.dep').dispatch('click');
  assert.equal(page.story.dataset.task, 't-a');
  assert.equal(page.input.value, 'nothing matches', 'the search stays as it was');
  page.send({ type: 'reveal', tag: 'api' });
  assert.equal(page.all('.col').length, 0, 'the overview takes the place of the columns');
  const row = (id) => page.all('.tag-row').find((r) => r.textContent.includes(id));
  row('t-e').dispatch('click');
  assert.equal(page.story.dataset.task, 't-e');
  assert.ok(row('t-e'), 'the overview stays beside the story');
  row('t-old54').dispatch('click');
  assert.equal(page.story.dataset.task, 't-e');
  assert.match(page.all('.toast')[0].textContent, /t-old54 is done\..*DONE\.md/);
  page.button('Close tag overview').dispatch('click');
  assert.equal(page.all('.col').length, 6);
});

test('the Tags button on the board opens the overview and leads back; a defined tag without a story is in the picker', () => {
  const page = openBoard(TASKS(), DONE());
  page.send({ type: 'board', board: payload(TASKS(), DONE(), [{ name: 'later', color: null }]) });
  const button = () => page.all('.tags-toggle')[0];
  button().dispatch('click');
  assert.equal(page.saved.overviewTag, 'api', 'a tag in use comes first');
  assert.equal(button().getAttribute('aria-pressed'), 'true');
  const picks = page.all('.tag-pick');
  assert.deepEqual(picks.map((b) => b.textContent), ['api1/2', 'later0/0']);
  picks[1].dispatch('click');
  assert.match(page.all('.tag-ov')[0].textContent, /No task carries “later” right now/);
  button().dispatch('click');
  assert.equal(page.all('.col').length, 6);
  const none = openBoard([entry('t-1', 'One', 'new')]);
  assert.equal(none.all('.tags-toggle').length, 0);
});

test('typing a search leaves the tag overview for the columns without replacing the field', () => {
  const page = openBoard(TASKS(), DONE(), { overviewTag: 'api' });
  assert.equal(page.all('.tag-ov').length, 1);
  const input = page.input;
  input.focus();
  page.type('alpha');
  assertSame(page.input, input);
  assert.deepEqual(page.ids(), ['t-a']);
  assert.equal(page.saved.overviewTag, null);
});

test('a phase without a visible story is marked bare and keeps its heading and count, also during a search', () => {
  const page = openBoard([entry('t-1', 'One', 'review')]);
  const bare = () => page.all('.col.bare').map((c) => c.dataset.phase);
  assert.deepEqual(bare(), ['new', 'backlog', 'inprogress', 'feedback', 'done']);
  assert.ok(page.all('.col').every((c) => c.querySelector('.col-head') && c.querySelector('.phase-count').textContent !== ''));
  page.input.focus();
  page.type('nothing like this');
  assert.ok(bare().includes('review'));
  page.type('one');
  assert.ok(!bare().includes('review'));
});

test('a sidebar click on a story that only the held refresh knows opens it, keeps the typed text and warns of nothing', () => {
  const later = [...TASKS(), entry('t-new', 'Fresh from disk', 'new')];
  const page = openBoard(TASKS(), DONE());
  page.input.focus();
  page.key('alp');
  page.input.setSelectionRange(1, 2);
  page.send({ type: 'board', board: payload(later, DONE()) });
  assert.equal(page.card('t-new'), null, 'the refresh is held');
  page.send({ type: 'reveal', taskId: 't-new', phase: 'new' });
  assert.equal(page.story.dataset.task, 't-new');
  assertSame(page.doc.activeElement, page.input, 'the cursor stays in the search field');
  assert.deepEqual([page.input.value, page.input.selectionStart, page.input.selectionEnd], ['alp', 1, 2]);
  page.send({ type: 'board', board: payload(TASKS(), DONE()) });
  assert.equal(page.story.dataset.task, 't-new', 'the next refresh is held again');
  page.send({ type: 'board', board: payload(later, DONE()) });
  page.input.blur();
  page.doc.listeners.focusout.forEach((fn) => fn());
  page.tick(50);
  assert.equal(page.all('.toast').length, 0);
  assert.equal(page.story.dataset.task, 't-new');
});

test('the same click while an answer is being typed keeps the answer, and a story nobody knows still warns', () => {
  const page = openBoard(TASKS(), DONE());
  page.open('t-b');
  page.openQuestions();
  const answer = page.story.querySelector('textarea');
  answer.focus();
  answer.value = 'Half an ans';
  answer.dispatch('input');
  page.send({ type: 'board', board: payload([...TASKS(), entry('t-new', 'Fresh', 'new')], DONE()) });
  page.send({ type: 'reveal', taskId: 't-new', phase: 'new' });
  assert.equal(page.story.dataset.task, 't-new');
  page.open('t-b');
  assert.equal(page.story.querySelector('textarea').value, 'Half an ans');
  page.send({ type: 'reveal', taskId: 't-none', phase: 'new' });
  assert.equal(page.story.dataset.task, 't-b');
  assert.match(page.all('.toast')[0].textContent, /t-none not found/);
});

test('text selected on the board holds the refresh, and the click opens the story all the same', () => {
  const page = openBoard(TASKS(), DONE());
  const selected = { isCollapsed: false, anchorNode: page.card('t-a') };
  page.doc.getSelection = () => selected;
  page.send({ type: 'board', board: payload([...TASKS(), entry('t-new', 'Fresh', 'new')], DONE()) });
  assert.equal(page.card('t-new'), null);
  page.send({ type: 'reveal', taskId: 't-new', phase: 'new' });
  assert.equal(page.story.dataset.task, 't-new');
});

test('New Story from the sidebar opens the composer in place of an open story', () => {
  const page = openBoard(TASKS(), DONE(), { openId: 't-e', userQuery: 'x' });
  page.send({ type: 'reveal', composer: true });
  assert.equal(page.all('.composer').length, 1);
});

test('a file dropped on a small card opens the story of a groomed card with the link in its feedback, and joins a draft', () => {
  const page = openBoard(TASKS(), DONE());
  class Reader { readAsDataURL() { this.result = 'data:image/png;base64,QUJD'; this.onload(); } }
  page.run((ctx) => { ctx.FileReader = Reader; });
  const file = { dataTransfer: { types: ['Files'], files: [{ name: 'shot.png', type: 'image/png' }] } };
  page.card('t-h').dispatch('drop', file);
  const staged = page.take('attach')[0];
  assert.deepEqual([staged.taskId, staged.field], ['t-h', 'feedback']);
  page.send({ type: 'attachStaged', reqId: staged.reqId, status: 'applied', path: '.loopboard/cache/t-h/shot.png', filename: 'shot.png' });
  assert.equal(page.story.dataset.task, 't-h');
  assert.equal(page.story.querySelector('textarea[data-field="feedback"]').value, '[shot.png](.loopboard/cache/t-h/shot.png)');
  page.card('t-c').dispatch('drop', file);
  assert.equal(page.take('attach')[1].field, undefined, 'a draft takes it into its text');
  assert.equal(page.take('patch').length, 0);
});

test('first steps show only while no phase holds a task and no search is typed; they go with the first story', () => {
  const page = startBoard();
  page.send({ type: 'board', board: payload([], []) });
  assert.equal(page.all('.first-steps li').length, 5);
  assert.equal(page.all('.col').length, 0);
  page.input.focus();
  page.type('x');
  assert.equal(page.all('.first-steps').length, 0);
  page.type('');
  assert.equal(page.all('.first-steps').length, 1);
  page.input.blur();
  page.all('.first-steps button')[0].dispatch('click');
  assert.equal(page.all('.composer').length, 1);
  page.send({ type: 'board', board: payload([TASKS()[2]], []) });
  assert.equal(page.all('.first-steps').length, 0);
  assert.equal(openBoard([], DONE()).all('.first-steps').length, 0, 'Done counts too');
});

test('a held answer updates the small card in place while the panel keeps the focus', () => {
  const page = openBoard(TASKS(), DONE());
  page.open('t-b');
  page.openQuestions();
  const area = page.story.querySelector('textarea');
  area.focus();
  area.value = 'Because';
  area.dispatch('input');
  area.dispatch('keydown', { key: 'Enter' });
  assertSame(page.doc.activeElement, area);
  assert.equal(status(page, 't-b'), '1 question');
  assert.equal(page.take('patch').length, 0);
});

test('width is one CSS media query: a list with a full-width story below 700 px, no script that measures', () => {
  const at = css.indexOf('@media (max-width: 699px) {');
  const narrow = css.slice(at, css.indexOf('\n}', at));
  assert.match(narrow, /\.cols \{ flex-flow: row wrap;/);
  assert.match(narrow, /\.col \{ flex: 0 0 100%;/, 'a phase with stories takes a line of its own');
  assert.match(narrow, /\.col\.bare, \.col\.folded:not\(\[data-phase="done"\]\) \{ flex: 0 0 auto; \}/, 'phases without a visible story share a line');
  assert.match(narrow, /\.stage\.right \.drawer \{ width: 100%; \}/, 'a story on the right covers the whole list');
  assert.match(css, /@media \(min-width: 700px\) \{[^@]*\.col\.folded \{[^}]*width: 38px;/);
  assert.match(css, /\.drawer \{[^}]*position: absolute;[^}]*width: min\(var\(--panel-size, 470px\), calc\(100% - 48px\)\);/, 'the panel lies above the columns and never hides its own edge');
  assert.match(css, /\.stage\.bottom \.drawer \{[^}]*height: min\(var\(--panel-size, 340px\), calc\(100% - 48px\)\);/);
  assert.match(css, /\.stage\.bottom \.results[^}]*padding-bottom: calc\(var\(--panel-size, 0px\) \+ 8px\);/, 'the last card can be scrolled above a panel at the bottom');
  const board = fs.readFileSync(path.resolve(__dirname, '..', 'media', 'board.js'), 'utf8');
  assert.doesNotMatch(board, /innerWidth|matchMedia|ResizeObserver|'resize'/);
});
