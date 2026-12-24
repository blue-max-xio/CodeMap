#!/usr/bin/env node
// Assembles the portable payload the release archives ship: the files
// `npm pack` publishes, the production dependencies, and a launcher.
import { execFileSync, execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PLATFORMS = ['linux', 'darwin', 'windows'];
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const { version } = manifest;
const platform = process.argv[2];

function fail(message) {
  console.error(`stage: ${message}`);
  process.exit(1);
}

if (!PLATFORMS.includes(platform)) fail(`usage: node scripts/release/stage.js <${PLATFORMS.join('|')}>`);

const modules = path.join(root, 'node_modules');
if (!fs.existsSync(modules)) fail('run npm ci first');

const leftovers = Object.keys(manifest.devDependencies || {}).filter((name) => fs.existsSync(path.join(modules, name)));
if (leftovers.length) fail(`node_modules still holds dev dependencies (${leftovers.join(', ')}); run: npm prune --omit=dev`);

// npm is npm.cmd on Windows and a .cmd cannot be spawned without a shell, so
// the command goes through one; both paths are the repo root and a mkdtemp.
function packInto(work) {
  const quote = (value) => (/[\s"]/.test(value) ? `"${value.replace(/"/g, '\\"')}"` : value);
  const command = ['npm', 'pack', '--pack-destination', work].map(quote).join(' ');
  return execSync(command, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
}

const payload = path.join(root, 'dist', `codemap-${version}`);
fs.rmSync(payload, { recursive: true, force: true });
fs.mkdirSync(payload, { recursive: true });

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'codemap-pack-'));
try {
  const packed = packInto(work);
  const tarball = path.join(work, packed.trim().split('\n').pop());
  execFileSync('tar', ['-xzf', tarball, '-C', payload, '--strip-components', '1']);
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}

fs.cpSync(modules, path.join(payload, 'node_modules'), {
  recursive: true,
  filter: (from) => path.basename(from) !== '.bin',
});

const SH_LAUNCHER = `#!/bin/sh
# Runs the codemap that sits next to this script, following symlinks so it can
# be linked onto the PATH.
set -eu
target=$0
while [ -L "$target" ]; do
  link=$(readlink -- "$target")
  case $link in
    /*) target=$link ;;
    *) target=$(dirname -- "$target")/$link ;;
  esac
done
dir=$(CDPATH= cd -- "$(dirname -- "$target")" && pwd -P)
if ! command -v node >/dev/null 2>&1; then
  echo "codemap needs Node.js 20 or newer on your PATH: https://nodejs.org" >&2
  exit 1
fi
exec node "$dir/bin/codemap.js" "$@"
`;

const CMD_LAUNCHER = `@echo off
setlocal
where node >nul 2>nul
if errorlevel 1 (
  echo codemap needs Node.js 20 or newer on your PATH: https://nodejs.org 1>&2
  exit /b 1
)
node "%~dp0bin\\codemap.js" %*
`;

if (platform === 'windows') {
  // cmd.exe reads batch files line by line and wants CRLF.
  fs.writeFileSync(path.join(payload, 'codemap.cmd'), CMD_LAUNCHER.replace(/\n/g, '\r\n'));
} else {
  fs.writeFileSync(path.join(payload, 'codemap'), SH_LAUNCHER, { mode: 0o755 });
}
fs.chmodSync(path.join(payload, 'bin/codemap.js'), 0o755);

const required = [
  'LICENSE',
  'README.md',
  'bin/codemap.js',
  'grammars/LICENSE.md',
  'grammars/versions.json',
  'grammars/tree-sitter-typescript.wasm',
  'grammars/tree-sitter-tsx.wasm',
  'grammars/tree-sitter-python.wasm',
  'package.json',
];
const missing = required.filter((rel) => !fs.existsSync(path.join(payload, rel)));
if (missing.length) fail(`payload is missing ${missing.join(', ')}`);

const forbidden = ['bench', 'test', '.git', '.env', '.codemap', 'dist'];
const present = forbidden.filter((rel) => fs.existsSync(path.join(payload, rel)));
if (present.length) fail(`payload must not contain ${present.join(', ')}`);

function measure(dir) {
  let files = 0;
  let bytes = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const inner = measure(full);
      files += inner.files;
      bytes += inner.bytes;
    } else {
      files += 1;
      bytes += fs.statSync(full).size;
    }
  }
  return { files, bytes };
}

const { files, bytes } = measure(payload);
console.log(`staged codemap-${version} for ${platform}: ${files} files, ${(bytes / 1024 / 1024).toFixed(1)} MB`);
console.log(path.relative(root, payload));
