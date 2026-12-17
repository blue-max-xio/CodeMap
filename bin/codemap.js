#!/usr/bin/env node
import { run } from '../src/cli/index.js';

run(process.argv.slice(2)).then((code) => {
  if (code !== 0) process.exitCode = code;
});
