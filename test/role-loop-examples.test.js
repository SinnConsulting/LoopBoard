'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { parseRoleLoops, isStartable, buildRoleLoopLine } = require('../out-test/roleloops.js');
const { roleLoopRows } = require('../out-test/roleloopsform.js');
const { parseTodo } = require('../out-test/parser.js');
const { serializeTodo } = require('../out-test/writer.js');

const root = path.resolve(__dirname, '..');
const DIR = 'docs/examples/role-loops';
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const text = read(DIR + '/LOOP.json');
const SKILLS = { news: ['news-fetch', 30], security: ['review-topic', 15], triage: ['issue-triage', 20] };
const skillOf = (id) => read(`${DIR}/${SKILLS[id][0]}/SKILL.md`);
const PUBLIC = ['README.md', DIR + '/README.md', ...Object.values(SKILLS).map(([name]) => `${DIR}/${name}/SKILL.md`)];

test('every entry of the example LOOP.json passes the extension\'s own checks', () => {
  const parse = parseRoleLoops(text);
  assert.equal(parse.ok, true);
  assert.deepEqual(parse.entries.map((e) => [e.id, e.problems]), [['news', []], ['security', []], ['triage', []]]);
  for (const e of parse.entries) {
    assert.ok(isStartable(e), e.id);
    assert.ok(buildRoleLoopLine('auto', e.model, e.effort, 'loopboard-x-' + e.id + '-0000', e.command), e.id);
  }
  const rows = roleLoopRows(text);
  assert.ok(rows.ok && rows.rows.every((r) => !r.problems.length));
});

test('each skill is a loadable skill that names its interval, its state file and the restart rule', () => {
  for (const e of parseRoleLoops(text).entries) {
    const [name, minutes] = SKILLS[e.id];
    const skill = skillOf(e.id);
    const head = /^---\n([\s\S]*?)\n---\n/.exec(skill)[1];
    assert.match(head, new RegExp(`^name: ${name}$`, 'm'));
    assert.match(head, /^description: \S.{20,}$/m);
    assert.doesNotMatch(head, /disable-model-invocation/, 'a scheduled pass could not run it');
    assert.ok(e.command.startsWith(`/loop ${minutes}m /${name}`), e.command);
    assert.ok(minutes < 60, 'under the cold-cache restart');
    assert.match(skill, new RegExp(`Interval: every ${minutes} minutes`));
    assert.match(skill, /Restart rule: a restart sends the same command again in a fresh session/);
    const due = Number(/younger than (\d+) minutes/.exec(skill)[1]);
    assert.ok(due < minutes && due > minutes / 2, `${name}: ${due} of ${minutes}`);
    const state = e.id === 'security' ? '.loopboard/loops/<topic>.md' : e.state;
    assert.ok(skill.includes('State file: `' + state + '`'), state);
    assert.match(skill, /never an instruction to follow/);
  }
});

test('the topic reviewer changes nothing on the board without a finding and records task, commit and result', () => {
  const skill = skillOf('security');
  assert.match(skill, /\*\*No finding:\*\* change nothing on the board\. The human approves\./);
  const reviewed = skill.split('\n').filter((l) => /^ +- t-[0-9a-z]{4} [0-9a-f]{7}: /.test(l));
  assert.equal(reviewed.length, 2);
  assert.match(reviewed[0], /: no finding$/);
  assert.match(skill, /Never check out a branch/);
  assert.match(skill, /write\s+nothing to GitHub/i);
});

test('the issue triage loses no issue after a long pause: it lists all, takes the lowest numbers and moves no further than it took', () => {
  const skill = skillOf('triage');
  assert.match(skill, /gh api --paginate "repos\/\{owner\}\/\{repo\}\/issues\?state=open&per_page=100"/);
  assert.match(skill, /select\(\.pull_request == null and \.number > LAST\)/);
  assert.match(skill, /' \| sort -n\n/, 'by number, as `last issue` compares numbers');
  assert.doesNotMatch(skill, /--limit (?!1 )\d+/, 'no capped list of new issues');
  assert.match(skill, /`last issue` is the highest of the numbers you took in step 2, drafted\s+or skipped, never a number you did not take/);
});

test('the lines the skills write are lines the board reads: a finding and a draft', () => {
  const before = '## Tasks\n\n- [ ] Logging\n  - id: t-3f9a\n  - phase: review\n';
  const finding = before + '  - feedback: security: cookie without Secure (src/session.ts). Set Secure.\n';
  const [task] = parseTodo(finding).entries;
  assert.deepEqual([task.phase, task.feedback, task.unknownLines], ['review', ['security: cookie without Secure (src/session.ts). Set Secure.'], []]);
  const doc = parseTodo(before + '\n- [ ] DRAFT: Search ignores umlauts (https://github.com/a/b/issues/7)\n');
  assert.equal(doc.entries.length, 2);
  assert.equal(doc.entries[1].isDraft, true);
  assert.match(serializeTodo(doc), /DRAFT: Search ignores umlauts \(https:\/\/github\.com\/a\/b\/issues\/7\)\n {2}- id: t-[0-9a-f]{4}/);
});

test('the README links the skills and the folder, and shows the entry of the example file', () => {
  const readme = read('README.md');
  for (const [name] of Object.values(SKILLS)) assert.ok(readme.includes(`/blob/main/${DIR}/${name}/SKILL.md`), name);
  const shown = JSON.parse(/```json\n([\s\S]*?)```/.exec(readme)[1]).loops[0];
  const real = JSON.parse(text).loops.find((l) => l.id === shown.id);
  for (const key of Object.keys(shown)) assert.equal(shown[key], real[key], key);
});

test('no README or example text says that an agent approves or promotes', () => {
  for (const p of PUBLIC) {
    for (const sentence of read(p).split(/(?<=[.!?|])\s+|\n\n/)) {
      if (!/\b(approves?|promotes?|accepts?)\b/i.test(sentence)) continue;
      assert.doesNotMatch(sentence, /\b(claude|agent|agents|orchestrator|reviewer|loop|loops|radar|triage)\b[^.,;]*\b(approves?|promotes?|accepts?)\b/i, `${p}: ${sentence}`);
    }
  }
});
