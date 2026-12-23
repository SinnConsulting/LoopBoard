'use strict';

const { files } = require('../lib/workspace');
const { LOOP_JSON } = require('../lib/roles');
const ui = require('../lib/ui');

const TABS = [{ label: 'LoopBoard', icon: 'loopboard' }, { label: 'LoopBoard Settings', icon: 'settings', active: true }];

module.exports = {
  viewport: { width: 1000, height: 700 },
  workspace: () => ({ files: { ...files(['t-4f2a', 't-7b3e']), 'LOOP.json': LOOP_JSON } }),
  layout: { panel: false, feature: 'Settings' },
  setup(host) { Object.assign(host.loop('orchestrator'), { running: true, context: { used: 96000 } }); },
  async run(rec, ctx) {
    const { host, settings } = ctx;
    host.on('openSettings', async () => {
      await rec.stage((t) => window.stage.layout({ panel: false, sidebar: true, view: 'settings', tabs: t }), TABS);
      await host.postSettings();
      return true;
    });

    await rec.placeCursor(640, 380);
    await rec.caption('1', 'Open <b>Settings</b> from the sidebar');
    await rec.hold(800);
    await rec.click(ui.settingsLink(ctx));
    await rec.hold(700);
    await rec.stage(() => window.stage.sidebar(false));
    await rec.caption('2', 'One Orchestrator, and a default model and effort for each role');
    await rec.light(settings.locator('table').first(), 1700);
    await rec.click(settings.locator('select[aria-label="Worker effort"]'), { select: 'high', ms: 450 });
    await rec.hold(900);

    await rec.caption('3', 'Your own <b>role loops</b>: one row each, kept in <code>LOOP.json</code>');
    const roles = settings.locator('#section-role-loops');
    await rec.scroll(host.frames.settings, roles, 700, 'html', 16);
    await rec.hold(2600);
    await rec.hideCaption();
    await rec.moveTo(640, 380, 400);
    await rec.loopBack();
  },
};
