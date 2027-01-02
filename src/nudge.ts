import { IndexEntry, Task, GROOMER_HOLD } from './model';

export type NudgeReason = 'groom' | 'regroom' | 'backlog' | 'answers' | 'feedback';

export interface NudgeItem {
  taskId: string;
  reason: NudgeReason;
  changes: string[];
}

export function routeEntry(entry: IndexEntry): NudgeReason | null {
  const answered = (q: { answer: string }) => q.answer.trim().length > 0;

  if (entry.isDraft || entry.phase === 'new') {
    if (entry.groomer === GROOMER_HOLD) return null;
    if (entry.feedback.length > 0) return 'feedback';
    if (entry.questions.length > 0 && entry.questions.every(answered)) return 'regroom';
    if (entry.isDraft) return 'groom';
    return null;
  }

  if (entry.phase === 'feedback' && entry.groomer === GROOMER_HOLD) return null;
  if (entry.feedback.length > 0) return 'feedback';
  if (entry.phase === 'backlog') return 'backlog';
  if (entry.phase === 'feedback') {
    if (entry.questions.length > 0 && entry.questions.every(answered)) return 'answers';
    return null;
  }
  return null;
}

function changed(prev: Task, next: Task): boolean {
  return prev.raw !== next.raw || prev.detailRaw !== next.detailRaw;
}

function detailOnlyGrooming(prev: Task, next: Task): boolean {
  const folding = next.phase === 'feedback' && routeEntry(next) === 'answers';
  return (next.isDraft || next.phase === 'new' || folding) && prev.raw === next.raw;
}

const plural = (n: number, one: string, many = `${one}s`) => (n === 1 ? one : `${n} ${many}`);

export function describeChanges(prev: Task | undefined, next: Task): string[] {
  if (!prev) return ['new entry'];
  const out: string[] = [];

  if (prev.title !== next.title) out.push('title edited');
  if (prev.phase !== next.phase) out.push(`phase → ${next.phase}`);
  if (prev.model !== next.model) out.push(`model → ${next.model ?? 'default'}`);
  if (prev.effort !== next.effort) out.push(`effort → ${next.effort ?? 'default'}`);
  if (prev.groomer !== next.groomer) out.push(`groomer → ${next.groomer ?? 'default'}`);
  if (prev.groomerEffort !== next.groomerEffort) out.push(`groomer-effort → ${next.groomerEffort ?? 'default'}`);
  if (prev.reviewer !== next.reviewer) out.push(`reviewer → ${next.reviewer ?? 'default'}`);
  if (prev.reviewerEffort !== next.reviewerEffort) out.push(`reviewer-effort → ${next.reviewerEffort ?? 'default'}`);
  if (prev.checked !== next.checked) out.push(next.checked ? 'ticked' : 'unticked');

  const pq = prev.questions;
  const nq = next.questions;
  if (nq.length > pq.length) out.push(`${plural(nq.length - pq.length, 'question')} added`);
  if (nq.length < pq.length) out.push(`${plural(pq.length - nq.length, 'question')} removed`);
  for (let i = 0; i < Math.min(pq.length, nq.length); i++) {
    const at = `(question ${i + 1})`;
    const was = pq[i].answer.trim().length > 0;
    const is = nq[i].answer.trim().length > 0;
    if (!was && is) out.push(`answer filled ${at}`);
    else if (was && !is) out.push(`answer cleared ${at}`);
    else if (pq[i].answer !== nq[i].answer) out.push(`answer edited ${at}`);
    if (nq[i].suggestions.length > pq[i].suggestions.length) out.push(`suggestions added ${at}`);
    else if (nq[i].suggestions.length < pq[i].suggestions.length) out.push(`suggestions removed ${at}`);
  }

  const [fbBefore, fbAfter] = [prev.feedback.length, next.feedback.length];
  if (fbAfter > fbBefore) out.push(`${plural(fbAfter - fbBefore, 'feedback', 'feedback')} added`);
  else if (fbAfter < fbBefore) out.push(`${plural(fbBefore - fbAfter, 'feedback', 'feedback')} removed`);

  if ((prev.problem ?? '') !== (next.problem ?? '')) out.push('problem edited');
  if ((prev.description ?? '') !== (next.description ?? '')) out.push('description edited');
  if ((prev.goals ?? '') !== (next.goals ?? '')) out.push('goals edited');
  if ((prev.approach ?? '') !== (next.approach ?? '')) out.push('approach edited');
  if ((prev.delivered ?? '') !== (next.delivered ?? '')) out.push('delivered edited');
  if (next.worklog.length > prev.worklog.length) out.push('worklog appended');
  else if (prev.worklog.join('\n') !== next.worklog.join('\n')) out.push('worklog edited');
  for (const key of ['added', 'started', 'promoted', 'completed'] as const) {
    if ((prev[key] ?? '') !== (next[key] ?? '')) out.push(`meta ${key} ${next[key] ? 'set' : 'cleared'}`);
  }
  if (prev.links.join(',') !== next.links.join(',')) out.push(`meta link ${next.links.length ? 'set' : 'cleared'}`);
  if (prev.dependsOn.join(',') !== next.dependsOn.join(',')) out.push('depends on edited');

  return out.length ? out : ['changed'];
}

export function mergeNudgeItems(held: NudgeItem[], incoming: NudgeItem[]): NudgeItem[] {
  const out = held.map((h) => ({ ...h, changes: [...h.changes] }));
  for (const item of incoming) {
    const existing = out.find((h) => h.taskId === item.taskId);
    if (!existing) {
      out.push({ ...item, changes: [...item.changes] });
      continue;
    }
    existing.reason = item.reason;
    for (const c of item.changes) if (!existing.changes.includes(c)) existing.changes.push(c);
  }
  return out;
}

export function computeNudges(prev: Task[] | undefined, next: Task[], skipped?: NudgeItem[]): NudgeItem[] {
  if (!prev) return [];
  const before = new Map(prev.map((e) => [e.id, e]));
  const busy = next.some((e) => e.phase === 'inprogress');
  const items: NudgeItem[] = [];

  for (const entry of next) {
    const was = before.get(entry.id);
    if (was && !changed(was, entry)) continue;
    const reason = routeEntry(entry);
    if (!reason) continue;
    if (reason === 'backlog' && busy) continue;
    if (was && detailOnlyGrooming(was, entry)) {
      skipped?.push({ taskId: entry.id, reason, changes: describeChanges(was, entry) });
      continue;
    }
    items.push({ taskId: entry.id, reason, changes: describeChanges(was, entry) });
  }

  return items;
}

const REASON_TEXT: Record<NudgeReason, string> = {
  groom: 'is a draft to groom',
  regroom: 'has answers to fold in',
  backlog: 'is claimable in Backlog',
  answers: 'has all its questions answered',
  feedback: 'has feedback to address',
};

const MAX_NAMED = 5;

export function formatNudge(items: NudgeItem[]): string {
  const named = items.slice(0, MAX_NAMED)
    .map((i) => `${i.taskId}: ${(i.changes.length ? i.changes : ['changed']).join(', ')} — ${REASON_TEXT[i.reason]}`)
    .join('; ');
  const rest = items.length > MAX_NAMED ? `, and ${items.length - MAX_NAMED} more` : '';
  return `LoopBoard: the board changed — ${named}${rest}. Re-read .loopboard/LOOP.md and .loopboard/TODO.md and act per the rules as on any pass.`
    .replace(/\s+/g, ' ');
}

export const CONTEXT_NOTICE_OPENING = 'LoopBoard: context limit reached';

export function formatContextNotice(percent: number): string {
  return `${CONTEXT_NOTICE_OPENING} (${percent}%). Take no new tasks: finish only the task In Progress and let running groomers finish, then end the pass. LoopBoard restarts you once you are idle.`;
}
