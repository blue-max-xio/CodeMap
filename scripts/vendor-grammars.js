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

const LICENSES = [
  {
    title: 'tree-sitter-typescript',
    files: ['tree-sitter-typescript.wasm', 'tree-sitter-tsx.wasm'],
    upstream: 'https://github.com/tree-sitter/tree-sitter-typescript',
    copyright: 'Copyright (c) 2017 Max Brunsfeld',
  },
  {
    title: 'tree-sitter-python',
    files: ['tree-sitter-python.wasm'],
    upstream: 'https://github.com/tree-sitter/tree-sitter-python',
    copyright: 'Copyright (c) 2016 Max Brunsfeld',
  },
];

const MIT_TEMPLATE = `The MIT License (MIT)

{copyright}

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.`;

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

const sections = LICENSES.map(({ title, files, upstream, copyright }) => {
  const list = files.map((file) => `\`${file}\``).join(', ');
  return `## ${title} — ${list}\n\nUpstream: <${upstream}>\n\n\`\`\`\n${MIT_TEMPLATE.replace('{copyright}', copyright)}\n\`\`\`\n`;
}).join('\n');

fs.writeFileSync(
  path.join(target, 'LICENSE.md'),
  `# Vendored grammars

The three \`.wasm\` files in this directory are compiled grammars, committed so
that codemap works offline and without a native build toolchain. They were copied
unmodified from the \`tree-sitter-wasms\` npm package, version ${pkg.version}
(<https://github.com/Gregoor/tree-sitter-wasms>).

codemap's own code is MIT, under the LICENSE file at the top of this repository.
Each grammar below keeps its own upstream license and copyright, copied here
verbatim; \`tree-sitter-wasms\` is only the packaging around them and is released
under the Unlicense, so no code from it is vendored.

${sections}`,
);

console.log(`vendored ${Object.keys(GRAMMARS).length} grammars into grammars/`);
