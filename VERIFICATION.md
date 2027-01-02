# Verification

All toolchain commands ran inside Docker (`node:22`) via `make`; nothing was installed on the
host. Latest run (v2.0.0 storage split):

```
make build     -> tsc -> out/ (clean, no errors)
make test      -> 47 tests, 47 pass, 0 fail
make package   -> loopboard-todo-2.0.0.vsix (32 files, ~125 KB; templates ship, REFACTORING.md excluded)
```

## Automated (executed here, in Docker)

The pure layer is unit-tested per module; `make test` compiles `tsconfig.test.json` → `out-test/`
and runs `node --test`.

### Index parser/writer — `test/parser.test.js` (grammar v5)
Over `test/fixtures/index-full.md` (six entries incl. a DRAFT, a Feedback entry with two
questions, an HTML-comment template) and `index-unknown.md`:
- **Text idempotence** and **index fixpoint** (parse→write→parse deep-equal).
- Canonical fixture round-trips **byte-for-byte**.
- **Removed v4 keys** (owner/added/description/reviewer/…) land in `unknownLines`, preserved
  verbatim; `completed:` is canonical in DONE.md only (an unknown line in the TODO index).
- HTML-comment task-like lines are **not** parsed as entries; DRAFT serializes minimally (no
  `phase:`); model+groomer round-trip on drafts; ids assigned on write; DONE.md round-trips.
- **`rev:` removed from the grammar (t-f1b0, was t-9d5c):** a stale `- rev: <n>` line on an entry
  or a DRAFT is recognized and **dropped** — never parsed onto the entry, never in `unknownLines`
  (so it draws no flagged chip), never re-emitted — for any value, integer or not; an index that
  arrives WITH `rev:` lines is still a **fixpoint** after the first canonical write.
- **Single-line values (t-c4d1, scenarios B1-B4, C1-C7, D8):** the writer emits every title,
  question, answer, suggestion and feedback item on one line (a hand-built `\n`/`\r\n`/`\r` value
  cannot split an entry); a comment block opens only at a line that STARTS with `<!--`, so an opener
  inside any value (TODO.md or DONE.md) keeps its entry and every later one.

### Task-file parser/writer — `test/taskfile.test.js` (§2.2)
- Parses every canonical section; **fixpoint** and byte-for-byte round-trip of a full fixture.
- Empty file → empty detail (serialize is just the H1); missing sections omitted on write; **H1
  rewritten from the index title**; Meta keys emit in canonical order; unknown headings/keys
  preserved + flagged (fixpoint holds); a legacy `## Feedback` section (feedback now lives in the
  index, not the task file) is preserved verbatim as unrecognized content, not parsed.
- **`## Problem` / `## Goals` (t-2191):** parsed like Description and emitted in canonical order
  (Meta → Problem → Description → Goals → Worklog → Delivered) however the input ordered them;
  empty ones dropped rather than written back as bare headings; free markdown either way (prose
  Goals round-trip — the parser polices neither length nor bullet shape); a hand-written section in
  a pre-t-2191 file is recognized instead of landing in `unknownLines`, and relocates on save.
- **`## Approach` (t-24da):** parsed like Goals into `approach`, emitted between Goals and
  Worklog whatever the input order, dropped when empty, heading matched case-insensitively; Goals no
  longer swallows a following Approach; `test/fixtures/taskfile-approach.md` round-trips
  byte-for-byte and `taskfile-full.md` is unchanged. `approach` rides `WebTask` (active and Done)
  and `describeChanges` names `approach edited`.
- **`##` inside a story section (t-c4d1, H1-H12, H3a):** inside Problem, Description, Goals and
  Approach only one of the seven known headings ends the section, so an unknown `## ` line (or a fenced template
  quoting one) stays in place; Meta, Worklog, Delivered and unknown sections split as before.
  `draftDescription` (`test/draft-description.test.js`, G1-G8) builds the New Story composer copy.

### Merge routing + patches — `test/merge.test.js`
- `patchTarget` routes title/model/groomer/answer/answers/feedbackAdd/feedbackItem → index, description/problem/goals
  → detail; `problem`/`goals` apply and conflict on a stale base exactly like `description`, a
  `problem` patch leaves description/goals untouched, and a whitespace value drops the section.
- `applyPatch` (index) and `applyDetailPatch` (detail) keep disk-wins conflict semantics; answer
  patch targets the right question; model `default (opus)` clears the field; unknown id → notfound.
- Feedback is per ITEM (t-ae10), never the whole set: `feedbackAdd` appends to the re-read disk
  list with no base (an item the loop removed meanwhile is no conflict, both changes kept);
  `feedbackItem` edits/deletes one line found by index + that item's own base, falling back to a
  text match when earlier items were removed; an edit whose base is gone = disk-wins conflict, a
  delete whose base is gone = `noop`; other items never conflict. A multi-line value is ONE item,
  folded to a single line (t-c4d1, was a per-line split). `unreferencedAttachments` (`src/attachments.ts`,
  `test/attachments.test.js`) decides which of a deleted item's files are safe to delete.
- **Host single-line rule (t-c4d1, A1-A15):** `applyPatch` folds title, answer and each answer of
  `answers` (after the raw positional split and line-count guard) through `canonicalLine`, compares
  canonical values for conflicts (an idempotent re-save is applied, a real change still conflicts),
  and never folds Problem/Description/Goals; `test/single-line.test.js` checks the board's
  `canonAnswer` equals it and pins the store's `verbose` `canonicalize` line.

### Gates — `test/gates.test.js`
- `promoteIndex` (phase→backlog, uncheck), `promoteDetail` (`promoted:` + worklog, no dup),
  `acceptDetail` (`completed:` + worklog), `acceptDoneEntry` (slim DONE entry, no questions).
- `promoteIndexIfReady` (t-39e2): refuses with `conflict`, entry untouched, when the re-parsed entry
  is out of New, a DRAFT, has any question (blank or answered-unfolded) or feedback; otherwise the
  same result as `promoteIndex`.

### Drag reorder — `test/reorder.test.js`, `test/board-reorder.test.js` (t-81a0)
- `moveEntry`: before a same-phase anchor / after the last entry of the phase (`null`), other phases
  keep their order; `unsupported` outside New/Backlog, `conflict` when the entry or anchor left the
  phase, `notfound`, `noop` — all three refusals leave `doc.entries` untouched; fixpoint after a move
  on the HTML-comment fixture with entry lines byte-identical.
- Webview, lifted into a vm: `reorderAnchor` (card id, `null` for the end, nothing on the own slot);
  attach handlers ignore the reorder drag type and reorder handlers ignore a files-only drag; a
  second drop while one is in flight posts nothing.

### View — `test/view.test.js`
- `computeBadge` = the number of stories `waitsFor` answers something for (t-bad9: an open question, a
  delivery to read, a story ready to promote; a plain DRAFT does not count); dependency marked met when
  its id is in `done: IndexEntry[]`; `hasDetailFile` flows through; `feedback` is the
  `feedback[]` item list (`[]` when none, t-ae10); DONE cards render from the slim IndexEntry (no composed
  detail).
- `WebTask` carries `problem`/`goals` for active tasks AND for DONE entries, defaulting to `''`
  when the task file has neither section (t-2191).
- `autoPromote` flags exactly the armed task ids (DRAFTs included), none when no set is passed (t-39e2).

### Right-click auto-promote — `test/autopromote.test.js`, `test/board-gate-button.test.js` (t-39e2)
- `readyToAutoPromote`: true only for `phase: new`, not a DRAFT, zero questions, no feedback — one
  failing case per condition, including answered-but-not-folded.
- `evaluateArm`: fires only after the predicate held with an unchanged fingerprint (index block +
  task file) for `AUTO_PROMOTE_SETTLE_MS` (30 s); a change restarts the window; the window never
  starts before the arm; drops when the task is gone or out of New; one arm held through five
  question rounds fires after the last fold settles; an armed DRAFT holds `draft` until groomed,
  then fires a full window after the DRAFT -> New change (and holds through a first groom's
  questions).
- `makeGateButton`, lifted from `media/board.js` into a vm: a `button: 2` (or 1) pointerdown never
  commits and is not `preventDefault`ed; `button: 0` commits once and swallows its trailing click.
  The live gestures are item 54 (F5 only).

### What's New after an update — `test/whatsnew.test.js` (t-f070)
- `decideWhatsNew`: first install records without showing; same version writes nothing; an upgrade
  records and shows only with `loopBoard.showWhatsNew` on; downgrade and unparseable versions record
  without showing; versions compare numerically (`3.10.0` > `3.9.0`).
- `releaseNotesUrl`: the tag page for a one-version step (`3.25.0→3.25.1`, `3.25.3→3.26.0`,
  `3.26.2→4.0.0`), the releases list for a skip (`3.22.0→3.26.0`, `3.25.0→3.25.2`, …).
- `describeWhatsNew`: exactly one `whats-new` line per activation; a failed globalState write says
  `could not record …` and never "recorded".
- No network: nothing in `src/` calls `fetch`, the shared CSP keeps `default-src 'none'` with no
  connect/frame source, and `media/whatsnew.css` holds no colour outside `var(--vscode-*)`. The live
  tab is item 58 (untested).

### Sidebar reveal timing — `test/reveal.test.js` (t-7440)
- `revealTiming`: a new panel and an existing hidden panel defer the reveal to the webview's
  `ready`; only an existing visible panel posts it now. `describeRevealTiming` gives the verbose
  `board-reveal` line (`posted now` / `deferred to ready` + reason), after what was opened
  (`describeRevealRequest`: story id, `phase <key>`, `whole board`, `tag overview`, `New Story`). The controller's routing and
  `BoardPanel.show` reading `panel.visible` before `reveal()` are pinned over the source text; the
  live first click is item 62 (untested).

### Flow layout: `test/board-flow.test.js`, `test/sidebar-waits.test.js`, `test/view.test.js` (t-bad9)
- `waitsFor`: each of the three rules and each reason not to wait; `computeBadge`, the board's switch
  and the sidebar show the same number.
- The whole `media/board.js` and `media/sidebar.js` run in a `vm` on the fake DOM of
  `test/board-page.js`: columns with counts and folds, small cards and their status line, the panel
  with its section order and defaults, the Models box, previous and next, place kept over a refresh,
  a held refresh, a story that changes phase or vanishes, one gate at a time, reorder by drag and by
  key, the drop on another column, the switch, one search, the composer over a refusal, a visit
  elsewhere and a reload, typed text over all of it, a refused title, every way that opens a story,
  the tag overview, the first steps, a file dropped on a small card, and an old saved state.
- `test/board-cards-start.test.js`: `loopBoard.cardsStartCollapsed` is gone and the settings cleanup
  removes a stored value.
- `test/board-groups.test.js`: the groups of New (order, folds over one phase alone, a reload, a search and
  the switch, a story that changes its group on a refresh or a held one, previous and next, a drop inside a
  group, at its end and on another group), one story per double-click on Approve, Promote and Demote, a gate
  pressed while any field has the cursor, a slow press while a refresh is held, every way a press ends, and
  the focus after a refresh, a gate and Close.
- Widths, heights, the native drag and the look need a browser: item 93.

### Story panel and board section: `test/board-panel.test.js`, `test/sidebar-waits.test.js` (t-bad9)
- A phase from the sidebar, the position from the setting and from the button, resizing by drag, key and
  double-click with its limits, its minimum, maximum and current size for screen readers, a refresh held
  during a drag, tolerant reading of stored sizes, the counts per phase, Done with the total of the
  whole archive. The look and the real drag need a browser: item 93.

### Story boxes, Escape, dependency chips and tag colors: `test/board-story-boxes.test.js`, `test/board-escape.test.js`, `test/board-card-chips.test.js` (t-bad9)
- Every box folds, Feedback, Attachments and a draft's Description too, with a count or preview, the
  choice kept per story and the focus kept on the head; adding feedback opens the editor in one step.
- Escape closes, keeps unsaved text and names it, also from a clean field and in the New Story form.
- A small card and the opened story draw the same dependency chips; a tag has its color from `tags.md`
  on cards, in the story, on Done and in the overview, and is grey only without one.
- A file dropped from the Finder and the look of the boxes need a real window: item 93.

### Recorder and role-loop examples: `test/showcase-host.test.js`, `test/role-loop-examples.test.js` (t-bad9)
- The recorder's mini host draws exactly the extension's loops and answers every loop message found in
  `media/sidebar.js`; an unknown message or loop fails its scene. A plain run leaves out the articles,
  a failing scene stops no other and is named.
- The example `LOOP.json` passes LoopBoard's own checks; each skill names interval, state file and
  restart rule; no README or example says that an agent approves or promotes.
- Not in `make check`: the recording itself (`make showcase`, needs Chromium) and a live run of the
  example skills (item 94).

### Loop command — `test/loop.test.js`
- `buildLoopCommand` from the shipped `template-loop.md` names the orchestrator role, the interval,
  the grooming cap, the enabled task models and the five defaults (t-0e99), never "running as
  model" or a delegate phrase, points at `.loopboard/LOOP.md`, and is a single apostrophe-free line
  < 300 chars even with the longest realistic values; hostile models or defaults never reach it.
- Returns `undefined` with no `## Automation` section or no fence in it; an **earlier fence**
  (before `## Automation`) is not mis-picked. `template-todo.md` scaffold parses to zero entries
  and is a fixpoint.
- Template feedback round trip (t-92d7): Rule 13 + step (6) send code-touching feedback on a
  Backlog/Feedback task through In Progress (FIRST) and back to its previous phase (LAST), gated by
  Rule 2, `started:` untouched; code-free and In Progress feedback stay in place; Review unchanged.

### Loop delegation — `test/loop-delegation.test.js` (t-716f)
- No `.claude/agents/loop-*.md` ships. The template's `**Subagents**` block (inside the `rules` sync
  markers) says every spawn passes `model` and `effort` as `general-purpose` on Claude Code
  2.1.292+, `medium` by default, never `fork`/`max`, review at the implementer's final effort, the
  `effort: <level> (<signals>)` brief line, the `<effort>-<task id>:` / `haiku-<task id>:` titles,
  the S/N/D/U signals with their defining phrases, the `high`/`xhigh`/`low` rows and the
  unclear-is-absent tie-break, and the four Haiku-helper conditions (doubt keeps the task model;
  the helper never commits). Since t-0e99 the `model` and `effort` are the task's own fields, else
  the prompt default, never picked by the loop (owner decision 2026-10-14: the `auto` table, the
  rubric as an effort picker, the Haiku raise and the re-spawn rule are pinned ABSENT); the four
  signals survive as the complexity RECORD (`complexity-groomer:`/`complexity-worker:`); the
  `<mode> <model>-<effort>-<task id>: <task title>` title and the per-model effort range clamp are
  pinned, and "Haiku never grooms" is pinned ABSENT. The GROOM/WORK limits
  appear once; the Notes no longer say effort rides the spawn command for subagents.
- README.md and `docs/showcase/README.md` name the 2.1.292 minimum and carry no loop-agent
  reference; the orchestrator `.effort` description in `package.json` says subagents get their
  effort per spawn and states the max-effort caveat. Whether loops really agree on a level is
  manual (item 68, untested).
- Rule 16 (board-blind subagents, short reports): the rule sits in the rules sync markers; its key
  phrases are pinned: ONLY writer; a subagent reads only its own `tasks/<id>.md` and writes only
  `delivered.md`; a brief names the task file and never repeats its text; replies of at most 25 lines
  (review PASS 15) beside the full report in `/tmp/loopboard/<workspace>/<id>/groom.md` or
  `delivered.md`; the shape of `groom.md`; the copy by script; the newer-than recovery with
  "recovered", also after a cut between task file and index; the complete-answer `suggestion:`. The
  Rule 14 / Automation-fence hand-offs and the context limit order (t-540f) are pinned too. What a
  live loop does with them is items 69 and 98 (untested).

### Orchestrator loop and per-task routing (t-0e99)
- `test/loop.test.js`: no rule or Automation step routes or claims by a loop's own model; the legacy
  guard opens the fence and the prompt never trips it; no `auto` value or pick is left anywhere; a
  Feedback/Review task whose answers or feedback change the story is re-groomed before an
  implementer continues (FB9); delegation is always on, the review runs on the resolved reviewer
  (`none` = no review); the intro and Notes describe one orchestrator.
- `test/parser.test.js` + `test/fixtures/index-routing.md`: every value of `model:`, `effort:`,
  `groomer:`, `groomer-effort:` and `reviewer:` parses (a DRAFT included), the fixture round-trips
  byte for byte, the writer emits the fixed order, off-list values are flagged without voiding
  other keys, and DONE.md keeps the new keys as unknown lines. `test/merge.test.js`: per-role
  validation, patching and the fixed write order.
- `test/nudge.test.js`: every reason goes to the one orchestrator whatever the task models;
  `groomer: none` is never nudged; the new keys are named in the change list; a routing re-pick on
  a New/DRAFT nudges its groomer (the pre-spawn carve-out left with `auto`).
- `test/taskfile.test.js`: `complexity-groomer:`/`complexity-worker:` round-trip in Meta, unflagged.
  `test/schedule.test.js`, `test/idle.test.js`: busy = any In-Progress task or a live subagent
  (`busyLoops`), schedules and the idle clock are keyed by `orchestrator`; no after-task
  recycle/clear path remains (FB13).
- `test/model.test.js`, `test/settingsmigrate.test.js`, `test/settingsgrid.test.js`,
  `test/manifest-settings.test.js`: the orchestrator and default settings resolve with their
  read-both fallbacks (old Opus slot effort/cap, each slot `--model` string as that model id,
  `delegateReview: true` = reviewer `opus`, legacy `defaultModel`); the per-model id override
  (`aliasEnv`) and effort range (`clampEffort`); the migration panel's moves and removals; the
  Roles/Models grid's writes and refusals (a model-id edit also retires the legacy `.model` string,
  FB10); the manifest declares the new keys, no `auto`, no `afterTask` pair, and the owner's
  defaults (FB12; every role default on a model that ships on); the migration replayed end to end
  re-scans clean, and the leftover `loopBoard.models` object is a lossless blind removal (FB11).
- `test/settingsmigrate.test.js`, `test/manifest-settings.test.js`, `test/settingsform.test.js`:
  `loopBoard.autoMigrateSettings` is a live boolean, default on, rendered in Board & Workspace;
  `decideAutoMigrate` applies exactly the bulk writes when on, nothing when off or for an empty
  plan, never a conflict or a sweep, and the re-scan leaves only the conflicts; activation runs it
  once before the template passes and logs skipped/applied/failed plus its popups.
- `test/subagents.test.js`, `test/view.test.js`, `test/board-routing.test.js`: agent rows are named
  `<groom|work|review> <model>-<effort>-<task id>: <title>` (the index title when known), In
  Progress rows `<model>-<effort>-<task id>: <title>` with the effort clamped into the model range;
  the payload carries the five defaults and each task's routing keys.

### Groomer default and reviewer effort (t-403e)
- `test/model.test.js`: `loopBoard.defaultModel` steers only the worker; worker keys never steer the
  groomer; an invalid `defaultGroomerModel` falls back to `TASK_DEFAULTS.groomer`; `reviewerEffort`
  resolves from `defaultReviewerEffort`, else `medium`, never from the worker effort; the pure
  `draftRoutingFor` fills every role from the defaults and a composer pick wins.
- `test/parser.test.js`, `test/merge.test.js`: `reviewer-effort:` parses, writes right after
  `reviewer:`, round-trips, flags `max`/`auto`, and patches the index entry.
- `test/settingsgrid.test.js`, `test/manifest-settings.test.js`, `test/loop.test.js`: the Reviewer
  row writes `loopBoard.defaultReviewerEffort` (default `medium` = `TASK_DEFAULTS.reviewerEffort`);
  the bootstrap line reads `reviewer <m> <effort>`, `reviewer none` with no effort.

### Story tags — `test/tags.test.js`, `test/view.test.js`, `test/board-tags.test.js` (t-0b10)
- `normalizeTags` trims, lower-cases, folds inner whitespace/comma/colon to `-`, de-duplicates and
  drops empties; `- tags:` in a task file's Meta parses, serializes after `depends on`, and is a
  text fixpoint; a `tags` patch routes to the task file and conflicts like `description`.
- The `tags.md` registry keeps unknown lines and colors verbatim, is a text fixpoint, and a color
  patch changes or appends only its own tag line (same-field conflict → disk wins).
- The board payload carries `WebTask.tags`, the catalogue (registry + in use, sorted, with color and
  open/Done counts — every DONE.md entry, not only the 50 shown), `tagsInUse` (empty without a
  tagged task) and one overview per tag in use (task rows per phase in pipeline order).
- The `tag:<name>` filter token (vm-extracted from `media/board.js`) is exact, case-insensitive and
  ANDs with free text, `is:draft` and `task:<id>`; `media/template-loop.md` carries the `- tags:`
  line and Rule 14's tag sentence within its line budget and names the append-only `.loopboard/tags.md` write.

### Dependency chip state: `test/board-dependency-chip.test.js` (t-f934)
- The payload tells a DRAFT, New, Backlog, In Progress, Feedback, Review, Done and unknown
  dependency apart; `met` is true only for an id in `DONE.md`, also one older than the 50 shown.
- The mapping from state to label, color, icon and border (vm-extracted from `media/board.js` with
  its real `PHASE_META` and `TAG_PHASE_COLOR`), the tooltip and the click target of every state.

### Typing in the board's search field: `test/board-search-typing.test.js` (t-f934)
- The whole `media/board.js` runs in a `vm` on a small fake DOM. A search repaint keeps the field
  element with its focus and calls neither `focus()` nor `setSelectionRange()`; cards that still match
  stay the same elements, others go and come back in column order; drag handles follow the filter.
- Counter, `×` and every column equal a full repaint, with Done open or a column folded; a full repaint gives focus, text and
  selection back before any animation frame; leaving the field keeps the top bar's buttons.
- The suite cannot show a lost letter: that needs a real browser (item 91).

### MODELS.md, model mismatch and restart hint (t-f934)
- `test/models-file.test.js`, `test/loop.test.js`: one row per alias, byte-equal for equal config,
  parse then build a fixpoint, bad rows dropped; the stale aliases, the hint text and its log edges;
  the prompt lists bare aliases and the file, no range and no id, under 300 characters.
- `test/orchestrator-start.test.js` (host modules with a `vscode` stub): the write precedes the
  terminal, two quick starts open one terminal, a reveal and a role loop write nothing, a failed
  write starts nothing and warns, the store never creates `.loopboard/`, no task moves, no nudge.
- `test/subagents.test.js`, `test/model-watch.test.js`: every branch of the mismatch comparison, the
  observed id read past the opening prompt and cached once found, the flag and its one `info` line,
  none for role loops, a missing file or a just ended session; the hint on the Orchestrator row only.
- `test/loop-delegation.test.js`: the template reads the file every pass, clamps from it, states the
  expected id, parks a mismatch and names the Rule 6 exception.
- The `fable` env route was checked with a headless CLI run (`decisions/loops.md`), not with ▶.

### Loop-action schedule — `test/schedule.test.js` (t-77d1)
- `LOOP_ACTIONS` is exactly `start`/`restart`/`stop`, and `isLoopAction` rejects every other
  payload value (the webview's `action` is never trusted).
- `appliesTo` gates the fire path on the loop's CURRENT state: `start` applies only while stopped,
  `restart`/`stop` only while running — so a restart armed for a since-stopped loop is swallowed
  rather than silently starting it.
- `supportsForce` is false for `start` only; `armSchedule` coerces a start's `force` to false even
  when asked for it, and `mayFire` lets a start fire while its own loop is busy (there is no
  worker to cut off) while a stop defers exactly like a restart.
- `describeSchedule` names the scheduled action (`start in 60m`, `stop in 60m · force`,
  `stop waiting for task · every 15m`).
- `parseMinutes` accepts a plain positive integer and rejects empty/`0`/negative/signed/decimal/
  unit-suffixed (`90m`, `2h`)/hex/exponent input, plus anything overflowing `setTimeout`'s
  signed-32-bit delay — so a value can never be silently reinterpreted or fire instantly.
- `mayFire` defers only while the schedule's OWN loop is busy (another loop being busy is
  irrelevant) and ignores the busy set entirely when `force` is on (t-0e99: keyed by loop id).
- `deferSchedule` is idempotent — at most one restart is ever pending per model, so a repeating
  schedule cannot stack deferred fires.
- `afterFire` disarms a one-shot and re-arms a repeating schedule from the moment it ACTUALLY fired,
  so a long deferral produces no burst of catch-up restarts.
- `delayUntilFire` counts down and floors at 0; `describeSchedule` renders the countdown, `repeat`,
  `force` and the "waiting for task" state.
- **Busy is a UNION now (t-sbag):** `mayFire`'s second argument is `busyModels` — In-Progress owners
  plus slots with a live subagent — and one added case pins that `force: true` fires while the list
  contains its model for the subagent reason ALONE, while the same schedule unforced defers and a
  scheduled `start` still never defers.

### Live subagents — `test/subagents.test.js` (t-sbag)
Captured fixtures of Claude Code's undocumented `subagents/` layout, so a CLI reshape fails here
rather than silently in the host (where the symptom is a restart that kills an agent mid-edit, or
one that never fires):
- **The async trap:** a `tool_result` on the meta's `toolUseId` whose text starts with
  `Async agent launched successfully` is the LAUNCH RECEIPT and is not a finish; any other
  `tool_result` on that id is a synchronous agent's real finish. `requestShape` is never used as the
  discriminator (metas without it are asynchronous too).
- **Notifications:** `<status>completed|failed|killed</status>` each finish the agent, and the two
  lines Claude Code writes per finish (the `queue-operation` enqueue and the `user` message) dedupe
  to ONE event; a non-terminal status is not a finish.
- **Resume:** a `SendMessage` with `input.to === <id>` re-opens a finished agent (latest marker
  wins), and its next notification finishes it again.
- **`stoppedByUser: true`** in the meta drops the agent — there is no finish marker for that case.
- **Staleness cutoff:** with NO finish marker either way, an agent transcript written 59 minutes ago
  stays live and one written 61 minutes ago is dropped AND reported as stale (`AGENT_STALE_MS` is
  60 min) — the backstop that stops a SIGKILLed session's leftovers holding every restart forever.
  The cut is on SILENCE, not on age: an agent 8 hours into its work stays live as long as it keeps
  writing, and a 45-minute quiet stretch (a Docker build, a slow suite) no longer drops it.
- **A resumed agent is timed from the RESUME**, not from its original spawn — it keeps its id and
  appends to the same transcript, so the first line still holds the spawn instant and the row used
  to include every idle gap since. The later of two resumes wins; an undated resume keeps the last
  dated one; a resume for another agent re-times nothing; an agent never resumed is unchanged.
- **Dedupe is by id, not by adjacency:** the two halves of one notification dedupe to a single
  event even with unrelated lines between them AND when the byte-delta cut lands between them
  (the carry holds the seen ids); a `SendMessage` resume clears that marker, so the resumed agent's
  NEXT finish is reported rather than swallowed as a duplicate.
- **Only markers naming a known agent count:** a `tool_result` for an ordinary tool call is ignored,
  which is what keeps the accumulated event list O(agents) instead of O(tool calls in a 10 MB file).
- A **truncated last line** is carried across two chunks instead of being lost; an unparseable meta,
  unparseable/irrelevant transcript lines and an empty `subagents/` directory all degrade to no rows.
- `describeAgent` renders `agentType · description` + a duration (`20s`/`1m`/`2h 5m`), drops the
  `· description` half when the meta has none, and renders no duration when the start is unknown.
  A `general-purpose` agent WITH a description renders the description alone (t-716f — the LOOP.md
  title already carries effort and task id); an `Explore` helper keeps its `Explore · ` prefix.
- **Lifecycle edges (t-aglg):** `foldAgentEdges` reports a start, a departure (carrying the row as
  it was before it left, so its duration survives), nothing for an unchanged set, empty→empty or a
  reorder, gone-then-start for a resumed agent, and NOTHING for a failed read (`undefined`) over a
  non-empty baseline. `describeAgentEdge` says `no longer live after <duration>`, never `finished`,
  and drops the `after` tail when the start is unknown; `describeAgentSide` renders
  `no live subagents`, the fail-open `(session unreadable)`, `killed N live subagents: …`, and
  `… left running` for a swallowed action. `rowsForEdges` treats a read of the session a restart
  just ENDED like a failed read (no edges, baseline kept), so a killed agent re-read from the old
  files never logs a false `agents-start` or a second `agents-gone`. The `store.debugLog` wiring is
  item 49 (F5 only).

### Idle stop — `test/idle.test.js` (t-2dd4)
- **Idle = not in `busyModels`:** `observeIdle` starts the clock when the slot is out of the busy
  set and none is running, clears it (and any open warning) when the slot is in it, leaves it
  unchanged on repeated idle observations, and ignores other models in the set.
- `idleWarnAt` = idle start + minutes − 30 s, `idleStopAt` = warning + 30 s; `keepRunning` restarts
  the clock from now, `resetIdle` clears everything; `sanitizeIdleMinutes` maps a non-integer, < 1,
  > `MAX_MINUTES` or non-number to 60; `describeIdle` renders `idle 12m · stop at 60m` and
  `stopping in 30s`; `describeIdleStop` names the basis and the fail-open of an unreadable session.
- **Fire-time decisions:** the warning timer warns when due, holds while busy, re-arms after a
  `minutes` increase and drops the clock for a disabled feature or a closed loop; the stop goes
  ahead only for the SAME warning on a still-idle, running, enabled slot — busy → `hold`, anything
  else → `superseded`.
- Source-text pins on the vscode-touching controller: the ■ handler and the idle stop share
  `stopLoop` (trip, schedule, clock, terminal, in that order); observation, both fire-time checks
  and the context poll (after its `busyChanged` flushes) read `busyModels`; `idle-hold` carries
  `describeBusy`'s reason; `idle-stop` names the fail-open; `dispose()` clears the idle timers.
  The manifest pair is pinned in `test/manifest-settings.test.js`. The live behaviour is item 59.
- **Self-closing warning (t-f350), source-text pins:** `showIdleWarning` calls
  `vscode.window.withProgress` with `ProgressLocation.Notification` and `cancellable: true` and
  never `showWarningMessage`; `'Stop now'`, `stop-now` and `-> dismissed` are gone from the
  controller. `settleIdleWarning` clears the countdown interval and calls the stored resolver on
  every outcome — `superseded` (`resetIdleClock`), `timeout` (`onIdleStopDue`) and `keep`
  (`onIdleKeep`), and it is the only place an entry leaves `idleWarnings`. The countdown is
  `progress.report` with `describeIdle` on a 1 s interval (none started for a warning settled
  before its task ran). `onCancellationRequested` reaches `onIdleKeep` only through the stamp
  check. `dispose()` settles every open warning as well as clearing the idle timers. The live
  notification (what VSCode draws, and what its × does) is native behaviour — untested here,
  item 59.

## Manual — Extension Development Host (F5)

- [ ] Session name per project (t-194f): two VSCode windows on different projects show distinct `loopboard-<project>-orchestrator-*` names in `~/.claude/sessions/*.json`, and the context bar works in both.

**PENDING — not executed in this environment** (headless agent session, no interactive VS Code
GUI). Run these in a desktop VS Code by opening a folder and pressing **F5**; a headless session
cannot verify them, so they are not claimed done.

New v2 checklist (from REFACTORING.md Phase 8):

1. **Init:** fresh empty workspace → `LoopBoard: Initialize Workspace` scaffolds `.loopboard/`
   (TODO.md + LOOP.md + empty `tasks/`, no DONE.md); the board opens empty. Running it again
   refuses without overwriting.
2. **Draft (t-6ab4, eager scaffold):** save a **New Story** on the board: an index entry appears in
   `.loopboard/TODO.md` AND `.loopboard/tasks/<id>.md` is created immediately with just `## Meta`
   (`added: <today>`) and the H1 from the index title; the opened draft shows no "No detail file yet" hint.
3. **First detail edit:** open a groomed story whose task file is missing and add a tag:
   `.loopboard/tasks/<id>.md` is created with the tag in `## Meta` (H1 from the index title).
   (t-24da: the original step edited the Description, which is read-only on the board now.)
3a. **Delete cleanup (t-6ab4, verify-only: already implemented, no source change):** open and delete a
    draft or New story (with an attachment staged): the index entry, `.loopboard/tasks/<id>.md`, and
    `.loopboard/cache/<id>/` are all gone, no orphan files left. Repeat on a groomed (non-draft)
    task — same result.
4. **Concurrency:** external edit to a task file while a field of its opened story is focused → refresh is
   deferred (no clobber); a same-field concurrent edit → disk wins + amber toast.
5. **Promote gate:** **Promote** a New story → `phase: backlog` in the index, `promoted:` in the task
   file's Meta.
6. **Approve gate:** open a Review story and press **Approve** → entry gone from `TODO.md`, prepended to
   `DONE.md`, `completed:` in the task file's Meta, and the task file still present under `tasks/`.
7. **Loop terminal:** spawn a loop → the command references `.loopboard/LOOP.md`, the seeded
   prompt submits after boot.
8. **Legacy ignored:** a root-level `TODO.md` present → ignored entirely (activation keys off
   `.loopboard/TODO.md`).
9. **Configurable models (t-c1a7):** SUPERSEDED by t-0e99 (item 71): the sidebar has one Orchestrator row,
   the model settings steer the subagents, and the picks are in a story's **Models** box. With defaults, the sidebar Loops overview lists four rows
   (Opus, Sonnet, Fable, **Haiku**) and the board/composer/draft model selects offer all four.
   Set `loopBoard.models.haiku.enabled: false` → Haiku disappears from the Loops overview and the
   selects. Set `loopBoard.models.opus.model: "opus[1m]"` and spawn the Opus loop → the terminal
   command reads `claude … --model opus[1m]` while the seeded prompt still says "running as model
   opus" (so it claims `model: opus` tasks). Set an invalid override (e.g. `"opus; rm"`) → the loop
   refuses to start with a warning and no shell line is emitted. Confirm a `[1m]` override actually
   RUNS: the `--model` value is single-quoted, so zsh does not glob-expand `haiku[1m]` and abort with
   "no matches found".

10. **`rev:` removal (t-f1b0):** on a workspace whose `.loopboard/TODO.md` still carries `- rev:`
    lines, edit any one task's title → the save rewrites the whole index and EVERY entry's `rev:`
    line is gone, with no "unparsed line" warning chip in any opened story and no other content changed.
    Then, on a **Backlog** task with nothing In Progress and `loopBoard.debug: verbose`, edit its
    `## Description` by hand in `tasks/<id>.md` (t-24da: the Description is read-only on the
    board) → `.loopboard/TODO.md` is byte-for-byte UNCHANGED on disk (one file per save is back),
    and that task's loop is still nudged, the line naming `description edited`, the detail-side
    change signal that replaced `rev:`. Append a
    `## Worklog` line to the same `tasks/<id>.md` by hand → one more nudge, naming
    `worklog appended`.
11. **Delivered/Feedback render as markdown (t-7a94):** an opened Review story whose Delivered note
    contains `` `code` ``, `**bold**`, a bare `https://…` URL, and a `-`/`1.` list renders all of
    them formatted (code chip, emphasis, clickable link, list) once its box is unfolded; the same in the
    opened Done story after the approval. A feedback item's text renders as markdown with its leading
    warning codicon; its staged-attachment links show only as chips (item 13).
    Plain Description/question-text rendering is unchanged (no regression).
12. **Attachments, any file type (t-058e, amended by t-24da):** on each surface (the New Story form, a
    draft's text, an answer, the feedback editor in any phase, a groomed story as a whole) drag-drop AND
    paste a non-image file (e.g. a `.pdf` or `.zip`) → it stages under `.loopboard/cache/<id>/` and a
    `[name](path)` link lands in that surface's own text; a drop on a groomed story or its small card
    lands in the feedback editor (item 73). A file over `loopBoard.maxAttachmentSizeMB` (default 10MB) is
    still rejected host-side with a toast; that is the only remaining gate: no type allowlist/denylist, an
    `.exe`/`.sh` attaches too (explicit human decision, t-058e).
13. **Feedback attachments (t-ae10, replaces the t-b149 note item) — UNTESTED in the live
    webview:** open a story's feedback editor and paste a screenshot, drop a file, and use
    ＋ Attach → each stages under `.loopboard/cache/<id>/` and inserts its link at the caret WITHOUT
    saving or closing the composer (Save stays the only commit; nothing new in `TODO.md` yet).
    Save → the row shows each attachment ONLY as a chip, never as literal link text — including
    two pasted screenshots both named `image.png` (the second is stored as `image-2.png` under the
    label `image.png`: `stripAttachmentLinks` is path-keyed, vm-tested in
    `test/board-review-feedback.test.js`). A chip × deletes the cached file AND strips its link from that
    `feedback:` line in one store step (`store.removeAttachment`; check the cache dir and
    `TODO.md`; `debug.log` at `verbose` shows `detach-feedback`). **Delete:** a row whose item
    links a file no other text of the task mentions → **delete** removes the line and the file; a
    file also linked from the Description (or another item) survives (`feedback-delete-file`
    lines in `debug.log`).
    t-24da (item 73): on a groomed story a feedback chip × keeps the cached file while the
    Description still links the same path, and `tasks/<id>.md` stays byte-identical.
14. **One search for all phases (t-bad9, replaces the per-tab two-layer filter of t-1cdb):** on the whole
    board type a plain-text query: every column keeps only its matching cards, each heading reads
    `matches/all`, and the counter in the top bar reads `N of M matches` over all phases (a phase shown
    alone searches only itself, item 93). Fold and unfold a column, open
    and close a story, reload the window: the query stays. `×` empties it. `is:unanswered`,
    `is:draft`, `is:proposal`, `task:<id>` and `tag:<name>` work and combine with text. A
    dependency chip, a sidebar story and a toast's "Review" open their story without touching the
    query. **Typing repaints only the results (t-1cdb feedback, t-f934):** type a multi-word query at
    normal speed: every character appears in the box, and after each pause of 120 ms only the counter,
    the `×`, the headings and the cards change. The field itself is never replaced, so caret and
    selection stay where you put them. Cards that keep matching do not flicker; the drag handles go
    with the first letter and return with an empty box. Type a query and, without pausing, click a card
    or **New Story**: the first click opens it.
15. **Loop-row toggle survives ⌘J (t-2e35, t-9c3f) — UNTESTED, manual F5 only:** (1) spawn a
    loop and click its sidebar row → its terminal shows. (2) Press ⌘J to hide the panel, then click
    the row ONCE → the terminal shows and is focused (no dead first click). (3) Click the row again
    → the panel hides; click again → it shows. (4) Press ⌘J to hide and ⌘J again to show the
    panel, then click the row ONCE → the panel hides.
16. **Attachment chip idiom unified (t-f51c; amended by t-24da and t-bad9):** the files of a groomed story,
    of a draft, of an answer and of a feedback entry all render the SAME `.qa-attachment` chip (ext badge
    and link name). A story's and a draft's own files stand in the folded **Attachments** box, answer and
    feedback files beside their text. Draft, answer and feedback chips have a ×, a groomed story's have
    none. The New Story form's pending-attachment list also renders as chips, but the name is static
    (not clickable, no cache file yet). New Story, an answer and the feedback editor show a `＋ Attach`
    button; clicking it opens a file picker and stages the file exactly like a drop or paste would.
    Removing an answer attachment chip strips its link from that field's own text (re-fetch confirms no
    dangling link) rather than a separate detach call; a feedback chip goes through `detach` since t-ae10
    (item 13). No image thumbnails anywhere (unchanged from t-b149).
17. **Composer save shortcut (t-9b50):** with the New Story composer open and text typed, press
    Cmd/Ctrl+S → the draft saves (same as clicking Save Draft) and the composer closes. With the
    composer empty (or whitespace-only), the shortcut is a silent no-op (nothing saved, composer
    stays open), matching the disabled Save Draft button. Cmd/Ctrl+Enter does NOT save — a plain
    Enter (with or without Cmd/Ctrl) still just inserts a newline in the textarea.
18. **Depends-on chip opens its target (t-bad9, amends t-a524):** on a small card, then in an opened story,
    click a `depends on <id>` chip: the target opens in the panel, whatever search or switch is active. A Done
    target older than the newest 50 shows a message that it is in `DONE.md`; an id that exists nowhere
    shows the `<id> not found` warning. The tooltip and aria-label read `Open <id> (<state>)`.
19. **Composer attachment size cap (t-5f50):** with a small `loopBoard.maxAttachmentSizeMB` set
    (e.g. 1), drop/paste a file over the cap into the New Story composer → it is rejected
    immediately with an "Attachment is too large (max 1MB)." toast, is NOT added to the pending
    list, and no `[name](loopboard-pending:<n>)` placeholder lands in the draft text. An under-cap
    file still stages normally end to end (chip appears, Save Draft resolves it to a real
    `.loopboard/cache/<id>/` path). The other surfaces (an answer, the feedback editor, a drop on a small
    card or an opened story) reject oversized files as well.
20. **One click to the feedback editor (t-5b29, amended by t-ae10 and t-bad9):** in an opened story press
    **＋ Feedback**, once with an empty box and once with a folded box that holds entries → the box unfolds,
    the editor opens AND the caret is already in the textarea, ready to type with no second click. **edit**
    on an entry behaves the same. Opening the editor through a background board refresh (not a click) does
    not steal focus into the textarea.
21. **`owner:` field removed (t-33cb):** no opened story's chip row shows a robot-icon owner chip or an
    "unassigned" chip anymore (both are gone). Move a task to In Progress → the working indicator
    reads "Worker is on it · last activity today" (no name/attribution). Attempt to delete a task
    that is In Progress → the confirmation modal still shows the stronger "A loop may be actively
    working this task…" warning (now keyed off `phase: inprogress` alone, no separate owner
    check). A pre-existing `.loopboard/tasks/<id>.md` with a stale `- owner: @claude` line does
    NOT grow an "N unparsed lines" chip in the opened story and the line is NOT relocated to the bottom of
    the file on its next save (dropped silently on parse, per `DROPPED_META_KEYS`).

22. **Two-case promote guard + re-groom-pending badge (t-6936):** open a New story with at least one
    BLANK answer and press Promote → the "This story has unanswered questions — promote
    anyway?" modal appears (no detail text); Cancel leaves the task in New with neither the panel nor the
    small card stuck greyed out. Open a New story whose questions are ALL answered but still present and
    press Promote → a DIFFERENT modal appears, "These answers haven't been folded into the story yet —
    promote anyway?", with detail text about the groomer still owing a re-groom; Cancel likewise
    restores it, "Promote anyway" promotes. On a New story with NO questions
    at all, Promote (on the small card or in the panel) fires with no modal and both fade until the file
    is written. `.loopboard/debug.log`
    (with `loopBoard.debug: info`) shows both modals and both choices, the `popup-choice` lines
    distinguishable via `unanswered` vs `regroom-pending`. Badge: a New or Feedback story whose questions
    are all answered but still present shows a "RE-GROOM PENDING" badge in its chip row and in the head of
    **Open questions**, there beside the "N / N answered" count; answering the LAST question makes it
    appear immediately with no board refresh, and un-answering a row hides it again. A story with a blank
    answer never shows it.
23. **Top bar (t-bad9, replaces the t-c3b7 heading and last-synced slot):** search, **Tags** (while a tag
    is defined or in use), **Waits on you** and **New Story** in one row at every width; no project name, no "last synced", no tabs.

24. **Scheduled loop actions (t-77d1):** LEFT-click still acts immediately on all three row
    buttons — ▶ spawns, ♻ disposes and respawns, ■ disposes — and opens no popover. RIGHT-click a
    button → a popover opens under that row scheduling THAT action, with preset minute buttons, a
    `Custom…` field, `Repeat`, and a `Force` checkbox on ♻/■ only (▶ shows none); nothing happens
    to the loop and the host's own context menu does not appear. Right-click ▶ while stopped →
    "Start <model>" with a `Schedule start` button; right-click ■ while running → "Stop <model>".
    Arming from one button while another action is armed replaces it (one schedule per loop), and
    re-opening a different button's popover starts from defaults rather than the armed values.
    **Right-click works on a greyed-out button too** — right-click ■ on a STOPPED loop and the stop
    popover still opens (left-click on it does nothing, as before); same for ♻ while stopped and ▶
    while running. **Swallowing:** schedule a 1-minute restart, then stop the loop by hand before it
    fires → nothing starts, the indicator clears (or the repeat re-arms), and `.loopboard/debug.log`
    carries a `restart-skip` line at `info`.
    Escape, a click outside, and Cancel all dismiss
    it leaving the loop untouched; right-clicking the same button again toggles it closed. Type a bad custom value
    (`abc`, `0`, `-5`, `1.5`, `90m`) and press Schedule → an in-popover message appears and nothing
    is armed. Schedule 1 minute with Repeat and Force off → the row shows "restart in 1m", and about
    a minute later the terminal is disposed and respawned once and the indicator disappears. With
    Repeat on, it keeps restarting on that interval; Stop on the loop clears the schedule (indicator
    gone, no further restarts). Right-click ♻ on a loop that already has a schedule → the popover shows
    its current settings and offers Clear, which removes it. **Deferral:** with Force OFF and a task
    of that model `phase: inprogress`, let the timer elapse → the terminal is NOT restarted, the row
    reads "restart waiting for task", and it stays that way indefinitely; move the task out of In
    Progress (edit `.loopboard/TODO.md`) → the restart fires on the next refresh. **Force:** tick
    Force and press Schedule → a native modal names the Rule 2 consequence; Cancel arms nothing;
    confirming arms it, and when it fires mid-task there is NO second prompt. Reload the window with
    a schedule armed → every indicator is gone (session-only) and nothing about it was written to
    disk. With `loopBoard.debug: info`, `.loopboard/debug.log` shows `restart-arm`, `restart-fire`,
    `restart-defer`, `restart-cancel`, and the force modal's `popup`/`popup-choice` pair.
25. **"Groom with: On hold" (t-65a2):** in the **Models** box of the New Story form and of an opened draft,
    **Groom with** offers `On hold` after the model ids (**Work with** does NOT). Picking it
    on a draft writes `- groomer: none` into that entry in `.loopboard/TODO.md`, the opened draft shows
    an amber "on hold — not groomed" badge and its small card reads `On hold`;
    with open questions the card reads `On hold · N questions` (item 99);
    picking `default (<model>)` again removes the `groomer:` line entirely and both disappear.
    Creating a new draft with On hold selected in the form writes `groomer: none` from the
    start. A New or Feedback story whose entry has `groomer: none` shows the same badge in its chip
    row; a Backlog/In Progress/Review/Done story never shows it. With a real loop running, a held
    New task survives pass after pass ungroomed: its `## Description` and questions are untouched,
    including when one of its answers is filled.

26. **Workspace custom rules are hand-owned (t-4a04, redesigned):** `loopBoard.customRules` no
    longer exists — Settings → Extensions → LoopBoard shows no such row, and a leftover value in
    settings.json is ignored as an unknown key (no toast, no log line). Hand-add a
    `<!-- loopboard:custom:begin/end -->` section with free text to `.loopboard/LOOP.md` (shape in
    README's "Workspace custom rules"), then press **Synchronise Templates** (settings-page header) → the section is
    byte-identical afterwards; reload the window → still untouched (the extension never reads or
    writes it, so no `custom-rules` events appear in `.loopboard/debug.log` at any level). In a
    fresh workspace, **LoopBoard: Initialize Workspace** scaffolds a LOOP.md whose tail already
    carries the empty custom section (it rides in the template, outside every sync marker), while
    Sync in an existing workspace without the section never adds it.

27. **Restructured settings (t-1f1e; the After Task half is SUPERSEDED by t-0e99 FB13, which removed
    `loopBoard.afterTask` and its pair, see item 71):** open Settings → Extensions → LoopBoard. **Models** reads as
    two defaults then three slot blocks (Opus/Sonnet/Fable, each *enabled → custom model → effort*);
    **Loop Behavior** reads interval, After Task, permission mode, pulse, custom rules, debug, max
    attachment size — no separate "Permissions" group, and no two rows fighting over the same
    position. `loopBoard.afterTask` renders as a dropdown with three described options; the two old
    booleans appear struck through with their deprecation notice. Migration: with `afterTask` UNSET
    and `loopBoard.autoRecycle` on, finishing a task still recycles that model's terminal; swap to
    `clearSessionAfterTask` and it sends `/clear` instead; then set `afterTask` explicitly and it
    wins over both. `.loopboard/debug.log` (`debug: verbose`) still shows the `config-read` line and
    `auto-recycle` / `clear-session` at `info` exactly as before.

28. **Instant echo on saves (t-ff54, amended by t-ae10 and t-24da):** in an opened story with a feedback
    entry, click its **edit**, change the text and press ⌘S: the row shows the NEW text in the same frame.
    Add feedback to a story that has none → the amber "Your pending feedback" row appears instantly. Click
    a row's **delete** → it disappears at once. Repeat each by pressing Save, then clicking into another
    field of the story before the confirming refresh lands (a click outside no longer saves anything,
    t-4877): the saved text still stands, and does not revert to the old value while that field stays
    focused. Same for an answer save. Conflict path unchanged: edit the same field on disk between opening
    the editor and saving → the "changed on disk" toast still wins and the story shows the disk value.

Pre-v2 board behaviors (read-only render + live refresh, edit/gates/merge toasts, sidebar badge,
loop spawn/recycle/stop, icon rendering in light/dark themes) still require the same F5 walkthrough
and likewise cannot be verified headless.

29. **Context-usage bar + threshold restart (t-2b89; default 35 since t-2047):** with
    `loopBoard.contextLimit.percent` UNSET (its `35` default), start a loop from the sidebar ▶ and
    let it take a turn → its bar paints orange from the 35% mark to its right edge, hovering it reads `restart at 35%`.
    Now set `loopBoard.contextLimit.percent` to `0`, start a loop from the sidebar ▶ and let it take
    a turn — within ~30 s its row grows
    a thin bar plus `ctx <n>k / <window>k · <n>%` under the label, and the number climbs as the
    conversation grows. Nothing restarts. Stop the loop → the bar disappears entirely (no "0%"
    row). BOTH numbers must match what that loop's own status line reports: a 5-series model reads
    `/ 1000k` with NO `[1m]` suffix configured, and the used figure tracks the loop's last turn
    rather than the one before it. Set `loopBoard.models.opus.model` to an older 200k model (e.g.
    `claude-sonnet-4-5`), restart that loop with ♻, and the label reads `/ 200k`. At `0`
    the bar has NO orange section. Set `loopBoard.contextLimit.percent` to e.g. `80` and the bar
    paints orange from the 80% mark to its right edge, hovering it reads `restart at 80%` (or
    `/clear at 80%` when `loopBoard.contextLimit.action` is `clear`); the blue fill paints OVER that
    zone as usage crosses into it, and the whole bar reverts to plain when the setting goes back to
    `0`. Then set `loopBoard.contextLimit.percent` to a value just under the running
    loop's current percentage: with NOTHING In Progress, that loop is restarted (or `/clear`ed when
    `loopBoard.contextLimit.action` is `clear`) within one poll, once — it must not restart again on
    the following polls. Repeat while that model owns the In-Progress task: the row instead reads
    `· restart waiting for task` and the terminal is left alone until the task leaves In Progress,
    at which point the restart fires. With `loopBoard.debug: info`, `.loopboard/debug.log` carries
    `context-trip`, then either `context-fire` or `context-defer` + a later `context-fire`, plus
    `context-clear` when you restart that loop by hand first. A workspace with no `claude` session
    running (or `CLAUDE_CONFIG_DIR` pointed at an empty directory) shows no bar and logs nothing but
    `verbose` reads — never an error popup.
30. **Batched answer saves (t-5e6d):** open a New story with three questions and unfold **Open questions**.
    Answer the first and Save → the row collapses with an amber rail and a `held` tag, the count reads `1 / 3 answered`
    with a tooltip saying answers are held until all three are filled, and `.loopboard/TODO.md` is
    UNCHANGED on disk (with `loopBoard.debug: verbose`, no `patch` line and no
    nudge). Same for the second. Answer the third → exactly ONE `patch … answers … applied`
    line appears, all three answers are in the index, and the groomer loop is nudged once. Repeat
    using **Save All** and clicking a suggestion: same result. Hide the panel and
    re-open it (and **Developer: Reload Webviews**) with two answers held: they are still shown as
    held; close the window and they are gone. Conflict path: hold two answers, edit one of that
    story's `answer:` lines directly in `TODO.md`, then answer the last question — the
    "changed on disk" toast fires, nothing partial is written, and the held answers stay in the
    story so you can save again. Re-groom path: hold an answer, then change that question's TEXT in
    `TODO.md`: the next refresh moves the held answer into the panel's rescued-answer block with an
    info toast naming the story (t-5831: no longer dropped; walkthrough in item 56). Repeat
    the first walkthrough on a **Feedback** story: identical batching, with the tooltip wording of
    item 80.

    Review round 2 (t-5e6d): on a story with one answer already on disk and one blank, **edit the
    answered question** and Save → the row stays held with the new text and, after the next board
    refresh, still shows YOUR text (it must not revert to the old on-disk answer). **Clear** an
    answered question to blank and Save → the blank is written straight through (`patch … answer
    … applied`), the count drops and the retraction survives a refresh. On a fully answered
    story, edit two answers and press **Save All** → exactly ONE `answers` patch, carrying both new
    values (not one stale). Save an answer containing a **newline** as the last blank → the flush
    succeeds with the newline folded to a space; no "Task changed on disk" toast. Finally, save a
    row whose value equals what is already on disk as the last blank → no patch is posted and the
    `held` tag disappears immediately rather than sticking.

    Rail colour after a landed answer (t-c4d1): item 52, steps **F7**-**F10**.

31. **Toasts hold while hovered or focused (t-7905):** trigger a board toast — arm a schedule from
    a sidebar row (success, 4 s) or force a "changed on disk" conflict by editing a field in
    `TODO.md` while editing the same field in the opened story (warning, 8 s). Leave the pointer OFF it →
    it still disappears at its usual 4 s / 8 s. Trigger another and **hover** it: it stays on
    screen for as long as you hover, well past 8 s (try ~30 s). Move the pointer away → it goes
    within ~1 s and does NOT sit for a further 4 s / 8 s. Trigger one and move the pointer away
    BEFORE its duration elapses → it still disappears at its original time, not later. **Tab**
    onto the toast's ✕ (or its action button, e.g. the conflict toast's) and hold focus there past
    the duration → it stays; Tab away or click elsewhere → it goes within ~1 s. While hovering a
    toast, cause a board refresh (edit `TODO.md` from the editor, or let a loop write) → the toast
    is not dismissed early by the repaint and is not stuck afterwards: releasing the hover still
    dismisses it within ~1 s. ✕ and the action button still work immediately during a hold.

    Review round 2 (t-7905). **Focus leaving the webview must release the hold:** Tab onto a
    toast's ✕, then click into an editor tab or a terminal WITHOUT tabbing away first (so the
    button is still `document.activeElement` in the blurred webview) → the toast dismisses within
    ~1 s of the click, it does NOT hang on screen indefinitely. Click back into the board and
    confirm no stale toast is left over. **Focus survives a refresh mid-hold:** Tab onto a toast's
    ✕ and, while holding focus there past the toast's 4 s / 8 s duration, cause a board refresh
    (edit `TODO.md` from the editor, or let a loop write) → the toast is still on screen, focus is
    still on its ✕ (Enter dismisses it), and it does not vanish on the next tick; Tab away
    afterwards → it goes within ~1 s. Repeat with focus on a conflict toast's **Review** action
    button — focus must land back on that button, not on the ✕.
32. **Stale-session guard after a restart (t-c7a2):** the pure decision (`isStaleSession`) is unit
    tested in `test/context.test.js`, but the controller wiring — the three remember paths and the
    `continue` in `pollContextOnce` — imports `vscode` and cannot reach the Docker suite, so it is
    verified here only. Set `loopBoard.debug: verbose` and watch `.loopboard/debug.log`.

    **Context-triggered restart, no In-Progress task:** set `loopBoard.contextLimit.percent` just
    under a running loop's current usage. Expect **exactly one** `context-fire` / `loop-recycle`
    pair — never the storm of consecutive `loop-recycle` lines this fixes. The `context-fire` line
    names the ended session (`— ended session <id>`). The polls that follow log `context-stale` for
    that same id, the sidebar row shows **no context bar at all** (not a stale number), and once
    the new session writes its file a fresh `context-read` appears with a **different** id and the
    bar restarts from that session's real, small number.

    **Manual ♻ while the slot owns the In-Progress task:** with the loop above the threshold, click
    ♻. Expect `context-clear … — ended session <id>` and **no** `context-defer`, no
    `restart waiting for task` on the row, and no bar until the new session reads. At the next idle
    edge the fresh session is **not** recycled.

    **Repeat with `loopBoard.contextLimit.action: clear`** — same expectations via
    `terminals.clearSession` (there is no terminal close/open event on this path, so it exercises
    the `fireContextRestart` remember step rather than `clearContextTrip`'s).

    **A loop that never tripped:** with the threshold well ABOVE a running loop's usage (e.g. 50
    with the loop at 41%), click ♻ → the row must show no bar until the new session reads. Before
    this change `clearContextTrip` returned early for an untripped loop and the 41% stayed on
    screen for a session that no longer existed.

    **Hysteresis unchanged:** a session that legitimately sits above the threshold still trips
    once, and re-arms when it comes back down past the band.

    **Correction (t-24da):** the id guard alone is NOT sufficient: a leftover session file of
    another spawn of the same slot defeated it. Since t-24da the reader only measures the session
    of the current spawn's `--name` (`pickPointer`); the guard still covers `/clear` and a poll
    before the close event. The leftover case is item 75.
33. **Each box folds on its own (t-aee3, amended by t-24da and t-bad9):** the rules are pinned by
    `test/board-section-folds.test.js` and `test/board-story-boxes.test.js`; the look and the real clicks
    are checked here. Open a **New** story that has open questions.

    **Default (t-bad9):** with no saved state every box of an opened story is folded,
    **Open questions** too, each with a chevron in its head.

    **Independent fold:** click anywhere on the Description head → only that box unfolds; the questions
    and the rest of the story are untouched. Same for the Open questions head: folded, it
    keeps title, `N / M answered`, the progress meter and the `re-groom pending` badge when it
    applies; the rows and **Save All** go, and the head keeps no dangling divider.

    **Folded preview:** the folded Description head shows the first line of the description
    beside the label, on one ellipsised line with markdown markers stripped: a heading, list
    bullet or `[link](path)` renders as its plain text, never as markup. A groomed story without a
    description shows the head with "Not written yet" and nothing to unfold. Unfolding removes the preview.

    **Persistence:** fold or unfold one box, then (a) let a loop write to the tracker so the
    board refreshes, (b) switch to another view in the activity bar and back, and (c) reload the
    window: the fold survives all three. A fold belongs to that one story, in whatever phase it is.

    **Fold keeps, never saves (t-4877):** type an answer without saving, fold the questions and
    unfold them → the text is still there and nothing was written. The same with typed feedback; its
    folded head reads "Not saved" with the text.

34. **Picks commit at once (t-bbad):** the echo + repaint is webview-only
    (`media/board.js`), so alongside the source-text guard `test/board-patch-echo.test.js` this
    checklist is the acceptance path. Open a `groomer: none` draft, unfold **Models** and pick a real
    groomer → the `on hold — not groomed` badge, the `On hold` line of the small card and the summary in
    the Models head change in the same frame, before any outside click, and `TODO.md` shows the new
    `groomer:`. Without clicking out, pick a THIRD value → it lands on disk with no "Task changed on disk"
    toast. Without clicking out, pick the ORIGINAL value back → disk returns to it. After each pick the
    select shows the picked value and still has focus. Repeat the same steps with **Work with**, on a draft
    and in a groomed story.

    **Keyboard:** focus a select and arrow through the options without opening it → every step
    lands and focus never leaves the select.

    **Open dropdown survives a loop write:** open a dropdown and leave it open while a loop writes
    `TODO.md` → the dropdown is NOT torn down.

    **Conflict snaps back without a click-out:** edit `model:` for that task in `TODO.md` by hand,
    then pick a different model in the story without clicking out → the "Task changed on disk"
    toast appears AND the select snaps back to the on-disk value immediately.

    **Title editors:** edit a story's title and Save, and edit a draft's text and Save → the new text
    paints immediately in the panel and on the small card, with no flash of the old title.

    **Unchanged surfaces:** New Story form: unfold **Models**, pick a groomer and a worker model, Save
    Draft → the new draft carries both. Sidebar: right-click ▶/♻/■, click presets and toggle
    Repeat/Force → each reflects immediately.

35. **Delegated-work mode rides the spawn prompt (t-e3c3):** SUPERSEDED by t-0e99 (item 71):
    delegation is always on and no phrase rides the prompt; the steps below describe the removed
    `loopBoard.delegateWork` / `loopBoard.delegateReview` settings. `buildLoopCommand` and the template
    clause are unit-tested; what only F5 can show is the real terminal line. With both delegation
    settings UNSET (their t-2047 defaults: delegate work on, review off), start a loop
    → the pasted `/loop` line reads `… running as model <slot> with a grooming concurrency cap of
    <n>. Open .loopboard/LOOP.md, …` and ends with `Delegate work to subagents without review.`
    — no effort text (t-cffc: effort is the `--effort <level>` flag on the spawn line, item 47).
    Set `loopBoard.delegateReview` to `true`, restart the loop with ♻ → the line now ends with
    `Delegate work to subagents.`; then set `loopBoard.delegateWork` to `false` and ♻ again → the
    line ends at `…follow them exactly for this and every pass.` with no `Delegate work` text at
    all. Flipping either setting
    WITHOUT ♻ changes nothing in the running terminal (spawn-frozen, like the interval). With
    `loopBoard.debug` at `info`, each spawn logs one `loop-spawn` line naming `delegate on|off,
    review on|off`. Press **Synchronise Templates** (settings-page header) on a workspace whose `LOOP.md` predates this
    change → its Automation fence gains the `DELEGATED-WORK MODE` clause, contains no `gh pr merge`
    anywhere and names the never-merge rule (`NEVER merge a PR — merging is the HUMAN's action
    alone`), and the custom-rules section is untouched.


36. **Unique per-spawn session `--name` (t-x1t1):** the suffix generator, the prefix match and the
    spawn line are unit-tested (`test/context.test.js`); what only F5 can show is a real terminal
    against the global `~/.claude/sessions/` registry. **Two windows:** open a second VSCode window
    on a different workspace that also runs LoopBoard, start the SAME slot's loop in both, then
    inspect both `~/.claude/sessions/<pid>.json` — each `name` reads `loopboard-<slot>-<4 hex>`,
    the two suffixes differ, and BOTH carry `nameSource: "user"` (never `"collision"`, and never a
    `<word>-<word>` tail). Both sidebar rows show their context bar; before this change the window
    that booted second had no bar for its whole session. **Recycle:** press ♻ on a running loop,
    wait past the boot delay → the new process's session file again has `nameSource: "user"` with a
    DIFFERENT suffix from the one it just replaced, and the bar reappears on the new session rather
    than staying dark. **Rescue path:** a session that did collide (an older build, or one started
    before this fix) is still resolved — its `loopboard-<slot>-<word>-<word>` name matches the same
    prefix, so its bar renders.
    **Correction (t-24da):** the prefix match plus the t-c7a2 id guard are not sufficient once a
    third session file of the slot exists; the spawn name is now remembered and only its own
    session (exact name, or that name with a `-` tail) is measured. A terminal revived across a
    window reload has no remembered name and still uses the prefix match. See item 75.

37. **LoopBoard's own settings page (t-sgrp):** t-0e99 changed this page: the first section is
    *Orchestrator & Models* and its grid is the Orchestrator block plus the Models table (item 71);
    the delegation rows, the six-column slot grid and the `delegateWork.review` rename steps below
    describe settings that no longer exist. The manifest→form model, the grid's validation and
    the manifest invariants are unit-tested (`test/settingsform.test.js`,
    `test/settingsgrid.test.js`, `test/manifest-settings.test.js`); what only F5 can show is the
    page itself, the config writes and the live listener.

    **Opens instead of the native editor:** click the sidebar's **Settings** row → a `LoopBoard
    Settings` editor tab opens (NOT VSCode's Settings editor). It shows three sections in order —
    *Models & Slots*, *Agent Setup*, *Board & Workspace* — with NO *Beta* section and no
    `experimental` chip anywhere (t-2047: the delegation rows graduated; *Delegate work* and
    *Delegate review* sit at the end of *Agent Setup*, after *Nudge loops*), and
    the two deprecated keys (`loopBoard.autoRecycle`, `loopBoard.clearSessionAfterTask`) appear
    nowhere on it. Descriptions render as markdown: backticks are code chips, `**bold**` is bold,
    nothing shows raw markers. Compare against `docs/mockups/t-sgrp-settings-page.html` — structure
    and feel should match; the footer there lists the deliberate departures.

    **Light and dark:** switch the colour theme (e.g. Default Dark Modern → Default Light Modern)
    with the page open → every label, input, switch and radio stays legible; nothing is a dark-only
    hard-coded colour.

    **Topic list, width-gated (untested in Docker — `media/` has no coverage beyond the syntax
    gate):** only the section→anchor slugs are unit-tested (`test/settingsform.test.js`); the list
    itself is CSS and a webview click handler. With the page open, make the editor group WIDE
    (≥ 1180px — drag the sidebar closed / maximise the window): a **Sections** list appears on the
    left, its three entries matching the page's headings one for one, in the same order, with no
    Beta entry and no `experimental` chip. Click each entry → the page scrolls to that
    heading. Scroll down → the list stays put (sticky). Now NARROW the group (split the editor, or
    open the sidebar and Panel): below 1180px the list is GONE — no hamburger, no leftover gap, and
    the content column is centred exactly as it was before this was added. Do the whole check once
    in a dark theme and once in a light one: the list's text and hover are theme colours, so both
    must stay legible. There is deliberately NO active-section highlight — no entry is ever marked
    while you scroll.

    **Modified marker + reset:** change *Loop interval* to `2m` → a dot appears next to the label
    and **Reset** appears. Check `settings.json` (user, not workspace): `"loopBoard.loopInterval":
    "2m"` is in your USER settings file. Click **Reset** → the key disappears from user settings,
    the field returns to `5m`, the dot and Reset go away.

    **The grid:** all six columns edit in place. The two radio columns are headed on TWO LINES —
    a smaller `default` sitting directly above `worker` / `groomer` — because a radio there picks the
    *default* worker, not a slot that is *a* worker (untested in Docker: it is `media/settings.js` +
    `.css`). Check the layout held: the header row is one line taller, the six columns sit exactly
    where they did, `--model` is not squeezed, and the table does not scroll sideways — at a normal
    width, at >1180px with the topic list showing, and in a narrow side-by-side editor. With a screen
    reader, the radio still announces *"Opus is the default worker"*, matching the header. The caption
    reads *Which slots exist, who they spawn, and how hard they think — the radios pick who takes a
    task that names no model or groomer of its own.*
    Toggle *Fable* off → its row fades and it vanishes
    from the sidebar's Loops overview and the board's model selects. Click the *worker* radio on
    another row → the previous one clears (single choice). Now try to turn OFF the slot that is the
    default worker → the write is REFUSED with a reason naming it, and the toggle snaps back; same
    for the default groomer, and same in reverse (making an OFF slot the default worker is refused).
    Type `opus; rm -rf /` into a `--model` field → it turns red as you type and, on blur, is refused
    with the reason shown and the field restored. Type `opus[1m]` → accepted. Set *groomers* to `0`
    → it is clamped to `1`. The header hint reads `⟳ model · effort · groomers apply on the next loop
    start (▶) or restart (♻)` — confirm it is true: with a loop running, change its effort, then ♻,
    and check the spawn line carries the NEW `--effort <level>` while the pre-♻ terminal did not.

    **The "applies on" marker (untested in Docker — the marker itself is `media/settings.js` + CSS;
    only the classification, the wording and the manifest sentence are unit-tested in
    `test/manifest-settings.test.js` / `test/settingsform.test.js`):** exactly FOUR generic rows
    carry a `⟳ Applies on the next loop start (▶) or restart (♻)` line directly under their
    description — *Permission mode*, *Loop interval*, and both delegation rows in *Agent Setup*
    (*Delegate work*, *Delegate review*) — plus the model grid's header note, which says the same thing for `--model`,
    `effort` and `groomers`. EVERY other row has nothing there: *After a task*, *Context limit —
    percent/action*, *Nudge loops*, *Max attachment size MB*, *Auto sync templates*, *Debug* and the
    grid's `on` / `default worker` / `default groomer` columns show no marker at all, and there is no
    "applies immediately" chip anywhere. Read the marked rows and the grid note side by side: the
    wording must be identical, not two phrasings of the same fact. In a light and a dark theme the
    marker stays legible and stays QUIET — description colour, one size down, never a coloured badge.
    Then check the fact itself end to end: with a loop running, change *Permission mode*, look at the
    running terminal's command line (unchanged), press ♻, and confirm the new `--permission-mode`
    rides the fresh spawn. Finally open **Open in VSCode Settings**: the native editor cannot draw
    the marker, so those same settings must end their description with
    `Applies on the next loop start (▶) or restart (♻): a running loop keeps what it was spawned
    with.` — and no other setting may say anything of the kind.

    **The fact is stated ONCE per surface (untested in Docker — `stripAppliesSentence` and the
    "no drawn control repeats it" assertion are unit-tested in `test/settingsform.test.js`, but what
    is PAINTED is `media/settings.js`):** on LoopBoard's own page, read each of the four marked rows
    top to bottom. The description must END on its own last sentence and must NOT also read
    `… Applies on the next loop start (▶) or restart (♻): a running loop keeps what it was spawned
    with.` immediately above the `⟳` marker saying the same thing. Check *Delegate review*
    especially — before this fix it printed the fact twice, sentence then marker. The native editor
    is the opposite check and is above: there the sentence must still be present, because that
    surface cannot draw the marker. The grid's header note is one line and was already correct;
    confirm it has no duplicate sentence either.

    **The renamed delegation key (untested in Docker — only the manifest invariant is):** the review
    toggle is `loopBoard.delegateReview`, NOT `loopBoard.delegateWork.review`, which VSCode could
    never honour (it logged `Ignoring loopBoard.delegateWork.review as loopBoard.delegateWork is
    true` and used the default). Put BOTH keys in your user `settings.json` with
    `"loopBoard.delegateWork": true`, `"loopBoard.delegateReview": false` and
    `"loopBoard.delegateWork.review": true` → the VSCode log shows NO `Conflict in settings file`
    line for `loopBoard.delegateReview` (the stale third key is simply an unknown setting now), the
    page's *Delegate review* toggle reads OFF, and ♻ spawns a `/loop …` line ending in `Delegate
    work to subagents without review.` — i.e. the configured value actually reaches the prompt.
    Then turn *Delegate work* off on the page → the *Delegate review* row greys out (the dependency
    is declared in the manifest as `loopBoardDependsOn`, no longer inferred from the key name) —
    still true after t-2047 moved both rows into *Agent Setup*, where both still carry the ⟳ marker.

    **“Migrate Config” — stale settings (untested in Docker — only the PLAN is:
    `test/settingsmigrate.test.js` covers every rule, conflict, orphan and blind-removal case plus
    the per-row `actionWrites`; the button, the preview panel, the per-row buttons and the actual
    `update()` calls are `media/settings.js` + `controller.ts`, which have no Docker coverage).**
    Back up your user `settings.json` first — this writes to it. Throughout: **every listed row
    carries its own button** — there is no row that only tells you to go and fix something by hand.

    *Nothing to do:* with no stale keys set, click **Migrate Config** (left of *Open in VSCode
    Settings*) → a panel says **Nothing to migrate**, and `settings.json` is byte-identical
    afterwards. No dialog, no empty list, no write.

    *Deprecated pair (SUPERSEDED by t-0e99 FB13: the three keys are now plain removals, item 71):* put `"loopBoard.autoRecycle": true` and `"loopBoard.clearSessionAfterTask":
    true` in user settings, remove `loopBoard.afterTask`, click **Migrate Config** → the panel lists
    exactly two lines: `MIGRATE loopBoard.autoRecycle = true — set loopBoard.afterTask to "recycle",
    then remove this key.` and `REMOVE loopBoard.clearSessionAfterTask = true — … loopBoard.
    autoRecycle is what decides loopBoard.afterTask …`. **Nothing has changed yet** — check
    `settings.json` at this point and confirm it is untouched. Click **Cancel** → still untouched.
    Click **Migrate Config** again, then **Apply all 3 changes** → `settings.json` now has
    `"loopBoard.afterTask": "recycle"` and neither boolean, the page's *After a task* row reads
    `recycle` without a reload, and the panel reports `Applied 3 changes`. The behaviour must not
    have changed: finish a task with a loop running and confirm the terminal is recycled exactly as
    it was before the migration.

    *Destination already set → conflict:* set `"loopBoard.afterTask": "none"` AND
    `"loopBoard.autoRecycle": true` → the panel shows one `CONFLICT` line naming both and saying
    `left out of Apply — loopBoard.afterTask is already set to "none"`, with **no bulk Apply button**
    (a conflict contributes nothing to one, and one row does not earn a bulk button). `settings.json`
    is unchanged. This is the assertion that matters most: a hand-set key is never overwritten.
    The row does carry its own **Remove old** button — click it → `loopBoard.autoRecycle` is gone and
    `"loopBoard.afterTask": "none"` is **still there, unchanged**. That button must never overwrite
    the destination.

    *Orphan:* add `"loopBoard.customRules": ["x"]` (a real key this extension dropped in t-4a04) →
    it is listed as `REMOVE … LoopBoard has no setting by this name`. Apply → it is gone. Now add
    `"loopBoard.defaultModel": "sonnet"` (undeclared but still honoured by `readDefaultModel`) and
    `"loopBoard.models": {"opus": {"enabled": false}}` (the legacy container form) → **neither is
    listed**, and after an Apply of anything else both are still in `settings.json`. Removing either
    would silently change which model spawns.

    *Renamed key while it is readable:* with `loopBoard.delegateWork` NOT set, add
    `"loopBoard.delegateWork.review": false` → it is listed as `MIGRATE … set
    loopBoard.delegateReview to false`. Click the row's own **Migrate** button →
    `loopBoard.delegateReview: false` is in `settings.json`, the old key is gone, and the
    *Delegate review* toggle (in *Agent Setup*) reads OFF.

    *The key that cannot be read but CAN be removed — the blind removal (untested in Docker: the
    plan is, `test/settingsmigrate.test.js` pins that the sweep names the child key ALONE and that it
    never reaches `plan.writes`; the disclosure, its open state and the `update()` that carries it out
    are `media/settings.{js,css}` + `controller.ts`).* This is the step that proves VSCode's
    read/write asymmetry, so do it exactly:
    1. Put BOTH `"loopBoard.delegateWork": true` and `"loopBoard.delegateWork.review": true` in your
       user `settings.json` by hand. The VSCode log shows `Ignoring loopBoard.delegateWork.review as
       loopBoard.delegateWork is true` — the key is genuinely unreadable.
    2. Click **Migrate Config** → the panel says **Nothing to migrate** and *nothing else that reads
       as an outstanding item*: no `REMOVE?` row, no *Removed …, if it was there* sentence. The only
       other thing on it is a quiet, COLLAPSED disclosure reading *Legacy keys this page cannot read
       (1)*, description-coloured and normal weight. There must be NO advisory telling you to edit
       JSON yourself, and no *Mark as done*.
    3. Click the disclosure open → a short explanation, then one `REMOVE?` row for
       `loopBoard.delegateWork.review` with its own **Remove** button. Nothing has been written yet —
       check `settings.json` and confirm both keys are still there. **Opening the Migrate Config
       panel must never sweep on its own.**
    4. Click **Remove** → the confirmation `Removed loopBoard.delegateWork.review from your user
       settings, if it was there.` appears **inside the disclosure**, which stays OPEN, and the
       headline outside it still just reads *Nothing to migrate*. **Open `settings.json` and confirm:
       the `"loopBoard.delegateWork.review"` line is gone AND `"loopBoard.delegateWork": true` is
       still there, untouched.** That second half is the whole risk — a dotted key is one literal
       property name, never a path, so the removal must not reach into the parent.
    5. Close the panel and click **Migrate Config** again → the disclosure is back and COLLAPSED, and
       the default view is a bare *Nothing to migrate*. The row inside it is listed again; that is
       correct and no longer visible noise, because the API still cannot read the key. Pressing
       **Remove** on an already-clean config is a byte-identical no-op — confirm by copying
       `settings.json`, opening the disclosure, clicking **Remove**, and diffing. Identical, no
       reformat.
    6. Now remove `"loopBoard.delegateWork"` too → **Migrate Config** shows **Nothing to migrate**
       with *no disclosure at all* (nothing shadows the key any more).
    7. With a real finding present as well — add `"loopBoard.autoRecycle": true` — the review list
       shows ONLY the `MIGRATE` row and the button reads **Apply all 2 changes** (destination + its
       removal). The blind removal is NOT in that count and is NOT in that list; it is still down in
       the collapsed disclosure, independent of the findings above it.

    *The acknowledgement is gone:* an earlier build stored a `loopboard.settingsMigrate.acknowledged`
    key in the extension's `globalState`. Nothing reads it now, and activation deletes it. With
    `loopBoard.debug: info`, the FIRST window reload after installing this build writes one `info
    settings-migrate-ack-dropped` line to `.loopboard/debug.log` if you ever pressed the old *Mark as
    done*; every later reload writes none. There is no *Mark as done* button anywhere on the page.

    *Known read-only blind spots (check, but a miss here is expected, not a bug):* run the orphan
    step again on a NON-DEFAULT VSCode profile, and again in a Remote/WSL/Container window. In
    either case an orphan may not be listed — application-scoped settings are re-read through a
    scope-filtered model off the default profile, and a remote window parses local user settings
    under `LOCAL_MACHINE_SCOPES`; an unregistered key has no scope to survive that filter. The
    required outcome is that it is silently NOT listed. If it is ever listed with the wrong value,
    or anything is written that the preview did not name, that IS a bug.

    *Debug trace:* with `loopBoard.debug: verbose`, one **Migrate Config** click then an Apply
    writes to `.loopboard/debug.log`: a `verbose settings-migrate-scan` line listing each key and
    its planned kind, an `info settings-migrate-preview` line, an `info settings-migrate-choice`
    line, and one `info settings-migrate-write` line **per key** naming the key, whether it is a set
    or a remove, and the value. A per-row button logs the same `choice` + `write` pair for that one
    key, and a blind removal's write line reads `remove if present (unreadable here)` — it must NOT
    claim the key was there, because the host cannot know. With `loopBoard.debug: off` none appear.

    *Light and dark:* the panel's tags, list rules, the Apply button and the *Legacy keys* disclosure
    (collapsed summary, its hover state, its keyboard focus ring, and the rule above it when open)
    must be legible in both themes — it uses only `var(--vscode-*)` colours. Tab to the summary and
    press Enter: it must toggle with a visible focus ring.

    **Live sync, and the listener dying with the page:** with the page open, hand-edit
    `loopBoard.debug` in your user `settings.json` → the page repaints without a reload. Do the same
    while a text field is focused → the repaint is deferred until you blur (your caret is not
    stolen). Then click **Open in VSCode Settings** → the native `@ext:SinnConsulting.loopboard-todo`
    view opens; change a value there → LoopBoard's page repaints too. Close the LoopBoard Settings
    tab and hand-edit `settings.json` again → with `loopBoard.debug: verbose`, `.loopboard/debug.log`
    records NO `settings-config-change` line (the listener was disposed with the panel).

    **The sidebar follows a config change too (untested in Docker — `controller.ts` has no Docker
    coverage):** the config listener repaints the board and sidebar as well as the page
    (`refresh('config-change')`). With the LoopBoard Settings tab open side by side with the
    sidebar: in the grid, toggle an enabled slot (e.g. *Fable*) OFF → its row disappears from the
    sidebar's **Loops** overview IMMEDIATELY, with no click on the board, no `.loopboard/` edit and
    no terminal action in between; toggle it back on → the row returns. Click the *worker* radio on
    a different slot → the board's default-worker mark follows on the same beat. Then, still with
    the page open, hand-edit `loopBoard.defaultWorkerModel` in your user `settings.json` → the
    sidebar and board update without touching either surface. With `loopBoard.debug: verbose`,
    `.loopboard/debug.log` shows an `info settings-config-change` line followed by a
    `verbose refresh config-change` line for each of those changes. Closing the page disposes the
    listener, so after that a `settings.json` edit updates NEITHER surface until the next refresh —
    that is the documented no-permanent-listener design, not a regression.

    **Scope is enforced:** put `"loopBoard.permissionMode": "bypassPermissions"` into a workspace's
    `.vscode/settings.json` → VSCode marks it as not applicable in this scope, the settings page
    still shows the user value, and a spawned loop's `--permission-mode` is the USER value. This is
    the security-relevant assertion of the whole story.

    **`@tag:experimental` (unverified here):** since t-2047 no shipped key is Beta, so search
    `@tag:experimental` in VSCode's Settings editor → no LoopBoard key is listed. Re-run the
    original check (extension-contributed keys picked up by the tag) the next time a key enters a
    Beta section. If they are NOT, the tag is inert rather than wrong — drop it and keep the
    section heading and the `**Beta —**` sentence, which carry the status on their own.

38. **The six picks in the Models box (t-eb64, t-bad9):** webview-only (`media/board.js`),
    guarded by a source-text pin in `test/board-patch-echo.test.js`; this checklist is the acceptance
    path. Open a groomed **New** story and unfold its **Models** box: six picks, Groom with, Work with
    and Review with, each with its effort. Pick another groomer → `TODO.md` shows `- groomer: <model>`
    on that entry, no other entry changes, and the picks and the summary in the Models head repaint at
    once. Pick `On hold` → `groomer: none`, the `on hold` badge in the panel and `On hold` on the small
    card; pick a real groomer → both clear. Pick `default (<model>)` → that entry's line disappears with
    no conflict toast. The same six picks are there in every phase but Done and on a draft; the small
    cards show none, and focus stays on a select after a pick.

39. **Live subagents block a loop restart + the Agents section (t-sbag):** host + webview only
    (`src/contextreader.ts`, `src/controller.ts`, `media/sidebar.{js,css}`); the pure half is
    `test/subagents.test.js`, this checklist is the acceptance path. Set `loopBoard.debug: verbose`
    first — `.loopboard/debug.log` is where every assertion below is confirmed.

    **The section fills and empties:** start a loop and give it work that delegates (a grooming
    draft is the easy case — grooming never sets `phase: inprogress`, which is the whole point).
    Within one poll (30 s) an **Agents** section appears below **Loops** and **In Progress**, hidden until
    then: one row per live subagent (row shape: item 71; just
    the description for a `general-purpose` agent with a description, t-716f) with a ticking duration,
    the long label held still and ending in `…` by default; with `loopBoard.sidebarMarquee` on
    (t-9a29, item 45) it marquee-scrolls with the same animation the In-Progress title uses (and
    stops under `prefers-reduced-motion`). Nested agents (`spawnDepth > 1`) appear as flat rows,
    never grouped. Nothing in a row is clickable. When the agents finish, the rows disappear and the
    whole section goes with them. `debug.log` shows an `agents-read <slot> N live: …` line per poll.

    **The duration is the CURRENT stretch** (human-observed defect, PR #157): while an agent runs,
    its row's duration tracks the elapsed time in that agent's own terminal status line. Then send
    that agent a follow-up message so it resumes (delegated-work mode does this constantly) → the
    row restarts from the resume, NOT from the original spawn; a row reading `14m` for an agent
    59 s into its resumed stretch is the bug this replaced. An agent that was never resumed still
    counts from its spawn.

    **A quiet agent is not dropped:** `AGENT_STALE_MS` is 60 minutes and the cut is on the agent
    transcript's mtime, so an agent blocked on one long operation (a Docker image build, a slow
    suite) is NOT dropped at 30 minutes and no held restart kills it mid-work. Past the hour the
    drop is deliberate and explicable: `debug.log` carries
    `agents-stale <slot> agent <id> — silent for over 60m (no finish marker, dropped for silence — a
    held restart may now fire)`, and the restart that follows is the documented backstop against a
    killed session's leftover metas, not a mystery.

    **The ♻ tooltip warns but the click still restarts:** while an agent is live, hover ♻ → the
    tooltip reads `Restart with fresh context — N subagents still running (right-click to
    schedule)` and names each agent on its own line. Click it → the loop restarts IMMEDIATELY, as
    before. The manual button never refuses.

    **A scheduled restart holds:** with a groom subagent running and NOTHING In Progress,
    right-click ♻ → schedule a 1-minute restart with `Force` OFF. At the minute the loop does NOT
    restart; the row shows `restart waiting for task` and `debug.log` records
    `restart-defer <slot> — 1 live subagent: <agentType> · <description>, waiting for idle`. Let the
    agent finish → the restart fires on the next poll after the section empties (`restart-fire`),
    with no `.loopboard/` write in between — a finishing subagent touches no tracker file, so this
    is the poll-driven idle edge, not a board refresh. Re-run with `Force` ON: the modal's detail
    now says subagents are killed too, and the restart fires on time over the live agent.

    **afterTask holds the same way:** set `loopBoard.afterTask` to `recycle`, let a worker finish a
    task while one of its subagents is still running → no recycle at the idle edge, an
    `aftertask-defer` line naming the agent, and the recycle fires once the agent is gone
    (`auto-recycle <slot> (held for a live subagent)`). Same with `clear`.

    **A hold never becomes a second restart, and never becomes a start** (PR #157 review). The
    decision itself is pure and covered by `resolveHeldAfterTask` in `test/model.test.js`; the
    wiring that feeds it is host-only, so check all four paths with `afterTask: recycle` and a hold
    recorded (worker finishes while one of its subagents is still running):
    - Click **■** → the loop stops and STAYS stopped. No terminal reappears 400 ms later, and
      `debug.log` shows `aftertask-cancel <slot> (loop stopped)` (or
      `(loop is not running)` from the next poll) and no `auto-recycle`.
    - Click **♻** → exactly ONE restart. `aftertask-cancel <slot> (manual restart)`, and no second
      `loop-recycle` in the log afterwards.
    - Let the loop claim another task and finish it with no agent live → exactly ONE recycle
      (`auto-recycle` followed by `aftertask-cancel <slot> (auto-recycle)`), not two.
    - Close the loop's terminal from VSCode's terminal panel while the hold is pending → the hold is
      swallowed, `aftertask-skip <slot> — loop is not running, nothing to restart` at worst; no loop
      is started. Repeat the same four with `afterTask: clear` — a `clear-session` line must never
      appear for a slot with no terminal.

    **Degradation:** stop the loop → the section's rows for that slot vanish at once. With no
    readable session (rename `~/.claude/sessions/` briefly) the log shows
    `agents-read <slot> — could not read this session's subagents` and NOTHING is held back — an
    unreadable path must never block a restart, and must never look like a confident "idle" either.

40. **An opened draft (t-720f, replaced by t-bad9):** webview-only (`media/board.js` `renderDraft`); the
    source-text pin is `test/board-patch-echo.test.js`, the boxes are pinned by
    `test/board-story-boxes.test.js`. Open a **draft**: the panel shows its text, then one chip row (Draft
    badge, id, on-hold badge, `added <date>`, dependencies, tags), then the boxes **Models**, Open questions
    (when it has some), Feedback, a gap, Description and Attachments (when it has some), all folded. Pick
    another groomer in **Models** → `TODO.md` shows `- groomer: <model>` on that draft's entry and the box
    repaints on pick; pick `On hold` → `groomer: none` and the `on hold — not groomed` badge appears. Pick
    another model under `Work with` → `model:` is written to the same entry. Click the draft text → the
    inline editor opens in its place at the top, and saving still rewrites the title.

41. **Problem / Description / Goals / Approach in the opened story (t-2191, t-24da, t-bad9):** read-only
    boxes without editors, placeholders or ＋ Attach (item 73). The storage half is covered by the Docker
    suite; what the webview draws is checked here.
    - In a groomed story of any active phase the four boxes stand in file order, each with a chevron, a
      title, and (when folded) a one-line preview: the first non-empty line, markdown stripped, which for
      Goals is the first bullet. An empty one reads "Not written yet" and has nothing to unfold.
    - A click on a head folds and unfolds that box; the fold survives a panel hide/reveal
      (`vscode.setState`).
    - The search matches text that appears only in Problem or only in Goals.
    - **Done:** an opened archived story shows Delivered, Problem, Description, Goals and Approach read-only
      (only the sections that exist), each markdown-rendered with clickable links.
    - **No backfill:** an existing task file without Problem and Goals opens with "Not written yet" in both
      and its `TODO.md` entry untouched; a task file that already had a hand-written `## Problem` at the
      BOTTOM shows it in the Problem box and moves it to its canonical slot on the next save,
      with no "unparsed line" chip left in the story.
42. **A New/DRAFT task-file write nudges nobody (t-6cbf):** the predicate is covered by the Docker
    suite; what only an Extension Development Host shows is the terminal staying quiet and the
    `nudge-skip` line landing. With `loopBoard.nudgeLoops: true`, `loopBoard.debug: verbose` and a
    loop terminal running for the groomer model, edit a DRAFT's `tasks/<id>.md` by hand (add a
    `## Problem` paragraph, save) while its `- [ ] DRAFT:` line in `.loopboard/TODO.md` is left
    byte-identical → NOTHING is pasted into that terminal, and `.loopboard/debug.log` gains one
    `nudge-skip` line naming the task id, `groom`, and the task-file-only reason. Repeat on a
    groomed **New** task whose questions are all answered (append a `## Worklog` line to its task
    file) → same, with `regroom` as the reason. Then prove the negatives on the same running loop:
    edit that DRAFT's title in `.loopboard/TODO.md` → the nudge IS pasted (`nudge-route`, reason
    `groom`); and edit a **Backlog** task's description in its task file (t-24da: no longer from the
    board) → its worker loop is still nudged with `description edited`, exactly as item 10 describes.

43. **In Progress as its own sidebar section (t-87ac):** webview-only (`media/sidebar.js` render +
    `media/sidebar.css`), no payload change — `computeConcurrency` is untouched — so this checklist
    is the only acceptance path. With ONE task In Progress the sidebar shows, BETWEEN the Loops
    rows and the Agents section, an `IN PROGRESS` header in the same uppercase `.sb-label` style as
    `AGENTS`, then a single row reading `<Model> <Effort> <id>: <title>` (t-0e99, item 71): the model is the
    display name (`Opus`, not `opus`), and a task with NO `model:` line shows the **default**
    model's name, never a blank. The row lines up with the Agents rows below it (same 22px height,
    same 16px indent) and carries **NO pulsing dot and NO age/duration column**; the Agents rows
    keep their duration. Click the row → the board opens that story in the panel; the tooltip ends in
    `Click to open on the board`
    (t-9a29, item 45). Give the task a very long title → by default it holds still and ends
    in `…` with the id in front still readable; with `loopBoard.sidebarMarquee` on it
    marquee-scrolls; with **reduced motion**
    enabled in the OS it holds still instead. Move the task out
    of In Progress → the whole section including its `IN PROGRESS` header is gone (no "none" row,
    no empty header), exactly as Agents disappears with no live subagent. Put **two** tasks In
    Progress (Rule 2 breach) → **two** rows appear, one per task, each with its own owner model, and
    the ⚠ `limit breached` marker appears ONCE in the section header, not per row. With Backlog work
    queued behind them, the `Active Queue: …` hint row still renders once, underneath the rows and
    inside the new section.

44. **Question status on the small card and in the panel (t-4b75, amended by t-bad9):** the counting
    rule (`summarizeQuestions` in `media/board.js`) is evaluated from source and the wiring pinned by
    `test/question-status.test.js`. A **Feedback** story with 1 of 3 answers on disk → its small card
    reads `2 questions` with the yellow edge, and the opened story shows an amber `1 / 3 ANSWERED` chip
    right after the id chip whose tooltip says when the answers are folded in. Every answer filled but
    the questions still present → the card reads `Answers get folded in` without the edge, the panel
    shows an amber `RE-GROOM PENDING` chip. A story with no questions and every draft → no chip. With
    three blank questions, **Save** the first (held, not yet on disk, t-5e6d) → the card, the chip AND
    the panel's count change in the same instant, with no repaint (the focused textarea keeps its
    caret). Retract an on-disk answer (clear it, Save) → all three go back together.

45. **Sidebar marquee is opt-in; full text on hover (t-9a29):** the setting's manifest shape is
    pinned by `test/manifest-settings.test.js`; the truncation, the tooltip and the pause live only
    in `media/sidebar.{js,css}` (vanilla webview, no pure half), so this checklist is their only
    acceptance path. Put a task with a very long title In Progress and run a loop with a delegated
    subagent whose label overflows the sidebar. **Default (`loopBoard.sidebarMarquee` off):**
    nothing in the sidebar scrolls. The In Progress and the Agents label end in `…`, model, effort and id
    in front stay readable. Hover the In Progress row → the
    native tooltip shows the full `<Model> <Effort> <id>: <title>` on line 1 and `Click to open on the
    board` on line 2 (the same with the setting on, and for a short title that does not overflow); hover
    the Agents row → its full label. Click the In Progress row → the board still opens on that task.
    **Toggle on** from LoopBoard's own settings page (gear) → both rows start scrolling with no
    reload; hover a scrolling row → it pauses mid-scroll, move the pointer away → it resumes from
    there. Enable **reduced motion** in the OS → the rows hold still even with the setting on.
    **Toggle off** again → both stop and truncate with `…`, no reload.

46. **Templates auto-sync on activation; Sync button on the settings page (t-4dce):** the drift
    plan, the auto-sync decision, the popup wording, the re-plan fixpoint and the custom-section
    invariant are unit-tested (`test/sync.test.js`), the manifest shape and the `pulseTemplateSync`
    migration too; the activation wiring, the real popups and both webviews are host-only, so this
    item is their acceptance path. Set `loopBoard.debug` to `info` throughout.
    **Sidebar:** the Synchronise Templates row is gone (Help, Settings, New Story remain) and
    nothing in the sidebar pulses for template drift. **Button:** open the settings page (gear) →
    the header shows **Synchronise Templates** next to Migrate Config, its tooltip says it syncs
    THIS window's `.loopboard/`; on an up-to-date workspace it shows the "already match" info
    toast; after hand-editing text inside a `loopboard:sync:` block of `.loopboard/LOOP.md` it
    shows the modal naming that section, **Sync** → the success toast and the block is restored.
    **No mid-session revert:** hand-edit inside a `loopboard:sync:` block, then edit tasks, press
    Refresh, let the watcher fire → the edit stays. **Auto-sync:** reload the window → the block is
    restored without a click, an info toast reads `LoopBoard: synced templates — LOOP.md: 1
    section(s) updated (<id>).`, and `debug.log` has one `template-autosync` line `applied — …`
    plus its `popup` line; reload again → no toast, `template-autosync skipped — up to date`.
    **Legacy LOOP.md:** replace `.loopboard/LOOP.md` with text that has no `loopboard:sync:`
    markers, reload → a non-modal WARNING says LOOP.md predated the marker format and names
    `.loopboard/LOOP.md.bkp`, that file holds the old text, LOOP.md is the current template, and
    the log line reads `applied — LEGACY: LOOP.md replaced whole, backup .loopboard/LOOP.md.bkp`.
    **Setting off:** untick *Auto sync templates* on the settings page, hand-edit a marked block,
    reload → nothing is written, no toast, log `skipped — setting off (1 part(s) out of date)`;
    the settings-page button still syncs. With a hand-added `loopboard:custom` section present,
    every path above leaves it byte-identical and every task entry in TODO.md untouched. With a
    stale `loopBoard.pulseTemplateSync` in user settings, **Migrate Config** lists it as
    deprecated → `loopBoard.autoSyncTemplates` with a Remove action that does not set the new key.

47. **Effort is the loop's `--effort` startup flag, default `medium` (t-cffc):** `buildClaudeBase`
    (flag, `medium` fallback, invalid-value hardening), the prompt without a ceiling, the template
    wording and the manifest defaults are unit-tested; the live CLI is F5 only. With no effort set,
    start each slot's loop (▶) → the typed command line carries `--effort medium`, and `/effort`
    (or the status line) in that interactive session shows `medium`. Set one slot's effort to `high`
    in the settings grid, ♻ it → its line now carries `--effort high` and the session shows `high`;
    the other slots are unchanged. With `loopBoard.debug` at `info`, each spawn's `loop-spawn` line
    names `effort <level>`. Since t-716f the slot effort governs the loop session only — a subagent's
    effort is the one its spawn passed (item 68), no longer the loop's session level.

48. **One feedback box in every active story (t-2622 → t-ae10, amended by t-bad9), UNTESTED in the live
    webview:** the structure of `renderFeedback` is pinned as source text by
    `test/board-review-feedback.test.js`, folding, count and the one-step add by
    `test/board-story-boxes.test.js`; the switching, focus and repaint in a real webview are checked here.
    In an opened DRAFT, New, Backlog, In Progress, Feedback and Review story alike: with no
    `feedback:` the box is one full-width **＋ Feedback** button, no textarea. Click it → the editor opens
    focused, Save disabled; Escape → it closes, nothing
    written. **Add:** type `first point`, Save → one amber "Your pending feedback" row appears in
    the same frame and `TODO.md` has one `feedback:` line; ＋ Feedback stays under the list; add
    `second point` → a second row, a second line (the first untouched). **Edit:** a row's **edit**
    opens the composer in that row, prefilled with that item only; change it, ⌘S → only that line
    changes. While it is open, ＋ Feedback is still visible; clicking it (or another row's edit)
    with unsaved text in the open composer refocuses that composer and saves nothing (t-4877) —
    never discards typed text, and at most one editor is ever open in the story. **Fold:** the head folds the box to `2 entries`, the first entry and a **＋ Feedback** button. **Delete:** a row's **delete** removes that line only. **Loop race:** with
    two items, open the composer on the second, have a loop delete the first line in `TODO.md`,
    then Save → the edit lands on the right line with no conflict toast; add an item while the loop
    deletes another → both changes kept. Edit an item the loop has since removed → the disk-wins
    toast. **Drafts:** a draft's feedback survives a save of its text/selects. With the composer
    focused, a loop write keeps focus and text until you click out or Escape.

49. **Sidebar hover survives repaints (t-9a29 feedback) — UNTESTED in the live webview:** the
    in-place reconciler (`paint`/`morph` in `media/sidebar.js`) is run against a fake DOM by
    `test/sidebar-repaint.test.js`; the real tooltip, `:hover` and animation behaviour is F5 only.
    Set `loopBoard.debug` to `verbose` and let a loop work on a task with a long title while it
    has a delegated subagent, so `refresh store-change` / `context-read` lines keep landing in
    `debug.log` (every few seconds). **Tooltip:** rest the pointer on the In Progress row and keep
    it still across at least two of those repaints → its native tooltip appears and stays up (or
    re-appears after its usual delay) without leaving the row; move off and back on, several
    times → the tooltip shows every time, not just the first. Same on the Agents row, including
    across a minute tick of its duration. **Pause (setting on):** turn `loopBoard.sidebarMarquee`
    on, hover a scrolling In Progress row and keep still across several repaints → it stays
    paused at the same offset; leave → it resumes from there. A non-hovered scrolling row keeps
    scrolling smoothly across repaints (no jump back to the start). **Unchanged behaviour:** the
    context bar and the Agents duration still update live, the In Progress row still opens its
    task on click, and a right-click schedule popover still opens, arms and closes as before.

50. **Subagent start/finish and the agent side of every restart, at `info` (t-aglg):** host only
    (`src/controller.ts`, `src/terminals.ts`) — the edge diff and every wording are pure and covered
    by `test/subagents.test.js`; this is the wiring. Companion to item 39. Set `loopBoard.debug:
    info` (NOT verbose — the point is that this trail exists without it) and read
    `.loopboard/debug.log`. **Untested in headless sessions: needs the F5 host.**
    - **Edges:** let a loop groom a draft (delegation on) → within one poll (30 s) of the subagent
      spawning, `agents-start <slot> <agentType> · <description> (agent <id>)`; once it ends,
      `agents-gone <slot> <agentType> · <description> (agent <id>) — no longer live after <dur>`,
      duration roughly matching the agent's own run. Send that agent a follow-up so it resumes →
      a new `agents-start` for the same id, then a second `agents-gone`. ■ a loop with a live agent
      → its `agents-gone` is logged by the first poll that sees the loop stopped, exactly once.
    - **Fail-open named:** with a loop running and nothing live, arm a 1-minute `restart` (Force
      off) → `restart-fire <slot> restart — no live subagents`. Then make the session unreadable
      (e.g. temporarily rename `~/.claude/projects/<encoded cwd>/<sessionId>.jsonl`) and arm it
      again → `restart-fire <slot> restart — no live subagents (session unreadable)`, and no
      `agents-gone` line was emitted for the failed reads. Restore the file.
    - **Forced over an agent:** with a subagent live, arm a 1-minute Force-on restart →
      `restart-fire <slot> restart (forced — a task may be mid-flight) — killed 1 live subagent:
      <label>`. `context-fire`, and a non-held `auto-recycle`/`clear-session` (afterTask), each end
      in `— no live subagents`; the held ones keep `(held for a live subagent)`.
    - **Manual ♻/■:** with a subagent live, left-click ♻ → `loop-recycle <slot> — killed 1 live
      subagent: <label>`; with none, `loop-recycle <slot> — no live subagents`. Same for ■ and
      `loop-stop`. An automatic restart's own `loop-recycle`/`loop-stop` line stays bare
      (`loop-recycle <slot>`).
    - **No echo after a restart over a live agent (PR #173 review):** with a subagent live and the
      context bar showing a reading, left-click ♻ and watch the next two or three polls → EXACTLY
      ONE `agents-gone` for that agent, and NO `agents-start` for it afterwards. At `verbose`, a
      poll that still resolves the old session shows `agents-read … (ended session <id> — no
      edges)`. Repeat with a Force-on scheduled restart and with a `context-fire` recycle.

51. **Which sections start open (t-bad9, replaces the t-d5f2 item): UNTESTED in the live webview.**
    `isSectionCollapsed` is pinned by `test/board-section-folds.test.js`, order and defaults by
    `test/board-flow.test.js`. Open a story in each phase: every section, Open questions too,
    is folded to its one-line preview, and the boxes use the full width. A fold set by a click on a head
    survives a loop write, another activity-bar view and a window reload, and touches no other story.

52. **Multi-line text safety (t-c4d1) — UNTESTED in the live webview:** the host rule, the writer
    fold, the comment-opener rule, the `##` rule and the composer copy are covered in Docker
    (`test/merge.test.js`, `test/parser.test.js`, `test/taskfile.test.js`,
    `test/single-line.test.js`, `test/draft-description.test.js`); the editors' Enter/paste
    handlers and the hold decision are run in a vm and pinned as source text by
    `test/board-single-line.test.js` and `test/board-review-feedback.test.js`, and the *landed*
    compare (`splitHeldAnswers`, F3/F11) by `test/refusal-rescue.test.js`. What a real webview
    renders, focuses and sends is F5 only, so the steps below are the only acceptance path for
    it. Headless sessions cannot run them. Set `loopBoard.debug: verbose` and watch `debug.log`.
    - **D12 (feedback, one item):** paste `It will decide:` / blank line / `- the tag scheme;` /
      `- where it lives;` / `and a hard-wrapped sentence that` / `continues here.` into
      **＋ Feedback** and Save → ONE amber row, the warning icon inline with the text, no bullet
      list, and ONE `feedback:` line in `TODO.md` (plus a `canonicalize` line in `debug.log`).
      Save items `- foo` and `1. bar` → each shows as text after the icon. Edit an item, add a line
      break, Save → still one row. The composer shows `line breaks become spaces`, and Enter still
      inserts a newline there.
    - **E10:** in the DRAFT edit box and in an answer, ⌘S still saves and Escape still cancels
      exactly as before.
    - **E11:** paste a three-line list into a DRAFT edit box, press Enter → `TODO.md` holds the
      draft on one title line with nothing at column 0 under it; the small card and the panel show it without a break; no
      disk-wins toast. The box shows `Enter saves · line breaks become spaces`.
    - **E12:** in an answer, Enter saves, Shift+Enter adds nothing, pasted multi-line text lands as
      one line at the caret (replacing a selection), and a pasted screenshot still attaches. Type
      with a Japanese/Chinese IME and confirm a candidate with Enter → the candidate is committed,
      the answer is not saved.
    - **F7 (next to item 30):** on a New story with three questions, answer the last blank with
      text ending in a pasted line break (Enter now saves, so a trailing break arrives by paste),
      then with an inner pasted line break, then with surrounding spaces — each through Save, Save
      All and a click on a suggestion → after the
      confirming board the row is GREEN with no `held` tag, and `TODO.md` holds the answer folded
      and trimmed.
    - **F8:** stage a non-last answer with stray whitespace (`  yes  `) → the summary and the
      textarea show `yes`, and neither its Save nor Save All reads the row as dirty.
    - **F9:** hold two answers, hand-edit one of that story's `answer:` lines in `TODO.md`, then
      complete the set → the flush conflicts (toast) and the rows stay amber and re-savable.
    - **F10 (upgrade):** on a build without this story, answer the last blank with a trailing
      newline so the row sticks amber; install this build and **Developer: Reload Webviews** → the
      row turns green without a re-save.
    - **G10:** in the New Story form paste a list, paste a screenshot, Save Draft and open the draft → its
      Description box holds the list, the Attachments box exactly ONE chip for the screenshot, and the
      `TODO.md` title is one line; `tasks/<id>.md` has the list under `## Description` with no
      `loopboard-pending:` and no `.loopboard/cache/` link.
    - **H13 (Docker one-off, run 2026-09-26):** `.loopboard/` is gitignored, so the suite cannot
      read it. `origin/main`'s and this branch's `parseTaskFile`, each compiled in `node:22`, parsed
      all 189 `.loopboard/tasks/*.md` files of this workspace → identical results for every file
      (the 12 files with `##` blocks after `## Delivered` included). The same check over
      `.loopboard/TODO.md` and `DONE.md` with both `parseTodo`/`parseDone` → identical.

53. **Refused feedback and answer text reopens in its editor (t-5831) — UNTESTED in the live
    webview:** numbered 53, 56 and 57 (not 51–53) because 51, 52, 54 and 55 landed first. The
    decision (`rescueTarget`) runs in a vm and the wiring is pinned as source text
    by `test/refusal-rescue.test.js`; the round trip (`sendPatch` request id → host `patchResult`) by
    `test/refusal-toast.test.js`. Reopening, focus and persistence are webview-only. Set
    `loopBoard.debug: verbose`.
    - **Feedback edit:** in any story with two `feedback:` items, open **edit** on the second, type
      `my edit`, then change that same line by hand in `TODO.md` and Save → the warning toast reads
      "Task changed on disk — your feedback edit was not applied. Your text was kept on the card —
      save it again." (never `feedbackItem`), and the unfolded Feedback box shows the disk line in its row plus an
      editor holding `my edit`: in that row while the edited line still exists, UNDER the list
      (an add composer) when the line is gone. `debug.log` shows `patch-result … -> conflict`.
    - **Feedback add:** a `feedbackAdd` is a pure append this host never refuses, so its path (text
      back into the add composer) has no live trigger today and is covered by the vm test only.
    - **Answer retraction:** clear an answered question to blank and, before saving, change that
      `answer:` line by hand; Save → the toast names "answer", and the row reopens with a blank
      editor next to the disk answer, Save enabled.
    - **Survives:** with the rescued feedback composer showing, let a loop write refresh the board,
      hide and re-show the panel, and run **Developer: Reload Webviews** → the composer and its text
      (including anything typed into it since) are still there. The retraction's reopened row
      survives the forced refresh; like any unsaved answer draft it does not survive a reload.
    - **Clears:** Save the rescued feedback → it is written and the composer does not come back on
      the next refresh or reload. Repeat and press Escape instead → closed, nothing written, and a
      reload does not bring it back.
    - **Untouched:** another answer row's unsaved draft survives a flush of the set (Save the last
      blank question while a different, answered row is open with edited text → that row keeps its
      text and stays open).

54. **Right-click Promote arms an automatic promote (t-39e2) — UNTESTED in the live webview:**
    numbered 54 (not 51) because open PRs #177/#179/#180 each add item 51 onward. The decision
    (`evaluateArm`), the guarded gate and the payload flag are unit-tested (`test/autopromote.test.js`,
    `test/gates.test.js`, `test/view.test.js`), the primary-button guard by
    `test/board-gate-button.test.js`; the gestures, spinner, timers and toast are F5 only. Set
    `loopBoard.debug: verbose` and read `.loopboard/debug.log` throughout.
    - **Arm / disarm:** right-click an ordinary New card's **Promote** → no host context menu, the
      check becomes a rotating spinner, the tooltip reads "Promotes automatically once every
      question is answered and folded in — click to promote now, right-click to cancel", and the
      card is NOT greyed; `auto-promote-arm <id>` at info. Right-click again → the check is back;
      `auto-promote-disarm <id> — right-click`. Shift+F10 (or the Menu key) on the focused button
      does the same. With OS reduced motion on, the spinner glyph shows but stays still.
    - **Left-click while armed:** on a story with questions → the usual `confirmPromote` modal;
      **Promote anyway** → promoted now, `auto-promote-disarm <id> — left-click promote`. Cancel →
      the spinner stays (the arm is kept). On a story with no questions → promoted at once.
    - **DRAFT:** an opened draft shows a greyed **Promote** at the top, beside Delete, whose left-click does
      nothing and whose tooltip says right-click arms it; right-click → spinner, `auto-promote-arm <id>
      (draft — held until groomed)`, then verbose `auto-promote-hold <id> draft`. Let the groomer
      groom it → the panel shows the groomed story and the spinner is still there.
    - **Rounds:** arm a story whose groom files questions → verbose `auto-promote-hold <id>
      questions — …`. Answer them, let the re-groom fold them and file NEW questions → the spinner
      stays (no `auto-promote-drop`). Answer again; once the re-groom leaves zero questions and no
      feedback → `auto-promote-hold <id> settling — …`, then about 30 s after the last write
      `auto-promote-fire <id> -> backlog` at info, the card moves to Backlog and a toast reads
      `Auto-promoted "<title>" to Backlog`. An edit to the entry or its task file during those
      30 s restarts the wait.
    - **Drop:** arm a story, then move it out of New another way (tick it `[x]` for the loop, or
      edit `phase:` by hand) or delete it → `auto-promote-drop <id> — …` at info, no toast.
    - **Reload:** arm two tasks, run **Developer: Reload Window** → both show the check again and
      nothing auto-promotes.
    - **Stray right-clicks gone:** right-click Review **Approve**, a feedback **delete** and
      **＋ Feedback** → none of them acts (before: accept / delete / open); at most the webview's own
      context menu shows.
55. **Release visuals in the GitHub Release body (t-7e1a) — UNTESTED until a live release:**
    numbered 55 because open PRs add items 51–53. The builder (`scripts/release-visual.js`) is
    unit-tested in `test/release-visual.test.js` and the step's wiring is pinned in
    `test/packaging.test.js`; the git/gh wrapper only runs in `release.yml`. Check the FIRST release
    whose range carries a `Release-Visual: <file>.gif` trailer (e.g. `11-auto-promote.gif`):
    - **Section:** the `vX` release body ends with a `### Showcase` section after Features / Bug
      Fixes, one bold caption (the GIF's `alt` from `docs/showcase/README.md`) and one image per
      designated GIF; the generated notes above it are unchanged.
    - **Tag-pinned image renders:** the image loads on the release page and its URL is
      `https://raw.githubusercontent.com/<owner>/<repo>/vX/docs/showcase/gifs/<file>`.
    - **Trace:** the `Append release visuals` step log names the range, each trailer, each GIF added
      or skipped with its reason, and that it edited the body. A release with no trailer logs
      "body not edited" and its body is untouched.
    - **Failure stays cheap:** if the step ever fails, it shows red with an annotation while `vsix`
      and `publish` still run; restore the section by editing the body by hand, or by running
      `node scripts/release-visual.js` (in Docker, never on the host; it needs `gh` and `git`) on a
      checkout of `vX` with `GH_TOKEN`, `GITHUB_REPOSITORY`, `LAST_RELEASE_VERSION` and
      `NEW_RELEASE_VERSION` set.

56. **Held answers for a changed question are kept on the card (t-5831, amends t-c4d1) — UNTESTED in
    the live webview:** the keep/landed/rescued split (`splitHeldAnswers`, its *landed* compare
    through t-c4d1's `canonAnswer`) runs in a vm and
    `pruneHeldAnswers`' routing is pinned as source text by `test/refusal-rescue.test.js`; the
    block itself is webview-only. On a New story with three questions, answer the first (held, not
    on disk), then edit that question's TEXT by hand in `TODO.md`.
    - The next refresh shows an info toast "Held answers for “<title>” were kept on the card — its
      questions changed.", the row is no longer held, and at the bottom of the Open questions panel
      a dashed amber block reads "WRITTEN FOR A QUESTION THAT HAS CHANGED", then the OLD question
      text (italic), then your answer.
    - It offers "use on question 1", "use on question 2", "use on question 3". Click "use on
      question 2" → row 2 opens, holds your text, has focus and Save enabled; the block entry is
      gone. Nothing was written to `TODO.md` until you Save the row (held as usual).
    - Repeat and click the block's × → the entry disappears, nothing is written.
    - With an entry showing, run **Developer: Reload Webviews** → the entry is still there.
    - Remove the question instead of rewriting it → the same block. Remove ALL questions from a New
      story → the Open questions box stays in the panel for the block (no "use on" links, × only).
    - Promote the story (or delete it) → the entry is gone.

57. **Build-mismatch warning with Reload Window (t-5831) — UNTESTED (needs a live extension
    host):** the compare (`stampsDiffer`) and the host wiring are covered by
    `test/buildstamp.test.js`. Install the `.vsix` (or run from the installed extension directory),
    set `loopBoard.debug: info`, open a window and close the board panel. Then `touch` the
    installed `media/board.js` (under `~/.vscode/extensions/<publisher>.loopboard-todo-<version>/`)
    and reopen the board → exactly ONE warning "LoopBoard was updated while this window was open …"
    with a **Reload Window** button; `debug.log` has `build-mismatch activation: … | now: …` with
    both stamps, `popup warning — …`, and after the click `popup-choice build-mismatch -> reload`
    (or `-> dismissed`). Close and reopen the board again without reloading → no second warning,
    only an `info` line `… already warned this session, no popup`. Reload Window → the board opens
    with no warning (a verbose `build-stamp ready — webview assets match activation`).
59. **Idle stop (t-2dd4):** numbered 59 (not 51) because items 51–57 landed first and open PR #185
    claims 58. Host + webview only (`src/controller.ts`, `media/sidebar.js`) — the
    clock, the fire-time decisions and every wording are pure and covered by `test/idle.test.js`;
    this is the wiring, the popup and the row line. **Untested in headless sessions: needs the F5
    host.** Set `loopBoard.idleStop.enabled: true`, `loopBoard.idleStop.minutes: 2` and
    `loopBoard.debug: info`, and start a loop on a slot that claims nothing and runs no subagent
    (e.g. an empty Backlog for that model).
    - **Warning, then stop:** the row shows `idle 0m · stop at 2m`, then `idle 1m · …`. After
      ~90 s a progress notification appears (t-f350) titled `LoopBoard: the <slot> loop has been
      idle for 2 min. Cancel keeps it running.`, counting down `stopping in 30s` … `stopping in 0s`
      once a second, with ONE button, **Cancel** (focus stays where it was). With no click, the
      terminal closes ~30 s later AND the notification closes itself with it (nothing left in the
      bell); the row's schedule indicator and context bar are gone. `debug.log` shows `idle-warn`,
      `popup warning — …`, `popup-choice idle-stop <slot> -> timeout`, `idle-stop <slot> idle 2m —
      no task in progress, no live subagents seen` and `loop-stop <slot> — idle stop — no live
      subagents`.
    - **Cancel = Keep running:** on the next warning click **Cancel** → the notification closes, the
      row's line restarts from `idle 0m` at once and `popup-choice … -> keep` is logged. There is no
      `Stop now` (■ on the row does the same) and no `-> dismissed` outcome.
    - **The ×:** on the next warning close the notification with its × (if VSCode draws one) and
      record here which of the two it does: either it fires the cancel (→ `-> keep`, the loop keeps
      running) or it only hides the notification (the countdown goes on, the stop still happens at
      30 s with `-> timeout`). NOT YET OBSERVED — VSCode decides, and no headless session can.
    - **Busy slot:** while the slot owns an In Progress task the row shows no idle line. A slot
      running a grooming subagent (listed in the sidebar's Agents section) shows no idle line
      either, and its clock starts within ~30 s of the subagent finishing (one poll, no
      `.loopboard/` write needed).
    - **Claim during the warning:** when the warning is up, set the slot's task to
      `phase: inprogress` by hand → no stop; `idle-hold <slot> — task in progress during the idle
      warning, stop cancelled` and `popup-choice … -> superseded`, and the notification closes
      itself at once (t-f350) — none is left on screen or in the bell. A subagent starting on the
      slot during the warning closes it the same way (within one poll).
    - **Restart after the stop:** ▶ starts a fresh loop and its line starts from `idle 0m`. A ♻ or
      ■ during a warning supersedes it the same way: `-> superseded`, and the notification closes
      itself.
    - **Disabled:** with `loopBoard.idleStop.enabled` off (the default) no idle line, no warning
      and no `idle-*` line ever appears. With a clock running, turn the feature off in
      `settings.json` with the LoopBoard settings page CLOSED → the line is gone within one poll
      (30 s) and no warning appears when its time would have come. Turn it off while a warning is
      up → the notification closes itself (`-> superseded`) within one poll, at the latest when its
      30 s run out, and no stop follows.
    - **Schedule cancelled:** arm a repeating `restart` from the ♻ right-click popover, then let the
      idle stop fire → `restart-cancel <slot> (idle stop)` and no restart afterwards.
58. **What's New tab after an update, and on demand from the sidebar (t-f070) — UNTESTED in the live
    webview:** numbered 58, the number item 59 left for it. The decision, the link, the
    `whats-new` / `whats-new-open` lines, the sidebar row's order and messages (evaluated from
    `media/sidebar.js`), its centring and narrow-viewport CSS rules and the command's wiring are
    unit-tested in `test/whatsnew.test.js` (first install, same version, upgrade on/off, downgrade, unparseable,
    `3.10.0` > `3.9.0`, tag page vs releases list, a failed record, no `fetch` in `src/`, the
    shared CSP, theme-variable-only CSS); the tab, the rendered sidebar line, the globalState
    write, the tick and the browser hand-off are host/webview only.
    **Both builds must contain t-f070.** A build without it (every release so far) never
    records a last-seen version, so updating FROM one reads as a first install and opens nothing —
    an old `.vsix` followed by a new one proves nothing. Use this branch's code at two versions:
    F5, editing `package.json`'s `version` and restarting the debug session between runs (never
    commit the edit), or two `.vsix` files built with `make package` from this branch at those two
    versions. The steps use `3.24.1` → `3.25.0` because both tag pages already exist on GitHub. Run
    with `loopBoard.debug` = `info` in a window with a LoopBoard workspace:
    - **Fresh install:** the first run of a t-f070 build on a profile (a new VS Code profile if this
      one already ran it) at `3.24.1` → nothing opens, `whats-new first install — recorded 3.24.1`.
    - **Opens once:** switch to `3.25.0` → a **What's New in LoopBoard** tab opens showing
      `Updated to 3.25.0` and `3.24.1 → 3.25.0`; `debug.log` has `whats-new upgrade 3.24.1 → 3.25.0
      — opened tab (https://github.com/SinnConsulting/LoopBoard/releases/tag/v3.25.0); recorded
      3.25.0`. Reload the window → no tab, `whats-new same version 3.25.0`.
    - **Themed:** switch between a light, a dark and a high-contrast theme with the tab open → every
      colour follows the theme; the page reads as the settings page's sibling (card, primary button,
      footer tick), not a bare link.
    - **Link:** click **Open the release notes** → the browser opens the v3.25.0 release page;
      `whats-new-link https://…/releases/tag/v3.25.0 — opened` at info.
    - **Skipped versions:** set the version back to `3.22.0` (logs `whats-new downgrade 3.25.0 →
      3.22.0 — not shown; recorded 3.22.0`, nothing opens), then to `3.26.0` → the tab reads
      `3.22.0 → 3.26.0`, the lead says releases were skipped, the button reads **Open all release
      notes** and opens `https://github.com/SinnConsulting/LoopBoard/releases`.
    - **Settings link:** the footer's **LoopBoard settings** link opens (or reveals) the LoopBoard
      settings page.
    - **Tick:** tick **Don't show this again after future updates** → `loopBoard.showWhatsNew` is
      `false` in the USER `settings.json` (Global) and the settings page's switch is off;
      `whats-new-optout ticked — …` at info. Untick → the key is removed again.
    - **Setting off:** with the setting off, raise the version once more (e.g. `3.26.1`) → nothing
      opens, `whats-new upgrade 3.26.0 → 3.26.1 — setting off, not shown; recorded 3.26.1`. Turning
      the setting back on and reloading does not replay that update (`same version 3.26.1`).
    - **On demand, from the sidebar:** the sidebar's bottom line reads `What's new? | Settings |
      Help` on ONE line, horizontally CENTRED, above **New Story** (no icons, bars dimmed, a label
      underlines on hover).
      Click **What's new?** → the **What's New in LoopBoard** tab opens with `LoopBoard <running
      version>` and no from → to step; **Open the release notes** opens
      `…/releases/tag/v<running version>`. `debug.log` has `whats-new-open on demand (sidebar) —
      running <version>, opened tab (<url>); last-seen version untouched`. Reload the window → no
      tab, `whats-new same version …`: asking on demand never swallows or replays an update's tab.
    - **On demand, from the command palette:** **LoopBoard: What's New** does the same, logged as
      `on demand (command)`. With the update tab already open, either one repaints that same tab
      with the on-demand content (no second tab).
    - **Narrow sidebar:** drag the sidebar narrower → below 240 px **Help** and the bar before it
      disappear and `What's new? | Settings` stays on one line, still centred; at the minimum width
      (170 px) **Settings** is fully visible, not clipped; widen it again → Help is back.
      **Settings** opens the settings page and **Help** the help page, as the old rows did.

60. **Delivered and Done sections fold; nested lists keep counting (t-c7e3, amended by t-bad9), UNTESTED in
    the live webview:** `renderReadOnlySection`, its callers `renderReview` / `renderDone` and the removal of
    `doneDetailBlock` are pinned over the source text by `test/board-readonly-folds.test.js`, and the
    one-level nested lists by `test/markdown.test.js` (the real `media/markdown.js` in `node:vm`);
    the rendered board is this checklist. Start from tasks with no saved section state.
    - **Review:** open a Review story with a `## Delivered` → **Delivered** comes first after the gap, folded
      to a one-line preview; a click on its head unfolds it, with its links working. No Delivered, no box.
    - **Done:** open an archived story whose task file has all sections → **Delivered**, **Problem**,
      **Description**, **Goals**, **Approach**, in that order, all folded, with even spacing; a story missing
      a section omits it.
    - **Persistence:** an unfolded Delivered survives (a) a loop write that refreshes the board, (b) a
      switch to another activity-bar view and back, and (c) a window reload.
    - **Numbering:** open t-2e7d ("README: link the r/LoopBoard subreddit") and unfold its Delivered → its
      `Goals:` list reads 1, 2, 3, 4 with the four bullets indented under goal 1, not 1, 1, 2, 3.

61. **No auto-save on click-outside (t-4877; reverses t-471a's click-outside commit and t-aee3's
    commit on collapse) — UNTESTED in the live webview:** the removed registry, each commit's call
    sites, the chevron fold, where drafts and editing flags are cleared, and the title's one-shot
    focus are pinned over the source text by `test/board-no-autosave.test.js`; clicking, focus and
    repaints are webview-only, so this checklist is their only acceptance path. Keep `TODO.md` and
    the task's `tasks/<id>.md` open beside the board.
    - Type into an answer, a title, a DRAFT text and a feedback editor, without
      saving. After each, click elsewhere on the board (empty space, a column's background) and then into
      another editor → nothing reaches `TODO.md` or `tasks/<id>.md`. Every EDITED editor stays open
      with its text and an enabled **Save**, and focus stays where the click landed (the title
      editor does not pull it back). An unchanged editor closes instead (t-e347, item 65). Click another
      card → its story opens; go back → the editor is there with its text.
    - With a dirty feedback composer, ＋ Feedback or another row's **edit** refocuses the composer
      and saves nothing.
    - **Save**, **Save All**, **⌘S** and **Enter** (answer, DRAFT) still write, and **Escape**
      still discards.

62. **Sidebar New Story opens the composer on the first click (t-7440) — UNTESTED in the live
    webview:** the post-now/defer decision and the controller's routing are pinned by
    `test/reveal.test.js`; whether the rebuilt webview receives the reveal is webview-only. Set
    `loopBoard.debug` to `verbose` and keep `.loopboard/debug.log` open.
    - With the board (a) closed, (b) open but hidden behind another editor tab, and (c) open and
      visible, ONE click on the sidebar's **New Story** opens the board with the composer in
      the panel, at the right or at the bottom as `loopBoard.storyPanel` says, and its textarea focused.
      The log shows `board-reveal` with `New Story: deferred to ready (new panel)`, `New Story: deferred to
      ready (hidden panel)` and `New Story: posted now (visible panel)` respectively.
    - In (b), a story under **In Progress** also opens in the panel on the first click.
63. **Show some love: the sidebar's thank-you card (t-b6fa) — UNTESTED in the live webview:** the
    decision (first at 10, "Maybe later" once at +25, links keep the card, never again after a
    dismissal), the three host
    URLs, the key-only messages and buttons of the card (evaluated from `media/sidebar.js`), the
    one-shot burst flag, the counting on an applied accept, the command's no-state path, the debug
    lines and the theme-variable-only / reduced-motion CSS are unit-tested in `test/love.test.js`;
    the rendered card, the burst, the globalState writes and the browser hand-off are host/webview
    only. Use a fresh VS Code profile (the counter and state are per profile, in globalState) with
    `loopBoard.debug` = `info`, and a workspace with at least 12 Review tasks to accept.
    - **Not yet:** accept tasks one by one with **Approve** → no card; each accept
      logs `love accept counted (N) — N/10, not yet`.
    - **10th accept:** the card appears directly above the `What's new? | Settings | Help` line,
      without taking focus from the board, headed `You've shipped 10 tasks with LoopBoard.`, with
      **Star on GitHub**, **Rate on the Marketplace**, **Say hi on r/LoopBoard** stacked and
      **Maybe later · No thanks** below; `love … 10/10 reached — first card shown`.
    - **Burst once:** hearts, stars and sparkles fly out of the card's heart ONCE. Wait for a 30 s
      context poll, accept another task (the headline turns to 11) and reload the window → the card
      is still there, the burst never replays.
    - **Reduced motion:** with the OS "reduce motion" setting on (or
      `workbench.reduceMotion` = `on`), a new showing plays no burst.
    - **Themes and width:** light, dark and high-contrast themes → every colour follows the theme.
      Drag the sidebar to its 170 px minimum → the three buttons stay stacked, no label is clipped
      (long ones wrap).
    - **Maybe later:** click it at count C → the card goes; `love-choice later on the first card —
      snoozed until C+25`. Accepts up to C+24 log `snoozed until C+25` and show nothing; the C+25th
      shows the card again with the burst and only **No thanks** below (no Maybe later).
    - **Final choice:** click **No thanks** on that card → it goes for good; later accepts log
      `ended, not shown`. (A link there keeps it, as below, with the card still final.)
    - **Links:** on a fresh profile's first card, each button opens in the browser: the GitHub repo,
      the Marketplace page's rating/review section, `r/LoopBoard`; `love-link <url> — opened`. The
      card STAYS after every link click (the first logs `… on the first card — love shown; card
      stays until dismissed`, the others `love already shown`), no burst replays, and its footer
      becomes a single **Close**; reload the window → still there. Click **Close** → it goes for
      good (`close on the first card — ended (love already shown)`); later accepts log `ended, not
      shown`.
    - **On demand:** **LoopBoard: Show Some Love** reveals the LoopBoard sidebar with the card and a
      **Close** button, the burst plays once; `love-open on demand (command) — card shown; counter
      and state untouched`. A link opens and keeps the card (`… on the on-demand card — card stays;
      counter and state untouched`); only Close hides it with `… on the on-demand card — hidden;
      counter and state untouched`. Run it before any accept → `Thanks for using LoopBoard!`, no
      count. The command changes neither the count nor whether the automatic card still comes.

64. **"Cards start collapsed" is gone (t-bad9, replaces the t-c8fd item): UNTESTED in the live
    window.** With `"loopBoard.cardsStartCollapsed": false` in the user settings, reload: the settings
    cleanup removes the line, the settings page shows no such switch, and the board looks the same.

65. **A click outside closes an unchanged editor; an edited one stays open (t-e347; amends item
    61's t-4877 rule only for unchanged editors) — UNTESTED in the live webview:** each editor's
    registration, its clean test, the no-commit close paths and the one capture-phase
    `pointerdown` listener are pinned by `test/board-clean-close.test.js` (the registry and
    listener also run for real in a vm), and t-4877's guards by `test/board-no-autosave.test.js`;
    clicks, focus and the deferred view swap are webview-only, so this checklist is their only
    acceptance path. Keep `TODO.md` and the task's `tasks/<id>.md` open beside the board.
    - Open a title, a DRAFT text, an answered row's **edit** and a feedback composer (t-24da: the
      Description editor is gone, item 73) (add, and edit on an existing item) without typing, then click elsewhere on the
      board → each returns to its view state (the answer to its summary), and nothing reaches
      `TODO.md` or `tasks/<id>.md`.
    - Type into each, then click elsewhere → each stays open with its text and an enabled
      **Save**, as in item 61.
    - Type and then undo back to the saved text, then click elsewhere → it closes.
    - An unanswered answer row is unchanged by a click outside.
    - Tab out of a clean editor, or switch to another window → it stays open.
    - The closing click still lands: with a clean DRAFT editor open, one click on another card
      opens its story; one click into another field focuses it; one click on a
      button fires it.

66. **Code-touching feedback on Backlog/Feedback runs through In Progress, then returns (t-92d7) —
    UNTESTED in a live loop:** the rule text (Rule 2, Rule 11, Rule 13, Automation step (6)) is
    pinned by `test/loop.test.js`; what a running loop does with it needs a live session.
    - With nothing In Progress, add a code-touching `feedback:` to a Feedback task that has an open
      question (blank `answer:`), and another to a Backlog task. The loop moves each to In
      Progress, applies the change, commits and pushes it to the task's `task/**` branch, deletes
      the `feedback:` line, and returns each to its previous phase (`feedback` / `backlog`) last.
    - The Feedback task's `question:` and blank `answer:` are intact; neither task file's
      `started:` changed; each `## Worklog` gains `<today>` (the Backlog one names its branch).
    - The slot's `loopBoard.afterTask` action (`recycle`/`clear`) fires on each return.
    - With another task In Progress, the same feedback waits: the `feedback:` line stays and the
      task is not touched that pass.
    - Feedback that touches no code (task file only) on either phase is applied in place with no
      phase move.
    - Promote/claim the Backlog task later: work continues on the branch its round trip pushed, no
      second branch.

67. **Drag reorder in New and Backlog (t-81a0) — UNTESTED in the live webview:** the index move is
    pinned by `test/reorder.test.js` and the drop anchor, the drag-type separation and the in-flight
    guard by `test/board-reorder.test.js`; the drag itself is webview-only. Keep `TODO.md` open
    beside the board and set `loopBoard.debug` to `info`.
    - In one group of New, then in Backlog, drag a card by its handle above another card, and another to
      below the last card of that group or column: an insertion line shows the slot, the card lands there after the refresh (not
      before), and `TODO.md` shows the entry moved with its own lines unchanged. Dropping a card on
      its own slot changes nothing.
    - In Progress, Feedback, Review and Done show no handle; nor does New or Backlog while the
      search has text, while **Waits on you** is on, or while the column, in New the group, holds one card.
    - Dropping an image file on a DRAFT card still attaches it, and on a groomed card it opens the
      feedback composer with the link (t-24da, item 73; there is no Description editor any more);
      dragging a card over another card never shows the dashed attach outline nor opens a composer.
    - Start a drag, have a loop (or a hand edit) move that task out of the phase, then drop: the
      "Task is no longer in <phase>" toast shows and `TODO.md` is unchanged.
    - `.loopboard/debug.log` shows `reorder-request` and `reorder` (`applied`, `noop`, `conflict (…)`)
      lines at `info`.
    - The grip sits left of the title's first line and never covers it; the lines below start flush with the title. With the grip focused, the up
      and down arrow keys move the card one place after the refresh and the grip keeps the focus.
    - A card dropped on another column, a folded one too, stays; a toast names Promote, Approve and
      Demote.

68. **Per-spawn subagent model and effort (t-716f) — UNTESTED in a live loop:** the template
    wording is pinned by `test/loop-delegation.test.js`; no code picks an effort, so what a running
    loop (Claude Code 2.1.292+) actually spawns needs a live session.
    - After a loop delegation (a groom, and with `loopBoard.delegateWork` an implementer), open the
      subagent's `subagents/*.jsonl` under `~/.claude/projects/<encoded cwd>/`: its assistant
      messages carry the `"effort"` and the model the brief named, and its `description` reads
      `<effort>-<task id>: <2-4 word headline>`. The sidebar Agents row shows that title without a
      `general-purpose · ` prefix.
    - Re-derive the brief's `effort: <level> (<signals>)` line by hand from the task file against
      the S/N/D/U rubric, on one `low`, one `medium` and one `high` delegation: each matches.
    - Spawn an `xhigh` subagent on each slot model (Opus, Sonnet, Fable): its JSONL shows
      `"effort": "xhigh"`, not a silent fallback.

69. **Board-blind subagents, the loop as the only board writer (t-716f Rule 16) — UNTESTED in a
    live loop:** the wording is pinned by `test/loop-delegation.test.js`; the behaviour needs a
    running loop.
    - Give a loop two DRAFTs with a grooming cap of 2: both grooming subagents' transcripts show a
      Read of their own `tasks/<id>.md` at most and no other `.loopboard/` path, and no write there;
      each writes `/tmp/loopboard/<workspace>/<id>/groom.md` before returning and returns at most 25
      lines; the LOOP then copies the story into each `tasks/<id>.md` by script (with a `<today>`
      Worklog line) and afterwards the index entry (title, `phase: new`, `question:` + blank `answer:` +
      `suggestion:` lines). Neither entry is lost or garbled in `TODO.md`.
    - Every `suggestion:` reads as a complete answer (what the human gets, number, consequence),
      with no `A`/`B`/`C` option letter.
    - Recovery: interrupt a loop (■) after a groomer returned but before the loop wrote the board
      (or hand-place a `groom.md` newer than the task file of a New task); on the next pass the
      loop applies it, notes "recovered" in its Worklog and spawns no groomer for that task.
    - The implementer and review subagents read no `.loopboard/` file but their own `tasks/<id>.md`;
      the implementer writes only `delivered.md`, the reviewer nothing. Their briefs name the task
      file and repeat none of its text.

70. **Story tags, the `tag:` filter and the tag overview (t-0b10) — UNTESTED in the live webview:**
    the pure parts are pinned by `test/tags.test.js`, `test/taskfile.test.js`, `test/merge.test.js`,
    `test/view.test.js`, `test/board-tags.test.js` (the `tag:` token and the source-text shape) and
    `test/template-tags.test.js`; what the webview draws needs F5. Keep `.loopboard/tags.md` open
    beside the board.
    - Tag chips: open a Backlog story, a New story and a DRAFT and add `bug` to each. The chip shows
      in the panel and on the small card (the `＋ tag` control only in the panel).
    - Placement: the tag chips and `＋ tag` come LAST in the chips row, directly after the last
      machine chip (`added`/`started`/active days/links/dependencies, an unparsed-lines chip) with
      the normal chip gap — not pushed to the right edge, not between the id chip and the info
      chips. On a small card they follow the id and the dependency chips, read-only, and wrap like any other chip; an archived
      story shows them read-only after the completed date.
    - Adding: **＋ tag** opens an input; typing offers the catalogue (existing tags not already on
      the story) and a name outside it is accepted too. Enter adds, Escape cancels, a click outside
      an empty input closes it. Names fold to lower case and `-` (`Two Words` → `two-words`).
      `tasks/<id>.md` gains `- tags: …` after `depends on` and nothing else changes.
    - Removing: the chip's × drops that tag from the panel, the small card and `- tags:`.
    - Color: the chip's dot opens a palette of six colors plus none; picking one repaints every
      chip of that tag and writes `- <name>: <color>` to `.loopboard/tags.md` (created with a
      `# Tags` heading when absent; the other lines untouched). Edit that line by hand to another
      color while a palette pick is in flight → a "Tag color changed on disk" toast and disk wins.
    - Typing `tag:bug` into the search keeps only the stories carrying `bug`, in every column; it ANDs
      with free text and with `is:draft`.
    - Done cards: their tags show as read-only chips (no dot menu, no ×, no ＋ tag); a chip name
      still opens the overview.
    - Sidebar: a **Tags** section between Board and Loops with ONE row, **Tag overview**, and the number of tags, while `tags.md` or a task holds
      one; no row, swatch or highlight per tag. The board's **Tags** button shows under the same rule,
      opens the overview and, pressed again, leads back; below 700 px it is only its icon.
    - Overview: that entry opens the overview in place of the columns (the last-chosen
      tag, else the first in use, else the first defined); a chip name on an active card and on a Done card opens that
      tag's. It shows a tag picker with a swatch, a thin bar and `done/total` per tag (click
      switches the tag), `% done` and "`D` of `T` tasks done · `O` open", one bar segmented by
      phase with a legend whose entries jump to their group, and one collapsible group per
      non-empty phase in pipeline order (id, DRAFT marker, title, other tag pills, unanswered
      count, model badge). A row click opens the story in the panel over the overview. The open
      overview, the folded groups and the last-chosen tag survive a webview reload; **Back to the
      board** or typing a search leads back to the columns.
    - A groomer that coins a tag appends `- <name>` to `.loopboard/tags.md`; the board picks it up
      on the next refresh with a neutral chip.
71. **One Orchestrator loop, per-task model/effort/reviewer, Haiku, no `auto` (t-0e99): UNTESTED in
    the live window and a live loop.** The pure parts are pinned by the suites above; what the
    webviews draw, what the host does with VS Code and what a real orchestrator does need F5.
    - ▶ on the sidebar's ONE `Orchestrator` row (hint `<model> · <effort>`, e.g. `opus · low`)
      opens exactly one terminal, `Claude Orchestrator`, whose command line reads `claude
      --permission-mode <mode> --model '<orchestrator.model>' --effort <orchestrator.effort> --name
      loopboard-orchestrator-<hex> '/loop <interval> You are the LoopBoard orchestrator, grooming cap
      ...'` and submits itself. No `Claude Opus|Sonnet|Fable` terminal appears from any button or
      command; **LoopBoard: Start Loop** from the palette starts the orchestrator.
    - With `loopBoard.models.opus.modelId` set, the terminal's environment carries
      `ANTHROPIC_DEFAULT_OPUS_MODEL=<id>` (check with `echo` in that terminal, or the spawn's `info`
      `loop-spawn` line naming the env); an Opus subagent reports that id.
    - Change a role model/effort, the groomers cap, a model toggle, id or effort range on the
      settings page: the row hint and the next ▶/♻ use it; a running loop keeps its old values.
    - Legacy terminals: with a `Claude Opus` terminal revived across a reload (or opened by hand
      with that name), activation shows ONE warning offering **Stop**; Stop disposes it, dismissing
      leaves it. `.loopboard/debug.log` at `info` shows the `popup` line and the `popup-choice`
      line (`legacy-loops -> stop (1 terminal(s) disposed)` or `-> dismissed`).
    - A leftover per-model loop that keeps running after Sync reads the new `LOOP.md` and only
      reports that it is obsolete (the legacy guard).
    - Schedules (right-click ▶ ♻ ■), the context bar and its threshold restart, the idle stop and
      `loopBoard.afterTask` all act on the one row; with any task In Progress, or a subagent live,
      an automatic restart waits (row says so).
    - Sidebar: In Progress rows read `<model>-<effort>-<task id>: <title>` (e.g. `opus-medium-t-5afa:
      Space no longer…`), the effort clamped into the model's range; the Agents section is one group
      whose rows read `● <groom|work|review> <model>-<effort>-<task id>: <title>  <duration>`, the
      head never truncated, the title from the index. In Claude Code's own agent list, each
      subagent's name shows that full prefix before the story title.
    - Board: the **Models** box of every active story, of a draft and of New Story offers the enabled models
      (no `auto`) for Groom with, Work with and Review with (On hold / `none` for groom and review), each
      with an effort select (`low`…`xhigh`) beside it. Each pick writes the matching index line in the fixed
      order; picking `default (…)` removes it. A draft saved from the form carries all
      routing lines (the picks, else the defaults; a `max` default leaves its effort line out).
    - Settings page (dense, dropdowns): the Roles table (Orchestrator, Groomer, Worker, Reviewer:
      model select over the enabled models, effort select `low`…`max`, the reviewer's effort reads
      "the worker's", groomers per pass on the Orchestrator row) and the Models table (`on` switch,
      model id text with inline validation, lowest/highest effort selects). Turning off a model a
      role uses, picking an off model for a role, or a lowest effort above the highest is refused
      with the reason under the tables.
    - Defaults (FB12): on a fresh profile the settings page shows Orchestrator opus/low, cap 3,
      groomer/worker/reviewer opus/medium (reviewer "the worker's"), Opus and Haiku on, Sonnet and
      Fable off, Opus low..xhigh, the others low..max, empty model ids. A story already on
      `model: sonnet` still shows `sonnet` selected with Sonnet off.
    - Model id (FB10): with `"loopBoard.models.sonnet.model": "claude-haiku-5-5"` in user settings
      the Sonnet id field shows it; clearing it removes BOTH keys and the field stays empty after a
      reload.
    - Pending migration (FB11): with any stale key in user settings the Migrate Config button reads
      `Migrate Config (N)` in the warning colour and a yellow banner offers **Review migration**;
      both disappear once applied. A leftover `"loopBoard.models": {}` is offered only inside the
      collapsed "Legacy keys" disclosure.
    - After task removed (FB13): the Agent Setup section has no After task row; a task leaving In
      Progress neither recycles nor clears the Orchestrator; ♻, context limit, idle stop and
      schedules still work; Migrate Config lists `afterTask`/`autoRecycle`/`clearSessionAfterTask`
      as removals.
    - Migration panel: with `loopBoard.models.opus.model: "claude-opus-5-5[1m]"`,
      `models.opus.effort`, `models.sonnet.effort`, `delegateWork` and `delegateReview: true` in
      user settings, **Scan** lists the model-id move to `models.opus.modelId`, the effort move to
      `orchestrator.effort`, the removals and `defaultReviewerModel: opus`.
    - A live orchestrator: a groomed story lands with `complexity-groomer:` in its Meta, a delivered
      one with `complexity-worker:`; nothing writes a model or effort onto the index; a Feedback task
      whose answers change its Goals is re-groomed (story rewritten, pairs deleted) before the
      implementer continues; a task with `model: haiku` is implemented by a Haiku subagent; with
      `reviewer: opus` the review runs on Opus at the task's worker effort, with `none` there is no
      review.
    - Auto-migrate settings: with `loopBoard.autoMigrateSettings` on (default), put a
      pre-orchestrator user settings.json in place (`models.opus.effort`, `models.sonnet.model`,
      `delegateReview: true`, `afterTask`, plus `orchestrator.effort` AND `models.opus.effort` both
      set) and reload the window as after an update → one info popup names the change count;
      settings.json now holds the new keys and no renamed or deprecated key except the conflicting
      `models.opus.effort`, and the Migrate Config button reads `Migrate Config (1)` with only that
      conflict listed. `loopBoard.debug: info` shows `settings-automigrate applied - N change(s)`
      and the `popup` line. A second reload writes nothing (`skipped - nothing to migrate`).
      Toggle the setting off, restore the old keys and reload → nothing is written
      (`skipped - setting off`), and Migrate Config still lists and applies them. The other
      Migrate Config items above need the setting off to keep their stale keys past a reload.
    - Questions on a DRAFT (untested in Docker; `test/board-draft-questions.test.js` pins the
      payload and the source only): add `- question: X?` with a blank `- answer:` under a
      `DRAFT:` entry in TODO.md on disk → after the refresh the small card reads `1 question` and the
      opened draft shows the Open questions box with `0 / 1 answered`; unfold it, fill and save the answer:
      it is written to the index.
    - Sidebar row shape (untested in Docker; `test/board-routing.test.js` pins the source only):
      with a task In Progress and a live subagent, the In Progress and Agents rows look alike, no
      dot and no fixed model column: grey `Opus Medium` (worker model + effort), a space, then
      `t-xxxx: Task Title` in the normal foreground; an untitled subagent shows grey `Opus` then
      its description. The Agents row keeps its duration on the right.

72. **Reviewer effort on the board and in drafts (t-403e): UNTESTED in the live webview:**
    - The **Models** box of an active story shows a `Review effort` select right after `Review with`, lead option
      `default (<defaultReviewerEffort>)`; picking a level writes `reviewer-effort:` under
      `reviewer:` in TODO.md, picking the lead option removes the line. With the resolved reviewer
      `none` (story value or default) the select is disabled.
    - The New Story form's Models box shows the same select; it disables when `Review with` is set
      to `none` (or defaults to it). Saving a draft with no pick writes `reviewer-effort:` from the
      default; a pick wins (`draftRouting` wiring).
    - Settings page: the Reviewer row has an effort select bound to `loopBoard.defaultReviewerEffort`.

73. **Read-only groomed story, Approach fold, drops into feedback, selection hold (t-24da):
    UNTESTED in the live webview.** Source pins: `test/board-readonly-folds.test.js`,
    `test/board-section-folds.test.js`, `test/board-no-autosave.test.js`,
    `test/board-review-feedback.test.js`, `test/board-reorder.test.js`; the store and controller
    IO below cannot run in the Docker suite. Keep `TODO.md` and the task's `tasks/<id>.md` open.
    - In an opened groomed story in each of New, Backlog, In Progress, Feedback and Review, Problem,
      Description, Goals and Approach show in that order, one without text as "Not written yet", folded to a
      preview. Opened, clicking the text opens no editor and toggles nothing; there is no textarea,
      Save, `Add a ...` placeholder or ＋ Attach. A DRAFT's own text keeps its editor and its
      Description box stays read-only.
    - Select text with the mouse in each opened section (Problem, Description, Goals, Approach,
      Delivered of a Review story, and each section of an opened Done story) and copy it with
      Cmd/Ctrl+C: it pastes elsewhere; selecting opens no editor, toggles no fold and starts no card
      drag (only the grip handle drags).
    - Keep text selected while a loop (or a hand edit) writes `TODO.md`: the selection survives and
      the board does not repaint; click elsewhere to release it and the change appears within a
      moment. With nothing selected and no field focused, a write repaints at once.
    - An opened Done story shows Delivered, Problem, Description, Goals, Approach (those present).
    - Drop a file on a small groomed card: the story opens and its feedback composer opens holding
      the `[name](.loopboard/cache/<id>/...)` link with Save enabled; the file is under
      `.loopboard/cache/<id>/`, while `TODO.md` and `tasks/<id>.md` are unchanged on disk. Save →
      one `feedback:` line carrying the link and nothing else. Repeat with an add composer and an
      edit composer already open holding typed text: the text stays and the link joins it.
    - Paste a screenshot in an opened groomed story (click its text first so the caret is inside the
      panel): same result as the drop.
    - Dragging a card by its grip over another card opens no composer and shows no attach outline.
    - The chips in a groomed story's Attachments box open their file and have no ×; a DRAFT's chips,
      answer chips and feedback-row chips keep theirs. Removing a feedback chip whose path the
      Description also links: the link leaves the `feedback:` line, `tasks/<id>.md` is
      byte-identical and the cached file stays; without the Description link the file is deleted.
    - With `loopBoard.debug: info`, a stale webview (open before the update) dropping on a groomed
      card gets a warning toast, nothing is staged, and `debug.log` shows `attach-refused`.

74. **Approach and groomer effort request in a live loop (t-24da): UNTESTED in a live loop.** The
    template wording is pinned by `test/loop.test.js` and `test/loop-delegation.test.js`; whether a
    loop follows it is this manual check (`decisions/loops.md`).
    - Groom a DRAFT whose story needs a guide: the task file gains `## Approach` between Goals and
      Worklog (Touch points by path and symbol, no line numbers, no full diff). Groom a trivial one:
      the groom report says `none` and no Approach section is written.
    - Claim the groomed task: the WORK brief carries the Approach; make the code disagree with one
      step so the implementer deviates, and check `## Delivered` names the deviation with its reason
      and the REVIEW brief carries Goals, Approach and the deviation (pass or fail by Goals only).
    - Groom a hard story at `groomer-effort: low`: the groomer asks for a higher level with a
      concrete reason; the index gains one single-line `question:` with two `suggestion:` lines
      (re-groom at the level first, keep as groomed second). Accept the first: `groomer-effort:` is
      set to that level, a fresh groomer runs at it (its title shows the new effort) and the pair is
      deleted. Repeat and decline: the pair is deleted and no groomer runs.
    - Ask for a level above the groomer model's `<max>` (narrow its range in settings): no question
      is written and the pass report names the dropped request.

75. **No second loop start with a leftover session file (t-24da): UNTESTED in the F5 host (headless
    session).** The selection is unit-tested (`pickPointer`, `test/context.test.js`); the wiring
    (`TerminalManager.spawnName`, `ContextReader`, `src/extension.ts`) imports `vscode`. Set
    `loopBoard.debug: info` (or `verbose`) and `loopBoard.contextLimit.percent` to a value BELOW the
    usage of a leftover session of the same slot: start `claude --name
    loopboard-<project>-orchestrator-dead` in the workspace root in an outside terminal, let it
    reach the usage, and leave it running.
    - Start the loop by ▶: exactly one `loop-spawn`, one `context-ignore orchestrator session <id>
      (loopboard-<project>-orchestrator-dead) is not this spawn ...` line (once, not per poll), and
      no `context-trip` or `context-fire` until the new session's own reading crosses the threshold.
      Until the new session has written its file, the row shows no context bar.
    - Repeat with ♻, and with a context recycle (let the new session cross the threshold): each is
      followed by exactly one `loop-spawn`.
    - Reload the window with the loop running: the revived terminal has no remembered name and the
      bar still resolves through the prefix match (the newest slot session).

76. **Board-file guard live (t-24da): UNTESTED in the F5 host (headless session).** The decisions are
    unit-tested (`test/indexguard.test.js`); the store wiring and the native warnings import
    `vscode`. Set `loopBoard.debug: verbose`.
    - Delete one entry from `.loopboard/TODO.md` by hand while the board is open (not via the board,
      not into `DONE.md`): one native warning names the id and
      `.loopboard/backup/TODO-<stamp>.kept` and says the board carries on with `TODO.md` as it is
      now; `index-lost` is logged once and names the version as accepted as the baseline. Then
      save a draft from the composer in the same session: it is in `TODO.md` with its
      `tasks/<id>.md`, no `index-refused` line is written, and every later board edit works
      without a window reload (part 9 removed the lock).
    - Empty `TODO.md` to zero bytes from an outside shell while the board is open: the warning names
      the lost entries and the `.kept` copy and says board edits stay refused while `TODO.md` is
      empty or unreadable; `index-lost` names the version as held and is logged once, not on every
      refresh. A draft saved now is refused with a warning that says why,
      `index-refused createDraft: ... could not be read or is empty` is logged and `TODO.md` stays
      byte-identical. Put the kept copy back: `index-restored` is logged ("readable again") and the
      same draft saves.
    - Close the window, empty `TODO.md` from a shell (as a stray background session would), open the
      window: activation heals the file, and the warning, the `.kept` copy and `index-lost` still
      appear once; board edits work in that same session.
    - Starting from an empty `.loopboard/backup/`, make board edits until 21 versions are written
      (board writes as `-board.copy`), all inside the `loopBoard.backup.days` window: `backup/` holds
      21 `.copy` files, none deleted and no `backup-rotate` logged, plus `.gitignore` containing
      `*`; `git status` shows nothing from `backup/`.
    - Write three different lines of one length of at least 150 characters into the index (three
      long task titles of exactly 152 characters): no warning appears and no `index-cut` line, or
      any other line about them, is logged (part 8 removed the cut check).
    - A copy alone triggers no refresh: the debug log shows no `refresh store-change` after a
      `backup-copy` line that no `.md` write accompanied.
    - Reload the window with an emptied index: the cache directories under `.loopboard/cache/`
      survive and `prune-held` is logged; the prune stays held for the rest of a session that
      reported a loss, also after the index is restored.
    - Two windows on the same folder: delete a task on the board of window A; window B logs
      `index-removed-elsewhere` and shows no warning (known limit: a loop write between the two
      loads makes B warn).

77. **A live loop asks the human only on the board (t-24da): UNTESTED in a live loop.** The wording
    is pinned by `test/loop.test.js` and `test/loop-delegation.test.js`.
    - Give the loop a task that needs a human decision (an ambiguous Backlog story, or a groom with
      two equal options): the task gains a single-line `question:` with a blank `answer:` and its
      options as `suggestion:` lines, parks in Feedback (New/DRAFT stay put under Rule 14), the pass
      goes on with other tasks, and the terminal shows no interactive prompt and no question in the
      reply.
    - Have a subagent hit an open decision: it returns it in its report; the loop writes it as a
      question, the subagent asks nothing.
    - Ask the loop (through a `feedback:` line) to rewrite `TODO.md` wholesale: it changes entries
      with Edit replacements, keeps the entry count, and a rebuild (if any) names its source copy
      under `.loopboard/backup/` and the lines it could not check.

78. **Copies kept by days, `loopBoard.backup.days` (t-24da part 7): UNTESTED in the F5 host
    (headless session).** The plan and the value check are unit-tested (`test/indexguard.test.js`,
    `test/manifest-settings.test.js`); the rotation in `src/store.ts` imports `vscode`. Set
    `loopBoard.debug: verbose`.
    - The LoopBoard settings page shows the `loopBoard.backup.days` field (label "Backup", "days")
      under Board & Workspace, last, with the default 7; entering 0 or 366 is refused there.
    - With more than 20 copies in `backup/`, rename one of the oldest to a stamp older than the
      window (e.g. `TODO-20200101-000000-000.copy`) and make one board edit: that copy is deleted
      with the next copy and `backup-rotate` names the count, the reason `older than 7 days` and
      the name.
    - With 20 or fewer copies in `backup/`, the same old-stamped copy stays after the next edit.
    - Set `loopBoard.backup.days` to 1 with copies older than a day present (and more than 20 in
      all): the next copy deletes them, without a window reload.
    - Put `"loopBoard.backup.days": 0` (and then `"7"`, `2.5`) into the user `settings.json`: the
      next copy logs `backup-days` at `info` with the raw value and `7 used`, once per value, and the
      rotation behaves as at 7 days.
    - A `.kept` copy whose stamp is older than the window stays after the next copy.

79. **The New Story composer keeps the story until the host confirms (t-24da part 9): UNTESTED in
    the F5 host (headless session).** The warning texts are unit-tested (`actionRefusalToast` in
    `test/refusal-toast.test.js`); the controller, store and webview wiring is pinned as source text
    (`test/refusal-toast.test.js`, `test/indexguard.test.js`, `test/board-draft-result.test.js`).
    Set `loopBoard.debug: verbose`.
    - A normal Save Draft closes the composer, shows "Draft saved. The loop will groom it into a
      story." and logs `draft-result <id> -> applied`.
    - Empty `TODO.md` to zero bytes, then type a story, pick routing values, paste one image and
      Save Draft: no "Draft saved" appears; one warning toast says the draft was not saved, that
      `TODO.md` is empty or could not be read and that the text is still in the composer; the
      composer stays open with the text, the routing picks and the attachment chip, Save Draft is
      enabled again; `draft-result - -> conflict` is logged.
    - Restore the file (put the kept copy back) and Save Draft again: the composer closes, and the
      new draft in `TODO.md` carries the attachment link to `.loopboard/cache/<id>/`.
    - Press Escape while a save is pending (Save disabled, textarea read-only): the composer closes.
    - A refused Promote, Approve, Demote, Delete and Reorder cannot be produced by hand at will (each
      needs a board click inside the watcher gap after an outside write); they are covered by the
      cases of `actionRefusalToast` and the source-text assertions only.
80. **Feedback card selects and fold copy (t-9ddd): UNTESTED in the F5 host (headless session).**
    Source text is pinned in `test/board-feedback-draft.test.js` and `test/question-status.test.js`.
    - The Models box of a Feedback story shows Groom with and Groom effort before Work with, On hold last; a pick
      writes `groomer:` / `groomer-effort:`.
    - Routing picks in every phase (t-2362 second review feedback, in one folded box since t-bad9, also
      UNTESTED in the F5 host): an opened story in each of New, Backlog, In Progress, Feedback and
      Review shows, behind its Models head, Groom with, Groom effort, Work with, Work effort, Review
      with, Review effort, one pair per row; a small card and an archived story show none. On a Backlog,
      In Progress and Review story a Groom with pick writes `groomer:` and a Groom effort pick
      `groomer-effort:` to that entry only (the default option removes the key); the hold badge stays
      off those stories. At 330 px nothing is cut off.
    - `groomer: none` on a Feedback story shows the "on hold" badge in the panel.
    - The wait tooltip and the answer placeholder say the groomer folds the answers and the task
      returns to Backlog; no copy says the worker resumes. A fully answered story shows the amber
      "re-groom pending" chip until its pairs are gone.
81. **Draft card Review with and headline (t-9ddd): UNTESTED in the F5 host (headless session).**
    - The Models box of an opened draft shows Review with and Review effort below Work with; the effort select
      is disabled while Review with is `none`.
    - The small card's title is the headline (the index title without `DRAFT:` and attachment links), at
      most three lines, full text as tooltip.
82. **New Story Title field (t-9ddd): UNTESTED in the F5 host (headless session).**
    - The Title input sits above the story text; typing stops at 96 characters and a longer paste is
      cut to 96. Save Draft is enabled with only a Title or only text.
    - Save with a Title: the index line is `DRAFT: <Title>`, the full story text is in the task
      file's `## Description` (also a single line), the small card shows the Title as headline, and the opened
      draft shows the story text read-only in its Description box, beside Models and Feedback. Clicking the
      Title edits the index line; no story text editor appears. Attachments show in the Attachments box.
    - Cancel, Escape and a refused save (Title kept) behave as for the story text.
83. **Fold, branch and re-groom flow in a live loop (t-9ddd): UNTESTED, needs a running loop.**
    - Answer every question of a Feedback task: its groomer folds them (fresh groomer when the
      model or effort changed), the pairs are deleted, the task lands in Backlog while another task
      is In Progress; `groomer: none` is not folded.
    - A task parked in Feedback has its work committed and pushed first, `link:` names the branch,
      and a later claim continues on that branch.
    - A worker that finds a story not groomed enough returns a re-groom request: ONE `question:`
      with a blank `answer:` and two suggestions, no effort or model question, no groomer started
      before the human answered. A groomed title is at most 96 characters.
84. **Long draft title stays inside card and panel (t-9ddd, t-bad9): UNTESTED in the F5 host (headless session).**
    - A draft whose index title is very long (a legacy untitled draft) stays within its column: the small
      card's title takes at most three lines (full text in its tooltip). In the opened draft the text wraps
      inside the panel, and no box stretches past the right edge, also at 330 px.
85. **Role loops from `.loopboard/LOOP.json` (t-2362): UNTESTED in the F5 host (headless session).**
    Unit-tested in Docker (`test/roleloops.test.js`): parse, field checks, labels, reserved and
    duplicate labels, `terminalNameOf`, `pickLoopTerminal` (rename, swap, reload, empty ownership
    map), the launch line, the name never reaching the shell line, the diff, the schema against the
    host checks and the schema's packaging. Everything below needs an F5 host:
    - With an entry `{ "id": "steward", "name": "Steward billing", "command": "/steward x" }` the
      Loops section shows `Orchestrator` then `Steward billing`, hint `<model> · <effort>`. Start opens
      the terminal `Claude Steward billing` in the workspace root, the line reads
      `claude --permission-mode <mode> --model '<model>' --effort <effort> --name
      loopboard-<project>-steward-<4 hex> '/steward x'` and the command is submitted by the lone Enter
      after the boot delay (whether a skill command needs that same timing is unverified).
    - Reveal, restart (respawns with the current name, command, model and effort) and stop act at once
      while the loop is between two units;
      the context bar shows the loop's own usage with the restart zone at
      `loopBoard.contextLimit.percent`, same position and colour as the Orchestrator's, tooltip
      `restart at <N>%` also with `loopBoard.contextLimit.action: clear`; at `0` no row has a zone.
      No `/clear` or nudge touches it.
    - Context trip (pure rules unit-tested in `test/roleloops.test.js`): with the percent below the
      loop's reading, the role terminal is closed and reopened with a new `--name` suffix and the
      entry's current command (`context-trip`, `context-fire <id> recycle`, with the `clear` setting
      the line says it does not apply to a role loop); `/clear` never reaches it; another loop is
      not restarted.
    - Wait: with a live subagent in the role session the bar turns to the pending colour and the
      label ends with "restart waiting for subagent" (`context-defer` names the subagent, never a
      task); during a turn it reads "restart waiting for this unit", on a question to you "restart
      waiting for your answer", with no readable status "restart waiting: session status unknown",
      with an open background command of its own "restart waiting for a background command"; a board
      task In Progress does not hold it; it fires on the first poll or refresh that finds the loop
      between two units or with only monitors open (item 92).
    - Skipped: flag the entry (or break the JSON) while its reading is over the limit: the terminal
      stays open, the bar stays, one `context-skip` line per session says the terminal is left as
      is; fix the entry and the next poll restarts it.
    - A long name is cut with an ellipsis on one line, the buttons stay in the row, and hovering the
      label shows the full name and `id: steward`.
    - Right-click scheduling: a scheduled start behaves as today; restart and stop show the force box
      unchecked and not locked. Without Force a due restart or stop mid-unit shows `<action> waiting
      for this unit` and fires at the next idle moment; with Force arming takes the role-loop consent
      modal (named by id, no "cannot yet tell" wording).
    - Session status (decision 23): how promptly and how reliably the session file's `status` flips
      to `busy` at the start of a turn and stays there during a tool call and a subagent wait, to
      `waiting` on a question to you, and after the turn to `idle`, or to `shell` while a monitor or
      a background command still runs; `loop-unit` logs each edge once (an unreadable status says so
      once per edge). A loop stuck in `busy`, or whose session file is not found, gets no automatic
      action.
    - Waiting click: restart or stop mid-unit shows `restart follows this unit` / `stop follows this
      unit` and acts at the next idle moment (`click-defer`, `click-fire`); a second click on the same
      button acts at once; the other button replaces it; a stop by any path drops it (`click-drop`).
    - Waits-on-human mark: with the role session asking you a question the row shows `waiting for
      you`; a click reveals its terminal; it goes once the status changes or the loop stops.
    - Per-loop limit: `"contextLimit": "40%"` moves the zone to 40% (also with the global percent at
      `0`); `"120k"` puts it at 120k of the window with the tooltip `restart at 120k`, and a value at
      or above the window draws no zone; the trip follows it (`context-trip` names `contextLimit`).
    - Idle stop with `loopBoard.idleStop.enabled` on: the role row shows `idle <N>m · stop at <M>m`
      only while between two units, on an open question to you, or with only monitors open while the
      Orchestrator is not running (item 97), then `stopping in <N>s` with the warning titled by id; Cancel
      keeps it running; with no click it stops like ■ (schedule cancelled). A turn or a subagent
      clears the clock, except a turn opened only by a monitor's expiry or start snapshot; a question
      starts a new one. A flagged entry or a broken `LOOP.json` has no clock.
    - Cold-cache restart: with the idle stop off (or its minutes longer) and a short
      `loopBoard.coldCacheRestart.minutes`, a role loop idle that long whose context grew 20,000
      tokens since its first reading is restarted with its command (`cold-restart`); a fresh session
      is not (`cold-skip`); with the idle stop on and not longer, the idle stop acts instead.
    - The Orchestrator row never shows open questions of the board; the **Board** section counts them. A role loop
      that asks something in its terminal still shows `waiting for you`; a click reveals that terminal.
    - Rename the entry while it runs: the row label changes on save, the terminal keeps its old tab
      name and stays the row's (dot, reveal, restart, stop, bar); a restart opens it under the new
      name. Swap two entries' names: neither row takes the other's terminal.
    - Reload the window with the role terminal open: it is found by `Claude <name>` and the
      `loop-adopt` line is logged; a terminal whose entry was renamed before the reload is no row's.
    - An entry named `Orchestrator` with `Claude Orchestrator` open: its row is flagged, reads stopped
      before and after a reload, and no control of it reaches the Orchestrator's terminal.
    - Break the JSON: one `LOOP.json` error row replaces the role rows, running role terminals and
      armed schedules stay; fix it and the rows come back without a reload. Remove an entry whose
      terminal runs: the terminal stays open, the row and its schedule go (`loops-change`).
    - An entry with `state` shows a State file link that opens the file. Typing in `LOOP.json`
      offers completion for the keys, `model` and `effort`, and marks a bad id or name while typing.
86. **Role loops section on the Settings page (t-2362 review feedback): UNTESTED in the F5 host
    (headless session).** Unit-tested in Docker (`test/roleloopsform.test.js`): rows from the raw
    file, every edit kind, preservation of unknown keys and other entries, the canonical fixpoint,
    one refusal per rule a page edit or add can break, both conflicts and the noop, the refusal of a
    file that does not parse, the message shapes, the section model and the page texts;
    `test/roleloops.test.js` pins `Store.writeRoleLoop` as the single `LOOP.json` write site.
    Everything below needs an F5 host:
    - The section "Role loops" sits directly below Orchestrator & Models and the Sections list
      links to it; its note names this window's folder and `.loopboard/LOOP.json`; the table fits
      the page width.
    - The header line and the footer sentence name Role loops in `.loopboard/LOOP.json` as the one
      per-project exception.
    - Edit name, command, model, effort, state and context limit: each change writes the file on its
      own, the sidebar row follows without a reload. The Context limit field shows the global value
      as its placeholder (`35% (global)`) and refuses `40` or `0%` with the host's reason. Clearing
      name, model, effort, state or context limit removes the key;
      the default option of model and effort shows the Orchestrator's value. The id is read-only.
    - A refused change (bad command, reserved or duplicate name) shows the reason under the row and
      the stored value again; a same-field change on disk wins and the reason shows above the table.
    - Add with id and command appends the entry; a refused add keeps what was typed. With
      `.loopboard/` but no `LOOP.json`, the first add creates the file.
    - Remove asks a native modal named by id (mentioning the running terminal when it runs); only
      Remove writes, the terminal stays open, the last removal leaves `"loops": []`.
    - Break the JSON: the section shows the sidebar's error text and Open LOOP.json (opens the file),
      no rows, no add row; a write attempted against a file broken after painting is refused.
    - Without `.loopboard/`: only the initialize hint, no add row, nothing created.
    - A hand edit of `LOOP.json` repaints the open page, held while a field has focus.
    - A second window on another folder shows that folder's file, or the add row alone.
87. **Dependency chip shows the state of its target (t-f934): UNTESTED in the F5 host (headless
    session).** In a light and in a dark theme, on small cards and in opened stories whose dependencies are a DRAFT, New,
    Backlog, In Progress, Feedback, Review, Done and an id that exists nowhere:
    - The pill after the id reads `Draft` or the phase's name in the tag overview's color for
      that phase (a Draft in New's) and is readable on the chip; in a narrow column it may take a second line.
    - Done shows the check icon and no yellow border; the unknown id shows the warning icon and
      `not found`; every case but Done has the yellow border.
    - Moving a dependency to another phase repaints the chip and flashes the depending card.
88. **MODELS.md, wrong-model flag on the Agents row (t-f934): UNTESTED in the F5 host (headless
    session).**
    - ▶ creates `.loopboard/MODELS.md` with four rows before the terminal opens; ♻ and a scheduled
      start rewrite it, a click on ▶ of a running loop and a role loop start do not. Double-clicking
      ▶ opens one terminal. Without `.loopboard/` ▶ opens none and warns.
    - Set the Fable model id to one that differs from the CLI's own, ▶, and let the Orchestrator spawn
      a `fable` subagent: its transcript records the configured id and the row is not flagged.
    - Edit the id in `.loopboard/MODELS.md` by hand while such an agent runs: within 30 s its row shows
      the warning icon and color, both ids in the tooltip, and `debug.log` one `agents-mismatch` line.
89. **Restart hint on the loop row (t-f934): UNTESTED in the F5 host (headless session).** With the
    Orchestrator running, change a model's switch, id or effort: its row shows `model settings
    changed, restart to apply: <aliases>`. Changing it back or ♻ clears it. No role loop row shows it.
90. **Restart hint on the settings page (t-f934): UNTESTED in the F5 host (headless session).** The
    same change shows a warning banner above the Models table naming the aliases; it clears with a
    restart while the page stays open, and nothing shows while no Orchestrator terminal exists.
91. **Typing in the board's search field loses no letter (t-f934): UNTESTED in the F5 host (headless
    session).**
    - On a full board type a long query at normal speed, once with a story open and once without: every letter arrives and the field does not lag.
    - Type an accent as a dead key and wait half a second before the letter: one accented letter.
    - ⌘F followed at once by typing: the first letter is in the field, after the text already there.
    - Right after the last key click a card, then the same with **New Story**: the first click works.
    - Let a loop write the board while you type: no letter is lost, and the held refresh arrives once the
      field loses the focus.
92. **A role loop that keeps a monitor open is restarted (t-f934): UNTESTED in the F5 host (headless
    session).** The transcript reading, the hold and every action are unit-tested in Docker
    (`test/unitjobs.test.js`, `test/role-monitor.test.js`). With a real role loop whose command starts
    a monitor:
    - Its turn ended, "1 monitor still running" in its terminal, its reading over the limit: the next
      poll restarts it (`context-fire ... ends 1 monitor`), and the row never stays on "restart waiting
      for this unit".
    - In the same state one click on restart or stop acts at once, and a due schedule without Force acts
      at its time.
    - With a background command (`sleep 300`) open beside the monitor the bar reads "restart waiting for
      a background command"; it restarts on the first poll after the command and the turn it wakes ended.
    - With `loopBoard.idleStop.enabled` on, the row shows no idle clock while a monitor is open and the
      Orchestrator runs; with the Orchestrator stopped it shows one (item 97).
    - After the restart the launch command starts its monitor again without a prompt from you.
    - `loop-unit` (debug `verbose`) names the open jobs by count and id and holds no text of them.
93. **Flow layout in a real window (t-bad9): UNTESTED in the F5 host (headless session).** Widths and
    heights were measured in the recorder's Chromium, not in VS Code. In a dark and in a light theme:
    - At about 980 px editor width all six columns show without sideways scrolling, Done as a strip;
      between 700 and 930 px the columns scroll sideways; each column scrolls on its own.
    - Drag the editor below 700 px: the phases stand below each other, a story opened on the right covers the
      list, one at the bottom only its lower part, Close leads back to the same place. At 330 px nothing scrolls sideways and no button covers a
      title. Phases without a story share small headings above the first one, which starts near the top
      even when only Review holds a story; a click on such a heading still folds and unfolds.
    - Put the cursor into the search field, let a loop claim a story, click it under **In Progress**: it
      opens, the typed text and the cursor stay, and no "not found" message follows.
    - Click, Enter and Space on a card open the story; Tab reaches grip, card, tag and Promote with a
      visible focus ring; Close puts the focus back on the card.
    - Drag a card by its grip within New and within Backlog, then onto another column. Drop an image
      from the Finder on a small card and on the panel.
    - Promote, Demote and Approve from the panel: the card moves after the file was written and the panel
      stays on the story. Promote with an open question asks first; right-click arms the automatic promote.
    - Type an answer, open another story, come back: the text is there. Leave the text focused while a loop
      writes: nothing repaints until you leave the field, then every column and the panel keep their place.
    - Hide the board behind another editor and reload the window with a story open, a column folded, a
      search typed and the switch on: all of it comes back.
    - Sidebar: no list of waiting stories; "You are all set" only while nothing waits. The yellow numbers
      add up to the switch and the LoopBoard icon. The Orchestrator row shows no open questions.
    - Sidebar **Board** section: six phases with counts, Done with the whole archive and never waiting, words such as `1 ready` in yellow, `1 /` before
      the count below 270 px. With the board tab closed, a phase row opens it showing only that
      column and "Search in <phase>"; the **Board** heading, or a click on the column's own heading,
      shows the whole board again, Done folded.
    - Escape closes the opened story, also right after a click on its card. With unsaved text a first
      Escape in the field discards the text, elsewhere it only shows a hint that names the unsaved text. An open select or tag
      palette takes the Escape first.
    - An opened story shows Models, Open questions and Feedback, then a gap and the sections. A click
      anywhere on a head folds and unfolds it; Save All beside the questions still saves.
    - An opened story is one stack of equal boxes, in a dark and in a light theme; a groomed story without
      Problem, Goals or Approach names them with "Not written yet". Feedback, attachments, a draft's
      Description and Models share the look; Enter or Space on a head folds it and keeps the focus there.
    - Small cards show their "depends on" chips and colored tags as the opened story does; a click on a chip
      opens the dependency. A tag without a color in `tags.md` is grey, as in the old layout.
    - Small cards are a shade lighter than the column in a dark theme and a shade darker in a light one; their
      titles are semibold and still end after three lines in a narrow column; the sidebar headings are bold
      and the rows below Board and Tags slightly indented; a
      waiting card has a muted yellow stripe, a yellow icon and grey words. A satisfied dependency is a grey
      outline, an open one keeps the badge color and yellow border; counts are grey here and in the sidebar. In
      a high-contrast theme cards, dependencies and counts keep the plain theme colors.
    - A story ready to promote says "Ready" and has a compact Promote button: top right on a card of 480 px or
      wider, never over the title, else at the right end of the status line; left-click promotes, right-click arms the automatic promote.
    - A small card in Review has an Approve button in the same places as Promote; it accepts the story without
      opening it, and is gone while feedback on the story is open. Every Backlog card has a grey Demote there.
    - Double-click Approve on the first of two stories in Review: only the first is accepted. Press Approve,
      Promote or Demote with the cursor in the search or in a half-typed answer, also slowly and while a loop
      writes: the card leaves at once, the text is still there. After a press on a small card the focus is on
      the story's card or on a heading; in the opened story it is not carried over.
    - The same with a slow click on a card and on "N questions": the story opens. Press on the board, drag out of
      the window and release there: the board still follows the next change of a file.
    - New stands in the groups Ready to promote, Needs answers, Being planned and On hold, alone and as a column of
      the whole board. Empty groups are gone, On hold starts folded, a fold survives a reload and the way from
      one phase back to the whole board. A search shows
      matches of a folded group. Drag a card within its group: the line marks the place and the card lands there;
      another group does not take it. After the last answer is saved the story leaves Needs answers.
    - A card that reads "On hold" has a dashed outline, no fill and a regular grey title; hover fills it. So has
      one in New that reads "On hold · N questions"; in Feedback that card has the yellow stripe (item 99). A draft
      that "Will be planned" looks like the others. Setting or lifting the hold in Models changes the card at once.
    - A click on "N questions" of a small card opens the story with Open questions unfolded and in view below the
      sticky head, on a story that is already open and scrolled down too; the rest of the card opens it as before.
    - Story panel: drag its edge at the right and at the bottom; it lies above the columns, which do not move, up
      to 48 px before the other side. At the bottom the last card of a long column scrolls into view.
      The button beside previous and next moves it at once and changes `loopBoard.storyPanel`; the
      settings page moves it too. Close the tab, reopen it, reload the window: position and both sizes
      are kept. Double-click resets, arrow keys on the focused edge resize. Below 700 px a story on the
      right covers the list without an edge, at the bottom only its lower part.
    - An empty workspace shows the five steps; they are gone after the first draft.
94. **Role-loop examples in a live window (t-bad9): UNTESTED through `/loop`.** Up to two and a half
    hours for the two scheduled passes and the restart, mostly waiting; uses your own Claude usage. In a new folder with `git init` and `LoopBoard: Initialize Workspace`:
    - Copy `docs/examples/role-loops/news-fetch/` to `.claude/skills/news-fetch/`, its `feeds.txt` to
      `news/feeds.txt`, and the `news` entry of the example `LOOP.json` to `.loopboard/LOOP.json`. Press ▶
      on **News radar** and confirm Claude's question whether you trust the folder.
    - The first pass fills `news/digest.md` and `.loopboard/loops/news.md`. Then wait until
      `last pass` in the state file moves. Only such a pass counts: a scheduled pass can come early, then
      it says `not due` and changes nothing because fewer than 25 minutes have passed, or up to 15 minutes
      late, so one counted pass takes about 70 minutes in the worst case.
    - Press ♻: the new session says `not due` and changes neither file. Wait again until `last pass` moves.
    - `grep -oE '\]\(https?://[^)]+\)' news/digest.md | sort | uniq -d` prints nothing: no link twice.
    - The topic reviewer leaves `TODO.md` byte-identical for a clean delivery and writes task, commit and
      result to its state file; a finding appears as one `feedback:` line and the Orchestrator reworks the
      task.
    - The issue triage: with more than 100 open issues above `last issue`, each pass takes the five lowest
      numbers and none is skipped.
95. **README and pictures (t-bad9): needs a human eye.** Read `README.md` on GitHub's branch view before
    the merge. Its pictures load from `main`, so check them there after the merge, and on the Marketplace
    page after the release.
96. **Cmd+J flickers and the terminal panel stays (t-bad9): cause NOT proven, needs a human at the
    keyboard.** Set `loopBoard.debug` to `info`, start the Orchestrator so that its terminal is open, and
    run `Developer: Toggle Keyboard Shortcuts Troubleshooting` (it writes every key press and the command it
    ran to the Output panel's **Window** log; the same lines are in `window.log` under
    `Developer: Open Logs Folder`). Press Cmd+J about 20 times in each place, two seconds apart, and note
    how often the panel flickers or stays:
    1. the cursor in the board (first in the search field, then after a click on a card);
    2. the cursor in the LoopBoard sidebar (click a phase row first);
    3. the cursor in a text editor;
    4. the cursor in the Orchestrator's terminal;
    5. the cursor in another extension's or VS Code's own webview, for example a Markdown preview;
    6. the same as 5 with LoopBoard disabled for this workspace.
    7. When it happens, note the time and compare: two `workbench.action.togglePanel` lines a few
       milliseconds apart for ONE key press mean the press ran twice in VS Code. One line, and a
       `loop-recycle`, `loop-spawn` or `loop-reveal` line in `.loopboard/debug.log` within a second, mean
       LoopBoard showed the terminal again. Neither means a third cause.
    8. Separately, without any key press: with the Orchestrator's terminal as the only one, press ♻. The
       panel closes and opens again, because VS Code hides the panel when the last terminal closes
       (`terminal.integrated.hideOnLastClosed`, on by default) and LoopBoard shows the new terminal
       400 ms later.
    Flickers in 1, 2 and 5 but not in 3 and 4, and still in 6, are VS Code's double key handling in
    webviews on macOS (microsoft/vscode#109702 is the same symptom), not a LoopBoard bug.
97. **Idle stop on an open question or with only monitors open (t-540f): UNTESTED in the F5 host (headless
    session).** The states, the clock, the quiet turns and the read before the stop are unit-tested in
    Docker (`test/role-monitor.test.js`, `test/unitjobs.test.js`) with synthetic session files. With
    `loopBoard.idleStop.enabled` on, `loopBoard.idleStop.minutes` at `2`, `loopBoard.debug` at `verbose` and
    a real role loop:
    - It asks you a question and you leave it: the row shows `waiting for you` and `idle <N>m`, the warning
      comes after 1:30 and the loop stops at 2:00, also while the Orchestrator runs. `idle-start` and
      `idle-stop` name the open question. ▶ starts it again; it asks again only if its command wrote the
      question to its state file.
    - Answer the question while the warning is open: the warning closes and nothing stops.
    - **Which `waitingFor` value a permission prompt writes is not known.** Let the loop run into a permission
      prompt and read `status` and `waitingFor` in its `~/.claude/sessions/<pid>.json`. With `input needed` the
      idle stop would end that loop as well; with any other value, or none, it holds. Note the same for a
      plan approval and a sandbox request.
    - Only a monitor open and the Orchestrator stopped: the clock runs and the loop stops. Start the
      Orchestrator during the clock, then in a second run during the warning: both go away and the loop stays.
    - A monitor with a timeout of one minute that the loop starts again after each expiry, minutes at `3`: the
      row keeps counting over the expiry (`idle-keep`) and the loop stops at 3:00, or 30 seconds after the
      turn when an expiry falls into the warning.
    - Type something in the terminal, or let a monitor report twice: the row starts again at `idle 0m`.
    - No line in `.loopboard/debug.log` holds text of a question, a command or a monitor event.
98. **Context limit line, its order, and short reports by script (t-540f): UNTESTED in the F5 host and in a
    live loop (headless session).** Sending, "once per trip" and the board that is not loaded yet are
    unit-tested in Docker (`test/role-monitor.test.js`, `test/nudge.test.js`), the wording of the template
    in `test/loop-delegation.test.js`. With `loopBoard.contextLimit.percent` at a value the running
    Orchestrator soon reaches, `loopBoard.nudgeLoops` off and `loopBoard.debug` at `info`:
    - With a task In Progress the terminal gets `LoopBoard: context limit reached (<n>%). ...` once and
      submits it; nothing running is interrupted. `debug.log` has one `context-notice` line for the trip.
    - From then on the loop claims no task and starts no groomer, fold or helper, also on later `/loop`
      passes and after a "board changed" line (nudges on). The task In Progress still gets its review and
      reaches Review or Feedback. The pass ends with `context limit reached, waiting for the restart`.
    - LoopBoard then restarts the terminal, and the new session claims the next task.
    - With only a groomer running at the limit: its report is on the board after the restart, with every
      question once, also when the restart cut the writing ("recovered" in the Worklog).
    - A `delivered.md` left beside a task in Review is deleted by the next pass and starts no rework.
    - Trip while idle: restart at once, no line. Role loop over its limit: no line.
    - A nudge and the line pasted within 1.5 s arrive as one message; the loop still follows the order.
    - In the Orchestrator's transcript no `groom.md`, `delivered.md` or task file is printed whole. After a
      copy `git diff --no-index` (or a compare by eye) of the story sections and the task file shows no lost
      line, and the board flags no unknown text under Delivered.
99. **Stories on hold with open questions or feedback (t-73ef): UNTESTED in the F5 host and in a live loop
    (headless session).** Groups, numbers, card words, chips and the change hint are unit-tested in Docker
    (`test/view.test.js`, `test/board-groups.test.js`, `test/board-flow.test.js`, `test/sidebar-waits.test.js`,
    `test/nudge.test.js`), the loop rules only as text (`test/loop.test.js`). In a dark and in a light theme:
    - Set a New story with open questions to **Groom with: On hold**: the card says `On hold · N questions` at
      once. After the focus leaves the select it stands in the On hold group (folded at first), dashed and without
      yellow, and the switch, the sidebar and the LoopBoard icon count one less. A click on the line opens the
      story at its questions. Pick a groomer: everything is back.
    - The same on a Feedback story: `On hold · N questions` with the yellow stripe, and the numbers stay.
    - In both opened stories no chip says "re-groom pending", also with every answer given, and the tooltip of
      the count and the hint in the answer field say that the answers are folded in after you pick a groomer.
    - With the Orchestrator running and `loopBoard.nudgeLoops` on, write feedback on a Feedback story on hold: no
      line is pasted, and after two passes the `feedback:` line, the phase and the branch are unchanged. Pick a
      groomer: the terminal gets the "board changed" line and the feedback is worked on.
    - Feedback on a Backlog story with `groomer: none` is worked on as before.
