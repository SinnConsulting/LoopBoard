<div align="center">

<img src="https://raw.githubusercontent.com/SinnConsulting/LoopBoard/main/media/loopboard-icon-128.png" alt="LoopBoard logo" width="96" />

# LoopBoard

[![Publish to Marketplace](https://github.com/SinnConsulting/LoopBoard/actions/workflows/publish.yml/badge.svg)](https://github.com/SinnConsulting/LoopBoard/actions/workflows/publish.yml) [![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](https://github.com/SinnConsulting/LoopBoard/blob/main/LICENSE) [![runtime deps: 0](https://img.shields.io/badge/runtime%20deps-0-brightgreen.svg)](#what-runs-on-your-machine) [![Reddit: r/LoopBoard](https://img.shields.io/badge/reddit-r%2FLoopBoard-FF4500?logo=reddit&logoColor=white)](https://www.reddit.com/r/LoopBoard/)

**Turn your backlog into reviewed code with Claude Code.**

You write tasks and make the decisions. Claude plans, builds, tests and reviews.<br>
All of it on a board in VS Code.

[![Install in VS Code](https://img.shields.io/badge/Install_in-VS_Code-0098FF?style=for-the-badge)](https://vscode.dev/redirect?url=vscode:extension/SinnConsulting.loopboard-todo) [![Browse in the Marketplace](https://img.shields.io/badge/Browse_in_the-Marketplace-24292F?style=for-the-badge)](https://marketplace.visualstudio.com/items?itemName=SinnConsulting.loopboard-todo)

[Get started](#get-started) · [Your own agents](#run-your-own-agents-beside-it) · [All demos](https://github.com/SinnConsulting/LoopBoard/blob/main/docs/showcase/README.md)

</div>

<p align="center">
  <a href="https://raw.githubusercontent.com/SinnConsulting/LoopBoard/main/docs/showcase/gifs/01-the-loop.gif"><img src="https://raw.githubusercontent.com/SinnConsulting/LoopBoard/main/docs/showcase/gifs/01-the-loop.gif" width="860" alt="A story is promoted, built by a subagent, delivered to Review and approved" /></a>
</p>

<p align="center"><b>Describe → Promote → Build → Review → Approve</b><br><sub>The real board, 15 seconds. The Claude session is simulated.</sub></p>

## See it work

<table>
  <tr>
    <td width="50%" valign="top">
      <b>It asks instead of guessing</b><br>
      Write one sentence. Claude turns it into a problem, a plan and goals, and puts open decisions on the story. Often one click answers them.<br><br>
      <a href="https://raw.githubusercontent.com/SinnConsulting/LoopBoard/main/docs/showcase/gifs/02-new-story.gif"><img src="https://raw.githubusercontent.com/SinnConsulting/LoopBoard/main/docs/showcase/gifs/02-new-story.gif" width="100%" alt="A story opened on the right with one open question and two suggested answers" /></a>
    </td>
    <td width="50%" valign="top">
      <b>You get a delivery, not a chat log</b><br>
      Each task arrives with what was built and a link to its branch or pull request. By default a review agent has already checked it against the goals.<br><br>
      <a href="https://raw.githubusercontent.com/SinnConsulting/LoopBoard/main/docs/showcase/gifs/05-review.gif"><img src="https://raw.githubusercontent.com/SinnConsulting/LoopBoard/main/docs/showcase/gifs/05-review.gif" width="100%" alt="A task in Review with its delivery notes and the Approve button" /></a>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <b>Follow a topic across the board</b><br>
      Tag stories, give tags a color and see how far each topic is.<br><br>
      <a href="https://raw.githubusercontent.com/SinnConsulting/LoopBoard/main/docs/showcase/gifs/13-tags.gif"><img src="https://raw.githubusercontent.com/SinnConsulting/LoopBoard/main/docs/showcase/gifs/13-tags.gif" width="100%" alt="The tag overview with a progress bar across all phases" /></a>
    </td>
    <td width="50%" valign="top">
      <b>Leave it running</b><br>
      Every loop shows how full its context is and restarts itself at the limit you set. Right-click ▶ ♻ ■ to schedule a start, restart or stop.<br><br>
      <a href="https://raw.githubusercontent.com/SinnConsulting/LoopBoard/main/docs/showcase/gifs/10-schedule.gif"><img src="https://raw.githubusercontent.com/SinnConsulting/LoopBoard/main/docs/showcase/gifs/10-schedule.gif" width="66%" alt="The schedule menu of the Orchestrator's restart button" /></a>
    </td>
  </tr>
</table>

**Also on the board:** model and effort per task for planning, building and reviewing · drag to set the order · right-click **Promote** to promote a story as soon as its questions are settled · screenshots by paste or drop · plain Markdown files you can edit by hand.

## Run your own agents beside it

The Orchestrator builds your backlog. Add **role loops** for everything else: any Claude Code skill in your project becomes an agent with its own row, model, context bar and restart.

<p align="center">
  <a href="https://raw.githubusercontent.com/SinnConsulting/LoopBoard/main/docs/showcase/gifs/14-role-loops.gif"><img src="https://raw.githubusercontent.com/SinnConsulting/LoopBoard/main/docs/showcase/gifs/14-role-loops.gif" width="860" alt="A news radar and a security reviewer run beside the Orchestrator; the reviewer's finding sends a task back to work" /></a>
</p>

| Agent | What it does, without being asked | Runs |
|---|---|---|
| [**News radar**](https://github.com/SinnConsulting/LoopBoard/blob/main/docs/examples/role-loops/news-fetch/SKILL.md) | Reads your feeds and adds only what is new to a digest | every 30 min, Haiku |
| [**Topic reviewer**](https://github.com/SinnConsulting/LoopBoard/blob/main/docs/examples/role-loops/review-topic/SKILL.md) | Checks delivered work for one topic, for example security, and sends it back with a finding. You approve | every 15 min, Opus |
| [**Issue triage**](https://github.com/SinnConsulting/LoopBoard/blob/main/docs/examples/role-loops/issue-triage/SKILL.md) | Turns new GitHub issues into draft stories. You promote | every 20 min, Haiku |

One entry in `.loopboard/LOOP.json`, or one row on the Settings page, is all it takes:

```json
{
  "loops": [
    { "id": "news", "name": "News radar",
      "command": "/loop 30m /news-fetch",
      "model": "haiku", "effort": "low",
      "state": ".loopboard/loops/news.md" }
  ]
}
```

[Copy an example →](https://github.com/SinnConsulting/LoopBoard/blob/main/docs/examples/role-loops) · [How role loops work →](https://github.com/SinnConsulting/LoopBoard/blob/main/docs/guide.md#role-loops)

## Get started

1. **Install [LoopBoard](https://marketplace.visualstudio.com/items?itemName=SinnConsulting.loopboard-todo)** and open your project in VS Code. You need VS Code 1.90+ and a logged-in Claude Code CLI 2.1.292+.
2. **Initialize.** Run `LoopBoard: Initialize Workspace`, then `LoopBoard: Open Board`.
3. **Write a story.** Click **New Story** and describe a small improvement with a clear result:

   > When a search has no matches, show "No results found" and a button to clear the search. Add a test.

4. **Start the loop.** Press **▶** beside **Orchestrator** in the sidebar. Claude turns your text into a plan with goals and asks what it cannot decide.
5. **Promote it.** Claude builds the story on its own branch and delivers it to **Review**.
6. **Approve it, or send it back** with feedback. You merge the code yourself.

LoopBoard keeps everything in a `.loopboard/` folder. Add it to your `.gitignore` if it should stay local.

## What runs on your machine

LoopBoard is an MIT-licensed VS Code extension with zero runtime dependencies. It starts your own Claude Code CLI in a VS Code terminal, so all agent work counts toward your Claude usage. More loops and more reviews mean more usage.

- **You set the permission mode**, in your user settings. A cloned repository can never raise it.
- **Read before you press ▶** in a project you did not write: `.loopboard/LOOP.md` and `.loopboard/LOOP.json` tell the agents what to do.
- **Loops stop with the window.** Your tasks stay in `.loopboard/`.

[Read the security model →](https://github.com/SinnConsulting/LoopBoard/blob/main/docs/guide.md#security-model)

## Help and reference

| Looking for | Go to |
|---|---|
| Every feature as a short demo | [Feature demos](https://github.com/SinnConsulting/LoopBoard/blob/main/docs/showcase/README.md) |
| Every setting | [Settings reference](https://github.com/SinnConsulting/LoopBoard/blob/main/docs/guide.md#settings) |
| Your own agents in detail | [Role loops](https://github.com/SinnConsulting/LoopBoard/blob/main/docs/guide.md#role-loops) |
| Rules for your project | [Workspace custom rules](https://github.com/SinnConsulting/LoopBoard/blob/main/docs/guide.md#workspace-custom-rules) |
| Models and effort | [Subagent configuration](https://github.com/SinnConsulting/LoopBoard/blob/main/docs/guide.md#subagent-model-and-effort) and [FAQ](https://github.com/SinnConsulting/LoopBoard/blob/main/FAQ.md) |
| A bug | [Open a GitHub issue](https://github.com/SinnConsulting/LoopBoard/issues) |
| Questions and ideas | [r/LoopBoard](https://www.reddit.com/r/LoopBoard/) |

## Build and contribute

You need Docker or Apple Container, `make`, Git and VS Code. The toolchain runs in containers.

```sh
make install    # Install development dependencies in a container
make check      # Build and run tests
make package    # Build an installable .vsix
```

Use **F5** to launch an Extension Development Host. [Contributor instructions](https://github.com/SinnConsulting/LoopBoard/blob/main/docs/guide.md#build--contribute)

---

**Have a task you have been putting off? Give it a place on the board.**

[Install LoopBoard](https://marketplace.visualstudio.com/items?itemName=SinnConsulting.loopboard-todo) · [Share what you build](https://www.reddit.com/r/LoopBoard/)
