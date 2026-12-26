'use strict';

const path = require('node:path');
const { files } = require('../lib/workspace');
const { closeUp } = require('../lib/frame');
const { ROOT } = require('../server');
const ui = require('../lib/ui');
const gates = require(path.join(ROOT, 'out-test', 'gates.js'));
const { AUTO_PROMOTE_SETTLE_MS } = require(path.join(ROOT, 'out-test', 'autopromote.js'));

const ID = 't-9c1d';
const TITLE = 'Export invoices as CSV from the billing page';

module.exports = {
  ...closeUp(620),
  workspace: () => ({ files: files([ID, 't-7b3e']) }),
  webviewState: { board: { openId: ID } },
  async run(rec, ctx) {
    const { host } = ctx;
    const promote = ui.promote(ctx, ID);

    await rec.placeCursor(400, 560);
    await rec.caption('1', '<b>Right-click</b> Promote: it promotes itself later');
    await rec.hold(1100);
    await rec.rightClick(promote, { dx: -110 });
    await rec.light(promote, 1200);

    await rec.caption('2', 'It waits while a question is <b>still open</b>');
    await rec.hold(700);
    await rec.click(ui.questionsHead(ctx, ID), { ms: 400 });
    await rec.click(ui.suggestion(ctx, ID), { ms: 600 });
    await rec.hold(1100);

    await rec.caption('3', 'Claude folds the answer in. <b>Nothing left open</b>');
    host.editIndex(ID, (e) => { e.questions = []; });
    host.editDetail(ID, (d) => {
      d.description += ' One row per invoice: number, customer, issue date, due date, total and status.';
      d.worklog.push('2026-09-25 (opus): re-groomed, answer folded in');
    });
    await host.refresh();
    await rec.hold(1200);
    const p = await rec.point(promote);
    const seconds = AUTO_PROMOTE_SETTLE_MS / 1000;
    for (let i = 1; i <= 4; i++) {
      await rec.stage(([x, y, s]) => window.stage.keycap('+' + s + ' s', x, y, 1), [p.x - 60, p.y + 26, Math.round((seconds * i) / 4)]);
      await rec.hold(260);
    }
    await rec.stage(() => window.stage.keycap('', 0, 0, 0));

    host.editIndex(ID, (e) => { if (gates.promoteIndexIfReady(e) !== 'applied') throw new Error('not ready to auto-promote'); });
    host.editDetail(ID, (d) => gates.promoteDetail(d, host.today));
    host.autoPromote.delete(ID);
    await host.toast('success', `Auto-promoted "${TITLE}" to Backlog`, 'check');
    await host.refresh();
    await rec.caption('4', 'Then it moves to the Backlog <b>by itself</b>');
    await rec.hold(2300);
    await rec.hideCaption();
    await rec.moveTo(400, 560, 400);
    await rec.loopBack();
  },
};
