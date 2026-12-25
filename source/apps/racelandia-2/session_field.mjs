// The computer drivers of a practice or a qualifying drive their sessions for real: the same car physics as the
// player's (public/sim.js), the same decisions (tyres, when to go to the box, the battery charge laps, one
// fast lap), only nobody steers and nobody sees them unless the player picks one to watch.
//
// Run with: node session_field.mjs < job.json > field.json   (see session_field.py)
// Every driver is a pure function of the job, so the result can be stored and replayed.
import fs from 'node:fs';

const DIR = new URL('.', import.meta.url);
const S = await import('data:text/javascript;base64,' + fs.readFileSync(new URL('public/sim.js', DIR)).toString('base64'));

const job = JSON.parse(fs.readFileSync(0, 'utf8'));
const span = job.duration;
const ko = job.knockout || null;
const trackDef = job.track;
const track = S.buildTrack({ id: trackDef.id, points: trackDef.points, width: trackDef.width, runoff: trackDef.runoff, sectors: trackDef.sectors, start: trackDef.start, grandstands: trackDef.grandstands });
const forecast = job.forecast;
// A rival judges the track when he leaves the box: the water on it then (it dries by itself once the rain has stopped).
const waterAtSession = t => S.condAt(forecast, (job.hour_frac ?? job.hour) + t / 3600).water || 0;
const wetAt = t => { const w = waterAtSession(t); return w > 1.1 ? 'W' : w > 0.15 ? 'I' : null; };
const round = (x, n = 3) => Math.round(x * 10 ** n) / 10 ** n;

// A rival's car is described by one level (the stock car is 20). One step of it is worth about 0.125 % of the lap:
// calibrated with this very simulation (see session_field.py), the same scale the old timetable used.
function carMods(level) {
  const c = (level - 20) / 8;
  return { pIce: 1 + 0.12 * c, fuelK: 1, vmax: 1, gearK: 1, ersPK: 1, ersK: 1, brakeK: 1, brakeWear: 1, suspK: 1 + 0.04 * c, floorK: 1 + 0.10 * c, fw: 1 + 0.06 * c, rw: 1 + 0.06 * c, cdw: 1, mass: 0 };
}

// What the driver means to do: when to leave the box, on which tyres and how many timed laps to drive.
// `L` is the lap the driver expects to be doing in this session.
function plan(rnd, L) {
  const exits = [];
  const pick = list => list[Math.floor(rnd() * list.length)];
  const uni = (a, b) => a + (b - a) * rnd();
  const dry = job.phase === 'qualifying' ? ['S', 'S', 'M'] : ['S', 'M', 'M', 'H'];
  const tyre = at => wetAt(at) || pick(dry);
  if (ko) {
    const bounds = [0, ...ko.cuts, span];
    for (let part = 0; part < bounds.length - 1; part++) {
      const a = bounds[part], b = bounds[part + 1];
      // after a cut, the laps begun in the old part are finished first: the next runs start once those are in
      const earliest = part === 0 ? a + uni(3, 40) : a + L * 1.3 + uni(0, 45);
      // the first run leaves early and sets a time; the last timed lap must be begun before the cut
      const n = 1 + Math.floor(rnd() * 2);
      const latest1 = b - (L * 1.15 + (n - 1) * L) - 5;
      const at1 = Math.max(exits.at(-1)?.at + 1 || 0, Math.min(earliest, Math.max(a, latest1)));
      exits.push({ at: at1, compound: tyre(at1), n, part, optional: false });
      // a second run is only driven when the first time is not safe (see `take` and session_field.py)
      const n2 = 1 + Math.floor(rnd() * 2), between = uni(20, 70);
      const at2 = at1 + L * 1.15 + n * L + L * 1.1 + between, latest2 = b - (L * 1.15 + (n2 - 1) * L) - 5;
      const compound2 = tyre(at2);
      if (at2 <= latest2) exits.push({ at: at2, compound: compound2, n: n2, part, optional: true });
    }
  } else {
    let at = uni(3, 90);
    while (at < span - L * 2.2) {
      const n = 2 + Math.floor(rnd() * 2);
      exits.push({ at, compound: tyre(at), n });
      at += L * 1.15 + n * L + L * 1.1 + uni(30, 85);
    }
  }
  return exits;
}

// `job.take[id]`: the parts in which this driver goes out a second time because his first time is not safe
function drive(r) {
  const rnd = S.rng((job.seed ^ r.seed) >>> 0 || 1);
  const L = r.lap;                                  // the lap this driver is expected to do
  const exits = plan(rnd, L);
  if (!exits.length) exits.push({ at: 3, compound: wetAt(3) || 'M', n: 1 });
  const burn = 0.19 * (track.len / 1000);            // kg of fuel per lap
  const lapsPlanned = exits.reduce((sum, e) => sum + e.n + 2, 0);
  const setup = { ...S.DEFAULT_SETUP, fuel: Math.max(6, Math.min(S.DEFAULT_SETUP.fuel, Math.ceil(lapsPlanned * burn * 1.35 + 2))) };
  const opts = {
    track, setup, skills: r.skills, forecast, startHour: job.hour_frac ?? job.hour, laps: 80, compound: exits[0].compound, seed: r.seed,
    mods: carMods(r.car), character: r.character || undefined, energy: 100, energyCost: 0, race: false, lockedSetup: job.phase === 'qualifying',
    duration: span, parts: {}, lazy: true, ersVersion: job.ers_version || 3,
  };
  const run = new S.Run(opts);
  run.launchAt += exits[0].at;                      // the first run begins when the plan says
  const zero = run.lightsOut;
  const trace = [];
  let sampleAt = 0, x = 0, since = 0, lapsSeen = 0, limit = span + 600;
  const timedSince = () => run.laps.slice(since).filter(l => l.valid && !l.out && !l.pit).length;
  while (!run.done && run.t < limit) {
    if (run.waiting === 'decide') { run.resolve(); continue; }
    if (run.waiting === 'service') {
      let j = x + 1;
      while (exits[j] && exits[j].optional && !(job.take?.[r.id] || []).includes(exits[j].part)) j++;
      const e = exits[j];
      const left = span - (run.t - zero);
      if (!e || left < L * 2.3 || run.fuel < burn * 2.4) { run.service({ retire: true }); break; }
      x = j;
      since = run.laps.length;
      // the garage time between the runs: the stop itself is about 2 s, the rest is the wait for the planned moment
      const hold = Math.max(0, e.at - (run.t - zero) - 2);
      run.service({ compound: e.compound, hold, fuel: 0 });
      continue;
    }
    run.step();
    if (run.laps.length !== lapsSeen) {
      lapsSeen = run.laps.length;
      // the call to the box is made at the start of the lap that will end in it
      const e = exits[x], count = run.laps.length - since;
      if (!run.pitState && (timedSince() >= e.n || count >= e.n + 3 || run.fuel < burn * 2.2)) run.pitRequest = true;
    }
    if (run.t >= sampleAt) {
      sampleAt = run.t + 1.5;
      const on = !run.pitState && run.sub !== 'service' && run.state === 'going';
      // the garage is only marked where the car leaves the track
      if (on) trace.push([round(run.t - zero, 1), round(run.idx / track.N, 4)]);
      else if (trace.length && trace.at(-1)[1] != null) trace.push([round(run.t - zero, 1), null]);
    }
  }
  return pack(r, run, zero, trace, setup, opts, exits);
}

// The laps as the timing screens know them (seconds of the session from the lights), the segments of the stints
// and a coarse trace of where the car was.
function pack(r, run, zero, trace, setup, opts, exits) {
  const kind = new Map();
  for (const e of run.events) if (e.type === 'lapkind') kind.set(e.lap, e.kind);
  const lost = (lap, from, to) => run.events.find(e => e.t >= from && e.t <= to && ['limits', 'crash', 'recovering', 'recovery', 'fuel'].includes(e.type));
  const laps = [], segments = [];
  const seg = (k, start, end, compound) => { if (end > start + 1e-6) segments.push({ kind: k, start: round(start), end: round(Math.min(end, span + 400)), compound }); };
  let at = 0;
  for (const l of run.laps) {
    const start = l.t0 - zero, end = start + l.time;
    if (start > at + 1e-3) seg('pit', at, start, l.compound);
    if (l.out || kind.get(l.n) === 'charge') seg('out', start, end, l.compound);
    else if (l.pit) {
      // the lap into the box ends where the car stops; it stands there until it drives out again
      const stop = run.events.find(e => e.type === 'pit-stop' && e.lap === l.n), exit = run.events.find(e => e.type === 'pit-out' && e.lap === l.n);
      const parked = stop ? stop.t - zero : end, gone = exit ? exit.t - zero : end;
      seg('in', start, parked, l.compound); seg('pit', parked, gone, l.compound); seg('out', gone, end, l.compound);
    }
    else {
      const sectors = l.sectors.map(v => round(v));
      const lap = { start: round(start), at: round(end), time: round(l.time), sectors, compound: l.compound, valid: !!l.valid };
      if (l.valid) seg('flying', start, end, l.compound);
      else {
        const hit = lost(l.n, l.t0, l.t0 + l.time);
        const gone = hit ? hit.t - zero : start + l.time * 0.5;
        lap.void = round(gone);
        seg('flying', start, gone, l.compound); seg('void', gone, end, l.compound);
      }
      laps.push(lap);
    }
    at = end;
  }
  // a driver who has no more runs stays in the garage to the end of the session; the lap into the box was never closed
  const lastStop = run.events.findLast(e => e.type === 'pit-stop');
  if (lastStop && lastStop.t - zero > at + 1e-3) { seg('in', at, lastStop.t - zero, run.compoundNow); at = lastStop.t - zero; }
  const finish = at;
  if (finish < span) seg('pit', finish, span, run.compoundNow);
  return {
    id: r.id, laps, segments, trace,
    // enough to drive the same session again in the browser, when the driver is picked to be watched
    replay: { seed: opts.seed, setup, compound: opts.compound, mods: opts.mods, skills: r.skills, character: r.character || null, launchAt: exits[0].at, inputs: run.inputs, fuel: round(setup.fuel, 1) },
    stats: { laps: run.laps.length, pits: run.pits.length, steps: Math.round(run.t * 240) },
  };
}

const out = job.rivals.map(drive);
process.stdout.write(JSON.stringify(out));
