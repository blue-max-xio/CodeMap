#!/usr/bin/env node
import { main } from '../src/cli.js';

main(process.argv.slice(2)).catch((err) => {
  console.error(`codemap: ${err?.message || err}`);
  if (process.env.CODEMAP_DEBUG) console.error(err?.stack);
  process.exit(1);
});
