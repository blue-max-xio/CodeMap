# codemap

**A cross-repo contract map that only claims what it can point at.**

Architecture tools tell you what your services are supposed to talk about.
Agents then repeat it with confidence. `codemap` starts from the other end: it
reads the code, finds the places where one service names another — an HTTP call,
a Kafka topic, an env var, a shared package — links them across repositories,
and attaches the exact file and line that justifies each link.

Every edge in the map is one of four things:

| class | means | example |
| --- | --- | --- |
| `static` | both ends are literal and matched exactly | `web` calls `POST /api/v1/orders`; the base URL comes from `CHECKOUT_URL=http://checkout:8000` |
| `inferred` | joined through a heuristic, and the heuristic is named | a topic held in a const; a path matched by suffix because the base URL was unresolved |
| `tested` | a consumer-side test names the route or topic; the original class is kept in `base_evidence` | |
| `observed` | reserved for runtime traces | not written yet |

An edge that cannot be classified is not written. That is the point: the map is
allowed to say "I don't know", which is what makes the rest of it worth reading.

## Quickstart

```bash
git clone https://github.com/antony-bluedev/codemap && cd codemap && npm install
node bin/codemap.js init /path/to/system   # finds roots, writes .codemap/config.yaml
node bin/codemap.js scan /path/to/system   # writes .codemap/map.json + map.md, opens the viewer
```

Once published to npm, the same thing is `npx -y @antony-bluedev/codemap init`.
The package is scoped because `codemap` is already taken on npm by an unrelated
project; the binary is still called `codemap`.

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
  inferred   2
  tested     0
```

## Ask it from an agent

```bash
claude mcp add codemap -- npx -y @antony-bluedev/codemap mcp /path/to/system
```

Any MCP client works:

```json
{ "mcpServers": { "codemap": { "command": "npx", "args": ["-y", "@antony-bluedev/codemap", "mcp", "/path/to/system"] } } }
```

Eight tools, each answering with ids, evidence and source lines:

| tool | question |
| --- | --- |
| `map_overview` | services, contract counts, edges by evidence, current findings |
| `who_publishes` | who emits this Kafka topic |
| `who_consumes` | who reads it, and in which consumer group |
| `callers_of` | who calls this HTTP route |
| `writers_of` | who writes this table (`supported: false` in v1 — it says so) |
| `impact_of` | everything affected by changing a node, with per-hop evidence and caveats |
| `edge_evidence` | the source lines behind one edge, and whether a cited line has gone stale |
| `flag_edge` | suppress an edge you checked and found wrong; writes a correction and rescans |

`impact_of` reports each hop with its evidence class and adds a caveat sentence
for every `inferred` hop, so an agent can quote the uncertainty instead of
smoothing it over.

```
{
  "topic": "topic:order.placed",
  "consumers": [
    {
      "service": "service:accounting",
      "edge_id": "e:abae88d3e286",
      "evidence": "static",
      "confidence": "high",
      "sources": [{ "repo": "accounting", "file": "app/consumer.py", "line": 4 }]
    }
  ]
}
```

## The viewer

![the codemap viewer](docs/viewer.png)

`codemap view` serves a self-contained page: services in violet, routes green,
topics amber, env vars blue, packages pink. Solid lines are `static`, dashed
amber lines are `inferred`, tested edges carry a green dot. Filters hide a class
or a node type; clicking a node or an edge opens its sources.

Wrong edge? Flag it. The viewer, `codemap flag <edge-id>` and
`codemap flag <edge-id> --undo` all write `.codemap/corrections.json`, which is
applied to `map.json` by id and counted in `stats.suppressed`. Corrections
survive rescans, and the id is a hash of the two ends, so it survives until
those ends actually change.

## Findings

Derived after corrections, sorted by severity:

`event_without_consumers` · `event_without_publishers` · `route_ambiguous` ·
`env_conflicting_defaults` · `package_version_skew` · `route_without_callers` ·
`env_read_undefined` · `env_defined_unused` · `package_without_importers`

The interesting ones need more than one repository. `env_conflicting_defaults`
only exists because `.env.example` and `docker-compose.yml` disagree about
`DB_URL`, and `event_without_consumers` only exists because the publisher and
the missing consumer live in different repos.

## Updates

```bash
codemap update           # incremental; only changed files are re-read
codemap update --watch   # follow edits
```

Facts are cached per file by content hash and extractor version. Edges are
always re-linked globally, because a per-file edge is not a thing. If nothing
changed, nothing is written: the map file stays byte-identical, so it is safe to
commit and diff.

## How the join works

A cross-repo call is `static` only when the base URL resolves without guessing.
`codemap` reads the *value* of the base-URL variable, because a base URL points
at the callee:

```ts
// web/src/index.ts
const checkout = process.env.CHECKOUT_URL;
await axios.post(`${checkout}/api/v1/orders`, body);
```

```dotenv
# web/.env
CHECKOUT_URL=http://checkout:8000
```

That resolves to one service, the path and method match exactly one route, and
the edge is written as `static`/`high` with both source lines. When the path
cannot be matched exactly, the map falls back to a path suffix and downgrades
the edge to `inferred`/`low`, saying so in `attrs.reason`. When two routes match
equally well it picks one, records the other in `attrs.alternatives`, and emits
a `route_ambiguous` finding.

The ladder, the per-language patterns and the config-file rules are in
[docs/extractors.md](docs/extractors.md). The file format, node grammar,
evidence table and findings are in [docs/format.md](docs/format.md).

## Bench

`bench/systems/conformance` is a five-service system (TypeScript + Python,
HTTP + Kafka + env + a workspace package) with hand-written ground truth: 15
edges, 6 findings, 5 agent questions.

```bash
node bench/runner/run.js conformance
```

```
conformance
  edges    precision 100.0%  recall 100.0%  (15 found, 15 expected)
  questions 5/5
```

The runner fails on a missed edge, an invented edge, a wrong evidence class, or
a wrong answer, and it runs inside the test suite, so the benchmark cannot rot
quietly. One system is a start, not a claim about every codebase.

## Limits

* Two languages today: TypeScript/JavaScript and Python. The parser layer is
  language-agnostic; each new language needs a grammar plus an extractor pair.
* No runtime traces. `observed` exists in the format but nothing writes it.
* No tables, gRPC, GraphQL, SQS, Redis, or WebSockets.
* Routes assembled at runtime come out `computed` and stay `inferred`.
* A callee only reachable through a name that appears in no `.env`, compose file
  or literal is invisible until you correct it.

## Layout

```
src/core/      config, hashing, walking, fact cache, link, evidence, findings, corrections, impact
src/extract/   tree-sitter layer, JS/TS + Python extractors, config-file extractors
src/cli/       init, scan, update, view, flag
src/view/      HTML renderer and canvas app
src/mcp/       MCP server and tools (also used by the bench runner)
bench/         conformance system, ground truth, runner
test/          extractor, linker, scan-pipeline and CLI/MCP tests
```

No build step. Grammars are vendored as WASM and loaded from `grammars/`, so
nothing is compiled or downloaded at install time.

```bash
npm test          # 27 tests: extractors, linker, pipeline, CLI, MCP
npm run bench     # conformance fixture against hand-written ground truth
```

MIT.
