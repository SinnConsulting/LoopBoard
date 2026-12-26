'use strict';

const { files } = require('../lib/workspace');
const { Terminals } = require('../lib/terminal');
const ui = require('../lib/ui');

const ID = 't-5e61';
const O = 'orchestrator';
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

module.exports = {
  viewport: { width: 1000, height: 780 },
  workspace: () => ({ files: files([ID, 't-7b3e']) }),
  layout: { sidebar: false, panel: true, panelHeight: 176, feature: 'Answer questions' },
  setup(host) { Object.assign(host.loop(O), { running: true, context: { used: 212000 } }); },
  async run(rec, ctx) {
    const { host } = ctx;
    const term = new Terminals(rec, host);
    term.open(O);
    term.boot(O);
    term.tool(O, 'Read', '.loopboard/tasks/t-5e61.md', 'Read 27 lines');
    term.say(O, 'Two decisions are not mine to make. Parked <span class="t-blue">t-5e61</span> in Feedback.');
    await term.render(5);

    await rec.placeCursor(480, 400);
    await rec.caption('1', 'Blocked? It parks the task in <b>Feedback</b> and never guesses');
    await rec.light(ui.card(ctx, ID), 1300);
    await rec.click(ui.openStory(ctx, ID));
    await rec.hold(600);

    await rec.caption('2', 'Answer it, or take a suggestion with one click');
    await rec.hold(800);
    await rec.click(ui.questionsHead(ctx, ID), { ms: 400 });
    await rec.click(ui.suggestion(ctx, ID), { ms: 600 });
    await rec.hold(1300);

    await rec.caption('3', 'All answered: they are folded in, the task returns to Backlog');
    term.raw(O, `<span class="t-dim">&gt;</span> ${esc(host.nudge)}`);
    term.busy(O, true);
    term.status(O, 'Folding t-5e61... (3s)');
    await term.render(5);
    await rec.hold(700);
    host.editIndex(ID, (e) => { e.phase = 'backlog'; e.questions = []; });
    host.editDetail(ID, (d) => {
      d.description += '\n\nExponential backoff with jitter, capped at 5 attempts. A delivery that still fails is kept in a `webhook_failures` table.';
      d.worklog.push('2026-09-25 (opus): folded, questions answered');
    });
    await host.refresh();
    term.say(O, 'Folded <span class="t-blue">t-5e61</span>: the answers are in the description, back to Backlog.');
    term.status(O, null);
    term.busy(O, false);
    await term.render(5);
    await rec.hold(1300);
    await rec.click(ui.close(ctx), { ms: 420 });
    await rec.light(ui.card(ctx, ID), 1500);
    await rec.hideCaption();
    await rec.moveTo(480, 400, 400);
    await rec.loopBack();
  },
};
