import fs from 'node:fs';
import path from 'node:path';

const JS_EXTS = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts', '.d.ts'];
const MAX_PACKAGE_TARGETS = 8;

export function buildIndex(files) {
  const paths = new Set(files.map((f) => f.path));
  const byBase = new Map();
  const byNoExt = new Map();
  const byDir = new Map();
  for (const file of files) {
    const base = path.posix.basename(file.path);
    const dir = path.posix.dirname(file.path);
    if (!byBase.has(base)) byBase.set(base, []);
    byBase.get(base).push(file.path);
    const noExt = file.path.slice(0, file.path.length - path.posix.extname(file.path).length);
    if (!byNoExt.has(noExt)) byNoExt.set(noExt, []);
    byNoExt.get(noExt).push(file.path);
    if (!byDir.has(dir)) byDir.set(dir, []);
    byDir.get(dir).push(file.path);
  }
  return { paths, byBase, byNoExt, byDir };
}

function firstExisting(index, candidates) {
  for (const candidate of candidates) if (index.paths.has(candidate)) return candidate;
  return null;
}

function suffixMatch(index, suffix) {
  const clean = suffix.replace(/^\/+/, '');
  const matches = [];
  for (const p of index.paths) {
    if (p === clean || p.endsWith(`/${clean}`)) matches.push(p);
  }
  return matches;
}

export function loadAliases(root) {
  const aliases = [];
  for (const name of ['tsconfig.json', 'jsconfig.json']) {
    const file = path.join(root, name);
    if (!fs.existsSync(file)) continue;
    let raw;
    try {
      raw = fs.readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    const cleaned = raw
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/(^|[^:])\/\/.*$/gm, '$1')
      .replace(/,(\s*[}\]])/g, '$1');
    let config;
    try {
      config = JSON.parse(cleaned);
    } catch {
      continue;
    }
    const options = config.compilerOptions || {};
    const baseUrl = options.baseUrl || '.';
    const pathsMap = options.paths || {};
    for (const [pattern, targets] of Object.entries(pathsMap)) {
      const [prefix, suffix] = pattern.split('*');
      for (const target of targets) {
        const [tPrefix, tSuffix] = target.split('*');
        aliases.push({
          prefix,
          suffix: suffix ?? '',
          tPrefix: path.posix.join(baseUrl, tPrefix ?? ''),
          tSuffix: tSuffix ?? '',
        });
      }
    }
    break;
  }
  return aliases;
}

function resolveJs(fromPath, spec, index, aliases) {
  const dir = path.posix.dirname(fromPath);
  const tryJs = (base) => {
    const candidates = [base];
    for (const ext of JS_EXTS) candidates.push(base + ext);
    for (const ext of JS_EXTS) candidates.push(`${base}/index${ext}`);
    return firstExisting(index, candidates);
  };

  if (spec.startsWith('.')) {
    const base = path.posix.normalize(path.posix.join(dir, spec));
    const hit = tryJs(base);
    if (hit) return [hit];
    if (base.endsWith('.js')) return [tryJs(base.slice(0, -3))].filter(Boolean);
    return [];
  }

  for (const alias of aliases) {
    if (!spec.startsWith(alias.prefix)) continue;
    if (alias.suffix && !spec.endsWith(alias.suffix)) continue;
    const middle = spec.slice(alias.prefix.length, spec.length - alias.suffix.length);
    const base = path.posix.normalize(`${alias.tPrefix}/${middle}${alias.tSuffix}`);
    const hit = tryJs(base);
    if (hit) return [hit];
  }

  return suffixMatch(index, spec).slice(0, 1);
}

function resolvePython(fromPath, spec, index) {
  const dir = path.posix.dirname(fromPath);
  if (spec.startsWith('.')) {
    const dots = spec.match(/^\.+/)[0].length;
    let baseDir = dir;
    for (let i = 1; i < dots; i++) baseDir = path.posix.dirname(baseDir);
    const rest = spec.slice(dots).replace(/\./g, '/');
    const base = path.posix.normalize(rest ? `${baseDir}/${rest}` : baseDir);
    const hit = firstExisting(index, [`${base}.py`, `${base}/__init__.py`, `${base}.pyi`]);
    return hit ? [hit] : [];
  }
  const asPath = spec.replace(/\./g, '/');
  const hit = firstExisting(index, [`${asPath}.py`, `${asPath}/__init__.py`]);
  if (hit) return [hit];
  return suffixMatch(index, `${asPath}.py`).concat(suffixMatch(index, `${asPath}/__init__.py`)).slice(0, 1);
}

function resolveRust(fromPath, spec, index) {
  const dir = path.posix.dirname(fromPath);
  if (spec.startsWith('mod:')) {
    const name = spec.slice(4);
    return [
      firstExisting(index, [`${dir}/${name}.rs`, `${dir}/${name}/mod.rs`]),
    ].filter(Boolean);
  }
  let rest = spec.replace(/\s+/g, '');
  let baseDir = dir;
  if (rest.startsWith('crate::')) {
    rest = rest.slice(7);
    baseDir = firstExisting(index, ['src/lib.rs', 'src/main.rs']) ? 'src' : '';
  } else if (rest.startsWith('super::')) {
    rest = rest.slice(7);
    baseDir = path.posix.dirname(dir);
  } else if (rest.startsWith('self::')) {
    rest = rest.slice(6);
  } else if (/^(std|core|alloc|proc_macro)::/.test(rest)) {
    return [];
  } else {
    return [];
  }
  const segments = rest.split('::').filter(Boolean);
  for (let n = segments.length; n >= 1; n--) {
    const rel = segments.slice(0, n).join('/');
    const hit = firstExisting(index, [
      `${baseDir}/${rel}.rs`,
      `${baseDir}/${rel}/mod.rs`,
    ]);
    if (hit) return [hit];
  }
  return [];
}

export function loadGoModule(root) {
  const file = path.join(root, 'go.mod');
  if (!fs.existsSync(file)) return null;
  try {
    const match = fs.readFileSync(file, 'utf8').match(/^\s*module\s+(\S+)/m);
    return match ? match[1] : null;
  } catch {
    return null;
  }
}

function resolveGo(spec, index) {
  // A Go import names a package directory, not a file. Resolve through go.mod
  // first, then fall back to path-suffix matching for monorepos.
  let relDir = null;
  if (index.goModule) {
    if (spec === index.goModule) relDir = '.';
    else if (spec.startsWith(`${index.goModule}/`)) relDir = spec.slice(index.goModule.length + 1);
  }
  const dirs = new Set();
  if (relDir !== null) {
    dirs.add(relDir);
  } else {
    for (const p of index.paths) {
      if (!p.endsWith('.go')) continue;
      const dir = path.posix.dirname(p);
      if (dir === spec || dir.endsWith(`/${spec}`)) dirs.add(dir);
    }
  }

  const targets = [];
  for (const dir of dirs) {
    const inDir = (index.byDir.get(dir) || []).filter((p) => p.endsWith('.go') && !p.endsWith('_test.go'));
    targets.push(...inDir.slice(0, MAX_PACKAGE_TARGETS));
  }
  return targets.slice(0, MAX_PACKAGE_TARGETS);
}

function resolveQualified(spec, index, ext) {
  const asPath = spec.replace(/[.$]/g, '/').replace(/\\/g, '/');
  const candidates = [`${asPath}${ext}`];
  if (asPath.includes('/')) candidates.push(`${asPath}/index${ext}`);
  const hit = firstExisting(index, candidates);
  if (hit) return [hit];
  return suffixMatch(index, `${asPath}${ext}`).slice(0, 1);
}

function resolveInclude(fromPath, spec, index) {
  const dir = path.posix.dirname(fromPath);
  const direct = path.posix.normalize(`${dir}/${spec}`);
  if (index.paths.has(direct)) return [direct];
  return suffixMatch(index, spec).slice(0, 1);
}

export function resolveImport(fromPath, lang, spec, index, aliases) {
  switch (lang) {
    case 'typescript':
    case 'javascript':
      return resolveJs(fromPath, spec, index, aliases);
    case 'python':
      return resolvePython(fromPath, spec, index);
    case 'rust':
      return resolveRust(fromPath, spec, index);
    case 'go':
      return resolveGo(spec, index);
    case 'java':
      return resolveQualified(spec, index, '.java');
    case 'kotlin':
      return resolveQualified(spec, index, '.kt');
    case 'scala':
      return resolveQualified(spec, index, '.scala');
    case 'csharp':
      return resolveQualified(spec, index, '.cs');
    case 'php':
      return resolveQualified(spec, index, '.php');
    case 'ruby': {
      if (spec.startsWith('.')) {
        const base = path.posix.normalize(`${path.posix.dirname(fromPath)}/${spec}`);
        const hit = firstExisting(index, [`${base}.rb`, base]);
        return hit ? [hit] : [];
      }
      return suffixMatch(index, `${spec}.rb`).slice(0, 1);
    }
    case 'c':
    case 'cpp':
      return resolveInclude(fromPath, spec, index);
    default:
      return [];
  }
}
