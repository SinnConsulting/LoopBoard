'use strict';
// Read-only folds (t-c7e3): Delivered on a Review card and the four sections of an opened Done row
// fold like the story sections. media/board.js is a webview asset the Docker suite never loads, so
// — like test/board-section-folds.test.js — these invariants are asserted over the SOURCE TEXT.
// The rendered result is a VERIFICATION.md item.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const src = fs.readFileSync(path.join(__dirname, '..', 'media', 'board.js'), 'utf8');
const code = src.split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');

// Body of a top-level-in-IIFE `function <name>(...) { ... }`, up to its closing `  }` line.
function fnBody(name) {
  const start = code.indexOf('function ' + name + '(');
  assert.ok(start >= 0, 'expected function ' + name + ' in media/board.js');
  const end = code.indexOf('\n  }\n', start);
  assert.ok(end > start, 'expected the end of function ' + name);
  return code.slice(start, end);
}

// The `if (folded) { ... }` branch of a function body, up to its closing `    }` line.
function foldedBranch(body) {
  const start = body.indexOf('if (folded) {');
  assert.ok(start >= 0, 'expected an `if (folded) {` branch');
  const end = body.indexOf('\n    }\n', start);
  assert.ok(end > start, 'expected the end of the folded branch');
  return body.slice(start, end);
}

test('renderReadOnlySection folds through isSectionCollapsed with a sectionToggle desc-head', () => {
  const body = fnBody('renderReadOnlySection');
  assert.ok(body.startsWith('function renderReadOnlySection(t, name, label, text)'), 'signature (t, name, label, text)');
  assert.ok(body.includes('const folded = isSectionCollapsed(t.id, name);'), 'reads its fold via isSectionCollapsed(t.id, name)');
  assert.match(body, /h\('div', \{ class: 'desc-head' \},\s*sectionToggle\(t\.id, name, label\.toLowerCase\(\)\),\s*h\('div', \{ class: 'section-title' \}, label\)\)/,
    'the head is a desc-head holding the sectionToggle chevron and the label');
  assert.ok(body.includes("h('div', { class: 'desc-wrap' })"), 'the fold is a desc-wrap like the story sections');
  // Read-only: no editor, no patch.
  assert.doesNotMatch(body, /textarea|commitPatch|sectionEditing|data-field/, 'no editor in a read-only fold');
});

test('folded, renderReadOnlySection appends only the head plus a descPreview preview, and never renders markdown', () => {
  const body = fnBody('renderReadOnlySection');
  const branch = foldedBranch(body);
  assert.ok(branch.includes('descPreview(text)'), 'the folded preview is descPreview of the text');
  assert.match(branch, /head\.append\(h\('div', \{ class: 'desc-preview', title: preview \}, preview\)\)/, 'preview is TEXT on the head');
  assert.match(branch, /wrap\.append\(head\);\s*return wrap;\s*$/, 'folded: the head alone goes into the wrap, then return');
  assert.doesNotMatch(branch, /mdToHtml|html:/, 'folded must not render markdown');
  // Nothing else reaches the wrap before the fold decision.
  const beforeFold = body.slice(0, body.indexOf('if (folded) {'));
  assert.doesNotMatch(beforeFold, /wrap\.append|mdToHtml/, 'nothing is appended or rendered before the fold check');
  // Open: the markdown body with the openLink wiring.
  const open = body.slice(body.indexOf('if (folded) {') + branch.length);
  assert.ok(open.includes("h('div', { class: 'done-detail-text', html: mdToHtml(text) })"), 'open renders the markdown body');
  assert.ok(open.includes("a[data-mdlink]") && open.includes("type: 'openLink'"), 'open wires links to openLink');
});

test("renderReview renders Delivered through renderReadOnlySection as 'delivered'", () => {
  const body = fnBody('renderReview');
  assert.ok(body.includes("renderReadOnlySection(t, 'delivered', 'Delivered', t.delivered)"));
  assert.ok(body.includes('if (!t.delivered) return null;'), 'no Delivered still renders no block');
  assert.doesNotMatch(body, /mdToHtml/, 'Delivered is no longer rendered open by renderReview itself');
});

test('renderCard renders the four story sections read-only, each only when it has text (t-24da)', () => {
  const body = fnBody('renderCard');
  assert.match(body, /for \(const \[name, label\] of STORY_SECTIONS\) \{\n\s+if \(\(t\[name\] \|\| ''\)\.trim\(\)\) card\.append\(renderReadOnlySection\(t, name, label, t\[name\]\)\);/);
  // Selectable text: the read-only body carries no click handler besides links, no tabindex/role
  // view, and only the grip handle is draggable.
  const ro = fnBody('renderReadOnlySection');
  assert.doesNotMatch(ro, /onclick|tabindex|role:/, 'no click-to-edit view');
  assert.equal((ro.match(/addEventListener\(/g) || []).length, 1, 'the only listener is the link click');
  assert.ok(ro.includes("body.querySelectorAll('a[data-mdlink]').forEach((a) => {\n      a.addEventListener('click',"), 'on the links');
  const draggables = code.split('\n').filter((l) => /draggable: 'true'|\.draggable = true/.test(l));
  assert.equal(draggables.length, 1, 'one draggable element: the grip handle');
  const css = fs.readFileSync(path.join(__dirname, '..', 'media', 'board.css'), 'utf8');
  assert.doesNotMatch(css, /user-select:\s*none/, 'no section text is made unselectable');
});

test('a board refresh is held while text inside the board is selected, and flushed when released (t-24da)', () => {
  const vm = require('node:vm');
  const run = (sel, inRoot) => {
    const root = { contains: (n) => n === inRoot };
    const ctx = { document: { getSelection: () => sel, getElementById: (id) => (id === 'root' ? root : null) } };
    vm.createContext(ctx);
    vm.runInContext(fnBody('hasBoardSelection') + '\n  }', ctx);
    return ctx.hasBoardSelection();
  };
  const inside = {};
  assert.equal(run({ isCollapsed: true, anchorNode: inside }, inside), false, 'a collapsed selection (a caret) holds nothing');
  assert.equal(run({ isCollapsed: false, anchorNode: {} }, inside), false, 'a selection outside #root holds nothing');
  assert.equal(run({ isCollapsed: false, anchorNode: inside }, inside), true, 'a selection inside the board holds');
  assert.equal(run(null, inside), false);
  assert.ok(code.includes('function holdsRefresh() { return isEditing() || hasBoardSelection(); }'));
  assert.match(fnBody('scheduleRender'), /if \(holdsRefresh\(\)\) \{ pendingRender = true; return; \}/);
  assert.ok(code.includes('if (holdsRefresh() && !forceNextBoard) {\n        pendingBoard = incoming;'), 'the board message is held');
  assert.match(fnBody('flushDeferred'), /if \(holdsRefresh\(\)\) return;/);
  assert.ok(code.includes("document.addEventListener('focusout', () => {\n    setTimeout(flushDeferred, 50);\n  });"));
  const sc = code.split('\n').filter((l) => l.includes("addEventListener('selectionchange'"));
  assert.equal(sc.length, 1, 'one selectionchange listener');
  assert.ok(code.includes("document.addEventListener('selectionchange', () => {\n    if (pendingBoard || pendingRender) setTimeout(flushDeferred, 50);\n  });"));
  assert.doesNotMatch(code, /isEditing\(\) && !forceNextBoard|if \(isEditing\(\)\) \{ pendingRender/, 'no hold site is left on isEditing alone');
});

test('renderDone renders its sections through renderReadOnlySection; doneDetailBlock is gone', () => {
  const body = fnBody('renderDone');
  assert.ok(body.includes('renderReadOnlySection(t, name, label, text)'), 'Done sections go through the read-only fold');
  for (const [name, label] of [['delivered', 'Delivered'], ['problem', 'Problem'], ['description', 'Description'], ['goals', 'Goals'], ['approach', 'Approach']]) {
    assert.ok(body.includes("['" + name + "', '" + label + "', t." + name + ']'), 'Done row carries ' + name);
  }
  // Delivered first, then Problem → Description → Goals → Approach (t-24da adds the last).
  const order = ['delivered', 'problem', 'description', 'goals', 'approach'].map((n) => body.indexOf("['" + n + "',"));
  assert.deepEqual([...order].sort((a, b) => a - b), order, 'Delivered → Problem → Description → Goals → Approach');
  assert.ok(!src.includes('doneDetailBlock'), 'doneDetailBlock is neither defined nor called');
  // The row's own chevron stays transient and chevron-only.
  assert.ok(body.includes('u.doneOpen = !u.doneOpen'));
});
