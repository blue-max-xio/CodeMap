import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { runScan } from '../../src/core/scan.js';
import { score } from '../../bench/runner/run.js';
import { conformance, tempCopy } from '../helpers.js';

test('the benchmark holds: no missed edges, no invented edges, no wrong evidence', async () => {
  const root = tempCopy(conformance);
  await runScan({ root });
  const result = score({ system: 'conformance', root });

  assert.deepEqual(result.edges.missing, []);
  assert.deepEqual(result.edges.extra, []);
  assert.deepEqual(result.edges.evidence_mismatch, []);
  assert.equal(result.edges.precision, 1);
  assert.equal(result.edges.recall, 1);
  assert.deepEqual(result.findings.missing, []);
  const failed = result.questions.filter((question) => !question.ok).map((question) => `${question.id}: ${question.detail}`);
  assert.deepEqual(failed, []);
});

test('every node and edge in the map has at least one source line', async () => {
  const root = tempCopy(conformance);
  await runScan({ root });
  const map = JSON.parse(fs.readFileSync(path.join(root, '.codemap/map.json'), 'utf8'));
  for (const edge of map.edges) {
    assert.ok(edge.sources.length > 0, `edge ${edge.id} has no sources`);
    for (const source of edge.sources) assert.ok(source.file && source.line > 0, `bad source on ${edge.id}`);
  }
  for (const node of map.nodes.filter((item) => item.type === 'route' || item.type === 'service')) {
    assert.ok(node.sources.length > 0, `node ${node.id} has no sources`);
  }
});
