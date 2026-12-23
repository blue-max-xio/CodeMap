import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { codemapPaths } from '../core/config.js';
import { renderHtml } from './render.js';
import { addCorrection } from '../core/corrections.js';
import { runScan } from '../core/scan.js';
import { readMap } from '../core/format.js';
import { dim, green, line, red } from '../util/log.js';

export function renderStatic(root, { out = null } = {}) {
  const paths = codemapPaths(root);
  const map = readMap(paths.map);
  if (!map) throw new Error(`no map at ${paths.map}. Run \`codemap scan\` first.`);
  const target = out || paths.viewer;
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, renderHtml(map, { interactive: false, footer: 'made with <a href="https://github.com/blue-max-xio/CodeMap" style="color:inherit">codemap</a>' }));
  return target;
}

export function startServer(root, { port = 7878, host = '127.0.0.1' } = {}) {
  const paths = codemapPaths(root);

  const server = http.createServer(async (request, response) => {
    if (request.method === 'GET' && (request.url === '/' || request.url.startsWith('/?'))) {
      const map = readMap(paths.map);
      if (!map) {
        response.writeHead(500, { 'content-type': 'text/plain' });
        response.end('no map yet: run codemap scan');
        return;
      }
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(renderHtml(map, { interactive: true }));
      return;
    }

    if (request.method === 'POST' && request.url === '/api/flag') {
      let body = '';
      request.on('data', (chunk) => {
        body += chunk;
      });
      request.on('end', async () => {
        try {
          const { edge_id: edgeId, reason } = JSON.parse(body || '{}');
          const map = readMap(paths.map);
          if (!map?.edges.some((edge) => edge.id === edgeId)) {
            response.writeHead(404, { 'content-type': 'application/json' });
            response.end(JSON.stringify({ ok: false, error: 'edge not in current map' }));
            return;
          }
          addCorrection(root, { edgeId, action: 'suppress', reason });
          const result = await runScan({ root });
          response.writeHead(200, { 'content-type': 'application/json' });
          response.end(JSON.stringify({ ok: true, remaining: result.map.stats.edges, suppressed: result.map.stats.suppressed }));
        } catch (error) {
          response.writeHead(400, { 'content-type': 'application/json' });
          response.end(JSON.stringify({ ok: false, error: error.message }));
        }
      });
      return;
    }

    response.writeHead(404, { 'content-type': 'text/plain' });
    response.end('not found');
  });

  server.listen(port, host, () => {
    line(`${green('viewer')} http://${host}:${port}  ${dim('(ctrl-c to stop)')}`);
  });
  server.on('error', (error) => {
    const message = error.code === 'EADDRINUSE'
      ? `port ${port} is already in use on ${host}; pass --port <n> for another`
      : `viewer failed to start: ${error.message}`;
    line(red(message));
    process.exitCode = 1;
  });
  return server;
}

export function openViewer({ root, port, host = '127.0.0.1' }) {
  try {
    startServer(root, { port, host });
  } catch (error) {
    line(dim(`viewer not started: ${error.message}`));
  }
}
