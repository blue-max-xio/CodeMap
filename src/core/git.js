import { execFileSync } from 'node:child_process';

function git(root, args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
}

export function isGitRepo(root) {
  try {
    git(root, ['rev-parse', '--is-inside-work-tree']);
    return true;
  } catch {
    return false;
  }
}

// The previous committed map is the diff baseline. Using HEAD means "changed
// since the last commit", which is what a reviewer means by changed.
export function readHeadMap(root, relativePath = '.codemap/map.json') {
  try {
    return git(root, ['show', `HEAD:${relativePath}`]);
  } catch {
    return null;
  }
}

export function changedFiles(root) {
  try {
    const output = git(root, ['status', '--porcelain', '--untracked-files=all']);
    return output
      .split('\n')
      .filter(Boolean)
      .map((line) => line.slice(3).trim())
      .filter(Boolean);
  } catch {
    return [];
  }
}

export function trackedFiles(root) {
  try {
    return git(root, ['ls-files']).split('\n').filter(Boolean);
  } catch {
    return [];
  }
}

export function headSha(root) {
  try {
    return git(root, ['rev-parse', '--short', 'HEAD']).trim();
  } catch {
    return null;
  }
}
