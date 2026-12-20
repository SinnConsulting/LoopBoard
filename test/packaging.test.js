'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = (...p) => fs.readFileSync(path.join(root, ...p), 'utf8');

const sources = () => fs.readdirSync(path.join(root, 'src')).filter((f) => f.endsWith('.ts'));

function referencedAssets() {
  const assets = new Set(['package.json', 'README.md', 'LICENSE']);

  (function collectIcons(node) {
    if (Array.isArray(node)) return void node.forEach(collectIcons);
    if (!node || typeof node !== 'object') return;
    for (const [key, value] of Object.entries(node)) {
      if (key === 'icon' && typeof value === 'string' && value.startsWith('media/')) assets.add(value);
      else collectIcons(value);
    }
  })(JSON.parse(read('package.json')));

  for (const v of JSON.parse(read('package.json')).contributes.jsonValidation || []) assets.add(v.url.replace(/^\.\//, ''));

  for (const m of read('src', 'panel.ts').matchAll(/'media',\s*'([^']+)'/g)) assets.add('media/' + m[1]);

  for (const file of sources()) {
    for (const m of read('src', file).matchAll(/renderHtml\([^)]*'([a-z-]+)'\s*\)/g)) {
      for (const ext of ['html', 'css', 'js']) assets.add(`media/${m[1]}.${ext}`);
    }
  }

  for (const m of read('src', 'webview.ts').matchAll(/joinPath\(mediaUri,\s*'([\w.-]+\.js)'\)/g)) {
    assets.add('media/' + m[1]);
  }

  for (const m of read('src', 'webview.ts').matchAll(/'codicon',\s*'([^']+)'/g)) {
    assets.add('media/codicon/' + m[1]);
  }
  for (const m of read('media', 'codicon', 'codicon.css').matchAll(/url\(["']?([^"')?#]+)/g)) {
    assets.add('media/codicon/' + path.basename(m[1]));
  }

  for (const m of read('src', 'controller.ts').matchAll(/read\('(template-[^']+)'\)/g)) {
    assets.add('media/' + m[1]);
  }

  return [...assets];
}

function ignoreRequiredPaths() {
  return read('.vscodeignore')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.startsWith('!'))
    .map((l) => l.slice(1))
    .filter((l) => !/[*?]/.test(l));
}

function globToRegExp(glob) {
  const escape = (lit) => lit.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  const source = glob
    .split('/**/').map((segment) => segment
      .split('**').map((part) => part.split('*').map(escape).join('[^/]*'))
      .join('.*'))
    .join('(?:/.*)?/');
  return new RegExp('^' + source + '$');
}

function ignoreNegations() {
  return read('.vscodeignore')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.startsWith('!'))
    .map((l) => globToRegExp(l.slice(1)));
}

function releasePaths() {
  const lines = read('.github', 'workflows', 'release.yml').split('\n');
  const start = lines.findIndex((l) => l.trim() === 'paths:');
  assert.notEqual(start, -1, "release.yml's push trigger must carry a paths: filter");
  const out = [];
  for (const line of lines.slice(start + 1)) {
    const entry = /^\s+- '(.+)'$/.exec(line);
    if (!entry) break;
    out.push(entry[1]);
  }
  return out;
}

test('.vscodeignore is an allowlist that ignores everything by default', () => {
  const patterns = read('.vscodeignore')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'));
  assert.equal(patterns[0], '**', '.vscodeignore must start by ignoring everything (allowlist)');
});

test('the packaging script derives its required list from .vscodeignore, never its own copy', () => {
  const script = read('scripts', 'assert-vsix-contents.sh');
  assert.match(
    script,
    /REQUIRED=\$\(sed\b[^\n]*\.vscodeignore/,
    'the script must read the shipped-file list out of .vscodeignore.',
  );
  assert.doesNotMatch(
    script,
    /REQUIRED='[^']*\n/,
    'the script must not restate the file list — .vscodeignore is the single source of truth.',
  );
});

test('every asset the extension references at runtime survives .vscodeignore', () => {
  const negations = ignoreNegations();
  for (const file of referencedAssets()) {
    assert.ok(
      negations.some((re) => re.test(file)),
      file + ' is loaded at runtime but no .vscodeignore negation re-includes it — it would be ' +
      'dropped from the .vsix.',
    );
  }
});

test('every path .vscodeignore re-includes still exists in the repo', () => {
  for (const file of ignoreRequiredPaths()) {
    assert.ok(
      fs.existsSync(path.join(root, file)),
      file + ' is re-included by .vscodeignore but is missing from the repo.',
    );
  }
});

test('the templates the extension reads at runtime are explicitly re-included', () => {
  const templates = [...read('src', 'controller.ts').matchAll(/read\('(template-[^']+)'\)/g)]
    .map((m) => 'media/' + m[1]);
  assert.deepEqual(templates.sort(), ['media/template-loop.md', 'media/template-todo.md']);
  const negations = ignoreNegations();
  for (const template of templates) {
    assert.ok(
      negations.some((re) => re.test(template)),
      template + ' must stay negated in .vscodeignore — src/controller.ts reads it from the ' +
      'installed extension for init, auto-heal and Sync Templates.',
    );
  }
});

test('every compiled module survives .vscodeignore, not just the entry point', () => {
  const negations = ignoreNegations();
  for (const source of fs.readdirSync(path.join(root, 'src')).filter((f) => f.endsWith('.ts'))) {
    const module = 'out/' + source.replace(/\.ts$/, '.js');
    assert.ok(
      negations.some((re) => re.test(module)),
      module + ' is compiled from src/' + source + ' and required at activation, but no ' +
      '.vscodeignore negation re-includes it.',
    );
  }
});

test('the packaging script derives the compiled modules from src/', () => {
  const script = read('scripts', 'assert-vsix-contents.sh');
  assert.match(
    script,
    /for source in src\/\*\.ts/,
    'the script must require one out/<name>.js per src/*.ts, not just the entry point.',
  );
});

test('doc and repo-housekeeping files stay out of the package', () => {
  const negations = ignoreNegations();
  const excluded = [
    'CLAUDE.md', 'DECISIONS.md', 'VERIFICATION.md', 'FAQ.md', 'language.md',
    'decisions/tooling.md', 'src/extension.ts', 'test/packaging.test.js', 'Makefile',
    'scripts/assert-vsix-contents.sh', '.loopboard/TODO.md', '.claude/rules/tests.md',
    'media/hero.jpg', 'media/screenshot-sidebar.png', 'media/screenshot-board.gif',
    'media/loopboard-icon.svg',
  ];
  for (const file of excluded) {
    assert.ok(
      !negations.some((re) => re.test(file)),
      file + ' must not be re-included by .vscodeignore — it does not ship.',
    );
  }
});

test('release.yml releases on shipped content only', () => {
  const paths = releasePaths();
  const expected = [
    'src/**',
    'media/**',
    '!media/hero.jpg',
    '!media/screenshot-sidebar.png',
    '!media/screenshot-board.gif',
    '!media/loopboard-icon.svg',
    'package.json',
    'package-lock.json',
    'README.md',
    'LICENSE',
    '.vscodeignore',
    'tsconfig.json',
    '.github/workflows/release.yml',
    '.releaserc.json',
  ];
  assert.deepEqual(paths, expected);
});

test('release.yml never triggers on repo-housekeeping paths', () => {
  const matchers = releasePaths()
    .filter((p) => !p.startsWith('!'))
    .map(globToRegExp);
  const excluded = [
    'test/gates.test.js', 'tsconfig.test.json', '.claude/rules/tests.md', '.loopboard/TODO.md',
    'CLAUDE.md', 'DECISIONS.md', 'decisions/tooling.md', 'VERIFICATION.md', 'FAQ.md',
    'language.md', 'Makefile', '.github/workflows/build.yml', '.github/workflows/publish.yml',
    '.gitignore',
  ];
  for (const file of excluded) {
    assert.ok(
      !matchers.some((re) => re.test(file)),
      'a change to ' + file + ' alone must not cut a release.',
    );
  }
});

test('media/template-*.md still trigger a release', () => {
  const matchers = releasePaths().filter((p) => !p.startsWith('!')).map(globToRegExp);
  for (const file of ['media/template-loop.md', 'media/template-todo.md', 'README.md']) {
    assert.ok(matchers.some((re) => re.test(file)), file + ' must be able to trigger a release.');
  }
});

test('.releaserc.json pins non-shipping commit types to no release', () => {
  const config = JSON.parse(read('.releaserc.json'));
  const analyzer = config.plugins.find(
    (p) => Array.isArray(p) && p[0] === '@semantic-release/commit-analyzer',
  );
  assert.ok(analyzer, '@semantic-release/commit-analyzer must be configured with releaseRules');
  const rules = analyzer[1].releaseRules;
  for (const type of ['docs', 'chore', 'ci', 'build', 'test', 'style', 'refactor']) {
    assert.ok(
      rules.some((r) => r.type === type && r.release === false),
      type + ' commits must not cut a release.',
    );
  }
});

test('custom releaseRules keep breaking changes and reverts releasable', () => {
  const config = JSON.parse(read('.releaserc.json'));
  const rules = config.plugins.find(
    (p) => Array.isArray(p) && p[0] === '@semantic-release/commit-analyzer',
  )[1].releaseRules;
  assert.ok(
    rules.some((r) => r.breaking === true && r.release === 'major'),
    'releaseRules must restate { breaking: true, release: "major" } — overriding the defaults ' +
    'drops it, and breaking changes would stop releasing.',
  );
  assert.ok(
    rules.some((r) => r.revert === true && r.release === 'patch'),
    'releaseRules must restate { revert: true, release: "patch" } for the same reason.',
  );
});

test('the vsce-listing assertion runs in the Makefile and in both workflows', () => {
  const script = /scripts\/assert-vsix-contents\.sh/;
  assert.match(read('Makefile'), script);
  assert.match(read('.github', 'workflows', 'build.yml'), script);
  assert.match(read('.github', 'workflows', 'release.yml'), script);
});

test('release.yml asserts the package contents before anything is published', () => {
  const lines = read('.github', 'workflows', 'release.yml').split('\n');
  const assertStep = lines.findIndex((l) => l.includes('assert-vsix-contents.sh'));
  const publishing = lines.findIndex(
    (l) => l.includes('gh release upload') || l.includes('vsce publish'),
  );
  assert.ok(assertStep !== -1 && publishing !== -1);
  assert.ok(
    assertStep < publishing,
    'the assertion must run before the upload/publish steps, or a failure strands a published ' +
    'GitHub Release with no .vsix asset.',
  );
});

test('the Marketplace publish is its own job, so a re-run does not redo the release work', () => {
  const lines = read('.github', 'workflows', 'release.yml').split('\n');
  const publishJob = lines.findIndex((l) => /^ {2}publish:\s*$/.test(l));
  assert.notEqual(
    publishJob, -1,
    'the Marketplace publish must be a top-level job, not a step of vsix: as a step, GitHub\'s ' +
    '"Re-run failed jobs" re-runs the whole vsix job — rebuilding, re-uploading the asset and ' +
    're-pushing the version bump — which is exactly what broke on v3.5.0.',
  );
  const body = lines.slice(publishJob).join('\n');
  assert.match(
    body, /needs:\s*\[release,\s*vsix\]/,
    'publish must need BOTH release (for the version/published outputs) and vsix (so it never ' +
    'publishes an artifact that was not uploaded to the release).',
  );
  assert.match(
    body, /if:\s*needs\.release\.outputs\.published == 'true'/,
    'publish must carry the same published gate as vsix, or a no-release push would try to ship.',
  );
  assert.ok(
    !/gh release upload|git push/.test(body),
    'the publish job must have no side effect other than the Marketplace push.',
  );
});

test('every gh call in a checkout-less job carries its repo context', () => {
  const lines = read('.github', 'workflows', 'release.yml').split('\n');
  const publishJob = lines.findIndex((l) => /^ {2}publish:\s*$/.test(l));
  const body = lines.slice(publishJob).join('\n');
  assert.ok(
    !/uses: actions\/checkout/.test(body),
    'publish is expected to stay checkout-less; if a checkout is added, gh finds the repo on its ' +
    'own and this test should be replaced rather than satisfied with a redundant GH_REPO.',
  );
  assert.match(
    body, /GH_REPO: \$\{\{ github\.repository \}\}/,
    'a gh step in a job with no checkout must be told which repo it is acting on.',
  );
});

test('the vsix job survives its own re-run: clobbering upload, guarded version bump', () => {
  const release = read('.github', 'workflows', 'release.yml');
  assert.match(
    release, /gh release upload --clobber/,
    'gh release upload has no implicit overwrite, so without --clobber a re-run dies on ' +
    '"asset under the same name already exists".',
  );
  assert.match(
    release, /git diff --quiet --cached/,
    'the version bump must be guarded: a re-run checks out the ORIGINAL triggering SHA, so the ' +
    'commit succeeds and the push is then rejected non-fast-forward against a moved main.',
  );
});

test('both Marketplace publishes skip duplicates and take the PAT from the environment', () => {
  for (const wf of ['release.yml', 'publish.yml']) {
    const text = read('.github', 'workflows', wf);
    assert.match(
      text, /vsce publish[^\n]*--skip-duplicate/,
      `${wf}: --skip-duplicate is what makes a retry after a publish that actually landed exit 0 ` +
      'instead of erroring on "version already exists". It also beats a read-only gallery ' +
      'pre-check, which the Marketplace index lag can turn into a false negative.',
    );
    assert.ok(
      !/--pat\b/.test(text),
      `${wf}: vsce reads VSCE_PAT from the environment — passing --pat puts the secret on the ` +
      'command line.',
    );
    assert.match(text, /VSCE_PAT: \$\{\{ secrets\.VSCE_PAT \}\}/, `${wf}: PAT must arrive via env:`);
  }
});

test('no workflow action is left on a Node-20 runtime', () => {
  const node24 = {
    'actions/checkout': 7,
    'actions/setup-node': 7,
    'actions/upload-artifact': 7,
    'cycjimmy/semantic-release-action': 5,
  };
  const workflows = ['release.yml', 'build.yml', 'publish.yml'];
  let seen = 0;
  for (const wf of workflows) {
    for (const line of read('.github', 'workflows', wf).split('\n')) {
      const m = line.match(/uses:\s*([\w.-]+\/[\w.-]+)@v(\d+)/);
      if (!m) continue;
      seen++;
      const [, action, major] = m;
      assert.ok(action in node24, `${wf}: unknown action ${action} — add it to the node24 table.`);
      assert.equal(
        Number(major), node24[action],
        `${wf}: ${action}@v${major} is not the verified node24 major (expected v${node24[action]}).`,
      );
    }
  }
  assert.equal(seen, 9, 'expected all 9 uses: lines across the three workflows to be checked.');
});

test('release visuals: a guarded step right after Semantic release in the release job', () => {
  const lines = read('.github', 'workflows', 'release.yml').split('\n');
  const start = lines.findIndex((l) => /^ {2}release:\s*$/.test(l));
  const end = lines.findIndex((l, i) => i > start && /^ {2}\S/.test(l));
  assert.ok(start !== -1 && end !== -1, 'release.yml must have a release job followed by another');
  const job = lines.slice(start, end).join('\n');
  const steps = job.split(/\n(?= {6}- name:)/).slice(1);
  const at = (re) => steps.findIndex((s) => re.test(s));

  const semantic = at(/uses: cycjimmy\/semantic-release-action@/);
  const node = at(/uses: actions\/setup-node@/);
  const visual = at(/run: node scripts\/release-visual\.js\s*$/m);
  assert.ok(semantic !== -1 && node !== -1 && visual !== -1);
  assert.ok(node > semantic && visual > node, 'setup-node, then the step, after Semantic release');

  const gate = "if: steps.release.outputs.new_release_published == 'true'";
  for (const step of [steps[node], steps[visual]]) {
    assert.ok(step.includes(gate), 'gated on this run actually publishing a release');
    assert.match(
      step, /^\s*continue-on-error: true\s*$/m,
      'without continue-on-error a failure fails the release job and skips vsix + publish.',
    );
  }
  assert.match(steps[node], /node-version: 22/);
  const visualStep = steps[visual];
  assert.match(visualStep, /LAST_RELEASE_VERSION: \$\{\{ steps\.release\.outputs\.last_release_version \}\}/);
  assert.match(visualStep, /NEW_RELEASE_VERSION: \$\{\{ steps\.release\.outputs\.new_release_version \}\}/);
  assert.match(visualStep, /GH_TOKEN: \$\{\{ secrets\.GITHUB_TOKEN \}\}/);

  assert.match(
    read('scripts', 'release-visual.js'),
    /run\('gh', \['release', 'edit', tag, '--notes-file', file\]\)/,
  );

  assert.match(
    job,
    /\n {4}outputs:\n {6}published: \$\{\{ steps\.release\.outputs\.new_release_published \}\}\n {6}version: \$\{\{ steps\.release\.outputs\.new_release_version \}\}\n\n/,
  );
});
