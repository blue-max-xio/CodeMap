# Working in this repo

`codemap` is a Node ESM CLI (no build step) that turns a multi-repo checkout
into `.codemap/map.json`: services, HTTP routes, Kafka topics, env vars and
shared packages, with an evidence class and source lines on every edge.

## Commands

```bash
npm test                      # node --test over test/**/*.test.js
npm run bench                 # scores bench/systems/conformance against ground truth
node bin/codemap.js scan bench/systems/conformance --no-open
node bin/codemap.js view bench/systems/conformance --port 7878
```

`npm test` includes the bench, the determinism check and the CLI/MCP round
trips, so it is the one command that proves the pipeline still works.

## Structure

* `src/extract/` — tree-sitter layer (`treesitter.js`, `ast.js`), one extractor
  pair per language (`js/`, `py/`), config-file readers, fact shapes.
* `src/extract/index.js` — file dispatch, `withMeta`, `composeMounts`,
  `EXTRACTOR_VERSION`. **Bump the version whenever extractor output changes**,
  or cached facts will be stale.
* `src/core/` — `walk` → `extract` → `link` → `findings` → serialize. `scan.js`
  is the orchestrator; `link.js` owns the evidence table; `evidence.js` holds
  the ranking helpers.
* `src/mcp/tools.js` — `handleTool(ctx, name, args)` is the single place tool
  answers are produced. The bench runner imports it, so keep it free of
  transport concerns (no stdio, no console output).
* `src/view/` — server plus a canvas app with its own force layout. The app is
  plain JS inlined into the page; no bundler.

## Conventions

* Extractors emit facts and never compare facts; the linker decides identity.
  Keep it that way or evidence classes stop meaning anything.
* An edge that cannot be classified by the table in `docs/format.md` is not
  written. Do not add an `unknown` class.
* Output must be deterministic: sort by id, and keep `generated_at` unchanged
  when nothing else changed (`persistMap`).
* `bench/ground-truth/*.json` is written by hand from the fixture sources. When
  the map and the truth disagree, check the truth first, but never edit it just
  to make a test pass.

## Publishing

The npm package is `@blue-max-xio/codemap` because the unscoped name `codemap`
belongs to an unrelated project that also installs a `codemap` binary. The binary
stays `codemap`. If you change the package name, update the MCP snippets printed
by `init` and `scan`, or every user will be told to run someone else's package.

## Real-code checks

`scripts/real-world.sh` scans a pinned checkout of immich (NestJS + FastAPI +
SvelteKit) and reproduces `docs/real-world.md`. It is the fastest way to see how
the extractors behave on code nobody tuned them for: the fixture passes, immich
shows the gaps. Update the numbers in that doc whenever an extractor changes.

`scripts/action/run.mjs` + `action.yml` are the PR-commenting action. Test it
without GitHub: run it in a scratch git repo with `INPUT_BASE_REF=HEAD
INPUT_COMMENT=false`.
