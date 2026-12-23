# Changelog

## 0.2.0 — unreleased

First public release.

### Breaking changes

- `codemap scan` is now one-shot. It scans, writes `.codemap/map.json` and
  `.codemap/map.md`, prints the summary, and exits. It used to start the viewer
  and never return, so `codemap scan && next-step` hung forever and the command
  could not be used in a script. To serve the map, run `codemap view`, or pass
  the new `codemap scan --open`. `--no-open` is still accepted and does nothing,
  so scripts that pass it keep working.

### Format

- `last_verified` on an edge means the last date that edge's content was
  confirmed, not the date of the last scan. An edge that comes out identical to
  the one on disk keeps its date, so an idle rescan writes nothing on any later
  day, not just the same one. This is what the README and `docs/format.md`
  already promised.

### Bug fixes

- `scan` with a root that no longer exists named no roots; the error now lists
  each missing path.
- `flag --undo` with an unknown id reported a restore and exited 0. It now fails
  with `no correction for <id>`. Undo also stopped writing an empty
  `corrections.json` when nothing was removed.
- Re-flagging an already suppressed edge said `no edge … in the current map`,
  which reads like the edge was never mapped. It now says it is already
  suppressed.
- An MCP tool called without its required argument answered as if the query had
  succeeded (`who_publishes {}` returned "no publisher found"). Required
  arguments are now validated from the tool schema and reported with `isError`.
- `view` on a port already in use crashed with an unhandled `EADDRINUSE` stack
  trace; it now names the port and suggests `--port`.
- Piping the CLI into `head` killed the process with an unhandled `EPIPE` stack
  trace; a closed stdout now ends the process quietly.
- `init` and `scan` printed MCP wiring that ran `npx -y @antony-bluedev/codemap`,
  which 404s until the package is published. They now print the path to the
  binary that is actually running.
- `codemap diff` on a malformed map reported the parser message without the
  file name; it now names the file.
- The pull-request action printed a Node stack trace when the scan step failed.
  It now prints the error line, and keeps the trace behind `--debug`.
