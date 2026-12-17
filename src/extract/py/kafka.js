import { collect, foldIdentifier, memberChain, stringValue } from '../ast.js';
import { envAccess } from './http-client.js';

function keyword(args, name) {
  for (const arg of args) {
    if (arg.type !== 'keyword_argument') continue;
    if (arg.childForFieldName('name')?.text === name) return arg.childForFieldName('value');
  }
  return null;
}

function topicExpression(node, root) {
  const literal = stringValue(node);
  if (literal !== null) return { topic: literal, topic_ref: 'literal', evidence: 'static' };
  if (node?.type === 'identifier') {
    const folded = foldIdentifier(root, node.text);
    if (folded) return { topic: folded, topic_ref: 'const', evidence: 'inferred' };
  }
  const env = envAccess(node);
  if (env) return { topic: `env:${env}`, topic_ref: 'env', evidence: 'inferred' };
  if (node) return { topic: node.text.slice(0, 120), topic_ref: 'computed', evidence: 'inferred' };
  return null;
}

export function extractKafka({ tree }) {
  const facts = [];
  for (const call of collect(tree.rootNode, 'call')) {
    const chain = memberChain(call.childForFieldName('function'));
    if (!chain) continue;
    const method = chain[chain.length - 1];
    const args = call.childForFieldName('arguments')?.namedChildren || [];

    if (method === 'produce') {
      const node = args[0]?.type === 'keyword_argument' ? keyword(args, 'topic') : args[0];
      const resolved = node ? topicExpression(node, tree.rootNode) : null;
      if (!resolved) continue;
      facts.push({
        kind: 'topic.publish',
        evidence: resolved.evidence,
        extractor: 'py/kafka@1',
        line: call.startPosition.row + 1,
        data: { topic: resolved.topic, topic_ref: resolved.topic_ref, client: 'confluent-kafka' },
      });
      continue;
    }

    if (method === 'send' && args[0] && chain[0] !== 'res') {
      const resolved = topicExpression(args[0], tree.rootNode);
      if (!resolved || resolved.topic_ref === 'computed') continue;
      facts.push({
        kind: 'topic.publish',
        evidence: resolved.evidence,
        extractor: 'py/kafka@1',
        line: call.startPosition.row + 1,
        data: { topic: resolved.topic, topic_ref: resolved.topic_ref, client: 'aiokafka' },
      });
      continue;
    }

    if (method === 'subscribe') {
      const node = args[0]?.type === 'keyword_argument' ? keyword(args, 'topics') : args[0];
      const items = node?.type === 'list' || node?.type === 'tuple' ? node.namedChildren : node ? [node] : [];
      for (const item of items) {
        const resolved = topicExpression(item, tree.rootNode);
        if (!resolved) continue;
        facts.push({
          kind: 'topic.subscribe',
          evidence: resolved.evidence,
          extractor: 'py/kafka@1',
          line: call.startPosition.row + 1,
          data: { topic: resolved.topic, topic_ref: resolved.topic_ref, client: 'confluent-kafka' },
        });
      }
    }
  }

  // aiokafka constructs its topic on the consumer/producer.
  for (const call of collect(tree.rootNode, 'call')) {
    const chain = memberChain(call.childForFieldName('function'));
    if (!chain) continue;
    const name = chain[chain.length - 1];
    if (name !== 'AIOKafkaConsumer') continue;
    const args = call.childForFieldName('arguments')?.namedChildren || [];
    const resolved = args[0] ? topicExpression(args[0], tree.rootNode) : null;
    if (!resolved) continue;
    facts.push({
      kind: 'topic.subscribe',
      evidence: resolved.evidence,
      extractor: 'py/kafka@1',
      line: call.startPosition.row + 1,
      data: { topic: resolved.topic, topic_ref: resolved.topic_ref, client: 'aiokafka' },
    });
  }
  return facts;
}
