'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { ROOT } = require('../server');

const OUT = path.join(ROOT, 'out-test');
const req = (m) => require(path.join(OUT, m));
const { parseTodo, parseDone } = req('parser.js');
const { serializeTodo, serializeDone } = req('writer.js');
const { parseTaskFile, serializeTaskFile } = req('taskfile.js');
const { applyPatch, applyDetailPatch, patchTarget, normalizeModel, normalizeGroomer } = req('merge.js');
const gates = req('gates.js');
const { toWebviewBoard } = req('view.js');
const { buildSettingsForm, formKeys, findControl, toConfigPatch } = req('settingsform.js');
const { buildModelGrid, gridPatch } = req('settingsgrid.js');
const { buildMigrationPlan, actionWrites } = req('settingsmigrate.js');
const { describeContext, describeThreshold } = req('context.js');
const { describeAgent } = req('subagents.js');
const { resolveTaskDefaults, resolveOrchestrator, readModelsConfig, resolveModels } = req('model.js');
const { computeNudges, formatNudge } = req('nudge.js');
const { parseRegistry, serializeRegistry, registryEntries, applyTagColor } = req('tags.js');

const MANIFEST = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const LOOP_ORDER = ['fable', 'opus', 'sonnet'];
const NAMES = { opus: 'Opus', sonnet: 'Sonnet', fable: 'Fable', orchestrator: 'Orchestrator' };

function emptyDetail() {
  return parseTaskFile('');
}

class Host {
  constructor(opts) {
    this.today = opts.today || '2026-09-25';
    this.files = new Map(Object.entries(opts.files || {}));
    this.todoMissing = !this.files.has('TODO.md');
    this.orchestrator = !!opts.orchestrator;
    this.loops = {};
    for (const id of [...LOOP_ORDER, 'orchestrator']) this.loops[id] = { running: false, context: null, agents: [], restart: null };
    this.settings = {};
    this.frames = {};
    this.handlers = {};
    this.log = [];
    this.fileListeners = [];
    this.stage = null;
    this.pending = new Set();
    this.nudges = {};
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
    const q = Promise.resolve(p).catch((err) => { console.error('host error:', err); });
    this.pending.add(q);
    q.finally(() => this.pending.delete(q));
    return q;
  }
  async idle() {
    while (this.pending.size) await Promise.all([...this.pending]);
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
  modelsCfg() {
    const cfg = {};
    for (const id of LOOP_ORDER) {
      cfg[id] = {
        enabled: this.setting(`models.${id}.enabled`, true),
        model: this.setting(`models.${id}.model`, ''),
        effort: this.setting(`models.${id}.effort`, 'medium'),
        groomConcurrency: this.setting(`models.${id}.groomConcurrency`, 3),
      };
    }
    return cfg;
  }

  webBoard() {
    if (this.orchestrator) return this.orchestratorBoard();
    const board = this.load();
    const models = this.modelsCfg();
    const enabled = LOOP_ORDER.filter((id) => models[id].enabled);
    const loops = enabled.map((id) => {
      const l = this.loops[id];
      const custom = models[id].model;
      return {
        id, name: NAMES[id], running: l.running, hint: custom ? `model: ${custom}` : '',
        restart: l.restart,
        context: l.running && l.context ? {
          used: l.context.used, window: l.context.window, percent: Math.round((l.context.used / l.context.window) * 100),
          pending: false, label: describeContext(l.context.used, l.context.window, false),
          threshold: this.setting('contextLimit.percent', 0),
          thresholdLabel: describeThreshold(this.setting('contextLimit.percent', 0), this.setting('contextLimit.action', 'recycle')),
        } : null,
        agents: l.running ? l.agents : [],
      };
    });
    const web = toWebviewBoard(board, 'acme-api', this.defaults(), loops, enabled, this.autoPromote);
    web.todoMissing = this.todoMissing;
    web.helpUrl = 'https://github.com/SinnConsulting/LoopBoard#get-started';
    web.maxAttachmentSizeMB = 10;
    web.sidebarMarquee = false;
    return web;
  }

  orchestratorBoard() {
    const models = this.taskModels();
    const orch = this.orchestratorCfg();
    const l = this.loops.orchestrator;
    const titleOf = (id) => this.load().tasks.find((t) => t.id === id)?.title;
    const loop = {
      id: 'orchestrator', name: 'Orchestrator', running: l.running, hint: `${orch.model} · ${orch.effort}`,
      restart: l.restart,
      context: l.running && l.context ? {
        used: l.context.used, window: l.context.window, percent: Math.round((l.context.used / l.context.window) * 100),
        pending: false, label: describeContext(l.context.used, l.context.window, false),
        threshold: this.setting('contextLimit.percent', 35),
        thresholdLabel: describeThreshold(this.setting('contextLimit.percent', 35), this.setting('contextLimit.action', 'recycle')),
      } : null,
      agents: l.running ? l.agents.map((r) => describeAgent(r, this.now(), titleOf)) : [],
    };
    const enabled = models.filter((m) => m.enabled).map((m) => m.id);
    const web = toWebviewBoard(this.load(), 'acme-api', this.defaults(), [loop], enabled, this.autoPromote, models);
    web.todoMissing = this.todoMissing;
    web.helpUrl = 'https://github.com/SinnConsulting/LoopBoard#get-started';
    web.maxAttachmentSizeMB = 10;
    web.sidebarMarquee = false;
    return web;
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
    if (items.length) for (const id of ['orchestrator', ...LOOP_ORDER]) this.nudges[id] = formatNudge(items);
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
    await this.post('settings', { type: 'settings', form: buildSettingsForm(sections, values), grid, migrations: this.stalePlan().findings, extensionId: 'SinnConsulting.loopboard-todo' });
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
        this.createDraft(msg.text, msg.groomer || this.defaults().groomer, msg.model || this.defaults().worker, msg.title);
        await this.toast('info', 'Draft saved. The loop will groom it into a story.');
        await this.post('board', { type: 'draftResult', status: 'applied' });
        return this.refresh();
      case 'reveal':
        return this.post('board', { type: 'reveal', taskId: msg.taskId, phase: msg.phase, composer: !!msg.composer, search: msg.search, tag: typeof msg.tag === 'string' ? msg.tag : undefined });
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
      default:
        return undefined;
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
      await this.toast('success', 'Accepted — archived to DONE.md', 'check');
    }
    return this.refresh();
  }

  createDraft(text, groomer, model, title) {
    const doc = parseTodo(this.read('TODO.md') || '');
    const draft = {
      id: '', title: 'DRAFT: ' + (title && title.trim() ? title.trim().replace(/\s+/g, ' ') : text.trim().replace(/\s+/g, ' ')), phase: 'new', checked: false, isDraft: true,
      model: normalizeModel(model || ''), groomer: normalizeGroomer(groomer || ''),
      questions: [], notes: [], feedback: [], unknownLines: [], raw: '',
    };
    doc.entries.push(draft);
    this.write('TODO.md', serializeTodo(doc));
    const skeleton = emptyDetail();
    skeleton.added = this.today;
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

module.exports = { Host, NAMES };
