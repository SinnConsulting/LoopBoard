import * as vscode from 'vscode';
import { Board, DoneEntry, IndexEntry, ResolvedModel, Task, TaskDetail } from './model';
import { buildModelsFile, describeModels } from './loop';
import { parseTodo, parseDone, EDITABLE_PHASES } from './parser';
import { serializeTodo, serializeDone } from './writer';
import { parseTaskFile, serializeTaskFile, draftIndexParts } from './taskfile';
import { FieldPatch, applyPatch, applyDetailPatch, patchTarget, normalizeModel, normalizeGroomer, normalizeReviewer, normalizeEffort } from './merge';
import { promoteIndex, promoteIndexIfReady, promoteDetail, demoteIndex, demoteDetail, acceptDetail, acceptDoneEntry, moveEntry, MoveOutcome } from './gates';
import { isEmptyOrMissing, planSync, SyncPlan } from './sync';
import { Mutex } from './serialize';
import { NO_ROLE_LOOPS, RoleLoopsParse, parseRoleLoops, oneLine } from './roleloops';
import { RoleLoopEdit, RoleLoopEditResult, editRoleLoops } from './roleloopsform';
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
export interface DraftRouting {
  groomer?: string;
  groomerEffort?: string;
  model?: string;
  effort?: string;
  reviewer?: string;
  reviewerEffort?: string;
}
export type RoleLoopWriteOutcome = RoleLoopEditResult | { status: 'failed' | 'nodir'; reason: string };
export type ReorderOutcome = { status: MoveOutcome; message?: string };

export type DebugLevel = 'off' | 'info' | 'verbose';

const DECODER = new TextDecoder();
const ENCODER = new TextEncoder();

const DEBUG_MAX_BYTES = 10 * 1024 * 1024;
const DEBUG_FLUSH_MS = 300;

function trimDebugTail(bytes: Uint8Array): Uint8Array {
  if (bytes.byteLength <= DEBUG_MAX_BYTES) return bytes;
  let cut = bytes.byteLength - DEBUG_MAX_BYTES;
  while (cut < bytes.byteLength && bytes[cut] !== 0x0a) cut++;
  cut = Math.min(cut + 1, bytes.byteLength);
  return bytes.subarray(cut);
}

const DEFAULT_MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;

const ORPHAN_TEMP_MS = 60 * 1000;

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
  private roleLoopsUri: vscode.Uri;
  private modelsUri: vscode.Uri;
  private tagsUri: vscode.Uri;
  private tasksDir: vscode.Uri;
  private cacheDir: vscode.Uri;
  private backupDir: vscode.Uri;
  private debugLogUri: vscode.Uri;
  private watchers: vscode.FileSystemWatcher[] = [];
  private debounceTimer: ReturnType<typeof setTimeout> | undefined;
  private debugBuffer: string[] = [];
  private debugFlushTimer: ReturnType<typeof setTimeout> | undefined;
  private debugTail: Promise<void> = Promise.resolve();
  private listeners: (() => void)[] = [];
  private _loopText = '';
  private _roleLoops: RoleLoopsParse = NO_ROLE_LOOPS;
  private _roleLoopsText: string | undefined;
  private _modelsText: string | undefined;
  private writeLock = new Mutex();
  private tmpSeq = 0;
  todoMissing = false;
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

  constructor(
    private folder: vscode.WorkspaceFolder,
    private getDebugLevel: () => DebugLevel = () => 'off',
    private getBackupDays: () => unknown = () => DEFAULT_BACKUP_DAYS
  ) {
    this.loopboardUri = vscode.Uri.joinPath(folder.uri, '.loopboard');
    this.todoUri = vscode.Uri.joinPath(this.loopboardUri, 'TODO.md');
    this.doneUri = vscode.Uri.joinPath(this.loopboardUri, 'DONE.md');
    this.loopUri = vscode.Uri.joinPath(this.loopboardUri, 'LOOP.md');
    this.roleLoopsUri = vscode.Uri.joinPath(this.loopboardUri, 'LOOP.json');
    this.modelsUri = vscode.Uri.joinPath(this.loopboardUri, 'MODELS.md');
    this.tagsUri = vscode.Uri.joinPath(this.loopboardUri, 'tags.md');
    this.tasksDir = vscode.Uri.joinPath(this.loopboardUri, 'tasks');
    this.cacheDir = vscode.Uri.joinPath(this.loopboardUri, 'cache');
    this.backupDir = vscode.Uri.joinPath(this.loopboardUri, 'backup');
    this.debugLogUri = vscode.Uri.joinPath(this.loopboardUri, 'debug.log');
  }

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

  async flushDebug(): Promise<void> {
    if (this.debugFlushTimer) {
      clearTimeout(this.debugFlushTimer);
      this.debugFlushTimer = undefined;
    }
    this.debugTail = this.debugTail.then(() => this.doFlushDebug());
    return this.debugTail;
  }

  private async doFlushDebug(): Promise<void> {
    if (this.debugBuffer.length === 0) return;
    const pending = this.debugBuffer;
    this.debugBuffer = [];
    try {
      const existing = (await this.readFile(this.debugLogUri)) ?? '';
      const text = existing + pending.join('\n') + '\n';
      await vscode.workspace.fs.writeFile(this.debugLogUri, trimDebugTail(ENCODER.encode(text)));
    } catch {
    }
  }

  get workspaceName(): string {
    return this.folder.name;
  }

  resolveWorkspacePath(relative: string): vscode.Uri {
    return vscode.Uri.joinPath(this.folder.uri, relative);
  }

  get loopText(): string {
    return this._loopText;
  }

  get roleLoops(): RoleLoopsParse {
    return this._roleLoops;
  }

  get roleLoopsText(): string | undefined {
    return this._roleLoopsText;
  }

  get modelsText(): string | undefined {
    return this._modelsText;
  }

  get roleLoopsFile(): vscode.Uri {
    return this.roleLoopsUri;
  }

  async hasLoopboardDir(): Promise<boolean> {
    return this.fileExists(this.loopboardUri);
  }

  async writeRoleLoop(edit: RoleLoopEdit): Promise<RoleLoopWriteOutcome> {
    return this.writeLock.run(async (): Promise<RoleLoopWriteOutcome> => {
      if (!(await this.fileExists(this.loopboardUri))) {
        const reason = 'this workspace has no .loopboard/ directory; initialize the workspace first';
        this.debugLog('info', 'settings-reject', `LOOP.json ${edit.kind}: ${reason}`);
        return { status: 'nodir', reason };
      }
      const result = editRoleLoops(await this.readFile(this.roleLoopsUri), edit);
      if (result.status === 'noop') {
        this.debugLog('verbose', 'loops-write', `${result.detail}, nothing written`);
        return result;
      }
      if (result.status !== 'applied') {
        this.debugLog('info', result.status === 'conflict' ? 'conflict' : 'settings-reject', `LOOP.json ${edit.kind}: ${oneLine(result.reason)}`);
        return result;
      }
      try {
        await this.atomicWrite(this.roleLoopsUri, result.text);
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        this.debugLog('info', 'loops-write-failed', `${result.detail}: ${oneLine(reason)}`);
        return { status: 'failed', reason };
      }
      this.debugLog('info', 'loops-write', result.detail);
      return result;
    });
  }

  async writeModels(models: readonly ResolvedModel[]): Promise<string | undefined> {
    return this.writeLock.run(async (): Promise<string | undefined> => {
      if (!(await this.fileExists(this.loopboardUri))) return 'this workspace has no .loopboard/ directory; initialize the workspace first';
      const text = buildModelsFile(models);
      try {
        await this.atomicWrite(this.modelsUri, text);
      } catch (err) {
        return oneLine(err instanceof Error ? err.message : String(err)) || 'unknown error';
      }
      this._modelsText = text;
      this.debugLog('verbose', 'models-file', `written: ${describeModels(models)}`);
      return undefined;
    });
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
    const roleWatcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(this.folder, '.loopboard/LOOP.json'));
    roleWatcher.onDidChange(fire);
    roleWatcher.onDidCreate(fire);
    roleWatcher.onDidDelete(fire);
    this.watchers.push(roleWatcher);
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

  private async readRoleLoops(): Promise<RoleLoopsParse> {
    const text = await this.readFile(this.roleLoopsUri);
    this._roleLoopsText = text;
    if (text === undefined) {
      this.debugLog('verbose', 'loops-read', 'no LOOP.json');
      return NO_ROLE_LOOPS;
    }
    const parse = parseRoleLoops(text);
    this.debugLog('verbose', 'loops-read', parse.ok
      ? `${parse.entries.length} entr${parse.entries.length === 1 ? 'y' : 'ies'}, ${parse.entries.filter((e) => e.problems.length).length} flagged`
      : `file-level error: ${oneLine(parse.error)}`);
    return parse;
  }

  private taskUri(id: string): vscode.Uri {
    return vscode.Uri.joinPath(this.tasksDir, `${id}.md`);
  }

  private taskCacheDir(id: string): vscode.Uri {
    return vscode.Uri.joinPath(this.cacheDir, id);
  }

  private compose(entry: IndexEntry, detail: TaskDetail, hasDetailFile: boolean): Task {
    return {
      ...detail,
      ...entry,
      completed: detail.completed,
      unknownLines: [...entry.unknownLines, ...detail.unknownLines],
      raw: entry.raw,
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
    this._roleLoops = await this.readRoleLoops();
    this._modelsText = await this.readFile(this.modelsUri);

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

  takeIndexWarnings(): string[] {
    const out = this.indexWarnings;
    this.indexWarnings = [];
    return out;
  }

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

  private async writtenByAnotherWindow(text: string): Promise<boolean> {
    const boards = (await this.backupNames()).filter(isBoardCopyName).sort().slice(-5);
    for (const name of boards) {
      if ((await this.readFile(vscode.Uri.joinPath(this.backupDir, name))) === text) return true;
    }
    return false;
  }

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
      await this.copyIndex(text, true);
      return true;
    });
  }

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
        }
      }
    }
    for (const name of names.filter(isCopyTempName)) {
      const uri = vscode.Uri.joinPath(this.backupDir, name);
      try {
        if (Date.now() - (await vscode.workspace.fs.stat(uri)).mtime < ORPHAN_TEMP_MS) continue;
        await vscode.workspace.fs.delete(uri);
        this.debugLog('verbose', 'backup-rotate', `${name} deleted (orphaned temp file)`);
      } catch {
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

  private async deleteCopies(names: string[], reason: string): Promise<void> {
    let deleted = 0;
    for (const name of names) {
      try {
        await vscode.workspace.fs.delete(vscode.Uri.joinPath(this.backupDir, name));
        deleted++;
      } catch {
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
      return;
    }
    for (const [name, type] of entries) {
      if (type !== vscode.FileType.Directory) continue;
      if (!/^t-[a-z0-9]{4}$/.test(name)) continue;
      if (liveIds.has(name)) continue;
      await this.clearAttachments(name);
    }
  }

  private async atomicWrite(uri: vscode.Uri, text: string): Promise<void> {
    const suffix = `${Date.now()}-${this.tmpSeq++}-${Math.random().toString(36).slice(2, 8)}`;
    const tmp = uri.with({ path: `${uri.path}.tmp-${suffix}` });
    await vscode.workspace.fs.writeFile(tmp, ENCODER.encode(text));
    await vscode.workspace.fs.rename(tmp, uri, { overwrite: true });
  }

  private async ensureTasksDir(): Promise<void> {
    await vscode.workspace.fs.createDirectory(this.tasksDir);
  }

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

    entry.title = `${entry.title} [${safeName}](${relPath})`;
    if (!(await this.writeIndex('attach', indexText, serializeTodo(doc)))) return { status: 'conflict', message: this.refusal };
    return { status: 'applied', path: relPath, title: entry.title };
  }

  async resolvePendingLinks(taskId: string, files: { token: string; name: string; path: string }[], removedTokens: string[] = []): Promise<SaveOutcome> {
    if (!files.length && !removedTokens.length) return { status: 'applied' };
    return this.writeLock.run(async (): Promise<SaveOutcome> => {
      const indexText = await this.readFile(this.todoUri);
      const doc = parseTodo(indexText ?? '');
      const entry = doc.entries.find((e) => e.id === taskId);
      if (!entry) return { status: 'notfound' };
      let title = entry.title;
      for (const f of files) {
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
      }
      const escaped = relPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const linkRe = new RegExp(`[ \\t]*\\[[^\\]]*\\]\\(${escaped}\\)`, 'g');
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
      const strippedFeedback = entry.feedback.map((f) => stripAttachmentLink(f, relPath)).filter((f) => f.length > 0);
      const feedbackChanged = strippedFeedback.join('\n') !== entry.feedback.join('\n');
      if (feedbackChanged) {
        entry.feedback = strippedFeedback;
        this.debugLog('verbose', 'detach-feedback', `${taskId} -> stripped ${relPath} from feedback`);
      }
      if (titleChanged || feedbackChanged) {
        if (!(await this.writeIndex('detach', indexText, serializeTodo(doc)))) return { status: 'conflict' as const, message: this.refusal };
      }
      this.debugLog('verbose', 'detach', `${taskId} -> ${relPath}`);
      return { status: 'applied' as const, description: detail.description, title: entry.title, feedback: entry.feedback };
    });
  }

  private async clearAttachments(taskId: string): Promise<void> {
    try {
      await vscode.workspace.fs.delete(this.taskCacheDir(taskId), { recursive: true });
    } catch {
    }
  }

  private async deleteUnreferencedAttachments(entry: IndexEntry, removed: string): Promise<void> {
    const detailText = (await this.readFile(this.taskUri(entry.id))) ?? '';
    const remaining = [entry.title, ...entry.questions.flatMap((q) => [q.text, q.answer, ...q.suggestions]), ...entry.feedback, detailText];
    for (const relPath of unreferencedAttachments(removed, remaining, entry.id)) {
      const name = relPath.slice(`.loopboard/cache/${entry.id}/`.length);
      try {
        await vscode.workspace.fs.delete(vscode.Uri.joinPath(this.taskCacheDir(entry.id), name));
        this.debugLog('verbose', 'feedback-delete-file', `${entry.id} -> ${relPath}`);
      } catch {
      }
    }
  }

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
          this.debugLog('verbose', `${fb}-noop`, `${patch.taskId} #${patch.itemIndex ?? '-'} -> nothing to do (item already gone, or empty)`);
          return { status: 'applied' };
        }
        if (result.status !== 'applied') {
          if (result.status === 'conflict') this.debugLog('info', 'conflict', `${patch.taskId} ${fb ?? patch.field} -> ${patch.value}`);
          if (result.status === 'unsupported') this.debugLog('info', 'unsupported', `${patch.taskId} ${patch.field} -> ${patch.value}`);
          return { status: result.status };
        }
        if (!(await this.writeIndex(fb ?? patch.field, indexText, serializeTodo(doc)))) return { status: 'conflict', message: this.refusal };
        this.debugLog('verbose', fb ?? 'patch', `${patch.taskId} ${fb ? `#${patch.itemIndex ?? 'end'}` : patch.field} -> applied = ${patch.value}`);
        if (result.canonicalized) {
          this.debugLog('verbose', 'canonicalize', `${patch.taskId} ${fb ?? patch.field} -> ${JSON.stringify(result.canonicalized.raw)} → ${JSON.stringify(result.canonicalized.stored)}`);
        }
        if (fb === 'feedback-delete' && result.removed !== undefined && result.entry) {
          await this.deleteUnreferencedAttachments(result.entry, result.removed);
        }
        return { status: 'applied' };
      }
      const indexText = await this.readFile(this.todoUri);
      const doc = parseTodo(indexText ?? '');
      const entry = doc.entries.find((e) => e.id === patch.taskId);
      if (!entry) return { status: 'notfound' };
      const detailText = await this.readFile(this.taskUri(entry.id));
      const detail = detailText === undefined ? emptyDetail() : parseTaskFile(detailText);
      const result = applyDetailPatch(detail, patch);
      if (result.status !== 'applied') {
        if (result.status === 'conflict') this.debugLog('info', 'conflict', `${patch.taskId} ${patch.field} -> ${patch.value}`);
        if (result.status === 'unsupported') this.debugLog('info', 'unsupported', `${patch.taskId} ${patch.field} -> ${patch.value}`);
        return { status: result.status };
      }
      await this.ensureTasksDir();
      await this.atomicWrite(this.taskUri(entry.id), serializeTaskFile(detail, entry.title, entry.id));
      this.debugLog('verbose', 'patch', `${patch.taskId} ${patch.field} -> applied = ${patch.value}`);
      return { status: 'applied' };
    });
  }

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
        groomer: normalizeGroomer(routing?.groomer ?? ''),
        groomerEffort: normalizeEffort(routing?.groomerEffort ?? ''),
        reviewer: normalizeReviewer(routing?.reviewer ?? ''),
        reviewerEffort: normalizeEffort(routing?.reviewerEffort ?? ''),
        questions: [],
        feedback: [],
        unknownLines: [],
        raw: '',
      };
      doc.entries.push(draft);
      if (!(await this.writeIndex('createDraft', indexText, serializeTodo(doc)))) return { status: 'conflict', message: this.refusal };
      const skeleton = parseTaskFile('');
      skeleton.added = today;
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

  async createInitialFiles(todoText: string, loopText: string): Promise<{ created: boolean; error?: string }> {
    return this.writeLock.run(async () => {
      try {
        await vscode.workspace.fs.stat(this.loopboardUri);
        return { created: false };
      } catch {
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

  async previewSync(todoTemplate: string, loopTemplate: string): Promise<SyncPlan> {
    return planSync(await this.readFile(this.todoUri), await this.readFile(this.loopUri), todoTemplate, loopTemplate);
  }

  async hasTodoFile(): Promise<boolean> {
    return this.fileExists(this.todoUri);
  }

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

  async autoHeal(todoTemplate: string, loopTemplate: string): Promise<void> {
    return this.writeLock.run(async () => {
      try {
        await vscode.workspace.fs.stat(this.loopboardUri);
      } catch {
        return;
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
      }
      await this.clearAttachments(taskId);
      this.debugLog('info', 'deleteTask', taskId);
      return { status: 'applied' };
    });
  }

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
