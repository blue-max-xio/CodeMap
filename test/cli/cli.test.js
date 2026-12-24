import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { conformance, projectRoot, tempCopy } from '../helpers.js';

const bin = path.join(projectRoot, 'bin/codemap.js');
const noPosixShell = process.platform === 'win32' && 'needs a POSIX shell to close the pipe';

function cli(args, cwd) {
  return execFileSync(process.execPath, [bin, ...args], { cwd, encoding: 'utf8', env: { ...process.env, CODEMAP_DEBUG: '' } });
}

function mcp(root, requests) {
  const input = requests.map((request) => JSON.stringify(request)).join('\n');
  const output = execFileSync(process.execPath, [bin, 'mcp', root], { input: `${input}\n`, encoding: 'utf8' });
  return output
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

test('init writes a config and scan produces a map', () => {
  const dir = fs.mkdtempSync(path.join(projectRoot, '.tmp-cli-'));
  fs.cpSync(conformance, dir, { recursive: true });
  fs.rmSync(path.join(dir, '.codemap'), { recursive: true, force: true });
  try {
    cli(['init', '--yes'], dir);
    const config = fs.readFileSync(path.join(dir, '.codemap/config.yaml'), 'utf8');
    assert.match(config, /roots:/);
    cli(['scan', '--no-open'], dir);
    const map = JSON.parse(fs.readFileSync(path.join(dir, '.codemap/map.json'), 'utf8'));
    assert.equal(map.schema, 'codemap/1');
    assert.equal(map.repos.length, 5);
    assert.ok(fs.existsSync(path.join(dir, '.codemap/map.md')));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('flag suppresses an edge and --undo brings it back', () => {
  const dir = tempCopy(conformance);
  try {
    cli(['scan', '--no-open'], dir);
    const map = JSON.parse(fs.readFileSync(path.join(dir, '.codemap/map.json'), 'utf8'));
    const edge = map.edges.find((item) => item.type === 'calls');
    cli(['flag', edge.id, dir], dir);
    const suppressed = JSON.parse(fs.readFileSync(path.join(dir, '.codemap/map.json'), 'utf8'));
    assert.ok(!suppressed.edges.some((item) => item.id === edge.id));
    cli(['flag', edge.id, '--undo', dir], dir);
    const restored = JSON.parse(fs.readFileSync(path.join(dir, '.codemap/map.json'), 'utf8'));
    assert.ok(restored.edges.some((item) => item.id === edge.id));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('flag_edge through MCP suppresses the edge and rescans', () => {
  const dir = tempCopy(conformance);
  try {
    cli(['scan', '--no-open'], dir);
    const map = JSON.parse(fs.readFileSync(path.join(dir, '.codemap/map.json'), 'utf8'));
    const edge = map.edges.find((item) => item.type === 'calls' && item.evidence === 'static');
    const responses = mcp(dir, [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} },
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'flag_edge', arguments: { edge_id: edge.id, reason: 'dynamic router' } } },
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'callers_of', arguments: { route: 'POST /api/v1/orders' } } },
    ]);
    const byId = new Map(responses.map((response) => [response.id, response]));

    const flagged = JSON.parse(byId.get(2).result.content[0].text);
    assert.equal(flagged.ok, true);
    assert.equal(flagged.suppressed, 1);
    assert.equal(flagged.edges, 14);

    const callers = JSON.parse(byId.get(3).result.content[0].text);
    assert.deepEqual(callers.callers, []);

    const corrections = JSON.parse(fs.readFileSync(path.join(dir, '.codemap/corrections.json'), 'utf8'));
    assert.equal(corrections.corrections[0].reason, 'dynamic router');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the MCP server answers contract questions with sources', () => {
  const dir = tempCopy(conformance);
  try {
    cli(['scan', '--no-open'], dir);
    const responses = mcp(dir, [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} },
      { jsonrpc: '2.0', id: 2, method: 'tools/list' },
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'callers_of', arguments: { route: 'POST /api/v1/orders' } } },
      { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'who_publishes', arguments: { topic: 'order.placed' } } },
      { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'edge_evidence', arguments: { edge_id: 'e:nope' } } },
      { jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'flag_edge', arguments: { edge_id: 'e:nope', reason: 'test' } } },
    ]);
    const byId = new Map(responses.map((response) => [response.id, response]));

    const init = byId.get(1).result;
    assert.equal(init.serverInfo.name, 'codemap');

    const tools = byId.get(2).result.tools.map((tool) => tool.name);
    for (const name of ['map_overview', 'who_publishes', 'who_consumes', 'callers_of', 'writers_of', 'impact_of', 'edge_evidence', 'flag_edge']) {
      assert.ok(tools.includes(name), `missing tool ${name}`);
    }

    const callers = JSON.parse(byId.get(3).result.content[0].text);
    assert.equal(callers.callers.length, 1);
    assert.equal(callers.callers[0].service, 'service:web');
    assert.ok(callers.callers[0].sources.length >= 2);

    const publishers = JSON.parse(byId.get(4).result.content[0].text);
    assert.equal(publishers.publishers.length, 1);
    assert.equal(publishers.publishers[0].service, 'service:checkout');

    const missing = JSON.parse(byId.get(5).result.content[0].text);
    assert.match(missing.error, /no edge/);

    const flagged = JSON.parse(byId.get(6).result.content[0].text);
    assert.equal(flagged.ok, false);
    assert.match(flagged.error, /no edge/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('--undo of an unknown id fails instead of reporting a restore', () => {
  const dir = tempCopy(conformance);
  try {
    cli(['scan', '--no-open'], dir);
    let failure = null;
    try {
      cli(['flag', 'e:nope', '--undo', dir], dir);
    } catch (error) {
      failure = error;
    }
    assert.equal(failure?.status, 1);
    assert.match(failure.stdout, /no correction for e:nope/);
    assert.ok(!fs.existsSync(path.join(dir, '.codemap/corrections.json')));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('flagging an already suppressed edge says so and stays idempotent', () => {
  const dir = tempCopy(conformance);
  try {
    cli(['scan', '--no-open'], dir);
    const map = JSON.parse(fs.readFileSync(path.join(dir, '.codemap/map.json'), 'utf8'));
    const edge = map.edges.find((item) => item.type === 'calls');
    cli(['flag', edge.id, dir], dir);
    const out = cli(['flag', edge.id, dir], dir);
    assert.match(out, /already suppressed/);
    const corrections = JSON.parse(fs.readFileSync(path.join(dir, '.codemap/corrections.json'), 'utf8'));
    assert.equal(corrections.corrections.length, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a tool called without a required argument is an error, not an empty answer', () => {
  const dir = tempCopy(conformance);
  try {
    cli(['scan', '--no-open'], dir);
    const [response] = mcp(dir, [
      { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'who_publishes', arguments: {} } },
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'who_consumes', arguments: { topic: '' } } },
    ]);
    assert.equal(response.result.isError, true);
    assert.match(response.result.content[0].text, /who_publishes requires topic/);

    const [second] = mcp(dir, [
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'who_consumes', arguments: { topic: '' } } },
    ]);
    assert.equal(second.result.isError, true);
    assert.match(second.result.content[0].text, /who_consumes requires topic/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a closed stdout (codemap diff | head) is not a crash', { skip: noPosixShell }, () => {
  const dir = tempCopy(conformance);
  try {
    const edges = Array.from({ length: 4000 }, (_, index) => ({
      id: `e:${index.toString(16).padStart(12, '0')}`,
      from: 'service:web',
      to: `route:checkout:GET /x${index}`,
      type: 'calls',
      evidence: 'static',
      confidence: 'high',
      attrs: {},
      sources: [{ repo: 'checkout', file: 'src/routes/orders.ts', line: 9, role: 'to' }],
      last_verified: '2026-12-20',
    }));
    fs.writeFileSync(path.join(dir, 'base.json'), JSON.stringify({ version: 1, schema: 'codemap/1', nodes: [], edges }));
    fs.writeFileSync(path.join(dir, 'head.json'), JSON.stringify({ version: 1, schema: 'codemap/1', nodes: [], edges: [] }));
    const result = spawnSync('sh', ['-c', `"${process.execPath}" "${bin}" diff base.json head.json | head -c 100`], {
      cwd: dir,
      encoding: 'utf8',
    });
    assert.equal(result.stderr.includes('EPIPE'), false, result.stderr);
    assert.equal(result.status, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('diff names the file it could not read', () => {
  const dir = tempCopy(conformance);
  try {
    fs.writeFileSync(path.join(dir, 'broken.json'), '{ "version": 1, oops');
    let failure = null;
    try {
      cli(['diff', 'broken.json', 'broken.json'], dir);
    } catch (error) {
      failure = error;
    }
    assert.equal(failure?.status, 1);
    assert.match(failure.stdout, /broken\.json/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
