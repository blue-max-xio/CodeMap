import fs from 'node:fs';
import { CORRECTIONS_FILE, codemapPaths } from './config.js';

export function loadCorrections(root) {
  const paths = codemapPaths(root);
  if (!fs.existsSync(paths.corrections)) return { version: 1, corrections: [] };
  const parsed = JSON.parse(fs.readFileSync(paths.corrections, 'utf8'));
  if (parsed.version !== 1) throw new Error(`unsupported ${CORRECTIONS_FILE} version ${parsed.version}`);
  return { version: 1, corrections: parsed.corrections || [] };
}

export function applyCorrections(edges, corrections) {
  const suppressed = new Set(
    corrections.filter((entry) => entry.action === 'suppress').map((entry) => entry.edge_id),
  );
  return {
    edges: edges.filter((edge) => !suppressed.has(edge.id)),
    suppressed: edges.filter((edge) => suppressed.has(edge.id)).length,
  };
}

export function addCorrection(root, { edgeId, action, reason, author }) {
  const paths = codemapPaths(root);
  const store = loadCorrections(root);
  if (store.corrections.some((entry) => entry.edge_id === edgeId && entry.action === action)) {
    return { added: false, store };
  }
  store.corrections.push({
    edge_id: edgeId,
    action,
    reason: reason || null,
    author: author || process.env.USER || 'unknown',
    created_at: new Date().toISOString().slice(0, 10),
  });
  store.corrections.sort((a, b) => (a.edge_id < b.edge_id ? -1 : 1));
  fs.mkdirSync(paths.dir, { recursive: true });
  fs.writeFileSync(paths.corrections, `${JSON.stringify(store, null, 2)}\n`);
  return { added: true, store };
}

export function removeCorrection(root, { edgeId }) {
  const paths = codemapPaths(root);
  const store = loadCorrections(root);
  const before = store.corrections.length;
  store.corrections = store.corrections.filter((entry) => entry.edge_id !== edgeId);
  const removed = before - store.corrections.length;
  if (removed > 0) {
    fs.mkdirSync(paths.dir, { recursive: true });
    fs.writeFileSync(paths.corrections, `${JSON.stringify(store, null, 2)}\n`);
  }
  return { removed, store };
}
