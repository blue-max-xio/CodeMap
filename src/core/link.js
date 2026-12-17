import { shortHash } from './hash.js';
import { endsWithPath, isParamPath, normalizeMethod, normalizePath, pathMatches } from './paths.js';
import { callEvidence, packageEvidence, topicEvidence } from './evidence.js';

function edgeId(from, to, type) {
  return `e:${shortHash(`${from}|${to}|${type}`)}`;
}

function sourceOf(fact, role) {
  return { repo: fact.repo, file: fact.file, line: fact.line, role };
}

function addSource(edge, source) {
  const exists = edge.sources.some(
    (item) => item.repo === source.repo && item.file === source.file && item.line === source.line,
  );
  if (!exists) edge.sources.push(source);
}

class Graph {
  constructor() {
    this.nodes = new Map();
    this.edges = new Map();
  }

  node(id, type, name, repo, attrs, source) {
    if (!this.nodes.has(id)) this.nodes.set(id, { id, type, name, repo: repo || null, attrs: attrs || {}, sources: [] });
    const node = this.nodes.get(id);
    if (source) {
      const exists = node.sources.some((item) => item.repo === source.repo && item.file === source.file);
      if (!exists) node.sources.push(source);
    }
    return node;
  }

  edge(from, to, type, attrs, sources, evidence, confidence, verified) {
    const id = edgeId(from, to, type);
    if (!this.edges.has(id)) {
      this.edges.set(id, {
        id,
        from,
        to,
        type,
        evidence,
        confidence,
        attrs: attrs || {},
        sources: [],
        last_verified: verified,
      });
    }
    const edge = this.edges.get(id);
    for (const source of sources) addSource(edge, source);
    return edge;
  }
}

function composeServiceName(fact) {
  const source = fact.data?.source;
  if (!source || !source.includes(':')) return null;
  return source.split(':').slice(1).join(':');
}

export function link({ facts, repos, generatedAt, fileCount = 0 }) {
  const graph = new Graph();
  const verified = generatedAt.slice(0, 10);

  const serviceByRepo = new Map();
  const routeFacts = facts.filter((fact) => fact.kind === 'http.route');
  const callFacts = facts.filter((fact) => fact.kind === 'http.call');
  const publishFacts = facts.filter((fact) => fact.kind === 'topic.publish');
  const subscribeFacts = facts.filter((fact) => fact.kind === 'topic.subscribe');
  const envReadFacts = facts.filter((fact) => fact.kind === 'env.read');
  const envDefFacts = facts.filter((fact) => fact.kind === 'env.def');
  const importFacts = facts.filter((fact) => fact.kind === 'pkg.import');
  const exportFacts = facts.filter((fact) => fact.kind === 'pkg.export');
  const manifestFacts = facts.filter((fact) => fact.kind === 'service.manifest');
  const testFacts = facts.filter((fact) => fact.kind === 'test.reference');

  for (const repo of repos) {
    const manifests = manifestFacts.filter((fact) => fact.repo === repo.name);
    const rootManifest = manifests.find((fact) => !fact.file.includes('/')) || manifests[0];
    const id = `service:${repo.name}`;
    const node = graph.node(
      id,
      'service',
      repo.name,
      repo.name,
      {
        manifest: rootManifest?.data.manifest || null,
        version: rootManifest?.data.version || null,
        languages: repo.languages,
      },
      rootManifest ? { repo: repo.name, file: rootManifest.file, line: 1 } : null,
    );
    serviceByRepo.set(repo.name, node);
  }

  const routes = [];
  for (const fact of routeFacts) {
    const mount = fact.data.mount || '';
    const path = normalizePath(`${mount}${fact.data.path}`) || '/';
    const method = normalizeMethod(fact.data.method);
    const id = `route:${fact.repo}:${method} ${path}`;
    const node = graph.node(
      id,
      'route',
      `${method} ${path}`,
      fact.repo,
      { method, path, framework: fact.data.framework, mount: mount || null },
      sourceOf(fact, 'from'),
    );
    routes.push({ fact, node, path, method });
  }

  const routesByService = new Map();
  for (const route of routes) {
    if (!routesByService.has(route.node.repo)) routesByService.set(route.node.repo, []);
    routesByService.get(route.node.repo).push(route);
  }

  const topics = new Map();
  for (const fact of [...publishFacts, ...subscribeFacts]) {
    const topic = fact.data.topic;
    const id = `topic:${topic}`;
    const node = graph.node(id, 'topic', topic, null, { system: 'kafka', ...(fact.data.unresolved ? { unresolved: true } : {}) }, null);
    topics.set(id, node);
  }

  // A compose file at the system root belongs to no single root, but its
  // `services:` keys name roots, so the fact is attributed through them.
  const ownerOf = (fact) => {
    if (fact.repo !== '_system') return fact.repo;
    const composeService = fact.data.compose_service;
    if (composeService && serviceByRepo.has(composeService)) return composeService;
    return null;
  };

  const envDefsByRepo = new Map();
  for (const fact of envDefFacts) {
    const owner = ownerOf(fact);
    if (!owner) continue;
    const id = `env:${fact.data.name}`;
    graph.node(id, 'env', fact.data.name, null, {}, null);
    if (!envDefsByRepo.has(owner)) envDefsByRepo.set(owner, new Map());
    const map = envDefsByRepo.get(owner);
    if (!map.has(fact.data.name)) map.set(fact.data.name, []);
    map.get(fact.data.name).push(fact);
  }

  const envServices = new Map();
  for (const [repo, defs] of envDefsByRepo) {
    for (const name of defs.keys()) {
      if (!envServices.has(name)) envServices.set(name, new Set());
      envServices.get(name).add(repo);
    }
  }

  // A base-URL env var points at the callee, so the value is the join key:
  // CHECKOUT_URL=http://checkout:8000 means "web calls checkout".
  const envHosts = new Map();
  for (const fact of envDefFacts) {
    const value = fact.data.value;
    if (!value) continue;
    const owner = ownerOf(fact);
    if (!owner) continue;
    const match = String(value).match(/^(?:https?:\/\/)?([A-Za-z0-9_.-]+)(?::\d+)?/);
    if (!match) continue;
    const host = match[1];
    if (!envHosts.has(fact.data.name)) envHosts.set(fact.data.name, new Map());
    const hosts = envHosts.get(fact.data.name);
    if (!hosts.has(host)) hosts.set(host, new Set());
    hosts.get(host).add(owner);
  }

  const composeServices = new Map();
  for (const fact of envDefFacts) {
    const name = composeServiceName(fact);
    const owner = ownerOf(fact);
    if (!name || !owner) continue;
    if (!composeServices.has(name)) composeServices.set(name, new Set());
    composeServices.get(name).add(owner);
  }

  const packageFacts = exportFacts.filter((fact) => fact.data.name);
  const packagesByName = new Map();
  for (const fact of packageFacts) {
    const id = `package:${fact.data.name}`;
    const node = graph.node(
      id,
      'package',
      fact.data.name,
      fact.repo,
      { kind: fact.data.kind || 'workspace', version: fact.data.version || null, producer: `service:${fact.repo}` },
      sourceOf(fact, 'from'),
    );
    packagesByName.set(fact.data.name, { node, fact });
  }

  for (const fact of publishFacts) {
    const evidence = topicEvidence(fact.data.topic_ref);
    graph.edge(
      `service:${fact.repo}`,
      `topic:${fact.data.topic}`,
      'publishes',
      { topic_ref: fact.data.topic_ref, client: fact.data.client },
      [sourceOf(fact, 'from')],
      evidence.evidence,
      evidence.confidence,
      verified,
    );
  }

  for (const fact of subscribeFacts) {
    const evidence = topicEvidence(fact.data.topic_ref);
    graph.edge(
      `service:${fact.repo}`,
      `topic:${fact.data.topic}`,
      'consumes',
      { topic_ref: fact.data.topic_ref, client: fact.data.client, ...(fact.data.group ? { group: fact.data.group } : {}) },
      [sourceOf(fact, 'from')],
      evidence.evidence,
      evidence.confidence,
      verified,
    );
  }

  for (const fact of envReadFacts) {
    graph.edge(
      `service:${fact.repo}`,
      `env:${fact.data.name}`,
      'reads-env',
      { ...(fact.data.default ? { default: fact.data.default } : {}) },
      [sourceOf(fact, 'from')],
      'static',
      'high',
      verified,
    );
  }

  for (const fact of envDefFacts) {
    const owner = ownerOf(fact);
    if (!owner) continue;
    const edge = graph.edge(
      `service:${owner}`,
      `env:${fact.data.name}`,
      'configures',
      { value: fact.data.value, source: fact.data.source },
      [sourceOf(fact, 'from')],
      'static',
      'high',
      verified,
    );
    // One service can set a variable in several places (.env, compose,
    // Dockerfile). Conflicting defaults are the interesting case, so keep them.
    const values = new Set(edge.attrs.values || (edge.attrs.value == null ? [] : [edge.attrs.value]));
    if (fact.data.value !== null && fact.data.value !== undefined) values.add(fact.data.value);
    if (values.size > 1) edge.attrs.values = [...values].sort();
  }

  for (const fact of importFacts) {
    const target = packagesByName.get(fact.data.specifier) || packagesByName.get(fact.data.package);
    if (!target) continue;
    const evidence = packageEvidence(true);
    graph.edge(
      `service:${fact.repo}`,
      target.node.id,
      'imports',
      { specifier: fact.data.specifier },
      [sourceOf(fact, 'from')],
      evidence.evidence,
      evidence.confidence,
      verified,
    );
  }

  const allRoutes = routes;
  for (const fact of callFacts) {
    const { url } = fact.data;
    const path = url.path ? normalizePath(url.path) : null;
    const base = url.base || null;
    let candidateServices = null;

    if (!base) {
      candidateServices = new Set([fact.repo]);
    } else if (base.kind === 'env') {
      const services = new Set();
      for (const host of (envHosts.get(base.name) || new Map()).keys()) {
        for (const repo of repos) if (repo.name === host) services.add(repo.name);
        for (const [name, owners] of composeServices) if (name === host) for (const owner of owners) services.add(owner);
      }
      candidateServices = services.size ? services : new Set(envServices.get(base.name) || []);
    } else if (base.kind === 'host') {
      const host = base.value.replace(/^https?:\/\//i, '').split(':')[0];
      const services = new Set();
      for (const repo of repos) if (repo.name === host) services.add(repo.name);
      for (const [name, owners] of composeServices) if (name === host) for (const owner of owners) services.add(owner);
      candidateServices = services;
    }

    let matches = [];
    let suffixOnly = false;
    if (path) {
      if (candidateServices && candidateServices.size) {
        for (const service of candidateServices) {
          for (const route of routesByService.get(service) || []) {
            if (pathMatches(route.path, path)) matches.push(route);
          }
        }
      }
      if (matches.length === 0) {
        for (const route of allRoutes) if (pathMatches(route.path, path)) matches.push(route);
        if (matches.length === 0) {
          for (const route of allRoutes) if (endsWithPath(route.path, path)) matches.push(route);
          suffixOnly = matches.length > 0;
        }
      }
    }

    if (matches.length === 0) continue;

    const methodMatches = matches.filter((route) => route.method === fact.data.method);
    const pool = methodMatches.length ? methodMatches : matches;
    const chosen = pool[0];
    const alternatives = pool.slice(1).map((route) => route.node.id);

    const evidence = callEvidence({
      baseKind: base ? base.kind : 'none',
      sameRepo: chosen.node.repo === fact.repo,
      envServiceCount: base?.kind === 'env' ? (envServices.get(base.name)?.size || 0) : 0,
      candidateCount: pool.length,
      methodMatched: methodMatches.length > 0,
      suffixOnly,
    });

    graph.edge(
      `service:${fact.repo}`,
      chosen.node.id,
      'calls',
      {
        method: fact.data.method,
        path,
        client: fact.data.client,
        ...(base?.kind === 'env' ? { join: `env:${base.name}` } : {}),
        ...(alternatives.length ? { alternatives } : {}),
        reason: evidence.reason,
      },
      [sourceOf(fact, 'from'), { ...sourceOf(chosen.fact, 'to') }],
      evidence.evidence,
      evidence.confidence,
      verified,
    );
  }

  applyTestUpgrades(graph, testFacts, verified);
  deriveDependsOn(graph);

  return {
    nodes: [...graph.nodes.values()],
    edges: [...graph.edges.values()],
  };
}

function applyTestUpgrades(graph, testFacts, verified) {
  if (testFacts.length === 0) return;
  const routeRefs = new Set();
  const topicRefs = new Set();
  for (const fact of testFacts) {
    if (fact.data.ref === 'route') routeRefs.add(normalizePath(fact.data.value));
    if (fact.data.ref === 'topic') topicRefs.add(fact.data.value);
  }
  for (const edge of graph.edges.values()) {
    if (edge.evidence === 'tested' || edge.evidence === 'observed') continue;
    const node = graph.nodes.get(edge.to);
    if (!node) continue;
    const tested =
      (node.type === 'route' && routeRefs.has(node.attrs.path)) ||
      (node.type === 'topic' && topicRefs.has(node.name));
    if (!tested) continue;
    edge.attrs.base_evidence = edge.evidence;
    edge.evidence = 'tested';
    edge.last_verified = verified;
  }
}

// `depends-on` is derived at read time; it is not stored, because storing it
// would double every diff for no new information.
export function deriveDependsOn(graph) {
  const pairs = new Set();
  const serviceOf = new Map();
  for (const node of graph.nodes.values()) if (node.type === 'service') serviceOf.set(node.id, node.id);
  for (const edge of graph.edges.values()) {
    const from = edge.from;
    if (!from.startsWith('service:')) continue;
    const to = edge.to;
    let owner = null;
    if (to.startsWith('service:')) owner = to;
    else if (to.startsWith('route:')) owner = `service:${to.split(':')[1]}`;
    else if (to.startsWith('package:')) owner = graph.nodes.get(to)?.attrs?.producer || null;
    if (!owner || owner === from) continue;
    pairs.add(`${from}|${owner}`);
  }
  return [...pairs].map((pair) => {
    const [from, to] = pair.split('|');
    return { from, to };
  });
}

export function summarize(nodes, edges, findings, fileCount, suppressed = 0) {
  const nodeCounts = {};
  for (const node of nodes) nodeCounts[node.type] = (nodeCounts[node.type] || 0) + 1;
  const byEvidence = { static: 0, inferred: 0, tested: 0, observed: 0 };
  for (const edge of edges) byEvidence[edge.evidence] = (byEvidence[edge.evidence] || 0) + 1;
  return {
    files: fileCount,
    nodes: {
      service: nodeCounts.service || 0,
      route: nodeCounts.route || 0,
      topic: nodeCounts.topic || 0,
      env: nodeCounts.env || 0,
      package: nodeCounts.package || 0,
    },
    edges: edges.length,
    by_evidence: byEvidence,
    suppressed,
    findings: findings.length,
  };
}

export function routeIsParamHeavy(path) {
  return isParamPath(path);
}
