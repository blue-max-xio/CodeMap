#!/usr/bin/env node
import { run } from '../src/cli/index.js';

// Piping into head/jq closes stdout early; that is not an error for us.
process.stdout.on('error', (error) => {
  if (error.code === 'EPIPE') process.exit(0);
  throw error;
});

run(process.argv.slice(2)).then((code) => {
  if (code !== 0) process.exitCode = code;
});
