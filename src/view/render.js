import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const asset = (name) => fs.readFileSync(path.join(here, 'assets', name), 'utf8');

function escapeForScript(json) {
  return json.replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

export function renderHtml(map, { interactive = true, footer = null } = {}) {
  const payload = escapeForScript(
    JSON.stringify({
      generated_at: map.generated_at,
      schema: map.schema,
      stats: map.stats,
      repos: map.repos,
      nodes: map.nodes,
      edges: map.edges,
      findings: map.findings,
      interactive,
    }),
  );
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>codemap · ${map.repos.join(' + ')}</title>
<style>${asset('style.css')}</style>
</head>
<body>
<header id="bar">
  <div class="brand"><span class="glyph">◈</span> codemap</div>
  <div class="chips" id="summary"></div>
  <div class="search"><input id="q" type="search" placeholder="find a contract…  ( / )" autocomplete="off" /></div>
  <div class="filters" id="filters"></div>
</header>
<main>
  <aside id="side">
    <div class="tabs" id="tabs"></div>
    <div class="list" id="list"></div>
  </aside>
  <section id="stage">
    <canvas id="map"></canvas>
    <div id="legend"></div>
    <div id="hint">drag to pan · scroll to zoom · click a node for evidence</div>
    <div id="empty" hidden></div>
  </section>
  <aside id="detail" hidden></aside>
</main>
<script>window.__CODEMAP__ = ${payload};</script>
<script>${asset('app.js')}</script>
${footer ? `<footer style="position:fixed;right:12px;bottom:8px;font:11px/1 ui-monospace,monospace;opacity:.45">${footer}</footer>` : ''}
</body>
</html>
`;
}
