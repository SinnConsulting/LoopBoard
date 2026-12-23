'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { buildMigrationPlan } = require('../out-test/settingsmigrate.js');
const { formKeys } = require('../out-test/settingsform.js');
const { openBoard, entry } = require('./board-page.js');

const root = path.resolve(__dirname, '..');
const KEY = 'loopBoard.cardsStartCollapsed';
const configuration = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).contributes.configuration;

test('the card start setting is gone from the manifest, the code and the guide', () => {
  assert.ok(!formKeys(configuration).includes(KEY));
  const files = ['package.json', 'docs/guide.md', 'media/board.js', 'media/settings.js', ...fs.readdirSync(path.join(root, 'src')).map((f) => 'src/' + f)];
  for (const f of files) assert.doesNotMatch(fs.readFileSync(path.join(root, f), 'utf8'), /cardsStartCollapsed/, f);
});

test('the settings cleanup removes a stored value, whatever it is', () => {
  for (const value of [true, false]) {
    const plan = buildMigrationPlan(formKeys(configuration), { [KEY]: value });
    assert.deepEqual(JSON.parse(JSON.stringify(plan.writes)), [{ key: KEY }], 'one write without a value removes the key');
  }
});

test('no card opens inside a column and nothing is left to collapse all of them', () => {
  const page = openBoard([entry('t-1', 'One', 'new'), entry('t-2', 'Two', 'backlog')]);
  page.open('t-1');
  assert.equal(page.card('t-1').querySelectorAll('.story-body').length, 0);
  assert.equal(page.all('.story').length, 1);
  for (const label of ['Expand all', 'Collapse all']) assert.equal(page.button(label), null);
});

test('a saved state of the tab layout causes no error and starts with sensible columns', () => {
  const old = {
    phase: 'review', overviewTag: 'api', overviewSelected: false, lastTag: 'api', tagGroups: {},
    collapsedDefault: { new: false }, collapsed: { new: { 't-1': false } }, appliedCardsCollapsed: true,
    sections: { new: { 't-1': { problem: false, goals: true } } }, userQuery: '', viewQuery: 'task:t-1',
  };
  const page = openBoard([entry('t-1', 'One', 'new', { goals: 'G' })], [], old);
  assert.equal(page.all('.col').length, 6, 'the columns, not the tag overview');
  assert.equal(page.input.value, '');
  page.open('t-1');
  assert.ok(page.story.textContent.includes('G'), 'the old per-tab fold no longer applies');
  for (const gone of ['phase', 'collapsed', 'collapsedDefault', 'appliedCardsCollapsed', 'viewQuery', 'overviewSelected']) assert.ok(!(gone in page.saved), gone);
});
