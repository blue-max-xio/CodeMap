import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const conformance = path.join(projectRoot, 'bench/systems/conformance');

// The fixture keeps its committed config.yaml; generated artifacts do not
// travel with the copy.
export function tempCopy(source) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codemap-test-'));
  fs.cpSync(source, dir, { recursive: true });
  for (const name of ['.cache', 'map.json', 'map.md', 'corrections.json', 'viewer.html']) {
    fs.rmSync(path.join(dir, '.codemap', name), { recursive: true, force: true });
  }
  return dir;
}

export function readMap(root) {
  return JSON.parse(fs.readFileSync(path.join(root, '.codemap/map.json'), 'utf8'));
}

export function edgesOf(map, type) {
  return map.edges.filter((edge) => edge.type === type);
}

export function nodeByName(map, name) {
  return map.nodes.find((node) => node.name === name);
}
