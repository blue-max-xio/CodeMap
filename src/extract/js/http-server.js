import { collect, memberChain, objectPair, stringValue, walk } from '../ast.js';
import { extractImports, resolveSpecifier } from './imports.js';

const METHODS = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options', 'all'];

function callInfo(call) {
  const fn = call.childForFieldName('function');
  if (fn?.type !== 'member_expression') return null;
  const object = fn.childForFieldName('object');
  const property = fn.childForFieldName('property');
  if (object?.type !== 'identifier' || !property) return null;
  return { object: object.text, method: property.text.toLowerCase(), line: call.startPosition.row + 1 };
}

function declaredRouters(tree) {
  const apps = new Set();
  const routers = new Set();
  for (const declarator of collect(tree.rootNode, 'variable_declarator')) {
    const name = declarator.childForFieldName('name');
    const value = declarator.childForFieldName('value');
    if (name?.type !== 'identifier' || value?.type !== 'call_expression') continue;
    const fn = value.childForFieldName('function');
    const chain = memberChain(fn);
    const callee = chain ? chain.join('.') : fn?.text;
    if (callee === 'express') apps.add(name.text);
    if (callee === 'express.Router' || callee === 'Router') routers.add(name.text);
  }
  return { apps, routers };
}

// Which local variable is exported, and under what name. Imported routers are
// matched to routes through this key.
function exportedNames(tree) {
  const exports = new Map();
  for (const node of collect(tree.rootNode, ['export_statement', 'assignment_expression'])) {
    if (node.type === 'export_statement') {
      const value = node.childForFieldName('value');
      if (node.text.startsWith('export default') && value?.type === 'identifier') {
        exports.set(value.text, 'default');
      }
      for (const child of node.namedChildren) {
        if (child.type === 'export_clause') {
          for (const spec of child.namedChildren) {
            const name = spec.childForFieldName('name');
            const alias = spec.childForFieldName('alias');
            if (name) exports.set(name.text, (alias || name).text);
          }
        }
        if (child.type === 'lexical_declaration') {
          for (const declarator of child.namedChildren) {
            const name = declarator.childForFieldName('name');
            if (name?.type === 'identifier') exports.set(name.text, name.text);
          }
        }
      }
      continue;
    }
    const left = node.childForFieldName('left');
    const right = node.childForFieldName('right');
    if (left?.text === 'module.exports' && right?.type === 'identifier') exports.set(right.text, 'default');
  }
  return exports;
}

function importTarget(imports, localName) {
  for (const record of imports) {
    if (record.defaultName === localName) return { specifier: record.specifier, exportName: 'default' };
    for (const name of record.names) {
      if (name.local === localName) return { specifier: record.specifier, exportName: name.imported };
    }
  }
  return null;
}

// Next.js app-router routes are derived from the file path, not from calls.
function nextRoute(file, tree) {
  const match = file.match(/(^|\/)app\/(.*\/)?route\.(ts|tsx|js|jsx)$/);
  if (!match) return [];
  const segments = (match[2] || '').replace(/\/$/, '').split('/').filter(Boolean);
  const url = `/${segments.join('/')}`.replace(/\/$/, '') || '/';
  const methods = [];
  for (const node of collect(tree.rootNode, 'export_statement')) {
    if (!node.text.startsWith('export')) continue;
    for (const child of node.namedChildren) {
      if (child.type === 'function_declaration' || child.type === 'lexical_declaration') {
        const name = child.childForFieldName('name')?.text ||
          child.namedChildren[0]?.childForFieldName('name')?.text;
        if (name && ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'].includes(name)) methods.push(name);
      }
    }
  }
  return methods.map((method) => ({
    kind: 'http.route',
    evidence: 'static',
    extractor: 'js/http-server@1',
    line: 1,
    data: { method, path: url, framework: 'next', router: null, exportKey: null, mount: '' },
  }));
}

export function extractHttpServer({ file, tree, fileSet }) {
  const facts = [];
  const { apps, routers } = declaredRouters(tree);
  const exports = exportedNames(tree);
  const imports = extractImports(tree);
  const mounts = [];
  const routes = [];

  for (const call of collect(tree.rootNode, 'call_expression')) {
    const info = callInfo(call);
    if (!info) continue;
    const args = call.childForFieldName('arguments')?.namedChildren || [];

    if (info.method === 'use') {
      const [first, second] = args;
      const path = stringValue(first);
      const target = path === null ? first : second;
      if (target?.type !== 'identifier') continue;
      const prefix = path === null ? '' : path;
      const local = routers.has(target.text) || apps.has(target.text);
      // The app object is often created in another module, so an imported
      // owner or an imported router is enough to trust a `.use('/x', y)`.
      const knownOwner = apps.has(info.object) || routers.has(info.object) || Boolean(importTarget(imports, info.object));
      if (!knownOwner && !local && !importTarget(imports, target.text)) continue;
      if (path !== null && !prefix.startsWith('/')) continue;
      const exportKey = local ? `local:${target.text}` : null;
      const imported = local ? null : importTarget(imports, target.text);
      const resolved = imported ? resolveSpecifier(file, imported.specifier, fileSet) : null;
      const record = {
        kind: 'http.mount',
        evidence: 'static',
        extractor: 'js/http-server@1',
        line: info.line,
        data: {
          router: target.text,
          prefix,
          targetFile: resolved || (local ? file : null),
          exportKey: local ? exportKey : imported?.exportName || null,
        },
      };
      mounts.push(record);
      continue;
    }

    if (!METHODS.includes(info.method)) continue;
    if (!apps.has(info.object) && !routers.has(info.object) && !importTarget(imports, info.object)) continue;
    if (!apps.has(info.object) && !routers.has(info.object)) continue;
    const path = stringValue(args[0]);
    if (path === null) continue;
    const exportKey = exports.get(info.object) ? exports.get(info.object) : `local:${info.object}`;
    routes.push({
      kind: 'http.route',
      evidence: 'static',
      extractor: 'js/http-server@1',
      line: info.line,
      data: {
        method: info.method === 'all' ? 'ANY' : info.method.toUpperCase(),
        path,
        framework: 'express',
        router: info.object,
        exportKey,
        mount: '',
      },
    });
  }

  facts.push(...routes, ...mounts);
  facts.push(...nextRoute(file, tree));
  return facts;
}
