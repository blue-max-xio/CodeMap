import fs from 'node:fs';
import path from 'node:path';

const KEY_VALUE = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/;

// A CRLF line would end in \r, which `.` does not match, so every
// `key=value` and `ENV key value` line in a Windows checkout was being skipped.
function splitLines(source) {
  return source.split(/\r?\n/);
}

function unquote(value) {
  const trimmed = value.trim();
  if (trimmed.length >= 2 && (trimmed[0] === '"' || trimmed[0] === "'") && trimmed[trimmed.length - 1] === trimmed[0]) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

export function extractDotenv({ file, source }) {
  const facts = [];
  const lines = splitLines(source);
  for (const [index, raw] of lines.entries()) {
    if (!raw.trim() || raw.trim().startsWith('#')) continue;
    const match = raw.match(KEY_VALUE);
    if (!match) continue;
    facts.push({
      kind: 'env.def',
      evidence: 'static',
      extractor: 'config/dotenv@1',
      line: index + 1,
      data: { name: match[1], value: unquote(match[2]), source: path.basename(file) },
    });
  }
  return facts;
}

export function extractDockerfile({ source }) {
  const facts = [];
  const lines = splitLines(source);
  for (const [index, raw] of lines.entries()) {
    const match = raw.match(/^\s*ENV\s+([A-Za-z_][A-Za-z0-9_]*)[\s=]+(.*)$/);
    if (!match) continue;
    facts.push({
      kind: 'env.def',
      evidence: 'static',
      extractor: 'config/dockerfile@1',
      line: index + 1,
      data: { name: match[1], value: unquote(match[2]), source: 'Dockerfile' },
    });
  }
  return facts;
}

export function extractCompose({ file, yaml }) {
  const facts = [];
  const services = yaml?.services || {};
  for (const [service, definition] of Object.entries(services)) {
    const environment = definition?.environment;
    const entries = [];
    if (Array.isArray(environment)) {
      for (const item of environment) {
        const [name, ...rest] = String(item).split('=');
        entries.push([name.trim(), rest.join('=').trim() || null]);
      }
    } else if (environment && typeof environment === 'object') {
      for (const [name, value] of Object.entries(environment)) {
        entries.push([name, value === null ? null : String(value)]);
      }
    }
    for (const [name, value] of entries) {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) continue;
      facts.push({
        kind: 'env.def',
        evidence: 'static',
        extractor: 'config/compose@1',
        line: 1,
        data: { name, value, source: `${path.basename(file)}:${service}`, compose_service: service },
      });
    }
  }
  return facts;
}

function workspaceGlobs(pkg) {
  const workspaces = pkg.workspaces;
  if (Array.isArray(workspaces)) return workspaces;
  if (workspaces && Array.isArray(workspaces.packages)) return workspaces.packages;
  return [];
}

// Expands workspace globs against the files we actually walked, so a missing
// or extra directory cannot invent a package.
function expandWorkspaces(root, globs, fileSet) {
  const found = new Set();
  for (const glob of globs) {
    const pattern = String(glob).replace(/\/$/, '');
    if (!pattern.includes('*')) {
      const manifest = `${pattern}/package.json`;
      if (fileSet.has(manifest)) found.add(manifest);
      continue;
    }
    const prefix = pattern.replace(/\/?\*.*$/, '').replace(/\/$/, '');
    let entries = [];
    try {
      entries = fs.readdirSync(path.join(root, prefix || '.'), { withFileTypes: true });
    } catch {
      entries = [];
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const dir = prefix ? `${prefix}/${entry.name}` : entry.name;
      const manifest = `${dir}/package.json`;
      if (fileSet.has(manifest)) found.add(manifest);
    }
  }
  return [...found].sort();
}

export function extractPackageJson({ file, source, root, fileSet }) {
  const facts = [];
  let pkg;
  try {
    pkg = JSON.parse(source);
  } catch {
    return facts;
  }
  const isRoot = path.dirname(file) === '.';
  facts.push({
    kind: 'service.manifest',
    evidence: 'static',
    extractor: 'config/manifests@1',
    line: 1,
    data: { manifest: path.basename(file), name: pkg.name || null, version: pkg.version || null, kind: 'node' },
  });

  if (isRoot) {
    for (const manifest of expandWorkspaces(root, workspaceGlobs(pkg), fileSet)) {
      try {
        const child = JSON.parse(fs.readFileSync(path.join(root, manifest), 'utf8'));
        if (!child.name) continue;
        facts.push({
          kind: 'pkg.export',
          evidence: 'static',
          extractor: 'config/manifests@1',
          line: 1,
          data: { name: child.name, version: child.version || null, kind: 'workspace', dir: path.posix.dirname(manifest) },
        });
      } catch {
        // A malformed workspace manifest is reported by the service itself.
      }
    }
  }
  return facts;
}

export function extractPyproject({ file, source }) {
  const facts = [];
  const project = source.match(/^\[project\][\s\S]*?(?=^\[|\Z)/m)?.[0] || '';
  const poetry = source.match(/^\[tool\.poetry\][\s\S]*?(?=^\[|\Z)/m)?.[0] || '';
  const block = project || poetry;
  const name = block.match(/^\s*name\s*=\s*["']([^"']+)["']/m)?.[1] || null;
  const version = block.match(/^\s*version\s*=\s*["']([^"']+)["']/m)?.[1] || null;
  facts.push({
    kind: 'service.manifest',
    evidence: 'static',
    extractor: 'config/manifests@1',
    line: 1,
    data: { manifest: path.basename(file), name, version, kind: 'python' },
  });
  return facts;
}

// requirements.txt and setup.py carry no reliable name or version, but they
// are still the manifest that makes a Python repo a service.
export function extractRequirements({ file, source }) {
  const pinned = source.split('\n').filter((raw) => /^[A-Za-z0-9_.\-]+\s*==/.test(raw.trim())).length;
  return [
    {
      kind: 'service.manifest',
      evidence: 'static',
      extractor: 'config/manifests@1',
      line: 1,
      data: { manifest: path.basename(file), name: null, version: null, kind: 'python', dependencies: pinned },
    },
  ];
}

export function extractPnpmWorkspace({ source }) {
  const facts = [];
  const match = source.match(/^packages:\s*\n((?:\s*-\s*.+\n?)+)/m);
  if (!match) return facts;
  for (const line of match[1].split('\n')) {
    const glob = line.replace(/^\s*-\s*/, '').replace(/^["']|["']$/g, '').trim();
    if (!glob) continue;
    facts.push({
      kind: 'pkg.workspace-glob',
      evidence: 'static',
      extractor: 'config/manifests@1',
      line: 1,
      data: { glob },
    });
  }
  return facts;
}
