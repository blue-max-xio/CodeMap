import fs from 'node:fs';
import path from 'node:path';
import { MAX_FILE_BYTES, SKIP_DIRS, langForPath } from './langs.js';

// Minimal gitignore matcher: handles the patterns that show up in practice
// (literal paths, globs, dir-only patterns, negation) without a dependency.
function globToRegExp(pattern) {
  let out = '';
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    if (ch === '*') {
      if (pattern[i + 1] === '*') {
        out += '.*';
        i++;
        if (pattern[i + 1] === '/') i++;
      } else {
        out += '[^/]*';
      }
    } else if (ch === '?') {
      out += '[^/]';
    } else if ('\\^$.|+()[]{}'.includes(ch)) {
      out += `\\${ch}`;
    } else {
      out += ch;
    }
  }
  return new RegExp(`^${out}$`);
}

function parseIgnoreFile(root, name) {
  const file = path.join(root, name);
  if (!fs.existsSync(file)) return [];
  return fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .map((line) => {
      const negated = line.startsWith('!');
      if (negated) line = line.slice(1);
      const dirOnly = line.endsWith('/');
      if (dirOnly) line = line.slice(0, -1);
      const anchored = line.startsWith('/');
      if (anchored) line = line.slice(1);
      const hasSlash = line.includes('/');
      const body = globToRegExp(line);
      const source = hasSlash || anchored ? body.source : `(?:.*/)?${body.source}`;
      return { negated, dirOnly, re: new RegExp(source) };
    });
}

export function walk(root, { extraIgnore = [] } = {}) {
  const rules = [
    ...parseIgnoreFile(root, '.gitignore'),
    ...parseIgnoreFile(root, '.codemapignore'),
    ...extraIgnore.map((p) => ({ negated: false, dirOnly: false, re: globToRegExp(p) })),
  ];

  const isIgnored = (relPath, isDir) => {
    let ignored = false;
    for (const rule of rules) {
      if (rule.dirOnly && !isDir) continue;
      if (rule.re.test(relPath)) ignored = !rule.negated;
    }
    return ignored;
  };

  const files = [];
  const stack = [''];
  while (stack.length) {
    const relDir = stack.pop();
    const absDir = path.join(root, relDir);
    let entries;
    try {
      entries = fs.readdirSync(absDir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const rel = relDir ? `${relDir}/${entry.name}` : entry.name;
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name) || entry.name.startsWith('.git')) continue;
        if (isIgnored(rel, true)) continue;
        stack.push(rel);
        continue;
      }
      if (!entry.isFile()) continue;
      const lang = langForPath(rel);
      if (!lang) continue;
      if (isIgnored(rel, false)) continue;
      let stat;
      try {
        stat = fs.statSync(path.join(root, rel));
      } catch {
        continue;
      }
      if (stat.size > MAX_FILE_BYTES) continue;
      files.push({ path: rel, lang, size: stat.size, mtime: stat.mtimeMs });
    }
  }
  files.sort((a, b) => a.path.localeCompare(b.path));
  return files;
}
