import { collect, stringValue, walk } from '../ast.js';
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
      extractor: 'js/env@1',
      line,
      data: { name, default: defaultValue },
    });
  };

  for (const node of collect(tree.rootNode, ['member_expression', 'subscript_expression'])) {
    const name = envAccess(node);
    if (name) push(name, node.startPosition.row + 1);
  }

  // const { DB_URL, PORT = '3000' } = process.env
  for (const declarator of collect(tree.rootNode, 'variable_declarator')) {
    const pattern = declarator.childForFieldName('name');
    const value = declarator.childForFieldName('value');
    if (pattern?.type !== 'object_pattern' || !value) continue;
    const chain = value.type === 'member_expression' ? value.text : '';
    if (chain !== 'process.env') continue;
    for (const child of pattern.namedChildren) {
      if (child.type === 'shorthand_property_identifier_pattern') {
        push(child.text, child.startPosition.row + 1);
      }
      if (child.type === 'object_assignment_pattern') {
        const left = child.childForFieldName('left');
        const right = child.childForFieldName('right');
        push(left?.text, child.startPosition.row + 1, stringValue(right));
      }
    }
  }
  return facts;
}
