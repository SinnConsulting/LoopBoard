import * as vscode from 'vscode';
import { LoopId, isLoopId } from './model';
import {
  ContextUsage, matchesSlot, pickPointer, parseSessionPointer, parseTranscriptUsage,
  contextPercent, windowSizeFor, SessionPointer,
} from './context';
import {
  AGENT_STALE_MS, AgentEntry, MarkerCarry, MarkerEvent, agentIdFromMetaName,
  agentTranscriptName, foldAgents, parseAgentMeta, parseAgentModel, parseAgentStart, scanMarkers, SubagentRead,
} from './subagents';
import { JobCarry, NO_JOBS, UnitRead, openJobs, scanJobs } from './unitjobs';

declare const process: { env: Record<string, string | undefined> };

const TAIL_BYTES = 256 * 1024;

const AGENT_HEAD_BYTES = 64 * 1024;

const DECODER = new TextDecoder();

export interface ContextReading {
  sessionId: string;
  used: number;
  window: number;
  percent: number;
}

export type SessionStatus = Pick<SessionPointer, 'status' | 'waitingFor' | 'statusUpdatedAt'>;

export class ContextReader {
  private cache = new Map<string, { size: number; usage: ContextUsage }>();
  private transcripts = new Map<string, vscode.Uri>();
  private markers = new Map<string, { offset: number; carry: MarkerCarry; events: MarkerEvent[] }>();
  private jobs = new Map<string, { offset: number; carry: JobCarry }>();
  private agentStarts = new Map<string, number | undefined>();
  private agentModels = new Map<string, string>();
  private ignoredLogged = new Map<LoopId, { spawnName: string | undefined; ids: Set<string> }>();

  constructor(
    private getCwd: () => string,
    private getProject: () => string,
    private getSpawnName: (loop: LoopId) => string | undefined,
    private log: (level: 'info' | 'verbose', event: string, detail?: string) => void = () => {}
  ) {}

  private claudeDir(): vscode.Uri | undefined {
    const override = process.env.CLAUDE_CONFIG_DIR;
    if (override) return vscode.Uri.file(override);
    const home = process.env.HOME || process.env.USERPROFILE;
    return home ? vscode.Uri.joinPath(vscode.Uri.file(home), '.claude') : undefined;
  }

  private async findSession(loop: LoopId, dir: vscode.Uri): Promise<SessionPointer | undefined> {
    const sessionsDir = vscode.Uri.joinPath(dir, 'sessions');
    let entries: [string, vscode.FileType][];
    try {
      entries = await vscode.workspace.fs.readDirectory(sessionsDir);
    } catch {
      return undefined;
    }
    const matches: SessionPointer[] = [];
    for (const [name, type] of entries) {
      if (type !== vscode.FileType.File || !name.endsWith('.json')) continue;
      let text: string;
      try {
        text = DECODER.decode(await vscode.workspace.fs.readFile(vscode.Uri.joinPath(sessionsDir, name)));
      } catch {
        continue;
      }
      const pointer = parseSessionPointer(text, true);
      if (pointer && matchesSlot(pointer, this.getCwd(), loop, this.getProject())) matches.push(pointer);
    }
    const spawnName = this.getSpawnName(loop);
    const { pointer, foreign } = pickPointer(matches, spawnName);
    let logged = this.ignoredLogged.get(loop);
    if (!logged || logged.spawnName !== spawnName) {
      logged = { spawnName, ids: new Set<string>() };
      this.ignoredLogged.set(loop, logged);
    }
    for (const p of foreign) {
      if (logged.ids.has(p.sessionId)) continue;
      logged.ids.add(p.sessionId);
      this.log('info', 'context-ignore', `${loop} session ${p.sessionId} (${p.name}) is not this spawn (${spawnName}), not measured`);
    }
    if (matches.length - foreign.length > 1) {
      this.log('verbose', 'context-read', `${loop} -> ${matches.length - foreign.length} session files match; using the newest`);
    }
    return pointer;
  }

  private async findTranscript(dir: vscode.Uri, sessionId: string): Promise<vscode.Uri | undefined> {
    const cached = this.transcripts.get(sessionId);
    if (cached) return cached;
    const projects = vscode.Uri.joinPath(dir, 'projects');
    let entries: [string, vscode.FileType][];
    try {
      entries = await vscode.workspace.fs.readDirectory(projects);
    } catch {
      return undefined;
    }
    for (const [name, type] of entries) {
      if (type !== vscode.FileType.Directory) continue;
      const candidate = vscode.Uri.joinPath(projects, name, `${sessionId}.jsonl`);
      try {
        await vscode.workspace.fs.stat(candidate);
      } catch {
        continue;
      }
      this.transcripts.set(sessionId, candidate);
      return candidate;
    }
    return undefined;
  }

  private async readUsage(dir: vscode.Uri, sessionId: string): Promise<ContextUsage | undefined> {
    const uri = await this.findTranscript(dir, sessionId);
    if (!uri) return undefined;
    let size: number;
    try {
      size = (await vscode.workspace.fs.stat(uri)).size;
    } catch {
      return undefined;
    }
    const cached = this.cache.get(sessionId);
    if (cached && cached.size === size) return cached.usage;
    let bytes: Uint8Array;
    try {
      bytes = await vscode.workspace.fs.readFile(uri);
    } catch {
      return undefined;
    }
    const whole = bytes.byteLength <= TAIL_BYTES;
    const usage = parseTranscriptUsage(DECODER.decode(whole ? bytes : bytes.slice(bytes.byteLength - TAIL_BYTES)), whole);
    if (!usage) {
      this.log('verbose', 'context-read', `${sessionId} -> no usage line in the transcript tail`);
      return undefined;
    }
    this.cache.set(sessionId, { size, usage });
    return usage;
  }

  async read(loop: LoopId, modelString: string): Promise<ContextReading | undefined> {
    const dir = this.claudeDir();
    if (!dir) return undefined;
    const sessionId = (await this.findSession(loop, dir))?.sessionId;
    if (!sessionId) return undefined;
    const usage = await this.readUsage(dir, sessionId);
    if (!usage) return undefined;
    const window = windowSizeFor(modelString, usage.model);
    const percent = contextPercent(usage.used, window);
    this.log('verbose', 'context-read', `${loop} ${usage.used}/${window} (${percent}%) session ${sessionId}`);
    return { sessionId, used: usage.used, window, percent };
  }

  async readStatus(loop: LoopId): Promise<SessionStatus | undefined> {
    const dir = this.claudeDir();
    if (!dir) return undefined;
    const pointer = await this.findSession(loop, dir);
    return pointer && { status: pointer.status, waitingFor: pointer.waitingFor, statusUpdatedAt: pointer.statusUpdatedAt };
  }

  async readJobs(loop: LoopId, now: number): Promise<UnitRead | undefined> {
    const dir = this.claudeDir();
    if (!dir) return undefined;
    const sessionId = (await this.findSession(loop, dir))?.sessionId;
    if (!sessionId) return undefined;
    const uri = await this.findTranscript(dir, sessionId);
    if (!uri) return undefined;
    let state = this.jobs.get(sessionId) ?? { offset: 0, carry: NO_JOBS };
    try {
      const size = (await vscode.workspace.fs.stat(uri)).size;
      if (size < state.offset) state = { offset: 0, carry: NO_JOBS };
      if (size > state.offset) {
        const bytes = await vscode.workspace.fs.readFile(uri);
        state = { offset: bytes.byteLength, carry: scanJobs(DECODER.decode(bytes.slice(state.offset)), state.carry) };
      }
    } catch {
      return undefined;
    }
    this.jobs.set(sessionId, state);
    return { ...openJobs(state.carry, now), activityAt: state.carry.activityAt, opener: state.carry.opener };
  }

  async readSubagents(loop: LoopId, now: number): Promise<SubagentRead | undefined> {
    const dir = this.claudeDir();
    if (!dir) return undefined;
    const sessionId = (await this.findSession(loop, dir))?.sessionId;
    if (!sessionId) return undefined;
    const transcript = await this.findTranscript(dir, sessionId);
    if (!transcript) return undefined;
    const agentsDir = vscode.Uri.joinPath(transcript, '..', sessionId, 'subagents');
    let entries: [string, vscode.FileType][];
    try {
      entries = await vscode.workspace.fs.readDirectory(agentsDir);
    } catch {
      return { sessionId, rows: [] };
    }
    const metas: AgentEntry[] = [];
    for (const [name, type] of entries) {
      if (type !== vscode.FileType.File) continue;
      const id = agentIdFromMetaName(name);
      if (!id) continue;
      let meta;
      try {
        meta = parseAgentMeta(DECODER.decode(await vscode.workspace.fs.readFile(vscode.Uri.joinPath(agentsDir, name))));
      } catch {
        continue;
      }
      if (!meta) continue;
      let mtime: number;
      try {
        mtime = (await vscode.workspace.fs.stat(vscode.Uri.joinPath(agentsDir, agentTranscriptName(id)))).mtime;
      } catch {
        continue;
      }
      metas.push({ ...meta, id, mtime, startedAt: this.agentStarts.get(id) });
    }
    if (metas.length === 0) return { sessionId, rows: [] };
    const known = metas.flatMap((m) => [m.id, m.toolUseId]);
    const events = await this.readMarkers(transcript, sessionId, known);
    if (!events) return undefined;
    const { rows, stale } = foldAgents(metas, events, now);
    for (const id of stale) {
      this.log('verbose', 'agents-stale', `${loop} agent ${id}: silent for over ${Math.round(AGENT_STALE_MS / 60000)}m (no finish marker, dropped for silence; a held restart may now fire)`);
    }
    for (const row of rows) {
      if (row.startedAt === undefined) row.startedAt = await this.readAgentStart(agentsDir, row.id);
      if (isLoopId(loop)) row.observedModel = await this.readAgentModel(agentsDir, row.id);
    }
    return { sessionId, rows };
  }

  private async readMarkers(uri: vscode.Uri, sessionId: string, known: readonly string[]): Promise<MarkerEvent[] | undefined> {
    let state = this.markers.get(sessionId);
    if (!state) {
      state = { offset: 0, carry: { partial: '', seen: [] }, events: [] };
      this.markers.set(sessionId, state);
    }
    let size: number;
    try {
      size = (await vscode.workspace.fs.stat(uri)).size;
    } catch {
      return undefined;
    }
    if (size === state.offset) return state.events;
    if (size < state.offset) {
      state.offset = 0;
      state.carry = { partial: '', seen: [] };
      state.events = [];
    }
    let bytes: Uint8Array;
    try {
      bytes = await vscode.workspace.fs.readFile(uri);
    } catch {
      return undefined;
    }
    const scan = scanMarkers(DECODER.decode(state.offset > 0 ? bytes.slice(state.offset) : bytes), known, state.carry);
    state.offset = bytes.byteLength;
    state.carry = scan.carry;
    if (scan.events.length) state.events = state.events.concat(scan.events);
    return state.events;
  }

  private async readAgentStart(agentsDir: vscode.Uri, id: string): Promise<number | undefined> {
    if (this.agentStarts.has(id)) return this.agentStarts.get(id);
    let bytes: Uint8Array;
    try {
      bytes = await vscode.workspace.fs.readFile(vscode.Uri.joinPath(agentsDir, agentTranscriptName(id)));
    } catch {
      return undefined;
    }
    const started = parseAgentStart(DECODER.decode(bytes.slice(0, AGENT_HEAD_BYTES)));
    this.agentStarts.set(id, started);
    return started;
  }

  private async readAgentModel(agentsDir: vscode.Uri, id: string): Promise<string | undefined> {
    const cached = this.agentModels.get(id);
    if (cached) return cached;
    let bytes: Uint8Array;
    try {
      bytes = await vscode.workspace.fs.readFile(vscode.Uri.joinPath(agentsDir, agentTranscriptName(id)));
    } catch {
      this.log('verbose', 'agents-read', `agent ${id}: transcript unread, model not compared`);
      return undefined;
    }
    const model = parseAgentModel(DECODER.decode(bytes));
    if (model) this.agentModels.set(id, model);
    else this.log('verbose', 'agents-read', `agent ${id}: transcript records no model yet, not compared`);
    return model;
  }
}
