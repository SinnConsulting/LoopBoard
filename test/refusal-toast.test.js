'use strict';
// Honest refusal toasts and the patch round trip (t-5831).
//
// The toast text is the pure `refusalToast` in src/merge.ts, run for real. The host wiring
// (src/store.ts, src/controller.ts) imports vscode and the webview side (media/board.js) is never
// loaded by the Docker suite, so — the test/board-patch-echo.test.js technique — their invariants
// are asserted over the SOURCE TEXT.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { refusalToast, fieldLabel } = require('../out-test/merge.js');

const root = path.resolve(__dirname, '..');
const read = (...p) => fs.readFileSync(path.join(root, ...p), 'utf8');
const codeLines = (src) => src.split('\n').filter((l) => !l.trim().startsWith('//'));

const ALL_FIELDS = ['title', 'model', 'groomer', 'answer', 'answers', 'feedbackAdd', 'feedbackItem', 'description', 'problem', 'goals', 'someFutureField'];
const RAW_KINDS = ['feedbackAdd', 'feedbackItem', 'answers'];

// ---- the pure toast text ----

test('a conflict says the task changed on disk and names the human field label', () => {
  assert.equal(refusalToast('conflict', 'description'), 'Task changed on disk — your description edit was not applied.');
  assert.match(refusalToast('conflict', 'feedbackAdd'), /your feedback edit was not applied/);
  assert.match(refusalToast('conflict', 'feedbackItem'), /your feedback edit was not applied/);
  assert.match(refusalToast('conflict', 'answers'), /your answer edit was not applied/);
  assert.match(refusalToast('conflict', 'answer'), /your answer edit was not applied/);
  assert.match(refusalToast('conflict', 'model'), /your worker model edit/);
  for (const f of ALL_FIELDS) assert.match(refusalToast('conflict', f), /^Task changed on disk/, f);
});

test('for answers and feedback a conflict also says the text was kept; other fields do not promise it', () => {
  for (const f of ['answer', 'answers', 'feedbackAdd', 'feedbackItem']) {
    assert.match(refusalToast('conflict', f), /Your text was kept/, f);
  }
  for (const f of ['title', 'model', 'groomer', 'description', 'problem', 'goals']) {
    assert.doesNotMatch(refusalToast('conflict', f), /kept/, f + ' is not rescued yet (follow-up story)');
  }
});

test('unsupported says to reload the window and never says "changed on disk"', () => {
  for (const f of ALL_FIELDS) {
    const text = refusalToast('unsupported', f);
    assert.match(text, /out of step/, f);
    assert.match(text, /Reload the window/, f);
    assert.doesNotMatch(text, /changed on disk/, f);
  }
  assert.equal(refusalToast('unsupported', 'someFutureField'),
    'The board and the extension are out of step — your edit was not applied. Reload the window (Developer: Reload Window).',
    'a field this build does not know is simply "your edit"');
});

test('notfound keeps today\'s text; applied and noop say nothing', () => {
  for (const f of ALL_FIELDS) {
    assert.equal(refusalToast('notfound', f), 'That task no longer exists on disk — the board was refreshed.', f);
    assert.equal(refusalToast('applied', f), undefined, f);
    assert.equal(refusalToast('noop', f), undefined, f);
  }
});

test('no outcome\'s text contains a raw patch kind', () => {
  for (const status of ['conflict', 'unsupported', 'notfound']) {
    for (const f of ALL_FIELDS) {
      const text = refusalToast(status, f);
      for (const kind of RAW_KINDS) assert.ok(!text.includes(kind), `${status}/${f} leaks ${kind}: ${text}`);
      assert.ok(!text.includes('someFutureField'), `${status}/${f} leaks the raw unknown field`);
    }
  }
  for (const f of ALL_FIELDS) for (const kind of RAW_KINDS) assert.ok(!fieldLabel(f).includes(kind), f);
});

// ---- host wiring (source text) ----

const store = codeLines(read('src', 'store.ts'));
const controller = codeLines(read('src', 'controller.ts'));
const board = codeLines(read('media', 'board.js'));

test('the unsupported outcome is logged at info with task id, field and value, on both store paths', () => {
  const lines = store.filter((l) => l.includes("this.debugLog('info', 'unsupported',"));
  assert.equal(lines.length, 2, 'index path + detail path');
  for (const l of lines) {
    assert.match(l, /if \(result\.status === 'unsupported'\)/);
    assert.match(l, /`\$\{patch\.taskId\} \$\{patch\.field\} -> \$\{patch\.value\}`/);
  }
});

test('the toast text comes from refusalToast, never from the raw patch kind', () => {
  const src = read('src', 'controller.ts');
  const onPatch = src.slice(src.indexOf('private async onPatch('), src.indexOf('private async onGate('));
  assert.match(onPatch, /const text = refusalToast\(outcome\.status, patch\.field\);/);
  assert.doesNotMatch(onPatch, /your edit to \$\{/, 'the old raw-field template is gone');
});

// ---- the round trip (source text) ----

test('sendPatch puts a request id on every patch, and is the only poster of patch messages', () => {
  const posts = board.filter((l) => l.includes("type: 'patch'"));
  assert.equal(posts.length, 1, 'exactly one line posts a patch message');
  assert.match(posts[0], /post\(\{ type: 'patch', reqId, patch \}\);/);
  const src = read('media', 'board.js');
  const send = src.slice(src.indexOf('function sendPatch('), src.indexOf('function commitPatch('));
  assert.ok(send.includes(posts[0].trim()), 'and it lives in sendPatch');
  assert.match(send, /const reqId = patchTag \+ ':' \+ patchSeq\+\+;/, 'a fresh id per patch');
  assert.match(send, /pendingPatches\[reqId\] = patch;/, 'remembered until the host answers');
});

test('the host echoes the request id with the status on every non-applied outcome', () => {
  assert.ok(controller.some((l) => l.includes('return this.onPatch(msg.patch as FieldPatch, msg.reqId);')), 'the id reaches onPatch');
  const src = read('src', 'controller.ts');
  const onPatch = src.slice(src.indexOf('private async onPatch('), src.indexOf('private async onGate('));
  const reply = "BoardPanel.current?.post({ type: 'patchResult', reqId, status: outcome.status, taskId: patch.taskId });";
  assert.ok(onPatch.includes(reply), 'patchResult carries reqId + status');
  // Unconditional (every outcome, so the webview's pending map empties), and before the refresh.
  const replyLine = onPatch.split('\n').find((l) => l.includes(reply));
  assert.match(replyLine, /^    BoardPanel/, 'not inside any branch');
  assert.ok(onPatch.indexOf(reply) < onPatch.indexOf('return this.refresh();'), 'posted before the refresh that carries disk');
  // The webview reads it back by the same id and queues a refusal for rescue.
  assert.ok(board.some((l) => l.includes("msg.type === 'patchResult'")));
  assert.ok(board.some((l) => l.includes('const patch = pendingPatches[msg.reqId];')));
  assert.ok(board.some((l) => l.includes("if (patch && (msg.status === 'conflict' || msg.status === 'unsupported')) {")));
});

test('sameFieldConflict is still tagged on both sides', () => {
  assert.ok(controller.some((l) => l.includes("outcome.status === 'conflict' ? 'sameFieldConflict' : undefined")), 'host tags a conflict toast');
  assert.ok(board.some((l) => l.includes("if (msg.kind === 'sameFieldConflict') forceNextBoard = true;")), 'webview still force-flushes on it');
});

// ---- part 9 (t-24da, feedback 6): no success toast without `applied` ----

const { actionRefusalToast } = require('../out-test/merge.js');
const ACTIONS = ['createDraft', 'promote', 'accept', 'demote', 'delete', 'reorder', 'attach', 'detach', 'links'];
const DASHES = /[\u2013\u2014]/;
const REASON = 'TODO.md is empty or could not be read.';

test('actionRefusalToast: nothing for applied and noop, a text for every other status of every action', () => {
  for (const a of ACTIONS) {
    assert.equal(actionRefusalToast(a, 'applied'), undefined, a);
    assert.equal(actionRefusalToast(a, 'noop', REASON), undefined, a);
    for (const status of ['conflict', 'notfound', 'error', 'unsupported', 'someFutureStatus']) {
      for (const reason of [undefined, REASON]) {
        const text = actionRefusalToast(a, status, reason, 'Backlog');
        assert.equal(typeof text, 'string', `${a}/${status}/${reason}`);
        assert.ok(text.length > 0);
        assert.ok(!DASHES.test(text), `${a}/${status}: ${text}`);
      }
    }
  }
});

test('actionRefusalToast: a conflict with a reason carries it and says nothing was written; the draft keeps its text', () => {
  for (const a of ACTIONS) {
    const text = actionRefusalToast(a, 'conflict', REASON);
    assert.ok(text.includes(REASON), a);
    assert.match(text, /Nothing was written to TODO\.md\./, a);
  }
  assert.equal(actionRefusalToast('createDraft', 'conflict', REASON),
    'Draft not saved. TODO.md is empty or could not be read. Nothing was written to TODO.md. Your text is still in the composer.');
  for (const a of ACTIONS.filter((x) => x !== 'createDraft')) assert.ok(!actionRefusalToast(a, 'conflict', REASON).includes('composer'), a);
  assert.match(actionRefusalToast('links', 'conflict', REASON), /^The files are staged but not linked in the draft\. /);
});

test('actionRefusalToast: a conflict without a reason: demote and reorder name the tab, the rest the changed file', () => {
  assert.equal(actionRefusalToast('demote', 'conflict'), 'Task is no longer in Backlog. The board was refreshed.');
  assert.equal(actionRefusalToast('reorder', 'conflict', undefined, 'New'), 'Task is no longer in New. The board was refreshed.');
  assert.equal(actionRefusalToast('reorder', 'conflict', undefined, 'Backlog'), 'Task is no longer in Backlog. The board was refreshed.');
  for (const a of ['createDraft', 'promote', 'accept', 'delete', 'attach', 'detach', 'links']) {
    assert.match(actionRefusalToast(a, 'conflict'), /The file changed on disk\./, a);
  }
  assert.match(actionRefusalToast('createDraft', 'conflict'), /Your text is still in the composer\.$/);
});

test('actionRefusalToast: notfound says the task is gone; error gives the message; accept says "not found" only for notfound', () => {
  for (const a of ACTIONS) assert.match(actionRefusalToast(a, 'notfound'), /^That task no longer exists on disk\. The board was refreshed\./, a);
  assert.equal(actionRefusalToast('attach', 'error', 'Attachment is too large (max 10MB).'), 'Attachment is too large (max 10MB).');
  assert.equal(actionRefusalToast('attach', 'error'), 'Could not attach that file.');
  assert.equal(actionRefusalToast('detach', 'error'), 'Could not delete that attachment.');
  assert.equal(actionRefusalToast('createDraft', 'error', 'EACCES'), 'Draft not saved. EACCES Your text is still in the composer.');
  for (const a of ACTIONS) assert.ok(actionRefusalToast(a, 'error', 'boom').includes('boom'), a);
  for (const status of ['conflict', 'error', 'unsupported', 'someFutureStatus']) {
    for (const reason of [undefined, REASON]) {
      assert.doesNotMatch(actionRefusalToast('accept', status, reason), /not found|no longer exists/, `${status}/${reason}`);
    }
  }
  assert.match(actionRefusalToast('promote', 'someFutureStatus'), /^Could not promote the task\./, 'a status it does not know');
});

// ---- part 9, host wiring (source text) ----

const ctlSrc = read('src', 'controller.ts');
const method = (name) => {
  const a = Math.max(ctlSrc.indexOf(`  private async ${name}(`), ctlSrc.indexOf(`  private ${name}(`));
  assert.ok(a >= 0, name);
  const b = ctlSrc.indexOf('\n  }\n', a);
  return ctlSrc.slice(a, b + 4);
};

test('the controller never drops the outcome of an index-writing board action', () => {
  for (const call of ['createDraft', 'promote', 'acceptToDone', 'demote', 'deleteTask', 'reorder', 'resolvePendingLinks']) {
    const bare = new RegExp(`^\\s*await this\\.store\\.${call}\\(`);
    assert.ok(!controller.some((l) => bare.test(l)), `a bare await this.store.${call}(`);
  }
  assert.equal(ctlSrc.split('\n').filter((l) => l.includes('Draft saved')).length, 1, '"Draft saved" on exactly one line');
});

test('both draft messages go through one method that answers draftResult on every path, before the refresh', () => {
  assert.match(ctlSrc, /case 'createDraft':\n\s*case 'createDraftWithAttach':\n\s*return this\.onCreateDraft\(msg\);/);
  const draft = method('onCreateDraft');
  const post = "    BoardPanel.current?.post({ type: 'draftResult', status: outcome.status, message: outcome.message });";
  assert.ok(draft.split('\n').includes(post), 'posted at method level, inside no status branch');
  assert.ok(draft.indexOf(post) < draft.indexOf('return this.refresh();'));
  assert.ok(draft.indexOf("this.toast('info', 'Draft saved.") < draft.indexOf(post), 'the toast comes first');
  assert.equal(draft.split('return').length - 1, 1, 'no early return skips the answer');
  assert.match(draft, /\} catch \(e\) \{\n\s*outcome = \{ status: 'error', message:/, 'a throwing store call is answered as error');
  assert.match(draft, /if \(outcome\.status === 'applied'\) \{\n\s*if \(outcome\.id && Array\.isArray\(msg\.attachments\) && msg\.attachments\.length\) await this\.linkDraftAttachments\(/,
    'attachments are staged only for an applied draft');
  assert.match(draft, /\} else \{\n\s*this\.warnRefused\('createDraft', outcome\);/);
  assert.match(draft, /this\.store\.debugLog\('verbose', 'draft-result',/);
  const links = method('linkDraftAttachments');
  assert.match(links, /const links = await this\.store\.resolvePendingLinks\(draftId, staged, removedTokens\);\n\s*this\.warnRefused\('links', links, draftId\);/);
});

test('gates, reorder, attach and detach read their outcome; success toasts only on applied', () => {
  const gate = method('onGate');
  const promote = gate.slice(gate.indexOf("if (action === 'promote')"), gate.indexOf("} else if (action === 'accept')"));
  assert.ok(promote.indexOf("status === 'applied'") >= 0 && promote.indexOf("status === 'applied'") < promote.indexOf('Promoted to Backlog'));
  assert.match(promote, /else this\.warnRefused\('promote', r, taskId\);/);
  const accept = gate.slice(gate.indexOf("} else if (action === 'accept')"), gate.indexOf("} else if (action === 'demote')"));
  assert.match(accept, /\} else this\.warnRefused\('accept', r, taskId\);/);
  const demote = gate.slice(gate.indexOf("} else if (action === 'demote')"), gate.indexOf("} else if (action === 'delete')"));
  assert.match(demote, /if \(r\.status === 'applied'\) this\.toast\('success', 'Demoted to New', undefined, 'check'\);\n\s*else this\.warnRefused\('demote', r, taskId\);/);
  const del = gate.slice(gate.indexOf("} else if (action === 'delete')"), gate.indexOf("} else if (action === 'deleteDone')"));
  assert.match(del, /this\.warnRefused\('delete', r, taskId\);/, 'a refused delete warns');
  assert.match(method('onReorder'), /this\.warnRefused\('reorder', r, taskId, phase === 'new' \? 'New' : 'Backlog'\);/);
  const attach = ctlSrc.slice(ctlSrc.indexOf("case 'attach': {"), ctlSrc.indexOf("case 'detach': {"));
  assert.match(attach, /this\.warnRefused\('attach', result, taskId\);/);
  assert.match(attach, /message: result\.message/, 'the reply with a request id carries the store message');
  const detach = ctlSrc.slice(ctlSrc.indexOf("case 'detach': {"), ctlSrc.indexOf("case 'openBoard':"));
  assert.match(detach, /\} else if \(result\.status === 'error' \|\| result\.status === 'conflict'\) \{\n\s*this\.warnRefused\('detach', result, taskId\);/);
  assert.match(detach, /message: result\.message/);
  const warn = method('warnRefused');
  assert.match(warn, /const text = actionRefusalToast\(action, outcome\.status, outcome\.message, tab\);\n\s*if \(text\) this\.toast\('warning', text, taskId\);/);
});

test('a refused auto-promote logs the store reason and keeps the arm', () => {
  const fire = method('fireAutoPromote');
  assert.match(fire, /\} else if \(r\.message\) \{\n\s*const arm = this\.autoPromoteArms\.get\(taskId\);\n\s*if \(arm\) this\.autoPromoteArms\.set\(taskId, \{ \.\.\.arm, fingerprint: null \}\);\n\s*this\.store\.debugLog\('info', 'auto-promote-refused', `\$\{taskId\}: the index write was refused, \$\{r\.message\}/);
  assert.ok(fire.includes('the re-read entry is no longer ready; arm kept'), 'without a reason the line reads as before');
});
