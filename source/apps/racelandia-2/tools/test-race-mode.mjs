// Run with: node apps/racelandia-2/tools/test-race-mode.mjs
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const source = readFileSync(new URL('../public/race.js', import.meta.url));
const { Race } = await import('data:text/javascript;base64,' + source.toString('base64'));
const profile = JSON.parse(readFileSync(new URL('../public/race-profile.json', import.meta.url)));
const entries = ['leader', 'player'].map((id, grid) => ({
  id, grid, mine: id === 'player', reaction: 0, target: 65, care: .5, racecraft: .6,
  compound: 'M', fuel: 80, pit_lap: 0,
}));
const cfg = { entries, profile, ers: true, ers_version: 2, ers_lines: { detection: .20, activation: .23 }, incidents: [],
  laps: 6, lights: 0, fuel_rate: 0, fuel_k: 0, wear_scale: 1, interpolate_speed: true, traffic_version: 7 };
const run = (commands, steps = 3000, extra = {}) => {
  const race = new Race({ ...cfg, ...extra }, commands); const log = []; let deployed = 0, last = 0;
  for (let i = 0; i < steps && !race.done; i++) {
    race.step(); log.push(race.by_id.player.mode);
    const spent = race.by_id.player.ers_spent; deployed += Math.max(0, spent - last); last = spent;
  }
  return { race, log, deployed };
};

// 1. saving never touches the battery, wears the tyres less and is slower; automatic mode deploys as before
const auto = run([]), save = run([{ t: 0.1, mode: 'save', car: 'player' }]);
const a = auto.race.by_id.player, s = save.race.by_id.player;
assert.ok(auto.deployed > 0);
assert.equal(save.deployed, 0, 'saving must not deploy the battery');
assert.ok(s.wear < a.wear, 'saving wears the tyres less');
assert.ok(s.p < a.p, 'saving is slower');

// 2. pushing deploys until the battery is spent, then returns to automatic
const push = run([{ t: 0.1, mode: 'push', car: 'player' }], 6000);
assert.ok(push.log.includes('push'), 'push took hold');
assert.equal(push.log.at(-1), null, 'push ended when the battery was spent');
const pushed = push.race.by_id.player;
assert.ok(push.deployed > auto.deployed, 'pushing deploys more than automatic');
// ...but never at full power: that is the overtaking mode, reserved for a car within a second of the one ahead
let peak = 0;
{ const solo = new Race({ ...cfg, entries: [entries[1]] }, [{ t: 0.1, mode: 'push', car: 'player' }]);
  for (let i = 0; i < 4000 && !solo.done; i++) { solo.step(); peak = Math.max(peak, solo.by_id.player.ers_kw); }
  const car = solo.by_id.player;
  assert.ok(peak > 0 && peak <= 1000 * car.ers_power * .86 * (.74 + .26 * .6) + 1e-6, 'pushing stays below full power, peak ' + peak); }

// 3. saving ends at once when a car is close behind, and stays off while nobody is
const quiet = run([{ t: 0.1, mode: 'save', car: 'player' }], 1500, { entries: [entries[1]] });
assert.equal(quiet.log.at(-1), 'save', 'nobody is near: still saving');
const close = new Race({ ...cfg }, [{ t: 0.1, mode: 'save', car: 'player' }]);
close.step();
Object.assign(close.by_id.leader, { p: close.by_id.player.p - 20, v: 60 });
Object.assign(close.by_id.player, { v: 60 });
for (let i = 0; i < 5; i++) close.step();
assert.equal(close.by_id.player.mode, null, 'a car within a second behind ends the saving');

// 4. a command for a car that is not the player's is ignored; a bot is never given a mode
const ignored = run([{ t: 0.1, mode: 'push', car: 'leader' }]);
assert.equal(ignored.race.by_id.leader.mode, null);

// 5. the server copy follows the same modes step for step
const commands = [{ t: 20, mode: 'save', car: 'player' }, { t: 95, mode: 'push', car: 'player' }, { t: 240, mode: 'save', car: 'player' }];
const fields = ['p', 'v', 'wear', 'ers_charge', 'ers_spent', 'ers_push', 'ers_overtake', 'ers_kw', 'ers_harvested'];
const samples = []; const modes = [];
{
  const race = new Race(cfg, commands);
  for (let i = 0; i < 5000 && !race.done; i++) { race.step(); if (i % 10 === 0) { samples.push(race.cars.map(c => fields.map(k => c[k]))); modes.push(race.cars.map(c => c.mode)); } }
}
const engine = fileURLToPath(new URL('../race_engine.py', import.meta.url));
const python = spawnSync('python3', ['-c', `
import importlib.util, json, sys
spec = importlib.util.spec_from_file_location('engine', sys.argv[1])
engine = importlib.util.module_from_spec(spec); spec.loader.exec_module(engine)
cfg, commands, fields, n = json.load(sys.stdin)
race = engine.Race(cfg, commands)
samples = []; modes = []
for step in range(n):
    if race.done: break
    race.step()
    if step % 10 == 0:
        samples.append([[car[k] for k in fields] for car in race.cars]); modes.append([car['mode'] for car in race.cars])
json.dump([samples, modes], sys.stdout)
`, engine], { input: JSON.stringify([cfg, commands, fields, 5000]), encoding: 'utf8' });
assert.equal(python.status, 0, python.stderr);
const [serverSamples, serverModes] = JSON.parse(python.stdout);
assert.deepEqual(modes, serverModes, 'modes differ between browser and server');
for (const [step, cars] of samples.entries()) for (const [car, states] of cars.entries()) for (const [index, value] of states.entries()) {
  const expected = serverSamples[step][car][index];
  if (typeof value === 'boolean') assert.equal(value, expected); else assert.ok(Math.abs(value - expected) < 1e-6, `step ${step} car ${car} ${fields[index]}: browser ${value}, Python ${expected}`);
}
console.log('PASS: race driver modes (save, push, threat, battery, ignored bots) and engine parity');
