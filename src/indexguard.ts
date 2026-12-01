// Guard for `.loopboard/TODO.md` (t-24da), pure logic only: which index write to refuse, which
// loaded version lost entries, which lines look cut, and which copies under `.loopboard/backup/`
// to delete. The store does the IO. NEVER import `vscode` or node typings here (`types: []`).
//
// Why: a loop write truncated the index before reading it, and a rebuild from a `grep | cut` view
// cut every long line. A task id leaves the index only by acceptance (into `DONE.md` first) or a
// board removal the store makes itself; any other disappearance is a loss.
//
// Retention of the rolling copies (feedback 4): every copy younger than `loopBoard.backup.days`
// stays, and the 20 newest stay whatever their age, so the first copy after a long break never
// deletes the last good one. Age is read from the name, not the modification time, which a
// restore, sync or checkout changes. The bound of 2000 deletes the oldest copies inside the window
// but never the newest of a UTC day, so a burst of writes cannot shorten the reach. `.kept` copies
// are limited by count only: restoring one is a human decision that may come later.
import { parseTodo } from './parser';

export const ROLLING_COPIES = 20;
export const KEPT_COPIES = 5;
export const DEFAULT_BACKUP_DAYS = 7;
export const MAX_BACKUP_DAYS = 365;
export const MAX_COPIES = 2000;
const DAY_MS = 86400000;
export const CUT_MIN_LENGTH = 150;
export const CUT_MIN_LINES = 3;

export function indexIds(text: string): string[] {
  return parseTodo(text).entries.map((e) => e.id).filter((id) => id.length > 0);
}

// Ids of `before` that are in neither `after` nor `done` nor `intended` (the ids the operation
// itself removes).
export function lostIds(before: readonly string[], after: readonly string[], done: readonly string[], intended: readonly string[] = []): string[] {
  const kept = new Set([...after, ...done, ...intended]);
  return before.filter((id) => !kept.has(id));
}

// `baseline`: the ids of the last version without an unexplained loss (undefined until the first
// observation of a session); `outstanding`: the ids reported lost and not back yet. The baseline
// never moves onto a damaged version, so a refresh of it neither reports the loss as gone nor
// lets a board write (a draft on an emptied index) through; it moves again once the lost ids are
// back. Ids the damaged version added are kept in the baseline, so a later restore that drops
// them is a loss too.
export interface GuardState {
  baseline: string[] | undefined;
  outstanding: string[];
}

export interface Observation {
  state: GuardState;
  lost: string[];
  fresh: string[]; // lost ids not reported before: warn about these only
}

export function observeVersion(state: GuardState, loaded: readonly string[], done: readonly string[]): Observation {
  if (!state.baseline) return { state: { baseline: [...loaded], outstanding: [] }, lost: [], fresh: [] };
  const lost = lostIds(state.baseline, loaded, done);
  if (!lost.length) return { state: { baseline: [...loaded], outstanding: [] }, lost, fresh: [] };
  const fresh = lost.filter((id) => !state.outstanding.includes(id));
  const baseline = [...state.baseline, ...loaded.filter((id) => !state.baseline!.includes(id))];
  return { state: { baseline, outstanding: lost }, lost, fresh };
}

// An own write normally becomes the baseline. While a loss is outstanding only template writes
// (heal, sync) get through, and they must not absorb the loss.
export function afterOwnWrite(state: GuardState, written: readonly string[]): GuardState {
  if (!state.outstanding.length) return { baseline: [...written], outstanding: [] };
  const base = state.baseline ?? [];
  return { baseline: [...base, ...written.filter((id) => !base.includes(id))], outstanding: state.outstanding };
}

// A load overlapping another load or an own write must not observe: it read an older file than
// the version already observed. `seq` and `gen` are taken before the load reads TODO.md.
export function staleLoad(seq: number, observedSeq: number, gen: number, currentGen: number): boolean {
  return gen !== currentGen || seq < observedSeq;
}

export type WriteVerdict =
  | { ok: true }
  | { ok: false; stage: 'read' | 'write'; missing: string[] };

// `observed` is the last index version the store saw this session (undefined before the first
// load or own write: nothing to compare with, so the read stage passes and an emptied file can
// still be healed on activation). Read stage: the text just read lost ids against it that are not
// in `done`. Write stage: the text about to be written lacks an id of the text just read that the
// operation does not remove (`removes`: accept and delete name their own id, everything else none).
export function checkIndexWrite(
  observed: readonly string[] | undefined,
  read: readonly string[],
  toWrite: readonly string[],
  done: readonly string[],
  removes: readonly string[] = []
): WriteVerdict {
  if (observed) {
    const missing = lostIds(observed, read, done);
    if (missing.length) return { ok: false, stage: 'read', missing };
  }
  const missing = lostIds(read, toWrite, [], removes);
  if (missing.length) return { ok: false, stage: 'write', missing };
  return { ok: true };
}

export interface CutFinding {
  width: number;
  unit: 'characters' | 'bytes';
  lines: number[]; // 1-based
}

function utf8Length(line: string): number {
  let n = 0;
  for (const ch of line) {
    const cp = ch.codePointAt(0) ?? 0;
    n += cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
  }
  return n;
}

// `cut -c` leaves every long line at one exact width (GNU cut counts bytes, so both units are
// tried). A single line at a typical width is not flagged: ordinary lines reach it by chance.
// Different line TEXTS are counted, so one question copied onto three tasks is not a finding.
// Returns the largest group (ties: the wider one).
export function findCutLines(text: string): CutFinding | undefined {
  const lines = text.split('\n').map((l) => l.replace(/\r$/, ''));
  let best: CutFinding | undefined;
  for (const unit of ['characters', 'bytes'] as const) {
    const groups = new Map<number, { texts: Set<string>; lines: number[] }>();
    lines.forEach((line, i) => {
      const width = unit === 'characters' ? [...line].length : utf8Length(line);
      if (width < CUT_MIN_LENGTH) return;
      const g = groups.get(width) ?? { texts: new Set<string>(), lines: [] };
      g.texts.add(line);
      g.lines.push(i + 1);
      groups.set(width, g);
    });
    for (const [width, g] of groups) {
      if (g.texts.size < CUT_MIN_LINES) continue;
      if (!best || g.lines.length > best.lines.length || (g.lines.length === best.lines.length && width > best.width)) {
        best = { width, unit, lines: g.lines };
      }
    }
  }
  return best;
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0');

// `TODO-20261201-183501-123.copy` (UTC): names sort by time, and no copy ends in `.md`, so the
// store watcher (`.loopboard/**/*.md`) never fires on one. The caller keeps `now` strictly
// increasing, so two copies never share a name. `board` marks the text a LoopBoard instance has
// just written itself: another window on the same folder recognises its board removal by it.
export function copyName(now: number, kind: 'copy' | 'kept' = 'copy', board = false): string {
  const d = new Date(now);
  const stamp = `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}-` +
    `${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}-${pad(d.getUTCMilliseconds(), 3)}`;
  return `TODO-${stamp}${board ? '-board' : ''}.${kind}`;
}

const COPY_RE = /^TODO-\d{8}-\d{6}-\d{3}(-board)?\.(copy|kept)$/;

// The epoch ms `copyName` was called with, or undefined for any other name (an impossible date
// such as month 13 included).
export function copyTime(name: string): number | undefined {
  const m = /^TODO-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})-(\d{3})(-board)?\.(copy|kept)$/.exec(name);
  if (!m) return undefined;
  const [y, mo, d, h, mi, sec, ms] = m.slice(1, 8).map(Number);
  const t = Date.UTC(y, mo - 1, d, h, mi, sec, ms);
  return copyName(t, m[9] as 'copy' | 'kept', !!m[8]) === name ? t : undefined;
}

export function sanitizeBackupDays(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > MAX_BACKUP_DAYS) return DEFAULT_BACKUP_DAYS;
  return value;
}

// The rolling copies to delete: `expired` are older than `days` x 24 h, `overflow` the oldest of
// the window beyond `max`. Neither touches the 20 newest; `overflow` spares the newest copy of each
// UTC day. A name in the future (a burst running ahead of the clock, a clock set back) is inside.
export function planRetention(names: readonly string[], now: number, days: number, max = MAX_COPIES): { expired: string[]; overflow: string[] } {
  const own = names.filter((n) => isCopyName(n) && copyTime(n) !== undefined).sort();
  const candidates = own.slice(0, Math.max(0, own.length - ROLLING_COPIES));
  const edge = now - days * DAY_MS;
  const expired = candidates.filter((n) => copyTime(n)! < edge);
  const inWindow = own.filter((n) => copyTime(n)! >= edge);
  const overflow: string[] = [];
  let excess = inWindow.length - max;
  if (excess > 0) {
    const dayOf = (n: string) => n.slice(0, 'TODO-yyyymmdd'.length);
    const lastOfDay = new Map<string, string>();
    for (const n of inWindow) lastOfDay.set(dayOf(n), n);
    const spared = new Set(lastOfDay.values());
    for (const n of candidates) {
      if (excess <= 0) break;
      if (copyTime(n)! < edge || spared.has(n)) continue;
      overflow.push(n);
      excess--;
    }
  }
  return { expired, overflow };
}

export function isCopyName(name: string, kind: 'copy' | 'kept' = 'copy'): boolean {
  const m = COPY_RE.exec(name);
  return !!m && m[2] === kind;
}

export function isBoardCopyName(name: string): boolean {
  const m = COPY_RE.exec(name);
  return !!m && m[1] === '-board' && m[2] === 'copy';
}

// A temp file of a copy whose rename never happened (a crash between write and rename).
export function isCopyTempName(name: string): boolean {
  return /^TODO-\d{8}-\d{6}-\d{3}(-board)?\.(copy|kept)\.tmp-/.test(name);
}

// The copies of `kind` to delete so the newest `keep` remain; names of any other shape are never
// planned.
export function planRotation(names: readonly string[], kind: 'copy' | 'kept' = 'copy', keep = kind === 'copy' ? ROLLING_COPIES : KEPT_COPIES): string[] {
  const own = names.filter((n) => isCopyName(n, kind)).sort();
  return own.slice(0, Math.max(0, own.length - keep));
}

export function newestCopy(names: readonly string[]): string | undefined {
  return names.filter((n) => isCopyName(n)).sort().pop();
}

// The once-per-session cache prune deletes every attachment directory whose task is in neither
// index nor `DONE.md`; on an emptied or lossy index that would be every live one.
export function pruneHold(todoMissing: boolean, entryCount: number, lostCount: number): string | undefined {
  if (todoMissing) return 'TODO.md missing or unreadable';
  if (entryCount === 0) return 'index has no entries';
  if (lostCount > 0) return `${lostCount} entr${lostCount === 1 ? 'y' : 'ies'} lost`;
  return undefined;
}

const listIds = (ids: readonly string[]) => ids.slice(0, 5).join(', ') + (ids.length > 5 ? `, and ${ids.length - 5} more` : '');

export function describeLoss(ids: readonly string[], copyPath: string | undefined): string {
  const n = ids.length;
  const copy = copyPath
    ? `A full copy from before is kept at ${copyPath}; restore it by hand if the loss was not intended.`
    : 'No copy of the earlier version exists.';
  return `LoopBoard: ${n} ${n === 1 ? 'entry' : 'entries'} vanished from .loopboard/TODO.md without reaching DONE.md (${listIds(ids)}). ${copy} ` +
    'Board edits stay refused until TODO.md holds these entries again or the window is reloaded.';
}

export function describeCut(f: CutFinding): string {
  const lines = f.lines.slice(0, 5).join(', ') + (f.lines.length > 5 ? ', ...' : '');
  return `LoopBoard: ${f.lines.length} different lines of .loopboard/TODO.md end at exactly ${f.width} ${f.unit} (line ${lines}), ` +
    'the shape a cut leaves behind. Compare them with a copy under .loopboard/backup/.';
}

export function cutKey(f: CutFinding | undefined): string {
  return f ? `${f.unit} ${f.width}: ${f.lines.join(',')}` : '';
}
