'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { loadHost, fakeVscode } = require('./host-modules.js');
const { buildModelsFile } = require('../out-test/loop.js');
const { resolveModels } = require('../out-test/model.js');

const lines = (...entries) => entries.map((e) => JSON.stringify(e)).join('\n') + '\n';
const assistant = (model) => ({ type: 'assistant', message: { role: 'assistant', model } });
const opening = { type: 'user', message: { role: 'user', content: 'x'.repeat(70 * 1024) }, timestamp: '2026-12-22T10:00:00.000Z' };

function sessionFiles(loop) {
  const agents = '/claude/projects/slug/s1/subagents/';
  return new Map([
    ['/claude/sessions/1.json', JSON.stringify({ sessionId: 's1', cwd: '/ws', name: `loopboard-ws-${loop}-0001`, updatedAt: 1 })],
    ['/claude/projects/slug/s1.jsonl', lines({ type: 'user' })],
    [agents + 'agent-a1.meta.json', JSON.stringify({ agentType: 'general-purpose', toolUseId: 'tool-1', description: 'work fable-high-t-1: X', model: 'fable' })],
    [agents + 'agent-a1.jsonl', lines(opening)],
  ]);
}

async function withClaudeDir(run) {
  const before = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = '/claude';
  try {
    await run();
  } finally {
    if (before === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = before;
  }
}

function readerFor(files, logged = []) {
  const { ContextReader } = loadHost('contextreader', fakeVscode(files));
  return new ContextReader(() => '/ws', () => 'ws', () => undefined, (...line) => logged.push(line));
}

test('the observed id is read past the opening prompt, never cached as a miss, and cached once found', () => withClaudeDir(async () => {
  const files = sessionFiles('orchestrator');
  const transcript = '/claude/projects/slug/s1/subagents/agent-a1.jsonl';
  const logged = [];
  const reader = readerFor(files, logged);
  const observed = async () => (await reader.readSubagents('orchestrator', Date.now())).rows.map((r) => r.observedModel);
  assert.deepEqual(await observed(), [undefined]);
  assert.ok(logged.some((l) => l[0] === 'verbose' && l[2] === 'agent a1: transcript records no model yet, not compared'));
  files.set(transcript, lines(opening, assistant('<synthetic>')));
  assert.deepEqual(await observed(), [undefined]);
  files.set(transcript, lines(opening, assistant('<synthetic>'), assistant('claude-fable-5-2')));
  assert.deepEqual(await observed(), ['claude-fable-5-2']);
  files.set(transcript, lines(opening, assistant('claude-other')));
  assert.deepEqual(await observed(), ['claude-fable-5-2']);
}));

test('no id is read for the agents of a role loop', () => withClaudeDir(async () => {
  const files = sessionFiles('steward');
  files.set('/claude/projects/slug/s1/subagents/agent-a1.jsonl', lines(opening, assistant('claude-fable-5-2')));
  const { rows } = await readerFor(files).readSubagents('steward', Date.now());
  assert.equal(rows.length, 1);
  assert.equal(rows[0].observedModel, undefined);
}));

function controllerHost(settings = {}) {
  const logged = [];
  const vscode = fakeVscode();
  vscode.workspace.getConfiguration = () => ({
    get: (key, dflt) => (key in settings ? settings[key] : dflt),
    inspect: (key) => ({ globalValue: settings[key] }),
  });
  const { Controller } = loadHost('controller', vscode);
  const store = { onChange() {}, debugLog: (...line) => logged.push(line), roleLoops: { ok: true, entries: [] }, modelsText: undefined, workspaceName: 'ws' };
  const loops = [
    { id: 'orchestrator', name: 'Orchestrator', running: true, hint: '' },
    { id: 'steward', name: 'Steward', running: true, hint: '', role: true },
  ];
  const terminals = { onDidChangeStatus() {}, status: () => loops.map((l) => ({ ...l })), canSpawn: () => true };
  const memento = { get: () => undefined };
  const controller = new Controller({ path: '/ext' }, store, terminals, { onMessage() {}, post() {} }, memento);
  const board = { preamble: '', tasks: [], done: [] };
  controller.lastBoard = board;
  return {
    controller, store, loops, settings, logged,
    of: (event) => logged.filter((l) => l[1] === event),
    rows: async () => (await controller.buildWebBoard(board)).loops,
    poll: (loop, read) => {
      controller.contextReader = { readSubagents: async () => read };
      return controller.pollSubagents(loop);
    },
  };
}

const agent = (over) => ({ id: 'a1', agentType: 'general-purpose', description: 'work fable-high-t-1: X', model: 'fable', startedAt: Date.now(), ...over });
const configured = buildModelsFile(resolveModels({ fable: { enabled: true, modelId: 'claude-fable-5-1' } }));

test('a live Orchestrator agent on another id is flagged with both ids, repaints, and is logged once at info', async () => {
  const host = controllerHost();
  host.store.modelsText = configured;
  assert.equal(await host.poll('orchestrator', { sessionId: 's1', rows: [agent()] }), true);
  assert.deepEqual(host.of('agents-mismatch'), []);
  const late = { sessionId: 's1', rows: [agent({ observedModel: 'claude-fable-5-2' })] };
  assert.equal(await host.poll('orchestrator', late), true, 'an id that arrives on a later poll is a change');
  assert.equal(await host.poll('orchestrator', late), false);
  assert.deepEqual(host.of('agents-mismatch'), [['info', 'agents-mismatch', 'orchestrator agent a1: transcript records claude-fable-5-2, MODELS.md holds claude-fable-5-1 for fable']]);
  assert.equal((await host.rows())[0].agents[0].mismatch, 'transcript records claude-fable-5-2, MODELS.md holds claude-fable-5-1 for fable');
});

test('no flag and no line: matching id, no file, a role loop, the session a restart just ended', async () => {
  const wrong = { sessionId: 's1', rows: [agent({ observedModel: 'claude-fable-5-2' })] };
  const cases = [
    ['orchestrator', configured, { sessionId: 's1', rows: [agent({ observedModel: 'claude-fable-5-1[1m]' })] }],
    ['orchestrator', undefined, wrong],
    ['steward', configured, wrong],
    ['orchestrator', configured, wrong, 's1'],
  ];
  for (const [loop, text, read, ended] of cases) {
    const host = controllerHost();
    host.store.modelsText = text;
    if (ended) host.controller.contextEnded.set(loop, ended);
    await host.poll(loop, read);
    assert.deepEqual(host.of('agents-mismatch'), []);
    for (const row of await host.rows()) for (const a of row.agents) assert.equal(a.mismatch, undefined);
  }
});

test('the restart hint follows settings, file and terminal, on the Orchestrator row only', async () => {
  const host = controllerHost();
  const hints = async () => (await host.rows()).map((l) => l.modelsHint);
  host.store.modelsText = buildModelsFile(resolveModels());
  assert.deepEqual(await hints(), ['', undefined]);
  host.settings['models.fable.enabled'] = true;
  host.settings['models.opus.modelId'] = 'claude-opus-5-5';
  const hint = 'model settings changed, restart to apply: opus, fable';
  assert.deepEqual(await hints(), [hint, undefined]);
  assert.deepEqual(await hints(), [hint, undefined]);
  delete host.settings['models.fable.enabled'];
  delete host.settings['models.opus.modelId'];
  assert.deepEqual(await hints(), ['', undefined]);
  assert.deepEqual(host.of('models-stale'), [
    ['info', 'models-stale', 'orchestrator hint shown, settings differ from MODELS.md for opus, fable'],
    ['info', 'models-stale', 'orchestrator hint cleared for opus, fable (settings equal MODELS.md)'],
  ]);
  host.settings['models.fable.enabled'] = true;
  host.store.modelsText = undefined;
  assert.deepEqual(await hints(), ['', undefined]);
  assert.equal(host.of('models-stale').at(-1)[2], 'orchestrator not compared (no MODELS.md)');
  host.store.modelsText = buildModelsFile(resolveModels());
  host.loops[0].running = false;
  assert.deepEqual(await hints(), ['', undefined]);
});
