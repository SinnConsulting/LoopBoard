import { textOf } from './subagents';

export interface OpenMonitor {
  id: string;
  deadline?: number;
}

export interface UnitJobs {
  monitors: OpenMonitor[];
  commands: string[];
}

export interface JobCarry extends UnitJobs {
  partial: string;
}

export const NO_JOBS: JobCarry = { partial: '', monitors: [], commands: [] };

const RELEVANT = /backgroundTaskId|timeoutMs|task_id|task-notification/;
const TASK_ID = /<task-id>([^<]+)<\/task-id>/;
const END_STATUS = /<status>(?:completed|failed|killed|stopped)<\/status>/;

interface TranscriptLine {
  type?: unknown;
  timestamp?: unknown;
  content?: unknown;
  message?: { content?: unknown } | null;
  attachment?: { prompt?: unknown } | null;
  toolUseResult?: unknown;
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

function endedByNotification(line: TranscriptLine): string[] {
  const note = [line.content, line.message?.content, line.attachment?.prompt].map(textOf).join('\n');
  return note.split('<task-notification>').slice(1).flatMap((block) => {
    const beforeFreeText = block.split('<summary>', 1)[0];
    const id = TASK_ID.exec(beforeFreeText);
    return id && END_STATUS.test(beforeFreeText) ? [id[1]] : [];
  });
}

export function scanJobs(chunk: string, carry: JobCarry = NO_JOBS): JobCarry {
  const lines = (carry.partial + chunk).split('\n');
  const partial = lines.pop() ?? '';
  const monitors = new Map(carry.monitors.map((m) => [m.id, m.deadline]));
  const commands = new Set(carry.commands);
  const end = (id: string): void => {
    monitors.delete(id);
    commands.delete(id);
  };
  for (const text of lines) {
    const line = parseLine(text);
    if (!line || line.type === 'assistant') continue;
    endedByNotification(line).forEach(end);
    if (line.type !== 'user' || !line.toolUseResult || typeof line.toolUseResult !== 'object') continue;
    const result = line.toolUseResult as { taskId?: unknown; timeoutMs?: unknown; persistent?: unknown; backgroundTaskId?: unknown; task_id?: unknown };
    if (typeof result.taskId === 'string' && typeof result.timeoutMs === 'number') {
      const endless = result.timeoutMs === 0 || result.persistent === true;
      monitors.set(result.taskId, endless ? undefined : Date.parse(String(line.timestamp)) + result.timeoutMs);
    }
    if (typeof result.backgroundTaskId === 'string' && result.backgroundTaskId) commands.add(result.backgroundTaskId);
    if (typeof result.task_id === 'string') end(result.task_id);
  }
  return { partial, monitors: [...monitors].map(([id, deadline]) => ({ id, deadline })), commands: [...commands] };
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
  if (status !== 'shell' || !jobs) return 'open monitors not read';
  const monitors = `ends ${counted(jobs.monitors.length, 'monitor')}`;
  return jobs.commands.length ? `${monitors} and ${counted(jobs.commands.length, 'background command')}` : monitors;
}
