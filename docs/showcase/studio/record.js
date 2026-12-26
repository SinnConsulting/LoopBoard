'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { promisify } = require('node:util');
const execFile = promisify(require('node:child_process').execFile);
const { chromium } = require('playwright');
const { start } = require('./server');
const { Host } = require('./lib/host');
const { Recorder } = require('./lib/recorder');
const { pickNames, runPool, describeFailures } = require('./lib/run');

const VIEWPORT = { width: 1000, height: 760 };
const PAGES = 4;
const SCENES = path.join(__dirname, 'scenes');
const ARTICLES = path.join(__dirname, 'articles');
const GIFS = path.join(__dirname, '..', 'gifs');
const STILLS = path.join(__dirname, '.frames');

const namesIn = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.js')).map((f) => f.replace(/\.js$/, '')) : []);

async function mount(browser, base, scene) {
  const context = await browser.newContext({ viewport: scene.viewport || VIEWPORT, deviceScaleFactor: 1, reducedMotion: 'no-preference' });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  await page.clock.install({ time: new Date('2026-09-25T10:00:00') });
  if (scene.webviewState) await page.addInitScript((st) => { window.__studioState = st; }, scene.webviewState);
  const host = new Host(scene.workspace());
  if (scene.setup) scene.setup(host);
  await page.exposeBinding('__studioHost', (_src, pageName, msg) => { host.track(host.receive(pageName, msg)); });
  page.on('pageerror', (e) => { host.errors.push(e); });
  await page.goto(base + '/');
  for (const name of ['board', 'sidebar', 'settings']) {
    const frame = await (await page.$(`#frame-${name}`)).contentFrame();
    await frame.waitForLoadState('load');
    host.frames[name] = frame;
  }
  host.stage = (fn, arg) => page.evaluate(fn, arg);
  await host.refresh();
  await host.postSettings();
  await page.evaluate(() => document.fonts.ready);
  for (const f of Object.values(host.frames)) {
    await f.evaluate(() => document.fonts.load('16px codicon')).catch(() => {});
    await f.evaluate(() => document.fonts.ready);
  }
  await page.evaluate((o) => window.stage.layout(o), scene.layout || {});
  await page.clock.runFor(50);
  return { context, page, host };
}

let encoding = Promise.resolve();
function encode(frames, out, crop) {
  const run = encoding.then(() => encodeNow(frames, out, crop));
  encoding = run.catch(() => {});
  return run;
}

async function encodeNow(frames, out, crop) {
  const dir = path.dirname(frames[0].file);
  const list = path.join(dir, 'list.txt');
  fs.writeFileSync(list, frames.map((f) => `file '${path.basename(f.file)}'\nduration ${(f.ms / 1000).toFixed(3)}`).join('\n')
    + `\nfile '${path.basename(frames[frames.length - 1].file)}'\n`);
  const palette = path.join(dir, 'palette.png');
  const raw = path.join(dir, 'raw.gif');
  const cut = crop ? `crop=${crop.width}:${crop.height}:${crop.x}:${crop.y}` : 'null';
  const input = ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', list];
  await execFile('ffmpeg', [...input, '-vf', `${cut},palettegen=max_colors=256:stats_mode=full:reserve_transparent=0`, '-update', '1', '-frames:v', '1', palette]);
  await execFile('ffmpeg', [...input, '-i', palette, '-lavfi', `[0:v]${cut}[v];[v][1:v]paletteuse=dither=none:diff_mode=rectangle`, '-fps_mode', 'vfr', '-loop', '0', raw]);
  await execFile('gifsicle', ['-O3', '--lossy=20', '--no-comments', '--no-names', '--no-extensions', '-o', out, raw]);
  return fs.statSync(out).size;
}

async function record(browser, base, dir, name, still) {
  const scene = require(path.join(dir, name));
  const t0 = Date.now();
  const { context, page, host } = await mount(browser, base, scene);
  const work = fs.mkdtempSync(path.join(os.tmpdir(), `${name}-`));
  try {
    const rec = new Recorder(page, host, work);
    if (still) {
      await rec.settle();
      fs.mkdirSync(STILLS, { recursive: true });
      await page.screenshot({ path: path.join(STILLS, `${name}-still.png`) });
      return;
    }
    await scene.run(rec, { page, host, board: page.frameLocator('#frame-board'), sidebar: page.frameLocator('#frame-sidebar'), settings: page.frameLocator('#frame-settings') });
    await rec.settle();
    await context.close();
    const out = scene.out ? path.resolve(__dirname, scene.out) : path.join(GIFS, `${name}.gif`);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    const size = await encode(rec.frames, out, scene.crop);
    const seconds = rec.frames.reduce((s, f) => s + f.ms, 0) / 1000;
    console.log(`${name}: ${rec.frames.length} frames, ${seconds.toFixed(1)}s, ${(size / 1024).toFixed(0)} KB (${((Date.now() - t0) / 1000).toFixed(0)}s wall)`);
  } finally {
    await context.close().catch(() => {});
    fs.rmSync(work, { recursive: true, force: true });
  }
}

async function main() {
  const wanted = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  const still = process.argv.includes('--still');
  const articles = namesIn(ARTICLES);
  const names = pickNames(namesIn(SCENES), articles, wanted);
  fs.mkdirSync(GIFS, { recursive: true });
  const server = await start();
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ args: ['--no-sandbox', '--force-color-profile=srgb', '--font-render-hinting=none', '--disable-lcd-text'] });
  const t0 = Date.now();
  const failed = await runPool(names, PAGES, (name) => record(browser, base, articles.includes(name) ? ARTICLES : SCENES, name, still));
  await browser.close();
  server.close();
  console.log(`${names.length - failed.length} of ${names.length} recorded in ${((Date.now() - t0) / 1000).toFixed(0)}s`);
  if (failed.length) {
    console.error(describeFailures(failed, names.length));
    process.exitCode = 1;
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
