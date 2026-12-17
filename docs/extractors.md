# Extractors

Each extractor reads one file and emits *facts*: small records that say what
was seen and where. Extractors never decide whether two facts are the same
contract — that is the linker's job. Keeping the two apart is what makes the
evidence table possible.

```
file ──► extractor ──► facts ──► compose mounts ──► link ──► map.json
```

## Fact kinds

| kind | extractor | data |
| --- | --- | --- |
| `http.route` | js/http-server, py/http-server | method, path, framework, router, mount |
| `http.mount` | js/http-server, py/http-server | router, prefix, targetFile, exportKey |
| `http.call` | js/http-client, py/http-client | method, client, url `{raw, base, path}` |
| `topic.publish` | js/kafka, py/kafka | topic, topic_ref, client |
| `topic.subscribe` | js/kafka, py/kafka | topic, topic_ref, client, group |
| `env.read` | js/env, py/env | name, default |
| `env.def` | config/dotenv, config/compose, config/dockerfile | name, value, source, compose_service |
| `pkg.import` | js/imports, py/imports | specifier, package |
| `pkg.export` | config/manifests | name, version, kind, dir |
| `service.manifest` | config/manifests | manifest, name, version, kind |
| `test.reference` | tests | ref (`route` or `topic`), value |

Every fact carries `repo`, `file`, `line`, `evidence` and `extractor` so a
finding can always be traced to a line.

## JavaScript and TypeScript

Tries two grammars: `typescript` and `tsx` (chosen by extension).

| what | recognised pattern |
| --- | --- |
| app object | `const app = express()` |
| router | `const r = express.Router()`, `Router()`, `app.route()` |
| routes | `<router>.<get\|post\|put\|patch\|delete\|head\|options\|all>('/path', …)` |
| mounts | `app.use('/prefix', router)` — same file, or an imported router resolved through `imports` |
| Next.js | `app/**/route.ts` exports named `GET`/`POST`/… |
| calls | `fetch(url)`, `axios.<method>(url)`, `axios(url, {method})`, `got.<method>(url)`, `<instance>.<method>()` where the instance came from `axios.create({ baseURL })` |
| topics | `producer.send({ topic })`, `producer.produce({ topic })`, `consumer.subscribe({ topic \| topics })` |
| env | `process.env.X`, `process.env['X']`, `const { X = 'd' } = process.env` |
| packages | non-relative `import … from 'specifier'`, scoped names kept whole |

Route ownership is tracked in `exportedNames`: `export default router`,
`export { router }` and `module.exports = router` map a local variable to the
name an importer will use. That key is what lets `app.use` find the routes it
prefixes.

## Python

Grammar: `python`.

| what | recognised pattern |
| --- | --- |
| routes | decorators `@app.<method>('/path')` and `@router.<method>('/path')` |
| router prefix | `APIRouter(prefix='/v1')` |
| mounts | `app.include_router(router, prefix='/api')`, resolved through `from <module> import <name>` (absolute and relative) |
| calls | `requests.<method>(url)`, `httpx.<method>(url)`, and the same on `session`, `client`, `s`, `http` |
| topics | `producer.produce('topic')`, `producer.produce(topic='x')`, `consumer.subscribe(['a','b'])`, `AIOKafkaConsumer('a')`, `AIOKafkaProducer.send('a', …)` |
| env | `os.environ['X']`, `os.environ.get('X', 'd')`, `os.getenv('X', 'd')` |
| packages | absolute `import x` / `from x import y` |

Python routes are only collected from decorators and from calls on a known
`app`/`APIRouter`, so `client.get('/x')` inside a function body is not mistaken
for a route.

## Config files

| file | extractor | emitted |
| --- | --- | --- |
| `.env`, `.env.*` | config/dotenv | `env.def` with the literal value |
| `Dockerfile*` | config/dockerfile | `env.def` from `ENV KEY=VALUE` |
| `docker-compose*.yml`, `compose*.yml` | config/compose | `env.def` per service key, plus `compose_service` |
| `package.json` | config/manifests | `service.manifest`, and one `pkg.export` per workspace package |
| `pyproject.toml` | config/manifests | `service.manifest` from `[project]` or `[tool.poetry]` |
| `pnpm-workspace.yaml` | config/manifests | workspace globs |

Workspace globs are expanded against the files actually walked, so a missing
directory cannot invent a package.

A compose file at the system root belongs to no single root. Its `services:`
keys name roots, so each `env.def` is attributed to the service it names; when
the name matches no root the fact is dropped rather than attached to a
fictional service.

## Resolving a call to a route

This ladder is why a cross-repo edge can be `static` at all:

1. **Base URL** — `fetch('/x')` has no base (same repo). `fetch(\`${PAYMENTS_URL}/x\`)`
   has an env base. `fetch('http://payments:8001/x')` has a literal host.
2. **Service** — a literal host matches a root name or a compose service name.
   An env base is resolved through the *value* of the variable, because a base
   URL points at the callee: `CHECKOUT_URL=http://checkout:8000` in `web/.env`
   means `web` calls `checkout`. If no value is on disk, the set of services
   that define the variable is used, which is weaker.
3. **Route** — exact path with method, then exact path with any method, then a
   path-suffix match. Each step down the ladder drops the evidence class, and
   the reason is written into `attrs.reason`.

Path parameters normalise to `:param`, so `/charge/{id}`, `/charge/:id` and
`/charge/<id>` all match `/charge/123`. Parameter names are not compared,
because a rename there is not a broken contract.

## What is deliberately not extracted

* Database tables (`writers_of` returns `supported: false`).
* gRPC, GraphQL, SQS, Redis channels, WebSockets.
* Dynamic route construction, such as a path assembled from a variable at
  runtime. It is recorded as `computed` and left `inferred` at best.
* Go, Java, Ruby, Rust, PHP. The parser layer is language-agnostic; adding a
  grammar plus an extractor pair is the work.
* Runtime traces. The `observed` class exists so traces can join the map later
  without a format change.
