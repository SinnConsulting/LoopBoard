# Three role loops to copy

A role loop is your own Claude Code session beside the Orchestrator. LoopBoard starts the `command`
of its [`LOOP.json`](LOOP.json) entry once; the repeat comes from Claude Code's own `/loop`, which
runs the skill again on its interval.

| Skill | Interval | State file |
|---|---|---|
| [`news-fetch`](news-fetch/SKILL.md) | 30 minutes, Haiku | `.loopboard/loops/news.md` |
| [`review-topic`](review-topic/SKILL.md) | 15 minutes, Opus | `.loopboard/loops/security.md` |
| [`issue-triage`](issue-triage/SKILL.md) | 20 minutes, Haiku | `.loopboard/loops/triage.md` |

## Set one up

1. Copy the skill folder to `.claude/skills/<name>/` in your project and commit it.
2. Copy its entry from [`LOOP.json`](LOOP.json) into your `.loopboard/LOOP.json`, or add a row under
   **Role loops** on the Settings page.
3. For the news radar, put your feeds into `news/feeds.txt`, one address per line
   ([example](news-fetch/feeds.txt)).
4. Press **▶** on the new row in the sidebar.

## Good to know

- **Restarts.** At its context limit, or after 60 idle minutes with a cold cache, LoopBoard restarts
  the loop with the same command in a fresh session. That starts a new `/loop` schedule at once, so
  each skill keeps its memory in the state file and stops when the pass is not due. Keep the
  interval under 60 minutes.
- **Lifetime.** A loop runs only while the VS Code window is open and the machine is awake. A `/loop`
  schedule expires after 30 days (7 days before Claude Code 2.1.330); a restart renews it. The idle
  stop, off by default, ends a loop that stays idle.
- **Skill flag.** Do not set `disable-model-invocation: true` in these skills: a scheduled pass could
  not run them.
- **Usage.** Every 30 minutes means 48 passes a day on your own Claude usage.
- **Safety.** Feeds, issues and diffs are untrusted text in a session that runs with
  `loopBoard.permissionMode`. The skills treat them as data and write only their own output, the
  state file or a line on the board. No example moves a task: you promote and you approve.
