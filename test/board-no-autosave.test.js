'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '..', 'media', 'board.js'), 'utf8');
const code = (text) => text.split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
const src = code(source);

function block(text, marker, from) {
  const start = text.indexOf(marker, from || 0);
  assert.ok(start >= 0, 'expected ' + JSON.stringify(marker) + ' in media/board.js');
  let depth = 0;
  for (let i = text.indexOf('{', start); i < text.length; i++) {
    if (text[i] === '{') depth++;
    else if (text[i] === '}' && --depth === 0) return { text: text.slice(start, i + 1), start, end: i + 1 };
  }
  throw new Error('unbalanced braces after ' + marker);
}
const fn = (name) => block(src, 'function ' + name + '(').text;

const EDITORS = [
  { fn: 'renderCard', commit: 'commitTitle' },
  { fn: 'renderDraft', commit: 'commitDraft' },
  { fn: 'renderQuestions', commit: 'commitAnswer' },
  { fn: 'renderFeedbackComposer', commit: 'commitFeedback' },
];

function uses(body, id) {
  const re = new RegExp('\\b' + id + '\\b');
  return body.split('\n').filter((l) => re.test(l) && !l.includes('const ' + id + ' = ')).map((l) => l.trim());
}

test('no click-outside path saves: the registry is gone and no commit rides a blur/focusout/outside hook', () => {
  assert.doesNotMatch(src, /\bsetActiveEditor\b|\bclearActiveEditor\b|\bactiveEditor\b/, 'the t-471a registry is gone');
  const docListeners = src.split('\n').filter((l) => /\bdocument\.addEventListener\(/.test(l));
  assert.ok(docListeners.length > 0, 'the guard is looking at real listeners');
  const outside = docListeners.filter((l) => /'(pointerdown|mousedown|click|pointerup)'/.test(l)).map((l) => l.trim());
  assert.deepEqual(outside, ["document.addEventListener('pointerdown', (e) => {", "for (const end of ['pointerup', 'pointercancel']) document.addEventListener(end, endPress, true);"], 'one document-level outside-click listener, one that ends a press');
  assert.doesNotMatch(block(src, 'function endPress()').text, /commit|sendPatch|stageRow|maybeFlush|flushAnswers/, 'the end of a press commits nothing');
  const pointerdown = block(src, "document.addEventListener('pointerdown'");
  assert.match(src.slice(pointerdown.end), /^, true\);/, 'it listens in the capture phase');
  assert.doesNotMatch(pointerdown.text, /commit|sendPatch|stageRow|maybeFlush|flushAnswers/, 'it commits nothing');
  const focusout = block(src, "document.addEventListener('focusout'").text;
  assert.doesNotMatch(focusout, /commit|sendPatch|stageRow|maybeFlush/);
  const hook = /'(blur|focusout|focus|focusin|pointerdown|mousedown)'|\bon(blur|focusout|focus|pointerdown|mousedown)\b/;
  for (const e of EDITORS) {
    const body = fn(e.fn);
    for (const id of [e.commit].concat(e.commit === 'commitAnswer' ? ['stageRow', 'maybeFlush'] : [])) {
      const bad = uses(body, id).filter((l) => hook.test(l));
      assert.deepEqual(bad, [], e.fn + ': ' + id + ' is handed to a blur/focus/outside-click hook');
    }
    assert.doesNotMatch(body, /addEventListener\('(blur|focusout)'/, e.fn + ' registers no blur/focusout handler');
  }
});

test('each commit is called only from its Save, ⌘S, Enter, Accept, chip × and attach sites', () => {
  const expect = {
    commitTitle: [/^title: 'Save \(Cmd\/Ctrl\+S\)', 'aria-label': 'Save title', onclick: commitTitle,$/,
      /^if \(isSaveShortcut\(e\)\) \{ e\.preventDefault\(\); commitTitle\(\); \}$/],
    commitDraft: [/^title: 'Save \(Cmd\/Ctrl\+S\)', onclick: commitDraft,$/,
      /^if \(isSaveShortcut\(e\)\) \{ e\.preventDefault\(\); commitDraft\(\); return; \}$/,
      /^if \(!e\.shiftKey\) commitDraft\(\);$/],
    commitAnswer: [/^const area = renderFieldAttachmentsArea\(val, \(newVal\) => \{ ta\.value = newVal; commitAnswer\(\); \}, t\.id\);$/,
      /^title: 'Save \(Cmd\/Ctrl\+S\)', onclick: commitAnswer,$/,
      /^if \(isSaveShortcut\(e\)\) \{ e\.preventDefault\(\); commitAnswer\(\); return; \}$/,
      /^if \(!e\.shiftKey\) commitAnswer\(\);$/,
      /^commitAnswer\(\);$/,
      /^commits\.push\(\{ commit: commitAnswer, stage: stageRow, isDirty: /,
      /^const acceptSuggestion = \(\) => \{ ta\.value = s \+ ' accepted'; commitAnswer\(\); suggWrap\.remove\(\); \};$/],
    commitFeedback: [/^title: 'Save \(Cmd\/Ctrl\+S\)', onclick: commitFeedback,$/,
      /^if \(isSaveShortcut\(e\)\) \{ e\.preventDefault\(\); commitFeedback\(\); \}$/],
  };
  for (const e of EDITORS) {
    const got = uses(fn(e.fn), e.commit);
    assert.equal(got.length, expect[e.commit].length, e.fn + ': ' + e.commit + ' call sites\n' + got.join('\n'));
    got.forEach((l, i) => assert.match(l, expect[e.commit][i], e.fn + ': unexpected ' + e.commit + ' site'));
  }

  for (const [name, id] of [['renderDraft', 'commitDraft'], ['renderQuestions', 'commitAnswer']]) {
    assert.match(block(fn(name), "if (e.key === 'Enter') {").text, new RegExp('if \\(!e\\.shiftKey\\) ' + id + '\\(\\);'));
  }
  assert.match(block(fn('renderQuestions'), "wireFieldAttach(ta, t.id, 'answer', i, (path, filename) => {").text, /commitAnswer\(\);/);
  assert.doesNotMatch(fn('renderQuestions'), /\bc\.commit\(/);
  assert.match(fn('renderQuestions'), /onclick: \(\) => \{ commits\.filter\(\(c\) => c\.isDirty\(\)\)\.forEach\(\(c\) => c\.stage\(\)\); maybeFlush\(\); updateSaveAll\(\); \},/);
  assert.deepEqual(uses(fn('renderQuestions'), 'acceptSuggestion').length, 1);
  assert.match(uses(fn('renderQuestions'), 'acceptSuggestion')[0], /^\}, acceptSuggestion, s\)\);$/);
});

test('the story sections have no editor left: renderCard reaches them only through renderReadOnlySection, and the chevron commits nothing', () => {
  assert.doesNotMatch(src, /\bcommitOpenEditor\b/, 'commitOpenEditor is gone');
  const toggle = fn('sectionToggle');
  assert.match(toggle, /^function sectionToggle\(taskId, name, label\) \{/, 'sectionToggle takes no commit hook');
  assert.match(toggle, /onclick: \(\) => toggleSection\(taskId, name\),/);
  assert.doesNotMatch(toggle, /commit|onBefore/);
  assert.doesNotMatch(fn('toggleSection'), /sectionEditing|sectionDrafts|commit|sendPatch/);
  for (const gone of ['renderDetailSection', 'DETAIL_SECTIONS', 'sectionEditing', 'sectionDrafts', 'sectionNeedsFocus', 'commitSection', 'desc-rendered']) {
    assert.ok(!source.includes(gone), gone + ' is gone from media/board.js');
  }
  assert.doesNotMatch(src, /role: 'button'/, 'no click-to-edit view is left');
  for (const placeholder of ['Add a problem statement', 'Add a description', 'Add goals']) {
    assert.ok(!src.includes(placeholder), 'no "' + placeholder + '" placeholder');
  }
  const card = fn('renderCard');
  assert.match(card, /for \(const \[name, label\] of STORY_SECTIONS\) \{\n\s+if \(\(t\[name\] \|\| ''\)\.trim\(\)\) body\.append\(renderReadOnlySection\(t, name, label, t\[name\]\)\);\n\s+else body\.append\(missingSection\(label\)\);\n\s+\}/);
  for (const name of ['problem', 'description', 'goals', 'approach']) {
    assert.ok(!new RegExp('t\\.' + name + '\\b').test(card), 'renderCard reads t.' + name + ' only through the section list');
  }
  for (const field of ['description', 'problem', 'goals', 'approach']) {
    assert.doesNotMatch(src, new RegExp("(commitPatch|sendPatch)\\([^\\n]*'" + field + "'"), 'no ' + field + ' patch');
  }
});

test('a click outside leaves every edited editor open: drafts and editing flags clear only in commit, Escape or the clean close', () => {
  const clears = (name) => {
    const re = new RegExp('\\b' + name + '(\\[[^\\]]*\\])? = (null|false|\'\'|undefined)(?!\\w)|delete [\\w.]*\\b' + name + '\\[');
    const out = [];
    let at = 0;
    for (const l of src.split('\n')) {
      if (re.test(l)) out.push({ line: l.trim(), at: at + l.search(re) });
      at += l.length + 1;
    }
    return out;
  };
  const range = (marker, from) => block(src, marker, from);
  const within = (hit, ranges) => ranges.some((r) => hit.at >= r.start && hit.at < r.end);
  const check = (names, ranges, label) => {
    for (const n of names) {
      const hits = clears(n);
      assert.ok(hits.length > 0, label + ': expected ' + n + ' to be cleared somewhere');
      for (const h of hits) assert.ok(within(h, ranges), label + ': ' + n + ' cleared outside commit/Escape: ' + h.line);
    }
  };
  const escBranch = (commitMarker, fnName, needle) => {
    const r = range("if (e.key === 'Escape') {", range(commitMarker, src.indexOf('function ' + fnName + '(')).start);
    assert.ok(r.text.includes(needle), fnName + ': its Escape branch clears ' + needle);
    return r;
  };
  const commitOf = (marker, fnName) => range(marker, src.indexOf('function ' + fnName + '('));
  const cleanCloseOf = (fnName, container) => {
    const f = range('function ' + fnName + '(');
    const r = range('registerCleanClose(' + container + ',', f.start);
    assert.ok(r.end <= f.end, fnName + ': its clean close is its own');
    return r;
  };

  check(['titleDraft', 'editingTitle'],
    [commitOf('const commitTitle = () => {', 'renderCard'), escBranch('const commitTitle = () => {', 'renderCard', 'u.titleDraft = null'),
      cleanCloseOf('renderCard', 'titleRow')], 'title');
  check(['draftText', 'editingDraft'],
    [commitOf('const commitDraft = () => {', 'renderDraft'), escBranch('const commitDraft = () => {', 'renderDraft', 'u.draftText = null'),
      cleanCloseOf('renderDraft', 'draftEditor')], 'DRAFT');
  check(['answerDrafts', 'qaEditOpen'],
    [commitOf('const stageRow = () => {', 'renderQuestions'), commitOf('const flushAnswers = (raw) => {', 'renderQuestions'),
      escBranch('const stageRow = () => {', 'renderQuestions', 'delete u.answerDrafts[i]'),
      cleanCloseOf('renderQuestions', 'item')], 'answer');
  assert.deepEqual(uses(fn('renderQuestions'), 'flushAnswers'), ['if (values.every((v) => v.trim().length > 0)) flushAnswers(values);']);
  const toggles = src.split('\n').filter((l) => /qaEditOpen\[i\] = !/.test(l)).map((l) => l.trim());
  assert.deepEqual(toggles, ["editBtn.addEventListener('click', () => { u.qaEditOpen[i] = !u.qaEditOpen[i]; setCollapsed(!u.qaEditOpen[i]); });"]);
  check(['feedbackDraft', 'feedbackOpen'], [range('function closeFeedbackComposer(')], 'feedback');
  const closers = src.split('\n').filter((l) => /closeFeedbackComposer\(u\)/.test(l) && !/function closeFeedbackComposer/.test(l));
  assert.equal(closers.length, 3, 'closeFeedbackComposer has exactly three callers');
  const fbRanges = [commitOf('const commitFeedback = () => {', 'renderFeedbackComposer'),
    escBranch('const commitFeedback = () => {', 'renderFeedbackComposer', 'closeFeedbackComposer(u)'),
    cleanCloseOf('renderFeedbackComposer', 'composer')];
  let at = 0;
  for (const l of src.split('\n')) {
    if (/closeFeedbackComposer\(u\)/.test(l) && !/function closeFeedbackComposer/.test(l)) {
      assert.ok(within({ at: at + l.indexOf('closeFeedbackComposer(u)') }, fbRanges), 'closeFeedbackComposer called outside commit/Escape: ' + l.trim());
    }
    at += l.length + 1;
  }
});

test('the title editor takes focus once, when it opens — not on every render', () => {
  const card = fn('renderCard');
  const focusLines = card.split('\n').filter((l) => l.includes('input.focus()')).map((l) => l.trim());
  assert.deepEqual(focusLines, ['if (u.titleNeedsFocus) { u.titleNeedsFocus = false; requestAnimationFrame(() => input.focus()); }'],
    'the only title focus is the one-shot');
  const arms = src.split('\n').filter((l) => /titleNeedsFocus = true/.test(l));
  assert.equal(arms.length, 1, 'armed in exactly one place');
  assert.match(arms[0], /class: 'card-title', type: 'button', onclick: \(\) => \{ u\.editingTitle = true; u\.titleDraft = t\.title; u\.titleNeedsFocus = true; render\(\); \}/,
    'armed where the title editor opens');
  assert.match(fn('renderDraft'), /if \(u\.draftNeedsFocus\) \{ u\.draftNeedsFocus = false; requestAnimationFrame\(\(\) => ta\.focus\(\)\); \}/);
});
