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

test('restart and stop leave out the monitor hold, the idle clocks keep it', () => {
  const running = ['orchestrator', 'none', 'monitor', 'command', 'subagent', 'turn', 'answer', 'unknown', 'unread'];
  const holds = new Map(running.slice(1, -1).map((hold) => [hold, hold]));
  assert.deepEqual(R.midUnitRoleLoops(running, holds), ['command', 'subagent', 'turn', 'answer', 'unknown', 'unread']);
  assert.deepEqual(R.heldRoleLoops(running, holds), ['monitor', 'command', 'subagent', 'turn', 'answer', 'unknown', 'unread']);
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
  assert.equal(R.describeUnit('shell', 'monitor', 'no live subagents', describeJobs(jobs(['m1'], []))),
    'turn over, only monitors open (session status "shell", 1 open monitor (m1), no live subagents): a restart or stop may act, the idle stop and the cold-cache restart may not');
  assert.equal(R.describeUnit('shell', 'turn', 'x', describeJobs(undefined)), 'not between two units: session status "shell", transcript not read');
  assert.equal(R.roleBusyReason('shell', 'command'), 'a background command still runs (session status "shell")');
  assert.equal(R.roleBusyReason('shell', 'monitor'), 'only monitors open (session status "shell")');
});
