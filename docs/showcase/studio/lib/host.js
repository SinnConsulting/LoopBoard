'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { ROOT } = require('../server');

const OUT = path.join(ROOT, 'out-test');
const req = (m) => require(path.join(OUT, m));
const { parseTodo, parseDone } = req('parser.js');
const { serializeTodo, serializeDone } = req('writer.js');
const { parseTaskFile, serializeTaskFile, draftIndexParts } = req('taskfile.js');
const { applyPatch, applyDetailPatch, patchTarget } = req('merge.js');
const gates = req('gates.js');
const { toWebviewBoard, describeQuestionsMark } = req('view.js');
const { buildSettingsForm, formKeys, findControl, toConfigPatch } = req('settingsform.js');
const { buildModelGrid, gridPatch } = req('settingsgrid.js');
const { buildMigrationPlan, actionWrites } = req('settingsmigrate.js');
const { describeThreshold } = req('context.js');
const { describeAgent } = req('subagents.js');
const { LOOPS, draftRoutingFor, resolveTaskDefaults, resolveOrchestrator, readModelsConfig, resolveModels } = req('model.js');
const { parseRoleLoops, roleLoopEntries, resolveRoleLoop, describeRoleProblem, describeLoopSchedule, describeLoopContext, limitZone, effectiveContextLimit, contextActionFor, WAITING_FOR_YOU } = req('roleloops.js');
const { buildRoleLoopsSection, SETTINGS_SCOPE_TEXT, SETTINGS_FOOTER_TEXT } = req('roleloopsform.js');
const { armSchedule, parseMinutes, isLoopAction } = req('schedule.js');
const { computeNudges, formatNudge } = req('nudge.js');
const { parseRegistry, serializeRegistry, registryEntries, applyTagColor } = req('tags.js');

const MANIFEST = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const WINDOW = 1000000;
const EDITOR_ONLY = new Set(['openLink', 'openSettings', 'openNativeSettings', 'roleLoopOpen', 'whatsNew', 'love', 'createFiles', 'syncTemplates']);

function emptyDetail() {
  return parseTaskFile('');
}

class Host {
  constructor(opts) {
    this.today = opts.today || '2026-09-25';
    this.files = new Map(Object.entries(opts.files || {}));
    this.todoMissing = !this.files.has('TODO.md');
    this.loops = {};
    for (const l of this.loopList()) this.loops[l.id] = { running: false, context: null, agents: [], restart: null, waiting: false };
    this.revealed = null;
    this.errors = [];
    this.settings = {};
    this.frames = {};
    this.handlers = {};
    this.log = [];
    this.fileListeners = [];
    this.stage = null;
    this.pending = new Set();
    this.nudge = '';
    this.lastTasks = undefined;
    this.autoPromote = new Set();
    this.canonicalize();
  }

  canonicalize() {
    const todo = this.read('TODO.md');
    if (todo === undefined) return;
    const doc = parseTodo(todo);
    this.files.set('TODO.md', serializeTodo(doc));
    for (const e of doc.entries) {
      const t = this.read(`tasks/${e.id}.md`);
      if (t !== undefined) this.files.set(`tasks/${e.id}.md`, serializeTaskFile(parseTaskFile(t), e.title, e.id));
    }
    const done = this.read('DONE.md');
    if (done !== undefined) this.files.set('DONE.md', serializeDone(parseDone(done)));
  }

  track(p) {
    const q = Promise.resolve(p).catch((err) => { this.errors.push(err); });
    this.pending.add(q);
    q.finally(() => this.pending.delete(q));
    return q;
  }
  async idle() {
    while (this.pending.size) await Promise.all([...this.pending]);
    if (this.errors.length) throw this.errors[0];
  }

  read(p) { return this.files.get(p); }
  write(p, text) {
    const before = this.files.get(p);
    this.files.set(p, text);
    if (p === 'TODO.md') this.todoMissing = false;
    for (const fn of this.fileListeners) fn(p, before, text);
  }
  onWrite(fn) { this.fileListeners.push(fn); }

  load() {
    const doc = parseTodo(this.read('TODO.md') || '');
    const tasks = doc.entries.map((entry) => {
      const text = this.read(`tasks/${entry.id}.md`);
      const detail = text === undefined ? emptyDetail() : parseTaskFile(text);
      return {
        ...detail, ...entry, completed: detail.completed,
        unknownLines: [...entry.unknownLines, ...detail.unknownLines], raw: entry.raw, detailRaw: detail.raw,
        hasDetailFile: text !== undefined,
      };
    });
    const done = parseDone(this.read('DONE.md') || '').map((entry) => {
      const text = this.read(`tasks/${entry.id}.md`);
      const detail = text === undefined ? emptyDetail() : parseTaskFile(text);
      return { ...entry, problem: detail.problem, description: detail.description, goals: detail.goals, approach: detail.approach, delivered: detail.delivered, tags: detail.tags };
    });
    const tagRegistry = registryEntries(parseRegistry(this.read('tags.md') || ''));
    return { preamble: doc.preamble, tasks, done, tagRegistry };
  }

  setting(key, dflt) {
    return key in this.settings ? this.settings[key] : dflt;
  }
  explicit(key) { return this.settings[key]; }
  defaults() { return resolveTaskDefaults((k) => this.explicit(k)); }
  orchestratorCfg() { return resolveOrchestrator((k) => this.explicit(k)); }
  taskModels() {
    return resolveModels(readModelsConfig((k, d) => this.setting(k, d), (k) => this.explicit(k)));
  }
  grid() {
    const set = (k) => this.explicit(k);
    return buildModelGrid(readModelsConfig((k, d) => this.setting(k, d), set), resolveOrchestrator(set), this.defaults());
  }
  roleEntries() { return roleLoopEntries(parseRoleLoops(this.read('LOOP.json') || '')); }
  loopList() {
    return [...LOOPS.map((l) => ({ id: l.id, name: l.label })), ...this.roleEntries().map((e) => ({ id: e.id, name: e.label, entry: e }))];
  }
  loop(id) {
    if (!this.loops[id]) throw new Error(`the mini host draws no loop "${id}"`);
    return this.loops[id];
  }

  loopRows(board) {
    const orch = this.orchestratorCfg();
    const percent = this.setting('contextLimit.percent', 35);
    const action = this.setting('contextLimit.action', 'recycle');
    const titleOf = (id) => board.tasks.find((t) => t.id === id)?.title;
    return this.loopList().map(({ id, name, entry }) => {
      const l = this.loop(id);
      const run = entry ? resolveRoleLoop(entry, orch) : orch;
      const window = l.context ? l.context.window || WINDOW : WINDOW;
      const zone = entry
        ? limitZone(effectiveContextLimit(entry.contextLimit, percent), window, contextActionFor(id, action))
        : { threshold: percent, label: describeThreshold(percent, action) };
      return {
        id, name, running: l.running, hint: `${run.model} · ${run.effort}`,
        ...(entry ? { role: true, hasState: entry.state !== undefined, problem: entry.problems.length ? describeRoleProblem(entry) : undefined } : {}),
        restart: l.restart ? { ...l.restart, label: describeLoopSchedule(l.restart, this.now()) } : null,
        context: l.running && l.context ? {
          used: l.context.used, window, percent: Math.round((l.context.used / window) * 100), pending: false,
          label: describeLoopContext(id, l.context.used, window, false), threshold: zone.threshold, thresholdLabel: zone.label,
        } : null,
        agents: l.running ? l.agents.map((r) => describeAgent(r, this.now(), titleOf)) : [],
        mark: l.running && l.waiting ? { kind: 'waiting', label: WAITING_FOR_YOU } : null,
      };
    });
  }

  webBoard() {
    const models = this.taskModels();
    const board = this.load();
    const enabled = models.filter((m) => m.enabled).map((m) => m.id);
    const web = toWebviewBoard(board, 'acme-api', this.defaults(), this.loopRows(board), enabled, this.autoPromote, models);
    const orchestrator = web.loops[0];
    const questions = describeQuestionsMark(web.badge);
    if (orchestrator.running && questions) orchestrator.mark = { kind: 'questions', label: questions };
    web.todoMissing = this.todoMissing;
    web.helpUrl = 'https://github.com/SinnConsulting/LoopBoard#get-started';
    web.maxAttachmentSizeMB = 10;
    web.sidebarMarquee = false;
    web.storyPanel = { position: this.settings.storyPanel || 'right', sizes: this.panelSizes || {} };
    return web;
  }
  agent(id, description, model, seconds) {
    return { id, agentType: 'general-purpose', description, model, startedAt: this.now() - seconds * 1000 };
  }
  now() { return this.clock || Date.parse('2026-09-25T10:00:00'); }

  async post(page, msg) {
    const frame = this.frames[page];
    if (!frame) return;
    await frame.evaluate((m) => window.postMessage(m, '*'), msg);
  }

  async refresh() {
    const tasks = this.load().tasks;
    const items = computeNudges(this.lastTasks, tasks);
    if (items.length) this.nudge = formatNudge(items);
    this.lastTasks = tasks;
    const web = this.webBoard();
    await this.post('board', { type: 'board', board: web });
    await this.post('sidebar', { type: 'board', board: web });
    if (this.stage) await this.stage((n) => window.stage.badge(n), web.badge.count);
    return web;
  }

  toast(level, text, icon, taskId) {
    return this.post('board', { type: 'toast', level, text, icon, taskId });
  }

  settingsSections() {
    const c = MANIFEST.contributes.configuration;
    return Array.isArray(c) ? c : [c];
  }
  async postSettings() {
    const sections = this.settingsSections();
    const values = {};
    for (const key of formKeys(sections)) {
      const short = key.replace(/^loopBoard\./, '');
      const prop = sections.flatMap((s) => Object.entries(s.properties || {})).find(([k]) => k === key);
      values[key] = { defaultValue: prop ? prop[1].default : undefined, globalValue: short in this.settings ? this.settings[short] : undefined };
    }
    const grid = this.grid();
    await this.post('settings', { type: 'settings', form: buildSettingsForm(sections, values), grid, migrations: this.stalePlan().findings, extensionId: 'SinnConsulting.loopboard-todo',
      scopeText: SETTINGS_SCOPE_TEXT, footerText: SETTINGS_FOOTER_TEXT,
      roleLoops: buildRoleLoopsSection(this.read('LOOP.json'), !this.todoMissing, 'acme-api', this.orchestratorCfg(), this.setting('contextLimit.percent', 35)) });
  }
  stalePlan() {
    const values = {};
    for (const [k, v] of Object.entries(this.settings)) values[`loopBoard.${k}`] = v;
    return buildMigrationPlan(formKeys(this.settingsSections()), values);
  }
  async applyWrites(writes) {
    for (const p of writes) this.applyConfigPatch(p);
    await this.postSettings();
    await this.refresh();
  }
  applyConfigPatch(patch) {
    const short = patch.key.replace(/^loopBoard\./, '');
    if (patch.value === undefined) delete this.settings[short];
    else this.settings[short] = patch.value;
  }

  on(type, fn) { this.handlers[type] = fn; }

  async receive(page, msg) {
    this.log.push({ page, msg });
    const custom = this.handlers[msg.type];
    if (custom && (await custom(msg, page)) !== undefined) return;
    switch (msg.type) {
      case 'ready':
        return this.refresh();
      case 'settingsReady':
        return this.postSettings();
      case 'patch':
        return this.onPatch(msg.patch);
      case 'gate':
        return this.onGate(msg.taskId, msg.action);
      case 'armPromote':
        this.autoPromote.add(msg.taskId);
        return this.refresh();
      case 'disarmPromote':
        this.autoPromote.delete(msg.taskId);
        return this.refresh();
      case 'reorder': {
        const doc = parseTodo(this.read('TODO.md') || '');
        if (gates.moveEntry(doc, msg.taskId, msg.phase, msg.beforeId) === 'applied') this.write('TODO.md', serializeTodo(doc));
        return this.refresh();
      }
      case 'setTagColor': {
        const r = applyTagColor(parseRegistry(this.read('tags.md') || ''), msg.tag, msg.color, msg.base);
        if (r.status === 'applied') this.write('tags.md', serializeRegistry(r.registry));
        return this.refresh();
      }
      case 'createDraft':
        this.createDraft(msg);
        await this.toast('info', 'Draft saved. The loop will groom it into a story.');
        await this.post('board', { type: 'draftResult', status: 'applied' });
        return this.refresh();
      case 'panelPosition':
        this.settings.storyPanel = msg.position;
        return this.refresh();
      case 'panelSize':
        this.panelSizes = { ...this.panelSizes, [msg.position]: msg.size };
        return;
      case 'reveal':
        return this.post('board', { type: 'reveal', taskId: msg.taskId, phase: msg.phase, composer: !!msg.composer, search: msg.search, tag: typeof msg.tag === 'string' ? msg.tag : undefined, columns: msg.columns });
      case 'settingsPatch': {
        const control = findControl(buildSettingsForm(this.settingsSections()), msg.key);
        const r = control && toConfigPatch(control, msg.value);
        if (r && r.ok) this.applyConfigPatch(r.patch);
        await this.postSettings();
        return this.refresh();
      }
      case 'settingsScanStale':
        return this.post('settings', { type: 'settingsMigration', plan: this.stalePlan() });
      case 'settingsMigrate': {
        const plan = this.stalePlan();
        await this.applyWrites(plan.writes);
        return this.post('settings', { type: 'settingsMigration', plan: this.stalePlan(), done: true, applied: plan.writes.length, failures: [] });
      }
      case 'settingsMigrateKey': {
        const action = this.stalePlan().actions.find((a) => a.key === msg.key);
        if (!action) return undefined;
        await this.applyWrites(actionWrites(action));
        return this.post('settings', { type: 'settingsMigration', plan: this.stalePlan(), applied: 1, failures: [], did: `Done: ${msg.key}.`, didKind: action.kind });
      }
      case 'gridPatch': {
        const r = gridPatch(this.grid(), msg.slot, msg.field, msg.value);
        if (r.ok) for (const p of r.patches) this.applyConfigPatch(p);
        await this.postSettings();
        return this.refresh();
      }
      case 'spawnLoop': {
        const l = this.loop(msg.loop);
        if (!l.running) Object.assign(l, { running: true, context: { used: 18000 }, agents: [] });
        return this.refresh();
      }
      case 'recycleLoop':
        Object.assign(this.loop(msg.loop), { running: true, context: { used: 18000 }, agents: [] });
        return this.refresh();
      case 'stopLoop':
        Object.assign(this.loop(msg.loop), { running: false, context: null, agents: [], waiting: false });
        return this.refresh();
      case 'revealTerminal':
      case 'openLoopState':
        this.loop(msg.loop);
        this.revealed = { type: msg.type, loop: msg.loop };
        return undefined;
      case 'armRestart': {
        const minutes = parseMinutes(String(msg.minutes));
        if (!isLoopAction(msg.action) || minutes === null) throw new Error(`the mini host cannot arm "${msg.action}" in ${msg.minutes} minutes`);
        this.loop(msg.loop).restart = armSchedule(msg.loop, msg.action, minutes, !!msg.repeat, !!msg.force, this.now());
        const verb = { start: 'Starting', stop: 'Stopping', restart: 'Restarting' }[msg.action];
        await this.toast('success', `${verb} the ${msg.loop} loop ${msg.repeat ? 'every' : 'in'} ${minutes}m.`, 'check');
        return this.refresh();
      }
      case 'clearRestart':
        this.loop(msg.loop).restart = null;
        return this.refresh();
      default:
        if (EDITOR_ONLY.has(msg.type)) return undefined;
        throw new Error(`the mini host does not know the ${page} message "${msg.type}"`);
    }
  }

  async onPatch(patch) {
    if (patchTarget(patch.field) === 'index') {
      const doc = parseTodo(this.read('TODO.md') || '');
      const r = applyPatch(doc, patch);
      if (r.status === 'applied') this.write('TODO.md', serializeTodo(doc));
    } else {
      const doc = parseTodo(this.read('TODO.md') || '');
      const entry = doc.entries.find((e) => e.id === patch.taskId);
      const text = this.read(`tasks/${entry.id}.md`);
      const detail = text === undefined ? emptyDetail() : parseTaskFile(text);
      const r = applyDetailPatch(detail, patch);
      if (r.status === 'applied') this.write(`tasks/${entry.id}.md`, serializeTaskFile(detail, entry.title, entry.id));
    }
    return this.refresh();
  }

  async onGate(taskId, action) {
    const doc = parseTodo(this.read('TODO.md') || '');
    const idx = doc.entries.findIndex((e) => e.id === taskId);
    const entry = doc.entries[idx];
    const text = this.read(`tasks/${taskId}.md`);
    const detail = text === undefined ? emptyDetail() : parseTaskFile(text);
    if (action === 'promote') {
      this.autoPromote.delete(taskId);
      gates.promoteIndex(entry);
      gates.promoteDetail(detail, this.today);
      this.write('TODO.md', serializeTodo(doc));
      this.write(`tasks/${taskId}.md`, serializeTaskFile(detail, entry.title, entry.id));
      await this.toast('success', 'Promoted to Backlog', 'check');
    } else if (action === 'demote') {
      gates.demoteIndex(entry);
      gates.demoteDetail(detail, this.today);
      this.write('TODO.md', serializeTodo(doc));
      this.write(`tasks/${taskId}.md`, serializeTaskFile(detail, entry.title, entry.id));
      await this.toast('success', 'Demoted to New', 'check');
    } else if (action === 'accept') {
      gates.acceptDetail(detail, this.today);
      this.write(`tasks/${taskId}.md`, serializeTaskFile(detail, entry.title, entry.id));
      const done = parseDone(this.read('DONE.md') || '');
      this.write('DONE.md', serializeDone([gates.acceptDoneEntry(entry, this.today), ...done]));
      doc.entries.splice(idx, 1);
      this.write('TODO.md', serializeTodo(doc));
      await this.toast('success', 'Accepted, archived to DONE.md', 'check');
    } else throw new Error(`the mini host does not know the gate "${action}"`);
    return this.refresh();
  }

  createDraft(msg) {
    const doc = parseTodo(this.read('TODO.md') || '');
    const parts = draftIndexParts(msg.title || '', msg.text);
    const draft = {
      id: '', title: parts.indexTitle, phase: 'new', checked: false, isDraft: true,
      ...draftRoutingFor(msg, this.defaults()),
      questions: [], feedback: [], unknownLines: [], raw: '',
    };
    doc.entries.push(draft);
    this.write('TODO.md', serializeTodo(doc));
    const skeleton = emptyDetail();
    skeleton.added = this.today;
    skeleton.description = parts.description;
    this.write(`tasks/${draft.id}.md`, serializeTaskFile(skeleton, draft.title, draft.id));
    return draft.id;
  }

  editIndex(taskId, fn) {
    const doc = parseTodo(this.read('TODO.md') || '');
    const entry = doc.entries.find((e) => e.id === taskId);
    fn(entry, doc);
    this.write('TODO.md', serializeTodo(doc));
  }
  editDetail(taskId, fn) {
    const doc = parseTodo(this.read('TODO.md') || '');
    const entry = doc.entries.find((e) => e.id === taskId);
    const text = this.read(`tasks/${taskId}.md`);
    const detail = text === undefined ? emptyDetail() : parseTaskFile(text);
    fn(detail, entry);
    this.write(`tasks/${taskId}.md`, serializeTaskFile(detail, entry.title, entry.id));
  }
}

module.exports = { Host };
