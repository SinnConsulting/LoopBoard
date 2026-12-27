import { LOOPS, LoopId, Model, Effort, BUILTIN_MODEL_IDS, EFFORT_LEVELS, isLoopId, isModel, isValidEffort, isValidModelString } from './model';
import { buildClaudeBase, loopTerminalName, LEGACY_LOOP_TERMINALS } from './loop';
import { ContextAction, describeContext, describeThreshold, shouldClearTrip, shouldTrip, TRIP_RESET_BAND } from './context';
import { RestartSchedule, describeSchedule, MAX_MINUTES } from './schedule';
import { IdleGround, IdleState, RoleIdleView } from './idle';
import { UnitJobs, UnitRead } from './unitjobs';

export const ROLE_ID_MAX = 24;
export const ROLE_ID_PATTERN = '^[a-z][a-z0-9]{0,23}$';
export const ROLE_COMMAND_MAX = 300;
export const ROLE_COMMAND_PATTERN = '^/[^\\u0000-\\u001f\\u007f-\\u009f]*$';
export const ROLE_NAME_MAX = 40;
export const ROLE_NAME_PATTERN = '^[^\\s\\u0000-\\u001f\\u007f-\\u009f](?:[^\\u0000-\\u001f\\u007f-\\u009f]*[^\\s\\u0000-\\u001f\\u007f-\\u009f])?$';
export const ROLE_STATE_PATTERN = '^(?![/\\\\])(?![A-Za-z]:)(?!.*\\.\\.)[^\\u0000-\\u001f\\u007f-\\u009f]+$';
export const ROLE_CONTEXT_LIMIT_PATTERN = '^(?:(?:100|[1-9][0-9]?)%|[1-9][0-9]{0,3}k)$';
export const ROLE_MODELS: readonly Model[] = BUILTIN_MODEL_IDS;
export const ROLE_EFFORTS: readonly Effort[] = EFFORT_LEVELS;
export const ROLE_TERMINAL_PREFIX = 'Claude ';

const ID_RE = new RegExp(ROLE_ID_PATTERN, 'u');
const COMMAND_RE = new RegExp(ROLE_COMMAND_PATTERN, 'u');
const NAME_RE = new RegExp(ROLE_NAME_PATTERN, 'u');
const STATE_RE = new RegExp(ROLE_STATE_PATTERN, 'u');
const CONTEXT_LIMIT_RE = new RegExp(ROLE_CONTEXT_LIMIT_PATTERN, 'u');
const SESSION_NAME_RE = /^[a-z0-9-]+$/;

export const RESERVED_ROLE_LABELS: readonly string[] = [
  ...LOOPS.map((l) => l.label),
  ...LEGACY_LOOP_TERMINALS.map((n) => n.slice(ROLE_TERMINAL_PREFIX.length)),
];

const codePoints = (s: string): number => [...s].length;

export function isRoleLoopId(s: unknown): s is string {
  return typeof s === 'string' && ID_RE.test(s) && !isLoopId(s);
}

export function isValidRoleCommand(s: unknown): s is string {
  return typeof s === 'string' && codePoints(s) <= ROLE_COMMAND_MAX && COMMAND_RE.test(s);
}

export function isValidStatePath(s: unknown): s is string {
  return typeof s === 'string' && STATE_RE.test(s);
}

export function isValidRoleName(s: unknown): s is string {
  return typeof s === 'string' && codePoints(s) >= 1 && codePoints(s) <= ROLE_NAME_MAX && NAME_RE.test(s);
}

export function isValidContextLimit(s: unknown): s is string {
  return typeof s === 'string' && CONTEXT_LIMIT_RE.test(s);
}

export type ContextLimit = { percent: number } | { tokens: number };

export function parseContextLimit(s: unknown): ContextLimit | undefined {
  if (!isValidContextLimit(s)) return undefined;
  const n = Number(s.slice(0, -1));
  return s.endsWith('%') ? { percent: n } : { tokens: n * 1000 };
}

export function isReservedRoleLabel(label: string): boolean {
  const l = label.toLowerCase();
  return RESERVED_ROLE_LABELS.some((r) => r.toLowerCase() === l);
}

export interface RoleLoopEntry {
  index: number;
  id: string;
  validId: boolean;
  label: string;
  name?: string;
  command: string;
  model?: Model;
  effort?: Effort;
  state?: string;
  contextLimit?: ContextLimit;
  problems: string[];
  matchByName: boolean;
}

export type RoleLoopsParse = { ok: true; entries: RoleLoopEntry[] } | { ok: false; error: string };

export const NO_ROLE_LOOPS: RoleLoopsParse = { ok: true, entries: [] };

export function oneLine(s: string): string {
  return s.replace(/\r\n|\r|\n/g, '\\n');
}

export function quoteForLog(s: string, max = 60): string {
  const q = JSON.stringify(s);
  return q.length > max ? q.slice(0, max - 1) + '…' : q;
}

const STRING_KEYS = ['id', 'command', 'name', 'model', 'effort', 'state', 'contextLimit'] as const;

export const CONTEXT_LIMIT_PROBLEM = 'contextLimit must be a percentage from 1% to 100% or a token count from 1k to 9999k, for example "40%" or "120k"';

function checkEntry(raw: unknown, index: number): RoleLoopEntry {
  const entry: RoleLoopEntry = { index, id: '', validId: false, label: `entry ${index + 1}`, command: '', problems: [], matchByName: false };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    entry.problems.push('entry is not an object');
    return entry;
  }
  const o = raw as Record<string, unknown>;
  for (const key of STRING_KEYS) {
    if (o[key] !== undefined && typeof o[key] !== 'string') entry.problems.push(`${key} is not a string`);
  }
  const str = (key: (typeof STRING_KEYS)[number]): string | undefined => (typeof o[key] === 'string' ? (o[key] as string) : undefined);
  const id = str('id');
  if (id === undefined) {
    if (o.id === undefined) entry.problems.push('id is missing');
  } else if (isLoopId(id)) {
    entry.problems.push(`id ${quoteForLog(id)} is reserved`);
  } else if (!isRoleLoopId(id)) {
    entry.problems.push('id must be 1 to 24 lowercase letters and digits, starting with a letter');
  } else {
    entry.id = id;
    entry.validId = true;
    entry.label = id;
  }
  const command = str('command');
  if (command === undefined) {
    if (o.command === undefined) entry.problems.push('command is missing');
  } else if (!isValidRoleCommand(command)) {
    entry.problems.push(`command must be one line starting with / of at most ${ROLE_COMMAND_MAX} characters, without control characters`);
  } else {
    entry.command = command;
  }
  const name = str('name');
  let nameOk = true;
  if (name !== undefined) {
    if (isValidRoleName(name)) {
      entry.name = name;
      entry.label = name;
    } else {
      nameOk = false;
      entry.problems.push(`name must be 1 to ${ROLE_NAME_MAX} characters without control characters and without leading or trailing whitespace`);
    }
  } else if (o.name !== undefined) {
    nameOk = false;
  }
  const model = str('model');
  if (model !== undefined) {
    if (isModel(model)) entry.model = model;
    else entry.problems.push(`model must be one of ${ROLE_MODELS.join(', ')}`);
  }
  const effort = str('effort');
  if (effort !== undefined) {
    if (isValidEffort(effort)) entry.effort = effort;
    else entry.problems.push(`effort must be one of ${ROLE_EFFORTS.join(', ')}`);
  }
  const state = str('state');
  if (state !== undefined) {
    if (isValidStatePath(state)) entry.state = state;
    else entry.problems.push('state must be a workspace-relative path without ..');
  }
  const contextLimit = str('contextLimit');
  if (contextLimit !== undefined) {
    const limit = parseContextLimit(contextLimit);
    if (limit) entry.contextLimit = limit;
    else entry.problems.push(CONTEXT_LIMIT_PROBLEM);
  }
  entry.matchByName = entry.validId && nameOk;
  return entry;
}

export function parseRoleLoops(text: string): RoleLoopsParse {
  if (text.trim() === '') return NO_ROLE_LOOPS;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: 'the top level is not an object' };
  const loops = (raw as Record<string, unknown>).loops;
  if (!Array.isArray(loops)) return { ok: false, error: 'the top level has no "loops" array' };
  const entries = loops.map((e, i) => checkEntry(e, i));
  const ids = new Set<string>();
  const labels = new Set<string>();
  for (const e of entries) {
    if (e.validId) {
      if (ids.has(e.id)) {
        e.problems.push(`id ${quoteForLog(e.id)} is used by an earlier entry`);
        e.validId = false;
        e.matchByName = false;
      } else {
        ids.add(e.id);
      }
    }
    const hasLabel = e.name !== undefined || e.validId;
    if (!hasLabel) continue;
    const key = e.label.toLowerCase();
    if (isReservedRoleLabel(e.label)) {
      e.problems.push(`label ${quoteForLog(e.label)} is reserved`);
      e.matchByName = false;
    } else if (labels.has(key)) {
      e.problems.push(`label ${quoteForLog(e.label)} is used by an earlier entry`);
      e.matchByName = false;
    } else {
      labels.add(key);
    }
  }
  return { ok: true, entries };
}

export function roleLoopEntries(parse: RoleLoopsParse): RoleLoopEntry[] {
  return parse.ok ? parse.entries : [];
}

export function configuredRoleIds(parse: RoleLoopsParse): LoopId[] {
  return roleLoopEntries(parse).filter((e) => e.validId).map((e) => e.id);
}

export function roleEntry(loop: LoopId, entries: readonly RoleLoopEntry[]): RoleLoopEntry | undefined {
  return entries.find((e) => e.validId && e.id === loop);
}

export function isStartable(entry: RoleLoopEntry | undefined): entry is RoleLoopEntry {
  return !!entry && entry.problems.length === 0;
}

export function roleTerminalName(label: string): string {
  return ROLE_TERMINAL_PREFIX + label;
}

export function terminalNameOf(loop: LoopId, entries: readonly RoleLoopEntry[]): string {
  if (isLoopId(loop)) return loopTerminalName(loop);
  const entry = roleEntry(loop, entries);
  return roleTerminalName(entry ? entry.label : loop);
}

export function pickLoopTerminal<T extends { name: string }>(
  loop: LoopId,
  entries: readonly RoleLoopEntry[],
  open: readonly T[],
  owned: ReadonlyMap<LoopId, T>
): T | undefined {
  const mine = owned.get(loop);
  if (mine && open.includes(mine)) return mine;
  if (!isLoopId(loop) && !roleEntry(loop, entries)?.matchByName) return undefined;
  const name = terminalNameOf(loop, entries);
  const others = new Set<T>();
  for (const [id, t] of owned) if (id !== loop) others.add(t);
  return open.find((t) => t.name === name && !others.has(t));
}

export function resolveRoleLoop(entry: RoleLoopEntry, orchestrator: { model: Model; effort: Effort }): { model: Model; effort: Effort } {
  return { model: entry.model ?? orchestrator.model, effort: entry.effort ?? orchestrator.effort };
}

export function buildRoleLoopLine(permissionMode: string, model: string, effort: string, sessionName: string, command: string): string | undefined {
  if (!isModel(model) || !isValidModelString(model)) return undefined;
  if (!SESSION_NAME_RE.test(sessionName)) return undefined;
  if (!isValidRoleCommand(command)) return undefined;
  return `${buildClaudeBase(permissionMode, model, sessionName, effort)} '${command.replace(/'/g, `'\\''`)}'`;
}

export function describeRoleProblem(entry: RoleLoopEntry): string {
  return entry.problems.join('; ');
}

export interface RoleLoopsDiff {
  detail: string;
  removed: LoopId[];
}

export function diffRoleLoops(before: readonly RoleLoopEntry[], after: readonly RoleLoopEntry[], running: (loop: LoopId) => boolean): RoleLoopsDiff {
  const prev = new Map(before.filter((e) => e.validId).map((e) => [e.id, e]));
  const next = new Map(after.filter((e) => e.validId).map((e) => [e.id, e]));
  const parts: string[] = [];
  const removed: LoopId[] = [];
  for (const [id, e] of next) {
    const old = prev.get(id);
    if (!old) {
      parts.push(`added ${id}${e.problems.length ? ' (flagged)' : ''}`);
      continue;
    }
    if (old.label !== e.label) {
      parts.push(`renamed ${id} ${quoteForLog(old.label)} -> ${quoteForLog(e.label)}${running(id) ? ' (running: its terminal keeps its tab name until the next restart)' : ''}`);
    }
    const sig = (x: RoleLoopEntry) => JSON.stringify([x.command, x.model, x.effort, x.state, x.contextLimit, x.problems]);
    if (sig(old) !== sig(e)) parts.push(`changed ${id}${e.problems.length ? ' (flagged)' : ''}`);
  }
  for (const id of prev.keys()) {
    if (next.has(id)) continue;
    removed.push(id);
    parts.push(`removed ${id}${running(id) ? ' (its terminal stays open, its schedule is cancelled)' : ''}`);
  }
  return { detail: parts.join('; '), removed };
}

export function contextActionFor(loop: LoopId, configured: ContextAction): ContextAction {
  return isLoopId(loop) ? configured : 'recycle';
}

const BACKGROUND_COMMAND = 'a background command';

export function contextWaitNote(loop: LoopId, hold: UnitHold = 'subagent'): string {
  if (isLoopId(loop)) return 'restart waiting for task';
  if (hold === 'answer') return 'restart waiting for your answer';
  if (hold === 'unknown') return 'restart waiting: session status unknown';
  if (hold === 'command') return `restart waiting for ${BACKGROUND_COMMAND}`;
  if (hold === 'turn' || hold === 'none' || hold === 'monitor') return 'restart waiting for this unit';
  return 'restart waiting for subagent';
}

export function describeLoopContext(loop: LoopId, used: number, window: number, pending: boolean, hold: UnitHold = 'subagent'): string {
  if (isLoopId(loop)) return describeContext(used, window, pending);
  return `${describeContext(used, window)}${pending ? ` · ${contextWaitNote(loop, hold)}` : ''}`;
}

export function describeContextFire(loop: LoopId, configured: ContextAction): string {
  const action = contextActionFor(loop, configured);
  return action === configured ? action : `${action} (contextLimit.action ${configured} does not apply to a role loop)`;
}

export type ContextStep = 'none' | 'skip' | 'defer' | 'fire';

export function contextStep(over: boolean, startable: boolean, busy: boolean): ContextStep {
  if (!over) return 'none';
  if (!startable) return 'skip';
  return busy ? 'defer' : 'fire';
}

export type UnitHold = 'none' | 'monitor' | 'command' | 'subagent' | 'turn' | 'answer' | 'unknown';

export function unitHold(status: string | undefined, liveSubagent: boolean, jobs?: UnitJobs): UnitHold {
  if (liveSubagent) return 'subagent';
  if (status === 'idle') return 'none';
  if (status === 'shell' && jobs?.commands.length) return 'command';
  if (status === 'shell' && jobs?.monitors.length) return 'monitor';
  if (status === 'busy' || status === 'shell') return 'turn';
  if (status === 'waiting') return 'answer';
  return 'unknown';
}

export interface RoleUnit {
  status?: string;
  waitingFor?: string;
  statusUpdatedAt?: number;
  live: boolean;
  jobs?: UnitRead;
}

const OPEN_QUESTION = 'input needed';

export function idleGround(unit: RoleUnit, orchestrator: boolean): IdleGround | undefined {
  const hold = unitHold(unit.status, unit.live, unit.jobs);
  if (hold === 'none') return 'between';
  if (hold === 'monitor') return orchestrator ? undefined : 'monitor';
  if (hold === 'answer' && unit.waitingFor === OPEN_QUESTION && unit.jobs?.commands.length === 0) return 'question';
  return undefined;
}

export function idleHold(unit: RoleUnit, orchestrator: boolean): UnitHold {
  return idleGround(unit, orchestrator) ? 'none' : unitHold(unit.status, unit.live, unit.jobs);
}

export function roleIdleView(unit: RoleUnit | undefined, orchestrator: boolean, held: boolean): RoleIdleView {
  if (!unit) return { busyTurn: false, awaitsExpiry: false, orchestrator };
  const { status, live, jobs } = unit;
  return {
    ground: held ? undefined : idleGround(unit, orchestrator),
    question: status === 'waiting' ? unit.statusUpdatedAt : undefined,
    activityAt: jobs?.activityAt,
    opener: jobs?.opener,
    busyTurn: status === 'busy' && !live,
    awaitsExpiry: status === 'shell' && !live && jobs?.commands.length === 0 && jobs.monitors.length === 0,
    orchestrator,
  };
}

export function heldRoleLoops(running: readonly LoopId[], holds: ReadonlyMap<LoopId, UnitHold>): LoopId[] {
  return running.filter((loop) => !isLoopId(loop) && holds.get(loop) !== 'none');
}

export function turnOver(hold: UnitHold | undefined): boolean {
  return hold === 'none' || hold === 'monitor';
}

export function midUnitRoleLoops(running: readonly LoopId[], holds: ReadonlyMap<LoopId, UnitHold>): LoopId[] {
  return running.filter((loop) => !isLoopId(loop) && !turnOver(holds.get(loop)));
}

export function statusText(status: string | undefined): string {
  return status === undefined ? 'session status unreadable' : `session status ${quoteForLog(status, 30)}`;
}

export function describeUnit(status: string | undefined, hold: UnitHold, subagents: string, jobs = '', question = false): string {
  const session = `${statusText(status)}${jobs ? `, ${jobs}` : ''}`;
  if (hold === 'none') return `between two units (${statusText(status)}, ${subagents})`;
  if (hold === 'monitor') return `turn over, only monitors open (${session}, ${subagents}): a restart or stop may act, the idle stop only while the Orchestrator is not running, the cold-cache restart may not`;
  if (hold === 'unknown') return `not between two units: ${statusText(status)}, no automatic action`;
  if (hold === 'subagent') return `not between two units: ${subagents} (${session})`;
  return `not between two units: ${session}${hold === 'answer' ? ` (waits for your answer)${question ? ': only the idle stop may act' : ''}` : ''}`;
}

export function roleBusyReason(status: string | undefined, hold: UnitHold): string {
  if (hold === 'command') return `${BACKGROUND_COMMAND} still runs (${statusText(status)})`;
  if (hold === 'monitor') return `only monitors open (${statusText(status)})`;
  return hold === 'none' || (hold === 'subagent' && status === 'idle') ? '' : statusText(status);
}

export function describeRoleIdleHold(unit: RoleUnit | undefined, orchestrator: boolean): string {
  const hold = unit ? idleHold(unit, orchestrator) : 'unknown';
  if (hold === 'subagent') return 'a live subagent';
  return `${roleBusyReason(unit?.status, hold) || 'busy'}${hold === 'monitor' ? ' while the Orchestrator is running' : ''}`;
}

const IDLE_GROUND_TEXT: Record<IdleGround, string> = {
  between: '',
  question: 'an open question waits for your answer, ',
  monitor: 'only monitors open and the Orchestrator is not running, ',
};

export function describeRoleIdleBasis(status: string | undefined, subagentsUnreadable: boolean, ground: IdleGround = 'between'): string {
  return `${IDLE_GROUND_TEXT[ground]}${statusText(status)}, ${subagentsUnreadable ? 'no live subagents seen (subagents unreadable, counted as none, fail-open)' : 'no live subagents seen'}`;
}

export function describeRoleIdleStop(state: IdleState, now: number, status: string | undefined, subagentsUnreadable: boolean, ground?: IdleGround): string {
  const idle = state.idleSince === undefined ? 0 : Math.max(0, Math.floor((now - state.idleSince) / 60000));
  return `idle ${idle}m, ${describeRoleIdleBasis(status, subagentsUnreadable, ground)}`;
}

export function describeLoopSchedule(schedule: RestartSchedule, now: number, hold?: UnitHold): string {
  const line = describeSchedule(schedule, now);
  return isLoopId(schedule.loop) ? line : line.replace(' waiting for task', ` waiting for ${hold === 'command' ? BACKGROUND_COMMAND : 'this unit'}`);
}

export type ClickAction = 'restart' | 'stop';
export type ClickStep = 'act' | 'wait' | 'replace' | 'act-now';

export function clickStep(loop: LoopId, between: boolean, waiting: ClickAction | undefined, action: ClickAction): ClickStep {
  if (isLoopId(loop)) return 'act';
  if (waiting === action) return 'act-now';
  if (between) return 'act';
  return waiting ? 'replace' : 'wait';
}

export function describeWaitingClick(action: ClickAction): string {
  return `${action} follows this unit`;
}

export const WAITING_FOR_YOU = 'waiting for you';

export function effectiveContextLimit(entryLimit: ContextLimit | undefined, globalPercent: number): ContextLimit | undefined {
  if (entryLimit) return entryLimit;
  return globalPercent > 0 ? { percent: globalPercent } : undefined;
}

export function describeContextLimit(limit: ContextLimit): string {
  return 'percent' in limit ? `${limit.percent}%` : `${limit.tokens / 1000}k`;
}

export interface LimitReading {
  sessionId: string;
  used: number;
  window: number;
  percent: number;
}

export function limitOver(limit: ContextLimit | undefined, reading: LimitReading, trippedSession: string | undefined): boolean {
  if (!limit) return false;
  if ('percent' in limit) return shouldTrip(reading.percent, limit.percent, reading.sessionId, trippedSession);
  if (!(limit.tokens < reading.window)) return false;
  return reading.used >= limit.tokens && trippedSession !== reading.sessionId;
}

export function limitRearmed(limit: ContextLimit | undefined, reading: LimitReading): boolean {
  if (!limit) return false;
  if ('percent' in limit) return shouldClearTrip(reading.percent, limit.percent);
  return reading.used <= Math.max(0, limit.tokens - (TRIP_RESET_BAND / 100) * reading.window);
}

export function limitZone(limit: ContextLimit | undefined, window: number, action: ContextAction): { threshold: number; label: string } {
  if (!limit) return { threshold: 0, label: '' };
  if ('percent' in limit) return { threshold: limit.percent, label: describeThreshold(limit.percent, action) };
  if (!(window > 0) || limit.tokens >= window) return { threshold: 0, label: '' };
  return { threshold: (limit.tokens / window) * 100, label: `restart at ${describeContextLimit(limit)}` };
}

export const COLD_CACHE_FLOOR = 20000;
export const DEFAULT_COLD_CACHE_MINUTES = 60;

export function sanitizeColdCacheMinutes(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > MAX_MINUTES) return DEFAULT_COLD_CACHE_MINUTES;
  return value;
}

export function overColdCacheFloor(used: number, firstUsed: number | undefined): boolean {
  return firstUsed !== undefined && used - firstUsed >= COLD_CACHE_FLOOR;
}

export function idleStopFirst(idleEnabled: boolean, idleMinutes: number, coldMinutes: number): boolean {
  return idleEnabled && idleMinutes <= coldMinutes;
}

export type ColdCacheStep = 'none' | 'idle-first' | 'under-floor' | 'fire';

export function coldCacheStep(
  minutes: number,
  betweenSince: number | undefined,
  now: number,
  used: number,
  firstUsed: number | undefined,
  idle: { enabled: boolean; minutes: number }
): ColdCacheStep {
  if (minutes <= 0 || betweenSince === undefined || now - betweenSince < minutes * 60000) return 'none';
  if (idleStopFirst(idle.enabled, idle.minutes, minutes)) return 'idle-first';
  return overColdCacheFloor(used, firstUsed) ? 'fire' : 'under-floor';
}
