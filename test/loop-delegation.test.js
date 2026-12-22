'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const flat = (s) => s.replace(/\s+/g, ' ');

function subagentsRule() {
  const tpl = read('media/template-loop.md');
  const start = tpl.indexOf('**Subagents**');
  assert.ok(start !== -1, 'the Subagents rule is in the template');
  const end = tpl.indexOf('\nLegend:', start);
  assert.ok(end > start, 'the Subagents rule sits inside the rules section, before the Legend');
  const rules = tpl.slice(tpl.indexOf('<!-- loopboard:sync:rules:begin -->'), tpl.indexOf('<!-- loopboard:sync:rules:end -->'));
  assert.ok(rules.includes('**Subagents**'), 'inside the sync-marked rules section, so Sync ships it');
  return flat(tpl.slice(start, end));
}

test('no LoopBoard agent definition ships with the repo', () => {
  const dir = path.join(root, '.claude', 'agents');
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.md')) : [];
  assert.deepEqual(files.filter((f) => /^loop-/.test(f)), []);
});

test('template: every spawn passes model and effort, as general-purpose, on Claude Code 2.1.292+', () => {
  const r = subagentsRule();
  assert.match(r, /EVERY Agent-tool spawn MUST pass `model` and `effort`, NEVER picked or estimated by you/);
  assert.match(r, /You never edit code: EVERY groom, implementation and review is a `general-purpose` subagent/);
  assert.match(r, /`model` = the task's `groomer:`\/`model:`\/`reviewer:`, effort = its `groomer-effort:`\/`effort:`\/`reviewer-effort:`; an absent field = the default your bootstrap prompt names/);
  assert.match(r, /`\.loopboard\/MODELS\.md` \(read every pass\) lists per model the lowest and highest effort: clamp that effort into the range/, 'the per-model floor and ceiling (FB7)');
  assert.match(r, /2\.1\.292\+/);
  assert.match(r, /Your own `--effort` governs only you/, 'the orchestrator effort governs only the loop itself');
});

test('template: subagent titles carry the full <mode> <model>-<effort>-<task id>: prefix before the story title (t-0e99 FB1/FB5/FB6)', () => {
  const r = subagentsRule();
  assert.match(r, /Title \(Agent `description`; ignore its 3-5 word hint, the full prefix MUST come before the title\): `<groom\|work\|review> <model>-<effort>-<task id>: <task title>`/);
  assert.match(r, /`work opus-high-t-4589: Swing sheet export`/);
  assert.match(r, /title `<mode> haiku-low-<id>: <headline>`/);
});

test('template: Haiku is a full task model (t-0e99); the helper still never commits', () => {
  const r = subagentsRule();
  assert.doesNotMatch(r, /Haiku NEVER grooms, implements or reviews/);
  assert.doesNotMatch(r, /task models are never `haiku`/);
  assert.match(r, /Helper never commits, pushes or branches/);
});

test('template: no auto table, no derived effort, no re-spawn one level up (owner decision 2026-10-14)', () => {
  const r = subagentsRule();
  for (const gone of [/`auto`/, /auto table/i, /Derived effort/, /one step higher on Haiku/, /re-spawned one level up/, /bigger than briefed/, /rubric/i, /never effort `max`/]) {
    assert.doesNotMatch(r, gone);
  }
});

test('template: complexity is a record (four signals, levels, the report line and the two Meta keys), never routing', () => {
  const r = subagentsRule();
  assert.match(r, /Complexity is a RECORD, never routing/);
  assert.match(r, /a GROOM subagent ends its report with `complexity: <level> \(<signals>\)` judged from the groomed story, an implementer judged from what the work took/);
  assert.match(r, /`-` = no signal: `high \(D\)`, `medium \(-\)`/);
  assert.match(r, /you write it to Meta as `complexity-groomer:` with the groomed story \(a re-groom overwrites it\) or `complexity-worker:` with `## Delivered`/);
  assert.match(r, /\*\*S\*\* spans 3\+ separately running or shipped parts \(tests and docs never count\)/);
  assert.match(r, /\*\*N\*\* a Goal states a threshold, timing, size, budget or count to measure or pin down/);
  assert.match(r, /\*\*D\*\* the story amends or reverses a recorded decision/);
  assert.match(r, /\*\*U\*\* the approach is open, a root cause is unknown, or a Goal says investigate first/);
  assert.match(r, /`low` = no signal AND every Goal names the exact file and exact text or value AND no new logic branch; `high` = at least one of S\/N\/D; `xhigh` = two of S\/N\/D AND U; else `medium`/);
  assert.match(r, /A signal the story leaves unclear counts as absent/);
  assert.match(r, /Brief names mode \(GROOM\/WORK\/REVIEW\), task id and `effort: <level>`/);
  assert.match(r, /a resume \(SendMessage\) keeps its spawn effort/);
  assert.match(r, /Never `subagent_type: fork`/);
});

test('template: the Haiku helper test — kind, determined, checkable, worth it; doubt keeps the task model', () => {
  const r = subagentsRule();
  assert.match(r, /`model: haiku`, `effort: low`/);
  assert.match(r, /ONLY if ALL hold: kind: search or inventory across many files/);
  assert.match(r, /determined: the brief fixes the result/);
  assert.match(r, /checkable: the caller verifies the output before use/);
  assert.match(r, /worth it: more than one or two of the caller's own tool calls/);
  assert.match(r, /A condition in doubt counts as failed: the step stays on the task model/);
});

test('template: the GROOM/WORK limits of the old agent bodies appear once, and effort no longer rides the spawn for subagents', () => {
  const tpl = read('media/template-loop.md');
  const all = flat(tpl);
  const count = (re) => (all.match(re) || []).length;
  assert.doesNotMatch(all, /its own index entry/, 'the GROOM write-list left with Rule 16 (subagents are board-blind)');
  assert.match(all, /grounds claims in latest `main` with file:line/);
  assert.equal(count(/names overlapping tasks by full title/g), 1);
  assert.equal(count(/A GROOM subagent returns its report: title, `## Problem`, `## Description`, `## Goals`, and every human decision with its concrete options \(max 3, recommended first\) and the reason for the recommendation/g), 1, 'GROOM return report once');
  assert.equal(count(/commits only its own files by explicit path/g), 1, 'WORK staging once');
  assert.equal(count(/a per-goal account, deviations, anything unverified and its `complexity:` line/g), 1, 'WORK return report once');
  assert.equal(count(/Beyond that one file, neither the implementer nor the review subagent reads or writes any `\.loopboard\/` file \(Rule 16\)/g), 1, 'WORK neither reads nor writes .loopboard/');
  assert.doesNotMatch(all, /Interval \(`loopBoard\.loopInterval`\), effort,/, 'the old "effort rides the spawn command" note is gone');
  assert.match(all, /your own `--model`\/`--effort`, grooming cap, task models with effort ranges, defaults and model ids ride the spawn/);
});

for (const file of ['README.md', 'docs/showcase/README.md']) {
  test(`${file}: Claude Code 2.1.292 minimum, no loop-agent reference`, () => {
    const text = read(file);
    assert.ok(text.includes('2.1.292'), 'names the 2.1.292 minimum');
    assert.ok(!text.includes('CLI 2.1.0+'), 'the old 2.1.0 minimum is gone');
    const lower = text.toLowerCase();
    for (const needle of ['loop-medium', 'loop-high', 'loop-xhigh', 'loop-*', '.claude/agents', 'agent file', 'agent type', 'effort only comes from', 'effort-based delegation']) {
      assert.ok(!lower.includes(needle), `${file} still mentions "${needle}"`);
    }
  });
}

test('package.json: the orchestrator effort sets the loop only; subagents get theirs per spawn (t-0e99)', () => {
  const pkg = JSON.parse(read('package.json'));
  const props = {};
  for (const block of [].concat(pkg.contributes.configuration)) Object.assign(props, block.properties);
  assert.deepEqual(Object.keys(props).filter((k) => /\.effort$/.test(k)), ['loopBoard.orchestrator.effort'], 'no per-slot effort keys remain');
  assert.match(props['loopBoard.models.haiku.minEffort'].markdownDescription, /lowest effort any subagent on Haiku runs at/, 'the per-model floor (FB7)');
  const d = props['loopBoard.orchestrator.effort'].markdownDescription;
  assert.doesNotMatch(d, /same effort|every subagent/i, 'the orchestrator effort must not claim subagents share it');
  assert.match(d, /subagents get their effort per spawn/);
  assert.match(d, /over-split review work into many subagents/, 'the max-effort caveat is stated');
});

function rule16() {
  const tpl = read('media/template-loop.md');
  const start = tpl.indexOf('\n16. ');
  assert.ok(start !== -1, 'Rule 16 is in the template');
  const rules = tpl.slice(tpl.indexOf('<!-- loopboard:sync:rules:begin -->'), tpl.indexOf('<!-- loopboard:sync:rules:end -->'));
  assert.ok(rules.includes('\n16. '), 'inside the sync-marked rules section');
  return flat(tpl.slice(start, tpl.indexOf('\n**Subagents**', start)));
}

test('template Rule 16: subagents are board-blind, the loop is the ONLY writer', () => {
  const r = rule16();
  assert.match(r, /^ 16\. Subagents are board-blind; the loop is the board's ONLY writer\./);
  assert.match(r, /No subagent \(groomer, implementer, reviewer, helper\) reads or writes anything under `\.loopboard\/`/);
  assert.match(r, /concurrent groomers never race on `TODO\.md`/);
  assert.match(r, /the loop puts what one needs \(story, Goals, answers, `feedback:`, other index titles with phase\) in its brief/);
  assert.match(r, /The loop then does every board write itself: the task file \(with the `<today>` Worklog line\), then the index entry \(title, `phase: new` on a DRAFT, `question:` with a blank `answer:`, its `suggestion:` lines\), and deleting folded `question:`\/`answer:` pairs and folded `feedback:`/);
});

test('template Rule 16: the groom report lands in /tmp, and an unwritten one is recovered, not re-groomed', () => {
  const r = rule16();
  assert.match(r, /Before returning, it also writes that report to `\/tmp\/loopboard\/<workspace>\/<id>\/groom\.md`/);
  assert.match(r, /Every pass, before spawning any groomer: a New task, DRAFT or answered Feedback task \(fold\) whose `groom\.md` is newer than its `tasks\/<id>\.md` \(or that has no task file\)/);
  assert.match(r, /apply it as above, note "recovered" in its Worklog, and do not re-groom it/);
});

test('template Rule 16: each suggestion reads as a complete answer, no option letter', () => {
  assert.match(rule16(), /Each `suggestion:` reads as the complete answer on its own: what the human gets, with its number and consequence, and no option letter/);
});

test('template: Rule 14 and the Automation fence route grooming writes through the loop (Rule 16)', () => {
  const tpl = read('media/template-loop.md');
  const rule14 = flat(tpl.slice(tpl.indexOf('\n14. '), tpl.indexOf('\n15. ')));
  assert.doesNotMatch(rule14, /Subagent expands the story into/, 'the subagent no longer writes the task file');
  assert.match(rule14, /returns it all \(Rule 16\); the loop writes it/);
  assert.match(rule14, /then the loop deletes it/);
  const tail = tpl.slice(tpl.indexOf('## Automation'));
  const fence = tail.slice(tail.indexOf('```') + 3, tail.indexOf('```', tail.indexOf('```') + 3));
  assert.match(fence, /board-blind: you write its returned report to the board yourself, and first apply any recovered groom\.md, Rule 16/);
  assert.match(fence, /review the PR against the ## Goals you put in its brief/);
});


function rule14() {
  const tpl = read('media/template-loop.md');
  return flat(tpl.slice(tpl.indexOf('\n14. '), tpl.indexOf('\n15. ')));
}

test('template: the task-file format and Rule 4 place the Approach after Goals, groomer-owned, never edited by a worker (t-24da)', () => {
  const tpl = read('media/template-loop.md');
  const block = tpl.slice(tpl.indexOf('loopboard:sync:task-file-format:begin'), tpl.indexOf('loopboard:sync:task-file-format:end'));
  assert.ok(block.indexOf('## Goals') < block.indexOf('## Approach') && block.indexOf('## Approach') < block.indexOf('## Worklog'), 'Goals, Approach, Worklog');
  assert.match(block, /## Approach\n<optional, groomer-owned, a worker NEVER edits it; how to build it: Goals bind, Approach advises>\n/);
  assert.match(tpl, /tasks\/<id>\.md {2}# per-task detail: meta, problem, description, goals, approach, worklog, delivered/);
  const rule4 = flat(tpl.slice(tpl.indexOf('\n4. '), tpl.indexOf('\n5. ')));
  assert.match(rule4, /\(\+ `## Description`\/`## Approach` for step-7 path fixes, the only exception\), NEVER `## Problem`\/`## Goals`\/`## Approach`; no implementer subagent ever edits the Approach\./);
});

test('template Rule 14: the GROOM report carries an Approach with five parts, path and symbol, no full diff, or none (t-24da)', () => {
  const r = rule14();
  assert.match(r, /It also drafts `## Approach`, the implementer's guide: Touch points \(files, functions, data by path and symbol, in the Approach NEVER line numbers\), Pattern to copy, Steps \(only when order matters\), Rejected \(alternatives and why\), Watch out \(traps: persisted formats, project rules and decisions, tests, tool quirks\)/);
  assert.match(r, /snippets allowed, NEVER a full ready-made diff; `none` when no guide is needed \(the loop then writes no section\)/);
  assert.match(r, /Goals bind, Approach advises: the implementer follows it by default, deviates only where the code disagrees and reports each deviation with its reason; review judges pass or fail by Goals only\./);
  assert.match(r, /re-groom may revise all four groomer-owned sections, the Approach included/);
  assert.match(r, /grounds claims in latest `main` with file:line/, 'the pinned file:line clause stays beside it');
});

test('template Rule 16: the GROOM report and the GROOM/WORK/REVIEW briefs carry the Approach (t-24da)', () => {
  const r = rule16();
  assert.match(r, /The report also carries `## Approach`, or `none` when no guide is needed\./);
  assert.match(r, /A GROOM brief also carries the Approach rules and the 96-character title limit \(Rule 14\) and the effort request \(Subagents\), a fold also the task's branch; a WORK brief the Approach; a REVIEW brief the Goals, the Approach and the deviations the implementer reported\./);
  assert.ok(r.indexOf('in its brief. A GROOM brief also') > 0, 'right after the pinned brief sentence');
  assert.ok(r.indexOf('reason for the recommendation. The report also carries') > 0, 'right after the pinned report sentence');
});

test('template: the groomer may ask for a higher groomer effort; the human answers, the loop writes it (t-24da)', () => {
  const r = subagentsRule();
  const start = r.indexOf('- Effort request');
  assert.ok(start > r.indexOf('Complexity is a RECORD, never routing'), 'a bullet after the Complexity bullet');
  const b = r.slice(start, r.indexOf('- Haiku helper'));
  assert.match(b, /^- Effort request \(New\/DRAFT grooming and the Feedback fold of Automation \(4\), never step \(5\)\)/);
  assert.match(b, /a GROOM subagent that finds the effort named in its brief too low for the story still returns the full story plus ONE extra human decision naming the effort it ran at, the higher level it asks for \(at most `xhigh`\) and the concrete thing it could not establish at this effort/);
  assert.match(b, /You write it as a single-line `question:` with two `suggestion:` lines: re-groom at the asked level \(its reason, cost one more groomer run\) first, keep the story as groomed second/);
  assert.match(b, /Write NO question when the asked level is not above the effort the groomer ran at or is above the groomer model's `<max>`; name the dropped request in your pass report/);
  assert.match(b, /An answer accepting a level: set `groomer-effort:` to it on the index entry \(the human's level, not yours\), re-groom or fold with a FRESH GROOM subagent at it \(never a SendMessage resume\) and delete the pair/);
  assert.match(b, /A declining answer: delete the pair, no groomer run unless another answered question on the task needs folding; in a fold the task moves to Backlog once no pair is left/);
  assert.match(b, /Nothing raises, lowers or questions a task's `effort:` or `reviewer-effort:`, and no WORK or REVIEW brief carries the request/);
  assert.match(r, /EVERY Agent-tool spawn MUST pass `model` and `effort`, NEVER picked or estimated by you/);
  assert.match(r, /`\.loopboard\/MODELS\.md` \(read every pass\) lists per model the lowest and highest effort: clamp that effort into the range/);
  assert.match(b, /`<max>` = the highest effort `\.loopboard\/MODELS\.md` lists for that model/);
  assert.match(r, /Complexity is a RECORD, never routing/);
  assert.match(r, /a resume \(SendMessage\) keeps its spawn effort/);
});

test('template: the Storage block lists backup/ as read-only copies for the loop (t-24da)', () => {
  const tpl = read('media/template-loop.md');
  const storage = tpl.slice(tpl.indexOf('## Storage'), tpl.indexOf('## Workflow'));
  assert.match(storage, /\n {2}backup\/ +# the extension's copies of TODO\.md; the loop reads them, never writes or deletes\n/);
});

test('template Rule 16: board files are changed by exact Edit replacements, never truncated before read (t-24da)', () => {
  const r = rule16();
  assert.match(r, /The loop changes a board file with the Edit tool, one exact replacement per change, NEVER by a command that opens the file for writing in the expression that reads it and NEVER by a shell redirect onto the file/);
  assert.match(r, /an unavoidable whole-file write reads the full text into a variable, writes a temp file beside the original, checks it and only then renames it over the original/);
});

test('template Rule 16: a board-file write keeps the entry count or is not kept (t-24da)', () => {
  const r = rule16();
  assert.match(r, /After a board-file write the number of entries equals the number before plus or minus exactly what the step adds or removes; otherwise the write is not kept \(no rename, or the file put back from the newest copy\) and the report names it/);
});

test('template Rule 16: rebuild only from a full copy, never from a transcript (t-24da)', () => {
  const r = rule16();
  assert.match(r, /NEVER rebuild a board file from a transcript, tool output or an earlier read \(it may be filtered or cut\); rebuild only from a full copy: the newest copy under `\.loopboard\/backup\/` that holds every entry, else git/);
});

test('template Rule 16: after a rebuild every line is checked against the copy, a cut line is repaired from a copy, no length check (t-24da)', () => {
  const r = rule16();
  assert.match(r, /After any rebuild compare every line with the full copy and name in the report every line that could not be checked\./);
  assert.match(r, /A line an earlier rebuild cut is repaired the same way, from a copy or git version from before the cut, NEVER by guess\./);
  const tpl = read('media/template-loop.md');
  for (const gone of ['typical cut width', '200, 220, 250', 'shares one long length']) assert.ok(!flat(tpl).includes(gone), gone);
});

test('template Rule 6: NEVER ask the human through the session; a subagent reports an open decision (t-24da)', () => {
  const tpl = read('media/template-loop.md');
  const rule6 = flat(tpl.slice(tpl.indexOf('\n6. '), tpl.indexOf('\n7. ')));
  assert.match(rule6, /NEVER ask the human through your session \(no AskUserQuestion or other interactive prompt, no question in a reply\)/);
  assert.match(rule6, /a subagent returns an open decision in its report instead of asking/);
});

function automationFence() {
  const tail = read('media/template-loop.md').split('## Automation')[1];
  return tail.split('```')[1];
}

test('template: MODELS.md is in Storage, read every pass, and nothing is spawned without it (t-f934)', () => {
  const tpl = read('media/template-loop.md');
  assert.match(tpl.slice(0, tpl.indexOf('## Workflow')), /^  MODELS\.md +# .*model id, effort range; you read it every pass, never write it$/m);
  const fence = automationFence();
  assert.match(fence, /Read \.loopboard\/MODELS\.md every pass too, never from memory: the effort range and model id of every spawn come from it/);
  assert.match(fence, /if it is missing or unreadable, spawn no subagent this pass, do only the steps that need none and report it/);
  assert.match(subagentsRule(), /File missing or unreadable: spawn NOTHING this pass and report it/);
});

test('template: every brief on an alias with a model id carries the expected id and the first-action check (t-f934)', () => {
  const r = subagentsRule();
  assert.match(r, /Every brief you write for a spawn on an alias the file lists with a model id \(not `CLI default`\) states `expected model id: <id>`/);
  assert.match(r, /as your FIRST action compare your own model id with it, ignoring a trailing `\[\.\.\.\]` suffix; on a difference do no work and return only `model mismatch: expected <id>, running <id>`/);
  assert.match(r, /The id reaches a subagent through the brief, never through the file \(Rule 16\)/);
});

test('template: a model mismatch parks the task with one question, is Rule 6\'s exception and is never folded (t-f934)', () => {
  const r = subagentsRule();
  const b = r.slice(r.indexOf('- A returned `model mismatch:` line'), r.indexOf('- Complexity is a RECORD'));
  assert.match(b, /take NOTHING forward, no retry, no other model/);
  assert.match(b, /WORK or REVIEW: park with `phase: feedback` \(Rule 12\) and ONE single-line `question:` naming the alias and both ids, blank `answer:`/);
  assert.match(b, /GROOM of a New task or DRAFT: the entry keeps its phase and gets the same `question:`, so it is not re-groomed until answered/);
  assert.match(b, /GROOM of a Feedback fold: the task stays in Feedback, keeps its answered pairs and gets the same `question:`/);
  assert.match(b, /Name the mismatch by task title in your pass report/);
  assert.match(b, /Once answered, delete that pair, NEVER fold it into the story and run no groomer for it alone; a Feedback task with no pair left goes to Backlog, also when its `groomer:` is `none`/);
  const tpl = read('media/template-loop.md');
  const rule6 = flat(tpl.slice(tpl.indexOf('\n6. '), tpl.indexOf('\n7. ')));
  assert.match(rule6, /naming a worker or reviewer effort or model\. ONE exception: the model mismatch question \(Subagents\) names an alias and two model ids; it reports a fault and proposes no routing/);
  assert.match(automationFence(), /an answered model mismatch question is deleted first, never folded, and with no pair left the task goes to `phase: backlog` without a groomer, both also when its `groomer:` is `none`/);
});
