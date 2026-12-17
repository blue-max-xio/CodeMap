import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Parser from 'web-tree-sitter';

const grammarDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../grammars');

const GRAMMAR_FILES = {
  typescript: 'tree-sitter-typescript.wasm',
  tsx: 'tree-sitter-tsx.wasm',
  python: 'tree-sitter-python.wasm',
};

export const EXTENSIONS = {
  '.ts': 'typescript',
  '.mts': 'typescript',
  '.cts': 'typescript',
  '.js': 'typescript',
  '.mjs': 'typescript',
  '.cjs': 'typescript',
  '.jsx': 'tsx',
  '.tsx': 'tsx',
  '.py': 'python',
};

export function languageForFile(file) {
  return EXTENSIONS[path.extname(file).toLowerCase()] || null;
}

export function isSupportedFile(file) {
  return languageForFile(file) !== null;
}

let initialised = null;
const languages = new Map();
const parsers = new Map();

async function init() {
  if (!initialised) initialised = Parser.init();
  await initialised;
}

async function loadLanguage(name) {
  await init();
  if (languages.has(name)) return languages.get(name);
  const file = path.join(grammarDir, GRAMMAR_FILES[name]);
  if (!fs.existsSync(file)) {
    throw new Error(
      `grammar missing: ${file}\nRun \`node scripts/vendor-grammars.js\` in the codemap checkout. ` +
        'codemap refuses to fall back to regex parsing because that silently changes what the map claims.',
    );
  }
  const language = await Parser.Language.load(file);
  languages.set(name, language);
  return language;
}

export async function getParser(language) {
  if (parsers.has(language)) return parsers.get(language);
  const lang = await loadLanguage(language);
  const parser = new Parser();
  parser.setLanguage(lang);
  parsers.set(language, parser);
  return parser;
}

export async function parseSource(language, source) {
  const parser = await getParser(language);
  return parser.parse(source);
}

export function resetParsers() {
  for (const parser of parsers.values()) parser.delete();
  parsers.clear();
}
