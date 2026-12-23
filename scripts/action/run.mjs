import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { diffMaps, describeEdge } from '../../src/core/diff.js';

const env = process.env;
const root = path.resolve(env.INPUT_PATH || '.');
const baseRef = env.INPUT_BASE_REF || env.BASE_SHA || '';
const shouldComment = (env.INPUT_COMMENT || 'true') === 'true';
const failOnChange = (env.INPUT_FAIL_ON_CHANGE || 'false') === 'true';
const debug = process.argv.includes('--debug') || (env.INPUT_DEBUG || 'false') === 'true';
const mapPath = path.join(root, '.codemap', 'map.json');
const bin = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../bin/codemap.js');

function sh(cmd, args, opts = {}) {
  return execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts });
}

function readBaseMap() {
  if (!baseRef) return null;
  const rel = path.relative(process.cwd(), mapPath).split(path.sep).join('/');
  for (const ref of [baseRef, `origin/${baseRef}`]) {
    try {
      const raw = sh('git', ['show', `${ref}:${rel}`]);
      return { ref, map: JSON.parse(raw) };
    } catch {
      continue;
    }
  }
  return null;
}

function scan() {
  sh(process.execPath, [bin, 'scan', root, '--no-open'], { stdio: ['ignore', 'pipe', 'inherit'] });
  return JSON.parse(fs.readFileSync(mapPath, 'utf8'));
}

function render(diff, base) {
  if (!base) return 'No `map.json` on the base branch, so this PR establishes the map.\n';
  const { edges, nodes, findings } = diff;
  if (!diff.contractChanged && !nodes.added.length && !nodes.removed.length
    && !findings.added.length && !findings.removed.length) {
    return 'No contract changes.\n';
  }
  const out = ['| | contract | evidence |', '| --- | --- | --- |'];
  for (const edge of edges.removed) out.push(`| removed | ${describeEdge(edge)} | ${edge.evidence} |`);
  for (const edge of edges.added) out.push(`| added | ${describeEdge(edge)} | ${edge.evidence} |`);
  for (const change of edges.changed) {
    out.push(`| ${change.after.confidence === 'high' ? 'upgraded' : 'downgraded'} | ${describeEdge(change.edge)} | ${change.before.evidence} → ${change.after.evidence} |`);
  }
  if (findings.added.length) {
    out.push('', 'New findings:', '');
    for (const finding of findings.added) out.push(`- \`${finding.kind}\` ${finding.title}`);
  }
  if (nodes.added.length || nodes.removed.length) {
    out.push('', `${nodes.added.length} node(s) added, ${nodes.removed.length} removed.`);
  }
  return out.join('\n') + '\n';
}

function comment(body) {
  const marker = '<!-- codemap -->';
  const text = `${marker}\n**codemap** — contracts changed by this PR\n\n${body}`;
  const repo = env.GITHUB_REPOSITORY;
  const issue = env.PR_NUMBER;
  if (!repo || !issue) {
    console.log('no PR context, printing instead:\n');
    console.log(text);
    return;
  }
  const existing = JSON.parse(
    sh('gh', ['api', `repos/${repo}/issues/${issue}/comments`, '--paginate']),
  ).find((c) => c.body && c.body.startsWith(marker));
  if (existing) {
    sh('gh', ['api', '-X', 'PATCH', `repos/${repo}/issues/comments/${existing.id}`, '-f', `body=${text}`]);
    return;
  }
  sh('gh', ['api', '-X', 'POST', `repos/${repo}/issues/${issue}/comments`, '-f', `body=${text}`]);
}

function main() {
  const base = readBaseMap();
  const head = scan();
  const diff = diffMaps(base?.map ?? null, head);
  const body = render(diff, base?.map ?? null);

  console.log(body);
  if (shouldComment) comment(body);
  if (env.GITHUB_STEP_SUMMARY) fs.appendFileSync(env.GITHUB_STEP_SUMMARY, `## codemap\n\n${body}\n`);
  if (failOnChange && diff.contractChanged) {
    console.error('codemap: contract changed and fail-on-change is set');
    process.exit(1);
  }
}

// A failing scan already printed its own one-line reason; the stack is for
// whoever is debugging the action itself.
function firstLine(error) {
  const printed = (error.stdout || '').trim() || (error.stderr || '').trim();
  if (printed) return printed.split('\n')[0];
  return String(error.message || error).split('\n')[0];
}

try {
  main();
} catch (error) {
  console.error(`codemap: ${firstLine(error)}`);
  if (debug) console.error(error.stack);
  process.exit(1);
}
