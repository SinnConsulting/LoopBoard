// Context-usage measurement for loop terminals (t-2b89) — pure logic only. NEVER import `vscode`
// or node typings here: this module is compiled by tsconfig.test.json (`types: []`) into out-test/
// and unit-tested.
//
// Claude Code persists no context number anywhere the extension can ask for it. What it DOES write
// is (a) one `~/.claude/sessions/<pid>.json` per LIVE process — session identity only, removed when
// the process exits — and (b) the transcript `~/.claude/projects/<encoded cwd>/<sessionId>.jsonl`,
// whose last main-chain assistant line carries the token counts. So the measurement is: match a
// LoopBoard slot to its session file by the `--name` we spawned it with, follow its `sessionId` to
// the transcript, and read the tail. Both file layouts are internal to Claude Code and documented
// here BY OBSERVATION only (macOS, CLI 2.1.260) — every read is guarded and a miss must degrade to
// "no indicator, no restart", never to an error.

import { LoopId } from './model';

const PROJECT_MAX = 24;

// Workspace folder name -> shell-safe `[a-z0-9-]` segment (t-194f). The name is spliced unquoted
// into the `claude` line, so nothing else may pass; truncated so the session name stays short.
export function sanitizeProject(raw: string): string {
  const s = String(raw ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+/, '')
    .slice(0, PROJECT_MAX)
    .replace(/-+$/, '');
  return s || 'workspace';
}

// The `--name` prefix of a loop terminal's `claude` invocation, and what we look for in the
// session JSON: `loopboard-<project>-<loop>`. The project segment keeps another workspace's loop
// from reading as a second orchestrator in Claude Code's cross-session notice (t-194f).
export function sessionName(loop: LoopId, project: string): string {
  return `loopboard-${sanitizeProject(project)}-${loop}`;
}

// The name a terminal is actually SPAWNED with (t-x1t1): `loopboard-<loop>-<suffix>`, unique per
// spawn. The bare `sessionName(loop, project)` above stays the PREFIX both this and `matchesSlot` build on,
// so it must never grow a suffix of its own.
//
// Why a suffix at all: the `--name` registry is global to `~/.claude/sessions/`, not per workspace,
// so a second VSCode window running LoopBoard on a different folder takes `loopboard-opus` first and
// this window's session is registered as `<name>-<word>-<word>` with `nameSource: "collision"` for
// its whole life — the bar then never resolves. A recycle respawning while the old process still
// holds the name does the same. A globally unique name removes both causes at once.
export function spawnSessionName(loop: LoopId, project: string, suffix: string): string {
  return `${sessionName(loop, project)}-${suffix}`;
}

// Four hex characters from an injected random value in [0, 1) — `Math.random()` at the call site,
// so this stays pure and unit-testable. There is no `crypto` here (zero runtime deps, no
// `@types/node`, `types: []`), and hex reads differently from the CLI's own `<word>-<word>`
// collision suffixes, which makes a REAL collision visible in a session file.
//
// The contract is the charset: the result is spliced UNQUOTED into the shell line by
// `buildClaudeBase`, so `[0-9a-f]` only — for every input, including NaN and out-of-range values.
export function sessionSuffix(random: number): string {
  const clamped = Number.isFinite(random) ? Math.min(Math.max(random, 0), 1) : 0;
  const n = Math.min(Math.floor(clamped * 0x10000), 0xffff);
  return n.toString(16).padStart(4, '0');
}

// NOTE: the transcript's directory is deliberately NOT derived from the workspace path. Claude Code
// encodes it as `[^a-zA-Z0-9]` -> `-`, hash-suffixes anything past 200 chars, and canonicalises
// git-worktree roots first — reproducing that here was wrong for any path containing a `.`, `_` or
// space (t-2b89 review), and silently so: a mismatch just means "no bar, ever". The reader instead
// looks up the transcript BY SESSION ID across `~/.claude/projects/*/`, which needs no encoding
// rules at all.

// Context window of a slot. Nothing on disk records it — Claude Code computes it in-process from
// its own model registry — so it has to be derived from the model id, and the `[1m]` SUFFIX alone
// is not enough: the 5-series models carry a 1M window natively with no suffix (observed against a
// live `--model sonnet` loop whose CLI status line read `61k/1000k`, and against the registry
// entries inside the 2.1.261 CLI: opus-4-6/4-7/4-8, opus-5, sonnet-4-6, sonnet-5 and fable-5 are
// all 1e6, while opus-4-1/4-5 and sonnet-4-0/4-5 are 200k). Getting this wrong is not cosmetic —
// a 200k assumption on a 1M model reports 5x the real percentage and trips a threshold restart
// four times too early.
export const DEFAULT_WINDOW = 200000;
export const LARGE_WINDOW = 1000000;
// Model ids known to carry the 1M window natively, matched as substrings of the transcript's
// `message.model` (e.g. `claude-sonnet-5`) or of the configured `--model` string (e.g. `sonnet`).
// A model missing from this list falls back to 200k, which is the conservative direction for the
// INDICATOR but the eager one for the threshold — hence the list is kept explicit and is checked
// against the CLI whenever a new model ships.
// `haiku-5` (t-0e99): Claude Haiku 5.5 carries a 1M window (Anthropic model table, 2026-10-06), and
// the orchestrator's `--model` may name it.
const LARGE_WINDOW_MODELS = ['opus-5', 'sonnet-5', 'fable-5', 'haiku-5', 'opus-4-6', 'opus-4-7', 'opus-4-8', 'sonnet-4-6'];

// `transcriptModel` is the model id of the line we actually measured (`message.model`) and is
// preferred when present: it is what ran, whereas the configured `--model` string may be an alias
// (`sonnet`), an org name, or simply out of date relative to a still-running terminal.
export function windowSizeFor(modelString: string, transcriptModel?: string): number {
  const id = (transcriptModel || modelString || '').toLowerCase();
  if (/\[1m\]/i.test(modelString) || /\[1m\]/i.test(id)) return LARGE_WINDOW;
  // A bare alias resolves through the same list: `sonnet` alone is today's Sonnet 5 (1M), and the
  // task model ids (`opus`/`sonnet`/`fable`/`haiku`) are exactly those aliases.
  const alias = ({ opus: 'opus-5', sonnet: 'sonnet-5', fable: 'fable-5', haiku: 'haiku-5' } as Record<string, string>)[id];
  const needle = alias || id;
  return LARGE_WINDOW_MODELS.some((m) => needle.includes(m)) ? LARGE_WINDOW : DEFAULT_WINDOW;
}

// What a `~/.claude/sessions/<pid>.json` tells us. Only these three fields are load-bearing; the
// rest of that file (messaging socket, peer protocol, timestamps) is none of our business.
export interface SessionPointer {
  sessionId: string;
  cwd: string;
  name: string;
  updatedAt: number; // ms epoch; 0 when the file carries no usable timestamp
}

export function parseSessionPointer(text: string): SessionPointer | undefined {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return undefined;
  }
  const o = raw as { sessionId?: unknown; cwd?: unknown; name?: unknown; updatedAt?: unknown } | null;
  if (!o || typeof o.sessionId !== 'string' || typeof o.cwd !== 'string') return undefined;
  const stamp = typeof o.updatedAt === 'number' ? o.updatedAt : Date.parse(String(o.updatedAt ?? ''));
  return {
    sessionId: o.sessionId,
    cwd: o.cwd,
    name: typeof o.name === 'string' ? o.name : '',
    updatedAt: Number.isFinite(stamp) ? (stamp as number) : 0,
  };
}

// Several session files can match one slot: two VSCode windows on the same folder, or a stale
// `<pid>.json` left behind by a SIGKILLed process. Taking whichever the directory listed first
// showed another process's number and could fire a spurious restart on a healthy loop (t-2b89
// review), so the freshest `updatedAt` wins. Ties keep the first match: with no timestamps to
// separate them there is nothing better to go on. Only used as is for a terminal whose spawn name
// is unknown (`pickPointer`).
export function newestPointer(pointers: SessionPointer[]): SessionPointer | undefined {
  let best: SessionPointer | undefined;
  for (const p of pointers) if (!best || p.updatedAt > best.updatedAt) best = p;
  return best;
}

// Among the slot's pointers, only the one THIS spawn wrote counts (t-24da): a leftover session of
// another spawn of the same slot (a background or orphaned `claude` that outlived its terminal) can
// live for days, and before the new process has written its own file it was the newest match, so
// its reading tripped a second restart about 1 s after every start. `spawnName` is the `--name`
// the terminal was spawned with; the `-` tail is Claude Code's collision rename of that name. No
// own pointer yet means no reading, the "no indicator, no restart" degradation. A terminal this
// extension instance did not spawn (revived across a window reload) has no known name and keeps
// the newest prefix match.
export function pickPointer(
  matches: SessionPointer[],
  spawnName: string | undefined
): { pointer?: SessionPointer; foreign: SessionPointer[] } {
  if (!spawnName) return { pointer: newestPointer(matches), foreign: [] };
  const own = matches.filter((p) => p.name === spawnName || p.name.startsWith(spawnName + '-'));
  return { pointer: newestPointer(own), foreign: matches.filter((p) => !own.includes(p)) };
}

// A session file belongs to a slot when it names the workspace AND carries our `--name`. The cwd
// test alone can never separate two slots — every loop terminal spawns in the workspace root.
//
// The name is matched as a PREFIX, not exactly. Two things put a suffix after `loopboard-<slot>`:
//
//  1. Our own per-spawn suffix (`spawnSessionName`, t-x1t1) — every live session has one.
//  2. A session that DID collide before/without that fix. Claude Code (2.1.263, observed) never
//     fails on a taken `--name`; it registers `<name>-<word>-<word>` with `nameSource: "collision"`
//     and keeps it for the whole session. The dominant cause is CROSS-WORKSPACE — the `--name`
//     registry is global to `~/.claude/sessions/`, so a second VSCode window running LoopBoard on a
//     different folder collides on the same slot name; a recycle respawning 400 ms after dispose,
//     while the old process is still shutting down, is the secondary one. An exact match lost the
//     bar for the rest of such a session, so the prefix is kept as the rescue for them.
//
// Loop names never nest, so the prefix is only ambiguous against a `-`-separated suffix, exactly
// the shape of both cases above. A legacy per-model session (`loopboard-opus-…`) never matches.
// The prefix also admits every OTHER spawn of the slot; `pickPointer` narrows to this spawn.
export function matchesSlot(pointer: SessionPointer, workspaceCwd: string, loop: LoopId, project: string): boolean {
  if (pointer.cwd !== workspaceCwd) return false;
  const name = sessionName(loop, project);
  return pointer.name === name || pointer.name.startsWith(name + '-');
}

export interface ContextUsage {
  used: number; // tokens currently in the window
  model: string; // `message.model` of the line we measured, e.g. 'claude-opus-5'
}

// Current context size = the LAST main-chain assistant line's input + cache-read + cache-creation
// tokens. Output tokens are not part of the window, and `isSidechain: true` lines belong to
// subagents whose usage is a different context entirely — both are excluded.
//
// `tail` may begin mid-line (callers decode only the last chunk of a multi-MB transcript), so the
// first line is dropped unless the tail is the whole file. Returns undefined when nothing parses —
// an unreadable or reshaped transcript means "no measurement", never an error.
export function parseTranscriptUsage(tail: string, isWholeFile = false): ContextUsage | undefined {
  const lines = tail.split('\n');
  const first = isWholeFile ? 0 : 1;
  for (let i = lines.length - 1; i >= first; i--) {
    const line = lines[i].trim();
    if (!line) continue;
    let raw: unknown;
    try {
      raw = JSON.parse(line);
    } catch {
      continue;
    }
    const o = raw as { type?: unknown; isSidechain?: unknown; message?: { model?: unknown; usage?: Record<string, unknown> } } | null;
    if (!o || o.type !== 'assistant' || o.isSidechain === true) continue;
    const usage = o.message?.usage;
    if (!usage) continue;
    const num = (k: string): number => (typeof usage[k] === 'number' ? (usage[k] as number) : 0);
    const used = num('input_tokens') + num('cache_read_input_tokens') + num('cache_creation_input_tokens');
    if (used <= 0) continue;
    return { used, model: typeof o.message?.model === 'string' ? (o.message.model as string) : '' };
  }
  return undefined;
}

// Percent of the window in use, rounded to a whole number and clamped — a post-compaction or
// reshaped transcript must never produce a NaN or a 4000% row.
export function contextPercent(used: number, window: number): number {
  if (!(window > 0)) return 0;
  return Math.max(0, Math.min(100, Math.round((used / window) * 100)));
}

// The sidebar row's one-line indicator, e.g. `ctx 56k / 200k · 28%`. Kept here (like
// describeSchedule) so the wording is unit-tested and the webview stays a renderer.
export function describeContext(used: number, window: number, pending = false): string {
  const k = (n: number) => `${Math.round(n / 1000)}k`;
  return `ctx ${k(used)} / ${k(window)} · ${contextPercent(used, window)}%${pending ? ' · restart waiting for task' : ''}`;
}

// The wording for the configured threshold, shown as the orange zone's tooltip on the bar so the
// zone is never an unexplained colour. Empty when the feature is off (`percent: 0`) — the bar then
// carries no zone at all, because there is no point at which the session would be restarted.
export function describeThreshold(threshold: number, action: ContextAction): string {
  if (threshold <= 0) return '';
  return `${action === 'clear' ? '/clear' : 'restart'} at ${threshold}%`;
}

// What to do with a loop whose context crossed the threshold: a soft `/clear` or a hard restart. A
// hard `stop` is deliberately not offered: an automatic action must never leave a slot silently dead.
export type ContextAction = 'clear' | 'recycle';
export const CONTEXT_ACTIONS: ContextAction[] = ['clear', 'recycle'];
export function sanitizeContextAction(value: unknown): ContextAction {
  return typeof value === 'string' && (CONTEXT_ACTIONS as string[]).includes(value) ? (value as ContextAction) : 'recycle';
}

// `loopBoard.contextLimit.percent`: 0 (or anything out of range/non-numeric) = the feature is off
// and no loop is ever restarted for its context size; the indicator still renders.
export function sanitizeContextPercent(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  const rounded = Math.round(value);
  if (rounded < 1 || rounded > 100) return 0;
  return rounded;
}

// Whether a measurement should trip a restart. `trippedSession` is the session id that already
// tripped: the hysteresis that stops a loop from being restarted again and again while its
// measured value stays above the threshold in the SAME session.
export function shouldTrip(
  percent: number,
  threshold: number,
  sessionId: string,
  trippedSession: string | undefined
): boolean {
  if (threshold <= 0) return false;
  if (percent < threshold) return false;
  return trippedSession !== sessionId;
}

// Whether a reading is the ENDED session's echo (t-c7a2). A restart disposes the terminal and
// respawns 400 ms later, and both terminal events poll — seconds before the new `claude` has
// written its own session file. Until then the only file matching our `--name` + cwd is the old
// one (still shutting down, or left behind by a SIGKILL), so the reader resolves the ended
// session's id and its transcript still reads at the pre-restart number. That stale value used to
// count as a fresh trip, because every restart path ALSO wipes the `trippedSession` marker that
// would have suppressed it.
//
// Since t-24da the reader resolves only the pointer of the current spawn's `--name`, so a respawn
// no longer reads the old process at all; this guard still covers `/clear` (same process and name,
// new id) and a poll between `dispose()` and the close event.
//
// The test is exact rather than time-based on purpose: a session id never comes back. `/clear`
// mints a new id in the same process (t-2b89, decisions/loops.md) and a respawn is a new process,
// so a reading carrying the id we just ended can only be the old file being read again. The
// timings, by contrast, are all guesses — boot is 3.5 s, SIGHUP shutdown is unknown, `/clear` is
// 1.5 s plus the CLI's own work.
export function isStaleSession(readingSessionId: string, endedSession: string | undefined): boolean {
  return endedSession !== undefined && endedSession === readingSessionId;
}

// The down edge that re-arms the hysteresis. Keying it on the session id alone assumed every reset
// starts a NEW session, which is not guaranteed: `/clear` reuses the process, and auto-compaction
// drops usage inside the same session id — either way the loop climbed back over the threshold and
// could never trip again (t-2b89 review). Re-arm once a reading comes back below the threshold,
// with a small band so a value hovering on the line cannot restart the loop every poll.
export const TRIP_RESET_BAND = 5;
export function shouldClearTrip(percent: number, threshold: number): boolean {
  if (threshold <= 0) return false;
  return percent <= Math.max(0, threshold - TRIP_RESET_BAND);
}
