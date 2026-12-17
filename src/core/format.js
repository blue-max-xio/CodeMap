import fs from 'node:fs';
import path from 'node:path';

// The format is the product surface: it is committed and reviewed in pull
// requests, so the serializer is deterministic to the byte. Fixed key order,
// records sorted by id, one record per line.

export const SCHEMA = 'codemap/1';
export const VERSION = 1;

const NODE_KEYS = ['id', 'type', 'name', 'repo', 'attrs', 'sources'];
const EDGE_KEYS = ['id', 'from', 'to', 'type', 'evidence', 'confidence', 'attrs', 'sources', 'last_verified'];
const FINDING_KEYS = ['kind', 'severity', 'title', 'nodes', 'detail'];

function compact(value) {
  return JSON.stringify(value);
}

function record(object, keys) {
  const parts = [];
  for (const key of keys) {
    if (object[key] === undefined) continue;
    parts.push(`${JSON.stringify(key)}:${compact(object[key])}`);
  }
  return `{${parts.join(',')}}`;
}

function sortedRecords(items, keys, sortKey = 'id') {
  return [...items]
    .sort((a, b) => (a[sortKey] < b[sortKey] ? -1 : a[sortKey] > b[sortKey] ? 1 : 0))
    .map((item) => `    ${record(item, keys)}`);
}

function arrayBlock(name, lines) {
  if (lines.length === 0) return `  ${JSON.stringify(name)}: []`;
  return `  ${JSON.stringify(name)}: [\n${lines.join(',\n')}\n  ]`;
}

export function serializeMap(map) {
  const stats = {
    files: map.stats.files,
    nodes: map.stats.nodes,
    edges: map.stats.edges,
    by_evidence: map.stats.by_evidence,
    suppressed: map.stats.suppressed,
    findings: map.stats.findings,
  };
  const blocks = [
    `  "version": ${VERSION}`,
    `  "schema": ${compact(SCHEMA)}`,
    `  "generated_at": ${compact(map.generated_at)}`,
    `  "config_hash": ${compact(map.config_hash)}`,
    `  "repos": ${compact([...map.repos].sort())}`,
    `  "stats": ${compact(stats)}`,
    arrayBlock('nodes', sortedRecords(map.nodes, NODE_KEYS)),
    arrayBlock('edges', sortedRecords(map.edges, EDGE_KEYS)),
    arrayBlock('findings', sortedRecords(map.findings, FINDING_KEYS)),
  ];
  return `{\n${blocks.join(',\n')}\n}\n`;
}

export function parseMap(text) {
  const map = JSON.parse(text);
  if (map.version > VERSION) {
    throw new Error(
      `map.json was written by a newer codemap (version ${map.version}); this build understands ${VERSION}. Upgrade codemap.`,
    );
  }
  if (map.schema !== SCHEMA) {
    throw new Error(`unexpected schema ${JSON.stringify(map.schema)}, expected ${SCHEMA}`);
  }
  return map;
}

export function readMap(file) {
  if (!fs.existsSync(file)) return null;
  return parseMap(fs.readFileSync(file, 'utf8'));
}

export function writeIfChanged(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === text) return false;
  fs.writeFileSync(file, text);
  return true;
}

const SEVERITY_ORDER = { high: 0, warn: 1, info: 2 };

export function serializeMarkdown(map) {
  const lines = [];
  const { stats } = map;
  lines.push('# codemap');
  lines.push('');
  lines.push(`Generated ${map.generated_at} · schema ${map.schema} · ${stats.files} files`);
  lines.push('');
  lines.push('## Contracts');
  lines.push('');
  lines.push(`| type | count |`);
  lines.push(`| --- | --- |`);
  for (const type of ['service', 'route', 'topic', 'env', 'package']) {
    lines.push(`| ${type} | ${stats.nodes[type] || 0} |`);
  }
  lines.push('');
  lines.push('## Evidence');
  lines.push('');
  lines.push(`| class | edges |`);
  lines.push(`| --- | --- |`);
  for (const evidence of ['static', 'inferred', 'tested', 'observed']) {
    lines.push(`| ${evidence} | ${stats.by_evidence[evidence] || 0} |`);
  }
  if (stats.suppressed) lines.push(`| suppressed | ${stats.suppressed} |`);
  lines.push('');

  const services = map.nodes.filter((node) => node.type === 'service').sort((a, b) => (a.id < b.id ? -1 : 1));
  const byId = new Map(map.nodes.map((node) => [node.id, node]));
  for (const service of services) {
    lines.push(`## ${service.name}`);
    lines.push('');
    const routes = map.nodes
      .filter((node) => node.type === 'route' && node.repo === service.name)
      .sort((a, b) => (a.name < b.name ? -1 : 1));
    if (routes.length) {
      lines.push('| route | evidence of callers |');
      lines.push('| --- | --- |');
      for (const route of routes) {
        const callers = map.edges.filter((edge) => edge.to === route.id && edge.type === 'calls');
        const detail = callers.length
          ? callers.map((edge) => `${serviceName(byId, edge.from)} (${edge.evidence})`).join(', ')
          : 'none in scanned repos';
        lines.push(`| \`${route.name}\` | ${detail} |`);
      }
      lines.push('');
    }
    const publishes = map.edges.filter((edge) => edge.from === service.id && edge.type === 'publishes');
    if (publishes.length) {
      lines.push('| publishes | consumed by |');
      lines.push('| --- | --- |');
      for (const edge of publishes) {
        const topic = byId.get(edge.to);
        const consumers = map.edges.filter((item) => item.to === edge.to && item.type === 'consumes');
        const detail = consumers.length
          ? consumers.map((item) => `${serviceName(byId, item.from)} (${item.evidence})`).join(', ')
          : 'no consumer found';
        lines.push(`| \`${topic?.name || edge.to}\` (${edge.evidence}) | ${detail} |`);
      }
      lines.push('');
    }
    const consumes = map.edges.filter((edge) => edge.from === service.id && edge.type === 'consumes');
    if (consumes.length) {
      lines.push('| consumes | published by |');
      lines.push('| --- | --- |');
      for (const edge of consumes) {
        const topic = byId.get(edge.to);
        const publishers = map.edges.filter((item) => item.to === edge.to && item.type === 'publishes');
        const detail = publishers.length
          ? publishers.map((item) => `${serviceName(byId, item.from)} (${item.evidence})`).join(', ')
          : 'no publisher found';
        lines.push(`| \`${topic?.name || edge.to}\` (${edge.evidence}) | ${detail} |`);
      }
      lines.push('');
    }
    const env = new Map();
    for (const edge of map.edges) {
      if (edge.from !== service.id) continue;
      if (edge.type !== 'reads-env' && edge.type !== 'configures') continue;
      if (!env.has(edge.to)) env.set(edge.to, { reads: false, sets: false });
      const entry = env.get(edge.to);
      if (edge.type === 'reads-env') entry.reads = true;
      if (edge.type === 'configures') entry.sets = true;
    }
    if (env.size) {
      lines.push('| env | reads | sets |');
      lines.push('| --- | --- | --- |');
      for (const [id, entry] of [...env].sort()) {
        lines.push(`| \`${byId.get(id)?.name || id}\` | ${entry.reads ? 'yes' : 'no'} | ${entry.sets ? 'yes' : 'no'} |`);
      }
      lines.push('');
    }
    const imports = map.edges.filter((edge) => edge.from === service.id && edge.type === 'imports');
    if (imports.length) {
      lines.push(`Imports: ${imports.map((edge) => `\`${byId.get(edge.to)?.name || edge.to}\``).join(', ')}`);
      lines.push('');
    }
    const importedBy = map.edges.filter(
      (edge) => edge.type === 'imports' && edge.from !== service.id && byId.get(edge.to)?.attrs?.producer === service.id,
    );
    if (importedBy.length) lines.push(`Imported by: ${importedBy.map((edge) => serviceName(byId, edge.from)).join(', ')}`);
    if (importedBy.length) lines.push('');
  }

  if (map.findings.length) {
    lines.push('## Findings');
    lines.push('');
    const sorted = [...map.findings].sort(
      (a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || (a.kind < b.kind ? -1 : 1),
    );
    for (const finding of sorted) {
      lines.push(`- **${finding.severity}** ${finding.title} — ${finding.detail}`);
    }
    lines.push('');
  }
  return `${lines.join('\n')}\n`;
}

function serviceName(byId, id) {
  return byId.get(id)?.name || id.replace(/^service:/, '');
}

function describeEdge(edge, map, reverse = false) {
  const otherId = reverse ? edge.from : edge.to;
  const other = map.nodes.find((node) => node.id === otherId);
  const label = other ? other.name : otherId;
  return `${edge.type} ${label} (${edge.evidence})`;
}
