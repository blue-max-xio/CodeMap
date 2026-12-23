import fs from 'node:fs';
import { bold, dim, line } from '../util/log.js';
import { describeEdge, diffMaps } from '../core/diff.js';
import { parseMap } from '../core/format.js';

function readMap(file) {
  if (!fs.existsSync(file)) throw new Error(`no map at ${file}`);
  try {
    return parseMap(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    throw new Error(`${file}: ${error.message}`);
  }
}

const mark = (symbol) => (symbol === '+' ? '+' : '−');

export function runDiffCommand({ base, head, baseLabel = null, headLabel = null, json = false, exitCode = false }) {
  const before = readMap(base);
  const after = readMap(head);
  const diff = diffMaps(before, after);
  const status = diff.contractChanged && exitCode ? 1 : 0;

  if (json) {
    line(JSON.stringify(diff, null, 2));
    return status;
  }

  line(`${bold('base')}  ${baseLabel || base} (${diff.counts.base.edges} edges)`);
  line(`${bold('head')}  ${headLabel || head} (${diff.counts.head.edges} edges)`);

  if (!diff.contractChanged && !diff.nodes.added.length && !diff.nodes.removed.length
    && !diff.findings.added.length && !diff.findings.removed.length) {
    line('');
    line('no contract changes');
    return status;
  }

  const sections = [
    ['removed', diff.edges.removed, (edge) => `${describeEdge(edge)}  ${dim(edge.evidence)}  ${dim(edge.id)}`],
    ['added', diff.edges.added, (edge) => `${describeEdge(edge)}  ${dim(edge.evidence)}  ${dim(edge.id)}`],
    ['downgraded', diff.edges.changed.filter((c) => c.after.confidence !== 'high'), (c) => `${describeEdge(c.edge)}  ${c.before.evidence} → ${c.after.evidence}`],
    ['upgraded', diff.edges.changed.filter((c) => c.after.confidence === 'high'), (c) => `${describeEdge(c.edge)}  ${c.before.evidence} → ${c.after.evidence}`],
  ];

  for (const [title, entries, render] of sections) {
    if (!entries.length) continue;
    line('');
    line(bold(title));
    for (const entry of entries) line(`  ${mark(title === 'removed' || title === 'downgraded' ? '−' : '+')} ${render(entry)}`);
  }

  if (diff.nodes.added.length || diff.nodes.removed.length) {
    line('');
    line(bold('nodes'));
    for (const id of diff.nodes.removed) line(`  − ${id}`);
    for (const id of diff.nodes.added) line(`  + ${id}`);
  }

  if (diff.findings.added.length || diff.findings.removed.length) {
    line('');
    line(bold('findings'));
    for (const finding of diff.findings.removed) line(`  − ${finding.kind}  ${finding.title}`);
    for (const finding of diff.findings.added) line(`  + ${finding.kind}  ${finding.title}`);
  }

  line('');
  line(dim(`${diff.edges.added.length + diff.edges.removed.length} edge(s) added or removed, `
    + `${diff.edges.changed.length} evidence change(s)`));
  return status;
}
