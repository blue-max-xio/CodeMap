import assert from 'node:assert/strict';
import test from 'node:test';
import { link } from '../../src/core/link.js';
import { computeFindings } from '../../src/core/findings.js';
import { impactOf } from '../../src/core/impact.js';

const now = '2026-01-01T00:00:00Z';

function fact(kind, repo, file, line, data) {
  return { kind, repo, file, line, data, evidence: 'static', extractor: 'test@1' };
}

function repos(...names) {
  return names.map((name) => ({ name, root: `/tmp/${name}`, languages: ['typescript'] }));
}

test('a literal same-repo call is static with high confidence', () => {
  const facts = [
    fact('http.route', 'api', 'src/a.ts', 3, { method: 'POST', path: '/charge', framework: 'express', exportKey: null, mount: '' }),
    fact('http.call', 'api', 'src/b.ts', 9, { method: 'POST', client: 'fetch', url: { raw: '/charge', base: null, path: '/charge' } }),
  ];
  const map = link({ facts, repos: repos('api'), generatedAt: now });
  const edge = map.edges.find((item) => item.type === 'calls');
  assert.equal(edge.evidence, 'static');
  assert.equal(edge.confidence, 'high');
  assert.equal(edge.sources.length, 2);
  assert.deepEqual(edge.sources.map((source) => source.role).sort(), ['from', 'to']);
});

test('an env base that resolves to one service is static because both ends are literal', () => {
  const facts = [
    fact('http.route', 'payments', 'app/routes.py', 6, { method: 'POST', path: '/charge', framework: 'fastapi', exportKey: null, mount: '' }),
    fact('http.call', 'checkout', 'src/api.ts', 12, {
      method: 'POST',
      client: 'axios',
      url: { raw: '${PAYMENTS_URL}/charge', base: { kind: 'env', name: 'PAYMENTS_URL' }, path: '/charge' },
    }),
    fact('env.def', 'checkout', '.env', 1, { name: 'PAYMENTS_URL', value: 'http://payments:8001', source: '.env' }),
  ];
  const map = link({ facts, repos: repos('checkout', 'payments'), generatedAt: now });
  const edge = map.edges.find((item) => item.type === 'calls');
  assert.equal(edge.from, 'service:checkout');
  assert.equal(edge.to, 'route:payments:POST /charge');
  assert.equal(edge.evidence, 'static');
  assert.equal(edge.attrs.join, 'env:PAYMENTS_URL');
});

test('two matching routes are reported as ambiguous instead of guessed silently', () => {
  const facts = [
    fact('http.route', 'a', 'src/a.ts', 1, { method: 'POST', path: '/charge', framework: 'express', exportKey: null, mount: '' }),
    fact('http.route', 'b', 'src/b.ts', 1, { method: 'POST', path: '/charge', framework: 'express', exportKey: null, mount: '' }),
    fact('http.call', 'c', 'src/c.ts', 1, { method: 'POST', client: 'fetch', url: { raw: '/charge', base: null, path: '/charge' } }),
  ];
  const map = link({ facts, repos: repos('a', 'b', 'c'), generatedAt: now });
  const edge = map.edges.find((item) => item.type === 'calls');
  assert.equal(edge.evidence, 'inferred');
  assert.equal(edge.confidence, 'medium');
  assert.equal(edge.attrs.alternatives.length, 1);
});

test('a computed topic is inferred and low confidence', () => {
  const facts = [
    fact('topic.publish', 'svc', 'src/p.ts', 4, { topic: 'computed', topic_ref: 'computed', client: 'kafkajs' }),
  ];
  const map = link({ facts, repos: repos('svc'), generatedAt: now });
  const edge = map.edges.find((item) => item.type === 'publishes');
  assert.equal(edge.evidence, 'inferred');
  assert.equal(edge.confidence, 'low');
});

test('findings name an event without consumers and conflicting defaults', () => {
  const facts = [
    fact('topic.publish', 'svc', 'src/p.ts', 4, { topic: 'order.placed', topic_ref: 'literal', client: 'kafkajs' }),
    fact('env.read', 'svc', 'src/p.ts', 8, { name: 'DB_URL', default: null }),
    fact('env.def', 'svc', '.env', 1, { name: 'DB_URL', value: 'postgres://a', source: '.env' }),
    fact('env.def', '_system', 'docker-compose.yml', 1, {
      name: 'DB_URL',
      value: 'postgres://b',
      source: 'docker-compose.yml:svc',
      compose_service: 'svc',
    }),
  ];
  const map = link({ facts, repos: repos('svc'), generatedAt: now });
  const findings = computeFindings(map.nodes, map.edges);
  const kinds = findings.map((finding) => finding.kind);
  assert.ok(kinds.includes('event_without_consumers'));
  assert.ok(kinds.includes('env_conflicting_defaults'));
});

test('impact walks backwards and reports the evidence on each hop', () => {
  const facts = [
    fact('http.route', 'payments', 'app/routes.py', 6, { method: 'POST', path: '/charge', framework: 'fastapi', exportKey: null, mount: '' }),
    fact('http.call', 'checkout', 'src/api.ts', 12, {
      method: 'POST',
      client: 'axios',
      url: { raw: '${PAYMENTS_URL}/charge', base: { kind: 'env', name: 'PAYMENTS_URL' }, path: '/charge' },
    }),
    fact('env.def', 'checkout', '.env', 1, { name: 'PAYMENTS_URL', value: 'http://payments:8001', source: '.env' }),
  ];
  const map = link({ facts, repos: repos('checkout', 'payments'), generatedAt: now });
  const impact = impactOf(map, 'env:PAYMENTS_URL', { depth: 2 });
  const ids = impact.affected.map((item) => item.id);
  assert.ok(ids.includes('route:payments:POST /charge'));
  assert.ok(ids.includes('service:checkout'));
  assert.equal(impact.summary.static + impact.summary.inferred, impact.affected.length);
});
