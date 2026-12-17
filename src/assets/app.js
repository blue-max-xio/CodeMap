(() => {
  const D = window.__CODEMAP__;
  const canvas = document.getElementById('c');
  const ctx = canvas.getContext('2d');
  const tip = document.getElementById('tip');
  const detail = document.getElementById('detail');
  const listEl = document.getElementById('list');
  const legendEl = document.getElementById('legend');

  const PALETTE = D.palette;
  const nodes = D.nodes.map((n) => ({
    ...n,
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    r: 3 + Math.sqrt(n.rank || 0) * 9 + Math.min(6, (n.loc || 0) / 220),
  }));
  const edges = D.edges;

  const importers = nodes.map(() => []);
  const deps = nodes.map(() => []);
  for (const [s, t] of edges) {
    importers[t].push(s);
    deps[s].push(t);
  }

  const view = { x: 0, y: 0, k: 1 };
  let dpr = Math.min(2, window.devicePixelRatio || 1);
  let W = 0;
  let H = 0;
  let mode = 'lang';
  let selected = -1;
  let hovered = -1;
  let showTests = true;
  let searchTerm = '';
  let listTab = 'hotspots';



  const isHidden = (n) => (!showTests && n.isTest) || (searchTerm && !n.path.toLowerCase().includes(searchTerm));

  function colorFor(n) {
    if (mode === 'risk') {
      const t = Math.min(1, n.risk / (D.maxRisk || 1));
      return t > 0.66 ? '#ef4444' : t > 0.33 ? '#f59e0b' : t > 0.12 ? '#4f9cf9' : '#3f4a5c';
    }
    if (mode === 'dir') return PALETTE.dir[n.dir] || '#64748b';
    return PALETTE.lang[n.lang] || '#7c8b9d';
  }

  function measure() {
    const rect = canvas.getBoundingClientRect();
    W = rect.width;
    H = rect.height;
    dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.floor(W * dpr);
    canvas.height = Math.floor(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  // ---------- layout ----------
  const dirs = [...new Set(nodes.map((n) => n.dir))];
  const dirAnchor = new Map();

  let maxRadius = 400;

  function placeAnchors() {
    const rx = W * 0.42;
    const ry = H * 0.26;
    maxRadius = Math.max(rx, ry) * 2.2;
    dirs.forEach((dir, i) => {
      const angle = (i / dirs.length) * Math.PI * 2 - Math.PI / 2;
      dirAnchor.set(dir, { x: Math.cos(angle) * rx, y: Math.sin(angle) * ry });
    });
  }

  function scatter() {
    nodes.forEach((n, i) => {
      const a = dirAnchor.get(n.dir) || { x: 0, y: 0 };
      const angle = (i * 2.399963) % (Math.PI * 2);
      const rad = 25 + (i % 13) * 6;
      n.x = a.x + Math.cos(angle) * rad;
      n.y = a.y + Math.sin(angle) * rad;
      n.vx = 0;
      n.vy = 0;
    });
  }

  const simEdges = edges.length > 9000 ? edges.filter((_, i) => i % Math.ceil(edges.length / 9000) === 0) : edges;

  function step() {
    const cell = 160;
    const buckets = new Map();
    for (const n of nodes) {
      const key = `${Math.floor(n.x / cell)},${Math.floor(n.y / cell)}`;
      let b = buckets.get(key);
      if (!b) buckets.set(key, (b = []));
      b.push(n);
    }

    for (const n of nodes) {
      const cx = Math.floor(n.x / cell);
      const cy = Math.floor(n.y / cell);
      for (let gx = cx - 1; gx <= cx + 1; gx++) {
        for (let gy = cy - 1; gy <= cy + 1; gy++) {
          const bucket = buckets.get(`${gx},${gy}`);
          if (!bucket) continue;
          for (const m of bucket) {
            if (m === n) continue;
            let dx = n.x - m.x;
            let dy = n.y - m.y;
            const d2 = dx * dx + dy * dy;
            if (d2 > cell * cell || d2 < 1) continue;
            // Bounded linear falloff: inverse-square repulsion flings neighbours
            // apart at close range and the layout never settles.
            const d = Math.sqrt(d2);
            const force = 3 * (1 - d / cell);
            n.vx += (dx / d) * force;
            n.vy += (dy / d) * force;
          }
        }
      }
    }

    for (const [s, t] of simEdges) {
      const a = nodes[s];
      const b = nodes[t];
      if (!a || !b) continue;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d = Math.hypot(dx, dy) || 1;
      const target = 50 + a.r + b.r;
      const f = ((d - target) / d) * 0.04;
      a.vx += dx * f;
      a.vy += dy * f;
      b.vx -= dx * f;
      b.vy -= dy * f;
    }

    for (const n of nodes) {
      const anchor = dirAnchor.get(n.dir);
      if (anchor) {
        n.vx += (anchor.x - n.x) * 0.003;
        n.vy += (anchor.y - n.y) * 0.003;
      }
      n.vx -= n.x * 0.0008;
      n.vy -= n.y * 0.0008;
      n.vx *= 0.85;
      n.vy *= 0.85;
      const speed = Math.hypot(n.vx, n.vy);
      if (speed > 25) {
        n.vx = (n.vx / speed) * 25;
        n.vy = (n.vy / speed) * 25;
      }
      n.x += n.vx;
      n.y += n.vy;

      // Keep runaway nodes from stretching the viewport fit to nothing.
      const dist = Math.hypot(n.x, n.y);
      if (dist > maxRadius) {
        n.x = (n.x / dist) * maxRadius;
        n.y = (n.y / dist) * maxRadius;
        n.vx = 0;
        n.vy = 0;
      }
    }
  }

  // Settle synchronously so the map is readable the instant it opens.
  function settle(ticks) {
    for (let i = 0; i < ticks; i++) step();
  }

  // Force layouts settle into a blob; stretch it to the canvas aspect so the
  // viewport is actually used.
  function stretchToCanvas() {
    const xs = nodes.map((n) => n.x);
    const ys = nodes.map((n) => n.y);
    const bw = Math.max(1, Math.max(...xs) - Math.min(...xs));
    const bh = Math.max(1, Math.max(...ys) - Math.min(...ys));
    const factor = Math.min(1.9, Math.max(0.5, W / H / (bw / bh)));
    for (const n of nodes) n.x *= factor;
  }

  function fit() {
    // Percentile bounds: a couple of far-flung nodes should not zoom the whole
    // map out to a dot.
    const xs = nodes.map((n) => n.x).sort((a, b) => a - b);
    const ys = nodes.map((n) => n.y).sort((a, b) => a - b);
    if (!xs.length) return;
    const lo = nodes.length > 40 ? Math.floor(xs.length * 0.02) : 0;
    const hi = nodes.length > 40 ? Math.ceil(xs.length * 0.98) - 1 : xs.length - 1;
    const minX = xs[lo];
    const maxX = xs[hi];
    const minY = ys[lo];
    const maxY = ys[hi];
    const pad = 80;
    const k = Math.min((W - pad * 2) / Math.max(1, maxX - minX), (H - pad * 2) / Math.max(1, maxY - minY), 2.4);
    view.k = Math.max(0.08, k);
    view.x = W / 2 - ((minX + maxX) / 2) * view.k;
    view.y = H / 2 - ((minY + maxY) / 2) * view.k;
  }

  // ---------- render ----------
  function toScreen(n) {
    return { x: n.x * view.k + view.x, y: n.y * view.k + view.y };
  }

  const hot = () => {
    const set = new Set();
    const focus = hovered >= 0 ? hovered : selected;
    if (focus >= 0) {
      set.add(focus);
      for (const i of importers[focus]) set.add(i);
      for (const i of deps[focus]) set.add(i);
    }
    return set;
  };

  function draw() {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const focusSet = hot();
    const focusing = focusSet.size > 0;

    ctx.lineWidth = 1;
    ctx.strokeStyle = focusing ? 'rgba(130,150,180,0.10)' : 'rgba(130,150,180,0.26)';
    ctx.beginPath();
    for (const [s, t] of edges) {
      const a = nodes[s];
      const b = nodes[t];
      if (!a || !b) continue;
      if (isHidden(a) || isHidden(b)) continue;
      if (focusing && !(focusSet.has(s) && focusSet.has(t))) continue;
      ctx.moveTo(a.x * view.k + view.x, a.y * view.k + view.y);
      ctx.lineTo(b.x * view.k + view.x, b.y * view.k + view.y);
    }
    ctx.stroke();

    if (focusing) {
      ctx.strokeStyle = 'rgba(79,156,249,0.55)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      for (const [s, t] of edges) {
        const a = nodes[s];
        const b = nodes[t];
        if (!a || !b) continue;
        if (!(focusSet.has(s) && focusSet.has(t))) continue;
        if (!(s === selected || t === selected || s === hovered || t === hovered)) continue;
        ctx.moveTo(a.x * view.k + view.x, a.y * view.k + view.y);
        ctx.lineTo(b.x * view.k + view.x, b.y * view.k + view.y);
      }
      ctx.stroke();
    }

    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      if (isHidden(n)) continue;
      const p = toScreen(n);
      if (p.x < -60 || p.y < -60 || p.x > W + 60 || p.y > H + 60) continue;
      const r = Math.max(1.2, n.r * view.k);
      const color = colorFor(n);
      const dim = focusing && !focusSet.has(i);
      ctx.globalAlpha = dim ? 0.18 : 1;

      if (n.rank > 0.55 && !dim) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, r * 2.6, 0, Math.PI * 2);
        const grad = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r * 2.6);
        grad.addColorStop(0, color + '44');
        grad.addColorStop(1, color + '00');
        ctx.fillStyle = grad;
        ctx.fill();
      }

      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();

      if (n.isTest) {
        ctx.strokeStyle = 'rgba(255,255,255,0.35)';
        ctx.lineWidth = 1;
        ctx.stroke();
      }

      if (i === selected || i === hovered) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, r + 4, 0, Math.PI * 2);
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.4;
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;

    const labelBudget = view.k > 1.6 ? 34 : view.k > 0.9 ? 16 : 9;
    const labeled = new Set(
      nodes
        .map((n, i) => ({ n, i }))
        .filter(({ n }) => !isHidden(n))
        .sort((a, b) => b.n.rank - a.n.rank)
        .slice(0, labelBudget)
        .map(({ i }) => i),
    );
    if (selected >= 0) labeled.add(selected);
    if (hovered >= 0) labeled.add(hovered);

    ctx.font = '11px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textBaseline = 'middle';
    for (const i of labeled) {
      const n = nodes[i];
      if (isHidden(n)) continue;
      const p = toScreen(n);
      if (p.x < 0 || p.y < 0 || p.x > W || p.y > H) continue;
      const name = n.path.split('/').pop();
      const r = Math.max(1.2, n.r * view.k);
      ctx.fillStyle = i === selected || i === hovered ? '#ffffff' : 'rgba(230,236,245,0.82)';
      ctx.fillText(name, p.x + r + 4, p.y);
    }
  }

  // ---------- hit testing ----------
  function nodeAt(mx, my) {
    let best = -1;
    let bestDist = Infinity;
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      if (isHidden(n)) continue;
      const p = toScreen(n);
      const r = Math.max(4, n.r * view.k + 3);
      const d = (p.x - mx) ** 2 + (p.y - my) ** 2;
      if (d < r * r && d < bestDist) {
        bestDist = d;
        best = i;
      }
    }
    return best;
  }

  // ---------- detail panel ----------
  function fmt(n) {
    return n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n);
  }

  function showDetail(i) {
    if (i < 0) {
      detail.classList.remove('show');
      return;
    }
    const n = nodes[i];
    const parts = [];
    parts.push(`<button class="close" id="dclose">&times;</button>`);
    parts.push(`<h2>${n.path}</h2>`);
    parts.push(`<div class="sub">${D.langLabel[n.lang] || n.lang} · ${fmt(n.loc)} lines · ${n.dir}</div>`);
    parts.push(`<div class="grid">
      <div class="metric"><div class="k">importers</div><div class="v">${n.inDegree}</div></div>
      <div class="metric"><div class="k">imports</div><div class="v">${n.outDegree}</div></div>
      <div class="metric"><div class="k">commits</div><div class="v">${n.churn || '—'}</div></div>
      <div class="metric"><div class="k">importance</div><div class="v">${n.rank.toFixed(2)}</div></div>
    </div>`);

    if (n.symbols && n.symbols.length) {
      parts.push(`<h3>Symbols (${n.symbolCount})</h3><div class="symlist">`);
      for (const s of n.symbols.slice(0, 36)) {
        parts.push(`<span class="sym"><span class="kind">${s.kind[0]}</span> ${s.name}</span>`);
      }
      parts.push(`</div>`);
    }

    if (importers[i].length) {
      parts.push(`<h3>Imported by (${importers[i].length})</h3><div class="links">`);
      for (const j of importers[i].slice(0, 25)) parts.push(`<div class="link" data-i="${j}">${nodes[j].path}</div>`);
      parts.push(`</div>`);
    }

    if (deps[i].length) {
      parts.push(`<h3>Depends on (${deps[i].length})</h3><div class="links">`);
      for (const j of deps[i].slice(0, 25)) parts.push(`<div class="link" data-i="${j}">${nodes[j].path}</div>`);
      parts.push(`</div>`);
    }

    if (n.external && n.external.length) {
      parts.push(`<h3>External packages</h3><div class="symlist">`);
      for (const e of n.external.slice(0, 18)) parts.push(`<span class="sym">${e}</span>`);
      parts.push(`</div>`);
    }

    detail.innerHTML = parts.join('');
    detail.classList.add('show');
    detail.querySelector('#dclose').onclick = () => {
      selected = -1;
      detail.classList.remove('show');
      draw();
    };
    for (const el of detail.querySelectorAll('.link')) {
      el.onclick = () => select(Number(el.dataset.i), true);
    }
  }

  function select(i, center) {
    selected = i;
    showDetail(i);
    if (center && i >= 0) {
      const n = nodes[i];
      view.x = W / 2 - n.x * view.k;
      view.y = H / 2 - n.y * view.k;
    }
    draw();
  }

  const baseName = (p) => p.split('/').pop();
  const dirName = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '.');

  // ---------- lists ----------
  function renderList() {
    const rows = [];
    if (listTab === 'hotspots') {
      const top = nodes
        .map((n, i) => ({ n, i }))
        .filter(({ n }) => !n.isTest)
        .sort((a, b) => b.n.risk - a.n.risk)
        .slice(0, 40);
      if (!top.length) rows.push('<div class="empty">No data</div>');
      for (const { n, i } of top) {
        rows.push(
          `<div class="row" data-i="${i}"><span class="dot" style="background:${colorFor(n)}"></span>` +
            `<span class="label"><span class="fname">${baseName(n.path)}</span><span class="fdir">${dirName(n.path)}</span></span>` +
            `<span class="val">${n.churn || 0}×</span></div>`,
        );
      }
    } else if (listTab === 'cycles') {
      if (!D.cycles.length) rows.push('<div class="empty">No import cycles 🎉</div>');
      D.cycles.slice(0, 25).forEach((cycle, idx) => {
        rows.push(`<div class="row" data-cycle="${idx}"><span class="dot" style="background:#ef4444"></span>` +
          `<span class="label"><span class="fname">${cycle.map(baseName).slice(0, 3).join(' → ')}</span>` +
          `<span class="fdir">${cycle.length} files in cycle</span></span><span class="val">${cycle.length}</span></div>`);
      });
    } else if (listTab === 'orphans') {
      const orphans = nodes
        .map((n, i) => ({ n, i }))
        .filter(({ n }) => n.deadCandidate)
        .sort((a, b) => b.n.loc - a.n.loc)
        .slice(0, 40);
      if (!orphans.length) rows.push('<div class="empty">Nothing unreferenced</div>');
      for (const { n, i } of orphans) {
        rows.push(
          `<div class="row" data-i="${i}"><span class="dot" style="background:#64748b"></span>` +
            `<span class="label"><span class="fname">${baseName(n.path)}</span><span class="fdir">${dirName(n.path)}</span></span>` +
            `<span class="val">${fmt(n.loc)}</span></div>`,
        );
      }
    } else {
      for (const d of D.dirs.slice(0, 40)) {
        rows.push(
          `<div class="row" data-dir="${d.path}"><span class="dot" style="background:${PALETTE.dir[d.path] || '#64748b'}"></span>` +
            `<span class="label"><span class="fname">${d.path}</span><span class="fdir">${d.loc} lines</span></span>` +
            `<span class="val">${d.files}</span></div>`,
        );
      }
    }
    listEl.innerHTML = rows.join('');
    for (const el of listEl.querySelectorAll('[data-i]')) {
      el.onclick = () => select(Number(el.dataset.i), true);
    }
    for (const el of listEl.querySelectorAll('[data-cycle]')) {
      el.onclick = () => {
        const cycle = D.cycles[Number(el.dataset.cycle)];
        const idx = nodes.findIndex((n) => n.path === cycle[0]);
        if (idx >= 0) select(idx, true);
      };
    }
    for (const el of listEl.querySelectorAll('[data-dir]')) {
      el.onclick = () => {
        const members = nodes.map((n, i) => ({ n, i })).filter(({ n }) => n.dir === el.dataset.dir);
        if (!members.length) return;
        const cx = members.reduce((s, m) => s + m.n.x, 0) / members.length;
        const cy = members.reduce((s, m) => s + m.n.y, 0) / members.length;
        view.k = Math.min(2.2, view.k * 1.8);
        view.x = W / 2 - cx * view.k;
        view.y = H / 2 - cy * view.k;
        draw();
      };
    }
  }

  // ---------- events ----------
  let panning = false;
  let dragging = -1;
  let last = { x: 0, y: 0 };

  canvas.addEventListener('mousedown', (e) => {
    const rect = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const i = nodeAt(mx, my);
    if (i >= 0) {
      dragging = i;
      select(i, false);
    } else {
      panning = true;
      canvas.classList.add('dragging');
    }
    last = { x: mx, y: my };
  });

  window.addEventListener('mouseup', () => {
    panning = false;
    dragging = -1;
    canvas.classList.remove('dragging');
  });

  canvas.addEventListener('mousemove', (e) => {
    const rect = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;

    if (panning) {
      view.x += mx - last.x;
      view.y += my - last.y;
      last = { x: mx, y: my };
      draw();
      return;
    }
    if (dragging >= 0) {
      const n = nodes[dragging];
      n.x = (mx - view.x) / view.k;
      n.y = (my - view.y) / view.k;
      n.vx = 0;
      n.vy = 0;
      draw();
      return;
    }

    const i = nodeAt(mx, my);
    if (i !== hovered) {
      hovered = i;
      draw();
    }
    if (i >= 0) {
      const n = nodes[i];
      tip.classList.add('on');
      tip.innerHTML = `<div class="t-path">${n.path}</div><div class="t-meta">${D.langLabel[n.lang] || n.lang} · ${fmt(n.loc)} lines · ${n.inDegree} importers · ${n.churn || 0} commits</div>`;
      tip.style.left = `${Math.min(W - 300, mx + 14)}px`;
      tip.style.top = `${my + 16}px`;
    } else {
      tip.classList.remove('on');
    }
    last = { x: mx, y: my };
  });

  canvas.addEventListener('mouseleave', () => tip.classList.remove('on'));

  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const rect = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
    const k2 = Math.max(0.05, Math.min(6, view.k * factor));
    view.x = mx - ((mx - view.x) / view.k) * k2;
    view.y = my - ((my - view.y) / view.k) * k2;
    view.k = k2;
    draw();
  }, { passive: false });

  document.getElementById('search').addEventListener('input', (e) => {
    searchTerm = e.target.value.trim().toLowerCase();
    draw();
    renderList();
  });
  document.getElementById('search').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || !searchTerm) return;
    const idx = nodes.findIndex((n) => n.path.toLowerCase().includes(searchTerm));
    if (idx >= 0) select(idx, true);
  });

  for (const btn of document.querySelectorAll('[data-mode]')) {
    btn.onclick = () => {
      mode = btn.dataset.mode;
      for (const b of document.querySelectorAll('[data-mode]')) b.classList.toggle('on', b === btn);
      renderLegend();
      renderList();
      draw();
    };
  }
  for (const btn of document.querySelectorAll('[data-tab]')) {
    btn.onclick = () => {
      listTab = btn.dataset.tab;
      for (const b of document.querySelectorAll('[data-tab]')) b.classList.toggle('on', b === btn);
      renderList();
    };
  }
  document.getElementById('fit').onclick = () => { fit(); draw(); };
  document.getElementById('tests').onclick = (e) => {
    showTests = !showTests;
    e.target.classList.toggle('on', showTests);
    e.target.textContent = showTests ? 'tests on' : 'tests off';
    draw();
  };

  function renderLegend() {
    if (mode === 'risk') {
      legendEl.innerHTML = [
        ['#ef4444', 'high risk'],
        ['#f59e0b', 'watch'],
        ['#4f9cf9', 'moderate'],
        ['#3f4a5c', 'low'],
      ]
        .map(([c, l]) => `<span class="item"><span class="sw" style="background:${c}"></span>${l}</span>`)
        .join('');
      return;
    }
    const entries = mode === 'dir'
      ? D.dirs.slice(0, 10).map((d) => [PALETTE.dir[d.path] || '#64748b', d.path])
      : D.stats.languages.slice(0, 10).map((l) => [PALETTE.lang[l.lang] || '#64748b', l.label]);
    legendEl.innerHTML = entries
      .map(([c, l]) => `<span class="item"><span class="sw" style="background:${c}"></span>${l}</span>`)
      .join('');
  }

  window.addEventListener('resize', () => { measure(); draw(); });
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      selected = -1;
      detail.classList.remove('show');
      draw();
    }
    if (e.key === '/' && document.activeElement.id !== 'search') {
      e.preventDefault();
      document.getElementById('search').focus();
    }
  });

  renderList();
  renderLegend();
  measure();
  placeAnchors();
  scatter();
  settle(520);
  stretchToCanvas();
  fit();
  draw();
})();
