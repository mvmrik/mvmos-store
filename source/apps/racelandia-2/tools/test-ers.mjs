import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const source = readFileSync(new URL('../public/race.js', import.meta.url));
const { Race } = await import('data:text/javascript;base64,' + source.toString('base64'));
const profile = JSON.parse(readFileSync(new URL('../public/race-profile.json', import.meta.url)));
const entries = ['leader', 'player'].map((id, grid) => ({
  id, grid, mine: id === 'player', reaction: 0, target: 65, care: .5,
  compound: 'M', fuel: 80, pit_lap: 0,
}));
const cfg = { entries, profile, ers: true, incidents: [], laps: 6, lights: 0,
  fuel_rate: 0, fuel_k: 0, wear_scale: 0, interpolate_speed: true };

function atLine(gap, crossing) {
  const race = new Race({ ...cfg, profile: { ...profile, speeds: profile.speeds.map(() => 60) } });
  const [leader, player] = race.cars;
  race.t = 60;
  Object.assign(leader, { p: race.length + 80, v: 60, laps: 1, ers_line: crossing - gap });
  Object.assign(player, { p: race.length - 3, v: 60, ers_charge: 3 });
  race.step();
  return race;
}

const time = atLine(Infinity, 0).by_id.player.ers_line;
const eligible = atLine(1, time);
const outside = atLine(1.001, time);
assert.equal(eligible.by_id.player.ers_overtake, true);
assert.equal(outside.by_id.player.ers_overtake, false);
eligible.step();
outside.step();
assert.ok(eligible.by_id.player.ers_spent > outside.by_id.player.ers_spent);
assert.ok(eligible.by_id.player.v > outside.by_id.player.v);
const empty = atLine(1, time);
empty.by_id.player.ers_charge = 0;
empty.step();
assert.equal(empty.by_id.player.ers_spent, 0);
eligible.sc_until = eligible.t + 5;
const neutralCharge = eligible.by_id.player.ers_charge;
eligible.step();
assert.equal(eligible.by_id.player.ers_charge, neutralCharge);

const solo = { ...cfg, entries: [entries[1]] };
const race = new Race(solo);
const legacy = new Race({ ...solo, ers: false });
const kart = new Race({ ...solo, kart: true });
assert.equal(kart.ers, false);
const driver = race.by_id.player;
let charged = false;
let deployed = false;
while (!race.done) {
  race.step();
  if (!driver.laps && driver.ers_charge > 1) charged = true;
  if (driver.laps === 1 && driver.ers_spent > 0) deployed = true;
  assert.ok(driver.ers_charge >= 0 && driver.ers_charge <= driver.ers_capacity);
}
while (!legacy.done) legacy.step();
assert.ok(charged && deployed);
assert.equal(race.laps_by.player[0].time, legacy.laps_by.player[0].time);
assert.ok(race.laps_by.player[1].time < legacy.laps_by.player[1].time);

const repaired = new Race({ ...solo, spares: { spare: 0 }, ers_spares: { spare: { ersK: 1.25, ersPK: 1.5 } },
  entries: [{ ...entries[1], parts: { battery: .8 } }] }, [{ t: 0, service: { battery: 'spare' } }]);
const serviced = repaired.by_id.player;
assert.ok(serviced.ers_capacity < 4);
while (!repaired.done && !serviced.stops) repaired.step();
assert.equal(serviced.stops, 1);
assert.equal(serviced.ers_capacity, 5);
assert.equal(serviced.ers_power, .18);

const advanced = { ...cfg, ers_version: 2, ers_lines: {detection: .20, activation: .23} };
// Lab design with performance 126 and efficiency 95, from a stock grade of 50.
const designed = { ersK: 1.27, ersPK: 1.38 };
function atActivation(gap, driver = {}, speed = 70) {
  const race = new Race({ ...advanced, entries: [entries[0], {...entries[1], ...driver}],
    profile: { ...profile, speeds: profile.speeds.map(() => speed) } });
  const [leader, player] = race.cars;
  const activation = race.length * race.ersLines.activation;
  race.t = 60;
  Object.assign(leader, { p: activation + 100, v: speed, ers_detection: [0, 55] });
  Object.assign(player, { p: activation - 3, v: speed, ers_detection: [0, 55 + gap] });
  return race;
}
const insideGate = atActivation(1), outsideGate = atActivation(1.001);
assert.equal(insideGate.by_id.player.ers_overtake, false);
insideGate.step();
outsideGate.step();
assert.equal(insideGate.by_id.player.ers_overtake, true);
assert.equal(outsideGate.by_id.player.ers_overtake, false);
insideGate.step();
outsideGate.step();
assert.ok(insideGate.by_id.player.ers_kw > outsideGate.by_id.player.ers_kw);
assert.ok(insideGate.by_id.player.v > outsideGate.by_id.player.v);
const eliteDriver = {racecraft: .926, ers_design: designed};
const eliteRace = atActivation(1, eliteDriver);
const stockRace = atActivation(1, {racecraft: .926});
const weakRace = atActivation(1, {racecraft: .45, ers_design: designed});
for (const race of [eliteRace, stockRace, weakRace]) {
  race.step();
  race.step();
}
assert.equal(eliteRace.by_id.player.ers_capacity, 4);
assert.ok(eliteRace.by_id.player.ers_kw <= 350);
assert.ok(eliteRace.by_id.player.ers_kw > stockRace.by_id.player.ers_kw);
assert.ok(eliteRace.by_id.player.ers_kw > weakRace.by_id.player.ers_kw);
const fastAttack = atActivation(1, eliteDriver, 92);
const fastStandard = atActivation(1.001, eliteDriver, 92);
for (const race of [fastAttack, fastStandard]) {
  race.step();
  race.step();
}
assert.ok(fastAttack.by_id.player.ers_kw - fastStandard.by_id.player.ers_kw > 150);
const worn = atActivation(1, {...eliteDriver, parts: {battery: .5}});
assert.equal(worn.by_id.player.ers_capacity, 3);
assert.ok(worn.by_id.player.ers_power < eliteRace.by_id.player.ers_power);
const saving = atActivation(1.001);
saving.by_id.player.ers_push = false;
saving.step();
saving.step();
assert.equal(saving.by_id.player.ers_kw, 0);
assert.ok(outsideGate.by_id.player.v > saving.by_id.player.v);
const stored = insideGate.by_id.player.ers_charge;
insideGate.sc_until = insideGate.t + 5;
insideGate.step();
assert.equal(insideGate.by_id.player.ers_overtake, false);
assert.equal(insideGate.by_id.player.ers_kw, 0);
assert.equal(insideGate.by_id.player.ers_charge, stored);

const trafficCfg = { ...advanced, traffic_version: 7 };
const field = new Race(trafficCfg);
const fields = ['p', 'v', 'ers_charge', 'ers_spent', 'ers_push', 'ers_overtake', 'ers_kw', 'ers_harvested'];
const samples = [];
for (let step = 0; step < 3000; step++) {
  field.step();
  if (step % 10 === 0) samples.push(field.cars.map(car => fields.map(key => car[key])));
}
const engine = fileURLToPath(new URL('../race_engine.py', import.meta.url));
const python = spawnSync('python3', ['-c', `
import importlib.util, json, sys
spec = importlib.util.spec_from_file_location('engine', sys.argv[1])
engine = importlib.util.module_from_spec(spec)
spec.loader.exec_module(engine)
cfg, fields = json.load(sys.stdin)
race = engine.Race(cfg)
samples = []
for step in range(3000):
    race.step()
    if step % 10 == 0:
        samples.append([[car[key] for key in fields] for car in race.cars])
json.dump(samples, sys.stdout)
`, engine], { input: JSON.stringify([trafficCfg, fields]), encoding: 'utf8' });
assert.equal(python.status, 0, python.stderr);
const server = JSON.parse(python.stdout);
for (const [step, cars] of samples.entries()) {
  for (const [car, states] of cars.entries()) {
    for (const [index, value] of states.entries()) {
      const expected = server[step][car][index];
      if (typeof value === 'boolean') assert.equal(value, expected);
      else assert.ok(Math.abs(value - expected) < 1e-6, `Step ${step}, car ${car}, ${fields[index]}: browser ${value}, Python ${expected}`);
    }
  }
}
console.log('PASS: separate detection and activation, extra overtaking power, power-free saving, neutralisation, battery swap and engine parity');

const simSource = readFileSync(new URL('../public/sim.js', import.meta.url));
const S = await import('data:text/javascript;base64,' + simSource.toString('base64'));
const tracks = JSON.parse(readFileSync(new URL('../public/tracks.json', import.meta.url)));
const practice = new S.Run({
  track: S.buildTrack(tracks.monza), setup: { ...S.DEFAULT_SETUP, fuel: 60 },
  skills: S.DEFAULT_SKILLS, forecast: S.dryDay(), startHour: 12, laps: 4,
  compound: 'M', seed: 214, lazy: true,
});
let minimumCharge = 1;
let recoveredUnderBraking = false;
while (!practice.done && practice.lap < 3 && practice.t < 400) {
  const previous = practice.ers;
  practice.step();
  assert.ok(practice.ers >= 0 && practice.ers <= practice.ersMax + 1e-8);
  if (practice.lap === 0) assert.equal(practice.ersDep, 0);
  if (practice.lap === 2) {
    minimumCharge = Math.min(minimumCharge, practice.ers / practice.ersMax);
    if (practice.brk > .1 && practice.ers > previous) recoveredUnderBraking = true;
  }
}
assert.ok(practice.lap >= 3);
assert.ok(minimumCharge < .85, 'Several flying laps must draw down more than a few percent');
assert.ok(recoveredUnderBraking);
console.log('PASS: preparation lap preserves charge, flying laps spend energy and braking restores it');

function measureFlyingLap(ers, skill, design) {
  const run = new S.Run({
    track: S.buildTrack(tracks.monza), setup: { ...S.DEFAULT_SETUP, fuel: 60 },
    skills: Object.fromEntries(Object.keys(S.DEFAULT_SKILLS).map(key => [key, skill])),
    forecast: S.dryDay(), startHour: 12, laps: 4, compound: 'M', seed: 214, lazy: true,
    ersVersion: 2, mods: design,
  });
  if (!ers) run.pErs = 0;
  let minimum = 1, peak = 0, brake = false, clip = false, runUp = false;
  while (!run.done && run.lap < 2 && run.t < 400) {
    run.step();
    assert.ok(run.ers >= 0 && run.ers <= run.ersMax + 1e-8);
    if (run.lap === 0) {
      // the out lap only deploys in the run-up to the line (the attack zone), never earlier
      if (run.ersState === 'power') { assert.ok(run.idx >= run.attackIdx, 'out lap deploys only in the run-up'); runUp = true; }
      if (run.ersState === 'clip') clip = true;
    }
    if (run.lap === 1) {
      minimum = Math.min(minimum, run.ers / run.ersMax);
      peak = Math.max(peak, run.ersKW);
      if (run.ersState === 'brake') brake = true;
    }
  }
  assert.equal(run.ersFrames.length, run.frames.length / run.FRAME * 4);
  return { lap: run.laps[1], minimum, peak, brake, clip, runUp };
}
const elite = measureFlyingLap(true, 100, designed);
const weak = measureFlyingLap(true, 45, designed);
const stock = measureFlyingLap(true, 100, {});
const engineOnly = measureFlyingLap(false, 100, designed);
assert.ok(elite.peak > weak.peak && elite.peak > stock.peak);
assert.ok(elite.lap.time < stock.lap.time, `Developed battery lap ${elite.lap.time}, stock battery lap ${stock.lap.time}`);
assert.ok(elite.minimum < .30 && elite.brake && elite.clip && elite.runUp, "the out lap deploys in the run-up");
assert.ok(elite.lap.ersSpent > 5 && elite.lap.ersRecovered > 2);
assert.ok(elite.lap.time < engineOnly.lap.time - .5, `ERS lap ${elite.lap.time}, engine-only lap ${engineOnly.lap.time}`);
console.log(`PASS: developed battery on Monza saves ${(engineOnly.lap.time - elite.lap.time).toFixed(2)} s vs engine only and ${(stock.lap.time - elite.lap.time).toFixed(2)} s vs stock; peak ${elite.peak.toFixed(0)} kW, minimum ${(elite.minimum * 100).toFixed(0)}%, used ${elite.lap.ersSpent.toFixed(2)} MJ, recovered ${elite.lap.ersRecovered.toFixed(2)} MJ`);

const session = new S.Run({
  track: S.buildTrack(tracks.monza), setup: { ...S.DEFAULT_SETUP, fuel: 60 },
  skills: Object.fromEntries(Object.keys(S.DEFAULT_SKILLS).map(key => [key, 100])),
  forecast: S.dryDay(), startHour: 12, laps: 4, compound: 'M', seed: 214, lazy: true,
  ersVersion: 3, mods: designed,
});
let warmUp = false, finishRunUp = false, savingTyres = false;
const wearAtStart = [];
while (!session.done && session.lap < 3 && session.t < 500) {
  if (session.waiting === 'decide') session.resolve();
  const lap = session.lap;
  session.step();
  if (session.lap !== lap) wearAtStart[session.lap] = session.wear.reduce((sum, wear) => sum + wear, 0);
  if (session.lapKind === 'out' && !session.pitState) {
    warmUp ||= session.easy && session.idx < session.attackIdx;
    finishRunUp ||= !session.easy && session.idx >= session.attackIdx;
  }
  if (session.lapKind === 'charge') {
    savingTyres ||= session.easy && session.ersKW < 0;
    assert.equal(session.ersDep, 0);
    assert.equal(session.timedLapBefore(session.t + 1), false);
  }
}
assert.ok(warmUp && finishRunUp && savingTyres);
assert.ok(session.laps[1].valid && !session.laps[2].valid);
assert.equal(session.laps[2].ersSpent, 0);
assert.ok(session.laps[2].ersRecovered > 0);
const timingSource = readFileSync(new URL('../public/timing.js', import.meta.url));
const timing = await import('data:text/javascript;base64,' + timingSource.toString('base64'));
const duringCharge = session.events.find(event => event.type === 'sector' && event.lap === 2).t;
assert.equal(timing.qualifyingTiming(session, duringCharge, 2).cells[0].valid, false);
const pushWear = wearAtStart[2] - wearAtStart[1], rechargeWear = wearAtStart[3] - wearAtStart[2];
assert.ok(rechargeWear < pushWear);
assert.equal(session.lapKind, 'push');
session.pitRequest = true;
session.idx = session.T.N - 5;
session._lapIntent();
assert.equal(session.lapKind, 'in');
assert.equal(session.easy, true);
assert.equal(session._plannedErsPower(60), 0);
console.log(`PASS: warm-up and finish run-up, untimed recharge lap with ${Math.round((1 - rechargeWear / pushWear) * 100)}% less tyre wear, and gentle pit entry`);
