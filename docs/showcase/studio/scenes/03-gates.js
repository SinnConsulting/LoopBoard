'use strict';

const { files } = require('../lib/workspace');
const ui = require('../lib/ui');

const ID = 't-4f2a';

module.exports = {
  viewport: { width: 1000, height: 640 },
  workspace: () => ({ files: files([ID, 't-9c1d', 't-7b3e', 't-2d8c', 't-a13f']) }),
  layout: { sidebar: false, panel: false, feature: 'Promote and demote' },
  async run(rec, ctx) {
    await rec.placeCursor(560, 430);
    await rec.caption('1', 'Ready? <b>Promote</b> moves it from New to Backlog');
    await rec.hold(1100);
    await rec.click(ui.promoteCard(ctx, ID));
    await rec.hold(700);
    await rec.caption('2', 'Loops only ever claim from the <b>Backlog</b>');
    await rec.light(ui.column(ctx, 'backlog'), 1500);

    await rec.caption('3', 'Changed your mind? <b>Demote</b> sends it back, nothing is lost');
    await rec.click(ui.openStory(ctx, ID));
    await rec.hold(700);
    await rec.click(ui.demote(ctx, ID));
    await rec.hold(1200);
    await rec.click(ui.close(ctx), { ms: 420 });
    await rec.caption('4', 'Only <b>you</b> pass these gates, a loop never does');
    await rec.hold(1900);
    await rec.hideCaption();
    await rec.moveTo(560, 430, 400);
    await rec.loopBack();
  },
};
