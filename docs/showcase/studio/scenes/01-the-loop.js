'use strict';

const { files } = require('../lib/workspace');
const { Terminals } = require('../lib/terminal');
const ui = require('../lib/ui');

const ID = 't-4f2a';
const O = 'orchestrator';

module.exports = {
  viewport: { width: 1000, height: 740 },
  workspace: () => ({ files: files([ID, 't-9c1d', 't-7b3e'], { overrides: { [ID]: ['phase: new', 'model: opus', 'effort: high'], 't-7b3e': ['phase: backlog', 'model: haiku'] } }) }),
  layout: { sidebar: false, panel: true, panelHeight: 176, feature: '' },
  setup(host) { Object.assign(host.loop(O), { running: true, context: { used: 41000 } }); },
  async run(rec, ctx) {
    const { host } = ctx;
    const term = new Terminals(rec, host);
    term.open(O);
    term.boot(O);
    term.tool(O, 'Read', '.loopboard/TODO.md', 'Read 22 lines');
    term.say(O, 'Next pass in 5m.');
    await term.render(5);
    await rec.placeCursor(560, 420);

    await rec.caption('1', 'Claude planned it. You <b>Promote</b> it');
    await rec.hold(1200);
    await rec.click(ui.promoteCard(ctx, ID));
    await rec.hold(900);

    await rec.caption('2', 'The Orchestrator hands it to a <b>subagent</b>');
    term.busy(O, true);
    term.say(O, 'Claiming <span class="t-blue">t-4f2a</span>: Opus, high effort, as set on the card.');
    host.editIndex(ID, (e) => { e.phase = 'inprogress'; });
    host.editDetail(ID, (d) => { d.started = host.today; d.links = ['task/t-4f2a-rate-limit']; });
    await host.refresh();
    term.tool(O, 'Agent', 'work opus-high-t-4f2a: Add rate limiting', 'subagent started');
    term.status(O, 'Waiting for 1 subagent...');
    await term.render(5);
    await rec.light(ui.card(ctx, ID), 1300);
    term.say(O, 'Delivered: 12 new tests, all green. A <span class="t-bold">review subagent</span> checks it against the goals.');
    await term.render(5);
    await rec.hold(1200);

    host.editDetail(ID, (d) => {
      d.links = ['https://github.com/acme/acme-api/pull/219'];
      d.delivered = 'Token-bucket limiter in `src/middleware/rateLimit.ts`, keyed by API key, backed by Redis. Over-limit requests return **429** with `Retry-After`. 12 new tests, CI green.';
    });
    host.editIndex(ID, (e) => { e.phase = 'review'; });
    await host.refresh();
    term.say(O, 'Moved <span class="t-blue">t-4f2a</span> to Review.');
    term.status(O, null);
    term.busy(O, false);
    await term.render(5);
    await rec.caption('3', 'Tested and delivered. <b>You</b> read and decide');
    await rec.click(ui.openStory(ctx, ID), { ms: 600 });
    await rec.click(ui.deliveredHead(ctx, ID), { ms: 420 });
    await rec.light(ui.delivered(ctx, ID), 2000);

    await rec.caption('4', '<b>Approve</b> archives it. Merging stays with you');
    await rec.click(ui.approve(ctx, ID), { ms: 600 });
    await rec.hold(900);
    await rec.click(ui.close(ctx), { ms: 420 });
    await rec.hold(1300);
    await rec.hideCaption();
    await rec.moveTo(560, 420, 400);
    await rec.loopBack();
  },
};
