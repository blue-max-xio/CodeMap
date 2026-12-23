#!/usr/bin/env node
// Scores a scanned system against its hand-written ground truth. Precision is
// what the map claims, recall is what it misses; evidence agreement is reported
// separately so a correct edge with the wrong class is visible, not hidden.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createContext, handleTool } from '../../src/mcp/tools.js';
import { runScan } from '../../src/core/scan.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const benchRoot = path.resolve(here, '..');

function loadTruth(system) {
  return JSON.parse(fs.readFileSync(path.join(benchRoot, 'ground-truth', `${system}.json`), 'utf8'));
}

function edgeKey(edge) {
  return `${edge.type}|${edge.from}|${edge.to}`;
}

function values(payload, field) {
  const list = payload[field] || [];
  return list.map((item) => (typeof item === 'string' ? item : item.service || item.id));
}

function checkQuestion(ctx, question) {
  const answer = handleTool(ctx, question.tool, question.args || {});
  if (answer.error) return { id: question.id, ok: false, detail: answer.error };
  const failures = [];
  for (const [field, expected] of Object.entries(question.expect || {})) {
    if (Array.isArray(expected)) {
      const actual = values(answer, field);
      for (const value of expected) if (!actual.includes(value)) failures.push(`${field} is missing ${value}`);
    } else if (answer[field] !== expected) {
      failures.push(`${field} is ${JSON.stringify(answer[field])}, expected ${JSON.stringify(expected)}`);
    }
  }
  return { id: question.id, ok: failures.length === 0, detail: failures.join('; ') };
}

export function score({ system, root }) {
  const truth = loadTruth(system);
  const ctx = createContext(root);
  const map = ctx.map;

  const expected = new Set(truth.edges.map(edgeKey));
  const actual = new Map(map.edges.map((edge) => [edgeKey(edge), edge]));

  const matched = [...expected].filter((key) => actual.has(key));
  const missing = [...expected].filter((key) => !actual.has(key));
  const extra = [...actual.keys()].filter((key) => !expected.has(key));

  const evidenceMismatch = matched.filter((key) => {
    const want = truth.edges.find((edge) => edgeKey(edge) === key).evidence;
    return actual.get(key).evidence !== want;
  });

  const findingKinds = new Set(map.findings.map((finding) => `${finding.kind}:${(finding.nodes || [])[0]}`));
  const missingFindings = truth.findings.filter((entry) => !findingKinds.has(entry));

  const questions = truth.questions.map((question) => checkQuestion(ctx, question));

  return {
    system,
    edges: {
      expected: expected.size,
      actual: actual.size,
      precision: actual.size ? matched.length / actual.size : 1,
      recall: expected.size ? matched.length / expected.size : 1,
      missing,
      extra,
      evidence_mismatch: evidenceMismatch,
    },
    findings: { expected: truth.findings.length, missing: missingFindings },
    questions,
  };
}

function pct(value) {
  return `${(value * 100).toFixed(1)}%`;
}

function report(result) {
  const lines = [];
  lines.push(`${result.system}`);
  lines.push(`  edges    precision ${pct(result.edges.precision)}  recall ${pct(result.edges.recall)}  (${result.edges.actual} found, ${result.edges.expected} expected)`);
  if (result.edges.missing.length) {
    lines.push('  missed edges:');
    for (const key of result.edges.missing) lines.push(`    - ${key}`);
  }
  if (result.edges.extra.length) {
    lines.push('  unexpected edges:');
    for (const key of result.edges.extra) lines.push(`    + ${key}`);
  }
  if (result.edges.evidence_mismatch.length) {
    lines.push('  wrong evidence class:');
    for (const key of result.edges.evidence_mismatch) lines.push(`    ~ ${key}`);
  }
  if (result.findings.missing.length) {
    lines.push('  missed findings:');
    for (const entry of result.findings.missing) lines.push(`    - ${entry}`);
  }
  const failed = result.questions.filter((question) => !question.ok);
  lines.push(`  questions ${result.questions.length - failed.length}/${result.questions.length}`);
  for (const question of failed) lines.push(`    ✗ ${question.id}: ${question.detail}`);
  return lines.join('\n');
}

// The fixture is scanned into a temp copy, so a bench run never writes into the
// repository and the fixture keeps no generated map that could drift.
const args = process.argv.slice(2);
const systems = args.length ? args : ['conformance'];
let failed = false;
for (const system of systems) {
  const source = path.join(benchRoot, 'systems', system);
  if (!fs.existsSync(path.join(source, '.codemap/config.yaml'))) {
    console.error(`${system}: no fixture at ${path.relative(process.cwd(), source)}`);
    failed = true;
    continue;
  }
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `codemap-bench-${system}-`));
  try {
    fs.cpSync(source, root, { recursive: true });
    fs.rmSync(path.join(root, '.codemap/map.json'), { force: true });
    fs.rmSync(path.join(root, '.codemap/map.md'), { force: true });
    fs.rmSync(path.join(root, '.codemap/.cache'), { recursive: true, force: true });
    await runScan({ root });
    const result = score({ system, root });
    console.log(report(result));
    if (result.edges.recall < 1 || result.edges.precision < 1 || result.edges.evidence_mismatch.length || result.questions.some((q) => !q.ok)) {
      failed = true;
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}
process.exitCode = failed ? 1 : 0;
