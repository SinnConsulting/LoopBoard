'use strict';
const test = require('node:test');
const assert = require('node:assert');
const {
  AGENT_STALE_MS, ASYNC_ACK, parseAgentMeta, agentIdFromMetaName, agentTranscriptName,
  parseAgentStart, scanMarkers, foldAgents, describeAgent, foldAgentEdges, describeAgentEdge, describeAgentSide, rowsForEdges,
  parseAgentModel, modelMismatch, describeModelMismatch,
} = require('../out-test/subagents');

const NOW = Date.parse('2026-09-18T12:00:00.000Z');
const MINUTE = 60000;
const HOUR = 60 * MINUTE;

const META = {
  agentType: 'general-purpose',
  description: 'Implement corpse whirl fix',
  toolUseId: 'toolu_01AAA',
  spawnDepth: 1,
  requestShape: 'background',
  requestNonInteractive: true,
  model: 'opus',
};

function entry(over) {
  return Object.assign({
    id: 'a111',
    agentType: 'general-purpose',
    description: 'Implement corpse whirl fix',
    toolUseId: 'toolu_01AAA',
    spawnDepth: 1,
    model: 'opus',
    stoppedByUser: false,
    mtime: NOW - MINUTE,
    startedAt: NOW - 2 * MINUTE,
  }, over || {});
}

function notificationLines(id, status) {
  const block = [
    '<task-notification>',
    `<task-id>${id}</task-id>`,
    '<tool-use-id>toolu_01AAA</tool-use-id>',
    `<status>${status}</status>`,
    '<summary>Agent "Groom DRAFT t-16d2" finished</summary>',
    '<note>A task-notification fires each time this agent stops.</note>',
    '</task-notification>',
  ].join('\n');
  return [
    JSON.stringify({ type: 'queue-operation', operation: 'enqueue', content: block }),
    JSON.stringify({ type: 'user', message: { role: 'user', content: block } }),
  ];
}

function toolResultLine(toolUseId, text) {
  return JSON.stringify({
    type: 'user',
    message: { role: 'user', content: [{ tool_use_id: toolUseId, type: 'tool_result', content: [{ type: 'text', text }] }] },
  });
}

function sendMessageLine(to, at) {
  const line = {
    type: 'assistant',
    message: { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_send', name: 'SendMessage', input: { to, summary: 'carry on' } }] },
  };
  if (at !== undefined) line.timestamp = new Date(at).toISOString();
  return JSON.stringify(line);
}

function chunk(lines) {
  return lines.join('\n') + '\n';
}

test('parseAgentMeta reads the fields a row and a marker match need', () => {
  const meta = parseAgentMeta(JSON.stringify(META));
  assert.strictEqual(meta.agentType, 'general-purpose');
  assert.strictEqual(meta.description, 'Implement corpse whirl fix');
  assert.strictEqual(meta.toolUseId, 'toolu_01AAA');
  assert.strictEqual(meta.spawnDepth, 1);
  assert.strictEqual(meta.model, 'opus');
  assert.strictEqual(meta.stoppedByUser, false);
});

test('parseAgentMeta keeps the optional fields optional', () => {
  const meta = parseAgentMeta(JSON.stringify({ agentType: 'story-groom', toolUseId: 'toolu_x', spawnDepth: 2, model: 'fable', parentAgentId: 'a000' }));
  assert.strictEqual(meta.description, '');
  assert.strictEqual(meta.spawnDepth, 2);
  assert.strictEqual(meta.parentAgentId, 'a000');
});

test('a meta that fails to parse is dropped, never guessed at', () => {
  assert.strictEqual(parseAgentMeta('{ not json'), undefined);
  assert.strictEqual(parseAgentMeta(''), undefined);
  assert.strictEqual(parseAgentMeta('null'), undefined);
  assert.strictEqual(parseAgentMeta('[1,2]'), undefined);
  assert.strictEqual(parseAgentMeta(JSON.stringify({ description: 'x' })), undefined);
  assert.strictEqual(parseAgentMeta(JSON.stringify({ agentType: 'general-purpose' })), undefined);
});

test('agent file names round-trip', () => {
  assert.strictEqual(agentIdFromMetaName('agent-a6a5a3a8175cb9a1a.meta.json'), 'a6a5a3a8175cb9a1a');
  assert.strictEqual(agentTranscriptName('a6a5a3a8175cb9a1a'), 'agent-a6a5a3a8175cb9a1a.jsonl');
  assert.strictEqual(agentIdFromMetaName('agent-a6a5a3a8175cb9a1a.jsonl'), undefined);
  assert.strictEqual(agentIdFromMetaName('notes.json'), undefined);
});

test('parseAgentStart takes the timestamp off the agent transcript first line', () => {
  const head = JSON.stringify({ isSidechain: true, agentId: 'a111', type: 'user', message: { role: 'user', content: 'go' }, timestamp: '2026-09-18T11:58:00.000Z' }) + '\n{"type":"assistant"}\n';
  assert.strictEqual(parseAgentStart(head), Date.parse('2026-09-18T11:58:00.000Z'));
  assert.strictEqual(parseAgentStart('{"type":"user","message":{"role":"user","content":"a very long prompt'), undefined);
  assert.strictEqual(parseAgentStart(''), undefined);
});

const KNOWN = ['a111', 'toolu_01AAA'];
const scan = (lines, carry) => scanMarkers(chunk(lines), KNOWN, carry);

test('an async launch acknowledgement is NOT a finish', () => {
  const text = `${ASYNC_ACK}. (This tool result is internal metadata…)\nagentId: a111`;
  assert.deepStrictEqual(scan([toolResultLine('toolu_01AAA', text)]).events, []);
});

test('an ordinary tool_result on the toolUseId IS a finish (synchronous agent)', () => {
  const { events } = scan([toolResultLine('toolu_01AAA', 'Here is the summary of what I changed…')]);
  assert.deepStrictEqual(events, [{ kind: 'finished', toolUseId: 'toolu_01AAA' }]);
});

test('a tool_result for a tool that is not an agent is ignored entirely', () => {
  const { events } = scan([toolResultLine('toolu_someBashCall', 'total 42\ndrwxr-xr-x  …')]);
  assert.deepStrictEqual(events, []);
});

for (const status of ['completed', 'failed', 'killed']) {
  test(`a <status>${status}</status> notification finishes the agent, deduped across its two lines`, () => {
    const { events } = scan(notificationLines('a111', status));
    assert.deepStrictEqual(events, [{ kind: 'finished', agentId: 'a111' }]);
  });
}

test('the dedupe is by id, not by adjacency', () => {
  const [enqueue, delivered] = notificationLines('a111', 'completed');
  const { events } = scan([
    enqueue,
    JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'meanwhile…' }] } }),
    toolResultLine('toolu_someBashCall', 'unrelated'),
    delivered,
  ]);
  assert.deepStrictEqual(events, [{ kind: 'finished', agentId: 'a111' }]);
});

test('a notification without a terminal status is not a finish', () => {
  const line = JSON.stringify({ type: 'queue-operation', content: '<task-notification>\n<task-id>a111</task-id>\n<status>running</status>\n</task-notification>' });
  assert.deepStrictEqual(scan([line]).events, []);
});

test('SendMessage to a finished agent re-opens it — latest marker wins', () => {
  const resumedAt = NOW - MINUTE;
  const first = scan(notificationLines('a111', 'completed').concat([sendMessageLine('a111', resumedAt)]));
  assert.deepStrictEqual(first.events, [{ kind: 'finished', agentId: 'a111' }, { kind: 'relived', agentId: 'a111', at: resumedAt }]);
  assert.deepStrictEqual(foldAgents([entry()], first.events, NOW).rows.map((r) => r.id), ['a111']);
  const second = scan(notificationLines('a111', 'completed'), first.carry);
  assert.deepStrictEqual(second.events, [{ kind: 'finished', agentId: 'a111' }]);
  assert.deepStrictEqual(foldAgents([entry()], first.events.concat(second.events), NOW).rows, []);
});

test('a resumed agent is timed from the RESUME, not from its original spawn', () => {
  const spawned = NOW - 14 * MINUTE;
  const resumedAt = NOW - 59000;
  const events = scan(notificationLines('a111', 'completed').concat([sendMessageLine('a111', resumedAt)])).events;
  const [row] = foldAgents([entry({ startedAt: spawned })], events, NOW).rows;
  assert.strictEqual(row.startedAt, resumedAt);
  assert.strictEqual(describeAgent(row, NOW).duration, '59s');
  const [plain] = foldAgents([entry({ startedAt: spawned })], [], NOW).rows;
  assert.strictEqual(plain.startedAt, spawned);
  assert.strictEqual(describeAgent(plain, NOW).duration, '14m');
});

test('two resumes time from the later one, and an undated resume falls back rather than lying', () => {
  const spawned = NOW - 3 * HOUR;
  const firstResume = NOW - 30 * MINUTE;
  const lastResume = NOW - 2 * MINUTE;
  const both = [
    { kind: 'relived', agentId: 'a111', at: firstResume },
    { kind: 'relived', agentId: 'a111', at: lastResume },
  ];
  assert.strictEqual(foldAgents([entry({ startedAt: spawned })], both, NOW).rows[0].startedAt, lastResume);
  const undated = [{ kind: 'relived', agentId: 'a111', at: firstResume }, { kind: 'relived', agentId: 'a111' }];
  assert.strictEqual(foldAgents([entry({ startedAt: spawned })], undated, NOW).rows[0].startedAt, firstResume);
  const none = [{ kind: 'relived', agentId: 'a111' }];
  assert.strictEqual(foldAgents([entry({ startedAt: spawned })], none, NOW).rows[0].startedAt, spawned);
});

test('a resume for a DIFFERENT agent does not re-time this one', () => {
  const spawned = NOW - 10 * MINUTE;
  const events = [{ kind: 'relived', agentId: 'a999', at: NOW - MINUTE }];
  assert.strictEqual(foldAgents([entry({ startedAt: spawned })], events, NOW).rows[0].startedAt, spawned);
});

test('a truncated last line is carried into the next chunk instead of being lost', () => {
  const lines = notificationLines('a111', 'completed');
  const whole = chunk(lines);
  const cut = Math.floor(lines[0].length / 2);
  const first = scanMarkers(whole.slice(0, cut), KNOWN);
  assert.deepStrictEqual(first.events, [], 'a half-written line must not parse');
  assert.ok(first.carry.partial.length > 0, 'the half-written last line must be held back');
  const second = scanMarkers(whole.slice(cut), KNOWN, first.carry);
  assert.strictEqual(second.carry.partial, '');
  assert.deepStrictEqual(first.events.concat(second.events), [{ kind: 'finished', agentId: 'a111' }]);
});

test('a notification pair split across two chunks is still ONE finish', () => {
  const lines = notificationLines('a111', 'completed');
  const first = scanMarkers(chunk([lines[0]]), KNOWN);
  assert.deepStrictEqual(first.events, [{ kind: 'finished', agentId: 'a111' }]);
  const second = scanMarkers(chunk([lines[1]]), KNOWN, first.carry);
  assert.deepStrictEqual(second.events, [], 'the duplicate half must not be reported a second time');
});

test('scanMarkers skips unparseable and irrelevant lines without throwing', () => {
  const { events } = scan([
    '',
    '   ',
    '{ not json at all',
    'null',
    JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'hello' }] } }),
    JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 't', name: 'Bash', input: { command: 'ls' } }] } }),
  ]);
  assert.deepStrictEqual(events, []);
});

test('foldAgents keeps an agent with no finish marker', () => {
  const { rows, stale } = foldAgents([entry()], [], NOW);
  assert.deepStrictEqual(stale, []);
  assert.deepStrictEqual(rows, [{ id: 'a111', agentType: 'general-purpose', description: 'Implement corpse whirl fix', model: 'opus', startedAt: NOW - 2 * MINUTE }]);
});

test('foldAgents drops an agent the human stopped', () => {
  assert.deepStrictEqual(foldAgents([entry({ stoppedByUser: true })], [], NOW).rows, []);
});

test('foldAgents matches a synchronous finish by toolUseId and an async one by agent id', () => {
  const byTool = foldAgents([entry()], [{ kind: 'finished', toolUseId: 'toolu_01AAA' }], NOW);
  assert.deepStrictEqual(byTool.rows, []);
  const byId = foldAgents([entry()], [{ kind: 'finished', agentId: 'a111' }], NOW);
  assert.deepStrictEqual(byId.rows, []);
  const other = foldAgents([entry()], [{ kind: 'finished', agentId: 'a999' }, { kind: 'finished', toolUseId: 'toolu_other' }], NOW);
  assert.deepStrictEqual(other.rows.map((r) => r.id), ['a111']);
});

test('nested agents are listed flat', () => {
  const rows = foldAgents([entry(), entry({ id: 'a222', spawnDepth: 2, parentAgentId: 'a111', toolUseId: 'toolu_nested' })], [], NOW).rows;
  assert.deepStrictEqual(rows.map((r) => r.id), ['a111', 'a222']);
});

test('the staleness cutoff drops a leftover meta an hour after its last transcript write', () => {
  const fresh = entry({ id: 'a-fresh', mtime: NOW - 59 * MINUTE });
  const old = entry({ id: 'a-old', toolUseId: 'toolu_old', mtime: NOW - 61 * MINUTE });
  const { rows, stale } = foldAgents([fresh, old], [], NOW);
  assert.deepStrictEqual(rows.map((r) => r.id), ['a-fresh']);
  assert.deepStrictEqual(stale, ['a-old'], 'a dropped agent must be reported so the log can explain the restart that follows');
  assert.strictEqual(AGENT_STALE_MS, 60 * MINUTE);
});

test('the cut is on SILENCE, not on age — a long-running agent that keeps writing stays live', () => {
  const ancient = entry({ id: 'a-old-but-working', startedAt: NOW - 8 * HOUR, mtime: NOW - MINUTE });
  const { rows, stale } = foldAgents([ancient], [], NOW);
  assert.deepStrictEqual(rows.map((r) => r.id), ['a-old-but-working']);
  assert.deepStrictEqual(stale, []);
  const quiet = entry({ id: 'a-quiet', mtime: NOW - 45 * MINUTE });
  assert.deepStrictEqual(foldAgents([quiet], [], NOW).rows.map((r) => r.id), ['a-quiet']);
});

test('an empty subagents directory folds to no rows', () => {
  assert.deepStrictEqual(foldAgents([], [], NOW), { rows: [], stale: [] });
});

test('describeAgent renders `agentType · description` plus a duration', () => {
  assert.deepStrictEqual(describeAgent({ id: 'a111', agentType: 'story-groom', description: 'Fold monster speed answers', model: 'haiku', startedAt: NOW - MINUTE }, NOW), {
    id: 'a111', label: 'story-groom · Fold monster speed answers', head: 'Haiku', title: 'story-groom · Fold monster speed answers',
    titled: false, model: 'haiku', duration: '1m',
  });
  assert.strictEqual(describeAgent({ id: 'a', agentType: 'x', description: 'y', startedAt: NOW }, NOW).model, '');
  assert.strictEqual(describeAgent({ id: 'a', agentType: 'general-purpose', description: '', startedAt: NOW - 20000 }, NOW).label, 'general-purpose');
  assert.strictEqual(describeAgent({ id: 'a', agentType: 'x', description: 'y', startedAt: NOW - 20000 }, NOW).duration, '20s');
  assert.strictEqual(describeAgent({ id: 'a', agentType: 'x', description: 'y', startedAt: NOW - 125 * MINUTE }, NOW).duration, '2h 5m');
  assert.strictEqual(describeAgent({ id: 'a', agentType: 'x', description: 'y' }, NOW).duration, '');
});

test('describeAgent drops the `general-purpose` prefix when there is a description (t-716f)', () => {
  assert.strictEqual(describeAgent({ id: 'a', agentType: 'general-purpose', description: 'high-t-4589: Swing sheet', startedAt: NOW - MINUTE }, NOW).label, 'high-t-4589: Swing sheet');
  assert.strictEqual(describeAgent({ id: 'a', agentType: 'Explore', description: 'haiku-t-4589: Find old paths', startedAt: NOW - MINUTE }, NOW).label, 'Explore · haiku-t-4589: Find old paths');
});

test('describeAgent names a titled spawn `<mode> <model>-<effort>-<task id>: <task title>` (t-0e99 FB1/FB5)', () => {
  const titled = describeAgent({ id: 'a', agentType: 'loop', description: 'work opus-medium-t-0bae: Stone island boss', model: 'opus', startedAt: NOW - MINUTE }, NOW);
  assert.deepStrictEqual([titled.head, titled.title, titled.label, titled.titled], ['Opus Medium', 't-0bae: Stone island boss', 'work opus-medium-t-0bae: Stone island boss', true]);
  const old = describeAgent({ id: 'a', agentType: 'loop', description: 'medium-t-0bae: Stone island', model: 'claude-sonnet-5-5', startedAt: NOW }, NOW);
  assert.deepStrictEqual([old.head, old.title], ['Sonnet Medium', 't-0bae: Stone island']);
  const full = describeAgent({ id: 'a', agentType: 'general-purpose', description: 'groom haiku-low-t-1: Short', startedAt: NOW }, NOW, (id) => (id === 't-1' ? 'The whole story title' : undefined));
  assert.deepStrictEqual([full.head, full.title], ['Haiku Low', 't-1: The whole story title']);
  const review = describeAgent({ id: 'a', agentType: 'general-purpose', description: 'review fable-xhigh-t-9: Check it', startedAt: NOW }, NOW, () => undefined);
  assert.equal(review.label, 'review fable-xhigh-t-9: Check it');
});

function row(id, over) {
  return Object.assign({ id, agentType: 'story-groom', description: `Groom ${id}`, startedAt: NOW - 3 * MINUTE }, over);
}

test('foldAgentEdges: a new id is a start', () => {
  const a = row('a1');
  const b = row('b2');
  assert.deepStrictEqual(foldAgentEdges([a], [a, b]), { started: [b], gone: [] });
});

test('foldAgentEdges: a missing id is a departure, carrying the row as it was BEFORE it left', () => {
  const a = row('a1', { startedAt: NOW - 7 * MINUTE });
  const b = row('b2');
  const edges = foldAgentEdges([a, b], [b]);
  assert.deepStrictEqual(edges, { started: [], gone: [a] });
  assert.strictEqual(edges.gone[0].startedAt, NOW - 7 * MINUTE);
});

test('foldAgentEdges: an unchanged set and empty→empty produce no edges', () => {
  const a = row('a1');
  assert.deepStrictEqual(foldAgentEdges([a], [row('a1')]), { started: [], gone: [] });
  assert.deepStrictEqual(foldAgentEdges([], []), { started: [], gone: [] });
});

test('foldAgentEdges: a reorder without a membership change produces no edges', () => {
  const a = row('a1');
  const b = row('b2');
  assert.deepStrictEqual(foldAgentEdges([a, b], [b, a]), { started: [], gone: [] });
});

test('foldAgentEdges: a resumed agent re-enters — gone, then started again, same id', () => {
  const a = row('a1');
  const finished = foldAgentEdges([a], []);
  assert.deepStrictEqual(finished, { started: [], gone: [a] });
  const resumed = row('a1', { startedAt: NOW - 10000 });
  assert.deepStrictEqual(foldAgentEdges([], [resumed]), { started: [resumed], gone: [] });
});

test('foldAgentEdges: a FAILED read over a non-empty baseline produces no edges at all', () => {
  const a = row('a1');
  const b = row('b2');
  assert.deepStrictEqual(foldAgentEdges([a, b], undefined), { started: [], gone: [] });
  assert.deepStrictEqual(foldAgentEdges([], undefined), { started: [], gone: [] });
  assert.deepStrictEqual(foldAgentEdges([a, b], [a, b]), { started: [], gone: [] });
});

test('describeAgentEdge renders a start and a departure with label, id and duration', () => {
  const a = row('a1', { description: 'Fold monster speed answers', startedAt: NOW - 4 * MINUTE });
  assert.strictEqual(describeAgentEdge('start', a, NOW), 'story-groom · Fold monster speed answers (agent a1)');
  assert.strictEqual(describeAgentEdge('gone', a, NOW),
    'story-groom · Fold monster speed answers (agent a1) — no longer live after 4m');
  assert.ok(!/finished/.test(describeAgentEdge('gone', a, NOW)));
});

test('describeAgentEdge names the spawn model when the meta carried one (t-0e99)', () => {
  const a = row('a1', { description: 'Groom it', model: 'haiku', startedAt: NOW - MINUTE });
  assert.strictEqual(describeAgentEdge('start', a, NOW), 'story-groom · Groom it · haiku (agent a1)');
  assert.ok(describeAgentEdge('gone', a, NOW).startsWith('story-groom · Groom it · haiku (agent a1)'));
  const t = row('a2', { description: 'groom haiku-high-t-1: Groom it', model: 'haiku', startedAt: NOW - MINUTE });
  assert.strictEqual(describeAgentEdge('start', t, NOW), 'groom haiku-high-t-1: Groom it (agent a2)');
});

test('describeAgentEdge: a departing row with no startedAt still reads cleanly', () => {
  const a = row('a1', { startedAt: undefined });
  assert.strictEqual(describeAgentEdge('gone', a, NOW), 'story-groom · Groom a1 (agent a1) — no longer live');
});

test('describeAgentSide names no agents, the fail-open, a kill, and a swallowed action', () => {
  assert.strictEqual(describeAgentSide([], false, true, NOW), 'no live subagents');
  assert.strictEqual(describeAgentSide([], true, true, NOW), 'no live subagents (session unreadable)');
  assert.strictEqual(describeAgentSide([row('a1')], false, true, NOW), 'killed 1 live subagent: story-groom · Groom a1');
  assert.strictEqual(describeAgentSide([row('a1'), row('b2')], false, true, NOW),
    'killed 2 live subagents: story-groom · Groom a1, story-groom · Groom b2');
  assert.strictEqual(describeAgentSide([row('a1')], false, false, NOW), '1 live subagent left running: story-groom · Groom a1');
});

test('rowsForEdges: a read of the session a restart just ENDED counts as failed for the edges', () => {
  const a = row('a1');
  assert.strictEqual(rowsForEdges(undefined, undefined), undefined);
  assert.strictEqual(rowsForEdges(undefined, 's-old'), undefined);
  assert.strictEqual(rowsForEdges({ sessionId: 's-old', rows: [a] }, 's-old'), undefined);
  const baseline = [];
  assert.deepStrictEqual(foldAgentEdges(baseline, rowsForEdges({ sessionId: 's-old', rows: [a] }, 's-old')), { started: [], gone: [] });
  assert.deepStrictEqual(foldAgentEdges(baseline, rowsForEdges({ sessionId: 's-new', rows: [] }, 's-old')), { started: [], gone: [] });
  assert.deepStrictEqual(rowsForEdges({ sessionId: 's-new', rows: [a] }, 's-old'), [a]);
  assert.deepStrictEqual(rowsForEdges({ sessionId: 's-new', rows: [] }, undefined), []);
});

test('workerHead title-cases model and effort for the sidebar rows (t-0e99)', () => {
  const { workerHead } = require('../out-test/subagents.js');
  assert.equal(workerHead('opus', 'medium'), 'Opus Medium');
  assert.equal(workerHead('fable', 'xhigh'), 'Fable Xhigh');
  assert.equal(workerHead('opus'), 'Opus');
  assert.equal(workerHead(''), '');
});

test('parseAgentModel reads the first real assistant model and skips CLI error lines (t-f934)', () => {
  const user = JSON.stringify({ type: 'user', message: { role: 'user', content: 'say "assistant"' } });
  const line = (model) => JSON.stringify({ type: 'assistant', message: { role: 'assistant', model } });
  assert.strictEqual(parseAgentModel([user, line('<synthetic>'), line('claude-fable-5-2'), line('claude-opus-5-5')].join('\n')), 'claude-fable-5-2');
  assert.strictEqual(parseAgentModel([user, line('<synthetic>')].join('\n')), undefined);
  assert.strictEqual(parseAgentModel(user), undefined);
  assert.strictEqual(parseAgentModel(line('claude-fable-5-2').slice(0, -4)), undefined);
  assert.strictEqual(parseAgentModel(JSON.stringify({ type: 'assistant', message: null })), undefined);
  assert.strictEqual(parseAgentModel(''), undefined);
});

test('modelMismatch flags only a configured id that differs beyond its suffix (t-f934)', () => {
  const configured = [
    { id: 'opus', modelId: 'claude-opus-5-5[1m]' },
    { id: 'fable', modelId: 'claude-fable-5-1' },
    { id: 'haiku', modelId: '' },
  ];
  const wrong = modelMismatch('fable', 'claude-fable-5-2', configured);
  assert.deepStrictEqual(wrong, { alias: 'fable', configured: 'claude-fable-5-1', observed: 'claude-fable-5-2' });
  assert.strictEqual(describeModelMismatch(wrong), 'transcript records claude-fable-5-2, MODELS.md holds claude-fable-5-1 for fable');
  assert.ok(modelMismatch('opus', 'claude-opus-5-6', configured));
  assert.strictEqual(modelMismatch('fable', 'claude-fable-5-1', configured), undefined);
  assert.strictEqual(modelMismatch('fable', 'claude-fable-5-1[1m]', configured), undefined);
  assert.strictEqual(modelMismatch('opus', 'claude-opus-5-5', configured), undefined);
  assert.strictEqual(modelMismatch('haiku', 'claude-haiku-5-5', configured), undefined);
  assert.strictEqual(modelMismatch('sonnet', 'claude-sonnet-5-5', configured), undefined);
  assert.strictEqual(modelMismatch('fable', undefined, configured), undefined);
  assert.strictEqual(modelMismatch('fable', 'claude-fable-5-2', []), undefined);
  for (const record of ['inherit', 'claude-fable-5-1', 'claude-opus-5-6[1m]', '']) {
    assert.strictEqual(modelMismatch(record, 'claude-sonnet-5-5', configured), undefined, record);
  }
});
