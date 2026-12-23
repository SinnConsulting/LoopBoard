'use strict';

const card = (ctx, id) => ctx.board.locator(`[data-card="${id}"]`);
const story = (ctx, id) => ctx.board.locator(`[data-task="${id}"]`);
const loopRow = (ctx, name) => ctx.sidebar.locator(`.loop-wrap:has(.label:text-is("${name}"))`);

module.exports = {
  card,
  story,
  loopRow,
  openStory: (ctx, id) => card(ctx, id).locator('.card-name'),
  grip: (ctx, id) => card(ctx, id).locator('.drag-handle'),
  column: (ctx, phase) => ctx.board.locator(`.col[data-phase="${phase}"]`),
  columnHead: (ctx, phase) => ctx.board.locator(`.col[data-phase="${phase}"] .col-head`),
  promoteCard: (ctx, id) => card(ctx, id).locator('.approve-btn'),
  promote: (ctx, id) => story(ctx, id).locator('.story-head .approve-btn'),
  approve: (ctx, id) => story(ctx, id).locator('.story-head .approve-btn'),
  demote: (ctx, id) => story(ctx, id).locator('.demote-btn'),
  close: (ctx) => ctx.board.locator('.story-head [aria-label="Close"]'),
  models: (ctx, id) => story(ctx, id).locator('.model-picks-btn'),
  questions: (ctx, id) => story(ctx, id).locator('.qa-panel'),
  suggestion: (ctx, id) => story(ctx, id).locator('.qa-suggestion').first(),
  delivered: (ctx, id) => story(ctx, id).locator('.review-block'),
  feedback: (ctx, id) => story(ctx, id).locator('.feedback-wrap'),
  addFeedback: (ctx, id) => story(ctx, id).locator('.feedback-add'),
  saveFeedback: (ctx, id) => story(ctx, id).locator('.feedback-composer .field-save-btn'),
  newStory: (ctx) => ctx.board.locator('.tb-new'),
  saveDraft: (ctx) => ctx.board.locator('.composer button:text-is("Save Draft")'),
  pick: (ctx, label) => ctx.board.locator(`.drawer select[aria-label="${label}"]`),
  initialize: (ctx) => ctx.board.locator('button:text-is("Initialize LoopBoard workspace")'),
  search: (ctx) => ctx.board.locator('#search-input'),
  clearSearch: (ctx) => ctx.board.locator('.search-clear'),
  waitsSwitch: (ctx) => ctx.board.locator('.waits-toggle'),
  waits: (ctx) => ctx.sidebar.locator('.attn-list'),
  waitsRow: (ctx, title) => ctx.sidebar.locator(`.attn-row:has(.attn-title:text-is("${title}"))`),
  loopBtn: (ctx, name, label) => loopRow(ctx, name).locator(`button[aria-label^="${label}"]`),
  loops: (ctx) => ctx.sidebar.locator('.sb-section:has(.loop-wrap)'),
  schedule: (ctx, name) => loopRow(ctx, name).locator('.restart-indicator'),
  section: (ctx, label) => ctx.sidebar.locator(`.sb-section:has(.sb-label:text-is("${label}"))`),
  tagOverview: (ctx) => ctx.sidebar.locator('button[title="Open the tag overview"]'),
  settingsLink: (ctx) => ctx.sidebar.locator('button[aria-label="Open extension settings"]'),
  DRAWER: '.drawer',
};
