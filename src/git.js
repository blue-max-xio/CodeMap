import { execFileSync } from 'node:child_process';

function git(root, args) {
  return execFileSync('git', ['-C', root, ...args], {
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
}

// Commit counts per file. This is what separates "important" from "dangerous":
// a file that changes every week and everything depends on is where bugs live.
export function gitChurn(root, { since = '24 months ago', maxCommits = 4000 } = {}) {
  const empty = { available: false, byPath: new Map() };
  try {
    git(root, ['rev-parse', '--is-inside-work-tree']);
  } catch {
    return empty;
  }

  let prefix = '';
  try {
    prefix = git(root, ['rev-parse', '--show-prefix']).trim();
  } catch {
    prefix = '';
  }

  let output;
  try {
    output = git(root, [
      'log',
      `--since=${since}`,
      `-n${maxCommits}`,
      '--pretty=format:%H',
      '--name-only',
      '--no-renames',
    ]);
  } catch {
    return empty;
  }

  const byPath = new Map();
  let commits = 0;
  let current = null;
  for (const raw of output.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    if (/^[0-9a-f]{40}$/.test(line)) {
      current = commits++;
      continue;
    }
    if (current === null) continue;
    const rel = prefix && line.startsWith(prefix) ? line.slice(prefix.length) : line;
    if (!rel) continue;
    const entry = byPath.get(rel) || { commits: 0, newest: current };
    entry.commits++;
    entry.newest = Math.min(entry.newest, current);
    byPath.set(rel, entry);
  }

  const total = Math.max(1, commits);
  for (const entry of byPath.values()) entry.recency = 1 - entry.newest / total;
  return { available: commits > 0, commits, byPath };
}
