'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const RAW = 'https://raw.githubusercontent.com/SinnConsulting/LoopBoard/main/';
const readme = read('README.md');
const images = [...new Set([...readme.matchAll(/<img src="([^"]+)"/g)].map((m) => m[1]))];
const HERO = 'docs/showcase/gifs/01-the-loop.gif';

test('every picture of the README is an https file of this repository, no SVG but the badges', () => {
  assert.ok(images.length >= 7);
  for (const url of images) {
    assert.ok(url.startsWith(RAW), url);
    assert.doesNotMatch(url, /\.svg$/);
    assert.ok(fs.existsSync(path.join(root, url.slice(RAW.length))), url);
  }
});

test('the README pictures weigh at most 4 MB together, the hero at most 1.5 MB, no GIF is wider than 1000 px', () => {
  const files = images.map((url) => url.slice(RAW.length));
  const sizes = files.map((f) => fs.statSync(path.join(root, f)).size);
  assert.ok(sizes.reduce((a, b) => a + b, 0) <= 4e6, String(sizes));
  assert.equal(files.find((f) => f.endsWith('.gif')), HERO);
  assert.ok(sizes[files.indexOf(HERO)] <= 1.5e6);
  for (const f of files.filter((x) => x.endsWith('.gif'))) {
    const width = fs.readFileSync(path.join(root, f)).readUInt16LE(6);
    assert.ok(width <= 1000, `${f}: ${width}px`);
  }
});

test('the Help link points at a heading the README has, and no README text shows or excuses per-model loops', () => {
  const anchor = /HELP_URL = 'https:\/\/github\.com\/SinnConsulting\/LoopBoard#([a-z-]+)'/.exec(read('src/controller.ts'))[1];
  const headings = [...readme.matchAll(/^#{1,3} (.+)$/gm)].map((m) => m[1].toLowerCase().replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '-'));
  assert.ok(headings.includes(anchor), anchor);
  assert.doesNotMatch(readme, /per-model loops?|Sonnet loop|Opus loop|still show/i);
});
