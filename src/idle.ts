import { LoopId } from './model';
import { MAX_MINUTES } from './schedule';

export const IDLE_WARN_MS = 30000;

export const DEFAULT_IDLE_MINUTES = 60;

export type IdleGround = 'between' | 'question' | 'monitor';

export interface IdleState {
  idleSince: number | undefined;
  warnedAt: number | undefined;
  ground?: IdleGround;
  question?: number;
  quietAt?: number;
}

export interface RoleIdleView {
  ground?: IdleGround;
  question?: number;
  activityAt?: number;
  opener?: { at: number; quiet: boolean };
  busyTurn: boolean;
  awaitsExpiry: boolean;
  orchestrator: boolean;
}

export interface RoleIdleOutcome {
  step: 'none' | 'start' | 'restart' | 'keep' | 'pause' | 'reset';
  state: IdleState;
  why: string;
  quietTurn: boolean;
}

export function sanitizeIdleMinutes(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > MAX_MINUTES) {
    return DEFAULT_IDLE_MINUTES;
  }
  return value;
}

export function resetIdle(): IdleState {
  return { idleSince: undefined, warnedAt: undefined };
}

export function observeIdle(state: IdleState, loop: LoopId, busy: readonly LoopId[], now: number): IdleState {
  if (busy.includes(loop)) {
    return state.idleSince === undefined && state.warnedAt === undefined ? state : resetIdle();
  }
  if (state.idleSince === undefined) return { idleSince: now, warnedAt: undefined };
  return state;
}

function clockEnd(state: IdleState, since: number, view: RoleIdleView): string {
  if (view.activityAt !== undefined && view.activityAt > since) return 'new activity in the session';
  if (state.ground === 'question' && view.ground !== 'question') return 'no open question seen any more';
  if (view.ground === 'question' && (state.ground !== 'question' || state.question !== view.question)) return 'a new question is open';
  return '';
}

export function observeRoleIdle(state: IdleState, view: RoleIdleView, now: number): RoleIdleOutcome {
  const { ground, opener, orchestrator } = view;
  const since = state.idleSince;
  const fresh: IdleState = ground ? { idleSince: now, warnedAt: undefined, ground, question: view.question } : resetIdle();
  if (since === undefined) return { step: ground ? 'start' : 'none', state: fresh, why: '', quietTurn: false };
  const why = clockEnd(state, since, view);
  if (why) return { step: ground ? 'restart' : 'reset', state: fresh, why, quietTurn: false };
  const quietAt = opener?.quiet && opener.at > since ? opener.at : undefined;
  const quietTurn = quietAt !== undefined && quietAt !== state.quietAt;
  const kept: IdleState = { ...state, ground: ground ?? state.ground, quietAt: quietAt ?? state.quietAt };
  const turnDuringWarning = state.warnedAt !== undefined && quietAt !== undefined && quietAt > state.warnedAt;
  if (ground && !turnDuringWarning) return { step: 'keep', state: kept, why: '', quietTurn };
  const quietBusy = view.busyTurn && quietAt !== undefined && !(orchestrator && state.ground === 'monitor');
  if (ground || quietBusy || (view.awaitsExpiry && !orchestrator)) return { step: 'pause', state: pauseIdle(kept), why: '', quietTurn };
  return { step: 'reset', state: fresh, why: '', quietTurn: false };
}

export function pauseIdle(state: IdleState): IdleState {
  return { ...state, warnedAt: undefined };
}

export function idleWarnAt(state: IdleState, minutes: number): number | undefined {
  return state.idleSince === undefined ? undefined : state.idleSince + minutes * 60000 - IDLE_WARN_MS;
}

export function idleStopAt(state: IdleState): number | undefined {
  return state.warnedAt === undefined ? undefined : state.warnedAt + IDLE_WARN_MS;
}

export function markWarned(state: IdleState, now: number): IdleState {
  return { ...state, warnedAt: now };
}

export function keepRunning(state: IdleState, now: number): IdleState {
  return { ...state, idleSince: now, warnedAt: undefined };
}

export interface IdleFireContext {
  enabled: boolean;
  running: boolean;
  busy: boolean;
  paused?: boolean;
  minutes: number;
  now: number;
}

export type IdleWarnDecision =
  | { act: 'reset'; reason: 'disabled' | 'loop is not running' }
  | { act: 'hold' }
  | { act: 'pause' }
  | { act: 'rearm'; at: number }
  | { act: 'warn' };

export function decideIdleWarn(state: IdleState, ctx: IdleFireContext): IdleWarnDecision {
  if (!ctx.enabled) return { act: 'reset', reason: 'disabled' };
  if (!ctx.running) return { act: 'reset', reason: 'loop is not running' };
  if (ctx.paused) return { act: 'pause' };
  if (ctx.busy) return { act: 'hold' };
  const at = idleWarnAt(state, ctx.minutes);
  if (at === undefined) return { act: 'reset', reason: 'loop is not running' };
  if (ctx.now < at) return { act: 'rearm', at };
  return { act: 'warn' };
}

export type IdleStopDecision = 'stop' | 'hold' | 'pause' | 'superseded';

export function decideIdleStop(state: IdleState | undefined, warnedAt: number, ctx: IdleFireContext): IdleStopDecision {
  if (!state || state.warnedAt !== warnedAt) return 'superseded';
  if (!ctx.enabled || !ctx.running) return 'superseded';
  if (ctx.paused) return 'pause';
  if (ctx.busy) return 'hold';
  return 'stop';
}

export function describeIdle(state: IdleState, minutes: number, now: number): string {
  const stopAt = idleStopAt(state);
  if (stopAt !== undefined) return `stopping in ${Math.max(0, Math.ceil((stopAt - now) / 1000))}s`;
  if (state.idleSince === undefined) return '';
  const idle = Math.max(0, Math.floor((now - state.idleSince) / 60000));
  return `idle ${idle}m · stop at ${minutes}m`;
}

export function describeIdleStop(state: IdleState, now: number, subagentsUnreadable: boolean): string {
  const idle = state.idleSince === undefined ? 0 : Math.max(0, Math.floor((now - state.idleSince) / 60000));
  const agents = subagentsUnreadable
    ? 'no live subagents seen (session unreadable — counted as none, fail-open; an unseen subagent dies with the session)'
    : 'no live subagents seen';
  return `idle ${idle}m — no task in progress, ${agents}`;
}
