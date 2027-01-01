import { LoopId } from './model';

const PROJECT_MAX = 24;

export function sanitizeProject(raw: string): string {
  const s = String(raw ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+/, '')
    .slice(0, PROJECT_MAX)
    .replace(/-+$/, '');
  return s || 'workspace';
}

export function sessionName(loop: LoopId, project: string): string {
  return `loopboard-${sanitizeProject(project)}-${loop}`;
}

export function spawnSessionName(loop: LoopId, project: string, suffix: string): string {
  return `${sessionName(loop, project)}-${suffix}`;
}

export function sessionSuffix(random: number): string {
  const clamped = Number.isFinite(random) ? Math.min(Math.max(random, 0), 1) : 0;
  const n = Math.min(Math.floor(clamped * 0x10000), 0xffff);
  return n.toString(16).padStart(4, '0');
}

export const DEFAULT_WINDOW = 200000;
export const LARGE_WINDOW = 1000000;
const LARGE_WINDOW_MODELS = ['opus-5', 'sonnet-5', 'fable-5', 'haiku-5', 'opus-4-6', 'opus-4-7', 'opus-4-8', 'sonnet-4-6'];

export function windowSizeFor(modelString: string, transcriptModel?: string): number {
  const id = (transcriptModel || modelString || '').toLowerCase();
  if (/\[1m\]/i.test(modelString) || /\[1m\]/i.test(id)) return LARGE_WINDOW;
  const alias = ({ opus: 'opus-5', sonnet: 'sonnet-5', fable: 'fable-5', haiku: 'haiku-5' } as Record<string, string>)[id];
  const needle = alias || id;
  return LARGE_WINDOW_MODELS.some((m) => needle.includes(m)) ? LARGE_WINDOW : DEFAULT_WINDOW;
}

export interface SessionPointer {
  sessionId: string;
  cwd: string;
  name: string;
  updatedAt: number;
  status?: string;
  waitingFor?: string;
  statusUpdatedAt?: number;
}

export function parseSessionPointer(text: string, keepStatus = false): SessionPointer | undefined {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return undefined;
  }
  const o = raw as { sessionId?: unknown; cwd?: unknown; name?: unknown; updatedAt?: unknown; status?: unknown; waitingFor?: unknown; statusUpdatedAt?: unknown } | null;
  if (!o || typeof o.sessionId !== 'string' || typeof o.cwd !== 'string') return undefined;
  const stamp = typeof o.updatedAt === 'number' ? o.updatedAt : Date.parse(String(o.updatedAt ?? ''));
  const pointer: SessionPointer = {
    sessionId: o.sessionId,
    cwd: o.cwd,
    name: typeof o.name === 'string' ? o.name : '',
    updatedAt: Number.isFinite(stamp) ? (stamp as number) : 0,
  };
  if (keepStatus) {
    if (typeof o.status === 'string') pointer.status = o.status;
    if (typeof o.waitingFor === 'string') pointer.waitingFor = o.waitingFor;
    if (typeof o.statusUpdatedAt === 'number' && Number.isFinite(o.statusUpdatedAt)) pointer.statusUpdatedAt = o.statusUpdatedAt;
  }
  return pointer;
}

export function newestPointer(pointers: SessionPointer[]): SessionPointer | undefined {
  let best: SessionPointer | undefined;
  for (const p of pointers) if (!best || p.updatedAt > best.updatedAt) best = p;
  return best;
}

export function pickPointer(
  matches: SessionPointer[],
  spawnName: string | undefined
): { pointer?: SessionPointer; foreign: SessionPointer[] } {
  if (!spawnName) return { pointer: newestPointer(matches), foreign: [] };
  const own = matches.filter((p) => p.name === spawnName || p.name.startsWith(spawnName + '-'));
  return { pointer: newestPointer(own), foreign: matches.filter((p) => !own.includes(p)) };
}

export function matchesSlot(pointer: SessionPointer, workspaceCwd: string, loop: LoopId, project: string): boolean {
  if (pointer.cwd !== workspaceCwd) return false;
  const name = sessionName(loop, project);
  return pointer.name === name || pointer.name.startsWith(name + '-');
}

export interface ContextUsage {
  used: number;
  model: string;
}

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

export function contextPercent(used: number, window: number): number {
  if (!(window > 0)) return 0;
  return Math.max(0, Math.min(100, Math.round((used / window) * 100)));
}

export function describeContext(used: number, window: number, pending = false): string {
  const k = (n: number) => `${Math.round(n / 1000)}k`;
  return `ctx ${k(used)} / ${k(window)} · ${contextPercent(used, window)}%${pending ? ' · restart waiting for task' : ''}`;
}

export function describeThreshold(threshold: number, action: ContextAction): string {
  if (threshold <= 0) return '';
  return `${action === 'clear' ? '/clear' : 'restart'} at ${threshold}%`;
}

export type ContextAction = 'clear' | 'recycle';
export const CONTEXT_ACTIONS: ContextAction[] = ['clear', 'recycle'];
export function sanitizeContextAction(value: unknown): ContextAction {
  return typeof value === 'string' && (CONTEXT_ACTIONS as string[]).includes(value) ? (value as ContextAction) : 'recycle';
}

export function sanitizeContextPercent(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  const rounded = Math.round(value);
  if (rounded < 1 || rounded > 100) return 0;
  return rounded;
}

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

export function isStaleSession(readingSessionId: string, endedSession: string | undefined): boolean {
  return endedSession !== undefined && endedSession === readingSessionId;
}

export const TRIP_RESET_BAND = 5;
export function shouldClearTrip(percent: number, threshold: number): boolean {
  if (threshold <= 0) return false;
  return percent <= Math.max(0, threshold - TRIP_RESET_BAND);
}
