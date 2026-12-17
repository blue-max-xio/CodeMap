import { collect, memberChain, stringValue } from '../ast.js';

const METHODS = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options'];
const CLIENTS = ['requests', 'httpx'];

export function envAccess(node) {
  if (!node) return null;
  if (node.type === 'subscript') {
    const value = node.childForFieldName('value');
    if (memberChain(value)?.join('.') === 'os.environ') {
      const index = node.namedChildren.find((child) => child.type === 'string');
      return stringValue(index);
    }
    return null;
  }
  if (node.type === 'call') {
    const chain = memberChain(node.childForFieldName('function'));
    if (!chain) return null;
    const joined = chain.join('.');
    if (joined === 'os.getenv' || joined === 'os.environ.get') {
      const args = node.childForFieldName('arguments')?.namedChildren || [];
      return stringValue(args[0]);
    }
  }
  return null;
}

export function fileScope(tree) {
  const consts = new Map();
  const envs = new Map();
  for (const node of collect(tree.rootNode, 'assignment')) {
    const left = node.childForFieldName('left');
    const right = node.childForFieldName('right');
    if (left?.type !== 'identifier' || !right) continue;
    const env = envAccess(right);
    if (env) {
      envs.set(left.text, env);
      continue;
    }
    const literal = stringValue(right);
    if (literal !== null) consts.set(left.text, literal);
  }
  return { consts, envs };
}

function splitAbsolute(value) {
  const match = value.match(/^(https?:\/\/[^/]+)(\/.*)?$/i);
  if (!match) return null;
  return { host: match[1], path: match[2] || '/' };
}

function analyzeUrl(node, scope, depth = 0) {
  if (!node || depth > 4) return { raw: '', base: null, path: null, dynamic: true };

  if (node.type === 'string') {
    const parts = node.namedChildren;
    const hasInterpolation = parts.some((part) => part.type === 'interpolation');
    if (!hasInterpolation) {
      const value = stringValue(node);
      if (value === null) return { raw: node.text, base: null, path: null, dynamic: true };
      const absolute = splitAbsolute(value);
      if (absolute) return { raw: value, base: { kind: 'host', value: absolute.host }, path: absolute.path, dynamic: false };
      return { raw: value, base: null, path: value, dynamic: false };
    }
    let base = null;
    let path = '';
    let dynamic = false;
    for (const part of parts) {
      if (part.type === 'string_content') {
        path += part.text;
        continue;
      }
      if (part.type !== 'interpolation') continue;
      const inner = part.namedChildren[0];
      const env = envAccess(inner);
      if (env && !base) {
        base = { kind: 'env', name: env };
        continue;
      }
      if (inner?.type === 'identifier') {
        const envName = scope.envs.get(inner.text);
        if (envName && !base) {
          base = { kind: 'env', name: envName };
          continue;
        }
        const literal = scope.consts.get(inner.text);
        if (literal !== undefined && !base) {
          const absolute = splitAbsolute(literal);
          if (absolute) {
            base = { kind: 'host', value: absolute.host };
            path += absolute.path;
            continue;
          }
        }
      }
      dynamic = true;
    }
    return { raw: node.text, base, path: path || null, dynamic: dynamic || !base };
  }

  if (node.type === 'binary_operator') {
    const left = analyzeUrl(node.childForFieldName('left'), scope, depth + 1);
    const right = analyzeUrl(node.childForFieldName('right'), scope, depth + 1);
    return {
      raw: node.text,
      base: left.base || right.base,
      path: [left.path, right.path].filter(Boolean).join('') || null,
      dynamic: left.dynamic || right.dynamic,
    };
  }

  if (node.type === 'identifier') {
    const env = scope.envs.get(node.text);
    if (env) return { raw: node.text, base: { kind: 'env', name: env }, path: null, dynamic: true };
    const literal = scope.consts.get(node.text);
    if (literal !== undefined) {
      const absolute = splitAbsolute(literal);
      if (absolute) return { raw: literal, base: { kind: 'host', value: absolute.host }, path: absolute.path, dynamic: false };
      return { raw: literal, base: null, path: literal, dynamic: false };
    }
    return { raw: node.text, base: { kind: 'unknown', value: node.text }, path: null, dynamic: true };
  }

  return { raw: node.text, base: { kind: 'unknown', value: node.text.slice(0, 80) }, path: null, dynamic: true };
}

export function extractHttpClient({ tree }) {
  const facts = [];
  const scope = fileScope(tree);

  for (const call of collect(tree.rootNode, 'call')) {
    const chain = memberChain(call.childForFieldName('function'));
    if (!chain || chain.length < 2) continue;
    const [owner, method] = chain;
    if (!METHODS.includes(method)) continue;
    if (!CLIENTS.includes(owner) && !/^(session|client|s|http)$/.test(owner)) continue;

    const args = call.childForFieldName('arguments')?.namedChildren || [];
    const urlNode = args[0];
    if (!urlNode) continue;
    const url = analyzeUrl(urlNode, scope);
    if (!url.base && !url.path) continue;

    facts.push({
      kind: 'http.call',
      evidence: url.dynamic || url.base?.kind === 'unknown' ? 'inferred' : 'static',
      extractor: 'py/http-client@1',
      line: call.startPosition.row + 1,
      data: {
        method: method.toUpperCase(),
        client: owner === 'httpx' ? 'httpx' : 'requests',
        url: { raw: url.raw.slice(0, 200), base: url.base || null, path: url.path || null },
      },
    });
  }
  return facts;
}
