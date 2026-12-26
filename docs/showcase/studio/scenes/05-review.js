'use strict';

const { files } = require('../lib/workspace');
const { closeUp } = require('../lib/frame');
const ui = require('../lib/ui');

const ID = 't-a13f';

module.exports = {
  ...closeUp(640),
  workspace: () => ({ files: files([ID, 't-7b3e']) }),
  setup(host) { Object.assign(host.loop('orchestrator'), { running: true, context: { used: 305000 } }); },
  async run(rec, ctx) {
    const { host } = ctx;
    await ctx.board.locator('.cols').evaluate((el) => { el.scrollLeft = el.scrollWidth; });
    await rec.placeCursor(300, 420);
    await rec.caption('1', 'Finished work lands in <b>Review</b>');
    await rec.hold(1000);
    await rec.click(ui.openStory(ctx, ID));
    await rec.caption('2', 'Read what was built, with its pull request');
    await rec.click(ui.deliveredHead(ctx, ID));
    await rec.light(ui.delivered(ctx, ID), 2200);

    await rec.caption('3', 'Not quite? Send it back with <b>feedback</b>');
    await rec.click(ui.addFeedback(ctx, ID), { ms: 500 });
    await rec.hold(200);
    await rec.type('Also redact the Cookie header.', { per: 40, chunk: 2 });
    await rec.click(ui.saveFeedback(ctx, ID), { ms: 400 });
    await rec.hold(1100);

    host.editIndex(ID, (e) => { e.phase = 'inprogress'; });
    await host.refresh();
    await rec.hold(900);
    host.editIndex(ID, (e) => { e.phase = 'review'; e.feedback = []; });
    host.editDetail(ID, (d) => {
      d.delivered = d.delivered.replace('Request bodies and the `authorization` header are redacted.', 'Request bodies, the `authorization` header and **cookies** are redacted.');
    });
    await host.refresh();
    await rec.caption('4', 'Reworked and delivered again. <b>Approve</b>');
    await rec.scroll(host.frames.board, 0, 300);
    await rec.hold(1300);
    await rec.click(ui.approve(ctx, ID));
    await rec.hold(2000);
    await rec.hideCaption();
    await rec.moveTo(300, 420, 400);
    await rec.loopBack();
  },
};
