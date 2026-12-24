# codemap

**A map that shows its sources — or doesn't draw it.**

An agent renames a field on `order.placed`. The tests pass. Accounting's consumer,
in another repository, breaks in production on Tuesday.

`codemap` tells you who that consumer is before you touch the publisher, and shows
the file and line it learned it from. When it can't point at a line, it doesn't
draw the edge.

![the codemap viewer](docs/viewer.png)

```
# from an MCP client: impact_of("topic:order.placed")
{
  "affected": [
    { "name": "accounting", "via": { "type": "consumes",  "evidence": "static",   "confidence": "high"   } },
    { "name": "checkout",   "via": { "type": "publishes", "evidence": "inferred", "confidence": "medium" } }
  ],
  "caveats": [
    "service:checkout is reached through an inferred publishes edge (heuristic match)"
  ]
}
```

Trimmed for width; these are tool results, not shell commands. The `static` hop cites `accounting/app/consumer.py:4`; the
`inferred` hop cites `checkout/src/orders/publish.ts:8` and says out loud that it
guessed, because the topic name is held in a constant rather than written inline.

## When it says no

Every edge is one of `static`, `inferred`, `tested` or `observed`, and an edge
that can't be classified is not written. That refusal is the product. Two things
it does instead of guessing:

```
writers_of("orders")
{ "supported": false,
  "reason": "table contracts are not extracted in v1",
  "suggestion": "use callers_of for the HTTP surface in front of this table" }
```

```
edge_evidence("e:bc053ac9771f")
{ "evidence": "inferred",
  "snippet": "await producer.send({ topic: ORDER_TOPIC, ... })",
  "attrs": { "topic_ref": "const" } }
```

The second one is a real edge, downgraded because the topic comes through a
constant. A tool that admits this is worth more than one that doesn't, because
you know which half of the map to trust.

## Quickstart

Two minutes, from nothing to a map you can query.

```bash
git clone https://github.com/blue-max-xio/CodeMap && cd CodeMap && npm install

node bin/codemap.js scan bench/systems/conformance   # the bundled five-service fixture
node bin/codemap.js view bench/systems/conformance   # serve it at 127.0.0.1:7878
```

`scan` prints:

```
accounting + checkout + email + payments + web
  services  5
  routes    5
  topics    2
  env vars  5
  packages  1
  files     20

Edges by evidence
  static    13
  inferred  2
  tested    0

Findings
  warn DB_URL has conflicting defaults
      postgres://localhost/payments vs postgres://payments-db/payments
  info KAFKA_BROKERS is defined but never read
      set in config but no code reads it
  info RETRY_LIMIT is defined but never read
      set in config but no code reads it
  info GET /health has no callers
      no service in the scanned repos calls this route
  info POST /orders has no callers
      no service in the scanned repos calls this route
  … 1 more in .codemap/map.md
```

For your own system, point it at the directory that holds your service repos:

```bash
node bin/codemap.js init ../my-platform            # find the roots, write .codemap/config.yaml
node bin/codemap.js scan ../my-platform            # print the map
node bin/codemap.js view ../my-platform            # then look at it
```

Then give an agent the same directory:

```bash
claude mcp add codemap -- node "$PWD/bin/codemap.js" mcp "$PWD/../my-platform"
```

Any MCP client works — same command and absolute paths:

```json
{ "mcpServers": { "codemap": { "command": "node", "args": ["/abs/path/CodeMap/bin/codemap.js", "mcp", "/abs/path/my-platform"] } } }
```

## Install

Node.js 20 or newer is required. The installers check for it and stop with a
message if `node` is missing or too old.

Linux and macOS:

```bash
curl -fsSL https://raw.githubusercontent.com/blue-max-xio/CodeMap/main/install.sh | sh
```

Windows, from PowerShell:

```powershell
irm https://raw.githubusercontent.com/blue-max-xio/CodeMap/main/install.ps1 | iex
```

Each one downloads the archive for your platform from the
[latest release](https://github.com/blue-max-xio/CodeMap/releases/latest),
checks it against the release's `SHA256SUMS`, and installs nothing if the digest
does not match. Then:

```bash
codemap scan ../my-platform
```

`install.sh` installs into `~/.local` — the launcher at `~/.local/bin/codemap`,
the payload in `~/.local/lib/codemap` — and takes `--prefix <dir>` to install
elsewhere. `install.ps1` installs into `%LOCALAPPDATA%\codemap` and takes
`-Prefix <dir>` and `-AddToPath`, which appends its `bin` to your user PATH.
Both take `--version`/`-Version` to install a specific tag instead of the
latest.

Not on npm yet. `@blue-max-xio/codemap` is the name it will publish under, but
nothing is on the registry, so `npx @blue-max-xio/codemap` and
`npm i -g @blue-max-xio/codemap` will not find it. The release archives above
are the install path for 0.2.0.

Every command in this README also works from a checkout, with
`node bin/codemap.js` in place of `codemap`.

## What you get, by moment

**Before a change.** `impact_of` walks out from a node and reports every hop with
its evidence class, adding a caveat sentence for each inferred hop. `who_consumes`
and `callers_of` answer the single question in the opening paragraph.

**In review.** `map.json` is deterministic and content-hashed. Change a contract
and the diff shows exactly that edge appearing or disappearing, with its sources.
No source change means a byte-identical file, so it commits cleanly and never
noises up a PR. `codemap diff base.json head.json --exit-code` turns that into a
CI gate:

```
base  base.json (15 edges)
head  head.json (15 edges)

removed
  − checkout publishes order.placed  inferred  e:bc053ac9771f

added
  + checkout publishes order.placed.v2  inferred  e:7b375f04e801

nodes
  + topic:order.placed.v2

findings
  + event_without_consumers  order.placed.v2 has no consumers
  + event_without_publishers  order.placed has no publishers

2 edge(s) added or removed, 0 evidence change(s)
```

The same call runs in CI as a composite action, which comments on the pull
request and updates its own comment on each push:

```yaml
- uses: blue-max-xio/CodeMap@main
  with:
    path: .
    fail-on-change: false   # true to block the merge
```

**Onboarding.** `map_overview` gives an agent the shape of the system in one call;
the viewer gives a human the same thing as a picture. Services violet, routes
green, topics amber, env vars blue, packages pink. Solid lines are `static`,
dashed amber lines are `inferred`, a green dot marks `tested`.

**Keeping it honest.** `flag_edge` suppresses an edge you checked and found wrong.
It writes `.codemap/corrections.json`, rescans, and returns the new edge count.
Corrections are keyed by a hash of the edge's two ends, so they survive rescans
and expire only when those endpoints really change. The agent can correct the
map, not just read it.

```bash
codemap flag e:bc053ac9771f --reason "topic is built from a tenant id"
codemap flag e:bc053ac9771f --undo
```

## How the join works

A cross-repo call is `static` only when the base URL resolves without guessing.
`codemap` reads the *value* of the base-URL variable, because a base URL points at
the callee:

```ts
// web/src/index.ts
const checkout = process.env.CHECKOUT_URL;
await axios.post(`${checkout}/api/v1/orders`, body);
```

```dotenv
# web/.env
CHECKOUT_URL=http://checkout:8000
```

One service, one exact path-and-method match, so the edge is `static`/`high` with
both source lines. When the path can't be matched exactly, the map falls back to
a path suffix and downgrades to `inferred`/`low`, naming the reason. When two
routes match equally well it picks one, records the other in
`attrs.alternatives`, and emits a `route_ambiguous` finding.

Per-language patterns and config-file rules: [docs/extractors.md](docs/extractors.md).
Format, node grammar, evidence table, findings: [docs/format.md](docs/format.md).
Real-code results and known gaps: [docs/real-world.md](docs/real-world.md).

## Why not X

These are good tools. They answer a different question.

| tool | what it does | where it stops |
| --- | --- | --- |
| Aider's repo map | ranks a repo's symbols by how often they're referenced, to fit context in the window | one repo, symbols rather than contracts, no links between services |
| Repomix | packs a repo into a single AI-friendly file | one repo; it's context packing, not a graph |
| architecture and code-graph MCPs | expose a graph to an agent | most index a single repository; the ones that model services generally take the architecture as input rather than deriving it from code |

`codemap` maps the links *between* repos and records the file and line behind each
one. If your agent never crosses a repo boundary, you don't need it.

## Proof, and how much it's worth

`bench/systems/conformance` is a five-service system — TypeScript and Python, HTTP,
Kafka, env vars, a workspace package — with hand-written ground truth.

```
conformance
  edges    precision 100.0%  recall 100.0%  (15 found, 15 expected)
  questions 5/5
```

The runner fails on a missed edge, an invented edge, a wrong evidence class or a
wrong answer, and it runs inside the test suite, so the benchmark can't rot
quietly.

That's a fixture we wrote ourselves, which is the weakest form of evidence. So
the tool was also run, untuned, against a real one: **immich** — 1,258 files
across a NestJS server, a FastAPI service and a SvelteKit frontend, pinned at
`c1404a4`, scanned in five seconds.

It found all three FastAPI routes on the exact lines, and 69 edges. It found
**neither** of the two real cross-service contracts: the server builds its calls
with `fetch(new URL('predict', url))`, which the extractor doesn't parse, and
defines its routes with NestJS decorators, which it doesn't read either.

That's a recall of 0 on the only thing that matters, published on purpose. The
configuration layer held up — 69 edges, every route exact, nothing invented on
the call graph — and the three gaps behind that zero are named and ordered in
the roadmap. The run also caught a bug worth having: spec files were creating contracts, and a
`.spec.ts` was inventing a route node in the server. Test files now only confirm
contracts. Numbers, line references and the gap list:
[docs/real-world.md](docs/real-world.md).

## Who this is for

Platform and backend teams running five or more services across several
repositories, where an AI agent is expected to change code on both sides of a
contract. The value shows up the first time `impact_of` names a consumer in a repo
the agent never opened.

If you have a single repo, or the agent only ever touches one service, a directory
walk is enough. That's not a smaller use of this tool; it's a different problem.

## Roadmap

Local and free stays the core; it's the honest unit of the product.

- **Close the gaps the immich run found**, in this order: `new URL(path, base)`,
  NestJS decorator routes, values carried from an env var through a config object,
  and env noise from devcontainers.
- **More real systems** to scan, and more languages. Go and Java first; the parser
  layer is language-agnostic, each language needs a grammar and an extractor pair.
- **Runtime evidence.** `observed` exists in the format and nothing writes it yet.
  Consuming OTel traces would upgrade guessed edges to measured ones.
- **Hosted team version.** A map that rebuilds on every push, cross-org search,
  and the history of a contract over time — "this topic had three consumers in
  March, one in June."

## Reference

<details>
<summary>MCP tools (8)</summary>

| tool | question |
| --- | --- |
| `map_overview` | services, contract counts, edges by evidence, findings |
| `who_publishes` | who emits this Kafka topic |
| `who_consumes` | who reads it, and in which consumer group |
| `callers_of` | who calls this HTTP route |
| `writers_of` | who writes this table — `supported: false` in v1, and says so |
| `impact_of` | everything affected by changing a node, per hop |
| `edge_evidence` | source lines behind one edge, and whether a cited line went stale |
| `flag_edge` | suppress an edge and rescan |

</details>

<details>
<summary>What it extracts, and what it doesn't</summary>

Nodes: `service`, `route`, `topic`, `env`, `package`. Edges: `calls`, `publishes`,
`consumes`, `configures`, `reads-env`, `imports`.

Supported: TypeScript/JavaScript and Python; Express-style routes; Kafka producers
and consumers; env vars across `.env`, `.env.example`, `docker-compose.yml` and
Dockerfiles; workspace packages.

Not supported: runtime traces, gRPC, GraphQL, SQS, Redis, WebSockets, database
tables, other languages. Routes assembled at runtime stay `inferred`. A callee
reachable only through a name that appears in no config file or literal is
invisible until you flag it.

Findings: `event_without_consumers`, `event_without_publishers`, `route_ambiguous`,
`env_conflicting_defaults`, `package_version_skew`, `route_without_callers`,
`env_read_undefined`, `env_defined_unused`, `package_without_importers`.

</details>

<details>
<summary>Development</summary>

```
src/core/      config, hashing, walking, fact cache, link, evidence, findings, corrections, impact
src/extract/   tree-sitter layer, JS/TS + Python extractors, config-file extractors
src/cli/       init, scan, update, view, flag
src/view/      HTML renderer and canvas app
src/mcp/       MCP server and tools (also used by the bench runner)
bench/         conformance system, ground truth, runner
test/          extractor, linker, pipeline, CLI and MCP tests
```

No build step. Grammars are vendored as WASM and loaded from `grammars/`, so
nothing compiles or downloads at install time.

```bash
npm test          # extractor, linker, CLI and MCP tests (needs Node 22 today)
npm run bench     # conformance fixture against hand-written ground truth
codemap view --static   # export a single self-contained HTML page
```

MIT.
</details>
