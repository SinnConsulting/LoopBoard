
export type Phase = 'new' | 'inprogress' | 'feedback' | 'backlog' | 'review' | 'done';

export type Model = 'opus' | 'sonnet' | 'fable' | 'haiku';

export const BUILTIN_MODELS: { id: Model; label: string }[] = [
  { id: 'opus', label: 'Opus' },
  { id: 'sonnet', label: 'Sonnet' },
  { id: 'fable', label: 'Fable' },
  { id: 'haiku', label: 'Haiku' },
];

export const BUILTIN_MODEL_IDS: Model[] = BUILTIN_MODELS.map((m) => m.id);

export const GROOMER_HOLD = 'none';
export const NO_REVIEW = 'none';
export type GroomerValue = Model | typeof GROOMER_HOLD;
export type ReviewerValue = Model | typeof NO_REVIEW;

export function isModel(v: unknown): v is Model {
  return typeof v === 'string' && (BUILTIN_MODEL_IDS as string[]).includes(v);
}
export function isGroomerValue(v: unknown): v is GroomerValue {
  return v === GROOMER_HOLD || isModel(v);
}
export function isReviewerValue(v: unknown): v is ReviewerValue {
  return v === NO_REVIEW || isModel(v);
}

export const TASK_EFFORT_LEVELS = ['low', 'medium', 'high', 'xhigh'] as const;
export type TaskEffort = (typeof TASK_EFFORT_LEVELS)[number];
export function isTaskEffort(v: unknown): v is TaskEffort {
  return typeof v === 'string' && (TASK_EFFORT_LEVELS as readonly string[]).includes(v);
}

export type LoopId = string;
export const LOOPS: { id: LoopId; label: string }[] = [{ id: 'orchestrator', label: 'Orchestrator' }];
export const LOOP_IDS: LoopId[] = LOOPS.map((l) => l.id);

export function isLoopId(x: unknown): x is LoopId {
  return typeof x === 'string' && (LOOP_IDS as string[]).includes(x);
}

const MODEL_STRING_RE = /^[A-Za-z0-9._[\]-]+$/;
export function isValidModelString(s: string): boolean {
  return MODEL_STRING_RE.test(s);
}

export const EFFORT_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
export type Effort = (typeof EFFORT_LEVELS)[number];
export function isValidEffort(s: unknown): s is Effort {
  return typeof s === 'string' && (EFFORT_LEVELS as readonly string[]).includes(s);
}

export interface EffortRange {
  minEffort: Effort;
  maxEffort: Effort;
}
export const FULL_EFFORT_RANGE: EffortRange = { minEffort: 'low', maxEffort: 'max' };

export function sanitizeEffortRange(min: unknown, max: unknown, dflt: EffortRange = FULL_EFFORT_RANGE): EffortRange {
  const lo = isValidEffort(min) ? min : dflt.minEffort;
  const hi = isValidEffort(max) ? max : dflt.maxEffort;
  return EFFORT_LEVELS.indexOf(lo) > EFFORT_LEVELS.indexOf(hi)
    ? { minEffort: dflt.minEffort, maxEffort: dflt.maxEffort }
    : { minEffort: lo, maxEffort: hi };
}

export const MODEL_DEFAULTS: Record<Model, { enabled: boolean } & EffortRange> = {
  opus: { enabled: true, minEffort: 'low', maxEffort: 'xhigh' },
  sonnet: { enabled: false, minEffort: 'low', maxEffort: 'max' },
  fable: { enabled: false, minEffort: 'low', maxEffort: 'max' },
  haiku: { enabled: true, minEffort: 'low', maxEffort: 'max' },
};

export function isNarrowed(r: EffortRange): boolean {
  return r.minEffort !== FULL_EFFORT_RANGE.minEffort || r.maxEffort !== FULL_EFFORT_RANGE.maxEffort;
}

export function clampEffort(effort: Effort, r: EffortRange): Effort {
  const at = EFFORT_LEVELS.indexOf(effort);
  const lo = EFFORT_LEVELS.indexOf(r.minEffort);
  const hi = EFFORT_LEVELS.indexOf(r.maxEffort);
  return EFFORT_LEVELS[Math.min(hi, Math.max(lo, at))];
}

export interface ModelConfigObject {
  enabled?: boolean;
  modelId?: string;
  minEffort?: string;
  maxEffort?: string;
}
export type ModelsConfig = Record<string, ModelConfigObject | undefined>;

export function aliasEnvVar(model: Model): string {
  return `ANTHROPIC_DEFAULT_${model.toUpperCase()}_MODEL`;
}

export const DEFAULT_GROOM_CONCURRENCY = 3;
export const MAX_GROOM_CONCURRENCY = 99;
export function sanitizeGroomConcurrency(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value)) return DEFAULT_GROOM_CONCURRENCY;
  if (value < 1 || value > MAX_GROOM_CONCURRENCY) return DEFAULT_GROOM_CONCURRENCY;
  return value;
}

export function readModelsConfig(get: <T>(key: string, dflt: T) => T, set?: SetLookup): ModelsConfig {
  const cfg: ModelsConfig = {};
  for (const id of BUILTIN_MODEL_IDS) {
    let modelId = get<string>(`models.${id}.modelId`, '');
    if (!modelId && set) {
      const legacy = set(`models.${id}.model`);
      if (typeof legacy === 'string' && legacy.trim() !== id) modelId = legacy;
    }
    cfg[id] = {
      enabled: get<boolean>(`models.${id}.enabled`, MODEL_DEFAULTS[id].enabled),
      modelId,
      minEffort: get<string>(`models.${id}.minEffort`, MODEL_DEFAULTS[id].minEffort),
      maxEffort: get<string>(`models.${id}.maxEffort`, MODEL_DEFAULTS[id].maxEffort),
    };
  }
  return cfg;
}

export interface ResolvedModel extends EffortRange {
  id: Model;
  label: string;
  enabled: boolean;
  modelId: string;
}

export function resolveModels(config?: ModelsConfig): ResolvedModel[] {
  const cfg = config || {};
  return BUILTIN_MODELS.map((m) => {
    const c = cfg[m.id];
    const id = typeof c?.modelId === 'string' ? c.modelId.trim() : '';
    return {
      id: m.id,
      label: m.label,
      enabled: typeof c?.enabled === 'boolean' ? c.enabled : MODEL_DEFAULTS[m.id].enabled,
      modelId: id && isValidModelString(id) ? id : '',
      ...sanitizeEffortRange(c?.minEffort, c?.maxEffort, MODEL_DEFAULTS[m.id]),
    };
  });
}

export function aliasEnv(models: readonly ResolvedModel[]): Record<string, string> {
  const env: Record<string, string> = {};
  for (const m of models) if (m.modelId) env[aliasEnvVar(m.id)] = m.modelId;
  return env;
}

export function effortRangeOf(models: readonly ResolvedModel[], model: Model): EffortRange {
  const m = models.find((r) => r.id === model);
  return m ? { minEffort: m.minEffort, maxEffort: m.maxEffort } : { ...FULL_EFFORT_RANGE };
}

export function enabledModels(config?: ModelsConfig): ResolvedModel[] {
  return resolveModels(config).filter((m) => m.enabled);
}

export type SetLookup = (key: string) => unknown;

export interface OrchestratorConfig {
  model: Model;
  effort: Effort;
  groomConcurrency: number;
}

export const ORCHESTRATOR_DEFAULTS: OrchestratorConfig = { model: 'opus', effort: 'low', groomConcurrency: DEFAULT_GROOM_CONCURRENCY };

export function resolveOrchestrator(set: SetLookup): OrchestratorConfig {
  const pick = (key: string): unknown => {
    const v = set(`orchestrator.${key}`);
    return v !== undefined ? v : set(`models.opus.${key}`);
  };
  const model = set('orchestrator.model');
  const effort = pick('effort');
  return {
    model: isModel(model) ? model : ORCHESTRATOR_DEFAULTS.model,
    effort: isValidEffort(effort) ? effort : ORCHESTRATOR_DEFAULTS.effort,
    groomConcurrency: sanitizeGroomConcurrency(pick('groomConcurrency')),
  };
}

export interface TaskDefaults {
  groomer: Model;
  groomerEffort: Effort;
  worker: Model;
  workerEffort: Effort;
  reviewer: ReviewerValue;
  reviewerEffort: Effort;
}

export const TASK_DEFAULTS: TaskDefaults = {
  groomer: 'opus',
  groomerEffort: 'medium',
  worker: 'opus',
  workerEffort: 'medium',
  reviewer: 'opus',
  reviewerEffort: 'medium',
};

export function resolveTaskDefaults(set: SetLookup): TaskDefaults {
  const legacy = set('defaultModel');
  const model = (key: string, dflt: Model, fallback?: unknown): Model => {
    const v = set(key);
    if (v !== undefined) return isModel(v) ? v : dflt;
    return isModel(fallback) ? fallback : dflt;
  };
  const effort = (key: string, dflt: Effort): Effort => {
    const v = set(key);
    return isValidEffort(v) ? v : dflt;
  };
  const reviewerSet = set('defaultReviewerModel');
  const legacyReview = set('delegateReview');
  const reviewer: ReviewerValue = reviewerSet !== undefined
    ? (isReviewerValue(reviewerSet) ? reviewerSet : TASK_DEFAULTS.reviewer)
    : legacyReview === true ? 'opus' : legacyReview === false ? NO_REVIEW : TASK_DEFAULTS.reviewer;
  return {
    groomer: model('defaultGroomerModel', TASK_DEFAULTS.groomer),
    groomerEffort: effort('defaultGroomerEffort', TASK_DEFAULTS.groomerEffort),
    worker: model('defaultWorkerModel', TASK_DEFAULTS.worker, legacy),
    workerEffort: effort('defaultWorkerEffort', TASK_DEFAULTS.workerEffort),
    reviewer,
    reviewerEffort: effort('defaultReviewerEffort', TASK_DEFAULTS.reviewerEffort),
  };
}

export function draftRoutingFor(
  picks: Record<string, unknown>,
  d: TaskDefaults,
): { groomer: string; groomerEffort: string; model: string; effort: string; reviewer: string; reviewerEffort: string } {
  const pick = (v: unknown, dflt: string): string => (typeof v === 'string' && v !== '' ? v : dflt);
  return {
    groomer: pick(picks.groomer, d.groomer),
    groomerEffort: pick(picks.groomerEffort, d.groomerEffort),
    model: pick(picks.model, d.worker),
    effort: pick(picks.effort, d.workerEffort),
    reviewer: pick(picks.reviewer, d.reviewer),
    reviewerEffort: pick(picks.reviewerEffort, d.reviewerEffort),
  };
}

export function resolveWorker(
  entry: { model?: Model; effort?: TaskEffort },
  d: Pick<TaskDefaults, 'worker' | 'workerEffort'>,
  models: readonly ResolvedModel[] = [],
): { model: Model; effort: Effort } {
  const model = entry.model ?? d.worker;
  return { model, effort: clampEffort(entry.effort ?? d.workerEffort, effortRangeOf(models, model)) };
}

export interface Question {
  text: string;
  answer: string;
  suggestions: string[];
}

export interface IndexEntry {
  id: string;
  title: string;
  phase: Phase;
  checked: boolean;
  isDraft: boolean;
  model?: Model;
  effort?: TaskEffort;
  groomer?: GroomerValue;
  groomerEffort?: TaskEffort;
  reviewer?: ReviewerValue;
  reviewerEffort?: TaskEffort;
  questions: Question[];
  feedback: string[];
  completed?: string;
  unknownLines: string[];
  raw: string;
}

export interface TaskDetail {
  added?: string;
  started?: string;
  promoted?: string;
  completed?: string;
  worklog: string[];
  links: string[];
  dependsOn: string[];
  tags: string[];
  complexityGroomer?: string;
  complexityWorker?: string;
  worker?: string;
  problem?: string;
  description?: string;
  goals?: string;
  approach?: string;
  delivered?: string;
  unknownLines: string[];
  raw: string;
}

export type Task = IndexEntry & TaskDetail & { hasDetailFile: boolean; detailRaw: string };

export interface IndexDoc {
  preamble: string;
  entries: IndexEntry[];
}

export type DoneEntry = IndexEntry & Pick<TaskDetail, 'problem' | 'description' | 'goals' | 'approach' | 'delivered' | 'tags'>;

export interface Board {
  preamble: string;
  tasks: Task[];
  done: DoneEntry[];
  tagRegistry?: TagEntry[];
}

export const TAG_COLORS = ['red', 'orange', 'yellow', 'green', 'blue', 'purple'] as const;
export type TagColor = (typeof TAG_COLORS)[number];

export interface TagEntry {
  name: string;
  color?: TagColor;
}

export function normalizeTag(name: string): string {
  return String(name).trim().toLowerCase().replace(/[\s,:]+/g, '-').replace(/^-+|-+$/g, '');
}

export function normalizeTags(names: string[]): string[] {
  const out: string[] = [];
  for (const n of names) {
    const tag = normalizeTag(n);
    if (tag && !out.includes(tag)) out.push(tag);
  }
  return out;
}
