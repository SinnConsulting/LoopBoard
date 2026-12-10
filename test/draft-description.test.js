'use strict';
// The New Story composer's copy into a fresh draft's ## Description (t-c4d1, item 4). The index title
// stays the flattened `DRAFT:` one-liner (store.createDraft); `draftDescription` (src/taskfile.ts,
// pure) builds the verbatim multi-line copy the eager-scaffolded task file also gets. The store's
// wiring and the draft card's paint are pinned in test/board-single-line.test.js [G9].
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { draftDescription, draftIndexParts, parseTaskFile, serializeTaskFile } = require('../out-test/taskfile.js');
const { parseTodo } = require('../out-test/parser.js');

const store = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'store.ts'), 'utf8');

// createDraft builds its title and copy through the pure draftIndexParts; the store must use it.
assert.ok(store.includes('title: parts.indexTitle,'), 'store.createDraft takes the index title from draftIndexParts');
assert.ok(store.includes('skeleton.description = parts.description;'), 'store.createDraft takes the copy from draftIndexParts');
const draftTitle = (text) => draftIndexParts('', text).indexTitle;

// The skeleton createDraft writes, carrying the copy; returns the first written text.
function scaffold(text) {
  const skeleton = parseTaskFile('');
  skeleton.added = '2026-09-26';
  skeleton.description = draftDescription(text);
  return serializeTaskFile(skeleton, draftTitle(text), 't-1');
}
function assertFixpoint(out, text) {
  assert.equal(serializeTaskFile(parseTaskFile(out), draftTitle(text), 't-1'), out, 'the first write is a fixpoint');
}

test('[G1] a numbered list is copied verbatim; the skeleton round-trips; the title stays one line', () => {
  const text = '1. a\n2. b';
  assert.equal(draftDescription(text), text);
  const out = scaffold(text);
  assertFixpoint(out, text);
  assert.equal(parseTaskFile(out).description, text);
  assert.equal(draftTitle(text), 'DRAFT: 1. a 2. b');
});

test('[G2] a one-line text gets no copy (it is the title already)', () => {
  assert.equal(draftDescription('fix the thing'), undefined);
  assert.equal(parseTaskFile(scaffold('fix the thing')).description, undefined);
});

test('[G3] every loopboard-pending placeholder is removed from the copy', () => {
  const copy = draftDescription('see\n[img.png](loopboard-pending:1)\nand [b.png](loopboard-pending:2) here');
  assert.equal(copy, 'see\n\nand here');
  assert.doesNotMatch(copy, /loopboard-pending/);
});

test('[G4] a .loopboard/cache link is removed from the copy (it stays in the title, one chip)', () => {
  const copy = draftDescription('look\n[x.png](.loopboard/cache/t-1/x.png)\nat this [x.png](.loopboard/cache/t-1/x.png)');
  assert.equal(copy, 'look\n\nat this');
  assert.doesNotMatch(copy, /\.loopboard\/cache/);
});

test('[G5] blank edge lines are trimmed; the inner blank line and indentation stay', () => {
  assert.equal(draftDescription('\n\n  a\n\n  b\n\n'), '  a\n\n  b');
});

test('[G6] a `## Foo` line is kept in the copy and the task file round-trips it on the first write', () => {
  const text = 'intro\n## Foo\nmore';
  assert.equal(draftDescription(text), text);
  const out = scaffold(text);
  const back = parseTaskFile(out);
  assert.equal(back.description, text, 'still in Description');
  assert.deepEqual(back.unknownLines, []);
  assertFixpoint(out, text);
});

test('[G7] a `- [ ] x` line is kept in the copy, and the title is one line', () => {
  const text = 'todo:\n- [ ] x';
  assert.equal(draftDescription(text), text);
  const title = draftTitle(text);
  assert.equal(title, 'DRAFT: todo: - [ ] x');
  const doc = parseTodo('## Tasks\n\n- [ ] ' + title + '\n  - id: t-1\n');
  assert.equal(doc.entries.length, 1, 'the index still holds one entry');
});

test('[G8] only placeholders and whitespace: no copy', () => {
  assert.equal(draftDescription('[a.png](loopboard-pending:1)\n  \n[b.png](loopboard-pending:2)\n'), undefined);
  assert.equal(draftDescription('  \n\t\n'), undefined);
});

test('[T1] without a Title the output is the one-line index title and today\'s copy, byte for byte', () => {
  for (const text of ['fix the thing', '1. a\n2. b', '  spaced   out  \n']) {
    const parts = draftIndexParts('', text);
    assert.equal(parts.indexTitle, 'DRAFT: ' + text.trim().replace(/\s+/g, ' '));
    assert.equal(parts.description, draftDescription(text));
    assert.deepEqual(draftIndexParts('   ', text), parts, 'a blank Title is no Title');
  }
});

test('[T2] a Title becomes the index line and the whole story text, also one line, lands in ## Description', () => {
  const one = draftIndexParts('  Retry   webhooks ', 'fix the thing');
  assert.equal(one.indexTitle, 'DRAFT: Retry webhooks');
  assert.equal(one.description, 'fix the thing');
  const many = draftIndexParts('Lists', '1. a\n2. b');
  assert.equal(many.indexTitle, 'DRAFT: Lists');
  assert.equal(many.description, '1. a\n2. b');
});

test('[T3] a titled draft strips placeholders and cache links from the copy and keeps no line for empty text', () => {
  const parts = draftIndexParts('T', 'see [a.png](loopboard-pending:1) and [b.png](.loopboard/cache/t-1/b.png)');
  assert.equal(parts.description, 'see and');
  assert.equal(draftIndexParts('T', '   ').description, undefined);
});

test('[T4] a multi-line Title folds to one index line that parses back as ONE entry', () => {
  const parts = draftIndexParts('a\nb', 'x');
  assert.equal(parts.indexTitle, 'DRAFT: a b');
  const doc = parseTodo('## Tasks\n\n- [ ] ' + parts.indexTitle + '\n  - id: t-1\n');
  assert.equal(doc.entries.length, 1);
  assert.equal(doc.entries[0].isDraft, true);
});

test('[T5] the titled skeleton round-trips as a fixpoint', () => {
  const parts = draftIndexParts('Retry', 'one line story');
  const skeleton = parseTaskFile('');
  skeleton.added = '2026-12-10';
  skeleton.description = parts.description;
  const out = serializeTaskFile(skeleton, parts.indexTitle, 't-1');
  assert.equal(serializeTaskFile(parseTaskFile(out), parts.indexTitle, 't-1'), out);
  assert.equal(parseTaskFile(out).description, 'one line story');
});
