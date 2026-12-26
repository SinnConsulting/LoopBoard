'use strict';

const { files } = require('../lib/workspace');
const { closeUp } = require('../lib/frame');
const ui = require('../lib/ui');

const TEXT = 'Customers keep asking for a dark mode on the dashboard.';

module.exports = {
  ...closeUp(640),
  workspace: () => ({ files: files(['t-7b3e']) }),
  setup(host) { Object.assign(host.loop('orchestrator'), { running: true, context: { used: 64000 } }); },
  async run(rec, ctx) {
    const { host } = ctx;
    await rec.placeCursor(400, 470);
    await rec.caption('1', '<b>New Story</b>: say what you want');
    await rec.hold(700);
    await rec.click(ui.newStory(ctx));
    await rec.hold(300);
    await rec.type(TEXT, { per: 42, chunk: 2 });
    await rec.hold(500);
    await rec.click(ui.saveDraft(ctx), { ms: 420 });
    const id = host.webBoard().phases.new.find((t) => t.isDraft).id;
    await rec.hold(1000);

    await rec.caption('2', 'Claude plans it: problem, description, goals');
    host.editIndex(id, (e) => {
      e.title = 'Dark mode for the dashboard';
      e.isDraft = false;
      e.phase = 'new';
      e.questions = [{ text: 'Should charts switch to a dark palette too?', answer: '',
        suggestions: ['Dark palette for charts too', 'Keep charts light for now'] }];
    });
    host.editDetail(id, (d) => {
      d.problem = 'The dashboard is light-only. It is the most-upvoted request on the feedback board.';
      d.description = 'Add a dark theme. It follows the system setting; a toggle in the user menu overrides it.';
      d.goals = '- The dashboard follows the system setting on first load.\n- A manual choice survives reloads and new devices.\n- Every page passes WCAG AA contrast in both themes.';
    });
    await host.refresh();
    await rec.hold(900);
    await rec.click(ui.openStory(ctx, id), { ms: 500 });
    await rec.caption('3', 'It <b>asks</b> what it cannot decide');
    await rec.click(ui.questionsHead(ctx, id), { ms: 400 });
    await rec.light(ui.questions(ctx, id), 1900);
    await rec.click(ui.suggestion(ctx, id), { ms: 600 });
    await rec.caption('4', 'One click answers it');
    await rec.hold(2200);
    await rec.hideCaption();
    await rec.moveTo(400, 470, 400);
    await rec.loopBack();
  },
};
