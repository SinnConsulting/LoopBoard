// Single owner of all `.loopboard/` file IO: load, watch, and merge-save. This is the only module
// that knows paths. Layout (v2):
//   <workspace>/.loopboard/TODO.md          slim task index (grammar v5)
//   <workspace>/.loopboard/DONE.md          accepted index, newest first (lazy)
//   <workspace>/.loopboard/LOOP.md          rules + loop worker instructions
//   <workspace>/.loopboard/tags.md          tag colors (lazy, t-0b10; a missing file reads as empty)
//   <workspace>/.loopboard/tasks/<id>.md    per-task detail
//   <workspace>/.loopboard/backup/          copies of TODO.md (t-24da; never `*.md`, own .gitignore)
import * as vscode from 'vscode';
import { Board, DoneEntry, IndexEntry, Task, TaskDetail } from './model';
import { parseTodo, parseDone, EDITABLE_PHASES } from './parser';
import { serializeTodo, serializeDone } from './writer';
import { parseTaskFile, serializeTaskFile, draftIndexParts } from './taskfile';
import { FieldPatch, applyPatch, applyDetailPatch, patchTarget, normalizeModel, normalizeGroomer, normalizeReviewer, normalizeEffort } from './merge';
import { promoteIndex, promoteIndexIfReady, promoteDetail, demoteIndex, demoteDetail, acceptDetail, acceptDoneEntry, moveEntry, MoveOutcome } from './gates';
import { isEmptyOrMissing, planSync, SyncPlan } from './sync';
import { Mutex } from './serialize';
import { attachRoute, stripAttachmentLink, unreferencedAttachments } from './attachments';
import { parseRegistry, serializeRegistry, registryEntries, registryUnparsedCount, applyTagColor } from './tags';
import {
  GuardState, afterOwnWrite, checkIndexWrite, copyName, describeLoss, describeRefusal,
  indexIds, isBoardCopyName, isCopyTempName, lostIds, newestCopy, observeVersion, planRotation, pruneHold, staleLoad,
  planRetention, sanitizeBackupDays, DEFAULT_BACKUP_DAYS, MAX_BACKUP_DAYS, MAX_COPIES,
} from './indexguard';

export type SaveOutcome = { status: 'applied' | 'conflict' | 'notfound' | 'error' | 'unsupported'; message?: string };
export type AttachOutcome = SaveOutcome & { path?: string; description?: string; title?: string; feedback?: string[] };
export type DraftOutcome = SaveOutcome & { id?: string };
// The routing values a new draft is written with (t-0e99): the composer's picks, or the defaults.
// Each is validated for its own role; anything off-list is simply left absent.
export interface DraftRouting {
  groomer?: string;
  groomerEffort?: string;
  model?: string;
  effort?: string;
  reviewer?: string;
  reviewerEffort?: string;
}
export type ReorderOutcome = { status: MoveOutcome; message?: string };

// Opt-in debug trace level (loopBoard.debug). `off` = the sink is never touched.
export type DebugLevel = 'off' | 'info' | 'verbose';

const DECODER = new TextDecoder();
const ENCODER = new TextEncoder();

// debug.log growth bound (t-2901): tail-cap at 10 MB, trimming oldest lines on a newline boundary.
const DEBUG_MAX_BYTES = 10 * 1024 * 1024;
// Coalesce a burst of debugLog pushes into one disk write (mirrors the 300ms notify debounce).
const DEBUG_FLUSH_MS = 300;

// Trim a debug.log byte buffer to the newest DEBUG_MAX_BYTES, dropping from the front to the first
// newline PAST the overflow so no half-line survives at the top. Byte-based: 0x0A never appears
// inside a UTF-8 multibyte sequence, so cutting on it can never split a character.
function trimDebugTail(bytes: Uint8Array): Uint8Array {
  if (bytes.byteLength <= DEBUG_MAX_BYTES) return bytes;
  let cut = bytes.byteLength - DEBUG_MAX_BYTES;
  while (cut < bytes.byteLength && bytes[cut] !== 0x0a) cut++;
  cut = Math.min(cut + 1, bytes.byteLength); // skip the newline itself
  return bytes.subarray(cut);
}

// t-058e (human decision): any file type, size-capped only — no type allowlist or denylist. Size
// cap is configurable (loopBoard.maxAttachmentSizeMB); this default is only used if a caller
// doesn't pass one.
const DEFAULT_MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;

const ORPHAN_TEMP_MS = 60 * 1000;

// Keep only the basename, drop anything not alphanumeric/dot/dash/underscore (blocks path
// traversal and shell-hostile characters), and fall back to a safe default if that empties it.
function sanitizeAttachmentFilename(name: string): string {
  const base = name.replace(/^.*[/\\]/, '').trim();
  const cleaned = base.replace(/[^A-Za-z0-9._-]/g, '_');
  return cleaned || 'attachment';
}

function emptyDetail(): TaskDetail {
  return { worklog: [], links: [], dependsOn: [], tags: [], unknownLines: [], raw: '' };
}

export class Store {
  private loopboardUri: vscode.Uri;
  private todoUri: vscode.Uri;
  private doneUri: vscode.Uri;
  private loopUri: vscode.Uri;
  private tagsUri: vscode.Uri;
  private tasksDir: vscode.Uri;
  private cacheDir: vscode.Uri;
  private backupDir: vscode.Uri;
  private debugLogUri: vscode.Uri;
  private watchers: vscode.FileSystemWatcher[] = [];
  private debounceTimer: ReturnType<typeof setTimeout> | undefined;
  // Debug sink (t-2901): in-memory buffer → debounced flush → read-concat-write of debug.log,
  // serialized on debugTail (NOT writeLock — logging must never block or nest inside a real save).
  private debugBuffer: string[] = [];
  private debugFlushTimer: ReturnType<typeof setTimeout> | undefined;
  private debugTail: Promise<void> = Promise.resolve();
  private listeners: (() => void)[] = [];
  private _loopText = '';
  // Serializes every mutating file operation so their read -> parse -> apply -> write cycles
  // never interleave. Without this a Save All fan-out (N concurrent applyFieldPatch calls, which
  // VSCode does not serialize) races on TODO.md: a stale read clobbers a just-saved field, and
  // two same-instant writes collide on the shared temp file — data loss (t-rac1).
  private writeLock = new Mutex();
  // Monotonic counter feeding atomicWrite's temp-file name so two writes in the same millisecond
  // never target the same temp path.
  private tmpSeq = 0;
  todoMissing = false;
  // Index guard (t-24da), see `GuardState`. The baseline moves on every readable load AND every own
  // index write (else a board delete followed by another board write inside the watcher debounce
  // would read as a loss). The first guard step of a session, a load or an activation write
  // (heal, sync), starts from the newest copy on disk, read before anything is copied.
  // `indexGen` counts own writes and `loadSeq` loads, so a load that read before a later load or
  // an own write does not observe. `guardLock` serializes the state, the copies and the guarded
  // write; load() takes it without `writeLock`. `prevText`: the last observed or written text, the
  // version kept when the next observation finds a loss. `refusal`: the reason of the latest refused
  // index write, set in the step that refuses and read by the caller's `conflict` outcome.
  private guard: GuardState = { baseline: undefined, outstanding: [] };
  private guardStarted = false;
  private prevText: string | undefined;
  private indexGen = 0;
  private loadSeq = 0;
  private observedSeq = 0;
  private guardLock = new Mutex();
  private lastCopy: { text: string; name: string } | undefined;
  private lastCopyMs = 0;
  private lossReported = false;
  private pruneHeldLogged = false;
  private indexWarnings: string[] = [];
  private refusal: string | undefined;
  private badBackupDays = new Set<string>();
  private copyBoundLogged = false;

  // `getDebugLevel` reads loopBoard.debug on demand — injected so the store stays config-agnostic
  // (no getConfiguration call here) and testable. Defaults to `off` (no logging) when unset.
  // `getBackupDays` likewise returns the raw loopBoard.backup.days, checked at each rotation.
  constructor(
    private folder: vscode.WorkspaceFolder,
    private getDebugLevel: () => DebugLevel = () => 'off',
    private getBackupDays: () => unknown = () => DEFAULT_BACKUP_DAYS
  ) {
    this.loopboardUri = vscode.Uri.joinPath(folder.uri, '.loopboard');
    this.todoUri = vscode.Uri.joinPath(this.loopboardUri, 'TODO.md');
    this.doneUri = vscode.Uri.joinPath(this.loopboardUri, 'DONE.md');
    this.loopUri = vscode.Uri.joinPath(this.loopboardUri, 'LOOP.md');
    this.tagsUri = vscode.Uri.joinPath(this.loopboardUri, 'tags.md');
    this.tasksDir = vscode.Uri.joinPath(this.loopboardUri, 'tasks');
    this.cacheDir = vscode.Uri.joinPath(this.loopboardUri, 'cache');
    this.backupDir = vscode.Uri.joinPath(this.loopboardUri, 'backup');
    this.debugLogUri = vscode.Uri.joinPath(this.loopboardUri, 'debug.log');
  }

  // Opt-in verbose trace (t-2901). Appends one line to `.loopboard/debug.log` when loopBoard.debug
  // is `info`/`verbose` and the call's level is not below the setting; `off` returns immediately
  // (nothing constructed, no read, no write). The line is pushed onto an in-memory buffer and a
  // debounced flush is scheduled — best-effort, never blocks a real save. Values are logged
  // VERBATIM: debug.log lives under `.loopboard/`, which users are told to gitignore (LoopBoard
  // never adds it), so it stays on the machine unless someone commits it.
  debugLog(level: 'info' | 'verbose', event: string, detail?: string): void {
    const current = this.getDebugLevel();
    if (current === 'off') return;
    if (level === 'verbose' && current !== 'verbose') return;
    const line = detail === undefined
      ? `${new Date().toISOString()}\t${event}`
      : `${new Date().toISOString()}\t${event}\t${detail}`;
    this.debugBuffer.push(line);
    if (this.debugFlushTimer) clearTimeout(this.debugFlushTimer);
    this.debugFlushTimer = setTimeout(() => void this.flushDebug(), DEBUG_FLUSH_MS);
  }

  // Force the pending debug lines to disk now (called on deactivate so the tail survives a clean
  // shutdown). Cancels the debounce and chains the flush onto debugTail so it never interleaves
  // with an in-flight flush.
  async flushDebug(): Promise<void> {
    if (this.debugFlushTimer) {
      clearTimeout(this.debugFlushTimer);
      this.debugFlushTimer = undefined;
    }
    this.debugTail = this.debugTail.then(() => this.doFlushDebug());
    return this.debugTail;
  }

  // read whole debug.log → concat buffered lines → 10 MB tail-trim → write whole file. No
  // temp+rename (a torn write only garbles a trailing line, never source-of-truth); errors are
  // swallowed so a logging failure never surfaces.
  private async doFlushDebug(): Promise<void> {
    if (this.debugBuffer.length === 0) return;
    const pending = this.debugBuffer;
    this.debugBuffer = [];
    try {
      const existing = (await this.readFile(this.debugLogUri)) ?? '';
      const text = existing + pending.join('\n') + '\n';
      await vscode.workspace.fs.writeFile(this.debugLogUri, trimDebugTail(ENCODER.encode(text)));
    } catch {
      // best-effort trace: a logging failure must never break a real save
    }
  }

  get workspaceName(): string {
    return this.folder.name;
  }

  // Resolve a workspace-relative path (e.g. an attachment link's `.loopboard/cache/<id>/<file>`)
  // to a full Uri — keeps path knowledge inside store per the module's one-job charter.
  resolveWorkspacePath(relative: string): vscode.Uri {
    return vscode.Uri.joinPath(this.folder.uri, relative);
  }

  // Raw `.loopboard/LOOP.md` text (empty if missing); consumed by buildLoopCommand.
  get loopText(): string {
    return this._loopText;
  }

  dispose(): void {
    for (const w of this.watchers) w.dispose();
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    if (this.debugFlushTimer) clearTimeout(this.debugFlushTimer);
  }

  onChange(listener: () => void): void {
    this.listeners.push(listener);
  }

  startWatching(): void {
    const pattern = new vscode.RelativePattern(this.folder, '.loopboard/**/*.md');
    const watcher = vscode.workspace.createFileSystemWatcher(pattern);
    const fire = () => this.debouncedNotify();
    watcher.onDidChange(fire);
    watcher.onDidCreate(fire);
    watcher.onDidDelete(fire);
    this.watchers.push(watcher);
  }

  private debouncedNotify(): void {
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    this.debounceTimer = setTimeout(() => {
      for (const l of this.listeners) l();
    }, 300);
  }

  private async readFile(uri: vscode.Uri): Promise<string | undefined> {
    try {
      const bytes = await vscode.workspace.fs.readFile(uri);
      return DECODER.decode(bytes);
    } catch {
      return undefined;
    }
  }

  private taskUri(id: string): vscode.Uri {
    return vscode.Uri.joinPath(this.tasksDir, `${id}.md`);
  }

  private taskCacheDir(id: string): vscode.Uri {
    return vscode.Uri.joinPath(this.cacheDir, id);
  }

  // Compose a card view-model from an index entry + its (possibly empty) task file.
  private compose(entry: IndexEntry, detail: TaskDetail, hasDetailFile: boolean): Task {
    return {
      ...detail,
      ...entry,
      completed: detail.completed, // detail owns Meta.completed on active tasks
      unknownLines: [...entry.unknownLines, ...detail.unknownLines],
      raw: entry.raw,
      // The spread would otherwise drop the detail file's own text (both halves call the field
      // `raw`); nudge.ts fingerprints index + detail text to see a `tasks/<id>.md`-only edit
      // (t-f1b0), so it is kept under its own name.
      detailRaw: detail.raw,
      hasDetailFile,
    };
  }

  async load(): Promise<Board> {
    const gen = this.indexGen;
    const seq = ++this.loadSeq;
    const todoText = await this.readFile(this.todoUri);
    this.todoMissing = todoText === undefined;
    const doneText = (await this.readFile(this.doneUri)) ?? '';
    this._loopText = (await this.readFile(this.loopUri)) ?? '';

    const doc = parseTodo(todoText ?? '');
    const tasks: Task[] = [];
    for (const entry of doc.entries) {
      const detailText = await this.readFile(this.taskUri(entry.id));
      const detail = detailText === undefined ? emptyDetail() : parseTaskFile(detailText);
      tasks.push(this.compose(entry, detail, detailText !== undefined));
    }
    const done: DoneEntry[] = [];
    const doneEntries = parseDone(doneText);
    for (const entry of doneEntries) {
      const detailText = await this.readFile(this.taskUri(entry.id));
      const detail = detailText === undefined ? emptyDetail() : parseTaskFile(detailText);
      done.push({
        ...entry,
        problem: detail.problem,
        description: detail.description,
        goals: detail.goals,
        approach: detail.approach,
        delivered: detail.delivered,
        tags: detail.tags,
      });
    }
    const registry = parseRegistry((await this.readFile(this.tagsUri)) ?? '');
    const tagRegistry = registryEntries(registry);
    this.debugLog('verbose', 'tags-read', `${tagRegistry.length} tag(s), ${registryUnparsedCount(registry)} unparsed line(s)`);
    const observed = await this.observeLoad(todoText, doneEntries.map((e) => e.id), seq, gen);
    // Once per session: prune cache dirs whose task exists in neither index nor DONE (a task
    // removed outside the board strands its attachments; cleanup otherwise only fires on
    // acceptance or board-side delete). Held while the index is missing or empty, and for the rest
    // of the session once a loss was reported: such an index means "unreadable or damaged", not
    // "no tasks", and pruning would wipe live cache dirs. Only a load that observed decides.
    const hold = this.prunedOrphans || !observed ? undefined
      : this.lossReported ? 'entries were lost this session' : pruneHold(this.todoMissing, doc.entries.length, 0);
    if (hold && !this.pruneHeldLogged) {
      this.pruneHeldLogged = true;
      this.debugLog('info', 'prune-held', `cache prune held (${hold}); retried on a later load`);
    }
    if (!this.prunedOrphans && observed && !hold) {
      this.prunedOrphans = true;
      const liveIds = new Set<string>([...doc.entries.map((e) => e.id), ...doneEntries.map((e) => e.id)]);
      void this.pruneOrphanedCacheDirs(liveIds);
    }
    return { preamble: doc.preamble, tasks, done, tagRegistry };
  }

  private prunedOrphans = false;

  // The native warnings the last loads found (lost entries), each handed out once.
  takeIndexWarnings(): string[] {
    const out = this.indexWarnings;
    this.indexWarnings = [];
    return out;
  }

  // Load-time half of the index guard: observe the loaded version (loss check), copy it.
  // Returns false when the load is stale and did not observe.
  private async observeLoad(todoText: string | undefined, doneIds: string[], seq: number, gen: number): Promise<boolean> {
    return this.guardLock.run(async () => {
      if (staleLoad(seq, this.observedSeq, gen, this.indexGen)) {
        this.debugLog('verbose', 'index-observe', 'skipped: a later load or an own index write already observed a newer file');
        return false;
      }
      this.observedSeq = seq;
      await this.startGuard();
      await this.observe(todoText, async () => doneIds);
      await this.copyIndex(todoText);
      return true;
    });
  }

  // Under guardLock. Compare a version with the baseline; a newly lost id keeps the previous
  // version as a `.kept` copy and queues one warning, unless the version is exactly the text
  // another LoopBoard window on this folder has just written (its board removal, not a loss). A
  // readable version then becomes the baseline; a blank or unreadable one is held.
  private async observe(text: string | undefined, getDone: () => Promise<string[]>): Promise<void> {
    const loaded = indexIds(text ?? '');
    const blank = text === undefined || !text.trim();
    const done = this.guard.baseline && lostIds(this.guard.baseline, loaded, []).length ? await getDone() : [];
    const o = observeVersion(this.guard, loaded, done, blank);
    if (o.fresh.length && text !== undefined && (await this.writtenByAnotherWindow(text))) {
      this.debugLog('info', 'index-removed-elsewhere', `${o.fresh.join(', ')} removed by another LoopBoard window on this folder, not a loss`);
      this.guard = { baseline: loaded, outstanding: [] };
      this.prevText = text;
      return;
    }
    if (this.guard.outstanding.length && !o.state.outstanding.length) {
      this.debugLog('info', 'index-restored', `TODO.md is readable again (${loaded.length} entries) and is the baseline now; hold on ${this.guard.outstanding.join(', ')} ended, board edits accepted again`);
    }
    this.guard = o.state;
    if (o.fresh.length) {
      this.lossReported = true;
      const kept = await this.keepCopy(this.prevText);
      const what = text === undefined ? 'TODO.md could not be read' : !text.trim() ? 'TODO.md is empty' : `${loaded.length} entries left`;
      const decision = blank ? 'version held, board edits refused while TODO.md is empty or unreadable' : 'version accepted as the baseline, board edits go on';
      this.debugLog('info', 'index-lost', `${o.fresh.length} id(s) gone and not in DONE.md (${what}): ${o.fresh.join(', ')}; kept copy ${kept ?? 'none'}; ${decision}`);
      this.indexWarnings.push(describeLoss(o.fresh, kept, blank));
    }
    this.prevText = text;
  }

  // Under guardLock, once per session before anything is copied: the newest copy on disk becomes
  // the baseline, the previous text and the last copy.
  private async startGuard(): Promise<void> {
    if (this.guardStarted) return;
    this.guardStarted = true;
    const names = await this.backupNames();
    const name = newestCopy(names);
    const text = name === undefined ? undefined : await this.readFile(vscode.Uri.joinPath(this.backupDir, name));
    if (name === undefined || text === undefined) return;
    this.lastCopy = { text, name };
    this.prevText = text;
    this.guard = { baseline: indexIds(text), outstanding: [] };
  }

  private async backupNames(): Promise<string[]> {
    try {
      return (await vscode.workspace.fs.readDirectory(this.backupDir)).map(([n]) => n);
    } catch {
      return [];
    }
  }

  // Only on a loss: is `text` exactly one of the newest board copies (written by an instance's own
  // write)? Ours never match here, since an own write moves the baseline.
  private async writtenByAnotherWindow(text: string): Promise<boolean> {
    const boards = (await this.backupNames()).filter(isBoardCopyName).sort().slice(-5);
    for (const name of boards) {
      if ((await this.readFile(vscode.Uri.joinPath(this.backupDir, name))) === text) return true;
    }
    return false;
  }

  // The only `TODO.md` write (t-24da). `read` is the text the caller just read and built `text`
  // from; `removes` the ids the operation removes (accept and delete: their own). Refuses, leaving
  // the file untouched, on ids lost against the baseline (not in DONE.md) or ids the write would
  // drop; a refusal is the existing `conflict` outcome at every caller, its reason in `refusal`.
  // `template` writes (heal, sync, scaffold) skip the baseline check so an emptied index can still
  // be healed, but the first guard step of a session observes their read, so a loss while no
  // window was open is still reported.
  private async writeIndex(op: string, read: string | undefined, text: string, removes: string[] = [], template = false): Promise<boolean> {
    return this.guardLock.run(async () => {
      const readDone = async () => parseDone((await this.readFile(this.doneUri)) ?? '').map((e) => e.id);
      if (!this.guardStarted) {
        await this.startGuard();
        await this.observe(read, readDone);
      }
      const readIds = indexIds(read ?? '');
      const writeIds = indexIds(text);
      const baseline = template ? undefined : this.guard.baseline;
      let verdict = checkIndexWrite(baseline, readIds, writeIds, [], removes);
      // DONE.md is read only when an id is missing, not on every write.
      if (!verdict.ok && verdict.stage === 'read') verdict = checkIndexWrite(baseline, readIds, writeIds, await readDone(), removes);
      if (!verdict.ok) {
        const why = verdict.stage === 'write'
          ? 'the write would drop'
          : read === undefined || !read.trim() ? 'TODO.md could not be read or is empty, last observed version held' : 'TODO.md lost since last observed';
        this.debugLog('info', 'index-refused', `${op}: ${why} ${verdict.missing.join(', ')}; TODO.md left untouched`);
        this.refusal = describeRefusal(verdict, read === undefined || !read.trim());
        return false;
      }
      await this.copyIndex(read);
      await this.atomicWrite(this.todoUri, text);
      this.indexGen++;
      this.guard = afterOwnWrite(this.guard, writeIds);
      this.prevText = text;
      // The written version is copied too, marked as a board write: a window closed before the
      // watcher's load then does not leave the pre-write copy as the next session's baseline,
      // and another window on this folder recognises the removal.
      await this.copyIndex(text, true);
      return true;
    });
  }

  // Under guardLock. A complete copy of a non-blank index text, unless it equals the last copy.
  // A failed copy is logged and does not block the write it precedes.
  private async copyIndex(text: string | undefined, board = false): Promise<string | undefined> {
    if (text === undefined || !text.trim()) return undefined;
    if (this.lastCopy?.text === text) return this.lastCopy.name;
    try {
      await vscode.workspace.fs.createDirectory(this.backupDir);
      const ignore = vscode.Uri.joinPath(this.backupDir, '.gitignore');
      if (!(await this.fileExists(ignore))) await this.atomicWrite(ignore, '*\n');
      const name = copyName(this.nextCopyMs(), 'copy', board);
      await this.atomicWrite(vscode.Uri.joinPath(this.backupDir, name), text);
      this.lastCopy = { text, name };
      this.debugLog('verbose', 'backup-copy', `${name} (${indexIds(text).length} entries)`);
      await this.rotateCopies('copy');
      return name;
    } catch (err) {
      this.debugLog('info', 'backup-copy', `failed, no copy of this version: ${err instanceof Error ? err.message : String(err)}`);
      return undefined;
    }
  }

  private nextCopyMs(): number {
    this.lastCopyMs = Math.max(Date.now(), this.lastCopyMs + 1);
    return this.lastCopyMs;
  }

  // Under guardLock: the version before a loss as a `.kept` copy, which the rolling rotation never
  // deletes. Returns its workspace-relative path.
  private async keepCopy(text: string | undefined): Promise<string | undefined> {
    if (text === undefined || !text.trim()) return undefined;
    const name = copyName(this.nextCopyMs(), 'kept');
    try {
      await vscode.workspace.fs.createDirectory(this.backupDir);
      await this.atomicWrite(vscode.Uri.joinPath(this.backupDir, name), text);
      this.debugLog('verbose', 'backup-copy', `${name} kept outside the rotation`);
      await this.rotateCopies('kept');
      return `.loopboard/backup/${name}`;
    } catch (err) {
      this.debugLog('info', 'backup-copy', `failed to keep ${name}: ${err instanceof Error ? err.message : String(err)}`);
      return undefined;
    }
  }

  private async rotateCopies(kind: 'copy' | 'kept'): Promise<void> {
    const names = await this.backupNames();
    if (kind === 'copy') {
      const days = this.backupDays();
      const plan = planRetention(names, Date.now(), days);
      if (plan.overflow.length && !this.copyBoundLogged) {
        this.copyBoundLogged = true;
        this.debugLog('info', 'backup-bound', `more than ${MAX_COPIES} copies inside the ${days}-day window: the oldest are deleted, the newest copy of each day stays`);
      }
      await this.deleteCopies(plan.expired, `older than ${days} days`);
      await this.deleteCopies(plan.overflow, `over the bound of ${MAX_COPIES} copies inside ${days} days`);
    } else {
      for (const name of planRotation(names, kind)) {
        try {
          await vscode.workspace.fs.delete(vscode.Uri.joinPath(this.backupDir, name));
          this.debugLog('verbose', 'backup-rotate', `${name} deleted`);
        } catch {
          // already gone
        }
      }
    }
    // A temp file older than a minute lost its rename (a crash mid-copy); a younger one may be
    // another window's copy in flight.
    for (const name of names.filter(isCopyTempName)) {
      const uri = vscode.Uri.joinPath(this.backupDir, name);
      try {
        if (Date.now() - (await vscode.workspace.fs.stat(uri)).mtime < ORPHAN_TEMP_MS) continue;
        await vscode.workspace.fs.delete(uri);
        this.debugLog('verbose', 'backup-rotate', `${name} deleted (orphaned temp file)`);
      } catch {
        // already gone
      }
    }
  }

  private backupDays(): number {
    const raw = this.getBackupDays();
    const days = sanitizeBackupDays(raw);
    const shown = typeof raw === 'string' ? JSON.stringify(raw) : String(raw);
    if (days !== raw && !this.badBackupDays.has(shown)) {
      this.badBackupDays.add(shown);
      this.debugLog('info', 'backup-days', `loopBoard.backup.days ${shown} is not a whole number from 1 to ${MAX_BACKUP_DAYS}, ${DEFAULT_BACKUP_DAYS} used`);
    }
    return days;
  }

  // One line per reason, however many copies a lowered setting deletes at once.
  private async deleteCopies(names: string[], reason: string): Promise<void> {
    let deleted = 0;
    for (const name of names) {
      try {
        await vscode.workspace.fs.delete(vscode.Uri.joinPath(this.backupDir, name));
        deleted++;
      } catch {
        // already gone
      }
    }
    if (!names.length) return;
    this.debugLog('verbose', 'backup-rotate', `${deleted} of ${names.length} deleted, ${reason} (oldest ${names[0]}, newest ${names[names.length - 1]})`);
  }

  private async pruneOrphanedCacheDirs(liveIds: Set<string>): Promise<void> {
    let entries: [string, vscode.FileType][];
    try {
      entries = await vscode.workspace.fs.readDirectory(this.cacheDir);
    } catch {
      return; // no cache dir yet
    }
    for (const [name, type] of entries) {
      // Conservative: only id-shaped directories, and only when the id is live nowhere.
      if (type !== vscode.FileType.Directory) continue;
      if (!/^t-[a-z0-9]{4}$/.test(name)) continue;
      if (liveIds.has(name)) continue;
      await this.clearAttachments(name);
    }
  }

  // Atomic write: temp file in the same dir, then rename over the target. The temp name mixes a
  // monotonic counter and a random suffix (not just a millisecond timestamp) so concurrent writes
  // — even in the same millisecond, or from another Store instance — never collide on one temp
  // path (which would let the second rename consume a temp the first already moved, losing the
  // target file).
  private async atomicWrite(uri: vscode.Uri, text: string): Promise<void> {
    const suffix = `${Date.now()}-${this.tmpSeq++}-${Math.random().toString(36).slice(2, 8)}`;
    const tmp = uri.with({ path: `${uri.path}.tmp-${suffix}` });
    await vscode.workspace.fs.writeFile(tmp, ENCODER.encode(text));
    await vscode.workspace.fs.rename(tmp, uri, { overwrite: true });
  }

  private async ensureTasksDir(): Promise<void> {
    await vscode.workspace.fs.createDirectory(this.tasksDir);
  }

  // Stage an attachment's bytes under .loopboard/cache/<id>/ (any file type, size-capped only —
  // t-058e; ephemeral, cleared on acceptance, see clearAttachments). `appendToDraft` false (a
  // field-scoped stage: draft text, answer or feedback editor, New Story composer) only stages and
  // returns the path; the caller folds the link into its own field and saves it. true (an
  // unscoped card drop) appends the link to a DRAFT's text; for a groomed task it is refused
  // before anything is written (t-24da, `attachRoute`): the board never writes the Description.
  async stageAttachment(taskId: string, filename: string, bytes: Uint8Array, maxBytes = DEFAULT_MAX_ATTACHMENT_BYTES, appendToDraft = true): Promise<AttachOutcome> {
    if (bytes.byteLength > maxBytes) {
      return { status: 'error', message: `Attachment is too large (max ${Math.round(maxBytes / (1024 * 1024))}MB).` };
    }
    const indexText = await this.readFile(this.todoUri);
    const doc = parseTodo(indexText ?? '');
    const entry = doc.entries.find((e) => e.id === taskId);
    if (!entry) return { status: 'notfound' };
    const route = attachRoute(entry.isDraft, !appendToDraft);
    if (route === 'refuse') {
      this.debugLog('info', 'attach-refused', `${taskId} -> ${filename}: unscoped attach on a groomed task, nothing staged`);
      return { status: 'error', message: 'A file for a groomed story goes into its feedback composer. Reload the board and drop it again.' };
    }

    const taskCacheDir = this.taskCacheDir(taskId);
    await vscode.workspace.fs.createDirectory(taskCacheDir);
    const safeName = await this.dedupeAttachmentName(taskCacheDir, sanitizeAttachmentFilename(filename));
    await vscode.workspace.fs.writeFile(vscode.Uri.joinPath(taskCacheDir, safeName), bytes);
    const relPath = `.loopboard/cache/${taskId}/${safeName}`;
    this.debugLog('verbose', 'attach', `${taskId} -> ${relPath} (${bytes.byteLength}b)`);
    if (route === 'field') return { status: 'applied', path: relPath };

    // Drafts (t-att1 rework): the raw draft text IS the story the groomer structures, so the
    // link must land there — a link only in the task-file Description never shows in the text
    // and can be lost when grooming rewrites ## Description. Append to the index title instead,
    // as `[name](path)` (image name, then the path in brackets).
    entry.title = `${entry.title} [${safeName}](${relPath})`;
    if (!(await this.writeIndex('attach', indexText, serializeTodo(doc)))) return { status: 'conflict', message: this.refusal };
    return { status: 'applied', path: relPath, title: entry.title };
  }

  // Rewrite a fresh draft's pending-attachment placeholders (t-att1 rework: the composer inserts
  // `[name](loopboard-pending:<n>)` at the caret while typing — no id/path exists until Save
  // Draft stages the bytes) to the real staged cache paths. A placeholder the user deleted from
  // the text gets its link appended at the end instead, so a staged file is never unreferenced.
  // `removedTokens` (t-5f50): placeholders whose staging failed (e.g. rejected by the size cap)
  // are stripped entirely rather than left as a dangling `[name](loopboard-pending:<n>)` link
  // pointing at a file that was never written.
  async resolvePendingLinks(taskId: string, files: { token: string; name: string; path: string }[], removedTokens: string[] = []): Promise<SaveOutcome> {
    if (!files.length && !removedTokens.length) return { status: 'applied' };
    return this.writeLock.run(async (): Promise<SaveOutcome> => {
      const indexText = await this.readFile(this.todoUri);
      const doc = parseTodo(indexText ?? '');
      const entry = doc.entries.find((e) => e.id === taskId);
      if (!entry) return { status: 'notfound' };
      let title = entry.title;
      for (const f of files) {
        // Rewrite the whole `[label](token)` link, not just the path: dedupe may have renamed
        // the staged file (image.png → image-2.png) and the label must show the on-disk name.
        const escapedToken = f.token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const linkRe = f.token ? new RegExp(`\\[[^\\]]*\\]\\(${escapedToken}\\)`, 'g') : null;
        title = linkRe && linkRe.test(title)
          ? title.replace(linkRe, `[${f.name}](${f.path})`)
          : `${title} [${f.name}](${f.path})`;
      }
      for (const token of removedTokens) {
        const escapedToken = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        title = title.replace(new RegExp(`\\s?\\[[^\\]]*\\]\\(${escapedToken}\\)`, 'g'), '');
      }
      if (title !== entry.title) {
        entry.title = title;
        const written = await this.writeIndex('resolvePendingLinks', indexText, serializeTodo(doc));
        if (!written) return { status: 'conflict', message: this.refusal };
        this.debugLog('verbose', 'resolvePendingLinks', `${taskId} -> ${files.length} link(s), ${removedTokens.length} removed`);
      }
      return { status: 'applied' };
    });
  }

  // Avoid clobbering an existing file with the same name: name, name-2, name-3, ...
  private async dedupeAttachmentName(dir: vscode.Uri, name: string): Promise<string> {
    const dot = name.lastIndexOf('.');
    const stem = dot > 0 ? name.slice(0, dot) : name;
    const ext = dot > 0 ? name.slice(dot) : '';
    let candidate = name;
    let n = 2;
    while (await this.fileExists(vscode.Uri.joinPath(dir, candidate))) {
      candidate = `${stem}-${n}${ext}`;
      n++;
    }
    return candidate;
  }

  private async fileExists(uri: vscode.Uri): Promise<boolean> {
    try {
      await vscode.workspace.fs.stat(uri);
      return true;
    } catch {
      return false;
    }
  }

  // Remove ONE staged attachment: a draft chip's × or a feedback chip's × (t-ae10). The path must
  // point inside this task's own cache dir (no separators/.. in the filename). The store owns
  // both the delete and the link removal so the webview and disk can't diverge; the returned
  // title/feedback let the webview mirror the result verbatim. A DRAFT: delete the file, strip
  // the link from the draft text and the Description. A groomed task (t-24da): strip the link
  // from its `feedback:` lines only, never touch the task file, and delete the cached file only
  // when nothing else of the task (the Description included) still links it.
  async removeAttachment(taskId: string, relPath: string): Promise<AttachOutcome> {
    const prefix = `.loopboard/cache/${taskId}/`;
    const name = relPath.startsWith(prefix) ? relPath.slice(prefix.length) : '';
    if (!name || name.includes('/') || name.includes('\\') || name.includes('..')) {
      return { status: 'error', message: 'Not a staged attachment of this task.' };
    }
    return this.writeLock.run(async () => {
      const indexText = await this.readFile(this.todoUri);
      const doc = parseTodo(indexText ?? '');
      const entry = doc.entries.find((e) => e.id === taskId);
      if (!entry) return { status: 'notfound' as const };
      if (!entry.isDraft) {
        const removed = entry.feedback.filter((f) => stripAttachmentLink(f, relPath) !== f).join('\n');
        if (removed) {
          entry.feedback = entry.feedback.map((f) => stripAttachmentLink(f, relPath)).filter((f) => f.length > 0);
          if (!(await this.writeIndex('detach', indexText, serializeTodo(doc)))) return { status: 'conflict' as const, message: this.refusal };
          this.debugLog('verbose', 'detach-feedback', `${taskId} -> stripped ${relPath} from feedback`);
          await this.deleteUnreferencedAttachments(entry, removed);
        }
        this.debugLog('verbose', 'detach', `${taskId} -> ${relPath}${removed ? '' : ' (no feedback line links it, nothing changed)'}`);
        return { status: 'applied' as const, title: entry.title, feedback: entry.feedback };
      }
      try {
        await vscode.workspace.fs.delete(vscode.Uri.joinPath(this.taskCacheDir(taskId), name));
      } catch {
        // file already gone — still strip the dangling link below
      }
      const escaped = relPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const linkRe = new RegExp(`[ \\t]*\\[[^\\]]*\\]\\(${escaped}\\)`, 'g');
      // Drafts carry their links in the raw draft text (the index title); strip there too —
      // but never down to an empty title.
      const strippedTitle = entry.title.replace(linkRe, '').replace(/[ \t]{2,}/g, ' ').trim();
      const titleChanged = strippedTitle !== entry.title && strippedTitle.length > 0;
      if (titleChanged) entry.title = strippedTitle;
      const detailText = await this.readFile(this.taskUri(entry.id));
      const detail = detailText === undefined ? emptyDetail() : parseTaskFile(detailText);
      const strippedDesc = (detail.description ?? '')
        .replace(linkRe, '')
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
      const descChanged = strippedDesc !== (detail.description ?? '');
      if (descChanged) {
        detail.description = strippedDesc;
        await this.ensureTasksDir();
        await this.atomicWrite(this.taskUri(entry.id), serializeTaskFile(detail, entry.title, entry.id));
      }
      // A feedback-scoped link lives in its own `feedback:` line (t-ae10, replacing t-b149's note
      // strip): strip it from whichever line holds that path, and drop a line the strip empties.
      const strippedFeedback = entry.feedback.map((f) => stripAttachmentLink(f, relPath)).filter((f) => f.length > 0);
      const feedbackChanged = strippedFeedback.join('\n') !== entry.feedback.join('\n');
      if (feedbackChanged) {
        entry.feedback = strippedFeedback;
        this.debugLog('verbose', 'detach-feedback', `${taskId} -> stripped ${relPath} from feedback`);
      }
      // Only the INDEX halves (title on a draft, feedback text) need the index rewritten; a description
      // strip is a task-file write on its own since the `rev:` bump it used to persist is gone.
      if (titleChanged || feedbackChanged) {
        if (!(await this.writeIndex('detach', indexText, serializeTodo(doc)))) return { status: 'conflict' as const, message: this.refusal };
      }
      this.debugLog('verbose', 'detach', `${taskId} -> ${relPath}`);
      return { status: 'applied' as const, description: detail.description, title: entry.title, feedback: entry.feedback };
    });
  }

  // Delete a task's staged attachments (t-att1: fires on acceptance to DONE; deleteTask also
  // calls this opportunistically). Best-effort — a missing cache dir is not an error.
  private async clearAttachments(taskId: string): Promise<void> {
    try {
      await vscode.workspace.fs.delete(this.taskCacheDir(taskId), { recursive: true });
    } catch {
      // no cache dir for this task — nothing to clean up
    }
  }

  // Delete the cached files a removed feedback item linked, unless the same path is still
  // mentioned elsewhere in the entry (title, questions/answers, other feedback items) or its task
  // file. The keep/delete decision is the pure `unreferencedAttachments`. Called inside the
  // write lock, after the index write. Best-effort per file.
  private async deleteUnreferencedAttachments(entry: IndexEntry, removed: string): Promise<void> {
    const detailText = (await this.readFile(this.taskUri(entry.id))) ?? '';
    const remaining = [entry.title, ...entry.questions.flatMap((q) => [q.text, q.answer, ...q.suggestions]), ...entry.feedback, detailText];
    for (const relPath of unreferencedAttachments(removed, remaining, entry.id)) {
      const name = relPath.slice(`.loopboard/cache/${entry.id}/`.length);
      try {
        await vscode.workspace.fs.delete(vscode.Uri.joinPath(this.taskCacheDir(entry.id), name));
        this.debugLog('verbose', 'feedback-delete-file', `${entry.id} -> ${relPath}`);
      } catch {
        // already gone — nothing to clean up
      }
    }
  }

  // Re-read -> re-parse -> apply one field patch -> serialize whole file -> atomic write.
  // Index fields patch TODO.md; detail fields patch tasks/<id>.md (created if absent).
  async applyFieldPatch(patch: FieldPatch): Promise<SaveOutcome> {
    return this.writeLock.run(async () => {
      if (patchTarget(patch.field) === 'index') {
        const indexText = await this.readFile(this.todoUri);
        const doc = parseTodo(indexText ?? '');
        const result = applyPatch(doc, patch);
        const fb = patch.field === 'feedbackAdd' ? 'feedback-add'
          : patch.field === 'feedbackItem' ? (patch.value.trim() ? 'feedback-edit' : 'feedback-delete')
          : undefined;
        if (result.status === 'noop') {
          // A feedback delete whose item the loop already removed (or an empty add): nothing to do.
          this.debugLog('verbose', `${fb}-noop`, `${patch.taskId} #${patch.itemIndex ?? '-'} -> nothing to do (item already gone, or empty)`);
          return { status: 'applied' };
        }
        if (result.status !== 'applied') {
          // A same-field disk-wins conflict silently drops a human edit — an especially important line.
          if (result.status === 'conflict') this.debugLog('info', 'conflict', `${patch.taskId} ${fb ?? patch.field} -> ${patch.value}`);
          // A field this build does not know (t-5831) — a webview/host build mismatch, not a conflict.
          if (result.status === 'unsupported') this.debugLog('info', 'unsupported', `${patch.taskId} ${patch.field} -> ${patch.value}`);
          return { status: result.status };
        }
        if (!(await this.writeIndex(fb ?? patch.field, indexText, serializeTodo(doc)))) return { status: 'conflict', message: this.refusal };
        this.debugLog('verbose', fb ?? 'patch', `${patch.taskId} ${fb ? `#${patch.itemIndex ?? 'end'}` : patch.field} -> applied = ${patch.value}`);
        // The single-line rule (t-c4d1) changed the value on its way to disk: say what came in and
        // what was stored (JSON-quoted, so the folded line breaks stay visible on one log line).
        if (result.canonicalized) {
          this.debugLog('verbose', 'canonicalize', `${patch.taskId} ${fb ?? patch.field} -> ${JSON.stringify(result.canonicalized.raw)} → ${JSON.stringify(result.canonicalized.stored)}`);
        }
        // Deleting a feedback item from the board deletes the cached files only it linked (t-ae10);
        // a path still mentioned anywhere else in the entry or its task file is kept.
        if (fb === 'feedback-delete' && result.removed !== undefined && result.entry) {
          await this.deleteUnreferencedAttachments(result.entry, result.removed);
        }
        return { status: 'applied' };
      }
      // Detail patch: need the index entry for its id + title (writer rewrites the H1).
      const indexText = await this.readFile(this.todoUri);
      const doc = parseTodo(indexText ?? '');
      const entry = doc.entries.find((e) => e.id === patch.taskId);
      if (!entry) return { status: 'notfound' };
      const detailText = await this.readFile(this.taskUri(entry.id));
      const detail = detailText === undefined ? emptyDetail() : parseTaskFile(detailText);
      const result = applyDetailPatch(detail, patch);
      if (result.status !== 'applied') {
        if (result.status === 'conflict') this.debugLog('info', 'conflict', `${patch.taskId} ${patch.field} -> ${patch.value}`);
        // patchTarget routes every unrecognised field here, so this is the usual unsupported path.
        if (result.status === 'unsupported') this.debugLog('info', 'unsupported', `${patch.taskId} ${patch.field} -> ${patch.value}`);
        return { status: result.status };
      }
      await this.ensureTasksDir();
      // ONE file per save again (t-f1b0): the detail patch used to write TODO.md a second time
      // purely to persist a `rev:` bump. The loop now learns about a detail-only edit from the
      // nudge, whose fingerprint covers the task file's text.
      await this.atomicWrite(this.taskUri(entry.id), serializeTaskFile(detail, entry.title, entry.id));
      this.debugLog('verbose', 'patch', `${patch.taskId} ${patch.field} -> applied = ${patch.value}`);
      return { status: 'applied' };
    });
  }

  // Set ONE tag's color in `.loopboard/tags.md` (t-0b10): re-read, change that tag's line, write the
  // whole file atomically. The file is created on the first write; a color whose on-disk value is
  // neither the board's base nor the requested one is a same-field conflict (disk wins).
  async setTagColor(tag: string, color: string, base: string): Promise<SaveOutcome> {
    return this.writeLock.run(async () => {
      const reg = parseRegistry((await this.readFile(this.tagsUri)) ?? '');
      const result = applyTagColor(reg, tag, color, base);
      if (result.status !== 'applied') {
        this.debugLog('info', result.status, `tags.md ${tag} -> ${color}`);
        return { status: result.status };
      }
      await this.atomicWrite(this.tagsUri, serializeRegistry(result.registry));
      this.debugLog('verbose', 'tags-color', `${tag}: ${result.before || 'none'} → ${color || 'none'}`);
      return { status: 'applied' };
    });
  }

  // Promote a New task to Backlog: index patch (phase/checkbox) then detail patch (promoted/worklog).
  // `onlyIfReady` is the armed auto-promote's fire path (t-39e2): the fresh entry must still pass
  // the ready predicate, else nothing is written and the outcome is `conflict`.
  async promote(taskId: string, today: string, onlyIfReady = false): Promise<SaveOutcome> {
    return this.writeLock.run(async () => {
      const indexText = await this.readFile(this.todoUri);
      const doc = parseTodo(indexText ?? '');
      const entry = doc.entries.find((e) => e.id === taskId);
      if (!entry) return { status: 'notfound' };
      if (onlyIfReady) {
        if (promoteIndexIfReady(entry) === 'conflict') {
          this.debugLog('info', 'promote', `${entry.id} -> conflict (no longer ready to auto-promote)`);
          return { status: 'conflict' };
        }
      } else {
        promoteIndex(entry);
      }

      const detailText = await this.readFile(this.taskUri(entry.id));
      const detail = detailText === undefined ? emptyDetail() : parseTaskFile(detailText);
      promoteDetail(detail, today);
      if (!(await this.writeIndex('promote', indexText, serializeTodo(doc)))) return { status: 'conflict', message: this.refusal };

      await this.ensureTasksDir();
      await this.atomicWrite(this.taskUri(entry.id), serializeTaskFile(detail, entry.title, entry.id));
      this.debugLog('info', 'promote', `${entry.id} -> backlog`);
      return { status: 'applied' };
    });
  }

  // Demote a Backlog task back to New: inverse of promote. Re-checks the on-disk phase after
  // re-parsing — a loop may have claimed the task between render and click — and refuses
  // (status: 'conflict') if it's no longer Backlog, so a race never yanks work out from under
  // a worker (Disk wins, same conflict model as field patches).
  async demote(taskId: string, today: string): Promise<SaveOutcome> {
    const indexText = await this.readFile(this.todoUri);
    const doc = parseTodo(indexText ?? '');
    const entry = doc.entries.find((e) => e.id === taskId);
    if (!entry) return { status: 'notfound' };
    if (entry.phase !== 'backlog') {
      this.debugLog('info', 'demote', `${taskId} -> conflict (not backlog)`);
      return { status: 'conflict' };
    }

    const detailText = await this.readFile(this.taskUri(entry.id));
    const detail = detailText === undefined ? emptyDetail() : parseTaskFile(detailText);
    demoteIndex(entry);
    demoteDetail(detail, today);
    if (!(await this.writeIndex('demote', indexText, serializeTodo(doc)))) return { status: 'conflict', message: this.refusal };

    await this.ensureTasksDir();
    await this.atomicWrite(this.taskUri(entry.id), serializeTaskFile(detail, entry.title, entry.id));
    this.debugLog('info', 'demote', `${entry.id} -> new`);
    return { status: 'applied' };
  }

  // Reorder (t-81a0): move one index entry within TODO.md — the loops' pick order. Unlike demote it
  // takes the write lock; it writes TODO.md only (no task file, no worklog line).
  async reorder(taskId: string, phase: string, beforeId: string | null): Promise<ReorderOutcome> {
    return this.writeLock.run(async () => {
      const indexText = await this.readFile(this.todoUri);
      const doc = parseTodo(indexText ?? '');
      let status = moveEntry(doc, taskId, phase, beforeId);
      let message: string | undefined;
      if (status === 'applied' && !(await this.writeIndex('reorder', indexText, serializeTodo(doc)))) {
        status = 'conflict';
        message = this.refusal;
      }
      let detail: string = status;
      if (message) {
        detail = `conflict (index write refused: ${message})`;
      } else if (status === 'conflict') {
        const onDisk = (id: string) => doc.entries.find((e) => e.id === id)?.phase ?? 'missing';
        detail = `conflict (${taskId} is ${onDisk(taskId)}${beforeId === null ? '' : `, ${beforeId} is ${onDisk(beforeId)}`})`;
      }
      this.debugLog('info', 'reorder', `${taskId} before ${beforeId ?? 'end'} in ${phase} -> ${detail}`);
      return { status, message };
    });
  }

  // Accept a Review task: (1) set completed: in the task file; (2) prepend to DONE.md; (3) remove
  // from TODO.md. DONE is written before the index removal so a crash leaves a visible duplicate
  // rather than a lost task. The task file stays in place.
  async acceptToDone(taskId: string, today: string): Promise<SaveOutcome> {
    return this.writeLock.run(async () => {
      const indexText = await this.readFile(this.todoUri);
      const doc = parseTodo(indexText ?? '');
      const idx = doc.entries.findIndex((e) => e.id === taskId);
      if (idx < 0) return { status: 'notfound' };
      const entry = doc.entries[idx];

      const detailText = await this.readFile(this.taskUri(entry.id));
      const detail = detailText === undefined ? emptyDetail() : parseTaskFile(detailText);
      acceptDetail(detail, today);
      await this.ensureTasksDir();
      await this.atomicWrite(this.taskUri(entry.id), serializeTaskFile(detail, entry.title, entry.id));

      const doneEntry = acceptDoneEntry(entry, today);
      const done = parseDone((await this.readFile(this.doneUri)) ?? '');
      await this.atomicWrite(this.doneUri, serializeDone([doneEntry, ...done]));
      await this.clearAttachments(entry.id);

      doc.entries.splice(idx, 1);
      if (!(await this.writeIndex('accept', indexText, serializeTodo(doc), [entry.id]))) return { status: 'conflict', message: this.refusal };
      this.debugLog('info', 'accept', `${entry.id} -> DONE.md`);
      return { status: 'applied' };
    });
  }

  async createDraft(text: string, today: string, routing?: DraftRouting, title = ''): Promise<DraftOutcome> {
    return this.writeLock.run(async () => {
      const parts = draftIndexParts(title, text);
      const indexText = await this.readFile(this.todoUri);
      const doc = parseTodo(indexText ?? '');
      const draft: IndexEntry = {
        id: '',
        title: parts.indexTitle,
        phase: 'new',
        checked: false,
        isDraft: true,
        model: normalizeModel(routing?.model ?? ''),
        effort: normalizeEffort(routing?.effort ?? ''),
        groomer: normalizeGroomer(routing?.groomer ?? ''), // accepts the on-hold sentinel too (t-65a2)
        groomerEffort: normalizeEffort(routing?.groomerEffort ?? ''),
        reviewer: normalizeReviewer(routing?.reviewer ?? ''),
        reviewerEffort: normalizeEffort(routing?.reviewerEffort ?? ''),
        questions: [],
        feedback: [],
        unknownLines: [],
        raw: '',
      };
      doc.entries.push(draft);
      // serializeTodo assigns missing ids in place, so `draft.id` is populated by the time it
      // returns — the id a caller needs to immediately act on this draft (e.g. stage an attachment)
      // without a second read/parse round trip.
      if (!(await this.writeIndex('createDraft', indexText, serializeTodo(doc)))) return { status: 'conflict', message: this.refusal };
      // Eager scaffold (t-6ab4): every draft now gets a real tasks/<id>.md from the start
      // (added = today, everything else empty and so omitted by serializeTaskFile — this is
      // exactly what the writer would already canonicalize an empty detail to, so parse->write
      // stays a fixpoint) instead of leaving consumers to handle a missing file.
      const skeleton = parseTaskFile('');
      skeleton.added = today;
      // Composer copy (t-c4d1): the title above is flattened to one line, so a multi-line composer
      // text also lands verbatim in ## Description (placeholders and cache links stripped — the
      // links stay in the title), where its lists and paragraphs survive.
      skeleton.description = parts.description;
      await this.atomicWrite(this.taskUri(draft.id), serializeTaskFile(skeleton, draft.title, draft.id));
      this.debugLog('info', 'createDraft', `${draft.id} = ${draft.title}`);
      this.debugLog('verbose', 'createDraft-routing', `${draft.id} -> groomer ${draft.groomer ?? '-'}/${draft.groomerEffort ?? '-'}, ` +
        `worker ${draft.model ?? '-'}/${draft.effort ?? '-'}, reviewer ${draft.reviewer ?? '-'}/${draft.reviewerEffort ?? '-'}`);
      this.debugLog('verbose', 'createDraft-description', skeleton.description === undefined
        ? `${draft.id} -> ${title.trim() ? 'titled, ' : ''}no copy (one line or nothing left once links are stripped)`
        : `${draft.id} -> ${title.trim() ? 'titled, ' : ''}copied ${skeleton.description.split('\n').length} line(s) into ## Description`);
      return { status: 'applied', id: draft.id };
    });
  }

  // Scaffold `.loopboard/` (TODO.md + LOOP.md + tasks/). Refuses (created: false, no error) if
  // `.loopboard/` already exists — the caller offers syncTemplates()/previewSync() instead.
  async createInitialFiles(todoText: string, loopText: string): Promise<{ created: boolean; error?: string }> {
    return this.writeLock.run(async () => {
      try {
        await vscode.workspace.fs.stat(this.loopboardUri);
        return { created: false };
      } catch {
        // does not exist — scaffold it
      }
      try {
        await vscode.workspace.fs.createDirectory(this.loopboardUri);
        if (!(await this.writeIndex('scaffold', undefined, todoText, [], true))) return { created: false, error: 'TODO.md write refused' };
        await this.atomicWrite(this.loopUri, loopText);
        await vscode.workspace.fs.createDirectory(this.tasksDir);
        this.debugLog('info', 'scaffold', 'created .loopboard/ (TODO.md, LOOP.md, tasks/)');
        return { created: true };
      } catch (err) {
        return { created: false, error: err instanceof Error ? err.message : String(err) };
      }
    });
  }

  // Preview what `syncTemplates` would change, without writing anything. The classification is
  // the pure `planSync` (src/sync.ts) — this only reads the two files it plans against.
  async previewSync(todoTemplate: string, loopTemplate: string): Promise<SyncPlan> {
    return planSync(await this.readFile(this.todoUri), await this.readFile(this.loopUri), todoTemplate, loopTemplate);
  }

  // Whether `.loopboard/TODO.md` exists — activation auto-sync skips a workspace without one
  // (scaffolding it is the init flow's job, not a sync's).
  async hasTodoFile(): Promise<boolean> {
    return this.fileExists(this.todoUri);
  }

  // Refresh the extension-owned scaffolding of TODO.md and LOOP.md from the shipped templates.
  // A missing/empty file (either) is always fully (re)created from its template. Otherwise never
  // touches task entries (TODO.md) or content outside the markers (LOOP.md), except for a legacy
  // unmarked non-empty LOOP.md, which is backed up to LOOP.md.bkp and fully replaced exactly once.
  // Re-plans under the write lock and returns the plan it actually applied, so a caller's popup
  // names what was written rather than what an earlier preview expected.
  async syncTemplates(todoTemplate: string, loopTemplate: string): Promise<SaveOutcome & { plan?: SyncPlan }> {
    return this.writeLock.run(async () => {
      try {
        const indexText = await this.readFile(this.todoUri);
        const plan = planSync(indexText, await this.readFile(this.loopUri), todoTemplate, loopTemplate);
        if (plan.writes.todo !== undefined && !(await this.writeIndex('syncTemplates', indexText, plan.writes.todo, [], true))) {
          return { status: 'conflict', message: 'TODO.md write refused' };
        }
        if (plan.writes.loopBackup !== undefined) {
          await this.atomicWrite(this.loopUri.with({ path: this.loopUri.path + '.bkp' }), plan.writes.loopBackup);
        }
        if (plan.writes.loop !== undefined) await this.atomicWrite(this.loopUri, plan.writes.loop);
        this.debugLog('info', 'syncTemplates', 'applied');
        return { status: 'applied', plan };
      } catch (err) {
        return { status: 'error', message: err instanceof Error ? err.message : String(err) };
      }
    });
  }

  // Create-only auto-heal: run automatically on activation against an EXISTING `.loopboard/`
  // (a missing directory is the init flow's job, not this). Recreates TODO.md/LOOP.md from their
  // shipped templates only when missing or whitespace-only — a non-empty, user-edited file is left
  // byte-for-byte untouched. Shares `isEmptyOrMissing` with `syncTemplates` so the two paths agree
  // on what counts as "missing or empty".
  async autoHeal(todoTemplate: string, loopTemplate: string): Promise<void> {
    return this.writeLock.run(async () => {
      try {
        await vscode.workspace.fs.stat(this.loopboardUri);
      } catch {
        return; // no .loopboard/ yet — nothing to heal
      }
      const indexText = await this.readFile(this.todoUri);
      if (isEmptyOrMissing(indexText) && (await this.writeIndex('autoHeal', indexText, todoTemplate, [], true))) {
        this.debugLog('info', 'autoHeal', 'recreated TODO.md');
      }
      if (isEmptyOrMissing(await this.readFile(this.loopUri))) {
        await this.atomicWrite(this.loopUri, loopTemplate);
        this.debugLog('info', 'autoHeal', 'recreated LOOP.md');
      }
    });
  }

  // Delete an unaccepted task: remove the index entry AND its task file.
  async deleteTask(taskId: string): Promise<SaveOutcome> {
    return this.writeLock.run(async () => {
      const indexText = await this.readFile(this.todoUri);
      const doc = parseTodo(indexText ?? '');
      const idx = doc.entries.findIndex((e) => e.id === taskId);
      if (idx < 0) return { status: 'notfound' };
      doc.entries.splice(idx, 1);
      if (!(await this.writeIndex('deleteTask', indexText, serializeTodo(doc), [taskId]))) return { status: 'conflict', message: this.refusal };
      try {
        await vscode.workspace.fs.delete(this.taskUri(taskId));
      } catch {
        // no task file yet — nothing to delete
      }
      await this.clearAttachments(taskId);
      this.debugLog('info', 'deleteTask', taskId);
      return { status: 'applied' };
    });
  }

  // Delete an accepted task's archive row from DONE.md ONLY. Unlike deleteTask this KEEPS the task
  // file tasks/<id>.md — a Done deletion erases just the accepted-history line, not the detail.
  async deleteDone(taskId: string): Promise<SaveOutcome> {
    return this.writeLock.run(async () => {
      const done = parseDone((await this.readFile(this.doneUri)) ?? '');
      const idx = done.findIndex((e) => e.id === taskId);
      if (idx < 0) return { status: 'notfound' };
      done.splice(idx, 1);
      await this.atomicWrite(this.doneUri, serializeDone(done));
      this.debugLog('info', 'deleteDone', taskId);
      return { status: 'applied' };
    });
  }
}

export { EDITABLE_PHASES };
