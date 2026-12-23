'use strict';

const { files } = require('../lib/workspace');
const { closeUp } = require('../lib/frame');
const ui = require('../lib/ui');

const ID = 't-9c1d';
const TAGGED = { 't-4f2a': 'api', 't-7b3e': 'ci', 't-2d8c': 'ci', 't-5e61': 'api', 't-a13f': 'observability' };

function tagged(ids) {
  const out = files(ids);
  for (const [id, tags] of Object.entries(TAGGED)) {
    out[`tasks/${id}.md`] = out[`tasks/${id}.md`].replace(/^(- added: .*)$/m, `$1\n- tags: ${tags}`);
  }
  out['tasks/t-31b0.md'] = '# Paginate the /v1/orders endpoint with opaque cursors (t-31b0)\n\n## Meta\n- added: 2026-09-12\n- completed: 2026-09-22\n- tags: api\n';
  out['tasks/t-c8e4.md'] = '# Add health and readiness probes for Kubernetes (t-c8e4)\n\n## Meta\n- added: 2026-09-10\n- completed: 2026-09-19\n- tags: api, ci\n';
  out['tags.md'] = '# Tags\n\n- api: blue\n- ci: orange\n- observability: purple\n';
  return out;
}

module.exports = {
  ...closeUp(640),
  workspace: () => ({ files: tagged(['t-4f2a', ID, 't-7b3e', 't-2d8c', 't-5e61', 't-a13f']) }),
  webviewState: { board: { openId: ID } },
  async run(rec, ctx) {
    const { board } = ctx;
    const story = ui.story(ctx, ID);
    await rec.placeCursor(300, 520);
    await rec.caption('1', 'Tag a story, and give the tag a <b>color</b>');
    await rec.hold(700);
    await rec.click(story.locator('.tag-add'), { ms: 600 });
    await rec.hold(200);
    await rec.type('billing');
    await ctx.page.keyboard.press('Enter');
    await rec.hold(500);
    await rec.click(story.locator('.tagchip[data-tag="billing"] .tagchip-dot'), { ms: 500 });
    await rec.hold(500);
    await rec.click(story.locator('.tag-swatch.tagc-green'), { ms: 400 });
    await rec.hold(900);
    await rec.click(ui.close(ctx), { ms: 420 });
    await rec.hold(400);

    await rec.caption('2', '<code>tag:api</code> searches every phase');
    await rec.click(ui.search(ctx), { ms: 500 });
    await rec.type('tag:api', { chunk: 7 });
    await rec.hold(1500);
    await rec.click(ui.clearSearch(ctx), { ms: 420 });

    await rec.caption('3', 'Click a tag to see how far the topic is');
    await rec.click(ui.card(ctx, 't-4f2a').locator('.tagchip-name'), { ms: 500 });
    await rec.hold(400);
    await rec.light(board.locator('.tag-progress'), 1700);
    await rec.click(board.locator('.tag-pick:has-text("ci")'), { ms: 500 });
    await rec.hold(1700);
    await rec.hideCaption();
    await rec.moveTo(300, 520, 400);
    await rec.loopBack();
  },
};
