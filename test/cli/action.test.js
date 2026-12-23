import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { conformance, projectRoot } from '../helpers.js';

const script = path.join(projectRoot, 'scripts/action/run.mjs');

function runAction(target, extraArgs = [], env = {}) {
  return spawnSync(process.execPath, [script, ...extraArgs], {
    encoding: 'utf8',
    env: { ...process.env, INPUT_PATH: target, INPUT_COMMENT: 'false', INPUT_DEBUG: '', GITHUB_STEP_SUMMARY: '', ...env },
  });
}

test('the action fails with one line, and prints the stack only for --debug', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codemap-action-'));
  try {
    const plain = runAction(dir);
    assert.equal(plain.status, 1);
    assert.match(plain.stderr, /no \.codemap\/config\.yaml/);
    assert.doesNotMatch(plain.stderr, /^\s+at /m);

    const debug = runAction(dir, ['--debug']);
    assert.equal(debug.status, 1);
    assert.match(debug.stderr, /^\s+at /m);

    const viaInput = runAction(dir, [], { INPUT_DEBUG: 'true' });
    assert.match(viaInput.stderr, /^\s+at /m);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the action maps a fixture even when git has no base map', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codemap-action-'));
  try {
    fs.cpSync(conformance, dir, { recursive: true });
    const result = runAction(dir, [], { INPUT_BASE_REF: 'nope' });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /No `map\.json` on the base branch/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
