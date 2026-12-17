import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { buildMap } from './graph.js';
import { renderHtml } from './render.js';
import { startMcpServer } from './mcp.js';

const C = {
  dim: (s) => `\x1b[2m${s}\x1b[0m`,
  bold: (s) => `\x1b[1m${s}\x1b[0m`,
  blue: (s) => `\x1b[38;5;75m${s}\x1b[0m`,
  cyan: (s) => `\x1b[38;5;80m${s}\x1b[0m`,
  amber: (s) => `\x1b[38;5;214m${s}\x1b[0m`,
  red: (s) => `\x1b[38;5;203m${s}\x1b[0m`,
  green: (s) => `\x1b[38;5;114m${s}\x1b[0m`,
};

const HELP = `
${C.bold('codemap')} — a living map of any codebase

${C.bold('USAGE')}
  codemap [command] [dir] [options]

${C.bold('COMMANDS')}
  build [dir]      Build the interactive map (default) → codemap.html
  stats [dir]      Print an architecture summary in the terminal
  mcp [dir]        Run an MCP server so AI agents can query the map
  init [dir]       Print setup snippets for Claude Code / Cursor / Codex
  help             Show this message

${C.bold('OPTIONS')}
  -o, --out <file>   Output path for build (default: ./codemap.html)
      --json         Also write the raw graph next to the HTML
      --open         Open the map in your browser when done
      --since <date> Git history window for churn (default: "24 months ago")
      --quiet        Only errors

${C.bold('EXAMPLES')}
  npx codemap .                  map the current repo
  npx codemap stats .            quick terminal overview
  npx codemap mcp .              serve the map to your AI agent
`;

function parseArgs(argv) {
  const args = { command: null, dir: '.', out: null, json: false, open: false, quiet: false, since: '24 months ago' };
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-o' || a === '--out') args.out = argv[++i];
    else if (a === '--json') args.json = true;
    else if (a === '--open') args.open = true;
    else if (a === '--quiet') args.quiet = true;
    else if (a === '--since') args.since = argv[++i];
    else if (a === '-h' || a === '--help') args.help = true;
    else if (a === '-v' || a === '--version') args.version = true;
    else if (a.startsWith('-')) throw new Error(`Unknown option: ${a}`);
    else rest.push(a);
  }
  const commands = new Set(['build', 'stats', 'mcp', 'init', 'help']);
  if (rest.length && commands.has(rest[0])) args.command = rest.shift();
  if (rest.length) args.dir = rest.shift();
  if (rest.length) throw new Error(`Unexpected argument: ${rest[0]}`);
  args.command = args.command || 'build';
  return args;
}

function bar(value, max, width = 22) {
  const filled = Math.max(1, Math.round((value / max) * width));
  return '█'.repeat(filled) + C.dim('░'.repeat(Math.max(0, width - filled)));
}

function fmt(n) {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

function printStats(map) {
  const s = map.stats;
  console.log();
  console.log(`  ${C.bold(path.basename(path.resolve(map.root)))}  ${C.dim(path.resolve(map.root))}`);
  console.log();
  console.log(
    `  ${C.blue('◆')} ${C.bold(fmt(s.files))} files   ` +
      `${C.blue('◆')} ${C.bold(fmt(s.loc))} lines   ` +
      `${C.blue('◆')} ${C.bold(fmt(s.symbols))} symbols   ` +
      `${C.blue('◆')} ${C.bold(fmt(s.edges))} import edges   ` +
      `${C.blue('◆')} ${C.bold(fmt(s.externalDeps))} external packages`,
  );
  console.log();

  const maxLoc = Math.max(...s.languages.map((l) => l.loc));
  console.log(`  ${C.dim('LANGUAGES')}`);
  for (const lang of s.languages.slice(0, 6)) {
    console.log(`   ${C.cyan(lang.label.padEnd(12))} ${bar(lang.loc, maxLoc)} ${C.dim(`${fmt(lang.loc)} lines · ${lang.files} files`)}`);
  }

  const hotspots = map.nodes.filter((n) => !n.isTest).sort((a, b) => b.risk - a.risk).slice(0, 7);
  if (hotspots.length) {
    console.log();
    console.log(`  ${C.dim(s.churnAvailable ? 'HOTSPOTS — depended on and constantly changing' : 'MOST DEPENDED ON')}`);
    for (const n of hotspots) {
      const churn = s.churnAvailable ? C.amber(`${String(n.churn).padStart(3)}×`) : '';
      console.log(`   ${churn} ${n.path} ${C.dim(`· ${n.inDegree} importers · ${fmt(n.loc)} lines`)}`);
    }
  }

  const entries = map.nodes.filter((n) => n.isEntry);
  if (entries.length) {
    console.log();
    console.log(`  ${C.dim('ENTRYPOINTS')}`);
    for (const n of entries.slice(0, 6)) console.log(`   ${C.green('→')} ${n.path}`);
  }

  if (map.cycles.length) {
    console.log();
    console.log(`  ${C.dim('IMPORT CYCLES')}`);
    for (const cycle of map.cycles.slice(0, 4)) {
      console.log(`   ${C.red('⟲')} ${cycle.slice(0, 6).join(' → ')}${cycle.length > 6 ? ` ${C.dim(`+${cycle.length - 6}`)}` : ''}`);
    }
  }

  const orphans = map.nodes.filter((n) => n.deadCandidate);
  if (orphans.length) {
    console.log();
    console.log(`  ${C.dim(`UNREFERENCED (${orphans.length}) — candidates for cleanup`)}`);
    for (const n of orphans.slice(0, 5)) console.log(`   ${C.dim('·')} ${n.path} ${C.dim(`${fmt(n.loc)} lines`)}`);
  }

  console.log();
  console.log(`  ${C.dim('Next:')} ${C.bold('npx codemap .')} ${C.dim('to see the interactive map')}`);
  console.log();
}

function openInBrowser(file) {
  const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'cmd' : 'xdg-open';
  const args = process.platform === 'win32' ? ['/c', 'start', '', file] : [file];
  execFile(cmd, args, () => {});
}

function printInit(root) {
  const abs = path.resolve(root);
  console.log(`
${C.bold('Wire codemap into your AI agent')}

${C.dim('Claude Code')}
  claude mcp add codemap -- npx -y codemap mcp ${abs}

${C.dim('Cursor / Windsurf / any MCP client')}  ${C.dim('(~/.cursor/mcp.json or equivalent)')}
  {
    "mcpServers": {
      "codemap": {
        "command": "npx",
        "args": ["-y", "codemap", "mcp", "${abs}"]
      }
    }
  }

${C.dim('Codex / OpenAI-compatible agents')}
  Add the same command as a stdio MCP server: ${C.bold(`npx -y codemap mcp ${abs}`)}

${C.dim('Tools exposed:')} map_overview, search_symbols, file_info, dependents,
dependencies, hotspots, unreferenced_files, module_map
`);
}

export async function main(argv) {
  const args = parseArgs(argv);
  if (args.help || args.command === 'help') {
    console.log(HELP);
    return;
  }
  if (args.version) {
    const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    console.log(pkg.version);
    return;
  }

  const root = path.resolve(args.dir);
  if (!fs.existsSync(root)) throw new Error(`Directory not found: ${args.dir}`);
  if (!fs.statSync(root).isDirectory()) throw new Error(`Not a directory: ${args.dir}`);

  if (args.command === 'init') {
    printInit(root);
    return;
  }

  if (args.command === 'mcp') {
    startMcpServer(root, { since: args.since });
    return;
  }

  const started = Date.now();
  const map = buildMap(root, { since: args.since });

  if (!map.nodes.length) {
    throw new Error('No supported source files found. Supported: JS/TS, Python, Go, Rust, Java, Kotlin, C#, Ruby, PHP, C/C++, Swift, Scala.');
  }

  if (args.command === 'stats') {
    printStats(map);
    return;
  }

  const outPath = path.resolve(args.out || 'codemap.html');
  const html = renderHtml(map);
  fs.writeFileSync(outPath, html);

  if (args.json) {
    const jsonPath = outPath.replace(/\.html?$/, '') + '.json';
    fs.writeFileSync(
      jsonPath,
      JSON.stringify({ ...map, nodeIndex: undefined }, (key, value) => (key === 'nodeIndex' ? undefined : value), 2),
    );
    if (!args.quiet) console.log(`  ${C.dim('graph')}   ${jsonPath}`);
  }

  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  if (!args.quiet) {
    const s = map.stats;
    console.log();
    console.log(`  ${C.cyan('◈')} ${C.bold('codemap')} ${C.dim('·')} ${fmt(s.files)} files ${C.dim('·')} ${fmt(s.loc)} lines ${C.dim('·')} ${fmt(s.edges)} import edges ${C.dim(`· ${seconds}s`)}`);
    console.log(`  ${C.dim('map')}      ${outPath}`);
    console.log(`  ${C.dim('open')}     ${C.bold(`open ${outPath}`)}`);
    console.log(`  ${C.dim('agents')}   ${C.bold('npx codemap mcp .')} ${C.dim('→ expose the map over MCP')}`);
    console.log();
  }

  if (args.open) openInBrowser(outPath);
}
