'use strict';
// t-9ddd: an answered Feedback task is folded by its groomer and returns to Backlog; park order,
// continued claim, the worker's effort ban and re-groom request, the 96-character title clause.
// Only wording can be pinned; a live loop obeying it is VERIFICATION.md item 83 (not run headless).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const tpl = fs.readFileSync(path.resolve(__dirname, '..', 'media', 'template-loop.md'), 'utf8');
const flat = (s) => s.replace(/\s+/g, ' ');
const rule = (n) => flat(tpl.slice(tpl.indexOf('\n' + n + '. '), tpl.indexOf('\n' + (n + 1) + '. ', tpl.indexOf('\n' + n + '. ') + 1)));
const fence = tpl.slice(tpl.indexOf('If your bootstrap prompt says'), tpl.indexOf('\n```', tpl.indexOf('If your bootstrap prompt says')));

test('Rule 10 and step (4): fold by the groomer, then Backlog LAST; hold, fresh groomer, new decision', () => {
  const r10 = rule(10);
  assert.match(r10, /Feedback task is folded only when EVERY index `question:` has a filled `answer:`/);
  assert.match(r10, /while another task may be In Progress/);
  assert.match(r10, /never `phase: inprogress`/);
  assert.match(r10, /no code, no git, nothing under `\.loopboard\/`/);
  assert.match(r10, /sets `phase: backlog` LAST/);
  assert.match(r10, /`groomer: none` is not folded/);
  assert.match(r10, /fresh GROOM subagent, never a SendMessage resume/);
  assert.match(r10, /new human decision writes it as a `question:` with a blank `answer:` and stays in Feedback/);
  assert.match(r10, /every answered decision stated in the story/);
  const step4 = fence.slice(fence.indexOf('(4) '), fence.indexOf('(5) '));
  assert.match(step4, /counted against the grooming cap in index order together with New tasks and DRAFTs/);
  assert.match(step4, /whose `groomer:` is not `none`/);
  assert.match(step4, /else a FRESH one/);
});

test('no sentence sends an answered Feedback task to In Progress', () => {
  assert.doesNotMatch(tpl, /returns to In Progress/);
  assert.doesNotMatch(tpl, /resumes a Review\/Feedback task/);
  assert.match(tpl, /once all are answered its groomer folds them into the story and it returns to Backlog/);
});

test('Rule 16 recovery names the Feedback fold; the GROOM brief carries the title limit', () => {
  const r16 = rule(16);
  assert.match(r16, /a New task, DRAFT or answered Feedback task \(fold\) whose `groom\.md`/);
  assert.match(r16, /96-character title limit/);
  assert.match(rule(14), /one-line title of at most 96 characters \(counted, e\.g\. `wc -m`; also on a re-groom or fold\)/);
});

test('park order: commit and push first, link: names the branch, no delivered.md, phase feedback LAST', () => {
  const r12 = rule(12);
  assert.match(r12, /BEFORE `phase: review` or `phase: feedback`/);
  assert.match(r12, /never before a successful push/);
  assert.match(r12, /records its branch in Meta `link:` and has no `delivered\.md`/);
  assert.match(fence, /park only after any edited work was committed and pushed to its `task\/\*\*` branch/);
  assert.match(fence, /`phase: feedback` as the LAST action, never before a successful push \(Rule 12\)/);
});

test('continued claim: the recorded branch, never a second one, started unchanged; first claim off main', () => {
  const r15 = rule(15);
  assert.match(r15, /`link:` or `## Worklog` names a `task\/\*\*` branch continues on it, never a second one, `started:` unchanged/);
  assert.match(r15, /SendMessage the recorded `worker:`, else a fresh implementer on that branch/);
  assert.match(rule(7), /first claim: off latest `main`/);
  assert.match(rule(9), /branch off it for a first claim/);
  assert.match(fence, /on a first claim fetches latest main and branches `task\/\*\*` off it, else continues on the recorded branch/);
  assert.match(rule(13), /once all are answered it waits for the fold and the `feedback:` travels to Backlog/);
});

test('the WORK brief bans worker effort, model and reviewer requests and routes to a re-groom request', () => {
  assert.match(fence, /never asks for, recommends or offers another worker effort, worker model or reviewer and never weighs the complexity record against `effort:`/);
  assert.match(fence, /finds the story not groomed enough to build stops and returns a re-groom request naming the concrete gaps/);
  assert.match(fence, /a story it can build stays its job/);
  assert.match(fence, /one that parks writes no delivered\.md/);
});

test('the re-groom request is ONE question, blank answer, two suggestions, never filled by the loop', () => {
  const r6 = rule(6);
  assert.match(r6, /ONE single-line `question:` naming them, a blank `answer:` and two `suggestion:` lines \(re-groom first, keep the story as groomed second\)/);
  assert.match(r6, /never fills that answer and starts no groomer before the human answered/);
  assert.match(r6, /the answered question takes the Rule 10 fold like any other/);
  assert.match(r6, /writes no `question:` or `suggestion:` naming a worker or reviewer effort or model/);
});

test('the Draft grammar sentence allows a titled draft and says the GROOM brief carries both', () => {
  assert.match(flat(tpl), /`DRAFT: <title>` with the raw text in the task file's `## Description` \(the GROOM brief carries both\)/);
});
