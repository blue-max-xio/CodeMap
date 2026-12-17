import readline from 'node:readline';
import { buildMap, directoryRollup } from './graph.js';

const SERVER_INFO = { name: 'codemap', version: '0.1.0' };

function text(payload) {
  return {
    content: [{ type: 'text', text: typeof payload === 'string' ? payload : JSON.stringify(payload, null, 2) }],
  };
}

function makeTools(map) {
  const byPath = new Map(map.nodes.map((n, i) => [n.path, { node: n, index: i }]));
  const importers = map.nodes.map(() => []);
  const deps = map.nodes.map(() => []);
  for (const [s, t] of map.edges) {
    importers[t].push(s);
    deps[s].push(t);
  }

  const resolvePath = (input) => {
    if (!input) return null;
    const clean = input.replace(/^\.\//, '').replace(/\\/g, '/');
    if (byPath.has(clean)) return byPath.get(clean);
    const matches = map.nodes
      .map((n, i) => ({ node: n, index: i }))
      .filter(({ node }) => node.path === clean || node.path.endsWith(`/${clean}`) || node.path.includes(clean));
    return matches.length ? matches[0] : null;
  };

  const walk = (start, adjacency, depth) => {
    const seen = new Map();
    let frontier = [start];
    for (let d = 1; d <= depth && frontier.length; d++) {
      const next = [];
      for (const i of frontier) {
        for (const j of adjacency[i]) {
          if (seen.has(j) || j === start) continue;
          seen.set(j, d);
          next.push(j);
        }
      }
      frontier = next;
    }
    return [...seen.entries()].map(([i, d]) => ({ path: map.nodes[i].path, distance: d }));
  };

  return [
    {
      name: 'map_overview',
      description:
        'High-level architecture summary of the repository: size, languages, most important files (by import centrality), ' +
        'import cycles, top external dependencies and per-module breakdown. Start here.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      handler: () =>
        text({
          repo: map.root,
          stats: {
            files: map.stats.files,
            lines: map.stats.loc,
            symbols: map.stats.symbols,
            importEdges: map.stats.edges,
            cycles: map.stats.cycles,
            externalDependencies: map.stats.externalDeps,
          },
          languages: map.stats.languages,
          mostImportantFiles: map.nodes
            .slice()
            .sort((a, b) => b.rank - a.rank)
            .slice(0, 15)
            .map((n) => ({ path: n.path, importers: n.inDegree, symbols: n.symbolCount, lines: n.loc })),
          modules: directoryRollup(map).slice(0, 15),
          topExternalDependencies: map.topExternal.slice(0, 15),
          importCycles: map.cycles.slice(0, 8),
        }),
    },
    {
      name: 'search_symbols',
      description:
        'Find functions, classes, types and methods by name across the whole repository. Returns file paths with line numbers ' +
        'so you can jump straight to the definition instead of grepping.',
      inputSchema: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Case-insensitive substring of a symbol name' },
          limit: { type: 'number', description: 'Max results (default 25)' },
        },
        required: ['query'],
      },
      handler: ({ query, limit }) => {
        const needle = String(query || '').toLowerCase();
        const results = [];
        for (const node of map.nodes) {
          for (const sym of node.symbols) {
            if (!sym.name.toLowerCase().includes(needle)) continue;
            results.push({ name: sym.name, kind: sym.kind, file: node.path, line: sym.line, lang: node.lang });
            if (results.length >= (limit || 25) * 4) break;
          }
        }
        results.sort((a, b) => a.name.length - b.name.length);
        return text({ query, matches: results.slice(0, limit || 25) });
      },
    },
    {
      name: 'file_info',
      description:
        'Everything known about one file: language, size, symbols with line numbers, what it imports, who imports it, ' +
        'commit churn and importance score.',
      inputSchema: {
        type: 'object',
        properties: { path: { type: 'string', description: 'Repo-relative path, or a unique suffix' } },
        required: ['path'],
      },
      handler: ({ path }) => {
        const hit = resolvePath(path);
        if (!hit) return text({ error: `No file matched "${path}"` });
        const { node, index } = hit;
        return text({
          path: node.path,
          language: node.lang,
          lines: node.loc,
          module: node.dir,
          importance: node.rank,
          commits: node.churn,
          symbols: node.symbols.map((s) => `${s.kind} ${s.name} :${s.line}`),
          imports: deps[index].map((i) => map.nodes[i].path),
          importedBy: importers[index].map((i) => map.nodes[i].path),
          externalPackages: node.external,
        });
      },
    },
    {
      name: 'dependents',
      description:
        'Transitive reverse dependencies: every file that would be affected if you changed this file. Use before editing ' +
        'a shared module to understand blast radius.',
      inputSchema: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          depth: { type: 'number', description: 'How many hops (default 2)' },
        },
        required: ['path'],
      },
      handler: ({ path, depth }) => {
        const hit = resolvePath(path);
        if (!hit) return text({ error: `No file matched "${path}"` });
        return text({
          path: hit.node.path,
          affectedFiles: walk(hit.index, importers, Math.min(6, depth || 2)),
        });
      },
    },
    {
      name: 'dependencies',
      description: 'Transitive dependencies of a file: what it pulls in, directly and indirectly.',
      inputSchema: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          depth: { type: 'number', description: 'How many hops (default 2)' },
        },
        required: ['path'],
      },
      handler: ({ path, depth }) => {
        const hit = resolvePath(path);
        if (!hit) return text({ error: `No file matched "${path}"` });
        return text({
          path: hit.node.path,
          dependsOn: walk(hit.index, deps, Math.min(6, depth || 2)),
        });
      },
    },
    {
      name: 'hotspots',
      description:
        'Files that are both heavily depended on and frequently changed — where bugs concentrate and where review ' +
        'attention pays off most.',
      inputSchema: {
        type: 'object',
        properties: { limit: { type: 'number', description: 'Max results (default 15)' } },
      },
      handler: ({ limit }) =>
        text({
          churnAvailable: map.stats.churnAvailable,
          hotspots: map.nodes
            .filter((n) => !n.isTest)
            .sort((a, b) => b.risk - a.risk)
            .slice(0, limit || 15)
            .map((n) => ({ path: n.path, risk: n.risk, commits: n.churn, importers: n.inDegree, lines: n.loc })),
        }),
    },
    {
      name: 'unreferenced_files',
      description:
        'Files nothing imports and nothing obviously uses. Candidates for deletion or for missing wiring — verify before ' +
        'removing, entrypoints and framework routes are legitimately unreferenced.',
      inputSchema: {
        type: 'object',
        properties: { limit: { type: 'number', description: 'Max results (default 25)' } },
      },
      handler: ({ limit }) =>
        text({
          candidates: map.nodes
            .filter((n) => n.deadCandidate)
            .sort((a, b) => b.loc - a.loc)
            .slice(0, limit || 25)
            .map((n) => ({ path: n.path, lines: n.loc, lastTouchedRank: n.churnRecency })),
        }),
    },
    {
      name: 'module_map',
      description: 'Directory-level architecture: which modules exist, how big they are, and which modules import which.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      handler: () => text({ modules: directoryRollup(map) }),
    },
  ];
}

export function startMcpServer(root, options = {}) {
  const map = buildMap(root, options);
  const tools = makeTools(map);
  const byName = new Map(tools.map((t) => [t.name, t]));

  const send = (msg) => process.stdout.write(`${JSON.stringify(msg)}\n`);
  const reply = (id, result) => send({ jsonrpc: '2.0', id, result });
  const fail = (id, code, message) => send({ jsonrpc: '2.0', id, error: { code, message } });

  process.stderr.write(
    `codemap mcp: ${map.stats.files} files, ${map.stats.edges} import edges, ${map.stats.symbols} symbols\n`,
  );

  const rl = readline.createInterface({ input: process.stdin });
  rl.on('line', (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let msg;
    try {
      msg = JSON.parse(trimmed);
    } catch {
      return fail(null, -32700, 'Parse error');
    }

    if (msg.method === 'initialize') {
      return reply(msg.id, {
        protocolVersion: msg.params?.protocolVersion || '2024-11-05',
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER_INFO,
      });
    }
    if (msg.method === 'notifications/initialized' || msg.id === undefined) return undefined;
    if (msg.method === 'ping') return reply(msg.id, {});
    if (msg.method === 'tools/list') {
      return reply(msg.id, {
        tools: tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })),
      });
    }
    if (msg.method === 'tools/call') {
      const tool = byName.get(msg.params?.name);
      if (!tool) return fail(msg.id, -32602, `Unknown tool: ${msg.params?.name}`);
      try {
        return reply(msg.id, tool.handler(msg.params?.arguments || {}));
      } catch (err) {
        return reply(msg.id, text({ error: String(err?.message || err) }));
      }
    }
    return fail(msg.id, -32601, `Method not found: ${msg.method}`);
  });
}
