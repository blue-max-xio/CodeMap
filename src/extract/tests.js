import { collect, stringValue, walk } from './ast.js';

const ROUTE_STRING = /^\/[A-Za-z0-9_\-./{}:]*$/;
const TOPIC_STRING = /^[a-z][a-z0-9_-]*(\.[a-z0-9_-]+)+$/i;

// Test files do not create contracts; they only confirm that a contract is
// exercised. The linker upgrades an existing edge to `tested`.
export function extractTestReferences({ tree }) {
  const facts = [];
  const seen = new Set();
  for (const node of collect(tree.rootNode, 'string')) {
    const value = stringValue(node);
    if (!value || seen.has(value)) continue;
    let kind = null;
    if (ROUTE_STRING.test(value) && value.length > 1) kind = 'route';
    else if (TOPIC_STRING.test(value) && value.length < 80) kind = 'topic';
    if (!kind) continue;
    seen.add(value);
    facts.push({
      kind: 'test.reference',
      evidence: 'static',
      extractor: 'tests@1',
      line: node.startPosition.row + 1,
      data: { ref: kind, value },
    });
  }
  return facts;
}
