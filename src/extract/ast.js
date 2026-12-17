// Small helpers over tree-sitter nodes. They exist so extractors read like the
// syntax they target instead of like a pile of childForFieldName calls.

export function line(node) {
  return node.startPosition.row + 1;
}

export function text(node) {
  return node ? node.text : '';
}

export function walk(node, visit) {
  if (!node) return;
  visit(node);
  for (const child of node.namedChildren) walk(child, visit);
}

export function collect(root, types) {
  const wanted = new Set(Array.isArray(types) ? types : [types]);
  const found = [];
  walk(root, (node) => {
    if (wanted.has(node.type)) found.push(node);
  });
  return found;
}

// a.b.c -> ['a','b','c']; null when the chain contains anything dynamic.
export function memberChain(node) {
  if (!node) return null;
  if (node.type === 'identifier' || node.type === 'property_identifier') return [node.text];
  if (node.type === 'member_expression') {
    const object = memberChain(node.childForFieldName('object'));
    const property = memberChain(node.childForFieldName('property'));
    if (!object || !property) return null;
    return [...object, ...property];
  }
  if (node.type === 'attribute') {
    const object = memberChain(node.childForFieldName('object'));
    const attribute = node.childForFieldName('attribute');
    if (!object || !attribute) return null;
    return [...object, attribute.text];
  }
  return null;
}

export function callName(call) {
  const fn = call.childForFieldName('function') || call.childForFieldName('name');
  const chain = memberChain(fn);
  return chain ? chain.join('.') : null;
}

export function callArguments(call) {
  const args = call.childForFieldName('arguments');
  return args ? args.namedChildren : [];
}

const ESCAPES = { n: '\n', t: '\t', r: '\r', '\\': '\\', "'": "'", '"': '"', '`': '`' };

export function stringValue(node) {
  if (!node) return null;
  if (node.type === 'string') {
    if (node.namedChildren.some((child) => child.type === 'template_substitution' || child.type === 'interpolation')) {
      return null;
    }
    const parts = node.namedChildren.filter(
      (child) => child.type === 'string_fragment' || child.type === 'string_content' || child.type === 'escape_sequence',
    );
    if (parts.length === 0) {
      const raw = node.text;
      const quote = raw[0];
      if (raw.length >= 2 && raw[raw.length - 1] === quote && (quote === '"' || quote === "'")) {
        return raw.slice(1, -1);
      }
      return null;
    }
    return parts
      .map((child) => {
        if (child.type !== 'escape_sequence') return child.text;
        const body = child.text.slice(1);
        return ESCAPES[body] ?? body;
      })
      .join('');
  }
  if (node.type === 'template_string') {
    if (node.namedChildren.some((child) => child.type === 'template_substitution')) return null;
    return node.namedChildren
      .filter((child) => child.type === 'string_fragment')
      .map((child) => child.text)
      .join('');
  }
  return null;
}

export function objectPair(objectNode, key) {
  if (!objectNode) return null;
  for (const child of objectNode.namedChildren) {
    if (child.type !== 'pair' && child.type !== 'object_pair') continue;
    const keyNode = child.childForFieldName('key');
    const name = stringValue(keyNode) ?? keyNode?.text;
    if (name === key) return child.childForFieldName('value');
  }
  return null;
}

export function isTestFile(file) {
  return (
    /(^|\/)(__tests__|tests?)\//.test(file) ||
    /\.(test|spec)\.[a-z]+$/.test(file) ||
    /(^|\/)test_[^/]+\.py$/.test(file) ||
    /_test\.py$/.test(file) ||
    /(^|\/)conftest\.py$/.test(file)
  );
}

// Same-file constant folding: `const TOPIC = 'x'` then `send({topic: TOPIC})`.
export function foldIdentifier(root, name) {
  let value = null;
  walk(root, (node) => {
    if (value !== null) return;
    if (node.type === 'lexical_declaration' || node.type === 'variable_declaration') {
      for (const declarator of node.namedChildren) {
        if (declarator.type !== 'variable_declarator') continue;
        const id = declarator.childForFieldName('name');
        const init = declarator.childForFieldName('value');
        if (!id || id.text !== name || !init) continue;
        value = stringValue(init);
      }
    }
    if (node.type === 'assignment' && node.childForFieldName('left')?.text === name) {
      const right = node.childForFieldName('right');
      const literal = right ? stringValue(right) : null;
      if (literal !== null) value = literal;
    }
  });
  return value;
}
