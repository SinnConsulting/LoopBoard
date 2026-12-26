'use strict';

const { files } = require('../lib/workspace');
const ui = require('../lib/ui');

const ID = 't-7b3e';
const LEFT = 48;
const TOP = 35;
const WIDTH = 992;
const HEIGHT = 665;
const TAGS = { 't-4f2a': 'api', [ID]: 'ci', 't-2d8c': 'ci', 't-5e61': 'api', 't-a13f': 'observability' };

function workspace() {
  const out = files(['t-4f2a', 't-9c1d', ID, 't-2d8c', 't-5e61', 't-a13f']);
  for (const [id, tags] of Object.entries(TAGS)) {
    const depends = id === ID ? '\n- depends on: t-31b0, t-2d8c' : '';
    out[`tasks/${id}.md`] = out[`tasks/${id}.md`].replace(/^(- added: .*)$/m, `$1\n- tags: ${tags}${depends}`);
  }
  out['tags.md'] = '# Tags\n\n- api: blue\n- ci: orange\n- observability: purple\n';
  return { files: out };
}

async function drag(rec, page, locator, dx, dy) {
  const from = await rec.moveToLocator(locator, null, 500);
  await page.mouse.down();
  await rec.moveTo(from.x + dx, from.y + dy, 900);
  await rec.hold(300);
  await page.mouse.up();
}

module.exports = {
  viewport: { width: LEFT + WIDTH, height: TOP + HEIGHT },
  crop: { x: LEFT, y: TOP, width: WIDTH, height: HEIGHT },
  workspace,
  layout: { panel: false, feature: '', sidebarWidth: 280, band: { left: LEFT, width: WIDTH } },
  setup(host) { Object.assign(host.loop('orchestrator'), { running: true, context: { used: 96000 } }); },
  async run(rec, ctx) {
    const { page, host } = ctx;
    await rec.placeCursor(640, 520);
    await rec.caption('1', 'The sidebar says where it is <b>your turn</b>');
    await rec.light(ui.section(ctx, 'Board'), 1700);
    await rec.click(ui.phaseRow(ctx, 'Feedback'), { ms: 500 });
    await rec.caption('2', 'A click shows <b>one phase</b> alone, its heading leads back');
    await rec.hold(1500);
    await rec.click(ui.columnHead(ctx, 'feedback'), { ms: 600 });
    await rec.hold(700);

    await rec.caption('3', 'A story opens on the right, or at the <b>bottom</b>');
    await rec.click(ui.openStory(ctx, ID), { ms: 600 });
    await rec.hold(1100);
    await rec.click(ui.movePanel(ctx), { ms: 500 });
    await rec.hold(900);
    await rec.caption('4', '<b>Drag its edge</b>: as large as you need it');
    await drag(rec, page, ui.panelEdge(ctx), 0, -170);
    if (!(host.panelSizes.bottom > 450)) throw new Error('the drag did not resize the panel');
    await rec.hold(1500);
    await rec.hideCaption();
    await rec.moveTo(640, 520, 400);
    await rec.loopBack();
  },
};
