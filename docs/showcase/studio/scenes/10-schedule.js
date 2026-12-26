'use strict';

const { files } = require('../lib/workspace');
const ui = require('../lib/ui');

const ID = 't-7b3e';
const O = 'orchestrator';
const NAME = 'Orchestrator';
const WIDTH = 420;

module.exports = {
  viewport: { width: 1000, height: 720 },
  crop: { x: 48, y: 35, width: WIDTH, height: 685 },
  workspace: () => ({ files: files([ID], { overrides: { [ID]: ['phase: inprogress', 'model: opus', 'effort: high'] } }) }),
  layout: { panel: false, feature: '', sidebarWidth: WIDTH, band: { left: 48, width: WIDTH, bare: true } },
  setup(host) {
    Object.assign(host.loop(O), { running: true, context: { used: 212000 }, agents: [host.agent('a3c1', `work opus-high-${ID}: Migrate integration tests`, 'opus', 134)] });
  },
  async run(rec, ctx) {
    const { host, sidebar } = ctx;
    const loop = host.loop(O);
    const schedule = ui.schedule(ctx, NAME);

    await rec.placeCursor(300, 470);
    await rec.caption('1', '<b>Right-click</b> to schedule it');
    await rec.hold(800);
    await rec.rightClick(ui.loopBtn(ctx, NAME, 'Restart'), { dx: -110 });
    await rec.light(sidebar.locator('.restart-pop'), 900);
    await rec.click(sidebar.locator('.restart-preset:text-is("60m")'), { ms: 380 });
    await rec.click(sidebar.locator('.restart-check:has-text("Repeat") input'), { ms: 380 });
    await rec.click(sidebar.locator('.restart-actions .btn-sm.primary'), { ms: 420 });
    await rec.light(schedule, 1200);

    await rec.caption('2', 'Busy? It <b>waits</b> for the task');
    const p = await rec.point(schedule);
    for (let i = 1; i <= 4; i++) {
      host.clock = host.now() + 15 * 60000;
      await host.refresh();
      await rec.stage(([x, y, m]) => window.stage.keycap('+' + m + ' min', x, y, 1), [p.box.x + 150, p.box.y + 24, i * 15]);
      await rec.hold(300);
    }
    await rec.stage(() => window.stage.keycap('', 0, 0, 0));
    loop.restart = { ...loop.restart, pending: true };
    await host.refresh();
    await rec.light(schedule, 1500);

    await rec.caption('3', 'Then: a <b>fresh</b> context');
    host.editIndex(ID, (e) => { e.phase = 'review'; });
    Object.assign(loop, { context: { used: 18000 }, agents: [], restart: { ...loop.restart, pending: false, nextFireAt: host.now() + 60 * 60000 } });
    await host.refresh();
    await rec.light(ui.loopRow(ctx, NAME), 2200);
    await rec.hideCaption();
    await rec.moveTo(300, 470, 400);
    await rec.loopBack();
  },
};
