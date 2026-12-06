// Racelandia - the mini games of the team's specialists (doctor, coach, race engineer, strategist,
// meteorologist, chief mechanic, scout, manager). Each game is six short rounds; a round ends with one
// number between 0 and 1. The server turns the mean of the six into a percentage and moves the specialist's
// level by that many points, so the browser only reports what happened: {version:1, rounds:[six numbers]}.
// `opts.difficulty` makes the rounds harder as the level grows (0 at level 1, 1 at level 100).

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const FONT = 'system-ui,-apple-system,Segoe UI,sans-serif';
const W = 400, H = 300, ROUNDS = 6, FLASH = .8;
const rnd = (a, b) => a + Math.random() * (b - a);
const gauss = () => { let s = 0; for (let i = 0; i < 6; i++) s += Math.random(); return (s - 3) / .707; };
const pick = a => a[Math.floor(Math.random() * a.length)];
const shuffle = a => { const b = a.slice(); for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; };

// Every game: limit (seconds a round may take), init(d, tr) -> state, tick(s, dt) -> value|undefined,
// click(s, p) -> value|undefined, end(s) -> value when the time is up, draw(g, s, u) with the helpers u.
const GAMES = { staff_doctor: doctor(), staff_coach: coach(), staff_engineer: engineer(), staff_strategist: strategist(),
  staff_meteorologist: meteorologist(), staff_mechanic: mechanic(), staff_scout: scout(), staff_manager: manager() };

export function run(game, box, tr, done, opts = {}) {
  const G = GAMES[game];
  if (!G) throw new Error('Unknown specialist game');
  const d = Math.max(0, Number(opts.difficulty) || 0);
  box.innerHTML = '';
  const wrap = document.createElement('div'); wrap.className = 'ap-tg-wrap ap-crew-drill';
  const canvas = document.createElement('canvas'); canvas.className = 'ap-tg-canvas'; canvas.style.touchAction = 'none'; canvas.tabIndex = 0;
  canvas.setAttribute('aria-label', tr('ap_trd_' + game));
  const start = document.createElement('button'); start.className = 'ap-btn'; start.textContent = tr('ap_train');
  wrap.append(canvas, start); box.append(wrap);
  const g = canvas.getContext('2d');
  const fit = () => { const w = Math.min(wrap.clientWidth || 400, 520), dpr = Math.min(2, window.devicePixelRatio || 1); canvas.style.width = w + 'px'; canvas.style.height = w * H / W + 'px'; canvas.width = w * dpr; canvas.height = w * H / W * dpr; };
  fit(); const resize = new ResizeObserver(fit); resize.observe(wrap);
  const u = {
    text(s, x, y, size = 14, color = '#ecf2fc', align = 'center') { g.font = `600 ${size}px ${FONT}`; g.textAlign = align; g.textBaseline = 'middle'; g.fillStyle = color; g.fillText(String(s), x, y); },
    rect(x, y, w, h, color, r = 0) { g.beginPath(); if (r) g.roundRect(x, y, w, h, r); else g.rect(x, y, w, h); g.fillStyle = color; g.fill(); },
    circle(x, y, r, color) { g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fillStyle = color; g.fill(); },
    line(pts, color, width = 2) { g.beginPath(); pts.forEach((p, i) => i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])); g.strokeStyle = color; g.lineWidth = width; g.lineJoin = 'round'; g.lineCap = 'round'; g.stroke(); },
    button(x, y, w, h, label, on = false) { u.rect(x, y, w, h, on ? '#3a77c9' : '#27405f', 8); u.text(label, x + w / 2, y + h / 2, 13); },
    hit: (p, x, y, w, h) => p.x >= x && p.x <= x + w && p.y >= y && p.y <= y + h,
    tr,
  };
  let raf = 0, dead = false, started = false, finished = false, round = 0, s = null, flash = 0, flashValue = 0, flashLabel = null, previous = performance.now();
  const values = [];
  const begin = () => { s = G.init(d, tr); s.t = 0; };
  begin();
  const finishRound = v => {
    if (flash > 0 || v == null) return;
    flashValue = clamp(v, 0, 1); flashLabel = s.label || null; values.push(flashValue); flash = FLASH;
  };
  const point = e => { const r = canvas.getBoundingClientRect(); return { x: (e.clientX - r.left) * W / r.width, y: (e.clientY - r.top) * H / r.height }; };
  const active = () => started && !finished && flash <= 0 && !document.querySelector('dialog.ap-message[open]');
  const onDown = e => { if (!active()) return; e.preventDefault(); const p = point(e); finishRound(G.click?.(s, p, u)); };
  const onMove = e => { if (active()) { G.move?.(s, point(e), u); if (e.buttons & 1) G.drag?.(s, point(e), u); } };
  const onKey = e => { if (!active() || document.activeElement !== canvas || !G.key) return; if (G.key(s, e.code)) e.preventDefault(); };
  window.addEventListener('keydown', onKey);
  canvas.addEventListener('pointerdown', onDown); canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('contextmenu', e => e.preventDefault());
  start.onclick = () => { if (started) return; started = true; start.remove(); canvas.focus(); previous = performance.now(); };
  const frame = now => {
    if (dead) return;
    const dt = Math.min(.05, Math.max(0, (now - previous) / 1000)); previous = now;
    if (active()) {
      s.t += dt;
      finishRound(G.tick?.(s, dt));
      if (s.done != null) finishRound(s.done);
      if (s.t >= (s.limit || G.limit)) finishRound(G.end(s));
    } else if (flash > 0 && !finished) {
      flash -= dt;
      if (flash <= 0) {
        round++;
        if (round >= ROUNDS) { finished = true; done({ version: 1, rounds: values.slice() }); if (dead) return; }
        else begin();
      }
    }
    g.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
    u.rect(0, 0, W, H, '#111c2a');
    u.rect(20, 14, 360, 6, '#26364a', 3); u.rect(20, 14, 360 * clamp(round / ROUNDS + (s && started ? Math.min(1, s.t / (s.limit || G.limit)) / ROUNDS : 0), 0, 1), 6, '#5cbdff', 3);
    u.text(tr('ap_crew_drill_round', { n: Math.min(round + 1, ROUNDS), total: ROUNDS }), 200, 36, 13, '#bdcce0');
    if (s) G.draw(g, s, u);
    if (flash > 0) {
      u.rect(0, 52, W, H - 52, '#0d1622c0');
      u.text(flashLabel || Math.round(flashValue * 100) + '%', 200, 150, 52, flashLabel ? '#ff5a5a' : flashValue > .66 ? '#4fd18b' : flashValue > .33 ? '#f2c230' : '#ff5a5a');
      G.feedback?.(s, u);
    }
    if (!started) { u.rect(0, 52, W, H - 52, '#111c2abf'); u.text(tr('ap_tr_' + game), 200, 140, 18, '#ecf2fc'); }
    raf = requestAnimationFrame(frame);
  };
  raf = requestAnimationFrame(frame);
  return { destroy() { if (dead) return; dead = true; cancelAnimationFrame(raf); resize.disconnect(); canvas.removeEventListener('pointerdown', onDown); canvas.removeEventListener('pointermove', onMove); window.removeEventListener('keydown', onKey); } };
}

// Doctor: three vital signs drift out of their green zones; tap a bar on the side you want it to move.
function doctor() {
  const names = ['pulse', 'hydration', 'fatigue'];
  return {
    limit: 7,
    init(d) { return { zone: .14 / (1 + .9 * d), push: .13 * (1 + .4 * d), bars: names.map(() => ({ v: rnd(.35, .65), vel: rnd(-.05, .05) })), inside: 0, time: 0, drift: .22 * (1 + .7 * d) }; },
    tick(s, dt) {
      s.time += dt;
      s.bars.forEach(b => { b.vel = clamp(b.vel + gauss() * 1.1 * dt, -s.drift, s.drift); b.v = clamp(b.v + b.vel * dt, 0, 1); if (b.v <= 0 || b.v >= 1) b.vel *= -.5; if (Math.abs(b.v - .5) <= s.zone) s.inside += dt / s.bars.length; });
    },
    click(s, p) { names.forEach((n, i) => { const y = 78 + i * 62; if (p.y >= y - 8 && p.y <= y + 42) s.bars[i].v = clamp(s.bars[i].v + (p.x < 200 ? -s.push : s.push), 0, 1); }); },
    end(s) { return s.inside / Math.max(.1, s.time); },
    draw(g, s, u) {
      names.forEach((n, i) => {
        const y = 78 + i * 62, b = s.bars[i], ok = Math.abs(b.v - .5) <= s.zone;
        u.text(u.tr('ap_stg_v_' + n), 24, y - 6, 12, '#bdcce0', 'left');
        u.rect(20, y + 6, 360, 26, '#26364a', 6); u.rect(20 + 360 * (.5 - s.zone), y + 6, 360 * 2 * s.zone, 26, '#1f6b4a', 4);
        u.rect(20 + 360 * b.v - 4, y + 2, 8, 34, ok ? '#4fd18b' : '#ff5a5a', 3);
        u.text('◀', 36, y + 19, 12, '#7f97b8'); u.text('▶', 364, y + 19, 12, '#7f97b8');
      });
      u.text(u.tr('ap_stg_doctor_hint'), 200, 276, 12, '#9fb2cc');
    },
  };
}

// Coach: two lap traces; click where the driver lost time against the reference.
function coach() {
  return {
    limit: 9,
    init(d) {
      // The higher the level the noisier the traces, the shallower the real loss, the more decoy dips of
      // nearly the same size (never bigger than the real one), the tighter the click margin and the shorter the round.
      const x0 = rnd(90, 310), width = 36 / (1 + .3 * d), depth = 36 / (1 + .55 * d), tol = 70 / (1 + .8 * d);
      const noise = 3 * (1 + 1.5 * Math.min(d, 2)), decoys = d < .25 ? 0 : d < .55 ? 1 : d < .85 ? 2 : 3;
      const bumps = [{ x: x0, h: depth }];
      for (let tries = 0; bumps.length <= decoys && tries < 60; tries++) {
        const x = rnd(40, 360);
        if (bumps.every(b => Math.abs(b.x - x) > 70)) bumps.push({ x, h: depth * rnd(.35, .35 + .4 * Math.min(1, d)) });
      }
      const base = Array.from({ length: 41 }, (_, i) => 150 - 55 * Math.sin(i / 41 * Math.PI * 3) + gauss() * 2);
      const driver = base.map((v, i) => { const x = 20 + i * 9; return v + gauss() * noise + bumps.reduce((sum, b) => sum + b.h * Math.exp(-Math.pow((x - b.x) / (width / 2), 2)), 0); });
      return { base, driver, x0, tol, wait: 2.2, limit: Math.max(6, 9 - 3 * Math.min(d, 1)) };
    },
    click(s, p) { if (s.t < s.wait || p.y < 70) return; return 1 - Math.abs(p.x - s.x0) / s.tol; },
    end() { return 0; },
    draw(g, s, u) {
      const pts = a => a.map((v, i) => [20 + i * 9, 70 + v * .85]);
      u.line(pts(s.base), '#5cbdff', 2); u.line(pts(s.driver), '#ffb347', 2);
      u.text(u.tr('ap_stg_ref'), 40, 276, 12, '#5cbdff', 'left'); u.text(u.tr('ap_stg_driver'), 150, 276, 12, '#ffb347', 'left');
      u.text(u.tr(s.t < s.wait ? 'ap_stg_analysing' : 'ap_stg_coach_hint'), 200, 256, 12, '#9fb2cc');
    },
  };
}

// Race engineer: one of four gauges goes red; click it, then send the matching radio call.
function engineer() {
  const gauges = ['tyres', 'fuel', 'engine', 'brakes'];
  return {
    limit: 8,
    init(d) { return { bad: Math.floor(Math.random() * 4), at: rnd(1.6, 3), stage: 0, got: 0, window: 3.2 / (1 + .9 * d), order: shuffle(gauges), swing: [0, 0, 0, 0].map(() => rnd(0, 6)) }; },
    click(s, p) {
      if (s.t < s.at) return;
      if (s.stage === 0) {
        gauges.forEach((n, i) => { if (u_hit(p, 20 + i * 92, 60, 84, 84)) { s.pickedAt = s.t; s.picked = i; } });
        if (s.picked == null) return;
        s.stage = 1; s.gaugeOk = s.picked === s.bad; s.speed = clamp(1 - (s.pickedAt - s.at) / s.window, .35, 1);
        return;
      }
      s.order.forEach((n, i) => { if (u_hit(p, 20 + (i % 2) * 185, 176 + Math.floor(i / 2) * 50, 175, 42)) s.call = n; });
      if (s.call == null) return;
      return ((s.gaugeOk ? .5 : 0) + (s.call === gauges[s.bad] ? .5 : 0)) * s.speed;
    },
    end() { return 0; },
    draw(g, s, u) {
      gauges.forEach((n, i) => {
        const x = 20 + i * 92, bad = s.t >= s.at && i === s.bad, v = bad ? .94 : .45 + .06 * Math.sin(s.t * 2 + s.swing[i]);
        u.rect(x, 60, 84, 84, bad ? '#4a1f2a' : '#1d2c40', 10);
        const cx = x + 42, cy = 118, a = Math.PI * (1 + v * .999);
        u.line([[cx, cy], [cx + 30 * Math.cos(a), cy + 30 * Math.sin(a)]], bad ? '#ff5a5a' : '#4fd18b', 3);
        u.text(u.tr('ap_stg_g_' + n), cx, 76, 11, '#bdcce0');
      });
      if (s.stage === 1 || s.t >= s.at) {
        if (s.stage === 1) s.order.forEach((n, i) => u.button(20 + (i % 2) * 185, 176 + Math.floor(i / 2) * 50, 175, 42, u.tr('ap_stg_m_' + n)));
      }
      u.text(u.tr(s.stage === 1 ? 'ap_stg_call' : s.t < s.at ? 'ap_stg_watch' : 'ap_stg_find'), 200, 160, 12, '#9fb2cc');
    },
  };
}
function u_hit(p, x, y, w, h) { return p.x >= x && p.x <= x + w && p.y >= y && p.y <= y + h; }

// Strategist: estimate when the measured wear will reach the cliff.
function strategist() {
  const X0 = 28, X1 = 372, Y0 = 218, TOP = 64, MAX_LAP = 60, CLIFF = .72, MAX_WEAR = .9;
  const WINDOW_LAPS = 6, CHOICES = 4, BUTTON_Y = 248, BUTTON_HEIGHT = 42, BUTTON_GAP = 6;
  const BUTTON_WIDTH = (X1 - X0 - (CHOICES - 1) * BUTTON_GAP) / CHOICES;
  const lapX = lap => X0 + lap / MAX_LAP * (X1 - X0);
  const wearY = wear => Y0 - clamp(wear, 0, MAX_WEAR) / MAX_WEAR * (Y0 - TOP);
  const buttonX = i => X0 + i * (BUTTON_WIDTH + BUTTON_GAP);
  const label = window => `${window * WINDOW_LAPS + 1}–${(window + 1) * WINDOW_LAPS}`;
  const score = (s, choice) => {
    s.selected = choice;
    return Math.max(0, 1 - Math.abs(choice - s.answer) / 2);
  };
  return {
    limit: 15,
    init(d) {
      const rate = rnd(.012, .03), lap = Math.round(CLIFF / rate), shown = Math.round(lap * rnd(.35, .5));
      const noise = .012 * (1 + .5 * d);
      const dots = Array.from({ length: shown }, (_, i) => Math.max(0, (i + 1) * rate + gauss() * noise));
      // Fit the visible measurements from zero wear, with no access to the true rate.
      const trend = dots.reduce((sum, wear, i) => sum + (i + 1) * wear, 0) / (shown * (shown + 1) * (2 * shown + 1) / 6);
      const correct = Math.floor((lap - 1) / WINDOW_LAPS);
      const first = clamp(correct - Math.floor(rnd(0, CHOICES)), 0, MAX_LAP / WINDOW_LAPS - CHOICES);
      return { lap, shown, dots, trend, first, answer: correct - first, selected: null };
    },
    click(s, p, u) {
      for (let i = 0; i < CHOICES; i++) {
        if (u.hit(p, buttonX(i), BUTTON_Y, BUTTON_WIDTH, BUTTON_HEIGHT)) return score(s, i);
      }
    },
    key(s, code) {
      const choice = ['Digit1', 'Digit2', 'Digit3', 'Digit4'].indexOf(code);
      if (choice < 0) return false;
      s.done = score(s, choice);
      return true;
    },
    end() { return 0; },
    draw(g, s, u) {
      u.rect(X0, TOP, X1 - X0, Y0 - TOP, '#16263a');
      for (let lap = 0; lap <= MAX_LAP; lap += 10) {
        const x = lapX(lap);
        u.line([[x, TOP], [x, Y0]], '#34465d', 1);
        u.text(lap, x, 231, 12, '#bdcce0');
      }
      u.line([[X0, wearY(CLIFF)], [X1, wearY(CLIFF)]], '#ff8585', 1.5);
      u.text(u.tr('ap_stg_cliff') + ' · 72%', X0 + 6, wearY(CLIFF) - 9, 12, '#ffaaaa', 'left');
      const measured = [lapX(s.shown), wearY(s.trend * s.shown)];
      u.line([[X0, Y0], measured], '#5cbdff', 2);
      s.dots.forEach((wear, i) => u.circle(lapX(i + 1), wearY(wear), 2.8, '#5cbdff'));
      for (let i = 0; i < CHOICES; i++) {
        u.button(buttonX(i), BUTTON_Y, BUTTON_WIDTH, BUTTON_HEIGHT, label(s.first + i), i === s.selected);
      }
      u.text(u.tr('ap_stg_strat_hint'), 200, 53, 12, '#bdcce0');
    },
    feedback(s, u) {
      u.text(u.tr('ap_stg_strat_answer', { n: s.lap }) + ' (' + label(s.first + s.answer) + ')', 200, 198, 16, '#ecf2fc');
    },
  };
}

// Meteorologist: a radar picture is shown briefly; then say how much of the area was raining.
function meteorologist() {
  const N = 10, CS = 20, X0 = 20, Y0 = 62;
  return {
    limit: 9,
    init(d) {
      const cover = rnd(.1, .9), cells = Array.from({ length: N * N }, () => Math.random() < cover);
      const real = cells.filter(Boolean).length / (N * N);
      return { real, cells, show: 1.8 / (1 + .6 * d), tol: .34 / (1 + .9 * d), guess: .5, locked: false };
    },
    click(s, p) {
      if (s.t < s.show + .3) return;
      if (u_hit(p, 290, 112, 90, 40)) return 1 - Math.abs(s.guess - s.real) / s.tol;
      if (u_hit(p, 240, 214, 140, 28)) s.guess = clamp((p.x - 240) / 140, 0, 1);
    },
    drag(s, p) { if (s.t >= s.show + .3 && p.x >= 230 && p.y >= 200 && p.y <= 250) s.guess = clamp((p.x - 240) / 140, 0, 1); },
    key(s, code) {
      if (s.t < s.show + .3) return false;
      if (code === 'ArrowLeft') s.guess = clamp(s.guess - .01, 0, 1); else if (code === 'ArrowRight') s.guess = clamp(s.guess + .01, 0, 1);
      else if (code === 'Enter' || code === 'Space') { s.done = 1 - Math.abs(s.guess - s.real) / s.tol; return true; }
      else return false;
      return true;
    },
    end() { return 0; },
    draw(g, s, u) {
      const visible = s.t < s.show;
      u.rect(X0 - 2, Y0 - 2, N * CS + 4, N * CS + 4, '#16263a', 6);
      s.cells.forEach((c, i) => { const x = X0 + (i % N) * CS, y = Y0 + Math.floor(i / N) * CS; u.rect(x + 1, y + 1, CS - 2, CS - 2, visible ? (c ? '#3a7be0' : '#243752') : '#1b2a3e', 3); });
      if (!visible) {
        u.text(u.tr('ap_stg_cover') + ': ' + Math.round(s.guess * 100) + '%', 310, 82, 13);
        u.button(290, 112, 90, 40, u.tr('ap_stg_ok'));
        u.rect(240, 222, 140, 8, '#26364a', 4); u.rect(240, 222, 140 * s.guess, 8, '#3a7be0', 4); u.circle(240 + 140 * s.guess, 226, 8, '#ecf2fc');
        u.text(u.tr('ap_stg_radar_hint'), 200, 276, 11, '#9fb2cc');
      } else u.text(u.tr('ap_stg_watch'), 200, 276, 12, '#9fb2cc');
    },
  };
}

// Chief mechanic: the parts flash up one after another by colour only, then hide again; afterwards pick
// the one that was most worn. The score is how close the pick's wear is to the worst one. With skill there
// are more parts, each shows for less time and the colours are closer together.
function mechanic() {
  const color = w => `hsl(${Math.round(120 * (1 - w))} 68% 46%)`;
  const GAP = .3, WAIT = 1, CHOOSE = 6;
  return {
    limit: 20,
    init(d) {
      const k = Math.min(d, 1), n = 5 + Math.floor(3 * k + .01), show = 1.2 - .7 * k;
      const base = rnd(.15, .55), gap = .16 / (1 + .9 * d);
      const worst = Math.floor(Math.random() * n);
      const wear = Array.from({ length: n }, (_, i) => i === worst ? base + gap : base + rnd(-.1, .6) * gap);
      return { wear, worst, n, show, wait: WAIT, limit: WAIT + n * (show + GAP) + CHOOSE };
    },
    phase(s) { return s.t < s.wait ? 0 : s.t < s.wait + s.n * (s.show + GAP) ? 1 : 2; },
    current(s) { const k = Math.floor((s.t - s.wait) / (s.show + GAP)); return (s.t - s.wait) - k * (s.show + GAP) < s.show ? k : -1; },
    click(s, p) {
      if (this.phase(s) !== 2) return;
      const tw = (360 - (s.n - 1) * 6) / s.n;
      for (let i = 0; i < s.n; i++) if (u_hit(p, 20 + i * (tw + 6), 100, tw, 100)) {
        const hi = Math.max(...s.wear), lo = Math.min(...s.wear);
        return clamp(1 - (hi - s.wear[i]) / Math.max(1e-6, hi - lo), 0, 1);
      }
    },
    end() { return 0; },
    draw(g, s, u) {
      const ph = this.phase(s), cur = ph === 1 ? this.current(s) : -1, tw = (360 - (s.n - 1) * 6) / s.n;
      for (let i = 0; i < s.n; i++) {
        u.rect(20 + i * (tw + 6), 100, tw, 100, i === cur ? color(s.wear[i]) : '#1e2c3f', 10);
        u.text(String(i + 1), 20 + i * (tw + 6) + tw / 2, 222, 12, i === cur ? '#ecf2fc' : '#8196b2');
      }
      u.text(u.tr(ph === 0 ? 'ap_stg_analysing' : ph === 1 ? 'ap_stg_mech_watch' : 'ap_stg_mech_hint'), 200, 270, 12, '#9fb2cc');
    },
  };
}

// Scout: four prospects' readings flicker; pick the one with the best real figures.
function scout() {
  return {
    limit: 9,
    init(d) {
      const prospects = Array.from({ length: 4 }, () => ({ pace: rnd(.25, .85), stamina: rnd(.25, .85) }));
      const total = prospects.map(p => p.pace + p.stamina), best = total.indexOf(Math.max(...total));
      return { prospects, total, best, noise: .14 * (1 + .8 * d), show: 2.6 / (1 + .5 * d), shown: prospects.map(() => ({ pace: .5, stamina: .5 })) };
    },
    tick(s) { s.prospects.forEach((p, i) => { if (s.t < s.show) s.shown[i] = { pace: clamp(p.pace + gauss() * s.noise, 0, 1), stamina: clamp(p.stamina + gauss() * s.noise, 0, 1) }; }); },
    click(s, p) {
      if (s.t < s.show) return;
      for (let i = 0; i < 4; i++) if (u_hit(p, 14 + i * 94, 66, 86, 170)) {
        const order = s.total.map((v, j) => [v, j]).sort((a, b) => b[0] - a[0]).map(x => x[1]);
        return [1, .5, .15, 0][order.indexOf(i)];
      }
    },
    end() { return 0; },
    draw(g, s, u) {
      s.prospects.forEach((p, i) => {
        const x = 14 + i * 94, sh = s.shown[i];
        u.rect(x, 66, 86, 170, '#1d2c40', 10); u.text('ABCD'[i], x + 43, 82, 14);
        [['pace', sh.pace, '#5cbdff'], ['stamina', sh.stamina, '#ffb347']].forEach(([k, v, c], j) => {
          u.rect(x + 12 + j * 34, 100, 18, 100, '#26364a', 4); u.rect(x + 12 + j * 34, 200 - 100 * v, 18, 100 * v, c, 4);
          u.text(u.tr(k === 'pace' ? 'ap_stg_pace' : 'ap_stg_stamina'), x + 21 + j * 34, 214, 8, '#bdcce0');
        });
      });
      u.text(u.tr(s.t < s.show ? 'ap_stg_watch' : 'ap_stg_scout_hint'), 200, 262, 12, '#9fb2cc');
    },
  };
}

// Manager: the sponsor has a hidden limit between 0 and 100. Set what you offer (the green part of your bar)
// and try it; each try narrows the sponsor's bar towards the real limit, and the last try shows it exactly.
// Settle (Deal) whenever you like. Asking exactly the limit is 100%, less pays proportionally, more than the
// limit falls from 100% at the limit to 0% at 100 (the worst result). Higher skill means fewer tries.
function manager() {
  const value = (ask, budget) => ask <= budget ? ask / budget : Math.max(0, 1 - (ask - budget) / (100 - budget));
  const BAR = { x: 20, y: 110, w: 360, h: 36 };
  const attempts = d => clamp(11 - Math.floor((Math.round(1 + 99 * d) - 1) / 10), 2, 10);
  const setAsk = (s, x) => { s.ask = clamp(Math.round((x - BAR.x) / BAR.w * 100), s.lo, 100); };
  return {
    limit: 120,
    init(d) { const n = attempts(d), lo = clamp(100 - Math.round(1 + 99 * d), 5, 85), budget = rnd(lo, 95); return { budget, lo, ask: lo, n, used: 0, last: null, ceiling: 100 }; },
    offer(s) {
      s.last = s.ask;
      if (s.ask > s.budget) { s.label = '-' + Math.round((s.ask - s.budget) / (100 - s.budget) * 100) + '%'; s.ceiling = s.budget; return value(s.ask, s.budget); }
      s.used++; s.lo = s.ask; s.ceiling = s.budget + (100 - s.budget) * (1 - s.used / s.n);
      return s.used >= s.n ? value(s.last, s.budget) : undefined;
    },
    click(s, p) {
      if (u_hit(p, 20, 190, 170, 40)) return this.offer(s);
      if (u_hit(p, 210, 190, 170, 40)) return s.used ? value(s.last, s.budget) : undefined;
      if (u_hit(p, BAR.x, BAR.y - 10, BAR.w, BAR.h + 20)) setAsk(s, p.x);
    },
    drag(s, p) { if (p.y >= BAR.y - 24 && p.y <= BAR.y + BAR.h + 24) setAsk(s, p.x); },
    key(s, code) {
      if (code === 'ArrowLeft') s.ask = clamp(s.ask - 1, s.lo, 100); else if (code === 'ArrowRight') s.ask = clamp(s.ask + 1, 1, 100);
      else if (code === 'Enter') { const v = this.offer(s); if (v != null) s.done = v; }
      else if (code === 'Space') { if (s.used) s.done = value(s.last, s.budget); }
      else return false;
      return true;
    },
    end(s) { return s.used ? value(s.last, s.budget) : 0; },
    draw(g, s, u) {
      u.text(u.tr('ap_stg_neg_bar'), 200, 84, 13, '#bdcce0');
      u.rect(BAR.x, BAR.y, BAR.w, BAR.h, '#26364a', 8);
      u.rect(BAR.x + BAR.w * s.ceiling / 100, BAR.y, BAR.w * (1 - s.ceiling / 100), BAR.h, '#d94a3b', 8);
      u.rect(BAR.x, BAR.y, BAR.w * s.ask / 100, BAR.h, '#2fae75', 8);
      u.text(String(s.ask), BAR.x + clamp(BAR.w * s.ask / 100, 16, BAR.w - 16), BAR.y + BAR.h / 2, 15, '#fff');
      u.text(Math.round(s.ceiling), BAR.x + clamp(BAR.w * s.ceiling / 100, 16, BAR.w - 16) + (s.ceiling > 92 ? -14 : 14), BAR.y + BAR.h + 14, 12, '#ff9b8f');
      u.button(20, 190, 170, 40, u.tr('ap_stg_neg_offer'));
      u.button(210, 190, 170, 40, u.tr('ap_stg_neg_deal'), s.used > 0);
      u.text(u.tr('ap_stg_neg_left', { n: s.n - s.used }), 200, 258, 13, '#9fb2cc');
    },
  };
}
