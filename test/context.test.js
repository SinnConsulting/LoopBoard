'use strict';
// Context-usage measurement (t-2b89). The file layouts under ~/.claude are internal to Claude Code
// and known only by observation, so these tests pin the SHAPE we parse and — just as important —
// that anything unexpected yields "no measurement" instead of a wrong number or a throw.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const {
  sessionName, windowSizeFor, DEFAULT_WINDOW, LARGE_WINDOW,
  parseSessionPointer, matchesSlot, newestPointer, parseTranscriptUsage, contextPercent,
  describeContext, describeThreshold, sanitizeContextAction, sanitizeContextPercent,
  shouldTrip, shouldClearTrip, isStaleSession, sessionSuffix, spawnSessionName,
} = require('../out-test/context.js');
const { buildClaudeBase } = require('../out-test/loop.js');

const CWD = '/Users/x/LoopBoard';

function assistantLine(usage, extra) {
  return JSON.stringify(Object.assign({ type: 'assistant', isSidechain: false, message: { model: 'claude-opus-5', usage } }, extra || {}));
}

test('sessionName is the slot-derived --name the spawn line carries', () => {
  assert.equal(sessionName('opus', 'p'), 'loopboard-p-opus');
  assert.equal(sessionName('fable', 'p'), 'loopboard-p-fable');
});

// No encodeProjectDir any more: reproducing Claude Code's directory encoding was wrong for every
// path containing a `.`, `_` or space, and failed silently. The reader searches projects/* for
// <sessionId>.jsonl instead, so there is no encoding left to test (t-2b89 review).

// The window is nowhere on disk, so it is derived from the model id — and the `[1m]` suffix alone
// is NOT the test: a live `--model sonnet` loop reported `61k/1000k`, because the 5-series models
// are natively 1M. Assuming 200k there reported 24% for a real 6% and would have tripped a
// threshold restart four times too early (t-2b89 review feedback).
test('window size: 5-series models are 1M with no suffix, older ones are 200k', () => {
  assert.equal(windowSizeFor('sonnet'), LARGE_WINDOW, 'the bare alias is today Sonnet 5');
  assert.equal(windowSizeFor('opus'), LARGE_WINDOW);
  assert.equal(windowSizeFor('fable'), LARGE_WINDOW);
  assert.equal(windowSizeFor('claude-sonnet-4-5'), DEFAULT_WINDOW);
  assert.equal(windowSizeFor('claude-opus-4-1'), DEFAULT_WINDOW);
  assert.equal(windowSizeFor('haiku-4-5'), DEFAULT_WINDOW);
});

test('an explicit [1m] suffix always means the 1M window', () => {
  assert.equal(windowSizeFor('claude-sonnet-4-5[1m]'), LARGE_WINDOW);
  assert.equal(windowSizeFor('sonnet[1M]'), LARGE_WINDOW);
  // The only case the suffix clause exists for: a 200k model asked for the 1M window, measured on a
  // transcript line that names the plain model id. Without this the clause could be deleted and
  // every other test would still pass (t-2b89 review).
  assert.equal(windowSizeFor('sonnet[1m]', 'claude-sonnet-4-5'), LARGE_WINDOW);
});

test("the transcript's own model id wins over the configured --model string", () => {
  // The slot spawned as `sonnet`; the line we measured says what actually ran.
  assert.equal(windowSizeFor('sonnet', 'claude-sonnet-4-5'), DEFAULT_WINDOW);
  assert.equal(windowSizeFor('some-org-alias', 'claude-opus-5'), LARGE_WINDOW);
  assert.equal(windowSizeFor('some-org-alias', ''), DEFAULT_WINDOW, 'an unknown id stays conservative');
});

test('parseSessionPointer keeps identity fields and rejects anything else', () => {
  const p = parseSessionPointer(JSON.stringify({ pid: 1, sessionId: 's1', cwd: CWD, name: 'loopboard-p-opus', status: 'busy' }));
  assert.deepEqual(p, { sessionId: 's1', cwd: CWD, name: 'loopboard-p-opus', updatedAt: 0 });
  const stamped = parseSessionPointer(JSON.stringify({ sessionId: 's1', cwd: CWD, name: 'n', updatedAt: '2026-09-05T10:00:00Z' }));
  assert.equal(stamped.updatedAt, Date.parse('2026-09-05T10:00:00Z'), 'an ISO updatedAt is parsed');
  assert.equal(parseSessionPointer('not json'), undefined);
  assert.equal(parseSessionPointer(JSON.stringify({ cwd: CWD })), undefined, 'no sessionId -> no pointer');
});

test('a slot is matched by name AND cwd — cwd alone cannot separate two loops', () => {
  const base = { sessionId: 's1', cwd: CWD, name: 'loopboard-p-opus', updatedAt: 0 };
  assert.equal(matchesSlot(base, CWD, 'opus', 'p'), true);
  assert.equal(matchesSlot(base, CWD, 'sonnet', 'p'), false, 'same cwd, different slot');
  assert.equal(matchesSlot(base, '/other', 'opus', 'p'), false, 'another workspace');
  assert.equal(matchesSlot({ ...base, name: '' }, CWD, 'opus', 'p'), false, 'a session spawned without --name');
});

test('a collision-suffixed --name (recycle respawn while the old process still holds it) still matches its slot', () => {
  const base = { sessionId: 's', cwd: CWD, name: 'loopboard-p-opus-replicated-crab', updatedAt: 0 };
  assert.equal(matchesSlot(base, CWD, 'opus', 'p'), true);
  assert.equal(matchesSlot(base, CWD, 'sonnet', 'p'), false, 'suffix never crosses slots');
  assert.equal(matchesSlot({ ...base, name: 'loopboard-p-opusx' }, CWD, 'opus', 'p'), false, 'only a `-` separated suffix counts');
});

// t-x1t1: every spawn gets its own `--name` suffix, so the name is globally unique and Claude Code
// never renames it (`nameSource: "collision"`) — neither against a second VSCode window on another
// folder (the `--name` registry is global) nor against a recycle's still-shutting-down process.
test('the spawn suffix is [0-9a-f] only, for every injected random value including the broken ones', () => {
  for (const r of [0, 0.5, 0.999999, 1, -1, 2, NaN, Infinity, -Infinity]) {
    const s = sessionSuffix(r);
    assert.match(s, /^[0-9a-f]{4}$/, `suffix for ${r} must be shell-safe hex, got "${s}"`);
  }
  for (let i = 0; i < 500; i++) assert.match(sessionSuffix(Math.random()), /^[0-9a-f]{4}$/);
  assert.equal(sessionSuffix(0), '0000', 'the low end is padded, never shortened');
  assert.equal(sessionSuffix(1), 'ffff', 'the top of the range stays in 4 chars');
});

test('a suffixed spawn name keeps the slot prefix, so matchesSlot accepts it and other slots do not', () => {
  const name = spawnSessionName('opus', 'p', sessionSuffix(0.5));
  assert.equal(name, 'loopboard-p-opus-8000');
  const pointer = { sessionId: 's', cwd: CWD, name, updatedAt: 0 };
  assert.equal(matchesSlot(pointer, CWD, 'opus', 'p'), true);
  assert.equal(matchesSlot(pointer, CWD, 'sonnet', 'p'), false, 'a suffix never crosses slots');
  assert.equal(matchesSlot(pointer, '/other', 'opus', 'p'), false, 'nor workspaces');
});

test('sessionName(model) stays the bare prefix — matchesSlot builds its prefix from it', () => {
  assert.equal(sessionName('opus', 'p'), 'loopboard-p-opus');
  assert.equal(sessionName('sonnet', 'p'), 'loopboard-p-sonnet');
  assert.equal(sessionName('fable', 'p'), 'loopboard-p-fable');
});

test('buildClaudeBase renders the suffixed name onto the spawn line', () => {
  const line = buildClaudeBase('auto', 'opus', spawnSessionName('opus', 'p', sessionSuffix(0.5)));
  assert.equal(line, "claude --permission-mode auto --model 'opus' --effort low --name loopboard-p-opus-8000");
});

test('usage = the LAST main-chain assistant line, summing the three input counters', () => {
  const tail = [
    '',
    assistantLine({ input_tokens: 1, cache_read_input_tokens: 1, cache_creation_input_tokens: 1, output_tokens: 999 }),
    assistantLine({ input_tokens: 32, cache_read_input_tokens: 49840, cache_creation_input_tokens: 5888, output_tokens: 302 }),
  ].join('\n');
  assert.deepEqual(parseTranscriptUsage(tail, true), { used: 55760, model: 'claude-opus-5' });
});

test('sidechain (subagent) lines are skipped — their usage is a different context', () => {
  const tail = [
    assistantLine({ input_tokens: 100, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }),
    assistantLine({ input_tokens: 7, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }, { isSidechain: true }),
  ].join('\n');
  assert.equal(parseTranscriptUsage(tail, true).used, 100);
});

test('user lines, unparseable lines and an empty transcript never produce a number', () => {
  assert.equal(parseTranscriptUsage('', true), undefined);
  assert.equal(parseTranscriptUsage('{"type":"user","message":{}}\n{ broken', true), undefined);
  assert.equal(parseTranscriptUsage(assistantLine({}), true), undefined, 'a zero-token line is not a measurement');
});

test('a tail that starts mid-line drops its first, truncated line', () => {
  const good = assistantLine({ input_tokens: 10, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 });
  const tail = 'read_input_tokens":123456}}}\n' + good;
  assert.equal(parseTranscriptUsage(tail).used, 10);
  // Same text read as a whole file keeps every line — but the broken one still fails to parse.
  assert.equal(parseTranscriptUsage(tail, true).used, 10);
});

test('the dropped first line is dropped because it is FIRST, not because it is malformed', () => {
  // The test above passes even without the isWholeFile guard, since its truncated line fails
  // JSON.parse anyway — so it never actually exercised the guard (t-2b89 review). Here the first
  // line is valid JSON with a different number: a tail must ignore it (it may be a fragment that
  // happens to parse), a whole file must not.
  const first = assistantLine({ input_tokens: 700, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 });
  const onlyLine = first;
  assert.equal(parseTranscriptUsage(onlyLine), undefined, 'a tail whose only line is line 1 has no measurement');
  assert.equal(parseTranscriptUsage(onlyLine, true).used, 700, 'as a whole file that same line counts');
});

test('percent is rounded and clamped — a reshaped transcript never yields NaN or 4000%', () => {
  assert.equal(contextPercent(55760, 200000), 28);
  assert.equal(contextPercent(0, 200000), 0);
  assert.equal(contextPercent(400000, 200000), 100);
  assert.equal(contextPercent(1, 0), 0);
});

test('describeContext renders the row label, and names a deferred restart', () => {
  assert.equal(describeContext(55760, 200000), 'ctx 56k / 200k · 28%');
  assert.equal(describeContext(55760, 200000, true), 'ctx 56k / 200k · 28% · restart waiting for task');
});

test('config values are sanitized: percent out of range means OFF, action defaults to recycle', () => {
  assert.equal(sanitizeContextPercent(50), 50);
  assert.equal(sanitizeContextPercent(0), 0);
  assert.equal(sanitizeContextPercent(101), 0);
  assert.equal(sanitizeContextPercent(-5), 0);
  assert.equal(sanitizeContextPercent('50'), 0);
  assert.equal(sanitizeContextAction('clear'), 'clear');
  assert.equal(sanitizeContextAction('stop'), 'recycle', 'an automatic action never leaves a slot dead');
  assert.equal(sanitizeContextAction(undefined), 'recycle');
});

test('shouldTrip: off at 0, fires once per session, re-arms on a new session', () => {
  assert.equal(shouldTrip(90, 0, 's1', undefined), false, 'threshold 0 disables the restart entirely');
  assert.equal(shouldTrip(49, 50, 's1', undefined), false);
  assert.equal(shouldTrip(50, 50, 's1', undefined), true);
  assert.equal(shouldTrip(80, 50, 's1', 's1'), false, 'hysteresis: this session already tripped');
  assert.equal(shouldTrip(80, 50, 's2', 's1'), true, 'a restart/clear starts a new session id');
});

test('newestPointer breaks a multi-match tie by updatedAt, not directory order', () => {
  // Two VSCode windows on the same folder, or a stale <pid>.json from a SIGKILLed process: taking
  // the first match showed another process's number and could restart a healthy loop (t-2b89).
  const stale = { sessionId: 'stale', cwd: CWD, name: 'loopboard-opus', updatedAt: 1000 };
  const live = { sessionId: 'live', cwd: CWD, name: 'loopboard-opus', updatedAt: 9000 };
  assert.equal(newestPointer([stale, live]).sessionId, 'live');
  assert.equal(newestPointer([live, stale]).sessionId, 'live', 'order of discovery must not matter');
  assert.equal(newestPointer([]), undefined);
});

test('shouldClearTrip re-arms on the way down, with a band so a hovering value cannot flap', () => {
  // Keying the hysteresis on the session id alone assumed every reset starts a NEW session, but
  // `/clear` reuses the process and auto-compaction drops usage in place — without a down edge
  // that loop could never trip again (t-2b89 review).
  assert.equal(shouldClearTrip(80, 50), false);
  assert.equal(shouldClearTrip(50, 50), false, 'still at the threshold');
  assert.equal(shouldClearTrip(46, 50), false, 'inside the band — not yet re-armed');
  assert.equal(shouldClearTrip(45, 50), true);
  assert.equal(shouldClearTrip(0, 0), false, 'threshold 0 means the feature is off');
});

test('describeThreshold names the configured restart point, and says nothing when off', () => {
  // The orange zone on the bar is the only thing marking where a session gets restarted, so it
  // carries this as its tooltip — an unexplained colour band would be worse than no band.
  assert.equal(describeThreshold(80, 'recycle'), 'restart at 80%');
  assert.equal(describeThreshold(80, 'clear'), '/clear at 80%', 'the verb follows contextLimit.action');
  assert.equal(describeThreshold(0, 'recycle'), '', 'percent 0 = off, so there is no such point');
  assert.equal(describeThreshold(-5, 'clear'), '', 'a nonsense threshold draws no zone either');
});

test('a reading that still carries the ended session id is stale until a different id appears', () => {
  // t-c7a2: a restart disposes the terminal and respawns 400 ms later, and both terminal events
  // poll — long before the new `claude` has written its session file. Until then the only file
  // matching our --name + cwd is the ended session's, so the reader resolves its id and its
  // transcript still reads at the pre-restart number.
  assert.equal(isStaleSession('s1', 's1'), true, 'same id as the one we just ended = the old file');
  assert.equal(isStaleSession('s2', 's1'), false, 'a different id is the new session — guard released');
  assert.equal(isStaleSession('s1', undefined), false, 'nothing was ended, so nothing is stale');
  assert.equal(isStaleSession('', ''), true, 'an empty recorded id still matches itself, not undefined');
});

test('the stale guard is what protects a wiped hysteresis marker, not shouldTrip', () => {
  // Every restart path wipes `trippedSession`, so on its own shouldTrip WOULD fire again on the
  // dead session's number — which is exactly the observed restart storm. Composition, not either
  // function alone, is the fix: the guard runs first and the reading never reaches shouldTrip.
  assert.equal(shouldTrip(41, 35, 's1', undefined), true, 'marker gone: the stale reading would trip');
  assert.equal(isStaleSession('s1', 's1'), true, 'so it must be discarded before shouldTrip is asked');
  // The new session is measured normally the moment its own id shows up, from its real small number.
  assert.equal(isStaleSession('s2', 's1'), false);
  assert.equal(shouldTrip(3, 35, 's2', undefined), false, 'fresh session, well under the threshold');
});

// ---- t-0e99: the one orchestrator loop ----

test('the orchestrator spawns as loopboard-<project>-orchestrator-<suffix>, and only that name matches it', () => {
  assert.equal(sessionName('orchestrator', 'My App'), 'loopboard-my-app-orchestrator');
  assert.equal(spawnSessionName('orchestrator', 'My App', 'ab12'), 'loopboard-my-app-orchestrator-ab12');
  const mine = { sessionId: 's1', cwd: CWD, name: 'loopboard-my-app-orchestrator-ab12', updatedAt: 0 };
  assert.equal(matchesSlot(mine, CWD, 'orchestrator', 'My App'), true);
  assert.equal(matchesSlot({ ...mine, cwd: '/elsewhere' }, CWD, 'orchestrator', 'My App'), false);
  assert.equal(matchesSlot({ ...mine, name: 'loopboard-other-orchestrator-ab12' }, CWD, 'orchestrator', 'My App'), false);
  assert.equal(matchesSlot({ ...mine, name: 'loopboard-orchestrator-ab12' }, CWD, 'orchestrator', 'My App'), false);
  // A per-model loop left over from before the update never reads as the orchestrator's session.
  for (const legacy of ['loopboard-opus', 'loopboard-opus-1a2b', 'loopboard-sonnet-replicated-crab']) {
    assert.equal(matchesSlot({ ...mine, name: legacy }, CWD, 'orchestrator', 'My App'), false, legacy);
  }
});

test('Haiku 5.5 carries the 1M window, by alias and by transcript id; older Haiku stays at 200k', () => {
  assert.equal(windowSizeFor('haiku'), LARGE_WINDOW);
  assert.equal(windowSizeFor('some-org-alias', 'claude-haiku-5-5'), LARGE_WINDOW);
  assert.equal(windowSizeFor('haiku-4-5'), DEFAULT_WINDOW);
});

test('sanitizeProject yields a non-empty shell-safe [a-z0-9-] segment', () => {
  const { sanitizeProject } = require('../out-test/context.js');
  assert.equal(sanitizeProject('My App'), 'my-app');
  assert.equal(sanitizeProject("it's $HOME; rm -rf"), 'it-s-home-rm-rf');
  assert.equal(sanitizeProject('--proj--'), 'proj');
  assert.equal(sanitizeProject('caf\u00e9 \u65e5\u672c'), 'caf');
  for (const empty of ['', '   ', '\u65e5\u672c', '---']) assert.equal(sanitizeProject(empty), 'workspace');
  const long = sanitizeProject('a'.repeat(23) + ' ' + 'b'.repeat(10));
  assert.equal(long, 'a'.repeat(23));
  assert.ok(sanitizeProject('x'.repeat(100)).length <= 24);
  assert.match(sanitizeProject('Wei$rd `name` "q"'), /^[a-z0-9-]+$/);
});

// t-24da: a leftover session of another spawn of the same slot (same prefix, other suffix) read at
// 31% and tripped a second restart about 1 s after every start.
test('pickPointer selects only the pointer of the current spawn name', () => {
  const { pickPointer } = require('../out-test/context.js');
  const own = { sessionId: 'own', cwd: CWD, name: 'loopboard-p-orchestrator-ab12', updatedAt: 1000 };
  const foreign = { sessionId: 'a70800b7', cwd: CWD, name: 'loopboard-p-orchestrator-5174', updatedAt: 9000 };
  assert.ok(matchesSlot(foreign, CWD, 'orchestrator', 'p'), 'the leftover is a slot match');

  const onlyForeign = pickPointer([foreign], 'loopboard-p-orchestrator-ab12');
  assert.equal(onlyForeign.pointer, undefined, 'no own file yet: nothing is measured');
  assert.deepEqual(onlyForeign.foreign, [foreign]);
  assert.equal(shouldTrip(31, 25, foreign.sessionId, undefined), true, 'the foreign reading would have tripped');

  const both = pickPointer([foreign, own], 'loopboard-p-orchestrator-ab12');
  assert.equal(both.pointer, own, 'own wins although the foreign one is newer');
  assert.deepEqual(both.foreign, [foreign]);

  const renamed = { ...own, sessionId: 'renamed', name: 'loopboard-p-orchestrator-ab12-quiet-otter' };
  assert.equal(pickPointer([foreign, renamed], 'loopboard-p-orchestrator-ab12').pointer, renamed, 'collision tail');

  const glued = { ...own, sessionId: 'glued', name: 'loopboard-p-orchestrator-ab123' };
  const r = pickPointer([glued], 'loopboard-p-orchestrator-ab12');
  assert.equal(r.pointer, undefined, 'a name that only begins with the spawn name is not own');
  assert.deepEqual(r.foreign, [glued]);

  for (const name of [undefined, '']) {
    const legacy = pickPointer([own, foreign], name);
    assert.equal(legacy.pointer, newestPointer([own, foreign]), 'unknown spawn name keeps newestPointer');
    assert.deepEqual(legacy.foreign, []);
  }
  assert.equal(pickPointer([], 'loopboard-p-orchestrator-ab12').pointer, undefined);
});

test('parseSessionPointer keeps the session status as a string when asked, and nothing else', () => {
  const at = (status) => {
    const o = { sessionId: 's1', cwd: CWD, name: 'n' };
    if (status !== undefined) o.status = status;
    return parseSessionPointer(JSON.stringify(o), true);
  };
  for (const s of ['idle', 'busy', 'waiting', 'shell', 'something-new']) assert.equal(at(s).status, s, s);
  assert.equal(at(3).status, undefined, 'a number is unreadable');
  assert.ok(!('status' in at(undefined)), 'a missing key is unreadable');
  assert.ok(!('status' in parseSessionPointer(JSON.stringify({ sessionId: 's1', cwd: CWD, status: 'idle' }))), 'identity only by default');
});
