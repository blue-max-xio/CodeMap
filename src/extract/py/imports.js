import path from 'node:path';
import { collect } from '../ast.js';

export function extractImports(tree) {
  const imports = [];
  for (const node of collect(tree.rootNode, ['import_statement', 'import_from_statement'])) {
    if (node.type === 'import_statement') {
      for (const child of node.namedChildren) {
        const name = child.type === 'aliased_import' ? child.childForFieldName('name') : child;
        if (!name) continue;
        imports.push({
          specifier: name.text,
          line: node.startPosition.row + 1,
          kind: 'python',
          defaultName: null,
          names: [],
          module: name.text,
        });
      }
      continue;
    }
    const moduleNode = node.childForFieldName('module_name');
    const module = moduleNode ? moduleNode.text : '';
    const names = [];
    let defaultName = null;
    for (const child of node.namedChildren) {
      if (child === moduleNode) continue;
      if (child.type === 'aliased_import') {
        const name = child.childForFieldName('name')?.text;
        const alias = child.childForFieldName('alias')?.text;
        if (name) names.push({ imported: name, local: alias || name });
      } else if (child.type === 'dotted_name') {
        names.push({ imported: child.text, local: child.text });
      }
      if (child.type === 'wildcard_import') defaultName = '*';
    }
    imports.push({
      specifier: module,
      line: node.startPosition.row + 1,
      kind: 'python',
      module,
      relative: moduleNode?.type === 'relative_import',
      defaultName,
      names,
    });
  }
  return imports;
}

// `from .users import router` -> app/users.py (or app/users/__init__.py)
export function resolveSpecifier(fromFile, specifier, fileSet) {
  if (!specifier.startsWith('.')) {
    // `from app.routes import router` resolves from the repo root, which is how
    // Python projects lay out packages.
    const base = specifier.replace(/\./g, '/');
    for (const candidate of [`${base}.py`, `${base}/__init__.py`]) {
      if (fileSet.has(candidate)) return candidate;
    }
    return null;
  }
  const dots = specifier.match(/^\.+/)[0].length;
  const rest = specifier.slice(dots).replace(/^\./, '').replace(/\./g, '/');
  let base = path.posix.dirname(fromFile);
  for (let i = 1; i < dots; i += 1) base = path.posix.dirname(base);
  const target = rest ? path.posix.join(base, rest) : base;
  const candidates = [`${target}.py`, `${target}/__init__.py`, target];
  for (const candidate of candidates) if (fileSet.has(candidate)) return candidate;
  return null;
}
