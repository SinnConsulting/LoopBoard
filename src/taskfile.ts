
import { TaskDetail, normalizeTags } from './model';

const META_KEYS = ['added', 'started', 'promoted', 'completed', 'link', 'depends on', 'tags', 'complexity-groomer', 'complexity-worker', 'worker'];
const DROPPED_META_KEYS = ['owner'];

function splitList(v: string): string[] {
  return v
    .split(',')
    .map((x) => x.trim())
    .filter((x) => x.length > 0);
}

function emptyDetail(raw: string): TaskDetail {
  return {
    worklog: [],
    links: [],
    dependsOn: [],
    tags: [],
    unknownLines: [],
    raw,
  };
}

function trimBlankEdges(lines: string[]): string[] {
  const out = lines.slice();
  while (out.length && out[0].trim() === '') out.shift();
  while (out.length && out[out.length - 1].trim() === '') out.pop();
  return out;
}

const KNOWN_SECTIONS = ['meta', 'problem', 'description', 'goals', 'approach', 'worklog', 'delivered'];
const STORY_SECTIONS = ['problem', 'description', 'goals', 'approach'];

function headingName(line: string): string {
  return line.replace(/^##\s+/, '').trim().toLowerCase();
}

export function draftDescription(text: string): string | undefined {
  const stripped = String(text)
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]*\[[^\]\n]*\]\(loopboard-pending:[^)\s]*\)/g, '')
    .replace(/[ \t]*\[[^\]\n]*\]\(\.loopboard\/cache\/[^)\s]*\)/g, '');
  const lines = trimBlankEdges(stripped.split('\n'));
  return lines.length > 1 ? lines.join('\n') : undefined;
}

export function draftIndexParts(title: string, text: string): { indexTitle: string; description: string | undefined } {
  const t = String(title ?? '').trim().replace(/\s+/g, ' ');
  if (!t) return { indexTitle: 'DRAFT: ' + text.trim().replace(/\s+/g, ' '), description: draftDescription(text) };
  const lines = trimBlankEdges(
    String(text)
      .replace(/\r\n?/g, '\n')
      .replace(/[ \t]*\[[^\]\n]*\]\(loopboard-pending:[^)\s]*\)/g, '')
      .replace(/[ \t]*\[[^\]\n]*\]\(\.loopboard\/cache\/[^)\s]*\)/g, '')
      .split('\n'),
  );
  return { indexTitle: 'DRAFT: ' + t, description: lines.length ? lines.join('\n') : undefined };
}

export function parseTaskFile(text: string): TaskDetail {
  const detail = emptyDetail(text);
  const lines = text.split('\n');

  let i = 0;
  while (i < lines.length && !/^##\s+/.test(lines[i])) i++;

  while (i < lines.length) {
    const heading = lines[i];
    const name = headingName(heading);
    const body: string[] = [];
    const story = STORY_SECTIONS.includes(name);
    i++;
    while (i < lines.length && !(/^##\s+/.test(lines[i]) && (!story || KNOWN_SECTIONS.includes(headingName(lines[i]))))) {
      body.push(lines[i]);
      i++;
    }

    switch (name) {
      case 'meta': {
        for (const line of body) {
          if (line.trim() === '') continue;
          const kv = line.match(/^\s*-\s+([A-Za-z][A-Za-z -]*?):\s?([\s\S]*)$/);
          const key = kv ? kv[1].trim().toLowerCase() : '';
          if (kv && DROPPED_META_KEYS.includes(key)) {
          } else if (kv && META_KEYS.includes(key)) {
            const v = kv[2].trim();
            switch (key) {
              case 'added': detail.added = v; break;
              case 'started': detail.started = v; break;
              case 'promoted': detail.promoted = v; break;
              case 'completed': detail.completed = v; break;
              case 'link': detail.links = splitList(v); break;
              case 'depends on': detail.dependsOn = splitList(v); break;
              case 'tags': detail.tags = normalizeTags(splitList(v)); break;
              case 'complexity-groomer': if (v) detail.complexityGroomer = v; break;
              case 'complexity-worker': if (v) detail.complexityWorker = v; break;
              case 'worker': if (v) detail.worker = v; break;
            }
          } else {
            detail.unknownLines.push(line);
          }
        }
        break;
      }
      case 'problem': {
        const b = trimBlankEdges(body);
        if (b.length) detail.problem = b.join('\n');
        break;
      }
      case 'description': {
        const b = trimBlankEdges(body);
        if (b.length) detail.description = b.join('\n');
        break;
      }
      case 'goals': {
        const b = trimBlankEdges(body);
        if (b.length) detail.goals = b.join('\n');
        break;
      }
      case 'approach': {
        const b = trimBlankEdges(body);
        if (b.length) detail.approach = b.join('\n');
        break;
      }
      case 'worklog': {
        let current: string[] | null = null;
        for (const line of body) {
          if (line.trim() === '') continue;
          const m = line.match(/^\s*-\s+(.*)$/);
          if (m) {
            if (current) detail.worklog.push(current.join('\n'));
            current = [m[1].trim()];
          } else if (current) {
            current.push(line);
          } else {
            detail.unknownLines.push(line);
          }
        }
        if (current) detail.worklog.push(current.join('\n'));
        break;
      }
      case 'delivered': {
        const b = trimBlankEdges(body);
        if (b.length) detail.delivered = b.join('\n');
        break;
      }
      default: {
        detail.unknownLines.push(heading, ...body);
        break;
      }
    }
  }

  return detail;
}

export function serializeTaskFile(detail: TaskDetail, title: string, id: string): string {
  const blocks: string[] = [`# ${title} (${id})`];

  const meta: string[] = [];
  if (detail.added) meta.push(`- added: ${detail.added}`);
  if (detail.started) meta.push(`- started: ${detail.started}`);
  if (detail.promoted) meta.push(`- promoted: ${detail.promoted}`);
  if (detail.completed) meta.push(`- completed: ${detail.completed}`);
  if (detail.links.length) meta.push(`- link: ${detail.links.join(', ')}`);
  if (detail.dependsOn.length) meta.push(`- depends on: ${detail.dependsOn.join(', ')}`);
  if (detail.tags.length) meta.push(`- tags: ${detail.tags.join(', ')}`);
  if (detail.complexityGroomer) meta.push(`- complexity-groomer: ${detail.complexityGroomer}`);
  if (detail.complexityWorker) meta.push(`- complexity-worker: ${detail.complexityWorker}`);
  if (detail.worker) meta.push(`- worker: ${detail.worker}`);
  if (meta.length) blocks.push(['## Meta', ...meta].join('\n'));

  if (detail.problem) blocks.push(`## Problem\n\n${detail.problem}`);
  if (detail.description) blocks.push(`## Description\n\n${detail.description}`);
  if (detail.goals) blocks.push(`## Goals\n\n${detail.goals}`);
  if (detail.approach) blocks.push(`## Approach\n\n${detail.approach}`);
  if (detail.worklog.length) {
    const worklogLines = detail.worklog.flatMap((d) => {
      const [first, ...rest] = d.split('\n');
      return [`- ${first}`, ...rest];
    });
    blocks.push(['## Worklog', ...worklogLines].join('\n'));
  }
  if (detail.delivered) blocks.push(`## Delivered\n\n${detail.delivered}`);

  const unknown = trimBlankEdges(detail.unknownLines);
  if (unknown.length) blocks.push(unknown.join('\n'));

  return blocks.join('\n\n').replace(/\s+$/, '') + '\n';
}
