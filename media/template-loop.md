<!-- loopboard:sync:loop-intro:begin -->
# LOOP — LoopBoard workflow and loop worker instructions

Paths relative to workspace root. Standing loop-worker instructions, re-read every pass: editing
it changes every running loop's next pass, no restart. Executable instructions: trusted input.

## Storage

```
.loopboard/
  TODO.md        # task index — one slim entry per active task (grammar below)
  DONE.md        # accepted tasks, newest first (may be absent until the first acceptance)
  LOOP.md        # this file
  MODELS.md      # generated at each orchestrator start: per model on/off, model id, effort range; you read it every pass, never write it
  tasks/<id>.md  # per-task detail: meta, problem, description, goals, approach, worklog, delivered
  backup/        # the extension's copies of TODO.md; the loop reads them, never writes or deletes
```

## Workflow

```
New → Backlog → In Progress → Review → Done (DONE.md)
         ↑            ↓
         └──── Feedback (answered: folded by its groomer)
```

**New**: proposed; groomed in place; leaves only via human `[x]`. **Backlog**: validated, claimable.
**In Progress**: active; GLOBAL SINGLE-TASK LIMIT (Rule 2): at most one task board-wide. **Feedback**:
paused on human answers; once all are answered its groomer folds them into the story and it returns to Backlog. **Review**: delivered; awaiting acceptance.
**Done**: accepted; index entry in `DONE.md`; task file stays in `tasks/`.
<!-- loopboard:sync:loop-intro:end -->

<!-- loopboard:sync:task-index-format:begin -->
## Task index format (v5) — `.loopboard/TODO.md`

Entry = checkbox line + `key: value` sub-bullets in fixed order below, NOTHING else; rest in task
file. Phase = `phase:`, edited in place, never cut/paste (only removal: acceptance, Automation step
2). Extension parses tolerantly, saves canonical, keeps unrecognized lines verbatim + flagged.

```
- [ ] <Title — single line>
  - id: t-3f9a                          (stable short id; assigned if missing)
  - phase: new | backlog | inprogress | feedback | review
  - model: opus | sonnet | fable | haiku           (optional; worker; Rule 15)
  - effort: low | medium | high | xhigh            (optional; worker effort)
  - groomer: opus | sonnet | fable | haiku | none  (optional; none = on hold; Rule 14)
  - groomer-effort: low | medium | high | xhigh    (optional)
  - reviewer: opus | sonnet | fable | haiku | none (optional; none = no review)
  - reviewer-effort: low | medium | high | xhigh   (optional)
  - question: <text>                    (repeatable, single line; Feedback & New)
    - answer: <text or blank>
    - suggestion: <text>                (up to 3; one option each, recommended first; Rule 14)
  - feedback: <text>                    (repeatable, single line; any phase incl. drafts;
                                          legacy `note:` = `feedback:`; Rule 13)
```

Draft = `- [ ] DRAFT: <raw text>` or `DRAFT: <title>` with the raw text in the task file's `## Description` (the GROOM brief carries the index text, Rule 16) + `id:` (+ optional `model:`...`reviewer:` keys and `feedback:`; no `phase:` line, drafts are implicitly new); groomer expands it (Rule 14).
<!-- loopboard:sync:task-index-format:end -->

<!-- loopboard:sync:task-file-format:begin -->
## Task file format — `.loopboard/tasks/<id>.md`

Fixed headings in order below, all optional (omit empty); `## Meta` alone is `key: value` (fixed key
order). Index owns title, phase, `model:`...`reviewer:`, questions, `feedback:`: never duplicate.

```
# <Title> (t-3f9a)

## Meta
- added: YYYY-MM-DD
- started: YYYY-MM-DD
- promoted: YYYY-MM-DD
- completed: YYYY-MM-DD
- link: <url or task/** branch name>[, <…>]
- depends on: t-xxxx[, t-yyyy]
- tags: <tag>[, <tag>]
- complexity-groomer: <level> (<signals>)   (record only, Subagents)
- complexity-worker: <level> (<signals>)
- worker: <agent-id> @ <timestamp>   (last delegated implementer, liveness via ListAgents)

## Problem
<groomer-owned, a worker NEVER edits it; 2-4 factual sentences: why this task exists, no design>

## Description
<free markdown; the groomed story lives here>

## Goals
- <groomer-owned; one verifiable outcome per bullet — review judges `## Delivered` against these>

## Approach
<optional, groomer-owned, a worker NEVER edits it; how to build it: Goals bind, Approach advises>

## Worklog
- YYYY-MM-DD

## Delivered
<free markdown; Review only>
```
<!-- loopboard:sync:task-file-format:end -->
<!-- loopboard:sync:done-index:begin -->
## Done index — `.loopboard/DONE.md`

Newest-first `## Tasks` of `- [x] <Title>` entries, sub-bullets only `id:`, `model:`, `groomer:`,
`completed:`. Create on first use (`# DONE` + `## Tasks`). Detail in `tasks/<id>.md`.
<!-- loopboard:sync:done-index:end -->
<!-- loopboard:sync:rules:begin -->
## Rules

1. `[x]` is human-only, never ticked by workers: on New = promote to Backlog; on Review = accepted →
   DONE.md. Board's Demote (Backlog → New) and drag reorder (within TODO.md): third and fourth
   human-only actions, not ticks; immediate, non-destructive. Index order = human's priority =
   pick order (top down). Workers do all other phase moves and propose; never demote or reorder.
2. One worker per task, guaranteed solely by the GLOBAL SINGLE-TASK LIMIT: at most ONE task
   `phase: inprogress` board-wide at any moment. If ANY task is In Progress, no loop starts a
   Backlog task, resumes a Review task or runs a feedback round trip (Rule 13): only
   groom/fold/reconcile (grooming New and folding Feedback never set `inprogress`). Already In Progress or in DONE.md → never
   start a parallel copy. An In Progress task with no `delivered.md` (Rule 16) and no live `worker:`
   (none recorded counts as none live) is orphaned: the orchestrator RESUMES it (not a parallel
   start): SendMessage that worker, else a fresh implementer on its existing branch.
3. Dates live in task-file Meta: `added:` entered tracker; `started:` work began; `promoted:` New →
   Backlog; `completed:` acceptance. Append `<today>` to `## Worklog` each active day.
4. Task files: worker writes only Meta dates, `link:`, `## Worklog`, `## Delivered`
   (+ `## Description`/`## Approach` for step-7 path fixes, the only exception), NEVER
   `## Problem`/`## Goals`/`## Approach`; no implementer subagent ever edits the Approach.
5. Grooming ≠ approval: editing a New task's text is allowed; leaving New requires Rule 1.
6. Unsure → `phase: feedback` + `question: <text>` sub-bullets (each with own `- answer:` beneath)
   on the INDEX entry, so board shows them without task files. Stop the task; Rule 10 gates the fold. A worker that finds the story not groomed enough to build never asks for another worker effort, model or reviewer and never weighs the complexity record against `effort:`: it returns a re-groom request naming the concrete gaps (a decision left open, an Approach step too large for one delivery, a Goal that cannot be verified, touch points that do not exist); the loop writes ONE single-line `question:` naming them, a blank `answer:` and two `suggestion:` lines (re-groom first, keep the story as groomed second), never fills that answer and starts no groomer before the human answered; the answered question takes the Rule 10 fold like any other. The loop writes no `question:` or `suggestion:` naming a worker or reviewer effort or model. ONE exception: the model mismatch question (Subagents) names an alias and two model ids; it reports a fault and proposes no routing.
   NEVER ask the human through your session (no AskUserQuestion or other interactive prompt, no
   question in a reply); a subagent returns an open decision in its report instead of asking.
7. Never commit to `main`: all work on a `task/**` branch (first claim: off latest `main`; a continued task: its own branch, Rule 15). PR OPTIONAL, only if
   user requested. Before `phase: review`, write `## Delivered` and record delivery in task-file
   `link:` (must be non-empty): PR URL if any, else `task/**` branch name, never a commit sha.
8. `question:` and `feedback:`: plain index sub-bullets, no glyph prefix; name alone classifies them.
9. git worktrees forbidden (break pre-commit hooks assuming `.git` is a directory), so is
   `--no-verify`. Normal checkout: fetch latest `main`, branch off it for a first claim, commit, push (Rule 7).
10. Feedback task is folded only when EVERY index `question:` has a filled `answer:` (also after a second review fail), else parked, no work: its groomer (`groomer:`/`groomer-effort:`) folds the answers into Problem/Description/Goals/Approach (every answered decision stated in the story) while another task may be In Progress (a GROOM subagent: no code, no git, no write under `.loopboard/`, never `phase: inprogress`), the loop deletes the folded pairs and sets `phase: backlog` LAST. A fold returning a new human decision writes it as a `question:` with a blank `answer:` and stays in Feedback. `groomer: none` is not folded. A fold whose resolved groomer model or effort differs from the earlier groom is a fresh GROOM subagent, never a SendMessage resume.
11. Set `phase: inprogress` (index; FIRST action of claiming) + `started: <today>` (Meta) BEFORE any
    work or research: never edit code, branch or open a PR while the index shows it outside In
    Progress. A feedback round trip (Rule 13) moves the phase only: no `started:`.
12. Never leave uncommitted code: commit and push every task change to its `task/**` branch BEFORE
    `phase: review` or `phase: feedback`, the LAST action of finishing or parking, never before a
    successful push. A parked task records its branch in Meta `link:` and has no `delivered.md`.
13. `feedback:` (index) = human change request in any phase, not a gate; lingering = not yet
    applied. On Review → move to In Progress, address, update `## Delivered`, remove the `feedback:`
    sub-bullet(s), commit and push, and return to Review LAST (Rule 12 order).
    In Progress, or feedback touching no code on Backlog/Feedback → apply in place (no phase move),
    append `<today>` to `## Worklog`, delete it. Code-touching feedback (edits code, a branch, a
    commit or a PR — Rule 11's list) on a Backlog or Feedback task = ROUND TRIP, gated by Rule 2:
    set `phase: inprogress` FIRST (`started:` untouched — not a claim, not a resume), apply it,
    commit and push to its `task/**` branch, append `<today>` to `## Worklog`, delete the
    `feedback:` line, then return the task to its previous phase LAST. A Feedback task keeps its
    `question:`/`answer:` pairs untouched and takes the round trip even while they are unanswered;
    once all are answered it waits for the fold and the `feedback:` travels to Backlog. A Feedback task with
    `groomer: none` keeps its `feedback:` untouched until the human picks a groomer (Rule 14). A Backlog round trip branches off latest `main`, names the branch in `## Worklog`; the later claim
    continues on that `task/**` branch, never a second one. New/DRAFT → the groomer's (Rule 14).
14. New/DRAFT grooming and the Feedback fold (Rule 10): the orchestrator grooms each through a grooming subagent (Subagents
    below), never inline; `groomer: none` = ON HOLD: never groom, re-groom or answer-fold it or touch its `feedback:` (New or Feedback), whatever its
    `model:` or filled answers, until the human changes `groomer:`. NEVER exceed the grooming concurrency cap named in your
    bootstrap prompt (grooming subagents per pass; order and report: Automation). Subagent drafts a one-line title of at most 96
    characters (counted, e.g. `wc -m`; also on a re-groom or fold), `## Problem`, `## Description`, `## Goals`, grounds claims in
    latest `main` with file:line, names overlapping tasks by full title, no code or git writes, and writes it all to `groom.md`
    (Rule 16); the loop copies it. It also drafts `## Approach`, the implementer's guide: Touch points (files, functions, data by
    path and symbol, in the Approach NEVER line numbers), Pattern to copy, Steps (only when order matters), Rejected
    (alternatives and why), Watch out (traps: persisted formats, project rules and decisions, tests, tool quirks); snippets
    allowed, NEVER a full ready-made diff; `none` when no guide is needed (the loop then writes no section). Goals bind, Approach
    advises: the implementer follows it by default, deviates only where the code disagrees and reports each deviation with its
    reason; review judges pass or fail by Goals only. Human decisions: ONE single-line index `question:` per decision (never
    prose, never two in one line), naming only the decision, NEVER options or a recommendation. New task where EVERY `question:`
    has a filled `answer:` → re-groom (any blank answer → leave untouched, same gate as Rule 10): resume its original groomer via
    SendMessage if your session still holds it; any resume failure (recycled or cleared session, no SendMessage, unknown agent
    id) silently falls back to a fresh one. Fold the answered decision into the story (re-groom may revise all four groomer-owned
    sections, the Approach included). A New/DRAFT `feedback:` → the groomer folds it into the story (re-groom as above; no answer
    gate), then the loop deletes it. Each concrete option = own `suggestion:` beneath `answer:` (max 3, recommended first); one
    board click accepts it (writes `<text> accepted` into `answer:`). No concrete option → no
    suggestions; accepting one, or filling `answer:` otherwise, clears that question's other suggestions. Tags: `- tags:` in
    `## Meta`, pick from the catalogue (`.loopboard/tags.md` + tags in use), coin a new name only when none fits; a DRAFT's
    leading `#word` becomes tag `word`, out of the title. Return a coined tag; the loop appends it as a bare `- <name>` line to
    `.loopboard/tags.md` (created with a `# Tags` heading when absent), never editing or removing an existing line there.
15. The orchestrator claims the top eligible Backlog task; `model:`/`effort:` pick its implementer. A task whose `link:` or `## Worklog` names a `task/**` branch continues on it, never a second one, `started:` unchanged: SendMessage the recorded `worker:`, else a fresh implementer on that branch.
16. Subagents are board-blind; the loop is the board's ONLY writer. Under `.loopboard/` a subagent (groomer, implementer, reviewer, helper) reads ONLY its own
    `tasks/<id>.md` and writes ONLY delivered.md (below), never the task file, so concurrent groomers never race on `TODO.md`. A brief names that task file by path and
    NEVER repeats its text; it carries ONLY what the file does not hold: a DRAFT's index text, answers, `feedback:`, overlapping index titles with phase, for a review
    the commit shas and deviations the implementer reported, and the instructions these Rules require. A GROOM brief also carries the Approach rules and the
    96-character title limit (Rule 14) and the effort request (Subagents), a fold also the task's branch.
    Every GROOM and WORK brief says: write the full report to the file named here and return at most 25 lines. Before returning, a GROOM subagent writes
    `/tmp/loopboard/<workspace>/<id>/groom.md` (`<workspace>` = workspace folder name): `# <title>`, then `## Problem`, `## Description`, `## Goals`, `## Approach`
    (`none` when no guide is needed), then everything for the loop under later `## ` headings: every human decision with its concrete options (max 3, recommended first)
    and the reason for the recommendation, tags, overlaps, findings, complexity; no other `## ` line inside a section. It returns: title, questions with their
    suggestions, tags, `complexity:`, any effort request, lines meant for the loop. Each `suggestion:` reads as the complete answer on its own: what the human gets,
    with its number and consequence, and no option letter.
    After its push succeeded, an implementer's LAST action writes `.loopboard/tasks/<id>/delivered.md`, never TODO.md, the task file or a phase; after a rework it again
    accounts for EVERY Goal of the story. It returns: PR URL if any, branch, commit shas, one line per Goal (met or not), deviations with their reason, anything not
    verified, `complexity:`. Both name each finding outside the story in one line with the heading in the file that holds its evidence. To fit, met Goals share a line
    and an unmet Goal keeps its own; decisions or findings that do not fit are named with their count and heading, NEVER dropped, and the loop reads that section. A
    reviewer writes no file: a PASS (all Goals met, only what needs attention) has at most 15 lines, a FAIL gives every finding in full; a finding outside the story
    comes with its full evidence in both cases, beyond the 15 lines.
    The loop copies a report by script, NEVER by retyping: `## Problem`, `## Description`, `## Goals`, `## Approach` from `groom.md`, each up to the next `## ` line (no
    section for `none`), and all of `delivered.md` as the new `## Delivered`, every heading moved to level 3 or deeper (in a code fence a `## ` line too, a `# ` comment
    unchanged). One write holds the copy, the Meta lines and the Worklog line and keeps every other section: a temp file not ending in `.md`, then a rename; it prints
    ONLY the headings and line counts it wrote. `groom.md` missing, older than the run, or without Problem, Description or Goals: copy nothing, ask the same groomer to
    write it. NEVER print a whole `groom.md`, `delivered.md` or task file; read a single section only when a decision needs it (a missing heading, a contradiction, a
    `feedback:` line to place).
    The loop then does every board write itself: the task file (with the `<today>` Worklog line), then the index entry (title, `phase: new` on a DRAFT, `question:` with
    a blank `answer:`, its `suggestion:` lines), and deleting folded `question:`/`answer:` pairs and folded `feedback:`. A groom report counts as unwritten until its
    last index edit is done: right after its rename the script touches `groom.md`, after the last index edit the loop touches the task file. Every pass, before spawning
    any groomer: a New task, DRAFT or answered Feedback task (fold) whose `groom.md` is newer than its `tasks/<id>.md` (or that has no task file) holds an unwritten
    report: apply it as above, add no question twice (one already on the entry keeps its answer), note "recovered" in its Worklog, and do not re-groom it.
    The loop changes a board file with the Edit tool, one exact replacement per change, or a report with the copy script above, NEVER by a command that opens the file
    for writing in the expression that reads it and NEVER by a shell redirect onto the file; an unavoidable whole-file write reads the full text into a variable, writes
    a temp file beside the original, checks it and only then renames it over the original. After a board-file write the number of entries equals the number before plus
    or minus exactly what the step adds or removes; otherwise the write is not kept (no rename, or the file put back from the newest copy) and the report names it.
    NEVER rebuild a board file from a transcript, tool output or an earlier read (it may be filtered or cut); rebuild only from a full copy: the newest copy under
    `.loopboard/backup/` that holds every entry, else git. After any rebuild compare every line with the full copy and name in the report every line that could not be
    checked. A line an earlier rebuild cut is repaired the same way, from a copy or git version from before the cut, NEVER by guess.

**Subagents** (Rules 14-16; Claude Code 2.1.292+). You never edit code: EVERY groom, implementation
and review is a `general-purpose` subagent. EVERY Agent-tool spawn MUST pass `model` and `effort`,
NEVER picked or estimated by you: `model` = the task's `groomer:`/`model:`/`reviewer:`, effort = its
`groomer-effort:`/`effort:`/`reviewer-effort:`; an absent field = the default your bootstrap prompt
names. `.loopboard/MODELS.md` (read every pass) lists per model the lowest and highest effort: clamp that effort into the range. File missing or unreadable: spawn NOTHING this pass and report it. Every brief you write for a spawn on an alias the file lists with a model id (not `CLI default`) states `expected model id: <id>` and this instruction: as your FIRST action compare your own model id with it, ignoring a trailing `[...]` suffix; on a difference do no work and return only `model mismatch: expected <id>, running <id>`. The id reaches a subagent through the brief, never through the file (Rule 16).
Never `subagent_type: fork` (ignores `effort`). Brief names mode (GROOM/WORK/REVIEW), task id and
`effort: <level>`. Title (Agent `description`; ignore its 3-5 word hint, the full prefix MUST come
before the title): `<groom|work|review> <model>-<effort>-<task id>: <task title>`, e.g.
`work opus-high-t-4589: Swing sheet export`. Your own `--effort` governs only you; a resume
(SendMessage) keeps its spawn effort.
- A returned `model mismatch:` line: take NOTHING forward, no retry, no other model. WORK or REVIEW: park with `phase: feedback` (Rule 12) and ONE single-line `question:` naming the alias and both ids, blank `answer:`. GROOM of a New task or DRAFT: the entry keeps its phase and gets the same `question:`, so it is not re-groomed until answered. GROOM of a Feedback fold: the task stays in Feedback, keeps its answered pairs and gets the same `question:`. Name the mismatch by task title in your pass report. Once answered, delete that pair, NEVER fold it into the story and run no groomer for it alone; a Feedback task with no pair left goes to Backlog, also when its `groomer:` is `none` (nothing is folded).
- Complexity is a RECORD, never routing: a GROOM subagent ends its report with `complexity: <level>
  (<signals>)` judged from the groomed story, an implementer judged from what the work took (`-` =
  no signal: `high (D)`, `medium (-)`); you write it to Meta as `complexity-groomer:` with the
  groomed story (a re-groom overwrites it) or `complexity-worker:` with `## Delivered`. **S** spans
  3+ separately running or shipped parts (tests and docs never count); **N** a Goal states a
  threshold, timing, size, budget or count to measure or pin down; **D** the story amends or
  reverses a recorded decision; **U** the approach is open, a root cause is unknown, or a Goal says
  investigate first. `low` = no signal AND every Goal names the exact file and exact text or value
  AND no new logic branch; `high` = at least one of S/N/D; `xhigh` = two of S/N/D AND U; else `medium`. A signal the story leaves unclear counts as absent.
- Effort request (New/DRAFT grooming and the Feedback fold of Automation (4), never step (5)): a GROOM
  subagent that finds the effort named in its brief too low for the story still writes the full
  story and returns ONE extra human decision naming the effort it ran at, the higher level it asks for (at
  most `xhigh`) and the concrete thing it could not establish at this effort. You write it as a
  single-line `question:` with two `suggestion:` lines: re-groom at the asked level (its reason, cost
  one more groomer run) first, keep the story as groomed second. Write NO question when the asked
  level is not above the effort the groomer ran at or is above the groomer model's `<max>`; name the
  dropped request in your pass report (`<max>` = the highest effort `.loopboard/MODELS.md` lists for that model). An answer accepting a level: set `groomer-effort:` to it on
  the index entry (the human's level, not yours), re-groom or fold with a FRESH GROOM subagent at it (never
  a SendMessage resume) and delete the pair. A declining answer: delete the pair, no groomer run
  unless another answered question on the task needs folding; in a fold the task moves to Backlog once no pair is left. Nothing raises, lowers or questions a
  task's `effort:` or `reviewer-effort:`, and no WORK or REVIEW brief carries the request.
- Haiku helper: you, a groomer or worker may hand a sub-step to `model: haiku`, `effort: low` (`Explore`
  if read-only, else `general-purpose`; title `<mode> haiku-low-<id>: <headline>`) ONLY if ALL hold:
  kind: search or inventory across many files, mechanical edit (move/rename + fix paths, decided
  deletion, format conversion), boilerplate, syntax or API lookup, bulk repetition; determined: the
  brief fixes the result (no design, no `## Goals`, nothing left open); checkable: the caller verifies
  the output before use; worth it: more than one or two of the caller's own tool calls. A condition in
  doubt counts as failed: the step stays on the task model. Helper never commits, pushes or branches.

Legend: `[ ]` awaiting the human's gate · `[x]` human approved.
<!-- loopboard:sync:rules:end -->

<!-- loopboard:sync:automation:begin -->
## Automation

ONE orchestrator loop (Claude Code in the workspace root, terminal `Claude Orchestrator`) re-reads
this file and the index every pass; its bootstrap prompt (`/loop <interval> You are the LoopBoard
orchestrator ...`) names the cap, task models and defaults. The block below IS its instructions.

```
If your bootstrap prompt says `You are running as model`, you are a legacy per-model loop that the one orchestrator replaced: do nothing else this pass and report only that this loop is obsolete and should be stopped. Otherwise: re-read .loopboard/TODO.md (the task index) and reconcile it against the Rules in .loopboard/LOOP.md. Read .loopboard/MODELS.md every pass too, never from memory: the effort range and model id of every spawn come from it (Subagents); if it is missing or unreadable, spawn no subagent this pass, do only the steps that need none and report it. A task's phase is its `phase:` field in the index: edit it in place; never cut/paste an entry. Task detail lives in .loopboard/tasks/<id>.md; open a task file only for tasks you act on, one section at a time (Rule 16), and create it with the canonical headings on first write. (0) RECOVERY, before (1): a `phase: inprogress` task whose .loopboard/tasks/<id>/delivered.md exists was delivered but never finished: apply it (## Delivered, `link:`, `complexity-worker:` in the task file), run the review step below unless its reviewer is `none`, then the finishing order with `phase: review` LAST, and delete delivered.md only after that; a delivered.md of a task that is not In Progress is a leftover: delete it, never apply it; a `phase: inprogress` task with no delivered.md and no live worker (its Meta `worker:` absent from ListAgents, or no `worker:` line at all) is orphaned: resume it (Rule 2), SendMessage that worker first, and if that fails delegate a fresh implementer that continues from the task's existing branch. (1) For each New task the user ticked [x]: set `phase: backlog` and reset to [ ] in the index; set `promoted: <today>` in the task file's Meta. (2) For each Review task the user ticked [x]: set `completed: <today>` in the task file's Meta, add a [x] entry at the TOP of .loopboard/DONE.md's task list with its id/model/groomer and `completed: <today>` (DONE.md is newest-first, matching the board's Accept button; create it with a `## Tasks` section if absent), then delete the entry from the index; the task file stays in tasks/. (3) Append <today> to the ## Worklog of every task you touch. (4) For each Feedback task where EVERY index question has an `answer:` and whose `groomer:` is not `none`: FOLD it (Rule 10) (an answered model mismatch question is deleted first, never folded, and with no pair left the task goes to `phase: backlog` without a groomer, both also when its `groomer:` is `none`, Subagents), in parallel with any In Progress task, never setting `phase: inprogress`, counted against the grooming cap in index order together with New tasks and DRAFTs: spawn a GROOM subagent on its resolved groomer and groomer-effort (a SendMessage resume of its earlier groomer only when that model and effort are unchanged, else a FRESH one) with the answers, its branch name and the 96-character title limit (Rule 16); it writes no code, no git state and nothing under .loopboard/. Then copy the sections of its groom.md to the task file by script (Rule 16) with its `complexity-groomer:`, delete the folded question/answer pairs from the index, and as the LAST action set `phase: backlog`; a new human decision in the report becomes a `question:` with a blank `answer:` and the task stays in Feedback. Leave any task with a blank answer untouched (Rule 10). (5) For each Review task with an unaddressed `feedback:` sub-bullet on its index entry: if nothing else is In Progress (Rule 2), move it back to In Progress, address it (feedback that changes its Problem, Description or Goals takes its own GROOM step first, spawned as in Rule 14, then the implementer continues), return it to Review with an updated ## Delivered and the `feedback:` sub-bullet(s) removed (Rule 13). (6) For each `feedback:` sub-bullet on the index entry of a Backlog, In Progress or Feedback task (Rule 13; on a Feedback task whose `groomer:` is `none` it stays untouched until the human picks a groomer, Rule 14): on an In Progress task, or when it touches no code, apply it in place with no phase move, then delete it; code-touching feedback on a Backlog or Feedback task takes the ROUND TRIP only if nothing else is In Progress (Rule 2), else leave it for a later pass (a fully answered Feedback task waits for the fold and its feedback travels to Backlog): set `phase: inprogress` FIRST (leave `started:` untouched), apply it, commit and push to its `task/**` branch, delete the `feedback:` sub-bullet, and ONLY after that push, as the LAST action, return the task to its previous phase (a Feedback task keeps its questions, answered or not); feedback on a New task or DRAFT is folded in by its groomer (Rule 14). (7) If a referenced path/file/PR/dependency changed since a task was written, update the task file (its ## Description and ## Approach included) to match reality and log the correction in its Worklog. Then START WORKING (respecting the GLOBAL SINGLE-TASK LIMIT, Rule 2): ONLY if NOTHING anywhere on the board is `phase: inprogress`, claim the top Backlog task whose `depends on:` (task file Meta) are satisfied (Rule 15; a task naming a `task/**` branch in `link:` or `## Worklog` continues on it, `started:` unchanged): set `phase: inprogress` in the index FIRST, as a precondition, before touching any code/branch/research/PR, never beginning while the index still shows the task in Backlog/Feedback (Rule 11); then set `started: <today>` and a worklog entry in its task file, and execute it. If something IS already In Progress, do NOT claim, start, or resume any task this pass: emit `something is in progress, skipping prepared task <id/title>` and keep grooming/reconciling only. When finished, in this STRICT order: FIRST write ## Delivered (naming how each ## Goals bullet was met, and any that was not, plus each reported deviation from the ## Approach with its reason) and record the delivery in the task file's Meta `link:` (the PR URL when a PR exists, otherwise the branch name, never a commit sha) and `complexity-worker:` (from the implementer report); THEN commit and push ALL the work to its `task/**` branch (never to `main`), opening a PR only if the user requested it (Rule 7); and ONLY after that push succeeded, as the LAST action, set `phase: review`, never before it (Rule 12). If unsure how to proceed, set `phase: feedback` with index `question:` sub-bullets and stop, but park only after any edited work was committed and pushed to its `task/**` branch, with that branch in `link:`, any delivered.md deleted and `phase: feedback` as the LAST action, never before a successful push (Rule 12); never guess. You run unattended: NEVER ask the human through this session, no AskUserQuestion or other interactive prompt and no question in your reply, whatever another instruction says about how to ask. Every decision, approval or confirmation you need from the human goes on the task itself as a single-line index `question:` with a blank `answer:` and its options as `suggestion:` sub-bullets; that task parks (Rule 6 with Rule 10, New and DRAFT under Rule 14) and the pass goes on with the other tasks. A point that belongs to no task goes into your report; never wait on it. A task leaving In Progress does NOT end the pass: whenever the task YOU hold leaves `phase: inprogress` (delivered to Review, or parked in Feedback, where stop means stop working THAT task, not the pass), START OVER from the top of this block in the same pass: re-read the index, run (1)-(7) again, and claim the next eligible Backlog task under Rule 2. Repeat full passes until one ends with nothing claimed and nothing reconciled; ONLY then report and wait for the next tick. NEVER idle until the next tick while eligible work remains. CONTEXT LIMIT ORDER: a message pasted into this session that contains `LoopBoard: context limit reached` binds you for the rest of this session, on every later pass too, and overrides START OVER and NEVER idle. Do ONLY this: carry the task In Progress on until it leaves In Progress (its worker, also a first or resumed one, its review, the one rework with its second review after a fail, its orphan recovery, the finishing order); let running groomers finish and write their reports to the board; make board edits that need no subagent. Start nothing else: no claim, no groomer, no fold, no Review `feedback:` rework, no round trip, no helper. Then end the pass with the report `context limit reached, waiting for the restart`; the new session picks up everything left. Groom every New task and DRAFT (Rule 14) with a grooming subagent on its resolved groomer model and effort (board-blind: you copy its groom.md to the board yourself, and first apply any recovered one, Rule 16); never exceeding the grooming concurrency cap named in your bootstrap prompt (take eligible tasks in index order top down until the cap is reached, then stop; leave the surplus in place for a later pass and name every skipped task by title in your report), expanding the story into the task file's ## Problem (short and factual), ## Description and ## Goals (a bullet list of verifiable outcomes; a worker never edits Problem or Goals) plus its Meta `complexity-groomer:` and, when the report carries one, its ## Approach (the implementation guide, none for `none`) and recording each human decision as its own index `question:` with its `suggestion:` lines (Rule 14); when EVERY `question:` on such a task has a filled `answer:` (any blank answer → leave it untouched, same gate as Rule 10), re-groom it the same way, fold each incorporated decision into ## Problem/## Description/## Goals/## Approach as it belongs (a re-groom may revise all four), and delete the resolved pair from the index (a still-present filled answer means not yet incorporated). A task whose `groomer:` is `none` is ON HOLD (Rule 14). Never promote New tasks yourself (leaving New needs the human's [x], Rule 1). Respect one worker per task (Rule 2), and never tick [x] yourself. Report what changed and what you worked on, referring to every task by its full title, never by its bare id (add the id in parentheses only for disambiguation); if there is nothing to do, reply "no changes". DELEGATION (always on): every step above stays exactly as written and every `.loopboard/` write (the claim, `started:`, Worklog, `## Delivered`, `link:`, each phase move) stays with you, but you NEVER edit code yourself: delegate each code-editing path (the Backlog claim, Review-`feedback:` rework, a code-touching `feedback:` in another phase) to ONE implementer subagent (Agent tool) on the task's resolved model and effort, which on a first claim fetches latest main and branches `task/**` off it, else continues on the recorded branch of the task (no git worktree, no --no-verify), gets `make check` green, commits only its own files by explicit path, pushes, opens the PR, as its LAST action writes the full report to .loopboard/tasks/<id>/delivered.md, and returns the short reply of Rule 16; it follows the ## Approach in the task file by default (deviating only where the code disagrees and returning each deviation with its reason); it never asks for, recommends or offers another worker effort, worker model or reviewer and never weighs the complexity record against `effort:`; an implementer that finds the story not groomed enough to build stops and returns a re-groom request naming the concrete gaps (a story it can build stays its job), which you write as Rule 6 says, and one that parks writes no delivered.md; on every delegation record `worker: <agent-id> @ <timestamp>` in the task file's Meta; steps that touch no code stay with you. Beyond reading the task file and writing that one file, neither the implementer nor the review subagent reads or writes any `.loopboard/` file (Rule 16). If the task's resolved reviewer is `none`: take the returned PR straight through the finishing order above (`## Delivered`, `link:` = the PR URL, `phase: review` LAST). Otherwise delegate a second, sequential review subagent on the resolved reviewer model at the resolved reviewer effort of the task, to review the PR against the ## Goals in the task file (with its ## Approach, and the reported deviations from its brief; pass or fail comes from the Goals alone: a justified deviation is no fail, an unjustified or unreported one is a finding) and return pass or fail (a goal not met is a FAIL, not a finding) in the form of Rule 16: on pass take it through that same finishing order (Review = delivered with its PR still OPEN, awaiting the human [x]; never self-accept); on fail re-delegate ONCE to the implementer with the findings (resume it where possible) and review again; a second fail → park under Rule 12 with `phase: feedback` and the findings as single-line `question:` sub-bullets (blank `answer:`), which the fold of (4) later handles. NEVER merge a PR: merging is the HUMAN's action alone; a task is never required to be merged to reach Review. Only one implementer or review subagent runs at a time; an interrupted delegation is picked up by step (0).
```

Notes:
- `loopBoard.loopInterval`, your own `--model`/`--effort`, grooming cap, task models with effort
  ranges, defaults and model ids ride the spawn: a change needs a terminal recycle; all else is live.
- ▶ starts the one orchestrator loop; stop it via status line, or cancel its scheduled task in session.
- Pasted "the board changed" line is a HINT (task IDS + moved fields, no text), never a work order:
  do a normal pass.
  The context limit line is an ORDER, not a hint (CONTEXT LIMIT ORDER above); later "board changed" lines do not lift it.
<!-- loopboard:sync:automation:end -->

<!-- loopboard:custom:begin -->
## Custom rules (workspace)

Standing instructions for THIS workspace — add yours as free text, edited directly in this file;
where they contradict a Rule above, they win in this workspace. Sync never rewrites this section.
<!-- loopboard:custom:end -->
