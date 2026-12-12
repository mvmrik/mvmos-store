// Run with: node apps/racelandia-2/tools/test-qualifying-knockout.mjs
// League qualifying in three parts: the team's cars are judged at each cut with the field, a lap begun before a cut
// is finished first, a car that is out stops, and the server (season.knockout_order) gives the same grid.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

const dir = new URL('../public/', import.meta.url);
const S = await import('data:text/javascript;base64,' + fs.readFileSync(new URL('sim.js', dir)).toString('base64'));
const T = await import(new URL('timing.js', dir));
const track = S.buildTrack(S.TRACKS.test);
const skills = Object.fromEntries(Object.keys(S.DEFAULT_SKILLS).map(k => [k, 60]));
const ko = { cuts: [250, 500], drop: [5, 5] }, duration = 750;

// eighteen rivals with timetables; some laps are begun just before a cut and end after it
function field(offset, seed) {
  let x = seed; const rnd = () => ((x = (x * 1103515245 + 12345) % 2147483648) / 2147483648);
  return Array.from({ length: 18 }, (_, i) => {
    const laps = [];
    for (const [a, b] of [[0, 250], [250, 500], [500, 750]]) {
      let at = a + 20 + rnd() * 60;
      while (true) {
        const time = +(61 + offset + rnd() * 3).toFixed(3);
        if (at >= b - (b === 750 ? time : 0)) break;
        laps.push({ start: +at.toFixed(3), at: +(at + time).toFixed(3), time, valid: rnd() > .05 });
        at += time + (rnd() < .3 ? 70 : 0);
      }
    }
    return { id: 'r' + String(i).padStart(2, '0'), laps };
  });
}

const py = (entries) => JSON.parse(execFileSync('python3', ['-c', `
import json,sys,importlib.util
spec=importlib.util.spec_from_file_location('season','${new URL('../season.py', import.meta.url).pathname}')
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
a=json.load(sys.stdin);print(json.dumps(m.knockout_order(a['entries'],a['ko'])))`], { input: JSON.stringify({ entries, ko }) }));

let knockedSeen = 0;
for (const [offset, seed] of [[-1.5, 7], [0, 11], [1.5, 23]]) {
  const runs = [11, 12].map(s => new S.Run({ track, setup: { ...S.DEFAULT_SETUP, fuel: 80 }, skills, forecast: S.dryDay({ water: 0 }),
    startHour: 12, laps: 40, compound: 'M', seed: s, lazy: true, duration }));
  const group = new S.RunGroup(runs), entries = [{ key: 'player', run: runs[0] }, { key: 'player2', run: runs[1] }];
  const rivals = field(offset, seed), K = { ko, field: rivals, zero: runs[0].lightsOut, decided: [] };
  group.afterStep = () => T.knockoutStep(K, entries);
  while (runs.some(r => !r.done)) {
    for (const r of runs) if (r.waiting === 'decide') r.resolve();
    group.step();
    assert.ok(runs[0].t < duration + 400, 'the session must end');
  }
  for (const [k, d] of K.decided.entries()) {
    const cut = ko.cuts[k];
    assert.ok(d.at >= cut, 'a cut is decided after its time');
    // every lap begun before the cut is over when the cut is decided
    for (const b of rivals) for (const l of b.laps) if (l.valid && l.start < cut && !K.decided.slice(0, k).some(x => x.out.includes(b.id))) assert.ok(l.at <= d.at + 1e-6);
    for (const e of entries) for (const l of e.run.laps) if (l.valid && !l.out && l.t0 - K.zero < cut && (!e.run.knocked || e.run.knocked > k)) assert.ok(l.t0 + l.time - K.zero <= d.at + 1e-6, 'our lap begun before the cut counts for it');
    assert.equal(d.out.length, 5);
  }
  for (const e of entries) {
    if (!e.run.knocked) continue;
    knockedSeen++;
    const d = K.decided[e.run.knocked - 1];
    assert.ok(d.out.includes(e.key));
    assert.ok(Math.abs(e.run.finishT - K.zero - d.at) < .01, 'a car that is out stops at the cut');
    assert.ok(e.run.laps.every(l => l.t0 + l.time <= e.run.finishT + 1e-6));
  }
  // what the server knows: the reported laps, placed from the first lap's start and the lap times
  const report = r => { let at = r.laps[0]?.t0 ?? 0; return r.laps.map(l => { const row = { start: at - K.zero, time: +l.time.toFixed(3), valid: l.valid && !l.out && !l.pit && !l.pen }; at += row.time; row.at = at - K.zero; return row; }).filter(l => l.valid); };
  const all = [...rivals.map(b => ({ id: b.id, laps: b.laps.filter(l => l.valid) })), ...entries.map(e => ({ id: e.key, laps: report(e.run) }))];
  const server = py(all), browser = T.knockoutOrder(all, ko);
  assert.deepEqual(browser, server);
  for (const e of entries) {
    const row = server.find(r => r.id === e.key);
    if (e.run.knocked) assert.equal(row.part, e.run.knocked, 'the server puts the car out in the same part');
    else if (K.decided.length === 2) assert.equal(row.part, 3);
  }
  console.log(`offset ${offset}: cuts at ${K.decided.map(d => d.at.toFixed(1)).join(', ')}; ` + entries.map(e => `${e.key} ${e.run.knocked ? 'out in Q' + e.run.knocked : 'Q3'} P${server.findIndex(r => r.id === e.key) + 1}`).join(', '));
}
assert.ok(knockedSeen > 0, 'at least one of our cars goes out in these sessions');

// the field shown after a cut: the rivals that are out have no more laps
const f = field(0, 3), order = T.knockoutOrder(f.map(b => ({ id: b.id, laps: b.laps.filter(l => l.valid) })), ko, 1);
const out = order.filter(o => o.out).map(o => o.id), shown = T.knockoutField(f, ko, [{ at: 270, out }], 300);
for (const b of shown) if (out.includes(b.id)) assert.ok(b.laps.every(l => l.start < 250));
assert.equal(T.knockoutPart(ko, [{ at: 270, out }], 260).part, 1);
assert.equal(T.knockoutPart(ko, [{ at: 270, out }], 271).part, 2);
console.log('qualifying knockout ok');
