import fs from 'node:fs';
import path from 'node:path';
import { collect, stringValue } from '../ast.js';

const EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts'];

export function extractImports(tree) {
  const imports = [];
  for (const node of collect(tree.rootNode, ['import_statement', 'call_expression'])) {
    if (node.type === 'import_statement') {
      const source = node.childForFieldName('source');
      const specifier = stringValue(source);
      if (!specifier) continue;
      const clause = node.namedChildren.find((child) => child.type === 'import_clause');
      const record = { specifier, line: node.startPosition.row + 1, kind: 'esm', defaultName: null, names: [] };
      if (clause) {
        for (const child of clause.namedChildren) {
          if (child.type === 'identifier') record.defaultName = child.text;
          if (child.type === 'namespace_import') record.namespace = child.text.replace(/^\*\s*as\s*/, '');
          if (child.type === 'named_imports') {
            for (const spec of child.namedChildren) {
              if (spec.type !== 'import_specifier') continue;
              const name = spec.childForFieldName('name');
              const alias = spec.childForFieldName('alias');
              record.names.push({ imported: name?.text, local: (alias || name)?.text });
            }
          }
        }
      }
      imports.push(record);
      continue;
    }
    const fn = node.childForFieldName('function');
    if (fn?.type !== 'identifier' || fn.text !== 'require') continue;
    const args = node.childForFieldName('arguments');
    const specifier = stringValue(args?.namedChildren[0]);
    if (!specifier) continue;
    imports.push({ specifier, line: node.startPosition.row + 1, kind: 'cjs', defaultName: null, names: [] });
  }
  return imports;
}

// Only relative specifiers are resolved here; a bare specifier is a package
// (workspace or external) and is handled by the package linker.
export function resolveSpecifier(fromFile, specifier, fileSet) {
  if (!specifier.startsWith('.')) return null;
  const base = path.posix.normalize(path.posix.join(path.posix.dirname(fromFile), specifier));
  const candidates = [base, ...EXTENSIONS.map((ext) => base + ext)];
  for (const ext of EXTENSIONS) candidates.push(`${base}/index${ext}`);
  candidates.push(`${base}/index`);
  for (const candidate of candidates) {
    if (fileSet.has(candidate)) return candidate;
  }
  return null;
}

export function loadTsconfigAliases(root) {
  const aliases = [];
  for (const name of ['tsconfig.json', 'jsconfig.json']) {
    const file = path.join(root, name);
    if (!fs.existsSync(file)) continue;
    try {
      const raw = fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
      const parsed = JSON.parse(raw);
      const options = parsed.compilerOptions || {};
      const baseUrl = options.baseUrl || '.';
      for (const [pattern, targets] of Object.entries(options.paths || {})) {
        aliases.push({
          pattern,
          baseUrl: path.posix.normalize(baseUrl),
          targets: Array.isArray(targets) ? targets : [targets],
        });
      }
    } catch {
      // A broken tsconfig is the repo's problem, not a reason to fail a scan.
    }
  }
  return aliases;
}

export function applyAliases(specifier, aliases, fileSet) {
  for (const alias of aliases) {
    const wildcard = alias.pattern.includes('*');
    const prefix = alias.pattern.replace('*', '');
    if (wildcard ? !specifier.startsWith(prefix) : specifier !== alias.pattern) continue;
    const rest = wildcard ? specifier.slice(prefix.length) : '';
    for (const target of alias.targets) {
      const candidate = path.posix.normalize(
        path.posix.join(alias.baseUrl, target.replace('*', rest)),
      ).replace(/^\.\//, '');
      const matches = [candidate, ...EXTENSIONS.map((ext) => candidate + ext)];
      for (const ext of EXTENSIONS) matches.push(`${candidate}/index${ext}`);
      for (const match of matches) if (fileSet.has(match)) return match;
    }
  }
  return null;
}
