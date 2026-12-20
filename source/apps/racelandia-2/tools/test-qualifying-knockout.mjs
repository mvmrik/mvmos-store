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
const cuts = [250, 500], duration = 750;

// Rivals with timetables; some laps are begun just before a cut and end after it.
function field(offset, seed, count = 18) {
  let x = seed; const rnd = () => ((x = (x * 1103515245 + 12345) % 2147483648) / 2147483648);
  return Array.from({ length: count }, (_, i) => {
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

const py = (expression, input) => JSON.parse(execFileSync('python3', ['-c', `
import json,sys,importlib.util
spec=importlib.util.spec_from_file_location('season','${new URL('../season.py', import.meta.url).pathname}')
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
a=json.load(sys.stdin);print(json.dumps(${expression}))`], { input: JSON.stringify(input) }));

const sizes = [4, 8, 12, 16, 20];
const rules = py('[m.knockout_rule(size) for size in a]', sizes);
assert.deepEqual(rules.map(({ drop }, i) => [sizes[i] - drop[0], sizes[i] - drop[0] - drop[1]]),
  [[3, 2], [6, 4], [9, 6], [12, 8], [15, 10]]);
const ruleFor = size => ({ cuts, drop: rules[sizes.indexOf(size)].drop });

let knockedSeen = 0;
for (const [offset, seed, size] of [[-1.5, 7, 20], [0, 11, 20], [1.5, 23, 20], [0, 11, 4]]) {
  const ko = ruleFor(size);
  const runs = [11, 12].map(s => new S.Run({ track, setup: { ...S.DEFAULT_SETUP, fuel: 80 }, skills, forecast: S.dryDay({ water: 0 }),
    startHour: 12, laps: 40, compound: 'M', seed: s, lazy: true, duration }));
  const group = new S.RunGroup(runs), entries = [{ key: 'player', run: runs[0] }, { key: 'player2', run: runs[1] }];
  const rivals = field(offset, seed, size - entries.length), K = { ko, field: rivals, zero: runs[0].lightsOut, decided: [] };
  group.afterStep = () => T.knockoutStep(K, entries);
  let steps = 0;
  while (runs.some(r => !r.done)) {
    for (const r of runs) {
      if (r.waiting === 'decide') r.resolve();
      if (r.waiting === 'service') r.service({ fuel: 30 });
    }
    group.step();
    assert.ok(++steps < (duration + 400) / runs[0].dt, 'the session must end');
  }
  for (const [k, d] of K.decided.entries()) {
    const cut = ko.cuts[k];
    assert.ok(d.at >= cut, 'a cut is decided after its time');
    // every lap begun before the cut is over when the cut is decided
    for (const b of rivals) for (const l of b.laps) if (l.valid && l.start < cut && !K.decided.slice(0, k).some(x => x.out.includes(b.id))) assert.ok(l.at <= d.at + 1e-6);
    for (const e of entries) for (const l of e.run.laps) if (l.valid && !l.out && l.t0 - K.zero < cut && (!e.run.knocked || e.run.knocked > k)) assert.ok(l.t0 + l.time - K.zero <= d.at + 1e-6, 'our lap begun before the cut counts for it');
    assert.equal(d.out.length, ko.drop[k]);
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
  const server = py("m.knockout_order(a['entries'], a['ko'])", { entries: all, ko }), browser = T.knockoutOrder(all, ko);
  assert.deepEqual(browser, server);
  for (const e of entries) {
    const row = server.find(r => r.id === e.key);
    if (e.run.knocked) assert.equal(row.part, e.run.knocked, 'the server puts the car out in the same part');
    else if (K.decided.length === 2) assert.equal(row.part, 3);
  }
  console.log(`${size} cars, offset ${offset}: cuts at ${K.decided.map(d => d.at.toFixed(1)).join(', ')}; ` + entries.map(e => `${e.key} ${e.run.knocked ? 'out in Q' + e.run.knocked : 'Q3'} P${server.findIndex(r => r.id === e.key) + 1}`).join(', '));
}
assert.ok(knockedSeen > 0, 'at least one of our cars goes out in these sessions');

// the field shown after a cut: the rivals that are out have no more laps
const ko = ruleFor(20);
const f = field(0, 3), order = T.knockoutOrder(f.map(b => ({ id: b.id, laps: b.laps.filter(l => l.valid) })), ko, 1);
const out = order.filter(o => o.out).map(o => o.id), shown = T.knockoutField(f, ko, [{ at: 270, out }], 300);
for (const b of shown) if (out.includes(b.id)) assert.ok(b.laps.every(l => l.start < 250));
assert.equal(T.knockoutPart(ko, [{ at: 270, out }], 260).part, 1);
assert.equal(T.knockoutPart(ko, [{ at: 270, out }], 271).part, 2);

// Between the parts: every car that is not on a timed lap goes to its box, the break lasts until a car is released,
// and the records of a part count only the laps begun in it.
{
  const ko = ruleFor(4), runs = [21, 22].map(s => new S.Run({ track, setup: { ...S.DEFAULT_SETUP, fuel: 80 }, skills, forecast: S.dryDay({ water: 0 }),
    startHour: 12, laps: 40, compound: 'M', seed: s, lazy: true, duration }));
  const group = new S.RunGroup(runs), entries = [{ key: 'player', run: runs[0] }, { key: 'player2', run: runs[1] }];
  const K = { ko, field: field(0, 5, 2), zero: runs[0].lightsOut, decided: [] };
  group.afterStep = () => T.knockoutStep(K, entries);
  let broke = 0, steps = 0;
  while (runs.some(r => !r.done) && K.decided.length < 2) {
    for (const r of runs) if (r.waiting === 'decide') r.resolve();
    if (T.partBreak(K, entries)) {
      broke++;
      const live = entries.filter(e => !e.run.done);
      assert.ok(live.every(e => e.run.waiting === 'service'), 'in the break every car stands in its box');
      live[0].run.service({ fuel: 30 }); // released: the break is over
      assert.ok(!T.partBreak(K, entries), 'the break ends with the first release');
    } else for (const r of runs) if (r.waiting === 'service' && r.t - K.zero < K.ko.cuts[K.decided.length]) r.service({ fuel: 30 });
    group.step();
    assert.ok(++steps < 3 * (duration + 400) / runs[0].dt, 'the session must end');
  }
  assert.ok(broke > 0, 'a break between the parts was seen');
}
console.log('qualifying knockout ok');
