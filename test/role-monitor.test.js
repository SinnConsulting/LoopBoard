'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { loadHost, fakeVscode } = require('./host-modules.js');
const { parseRoleLoops } = require('../out-test/roleloops.js');

const MIN = 60000;
const TRANSCRIPT = '/claude/projects/slug/s1.jsonl';
const jsonl = (...entries) => entries.map((e) => JSON.stringify(e)).join('\n') + '\n';
const started = (toolUseResult) => ({ type: 'user', timestamp: new Date().toISOString(), message: { content: [] }, toolUseResult });
const monitor = (id = 'm1', extra = {}) => started({ taskId: id, timeoutMs: 30 * MIN, persistent: false, ...extra });
const command = (id = 'b1') => started({ stdout: 'SECRET-OUTPUT', backgroundTaskId: id });
const ended = (id) => ({ type: 'queue-operation', operation: 'enqueue', content: `<task-notification>\n<task-id>${id}</task-id>\n<status>completed</status>\n<summary>SECRET-TEXT</summary>\n</task-notification>` });
const usage = (used) => ({ type: 'assistant', message: { model: 'claude-opus-5-5', usage: { input_tokens: used, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 0 } } });

async function withHost(run, { settings = {}, loop = 'bugs', used = 900000 } = {}) {
  const before = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = '/claude';
  const files = new Map([[TRANSCRIPT, jsonl(usage(used))]]);
  const vscode = fakeVscode(files);
  vscode.workspace.getConfiguration = () => ({
    get: (key, dflt) => (key in settings ? settings[key] : dflt),
    inspect: (key) => ({ globalValue: settings[key] }),
  });
  vscode.ProgressLocation = { Notification: 15 };
  vscode.window = { withProgress: async () => {} };
  const logged = [];
  const acts = [];
  const { Controller } = loadHost('controller', vscode);
  const { ContextReader } = loadHost('contextreader', vscode);
  const board = { preamble: '', tasks: [], done: [] };
  const store = {
    onChange() {}, debugLog: (...line) => logged.push(line), load: async () => board, takeIndexWarnings: () => [],
    roleLoops: parseRoleLoops(JSON.stringify({ loops: [{ id: 'bugs', command: '/bugs' }] })), modelsText: undefined, workspaceName: 'ws',
  };
  const terminals = {
    onDidChangeStatus() {}, canSpawn: () => true, nudge: () => true,
    status: () => [
      { id: 'orchestrator', name: 'Orchestrator', running: loop === 'orchestrator', hint: '' },
      { id: 'bugs', name: 'bugs', running: loop === 'bugs', hint: '', role: true },
    ],
    recycle: (id) => acts.push(`restart ${id}`),
    stop: (id) => acts.push(`stop ${id}`),
    spawn: (id) => acts.push(`start ${id}`),
    clearSession: (id) => acts.push(`clear ${id}`),
  };
  const controller = new Controller({ path: '/ext' }, store, terminals, { onMessage() {}, post() {}, setBadge() {} }, { get: () => undefined });
  controller.lastBoard = board;
  const host = {
    controller, files, logged, acts, board, settings,
    of: (event) => logged.filter((l) => l[1] === event).map((l) => l[2]),
    say: (...entries) => files.set(TRANSCRIPT, files.get(TRANSCRIPT) + jsonl(...entries)),
    status: (status) => files.set('/claude/sessions/1.json', JSON.stringify({ sessionId: 's1', cwd: '/ws', name: `loopboard-ws-${loop}-0001`, updatedAt: 1, status })),
    liveAgent: () => {
      files.set('/claude/projects/slug/s1/subagents/agent-a1.meta.json', JSON.stringify({ agentType: 'x', toolUseId: 'tool-1', description: 'd' }));
      files.set('/claude/projects/slug/s1/subagents/agent-a1.jsonl', jsonl({ type: 'user', timestamp: new Date().toISOString() }));
    },
    poll: () => controller.pollContext(),
    row: async () => (await controller.buildWebBoard(board)).loops.find((l) => l.id === loop),
    due: async (action, force = false) => {
      controller.armRestart(loop, action, 15, false, force);
      controller.onRestartDue(loop);
      await new Promise((resolve) => setImmediate(resolve));
    },
  };
  const reader = new ContextReader(() => '/ws', () => 'ws', () => undefined, (...line) => logged.push(line));
  host.jobReads = 0;
  host.statusReads = 0;
  controller.contextReader = {
    read: (...a) => reader.read(...a),
    readSubagents: (...a) => reader.readSubagents(...a),
    readStatus: (...a) => { host.statusReads++; return reader.readStatus(...a); },
    readJobs: (...a) => { host.jobReads++; return reader.readJobs(...a); },
  };
  try {
    await run(host);
  } finally {
    controller.dispose();
    if (before === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = before;
  }
}

const UNDER_LIMIT = { used: 1000 };

test('over the limit with only a monitor open, the poll that reads it restarts the loop', () => withHost(async (host) => {
  host.status('shell');
  host.say(monitor());
  await host.poll();
  assert.deepEqual(host.acts, ['restart bugs']);
  assert.deepEqual(host.of('context-defer'), []);
  assert.match(host.of('context-fire')[0], /no live subagents, ends 1 monitor$/);
  assert.match(host.of('loop-unit')[0], /^bugs turn over, only monitors open \(session status "shell", 1 open monitor \(m1\)/);
}));

const HELD = {
  'status busy': (h) => { h.status('busy'); h.say(monitor()); },
  'status waiting': (h) => { h.status('waiting'); h.say(monitor()); },
  'another status': (h) => { h.status('compacting'); h.say(monitor()); },
  'no readable status': (h) => { h.status(undefined); h.say(monitor()); },
  'a live subagent': (h) => { h.status('shell'); h.say(monitor()); h.liveAgent(); },
  'an open background command': (h) => { h.status('shell'); h.say(monitor(), command()); },
  'no open monitor in the transcript': (h) => { h.status('shell'); },
  'a monitor past its deadline': (h) => { h.status('shell'); h.say({ ...monitor(), timestamp: new Date(Date.now() - 31 * MIN).toISOString() }); },
  'an unreadable transcript': (h) => { h.status('shell'); h.say(monitor()); h.controller.contextReader.readJobs = async () => undefined; },
};

for (const [name, arrange] of Object.entries(HELD)) {
  test(`held by ${name}: context limit, click and unforced schedule wait`, () => withHost(async (host) => {
    arrange(host);
    await host.poll();
    assert.equal(host.of('context-defer').length, 1);
    await host.controller.handleMessage({ type: 'recycleLoop', loop: 'bugs' });
    await host.due('restart');
    await host.poll();
    assert.deepEqual(host.acts, []);
    assert.equal(host.of('click-defer').length, 1);
    assert.equal(host.of('restart-defer').length, 1);
  }));
}

test('the reader answers undefined for a transcript it cannot read, and reads only what was added', () => withHost(async (host) => {
  const { ContextReader } = loadHost('contextreader', fakeVscode(host.files));
  const reader = new ContextReader(() => '/ws', () => 'ws', () => undefined);
  const read = () => reader.readJobs('bugs', Date.now());
  assert.equal(await read(), undefined, 'no session');
  host.status('shell');
  host.say(monitor(), command());
  assert.deepEqual((await read()).commands, ['b1']);
  host.say(ended('b1'));
  const after = await read();
  assert.deepEqual([after.monitors.map((m) => m.id), after.commands], [['m1'], []]);
  host.files.set(TRANSCRIPT, jsonl(command('b2')));
  const rewritten = await read();
  assert.deepEqual([rewritten.monitors, rewritten.commands], [[], ['b2']], 'a shorter file is read from the start');
  host.files.delete(TRANSCRIPT);
  assert.equal(await read(), undefined);
}));

for (const [type, act] of [['recycleLoop', 'restart bugs'], ['stopLoop', 'stop bugs']]) {
  test(`${type}: one click acts at once with only a monitor open`, () => withHost(async (host) => {
    host.status('shell');
    host.say(monitor());
    await host.poll();
    await host.controller.handleMessage({ type, loop: 'bugs' });
    assert.deepEqual(host.acts, [act]);
    assert.deepEqual(host.of('click-defer'), []);
  }, UNDER_LIMIT));
}

for (const action of ['restart', 'stop']) {
  test(`a scheduled ${action} without Force acts at its time with only a monitor open`, () => withHost(async (host) => {
    host.status('shell');
    host.say(monitor());
    await host.poll();
    await host.due(action);
    assert.deepEqual(host.acts, [`${action} bugs`]);
    assert.deepEqual(host.of('restart-defer'), []);
    assert.match(host.of('restart-fire')[0], /ends 1 monitor$/);
  }, UNDER_LIMIT));
}

test('waiting actions go ahead on the first poll with only monitors open, though the status never is idle', async () => {
  for (const hold of [(h) => h.status('busy'), (h) => { h.status('shell'); h.say(command()); }]) {
    for (const [arm, act, event] of [
      [async () => {}, 'restart bugs', 'context-fire'],
      [(h) => h.controller.handleMessage({ type: 'recycleLoop', loop: 'bugs' }), 'restart bugs', 'click-fire'],
      [(h) => h.controller.handleMessage({ type: 'stopLoop', loop: 'bugs' }), 'stop bugs', 'click-fire'],
      [(h) => h.due('restart'), 'restart bugs', 'restart-fire'],
      [(h) => h.due('stop'), 'stop bugs', 'restart-fire'],
    ]) {
      await withHost(async (host) => {
        host.say(monitor());
        hold(host);
        await host.poll();
        await arm(host);
        await host.poll();
        assert.deepEqual(host.acts, []);
        host.status('shell');
        host.say(ended('b1'));
        await host.poll();
        assert.deepEqual(host.acts, [act], event);
        assert.match(host.of(event)[0], /ends 1 monitor$/);
      }, event === 'context-fire' ? {} : UNDER_LIMIT);
    }
  }
});

test('the row says what the restart waits for, and repaints when a turn leaves a command behind', () => withHost(async (host) => {
  const posts = [];
  host.controller.sidebar.post = (m) => posts.push(m.board.loops.find((l) => l.id === 'bugs').context.label);
  host.status('busy');
  host.say(monitor(), command());
  await host.poll();
  assert.match(posts.at(-1), /restart waiting for this unit$/);
  const before = posts.length;
  host.status('shell');
  await host.poll();
  assert.equal(posts.length, before + 1);
  assert.match(posts.at(-1), /restart waiting for a background command$/);
  await host.due('restart');
  assert.equal((await host.row()).restart.label, 'restart waiting for a background command');
  assert.match(host.of('restart-defer')[0], /a background command still runs/);
}));

test('the idle stop and the cold-cache restart act on status idle only, never on an open monitor', async () => {
  const settings = { 'idleStop.enabled': true, 'idleStop.minutes': 90, 'coldCacheRestart.minutes': 60 };
  const clocks = async (host) => {
    await host.poll();
    return [host.controller.idleStates.get('bugs')?.idleSince !== undefined, host.controller.coldSince.has('bugs')];
  };
  await withHost(async (host) => {
    host.status('shell');
    host.say(monitor());
    assert.deepEqual(await clocks(host), [false, false]);
    host.status('idle');
    assert.deepEqual(await clocks(host), [true, true]);
    host.status('shell');
    assert.deepEqual(await clocks(host), [false, false]);
    assert.equal(host.controller.idleFireContext('bugs').busy, true);
    host.status('idle');
    host.liveAgent();
    assert.deepEqual(await clocks(host), [false, false]);
    assert.deepEqual(host.acts, []);
  }, { ...UNDER_LIMIT, settings });
  for (const [status, acts] of [['shell', []], ['idle', ['restart bugs']]]) {
    await withHost(async (host) => {
      host.status(status);
      host.say(monitor());
      await host.poll();
      if (host.controller.coldSince.has('bugs')) host.controller.coldSince.set('bugs', Date.now() - 61 * MIN);
      host.say(usage(50000));
      await host.poll();
      assert.deepEqual(host.acts, acts, status);
    }, { ...UNDER_LIMIT, settings });
  }
});

test('nothing of this is read for the Orchestrator, whose restart waits on tasks and subagents only', () => withHost(async (host) => {
  host.status('shell');
  host.say(command());
  host.board.tasks.push({ id: 't-1', title: 'T', phase: 'inprogress', questions: [], worklog: [], links: [], dependsOn: [], feedback: [], unknownLines: [], raw: '' });
  await host.poll();
  assert.deepEqual(host.acts, []);
  assert.match(host.of('context-defer')[0], /task in progress/);
  host.board.tasks.length = 0;
  host.controller.flushPendingContext(host.board);
  assert.deepEqual(host.acts, ['restart orchestrator']);
  assert.match(host.of('context-fire')[0], /no live subagents$/);
  assert.deepEqual([host.statusReads, host.jobReads], [0, 0]);
}, { loop: 'orchestrator' }));

test('jobs are read for status shell only, and no line holds text of a monitor or command', () => withHost(async (host) => {
  host.say(monitor('m1', { description: 'SECRET-WATCH' }), command());
  host.status('busy');
  await host.poll();
  assert.equal(host.jobReads, 0);
  host.status('shell');
  await host.poll();
  assert.equal(host.jobReads, 1);
  assert.match(host.of('loop-unit').at(-1), /1 open monitor \(m1\) and 1 open background command \(b1\)/);
  host.say(ended('b1'));
  await host.poll();
  assert.match(host.of('loop-unit').at(-1), /1 open monitor \(m1\)/);
  host.controller.contextReader.readJobs = async () => undefined;
  await host.poll();
  assert.match(host.of('loop-unit').at(-1), /transcript not read/);
  assert.ok(!JSON.stringify(host.logged).includes('SECRET'));
}, UNDER_LIMIT));

test('a second click and Force end what still runs, and the line says so', () => withHost(async (host) => {
  host.status('shell');
  host.say(monitor(), command());
  await host.poll();
  await host.controller.handleMessage({ type: 'recycleLoop', loop: 'bugs' });
  await host.controller.handleMessage({ type: 'recycleLoop', loop: 'bugs' });
  assert.deepEqual(host.acts, ['restart bugs']);
  assert.match(host.of('click-fire')[0], /second click\); no live subagents, ends 1 monitor and 1 background command$/);
  await host.due('stop', true);
  assert.deepEqual(host.acts, ['restart bugs', 'stop bugs']);
  assert.match(host.of('restart-fire')[0], /ends 1 monitor and 1 background command$/);
}, UNDER_LIMIT));
