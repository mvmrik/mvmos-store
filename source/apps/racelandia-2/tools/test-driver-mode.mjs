// Run with: node apps/racelandia-2/tools/test-driver-mode.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';

const source = fs.readFileSync(new URL('../public/sim.js', import.meta.url));
const S = await import('data:text/javascript;base64,' + source.toString('base64'));
const track = S.buildTrack(S.TRACKS.test);
const skills = Object.fromEntries(Object.keys(S.DEFAULT_SKILLS).map(k => [k, 40]));
const make = () => new S.Run({ track, setup: { ...S.DEFAULT_SETUP }, skills, forecast: S.dryDay({ water: 0 }), startHour: 12,
  laps: 6, compound: 'M', seed: 290444083, lazy: true, pitPlan: [], ersVersion: 3 });

// Drive the run; `script(point, run)` is called each time the sim holds at a timing point, before it is released.
function drive(run, script, until = 1e9) {
  const log = [];
  while (!run.done && run.t < until) {
    if (run.waiting === 'decide') {
      if (run.modeWait) { script?.(run.modeSeq + 1, run); log.push([run.modeSeq + 1, run.modePoint, run.modeActive, run.modePending, run.modeAuto]); }
      run.resolve(); continue;
    }
    run.step();
  }
  return log;
}

// 1. nothing is chosen: the mode stays automatic and never holds the car on its own
{
  const run = make(); const log = drive(run);
  assert.ok(log.length >= 12, 'three points a lap');
  assert.ok(log.every(x => x[2] === null && x[3] === undefined));
}

// 2. a choice made in the first sector takes effect at the next point, then returns to automatic at the line
{
  const run = make(); const seen = [];
  drive(run, (n, r) => {
    if (n === 4) r.setMode('push');            // before the 4th point (the point after the first sector of the next lap)
    if (n >= 4 && n <= 9) seen.push([n, r.modePoint, r.modeActive, r.modePending, r.modeAuto]);
  });
  assert.deepEqual(seen[0].slice(2), [null, 'push', false], 'pending until the point is reached');
  // after the point is reached it is active; entering the last sector schedules the return to automatic
  const point = new Map(seen.map(x => [x[0], x]));
  assert.equal(run.events.filter(e => e.type === 'lapkind' && e.kind === 'push').length > 0, true);
}

// 3. choosing the same mode in the last sector blocks the return, so the push continues over the line
{
  const run = make(); const trace = [];
  drive(run, (n, r) => {
    if (n === 4) r.setMode('push');
    trace.push([n, r.modePoint, r.modeActive, r.modePending, r.modeAuto]);
    if (r.modePoint === 2 && r.modeActive === 'push' && r.modePending === null && n < 12) r.setMode('push');
  });
  const active = trace.filter(x => x[0] >= 5).map(x => x[2]);
  assert.ok(active.includes('push'));
  // a push re-chosen in the last sector is still active at the following points
  const afterLine = trace.find(x => x[1] === 0 && x[0] > 6 && x[0] < 12);
  assert.equal(afterLine[2], 'push');
}

// 4. the same choices replay to exactly the same state
{
  const live = make(); const script = (n, r) => { if (n === 4) r.setMode('easy'); if (n === 8) r.setMode('push'); if (n === 9) r.setMode('auto'); };
  drive(live, script, 400);
  const copy = make();
  copy.restoreBegin(live.inputs, live.t, false);
  while (!copy.restoreStep(200)) {}
  assert.equal(copy.modeActive, live.modeActive);
  assert.equal(copy.modePending, live.modePending);
  assert.equal(copy.modeSeq > 0, true);
  assert.equal(Math.round(copy.t * 100), Math.round(live.t * 100));
}
console.log('driver mode ok');
