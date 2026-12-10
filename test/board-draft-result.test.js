'use strict';
// t-24da part 9: the New Story composer keeps the story until the host confirms the draft. The
// webview (media/board.js) and the showcase mirror host never load in the Docker suite, so their
// wiring is pinned as SOURCE TEXT; the live behaviour is a VERIFICATION.md item (unrun headless).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = (...p) => fs.readFileSync(path.join(root, ...p), 'utf8');
const code = (src) => src.split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
const board = code(read('media', 'board.js'));

function block(text, marker) {
  const start = text.indexOf(marker);
  assert.ok(start >= 0, 'expected to find: ' + marker);
  let depth = 0;
  for (let i = text.indexOf('{', start); i < text.length; i++) {
    if (text[i] === '{') depth++;
    else if (text[i] === '}' && --depth === 0) return text.slice(start, i + 1);
  }
  throw new Error('unbalanced braces after ' + marker);
}

const composer = block(board, 'function renderComposer(');
const commit = block(composer, 'const commitDraft = () => {');

test('commitDraft posts the draft, does not close the composer, and marks it as saving', () => {
  assert.ok(!commit.includes('closeComposer('), 'the composer closes on the host answer, not on the click');
  assert.match(commit, /if \(!composerHasContent\(\) \|\| composerSaving\) return;/, 'a second commit while saving posts nothing');
  assert.match(commit, /composerSaving = true;\n\s*saveBtn\.disabled = true;\n\s*area\.readOnly = true;\n\s*titleInput\.readOnly = true;/);
  assert.ok(commit.indexOf("post({ type: 'createDraft'") < commit.indexOf('composerSaving = true;'));
});

test('a repaint while saving rebuilds the composer in the saving state', () => {
  assert.match(composer, /area\.readOnly = composerSaving;/);
  assert.match(composer, /disabled: composerSaving \|\| !composerHasContent\(\)/);
  assert.match(composer, /titleInput\.readOnly = composerSaving;/);
  assert.match(composer, /const addPendingAttachment = \(file\) => \{\n\s*if \(composerSaving\) return;/, 'no file joins a draft already posted');
});

test('closeComposer lives at board scope and clears the saving mark; Cancel clears it too', () => {
  assert.match(board, /\n  function closeComposer\(\) \{ composerOpen = false; composerSaving = false; composerTitle = ''; composerText = ''; resetComposerRouting\(\); composerAttachments = \[\]; phase = 'new'; resetSearch\(\); saveState\(\); render\(\); \}/);
  assert.ok(!composer.includes('const closeComposer'), 'no inner copy the listener cannot reach');
  assert.match(composer, /if \(e\.key === 'Escape'\) \{ e\.preventDefault\(\); closeComposer\(\); return; \}/, 'Escape as today');
  assert.match(composer, /onclick: \(\) => \{ composerOpen = false; composerSaving = false; composerTitle = ''; composerText = ''; resetComposerRouting\(\); composerAttachments = \[\]; saveState\(\); render\(\); \} \}, 'Cancel'\)/);
});

test('the message listener handles draftResult and closes the composer only on applied', () => {
  const branch = board.slice(board.indexOf("} else if (msg.type === 'draftResult') {"), board.indexOf("} else if (msg.type === 'reveal') {"));
  assert.ok(branch.length > 0, 'a draftResult branch beside the others');
  assert.match(branch, /if \(!composerSaving\) return;/, 'an answer with no draft in flight changes nothing');
  assert.match(branch, /composerSaving = false;/);
  assert.match(branch, /if \(msg\.status === 'applied'\) closeComposer\(\);\n\s*else \{ composerNeedsFocus = true; render\(\); \}/);
  assert.equal(branch.split('closeComposer(').length - 1, 1);
  assert.ok(!branch.includes('pushToast'), 'the host shows the warning; the webview adds none');
});

test('the saving mark is not persisted and applyBoard leaves it alone', () => {
  const save = block(board, 'function saveState(');
  assert.ok(!save.includes('composerSaving'));
  assert.ok(!block(board, 'function applyBoard(').includes('composerSaving'));
  assert.match(board, /let composerSaving = false;/);
});

test('the showcase mirror host answers createDraft with draftResult before its refresh', () => {
  const host = read('docs', 'showcase', 'studio', 'lib', 'host.js');
  const draft = host.slice(host.indexOf("case 'createDraft':"), host.indexOf("case 'reveal':"));
  const answer = "await this.post('board', { type: 'draftResult', status: 'applied' });";
  assert.ok(draft.includes(answer));
  assert.ok(draft.indexOf(answer) < draft.indexOf('return this.refresh();'));
});
