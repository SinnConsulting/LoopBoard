'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const media = path.resolve(__dirname, '..', 'media');
const read = (name) => fs.readFileSync(path.join(media, name), 'utf8');
const { toWebviewBoard } = require('../out-test/view.js');
const { TASK_DEFAULTS } = require('../out-test/model.js');

class FakeText {
  replaceWith(next) { this.parentNode.insertBefore(next, this); this.parentNode.detach(this); }
  remove() { this.parentNode.detach(this); }
  constructor(data) { this.nodeType = 3; this.data = data; this.parentNode = null; }
  get textContent() { return this.data; }
}

class FakeElement {
  constructor(tag, doc) {
    Object.assign(this, {
      nodeType: 1, tagName: tag.toUpperCase(), doc, parentNode: null, childNodes: [], attrs: new Map(), listeners: {},
      style: { setProperty(k, v) { this[k] = v; }, removeProperty(k) { delete this[k]; } }, scrollTop: 0, scrollLeft: 0, scrollHeight: 0, value: '', selectionStart: 0, selectionEnd: 0, selectionDirection: 'none',
      focusCalls: 0, selectionCalls: 0,
    });
    const element = this;
    this.classList = {
      add: (...names) => { element.className = [...new Set([...element.classes, ...names])].join(' '); },
      remove: (...names) => { element.className = element.classes.filter((c) => !names.includes(c)).join(' '); },
      contains: (name) => element.classes.includes(name),
      toggle: (name, on) => { element.classList[(on === undefined ? !element.classes.includes(name) : on) ? 'add' : 'remove'](name); },
    };
  }
  get className() { return this.attrs.get('class') || ''; }
  set className(v) { this.attrs.set('class', v); }
  get classes() { return this.className.split(/\s+/).filter(Boolean); }
  get id() { return this.attrs.get('id') || ''; }
  get disabled() { return this.attrs.has('disabled'); }
  set disabled(on) { if (on) this.attrs.set('disabled', ''); else this.attrs.delete('disabled'); }
  get dataset() {
    return Object.fromEntries([...this.attrs].filter(([k]) => k.startsWith('data-')).map(([k, v]) => [k.slice(5), v]));
  }
  get attributes() { return [...this.attrs].map(([name, value]) => ({ name, value })); }
  hasAttribute(k) { return this.attrs.has(k); }
  removeAttribute(k) { this.attrs.delete(k); }
  get outerHTML() {
    const tag = this.tagName.toLowerCase();
    return '<' + tag + this.attributes.map((a) => ' ' + a.name + '="' + a.value + '"').join('') + '>'
      + this.childNodes.map((c) => c.outerHTML || c.data).join('') + '</' + tag + '>';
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
  replaceChild(next, old) { old.replaceWith(next); }
  replaceChildren(...kids) { this.textContent = ''; this.append(...kids); }
  scrollIntoView() {}
  setPointerCapture() {}
  getBoundingClientRect() { return { top: 0, left: 0, width: 0, height: 0 }; }
  addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); }
  dispatch(type, over) {
    const e = { target: this, currentTarget: this, prevented: false, preventDefault() { this.prevented = true; }, stopPropagation() {}, ...over };
    for (const fn of this.listeners[type] || []) fn(e);
    return e;
  }
  focus() {
    if (this.disabled) return;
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

function startBoard(state = {}, scripts = ['markdown.js', 'board.js']) {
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
  let clock = 0;
  const windowListeners = {};
  let saved = state;
  const posted = [];
  const ctx = {
    document: doc,
    setTimeout: (fn, ms) => { timers.set(++timerId, { fn, ms }); return timerId; },
    clearTimeout: (id) => timers.delete(id),
    Date: class extends Date { static now() { return clock; } },
    setInterval: () => 0,
    requestAnimationFrame: (fn) => frames.push(fn),
    acquireVsCodeApi: () => ({ getState: () => saved, setState: (s) => { saved = JSON.parse(JSON.stringify(s)); }, postMessage: (m) => posted.push(JSON.parse(JSON.stringify(m))) }),
    addEventListener: (type, fn) => { windowListeners[type] = fn; },
    navigator: {},
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  for (const name of scripts) vm.runInContext(read(name), ctx);
  const page = {
    doc, frames, posted,
    get saved() { return saved; },
    send: (data) => windowListeners.message({ data }),
    run: (fn) => fn(ctx),
    all: (s) => doc.querySelectorAll(s),
    get input() { return doc.getElementById('search-input'); },
    ids: () => page.all('.card').map((c) => c.dataset.card),
    column: (phase) => page.all('.col').find((c) => c.dataset.phase === phase),
    card: (id) => page.all('.card').find((c) => c.dataset.card === id) || null,
    open: (id) => page.card(id).querySelector('.card-open').dispatch('click'),
    escape: (target = page.doc.activeElement) => {
      const e = { key: 'Escape', target, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
      const [bubble, capture] = doc.listeners.keydown;
      capture(e);
      for (let n = target; n; n = n.parentNode) for (const fn of n.listeners.keydown || []) fn(e);
      bubble(e);
    },
    openQuestions: () => page.story.querySelector('.qa-head .collapse-toggle').dispatch('click'),
    get story() { return page.all('.story')[0] || null; },
    button: (label) => page.all('button').find((b) => b.textContent === label || b.getAttribute('aria-label') === label) || null,
    take: (type) => posted.filter((m) => m.type === type),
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
    down: (button = 0) => root.dispatch('pointerdown', { button }),
    up: (type = 'pointerup') => (type === 'blur' ? windowListeners.blur() : doc.listeners[type].forEach((fn) => fn({}))),
    pause: (ms) => { clock += ms; },
    flushFrames: () => { for (const fn of frames.splice(0)) fn(); },
    shown: () => [page.all('.search-count')[0].textContent, page.all('.search-clear').length, page.all('.col').map((c) => c.textContent)],
  };
  return page;
}

function entry(id, title, phase, over) {
  return Object.assign({
    id, title, phase, checked: false, isDraft: false, questions: [], hasDetailFile: true,
    worklog: [], links: [], dependsOn: [], feedback: [], unknownLines: [], raw: '',
  }, over);
}

function payload(tasks, done = [], tagRegistry = []) {
  return toWebviewBoard({ preamble: '', tasks, done, tagRegistry }, 'ws', TASK_DEFAULTS, []);
}

function openBoard(tasks, done, state) {
  const page = startBoard(state);
  page.send({ type: 'board', board: payload(tasks, done) });
  page.posted.length = 0;
  return page;
}

function openSidebar(board) {
  const page = startBoard({}, ['sidebar.js']);
  page.send({ type: 'board', board });
  page.posted.length = 0;
  return page;
}

function assertSame(actual, expected, what) {
  const [a, b] = [actual, expected].map((x) => (Array.isArray(x) ? x : [x]));
  assert.ok(a.length === b.length && a.every((el, i) => el === b[i]), what || 'the same elements as before');
}

module.exports = { FakeElement, FakeText, startBoard, entry, payload, openBoard, openSidebar, assertSame };
