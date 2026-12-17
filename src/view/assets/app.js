/* codemap viewer: contract graph with evidence styling. */
(() => {
  const DATA = window.__CODEMAP__ || { nodes: [], edges: [], findings: [] };
  const TYPE_COLOR = {
    service: '#a78bfa',
    route: '#34d399',
    topic: '#fbbf24',
    env: '#38bdf8',
    package: '#f472b6',
  };
  const TYPE_LABEL = { service: 'service', route: 'route', topic: 'topic', env: 'env var', package: 'package' };
  const EVIDENCE = {
    static: { color: 'rgba(148,163,184,0.55)', dash: [], label: 'static' },
    inferred: { color: 'rgba(251,191,36,0.5)', dash: [6, 5], label: 'inferred' },
    tested: { color: 'rgba(52,211,153,0.8)', dash: [], label: 'tested' },
    observed: { color: 'rgba(255,255,255,0.85)', dash: [], label: 'observed' },
  };

  const canvas = document.getElementById('map');
  const ctx = canvas.getContext('2d');
  const detail = document.getElementById('detail');
  const listEl = document.getElementById('list');
  const summaryEl = document.getElementById('summary');
  const filtersEl = document.getElementById('filters');
  const tabsEl = document.getElementById('tabs');
  const legendEl = document.getElementById('legend');
  const hintEl = document.getElementById('hint');
  const searchEl = document.getElementById('q');

  const byId = new Map(DATA.nodes.map((node) => [node.id, node]));
  const edges = DATA.edges.filter((edge) => byId.has(edge.from) && byId.has(edge.to));

  const degree = new Map();
  for (const edge of edges) {
    degree.set(edge.from, (degree.get(edge.from) || 0) + 1);
    degree.set(edge.to, (degree.get(edge.to) || 0) + 1);
  }

  const nodes = DATA.nodes.map((node) => ({
    ...node,
    degree: degree.get(node.id) || 0,
    r: radiusFor(node, degree.get(node.id) || 0),
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
  }));
  const nodeIndex = new Map(nodes.map((node, index) => [node.id, index]));
  const links = edges
    .map((edge) => ({ ...edge, s: nodeIndex.get(edge.from), t: nodeIndex.get(edge.to) }))
    .filter((edge) => edge.s !== undefined && edge.t !== undefined);

  function radiusFor(node, deg) {
    const base = { service: 11, route: 5, topic: 6.5, env: 4.5, package: 6 }[node.type] || 5;
    return base + Math.sqrt(deg) * 2.2;
  }

  let W = 0;
  let H = 0;
  let dpr = 1;
  const view = { k: 1, x: 0, y: 0 };
  let selected = null;
  let hovered = null;
  let hoveredEdge = null;
  let listMode = 'findings';
  const activeEvidence = new Set(Object.keys(EVIDENCE));
  const activeTypes = new Set(Object.keys(TYPE_COLOR));

  // ---------- layout ----------
  const dirAnchor = new Map();
  let maxRadius = 600;

  function placeAnchors() {
    const services = nodes.filter((node) => node.type === 'service');
    const rx = Math.min(W * 0.24, 300);
    const ry = Math.min(H * 0.22, 230);
    maxRadius = Math.max(rx, ry) * 2;
    if (services.length === 0) return;
    services.forEach((service, index) => {
      const angle = (index / services.length) * Math.PI * 2 - Math.PI / 2;
      dirAnchor.set(service.id, { x: Math.cos(angle) * rx, y: Math.sin(angle) * ry });
    });
  }

  // A contract belongs to the service it is reached from; that ownership is
  // what keeps a cluster together when the service node is pulled by its edges.
  function ownerFor(node) {
    if (node.type === 'service') return node.id;
    if (node.type === 'route') return `service:${node.repo}`;
    let sx = 0;
    let sy = 0;
    let count = 0;
    for (const edge of links) {
      if (edge.t !== nodeIndex.get(node.id) && edge.s !== nodeIndex.get(node.id)) continue;
      const other = byId.get(edge.s === nodeIndex.get(node.id) ? edge.to : edge.from);
      const ownerId = other?.type === 'service' ? other.id : other?.type === 'route' ? `service:${other.repo}` : null;
      const anchor = ownerId ? dirAnchor.get(ownerId) : null;
      if (!anchor) continue;
      sx += anchor.x;
      sy += anchor.y;
      count += 1;
    }
    if (!count) return null;
    return nearestService(sx / count, sy / count);
  }

  function nearestService(x, y) {
    let best = null;
    let bestDistance = Infinity;
    for (const [id, anchor] of dirAnchor) {
      const distance = Math.hypot(anchor.x - x, anchor.y - y);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = id;
      }
    }
    return best;
  }

  function anchorFor(node) {
    const owner = node.cluster;
    return (owner && dirAnchor.get(owner)) || { x: 0, y: 0 };
  }

  function seed() {
    placeAnchors();
    nodes.forEach((node, index) => {
      node.cluster = ownerFor(node);
      const anchor = anchorFor(node);
      const angle = (index * 2.399963) % (Math.PI * 2);
      const radius = 22 + (index % 17) * 5;
      node.x = anchor.x + Math.cos(angle) * radius;
      node.y = anchor.y + Math.sin(angle) * radius;
      node.ax = anchor.x;
      node.ay = anchor.y;
      node.vx = 0;
      node.vy = 0;
    });
  }

  function step() {
    const cell = 150;
    const buckets = new Map();
    for (const node of nodes) {
      const key = `${Math.floor(node.x / cell)},${Math.floor(node.y / cell)}`;
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(node);
    }
    for (const node of nodes) {
      const cx = Math.floor(node.x / cell);
      const cy = Math.floor(node.y / cell);
      for (let gx = cx - 1; gx <= cx + 1; gx += 1) {
        for (let gy = cy - 1; gy <= cy + 1; gy += 1) {
          const bucket = buckets.get(`${gx},${gy}`);
          if (!bucket) continue;
          for (const other of bucket) {
            if (other === node) continue;
            const dx = node.x - other.x;
            const dy = node.y - other.y;
            const d2 = dx * dx + dy * dy;
            if (d2 > cell * cell || d2 < 1) continue;
            const d = Math.sqrt(d2);
            const force = 2.6 * (1 - d / cell);
            node.vx += (dx / d) * force;
            node.vy += (dy / d) * force;
          }
        }
      }
    }
    for (const edge of links) {
      const a = nodes[edge.s];
      const b = nodes[edge.t];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d = Math.hypot(dx, dy) || 1;
      const target = 46 + a.r + b.r;
      const force = ((d - target) / d) * 0.09;
      a.vx += dx * force;
      a.vy += dy * force;
      b.vx -= dx * force;
      b.vy -= dy * force;
    }
    for (const node of nodes) {
      node.vx += (node.ax - node.x) * 0.02;
      node.vy += (node.ay - node.y) * 0.02;
      node.vx -= node.x * 0.002;
      node.vy -= node.y * 0.002;
      node.vx *= 0.85;
      node.vy *= 0.85;
      const speed = Math.hypot(node.vx, node.vy);
      if (speed > 24) {
        node.vx = (node.vx / speed) * 24;
        node.vy = (node.vy / speed) * 24;
      }
      node.x += node.vx;
      node.y += node.vy;
      const dist = Math.hypot(node.x, node.y);
      if (dist > maxRadius) {
        node.x = (node.x / dist) * maxRadius;
        node.y = (node.y / dist) * maxRadius;
      }
    }
  }

  // Translate each cluster rigidly by however far its service node drifted.
  function glueClusters() {
    const shift = new Map();
    for (const node of nodes) {
      if (node.type === 'service') shift.set(node.id, { dx: node.x - node.ax, dy: node.y - node.ay });
    }
    for (const node of nodes) {
      if (node.type === 'service') continue;
      const delta = shift.get(node.cluster);
      if (!delta) continue;
      node.x += delta.dx;
      node.y += delta.dy;
      node.ax += delta.dx;
      node.ay += delta.dy;
    }
  }

  function settle(ticks) {
    for (let i = 0; i < ticks; i += 1) step();
  }

  // Uniform scale to a comfortable radius: stretching one axis made sparse
  // graphs look like they were falling off the canvas.
  function normalizeScale() {
    const radii = nodes.map((node) => Math.hypot(node.x, node.y)).sort((a, b) => a - b);
    const p90 = radii[Math.min(radii.length - 1, Math.floor(radii.length * 0.92))] || 1;
    const target = Math.min(W, H) * 0.34;
    const scale = Math.max(0.45, Math.min(1.6, target / p90));
    for (const node of nodes) {
      node.x *= scale;
      node.y *= scale;
      node.ax *= scale;
      node.ay *= scale;
    }
  }

  function fit() {
    if (!nodes.length) return;
    const xs = nodes.map((node) => node.x).sort((a, b) => a - b);
    const ys = nodes.map((node) => node.y).sort((a, b) => a - b);
    const lo = nodes.length > 40 ? Math.floor(xs.length * 0.02) : 0;
    const hi = nodes.length > 40 ? Math.ceil(xs.length * 0.98) - 1 : xs.length - 1;
    const bw = Math.max(1, xs[hi] - xs[lo]);
    const bh = Math.max(1, ys[hi] - ys[lo]);
    const pad = 70;
    view.k = Math.min((W - pad * 2) / bw, (H - pad * 2) / bh, 2.6);
    const cx = (xs[lo] + xs[hi]) / 2;
    const cy = (ys[lo] + ys[hi]) / 2;
    view.x = W / 2 - cx * view.k;
    view.y = H / 2 - cy * view.k;
  }

  const toScreen = (node) => ({ x: node.x * view.k + view.x, y: node.y * view.k + view.y });

  // ---------- filters ----------
  function visible(node) {
    return activeTypes.has(node.type);
  }
  function visibleEdge(edge) {
    return activeEvidence.has(edge.evidence) && visible(nodes[edge.s]) && visible(nodes[edge.t]);
  }

  // ---------- render ----------
  function resize() {
    const rect = canvas.getBoundingClientRect();
    dpr = window.devicePixelRatio || 1;
    W = rect.width;
    H = rect.height;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function draw() {
    ctx.clearRect(0, 0, W, H);
    const focus = selected || hovered;
    const focusEdges = new Set();
    if (focus) {
      for (const edge of links) {
        if (edge.from === focus.id || edge.to === focus.id) focusEdges.add(edge.id);
      }
    }

    for (const edge of links) {
      if (!visibleEdge(edge)) continue;
      const a = toScreen(nodes[edge.s]);
      const b = toScreen(nodes[edge.t]);
      const style = EVIDENCE[edge.evidence] || EVIDENCE.static;
      const active = focusEdges.has(edge.id) || hoveredEdge === edge.id;
      ctx.beginPath();
      ctx.setLineDash(style.dash);
      ctx.lineWidth = active ? 2 : edge.evidence === 'observed' ? 3 : 1;
      ctx.strokeStyle = active
        ? edge.evidence === 'inferred'
          ? 'rgba(251,191,36,0.95)'
          : 'rgba(203,213,225,0.9)'
        : focus
          ? 'rgba(148,163,184,0.09)'
          : style.color;
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
      if (edge.evidence === 'tested' && view.k > 0.5) {
        const mx = (a.x + b.x) / 2;
        const my = (a.y + b.y) / 2;
        ctx.setLineDash([]);
        ctx.fillStyle = 'rgba(52,211,153,0.9)';
        ctx.beginPath();
        ctx.arc(mx, my, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.setLineDash([]);

    for (const node of nodes) {
      if (!visible(node)) continue;
      const p = toScreen(node);
      if (p.x < -60 || p.y < -60 || p.x > W + 60 || p.y > H + 60) continue;
      const r = Math.max(2.2, node.r * Math.min(view.k, 1.6));
      const dim = focus && node.id !== focus.id && !focusEdges.size;
      const isFocus = focus && node.id === focus.id;
      ctx.globalAlpha = focus && !isFocus && !isNeighbour(node.id, focus.id) ? 0.25 : 1;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fillStyle = TYPE_COLOR[node.type] || '#94a3b8';
      ctx.fill();
      if (node.type === 'service') {
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = 'rgba(255,255,255,0.28)';
        ctx.stroke();
      }
      if (isFocus) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, r + 5, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(255,255,255,0.85)';
        ctx.lineWidth = 1.6;
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      void dim;
    }

    drawLabels(focus);
  }

  function isNeighbour(id, focusId) {
    for (const edge of links) {
      if (edge.from === focusId && edge.to === id) return true;
      if (edge.to === focusId && edge.from === id) return true;
    }
    return false;
  }

  function drawLabels(focus) {
    const budget = view.k > 1.4 ? 26 : view.k > 0.85 ? 16 : 9;
    const candidates = nodes
      .filter((node) => visible(node))
      .sort((a, b) => {
        const scoreA = (focus && (a.id === focus.id || isNeighbour(a.id, focus.id)) ? 1000 : 0) + a.r * 10 + a.degree;
        const scoreB = (focus && (b.id === focus.id || isNeighbour(b.id, focus.id)) ? 1000 : 0) + b.r * 10 + b.degree;
        return scoreB - scoreA;
      })
      .slice(0, budget);

    ctx.font = '11px ui-sans-serif, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const node of candidates) {
      const p = toScreen(node);
      if (p.x < 0 || p.y < 0 || p.x > W || p.y > H) continue;
      const label = node.type === 'route' ? node.name : node.name;
      const width = ctx.measureText(label).width;
      const y = p.y - (node.r * Math.min(view.k, 1.6) + 9);
      ctx.fillStyle = 'rgba(11,15,20,0.72)';
      ctx.fillRect(p.x - width / 2 - 3, y - 7, width + 6, 14);
      ctx.fillStyle = 'rgba(219,228,240,0.92)';
      ctx.fillText(label, p.x, y);
    }
  }

  // ---------- hit testing ----------
  function nodeAt(px, py) {
    let best = null;
    let bestDist = Infinity;
    for (const node of nodes) {
      if (!visible(node)) continue;
      const p = toScreen(node);
      const r = Math.max(6, node.r * Math.min(view.k, 1.6) + 4);
      const dist = Math.hypot(px - p.x, py - p.y);
      if (dist <= r && dist < bestDist) {
        best = node;
        bestDist = dist;
      }
    }
    return best;
  }

  function edgeAt(px, py) {
    let best = null;
    let bestDist = 6;
    for (const edge of links) {
      if (!visibleEdge(edge)) continue;
      const a = toScreen(nodes[edge.s]);
      const b = toScreen(nodes[edge.t]);
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const length = Math.hypot(dx, dy) || 1;
      const t = Math.max(0, Math.min(1, ((px - a.x) * dx + (py - a.y) * dy) / (length * length)));
      const dist = Math.hypot(px - (a.x + t * dx), py - (a.y + t * dy));
      if (dist < bestDist) {
        bestDist = dist;
        best = edge;
      }
    }
    return best;
  }

  // ---------- detail panel ----------
  const esc = (value) =>
    String(value ?? '').replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[char]));

  function sourcesHtml(sources) {
    if (!sources || !sources.length) return '<div class="empty">no source recorded</div>';
    return sources
      .map((source) => `<code class="src">${esc(source.repo)}/${esc(source.file)}:${esc(source.line)}</code>`)
      .join('');
  }

  function showNode(node) {
    const related = links.filter((edge) => edge.from === node.id || edge.to === node.id);
    const findings = DATA.findings.filter((finding) => (finding.nodes || []).includes(node.id));
    const attrs = Object.entries(node.attrs || {}).filter(([, value]) => value !== null && value !== undefined && value !== '');
    detail.hidden = false;
    detail.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:flex-start">
        <div>
          <h2>${esc(node.name)}</h2>
          <div class="sub">${esc(TYPE_LABEL[node.type] || node.type)}${node.repo ? ` · ${esc(node.repo)}` : ''} · ${node.degree} edge${node.degree === 1 ? '' : 's'}</div>
        </div>
        <button class="filter" id="close-detail" title="close">×</button>
      </div>
      ${attrs.length ? `<section><h3>attributes</h3><div class="kv">${attrs.map(([key, value]) => `<span>${esc(key)}</span><span>${esc(Array.isArray(value) ? value.join(', ') : value)}</span>`).join('')}</div></section>` : ''}
      ${findings.length ? `<section><h3>findings</h3>${findings.map((finding) => `<div class="edge"><div class="t">${esc(finding.title)}</div><div class="m">${esc(finding.severity)} · ${esc(finding.detail)}</div></div>`).join('')}</section>` : ''}
      <section><h3>sources</h3>${sourcesHtml(node.sources)}</section>
      <section><h3>edges (${related.length})</h3>${
        related
          .map((edge) => {
            const other = byId.get(edge.from === node.id ? edge.to : edge.from);
            const direction = edge.from === node.id ? '→' : '←';
            return `<div class="edge" data-edge="${esc(edge.id)}">
              <div class="t">${direction} ${esc(other ? other.name : '?')}</div>
              <div class="m"><span class="pill ${esc(edge.evidence)}">${esc(edge.evidence)}</span>${esc(edge.type)} · ${esc(edge.confidence)}</div>
            </div>`;
          })
          .join('') || '<div class="empty">no edges</div>'
      }</section>
    `;
    detail.querySelector('#close-detail').onclick = () => {
      selected = null;
      detail.hidden = true;
      draw();
    };
    for (const el of detail.querySelectorAll('[data-edge]')) {
      el.onclick = () => showEdge(edges.find((edge) => edge.id === el.dataset.edge));
    }
  }

  function showEdge(edge) {
    if (!edge) return;
    const from = byId.get(edge.from);
    const to = byId.get(edge.to);
    const attrs = Object.entries(edge.attrs || {}).filter(([, value]) => value !== null && value !== undefined && value !== '');
    detail.hidden = false;
    detail.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:flex-start">
        <div>
          <h2>${esc(edge.type)}</h2>
          <div class="sub">${esc(from?.name)} → ${esc(to?.name)}</div>
        </div>
        <button class="filter" id="close-detail" title="close">×</button>
      </div>
      <section><h3>evidence</h3>
        <span class="pill ${esc(edge.evidence)}">${esc(edge.evidence)}</span>
        <span class="pill">confidence ${esc(edge.confidence)}</span>
        ${edge.attrs?.base_evidence ? `<span class="pill">base ${esc(edge.attrs.base_evidence)}</span>` : ''}
        <div class="kv" style="margin-top:8px"><span>verified</span><span>${esc(edge.last_verified)}</span></div>
      </section>
      ${attrs.length ? `<section><h3>attributes</h3><div class="kv">${attrs.map(([key, value]) => `<span>${esc(key)}</span><span>${esc(Array.isArray(value) ? value.join(', ') : value)}</span>`).join('')}</div></section>` : ''}
      <section><h3>sources</h3>${sourcesHtml(edge.sources)}</section>
      ${DATA.interactive ? '<button class="flag" id="flag-edge">flag this edge as wrong</button>' : ''}
    `;
    detail.querySelector('#close-detail').onclick = () => {
      detail.hidden = true;
    };
    const flag = detail.querySelector('#flag-edge');
    if (flag) {
      flag.onclick = async () => {
        flag.disabled = true;
        try {
          const response = await fetch('/api/flag', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ edge_id: edge.id, reason: 'flagged in viewer' }),
          });
          const body = await response.json();
          flag.textContent = body.ok ? `suppressed (${body.remaining} edges remain)` : `failed: ${body.error}`;
        } catch (error) {
          flag.textContent = `failed: ${error.message}`;
        }
      };
    }
  }

  // ---------- side list ----------
  function row(node, meta, value) {
    return `<div class="row" data-node="${esc(node.id)}">
      <span class="dot" style="background:${TYPE_COLOR[node.type]}"></span>
      <span class="label"><span class="fname">${esc(node.name)}</span><span class="fdir">${esc(meta)}</span></span>
      <span class="val">${esc(value)}</span>
    </div>`;
  }

  function renderList() {
    const rows = [];
    if (listMode === 'findings') {
      for (const finding of DATA.findings) {
        const node = byId.get((finding.nodes || [])[0]);
        rows.push(`<div class="row" data-node="${esc(node ? node.id : '')}">
          <span class="dot" style="background:var(--${finding.severity === 'high' ? 'high' : finding.severity === 'warn' ? 'warn' : 'info'})"></span>
          <span class="label"><span class="fname">${esc(finding.title)}</span><span class="fdir">${esc(finding.kind)}</span></span>
          <span class="val">${esc(finding.severity)}</span>
        </div>`);
      }
      if (!rows.length) rows.push('<div class="empty" style="padding:12px">no findings</div>');
    } else if (listMode === 'services') {
      for (const node of nodes.filter((item) => item.type === 'service')) {
        const owned = links.filter((edge) => edge.from === node.id).length;
        rows.push(row(node, `${owned} outbound`, String(node.degree)));
      }
    } else {
      for (const type of ['route', 'topic', 'env', 'package']) {
        for (const node of nodes.filter((item) => item.type === type)) {
          rows.push(row(node, type, String(node.degree)));
        }
      }
    }
    listEl.innerHTML = rows.join('');
    for (const el of listEl.querySelectorAll('[data-node]')) {
      el.onclick = () => {
        const node = nodes.find((item) => item.id === el.dataset.node);
        if (node) select(node);
      };
    }
  }

  function renderTabs() {
    const tabs = [
      ['findings', `findings ${DATA.findings.length}`],
      ['contracts', `contracts ${nodes.filter((node) => node.type !== 'service').length}`],
      ['services', `services ${nodes.filter((node) => node.type === 'service').length}`],
    ];
    tabsEl.innerHTML = tabs
      .map(([id, label]) => `<button class="tab ${id === listMode ? 'on' : ''}" data-tab="${id}">${esc(label)}</button>`)
      .join('');
    for (const el of tabsEl.querySelectorAll('[data-tab]')) {
      el.onclick = () => {
        listMode = el.dataset.tab;
        renderTabs();
        renderList();
      };
    }
  }

  function renderSummary() {
    const { stats } = DATA;
    const chips = [
      ['services', stats.nodes.service],
      ['routes', stats.nodes.route],
      ['topics', stats.nodes.topic],
      ['env', stats.nodes.env],
      ['packages', stats.nodes.package],
      ['static', stats.by_evidence.static || 0],
      ['inferred', stats.by_evidence.inferred || 0],
    ];
    summaryEl.innerHTML = chips.map(([label, value]) => `<span class="chip">${esc(label)} <b>${value}</b></span>`).join('');
  }

  function renderFilters() {
    const evidenceChips = Object.entries(EVIDENCE).map(
      ([key, style]) =>
        `<button class="filter ${activeEvidence.has(key) ? 'on' : ''}" data-evidence="${key}"><span class="dot" style="background:${style.color}"></span>${esc(style.label)}</button>`,
    );
    const typeChips = Object.entries(TYPE_COLOR).map(
      ([key, color]) =>
        `<button class="filter ${activeTypes.has(key) ? 'on' : ''}" data-type="${key}"><span class="dot" style="background:${color}"></span>${esc(TYPE_LABEL[key])}</button>`,
    );
    filtersEl.innerHTML = [...evidenceChips, ...typeChips].join('');
    for (const el of filtersEl.querySelectorAll('[data-evidence]')) {
      el.onclick = () => {
        const key = el.dataset.evidence;
        if (activeEvidence.has(key)) activeEvidence.delete(key);
        else activeEvidence.add(key);
        renderFilters();
        draw();
      };
    }
    for (const el of filtersEl.querySelectorAll('[data-type]')) {
      el.onclick = () => {
        const key = el.dataset.type;
        if (activeTypes.has(key)) activeTypes.delete(key);
        else activeTypes.add(key);
        renderFilters();
        draw();
      };
    }
  }

  function renderLegend() {
    legendEl.innerHTML = [
      ['static', 'literal, both ends'],
      ['inferred', 'joined through a heuristic'],
      ['tested', 'exercised by a test'],
    ]
      .map(
        ([key, label]) =>
          `<div class="k"><span class="sw" style="background:${EVIDENCE[key].color}"></span>${esc(label)}</div>`,
      )
      .join('');
    hintEl.textContent = DATA.interactive
      ? 'drag to pan · scroll to zoom · click a node for evidence'
      : 'static export · run codemap view to flag edges';
  }

  // ---------- interaction ----------
  function select(node) {
    selected = node;
    showNode(node);
    draw();
  }

  let drag = null;
  canvas.addEventListener('pointerdown', (event) => {
    drag = { x: event.clientX, y: event.clientY, vx: view.x, vy: view.y, moved: false };
    canvas.classList.add('dragging');
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener('pointermove', (event) => {
    if (drag) {
      const dx = event.clientX - drag.x;
      const dy = event.clientY - drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
      view.x = drag.vx + dx;
      view.y = drag.vy + dy;
      draw();
      return;
    }
    const rect = canvas.getBoundingClientRect();
    const px = event.clientX - rect.left;
    const py = event.clientY - rect.top;
    const node = nodeAt(px, py);
    const edge = node ? null : edgeAt(px, py);
    const changed = node !== hovered || (edge && edge.id !== hoveredEdge);
    hovered = node;
    hoveredEdge = edge ? edge.id : null;
    canvas.style.cursor = node || edge ? 'pointer' : 'grab';
    if (changed) draw();
  });
  canvas.addEventListener('pointerup', (event) => {
    const wasDrag = drag && drag.moved;
    drag = null;
    canvas.classList.remove('dragging');
    if (wasDrag) return;
    const rect = canvas.getBoundingClientRect();
    const px = event.clientX - rect.left;
    const py = event.clientY - rect.top;
    const node = nodeAt(px, py);
    if (node) {
      select(node);
      return;
    }
    const edge = edgeAt(px, py);
    if (edge) {
      showEdge(edges.find((item) => item.id === edge.id));
      return;
    }
    selected = null;
    detail.hidden = true;
    draw();
  });
  canvas.addEventListener(
    'wheel',
    (event) => {
      event.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const px = event.clientX - rect.left;
      const py = event.clientY - rect.top;
      const factor = Math.exp(-event.deltaY * 0.0016);
      const next = Math.min(6, Math.max(0.12, view.k * factor));
      view.x = px - ((px - view.x) / view.k) * next;
      view.y = py - ((py - view.y) / view.k) * next;
      view.k = next;
      draw();
    },
    { passive: false },
  );

  searchEl.addEventListener('input', () => {
    const query = searchEl.value.trim().toLowerCase();
    if (!query) return;
    const match = nodes.find(
      (node) => node.name.toLowerCase().includes(query) || node.id.toLowerCase().includes(query),
    );
    if (match) {
      view.k = Math.max(view.k, 1.1);
      const p = toScreen(match);
      view.x += W / 2 - p.x;
      view.y += H / 2 - p.y;
      hovered = match;
      draw();
    }
  });
  searchEl.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    const query = searchEl.value.trim().toLowerCase();
    const match = nodes.find(
      (node) => node.name.toLowerCase().includes(query) || node.id.toLowerCase().includes(query),
    );
    if (match) select(match);
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === '/' && document.activeElement !== searchEl) {
      event.preventDefault();
      searchEl.focus();
      return;
    }
    if (event.key === 'Escape') {
      selected = null;
      detail.hidden = true;
      searchEl.blur();
      draw();
      return;
    }
    if (event.key === 'f') {
      fit();
      draw();
    }
  });

  window.addEventListener('resize', () => {
    const previous = { W, H };
    resize();
    if (previous.W && (Math.abs(previous.W - W) > 40 || Math.abs(previous.H - H) > 40)) {
      seed();
      settle(220);
      fit();
    }
    draw();
  });

  // ---------- boot ----------
  function boot() {
    resize();
    if (!nodes.length) {
      const empty = document.getElementById('empty');
      empty.hidden = false;
      empty.textContent = 'no contracts found. Check .codemap/config.yaml roots, or run codemap scan again.';
      return;
    }
    seed();
    settle(420);
    glueClusters();
    normalizeScale();
    fit();
    renderSummary();
    renderTabs();
    renderList();
    renderFilters();
    renderLegend();
    draw();
  }

  boot();
})();
