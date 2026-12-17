import fs from 'node:fs';
import path from 'node:path';
import { walk } from './walk.js';
import { parseFile } from './parser.js';
import { buildIndex, loadAliases, loadGoModule, resolveImport } from './resolve.js';
import { gitChurn } from './git.js';
import { LANGS } from './langs.js';

const TEST_RE = /(^|\/)(tests?|__tests__|spec|specs|e2e)\/|\.(test|spec)\.[a-z]+$|(^|\/)test_[^/]+\.py$|_test\.(go|py|rb)$|Test\.(java|kt|cs)$/;
const ENTRY_RE = /(^|\/)(main|index|app|server|cli|program|mod)\.(ts|tsx|js|jsx|mjs|cjs|py|go|rs|java|kt|rb|php|c|cpp)$|(^|\/)(cmd|bin)\//;

function isTestFile(p) {
  return TEST_RE.test(p);
}

function isEntryFile(p) {
  return ENTRY_RE.test(p) || /(^|\/)(main|lib)\.rs$/.test(p);
}

function topDir(p, depth = 2) {
  const parts = p.split('/');
  if (parts.length === 1) return '.';
  return parts.slice(0, Math.min(depth, parts.length - 1)).join('/');
}

function pagerank(n, edges, { damping = 0.85, iterations = 40 } = {}) {
  const outDegree = new Float64Array(n);
  for (const [s] of edges) outDegree[s]++;
  let rank = new Float64Array(n).fill(1 / n);
  for (let it = 0; it < iterations; it++) {
    const next = new Float64Array(n).fill((1 - damping) / n);
    let dangling = 0;
    for (let i = 0; i < n; i++) if (outDegree[i] === 0) dangling += rank[i];
    for (const [s, t] of edges) next[t] += (damping * rank[s]) / outDegree[s];
    for (let i = 0; i < n; i++) if (outDegree[i] === 0) next[i] += (damping * dangling) / n;
    rank = next;
  }
  let max = 0;
  for (let i = 0; i < n; i++) max = Math.max(max, rank[i]);
  if (max > 0) for (let i = 0; i < n; i++) rank[i] /= max;
  return rank;
}

// Iterative Tarjan: recursion blows the stack on large repos.
function findCycles(n, adjacency) {
  const index = new Int32Array(n).fill(-1);
  const low = new Int32Array(n).fill(0);
  const onStack = new Uint8Array(n);
  const stack = [];
  const sccs = [];
  let counter = 0;

  for (let start = 0; start < n; start++) {
    if (index[start] !== -1) continue;
    const work = [[start, 0]];
    while (work.length) {
      const frame = work[work.length - 1];
      const v = frame[0];
      if (frame[1] === 0) {
        index[v] = low[v] = counter++;
        stack.push(v);
        onStack[v] = 1;
      }
      let recursed = false;
      const neighbors = adjacency[v] || [];
      while (frame[1] < neighbors.length) {
        const w = neighbors[frame[1]++];
        if (index[w] === -1) {
          work.push([w, 0]);
          recursed = true;
          break;
        }
        if (onStack[w]) low[v] = Math.min(low[v], index[w]);
      }
      if (recursed) continue;
      if (low[v] === index[v]) {
        const scc = [];
        let w;
        do {
          w = stack.pop();
          onStack[w] = 0;
          scc.push(w);
        } while (w !== v);
        if (scc.length > 1) sccs.push(scc.reverse());
      }
      work.pop();
      if (work.length) {
        const parent = work[work.length - 1][0];
        low[parent] = Math.min(low[parent], low[v]);
      }
    }
  }
  return sccs;
}

export function buildMap(root, { since = '24 months ago', includeTests = true } = {}) {
  const files = walk(root);
  const index = buildIndex(files);
  index.goModule = loadGoModule(root);
  const aliases = loadAliases(root);
  const churn = gitChurn(root, { since });

  const nodes = [];
  const nodeIndex = new Map();
  for (const file of files) {
    let source;
    try {
      source = fs.readFileSync(path.join(root, file.path), 'utf8');
    } catch {
      continue;
    }
    const parsed = parseFile(file.path, source, file.lang);
    const churnEntry = churn.byPath.get(file.path);
    const node = {
      path: file.path,
      lang: file.lang,
      loc: parsed.loc,
      bytes: parsed.bytes,
      symbols: parsed.symbols,
      importsExternal: [],
      churnCommits: churnEntry?.commits || 0,
      churnRecency: churnEntry?.recency || 0,
      isTest: isTestFile(file.path),
      isEntry: isEntryFile(file.path),
      dir: topDir(file.path),
    };
    nodeIndex.set(file.path, nodes.length);
    nodes.push({ node, parsed });
  }

  const edgeSet = new Set();
  const edges = [];
  const externalCounts = new Map();
  for (const { node, parsed } of nodes) {
    const sourceIdx = nodeIndex.get(node.path);
    const externals = new Set();
    for (const imp of parsed.imports) {
      const targets = resolveImport(node.path, node.lang, imp.spec, index, aliases);
      if (!targets.length) {
        const name = imp.spec.startsWith('.') ? null : imp.spec;
        if (name) externals.add(name.split('/')[0].startsWith('@') ? name.split('/').slice(0, 2).join('/') : name.split('/')[0]);
        continue;
      }
      for (const target of targets) {
        if (target === node.path) continue;
        const key = `${sourceIdx}:${nodeIndex.get(target)}`;
        if (edgeSet.has(key)) continue;
        edgeSet.add(key);
        edges.push([sourceIdx, nodeIndex.get(target)]);
      }
    }
    node.importsExternal = [...externals].slice(0, 40);
    for (const name of externals) externalCounts.set(name, (externalCounts.get(name) || 0) + 1);
  }

  const n = nodes.length;
  const adjacency = Array.from({ length: n }, () => []);
  const reverse = Array.from({ length: n }, () => []);
  for (const [s, t] of edges) {
    adjacency[s].push(t);
    reverse[t].push(s);
  }

  const rank = pagerank(n, edges);
  const maxChurn = Math.max(1, ...nodes.map((x) => x.node.churnCommits));

  const out = [];
  for (let i = 0; i < n; i++) {
    const { node } = nodes[i];
    const churnNorm = node.churnCommits / maxChurn;
    const risk = rank[i] * (0.35 + 0.65 * churnNorm);
    out.push({
      id: i,
      path: node.path,
      lang: node.lang,
      loc: node.loc,
      dir: node.dir,
      symbols: node.symbols.slice(0, 60),
      symbolCount: node.symbols.length,
      external: node.importsExternal.slice(0, 15),
      inDegree: reverse[i].length,
      outDegree: adjacency[i].length,
      rank: Number(rank[i].toFixed(4)),
      churn: node.churnCommits,
      churnRecency: Number(node.churnRecency.toFixed(3)),
      risk: Number(risk.toFixed(4)),
      isTest: node.isTest,
      isEntry: node.isEntry,
      deadCandidate:
        reverse[i].length === 0 &&
        !node.isTest &&
        !node.isEntry &&
        node.loc > 15 &&
        !/^(page|route|layout|loading|error)\.(tsx|ts|jsx|js)$/.test(path.basename(node.path)),
    });
  }

  const cycles = findCycles(n, adjacency)
    .filter((scc) => scc.length > 1)
    .sort((a, b) => b.length - a.length)
    .slice(0, 50)
    .map((scc) => scc.map((i) => out[i].path));

  const languages = Object.entries(
    out.reduce((acc, node) => {
      acc[node.lang] = acc[node.lang] || { lang: node.lang, label: LANGS[node.lang]?.label || node.lang, files: 0, loc: 0 };
      acc[node.lang].files++;
      acc[node.lang].loc += node.loc;
      return acc;
    }, {}),
  )
    .map(([, v]) => v)
    .sort((a, b) => b.loc - a.loc);

  const dirMap = new Map();
  for (const node of out) {
    const entry = dirMap.get(node.dir) || { path: node.dir, files: 0, loc: 0, rank: 0 };
    entry.files++;
    entry.loc += node.loc;
    entry.rank += node.rank;
    dirMap.set(node.dir, entry);
  }
  const dirEdges = new Map();
  for (const [s, t] of edges) {
    const a = out[s].dir;
    const b = out[t].dir;
    if (a === b) continue;
    const key = `${a}\u0000${b}`;
    dirEdges.set(key, (dirEdges.get(key) || 0) + 1);
  }

  const stats = {
    files: out.length,
    loc: out.reduce((sum, node) => sum + node.loc, 0),
    symbols: out.reduce((sum, node) => sum + node.symbolCount, 0),
    edges: edges.length,
    externalDeps: externalCounts.size,
    languages,
    cycles: cycles.length,
    entrypoints: out.filter((node) => node.isEntry).length,
    deadCandidates: out.filter((node) => node.deadCandidate).length,
    tests: out.filter((node) => node.isTest).length,
    churnAvailable: churn.available,
    churnCommits: churn.commits || 0,
  };

  return {
    root,
    generatedAt: new Date().toISOString(),
    stats,
    nodes: out,
    edges,
    cycles,
    dirs: [...dirMap.values()].sort((a, b) => b.rank - a.rank),
    dirEdges: [...dirEdges.entries()].map(([key, count]) => {
      const [a, b] = key.split('\u0000');
      return [a, b, count];
    }),
    topExternal: [...externalCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 30)
      .map(([name, count]) => ({ name, count })),
    nodeIndex,
  };
}

export function directoryRollup(map) {
  return map.dirs
    .map((dir) => ({
      dir: dir.path,
      files: dir.files,
      loc: dir.loc,
      importance: Number(dir.rank.toFixed(2)),
      dependsOn: map.dirEdges
        .filter(([a]) => a === dir.path)
        .sort((x, y) => y[2] - x[2])
        .slice(0, 8)
        .map(([, b, count]) => `${b} (${count})`),
    }))
    .slice(0, 40);
}
