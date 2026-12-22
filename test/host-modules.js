'use strict';
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');

function loadHost(name, vscode) {
  const loaded = new Map();
  const load = (id) => {
    if (id === 'vscode') return vscode;
    const pure = path.join(root, 'out-test', id + '.js');
    if (fs.existsSync(pure)) return require(pure);
    if (loaded.has(id)) return loaded.get(id).exports;
    const mod = { exports: {} };
    loaded.set(id, mod);
    const source = fs.readFileSync(path.join(root, 'src', id + '.ts'), 'utf8');
    const { outputText } = ts.transpileModule(source, { compilerOptions: { module: 'commonjs', target: 'ES2022' } });
    new Function('require', 'module', 'exports', outputText)((next) => load(next.replace(/^\.\//, '')), mod, mod.exports);
    return mod.exports;
  };
  return load(name);
}

function uri(p) {
  return { path: p, fsPath: p, with: (over) => uri(over.path) };
}

function fakeFs(files, { failRename = false } = {}) {
  const missing = () => { throw new Error('ENOENT'); };
  const under = (dir) => [...files.keys()].filter((k) => k.startsWith(dir + '/')).map((k) => k.slice(dir.length + 1));
  return {
    readFile: async (u) => (files.has(u.path) ? new TextEncoder().encode(files.get(u.path)) : missing()),
    writeFile: async (u, bytes) => { files.set(u.path, new TextDecoder().decode(bytes)); },
    rename: async (from, to) => {
      if (failRename) throw new Error('read-only folder');
      files.set(to.path, files.get(from.path));
      files.delete(from.path);
    },
    stat: async (u) => {
      if (files.has(u.path)) return { size: Buffer.byteLength(files.get(u.path)), mtime: Date.now() };
      return under(u.path).length ? { size: 0, mtime: 0 } : missing();
    },
    readDirectory: async (u) => {
      const names = under(u.path);
      if (!names.length) return missing();
      const dirs = new Set(names.filter((n) => n.includes('/')).map((n) => n.split('/')[0]));
      return [...[...dirs].map((n) => [n, 2]), ...names.filter((n) => !n.includes('/')).map((n) => [n, 1])];
    },
    createDirectory: async () => {},
    delete: async (u) => { files.delete(u.path); },
  };
}

function fakeVscode(files = new Map(), over = {}) {
  return {
    FileType: { File: 1, Directory: 2 },
    Uri: { file: uri, joinPath: (base, ...parts) => uri(path.posix.join(base.path, ...parts)) },
    workspace: { fs: fakeFs(files, over) },
  };
}

module.exports = { loadHost, fakeVscode, uri };
