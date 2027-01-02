(function () {
  'use strict';
  const vscode = acquireVsCodeApi();

  const { mdToHtml, renderInline } = window.LoopBoardMarkdown;

  function h(tag, props) {
    const e = document.createElement(tag);
    props = props || {};
    for (const k in props) {
      const v = props[k];
      if (v == null || v === false) continue;
      if (k === 'class') e.className = v;
      else if (k === 'html') e.innerHTML = v;
      else if (k === 'style') Object.assign(e.style, v);
      else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2).toLowerCase(), v);
      else e.setAttribute(k, v === true ? '' : v);
    }
    for (let i = 2; i < arguments.length; i++) {
      const kids = Array.isArray(arguments[i]) ? arguments[i] : [arguments[i]];
      for (const kid of kids) {
        if (kid == null || kid === false) continue;
        e.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
      }
    }
    return e;
  }
  function icon(svg, cls) {
    return h('span', { class: cls || '', html: svg, style: { display: 'inline-flex' } });
  }
  function makeGateButton(props, commit) {
    let firedByPointer = false;
    const children = Array.prototype.slice.call(arguments, 2);
    return h.apply(null, ['button', Object.assign({}, props, {
      onpointerdown: (e) => { if (e.button !== 0) return; e.preventDefault(); firedByPointer = true; commit(); },
      onclick: () => { if (firedByPointer) { firedByPointer = false; return; } commit(); },
    })].concat(children));
  }
  const REORDER_TYPE = 'application/x-loopboard-task';
  function isReorderDrag(dt) {
    return !!dt && Array.from(dt.types || []).indexOf(REORDER_TYPE) >= 0;
  }
  function reorderAnchor(ids, mids, draggedId, y) {
    let slot = 0;
    while (slot < mids.length && y > mids[slot]) slot++;
    const own = ids.indexOf(draggedId);
    if (own < 0 || slot === own || slot === own + 1) return undefined;
    return slot < ids.length ? ids[slot] : null;
  }
  const SVG = {
    check: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M3 8.5l3.2 3.2L13 4.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    robot: '<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3" y="5" width="10" height="8" rx="1.5"/><path d="M8 5V3" stroke-linecap="round"/><line x1="6" y1="8.5" x2="6" y2="9.5" stroke-linecap="round"/><line x1="10" y1="8.5" x2="10" y2="9.5" stroke-linecap="round"/></svg>',
    x: '<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M4 4l8 8M12 4l-8 8" stroke-linecap="round"/></svg>',
    chevron: '<svg width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M4 6l4 4 4-4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    undo: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M4 4v4h4M4 8a5 5 0 1 1 1.5 3.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    checkGreen: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="var(--vscode-testing-iconPassed, #73c991)" stroke-width="1.5"><path d="M3 8.5l3.2 3.2L13 4.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    spinner: '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M8 2.5a5.5 5.5 0 1 1-5.5 5.5" stroke-linecap="round"/></svg>',
  };

  function promoteButton(t, commitPromote) {
    const armed = !!t.autoPromote;
    const draft = !commitPromote;
    const title = armed
      ? (draft
        ? 'Promotes automatically once groomed and every question is answered and folded in — right-click to cancel'
        : 'Promotes automatically once every question is answered and folded in — click to promote now, right-click to cancel')
      : (draft
        ? 'Right-click to promote automatically once this draft is groomed and nothing is left open'
        : 'Promote to backlog — right-click to promote automatically once every question is answered and folded in');
    const props = {
      class: 'btn-sm primary approve-btn' + (draft ? ' off' : ''), type: 'button',
      'aria-label': armed ? 'Automatic promote armed' : 'Promote to backlog', 'aria-disabled': draft ? 'true' : null, title,
      oncontextmenu: (e) => { e.preventDefault(); post({ type: armed ? 'disarmPromote' : 'armPromote', taskId: t.id }); },
    };
    const glyph = armed ? icon(SVG.spinner, 'spin') : icon(SVG.check);
    return draft ? h('button', props, glyph, 'Promote') : makeGateButton(props, commitPromote, glyph, 'Promote');
  }

  const PHASE_META = [
    { key: 'new', label: 'New', explainer: 'Proposed tasks — approve to move into the Backlog' },
    { key: 'backlog', label: 'Backlog', explainer: 'Approved and waiting for a worker' },
    { key: 'inprogress', label: 'In Progress', explainer: 'Being worked right now' },
    { key: 'feedback', label: 'Feedback', explainer: 'The worker is blocked on your answers' },
    { key: 'review', label: 'Review', explainer: 'Finished work — tick to accept' },
    { key: 'done', label: 'Done', explainer: 'Accepted work, read-only archive' },
  ];

  const saved = vscode.getState() || {};
  let board = null;
  let openId = typeof saved.openId === 'string' ? saved.openId : null;
  let folds = saved.folds && typeof saved.folds === 'object' ? saved.folds : {};
  let onlyPhase = PHASE_META.some((p) => p.key === saved.onlyPhase) ? saved.onlyPhase : null;
  let waitingOnly = saved.waitingOnly === true;
  let overviewTag = typeof saved.overviewTag === 'string' && saved.overviewSelected !== false ? saved.overviewTag : null;
  let lastTag = typeof saved.lastTag === 'string' ? saved.lastTag : '';
  let tagGroups = saved.tagGroups && typeof saved.tagGroups === 'object' ? saved.tagGroups : {};
  let composerOpen = !!saved.composerOpen;
  let composerTitle = saved.composerTitle || '';
  let composerText = saved.composerText || '';
  let composerGroomer = saved.composerGroomer || '';
  let composerModel = saved.composerModel || '';
  let composerGroomerEffort = saved.composerGroomerEffort || '';
  let composerEffort = saved.composerEffort || '';
  let composerReviewer = saved.composerReviewer || '';
  let composerReviewerEffort = saved.composerReviewerEffort || '';
  let composerModelsOpen = false;
  let composerNeedsFocus = false;
  let composerCaret = null;
  let composerAttachments = [];
  let composerSaving = false;
  const ui = {};
  let heldAnswers = saved.heldAnswers && typeof saved.heldAnswers === 'object' ? saved.heldAnswers : {};
  let rescuedAnswers = saved.rescuedAnswers && typeof saved.rescuedAnswers === 'object' ? saved.rescuedAnswers : {};
  let rescuedFeedback = saved.rescuedFeedback && typeof saved.rescuedFeedback === 'object' ? saved.rescuedFeedback : {};
  let sections = readSections(saved.sections);
  function readSections(stored) {
    const out = {};
    if (!stored || typeof stored !== 'object') return out;
    for (const id of Object.keys(stored)) {
      const names = stored[id];
      if (names && typeof names === 'object' && Object.values(names).every((v) => typeof v === 'boolean')) out[id] = names;
    }
    return out;
  }
  let toasts = [];
  let toastSeq = 1;
  let flashSet = new Set();
  let pendingBoard = null;
  let forceNextBoard = false;
  const patchTag = Math.random().toString(36).slice(2, 8);
  let patchSeq = 1;
  const pendingPatches = {};
  let refusedPatches = [];
  let pendingRender = false;
  let gateInFlight = false;
  const DOUBLE_PRESS_MS = 600;
  let lastGatePress = -DOUBLE_PRESS_MS;
  let reorderDrag = null;
  let panelDrag = null;
  let pressTimer = null;
  const PRESS_HOLD_MAX_MS = 5000;
  const draggedSizes = {};
  let userQuery = typeof saved.userQuery === 'string' ? saved.userQuery : '';
  let focusNext = null;
  let searchRepaintTimer = null;
  const SEARCH_REPAINT_DELAY_MS = 120;
  function cancelSearchRepaint() {
    if (searchRepaintTimer === null) return;
    clearTimeout(searchRepaintTimer);
    searchRepaintTimer = null;
  }

  function getUi(id) {
    if (!ui[id]) ui[id] = { taskId: id };
    return ui[id];
  }
  function saveState() {
    vscode.setState({ openId, folds, onlyPhase, waitingOnly, overviewTag, lastTag, tagGroups, sections, composerOpen, composerTitle, composerText, composerGroomer, composerModel, composerGroomerEffort, composerEffort, composerReviewer, composerReviewerEffort, userQuery, heldAnswers, rescuedAnswers, rescuedFeedback });
  }

  function canonAnswer(v) {
    return String(v).replace(/\s*[\r\n]+\s*/g, ' ').trim();
  }
  const SINGLE_LINE_HINT = 'Enter saves · line breaks become spaces';

  function heldFor(taskId) { return heldAnswers[taskId] || null; }
  function heldAnswer(taskId, i) {
    const held = heldAnswers[taskId];
    return held && held[i] ? held[i].text : null;
  }
  function holdAnswer(taskId, i, questionText, value) {
    if (!heldAnswers[taskId]) heldAnswers[taskId] = {};
    heldAnswers[taskId][i] = { text: value, q: questionText };
    saveState();
  }
  function dropHeld(taskId, i) {
    const held = heldAnswers[taskId];
    if (!held || !held[i]) return;
    delete held[i];
    if (Object.keys(held).length === 0) delete heldAnswers[taskId];
    saveState();
  }
  function clearHeldFor(taskId) {
    if (!heldAnswers[taskId]) return;
    delete heldAnswers[taskId];
    saveState();
  }
  function splitHeldAnswers(held, questions) {
    const out = { keep: [], landed: [], rescued: [] };
    for (const i of Object.keys(held)) {
      const q = questions[i];
      if (!q || q.text !== held[i].q) out.rescued.push(i);
      else if (q.answer === canonAnswer(held[i].text)) out.landed.push(i);
      else out.keep.push(i);
    }
    return out;
  }
  function openQuestionTask(incoming, taskId) {
    return ['new', 'feedback'].reduce((found, key) =>
      found || (incoming.phases[key] || []).find((x) => x.id === taskId), null);
  }
  function pruneHeldAnswers(incoming) {
    const moved = [];
    for (const taskId of Object.keys(heldAnswers)) {
      const t = openQuestionTask(incoming, taskId);
      const held = heldAnswers[taskId];
      if (!t) { delete heldAnswers[taskId]; continue; }
      const split = splitHeldAnswers(held, t.questions);
      for (const i of split.rescued) {
        if (String(held[i].text || '').trim()) {
          if (!rescuedAnswers[taskId]) rescuedAnswers[taskId] = [];
          rescuedAnswers[taskId].push({ q: held[i].q, text: held[i].text });
          moved.push(t.title);
        }
        delete held[i];
      }
      for (const i of split.landed) delete held[i];
      if (Object.keys(held).length === 0) delete heldAnswers[taskId];
    }
    for (const taskId of Object.keys(rescuedAnswers)) {
      if (!openQuestionTask(incoming, taskId) || !rescuedAnswers[taskId].length) delete rescuedAnswers[taskId];
    }
    saveState();
    for (const title of [...new Set(moved)]) {
      pushToast('info', 'Held answers for “' + title + '” were kept on the card — its questions changed.');
    }
  }
  function dropRescuedAnswer(taskId, k) {
    const list = rescuedAnswers[taskId];
    if (!list) return;
    list.splice(k, 1);
    if (!list.length) delete rescuedAnswers[taskId];
    saveState();
  }

  function rescueTarget(patch, items) {
    const value = String(patch.value || '');
    if (patch.field === 'feedbackAdd' || patch.field === 'feedbackItem') {
      if (!value.trim()) return null;
      if (patch.field === 'feedbackItem') {
        const list = items || [];
        const at = list[patch.itemIndex] === patch.base ? patch.itemIndex : list.indexOf(patch.base);
        if (at >= 0) return { kind: 'feedback', edit: at, base: patch.base, text: value };
      }
      return { kind: 'feedback', edit: -1, base: '', text: value };
    }
    if (patch.field === 'answer' && typeof patch.questionIndex === 'number') {
      return { kind: 'answer', index: patch.questionIndex, text: value };
    }
    return null;
  }
  function dropRescuedFeedback(taskId) {
    if (!rescuedFeedback[taskId]) return;
    delete rescuedFeedback[taskId];
    saveState();
  }
  function keepRescuedFeedback(taskId, value) {
    if (!rescuedFeedback[taskId]) return;
    rescuedFeedback[taskId].value = value;
    saveState();
  }
  function reopenTitle(t, value) {
    const u = getUi(t.id);
    if (t.isDraft) { u.editingDraft = true; u.draftText = value; }
    else { u.editingTitle = true; u.titleDraft = value; }
  }
  function applyRescues(incoming) {
    const queue = refusedPatches;
    refusedPatches = [];
    for (const patch of queue) {
      let t = null;
      for (const key in incoming.phases) t = t || (incoming.phases[key] || []).find((x) => x.id === patch.taskId) || null;
      if (!t) continue;
      if (patch.field === 'title') { reopenTitle(t, patch.value); continue; }
      const target = rescueTarget(patch, t.feedback);
      if (!target) continue;
      if (target.kind === 'feedback') {
        rescuedFeedback[t.id] = { field: patch.field, value: patch.value, base: patch.base, itemIndex: patch.itemIndex };
        unfoldSection(t.id, 'feedback');
      } else {
        const u = getUi(t.id);
        if (!u.answerDrafts) u.answerDrafts = {};
        if (!u.qaEditOpen) u.qaEditOpen = {};
        u.answerDrafts[target.index] = target.text;
        u.qaEditOpen[target.index] = true;
        unfoldSection(t.id, 'questions');
      }
    }
    for (const taskId of Object.keys(rescuedFeedback)) {
      let live = false;
      for (const key in incoming.phases) if (key !== 'done' && (incoming.phases[key] || []).some((x) => x.id === taskId)) live = true;
      if (!live) delete rescuedFeedback[taskId];
    }
    saveState();
  }

  function shownPhases() { return onlyPhase === null ? PHASE_META : PHASE_META.filter((p) => p.key === onlyPhase); }
  function isFolded(key) {
    if (onlyPhase !== null) return key !== onlyPhase;
    return Object.prototype.hasOwnProperty.call(folds, key) ? !!folds[key] : key === 'done';
  }
  function toggleFold(key) {
    folds[key] = !isFolded(key);
    saveState();
    render();
  }
  const NEW_GROUPS = [
    { key: 'ready', label: 'Ready to promote' },
    { key: 'ask', label: 'Needs answers' },
    { key: 'plan', label: 'Being planned' },
    { key: 'hold', label: 'On hold' },
  ];
  function groupOf(t) {
    if (t.phase !== 'new') return null;
    if (t.waitsFor === 'promote') return 'ready';
    if (t.waitsFor === 'questions') return 'ask';
    return isHeld(t) ? 'hold' : 'plan';
  }
  function isGroupFolded(group) {
    if (isFiltered()) return false;
    const key = 'new:' + group;
    return Object.prototype.hasOwnProperty.call(folds, key) ? !!folds[key] : group === 'hold';
  }
  function toggleGroup(group) {
    folds['new:' + group] = !isGroupFolded(group);
    saveState();
    render();
  }
  function shownOrder(key) {
    const list = phaseList(key);
    return key === 'new' ? NEW_GROUPS.flatMap((g) => list.filter((t) => groupOf(t) === g.key)) : list;
  }
  function peersOf(t) { return phaseList(t.phase).filter((x) => groupOf(x) === groupOf(t)); }
  function isSectionCollapsed(id, name) {
    const over = sections[id];
    if (over && Object.prototype.hasOwnProperty.call(over, name)) return !!over[name];
    return true;
  }
  function toggleSection(id, name) {
    if (!sections[id]) sections[id] = {};
    sections[id][name] = !isSectionCollapsed(id, name);
    saveState();
    render();
  }
  function unfoldSection(id, name) {
    if (isSectionCollapsed(id, name)) sections[id] = { ...sections[id], [name]: false };
  }
  function post(msg) {
    vscode.postMessage(msg);
  }
  const TOAST_HOLD_RECHECK_MS = 500;
  function toastHeld(id) {
    const el = document.querySelector('.toast[data-id="' + id + '"]');
    if (!el) return false;
    return el.matches(':hover') || (document.hasFocus() && el.contains(document.activeElement));
  }
  function pushToast(level, text, action, iconName) {
    const id = toastSeq++;
    toasts.push({ id, level, text, action, icon: iconName });
    scheduleRender();
    const expire = () => {
      if (toastHeld(id)) { setTimeout(expire, TOAST_HOLD_RECHECK_MS); return; }
      dismissToast(id);
    };
    setTimeout(expire, level === 'warning' ? 8000 : 4000);
  }
  function dismissToast(id) {
    toasts = toasts.filter((t) => t.id !== id);
    scheduleRender();
    if (pendingRender && document.querySelector('.toasts')) repaintToasts();
  }

  function isEditing() {
    const el = document.activeElement;
    return el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') && el.closest('#root');
  }
  function hasBoardSelection() {
    const sel = document.getSelection();
    const root = document.getElementById('root');
    return !!sel && !sel.isCollapsed && !!root && root.contains(sel.anchorNode);
  }
  function holdsRefresh() { return isEditing() || hasBoardSelection() || panelDrag !== null || pressTimer !== null; }

  function scheduleRender() {
    if (holdsRefresh()) { pendingRender = true; return; }
    render();
  }

  function taskMatches(t, query) {
    const raw = String(query).trim().toLowerCase();
    if (!raw) return true;
    const tokens = raw.split(/\s+/);
    const unanswered = tokens.includes('is:unanswered');
    const draft = tokens.includes('is:draft');
    const proposal = tokens.includes('is:proposal');
    const taskToken = tokens.find((tok) => tok.startsWith('task:'));
    const tagToken = tokens.find((tok) => tok.startsWith('tag:'));
    const q = tokens.filter((tok) => tok !== 'is:unanswered' && tok !== 'is:draft' && tok !== 'is:proposal' && tok !== taskToken && tok !== tagToken).join(' ');
    if (unanswered && !(t.questions || []).some((qq) => !qq.answered)) return false;
    if (draft && !t.isDraft) return false;
    if (proposal && t.isDraft) return false;
    if (taskToken && (t.id || '').toLowerCase() !== taskToken.slice('task:'.length)) return false;
    if (tagToken && !(t.tags || []).some((g) => g.toLowerCase() === tagToken.slice('tag:'.length))) return false;
    if (!q) return true;
    return (t.id || '').toLowerCase().includes(q)
      || (t.title || '').toLowerCase().includes(q)
      || (t.problem || '').toLowerCase().includes(q)
      || (t.description || '').toLowerCase().includes(q)
      || (t.goals || '').toLowerCase().includes(q)
      || (t.approach || '').toLowerCase().includes(q);
  }
  function matchesQuery(t) { return taskMatches(t, userQuery); }
  function isSearching() { return !!userQuery.trim(); }
  function isFiltered() { return isSearching() || waitingOnly; }
  function filterList(list) {
    return isFiltered() ? list.filter((t) => matchesQuery(t) && (!waitingOnly || t.waitsFor)) : list;
  }
  function phaseList(key) { return (board && board.phases[key]) || []; }
  function openSearch() {
    if (!board || board.todoMissing) return;
    const input = document.getElementById('search-input');
    if (!input) return;
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  }
  function resetSearch() { userQuery = ''; }

  function defaultOpt(model) { return 'default (' + (model || 'opus') + ')'; }
  function workerDefaultOpt() { return defaultOpt(board && board.defaultWorkerModel); }
  function groomerDefaultOpt() { return defaultOpt(board && board.defaultGroomerModel); }
  function withCurrent(opts, current) { return current && opts.indexOf(current) === -1 ? opts.concat([current]) : opts; }
  function modelOptions(leadOpt, current) { return withCurrent([leadOpt].concat((board && board.models) || []), current); }
  function normModelValue(v, leadOpt) { return v === leadOpt ? '' : v; }

  const EFFORT_VALUES = ['low', 'medium', 'high', 'xhigh'];
  function effortDefaultOpt(effort) { return 'default (' + (effort || 'medium') + ')'; }
  const NO_REVIEW = 'none';
  function reviewerDefaultOpt() { return 'default (' + ((board && board.defaultReviewerModel) || NO_REVIEW) + ')'; }
  function reviewerValues() { return ((board && board.models) || []).concat([NO_REVIEW]); }

  function routingSelect(t, field, label, leadOpt, values) {
    const sel = h('select', { class: 'model-select', 'aria-label': label, 'data-field': field });
    const current = t[field] || leadOpt;
    for (const opt of withCurrent([leadOpt].concat(values), current)) {
      const o = h('option', { value: opt }, opt);
      if (opt === current) o.selected = true;
      sel.append(o);
    }
    sel.addEventListener('change', (e) => commitSelect(t, field, normModelValue(e.target.value, leadOpt)));
    return sel;
  }
  function groomEffortSelect(t) { return routingSelect(t, 'groomerEffort', 'Groom effort', effortDefaultOpt(board && board.defaultGroomerEffort), EFFORT_VALUES); }
  function workEffortSelect(t) { return routingSelect(t, 'effort', 'Work effort', effortDefaultOpt(board && board.defaultWorkerEffort), EFFORT_VALUES); }
  function reviewSelect(t) { return routingSelect(t, 'reviewer', 'Review with', reviewerDefaultOpt(), reviewerValues()); }
  function reviewsNothing(reviewer) { return (reviewer || (board && board.defaultReviewerModel)) === NO_REVIEW; }
  function reviewEffortSelect(t) {
    const sel = routingSelect(t, 'reviewerEffort', 'Review effort', effortDefaultOpt(board && board.defaultReviewerEffort), EFFORT_VALUES);
    sel.disabled = reviewsNothing(t.reviewer);
    return sel;
  }

  const GROOMER_HOLD = 'none';
  const GROOMER_HOLD_OPT = 'On hold';
  function groomerOptions(leadOpt, current) { return modelOptions(leadOpt, current === GROOMER_HOLD_OPT ? undefined : current).concat([GROOMER_HOLD_OPT]); }
  function groomerSelectValue(groomer, leadOpt) { return groomer === GROOMER_HOLD ? GROOMER_HOLD_OPT : (groomer || leadOpt); }
  function normGroomerValue(v, leadOpt) { return v === GROOMER_HOLD_OPT ? GROOMER_HOLD : normModelValue(v, leadOpt); }

  function sendPatch(taskId, field, value, base, questionIndex, itemIndex) {
    if (value === base) return;
    const reqId = patchTag + ':' + patchSeq++;
    const patch = { taskId, field, value, base, questionIndex, itemIndex };
    pendingPatches[reqId] = patch;
    post({ type: 'patch', reqId, patch });
  }

  function commitPatch(taskId, field, value, base, target, key, questionIndex) {
    if (value === base) return;
    target[key] = value;
    sendPatch(taskId, field, value, base, questionIndex);
  }
  function commitSelect(t, key, value) {
    commitPatch(t.id, key, value, t[key] || '', t, key);
    repaintCard(t);
  }

  function isSaveShortcut(e) {
    return (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && (e.key === 's' || e.key === 'S');
  }

  function render() {
    cancelSearchRepaint();
    panelDrag = null;
    const root = document.getElementById('root');
    const scrolls = captureScrolls(root);
    const focusKey = focusNext || captureFocusKey();
    focusNext = null;
    const activeField = captureActiveField();
    const activeSearch = captureActiveSearch();
    const activeToastBtn = captureActiveToastBtn();
    cleanCloses = [];
    root.textContent = '';
    if (!board) {
      root.append(h('div', { class: 'pane-inner muted' }, 'Loading…'));
      return;
    }
    const panel = renderPanel();
    const stage = h('div', { class: 'stage ' + panelPosition() }, renderMain(), panel);
    const edge = panel ? renderPanelEdge(stage, panel) : null;
    if (edge) stage.insertBefore(edge.el, panel);
    if (!board.todoMissing) root.append(renderTopbar());
    root.append(stage, renderToasts());
    if (edge) edge.measure();
    root.querySelectorAll('textarea.field').forEach(autoGrow);
    restoreScrolls(root, scrolls);
    if (activeSearch) restoreActiveSearch(activeSearch);
    if (activeToastBtn) restoreActiveToastBtn(activeToastBtn);
    if (focusKey) restoreFocusKey(focusKey);
    if (activeField) requestAnimationFrame(() => restoreActiveField(activeField));
    if (composerOpen && composerNeedsFocus) {
      composerNeedsFocus = false;
      const caret = composerCaret;
      composerCaret = null;
      requestAnimationFrame(() => {
        const ta = document.querySelector('textarea.composer-area');
        if (!ta) return;
        ta.focus();
        if (caret != null) { try { ta.setSelectionRange(caret, caret); } catch (e) {  } }
      });
    }
  }

  function captureScrolls(root) {
    const out = {};
    root.querySelectorAll('[data-scroll]').forEach((el) => {
      out[el.getAttribute('data-scroll')] = { top: el.scrollTop, left: el.scrollLeft };
    });
    return out;
  }
  function restoreScrolls(root, scrolls) {
    root.querySelectorAll('[data-scroll]').forEach((el) => {
      const at = scrolls[el.getAttribute('data-scroll')];
      if (!at) return;
      el.scrollTop = at.top;
      el.scrollLeft = at.left;
    });
  }
  function captureFocusKey() {
    const el = document.activeElement;
    return el && el.getAttribute && document.hasFocus() ? el.getAttribute('data-focus') : null;
  }
  function restoreFocusKey(key) {
    const find = (name) => document.querySelector('[data-focus="' + name + '"]');
    const usable = (name) => { const found = find(name); return found && !found.disabled ? found : null; };
    let el = find(key);
    if (el && el.disabled) el = find('panel:close');
    if (!el && /^(card|gate|questions|grip):/.test(key)) el = cardFocusFallback(key.split(':').pop(), usable);
    if (el) el.focus({ preventScroll: true });
  }
  function cardFocusFallback(taskId, usable) {
    const t = findBoardTask(taskId);
    const own = t ? usable('card:' + taskId) || usable('group:' + groupOf(t)) || usable('col:' + t.phase) : null;
    return own || document.querySelector('.col-head') || usable('tags');
  }

  function captureActiveField() {
    const el = document.activeElement;
    if (!el || (el.tagName !== 'INPUT' && el.tagName !== 'TEXTAREA' && el.tagName !== 'SELECT')) return null;
    const field = el.getAttribute('data-field');
    if (!field) return null;
    const card = el.closest('[data-task]');
    if (!card) return null;
    let start = null;
    let end = null;
    try { start = el.selectionStart; end = el.selectionEnd; } catch (e) {  }
    return { taskId: card.getAttribute('data-task'), field, qindex: el.getAttribute('data-qindex'), start, end };
  }
  function restoreActiveField(a) {
    let sel = '[data-task="' + a.taskId + '"] [data-field="' + a.field + '"]';
    if (a.qindex != null) sel += '[data-qindex="' + a.qindex + '"]';
    const el = document.querySelector(sel);
    if (!el) return;
    el.focus({ preventScroll: true });
    if (a.start != null) { try { el.setSelectionRange(a.start, a.end); } catch (e) {  } }
  }

  function captureActiveSearch() {
    const el = document.activeElement;
    if (!el || el.id !== 'search-input' || !document.hasFocus()) return null;
    return { start: el.selectionStart, end: el.selectionEnd, direction: el.selectionDirection };
  }
  function restoreActiveSearch(a) {
    const input = document.getElementById('search-input');
    if (!input) return;
    input.focus({ preventScroll: true });
    input.setSelectionRange(a.start, a.end, a.direction);
  }

  function captureActiveToastBtn() {
    const el = document.activeElement;
    const toast = el && el.closest ? el.closest('.toast[data-id]') : null;
    if (!toast) return null;
    return { id: toast.getAttribute('data-id'), action: el.classList.contains('toast-action') };
  }
  function restoreActiveToastBtn(a) {
    const toast = document.querySelector('.toast[data-id="' + a.id + '"]');
    if (!toast) return;
    const el = toast.querySelector(a.action ? '.toast-action' : '.icon-btn');
    if (el) el.focus();
  }

  function exitFieldEdit(clearFn, container) {
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    clearFn();
    render();
  }

  let cleanCloses = [];
  let cleanSwaps = [];
  function registerCleanClose(container, isClean, close, swap) {
    cleanCloses.push({ container, isClean, close, swap });
  }
  function runCleanSwaps() {
    const swaps = cleanSwaps;
    cleanSwaps = [];
    swaps.forEach((ed) => { if (ed.container.isConnected) ed.swap(); });
  }
  document.addEventListener('pointerdown', (e) => {
    cleanCloses = cleanCloses.filter((ed) => ed.container.isConnected);
    const closing = cleanCloses.filter((ed) => !ed.container.contains(e.target) && ed.isClean());
    if (!closing.length) return;
    const active = document.activeElement;
    if (active && active.blur && closing.some((ed) => ed.container.contains(active))) active.blur();
    closing.forEach((ed) => ed.close());
    if (!cleanSwaps.length) window.addEventListener('pointerup', () => setTimeout(runCleanSwaps, 0), { capture: true, once: true });
    cleanSwaps = cleanSwaps.concat(closing.filter((ed) => cleanSwaps.indexOf(ed) < 0));
  }, true);

  function renderSearchBar() {
    const scope = onlyPhase === null ? 'Search all stories' : 'Search in ' + shownPhases()[0].label;
    const input = h('input', {
      class: 'search-input', id: 'search-input', type: 'text', 'aria-label': scope,
      placeholder: scope, title: 'Searches id, title and story text. Also: is:unanswered, is:draft, is:proposal, task:<id>, tag:<name>',
    });
    input.value = userQuery;
    input.addEventListener('input', (e) => {
      userQuery = e.target.value;
      cancelSearchRepaint();
      scheduleSearchRepaint(input);
    });
    input.addEventListener('blur', () => {
      if (searchRepaintTimer === null || pressTimer !== null) return;
      cancelSearchRepaint();
      saveState();
      repaintSearch(input);
    });
    const bar = h('div', { class: 'search-bar' }, input, h('span', { class: 'search-count muted-11', role: 'status' }));
    updateSearchStatus(bar);
    return bar;
  }
  function scheduleSearchRepaint(input) {
    searchRepaintTimer = setTimeout(() => {
      if (pressTimer !== null) { scheduleSearchRepaint(input); return; }
      searchRepaintTimer = null;
      saveState();
      repaintSearch(input);
    }, SEARCH_REPAINT_DELAY_MS);
  }
  function updateSearchStatus(bar) {
    const searching = isSearching();
    const total = shownPhases().reduce((n, p) => n + phaseList(p.key).length, 0);
    const shown = shownPhases().reduce((n, p) => n + filterList(phaseList(p.key)).length, 0);
    bar.classList[searching ? 'add' : 'remove']('searching');
    bar.querySelector('.search-count').textContent = searching
      ? shown + ' of ' + total + ' match' + (shown === 1 ? '' : 'es')
      : '';
    const clear = bar.querySelector('.search-clear');
    if (clear && !searching) clear.remove();
    if (!clear && searching) {
      bar.append(h('button', {
        class: 'icon-btn search-clear', type: 'button', 'aria-label': 'Clear search', title: 'Clear search',
        onclick: () => { resetSearch(); saveState(); render(); },
      }, h('span', { class: 'codicon codicon-close' })));
    }
  }

  function renderTopbar() {
    const waiting = onlyPhase !== null ? phaseList(onlyPhase).filter((t) => t.waitsFor).length : board.badge ? board.badge.count : 0;
    return h('div', { class: 'topbar' },
      renderSearchBar(),
      (board.tags || []).length ? h('button', {
        class: 'btn-secondary tags-toggle', type: 'button', 'aria-pressed': overviewTag !== null ? 'true' : 'false', 'data-focus': 'tags',
        'aria-label': 'Tag overview', title: overviewTag !== null ? 'Back to the board' : 'Open the tag overview',
        onclick: () => { if (overviewTag !== null) closeTagOverview(); else openTagOverview(''); },
      }, h('span', { class: 'codicon codicon-tag' }), h('span', { class: 'waits-label' }, 'Tags')) : null,
      h('button', {
        class: 'btn-secondary waits-toggle', type: 'button', 'aria-pressed': waitingOnly ? 'true' : 'false', 'data-focus': 'waits',
        'aria-label': 'Waits on you: ' + waiting, title: 'Show only the stories that wait on you',
        onclick: () => { waitingOnly = !waitingOnly; saveState(); render(); },
      }, h('span', { class: 'waits-dot' + (waiting ? '' : ' none') }), h('span', { class: 'waits-label' }, 'Waits on you'), h('span', { class: 'waits-count' }, String(waiting))),
      h('button', { class: 'btn-primary tb-new', type: 'button', 'aria-label': 'New Story', title: 'New Story', onclick: openComposer },
        h('span', { class: 'codicon codicon-add' }), h('span', { class: 'tb-new-label' }, 'New Story')));
  }

  function mainKind() {
    if (board.todoMissing) return 'setup';
    if (overviewTag !== null) return 'tags';
    if (!isSearching() && PHASE_META.every((p) => !phaseList(p.key).length)) return 'steps';
    return 'columns';
  }
  function renderMain() {
    const kind = mainKind();
    if (kind === 'columns') return renderColumns();
    const pane = h('div', { class: 'pane', 'data-main': kind, 'data-scroll': kind });
    const inner = h('div', { class: 'pane-inner' });
    if (kind === 'setup') {
      inner.append(h('div', { class: 'pane-title' }, 'No LoopBoard workspace yet'));
      inner.append(h('div', { class: 'pane-explainer' }, 'This workspace has no .loopboard/ tracker. Initialize it to scaffold TODO.md, LOOP.md and tasks/ and get started.'));
      inner.append(h('button', { class: 'btn-primary', type: 'button', style: { width: 'auto', padding: '0 16px' }, onclick: () => post({ type: 'createFiles' }) },
        'Initialize LoopBoard workspace'));
    } else {
      inner.append(kind === 'tags' ? renderTagOverview() : renderFirstSteps());
    }
    pane.append(inner);
    return pane;
  }

  const FIRST_STEPS = [
    ['Write a story', 'Press New Story and describe what you want in plain words.'],
    ['Start the loop', 'Press ▶ beside Orchestrator in the sidebar. Claude turns your text into a plan.'],
    ['Answer its questions', 'They appear on the story, often with a suggested answer to click.'],
    ['Promote', 'Happy with the plan? Promote moves it to Backlog and Claude builds it.'],
    ['Review and approve', 'Read what was delivered. Send it back with feedback, or approve it.'],
  ];
  function renderFirstSteps() {
    return h('div', { class: 'first-steps' },
      h('div', { class: 'first-steps-title' }, 'From idea to reviewed code in five steps'),
      h('ol', {}, FIRST_STEPS.map(([title, text], i) => h('li', {},
        h('span', { class: 'first-steps-no' }, String(i + 1)),
        h('div', {}, h('b', {}, title), h('div', { class: 'muted-11' }, text))))),
      h('button', { class: 'btn-primary', type: 'button', onclick: openComposer }, 'New Story'));
  }

  function renderColumns() {
    return h('div', { class: 'cols', 'data-main': 'columns', 'data-scroll': 'columns' }, shownPhases().map(renderColumn));
  }
  function renderColumn(meta) {
    const folded = isFolded(meta.key);
    const column = h('div', { class: 'col' + (folded ? ' folded' : ''), 'data-phase': meta.key },
      h('button', {
        class: 'col-head', type: 'button', title: onlyPhase === null ? meta.explainer : 'Show the whole board',
        'aria-expanded': onlyPhase !== null ? null : folded ? 'false' : 'true', 'data-focus': 'col:' + meta.key,
        onclick: () => { if (onlyPhase === null) toggleFold(meta.key); else showPhase('all'); },
      }, h('i', { class: 'col-dot', style: { background: TAG_PHASE_COLOR[meta.key] } }), h('span', { class: 'col-name' }, meta.label), h('span', { class: 'phase-count' })),
      folded ? null : renderResults(meta.key));
    wirePhaseDrop(column, meta.key);
    updateCount(column, meta.key);
    return column;
  }
  function updateCount(column, key) {
    const total = phaseList(key).length;
    const shown = filterList(phaseList(key)).length;
    column.classList[shown || onlyPhase !== null ? 'remove' : 'add']('bare');
    column.querySelector('.phase-count').textContent = shown === total ? String(total) : shown + '/' + total;
  }
  function renderResults(key) {
    const list = filterList(phaseList(key));
    const results = h('div', { class: 'results', 'data-filtered': String(isFiltered()), 'data-scroll': 'col:' + key },
      key === 'new' ? NEW_GROUPS.map((g) => renderGroup(g, list)) : renderCards(key, null, list), h('div', { class: 'col-note muted-11' }));
    updateNote(results, key, list);
    return results;
  }
  function renderCards(key, group, list) {
    const cards = h('div', { class: 'cards' }, list.map(renderSmallCard));
    if (reorderable(key)) wireReorderDrop(cards, key, group);
    return cards;
  }
  function renderGroup(meta, all) {
    const list = all.filter((t) => groupOf(t) === meta.key);
    const folded = isGroupFolded(meta.key);
    const el = h('div', { class: 'group', 'data-group': meta.key },
      h('button', {
        class: 'group-head', type: 'button', 'aria-expanded': folded ? 'false' : 'true', 'data-focus': 'group:' + meta.key,
        disabled: isFiltered() ? true : null, onclick: () => toggleGroup(meta.key),
      }, h('span', { class: 'codicon codicon-chevron-' + (folded ? 'right' : 'down') }), h('span', { class: 'group-name' }, meta.label), h('span', { class: 'phase-count' })),
      folded ? null : renderCards('new', meta.key, list));
    updateGroup(el, list);
    return el;
  }
  function updateGroup(el, list) {
    el.hidden = !list.length;
    el.querySelector('.phase-count').textContent = String(list.length);
  }
  function updateNote(results, key, list) {
    const total = phaseList(key).length;
    results.querySelector('.col-note').textContent = list.length
      ? (key === 'done' && total >= DONE_SHOWN ? 'The newest ' + DONE_SHOWN + '. Older ones are in DONE.md.' : '')
      : total ? 'No match' : 'Empty';
  }
  const DONE_SHOWN = 50;

  function repaintSearch(input) {
    updateSearchStatus(input.parentNode);
    const main = document.querySelector('[data-main]');
    if (overviewTag !== null && isSearching()) { overviewTag = null; saveState(); }
    if (main.dataset.main !== mainKind()) main.replaceWith(renderMain());
    else if (mainKind() === 'columns') document.querySelectorAll('.col').forEach(repaintColumn);
    repaintStoryNav();
    repaintToasts();
  }
  function repaintColumn(column) {
    const key = column.dataset.phase;
    updateCount(column, key);
    const results = column.querySelector('.results');
    if (!results) return;
    if (results.dataset.filtered !== String(isFiltered())) { results.replaceWith(renderResults(key)); return; }
    const list = filterList(phaseList(key));
    if (key === 'new') {
      results.querySelectorAll('.group').forEach((el) => {
        const own = list.filter((t) => groupOf(t) === el.dataset.group);
        updateGroup(el, own);
        const cards = el.querySelector('.cards');
        if (cards) syncCards(cards, own);
      });
    } else syncCards(results.querySelector('.cards'), list);
    updateNote(results, key, list);
  }
  function syncCards(cards, list) {
    const wanted = new Set(list.map((t) => t.id));
    for (const card of Array.from(cards.children)) if (!wanted.has(card.dataset.card)) card.remove();
    let at = cards.firstElementChild;
    for (const t of list) {
      if (at && at.dataset.card === t.id) { at = at.nextElementSibling; continue; }
      cards.insertBefore(renderSmallCard(t), at);
    }
  }
  function repaintToasts() {
    const old = document.querySelector('.toasts');
    const drawn = Array.from(old.children).map((el) => el.dataset.id).join();
    if (drawn !== toasts.map((t) => t.id).join()) old.replaceWith(renderToasts());
  }

  function plainTitle(t) { return t.isDraft ? draftHeadline(t) || t.id : t.title.replace(/^\[x\]\s*/, ''); }
  function renderSmallCard(t) {
    const u = getUi(t.id);
    const open = openId === t.id && !composerOpen;
    const card = h('div', {
      class: 'card' + (!t.waitsFor && isHeld(t) ? ' on-hold' : '') + (t.waitsFor ? ' waits' : '') + (open ? ' on' : '') + (u.conflict ? ' conflict' : '') + (u.acting ? ' acting' : ''),
      'data-card': t.id,
    },
      t._flash ? h('div', { class: 'flash-overlay flash' }) : null,
      h('div', { class: 'card-top' }, dragHandle(t),
        h('button', {
          class: 'card-open', type: 'button', title: plainTitle(t), 'aria-current': open ? 'true' : null, 'data-focus': 'card:' + t.id,
          onclick: () => { focusNext = 'panel:close'; openStory(t.id); },
        }, h('span', { class: 'card-name' }, plainTitle(t)))),
      h('div', { class: 'card-meta' }, h('span', { class: 'card-id' }, t.id), dependencyChips(t), tagNodes(t, false)),
      h('div', { class: 'card-foot' }, cardStatus(t), cardAction(t)));
    if (t.phase !== 'done') wireAttachDropAndPaste(card, t.id, t.isDraft ? undefined : (file) => attachToFeedback(t.id, file));
    return card;
  }
  function cardAction(t) {
    const button = t.waitsFor === 'promote' ? promoteButton(t, () => commitGate(t, 'promote', true))
      : t.waitsFor === 'review' ? approveButton(t)
      : t.phase === 'backlog' ? demoteButton(t, 'secondary') : null;
    if (!button) return null;
    button.setAttribute('data-focus', 'gate:' + t.phase + ':' + t.id);
    button.addEventListener('pointerdown', (e) => { if (e.button === 0) button.focus({ preventScroll: true }); });
    return button;
  }
  const WAIT_ICON = { questions: 'comment-discussion', review: 'eye', promote: 'check-all' };
  function cardStatus(t) {
    const waits = t.waitsFor;
    const open = openQuestionCount(t);
    const armed = t.autoPromote && waits !== 'promote'
      ? h('span', { class: 'card-armed', title: 'Promotes automatically once every question is answered and folded in' }, icon(SVG.spinner, 'spin')) : null;
    const words = [waits ? h('span', { class: 'codicon codicon-' + WAIT_ICON[waits] }) : null,
      h('span', {}, open ? questionsLabel(t, open) : waits ? waitsLabel(t) : nextLine(t))];
    return h('div', { class: 'card-status' + (waits ? ' waits' : '') },
      open
        ? h('button', { class: 'card-questions', type: 'button', title: 'Open the questions', 'data-focus': 'questions:' + t.id, onclick: () => openQuestions(t.id) }, words)
        : words, armed);
  }
  function openQuestions(taskId) {
    unfoldSection(taskId, 'questions');
    focusNext = 'fold:' + taskId + ':questions';
    openStory(taskId);
    setTimeout(() => {
      const panel = document.querySelector('.story .qa-panel');
      if (panel) panel.scrollIntoView({ block: 'start' });
    }, 30);
  }
  function waitsLabel(t) {
    return t.waitsFor === 'review' ? 'Read and approve' : 'Ready';
  }
  function openQuestionCount(t) {
    if (t.phase !== 'new' && t.phase !== 'feedback') return 0;
    const s = questionStatus(t);
    return Math.max(t.waitsFor === 'questions' ? 1 : 0, s.total - s.answered);
  }
  function questionsLabel(t, open) {
    return (isHeld(t) ? 'On hold · ' : '') + open + (open === 1 ? ' question' : ' questions');
  }
  function isHeld(t) { return t.groomer === GROOMER_HOLD && (t.phase === 'new' || t.phase === 'feedback'); }
  function nextLine(t) {
    if (t.phase === 'done') return t.completed || '';
    if (t.phase === 'inprogress') return 'Working';
    if (isHeld(t)) return 'On hold';
    if (t.isDraft) return 'Will be planned';
    if (t.feedback.length) return t.phase === 'new' ? 'Feedback gets folded in' : 'Goes back to work';
    if (t.phase === 'backlog') {
      const unmet = (t.dependsOn || []).filter((d) => d.phase !== 'done');
      const waiting = unmet.filter((d) => d.phase).length;
      if (waiting) return 'Waits for ' + (waiting === 1 ? 'another story' : waiting + ' stories');
      return unmet.length ? 'Dependency not found' : 'In line';
    }
    return t.questions.length ? 'Answers get folded in' : 'Returns to Backlog';
  }
  function refreshCardStatus(t) {
    const old = document.querySelector('[data-card="' + t.id + '"] .card-status');
    if (old) old.replaceWith(cardStatus(t));
  }

  const PANEL_SIZE = {
    right: { size: 470, min: 300, axis: 'clientX', side: 'width', grow: 'ArrowLeft', shrink: 'ArrowRight' },
    bottom: { size: 340, min: 160, axis: 'clientY', side: 'height', grow: 'ArrowUp', shrink: 'ArrowDown' },
  };
  const PANEL_LEAVES = 48;
  const PANEL_KEY_STEP = 24;
  function panelPosition() { return board && board.storyPanel && board.storyPanel.position === 'bottom' ? 'bottom' : 'right'; }
  function panelSize() {
    const position = panelPosition();
    return draggedSizes[position] || (board.storyPanel && board.storyPanel.sizes[position]) || PANEL_SIZE[position].size;
  }
  function renderPanelEdge(stage, panel) {
    const position = panelPosition();
    const spec = PANEL_SIZE[position];
    const edge = h('div', {
      class: 'panel-edge', role: 'separator', tabindex: '0', 'aria-label': 'Resize the story panel', 'data-focus': 'panel:edge',
      'aria-orientation': position === 'right' ? 'vertical' : 'horizontal', title: 'Drag to resize, double-click to reset',
    });
    const room = () => stage.getBoundingClientRect()[spec.side] - PANEL_LEAVES;
    const measure = () => {
      const max = Math.max(0, Math.round(room()));
      edge.setAttribute('aria-valuemin', String(Math.min(spec.min, max)));
      edge.setAttribute('aria-valuemax', String(max));
      edge.setAttribute('aria-valuenow', String(Math.min(panelSize(), max)));
    };
    const resize = (size) => {
      draggedSizes[position] = Math.round(Math.max(spec.min, Math.min(size, room())));
      stage.style.setProperty('--panel-size', draggedSizes[position] + 'px');
      measure();
    };
    const keep = () => post({ type: 'panelSize', position, size: draggedSizes[position] });
    const drawnSize = () => panel.getBoundingClientRect()[spec.side];
    edge.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      edge.setPointerCapture(e.pointerId);
      panelDrag = { from: e[spec.axis], size: drawnSize(), moved: false };
    });
    edge.addEventListener('pointermove', (e) => {
      if (!panelDrag) return;
      panelDrag.moved = true;
      resize(panelDrag.size + panelDrag.from - e[spec.axis]);
    });
    edge.addEventListener('lostpointercapture', () => {
      if (!panelDrag) return;
      const moved = panelDrag.moved;
      panelDrag = null;
      if (moved) keep();
      flushDeferred();
    });
    edge.addEventListener('dblclick', () => { resize(spec.size); keep(); });
    edge.addEventListener('keydown', (e) => {
      if (e.key !== spec.grow && e.key !== spec.shrink) return;
      e.preventDefault();
      resize(drawnSize() + (e.key === spec.grow ? PANEL_KEY_STEP : -PANEL_KEY_STEP));
      keep();
    });
    edge.addEventListener('focus', measure);
    stage.style.setProperty('--panel-size', panelSize() + 'px');
    return { el: edge, measure };
  }
  function panelPositionButton() {
    const next = panelPosition() === 'right' ? 'bottom' : 'right';
    const label = next === 'bottom' ? 'Move the panel to the bottom' : 'Move the panel to the right';
    return h('button', {
      class: 'icon-btn', type: 'button', 'aria-label': label, title: label, 'data-focus': 'panel:position',
      onclick: () => {
        board.storyPanel = { sizes: {}, ...board.storyPanel, position: next };
        post({ type: 'panelPosition', position: next });
        render();
      },
    }, h('span', { class: 'codicon codicon-layout-' + (next === 'bottom' ? 'panel' : 'sidebar-right') }));
  }

  function renderPanel() {
    const t = !composerOpen && openId !== null ? findBoardTask(openId) : null;
    if (!t && !composerOpen) return null;
    return h('aside', { class: 'drawer', 'aria-label': composerOpen ? 'New story' : 'Story', 'data-scroll': composerOpen ? 'composer' : 'story:' + t.id },
      composerOpen ? renderComposer() : renderStory(t));
  }
  function renderStory(t) { return t.phase === 'done' ? renderDone(t) : t.isDraft ? renderDraft(t) : renderCard(t); }
  function closePanelButton(label) {
    return h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Close', title: label, 'data-focus': 'panel:close', onclick: closePanel },
      h('span', { class: 'codicon codicon-close' }));
  }
  function deleteButton(label, onclick) {
    return h('button', { class: 'icon-btn story-delete', type: 'button', 'aria-label': label, title: label, onclick }, h('span', { class: 'codicon codicon-trash' }));
  }
  function storyHead(t, action, del) {
    const meta = PHASE_META.find((p) => p.key === t.phase);
    return h('div', { class: 'story-head' },
      closePanelButton('Close'),
      storyNav(t.id),
      panelPositionButton(),
      h('span', { class: 'tag-status', style: { background: TAG_PHASE_COLOR[t.phase] } }, meta.label),
      h('span', { class: 'spacer' }),
      action,
      del);
  }
  function storyNav(id) {
    const step = (dir, label, glyph, target) => h('button', {
      class: 'icon-btn', type: 'button', 'aria-label': label, title: label, 'data-focus': 'panel:' + dir, disabled: target ? null : true,
      onclick: () => { focusNext = 'panel:' + dir; openStory(target); },
    }, h('span', { class: 'codicon codicon-' + glyph }));
    const near = neighbours(id);
    return h('span', { class: 'story-nav' }, step('prev', 'Previous story', 'chevron-up', near.prev), step('next', 'Next story', 'chevron-down', near.next));
  }
  function repaintStoryNav() {
    const old = document.querySelector('.story-nav');
    if (old && openId !== null) old.replaceWith(storyNav(openId));
  }
  function neighbours(id) {
    const groups = overviewTag !== null
      ? PHASE_META.map((p) => (((board.tagOverviews || {})[overviewTag] || { phases: {} }).phases[p.key] || []).filter((r) => findBoardTask(r.id)))
      : PHASE_META.map((p) => shownOrder(p.key).filter((t) => t.id === id || (!isFolded(p.key) && !(groupOf(t) && isGroupFolded(groupOf(t))) && filterList([t]).length)));
    const ids = groups.flat().map((t) => t.id);
    const at = ids.indexOf(id);
    if (at < 0) return { prev: null, next: ids[0] || null };
    return { prev: ids[at - 1] || null, next: ids[at + 1] || null };
  }

  function composerRouting() {
    return { groomer: composerGroomer, groomerEffort: composerGroomerEffort, model: composerModel, effort: composerEffort, reviewer: composerReviewer, reviewerEffort: composerReviewerEffort };
  }
  const TITLE_MAX_LENGTH = 96;
  function composerHasContent() { return composerTitle.trim().length > 0 || composerText.trim().length > 0; }
  function resetComposerRouting() {
    composerGroomer = ''; composerModel = ''; composerGroomerEffort = ''; composerEffort = ''; composerReviewer = ''; composerReviewerEffort = '';
  }
  function plainComposerSelect(label, value, leadOpt, values, onchange) {
    const sel = h('select', { class: 'model-select', 'aria-label': label });
    for (const opt of withCurrent([leadOpt].concat(values), value || leadOpt)) {
      const o = h('option', { value: opt }, opt);
      if (opt === (value || leadOpt)) o.selected = true;
      sel.append(o);
    }
    sel.addEventListener('change', (e) => onchange(normModelValue(e.target.value, leadOpt)));
    return h('span', { class: 'routing-pick' },
      h('span', { class: 'muted-11' }, label), sel);
  }

  function clearComposer() { composerSaving = false; composerTitle = ''; composerText = ''; resetComposerRouting(); composerAttachments = []; }
  function closeComposer() { composerOpen = false; clearComposer(); saveState(); render(); }
  function openComposer() { composerOpen = true; openId = null; composerNeedsFocus = true; saveState(); render(); }

  function renderComposer() {
    const area = h('textarea', {
      class: 'composer-area', rows: '10',
      placeholder: 'Describe the story in your own words — goal, context, anything you know. An agent will structure it into title, description and tasks.',
      oninput: (e) => { composerText = e.target.value; saveBtn.disabled = !composerHasContent(); saveState(); },
    });
    area.value = composerText;
    area.readOnly = composerSaving;
    const titleInput = h('input', {
      class: 'composer-area composer-title', type: 'text', maxlength: String(TITLE_MAX_LENGTH), 'aria-label': 'Title',
      placeholder: 'Title (optional): a short headline for the draft card',
      oninput: (e) => { composerTitle = e.target.value; saveBtn.disabled = !composerHasContent(); saveState(); },
    });
    titleInput.value = composerTitle;
    titleInput.readOnly = composerSaving;
    const modelSelect = (label, value, defOpt, onchange, isGroomer) => {
      const sel = h('select', { class: 'model-select', 'aria-label': label });
      const selectedOpt = isGroomer ? groomerSelectValue(value, defOpt) : (value || defOpt);
      for (const opt of (isGroomer ? groomerOptions(defOpt, selectedOpt) : modelOptions(defOpt, selectedOpt))) {
        const o = h('option', { value: opt }, opt);
        if (opt === selectedOpt) o.selected = true;
        sel.append(o);
      }
      sel.addEventListener('change', (e) => onchange(isGroomer ? normGroomerValue(e.target.value, defOpt) : normModelValue(e.target.value, defOpt)));
      return h('span', { class: 'routing-pick' },
        h('span', { class: 'muted-11' }, label), sel);
    };
    const commitDraft = () => {
      const t = composerText.trim();
      const title = canonAnswer(composerTitle);
      if (!composerHasContent() || composerSaving) return;
      if (composerAttachments.length) {
        post({
          type: 'createDraftWithAttach', title, text: t, ...composerRouting(),
          attachments: composerAttachments.map((a) => ({ token: a.token, filename: a.filename, dataBase64: a.dataBase64 })),
        });
      } else {
        post({ type: 'createDraft', title, text: t, ...composerRouting() });
      }
      composerSaving = true;
      saveBtn.disabled = true;
      area.readOnly = true;
      titleInput.readOnly = true;
    };
    const saveBtn = makeGateButton({
      class: 'btn-primary', type: 'button', disabled: composerSaving || !composerHasContent(), style: { width: 'auto', padding: '8px 16px' },
    }, commitDraft, 'Save Draft');
    const addPendingAttachment = (file) => {
      if (composerSaving) return;
      const capMB = (board && board.maxAttachmentSizeMB) || 10;
      if (file.size > capMB * 1024 * 1024) {
        pushToast('warning', 'Attachment is too large (max ' + capMB + 'MB).');
        return;
      }
      readAttachmentFile(file, (filename, dataBase64) => {
        const token = 'loopboard-pending:' + attachReqSeq++;
        insertLinkAtCursor(area, '[' + filename + '](' + token + ')');
        composerText = area.value;
        composerAttachments.push({ token, filename, dataBase64 });
        composerNeedsFocus = true;
        composerCaret = area.selectionStart;
        saveState();
        render();
      });
    };
    area.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); closeComposer(); return; }
      if (isSaveShortcut(e)) { e.preventDefault(); commitDraft(); }
    });
    area.addEventListener('dragover', (e) => e.preventDefault());
    area.addEventListener('drop', (e) => {
      const files = e.dataTransfer && e.dataTransfer.files;
      if (files && files.length) { e.preventDefault(); addPendingAttachment(files[0]); }
    });
    area.addEventListener('paste', (e) => {
      const items = e.clipboardData && e.clipboardData.items;
      if (!items) return;
      for (const item of items) {
        if (item.kind === 'file') {
          const file = item.getAsFile();
          if (file) { e.preventDefault(); addPendingAttachment(file); }
          break;
        }
      }
    });
    const pendingEl = composerAttachments.length === 0 ? null : h('div', { class: 'qa-attachments', style: { marginTop: '8px' } },
      composerAttachments.map((a, i) => attachmentChip({ label: a.filename, path: a.token }, () => {
        composerText = composerText.split('[' + a.filename + '](' + a.token + ')').join('').replace(/[ \t]{2,}/g, ' ');
        composerAttachments.splice(i, 1);
        saveState();
        render();
      }, false)));
    const attachBtn = h('button', {
      class: 'qa-btn is-secondary', type: 'button', title: 'Attach a file',
      onclick: () => {
        const input = document.createElement('input');
        input.type = 'file';
        input.addEventListener('change', () => { if (input.files && input.files[0]) addPendingAttachment(input.files[0]); });
        input.click();
      },
    }, '＋ Attach');
    const picked = () => { saveState(); models.querySelector('.desc-preview').textContent = modelsSummary(composerRouting()); };
    const reviewEffortSpan = plainComposerSelect('Review effort', composerReviewerEffort, effortDefaultOpt(board && board.defaultReviewerEffort), EFFORT_VALUES, (v) => { composerReviewerEffort = v; picked(); });
    reviewEffortSpan.querySelector('select').disabled = reviewsNothing(composerReviewer);
    const models = modelsBox(composerRouting(), composerModelsOpen, 'models:composer', () => { composerModelsOpen = !composerModelsOpen; render(); },
      h('div', { class: 'card-selects' },
        modelSelect('Groom with', composerGroomer, groomerDefaultOpt(), (v) => { composerGroomer = v; picked(); }, true),
        plainComposerSelect('Groom effort', composerGroomerEffort, effortDefaultOpt(board && board.defaultGroomerEffort), EFFORT_VALUES, (v) => { composerGroomerEffort = v; picked(); }),
        modelSelect('Work with', composerModel, workerDefaultOpt(), (v) => { composerModel = v; picked(); }),
        plainComposerSelect('Work effort', composerEffort, effortDefaultOpt(board && board.defaultWorkerEffort), EFFORT_VALUES, (v) => { composerEffort = v; picked(); }),
        plainComposerSelect('Review with', composerReviewer, reviewerDefaultOpt(), reviewerValues(), (v) => {
          composerReviewer = v; picked();
          reviewEffortSpan.querySelector('select').disabled = reviewsNothing(v);
        }),
        reviewEffortSpan));
    return h('div', { class: 'story composer' },
      h('div', { class: 'story-head' }, closePanelButton('Close, your text is kept'), panelPositionButton()),
      h('div', { class: 'story-body' },
      h('div', { class: 'composer-header' }, 'New story'),
      h('div', { class: 'pane-explainer' }, 'Claude turns it into a problem, a plan and goals.'),
      titleInput,
      area,
      pendingEl,
      models,
      h('div', { class: 'composer-actions' },
        saveBtn,
        h('button', { class: 'btn-secondary', type: 'button', onclick: closeComposer }, 'Cancel'),
        attachBtn),
      h('div', { class: 'muted-11 composer-note' }, 'Saved into the New column as a draft. No formatting needed. ⌘V pastes screenshots.')));
  }

  function renderDone(t) {
    const doneSections = [
      ['delivered', 'Delivered', t.delivered],
      ['problem', 'Problem', t.problem],
      ['description', 'Description', t.description],
      ['goals', 'Goals', t.goals],
      ['approach', 'Approach', t.approach],
    ].filter(([, , text]) => text && text.trim());
    const body = h('div', { class: 'story-body' },
      h('div', { class: 'card-title static' }, plainTitle(t)),
      h('div', { class: 'chips' }, idChip(t.id),
        h('span', { class: 'chip mono' }, 'done ' + (t.completed || '')),
        (t.links || []).map(linkAnchor),
        tagNodes(t, false)));
    for (const [name, label, text] of doneSections) body.append(renderReadOnlySection(t, name, label, text));
    return h('div', { class: 'story done', 'data-task': t.id },
      storyHead(t, null, deleteButton('Delete from archive', () => post({ type: 'gate', taskId: t.id, action: 'deleteDone' }))),
      body);
  }

  function normTag(name) {
    return String(name).trim().toLowerCase().replace(/[\s,:]+/g, '-').replace(/^-+|-+$/g, '');
  }
  const TAG_COLORS = ['red', 'orange', 'yellow', 'green', 'blue', 'purple'];
  function tagColor(name) {
    const entry = ((board && board.tags) || []).find((g) => g.name === name);
    return entry && entry.color ? entry.color : null;
  }
  function tagColorClass(color) { return color ? 'tagc-' + color : 'tagc-none'; }

  function commitTags(t, next) {
    const base = (t.tags || []).join(', ');
    const value = next.join(', ');
    if (value === base) return;
    t.tags = next;
    sendPatch(t.id, 'tags', value, base);
  }
  function setTagColorLocal(name, color) {
    const entry = ((board && board.tags) || []).find((g) => g.name === name);
    const base = entry && entry.color ? entry.color : '';
    if (color === base) return;
    if (entry) entry.color = color || null;
    else board.tags.push({ name, color: color || null, open: 0, done: 0 });
    post({ type: 'setTagColor', tag: name, color, base });
  }

  function tagPalette(t, name) {
    const u = getUi(t.id);
    const current = tagColor(name) || '';
    const pop = h('div', { class: 'tag-palette', role: 'menu', 'aria-label': 'Color of ' + name });
    for (const c of TAG_COLORS.concat([''])) {
      pop.append(h('button', {
        class: 'tag-swatch ' + tagColorClass(c || null) + (c === current ? ' sel' : ''), type: 'button',
        role: 'menuitemradio', 'aria-checked': c === current ? 'true' : 'false',
        title: c || 'no color', 'aria-label': c || 'no color',
        onclick: (e) => { e.stopPropagation(); u.tagPalette = null; setTagColorLocal(name, c); render(); },
      }));
    }
    return pop;
  }

  function tagChip(t, name, editable) {
    const u = getUi(t.id);
    const wrap = h('span', { class: 'tagchip ' + tagColorClass(tagColor(name)), 'data-tag': name });
    if (editable) {
      wrap.append(h('button', {
        class: 'tagchip-dot', type: 'button', title: 'Set the color of ' + name, 'aria-label': 'Set the color of ' + name,
        'aria-haspopup': 'menu', 'aria-expanded': u.tagPalette === name ? 'true' : 'false',
        onclick: (e) => { e.stopPropagation(); u.tagPalette = u.tagPalette === name ? null : name; repaintCard(t); },
      }));
    } else {
      wrap.append(h('span', { class: 'tagchip-dot static' }));
    }
    wrap.append(h('button', {
      class: 'tagchip-name', type: 'button', title: 'Open the ' + name + ' overview', 'aria-label': 'Open the ' + name + ' overview',
      onclick: (e) => { e.stopPropagation(); openTagOverview(name); },
    }, name));
    if (editable) {
      wrap.append(h('button', {
        class: 'tagchip-x', type: 'button', title: 'Remove ' + name, 'aria-label': 'Remove tag ' + name,
        onclick: (e) => { e.stopPropagation(); commitTags(t, (t.tags || []).filter((g) => g !== name)); repaintCard(t); },
      }, icon(SVG.x)));
      if (u.tagPalette === name) {
        const pop = tagPalette(t, name);
        wrap.append(pop);
        registerCleanClose(wrap, () => true, () => { u.tagPalette = null; }, () => pop.remove());
      }
    }
    return wrap;
  }

  function tagAdder(t) {
    const u = getUi(t.id);
    const button = () => h('button', {
      class: 'tagchip tagc-none tag-add', type: 'button', title: 'Add a tag', 'aria-label': 'Add a tag',
      onclick: (e) => { e.stopPropagation(); u.tagAdding = true; u.tagNeedsFocus = true; repaintCard(t); },
    }, '＋ tag');
    if (!u.tagAdding) return button();
    const listId = 'tag-options-' + t.id;
    const input = h('input', {
      class: 'tag-input', type: 'text', list: listId, maxlength: '40', placeholder: 'tag name…',
      'aria-label': 'Add a tag', 'data-field': 'tagadd',
    });
    input.value = u.tagDraft || '';
    const have = t.tags || [];
    const options = h('datalist', { id: listId },
      ((board && board.tags) || []).filter((g) => !have.includes(g.name)).map((g) => h('option', { value: g.name })));
    const commit = () => {
      const name = normTag(input.value);
      u.tagAdding = false;
      u.tagDraft = null;
      if (name) commitTags(t, have.includes(name) ? have : have.concat([name]));
      repaintCard(t);
    };
    input.addEventListener('input', () => { u.tagDraft = input.value; });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { exitFieldEdit(() => { u.tagAdding = false; u.tagDraft = null; }, wrap); return; }
      if (e.key === 'Enter') { if (e.isComposing) return; e.preventDefault(); commit(); }
    });
    const wrap = h('span', { class: 'tagchip tagc-none tag-adding' }, input, options);
    if (u.tagNeedsFocus) { u.tagNeedsFocus = false; requestAnimationFrame(() => input.focus()); }
    registerCleanClose(wrap, () => !input.value.trim(),
      () => { u.tagAdding = false; u.tagDraft = null; },
      () => wrap.replaceWith(button()));
    return wrap;
  }

  function tagNodes(t, editable) {
    const nodes = (t.tags || []).map((name) => tagChip(t, name, editable));
    if (editable) nodes.push(tagAdder(t));
    return nodes.length ? h('span', { class: 'tag-cluster' }, nodes) : null;
  }

  const TAG_PHASE_COLOR = {
    new: 'var(--vscode-charts-purple, #b180d7)', backlog: 'var(--vscode-descriptionForeground, #8b8b8b)',
    inprogress: 'var(--vscode-charts-blue, #3794ff)', feedback: 'var(--vscode-charts-orange, #d18616)',
    review: 'var(--vscode-charts-yellow, #cca700)', done: 'var(--vscode-charts-green, #89d185)',
  };
  function openTagOverview(tag) {
    if (!board) return;
    const known = (board.tags || []).map((g) => g.name);
    const name = normTag(tag || '') || (known.includes(lastTag) ? lastTag : ((board.tagsInUse || [])[0] || known[0] || ''));
    if (!name) return;
    onlyPhase = null;
    overviewTag = name;
    lastTag = name;
    composerOpen = false;
    openId = null;
    saveState();
    render();
  }
  function closeTagOverview() {
    overviewTag = null;
    saveState();
    render();
  }

  function renderTagOverview() {
    const tag = overviewTag;
    const wrap = h('div', { class: 'tag-ov' });
    const pill = (name, big) => h('span', { class: 'tagpill ' + tagColorClass(tagColor(name)) + (big ? ' big' : '') }, name);
    wrap.append(h('div', { class: 'pane-title tag-ov-head' }, 'Tag overview', pill(tag, true),
      h('button', { class: 'btn-secondary tag-ov-close', type: 'button', 'aria-label': 'Close tag overview', title: 'Close tag overview', onclick: closeTagOverview }, 'Back to the board')));
    wrap.append(h('div', { class: 'pane-explainer' }, 'Every task carrying this tag, across all phases'));

    const picker = h('div', { class: 'tag-picker' });
    for (const g of board.tags || []) {
      const total = g.open + g.done;
      const pct = total ? Math.round(100 * g.done / total) : 0;
      picker.append(h('button', {
        class: 'tag-pick ' + tagColorClass(g.color) + (g.name === tag ? ' on' : ''), type: 'button',
        title: g.open + ' open · ' + g.done + ' done', 'aria-pressed': g.name === tag ? 'true' : 'false',
        onclick: () => openTagOverview(g.name),
      }, h('span', { class: 'tag-swatch-dot' }), g.name,
      h('span', { class: 'tag-mini' }, h('i', { style: { width: pct + '%' } })),
      h('span', { class: 'tag-pick-count' }, g.done + '/' + total)));
    }
    wrap.append(picker);

    const ov = (board.tagOverviews || {})[tag];
    if (!ov || !ov.total) {
      wrap.append(h('div', { class: 'muted-11' }, 'No task carries “' + tag + '” right now.'));
      return wrap;
    }
    const pct = Math.round(100 * ov.done / ov.total);
    const bar = h('div', { class: 'tag-bar' });
    const legend = h('div', { class: 'tag-legend' });
    for (const p of PHASE_META) {
      const n = (ov.phases[p.key] || []).length;
      if (n) bar.append(h('span', { title: p.label + ': ' + n, style: { width: (100 * n / ov.total) + '%', background: TAG_PHASE_COLOR[p.key] } }));
      legend.append(h('button', {
        class: 'tag-legend-item', type: 'button', title: 'Jump to the ' + p.label + ' group', disabled: n ? null : true,
        onclick: () => {
          tagGroups[p.key] = false;
          saveState();
          render();
          const el = document.getElementById('tag-group-' + p.key);
          if (el) el.scrollIntoView({ block: 'start' });
        },
      }, h('i', { style: { background: TAG_PHASE_COLOR[p.key] } }), p.label, h('b', {}, String(n))));
    }
    wrap.append(h('div', { class: 'tag-progress' },
      h('div', { class: 'tag-nums' },
        h('span', { class: 'tag-pct' }, pct + '%'),
        h('span', { class: 'muted-11' }, ov.done + ' of ' + ov.total + ' tasks done · ' + (ov.total - ov.done) + ' open')),
      bar, legend));

    for (const p of PHASE_META) {
      const rows = ov.phases[p.key] || [];
      if (!rows.length) continue;
      const folded = !!tagGroups[p.key];
      const group = h('div', { class: 'tag-group', id: 'tag-group-' + p.key });
      group.append(h('button', {
        class: 'tag-ghead', type: 'button', 'aria-expanded': folded ? 'false' : 'true', 'data-focus': 'group:' + p.key,
        onclick: () => { tagGroups[p.key] = !folded; saveState(); render(); },
      }, h('span', { class: 'tag-caret' }, folded ? '▸' : '▾'),
      h('span', { class: 'tag-status', style: { background: TAG_PHASE_COLOR[p.key] } }, p.label),
      h('span', { class: 'muted-11' }, String(rows.length))));
      if (!folded) {
        for (const r of rows) {
          group.append(h('button', {
            class: 'tag-row', type: 'button', title: 'Open ' + r.id,
            onclick: () => revealTask(r.id, p.key),
          },
          h('span', { class: 'tag-ring', style: { borderColor: TAG_PHASE_COLOR[p.key], background: p.key === 'done' ? TAG_PHASE_COLOR[p.key] : 'none' } }),
          h('span', { class: 'chip mono' }, r.id),
          r.isDraft ? h('span', { class: 'draft-badge' }, 'Draft') : null,
          h('span', { class: 'tag-row-title' }, r.title.replace(/^\[x\]\s*/, '')),
          (r.tags || []).map((g) => pill(g)),
          r.unanswered ? h('span', { class: 'qa-pending' }, r.unanswered + ' unanswered') : null,
          h('span', { class: 'chip tag-row-model' }, r.model)));
        }
      }
      wrap.append(group);
    }
    return wrap;
  }

  function idChip(id) {
    return h('button', {
      class: 'chip mono id', type: 'button', title: 'Copy ' + id, 'aria-label': 'Copy task id ' + id,
      onclick: (e) => {
        e.stopPropagation();
        navigator.clipboard.writeText(id).then(() => pushToast('info', 'Copied ' + id));
      },
    }, id);
  }

  function linkAnchor(url) {
    const label = prLabel(url);
    return h('a', { class: 'link', href: '#', onclick: (e) => { e.preventDefault(); e.stopPropagation(); post({ type: 'openLink', url }); } }, label + ' ', h('span', { class: 'codicon codicon-link-external' }));
  }
  function prLabel(url) {
    const m = String(url).match(/(\d+)(?:\/?$)/);
    if (/\/pull\/|\/pr\/|#/.test(url) && m) return '#' + m[1];
    if (m && url.length > 24) return '#' + m[1];
    return url.length > 28 ? url.slice(0, 26) + '…' : url;
  }

  function draftHeadline(t) {
    const raw = String(t.title || '').replace(/^DRAFT:\s*/, '');
    const paths = extractAttachments(raw, t.id).map((a) => a.path);
    return (paths.length ? stripAttachmentLinks(raw, paths) : raw).replace(/\s+/g, ' ').trim();
  }

  function renderDraft(t) {
    const u = getUi(t.id);
    let textEl;
    const draftView = () => h('button', { class: 'draft-text draft-text-btn', type: 'button', title: 'Click to edit',
      onclick: () => { u.editingDraft = true; u.draftText = t.title; u.draftNeedsFocus = true; render(); } }, t.title);
    if (u.editingDraft) {
      const ta = h('textarea', { class: 'field draft-edit', rows: '2', 'aria-label': 'Edit draft text' });
      ta.value = u.draftText != null ? u.draftText : t.title;
      autoGrow(ta);
      const commitDraft = () => {
        const val = canonAnswer(ta.value);
        u.editingDraft = false;
        u.draftText = null;
        commitPatch(t.id, 'title', val, t.title, t, 'title');
        render();
      };
      const saveBtn = h('button', {
        class: 'btn-sm primary field-save-btn', type: 'button',
        disabled: canonAnswer(ta.value) === t.title,
        title: 'Save (Cmd/Ctrl+S)', onclick: commitDraft,
      }, 'Save');
      ta.addEventListener('input', () => { u.draftText = ta.value; autoGrow(ta); saveBtn.disabled = canonAnswer(ta.value) === t.title; });
      ta.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') { exitFieldEdit(() => { u.editingDraft = false; u.draftText = null; }, textEl); return; }
        if (isSaveShortcut(e)) { e.preventDefault(); commitDraft(); return; }
        if (e.key === 'Enter') {
          if (e.isComposing) return;
          e.preventDefault();
          if (!e.shiftKey) commitDraft();
        }
      });
      wireSingleLinePaste(ta);
      textEl = h('div', { class: 'field-col' }, ta,
        h('div', { class: 'feedback-foot' }, saveBtn, h('span', { class: 'qa-hint single-line-hint' }, SINGLE_LINE_HINT)));
      if (u.draftNeedsFocus) { u.draftNeedsFocus = false; requestAnimationFrame(() => ta.focus()); }
      const draftEditor = textEl;
      registerCleanClose(draftEditor, () => canonAnswer(ta.value) === t.title,
        () => { u.editingDraft = false; u.draftText = null; },
        () => draftEditor.replaceWith(draftView()));
    } else {
      textEl = draftView();
    }
    const groomDefOpt = groomerDefaultOpt();
    const groomVal = groomerSelectValue(t.groomer, groomDefOpt);
    const groomSel = h('select', { class: 'model-select', 'aria-label': 'Groom with', 'data-field': 'groomer' });
    for (const opt of groomerOptions(groomDefOpt, groomVal)) {
      const o = h('option', { value: opt }, opt);
      if (opt === groomVal) o.selected = true;
      groomSel.append(o);
    }
    groomSel.addEventListener('change', (e) => commitSelect(t, 'groomer', normGroomerValue(e.target.value, groomDefOpt)));

    const workDefOpt = workerDefaultOpt();
    const workVal = t.model || workDefOpt;
    const workSel = h('select', { class: 'model-select', 'aria-label': 'Work with', 'data-field': 'model' });
    for (const opt of modelOptions(workDefOpt, workVal)) {
      const o = h('option', { value: opt }, opt);
      if (opt === workVal) o.selected = true;
      workSel.append(o);
    }
    workSel.addEventListener('change', (e) => commitSelect(t, 'model', normModelValue(e.target.value, workDefOpt)));

    const attachEl = renderAttachmentsArea(t);

    let descEl = null;
    if ((t.description || '').trim()) {
      const paths = extractAttachments(t.description, t.id).map((a) => a.path);
      const desc = paths.length ? stripAttachmentLinks(t.description, paths) : t.description;
      descEl = desc ? renderReadOnlySection(t, 'description', 'Description', desc) : null;
    }

    const card = h('div', { class: 'story draft' + (u.conflict ? ' conflict' : ''), 'data-task': t.id },
      t._flash ? h('div', { class: 'flash-overlay flash' }) : null,
      storyHead(t, promoteButton(t, null), deleteButton('Delete draft', () => post({ type: 'gate', taskId: t.id, action: 'delete' }))),
      h('div', { class: 'story-body' },
        textEl,
        h('div', { class: 'chips' },
          h('span', { class: 'draft-badge' }, 'Draft'),
          idChip(t.id),
          holdBadge(t),
          t.added ? h('span', { class: 'chip mono' }, 'added ' + t.added) : null,
          dependencyChips(t),
          tagNodes(t, true)),
        modelPicks(t, h('div', { class: 'card-selects' },
          h('span', { class: 'muted-11' }, 'Groom with'),
          groomSel,
          groomEffortSelect(t),
          h('span', { class: 'muted-11' }, 'Work with'),
          workSel,
          workEffortSelect(t),
          h('span', { class: 'muted-11' }, 'Review with'),
          reviewSelect(t),
          reviewEffortSelect(t))),
        t.questions.length || rescuedAnswers[t.id] ? renderQuestions(t) : null,
        renderFeedback(t),
        descEl,
        attachEl));
    wireAttachDropAndPaste(card, t.id);
    return card;
  }

  const ATTACH_MIME_EXT = {
    'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif',
    'image/webp': 'webp', 'image/bmp': 'bmp', 'image/svg+xml': 'svg',
  };
  function readAttachmentFile(file, cb) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      const comma = dataUrl.indexOf(',');
      if (comma < 0) return;
      const filename = file.name && file.name.trim() ? file.name : ('pasted-file.' + (ATTACH_MIME_EXT[file.type] || 'bin'));
      cb(filename, dataUrl.slice(comma + 1));
    };
    reader.readAsDataURL(file);
  }
  function attachFile(taskId, file) {
    readAttachmentFile(file, (filename, dataBase64) => {
      const reqId = 'a' + attachReqSeq++;
      pendingAttach[reqId] = (msg) => applyAttachedMirror(taskId, msg);
      post({ type: 'attach', reqId, taskId, filename, dataBase64 });
    });
  }
  function attachToFeedback(taskId, file) {
    const field = 'feedback';
    readAttachmentFile(file, (filename, dataBase64) => {
      const reqId = 'a' + attachReqSeq++;
      pendingAttach[reqId] = (msg) => linkIntoFeedback(taskId, '[' + msg.filename + '](' + msg.path + ')');
      post({ type: 'attach', reqId, taskId, filename, dataBase64, field });
    });
  }
  function linkIntoFeedback(taskId, link) {
    const u = getUi(taskId);
    const live = document.querySelector('[data-task="' + taskId + '"] textarea[data-field="feedback"]');
    if (u.feedbackOpen && live) {
      insertLinkAtCursor(live, link);
      u.feedbackDraft = live.value;
      keepRescuedFeedback(taskId, live.value);
      autoGrow(live);
      const liveSave = live.parentNode && live.parentNode.querySelector('.field-save-btn');
      if (liveSave) liveSave.disabled = live.value.trim().length === 0;
      return;
    }
    if (openId !== taskId || composerOpen) openStory(taskId);
    if (u.feedbackOpen) {
      const draft = u.feedbackDraft || '';
      u.feedbackDraft = draft + (draft && !/\s$/.test(draft) ? ' ' : '') + link;
      keepRescuedFeedback(taskId, u.feedbackDraft);
      u.feedbackNeedsFocus = true;
      unfoldSection(taskId, 'feedback');
      render();
      return;
    }
    openFeedbackComposer(u, -1, link);
  }
  function findIn(source, taskId) {
    if (!source) return null;
    for (const key in source.phases) for (const t of source.phases[key]) if (t.id === taskId) return t;
    return null;
  }
  function findBoardTask(taskId) { return findIn(board, taskId); }
  function applyAttachedMirror(taskId, msg) {
    const t = findBoardTask(taskId);
    if (!t) return;
    if (typeof msg.description !== 'string' && typeof msg.title !== 'string' && !Array.isArray(msg.feedback)) { scheduleRender(); return; }
    if (typeof msg.description === 'string') t.description = msg.description;
    if (typeof msg.title === 'string') t.title = msg.title;
    if (Array.isArray(msg.feedback)) t.feedback = msg.feedback;
    repaintCard(t);
  }
  function repaintCard(t) {
    const small = document.querySelector('[data-card="' + t.id + '"]');
    if (small) small.replaceWith(renderSmallCard(t));
    const old = document.querySelector('[data-task="' + t.id + '"]');
    if (!old) { if (!small) scheduleRender(); return; }
    const active = document.activeElement;
    let restore = null;
    if (active && (active.tagName === 'TEXTAREA' || active.tagName === 'SELECT') && old.contains(active)) {
      restore = {
        field: active.getAttribute('data-field') || (active.classList.contains('draft-edit') ? 'draft' : null),
        qindex: active.getAttribute('data-qindex'),
        start: active.selectionStart,
        end: active.selectionEnd,
      };
    }
    const fresh = t.isDraft ? renderDraft(t) : renderCard(t);
    old.replaceWith(fresh);
    if (!restore || !restore.field) return;
    const sel = restore.field === 'draft' ? 'textarea.draft-edit'
      : restore.qindex != null ? '[data-field="answer"][data-qindex="' + restore.qindex + '"]'
      : '[data-field="' + restore.field + '"]';
    const el = fresh.querySelector(sel);
    if (!el) return;
    el.focus();
    if (restore.start != null) { try { el.setSelectionRange(restore.start, restore.end); } catch (e) {  } }
  }
  function reorderable(key) {
    return (key === 'new' || key === 'backlog') && !isFiltered() && phaseList(key).length > 1;
  }
  function dragHandle(t) {
    if (!reorderable(t.phase) || peersOf(t).length < 2) return null;
    return h('button', {
      class: 'drag-handle codicon codicon-gripper', type: 'button', draggable: 'true', 'data-focus': 'grip:' + t.id,
      title: 'Drag, or press the up and down arrow keys, to change the order. The loops take the top story first.',
      'aria-label': 'Move ' + plainTitle(t) + '. The up and down arrow keys work too.',
      ondragstart: (e) => {
        const card = e.currentTarget.closest('.card');
        reorderDrag = { taskId: t.id, phase: t.phase, group: groupOf(t) };
        e.dataTransfer.setData(REORDER_TYPE, t.id);
        e.dataTransfer.effectAllowed = 'move';
        if (card) { e.dataTransfer.setDragImage(card, 12, 12); card.classList.add('dragging'); }
      },
      ondragend: (e) => {
        reorderDrag = null;
        const card = e.currentTarget.closest('.card');
        if (card) card.classList.remove('dragging');
        showDropLine(document, undefined);
      },
      onkeydown: (e) => {
        if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
        e.preventDefault();
        postReorder(t.id, t.phase, groupOf(t), keyAnchor(peersOf(t).map((x) => x.id), t.id, e.key));
      },
    });
  }
  function postReorder(taskId, phase, group, anchor) {
    if (anchor === undefined || gateInFlight) return;
    let beforeId = anchor;
    if (anchor === null) {
      const others = phaseList(phase).filter((x) => x.id !== taskId);
      const next = others[others.map(groupOf).lastIndexOf(group) + 1];
      beforeId = next ? next.id : null;
    }
    gateInFlight = true;
    post({ type: 'reorder', taskId, phase, beforeId });
  }
  function keyAnchor(ids, id, key) {
    const at = ids.indexOf(id);
    if (key === 'ArrowUp') return at > 0 ? ids[at - 1] : undefined;
    if (at < 0 || at === ids.length - 1) return undefined;
    return at + 2 < ids.length ? ids[at + 2] : null;
  }
  function showDropLine(root, anchor) {
    for (const c of root.querySelectorAll('.drop-before, .drop-after')) c.classList.remove('drop-before', 'drop-after');
    if (anchor === undefined || root === document) return;
    const cards = Array.from(root.children).filter((c) => c.dataset && c.dataset.card);
    const target = anchor === null ? cards[cards.length - 1] : cards.find((c) => c.dataset.card === anchor);
    if (target) target.classList.add(anchor === null ? 'drop-after' : 'drop-before');
  }
  function wirePhaseDrop(column, phase) {
    const foreign = (e) => !!reorderDrag && reorderDrag.phase !== phase && isReorderDrag(e.dataTransfer);
    column.addEventListener('dragover', (e) => { if (foreign(e)) e.preventDefault(); });
    column.addEventListener('drop', (e) => {
      if (!foreign(e)) return;
      e.preventDefault();
      reorderDrag = null;
      pushToast('info', 'Phases change with Promote, Approve or Demote, not by dragging.');
    });
  }
  function wireReorderDrop(list, phase, group) {
    const mine = (e) => !!reorderDrag && reorderDrag.phase === phase && reorderDrag.group === group && isReorderDrag(e.dataTransfer);
    const anchorAt = (y) => {
      const cards = Array.from(list.children).filter((c) => c.dataset && c.dataset.card);
      const mids = cards.map((c) => { const r = c.getBoundingClientRect(); return r.top + r.height / 2; });
      return reorderAnchor(cards.map((c) => c.dataset.card), mids, reorderDrag.taskId, y);
    };
    list.addEventListener('dragover', (e) => {
      if (!mine(e)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      showDropLine(list, anchorAt(e.clientY));
    });
    list.addEventListener('dragleave', (e) => {
      if (!list.contains(e.relatedTarget)) showDropLine(list, undefined);
    });
    list.addEventListener('drop', (e) => {
      if (!mine(e)) return;
      e.preventDefault();
      showDropLine(list, undefined);
      const beforeId = anchorAt(e.clientY);
      const drag = reorderDrag;
      reorderDrag = null;
      postReorder(drag.taskId, drag.phase, drag.group, beforeId);
    });
  }
  function wireAttachDropAndPaste(card, taskId, onFile) {
    const take = onFile || ((file) => attachFile(taskId, file));
    card.addEventListener('dragover', (e) => { if (isReorderDrag(e.dataTransfer)) return; e.preventDefault(); card.classList.add('drag-over'); });
    card.addEventListener('dragleave', () => card.classList.remove('drag-over'));
    card.addEventListener('drop', (e) => {
      if (isReorderDrag(e.dataTransfer)) return;
      e.preventDefault();
      card.classList.remove('drag-over');
      const files = e.dataTransfer && e.dataTransfer.files;
      if (files && files.length) take(files[0]);
    });
    card.addEventListener('paste', (e) => {
      const items = e.clipboardData && e.clipboardData.items;
      if (!items) return;
      for (const item of items) {
        if (item.kind === 'file') {
          const file = item.getAsFile();
          if (file) { e.preventDefault(); take(file); }
          break;
        }
      }
    });
  }

  let attachReqSeq = 1;
  const pendingAttach = {};
  function insertLinkAtCursor(ta, link) {
    const v = ta.value;
    const start = ta.selectionStart != null ? ta.selectionStart : v.length;
    const end = ta.selectionEnd != null ? ta.selectionEnd : start;
    const before = v.slice(0, start);
    const after = v.slice(end);
    const pre = before && !/\s$/.test(before) ? ' ' : '';
    const post = after && !/^\s/.test(after) ? ' ' : '';
    ta.value = before + pre + link + post + after;
    const caret = before.length + pre.length + link.length;
    ta.setSelectionRange(caret, caret);
  }
  function wireSingleLinePaste(ta) {
    ta.addEventListener('paste', (e) => {
      const cd = e.clipboardData;
      if (!cd) return;
      if (Array.from(cd.items || []).some((item) => item.kind === 'file')) return;
      const text = cd.getData('text/plain');
      if (!/[\r\n]/.test(text)) return;
      e.preventDefault();
      ta.setRangeText(text.replace(/\s*[\r\n]+\s*/g, ' '), ta.selectionStart, ta.selectionEnd, 'end');
      ta.dispatchEvent(new Event('input'));
    });
  }
  function wireFieldAttach(el, taskId, field, questionIndex, onStaged) {
    const stage = (file) => {
      readAttachmentFile(file, (filename, dataBase64) => {
        const reqId = 'a' + attachReqSeq++;
        pendingAttach[reqId] = (msg) => onStaged(msg.path, msg.filename);
        post({ type: 'attach', reqId, taskId, filename, dataBase64, field, questionIndex });
      });
    };
    el.addEventListener('drop', (e) => {
      if (isReorderDrag(e.dataTransfer)) return;
      const files = e.dataTransfer && e.dataTransfer.files;
      if (files && files.length) { e.preventDefault(); e.stopPropagation(); stage(files[0]); }
    });
    el.addEventListener('paste', (e) => {
      const items = e.clipboardData && e.clipboardData.items;
      if (!items) return;
      for (const item of items) {
        if (item.kind === 'file') {
          const file = item.getAsFile();
          if (file) { e.preventDefault(); e.stopPropagation(); stage(file); }
          break;
        }
      }
    });
    return stage;
  }

  function maskCodeRegions(text) {
    const blank = (s) => s.replace(/[^\n]/g, ' ');
    let fence = null;
    return String(text || '').split('\n').map((line) => {
      const f = /^[ \t]*(`{3,}|~{3,})/.exec(line);
      if (fence) {
        if (f && f[1][0] === fence[0] && f[1].length >= fence.length) fence = null;
        return blank(line);
      }
      if (f) { fence = f[1]; return blank(line); }
      return line.replace(/(`+)[^\n]*?\1/g, blank);
    }).join('\n');
  }
  function isOwnedAttachment(path, ownerId) {
    const prefix = '.loopboard/cache/' + ownerId + '/';
    const name = ownerId && path.startsWith(prefix) ? path.slice(prefix.length) : '';
    return !!name && !name.includes('/') && !name.includes('\\') && !name.includes('..');
  }
  function extractAttachments(description, ownerId) {
    const items = [];
    const re = /\[([^\]]+)\]\((\.loopboard\/cache\/[^)\s]+)\)/g;
    let m;
    while ((m = re.exec(maskCodeRegions(description))) !== null) {
      if (isOwnedAttachment(m[2], ownerId)) items.push({ label: m[2].split('/').pop(), path: m[2] });
    }
    return items;
  }
  function detachAttachment(taskId, path) {
    const reqId = 'a' + attachReqSeq++;
    pendingAttach[reqId] = (msg) => applyAttachedMirror(taskId, msg);
    post({ type: 'detach', reqId, taskId, path });
  }
  function attachmentChip(item, onRemove, clickable) {
    const ext = (item.label.split('.').pop() || '').toUpperCase();
    const nameEl = clickable === false
      ? h('span', { class: 'qa-attachment-name is-pending' }, item.label)
      : h('a', {
          class: 'qa-attachment-name', href: '#', 'data-mdlink': item.path,
          onclick: (e) => { e.preventDefault(); e.stopPropagation(); post({ type: 'openLink', url: item.path }); },
        }, item.label);
    return h('div', { class: 'qa-attachment' },
      h('span', { class: 'qa-attachment-ext' }, ext || '?'),
      nameEl,
      typeof onRemove === 'function' ? h('button', {
        class: 'icon-btn qa-attachment-remove', type: 'button', 'aria-label': 'Remove attachment', title: 'Remove attachment',
        onclick: (e) => { e.stopPropagation(); onRemove(); },
      }, icon(SVG.x)) : null);
  }
  function renderAttachmentsArea(t) {
    const items = extractAttachments(t.isDraft ? (t.title || '') + '\n' + (t.description || '') : t.description, t.id);
    if (!items.length) return null;
    const folded = isSectionCollapsed(t.id, 'attachments');
    return h('div', { class: 'attachments-wrap' },
      countedHead(t.id, 'attachments', 'Attachments', items.length + (items.length === 1 ? ' file' : ' files'), folded ? items.map((it) => it.label).join(', ') : ''),
      folded ? null : h('div', { class: 'qa-attachments' }, items.map((it) => attachmentChip(it, t.isDraft ? () => detachAttachment(t.id, it.path) : null))));
  }
  function renderFieldAttachmentsArea(text, commit, ownerId) {
    const items = extractAttachments(text, ownerId);
    if (!items.length) return null;
    return h('div', { class: 'qa-attachments' }, items.map((it) => attachmentChip(it, () => {
      commit(String(text || '').split('[' + it.label + '](' + it.path + ')').join('').replace(/[ \t]{2,}/g, ' ').trim());
    })));
  }

  function renderCard(t) {
    const u = getUi(t.id);
    const variant = t.phase;
    const card = h('div', { class: 'story' + (u.conflict ? ' conflict' : '') + (u.acting ? ' acting' : ''), 'data-task': t.id });
    if (t._flash) card.append(h('div', { class: 'flash-overlay flash' }));
    const body = h('div', { class: 'story-body' });

    const titleWrap = h('div', { class: 'card-title-wrap' });
    const titleView = () => h('button', { class: 'card-title', type: 'button', onclick: () => { u.editingTitle = true; u.titleDraft = t.title; u.titleNeedsFocus = true; render(); } }, t.title);
    if (u.editingTitle) {
      const input = h('input', { class: 'card-title-input', type: 'text', 'aria-label': 'Title', 'data-field': 'title' });
      input.value = u.titleDraft != null ? u.titleDraft : t.title;
      const commitTitle = () => {
        const val = input.value.trim();
        u.editingTitle = false;
        u.titleDraft = null;
        commitPatch(t.id, 'title', val, t.title, t, 'title');
        render();
      };
      const saveBtn = h('button', {
        class: 'btn-sm primary field-save-btn', type: 'button',
        disabled: input.value.trim() === t.title,
        title: 'Save (Cmd/Ctrl+S)', 'aria-label': 'Save title', onclick: commitTitle,
      }, 'Save');
      input.addEventListener('input', (e) => { u.titleDraft = e.target.value; saveBtn.disabled = e.target.value.trim() === t.title; });
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') { exitFieldEdit(() => { u.editingTitle = false; u.titleDraft = null; }, titleWrap); return; }
        if (isSaveShortcut(e)) { e.preventDefault(); commitTitle(); }
      });
      const titleRow = h('div', { class: 'field-row' }, input, saveBtn);
      titleWrap.append(titleRow);
      if (u.titleNeedsFocus) { u.titleNeedsFocus = false; requestAnimationFrame(() => input.focus()); }
      registerCleanClose(titleRow, () => input.value.trim() === t.title,
        () => { u.editingTitle = false; u.titleDraft = null; },
        () => titleWrap.replaceChildren(titleView()));
    } else {
      titleWrap.append(titleView());
    }
    body.append(titleWrap);

    const workDefOpt = workerDefaultOpt();
    const workVal = t.model || workDefOpt;
    const workSel = h('select', { class: 'model-select', 'aria-label': 'Work with', 'data-field': 'model' });
    for (const opt of modelOptions(workDefOpt, workVal)) {
      const o = h('option', { value: opt }, opt);
      if (opt === workVal) o.selected = true;
      workSel.append(o);
    }
    workSel.addEventListener('change', (e) => commitSelect(t, 'model', normModelValue(e.target.value, workDefOpt)));
    const groomDefOpt = groomerDefaultOpt();
    const groomVal = groomerSelectValue(t.groomer, groomDefOpt);
    const groomSel = h('select', { class: 'model-select', 'aria-label': 'Groom with', 'data-field': 'groomer' });
    for (const opt of groomerOptions(groomDefOpt, groomVal)) {
      const o = h('option', { value: opt }, opt);
      if (opt === groomVal) o.selected = true;
      groomSel.append(o);
    }
    groomSel.addEventListener('change', (e) => commitSelect(t, 'groomer', normGroomerValue(e.target.value, groomDefOpt)));
    const selectsRow = h('div', { class: 'card-selects' },
      h('span', { class: 'muted-11' }, 'Groom with'),
      groomSel,
      groomEffortSelect(t),
      h('span', { class: 'muted-11' }, 'Work with'),
      workSel,
      workEffortSelect(t),
      h('span', { class: 'muted-11' }, 'Review with'),
      reviewSelect(t),
      reviewEffortSelect(t));
    let action = null;
    if (variant === 'new') action = promoteButton(t, () => commitGate(t, 'promote', t.questions.length === 0));
    if (variant === 'backlog') {
      action = demoteButton(t, 'primary');
    }
    if (variant === 'review') {
      action = approveButton(t);
    }
    card.append(storyHead(t, action, deleteButton('Delete task', () => post({ type: 'gate', taskId: t.id, action: 'delete' }))), body);
    wireAttachDropAndPaste(card, t.id, (file) => attachToFeedback(t.id, file));

    body.append(renderChips(t));

    if (u.acting) body.append(h('div', { class: 'working' }, h('span', { class: 'loop-dot on pulse' }), 'working…'));

    if (!t.hasDetailFile) {
      body.append(h('div', { class: 'muted-11', style: { marginTop: '6px' } }, 'No detail file yet: tasks/' + t.id + '.md is created on the first edit.'));
    }

    if (t.unparsedLines) {
      const btn = h('button', { class: 'chip button', type: 'button', 'aria-expanded': u.unparsedOpen ? 'true' : 'false', 'data-focus': 'unparsed:' + t.id, onclick: () => { u.unparsedOpen = !u.unparsedOpen; render(); } },
        t.unparsedLines.length + ' unparsed line' + (t.unparsedLines.length === 1 ? '' : 's'), icon(SVG.chevron));
      const chipRow = card.querySelector('.chips');
      chipRow.insertBefore(btn, chipRow.querySelector('.tag-cluster'));
      if (u.unparsedOpen) {
        body.append(h('div', { class: 'unparsed-box' },
          h('div', { class: 'unparsed-text' }, t.unparsedLines.join('\n')),
          h('div', { class: 'unparsed-help' }, 'Kept verbatim in TODO.md. Edit the file directly to fix them.')));
      }
    }

    if (variant === 'inprogress') {
      body.append(h('div', { class: 'working' }, h('span', { class: 'loop-dot on pulse' }), 'Worker is on it · last activity today'));
    }

    body.append(modelPicks(t, selectsRow));
    if (variant === 'feedback' || (variant === 'new' && ((t.questions && t.questions.length) || rescuedAnswers[t.id]))) body.append(renderQuestions(t));
    body.append(renderFeedback(t));

    const reviewEl = variant === 'review' ? renderReview(t) : null;
    if (reviewEl) body.append(reviewEl);

    for (const [name, label] of STORY_SECTIONS) {
      if ((t[name] || '').trim()) body.append(renderReadOnlySection(t, name, label, t[name]));
      else body.append(missingSection(label));
    }

    const attArea = renderAttachmentsArea(t);
    if (attArea) body.append(attArea);

    return card;
  }

  function isRepeatedPress() {
    const now = Date.now();
    const repeated = now - lastGatePress < DOUBLE_PRESS_MS;
    lastGatePress = now;
    return repeated;
  }
  function releaseRefresh() {
    if (isEditing()) document.activeElement.blur();
    if (hasBoardSelection()) document.getSelection().removeAllRanges();
  }
  function commitGate(t, action, acting) {
    if (isRepeatedPress()) return;
    releaseRefresh();
    if (gateInFlight) return;
    gateInFlight = true;
    if (acting) {
      getUi(t.id).acting = true;
      document.querySelectorAll('[data-task="' + t.id + '"], [data-card="' + t.id + '"]').forEach((el) => el.classList.add('acting'));
    }
    post({ type: 'gate', taskId: t.id, action });
  }

  function demoteButton(t, look) {
    return h('button', {
      class: 'btn-sm ' + look + ' demote-btn', type: 'button',
      'aria-label': 'Demote to New', title: 'Demote to New',
      onclick: () => commitGate(t, 'demote', true),
    }, icon(SVG.undo), 'Demote');
  }
  function approveButton(t) {
    return makeGateButton({
      class: 'btn-sm primary approve-btn', type: 'button',
      'aria-label': 'Approve: accept and archive to DONE.md', title: 'Approve: accept and archive to DONE.md',
    }, () => commitGate(t, 'accept', true), icon(SVG.check), 'Approve');
  }

  function modelsSummary(r) {
    const pick = (value, fallback, effort, fallbackEffort) => (value || fallback || 'opus') + ' ' + (effort || fallbackEffort || 'medium');
    return [
      'Groom ' + (r.groomer === GROOMER_HOLD ? 'on hold' : pick(r.groomer, board.defaultGroomerModel, r.groomerEffort, board.defaultGroomerEffort)),
      'Work ' + pick(r.model, board.defaultWorkerModel, r.effort, board.defaultWorkerEffort),
      'Review ' + (reviewsNothing(r.reviewer) ? NO_REVIEW : pick(r.reviewer, board.defaultReviewerModel, r.reviewerEffort, board.defaultReviewerEffort)),
    ].join(' · ');
  }
  function modelsBox(picks, open, focusKey, toggle, row) {
    return h('div', { class: 'model-picks' },
      h('button', {
        class: 'desc-head model-picks-btn', type: 'button', 'aria-expanded': open ? 'true' : 'false', 'data-focus': focusKey,
        title: 'Model and effort for planning, building and reviewing this story', onclick: toggle,
      }, h('span', { class: 'head-mark' }, icon(SVG.chevron)), h('span', { class: 'section-title' }, 'Models'), h('span', { class: 'desc-preview' }, modelsSummary(picks))),
      open ? row : null);
  }
  function modelPicks(t, row) {
    return modelsBox(t, !isSectionCollapsed(t.id, 'models'), 'models:' + t.id, () => toggleSection(t.id, 'models'), row);
  }

  function holdBadge(t) {
    if (t.groomer !== GROOMER_HOLD || (t.phase !== 'new' && t.phase !== 'feedback' && !t.isDraft)) return null;
    const el = h('span', { class: 'qa-pending' }, 'on hold — not groomed');
    el.title = 'No groomer: loops skip this story entirely. Pick a groomer to take it off hold.';
    return el;
  }

  function summarizeQuestions(answers, phase) {
    const given = answers.map((a) => String(a == null ? '' : a).trim().length > 0);
    const total = given.length;
    const answered = given.filter(Boolean).length;
    return {
      given,
      answered,
      total,
      waiting: answered < total,
      regroomPending: (phase === 'new' || phase === 'feedback') && total > 0 && answered === total,
      label: answered + ' / ' + total + ' answered',
    };
  }
  function effectiveAnswer(t, j) {
    const held = heldAnswer(t.id, j);
    return held != null ? held : t.questions[j].answer;
  }
  function questionStatus(t) {
    const s = summarizeQuestions(t.questions.map((q, j) => effectiveAnswer(t, j)), t.phase);
    return { ...s, regroomPending: s.regroomPending && !isHeld(t) };
  }
  const REGROOM_TIP = 'Answers not folded into the story yet — the groomer loop still owes this a pass.';
  function questionWaitTip(t) {
    if (isHeld(t)) return 'On hold: the answers are folded into the story after you pick a groomer. They are held on the board until every question is answered.';
    return t.phase === 'new'
      ? 'The groomer waits until every question is answered — answers are held on the board and written to the index only when all ' + t.questions.length + ' are filled.'
      : 'The groomer folds the answers into the story once every question is answered, then the task returns to Backlog. Answers are held on the board until then.';
  }
  function questionChip(t) {
    if (t.isDraft || !t.questions || !t.questions.length) return null;
    if (t.phase !== 'feedback' && t.phase !== 'new') return null;
    const s = questionStatus(t);
    if (s.regroomPending) return h('span', { class: 'qa-pending', 'data-qchip': '1', title: REGROOM_TIP }, 're-groom pending');
    if (s.waiting) return h('span', { class: 'qa-pending', 'data-qchip': '1', title: questionWaitTip(t) }, s.label);
    return h('span', { class: 'chip', 'data-qchip': '1' }, s.label);
  }

  function dependencyState(dep, phases, colors) {
    if (dep.phase === 'done') return { label: 'Done', color: null, icon: 'check', unmet: false };
    const meta = phases.find((p) => p.key === dep.phase);
    if (!meta) return { label: 'not found', color: null, icon: 'warning', unmet: true };
    return { label: dep.draft ? 'Draft' : meta.label, color: colors[meta.key], icon: null, unmet: true };
  }

  function dependencyChips(t) {
    return (t.dependsOn || []).map((dep) => {
      const state = dependencyState(dep, PHASE_META, TAG_PHASE_COLOR);
      const tip = 'Open ' + dep.id + ' (' + state.label + ')';
      return h('button', {
        class: 'chip dep' + (state.unmet ? ' unmet' : ''), type: 'button', title: tip, 'aria-label': tip,
        onclick: () => {
          if (!dep.phase) { pushToast('warning', dep.id + ' not found'); return; }
          focusNext = 'panel:close';
          revealTask(dep.id, dep.phase);
        },
      }, 'depends on ' + dep.id + ' ',
      state.icon ? h('span', { class: 'codicon codicon-' + state.icon }) : null,
      state.color ? h('span', { class: 'tag-status', style: { background: state.color } }, state.label) : null,
      state.icon === 'warning' ? ' ' + state.label : null);
    });
  }

  function renderChips(t) {
    const chips = h('div', { class: 'chips' });
    chips.append(idChip(t.id));
    const qChip = questionChip(t);
    if (qChip) chips.append(qChip);
    const hold = holdBadge(t);
    if (hold) chips.append(hold);
    if (t.added) chips.append(h('span', { class: 'chip mono' }, 'added ' + t.added));
    if (t.started) chips.append(h('span', { class: 'chip mono' }, 'started ' + t.started));
    if (t.worklog && t.worklog.length) {
      chips.append(h('span', { class: 'chip mono help', title: t.worklog.join(', ') }, t.worklog.length + ' active day' + (t.worklog.length === 1 ? '' : 's')));
    }
    for (const link of t.links || []) chips.append(linkAnchor(link));
    chips.append(...dependencyChips(t));
    const tags = tagNodes(t, true);
    if (tags) chips.append(tags);
    return chips;
  }


  function sectionToggle(taskId, name, label) {
    const folded = isSectionCollapsed(taskId, name);
    const verb = folded ? 'Expand ' : 'Collapse ';
    return h('button', {
      class: 'icon-btn collapse-toggle', type: 'button',
      'aria-expanded': folded ? 'false' : 'true',
      'aria-label': verb + label, title: verb + label, 'data-focus': 'fold:' + taskId + ':' + name,
      onclick: () => toggleSection(taskId, name),
    }, icon(SVG.chevron));
  }

  function countedHead(taskId, name, label, count, preview) {
    return h('div', { class: 'desc-head' },
      sectionToggle(taskId, name, label.toLowerCase()),
      h('div', { class: 'section-title' }, label),
      count ? h('span', { class: 'qa-count' }, count) : null,
      preview ? h('div', { class: 'desc-preview', title: preview }, preview) : null);
  }

  function descPreview(text) {
    for (const raw of String(text || '').split('\n')) {
      if (/^\s*```/.test(raw)) continue;
      const line = raw
        .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/^\s*>+\s*/, '')
        .replace(/^\s*#{1,6}\s+/, '')
        .replace(/^\s*[-*+]\s+/, '')
        .replace(/^\s*\d+[.)]\s+/, '')
        .replace(/^\s*[-=*_]{3,}\s*$/, '')
        .replace(/[*_`~]/g, '')
        .trim();
      if (line) return line;
    }
    return '';
  }

  const STORY_SECTIONS = [['problem', 'Problem'], ['description', 'Description'], ['goals', 'Goals'], ['approach', 'Approach']];

  function missingSection(label) {
    return h('div', { class: 'desc-wrap missing' },
      h('div', { class: 'desc-head' }, h('div', { class: 'section-title' }, label), h('div', { class: 'desc-preview' }, 'Not written yet')));
  }
  function renderReadOnlySection(t, name, label, text) {
    const wrap = h('div', { class: 'desc-wrap' });
    const folded = isSectionCollapsed(t.id, name);
    const head = h('div', { class: 'desc-head' },
      sectionToggle(t.id, name, label.toLowerCase()),
      h('div', { class: 'section-title' }, label));
    if (folded) {
      const preview = descPreview(text);
      if (preview) head.append(h('div', { class: 'desc-preview', title: preview }, preview));
      wrap.append(head);
      return wrap;
    }
    const body = h('div', { class: 'done-detail-text', html: mdToHtml(text) });
    body.querySelectorAll('a[data-mdlink]').forEach((a) => {
      a.addEventListener('click', (e) => { e.preventDefault(); post({ type: 'openLink', url: a.getAttribute('data-mdlink') }); });
    });
    wrap.append(head, body);
    return wrap;
  }

  function renderQuestions(t) {
    const u = getUi(t.id);
    if (!u.answerDrafts) u.answerDrafts = {};
    if (!u.qaEditOpen) u.qaEditOpen = {};
    const isNew = t.phase === 'new';
    const onHold = t.groomer === GROOMER_HOLD && (isNew || t.phase === 'feedback');
    const panel = h('div', { class: 'qa-panel' });
    const head = h('div', { class: 'qa-head' });
    const list = h('div', { class: 'qa-list' });
    const qFolded = isSectionCollapsed(t.id, 'questions');
    panel.append(head);
    if (!qFolded) panel.append(list);

    const answerAt = (j) => effectiveAnswer(t, j);
    const isGiven = (j) => questionStatus(t).given[j];
    const isHeld = (j) => heldAnswer(t.id, j) != null;
    const countEl = h('span', { class: 'qa-count' }, '');
    const meterSegs = [];
    const meter = h('div', { class: 'qa-meter', title: 'Progress' });
    t.questions.forEach((q, j) => {
      const seg = h('span', { class: isGiven(j) ? 'is-answered' : '' });
      meterSegs.push(seg);
      meter.append(seg);
    });
    const pendingEl = h('span', { class: 'qa-pending' }, 're-groom pending');
    pendingEl.title = REGROOM_TIP;
    const WAIT_TIP = questionWaitTip(t);
    const updateHead = () => {
      const s = questionStatus(t);
      countEl.textContent = s.label;
      meterSegs.forEach((seg, i) => seg.classList.toggle('is-answered', s.given[i]));
      pendingEl.hidden = !s.regroomPending;
      countEl.title = s.waiting ? WAIT_TIP : '';
      meter.title = s.waiting ? WAIT_TIP : 'Progress';
      refreshCardStatus(t);
      const card = panel.closest('.story');
      const oldChip = card && card.querySelector('.chips [data-qchip]');
      const newChip = oldChip && questionChip(t);
      if (newChip) oldChip.replaceWith(newChip);
    };
    updateHead();
    const headRight = h('div', { class: 'qa-head-right' }, meter);
    head.append(
      h('div', { class: 'qa-head-left' },
        sectionToggle(t.id, 'questions', 'questions'),
        h('span', { class: 'qa-title' }, 'Open questions'), countEl, pendingEl),
      headRight,
    );

    const commits = [];
    let updateSaveAll = () => {};
    if (t.questions.length > 1 && !qFolded) {
      const saveAllBtn = h('button', {
        class: 'qa-btn is-secondary', type: 'button',
        disabled: true,
        title: 'Save every question whose answer changed',
        onclick: () => { commits.filter((c) => c.isDirty()).forEach((c) => c.stage()); maybeFlush(); updateSaveAll(); },
      }, 'Save All');
      updateSaveAll = function () { saveAllBtn.disabled = commits.filter((c) => c.isDirty()).length < 1; };
      headRight.append(saveAllBtn);
    }

    const flushAnswers = (raw) => {
      const values = raw.map(canonAnswer);
      const base = t.questions.map((q) => q.answer).join('\n');
      const value = values.join('\n');
      if (value !== base) sendPatch(t.id, 'answers', value, base);
      else clearHeldFor(t.id);
      const written = t.questions.map((q, j) => values[j] !== q.answer);
      t.questions.forEach((q, j) => { q.answer = values[j]; q.answered = values[j].trim().length > 0; });
      const u2 = getUi(t.id);
      written.forEach((w, j) => { if (w) { delete u2.answerDrafts[j]; delete u2.qaEditOpen[j]; } });
      render();
    };

    const maybeFlush = () => {
      const values = t.questions.map((q2, j) => answerAt(j));
      if (values.every((v) => v.trim().length > 0)) flushAnswers(values);
    };

    t.questions.forEach((q, i) => {
      const item = h('div', { class: 'qa-item' + (isGiven(i) ? ' is-answered' : '') + (isHeld(i) ? ' is-held' : '') });
      const rail = h('div', { class: 'qa-rail' });
      const body = h('div', { class: 'qa-body' });
      item.append(rail, body);

      const qText = h('div', { class: 'qa-q', html: mdToHtml(q.text) });
      qText.querySelectorAll('a[data-mdlink]').forEach((a) => {
        a.addEventListener('click', (e) => { e.preventDefault(); post({ type: 'openLink', url: a.getAttribute('data-mdlink') }); });
      });
      const qLine = h('div', { class: 'qa-q-line' }, qText);
      body.append(qLine);

      const editor = h('div', { class: 'qa-editor' });
      const ta = h('textarea', { class: 'field qa-input', 'data-field': 'answer', 'data-qindex': String(i), rows: '2', placeholder: onHold
        ? 'Type your answer. On hold: it is folded into the story after you pick a groomer.'
        : isNew
        ? 'Type your answer — it guides how this story is groomed and executed.'
        : 'Type your answer. The groomer folds the answers into the story once all are answered, then the task returns to Backlog.' });
      ta.value = u.answerDrafts[i] != null ? u.answerDrafts[i] : answerAt(i);
      autoGrow(ta);
      if (u.qaFocus === i) { u.qaFocus = undefined; requestAnimationFrame(() => ta.focus()); }

      const summaryText = h('span', { class: 'qa-answer-text' }, answerAt(i));
      const heldTag = h('span', { class: 'qa-held-tag', title: WAIT_TIP }, 'held');
      heldTag.hidden = !isHeld(i);
      const summary = h('div', { class: 'qa-answer' }, h('span', { class: 'qa-answer-check codicon codicon-check' }), summaryText, heldTag);

      const editBtn = h('button', { class: 'qa-link-btn', type: 'button' }, 'edit');
      const posMarker = h('span', { class: 'qa-pos' }, (i + 1) + ' of ' + t.questions.length);
      qLine.append(isGiven(i) ? editBtn : posMarker);

      const setCollapsed = (collapsed) => {
        summary.style.display = collapsed ? '' : 'none';
        editor.style.display = collapsed ? 'none' : '';
        editBtn.textContent = collapsed ? 'edit' : 'cancel';
      };
      editBtn.addEventListener('click', () => { u.qaEditOpen[i] = !u.qaEditOpen[i]; setCollapsed(!u.qaEditOpen[i]); });

      const attachWrap = h('div', {});
      const refreshAnswerAttachments = (val) => {
        attachWrap.replaceChildren();
        const area = renderFieldAttachmentsArea(val, (newVal) => { ta.value = newVal; commitAnswer(); }, t.id);
        if (area) attachWrap.append(area);
      };
      const stageRow = () => {
        const val = canonAnswer(ta.value);
        ta.value = val;
        delete u.answerDrafts[i];
        saveBtn.disabled = true;
        const isRetraction = val.length === 0 && q.answer.trim().length > 0;
        if (isRetraction) {
          dropHeld(t.id, i);
          commitPatch(t.id, 'answer', val, q.answer, q, 'answer', i);
        } else if (val.length === 0) {
          dropHeld(t.id, i);
        } else {
          holdAnswer(t.id, i, q.text, val);
        }
        // Targeted in-place update (no render()): a full repaint here would destroy the
        // still-focused textarea/caret, which is exactly what the isEditing()/pendingBoard
        // deferral exists to prevent — see t-2b96.
        const given = val.trim().length > 0;
        const wasGiven = qLine.contains(editBtn);
        if (given !== wasGiven) {
          item.classList.toggle('is-answered', given);
          if (given) qLine.replaceChild(editBtn, posMarker);
          else qLine.replaceChild(posMarker, editBtn);
        }
        updateHead();
        item.classList.toggle('is-held', given);
        heldTag.hidden = !given;
        summaryText.textContent = val;
        u.qaEditOpen[i] = false;
        setCollapsed(given);
        updateSaveAll();
        refreshAnswerAttachments(val);
      };
      const commitAnswer = () => { stageRow(); maybeFlush(); };
      const saveBtn = h('button', {
        class: 'qa-btn', type: 'button',
        disabled: ta.value === answerAt(i),
        title: 'Save (Cmd/Ctrl+S)', onclick: commitAnswer,
      }, 'Save');
      ta.addEventListener('input', () => { u.answerDrafts[i] = ta.value; autoGrow(ta); saveBtn.disabled = ta.value === answerAt(i); updateSaveAll(); });
      ta.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
          ta.value = answerAt(i);
          delete u.answerDrafts[i];
          autoGrow(ta);
          saveBtn.disabled = true;
          updateSaveAll();
          ta.blur();
          if (isGiven(i)) { u.qaEditOpen[i] = false; setCollapsed(true); }
          return;
        }
        if (isSaveShortcut(e)) { e.preventDefault(); commitAnswer(); return; }
        if (e.key === 'Enter') {
          if (e.isComposing) return;
          e.preventDefault();
          if (!e.shiftKey) commitAnswer();
        }
      });
      wireSingleLinePaste(ta);
      const stageAnswer = wireFieldAttach(ta, t.id, 'answer', i, (path, filename) => {
        insertLinkAtCursor(ta, '[' + filename + '](' + path + ')');
        commitAnswer();
      });
      const answerAttachBtn = h('button', {
        class: 'qa-btn is-secondary', type: 'button', title: 'Attach a file',
        onclick: () => {
          const input = document.createElement('input');
          input.type = 'file';
          input.addEventListener('change', () => { if (input.files && input.files[0]) stageAnswer(input.files[0]); });
          input.click();
        },
      }, '＋ Attach');
      commits.push({ commit: commitAnswer, stage: stageRow, isDirty: () => ta.value !== answerAt(i) });

      if (!isGiven(i) && q.suggestions && q.suggestions.length) {
        const suggWrap = h('div', { class: 'qa-suggest' }, h('div', { class: 'qa-suggest-label' }, 'Suggested'));
        q.suggestions.forEach((s) => {
          const acceptSuggestion = () => { ta.value = s + ' accepted'; commitAnswer(); suggWrap.remove(); };
          suggWrap.append(makeGateButton({
            class: 'qa-suggestion', type: 'button',
            title: 'Accept suggestion', 'aria-label': 'Accept suggestion: ' + s,
          }, acceptSuggestion, s));
        });
        body.append(suggWrap);
      }

      editor.append(ta, h('div', { class: 'qa-editor-foot' }, answerAttachBtn, h('span', { class: 'qa-hint' }, '⌘V pastes screenshots · ⌘S saves'),
        h('span', { class: 'qa-hint single-line-hint' }, SINGLE_LINE_HINT), saveBtn));
      refreshAnswerAttachments(answerAt(i));
      body.append(summary, editor, attachWrap);
      setCollapsed(isGiven(i) && !u.qaEditOpen[i]);
      registerCleanClose(item, () => isGiven(i) && u.qaEditOpen[i] && ta.value === answerAt(i),
        () => { delete u.answerDrafts[i]; u.qaEditOpen[i] = false; },
        () => setCollapsed(true));
      list.append(item);
    });
    if (!qFolded) {
      const rescued = renderRescuedAnswers(t, u);
      if (rescued) list.append(rescued);
    }
    return panel;
  }

  function renderRescuedAnswers(t, u) {
    const entries = rescuedAnswers[t.id];
    if (!entries || !entries.length) return null;
    const wrap = h('div', { class: 'qa-rescued' });
    entries.forEach((r, k) => {
      const uses = t.questions.map((q, n) => makeGateButton({ class: 'qa-link-btn', type: 'button', title: 'Put this answer into question ' + (n + 1) + ' to edit and save' }, () => {
        u.answerDrafts[n] = r.text;
        u.qaEditOpen[n] = true;
        u.qaFocus = n;
        dropRescuedAnswer(t.id, k);
        render();
      }, 'use on question ' + (n + 1)));
      const dismiss = makeGateButton({ class: 'icon-btn', type: 'button', title: 'Dismiss this answer', 'aria-label': 'Dismiss this answer', style: { width: '20px', height: '20px' } },
        () => { dropRescuedAnswer(t.id, k); render(); }, icon(SVG.x));
      const qText = h('div', { class: 'qa-rescued-q', html: mdToHtml(r.q) });
      qText.querySelectorAll('a[data-mdlink]').forEach((a) => {
        a.addEventListener('click', (e) => { e.preventDefault(); post({ type: 'openLink', url: a.getAttribute('data-mdlink') }); });
      });
      wrap.append(h('div', { class: 'qa-rescued-item' },
        h('div', { class: 'qa-rescued-head' }, h('span', { class: 'qa-rescued-label' }, 'Written for a question that has changed'), dismiss),
        qText,
        h('div', { class: 'qa-rescued-text' }, r.text),
        uses.length ? h('div', { class: 'qa-rescued-uses' }, uses) : null));
    });
    return wrap;
  }

  function renderReview(t) {
    if (!t.delivered) return null;
    const wrap = h('div', { class: 'review-block' });
    wrap.append(renderReadOnlySection(t, 'delivered', 'Delivered', t.delivered));
    return wrap;
  }


  function stripAttachmentLinks(text, paths) {
    let out = String(text || '');
    for (const p of paths) {
      const esc = p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      out = out.replace(new RegExp('[ \\t]*\\[[^\\]]*\\]\\(' + esc + '\\)', 'g'), '');
    }
    return out.replace(/[ \t]{2,}/g, ' ').trim();
  }

  function commitFeedbackPatch(t, field, value, base, itemIndex) {
    const list = (t.feedback || []).slice();
    const item = canonAnswer(value || '');
    const lines = item ? [item] : [];
    let at = -1;
    if (field === 'feedbackAdd') {
      if (!lines.length) return;
      t.feedback = list.concat(lines);
    } else {
      if (item === base) return;
      at = list[itemIndex] === base ? itemIndex : list.indexOf(base);
      if (at >= 0) list.splice.apply(list, [at, 1].concat(lines));
      t.feedback = list;
    }
    sendPatch(t.id, field, value, base, undefined, at >= 0 ? at : itemIndex);
  }

  function openFeedbackComposer(u, edit, text) {
    unfoldSection(u.taskId, 'feedback');
    const pending = (u.feedbackDraft || '').trim();
    if (u.feedbackOpen && pending && pending !== (u.feedbackEdit >= 0 ? u.feedbackBase : '')) {
      u.feedbackNeedsFocus = true;
      render();
      return;
    }
    if (u.taskId) dropRescuedFeedback(u.taskId);
    u.feedbackOpen = true;
    u.feedbackEdit = edit;
    u.feedbackBase = text;
    u.feedbackDraft = text;
    u.feedbackNeedsFocus = true;
    render();
  }

  function closeFeedbackComposer(u) {
    u.feedbackOpen = false;
    u.feedbackEdit = -1;
    u.feedbackBase = '';
    u.feedbackDraft = '';
  }

  function renderFeedbackComposer(t, u) {
    const isEdit = u.feedbackEdit >= 0;
    const ta = h('textarea', { class: 'field', 'data-field': 'feedback', rows: '2', placeholder: 'Write feedback…' });
    ta.value = u.feedbackDraft || '';
    autoGrow(ta);
    if (u.feedbackNeedsFocus) { u.feedbackNeedsFocus = false; requestAnimationFrame(() => ta.focus()); }
    const commitFeedback = () => {
      const val = ta.value.trim();
      if (!val) return;
      dropRescuedFeedback(t.id);
      if (isEdit) commitFeedbackPatch(t, 'feedbackItem', val, u.feedbackBase, u.feedbackEdit);
      else commitFeedbackPatch(t, 'feedbackAdd', val, '');
      closeFeedbackComposer(u);
      render();
    };
    const saveBtn = h('button', {
      class: 'btn-sm primary field-save-btn', type: 'button',
      disabled: (u.feedbackDraft || '').trim().length === 0,
      title: 'Save (Cmd/Ctrl+S)', onclick: commitFeedback,
    }, 'Save');
    ta.addEventListener('input', () => { u.feedbackDraft = ta.value; keepRescuedFeedback(t.id, ta.value); autoGrow(ta); saveBtn.disabled = ta.value.trim().length === 0; });
    ta.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { dropRescuedFeedback(t.id); exitFieldEdit(() => closeFeedbackComposer(u), composer); return; }
      if (isSaveShortcut(e)) { e.preventDefault(); commitFeedback(); }
    });
    const stage = wireFieldAttach(ta, t.id, 'feedback', undefined, (path, filename) => {
      const live = document.querySelector('[data-task="' + t.id + '"] textarea[data-field="feedback"]') || ta;
      insertLinkAtCursor(live, '[' + filename + '](' + path + ')');
      u.feedbackDraft = live.value;
      keepRescuedFeedback(t.id, live.value);
      autoGrow(live);
      const liveSave = live.parentNode && live.parentNode.querySelector('.field-save-btn');
      if (liveSave) liveSave.disabled = live.value.trim().length === 0;
    });
    const attachBtn = h('button', {
      class: 'qa-btn is-secondary', type: 'button', title: 'Attach a file',
      onclick: () => {
        const input = document.createElement('input');
        input.type = 'file';
        input.addEventListener('change', () => { if (input.files && input.files[0]) stage(input.files[0]); });
        input.click();
      },
    }, '＋ Attach');
    const composer = h('div', { class: 'feedback-composer' }, ta,
      h('div', { class: 'feedback-foot' }, saveBtn, attachBtn, h('span', { class: 'qa-hint' }, '⌘V pastes screenshots · ⌘S saves'),
        h('span', { class: 'qa-hint single-line-hint' }, 'line breaks become spaces')));
    registerCleanClose(composer, () => !(u.feedbackDraft || '').trim() || (u.feedbackDraft || '').trim() === (u.feedbackEdit >= 0 ? u.feedbackBase : ''),
      () => { dropRescuedFeedback(t.id); closeFeedbackComposer(u); },
      () => { const fw = composer.closest('.feedback-wrap'); if (fw) fw.replaceWith(renderFeedback(t)); });
    return composer;
  }

  function renderFeedbackRow(t, u, text, i) {
    const attachments = extractAttachments(text, t.id);
    const body = stripAttachmentLinks(text, attachments.map((a) => a.path));
    let bodyEl = null;
    if (body) {
      const bodyText = h('span', { html: renderInline(body) });
      bodyText.querySelectorAll('a[data-mdlink]').forEach((a) => {
        a.addEventListener('click', (e) => { e.preventDefault(); post({ type: 'openLink', url: a.getAttribute('data-mdlink') }); });
      });
      bodyEl = h('div', { class: 'feedback-body' }, h('span', { class: 'codicon codicon-warning' }), ' ', bodyText);
    }
    return h('div', { class: 'amber-block feedback-row' },
      h('div', { class: 'feedback-head' },
        h('div', { class: 'amber-label' }, 'Your pending feedback'),
        h('div', { class: 'feedback-tools' },
          makeGateButton({ class: 'qa-link-btn', type: 'button' }, () => openFeedbackComposer(u, i, text), 'edit'),
          makeGateButton({ class: 'qa-link-btn', type: 'button' }, () => { commitFeedbackPatch(t, 'feedbackItem', '', text, i); render(); }, 'delete'))),
      bodyEl,
      attachments.length ? h('div', { class: 'qa-attachments' }, attachments.map((a) => attachmentChip(a, () => detachAttachment(t.id, a.path)))) : null);
  }

  function renderFeedback(t) {
    const u = getUi(t.id);
    const items = t.feedback || [];
    const rescued = rescuedFeedback[t.id] && !u.feedbackOpen ? rescueTarget(rescuedFeedback[t.id], items) : null;
    if (rescued) {
      u.feedbackOpen = true;
      u.feedbackEdit = rescued.edit;
      u.feedbackBase = rescued.base;
      u.feedbackDraft = rescued.text;
    }
    const folded = isSectionCollapsed(t.id, 'feedback');
    const typed = u.feedbackOpen && differsFrom(u.feedbackDraft, u.feedbackEdit >= 0 ? u.feedbackBase : '') ? u.feedbackDraft : '';
    const foldable = items.length > 0 || (u.feedbackOpen && (!folded || !!typed));
    const wrap = h('div', { class: 'feedback-wrap' + (foldable && folded ? ' folded' : '') });
    if (foldable) {
      wrap.append(countedHead(t.id, 'feedback', 'Feedback', items.length ? items.length + (items.length === 1 ? ' entry' : ' entries') : '',
        !folded ? '' : typed ? 'Not saved: ' + typed : descPreview(items[0])));
    }
    let editAt = -1;
    if (u.feedbackOpen && u.feedbackEdit >= 0) {
      editAt = items[u.feedbackEdit] === u.feedbackBase ? u.feedbackEdit : items.indexOf(u.feedbackBase);
    }
    if (!folded) {
      items.forEach((text, i) => wrap.append(i === editAt ? renderFeedbackComposer(t, u) : renderFeedbackRow(t, u, text, i)));
      if (u.feedbackOpen && editAt < 0) wrap.append(renderFeedbackComposer(t, u));
    }
    wrap.append(makeGateButton({ class: 'feedback-add', type: 'button', 'data-focus': foldable ? 'add:' + t.id : 'fold:' + t.id + ':feedback' }, () => openFeedbackComposer(u, -1, ''), '＋ Feedback'));
    return wrap;
  }

  function renderToasts() {
    const wrap = h('div', { class: 'toasts' });
    for (const t of toasts) {
      const el = h('div', { class: 'toast ' + t.level, role: 'status', 'data-id': t.id },
        t.icon ? h('span', { class: 'codicon codicon-' + t.icon }) : null,
        h('span', {}, t.text));
      if (t.action) el.append(h('button', { class: 'toast-action', type: 'button', onclick: t.action.onClick }, t.action.label));
      el.append(h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Dismiss', style: { width: '20px', height: '20px' }, onclick: () => dismissToast(t.id) }, icon(SVG.x)));
      wrap.append(el);
    }
    return wrap;
  }

  function autoGrow(ta) {
    ta.style.height = 'auto';
    ta.style.height = Math.max(ta.scrollHeight, 34) + 'px';
  }

  window.addEventListener('message', (event) => {
    const msg = event.data;
    if (msg.type === 'board') {
      const prev = board;
      const incoming = msg.board;
      flashSet = computeChanged(prev, incoming);
      if (holdsRefresh() && !forceNextBoard) {
        pendingBoard = incoming;
        return;
      }
      forceNextBoard = false;
      applyBoard(incoming);
    } else if (msg.type === 'toast') {
      if (msg.kind === 'sameFieldConflict') forceNextBoard = true;
      if (msg.taskId) { getUi(msg.taskId).conflict = true; setTimeout(() => { getUi(msg.taskId).conflict = false; scheduleRender(); }, 3000); }
      const action = msg.taskId ? { label: 'Review', onClick: () => revealTask(msg.taskId) } : null;
      pushToast(msg.level, msg.text, action, msg.icon);
    } else if (msg.type === 'patchResult') {
      const patch = pendingPatches[msg.reqId];
      delete pendingPatches[msg.reqId];
      if (patch && (msg.status === 'conflict' || msg.status === 'unsupported')) {
        refusedPatches.push(patch);
        forceNextBoard = true;
      }
    } else if (msg.type === 'draftResult') {
      if (!composerSaving) return;
      composerSaving = false;
      if (msg.status === 'applied') { folds.new = false; folds[composerGroomer === GROOMER_HOLD ? 'new:hold' : 'new:plan'] = false; if (onlyPhase !== 'new') onlyPhase = null; resetSearch(); waitingOnly = false; }
      if (msg.status === 'applied') closeComposer();
      else { composerNeedsFocus = true; render(); }
    } else if (msg.type === 'reveal') {
      if (typeof msg.tag === 'string') openTagOverview(msg.tag);
      else if (msg.composer) openComposer();
      else if (msg.columns) showPhase(msg.columns);
      else if (msg.taskId) revealTask(msg.taskId, msg.phase);
    } else if (msg.type === 'attachStaged' || msg.type === 'attachRemoved') {
      const onStaged = pendingAttach[msg.reqId];
      delete pendingAttach[msg.reqId];
      if (!onStaged) return;
      if (msg.status !== 'applied') {
        pushToast('warning', msg.message || (msg.type === 'attachRemoved' ? 'Could not delete that attachment.' : 'Could not attach that file.'));
        return;
      }
      onStaged(msg);
    }
  });

  function applyBoard(incoming) {
    pendingBoard = null;
    pruneHeldAnswers(incoming);
    applyRescues(incoming);
    pendingRender = false;
    board = incoming;
    if (openId !== null && !findBoardTask(openId)) { openId = null; saveState(); }
    gateInFlight = false;
    for (const id in ui) ui[id].acting = false;
    for (const key in board.phases) for (const t of board.phases[key]) t._flash = flashSet.has(t.id);
    render();
    if (flashSet.size) setTimeout(() => { for (const key in board.phases) for (const t of board.phases[key]) t._flash = false; }, 650);
  }

  function computeChanged(prev, next) {
    const changed = new Set();
    if (!prev) return changed;
    const index = {};
    for (const key in prev.phases) for (const t of prev.phases[key]) index[t.id] = JSON.stringify(stripFlash(t));
    for (const key in next.phases) for (const t of next.phases[key]) {
      const before = index[t.id];
      if (before && before !== JSON.stringify(stripFlash(t))) changed.add(t.id);
    }
    return changed;
  }
  function stripFlash(t) { const { _flash, ...rest } = t; return rest; }

  function showPhase(key) {
    if (!board) return;
    onlyPhase = PHASE_META.some((p) => p.key === key) ? key : null;
    if (onlyPhase === null) folds = groupFolds();
    resetSearch();
    waitingOnly = false;
    overviewTag = null;
    composerOpen = false;
    openId = null;
    saveState();
    render();
  }
  function groupFolds() { return Object.fromEntries(Object.entries(folds).filter(([key]) => key.startsWith('new:'))); }
  function openStory(taskId) {
    openId = taskId;
    composerOpen = false;
    saveState();
    render();
    setTimeout(() => {
      const el = document.querySelector('[data-card="' + taskId + '"]');
      if (el) el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }, 30);
  }
  function closePanel() {
    if (openId !== null) focusNext = 'card:' + openId;
    openId = null;
    composerOpen = false;
    saveState();
    render();
  }
  function revealTask(taskId, phase) {
    if (!board) return;
    if (!findBoardTask(taskId) && findIn(pendingBoard, taskId)) applyBoard(pendingBoard);
    if (findBoardTask(taskId)) { openStory(taskId); return; }
    if (phase === 'done') pushToast('info', taskId + ' is done. The board loads the newest 50 done stories, this one is in DONE.md.');
    else pushToast('warning', taskId + ' not found');
  }

  function differsFrom(draft, base) { return draft != null && canonAnswer(draft) !== canonAnswer(base); }
  function unsavedTexts() {
    if (composerOpen) return composerHasContent() ? [['New Story', composerTitle, composerText]] : [];
    const t = findBoardTask(openId);
    const u = getUi(openId);
    return [
      ['the title', u.titleDraft, t.title],
      ['the draft text', u.draftText, t.title],
      ['the new tag', u.tagDraft, ''],
      ['the feedback', u.feedbackDraft, u.feedbackEdit >= 0 ? u.feedbackBase : ''],
      ...Object.keys(u.answerDrafts || {}).filter((i) => t.questions[i])
        .map((i) => ['answer ' + (Number(i) + 1), u.answerDrafts[i], heldAnswer(t.id, i) || t.questions[i].answer]),
    ].filter(([, draft, base]) => differsFrom(draft, base));
  }
  function unsavedHint(place) {
    return composerOpen
      ? 'New Story holds your text. Save Draft keeps it as a story, Cancel discards it, Close leaves it for later.'
      : 'This story stays open: ' + place + ' is not saved. Save it, or press Escape in its field to discard it.';
  }
  let unsavedAtEscape = [];
  function escapePanel(e) {
    if (e.defaultPrevented || e.isComposing || !board || (!composerOpen && openId === null)) return;
    if (e.target.id === 'search-input') return;
    if (openId !== null && getUi(openId).tagPalette) { getUi(openId).tagPalette = null; render(); return; }
    if (!unsavedAtEscape.length) { closePanel(); return; }
    const left = unsavedTexts();
    if (JSON.stringify(left) !== JSON.stringify(unsavedAtEscape)) return;
    const hint = unsavedHint(left[0][0]);
    if (toasts.some((x) => x.text === hint)) return;
    pushToast('info', hint);
    repaintToasts();
  }

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { escapePanel(e); return; }
    if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && (e.key === 'f' || e.key === 'F')) {
      if (!board || board.todoMissing) return;
      e.preventDefault();
      openSearch();
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') unsavedAtEscape = board && (composerOpen || openId !== null) ? unsavedTexts() : [];
  }, true);

  function flushDeferred() {
    if (holdsRefresh()) return;
    if (pendingBoard) { const b = pendingBoard; pendingBoard = null; applyBoard(b); }
    else if (pendingRender) { pendingRender = false; render(); }
  }
  function startPress(e) {
    if (e.button !== 0) return;
    clearTimeout(pressTimer);
    pressTimer = setTimeout(endPress, PRESS_HOLD_MAX_MS);
  }
  function endPress() {
    if (pressTimer === null) return;
    clearTimeout(pressTimer);
    pressTimer = null;
    setTimeout(flushDeferred, 50);
  }
  document.getElementById('root').addEventListener('pointerdown', startPress, true);
  for (const end of ['pointerup', 'pointercancel']) document.addEventListener(end, endPress, true);
  window.addEventListener('blur', endPress);
  document.addEventListener('focusout', () => {
    setTimeout(flushDeferred, 50);
  });
  document.addEventListener('selectionchange', () => {
    if (pendingBoard || pendingRender) setTimeout(flushDeferred, 50);
  });

  render();
  post({ type: 'ready' });
})();
