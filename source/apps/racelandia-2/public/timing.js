// Playback-time timing only: future simulated laps must never leak into the HUD.
// Sector colours are always relative to the bests that exist right now: purple belongs to
// the single fastest sector of the whole session (the player and the field), green to the
// driver's own best sector, and a faster time later takes the colour away from the older one.
function overallBests(field, ownMarks, time, offset = 0, mateMarks = [], from = -Infinity) {
  const out = [null, null, null];
  const consider = (i, value, at, who, key) => {
    if (!(value > 0) || at > time + 1e-6) return;
    const b = out[i];
    if (!b || value < b.time - 1e-9 || (Math.abs(value - b.time) <= 1e-9 && at < b.at)) out[i] = { time: value, at, who, key };
  };
  // a part of the qualifying starts from nothing: only the laps begun in it (`from`) make the records of the part
  for (const m of ownMarks) if (m.valid && !(m.lapStart < from - 1e-6)) consider(m.sec, m.time, m.t, 'player', m.lap);
  // the team's other car in the same session counts as well: its fastest sector can be the purple one
  for (const m of mateMarks) if (m.valid && !(m.lapStart < from - 1e-6)) consider(m.sec, m.time, m.t, 'mate', m.lap);
  for (const r of field || []) for (const l of r.laps) if (l.valid && Array.isArray(l.sectors)) {
    let at = (l.start ?? l.at - l.time) + offset;
    l.sectors.forEach((v, i) => { at += v; consider(i, v, at, r.id, l.at); });
  }
  return out;
}

// A personal practice is judged against the driver's best sectors ever set on this circuit (`own`, from before the
// session): purple is a new best of all, green is level with it or within this much of it, yellow is slower.
const OWN_CLOSE = 0.005;
const withOwn = (overall, own) => own ? overall.map((o, i) => Number.isFinite(own[i]) && own[i] > 0 && (!o || own[i] <= o.time + 1e-9) ? { time: own[i], at: -Infinity, who: 'own', key: 'own' } : o) : overall;

const lapFinish = lap => lap.at ?? lap.t0 + lap.time;
const fasterLap = (best, lap) => !lap ? best
  : !best || lap.time < best.time || (lap.time === best.time && lapFinish(lap) < lapFinish(best)) ? lap : best;

export const SECTOR_HOLD_SECONDS = 5;

// A practice is judged against the driver himself: `practice.ref` is what he had to beat when the session began
// (fixed by the server) and `practice.compoundAt(t)` the tyre on the car at a time. Every sector is compared with the
// best time of the same sector on the same tyre (the rain tyres share one), the lap with the best lap on any tyre.
const RAIN_TYRES = ['I', 'W'];
const tyreGroup = compound => RAIN_TYRES.includes(compound) ? 'wet' : compound;
export function practiceRefSector(ref, compound, sec) {
  const list = RAIN_TYRES.includes(compound) ? ref?.wetref?.sectors : ref?.dry?.[compound]?.sectors;
  return Number.isFinite(list?.[sec]) && list[sec] > 0 ? list[sec] : null;
}
export function practiceRefLap(ref, compound) {
  const lap = RAIN_TYRES.includes(compound) ? ref?.wetref?.lap : ref?.lap;
  return Number.isFinite(lap) && lap > 0 ? lap : null;
}
// purple: better than the reference (or than anything before it when there is no reference); green: the best of this
// session on that tyre; yellow: slower than that.
function practiceMark(marks, m, ref) {
  const before = marks.filter(x => x.valid && x.sec === m.sec && tyreGroup(x.compound) === tyreGroup(m.compound) && x.t < m.t - 1e-9).map(x => x.time);
  const prev = before.length ? Math.min(...before) : null;
  const target = practiceRefSector(ref, m.compound, m.sec) ?? prev;
  const color = target == null || m.time < target - 1e-9 ? 'purple' : prev == null || m.time < prev - 1e-9 ? 'green' : 'yellow';
  return { color, delta: target == null ? null : m.time - target };
}

export function heldLap(laps, time) {
  // a lap that did not count (out lap, deleted, into the box) is not held up for reading
  return laps.findLast(lap => !lap.out && lap.valid !== false && lapFinish(lap) <= time + 1e-6 && time < lapFinish(lap) + SECTOR_HOLD_SECONDS);
}

export function displayedSectors(timing, time) {
  const lap = heldLap(timing.completed, time);
  return lap ? [0, 1, 2].map(sec => timing.marks.findLast(m => m.lap === lap.n && m.sec === sec) || null) : timing.cells;
}

// Each row keeps the last lap with a sector crossing until that driver sets a new split.
export function classificationSectors(timing) {
  const lap = timing?.marks.at(-1)?.lap;
  return lap == null ? [] : [0, 1, 2].map(sec =>
    timing.marks.findLast(mark => mark.lap === lap && mark.sec === sec) || null
  );
}

export function sessionBestLap(field, time, offset, ...teamLaps) {
  let best = teamLaps.reduce(fasterLap, null);
  let finish = best ? lapFinish(best) : Infinity;
  for (const driver of field || []) {
    for (const lap of driver.laps) {
      const at = lap.at + offset;
      if (lap.valid && at <= time + 1e-6 && (!best || lap.time < best.time || (lap.time === best.time && at < finish))) {
        best = lap;
        finish = at;
      }
    }
  }
  return best;
}

export function qualifyingTiming(run, time, lap, baseline = {}) {
  const events = run.events.filter(e => e.t <= time + 1e-6);
  const completed = run.laps.filter(l => l.t0 + l.time <= time + 1e-6);
  const from = baseline.from ?? -Infinity;
  const lapStarts = new Map(events.filter(e => e.type === 'lap').map(e => [e.lap, e.t]));
  const clean = l => l.valid && !l.out && !l.pit && !l.pen;
  const invalidTypes = ['limits', 'crash', 'pit-in', 'recovering', 'recovery', 'fuel', 'outlap', 'charge-lap'];
  const invalidAt = (n, at) => (!run.race && n === 0) || events.some(e => e.lap === n && e.t <= at && invalidTypes.includes(e.type));
  const bestLapData = completed.filter(l => clean(l) && !(l.t0 < from - 1e-6)).reduce(fasterLap, null);
  const marks = [];
  for (const e of events.filter(e => e.type === 'sector')) {
    const finished = completed.find(l => l.n === e.lap);
    const valid = !invalidAt(e.lap, time) && !(finished && !clean(finished));
    marks.push({ ...e, valid, lapStart: lapStarts.get(e.lap) ?? finished?.t0 ?? e.t - e.time });
  }
  const own = baseline.own || null;
  const overall = withOwn(overallBests(baseline.field, marks, time, baseline.offset || 0, (baseline.mates || []).flat(), from), own);
  const personal = [0, 1, 2].map(i => marks.filter(m => m.valid && m.sec === i && !(m.lapStart < from - 1e-6)).reduce((b, m) => !b || m.time < b.time - 1e-9 || (Math.abs(m.time - b.time) <= 1e-9 && m.t < b.t) ? m : b, null));
  const colors = {};
  const practice = baseline.practice || null;
  if (practice) for (const m of marks) m.compound = practice.compoundAt(m.t);
  for (const m of marks) {
    let color = 'grey';
    if (practice) {
      const mark = m.valid ? practiceMark(marks, m, practice.ref) : { color: 'grey', delta: null };
      m.color = mark.color; m.delta = mark.delta; colors[m.lap + ':' + m.sec] = mark.color;
      continue;
    }
    if (m.valid) {
      const o = overall[m.sec], p = personal[m.sec];
      color = o && o.who === 'player' && o.key === m.lap ? 'purple'
        : own && Number.isFinite(own[m.sec]) ? (o && m.time <= o.time * (1 + OWN_CLOSE) ? 'green' : 'yellow')
        : p && p.lap === m.lap ? 'green' : 'yellow';
    }
    m.color = color; colors[m.lap + ':' + m.sec] = color;
    const o = overall[m.sec];
    // the distance to the best sector that stood when this one was set, never to itself
    const others = [o && !(o.who === 'player' && o.key === m.lap) ? o.time : null,
      ...marks.filter(x => x.valid && x.sec === m.sec && x.lap !== m.lap && x.t <= m.t && !(x.lapStart < from - 1e-6)).map(x => x.time)].filter(x => Number.isFinite(x));
    m.delta = others.length ? m.time - Math.min(...others) : null;
  }
  const finished = completed.find(l => l.n === lap);
  const personalBests = [0, 1, 2].map(i => personal[i] ? personal[i].time : null);
  return { completed, bestLap: bestLapData?.time ?? null, bestLapData, personalBests, overallBests: overall.map(o => o && o.time), colors, invalid: invalidAt(lap, time) || !!(finished && !clean(finished)),
    cells: [0, 1, 2].map(i => marks.findLast(e => e.lap === lap && e.sec === i) || null),
    latest: marks.findLast(e => e.lap === lap) || null, marks };
}

// Like the timing lines in Formula 1: S1 is the time of the first sector, S2 the total time from the start to the end
// of the second sector, both against the best sectors of the session added up the same way. The finish line shows the
// lap time against the best lap that stands right now. Colours still describe individual sectors.
export function lapSplits(cells, reference, lapTime) {
  const s = reference?.sectors || [];
  const ok = v => Number.isFinite(v) && v > 0;
  return [0, 1, 2].map(i => {
    const mark = cells[i];
    const actual = !mark?.valid ? null : i === 0 ? mark.time
      : i === 1 ? (cells[0]?.valid ? cells[0].time + mark.time : null) : lapTime ?? null;
    const best = i === 0 ? s[0] : i === 1 ? (ok(s[0]) && ok(s[1]) ? s[0] + s[1] : null) : reference?.lap;
    const ref = ok(best) ? best : null;
    const delta = actual != null && ref != null ? actual - ref : null;
    return { best: ref, actual, delta, color: mark?.color || '' };
  });
}

// The reference for the lap splits: the best time of each sector that stands right now (a faster sector set by anyone
// replaces the older one at once), not the sectors of the best lap. Everyone, the holder included, is compared
// with the same best. `overall` are the current session bests, `cells` the sectors shown for the lap.
export function bestSectorReference(cells, overall, bestLap = null) {
  const sectors = [0, 1, 2].map(i => Number.isFinite(overall?.[i]) && overall[i] > 0 ? overall[i] : null);
  return { sectors, lap: Number.isFinite(bestLap) && bestLap > 0 ? bestLap : null };
}

// The goals of a practice the laps reached so far, the same rule as the server's (practice_goals.py): with water on the
// track the better of the dry tyres' goals and the rain tyres' goals counts, otherwise the dry tyres' alone.
export function practiceGoals(laps, ref) {
  const clean = l => l.valid && !l.out && !l.pit && !l.pen && (l.sectors || []).length === 3;
  const beats = (value, best) => !Number.isFinite(best) || best <= 0 || value < best - 1e-9;
  const DRY = ['S', 'M', 'H'];
  const score = wet => {
    const mine = laps.filter(l => clean(l) && (wet ? RAIN_TYRES : DRY).includes(l.compound));
    const items = [];
    if (wet) {
      for (let i = 0; i < 3; i++) items.push({ key: 'w' + i, wet: true, sec: i, hit: mine.some(l => beats(l.sectors[i], ref?.wetref?.sectors?.[i])) });
      items.push({ key: 'wl', wet: true, lap: true, hit: mine.some(l => beats(l.time, ref?.wetref?.lap)) });
    } else {
      for (const c of DRY) for (let i = 0; i < 3; i++) items.push({ key: c + i, c, sec: i, hit: mine.some(l => l.compound === c && beats(l.sectors[i], ref?.dry?.[c]?.sectors?.[i])) });
      items.push({ key: 'l', lap: true, hit: mine.some(l => beats(l.time, ref?.lap)) });
    }
    const hits = items.filter(x => x.hit).length;
    return { wet, items, hits, n: items.length, share: hits / items.length };
  };
  const dry = score(false);
  if (!ref?.wet) return dry;
  const rain = score(true);
  return rain.share > dry.share ? rain : dry;
}

// The colours of a finished practice, by the same rule as while driving: `laps` are the laps of the session with their
// sectors and tyre, `ref` what the driver had to beat when it began.
export function practiceFinalColours(laps, ref) {
  const marks = [], out = {};
  let at = 0;
  laps.forEach((lap, n) => (lap.sectors || []).forEach((time, sec) => {
    marks.push({ lap: n, sec, time, t: ++at, valid: !!lap.valid && !lap.out && !lap.pit && !lap.pen, compound: lap.compound });
  }));
  for (const m of marks) out[m.lap + ':' + m.sec] = m.valid ? practiceMark(marks, m, ref).color : '';
  return out;
}

// The colours of finished laps (summary, statistics) with every time already known.
export function finalSectorColours(laps, field, own = null, teammate = []) {
  const marksOf = rows => {
    let start = 0;
    return rows.flatMap((lap, n) => {
      let at = lap.t0 ?? start;
      start = at + lap.time;
      if (!lap.valid || lap.out || lap.pit || lap.pen) return [];
      return (lap.sectors || []).map((time, sec) => ({ lap: n, sec, time, t: at += time, valid: true }));
    });
  };
  const marks = marksOf(laps);
  const overall = withOwn(overallBests(field, marks, Infinity, 0, marksOf(teammate)), own);
  const personal = [0, 1, 2].map(i => marks.filter(m => m.sec === i).reduce((b, m) => !b || m.time < b.time - 1e-9 ? m : b, null));
  const out = {};
  for (const m of marks) {
    const o = overall[m.sec];
    out[m.lap + ':' + m.sec] = o && o.who === 'player' && o.key === m.lap ? 'purple'
      : own && Number.isFinite(own[m.sec]) ? (o && m.time <= o.time * (1 + OWN_CLOSE) ? 'green' : 'yellow')
      : personal[m.sec] && personal[m.sec].lap === m.lap ? 'green' : 'yellow';
  }
  return out;
}

// A fresh session starts with empty times, never with a previous room best.
export function sessionClassification(field,elapsed,player,best,own=[],teammates=[],playerId='player',practice=false,ownTeam=''){
  const rows=field.map(r=>{
    const result = rivalTiming(r,practice ? null : field,elapsed,own);
    return {pid:r.id,name:r.name,team:r.team||'',best:result.bestLapData?.time ?? null,mine:false,...result};
  });
  rows.push({pid:playerId,name:player,team:ownTeam,best:Number.isFinite(best)&&best>0?best:null,mine:true});
  // the team's other car stands in the garage: its best of this session so far, if it has run
  for(const t of teammates)rows.push({pid:t.id,name:t.name,team:t.team||ownTeam,best:Number.isFinite(t.best)&&t.best>0?t.best:null,mine:false,teammate:true,compound:t.compound,status:t.status||'pit',cells:t.cells||[]});
  rows.sort((a,b)=>(a.best??Infinity)-(b.best??Infinity)||String(a.pid).localeCompare(String(b.pid)));
  const lead=rows.find(r=>r.best!=null)?.best;
  return rows.map((r,i)=>({...r,position:i+1,gap:lead!=null&&r.best!=null?r.best-lead:null,toPlayer:best!=null&&r.best!=null?r.best-best:null}));
}

// Sector results are revealed only after the timing line has been crossed.
export function rivalTiming(driver,field,time,own=[]){
  const segments=driver.segments || driver.laps.map(l=>({kind:'flying',start:l.at-l.time,end:l.at,compound:l.compound||'M'}));
  const segment=segments.find(s=>s.start<=time && time<s.end);
  const status=segment?.kind || 'pit',compound=segment?.compound || segments.findLast(s=>s.start<=time)?.compound || 'M';
  const lap=status==='flying'?driver.laps.find(l=>(l.start??l.at-l.time)<=time && time<l.at):null;
  const previous=driver.laps.filter(l=>l.valid && l.at<=time+1e-6);
  const bestLapData=previous.reduce(fasterLap,null);
  const shown=heldLap(driver.laps,time) || lap;
  let passed=0;
  const cells=[0,1,2].map(i=>{
    if(!shown?.sectors)return null;
    passed+=shown.sectors[i]; const at=(shown.start??shown.at-shown.time)+passed;
    if(at>time+1e-6)return null;
    // Colours are relative to what stands at this moment: one purple per sector in the whole session.
    const holder=field && overallBests(field,own,time)[i],prev=previous.filter(l=>l!==shown).map(l=>l.sectors?.[i]).filter(Number.isFinite);
    const own_best=[...prev,shown.valid?shown.sectors[i]:Infinity].filter(Number.isFinite);
    const mine=own_best.length?Math.min(...own_best):null;
    const color=!shown.valid?'grey':holder&&holder.who===driver.id&&holder.key===shown.at?'purple':mine!=null&&shown.sectors[i]<=mine+.0005?(field?'green':'purple'):'yellow';
    return {time:shown.sectors[i],t:at,delta:prev.length?shown.sectors[i]-Math.min(...prev):null,color,valid:shown.valid};
  });
  return {status,compound,cells,bestLapData,lapTime:cells[2] && shown.at<=time+1e-6 ? shown.time : null,lapStart:lap?.start??null,lapEnd:lap?.void??lap?.at??null};
}

// Where a rival is on the circuit at a given session time, as a fraction of the lap from the
// start/finish line. The rivals' laps are timetables, so a lap is placed by its sector times.
export function rivalPosition(driver, time, sectorCuts = [0.34, 0.68]) {
  const seg = (driver.segments || []).find(x => x.start <= time && time < x.end);
  if (!seg || seg.kind === 'pit') return null;
  // a driver whose session was simulated has a trace of where the car really was: [seconds, fraction of the lap | null]
  if (Array.isArray(driver.trace) && driver.trace.length > 1) {
    const tr = driver.trace;
    let lo = 0, hi = tr.length - 1;
    if (time < tr[0][0] || time > tr[hi][0]) return null;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (tr[mid][0] <= time) lo = mid; else hi = mid; }
    const a = tr[lo], b = tr[hi];
    if (a[1] == null) return null;
    let frac = a[1];
    if (b[1] != null && b[0] > a[0]) { let d = b[1] - a[1]; if (d < -0.5) d += 1; if (d > 0.5) d -= 1; frac = a[1] + d * Math.min(1, (time - a[0]) / (b[0] - a[0])); }
    return { frac: ((frac % 1) + 1) % 1, kind: seg.kind };
  }
  const u = (time - seg.start) / Math.max(0.001, seg.end - seg.start);
  let frac = seg.kind === 'out' ? 0.03 + 0.97 * u : seg.kind === 'in' ? 0.9 * u : u;
  if (seg.kind === 'void') {
    // a deleted lap goes on gently from the place where it was deleted to the line
    const from = rivalPosition(driver, seg.start - 1e-3, sectorCuts)?.frac ?? 0;
    frac = from + (1 - from) * u;
  } else if (seg.kind === 'flying') {
    const lap = driver.laps.find(l => (l.start ?? l.at - l.time) <= time && time < l.at);
    if (lap && Array.isArray(lap.sectors) && lap.sectors.length === 3) {
      const t = time - (lap.start ?? lap.at - lap.time), cuts = [0, ...sectorCuts, 1];
      let acc = 0;
      for (let i = 0; i < 3; i++) {
        if (t <= acc + lap.sectors[i] || i === 2) { frac = cuts[i] + (cuts[i + 1] - cuts[i]) * Math.min(1, Math.max(0, (t - acc) / Math.max(0.001, lap.sectors[i]))); break; }
        acc += lap.sectors[i];
      }
    }
  }
  return { frac: Math.min(0.999, Math.max(0, frac)), kind: seg.kind };
}

// ── League qualifying in three parts (Q1, Q2, Q3), as in Formula 1 ──
// When a part's time is up, every lap begun in it is finished and counted for it; then the slowest cars of the part are
// out, keep their places on the grid and leave the track. The same rule is in season.py (knockout_order).
// `entries`: [{id, laps:[{start, at, time}]}] with timed laps only, in session seconds. After `upto` cuts: the cars still
// in by their time in the current part, then the cars that are out, the later part first.
export function knockoutOrder(entries, ko, upto = ko.cuts.length) {
  const bounds = [0, ...ko.cuts, Infinity], laps = new Map(entries.map(e => [e.id, e.laps]));
  const byId = (a, b) => a < b ? -1 : a > b ? 1 : 0;
  let active = [...laps.keys()].sort(byId), rank = new Map(active.map((id, n) => [id, n])), gone = [];
  for (let part = 0; part <= upto; part++) {
    const lo = bounds[part], hi = bounds[part + 1], best = new Map();
    for (const id of active) {
      for (const l of laps.get(id)) if (l.start >= lo && l.start < hi) {
        const b = best.get(id);
        if (!b || l.time < b.time || (l.time === b.time && l.at < b.at)) best.set(id, l);
      }
    }
    const order = active.slice().sort((a, b) => {
      const x = best.get(a), y = best.get(b);
      return (!x - !y) || (x && y ? (x.time - y.time) || (x.at - y.at) : 0) || (rank.get(a) - rank.get(b)) || byId(a, b);
    });
    rank = new Map(order.map((id, n) => [id, n]));
    const rows = order.map(id => ({ id, time: best.get(id)?.time ?? null, part: part + 1, out: false }));
    if (part === upto) return [...rows, ...gone];
    const drop = ko.drop[part], cut = rows.slice(rows.length - drop);
    for (const r of cut) r.out = true;
    gone = [...cut, ...gone];
    active = order.slice(0, order.length - drop);
  }
  return gone;
}

// Which part of the qualifying is being driven at `elapsed`, with the cuts whose result is known by then.
export function knockoutPart(ko, decided, elapsed) {
  const known = (decided || []).filter(d => d.at <= elapsed + 1e-6).length;
  const next = ko.cuts[known];
  return { part: known + 1, known, until: next ?? null, waiting: next != null && elapsed >= next };
}

// The field as it can be shown at `elapsed`: a rival that is out has no more laps and leaves the track after the cut.
export function knockoutField(field, ko, decided, elapsed) {
  const out = new Map();
  for (const [k, d] of (decided || []).entries()) if (d.at <= elapsed + 1e-6) for (const id of d.out) out.set(id, ko.cuts[k]);
  if (!out.size) return field;
  return field.map(r => {
    const cut = out.get(r.id);
    if (cut == null) return r;
    const gone = (decided.find(d => d.out.includes(r.id)) || {}).at ?? cut;
    return { ...r, knocked: true, laps: r.laps.filter(l => (l.start ?? l.at - l.time) < cut),
      segments: (r.segments || []).filter(s => s.start < gone).map(s => s.end > gone && s.start >= cut && (s.kind === 'out' || s.kind === 'flying') ? { ...s, end: gone } : s) };
  });
}

// The classification rows re-ordered by the parts of the qualifying: the time of each car in the part that places it,
// and the cars that are out with their place kept. `laps`: id -> timed laps (as in knockoutOrder) known at this moment.
export function knockoutRows(rows, laps, ko, known, playerId) {
  const entries = rows.map(r => ({ id: r.pid, laps: laps.get(r.pid) || [] }));
  const order = knockoutOrder(entries, ko, known);
  // the gap of each car is to the fastest of the whole part that placed it, not only of the cars that went out there
  const byId = new Map(rows.map(r => [r.pid, r])), lead = new Map();
  for (let part = 1; part <= known + 1; part++) lead.set(part, knockoutOrder(entries, ko, part - 1)[0]?.time ?? null);
  const mine = order.find(o => o.id === playerId);
  return order.map((o, i) => ({ ...byId.get(o.id), best: o.time, position: i + 1, part: o.part, knocked: o.out,
    status: o.out ? 'knocked' : byId.get(o.id).status,
    gap: o.time != null && lead.get(o.part) != null ? o.time - lead.get(o.part) : null,
    toPlayer: o.time != null && mine?.time != null && mine.part === o.part ? o.time - mine.time : null }));
}

export const knockoutTeamLaps = (r, time, zero) => r.laps.filter(l => l.valid && !l.out && !l.pit && !l.pen && l.t0 + l.time <= time + 1e-6)
  .map(l => ({ start: l.t0 - zero, at: l.t0 + l.time - zero, time: l.time }));
export const knockoutFieldLaps = (b, elapsed) => b.laps.filter(l => l.valid && l.at <= elapsed + 1e-6)
  .map(l => ({ start: l.start ?? l.at - l.time, at: l.at, time: l.time }));

// Run after every step of the simulation (RunGroup.afterStep). `K`: {ko, field, zero, decided}; `entries`: the team's
// cars [{key, run}]. Once a part's time is up and every lap begun in it is over, the slowest cars of the part are out:
// ours stop where they are (Run.knockOut), the rivals that are out leave the track in the replay (knockoutField).
export function knockoutStep(K, entries) {
  if (!K || K.decided.length >= K.ko.cuts.length) return null;
  const live = entries.filter(e => !e.run.done); if (!live.length) return null;
  const t = Math.max(...live.map(e => e.run.t)) - K.zero, k = K.decided.length, cut = K.ko.cuts[k];
  // like in Formula 1: when the time of the part is up, a car that is not on a timed lap goes back to the box at once
  if (t >= cut) for (const e of live) {
    const r = e.run;
    if (r.waiting !== 'service' && !r.pitState && r.pitRequest !== true && !r.timedLapBefore(K.zero + cut)) r.pitRequest = true;
  }
  if (t < cut || live.some(e => e.run.timedLapBefore(K.zero + cut))) return null;
  const gone = new Set(K.decided.flatMap(d => d.out));
  if (K.field.some(b => !gone.has(b.id) && b.laps.some(l => l.valid && (l.start ?? l.at - l.time) < cut && l.at > t))) return null;
  const order = knockoutOrder([
    ...K.field.map(b => ({ id: b.id, laps: knockoutFieldLaps(b, t) })),
    ...entries.map(e => ({ id: e.key, laps: knockoutTeamLaps(e.run, t + K.zero, K.zero) })),
  ], K.ko, k + 1);
  const out = order.filter(o => o.out && o.part === k + 1).map(o => o.id);
  const decision = { at: t, out, places: Object.fromEntries(order.map((o, i) => [o.id, i + 1])) };
  K.decided.push(decision);
  for (const e of entries) if (out.includes(e.key)) e.run.knockOut(k + 1);
  return decision;
}

// Between two parts the cars stand in their boxes and the clock does not run: it starts again when the first car is
// released. True from the moment a cut is decided until a car of the team is serviced (released) after it.
export function partBreak(K, entries) {
  if (!K || !K.decided.length) return false;
  const d = K.decided.at(-1), live = entries.filter(e => !e.run.done);
  if (!live.length || !live.every(e => e.run.waiting === 'service')) return false;
  return !entries.some(e => e.run.pits.some(p => p.t > K.zero + d.at + 1e-6));
}
