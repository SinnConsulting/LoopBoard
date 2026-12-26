'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { ROOT } = require('../server');
const ui = require('../lib/ui');

const template = (f) => fs.readFileSync(path.join(ROOT, 'media', f), 'utf8');

module.exports = {
  viewport: { width: 1000, height: 700 },
  workspace: () => ({ files: {} }),
  layout: { sidebar: false, panel: false, feature: 'Getting started' },
  async run(rec, ctx) {
    const { host } = ctx;
    host.on('createFiles', async () => {
      host.write('TODO.md', template('template-todo.md'));
      host.write('LOOP.md', template('template-loop.md'));
      await host.refresh();
      return true;
    });

    await rec.placeCursor(560, 430);
    await rec.caption('1', 'Open any repo: LoopBoard offers to set it up');
    await rec.hold(1400);
    await rec.caption('2', '<b>Initialize</b> scaffolds <b>.loopboard/</b>: TODO.md, LOOP.md, tasks/');
    await rec.click(ui.initialize(ctx));
    for (let i = 1; i <= 5; i++) {
      await rec.stage((a) => window.stage.notify('LoopBoard: initialized .loopboard/ (TODO.md, LOOP.md, tasks/).', a), i / 5);
      await rec.snap(40);
    }
    await rec.hold(1600);

    await rec.caption('3', 'The board shows the <b>five steps</b>. Write your first story');
    await rec.click(ui.newStory(ctx), { ms: 600 });
    for (let i = 4; i >= 0; i--) {
      await rec.stage((a) => window.stage.notify('LoopBoard: initialized .loopboard/ (TODO.md, LOOP.md, tasks/).', a), i / 5);
      await rec.snap(40);
    }
    await rec.type('Add a /health endpoint that checks the database and Redis connections.', { per: 40, chunk: 2 });
    await rec.hold(1800);
    await rec.hideCaption();
    await rec.moveTo(560, 430, 400);
    await rec.loopBack();
  },
};
