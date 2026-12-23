'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { ROOT } = require('../server');
const { buildClaudeBase, buildLoopCommand, loopTerminalName } = require(path.join(ROOT, 'out-test', 'loop.js'));
const { spawnSessionName } = require(path.join(ROOT, 'out-test', 'context.js'));
const { buildRoleLoopLine, resolveRoleLoop, roleTerminalName } = require(path.join(ROOT, 'out-test', 'roleloops.js'));

const LOOP_TEXT = fs.readFileSync(path.join(ROOT, 'media', 'template-loop.md'), 'utf8');
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const SUFFIX = { orchestrator: 'h4c2' };

function spawnLine(loop, host) {
  const session = spawnSessionName(loop, 'acme-api', SUFFIX[loop] || 'k3f9');
  const orch = host.orchestratorCfg();
  const role = host.roleEntries().find((e) => e.id === loop);
  if (role) {
    const run = resolveRoleLoop(role, orch);
    return { name: roleTerminalName(role.label), cmd: role.command, shell: buildRoleLoopLine('auto', run.model, run.effort, session, role.command) };
  }
  const cmd = buildLoopCommand(LOOP_TEXT, 5, { groomConcurrency: orch.groomConcurrency, models: host.taskModels().filter((m) => m.enabled), defaults: host.defaults() });
  return { name: loopTerminalName(loop), cmd, shell: `${buildClaudeBase('auto', orch.model, session, orch.effort)} '${cmd}'` };
}

class Terminals {
  constructor(rec, host) {
    this.rec = rec;
    this.host = host;
    this.tabs = [];
    this.active = null;
  }

  find(id) { return this.tabs.find((t) => t.id === id); }

  open(model) {
    let t = this.find(model);
    if (!t) {
      const { shell, name } = spawnLine(model, this.host);
      t = { id: model, label: name, lines: [], status: null, busy: false, input: '' };
      t.lines.push(`<span class="t-prompt">acme-api</span> <span class="t-dim">$</span> <span class="t-cmd">${esc(shell)}</span>`);
      this.tabs.push(t);
    }
    this.active = model;
    return t;
  }

  boot(model) {
    const t = this.find(model);
    const { cmd } = spawnLine(model, this.host);
    t.lines.push('');
    t.lines.push('<span class="t-box">╭─────────────────────────────────╮</span>');
    t.lines.push('<span class="t-box">│</span> <span class="t-accent">✻</span> <span class="t-bold">Welcome to Claude Code!</span>        <span class="t-box">│</span>');
    t.lines.push('<span class="t-box">╰─────────────────────────────────╯</span>');
    t.lines.push(`<span class="t-dim">&gt;</span> ${esc(cmd)}`);
    t.input = '';
  }

  say(model, text) { this.find(model).lines.push(`<span class="t-bold">⏺</span> ${text}`); }
  tool(model, name, arg, result) {
    const t = this.find(model);
    t.lines.push(`<span class="t-green">⏺</span> <span class="t-bold">${esc(name)}</span>(${esc(arg)})`);
    if (result) t.lines.push(`  <span class="t-dim">⎿  ${result}</span>`);
  }
  raw(model, html) { this.find(model).lines.push(html); }
  status(model, text) { this.find(model).status = text ? `✻ ${text} <span class="t-dim">(esc to interrupt)</span>` : null; }
  busy(model, on) { this.find(model).busy = !!on; }
  close(model) {
    this.tabs = this.tabs.filter((t) => t.id !== model);
    if (this.active === model) this.active = this.tabs.length ? this.tabs[this.tabs.length - 1].id : null;
  }

  async render(rows) {
    const t = this.find(this.active);
    const list = this.tabs.map((x) => ({ label: x.label, active: x.id === this.active, busy: x.busy }));
    const max = rows || 8;
    const screen = t ? {
      lines: t.lines.slice(-max),
      status: t.status,
      input: t.lines.length > 1 ? (t.input || '') : null,
      footer: t.lines.length > 1 ? '  <span class="t-dim">⏵⏵ auto mode on</span>' : null,
    } : { lines: [] };
    await this.rec.stage(([l, s]) => window.stage.term(l, s), [list, screen]);
  }
}

module.exports = { Terminals, spawnLine };
