import { collect, memberChain, objectPair, stringValue, walk } from '../ast.js';

const HTTP_METHODS = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options'];

export function envAccess(node) {
  if (!node) return null;
  if (node.type === 'member_expression') {
    const chain = memberChain(node);
    if (chain && chain.length === 3 && chain[0] === 'process' && chain[1] === 'env') return chain[2];
    return null;
  }
  if (node.type === 'subscript_expression') {
    const object = node.childForFieldName('object');
    const chain = memberChain(object);
    if (chain && chain.join('.') === 'process.env') {
      const index = node.childForFieldName('index');
      const name = stringValue(index);
      if (name) return name;
    }
  }
  return null;
}

export function fileScope(tree) {
  const consts = new Map();
  const envs = new Map();
  const instances = new Map();

  for (const declarator of collect(tree.rootNode, 'variable_declarator')) {
    const name = declarator.childForFieldName('name');
    const value = declarator.childForFieldName('value');
    if (name?.type !== 'identifier' || !value) continue;

    const env = envAccess(value);
    if (env) {
      envs.set(name.text, env);
      continue;
    }
    const literal = stringValue(value);
    if (literal !== null) {
      consts.set(name.text, literal);
      continue;
    }
    if (value.type === 'call_expression') {
      const chain = memberChain(value.childForFieldName('function'));
      if (chain && chain.join('.') === 'axios.create') {
        const args = value.childForFieldName('arguments')?.namedChildren || [];
        const options = args.find((arg) => arg.type === 'object');
        const baseURL = objectPair(options, 'baseURL');
        if (baseURL) instances.set(name.text, baseURL);
      }
    }
  }
  return { consts, envs, instances };
}

function splitAbsolute(value) {
  const match = value.match(/^(https?:\/\/[^/]+)(\/.*)?$/i);
  if (!match) return null;
  return { host: match[1], path: match[2] || '/' };
}

function analyzeUrl(node, scope, depth = 0) {
  if (!node || depth > 4) return { raw: '', base: null, path: null, dynamic: true };

  if (node.type === 'string') {
    const value = stringValue(node);
    if (value === null) return { raw: node.text, base: null, path: null, dynamic: true };
    const absolute = splitAbsolute(value);
    if (absolute) return { raw: value, base: { kind: 'host', value: absolute.host }, path: absolute.path, dynamic: false };
    return { raw: value, base: null, path: value, dynamic: false };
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

  if (node.type === 'binary_expression' && node.childForFieldName('operator')?.text === '+') {
    const left = analyzeUrl(node.childForFieldName('left'), scope, depth + 1);
    const right = analyzeUrl(node.childForFieldName('right'), scope, depth + 1);
    return {
      raw: node.text,
      base: left.base || (left.path ? null : right.base),
      path: [left.path, right.path].filter(Boolean).join('') || null,
      dynamic: left.dynamic || right.dynamic,
    };
  }

  if (node.type === 'template_string') {
    const parts = node.namedChildren;
    let base = null;
    let path = '';
    let dynamic = false;
    for (const part of parts) {
      if (part.type === 'string_fragment') {
        path += part.text;
        continue;
      }
      if (part.type !== 'template_substitution') continue;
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
      const resolved = analyzeUrl(inner, scope, depth + 1);
      if (!base && resolved.base) base = resolved.base;
      if (resolved.path) path += resolved.path;
      else dynamic = true;
    }
    return { raw: node.text, base, path: path || null, dynamic: dynamic || !base };
  }

  return { raw: node.text, base: { kind: 'unknown', value: node.text }, path: null, dynamic: true };
}

export function extractHttpClient({ file, tree }) {
  const facts = [];
  const scope = fileScope(tree);

  for (const call of collect(tree.rootNode, 'call_expression')) {
    const fn = call.childForFieldName('function');
    const chain = memberChain(fn);
    if (!chain) continue;
    const args = call.childForFieldName('arguments')?.namedChildren || [];
    if (args.length === 0) continue;

    let client = null;
    let method = null;
    let urlNode = null;
    let baseFromInstance = null;

    if (chain.length === 1 && chain[0] === 'fetch') {
      client = 'fetch';
      method = 'GET';
      urlNode = args[0];
      const options = args.find((arg) => arg.type === 'object');
      const declared = objectPair(options, 'method');
      if (declared) method = (stringValue(declared) || 'GET').toUpperCase();
    } else if (chain[0] === 'axios' && chain.length === 1) {
      client = 'axios';
      method = 'GET';
      urlNode = args[0];
      const options = args.find((arg) => arg.type === 'object');
      const declared = objectPair(options, 'method');
      if (declared) method = (stringValue(declared) || 'GET').toUpperCase();
    } else if (chain[0] === 'axios' && HTTP_METHODS.includes(chain[1])) {
      client = 'axios';
      method = chain[1].toUpperCase();
      urlNode = args[0];
    } else if (chain[0] === 'got' && HTTP_METHODS.includes(chain[1])) {
      client = 'got';
      method = chain[1].toUpperCase();
      urlNode = args[0];
    } else if (scope.instances.has(chain[0]) && HTTP_METHODS.includes(chain[1])) {
      client = 'axios';
      method = chain[1].toUpperCase();
      urlNode = args[0];
      baseFromInstance = analyzeUrl(scope.instances.get(chain[0]), scope);
    } else {
      continue;
    }

    const url = analyzeUrl(urlNode, scope);
    const base = url.base || (baseFromInstance ? baseFromInstance.base : null);
    const path = url.path || (baseFromInstance ? url.raw : null);
    if (!base && !path) continue;

    facts.push({
      kind: 'http.call',
      evidence: url.dynamic || (base && base.kind === 'unknown') ? 'inferred' : 'static',
      extractor: 'js/http-client@1',
      line: call.startPosition.row + 1,
      data: {
        method,
        client,
        url: {
          raw: url.raw.slice(0, 200),
          base: base || null,
          path: path || null,
        },
      },
    });
  }
  return facts;
}
