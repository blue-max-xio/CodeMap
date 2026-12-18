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

