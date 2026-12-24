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

test('a checkout with CRLF line endings maps the same as one with LF', async () => {
  const root = tempCopy(conformance);
  for (const file of filesUnder(root)) {
    const bytes = fs.readFileSync(file);
    if (bytes.includes(0) || bytes.includes('\r\n')) continue;
    fs.writeFileSync(file, bytes.toString('utf8').replace(/\r?\n/g, '\r\n'));
  }
  await runScan({ root });
  const map = readMap(root);

  const findings = map.findings.map((finding) => finding.kind);
  assert.ok(findings.includes('env_conflicting_defaults'), findings.join(','));

  const configured = map.edges
    .filter((edge) => edge.type === 'configures')
    .flatMap((edge) => edge.attrs?.values || [edge.attrs?.value]);
  assert.ok(configured.includes('kafka:9092'), configured.join(','));
  assert.ok(configured.includes('postgres://localhost/payments'), configured.join(','));
});

function filesUnder(dir) {
  const found = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === '.codemap') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) found.push(...filesUnder(full));
    else found.push(full);
  }
  return found;
}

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

test('a rescan on a later day is byte-identical: an unchanged edge keeps its date', async () => {
  const root = tempCopy(conformance);
  try {
    await runScan({ root });
    const mapPath = path.join(root, '.codemap/map.json');
    // Age the map as if it were last scanned a week ago.
    const aged = fs
      .readFileSync(mapPath, 'utf8')
      .replace(/"generated_at": "[^"]*"/, '"generated_at": "2026-01-05T00:00:00Z"')
      .replace(/"last_verified":"[^"]*"/g, '"last_verified":"2026-01-05"');
    fs.writeFileSync(mapPath, aged);

    const result = await runScan({ root });

    assert.equal(result.written, false);
    assert.equal(fs.readFileSync(mapPath, 'utf8'), aged);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('an edge whose content changed gets a fresh date', async () => {
  const root = tempCopy(conformance);
  try {
    await runScan({ root });
    const mapPath = path.join(root, '.codemap/map.json');
    fs.writeFileSync(mapPath, fs.readFileSync(mapPath, 'utf8').replace(/"last_verified":"[^"]*"/g, '"last_verified":"2026-01-05"'));
    const source = path.join(root, 'checkout/src/orders/publish.ts');
    fs.writeFileSync(source, fs.readFileSync(source, 'utf8').replace('order.placed', 'order.placed.v2'));

    await runScan({ root });

    const map = readMap(root);
    const changed = map.edges.find((edge) => edge.to === 'topic:order.placed.v2');
    const untouched = map.edges.find((edge) => edge.to === 'package:@acme/shared');
    assert.ok(changed, 'the renamed topic edge is missing');
    assert.notEqual(changed.last_verified, '2026-01-05');
    assert.equal(untouched.last_verified, '2026-01-05');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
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
