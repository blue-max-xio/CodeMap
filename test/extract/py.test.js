import assert from 'node:assert/strict';
import test from 'node:test';
import { parseSource } from '../../src/extract/treesitter.js';
import { extractHttpServer } from '../../src/extract/py/http-server.js';
import { extractHttpClient } from '../../src/extract/py/http-client.js';
import { extractEnv } from '../../src/extract/py/env.js';
import { extractKafka } from '../../src/extract/py/kafka.js';
import { composeMounts } from '../../src/extract/index.js';

async function factsFor(source, file = 'app/main.py', fileSet = new Set([file])) {
  const tree = await parseSource('python', source);
  return [
    ...extractHttpServer({ file, tree, fileSet }),
    ...extractHttpClient({ tree }),
    ...extractEnv({ tree }),
    ...extractKafka({ tree }),
  ].map((fact) => ({ ...fact, repo: 'svc', file }));
}

test('fastapi decorators become routes with the router prefix', async () => {
  const facts = await factsFor(`
router = APIRouter(prefix="/payments")

@router.post("/charge")
def charge(payload: dict): ...
`);
  const route = facts.find((fact) => fact.kind === 'http.route');
  assert.equal(route.data.method, 'POST');
  assert.equal(route.data.path, '/charge');
  assert.equal(route.data.mount, '/payments');
  assert.equal(route.data.framework, 'fastapi');
});

test('include_router in another module applies its prefix to the target routes', async () => {
  const fileSet = new Set(['app/main.py', 'app/routes.py']);
  const main = await parseSource('python', `
from app.routes import router
app = FastAPI()
app.include_router(router, prefix="/api")
`);
  const routes = await parseSource('python', `
router = APIRouter(prefix="/payments")

@router.post("/charge")
def charge(): ...
`);
  const mountFacts = extractHttpServer({ file: 'app/main.py', tree: main, fileSet }).map((fact) => ({
    ...fact,
    repo: 'svc',
    file: 'app/main.py',
  }));
  const routeFacts = extractHttpServer({ file: 'app/routes.py', tree: routes, fileSet }).map((fact) => ({
    ...fact,
    repo: 'svc',
    file: 'app/routes.py',
  }));
  const composed = composeMounts([...mountFacts, ...routeFacts]);
  const route = composed.find((fact) => fact.kind === 'http.route');
  assert.equal(route.data.mount, '/api/payments');
});

test('requests calls with an f-string env base carry the join', async () => {
  const facts = await factsFor(`
import os
import requests

PAYMENTS = os.getenv("PAYMENTS_URL")

def charge():
    return requests.post(f"{PAYMENTS}/charge", json={})
`);
  const call = facts.find((fact) => fact.kind === 'http.call');
  assert.equal(call.data.method, 'POST');
  assert.deepEqual(call.data.url.base, { kind: 'env', name: 'PAYMENTS_URL' });
  assert.equal(call.data.url.path, '/charge');
  assert.equal(call.data.client, 'requests');
});

test('env reads cover subscript and getenv with defaults', async () => {
  const facts = await factsFor(`
import os
a = os.environ["DB_URL"]
b = os.getenv("PORT", "8000")
`);
  const reads = facts.filter((fact) => fact.kind === 'env.read');
  assert.deepEqual(reads.map((fact) => fact.data.name).sort(), ['DB_URL', 'PORT']);
  assert.equal(reads.find((fact) => fact.data.name === 'PORT').data.default, '8000');
});

test('confluent-kafka subscribe lists and aiokafka consumers are both found', async () => {
  const facts = await factsFor(`
from confluent_kafka import Consumer
from aiokafka import AIOKafkaConsumer

consumer = Consumer({"group.id": "billing"})
consumer.subscribe(["order.placed", "order.cancelled"])
other = AIOKafkaConsumer("email.queued")
`);
  const topics = facts.filter((fact) => fact.kind === 'topic.subscribe').map((fact) => fact.data.topic);
  assert.deepEqual(topics.sort(), ['email.queued', 'order.cancelled', 'order.placed']);
});
