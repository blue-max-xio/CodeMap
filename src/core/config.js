import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { sha1 } from './hash.js';

export const CODEMAP_DIR = '.codemap';
export const CONFIG_FILE = 'config.yaml';
export const MAP_FILE = 'map.json';
export const MARKDOWN_FILE = 'map.md';
export const CORRECTIONS_FILE = 'corrections.json';

export function codemapPaths(root) {
  const dir = path.join(root, CODEMAP_DIR);
  return {
    dir,
    config: path.join(dir, CONFIG_FILE),
    map: path.join(dir, MAP_FILE),
    markdown: path.join(dir, MARKDOWN_FILE),
    corrections: path.join(dir, CORRECTIONS_FILE),
    cache: path.join(dir, '.cache', 'facts.json'),
    viewer: path.join(dir, 'viewer.html'),
  };
}

export function defaultConfig(name = path.basename(process.cwd())) {
  return { version: 1, name, roots: [{ path: '.' }] };
}

export function normalizeConfig(raw, root) {
  const problems = [];
  if (!raw || typeof raw !== 'object') problems.push('config must be a mapping');
  if (raw?.version !== 1) problems.push(`unsupported version ${JSON.stringify(raw?.version)} (expected 1)`);
  if (!Array.isArray(raw?.roots) || raw.roots.length === 0) problems.push('roots must be a non-empty list');

  const roots = [];
  for (const [index, entry] of (raw?.roots || []).entries()) {
    if (typeof entry === 'string') {
      roots.push({ path: entry, name: path.basename(path.resolve(root, entry)) });
      continue;
    }
    if (!entry || typeof entry.path !== 'string') {
      problems.push(`roots[${index}] needs a path`);
      continue;
    }
    roots.push({ path: entry.path, name: entry.name || path.basename(path.resolve(root, entry.path)) });
  }
  const names = new Set();
  for (const entry of roots) {
    if (names.has(entry.name)) problems.push(`duplicate root name ${entry.name}`);
    names.add(entry.name);
  }
  if (problems.length) throw new Error(`invalid ${CONFIG_FILE}:\n  - ${problems.join('\n  - ')}`);

  return {
    version: 1,
    name: raw.name || path.basename(root),
    roots: roots.map((entry) => ({ path: entry.path.replace(/\/+$/, '') || '.', name: entry.name })),
  };
}

export function configHash(config) {
  return `sha1:${sha1(JSON.stringify(config))}`;
}

export function loadConfig(root) {
  const paths = codemapPaths(root);
  if (!fs.existsSync(paths.config)) {
    throw new Error(`no ${CODEMAP_DIR}/${CONFIG_FILE} in ${root}. Run \`codemap init\` first.`);
  }
  const raw = YAML.parse(fs.readFileSync(paths.config, 'utf8'));
  const config = normalizeConfig(raw, root);
  return { config, hash: configHash(config), paths };
}

export function writeConfig(root, config) {
  const paths = codemapPaths(root);
  fs.mkdirSync(paths.dir, { recursive: true });
  const body = YAML.stringify({
    version: 1,
    name: config.name,
    roots: config.roots.map((entry) => ({ path: entry.path, name: entry.name })),
  });
  fs.writeFileSync(paths.config, body);
  const ignoreFile = path.join(paths.dir, '.gitignore');
  if (!fs.existsSync(ignoreFile)) fs.writeFileSync(ignoreFile, '.cache/\nviewer.html\n');
  return paths;
}

export function rootPath(root, entry) {
  return path.resolve(root, entry.path);
}
