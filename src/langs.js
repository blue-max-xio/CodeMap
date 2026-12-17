export const LANGS = {
  typescript: { label: 'TypeScript', exts: ['.ts', '.tsx', '.mts', '.cts'], color: '#4f9cf9' },
  javascript: { label: 'JavaScript', exts: ['.js', '.jsx', '.mjs', '.cjs'], color: '#f1e05a' },
  python: { label: 'Python', exts: ['.py', '.pyi'], color: '#5b9bd5' },
  go: { label: 'Go', exts: ['.go'], color: '#22d3ee' },
  rust: { label: 'Rust', exts: ['.rs'], color: '#f97362' },
  java: { label: 'Java', exts: ['.java'], color: '#d98a4b' },
  kotlin: { label: 'Kotlin', exts: ['.kt', '.kts'], color: '#a97bff' },
  csharp: { label: 'C#', exts: ['.cs'], color: '#68d391' },
  ruby: { label: 'Ruby', exts: ['.rb'], color: '#e05252' },
  php: { label: 'PHP', exts: ['.php'], color: '#8b7fd4' },
  cpp: { label: 'C++', exts: ['.cpp', '.cc', '.cxx', '.hpp', '.hh', '.hxx'], color: '#f06292' },
  c: { label: 'C', exts: ['.c', '.h'], color: '#94a3b8' },
  swift: { label: 'Swift', exts: ['.swift'], color: '#fb923c' },
  scala: { label: 'Scala', exts: ['.scala', '.sc'], color: '#ef4444' },
};

export const EXT_TO_LANG = new Map();
for (const [lang, def] of Object.entries(LANGS)) {
  for (const ext of def.exts) EXT_TO_LANG.set(ext, lang);
}

export function langForPath(path) {
  const dot = path.lastIndexOf('.');
  if (dot === -1) return null;
  return EXT_TO_LANG.get(path.slice(dot).toLowerCase()) || null;
}

export function colorForLang(lang) {
  return LANGS[lang]?.color || '#7c8b9d';
}

export const SKIP_DIRS = new Set([
  'node_modules', '.git', '.hg', '.svn', 'dist', 'build', 'out', 'target',
  'vendor', 'venv', '.venv', 'env', '__pycache__', '.mypy_cache', '.pytest_cache',
  '.ruff_cache', '.next', '.nuxt', '.svelte-kit', '.turbo', '.cache', 'coverage',
  '.idea', '.vscode', 'Pods', '.gradle', '.terraform', 'bower_components',
  '.tox', 'site-packages', '.angular', '.parcel-cache', 'tmp', '.codemap',
]);

export const MAX_FILE_BYTES = 2_000_000;
