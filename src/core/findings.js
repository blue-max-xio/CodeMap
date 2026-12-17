const SEVERITY_ORDER = { high: 0, warn: 1, info: 2 };

function finding(kind, severity, title, nodes, detail) {
  return { kind, severity, title, nodes, detail };
}

export function computeFindings(nodes, edges) {
  const findings = [];
  const outgoing = new Map();
  const incoming = new Map();
  for (const edge of edges) {
    if (!outgoing.has(edge.from)) outgoing.set(edge.from, []);
    outgoing.get(edge.from).push(edge);
    if (!incoming.has(edge.to)) incoming.set(edge.to, []);
    incoming.get(edge.to).push(edge);
  }

  for (const node of nodes) {
    const out = outgoing.get(node.id) || [];
    const inc = incoming.get(node.id) || [];

    if (node.type === 'topic') {
      const publishers = inc.filter((edge) => edge.type === 'publishes');
      const consumers = inc.filter((edge) => edge.type === 'consumes');
      if (publishers.length && consumers.length === 0) {
        findings.push(
          finding(
            'event_without_consumers',
            'warn',
            `${node.name} has no consumers`,
            [node.id],
            `published by ${publishers.length} service(s), consumed by none in the scanned repos`,
          ),
        );
      }
      if (consumers.length && publishers.length === 0) {
        findings.push(
          finding(
            'event_without_publishers',
            'warn',
            `${node.name} has no publishers`,
            [node.id],
            `consumed by ${consumers.length} service(s), published by none in the scanned repos`,
          ),
        );
      }
    }

    if (node.type === 'route') {
      const callers = inc.filter((edge) => edge.type === 'calls');
      if (callers.length === 0) {
        findings.push(
          finding('route_without_callers', 'info', `${node.name} has no callers`, [node.id], 'no service in the scanned repos calls this route'),
        );
      }
      for (const edge of callers) {
        if (edge.attrs?.alternatives?.length) {
          findings.push(
            finding(
              'route_ambiguous',
              'warn',
              `${node.name} matched ${edge.attrs.alternatives.length + 1} routes`,
              [node.id, edge.from, ...edge.attrs.alternatives],
              `call from ${edge.from} matches several routes; the map picked ${node.name}`,
            ),
          );
        }
      }
    }

    if (node.type === 'env') {
      const configured = inc.filter((edge) => edge.type === 'configures');
      const read = inc.filter((edge) => edge.type === 'reads-env');
      const values = new Set();
      for (const edge of configured) {
        const listed = edge.attrs?.values || [edge.attrs?.value];
        for (const value of listed) if (value !== null && value !== undefined) values.add(value);
      }
      if (values.size > 1) {
        findings.push(
          finding(
            'env_conflicting_defaults',
            'warn',
            `${node.name} has conflicting defaults`,
            [node.id, ...configured.map((edge) => edge.from)],
            [...values].map((value) => `${value}`).join(' vs '),
          ),
        );
      }
      if (read.length && configured.length === 0) {
        findings.push(
          finding('env_read_undefined', 'info', `${node.name} is read but never defined`, [node.id], 'no .env, compose file or Dockerfile in the scanned repos sets it'),
        );
      }
      if (configured.length && read.length === 0) {
        findings.push(
          finding('env_defined_unused', 'info', `${node.name} is defined but never read`, [node.id], 'set in config but no code reads it'),
        );
      }
    }

    if (node.type === 'package') {
      const importers = inc.filter((edge) => edge.type === 'imports');
      if (importers.length === 0) {
        findings.push(
          finding('package_without_importers', 'info', `${node.name} is not imported`, [node.id], 'declared as a workspace package but nothing imports it'),
        );
      }
    }
  }

  const versions = new Map();
  for (const node of nodes) {
    if (node.type !== 'package') continue;
    const key = node.name;
    if (!versions.has(key)) versions.set(key, new Map());
    const seen = versions.get(key);
    const version = node.attrs?.version || 'unknown';
    if (!seen.has(version)) seen.set(version, []);
    seen.get(version).push(node.id);
  }
  for (const [name, seen] of versions) {
    if (seen.size < 2) continue;
    findings.push(
      finding('package_version_skew', 'warn', `${name} is declared at several versions`, [...seen.values()].flat(), [...seen.keys()].join(' vs ')),
    );
  }

  return findings.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0));
}
