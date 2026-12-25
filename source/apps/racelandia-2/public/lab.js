const { render, on } = window.RacelandiaUI;
// Racelandia - the research team, the production line and the parts in the warehouse.
//
// Only the picture: every number (what a research may find, what a part costs,
// how long it takes) is decided by the server (parts_lab.py). The browser never
// knows where the best value of a setting lies; it only draws the zone and the
// direction the chief mechanic advises, and what the test really found.

const PARTS = ['engine', 'gearbox', 'battery', 'brakes', 'suspension', 'floor', 'frontWing', 'rearWing'];
const SEGS = ['perf', 'eff', 'dur', 'mass'];
const GOOD = '#4fd18b', MID = '#f2c230', BAD = '#ff5a5a';

const partArt = name => `<img class="ap-art" src="${cAsset('/apps/racelandia-2/art/' + name + '.svg')}" alt="" decoding="async">`;
const cAsset = path => (window.asset ? window.asset(path) : path).replace(/&/g, '&amp;').replace(/"/g, '&quot;');

const ui = { open: null, part: 'engine', tab: 'production', base: null, build: null, target: {}, qty: {} };
export function selectPart(part, tab = 'production') {
  if (ui.open !== part) {
    ui.open = part; ui.base = null; ui.build = null; ui.target = {};
  }
  ui.tab = tab;
}
let timer = null, skew = 0;
// The chief mechanic's level (null: nobody). Without one the settings have no advised zones.
let mech = null;

export function stop() { clearInterval(timer); timer = null; }

const nowS = () => (Date.now() + skew) / 1000;

export function spanText(sec, t) {
  sec = Math.max(0, Math.round(sec));
  const d = Math.floor(sec / 86400), h = Math.floor(sec % 86400 / 3600), m = Math.floor(sec % 3600 / 60);
  if (d) return `${d} ${t('ap_unit_d')} ${h} ${t('ap_unit_h')}`;
  if (h) return `${h} ${t('ap_unit_h')} ${m} ${t('ap_unit_min')}`;
  return `${Math.max(1, m)} ${t('ap_unit_min')}`;
}

export const designName = (c, part, d) => `${c.t('ap_part_' + part)}${d.ver > 1 ? ' v' + d.ver : ''}`;
const segName = (c, part, s) => c.t(s === 'perf' || s === 'eff' ? `ap_seg_${part}_${s}` : `ap_seg_${s}`);

function statBars(c, part, stats, before) {
  return SEGS.map(s => {
    const v = stats[s], diff = before ? v - before[s] : 0;
    const col = v >= 50 ? GOOD : BAD;
    return `<div class="ap-stat"><span>${c.esc(segName(c, part, s))}</span><div class="ap-meter"><i style="width:${Math.min(100, v)}%;background:${col}"></i></div><b>${Math.round(v)}${before ? `<small style="color:${diff > 0.05 ? GOOD : diff < -0.05 ? BAD : 'inherit'}">${diff > 0 ? '+' : ''}${diff.toFixed(1)}</small>` : ''}</b></div>`;
  }).join('');
}

function balanceNotes(c, bal) {
  const out = [];
  if (bal.brake > 0.05) out.push(c.t('ap_bal_brake'));
  if (bal.grip > 0.05) out.push(c.t('ap_bal_grip'));
  if (bal.gear > 0.05) out.push(c.t('ap_bal_gear'));
  return out.length ? out.map(x => `<div class="ap-tip ap-tipwarn">⚠️ ${c.esc(x)}</div>`).join('') : `<div class="ap-tip">✅ ${c.esc(c.t('ap_bal_ok'))}</div>`;
}

// ── a part in the warehouse ──
// During a race weekend a car keeps the parts it began it with: a better design waits for the end of the race.
const weekendLocked = (c, u) => (u.weekend_locked_cars || []).includes(c.G.driver.car_id);

export function partRowHtml(c, u) {
  const wear = u.wear, left = u.quality;
  return `<div class="ap-part" data-ui-key="part-${c.esc(u.id)}"><div class="ap-part-i">${partArt(u.part)}</div>
      <div class="ap-part-b"><div class="ap-set-h"><label>${c.esc(designName(c, u.part, u))}</label><output style="color:${c.healthCol(wear)}">${left}%</output></div>
        <div class="ap-meter"><i style="width:${left}%;background:${c.healthCol(wear)}"></i></div>
        <div class="ap-stats">${statBars(c, u.part, u.stats)}</div></div>
      <div class="ap-part-a">${weekendLocked(c, u) ? `<span class="ap-hint">${c.esc(c.t('ap_weekend_parts'))}</span>` : `<button class="ap-btn ap-sm" data-fit="${c.esc(u.id)}" ${c.G.career.active_session ? 'disabled' : ''}>${c.esc(c.t('ap_wh_fit'))}</button>`}
        <button class="ap-btn ap-sm ap-ghost" data-sellunit="${c.esc(u.id)}" ${c.G.career.active_session ? 'disabled' : ''}>${c.esc(c.t('ap_wh_sell', { price: c.money(u.sale) }))}</button></div></div>`;
}

export function partRowsHtml(c) {
  const w = c.G.warehouse;
  if (!w.parts.length) return `<p class="ap-hint">${c.esc(c.t('ap_wh_parts_empty'))}</p>`;
  return `<div class="ap-equipment">` + w.parts.map(u => partRowHtml(c, u)).join('') + '</div>';
}

export function bindPartRows(host, c) {
  host.querySelectorAll('[data-fit]').forEach(b => on(b, 'click', () => c.act('/warehouse/fit', { unit: b.dataset.fit })));
  host.querySelectorAll('[data-sellunit]').forEach(b => on(b, 'click', async () => { { const u = c.G.warehouse.parts.find(x => x.id === b.dataset.sellunit); if (u && await c.confirm(c.t('ap_wh_sell_confirm', { price: c.money(u.sale) }))) c.act('/warehouse/sell-part', { unit: u.id }); }; }));
}

// ── the sliders: the advised zone in green, the value of the design marked ──
const prmName = (c, part, key) => c.t(`ap_prm_${part}_${key}`);
function sliderRange(K, b) { return [Math.max(K.pmin, b - K.max_move), Math.min(K.pmax, b + K.max_move)]; }
// every slider shows the whole scale (pmin..pmax), the zone as it is, and the part a single research can reach lighter
function sliderBackground(K, b, zone) {
  const [lo, hi] = sliderRange(K, b), span = K.pmax - K.pmin, pos = v => ((v - K.pmin) / span * 100).toFixed(2);
  const mark = `linear-gradient(90deg, transparent calc(${pos(b)}% - 1px), #fff calc(${pos(b)}% - 1px), #fff calc(${pos(b)}% + 1px), transparent calc(${pos(b)}% + 1px))`;
  const reach = `linear-gradient(90deg, #141d2a 0, #141d2a ${pos(lo)}%, #34475f ${pos(lo)}%, #34475f ${pos(hi)}%, #141d2a ${pos(hi)}%, #141d2a 100%)`;
  if (!zone) return `${mark}, ${reach}`;
  const zl = pos(zone[0]), zh = pos(zone[1]);
  return `${mark}, linear-gradient(90deg, transparent ${zl}%, ${GOOD} ${zl}%, ${GOOD} ${zh}%, transparent ${zh}%), ${reach}`;
}
// The arrow: the ideal of a setting moves when its partner setting is moved. It shows only that, not where the ideal
// was or how far it went; the zones themselves stay where they were drawn. No arrow: nothing has shifted it, so it is
// still where the zone says.
function arrowOf(K, part, base, key, target) {
  if (!base.hints?.[key]) return '';
  const p = K.params[part].find(q => q.key === key);
  const shift = Math.round(p.coef * ((target[p.partner] ?? base.params[p.partner]) - base.params[p.partner]));
  return shift > 0 ? '▶' : shift < 0 ? '◀' : '';
}
const arrowTitle = (c, a) => (a === '▶' ? c.t('ap_lab_arrow_up') : a === '◀' ? c.t('ap_lab_arrow_down') : '');
const used = (K, base, target) => Object.keys(base.params).reduce((a, k) => a + Math.abs((target[k] ?? base.params[k]) - base.params[k]), 0);

const newestDesigns = (L, part) => [...L.designs[part]].sort((a, b) => b.ver - a.ver);

function designSelect(c, part, designs, selected, label, attribute) {
  return `<label class="ap-game-select">${c.esc(c.t(label))} <select ${attribute}>${designs.map(d =>
    `<option value="${c.esc(d.id)}" ${d.id === selected ? 'selected' : ''}>${c.esc(designName(c, part, d))}${d.eff != null ? ' · ' + d.eff.toFixed(1) : ''}</option>`).join('')}</select></label>`;
}

function researchForm(c, L) {
  const K = L.consts, part = ui.part, info = L.info[part];
  const designs = newestDesigns(L, part);
  if (!designs.some(d => d.id === ui.base)) { ui.base = designs[0].id; ui.target = {}; }
  const base = designs.find(d => d.id === ui.base);
  const rows = K.params[part].map(({ key, seg }) => {
    const b = base.params[key], v = ui.target[key] ?? b, zone = base.hints?.[key] || null;
    return `<div class="ap-set"><div class="ap-set-h"><label>${c.esc(prmName(c, part, key))} <small>· ${c.esc(segName(c, part, seg))}</small></label>
      <output data-out="${key}">${b} → <b>${v}</b> <span data-arrow="${key}" title="${c.esc(arrowTitle(c, arrowOf(K, part, base, key, ui.target)))}">${arrowOf(K, part, base, key, ui.target)}</span></output></div>
      <div class="ap-risk" style="background:${sliderBackground(K, b, zone)}"><input type="range" data-param="${key}" min="${K.pmin}" max="${K.pmax}" step="1" value="${v}"></div>
      <div class="ap-scale"><span>${K.pmin}</span><span>${(K.pmin + K.pmax) / 2}</span><span>${K.pmax}</span></div></div>`;
  }).join('');
  const total = used(K, base, ui.target);
  const ready = c.G.driver.budget >= info.cost && total > 0 && total <= K.max_total;
  return `<h3>${c.esc(c.t('ap_lab_new'))}</h3><p class="ap-hint">${c.esc(c.t('ap_lab_hint2'))}</p>
    ${designs.length > 1 ? designSelect(c, part, designs, ui.base, 'ap_lab_base', 'data-rbase') : ''}
    <div class="ap-cost"><span>${c.esc(c.t('ap_lab_eff', { n: base.eff.toFixed(1) }))}</span></div><div class="ap-stats">${statBars(c, part, base.stats)}</div>
    ${rows}
    <p class="ap-hint">${c.esc(c.t(mech == null ? 'ap_lab_zone_none' : 'ap_lab_zone_hint'))}</p>
    <div class="ap-cost"><span>${c.esc(c.t('ap_lab_move', { used: '@@', max: K.max_total })).replace('@@', `<b data-used>${total}</b>`)}</span></div>
    <div class="ap-cost"><span>${c.esc(c.t('ap_lab_price'))} · ${c.esc(spanText(info.seconds, c.t))}</span><b class="${c.G.driver.budget >= info.cost ? '' : 'ap-bad'}">${c.money(info.cost)}</b></div>
    <button class="ap-btn ap-go" data-rstart ${ready ? '' : 'disabled'}>${c.esc(c.t('ap_lab_start'))}</button>`;
}

function reportCard(c, L, r) {
  const rep = r.report, part = r.part, K = L.consts;
  const net = SEGS.reduce((a, s) => a + (rep.after[s] - rep.before[s]), 0);
  const verdict = net > 6 ? 'ap_lab_v_great' : net > 1.5 ? 'ap_lab_v_good' : net > -1.5 ? 'ap_lab_v_mixed' : 'ap_lab_v_poor';
  const worse = ['brake', 'grip', 'gear'].some(k => rep.balance[k] > rep.balance_now[k] + 0.05);
  const diff = rep.eff_after - rep.eff_before;
  const prm = rep.params_after ? `<h4>${c.esc(c.t('ap_lab_report_params'))}</h4><div class="ap-stats">${K.params[part].filter(p => r.target && r.target[p.key] !== rep.params_before[p.key]).map(p =>
    `<div class="ap-stat"><span>${c.esc(prmName(c, part, p.key))}</span><b>${rep.params_before[p.key]} → ${r.target[p.key]} → <span style="color:${Math.abs(rep.params_after[p.key] - r.target[p.key]) > 8 ? MID : 'inherit'}">${rep.params_after[p.key]}</span></b></div>`).join('')}</div>` : '';
  return `<div class="ap-research-art">${partArt(part)}</div><h3>📋 ${c.esc(c.t('ap_lab_report'))}: ${c.esc(c.t('ap_part_' + part))}</h3>
    <p class="ap-hint">${c.esc(c.t(verdict))}</p>
    <div class="ap-cost"><span>${c.esc(c.t('ap_lab_eff_change', { from: rep.eff_before.toFixed(1), to: rep.eff_after.toFixed(1), diff: (diff > 0 ? '+' : '') + diff.toFixed(1) }))}</span></div>
    <div class="ap-stats">${statBars(c, part, rep.after, rep.before)}</div>${prm}
    <div class="ap-cost"><span>${c.esc(c.t('ap_lab_unit'))} · ${c.esc(spanText(rep.seconds, c.t))}</span><b>${c.money(rep.unit_cost)}</b></div>
    ${worse ? `<div class="ap-tip ap-tipwarn">⚠️ ${c.esc(c.t('ap_lab_balance_worse'))}</div>` : ''}${balanceNotes(c, rep.balance)}
    <p class="ap-hint">${c.esc(c.t('ap_lab_pace', { now: (rep.pace_now * 100).toFixed(1), next: (rep.pace * 100).toFixed(1) }))}</p>
    <div class="ap-bar"><button class="ap-btn ap-go" data-rdecide="accept">${c.esc(c.t('ap_lab_accept'))}</button><button class="ap-btn ap-ghost" data-rdecide="reject">${c.esc(c.t('ap_lab_reject'))}</button></div>`;
}

// the sliders move while they are dragged: only the numbers around them change, never the slider itself
function updateForm(host, c, L) {
  const K = L.consts, base = L.designs[ui.part].find(d => d.id === ui.base);
  K.params[ui.part].forEach(({ key }) => {
    const v = ui.target[key] ?? base.params[key], a = arrowOf(K, ui.part, base, key, ui.target);
    render(host.querySelector(`[data-out="${key}"]`), `${base.params[key]} → <b>${v}</b> <span data-arrow="${key}" title="${c.esc(arrowTitle(c, a))}">${a}</span>`);
  });
  const total = used(K, base, ui.target), el = host.querySelector('[data-used]');
  el.textContent = total;
  el.style.color = total > K.max_total ? BAD : 'inherit';
  host.querySelector('[data-rstart]').disabled = !(c.G.driver.budget >= L.info[ui.part].cost && total > 0 && total <= K.max_total);
}

function researchCard(c, L) {
  const r = L.research;
  if (!r) return researchForm(c, L);
  if (r.status === 'ready') return reportCard(c, L, r);
  const total = r.done_at - r.started, left = r.done_at - nowS(), pct = Math.min(100, Math.max(0, (1 - left / total) * 100));
  return `<div class="ap-research-art">${partArt(r.part)}</div><h3>🔬 ${c.esc(c.t('ap_lab_running', { part: c.t('ap_part_' + r.part) }))}</h3>
    <div class="ap-meter"><i style="width:${pct}%;background:${MID}"></i></div>
    <p class="ap-hint">${c.esc(c.t('ap_lab_left', { time: spanText(left, c.t) }))} · ${c.esc(c.dateStr(r.done_at))}</p>
    <p class="ap-hint">${c.esc(c.t('ap_lab_paid'))}</p>`;
}

// every design of the part and every test, so a mistake can be seen and the next research started from an earlier design
function historyCard(c, L, part) {
  const K = L.consts;
  const designs = newestDesigns(L, part), byId = Object.fromEntries(L.designs[part].map(d => [d.id, d]));
  const delta = (a, b) => { const d = a - b; return `<small style="color:${d > 0.05 ? GOOD : d < -0.05 ? BAD : 'inherit'}">${d > 0 ? '+' : ''}${d.toFixed(1)}</small>`; };
  const rows = designs.map(d => {
    const from = d.base && byId[d.base] ? byId[d.base] : null;
    return `<div class="ap-part ap-part-prod"><div class="ap-part-b"><div class="ap-set-h"><label>${c.esc(designName(c, part, d))}${L.fitted[part] === d.id ? ' · ' + c.esc(c.t('ap_lab_fitted')) : ''}${d.stock ? ' · ' + c.esc(c.t('ap_lab_hist_stock')) : ''}</label>
      <output>${c.esc(c.t('ap_lab_eff', { n: d.eff.toFixed(1) }))} ${from ? delta(d.eff, from.eff) : ''}${d.at ? ' · ' + c.esc(c.dateStr(d.at)) : ''}</output></div>
      <div class="ap-stats">${statBars(c, part, d.stats)}</div>
      ${d.stock ? '' : `<p class="ap-hint">${K.params[part].map(q => `${c.esc(prmName(c, part, q.key))} ${d.params[q.key]}`).join(' · ')}</p>`}</div>
      <div class="ap-part-a"><button class="ap-btn ap-sm ap-ghost" data-hist-use="${c.esc(d.id)}">${c.esc(c.t('ap_lab_hist_use'))}</button></div></div>`;
  }).join('');
  const rejected = L.log.filter(e => e.part === part && !e.accepted).reverse().map(e =>
    `<div class="ap-queue"><b>${c.esc(c.t('ap_lab_hist_rejected'))}</b><span>${e.from != null ? e.from.toFixed(1) + ' → ' + e.to.toFixed(1) : ''}</span><small>${c.esc(c.dateStr(e.at))}</small></div>`).join('');
  return `<div class="ap-card"><p class="ap-hint">${c.esc(c.t('ap_lab_history_hint'))}</p><div class="ap-equipment">${rows}</div>${rejected}</div>`;
}

function productionCard(c, L, part) {
  const designs = newestDesigns(L, part);
  const design = designs.find(d => d.id === ui.build) || designs[0];
  const qty = ui.qty[design.id] || 1;
  const price = design.cost * qty;
  const canBuild = c.G.driver.budget >= price && L.queue.length < L.consts.max_queue;
  const card = `<div class="ap-part ap-part-prod ap-production-item"><div class="ap-part-i">${partArt(part)}</div><div class="ap-part-b">
    <div class="ap-set-h"><label>${c.esc(designName(c, part, design))}${L.fitted[part] === design.id ? ' · ' + c.esc(c.t('ap_lab_fitted')) : ''}</label><output>${c.money(design.cost)} · ${c.esc(spanText(design.seconds, c.t))}</output></div>
    <div class="ap-stats">${statBars(c, part, design.stats)}</div></div>
    <div class="ap-part-a"><select data-qty="${c.esc(design.id)}">${Array.from({ length: L.consts.max_batch }, (_, i) => `<option value="${i + 1}" ${qty === i + 1 ? 'selected' : ''}>×${i + 1}</option>`).join('')}</select>
    <button class="ap-btn ap-sm" data-build="${c.esc(design.id)}" ${canBuild ? '' : 'disabled'}>${c.esc(c.t('ap_lab_build'))}<small>${c.money(price)}</small></button></div></div>`;
  const queue = L.queue.filter(o => o.part === part).map(o => {
    const left = o.done_at - nowS(), d = L.designs[o.part].find(x => x.id === o.design);
    return `<div class="ap-queue">${partArt(o.part)}<b>${c.esc(designName(c, o.part, d || { ver: 1 }))} ×${o.qty}</b><span>${c.esc(c.t('ap_lab_ready_n', { n: o.delivered, m: o.qty }))}</span><small>${c.esc(c.t('ap_lab_left', { time: spanText(left, c.t) }))}</small></div>`;
  }).join('');
  return `<div class="ap-card"><p class="ap-hint">${c.esc(c.t('ap_lab_production_hint'))}</p>
    ${designs.length > 1 ? designSelect(c, part, designs, design.id, 'ap_lab_design', 'data-build-design') : ''}${card}
    ${queue ? `<h3>${c.esc(c.t('ap_lab_queue'))}</h3>${queue}` : ''}</div>`;
}

function carCard(c, L) {
  const rows = PARTS.map(p => {
    const d = L.designs[p].find(x => x.id === L.fitted[p]) || L.designs[p][0];
    return `<button type="button" class="ap-part ap-part-prod ap-lab-open" data-open-part="${p}"><div class="ap-part-i">${partArt(p)}</div><div class="ap-part-b"><div class="ap-set-h"><label>${c.esc(designName(c, p, d))}</label><output>${L.research?.part === p ? (L.research.status === 'ready' ? '🔬✔ ' : '🔬 ') : ''}${L.queue.some(o => o.part === p) ? '🏭 ' : ''}↗</output></div>
      <div class="ap-stats">${statBars(c, p, d.stats)}</div></div></button>`;
  }).join('');
  return `<div class="ap-card"><h2>🏎️ ${c.esc(c.t('ap_lab_car'))}</h2><p class="ap-hint">${c.esc(c.t('ap_lab_car_hint'))}</p>${balanceNotes(c, L.balance)}
    <p class="ap-hint">${c.esc(c.t('ap_lab_car_pace', { pace: (L.pace * 100).toFixed(1), mass: (L.mass > 0 ? '+' : '') + L.mass.toFixed(1) }))}</p><div class="ap-equipment">${rows}</div></div>`;
}

export function paintLab(host, c) {
  const L = c.G.lab;
  mech = c.G.specialists?.levels?.mechanic ?? null;
  skew = L.now * 1000 - Date.now();
  const head = c.heading();
  if (ui.open && !PARTS.includes(ui.open)) ui.open = null;
  if (!ui.open) {
    // the list: only the parts of the car; research and production are inside each part (a marker shows where something is going on)
    render(host, `${head}<div class="ap-garage ap-lab-list"><div class="ap-col" data-lab-parts>${carCard(c, L)}</div></div>`);
  } else {
    ui.part = ui.open;
    const tabs = [['production', 'ap_lab_production'], ['research', 'ap_lab_title'], ['history', 'ap_lab_history']]
      .map(([tab, title]) => `<button type="button" class="${ui.tab === tab ? 'on' : ''}" aria-pressed="${ui.tab === tab}" data-lab-tab="${tab}">${c.esc(c.t(title))}</button>`).join('');
    const content = ui.tab === 'production' ? productionCard(c, L, ui.open) : ui.tab === 'history' ? historyCard(c, L, ui.open)
      : `<div class="ap-card"><h2 data-lab-research>${c.esc(c.t('ap_lab_title'))}</h2>${researchCard(c, L)}</div>`;
    render(host, `${head}<div class="ap-lab-detail"><div class="ap-bar"><div><button class="ap-btn ap-sm ap-ghost" data-lab-back>◂ ${c.esc(c.t('ap_tab_lab'))}</button> <b class="ap-title2">${c.esc(c.t('ap_part_' + ui.open))}</b></div></div>
      <div class="ap-subtabs ap-lab-tabs" data-ui-scroll="lab">${tabs}</div>${content}</div>`);
  }
  host.querySelectorAll('[data-open-part]').forEach(b => on(b, 'click', () => { selectPart(b.dataset.openPart); paintLab(host, c); host.scrollTop = 0; }));
  on(host.querySelector('[data-lab-back]'), 'click', () => { ui.open = null; paintLab(host, c); host.scrollTop = 0; });
  host.querySelectorAll('[data-lab-tab]').forEach(button => on(button, 'click', () => {
    ui.tab = button.dataset.labTab; paintLab(host, c);
  }));
  on(host.querySelector('[data-build-design]'), 'change', e => { ui.build = e.target.value; paintLab(host, c); });
  on(host.querySelector('[data-rbase]'), 'change', e => { ui.base = e.target.value; ui.target = {}; paintLab(host, c); });
  host.querySelectorAll('[data-param]').forEach(i => on(i, 'input', () => { const [lo, hi] = sliderRange(L.consts, L.designs[ui.part].find(d => d.id === ui.base).params[i.dataset.param]); i.value = Math.max(lo, Math.min(hi, +i.value)); ui.target[i.dataset.param] = +i.value; updateForm(host, c, L); }));
  host.querySelectorAll('[data-hist-use]').forEach(b => on(b, 'click', () => { ui.base = b.dataset.histUse; ui.target = {}; ui.tab = 'research'; paintLab(host, c); }));
  on(host.querySelector('[data-rstart]'), 'click', e => { e.target.disabled = true; c.act('/lab/research', { part: ui.part, base: ui.base, target: { ...L.designs[ui.part].find(d => d.id === ui.base).params, ...ui.target } }).then(ok => { if (ok) ui.target = {}; }); });
  host.querySelectorAll('[data-rdecide]').forEach(b => on(b, 'click', () => { host.querySelectorAll('button').forEach(x => { x.disabled = true; }); if (b.dataset.rdecide === 'accept') ui.base = null; c.act('/lab/decide', { action: b.dataset.rdecide }); }));
  host.querySelectorAll('[data-qty]').forEach(s => on(s, 'change', () => { ui.qty[s.dataset.qty] = +s.value; paintLab(host, c); }));
  host.querySelectorAll('[data-build]').forEach(b => on(b, 'click', () => { b.disabled = true; c.act('/lab/build', { design: b.dataset.build, qty: ui.qty[b.dataset.build] || 1 }); }));
  stop();
  const due = [L.research && L.research.status === 'running' ? L.research.done_at : null, ...L.queue.map(o => o.start + o.per_unit * (o.delivered + 1))].filter(Boolean);
  if (due.length) {
    const next = Math.min(...due);
    timer = setInterval(() => {
      if (nowS() >= next) { stop(); c.reload(); } else if (!host.querySelector('input:focus,select:focus')) paintLab(host, c);
    }, 20000);
  }
}
