const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const R = require('../out-test/roleloops');
const { loopTerminalName } = require('../out-test/loop');
const { spawnSessionName, sessionSuffix } = require('../out-test/context');

const root = path.resolve(__dirname, '..');
const file = (loops) => JSON.stringify({ loops });
const parse = (loops) => R.parseRoleLoops(file(loops));
const ORCH = { model: 'opus', effort: 'low' };

test('no file content, an empty object list or an empty file yields no entries', () => {
  for (const text of ['', '  \n', file([])]) {
    const p = R.parseRoleLoops(text);
    assert.equal(p.ok, true, text);
    assert.deepEqual(p.entries, []);
  }
});

test('a file that does not parse, or has no loops array, is one file-level error and never throws', () => {
  for (const text of ['{', '{"loops": [}', '[]', 'null', '"x"', '{}', '{"loops": {}}', '{"loops": [1,],}', '// c\n{"loops": []}']) {
    const p = R.parseRoleLoops(text);
    assert.equal(p.ok, false, text);
    assert.equal(typeof p.error, 'string');
    assert.ok(p.error.length > 0);
    assert.deepEqual(R.roleLoopEntries(p), []);
    assert.deepEqual(R.configuredRoleIds(p), []);
  }
});

test('valid entries keep array order, resolve their label and ignore unknown keys', () => {
  const p = parse([
    { id: 'steward', name: 'Steward billing', command: '/steward billing-migration', model: 'opus', effort: 'medium', state: '.loopboard/loops/steward.md', extra: 1 },
    { id: 'docs2', command: '/docs' },
  ]);
  assert.equal(p.ok, true);
  assert.deepEqual(p.entries.map((e) => [e.id, e.label, e.problems.length, e.matchByName]), [
    ['steward', 'Steward billing', 0, true],
    ['docs2', 'docs2', 0, true],
  ]);
  assert.equal(p.entries[0].state, '.loopboard/loops/steward.md');
  assert.deepEqual(R.configuredRoleIds(p), ['steward', 'docs2']);
});

test('every invalid entry is flagged with a reason while the others keep working', () => {
  const bad = [
    'nope',
    [],
    { id: 5, command: '/x' },
    { id: 'Bad', command: '/x' },
    { id: '1abc', command: '/x' },
    { id: 'a-b', command: '/x' },
    { id: 'a'.repeat(25), command: '/x' },
    { id: 'orchestrator', command: '/x' },
    { id: 'nocmd' },
    { id: 'slash', command: 'steward' },
    { id: 'multi', command: '/a\n/b' },
    { id: 'ctrl', command: '/a\u0007' },
    { id: 'long', command: '/' + 'x'.repeat(300) },
    { id: 'model', command: '/x', model: 'gpt' },
    { id: 'effort', command: '/x', effort: 'huge' },
    { id: 'abs', command: '/x', state: '/etc/passwd' },
    { id: 'dots', command: '/x', state: 'a/../../b.md' },
    { id: 'drive', command: '/x', state: 'C:/x.md' },
    { id: 'emptyname', command: '/x', name: '' },
    { id: 'longname', command: '/x', name: 'n'.repeat(41) },
    { id: 'ctrlname', command: '/x', name: 'a\nb' },
    { id: 'lead', command: '/x', name: ' a' },
    { id: 'trail', command: '/x', name: 'a ' },
    { id: 'numname', command: '/x', name: 7 },
  ];
  const p = parse([{ id: 'good', command: '/good' }, ...bad]);
  assert.equal(p.ok, true);
  assert.equal(p.entries.length, bad.length + 1);
  assert.deepEqual(p.entries[0].problems, []);
  for (const e of p.entries.slice(1)) assert.ok(e.problems.length > 0, JSON.stringify(e));
  assert.ok(R.isStartable(R.roleEntry('good', p.entries)));
});

test('a 300-character command and a 40-character name count code points, as the schema does', () => {
  const p = parse([
    { id: 'a', command: '/' + 'x'.repeat(299) },
    { id: 'b', command: '/x', name: '😀'.repeat(40) },
    { id: 'c', command: '/x', name: '😀'.repeat(41) },
    { id: 'd', command: '/it\'s a "test" $(x) `y` ; z' },
  ]);
  assert.deepEqual(p.entries.map((e) => e.problems.length > 0), [false, false, true, false]);
});

test('duplicate ids and labels flag the later entry; reserved labels are flagged ignoring case, also by id', () => {
  const p = parse([
    { id: 'one', command: '/x', name: 'Shared' },
    { id: 'one', command: '/y' },
    { id: 'two', command: '/x', name: 'shared' },
    { id: 'three', command: '/x', name: 'Orchestrator' },
    { id: 'four', command: '/x', name: 'SONNET' },
    { id: 'opus', command: '/x' },
    { id: 'fable', command: '/x', name: 'Fine' },
  ]);
  const [first, dupId, dupLabel, orch, sonnet, opus, fable] = p.entries;
  assert.deepEqual(first.problems, []);
  assert.equal(first.matchByName, true);
  for (const e of [dupId, dupLabel, orch, sonnet, opus]) {
    assert.ok(e.problems.length > 0, e.label);
    assert.equal(e.matchByName, false, e.label);
  }
  assert.equal(dupId.validId, false);
  assert.deepEqual(fable.problems, []);
  assert.deepEqual(R.RESERVED_ROLE_LABELS, ['Orchestrator', 'Opus', 'Sonnet', 'Fable']);
});

test('a flagged row is labelled by a passing name, else a valid id, else its position', () => {
  const p = parse([
    { id: 'x', command: 'bad', name: 'Good name' },
    { id: 'y', command: 'bad', name: ' bad' },
    { id: 'BAD', command: 'bad' },
    { id: 'z', command: '/z', name: 'a\nb' },
  ]);
  assert.deepEqual(p.entries.map((e) => e.label), ['Good name', 'y', 'entry 3', 'z']);
  assert.equal(p.entries[3].matchByName, false);
  for (const e of p.entries) assert.ok(!R.describeRoleProblem(e).includes('\n'), 'a reason never holds a raw newline');
});

test('terminal names: one naming function, the Claude prefix shared with the Orchestrator', () => {
  assert.equal(R.roleTerminalName('Orchestrator'), loopTerminalName('orchestrator'));
  const { entries } = parse([{ id: 'steward', name: 'Steward billing', command: '/s' }, { id: 'plain', command: '/p' }]);
  assert.equal(R.terminalNameOf('orchestrator', entries), 'Claude Orchestrator');
  assert.equal(R.terminalNameOf('steward', entries), 'Claude Steward billing');
  assert.equal(R.terminalNameOf('plain', entries), 'Claude plain');
  assert.equal(R.terminalNameOf('gone', entries), 'Claude gone');
  assert.equal(R.terminalNameOf('orchestrator', []), 'Claude Orchestrator');
});

test('pickLoopTerminal: an entry named Orchestrator never reaches the Orchestrator terminal, before or after a reload', () => {
  const { entries } = parse([{ id: 'imposter', name: 'Orchestrator', command: '/x' }, { id: 'opus', command: '/x' }]);
  const orch = { name: 'Claude Orchestrator' };
  const legacy = { name: 'Claude Opus' };
  const open = [orch, legacy];
  assert.equal(R.pickLoopTerminal('imposter', entries, open, new Map()), undefined);
  assert.equal(R.pickLoopTerminal('opus', entries, open, new Map()), undefined);
  assert.equal(R.pickLoopTerminal('orchestrator', entries, open, new Map()), orch);
  assert.equal(R.pickLoopTerminal('imposter', entries, open, new Map([['orchestrator', orch]])), undefined);
});

test('pickLoopTerminal: rename keeps the owned terminal, a swap never hands one loop another loop terminal', () => {
  const a = { name: 'Claude Alpha' };
  const b = { name: 'Claude Beta' };
  const open = [a, b];
  const owned = new Map([['one', a], ['two', b]]);
  const renamed = parse([{ id: 'one', name: 'Gamma', command: '/x' }, { id: 'two', name: 'Beta', command: '/x' }]).entries;
  assert.equal(R.pickLoopTerminal('one', renamed, open, owned), a);
  const swapped = parse([{ id: 'one', name: 'Beta', command: '/x' }, { id: 'two', name: 'Alpha', command: '/x' }]).entries;
  assert.equal(R.pickLoopTerminal('one', swapped, open, owned), a);
  assert.equal(R.pickLoopTerminal('two', swapped, open, owned), b);
  const onlyOne = new Map([['one', a]]);
  const takeover = parse([{ id: 'one', name: 'Gamma', command: '/x' }, { id: 'two', name: 'Alpha', command: '/x' }]).entries;
  assert.equal(R.pickLoopTerminal('two', takeover, open, onlyOne), undefined, 'Alpha is owned by one');
  assert.equal(R.pickLoopTerminal('one', takeover, [b], onlyOne), undefined, 'a closed owned terminal is not returned');
});

test('pickLoopTerminal after a reload finds a role terminal by the name its entry has now', () => {
  const t = { name: 'Claude Steward billing' };
  const zsh = { name: 'zsh' };
  const plain = { name: 'Steward billing' };
  const { entries } = parse([{ id: 'steward', name: 'Steward billing', command: '/s' }]);
  assert.equal(R.pickLoopTerminal('steward', entries, [zsh, plain, t], new Map()), t);
  const renamed = parse([{ id: 'steward', name: 'New name', command: '/s' }]).entries;
  assert.equal(R.pickLoopTerminal('steward', renamed, [zsh, plain, t], new Map()), undefined);
  assert.equal(R.pickLoopTerminal('unknown', entries, [{ name: 'Claude unknown' }], new Map()), undefined);
});

test('resolveRoleLoop falls back to the orchestrator model and effort', () => {
  const { entries } = parse([{ id: 'a', command: '/a' }, { id: 'b', command: '/b', model: 'haiku', effort: 'max' }]);
  assert.deepEqual(R.resolveRoleLoop(entries[0], ORCH), { model: 'opus', effort: 'low' });
  assert.deepEqual(R.resolveRoleLoop(entries[1], ORCH), { model: 'haiku', effort: 'max' });
});

test('buildRoleLoopLine pins the launch line, escapes an apostrophe and refuses hostile values', () => {
  const name = spawnSessionName('steward', 'My App', sessionSuffix(0.5));
  assert.equal(
    R.buildRoleLoopLine('acceptEdits', 'opus', 'medium', name, "/steward it's done"),
    "claude --permission-mode acceptEdits --model 'opus' --effort medium --name loopboard-my-app-steward-8000 '/steward it'\\''s done'"
  );
  assert.equal(
    R.buildRoleLoopLine('auto; rm -rf ~', 'haiku', 'max; x', name, '/s'),
    "claude --permission-mode auto --model 'haiku' --effort low --name loopboard-my-app-steward-8000 '/s'"
  );
  assert.equal(R.buildRoleLoopLine('auto', "opus' ; x '", 'low', name, '/s'), undefined);
  assert.equal(R.buildRoleLoopLine('auto', 'opus', 'low', 'x; rm -rf ~', '/s'), undefined);
  assert.equal(R.buildRoleLoopLine('auto', 'opus', 'low', name, '/s\nrm -rf ~'), undefined);
  assert.equal(R.buildRoleLoopLine('auto', 'opus', 'low', name, 'rm -rf ~'), undefined);
  const hostile = R.buildRoleLoopLine('auto', 'opus', 'low', name, "/s '$(touch x)' `y`; z");
  assert.equal(hostile, "claude --permission-mode auto --model 'opus' --effort low --name loopboard-my-app-steward-8000 '/s '\\''$(touch x)'\\'' `y`; z'");
  assert.ok(!R.buildRoleLoopLine('bypassPermissions', 'opus', 'low', name, '/s').includes('LOOP'), 'the permission mode is the user setting');
});

test('the display name never reaches the shell line or --name', () => {
  const line = (entry) => {
    const e = parse([entry]).entries[0];
    const r = R.resolveRoleLoop(e, ORCH);
    return R.buildRoleLoopLine('auto', r.model, r.effort, spawnSessionName(e.id, 'proj', '00ff'), e.command);
  };
  const base = { id: 'steward', command: '/steward x', model: 'sonnet', effort: 'high' };
  const plain = line(base);
  assert.ok(plain);
  for (const name of ["it's \"q\"; $(rm -rf ~) `id`", 'Steward billing', 'a\nb']) assert.equal(line({ ...base, name }), plain, name);
});

test('diffRoleLoops names added, removed, renamed and changed ids, and what a running terminal keeps', () => {
  const before = parse([
    { id: 'a', command: '/a', name: 'A' },
    { id: 'b', command: '/b' },
    { id: 'c', command: '/c' },
  ]).entries;
  const after = parse([
    { id: 'a', command: '/a', name: 'Alpha' },
    { id: 'c', command: '/c2' },
    { id: 'd', command: '/d' },
  ]).entries;
  const d = R.diffRoleLoops(before, after, (id) => id === 'a' || id === 'b');
  assert.deepEqual(d.removed, ['b']);
  assert.match(d.detail, /renamed a "A" -> "Alpha" \(running: its terminal keeps its tab name until the next restart\)/);
  assert.match(d.detail, /changed c/);
  assert.match(d.detail, /added d/);
  assert.match(d.detail, /removed b \(its terminal stays open, its schedule is cancelled\)/);
  assert.deepEqual(R.diffRoleLoops(after, after, () => true), { detail: '', removed: [] });
});

test('quoteForLog never lets a newline through and caps the length', () => {
  assert.equal(R.oneLine('bad\r\nJSON at\nline 2'), 'bad\\nJSON at\\nline 2');
  assert.equal(R.quoteForLog('a\nb'), '"a\\nb"');
  assert.ok(R.quoteForLog('x'.repeat(200)).length <= 60);
});

const schema = JSON.parse(fs.readFileSync(path.join(root, 'media', 'loop.schema.json'), 'utf8'));
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

test('package.json contributes the LOOP.json schema', () => {
  assert.deepEqual(manifest.contributes.jsonValidation, [{ fileMatch: '.loopboard/LOOP.json', url: './media/loop.schema.json' }]);
});

test('the schema equals the host field checks', () => {
  assert.deepEqual(schema.required, ['loops']);
  const item = schema.properties.loops.items;
  assert.deepEqual(item.required, ['id', 'command']);
  assert.equal(item.additionalProperties, false);
  const p = item.properties;
  assert.deepEqual(Object.keys(p).sort(), ['command', 'effort', 'id', 'model', 'name', 'state']);
  for (const k of Object.keys(p)) {
    assert.equal(p[k].type, 'string', k);
    assert.ok(p[k].description, k);
  }
  assert.deepEqual(p.model.enum, [...R.ROLE_MODELS]);
  assert.deepEqual(p.model.enum, ['opus', 'sonnet', 'fable', 'haiku']);
  assert.deepEqual(p.effort.enum, [...R.ROLE_EFFORTS]);
  assert.deepEqual(p.effort.enum, ['low', 'medium', 'high', 'xhigh', 'max']);
  assert.equal(p.id.pattern, R.ROLE_ID_PATTERN);
  assert.equal(p.id.maxLength, R.ROLE_ID_MAX);
  assert.equal(p.command.pattern, R.ROLE_COMMAND_PATTERN);
  assert.equal(p.command.maxLength, R.ROLE_COMMAND_MAX);
  assert.equal(p.name.pattern, R.ROLE_NAME_PATTERN);
  assert.equal(p.name.minLength, 1);
  assert.equal(p.name.maxLength, R.ROLE_NAME_MAX);
  assert.equal(p.name.maxLength, 40);
  assert.equal(p.state.pattern, R.ROLE_STATE_PATTERN);
});

test('the schema patterns agree with the host on sample values', () => {
  const p = schema.properties.loops.items.properties;
  const re = (k) => new RegExp(p[k].pattern, 'u');
  const cases = {
    id: ['steward', 'a', 'Abc', 'a-b', '1a', ''],
    name: ['Steward billing', 'Ärger ✓', ' a', 'a ', 'a\tb', ''],
    command: ['/steward x', 'steward', '/a\nb'],
    state: ['.loopboard/loops/a.md', '/abs', '..', 'a/../b', 'C:/x'],
  };
  const host = { id: R.isRoleLoopId, name: R.isValidRoleName, command: R.isValidRoleCommand, state: R.isValidStatePath };
  for (const [k, values] of Object.entries(cases)) {
    for (const v of values) assert.equal(re(k).test(v), host[k](v), `${k} ${JSON.stringify(v)}`);
  }
});

test('exactly one store method writes LOOP.json, through atomicWrite, and the template does not mention it', () => {
  const store = fs.readFileSync(path.join(root, 'src', 'store.ts'), 'utf8');
  const uses = [...store.matchAll(/this\.roleLoopsUri\b.{0,2}/g)].map((m) => m[0]);
  assert.deepEqual(uses, ['this.roleLoopsUri =', 'this.roleLoopsUri;', 'this.roleLoopsUri),', 'this.roleLoopsUri, ', 'this.roleLoopsUri);']);
  assert.equal(store.split('atomicWrite(this.roleLoopsUri').length - 1, 1);
  const writer = store.match(/\n  async writeRoleLoop\([\s\S]*?\n  \}\n/);
  assert.ok(writer && writer[0].includes('await this.atomicWrite(this.roleLoopsUri, result.text);'), 'the one write sits in writeRoleLoop');
  assert.ok(!fs.readFileSync(path.join(root, 'media', 'template-loop.md'), 'utf8').includes('LOOP.json'));
});

const { busyLoops } = require('../out-test/schedule');
const controllerSrc = fs.readFileSync(path.join(root, 'src', 'controller.ts'), 'utf8');
function methodBody(name) {
  const start = Math.max(controllerSrc.indexOf(`  private ${name}(`), controllerSrc.indexOf(`  private async ${name}(`));
  assert.ok(start >= 0, `src/controller.ts must define ${name}`);
  let depth = 0;
  for (let i = controllerSrc.indexOf('{', controllerSrc.indexOf(')', start)); i < controllerSrc.length; i++) {
    if (controllerSrc[i] === '{') depth++;
    else if (controllerSrc[i] === '}' && --depth === 0) return controllerSrc.slice(start, i + 1);
  }
  throw new Error('unbalanced ' + name);
}

test('context action and zone tooltip: the Orchestrator follows the setting, a role loop is always restarted', () => {
  const { describeThreshold } = require('../out-test/context');
  for (const configured of ['clear', 'recycle']) {
    assert.equal(R.contextActionFor('orchestrator', configured), configured);
    assert.equal(R.contextActionFor('scout', configured), 'recycle');
    assert.equal(describeThreshold(35, R.contextActionFor('scout', configured)), 'restart at 35%');
    assert.equal(R.describeContextFire('orchestrator', configured), configured);
  }
  assert.equal(describeThreshold(35, R.contextActionFor('orchestrator', 'clear')), '/clear at 35%');
  assert.equal(describeThreshold(35, R.contextActionFor('orchestrator', 'recycle')), 'restart at 35%');
  assert.equal(describeThreshold(0, R.contextActionFor('scout', 'recycle')), '');
  assert.equal(R.describeContextFire('scout', 'recycle'), 'recycle');
  assert.equal(R.describeContextFire('scout', 'clear'), 'recycle (contextLimit.action clear does not apply to a role loop)');
});

test('context label: a role loop waits for a subagent, the Orchestrator keeps its text', () => {
  const { describeContext } = require('../out-test/context');
  for (const pending of [false, true]) {
    assert.equal(R.describeLoopContext('orchestrator', 70000, 200000, pending), describeContext(70000, 200000, pending));
  }
  assert.equal(R.describeLoopContext('scout', 70000, 200000, false), describeContext(70000, 200000));
  assert.equal(R.describeLoopContext('scout', 70000, 200000, true), 'ctx 70k / 200k · 35% · restart waiting for subagent');
  assert.equal(R.contextWaitNote('orchestrator'), 'restart waiting for task');
  assert.equal(R.contextWaitNote('scout'), 'restart waiting for subagent');
});

test('contextStep: under the limit nothing, not startable skip, busy defer, else fire', () => {
  for (const s of [false, true]) for (const b of [false, true]) assert.equal(R.contextStep(false, s, b), 'none');
  assert.equal(R.contextStep(true, false, false), 'skip');
  assert.equal(R.contextStep(true, false, true), 'skip');
  assert.equal(R.contextStep(true, true, true), 'defer');
  assert.equal(R.contextStep(true, true, false), 'fire');
});

test('busyLoops holds a role loop only for its own live subagents', () => {
  assert.ok(!busyLoops([{ phase: 'inprogress' }], []).includes('scout'), 'a task In Progress does not hold a role loop');
  assert.deepEqual(busyLoops([], ['scout']), ['scout'], 'a role subagent does not hold the Orchestrator');
  assert.deepEqual(busyLoops([{ phase: 'inprogress' }], ['scout']).sort(), ['orchestrator', 'scout']);
  assert.ok(!busyLoops([], ['other']).includes('scout'));
});

test('controller: role rows get the zone, the trip covers every loop, the fire is guarded by canSpawn', () => {
  const build = methodBody('buildWebBoard');
  assert.ok(!build.includes('l.role ? 0'), 'a role row has a restart zone');
  assert.match(build, /describeThreshold\(threshold, contextActionFor\(l\.id, cfg\.contextAction\)\)/);
  assert.ok(!build.includes("'restart waiting for task'"));
  const poll = methodBody('pollContextOnce');
  assert.ok(!poll.includes('if (!isBuiltinLoop(loop)) continue;'), 'the trip is evaluated for role loops too');
  const step = poll.indexOf('contextStep(');
  assert.ok(step > 0 && step < poll.indexOf('this.contextTripped.set('), 'startable is decided before the trip marker is set');
  assert.match(poll, /this\.terminals\.canSpawn\(loop\)/);
  const fire = methodBody('fireContextRestart');
  assert.ok(fire.indexOf('this.terminals.canSpawn(loop)') > 0);
  assert.ok(fire.indexOf('this.terminals.canSpawn(loop)') < fire.indexOf('this.rememberEndedSession('), 'canSpawn is tested before the session is marked ended');
  assert.match(fire, /const action = contextActionFor\(loop, configured\);/);
  assert.match(fire, /if \(action === 'clear'\) this\.terminals\.clearSession\(loop\);/);
  assert.equal([...controllerSrc.matchAll(/this\.terminals\.clearSession\(/g)].length, 1);
  const skip = methodBody('skipContextRestart');
  assert.match(skip, /this\.contextTripped\.delete\(loop\)/);
  assert.match(skip, /'context-skip'/);
  assert.match(skip, /terminal is left as is/);
  assert.match(methodBody('describeBusy'), /isBuiltinLoop\(loop\) && board\.tasks\.some/);
  for (const name of ['clearContextTrip', 'forgetLoop']) assert.match(methodBody(name), /this\.contextSkipped\.delete\(loop\)/, name);
});
