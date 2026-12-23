export type RevealReason = 'new panel' | 'hidden panel' | 'visible panel';

export interface RevealTiming {
  postNow: boolean;
  reason: RevealReason;
}

export function revealTiming(created: boolean, wasVisible: boolean): RevealTiming {
  if (created) return { postNow: false, reason: 'new panel' };
  if (!wasVisible) return { postNow: false, reason: 'hidden panel' };
  return { postNow: true, reason: 'visible panel' };
}

export interface RevealRequest {
  taskId?: string;
  phase?: string;
  composer?: boolean;
  search?: string;
  tag?: string;
  columns?: string;
}

export function describeRevealRequest(r: RevealRequest): string {
  if (r.tag !== undefined) return r.tag ? `tag ${r.tag}` : 'tag overview';
  if (r.composer) return 'New Story';
  if (r.columns) return r.columns === 'all' ? 'whole board' : `phase ${r.columns}`;
  if (r.search !== undefined) return `search ${r.search}`;
  return r.taskId ?? 'board';
}

export function describeRevealTiming(t: RevealTiming): string {
  return `${t.postNow ? 'posted now' : 'deferred to ready'} (${t.reason})`;
}
