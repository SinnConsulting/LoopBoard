import * as vscode from 'vscode';
import { Store, DraftRouting, DraftOutcome } from './store';
import { TerminalManager } from './terminals';
import { BoardPanel } from './panel';
import { SettingsPanel } from './settingspanel';
import { SidebarProvider } from './sidebar';
import { toWebviewBoard, WebBoard } from './view';
import {
  Board, LoopId, LOOP_IDS, isLoopId as isBuiltinLoop, resolveModels, readModelsConfig, SetLookup, resolveOrchestrator,
  resolveTaskDefaults, draftRoutingFor,
} from './model';
import {
  ManifestSection, ValueMap, buildSettingsForm, findControl, formKeys, toConfigPatch, resetPatch,
  ConfigPatch, MODEL_GRID_KEYS, SETTINGS_PREFIX,
} from './settingsform';
import { buildModelGrid, gridPatch } from './settingsgrid';
import { RoleLoopEdit, SETTINGS_FOOTER_TEXT, SETTINGS_SCOPE_TEXT, buildRoleLoopsSection, logId, toRoleLoopEdit } from './roleloopsform';
import { MigrationPlan, SettingValues, actionWrites, buildMigrationPlan, decideAutoMigrate, scanKeys } from './settingsmigrate';
import { BoardAction, FieldPatch, actionRefusalToast, canonicalLine, refusalToast } from './merge';
import { tagColorToast } from './tags';
import { BuildStamp, WEBVIEW_ASSETS, describeStamp, stampsDiffer } from './buildstamp';
import {
  RestartSchedule, LoopAction, armSchedule, delayUntilFire, mayFire, deferSchedule, afterFire,
  parseMinutes, isLoopAction, supportsForce, appliesTo, MAX_DELAY_MS, busyLoops,
} from './schedule';
import {
  IdleState, IdleFireContext, RoleIdleOutcome, IdleGround, IDLE_WARN_MS, resetIdle, observeIdle, observeRoleIdle, pauseIdle, idleWarnAt, markWarned, keepRunning,
  describeIdle, describeIdleStop, sanitizeIdleMinutes, decideIdleWarn, decideIdleStop,
} from './idle';
import { computeNudges, formatContextNotice, formatNudge, mergeNudgeItems, NudgeItem } from './nudge';
import { ModelsCheck, checkModels, describeModelsEdge, legacyLoopTerminals, modelsHint, parseModelsFile } from './loop';
import {
  RoleLoopEntry, configuredRoleIds, contextActionFor, contextStep, contextWaitNote, describeContextFire, describeLoopContext, diffRoleLoops, isStartable,
  resolveRoleLoop, roleEntry, roleLoopEntries, oneLine, UnitHold, unitHold, heldRoleLoops, midUnitRoleLoops, turnOver, describeUnit, roleBusyReason, describeRoleIdleBasis,
  describeRoleIdleStop, describeRoleIdleHold, RoleUnit, idleGround, idleHold, roleIdleView, statusText, describeLoopSchedule, ClickAction, clickStep, describeWaitingClick, WAITING_FOR_YOU, ContextLimit, effectiveContextLimit,
  describeContextLimit, limitOver, limitRearmed, limitZone, sanitizeColdCacheMinutes, coldCacheStep, COLD_CACHE_FLOOR,
} from './roleloops';
import { ContextReader, ContextReading } from './contextreader';
import {
  AgentEdges, AgentRow, describeAgent, foldAgentEdges, describeAgentEdge, describeAgentSide, describeModelMismatch, modelMismatch, rowsForEdges,
} from './subagents';
import { UnitJobs, describeEndedJobs, describeJobs } from './unitjobs';
import { autoSyncPopup, decideAutoSync, describeSyncChanges } from './sync';
import { ContextAction, describeThreshold, isStaleSession, sanitizeContextAction, sanitizeContextPercent, windowSizeFor } from './context';
import { AutoPromoteArm, createArm, evaluateArm } from './autopromote';
import { currentReleaseUrl, decideWhatsNew, describeWhatsNew, describeWhatsNewOnDemand, RELEASES_URL, WhatsNewSource } from './whatsnew';
import { WhatsNewPanel } from './whatsnewpanel';
import { sanitizePanelPosition, sanitizePanelSizes, STORY_PANEL_KEY, STORY_PANEL_SIZES_KEY } from './storypanel';
import { describeRevealRequest, describeRevealTiming, RevealRequest, RevealTiming, revealTiming } from './reveal';
import {
  decideLove, describeLove, describeLoveChoice, describeLoveLink, describeLoveOpen, loveCardOf, loveCount,
  loveView, parseLoveState, planLoveChoice, serializeLoveState,
} from './love';

const CONTEXT_POLL_MS = 30000;

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

export const HELP_URL = 'https://github.com/SinnConsulting/LoopBoard#get-started';

export const EXTENSION_ID = 'SinnConsulting.loopboard-todo';
export const NATIVE_SETTINGS_FILTER = `@ext:${EXTENSION_ID}`;

const GETTING_STARTED_DISMISSED_KEY = 'loopboard.gettingStarted.dismissed';
const WHATS_NEW_LAST_SEEN_KEY = 'loopboard.whatsNew.lastSeenVersion';
const LOVE_COUNT_KEY = 'loopboard.love.accepted';
const LOVE_STATE_KEY = 'loopboard.love.state';
const DEAD_MIGRATE_ACK_KEY = 'loopboard.settingsMigrate.acknowledged';

function base64ToBytes(dataBase64: string): Uint8Array {
  const binary = atob(dataBase64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function explicitLookup(c: vscode.WorkspaceConfiguration): SetLookup {
  return (key: string) => c.inspect<unknown>(key)?.globalValue;
}

export class Controller {
  private lastBoard: Board | undefined;
  private pendingReveal: RevealRequest | undefined;
  private restartSchedules = new Map<LoopId, RestartSchedule>();
  private restartTimers = new Map<LoopId, ReturnType<typeof setTimeout>>();
  private pendingNudges: NudgeItem[] = [];
  private contextUsage = new Map<LoopId, ContextReading>();
  private contextTripped = new Map<LoopId, string>();
  private contextPending = new Map<LoopId, { noticeDue?: number }>();
  private contextSkipped = new Map<LoopId, string>();
  private contextEnded = new Map<LoopId, string>();
  private agentBusy = new Set<LoopId>();
  private agentRows = new Map<LoopId, AgentRow[]>();
  private agentsUnreadable = new Set<LoopId>();
  private agentBaseline = new Map<LoopId, AgentRow[]>();
  private agentMismatches = new Map<string, string>();
  private mismatchLogged = new Set<string>();
  private modelsCheck: ModelsCheck = { state: 'no-terminal' };
  private idleStates = new Map<LoopId, IdleState>();
  private idleTimers = new Map<LoopId, ReturnType<typeof setTimeout>>();
  private idleWarnings = new Map<LoopId, { stamp: number; close: () => void; countdown: ReturnType<typeof setInterval> | undefined }>();
  private idleLabels = new Map<LoopId, string>();
  private roleStatus = new Map<LoopId, string | undefined>();
  private roleHolds = new Map<LoopId, UnitHold>();
  private roleJobs = new Map<LoopId, UnitJobs | undefined>();
  private roleUnits = new Map<LoopId, RoleUnit>();
  private waitingClicks = new Map<LoopId, ClickAction>();
  private coldSince = new Map<LoopId, number>();
  private firstUsed = new Map<LoopId, { sessionId: string; used: number }>();
  private coldSkipped = new Map<LoopId, string>();
  private contextTimer: ReturnType<typeof setInterval> | undefined;
  private contextPolling = false;
  private contextRead: Promise<void> = Promise.resolve();
  private activationStamp: Promise<BuildStamp> | undefined;
  private buildMismatchWarned = false;
  private autoPromoteArms = new Map<string, AutoPromoteArm>();
  private autoPromoteTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private autoPromoteFiring = new Set<string>();
  private whatsNew: { previous?: string; current?: string; url: string } | undefined;
  private loveOnDemand = false;
  private roleLoopsOk: boolean | undefined;
  private lastRoleEntries: RoleLoopEntry[] = [];

  constructor(
    private extensionUri: vscode.Uri,
    private store: Store,
    private terminals: TerminalManager,
    private sidebar: SidebarProvider,
    private globalState: vscode.Memento,
    private contextReader?: ContextReader
  ) {
    store.onChange(() => this.refresh('store-change'));
    terminals.onDidChangeStatus(() => this.refresh('terminal-status'));
    sidebar.onMessage((msg) => this.handleMessage(msg));
    if (contextReader) {
      this.contextTimer = setInterval(() => void this.pollContext(), CONTEXT_POLL_MS);
      void this.pollContext();
    }
  }

  private async takeBuildStamp(): Promise<BuildStamp> {
    const stamp: BuildStamp = {};
    for (const name of WEBVIEW_ASSETS) {
      try {
        const st = await vscode.workspace.fs.stat(vscode.Uri.joinPath(this.extensionUri, 'media', name));
        stamp[name] = { size: st.size, mtime: st.mtime };
      } catch {
        stamp[name] = null;
      }
    }
    return stamp;
  }

  stampBuild(): void {
    this.activationStamp = this.takeBuildStamp().then((s) => {
      this.store.debugLog('verbose', 'build-stamp', `activation — ${describeStamp(s)}`);
      return s;
    });
  }

  private async checkBuildStamp(): Promise<void> {
    if (!this.activationStamp) return;
    const [then, now] = await Promise.all([this.activationStamp, this.takeBuildStamp()]);
    if (!stampsDiffer(then, now)) {
      this.store.debugLog('verbose', 'build-stamp', 'ready — webview assets match activation');
      return;
    }
    const detail = `activation: ${describeStamp(then)} | now: ${describeStamp(now)}`;
    if (this.buildMismatchWarned) {
      this.store.debugLog('info', 'build-mismatch', `${detail} — already warned this session, no popup`);
      return;
    }
    this.buildMismatchWarned = true;
    this.store.debugLog('info', 'build-mismatch', detail);
    const message = 'LoopBoard was updated while this window was open — the board and the extension are out of step, so edits may be refused. Reload the window to finish the update.';
    const reload = 'Reload Window';
    this.store.debugLog('info', 'popup', `warning — ${message}`);
    const choice = await vscode.window.showWarningMessage(message, reload);
    this.store.debugLog('info', 'popup-choice', `build-mismatch -> ${choice === reload ? 'reload' : 'dismissed'}`);
    if (choice === reload) await vscode.commands.executeCommand('workbench.action.reloadWindow');
  }

  dispose(): void {
    if (this.contextTimer !== undefined) clearInterval(this.contextTimer);
    for (const loop of [...this.restartTimers.keys()]) this.clearRestartTimer(loop);
    for (const loop of [...this.idleTimers.keys()]) this.clearIdleTimer(loop);
    for (const loop of [...this.idleWarnings.keys()]) this.settleIdleWarning(loop, 'superseded');
    for (const id of [...this.autoPromoteTimers.keys()]) this.clearAutoPromoteTimer(id);
  }

  private config() {
    const c = vscode.workspace.getConfiguration('loopBoard');
    this.store.debugLog('verbose', 'config-read', 'loopBoard');
    return {
      permissionMode: c.get<string>('permissionMode', 'auto'),
      interval: c.get<number | string>('loopInterval', 5),
      defaults: resolveTaskDefaults(explicitLookup(c)),
      orchestrator: resolveOrchestrator(explicitLookup(c)),
      maxAttachmentSizeMB: c.get<number>('maxAttachmentSizeMB', 10),
      autoSyncTemplates: c.get<boolean>('autoSyncTemplates', true),
      autoMigrateSettings: c.get<boolean>('autoMigrateSettings', true),
      sidebarMarquee: c.get<boolean>('sidebarMarquee', false),
      storyPanel: sanitizePanelPosition(c.get<string>('storyPanel', 'right')),
      nudgeLoops: c.get<boolean>('nudgeLoops', true),
      contextPercent: sanitizeContextPercent(c.get<number>('contextLimit.percent', 35)),
      contextAction: sanitizeContextAction(c.get<string>('contextLimit.action', 'recycle')),
      idleStopEnabled: c.get<boolean>('idleStop.enabled', false) === true,
      idleStopMinutes: sanitizeIdleMinutes(c.get<number>('idleStop.minutes', 60)),
      coldCacheMinutes: sanitizeColdCacheMinutes(c.get<number>('coldCacheRestart.minutes', 60)),
      models: resolveModels(readModelsConfig(<T>(k: string, d: T) => c.get<T>(k, d), explicitLookup(c))),
    };
  }

  private async buildWebBoard(board: Board): Promise<WebBoard> {
    const cfg = this.config();
    const enabledIds = cfg.models.filter((m) => m.enabled).map((m) => m.id);
    const loops = this.terminals.status();
    const titleOf = (id: string) => board.tasks.find((t) => t.id === id)?.title;
    const now = Date.now();
    for (const l of loops) {
      const s = this.restartSchedules.get(l.id);
      l.restart = s
        ? { action: s.action, minutes: s.minutes, repeat: s.repeat, force: s.force, pending: s.pending, label: describeLoopSchedule(s, now, this.holdOf(l.id)) }
        : null;
      const u = l.running ? this.contextUsage.get(l.id) : undefined;
      const pending = this.contextPending.has(l.id);
      const hold = this.holdOf(l.id);
      const limit = this.contextLimitOf(l.id, cfg);
      const zone = limitZone(limit, u ? u.window : this.windowOf(l.id, cfg), contextActionFor(l.id, cfg.contextAction));
      const threshold = zone.threshold;
      const thresholdLabel = limit && 'tokens' in limit ? zone.label : describeThreshold(threshold, contextActionFor(l.id, cfg.contextAction));
      l.context = u
        ? { used: u.used, window: u.window, percent: u.percent, pending, label: describeLoopContext(l.id, u.used, u.window, pending, hold), threshold, thresholdLabel }
        : pending && l.running
          ? { used: 0, window: 0, percent: 0, pending, label: contextWaitNote(l.id, hold), threshold, thresholdLabel }
          : null;
      const waiting = l.running ? this.waitingClicks.get(l.id) : undefined;
      l.waitingClick = waiting ? { action: waiting, label: describeWaitingClick(waiting) } : null;
      l.mark = l.role && l.running && !l.problem && this.roleStatus.get(l.id) === 'waiting' ? { label: WAITING_FOR_YOU } : null;
      l.agents = (l.running ? this.agentRows.get(l.id) ?? [] : []).map((r) => ({ ...describeAgent(r, now, titleOf), mismatch: this.agentMismatches.get(r.id) }));
      if (isBuiltinLoop(l.id)) l.modelsHint = this.observeModels(cfg).hint;
      const idle = cfg.idleStopEnabled && l.running ? this.idleStates.get(l.id) : undefined;
      const idleLabel = idle ? describeIdle(idle, cfg.idleStopMinutes, now) : '';
      l.idle = idleLabel ? { label: idleLabel, stopping: idle?.warnedAt !== undefined } : null;
      if (idleLabel) this.idleLabels.set(l.id, idleLabel);
      else this.idleLabels.delete(l.id);
    }
    const web = toWebviewBoard(board, this.store.workspaceName, cfg.defaults, loops, enabledIds, new Set(this.autoPromoteArms.keys()), cfg.models);
    web.todoMissing = this.store.todoMissing;
    web.helpUrl = HELP_URL;
    web.love = loveView(
      loveCount(this.globalState.get<unknown>(LOVE_COUNT_KEY)),
      parseLoveState(this.globalState.get<unknown>(LOVE_STATE_KEY)),
      this.loveOnDemand
    );
    web.maxAttachmentSizeMB = cfg.maxAttachmentSizeMB;
    web.sidebarMarquee = cfg.sidebarMarquee;
    web.storyPanel = { position: cfg.storyPanel, sizes: sanitizePanelSizes(this.globalState.get<unknown>(STORY_PANEL_SIZES_KEY)) };
    return web;
  }

  async refresh(trigger = 'message'): Promise<void> {
    this.store.debugLog('verbose', 'refresh', trigger);
    const board = await this.store.load();
    for (const message of this.store.takeIndexWarnings()) {
      this.store.debugLog('info', 'popup', `warning - ${message}`);
      void vscode.window.showWarningMessage(message);
    }
    this.observeRoleLoops();
    this.maybeNudge(this.lastBoard, board);
    this.lastBoard = board;
    this.flushPendingRestarts(board);
    this.flushPendingContext(board);
    this.flushWaitingClicks(board);
    this.observeIdleClocks(board);
    this.evaluateAutoPromotes(board);
    void this.pollContext();
    const web = await this.buildWebBoard(board);
    BoardPanel.current?.post({ type: 'board', board: web });
    this.sidebar.post({ type: 'board', board: web });
    this.sidebar.setBadge(web.badge);
    if (SettingsPanel.current) void this.postRoleLoops();
  }

  openBoard(): RevealTiming {
    const { panel, created, wasVisible } = BoardPanel.show(this.extensionUri);
    panel.onMessage((msg) => this.handleMessage(msg));
    return revealTiming(created, wasVisible);
  }

  private flushReveal(): void {
    if (this.pendingReveal && this.lastBoard) {
      BoardPanel.current?.post({ type: 'reveal', ...this.pendingReveal });
      this.pendingReveal = undefined;
    }
  }

  private maybeNudge(prev: Board | undefined, next: Board): void {
    const cfg = this.config();
    if (!cfg.nudgeLoops) return;
    const loop: LoopId = 'orchestrator';
    const skipped: NudgeItem[] = [];
    const items = computeNudges(prev?.tasks, next.tasks, skipped);
    for (const item of skipped) {
      this.store.debugLog('verbose', 'nudge-skip', `${item.taskId}:${item.reason}: task-file-only or routing-only change on a New/DRAFT task, no grooming work`);
    }
    if (items.length) {
      this.pendingNudges = mergeNudgeItems(this.pendingNudges, items);
      this.store.debugLog('verbose', 'nudge-route', `${loop} <- ${items.map((i) => `${i.taskId}:${i.reason}`).join(',')}`);
    }
    if (!this.pendingNudges.length) return;
    if (this.terminals.nudge(loop, formatNudge(this.pendingNudges))) this.pendingNudges = [];
    else this.store.debugLog('verbose', 'nudge-hold', `${loop}: no terminal, ${this.pendingNudges.length} task(s) held for next spawn`);
  }


  private async pollContext(): Promise<void> {
    if (!this.contextReader || this.contextPolling) return;
    await this.readExclusively(() => this.pollContextOnce());
  }

  private async readExclusively(read: () => Promise<void>): Promise<void> {
    this.contextPolling = true;
    const reading = read().finally(() => {
      this.contextPolling = false;
    });
    this.contextRead = reading.catch(() => undefined);
    await reading;
  }

  private async pollContextOnce(): Promise<void> {
    if (!this.contextReader) return;
    const cfg = this.config();
    let changed = false;
    let busyChanged = false;
    const entries = roleLoopEntries(this.store.roleLoops);
    for (const loop of this.loopIds()) {
      if (!this.terminals.status().some((l) => l.id === loop && l.running)) {
        changed = this.contextUsage.has(loop) || changed;
        this.rememberEndedSession(loop);
        this.contextTripped.delete(loop);
        this.contextPending.delete(loop);
        this.contextSkipped.delete(loop);
        this.forgetUnit(loop, 'loop is not running');
        if (this.forgetAgents(loop)) {
          changed = true;
          busyChanged = true;
        }
        continue;
      }
      if (await this.pollSubagents(loop)) {
        changed = true;
        busyChanged = true;
      }
      if (!isBuiltinLoop(loop)) {
        const session = await this.contextReader.readStatus(loop);
        const jobs = await this.contextReader.readJobs(loop, Date.now());
        const unit = this.observeUnit(loop, { ...session, live: this.agentBusy.has(loop), jobs });
        if (unit.held) busyChanged = true;
        if (unit.held || unit.mark) changed = true;
      }
      const entry = roleEntry(loop, entries);
      const reading = await this.contextReader.read(loop, entry ? resolveRoleLoop(entry, cfg.orchestrator).model : cfg.orchestrator.model);
      if (!reading) {
        continue;
      }
      if (isStaleSession(reading.sessionId, this.contextEnded.get(loop))) {
        this.store.debugLog('verbose', 'context-stale', `${loop} session ${reading.sessionId} was ended, ignoring`);
        continue;
      }
      this.contextEnded.delete(loop);
      const before = this.contextUsage.get(loop);
      this.contextUsage.set(loop, reading);
      if (this.firstUsed.get(loop)?.sessionId !== reading.sessionId) this.firstUsed.set(loop, { sessionId: reading.sessionId, used: reading.used });
      if (!before || before.used !== reading.used || before.sessionId !== reading.sessionId) changed = true;
      const limit = this.contextLimitOf(loop, cfg);
      if (limitRearmed(limit, reading) && this.contextTripped.delete(loop)) {
        this.store.debugLog('info', 'context-rearm', `${loop} back to ${reading.percent}% (${reading.used}/${reading.window}), trip re-armed`);
      }
      const over = limitOver(limit, reading, this.contextTripped.get(loop));
      const busy = !this.lastBoard || this.midUnitLoops(this.lastBoard).includes(loop);
      const step = contextStep(over, this.terminals.canSpawn(loop), busy);
      if (step === 'none') continue;
      const reached = `${reading.percent}% (${reading.used}/${reading.window}) reached ${this.describeLimit(loop, limit, entry)}`;
      if (step === 'skip') {
        this.skipContextRestart(loop, reached);
        continue;
      }
      this.contextTripped.set(loop, reading.sessionId);
      this.store.debugLog('info', 'context-trip', `${loop} ${reached}`);
      if (step === 'defer') {
        this.contextPending.set(loop, isBuiltinLoop(loop) ? { noticeDue: reading.percent } : {});
        const why = this.lastBoard ? this.describeBusy(loop, this.lastBoard) : 'board not loaded yet';
        this.store.debugLog('info', 'context-defer', `${loop}: ${why}, waiting for idle`);
        if (this.lastBoard) this.sendContextNotice(loop);
        changed = true;
        continue;
      }
      this.fireContextRestart(loop, cfg.contextAction);
      changed = true;
    }
    if (busyChanged && this.lastBoard) {
      this.flushPendingRestarts(this.lastBoard);
      this.flushPendingContext(this.lastBoard);
      this.flushWaitingClicks(this.lastBoard);
    }
    if (this.checkColdCache(cfg)) changed = true;
    if (this.lastBoard) {
      if (this.observeModels(cfg).edge) changed = true;
      this.observeIdleClocks(this.lastBoard);
      if (this.idleRowsStale()) changed = true;
    }
    if (changed) await this.postBoard();
  }

  private async pollSubagents(loop: LoopId): Promise<boolean> {
    if (!this.contextReader) return false;
    const now = Date.now();
    const read = await this.contextReader.readSubagents(loop, now);
    const rows = read?.rows;
    const ended = this.contextEnded.get(loop);
    const edgeRows = rowsForEdges(read, ended);
    this.store.debugLog('verbose', 'agents-read', rows === undefined
      ? `${loop}: could not read this session's subagents`
      : `${loop} ${rows.length} live${rows.length ? `: ${rows.map((r) => describeAgent(r, now).label).join(', ')}` : ''}${edgeRows === undefined ? ` (ended session ${ended}, no edges)` : ''}`);
    const live = rows ?? [];
    const before = this.agentRows.get(loop) ?? [];
    const same = before.length === live.length && before.every((r, i) => r.id === live[i].id);
    this.agentRows.set(loop, live);
    if (live.length) this.agentBusy.add(loop);
    else this.agentBusy.delete(loop);
    if (rows === undefined) this.agentsUnreadable.add(loop);
    else this.agentsUnreadable.delete(loop);
    if (edgeRows !== undefined) {
      this.logAgentEdges(loop, foldAgentEdges(this.agentBaseline.get(loop) ?? [], edgeRows), now);
      this.agentBaseline.set(loop, edgeRows);
    }
    const flagged = isBuiltinLoop(loop) && this.observeAgentModels(loop, edgeRows ?? []);
    return !same || flagged;
  }

  private observeAgentModels(loop: LoopId, rows: readonly AgentRow[]): boolean {
    const text = this.store.modelsText;
    const configured = text === undefined ? [] : parseModelsFile(text);
    const found = new Map<string, string>();
    for (const row of rows) {
      const mismatch = modelMismatch(row.model, row.observedModel, configured);
      if (!mismatch) continue;
      const detail = describeModelMismatch(mismatch);
      found.set(row.id, detail);
      if (this.mismatchLogged.has(row.id)) continue;
      this.mismatchLogged.add(row.id);
      this.store.debugLog('info', 'agents-mismatch', `${loop} agent ${row.id}: ${detail}`);
    }
    const before = this.agentMismatches;
    this.agentMismatches = found;
    return before.size !== found.size || [...found].some(([id, detail]) => before.get(id) !== detail);
  }

  private observeModels(cfg: ReturnType<Controller['config']>): { hint: string; edge: boolean } {
    const loop: LoopId = 'orchestrator';
    const before = this.modelsCheck;
    this.modelsCheck = checkModels(this.isRunning(loop), this.store.modelsText, cfg.models);
    const detail = describeModelsEdge(before, this.modelsCheck);
    if (detail) this.store.debugLog('info', 'models-stale', `${loop} ${detail}`);
    const hint = modelsHint(this.modelsCheck);
    const edge = hint !== modelsHint(before);
    if (edge) SettingsPanel.current?.post({ type: 'modelsHint', modelsHint: hint });
    return { hint, edge };
  }

  private forgetAgents(loop: LoopId): boolean {
    this.logAgentEdges(loop, foldAgentEdges(this.agentBaseline.get(loop) ?? [], []), Date.now());
    this.agentBaseline.delete(loop);
    this.agentsUnreadable.delete(loop);
    const hadRows = (this.agentRows.get(loop) ?? []).length > 0;
    this.agentRows.delete(loop);
    return this.agentBusy.delete(loop) || hadRows;
  }

  private logAgentEdges(loop: LoopId, edges: AgentEdges, now: number): void {
    for (const row of edges.gone) this.store.debugLog('info', 'agents-gone', `${loop} ${describeAgentEdge('gone', row, now)}`);
    for (const row of edges.started) this.store.debugLog('info', 'agents-start', `${loop} ${describeAgentEdge('start', row, now)}`);
  }

  private fireContextRestart(loop: LoopId, configured: ContextAction): void {
    this.contextPending.delete(loop);
    if (!this.terminals.canSpawn(loop)) {
      this.skipContextRestart(loop, 'pending restart came due');
      return;
    }
    this.contextSkipped.delete(loop);
    const action = contextActionFor(loop, configured);
    const ended = this.rememberEndedSession(loop);
    this.store.debugLog('info', 'context-fire', `${loop} ${describeContextFire(loop, configured)}${ended ? `, ended session ${ended}` : ''}; ${this.describeAgents(loop, true)}`);
    if (action === 'clear') this.terminals.clearSession(loop);
    else this.recycleForContext(loop, 'context recycle');
  }

  private recycleForContext(loop: LoopId, reason: string): void {
    this.coldSince.delete(loop);
    this.roleUnits.delete(loop);
    this.resetIdleClock(loop, reason);
    this.terminals.recycle(loop, true);
  }

  private checkColdCache(cfg: ReturnType<Controller['config']>): boolean {
    let fired = false;
    const now = Date.now();
    for (const loop of this.loopIds()) {
      if (isBuiltinLoop(loop) || !this.isRunning(loop) || !this.terminals.canSpawn(loop)) continue;
      const reading = this.contextUsage.get(loop);
      if (!reading || this.contextPending.has(loop)) continue;
      const first = this.firstUsed.get(loop);
      const firstUsed = first?.sessionId === reading.sessionId ? first.used : undefined;
      const since = this.coldSince.get(loop);
      const step = coldCacheStep(cfg.coldCacheMinutes, since, now, reading.used, firstUsed, { enabled: cfg.idleStopEnabled, minutes: cfg.idleStopMinutes });
      if (step === 'none') continue;
      if (step !== 'fire') {
        if (this.coldSkipped.get(loop) === reading.sessionId) continue;
        this.coldSkipped.set(loop, reading.sessionId);
        this.store.debugLog('verbose', 'cold-skip', step === 'idle-first'
          ? `${loop}: between two units for ${cfg.coldCacheMinutes}m, the idle stop (${cfg.idleStopMinutes}m) takes precedence`
          : `${loop}: between two units for ${cfg.coldCacheMinutes}m, used ${reading.used} is under the floor (first reading ${firstUsed ?? 'unknown'} + ${COLD_CACHE_FLOOR})`);
        continue;
      }
      const minutes = since === undefined ? 0 : Math.floor((now - since) / 60000);
      const ended = this.rememberEndedSession(loop);
      this.contextTripped.delete(loop);
      this.coldSkipped.delete(loop);
      this.store.debugLog('info', 'cold-restart', `${loop} between two units for ${minutes}m (cache lifetime ${cfg.coldCacheMinutes}m), used ${reading.used} >= first reading ${firstUsed} + floor ${COLD_CACHE_FLOOR}${ended ? `, ended session ${ended}` : ''}; recycle with the entry's launch command`);
      this.recycleForContext(loop, 'cold-cache restart');
      fired = true;
    }
    return fired;
  }

  private contextLimitOf(loop: LoopId, cfg: ReturnType<Controller['config']>): ContextLimit | undefined {
    const entry = isBuiltinLoop(loop) ? undefined : roleEntry(loop, roleLoopEntries(this.store.roleLoops));
    return effectiveContextLimit(entry?.contextLimit, cfg.contextPercent);
  }

  private describeLimit(loop: LoopId, limit: ContextLimit | undefined, entry: RoleLoopEntry | undefined): string {
    if (!limit) return 'no limit';
    return `${describeContextLimit(limit)} (${!isBuiltinLoop(loop) && entry?.contextLimit ? 'contextLimit' : 'loopBoard.contextLimit.percent'})`;
  }

  private windowOf(loop: LoopId, cfg: ReturnType<Controller['config']>): number {
    const entry = isBuiltinLoop(loop) ? undefined : roleEntry(loop, roleLoopEntries(this.store.roleLoops));
    return windowSizeFor(entry ? resolveRoleLoop(entry, cfg.orchestrator).model : cfg.orchestrator.model);
  }

  private holdOf(loop: LoopId): UnitHold {
    return this.agentBusy.has(loop) ? 'subagent' : this.roleHolds.get(loop) ?? 'unknown';
  }

  private observeUnit(loop: LoopId, unit: RoleUnit): { held: boolean; mark: boolean } {
    const { status, jobs } = unit;
    const hold = unitHold(status, unit.live, jobs);
    const unitBefore = this.roleUnits.get(loop);
    const question = idleGround(unit, true) === 'question';
    const questionBefore = unitBefore !== undefined && idleGround(unitBefore, true) === 'question';
    const before = this.roleHolds.get(loop);
    const beforeStatus = this.roleStatus.get(loop);
    const hadStatus = this.roleStatus.has(loop);
    const jobsBefore = beforeStatus === 'shell' ? describeJobs(this.roleJobs.get(loop)) : '';
    const jobsNow = status === 'shell' ? describeJobs(jobs) : '';
    this.roleHolds.set(loop, hold);
    this.roleStatus.set(loop, status);
    this.roleJobs.set(loop, jobs);
    this.roleUnits.set(loop, unit);
    const held = before !== hold && (turnOver(before) || turnOver(hold));
    if (before === undefined || held || (hold === 'unknown') !== (before === 'unknown') || jobsNow !== jobsBefore || question !== questionBefore) {
      this.store.debugLog('verbose', 'loop-unit', `${loop} ${describeUnit(status, hold, this.describeAgents(loop, false), jobsNow, question)}`);
    }
    if (hold === 'none') {
      if (!this.coldSince.has(loop)) this.coldSince.set(loop, Date.now());
    } else {
      this.coldSince.delete(loop);
    }
    const waitingNow = status === 'waiting';
    const mark = waitingNow !== (hadStatus && beforeStatus === 'waiting');
    if (mark) this.store.debugLog('info', 'loop-waiting', `${loop} ${waitingNow ? 'session status waiting: waits for your answer' : 'no longer waiting for your answer'}`);
    return { held, mark: mark || (hold === 'command') !== (before === 'command') };
  }

  private forgetUnit(loop: LoopId, reason: string): void {
    this.roleStatus.delete(loop);
    this.roleHolds.delete(loop);
    this.roleJobs.delete(loop);
    this.roleUnits.delete(loop);
    this.coldSince.delete(loop);
    this.coldSkipped.delete(loop);
    this.dropWaitingClick(loop, reason);
  }

  private skipContextRestart(loop: LoopId, why: string): void {
    this.contextPending.delete(loop);
    this.contextTripped.delete(loop);
    const sessionId = this.contextUsage.get(loop)?.sessionId ?? '';
    if (this.contextSkipped.get(loop) === sessionId) return;
    this.contextSkipped.set(loop, sessionId);
    this.store.debugLog('info', 'context-skip', `${loop} ${why}: not a valid LOOP.json entry right now, its terminal is left as is, retried while the reading stays over the limit; ${this.describeAgents(loop, false)}`);
  }

  private flushPendingContext(board: Board): void {
    if (this.contextPending.size === 0) return;
    const busy = this.midUnitLoops(board);
    const configured = this.config().contextAction;
    for (const loop of [...this.contextPending.keys()]) {
      if (!busy.includes(loop)) this.fireContextRestart(loop, configured);
      else this.sendContextNotice(loop);
    }
  }

  private sendContextNotice(loop: LoopId): void {
    const percent = this.contextPending.get(loop)?.noticeDue;
    if (percent === undefined) return;
    this.contextPending.set(loop, {});
    const sent = this.terminals.nudge(loop, formatContextNotice(percent));
    this.store.debugLog('info', 'context-notice', `${loop}: ${sent ? `sent at ${percent}%` : 'no terminal, not sent'}`);
  }

  private clearContextTrip(loop: LoopId, reason: string): void {
    const ended = this.rememberEndedSession(loop);
    this.contextSkipped.delete(loop);
    this.coldSince.delete(loop);
    this.roleUnits.delete(loop);
    if (!this.contextPending.has(loop) && !this.contextTripped.has(loop)) return;
    this.contextPending.delete(loop);
    this.contextTripped.delete(loop);
    this.store.debugLog('info', 'context-clear', `${loop} (${reason})${ended ? `, ended session ${ended}` : ''}`);
  }

  private rememberEndedSession(loop: LoopId): string | undefined {
    const sessionId = this.contextUsage.get(loop)?.sessionId;
    if (sessionId) this.contextEnded.set(loop, sessionId);
    this.contextUsage.delete(loop);
    return sessionId;
  }

  private async postBoard(): Promise<void> {
    if (!this.lastBoard) return;
    const web = await this.buildWebBoard(this.lastBoard);
    BoardPanel.current?.post({ type: 'board', board: web });
    this.sidebar.post({ type: 'board', board: web });
  }


  private loopIds(): LoopId[] {
    return [...LOOP_IDS, ...configuredRoleIds(this.store.roleLoops)];
  }

  private isLoopId(x: unknown): x is LoopId {
    return typeof x === 'string' && this.loopIds().includes(x);
  }

  private isRunning(loop: LoopId): boolean {
    return this.terminals.status().some((l) => l.id === loop && l.running);
  }

  private observeRoleLoops(): void {
    const parse = this.store.roleLoops;
    if (!parse.ok) {
      if (this.roleLoopsOk !== false) this.store.debugLog('info', 'loops-error', `LOOP.json does not parse, role rows hidden, terminals and schedules kept: ${oneLine(parse.error)}`);
      this.roleLoopsOk = false;
      return;
    }
    if (this.roleLoopsOk === false) this.store.debugLog('info', 'loops-error', 'LOOP.json parses again, role rows restored');
    this.roleLoopsOk = true;
    const diff = diffRoleLoops(this.lastRoleEntries, parse.entries, (loop) => this.isRunning(loop));
    this.lastRoleEntries = parse.entries;
    if (diff.detail) this.store.debugLog('info', 'loops-change', diff.detail);
    for (const loop of diff.removed) this.forgetLoop(loop);
  }

  private forgetLoop(loop: LoopId): void {
    this.cancelRestart(loop, 'removed from LOOP.json');
    this.forgetAgents(loop);
    this.forgetUnit(loop, 'removed from LOOP.json');
    this.resetIdleClock(loop, 'removed from LOOP.json');
    this.idleLabels.delete(loop);
    this.firstUsed.delete(loop);
    this.contextUsage.delete(loop);
    this.contextEnded.delete(loop);
    this.contextTripped.delete(loop);
    this.contextPending.delete(loop);
    this.contextSkipped.delete(loop);
  }

  private openLoopState(loop: LoopId): void {
    const state = roleEntry(loop, roleLoopEntries(this.store.roleLoops))?.state;
    if (state === undefined) {
      this.store.debugLog('verbose', 'loop-state', `${loop}: no state path configured`);
      return;
    }
    this.store.debugLog('verbose', 'loop-state', `${loop} -> open ${state}`);
    void vscode.commands.executeCommand('vscode.open', this.store.resolveWorkspacePath(state));
  }

  private busyLoops(board: Board): LoopId[] {
    const running = this.terminals.status().filter((l) => l.running).map((l) => l.id);
    return busyLoops(board.tasks, [...this.agentBusy, ...heldRoleLoops(running, this.idleHolds())]);
  }

  private idleHolds(): Map<LoopId, UnitHold> {
    const orchestrator = this.isRunning('orchestrator');
    return new Map([...this.roleUnits].map(([loop, unit]) => [loop, idleHold(unit, orchestrator)]));
  }

  private midUnitLoops(board: Board): LoopId[] {
    const running = this.terminals.status().filter((l) => l.running).map((l) => l.id);
    return busyLoops(board.tasks, [...this.agentBusy, ...midUnitRoleLoops(running, this.roleHolds)]);
  }

  private describeBusy(loop: LoopId, board: Board): string {
    const reasons: string[] = [];
    if (isBuiltinLoop(loop) && board.tasks.some((t) => t.phase === 'inprogress')) reasons.push('task in progress');
    const role = isBuiltinLoop(loop) ? '' : roleBusyReason(this.roleStatus.get(loop), this.holdOf(loop));
    if (role) reasons.push(role);
    const rows = this.agentRows.get(loop) ?? [];
    if (rows.length) {
      const now = Date.now();
      reasons.push(`${rows.length} live subagent${rows.length === 1 ? '' : 's'}: ${rows.map((r) => describeAgent(r, now).label).join(', ')}`);
    }
    return reasons.length ? reasons.join(' + ') : 'busy';
  }

  private describeAgents(loop: LoopId, acting: boolean): string {
    const agents = describeAgentSide(this.agentRows.get(loop) ?? [], this.agentsUnreadable.has(loop), acting, Date.now());
    const jobs = acting && !isBuiltinLoop(loop) && this.isRunning(loop) ? describeEndedJobs(this.roleStatus.get(loop), this.roleJobs.get(loop)) : '';
    return jobs ? `${agents}, ${jobs}` : agents;
  }

  private armRestart(loop: LoopId, action: LoopAction, minutes: number, repeat: boolean, force: boolean): void {
    const schedule = armSchedule(loop, action, minutes, repeat, force, Date.now());
    this.restartSchedules.set(loop, schedule);
    this.startRestartTimer(schedule);
    this.store.debugLog('info', 'restart-arm', `${loop} ${action} in ${minutes}m repeat=${repeat} force=${schedule.force}`);
  }

  private startRestartTimer(schedule: RestartSchedule): void {
    this.clearRestartTimer(schedule.loop);
    const timer = setTimeout(() => {
      this.restartTimers.delete(schedule.loop);
      this.onRestartDue(schedule.loop);
    }, delayUntilFire(schedule, Date.now()));
    this.restartTimers.set(schedule.loop, timer);
  }

  private clearRestartTimer(loop: LoopId): void {
    const timer = this.restartTimers.get(loop);
    if (timer === undefined) return;
    clearTimeout(timer);
    this.restartTimers.delete(loop);
  }

  private cancelRestart(loop: LoopId, reason: string): void {
    if (!this.restartSchedules.has(loop)) return;
    this.clearRestartTimer(loop);
    this.restartSchedules.delete(loop);
    this.store.debugLog('info', 'restart-cancel', `${loop} (${reason})`);
  }

  private onRestartDue(loop: LoopId): void {
    const schedule = this.restartSchedules.get(loop);
    if (!schedule) return;
    if (!this.lastBoard || !mayFire(schedule, this.midUnitLoops(this.lastBoard))) {
      this.restartSchedules.set(loop, deferSchedule(schedule));
      const why = this.lastBoard ? this.describeBusy(loop, this.lastBoard) : 'board not loaded yet';
      this.store.debugLog('info', 'restart-defer', `${loop}: ${why}, waiting for idle`);
      void this.refresh('restart-defer');
      return;
    }
    this.fireRestart(schedule);
  }

  private fireRestart(schedule: RestartSchedule): void {
    const loop = schedule.loop;
    this.clearRestartTimer(loop);
    const running = this.terminals.status().some((l) => l.id === loop && l.running);
    if (!isBuiltinLoop(loop) && !isStartable(roleEntry(loop, roleLoopEntries(this.store.roleLoops)))) {
      this.store.debugLog('info', 'restart-skip', `${loop} ${schedule.action}: not a valid LOOP.json entry right now, nothing to do; ${this.describeAgents(loop, false)}`);
    } else if (!appliesTo(schedule.action, running)) {
      this.store.debugLog('info', 'restart-skip', `${loop} ${schedule.action}: loop is ${running ? 'already running' : 'not running'}, nothing to do; ${this.describeAgents(loop, false)}`);
    } else {
      this.store.debugLog('info', 'restart-fire', `${loop} ${schedule.action}${schedule.force ? isBuiltinLoop(loop) ? ' (forced: a task may be mid-flight)' : ' (forced: the session may be mid-unit)' : ''}; ${this.describeAgents(loop, schedule.action !== 'start')}`);
      this.clearContextTrip(loop, `timed ${schedule.action}`);
      this.resetIdleClock(loop, `timed ${schedule.action}`);
      if (schedule.action === 'start') this.terminals.spawn(loop, true);
      else if (schedule.action === 'stop') this.terminals.stop(loop);
      else this.terminals.recycle(loop, true);
    }
    const next = afterFire(schedule, Date.now());
    if (next) {
      this.restartSchedules.set(loop, next);
      this.startRestartTimer(next);
    } else {
      this.restartSchedules.delete(loop);
    }
    void this.refresh('restart-fire');
  }

  private flushPendingRestarts(board: Board): void {
    if (this.restartSchedules.size === 0) return;
    const busy = this.midUnitLoops(board);
    for (const schedule of [...this.restartSchedules.values()]) {
      if (schedule.pending && mayFire(schedule, busy)) this.fireRestart(schedule);
    }
  }


  private restartLoop(loop: LoopId, reason: string, note: string): void {
    this.dropWaitingClick(loop, reason);
    this.clearContextTrip(loop, reason);
    this.resetIdleClock(loop, reason);
    this.terminals.recycle(loop, false, note);
  }

  private deferClick(loop: LoopId, action: ClickAction): boolean {
    const waiting = this.waitingClicks.get(loop);
    const held = this.isRunning(loop) && (!this.lastBoard || this.midUnitLoops(this.lastBoard).includes(loop));
    const step = clickStep(loop, !held || !this.terminals.canSpawn(loop), waiting, action);
    if (step === 'act' || step === 'act-now') {
      if (waiting) {
        this.waitingClicks.delete(loop);
        this.store.debugLog('info', 'click-fire', `${loop} ${action} ${step === 'act-now' ? 'at once (second click)' : `now, replacing the waiting ${waiting}`}; ${this.describeAgents(loop, true)}`);
      }
      return false;
    }
    this.waitingClicks.set(loop, action);
    const why = this.lastBoard ? this.describeBusy(loop, this.lastBoard) : 'board not loaded yet';
    this.store.debugLog('info', 'click-defer', `${loop} ${action}${step === 'replace' ? ` replaces the waiting ${waiting}` : ''}: ${why}, follows this unit`);
    void this.postBoard();
    return true;
  }

  private dropWaitingClick(loop: LoopId, reason: string): void {
    const waiting = this.waitingClicks.get(loop);
    if (!waiting) return;
    this.waitingClicks.delete(loop);
    this.store.debugLog('info', 'click-drop', `${loop} waiting ${waiting} dropped (${reason})`);
  }

  private flushWaitingClicks(board: Board): void {
    if (this.waitingClicks.size === 0 || !this.store.roleLoops.ok) return;
    const busy = this.midUnitLoops(board);
    for (const [loop, action] of [...this.waitingClicks]) {
      if (!this.isRunning(loop)) {
        this.dropWaitingClick(loop, 'loop is not running');
        continue;
      }
      if (action === 'restart' && !this.terminals.canSpawn(loop)) {
        this.dropWaitingClick(loop, 'not a valid LOOP.json entry right now');
        continue;
      }
      if (busy.includes(loop)) continue;
      this.waitingClicks.delete(loop);
      this.store.debugLog('info', 'click-fire', `${loop} ${action}: ${this.holdOf(loop) === 'monitor' ? 'turn over, only monitors open' : 'between two units now'}; ${this.describeAgents(loop, true)}`);
      if (action === 'stop') this.stopLoop(loop, 'loop stopped after its unit', this.describeAgents(loop, true));
      else this.restartLoop(loop, 'manual restart after its unit', this.describeAgents(loop, true));
    }
  }

  private stopLoop(loop: LoopId, reason: string, note: string): void {
    this.dropWaitingClick(loop, reason);
    this.clearContextTrip(loop, reason);
    this.cancelRestart(loop, reason);
    this.resetIdleClock(loop, reason);
    this.terminals.stop(loop, note);
  }


  private observeIdleClocks(board: Board): void {
    const cfg = this.config();
    if (!cfg.idleStopEnabled) {
      for (const loop of [...this.idleStates.keys()]) this.resetIdleClock(loop, 'disabled');
      return;
    }
    const covered = this.idleCoveredLoops();
    for (const loop of new Set([...this.idleStates.keys(), ...this.idleLabels.keys()])) {
      if (covered.includes(loop)) continue;
      this.resetIdleClock(loop, !this.store.roleLoops.ok || this.loopIds().includes(loop) ? 'not a valid LOOP.json entry right now' : 'removed from LOOP.json');
      this.idleLabels.delete(loop);
    }
    const busy = this.busyLoops(board);
    const running = new Set(this.terminals.status().filter((l) => l.running).map((l) => l.id));
    const now = Date.now();
    for (const loop of covered) {
      if (!running.has(loop)) {
        this.resetIdleClock(loop, 'loop is not running');
        continue;
      }
      if (!isBuiltinLoop(loop)) {
        this.observeRoleIdleClock(loop, busy.includes(loop), cfg.idleStopMinutes, now);
        continue;
      }
      const before = this.idleStates.get(loop) ?? resetIdle();
      const after = observeIdle(before, loop, busy, now);
      if (after.idleSince === undefined) {
        if (before.idleSince === undefined) continue;
        const why = this.describeBusy(loop, board);
        if (before.warnedAt !== undefined) this.store.debugLog('info', 'idle-hold', `${loop}: ${why} during the idle warning, stop cancelled`);
        this.resetIdleClock(loop, why);
        continue;
      }
      if (before.idleSince === undefined) {
        this.store.debugLog('verbose', 'idle-start', `${loop}: ${this.idleBasis(loop)}; stop at ${cfg.idleStopMinutes}m`);
      }
      this.idleStates.set(loop, after);
      if (after.warnedAt === undefined) this.armIdleTimer(loop, after, cfg.idleStopMinutes);
    }
  }

  private roleIdle(loop: LoopId, held: boolean, now: number): RoleIdleOutcome {
    return observeRoleIdle(this.idleStates.get(loop) ?? resetIdle(), roleIdleView(this.roleUnits.get(loop), this.isRunning('orchestrator'), held), now);
  }

  private observeRoleIdleClock(loop: LoopId, held: boolean, minutes: number, now: number): void {
    const warned = this.idleStates.get(loop)?.warnedAt !== undefined;
    const { step, state, why, quietTurn } = this.roleIdle(loop, held, now);
    if (step === 'none') return;
    if (quietTurn) this.store.debugLog('verbose', 'idle-keep', `${loop}: turn opened only by a monitor's expiry notice or start snapshot, clock kept`);
    if (step === 'pause') {
      this.pauseIdleClock(loop, state);
      return;
    }
    if (step === 'reset' || step === 'restart') {
      const reason = why || this.idleBusyReason(loop);
      if (warned) this.store.debugLog('info', 'idle-hold', `${loop}: ${reason} during the idle warning, stop cancelled`);
      this.resetIdleClock(loop, reason);
      if (step === 'reset') return;
    }
    if (step !== 'keep') this.store.debugLog('verbose', 'idle-start', `${loop}: ${this.idleBasis(loop)}; stop at ${minutes}m`);
    this.idleStates.set(loop, state);
    if (state.warnedAt === undefined) this.armIdleTimer(loop, state, minutes);
  }

  private pauseIdleClock(loop: LoopId, state: IdleState): void {
    if (this.idleWarnings.has(loop)) {
      this.store.debugLog('info', 'idle-hold', `${loop}: a monitor's expiry or start snapshot during the idle warning, warning closed, clock kept`);
    }
    this.clearIdleTimer(loop);
    this.settleIdleWarning(loop, 'superseded');
    this.idleStates.set(loop, state);
  }

  private idleCoveredLoops(): LoopId[] {
    return this.loopIds().filter((loop) => this.terminals.canSpawn(loop));
  }

  private idleBasis(loop: LoopId): string {
    return isBuiltinLoop(loop)
      ? `no task in progress, ${this.describeAgents(loop, false)}`
      : describeRoleIdleBasis(this.roleUnits.get(loop)?.status, this.agentsUnreadable.has(loop), this.roleGround(loop));
  }

  private roleGround(loop: LoopId): IdleGround | undefined {
    const unit = this.roleUnits.get(loop);
    return unit && idleGround(unit, this.isRunning('orchestrator'));
  }

  private armIdleTimer(loop: LoopId, state: IdleState, minutes: number): void {
    const at = idleWarnAt(state, minutes);
    if (at === undefined) return;
    this.clearIdleTimer(loop);
    const timer = setTimeout(() => {
      this.idleTimers.delete(loop);
      this.onIdleWarnDue(loop);
    }, Math.max(0, Math.min(MAX_DELAY_MS, at - Date.now())));
    this.idleTimers.set(loop, timer);
  }

  private clearIdleTimer(loop: LoopId): void {
    const timer = this.idleTimers.get(loop);
    if (timer === undefined) return;
    clearTimeout(timer);
    this.idleTimers.delete(loop);
  }

  private resetIdleClock(loop: LoopId, reason: string): void {
    this.clearIdleTimer(loop);
    this.settleIdleWarning(loop, 'superseded');
    if (this.idleStates.delete(loop)) this.store.debugLog('verbose', 'idle-reset', `${loop} (${reason})`);
  }

  private settleIdleWarning(loop: LoopId, outcome: string): void {
    const warning = this.idleWarnings.get(loop);
    if (!warning) return;
    this.idleWarnings.delete(loop);
    if (warning.countdown !== undefined) clearInterval(warning.countdown);
    warning.close();
    this.store.debugLog('info', 'popup-choice', `idle-stop ${loop} -> ${outcome}`);
  }

  private idleFireContext(loop: LoopId): IdleFireContext {
    const cfg = this.config();
    const now = Date.now();
    const held = !this.lastBoard || this.busyLoops(this.lastBoard).includes(loop);
    const step = isBuiltinLoop(loop) ? undefined : this.roleIdle(loop, held, now).step;
    return {
      enabled: cfg.idleStopEnabled,
      running: this.terminals.status().some((l) => l.id === loop && l.running) && this.terminals.canSpawn(loop),
      busy: held || step === 'restart' || step === 'reset',
      paused: step === 'pause',
      minutes: cfg.idleStopMinutes,
      now,
    };
  }

  private idleBusyReason(loop: LoopId): string {
    if (!this.lastBoard) return 'board not loaded yet';
    if (isBuiltinLoop(loop)) return this.describeBusy(loop, this.lastBoard);
    const held = this.busyLoops(this.lastBoard).includes(loop);
    return this.roleIdle(loop, held, Date.now()).why || describeRoleIdleHold(this.roleUnits.get(loop), this.isRunning('orchestrator'));
  }

  private onIdleWarnDue(loop: LoopId): void {
    const state = this.idleStates.get(loop);
    if (!state || state.warnedAt !== undefined) return;
    const ctx = this.idleFireContext(loop);
    const decision = decideIdleWarn(state, ctx);
    if (decision.act === 'reset') {
      this.resetIdleClock(loop, decision.reason);
      void this.postBoard();
      return;
    }
    if (decision.act === 'hold') {
      this.store.debugLog('info', 'idle-hold', `${loop}: ${this.idleBusyReason(loop)}, idle warning skipped`);
      this.resetIdleClock(loop, 'busy at warning time');
      void this.postBoard();
      return;
    }
    if (decision.act === 'pause') {
      this.pauseIdleClock(loop, pauseIdle(state));
      return;
    }
    if (decision.act === 'rearm') {
      this.armIdleTimer(loop, state, ctx.minutes);
      return;
    }
    this.showIdleWarning(loop, state, ctx.minutes);
  }

  private showIdleWarning(loop: LoopId, state: IdleState, minutes: number): void {
    const stamp = Date.now();
    const warned = markWarned(state, stamp);
    this.idleStates.set(loop, warned);
    let close!: () => void;
    const closed = new Promise<void>((resolve) => { close = resolve; });
    const warning = { stamp, close, countdown: undefined as ReturnType<typeof setInterval> | undefined };
    this.idleWarnings.set(loop, warning);
    this.store.debugLog('info', 'idle-warn', `${loop} idle ${minutes}m, ${this.idleBasis(loop)}; stopping in ${IDLE_WARN_MS / 1000}s unless kept running`);
    this.clearIdleTimer(loop);
    this.idleTimers.set(loop, setTimeout(() => {
      this.idleTimers.delete(loop);
      void this.onIdleStopDue(loop, stamp);
    }, IDLE_WARN_MS));
    const title = `LoopBoard: the ${loop} loop has been idle for ${minutes} min. Cancel keeps it running.`;
    this.store.debugLog('info', 'popup', `warning — ${title}`);
    void vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title, cancellable: true }, (progress, token) => {
      if (this.idleWarnings.get(loop) !== warning) return closed;
      const report = () => progress.report({ message: describeIdle(warned, minutes, Date.now()) });
      report();
      warning.countdown = setInterval(report, 1000);
      token.onCancellationRequested(() => this.onIdleKeep(loop, stamp));
      return closed;
    });
    void this.postBoard();
  }

  private onIdleKeep(loop: LoopId, stamp: number): void {
    const warning = this.idleWarnings.get(loop);
    if (!warning || warning.stamp !== stamp) return;
    this.settleIdleWarning(loop, 'keep');
    const state = keepRunning(this.idleStates.get(loop) ?? resetIdle(), Date.now());
    this.idleStates.set(loop, state);
    this.store.debugLog('verbose', 'idle-start', `${loop}: kept running, clock restarted`);
    this.armIdleTimer(loop, state, this.config().idleStopMinutes);
    void this.postBoard();
  }

  private async rereadUnit(loop: LoopId, stamp: number): Promise<void> {
    while (this.contextPolling) await this.contextRead;
    await this.readExclusively(async () => {
      const now = Date.now();
      const session = await this.contextReader?.readStatus(loop);
      const jobs = await this.contextReader?.readJobs(loop, now);
      const agents = await this.contextReader?.readSubagents(loop, now);
      if (this.idleWarnings.get(loop)?.stamp !== stamp) return;
      this.roleUnits.set(loop, { ...session, live: !!agents?.rows.length, jobs });
      if (agents) this.agentsUnreadable.delete(loop);
      else this.agentsUnreadable.add(loop);
    }).catch(() => {
      this.roleUnits.delete(loop);
    });
    this.store.debugLog('verbose', 'idle-recheck', `${loop}: session read again before the stop, ${statusText(this.roleUnits.get(loop)?.status)}`);
  }

  private async onIdleStopDue(loop: LoopId, stamp: number): Promise<void> {
    if (this.idleWarnings.get(loop)?.stamp !== stamp) return;
    if (!isBuiltinLoop(loop)) await this.rereadUnit(loop, stamp);
    const warning = this.idleWarnings.get(loop);
    if (!warning || warning.stamp !== stamp) return;
    const state = this.idleStates.get(loop);
    const ctx = this.idleFireContext(loop);
    const decision = decideIdleStop(state, stamp, ctx);
    if (decision === 'superseded') {
      this.resetIdleClock(loop, !ctx.enabled ? 'disabled' : !ctx.running ? 'loop is not running' : 'superseded');
      void this.postBoard();
      return;
    }
    if (decision === 'pause') {
      this.pauseIdleClock(loop, pauseIdle(state ?? resetIdle()));
      void this.postBoard();
      return;
    }
    if (decision === 'hold') {
      this.store.debugLog('info', 'idle-hold', `${loop}: ${this.idleBusyReason(loop)} during the idle warning, stop cancelled`);
      this.resetIdleClock(loop, 'busy at stop time');
      void this.postBoard();
      return;
    }
    this.clearIdleTimer(loop);
    this.settleIdleWarning(loop, 'timeout');
    const basis = isBuiltinLoop(loop)
      ? describeIdleStop(state ?? resetIdle(), ctx.now, this.agentsUnreadable.has(loop))
      : describeRoleIdleStop(state ?? resetIdle(), ctx.now, this.roleUnits.get(loop)?.status, this.agentsUnreadable.has(loop), this.roleGround(loop));
    this.store.debugLog('info', 'idle-stop', `${loop} ${basis}`);
    this.stopLoop(loop, 'idle stop', `idle stop: ${this.describeAgents(loop, true)}`);
  }

  private idleRowsStale(): boolean {
    const minutes = this.config().idleStopMinutes;
    const now = Date.now();
    for (const loop of new Set([...this.idleStates.keys(), ...this.idleLabels.keys()])) {
      const state = this.idleStates.get(loop);
      if ((state ? describeIdle(state, minutes, now) : '') !== (this.idleLabels.get(loop) ?? '')) return true;
    }
    return false;
  }

  private async onArmRestart(msg: any): Promise<void> {
    if (!this.isLoopId(msg.loop)) return;
    const loop: LoopId = msg.loop;
    const action: LoopAction = isLoopAction(msg.action) ? msg.action : 'restart';
    const minutes = parseMinutes(String(msg.minutes ?? ''));
    if (minutes === null) {
      this.toast('warning', 'Schedule delay must be a whole number of minutes.');
      return;
    }
    const repeat = !!msg.repeat;
    const force = supportsForce(action) && !!msg.force;
    if (force && !(await this.confirmForcedRestart(loop, action))) {
      this.store.debugLog('info', 'gate-cancelled', `restart-force ${loop} ${action}`);
      return this.refresh('restart-arm');
    }
    this.armRestart(loop, action, minutes, repeat, force);
    const verb = action === 'start' ? 'Starting' : action === 'stop' ? 'Stopping' : 'Restarting';
    this.toast('success', repeat ? `${verb} the ${loop} loop every ${minutes}m.` : `${verb} the ${loop} loop in ${minutes}m.`, undefined, 'check');
    return this.refresh('restart-arm');
  }

  private async confirmForcedRestart(loop: LoopId, action: LoopAction): Promise<boolean> {
    const verb = action === 'stop' ? 'stop' : 'restart';
    const role = !isBuiltinLoop(loop);
    const message = role
      ? `Force-${verb} the ${loop} role loop at whatever point it has reached?`
      : `Force-${verb} the ${loop} loop even while it is working on a task?`;
    const confirmLabel = `Arm forced ${verb}`;
    this.store.debugLog('info', 'popup', `confirm: ${message}`);
    const choice = await vscode.window.showWarningMessage(
      message,
      {
        modal: true,
        detail: role
          ? `A forced ${verb} does not wait until the session is between two units, so it may cut the session in the middle of a unit. Any subagents the session still has running are killed with it. The loop resumes from its own state file on its next start. Confirming now also covers the ${verb} itself: it fires later without asking again.`
          : `A forced ${verb} kills the session mid-task. The task stays \`phase: inprogress\` with no worker attached, so under LOOP.md Rule 2 no loop claims new work until the next loop pass resumes it. Any subagents the session still has running are killed with it, mid-edit. Confirming now also covers the ${verb} itself: it fires later without asking again.`,
      },
      confirmLabel
    );
    const accepted = choice === confirmLabel;
    this.store.debugLog('info', 'popup-choice', `confirm-force-${verb} ${loop} -> ${accepted ? 'accepted' : 'cancelled'}`);
    return accepted;
  }

  private toast(level: 'info' | 'success' | 'warning', text: string, taskId?: string, icon?: string, kind?: string): void {
    this.store.debugLog(level === 'warning' ? 'info' : 'verbose', 'toast', `${level}${taskId ? ' ' + taskId : ''} — ${text}`);
    BoardPanel.current?.post({ type: 'toast', level, text, taskId, icon, kind });
  }

  async handleMessage(msg: any): Promise<void> {
    this.store.debugLog('verbose', 'dispatch', String(msg?.type ?? '?'));
    switch (msg?.type) {
      case 'ready':
        void this.checkBuildStamp();
        if (this.lastBoard) {
          const web = await this.buildWebBoard(this.lastBoard);
          BoardPanel.current?.post({ type: 'board', board: web });
          this.sidebar.post({ type: 'board', board: web });
          this.sidebar.setBadge(web.badge);
        } else {
          await this.refresh();
        }
        this.flushReveal();
        return;
      case 'patch':
        return this.onPatch(msg.patch as FieldPatch, msg.reqId);
      case 'setTagColor':
        return this.onTagColor(String(msg.tag ?? ''), String(msg.color ?? ''), String(msg.base ?? ''));
      case 'gate':
        return this.onGate(msg.taskId, msg.action);
      case 'reorder':
        return this.onReorder(String(msg.taskId ?? ''), String(msg.phase ?? ''), msg.beforeId == null ? null : String(msg.beforeId));
      case 'armPromote':
        return this.onArmPromote(String(msg.taskId ?? ''));
      case 'disarmPromote':
        this.disarmPromote(String(msg.taskId ?? ''), 'right-click');
        return this.refresh('auto-promote-disarm');
      case 'createDraft':
      case 'createDraftWithAttach':
        return this.onCreateDraft(msg);
      case 'spawnLoop':
        if (this.isLoopId(msg.loop)) {
          if (!this.terminals.status().some((l) => l.id === msg.loop && l.running)) this.resetIdleClock(msg.loop, 'loop started');
          this.terminals.spawn(msg.loop);
        }
        return;
      case 'revealTerminal':
        if (this.isLoopId(msg.loop)) this.terminals.reveal(msg.loop);
        return;
      case 'recycleLoop':
        if (this.isLoopId(msg.loop) && !this.deferClick(msg.loop, 'restart')) this.restartLoop(msg.loop, 'manual restart', this.describeAgents(msg.loop, true));
        return;
      case 'stopLoop':
        if (this.isLoopId(msg.loop) && !this.deferClick(msg.loop, 'stop')) this.stopLoop(msg.loop, 'loop stopped', this.describeAgents(msg.loop, true));
        return;
      case 'armRestart':
        return this.onArmRestart(msg);
      case 'openLoopState':
        if (this.isLoopId(msg.loop)) this.openLoopState(msg.loop);
        return;
      case 'clearRestart':
        if (this.isLoopId(msg.loop)) {
          this.cancelRestart(msg.loop, 'cleared from the popover');
          return this.refresh('restart-clear');
        }
        return;
      case 'createFiles':
        return this.onCreateFiles();
      case 'syncTemplates':
        return this.onSyncTemplates('Sync to the latest templates?');
      case 'openLink': {
        if (!msg.url) return;
        const url = String(msg.url);
        const uri = vscode.Uri.parse(url);
        if (url.startsWith('.loopboard/')) {
          void vscode.commands.executeCommand('vscode.open', this.store.resolveWorkspacePath(url));
        } else if (uri.scheme) {
          void vscode.env.openExternal(uri).then((opened) => {
            if (!opened) this.toast('info', `No handler for ${uri.scheme}:// links.`);
          });
        }
        return;
      }
      case 'attach': {
        const taskId = String(msg.taskId ?? '');
        const filename = String(msg.filename ?? '');
        if (!taskId || !filename || typeof msg.dataBase64 !== 'string') return;
        const field = msg.field === 'answer' || msg.field === 'title' || msg.field === 'feedback' ? msg.field : undefined;
        const result = await this.store.stageAttachment(
          taskId, filename, base64ToBytes(msg.dataBase64), this.config().maxAttachmentSizeMB * 1024 * 1024, !field
        );
        if (msg.reqId) {
          BoardPanel.current?.post({ type: 'attachStaged', reqId: msg.reqId, status: result.status, path: result.path, filename, message: result.message, title: result.title });
          if (field) return;
          return this.refresh();
        }
        this.warnRefused('attach', result, taskId);
        return this.refresh();
      }
      case 'detach': {
        const taskId = String(msg.taskId ?? '');
        const relPath = String(msg.path ?? '');
        if (!taskId || !relPath) return;
        const result = await this.store.removeAttachment(taskId, relPath);
        if (msg.reqId) {
          BoardPanel.current?.post({ type: 'attachRemoved', reqId: msg.reqId, status: result.status, message: result.message, description: result.description, title: result.title, feedback: result.feedback });
        } else if (result.status === 'error' || result.status === 'conflict') {
          this.warnRefused('detach', result, taskId);
        }
        return this.refresh();
      }
      case 'openBoard':
        this.openBoard();
        return;
      case 'openSettings':
        this.openSettings();
        return;
      case 'whatsNew':
        return this.showWhatsNew('sidebar');
      case 'love':
        // The sidebar's "Show some love" card (t-b6fa): a choice KEY only, never a URL.
        return this.onLoveChoice(msg.choice);
      case 'openNativeSettings':
        this.store.debugLog('info', 'settings-native', NATIVE_SETTINGS_FILTER);
        void vscode.commands.executeCommand('workbench.action.openSettings', NATIVE_SETTINGS_FILTER);
        return;
      case 'settingsReady':
        return this.postSettings();
      case 'settingsPatch':
        return this.onSettingsPatch(String(msg.key ?? ''), msg.value);
      case 'settingsReset':
        return this.onSettingsReset(String(msg.key ?? ''));
      case 'gridPatch':
        return this.onGridPatch(msg.slot, msg.field, msg.value);
      case 'roleLoopEdit':
        return this.onRoleLoopEdit(msg);
      case 'roleLoopOpen':
        this.store.debugLog('verbose', 'loops-open', 'LOOP.json');
        void vscode.commands.executeCommand('vscode.open', this.store.roleLoopsFile);
        return;
      case 'settingsScanStale':
        return this.onScanStale();
      case 'settingsMigrate':
        return this.onMigrateStale();
      case 'settingsMigrateKey':
        return this.onMigrateOne(String(msg.key ?? ''));
      case 'panelPosition':
        await this.writeConfig({ key: STORY_PANEL_KEY, value: sanitizePanelPosition(msg.position) });
        return this.refresh('panel-position');
      case 'panelSize': {
        const sizes = { ...sanitizePanelSizes(this.globalState.get<unknown>(STORY_PANEL_SIZES_KEY)), ...sanitizePanelSizes({ [String(msg.position)]: msg.size }) };
        this.store.debugLog('verbose', 'panel-size', JSON.stringify(sizes));
        await this.globalState.update(STORY_PANEL_SIZES_KEY, sizes);
        return;
      }
      case 'reveal':
        this.pendingReveal = { taskId: msg.taskId, phase: msg.phase, composer: !!msg.composer, tag: typeof msg.tag === 'string' ? msg.tag : undefined, columns: typeof msg.columns === 'string' ? msg.columns : undefined };
        {
          const timing = this.openBoard();
          this.store.debugLog('verbose', 'board-reveal', `${describeRevealRequest(this.pendingReveal)}: ${describeRevealTiming(timing)}`);
          if (timing.postNow) this.flushReveal();
        }
        return;
    }
  }

  private draftRouting(msg: any): DraftRouting {
    return draftRoutingFor(msg ?? {}, this.config().defaults);
  }

  async maybeStopLegacyLoops(): Promise<void> {
    const legacy = legacyLoopTerminals(this.terminals.openTerminalNames());
    if (!legacy.length) {
      this.store.debugLog('verbose', 'legacy-loops', 'none open');
      return;
    }
    const message = `LoopBoard now runs one Orchestrator loop. ${legacy.length === 1 ? 'A per-model loop terminal is' : `${legacy.length} per-model loop terminals are`} still open (${legacy.join(', ')}). Stop ${legacy.length === 1 ? 'it' : 'them'}?`;
    const stop = 'Stop';
    this.store.debugLog('info', 'popup', `warning: ${message}`);
    const choice = await vscode.window.showWarningMessage(message, stop);
    if (choice !== stop) {
      this.store.debugLog('info', 'popup-choice', `legacy-loops -> ${choice ?? 'dismissed'}`);
      return;
    }
    const stopped = this.terminals.disposeTerminals(legacy);
    this.store.debugLog('info', 'popup-choice', `legacy-loops -> stop (${stopped} terminal(s) disposed)`);
  }


  private settingsManifest(): ManifestSection[] {
    const contributed = vscode.extensions.getExtension(EXTENSION_ID)?.packageJSON?.contributes?.configuration;
    if (Array.isArray(contributed)) return contributed as ManifestSection[];
    return contributed ? [contributed as ManifestSection] : [];
  }

  openSettings(): void {
    this.store.debugLog('info', 'settings-open', 'LoopBoard settings page');
    const { panel, created } = SettingsPanel.show(this.extensionUri, () => {
      this.store.debugLog('info', 'settings-config-change', 'loopBoard.* changed — repainting the settings page and the board');
      void this.postSettings();
      void this.refresh('config-change');
    });
    panel.onMessage((msg) => this.handleMessage(msg));
    if (!created) void this.postSettings();
  }

  private async postSettings(): Promise<void> {
    if (!SettingsPanel.current) return;
    const sections = this.settingsManifest();
    const root = vscode.workspace.getConfiguration();
    const values: ValueMap = {};
    for (const key of formKeys(sections)) {
      const inspected = root.inspect(key);
      values[key] = { defaultValue: inspected?.defaultValue, globalValue: inspected?.globalValue };
    }
    this.store.debugLog('verbose', 'settings-render', `${sections.length} section(s), ${Object.keys(values).length} key(s)`);
    const grid = this.currentGrid();
    const models = this.lastBoard ? this.observeModels(this.config()) : { hint: '', edge: false };
    if (models.edge) void this.postBoard();
    const migrations = this.stalePlan().findings;
    this.store.debugLog('verbose', 'settings-migrate-count', `${migrations} stale key(s)`);
    SettingsPanel.current.post({
      type: 'settings',
      form: buildSettingsForm(sections, values),
      grid,
      modelsHint: models.hint,
      roleLoops: await this.roleLoopsSection(),
      scopeText: SETTINGS_SCOPE_TEXT,
      footerText: SETTINGS_FOOTER_TEXT,
      migrations,
      extensionId: EXTENSION_ID,
      problem: sections.length === 0
        ? 'LoopBoard could not read its own configuration manifest. Use “Open in VSCode Settings” instead.'
        : undefined,
    });
  }

  private async writeConfig(patch: ConfigPatch): Promise<void> {
    this.store.debugLog('info', 'settings-write', `${patch.key} = ${JSON.stringify(patch.value ?? null)} (Global)`);
    let failure: string | undefined;
    try {
      await vscode.workspace.getConfiguration().update(patch.key, patch.value, vscode.ConfigurationTarget.Global);
    } catch (err) {
      failure = err instanceof Error ? err.message : String(err);
      this.store.debugLog('info', 'settings-write-failed', `${patch.key} — ${failure}`);
    }
    await this.postSettings();
    if (failure) SettingsPanel.current?.post({ type: 'settingsError', key: patch.key, reason: failure });
  }

  private async onSettingsPatch(key: string, raw: unknown): Promise<void> {
    const form = buildSettingsForm(this.settingsManifest());
    const control = findControl(form, key);
    if (!control) {
      this.store.debugLog('info', 'settings-reject', `${key} — not a settings-page control`);
      SettingsPanel.current?.post({ type: 'settingsError', key, reason: 'not a setting this page owns.' });
      return;
    }
    const result = toConfigPatch(control, raw);
    if (!result.ok) {
      this.store.debugLog('info', 'settings-reject', `${key} — ${result.reason}`);
      SettingsPanel.current?.post({ type: 'settingsError', key, reason: result.reason });
      return;
    }
    return this.writeConfig(result.patch);
  }

  private async onSettingsReset(key: string): Promise<void> {
    const control = findControl(buildSettingsForm(this.settingsManifest()), key);
    const known = control !== undefined || MODEL_GRID_KEYS.includes(key);
    if (!known) {
      SettingsPanel.current?.post({ type: 'settingsError', key, reason: 'not a setting this page owns.' });
      return;
    }
    return this.writeConfig(resetPatch(key));
  }

  private currentGrid() {
    const c = vscode.workspace.getConfiguration('loopBoard');
    const set = explicitLookup(c);
    return buildModelGrid(
      readModelsConfig(<T>(k: string, d: T) => c.get<T>(k, d), set),
      resolveOrchestrator(set),
      resolveTaskDefaults(set),
    );
  }

  private async onGridPatch(slot: unknown, field: unknown, raw: unknown): Promise<void> {
    const result = gridPatch(this.currentGrid(), slot, field, raw);
    if (!result.ok) {
      this.store.debugLog('info', 'settings-reject', `${String(slot)}.${String(field)} — ${result.reason}`);
      SettingsPanel.current?.post({ type: 'settingsError', slot, field, reason: result.reason });
      return;
    }
    for (const patch of result.patches) await this.writeConfig(patch);
  }


  private async roleLoopsSection() {
    const section = buildRoleLoopsSection(this.store.roleLoopsText, await this.store.hasLoopboardDir(), this.store.workspaceName, this.config().orchestrator, this.config().contextPercent);
    this.store.debugLog('verbose', 'loops-form', section.state === 'rows'
      ? `${section.rows.length} row(s), ${section.rows.filter((r) => r.problems.length).length} flagged`
      : section.state === 'nodir' ? 'no .loopboard/ directory' : `file-level error: ${oneLine(section.error)}`);
    return section;
  }

  private async postRoleLoops(result?: { key: string; reason?: string; added?: boolean }): Promise<void> {
    const roleLoops = await this.roleLoopsSection();
    SettingsPanel.current?.post({ type: 'roleLoops', roleLoops, result });
  }

  private async onRoleLoopEdit(msg: any): Promise<void> {
    const request = toRoleLoopEdit(msg?.kind, msg ?? {});
    if (!request.ok) {
      this.store.debugLog('info', 'settings-reject', `LOOP.json: ${request.reason}`);
      return this.postRoleLoops({ key: 'section', reason: request.reason });
    }
    const edit = request.edit;
    const key = edit.kind === 'add' ? 'add' : edit.kind === 'set' ? `${edit.index}/${edit.field}` : `${edit.index}/remove`;
    if (edit.kind === 'remove' && !(await this.confirmRoleLoopRemove(edit))) return;
    const outcome = await this.store.writeRoleLoop(edit);
    await this.refresh('loops-write');
    const reason = outcome.status === 'applied' || outcome.status === 'noop' ? undefined : outcome.reason;
    return this.postRoleLoops({ key: outcome.status === 'conflict' ? 'section' : key, reason, added: edit.kind === 'add' && outcome.status === 'applied' });
  }

  private async confirmRoleLoopRemove(edit: Extract<RoleLoopEdit, { kind: 'remove' }>): Promise<boolean> {
    const name = edit.id ? logId(edit.id) : `entry ${edit.index + 1}`;
    const detail = edit.id && this.isRunning(edit.id)
      ? `Its terminal is running and stays open; its sidebar row and its schedule go. The entry is removed from this project's LOOP.json.`
      : `The entry is removed from this project's LOOP.json.`;
    this.store.debugLog('info', 'popup', `confirm - Remove role loop ${name}?`);
    const choice = await vscode.window.showWarningMessage(`Remove role loop ${name}?`, { modal: true, detail }, 'Remove');
    const accepted = choice === 'Remove';
    this.store.debugLog('info', 'popup-choice', `confirm-remove-role-loop ${name} -> ${accepted ? 'accepted' : 'cancelled'}`);
    return accepted;
  }

  private collectSettingValues(declared: string[]): SettingValues {
    const root = vscode.workspace.getConfiguration();
    const values: SettingValues = {};
    const record = (key: string) => {
      const globalValue = root.inspect(key)?.globalValue;
      if (globalValue !== undefined) values[key] = globalValue;
    };
    for (const key of scanKeys(declared)) record(key);

    const walk = (path: string, node: unknown) => {
      const key = `${SETTINGS_PREFIX}${path}`;
      if (declared.includes(key)) return;
      if (declared.some((d) => d.startsWith(`${key}.`))) {
        if (node && typeof node === 'object' && !Array.isArray(node)) {
          for (const [child, value] of Object.entries(node as Record<string, unknown>)) walk(`${path}.${child}`, value);
        }
        return;
      }
      record(key);
    };
    const section = vscode.workspace.getConfiguration('loopBoard') as unknown as Record<string, unknown>;
    for (const [name, value] of Object.entries(section)) {
      if (typeof value === 'function') continue;
      walk(name, value);
    }
    return values;
  }

  private stalePlan(): MigrationPlan {
    const declared = formKeys(this.settingsManifest());
    return buildMigrationPlan(declared, this.collectSettingValues(declared));
  }

  private onScanStale(): void {
    const plan = this.stalePlan();
    this.store.debugLog(
      'verbose',
      'settings-migrate-scan',
      plan.actions.map((a) => `${a.key} → ${a.kind}`).join('; ') || 'no stale loopBoard.* keys'
    );
    this.store.debugLog(
      'info',
      'settings-migrate-preview',
      plan.findings === 0 && plan.sweeps === 0
        ? 'nothing to migrate'
        : `${plan.findings} stale key(s), ${plan.writes.length} write(s) proposed, ` +
          `${plan.conflicts} conflict(s), ${plan.sweeps} blind removal(s) offered`
    );
    SettingsPanel.current?.post({ type: 'settingsMigration', plan });
  }

  private async onMigrateStale(): Promise<void> {
    const plan = this.stalePlan();
    if (plan.writes.length === 0) {
      this.store.debugLog('info', 'settings-migrate-choice', 'confirmed, but nothing is left to write');
      SettingsPanel.current?.post({ type: 'settingsMigration', plan, done: true, applied: 0, failures: [] });
      return;
    }
    this.store.debugLog('info', 'settings-migrate-choice', `confirmed — applying ${plan.writes.length} change(s)`);
    const failures = await this.applyMigrationWrites(plan, plan.writes);
    await this.postSettings();
    SettingsPanel.current?.post({
      type: 'settingsMigration',
      plan: this.stalePlan(),
      done: true,
      applied: plan.writes.length - failures.length,
      failures,
    });
  }

  private async onMigrateOne(key: string): Promise<void> {
    const plan = this.stalePlan();
    const action = plan.actions.find((a) => a.key === key);
    if (!action) {
      this.store.debugLog('info', 'settings-migrate-reject', `${key} — not a planned action, nothing written`);
      SettingsPanel.current?.post({ type: 'settingsMigration', plan });
      return;
    }
    const writes = actionWrites(action);
    this.store.debugLog('info', 'settings-migrate-choice', `${key} — ${action.kind}, ${writes.length} write(s)`);
    const failures = await this.applyMigrationWrites(plan, writes);
    await this.postSettings();
    SettingsPanel.current?.post({
      type: 'settingsMigration',
      plan: this.stalePlan(),
      applied: writes.length - failures.length,
      failures,
      did: action.kind === 'sweep' ? `Removed ${key} from your user settings, if it was there.` : `Done: ${key}.`,
      didKind: action.kind,
    });
  }

  private async applyMigrationWrites(plan: MigrationPlan, writes: ConfigPatch[]): Promise<string[]> {
    const blind = new Set(plan.actions.filter((a) => a.kind === 'sweep').map((a) => a.key));
    const failures: string[] = [];
    for (const patch of writes) {
      const what =
        patch.value !== undefined ? `set to ${JSON.stringify(patch.value)}`
          : blind.has(patch.key) ? 'remove if present (unreadable here)'
            : 'remove';
      this.store.debugLog('info', 'settings-migrate-write', `${patch.key} — ${what} (Global)`);
      try {
        await vscode.workspace.getConfiguration().update(patch.key, patch.value, vscode.ConfigurationTarget.Global);
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        this.store.debugLog('info', 'settings-migrate-failed', `${patch.key} — ${reason}`);
        failures.push(`${patch.key}: ${reason}`);
      }
    }
    return failures;
  }

  private async forgetDeadMigrateAck(): Promise<void> {
    if (this.globalState.get<unknown>(DEAD_MIGRATE_ACK_KEY) === undefined) return;
    await this.globalState.update(DEAD_MIGRATE_ACK_KEY, undefined);
    this.store.debugLog('info', 'settings-migrate-ack-dropped', `${DEAD_MIGRATE_ACK_KEY} — obsolete, removed`);
  }

  private async readTemplates(): Promise<{ todoText: string; loopText: string }> {
    const read = async (name: string) =>
      new TextDecoder().decode(await vscode.workspace.fs.readFile(vscode.Uri.joinPath(this.extensionUri, 'media', name)));
    return { todoText: await read('template-todo.md'), loopText: await read('template-loop.md') };
  }

  async autoHeal(): Promise<void> {
    const { todoText, loopText } = await this.readTemplates();
    await this.store.autoHeal(todoText, loopText);
    await this.forgetDeadMigrateAck();
  }

  async autoSyncTemplates(): Promise<void> {
    const log = (detail: string) => this.store.debugLog('info', 'template-autosync', detail);
    try {
      if (!(await this.store.hasTodoFile())) return log('skipped — no .loopboard/');
      const { todoText, loopText } = await this.readTemplates();
      const plan = await this.store.previewSync(todoText, loopText);
      if (decideAutoSync(plan, this.config().autoSyncTemplates) === 'none') {
        return log(plan.upToDate ? 'skipped — up to date' : `skipped — setting off (${plan.summary.length} part(s) out of date)`);
      }
      const outcome = await this.store.syncTemplates(todoText, loopText);
      if (outcome.status !== 'applied' || !outcome.plan) throw new Error(outcome.message ?? outcome.status);
      const applied = outcome.plan;
      const popup = autoSyncPopup(applied);
      if (!popup) return log('skipped — up to date');
      log(`applied — ${describeSyncChanges(applied)}`);
      this.store.debugLog('info', 'popup', `${popup.level} — ${popup.message}`);
      if (popup.level === 'warning') void vscode.window.showWarningMessage(popup.message);
      else void vscode.window.showInformationMessage(popup.message);
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      log(`failed — ${reason}`);
      this.store.debugLog('info', 'popup', `error — LoopBoard: template auto-sync failed — ${reason}`);
      void vscode.window.showErrorMessage(`LoopBoard: template auto-sync failed — ${reason}`);
    }
  }

  async autoMigrateSettings(): Promise<void> {
    const log = (detail: string) => this.store.debugLog('info', 'settings-automigrate', detail);
    try {
      const declared = formKeys(this.settingsManifest());
      if (declared.length === 0) return log('skipped - could not read the configuration manifest, nothing written');
      const plan = buildMigrationPlan(declared, this.collectSettingValues(declared));
      const enabled = this.config().autoMigrateSettings;
      const writes = decideAutoMigrate(plan, enabled);
      if (writes.length === 0) {
        const left = `${plan.conflicts} conflict(s), ${plan.sweeps} blind removal(s) left for Migrate Config`;
        return log(enabled ? `skipped - nothing to migrate (${left})` : `skipped - setting off (${plan.writes.length} change(s) pending)`);
      }
      const failures = await this.applyMigrationWrites(plan, writes);
      await this.postSettings();
      if (failures.length > 0) throw new Error(`${writes.length - failures.length} of ${writes.length} change(s) applied; ${failures.join('; ')}`);
      log(`applied - ${writes.length} change(s)`);
      const message =
        `LoopBoard: migrated ${writes.length} outdated setting change(s) in your user settings.` +
        (plan.conflicts > 0 ? ` ${plan.conflicts} conflict(s) wait in Migrate Config.` : '');
      this.store.debugLog('info', 'popup', `info - ${message}`);
      void vscode.window.showInformationMessage(message);
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      log(`failed - ${reason}`);
      this.store.debugLog('info', 'popup', `error - LoopBoard: settings auto-migration failed - ${reason}`);
      void vscode.window.showErrorMessage(`LoopBoard: settings auto-migration failed - ${reason}`);
    }
  }

  async maybeShowGettingStarted(): Promise<void> {
    if (this.globalState.get<boolean>(GETTING_STARTED_DISMISSED_KEY)) return;
    this.store.debugLog('info', 'popup', 'info — LoopBoard: new here? Check out the Getting Started guide.');
    const choice = await vscode.window.showInformationMessage(
      'LoopBoard: new here? Check out the Getting Started guide.',
      'Open Getting Started',
      'Show never again'
    );
    this.store.debugLog('info', 'popup-choice', `getting-started -> ${choice ?? 'dismissed'}`);
    if (choice === 'Open Getting Started') {
      void vscode.env.openExternal(vscode.Uri.parse(HELP_URL));
    } else if (choice === 'Show never again') {
      void this.globalState.update(GETTING_STARTED_DISMISSED_KEY, true);
    }
  }


  async maybeShowWhatsNew(): Promise<void> {
    const log = (detail: string) => this.store.debugLog('info', 'whats-new', detail);
    const current = vscode.extensions.getExtension(EXTENSION_ID)?.packageJSON?.version;
    if (typeof current !== 'string') return log('skipped — running version unknown');
    const lastSeen = this.globalState.get<unknown>(WHATS_NEW_LAST_SEEN_KEY);
    const settingOn = vscode.workspace.getConfiguration('loopBoard').get<boolean>('showWhatsNew', true);
    const decision = decideWhatsNew(lastSeen, current, settingOn);
    let recordError: string | undefined;
    if (decision.record) {
      try {
        await this.globalState.update(WHATS_NEW_LAST_SEEN_KEY, current);
      } catch (err) {
        recordError = err instanceof Error ? err.message : String(err);
      }
    }
    if (decision.show && decision.url) {
      this.openWhatsNew({ previous: String(lastSeen), current, url: decision.url });
    }
    log(describeWhatsNew(decision, recordError));
  }

  showWhatsNew(source: WhatsNewSource): void {
    const raw = vscode.extensions.getExtension(EXTENSION_ID)?.packageJSON?.version;
    const current = typeof raw === 'string' ? raw : undefined;
    const url = currentReleaseUrl(current);
    this.openWhatsNew({ current, url });
    this.store.debugLog('info', 'whats-new-open', describeWhatsNewOnDemand(source, current, url));
  }

  private openWhatsNew(info: { previous?: string; current?: string; url: string }): void {
    this.whatsNew = info;
    const panel = WhatsNewPanel.show(this.extensionUri);
    panel.onMessage((msg) => void this.onWhatsNewMessage(msg));
    this.postWhatsNew();
  }

  private postWhatsNew(): void {
    const info = this.whatsNew;
    if (!info) return;
    const showAgain = vscode.workspace.getConfiguration('loopBoard').get<boolean>('showWhatsNew', true);
    WhatsNewPanel.current?.post({
      type: 'whatsNew', previous: info.previous, current: info.current, url: info.url,
      list: info.url === RELEASES_URL, dontShowAgain: !showAgain,
    });
  }

  private async onWhatsNewMessage(msg: any): Promise<void> {
    if (!msg || typeof msg.type !== 'string') return;
    this.store.debugLog('verbose', 'dispatch', `whats-new ${msg.type}`);
    const info = this.whatsNew;
    switch (msg.type) {
      case 'whatsNewReady':
        return this.postWhatsNew();
      case 'whatsNewOpen': {
        if (!info) return;
        const link = (outcome: string) => this.store.debugLog('info', 'whats-new-link', `${info.url} — ${outcome}`);
        void vscode.env.openExternal(vscode.Uri.parse(info.url)).then(
          (opened) => link(opened ? 'opened' : 'not opened (no handler took it)'),
          (err) => link(`failed — ${err instanceof Error ? err.message : String(err)}`)
        );
        return;
      }
      case 'whatsNewOptOut': {
        const optOut = msg.optOut === true;
        try {
          await vscode.workspace.getConfiguration().update(
            'loopBoard.showWhatsNew', optOut ? false : undefined, vscode.ConfigurationTarget.Global
          );
          this.store.debugLog('info', 'whats-new-optout', optOut
            ? 'ticked — loopBoard.showWhatsNew set to false (Global)'
            : 'unticked — loopBoard.showWhatsNew reset to its default (on)');
        } catch (err) {
          const reason = err instanceof Error ? err.message : String(err);
          this.store.debugLog('info', 'whats-new-optout', `failed — ${reason}`);
          WhatsNewPanel.current?.post({ type: 'whatsNewError', reason, dontShowAgain: !optOut });
        }
        return;
      }
      case 'openSettings':
        return this.openSettings();
    }
  }


  private async countLoveAccept(): Promise<void> {
    const count = loveCount(this.globalState.get<unknown>(LOVE_COUNT_KEY)) + 1;
    let countError: string | undefined;
    try {
      await this.globalState.update(LOVE_COUNT_KEY, count);
    } catch (err) {
      countError = err instanceof Error ? err.message : String(err);
    }
    const decision = decideLove(count, parseLoveState(this.globalState.get<unknown>(LOVE_STATE_KEY)));
    this.store.debugLog('info', 'love', describeLove(count, decision, countError));
  }

  showLove(): void {
    this.loveOnDemand = true;
    this.store.debugLog('info', 'love-open', describeLoveOpen());
    void vscode.commands.executeCommand(`${SidebarProvider.viewId}.focus`);
    void (this.lastBoard ? this.postBoard() : this.refresh('love-open'));
  }

  private async onLoveChoice(choice: unknown): Promise<void> {
    const count = loveCount(this.globalState.get<unknown>(LOVE_COUNT_KEY));
    const state = parseLoveState(this.globalState.get<unknown>(LOVE_STATE_KEY));
    const plan = planLoveChoice(loveCardOf(count, state, this.loveOnDemand), state, choice, count);
    let writeError: string | undefined;
    if (plan.write) {
      try {
        await this.globalState.update(LOVE_STATE_KEY, serializeLoveState(plan.write));
      } catch (err) {
        writeError = err instanceof Error ? err.message : String(err);
      }
    }
    if (plan.hide) this.loveOnDemand = false;
    this.store.debugLog('info', 'love-choice', describeLoveChoice(plan, writeError));
    const url = plan.url;
    if (url) {
      const link = (outcome: { opened: boolean } | { error: string }) =>
        this.store.debugLog('info', 'love-link', describeLoveLink(url, outcome));
      void vscode.env.openExternal(vscode.Uri.parse(url)).then(
        (opened) => link({ opened }),
        (err) => link({ error: err instanceof Error ? err.message : String(err) })
      );
    }
    if (plan.write || plan.hide) await this.postBoard();
  }

  async onCreateFiles(): Promise<void> {
    const { todoText, loopText } = await this.readTemplates();
    const { created, error } = await this.store.createInitialFiles(todoText, loopText);
    if (created) {
      this.store.debugLog('info', 'popup', 'info — LoopBoard: initialized .loopboard/ (TODO.md, LOOP.md, tasks/).');
      void vscode.window.showInformationMessage('LoopBoard: initialized .loopboard/ (TODO.md, LOOP.md, tasks/).');
      return this.refresh();
    }
    if (error) {
      this.store.debugLog('info', 'popup', `error — LoopBoard: could not initialize .loopboard/ — ${error}`);
      void vscode.window.showErrorMessage(`LoopBoard: could not initialize .loopboard/ — ${error}`);
      return this.refresh();
    }
    return this.onSyncTemplates('Workspace already has .loopboard/ files — migrate them to the current format?');
  }

  private async onSyncTemplates(confirmPrompt: string): Promise<void> {
    const { todoText, loopText } = await this.readTemplates();
    const preview = await this.store.previewSync(todoText, loopText);
    if (preview.upToDate) {
      this.store.debugLog('info', 'popup', 'info — LoopBoard: TODO.md and LOOP.md already match the current templates.');
      void vscode.window.showInformationMessage('LoopBoard: TODO.md and LOOP.md already match the current templates.');
      return this.refresh();
    }
    this.store.debugLog('info', 'popup', `confirm — ${confirmPrompt}`);
    const choice = await vscode.window.showWarningMessage(
      `${confirmPrompt}\n\n${preview.summary.join('\n')}`,
      { modal: true },
      'Sync'
    );
    this.store.debugLog('info', 'popup-choice', `sync-templates -> ${choice ?? 'cancelled'}`);
    if (choice !== 'Sync') return;
    const outcome = await this.store.syncTemplates(todoText, loopText);
    if (outcome.status === 'applied') {
      this.store.debugLog('info', 'popup', 'info — LoopBoard: synced .loopboard/ to the current templates.');
      void vscode.window.showInformationMessage('LoopBoard: synced .loopboard/ to the current templates.');
    } else {
      this.store.debugLog('info', 'popup', `error — LoopBoard: sync failed — ${outcome.message ?? outcome.status}`);
      void vscode.window.showErrorMessage(`LoopBoard: sync failed — ${outcome.message ?? outcome.status}`);
    }
    return this.refresh();
  }

  private async onCreateDraft(msg: any): Promise<void> {
    const text = String(msg.text ?? '').trim();
    const title = canonicalLine(String(msg.title ?? ''));
    let outcome: DraftOutcome;
    try {
      outcome = text || title ? await this.store.createDraft(text, today(), this.draftRouting(msg), title) : { status: 'error', message: 'The draft has no text.' };
    } catch (e) {
      outcome = { status: 'error', message: e instanceof Error ? e.message : String(e) };
    }
    if (outcome.status === 'applied') {
      if (outcome.id && Array.isArray(msg.attachments) && msg.attachments.length) await this.linkDraftAttachments(outcome.id, msg.attachments);
      this.toast('info', 'Draft saved. The loop will groom it into a story.');
    } else {
      this.warnRefused('createDraft', outcome);
    }
    this.store.debugLog('verbose', 'draft-result', `${outcome.id ?? '-'} -> ${outcome.status}${outcome.message ? ` (${outcome.message})` : ''}`);
    BoardPanel.current?.post({ type: 'draftResult', status: outcome.status, message: outcome.message });
    return this.refresh();
  }

  private async linkDraftAttachments(draftId: string, attachments: unknown[]): Promise<void> {
    try {
      const cfg = this.config();
      const staged: { token: string; name: string; path: string }[] = [];
      const removedTokens: string[] = [];
      for (const a of attachments as { filename?: unknown; dataBase64?: unknown; token?: unknown }[]) {
        const filename = String(a?.filename ?? '');
        if (!filename || typeof a?.dataBase64 !== 'string') continue;
        const result = await this.store.stageAttachment(draftId, filename, base64ToBytes(a.dataBase64), cfg.maxAttachmentSizeMB * 1024 * 1024, false);
        if (result.status === 'error') {
          this.toast('warning', result.message ?? 'Could not attach that file.', draftId);
          const token = String(a?.token ?? '');
          if (token) removedTokens.push(token);
        } else if (result.path) staged.push({ token: String(a?.token ?? ''), name: result.path.split('/').pop() ?? filename, path: result.path });
      }
      const links = await this.store.resolvePendingLinks(draftId, staged, removedTokens);
      this.warnRefused('links', links, draftId);
    } catch (e) {
      this.toast('warning', `The draft is saved, but its files could not be staged: ${e instanceof Error ? e.message : String(e)}`, draftId);
    }
  }

  private warnRefused(action: BoardAction, outcome: { status: string; message?: string }, taskId?: string, tab?: string): void {
    const text = actionRefusalToast(action, outcome.status, outcome.message, tab);
    if (text) this.toast('warning', text, taskId);
  }

  private async onPatch(patch: FieldPatch, reqId?: string): Promise<void> {
    const outcome = await this.store.applyFieldPatch(patch);
    const text = refusalToast(outcome.status, patch.field);
    if (text) this.toast('warning', text, patch.taskId, undefined, outcome.status === 'conflict' ? 'sameFieldConflict' : undefined);
    this.store.debugLog('verbose', 'patch-result', `${patch.taskId} ${patch.field} #${reqId ?? '-'} -> ${outcome.status}`);
    BoardPanel.current?.post({ type: 'patchResult', reqId, status: outcome.status, taskId: patch.taskId });
    return this.refresh();
  }

  private async onTagColor(tag: string, color: string, base: string): Promise<void> {
    const outcome = await this.store.setTagColor(tag, color, base);
    const text = tagColorToast(outcome.status);
    if (text) this.toast('warning', text, undefined, undefined, outcome.status === 'conflict' ? 'sameFieldConflict' : undefined);
    return this.refresh('tag-color');
  }

  private async onGate(taskId: string, action: string): Promise<void> {
    this.store.debugLog('info', 'gate-request', `${action} ${taskId}`);
    if (action === 'promote') {
      if (await this.confirmPromote(taskId)) {
        this.disarmPromote(taskId, 'left-click promote');
        const r = await this.store.promote(taskId, today());
        if (r.status === 'applied') this.toast('success', 'Promoted to Backlog', undefined, 'check');
        else this.warnRefused('promote', r, taskId);
      } else {
        this.store.debugLog('info', 'gate-cancelled', `promote ${taskId}`);
      }
    } else if (action === 'accept') {
      const r = await this.store.acceptToDone(taskId, today());
      if (r.status === 'applied') {
        this.toast('success', 'Accepted — archived to DONE.md', undefined, 'check');
        await this.countLoveAccept();
      } else this.warnRefused('accept', r, taskId);
    } else if (action === 'demote') {
      const r = await this.store.demote(taskId, today());
      if (r.status === 'applied') this.toast('success', 'Demoted to New', undefined, 'check');
      else this.warnRefused('demote', r, taskId);
    } else if (action === 'delete') {
      if (!(await this.confirmDelete(taskId, false))) { this.store.debugLog('info', 'gate-cancelled', `delete ${taskId}`); return; }
      const r = await this.store.deleteTask(taskId);
      this.warnRefused('delete', r, taskId);
    } else if (action === 'deleteDone') {
      if (!(await this.confirmDelete(taskId, true))) { this.store.debugLog('info', 'gate-cancelled', `deleteDone ${taskId}`); return; }
      const r = await this.store.deleteDone(taskId);
      if (r.status === 'notfound') this.toast('warning', 'That task no longer exists on disk — the board was refreshed.', taskId);
    }
    return this.refresh();
  }

  private async onReorder(taskId: string, phase: string, beforeId: string | null): Promise<void> {
    this.store.debugLog('info', 'reorder-request', `${taskId} before ${beforeId ?? 'end'} in ${phase}`);
    const r = await this.store.reorder(taskId, phase, beforeId);
    this.warnRefused('reorder', r, taskId, phase === 'new' ? 'New' : 'Backlog');
    return this.refresh();
  }

  private async onArmPromote(taskId: string): Promise<void> {
    const task = this.lastBoard?.tasks.find((t) => t.id === taskId);
    if (!task || task.phase !== 'new') {
      this.store.debugLog('info', 'auto-promote-arm', `${taskId} refused — ${task ? `phase ${task.phase}` : 'not on the board'}`);
    } else if (!this.autoPromoteArms.has(taskId)) {
      this.autoPromoteArms.set(taskId, createArm(Date.now()));
      this.store.debugLog('info', 'auto-promote-arm', `${taskId}${task.isDraft ? ' (draft — held until groomed)' : ''}`);
    }
    return this.refresh('auto-promote-arm');
  }

  private disarmPromote(taskId: string, cause: string): void {
    if (!this.autoPromoteArms.delete(taskId)) return;
    this.clearAutoPromoteTimer(taskId);
    this.store.debugLog('info', 'auto-promote-disarm', `${taskId} — ${cause}`);
  }

  private clearAutoPromoteTimer(taskId: string): void {
    const timer = this.autoPromoteTimers.get(taskId);
    if (timer !== undefined) clearTimeout(timer);
    this.autoPromoteTimers.delete(taskId);
  }

  private evaluateAutoPromotes(board: Board): void {
    if (this.autoPromoteArms.size === 0) return;
    const now = Date.now();
    for (const [id, arm] of [...this.autoPromoteArms]) {
      if (this.autoPromoteFiring.has(id)) continue;
      const task = board.tasks.find((t) => t.id === id);
      const { decision, arm: next } = evaluateArm(arm, task, now);
      this.clearAutoPromoteTimer(id);
      if (decision.kind === 'drop') {
        this.autoPromoteArms.delete(id);
        this.store.debugLog('info', 'auto-promote-drop', `${id} — ${task ? `left New (now ${task.phase})` : 'no longer on the board'}`);
      } else if (decision.kind === 'hold') {
        this.autoPromoteArms.set(id, next);
        this.store.debugLog('verbose', 'auto-promote-hold', `${id} ${decision.reason} — ${decision.detail}`);
        if (decision.wakeAt !== undefined) {
          this.autoPromoteTimers.set(id, setTimeout(() => {
            this.autoPromoteTimers.delete(id);
            void this.refresh('auto-promote-settle');
          }, Math.max(0, decision.wakeAt - now)));
        }
      } else if (task) {
        this.autoPromoteArms.set(id, next);
        void this.fireAutoPromote(id, task.title);
      }
    }
  }

  private async fireAutoPromote(taskId: string, title: string): Promise<void> {
    this.autoPromoteFiring.add(taskId);
    try {
      const r = await this.store.promote(taskId, today(), true);
      if (r.status === 'applied') {
        this.autoPromoteArms.delete(taskId);
        this.store.debugLog('info', 'auto-promote-fire', `${taskId} -> backlog`);
        this.toast('success', `Auto-promoted "${title}" to Backlog`, taskId, 'check');
      } else if (r.status === 'notfound') {
        this.autoPromoteArms.delete(taskId);
        this.store.debugLog('info', 'auto-promote-drop', `${taskId} — no longer on disk`);
      } else if (r.message) {
        const arm = this.autoPromoteArms.get(taskId);
        if (arm) this.autoPromoteArms.set(taskId, { ...arm, fingerprint: null });
        this.store.debugLog('info', 'auto-promote-refused', `${taskId}: the index write was refused, ${r.message} Nothing was written; arm kept`);
      } else {
        const arm = this.autoPromoteArms.get(taskId);
        if (arm) this.autoPromoteArms.set(taskId, { ...arm, fingerprint: null });
        this.store.debugLog('info', 'auto-promote-refused', `${taskId} — the re-read entry is no longer ready; arm kept`);
      }
    } finally {
      this.autoPromoteFiring.delete(taskId);
    }
    return this.refresh('auto-promote');
  }

  private async confirmPromote(taskId: string): Promise<boolean> {
    const task = this.lastBoard?.tasks.find((t) => t.id === taskId);
    if (!task || task.questions.length === 0) return true;
    const hasUnanswered = task.questions.some((q) => q.answer.trim().length === 0);
    const message = hasUnanswered
      ? 'This story has unanswered questions — promote anyway?'
      : "These answers haven't been folded into the story yet — promote anyway?";
    const detail = hasUnanswered
      ? undefined
      : 'The groomer loop still owes this story a re-groom: it will incorporate the answers into the description and clear the questions. Promoting now hands a worker a description that does not yet contain your decisions.';
    this.store.debugLog('info', 'popup', `confirm — ${message} (${taskId})`);
    const choice = await vscode.window.showWarningMessage(
      message,
      { modal: true, detail },
      'Promote anyway'
    );
    const accepted = choice === 'Promote anyway';
    const which = hasUnanswered ? 'unanswered' : 'regroom-pending';
    this.store.debugLog('info', 'popup-choice', `confirm-promote ${which} ${taskId} -> ${accepted ? 'accepted' : 'cancelled'}`);
    return accepted;
  }

  private async confirmDelete(taskId: string, isDone: boolean): Promise<boolean> {
    const task = isDone ? undefined : this.lastBoard?.tasks.find((t) => t.id === taskId);
    const entry = isDone ? this.lastBoard?.done.find((t) => t.id === taskId) : task;
    const title = (entry?.title ?? taskId).replace(/^\[x\]\s*/, '');
    let detail: string;
    if (isDone) {
      detail = 'This permanently removes the accepted-history entry from DONE.md (the task file is kept). This cannot be undone.';
    } else if (task?.phase === 'inprogress') {
      detail = 'A loop may be actively working this task. This permanently deletes the task and its task file. This cannot be undone.';
    } else {
      detail = 'This permanently deletes the task and its task file. This cannot be undone.';
    }
    this.store.debugLog('info', 'popup', `confirm — Delete "${title}"? (${taskId})`);
    const choice = await vscode.window.showWarningMessage(`Delete “${title}”?`, { modal: true, detail }, 'Delete');
    const accepted = choice === 'Delete';
    this.store.debugLog('info', 'popup-choice', `confirm-delete ${taskId} -> ${accepted ? 'accepted' : 'cancelled'}`);
    return accepted;
  }
}
