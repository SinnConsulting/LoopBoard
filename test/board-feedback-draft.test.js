'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const board = fs.readFileSync(path.join(root, 'media', 'board.js'), 'utf8');
const host = fs.readFileSync(path.join(root, 'src', 'controller.ts'), 'utf8');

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

test('the Groom with select is built for cards in every phase, by the one existing block', () => {
  const card = block(board, 'function renderCard(');
  const groomBlock = card.slice(0, card.indexOf('const groomDefOpt = groomerDefaultOpt();'));
  assert.ok(groomBlock.length < card.length, 'renderCard builds the Groom with select');
  assert.doesNotMatch(groomBlock, /t\.phase === 'new' \|\| t\.phase === 'feedback'/, 'no phase condition before the Groom with block');
  assert.equal((card.match(/'Groom with'/g) || []).length, 2, 'one select and one label: no second copy of the block');
  assert.match(card, /groomSel,\s*groomEffortSelect\(t\),/);
  assert.doesNotMatch(card, /groomSel \?/);
});

test('a Feedback card with groomer none shows the hold badge', () => {
  const badge = block(board, 'function holdBadge(');
  assert.match(badge, /t\.phase !== 'new' && t\.phase !== 'feedback' && !t\.isDraft/);
});

test('no Feedback copy says the worker resumes; the tooltip and placeholder name the fold', () => {
  const tip = block(board, 'function questionWaitTip(');
  assert.doesNotMatch(tip, /resume/i);
  assert.match(tip, /groomer folds the answers/);
  assert.match(tip, /returns to Backlog/);
  const q = block(board, 'function renderQuestions(');
  assert.doesNotMatch(q, /worker resumes/);
  assert.match(q, /The groomer folds the answers into the story once all are answered, then the task returns to Backlog\./);
});

test('a draft card shows Review with and Review effort after Work effort; headline is the small card title', () => {
  const draft = block(board, 'function renderDraft(');
  assert.ok(draft.indexOf('workEffortSelect(t)') < draft.indexOf('reviewSelect(t)'));
  assert.ok(draft.indexOf('reviewSelect(t)') < draft.indexOf('reviewEffortSelect(t)'));
  assert.match(block(board, 'function plainTitle('), /t\.isDraft \? draftHeadline\(t\)/);
  const small = block(board, 'function renderSmallCard(');
  assert.match(small, /class: 'card-open', type: 'button', title: plainTitle\(t\)/);
  assert.match(small, /h\('span', \{ class: 'card-name' \}, plainTitle\(t\)\)/);
});

test('the headline drops the DRAFT: prefix and attachment links, folds to one line', () => {
  const fn = block(board, 'function draftHeadline(');
  assert.match(fn, /replace\(\/\^DRAFT:\\s\*\/, ''\)/);
  assert.match(fn, /extractAttachments\(raw, t\.id\)/);
  assert.match(fn, /stripAttachmentLinks/);
});

test('a titled draft is edited through the one-line editor; the story text is read-only and posts no description patch', () => {
  const draft = block(board, 'function renderDraft(');
  assert.match(draft, /commitPatch\(t\.id, 'title'/);
  const described = draft.split('\n').filter((l) => l.includes("'description'")).map((l) => l.trim());
  assert.deepEqual(described, ["descEl = desc ? renderReadOnlySection(t, 'description', 'Description', desc) : null;"], 'the only mention is the read-only box');
  assert.match(draft, /renderFeedback\(t\)/);
  assert.match(block(board, 'function renderReadOnlySection('), /mdToHtml\(text\)/);
});

test('the composer Title: maxlength is one named constant of 96, no limit on the story text', () => {
  assert.match(board, /const TITLE_MAX_LENGTH = 96;/);
  const comp = block(board, 'function renderComposer(');
  assert.match(comp, /maxlength: String\(TITLE_MAX_LENGTH\)/);
  assert.doesNotMatch(comp.slice(comp.indexOf("class: 'composer-area',"), comp.indexOf('area.value')), /maxlength/);
  assert.ok(comp.indexOf('titleInput,\n      area,') > 0, 'the Title sits above the story text');
});

test('the Title rides both draft messages, is kept in webview state, and Cancel and close clear it', () => {
  assert.match(board, /type: 'createDraftWithAttach', title, text: t/);
  assert.match(board, /post\(\{ type: 'createDraft', title, text: t/);
  assert.match(board, /let composerTitle = saved\.composerTitle \|\| '';/);
  assert.match(board, /composerOpen, composerTitle, composerText/);
  assert.match(block(board, 'function clearComposer()'), /composerTitle = '';/);
  assert.match(block(board, 'function closeComposer()'), /clearComposer\(\);/);
  const cancel = board.slice(board.indexOf("'Cancel'") - 60, board.indexOf("'Cancel'"));
  assert.match(cancel, /onclick: closeComposer/);
  assert.match(block(board, 'function composerHasContent()'), /composerTitle\.trim\(\)\.length > 0 \|\| composerText\.trim\(\)\.length > 0/);
});

test('the host reads the Title and still answers draftResult', () => {
  const fn = block(host, 'private async onCreateDraft(');
  assert.match(fn, /canonicalLine\(String\(msg\.title \?\? ''\)\)/);
  assert.match(fn, /createDraft\(text, today\(\), this\.draftRouting\(msg\), title\)/);
});

test('a long draft title cannot widen the card: the small card title and the story title are width-bounded', () => {
  const css = fs.readFileSync(path.join(root, 'media', 'board.css'), 'utf8');
  assert.match(css, /\.card-open \{[^}]*min-width: 0;/);
  assert.match(css, /\.card-name \{[^}]*-webkit-line-clamp: 3;[^}]*overflow: hidden;[^}]*min-width: 0;[^}]*overflow-wrap: anywhere;/);
  assert.match(css, /\.draft-text-btn \{[^}]*min-width: 0;[^}]*white-space: normal;[^}]*overflow-wrap: anywhere;/);
  assert.match(board, /class: 'card-open'/);
});
