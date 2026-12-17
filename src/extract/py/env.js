import { collect, stringValue } from '../ast.js';
import { envAccess } from './http-client.js';

export function extractEnv({ tree }) {
  const facts = [];
  const seen = new Set();

  const push = (name, line, defaultValue = null) => {
    const key = `${name}:${line}`;
    if (!name || seen.has(key)) return;
    seen.add(key);
    facts.push({
      kind: 'env.read',
      evidence: 'static',
      extractor: 'py/env@1',
      line,
      data: { name, default: defaultValue },
    });
  };

  for (const node of collect(tree.rootNode, ['subscript', 'call'])) {
    const name = envAccess(node);
    if (!name) continue;
    let defaultValue = null;
    if (node.type === 'call') {
      const args = node.childForFieldName('arguments')?.namedChildren || [];
      if (args.length > 1) defaultValue = stringValue(args[1]);
    }
    push(name, node.startPosition.row + 1, defaultValue);
  }
  return facts;
}
