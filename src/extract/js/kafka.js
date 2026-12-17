import { collect, foldIdentifier, memberChain, objectPair, stringValue } from '../ast.js';
import { envAccess } from './http-client.js';

function topicExpression(node, root) {
  const literal = stringValue(node);
  if (literal !== null) return { topic: literal, topic_ref: 'literal', evidence: 'static' };
  if (node?.type === 'identifier') {
    const folded = foldIdentifier(root, node.text);
    if (folded) return { topic: folded, topic_ref: 'const', evidence: 'inferred' };
  }
  const env = envAccess(node);
  if (env) return { topic: `env:${env}`, topic_ref: 'env', evidence: 'inferred', unresolved: true };
  if (node?.type === 'template_string' || node?.type === 'binary_expression') {
    return { topic: node.text.slice(0, 120), topic_ref: 'computed', evidence: 'inferred', unresolved: true };
  }
  return null;
}

export function extractKafka({ tree }) {
  const facts = [];
  for (const call of collect(tree.rootNode, 'call_expression')) {
    const chain = memberChain(call.childForFieldName('function'));
    if (!chain) continue;
    const method = chain[chain.length - 1];
    if (method !== 'send' && method !== 'subscribe' && method !== 'produce') continue;

    const args = call.childForFieldName('arguments')?.namedChildren || [];
    const options = args.find((arg) => arg.type === 'object');
    const direct = args.find((arg) => arg.type === 'string' || arg.type === 'identifier');

    if (method === 'produce' && direct) {
      const resolved = topicExpression(direct, tree.rootNode);
      if (!resolved) continue;
      facts.push({
        kind: 'topic.publish',
        evidence: resolved.evidence,
        extractor: 'js/kafka@1',
        line: call.startPosition.row + 1,
        data: { topic: resolved.topic, topic_ref: resolved.topic_ref, client: 'kafkajs' },
      });
      continue;
    }

    const topicNode = objectPair(options, 'topic');
    if (topicNode) {
      const resolved = topicExpression(topicNode, tree.rootNode);
      if (!resolved) continue;
      const group = objectPair(options, 'groupId');
      const isPublish = method === 'send' || method === 'produce';
      facts.push({
        kind: isPublish ? 'topic.publish' : 'topic.subscribe',
        evidence: resolved.evidence,
        extractor: 'js/kafka@1',
        line: call.startPosition.row + 1,
        data: {
          topic: resolved.topic,
          topic_ref: resolved.topic_ref,
          client: 'kafkajs',
          ...(group ? { group: stringValue(group) || group.text } : {}),
        },
      });
      continue;
    }

    const topicsNode = objectPair(options, 'topics');
    if (topicsNode?.type === 'array') {
      for (const element of topicsNode.namedChildren) {
        const resolved = topicExpression(element, tree.rootNode);
        if (!resolved) continue;
        facts.push({
          kind: 'topic.subscribe',
          evidence: resolved.evidence,
          extractor: 'js/kafka@1',
          line: call.startPosition.row + 1,
          data: { topic: resolved.topic, topic_ref: resolved.topic_ref, client: 'kafkajs' },
        });
      }
    }
  }
  return facts;
}
