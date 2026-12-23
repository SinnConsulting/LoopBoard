'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const studio = path.join(root, 'docs', 'showcase', 'studio');
const { Host } = require(path.join(studio, 'lib', 'host.js'));
const { Terminals, spawnLine } = require(path.join(studio, 'lib', 'terminal.js'));
const { files } = require(path.join(studio, 'lib', 'workspace.js'));
const { LOOP_JSON } = require(path.join(studio, 'lib', 'roles.js'));
const { pickNames, runPool, describeFailures } = require(path.join(studio, 'lib', 'run.js'));
const { LOOPS } = require('../out-test/model.js');
const { parseRoleLoops, roleLoopEntries } = require('../out-test/roleloops.js');
const { openSidebar, startBoard } = require('./board-page.js');

const read = (...p) => fs.readFileSync(path.join(root, ...p), 'utf8');
const newHost = () => new Host({ files: { ...files(['t-4f2a', 't-5e61', 't-a13f', 't-7b3e']), 'LOOP.json': LOOP_JSON } });
const ROLES = roleLoopEntries(parseRoleLoops(LOOP_JSON));

test('the mini host draws exactly the loops the extension has: its built-in ones and the LOOP.json entries', () => {
  const web = newHost().webBoard();
  assert.deepEqual(web.loops.map((l) => [l.id, l.name]), [...LOOPS.map((l) => [l.id, l.label]), ...ROLES.map((e) => [e.id, e.label])]);
  assert.deepEqual(web.loops.map((l) => !!l.role), [false, true, true, true]);
  assert.ok(web.loops.every((l) => !l.problem));
  assert.deepEqual(new Host({ files: files([]) }).webBoard().loops.map((l) => l.id), LOOPS.map((l) => l.id), 'no LOOP.json, no role rows');
  assert.throws(() => newHost().loop('sonnet'), /draws no loop "sonnet"/);
});

function sidebarLoopMessages() {
  const source = read('media', 'sidebar.js');
  const direct = [...source.matchAll(/type: '(\w+)', loop: /g)].map((m) => m[1]);
  const buttons = [...source.matchAll(/actionBtn\('\w+', [^\n]*, '(\w+)', SVG\./g)].map((m) => m[1]);
  return [...new Set([...direct, ...buttons])].sort();
}

test('the mini host understands every loop message the sidebar sends', async () => {
  const types = sidebarLoopMessages();
  assert.deepEqual(types, ['armRestart', 'clearRestart', 'openLoopState', 'recycleLoop', 'revealTerminal', 'spawnLoop', 'stopLoop'], 'a new loop message needs an answer in docs/showcase/studio/lib/host.js');
  for (const loop of ['orchestrator', 'news']) {
    const host = newHost();
    const row = () => host.webBoard().loops.find((l) => l.id === loop);
    const send = (type, over) => host.receive('sidebar', { type, loop, ...over });
    await send('spawnLoop');
    assert.equal(row().running, true);
    host.loop(loop).context.used = 300000;
    assert.equal(row().context.percent, 30);
    await send('recycleLoop');
    assert.equal(row().context.percent, 2, 'a restart is a fresh context');
    await send('armRestart', { action: 'restart', minutes: '30', repeat: true, force: false });
    assert.match(row().restart.label, /^restart in 30m · every 30m/);
    await send('clearRestart');
    assert.equal(row().restart, null);
    await send('revealTerminal');
    await send('openLoopState');
    assert.deepEqual(host.revealed, { type: 'openLoopState', loop });
    await send('stopLoop');
    assert.equal(row().running, false);
  }
  for (const type of types) await assert.rejects(newHost().receive('sidebar', { type, model: 'opus', loop: undefined, action: 'stop', minutes: '5' }), /draws no loop/, type + ' for a loop that does not exist');
  await assert.rejects(newHost().receive('sidebar', { type: 'pauseLoop', loop: 'news' }), /does not know the sidebar message "pauseLoop"/);
});

test('a click in the real sidebar on the mini host payload is a message the mini host answers', async () => {
  const host = newHost();
  const page = openSidebar(host.webBoard());
  const wrap = page.all('.loop-wrap').find((w) => w.textContent.startsWith('News radar'));
  wrap.querySelectorAll('button')[0].dispatch('click');
  assert.deepEqual(page.posted, [{ type: 'spawnLoop', loop: 'news' }]);
  await host.receive('sidebar', page.posted[0]);
  assert.equal(host.webBoard().loops.find((l) => l.id === 'news').running, true);
});

test('the mini host keeps the position and the size of the story panel, and answers what the board sends for them', async () => {
  const host = newHost();
  assert.deepEqual(host.webBoard().storyPanel, { position: 'right', sizes: {} });
  const page = startBoard({ openId: 't-4f2a' });
  page.send({ type: 'board', board: host.webBoard() });
  page.posted.length = 0;
  page.button('Move the panel to the bottom').dispatch('click');
  page.all('.stage')[0].getBoundingClientRect = () => ({ width: 1000, height: 600 });
  page.all('.panel-edge')[0].dispatch('dblclick');
  assert.deepEqual(page.posted.map((m) => m.type), ['panelPosition', 'panelSize']);
  for (const msg of page.posted) await host.receive('board', msg);
  assert.deepEqual(host.webBoard().storyPanel, { position: 'bottom', sizes: { bottom: 340 } });
  const phase = [];
  host.post = async (frame, msg) => { phase.push([frame, msg.type, msg.columns]); };
  await host.receive('sidebar', { type: 'reveal', columns: 'review' });
  assert.deepEqual(phase, [['board', 'reveal', 'review']]);
});

test('an error in the mini host fails the scene that caused it', async () => {
  const host = newHost();
  host.track(host.receive('board', { type: 'nonsense' }));
  await assert.rejects(host.idle(), /does not know the board message "nonsense"/);
});

test('the terminals show the lines the extension sends, the Orchestrator and a role loop', () => {
  const host = newHost();
  assert.match(spawnLine('orchestrator', host).shell, /^claude --permission-mode auto --model 'opus' .*'\/loop 5m You are the LoopBoard orchestrator, /);
  assert.match(spawnLine('news', host).shell, /^claude --permission-mode auto --model 'haiku' --effort low --name loopboard-acme-api-news-[0-9a-z]{4} '\/loop 30m \/news-fetch'$/);
  const term = new Terminals(null, host);
  assert.deepEqual(['orchestrator', 'news'].map((id) => term.open(id).label), ['Claude Orchestrator', 'Claude News radar']);
});

test('the settings page of the mini host carries the role loops section', async () => {
  const host = newHost();
  let sent;
  host.post = async (page, msg) => { if (page === 'settings') sent = msg; };
  await host.postSettings();
  assert.deepEqual(sent.roleLoops.rows.map((r) => r.id), ['news', 'security', 'triage']);
});

test('a plain run records the showcase scenes only; an article is recorded when it is named; an unknown name is an error', () => {
  const scenes = ['02-b', '01-a'];
  const articles = ['v4-1-x', 'v4-2-y'];
  assert.deepEqual(pickNames(scenes, articles, []), ['01-a', '02-b']);
  assert.deepEqual(pickNames(scenes, articles, ['v4']), articles);
  assert.deepEqual(pickNames(scenes, articles, ['02', 'v4-1']), ['02-b', 'v4-1-x']);
  assert.throws(() => pickNames(scenes, articles, ['99']), /no scene starts with 99/);
  for (const f of fs.readdirSync(path.join(studio, 'scenes'))) {
    const scene = require(path.join(studio, 'scenes', f));
    assert.equal(scene.out, undefined, f + ' writes to docs/showcase/gifs');
    const width = scene.crop ? scene.crop.width : (scene.viewport || { width: 1000 }).width;
    assert.ok(width <= 1000, `${f} is ${width}px wide`);
  }
});

test('a failing scene does not stop the others, and every failure is named', async () => {
  const done = [];
  let running = 0;
  let most = 0;
  const failed = await runPool(['a', 'b', 'c', 'd', 'e'], 2, async (name) => {
    most = Math.max(most, ++running);
    await new Promise((r) => setTimeout(r, 2));
    running--;
    if (name === 'b' || name === 'd') throw new Error('no button ' + name + '\n  at somewhere');
    done.push(name);
  });
  assert.deepEqual(done, ['a', 'c', 'e']);
  assert.equal(most, 2);
  assert.equal(describeFailures(failed, 5), '2 of 5 scenes failed\n  b: no button b\n  d: no button d');
  assert.equal(describeFailures([], 5), '');
  const record = read('docs', 'showcase', 'studio', 'record.js');
  assert.match(record, /if \(failed\.length\) \{\n\s*console\.error\(describeFailures\(failed, names\.length\)\);\n\s*process\.exitCode = 1;/);
});

test('no scene or article clicks a phase tab, sets a state of the tab layout or reads a loop by its model; every locator has a user', () => {
  for (const [name] of Object.entries(require(path.join(studio, 'lib', 'ui.js')))) {
    const users = ['scenes', 'articles'].flatMap((dir) => fs.readdirSync(path.join(studio, dir)).map((f) => read('docs', 'showcase', 'studio', dir, f)));
    assert.ok(users.some((text) => text.includes('ui.' + name)), 'lib/ui.js: ' + name + ' has a user');
  }
  for (const dir of ['scenes', 'articles']) {
    for (const f of fs.readdirSync(path.join(studio, dir))) {
      const text = read('docs', 'showcase', 'studio', dir, f);
      assert.doesNotMatch(text, /\.tab-label|collapsedDefault|ui\.tab\(|msg\.model/, f);
    }
  }
});
