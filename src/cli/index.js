import path from 'node:path';
import { bold, dim, line } from '../util/log.js';
import { runInit } from './init.js';
import { runScanCommand } from './scan.js';
import { runUpdateCommand } from './update.js';
import { runViewCommand } from './view.js';
import { runFlagCommand } from './flag.js';
import { runDiffCommand } from './diff.js';
import { runMcpServer } from '../mcp/server.js';

const HELP = `
codemap — a cross-repo contract map for humans and agents

USAGE
  codemap <command> [dir] [options]

COMMANDS
  init                 write .codemap/config.yaml and print the MCP snippet
  scan                 extract, link, write .codemap/map.json + map.md
  update               incremental re-scan (cache-aware); --watch to follow edits
  view                 serve the map at http://127.0.0.1:7878 (--static to export)
  flag <edge-id> [dir] suppress an edge you know is wrong; --undo to restore
  diff <base> <head>   contract changes between two map.json files
  mcp                  run the MCP server on stdio

OPTIONS
  --port <n>           viewer port (default 7878)
  --host <addr>        viewer bind address (default 127.0.0.1; 0.0.0.0 for remote)
  --static             write a standalone HTML file instead of serving
  --out <file>         output path for --static
  --open               serve the map after scan (scan is one-shot by default)
  --no-open            accepted and does nothing; kept for existing scripts
  --root <path>        pin a single scan root when running init
  --yes                accept defaults (non-interactive init)
  --watch              keep updating on file changes
  --reason <text>      why an edge is being suppressed
  --json               machine-readable output (diff)
  --exit-code          exit 1 when a diff shows contract changes
  -h, --help           this message
  -v, --version        print the version
`;

function parseArgs(argv) {
  const options = { command: null, dir: null, flags: {} };
  const positional = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      options.flags.help = true;
      continue;
    }
    if (arg === '-v' || arg === '--version') {
      options.flags.version = true;
      continue;
    }
    if (arg.startsWith('--')) {
      const [rawKey, inline] = arg.slice(2).split('=');
      const key = rawKey;
      const takesValue = ['port', 'out', 'root', 'reason', 'host'].includes(key);
      if (takesValue) {
        options.flags[key] = inline !== undefined ? inline : argv[(i += 1)];
      } else {
        options.flags[key] = inline === undefined ? true : inline;
      }
      continue;
    }
    positional.push(arg);
  }
  options.command = positional[0] || null;
  if (['init', 'scan', 'update', 'view', 'mcp'].includes(options.command)) options.dir = positional[1] || null;
  if (options.command === 'diff') {
    options.base = positional[1] || null;
    options.head = positional[2] || null;
  }
  if (options.command === 'flag') {
    options.edgeId = positional[1] || null;
    options.dir = positional[2] || null;
  }
  return options;
}

export async function run(argv) {
  const options = parseArgs(argv);
  if (options.flags.version) {
    const pkg = await import('../../package.json', { with: { type: 'json' } });
    line(pkg.default.version);
    return 0;
  }
  if (!options.command || options.flags.help) {
    line(HELP);
    return 0;
  }

  const root = path.resolve(process.cwd(), options.dir || '.');
  const port = Number(options.flags.port || process.env.CODEMAP_PORT || 7878);

  try {
    switch (options.command) {
      case 'init': {
        runInit({ cwd: root, rootOverride: options.flags.root || null, assumeYes: Boolean(options.flags.yes) });
        return 0;
      }
      case 'scan': {
        await runScanCommand({ root, open: Boolean(options.flags.open), port, host: options.flags.host || '127.0.0.1' });
        return 0;
      }
      case 'update': {
        await runUpdateCommand({ root, watch: Boolean(options.flags.watch) });
        return 0;
      }
      case 'view': {
        runViewCommand({
          root,
          port,
          host: options.flags.host || '127.0.0.1',
          staticExport: Boolean(options.flags.static),
          out: options.flags.out ? path.resolve(root, options.flags.out) : null,
        });
        return 0;
      }
      case 'diff': {
        if (!options.base || !options.head) {
          line('usage: codemap diff <base.json> <head.json> [--json] [--exit-code]');
          return 1;
        }
        return runDiffCommand({
          base: path.resolve(process.cwd(), options.base),
          head: path.resolve(process.cwd(), options.head),
          baseLabel: options.base,
          headLabel: options.head,
          json: Boolean(options.flags.json),
          exitCode: Boolean(options.flags['exit-code']),
        });
      }
      case 'flag': {
        if (!options.edgeId) {
          line(`usage: codemap flag <edge-id> [--undo] [--reason "why"]`);
          return 1;
        }
        const result = await runFlagCommand({
          root,
          edgeId: options.edgeId,
          undo: Boolean(options.flags.undo),
          reason: options.flags.reason || null,
        });
        return result.ok ? 0 : 1;
      }
      case 'mcp': {
        await runMcpServer({ root });
        return 0;
      }
      default: {
        line(`unknown command ${bold(options.command)}\n${HELP}`);
        return 1;
      }
    }
  } catch (error) {
    line(`${bold('error')} ${error.message}`);
    if (process.env.CODEMAP_DEBUG) line(dim(error.stack));
    return 1;
  }
}
