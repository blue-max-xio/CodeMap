#!/usr/bin/env node
// Copies the pinned tree-sitter WASM grammars into grammars/ so the published
// package never downloads or compiles anything at install time.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = path.join(root, 'node_modules', 'tree-sitter-wasms', 'out');
const target = path.join(root, 'grammars');

const GRAMMARS = {
  'tree-sitter-typescript.wasm': 'typescript',
  'tree-sitter-tsx.wasm': 'tsx',
  'tree-sitter-python.wasm': 'python',
};

const pkg = JSON.parse(fs.readFileSync(path.join(root, 'node_modules', 'tree-sitter-wasms', 'package.json'), 'utf8'));
fs.mkdirSync(target, { recursive: true });

const versions = { source: `tree-sitter-wasms@${pkg.version}`, grammars: {} };
for (const [file, language] of Object.entries(GRAMMARS)) {
  const from = path.join(source, file);
  if (!fs.existsSync(from)) {
    console.error(`missing grammar: ${file} (run npm install first)`);
    process.exit(1);
  }
  fs.copyFileSync(from, path.join(target, file));
  versions.grammars[language] = { file, bytes: fs.statSync(from).size };
}

fs.writeFileSync(path.join(target, 'versions.json'), `${JSON.stringify(versions, null, 2)}\n`);
fs.writeFileSync(
  path.join(target, 'LICENSE.md'),
  `# Vendored grammars\n\nThese WebAssembly grammars are unmodified copies from ${versions.source}\n(MIT). They are committed so that \`npx codemap\` works offline and without a\nnative toolchain. Upstream projects: tree-sitter-typescript, tree-sitter-python.\n`,
);

console.log(`vendored ${Object.keys(GRAMMARS).length} grammars into grammars/`);
