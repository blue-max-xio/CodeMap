import { collect, memberChain, stringValue, walk } from '../ast.js';
import { extractImports, resolveSpecifier } from './imports.js';

const METHODS = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options'];

function keyword(args, name) {
  for (const arg of args) {
    if (arg.type !== 'keyword_argument') continue;
    if (arg.childForFieldName('name')?.text === name) return arg.childForFieldName('value');
  }
  return null;
}

function assignedRouters(tree) {
  const routers = new Map();
  for (const node of collect(tree.rootNode, 'assignment')) {
    const left = node.childForFieldName('left');
    const right = node.childForFieldName('right');
    if (left?.type !== 'identifier' || right?.type !== 'call') continue;
    const chain = memberChain(right.childForFieldName('function'));
    if (!chain || chain.join('.') !== 'APIRouter') continue;
    const args = right.childForFieldName('arguments')?.namedChildren || [];
    routers.set(left.text, stringValue(keyword(args, 'prefix')) || '');
  }
  return routers;
}

function importTarget(imports, localName) {
  for (const record of imports) {
    for (const name of record.names || []) {
      if (name.local === localName) return { specifier: record.specifier, exportKey: name.imported, relative: record.relative };
    }
  }
  return null;
}

export function extractHttpServer({ file, tree, fileSet }) {
  const facts = [];
  const routers = assignedRouters(tree);
  const imports = extractImports(tree);
  const includePrefixes = new Map();

  // FastAPI registers routes through decorators, so only decorator calls and
  // calls on a known app/router object are route registrations.
  // tree-sitter hands out fresh node wrappers on every access, so dedupe by
  // byte range rather than by object identity.
  const routeCalls = new Map();
  const addCall = (call) => routeCalls.set(`${call.startIndex}:${call.endIndex}`, call);
  for (const decorator of collect(tree.rootNode, 'decorator')) {
    const call = decorator.namedChildren.find((child) => child.type === 'call');
    if (call) addCall(call);
  }
  for (const call of collect(tree.rootNode, 'call')) {
    const chain = memberChain(call.childForFieldName('function'));
    if (chain && (routers.has(chain[0]) || ['app', 'application'].includes(chain[0]))) addCall(call);
  }

  for (const call of routeCalls.values()) {
    const chain = memberChain(call.childForFieldName('function'));
    if (!chain) continue;
    const method = chain[chain.length - 1];
    const owner = chain[0];
    const args = call.childForFieldName('arguments')?.namedChildren || [];

    if (method === 'include_router') {
      const routerNode = args.find((arg) => arg.type === 'identifier');
      if (!routerNode) continue;
      const prefix = stringValue(keyword(args, 'prefix')) || '';
      const local = routers.has(routerNode.text);
      const imported = local ? null : importTarget(imports, routerNode.text);
      const resolved = imported ? resolveSpecifier(file, imported.specifier, fileSet) : null;
      const exportKey = local ? `local:${routerNode.text}` : imported?.exportKey || null;
      if (local) includePrefixes.set(exportKey, (includePrefixes.get(exportKey) || '') + prefix);
      facts.push({
        kind: 'http.mount',
        evidence: 'static',
        extractor: 'py/http-server@1',
        line: call.startPosition.row + 1,
        data: {
          router: routerNode.text,
          prefix,
          targetFile: resolved || (local ? file : null),
          exportKey,
        },
      });
      continue;
    }

    if (!METHODS.includes(method)) continue;
    const path = stringValue(args[0]);
    if (path === null) continue;
    const exportKey = routers.has(owner) ? `local:${owner}` : `local:${owner}`;
    const routerPrefix = routers.get(owner) || '';
    facts.push({
      kind: 'http.route',
      evidence: 'static',
      extractor: 'py/http-server@1',
      line: call.startPosition.row + 1,
      data: {
        method: method.toUpperCase(),
        path,
        framework: 'fastapi',
        router: owner,
        exportKey,
        mount: routerPrefix,
      },
    });
  }

  for (const fact of facts) {
    if (fact.kind !== 'http.route') continue;
    const extra = includePrefixes.get(fact.data.exportKey);
    if (extra) fact.data.mount = `${extra}${fact.data.mount}`;
  }
  return facts;
}
