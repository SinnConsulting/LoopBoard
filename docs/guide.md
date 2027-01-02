<div align="center">

![LoopBoard logo](https://raw.githubusercontent.com/SinnConsulting/LoopBoard/main/media/loopboard-icon-128.png)

# LoopBoard

[![Publish to Marketplace](https://github.com/SinnConsulting/LoopBoard/actions/workflows/publish.yml/badge.svg)](https://github.com/SinnConsulting/LoopBoard/actions/workflows/publish.yml) [![Release](https://github.com/SinnConsulting/LoopBoard/actions/workflows/release.yml/badge.svg)](https://github.com/SinnConsulting/LoopBoard/actions/workflows/release.yml) [![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](https://github.com/SinnConsulting/LoopBoard/blob/main/LICENSE) [![runtime deps: 0](https://img.shields.io/badge/runtime%20deps-0-brightgreen.svg)](#security-model) [![Reddit: r/LoopBoard](https://img.shields.io/badge/reddit-r%2FLoopBoard-FF4500?logo=reddit&logoColor=white)](https://www.reddit.com/r/LoopBoard/)

**The missing UI for Claude Code loops.**<br>
Claude Code is the engine. LoopBoard is the cockpit. You're still the pilot.<br>
*Less prompting. No babysitting. More building.*

[![Install in VS Code](https://img.shields.io/badge/Install_in-VS_Code-0098FF?style=for-the-badge)](https://vscode.dev/redirect?url=vscode:extension/SinnConsulting.loopboard-todo) [![Browse in the Marketplace](https://img.shields.io/badge/Browse_in_the-Marketplace-24292F?style=for-the-badge)](https://marketplace.visualstudio.com/items?itemName=SinnConsulting.loopboard-todo)

</div>

> "I don't prompt Claude anymore. I have loops running that prompt Claude and figure out what to do. My job is to write loops."
>
> - Boris Cherny, creator of Claude Code at Anthropic

LoopBoard turns a `.loopboard/` folder of markdown into a board in VS Code. Claude Code loops
groom, build and deliver the tasks. You decide **what starts, what ships and what goes back**.

<!-- The feature showcase below is generated from docs/showcase/README.md by `make readme`.
     Edit it there, never here. -->
<!-- loopboard:showcase:begin -->

## The whole loop in 15 seconds

<p align="center">
  <a href="https://raw.githubusercontent.com/SinnConsulting/LoopBoard/main/docs/showcase/gifs/01-the-loop.gif"><img src="https://raw.githubusercontent.com/SinnConsulting/LoopBoard/main/docs/showcase/gifs/01-the-loop.gif" width="860" alt="One story travels the whole loop: promoted, built by a subagent of the Orchestrator, delivered to Review with a pull request, approved into DONE.md" /></a>
</p>

You **promote** a groomed story. The Orchestrator claims it, a subagent builds it on a `task/**`
branch, and it arrives in **Review**. You **approve** it into `DONE.md`. The Claude sessions in all
recordings are simulated, because VS Code cannot read a terminal; the board and the sidebar are real.

## Prompting by hand vs. LoopBoard

| | Prompting by hand | With LoopBoard |
|---|---|---|
| **Starting work** | Open a session, explain the task | Click **Promote** |
| **Context** | Re-explained every session | Lives in `tasks/<id>.md` |
| **When it's unsure** | Guesses, or waits for "continue" | Parks in Feedback with a question |
| **Quality check** | You review everything | Delivery reports on every Goal; a review agent can check them first |
| **Keeping track** | Chat history | A board over plain markdown |
| **Your job** | Typing prompts | Promote · Approve · Send back |

## The board

- **Columns.** New, Backlog, In Progress, Feedback, Review and Done stand side by side, each with its
  count. Done starts folded; a click on a heading folds or unfolds that column.
- **New in four groups.** **Ready to promote**, **Needs answers**, **Being planned** and **On hold** (starts
  folded) stand below each other, each with its count. A click on a group's heading folds it, and a story
  changes its group by itself. A search shows matches of a folded group too. A story with
  **Groom with: On hold** stands in **On hold** also while it has open questions, until you pick a groomer.
- **Small cards.** A card shows title, id, what it depends on, tags and one line that says what happens
  next. A click on a dependency opens that story. A muted yellow stripe and a yellow icon mean the story
  **waits on you**: a question to answer, a delivery to approve or a plan to promote. The switch
  **Waits on you** keeps only those, and the sidebar and the LoopBoard icon show the same number. A dashed
  card is on hold. With open questions it says **On hold · 2 questions**; in New it does not count as waiting
  on you, in Feedback it does and keeps the yellow stripe.
- **Decide without opening.** A story that is ready has **Promote** on its card (a right-click arms the
  automatic promote), every Backlog card has **Demote**, and a delivery without open feedback has
  **Approve**, which accepts it at once. A click on **2 questions** opens the story right at its questions.
- **The story opens on the right.** A click, or Enter on a card, opens it: models, questions and
  feedback first, then delivery, problem, description, goals, approach and attachments. Every box starts
  folded with a one-line preview; a click on its head opens it, and the choice is kept for that story.
  Close, previous and next are at the top, beside **Promote**, **Demote** or **Approve**. Escape closes the
  story too, unless it holds unsaved text; a message then names that text.
- **Right or bottom, any size.** A button at the top of the story, or `loopBoard.storyPanel`, moves the
  panel to the bottom and back. It lies above the columns. Drag its edge to cover less or nearly all of
  the board, or use the arrow keys on it; a double-click resets it. Each position keeps its own size.
- **The way in.** The sidebar's **Board** section lists every phase, Done included, with its count and what
  waits on you there, such as `5 ready · 2 to answer`. **Board** shows the whole board, where the
  search covers every story; a phase shows only its own column, and the search stays in it.
- **One search** covers all phases: text, `tag:<name>`, `task:<id>`, `is:unanswered`, `is:draft` and
  `is:proposal`. Cmd or Ctrl+F puts the cursor into it.
- **Narrow panel.** Below 700 px the phases stand below each other as one list and a story opened on the
  right takes the whole width; at the bottom it covers only the lower part.

---

## Features

<table>
  <tr>
    <td width="33%" valign="top">
      <b>1 · Getting started</b><br>
      <sub>One click creates <code>.loopboard/</code>.</sub><br>
      <a href="https://raw.githubusercontent.com/SinnConsulting/LoopBoard/main/docs/showcase/gifs/09-getting-started.gif"><img src="https://raw.githubusercontent.com/SinnConsulting/LoopBoard/main/docs/showcase/gifs/09-getting-started.gif" width="100%" alt="Initialize scaffolds .loopboard/ and the first story is written" /></a>
    </td>
    <td width="33%" valign="top">
      <b>2 · Write a story</b><br>
      <sub>Claude grooms it into problem, goals, questions.</sub><br>
      <a href="https://raw.githubusercontent.com/SinnConsulting/LoopBoard/main/docs/showcase/gifs/02-new-story.gif"><img src="https://raw.githubusercontent.com/SinnConsulting/LoopBoard/main/docs/showcase/gifs/02-new-story.gif" width="100%" alt="A plain-text story becomes a draft, Claude grooms it into problem, description, goals and a question, and one click answers it" /></a>
    </td>
    <td width="33%" valign="top">
      <b>3 · Promote &amp; demote</b><br>
      <sub>Loops only take work from the Backlog.</sub><br>
      <a href="https://raw.githubusercontent.com/SinnConsulting/LoopBoard/main/docs/showcase/gifs/03-gates.gif"><img src="https://raw.githubusercontent.com/SinnConsulting/LoopBoard/main/docs/showcase/gifs/03-gates.gif" width="100%" alt="Promote moves a story to Backlog, Demote sends it back to New" /></a>
    </td>
  </tr>
  <tr>
    <td width="33%" valign="top">
      <b>4 · Answer questions</b><br>
      <sub>A stuck loop asks instead of guessing.</sub><br>
      <a href="https://raw.githubusercontent.com/SinnConsulting/LoopBoard/main/docs/showcase/gifs/04-feedback.gif"><img src="https://raw.githubusercontent.com/SinnConsulting/LoopBoard/main/docs/showcase/gifs/04-feedback.gif" width="100%" alt="A task parked in Feedback opens on the right; accepting a suggested answer lets the groomer fold the answers in and the task returns to Backlog" /></a>
    </td>
    <td width="33%" valign="top">
      <b>5 · Review or approve</b><br>
      <sub>Send it back, or approve into <code>DONE.md</code>.</sub><br>
      <a href="https://raw.githubusercontent.com/SinnConsulting/LoopBoard/main/docs/showcase/gifs/05-review.gif"><img src="https://raw.githubusercontent.com/SinnConsulting/LoopBoard/main/docs/showcase/gifs/05-review.gif" width="100%" alt="Review feedback sends a task back; the loop reworks it; Approve archives it to DONE.md" /></a>
    </td>
    <td width="33%" valign="top">
      <b>6 · The Orchestrator</b><br>
      <sub>One terminal, every task on its own model.</sub><br>
      <a href="https://raw.githubusercontent.com/SinnConsulting/LoopBoard/main/docs/showcase/gifs/06-loops.gif"><img src="https://raw.githubusercontent.com/SinnConsulting/LoopBoard/main/docs/showcase/gifs/06-loops.gif" width="100%" alt="One click starts the Orchestrator; it plans and builds with subagents, and its row shows how full its context is" /></a>
    </td>
  </tr>
  <tr>
    <td width="33%" valign="top">
      <b>7 · Markdown is the truth</b><br>
      <sub>Click → file changes. Edit → board follows.</sub><br>
      <a href="https://raw.githubusercontent.com/SinnConsulting/LoopBoard/main/docs/showcase/gifs/07-markdown.gif"><img src="https://raw.githubusercontent.com/SinnConsulting/LoopBoard/main/docs/showcase/gifs/07-markdown.gif" width="100%" alt="Promoting on the board rewrites TODO.md; editing TODO.md repaints the board" /></a>
    </td>
    <td width="33%" valign="top">
      <b>8 · Settings</b><br>
      <sub>The Orchestrator and every model in one place.</sub><br>
      <a href="https://raw.githubusercontent.com/SinnConsulting/LoopBoard/main/docs/showcase/gifs/08-settings.gif"><img src="https://raw.githubusercontent.com/SinnConsulting/LoopBoard/main/docs/showcase/gifs/08-settings.gif" width="100%" alt="The settings page: model and effort of the Orchestrator and each role, and the role loops of the project" /></a>
    </td>
    <td width="33%" valign="top">
      <b>9 · Your own agents</b><br>
      <sub>Role loops run beside the Orchestrator.</sub><br>
      <a href="https://raw.githubusercontent.com/SinnConsulting/LoopBoard/main/docs/showcase/gifs/14-role-loops.gif"><img src="https://raw.githubusercontent.com/SinnConsulting/LoopBoard/main/docs/showcase/gifs/14-role-loops.gif" width="100%" alt="A news radar and a security reviewer run beside the Orchestrator; the reviewer's finding lands on the story and the task goes back to work" /></a>
    </td>
  </tr>
</table>

Click any GIF for full size. Details for each feature below.

<details>
<summary><b>1 · Getting started</b></summary>

Click **Initialize LoopBoard workspace** or run **`LoopBoard: Initialize Workspace`**. It refuses
if `.loopboard/` already exists. An empty board shows the five steps from idea to approved code
until it holds its first story. What each file holds: [File structure](#file-structure).

</details>

<details>
<summary><b>2 · Write a story in plain words</b></summary>

Click **New Story**, write it like you'd brief a colleague, and pick who **grooms** and who
**builds** it. The Orchestrator expands it in a grooming subagent (visible under **Agents** in the sidebar):

- **Problem** - why the task exists.
- **Description** - the groomed story.
- **Goals** - verifiable outcomes; review judges the delivery against them.
- **Approach** - how to build it, for the implementer (optional).
- **Questions** - decisions that are yours, often with one-click suggested answers.

The groomed story is read-only on the board: change it with feedback or in the file. Paste, drop
or **＋ Attach** screenshots; they're saved under `.loopboard/cache/`. A file dropped on a groomed
story becomes feedback: the story opens with the link in its feedback composer, saved on **Save**.

</details>

<details>
<summary><b>3 · Promote &amp; demote</b></summary>

- **Promote** moves a story from New to **Backlog**, the only place a loop claims work from.
- **Demote** moves it back to New, nothing lost - refused once a loop has claimed it.
- Loops never promote or approve, and the board never moves a card before the file says so.

At most one task is **In Progress** across the board; the sidebar shows which.

</details>

<details>
<summary><b>4 · Answer questions</b></summary>

A loop that needs your decision parks the task in **Feedback** and stops. Once every question is
answered, its groomer folds them into the story and the task returns to Backlog. LoopBoard also **nudges** that loop's terminal, so it acts now
instead of on its next pass - without interrupting work in flight.

</details>

<details>
<summary><b>5 · Review, send back or approve</b></summary>

Delivered work lands in **Review** with its `## Delivered` summary and a link to its PR or branch.

- **Not right?** Press **＋ Feedback** and write it. The loop reworks the task and delivers again.
- **Right?** Click **Approve**. It moves to `DONE.md`; the task file stays in `tasks/`.

Loops never commit to `main` and never merge. Merging is your call.

</details>

<details>
<summary><b>6 · The Orchestrator</b></summary>

**▶** opens ONE VS Code terminal, `Claude Orchestrator`, running one command:

```sh
claude --permission-mode auto --model 'opus' --effort low --name loopboard-<project>-orchestrator-<id> \
  '/loop 5m You are the LoopBoard orchestrator, grooming cap 3. Models: opus low-xhigh, haiku. …'
```

The Orchestrator never edits code: every groom, implementation and review is a subagent on the
task's own model and effort (**Groom with**, **Work with** and **Review with** behind the story's
**Models** head), else
the role default; it never picks one for you. The prompt names the defaults and points at the **Automation** section of
`.loopboard/LOOP.md`, which the loop re-reads every pass: edit your rules there and it follows.

- **Context bar**: the session restarts (or `/clear`s) at the `loopBoard.contextLimit.percent` mark
  (default 35%, `0` = off). It never interrupts a task In Progress or a live subagent; the restart
  waits. A waiting Orchestrator is told once, with a line in its terminal, to take no new tasks, also
  with `loopBoard.nudgeLoops` off.
- **♻ / ■**: restart with a fresh context, or stop. **Right-click** ▶ ♻ ■ to schedule it.
- **Coming from per-model loops?** Old `Claude Opus`/`Sonnet`/`Fable` terminals that survive the
  update get one prompt to stop them, and once `LOOP.md` is synced a leftover one stands down.

</details>

<details>
<summary><b>7 · Markdown is the source of truth</b></summary>

- **Board → file.** Each save re-reads the file, changes one field and writes it back atomically
  (temp file + rename), so you, the board and several loops can share it safely.
- **File → board.** A hand edit, a `git pull` or a loop's write repaints the board. If your save
  collides with a change to the same field, the disk wins and a toast tells you.

`.loopboard/` is plain files you own; they outlive the extension.

</details>

<details>
<summary><b>8 · Settings</b></summary>

The sidebar's **Settings** link opens LoopBoard's settings page. The **Roles** table picks, from
dropdowns, the model and effort of the **Orchestrator** (plus its grooming cap) and the defaults for
the **groomer**, **worker** and **reviewer** (`none` = no review). Out of the box: Orchestrator on
Opus at effort `low`, groomer, worker and reviewer on Opus at `medium`; Opus and Haiku on, Sonnet and
Fable off (turn them on to offer them), Opus capped at `xhigh`. The **Models** table turns each
model on or off, can point its alias at a specific **model id**, and sets its **lowest** and
**highest effort**: every spawn on that model is clamped into that range. Other settings follow.

- These are **VS Code user settings**; a cloned repo can never change how much authority your agent
  gets.
- Spawn-time settings (`--model`, effort, defaults, interval, permission mode, …) apply on the next
  ▶ or ♻; the board's selects and new drafts use a changed default at once.
- Change a model's switch, id or effort range while the Orchestrator runs, and its sidebar row and the
  Models table say which models need a restart to apply.

</details>

<details>
<summary><b>9 · Your own agents</b></summary>

Any Claude Code skill of your project can run as a **role loop**: its own row, terminal, model,
context bar, restart and schedule. One entry in `.loopboard/LOOP.json`, or one row on the Settings
page, adds it. Three examples to copy: a news radar, a topic reviewer and an issue triage, in
[docs/examples/role-loops](https://github.com/SinnConsulting/LoopBoard/blob/main/docs/examples/role-loops/README.md). Every key and rule:
[Role loops](https://github.com/SinnConsulting/LoopBoard/blob/main/docs/guide.md#role-loops).

</details>

## Extra features

<table>
  <tr>
    <td width="33%" valign="top">
      <b>Scheduled loop actions</b><br>
      <sub>Right-click ▶ ♻ ■ to do it later.</sub><br>
      <a href="https://raw.githubusercontent.com/SinnConsulting/LoopBoard/main/docs/showcase/gifs/10-schedule.gif"><img src="https://raw.githubusercontent.com/SinnConsulting/LoopBoard/main/docs/showcase/gifs/10-schedule.gif" width="100%" alt="Right-clicking the Orchestrator's restart button opens the schedule popover; the restart waits for the running task, then fires with a fresh context" /></a>
    </td>
    <td width="67%" valign="top">
      <ul>
        <li><b>Right-click</b> ▶, ♻ or ■ to schedule a start, restart or stop: 15 minutes to 4 hours, a custom delay, and <b>Repeat</b>. Left-click still acts immediately.</li>
        <li>One schedule per loop, shown under its row. Arming another replaces it.</li>
        <li>A restart or stop <b>waits</b> while the loop is working on the In Progress task or still has a subagent running, then fires.</li>
        <li><b>Force</b> skips the wait. A modal asks once, when you arm it: a forced restart or stop leaves the task In Progress with nobody on it until the next loop pass resumes it.</li>
        <li>Schedules last until VS Code reloads.</li>
      </ul>
    </td>
  </tr>
  <tr>
    <td width="33%" valign="top">
      <b>Right-click Promote</b><br>
      <sub>Promote it once the questions are folded in.</sub><br>
      <a href="https://raw.githubusercontent.com/SinnConsulting/LoopBoard/main/docs/showcase/gifs/11-auto-promote.gif"><img src="https://raw.githubusercontent.com/SinnConsulting/LoopBoard/main/docs/showcase/gifs/11-auto-promote.gif" width="100%" alt="Right-clicking Promote on a New story with an open question arms it and the check turns into a spinner; the question is answered, the answer is folded in, and the story moves to Backlog by itself" /></a>
    </td>
    <td width="67%" valign="top">
      <ul>
        <li><b>Right-click</b> Promote on a New story to arm an automatic promote: the check becomes a spinner. Left-click still promotes immediately.</li>
        <li>The arm waits while a question is open or answered but not yet folded in, or <code>feedback:</code> is pending. New questions from a re-groom never disarm it.</li>
        <li>Once nothing is left open for 30 seconds, LoopBoard promotes the story to the Backlog and says so in a toast.</li>
        <li>A draft can be armed too: it promotes after its groom once nothing is left open. Right-click again to cancel.</li>
        <li>Arms last until VS Code reloads.</li>
      </ul>
    </td>
  </tr>
  <tr>
    <td width="33%" valign="top">
      <b>One phase, any panel</b><br>
      <sub>Look at what is your turn, the way you like it.</sub><br>
      <a href="https://raw.githubusercontent.com/SinnConsulting/LoopBoard/main/docs/showcase/gifs/15-views.gif"><img src="https://raw.githubusercontent.com/SinnConsulting/LoopBoard/main/docs/showcase/gifs/15-views.gif" width="100%" alt="The sidebar counts every phase and what waits on you; a click shows the Feedback column alone, its heading leads back; an opened story moves from the right to the bottom and is dragged larger" /></a>
    </td>
    <td width="67%" valign="top">
      <ul>
        <li>The sidebar's <b>Board</b> section shows how many stories each phase holds and what waits on you there: ready to promote, to answer, to read.</li>
        <li>Click a phase to see only its column. Search, <b>Waits on you</b> and previous/next stay in it. The column's heading, or <b>Board</b>, shows everything again.</li>
        <li>The button at the top of a story moves the panel to the bottom and back. Drag its edge to resize it, double-click to reset it.</li>
        <li>Position and both sizes survive a closed tab and a reload.</li>
      </ul>
    </td>
  </tr>
  <tr>
    <td width="33%" valign="top">
      <b>Drag to reorder</b><br>
      <sub>Decide which story a loop takes next.</sub><br>
      <a href="https://raw.githubusercontent.com/SinnConsulting/LoopBoard/main/docs/showcase/gifs/12-reorder.gif"><img src="https://raw.githubusercontent.com/SinnConsulting/LoopBoard/main/docs/showcase/gifs/12-reorder.gif" width="100%" alt="A Backlog card is dragged by its grip to the top of its column; a drop on another column changes nothing and says how phases change" /></a>
    </td>
    <td width="67%" valign="top">
      <ul>
        <li>Drag a <b>New</b> or <b>Backlog</b> card by its grip, or press the up and down arrow keys on the grip. Loops groom New and claim Backlog <b>top down</b>, so the order is the queue.</li>
        <li>A line marks where the card will land. On drop, LoopBoard moves the entry in <code>TODO.md</code> and the card lands after the refresh.</li>
        <li>No grip during a search, with <b>Waits on you</b> on, or in a column or group with one story. In <b>New</b> a card moves within its group; another group does not take it.</li>
        <li>A card dropped on another column stays where it is: phases change with Promote, Approve or Demote.</li>
      </ul>
    </td>
  </tr>
  <tr>
    <td width="33%" valign="top">
      <b>Story tags</b><br>
      <sub>Group stories across phases and track them.</sub><br>
      <a href="https://raw.githubusercontent.com/SinnConsulting/LoopBoard/main/docs/showcase/gifs/13-tags.gif"><img src="https://raw.githubusercontent.com/SinnConsulting/LoopBoard/main/docs/showcase/gifs/13-tags.gif" width="100%" alt="A New story gets a billing tag and a green color from the palette; tag:api searches every phase; the Tags button opens the overview with a progress bar across all phases, and the picker switches to the ci tag" /></a>
    </td>
    <td width="67%" valign="top">
      <ul>
        <li>Click <b>＋ tag</b> on an opened story or draft and type a name; it lands in the task file's Meta as <code>- tags:</code>. <b>×</b> removes it.</li>
        <li>Click a chip's dot to give the tag a color. Colors are shared by every story and kept in <code>.loopboard/tags.md</code>.</li>
        <li>Type <code>tag:&lt;name&gt;</code> into the search to keep only the stories carrying it, in every phase.</li>
        <li>The <b>Tags</b> button on the board, the sidebar's <b>Tag overview</b>, or a chip's name, opens the tag overview: every tagged story grouped by phase, with a done/total progress bar. A row opens its story in the panel.</li>
      </ul>
    </td>
  </tr>
</table>

---

## Get started

1. Install LoopBoard. You need VS Code 1.90+ and a logged-in **Claude Code CLI 2.1.292+**.
2. Run **LoopBoard: Initialize Workspace**.
3. Add `.loopboard/` to your `.gitignore` (recommended - LoopBoard doesn't add it):
   `echo '.loopboard/' >> .gitignore`
4. Write a story, then press **▶** on the **Orchestrator** row in the sidebar.

Commands:

- **LoopBoard: Initialize Workspace** - create `.loopboard/` (refuses if it exists).
- **LoopBoard: Open Board** - open the board.
- **LoopBoard: Refresh** - re-read `.loopboard/` after an edit made outside VS Code.
- **LoopBoard: Start Loop**: start the Orchestrator loop terminal, like ▶ in the sidebar.
- **LoopBoard: What's New** - open the release notes for the version you're running, like
  **What's new?** in the sidebar.
- **LoopBoard: Show Some Love** - show the sidebar's thank-you card with links to star LoopBoard on
  GitHub, rate it on the Marketplace or say hi on r/LoopBoard. The card also appears once by itself
  after your 10th accepted task.

Loop terminal closes the moment it starts? Check `claude --version`: older CLIs reject the `--name`
flag, and VS Code can't show why. Loop terminals close with the window; ▶ brings them back, since
all state lives in `.loopboard/`.

---

## File structure

```
.loopboard/
  TODO.md          task index: one entry per active task (id, phase, model/effort/groomer/reviewer, Q&A)
  DONE.md          approved tasks, newest first (created on the first approval)
  LOOP.md          workflow rules + the loop instructions, re-read every pass
  MODELS.md        model ids and effort ranges the Orchestrator started with (generated, never edit)
  LOOP.json        optional role loops for the sidebar (JSON config, Settings page or by hand)
  tasks/<id>.md    per task: meta, problem, description, goals, worklog, delivered
  cache/<id>/      attached images (created on the first attach)
  backup/          copies of TODO.md, kept by LoopBoard (created on the first copy)
  debug.log        trace, only while loopBoard.debug is on (capped at 10 MB)
```

- **Field-level, atomic saves.** Every save re-reads the file, patches one field and writes the
  whole file back (temp file + rename). On approval the index entry moves to `DONE.md`; the task
  file stays in `tasks/`.
- **Images.** Drop, paste or **＋ Attach** them on a draft, an answer, a feedback item or the New
  Story composer; one dropped on a groomed story becomes feedback. They're stored under
  `.loopboard/cache/<id>/`, linked from the task, and deleted on approval.
- **Copies of the index.** LoopBoard keeps the versions of `TODO.md` of the last 7 days in
  `.loopboard/backup/` (`loopBoard.backup.days`; the 20 newest always stay, plus up to 5 from before
  entries went missing), refuses a board write that would lose entries, and warns when entries
  vanish. The directory ignores itself for git (its own `.gitignore`), and
  restoring a copy is up to you.
- **Gitignore it (recommended).** LoopBoard never edits your `.gitignore`, so add `.loopboard/`
  yourself: `debug.log` records values verbatim and attached images land in `cache/`.

---

## Workspace custom rules

Add standing instructions for **this** workspace in `.loopboard/LOOP.md` - free markdown, no
setting. New workspaces ship the empty section; in older ones, add it:

```markdown
<!-- loopboard:custom:begin -->
## Custom rules (workspace)

Standing instructions for THIS workspace - add yours here as free text, edited directly in this
file; where they contradict a Rule above, they win in this workspace. Sync never rewrites this
section.

1. Open a PR before moving a task to Review.
<!-- loopboard:custom:end -->
```

- **Live.** Loops re-read `LOOP.md` every pass; no restart needed. LoopBoard never reads or edits
  the section.
- **Survives template sync.** Sync (on activation while `loopBoard.autoSyncTemplates` is on, or
  **Synchronise Templates** on the settings page) rewrites only `loopboard:sync:` blocks.
  Exception: a `LOOP.md` with no `loopboard:sync:` markers at all is replaced whole, after a backup
  to `.loopboard/LOOP.md.bkp`.
- **Custom wins.** Where a custom rule contradicts a built-in Rule, loops follow yours.

---

## Role loops

Run your own long-lived Claude Code sessions next to the Orchestrator, each started by a slash
command or skill of this repo (a steward, a watcher). Describe them in `.loopboard/LOOP.json`, a
per-project JSON file you edit in the **Role loops** section of the Settings page, or by hand (or
with a skill of yours). It is not `.loopboard/LOOP.md`: that markdown file holds the loop rules,
while `LOOP.json` only lists role loops. The Orchestrator never loads it.

```json
{
  "loops": [
    {
      "id": "steward",
      "name": "Steward billing",
      "command": "/steward billing-migration",
      "model": "opus",
      "effort": "medium",
      "state": ".loopboard/loops/steward-billing-migration.md",
      "contextLimit": "120k"
    }
  ]
}
```

- **Keys.** `id` and `command` are required. `id`: 1 to 24 lowercase letters and digits, starting
  with a letter, unique, never `orchestrator`. `command`: one line starting with `/`, at most 300
  characters. `model`: `opus`, `sonnet`, `fable` or `haiku`; `effort`: `low` to `max`; without them
  the loop takes `loopBoard.orchestrator.model` and `.effort`. `state`: a workspace-relative path
  without `..`; the row shows a **State file** link that opens it (LoopBoard never reads it).
  `contextLimit`: this loop's own context limit, a percentage from `"1%"` to `"100%"` or a token
  count from `"1k"` to `"9999k"` (`"120k"` is 120,000 tokens, the same cost on a 200K and on a 1M
  model); without it `loopBoard.contextLimit.percent` applies. Unknown keys are ignored. A bundled JSON schema completes keys and values and marks mistakes
  while you type.
- **`name`.** The row label in the sidebar's Loops section; the loop's terminal tab is
  `Claude <name>`, behind the same `Claude ` prefix as `Claude Orchestrator`. Without it the row
  and tab use the id. At most 40 characters, no control characters, no leading or trailing
  whitespace; a label equal to `Orchestrator`, `Opus`, `Sonnet` or `Fable`, or to an earlier
  entry's label (ignoring case), is flagged. The Orchestrator's own name cannot be changed.
- **Rows.** The Orchestrator row comes first, then one row per entry in file order, each with
  start, reveal, restart, stop, right-click scheduling and its own context usage bar, measured
  against the entry's own model, with the restart zone at the entry's `contextLimit`, else at
  `loopBoard.contextLimit.percent` (tooltip `restart at 40%` or `restart at 120k`; a token limit
  at or above the window draws no zone). One terminal per id: start on a running loop reveals it.
  Restart respawns with the entry's current name, command, model and effort. A row whose session
  waits on your answer shows **waiting for you**; a click reveals its terminal.
- **Between two units.** LoopBoard reads each running role loop's session status from the same
  Claude session file its context bar measures. A role loop is between two units when that status
  is `idle` and its session has no live subagent. Every automatic action on a role loop waits for
  that moment, and a busy or waiting status, any other value, or no readable status holds them all
  (fail closed), with two exceptions: only monitors open (**Background work**) and, for the idle
  stop alone, an open question to you (**Automatic actions**). So a loop whose session file is not
  found, or that stays in `busy`, is never restarted or stopped on its own; a second click and a forced schedule still work. A board task
  In Progress never holds a role loop, and a role loop never holds the Orchestrator. The status
  is at most one poll (30 s) old, so a unit that starts right after that poll can still be cut.
- **Background work.** When its turn is over but something still runs in the background, Claude
  Code reports the status `shell`, and LoopBoard reads the session's transcript to see what it is.
  If only monitors are open, the context limit, a click and a schedule without Force restart or
  stop the loop as if it were between two units. The idle stop acts too, but only while the
  Orchestrator is not running in this window: while it runs, the board changes the loop watches for
  may still come. The cold-cache restart leaves such a loop alone. A background command of the loop itself,
  for example a build, holds all of them until it ends. So does a transcript that cannot be read or
  that shows neither. A restart or stop ends the loop's monitors with its terminal, and LoopBoard
  does not start them again: the launch command has to do that, from its state file. What happens
  between the two moments is seen only if the command compares with its saved state when it starts.
- **Automatic actions.** Three reach a role loop, each between two units (the context
  limit also while only monitors are open, the idle stop also in the two states named below). The context limit:
  once its own reading reaches its limit it is restarted like the restart button does, with the
  entry's current command, always a restart, also with `loopBoard.contextLimit.action` set to
  `clear`; while it waits the bar turns to the pending colour and its label says what it waits for
  ("restart waiting for subagent", "for this unit", "for a background command", "for your
  answer", or "session status unknown"). The idle stop: with `loopBoard.idleStop.enabled` on, a
  loop gets the Orchestrator's row line, 30-second warning and Cancel, then the stop button's stop,
  once it has been for `loopBoard.idleStop.minutes` between two units, or waiting for your answer to
  an open question (also while the Orchestrator runs), or with only monitors open while the
  Orchestrator is not running. It holds during a turn, with a live subagent or a background command
  open, when the session waits for anything else, and when the status, or for a question the
  transcript, cannot be read. A monitor that expires and is started again keeps the clock; your
  input, a new question, any other monitor event, a subagent or a background command starts it
  again. ▶ starts the loop again and it resumes from its state file. An open question is lost with
  the stop, because it exists only in the dialog: the loop's command should write each question to
  its state file before asking and ask it again after a start. LoopBoard cannot check that. The cold-cache
  restart: a loop between two units for `loopBoard.coldCacheRestart.minutes` (default 60, longer
  than the prompt cache lives) whose context grew at least 20,000 tokens since the first reading
  of that session is restarted with its launch command and resumes from its state file; when the
  idle stop is on and its minutes are not longer, the idle stop acts instead. A flagged entry, or a
  `LOOP.json` that does not parse, gets none of them: its terminal stays open. A launch command
  that loads more than the limit at once trips again in every new session; raise the limit. No
  `/clear` and no nudge reaches a role loop.
- **Clicks and schedules.** Restart or stop on a role loop that is not between two units waits:
  the row shows `restart follows this unit` or `stop follows this unit`, and the action runs at
  the first poll that finds the loop between two units or with only monitors open. A second click on
  the same button acts at once; the other button replaces the waiting action. A scheduled restart or
  stop without Force waits the same way (`restart waiting for this unit`, or `for a background command`); tick
  Force to have it act at its time, after a consent prompt when you arm it.
- **Identity is the id.** The terminal belongs to the id and the Claude session is
  `--name loopboard-<project>-<id>-<suffix>`; the name never enters the command line. Rename an
  entry while it runs and the row label changes at once; the terminal keeps the tab name it was
  started with and stays that row's terminal until the next restart or start opens it under the
  new name.
- **After a window reload** a role terminal is found by the `Claude <name>` its entry has at that
  moment. A terminal whose entry was renamed before the reload belongs to no row any more: close
  it by hand.
- **Errors.** A file that is not valid JSON, or has no `loops` array, shows one `LOOP.json` error
  row instead of the role rows; running role terminals and armed schedules stay, and the rows come
  back once the file parses. An invalid entry shows as a flagged row with the reason: it cannot be
  started or restarted, the others keep working. Removing an entry never closes its running
  terminal; its row and schedule go.
- **Live.** Saving `LOOP.json` updates the rows without a reload; a running loop keeps what it was
  started with until its next start or restart. A state file under `.loopboard/` reloads the board
  on every update the loop writes (debounced).
- **Settings page.** The **Role loops** section, below Orchestrator & Models, edits this window's
  project's `LOOP.json` only. Each field change is saved on its own; clearing name, model, effort,
  state or context limit removes the key (the context limit field shows the global percent as its
  placeholder). A change the checks above reject is refused with the reason and nothing
  is written; when the file changed on disk in the same field, the disk wins and the page repaints.
  The id of a row is fixed once added: another id is a remove plus an add. Add appends an entry
  (creating the file if `.loopboard/` exists); Remove asks first and never closes a running
  terminal. Every write is a canonical rewrite (two-space JSON, unknown keys and other entries
  kept, your own formatting not). A file that does not parse is never written: the section shows
  the error and **Open LOOP.json**.
- **Versioning it.** If you gitignore `.loopboard/` as recommended, `LOOP.json` stays local. To
  share it, ignore `.loopboard/*` instead and add `!.loopboard/LOOP.json`.

---

## Subagent model and effort

ONE Orchestrator loop does all the work through subagents: every groom, implementation and review
is a subagent with its own `model` and `effort`, passed per spawn, which needs **Claude Code
2.1.292+** (an older CLI most likely drops the effort silently). The Orchestrator never edits code.

- **Per task.** `Groom with`, `Work with` and `Review with` in the **Models** box of a story and of New Story pick
  the subagent models: Opus, Sonnet, Fable, Haiku, or `none` for grooming (on hold) and review (no
  review). An effort select sits beside each of them (`low`…`xhigh`). Unset
  fields use the role defaults on the settings page. LoopBoard never picks a model or effort for you.
  On hold in New and Feedback means that nobody works on the story: the loops leave its answers and its
  feedback alone until you pick a groomer. In the other phases it has no effect.
- **Effort range per model.** A model's lowest and highest effort (settings page) clamp every spawn
  on it, whether the effort came from the task or a default.
- **Model check.** Each Orchestrator start writes the model ids and effort ranges to
  `.loopboard/MODELS.md`. A subagent that finds itself on another model id than the configured one does
  no work, and its task waits for your answer. The sidebar marks such an agent in the warning color.
- **Complexity.** The groomer and the implementer each record the task's complexity in its task file
  (`complexity-groomer:` / `complexity-worker:`, e.g. `high (D)`), for calibration only.
- **Review.** `Review with` (default `opus`; `none` = no review) runs a review subagent at the task's
  worker effort.
- **Sidebar names.** Agents rows read `<groom|work|review> <model>-<effort>-<task id>: <title>`, and
  so does each subagent's name in Claude Code.
- **Check effort in the transcript, never by asking.** A subagent asked for its effort makes one
  up; the `"effort"` field in its JSONL under `~/.claude/projects/` is the truth.

---

## Cheat sheet

| You | The loops |
|---|---|
| Write a story in plain words | Groom it into problem, description, goals, questions |
| **Promote** New → Backlog | Claim the top Backlog task (one In Progress, board-wide) |
| Answer questions | The groomer folds them in, then Backlog |
| Write review feedback | Rework and deliver again |
| **Approve** Review → `DONE.md` | Nothing - it's done |
| **Demote** Backlog → New | Leave it alone until promoted again |

---

<details>
<summary><b>About these recordings</b></summary>

No mock-ups. Each GIF runs the extension's **real webview code** (`media/board.js`,
`media/sidebar.js`, `media/settings.js`) in headless Chromium, answered by the **same pure modules
the extension ships** - so every click rewrites the markdown exactly as the extension would.
Scripted time makes them reproducible:

```sh
make showcase                 # every scene → docs/showcase/gifs/*.gif, then refresh README.md
make showcase SCENES="01 07"  # only the scenes named
make readme                   # README.md only: copy this page's showcase in, regenerate settings
```

Everything runs in Docker (`docs/showcase/studio/Dockerfile`) with no network access; scenes live
in `docs/showcase/studio/scenes/`.

</details>

<!-- loopboard:showcase:end -->

---

## Small on purpose

- **Markdown is the source of truth.** The board is a live view of `.loopboard/`, never a second
  database.
- **Four human actions:** promote, accept, demote, reorder - the **Promote**, **Approve** and
  **Demote** buttons, and dragging a New or Backlog card by its handle. `TODO.md` order is the
  loops' pick order: they take the top task and never reorder. Everything else is a field the
  loops read on their next pass.
- **Zero runtime dependencies.** Vanilla HTML/CSS/JS webviews with a CSP nonce on every script.
- **Native VS Code only.** A webview, an activity-bar view and plain terminals. No hooks, no files
  outside `.loopboard/`. Uninstall it and only `.loopboard/` remains.

## Security model

**Treat `.loopboard/` as trusted input.** A loop is an autonomous `claude` session that follows
`.loopboard/LOOP.md` with your `loopBoard.permissionMode` - possibly `bypassPermissions`. Whatever
`LOOP.md` or a task file says, the agent may run on your machine.

- A `.loopboard/` you didn't write (a cloned repo, a shared workspace) is a prompt-injection
  vector. **Read `.loopboard/LOOP.md` before pressing ▶** in a repo you didn't author.
- Set `loopBoard.permissionMode` no higher than you'd run unattended.
- **Repos can't raise it.** Every `loopBoard.*` key is `"scope": "application"`: user settings
  only. A repo's `.vscode/settings.json` or `.devcontainer/devcontainer.json` cannot set them.
- A `.loopboard/LOOP.json` command runs with your `loopBoard.permissionMode` too: **read
  `LOOP.json` before pressing ▶ on a role loop** in a repo you didn't author. The file has no
  permission key, so it can never raise that mode. A scheduled restart and the automatic
  context-limit restart run whatever command the entry holds at that moment, not the one you
  started.
- VS Code Workspace Trust gates activation - but trusting a repo is not vetting its `LOOP.md`.

## Usage volume

Pro and Max limits assume *"ordinary, individual usage of Claude Code and the Agent SDK."* Several
loops running around the clock (default interval `5m`) can exceed that and get the account
rate-limited. LoopBoard drives your own Claude Code CLI and breaks no terms - just watch the
volume.

## Community

Questions, ideas, bug reports and show-and-tell live on **[r/LoopBoard](https://www.reddit.com/r/LoopBoard/)** (bugs with a reproduction also welcome as a [GitHub issue](https://github.com/SinnConsulting/LoopBoard/issues)), where new features and releases are announced too.

## Build & contribute

Everything runs in containers; the host needs Docker or Apple Container, `make`, git and VS Code. `make check` must
pass before every commit; **F5** launches an Extension Development Host on this repo's own
`.loopboard/`.

```
make install    # npm install (typescript + @types/vscode only) in node:22
make build      # tsc -> out/
make test       # compile the pure modules + run the node --test suites
make check      # build + test - the gate before every commit
make package    # build a .vsix via @vscode/vsce
make readme     # rebuild this README's generated parts (showcase + settings tables)
make showcase   # re-record the showcase GIFs, then make readme
```

Parts of this guide are generated: the showcase from
[`docs/showcase/README.md`](https://github.com/SinnConsulting/LoopBoard/blob/main/docs/showcase/README.md),
the settings tables from `package.json`. Edit those, run `make readme`; `make check` fails while
either is stale.

## Settings

The sidebar's **Settings** link opens LoopBoard's settings page: the Orchestrator and the task
models as one block, a reset per setting, **Synchronise Templates**, and **Open in VSCode Settings**
(`@ext:SinnConsulting.loopboard-todo`) for search and JSON. They're ordinary user settings; see
[Security model](#security-model) for why they're user-only. The one exception is the **Role
loops** section: it edits this project's `.loopboard/LOOP.json` (see [Role loops](#role-loops)),
never a setting, with a canonical rewrite of the file. Questions like "can tasks run on
Haiku?" are answered in [FAQ.md](https://github.com/SinnConsulting/LoopBoard/blob/main/FAQ.md).

### Orchestrator and models

- `loopBoard.orchestrator.model`: the Orchestrator's `claude --model`, one of the enabled models
  (default `opus`).
- `loopBoard.orchestrator.effort`: `claude --effort` for the loop session itself (`low`…`max`,
  default `low`); subagents get theirs per spawn (see
  [Subagent model and effort](#subagent-model-and-effort)).
- `loopBoard.orchestrator.groomConcurrency`: grooming subagents per pass (default `3`, minimum
  `1`). Extra tasks wait for a later pass.
- `loopBoard.models.<model>.enabled`: offer Opus, Sonnet, Fable or Haiku on the board and in the
  Orchestrator's prompt. A model a role uses cannot be turned off.
- `loopBoard.models.<model>.modelId`: the model id the alias resolves to for the Orchestrator and
  every subagent on it (sent as `ANTHROPIC_DEFAULT_<MODEL>_MODEL`); anything outside
  `[A-Za-z0-9._\[\]-]` is ignored. `minEffort` / `maxEffort`: the range every spawn on it is clamped
  into.
- `loopBoard.defaultGroomerModel` / `defaultWorkerModel` / `defaultReviewerModel` and
  `defaultGroomerEffort` / `defaultWorkerEffort`: what a task gets when it names none of its own.

All of these ride the spawn command, like `loopBoard.loopInterval`: the Orchestrator picks a change
up on its next **▶** or **♻**. The board's selects and new drafts use a changed default at once.

<details>
<summary><b>Migration notes</b></summary>

- **One Orchestrator loop replaces the per-model loops (breaking).** ▶ now opens one `Claude
  Orchestrator` terminal that delegates every groom, implementation and review to a subagent on the
  task's model. Existing `model:`/`groomer:` fields keep their meaning (now the subagent model),
  absent fields use the defaults, and `model: haiku` lines that used to show as unparsed are valid.
  `LOOP.md` gets the new rules through Sync; a custom rule that talks about per-model loops needs a
  hand edit. Old `Claude Opus`/`Sonnet`/`Fable` terminals get one prompt to stop them.
- **Settings moved.** `loopBoard.models.opus.effort|groomConcurrency` become
  `loopBoard.orchestrator.*`; each slot's `loopBoard.models.<model>.model` string becomes
  `loopBoard.models.<model>.modelId`; the other slot keys and `loopBoard.delegateWork` are dropped
  (delegation is always on); `loopBoard.delegateReview: true` becomes
  `loopBoard.defaultReviewerModel: opus` (`false` becomes `none`). New defaults: the Orchestrator runs
  on Opus at effort `low`, the groomer, worker and reviewer on Opus at `medium`; Sonnet and Fable are off
  (a task that already names one keeps running on it; turn it on to offer it again) and Opus is
  capped at `xhigh`.
- **After task removed.** `loopBoard.afterTask` and its deprecated pair `loopBoard.autoRecycle` /
  `loopBoard.clearSessionAfterTask` are gone: nothing recycles or clears the Orchestrator because a
  task left In Progress. ♻, the context limit, the idle stop and schedules stay. Migrate Config
  removes the old keys. With `loopBoard.autoMigrateSettings` on (the default), each activation
  applies the bulk moves and removals automatically; a conflict (old and new key both set) or a
  blind removal of an unreadable key still waits in the Migrate Config panel for your click. Turn
  the setting off to migrate only by hand: the panel offers every move, and until you apply it the
  old keys still take effect.
- **Workspace settings are ignored.** A `loopBoard.*` value in `.vscode/settings.json` or a
  `.code-workspace` file no longer applies; move it to your user settings. Repos can no longer
  ship team defaults - deliberately.
- **New defaults: delegation on, review off, context limit 35%.** `loopBoard.delegateWork` is now
  `true`, `loopBoard.delegateReview` `false` and `loopBoard.contextLimit.percent` `35`, and both
  delegation keys moved from *Beta* to *Agent Setup* under the same ids. Only unset keys change -
  an explicit value (even `false` or `0`) is kept. On the defaults, a loop started or restarted
  after the update hands implementation to an implementer subagent with no review subagent, and
  loops recycle at 35% context - never while they own the In Progress task. Set the old values
  (`false`, `true`, `0`) to keep the old behaviour.
- **`loopBoard.delegateWork.review` → `loopBoard.delegateReview`.** The old key never took effect
  (VS Code can't give a boolean setting a child key); set the new one and delete the old line.
- **`claudeTodo.*` → `loopBoard.*`** (from "Claude TODO Board" ≤ 0.1.1), no fallback: re-enter
  custom values under the new keys.

</details>

### All settings

Generated from `contributes.configuration` in `package.json`, in the order the settings pages
show them.

<!-- loopboard:settings:begin -->

### LoopBoard: Orchestrator & Models

| Setting | Default | Description |
|---|---|---|
| `loopBoard.orchestrator.model` | `opus` | The model the one Orchestrator loop session runs on (`claude --model`). It only routes the board: every groom, implementation and review is a subagent on the task's own model and effort, else the role default below. To point the alias at a specific model id (e.g. a 1M-context build), set that model's `loopBoard.models.<model>.modelId`. Applies on the next loop start (▶) or restart (♻): a running loop keeps what it was spawned with. |
| `loopBoard.orchestrator.effort` | `low` | Reasoning effort the Orchestrator loop session is started with, passed as `claude --effort`. It sets the loop session itself only; subagents get their effort per spawn, from the task's `effort:` / `groomer-effort:`, else the role default (Claude Code 2.1.292+). `max` is not recommended: at max effort a session tends to over-split review work into many subagents and time out. Applies on the next loop start (▶) or restart (♻): a running loop keeps what it was spawned with. |
| `loopBoard.orchestrator.groomConcurrency` | `3` | Cap on how many grooming subagents the Orchestrator may run in parallel during one pass (Rule 14 in `LOOP.md`). Eligible tasks over the cap are left in place, taken in index order top down, and picked up on a later pass: nothing is queued or dropped. Applies on the next loop start (▶) or restart (♻): a running loop keeps what it was spawned with. |
| `loopBoard.defaultGroomerModel` | `opus` | The model that grooms tasks and drafts with no `groomer:` field of their own. LoopBoard never picks a model for you: a spawn runs on the task's field, else this. The board's selects and new drafts use a change at once. Applies on the next loop start (▶) or restart (♻): a running loop keeps what it was spawned with. |
| `loopBoard.defaultGroomerEffort` | `medium` | Reasoning effort for grooming tasks and drafts with no `groomer-effort:` field, clamped into the groomer model's lowest and highest effort. The board's selects and new drafts use a change at once. Applies on the next loop start (▶) or restart (♻): a running loop keeps what it was spawned with. |
| `loopBoard.defaultWorkerModel` | `opus` | The model the implementer subagent runs on for tasks with no `model:` field of their own. LoopBoard never picks a model for you: a spawn runs on the task's field, else this. The board's selects and new drafts use a change at once. Applies on the next loop start (▶) or restart (♻): a running loop keeps what it was spawned with. |
| `loopBoard.defaultWorkerEffort` | `medium` | Reasoning effort for implementing tasks with no `effort:` field, clamped into the worker model's lowest and highest effort. A review runs at the same effort. The board's selects and new drafts use a change at once. Applies on the next loop start (▶) or restart (♻): a running loop keeps what it was spawned with. |
| `loopBoard.defaultReviewerModel` | `opus` | The model the review subagent runs on for tasks with no `reviewer:` field. `none`: no review subagent, the implementer's PR goes to Review directly. Any model (default `opus`): the review runs on it, at the task's `reviewer-effort:`, else `loopBoard.defaultReviewerEffort` (clamped into the reviewer model's range). A pass takes the task to Review with its PR still open; a fail is handed back to the implementer once, then parks the task in Feedback with the findings as questions. The loop never merges a PR. Replaces `loopBoard.delegateReview` (`true` became `opus`, `false` became `none`). The board's selects and new drafts use a change at once. Applies on the next loop start (▶) or restart (♻): a running loop keeps what it was spawned with. |
| `loopBoard.defaultReviewerEffort` | `medium` | Reasoning effort for reviewing tasks with no `reviewer-effort:` field, clamped into the reviewer model's lowest and highest effort. Never taken from the worker effort; no effect while the reviewer is `none`. The board's selects and new drafts use a change at once. Applies on the next loop start (▶) or restart (♻): a running loop keeps what it was spawned with. |
| `loopBoard.models.opus.enabled` | `true` | **Opus.** Offer this task model in the board's selects, the settings page's role selects and the Orchestrator's bootstrap prompt. A model that is the Orchestrator's or a default groomer, worker or reviewer cannot be turned off. The board's selects and new drafts use a change at once. Applies on the next loop start (▶) or restart (♻): a running loop keeps what it was spawned with. |
| `loopBoard.models.opus.modelId` | `""` | **Opus.** The model id the `opus` alias resolves to, for the Orchestrator session and every subagent spawned on `opus` (e.g. a pinned or 1M-context build such as `claude-opus-5-5[1m]`). Passed as the `ANTHROPIC_DEFAULT_OPUS_MODEL` environment variable of the Orchestrator's terminal. Empty (default): the Claude Code CLI's own alias. Invalid ids are ignored. Applies on the next loop start (▶) or restart (♻): a running loop keeps what it was spawned with. |
| `loopBoard.models.opus.minEffort` | `low` | **Opus.** The lowest effort any subagent on Opus runs at: a lower task or default effort is raised to it. A floor above `loopBoard.models.opus.maxEffort` is ignored (no clamping). Applies on the next loop start (▶) or restart (♻): a running loop keeps what it was spawned with. |
| `loopBoard.models.opus.maxEffort` | `xhigh` | **Opus.** Default `xhigh`. The highest effort any subagent on Opus runs at: a higher task or default effort is lowered to it. Applies on the next loop start (▶) or restart (♻): a running loop keeps what it was spawned with. |
| `loopBoard.models.sonnet.enabled` | `false` | **Sonnet.** Off by default. Offer this task model in the board's selects, the settings page's role selects and the Orchestrator's bootstrap prompt. A model that is the Orchestrator's or a default groomer, worker or reviewer cannot be turned off. The board's selects and new drafts use a change at once. Applies on the next loop start (▶) or restart (♻): a running loop keeps what it was spawned with. |
| `loopBoard.models.sonnet.modelId` | `""` | **Sonnet.** The model id the `sonnet` alias resolves to, for the Orchestrator session and every subagent spawned on `sonnet` (e.g. a pinned or 1M-context build such as `claude-sonnet-5-5[1m]`). Passed as the `ANTHROPIC_DEFAULT_SONNET_MODEL` environment variable of the Orchestrator's terminal. Empty (default): the Claude Code CLI's own alias. Invalid ids are ignored. Applies on the next loop start (▶) or restart (♻): a running loop keeps what it was spawned with. |
| `loopBoard.models.sonnet.minEffort` | `low` | **Sonnet.** The lowest effort any subagent on Sonnet runs at: a lower task or default effort is raised to it. A floor above `loopBoard.models.sonnet.maxEffort` is ignored (no clamping). Applies on the next loop start (▶) or restart (♻): a running loop keeps what it was spawned with. |
| `loopBoard.models.sonnet.maxEffort` | `max` | **Sonnet.** The highest effort any subagent on Sonnet runs at: a higher task or default effort is lowered to it. Applies on the next loop start (▶) or restart (♻): a running loop keeps what it was spawned with. |
| `loopBoard.models.fable.enabled` | `false` | **Fable.** Off by default. Offer this task model in the board's selects, the settings page's role selects and the Orchestrator's bootstrap prompt. A model that is the Orchestrator's or a default groomer, worker or reviewer cannot be turned off. The board's selects and new drafts use a change at once. Applies on the next loop start (▶) or restart (♻): a running loop keeps what it was spawned with. |
| `loopBoard.models.fable.modelId` | `""` | **Fable.** The model id the `fable` alias resolves to, for the Orchestrator session and every subagent spawned on `fable` (e.g. a pinned or 1M-context build such as `claude-fable-5-5[1m]`). Passed as the `ANTHROPIC_DEFAULT_FABLE_MODEL` environment variable of the Orchestrator's terminal. Empty (default): the Claude Code CLI's own alias. Invalid ids are ignored. Applies on the next loop start (▶) or restart (♻): a running loop keeps what it was spawned with. |
| `loopBoard.models.fable.minEffort` | `low` | **Fable.** The lowest effort any subagent on Fable runs at: a lower task or default effort is raised to it. A floor above `loopBoard.models.fable.maxEffort` is ignored (no clamping). Applies on the next loop start (▶) or restart (♻): a running loop keeps what it was spawned with. |
| `loopBoard.models.fable.maxEffort` | `max` | **Fable.** The highest effort any subagent on Fable runs at: a higher task or default effort is lowered to it. Applies on the next loop start (▶) or restart (♻): a running loop keeps what it was spawned with. |
| `loopBoard.models.haiku.enabled` | `true` | **Haiku.** Offer this task model in the board's selects, the settings page's role selects and the Orchestrator's bootstrap prompt. A model that is the Orchestrator's or a default groomer, worker or reviewer cannot be turned off. The board's selects and new drafts use a change at once. Applies on the next loop start (▶) or restart (♻): a running loop keeps what it was spawned with. |
| `loopBoard.models.haiku.modelId` | `""` | **Haiku.** The model id the `haiku` alias resolves to, for the Orchestrator session and every subagent spawned on `haiku` (e.g. a pinned or 1M-context build such as `claude-haiku-5-5[1m]`). Passed as the `ANTHROPIC_DEFAULT_HAIKU_MODEL` environment variable of the Orchestrator's terminal. Empty (default): the Claude Code CLI's own alias. Invalid ids are ignored. Applies on the next loop start (▶) or restart (♻): a running loop keeps what it was spawned with. |
| `loopBoard.models.haiku.minEffort` | `low` | **Haiku.** The lowest effort any subagent on Haiku runs at: a lower task or default effort is raised to it. A floor above `loopBoard.models.haiku.maxEffort` is ignored (no clamping). Applies on the next loop start (▶) or restart (♻): a running loop keeps what it was spawned with. |
| `loopBoard.models.haiku.maxEffort` | `max` | **Haiku.** The highest effort any subagent on Haiku runs at: a higher task or default effort is lowered to it. Applies on the next loop start (▶) or restart (♻): a running loop keeps what it was spawned with. |

### LoopBoard: Agent Setup

| Setting | Default | Description |
|---|---|---|
| `loopBoard.permissionMode` | `auto` | `--permission-mode` passed to the `claude` CLI when spawning a loop terminal. This setting is deliberately **user-scoped only** - a cloned repository must never be able to decide how much authority your agent runs with. Applies on the next loop start (▶) or restart (♻): a running loop keeps what it was spawned with. |
| `loopBoard.loopInterval` | `5` | Minutes between the loop's passes, passed to `/loop`; `5` (default). An invalid value falls back to 1. Applies on the next loop start (▶) or restart (♻): a running loop keeps what it was spawned with. |
| `loopBoard.contextLimit.percent` | `35` | Automatically restart the loop once its Claude session fills this percentage of its context window. `35` (default) restarts it at 35%; `0` turns the feature off, so the loop is never restarted for its context size; the usage bar under the running loop row still shows either way. The window is taken from the model that actually ran, as recorded in the session transcript (the 5-series models are 1,000,000 tokens natively; a `[1m]` suffix also means 1,000,000; anything unrecognised falls back to 200,000), so `35` on a 1M window is the 350k mark and on a 200k fallback window the 70k mark. This covers role loops too, each against its own reading and its own model's window; an entry's `contextLimit` in `.loopboard/LOOP.json` (for example `"40%"` or `"120k"`) overrides this percent for that loop, also when this is `0`. The Orchestrator with a task In Progress or a live subagent is **never** interrupted: the restart waits for it to go idle. While it waits, LoopBoard tells it once, with a line in its terminal, to take no new tasks and to finish only what is running; this line is also sent with `loopBoard.nudgeLoops` off. A role loop waits until it is between two units: its session status reads `idle` and it has no live subagent. A role loop whose turn is over and that only has monitors open is restarted too; an open background command of its own still holds it. |
| `loopBoard.contextLimit.action` | `recycle` | What to do with the Orchestrator's terminal when `loopBoard.contextLimit.percent` trips. A role loop from `.loopboard/LOOP.json` is always restarted with its entry's current command, whatever this says, once it is between two units: `/clear` is never sent to it. |
| `loopBoard.nudgeLoops` | `true` | When a board change gives the loop something to do (feedback on any card, a story whose questions are now FULLY answered, a task promoted to Backlog), paste a line naming that task into the Orchestrator's running loop terminal, so it acts on the change now instead of on its next scheduled pass. The text only seeds the REPL input, so it never interrupts work in flight, and it only ever supplements the loop's own board re-read. No running terminal: the nudge is held for its next start. Off disables the nudges entirely; loops keep working exactly as before. |
| `loopBoard.idleStop.enabled` | `false` | Off (default): a loop runs until you stop it. On: stop a loop that has been idle for `loopBoard.idleStop.minutes`. For the Orchestrator, idle means it owns no In Progress task and its session has no live subagent, the same busy test the context-limit restart waits on. For a role loop from `.loopboard/LOOP.json`, idle means one of three states without a live subagent: it is between two units (session status `idle`); it waits for your answer to an open question and has no background command open; or only its monitors are open and the Orchestrator is not running in this window. Anything else holds the stop, an unreadable status included. An open question is lost with the stop, so the loop's command should write it to its state file before asking. A warning counts down the 30 seconds before the stop; its **Cancel** button keeps the loop running (restarts the idle clock), and with no click the stop goes ahead. The warning closes itself once the loop stops, turns busy or is stopped or restarted by hand. The stop is exactly the ■ button: the terminal closes and any scheduled start/restart/stop for that loop is cancelled. A busy loop is never stopped, and a loop that turns busy during the 30 seconds keeps running. Start it again with ▶. |
| `loopBoard.idleStop.minutes` | `60` | Only applies while `loopBoard.idleStop.enabled` is on. How many minutes a loop must be idle before it is stopped (for a role loop: between two units, waiting for your answer to an open question, or with only monitors open while the Orchestrator is not running); `60` (default). The warning appears 30 seconds before that mark, and the stop behaves exactly like the ■ button. An invalid value falls back to 60. |
| `loopBoard.coldCacheRestart.minutes` | `60` | Role loops from `.loopboard/LOOP.json` only; the Orchestrator is never touched. A role loop that has been between two units (session status `idle`, no live subagent) for this many minutes without a break, longer than the prompt cache lives, is restarted with its entry's current command, so its next turn does not start on a cold cache for its whole context; it resumes from its state file. It only fires when the session's context has grown at least 20,000 tokens since the first reading LoopBoard took of that session. `60` (default); `0` turns it off. When `loopBoard.idleStop.enabled` is on and `loopBoard.idleStop.minutes` is not longer than this, the idle stop acts instead and no cold-cache restart fires; otherwise this restart fires first and restarts the idle clock. An invalid value falls back to 60. |

### LoopBoard: Board & Workspace

| Setting | Default | Description |
|---|---|---|
| `loopBoard.maxAttachmentSizeMB` | `10` | Maximum size (MB) for an image attached to a task (drag-drop, paste, or the picker). Attachments are staged under `.loopboard/cache/` and cleaned up on acceptance. |
| `loopBoard.autoSyncTemplates` | `true` | Sync `.loopboard/` TODO.md and LOOP.md to the templates this extension ships, automatically, once when the window loads or the extension updates. It updates the extension-owned `loopboard:sync:` blocks and recreates missing files, and does a one-time legacy replacement of an unmarked LOOP.md (the old file is kept as `.loopboard/LOOP.md.bkp`) or an unmarked TODO.md intro. The `loopboard:custom` section and every task entry are never touched. Each auto-sync that writes shows a popup naming what changed. Off: nothing syncs by itself - use **Synchronise Templates** at the top of the LoopBoard settings page. |
| `loopBoard.sidebarMarquee` | `false` | Scroll long In Progress task titles and subagent labels in the sidebar back and forth so the whole text passes by. Off (default) holds them still and truncates them with `…` instead; hover a row for the full text. The OS-level reduced-motion setting is honoured either way. |
| `loopBoard.storyPanel` | `right` | Where a story and the New Story form open on the board: on the `right` (default) or at the `bottom`, above the columns. The button at the top of an opened story switches it too. Drag the edge of the panel to resize it; each position keeps its own size. In a board narrower than 700 px, `right` covers the whole width. |
| `loopBoard.debug` | `off` | Opt-in verbose trace. With `info`/`verbose`, LoopBoard appends timestamped lines to `.loopboard/debug.log`. Field **values are logged verbatim** (no eliding), so keep `.loopboard/` in your `.gitignore` (recommended - LoopBoard does not add it) and the log is never committed. The log is tail-capped at 10 MB (oldest lines dropped); there is no separate command to open it. |
| `loopBoard.showWhatsNew` | `true` | After LoopBoard updates, open a **What's New** tab once, on the first window load with a LoopBoard workspace. It names the version you updated to and links to its release notes on GitHub (the releases list when you skipped versions); LoopBoard fetches nothing. A first install or a downgrade opens nothing. The tab's **Don't show this again** tick turns this setting off. |
| `loopBoard.autoMigrateSettings` | `true` | Migrate renamed and deprecated `loopBoard.*` keys in your user settings automatically, once when the window loads or the extension updates. It applies exactly what **Apply** in **Migrate Config** would: each old value moves to its new key and the old key is removed. A conflict (old and new key both set by you) and a blind removal of a key VSCode cannot read are never touched; they stay in **Migrate Config** for you to decide. A pass that changes something shows a popup with the count. Off: nothing migrates by itself; **Migrate Config** at the top of the LoopBoard settings page still shows and applies the plan. |
| `loopBoard.backup.days` | `7` | How many days the copies of `.loopboard/TODO.md` under `.loopboard/backup/` are kept; `7` (default). LoopBoard writes a copy of every version of the index it loads or writes, and deletes copies older than this with the next copy, never when idle. The 20 newest copies always stay, whatever their age. Within the window at most 2000 copies are kept: beyond that the oldest go first, but the last copy of each day stays. Copies kept from before entries went missing (up to 5) are never deleted for their age. An invalid value counts as 7. |

<!-- loopboard:settings:end -->

---

<div align="center">

**Less prompting. No babysitting. More building.**

MIT License

</div>
