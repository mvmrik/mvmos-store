// Racelandia - what the levels of the team's specialists change in what the browser shows.
// The server keeps the levels (G.specialists.levels, null = nobody in the role) and everything that
// is paid for or worth money; these helpers only decide how much of the information the team gets.

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const hash = s => { let h = 2166136261; for (const ch of String(s)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); } return (h >>> 0) / 4294967296; };

// ── meteorologist ─────────────────────────────────────────────────────────
// null: no forecast. Otherwise the half-width of the rain-chance range in points: 30 at level 50 (a 50% chance is shown
// as 20-80%), 0 at level 100. Below 50 only the hourly forecasts are shown; above it the short ones as well.
export const wxHalf = level => (level == null ? null : Math.round(clamp(1.2 * (100 - level), 0, 100) / 2));
export const wxShortOn = half => half != null && half < 30;
export const wxExact = half => half != null && half <= 2;
// The range around a chance: the real value is inside but not always in the middle.
export function wxRange(pct, key, half) {
  if (half == null) return null;
  if (wxExact(half)) return { lo: pct, hi: pct, exact: true };
  const centre = pct + (hash(key) - .5) * half * .6, r5 = v => clamp(Math.round(v / 5) * 5, 0, 100);
  return { lo: r5(centre - half), hi: r5(centre + half), exact: false, mid: clamp(centre, 0, 100) };
}
// How much rain falls (mm/h) as the meteorologist reads it: exact at the top level, a range that widens as the level falls.
export function wxAmount(mm, key, half) {
  if (half == null) return null;
  if (wxExact(half) || mm <= 0) return { lo: mm, hi: mm, mid: mm, exact: true };
  const spread = Math.max(0.1, mm * Math.min(0.9, half / 60)), centre = mm + (hash(key) - .5) * spread * .6, r1 = v => Math.round(v * 10) / 10;
  return { lo: r1(Math.max(0, centre - spread)), hi: r1(centre + spread), mid: Math.max(0, centre), exact: false };
}
// The film of water on the track in a lap's time, as the meteorologist reads it: exact at the top level, a range that widens as the
// level falls (the same half-width as the rain chance).
export function wxWater(water, key, half) {
  if (half == null) return null;
  if (wxExact(half)) return { lo: water, hi: water, mid: water, exact: true };
  const spread = Math.max(.04, water * Math.min(.9, half / 60) + .03 * half / 30), centre = water + (hash(key) - .5) * spread * .6, r = v => Math.round(v * 100) / 100;
  return { lo: r(Math.max(0, centre - spread)), hi: r(centre + spread), mid: Math.max(0, centre), exact: false };
}
export const wxText = (pct, key, half) => { const r = wxRange(pct, key, half); return !r ? '—' : r.exact ? r.lo + '%' : r.lo + '–' + r.hi + '%'; };

// ── strategist ────────────────────────────────────────────────────────────
// The relative error of a tyre forecast: 40% without skill, none at level 100. null: no tyre forecast.
export const tyreErr = level => (level == null ? null : .4 * Math.max(0, 100 - level) / 100);
// laps a set lasts until the cliff, as the strategist can tell from the laps driven on it
export function lapsToCliff(note, cliff, err, key) {
  const per = note.wear / note.laps, real = Math.max(1, cliff / Math.max(per, 1e-4));
  const bias = (hash(key) - .5) * 2 * err;
  const centre = real * (1 + bias);
  return { mid: Math.max(1, Math.round(centre)), lo: Math.max(1, Math.floor(centre * (1 - err))), hi: Math.max(1, Math.ceil(centre * (1 + err))) };
}
const PACE = { S: 0, M: .6, H: 1.1 }, PIT = 20, MAX_STINTS = 5;
// The cheapest way to cover the race with the compounds the practice has data for: {compound, laps} in racing order.
// null: no data, or even MAX_STINTS sets cannot cover the race.
export function strategyPlan(notes, raceLaps, cliff, err) {
  const life = {};
  for (const c of ['S', 'M', 'H']) if (notes[c] && notes[c].laps >= 2) life[c] = Math.max(2, Math.floor(lapsToCliff(notes[c], cliff, err, 'plan' + c).mid * .95));
  const kinds = Object.keys(life);
  if (!kinds.length) return null;
  let best = null;
  const tryPlan = seq => {
    if (seq.length > 1 && kinds.length > 1 && new Set(seq).size < 2) return;       // two different compounds, as in the rules
    const total = seq.reduce((a, c) => a + life[c], 0);
    if (total < raceLaps) return;
    // the fastest compounds take as many laps as they can hold, every stint gets at least a few laps
    const order = seq.map((c, i) => ({ c, i })).sort((a, b) => PACE[a.c] - PACE[b.c]);
    const least = 3, laps = seq.map(() => least);
    let remaining = raceLaps - seq.length * least;
    if (remaining < 0) return;
    for (const o of order) { const take = Math.max(0, Math.min(life[o.c] - least, remaining)); laps[o.i] += take; remaining -= take; }
    if (remaining > 0) return;
    const cost = (seq.length - 1) * PIT + seq.reduce((a, c, i) => a + laps[i] * PACE[c], 0);
    if (!best || cost < best.cost) best = { cost, stints: seq.map((c, i) => ({ compound: c, laps: laps[i] })) };
  };
  // up to MAX_STINTS sets (MAX_STINTS - 1 stops): a high-wear track may need more than two stops
  const walk = seq => { if (seq.length) tryPlan(seq); if (seq.length < MAX_STINTS) for (const c of kinds) walk([...seq, c]); };
  walk([]);
  return best && best.stints;
}

// The strategist during the race, like a navigation: from where the car is now, the set on it and the sets still in the
// garage, the cheapest way to the flag. It is worked out again every lap, so a stop left out, faster wear or rain gives
// a new plan. Rates are the practice notes of the car, corrected by what this race has shown so far; the strategist's
// level decides how far off the life of a set may be and how much he trusts the laps of the race.
//   notes: practice notes {S:{wear,laps}}, err: tyreErr(level), cliff: the wear to stop at,
//   cur: {compound, wear, measured: wear per lap on this set in the race or null, onSet: laps on it, frac: part of the lap done},
//   lapsDone: whole laps behind, raceLaps, sets: [{compound, wear}] the sets that can still go on, used: compounds used,
//   prev: the signature of the last plan (kept unless a new one is clearly better), mustStop: the set is wrong for the track.
// Returns null when nothing can be planned, {short:true} when the sets left cannot reach the flag, or
// {stints:[{compound, to}], sig}; `to` is the lap the stint ends with.
export function liveStrategy({ notes = {}, err, cliff, cur, lapsDone, raceLaps, sets = [], used = [], prev = null, mustStop = false }) {
  if (err == null) return null;
  const left = raceLaps - lapsDone;                         // laps still to start, the one being driven included
  if (left <= 0) return null;
  const k = cur.measured != null ? Math.min(1, cur.onSet / 8) * (1 - err) : 0;
  const rate = {};
  for (const c of ['S', 'M', 'H', 'I', 'W']) if (notes[c] && notes[c].laps >= 2) rate[c] = notes[c].wear / notes[c].laps / (1 + (hash('plan' + c) - .5) * 2 * err);
  // what the race shows about the current compound moves the others the same way (fuel, track temperature, the driver)
  let f = 1;
  if (k > 0 && rate[cur.compound]) f = clamp(1 + k * (cur.measured / rate[cur.compound] - 1), .6, 1.8);
  else if (k > 0) rate[cur.compound] = cur.measured;
  for (const c in rate) rate[c] *= f;
  const lifeOf = (c, wear) => (rate[c] ? Math.floor(Math.max(0, cliff - wear) / Math.max(rate[c], 1e-4) * .95) : 0);
  const curRate = rate[cur.compound];
  const curMax = mustStop ? 1 : curRate ? Math.max(1, Math.floor(Math.max(0, cliff - cur.wear) / curRate + cur.frac)) : 1;
  const pool = {};
  for (const x of sets) { const l = lifeOf(x.compound, x.wear); if (l >= 2) (pool[x.compound] = pool[x.compound] || []).push(l); }
  for (const c in pool) pool[c].sort((a, b) => b - a);
  const kinds = Object.keys(pool), dry = c => c === 'S' || c === 'M' || c === 'H';
  const ruleMet = u => u.some(c => !dry(c)) || new Set(u.filter(dry)).size >= 2;
  let best = null;
  const tryPlan = seq => {
    const lives = [curMax], taken = {};
    for (const c of seq) { const i = taken[c] || 0; if (!pool[c] || i >= pool[c].length) return; lives.push(pool[c][i]); taken[c] = i + 1; }
    const comp = [cur.compound, ...seq];
    if (!ruleMet([...used, ...seq])) return;               // two different dry compounds by the flag, as the rules ask
    if (lives.reduce((a, b) => a + b, 0) < left) return;
    const least = comp.map((c, i) => (i === 0 ? 1 : Math.min(3, lives[i]))), laps = [...least];
    let rest = left - least.reduce((a, b) => a + b, 0);
    if (rest < 0) return;
    for (const i of comp.map((c, i) => i).sort((a, b) => PACE_ALL[comp[a]] - PACE_ALL[comp[b]] || a - b)) { const take = Math.max(0, Math.min(lives[i] - laps[i], rest)); laps[i] += take; rest -= take; }
    if (rest > 0) return;
    const sig = comp.join('');
    const cost = seq.length * PIT + comp.reduce((a, c, i) => a + laps[i] * PACE_ALL[c], 0) - (prev && prev === sig ? 4 : 0);
    if (!best || cost < best.cost) best = { cost, sig, laps, comp };
  };
  const walk = seq => { tryPlan(seq); if (seq.length < MAX_STINTS - 1) for (const c of kinds) walk([...seq, c]); };
  walk([]);
  if (!best) return rate[cur.compound] ? { short: true, stints: [], sig: null } : null;   // the sets left do not reach the flag
  let to = lapsDone;
  return { sig: best.sig, stints: best.comp.map((c, i) => ({ compound: c, to: (to += best.laps[i]) })) };
}
const PACE_ALL = { ...PACE, I: 3, W: 5 };

// ── chief mechanic ────────────────────────────────────────────────────────
// null: the research sliders have no coloured zones; otherwise the zone edges are off by up to this share of the slider.
export const zoneErr = level => (level == null ? null : .3 * Math.max(0, 100 - level) / 100);
export const zoneShift = (key, err) => (hash(key) - .5) * 2 * err;

// ── race engineer ─────────────────────────────────────────────────────────
// The suggested ranges of the setup: without an engineer they are twice as wide as the data alone would give, and only a
// very good engineer narrows them well below that (the effect grows quickly above level 50).
// The narrowest a setting's advised range may get, in widths: laps and earlier runs narrow it, but only a high level
// reaches a precise one. No engineer: 1.2 widths; level 50: about 0.46; level 80: 0.15; level 100: 0.05.
export const rangeFloor = level => (level == null ? 1.2 : 0.05 + 1.15 * Math.pow(1 - clamp(level, 0, 100) / 100, 1.5));
export const rangeFactor = level => (level == null ? 2 : 2 - 1.55 * Math.pow(clamp(level, 0, 100) / 100, 2.5));
