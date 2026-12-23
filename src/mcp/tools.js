import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { impactOf, resolveNode } from '../core/impact.js';
import { codemapPaths, loadConfig, rootPath } from '../core/config.js';
import { readMap } from '../core/format.js';
import { addCorrection } from '../core/corrections.js';
import { runScan } from '../core/scan.js';

const here = path.dirname(fileURLToPath(import.meta.url));

function staleWarning(generatedAt) {
  const age = (Date.now() - Date.parse(generatedAt)) / 86400000;
  if (!Number.isFinite(age) || age < 7) return null;
  return `map is ${Math.floor(age)} days old; run codemap update`;
}

function normalizeTopicQuery(query) {
  return String(query || '').replace(/^topic:/, '');
}

export function createContext(root) {
  const { config, paths } = loadConfig(root);
  const map = readMap(paths.map);
  if (!map) throw new Error(`no map at ${paths.map}. Run \`codemap scan\` first.`);
  const roots = new Map();
  for (const entry of config.roots) roots.set(entry.name, rootPath(root, entry));
  return { root, map, config, paths, roots };
}

function sourcesOf(edge) {
  return (edge.sources || []).map((source) => ({ repo: source.repo, file: source.file, line: source.line }));
}

export function mapOverview(ctx) {
  const { map } = ctx;
  const byId = new Map(map.nodes.map((node) => [node.id, node]));
  const services = map.nodes
    .filter((node) => node.type === 'service')
    .map((node) => {
      const out = map.edges.filter((edge) => edge.from === node.id);
      const inc = map.edges.filter((edge) => edge.to === node.id);
      return {
        id: node.id,
        repo: node.repo,
        routes: out.filter((edge) => byId.get(edge.to)?.type === 'route').length,
        publishes: out.filter((edge) => edge.type === 'publishes').length,
        consumes: out.filter((edge) => edge.type === 'consumes').length,
        env_vars: out.filter((edge) => edge.type === 'reads-env').length,
        packages: out.filter((edge) => edge.type === 'imports').length,
        inbound: inc.length,
      };
    })
    .sort((a, b) => (a.id < b.id ? -1 : 1));

  return {
    services,
    contracts: {
      routes: map.stats.nodes.route,
      topics: map.stats.nodes.topic,
      env_vars: map.stats.nodes.env,
      packages: map.stats.nodes.package,
    },
    edges: { total: map.stats.edges, by_evidence: map.stats.by_evidence },
    topics: map.nodes.filter((node) => node.type === 'topic').map((node) => node.name).sort(),
    findings: map.findings.map((finding) => ({
      kind: finding.kind,
      severity: finding.severity,
      title: finding.title,
      nodes: finding.nodes,
    })),
    map_generated_at: map.generated_at,
    stale_warning: staleWarning(map.generated_at),
  };
}

export function whoPublishes(ctx, topic) {
  const name = normalizeTopicQuery(topic);
  const id = `topic:${name}`;
  const publishers = ctx.map.edges
    .filter((edge) => edge.type === 'publishes' && edge.to === id)
    .map((edge) => ({
      service: edge.from,
      edge_id: edge.id,
      evidence: edge.evidence,
      confidence: edge.confidence,
      sources: sourcesOf(edge),
    }));
  return {
    topic: id,
    publishers,
    note: publishers.length ? null : 'no publisher found in scanned repos',
    map_generated_at: ctx.map.generated_at,
  };
}

export function whoConsumes(ctx, topic) {
  const name = normalizeTopicQuery(topic);
  const id = `topic:${name}`;
  const consumers = ctx.map.edges
    .filter((edge) => edge.type === 'consumes' && edge.to === id)
    .map((edge) => ({
      service: edge.from,
      edge_id: edge.id,
      evidence: edge.evidence,
      confidence: edge.confidence,
      group: edge.attrs?.group || null,
      sources: sourcesOf(edge),
    }));
  return {
    topic: id,
    consumers,
    note: consumers.length ? null : 'no consumer found in scanned repos',
    map_generated_at: ctx.map.generated_at,
  };
}

export function callersOf(ctx, query) {
  const raw = String(query || '').trim();
  const withMethod = raw.match(/^([A-Za-z]+)\s+(.+)$/);
  const method = withMethod ? withMethod[1].toUpperCase() : null;
  const pathQuery = withMethod ? withMethod[2] : raw;

  const matched = ctx.map.nodes.filter((node) => {
    if (node.type !== 'route') return false;
    if (node.id === raw) return true;
    if (method && node.attrs.method !== method) return false;
    return node.attrs.path === pathQuery || node.name === raw || node.name.endsWith(` ${pathQuery}`) || node.attrs.path.endsWith(pathQuery);
  });

  const callers = [];
  for (const route of matched) {
    for (const edge of ctx.map.edges) {
      if (edge.type !== 'calls' || edge.to !== route.id) continue;
      callers.push({
        service: edge.from,
        route: route.id,
        edge_id: edge.id,
        evidence: edge.evidence,
        confidence: edge.confidence,
        join: edge.attrs?.join || null,
        sources: sourcesOf(edge),
      });
    }
  }

  return {
    query: raw,
    matched_routes: matched.map((route) => ({
      id: route.id,
      service: `service:${route.repo}`,
      framework: route.attrs.framework || null,
      path: route.attrs.path,
      method: route.attrs.method,
    })),
    callers,
    ambiguous: matched.length > 1,
    note: matched.length ? null : 'no route matched this query',
    map_generated_at: ctx.map.generated_at,
  };
}

export function writersOf() {
  return {
    supported: false,
    reason: 'table contracts are not extracted in v1',
    suggestion: 'use callers_of for the HTTP surface in front of this table',
  };
}

export function impactOfNode(ctx, query, depth = 3) {
  const result = impactOf(ctx.map, query, { depth: Math.max(1, Math.min(6, Number(depth) || 3)) });
  if (result.error) return { ...result, map_generated_at: ctx.map.generated_at };
  return { ...result, map_generated_at: ctx.map.generated_at };
}

function snippetFor(ctx, source, cache) {
  const root = ctx.roots.get(source.repo);
  if (!root) return { snippet: null, stale: true };
  const file = path.join(root, source.file);
  if (!cache.has(file)) {
    try {
      cache.set(file, fs.readFileSync(file, 'utf8').split('\n'));
    } catch {
      cache.set(file, null);
    }
  }
  const lines = cache.get(file);
  if (!lines) return { snippet: null, stale: true };
  const line = lines[source.line - 1];
  if (line === undefined) return { snippet: null, stale: true };
  return { snippet: line.trim().slice(0, 200), stale: false };
}

export function edgeEvidence(ctx, edgeId) {
  const edge = ctx.map.edges.find((item) => item.id === edgeId);
  if (!edge) return { error: `no edge ${edgeId}`, map_generated_at: ctx.map.generated_at };
  const cache = new Map();
  let stale = false;
  const sources = (edge.sources || []).map((source) => {
    const { snippet, stale: isStale } = snippetFor(ctx, source, cache);
    if (isStale) stale = true;
    return { ...source, ...(snippet ? { snippet } : {}) };
  });
  return {
    edge: {
      id: edge.id,
      from: edge.from,
      to: edge.to,
      type: edge.type,
      evidence: edge.evidence,
      confidence: edge.confidence,
      attrs: edge.attrs,
    },
    sources,
    correction: null,
    stale,
    map_generated_at: ctx.map.generated_at,
  };
}

export async function flagEdge(root, { edgeId, reason }) {
  const ctx = createContext(root);
  const edge = ctx.map.edges.find((item) => item.id === edgeId);
  if (!edge) return { ok: false, error: `no edge ${edgeId} in the current map` };
  addCorrection(root, { edgeId, action: 'suppress', reason: reason || 'flagged through MCP' });
  const result = await runScan({ root });
  return {
    ok: true,
    edge_id: edgeId,
    suppressed: result.map.stats.suppressed,
    edges: result.map.stats.edges,
    correction_file: path.join(codemapPaths(root).dir, 'corrections.json'),
  };
}

export const TOOL_DEFINITIONS = [
  {
    name: 'map_overview',
    description: 'Services, contract counts, edges by evidence class, topics and current findings.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'who_publishes',
    description: 'Which services publish a Kafka topic, with the source line for each.',
    inputSchema: {
      type: 'object',
      properties: { topic: { type: 'string', description: 'topic name, e.g. order.placed' } },
      required: ['topic'],
    },
  },
  {
    name: 'who_consumes',
    description: 'Which services consume a Kafka topic, with consumer group and source lines.',
    inputSchema: {
      type: 'object',
      properties: { topic: { type: 'string' } },
      required: ['topic'],
    },
  },
  {
    name: 'callers_of',
    description: 'Which services call an HTTP route. Accepts "POST /charge", "/charge" or "charge".',
    inputSchema: {
      type: 'object',
      properties: { route: { type: 'string' } },
      required: ['route'],
    },
  },
  {
    name: 'writers_of',
    description: 'Database table writers. Not extracted in v1; returns supported:false.',
    inputSchema: {
      type: 'object',
      properties: { table: { type: 'string' } },
      required: ['table'],
    },
  },
  {
    name: 'impact_of',
    description: 'Everything affected by changing a node, with per-hop evidence and caveats for inferred hops.',
    inputSchema: {
      type: 'object',
      properties: {
        node: { type: 'string', description: 'node id or bare name' },
        depth: { type: 'number', description: 'max hops, default 3' },
      },
      required: ['node'],
    },
  },
  {
    name: 'flag_edge',
    description:
      'Suppress an edge you have checked and found wrong. Writes .codemap/corrections.json and rescans, so the correction survives future scans. Use edge_evidence first.',
    inputSchema: {
      type: 'object',
      properties: {
        edge_id: { type: 'string', description: 'edge id, e.g. e:1fd380cc126b' },
        reason: { type: 'string', description: 'why the edge is wrong; recorded with the correction' },
      },
      required: ['edge_id'],
    },
  },
  {
    name: 'edge_evidence',
    description: 'The source lines behind one edge, plus a stale flag when the cited line no longer matches.',
    inputSchema: {
      type: 'object',
      properties: { edge_id: { type: 'string' } },
      required: ['edge_id'],
    },
  },
];

export function handleTool(ctx, name, args = {}) {
  const definition = TOOL_DEFINITIONS.find((tool) => tool.name === name);
  const missing = (definition?.inputSchema.required || [])
    .filter((key) => args?.[key] === undefined || args?.[key] === null || args?.[key] === '');
  if (missing.length) return { error: `${name} requires ${missing.join(', ')}` };

  switch (name) {
    case 'map_overview':
      return mapOverview(ctx);
    case 'who_publishes':
      return whoPublishes(ctx, args.topic);
    case 'who_consumes':
      return whoConsumes(ctx, args.topic);
    case 'callers_of':
      return callersOf(ctx, args.route);
    case 'writers_of':
      return writersOf(args.table);
    case 'impact_of':
      return impactOfNode(ctx, args.node, args.depth);
    case 'edge_evidence':
      return edgeEvidence(ctx, args.edge_id);
    case 'flag_edge':
      return flagEdge(ctx.root, { edgeId: args.edge_id, reason: args.reason });
    default:
      return { error: `unknown tool ${name}` };
  }
}

export { resolveNode, codemapPaths, here };
