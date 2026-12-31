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
const eventText = (id, text, status = '') => `<task-notification>\n<task-id>${id}</task-id>\n${status}<summary>SECRET-SUMMARY</summary>\n<event>${text}</event>\n</task-notification>`;
const stamp = () => new Date().toISOString();
const queuedEvent = (id, text) => ({ type: 'queue-operation', operation: 'enqueue', timestamp: stamp(), content: eventText(id, text) });
const opened = (content, over = { origin: { kind: 'task-notification' }, promptSource: 'system' }) => ({ type: 'user', timestamp: stamp(), message: { content }, ...over });
const event = (id, text) => [queuedEvent(id, text), opened(eventText(id, text))];
const typed = () => opened('SECRET-INPUT', { origin: { kind: 'human' }, promptSource: 'typed' });
const usage = (used) => ({ type: 'assistant', message: { model: 'claude-opus-5-5', usage: { input_tokens: used, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 0 } } });

async function withHost(run, { settings = {}, loop = 'bugs', used = 900000, orchestrator = false } = {}) {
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
  const pasted = [];
  const { Controller } = loadHost('controller', vscode);
  const { ContextReader } = loadHost('contextreader', vscode);
  const board = { preamble: '', tasks: [], done: [] };
  const store = {
    onChange() {}, debugLog: (...line) => logged.push(line), load: async () => board, takeIndexWarnings: () => [],
    roleLoops: parseRoleLoops(JSON.stringify({ loops: [{ id: 'bugs', command: '/bugs' }] })), modelsText: undefined, workspaceName: 'ws',
  };
  const terminals = {
    onDidChangeStatus() {}, canSpawn: () => true, nudge: (id, text) => host.terminal && pasted.push([id, text]) > 0,
    status: () => [
      { id: 'orchestrator', name: 'Orchestrator', running: loop === 'orchestrator' || host.orchestrator, hint: '' },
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
    orchestrator, terminal: true, pasted, controller, files, logged, acts, board, settings,
    of: (event) => logged.filter((l) => l[1] === event).map((l) => l[2]),
    say: (...entries) => files.set(TRANSCRIPT, files.get(TRANSCRIPT) + jsonl(...entries)),
    status: (status, more = {}) => files.set('/claude/sessions/1.json', JSON.stringify({ sessionId: 's1', cwd: '/ws', name: `loopboard-ws-${loop}-0001`, updatedAt: 1, status, ...more })),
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

test('with only a monitor open the idle clock runs while the Orchestrator does not, the cold-cache clock never', async () => {
  const settings = { 'idleStop.enabled': true, 'idleStop.minutes': 90, 'coldCacheRestart.minutes': 60 };
  const clocks = async (host) => {
    await host.poll();
    return [host.controller.idleStates.get('bugs')?.idleSince !== undefined, host.controller.coldSince.has('bugs')];
  };
  await withHost(async (host) => {
    host.status('shell');
    host.say(monitor());
    assert.deepEqual(await clocks(host), [true, false]);
    host.status('idle');
    assert.deepEqual(await clocks(host), [true, true]);
    host.status('shell');
    assert.deepEqual(await clocks(host), [true, false]);
    assert.equal(host.controller.idleFireContext('bugs').busy, false);
    host.status('idle');
    host.liveAgent();
    assert.deepEqual(await clocks(host), [false, false]);
    assert.deepEqual(host.acts, []);
  }, { ...UNDER_LIMIT, settings });
  await withHost(async (host) => {
    host.status('shell');
    host.say(monitor());
    assert.deepEqual(await clocks(host), [false, false]);
    host.status('idle');
    assert.deepEqual(await clocks(host), [true, true]);
    host.status('shell');
    assert.deepEqual(await clocks(host), [false, false]);
    assert.equal(host.controller.idleFireContext('bugs').busy, true);
  }, { ...UNDER_LIMIT, settings, orchestrator: true });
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

const NOTICE = (percent) => ['orchestrator', `LoopBoard: context limit reached (${percent}%). Take no new tasks: finish only the task In Progress and let running groomers finish, then end the pass. LoopBoard restarts you once you are idle.`];
const claimed = () => ({ id: 't-1', title: 'T', phase: 'inprogress', questions: [], worklog: [], links: [], dependsOn: [], feedback: [], unknownLines: [], raw: '' });
const settle = () => new Promise((resolve) => setImmediate(resolve));
const refreshed = async (host) => { await host.controller.refresh(); await host.controller.contextRead; await settle(); };
const ORCHESTRATOR = { loop: 'orchestrator' };

const CAUSES = {
  'a task In Progress': [(h) => h.board.tasks.push(claimed()), (h) => { h.board.tasks.length = 0; }],
  'a live subagent': [(h) => h.liveAgent(), (h) => h.files.delete('/claude/projects/slug/s1/subagents/agent-a1.meta.json')],
};

for (const [cause, [hold, release]] of Object.entries(CAUSES)) {
  test(`a trip deferred by ${cause} tells the Orchestrator once, then restarts it`, () => withHost(async (host) => {
    host.status('busy');
    hold(host);
    await host.poll();
    assert.deepEqual(host.pasted, [NOTICE(90)]);
    await host.poll();
    await refreshed(host);
    await refreshed(host);
    assert.deepEqual(host.pasted, [NOTICE(90)]);
    assert.deepEqual(host.of('context-notice'), ['orchestrator: sent at 90%']);
    assert.equal(host.logged.find((l) => l[1] === 'context-notice')[0], 'info');
    assert.deepEqual(host.acts, []);
    release(host);
    await host.poll();
    await refreshed(host);
    assert.deepEqual(host.acts, ['restart orchestrator']);
    assert.equal(host.pasted.length, 1);
  }, ORCHESTRATOR));
}

test('a trip of an idle Orchestrator restarts at once and sends no line', () => withHost(async (host) => {
  host.status('idle');
  await host.poll();
  assert.deepEqual(host.acts, ['restart orchestrator']);
  assert.deepEqual([host.pasted, host.of('context-notice')], [[], []]);
}, ORCHESTRATOR));

test('a trip before the board is loaded waits: idle restarts without a line, work gets exactly one', async () => {
  for (const [tasks, acts, pasted] of [[[], ['restart orchestrator'], []], [[claimed()], [], [NOTICE(90)]]]) {
    await withHost(async (host) => {
      host.status('busy');
      host.board.tasks.push(...tasks);
      host.controller.lastBoard = undefined;
      await host.poll();
      await host.poll();
      assert.match(host.of('context-defer')[0], /board not loaded yet/);
      assert.deepEqual([host.pasted, host.acts], [[], []]);
      await refreshed(host);
      await refreshed(host);
      assert.deepEqual([host.pasted, host.acts], [pasted, acts]);
    }, { ...ORCHESTRATOR, settings: { nudgeLoops: false } });
  }
});

test('a drop of 5 points re-arms the line, a smaller dip does not, and the restart stays pending', () => withHost(async (host) => {
  host.status('busy');
  host.board.tasks.push(claimed());
  for (const [used, lines] of [[360000, 1], [310000, 1], [370000, 1], [300000, 1], [380000, 2], [390000, 2]]) {
    host.say(usage(used));
    await host.poll();
    assert.equal(host.pasted.length, lines, String(used));
  }
  assert.deepEqual(host.pasted, [NOTICE(36), NOTICE(38)]);
  assert.equal(host.of('context-notice').length, host.of('context-trip').length);
  host.board.tasks.length = 0;
  await refreshed(host);
  assert.deepEqual(host.acts, ['restart orchestrator']);
}, { ...ORCHESTRATOR, used: 1000 }));

test('the line needs neither nudgeLoops nor debug, and a limit of 0 sends none', async () => {
  for (const [percent, lines] of [[35, 1], [0, 0]]) {
    await withHost(async (host) => {
      host.status('busy');
      host.board.tasks.push(claimed());
      await host.poll();
      await refreshed(host);
      assert.equal(host.pasted.length, lines);
      assert.equal(host.of('context-trip').length, lines);
    }, { ...ORCHESTRATOR, settings: { nudgeLoops: false, debug: 'off', 'contextLimit.percent': percent } });
  }
});

test('a role loop never gets the line', () => withHost(async (host) => {
  host.status('busy');
  await host.poll();
  await refreshed(host);
  assert.equal(host.of('context-defer').length, 1);
  assert.deepEqual([host.pasted, host.of('context-notice')], [[], []]);
}));

test('a line that finds no terminal is dropped, logged once and not sent later', () => withHost(async (host) => {
  host.status('busy');
  host.board.tasks.push(claimed());
  host.terminal = false;
  await host.poll();
  assert.deepEqual(host.of('context-notice'), ['orchestrator: no terminal, not sent']);
  host.terminal = true;
  await host.poll();
  await refreshed(host);
  assert.deepEqual(host.pasted, []);
  assert.equal(host.of('context-notice').length, 1);
}, ORCHESTRATOR));

test('jobs are read on every status but named for shell only, and no line holds text of a monitor, an event or a command', () => withHost(async (host) => {
  host.say(monitor('m1', { description: 'SECRET-WATCH' }), command());
  host.say(...event('m1', 'SECRET-EVENT'));
  host.status('busy');
  await host.poll();
  assert.equal(host.jobReads, 1);
  assert.ok(!host.of('loop-unit').join().includes('m1'));
  host.status('shell');
  await host.poll();
  assert.equal(host.jobReads, 2);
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

const HOUR_STOP = { ...UNDER_LIMIT, settings: { 'idleStop.enabled': true, 'idleStop.minutes': 59, 'coldCacheRestart.minutes': 0 } };
const EXPIRED = '[Monitor expired after 30m, SECRET-EXPIRY]';
const SEC = 1000;
const QUESTION = (at = 1) => ['waiting', { waitingFor: 'input needed', statusUpdatedAt: at }];

function timed(name, run, options = HOUR_STOP) {
  test(name, (t) => {
    const T0 = Date.parse('2026-12-27T08:00:00.000Z');
    t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: T0 });
    return withHost(async (host) => {
      host.until = async (ms, polls = true) => {
        while (Date.now() - T0 < ms) {
          t.mock.timers.tick(Math.min(500, ms - (Date.now() - T0)));
          if (polls && (Date.now() - T0) % (30 * SEC) === 0) await host.poll();
          await new Promise((resolve) => setImmediate(resolve));
        }
      };
      host.clock = () => { const since = host.controller.idleStates.get('bugs')?.idleSince; return since === undefined ? undefined : since - T0; };
      host.warned = () => host.controller.idleWarnings.has('bugs');
      host.refresh = async () => { host.controller.observeIdleClocks(host.board); await host.poll(); };
      host.watching = async () => { host.status('shell'); host.say(monitor()); await host.poll(); };
      await run(host);
      assert.ok(!JSON.stringify(host.logged).includes('SECRET'), 'no line holds session text');
    }, options);
  });
}

const STATES = {
  'between two units': [true, (h) => h.status('idle')],
  'between two units, the Orchestrator running': [true, (h) => h.status('idle'), true],
  'an open question': [true, (h) => h.status(...QUESTION())],
  'an open question, the Orchestrator running': [true, (h) => h.status(...QUESTION()), true],
  'only monitors, no Orchestrator': [true, (h) => { h.status('shell'); h.say(monitor('m1', { timeoutMs: 0 })); }],
  'only monitors, the Orchestrator running': [false, (h) => { h.status('shell'); h.say(monitor('m1', { timeoutMs: 0 })); }, true],
  'waiting for something else': [false, (h) => h.status('waiting', { waitingFor: 'permission prompt', statusUpdatedAt: 1 })],
  'waiting without a reason': [false, (h) => h.status('waiting')],
  'a question with a background command open': [false, (h) => { h.status(...QUESTION()); h.say(command()); }],
  'a question with an unreadable transcript': [false, (h) => { h.status(...QUESTION()); h.controller.contextReader.readJobs = async () => undefined; }],
  'a live subagent': [false, (h) => { h.status('idle'); h.controller.contextReader.readSubagents = async () => ({ sessionId: 's1', rows: [{ id: 'a1', description: 'd', type: 'x' }] }); }],
  'a background command': [false, (h) => { h.status('shell'); h.say(monitor(), command()); }],
  'a turn': [false, (h) => h.status('busy')],
  'an unknown status': [false, (h) => h.status('compacting')],
  'an unreadable status': [false, () => {}],
};

for (const [name, [stops, arrange, orchestrator = false]] of Object.entries(STATES)) {
  timed(`idle stop, ${name}: ${stops ? 'stops after the minutes' : 'holds'}`, async (host) => {
    arrange(host);
    await host.poll();
    assert.equal(host.clock(), stops ? 0 : undefined);
    const acts = () => host.acts.filter((act) => act.endsWith(' bugs'));
    await host.until(59 * MIN - SEC);
    assert.deepEqual(acts(), []);
    assert.equal(host.warned(), stops);
    await host.until(62 * MIN);
    assert.deepEqual(acts().slice(0, 1), stops ? ['stop bugs'] : []);
  }, { ...HOUR_STOP, orchestrator });
}

timed('the idle-start and idle-stop lines name the question or the monitors', async (host) => {
  await host.watching();
  assert.match(host.of('idle-start')[0], /^bugs: only monitors open and the Orchestrator is not running, session status "shell"/);
  host.status(...QUESTION());
  await host.poll();
  assert.match(host.of('idle-start')[1], /^bugs: an open question waits for your answer, session status "waiting"/);
  assert.match(host.of('loop-unit').at(-1), /only the idle stop may act$/);
  await host.until(59 * MIN);
  assert.match(host.of('idle-stop')[0], /^bugs idle 59m, an open question waits for your answer, session status "waiting"/);
});

const rearm = (host, id) => host.say(...event(id === 'm2' ? 'm1' : 'm2', EXPIRED), monitor(id));

for (const polled of [true, false]) {
  timed(`an expired and re-armed monitor keeps the clock, the busy turn ${polled ? 'seen' : 'not seen'} by a poll`, async (host) => {
    await host.watching();
    await host.until(30 * MIN + 10 * SEC);
    host.status('busy');
    rearm(host, 'm2');
    if (polled) await host.poll();
    await host.until(30 * MIN + 13 * SEC);
    host.say(...event('m2', 'SECRET-SNAPSHOT'));
    if (polled) await host.poll();
    await host.until(30 * MIN + 15 * SEC);
    host.status('shell');
    await host.until(58 * MIN + 29 * SEC);
    assert.equal(host.clock(), 0);
    assert.equal(host.warned(), false);
    await host.until(58 * MIN + 30 * SEC);
    assert.equal(host.warned(), true);
    await host.until(59 * MIN - 500);
    assert.deepEqual(host.acts, []);
    await host.until(59 * MIN);
    assert.deepEqual(host.acts, ['stop bugs']);
    assert.equal(host.of('idle-keep').length, polled ? 2 : 1);
  });
}

timed('a quiet turn closes an open warning, holds the stop and gets new 30 seconds, not a new wait', async (host) => {
  host.status('shell');
  host.say(monitor('m1', { timeoutMs: 58 * MIN + 40 * SEC }));
  await host.poll();
  await host.until(58 * MIN + 41 * SEC);
  assert.equal(host.warned(), true);
  host.status('busy');
  host.say(...event('m1', EXPIRED));
  await host.poll();
  assert.equal(host.warned(), false);
  assert.match(host.of('idle-hold')[0], /warning closed, clock kept$/);
  await host.until(70 * MIN + 10 * SEC);
  assert.deepEqual([host.acts, host.of('idle-warn').length, host.clock()], [[], 1, 0], 'nothing while the turn is busy');
  assert.equal(host.of('idle-keep').length, 1);
  host.status('idle');
  await host.poll();
  await host.until(70 * MIN + 11 * SEC);
  assert.equal(host.warned(), true);
  await host.until(70 * MIN + 39 * SEC);
  assert.deepEqual(host.acts, []);
  await host.until(70 * MIN + 42 * SEC);
  assert.deepEqual(host.acts, ['stop bugs']);
});

timed('a quiet turn found only by the read before the stop closes the warning as well', async (host) => {
  host.status('shell');
  host.say(monitor('m1', { timeoutMs: 58 * MIN + 40 * SEC }));
  await host.poll();
  await host.until(58 * MIN + 45 * SEC);
  host.status('busy');
  host.say(...event('m1', EXPIRED));
  await host.until(59 * MIN, false);
  assert.deepEqual([host.acts, host.warned(), host.clock()], [[], false, 0]);
  await host.until(59 * MIN + 10 * SEC);
  host.status('idle');
  await host.until(59 * MIN + 31 * SEC);
  assert.equal(host.warned(), true);
  await host.until(60 * MIN + 1 * SEC);
  assert.deepEqual(host.acts, ['stop bugs']);
});

timed('between a deadline and its expiry notice the clock stays and nothing stops', async (host) => {
  host.status('shell');
  host.say(monitor('m1', { timeoutMs: 58 * MIN }));
  await host.poll();
  await host.until(61 * MIN);
  assert.deepEqual([host.clock(), host.acts, host.warned()], [0, [], false]);
  host.status('busy');
  host.say(...event('m1', EXPIRED));
  await host.poll();
  host.status('idle');
  await host.poll();
  assert.equal(host.clock(), 0);
  await host.until(61 * MIN + 31 * SEC);
  assert.deepEqual(host.acts, ['stop bugs']);
});

const RESETS = {
  'a second event of a monitor': (h) => h.say(...event('m1', 'SECRET')),
  'user input': (h) => h.say(typed()),
  'a started background command that ended': (h) => h.say({ ...command() }, ended('b1')),
  'a started subagent': (h) => h.say(started({ agentId: 'a1' })),
};

for (const [name, act] of Object.entries(RESETS)) {
  timed(`${name} starts a new clock, though the turn lay between two polls`, async (host) => {
    host.status('shell');
    host.say(monitor('m1', { timeoutMs: 0 }), ...event('m1', 'SECRET-SNAPSHOT'));
    await host.poll();
    await host.until(20 * MIN + 10 * SEC);
    assert.equal(host.clock(), 0);
    act(host);
    await host.until(20 * MIN + 30 * SEC);
    assert.equal(host.clock(), 20 * MIN + 30 * SEC);
    assert.match(host.of('idle-reset').at(-1), /new activity in the session/);
  });
}

timed('a first event queued more than 5 seconds after arming starts a new clock', async (host) => {
  await host.watching();
  await host.until(5 * SEC + 500);
  host.say(...event('m1', 'SECRET'));
  await host.until(30 * SEC);
  assert.equal(host.clock(), 30 * SEC);
});

timed('a question answered and followed by a new one between two polls starts a new clock', async (host) => {
  host.status(...QUESTION(1));
  await host.poll();
  await host.until(20 * MIN);
  assert.equal(host.clock(), 0);
  host.status(...QUESTION(2));
  await host.poll();
  assert.equal(host.clock(), 20 * MIN);
  assert.match(host.of('idle-reset').at(-1), /a new question is open/);
});

timed('events only queued while a question is open keep its clock', async (host) => {
  host.say(monitor('m1', { timeoutMs: 0 }));
  host.status(...QUESTION());
  await host.poll();
  for (let i = 1; i < 58; i++) {
    await host.until(i * MIN);
    host.say(queuedEvent('m1', 'SECRET'));
  }
  assert.equal(host.clock(), 0);
  await host.until(59 * MIN);
  assert.deepEqual(host.acts, ['stop bugs']);
});

for (const [when, at] of [['the clock', 30 * MIN], ['the warning', 58 * MIN + 40 * SEC]]) {
  timed(`the Orchestrator starting during ${when} prevents the stop of a monitor-only loop`, async (host) => {
    host.status('shell');
    host.say(monitor('m1', { timeoutMs: 0 }));
    await host.poll();
    await host.until(at);
    assert.equal(host.warned(), at > 58 * MIN);
    host.orchestrator = true;
    await host.refresh();
    assert.deepEqual([host.clock(), host.warned()], [undefined, false]);
    assert.equal(host.of('idle-hold').length, at > 58 * MIN ? 1 : 0);
    await host.until(65 * MIN);
    assert.deepEqual(host.acts, []);
    host.orchestrator = false;
    await host.refresh();
    assert.equal(host.clock(), 65 * MIN, 'a new clock once it stopped');
  });
}

timed('a status that turned busy after the last poll is read before the stop and prevents it', async (host) => {
  host.status(...QUESTION());
  await host.poll();
  await host.until(58 * MIN + 45 * SEC);
  host.status('busy');
  await host.until(59 * MIN + SEC, false);
  assert.deepEqual([host.acts, host.warned(), host.clock()], [[], false, undefined]);
  assert.match(host.of('idle-hold')[0], /no open question seen any more during the idle warning, stop cancelled$/);
});

timed('a session that cannot be read before the stop is not stopped', async (host) => {
  host.status('idle');
  await host.poll();
  await host.until(58 * MIN + 45 * SEC);
  host.controller.contextReader.readStatus = async () => { throw new Error('gone'); };
  await host.until(59 * MIN + SEC, false);
  assert.deepEqual([host.acts, host.warned()], [[], false]);
});

timed('Cancel while the session is read before the stop keeps the loop and its question', async (host) => {
  host.status(...QUESTION());
  await host.poll();
  await host.until(58 * MIN + 45 * SEC);
  const { stamp: warning } = host.controller.idleWarnings.get('bugs');
  const read = host.controller.contextReader.readStatus;
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  host.controller.contextReader.readStatus = async (...a) => { await gate; return read(...a); };
  await host.until(59 * MIN, false);
  assert.deepEqual(host.acts, []);
  host.controller.onIdleKeep('bugs', warning);
  release();
  await host.until(59 * MIN + 30 * SEC);
  assert.deepEqual([host.acts, host.clock(), host.warned()], [[], 59 * MIN, false]);
});

timed('the read before the stop waits for a running poll', async (host) => {
  host.status('idle');
  await host.poll();
  await host.until(58 * MIN + 45 * SEC);
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const read = host.controller.contextReader.read;
  host.controller.contextReader.read = async (...a) => { await gate; return read(...a); };
  const poll = host.poll();
  const before = host.statusReads;
  await host.until(59 * MIN + SEC, false);
  assert.deepEqual([host.acts, host.statusReads <= before + 1], [[], true]);
  release();
  await poll;
  await host.until(59 * MIN + 2 * SEC, false);
  assert.deepEqual(host.acts, ['stop bugs']);
});

timed('a quiet turn does not carry a clock over the start of the Orchestrator', async (host) => {
  await host.watching();
  await host.until(30 * MIN + SEC);
  host.status('busy');
  host.say(...event('m1', EXPIRED));
  await host.poll();
  assert.equal(host.clock(), 0);
  host.orchestrator = true;
  await host.refresh();
  assert.equal(host.clock(), undefined);
});
