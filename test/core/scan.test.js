import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { runScan } from '../../src/core/scan.js';
import { addCorrection } from '../../src/core/corrections.js';
import { conformance, readMap, tempCopy } from '../helpers.js';

test('scanning the conformance system produces the expected cross-repo edges', async () => {
  const root = tempCopy(conformance);
  await runScan({ root });
  const map = readMap(root);

  const calls = map.edges.filter((edge) => edge.type === 'calls').map((edge) => `${edge.from}->${edge.to}:${edge.evidence}`);
  assert.ok(calls.includes('service:web->route:checkout:POST /api/v1/orders:static'), calls.join('\n'));

  const publishes = map.edges.filter((edge) => edge.type === 'publishes').map((edge) => edge.to);
  assert.ok(publishes.includes('topic:order.placed'));
  const consumes = map.edges.filter((edge) => edge.type === 'consumes').map((edge) => edge.from);
  assert.ok(consumes.includes('service:accounting'));

  const imports = map.edges.filter((edge) => edge.type === 'imports').map((edge) => edge.to);
  assert.ok(imports.includes('package:@acme/shared'));

  const findings = map.findings.map((finding) => finding.kind);
  assert.ok(findings.includes('env_conflicting_defaults'), findings.join(','));
});

test('an idle rescan writes identical bytes', async () => {
  const root = tempCopy(conformance);
  await runScan({ root });
  const first = fs.readFileSync(path.join(root, '.codemap/map.json'), 'utf8');
  const result = await runScan({ root });
  const second = fs.readFileSync(path.join(root, '.codemap/map.json'), 'utf8');
  assert.equal(first, second);
  assert.equal(result.written, false);
  assert.equal(result.counts.extracted, 0);
});

test('the cache only re-extracts files that changed', async () => {
  const root = tempCopy(conformance);
  await runScan({ root });
  fs.appendFileSync(path.join(root, 'web/src/index.ts'), '\n// touched\n');
  const result = await runScan({ root });
  assert.equal(result.counts.extracted, 1);
  assert.ok(result.counts.reused > 0);
});

test('a flagged edge disappears from the map and is counted', async () => {
  const root = tempCopy(conformance);
  await runScan({ root });
  const before = readMap(root);
  const edge = before.edges.find((item) => item.type === 'calls');
  addCorrection(root, { edgeId: edge.id, action: 'suppress', reason: 'test' });
  const result = await runScan({ root });
  const after = result.map;
  assert.equal(after.stats.suppressed, 1);
  assert.ok(!after.edges.some((item) => item.id === edge.id));
});

test('a missing root is named in the error', async () => {
  const root = tempCopy(conformance);
  fs.writeFileSync(
    path.join(root, '.codemap/config.yaml'),
    'version: 1\nroots:\n  - path: checkout\n    name: checkout\n  - path: ghost-service\n    name: ghost\n',
  );
  await assert.rejects(
    () => runScan({ root }),
    (error) => {
      assert.match(error.message, /ghost-service/);
      assert.doesNotMatch(error.message, /: ,$/);
      return true;
    },
  );
});
