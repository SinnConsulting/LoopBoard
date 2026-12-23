'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const src = fs.readFileSync(path.join(__dirname, '..', 'media', 'board.js'), 'utf8');
const code = src.split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');

function fnBody(name) {
  const start = code.indexOf('function ' + name + '(');
  assert.ok(start >= 0, 'expected function ' + name + ' in media/board.js');
  const end = code.indexOf('\n  }\n', start);
  assert.ok(end > start, 'expected the end of function ' + name);
  return code.slice(start, end);
}

test('story sections with no override start open, only Approach starts folded', () => {
  assert.ok(code.includes("const STORY_SECTIONS = [['goals', 'Goals'], ['problem', 'Problem'], ['description', 'Description'], ['approach', 'Approach']];"),
    'STORY_SECTIONS lists the four sections in order');
  assert.ok(fnBody('renderReadOnlySection').includes('isSectionCollapsed(t.id, name)'), 'story sections read their fold via isSectionCollapsed');
  const body = fnBody('isSectionCollapsed');
  assert.ok(/\n\s*return name === 'approach';\s*$/.test(body), 'a section with no override is open, except Approach');
  assert.match(body, /const over = sections\[id\];/, 'folds are kept per story, not per phase');
});

test('the Open questions panel folds through the same rule and starts open', () => {
  assert.ok(code.includes("isSectionCollapsed(t.id, 'questions')"), 'the questions panel reads its fold via isSectionCollapsed');
  const body = fnBody('isSectionCollapsed');
  assert.ok(!/questions|STORY_SECTION_NAMES|\? true :/.test(body), 'no per-name fallback in isSectionCollapsed');
  const q = code.slice(code.indexOf('function renderQuestions('));
  assert.ok(q.includes('panel.append(head);\n    if (!qFolded) panel.append(list);'), 'folded panel keeps its head, drops its rows');
  assert.ok(/h\('span', \{ class: 'qa-title' \}, 'Open questions'\), countEl, pendingEl\)/.test(q), 'head shows the count and the re-groom badge');
});

test('a section fold is one override of one story, written by its own chevron only', () => {
  const body = fnBody('toggleSection');
  assert.match(body, /sections\[id\]\[name\] = !isSectionCollapsed\(id, name\);/);
  assert.ok(!/delete /.test(body));
  assert.equal(code.split('toggleSection(').length - 1, 2, 'the definition and the chevron');
  assert.doesNotMatch(code, /Collapse all|Expand all|setPhaseCollapsed/);
});
