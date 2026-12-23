'use strict';

const { files } = require('../lib/workspace');
const { Terminals } = require('../lib/terminal');
const ui = require('../lib/ui');

const ID = 't-7b3e';
const O = 'orchestrator';

module.exports = {
  viewport: { width: 1000, height: 780 },
  workspace: () => ({ files: files([ID, 't-4f2a'], { overrides: { [ID]: ['phase: backlog', 'model: opus', 'effort: high'], 't-4f2a': ['phase: new', 'groomer: haiku', 'question: Per key or per plan?', '  - answer: Per key'] } }) }),
  layout: { panel: false, panelHeight: 200, feature: 'One Orchestrator' },
  async run(rec, ctx) {
    const { host } = ctx;
    const term = new Terminals(rec, host);
    const loop = host.loop(O);
    host.on('spawnLoop', async () => {
      Object.assign(loop, { running: true, context: { used: 18000 } });
      term.open(O);
      await rec.stage((o) => window.stage.layout(o), { panel: true, panelHeight: 200, feature: 'One Orchestrator' });
      await term.render(6);
      await host.refresh();
      return true;
    });

    await rec.placeCursor(640, 420);
    await rec.caption('1', '<b>▶</b> starts one loop: the Orchestrator');
    await rec.hold(900);
    await rec.click(ui.loopBtn(ctx, 'Orchestrator', 'Start loop'));
    await rec.hold(500);
    term.boot(O);
    await term.render(6);
    await rec.hold(900);

    await rec.caption('2', 'It plans and builds with <b>subagents</b>, on the model each task names');
    host.editIndex(ID, (e) => { e.phase = 'inprogress'; });
    host.editDetail(ID, (d) => { d.started = host.today; });
    term.tool(O, 'Agent', `work opus-high-${ID}: Migrate integration tests`, 'subagent started');
    term.tool(O, 'Agent', 'groom haiku-medium-t-4f2a: Add rate limiting', 'subagent started');
    term.status(O, 'Waiting for 2 subagents...');
    term.busy(O, true);
    loop.agents = [host.agent('a3c1', `work opus-high-${ID}: Migrate integration tests`, 'opus', 4), host.agent('b7e2', 'groom haiku-medium-t-4f2a: Add rate limiting', 'haiku', 2)];
    loop.context = { used: 38000 };
    await host.refresh();
    await term.render(6);
    await rec.light(ui.section(ctx, 'Agents'), 2200);

    await rec.caption('3', 'Its row shows how full the context is, and where it restarts');
    for (const used of [96000, 162000, 211000]) {
      loop.context = { used };
      await host.refresh();
      await rec.hold(360);
    }
    await rec.light(ui.loopRow(ctx, 'Orchestrator'), 1800);
    await rec.hideCaption();
    await rec.moveTo(640, 420, 400);
    await rec.loopBack();
  },
};
