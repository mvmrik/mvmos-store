// Run with: node apps/racelandia-2/tools/test-session-field.mjs
// The computer drivers drive a session for real (session_field.mjs). What they did must be repeatable from what is
// stored with the session, as the browser does when a driver is picked to be watched.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';

const dir = new URL('..', import.meta.url);
const S = await import('data:text/javascript;base64,' + fs.readFileSync(new URL('public/sim.js', dir)).toString('base64'));
const cat = JSON.parse(fs.readFileSync(new URL('public/tracks.json', dir)));
const def = cat['yas-marina'];
const skills = Object.fromEntries(Object.keys(S.DEFAULT_SKILLS).map(k => [k, 48]));
const job = {
  track: { id: 'yas-marina', points: def.points, width: def.width, runoff: def.runoff, sectors: def.sectors, start: def.start, grandstands: def.grandstands },
  forecast: S.dryDay({ water: 0 }), hour: 13, weather: { w0: 0, w1: 0 }, duration: 700, phase: 'qualifying', knockout: { cuts: [260, 480], drop: [1, 1] },
  seed: 4242, ers_version: 3,
  rivals: [{ id: 'a', skills, car: 20, character: null, seed: 11, lap: 112 }, { id: 'b', skills, car: 26, character: { aggression: 60, patience: 40 }, seed: 12, lap: 110 }],
};
const run = spawnSync(process.execPath, [new URL('session_field.mjs', dir).pathname], { input: JSON.stringify(job), maxBuffer: 1 << 28 });
assert.equal(run.status, 0, run.stderr.toString());
const field = JSON.parse(run.stdout);
assert.equal(field.length, 2);

for (const f of field) {
  assert.ok(f.laps.some(l => l.valid), 'every driver sets a timed lap');
  for (const l of f.laps) {
    assert.equal(l.sectors.length, 3);
    assert.ok(Math.abs(l.sectors.reduce((a, b) => a + b, 0) - l.time) < 0.01, 'the sectors add up to the lap');
    assert.ok(Math.abs(l.at - l.start - l.time) < 0.01);
  }
  // the stints follow each other without gaps or overlaps
  let at = 0;
  for (const s of f.segments) { assert.ok(s.start >= at - 0.01 && s.end >= s.start, `segment ${s.kind} ${s.start}-${s.end} after ${at}`); at = Math.max(at, s.end); }
  assert.ok(f.trace.length > 10 && f.trace.every(([t, p]) => t >= 0 && (p == null || (p >= 0 && p < 1))));

  // the browser drives the picked driver again from the stored decisions: the same laps must come out
  const r = f.replay, id = f.id;
  const spec = new S.Run({ track: S.buildTrack(job.track), setup: r.setup, skills: r.skills, forecast: job.forecast, startHour: job.hour, laps: 80, compound: r.compound, seed: r.seed,
    mods: r.mods, character: r.character || undefined, energy: 100, energyCost: 0, race: false, lockedSetup: true, duration: job.duration, parts: {}, lazy: true, ersVersion: 3 });
  spec.launchAt += r.launchAt; spec.restoreBegin(r.inputs);
  while (!spec.restoreStep(100)) { /* catching up */ }
  const again = spec.laps.filter(l => !l.out && !l.pit && l.valid).map(l => +l.time.toFixed(3));
  assert.deepEqual(again, f.laps.filter(l => l.valid).map(l => l.time), `${id}: the replay gives the same laps`);
}
console.log('PASS: computer drivers drive the session, and the replay repeats it');
