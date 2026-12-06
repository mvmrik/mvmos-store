const { render, on } = window.RacelandiaUI;
// Racelandia - the circuit designer.
//
// The player draws the outline of the own circuit as control points; the server turns them
// into the track, checks it and prices it (POST /track/quote), and a build is only paid for once the
// simulator has driven it. Nothing here decides what is allowed: the page only draws what the server answers.

// every circuit starts as a plain loop: there is always some track, and the player reshapes it by hand
const START = [[0, 0], [750, 0], [1350, 0], [1680, 270], [1680, 690], [1350, 960], [750, 960], [0, 960], [-330, 690], [-330, 270]];
const MIN_POINTS = 4, MAX_POINTS = 40;
const SEATS = ['seated', 'free', 'vip'];

const STAND_COLOR = { seated: '#3281b6', free: '#5d9c65', vip: '#b78238' };
const STAND_MIN_M = 12;
// What a real circuit can hold: the highest stand a track builds has about fifty rows, a standing bank is a few dozen metres deep, a VIP building a few floors (keep in sync with grandstands.py)
const ROW_MAX = { seated: 50, free: 40, vip: 4 };
const rowsOk = (kind, rows) => Math.max(1, Math.min(ROW_MAX[kind], Math.floor(rows) || 1));
const dims = (kind, length, rows) => {
  const depth = rows * ({ seated: .85, free: 1, vip: 4 }[kind]) + (kind === 'seated' ? 3 : 0);
  const capacity = kind === 'seated' ? Math.floor(length / .5) * rows : kind === 'free' ? Math.floor(length * depth * 2) : Math.floor(length / 2) * rows;
  return { depth, capacity };
};
// A stand hangs on the track: this is the same ribbon the server checks (grandstands.py), drawn at once while the player drags.
function trackFrame(pts) {
  const n = pts.length, cum = [0];
  for (let i = 0; i < n; i++) { const a = pts[i], b = pts[(i + 1) % n]; cum.push(cum[i] + Math.hypot(b[0] - a[0], b[1] - a[1])); }
  let area = 0;
  for (let i = 0; i < n; i++) { const a = pts[i], b = pts[(i + 1) % n]; area += a[0] * b[1] - b[0] * a[1]; }
  const tan = pts.map((_, i) => { const a = pts[(i - 1 + n) % n], b = pts[(i + 1) % n], d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / d, (b[1] - a[1]) / d]; });
  return { pts, n, cum, total: cum[n], ccw: area > 0, tan };
}
function indexOf(fr, t) {
  const want = t * fr.total; let lo = 0, hi = fr.n;
  while (lo < hi) { const m = (lo + hi) >> 1; if (fr.cum[m] < want) lo = m + 1; else hi = m; }
  return lo;
}
function normalOf(fr, i, side) {
  const [tx, ty] = fr.tan[i % fr.n], left = [-ty, tx], inside = fr.ccw ? left : [-left[0], -left[1]];
  return side === 'in' ? inside : [-inside[0], -inside[1]];
}
function ribbon(fr, s, width) {
  const road = width / 2 + 18 + 3, i0 = indexOf(fr, s.t0), i1 = indexOf(fr, s.t1);
  const length = fr.cum[i1] - fr.cum[i0], d = dims(s.kind, length, s.rows);
  const inner = [], outer = [];
  for (let j = i0; j <= i1; j++) {
    const p = fr.pts[j % fr.n], [nx, ny] = normalOf(fr, j, s.side);
    inner.push([p[0] + nx * road, p[1] + ny * road]); outer.push([p[0] + nx * (road + d.depth), p[1] + ny * (road + d.depth)]);
  }
  return { inner, outer, length, depth: d.depth, capacity: d.capacity };
}

export function openBuilder(o) {
  const { host, G, api, t: _t, esc, money, onDone, onCancel } = o;
  const rules = G.track_rules;
  const own = G.own;
  const rebuilding = true;     // the circuit and its stands are always edited together; what you already have is only credited
  let ctrl = (own ? own.ctrl : START).map(p => p.slice()), width = rules.widths.includes(own?.width) ? own.width : rules.widths[0];
  let stands = own && own.stands ? own.stands.map(s => ({ id: s.id, kind: s.kind, side: s.side, t0: s.t0, t1: s.t1, rows: rowsOk(s.kind, s.rows) })) : [];
  const centre = [0, 1].map(axis => {
    const values = ctrl.map(point => point[axis]);
    return (Math.min(...values) + Math.max(...values)) / 2;
  });
  let selected = null, mode = 'shape', sdrag = null, frame0 = null, vc = centre, pan = null, detail = false, savedView = null, selPt = -1;
  let name = own ? own.name : _t('ap_tb_name_def');
  let place = own ? { lat: own.lat, lon: own.lon, label: '' } : null;
  const snapshot = () => JSON.stringify([ctrl, width, stands, name, place && [place.lat, place.lon]]);
  const start = own && !rules.widths.includes(own.width) ? null : snapshot();
  let locked = false;
  let quote = null, drive = null, driveTimer = 0, driveSeq = 0, quoteTimer = 0, quoteSeq = 0, building = false, message = '', places = null, zoom = 1, drag = -1, destroyed = false;
  const fmtKm = m => (m / 1000).toFixed(2) + ' km';

  const errText = code => _t(({ budget: 'ap_no_budget', busy: 'ap_active_run_hint' })[code] || (String(code).startsWith('stand_') ? 'ap_venue_err_' + code : 'ap_tb_err_' + code));

  render(host, `<div class="ap-garage ap-tb">
    <div class="ap-col"><div class="ap-card"><div class="ap-bar"><h2>${esc(_t('ap_tb_title'))}</h2><button class="ap-btn ap-sm ap-ghost" data-tb="cancel">${esc(_t('ap_tb_cancel'))}</button></div>
      <p class="ap-hint" role="status" data-tb="lock" hidden>${esc(_t('ap_tb_err_hosting_weekend'))}</p>
      <div class="ap-tb-stage" data-tb="stage"><canvas class="ap-tb-canvas" data-tb="canvas"></canvas><div class="ap-tb-overlay" data-tb="overlay"></div></div>
      <div class="ap-tb-tools" data-tb="tools"></div></div></div>
    <div class="ap-col" data-tb="side"></div></div>`);
  const $ = k => host.querySelector(`[data-tb="${k}"]`);
  const canvas = $('canvas'), g = canvas.getContext('2d');
  function setLocked(value) {
    if (value === locked) return;
    locked = value;
    $('lock').hidden = !locked;
    $('stage').inert = $('tools').inert = $('side').inert = locked;
    if (!locked) changed();
    else paintSide();
  }

  // the world is metres; the window shows a fixed area around the middle of the drawing
  function frame() {
    const W = canvas.clientWidth || 600, H = canvas.clientHeight || 400, dpr = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) { canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr); }
    return { W, H, dpr, s: W / (2600 / zoom), cx: vc[0], cy: vc[1] };
  }
  const toScreen = (f, p) => [f.W / 2 + (p[0] - f.cx) * f.s, f.H / 2 - (p[1] - f.cy) * f.s];
  const toWorld = (f, x, y) => [Math.round((x - f.W / 2) / f.s + f.cx), Math.round(-(y - f.H / 2) / f.s + f.cy)];

  // the track the stands hang on: the last good one the server answered, or the one already built
  const livePoints = () => (quote && quote.points && quote.points.length > 2 ? quote.points : own && own.points) || [];
  const frameFor = () => { const pts = livePoints(); if (pts.length < 8) return null; if (!frame0 || frame0.pts !== pts) frame0 = trackFrame(pts); return frame0; };
  const standGeo = s => { const fr = frameFor(); return fr ? ribbon(fr, s, width) : null; };
  const poly = (g, pts) => { g.beginPath(); pts.forEach((p, i) => { const [x, y] = toScreen(frame(), p); i ? g.lineTo(x, y) : g.moveTo(x, y); }); };

  function draw() {
    if (destroyed) return;
    const f = frame(); g.setTransform(f.dpr, 0, 0, f.dpr, 0, 0);
    const cs = getComputedStyle(host), fg = cs.getPropertyValue('--fg').trim() || '#ccc', accent = cs.getPropertyValue('--accent').trim() || '#4a8';
    g.clearRect(0, 0, f.W, f.H);
    g.fillStyle = 'rgba(80,140,80,.14)'; g.fillRect(0, 0, f.W, f.H);
    // grid every 100 m, stronger every 500 m
    g.lineWidth = 1;
    const x0 = f.cx - f.W / 2 / f.s, x1 = f.cx + f.W / 2 / f.s, y0 = f.cy - f.H / 2 / f.s, y1 = f.cy + f.H / 2 / f.s;
    for (let x = Math.ceil(x0 / 100) * 100; x <= x1; x += 100) { g.strokeStyle = x % 500 ? 'rgba(128,128,128,.12)' : 'rgba(128,128,128,.3)'; const [sx] = toScreen(f, [x, 0]); g.beginPath(); g.moveTo(sx, 0); g.lineTo(sx, f.H); g.stroke(); }
    for (let y = Math.ceil(y0 / 100) * 100; y <= y1; y += 100) { g.strokeStyle = y % 500 ? 'rgba(128,128,128,.12)' : 'rgba(128,128,128,.3)'; const [, sy] = toScreen(f, [0, y]); g.beginPath(); g.moveTo(0, sy); g.lineTo(f.W, sy); g.stroke(); }
    const pts = quote && quote.points && quote.points.length > 2 ? quote.points : (own && own.points);
    if (pts && pts.length > 2) {
      if (quote && quote.pit) { poly(g, quote.pit); g.closePath(); g.fillStyle = 'rgba(173,125,40,.18)'; g.fill(); g.strokeStyle = 'rgba(173,125,40,.6)'; g.lineWidth = 1; g.setLineDash([5, 4]); g.stroke(); g.setLineDash([]); }
      const road = Math.max(5, width * f.s);
      g.lineJoin = 'round'; g.lineCap = 'round';
      g.strokeStyle = quote && !quote.ok && quote.error && !String(quote.error).startsWith('stand_') ? 'rgba(220,80,80,.85)' : 'rgba(138,146,160,.95)'; g.lineWidth = road;
      g.beginPath(); pts.forEach((p, i) => { const [x, y] = toScreen(f, p); i ? g.lineTo(x, y) : g.moveTo(x, y); }); g.closePath(); g.stroke();
      g.strokeStyle = 'rgba(255,255,255,.55)'; g.lineWidth = Math.max(1, road * 0.08); g.setLineDash([road * 1.2, road * 1.2]);
      g.beginPath(); pts.forEach((p, i) => { const [x, y] = toScreen(f, p); i ? g.lineTo(x, y) : g.moveTo(x, y); }); g.closePath(); g.stroke(); g.setLineDash([]);
    }
    for (const s of stands) {
      const geo = standGeo(s); if (!geo) continue;
      const sel = s.id === selected, bad = sel && quote && !quote.ok && String(quote.error || '').startsWith('stand_');
      poly(g, geo.inner.concat(geo.outer.slice().reverse())); g.closePath();
      g.fillStyle = STAND_COLOR[s.kind] + (sel ? 'dd' : 'a0'); g.fill();
      g.strokeStyle = bad ? '#ff4d4d' : sel ? '#fff' : STAND_COLOR[s.kind]; g.lineWidth = sel ? 3 : 1.2; g.stroke();
      if (sel && detail) detailArt(g, f, s, geo);
      else if (s.kind === 'seated') {
        g.strokeStyle = 'rgba(255,255,255,.35)'; g.lineWidth = 1;
        const k = Math.min(s.rows, 8);
        for (let r = 1; r < k; r++) { g.beginPath(); geo.inner.forEach((p, i) => { const q = geo.outer[i], [x, y] = toScreen(f, [p[0] + (q[0] - p[0]) * r / k, p[1] + (q[1] - p[1]) * r / k]); i ? g.lineTo(x, y) : g.moveTo(x, y); }); g.stroke(); }
      }
      if (sel && mode === 'stands' && !detail) {
        for (const end of [0, 1]) {
          const a = geo.inner[end ? geo.inner.length - 1 : 0], b = geo.outer[end ? geo.outer.length - 1 : 0], [x, y] = toScreen(f, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
          g.fillStyle = '#fff'; g.strokeStyle = '#222'; g.lineWidth = 2; g.beginPath(); g.arc(x, y, 9, 0, 7); g.fill(); g.stroke();
        }
      }
    }
    if (mode === 'shape') {
      g.strokeStyle = fg; g.globalAlpha = .35; g.lineWidth = 1; g.setLineDash([4, 4]); g.beginPath();
      ctrl.forEach((p, i) => { const [x, y] = toScreen(f, p); i ? g.lineTo(x, y) : g.moveTo(x, y); }); if (ctrl.length > 2) g.closePath(); g.stroke(); g.setLineDash([]); g.globalAlpha = 1;
      ctrl.forEach((p, i) => { const [x, y] = toScreen(f, p); g.fillStyle = i === 0 ? '#ffd23f' : accent; g.beginPath(); g.arc(x, y, i === selPt || i === drag ? 10 : 7, 0, 7); g.fill(); g.strokeStyle = i === selPt ? '#ff4d4d' : '#fff'; g.lineWidth = 2; g.stroke(); });
    }
    if (drive && drive.at) {
      const [x, y] = toScreen(f, drive.at);
      g.strokeStyle = '#ff4d4d'; g.lineWidth = 3; g.beginPath(); g.arc(x, y, Math.max(16, 30 * f.s * 4), 0, 7); g.stroke();
      g.fillStyle = '#ff4d4d'; g.beginPath(); g.arc(x, y, 4, 0, 7); g.fill();
    }
    // scale bar
    const bar = 500 * f.s; g.fillStyle = fg; g.fillRect(12, f.H - 16, bar, 3); g.font = '11px sans-serif'; g.fillText('500 m', 12, f.H - 22);
  }

  // the stand as it will look, big enough to see its rows
  function detailArt(g, f, s, geo) {
    const n = geo.inner.length, lerp = (i, u) => { const a = geo.inner[i], b = geo.outer[i]; return toScreen(f, [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u]); };
    const per = Math.max(.01, geo.length / n);
    g.save(); g.lineWidth = 1;
    if (s.kind === 'seated') {
      const k = Math.min(s.rows, 60);
      for (let r = 0; r <= k; r++) { g.strokeStyle = r === 0 || r === k ? 'rgba(255,255,255,.9)' : 'rgba(255,255,255,.5)'; g.beginPath(); for (let i = 0; i < n; i++) { const [x, y] = lerp(i, r / k); i ? g.lineTo(x, y) : g.moveTo(x, y); } g.stroke(); }
      g.strokeStyle = 'rgba(255,255,255,.35)';
      for (let i = 0; i < n; i += Math.max(1, Math.round(1.5 / per))) { g.beginPath(); const [x0, y0] = lerp(i, 0), [x1, y1] = lerp(i, 1); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke(); }
    } else if (s.kind === 'free') {
      g.fillStyle = 'rgba(255,255,255,.55)';
      for (let i = 0; i < n; i += 2) for (let r = .5; r < s.rows; r += 2) { const [x, y] = lerp(i, Math.min(1, r / s.rows)); g.beginPath(); g.arc(x, y, 2, 0, 7); g.fill(); }
    } else {
      const k = Math.max(1, s.rows);
      for (let r = 0; r <= k; r++) { g.strokeStyle = 'rgba(255,255,255,.8)'; g.beginPath(); for (let i = 0; i < n; i++) { const [x, y] = lerp(i, r / k); i ? g.lineTo(x, y) : g.moveTo(x, y); } g.stroke(); }
      g.strokeStyle = 'rgba(255,255,255,.6)';
      for (let i = 0; i < n; i += Math.max(1, Math.round(2 / per))) { const [x0, y0] = lerp(i, 0), [x1, y1] = lerp(i, 1); g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke(); }
    }
    g.restore();
  }
  function paintOverlay() {
    const el = $('overlay'), s = stands.find(v => v.id === selected), geo = s && standGeo(s);
    const bad = quote && !quote.ok && String(quote.error || '').startsWith('stand_') ? `<div class="ap-tb-banner">${esc(errText(quote.error))}</div>` : '';
    if (mode !== 'stands') {
      render(el, selPt >= 0 && selPt < ctrl.length ? `<div class="ap-tb-bar"><button class="ap-btn ap-sm" data-act="delpt" ${ctrl.length <= MIN_POINTS ? 'disabled' : ''}>${esc(_t('ap_tb_point_remove'))}</button></div>${ctrl.length <= MIN_POINTS ? `<div class="ap-tb-chip ap-tb-info">${esc(_t('ap_tb_point_min', { n: MIN_POINTS }))}</div>` : ''}` : '');
      return;
    }
    const cap = geo ? esc(_t('ap_venue_capacity', { n: geo.capacity.toLocaleString(), w: Math.round(geo.length).toLocaleString(), d: (Math.round(geo.depth * 10) / 10).toLocaleString() })) : '';
    if (detail && s && geo) {
      render(el, `<div class="ap-tb-bar">${['seated', 'free', 'vip'].map(k => `<button class="ap-btn ap-sm ${k === s.kind ? '' : 'ap-ghost'}" data-act="kind" data-kind="${k}">${esc(_t('ap_tb_' + k))}</button>`).join('')}
        <span class="ap-tb-grp"><button class="ap-btn ap-sm ap-ghost" data-act="rows-" aria-label="−">−</button><b class="ap-tb-chip">${s.rows} / ${ROW_MAX[s.kind]} ${esc(_t(s.kind === 'free' ? 'ap_venue_depth' : 'ap_venue_rows'))}</b><button class="ap-btn ap-sm ap-ghost" data-act="rows+" aria-label="+">+</button></span>
        <button class="ap-btn ap-sm ap-ghost" data-act="remove" title="${esc(_t('ap_venue_remove'))}" aria-label="${esc(_t('ap_venue_remove'))}">🗑</button><button class="ap-btn ap-sm" data-act="done">${esc(_t('ap_tb_done'))}</button></div>
        <div class="ap-tb-chip ap-tb-info">${cap}</div>${bad}`);
      return;
    }
    render(el, `${s && geo ? `<div class="ap-tb-bar"><button class="ap-btn ap-sm" data-act="details">${esc(_t('ap_tb_details'))}</button></div>` : `<div class="ap-tb-chip ap-tb-info">${esc(_t('ap_tb_stand_tap'))}</div>`}
      ${s && geo ? `<div class="ap-tb-chip ap-tb-info">${esc(_t('ap_tb_' + s.kind))} · ${cap}</div>` : ''}${bad}`);
  }
  on($('overlay'), 'click', e => {
    const b = e.target.closest('[data-act]'); if (!b || building) return;
    const s = stands.find(v => v.id === selected), a = b.dataset.act;
    if (a === 'delpt') { if (selPt >= 0 && ctrl.length > MIN_POINTS) { ctrl.splice(selPt, 1); selPt = -1; changed(); draw(); } }
    else if (a === 'details' && s) enterDetail();
    else if (a === 'done') leaveDetail();
    else if (a === 'remove' && s) { if (detail) leaveDetail(); stands = stands.filter(v => v !== s); selected = null; changed(); draw(); paintOverlay(); }
    else if (a === 'kind' && s) { s.kind = b.dataset.kind; s.rows = rowsOk(s.kind, s.rows); changed(); draw(); paintOverlay(); }
    else if ((a === 'rows+' || a === 'rows-') && s) { s.rows = rowsOk(s.kind, s.rows + (a === 'rows+' ? 1 : -1)); changed(); draw(); paintOverlay(); }
  });
  function enterDetail() {
    const s = stands.find(v => v.id === selected), geo = s && standGeo(s); if (!geo) return;
    savedView = { zoom, vc: vc.slice() }; detail = true;
    zoom = Math.max(.6, Math.min(40, 0.6 * 2600 / Math.max(30, geo.length)));
    const a = geo.inner[geo.inner.length >> 1], b = geo.outer[geo.outer.length >> 1]; vc = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    paintOverlay(); paintSide(true); draw();
  }
  function leaveDetail() {
    detail = false; if (savedView) { zoom = savedView.zoom; vc = savedView.vc; savedView = null; }
    paintOverlay(); paintSide(true); draw();
  }
  // what the player drags in the detail view is the far edge of the stand: its distance from the track is the number of rows
  function rowsFromPointer(w) {
    const s = stands.find(v => v.id === selected), fr = frameFor(); if (!s || !fr) return;
    const i = indexOf(fr, (s.t0 + s.t1) / 2) % fr.n, p = fr.pts[i], [nx, ny] = normalOf(fr, i, s.side);
    const depth = (w[0] - p[0]) * nx + (w[1] - p[1]) * ny - (width / 2 + 18 + 3);
    const per = { seated: .85, free: 1, vip: 4 }[s.kind], rows = rowsOk(s.kind, Math.round((depth - (s.kind === 'seated' ? 3 : 0)) / per));
    if (rows !== s.rows) { s.rows = rows; changed(true); draw(); paintOverlay(); }
  }

  function hit(f, x, y) {
    for (let i = ctrl.length - 1; i >= 0; i--) { const [sx, sy] = toScreen(f, ctrl[i]); if (Math.hypot(sx - x, sy - y) <= 14) return i; }
    return -1;
  }
  function insertAt(p) {
    if (ctrl.length < 3) { ctrl.push(p); return ctrl.length - 1; }
    let best = 1e18, at = ctrl.length;
    for (let i = 0; i < ctrl.length; i++) {
      const a = ctrl[i], b = ctrl[(i + 1) % ctrl.length], dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy || 1;
      const u = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2));
      const d = Math.hypot(p[0] - (a[0] + dx * u), p[1] - (a[1] + dy * u));
      if (d < best) { best = d; at = i + 1; }
    }
    ctrl.splice(at, 0, p); return at;
  }
  // the stretch of the lap nearest to a point of the map, and which side of the track the point is on
  function along(w) {
    const fr = frameFor(); if (!fr) return null;
    let bi = 0, bd = 1e18;
    for (let i = 0; i < fr.n; i++) { const d = (fr.pts[i][0] - w[0]) ** 2 + (fr.pts[i][1] - w[1]) ** 2; if (d < bd) { bd = d; bi = i; } }
    const [nx, ny] = normalOf(fr, bi, 'in');
    return { t: fr.cum[bi] / fr.total, side: (w[0] - fr.pts[bi][0]) * nx + (w[1] - fr.pts[bi][1]) * ny > 0 ? 'in' : 'out', fr };
  }
  const inside = (pt, ring) => { let c = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const a = ring[i], b = ring[j]; if ((a[1] > pt[1]) !== (b[1] > pt[1]) && pt[0] < (b[0] - a[0]) * (pt[1] - a[1]) / (b[1] - a[1]) + a[0]) c = !c; } return c; };
  function standAt(f, x, y) {
    const w = toWorld(f, x, y);
    for (let i = stands.length - 1; i >= 0; i--) {
      const geo = standGeo(stands[i]); if (!geo) continue;
      const slack = 10 / f.s, ring = geo.inner.concat(geo.outer.slice().reverse());
      if (inside(w, ring)) return stands[i];
      if (ring.some(p => Math.hypot(p[0] - w[0], p[1] - w[1]) < slack)) return stands[i];
    }
    return null;
  }
  function handleAt(f, x, y) {
    const s = stands.find(v => v.id === selected), geo = s && standGeo(s); if (!geo) return -1;
    for (const end of [0, 1]) {
      const a = geo.inner[end ? geo.inner.length - 1 : 0], b = geo.outer[end ? geo.outer.length - 1 : 0], [sx, sy] = toScreen(f, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
      if (Math.hypot(sx - x, sy - y) <= 20) return end;
    }
    return -1;
  }
  // pointer in the canvas's own CSS pixels: the page may be scaled (zoom, fullscreen), so the box on screen and clientWidth can differ
  const point = e => {
    const r = canvas.getBoundingClientRect(), bx = canvas.clientLeft, by = canvas.clientTop;
    const kx = canvas.clientWidth / Math.max(1, r.width - 2 * bx), ky = canvas.clientHeight / Math.max(1, r.height - 2 * by);
    return [(e.clientX - r.left - bx) * kx, (e.clientY - r.top - by) * ky];
  };
  on(canvas, 'pointerdown', e => {
    if (building) return;
    const f = frame(), [x, y] = point(e);
    if (mode === 'shape') {
      const i = hit(f, x, y);
      if (i >= 0) { drag = i; selPt = i; canvas.setPointerCapture(e.pointerId); paintOverlay(); }
      else if (ctrl.length < MAX_POINTS) { selPt = insertAt(toWorld(f, x, y)); changed(); }
      else if (selPt >= 0) { selPt = -1; paintOverlay(); }
    } else if (detail) {
      sdrag = { rows: true }; canvas.setPointerCapture(e.pointerId); rowsFromPointer(toWorld(f, x, y));
    } else {
      const h = handleAt(f, x, y);
      if (h >= 0) { sdrag = { end: h }; canvas.setPointerCapture(e.pointerId); }
      else {
        const s = standAt(f, x, y);
        if (s) {
          const was = selected; selected = s.id;
          const a = along(toWorld(f, x, y));
          if (a) { sdrag = { body: true, off: a.t - (s.t0 + s.t1) / 2 }; canvas.setPointerCapture(e.pointerId); }
          if (was !== selected) { paintSide(true); paintOverlay(); }
        } else pan = { x, y, cx: vc[0], cy: vc[1], moved: false, w: toWorld(f, x, y) };
      }
      if (pan) canvas.setPointerCapture(e.pointerId);
    }
    draw();
  });
  on(canvas, 'pointermove', e => {
    const f = frame(), [x, y] = point(e);
    if (mode === 'shape') { if (drag < 0) return; ctrl[drag] = toWorld(f, x, y); draw(); changed(true); return; }
    if (pan) {
      if (Math.hypot(x - pan.x, y - pan.y) > 4) pan.moved = true;
      vc = [pan.cx - (x - pan.x) / f.s, pan.cy + (y - pan.y) / f.s]; draw(); return;
    }
    if (!sdrag) return;
    if (sdrag.rows) { rowsFromPointer(toWorld(f, x, y)); return; }
    const s = stands.find(v => v.id === selected), a = along(toWorld(f, x, y)); if (!s || !a) return;
    const min = STAND_MIN_M / a.fr.total, others = side => stands.filter(v => v !== s && v.side === side);
    if (sdrag.body) {
      // a stand never goes over another one on the same side: it stops at the neighbour and does not jump over it
      const len = s.t1 - s.t0, half = len / 2, want = Math.max(half, Math.min(1 - half, a.t - sdrag.off)), os = others(a.side);
      if (os.some(v => want - half < v.t1 && v.t0 < want + half)) {
        const lo = Math.max(0, ...os.filter(v => v.t1 <= want).map(v => v.t1)), hi = Math.min(1, ...os.filter(v => v.t0 >= want).map(v => v.t0));
        if (os.some(v => v.t0 < want && want < v.t1) || hi - lo < len) return;
        const c = Math.max(lo + half, Math.min(hi - half, want)); s.t0 = c - half; s.t1 = c + half; s.side = a.side;
      } else { s.t0 = want - half; s.t1 = want + half; s.side = a.side; }
    } else {
      const os = others(s.side);
      if (sdrag.end === 0) { const lo = Math.max(0, ...os.filter(v => v.t1 <= s.t0 + 1e-9).map(v => v.t1)); s.t0 = Math.max(lo, Math.min(s.t1 - min, a.t)); }
      else { const hi = Math.min(1, ...os.filter(v => v.t0 >= s.t1 - 1e-9).map(v => v.t0)); s.t1 = Math.min(hi, Math.max(s.t0 + min, a.t)); }
    }
    draw(); changed(true);
  });
  const release = () => { if (pan) { if (!pan.moved) { if (selected) { selected = null; paintSide(true); paintOverlay(); } else addStandAt(pan.w); } pan = null; draw(); } if (drag >= 0) { drag = -1; changed(); } if (sdrag) { sdrag = null; changed(); paintSide(true); paintOverlay(); } };
  on(canvas, 'pointerup', release); on(canvas, 'pointercancel', release);
  const resizeObs = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => draw()) : null;
  resizeObs && resizeObs.observe(canvas);

  function changed(soft) {
    message = '';
    drive = null; driveSeq++; clearTimeout(driveTimer);
    clearTimeout(quoteTimer);
    quoteTimer = setTimeout(askQuote, soft ? 400 : 120);
    if (!soft) paintSide(true);
    paintOverlay();
  }
  async function askQuote() {
    if (locked) return;
    const seq = ++quoteSeq;
    if (ctrl.length < 4) { quote = { ok: false, error: 'shape', points: [] }; paintSide(true); draw(); return; }
    const r = await api('/track/quote', { ctrl, width, stands: stands.map(({ id, kind, side, t0, t1, rows }) => ({ id, kind, side, t0, t1, rows })) });
    if (seq !== quoteSeq || destroyed) return;
    if (r.d?.error === 'hosting_weekend') { setLocked(true); return; }
    if (locked) return;
    quote = r.ok ? r.d : { ok: false, error: 'shape' };
    drive = quote.ok ? 'checking' : null;
    paintSide(true); paintOverlay(); draw();
    if (quote.ok) driveTimer = setTimeout(() => verify(seq), 700);
  }
  // the quote only checks the shape; the car itself must also be able to get round: a test drive shows where it cannot
  async function verify(seq) {
    if (locked) return;
    const mine = ++driveSeq;
    const r = await api('/track/verify', { ctrl, width });
    if (destroyed || mine !== driveSeq || seq !== quoteSeq) return;
    if (r.d?.error === 'hosting_weekend') { setLocked(true); return; }
    if (locked) return;
    drive = r.ok ? r.d : { ok: true };
    paintSide(true); draw();
  }

  function centreOnStand() {
    const s = mode === 'stands' && stands.find(v => v.id === selected), geo = s && standGeo(s);
    if (geo) { const a = geo.inner[geo.inner.length >> 1], b = geo.outer[geo.outer.length >> 1]; vc = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; }
  }
  function setMode(next) { if (detail) leaveDetail(); mode = next; sdrag = null; drag = -1; selPt = -1; paintTools(); paintOverlay(); paintSide(); draw(); }
  // a tap on the map beside the track puts a small stand there; it is then sized and changed in place
  function addStandAt(w) {
    const a = along(w); if (!a) return;
    const fr = a.fr, near = fr.pts.some(p => (p[0] - w[0]) ** 2 + (p[1] - w[1]) ** 2 < 150 * 150);
    if (!near || stands.length >= 40) return;
    const len = 40 / fr.total, os = stands.filter(v => v.side === a.side).sort((x, y) => x.t0 - y.t0);
    // the free stretch nearest to the tap that is long enough
    const gaps = []; let from = 0;
    for (const v of os) { gaps.push([from, v.t0]); from = v.t1; } gaps.push([from, 1]);
    let best = null, bd = 1e9;
    for (const [lo, hi] of gaps) {
      if (hi - lo < len) continue;
      const c = Math.max(lo + len / 2, Math.min(hi - len / 2, a.t)), d = Math.abs(c - a.t);
      if (d < bd) { bd = d; best = c; }
    }
    if (best === null) return;
    const s = { id: 'stand-' + (globalThis.crypto?.randomUUID?.() || Math.random().toString(36).slice(2)), kind: 'seated', side: a.side, t0: best - len / 2, t1: best + len / 2, rows: 5 };
    stands.push(s); selected = s.id; paintOverlay(); changed(); draw();
  }

  function paintTools() {
    render($('tools'), `<button class="ap-btn ap-sm ${mode === 'shape' ? '' : 'ap-ghost'}" data-mode="shape">${esc(_t('ap_tb_mode_shape'))}</button>
      <button class="ap-btn ap-sm ${mode === 'stands' ? '' : 'ap-ghost'}" data-mode="stands">${esc(_t('ap_tb_stands'))}</button>
      <button class="ap-btn ap-sm ap-ghost" data-zoom="-1">−</button><button class="ap-btn ap-sm ap-ghost" data-zoom="1">+</button>`);
    host.querySelectorAll('[data-mode]').forEach(b => on(b, 'click', () => setMode(b.dataset.mode)));
    host.querySelectorAll('[data-zoom]').forEach(b => on(b, 'click', () => { zoom = Math.max(.6, Math.min(10, zoom * (b.dataset.zoom === '1' ? 1.25 : .8))); centreOnStand(); draw(); }));
  }

  const row = (k, v) => `<div><span>${esc(k)}</span><b>${v}</b></div>`;
  const checks = h => ['length', 'width', 'seated', 'vip'].map(k => {
    const text = k === 'length' ? _t('ap_tb_need_length', { n: rules.require.length / 1000 }) : k === 'width' ? _t('ap_tb_need_width', { n: rules.require.width })
      : k === 'seated' ? _t('ap_tb_need_seated', { n: rules.require.seated.toLocaleString() }) : _t('ap_tb_need_vip', { n: rules.require.vip });
    return `<div class="ap-tb-need ${h.need[k] ? 'ok' : ''}">${h.need[k] ? '✓' : '○'} ${esc(text)}</div>`;
  }).join('');

  function standCard() {
    const seatIn = ['seated', 'free', 'vip'].map(k => `<div><span>${esc(_t('ap_tb_' + k))}</span><b>${((quote && quote.seats && quote.seats[k]) || 0).toLocaleString()}</b></div>`).join('');
    return `<div class="ap-card"><h3>${esc(_t('ap_tb_stands'))}</h3><div class="ap-cond">${seatIn}</div></div>`;
  }

  function paintSide(keepFocus) {
    const side = $('side');
    const focus = keepFocus && document.activeElement && host.contains(document.activeElement) ? document.activeElement.getAttribute('data-keep') : null;
    const info = quote && quote.ok !== undefined && quote.length ? quote : (own ? { ...own, ok: true, credit: 0 } : null);
    const h = info && info.host;
    const total = quote && quote.total != null ? quote.total : 0;
    const afford = total <= G.driver.budget;
    const changedNow = snapshot() !== start;
    const stats = info ? `<div class="ap-cond">
      ${row(_t('ap_tb_length'), fmtKm(info.length || 0))}${row(_t('ap_tb_corners'), info.corners ?? '–')}${info.min_radius != null ? row(_t('ap_tb_radius'), Math.round(info.min_radius) + ' m') : ''}
      ${row(_t('ap_tb_track_cost'), money(info.cost || 0))}
      ${row(_t('ap_tb_stands_cost'), money(info.seats_cost || 0))}
      ${quote && quote.credit ? row(_t('ap_tb_credit'), '−' + money(quote.credit)) : ''}
      ${row(_t('ap_tb_total'), '<span class="' + (afford ? '' : 'ap-neg') + '">' + money(total) + '</span>')}${row(_t('ap_tb_budget'), money(G.driver.budget))}</div>` : '';
    const msg = building ? `<p class="ap-hint">${esc(_t('ap_tb_working'))}</p>` : message ? `<p class="ap-tb-err">${esc(message)}</p>` : (quote && !quote.ok ? `<p class="ap-tb-err">${esc(errText(quote.error))}</p>` : drive === 'checking' ? `<p class="ap-hint">${esc(_t('ap_tb_checking'))}</p>` : drive && drive.ok === false ? `<p class="ap-tb-err">${esc(_t('ap_tb_err_undrivable_at'))}</p>` : drive && drive.ok ? `<p class="ap-hint">✓ ${esc(_t('ap_tb_drive_ok'))}</p>` : '');
    const placeRow = `<div class="ap-card"><h3>${esc(_t('ap_tb_place'))}</h3>
      <div class="ap-tb-search"><input type="text" data-keep="q" placeholder="${esc(_t('ap_tb_place_ph'))}" maxlength="60"><button class="ap-btn ap-sm" data-tb-search>${esc(_t('ap_tb_search'))}</button></div>
      ${places ? (places.length ? places.map((p, i) => `<button class="ap-btn ap-sm ap-ghost ap-tb-place" data-pick="${i}">${esc([p.name, p.region, p.country].filter(Boolean).join(', '))}</button>`).join('') : `<p class="ap-hint">${esc(_t('ap_tb_no_results'))}</p>`) : ''}
      ${place ? `<p><b>📍 ${esc(place.label || place.lat.toFixed(2) + ', ' + place.lon.toFixed(2))}</b></p>` : ''}
      <p class="ap-hint">${esc(_t('ap_tb_place_hint'))}</p></div>`;
    const canBuild = !(locked || building || !quote || !quote.ok || drive === 'checking' || (drive && drive.ok === false) || !place || !afford || (own && !changedNow));
    render(side, `<div class="ap-card"><label class="ap-tb-field"><span>${esc(_t('ap_tb_name'))}</span><input type="text" maxlength="30" value="${esc(name)}" data-keep="name" data-tb-name></label>
        <h3>${esc(_t('ap_tb_width'))}</h3><div class="ap-tb-widths">${rules.widths.map(w => `<button class="ap-btn ap-sm ${w === width ? '' : 'ap-ghost'}" data-width="${w}">${w} m</button>`).join('')}</div>
        <p class="ap-hint">${esc(_t('ap_tb_limits', { min: (rules.min_length / 1000).toFixed(1), max: (rules.max_length / 1000).toFixed(0), r: rules.min_radius }))}</p></div>${placeRow}
      ${standCard()}
      <div class="ap-card">${stats}${msg}
        ${h ? `<h3>${esc(_t('ap_tb_host_title'))}</h3><p class="ap-hint">${esc(_t('ap_tb_host_hint'))}</p>${checks(h)}<div class="ap-cond">${row(_t('ap_tb_upkeep'), money((info && info.upkeep) || 0))}</div><p class="ap-hint"><b>${esc(_t(h.ok ? 'ap_tb_ready' : 'ap_tb_notyet'))}</b></p>` : ''}
        <div class="ap-tb-actions"><button class="ap-btn" data-tb-build ${canBuild ? '' : 'disabled'}>${esc(_t(own ? 'ap_tb_save' : 'ap_tb_build'))}</button></div></div>`);
    bindSide();
    if (focus) { const el = side.querySelector(`[data-keep="${focus}"]`); if (el) { el.focus(); if (el.setSelectionRange && el.type === 'text') try { el.setSelectionRange(el.value.length, el.value.length); } catch (_) { /* number inputs */ } } }
  }

  function bindSide() {
    const side = $('side');
    on(side.querySelector('[data-tb-name]'), 'input', e => { name = e.target.value; });
    side.querySelectorAll('[data-width]').forEach(b => on(b, 'click', () => { width = +b.dataset.width; changed(); draw(); }));
    on(side.querySelector('[data-tb-search]'), 'click', search);
    on(side.querySelector('input[data-keep="q"]'), 'keydown', e => { if (e.key === 'Enter') search(); });
    side.querySelectorAll('[data-pick]').forEach(b => on(b, 'click', () => {
      const p = places[+b.dataset.pick]; place = { lat: p.lat, lon: p.lon, label: [p.name, p.country].filter(Boolean).join(', ') }; places = null; paintSide();
    }));
    on(side.querySelector('[data-tb-build]'), 'click', build);
  }

  async function search() {
    const q = host.querySelector('input[data-keep="q"]')?.value.trim() || '';
    if (q.length < 2) return;
    const r = await api('/geocode?q=' + encodeURIComponent(q));
    if (destroyed) return;
    if (!r.ok) { message = _t('ap_tb_err_geocode'); places = null; } else { places = r.d.places || []; message = ''; }
    paintSide();
  }
  async function build() {
    if (locked || building || !quote || !quote.ok || !place) return;
    building = true; paintSide();
    const r = await api('/track/build', { ctrl, width, stands: stands.map(({ id, kind, side, t0, t1, rows }) => ({ id, kind, side, t0, t1, rows })), name: name.trim(), lat: place.lat, lon: place.lon });
    building = false;
    if (destroyed) return;
    if (r.d?.error === 'hosting_weekend') { setLocked(true); return; }
    if (!r.ok) { message = errText(r.d.error); paintSide(); return; }
    onDone(r.d);
  }

  on($('cancel'), 'click', () => onCancel());
  paintTools(); paintSide(); paintOverlay();
  requestAnimationFrame(() => { draw(); if (ctrl.length >= 4) askQuote(); });
  return { setLocked, destroy() { destroyed = true; clearTimeout(quoteTimer); clearTimeout(driveTimer); resizeObs && resizeObs.disconnect(); } };
}
