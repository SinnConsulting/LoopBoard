'use strict';
// media/template-loop.md is re-read by every loop worker on every pass, in every workspace, and
// its marked sections are pushed into each live .loopboard/LOOP.md by syncMarkedSections
// (src/sync.ts). Its length is therefore a per-pass token cost multiplied across every running
// loop — the most expensive prose in the product, and a file that only ever grows unless
// something stops it.
//
// This budget is that stop. It is the ONLY enforcement that binds an editor who never reads
// .claude/rules/template-loop-compress.md: build.yml carries paths-ignore ['**/*.md'] so a
// doc-only push produces no CI at all, and a delegated implementer subagent cannot invoke the
// template-loop-compress skill unless one is explicitly handed to it. `make check` is mandatory
// before any commit, so this test is the backstop no agent can skip.
//
// The number: 228 lines = the 2026-08-28 compressed baseline (207 lines, from the
// template-loop-compress skill's gated pass under t-1cc8) plus ~10% headroom, so an ordinary
// feature edit can add a clause without a ceremony, while sustained growth cannot pass
// unnoticed. Lines, not bytes or tokens: dependency-free, stable across editors, and readable in
// a failure message.
//
// Raising it is a decision, not a formality. Compress first (the skill), and only raise the
// budget if the file legitimately needs to be longer after that pass.
//
// 228 -> 245 (t-716f, decisions/docs.md): the per-spawn model/effort delegation rule (the
// template's **Subagents** block) still overflowed by exactly 17 lines after a
// template-loop-compress pass over the whole file; owner-approved, raised by that overflow only.
// 245 -> 257 (t-716f review feedback, decisions/docs.md): Rule 16 (board-blind subagents, the loop
// as the board's only writer) still overflowed by exactly 12 lines after a second compress pass.
// 257 -> 262 (t-0b10, decisions/docs.md): the tag rule (task-file `- tags:` line + Rule 14 tag
// sentence) adds exactly 5 lines; owner-approved at merge with main.
// 262 -> 278 (t-24da, decisions/docs.md): the groomer-owned ## Approach (task-file block, Rule 4,
// Rule 14, Rule 16) and the groomer effort-request bullet in **Subagents** took the file from 262
// to 288 lines; a template-loop-compress pass in an Opus subagent (self-check passed, lossless)
// brought it to 278, still 16 over, so MAX_LINES rises by exactly that overflow (human-answered
// story: compress first, then raise by the lines still over).
// 278 -> 285 (t-24da parts 4 to 6, decisions/docs.md): the Storage `backup/` line, the Rule 6
// NEVER clause and the Rule 16 board-file sentences took the file from 278 to 293 lines; a second
// template-loop-compress pass in an Opus subagent (self-check passed, lossless) brought it to 285,
// still 7 over, so MAX_LINES rises by exactly that overflow (same human-answered rule).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const MAX_LINES = 285;

test('media/template-loop.md stays within its line budget', () => {
  const text = fs.readFileSync(path.join(process.cwd(), 'media', 'template-loop.md'), 'utf8');
  const lines = text.split('\n').length;
  assert.ok(
    lines <= MAX_LINES,
    'media/template-loop.md is ' + lines + ' lines, over its budget of ' + MAX_LINES + '. Every ' +
    'loop worker re-reads this file on every pass — strip an equivalent amount of no-longer-needed ' +
    'prose in this same change, or run the template-loop-compress skill, before raising the budget.',
  );
});
