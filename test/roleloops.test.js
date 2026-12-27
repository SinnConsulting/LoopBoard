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
  assert.deepEqual(Object.keys(p).sort(), ['command', 'contextLimit', 'effort', 'id', 'model', 'name', 'state']);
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

test('contextLimit: a percent or a token count string; anything else flags only that entry', () => {
  const ok = parse([
    { id: 'a', command: '/a', contextLimit: '40%' },
    { id: 'b', command: '/b', contextLimit: '120k' },
    { id: 'c', command: '/c', contextLimit: '100%' },
    { id: 'd', command: '/d', contextLimit: '9999k' },
    { id: 'e', command: '/e', contextLimit: '1%' },
  ]);
  assert.deepEqual(ok.entries.map((e) => e.contextLimit), [{ percent: 40 }, { tokens: 120000 }, { percent: 100 }, { tokens: 9999000 }, { percent: 1 }]);
  assert.ok(ok.entries.every((e) => R.isStartable(e)));
  for (const bad of [40, '40', '0%', '101%', '120K', '1.5k', ' 40%', '40% ', '0k', '10000k', '']) {
    const p = parse([{ id: 'a', command: '/a', contextLimit: bad }, { id: 'b', command: '/b' }]);
    assert.equal(R.isStartable(p.entries[0]), false, JSON.stringify(bad));
    assert.equal(p.entries[0].contextLimit, undefined);
    assert.ok(R.isStartable(p.entries[1]), 'the other entry keeps working');
    assert.ok(p.entries[0].problems.length === 1, JSON.stringify(bad));
  }
  assert.equal(R.isValidContextLimit('40%'), true);
  assert.equal(R.isValidContextLimit(40), false);
  assert.deepEqual(R.parseContextLimit('120k'), { tokens: 120000 });
  assert.equal(R.parseContextLimit('x'), undefined);
});

test('the schema contextLimit pattern equals the host check on sample values', () => {
  const p = schema.properties.loops.items.properties.contextLimit;
  assert.equal(p.pattern, R.ROLE_CONTEXT_LIMIT_PATTERN);
  assert.match(p.description, /loopBoard\.contextLimit\.percent/);
  const re = new RegExp(p.pattern, 'u');
  for (const v of ['40%', '120k', '100%', '9999k', '0%', '101%', '120K', '1.5k', '40', ' 40%', '']) assert.equal(re.test(v), R.isValidContextLimit(v), JSON.stringify(v));
});

test('unitHold: only status idle without a live subagent is between two units (fail closed)', () => {
  assert.equal(R.unitHold('idle', false), 'none');
  assert.equal(R.unitHold('busy', false), 'turn');
  assert.equal(R.unitHold('shell', false), 'turn');
  assert.equal(R.unitHold('waiting', false), 'answer');
  assert.equal(R.unitHold('compacting', false), 'unknown');
  assert.equal(R.unitHold(undefined, false), 'unknown');
  for (const s of ['idle', 'busy', 'shell', 'waiting', 'compacting', undefined]) assert.equal(R.unitHold(s, true), 'subagent', String(s));
});

test('the role idle input: idle, busy, waiting, shell, unknown and unreadable, with and without a live subagent', () => {
  const { observeIdle, resetIdle } = require('../out-test/idle');
  for (const status of ['idle', 'busy', 'waiting', 'shell', 'other', undefined]) {
    for (const live of [false, true]) {
      const holds = new Map([['scout', R.unitHold(status, live)]]);
      const busy = busyLoops([], live ? ['scout'] : []).concat(R.heldRoleLoops(['orchestrator', 'scout'], holds));
      const after = observeIdle(resetIdle(), 'scout', busy, 1000);
      assert.equal(after.idleSince !== undefined, status === 'idle' && !live, `${status} live=${live}`);
      assert.equal(R.idleGround({ status, live }, false), status === 'idle' && !live ? 'between' : undefined, `${status} live=${live}`);
    }
  }
  assert.deepEqual(R.heldRoleLoops(['orchestrator', 'scout', 'bill'], new Map([['scout', 'none']])), ['bill'], 'a running role loop with no status read yet is held; the Orchestrator never');
  const holds = new Map([['scout', 'turn']]);
  assert.ok(!busyLoops([], R.heldRoleLoops(['orchestrator', 'scout'], holds)).includes('orchestrator'), 'a role loop never holds the Orchestrator');
  assert.ok(!busyLoops([{ phase: 'inprogress' }], R.heldRoleLoops(['scout'], new Map([['scout', 'none']]))).includes('scout'), 'a task In Progress never holds a role loop');
});

test('the role wait notes per cause; the Orchestrator and the subagent text are unchanged', () => {
  assert.equal(R.contextWaitNote('scout', 'subagent'), 'restart waiting for subagent');
  assert.equal(R.contextWaitNote('scout', 'turn'), 'restart waiting for this unit');
  assert.equal(R.contextWaitNote('scout', 'answer'), 'restart waiting for your answer');
  assert.equal(R.contextWaitNote('scout', 'unknown'), 'restart waiting: session status unknown');
  for (const hold of ['subagent', 'turn', 'answer', 'unknown']) assert.equal(R.contextWaitNote('orchestrator', hold), 'restart waiting for task');
  assert.equal(R.describeLoopContext('scout', 70000, 200000, true, 'answer'), 'ctx 70k / 200k · 35% · restart waiting for your answer');
  for (const hold of ['turn', 'answer', 'unknown']) assert.ok(!R.contextWaitNote('scout', hold).includes('task'));
});

test('unit and busy wording names the session status, never a task', () => {
  assert.equal(R.describeUnit('idle', 'none', 'no live subagents'), 'between two units (session status "idle", no live subagents)');
  assert.equal(R.describeUnit(undefined, 'unknown', 'no live subagents'), 'not between two units: session status unreadable, no automatic action');
  assert.match(R.describeUnit('waiting', 'answer', 'x'), /waits for your answer/);
  assert.equal(R.describeUnit('waiting', 'answer', 'x', '', true), 'not between two units: session status "waiting" (waits for your answer): only the idle stop may act');
  assert.equal(R.describeUnit('waiting', 'answer', 'x'), 'not between two units: session status "waiting" (waits for your answer)');
  assert.equal(R.roleBusyReason('busy', 'turn'), 'session status "busy"');
  assert.equal(R.roleBusyReason(undefined, 'unknown'), 'session status unreadable');
  assert.equal(R.roleBusyReason('idle', 'subagent'), '');
  assert.equal(R.roleBusyReason('idle', 'none'), '');
  assert.equal(R.describeRoleIdleBasis('idle', false), 'session status "idle", no live subagents seen');
  assert.match(R.describeRoleIdleBasis('idle', true), /subagents unreadable.*fail-open/);
  const line = R.describeRoleIdleStop({ idleSince: 0, warnedAt: 1 }, 5 * 60000, 'idle', false);
  assert.equal(line, 'idle 5m, session status "idle", no live subagents seen');
  for (const s of [line, R.describeRoleIdleBasis('idle', true), R.describeUnit('x', 'unknown', 'y')]) {
    assert.ok(!s.includes('no task in progress'));
    assert.ok(!s.includes('\u2014'));
  }
});

test('a deferred role schedule waits for this unit; the Orchestrator line is unchanged', () => {
  const { armSchedule, deferSchedule, describeSchedule } = require('../out-test/schedule');
  const role = deferSchedule(armSchedule('scout', 'restart', 15, true, false, 0));
  assert.equal(R.describeLoopSchedule(role, 0), 'restart waiting for this unit · every 15m');
  const orch = deferSchedule(armSchedule('orchestrator', 'stop', 15, false, false, 0));
  assert.equal(R.describeLoopSchedule(orch, 0), describeSchedule(orch, 0));
  assert.equal(R.describeLoopSchedule(orch, 0), 'stop waiting for task');
  const armed = armSchedule('scout', 'stop', 15, false, true, 0);
  assert.equal(R.describeLoopSchedule(armed, 0), 'stop in 15m · force');
});

test('clickStep: act, wait, replace or act at once', () => {
  for (const between of [false, true]) for (const w of [undefined, 'restart', 'stop']) assert.equal(R.clickStep('orchestrator', between, w, 'stop'), 'act');
  assert.equal(R.clickStep('scout', true, undefined, 'restart'), 'act');
  assert.equal(R.clickStep('scout', false, undefined, 'restart'), 'wait');
  assert.equal(R.clickStep('scout', false, 'restart', 'restart'), 'act-now');
  assert.equal(R.clickStep('scout', true, 'stop', 'stop'), 'act-now');
  assert.equal(R.clickStep('scout', false, 'restart', 'stop'), 'replace');
  assert.equal(R.clickStep('scout', false, 'stop', 'restart'), 'replace');
  assert.equal(R.describeWaitingClick('restart'), 'restart follows this unit');
  assert.equal(R.describeWaitingClick('stop'), 'stop follows this unit');
});

test('per-loop limit: entry value first, the global percent else, both forms trip, re-arm and draw their zone', () => {
  assert.deepEqual(R.effectiveContextLimit(undefined, 35), { percent: 35 });
  assert.equal(R.effectiveContextLimit(undefined, 0), undefined);
  assert.deepEqual(R.effectiveContextLimit({ percent: 40 }, 0), { percent: 40 }, 'the entry applies with the global percent at 0');
  assert.deepEqual(R.effectiveContextLimit({ tokens: 120000 }, 35), { tokens: 120000 });
  const r = (used, window, sessionId = 's1') => ({ sessionId, used, window, percent: Math.round((used / window) * 100) });
  const pct = { percent: 40 };
  assert.equal(R.limitOver(pct, r(80000, 200000), undefined), true);
  assert.equal(R.limitOver(pct, r(78000, 200000), undefined), false);
  assert.equal(R.limitOver(pct, r(90000, 200000), 's1'), false, 'one trip per session');
  assert.equal(R.limitOver(pct, r(90000, 200000, 's2'), 's1'), true);
  assert.equal(R.limitRearmed(pct, r(70000, 200000)), true, '35% is 5 points below 40%');
  assert.equal(R.limitRearmed(pct, r(72000, 200000)), false);
  const tok = { tokens: 120000 };
  assert.equal(R.limitOver(tok, r(120000, 1000000), undefined), true);
  assert.equal(R.limitOver(tok, r(119999, 1000000), undefined), false);
  assert.equal(R.limitOver(tok, r(130000, 1000000), 's1'), false);
  assert.equal(R.limitRearmed(tok, r(70000, 1000000)), true, '120k minus 5 percent of 1M is 70k');
  assert.equal(R.limitRearmed(tok, r(70001, 1000000)), false);
  assert.equal(R.limitOver({ tokens: 200000 }, r(199000, 200000), undefined), false, 'a token limit at the window never trips');
  assert.equal(R.limitOver({ tokens: 300000 }, r(199000, 200000), undefined), false, 'nor above it');
  assert.equal(R.limitOver(undefined, r(199000, 200000), undefined), false);
  assert.deepEqual(R.limitZone(pct, 200000, 'recycle'), { threshold: 40, label: 'restart at 40%' });
  assert.deepEqual(R.limitZone(tok, 1000000, 'recycle'), { threshold: 12, label: 'restart at 120k' });
  assert.deepEqual(R.limitZone(tok, 200000, 'recycle'), { threshold: 60, label: 'restart at 120k' });
  assert.deepEqual(R.limitZone({ tokens: 200000 }, 200000, 'recycle'), { threshold: 0, label: '' });
  assert.deepEqual(R.limitZone(undefined, 200000, 'recycle'), { threshold: 0, label: '' });
  assert.equal(R.describeContextLimit(pct), '40%');
  assert.equal(R.describeContextLimit(tok), '120k');
});

test('cold cache: due after the minutes between two units, over the floor, unless the idle stop comes first', () => {
  assert.equal(R.COLD_CACHE_FLOOR, 20000);
  assert.equal(R.overColdCacheFloor(39999, 20000), false);
  assert.equal(R.overColdCacheFloor(40000, 20000), true, 'at the floor');
  assert.equal(R.overColdCacheFloor(60000, 20000), true);
  assert.equal(R.overColdCacheFloor(60000, undefined), false, 'a new session id has no first reading yet');
  assert.equal(R.overColdCacheFloor(20000, 20000), false, 'a freshly restarted session never qualifies');
  const off = { enabled: false, minutes: 60 };
  const H = 3600000;
  assert.equal(R.coldCacheStep(60, 0, H - 1, 90000, 20000, off), 'none');
  assert.equal(R.coldCacheStep(60, 0, H, 90000, 20000, off), 'fire');
  assert.equal(R.coldCacheStep(60, 0, H, 30000, 20000, off), 'under-floor');
  assert.equal(R.coldCacheStep(60, undefined, H, 90000, 20000, off), 'none', 'not between two units');
  assert.equal(R.coldCacheStep(0, 0, 10 * H, 90000, 20000, off), 'none', '0 turns it off');
  assert.equal(R.idleStopFirst(false, 30, 60), false, 'idle stop off');
  assert.equal(R.idleStopFirst(true, 30, 60), true, 'shorter idle minutes');
  assert.equal(R.idleStopFirst(true, 60, 60), true, 'equal: the defaults let the idle stop act');
  assert.equal(R.idleStopFirst(true, 90, 60), false, 'longer idle minutes');
  assert.equal(R.coldCacheStep(60, 0, H, 90000, 20000, { enabled: true, minutes: 60 }), 'idle-first');
  assert.equal(R.coldCacheStep(60, 0, H, 90000, 20000, { enabled: true, minutes: 90 }), 'fire');
  assert.equal(R.sanitizeColdCacheMinutes(60), 60);
  assert.equal(R.sanitizeColdCacheMinutes(0), 0);
  for (const bad of [-1, 1.5, '60', undefined, NaN]) assert.equal(R.sanitizeColdCacheMinutes(bad), 60, String(bad));
});

test('controller: the role busy set, idle coverage, clicks, unlocked force and the cold-cache restart', () => {
  assert.match(methodBody('busyLoops'), /busyLoops\(board\.tasks, \[\.\.\.this\.agentBusy, \.\.\.heldRoleLoops\(running, this\.idleHolds\(\)\)\]\)/);
  const observe = methodBody('observeIdleClocks');
  assert.ok(!observe.includes('for (const loop of LOOP_IDS)'), 'role loops have idle clocks');
  assert.match(observe, /for \(const loop of covered\)/);
  assert.match(methodBody('idleCoveredLoops'), /this\.terminals\.canSpawn\(loop\)/);
  const forget = methodBody('forgetLoop');
  assert.match(forget, /this\.resetIdleClock\(loop,/);
  assert.match(forget, /this\.idleLabels\.delete\(loop\)/);
  assert.match(forget, /this\.forgetUnit\(loop,/);
  assert.match(methodBody('forgetUnit'), /this\.dropWaitingClick\(loop, reason\)/);
  assert.match(methodBody('onIdleStopDue'), /this\.stopLoop\(loop, 'idle stop'/);
  assert.ok(!methodBody('onArmRestart').includes('isBuiltinLoop'), 'a role schedule is forced only when the human ticks Force');
  assert.match(methodBody('onArmRestart'), /const force = supportsForce\(action\) && !!msg\.force;/);
  assert.ok(!methodBody('confirmForcedRestart').includes('cannot yet tell'));
  const recycleCase = controllerSrc.slice(controllerSrc.indexOf("case 'recycleLoop':"), controllerSrc.indexOf("case 'stopLoop':"));
  assert.match(recycleCase, /this\.isLoopId\(msg\.loop\) && !this\.deferClick\(msg\.loop, 'restart'\)/);
  const stopCase = controllerSrc.slice(controllerSrc.indexOf("case 'stopLoop':"), controllerSrc.indexOf("case 'armRestart':"));
  assert.match(stopCase, /this\.isLoopId\(msg\.loop\) && !this\.deferClick\(msg\.loop, 'stop'\)/);
  assert.match(methodBody('deferClick'), /clickStep\(loop,/);
  assert.match(methodBody('stopLoop'), /this\.dropWaitingClick\(loop, reason\)/);
  const cold = methodBody('checkColdCache');
  assert.match(cold, /this\.recycleForContext\(loop, 'cold-cache restart'\)/);
  assert.ok(cold.indexOf('this.rememberEndedSession(loop)') < cold.indexOf('this.recycleForContext('), 'the old session is ended before the recycle');
  assert.ok(!cold.includes('clearSession'));
  assert.match(cold, /isBuiltinLoop\(loop\)/);
  assert.match(cold, /this\.terminals\.canSpawn\(loop\)/);
  assert.match(methodBody('recycleForContext'), /this\.terminals\.recycle\(loop, true\)/);
  assert.match(methodBody('recycleForContext'), /this\.resetIdleClock\(loop, reason\)/);
  assert.equal([...controllerSrc.matchAll(/this\.terminals\.clearSession\(/g)].length, 1);
  const poll = methodBody('pollContextOnce');
  assert.match(poll, /this\.contextReader\.readStatus\(loop\)/);
  assert.match(poll, /if \(unit\.held\) busyChanged = true;/);
  assert.match(poll, /limitOver\(limit, reading, this\.contextTripped\.get\(loop\)\)/);
  const flush = poll.slice(poll.indexOf('if (busyChanged && this.lastBoard)'));
  assert.match(flush, /this\.flushWaitingClicks\(this\.lastBoard\)/);
  assert.match(methodBody('describeBusy'), /roleBusyReason\(/);
});

test('loopBoard.coldCacheRestart.minutes: one c.get with the manifest default, Agent Setup after the idle pair', () => {
  const agent = manifest.contributes.configuration.find((s) => s.title === 'LoopBoard: Agent Setup');
  const prop = agent.properties['loopBoard.coldCacheRestart.minutes'];
  assert.equal(prop.type, 'integer');
  assert.equal(prop.default, 60);
  assert.equal(prop.minimum, 0);
  assert.equal(prop.order, 110);
  assert.equal(prop.scope, 'application');
  assert.equal(prop.loopBoardApplies, 'live');
  assert.match(prop.markdownDescription, /20,000/);
  assert.match(prop.markdownDescription, /between two units/);
  const keys = Object.keys(agent.properties);
  assert.equal(keys[keys.indexOf('loopBoard.idleStop.minutes') + 1], 'loopBoard.coldCacheRestart.minutes');
  const hits = [...controllerSrc.matchAll(/c\.get(?:<[^>]+>)?\('coldCacheRestart\.minutes',\s*([^)]+)\)/g)];
  assert.equal(hits.length, 1);
  assert.equal(JSON.parse(hits[0][1].trim()), prop.default);
});
