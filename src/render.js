import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { colorForLang, LANGS } from './langs.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MAX_RENDERED_NODES = 2200;

const DIR_COLORS = [
  '#4f9cf9', '#22d3ee', '#a78bfa', '#34d399', '#fbbf24', '#f472b6',
  '#60a5fa', '#2dd4bf', '#c084fc', '#4ade80', '#fb923c', '#f87171',
];

function fmt(n) {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

function escapeHtml(s) {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

function pickNodes(map) {
  if (map.nodes.length <= MAX_RENDERED_NODES) return { nodes: map.nodes, edges: map.edges, kept: map.nodes.length };
  const keep = [...map.nodes]
    .sort((a, b) => b.rank + b.risk - (a.rank + a.risk))
    .slice(0, MAX_RENDERED_NODES);
  const keepSet = new Set(keep.map((n) => n.id));
  const nodes = keep.map((n, i) => ({ ...n, id: i }));
  const remap = new Map(keep.map((n, i) => [n.id, i]));
  const edges = map.edges
    .filter(([s, t]) => keepSet.has(s) && keepSet.has(t))
    .map(([s, t]) => [remap.get(s), remap.get(t)]);
  return { nodes, edges, kept: nodes.length };
}

export function renderHtml(map) {
  const { nodes, edges, kept } = pickNodes(map);
  const dirs = [...new Set(nodes.map((n) => n.dir))];
  const dirPalette = {};
  dirs.forEach((dir, i) => { dirPalette[dir] = DIR_COLORS[i % DIR_COLORS.length]; });

  const langPalette = {};
  for (const lang of Object.keys(LANGS)) langPalette[lang] = colorForLang(lang);
  const langLabel = {};
  for (const [lang, def] of Object.entries(LANGS)) langLabel[lang] = def.label;

  const maxRisk = Math.max(0.0001, ...nodes.map((n) => n.risk));
  const repoName = path.basename(path.resolve(map.root)) || 'repository';

  const payload = {
    repo: repoName,
    generatedAt: map.generatedAt,
    stats: map.stats,
    palette: { lang: langPalette, dir: dirPalette },
    langLabel,
    nodes,
    edges,
    cycles: map.cycles,
    dirs: map.dirs.slice(0, 60),
    maxRisk,
    truncated: kept < map.nodes.length ? { shown: kept, total: map.nodes.length } : null,
  };

  const json = JSON.stringify(payload).replace(/</g, '\\u003c').replace(/\u2028|\u2029/g, '');
  const css = fs.readFileSync(path.join(HERE, 'assets/style.css'), 'utf8');
  const app = fs.readFileSync(path.join(HERE, 'assets/app.js'), 'utf8');

  const s = map.stats;
  const chips = [
    `<span class="chip"><b>${fmt(s.files)}</b> files</span>`,
    `<span class="chip"><b>${fmt(s.loc)}</b> lines</span>`,
    `<span class="chip"><b>${fmt(s.symbols)}</b> symbols</span>`,
    `<span class="chip"><b>${fmt(s.edges)}</b> imports</span>`,
    `<span class="chip"><b>${s.cycles}</b> cycles</span>`,
    s.churnAvailable ? `<span class="chip"><b>${fmt(s.churnCommits)}</b> commits</span>` : '',
  ].filter(Boolean).join('');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(repoName)} · codemap</title>
<style>${css}</style>
</head>
<body>
<header>
  <div class="brand"><span class="mark">◈</span>codemap<span class="repo">${escapeHtml(repoName)}</span></div>
  <div class="stats">${chips}</div>
  <div class="spacer"></div>
  <div class="search">
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>
    <input id="search" placeholder="find a file…  ( / )" spellcheck="false">
  </div>
  <div class="seg">
    <button data-mode="lang" class="on">language</button>
    <button data-mode="risk">risk</button>
    <button data-mode="dir">module</button>
  </div>
</header>
<main>
  <canvas id="c"></canvas>
  <div class="panel" id="lists">
    <div class="tabs">
      <button data-tab="hotspots" class="on">hotspots</button>
      <button data-tab="cycles">cycles</button>
      <button data-tab="orphans">orphans</button>
      <button data-tab="dirs">modules</button>
    </div>
    <div class="list" id="list"></div>
  </div>
  <div class="panel" id="detail"></div>
  <div id="legend"></div>
  <div id="hud">
    <button class="hudbtn" id="tests">tests on</button>
    <button class="hudbtn" id="fit">fit</button>
  </div>
  <div id="tip"></div>
  <footer>${s.files} files mapped${payload.truncated ? ` · showing top ${payload.truncated.shown} of ${payload.truncated.total} by importance` : ''} · generated ${new Date(map.generatedAt).toLocaleString()}</footer>
</main>
<script>window.__CODEMAP__ = ${json};</script>
<script>${app}</script>
</body>
</html>`;
}
