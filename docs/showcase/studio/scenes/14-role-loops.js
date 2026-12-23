'use strict';

const { files } = require('../lib/workspace');
const { Terminals } = require('../lib/terminal');
const { LOOP_JSON } = require('../lib/roles');
const ui = require('../lib/ui');

const ID = 't-a13f';
const O = 'orchestrator';
const FINDING = 'security: the Cookie header is still written to the log (lib/log.ts 48). Redact it.';

module.exports = {
  viewport: { width: 1000, height: 800 },
  workspace: () => ({ files: { ...files([ID]), 'LOOP.json': LOOP_JSON } }),
  layout: { sidebar: true, panel: true, panelHeight: 186, feature: '' },
  setup(host) { Object.assign(host.loop(O), { running: true, context: { used: 96000 } }); },
  async run(rec, ctx) {
    const { host } = ctx;
    const term = new Terminals(rec, host);
    term.open(O);
    term.boot(O);
    term.say(O, 'Next pass in 5m.');
    await term.render(5);
    host.on('spawnLoop', async (m) => {
      Object.assign(host.loop(m.loop), { running: true, context: { used: 21000 } });
      term.open(m.loop);
      await term.render(5);
      await host.refresh();
      return true;
    });

    await rec.placeCursor(640, 300);
    await rec.caption('1', 'Your own agents run <b>beside</b> the Orchestrator');
    await rec.light(ui.loops(ctx), 1500);
    await rec.click(ui.loopBtn(ctx, 'News radar', 'Start loop'));
    await rec.hold(500);
    term.boot('news');
    term.tool('news', 'Bash', 'curl -fsSL (3 feeds)', '3 new items');
    term.tool('news', 'Edit', 'news/digest.md', 'Updated with 3 additions');
    term.say('news', 'Next pass in 30m.');
    host.loop('news').context = { used: 41000 };
    await host.refresh();
    await term.render(5);
    await rec.caption('2', 'News radar: every 30 minutes, without being asked');
    await rec.hold(2100);

    await rec.click(ui.loopBtn(ctx, 'Security review', 'Start loop'));
    await rec.hold(400);
    term.boot('security');
    term.tool('security', 'Bash', 'git diff origin/main...origin/task/t-a13f', '14 files');
    term.say('security', '1 finding on <span class="t-blue">t-a13f</span>: Cookie header in the log.');
    host.loop('security').context = { used: 88000 };
    host.editIndex(ID, (e) => { e.feedback = [FINDING]; });
    await host.refresh();
    await term.render(5);
    await rec.caption('3', 'Topic reviewer: its finding lands on the story');
    await rec.click(ui.openStory(ctx, ID), { ms: 500 });
    await rec.scroll(host.frames.board, ui.feedback(ctx, ID), 500, ui.DRAWER, 120);
    await rec.light(ui.feedback(ctx, ID), 1900);

    await rec.caption('4', 'The Orchestrator sends it back to work. <b>You</b> approve');
    host.editIndex(ID, (e) => { e.phase = 'inprogress'; });
    host.loop(O).agents = [host.agent('c4d1', `work opus-medium-${ID}: Structured JSON logging`, 'opus', 3)];
    term.active = O;
    term.say(O, 'Feedback on <span class="t-blue">t-a13f</span>: back to work.');
    term.tool(O, 'Agent', `work opus-medium-${ID}: Structured JSON logging`, 'subagent started');
    await host.refresh();
    await term.render(5);
    await rec.click(ui.close(ctx), { ms: 420 });
    await rec.hold(2300);
    await rec.hideCaption();
    await rec.moveTo(640, 300, 400);
    await rec.loopBack();
  },
};
