import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { parseFile } from '../src/parser.js';
import { buildMap } from '../src/graph.js';
import { renderHtml } from '../src/render.js';
import { resolveImport, buildIndex, loadAliases } from '../src/resolve.js';

function fixture(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codemap-test-'));
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  }
  return dir;
}

const JS_PROJECT = {
  'src/core.js': `export const VERSION = '1';\nexport function parse(input) {\n  return input.split(',');\n}\nexport class Tokenizer {\n  run() { return 1; }\n}\n`,
  'src/util/strings.js': `import { parse } from '../core.js';\nexport function trimAll(list) {\n  return list.map(parse);\n}\n`,
  'src/index.js': `import { Tokenizer } from './core.js';\nimport { trimAll } from './util/strings.js';\nconst main = () => trimAll([1]);\nmain();\n`,
  'src/cycle-a.js': `import { b } from './cycle-b.js';\nexport const a = () => b;\n`,
  'src/cycle-b.js': `import { a } from './cycle-a.js';\nexport const b = () => a;\n`,
  'src/ignored.test.js': `import { parse } from './core.js';\n`,
  'src/lonely.js': `${Array.from({ length: 20 }, (_, i) => `export function neverUsed${i}() {\n  return ${i};\n}`).join('\n')}\n`,
};

test('javascript parser extracts top-level symbols and imports', () => {
  const source = fs.readFileSync(path.join(fixture(JS_PROJECT), 'src/core.js'), 'utf8');
  const parsed = parseFile('src/core.js', source, 'javascript');
  const names = parsed.symbols.map((s) => s.name);
  assert.deepEqual(names, ['VERSION', 'parse', 'Tokenizer']);
  assert.equal(parsed.symbols[1].kind, 'function');
  assert.equal(parsed.symbols[1].line, 2);
});

test('javascript parser ignores nested declarations', () => {
  const source = 'export function outer() {\n  function inner() {}\n  return inner;\n}\n';
  const parsed = parseFile('a.js', source, 'javascript');
  assert.deepEqual(parsed.symbols.map((s) => s.name), ['outer']);
});

test('python parser qualifies methods with their class', () => {
  const source = 'class Repo:\n    def find(self):\n        pass\n\ndef helper():\n    pass\n';
  const parsed = parseFile('m.py', source, 'python');
  assert.deepEqual(
    parsed.symbols.map((s) => `${s.kind}:${s.name}`),
    ['class:Repo', 'method:Repo.find', 'function:helper'],
  );
});

test('go parser reads grouped imports', () => {
  const source = 'package gin\n\nimport (\n\t"fmt"\n\t"github.com/gin-gonic/gin/internal/bytesconv"\n)\n\nfunc run() {}\n';
  const parsed = parseFile('gin.go', source, 'go');
  assert.deepEqual(parsed.imports.map((i) => i.spec), ['fmt', 'github.com/gin-gonic/gin/internal/bytesconv']);
  assert.equal(parsed.symbols[0].name, 'run');
});

test('relative imports resolve to real files, including index files', () => {
  const dir = fixture({
    'src/a.js': '',
    'src/lib/index.js': '',
    'src/util.ts': '',
  });
  const index = buildIndex([
    { path: 'src/a.js', lang: 'javascript' },
    { path: 'src/lib/index.js', lang: 'javascript' },
    { path: 'src/util.ts', lang: 'typescript' },
  ]);
  assert.deepEqual(resolveImport('src/a.js', 'javascript', './lib', index, []), ['src/lib/index.js']);
  assert.deepEqual(resolveImport('src/a.js', 'javascript', './util', index, []), ['src/util.ts']);
  assert.deepEqual(resolveImport('src/a.js', 'javascript', 'lodash', index, []), []);
  void dir;
});

test('tsconfig path aliases resolve', () => {
  const dir = fixture({
    'tsconfig.json': '{\n  // comment\n  "compilerOptions": { "baseUrl": ".", "paths": { "@/*": ["src/*"] } },\n}',
    'src/db/client.ts': 'export const x = 1;\n',
  });
  const aliases = loadAliases(dir);
  const index = buildIndex([{ path: 'src/db/client.ts', lang: 'typescript' }]);
  assert.deepEqual(resolveImport('src/app.ts', 'typescript', '@/db/client', index, aliases), ['src/db/client.ts']);
});

test('go imports resolve through go.mod', () => {
  const dir = fixture({
    'go.mod': 'module example.com/gin\n\ngo 1.21\n',
    'bytesconv/b.go': 'package bytesconv\n',
    'gin.go': 'package gin\n\nimport "example.com/gin/bytesconv"\n\nfunc x() { bytesconv.ToString(nil) }\n',
  });
  const map = buildMap(dir);
  const edge = map.edges.find(
    ([s, t]) => map.nodes[s].path === 'gin.go' && map.nodes[t].path === 'bytesconv/b.go',
  );
  assert.ok(edge, 'expected gin.go -> bytesconv/b.go edge');
});

test('graph finds import cycles', () => {
  const map = buildMap(fixture(JS_PROJECT));
  assert.equal(map.cycles.length, 1);
  assert.deepEqual(map.cycles[0].sort(), ['src/cycle-a.js', 'src/cycle-b.js']);
});

test('graph ranks heavily imported files highest and flags unreferenced ones', () => {
  const map = buildMap(fixture(JS_PROJECT));
  const core = map.nodes.find((n) => n.path === 'src/core.js');
  const lonely = map.nodes.find((n) => n.path === 'src/lonely.js');
  const util = map.nodes.find((n) => n.path === 'src/util/strings.js');
  assert.ok(core.rank > util.rank, 'core.js is imported more directly');
  assert.equal(core.inDegree, 3, 'core.js is imported by strings, index and the test');
  assert.equal(lonely.deadCandidate, true);
  assert.equal(map.nodes.find((n) => n.path === 'src/index.js').isEntry, true);
});

test('buildMap counts languages and external packages', () => {
  const map = buildMap(fixture(JS_PROJECT));
  assert.equal(map.stats.languages[0].lang, 'javascript');
  assert.equal(map.stats.files, 7);
  assert.equal(map.stats.symbols, map.nodes.reduce((sum, n) => sum + n.symbolCount, 0));
});

test('rendered html embeds the graph and escapes closing script tags', () => {
  const map = buildMap(fixture({ ...JS_PROJECT, 'src/evil.js': 'export const x = "</script><b>";\n' }));
  const html = renderHtml(map);
  assert.ok(html.startsWith('<!doctype html>'));
  assert.ok(html.includes('window.__CODEMAP__'));
  assert.ok(!html.includes('</script><b>'));
  assert.ok(html.includes('src/core.js'));
});

test('mcp server speaks JSON-RPC and answers tool calls', async () => {
  const dir = fixture(JS_PROJECT);
  const child = spawn(process.execPath, [path.join(import.meta.dirname, '../bin/codemap.js'), 'mcp', dir], {
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const responses = [];
  let buffer = '';
  child.stdout.on('data', (chunk) => {
    buffer += chunk.toString();
    let newline;
    while ((newline = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (line) responses.push(JSON.parse(line));
    }
  });

  const send = (msg) => child.stdin.write(`${JSON.stringify(msg)}\n`);
  send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05' } });
  send({ jsonrpc: '2.0', method: 'notifications/initialized' });
  send({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  send({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'search_symbols', arguments: { query: 'Tokenizer' } } });
  send({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'dependents', arguments: { path: 'core.js' } } });

  await new Promise((resolve) => {
    const timer = setTimeout(resolve, 8000);
    const check = setInterval(() => {
      if (responses.length >= 4) {
        clearInterval(check);
        clearTimeout(timer);
        resolve();
      }
    }, 50);
  });
  child.kill();

  const init = responses.find((r) => r.id === 1);
  assert.equal(init.result.serverInfo.name, 'codemap');

  const tools = responses.find((r) => r.id === 2).result.tools.map((t) => t.name);
  assert.ok(tools.includes('map_overview'));
  assert.ok(tools.includes('search_symbols'));

  const search = JSON.parse(responses.find((r) => r.id === 3).result.content[0].text);
  assert.equal(search.matches[0].name, 'Tokenizer');
  assert.equal(search.matches[0].file, 'src/core.js');
  assert.equal(search.matches[0].line, 5);

  const dependents = JSON.parse(responses.find((r) => r.id === 4).result.content[0].text);
  const paths = dependents.affectedFiles.map((f) => f.path);
  assert.ok(paths.includes('src/index.js'));
  assert.ok(paths.includes('src/util/strings.js'));
});
