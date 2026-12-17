import fs from 'node:fs';
import path from 'node:path';

// Facts are cached per file so an update only re-extracts what changed. Edges
// are always re-linked globally: a per-file incremental edge is not a thing.
export function loadCache(file) {
  if (!fs.existsSync(file)) return { configHash: null, files: {} };
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return { configHash: parsed.configHash || null, files: parsed.files || {} };
  } catch {
    return { configHash: null, files: {} };
  }
}

export function saveCache(file, { configHash, files }) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const ordered = {};
  for (const key of Object.keys(files).sort()) ordered[key] = files[key];
  fs.writeFileSync(file, `${JSON.stringify({ configHash, files: ordered })}\n`);
}
