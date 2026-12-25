// Racelandia - the commentator. It watches the race the way the radio watches a run and says what happens in short
// lines: the start, a new leader, overtakes, fights, pit stops, the safety car, rain, incidents and the finish.
// The voice is English and pre-recorded (public/voice, made by tools/make-voice.py): a surname clip and a line clip are
// played back to back. The subtitle is the same line in the player's language (ap_cm_<key>). A surname without a clip
// is simply not spoken, the subtitle still has the full name.
//
// Every line belongs to the sessions where it makes sense (kart, race, quali, practice); an event picks one of the lines
// of the current session, so a kart race and a grand prix do not share their wording. The quali and practice lines are
// fed by the race view (kart and grand prix) and by the timing tower of practice and qualifying.
//
// Between the events it talks like a real commentator: the crowd, the weather, the championship leader, a lonely or a
// solid drive, the battles in the field, the tyres, the laps still to go. Each of those is said only after a quiet
// spell and mostly once per session, so the events always come first and the talk never repeats itself.
const slug = s => String(s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const ALL = ['kart', 'race', 'quali', 'practice'], RACE = ['kart', 'race'];
// event -> [line key, sessions it can be said in]
export const LINES = {
  start: [['start', RACE], ['kart_start', ['kart']], ['race_start', ['race']]],
  last_lap: [['last_lap', RACE], ['kart_last', ['kart']], ['race_last', ['race']]],
  half: [['half', RACE], ['half_2', RACE]],
  lead: [['lead_1', RACE], ['lead_2', RACE], ['lead_3', RACE]],
  fastest: [['fastest_1', RACE], ['fastest_2', RACE], ['fastest_3', RACE]],
  fastest_wet: [['fastest_wet', RACE]],
  pass: [['pass_1', RACE], ['pass_2', RACE], ['pass_3', RACE], ['pass_4', RACE], ['pass_5', RACE], ['pass_6', RACE]],
  close: [['close_1', RACE], ['close_2', RACE], ['close_3', RACE]],
  touch: [['touch_1', RACE], ['touch_2', RACE]],
  spin: [['spin_1', RACE], ['spin_2', RACE]],
  spin_wet: [['spin_wet', RACE]],
  penalty: [['penalty_1', RACE], ['penalty_2', RACE]],
  out: [['out_1', RACE], ['out_2', RACE]],
  out_lead: [['out_lead', RACE]],
  charge: [['charge_1', RACE], ['charge_2', RACE]],
  first_lap: [['first_lap', RACE]],
  last_lap_close: [['last_lap_close', RACE]],
  last_lap_lead: [['last_lap_lead', RACE]],
  laps5_close: [['laps5_close', RACE]],
  laps3_control: [['laps3_control', RACE]],
  pit_lead: [['pit_lead', ['race']]],
  crash: [['crash_1', RACE], ['crash_2', RACE]],
  win: [['wins_1', RACE], ['wins_2', RACE], ['wins_3', RACE], ['kart_wins', ['kart']]],
  second: [['second_1', RACE], ['second_2', RACE]],
  third: [['third_1', RACE], ['third_2', RACE]],
  drizzle: [['drizzle', ALL], ['drizzle_2', ALL]],
  rain_start: [['rain_start', ALL], ['rain_start_2', ALL], ['rain_start_3', ALL]],
  rain_heavy: [['rain_heavy', ALL], ['rain_heavy_2', ALL]],
  rain_stop: [['rain_stop', ALL], ['rain_stop_2', ALL]],
  track_dry: [['track_dry', ALL], ['track_dry_2', ALL]],
  sc_start: [['sc_start', RACE], ['sc_start_2', RACE]],
  sc_end: [['sc_end', RACE]],
  sc_green: [['sc_green', RACE]],
  red_flag: [['red_flag', RACE]],
  pit_s: [['pit_s_1', ['race']], ['pit_s_2', ['race']]],
  pit_m: [['pit_m_1', ['race']], ['pit_m_2', ['race']]],
  pit_h: [['pit_h_1', ['race']], ['pit_h_2', ['race']]],
  pit_i: [['pit_i_1', ['race']], ['pit_i_2', ['race']]],
  pit_w: [['pit_w_1', ['race']], ['pit_w_2', ['race']]],
  pit: [['pit_1', ['race']], ['pit_2', ['race']], ['pit_3', ['race']]],
  laps3_close: [['laps3_close', RACE]],
  laps2_close: [['laps2_close', RACE]],
  laps2_control: [['laps2_control', RACE]],
  pull_away: [['pull_away', RACE]],
  quali_start: [['q_start', ['quali']]],
  quali_top: [['q_top_1', ['quali']], ['q_top_2', ['quali']], ['q_top_3', ['quali']]],
  quali_pole: [['q_pole_1', ['quali']], ['q_pole_2', ['quali']]],
  quali_5: [['q_5', ['quali']]],
  quali_1: [['q_1', ['quali']]],
  practice_top: [['fp_top_1', ['practice']], ['fp_top_2', ['practice']]],
  practice_5: [['fp_5', ['practice']]],
  practice_end: [['fp_end', ['practice']]],
  quali_end: [['q_end', ['quali']]],
  practice_start: [['fp_start', ['practice']]],
  // the colour between the events
  crowd_big: [['crowd_big_1', ALL], ['crowd_big_2', ALL]],
  crowd_mid: [['crowd_mid', ALL]],
  crowd_small: [['crowd_small', ALL]],
  crowd_cheer: [['crowd_cheer', RACE]],
  hot: [['hot', ALL]],
  cold: [['cold', ALL]],
  perfect: [['perfect', ALL]],
  clouds: [['clouds', ALL]],
  tricky: [['tricky', ALL]],
  champ_leader: [['champ_leader', ['race']]],
  champ_front: [['champ_front', ['race']]],
  champ_out: [['champ_out', ['race']]],
  season_first: [['season_first', ['race']]],
  season_last: [['season_last', ['race']]],
  comfortable: [['comfortable', RACE]],
  lonely: [['lonely', RACE]],
  solid: [['solid', RACE]],
  battles: [['battles', ['race']], ['kart_tight', ['kart']]],
  gaps_down: [['gaps_down', RACE]],
  great_race: [['great_race', RACE]],
  tyres_fade: [['tyres_fade', ['race']]],
  first_stop: [['first_stop', ['race']]],
  lapping: [['lapping', RACE]],
  kart_future: [['kart_future', ['kart']]],
  kart_learn: [['kart_learn', ['kart']]],
  mid_race: [['mid_race', RACE]],
  q_tenths: [['q_tenths', ['quali']], ['fp_close', ['practice']]],
  q_traffic: [['q_traffic', ['quali']]],
  track_evo: [['track_evo', ['quali', 'practice']]],
  fp_setup: [['fp_setup', ['practice']]],
  fp_longrun: [['fp_longrun', ['practice']]],
  fp_quiet: [['fp_quiet', ['practice']]],
};
export const LINE_KEYS = [...new Set(Object.values(LINES).flat().map(x => x[0]))];

const SHOW_MS = 4500, MAX_QUEUE = 2, TOP = 10;

export function createCommentary({ race, payload, t, host, asset = p => p, nameOf, enabled = () => true, scope = 'race', water = () => 0, identityOf = null }) {
  race ??= { events: [], cars: [], flag: 'green', cfg: { lights: 0 }, t: 0 };   // a practice or qualifying session has no race model
  const base = '/pub/racelandia-2/voice/';
  const surname = id => {
    const identity = identityOf?.(id) || payload?.entries?.[id]?.name_identity, g = identity?.family_names?.[identity?.gender] || identity?.family_names?.male;
    return slug(g?.latin);
  };
  const box = document.createElement('div');
  box.className = 'ap-comm'; box.hidden = true; box.setAttribute('role', 'status');
  host.appendChild(box);
  let queue = [], playing = false, hideTimer = 0, dead = false, now = 0;
  const lastKey = {}, charged = new Map();
  // The day as the session payload has it: the crowd (tickets sold), the weather at the start and the hour after,
  // and in a league race the round and the championship points (by the id of each car in this race).
  const fc = Array.isArray(payload?.forecast) ? payload.forecast : [], hour = payload?.hour | 0;
  const day = {
    spectators: payload?.tickets?.spectators || 0, occupancy: payload?.venue?.occupancy ?? payload?.tickets?.occupancy ?? 0,
    air: fc[hour]?.air, cloud: fc[hour]?.cloud || 0, rainSoon: !!(fc[(hour + 1) % 24]?.water > 0 || fc[(hour + 1) % 24]?.rain > 0),
    round: payload?.weekend?.round || 0, rounds: payload?.weekend?.rounds || 0, standings: payload?.weekend?.standings || null,
  };
  // the championship leader among the cars of this race (only after the first round, when the points mean something)
  const champ = (() => {
    if (!day.standings || day.round < 2) return null;
    const ids = new Set(race.cars.map(c => c.e.id));
    const best = Object.entries(day.standings).filter(([id, v]) => ids.has(id) && v > 0).sort((a, b) => b[1] - a[1]);
    return best.length && (best.length < 2 || best[0][1] > best[1][1]) ? best[0][0] : null;   // a tie has no single leader
  })();
  const once = new Set(), coolAt = {}, toldOf = new Set(), closeOf = new Map(), placeSince = new Map(), gains = new Map(), gapLog = [];
  // What has already been talked about survives a reloaded page (per session), so the crowd or the championship
  // leader is not announced again; old sessions are dropped after a day.
  const memKey = payload?.session ? 'racelandia-2:comm:' + payload.session : null;
  try {
    const m = memKey && JSON.parse(localStorage.getItem(memKey) || 'null');
    if (m) { m.once?.forEach(x => once.add(x)); m.told?.forEach(x => toldOf.add(x)); Object.assign(coolAt, m.cool || {}); }
  } catch (_) {}
  function remember() {
    if (!memKey) return;
    try {
      localStorage.setItem(memKey, JSON.stringify({ at: Date.now(), once: [...once], told: [...toldOf], cool: coolAt }));
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const k = localStorage.key(i); if (!k?.startsWith('racelandia-2:comm:') || k === memKey) continue;
        if (Date.now() - (JSON.parse(localStorage.getItem(k) || '{}').at || 0) > 864e5) localStorage.removeItem(k);
      }
    } catch (_) {}
  }
  const cool = (topic, secs) => now - (coolAt[topic] ?? -1e9) >= secs;
  const seen = {
    sess: { started: false, top: null, topAt: -99, said5: false, said1: false, ended: false }, places: new Map(), passAt: -99, closeAt: -99, closeSince: new Map(), started: false, lastLap: false, half: false, finished: new Set(), leader: null, leadAt: -99,
    fastest: null, events: race.events.length, out: new Set(race.cars.filter(c => c.dnf).map(c => c.e.id)), touchAt: -99,
    lastAt: 0, passes: 0, anyPit: false, pullGap: 0,
    flag: race.flag, scEnd: false, lapsSaid: new Set(), pullAt: -99, wasWet: false, water: water(), pit: new Set(race.cars.filter(c => c.pit).map(c => c.e.id)),
  };

  // The lines are decoded and then started back to back on the audio clock, a little overlapped, so a name and its line
  // run together like one sentence instead of being separate files with a gap between them.
  const OVERLAP = .06;   // each clip fades out while the next fades in, so the joins are not heard
  let ctx = null; const buffers = new Map(), sources = [];
  const context = () => ctx || (ctx = new (window.AudioContext || window.webkitAudioContext)());
  function load(url) {
    if (!buffers.has(url)) buffers.set(url, fetch(asset(url)).then(r => r.ok ? r.arrayBuffer() : null).then(b => b && context().decodeAudioData(b)).catch(() => null));
    return buffers.get(url);
  }
  // the lines of this session and the surnames of this race are fetched at once, so the first comment does not wait
  setTimeout(() => {
    for (const [key, sessions] of Object.values(LINES).flat()) if (sessions.includes(scope)) load(base + 'phrases/' + key + '.ogg');
    for (const id of Object.keys(payload.entries || {})) { const n = surname(id); if (n) load('/api/pub/gamehub/voice/names/' + n + '.ogg'); }
  }, 0);

  function show(text) {
    box.textContent = text; box.hidden = false;
    clearTimeout(hideTimer); hideTimer = setTimeout(() => { box.hidden = true; }, SHOW_MS);
  }
  async function next() {
    if (dead || playing || !queue.length) return;
    if (!enabled()) { queue = []; box.hidden = true; return; }
    const item = queue.shift();
    playing = true; show(item.text);
    const clips = (await Promise.all(item.urls.map(load))).filter(Boolean);
    if (dead || !enabled() || !clips.length) { playing = false; next(); return; }
    const c = context(); if (c.state === 'suspended') c.resume().catch(() => {});
    let at = c.currentTime + .03;
    clips.forEach((buffer, i) => {
      const source = c.createBufferSource(), gain = c.createGain(), end = at + buffer.duration;
      source.buffer = buffer; source.connect(gain); gain.connect(c.destination);
      const ov = Math.min(OVERLAP, buffer.duration / 3);
      if (i > 0) { gain.gain.setValueAtTime(0, at); gain.gain.linearRampToValueAtTime(1, at + ov); }
      if (i < clips.length - 1) { gain.gain.setValueAtTime(1, Math.max(at + ov, end - ov)); gain.gain.linearRampToValueAtTime(0, end); }
      source.start(at); sources.push(source); at = Math.max(at + .05, end - OVERLAP);
    });
    setTimeout(() => { sources.length = 0; playing = false; next(); }, Math.max(0, (at - c.currentTime) * 1000) + 80);
  }
  // one of the lines of the event that fits this session, never the same one twice in a row
  function say(event, id = null, other = null, priority = 0) {
    if (!enabled()) return false;   // without the commentator there are no voice and no subtitles either
    const fits = (LINES[event] || []).filter(([, sessions]) => sessions.includes(scope)).map(x => x[0]);
    if (!fits.length) return false;
    seen.lastAt = now; seen.pause = Math.random();   // the next quiet spell is a little longer or shorter each time
    let pool = fits.length > 1 ? fits.filter(k => k !== lastKey[event]) : fits;
    const first = id ? surname(id) : '', second = other ? surname(other) : '';
    const key = lastKey[event] = pool[Math.floor(Math.random() * pool.length)];
    const urls = [...(first ? ['/api/pub/gamehub/voice/names/' + first + '.ogg'] : []), base + 'phrases/' + key + '.ogg'];
    const text = t('ap_cm_' + key, { name: id ? nameOf(id) : '', other: other ? nameOf(other) : '' });
    if (priority) queue = []; else if (queue.length >= MAX_QUEUE) queue.shift();
    queue.push({ urls, text }); next();
    return true;
  }
  // The talk between the events: only after a quiet spell, with nothing waiting to be said, and one topic at a time.
  // `topics` are [topic, test] in the order they are worth; a topic said once is not said again (`once`) unless it has a
  // cool-down instead (`cool`), and the first one whose test gives an event (and maybe a car) is said.
  const quiet = (base, spread) => !playing && !queue.length && now - seen.lastAt >= base + spread * (seen.pause ?? .5);
  function colour(topics) {
    for (const [topic, test, secs] of topics) {
      if (secs ? !cool(topic, secs) : once.has(topic)) continue;
      const got = test(); if (!got) continue;
      const [event, id] = Array.isArray(got) ? got : [got, null];
      if (!say(event, id)) continue;
      if (secs) coolAt[topic] = now; else once.add(topic);
      seen.colourAt = now; remember();
      return true;
    }
    return false;
  }
  // the crowd and the weather, the same in every kind of session
  const crowdLine = () => day.spectators > 0 && (day.occupancy >= .75 ? 'crowd_big' : day.occupancy >= .35 ? 'crowd_mid' : 'crowd_small');
  const weatherLine = () => {
    const w = water();
    if (w > .3) return 'tricky';
    if (day.air == null) return null;
    if (day.air >= 28) return 'hot';
    if (day.air <= 10) return 'cold';
    if (w <= .05 && (day.rainSoon || day.cloud >= .85)) return 'clouds';
    if (w <= .05 && day.air >= 15 && day.air <= 25 && day.cloud < .6) return 'perfect';
    return null;
  };

  // Only what is worth a word: a car in the first ten places or, where the cars are the player's own (not in the kart,
  // where every car is), a car of the player.
  const interesting = (car, place) => place < TOP || (scope !== 'kart' && !!car?.e.mine);

  // the weather: a drizzle, rain, a downpour, and the track drying again
  function weather(ok) {
    const w = water();
    if (ok) {
      if (w > .05 && seen.water <= .05 && !seen.wasWet) say('drizzle');
      if (w > .3 && seen.water <= .3) { seen.wasWet = true; say('rain_start'); }
      else if (w > 1.2 && seen.water <= 1.2) say('rain_heavy');
      else if (seen.wasWet && w < .15 && seen.water >= .15) say('rain_stop');
      else if (seen.wasWet && w < .02 && seen.water >= .02) { seen.wasWet = false; say('track_dry'); }
    }
    seen.water = w;
  }

  // Practice and qualifying: `rows` is the classification (best lap first) and `elapsed` the session clock in seconds.
  // It says the start, a new fastest driver, the minutes that are left, the pole and the end - nothing on every lap.
  function stepSession({ elapsed, duration, rows }) {
    const s = seen.sess, quali = scope === 'quali';
    now = elapsed;
    if (!s.started) {
      if (elapsed > 1.5) {
        s.started = true; s.fresh = elapsed < 8;   // a reloaded page joins a session already under way and stays quiet about the past
        if (s.fresh) say(quali ? 'quali_start' : 'practice_start', null, null, 1); else seen.lastAt = elapsed;
      }
      return;
    }
    const timed = rows.filter(r => r.best != null), top = timed[0];
    if (!s.ended && top && s.top !== top.pid) {
      const first = s.top === null;
      s.top = top.pid;
      // the first time on the board after a reload is the old leader, not a new one
      if ((!first || s.fresh) && elapsed - s.topAt > 6 && elapsed > 20) { s.topAt = elapsed; say(quali ? 'quali_top' : 'practice_top', top.pid); }
    }
    weather(elapsed > 5);
    // the talk between the laps: the crowd, the weather, how close the top is, the track and what the teams are doing
    const part = duration ? elapsed / duration : 0, gap = timed[1] ? timed[1].best - timed[0].best : 99;
    if (!s.ended && elapsed > 40 && (!duration || duration - elapsed > 45) && quiet(32, 12)) colour([
      ['tenths', () => timed.length >= 3 && gap < (quali ? .3 : .4) && 'q_tenths', 420],
      ['crowd', crowdLine],
      ['weather', weatherLine],
      ['traffic', () => quali && part > .5 && 'q_traffic'],
      ['evo', () => part > .3 && 'track_evo'],
      ['setup', () => !quali && 'fp_setup'],
      ['longrun', () => !quali && part > .4 && 'fp_longrun'],
      ['dataquiet', () => !quali && part > .6 && 'fp_quiet'],
    ]);
    if (duration) {
      const left = duration - elapsed;
      if (!s.said5 && duration >= 600 && left < 300 && left > 240) { s.said5 = true; say(quali ? 'quali_5' : 'practice_5'); }
      if (quali && !s.said1 && duration >= 180 && left < 60 && left > 40) { s.said1 = true; say('quali_1'); }
      if (!s.ended && left <= 0) {
        s.ended = true;
        if (quali) { if (top) say('quali_pole', top.pid, null, 1); say('quali_end'); } else say('practice_end', null, null, 1);
      }
    }
  }

  // The flag as the race looks: a safety car still on the track (its time not over) counts even where the flag already
  // says green, so nothing is said about a fight or an overtake while the cars drive behind it.
  const flag0 = () => race.flag !== 'green' ? race.flag : race.t < (race.sc_until || 0) ? 'sc' : 'green';
  function step(order) {
    const clock = race.t - race.cfg.lights;
    now = clock;
    const live = order.filter(c => !c.dnf && c.finish === null), places = new Map(live.map((c, i) => [c.e.id, i]));
    if (!seen.started) {
      if (clock > .5) {
        seen.started = true; seen.leader = live[0]?.e.id || null; seen.places = places; seen.grid = places; seen.flag = flag0();
        for (const [i, c] of order.entries()) if (c.finish !== null && !c.dnf) seen.finished.add(c.e.id);   // already home: no second podium
        for (const id of places.keys()) placeSince.set(id, clock);
        if (clock < 3) say('start', null, null, 1); else seen.lastAt = clock;   // not again on a reloaded page, where the race is already under way
      }
      return;
    }
    const leader = live[0];
    // the finish: the winner, then the other two places of the podium
    for (const [i, c] of order.entries()) {
      if (c.finish === null || c.dnf || seen.finished.has(c.e.id) || i > 2) continue;
      seen.finished.add(c.e.id);
      say(['win', 'second', 'third'][i], c.e.id, null, i === 0 ? 1 : 0);
    }
    if (seen.finished.size) return;
    if (leader) {
      const old = seen.leader && race.by_id?.[seen.leader];
      if (seen.leader && leader.e.id !== seen.leader && clock > 10 && clock - seen.leadAt > 20 && flag0() === 'green' && old && !old.dnf && !old.pit && old.finish === null && !leader.pit) {
        seen.leadAt = clock; toldOf.delete('clear' + seen.leader); toldOf.delete('clear' + leader.e.id); seen.pullGap = 0; say(leader.e.id === champ ? 'champ_front' : 'lead', leader.e.id);
      }
      seen.prevLeader = seen.leader; seen.leader = leader.e.id;
      if (!seen.half && payload.laps >= 6 && leader.laps === Math.floor(payload.laps / 2)) { seen.half = true; say('half'); }
      if (payload.laps >= 4 && !seen.firstLap && leader.laps === 1 && clock > 15) { seen.firstLap = true; if (flag0() === 'green') say('first_lap', leader.e.id); }
      if (!seen.lastLap && leader.laps === payload.laps - 1) {
        seen.lastLap = true;
        // the last lap says more when the front is tight or the leader is clear
        const gap = live[1] ? (leader.p - live[1].p) / Math.max(10, leader.v || 0) : 99;
        if (gap < 1) say('last_lap_close', null, null, 1); else if (gap > 4 && payload.laps >= 4) say('last_lap_lead', leader.e.id, null, 1); else say('last_lap', null, null, 1);
      }
    }
    // the laps to go, only when the front of the race gives a reason to say it
    if (leader && live[1] && flag0() === 'green') {
      const left = payload.laps - leader.laps, gap = (leader.p - live[1].p) / Math.max(10, leader.v || 0);
      if (payload.laps >= 5 && !seen.lapsSaid.has(left)) {
        if (left === 5 && payload.laps >= 8 && gap < 3) { seen.lapsSaid.add(left); say('laps5_close'); }
        else if (left === 3 && gap < 2.5) { seen.lapsSaid.add(left); say('laps3_close'); }
        else if (left === 3 && gap > 6) { seen.lapsSaid.add(left); say('laps3_control', leader.e.id); }
        else if (left === 2 && gap < 3) { seen.lapsSaid.add(left); say('laps2_close'); }
        else if (left === 2 && gap > 8) { seen.lapsSaid.add(left); say('laps2_control', leader.e.id); }
      }
      if (clock > 25 && left > 1 && gap > 6 && gap > seen.pullGap + 3 && clock - seen.pullAt > 60 && clock - seen.leadAt > 20 && !toldOf.has('clear' + leader.e.id)) { seen.pullAt = clock; seen.pullGap = gap; toldOf.add('clear' + leader.e.id); say('pull_away', leader.e.id); }
      // the gap at the front coming down over the last half minute
      if (!gapLog.length || clock - gapLog.at(-1)[0] >= 5) { gapLog.push([clock, gap, leader.e.id]); while (gapLog.length > 8) gapLog.shift(); }
      const then = gapLog.find(g => clock - g[0] >= 25 && clock - g[0] <= 40 && g[2] === leader.e.id);
      if (then && then[1] - gap > 1.5 && gap < 3 && left > 2 && cool('gaps_down', 150) && clock - seen.leadAt > 20) { coolAt.gaps_down = clock; say('gaps_down'); }
    }
    // the safety car and the flags
    const flag = flag0();
    if (flag !== seen.flag) {
      if (flag === 'sc') { seen.scEnd = false; say('sc_start', null, null, 1); }
      else if (flag === 'red') say('red_flag', null, null, 1);
      else if (flag === 'green' && (seen.flag === 'sc' || seen.flag === 'restart')) say('sc_green');
      seen.flag = flag;
    }
    if (flag === 'sc' && !seen.scEnd && race.sc_until - race.t < 20) { seen.scEnd = true; say('sc_end'); }
    weather(clock > 3);
    // an overtake: a car that was behind another one is now ahead of it, in a place worth a word
    // Every pass on the road counts (for "what a race" and for a driver charging through the field); places won because
    // others pitted or retired do not. Only the first one worth a word is said.
    if (clock > 8 && flag === 'green') {
      let told = clock - seen.passAt <= 3 || seen.leadAt === clock;
      for (const c of live) {
        const was = seen.places.get(c.e.id), at = places.get(c.e.id);
        if (was === undefined || at >= was) continue;
        const passed = live.find(o => o !== c && seen.places.get(o.e.id) === at && places.get(o.e.id) > at && !o.pit && !c.pit);
        if (!passed) continue;
        seen.passes++; gains.set(c.e.id, (gains.get(c.e.id) || 0) + 1); gains.set(passed.e.id, (gains.get(passed.e.id) || 0) - 1);   // net places won on the road
        if (!told && at > 0 && (interesting(c, at) || interesting(passed, at + 1))) { told = true; seen.passAt = clock; say('pass', c.e.id); }
      }
    }
    for (const [id, at] of places) if (seen.places.get(id) !== at) placeSince.set(id, clock);
    seen.places = places;
    // a fight: two cars side by side in the road for a few seconds
    if (clock > 10 && flag === 'green') {
      const keep = new Set();
      for (let i = 0; i + 1 < live.length; i++) {
        const a = live[i], b = live[i + 1], key = a.e.id + '>' + b.e.id;
        if (a.pit || b.pit || a.p - b.p > 7 || !(interesting(a, i) || interesting(b, i + 1))) continue;
        keep.add(key);
        if (!seen.closeSince.has(key)) seen.closeSince.set(key, clock);
        else if (clock - seen.closeSince.get(key) > 4 && clock - seen.closeAt > 14 && clock - seen.passAt > 4 && clock - (closeOf.get(b.e.id) ?? -99) > 45) { seen.closeAt = clock; closeOf.set(b.e.id, clock); seen.closeSince.set(key, clock + 30); say('close', b.e.id); }
      }
      for (const key of seen.closeSince.keys()) if (!keep.has(key)) seen.closeSince.delete(key);
    }
    // a car that has passed five others on the road and is still well up from where it started (not lifted by the stops)
    if (clock > 30 && flag === 'green' && seen.grid) {
      for (const c of live) {
        const from = seen.grid.get(c.e.id), at = places.get(c.e.id);
        if (from === undefined || from - at < 4 || (gains.get(c.e.id) || 0) < 5 || !interesting(c, at) || clock - (charged.get(c.e.id) ?? -999) < 120) continue;
        charged.set(c.e.id, clock); gains.set(c.e.id, 0); say('charge', c.e.id); break;
      }
    }
    // the leader coming up to a car it is about to lap (that car has the blue flag for it)
    if (leader && flag === 'green' && clock - seen.lastAt > 6 && cool('lapping', 240) && race.cars.some(c => !c.dnf && c.finish === null && c.blue_for === leader.e.id)) {
      coolAt.lapping = clock; say('lapping', leader.e.id);
    }
    const best = race.fastestLap?.();
    if (best && (!seen.fastest || best.id !== seen.fastest.id || best.time < seen.fastest.time - 1e-6)) {
      const first = !seen.fastest;
      seen.fastest = best;
      if (!first && race.by_id[best.id].laps >= 2 && clock > 20) say(water() > .3 ? 'fastest_wet' : 'fastest', best.id);
    }
    const events = race.events || [];
    while (seen.events < events.length) {
      const e = events[seen.events++];
      if (e.type === 'penalty') { const p = places.get(e.id); if (p !== undefined && interesting(race.by_id[e.id], p)) say('penalty', e.id); continue; }
      if (e.type !== 'contact' || clock - seen.touchAt < 6) continue;
      seen.touchAt = clock; say(e.tier === 'spin' ? (water() > .3 ? 'spin_wet' : 'spin') : 'touch', e.id);
    }
    for (const c of race.cars) {
      if (c.dnf && !seen.out.has(c.e.id)) { seen.out.add(c.e.id); if (c.dnf !== 'dsq') say(c.e.id === champ ? 'champ_out' : c.e.id === seen.prevLeader ? 'out_lead' : c.dnf === 'crash' ? 'crash' : 'out', c.e.id); }
      if (c.pit && !seen.pit.has(c.e.id)) { seen.pit.add(c.e.id); const p = places.get(c.e.id), first = !seen.anyPit; seen.anyPit = true; if (p !== undefined && interesting(c, p)) {
          // a stop for tyres says which ones; a stop for something else is just a stop; the first of the leaders to stop is news
          const tyre = c.request_tyres && c.request ? 'pit_' + String(c.request).toLowerCase() : '';
          say(first && p > 0 && p < 6 && water() <= .3 ? 'first_stop' : LINES[tyre] ? tyre : p === 0 ? 'pit_lead' : 'pit', c.e.id);
        } }
      else if (!c.pit) seen.pit.delete(c.e.id);
    }
    // the talk between the events, while the race runs green and nothing else is being said
    // (in a busy race it still gets a word in now and then, after a shorter pause)
    if (leader && flag === 'green' && clock > 20 && payload.laps - leader.laps > 1 && (quiet(18, 14) || (now - (seen.colourAt ?? 0) > 60 && quiet(6, 4)))) {
      const laps = payload.laps || 0, done = laps ? leader.laps / laps : 0, kartRace = scope === 'kart';
      const secsGap = (a, b) => a && b ? (a.p - b.p) / Math.max(10, a.v || b.v || 0) : 99;
      const lead = live[1] ? secsGap(leader, live[1]) : 99, fights = live.slice(1).filter((c, i) => live[i].p - c.p < 9 && !c.pit && !live[i].pit).length;
      colour([
        ['season', () => day.round === 1 ? 'season_first' : day.rounds > 1 && day.round === day.rounds ? 'season_last' : null],
        ['champ', () => champ && !race.by_id?.[champ]?.dnf && [champ === leader.e.id ? 'champ_front' : 'champ_leader', champ]],
        ['crowd', crowdLine],
        ['weather', weatherLine],
        ['cheer', () => day.spectators > 0 && day.occupancy >= .5 && clock - seen.leadAt < 40 && 'crowd_cheer', 300],
        ['kart_future', () => kartRace && clock > 60 && 'kart_future'],
        ['battles', () => fights >= 2 && 'battles', 240],
        ['great', () => clock > 120 && seen.passes >= 8 && 'great_race'],
        ['comfortable', () => lead > 3 && clock - seen.leadAt > 40 && clock - seen.pullAt > 40 && !toldOf.has('clear' + leader.e.id) && (toldOf.add('clear' + leader.e.id), ['comfortable', leader.e.id])],
        ['lonely', () => { for (let i = 1; i < Math.min(live.length - 1, TOP); i++) if (!live[i].pit && secsGap(live[i - 1], live[i]) > 3 && secsGap(live[i], live[i + 1]) > 3 && interesting(live[i], i) && !toldOf.has('lonely' + live[i].e.id)) { toldOf.add('lonely' + live[i].e.id); return ['lonely', live[i].e.id]; } }, 240],
        ['solid', () => { for (let i = 1; i < Math.min(live.length, 6); i++) if (!live[i].pit && clock - (placeSince.get(live[i].e.id) ?? clock) > 90 && !toldOf.has('solid' + live[i].e.id)) { toldOf.add('solid' + live[i].e.id); return ['solid', live[i].e.id]; } }, 240],
        ['fade', () => !kartRace && laps >= 10 && done > .35 && !seen.anyPit && water() <= .3 && 'tyres_fade'],
        ['mid', () => laps >= 8 && done > .25 && done < .6 && 'mid_race'],
        ['kart_learn', () => kartRace && done > .4 && 'kart_learn'],
      ]);
    }
  }
  return { step, stepSession, destroy() { dead = true; queue = []; clearTimeout(hideTimer); box.remove(); for (const s of sources) try { s.stop(); } catch (_) {} sources.length = 0; ctx?.close?.().catch(() => {}); } };
}
