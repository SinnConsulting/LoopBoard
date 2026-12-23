import { Model, isModel } from './model';

export const AGENT_STALE_MS = 60 * 60 * 1000;

export const ASYNC_ACK = 'Async agent launched successfully';

const SYNTHETIC_MODEL = '<synthetic>';

export interface AgentMeta {
  agentType: string;
  description: string;
  toolUseId: string;
  spawnDepth: number;
  model: string;
  stoppedByUser: boolean;
  parentAgentId?: string;
}

export function parseAgentMeta(text: string): AgentMeta | undefined {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const o = raw as Record<string, unknown>;
  if (typeof o.agentType !== 'string' || typeof o.toolUseId !== 'string') return undefined;
  return {
    agentType: o.agentType,
    description: typeof o.description === 'string' ? o.description : '',
    toolUseId: o.toolUseId,
    spawnDepth: typeof o.spawnDepth === 'number' ? o.spawnDepth : 1,
    model: typeof o.model === 'string' ? o.model : '',
    stoppedByUser: o.stoppedByUser === true,
    parentAgentId: typeof o.parentAgentId === 'string' ? o.parentAgentId : undefined,
  };
}

export function agentIdFromMetaName(name: string): string | undefined {
  const m = /^agent-(.+)\.meta\.json$/.exec(name);
  return m ? m[1] : undefined;
}

export function parseAgentModel(transcript: string): string | undefined {
  for (const line of transcript.split('\n')) {
    if (!line.includes('"assistant"')) continue;
    let raw: unknown;
    try {
      raw = JSON.parse(line);
    } catch {
      continue;
    }
    const o = raw as { type?: unknown; message?: { model?: unknown } | null } | null;
    const model = o?.type === 'assistant' ? o.message?.model : undefined;
    if (typeof model === 'string' && model && model !== SYNTHETIC_MODEL) return model;
  }
  return undefined;
}

export interface ModelMismatch {
  alias: Model;
  configured: string;
  observed: string;
}

function withoutSuffix(modelId: string): string {
  return modelId.replace(/\[[^\]]*\]$/, '');
}

export function modelMismatch(
  alias: string,
  observed: string | undefined,
  configured: readonly { id: Model; modelId: string }[]
): ModelMismatch | undefined {
  if (!observed || !isModel(alias)) return undefined;
  const expected = configured.find((m) => m.id === alias)?.modelId;
  if (!expected || withoutSuffix(expected) === withoutSuffix(observed)) return undefined;
  return { alias, configured: expected, observed };
}

export function describeModelMismatch(m: ModelMismatch): string {
  return `transcript records ${m.observed}, MODELS.md holds ${m.configured} for ${m.alias}`;
}

export function agentTranscriptName(id: string): string {
  return `agent-${id}.jsonl`;
}

export function parseAgentStart(head: string): number | undefined {
  const firstLine = head.split('\n', 1)[0];
  const m = /"timestamp":"([^"]+)"/.exec(firstLine);
  if (!m) return undefined;
  const at = Date.parse(m[1]);
  return Number.isFinite(at) ? at : undefined;
}

export type MarkerEvent =
  | { kind: 'finished'; agentId?: string; toolUseId?: string }
  | { kind: 'relived'; agentId: string; at?: number };

export interface MarkerCarry {
  partial: string;
  seen: string[];
}

export interface MarkerScan {
  events: MarkerEvent[];
  carry: MarkerCarry;
}

const NOTIFICATION_ID = /<task-id>([^<]+)<\/task-id>/;
const NOTIFICATION_STATUS = /<status>(?:completed|failed|killed)<\/status>/;

function parseStamp(value: unknown): number | undefined {
  if (typeof value !== 'string') return undefined;
  const at = Date.parse(value);
  return Number.isFinite(at) ? at : undefined;
}

export function textOf(value: unknown): string {
  if (typeof value === 'string') return value;
  if (!Array.isArray(value)) return '';
  return value
    .map((part) => (part && typeof part === 'object' && typeof (part as { text?: unknown }).text === 'string'
      ? (part as { text: string }).text
      : ''))
    .join('\n');
}

export function scanMarkers(
  chunk: string,
  known: readonly string[],
  carry: MarkerCarry = { partial: '', seen: [] }
): MarkerScan {
  const lines = (carry.partial + chunk).split('\n');
  const nextPartial = lines.pop() ?? '';
  const events: MarkerEvent[] = [];
  const wanted = new Set(known);
  const seen = new Set(carry.seen);
  const finish = (id: string, event: MarkerEvent): void => {
    if (!wanted.has(id) || seen.has(id)) return;
    seen.add(id);
    events.push(event);
  };
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let raw: unknown;
    try {
      raw = JSON.parse(trimmed);
    } catch {
      continue;
    }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const o = raw as { content?: unknown; timestamp?: unknown; message?: { content?: unknown } | null };
    const message = o.message && typeof o.message === 'object' ? o.message : undefined;
    const at = parseStamp(o.timestamp);
    const note = `${textOf(o.content)}\n${textOf(message?.content)}`;
    if (note.includes('<task-notification>')) {
      const id = NOTIFICATION_ID.exec(note);
      if (id && NOTIFICATION_STATUS.test(note)) finish(id[1], { kind: 'finished', agentId: id[1] });
    }
    const parts = Array.isArray(message?.content) ? (message!.content as unknown[]) : [];
    for (const part of parts) {
      if (!part || typeof part !== 'object') continue;
      const block = part as { type?: unknown; tool_use_id?: unknown; content?: unknown; name?: unknown; input?: unknown };
      if (block.type === 'tool_result' && typeof block.tool_use_id === 'string') {
        if (textOf(block.content).trimStart().startsWith(ASYNC_ACK)) continue;
        finish(block.tool_use_id, { kind: 'finished', toolUseId: block.tool_use_id });
      } else if (block.type === 'tool_use' && block.name === 'SendMessage') {
        const to = (block.input as { to?: unknown } | null | undefined)?.to;
        if (typeof to !== 'string' || !wanted.has(to)) continue;
        seen.delete(to);
        events.push({ kind: 'relived', agentId: to, at });
      }
    }
  }
  return { events, carry: { partial: nextPartial, seen: [...seen] } };
}

export interface AgentEntry extends AgentMeta {
  id: string;
  mtime: number;
  startedAt?: number;
}

export interface AgentRow {
  id: string;
  agentType: string;
  description: string;
  model: string;
  startedAt?: number;
  observedModel?: string;
}

export interface AgentFold {
  rows: AgentRow[];
  stale: string[];
}

function matchesAgent(event: MarkerEvent, entry: AgentEntry): boolean {
  if (event.agentId !== undefined) return event.agentId === entry.id;
  if (event.kind === 'finished' && event.toolUseId !== undefined) return event.toolUseId === entry.toolUseId;
  return false;
}

export function foldAgents(metas: readonly AgentEntry[], events: readonly MarkerEvent[], now: number): AgentFold {
  const rows: AgentRow[] = [];
  const stale: string[] = [];
  for (const entry of metas) {
    if (entry.stoppedByUser) continue;
    let finished = false;
    let resumedAt: number | undefined;
    for (const event of events) {
      if (!matchesAgent(event, entry)) continue;
      finished = event.kind === 'finished';
      if (event.kind === 'relived' && event.at !== undefined) resumedAt = event.at;
    }
    if (finished) continue;
    if (now - entry.mtime > AGENT_STALE_MS) {
      stale.push(entry.id);
      continue;
    }
    rows.push({
      id: entry.id,
      agentType: entry.agentType,
      description: entry.description,
      model: entry.model,
      startedAt: resumedAt ?? entry.startedAt,
    });
  }
  return { rows, stale };
}

export interface AgentLabel {
  id: string;
  label: string;
  head: string;
  title: string;
  titled: boolean;
  model: string;
  duration: string;
  mismatch?: string;
}

export function workerHead(model: string, effort = ''): string {
  return [model, effort].filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1).toLowerCase()).join(' ');
}

const TITLE_RE = /^(?:(groom|work|review)\s+)?(?:(opus|sonnet|fable|haiku)-)?(low|medium|high|xhigh|max)-(t-[0-9a-z]+):\s*(.*)$/i;
const ALIAS_RE = /opus|sonnet|fable|haiku/i;

export function describeAgent(row: AgentRow, now: number, titleOf?: (taskId: string) => string | undefined): AgentLabel {
  const model = row.model ?? '';
  const alias = (ALIAS_RE.exec(model)?.[0] ?? '').toLowerCase();
  const duration = formatDuration(row.startedAt, now);
  const m = TITLE_RE.exec(row.description.trim());
  if (m) {
    const [, mode, named, effort, taskId, text] = m;
    const spawnModel = (named || alias).toLowerCase();
    const head = `${mode ? `${mode.toLowerCase()} ` : ''}${spawnModel ? `${spawnModel}-` : ''}${effort.toLowerCase()}-${taskId}:`;
    const title = titleOf?.(taskId) || text;
    return { id: row.id, label: `${head} ${title}`.trim(), head: workerHead(spawnModel, effort), title: `${taskId}: ${title}`, titled: true, model, duration };
  }
  let label = row.agentType;
  if (row.description) label = row.agentType === 'general-purpose' ? row.description : `${row.agentType} · ${row.description}`;
  return { id: row.id, label, head: workerHead(alias), title: label, titled: false, model, duration };
}

function formatDuration(startedAt: number | undefined, now: number): string {
  if (startedAt === undefined || !Number.isFinite(startedAt)) return '';
  const seconds = Math.max(0, Math.round((now - startedAt) / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

export interface AgentEdges {
  started: AgentRow[];
  gone: AgentRow[];
}

export function foldAgentEdges(before: readonly AgentRow[], rows: readonly AgentRow[] | undefined): AgentEdges {
  if (rows === undefined) return { started: [], gone: [] };
  const was = new Set(before.map((r) => r.id));
  const now = new Set(rows.map((r) => r.id));
  return {
    started: rows.filter((r) => !was.has(r.id)),
    gone: before.filter((r) => !now.has(r.id)),
  };
}

export interface SubagentRead {
  sessionId: string;
  rows: AgentRow[];
}

export function rowsForEdges(read: SubagentRead | undefined, endedSession: string | undefined): AgentRow[] | undefined {
  if (!read) return undefined;
  if (endedSession !== undefined && read.sessionId === endedSession) return undefined;
  return read.rows;
}

export function describeAgentEdge(kind: 'start' | 'gone', row: AgentRow, now: number): string {
  const { id, label, model, duration, titled } = describeAgent(row, now);
  const head = `${label}${model && !titled ? ` · ${model}` : ''} (agent ${id})`;
  if (kind === 'start') return head;
  return `${head} — no longer live${duration ? ` after ${duration}` : ''}`;
}

export function describeAgentSide(rows: readonly AgentRow[], unreadable: boolean, acting: boolean, now: number): string {
  if (!rows.length) return unreadable ? 'no live subagents (session unreadable)' : 'no live subagents';
  const count = `${rows.length} live subagent${rows.length === 1 ? '' : 's'}`;
  const labels = rows.map((r) => describeAgent(r, now).label).join(', ');
  return acting ? `killed ${count}: ${labels}` : `${count} left running: ${labels}`;
}
