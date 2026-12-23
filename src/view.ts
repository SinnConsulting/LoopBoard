import { StoryPanelView } from './storypanel';
import { workerHead } from './subagents';
import {
  Board, DoneEntry, Task, Phase, Model, GroomerValue, ReviewerValue, TaskEffort, Effort, LoopId, TaskDefaults,
  TagEntry, normalizeTag, resolveWorker, ResolvedModel, GROOMER_HOLD,
} from './model';

export interface WebDependency {
  id: string;
  met: boolean;
  phase: Phase | null;
  draft: boolean;
}

export interface WebTask {
  id: string;
  phase: Phase;
  isDraft: boolean;
  title: string;
  checked: boolean;
  hasDetailFile: boolean;
  model: Model | null;
  effort: TaskEffort | null;
  groomer: GroomerValue | null;
  groomerEffort: TaskEffort | null;
  reviewer: ReviewerValue | null;
  reviewerEffort: TaskEffort | null;
  added: string | null;
  started: string | null;
  completed: string | null;
  worklog: string[];
  links: string[];
  dependsOn: WebDependency[];
  tags: string[];
  problem: string;
  description: string;
  goals: string;
  approach: string;
  questions: { text: string; answer: string; answered: boolean; suggestions: string[] }[];
  feedback: string[];
  delivered: string | null;
  unparsedLines: string[] | null;
  autoPromote: boolean;
  waitsFor: WaitsFor;
}

export type WaitsFor = 'questions' | 'review' | 'promote' | null;

export interface LoopStatus {
  id: LoopId;
  name: string;
  running: boolean;
  hint: string;
  role?: boolean;
  problem?: string;
  hasState?: boolean;
  restart?: {
    action: 'start' | 'restart' | 'stop';
    minutes: number;
    repeat: boolean;
    force: boolean;
    pending: boolean;
    label: string;
  } | null;
  context?: {
    used: number;
    window: number;
    percent: number;
    pending: boolean;
    label: string;
    threshold: number;
    thresholdLabel: string;
  } | null;
  agents?: { id: string; label: string; head: string; title: string; model: string; duration: string; mismatch?: string }[];
  modelsHint?: string;
  idle?: { label: string; stopping: boolean } | null;
  waitingClick?: { action: 'restart' | 'stop'; label: string } | null;
  mark?: { kind: 'waiting' | 'questions'; label: string } | null;
}

export interface WebTag {
  name: string;
  color: string | null;
  open: number;
  done: number;
}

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
  todoMissing?: boolean;
  helpUrl?: string;
  love?: { count: number; final: boolean; onDemand: boolean; loved: boolean } | null;
  maxAttachmentSizeMB?: number;
  sidebarMarquee?: boolean;
  storyPanel?: StoryPanelView;
  doneTotal: number;
  workspaceName: string;
  defaultWorkerModel: Model;
  defaultWorkerEffort: Effort;
  defaultGroomerModel: Model;
  defaultGroomerEffort: Effort;
  defaultReviewerModel: ReviewerValue;
  defaultReviewerEffort: Effort;
  models: Model[];
  phases: Record<Phase, WebTask[]>;
  tags: WebTag[];
  tagsInUse: string[];
  tagOverviews: Record<string, WebTagOverview>;
  loops: LoopStatus[];
  badge: BadgeInfo;
  concurrency: ConcurrencyStatus;
}

export interface ConcurrencyStatus {
  inProgress: { id: string; title: string; model: Model; effort: Effort; head: string }[];
  skipped: { id: string; title: string }[];
  breached: boolean;
  message: string | null;
}

export interface BadgeInfo {
  count: number;
  questions: number;
  review: number;
  promote: number;
  feedbackUnanswered: number;
  newUnanswered: number;
}

export function waitsFor(t: Task): WaitsFor {
  const open = t.questions.some((q) => q.answer.trim().length === 0);
  if (open && (t.phase === 'new' || t.phase === 'feedback')) return 'questions';
  if (t.feedback.length > 0) return null;
  if (t.phase === 'review') return 'review';
  if (t.phase === 'new' && !t.isDraft && t.questions.length === 0 && t.groomer !== GROOMER_HOLD) return 'promote';
  return null;
}

function doneIdSet(board: Board): Set<string> {
  const s = new Set<string>();
  for (const e of board.done) if (e.id) s.add(e.id);
  return s;
}

function dependencyToWeb(id: string, doneIds: ReadonlySet<string>, activeTasks: ReadonlyMap<string, Task>): WebDependency {
  if (doneIds.has(id)) return { id, met: true, phase: 'done', draft: false };
  const target = activeTasks.get(id);
  return { id, met: false, phase: target?.phase ?? null, draft: target?.isDraft ?? false };
}

function taskToWeb(t: Task, doneIds: Set<string>, activeTasks: ReadonlyMap<string, Task>, armed: ReadonlySet<string>): WebTask {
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
    dependsOn: t.dependsOn.map((id) => dependencyToWeb(id, doneIds, activeTasks)),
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
    waitsFor: waitsFor(t),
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
    waitsFor: null,
  };
}

const PIPELINE: Phase[] = ['new', 'backlog', 'inprogress', 'feedback', 'review', 'done'];

function tagsOf(t: { tags?: string[] }): string[] {
  return t.tags ?? [];
}

export function tagsInUse(board: Board): string[] {
  const set = new Set<string>();
  for (const t of board.tasks) for (const g of tagsOf(t)) set.add(g);
  for (const e of board.done) for (const g of tagsOf(e)) set.add(g);
  return [...set].sort();
}

export function tagCatalogue(board: Board, registry: TagEntry[] = board.tagRegistry ?? []): WebTag[] {
  const names = new Set<string>([...registry.map((e) => e.name), ...tagsInUse(board)]);
  return [...names].sort().map((name) => ({
    name,
    color: registry.find((e) => e.name === name)?.color ?? null,
    open: board.tasks.filter((t) => tagsOf(t).includes(name)).length,
    done: board.done.filter((e) => tagsOf(e).includes(name)).length,
  }));
}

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

export function describeQuestionsMark(badge: BadgeInfo): string {
  const n = badge.feedbackUnanswered + badge.newUnanswered;
  if (n < 1) return '';
  return n === 1 ? '1 task waits on your answers' : `${n} tasks wait on your answers`;
}

export function computeBadge(board: Board): BadgeInfo {
  const waits = board.tasks.map((t) => ({ phase: t.phase, why: waitsFor(t) })).filter((w) => w.why !== null);
  const of = (why: WaitsFor, phase?: Phase) => waits.filter((w) => w.why === why && (!phase || w.phase === phase)).length;
  return {
    count: waits.length,
    questions: of('questions'),
    review: of('review'),
    promote: of('promote'),
    feedbackUnanswered: of('questions', 'feedback'),
    newUnanswered: of('questions', 'new'),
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
  const skipped =
    inProgress.length >= 1
      ? board.tasks.filter((t) => t.phase === 'backlog').map((t) => ({ id: t.id, title: t.title }))
      : [];
  const breached = inProgress.length > 1;
  let message: string | null = null;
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
  autoPromote: ReadonlySet<string> = new Set(),
  resolved: readonly ResolvedModel[] = []
): WebBoard {
  const doneIds = doneIdSet(board);
  const activeTasks = new Map(board.tasks.filter((t) => t.phase !== 'done').map((t) => [t.id, t]));
  const phases: Record<Phase, WebTask[]> = {
    new: [],
    inprogress: [],
    feedback: [],
    backlog: [],
    review: [],
    done: [],
  };
  for (const t of board.tasks) {
    phases[t.phase].push(taskToWeb(t, doneIds, activeTasks, autoPromote));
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
    doneTotal: board.done.length,
    tags: tagCatalogue(board),
    tagsInUse: inUse,
    tagOverviews,
    loops,
    badge: computeBadge(board),
    concurrency: computeConcurrency(board, defaults.worker, defaults.workerEffort, resolved),
  };
}
