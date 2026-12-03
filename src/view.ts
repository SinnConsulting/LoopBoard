import { workerHead } from './subagents';
// Board -> lean webview payload, plus attention/badge computation. No vscode imports
// (takes primitives) so it stays easy to reason about.
import {
  Board, DoneEntry, Task, Phase, Model, GroomerValue, ReviewerValue, TaskEffort, Effort, LoopId, TaskDefaults,
  TagEntry, normalizeTag, resolveWorker, ResolvedModel,
} from './model';

export interface WebTask {
  id: string;
  phase: Phase;
  isDraft: boolean;
  title: string;
  checked: boolean;
  hasDetailFile: boolean;
  model: Model | null;
  effort: TaskEffort | null; // worker effort (t-0e99); null = the default
  groomer: GroomerValue | null; // 'none' = on hold (t-65a2): no loop grooms this task
  groomerEffort: TaskEffort | null;
  reviewer: ReviewerValue | null; // 'none' = no review subagent
  reviewerEffort: TaskEffort | null;
  added: string | null;
  started: string | null;
  completed: string | null;
  worklog: string[];
  links: string[];
  dependsOn: { id: string; met: boolean }[];
  tags: string[]; // normalized tag names (t-0b10); [] when none, Done entries included
  // The four story sections of the task file (t-2191, t-24da), always strings ('' when the section
  // is absent): the board renders each read-only fold only when it has text.
  problem: string;
  description: string;
  goals: string;
  approach: string;
  questions: { text: string; answer: string; answered: boolean; suggestions: string[] }[];
  feedback: string[]; // one item per `feedback:` line (t-ae10), any phase; [] when none
  delivered: string | null;
  unparsedLines: string[] | null;
  // Right-click Promote (t-39e2): true while the controller holds a session-only auto-promote arm
  // for this task. The webview never guesses it; the Promote button shows a spinner instead of the
  // check. Always false outside New.
  autoPromote: boolean;
}

export interface LoopStatus {
  id: LoopId;
  name: string;
  running: boolean;
  hint: string; // `<model> · <effort>` the next spawn uses (t-0e99)
  // Scheduled-restart state (t-77d1), filled in by the controller from its in-memory schedule map —
  // session-only, never persisted. `restart` is null when nothing is armed; otherwise it carries the
  // settings so re-opening that button's popover shows them, plus a rendered one-line indicator.
  // One schedule per loop: arming from any of the three buttons replaces whatever was armed.
  restart?: {
    action: 'start' | 'restart' | 'stop'; // which button armed it
    minutes: number;
    repeat: boolean;
    force: boolean;
    pending: boolean; // fired but held back — this model owns the In-Progress task (force off)
    label: string;    // e.g. "restart in 30m · every 30m", from describeSchedule()
  } | null;
  // Context usage of this slot's live Claude session (t-2b89), filled in by the controller from its
  // poll. Absent/null whenever there is no measurement — the loop is stopped, or its session file
  // or transcript could not be located — so the row shows nothing rather than a "0%" lie.
  // `pending` = the threshold tripped while the loop is busy (a task In Progress or a live
  // subagent), so the restart is waiting for the idle edge (an automatic restart is NEVER forced).
  // `threshold` is `loopBoard.contextLimit.percent` — 0 when the feature is off. Above 0 the bar
  // paints everything from that mark rightwards as the orange restart zone, so the row shows not
  // just how full the context is but where the session will be restarted.
  context?: {
    used: number;
    window: number;
    percent: number;
    pending: boolean;
    label: string; // e.g. "ctx 56k / 200k · 28%", from describeContext()
    threshold: number;
    thresholdLabel: string; // e.g. "restart at 80%", from describeThreshold(); '' when off
  } | null;
  // Live Agent-tool subagents of this slot's session (t-sbag), filled in by the controller from the
  // same poll. LIVE ONLY — never a finished one: the list exists to explain a held-back restart, so
  // an empty array means the sidebar's Agents section shows nothing for this slot. Nested agents
  // are listed flat. Each entry is `describeAgent()`'s output, recomputed per repaint so the
  // duration ticks between polls.
  agents?: { id: string; label: string; head: string; title: string; model: string; duration: string }[];
  // Idle-stop clock of this slot (t-2dd4), filled in by the controller. Null whenever the feature
  // is off, the loop is stopped, or the slot is busy (In-Progress task or live subagent) — there is
  // then no clock to show. `label` is `describeIdle()`'s output ("idle 12m · stop at 60m",
  // "stopping in 30s"); `stopping` = the 30 s warning is up.
  idle?: { label: string; stopping: boolean } | null;
}

// One catalogue tag (t-0b10): a tag in the registry or in use. `open` counts index tasks of any
// phase (drafts included), `done` counts DONE.md tasks — every one, not just the 50 the Done tab shows.
export interface WebTag {
  name: string;
  color: string | null; // a TagColor, or null = neutral chip
  open: number;
  done: number;
}

// One row of the tag overview: the task's other tags, its unanswered-question count and its worker
// model (the default worker model when it names none).
export interface WebTagRow {
  id: string;
  isDraft: boolean;
  title: string;
  tags: string[];
  unanswered: number;
  model: Model;
}

export interface WebTagOverview {
  total: number;
  done: number;
  phases: Record<Phase, WebTagRow[]>;
}

export interface WebBoard {
  todoMissing?: boolean; // set by the controller; offers the scaffold button in the UI
  helpUrl?: string; // set by the controller; sidebar Help button target
  // Set by the controller (t-b6fa): the sidebar's "Show some love" card, or null for none. `final` =
  // the one re-show after "Maybe later" (no second "Maybe later"); `onDemand` = the command's card;
  // `loved` = a link was clicked on the automatic card, which stays with only Close until dismissed.
  love?: { count: number; final: boolean; onDemand: boolean; loved: boolean } | null;
  maxAttachmentSizeMB?: number; // set by the controller; lets the composer reject an oversized
  // attachment at attach time instead of only at Save Draft (t-5f50)
  sidebarMarquee?: boolean; // set by the controller; opts the sidebar's long labels into scrolling (t-9a29)
  cardsStartCollapsed?: boolean; // set by the controller; card state of a phase tab with no saved
  // Collapse all / Expand all, and a change of it resets every tab (t-c8fd)
  workspaceName: string;
  // The five per-task defaults (t-0e99): what an absent routing field resolves to, and what each
  // board select labels its `default (<value>)` option with.
  defaultWorkerModel: Model;
  defaultWorkerEffort: Effort;
  defaultGroomerModel: Model;
  defaultGroomerEffort: Effort;
  defaultReviewerModel: ReviewerValue;
  defaultReviewerEffort: Effort;
  models: Model[]; // enabled task model ids, for the board/composer/draft model selects
  phases: Record<Phase, WebTask[]>;
  // Tag catalogue (t-0b10): registry tags plus every tag in use, sorted. `tagsInUse` is the sorted
  // names some active or Done task carries — empty keeps the sidebar's Tags entry hidden even with
  // a non-empty registry. `tagOverviews` has one entry per tag in use.
  tags: WebTag[];
  tagsInUse: string[];
  tagOverviews: Record<string, WebTagOverview>;
  loops: LoopStatus[];
  badge: BadgeInfo;
  concurrency: ConcurrencyStatus;
}

// Board-wide view of the GLOBAL SINGLE-TASK LIMIT (LOOP.md Rule 2): at most one task may be
// In Progress board-wide. The extension cannot enforce it (loops claim by writing the
// markdown), but it surfaces the state so a human sees when the limit is holding back prepared
// work — or being breached.
export interface ConcurrencyStatus {
  // Tasks currently phase: inprogress, each with its worker model and effort as the orchestrator
  // spawns them (t-0e99: the defaults for an absent field, clamped into the model's effort range).
  inProgress: { id: string; title: string; model: Model; effort: Effort; head: string }[];
  skipped: { id: string; title: string }[]; // Backlog tasks a loop would start but the limit blocks
  breached: boolean; // more than one task In Progress at once — the limit is being violated
  message: string | null; // "Active Queue: <id> ($MODEL), ..." — only when >1 relevant task (Rule 2)
}

export interface BadgeInfo {
  count: number;
  newCount: number;
  draftCount: number;
  feedbackUnanswered: number;
  reviewCount: number;
  newUnanswered: number;
}

function doneIdSet(board: Board): Set<string> {
  const s = new Set<string>();
  for (const e of board.done) if (e.id) s.add(e.id);
  return s;
}

function taskToWeb(t: Task, doneIds: Set<string>, armed: ReadonlySet<string>): WebTask {
  return {
    id: t.id,
    phase: t.phase,
    isDraft: t.isDraft,
    title: t.title,
    checked: t.checked,
    hasDetailFile: t.hasDetailFile,
    model: t.model ?? null,
    effort: t.effort ?? null,
    groomer: t.groomer ?? null,
    groomerEffort: t.groomerEffort ?? null,
    reviewer: t.reviewer ?? null,
    reviewerEffort: t.reviewerEffort ?? null,
    added: t.added ?? null,
    started: t.started ?? null,
    completed: t.completed ?? null,
    worklog: t.worklog,
    links: t.links,
    dependsOn: t.dependsOn.map((id) => ({ id, met: doneIds.has(id) })),
    tags: t.tags ?? [],
    problem: t.problem ?? '',
    description: t.description ?? '',
    goals: t.goals ?? '',
    approach: t.approach ?? '',
    questions: t.questions.map((q) => ({ text: q.text, answer: q.answer, answered: q.answer.trim().length > 0, suggestions: q.suggestions || [] })),
    feedback: t.feedback,
    delivered: t.delivered ?? null,
    unparsedLines: t.unknownLines.length ? t.unknownLines.map((l) => l.replace(/^\s*- ?/, '').trim()) : null,
    autoPromote: armed.has(t.id),
  };
}

function doneEntryToWeb(e: DoneEntry, doneIds: Set<string>): WebTask {
  return {
    id: e.id,
    phase: 'done',
    isDraft: false,
    title: e.title,
    checked: e.checked,
    hasDetailFile: false,
    model: e.model ?? null,
    effort: null,
    groomer: e.groomer ?? null,
    groomerEffort: null,
    reviewer: null,
    reviewerEffort: null,
    added: null,
    started: null,
    completed: e.completed ?? null,
    worklog: [],
    links: [],
    dependsOn: [],
    tags: e.tags ?? [],
    problem: e.problem ?? '',
    description: e.description ?? '',
    goals: e.goals ?? '',
    approach: e.approach ?? '',
    questions: [],
    feedback: [],
    delivered: e.delivered ?? null,
    unparsedLines: e.unknownLines.length ? e.unknownLines.map((l) => l.replace(/^\s*- ?/, '').trim()) : null,
    autoPromote: false,
  };
}

const PIPELINE: Phase[] = ['new', 'backlog', 'inprogress', 'feedback', 'review', 'done'];

function tagsOf(t: { tags?: string[] }): string[] {
  return t.tags ?? [];
}

// Sorted names of the tags some active or Done task carries.
export function tagsInUse(board: Board): string[] {
  const set = new Set<string>();
  for (const t of board.tasks) for (const g of tagsOf(t)) set.add(g);
  for (const e of board.done) for (const g of tagsOf(e)) set.add(g);
  return [...set].sort();
}

// Registry tags plus every tag in use, sorted, each with its color and its open/Done counts.
export function tagCatalogue(board: Board, registry: TagEntry[] = board.tagRegistry ?? []): WebTag[] {
  const names = new Set<string>([...registry.map((e) => e.name), ...tagsInUse(board)]);
  return [...names].sort().map((name) => ({
    name,
    color: registry.find((e) => e.name === name)?.color ?? null,
    open: board.tasks.filter((t) => tagsOf(t).includes(name)).length,
    done: board.done.filter((e) => tagsOf(e).includes(name)).length,
  }));
}

// The tagged task ids per phase, in pipeline order, for one tag across the whole board (a draft is
// a New task; every DONE.md entry is Done). An unused tag yields total 0 and empty phases.
export function tagOverview(board: Board, tag: string): { tag: string; total: number; done: number; phases: Record<Phase, string[]> } {
  const name = normalizeTag(tag);
  const phases: Record<Phase, string[]> = { new: [], backlog: [], inprogress: [], feedback: [], review: [], done: [] };
  for (const t of board.tasks) if (tagsOf(t).includes(name)) phases[t.phase].push(t.id);
  for (const e of board.done) if (tagsOf(e).includes(name)) phases.done.push(e.id);
  const total = PIPELINE.reduce((n, p) => n + phases[p].length, 0);
  return { tag: name, total, done: phases.done.length, phases };
}

function overviewRows(board: Board, tag: string, defaultModel: Model): WebTagOverview {
  const o = tagOverview(board, tag);
  const rows: Record<Phase, WebTagRow[]> = { new: [], backlog: [], inprogress: [], feedback: [], review: [], done: [] };
  for (const p of PIPELINE) {
    for (const id of o.phases[p]) {
      const t = p === 'done' ? board.done.find((e) => e.id === id) : board.tasks.find((x) => x.id === id);
      if (!t) continue;
      rows[p].push({
        id,
        isDraft: t.isDraft,
        title: t.title,
        tags: tagsOf(t).filter((g) => g !== o.tag),
        unanswered: t.questions.filter((q) => q.answer.trim().length === 0).length,
        model: t.model ?? defaultModel,
      });
    }
  }
  return { total: o.total, done: o.done, phases: rows };
}

export function computeBadge(board: Board): BadgeInfo {
  const newCount = board.tasks.filter((t) => t.phase === 'new' && !t.isDraft).length;
  const draftCount = board.tasks.filter((t) => t.phase === 'new' && t.isDraft).length;
  const feedbackUnanswered = board.tasks.filter(
    (t) => t.phase === 'feedback' && t.questions.some((q) => q.answer.trim().length === 0)
  ).length;
  const reviewCount = board.tasks.filter((t) => t.phase === 'review').length;
  // Already covered by newCount (every non-draft New task) — not added into `count`, only
  // surfaced as its own field so the sidebar can render a separate "— New" attention row (not
  // merged w/ Feedback).
  const newUnanswered = board.tasks.filter(
    (t) => t.phase === 'new' && t.questions.some((q) => q.answer.trim().length === 0)
  ).length;
  return {
    count: newCount + draftCount + feedbackUnanswered + reviewCount,
    newCount,
    draftCount,
    feedbackUnanswered,
    reviewCount,
    newUnanswered,
  };
}

export function computeConcurrency(
  board: Board,
  defaultModel: Model,
  defaultEffort: Effort = 'medium',
  models: readonly ResolvedModel[] = [],
): ConcurrencyStatus {
  const defaults = { worker: defaultModel, workerEffort: defaultEffort };
  const inProgress = board.tasks
    .filter((t) => t.phase === 'inprogress')
    .map((t) => {
      const w = resolveWorker(t, defaults, models);
      return { id: t.id, title: t.title, ...w, head: workerHead(w.model, w.effort) };
    });
  // Prepared work a loop would pick up next: claimable Backlog tasks. Only "skipped" while
  // something is already In Progress (otherwise a loop is free to start them).
  const skipped =
    inProgress.length >= 1
      ? board.tasks.filter((t) => t.phase === 'backlog').map((t) => ({ id: t.id, title: t.title }))
      : [];
  const breached = inProgress.length > 1;
  let message: string | null = null;
  // Only worth surfacing when something else is queued behind the in-progress task(s) — a single
  // task executing with nothing waiting isn't an "Active Queue" worth a line.
  if (inProgress.length >= 1 && skipped.length >= 1) {
    message = `Active Queue: ${inProgress.map((t) => `${t.id} (${t.model})`).join(', ')}`;
  }
  return { inProgress, skipped, breached, message };
}

export function toWebviewBoard(
  board: Board,
  workspaceName: string,
  defaults: TaskDefaults,
  loops: LoopStatus[],
  models: Model[] = [],
  // Task ids holding an auto-promote arm (t-39e2), from the controller's session-only map.
  autoPromote: ReadonlySet<string> = new Set(),
  // Every model's effort floor/ceiling (t-0e99 FB7), so In Progress shows the effort actually spawned.
  resolved: readonly ResolvedModel[] = []
): WebBoard {
  const doneIds = doneIdSet(board);
  const phases: Record<Phase, WebTask[]> = {
    new: [],
    inprogress: [],
    feedback: [],
    backlog: [],
    review: [],
    done: [],
  };
  for (const t of board.tasks) {
    phases[t.phase].push(taskToWeb(t, doneIds, autoPromote));
  }
  phases.done = board.done.slice(0, 50).map((e) => doneEntryToWeb(e, doneIds));

  const inUse = tagsInUse(board);
  const tagOverviews: Record<string, WebTagOverview> = {};
  for (const tag of inUse) tagOverviews[tag] = overviewRows(board, tag, defaults.worker);

  return {
    workspaceName,
    defaultWorkerModel: defaults.worker,
    defaultWorkerEffort: defaults.workerEffort,
    defaultGroomerModel: defaults.groomer,
    defaultGroomerEffort: defaults.groomerEffort,
    defaultReviewerModel: defaults.reviewer,
    defaultReviewerEffort: defaults.reviewerEffort,
    models,
    phases,
    tags: tagCatalogue(board),
    tagsInUse: inUse,
    tagOverviews,
    loops,
    badge: computeBadge(board),
    concurrency: computeConcurrency(board, defaults.worker, defaults.workerEffort, resolved),
  };
}
