import { textOf } from './subagents';

export interface OpenMonitor {
  id: string;
  deadline?: number;
}

export interface UnitJobs {
  monitors: OpenMonitor[];
  commands: string[];
}

export interface UnitRead extends UnitJobs {
  activityAt?: number;
  opener?: { at: number; quiet: boolean };
}

interface MonitorEvents {
  armedAt?: number;
  deadline?: number;
  queuedAt: number[];
  delivered: number;
}

export interface JobCarry extends UnitRead {
  partial: string;
  events?: ReadonlyMap<string, MonitorEvents>;
}

export const NO_JOBS: JobCarry = { partial: '', monitors: [], commands: [] };

export const SNAPSHOT_MS = 5000;
const EXPIRY_TOLERANCE_MS = 1000;

const RELEVANT = /"type":\s*"user"|queued_command|task-notification/;
const NOTE_OPEN = '<task-notification>';
const NOTE_CLOSE = '</task-notification>';
const TASK_ID = /<task-id>([^<]+)<\/task-id>/;
const END_STATUS = /<status>(?:completed|failed|killed|stopped)<\/status>/;
const EXPIRY_EVENT = /<event>\s*\[Monitor expired after[^\n]*\s*<\/event>\s*$/;

interface TranscriptLine {
  type?: unknown;
  timestamp?: unknown;
  operation?: unknown;
  content?: unknown;
  isMeta?: unknown;
  origin?: unknown;
  promptSource?: unknown;
  message?: { content?: unknown } | null;
  attachment?: { type?: unknown; prompt?: unknown } | null;
  toolUseResult?: unknown;
}

interface Notification {
  id?: string;
  hasStatus: boolean;
  ended: boolean;
  expiry: boolean;
}

function parseLine(line: string): TranscriptLine | undefined {
  if (!RELEVANT.test(line)) return undefined;
  try {
    const raw: unknown = JSON.parse(line);
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : undefined;
  } catch {
    return undefined;
  }
}

function notifications(text: string): Notification[] {
  return text.split(NOTE_OPEN).slice(1).map((block) => {
    const body = block.split(NOTE_CLOSE, 1)[0];
    const beforeFreeText = body.split('<summary>', 1)[0];
    return {
      id: TASK_ID.exec(beforeFreeText)?.[1],
      hasStatus: beforeFreeText.includes('<status>'),
      ended: END_STATUS.test(beforeFreeText),
      expiry: EXPIRY_EVENT.test(body),
    };
  });
}

function onlyNotifications(text: string): boolean {
  const [before, ...blocks] = text.split(NOTE_OPEN);
  return blocks.length > 0 && !before.trim() && blocks.every((block) => block.trimEnd().endsWith(NOTE_CLOSE));
}

function isToolResult(line: TranscriptLine): boolean {
  const content = line.message?.content;
  return line.toolUseResult !== undefined || (Array.isArray(content) && content.some((part) => part?.type === 'tool_result'));
}

function opensTurn(line: TranscriptLine): boolean {
  return line.type === 'user' && !isToolResult(line) && !(line.isMeta === true && !line.origin && !line.promptSource);
}

export function scanJobs(chunk: string, carry: JobCarry = NO_JOBS): JobCarry {
  const lines = (carry.partial + chunk).split('\n');
  const partial = lines.pop() ?? '';
  const monitors = new Map(carry.monitors.map((m) => [m.id, m.deadline]));
  const commands = new Set(carry.commands);
  const events = new Map([...(carry.events ?? [])].map(([id, e]) => [id, { ...e, queuedAt: [...e.queuedAt] }]));
  let { activityAt, opener } = carry;
  const end = (id: string): void => {
    monitors.delete(id);
    commands.delete(id);
  };
  const eventsOf = (id: string): MonitorEvents => {
    const known = events.get(id) ?? { queuedAt: [], delivered: 0 };
    events.set(id, known);
    return known;
  };
  const active = (at: number): void => {
    if (Number.isFinite(at)) activityAt = Math.max(activityAt ?? at, at);
  };
  const isQuiet = (note: Notification, at: number): boolean => {
    if (!note.id || note.hasStatus) return false;
    const monitor = eventsOf(note.id);
    const queuedAt = monitor.queuedAt.shift() ?? at;
    const first = monitor.delivered++ === 0;
    if (note.expiry || (monitor.deadline !== undefined && queuedAt >= monitor.deadline - EXPIRY_TOLERANCE_MS)) return true;
    return first && monitor.armedAt !== undefined && queuedAt - monitor.armedAt <= SNAPSHOT_MS;
  };
  const deliver = (text: string, at: number): boolean => {
    const quiet = notifications(text).map((note) => isQuiet(note, at)).every(Boolean) && onlyNotifications(text);
    if (!quiet) active(at);
    return quiet;
  };
  for (const text of lines) {
    const line = parseLine(text);
    if (!line || line.type === 'assistant') continue;
    const at = Date.parse(String(line.timestamp));
    const texts = [line.content, line.message?.content, line.attachment?.prompt].map(textOf);
    for (const note of texts.flatMap(notifications)) {
      if (note.id && note.ended) end(note.id);
      if (note.id && !note.hasStatus && line.type === 'queue-operation' && line.operation === 'enqueue') eventsOf(note.id).queuedAt.push(at);
    }
    if (line.type === 'attachment' && line.attachment?.type === 'queued_command') deliver(texts[2], at);
    if (opensTurn(line)) opener = { at, quiet: deliver(texts[1], at) };
    if (line.type !== 'user' || !line.toolUseResult || typeof line.toolUseResult !== 'object') continue;
    const result = line.toolUseResult as {
      taskId?: unknown; timeoutMs?: unknown; persistent?: unknown; backgroundTaskId?: unknown; task_id?: unknown; agentId?: unknown; answers?: unknown;
    };
    if (typeof result.taskId === 'string' && typeof result.timeoutMs === 'number') {
      const endless = result.timeoutMs === 0 || result.persistent === true;
      const deadline = endless ? undefined : at + result.timeoutMs;
      monitors.set(result.taskId, deadline);
      Object.assign(eventsOf(result.taskId), { armedAt: at, deadline });
    }
    if (typeof result.backgroundTaskId === 'string' && result.backgroundTaskId) commands.add(result.backgroundTaskId);
    if (typeof result.task_id === 'string') end(result.task_id);
    if (result.backgroundTaskId || result.agentId || result.answers) active(at);
  }
  return { partial, monitors: [...monitors].map(([id, deadline]) => ({ id, deadline })), commands: [...commands], activityAt, opener, events };
}

export function openJobs(jobs: UnitJobs, now: number): UnitJobs {
  return {
    monitors: jobs.monitors.filter((m) => m.deadline === undefined || m.deadline > now),
    commands: [...jobs.commands],
  };
}

function counted(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

export function describeJobs(jobs: UnitJobs | undefined): string {
  if (!jobs) return 'transcript not read';
  const parts: string[] = [];
  if (jobs.monitors.length) parts.push(`${counted(jobs.monitors.length, 'open monitor')} (${jobs.monitors.map((m) => m.id).join(', ')})`);
  if (jobs.commands.length) parts.push(`${counted(jobs.commands.length, 'open background command')} (${jobs.commands.join(', ')})`);
  return parts.length ? parts.join(' and ') : 'no open monitor or background command in the transcript';
}

export function describeEndedJobs(status: string | undefined, jobs: UnitJobs | undefined): string {
  if (status === 'idle') return '';
  if ((status !== 'shell' && status !== 'waiting') || !jobs) return 'open monitors not read';
  const monitors = `ends ${counted(jobs.monitors.length, 'monitor')}`;
  return jobs.commands.length ? `${monitors} and ${counted(jobs.commands.length, 'background command')}` : monitors;
}
