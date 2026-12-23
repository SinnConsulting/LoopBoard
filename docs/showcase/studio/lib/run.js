'use strict';

function pickNames(scenes, articles, wanted) {
  if (!wanted.length) return [...scenes].sort();
  const all = [...scenes, ...articles].sort();
  const unknown = wanted.filter((w) => !all.some((n) => n.startsWith(w)));
  if (unknown.length) throw new Error(`no scene starts with ${unknown.join(', ')}`);
  return all.filter((n) => wanted.some((w) => n.startsWith(w)));
}

async function runPool(names, size, job) {
  const queue = [...names];
  const failed = [];
  const worker = async () => {
    while (queue.length) {
      const name = queue.shift();
      try { await job(name); } catch (error) { failed.push({ name, error }); }
    }
  };
  await Promise.all(Array.from({ length: Math.min(size, names.length) }, worker));
  return failed.sort((a, b) => a.name.localeCompare(b.name));
}

function describeFailures(failed, total) {
  if (!failed.length) return '';
  const lines = failed.map(({ name, error }) => `  ${name}: ${String((error && error.message) || error).split('\n')[0]}`);
  return `${failed.length} of ${total} scene${total === 1 ? '' : 's'} failed\n${lines.join('\n')}`;
}

module.exports = { pickNames, runPool, describeFailures };
