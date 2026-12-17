import fs from 'node:fs';
import { dim, line } from '../util/log.js';
import { codemapPaths } from '../core/config.js';
import { renderStatic, startServer } from '../view/server.js';

export function runViewCommand({ root, port = 7878, host = '127.0.0.1', staticExport = false, out = null }) {
  const { map } = codemapPaths(root);
  if (!fs.existsSync(map)) throw new Error(`no map at ${map}. Run \`codemap scan\` first.`);
  if (staticExport) {
    const target = renderStatic(root, { out });
    line(`wrote ${target}`);
    line(dim('static exports cannot flag edges; run codemap view for that'));
    return { static: target };
  }
  startServer(root, { port, host });
  return { server: true };
}

export { openViewer } from '../view/server.js';
