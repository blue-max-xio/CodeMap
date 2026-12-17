const EVIDENCE_ORDER = ['static', 'inferred', 'tested', 'observed'];

function resolveNode(map, query) {
  if (!query) return null;
  const direct = map.nodes.find((node) => node.id === query);
  if (direct) return direct;
  const lower = query.toLowerCase();
  const byName = map.nodes.filter((node) => node.name.toLowerCase() === lower);
  if (byName.length === 1) return byName[0];
  const bySuffix = map.nodes.filter((node) => node.name.toLowerCase().endsWith(lower));
  if (bySuffix.length === 1) return bySuffix[0];
  const byRoute = map.nodes.filter((node) => node.type === 'route' && node.attrs.path === query);
  if (byRoute.length === 1) return byRoute[0];
  return null;
}

export { resolveNode };

function neighbours(edges, nodeId, direction) {
  if (direction === 'forward') return edges.filter((edge) => edge.from === nodeId).map((edge) => ({ edge, next: edge.to }));
  return edges.filter((edge) => edge.to === nodeId).map((edge) => ({ edge, next: edge.from }));
}

/**
 * Reverse (default) or forward traversal with an evidence-carrying path. When
 * the start node is an env var, call edges that joined through it are followed
 * too, because that is the whole point of recording attrs.join.
 */
export function impactOf(map, query, { depth = 3, direction = 'reverse' } = {}) {
  const start = resolveNode(map, query);
  if (!start) return { error: `no node matches ${JSON.stringify(query)}` };

  const nodeById = new Map(map.nodes.map((node) => [node.id, node]));
  const visited = new Map([[start.id, { distance: 0, via: null, path: [start.id] }]]);
  const queue = [start.id];
  const caveats = [];

  const seed = (id, via, distance, path) => {
    if (visited.has(id)) return;
    visited.set(id, { distance, via, path });
    queue.push(id);
  };

  if (start.type === 'env') {
    for (const edge of map.edges) {
      if (edge.attrs?.join !== start.id) continue;
      seed(edge.to, edge, 1, [start.id, edge.to]);
      seed(edge.from, edge, 1, [start.id, edge.from]);
    }
  }

  while (queue.length) {
    const current = queue.shift();
    const state = visited.get(current);
    if (state.distance >= depth) continue;
    for (const { edge, next } of neighbours(map.edges, current, direction)) {
      if (visited.has(next)) continue;
      visited.set(next, { distance: state.distance + 1, via: edge, path: [...state.path, next] });
      queue.push(next);
    }
  }

  const affected = [];
  const summary = { static: 0, inferred: 0, tested: 0, observed: 0 };
  for (const [id, state] of visited) {
    if (id === start.id) continue;
    const node = nodeById.get(id);
    if (!node) continue;
    const evidence = state.via?.evidence || 'static';
    summary[evidence] = (summary[evidence] || 0) + 1;
    affected.push({
      id,
      type: node.type,
      name: node.name,
      distance: state.distance,
      via: state.via
        ? { edge_id: state.via.id, type: state.via.type, evidence: state.via.evidence, confidence: state.via.confidence }
        : null,
      path: state.path,
    });
    if (state.via && state.via.evidence === 'inferred') {
      caveats.push(
        `${id} is reached through an inferred ${state.via.type} edge (${state.via.attrs?.reason || 'heuristic match'})`,
      );
    }
  }

  affected.sort((a, b) => a.distance - b.distance || (a.id < b.id ? -1 : 1));
  return {
    node: { id: start.id, type: start.type, name: start.name },
    affected,
    summary,
    caveats: [...new Set(caveats)],
  };
}

export function edgeWithEvidence(map, edgeId) {
  const edge = map.edges.find((item) => item.id === edgeId);
  if (!edge) return null;
  return edge;
}

export { EVIDENCE_ORDER };
