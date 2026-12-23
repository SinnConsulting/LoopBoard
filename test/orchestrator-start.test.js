'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { loadHost, fakeVscode, uri } = require('./host-modules.js');
const { buildModelsFile, parseModelsFile } = require('../out-test/loop.js');
const { computeNudges } = require('../out-test/nudge.js');
const { ORCHESTRATOR_DEFAULTS, TASK_DEFAULTS, aliasEnv, resolveModels } = require('../out-test/model.js');
const { parseRoleLoops } = require('../out-test/roleloops.js');

const settle = () => new Promise((resolve) => setImmediate(resolve));

function terminalHost({ write = async () => undefined, models = resolveModels({ fable: { enabled: false, modelId: 'claude-fable-5-1' } }) } = {}) {
  const events = [];
  const terminals = [];
  const vscode = {
    EventEmitter: class { constructor() { this.event = () => ({ dispose() {} }); } fire() {} dispose() {} },
    commands: { executeCommand() {} },
    window: {
      terminals,
      onDidOpenTerminal: () => ({ dispose() {} }),
      onDidCloseTerminal: () => ({ dispose() {} }),
      onDidChangeActiveTerminal: () => ({ dispose() {} }),
      showWarningMessage: (text) => events.push(['warning', text]),
      createTerminal: (options) => {
        const terminal = { name: options.name, options, show: () => events.push(['show', options.name]), sendText() {}, dispose() {} };
        events.push(['terminal', options.name]);
        terminals.push(terminal);
        return terminal;
      },
    },
  };
  const { TerminalManager } = loadHost('terminals', vscode);
  const roles = parseRoleLoops(JSON.stringify({ loops: [{ id: 'steward', command: '/steward' }] }));
  const manager = new TerminalManager(
    () => ({}),
    () => 'ws',
    () => '## Automation\n```\ndo it\n```\n',
    () => ({ permissionMode: 'auto', interval: 5, orchestrator: ORCHESTRATOR_DEFAULTS, models, defaults: TASK_DEFAULTS, env: aliasEnv(models) }),
    () => roles,
    async (rows) => { events.push(['write', rows.map((m) => m.id)]); return write(rows); },
    (level, event, detail) => events.push(['log', level, event, detail])
  );
  return { manager, events, terminals, of: (kind) => events.filter((e) => e[0] === kind) };
}

test('an Orchestrator start writes all four models before the terminal exists', async () => {
  const host = terminalHost();
  host.manager.spawn('orchestrator');
  await settle();
  assert.deepEqual(host.events.filter((e) => e[0] !== 'log').map((e) => e[0]), ['write', 'terminal', 'show']);
  assert.deepEqual(host.of('write')[0][1], ['opus', 'sonnet', 'fable', 'haiku']);
  assert.equal(host.terminals[0].options.env.ANTHROPIC_DEFAULT_FABLE_MODEL, 'claude-fable-5-1');
});

test('two quick starts open one terminal, and a later one only reveals it without a write', async () => {
  const host = terminalHost();
  host.manager.spawn('orchestrator');
  host.manager.spawn('orchestrator');
  await settle();
  assert.equal(host.terminals.length, 1);
  host.manager.spawn('orchestrator');
  await settle();
  assert.equal(host.terminals.length, 1);
  assert.equal(host.of('write').length, 1);
});

test('a terminal that appears while the file is written is revealed, not doubled', async () => {
  let host;
  host = terminalHost({ write: async () => { host.terminals.push({ name: 'Claude Orchestrator', show() {}, sendText() {} }); } });
  host.manager.spawn('orchestrator');
  await settle();
  assert.deepEqual(host.of('terminal'), []);
});

test('a role loop start writes nothing', async () => {
  const host = terminalHost();
  host.manager.spawn('steward');
  await settle();
  assert.equal(host.terminals.length, 1);
  assert.deepEqual(host.of('write'), []);
});

test('a failed write starts no terminal, warns, logs at info and leaves the next start free', async () => {
  let failure = 'disk full';
  const host = terminalHost({ write: async () => failure });
  host.manager.spawn('orchestrator');
  await settle();
  assert.equal(host.terminals.length, 0);
  assert.match(host.of('warning')[0][1], /MODELS\.md could not be written \(disk full\)/);
  assert.deepEqual(host.of('log').filter((e) => e[2] === 'models-file'), [['log', 'info', 'models-file', 'orchestrator -> not written (disk full), start aborted']]);
  failure = undefined;
  host.manager.spawn('orchestrator');
  await settle();
  assert.equal(host.terminals.length, 1);
});

function storeHost(files, over) {
  const { Store } = loadHost('store', fakeVscode(files, over));
  const store = new Store({ uri: uri('/ws'), name: 'ws' }, () => 'verbose');
  const logged = [];
  store.debugLog = (...line) => logged.push(line);
  return { store, logged };
}

const TODO = '# TODO\n\n## Tasks\n\n- [ ] A task\n  - id: t-1111\n  - phase: backlog\n';

test('the store writes MODELS.md whole, moves no task and yields no nudge', async () => {
  const files = new Map([['/ws/.loopboard/TODO.md', TODO]]);
  const { store, logged } = storeHost(files);
  const models = resolveModels({ opus: { modelId: 'claude-opus-5-5[1m]' } });
  const before = await store.load();
  assert.equal(store.modelsText, undefined);
  assert.equal(await store.writeModels(models), undefined);
  assert.equal(files.get('/ws/.loopboard/MODELS.md'), buildModelsFile(models));
  assert.equal(store.modelsText, buildModelsFile(models));
  assert.deepEqual(logged.filter((l) => l[1] === 'models-file').map((l) => l[0]), ['verbose']);
  const after = await store.load();
  assert.equal(parseModelsFile(store.modelsText).length, 4);
  assert.equal(files.get('/ws/.loopboard/TODO.md'), TODO);
  assert.deepEqual(after.tasks, before.tasks);
  assert.deepEqual(computeNudges(before.tasks, after.tasks, []), []);
});

test('the store never creates .loopboard/ and returns a failed write as a reason', async () => {
  const empty = new Map();
  assert.match(await storeHost(empty).store.writeModels(resolveModels()), /no \.loopboard\/ directory/);
  assert.equal(empty.size, 0);
  const files = new Map([['/ws/.loopboard/TODO.md', TODO]]);
  const { store } = storeHost(files, { failRename: true });
  assert.equal(await store.writeModels(resolveModels()), 'read-only folder');
  assert.equal(store.modelsText, undefined);
});
