# The map format

`codemap` writes one file: `.codemap/map.json`. It is deterministically
formatted, so a changed default value is a one-line diff and an unchanged
repository produces no diff at all.

```json
{
  "version": 1,
  "schema": "codemap/1",
  "generated_at": "2026-03-04T09:12:44Z",
  "config_hash": "sha1:5f1c…",
  "repos": ["checkout", "payments"],
  "stats": {
    "files": 42,
    "nodes": { "service": 2, "route": 7, "topic": 3, "env": 5, "package": 1 },
    "edges": 23,
    "by_evidence": { "static": 15, "inferred": 7, "tested": 1, "observed": 0 },
    "suppressed": 0,
    "findings": 4
  },
  "nodes": [],
  "edges": [],
  "findings": []
}
```

Nodes and edges are sorted by `id`, so the file is stable across machines.

## Nodes

| type | id | meaning |
| --- | --- | --- |
| `service` | `service:checkout` | one scanned repository/root |
| `route` | `route:checkout:POST /api/v1/orders` | an HTTP route, qualified by the service that serves it |
| `topic` | `topic:order.placed` | a Kafka topic name |
| `env` | `env:PAYMENTS_URL` | an environment variable name |
| `package` | `package:@acme/shared` | a shared package published from a workspace |

A route node is qualified by its service (`route:<service>:<METHOD> <path>`).
That is why there is no `serves` edge: ownership is in the id. The same path on
two services is two nodes, which is exactly the ambiguity the map must show
rather than hide.

Node shape:

```json
{
  "id": "route:checkout:POST /api/v1/orders",
  "type": "route",
  "name": "POST /api/v1/orders",
  "repo": "checkout",
  "attrs": { "method": "POST", "path": "/api/v1/orders", "framework": "express", "mount": "/api/v1" },
  "sources": [{ "repo": "checkout", "file": "src/routes/orders.ts", "line": 9, "role": "from" }]
}
```

`attrs` holds type-specific data. `sources` holds the file and line that
justify the node. Every node that comes from code has at least one source;
shared nodes (`topic`, `env`) may have none of their own because the edges that
point at them carry the sources.

## Edge types

| type | direction | example |
| --- | --- | --- |
| `calls` | service → route | `web` calls `POST /api/v1/orders` |
| `publishes` | service → topic | `checkout` publishes `order.placed` |
| `consumes` | service → topic | `accounting` consumes `order.placed` |
| `configures` | service → env | `checkout/.env` sets `PAYMENTS_URL` |
| `reads-env` | service → env | `checkout` reads `PAYMENTS_URL` |
| `imports` | service → package | `checkout` imports `@acme/shared` |

`depends-on` is **not stored**. It is derived from the edges above when the map
is read, because storing it would double the diff for no new information.
`serves` and `writes` are reserved: the first is encoded in the route node id,
the second is not extracted yet (see `writers_of`).

Edge shape:

```json
{
  "id": "e:1fd380cc126b",
  "from": "service:web",
  "to": "route:checkout:POST /api/v1/orders",
  "type": "calls",
  "evidence": "static",
  "confidence": "high",
  "attrs": { "method": "POST", "client": "axios", "join": "env:CHECKOUT_URL", "reason": "env var resolves to one service, exact path and method" },
  "sources": [
    { "repo": "web", "file": "src/index.ts", "line": 8, "role": "from" },
    { "repo": "checkout", "file": "src/routes/orders.ts", "line": 9, "role": "to" }
  ],
  "last_verified": "2026-03-04"
}
```

`id` is `e:` plus the first 12 hex characters of `sha1(from|to|type)`. It is
stable as long as both ends keep their identity, which is what makes
`corrections.json` durable across rescans.

`last_verified` is the last date this edge's content was confirmed: the day it
was first seen in its current shape. If a rescan produces the same edge — same
ends, same evidence, same sources — the old date is carried over, so an
unchanged edge keeps the date it was last confirmed on rather than the date of
the last scan.

Per-occurrence data — a default value, a client library, a mount prefix, the
env var used as a join — lives on the edge in `attrs`, never on the node.

### `attrs` worth knowing

| key | on | meaning |
| --- | --- | --- |
| `join` | `calls` | the env var that supplied the base URL for this call |
| `alternatives` | `calls` | other routes that matched equally well; the map picked the first |
| `reason` | `calls` | the sentence explaining the evidence class |
| `values` | `configures` | every distinct value found when one service sets the same variable twice |
| `base_evidence` | any upgraded edge | the class this edge had before a test upgraded it |
| `topic_ref` | `publishes`/`consumes` | `literal`, `const`, `env` or `computed` |

## Evidence classes

This is the whole product. Every edge carries a class and a confidence, and the
class is decided by the table below, not by the extractor that found the edge.

| class | confidence | when |
| --- | --- | --- |
| `static` | high | both ends are literal: a string route path served in this repo, a literal host that names a service, or an env var whose value resolves to exactly one service and whose path and method match exactly one route |
| `static` | high | a literal topic name on both publisher and consumer |
| `inferred` | medium | the topic came from a const or enum, so a rename is possible |
| `inferred` | medium | several services define the join env var and only one has a matching path |
| `inferred` | medium | several routes match the same path; the map records the alternative in `attrs.alternatives` |
| `inferred` | low | the base URL is unresolved and the match came from a path suffix |
| `inferred` | low | the topic was built from an env var or string concatenation |
| `tested` | unchanged | a consumer-side test names the route path or topic. `attrs.base_evidence` keeps the original class |
| `observed` | high | reserved for runtime traces; nothing writes it yet |

If an edge cannot be classified by this table it is not written. "Unknown" is
not an evidence class.

## Findings

Findings are derived from the map after corrections are applied, sorted by
severity then kind:

| kind | severity | fires when |
| --- | --- | --- |
| `event_without_consumers` | warn | a topic has publishers and no consumers in the scanned repos |
| `event_without_publishers` | warn | a topic has consumers and no publishers |
| `route_ambiguous` | warn | a call matched more than one route |
| `env_conflicting_defaults` | warn | one service sets the same variable to different values |
| `package_version_skew` | warn | the same package name is declared at more than one version |
| `route_without_callers` | info | no service in the scanned repos calls the route |
| `env_read_undefined` | info | code reads a variable that no config file sets |
| `env_defined_unused` | info | a config file sets a variable that no code reads |
| `package_without_importers` | info | a workspace package nothing imports |

Findings are a hint, not a verdict: `route_without_callers` on a public health
endpoint is expected.

## Corrections

`.codemap/corrections.json` records edges a human knows are wrong:

```json
{
  "version": 1,
  "corrections": [
    { "edge_id": "e:4aed08506fd6", "action": "suppress", "reason": "dynamic router", "author": "sam", "created_at": "2026-03-04" }
  ]
}
```

`suppress` removes the edge from `map.json` and increments `stats.suppressed`.
The correction is applied by id, so it survives until the two ends change
identity. `codemap flag --undo <edge-id>` removes it.

## Determinism

* `generated_at` only changes when something else changed. An idle scan writes
  nothing and leaves the file byte-identical — on any later day, not just the
  same one, because `last_verified` is carried forward for unchanged edges.
* Facts are cached per file in `.codemap/.cache/facts.json`, keyed by content
  hash and extractor version. Edges are always re-linked globally, because a
  per-file edge is not a thing.
* `codemap update` is therefore cheap but never stale: only the files that
  changed are re-read, and every edge is recomputed from the full fact set.
