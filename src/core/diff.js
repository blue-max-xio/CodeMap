const label = (id) => {
  if (!id) return '?';
  if (id.startsWith('route:')) return id.split(':').slice(2).join(':');
  return id.slice(id.indexOf(':') + 1);
};

export function describeEdge(edge) {
  return `${label(edge.from)} ${edge.type} ${label(edge.to)}`;
}

const findingKey = (finding) => `${finding.kind}|${finding.title}`;

export function diffMaps(base, head) {
  const before = new Map((base?.edges || []).map((edge) => [edge.id, edge]));
  const after = new Map((head?.edges || []).map((edge) => [edge.id, edge]));

  const added = [...after.values()].filter((edge) => !before.has(edge.id));
  const removed = [...before.values()].filter((edge) => !after.has(edge.id));
  const changed = [];
  for (const [id, edge] of after) {
    const previous = before.get(id);
    if (!previous) continue;
    if (previous.evidence !== edge.evidence || previous.confidence !== edge.confidence) {
      changed.push({
        id,
        edge,
        before: { evidence: previous.evidence, confidence: previous.confidence },
        after: { evidence: edge.evidence, confidence: edge.confidence },
      });
    }
  }

  const baseNodes = new Set((base?.nodes || []).map((node) => node.id));
  const headNodes = new Set((head?.nodes || []).map((node) => node.id));

  const baseFindings = new Map((base?.findings || []).map((finding) => [findingKey(finding), finding]));
  const headFindings = new Map((head?.findings || []).map((finding) => [findingKey(finding), finding]));

  return {
    edges: { added, removed, changed },
    nodes: {
      added: [...headNodes].filter((id) => !baseNodes.has(id)),
      removed: [...baseNodes].filter((id) => !headNodes.has(id)),
    },
    findings: {
      added: [...headFindings.entries()].filter(([key]) => !baseFindings.has(key)).map(([, finding]) => finding),
      removed: [...baseFindings.entries()].filter(([key]) => !headFindings.has(key)).map(([, finding]) => finding),
    },
    counts: {
      base: { edges: before.size, nodes: baseNodes.size },
      head: { edges: after.size, nodes: headNodes.size },
    },
    contractChanged: added.length + removed.length + changed.length > 0,
  };
}
