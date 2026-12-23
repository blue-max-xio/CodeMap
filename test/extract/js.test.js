import assert from 'node:assert/strict';
import test from 'node:test';
import { parseSource } from '../../src/extract/treesitter.js';
import { extractHttpServer } from '../../src/extract/js/http-server.js';
import { extractHttpClient } from '../../src/extract/js/http-client.js';
import { extractKafka } from '../../src/extract/js/kafka.js';
import { extractEnv } from '../../src/extract/js/env.js';
import { composeMounts, extractFile } from '../../src/extract/index.js';

async function factsFor(source, file = 'src/index.ts', fileSet = new Set([file])) {
  const tree = await parseSource('typescript', source);
  return [
    ...extractHttpServer({ file, tree, fileSet }),
    ...extractHttpClient({ file, tree }),
    ...extractKafka({ tree }),
    ...extractEnv({ tree }),
  ].map((fact) => ({ ...fact, repo: 'svc', file }));
}

test('express routes get the mount prefix from a same-file router', async () => {
  const facts = await factsFor(`
    const app = express();
    const router = Router();
    router.post('/charge/:id', handler);
    app.use('/api/v1', router);
  `);
  const composed = composeMounts(facts);
  const route = composed.find((fact) => fact.kind === 'http.route');
  assert.equal(route.data.method, 'POST');
  assert.equal(route.data.path, '/charge/:id');
  assert.equal(route.data.mount, '/api/v1');
});

test('a router mounted across files resolves through the import', async () => {
  const tree = await parseSource('typescript', `
    import orders from './routes/orders';
    const app = express();
    app.use('/api/v1', orders);
  `);
  const routes = await parseSource('typescript', `
    const router = Router();
    router.post('/orders', handler);
    export default router;
  `);
  const fileSet = new Set(['src/index.ts', 'src/routes/orders.ts']);
  const mounts = extractHttpServer({ file: 'src/index.ts', tree, fileSet }).map((fact) => ({ ...fact, repo: 'svc', file: 'src/index.ts' }));
  const routeFacts = extractHttpServer({ file: 'src/routes/orders.ts', tree: routes, fileSet }).map((fact) => ({
    ...fact,
    repo: 'svc',
    file: 'src/routes/orders.ts',
  }));
  const composed = composeMounts([...mounts, ...routeFacts]);
  const route = composed.find((fact) => fact.kind === 'http.route');
  assert.equal(route.data.mount, '/api/v1');
});

test('fetch with an env base records the env var as the join', async () => {
  const facts = await factsFor(`
    const base = process.env.PAYMENTS_URL;
    async function charge() {
      await fetch(\`\${base}/charge\`, { method: 'POST' });
    }
  `);
  const call = facts.find((fact) => fact.kind === 'http.call');
  assert.equal(call.data.method, 'POST');
  assert.deepEqual(call.data.url.base, { kind: 'env', name: 'PAYMENTS_URL' });
  assert.equal(call.data.url.path, '/charge');
  assert.equal(call.evidence, 'static');
});

test('axios instance baseURL is used for calls through it', async () => {
  const facts = await factsFor(`
    const api = axios.create({ baseURL: 'http://payments:8001' });
    api.post('/refund', payload);
  `);
  const call = facts.find((fact) => fact.kind === 'http.call');
  assert.equal(call.data.method, 'POST');
  assert.deepEqual(call.data.url.base, { kind: 'host', value: 'http://payments:8001' });
  assert.equal(call.data.url.path, '/refund');
});

test('a topic held in a const is inferred, not static', async () => {
  const facts = await factsFor(`
    export const ORDER_TOPIC = 'order.placed';
    await producer.send({ topic: ORDER_TOPIC, messages: [] });
  `);
  const publish = facts.find((fact) => fact.kind === 'topic.publish');
  assert.equal(publish.data.topic, 'order.placed');
  assert.equal(publish.data.topic_ref, 'const');
  assert.equal(publish.evidence, 'inferred');
});

test('env reads cover member access and destructuring', async () => {
  const facts = await factsFor(`
    const a = process.env.DB_URL;
    const { PORT = '3000' } = process.env;
  `);
  const reads = facts.filter((fact) => fact.kind === 'env.read');
  assert.deepEqual(reads.map((fact) => fact.data.name).sort(), ['DB_URL', 'PORT']);
  assert.equal(reads.find((fact) => fact.data.name === 'PORT').data.default, '3000');
});

test('a spec file confirms contracts but never creates them', async () => {
  const source = `
    import request from 'supertest';
    const app = express();
    app.post('/upload', handler);
    it('uploads', () => request(app).post('/api/v1/orders'));
  `;
  const facts = await extractFile({
    repo: 'svc',
    file: 'src/file-upload.interceptor.spec.ts',
    source,
    root: '/tmp/svc',
    fileSet: new Set(['src/file-upload.interceptor.spec.ts']),
  });
  assert.equal(facts.filter((fact) => fact.kind === 'http.route').length, 0);
  assert.equal(facts.filter((fact) => fact.kind === 'http.call').length, 0);
  assert.ok(facts.some((fact) => fact.kind === 'test.reference'));
});
