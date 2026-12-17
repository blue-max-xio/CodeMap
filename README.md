# codemap

**A living map of any codebase — browsable for humans, queryable by AI agents.**

Point it at a repo, get an interactive architecture map in one second. Then hand the same map to your AI coding agent over MCP so it stops re-reading 40,000 files to answer "how does auth work here".

```bash
npx codemap .
```

Zero dependencies. No build step. No config. No accounts. Works offline.

![codemap map view](docs/map.png)

## Why

Two things happen in every codebase, constantly:

1. **Humans** join, forget, and re-discover the same architecture. Docs rot within weeks. `git blame` tells you *who*, never *why*.
2. **Agents** burn tokens re-reading the same files every session, then guess at structure anyway.

Both problems are the same problem: nobody has a current, machine-readable model of how the code hangs together. codemap builds one, in one pass, from the source you already have.

## What you get

- **An interactive map** — files as nodes, imports as edges, sized by real import centrality (PageRank), clustered by module. Search, pan, zoom, click any file for its symbols, importers and dependencies.
- **Hotspots** — files that are *both* heavily depended on *and* frequently changed. That intersection is where bugs live, and it's invisible to `git log` or a dependency graph alone.
- **Import cycles** — strongly connected components in your import graph, not just direct two-file loops.
- **Unreferenced files** — nothing imports them. Cleanup candidates, or missing wiring.
- **Module overview** — directory-level architecture: what exists, how big it is, what imports what.
- **An MCP server** — the same model, exposed as tools your agent can call.

![file detail](docs/detail.png)

## Install

```bash
npx codemap .              # build ./codemap.html and open it
npx codemap stats .        # terminal summary, no browser
npx codemap mcp .          # run the MCP server on stdio
```

Or install it:

```bash
npm i -g codemap
```

## Give your agent the map

This is the part that pays for itself. codemap exposes the map over the Model Context Protocol, so any MCP-capable agent (Claude Code, Cursor, Windsurf, Codex, your own SDK agent) can ask structural questions instead of grepping.

```bash
codemap init .
```

```
Claude Code
  claude mcp add codemap -- npx -y codemap mcp /path/to/repo
```

```json
{
  "mcpServers": {
    "codemap": {
      "command": "npx",
      "args": ["-y", "codemap", "mcp", "/path/to/repo"]
    }
  }
}
```

Tools exposed:

| Tool | What it answers |
| --- | --- |
| `map_overview` | Size, languages, most important files, cycles, top external deps, modules |
| `search_symbols` | Where is `parseToken` defined? File + line, no grep |
| `file_info` | Symbols, imports, importers, churn, importance for one file |
| `dependents` | What breaks if I change this file (transitive) |
| `dependencies` | What this file pulls in (transitive) |
| `hotspots` | Where to spend review attention |
| `unreferenced_files` | Dead code candidates |
| `module_map` | Directory-level architecture |

An agent that calls `file_info` once learns what a file exports, what imports it, and how volatile it is — for a few hundred tokens instead of a full-file read.

## Languages

TypeScript · JavaScript · Python · Go · Rust · Java · Kotlin · C# · Ruby · PHP · C · C++ · Swift · Scala

Parsing is heuristic and dependency-free (regex + brace/indent tracking), which is why it starts instantly and installs nothing. It is not a compiler: it will occasionally miss a dynamically constructed import or a macro-generated symbol. Resolution *is* module-aware where it matters — `tsconfig` path aliases, `go.mod` modules, relative Python packages, Rust `crate::`/`super::`, JVM package paths.

## Options

```
codemap [command] [dir]

  build [dir]      Build the interactive map (default) → codemap.html
  stats [dir]      Print an architecture summary in the terminal
  mcp [dir]        Run an MCP server so AI agents can query the map
  init [dir]       Print setup snippets for your agent

  -o, --out <file>   Output path (default: ./codemap.html)
      --json         Also write the raw graph next to the HTML
      --open         Open the map when done
      --since <date> Git history window for churn (default: "24 months ago")
```

## How it works

1. **Walk** the repo, honouring `.gitignore` and `.codemapignore`.
2. **Parse** each file for top-level symbols and import specifiers.
3. **Resolve** every import to a file in the repo (or classify it as external).
4. **Score** the graph: PageRank over import edges, in/out degree, Tarjan SCCs for cycles, `git log` churn per file.
5. **Render** one self-contained HTML file with the graph embedded, or serve the model over MCP.

Nothing leaves your machine. No network calls. No telemetry.

## Development

```bash
npm test        # node's built-in test runner, no dependencies
```

```
bin/codemap.js      CLI entry
src/cli.js          command dispatch + terminal output
src/walk.js         file discovery, ignore rules
src/parser.js       per-language symbol/import extraction
src/resolve.js      import specifier → repo file
src/graph.js        graph build, PageRank, cycles, hotspots
src/git.js          commit churn per file
src/render.js       self-contained HTML output
src/assets/         the map UI (vanilla canvas, no framework)
src/mcp.js          MCP stdio server
```

## License

MIT
