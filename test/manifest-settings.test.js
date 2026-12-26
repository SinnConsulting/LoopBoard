'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const sections = manifest.contributes.configuration;

const entries = () => {
  const out = [];
  for (const section of sections) {
    for (const [key, prop] of Object.entries(section.properties)) out.push({ section, key, prop });
  }
  return out;
};

const REMOVED_KEYS = [
  'loopBoard.delegateWork', 'loopBoard.delegateReview',
  ...['opus', 'sonnet', 'fable'].flatMap((m) => ['model', 'effort', 'groomConcurrency'].map((f) => `loopBoard.models.${m}.${f}`)),
];

const RESTART_KEYS = [
  'loopBoard.permissionMode',
  'loopBoard.loopInterval',
  'loopBoard.orchestrator.model', 'loopBoard.orchestrator.effort', 'loopBoard.orchestrator.groomConcurrency',
  'loopBoard.defaultGroomerModel', 'loopBoard.defaultGroomerEffort', 'loopBoard.defaultWorkerModel',
  'loopBoard.defaultWorkerEffort', 'loopBoard.defaultReviewerModel', 'loopBoard.defaultReviewerEffort',
  ...['opus', 'sonnet', 'fable', 'haiku'].flatMap((m) => ['enabled', 'modelId', 'minEffort', 'maxEffort'].map((f) => `loopBoard.models.${m}.${f}`)),
];
const { APPLIES_RESTART_SENTENCE } = require('../out-test/settingsform.js');

test('the three sections are declared in the agreed order', () => {
  assert.deepEqual(
    sections.map((s) => s.title),
    [
      'LoopBoard: Orchestrator & Models',
      'LoopBoard: Agent Setup',
      'LoopBoard: Board & Workspace',
    ]
  );
  assert.deepEqual(sections.map((s) => s.order), [1, 2, 3]);
});

test('section orders are unique', () => {
  const orders = sections.map((s) => s.order);
  assert.equal(new Set(orders).size, orders.length, 'two sections share an order — their layout is then undefined');
});

test('every loopBoard property is application-scoped — no exceptions', () => {
  for (const { key, prop } of entries()) {
    assert.ok(key.startsWith('loopBoard.'), `${key} is not a loopBoard.* key`);
    assert.equal(
      prop.scope, 'application',
      `${key} has scope ${JSON.stringify(prop.scope)} — every LoopBoard setting must be user-settings-only, ` +
      'or a cloned repo can set it through .vscode/settings.json or a repo-supplied .devcontainer/.'
    );
  }
});

test('every property carries an explicit order and a markdownDescription', () => {
  for (const { key, prop } of entries()) {
    assert.equal(typeof prop.order, 'number', `${key} has no explicit order`);
    assert.equal(typeof prop.markdownDescription, 'string', `${key} has no markdownDescription`);
    assert.ok(prop.markdownDescription.trim().length > 0, `${key} has an empty markdownDescription`);
  }
});

test('orders are renumbered in tens and unique within their section', () => {
  for (const section of sections) {
    const orders = Object.values(section.properties).map((p) => p.order);
    assert.equal(
      new Set(orders).size, orders.length,
      `${section.title} has duplicate orders — a later insert must not need a renumber`
    );
    for (const [key, prop] of Object.entries(section.properties)) {
      assert.equal(prop.order % 10, 0, `${key} is not numbered in tens (${prop.order})`);
      assert.ok(prop.order > 0, `${key} has a non-positive order`);
    }
  }
});

test('no Beta section exists and no shipped key carries a Beta marker (t-2047)', () => {
  assert.ok(
    !sections.some((s) => /beta|experimental/i.test(s.title)),
    'a Beta section is declared again — add its keys, markers and tests together'
  );
  for (const { key, prop } of entries()) {
    const tagged = Array.isArray(prop.tags) && prop.tags.includes('experimental');
    assert.equal(tagged, false, `${key} carries the experimental tag but no Beta section exists`);
    assert.ok(!prop.markdownDescription.startsWith('**Beta —**'), `${key} still opens with the **Beta —** sentence`);
  }
});

test('the delegation pair and the per-slot loop keys are no longer declared (t-0e99)', () => {
  const declared = new Set(entries().map((e) => e.key));
  for (const key of REMOVED_KEYS) assert.ok(!declared.has(key), `${key} is still declared`);
});

test('t-0e99 declares the orchestrator, the five defaults and per model its toggle, id and effort range; no auto anywhere', () => {
  const all = Object.fromEntries(entries().map((e) => [e.key, e.prop]));
  const models = ['opus', 'sonnet', 'fable', 'haiku'];
  const efforts = ['low', 'medium', 'high', 'xhigh', 'max'];
  assert.deepEqual(all['loopBoard.orchestrator.model'].enum, models, 'a select over the aliases (FB3)');
  assert.equal(all['loopBoard.orchestrator.model'].default, 'opus');
  assert.deepEqual(all['loopBoard.orchestrator.effort'].enum, efforts);
  assert.equal(all['loopBoard.orchestrator.effort'].default, 'low');
  assert.equal(all['loopBoard.orchestrator.groomConcurrency'].default, 3);
  assert.equal(all['loopBoard.orchestrator.groomConcurrency'].minimum, 1);
  assert.deepEqual(all['loopBoard.defaultGroomerModel'].enum, models);
  assert.deepEqual(all['loopBoard.defaultWorkerModel'].enum, models);
  assert.deepEqual(all['loopBoard.defaultReviewerModel'].enum, ['none', ...models]);
  for (const key of ['loopBoard.defaultGroomerEffort', 'loopBoard.defaultWorkerEffort']) {
    assert.deepEqual(all[key].enum, efforts, key);
    assert.equal(all[key].default, 'medium', key);
  }
  for (const m of models) {
    assert.equal(all[`loopBoard.models.${m}.enabled`].default, m === 'opus' || m === 'haiku', `${m}: Opus and Haiku on, Sonnet and Fable off`);
    assert.equal(all[`loopBoard.models.${m}.modelId`].type, 'string', m);
    assert.equal(all[`loopBoard.models.${m}.modelId`].default, '', m);
    assert.match(all[`loopBoard.models.${m}.modelId`].markdownDescription, new RegExp(`ANTHROPIC_DEFAULT_${m.toUpperCase()}_MODEL`), m);
    assert.deepEqual(all[`loopBoard.models.${m}.minEffort`].enum, efforts, m);
    assert.equal(all[`loopBoard.models.${m}.minEffort`].default, 'low', m);
    assert.deepEqual(all[`loopBoard.models.${m}.maxEffort`].enum, efforts, m);
    assert.equal(all[`loopBoard.models.${m}.maxEffort`].default, m === 'opus' ? 'xhigh' : 'max', m);
  }
  assert.equal(all['loopBoard.defaultGroomerModel'].default, 'opus');
  assert.equal(all['loopBoard.defaultWorkerModel'].default, 'opus');
  assert.equal(all['loopBoard.defaultReviewerModel'].default, 'opus');
  for (const key of ['loopBoard.orchestrator.model', 'loopBoard.defaultGroomerModel', 'loopBoard.defaultWorkerModel', 'loopBoard.defaultReviewerModel']) {
    assert.equal(all[`loopBoard.models.${all[key].default}.enabled`].default, true, `${key} defaults to a model that ships on`);
  }
  const { MODEL_DEFAULTS } = require('../out-test/model.js');
  for (const m of models) {
    assert.deepEqual(MODEL_DEFAULTS[m], {
      enabled: all[`loopBoard.models.${m}.enabled`].default,
      minEffort: all[`loopBoard.models.${m}.minEffort`].default,
      maxEffort: all[`loopBoard.models.${m}.maxEffort`].default,
    }, `${m}: the host fallback equals the manifest default`);
  }
  for (const [key, prop] of Object.entries(all)) {
    if (key === 'loopBoard.permissionMode') continue;
    assert.ok(!(prop.enum || []).includes('auto'), `${key} still offers auto`);
    assert.ok(!/`auto`/.test(prop.markdownDescription), `${key} still describes auto`);
  }
  const first = Object.keys(sections[0].properties);
  for (const key of [...Object.keys(all).filter((k) => k.startsWith('loopBoard.orchestrator.') || k.startsWith('loopBoard.models.'))]) {
    assert.ok(first.includes(key), `${key} must sit in ${sections[0].title}`);
  }
});

test('the shipped manifest defaults are exactly the host fallbacks in src/model.ts (t-0e99)', () => {
  const all = Object.fromEntries(entries().map((e) => [e.key, e.prop]));
  const { TASK_DEFAULTS, ORCHESTRATOR_DEFAULTS } = require('../out-test/model.js');
  assert.deepEqual(TASK_DEFAULTS, {
    groomer: all['loopBoard.defaultGroomerModel'].default,
    groomerEffort: all['loopBoard.defaultGroomerEffort'].default,
    worker: all['loopBoard.defaultWorkerModel'].default,
    workerEffort: all['loopBoard.defaultWorkerEffort'].default,
    reviewer: all['loopBoard.defaultReviewerModel'].default,
    reviewerEffort: all['loopBoard.defaultReviewerEffort'].default,
  });
  assert.deepEqual(ORCHESTRATOR_DEFAULTS, {
    model: all['loopBoard.orchestrator.model'].default,
    effort: all['loopBoard.orchestrator.effort'].default,
    groomConcurrency: all['loopBoard.orchestrator.groomConcurrency'].default,
  });
});

test('new defaults: context limit 35 (t-2047), an Opus review subagent by default (t-0e99 FB12)', () => {
  const all = Object.fromEntries(entries().map((e) => [e.key, e.prop]));
  assert.equal(all['loopBoard.contextLimit.percent'].default, 35);
  assert.equal(all['loopBoard.contextLimit.action'].default, 'recycle');
  assert.equal(all['loopBoard.defaultReviewerModel'].default, 'opus');
  assert.match(all['loopBoard.contextLimit.percent'].markdownDescription, /`35` \(default\)/);
  assert.match(all['loopBoard.defaultReviewerModel'].markdownDescription, /`none`: no review subagent/);
  assert.match(all['loopBoard.defaultReviewerModel'].markdownDescription, /Any model \(default `opus`\)/);
  assert.match(all['loopBoard.defaultReviewerModel'].markdownDescription, /Replaces `loopBoard\.delegateReview` \(`true` became `opus`, `false` became `none`\)/);
});

test('with every setting unset, the spawn names the shipped defaults and a loop trips at 35%', () => {
  const all = Object.fromEntries(entries().map((e) => [e.key, e.prop]));
  const { buildLoopCommand } = require('../out-test/loop.js');
  const { sanitizeContextPercent, shouldTrip } = require('../out-test/context.js');
  const { resolveTaskDefaults, resolveOrchestrator } = require('../out-test/model.js');
  const tpl = fs.readFileSync(path.join(root, 'media', 'template-loop.md'), 'utf8');
  const unset = () => undefined;
  const cmd = buildLoopCommand(tpl, all['loopBoard.loopInterval'].default, {
    groomConcurrency: resolveOrchestrator(unset).groomConcurrency,
    models: ['opus', 'sonnet', 'fable', 'haiku'].map((id) => ({ id })),
    defaults: resolveTaskDefaults(unset),
  });
  assert.ok(cmd.includes('Defaults: groomer opus medium, worker opus medium, reviewer opus medium.'), cmd);
  assert.ok(cmd.includes('grooming cap 3.'), cmd);
  assert.equal(all['loopBoard.loopInterval'].type, 'integer');
  assert.equal(all['loopBoard.loopInterval'].minimum, 1);
  assert.match(cmd, /^\/loop 5m /, 'the default 5 reaches /loop as 5 minutes');
  const threshold = sanitizeContextPercent(all['loopBoard.contextLimit.percent'].default);
  assert.equal(threshold, 35);
  assert.equal(shouldTrip(35, threshold, 's1', undefined), true, 'trips at 35%');
  assert.equal(shouldTrip(34, threshold, 's1', undefined), false, 'not below 35%');
});

test('every host c.get fallback for the t-2047 keys equals its manifest default', () => {
  const all = Object.fromEntries(entries().map((e) => [e.key, e.prop]));
  const src = (f) => fs.readFileSync(path.join(root, 'src', f), 'utf8');
  const cases = [
    ['controller.ts', 'contextLimit.percent'],
  ];
  for (const [file, key] of cases) {
    const escaped = key.replace(/\./g, '\\.');
    const hits = [...src(file).matchAll(new RegExp(`c\\.get(?:<[^>]+>)?\\('${escaped}',\\s*([^)]+)\\)`, 'g'))];
    assert.equal(hits.length, 1, `expected exactly one c.get('${key}', …) in src/${file}, found ${hits.length}`);
    assert.deepEqual(
      JSON.parse(hits[0][1].trim()), all[`loopBoard.${key}`].default,
      `src/${file}: c.get('${key}', ${hits[0][1].trim()}) disagrees with the manifest default`
    );
  }
});

test('the idle-stop pair ships in Agent Setup after nudgeLoops, off by default (t-2dd4)', () => {
  const agent = sections.find((s) => s.title === 'LoopBoard: Agent Setup');
  const enabled = agent.properties['loopBoard.idleStop.enabled'];
  const minutes = agent.properties['loopBoard.idleStop.minutes'];
  assert.ok(enabled && minutes, 'both idle-stop keys must be declared in Agent Setup');
  assert.equal(enabled.type, 'boolean');
  assert.equal(enabled.default, false, 'the idle stop is opt-in');
  assert.equal(minutes.type, 'integer');
  assert.equal(minutes.default, 60);
  assert.equal(minutes.minimum, 1);
  assert.equal(enabled.order, 90);
  assert.equal(minutes.order, 100);
  const keys = Object.entries(agent.properties).sort((a, b) => a[1].order - b[1].order).map(([k]) => k);
  const at = keys.indexOf('loopBoard.nudgeLoops');
  assert.deepEqual(keys.slice(at + 1, at + 3), ['loopBoard.idleStop.enabled', 'loopBoard.idleStop.minutes']);
  for (const prop of [enabled, minutes]) {
    assert.equal(prop.loopBoardApplies, 'live');
    assert.equal(prop.scope, 'application');
  }
  assert.equal(minutes.loopBoardDependsOn, 'loopBoard.idleStop.enabled');
  for (const prop of [enabled, minutes]) {
    assert.match(prop.markdownDescription, /30 seconds/);
    assert.match(prop.markdownDescription, /■/);
  }
  const src = fs.readFileSync(path.join(root, 'src', 'controller.ts'), 'utf8');
  for (const [key, prop] of [['idleStop.enabled', enabled], ['idleStop.minutes', minutes]]) {
    const escaped = key.replace(/\./g, '\\.');
    const hits = [...src.matchAll(new RegExp(`c\\.get(?:<[^>]+>)?\\('${escaped}',\\s*([^)]+)\\)`, 'g'))];
    assert.equal(hits.length, 1, `expected exactly one c.get('${key}', …) in src/controller.ts`);
    assert.deepEqual(JSON.parse(hits[0][1].trim()), prop.default, `c.get('${key}', ${hits[0][1].trim()}) disagrees with the manifest`);
  }
  const { DEFAULT_IDLE_MINUTES } = require('../out-test/idle.js');
  assert.equal(DEFAULT_IDLE_MINUTES, minutes.default);
});

test('no property id is a prefix of another — a scalar key can never have a child key', () => {
  const declared = entries().map((e) => e.key);
  for (const parent of declared) {
    for (const child of declared) {
      if (child === parent) continue;
      assert.ok(
        !child.startsWith(parent + '.'),
        `"${parent}" and "${child}" cannot both be declared: "${parent}" holds a scalar, so VSCode ` +
        `IGNORES "${child}" whenever "${parent}" is set — the user's value is discarded and the code ` +
        `silently reads the default. Rename "${child}" to a sibling id (e.g. the last segment folded ` +
        'into the name), or make the parent an object property with no scalar of its own.'
      );
    }
  }
});

test('a declared dependency names a real boolean setting', () => {
  const all = Object.fromEntries(entries().map((e) => [e.key, e.prop]));
  for (const { key, prop } of entries()) {
    if (prop.loopBoardDependsOn === undefined) continue;
    const target = all[prop.loopBoardDependsOn];
    assert.ok(target, `${key} depends on ${prop.loopBoardDependsOn}, which is not declared`);
    assert.equal(
      target.type, 'boolean',
      `${key} depends on ${prop.loopBoardDependsOn}, which is not a boolean — only a toggle can gate a row`
    );
  }
  assert.equal(all['loopBoard.idleStop.minutes'].loopBoardDependsOn, 'loopBoard.idleStop.enabled');
  assert.deepEqual(entries().filter((e) => e.prop.loopBoardDependsOn).map((e) => e.key), ['loopBoard.idleStop.minutes']);
});

test('a key the code still reads as a legacy fallback is never redeclared, so it cannot shadow its successor', () => {
  const declared = new Set(entries().map((e) => e.key));
  for (const key of ['loopBoard.models.opus.model', 'loopBoard.models.opus.effort', 'loopBoard.models.opus.groomConcurrency', 'loopBoard.delegateReview']) {
    assert.ok(!declared.has(key), `${key} must stay undeclared`);
  }
});

test('the after-task recycle/clear is gone: afterTask and its deprecated pair are no longer declared or read (t-0e99 FB13)', () => {
  const declared = new Set(entries().map((e) => e.key));
  for (const key of ['loopBoard.afterTask', 'loopBoard.autoRecycle', 'loopBoard.clearSessionAfterTask']) {
    assert.ok(!declared.has(key), `${key} is still declared`);
    for (const f of ['controller.ts', 'model.ts', 'extension.ts']) {
      assert.ok(!fs.readFileSync(path.join(root, 'src', f), 'utf8').includes(`'${key.slice('loopBoard.'.length)}'`), `${f} still reads ${key}`);
    }
  }
  for (const { prop } of entries()) assert.doesNotMatch(prop.markdownDescription, /afterTask/, 'no description points at the removed setting');
});

test('every property says WHEN a change takes effect — exactly one valid class, no exceptions', () => {
  for (const { key, prop } of entries()) {
    assert.ok(
      prop.loopBoardApplies === 'live' || prop.loopBoardApplies === 'restart',
      `${key} has loopBoardApplies ${JSON.stringify(prop.loopBoardApplies)} — every setting must be ` +
      'classified `live` (read on demand) or `restart` (frozen into the spawn command), or the ' +
      'settings page cannot say when a change lands and an absent marker stops meaning anything.'
    );
  }
});

test('the classification matches the spawn command, in both directions', () => {
  const declared = entries().map((e) => e.key);
  const restart = entries().filter((e) => e.prop.loopBoardApplies === 'restart').map((e) => e.key);
  assert.deepEqual(
    [...restart].sort(), [...RESTART_KEYS].sort(),
    'the `restart` set and src/loop.ts disagree — a setting is either newly frozen into the spawn ' +
    'command or no longer is'
  );
  for (const key of RESTART_KEYS) {
    assert.ok(declared.includes(key), `${key} is classified but no longer declared in the manifest`);
  }
});

test('every restart property ends with the one standard sentence, and no live one carries it', () => {
  for (const { key, prop } of entries()) {
    const restart = prop.loopBoardApplies === 'restart';
    if (restart) {
      assert.ok(
        prop.markdownDescription.trimEnd().endsWith(APPLIES_RESTART_SENTENCE),
        `${key}'s markdownDescription must END with: ${APPLIES_RESTART_SENTENCE}\n  got: ` +
        `…${prop.markdownDescription.slice(-120)}`
      );
    } else {
      assert.ok(
        !prop.markdownDescription.includes(APPLIES_RESTART_SENTENCE),
        `${key} is live but carries the restart sentence`
      );
      assert.ok(
        !/(♻|▶)\s*\)?\s*$/.test(prop.markdownDescription.trim()),
        `${key} is live but its description ends on a ▶/♻ note — say it with loopBoardApplies instead`
      );
    }
  }
});

test('the grid may speak for its keys: the classification it claims is the real one (t-0e99)', () => {
  const all = Object.fromEntries(entries().map((e) => [e.key, e.prop]));
  const { MODEL_GRID_KEYS } = require('../out-test/settingsform.js');
  for (const key of MODEL_GRID_KEYS) assert.equal(all[key].loopBoardApplies, 'restart', key);
});

test('the orchestrator effort defaults to low, matching the resolveOrchestrator / buildClaudeBase fallback', () => {
  const all = Object.fromEntries(entries().map((e) => [e.key, e.prop]));
  const { resolveOrchestrator } = require('../out-test/model.js');
  const { buildClaudeBase } = require('../out-test/loop.js');
  assert.equal(all['loopBoard.orchestrator.effort'].default, 'low');
  assert.equal(resolveOrchestrator(() => undefined).effort, 'low', 'resolveOrchestrator fallback');
  assert.ok(buildClaudeBase('auto', 'opus').includes(' --effort low'), 'buildClaudeBase fallback');
});

test('every key the code reads is still declared in the manifest', () => {
  const declared = new Set(entries().map((e) => e.key));
  for (const key of [
    'loopBoard.permissionMode', 'loopBoard.loopInterval',
    'loopBoard.orchestrator.model', 'loopBoard.orchestrator.effort', 'loopBoard.orchestrator.groomConcurrency',
    'loopBoard.defaultWorkerModel', 'loopBoard.defaultGroomerModel', 'loopBoard.defaultWorkerEffort',
    'loopBoard.defaultGroomerEffort', 'loopBoard.defaultReviewerModel',
    'loopBoard.maxAttachmentSizeMB', 'loopBoard.autoSyncTemplates', 'loopBoard.sidebarMarquee', 'loopBoard.storyPanel',
    'loopBoard.nudgeLoops', 'loopBoard.showWhatsNew', 'loopBoard.autoMigrateSettings',
    'loopBoard.contextLimit.percent', 'loopBoard.contextLimit.action', 'loopBoard.debug',
    'loopBoard.idleStop.enabled', 'loopBoard.idleStop.minutes', 'loopBoard.backup.days',
    ...['opus', 'sonnet', 'fable', 'haiku'].flatMap((m) => ['enabled', 'modelId', 'minEffort', 'maxEffort'].map((f) => `loopBoard.models.${m}.${f}`)),
  ]) {
    assert.ok(declared.has(key), `${key} is read by src/ but no longer declared`);
  }
});

test('the sidebar marquee is an opt-in live boolean in Board & Workspace, off by default (t-9a29)', () => {
  const board = sections.find((s) => s.title === 'LoopBoard: Board & Workspace');
  const prop = board.properties['loopBoard.sidebarMarquee'];
  assert.ok(prop, 'loopBoard.sidebarMarquee must be declared in Board & Workspace');
  assert.equal(prop.type, 'boolean');
  assert.equal(prop.default, false, 'the sidebar must hold still unless the human opts in');
  assert.equal(prop.scope, 'application');
  assert.equal(prop.loopBoardApplies, 'live');
  const keys = Object.entries(board.properties).sort((a, b) => a[1].order - b[1].order).map(([k]) => k);
  assert.equal(keys.indexOf('loopBoard.sidebarMarquee'), keys.indexOf('loopBoard.autoSyncTemplates') + 1);
});

test('template auto-sync is a live boolean in Board & Workspace, on by default (t-4dce)', () => {
  const board = sections.find((s) => s.title === 'LoopBoard: Board & Workspace');
  const prop = board.properties['loopBoard.autoSyncTemplates'];
  assert.ok(prop, 'loopBoard.autoSyncTemplates must be declared in Board & Workspace');
  assert.equal(prop.type, 'boolean');
  assert.equal(prop.default, true, 'templates sync on activation unless the human opts out');
  assert.equal(prop.scope, 'application');
  assert.equal(prop.loopBoardApplies, 'live');
  assert.match(prop.markdownDescription, /LOOP\.md\.bkp/, 'the description must name the legacy backup');
  assert.match(prop.markdownDescription, /loopboard:custom/, 'the description must promise the custom section is untouched');
});

test('settings auto-migration is a live boolean in Board & Workspace, on by default (t-0e99)', () => {
  const board = sections.find((s) => s.title === 'LoopBoard: Board & Workspace');
  const prop = board.properties['loopBoard.autoMigrateSettings'];
  assert.ok(prop, 'loopBoard.autoMigrateSettings must be declared in Board & Workspace');
  assert.equal(prop.type, 'boolean');
  assert.equal(prop.default, true, 'stale settings migrate on activation unless the human opts out');
  assert.equal(prop.scope, 'application');
  assert.equal(prop.loopBoardApplies, 'live');
  assert.match(prop.markdownDescription, /conflict/, 'the description must say conflicts are left for the human');
  assert.match(prop.markdownDescription, /Migrate Config/);
});

test('the copy retention is a live integer of days in Board & Workspace, 7 by default (t-24da)', () => {
  const board = sections.find((s) => s.title === 'LoopBoard: Board & Workspace');
  const prop = board.properties['loopBoard.backup.days'];
  assert.ok(prop, 'loopBoard.backup.days must be declared in Board & Workspace');
  assert.equal(prop.type, 'integer');
  assert.equal(prop.default, 7);
  assert.equal(prop.minimum, 1);
  assert.equal(prop.maximum, 365);
  assert.equal(prop.scope, 'application');
  assert.equal(prop.loopBoardApplies, 'live');
  assert.equal(prop.loopBoardDependsOn, undefined);
  const keys = Object.entries(board.properties).sort((a, b) => a[1].order - b[1].order).map(([k]) => k);
  assert.equal(keys.indexOf('loopBoard.backup.days'), keys.indexOf('loopBoard.autoMigrateSettings') + 1);
  assert.match(prop.markdownDescription, /\.loopboard\/backup\//);
  assert.match(prop.markdownDescription, /`7` \(default\)/);
  assert.match(prop.markdownDescription, /20 newest copies always stay/);
  assert.match(prop.markdownDescription, /invalid value counts as 7\.$/);
  const src = fs.readFileSync(path.join(root, 'src', 'extension.ts'), 'utf8');
  const hits = [...src.matchAll(/\.get(?:<[^>]+>)?\('backup\.days',\s*([^)]+)\)/g)];
  assert.equal(hits.length, 1, "expected exactly one get('backup.days', …) in src/extension.ts");
  assert.deepEqual(JSON.parse(hits[0][1].trim()), prop.default, 'the host fallback disagrees with the manifest');
  const { DEFAULT_BACKUP_DAYS, MAX_BACKUP_DAYS } = require('../out-test/indexguard.js');
  assert.equal(DEFAULT_BACKUP_DAYS, prop.default);
  assert.equal(MAX_BACKUP_DAYS, prop.maximum);
});

test("the What's New tab is a live boolean in Board & Workspace, on by default (t-f070)", () => {
  const board = sections.find((s) => s.title === 'LoopBoard: Board & Workspace');
  const prop = board.properties['loopBoard.showWhatsNew'];
  assert.ok(prop, 'loopBoard.showWhatsNew must be declared in Board & Workspace');
  assert.equal(prop.type, 'boolean');
  assert.equal(prop.default, true, 'the tab opens after an update unless the human opts out');
  assert.equal(prop.scope, 'application');
  assert.equal(prop.loopBoardApplies, 'live');
  assert.match(fs.readFileSync(path.join(root, 'src', 'controller.ts'), 'utf8'), /get<boolean>\('showWhatsNew', true\)/);
});

test('the dropped sidebar pulse toggle is no longer declared anywhere (t-4dce)', () => {
  assert.ok(!entries().some((e) => e.key === 'loopBoard.pulseTemplateSync'), 'loopBoard.pulseTemplateSync must be gone');
});

test('the host reads explicitly-set values from USER settings only, never a workspace (t-0e99)', () => {
  const src = fs.readFileSync(path.join(root, 'src', 'controller.ts'), 'utf8');
  const start = src.indexOf('export function explicitLookup(');
  const body = src.slice(start, src.indexOf('\n}\n', start));
  assert.match(body, /\.inspect<unknown>\(key\)\?\.globalValue/);
  assert.doesNotMatch(body, /workspaceValue|workspaceFolderValue/);
});
