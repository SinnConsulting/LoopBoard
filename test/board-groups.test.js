'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { openBoard, entry, payload, assertSame } = require('./board-page.js');

const css = fs.readFileSync(path.resolve(__dirname, '..', 'media', 'board.css'), 'utf8');
const TYPE = 'application/x-loopboard-task';
const ask = () => ({ questions: [{ text: 'Why?', answer: '', suggestions: [] }, { text: 'When?', answer: '', suggestions: [] }] });
const hold = { groomer: 'none' };
const TASKS = () => [
  entry('r1', 'Ready one', 'new'), entry('q1', 'Ask one', 'new', ask()), entry('r2', 'Ready two', 'new'),
  entry('h1', 'Held one', 'new', hold), entry('q2', 'Ask two', 'new', ask()), entry('r3', 'Ready three', 'new'),
  entry('p1', 'DRAFT: Idea', 'new', { isDraft: true }), entry('h2', 'Held two', 'new', hold),
  entry('b1', 'Back one', 'backlog'), entry('b2', 'Back two', 'backlog'),
  entry('v1', 'Review one', 'review'), entry('v2', 'Review two', 'review'), entry('v3', 'Review three', 'review'),
];
const without = (...ids) => TASKS().filter((t) => !ids.includes(t.id));
const changed = (id, over) => TASKS().map((t) => (t.id === id ? Object.assign(t, over) : t));
const refresh = (page, tasks) => page.send({ type: 'board', board: payload(tasks) });
const groups = (page) => Object.fromEntries(page.all('.group').filter((g) => !g.hidden).map((g) => [g.dataset.group, [g.querySelector('.phase-count').textContent, ...g.querySelectorAll('.card').map((c) => c.dataset.card)].join(' ')]));
const group = (page, key) => page.all('.group').find((g) => g.dataset.group === key);
const head = (page, key) => group(page, key).querySelector('.group-head');
const gate = (page, id) => page.card(id).querySelector('.btn-sm');
const press = (button) => { button.dispatch('pointerdown', { button: 0 }); button.dispatch('click'); };
const gates = (page) => page.take('gate').map((m) => m.action + ' ' + m.taskId);
const leave = (page) => { page.doc.listeners.focusout.forEach((fn) => fn()); page.tick(50); };
const write = (field, text) => { field.focus(); field.value = text; field.dispatch('input'); };

test('a double-click on Approve, Promote or Demote acts on one story, also when the next card moves up under the pointer', () => {
  for (const [first, next, action] of [['v1', 'v2', 'accept'], ['r1', 'r2', 'promote'], ['b1', 'b2', 'demote']]) {
    for (const gap of [40, 120, 300, 500]) {
      const page = openBoard(TASKS());
      press(gate(page, first));
      page.pause(gap);
      refresh(page, without(first));
      press(gate(page, next));
      assert.deepEqual(gates(page), [action + ' ' + first], action + ' after ' + gap + ' ms');
      page.pause(gap);
      press(gate(page, next));
      assert.equal(gates(page).length, 1, 'a third press of the same burst neither');
      page.pause(1000);
      press(gate(page, next));
      assert.deepEqual(gates(page), [action + ' ' + first, action + ' ' + next], 'a press of its own works');
    }
  }
});

test('a move by the grip right after a gate is not taken for a double-click', () => {
  const page = openBoard(TASKS());
  press(gate(page, 'v1'));
  refresh(page, without('v1'));
  page.card('b1').querySelector('.drag-handle').dispatch('keydown', { key: 'ArrowDown' });
  assert.equal(page.take('reorder').length, 1);
});

test('a gate pressed while a field has the cursor shows its result, and the typed text is still there', () => {
  const story = (sel) => (page) => page.story.querySelector(sel);
  const fields = {
    search: { at: (page) => page.input, text: 'e' },
    answer: { id: 'q1', prepare: (page) => page.openQuestions(), at: story('textarea[data-field="answer"]') },
    title: { id: 'q1', prepare: (page) => story('.card-title')(page).dispatch('click'), at: story('.card-title-input') },
    feedback: { id: 'q1', prepare: (page) => story('.feedback-add')(page).dispatch('click'), at: story('textarea[data-field="feedback"]') },
    tag: { id: 'q1', prepare: (page) => page.button('Add a tag').dispatch('click'), at: story('.tag-input') },
    draft: { id: 'p1', prepare: (page) => story('.draft-text-btn')(page).dispatch('click'), at: story('textarea.draft-edit') },
    'New Story': { prepare: (page) => page.button('New Story').dispatch('click'), at: (page) => page.all('textarea.composer-area')[0] },
  };
  for (const [name, { id, prepare, at, text = 'Half a thought' }] of Object.entries(fields)) {
    for (const [target, action] of [['v1', 'accept'], ['r1', 'promote'], ['b1', 'demote']]) {
      const page = openBoard(TASKS());
      if (id) page.open(id);
      if (prepare) prepare(page);
      write(at(page), text);
      press(gate(page, target));
      assert.deepEqual(gates(page), [action + ' ' + target], name);
      leave(page);
      refresh(page, without(target));
      assert.ok(!page.card(target), name + ': the refresh is not held');
      assert.equal(at(page).value, text, name);
      page.pause(1000);
      press(gate(page, 'v2'));
      assert.equal(gates(page).length, 2, name + ': the next gate works too');
    }
  }
});

function pressWhileHeld(page, field, find) {
  write(field(page), 'e');
  refresh(page, changed('b2', { title: 'Renamed on disk' }));
  page.down();
  const button = find(page);
  button.dispatch('pointerdown', { button: 0 });
  field(page).blur();
  leave(page);
  assert.ok(button.isConnected, 'the pressed control is still there after 50 ms');
  page.up();
  find(page).dispatch('click');
  page.tick(50);
}
const searchField = (page) => page.input;
const answerField = (page) => page.story.querySelector('textarea[data-field="answer"]');

test('a slow press on a gate counts while a refresh is held, on the small card and in the opened story', () => {
  for (const [id, action] of [['v1', 'accept'], ['r1', 'promote'], ['b1', 'demote']]) {
    for (const field of [searchField, answerField]) {
      const page = openBoard(TASKS());
      if (field === answerField) { page.open('q1'); page.openQuestions(); }
      pressWhileHeld(page, field, () => gate(page, id));
      assert.deepEqual(gates(page), [action + ' ' + id], 'small card');
      assert.equal(page.card('b2').querySelector('.card-name').textContent, 'Renamed on disk', 'the held refresh lands after the press');
    }
    const page = openBoard(TASKS(), [], { openId: id });
    pressWhileHeld(page, searchField, () => page.story.querySelector('.story-head .btn-sm'));
    assert.deepEqual(gates(page), [action + ' ' + id], 'opened story');
  }
});

test('a slow click on "N questions" or on a card opens the story while a refresh is held', () => {
  for (const sel of ['.card-questions', '.card-open']) {
    const page = openBoard(TASKS());
    pressWhileHeld(page, searchField, () => page.card('q1').querySelector(sel));
    assert.equal(page.story.dataset.task, 'q1', sel);
  }
});

test('a press right after the last key is not lost to the search repaint, which follows the release', () => {
  const page = openBoard(TASKS());
  page.input.focus();
  page.key('two');
  const opener = page.card('q1').querySelector('.card-open');
  page.down();
  page.input.blur();
  page.tick(120);
  assert.ok(opener.isConnected);
  page.up();
  page.tick(120);
  assert.deepEqual(page.ids(), ['r2', 'q2', 'h2', 'b2', 'v2']);
});

test('a press never holds a refresh for good: release, cancel, a window that loses the focus, or five seconds end it', () => {
  const ends = { pointerup: (page) => page.up(), pointercancel: (page) => page.up('pointercancel'), blur: (page) => page.up('blur'), 'no release at all': (page) => assert.equal(page.tick(5000), 1) };
  for (const [name, end] of Object.entries(ends)) {
    const page = openBoard(TASKS());
    page.down();
    refresh(page, without('v1'));
    leave(page);
    assert.ok(page.card('v1'), name + ': held');
    end(page);
    page.tick(50);
    assert.ok(!page.card('v1'), name + ': landed');
    refresh(page, without('v1', 'v2'));
    assert.ok(!page.card('v2'), name + ': the next one is not held');
  }
  const page = openBoard(TASKS());
  page.down(2);
  refresh(page, without('v1'));
  assert.ok(!page.card('v1'), 'a right-click holds nothing');
});

test('a gate in the opened story leaves the field with the cursor, so its result shows', () => {
  for (const [id, action] of [['v1', 'accept'], ['r1', 'promote'], ['b1', 'demote']]) {
    const page = openBoard(TASKS(), [], { openId: id });
    const feedback = () => page.story.querySelector('textarea[data-field="feedback"]');
    page.story.querySelector('.feedback-add').dispatch('click');
    write(feedback(), 'Half a thought');
    press(page.story.querySelector('.story-head .btn-sm'));
    assert.deepEqual(gates(page), [action + ' ' + id]);
    refresh(page, changed(id, { title: 'Written' }));
    assert.equal(page.card(id).querySelector('.card-name').textContent, 'Written');
    assert.equal(feedback().value, 'Half a thought');
  }
});

test('text selected on the board does not hold back the result of a gate either', () => {
  const page = openBoard(TASKS());
  let selected = true;
  page.doc.getSelection = () => ({ isCollapsed: !selected, anchorNode: page.card('r1'), removeAllRanges() { selected = false; } });
  press(gate(page, 'v1'));
  refresh(page, without('v1'));
  assert.ok(!page.card('v1'));
});

test('a group fold survives a phase shown alone, the way back and a reload; the column folds start afresh', () => {
  const page = openBoard(TASKS(), [], { folds: { backlog: true } });
  head(page, 'hold').dispatch('click');
  head(page, 'ask').dispatch('click');
  const wanted = { ready: '3 r1 r2 r3', ask: '2', plan: '1 p1', hold: '2 h1 h2' };
  page.send({ type: 'reveal', columns: 'new' });
  assert.deepEqual(groups(page), wanted);
  page.column('new').querySelector('.col-head').dispatch('click');
  assert.equal(page.all('.col').length, 6);
  assert.deepEqual(groups(page), wanted);
  assert.ok(page.card('b1'), 'Backlog is open again');
  assert.deepEqual(groups(openBoard(TASKS(), [], page.saved)), wanted);
});

test('a gate button keeps the focus over any refresh; when its story moved on, the focus goes to the card or its heading, never to the page', () => {
  for (const id of ['v1', 'r1', 'b1']) {
    const page = openBoard(TASKS());
    gate(page, id).focus();
    refresh(page, TASKS());
    assertSame(page.doc.activeElement, gate(page, id), id);
  }
  const page = openBoard(TASKS());
  page.input.focus();
  gate(page, 'r1').dispatch('pointerdown', { button: 0 });
  assertSame(page.doc.activeElement, gate(page, 'r1'), 'a press by mouse takes the focus out of the search');
  refresh(page, changed('r1', { phase: 'backlog' }));
  assertSame(page.doc.activeElement, page.card('r1').querySelector('.card-open'), 'on the card, not on its new Demote');
  gate(page, 'v1').focus();
  page.send({ type: 'board', board: payload(without('v1'), [entry('v1', '[x] Review one', 'done')]) });
  assertSame(page.doc.activeElement, page.column('done').querySelector('.col-head'));
  const alone = openBoard(TASKS(), [], { onlyPhase: 'review' });
  gate(alone, 'v1').focus();
  alone.send({ type: 'board', board: payload(without('v1'), [entry('v1', '[x] Review one', 'done')]) });
  assertSame(alone.doc.activeElement, alone.column('review').querySelector('.col-head'));
});

test('closing a story whose card is not drawn leaves the focus on the heading of its group or column, or on Tags', () => {
  const close = (state) => { const page = openBoard(TASKS(), [], state); page.button('Close').dispatch('click'); return page; };
  const held = close({ openId: 'h1' });
  assertSame(held.doc.activeElement, head(held, 'hold'));
  const folded = close({ openId: 'v1', folds: { review: true } });
  assertSame(folded.doc.activeElement, folded.column('review').querySelector('.col-head'));
  const alone = close({ openId: 'v1', onlyPhase: 'backlog' });
  assertSame(alone.doc.activeElement, alone.column('backlog').querySelector('.col-head'));
  for (const filter of [{ userQuery: 'ready' }, { waitingOnly: true }]) {
    const page = close({ openId: 'h1', ...filter });
    assertSame(page.doc.activeElement, page.column('new').querySelector('.col-head'), 'its group is hidden: ' + JSON.stringify(filter));
  }
  const tagged = openBoard(changed('b1', { tags: ['api'] }), [], { openId: 'b1', overviewTag: 'api' });
  tagged.button('Close').dispatch('click');
  assertSame(tagged.doc.activeElement, tagged.all('.tags-toggle')[0]);
});

test('folding a group by keyboard keeps the focus on its heading and the column where it was', () => {
  const page = openBoard(TASKS());
  const results = () => page.column('new').querySelector('.results');
  results().scrollTop = 70;
  for (const state of ['false', 'true']) {
    head(page, 'ask').focus();
    head(page, 'ask').dispatch('click');
    assert.equal(head(page, 'ask').getAttribute('aria-expanded'), state);
    assertSame(page.doc.activeElement, head(page, 'ask'));
    assert.equal(results().scrollTop, 70);
  }
});

test('a story changes its group with the refresh, counts included, and an emptied group goes', () => {
  const page = openBoard(TASKS());
  assert.deepEqual(groups(page), { ready: '3 r1 r2 r3', ask: '2 q1 q2', plan: '1 p1', hold: '2' });
  refresh(page, changed('q1', { questions: [] }));
  assert.deepEqual(groups(page), { ready: '4 r1 q1 r2 r3', ask: '1 q2', plan: '1 p1', hold: '2' });
  refresh(page, changed('p1', { title: 'Idea', isDraft: false, ...ask() }));
  assert.deepEqual(groups(page), { ready: '3 r1 r2 r3', ask: '3 q1 q2 p1', hold: '2' });
});

test('on hold a New story stands in On hold in every state; with a groomer again it stands where it belongs (t-73ef)', () => {
  const given = { questions: [{ text: 'Why?', answer: 'So', suggestions: [] }] };
  const states = { bare: {}, blank: ask(), given, fed: { feedback: ['x'] } };
  const stories = (groomer) => Object.entries(states).flatMap(([id, over]) => [
    entry(id, 'Story', 'new', { groomer, ...over }), entry('d-' + id, 'DRAFT: Idea', 'new', { groomer, isDraft: true, ...over }),
  ]);
  const page = openBoard(stories('none'), [], { folds: { 'new:hold': false } });
  assert.deepEqual(groups(page), { hold: '8 bare d-bare blank d-blank given d-given fed d-fed' });
  refresh(page, stories('opus'));
  assert.deepEqual(groups(page), { ready: '1 bare', ask: '2 blank d-blank', plan: '5 d-bare given d-given fed d-fed' });
});

test('while an answer is typed no story changes its group; after the field is left it does, and the text is still there', () => {
  const page = openBoard(TASKS());
  page.open('q1');
  page.openQuestions();
  const answer = () => page.story.querySelector('textarea[data-field="answer"]');
  write(answer(), 'Half an ans');
  const before = groups(page);
  refresh(page, changed('q2', { questions: [] }));
  assert.deepEqual(groups(page), before);
  answer().blur();
  leave(page);
  assert.deepEqual(groups(page), { ready: '4 r1 r2 q2 r3', ask: '1 q1', plan: '1 p1', hold: '2' });
  assert.equal(answer().value, 'Half an ans');
});

test('previous and next walk New group by group and skip folded groups; a story of a folded group still has neighbours', () => {
  const page = openBoard(without('b1', 'b2', 'v1', 'v2', 'v3'));
  const walk = (from) => {
    page.send({ type: 'reveal', taskId: from });
    const seen = [from];
    while (seen.length < 20 && !page.button('Next story').disabled) { page.button('Next story').dispatch('click'); seen.push(page.story.dataset.task); }
    return seen.join(' ');
  };
  assert.equal(walk('r1'), 'r1 r2 r3 q1 q2 p1');
  head(page, 'ask').dispatch('click');
  assert.equal(walk('r1'), 'r1 r2 r3 p1');
  page.send({ type: 'reveal', taskId: 'q2' });
  page.button('Next story').dispatch('click');
  assert.equal(page.story.dataset.task, 'p1');
  page.send({ type: 'reveal', taskId: 'q2' });
  page.button('Previous story').dispatch('click');
  assert.equal(page.story.dataset.task, 'r3');
  head(page, 'hold').dispatch('click');
  assert.equal(walk('p1'), 'p1 h1 h2');
});

const drag = (y) => ({ dataTransfer: { types: [TYPE], files: [], setData() {}, setDragImage() {} }, clientY: y });
function dragOver(id, target, y) {
  const page = openBoard(TASKS());
  page.all('.cards').forEach((list) => list.children.forEach((card, i) => { card.getBoundingClientRect = () => ({ top: i * 40, left: 0, width: 100, height: 30 }); }));
  page.card(id).querySelector('.drag-handle').dispatch('dragstart', drag(0));
  const list = target.querySelector ? target : group(page, target).querySelector('.cards');
  const over = list.dispatch('dragover', drag(y));
  const lines = () => page.all('.drop-before, .drop-after').map((c) => c.dataset.card + ' ' + c.classes[c.classes.length - 1]);
  const shown = lines();
  list.dispatch('drop', drag(y));
  return { taken: over.prevented, shown, left: lines(), sent: page.take('reorder').map((m) => [m.taskId, m.phase, m.beforeId]), posted: page.posted.length };
}

test('a drop inside a group lands there, one at its end lands after its last story, and nothing else moves', () => {
  assert.deepEqual(dragOver('r3', 'ready', 5), { taken: true, shown: ['r1 drop-before'], left: [], sent: [['r3', 'new', 'r1']], posted: 1 });
  assert.deepEqual(dragOver('r1', 'ready', 50), { taken: true, shown: [], left: [], sent: [], posted: 0 }, 'on its own place');
  assert.deepEqual(dragOver('r1', 'ready', 70), { taken: true, shown: ['r3 drop-before'], left: [], sent: [['r1', 'new', 'r3']], posted: 1 });
  assert.deepEqual(dragOver('r1', 'ready', 200), { taken: true, shown: ['r3 drop-after'], left: [], sent: [['r1', 'new', 'p1']], posted: 1 });
  assert.deepEqual(dragOver('q1', 'ask', 200).sent, [['q1', 'new', 'r3']], 'right after q2');
  assert.match(css, /\n\.group \.cards \{[^}]*padding-bottom: 8px;/, 'a drop just below the last card still counts');
});

test('a drop on another group writes nothing and shows no line', () => {
  for (const [id, target] of [['r1', 'ask'], ['q1', 'ready']]) {
    for (const y of [5, 200]) assert.deepEqual(dragOver(id, target, y), { taken: false, shown: [], left: [], sent: [], posted: 0 });
  }
});

test('a card that changed its group during the drag is dropped into neither group', () => {
  const page = openBoard(TASKS());
  page.card('r1').querySelector('.drag-handle').dispatch('dragstart', drag(0));
  refresh(page, changed('r1', ask()));
  for (const key of ['ready', 'ask']) {
    const cards = group(page, key).querySelector('.cards');
    cards.children.forEach((card, i) => { card.getBoundingClientRect = () => ({ top: i * 40, height: 30 }); });
    cards.dispatch('drop', drag(200));
  }
  assert.deepEqual(page.take('reorder'), []);
});

test('Waits on you shows the waiting stories of a folded group; afterwards the group is folded again', () => {
  const page = openBoard(TASKS());
  const toggle = () => page.all('.waits-toggle')[0].dispatch('click');
  head(page, 'ask').dispatch('click');
  toggle();
  assert.deepEqual(groups(page), { ready: '3 r1 r2 r3', ask: '2 q1 q2' });
  toggle();
  assert.equal(groups(page).ask, '2');
});

test('a search repaint draws the groups of New exactly as a full repaint does', () => {
  const page = openBoard(TASKS());
  const look = () => page.column('new').querySelector('.results').children.map((g) => [g.dataset.group, !!g.hidden, g.textContent, ...g.querySelectorAll('.card').map((c) => c.dataset.card)].join(' '));
  for (const text of ['one', 'ready', 'held', 'o', 'nothing like it', 'two', '']) {
    page.input.focus();
    page.type(text);
    const partial = look();
    page.input.blur();
    refresh(page, TASKS());
    assert.deepEqual(partial, look(), '"' + text + '"');
  }
});

test('a saved draft unfolds the group it lands in', () => {
  for (const [groomer, key] of [['', 'plan'], ['none', 'hold']]) {
    const page = openBoard(TASKS(), [], { folds: { new: true, 'new:plan': true }, composerOpen: true, composerText: 'Idea', composerGroomer: groomer });
    page.button('Save Draft').dispatch('click');
    page.send({ type: 'draftResult', status: 'applied' });
    assert.equal(head(page, key).getAttribute('aria-expanded'), 'true');
  }
});

test('a button at the top right keeps clear of the tags below a title of one line; phase badges are darker on a light background', () => {
  const wide = css.slice(css.indexOf('@container (min-width: 480px)'), css.indexOf('\n}', css.indexOf('@container (min-width: 480px)')));
  assert.match(wide, /\.card:has\(\.card-foot > \.btn-sm\) \.card-top \{ min-height: 20px; \}/);
  assert.match(css, /\nbody\.vscode-light \.tag-status, body\.vscode-high-contrast-light \.tag-status \{ box-shadow: inset 0 0 0 20px rgba\(0, 0, 0, 0\.25\); \}/);
});

test('the dashed outline of a held card is a plain theme color in high contrast', () => {
  assert.match(css, /\n\.card\.on-hold \{ background: none; border: 1px dashed var\(--vscode-descriptionForeground, #9d9d9d\); \}/);
});
