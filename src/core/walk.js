import fs from 'node:fs';
import path from 'node:path';
import { isCandidate } from '../extract/index.js';

const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  '.hg',
  '.svn',
  'dist',
  'build',
  'out',
  'coverage',
  '.next',
  '.nuxt',
  '.turbo',
  '.venv',
  'venv',
  'env',
  '__pycache__',
  '.mypy_cache',
  '.pytest_cache',
  '.ruff_cache',
  'target',
  'vendor',
  '.codemap',
  '.idea',
  '.vscode',
  'site-packages',
]);

function readIgnoreFile(root) {
  const rules = [];
  for (const name of ['.gitignore', '.codemapignore']) {
    const file = path.join(root, name);
    if (!fs.existsSync(file)) continue;
    for (const raw of fs.readFileSync(file, 'utf8').split('\n')) {
      const line = raw.trim();
      if (!line || line.startsWith('#') || line.startsWith('!')) continue;
      rules.push(line.replace(/^\//, '').replace(/\/$/, ''));
    }
  }
  return rules;
}

function isIgnored(relative, rules) {
  const segments = relative.split('/');
  if (segments.some((segment) => IGNORED_DIRS.has(segment))) return true;
  for (const rule of rules) {
    if (!rule.includes('*')) {
      if (relative === rule || relative.startsWith(`${rule}/`)) return true;
      continue;
    }
    const pattern = new RegExp(`^${rule.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`);
    if (pattern.test(relative) || pattern.test(path.posix.basename(relative))) return true;
  }
  return false;
}

export function walkRepo(root) {
  const rules = readIgnoreFile(root);
  const files = [];
  const stack = [''];
  while (stack.length) {
    const relativeDir = stack.pop();
    const absoluteDir = path.join(root, relativeDir);
    let entries;
    try {
      entries = fs.readdirSync(absoluteDir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const relative = relativeDir ? `${relativeDir}/${entry.name}` : entry.name;
      if (isIgnored(relative, rules)) continue;
      if (entry.isDirectory()) {
        stack.push(relative);
        continue;
      }
      if (!entry.isFile()) continue;
      if (!isCandidate(relative)) continue;
      files.push(relative);
    }
  }
  return files.sort();
}

export function collectFiles(roots) {
  const all = [];
  for (const entry of roots) {
    const files = walkRepo(entry.root);
    for (const file of files) all.push({ repo: entry.name, root: entry.root, file });
  }
  return all;
}

// System-level config (docker-compose.yml, root .env) sits above the service
// roots, so it is collected once and attributed by compose service name.
export function collectRootConfigs(root) {
  let entries = [];
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries
    .filter((entry) => entry.isFile() && isCandidate(entry.name))
    .map((entry) => entry.name)
    .sort();
}

export function readFile(root, file) {
  return fs.readFileSync(path.join(root, file), 'utf8');
}
