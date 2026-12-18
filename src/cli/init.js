import fs from 'node:fs';
import path from 'node:path';
import { bold, dim, green, heading, line, table, yellow } from '../util/log.js';
import { codemapPaths, writeConfig } from '../core/config.js';

const MANIFESTS = ['package.json', 'pyproject.toml', 'requirements.txt', 'setup.py'];

function hasManifest(dir) {
  return MANIFESTS.some((name) => fs.existsSync(path.join(dir, name)));
}

export function detectRoots(cwd) {
  const roots = [];
  if (hasManifest(cwd)) roots.push({ path: '.', name: path.basename(cwd) });
  for (const entry of fs.readdirSync(cwd, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
    const dir = path.join(cwd, entry.name);
    if (hasManifest(dir)) roots.push({ path: entry.name, name: entry.name });
  }
  return roots;
}

export function runInit({ cwd, rootOverride = null, assumeYes = false }) {
  const paths = codemapPaths(cwd);
  if (fs.existsSync(paths.config) && !assumeYes) {
    line(`${yellow('already initialised')} ${path.relative(cwd, paths.config)} exists; leaving it untouched.`);
    printMcp(cwd);
    return { created: false };
  }

  let roots;
  if (rootOverride) {
    roots = [{ path: rootOverride, name: path.basename(path.resolve(cwd, rootOverride)) }];
  } else {
    roots = detectRoots(cwd);
  }
  if (roots.length === 0) {
    roots = [{ path: '.', name: path.basename(cwd) }];
    line(dim('no manifest found here; scanning the whole directory'));
  }
  if (roots.length > 1) {
    line(`found ${roots.length} roots: ${roots.map((entry) => entry.name).join(', ')}`);
    if (!assumeYes && process.stdin.isTTY) {
      line(dim('scanning all of them; pass --root <path> to pin one'));
    }
  }

  writeConfig(cwd, { version: 1, name: path.basename(cwd), roots });
  line(`${green('created')} ${path.relative(cwd, paths.config)}`);
  for (const entry of roots) line(`  ${dim('root')} ${entry.name}  ${dim(entry.path)}`);
  printMcp(cwd);
  line(`\nnext: ${bold('codemap scan')}`);
  return { created: true, roots };
}

function printMcp(cwd) {
  heading('Wire this map into your agent');
  line(`  claude mcp add codemap -- npx -y @antony-bluedev/codemap mcp ${cwd}`);
  line(dim('  any MCP client:'));
  line(
    dim(
      `  {"mcpServers":{"codemap":{"command":"npx","args":["-y","@antony-bluedev/codemap","mcp","${cwd}"]}}}`,
    ),
  );
}

export { printMcp };
