'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { NO_JOBS, scanJobs, openJobs, describeJobs, describeEndedJobs } = require('../out-test/unitjobs.js');
const R = require('../out-test/roleloops.js');

const T0 = Date.parse('2026-12-23T08:00:00.000Z');
const MIN = 60000;
const at = (ms) => new Date(T0 + ms).toISOString();
const jsonl = (...entries) => entries.map((e) => JSON.stringify(e)).join('\n') + '\n';
const result = (toolUseResult, ms = 0) => ({ type: 'user', timestamp: at(ms), message: { role: 'user', content: [] }, toolUseResult });
const monitor = (taskId, timeoutMs = 30 * MIN, ms = 0, persistent = false) => result({ taskId, timeoutMs, persistent }, ms);
const command = (backgroundTaskId) => result({ stdout: '', stderr: '', backgroundTaskId });
const taskStop = (task_id) => result({ message: 'x', task_id, task_type: 'local_bash', command: 'x' });
const note = (id, status, tail = '') => `<task-notification>\n<task-id>${id}</task-id>\n${status ? `<status>${status}</status>\n` : ''}<summary>x</summary>\n${tail}</task-notification>`;
const queued = (content) => ({ type: 'queue-operation', operation: 'enqueue', timestamp: at(0), content });
const ids = (jobs) => ({ monitors: jobs.monitors.map((m) => m.id), commands: jobs.commands });
const open = (...entries) => ids(openJobs(scanJobs(jsonl(...entries)), T0 + MIN));

test('a monitor and a background command are open from their start record on', () => {
  assert.deepEqual(open(monitor('m1')), { monitors: ['m1'], commands: [] });
  assert.deepEqual(open(command('b1')), { monitors: [], commands: ['b1'] });
  assert.deepEqual(open(monitor('m1'), command('b1'), monitor('m2')), { monitors: ['m1', 'm2'], commands: ['b1'] });
  assert.deepEqual(open(result({ stdout: 'x', stderr: '' }), result('timeoutMs'), { type: 'user', message: { content: 'backgroundTaskId' } }), { monitors: [], commands: [] });
});

test('a notification with a final status ends the job, wherever the transcript carries it', () => {
  for (const status of ['completed', 'failed', 'killed', 'stopped']) {
    for (const carrier of [
      queued(note('j1', status)),
      { type: 'user', message: { role: 'user', content: note('j1', status) } },
      { type: 'user', message: { role: 'user', content: [{ type: 'text', text: `${note('other', status)}\n${note('j1', status)}` }] } },
      { type: 'attachment', attachment: { type: 'queued_command', prompt: note('j1', status) } },
    ]) {
      assert.deepEqual(open(command('j1'), carrier), { monitors: [], commands: [] }, `${status} ${carrier.type}`);
      assert.deepEqual(open(monitor('j1'), carrier), { monitors: [], commands: [] }, `${status} ${carrier.type}`);
    }
  }
});

test('an ordinary monitor event ends nothing, not even with a status inside its text', () => {
  assert.deepEqual(open(monitor('m1'), queued(note('m1'))), { monitors: ['m1'], commands: [] });
  assert.deepEqual(open(monitor('m1'), queued(note('m1', '', '<event><status>failed</status></event>\n'))), { monitors: ['m1'], commands: [] });
  assert.deepEqual(open(command('b1'), queued(note('b1', 'running'))), { monitors: [], commands: ['b1'] });
  assert.deepEqual(open(command('b1'), { type: 'assistant', message: { content: [{ type: 'text', text: note('b1', 'completed') }] } }), { monitors: [], commands: ['b1'] });
});

test('TaskStop ends the job it names, and only that one', () => {
  assert.deepEqual(open(monitor('m1'), command('b1'), taskStop('m1')), { monitors: [], commands: ['b1'] });
  assert.deepEqual(open(monitor('m1'), command('b1'), taskStop('b1')), { monitors: ['m1'], commands: [] });
  assert.deepEqual(open(monitor('m1'), taskStop('other')), { monitors: ['m1'], commands: [] });
});

test('a monitor is open until its deadline; timeoutMs 0 or persistent has none; no start time counts as past', () => {
  const jobs = scanJobs(jsonl(monitor('m1', 30 * MIN), monitor('m2', 0), monitor('m3', 10 * MIN, 0, true), { ...monitor('m4'), timestamp: undefined }));
  assert.deepEqual(ids(openJobs(jobs, T0 + 30 * MIN - 1)).monitors, ['m1', 'm2', 'm3']);
  assert.deepEqual(ids(openJobs(jobs, T0 + 30 * MIN)).monitors, ['m2', 'm3']);
});

test('a line split across two reads is read once complete, a line that is no JSON is skipped', () => {
  const text = jsonl(monitor('m1'), command('b1'), queued(note('b1', 'completed')));
  for (let cut = 0; cut <= text.length; cut++) {
    const both = scanJobs(text.slice(cut), scanJobs(text.slice(0, cut)));
    assert.deepEqual(ids(both), { monitors: ['m1'], commands: [] }, `cut at ${cut}`);
  }
  const half = JSON.stringify(command('b1'));
  assert.deepEqual(scanJobs(half).commands, []);
  assert.deepEqual(scanJobs('\n', scanJobs(half)).commands, ['b1']);
  assert.deepEqual(ids(scanJobs('{"backgroundTaskId": broken\n[]\nnull\n"timeoutMs"\n' + jsonl(monitor('m1')))), { monitors: ['m1'], commands: [] });
  assert.deepEqual(NO_JOBS, { partial: '', monitors: [], commands: [] }, 'the shared start value is never written to');
});

const jobs = (monitors, commands) => ({ monitors: monitors.map((id) => ({ id })), commands });

test('unitHold reads the open jobs for status shell only, a live subagent first', () => {
  assert.equal(R.unitHold('shell', false, jobs(['m1'], [])), 'monitor');
  assert.equal(R.unitHold('shell', false, jobs(['m1'], ['b1'])), 'command');
  assert.equal(R.unitHold('shell', false, jobs([], ['b1'])), 'command');
  assert.equal(R.unitHold('shell', false, jobs([], [])), 'turn');
  assert.equal(R.unitHold('shell', false, undefined), 'turn');
  assert.equal(R.unitHold('shell', true, jobs(['m1'], [])), 'subagent');
  assert.equal(R.unitHold('busy', false, jobs(['m1'], [])), 'turn');
  assert.equal(R.unitHold('waiting', false, jobs(['m1'], [])), 'answer');
  assert.equal(R.unitHold('other', false, jobs(['m1'], [])), 'unknown');
  assert.equal(R.unitHold(undefined, false, jobs(['m1'], [])), 'unknown');
});

test('restart and stop leave out the monitor hold, the idle clocks keep it only while the Orchestrator runs', () => {
  const running = ['orchestrator', 'none', 'monitor', 'command', 'subagent', 'turn', 'answer', 'unknown', 'unread'];
  const holds = new Map(running.slice(1, -1).map((hold) => [hold, hold]));
  assert.deepEqual(R.midUnitRoleLoops(running, holds), ['command', 'subagent', 'turn', 'answer', 'unknown', 'unread']);
  assert.deepEqual(R.heldRoleLoops(running, holds), ['monitor', 'command', 'subagent', 'turn', 'answer', 'unknown', 'unread']);
  const unit = { status: 'shell', live: false, jobs: jobs(['m1'], []) };
  const idleSet = (orchestrator) => R.heldRoleLoops(['scout'], new Map([['scout', R.idleHold(unit, orchestrator)]]));
  assert.deepEqual([idleSet(true), idleSet(false)], [['scout'], []]);
});

test('idleGround: every state that may stop, and every state that holds', () => {
  const ground = (status, over = {}, orchestrator = false) => R.idleGround({ status, live: false, jobs: jobs([], []), ...over }, orchestrator);
  const asks = { waitingFor: 'input needed' };
  assert.deepEqual([ground('idle'), ground('idle', {}, true)], ['between', 'between']);
  assert.deepEqual([ground('waiting', asks), ground('waiting', asks, true)], ['question', 'question']);
  assert.equal(ground('waiting', { ...asks, jobs: jobs(['m1'], []) }), 'question');
  assert.deepEqual([ground('shell', { jobs: jobs(['m1'], []) }), ground('shell', { jobs: jobs(['m1'], []) }, true)], ['monitor', undefined]);
  for (const [status, over] of [
    ['waiting', {}], ['waiting', { waitingFor: 'permission prompt' }], ['waiting', { ...asks, jobs: jobs([], ['b1']) }], ['waiting', { ...asks, jobs: undefined }],
    ['waiting', { ...asks, live: true }], ['idle', { live: true }], ['shell', { live: true, jobs: jobs(['m1'], []) }], ['shell', { jobs: jobs(['m1'], ['b1']) }],
    ['shell', {}], ['shell', { jobs: undefined }], ['busy', asks], ['compacting', {}], [undefined, {}],
  ]) assert.equal(ground(status, over), undefined, JSON.stringify([status, over]));
});

test('the session file fields of a question are read only on request and only with the right type', () => {
  const { parseSessionPointer } = require('../out-test/context.js');
  const file = (over) => JSON.stringify({ sessionId: 's', cwd: '/', status: 'waiting', ...over });
  const read = (over, keep = true) => { const p = parseSessionPointer(file(over), keep); return [p.waitingFor, p.statusUpdatedAt]; };
  assert.deepEqual(read({ waitingFor: 'input needed', statusUpdatedAt: 5 }), ['input needed', 5]);
  assert.deepEqual(read({ waitingFor: 7, statusUpdatedAt: '5' }), [undefined, undefined]);
  assert.deepEqual(read({ waitingFor: 'input needed', statusUpdatedAt: 5 }, false), [undefined, undefined]);
});

const EXPIRY = '[Monitor expired after 30m, SECRET]';
const event = (id, text) => `<task-notification>\n<task-id>${id}</task-id>\n<summary>x</summary>\n<event>${text}</event>\n</task-notification>`;
const enqueue = (content, ms) => ({ ...queued(content), timestamp: at(ms) });
const turn = (content, ms, over = { origin: { kind: 'task-notification' }, promptSource: 'system' }) => ({ type: 'user', timestamp: at(ms), message: { role: 'user', content }, ...over });
const attached = (prompt, ms) => ({ type: 'attachment', timestamp: at(ms), attachment: { type: 'queued_command', prompt } });
const seen = (...entries) => {
  const { activityAt, opener } = scanJobs(jsonl(...entries));
  return { active: activityAt === undefined ? undefined : activityAt - T0, opener: opener && [opener.at - T0, opener.quiet] };
};
const delivered = (id, text, queuedMs, deliveredMs = queuedMs) => [enqueue(event(id, text), queuedMs), turn(event(id, text), deliveredMs)];

test('a turn is quiet when only an expiry notice or a start snapshot opened it', () => {
  assert.deepEqual(seen(monitor('m1'), ...delivered('m1', 'x', 5000, 60000)), { active: undefined, opener: [60000, true] }, 'queued 5 s after arming, delivered later');
  assert.deepEqual(seen(enqueue(event('m1', 'x'), 10), monitor('m1', 30 * MIN, 20), turn(event('m1', 'x'), 30)), { active: undefined, opener: [30, true] }, 'queued before the start record was written');
  assert.deepEqual(seen(monitor('m1'), ...delivered('m1', 'x', 5001)), { active: 5001, opener: [5001, false] });
  assert.deepEqual(seen(monitor('m1'), ...delivered('m1', 'x', 100), ...delivered('m1', 'x', 200)), { active: 200, opener: [200, false] }, 'only the first event is a snapshot');
  assert.deepEqual(seen(monitor('m1'), ...delivered('m1', 'y', MIN), ...delivered('m1', EXPIRY, 30 * MIN - 59)), { active: MIN, opener: [30 * MIN - 59, true] });
  assert.deepEqual(seen(monitor('m1'), ...delivered('m1', 'y', MIN), ...delivered('m1', 'other wording', 30 * MIN - 1000)), { active: MIN, opener: [30 * MIN - 1000, true] }, 'at the deadline the wording does not matter');
  assert.deepEqual(seen(monitor('m1'), ...delivered('m1', 'y', MIN), ...delivered('m1', 'other wording', 30 * MIN - 1001)).opener, [30 * MIN - 1001, false]);
  assert.deepEqual(seen(monitor('m1'), ...delivered('m1', 'y', MIN), ...delivered('m1', `${EXPIRY}\nreal`, 2 * MIN)).opener, [2 * MIN, false], 'an expiry event is one line');
  assert.deepEqual(seen(monitor('m1'), attached(event('m1', EXPIRY), 30 * MIN)), { active: undefined, opener: undefined });
  assert.deepEqual(seen(monitor('m1'), monitor('m2'), turn(event('m1', EXPIRY) + '\n' + event('m2', 'x'), 100)).opener, [100, true]);
  assert.deepEqual(seen(monitor('m1'), turn(event('m1', EXPIRY) + '\n' + event('m2', 'x'), 100)).opener, [100, false], 'one other event is enough');
  assert.deepEqual(seen(monitor('m1'), turn(event('m1', EXPIRY) + '\ntext', 100)).opener, [100, false]);
});

test('everything else that arrives or starts is activity, a queued event and a tool result are not', () => {
  for (const [name, entry] of Object.entries({
    'user input': turn('x', 100, { origin: { kind: 'human' }, promptSource: 'typed' }),
    'a peer message': turn('x', 100, { origin: { kind: 'peer' }, promptSource: 'system', isMeta: true }),
    'a scheduled prompt': turn('x', 100, { promptSource: 'system', isMeta: true }),
    'an ended monitor': turn(note('m1', 'completed'), 100),
    'user input during a turn': attached('x', 100),
    'an answered question': result({ questions: [], answers: { a: 'b' } }, 100),
    'a background command': { ...command('b1'), timestamp: at(100) },
    'a subagent': result({ agentId: 'a1' }, 100),
  })) assert.equal(seen(monitor('m1'), entry).active, 100, name);
  assert.deepEqual(seen(monitor('m1'), enqueue(event('m1', 'x'), MIN), result({ stdout: 'x' }, MIN), turn('x', MIN, { isMeta: true })), { active: undefined, opener: undefined });
});

test('the opener scan does not depend on where a read cuts the transcript', () => {
  const text = jsonl(monitor('m1'), ...delivered('m1', 'x', 100), ...delivered('m1', 'y', MIN), ...delivered('m1', EXPIRY, 30 * MIN));
  for (let cut = 0; cut <= text.length; cut++) {
    const both = scanJobs(text.slice(cut), scanJobs(text.slice(0, cut)));
    assert.deepEqual([both.activityAt, both.opener], [T0 + MIN, { at: T0 + 30 * MIN, quiet: true }], `cut at ${cut}`);
  }
});

test('the row names a background command; every other waiting text stays', () => {
  const { armSchedule, deferSchedule } = require('../out-test/schedule');
  assert.equal(R.contextWaitNote('scout', 'command'), 'restart waiting for a background command');
  assert.equal(R.contextWaitNote('orchestrator', 'command'), 'restart waiting for task');
  assert.equal(R.describeLoopContext('scout', 70000, 200000, true, 'command'), 'ctx 70k / 200k · 35% · restart waiting for a background command');
  const waiting = deferSchedule(armSchedule('scout', 'restart', 15, false, false, 0));
  assert.equal(R.describeLoopSchedule(waiting, 0, 'command'), 'restart waiting for a background command');
  for (const hold of ['subagent', 'turn', 'answer', 'unknown', undefined]) assert.equal(R.describeLoopSchedule(waiting, 0, hold), 'restart waiting for this unit');
  const orch = deferSchedule(armSchedule('orchestrator', 'restart', 15, false, false, 0));
  assert.equal(R.describeLoopSchedule(orch, 0, 'command'), 'restart waiting for task');
});

test('the log wording counts jobs by id and names an unread transcript', () => {
  assert.equal(describeJobs(undefined), 'transcript not read');
  assert.equal(describeJobs(jobs([], [])), 'no open monitor or background command in the transcript');
  assert.equal(describeJobs(jobs(['m1'], ['b1', 'b2'])), '1 open monitor (m1) and 2 open background commands (b1, b2)');
  assert.equal(describeEndedJobs('idle', undefined), '');
  assert.equal(describeEndedJobs('busy', undefined), 'open monitors not read');
  assert.equal(describeEndedJobs('shell', undefined), 'open monitors not read');
  assert.equal(describeEndedJobs('shell', jobs(['m1', 'm2'], [])), 'ends 2 monitors');
  assert.equal(describeEndedJobs('shell', jobs(['m1'], ['b1'])), 'ends 1 monitor and 1 background command');
  assert.equal(describeEndedJobs('waiting', jobs(['m1'], [])), 'ends 1 monitor');
  assert.equal(R.describeUnit('shell', 'monitor', 'no live subagents', describeJobs(jobs(['m1'], []))),
    'turn over, only monitors open (session status "shell", 1 open monitor (m1), no live subagents): a restart or stop may act, the idle stop only while the Orchestrator is not running, the cold-cache restart may not');
  assert.equal(R.describeUnit('shell', 'turn', 'x', describeJobs(undefined)), 'not between two units: session status "shell", transcript not read');
  assert.equal(R.roleBusyReason('shell', 'command'), 'a background command still runs (session status "shell")');
  assert.equal(R.roleBusyReason('shell', 'monitor'), 'only monitors open (session status "shell")');
});
