import { isModel, isValidEffort } from './model';
import {
  ROLE_MODELS, ROLE_EFFORTS, isRoleLoopId, isValidRoleCommand, isValidRoleName, isValidStatePath, isValidContextLimit, parseRoleLoops, quoteForLog,
} from './roleloops';
import { APPLIES_RESTART_TAIL } from './settingsform';

export const ROLE_LOOP_FIELDS = ['name', 'command', 'model', 'effort', 'state', 'contextLimit'] as const;
export type RoleLoopField = (typeof ROLE_LOOP_FIELDS)[number];
const KEY_ORDER = ['id', 'name', 'command', 'model', 'effort', 'state', 'contextLimit'] as const;
type RoleLoopKey = (typeof KEY_ORDER)[number];
const TRIMMED: readonly RoleLoopKey[] = ['id', 'name', 'command', 'state', 'contextLimit'];

export const ROLE_LOOPS_FILE = '.loopboard/LOOP.json';
export const SETTINGS_SCOPE_TEXT =
  'LoopBoard settings are global (user) settings and are not configurable per repository. '
  + `The one exception is Role loops: that section is stored in this project's ${ROLE_LOOPS_FILE} and applies to this project only.`;
export const SETTINGS_FOOTER_TEXT =
  `Every change here is written to your USER settings, except Role loops, which are written to this project's ${ROLE_LOOPS_FILE}.`;
export const ROLE_LOOPS_APPLIES_TEXT =
  `The name applies at once on the sidebar row; command, model and effort apply ${APPLIES_RESTART_TAIL} of that loop.`;

export function roleLoopsProjectNote(folder: string): string {
  return `Role loops of the project ${folder}, stored in its ${ROLE_LOOPS_FILE}; they apply to this project only. `
    + 'The id of a row is fixed once added: another id is a remove plus an add.';
}

export interface RoleLoopRow {
  index: number;
  isObject: boolean;
  id: string;
  name: string;
  command: string;
  model: string;
  effort: string;
  state: string;
  contextLimit: string;
  problems: string[];
}

export type RoleLoopRows = { ok: true; rows: RoleLoopRow[] } | { ok: false; error: string };

export type RoleLoopEdit =
  | { kind: 'set'; index: number; id: string; field: RoleLoopField; value: string; base: string }
  | { kind: 'add'; entry: Partial<Record<RoleLoopKey, string>> }
  | { kind: 'remove'; index: number; id: string };

export type RoleLoopEditResult =
  | { status: 'applied'; text: string; detail: string }
  | { status: 'noop'; detail: string }
  | { status: 'conflict' | 'refused' | 'unparseable'; reason: string };

type Raw = Record<string, unknown>;

const isObject = (v: unknown): v is Raw => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (o: unknown, key: string): string => (isObject(o) && typeof o[key] === 'string' ? (o[key] as string) : '');
const isBlank = (text: string | undefined): boolean => text === undefined || text.trim() === '';

export function serializeRoleLoops(raw: unknown): string {
  return JSON.stringify(raw, null, 2) + '\n';
}

export function roleLoopRows(text: string | undefined): RoleLoopRows {
  if (isBlank(text)) return { ok: true, rows: [] };
  const parse = parseRoleLoops(text as string);
  if (!parse.ok) return parse;
  const loops = (JSON.parse(text as string) as Raw).loops as unknown[];
  return {
    ok: true,
    rows: loops.map((el, index) => ({
      index,
      isObject: isObject(el),
      id: str(el, 'id'),
      name: str(el, 'name'),
      command: str(el, 'command'),
      model: str(el, 'model'),
      effort: str(el, 'effort'),
      state: str(el, 'state'),
      contextLimit: str(el, 'contextLimit'),
      problems: parse.entries[index].problems,
    })),
  };
}

const CHECKS: Record<RoleLoopKey, (v: string) => boolean> = {
  id: isRoleLoopId,
  name: isValidRoleName,
  command: isValidRoleCommand,
  model: isModel,
  effort: isValidEffort,
  state: isValidStatePath,
  contextLimit: isValidContextLimit,
};

function fieldReason(key: RoleLoopKey, value: string): string {
  const probe: Raw = { id: 'probe', command: '/probe' };
  probe[key] = value;
  const parse = parseRoleLoops(JSON.stringify({ loops: [probe] }));
  const problems = parse.ok ? parse.entries[0].problems : [parse.error];
  return problems[0] ?? `${key} is not valid`;
}

function normalize(key: RoleLoopKey, value: string): string {
  return TRIMMED.includes(key) ? value.trim() : value;
}

function checkValue(key: RoleLoopKey, value: string): string | undefined {
  if (value === '') return key === 'id' || key === 'command' ? `${key} is required` : undefined;
  return CHECKS[key](value) ? undefined : fieldReason(key, value);
}

function newProblems(before: string, after: string): string | undefined {
  const a = parseRoleLoops(before);
  const b = parseRoleLoops(after);
  if (!b.ok) return b.error;
  const old = a.ok ? a.entries : [];
  for (const e of b.entries) {
    const had = new Set(old[e.index]?.problems ?? []);
    const fresh = e.problems.find((p) => !had.has(p));
    if (fresh) return `${e.label}: ${fresh}`;
  }
  return undefined;
}

export function logId(id: string): string {
  return isRoleLoopId(id) ? id : quoteForLog(id);
}

function locate(loops: unknown[], index: number, id: string): string | undefined {
  const el = loops[index];
  if (index >= loops.length || el === undefined) return `no entry ${index + 1} in LOOP.json any more`;
  if (str(el, 'id') !== id) return `entry ${index + 1} of LOOP.json is no longer ${logId(id)}`;
  return undefined;
}

export function editRoleLoops(text: string | undefined, edit: RoleLoopEdit): RoleLoopEditResult {
  let raw: Raw;
  const before = isBlank(text) ? '{"loops":[]}' : (text as string);
  if (isBlank(text)) {
    raw = { loops: [] };
  } else {
    const parse = parseRoleLoops(before);
    if (!parse.ok) return { status: 'unparseable', reason: `LOOP.json does not parse: ${parse.error}` };
    raw = JSON.parse(before) as Raw;
  }
  const loops = raw.loops as unknown[];

  if (edit.kind === 'remove') {
    const gone = locate(loops, edit.index, edit.id);
    if (gone) return { status: 'conflict', reason: `${gone}; the page shows the file as it is now` };
    loops.splice(edit.index, 1);
    return { status: 'applied', text: serializeRoleLoops(raw), detail: `${logId(edit.id)} removed` };
  }

  if (edit.kind === 'add') {
    const entry: Raw = {};
    for (const key of KEY_ORDER) {
      const value = normalize(key, edit.entry[key] ?? '');
      const reason = checkValue(key, value);
      if (reason) return { status: 'refused', reason };
      if (value !== '') entry[key] = value;
    }
    loops.push(entry);
    const after = serializeRoleLoops(raw);
    const reason = newProblems(before, after);
    if (reason) return { status: 'refused', reason };
    return { status: 'applied', text: after, detail: `${entry.id as string} added` };
  }

  const gone = locate(loops, edit.index, edit.id);
  if (gone) return { status: 'conflict', reason: `${gone}; the page shows the file as it is now` };
  const el = loops[edit.index];
  if (!isObject(el)) return { status: 'refused', reason: 'this entry is not an object; remove it or fix it in the file' };
  const value = normalize(edit.field, edit.value);
  const reason = checkValue(edit.field, value);
  if (reason) return { status: 'refused', reason };
  const label = `${logId(edit.id)} ${edit.field}`;
  const current = str(el, edit.field);
  if (current === value && (value !== '' || el[edit.field] === undefined)) return { status: 'noop', detail: `${label} already ${quoteForLog(value)}` };
  if (current !== edit.base) {
    return { status: 'conflict', reason: `${edit.field} of ${logId(edit.id)} changed on disk to ${quoteForLog(current)}; disk wins` };
  }
  if (value === '') delete el[edit.field];
  else el[edit.field] = value;
  const after = serializeRoleLoops(raw);
  const fresh = newProblems(before, after);
  if (fresh) return { status: 'refused', reason: fresh };
  return { status: 'applied', text: after, detail: `${label} = ${value === '' ? 'removed' : quoteForLog(value)}` };
}

export type RoleLoopRequest = { ok: true; edit: RoleLoopEdit } | { ok: false; reason: string };

const isIndex = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;

export function toRoleLoopEdit(kind: unknown, msg: Record<string, unknown>): RoleLoopRequest {
  if (kind === 'set') {
    const { index, id, field, value, base } = msg;
    if (!isIndex(index) || typeof id !== 'string' || !(ROLE_LOOP_FIELDS as readonly unknown[]).includes(field)
      || typeof value !== 'string' || typeof base !== 'string') return { ok: false, reason: 'malformed role loop edit' };
    return { ok: true, edit: { kind, index, id, field: field as RoleLoopField, value, base } };
  }
  if (kind === 'remove') {
    const { index, id } = msg;
    if (!isIndex(index) || typeof id !== 'string') return { ok: false, reason: 'malformed role loop removal' };
    return { ok: true, edit: { kind, index, id } };
  }
  if (kind === 'add') {
    const entry = msg.entry;
    if (!isObject(entry)) return { ok: false, reason: 'malformed role loop add' };
    const out: Partial<Record<RoleLoopKey, string>> = {};
    for (const key of KEY_ORDER) {
      const v = entry[key];
      if (v === undefined) continue;
      if (typeof v !== 'string') return { ok: false, reason: 'malformed role loop add' };
      out[key] = v;
    }
    return { ok: true, edit: { kind, entry: out } };
  }
  return { ok: false, reason: 'unknown role loop edit' };
}

export interface RoleLoopsSection {
  state: 'rows' | 'error' | 'nodir';
  rows: RoleLoopRow[];
  error: string;
  note: string;
  applies: string;
  models: readonly string[];
  efforts: readonly string[];
  defaultModel: string;
  defaultEffort: string;
  contextLimitPlaceholder: string;
}

export function buildRoleLoopsSection(
  text: string | undefined,
  hasDir: boolean,
  folder: string,
  orchestrator: { model: string; effort: string },
  globalPercent = 0
): RoleLoopsSection {
  const parsed = hasDir ? roleLoopRows(text) : { ok: true as const, rows: [] };
  return {
    state: !hasDir ? 'nodir' : parsed.ok ? 'rows' : 'error',
    rows: parsed.ok ? parsed.rows : [],
    error: parsed.ok ? '' : `LOOP.json: ${parsed.error}`,
    note: roleLoopsProjectNote(folder),
    applies: ROLE_LOOPS_APPLIES_TEXT,
    models: ROLE_MODELS,
    efforts: ROLE_EFFORTS,
    defaultModel: orchestrator.model,
    defaultEffort: orchestrator.effort,
    contextLimitPlaceholder: globalPercent > 0 ? `${globalPercent}% (global)` : 'none (global limit off)',
  };
}
