'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const media = path.resolve(__dirname, '..', 'media');
const read = (name) => fs.readFileSync(path.join(media, name), 'utf8');
const { toWebviewBoard } = require('../out-test/view.js');
const { TASK_DEFAULTS } = require('../out-test/model.js');

class FakeText {
  constructor(data) { this.nodeType = 3; this.data = data; this.parentNode = null; }
  get textContent() { return this.data; }
}

class FakeElement {
  constructor(tag, doc) {
    Object.assign(this, {
      nodeType: 1, tagName: tag.toUpperCase(), doc, parentNode: null, childNodes: [], attrs: new Map(), listeners: {},
      style: {}, scrollTop: 0, scrollHeight: 0, value: '', selectionStart: 0, selectionEnd: 0, selectionDirection: 'none',
      focusCalls: 0, selectionCalls: 0,
    });
    const element = this;
    this.classList = {
      add: (...names) => { element.className = [...new Set([...element.classes, ...names])].join(' '); },
      remove: (...names) => { element.className = element.classes.filter((c) => !names.includes(c)).join(' '); },
      contains: (name) => element.classes.includes(name),
    };
  }
  get className() { return this.attrs.get('class') || ''; }
  set className(v) { this.attrs.set('class', v); }
  get classes() { return this.className.split(/\s+/).filter(Boolean); }
  get id() { return this.attrs.get('id') || ''; }
  get dataset() {
    return Object.fromEntries([...this.attrs].filter(([k]) => k.startsWith('data-')).map(([k, v]) => [k.slice(5), v]));
  }
  setAttribute(k, v) { this.attrs.set(k, String(v)); }
  getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
  set innerHTML(v) { this.textContent = v; }
  get textContent() { return this.childNodes.map((c) => c.textContent).join(''); }
  set textContent(v) {
    for (const c of [...this.childNodes]) this.detach(c);
    if (v !== '') this.append(String(v));
  }
  get children() { return this.childNodes.filter((c) => c.nodeType === 1); }
  get firstElementChild() { return this.children[0] || null; }
  sibling(step) {
    const all = this.parentNode ? this.parentNode.children : [];
    return all[all.indexOf(this) + step] || null;
  }
  get nextElementSibling() { return this.sibling(1); }
  get previousElementSibling() { return this.sibling(-1); }
  get isConnected() { return this.doc.body.contains(this); }
  contains(el) {
    for (let n = el; n; n = n.parentNode) if (n === this) return true;
    return false;
  }
  detach(child) {
    const held = this.doc.activeElement;
    if (child.nodeType === 1 && child.contains(held)) held.blur();
    if (child.parentNode !== this) return;
    this.childNodes.splice(this.childNodes.indexOf(child), 1);
    child.parentNode = null;
  }
  remove() { if (this.parentNode) this.parentNode.detach(this); }
  append(...kids) { for (const k of kids) this.insertBefore(typeof k === 'string' ? new FakeText(k) : k, null); }
  insertBefore(child, before) {
    if (child.parentNode) child.parentNode.detach(child);
    this.childNodes.splice(before ? this.childNodes.indexOf(before) : this.childNodes.length, 0, child);
    child.parentNode = this;
    return child;
  }
  replaceWith(next) {
    this.parentNode.insertBefore(next, this);
    this.remove();
  }
  addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); }
  dispatch(type, over) {
    const e = { target: this, currentTarget: this, preventDefault() {}, stopPropagation() {}, ...over };
    for (const fn of this.listeners[type] || []) fn(e);
  }
  focus() {
    this.focusCalls++;
    if (this.doc.activeElement === this) return;
    if (this.doc.activeElement !== this.doc.body) this.doc.activeElement.blur();
    this.doc.activeElement = this;
  }
  blur() {
    if (this.doc.activeElement !== this) return;
    this.doc.activeElement = this.doc.body;
    this.dispatch('blur');
  }
  setSelectionRange(start, end, direction = 'none') {
    this.selectionCalls++;
    Object.assign(this, { selectionStart: start, selectionEnd: end, selectionDirection: direction });
  }
  matchesOne(part) {
    const [, tag, rest] = /^([a-z]*)(.*)$/.exec(part);
    if (tag && this.tagName !== tag.toUpperCase()) return false;
    return (rest.match(/#[\w-]+|\.[\w-]+|\[[^\]]+\]/g) || []).every((s) => {
      if (s[0] === '#') return this.id === s.slice(1);
      if (s[0] === '.') return this.classes.includes(s.slice(1));
      const [, key, , value] = /^\[([\w-]+)(="?([^"\]]*)"?)?\]$/.exec(s);
      return value === undefined ? this.attrs.has(key) : this.attrs.get(key) === value;
    });
  }
  matches(selector) {
    if (selector.startsWith(':')) return false;
    const parts = selector.split(' ');
    if (!this.matchesOne(parts.pop())) return false;
    let at = this.parentNode;
    while (parts.length && at) {
      if (at.matchesOne(parts[parts.length - 1])) parts.pop();
      at = at.parentNode;
    }
    return !parts.length;
  }
  closest(selector) {
    for (let n = this; n; n = n.parentNode) if (n.matches(selector)) return n;
    return null;
  }
  querySelectorAll(selector) {
    const wanted = selector.split(/,\s*/);
    return this.children.flatMap((c) => [...(wanted.some((s) => c.matches(s)) ? [c] : []), ...c.querySelectorAll(selector)]);
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
}

function startBoard(state = {}) {
  const doc = { listeners: {}, focused: true };
  doc.body = new FakeElement('body', doc);
  doc.activeElement = doc.body;
  const root = new FakeElement('div', doc);
  root.setAttribute('id', 'root');
  doc.body.append(root);
  Object.assign(doc, {
    createElement: (tag) => new FakeElement(tag, doc),
    createTextNode: (data) => new FakeText(data),
    getElementById: (id) => doc.body.querySelector('#' + id),
    querySelector: (s) => doc.body.querySelector(s),
    querySelectorAll: (s) => doc.body.querySelectorAll(s),
    addEventListener: (type, fn) => { (doc.listeners[type] = doc.listeners[type] || []).push(fn); },
    getSelection: () => null,
    hasFocus: () => doc.focused,
  });
  const timers = new Map();
  const frames = [];
  let timerId = 0;
  const windowListeners = {};
  let saved = state;
  const ctx = {
    document: doc,
    setTimeout: (fn, ms) => { timers.set(++timerId, { fn, ms }); return timerId; },
    clearTimeout: (id) => timers.delete(id),
    setInterval: () => 0,
    requestAnimationFrame: (fn) => frames.push(fn),
    acquireVsCodeApi: () => ({ getState: () => saved, setState: (s) => { saved = s; }, postMessage() {} }),
    addEventListener: (type, fn) => { windowListeners[type] = fn; },
    navigator: {},
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(read('markdown.js'), ctx);
  vm.runInContext(read('board.js'), ctx);
  const page = {
    doc, frames,
    get saved() { return saved; },
    send: (data) => windowListeners.message({ data }),
    all: (s) => doc.querySelectorAll(s),
    get input() { return doc.getElementById('search-input'); },
    ids: () => page.all('.card').map((c) => c.dataset.task),
    tick: (ms) => {
      const due = [...timers].filter(([, t]) => t.ms === ms);
      for (const [id, t] of due) if (timers.delete(id)) t.fn();
      return due.length;
    },
    key: (value) => {
      const input = page.input;
      input.value = value;
      Object.assign(input, { selectionStart: value.length, selectionEnd: value.length });
      input.dispatch('input');
    },
    type: (value) => { page.key(value); assert.equal(page.tick(120), 1); },
    shown: () => [page.all('.search-count')[0].textContent, page.all('.search-clear').length, page.all('.results')[0].textContent],
  };
  return page;
}

function entry(id, title, phase, over) {
  return Object.assign({
    id, title, phase, checked: false, isDraft: false, questions: [], hasDetailFile: true,
    worklog: [], links: [], dependsOn: [], feedback: [], unknownLines: [], raw: '',
  }, over);
}

const TASKS = [
  entry('t-0001', 'model alpha', 'new'),
  entry('t-0002', 'model beta', 'new', { isDraft: true }),
  entry('t-0003', 'model alpha beta', 'new'),
  entry('t-0004', 'other', 'new'),
];
const DONE = [entry('t-0101', 'model done', 'done'), entry('t-0102', 'shipped', 'done')];
const payload = () => toWebviewBoard({ preamble: '', tasks: TASKS, done: DONE }, 'ws', TASK_DEFAULTS, []);

function assertSame(actual, expected, what) {
  const [a, b] = [actual, expected].map((x) => (Array.isArray(x) ? x : [x]));
  assert.ok(a.length === b.length && a.every((el, i) => el === b[i]), what || 'the same elements as before');
}

function openPage(state) {
  const page = startBoard(state);
  page.send({ type: 'board', board: payload() });
  page.input.focus();
  return page;
}

test('a search repaint keeps the field: same element, attached, focused, never refocused or reselected', () => {
  const page = openPage();
  const input = page.input;
  const before = [input.focusCalls, input.selectionCalls];
  for (const text of ['m', 'mo', 'model a', 'zzz', 'model', '']) {
    page.type(text);
    assertSame(page.input, input, text);
    assert.ok(input.isConnected);
    assertSame(page.doc.activeElement, input, 'the field has the focus');
    assert.equal(input.value, text);
  }
  assert.deepEqual([input.focusCalls, input.selectionCalls], before);
  assert.equal(page.saved.userQuery, '');
});

test('nothing repaints before the pause, and one burst of keys is one repaint', () => {
  const page = openPage();
  page.key('a');
  page.key('al');
  assert.equal(page.ids().length, 4);
  assert.equal(page.tick(120), 1);
  assert.deepEqual(page.ids(), ['t-0001', 't-0003']);
});

test('narrowing and widening keeps every card that still matches and puts the others back in order', () => {
  const page = openPage();
  page.type('model');
  const [one, two, three] = page.all('.card');
  assert.deepEqual(page.ids(), ['t-0001', 't-0002', 't-0003']);
  page.type('model a');
  assertSame(page.all('.card'), [one, three]);
  page.type('model alpha b');
  assertSame(page.all('.card'), [three]);
  page.type('model');
  const back = page.all('.card');
  assert.deepEqual(page.ids(), ['t-0001', 't-0002', 't-0003']);
  assertSame(back[2], three);
  assert.ok(back[0] !== one && back[1] !== two, 'cards that match again are built');
});

test('the drag handles go when the filter starts and come back when it ends', () => {
  const page = openPage();
  assert.equal(page.all('.drag-handle').length, 4);
  page.type('model');
  assert.equal(page.all('.drag-handle').length, 0);
  page.type('  ');
  assert.equal(page.all('.drag-handle').length, 4);
  assert.ok(page.all('.cards')[0].listeners.drop, 'the list takes drops again');
});

test('counter, clear button and results text equal a full repaint, on an active tab and on Done', () => {
  for (const phase of ['new', 'done', 'review']) {
    const page = openPage({ phase });
    for (const text of ['model', 'model d', 'no such', 'no such task', 'shipped', '']) {
      page.type(text);
      const partial = page.shown();
      page.doc.activeElement.blur();
      page.send({ type: 'board', board: payload() });
      assert.deepEqual(partial, page.shown(), phase + ' "' + text + '"');
      page.input.focus();
    }
  }
  const page = openPage();
  page.type('no such');
  assert.deepEqual(page.shown(), ['0 of 4 matches', 1, 'No matches in this tab for “no such”.']);
});

test('a full repaint returns with focus, text and selection in the new field, before any frame', () => {
  const page = openPage();
  page.type('model');
  page.input.setSelectionRange(1, 3, 'backward');
  const old = page.input;
  page.frames.length = 0;
  page.send({ type: 'toast', kind: 'sameFieldConflict', level: 'warning', text: 'x' });
  page.send({ type: 'board', board: payload() });
  assert.ok(page.input !== old, 'the forced refresh rebuilt the board');
  assertSame(page.doc.activeElement, page.input, 'the new field has the focus');
  assert.deepEqual([page.input.value, page.input.selectionStart, page.input.selectionEnd, page.input.selectionDirection], ['model', 1, 3, 'backward']);
});

test('a full repaint takes no focus while the page itself has none', () => {
  const page = openPage();
  page.send({ type: 'toast', kind: 'sameFieldConflict', level: 'warning', text: 'x' });
  page.doc.focused = false;
  page.send({ type: 'board', board: payload() });
  assert.equal(page.input.focusCalls, 0);
});

test('leaving the field with a repaint pending applies the filter and keeps the top bar and the clear button', () => {
  const page = openPage();
  page.type('model');
  const tabs = page.all('.tab');
  const story = page.all('.tb-new')[0];
  const clear = page.all('.search-clear')[0];
  page.key('model a');
  page.input.blur();
  assert.deepEqual(page.ids(), ['t-0001', 't-0003']);
  assert.equal(page.saved.userQuery, 'model a');
  assertSame(page.all('.tab'), tabs);
  assertSame(page.all('.tb-new'), [story]);
  assertSame(page.all('.search-clear'), [clear]);
  assert.equal(page.tick(120), 0, 'the pending repaint is spent');
  tabs[1].dispatch('click');
  assert.equal(page.all('.pane-title')[0].textContent, 'Backlog');
  assert.equal(page.input.value, 'model a');
});

test('a toast raised while typing is drawn by the next search repaint, and an unchanged stack stays', () => {
  const page = openPage();
  page.send({ type: 'toast', level: 'info', text: 'Saved' });
  assert.equal(page.all('.toast').length, 0);
  page.type('m');
  const toast = page.all('.toast')[0];
  assert.ok(toast.textContent.includes('Saved'));
  page.type('mo');
  assertSame(page.all('.toast'), [toast]);
});

test('Cmd+F focuses the existing field with the caret at the end and repaints nothing', () => {
  const page = openPage({ userQuery: 'model' });
  page.input.blur();
  const input = page.input;
  const cards = page.all('.card');
  page.doc.listeners.keydown[0]({ metaKey: true, key: 'f', preventDefault() {} });
  assertSame(page.input, input);
  assertSame(page.doc.activeElement, input, 'the field has the focus');
  assert.deepEqual([input.selectionStart, input.selectionEnd], [5, 5]);
  assertSame(page.all('.card'), cards);
});
