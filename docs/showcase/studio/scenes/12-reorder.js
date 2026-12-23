'use strict';

const { files } = require('../lib/workspace');
const ui = require('../lib/ui');

const ID = 't-5e61';
const TOP = 't-7b3e';

module.exports = {
  viewport: { width: 1000, height: 640 },
  workspace: () => ({
    files: files([TOP, 't-4f2a', ID, 't-a13f'], {
      overrides: { 't-4f2a': ['phase: backlog', 'model: opus'], [ID]: ['phase: backlog', 'model: opus'] },
    }),
  }),
  layout: { sidebar: false, panel: false, feature: 'Drag to reorder' },
  async run(rec, ctx) {
    const { page, host } = ctx;
    await rec.placeCursor(620, 470);
    await rec.caption('1', 'The Orchestrator takes the Backlog <b>top down</b>');
    await rec.hold(900);
    await rec.light(ui.card(ctx, TOP), 1200);

    await rec.caption('2', 'Drag a card by its <b>grip</b>, or press the arrow keys on it');
    const from = await rec.moveToLocator(ui.grip(ctx, ID), null, 600);
    await rec.hold(400);
    await page.mouse.down();
    await rec.hold(120);
    const target = await rec.point(ui.card(ctx, TOP), { dy: 8 });
    await rec.moveTo(from.x - 60, target.y, 800);
    await rec.hold(1000);
    await page.mouse.up();
    await rec.hold(500);
    const [next] = host.load().tasks.filter((t) => t.phase === 'backlog');
    if (next.id !== ID) throw new Error('the drop did not put the card first');
    await rec.caption('3', '<code>TODO.md</code> has the new order. This one is next');
    await rec.light(ui.card(ctx, ID), 2000);

    await rec.caption('4', 'Another column? Phases change with Promote, Approve or Demote');
    await rec.moveToLocator(ui.grip(ctx, ID), null, 400);
    await page.mouse.down();
    await rec.moveToLocator(ui.column(ctx, 'review'), { dy: 220 }, 700);
    await page.mouse.up();
    await rec.hold(2200);
    await rec.hideCaption();
    await rec.moveTo(620, 470, 400);
    await rec.loopBack();
  },
};
