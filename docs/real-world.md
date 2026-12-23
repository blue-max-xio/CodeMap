# Real code

The conformance fixture is a system we wrote to match the extractors. This page
is the opposite: a real, public, multi-service codebase, scanned without tuning
anything for it, with the misses published alongside the hits.

## What was run

[immich](https://github.com/immich-app/immich), commit `c1404a4` (2026-12-22),
three of its trees as separate services:

| root | stack | files |
| --- | --- | --- |
| `server` | NestJS, TypeScript | 763 |
| `machine-learning` | FastAPI, Python | 40 |
| `web` | SvelteKit, TypeScript | 455 |

1,258 files in total. Scan takes about five seconds on a laptop.

```bash
scripts/real-world.sh          # clones the pinned commit into /tmp and scans
```

## Result

```
services  3
  routes    3
  topics    0
  env vars  35   packages  0
  files     1258

Edges by evidence
  static    68
  inferred   1
```

| edges | count |
| --- | --- |
| `configures` | 44 |
| `reads-env` | 24 |
| `calls` | 1 |
| `publishes` / `consumes` | 0 |

Findings: 36 — 30 `env_defined_unused`, 4 `env_conflicting_defaults`,
2 `route_without_callers`.

## Ground truth, checked by hand

There are two real cross-service contracts in this system. Both were read and
confirmed in the source before the scan was run.

| contract | from | to | found |
| --- | --- | --- | --- |
| `POST /predict` | `server/src/repositories/machine-learning.repository.ts:171` | `machine-learning/immich_ml/main.py:165` | **no** |
| `GET /ping` | `server/src/repositories/machine-learning.repository.ts:133` | `machine-learning/immich_ml/main.py:160` | **no** |

Cross-service recall: **0 of 2**. Cross-service precision is not meaningful at
that count — the map claimed no cross-service edge at all, so it also invented
none. Silence is the honest failure here; it is not a wrong answer.

## What it did get right

- **All three FastAPI routes**, on the exact lines: `GET /` (155), `GET /ping`
  (160), `POST /predict` (165). 3 of 3.
- **69 edges across 1,258 files in five seconds**, 44 of them `configures` and 24
  `reads-env`. The configuration layer holds up at scale: it read
  `docker-compose.yml`, `Dockerfile`s, devcontainer files and `.env` files
  without a false node.
- **One `calls` edge, correctly hedged.** `machine-learning/scripts/healthcheck.py:22`
  calls the service's own `GET /ping` through `IMMICH_HOST`. It is written as
  `inferred`/`medium` with the reason `path matched, method not confirmed`,
  because the host is a runtime value and the method is a default.

## Why the two contracts were missed

Three separate gaps, each one concrete:

1. **`new URL(relative, base)`.** The calls read
   `fetch(new URL('predict', url), { method: 'POST', body: formData })`. The path
   is a relative segment resolved against a base at runtime. The client extractor
   understands template literals and string concatenation, not `new URL`.
2. **A URL supplied as a runtime list.** `url` comes from `this.config.urls`,
   built from `IMMICH_MACHINE_LEARNING_URL` — a comma-separated list of servers.
   Following that requires carrying a value through a config object into a loop.
3. **NestJS decorator routes.** The server declares `@Controller` and `@Post`
   methods, not `app.post(...)`. The TypeScript extractor reads Express-style
   registration, so the server contributes zero route nodes. Nothing can call a
   route the map doesn't know exists.

## What this run changed in the tool

The first scan of immich produced 100 edges and 4 routes, and one of those routes
was `POST /` attributed to the server from
`src/middleware/file-upload.interceptor.spec.ts:35`. A spec file was defining a
contract. It also produced a cross-service `calls` edge out of
`src/utils/fetch.spec.ts:10`.

Test files now produce test references and imports only — the rule the linker
already assumed when it upgrades an edge to `tested`. After the change:

| | before | after |
| --- | --- | --- |
| routes | 4 (1 from a spec) | 3 |
| edges | 100 | 69 |
| `calls` edges | 2 (1 from a spec) | 1 |

The 31 edges that disappeared were env reads inside test files. A regression test
(`test/extract/js.test.js`, "a spec file confirms contracts but never creates
them") holds the line.

## Findings are not yet about contracts

30 of 36 findings are `env_defined_unused`, nearly all from development
containers and build stages — variables set for a shell that never runs app code.
On this system the findings report config hygiene, not contract risk, and they
would only start to be about contracts once the three gaps above are closed.

## Next, in order

1. Parse `new URL(path, base)` and `fetch(new URL(...))` — removes the biggest
   class of missed calls in TypeScript codebases.
2. NestJS (`@Controller`, `@Get`, `@Post`) and FastAPI router prefixes.
3. Follow a value from an env var through a config object into a loop variable.
4. Ignore `devcontainer.json` and Docker build stages for env findings unless the
   variable is read by app code.
