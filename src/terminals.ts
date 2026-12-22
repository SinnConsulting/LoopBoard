import * as vscode from 'vscode';
import { LoopId, LOOPS, OrchestratorConfig, ResolvedModel, TaskDefaults, isLoopId, isValidModelString, isNarrowed } from './model';
import { LoopStatus } from './view';
import { MODELS_FILE, buildLoopCommand, buildClaudeBase, isValidPermissionMode, isValidLoopInterval, revealStep } from './loop';
import { sessionSuffix, spawnSessionName } from './context';
import {
  RoleLoopsParse, RoleLoopEntry, roleLoopEntries, roleEntry, isStartable, terminalNameOf, pickLoopTerminal, resolveRoleLoop,
  buildRoleLoopLine, describeRoleProblem, quoteForLog,
} from './roleloops';

const BOOT_DELAY_MS = 3500;
const SUBMIT_DELAY_MS = 1500;

export interface LoopSpawnConfig {
  permissionMode: string;
  interval: number | string;
  orchestrator: OrchestratorConfig;
  models: ResolvedModel[];
  defaults: TaskDefaults;
  env: Record<string, string>;
}

interface SpawnLine {
  text: string;
  submit: boolean;
}

export class TerminalManager {
  private changeEmitter = new vscode.EventEmitter<void>();
  readonly onDidChangeStatus = this.changeEmitter.event;
  private disposables: vscode.Disposable[] = [];
  private revealedLoop: LoopId | undefined;
  private spawnNames = new Map<LoopId, string>();
  private owned = new Map<LoopId, vscode.Terminal>();
  private starting = new Set<LoopId>();

  constructor(
    private getCwd: () => vscode.Uri,
    private getProject: () => string,
    private getLoopText: () => string,
    private getConfig: () => LoopSpawnConfig,
    private getRoleLoops: () => RoleLoopsParse,
    private writeModels: (models: readonly ResolvedModel[]) => Promise<string | undefined>,
    private log: (level: 'info' | 'verbose', event: string, detail?: string) => void = () => {}
  ) {
    this.disposables.push(
      vscode.window.onDidOpenTerminal(() => this.changeEmitter.fire()),
      vscode.window.onDidCloseTerminal((closed) => {
        for (const [loop, t] of this.owned) if (t === closed) this.owned.delete(loop);
        this.changeEmitter.fire();
      }),
      vscode.window.onDidChangeActiveTerminal((active) => {
        if (this.revealedLoop !== undefined && active !== this.find(this.revealedLoop)) {
          this.revealedLoop = undefined;
        }
      })
    );
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
    this.changeEmitter.dispose();
  }

  private entries(): RoleLoopEntry[] {
    return roleLoopEntries(this.getRoleLoops());
  }

  private find(loop: LoopId): vscode.Terminal | undefined {
    const terminal = pickLoopTerminal(loop, this.entries(), vscode.window.terminals, this.owned);
    if (terminal && this.owned.get(loop) !== terminal) {
      this.owned.set(loop, terminal);
      this.log('info', 'loop-adopt', `${loop} -> took the open terminal ${quoteForLog(terminal.name)} by its name`);
    }
    return terminal;
  }

  canSpawn(loop: LoopId): boolean {
    return isLoopId(loop) || isStartable(roleEntry(loop, this.entries()));
  }

  status(): LoopStatus[] {
    const cfg = this.getConfig();
    const rows: LoopStatus[] = LOOPS.map((l) => ({
      id: l.id,
      name: l.label,
      running: !!this.find(l.id),
      hint: `${cfg.orchestrator.model} · ${cfg.orchestrator.effort}`,
    }));
    const parse = this.getRoleLoops();
    if (!parse.ok) {
      rows.push({ id: '', name: 'LOOP.json', running: false, hint: '', role: true, problem: `LOOP.json: ${parse.error}`, hasState: false });
      return rows;
    }
    for (const e of parse.entries) {
      const r = resolveRoleLoop(e, cfg.orchestrator);
      rows.push({
        id: e.validId ? e.id : '',
        name: e.label,
        running: e.validId ? !!this.find(e.id) : false,
        hint: `${r.model} · ${r.effort}`,
        role: true,
        problem: e.problems.length ? describeRoleProblem(e) : undefined,
        hasState: e.state !== undefined,
      });
    }
    return rows;
  }

  reveal(loop: LoopId, preserveFocus = false): void {
    const terminal = this.find(loop);
    if (!terminal) return;
    if (revealStep(this.revealedLoop, loop) === 'togglePanel') {
      vscode.commands.executeCommand('workbench.action.togglePanel');
      this.log('info', 'loop-reveal', `${loop} -> toggle panel`);
    } else {
      terminal.show(preserveFocus);
      this.log('info', 'loop-reveal', `${loop} -> show`);
    }
    this.revealedLoop = loop;
  }

  spawn(loop: LoopId, preserveFocus = false): void {
    if (this.showRunning(loop, preserveFocus)) return;
    if (this.starting.has(loop)) {
      this.log('info', 'loop-spawn', `${loop} -> already starting, no second terminal`);
      return;
    }
    const cfg = this.getConfig();
    if (!isLoopId(loop)) {
      this.open(loop, cfg, preserveFocus);
      return;
    }
    if (!this.hasValidModel(loop, cfg)) return;
    this.starting.add(loop);
    void this.startOrchestrator(loop, cfg, preserveFocus).finally(() => this.starting.delete(loop));
  }

  private showRunning(loop: LoopId, preserveFocus: boolean): boolean {
    const existing = this.find(loop);
    if (!existing) return false;
    existing.show(preserveFocus);
    this.revealedLoop = loop;
    this.log('info', 'loop-spawn', `${loop} -> already running (revealed)`);
    return true;
  }

  private async startOrchestrator(loop: LoopId, cfg: LoopSpawnConfig, preserveFocus: boolean): Promise<void> {
    const failure = await this.writeModels(cfg.models);
    if (failure !== undefined) {
      this.log('info', 'models-file', `${loop} -> not written (${failure}), start aborted`);
      vscode.window.showWarningMessage(`LoopBoard: ${MODELS_FILE} could not be written (${failure}), so the loop was not started.`);
      return;
    }
    if (this.showRunning(loop, preserveFocus)) return;
    this.open(loop, cfg, preserveFocus);
  }

  private open(loop: LoopId, cfg: LoopSpawnConfig, preserveFocus: boolean): void {
    const name = spawnSessionName(loop, this.getProject(), sessionSuffix(Math.random()));
    const line = isLoopId(loop) ? this.orchestratorLine(loop, cfg, name) : this.roleLine(loop, cfg, name);
    if (!line) return;
    const env = Object.keys(cfg.env).length ? cfg.env : undefined;
    const terminal = vscode.window.createTerminal({ name: terminalNameOf(loop, this.entries()), cwd: this.getCwd(), env });
    this.owned.set(loop, terminal);
    terminal.show(preserveFocus);
    this.revealedLoop = loop;
    this.spawnNames.set(loop, name);
    terminal.sendText(line.text);
    if (line.submit) {
      setTimeout(() => {
        if (this.find(loop) === terminal) terminal.sendText('', true);
      }, BOOT_DELAY_MS);
    }
    this.changeEmitter.fire();
  }

  private warnPermissionMode(loop: LoopId, cfg: LoopSpawnConfig): void {
    if (isValidPermissionMode(cfg.permissionMode)) return;
    this.log('info', 'loop-spawn', `${loop} -> invalid permissionMode "${cfg.permissionMode}"`);
    vscode.window.showWarningMessage(`LoopBoard: invalid loopBoard.permissionMode "${cfg.permissionMode}", using "auto".`);
  }

  private hasValidModel(loop: LoopId, cfg: LoopSpawnConfig): boolean {
    const modelString = cfg.orchestrator.model;
    if (isValidModelString(modelString)) return true;
    this.log('info', 'loop-spawn', `${loop} -> aborted (invalid --model "${modelString}")`);
    vscode.window.showWarningMessage(`LoopBoard: the configured orchestrator --model is invalid, so the loop was not started.`);
    return false;
  }

  private orchestratorLine(loop: LoopId, cfg: LoopSpawnConfig, name: string): SpawnLine {
    const modelString = cfg.orchestrator.model;
    const enabled = cfg.models.filter((m) => m.enabled);
    this.warnPermissionMode(loop, cfg);
    if (!isValidLoopInterval(cfg.interval)) {
      this.log('info', 'loop-spawn', `${loop} -> invalid loopInterval "${cfg.interval}"`);
      vscode.window.showWarningMessage(`LoopBoard: invalid loopBoard.loopInterval "${cfg.interval}", using 1 minute.`);
    }
    const cmd = buildLoopCommand(this.getLoopText(), cfg.interval, {
      groomConcurrency: cfg.orchestrator.groomConcurrency,
      models: enabled,
      defaults: cfg.defaults,
    });
    const base = buildClaudeBase(cfg.permissionMode, modelString, name, cfg.orchestrator.effort);
    const d = cfg.defaults;
    const models = enabled.map((m) => `${m.id}${isNarrowed(m) ? ` ${m.minEffort}-${m.maxEffort}` : ''}`);
    const envNote = Object.entries(cfg.env).map(([k, v]) => `${k}=${v}`).join(' ');
    this.log(
      'info',
      'loop-spawn',
      `${loop} -> --name ${name} --model ${modelString} (effort ${cfg.orchestrator.effort}, groom cap ${cfg.orchestrator.groomConcurrency}, ` +
        `task models ${models.join(',') || 'none'}, defaults groomer ${d.groomer}/${d.groomerEffort} ` +
        `worker ${d.worker}/${d.workerEffort} reviewer ${d.reviewer}/${d.reviewerEffort}${envNote ? `, env ${envNote}` : ''})`
    );
    if (cmd) return { text: `${base} '${cmd.replace(/'/g, `'\\''`)}'`, submit: true };
    this.log('info', 'loop-spawn', `${loop} -> no loop instructions found, starting without a loop`);
    vscode.window.showWarningMessage('LoopBoard: no loop instructions found in .loopboard/LOOP.md Automation section, so claude was started without a loop.');
    return { text: base, submit: false };
  }

  private roleLine(loop: LoopId, cfg: LoopSpawnConfig, name: string): SpawnLine | undefined {
    const parse = this.getRoleLoops();
    const entry = roleEntry(loop, roleLoopEntries(parse));
    if (!isStartable(entry)) {
      const why = !parse.ok ? 'LOOP.json does not parse' : entry ? describeRoleProblem(entry) : 'not a LOOP.json entry';
      this.log('info', 'loop-spawn', `${loop} -> aborted (${why})`);
      vscode.window.showWarningMessage(`LoopBoard: the ${loop} loop is not a valid LOOP.json entry, so it was not started.`);
      return undefined;
    }
    const r = resolveRoleLoop(entry, cfg.orchestrator);
    const text = buildRoleLoopLine(cfg.permissionMode, r.model, r.effort, name, entry.command);
    if (!text) {
      this.log('info', 'loop-spawn', `${loop} -> aborted (the launch line failed its checks)`);
      vscode.window.showWarningMessage(`LoopBoard: the ${loop} loop could not be started.`);
      return undefined;
    }
    this.warnPermissionMode(loop, cfg);
    const envNote = Object.entries(cfg.env).map(([k, v]) => `${k}=${v}`).join(' ');
    this.log(
      'info',
      'loop-spawn',
      `${loop} -> terminal ${quoteForLog(terminalNameOf(loop, roleLoopEntries(parse)))} --name ${name} --model ${r.model} ` +
        `(effort ${r.effort}, command ${quoteForLog(entry.command, 320)}${envNote ? `, env ${envNote}` : ''})`
    );
    return { text, submit: true };
  }

  spawnName(loop: LoopId): string | undefined {
    return this.spawnNames.get(loop);
  }

  stop(loop: LoopId, note?: string): void {
    if (this.revealedLoop === loop) this.revealedLoop = undefined;
    this.log('info', 'loop-stop', note ? `${loop}: ${note}` : loop);
    this.find(loop)?.dispose();
  }

  recycle(loop: LoopId, preserveFocus = false, note?: string): void {
    if (!this.canSpawn(loop)) {
      this.log('info', 'loop-recycle', `${loop}: skipped, not a valid LOOP.json entry right now, its terminal is left as is`);
      return;
    }
    if (this.revealedLoop === loop) this.revealedLoop = undefined;
    this.log('info', 'loop-recycle', note ? `${loop}: ${note}` : loop);
    const existing = this.find(loop);
    if (existing) existing.dispose();
    setTimeout(() => this.spawn(loop, preserveFocus), 400);
  }

  clearSession(loop: LoopId): void {
    const terminal = this.find(loop);
    if (!terminal) return;
    this.log('info', 'loop-clear', loop);
    terminal.sendText('/clear', false);
    setTimeout(() => {
      if (this.find(loop) === terminal) terminal.sendText('', true);
    }, SUBMIT_DELAY_MS);
  }

  nudge(loop: LoopId, text: string): boolean {
    const terminal = this.find(loop);
    if (!terminal) return false;
    this.log('info', 'loop-nudge', `${loop}: ${text}`);
    terminal.sendText(text, false);
    setTimeout(() => {
      if (this.find(loop) === terminal) terminal.sendText('', true);
    }, SUBMIT_DELAY_MS);
    return true;
  }

  openTerminalNames(): string[] {
    return vscode.window.terminals.map((t) => t.name);
  }

  disposeTerminals(names: readonly string[]): number {
    let n = 0;
    for (const t of [...vscode.window.terminals]) {
      if (!names.includes(t.name)) continue;
      t.dispose();
      n++;
    }
    return n;
  }
}
