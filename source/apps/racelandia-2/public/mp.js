/*
 * Racelandia - the client half of the game.
 *
 * Runs on Game Hub's generic play page. The player never drives: they look
 * after the car (its parts and its setup for each circuit), train their young
 * driver in seven small simulators, and send the car out to practise or to
 * race. The lap is simulated here in the browser (sim.js), a little ahead of
 * the replay so that a pit call made while the car is on the track still
 * changes what happens; the server (mp_game.py, apex_data.py) owns the
 * driver's skills, the budget, the parts, the weather and the scoring, and
 * tells this file what to simulate. The run is shown in 3D (view3d.js); other
 * players in the room appear on the track as ghosts.
 */
(function () {
  if (!window.GameHub || !window.GameHub.mp) return;
  const mp = window.GameHub.mp;
  const GAME_ID = 'racelandia-2';
  const _t = (k, v) => (window.t ? window.t(k, v) : k);
  const asset = p => (window.asset ? window.asset(p) : p);
  const token = () => (window.GameHub.getToken && window.GameHub.getToken()) || '';
  let nameFormatter = null, nameRules = {};
  const nameIdentities = new Map();
  const namesReady = import(asset('/apps/gamehub/name-display.js')).then(module => { nameFormatter = module; }).catch(() => {});
  function displayNames(payload) {
    if (payload.name_display_rules) nameRules = payload.name_display_rules;
    return nameFormatter ? nameFormatter.formatTree(payload, {lang:window.mvmOS?.lang || 'en', rules:nameRules, identities:nameIdentities}) : payload;
  }


  function personFlag(person) {
    const identity = person?.name_identity || nameIdentities.get(person?.id || person?.pid || person?.pilot_id || person?.key);
    return nameFormatter?.countryFlag(person?.country || identity?.country) || '';
  }
  function personName(person, fallback = '') {
    const name = person?.name || fallback;
    const flag = personFlag(person);
    return flag && name ? flag + ' ' + name : name;
  }

  // three letters of the family name (the part that is said aloud), in the spelling the player reads; none without an identity
  function shortName(person) {
    const identity = person?.name_identity || nameIdentities.get(person?.id || person?.pid || person?.pilot_id || person?.key);
    const family = identity && nameFormatter?.familyName ? nameFormatter.familyName(identity, window.mvmOS?.lang || 'en', nameRules) : '';
    return Array.from(family.trim()).slice(0, 3).join('').toLocaleUpperCase();
  }

  let render, on;
  const uiReady = import(asset('/apps/' + GAME_ID + '/ui.js')).then(ui => { render = ui.render; on = ui.on; });

  // ── state ──
  let root = null, G = null, cfg = { laps: 3, hour: 12 }, multi = false, board = [];
  let homeAdviceFilter = null, pendingAdviceFilter = null, adviceFilterFailed = false;
  let staffTab = 'pilots', crewCar = null, divisionTab = null, divisionCarOpening = false;
  let tyreWeekend = null;
  const weekendSets = new Map();
  // The cars of a weekend session run together: each has its own simulation, setup, tyres and pit; one of them is watched.
  let cars = [], carIdx = 0;
  // League qualifying in three parts: the rule, the field and every cut already decided by the simulation ({at, out}).
  let koState = null;
  const scrollMemo = {};
  // Game Hub detaches the live app on reconnect, so the browser can lose these offsets.
  const menuOffsets = new WeakMap();
  const remountedMenus = new Set();
  const screenCache = new Map();
  let stateRevision = 0;
  let appNode = null, lastFocus = null;
  let setupFrom = 'team', statsCar = null, setupPage = 'cars', editFrom = null, editEntry = false, screen = 'home', gview = 'cars', teamView = 'overview', pview = 'list', curTrack = 'own', setups = {}, compound = 'M';
  let carDrivers = {};   // a driver lent to a car for the next private practice only: car id -> driver id (nobody is moved)
  let markedCars = null, carSets = {};   // the cars ticked for a practice (null: only the open one) and the warehouse tyre set of each
  let resumeBusy=false,resumeTimer=null,resumeError='',deferredGo=null;
  let garageView = null, garageRevision = 0, divisionPlayback=null, divisionTimer=null, hallTimer=null, hallRefreshing=false;
  const closeGarageView = () => { garageRevision++; if (garageView) { garageView.destroy(); garageView = null; } };
  const send = m => mp.send(m);
  let spectate = null, pendingWatch = null;   // a computer driver of the session that is watched instead of our cars (watchRival)
  let mods = null, builder = null, tracksCat = null, builtTracks = {}, view = null, run = null, runGroup = null, qualSession = false, track = null, summary = null, pending = null, busy = false;
  let pb = { t: 0, speed: 1, playing: false, sent: false, skip: false, msg: null };
  let radio = null, radioMsgs = [], radioId = 0;
  let trainingStarting = false, lastGains = null, lastPotential = null, over = null, sndOn = true, sndMode = 'full', soundLoaded = false, snd = null, posAcc = 0, hudAcc = 0, myCol = 0, saveTimer = 0;
  let history = [], histTrack = '', sec = null, secColors = {}, pitModal = false, tyreWait = false;
  const peers = {};
  let fitN = 0;
  const LEAD = 6;                                    // seconds the simulation runs ahead of the replay

  const isMine = id => id === 'player' || id === 'player2';
  const ICON = { S: '#e5322d', M: '#f2c230', H: '#f1f1f1', I: '#2fae4a', W: '#2f7ee8' };
  const GROUPS = ['aero', 'chassis', 'tyres', 'drive'];
  const PIT_SET = ['frontWing', 'rearWing', 'arbF', 'arbR', 'brakeBias', 'diff', 'engine'];
  const GAMEICON = { reaction: '🚦', reflexes: '🎯', pace: '🧺', braking: '🛑', cornering: '🛣️', traction: '🦶', consistency: '⏲️', focus: '🎚️', composure: '🛞', tyreCare: '🌡️', wet: '🌧️', fitness: '💪', feedback: '🎛️', crew_wheel: '🔧', crew_jack: '🏗️', crew_repair: '🛠️', crew_release: '🚦', staff_doctor: '🩺', staff_coach: '📋', staff_engineer: '🎧', staff_strategist: '♟️', staff_meteorologist: '🌦️', staff_mechanic: '🔩', staff_scout: '🔭', staff_manager: '💼' };
  // One training game for each skill, named after it.
  const GAMESKILLS = Object.fromEntries(['reaction', 'reflexes', 'pace', 'braking', 'cornering', 'traction', 'consistency', 'focus', 'composure', 'tyreCare', 'wet', 'fitness', 'feedback'].map(k => [k, [k]]));
  const trainVal = (game, v) => {
    const r = G.training_refs?.[game];
    if (v == null || !r) return '—';
    if (r.unit === 'ms') return Math.round(v) + ' ms';
    if (r.unit === 'm') return v.toFixed(1) + ' m';
    if (r.unit === 's') return v.toFixed(2) + ' s';
    if (r.unit === '/s') return v.toFixed(1) + ' ' + _t('ap_tg_taps_s');
    return (v * 100).toFixed(1) + '%';
  };
  const trainingKeys = new Set();
  const activationKey = e => e.code === 'Space' || e.code === 'Enter';
  window.addEventListener('keydown', e => { if (activationKey(e)) trainingKeys.add(e.code); }, true);
  window.addEventListener('keyup', e => trainingKeys.delete(e.code), true);
  window.addEventListener('blur', () => trainingKeys.clear());
  const menuArt = name => `<img class="ap-art" src="${esc(asset('/apps/' + GAME_ID + '/art/' + name + '.svg'))}" alt="" decoding="async">`;
  const pageHeading = (title, art, hint) => `<header class="ap-pagehead" data-art="${esc(art)}">
    <img src="${esc(asset('/apps/' + GAME_ID + '/art/' + art + '.webp'))}" alt="" width="1200" height="600" decoding="async">
    <h1>${esc(_t(title))}</h1>
  </header>${hint ? `<p class="ap-hint ap-page-hint">${esc(_t(hint))}</p>` : ''}`;

  // Safari only lets a page make sound from an AudioContext that was started during a click, and the
  // engine is created a few seconds after the click (it waits for the server). So one context is made
  // and reused during automatic resume; a gesture unlocks that same context.
  let sharedAC = null;
  function unlockAudio() {
    try {
      const A = window.AudioContext || window.webkitAudioContext; if (!A) return;
      audioContext();
      if (sharedAC.state === 'suspended'||sharedAC.state === 'interrupted') { const r = sharedAC.resume(); if (r && r.catch) r.catch(() => {}); }
      const src = sharedAC.createBufferSource(); src.buffer = sharedAC.createBuffer(1, 1, 22050); src.connect(sharedAC.destination); src.start(0);
    } catch (_) { /* no sound is better than no game */ }
  }
  ['pointerdown', 'mousedown', 'touchend', 'click', 'keydown'].forEach(ev => document.addEventListener(ev, unlockAudio, { capture: true, passive: true }));
  const audioContext = () => {
    const A=window.AudioContext||window.webkitAudioContext;
    if(!A)return undefined;
    if(!sharedAC||sharedAC.state==='closed')sharedAC=new A();
    return sharedAC;
  };

  const esc = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const $ = (sel, r) => (r || root).querySelector(sel);
  const money = n => '$' + Math.round(n).toLocaleString((window.mvmOS && window.mvmOS.lang) || undefined);
  function lapStr(s) {
    if (s == null || !isFinite(s)) return '–:––.–––';
    const ms = Math.round(s * 1000);
    return Math.floor(ms / 60000) + ':' + (ms % 60000 / 1000).toFixed(3).padStart(6, '0');
  }
  const secStr = s => (s == null || !isFinite(s) ? '–.––' : s.toFixed(2));
  function hourStr(h) {
    try { return new Intl.DateTimeFormat((window.mvmOS && window.mvmOS.lang) || undefined, { hour: 'numeric', minute: '2-digit' }).format(new Date(2000, 0, 1, h, 0)); }
    catch (_) { return h + ':00'; }
  }
  function dateStr(ts) {
    try { return new Intl.DateTimeFormat((window.mvmOS && window.mvmOS.lang) || undefined, { dateStyle: 'short', timeStyle: 'short' }).format(new Date(ts * 1000)); }
    catch (_) { return new Date(ts * 1000).toLocaleString(); }
  }
  const sky = c => (c.rain > 0.5 ? '🌧️' : c.rain > 0.02 ? '🌦️' : c.cloud > 0.72 ? '☁️' : c.cloud > 0.35 ? '⛅' : '☀️');
  const trackName = id => {
    const teamName = G?.team?.team_name;
    if (id === 'own' && teamName) return teamName;
    const track = G?.tracks?.find(entry => entry.id === id);
    if (track) return track.name;
    const key = id === 'own' ? 'ap_tb_name_def' : 'ap_trk_' + id;
    const name = _t(key);
    return name === key ? id : name;
  };
  const roundTrack = div => (div && div.calendar && div.calendar[div.round - 1] && div.calendar[div.round - 1].track) || 'zandvoort';
  const leagueDayReady = s => (
    (s.league.phase === 'practice' && s.stage < 3) ||
    (s.league.phase === 'qualifying' && s.stage === 3) ||
    (s.league.phase === 'race' && s.stage === 4)
  );

  let careerDates;
  const careerTimezone = () => window.mvmOS?.dateTimePicker?.settings()?.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  let activityRevision = 0;
  const highlightedActivity = new Set();
  function careerDate(epoch, type='datetime') {
    if (!epoch) return '';
    const picker = window.mvmOS?.dateTimePicker;
    return picker ? picker.format(picker.fromEpoch(epoch,{type}), {type}) : '…';
  }
  function prepareCareerDates() {
    if (!careerDates) careerDates = (async () => {
      if (!window.mvmOS?.dateTimePicker) await new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = asset('/datetime-picker.js'); script.onload = resolve; script.onerror = reject;
        document.head.appendChild(script);
      });
      await window.mvmOS.dateTimePicker.ready();
      if (screen === 'division') paintDivision();
      if (screen === 'driver' && ['academy','transfers'].includes(staffTab)) paintDriver();
    })().catch(() => { careerDates = null; });
    return careerDates;
  }

  async function recordDates() {
    await prepareCareerDates();
    return careerDate;
  }

  async function api(path, body) {
    const r = await fetch('/pub/' + GAME_ID + path, {
      method: body ? 'POST' : 'GET',
      cache: 'no-store',
      headers: Object.assign({ 'X-GH-Token': token(), 'X-Racelandia-Timezone': careerTimezone() }, body ? { 'Content-Type': 'application/json' } : {}),
      body: body ? JSON.stringify(body) : undefined,
    });
    await namesReady;
    const d = displayNames(await r.json().catch(() => ({})));
    if(d.training_hall)d.training_hall.received_at=performance.now();
    if(d.academy)d.academy.received_at=performance.now();
    if(d.practice)d.practice.received_at=performance.now();
    if(d.transfers)d.transfers_received_at=performance.now();
    return { ok: r.ok, d };
  }

  async function loadMods() {
    if (mods) return mods;
    const three = await import(asset('/apps/' + GAME_ID + '/three.module.min.js'));
    const SIM = await import(asset('/apps/' + GAME_ID + '/sim.js'));
    const VIEW = await import(asset('/apps/' + GAME_ID + '/view3d.js'));
    const TIMING = await import(asset('/apps/' + GAME_ID + '/timing.js'));
    const RACE = await import(asset('/apps/' + GAME_ID + '/race.js'));
    const DIVISION = await import(asset('/apps/' + GAME_ID + '/division.js'));
    const AUDIO = await import(asset('/apps/' + GAME_ID + '/engine-audio.js'));
    const ANALYSIS = await import(asset('/apps/' + GAME_ID + '/analysis.js'));
    const RADIO = await import(asset('/apps/' + GAME_ID + '/radio.js'));
    const COMMENTARY = await import(asset('/apps/' + GAME_ID + '/commentary.js'));
    if (!FX) FX = await import(asset('/apps/' + GAME_ID + '/specialist-fx.js'));
    mods = { THREE: three, SIM, VIEW, TIMING, RACE, DIVISION, AUDIO, ANALYSIS, FX, RADIO, COMMENTARY };
    if (!tracksCat) tracksCat = await (await fetch(asset('/pub/' + GAME_ID + '/tracks.json'))).json();
    return mods;
  }

  // The weather of a circuit is fetched when it is opened and kept for a few hours, so browsing
  // the garage does not ask the weather service again and again.
  const forecasts = {};
  let simMod = null, FX = null;
  async function loadSim() { if (!simMod) simMod = await import(asset('/apps/' + GAME_ID + '/sim.js')); return simMod; }
  // The circuit's local time now, with minutes: the moment the forecast was fetched plus the time since.
  const nowFrac = () => (G && G.fc ? (G.fc.now_frac ?? G.fc.now ?? G.fc.hour) + (Date.now() - G.fc.at) / 3600e3 : cfg.hour) % 24;
  async function loadForecast(id, visit) {
    await loadSim();
    const key = id + ':' + Math.floor(Date.now() / 3600e3);
    if (!forecasts[key]) {
      const r = await api('/forecast?track=' + encodeURIComponent(id));
      if (!r.ok) return;
      forecasts[key] = { ...r.d, at: Date.now() };
    }
    if (visit != null && visit !== navigation) return;
    const f = forecasts[key];
    G.forecast = f.forecast; G.live = f.live; G.fc = f;
    cfg.hour = Math.floor(nowFrac());   // a test always runs at the circuit's current hour
    compound = recShown(cond(cfg.hour));
  }

  // A circuit built once and kept: the official ones come from the shipped catalogue, the own one from the garage.
  function useTrack(id) {
    const def = id === 'own' ? G.own : (tracksCat && tracksCat[id]);
    if (!def || !mods) return null;
    const key = id + ':' + def.length + ':' + def.start + ':' + def.points.length + ':' + JSON.stringify(def.grandstands||[]);
    if (!builtTracks[key]) builtTracks[key] = mods.SIM.buildTrack({ id, points: def.points, width: def.width, runoff: def.runoff, sectors: def.sectors, start: def.start, grandstands: def.grandstands });
    return builtTracks[key];
  }

  // ── skeleton ──
  function restoreMenuOffsets() {
    for (const row of remountedMenus) {
      if (row.getClientRects().length) {
        row.scrollLeft = menuOffsets.get(row);
        remountedMenus.delete(row);
      } else if (!row.isConnected) {
        remountedMenus.delete(row);
      }
    }
  }

  function renderGame(r, options = {}) {
    if (options.reconnect && appNode && G) {
      root = r;
      if (appNode.parentNode !== root) {
        root.appendChild(appNode);
        for (const row of appNode.querySelectorAll('[data-ui-scroll]')) {
          if (menuOffsets.has(row)) remountedMenus.add(row);
        }
        restoreMenuOffsets();
      }
      if (lastFocus?.isConnected) lastFocus.focus({ preventScroll: true });
      startEnergyRefresh();
      view?.resize();
      return;
    }
    screenCache.clear();
    remountedMenus.clear();
    homeAdviceFilter = pendingAdviceFilter = null;
    adviceFilterFailed = false;
    closeGarageView();sndStop();scStop();clearInterval(divisionTimer);divisionTimer=null;clearInterval(hallTimer);hallTimer=null;
    clearTimeout(resumeTimer);resumeBusy=false;resumeError='';pending=null;pitModal=false;G=null;
    if(view){view.destroy();view=null;}
    if(divisionPlayback){divisionPlayback.destroy();divisionPlayback=null;}

    root = r;
    root.innerHTML = `
      <div class="ap-app">
        <header class="ap-top">
          <div class="ap-brand">🏁 <b>${esc(_t('ap_title'))}</b></div>
          <nav class="ap-tabs" data-ui-scroll="main" aria-label="${esc(_t('ap_title'))}">
            <button data-tab="home">🏠 <span>${esc(_t('ap_tab_home'))}</span></button>
            <button data-tab="team">🏁 <span>${esc(_t('ap_tab_team'))}</span></button>
            <button data-tab="garage">🔧 <span>${esc(_t('ap_tab_garage'))}</span></button>
            <button data-tab="lab">🔬 <span>${esc(_t('ap_tab_lab'))}</span></button>
            <button data-tab="warehouse">📦 <span>${esc(_t('ap_tab_warehouse'))}</span></button>
            <button data-tab="driver">🧑‍✈️ <span>${esc(_t('ap_staff'))}</span></button>
            <button data-tab="division">🏆 <span>${esc(_t('ap_divisions'))}</span></button>
            <button data-tab="finance">💳 <span>${esc(_t('ap_finances'))}</span></button>
            <button data-tab="stats">📊 <span>${esc(_t('ap_tab_stats'))}</span></button>
            <button data-tab="track" hidden>🎥 <span>${esc(_t('ap_tab_track'))}</span></button>
          </nav>
          <div class="ap-status">
            <a class="ap-chip ap-status-link" id="ap-budget" href="#ap-finance" aria-label="${esc(_t('ap_finances'))}"><span aria-hidden="true">💰</span><span data-budget-value>—</span></a>
            <button type="button" class="ap-chip ap-status-link ap-hall-chip" id="ap-hall-shortcut" aria-label="${esc(_t('ap_hall_title'))}"><span aria-hidden="true">⏱</span><span class="ap-hall-chip-value" aria-hidden="true">—</span></button>
            <details class="ap-header-menu" id="ap-header-menu">
              <summary class="ap-chip ap-status-link" aria-label="${esc(_t('ap_menu'))}"><span class="ap-header-menu-icon" aria-hidden="true"></span><span class="ap-unread-badge" data-activity-badge aria-hidden="true" hidden></span></summary>
              <div class="ap-header-menu-panel">
                <button type="button" class="ap-btn ap-ghost" data-open-activity>${esc(_t('ap_activity_title'))}</button>
                <button type="button" class="ap-btn ap-ghost" id="ap-leave">${esc(_t('ap_activity_exit'))}</button>
              </div>
            </details>
          </div>
        </header>
        <main class="ap-main">
          <section id="ap-home" class="ap-screen"></section>
          <section id="ap-team" class="ap-screen"></section>
          <section id="ap-garage" class="ap-screen"></section>
          <section id="ap-setup" class="ap-screen"></section>
          <section id="ap-lab" class="ap-screen"></section>
          <section id="ap-warehouse" class="ap-screen"></section>
          <section id="ap-driver" class="ap-screen"></section>
          <section id="ap-hall" class="ap-screen"></section>
          <section id="ap-division" class="ap-screen"></section>
          <section id="ap-finance" class="ap-screen"></section>
          <section id="ap-stats" class="ap-screen"></section>
          <section id="ap-activity" class="ap-screen"></section>
          <section id="ap-track" class="ap-screen"></section>
        </main>
        <div id="ap-modal" class="ap-modal" hidden></div>
      </div>`;
    appNode = root.querySelector('.ap-app');
    appNode.addEventListener('focusin', e => { lastFocus = e.target; });
    appNode.addEventListener('scroll', e => {
      const row = e.target;
      if (row.hasAttribute('data-ui-scroll') && row.getClientRects().length) {
        menuOffsets.set(row, row.scrollLeft);
      }
    }, { capture: true });
    function openMenu(tab) {
      // a menu click returns to the screen as it was left: same sub-view, same scroll position
      const from = $('#ap-' + screen), to = $('#ap-' + tab);
      if (from) scrollMemo[screen] = from.scrollTop;
      go(tab);
      if (to) to.scrollTop = scrollMemo[tab] || 0;
    }
    root.querySelectorAll('.ap-tabs button').forEach(b => b.addEventListener('click', () => openMenu(b.dataset.tab)));
    $('#ap-budget').addEventListener('click', e => {
      e.preventDefault();
      if (G && !over) openMenu('finance');
    });
    $('#ap-hall-shortcut').addEventListener('click', () => {
      if (G && !over && screen !== 'hall') openMenu('hall');
    });
    const headerMenu = $('#ap-header-menu');
    appNode.addEventListener('click', e => {
      if (!headerMenu.contains(e.target)) headerMenu.open = false;
      if (e.target.closest('[data-open-hall]')) openMenu('hall');
    });
    headerMenu.addEventListener('keydown', e => {
      if (e.key !== 'Escape' || !headerMenu.open) return;
      e.stopPropagation();
      headerMenu.open = false;
      headerMenu.querySelector('summary').focus();
    });
    $('[data-open-activity]', headerMenu).addEventListener('click', () => {
      if (!G || over) return;
      headerMenu.open = false;
      highlightedActivity.clear();
      go('activity');
      focusTarget($('#ap-activity h1'));
      refreshActivity();
    });
    $('#ap-leave').addEventListener('click', async () => {
      headerMenu.open = false;
      if (pending) return;
      const running = G?.career?.active_session || (run && !run.done);
      if (running && !await confirmGame(_t('ap_leave_confirm'))) return;
      mp.send({ type: 'ap_finish' });
      setTimeout(() => { location.href = '/pub/gamehub/?game=' + GAME_ID; }, 250);
    });
    window.addEventListener('resize', () => view && view.resize());
    load();
  }

  async function load() {
    await uiReady;
    await prepareCareerDates();
    const { ok, d } = await api('/state');
    if (!ok) { render($('#ap-garage'), `<div class="ap-empty">${esc(_t('ap_error'))}</div>`); go('garage'); return; }
    if (!FX) FX = await import(asset('/apps/' + GAME_ID + '/specialist-fx.js'));
    adopt(d);
    if (!cfg.hourSet) cfg.hour = G.hour;
    compound = recShown(cond(cfg.hour));
    paintStatus();
    if(deferredGo){const msg=deferredGo;deferredGo=null;receiveGo(msg);return;}
    const active=G.career.active_session;
    if(active&&run&&!run.done&&pb.msg?.session===active.id){pb.playing=true;go('track');return;}
    run=null;summary=null;busy=false;gview='cars';pview='list';teamView='overview';go('home');
    if(active)requestResume();
  }
  function adopt(d) {
    stateRevision++;
    G = d; G.live = !!d.weather_live;
    homeAdviceFilter ??= d.home_advice_filter ?? 'all';
    if(!soundLoaded){soundLoaded=true;sndMode=['full','effects','off'].includes(d.sound_mode)?d.sound_mode:'full';sndOn=sndMode!=='off';}
    if(!d.tracks.some(t=>t.id===curTrack))curTrack=d.tracks[0]?.id || 'own';
    { const f = forecasts[curTrack + ':' + Math.floor(Date.now() / 3600e3)]; if (f) { G.forecast = f.forecast; G.live = f.live; G.fc = f; cfg.hour = Math.floor(nowFrac()); } }
    if(d.division?.locked_setup)setups[roundTrack(d.division)]={...d.division.locked_setup};
    d.tracks.forEach(t => { if (!setups[t.id]) setups[t.id] = Object.assign({}, t.setup); });
  }

  const hasTrackContent = () => !!(divisionPlayback || run || summary || pending || G?.career.active_session);
  function updateTrackTab() {
    const tab = root?.querySelector('[data-tab="track"]');
    if (tab) tab.hidden = !hasTrackContent();
  }
  let navigation = 0;
  function focusTarget(target) {
    if (!target) return;
    if (!target.matches('button, input, select, textarea, a[href], [tabindex]')) target.tabIndex = -1;
    if (target.matches('[data-training-game]')) target.classList.add('ap-training-target');
    target.focus({preventScroll:true});
    target.scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth',block:'center'});
  }
  function go(s, target) {
    const visit = ++navigation;
    if(s==='division' && G?.team){
      const car=G.team.cars.find(c=>c.id===G.team.active_car);
      if(car?.pilot_id && car.pilot_id!==G.team.active_pilot){
        return flushSetup().then(ok=>ok?api('/team/select-car',{id:car.id}):null).then(r=>{if(!r)return;if(r.ok){setups={};adopt(r.d);paintStatus();return go('division',target);}else notifyGame(careerError(r.d.error));});
      }
    }
    updateTrackTab();
    if (s === 'track' && !hasTrackContent()) s = 'garage';
    if(builder&&teamView!=='builder'){builder.destroy();builder=null;}
    if (s !== 'lab') labMod?.stop();
    if(s==='division'&&!['S','M','H'].includes(compound))compound='M';
    if(s==='team'){if(editEntry){editFrom='driver';editEntry=false;}else if(editFrom){editFrom=null;teamView='overview';if(builder){builder.destroy();builder=null;}}}
    screen = s;clearInterval(divisionTimer);divisionTimer=null;clearInterval(hallTimer);hallTimer=null;
    if(divisionPlayback){if(s==='track')divisionPlayback.resume();else divisionPlayback.pause();}
    root.querySelectorAll('.ap-screen').forEach(x => { x.style.display = x.id === 'ap-' + s ? '' : 'none'; });
    root.querySelector('.ap-app').dataset.screen = s;
    restoreMenuOffsets();
    const activeTab = s === 'setup' ? setupFrom : s === 'team' && editFrom ? editFrom : s;
    root.querySelectorAll('.ap-tabs button').forEach(b => {
      const active = b.dataset.tab === activeTab;
      const changed = active && !b.classList.contains('on');
      b.classList.toggle('on', active);
      if (active) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
      if (changed) {
        const nav = b.parentElement;
        const tab = b.getBoundingClientRect(), strip = nav.getBoundingClientRect();
        if (tab.right <= strip.left) nav.scrollLeft += tab.left - strip.left;
        else if (tab.left >= strip.right) nav.scrollLeft += tab.right - strip.right;
      }
    });
    if (s === 'division' && target) divisionTab = target === '.ap-weekend-stages' ? 'weekend' : 'calendar';
    const signature = JSON.stringify([stateRevision, s === 'garage' ? gview : s === 'setup' ? setupPage : s === 'team' ? teamView : s === 'driver' ? [pview, staffTab] : s === 'division' ? divisionTab : '', curTrack]);
    const refresh = screenCache.get(s) !== signature;
    screenCache.set(s, signature);
    let rendered;
    if (target || refresh || s === 'track' || s === 'lab' || s === 'hall' || s === 'finance') {
      if (s === 'home') rendered = paintHome();
      else if (s === 'team') rendered = paintTeam();
      else if (s === 'garage') rendered = paintGarage();
      else if (s === 'setup') rendered = paintSetup();
      else if (s === 'warehouse') rendered = paintWarehouse();
      else if (s === 'lab') rendered = paintLab();
      else if (s === 'driver') rendered = paintDriver();
      else if (s === 'hall') rendered = paintHall();
      else if (s === 'division') rendered = paintDivision();
      else if (s === 'finance') rendered = paintFinances(target === '[data-fin-tab="sponsors"]' ? 'sponsors' : undefined);
      else if (s === 'stats') rendered = paintStats();
      else if (s === 'track') rendered = paintTrack();
    }
    if (s === 'activity') paintActivity();
    startEnergyRefresh();
    if (view) setTimeout(() => view?.resize(), 30);
    if (target) return Promise.resolve(rendered).then(() => {
      if (visit === navigation && root?.isConnected) focusTarget($('#ap-' + s)?.querySelector(target));
    });
  }

  function paintStatus() {
    if (!G) return;
    updateTrackTab();
    const d = G.driver;
    const balance = money(d.budget), budget = $('#ap-budget');
    $('[data-budget-value]', budget).textContent = balance;
    budget.title = _t('ap_finances');
    budget.setAttribute('aria-label', `${_t('ap_finances')} · ${_t('ap_budget')} ${balance}`);
    paintActivityBadge();
    updateTrainingHall();
    updateKartStarts();
    const car=G.team?.cars.find(c=>c.id===d.car_id),pilot=G.team?.pilots.find(p=>p.id===d.pilot_id);
    if(car){car.parts=d.parts;car.level=d.car_level;car.strength=d.car_strength;}
    if(pilot){pilot.name=d.name;pilot.energy=d.energy;pilot.overall=d.overall;pilot.age=d.age;pilot.age_days=d.age_days;}
  }

  const cond = h => G.forecast[((h % 24) + 24) % 24];
  function clockStr(h) {
    const m = Math.round(((h % 24) + 24) % 24 * 60);
    try { return new Intl.DateTimeFormat((window.mvmOS && window.mvmOS.lang) || undefined, { hour: 'numeric', minute: '2-digit' }).format(new Date(2000, 0, 1, Math.floor(m / 60) % 24, m % 60)); }
    catch (_) { return Math.floor(m / 60) + ':' + String(m % 60).padStart(2, '0'); }
  }
  // Chance of rain at a moment: the forecast's own figure, or its intensity when the day is simulated.
  const rainPct = c => Math.round(100 * Math.max(0, Math.min(1, c.pp != null ? Math.max(c.pp, c.rain || 0) : (c.rain || 0))));
  // What the team's specialists let it see (levels come from the server; null = nobody in the role)
  const lvl = role => G?.specialists?.levels?.[role] ?? null;
  // where a circuit is on Earth: the sky above it follows the sun and the moon there
  const siteOf = id => { const t = (G?.tracks || []).find(x => x.id === id); return t && t.lat != null ? { lat: t.lat, lon: t.lon, id } : { id }; };
  const wxH = () => (FX ? FX.wxHalf(lvl('meteorologist')) : null);
  const stratOn = () => lvl('strategist') != null;
  const recShown = c => (stratOn() ? recommend(c) : 'M');          // the tyre call belongs to the strategist
  const isRaining = c => (c.rain || 0) > 0.02;   // the same limit the 3D view draws raindrops at
  // What the next hour holds, minute by minute, from the same forecast the simulation reads.
  function wxOutlook(SIM, forecast, hf, span = 60) {
    const at = m => SIM.condAt(forecast, hf + m / 60);
    const now = isRaining(at(0)), short = span < 60;
    let change = null;
    for (let s = 15; s <= span * 60 && change == null; s += 15) if (isRaining(at(s / 60)) !== now) change = short ? Math.max(1, Math.round(s / 60)) : Math.ceil(s / 60);
    const msg = (short ? { 1: 'ap_wx_short_wet', 2: 'ap_wx_short_stops', 3: 'ap_wx_short_dry', 4: 'ap_wx_short_starts' }[(now ? 1 : 3) + (change == null ? 0 : 1)] : null)
      || (now ? (change == null ? 'ap_wx_rain_all' : 'ap_wx_rain_stops') : (change == null ? 'ap_wx_dry_all' : 'ap_wx_rain_starts'));
    return { now, change, msg, span, steps: [0, 15, 30, 45, 60].map(m => ({ m, c: at(m) })) };
  }
  function wxStepsHtml(o, hf) {
    const half = wxH();
    return `<div class="ap-wxsteps">${o.steps.map(x => `<div><small>${esc(x.m ? '+' + x.m + ' ' + _t('ap_min') : _t('ap_now'))}</small><span>${sky(x.c)}</span><b>${esc(FX.wxText(rainPct(x.c), 'o' + Math.floor(hf * 4) + ':' + x.m, half))}</b><em>${esc(clockStr(hf + x.m / 60))}</em></div>`).join('')}</div>`;
  }
  const wxMsgText = o => _t(o.msg, { n: o.change ?? o.span });
  // The wording of the coming minutes for the weaker meteorologists: a range of chances, not the minute the rain changes.
  function wxAheadText(SIM, forecast, hf, o, minutes) {
    const half = wxH();
    if (half == null) return _t('ap_wx_none');
    if (!FX.wxShortOn(half)) return _t('ap_wx_hourly_only');
    if (FX.wxExact(half) || half <= 6) return wxMsgText(o);
    const top = Math.max(...[0, minutes / 2, minutes].map(m => rainPct(SIM.condAt(forecast, hf + m / 60))));
    return _t('ap_wx_short_chance', { n: FX.wxText(top, 'a' + Math.floor(hf * 6), half), m: minutes });
  }
  function wxNowHtml(SIM, forecast, hf, cn) {
    const o = wxOutlook(SIM, forecast, hf, 10), half = wxH();
    const rainText = _t('ap_wx_raining') + ' · ' + _t('ap_wx_intensity', { n: ((cn.rain || 0) * 2.5).toFixed(1) });
    // one place tells it at a glance: raining (how much), wet (how wet) or dry
    const lead = o.now ? rainText : trackText(cn);
    const state = lead + (half == null || o.now ? '' : ' · ' + _t('ap_wx_chance', { n: FX.wxText(rainPct(cn), 'n' + Math.floor(hf * 6), half).replace('%', '') }));
    // phone: only the rain figure on the row, the whole text opens on a tap (see #h-wx click)
    const brief = lead + (half == null || o.now ? '' : ' · ' + FX.wxText(rainPct(cn), 'n' + Math.floor(hf * 6), half).replace('%', '') + '%');
    return `<b><span class="ap-wx-c">${sky(cn)} ${esc(brief)}</span><span class="ap-wx-f">${sky(cn)} ${esc(state)}</span></b><br><span class="ap-wx-a">${esc(_t('ap_air'))} ${Math.round(cn.air)}° · ${esc(_t('ap_asphalt'))} ${Math.round(cn.track)}°</span><br><small>${esc(wxAheadText(SIM, forecast, hf, o, 10))}</small>${FX.wxShortOn(half) ? `<br><small class="ap-hint">${esc(_t('ap_wx_tap'))}</small>` : ''}`;
  }
  // Where the tyres change: intermediates from 0.15 of water (where the rivals change too; the grip curves cross at about 0.2), full wets from 1.05.
  const WET_I = 0.15, WET_W = 1.05;
  // The state of the track in one short phrase: dry, or how wet it is with the film of water as a number (the rain itself says how much falls)
  const waterNum = w => (w < 0.1 ? w.toFixed(2) : w.toFixed(1));
  const trackText = c => ((c.water || 0) > 0.05 ? _t(trackWetKey(c.water)) + ' ' + waterNum(c.water) : _t('ap_wx_track_dry'));
  const recommend = c => (c.water > WET_W ? 'W' : c.water > WET_I || c.rain > 0.2 ? 'I' : c.track < 22 ? 'S' : c.track > 44 ? 'H' : 'M');
  const tinfo = () => G.tracks.find(t => t.id === curTrack) || G.tracks[0];
  const setup = () => setups[curTrack];
  // The setup is saved for the open car shortly after the last slider move. Anything still waiting is sent at once
  // before another car is opened, otherwise it would be stored on the wrong car and the open car would lose it.
  let setupSave = null;
  let setupSaving = Promise.resolve(true);
  function queueSetupSave(track, S) {
    clearTimeout(saveTimer); setupSave = { track, setup: { ...S } };
    saveTimer = setTimeout(flushSetup, 600);
  }
  async function flushSetup() {
    clearTimeout(saveTimer); saveTimer = 0;
    const job = setupSave; setupSave = null;
    if (job) setupSaving = setupSaving.then(async () => {
      try {
        const result = await api('/setup', job);
        if (result.ok) return true;
      } catch (_) { /* retain the draft so switching cannot silently lose it */ }
      if (!setupSave) setupSave = job;
      notifyGame(_t('ap_error'));
      return false;
    });
    return setupSaving;
  }
  // opening another car keeps the page where it was instead of jumping back to the top
  async function openCar(id) {
    if (!await flushSetup()) return false;
    const r = await api('/team/select-car', { id });
    if (!r.ok) { notifyGame(careerError(r.d.error)); return false; }
    return r;
  }
  const isHost = () => { try { return mp.isHost(); } catch (_) { return true; } };
  const canChange = () => !multi || isHost();
  // parc fermé before the race: the starting fuel of the weekend's circuit may still be set (nothing is refuelled at the box)
  const raceFuelOpen = () => !!G.division?.locked_setup && G.division.phase === 'race' && !G.career?.active_session && curTrack === roundTrack(G.division);
  const sessLaps = () => multi ? cfg.laps : G.practice?.laps ?? 8;
  // the cars of a practice: the ticked ones, in the order of the team; the setup each goes out with on this circuit
  const defaultSetup = () => Object.fromEntries(G.defs.map(x => [x.key, x.def]));
  const carSetupOf = id => id === teamRoster().active_car ? setup() : teamRoster().cars.find(c => c.id === id)?.setups?.[curTrack] || defaultSetup();
  function markedIds() {
    const team = teamRoster();
    if (team.cars.length < 2 || !markedCars) return team.cars.some(c => c.id === team.active_car) ? [team.active_car] : [];
    return team.cars.filter(c => markedCars.includes(c.id)).map(c => c.id);
  }
  function energyBlock(name,energy,cost=0,attr='data-driver-energy') {
    const raw=G.driver.energy_regen_hour??15,rate=Math.round(raw*10)/10,full=Math.max(0,100-energy)/raw*3600;
    const refill=energy>=100?_t('ap_energy_rate',{rate}):_t('ap_energy_refill',{rate,time:durationText(full)});
    return `<div ${attr} class="ap-driver-energy"><b>${esc(_t('ap_driver_energy_now',{name,energy:Math.floor(energy*10)/10}))}</b><p class="ap-hint">${esc(refill)}</p>${cost?`<p class="ap-hint">${esc(_t('ap_energy_use',{cost:Math.round(cost*10)/10}))}</p>`:''}</div>`;
  }
  function driverEnergy(cost=0) {
    const d=G.driver;if(!d.has_driver)return '';
    return energyBlock(d.name,d.energy,cost);
  }
  // a league weekend: both drivers of the team, each with their own energy and the cost of their next session
  function teamEnergy(s) {
    const rows=(s.slots||[]).filter(x=>x.pilot_id&&x.energy!=null);
    if(!rows.length)return driverEnergy(s.energy);
    return rows.map(x=>energyBlock(personName(x)||x.name,x.energy,x.energy_cost,'data-team-energy')).join('');
  }

  function startEnergyRefresh(){
    clearInterval(divisionTimer);divisionTimer=null;clearInterval(hallTimer);hallTimer=null;
    if(!G)return;
    updateTrainingHall();
    updateKartStarts();
    updatePracticeStarts();
    updateTransferCountdowns();
    hallTimer=setInterval(() => { updateTrainingHall(); updateKartStarts(); updatePracticeStarts(); updateTransferCountdowns(); updateWeekendClock(); },1000);
    if(screen==='track')return;
    const academyRecruitment = ({ limit, signed, roster, offers }) => JSON.stringify([limit, signed, roster, offers]);
    divisionTimer=setInterval(async()=>{
      if(document.hidden||busy||pending||hallPurchase||gameDialog||!$('#ap-modal')?.hidden)return;
      const current=screen,driver=G.driver,node=root,revision=activityRevision;let response;
      try{response=await api('/state');}catch(_){return;}
      if(!response.ok||screen!==current||root!==node||G.driver!==driver||revision!==activityRevision||busy||pending||hallPurchase||gameDialog||!$('#ap-modal')?.hidden)return;
      if (current === 'home') {
        const keep = setups;
        adopt(response.d); setups = keep;
        paintStatus(); paintHome();
        return;
      }
      const oldHall=G.training_hall?.remaining,oldDiv=JSON.stringify(G.division?.weekend||G.division?.round||0);
      const oldQuote = current === 'hall' ? hallQuote() : '';
      const oldWorld = JSON.stringify(G.division?.league || null), oldAcademy = academyRecruitment(G.academy);
      const oldTransfers = transferSignature(G.transfers);
      const keep=setups,sc=$('#ap-'+screen),top=sc?sc.scrollTop:0;adopt(response.d);setups=keep;paintStatus();
      updateHomeCircuitLock();
      if (screen === 'team') builder?.setLocked(homeCircuitLocked());
      // the background refresh never rebuilds a screen the player is working in; division only when its weekend moved on
      if(screen==='division'){if(oldDiv!==JSON.stringify(G.division?.weekend||G.division?.round||0)||oldWorld!==JSON.stringify(G.division?.league||null)){paintDivision();if(sc)sc.scrollTop=top;}}
      else if(screen==='hall' && oldQuote !== hallQuote()){paintHall();sc.scrollTop=top;}
      else if(screen==='activity' && G.activity_unread){refreshActivity();}
      else if(screen==='driver'){
        if ((staffTab === 'academy' && oldAcademy !== academyRecruitment(G.academy)) ||
            (staffTab === 'transfers' && oldTransfers !== transferSignature(G.transfers))) {
          paintDriver(); if(sc)sc.scrollTop=top; return;
        }
        if(oldHall!==G.training_hall?.remaining){paintDriver();if(sc)sc.scrollTop=top;return;}
        const panel=$('[data-driver-energy]');if(panel)panel.outerHTML=driverEnergy();
        const meter=$('.ap-meter.ap-energy i');if(meter)meter.style.width=G.driver.energy+'%';
        $('#ap-driver').querySelectorAll('[data-crew-train]').forEach(b=>{const member=Object.values(G.crew.cars).flatMap(c=>Object.values(c.members)).find(m=>m?.id===b.dataset.member);b.disabled=!member||member.energy<G.crew.train_energy||!!G.career.active_session||!G.training_hall?.remaining;});
        $('#ap-driver').querySelectorAll('[data-staff-train]').forEach(b=>{const member=Object.values(G.specialists.members).find(m=>m?.id===b.dataset.member);b.disabled=!member||member.energy<G.specialists.train_energy||!!G.career.active_session||!G.training_hall?.remaining;});
        $('#ap-driver').querySelectorAll('[data-g]').forEach(b=>b.disabled=G.driver.energy<G.costs.train_energy||!!G.career.active_session||!G.training_hall?.remaining);
      }
    },30000);
  }

  function paintActivityBadge() {
    const badge = $('[data-activity-badge]');
    const unread = G.activity_unread || 0;
    badge.hidden = !unread;
    badge.textContent = unread ? String(unread) : '';
    badge.closest('summary').setAttribute('aria-label', unread
      ? `${_t('ap_menu')}, ${_t('ap_activity_count', {n:unread})}` : _t('ap_menu'));
  }

  function paintActivity(entries, error = false) {
    const host = $('#ap-activity');
    const rows = entries?.map(entry => {
      if (!entry.own && entry.unread) highlightedActivity.add(entry.id);
      const unread = !entry.own && highlightedActivity.has(entry.id);
      const {person, amount, part, role, phase, track} = entry.details;
      const key = `ap_activity_${entry.kind}`;
      const values = {
        person: person ? personName(person) : '',
        amount: amount == null ? '' : money(amount),
        part: part ? _t('ap_part_' + part) : '',
        role: role ? _t('ap_role_' + role) : '',
        phase: phase ? _t('ap_' + phase) : '',
        track: track ? trackName(track) : '',
      };
      return `<li data-id="${entry.id}" class="ap-activity-entry${entry.own ? ' ap-activity-own' : unread ? ' ap-activity-new' : ''}">
        <div><strong>${esc(entry.team ? teamLogoOf(entry.team) + entry.team : myLogo() + _t('ap_your_team'))}</strong>
        ${unread ? `<span class="ap-activity-unread">${esc(_t('ap_activity_unread'))}</span>` : ''}
        <p>${esc(_t(key, values))}</p></div>
        <time datetime="${new Date(entry.at * 1000).toISOString()}">${esc(careerDate(entry.at))}</time>
      </li>`;
    });
    render(host, `<div class="ap-activity"><header class="ap-card"><h1 tabindex="-1">${esc(_t('ap_activity_title'))}</h1>
      <p class="ap-hint">${esc(_t('ap_activity_period'))}</p></header>
      ${rows?.length ? `<ol>${rows.join('')}</ol>` :
        `<p class="ap-card ap-hint" role="status">${esc(_t(error ? 'ap_error' : entries ? 'ap_activity_empty' : 'ap_activity_loading'))}</p>`}
    </div>`);
  }

  async function refreshActivity() {
    const visit = navigation, app = appNode, revision = ++activityRevision;
    try {
      await prepareCareerDates();
      if (app !== appNode || visit !== navigation || revision !== activityRevision) return;
      const {ok, d} = await api('/activity/read', {});
      if (app !== appNode || revision !== activityRevision) return;
      if (!ok) throw new Error('activity');
      activityRevision++;
      G.activity_unread = 0;
      paintActivityBadge();
      if (screen === 'activity' && visit === navigation) paintActivity(d.entries);
    } catch (_) {
      if (app === appNode && screen === 'activity' && visit === navigation &&
          revision === activityRevision && !$('#ap-activity ol')) paintActivity(null, true);
    }
  }
  const energyNow = () => Math.round(G.costs.practice_energy_lap*(sessLaps()+1)*(G.driver.driving_energy_factor??1)*100)/100;
  const health = w => Math.round((1 - w) * 100);
  const healthCol = w => (w < 0.4 ? '#4fd18b' : w < 0.7 ? '#f2c230' : w < 0.9 ? '#ff9a4d' : '#ff5a5a');

  function careerError(code) {
    const academyErrors = {academy_week:'ap_academy_week', academy_full:'ap_academy_full', academy_age:'ap_academy_age',
      academy_empty:'ap_academy_empty', academy_starts:'ap_kart_wait', transfer_bid:'ap_transfer_bad_bid', championship_circuit:'ap_no_track_hint',
      transfer_limit:'ap_transfer_limit', transfer_listed:'ap_transfer_listed', driver_seated:'ap_transfer_seated'};
    if (Object.hasOwn(academyErrors, code)) return _t(academyErrors[code]);
    if (code === 'pilot_minimum') return _t('ap_pilot_minimum');
    return _t(({training_limit:'ap_hall_limit',practice_starts:'ap_practice_wait',stock_quote:'ap_wh_sale_changed',tyre_set:'ap_tyre_set_error',tyre:'ap_tyre_set_error',warehouse_full:'ap_wh_full',designs_full:'ap_wh_full',research_busy:'ap_err_research_busy',queue_full:'ap_err_queue_full',unit:'ap_err_unit',weekend_parts:'ap_weekend_parts',car:'ap_need_car',driver:'ap_need_driver',busy:'ap_active_run_hint',no_archive:'ap_error',
      assignment:'ap_assignment_required',offer:'ap_offer_expired',owned:'ap_car_owned',future:'ap_multiplayer_soon',division_requirements:'ap_division_requirements',weekend_order:'ap_weekend_order',weekend_practice:'ap_weekend_practice',parc_ferme:'ap_parc_ferme',second_car:'ap_both_need_driver',solo_only:'ap_solo_only',budget:'ap_no_budget',energy:'ap_no_energy_run',licence:'ap_err_licence',no_track:'ap_err_no_track',car_limit:'ap_err_car_limit',member:'ap_err_member',occupied:'ap_err_occupied',position:'ap_err_member',role:'ap_err_member'})[code] || 'ap_error');
  }
  function activeRunPanel(){
    if(!G?.career.active_session)return '';
    return `<div class="ap-active-run"><p class="ap-warn">${esc(_t('ap_active_run_hint'))}</p><p class="ap-hint">${esc(_t('ap_resume_run_hint'))}</p>
      <button class="ap-btn ap-sm" data-resume-run ${resumeBusy?'disabled':''}>${esc(_t(resumeBusy?'ap_resuming_run':'ap_resume_run'))}</button>
      ${resumeError?`<p class="ap-warn" role="status">${esc(resumeError)}</p>`:''}</div>`;
  }
  function paintResumeButtons(){
    if(!root)return;
    root.querySelectorAll('[data-resume-run]').forEach(b=>{b.disabled=resumeBusy;b.textContent=_t(resumeBusy?'ap_resuming_run':'ap_resume_run');});
  }
  function bindResume(host){host.querySelectorAll('[data-resume-run]').forEach(b=>on(b, 'click',requestResume));}
  function requestResume(){
    if(!G?.career.active_session||resumeBusy)return;
    const id=G.career.active_session.id;
    if(run&&!run.done&&pb.msg?.session===id){pb.playing=true;go('track');return;}
    if(divisionPlayback?.session===id){go('track');return;}
    resumeBusy=true;resumeError='';busy=true;paintResumeButtons();
    clearTimeout(resumeTimer);
    resumeTimer=setTimeout(()=>{
      resumeBusy=false;busy=false;resumeError=_t('ap_resume_retry');
      if(screen==='division')paintDivision();else if(screen==='setup')paintSetup();else if(screen==='garage')paintGarage();else paintResumeButtons();
    },8000);
    if (G.career.active_session.kind === 'academy_race') {
      api('/academy/race').then(r => {
        if (r.ok) receiveGo(r.d);
        else { clearTimeout(resumeTimer); resumeBusy=false; busy=false; notifyGame(careerError(r.d.error)); paintResumeButtons(); }
      }).catch(() => { clearTimeout(resumeTimer); resumeBusy=false; busy=false; paintResumeButtons(); });
      return;
    }
    mp.send({type:'ap_resume',session:id});
  }
  function receiveGo(msg){
    if(!root||!G){deferredGo=msg;return;}
    clearTimeout(resumeTimer);resumeBusy=false;resumeError='';paintResumeButtons();
    if(pending?.session===msg.session)return;
    if(run&&!run.done&&pb.msg?.session===msg.session){busy=false;pb.playing=true;go('track');return;}
    if(divisionPlayback?.session===msg.session){busy=false;go('track');return;}
    onGo(msg).catch(async error=>{
      console.error(error);pending=null;busy=false;sndStop();scStop();
      if(view){view.destroy();view=null;}
      if(divisionPlayback){divisionPlayback.destroy();divisionPlayback=null;}
      run=null;await load2();resumeError=_t('ap_no_webgl');go('garage');
    });
  }
  function careerCard() {
    const c=G.career,d=G.driver;
    return `<div class="ap-card ap-career"><h2>${esc(_t('ap_team_title'))}</h2><p class="ap-hint">${esc(_t('ap_team_intro'))}</p>
      <p class="ap-hint">${esc(_t('ap_career_save_hint'))}</p><button class="ap-btn ap-sm ap-ghost" data-new-career ${c.active_session || busy ? 'disabled' : ''}>${esc(_t('ap_new_career'))}</button>
      ${c.previous_at ? `<p class="ap-hint">${esc(_t('ap_restore_hint',{n:Math.max(1,Math.ceil((c.previous_at+7*86400-Date.now()/1000)/86400))}))}</p><button class="ap-btn ap-sm ap-ghost" data-restore-career ${c.active_session || busy ? 'disabled' : ''}>${esc(_t('ap_restore_career'))}</button>` : ''}
      ${c.active_session ? `${activeRunPanel()}<button class="ap-btn ap-sm ap-ghost" data-abandon>${esc(_t('ap_abandon_run'))}</button>` : ''}</div>`;
  }
  const characterTraits = ['aggression', 'defence', 'patience'];
  function characterStyle(ch){
    if((ch.defence??50)>=65&&(ch.defence??50)>=(ch.aggression??50))return 'defensive';
    if((ch.aggression??50)>=65)return 'aggressive';
    return (ch.patience??50)>=65?'cautious':'balanced';
  }
  function characterHtml(ch,compact=false){
    if(!ch||!Object.keys(ch).length)return '';
    return `<div class="ap-character ${compact?'compact':''}"><strong>${esc(_t('ap_character'))}: ${esc(_t('ap_style_'+characterStyle(ch)))}</strong><div class="ap-character-traits">${characterTraits.map(k=>{const v=Math.max(0,Math.min(100,Number(ch[k])||0));return `<div><span>${esc(_t('ap_trait_'+k))}<b>${v}</b></span><div class="ap-meter"><i style="width:${v}%"></i></div></div>`;}).join('')}</div>${compact?'':`<p class="ap-hint">${esc(_t('ap_character_hint'))}</p>`}</div>`;
  }
  function pilotOfferDetails(pilot) {
    const character = characterHtml(pilot.character, true);
    const skills = G.skills.map(k => `<div class="ap-offer-skill"><span>${esc(_t('ap_k_' + k))}</span><b>${pilot.skills[k].toFixed(1)}</b></div>`).join('');
    return `<details><summary>${esc(_t('ap_driver_skills'))}${character ? ' · ' + esc(_t('ap_character')) : ''}</summary>
      ${character}${skills}</details>`;
  }
  const pilotAge = pilot => _t(pilot.age_days != null ? 'ap_age_days' : 'ap_age', { n:pilot.age, d:pilot.age_days });
  function transferShortcut() {
    return `<div class="ap-card"><button class="ap-btn ap-ghost" data-open-transfers>${esc(_t('ap_transfers'))}</button></div>`;
  }
  function bindCareer(host) {
    on(host.querySelector('[data-sponsor-open]'), 'click',()=>go('finance', '[data-fin-tab="sponsors"]'));
    on(host.querySelector('[data-open-transfers]'), 'click',()=>openStaff('transfers'));
    bindResume(host);
    const refresh=async(path,body)=>{
      const r=await api(path,body);if(!r.ok){notifyGame(careerError(r.d.error));await load2();if(screen==='driver')paintDriver();else if(screen==='team')paintTeam();else paintGarage();return;}
      if(path==='/session/abandon'){summary=null;sndStop();scStop();if(divisionPlayback){divisionPlayback.destroy();divisionPlayback=null;}pb.playing=false;pb.sent=true;busy=false;pending=null;run=null;if(view){view.destroy();view=null;}render($('#ap-track'), '');}
      adopt(r.d);lastGains=null;lastPotential=null;paintStatus();if(screen==='driver')paintDriver();else if(screen==='team')paintTeam();else paintGarage();
    };
    host.querySelectorAll('[data-new-career]').forEach(b=>on(b, 'click',async()=>{
      if(!await confirmGame(_t('ap_new_career_confirm')))return;
      b.disabled=true;mp.send({type:'ap_new_career',started:G.career.started,language:window.mvmOS?.lang,timezone:careerTimezone()});
    }));
    host.querySelectorAll('[data-restore-career]').forEach(b=>on(b, 'click',async()=>{
      if(!await confirmGame(_t('ap_restore_confirm')))return;
      b.disabled=true;mp.send({type:'ap_restore_career',started:G.career.started,language:window.mvmOS?.lang,timezone:careerTimezone()});
    }));
    host.querySelectorAll('[data-abandon]').forEach(b=>on(b, 'click',async()=>{if(await confirmGame(_t('ap_abandon_confirm')))refresh('/session/abandon',{});}));
  }
  function paintEmptyGarage(host) {
    render(host, `${pageHeading('ap_tab_garage', 'garage')}<div class="ap-card"><p class="ap-hint">${esc(_t('ap_need_car'))}</p><button class="ap-btn" data-open-team>${esc(_t('ap_tab_team'))}</button></div>`);
    host.querySelector('[data-open-team]').onclick=()=>{teamView='overview';go('team');};
  }

  function teamRoster() {
    if (G.team) return G.team;
    const d = G.driver;
    return { cars: d.has_car ? [{ id: d.car_id, number: 1, level: d.car_level, parts: d.parts, pilot_id: d.assigned_pilot_id }] : [],
      pilots: d.has_driver ? [{ ...d, id: d.pilot_id }] : [], active_car: d.car_id, active_pilot: d.pilot_id };
  }
  const assignedPilot = () => teamRoster().cars.find(c=>c.id===teamRoster().active_car)?.pilot_id || null;
  const carName = car => car.name || _t('ap_car_number', { n: car.number });
  function rosterBack(kind) {
    return `<div class="ap-roster-back"><button class="ap-btn ap-sm ap-ghost" data-roster-back="${kind}">◂ ${esc(_t(kind === 'cars' ? 'ap_your_cars' : 'ap_tab_drivers'))}</button></div>`;
  }
  function bindRosterBack(host) {
    host.querySelectorAll('[data-roster-back]').forEach(b => on(b, 'click', () => {
      if (b.dataset.rosterBack === 'cars') { gview='cars'; paintGarage(); }
      else { pview='list'; paintDriver(); }
      host.scrollTop=0;
    }));
  }
  async function selectRoster(kind, id, button, target) {
    const visit = navigation;
    if (button) button.disabled=true;
    try {
      if (!target || id !== teamRoster()[kind === 'car' ? 'active_car' : 'active_pilot']) {
        if (!await flushSetup() || visit !== navigation) return;
        const r=await api('/team/select-' + kind, { id });
        if (!r.ok) { notifyGame(careerError(r.d.error)); return; }
        setups={};adopt(r.d);lastGains=null;lastPotential=null;paintStatus();
      }
      if (visit !== navigation) return;
      if (target) {
        if (kind === 'car') { gview = 'car'; return go('garage', target); }
        staffTab = 'pilots'; pview = 'detail'; return go('driver', target);
      }
      if (kind==='car') { gview='car'; paintGarage(); $('#ap-garage').scrollTop=0; }
      else { pview='detail'; paintDriver(); $('#ap-driver').scrollTop=0; }
    } finally { if(button?.isConnected)button.disabled=false; }
  }
  function circuitsCard() {
    const tracks = G.tracks.map(t => {
      const b = t.bests || {};
      return `<div class="ap-trackcard" data-track="${t.id}">
        <h3 class="ap-circuit-title">${esc(trackName(t.id))}${t.own ? ` <small class="ap-hint">· ${esc(_t('ap_own_badge'))}</small>` : ''}</h3>
        <div class="ap-circuit-actions">
          <button type="button" class="ap-btn ap-sm" data-open="${esc(t.id)}" ${assignedPilot() && t.usable ? '' : 'disabled'}>${esc(_t('ap_open'))}</button>
          <button type="button" class="ap-btn ap-sm ap-ghost" data-circuit-stats="${esc(t.id)}" aria-haspopup="dialog">${esc(_t('ap_tab_stats'))}</button>
        </div>
        <div class="ap-circuit-map" data-circuit-map="${esc(t.id)}"></div>
        <div class="ap-tc-info">${t.usable ? '' : `<p class="ap-hint">🔒 ${esc(_t('ap_licence_needed'))}</p>`}
        <div class="ap-cond">
          ${t.usable ? `<div><span>${esc(_t('ap_your_best'))}</span><b>${lapStr(b.best)}</b></div>
          <div><span>${esc(_t('ap_theoretical'))}</span><b>${lapStr(b.theoretical)}</b></div>
          <div><span>${esc(_t('ap_track_record'))}</span><b>${lapStr(b.record)}</b></div>` : ''}
          ${t.own ? '' : `<div><span>${esc(_t('ap_distance'))}</span><b>${esc(Math.round(t.km).toLocaleString())} km</b></div>
          <div><span>${esc(_t('ap_trip_practice'))}</span><b>${money(t.practice_cost)}</b></div>
          <div><span>${esc(_t('ap_trip_race'))}</span><b>${esc(_t('ap_weekend_estimate',{cost:money(t.weekend_cost_estimate)}))}</b></div>`}
          ${t.usable ? `<div><span>${esc(_t('ap_runs_n'))}</span><b>${b.runs || 0} · 🏁 ${b.races || 0}</b></div>` : ''}
        </div></div></div>`;
    }).join('');
    return `<div class="ap-card" data-circuit-list><h2>${esc(_t('ap_circuits'))}</h2>${tracks}</div>`;
  }
  // the home dashboard: the advice of the team's people, from the state already loaded
  let homeMod = null;
  async function setHomeAdviceFilter(choice) {
    const node = appNode;
    const saving = pendingAdviceFilter !== null;
    pendingAdviceFilter = choice;
    adviceFilterFailed = false;
    paintHome();
    if (saving) return;
    try {
      while (pendingAdviceFilter !== homeAdviceFilter) {
        const filter = pendingAdviceFilter;
        try {
          const { ok, d } = await api('/home/advice-filter', { filter });
          if (appNode !== node) return;
          if (ok && d.filter === filter) homeAdviceFilter = filter;
        } catch (_) {
          if (appNode !== node) return;
        }
        if (pendingAdviceFilter === filter) {
          adviceFilterFailed = homeAdviceFilter !== filter;
          break;
        }
      }
    } finally {
      if (appNode === node) {
        pendingAdviceFilter = null;
        if (screen === 'home') paintHome();
        else screenCache.delete('home');
      }
    }
  }
  async function paintHome() {
    if (!G) return;
    const host = $('#ap-home');
    if (!host.hasChildNodes()) render(host, `<div class="ap-empty">${esc(_t('ap_preparing'))}</div>`);
    if (!homeMod) homeMod = await import(asset('/apps/' + GAME_ID + '/home.js'));
    if (screen !== 'home' || !G) return;
    homeMod.paintHome(host, {
      G, t: _t, esc, personName, money, go, hall: hallView, gameSkills: GAMESKILLS, carName, trackName, pilotOk: !!assignedPilot(), multi,
      careerDate, leagueDayReady: leagueDayReady(G.division), roundTrackName: trackName(roundTrack(G.division)),
      heading: pageHeading('ap_tab_home', 'paddock'),
      adviceFilter: pendingAdviceFilter ?? homeAdviceFilter,
      adviceFilterFailed, setHomeAdviceFilter,
      recCompound: () => { try { return recShown(cond(cfg.hour)); } catch (_) { return null; } },
      openStaff,
      openPilot: (id, target) => {
        if (G.career.active_session && id !== G.team.active_pilot) return openStaff('pilots', `[data-select-pilot="${CSS.escape(id)}"]`);
        return selectRoster('pilot', id, null, target);
      },
      openCar: (id, target) => {
        if (G.career.active_session && id !== G.team.active_car) {
          gview = 'cars'; return go('garage', `[data-select-car="${CSS.escape(id)}"]`);
        }
        return selectRoster('car', id, null, target);
      },
      openCrew: (id, target) => { crewCar = id; screenCache.delete('driver'); return openStaff('crew', target); },
      openOwnCircuit: () => openStaff('team', '[data-home-circuit]'),
      openCircuits: () => { teamView = 'overview'; return go('team', '[data-circuit-list] > h2'); },
      openTyres: (cart, target) => {
        whFilter = 'tyres'; whCartOpen = cart; whSellOpen = false; screenCache.delete('warehouse');
        return go('warehouse', target);
      },
      openLab: async (part, target) => {
        const visit = navigation;
        const mod = await loadLab();
        if (visit !== navigation) return;
        mod.selectPart(part, 'research');
        return go('lab', target);
      },
      openTrack: (id, target) => openSetup(id, 'home', target),
      weatherTrack: tinfo()?.usable ? curTrack : G.tracks.find(track => track.usable)?.id
    });
  }
  function paintTeam() {
    if(!G)return;
    if(teamView==='builder'){if(!builder)paintBuilder();return;}
    if(builder){builder.destroy();builder=null;}
    teamView='overview';
    const host=$('#ap-team');
    render(host, `${pageHeading('ap_tab_team', 'team')}<div class="ap-garage ap-lab-list"><div class="ap-col">${circuitsCard()}</div></div>`);
    bindCareer(host);paintCircuitMaps(host);
    host.querySelectorAll('[data-circuit-stats]').forEach(button => on(button, 'click', async () => {
      try {
        const { showTrackLeaderboard } = await import(asset('/apps/' + GAME_ID + '/division.js'));
        if (!button.isConnected || screen !== 'team') return;
        const id = button.dataset.circuitStats;
        await showTrackLeaderboard(button, {
          name: trackName(id), t: _t, time: lapStr, dates: recordDates, personName,
          load: async () => {
            const result = await api('/tracks/' + encodeURIComponent(id) + '/leaderboard');
            if (!result.ok) throw new Error(result.d.error);
            return result.d.rows;
          },
        });
      } catch (_) { notifyGame(_t('ap_error')); }
    }));
    host.querySelectorAll('[data-open]').forEach(button => button.onclick = async () => {
      button.disabled = true;
      try {
        await openSetup(button.dataset.open, 'team');
      } finally {
        if (button.isConnected) button.disabled = false;
      }
    });
    if(!tracksCat)fetch(asset('/pub/'+GAME_ID+'/tracks.json')).then(r=>r.ok?r.json():null).then(cat=>{if(cat)tracksCat=cat;if(screen==='team'&&teamView==='overview')paintCircuitMaps(host);}).catch(()=>{});
  }
  // the logo (an emoji) of a team, put before its name: the player's own, or the computer team's of that name
  const teamLogoOf = name => (name && G?.team_logos?.[name]) ? G.team_logos[name] + ' ' : '';
  const myLogo = () => (G?.team?.team_logo || '🦅') + ' ';
  const LOGO_CHOICES = ['🦅','🐺','🦁','🐯','🦊','🐉','🦈','🐙','🦂','🦋','🐝','🦉','🐍','🐬','🦄','🐗','🔥','⚡','🌊','🌙','🌞','🌋','💎','👑','🏆','🚀','🎯','🪐','⭐','🍀','🔱','⚓','🗿','🥇','🛞','🏴'];
  function teamNameCard() {
    return `<div class="ap-card"><h2>${esc(_t('ap_team_name'))}</h2><form data-team-name-form><label class="ap-teamname"><span>${esc(_t('ap_team_name'))}</span><input id="ap-team-name" maxlength="28" value="${esc(teamRoster().team_name||'')}" placeholder="${esc(_t('ap_your_team'))}" ${G.career.active_session?'disabled':''}></label><button type="submit" class="ap-btn" ${G.career.active_session?'disabled':''}>${esc(_t('ap_team_save'))}</button><p class="ap-hint" data-team-name-status role="status"></p></form>
      <form data-team-logo-form class="ap-logoform"><label class="ap-teamname"><span>${esc(_t('ap_team_logo'))}</span><input id="ap-team-logo" maxlength="8" size="4" value="${esc(teamRoster().team_logo||'🦅')}" autocomplete="off"></label><button type="submit" class="ap-btn">${esc(_t('ap_team_save'))}</button>
      <div class="ap-logochoices">${LOGO_CHOICES.map(e=>`<button type="button" class="ap-logochoice" data-logo-pick="${e}" aria-label="${e}">${e}</button>`).join('')}</div>
      <p class="ap-hint">${esc(_t('ap_team_logo_hint'))}</p><p class="ap-hint" data-team-logo-status role="status"></p></form></div>`;
  }
  function bindTeamName(host) {
    {const lf=host.querySelector('[data-team-logo-form]');
      if(lf){const input=lf.querySelector('input'),status=lf.querySelector('[data-team-logo-status]');
        lf.querySelectorAll('[data-logo-pick]').forEach(b=>b.onclick=()=>{input.value=b.dataset.logoPick;});
        lf.onsubmit=async e=>{e.preventDefault();const button=lf.querySelector('button[type=submit]');button.disabled=true;
          try{const r=await api('/team/logo',{logo:input.value});if(!r.ok){status.textContent=_t('ap_team_logo_error');return;}const keep=setups;adopt(r.d);setups=keep;paintStatus();input.value=teamRoster().team_logo;status.textContent=_t('ap_team_saved');}
          catch(_){status.textContent=_t('ap_error');}finally{if(button.isConnected)button.disabled=false;}};}}
    host.querySelector('[data-team-name-form]').onsubmit=async e=>{
      e.preventDefault();const form=e.currentTarget,button=form.querySelector('button'),status=form.querySelector('[data-team-name-status]');button.disabled=true;
      try{const r=await api('/team/name',{name:form.querySelector('input').value});if(!r.ok){status.textContent=careerError(r.d.error);return;}const keep=setups;adopt(r.d);setups=keep;paintStatus();form.querySelector('input').value=teamRoster().team_name;status.textContent=_t('ap_team_saved');}
      catch(_){status.textContent=_t('ap_error');}finally{if(button.isConnected)button.disabled=!!G.career.active_session;}
    };
  }
  const homeCircuitLocked = () => !!G.division?.league?.home_circuit_locked;
  function updateHomeCircuitLock() {
    const button = $('[data-home-circuit]');
    if (!button) return;
    const locked = homeCircuitLocked();
    button.disabled = locked || !!G.career.active_session;
    $('[data-home-circuit-lock]').hidden = !locked;
  }
  function homeCircuitCard(withOpen=true) {
    const own=G.own;
    return `<div class="ap-card"><h2>${esc(_t('ap_tb_title'))}</h2>${own?`<div class="ap-trackcard"><div class="ap-circuit-map" data-circuit-map="own"></div><h3>${esc(trackName('own'))}</h3><p class="ap-hint">${esc(_t('ap_tb_length'))}: ${(own.length/1000).toFixed(2)} km</p></div>`:`<p class="ap-hint">${esc(_t('ap_no_track_hint'))}</p>`}<div class="ap-card-actions"><button class="ap-btn" data-home-circuit aria-describedby="ap-home-circuit-lock">${esc(_t(own?'ap_edit_track':'ap_tb_open'))}</button>${own&&withOpen?`<button class="ap-btn ap-ghost" data-open="own" ${assignedPilot()?'':'disabled'}>${esc(_t('ap_open'))}</button>`:''}</div>
      <p class="ap-hint" id="ap-home-circuit-lock" data-home-circuit-lock hidden>${esc(_t('ap_tb_err_hosting_weekend'))}</p></div>`;
  }
  function paintCarList(host) {
    closeGarageView();
    const team=teamRoster(), locked=!!G.career.active_session;
    const cards=team.cars.map(car=>{
      const pilot=team.pilots.find(p=>p.id===car.pilot_id);
      const wear=Object.values(car.parts || {}), condition=wear.length ? Math.round((1-wear.reduce((a,b)=>a+b,0)/wear.length)*100) : 100;
      return `<button type="button" class="ap-roster-card ap-car-choice" data-select-car="${esc(car.id)}" aria-label="${esc(_t('ap_open_car'))}: ${esc(carName(car))}" ${locked&&car.id!==team.active_car?'disabled':''}><div class="ap-roster-picture ap-roster-car" aria-busy="true"><div class="ap-car-loading" role="status">${esc(_t('ap_car_loading'))}</div><span class="ap-roster-number">${String(car.number).padStart(2,'0')}</span></div>
        <div class="ap-roster-body"><h2>${esc(carName(car))}</h2><div class="ap-tags"><span>${esc(_t('ap_car_level',{n:Math.round(car.strength??car.level)}))}</span>${car.id===team.active_car?`<span>${esc(_t('ap_selected'))}</span>`:''}</div>
        <p class="ap-hint">${esc(_t('ap_tab_driver'))}: <b>${esc(pilot?.name || _t('ap_no_assigned_driver'))}</b></p>
        <div class="ap-set-h"><span>${esc(_t('ap_condition'))}</span><output>${condition}%</output></div><div class="ap-meter"><i style="width:${condition}%;background:${healthCol(1-condition/100)}"></i></div>
        </div></button>`;
    }).join('');
    render(host, `${pageHeading('ap_your_cars', 'garage')}<div class="ap-garage ap-car-list"><div class="ap-col"><div class="ap-roster-grid">${cards}</div>
      </div></div>`);
    bindCareer(host);
    host.querySelectorAll('[data-select-car]').forEach(b=>on(b, 'click',()=>selectRoster('car',b.dataset.selectCar,b)));
    const revision = garageRevision, previews = [];
    garageView = { destroy: () => previews.forEach(v => v.destroy()) };
    loadMods().then(M => {
      if (revision !== garageRevision || !host.isConnected || screen !== 'garage') return;
      host.querySelectorAll('.ap-roster-car').forEach(preview => {
        try {
          previews.push(M.VIEW.createGarageView(M.THREE, preview, { low: matchMedia('(pointer:coarse)').matches, compound, interactive: false, livery: team.cars.find(c=>c.id===preview.closest('[data-select-car]').dataset.selectCar)?.livery }));
          preview.querySelector('.ap-car-loading')?.remove();
        } catch (e) {
          preview.querySelector('canvas')?.remove();
          preview.querySelector('.ap-car-loading').textContent = _t('ap_no_webgl');
          console.warn('Racelandia car preview unavailable', e);
        }
        preview.setAttribute('aria-busy', 'false');
      });
    }).catch(e => {
      if (revision !== garageRevision) return;
      host.querySelectorAll('.ap-roster-car').forEach(preview => {
        preview.querySelector('.ap-car-loading').textContent = _t('ap_no_webgl');
        preview.setAttribute('aria-busy', 'false');
      });
      console.warn('Racelandia car previews unavailable', e);
    });
  }
  const staffNav = () => `<div class="ap-subtabs" role="tablist" data-ui-scroll="staff">${[['pilots', 'ap_pilots'], ['academy', 'ap_academy'], ['transfers','ap_transfers'], ['crew', 'ap_pit_crew'], ['specialists', 'ap_specialists'], ['team', 'ap_staff']].map(([k, label]) => `<button role="tab" aria-selected="${staffTab === k}" class="${staffTab === k ? 'on' : ''}" data-staff-tab="${k}">${esc(_t(label))}</button>`).join('')}</div>`;
  function openStaff(tab, target) {
    staffTab = tab; pview = 'list';
    return go('driver', target);
  }
  const bindStaffNav = host => host.querySelectorAll('[data-staff-tab]').forEach(b => on(b, 'click', () => { staffTab = b.dataset.staffTab; pview = 'list'; paintDriver(); host.scrollTop = 0; }));
  async function crewAction(path, body) {
    const r = await api(path, body);
    if (!r.ok) { notifyGame(careerError(r.d.error)); await load2(); }
    else { const keep = setups; adopt(r.d); setups = keep; paintStatus(); }
    if (screen === 'driver') paintDriver();
    return r.ok;
  }
  async function paintCrew(host) {
    const m = await import(asset('/apps/' + GAME_ID + '/staff.js'));
    if (screen !== 'driver' || staffTab !== 'crew' || pview !== 'list') return;
    m.paintCrew(host, { G, t: _t, esc, personName, money, skillCol, confirm: confirmGame, heading: pageHeading('ap_pit_crew', 'pit-crew'), nav: staffNav(), bind: bindStaffNav,
      hall:trainingHall(), getCar: () => crewCar, setCar: id => { crewCar = id; }, act: crewAction, train: (game, member) => startTraining(game, member) });
  }
  async function paintSpecialists(host) {
    const m = await import(asset('/apps/' + GAME_ID + '/staff.js'));
    if (screen !== 'driver' || staffTab !== 'specialists' || pview !== 'list') return;
    m.paintSpecialists(host, { G, t: _t, esc, personName, money, skillCol, confirm: confirmGame, heading: pageHeading('ap_specialists', 'specialists'), nav: staffNav(), bind: bindStaffNav,
      hall: trainingHall(), act: crewAction, train: (game, member) => startTraining(game, member) });
  }
  function paintPilotList(host) {
    const team=teamRoster(),locked=!!G.career.active_session;
    const cards=team.pilots.map(p=>`<button type="button" class="ap-roster-card ap-pilot-choice" data-select-pilot="${esc(p.id)}" aria-label="${esc(_t('ap_open_driver'))}: ${esc(p.name)}" ${locked&&p.id!==team.active_pilot?'disabled':''}>
      <div class="ap-pilot-identity"><span class="ap-pilot-avatar">${menuArt('helmet')}</span><span class="ap-pilot-name"><b>${esc(personName(p))}</b><small>${esc(pilotAge(p))}</small></span><span class="ap-pilot-arrow" aria-hidden="true">↗</span></div>
      <div class="ap-roster-body"><div class="ap-pilot-facts"><div><small>${esc(_t('ap_overall'))}</small><strong>${p.overall.toFixed(1)}</strong></div><div><small>${esc(_t('ap_daily_salary'))}</small><strong>${money(p.salary)}</strong></div></div>
      <div class="ap-tags">${p.id===team.active_pilot?`<span>${esc(_t('ap_selected'))}</span>`:''}${team.cars.filter(car=>car.pilot_id===p.id).map(car=>`<span>${esc(carName(car))}</span>`).join('')}</div>
      <div class="ap-set-h"><span>${esc(_t('ap_driver_energy_label'))}</span><output>${Math.floor(p.energy)}%</output></div><div class="ap-meter ap-energy"><i style="width:${p.energy}%;background:${healthCol(1-p.energy/100)}"></i></div></div></button>`).join('');
    render(host, `${pageHeading('ap_staff', 'staff')}${staffNav()}${trainingHall()}<p class="ap-hint ap-staff-hint">${esc(_t('ap_pilot_list_hint'))}</p><div class="ap-driverpg"><div class="ap-col">${cards?`<div class="ap-roster-grid">${cards}</div>`:`<div class="ap-card"><p class="ap-hint">${esc(_t('ap_need_driver'))}</p></div>`}</div><div class="ap-col">${transferShortcut()}</div></div>`);
    bindCareer(host);bindStaffNav(host);
    host.querySelectorAll('[data-select-pilot]').forEach(b=>on(b, 'click',()=>selectRoster('pilot',b.dataset.selectPilot,b)));
  }
  let kartStarting = false;
  function startAllowance(a) {
    const now = a.server_time + Math.max(0, performance.now() - a.received_at) / 1000;
    const elapsed = a.next_start == null ? 0 : Math.max(0, 1 + Math.floor((now - a.next_start) / a.start_refill));
    const remaining = Math.min(a.start_limit, a.starts + elapsed);
    const wait = remaining === a.start_limit ? 0 : Math.max(0, a.next_start + elapsed * a.start_refill - now);
    return { limit: a.start_limit, remaining, value: `${remaining} / ${a.start_limit}`,
      fill: wait ? Math.max(0, 1 - wait / a.start_refill) : 0,
      text: wait ? durationText(wait) : '' };
  }
  function practiceStarts() {
    return !multi && G.practice ? startAllowance(G.practice) : null;
  }
  function startMeter(kind, state) {
    const title = kind === 'kart' ? 'ap_kart_available' : 'ap_practice_starts';
    const countdown = state.text ? _t('ap_kart_recharge', { time:state.text }) : '';
    return `<div class="ap-hall ap-start-meter" data-start-meter="${kind}">
      <div class="ap-hall-main"><span class="ap-hall-icon" aria-hidden="true">🏁</span>
        <span class="ap-hall-copy"><b>${esc(_t(title))}</b><span role="timer" data-start-countdown aria-label="${esc(countdown)}">${esc(state.text)}</span></span>
        <strong data-start-count>${esc(state.value)}</strong>
      </div>
      <div class="ap-hall-slots" style="--hall-capacity:${state.limit}" data-start-slots aria-hidden="true">${rechargeSlots(state)}</div>
    </div>`;
  }
  function updateStartMeter(panel, state) {
    $('[data-start-count]', panel).textContent = state.value;
    const timer = $('[data-start-countdown]', panel);
    timer.textContent = state.text;
    timer.setAttribute('aria-label', state.text ? _t('ap_kart_recharge', { time:state.text }) : '');
    const slots = $('[data-start-slots]', panel);
    slots.style.setProperty('--hall-capacity', state.limit);
    slots.innerHTML = rechargeSlots(state);
  }
  function updatePracticeStarts() {
    const panel = $('[data-start-meter="practice"]');
    const state = practiceStarts();
    if (!panel || !state) return;
    updateStartMeter(panel, state);
    const button = $('#ap-send');
    if (button) button.disabled = button.dataset.ready !== '1' || !state.remaining || busy || !!G.career.active_session;
  }
  function canStartKart(starts) {
    return starts > 0 && !!G.own && G.academy.roster.some(p => !p.ready) && !G.career.active_session && !multi && !kartStarting;
  }
  function updateKartStarts() {
    if (screen !== 'driver' || staffTab !== 'academy' || !G?.academy) return;
    const panel = $('[data-start-meter="kart"]');
    if (!panel) return;
    const k = startAllowance(G.academy);
    updateStartMeter(panel, k);
    $('[data-kart-start]').disabled = !canStartKart(k.remaining);
  }
  function paintAcademy(host) {
    const a = G.academy, k = startAllowance(G.academy);
    const card = (p, action, disabled) => `<div class="ap-recruit-offer${action === 'release' && !p.racing ? ' ap-academy-bench' : ''}"><div><b>${esc(personName(p))}</b>
      <small>${esc(pilotAge(p))} · ${esc(_t('ap_overall'))} ${p.overall}${p.listed ? ' · '+esc(_t('ap_transfer_yours')) : ''}${action === 'release' && !p.racing && !p.ready ? ' · '+esc(_t('ap_academy_bench')) : ''}</small>
      ${pilotOfferDetails(p)}</div>
      ${action ? `<button class="ap-btn ap-sm" data-academy-action="${action}" data-pilot="${esc(p.id)}" ${disabled ? 'disabled' : ''}>${esc(_t('ap_academy_' + action))}</button>` : ''}</div>`;
    render(host, `${pageHeading('ap_academy', 'pilot')}${staffNav()}<div class="ap-driverpg">
      <section class="ap-card"><h2>${esc(_t('ap_academy_roster', { n:a.roster.length }))}</h2><p class="ap-hint">${esc(_t('ap_academy_field', { n:a.field }))}</p>
        <div class="ap-academy-start">
          ${startMeter('kart', k)}
          <button class="ap-btn" data-kart-start ${canStartKart(k.remaining) ? '' : 'disabled'}>${esc(_t('ap_kart_start'))}</button>
          ${!G.own ? `<p class="ap-hint">${esc(_t('ap_kart_track'))}</p>` : ''}${activeRunPanel()}</div>
        ${a.roster.length ? `<div class="ap-recruit-offers">${a.roster.map(p => card(p, p.listed ? '' : 'release', !!G.career.active_session)).join('')}</div>` : `<p class="ap-hint">${esc(_t('ap_academy_empty'))}</p>`}</section>
      <section class="ap-card" data-academy-offers><h2>${esc(_t('ap_academy_offers'))}</h2><p class="ap-hint">${esc(_t('ap_academy_hint'))}</p>
        ${!a.can_sign ? `<p class="ap-hint">${esc(_t('ap_no_track_hint'))}</p>` : ''}
        ${a.signed ? `<p class="ap-hint">${esc(_t('ap_academy_week'))}</p>` : ''}
        ${a.offers.length ? `<div class="ap-recruit-offers">${a.offers.map(p => card(p, 'sign', !a.can_sign)).join('')}</div>` : ''}</section></div>`);
    bindStaffNav(host); bindResume(host);
    on(host.querySelector('[data-kart-start]'),'click',async ()=>{
      kartStarting = true;
      updateKartStarts();
      try {
        const r=await api('/academy/race/start',{});
        if(r.ok) receiveGo(r.d);
        else notifyGame(careerError(r.d.error));
      } catch(_) {
        notifyGame(_t('ap_error'));
      } finally {
        kartStarting = false;
        updateKartStarts();
      }
    });
    host.querySelectorAll('[data-academy-action]').forEach(button => on(button, 'click', async () => {
      if (button.dataset.academyAction === 'release') {
        const who = a.roster.find(p => p.id === button.dataset.pilot);
        if (!await confirmGame(_t('ap_academy_release_confirm', { name: who ? personName(who) : '' }))) return;
      }
      button.disabled = true;
      try {
        await crewAction('/academy/' + button.dataset.academyAction, { id:button.dataset.pilot });
      } finally {
        button.disabled = false;
      }
    }));
  }
  let transferSort = 'overall';
  let transferKind = 'pilot';   // 'pilot' or the role of a specialist whose candidates are shown
  let bidsOnly = false;
  const transferSignature = market => market ? JSON.stringify({ ...market, server_time: undefined }) : '';
  const transferNow = () => G.transfers.server_time != null
    ? G.transfers.server_time + Math.max(0, performance.now() - G.transfers_received_at) / 1000
    : Date.now() / 1000;
  function updateTransferCountdowns() {
    if (screen !== 'driver' || staffTab !== 'transfers' || !G?.transfers) return;
    const now = transferNow();
    root.querySelectorAll('[data-transfer-ends]').forEach(timer => {
      const remaining = Number(timer.dataset.transferEnds) - now;
      const text = remaining > 0 ? durationText(remaining) : _t('ap_transfer_closed');
      if (timer.textContent !== text) timer.textContent = text;
      const button = timer.closest('[data-listing]').querySelector('[data-transfer-bid] button');
      if (button && remaining <= 0) button.disabled = true;
    });
  }
  function paintTransfers(host) {
    prepareCareerDates();
    const market = G.transfers;
    const sortOptions = [
      {key:'overall', label:'ap_transfer_sort_overall', score:a=>a.overall},
      {key:'age', label:'ap_transfer_sort_age', score:a=>-(a.age * 365 + (a.age_days ?? 0))},
      ...G.skills.map(key=>({key, label:'ap_k_' + key, score:a=>a.skills[key]})),
      ...characterTraits.map(key=>({key, label:'ap_trait_' + key, score:a=>a.character?.[key] ?? -1})),
    ];
    const score = sortOptions.find(option=>option.key === transferSort).score;
    const teamName = name => teamLogoOf(name) + (name || _t('ap_your_team'));
    const bidStatus = a => [
      a.mine && _t('ap_transfer_yours'),
      a.closed && _t('ap_transfer_closed'),
      a.bid ? _t('ap_transfer_leading', {team:teamName(a.leader)}) : _t('ap_transfer_no_bid'),
    ].filter(Boolean).join(' · ');
    const bidHistory = a => a.bids?.length ? `<details class="ap-transfer-bids" data-auction-bids>
      <summary>${esc(_t('ap_transfer_bid_history', {n:a.bids.length}))}</summary>
      <ol>${a.bids.slice().reverse().map(bid=>`<li data-bid-amount="${bid.amount}">
        <span>${esc(teamName(bid.team))}</span><strong>${money(bid.amount)}</strong>
        ${bid.at == null ? '' : `<time datetime="${new Date(bid.at * 1000).toISOString()}">${esc(careerDate(bid.at))}</time>`}
      </li>`).join('')}</ol>
    </details>` : '';
    const available = market.auctions.filter(a => !bidsOnly || a.bid)
      .sort((a,b) => Number(!!b.tracked) - Number(!!a.tracked) || score(b) - score(a));
    const offers = available.map(a=>`<article class="ap-transfer-offer${a.tracked ? ' ap-transfer-tracked' : ''}" data-listing="${esc(a.id)}">
      <header>
        <h2>${esc(personName(a))}</h2>
        ${a.tracked ? `<span class="ap-transfer-tracked-label">${esc(_t('ap_transfer_tracked'))}</span>` : ''}
        <small>${esc(pilotAge(a))} · ${esc(_t('ap_overall'))} ${a.overall}</small>
      </header>
      <div class="ap-transfer-price${a.bid ? ' ap-transfer-competing' : ''}">
        <small>${esc(bidStatus(a))}</small>
        <strong>${money(a.bid || a.price)}</strong>
        ${a.closed ? '' : `<span class="ap-transfer-countdown" role="timer" aria-label="${esc(_t('ap_transfer_countdown'))}" data-transfer-ends="${a.ends}"></span>`}
      </div>
      <div class="ap-transfer-details">
        ${pilotOfferDetails(a)}
        ${bidHistory(a)}
      </div>
      ${!market.can_bid||a.mine||a.leading||a.closed||(market.initial&&!market.starter_places)?'':`<form class="ap-transfer-form" data-transfer-bid="${esc(a.id)}">
        <label>${esc(_t('ap_transfer_amount'))} <small>${esc(_t('ap_transfer_minimum', {amount:money(a.minimum)}))}</small>
          <input type="number" name="amount" required min="${a.minimum}" step="1" value="${a.minimum}"></label>
        <button class="ap-btn">${esc(_t('ap_transfer_bid'))}</button></form>`}</article>`).join('');
    const sale = !market.initial && market.owned.length ? `<details class="ap-card ap-transfer-panel" data-transfer-sale>
       <summary>${esc(_t('ap_transfer_list'))}</summary>
       <form class="ap-transfer-form" data-transfer-list><label>${esc(_t('ap_tab_driver'))}<select name="pilot">${market.owned.map(p=>`<option value="${esc(p.id)}">${esc(personName(p))}</option>`).join('')}</select></label>
       <label>${esc(_t('ap_transfer_start_price'))}<input type="number" name="amount" required min="1" max="100000000" step="1" value="150000"></label>
       <button class="ap-btn">${esc(_t('ap_transfer_list'))}</button></form></details>` : '';
    const history = market.log.length ? `<details class="ap-card ap-transfer-panel" data-transfer-history>
       <summary>${esc(_t('ap_transfer_history'))}</summary>
       <ul>${market.log.slice().reverse().map(x=>`<li>${esc(personName(x))} · ${esc(_t(x.bought?'ap_transfer_bought':'ap_transfer_sold'))} · <strong>${money(x.price)}</strong></li>`).join('')}</ul></details>` : '';
    const roles = G.specialists?.roles || [];
    if (transferKind !== 'pilot' && !roles.includes(transferKind)) transferKind = 'pilot';
    const pilots = transferKind === 'pilot', hiring = !!G.career.active_session;
    const candidates = pilots ? '' : (G.specialists.market[transferKind] || []).map(o => `<article class="ap-transfer-offer">
      <header><h2>${esc(personName(o))}</h2><small>${esc(_t(o.age_days != null ? 'ap_age_days' : 'ap_age', {n:o.age, d:o.age_days}))} · ${esc(_t('ap_spec_level'))} ${Math.round(o.level)}</small></header>
      <div class="ap-transfer-price"><small>${esc(_t('ap_spec_retires', {n:o.retire}))} · ${esc(_t('ap_daily_salary'))}: ${money(o.salary)}</small><strong>${money(o.price)}</strong></div>
      <button class="ap-btn" data-spec-hire="${esc(o.id)}" data-role="${esc(transferKind)}" ${!hiring && G.driver.budget >= o.price ? '' : 'disabled'}>${esc(_t('ap_crew_hire'))}</button></article>`).join('');
    render(host, `${pageHeading('ap_transfers', 'transfers')}${staffNav()}<div class="ap-transfers">
      <div class="ap-card ap-transfer-toolbar">
        <p class="ap-hint">${esc(pilots ? _t(!market.can_bid ? 'ap_no_track_hint' : market.initial ? (market.starter_places ? 'ap_transfer_initial' : 'ap_transfer_initial_wait') : 'ap_transfer_rule', {n:market.starter_places}) : _t('ap_spec_more_hint'))}</p>
        <div class="ap-transfer-filters">
          ${roles.length ? `<label>${esc(_t('ap_transfer_show'))}<select data-transfer-kind>
            <option value="pilot"${pilots ? ' selected' : ''}>${esc(_t('ap_pilots'))}</option>
            ${roles.map(r => `<option value="${esc(r)}"${r === transferKind ? ' selected' : ''}>${esc(_t('ap_role_' + r))}</option>`).join('')}
          </select></label>` : ''}
          ${pilots ? `<label>${esc(_t('ap_transfer_sort'))}<select data-transfer-sort>
            ${sortOptions.map(({key,label})=>`<option value="${esc(key)}"${key === transferSort ? ' selected' : ''}>${esc(_t(label))}</option>`).join('')}
          </select></label>
          <button type="button" class="ap-btn ap-ghost" data-transfer-bid-filter aria-pressed="${bidsOnly}">${esc(_t('ap_transfer_bid_filter'))}</button>` : ''}
        </div>
      </div>
      ${pilots && (sale || history) ? `<div class="ap-transfer-tools">${sale}${history}</div>` : ''}
      ${pilots ? (offers ? `<div class="ap-transfer-grid">${offers}</div>` : `<p class="ap-card ap-hint" role="status">${esc(_t('ap_transfer_empty'))}</p>`)
               : (candidates ? `<div class="ap-transfer-grid">${candidates}</div>` : `<p class="ap-card ap-hint" role="status">${esc(_t('ap_crew_no_offers'))}</p>`)}</div>`);
    bindStaffNav(host);
    updateTransferCountdowns();
    on(host.querySelector('[data-transfer-kind]'),'change',event=>{
      transferKind=event.target.value;
      paintTransfers(host);
    });
    host.querySelectorAll('[data-spec-hire]').forEach(b => on(b, 'click', async () => {
      b.disabled = true;
      await crewAction('/specialists/hire', { role: b.dataset.role, offer: b.dataset.specHire });
    }));
    on(host.querySelector('[data-transfer-sort]'),'change',event=>{
      transferSort=event.target.value;
      paintTransfers(host);
    });
    on(host.querySelector('[data-transfer-bid-filter]'), 'click', () => {
      bidsOnly = !bidsOnly;
      paintTransfers(host);
    });
    for(const form of host.querySelectorAll('[data-transfer-bid],[data-transfer-list]')) on(form,'submit',async event=>{
      event.preventDefault();
      const button=form.querySelector('button');
      const action=form.dataset.transferBid?'bid':'list';
      button.disabled=true;
      try {
        await crewAction('/transfers/'+action,{id:form.dataset.transferBid||form.elements.pilot.value,amount:form.elements.amount.valueAsNumber});
      } catch(_) {
        notifyGame(_t('ap_error'));
      } finally { button.disabled=false; updateTransferCountdowns(); }
    });
  }

  function seasonHistoryHtml(league) {
    const seasons = (league.history || []).slice().reverse();
    if (!seasons.length) return '';
    const teamTable = teams => `<div class="ap-scroll"><table class="ap-table"><tr><th>#</th><th>${esc(_t('ap_team_col'))}</th><th>${esc(_t('ap_points'))}</th><th>${esc(_t('ap_wins'))}</th><th>${esc(_t('ap_fans'))}</th></tr>
      ${teams.map((team, i) => `<tr class="${team.mine ? 'best' : ''}"><td>${i + 1}</td><td>${esc(team.name)}</td><td>${team.points}</td><td>${team.wins}</td><td>${team.fans.toLocaleString()}</td></tr>`).join('')}</table></div>`;
    const driverTable = drivers => `<div class="ap-scroll"><table class="ap-table"><tr><th>#</th><th>${esc(_t('ap_tab_driver'))}</th><th>${esc(_t('ap_team_col'))}</th><th>${esc(_t('ap_points'))}</th><th>${esc(_t('ap_wins'))}</th></tr>
      ${drivers.map((driver, i) => `<tr class="${driver.mine ? 'best' : ''}"><td>${i + 1}</td><td>${esc(driver.name)}</td><td>${esc(driver.team)}</td><td>${driver.points}</td><td>${driver.wins}</td></tr>`).join('')}</table></div>`;
    return `<div class="ap-card" data-season-history><h2>${esc(_t('ap_season_history'))}</h2><p class="ap-hint">${esc(_t('ap_season_history_hint'))}</p>
      ${seasons.map(season => {
        const own = season.divisions.find(division => division.level === season.division);
        const place = own ? own.teams.findIndex(team => team.mine) + 1 : 0;
        const mine = own?.teams.find(team => team.mine);
        return `<details data-season="${season.season}"><summary>${esc(_t('ap_league_season', { n: season.season }))}${season.formation ? ' · ' + esc(_t('ap_league_formation')) : ''}${mine ? ' · ' + esc(_t('ap_season_mine', { division: season.division, place, points: mine.points })) : ''}</summary>
          ${season.divisions.map(division => `<h3>${esc(_t('ap_division', { n: division.level }))}</h3>${teamTable(division.teams)}${driverTable(division.drivers)}`).join('')}
          ${season.races.length ? `<h3>${esc(_t('ap_race_history'))}</h3><div class="ap-scroll"><table class="ap-table">${season.races.map(race => `<tr><td>${esc(_t('ap_round', { n: race.round }))}</td><td>${esc(trackName(race.track))}</td><td>${race.winner ? esc(_t('ap_season_winner', { name: race.winner.name })) : ''}</td><td>${race.mine.map(row => esc(row.name) + ' · ' + (row.dnf ? 'DNF' : '#' + row.position) + ' · ' + row.points).join('<br>')}</td></tr>`).join('')}</table></div>` : ''}
        </details>`;
      }).join('')}</div>`;
  }
  function fanClubCard() {
    const club = teamRoster().fan_club || { fans:0, last_growth:0 };
    return `<section class="ap-card"><h2>${esc(_t('ap_fan_club'))}</h2><div class="ap-cond">
      <div><span>${esc(_t('ap_fans'))}</span><b>${club.fans.toLocaleString()}</b></div>
      <div><span>${esc(_t('ap_fan_growth'))}</span><b>${(club.last_growth>0?'+':'')+club.last_growth.toLocaleString()}</b></div>
      </div><p class="ap-hint">${esc(_t('ap_fan_growth_hint'))}</p></section>`;
  }
  function paintTeamTab(host) {
    render(host, `${pageHeading('ap_staff', 'team')}${staffNav()}${trainingHall()}<div class="ap-garage ap-team-top"><div class="ap-col">${teamNameCard()}${fanClubCard()}${homeCircuitCard(false)}</div><div class="ap-col">${careerCard()}</div></div>`);
    bindCareer(host);bindTeamName(host);bindStaffNav(host);paintCircuitMaps(host);
    updateHomeCircuitLock();
    host.querySelector('[data-home-circuit]').onclick=()=>{teamView='builder';editEntry=true;go('team');};
  }
  function assignmentCard() {
    const team=teamRoster(), car=team.cars.find(c=>c.id===team.active_car),pilot=team.pilots.find(p=>p.id===car?.pilot_id);
    return `<div class="ap-assignment ap-assignment-in"><h3>${esc(_t('ap_car_driver'))}</h3><div class="ap-assigned-pilot">${menuArt('helmet')}<div><b>${esc(pilot?.name || _t('ap_no_assigned_driver'))}</b><p class="ap-hint">${esc(_t('ap_assignment_hint'))}</p></div></div>
      <label class="ap-hint" for="ap-assignment-pilot">${esc(_t('ap_tab_driver'))}</label><div class="ap-assignment-controls"><select id="ap-assignment-pilot" ${G.career.active_session?'disabled':''}><option value="">${esc(_t('ap_no_assigned_driver'))}</option>${team.pilots.map(p=>`<option value="${esc(p.id)}" ${p.id===car?.pilot_id?'selected':''}>${esc(personName(p))}</option>`).join('')}</select>
      <button class="ap-btn" data-assign-pilot ${G.career.active_session?'disabled':''}>${esc(_t('ap_assign_driver'))}</button></div>${!car?.pilot_id?`<p class="ap-warn">${esc(_t('ap_assignment_required'))}</p>`:''}${!team.pilots.length?`<button class="ap-btn ap-ghost" data-pilots>${esc(_t('ap_tab_drivers'))} ▸</button>`:''}</div>`;
  }
  function bindAssignment(host) {
    bindRosterBack(host);
    on(host.querySelector('[data-pilots]'), 'click',()=>{pview='list';go('driver');});
    on(host.querySelector('[data-assign-pilot]'), 'click',async e=>{
      const button=e.currentTarget;button.disabled=true;
      try {
        if (!await flushSetup()) return;
        const r=await api('/team/assign',{car:teamRoster().active_car,pilot:host.querySelector('#ap-assignment-pilot').value || null});
        if(!r.ok){notifyGame(careerError(r.d.error));return;}
        setups={};adopt(r.d);paintStatus();paintCar();
      } finally {if(button.isConnected)button.disabled=false;}
    });
  }

  // ── the garage: first the car, then a circuit ──
  function paintGarage() {
    if (!G) return;
    if (gview === 'livery' && G.driver.has_car) { if (!garageView) paintLivery(); }
    else if (gview === 'cars') paintCarList($('#ap-garage'));
    else paintCar();
  }

  function leaveEdit() { editFrom = null; staffTab = 'team'; pview = 'list'; go('driver'); }
  async function paintBuilder() {
    const host=$('#ap-team');if (!host.hasChildNodes()) render(host, `<div class="ap-empty">${esc(_t('ap_preparing'))}</div>`);
    const mod=await import(asset('/apps/'+GAME_ID+'/trackbuilder.js'));
    if(teamView!=='builder'||screen!=='team')return;
    if(builder)builder.destroy();
    let handle;
    handle=mod.openBuilder({host,G,api,t:_t,esc,money,
      onDone:(state,stay)=>{if(builder!==handle)return;adopt(state);paintStatus();handle.destroy();builder=null;teamView=stay?'builder':'overview';if(!stay&&editFrom){leaveEdit();return;}if(screen==='team')paintTeam();},
      onCancel:()=>{if(builder!==handle)return;handle.destroy();builder=null;teamView='overview';if(editFrom){leaveEdit();return;}paintTeam();}});
    builder=handle;
    builder.setLocked(homeCircuitLocked());
    host.insertAdjacentHTML('afterbegin',pageHeading('ap_tb_title', 'circuit-builder'));host.scrollTop=0;
  }
  async function paintLivery() {
    closeGarageView();
    const host=$('#ap-garage'), revision=garageRevision;
    if (!host.hasChildNodes()) render(host, `<div class="ap-empty">${esc(_t('ap_preparing'))}</div>`);
    try {
      const [M, editor]=await Promise.all([loadMods(),import(asset('/apps/' + GAME_ID + '/livery.js'))]);
      if(revision!==garageRevision||gview!=='livery'||screen!=='garage')return;
      const team=teamRoster(),car=team.cars.find(c=>c.id===team.active_car);
      garageView=editor.openLiveryEditor({host,car,heading:pageHeading('ap_livery_title', 'livery'),other:team.cars.find(c=>c.id!==car.id),M,t:_t,esc,api,
        onSaved:state=>{adopt(state);paintStatus();if(revision===garageRevision){gview='car';paintGarage();}},
        onCancel:()=>{gview='car';paintGarage();}});
      host.scrollTop=0;
    } catch(e) {
      if(revision!==garageRevision)return;
      render(host, `<div class="ap-card"><p>${esc(_t('ap_livery_error'))}</p><button class="ap-btn" data-paint-back>${esc(_t('ap_cancel'))}</button></div>`);
      host.querySelector('[data-paint-back]').onclick=()=>{gview='car';paintGarage();};
      console.warn('Racelandia paint editor unavailable',e);
    }
  }

  function paintCircuitMaps(host) {
    host.querySelectorAll('[data-circuit-map]').forEach(el=>{
      const id=el.dataset.circuitMap,def=id==='own'?G.own:tracksCat?.[id],pts=def?.points;
      if(!pts?.length)return;
      const xs=pts.map(p=>p[0]),ys=pts.map(p=>p[1]),minX=Math.min(...xs),maxY=Math.max(...ys);
      const w=Math.max(...xs)-minX,h=maxY-Math.min(...ys),scale=Math.min(160/Math.max(w,1),90/Math.max(h,1));
      const x=p=>((p[0]-minX)*scale+(180-w*scale)/2).toFixed(1),y=p=>((maxY-p[1])*scale+(110-h*scale)/2).toFixed(1);
      const path=pts.filter((_,i)=>i%3===0).map((p,i)=>(i?'L':'M')+x(p)+','+y(p)).join(' ')+' Z';
      const start=pts[Math.round((def.start||0)*pts.length/Math.max(1,Math.round(def.length/3)))%pts.length];
      render(el, `<svg viewBox="0 0 180 110" aria-hidden="true" focusable="false"><path d="${path}"/><circle cx="${x(start)}" cy="${y(start)}" r="3.5"/></svg>`);
    });
  }

  function paintCar() {
    closeGarageView();
    const host = $('#ap-garage');
    const d = G.driver;
    if(!d.has_car){paintEmptyGarage(host);return;}
    const rows = Object.keys(G.parts).map(k => {
      const w = d.parts[k], info = G.parts[k], broken = w >= 0.999;
      const repairCost = G.lab.repair_cost?.[k] ?? Math.round(info.repair * Math.max(0.25, w) / 100) * 100;
      const dsg = G.lab.designs[k].find(x => x.id === G.lab.fitted[k]), dname = esc(_t('ap_part_' + k)) + (dsg && dsg.ver > 1 ? ' v' + dsg.ver : '');
      return `<div class="ap-part" data-car-part="${k}">
        <div class="ap-part-i">${menuArt(k)}</div>
        <div class="ap-part-b"><div class="ap-set-h"><label>${dname}</label><output style="color:${healthCol(w)}">${broken ? esc(_t('ap_broken')) : health(w) + '%'}</output></div>
          <div class="ap-meter"><i style="width:${health(w)}%;background:${healthCol(w)}"></i></div>
          <div class="ap-hint">${esc(_t('ap_parth_' + k))}</div></div>
        <div class="ap-part-a">
          <button class="ap-btn ap-sm ap-ghost" data-part="${k}" data-mode="repair" ${w < 0.03 || broken || G.career.active_session ? 'disabled' : ''}>${esc(_t('ap_repair_btn'))}<small>${money(repairCost)}</small></button>
          <button class="ap-btn ap-sm" data-replace-part="${k}" ${G.career.active_session ? 'disabled' : ''}>${esc(_t('ap_replace_btn'))}<small>${G.warehouse.parts.filter(u => u.part === k).length} ${esc(_t('ap_in_warehouse'))}</small></button>
        </div></div>`;
    }).join('');
    render(host, `${pageHeading('ap_tab_garage', 'garage')}${rosterBack('cars')}<div class="ap-garage ap-garage-one">
      <div class="ap-col"><div class="ap-card"><div class="ap-bar"><h2>${esc(_t('ap_car_title'))}</h2><button class="ap-btn ap-sm ap-ghost" data-edit-livery ${G.career.active_session?'disabled':''}>${esc(_t('ap_livery_title'))}</button></div><div class="ap-car-preview" aria-label="${esc(_t('ap_car_title'))}" aria-busy="true"><div class="ap-car-loading" role="status">${esc(_t('ap_car_loading'))}</div></div>
        <div class="ap-hint">${esc(_t('ap_parts_hint'))}</div>${assignmentCard()}</div>
        <div class="ap-card"><h3>${esc(_t('ap_parts'))}</h3><div class="ap-equipment">${rows}</div></div></div></div>`);
    bindCareer(host);bindAssignment(host);paintCircuitMaps(host);
    host.querySelector('[data-edit-livery]').onclick=()=>{gview='livery';paintLivery();};
    const preview = host.querySelector('.ap-car-preview'), revision = garageRevision;
    const previewFailed = e => {
      if (revision !== garageRevision || !preview.isConnected) return;
      preview.querySelector('canvas')?.remove();
      preview.setAttribute('aria-busy', 'false');
      const status=preview.querySelector('.ap-car-loading');
      if (status) status.textContent=_t('ap_no_webgl');
      console.warn('Racelandia car preview unavailable', e);
    };
    loadMods().then(M => {
      if (revision !== garageRevision || !preview.isConnected || screen !== 'garage') return;
      paintCircuitMaps(host);
      let next;
      try {
        next = M.VIEW.createGarageView(M.THREE, preview, { low: matchMedia('(pointer:coarse)').matches, compound, livery: teamRoster().cars.find(c=>c.id===teamRoster().active_car)?.livery });
        preview.querySelector('.ap-car-loading')?.remove();
        preview.setAttribute('aria-busy', 'false');
        garageView = next;
      } catch (e) {
        if (next) next.destroy();
        previewFailed(e);
      }
    }).catch(previewFailed);
    // A part is replaced from the warehouse; what is not there is produced in Development first.
    host.querySelectorAll('[data-replace-part]').forEach(b => on(b, 'click', () => {
      const k = b.dataset.replacePart, units = G.warehouse.parts.filter(u => u.part === k);
      const list = units.map(u => {
        const dsg = G.lab.designs[k].find(x => x.id === u.design), left = Math.round((1 - u.wear) * 100);
        const locked = (u.weekend_locked_cars || []).includes(G.driver.car_id);
        return `<div class="ap-offer"><div><b>${esc(_t('ap_part_' + k))}${dsg && dsg.ver > 1 ? ' v' + dsg.ver : ''}</b><div class="ap-hint">${esc(_t('ap_condition'))}: <span style="color:${healthCol(u.wear)}">${left}%</span></div>${locked ? `<div class="ap-hint">${esc(_t('ap_weekend_parts'))}</div>` : ''}</div>
          ${locked ? '' : `<button class="ap-btn ap-sm" data-fit-unit="${esc(u.id)}">${esc(_t('ap_wh_fit'))}</button>`}</div>`;
      }).join('');
      const m = modal(`<div class="ap-dlg"><div class="ap-bar"><h2>${esc(_t('ap_replace_title', { part: _t('ap_part_' + k) }))}</h2><button class="ap-btn ap-sm ap-ghost" id="ap-rp-x">✕</button></div>
        ${units.length ? `<p class="ap-hint">${esc(_t('ap_replace_hint'))}</p>${list}` : `<p class="ap-warn">${esc(_t('ap_replace_none', { part: _t('ap_part_' + k) }))}</p><button class="ap-btn" id="ap-rp-lab">${esc(_t('ap_go_lab'))}</button>`}</div>`);
      on($('#ap-rp-x', m), 'click', () => modal(''));
      on($('#ap-rp-lab', m), 'click', () => { modal(''); go('lab'); });
      m.querySelectorAll('[data-fit-unit]').forEach(f => on(f, 'click', async () => {
        f.disabled = true;
        const ok = await warehouseAction('/warehouse/fit', { unit: f.dataset.fitUnit });
        modal('');
        if (ok) paintGarage();
      }));
    }));
    host.querySelectorAll('[data-part]').forEach(b => on(b, 'click', async () => {
      b.disabled = true;
      const r = await api('/parts', { part: b.dataset.part, mode: b.dataset.mode });
      if (r.d && r.d.driver) { G.driver = r.d.driver; paintStatus(); }
      if (!r.ok) notifyGame(_t(r.d.error === 'busy' ? 'ap_active_run_hint' : r.d.error === 'budget' ? 'ap_no_budget' : r.d.error === 'broken' ? 'ap_broken_hint' : 'ap_part_err'));
      paintCar();
    }));
  }

  async function loadHistory() {
    if (histTrack === curTrack) return;
    histTrack = curTrack;
    const r = await api('/runs?track=' + encodeURIComponent(curTrack));
    history = r.ok ? r.d.runs : [];
    if (r.ok) { const t = tinfo(); t.bests = r.d.bests; }
    if (screen === 'setup') { paintReco(); paintHistory(); }
  }

  // plus / minus beside a setup slider: one step of the slider per press
  function nudgeWire(root) {
    root.querySelectorAll('.ap-nudge').forEach(b => on(b, 'click', () => {
      const i = b.parentNode.querySelector('input[type=range]'); if (!i || i.disabled) return;
      i.value = String(Math.round((+i.value + (+b.dataset.nudge) * (+i.step || 1)) * 1e4) / 1e4);
      i.dispatchEvent(new Event('input', { bubbles: true }));
    }));
  }

  async function openSetup(track, from, target) {
    const visit = ++navigation;
    await loadForecast(track, visit);
    if (visit !== navigation) return;
    curTrack = track;
    setupPage = from === 'division' ? 'car' : 'cars';
    setupFrom = from;
    if (from === 'team') markedCars = teamRoster().cars.map(car => car.id);
    histTrack = '';
    screenCache.delete('setup');
    const opened = go('setup', target);
    $('#ap-setup').scrollTop = 0;
    return opened;
  }

  function paintSetup() {
    const host = $('#ap-setup');
    const official = setupFrom === 'division';
    const t = tinfo(), c = cond(cfg.hour), S = setup(), locked=!!G.division?.locked_setup;
    // parc fermé before the race: the starting fuel is the only setting that may still change
    const fuelFree = locked && raceFuelOpen();
    const off = k => locked && !(fuelFree && k === 'fuel');
    const rec = recShown(c);
    const groups = GROUPS.map(gr => {
      const items = G.defs.filter(d => d.group === gr).map(d => `<div class="ap-set" data-k="${d.key}">
          <div class="ap-set-h"><label>${esc(_t('ap_s_' + d.key))}</label><output>${fmtSet(d, S[d.key])}</output></div>
          <div class="ap-step"><button type="button" class="ap-nudge" data-nudge="-1" ${off(d.key)?'disabled':''} aria-label="−">−</button><div class="ap-range"><i class="ap-advice" hidden></i><input type="range" min="${d.min}" max="${d.max}" step="${d.step}" value="${S[d.key]}" data-k="${d.key}" ${off(d.key)?'disabled':''}></div><button type="button" class="ap-nudge" data-nudge="1" ${off(d.key)?'disabled':''} aria-label="+">+</button></div>
          <div class="ap-hint">${esc(_t('ap_h_' + d.key))}</div></div>`).join('');
      return `<div class="ap-grp"><h3 class="ap-group-title">${menuArt(({aero:'frontWing',chassis:'suspension',tyres:'tyre-M',drive:'engine'})[gr])}${esc(_t('ap_g_' + gr))}</h3>${items}</div>`;
    }).join('');
    const comps = G.compounds.map(k => `<button class="ap-comp${k === compound ? ' on' : ''}" data-c="${k}">
        ${k === rec ? `<span class="ap-rec">★ ${esc(_t('ap_suggested'))}</span>` : ''}<i style="background:${ICON[k]}"></i><b>${esc(_t('ap_c_' + k))}</b><small>${esc(_t('ap_ch_' + k))}</small><em>${money(G.tyre_cost[k])}</em></button>`).join('');
    const hours = G.hours.map(h => { const x = cond(h); return `<button class="ap-hr${h === cfg.hour ? ' on' : ''}" data-h="${h}" ${canChange() ? '' : 'disabled'}><b>${esc(hourStr(h))}</b><span>${sky(x)}</span><small>${Math.round(x.air)}°</small></button>`; }).join('');
    void comps; void hours;
    const team=teamRoster(),car=team.cars.find(x=>x.id===team.active_car),pilot=team.pilots.find(p=>p.id===car?.pilot_id);
    if (setupPage === 'car' && car) {
      // the open car: its setup and its tyres, without the lap time statistics
      render(host, `${pageHeading('ap_setup', 'setup', official ? 'ap_weekend_setup_hint' : 'ap_setup_track_hint')}<div class="ap-garage ap-garage-one">
        <div class="ap-col ap-setups">
          <div class="ap-bar"><div><button class="ap-btn ap-sm ap-ghost" id="ap-back">◂ ${esc(_t('ap_back'))}</button> <b class="ap-title2">${esc(trackName(t.id))} · ${esc(personName(pilot,_t('ap_no_assigned_driver')))} · ${esc(carName(car))}</b></div><button class="ap-btn ap-sm ap-ghost" id="ap-reset" ${locked?'disabled':''}>${esc(_t('ap_reset'))}</button></div>
          ${locked ? `<div class="ap-hint">${esc(_t(fuelFree ? 'ap_parc_ferme_fuel' : 'ap_parc_ferme'))}</div>` : ''}
          <div class="ap-hint" data-advice-basis></div>
          ${official ? '' : '<div class="ap-card" id="ap-cartyres"></div>'}
          <div class="ap-setup-groups">${groups}</div>
        </div></div>`);
      nudgeWire(host);
      host.querySelectorAll('input[data-k]').forEach(i => on(i, 'input', () => {
        const d = G.defs.find(x => x.key === i.dataset.k), cur = setup(); cur[d.key] = +i.value;
        i.closest('.ap-set').querySelector('output').textContent = fmtSet(d, +i.value);
        paintAdvice(host);
        queueSetupSave(curTrack, cur);
      }));
      on($('#ap-back', host), 'click', () => {
        if (official) { go('division'); return; }
        setupPage = 'cars'; paintSetup(); host.scrollTop = 0;
      });
      on($('#ap-reset', host), 'click', () => { const cur = setup(); G.defs.forEach(d => { cur[d.key] = d.def; }); queueSetupSave(curTrack, cur); flushSetup(); paintSetup(); });
      paintCarTyres(host);
      loadAna().then(() => { if (host.isConnected) paintAdvice(host); });
      return;
    }
    if (official) { go('division'); return; }
    if (setupPage === 'stats') {
      // the lap time statistics of this circuit: the team's advice, the record and what was tried here
      render(host, `${pageHeading('ap_tab_stats', 'statistics', 'ap_setup_track_hint')}<div class="ap-garage ap-garage-one">
        <div class="ap-col ap-session">
          <div class="ap-bar"><div><button class="ap-btn ap-sm ap-ghost" id="ap-back">◂ ${esc(_t('ap_back'))}</button> <b class="ap-title2">${esc(trackName(t.id))} · ${esc(personName(pilot,_t('ap_no_assigned_driver')))} · ${car?esc(carName(car)):''}</b></div></div>
          <div class="ap-card" id="ap-reco" data-ui-preserve></div>
          <div class="ap-card" id="ap-hist" data-ui-preserve></div>
          ${multi ? boardHtml() : ''}
        </div></div>`);
      on($('#ap-back', host), 'click', () => { setupPage = 'cars'; paintSetup(); host.scrollTop = 0; });
      paintReco(); paintHistory(); loadHistory();
      return;
    }
    setupPage = 'cars';
    render(host, `${pageHeading('ap_setup', 'setup', 'ap_setup_track_hint')}<div class="ap-garage ap-garage-one">
      <div class="ap-col ap-session">
        <div class="ap-bar"><div><button class="ap-btn ap-sm ap-ghost" id="ap-back">◂ ${esc(_t('ap_back'))}</button> <b class="ap-title2">${esc(trackName(t.id))}</b></div></div>
        <div class="ap-card" id="ap-sess" data-ui-preserve></div>
        ${multi ? boardHtml() : ''}
      </div></div>`);
    on($('#ap-back', host), 'click', () => go(setupFrom));
    paintSession();
  }

  // What the team advises before the car goes out: the setup of this driver's best run on this circuit,
  // how it differs from the one now, and who holds the circuit record.
  // The team's advised range for each setting is drawn on the slider itself, around the driver's best run here.
  let anaMod = null;
  async function loadAna() { if (!anaMod) { await loadSim(); anaMod = await import(asset('/apps/' + GAME_ID + '/analysis.js')); } return anaMod; }
  // The same advice for every kind of session: the pool of what this driver did here, judged against the weather now.
  function adviceFor(ANA, run, rows, trackId, c) {
    const adv = ANA.advise(G.tracks.find(t => t.id === trackId)?.bests?.pool, c, G.defs, G.tracks.find(t => t.id === trackId)?.bests?.now);
    return ANA.suggestions(run, rows, G.defs, adv.prior, { scale: adv.scale, weight: adv.weight, narrow: FX ? FX.rangeFactor(lvl('engineer')) : 1, floor: FX ? FX.rangeFloor(lvl('engineer')) : 1.2 });
  }
  function paintAdvice(host) {
    if (!anaMod || !host) return;
    const adv = anaMod.advise(tinfo().bests?.pool, cond(cfg.hour), G.defs, tinfo().bests?.now, simMod.MODE_F);
    // The fuel follows the laps chosen for this session (the outlap counts), at the consumption seen here before. A league
    // session runs by the clock instead (30 minutes of practice, 45 of qualifying): the laps that fit in it at the lap time
    // expected here. Nothing is refuelled at the box, so this is all the car has.
    // The race runs its own number of laps, whatever the laps chosen for a test session.
    const duration = setupFrom === 'division' ? G.division?.durations?.[G.division.stage] : null;
    const raceLaps = setupFrom === 'division' && G.division?.phase === 'race' ? G.division.race_laps : 0;
    const fuel = duration ? { perLap: adv.fuelLap, duration, lapT: adv.lapT, modeF: simMod.MODE_F } : { perLap: adv.fuelLap, laps: raceLaps || sessLaps() + 1, modeF: simMod.MODE_F };
    const items = Object.fromEntries(anaMod.suggestions({ setup: setup(), P: { comp: { Topt: 0 } } }, [], G.defs, adv.prior, { scale: adv.scale, weight: adv.weight, fuel, narrow: FX ? FX.rangeFactor(lvl('engineer')) : 1, floor: FX ? FX.rangeFloor(lvl('engineer')) : 1.2 }).items.map(it => [it.key, it]));
    const basis = host.querySelector('[data-advice-basis]');
    if (basis) basis.textContent = _t(adv.laps ? 'ap_advice_basis' : 'ap_advice_none', { n: adv.laps });
    host.querySelectorAll('.ap-set[data-k]').forEach(row => {
      const it = items[row.dataset.k], bar = row.querySelector('.ap-advice'); let tag = row.querySelector('.ap-advice-tag');
      if (it && it.key === 'fuel') {
        // the team's fuel range in words: the laps it covers, the least that may do and the most that surely does
        if (!tag) { tag = document.createElement('small'); tag.className = 'ap-advice-tag'; row.querySelector('.ap-step').after(tag); }
        tag.textContent = _t('ap_fuel_range', { n: it.laps, lo: litres(it.lo), hi: litres(it.hi) });
      } else if (it) tag?.remove();
      row.querySelector('.ap-range').classList.toggle('has-advice', !!it);
      if (!it) {
        bar.hidden = true;
        if (row.dataset.k !== 'fuel') { tag?.remove(); return; }
        if (!tag) { tag = document.createElement('small'); tag.className = 'ap-advice-tag'; row.querySelector('.ap-step').after(tag); }
        tag.textContent = _t('ap_an_no_fuel_data');
        return;
      }
      const span = it.max - it.min;
      bar.hidden = false; bar.style.left = (it.lo - it.min) / span * 100 + '%'; bar.style.width = Math.max(2, (it.hi - it.lo) / span * 100) + '%';
      row.classList.toggle('in-range', it.inRange);
    });
  }
  // the best run of the open car on this circuit, from its own history
  function carAdvice(b) {
    const team = teamRoster(), id = team.active_car;
    const mine = history.filter(r => r.car === id && r.best != null).sort((x, y) => x.best - y.best)[0];
    return mine ? { setup: mine.setup, best: mine.best, compound: mine.compound, air: mine.air, water: mine.water, at: mine.at } : null;
  }
  function paintReco() {
    const box = $('#ap-reco'); if (!box) return;
    const b = tinfo().bests || {}, a = carAdvice(b), S = setup(), c = cond(cfg.hour), locked = !!G.division?.locked_setup;
    let html = `<h2>🧑‍🔧 ${esc(_t('ap_reco_title'))}</h2>`;
    if (a) {
      const diff = G.defs.filter(d => Math.abs((a.setup[d.key] ?? d.def) - (S[d.key] ?? d.def)) > 1e-9).length;
      html += `<p><b>${esc(_t('ap_reco_best', { time: lapStr(a.best) }))}</b> · <i class="ap-dot" style="background:${ICON[a.compound]}"></i> ${sky({ rain: a.water > 0.5 ? 0.6 : a.water > 0.05 ? 0.2 : 0, cloud: 0.3 })} ${Math.round(a.air)}°</p><div class="ap-chips">${setupChips(a.setup)}</div>`;
      html += diff ? `<p class="ap-hint">${esc(_t('ap_reco_diff', { n: diff }))}</p><button class="ap-btn ap-sm" data-reco-use ${locked ? 'disabled' : ''}>${esc(_t('ap_reco_use'))}</button>` : `<p class="ap-hint">${esc(_t('ap_reco_same'))}</p>`;
      if (c.water > 0.3 && !(a.water > 0.3)) html += `<p class="ap-hint">⚠️ ${esc(_t('ap_reco_wet'))}</p>`;
      else if (!(c.water > 0.3) && a.water > 0.3) html += `<p class="ap-hint">⚠️ ${esc(_t('ap_reco_dry'))}</p>`;
    } else html += `<p class="ap-hint">${esc(_t('ap_reco_none'))}</p>`;
    if (b.record_by && b.record != null) html += `<p class="ap-hint">🏆 ${esc(_t(b.record_by.mine ? 'ap_reco_record_you' : 'ap_reco_record', { time: lapStr(b.record), who: b.record_by.who || '—' }))}</p>`;
    render(box, html);
    on(box.querySelector('[data-reco-use]'), 'click', () => {
      setups[curTrack] = Object.assign({}, a.setup);
      queueSetupSave(curTrack, setups[curTrack]); flushSetup(); paintSetup();
    });
  }

  // Which of the cars go out, and with which driver: tick one or both; each car shows its tyres and setup at a glance
  // and opens its own setup page when clicked.
  function ensureCarSets(live, rec) {
    const team = teamRoster(), taken = new Set(), marked = markedIds();
    [...marked, ...team.cars.map(c => c.id).filter(id => !marked.includes(id))].forEach(id => {
      let sid = carSets[id];
      if (!sid || !live.some(t => t.id === sid) || taken.has(sid)) { sid = suggestPracticeSet(rec, taken)?.id || null; carSets[id] = sid; }
      if (sid) taken.add(sid);
    });
  }
  // the drivers who sit in no car and so can be lent for a practice
  const reserveDrivers = () => { const team = teamRoster(); return team.pilots.filter(p => !team.cars.some(c => c.pilot_id === p.id)); };
  function cleanCarDrivers() {
    const free = new Set(reserveDrivers().map(p => p.id)), seen = new Set(), team = teamRoster();
    for (const id of Object.keys(carDrivers)) {
      if (!team.cars.some(c => c.id === id) || !free.has(carDrivers[id]) || seen.has(carDrivers[id])) delete carDrivers[id];
      else seen.add(carDrivers[id]);
    }
  }
  function carsOverviewHtml(live) {
    cleanCarDrivers();
    const team=teamRoster(),ids=markedIds(),locked=!!G.career.active_session,many=team.cars.length>1,cb=tinfo().bests?.car_bests||{},reserves=reserveDrivers();
    return `<h3>${esc(_t('ap_test_car'))}</h3><div class="ap-teamcars ap-trackcars">${team.cars.map(car=>{
      const titular=team.pilots.find(p=>p.id===car.pilot_id),lent=team.pilots.find(p=>p.id===carDrivers[car.id]),pilot=lent||titular,on=ids.includes(car.id),t=live.find(x=>x.id===carSets[car.id]);
      const lendable=reserves, usedElsewhere=id=>Object.entries(carDrivers).some(([cid,d])=>d===id&&cid!==car.id);
      const lendHtml=lendable.length?`<label class="ap-lend"><span>${esc(_t('ap_drv_label'))}</span><select data-lend-car="${esc(car.id)}" ${locked?'disabled':''}><option value="">${esc(personName(titular,_t('ap_no_assigned_driver')))} · ${esc(_t('ap_drv_titular'))}</option>${lendable.map(p=>`<option value="${esc(p.id)}" ${p.id===carDrivers[car.id]?'selected':''} ${usedElsewhere(p.id)?'disabled':''}>${esc(personName(p))} · ${Math.floor(p.energy)}%</option>`).join('')}</select></label>${lent?`<small class="ap-hint">${esc(_t('ap_drv_hint',{name:personName(titular,_t('ap_no_assigned_driver'))}))}</small>`:''}`:'';
      return `<div class="ap-teamcar${on?' on':''}">${many?`<label class="ap-markbox"><input type="checkbox" data-mark-car="${esc(car.id)}" ${on?'checked':''} ${locked?'disabled':''} aria-label="${esc(_t('ap_selected'))}"></label>`:''}<div class="ap-carwrap"><button class="ap-teamcar-body" data-test-car="${esc(car.id)}" ${locked?'disabled':''}><b>${esc(personName(pilot,_t('ap_no_assigned_driver')))}</b><span>${esc(carName(car))} · ${esc(_t('ap_car_level',{n:Math.round(car.strength??car.level)}))}</span>
        <em class="ap-carcomp">${t?`<i class="ap-dot" style="background:${ICON[t.compound]}"></i>${esc(t.id)} · ${esc(_t('ap_c_'+t.compound))}`:esc(_t('ap_both_need_sets'))}</em>
        <span class="ap-setupchips">${setupChips(carSetupOf(car.id))}</span>${pilot?'':`<small class="ap-warn">${esc(_t('ap_both_need_driver'))}</small>`}<small>${esc(_t('ap_setup'))} ▸</small></button>${lendHtml}
        <div class="ap-carfoot"><span>${esc(_t('ap_fastest_lap'))}<b>${lapStr(cb[car.id])}</b></span><button class="ap-btn ap-sm ap-ghost" data-car-stats="${esc(car.id)}" ${locked?'disabled':''}>${esc(_t('ap_tab_stats'))}</button></div></div></div>`;}).join('')}</div>`;
  }
  // The tyre sets of the open car, on its own setup page.
  function paintCarTyres(host) {
    const box=host.querySelector('#ap-cartyres');if(!box)return;
    const team=teamRoster(),id=team.active_car,live=G.warehouse.tyres.filter(t=>Math.max(...t.wear)<.98),rec=recShown(cond(cfg.hour));
    ensureCarSets(live,rec);
    const held={};markedIds().filter(x=>x!==id).forEach(x=>{if(carSets[x])held[carSets[x]]=team.cars.findIndex(c=>c.id===x)+1;});
    const sets=live.length?tyreSetsHtml({tyres:live},carSets[id],'data-carset',rec,true,held):`<p class="ap-warn">${esc(_t('ap_both_need_sets'))}</p>`;
    render(box, `<div class="ap-mate" data-carset-box="${esc(id)}"><h3>${esc(_t('ap_tyres'))}</h3>${sets}<p class="ap-hint">${esc(_t('ap_wh_practice_hint'))}</p><button class="ap-btn ap-sm ap-ghost" data-open-warehouse>${esc(_t('ap_wh_open'))}</button></div>`);
    box.querySelectorAll('[data-carset]').forEach(b=>on(b,'click',()=>{const want=b.dataset.carset,holder=team.cars.map(c=>c.id).find(x=>x!==id&&carSets[x]===want);if(holder)carSets[holder]=carSets[id];carSets[id]=want;paintCarTyres(host);}));
    on(box.querySelector('[data-open-warehouse]'),'click',()=>go('warehouse'));
  }
  function trackSummaryHtml() {
    const b=tinfo().bests||{};
    return `<div class="ap-track-sum"><div class="ap-cond"><div><span>${esc(_t('ap_track_record'))}</span><b>${lapStr(b.record)}${b.record_by&&b.record_by.who?' · '+esc(b.record_by.who):''}</b></div></div></div>`;
  }
  function paintSession(light) {
    const box=$('#ap-sess');if(!box)return;
    const career=G.career,c=cond(cfg.hour);
    const need=tinfo().practice_cost,en=energyNow(),rec=recShown(c),d=G.driver;
    const okMoney=d.budget>=need;
    const worn=Object.keys(G.parts).filter(k=>d.parts[k]>=.7);
    const live=G.warehouse.tyres.filter(t=>Math.max(...t.wear)<.98);
    const ids=markedIds(),team=teamRoster();
    ensureCarSets(live,rec);
    cleanCarDrivers();
    const ready=ids.length>0&&ids.every(id=>(team.cars.find(c=>c.id===id)?.pilot_id||carDrivers[id])&&carSets[id]);
    const weekendAway = !!G.division?.league?.team_weekend;   // during a race weekend the drivers have only the official sessions
    const canStart = ready && okMoney && d.has_car && !career.active_session && !G.division?.locked_setup && !weekendAway && !busy;
    const allowance = practiceStarts();
    if(light){const cb=$('.ap-cost b',box);if(cb){cb.textContent=curTrack==='own'?_t('ap_free'):money(need);cb.className=okMoney?'':'ap-bad';}const send=$('#ap-send',box);if(send){send.dataset.ready=canStart?'1':'0';send.disabled=!canStart||allowance?.remaining===0;}const panel=$('[data-driver-energy]',box);if(panel)panel.outerHTML=driverEnergy(en);return;}
    const tyreHint=live.length?`<p class="ap-hint">${esc(_t('ap_wh_practice_hint'))}</p>`:`<p class="ap-warn">${esc(_t('ap_wh_practice_empty'))}</p>`;
    const hours=G.hours.length?Array.from({length:Math.max(1,24-cfg.hour)},(_,i)=>cfg.hour+i).map(h=>{const x=cond(h),half=wxH(),now=h===cfg.hour,rg=FX&&!now?FX.wxRange(rainPct(x),'h'+h,half):null;return `<div class="ap-hr${now?' on':''}"><b>${esc(now?_t('ap_now'):hourStr(h))}</b><span>${now||(rg&&rg.exact)?sky(x):rg?chanceIcon((rg.mid??rg.lo)/100):'·'}</span><small>${now||half!=null?Math.round(x.air)+'°':'·'}</small></div>`;}).join(''):'';
    const free=curTrack==='own';
    const outlook=simMod&&FX?`<h3 data-practice-weather>${esc(_t('ap_wx_next_hour'))}</h3>${FX.wxShortOn(wxH())?wxStepsHtml(wxOutlook(simMod,G.forecast,nowFrac()),nowFrac()):''}<p class="ap-hint">${esc(wxAheadText(simMod,G.forecast,nowFrac(),wxOutlook(simMod,G.forecast,nowFrac()),60))}</p>`:'';
    render(box, `<h2>🧪 ${esc(_t('ap_practice'))}</h2><p class="ap-hint">${esc(_t('ap_test_description'))}</p>
      ${allowance ? startMeter('practice', allowance) : ''}
      ${carsOverviewHtml(live)}
      ${trackSummaryHtml()}
      <h3 id="ap-laps-heading">${esc(_t('ap_laps'))} · <b id="ap-laps-v">${sessLaps()}</b></h3>${multi ? `<input type="range" id="ap-laps" aria-labelledby="ap-laps-heading" min="${G.laps.min}" max="${G.laps.max}" step="1" value="${cfg.laps}" ${canChange()?'':'disabled'}>` : ''}<h3>${esc(_t('ap_time'))}</h3><div class="ap-hours">${hours}</div>${outlook}<div class="ap-hint">${esc(G.live ? _t('ap_live_weather', { place: trackName(curTrack) }) : _t('ap_sim_weather'))} ${esc(_t('ap_test_now_hint'))}</div>
      <div class="ap-cond"><div><span>${esc(_t('ap_air'))}</span><b>${c.air.toFixed(0)}°C</b></div><div><span>${esc(_t('ap_asphalt'))}</span><b>${c.track.toFixed(0)}°C</b></div><div><span>${esc(_t('ap_water'))}</span><b>${c.water>.02?c.water.toFixed(1)+' mm':esc(_t('ap_dry'))}</b></div><div><span>${esc(_t('ap_rubber'))}</span><b>${(c.rubber*100).toFixed(1)}%</b></div></div>
      <div class="ap-tip">${esc(_t(tipKey(c)))}</div>
      ${tyreHint}<button class="ap-btn ap-sm ap-ghost" data-open-warehouse>${esc(_t('ap_wh_open'))}</button>
      ${worn.length?`<div class="ap-tip ap-tipwarn">⚠️ ${esc(_t('ap_worn_warn',{list:worn.map(k=>_t('ap_part_'+k)+' '+health(d.parts[k])+'%').join(', ')}))}</div>`:''}
      <div class="ap-cost"><span>${esc(_t('ap_cost'))}</span><b class="${okMoney?'':'ap-bad'}">${free?esc(_t('ap_free')):money(need)}</b></div>${driverEnergy(en)}
      <button class="ap-btn ap-go" id="ap-send" data-ready="${canStart?'1':'0'}" ${canStart&&allowance?.remaining!==0?'':'disabled'}>${esc(_t(ids.length>1?'ap_send_cars':'ap_send'))}</button>
      ${weekendAway?`<p class="ap-warn">${esc(_t('ap_weekend_practice'))}</p>`:''}${!d.has_driver?`<p class="ap-warn">${esc(_t('ap_need_driver'))}</p>`:''}${activeRunPanel()}
      ${!okMoney?`<p class="ap-warn">${esc(_t('ap_no_budget'))}</p>`:''}`);
    const openCarPage = async (id, page) => {
      const visit = navigation;
      if (!markedCars) markedCars = markedIds();
      if (id !== teamRoster().active_car) {
        const r = await openCar(id);
        if (!r) return;
        setups = {};
        adopt(r.d); paintStatus();
      }
      if (visit !== navigation) return;
      setupPage = page;
      statsCar = id;
      paintSetup();
      $('#ap-setup').scrollTop = 0;
    };
    box.querySelectorAll('[data-test-car]').forEach(b=>b.onclick=()=>{b.disabled=true;openCarPage(b.dataset.testCar,'car').finally(()=>{if(b.isConnected)b.disabled=false;});});
    box.querySelectorAll('[data-car-stats]').forEach(b=>b.onclick=()=>{b.disabled=true;openCarPage(b.dataset.carStats,'stats').finally(()=>{if(b.isConnected)b.disabled=false;});});
    box.querySelectorAll('[data-lend-car]').forEach(sel=>on(sel,'change',()=>{if(sel.value)carDrivers[sel.dataset.lendCar]=sel.value;else delete carDrivers[sel.dataset.lendCar];paintSession();}));
    box.querySelectorAll('[data-mark-car]').forEach(b=>on(b, 'change',()=>{const id=b.dataset.markCar,now=markedIds();markedCars=now.includes(id)?now.filter(x=>x!==id):[...now,id];paintSession();}));
        const laps=$('#ap-laps',box);
    if(laps){on(laps, 'input',()=>{cfg.laps=+laps.value;$('#ap-laps-v').textContent=cfg.laps;paintSession(true);});on(laps, 'change',()=>{mp.send({type:'ap_cfg',laps:cfg.laps,hour:cfg.hour});paintSession();});}
    on(box.querySelector('[data-open-warehouse]'), 'click',()=>go('warehouse'));
    on($('#ap-send',box), 'click',sendOut);bindResume(box);updatePracticeStarts();
  }

  function setupChips(s) {
    return `<span title="${esc(_t('ap_g_aero'))}">${s.frontWing}/${s.rearWing}</span><span title="${esc(_t('ap_s_rideF'))}">${s.rideF}/${s.rideR}</span>
      <span title="${esc(_t('ap_s_brakeBias'))}">${s.brakeBias}%</span><span title="${esc(_t('ap_s_diff'))}">${s.diff}%</span><span title="${esc(_t('ap_s_fuel'))}">${litres(s.fuel)} L</span>`;
  }
  function resultCell(r) {
    if(r.weekend?.phase==='race'){const own=r.weekend.classification.find(c=>isMine(c.id)&&c.position===r.position)||r.weekend.classification.find(c=>isMine(c.id));return `<b>P${r.position||own.position}${own.dnf?' · DNF':''}</b> <small>${money(r.prize)}</small>`;}
    if (r.dnf) return `<em class="ap-bad">${esc(_t('ap_dnf'))}</em>`;
    if(r.qualification?.medal)return `<b>${esc(_t('ap_medal_'+r.qualification.medal))}</b> <small>${money(r.prize)}</small>`;
    if (r.kind === 'race' && r.position) return `<b>P${r.position}</b> <small>${money(r.prize)}</small>`;
    return r.best != null ? `<b>${lapStr(r.best)}</b>` : '–';
  }
  function sessionCardHtml(r) {
    const title = r.weekend ? _t('ap_round', { n: r.weekend.round }) + ' · ' + _t('ap_phase_' + r.weekend.phase)
      : _t(r.kind === 'qualifying' ? 'ap_qualifying' : r.kind === 'race' ? 'ap_race' : 'ap_practice');
    return `<span class="ap-record-head"><span class="ap-record-art">${menuArt('tyre-' + r.compound)}</span><span><b>${esc(title)}</b><small>${esc(dateStr(r.at))} · ${esc(_t('ap_c_' + r.compound))}</small></span><span class="ap-record-result">${resultCell(r)}</span></span>
      <span class="ap-record-metrics"><span>${esc(_t('ap_laps'))}<b>${r.laps}</b></span><span>${esc(_t('ap_points'))}<b>${r.points || '–'}</b></span><span>${esc(_t('ap_h_cond'))}<b>${sky({ rain: r.water > 0.5 ? 0.6 : r.water > 0.05 ? 0.2 : 0, cloud: 0.3 })} ${Math.round(r.air)}°${r.asphalt == null ? '' : ' / ' + Math.round(r.asphalt) + '°'}</b></span></span>
      <span class="ap-chips ap-record-setup">${setupChips(r.final_setup || r.setup)}</span>`;
  }
  function paintHistory() {
    const box = $('#ap-hist'); if (!box) return;
    const rows = history.filter(r => r.car === teamRoster().active_car).slice(0, 12).map((r, i) => `<div class="ap-session-record">${sessionCardHtml(r)}
      <button class="ap-btn ap-sm ap-ghost" data-use="${i}" ${G.division?.locked_setup?'disabled':''}>${esc(_t('ap_use_setup'))}</button></div>`).join('');
    render(box, `<h3>${esc(_t('ap_history'))}</h3>` + (rows
      ? `<div class="ap-session-records">${rows}</div><div class="ap-hint">${esc(_t('ap_history_hint'))}</div>`
      : `<div class="ap-hint">${esc(_t('ap_no_runs'))}</div>`));
    box.querySelectorAll('[data-use]').forEach(b => on(b, 'click', () => {
      const r = history[+b.dataset.use]; setups[curTrack] = Object.assign({}, r.setup);
      api('/setup', { track: curTrack, setup: setups[curTrack] }); paintSetup();
    }));
  }

  // Fuel is simulated in kilograms; the player sees litres.
  const FUEL_KG_PER_L = 0.75, litres = kg => Math.round(kg / FUEL_KG_PER_L);
  function fmtSet(d, v) { if (d.key === 'fuel') return litres(+v) + ' L'; const n = d.step < 1 ? (+v).toFixed(1) : Math.round(v); return n + (d.unit ? ' ' + d.unit : ''); }
  function tipKey(c) {
    if (c.water > WET_W) return 'ap_tip_wet';
    if (c.water > WET_I || c.rain > 0.2) return 'ap_tip_damp';
    if (c.track < 22) return 'ap_tip_cold';
    if (c.track > 44) return 'ap_tip_hot';
    return 'ap_tip_ok';
  }
  function boardHtml() {
    return `<div class="ap-card"><h3>${esc(_t('ap_board'))}</h3><table class="ap-table">${board.map((r, i) =>
      `<tr><td>${i + 1}</td><td>${esc(personName(r))}${r.running ? ' 🏎️' : ''}${r.done ? ' ✔' : ''}</td><td>${r.best != null ? lapStr(r.best) : '–'}</td><td>${r.points}</td></tr>`).join('')}</table></div>`;
  }

  // ── the driver ──
  function paintDriver() {
    const host = $('#ap-driver');
    if (!G) return;
    if(pview==='list'){
      if(staffTab==='crew')return paintCrew(host);
      if(staffTab==='specialists')return paintSpecialists(host);
      if(staffTab==='team')return paintTeamTab(host);
      if(staffTab==='academy')return paintAcademy(host);
      if(staffTab==='transfers')return paintTransfers(host);
      return paintPilotList(host);
    }
    const d = G.driver;
    if(!d.has_driver){render(host, `${pageHeading('ap_tab_driver', 'pilot')}<div class="ap-driverpg"><div class="ap-col"><div class="ap-card"><p class="ap-hint">${esc(_t('ap_need_driver'))}</p></div></div><div class="ap-col">${transferShortcut()}</div></div>`);bindCareer(host);return;}
    const bars = G.skills.map(k => {
      const v = d.skills[k], gain = lastGains && lastGains[k], reach = Math.max(v, d.reach?.[k] ?? v), pot = lastPotential && lastPotential[k];
      // the lighter part of the bar is the potential prepared in the hall that driving has not yet turned into skill
      const ahead = reach - v >= .05 ? ` <small class="ap-reach-v" title="${esc(_t('ap_reach_hint'))}">→ ${reach.toFixed(1)}${pot ? ` <em class="${pot < 0 ? 'neg' : ''}">${pot > 0 ? '+' : ''}${pot.toFixed(2)}</em>` : ''}</small>` : '';
      return `<button type="button" class="ap-skill ap-skill-link" data-train-skill="${k}" title="${esc(_t('ap_training'))}"><div class="ap-set-h"><span>${esc(_t('ap_k_' + k))}</span><output>${v.toFixed(1)}${gain ? ` <em class="${gain < 0 ? 'neg' : ''}">${gain > 0 ? '+' : ''}${gain.toFixed(2)}</em>` : ''}${ahead}</output></div>
        <div class="ap-meter ap-meter-reach"><i style="width:${Math.min(100, v)}%;background:${skillCol(v)}"></i><i class="ap-reach" style="width:${Math.max(0, Math.min(100, reach) - Math.min(100, v))}%;background:${skillCol(v)}"></i></div></button>`;
    }).join('');
    const stars = '★'.repeat(Math.max(0, Math.floor(d.stars))) + (d.stars % 1 >= 0.5 ? '½' : '') + '☆'.repeat(Math.max(0, 5 - Math.ceil(d.stars)));
    const cards = G.games.map(g => `<div class="ap-train" data-training-game="${g}" tabindex="-1">
        <div class="ap-train-i">${GAMEICON[g]}</div>
        <div class="ap-train-b"><b>${esc(_t('ap_tr_' + g))}</b><p>${esc(_t('ap_trd_' + g))}</p>
        <div class="ap-hint"></div><div class="ap-tags">${GAMESKILLS[g].map(k => `<span>${esc(_t('ap_k_' + k))}</span>`).join('')}</div></div>
        <button class="ap-btn ap-sm" data-g="${g}" ${d.energy >= G.costs.train_energy && !G.career.active_session && G.training_hall?.remaining ? '' : 'disabled'}>${esc(_t('ap_train'))}<small>⚡ ${G.costs.train_energy}%</small></button></div>`).join('');
    render(host, `${pageHeading('ap_tab_driver', 'pilot')}${rosterBack('pilots')}${trainingHall()}<div class="ap-driverpg">
      <div class="ap-col"><div class="ap-card">
        <div class="ap-bar"><h2>${esc(_t('ap_tab_driver'))}</h2></div>
        <div class="ap-who"><div class="ap-avatar">${menuArt('helmet')}</div><div>
          ${personFlag(d) ? `<span class="ap-person-flag">${personFlag(d)}</span> ` : ''}<input id="ap-name" maxlength="24" value="${esc(d.name)}"><div class="ap-hint">${esc(pilotAge(d))} · ${esc(_t('ap_potential'))}: <span class="ap-stars">${stars}</span> · ${esc(_t('ap_overall'))} ${d.overall.toFixed(1)}</div></div></div>
        ${teamRoster().pilots.length > 2 ? `<button class="ap-btn ap-sm ap-ghost" data-dismiss-pilot ${G.career.active_session ? 'disabled' : ''}>${esc(_t('ap_pilot_dismiss'))}</button>` : ''}
        <div class="ap-meter ap-energy"><i style="width:${d.energy}%"></i></div>${driverEnergy()}
        <p class="ap-hint">${esc(_t('ap_start_effect',{n:d.start_reaction_ms,e:Math.round((d.driving_energy_factor??1)*100)}))}</p>${characterHtml(d.character)}<p class="ap-hint">${esc(_t('ap_aging_hint'))}</p>${d.aging ? `<p class="ap-warn">${esc(_t('ap_aging_decline'))}</p>` : ''}<p class="ap-hint">${esc(_t('ap_reach_hint'))}</p><div class="ap-skills">${bars}</div>
      </div></div>
      <div class="ap-col">${transferShortcut()}<div class="ap-card"><div class="ap-bar"><h2>${esc(_t('ap_training'))}</h2></div><div class="ap-hint">${esc(_t('ap_training_hint'))}</div>${cards}</div></div></div>`);
    bindCareer(host);bindRosterBack(host);
    on(host.querySelector('[data-dismiss-pilot]'), 'click', async event => {
      const button = event.currentTarget;
      if (!await confirmGame(_t('ap_pilot_dismiss_confirm', {name:personName(d)}))) return;
      button.disabled = true;
      try {
        pview = 'list';
        await crewAction('/team/dismiss-pilot', {id:d.pilot_id});
      } finally {
        button.disabled = false;
      }
    });
    on($('#ap-name', host), 'change', async e => { const r = await api('/name', { name: e.target.value }); if (r.ok) { G.driver = r.d.driver; paintStatus(); } });
    host.querySelectorAll('button[data-g]').forEach(b => on(b, 'click', () => startTraining(b.dataset.g)));
    host.querySelectorAll('[data-train-skill]').forEach(b => on(b, 'click', () => {
      const skill = b.dataset.trainSkill;
      const games = G.games.filter(g => GAMESKILLS[g].includes(skill));
      const game = games[0];
      host.querySelectorAll('.ap-training-target').forEach(el => el.classList.remove('ap-training-target'));
      const target = game ? host.querySelector(`[data-training-game="${game}"]`) : null;
      for (const g of games) host.querySelector(`[data-training-game="${g}"]`)?.classList.add('ap-training-target');
      if (!target) return;
      target.classList.add('ap-training-target');
      focusTarget(target);
    }));
  }
  const skillCol = v => (v >= 85 ? '#4fd18b' : v >= 70 ? '#8bd450' : v >= 55 ? '#f2c230' : '#ff8a5e');

  // ── the warehouse: what the team keeps ──
  function suggestPracticeSet(rec, skip) {
    const live = G.warehouse.tyres.filter(t => Math.max(...t.wear) < 0.98 && !skip?.has(t.id)), least = list => list.sort((a, b) => avgWear(a) - avgWear(b))[0];
    return least(live.filter(t => t.compound === rec)) || least(live) || null;
  }
  let labMod = null;
  async function loadLab() { if (!labMod) labMod = await import(asset('/apps/' + GAME_ID + '/lab.js')); return labMod; }
  async function warehouseAction(path, body) {
    const r = await api(path, body);
    if (!r.ok) { notifyGame(careerError(r.d.error)); await load2(); }
    else { const keep = setups; adopt(r.d); setups = keep; G.driver = r.d.driver; paintStatus(); }
    if (screen === 'warehouse') paintWarehouse();
    else if (screen === 'lab') paintLab();
    return r.ok;
  }
  const labCtx = () => ({ heading: () => pageHeading('ap_tab_lab', 'laboratory'), confirm: confirmGame, G, t: _t, esc, money, healthCol, dateStr, act: warehouseAction, reload: async () => { await load2(); if (screen === 'lab') paintLab(); } });
  async function paintLab() {
    if (!G) return;
    const m = await loadLab();
    if (screen === 'lab') m.paintLab($('#ap-lab'), labCtx());
  }
  // The warehouse: what the team owns, tyres first and then the parts, oldest on top; the basket buys new tyres.
  const stockThresholds = [90, 80, 70, 60, 50, 40, 30, 20, 10];
  let whFilter = 'all', whCartOpen = false, whCart = {}, whSellOpen = false, whSellBusy = false, whThreshold = 90;
  async function paintWarehouse() {
    if (!G) return;
    const lm = await loadLab();
    if (screen !== 'warehouse') return;
    const host = $('#ap-warehouse'), w = G.warehouse, d = G.driver, busy = !!G.career.active_session;
    const free = w.max_tyres - w.tyres.length, inCart = Object.values(whCart).reduce((n, x) => n + x, 0);
    const total = G.compounds.reduce((n, c) => n + (whCart[c] || 0) * G.tyre_cost[c], 0);
    const kinds = [...new Set(w.parts.map(u => u.part))];
    if (whFilter !== 'all' && whFilter !== 'tyres' && !kinds.includes(whFilter)) {
      whFilter = 'all'; whSellOpen = false;
    }
    const category = whFilter;
    const stock = category === 'tyres' ? w.tyres : w.parts.filter(u => u.part === category);
    const eligible = stock.filter(item => item.quality < whThreshold);
    const saleTotal = eligible.reduce((sum, item) => sum + item.sale, 0);
    const saleSummary = _t('ap_wh_bulk_total', { n: eligible.length, price: money(saleTotal) });
    const chip = (k, label, n) => `<button class="ap-chipf${whFilter === k ? ' on' : ''}" data-wfilter="${k}">${esc(label)}<small>${n}</small></button>`;
    const filters = chip('all', _t('ap_wh_all'), w.tyres.length + w.parts.length) + chip('tyres', _t('ap_tyres'), w.tyres.length)
      + kinds.map(k => chip(k, _t('ap_part_' + k), w.parts.filter(u => u.part === k).length)).join('');
    const rows = G.compounds.map(c => `<div class="ap-cartrow">${menuArt('tyre-' + c)}<div><b>${esc(_t('ap_c_' + c))}</b><small>${esc(_t('ap_ch_' + c))}</small></div><em>${money(G.tyre_cost[c])}</em>
        <div class="ap-qty"><button data-wqty="${c}" data-d="-1" ${whCart[c] ? '' : 'disabled'} aria-label="-">−</button><output>${whCart[c] || 0}</output><button data-wqty="${c}" data-d="1" ${inCart < free ? '' : 'disabled'} aria-label="+">+</button></div></div>`).join('');
    const cart = whCartOpen && category === 'tyres' ? `<div class="ap-card ap-cart"><div class="ap-cartlist">${rows}</div>
        ${inCart ? `<div class="ap-carttotal"><span>${esc(_t('ap_wh_total'))}: <b>${money(total)}</b></span><button class="ap-btn" data-wbuynow ${d.has_car && total <= d.budget ? '' : 'disabled'}>${esc(_t('ap_wh_buy_now'))}</button></div>` : ''}
        ${free <= 0 ? `<p class="ap-warn">${esc(_t('ap_wh_full'))}</p>` : ''}</div>` : '';
    const sale = whSellOpen && category !== 'all' ? `<div class="ap-card ap-cart ap-stock-sale">
        <label class="ap-game-select">${esc(_t('ap_wh_stock_quality'))} <select data-wthreshold>${stockThresholds.map(value =>
          `<option value="${value}" ${value === whThreshold ? 'selected' : ''}>${esc(_t('ap_wh_below', { n: value }))}</option>`).join('')}</select></label>
        <div class="ap-carttotal"><span role="status">${esc(eligible.length ? saleSummary : _t('ap_wh_bulk_empty'))}</span>
          <button type="button" class="ap-btn" data-wsell-below ${eligible.length && !busy && !whSellBusy ? '' : 'disabled'}>${esc(_t('ap_wh_sell_now'))}</button></div>
      </div>` : '';
    const tyreCards = whFilter === 'all' || whFilter === 'tyres' ? w.tyres.map(t => {
      const avg = avgWear(t), dead = Math.max(...t.wear) >= 0.98;
      return `<div class="ap-part" data-ui-key="tyre-${esc(t.id)}"><div class="ap-part-i">${menuArt('tyre-' + t.compound)}</div>
        <div class="ap-part-b"><div class="ap-set-h"><label>${esc(t.id)} · ${esc(_t('ap_c_' + t.compound))}</label><output style="color:${healthCol(avg)}">${dead ? esc(_t('ap_wh_worn_out')) : esc(_t('ap_wh_left', { pct: t.quality }))}</output></div>
          <div class="ap-meter"><i style="width:${t.quality}%;background:${healthCol(avg)}"></i></div>
          <div class="ap-hint">${t.runs ? esc(_t('ap_wh_laps', { laps: t.laps })) : esc(_t('ap_set_new'))}</div></div>
        <div class="ap-part-a"><button class="ap-btn ap-sm ap-ghost" data-wsell="${esc(t.id)}" ${busy ? 'disabled' : ''}>${esc(_t('ap_wh_sell', { price: money(t.sale) }))}</button></div></div>`;
    }) : [];
    const partCards = w.parts.filter(u => whFilter === 'all' || u.part === whFilter).map(u => lm.partRowHtml(labCtx(), u));
    const cards = [...tyreCards, ...partCards].join('');
    render(host, `${pageHeading('ap_wh_title', 'warehouse')}
      <div class="ap-whbar"><div class="ap-chipsf" data-ui-scroll="warehouse">${filters}</div>
        ${category !== 'all' ? `<div class="ap-wh-actions">
          ${category === 'tyres' ? `<button type="button" class="ap-btn ap-cartbtn" data-wcart aria-expanded="${whCartOpen}">${esc(_t(whCartOpen ? 'ap_cancel' : 'ap_wh_buy_now'))}</button>` : ''}
          <button type="button" class="ap-btn ap-ghost ap-cartbtn" data-wsell-toggle aria-expanded="${whSellOpen}" ${busy || whSellBusy ? 'disabled' : ''}>${esc(_t('ap_wh_sell_now'))}</button>
        </div>` : ''}</div>
      ${cart}${sale}
      <div class="ap-card"><div class="ap-bar" data-warehouse-stock><small>${esc(_t('ap_wh_tyres'))}: ${w.tyres.length}/${w.max_tyres} · ${esc(_t('ap_wh_parts'))}: ${w.parts.length}/${w.max_parts}</small></div>
        ${cards ? `<div class="ap-equipment">${cards}</div>` : `<p class="ap-hint">${esc(_t(w.tyres.length + w.parts.length ? 'ap_wh_none' : 'ap_wh_empty'))}</p>`}</div>`);
    lm.bindPartRows(host, labCtx());
    host.querySelectorAll('[data-wfilter]').forEach(b => on(b, 'click', () => {
      if (whFilter !== b.dataset.wfilter) { whFilter = b.dataset.wfilter; whCartOpen = whSellOpen = false; paintWarehouse(); }
    }));
    on(host.querySelector('[data-wcart]'), 'click', () => { whCartOpen = !whCartOpen; whSellOpen = false; paintWarehouse(); });
    on(host.querySelector('[data-wsell-toggle]'), 'click', () => { whSellOpen = !whSellOpen; whCartOpen = false; paintWarehouse(); });
    on(host.querySelector('[data-wthreshold]'), 'change', e => { whThreshold = +e.target.value; paintWarehouse(); });
    on(host.querySelector('[data-wsell-below]'), 'click', async e => {
      if (whSellBusy) return;
      const request = { kind: category, threshold: whThreshold, ids: eligible.map(item => item.id), total: saleTotal };
      if (!await confirmGame(_t('ap_wh_bulk_confirm', { n: eligible.length, price: money(saleTotal) }))) return;
      whSellBusy = true;
      e.target.disabled = true;
      try { await warehouseAction('/warehouse/sell-below', request); }
      catch (_) { notifyGame(_t('ap_error')); }
      finally { whSellBusy = false; if (screen === 'warehouse') paintWarehouse(); }
    });
    host.querySelectorAll('[data-wqty]').forEach(b => on(b, 'click', () => { const c = b.dataset.wqty; whCart[c] = Math.max(0, (whCart[c] || 0) + +b.dataset.d); paintWarehouse(); }));
    on(host.querySelector('[data-wbuynow]'), 'click', async e => {
      host.querySelectorAll('button').forEach(x => { x.disabled = true; });
      const items = { ...whCart };
      if (await warehouseAction('/warehouse/buy-many', { items })) { whCart = {}; whCartOpen = false; if (screen === 'warehouse') paintWarehouse(); }
    });
    host.querySelectorAll('[data-wsell]').forEach(b => on(b, 'click', async () => { const t = w.tyres.find(x => x.id === b.dataset.wsell); if (t && await confirmGame(_t('ap_wh_sell_confirm', { price: money(t.sale) }))) warehouseAction('/warehouse/sell', { set: t.id }); }));
  }

  // ── solo division and persistent championship ──
  const durationText=seconds=>{const n=Math.max(0,Math.ceil(seconds));return Math.floor(n/3600)+':'+String(Math.floor(n%3600/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0');};
  // ── the tyres and the weather of a weekend ──
  const CLIFF = 0.72;
  const avgWear = t => t.wear.reduce((a, b) => a + b, 0) / 4;
  const chanceIcon = p => (p >= 0.75 ? '🌧️' : p >= 0.5 ? '🌦️' : p >= 0.25 ? '⛅' : '☀️');
  // What the team sees on this circuit as the coming session starts, read at the meteorologist's level
  // (null: the server sent nothing). Each circuit and each session has its own: nothing is taken from another track.
  function sessionWx(s) {
    const f = s.forecast?.[s.stage], n = f && f.now;
    if (!n) return null;
    const half = wxH(), amount = half == null ? null : FX.wxAmount(n.mm, 'sw' + s.round + ':' + s.stage, half);
    const k = amount && n.mm > 0 ? amount.mid / n.mm : 1;
    return { n, half, amount, c: { water: n.water * k, rain: n.mm / 2.5 * k, track: n.track } };
  }
  const trackWetKey = water => (water > WET_W ? 'ap_wx_track_soaked' : water > WET_I ? 'ap_wx_track_wet' : water > 0.05 ? 'ap_wx_track_damp' : 'ap_wx_track_dry');
  // The compound the coming session calls for: the strategist's call, from the conditions at its start.
  function sessionCompound(s) {
    const dry = s.phase === 'qualifying' ? 'S' : 'M', f = s.forecast?.[s.stage];
    // a wet track is plain to see: the water on it decides, whoever is in the team
    const w = sessionWx(s);
    if (w) { const r = recommend(w.c); return r === 'I' || r === 'W' ? r : dry; }
    // no reading of the track: only the strategist, with a forecast, lets a likely rain move the team off dry tyres, and then to intermediates, never to full wets
    return stratOn() && f && wxH() != null && f.chance >= 0.6 ? 'I' : dry;
  }
  function suggestedSet(s) {
    const want = sessionCompound(s);
    const fresh = s.tyres.filter(t => t.compound === want && Math.max(...t.wear) < 0.98).sort((a, b) => avgWear(a) - avgWear(b));
    const pick = s.phase === 'race' || s.phase === 'qualifying' ? fresh[0] : fresh[fresh.length - 1] || fresh[0];
    if (pick) return pick;
    // Never swap dry for rain tyres (or the other way round) because the wanted compound is missing or the sets are worn:
    // the same kind of tyre comes first, the least worn of it; the other kind only when there is none at all.
    const wetKind = want === 'W' || want === 'I', kind = t => (t.compound === 'W' || t.compound === 'I') === wetKind;
    const same = s.tyres.filter(kind).sort((a, b) => (Math.max(...a.wear) >= 0.98) - (Math.max(...b.wear) >= 0.98) || avgWear(a) - avgWear(b));
    return same[0] || s.tyres.find(t => Math.max(...t.wear) < 0.98) || s.tyres[0];
  }
  // How much rain a session may bring, read at the meteorologist's level; a session further away is less certain still.
  function wxMmText(f, key, half) {
    if (!(f.mm > 0)) return _t('ap_wx_no_rain');
    const r = FX.wxAmount(f.mm, key, half + Math.min(30, (f.lead || 0) * 6));
    return _t('ap_wx_intensity', { n: r.exact ? r.lo.toFixed(1) : r.lo.toFixed(1) + '–' + r.hi.toFixed(1) });
  }
  function forecastHtml(s) {
    if (!s.forecast?.length) return '';
    const phases = ['fp1', 'fp2', 'fp3', 'qualifying', 'race'], half = wxH();
    if (half == null) return `<h3>${esc(_t('ap_weather_title'))}</h3><p class="ap-hint">${esc(_t('ap_wx_none'))}</p>`;
    const rg = (f, i) => FX.wxRange(Math.round(f.chance * 100), 'w' + s.round + ':' + i, half);
    const w = sessionWx(s), now = w ? `<p class="ap-wx-session"><b>${sky({ rain: w.n.mm / 2.5, cloud: 0.5 })} ${esc(_t('ap_wx_now_session', { phase: _t('ap_phase_' + phases[s.stage]) }))}:</b> ${esc(w.n.mm > 0.02 ? _t('ap_wx_raining') + (w.amount ? ' · ' + _t('ap_wx_intensity', { n: w.amount.exact ? w.amount.lo.toFixed(1) : w.amount.lo.toFixed(1) + '–' + w.amount.hi.toFixed(1) }) : '') : trackText(w.c))} · ${esc(_t('ap_asphalt'))} ${Math.round(w.n.track)}°</p>` : '';
    return `<h3>${esc(_t('ap_weather_title'))}</h3>${now}<div class="ap-forecast">${s.forecast.map((f, i) => `<div class="${i === s.stage ? 'current' : f.done ? 'done' : ''}">
        <small>${esc(_t('ap_phase_' + phases[i]))}</small><span>${chanceIcon(((rg(f, i).mid ?? rg(f, i).lo)) / 100)}</span><b>${esc(FX.wxText(Math.round(f.chance * 100), 'w' + s.round + ':' + i, half))}</b>${f.mm != null ? `<small class="ap-wx-mm">${esc(wxMmText(f, 'wm' + s.round + ':' + i, half))}</small>` : ''}<em>${f.air}° · ${esc(window.mvmOS?.dateTimePicker?.format(String(f.hour).padStart(2, '0') + ':00', { type: 'time' }) || '…')}</em>
        <i class="ap-trust" title="${esc(_t('ap_forecast_trust'))}" style="--t:${Math.max(0.2, 1 - f.lead * 0.2)}"></i></div>`).join('')}</div>
      <p class="ap-hint">${esc(_t('ap_forecast_hint'))}</p>`;
  }
  // The strategist's range of laps until a number (the real figure is somewhere inside it)
  const lapsSpan = (v, err) => (err < .02 ? String(Math.floor(v)) : Math.max(1, Math.floor(v * (1 - err))) + '–' + Math.max(1, Math.ceil(v * (1 + err))));
  // the race distance is public: shown in every session, with or without a strategist
  const raceLapsHtml = s => (s.race_laps ? `<p class="ap-race-laps">🏁 <b>${esc(_t('ap_race_laps_line', { n: s.race_laps }))}</b></p>` : '');
  // What one car's sessions showed about its tyres, and that car's race plan: each car wears its own sets.
  function tyreNotesHtml(s, slot) {
    const err = FX ? FX.tyreErr(lvl('strategist')) : null;
    if (err == null) return '';
    const n = slot.tyre_notes || {}, have = G.compounds.filter(c => n[c] && n[c].laps >= 2), tag = s.round + (slot.key || '');
    const rows = have.map(c => {
      const per = n[c].wear / n[c].laps, to = FX.lapsToCliff(n[c], CLIFF, err, 'tn' + tag + c);
      return `<div><i class="ap-dot" style="background:${ICON[c]}"></i><b>${esc(_t('ap_c_' + c))}</b><span>${(per * 100).toFixed(1)}% ${esc(_t('ap_per_lap'))}</span><span>≈ ${esc(err < .02 ? String(to.mid) : to.lo + '–' + to.hi)} ${esc(_t('ap_laps_to_cliff'))}</span><small>${esc(_t('ap_notes_from', { n: n[c].laps }))}</small></div>`;
    }).join('');
    let plan = '';
    if (s.race_laps) {
      const dry = have.some(c => c === 'S' || c === 'M' || c === 'H');
      const stints = dry ? FX.strategyPlan(n, s.race_laps, CLIFF, err) : null;
      plan = stints ? `<div class="ap-strategy">${stints.map(x => `<span><i class="ap-dot" style="background:${ICON[x.compound]}"></i>${esc(x.compound)}${x.laps}</span>`).join('')}</div><p class="ap-hint">${esc(_t('ap_strategy_hint', { n: s.race_laps, e: Math.round(err * 100) }))}</p>`
        : `<p class="ap-hint">${esc(_t(dry ? 'ap_strategy_none' : 'ap_strategy_need', { n: s.race_laps }))}</p>`;
    }
    return (rows ? `<h4>${esc(_t('ap_tyre_notes'))}</h4><div class="ap-tyre-notes">${rows}</div>` : '') + `<h4>${esc(_t('ap_strategy'))}</h4>` + plan;
  }
  // compact: the used sets and only one new set of each compound (the chosen one when it is new), as new sets are all alike
  function tyreSetsHtml(s, selected, attr, rec, compact, held = {}, locked = false) {
    return G.compounds.map(c => {
      let sets = s.tyres.filter(t => t.compound === c);
      if (compact) { const fresh = sets.filter(t => !t.runs && !t.wear.some(x => x > 0)), one = fresh.find(t => t.id === selected) || fresh.find(t => !held[t.id]) || fresh[0]; sets = sets.filter(t => !fresh.includes(t) || t === one || held[t.id]); }
      if (!sets.length) return '';
      return `<div class="ap-setrow"><span class="ap-setrow-h"><i class="ap-dot" style="background:${ICON[c]}"></i>${c === rec ? '★ ' : ''}${esc(_t('ap_c_' + c))}</span>${sets.map(t => {
        const w = avgWear(t), dead = Math.max(...t.wear) >= 0.98;
        return `<button class="ap-setchip${selected === t.id ? ' on' : ''}${t.runs ? ' used' : ''}${held[t.id] ? ' held' : ''}" ${attr}="${t.id}" ${dead || locked ? 'disabled' : ''} title="${esc(_t('ap_set_tip', { laps: t.laps, wear: Math.round(w * 100) }))}"><b>${esc(t.id)}</b><small>${held[t.id] ? '🚗' + held[t.id] : t.runs ? Math.round((1 - w) * 100) + '%' : esc(_t('ap_set_new'))}</small></button>`;
      }).join('')}</div>`;
    }).join('');
  }

  async function paintDivision(){
    if(!G)return;
    clearInterval(divisionTimer);divisionTimer=null;
    const host = $('#ap-division');
    let divisionUI = mods?.DIVISION;
    if (!divisionUI) {
      divisionUI = await import(asset('/apps/' + GAME_ID + '/division.js'));
      if (screen !== 'division' || host !== $('#ap-division')) return;
    }
    const s = G.division;
    if (!s) { render(host, ''); return; }
    const league = s.league, complete = s.raced;
    const opponentCount = { n: s.roster.length };
    const tabs = [
      ...(s.entered || complete ? [['weekend', 'ap_weekend']] : []),
      ...(s.entered && !complete ? [['setup', 'ap_cars_setup']] : []),
      ['calendar', 'ap_calendar'],
      ['standings', 'ap_team_standings'],
      ['drivers', 'ap_individual_standings'],
      ['field', 'ap_division_field', opponentCount],
      ...(league.results.length || league.hosting_results?.length || s.results.length ? [['history', 'ap_race_history']] : []),
    ];
    if (!tabs.some(([key]) => key === divisionTab)) divisionTab = tabs[0][0];
    const tab = divisionTab;
    prepareCareerDates();

    const phases = ['fp1', 'fp2', 'fp3', 'qualifying', 'race'];
    if (tyreWeekend !== league.friday + ':' + s.stage) {
      tyreWeekend = league.friday + ':' + s.stage;
      weekendSets.clear();
    }
    const activeSlot = s.slots.find(slot => slot.key === s.slot);
    const otherSlot = s.slots.find(slot => slot.key !== s.slot);
    for (const slot of s.slots) {
      const chosen = slot.tyres.find(tyre => tyre.id === weekendSets.get(slot.car_id));
      if (!chosen || Math.max(...chosen.wear) >= 0.98) {
        weekendSets.set(slot.car_id, suggestedSet({ ...s, tyres: slot.tyres })?.id);
      }
    }
    const hasDrivers = s.slots.length === 2 && s.slots.every(slot => slot.pilot_id);
    const raceReady = hasDrivers && s.slots.every(slot => slot.stage === s.stage);
    const locked = !!G.career.active_session || busy || divisionCarOpening;
    const can = leagueDayReady(s) && activeSlot && otherSlot && s.entered && !complete && !locked && !multi && raceReady;
    const teamCars = tab === 'setup' ? s.slots.map(slot => {
      const car = teamRoster().cars.find(entry => entry.id === slot.car_id);
      const phase = slot.stage < phases.length ? _t('ap_phase_' + phases[slot.stage]) : '—';
      const last = slot.stage > 0 && slot.stage < phases.length ? slot.times?.[phases[slot.stage - 1]] : null;
      return `<div class="ap-teamcar${slot === activeSlot ? ' on' : ''}"><button type="button" class="ap-teamcar-body" data-pick-car="${esc(slot.car_id)}" ${locked ? 'disabled' : ''}>
        <b>${esc(personName(slot, _t('ap_no_assigned_driver')))}</b><span>${esc(car ? carName(car) : _t('ap_car_number', { n: slot.number }))}${car ? ' · ' + esc(_t('ap_car_level', { n: Math.round(car.strength ?? car.level) })) : ''}</span>
        <small>${esc(_t('ap_next_session'))}: ${esc(phase)}${last != null ? ' · ' + esc(lapStr(last)) : ''}</small>
        <small>${esc(_t('ap_setup'))} ▸</small></button></div>`;
    }).join('') : '';
    const teamLabel=(name,mine)=>(mine?myLogo():teamLogoOf(name))+(name||(mine?_t('ap_your_team'):'—'));
    const countries = new Map([...s.roster.map(r => [r.id, r.country]), ...(s.slots || []).map(p => [p.key, p.country])]);
    const countryFlag = country => country && /^[A-Z]{2}$/.test(country)
      ? `<span title="${esc(new Intl.DisplayNames([window.mvmOS?.lang || 'en'],{type:'region'}).of(country))}">${String.fromCodePoint(...[...country].map(c=>c.charCodeAt(0)+127397))}</span> ` : '';

    // the standings open with the division the player is in; the others follow in their usual order
    const divisionsFirst = () => [...league.divisions.filter(d => d.level === league.division), ...league.divisions.filter(d => d.level !== league.division)];
    const driversOf = division => division.drivers ?? (division.level === league.division ? league.drivers : []);
    const driverTable = drivers => `<div class="ap-scroll"><table class="ap-table">
      <tr><th>#</th><th>${esc(_t('ap_tab_driver'))}</th><th>${esc(_t('ap_team_col'))}</th><th>${esc(_t('ap_season_points'))}</th><th>${esc(_t('ap_wins'))}</th></tr>
      ${drivers.map((driver, i) => {
        const mine = driver.owner === 'human';
        const country = driver.name_identity?.country || driver.country || countries.get(driver.id);
        return `<tr class="${mine ? 'best' : ''}"><td>${i + 1}</td><td>${countryFlag(country)}${esc(driver.name || _t('ap_you'))}</td>
          <td>${esc(teamLabel(driver.team, mine))}</td><td>${driver.points}</td><td>${driver.wins}</td></tr>`;
      }).join('')}</table></div>`;
    const opponentRows = () => {
      const currentDivision = league.divisions.find(division => division.level === league.division);
      const standings = new Map((currentDivision ? driversOf(currentDivision) : []).map(driver => [driver.id, driver]));
      return s.roster.map(driver => ({ ...driver, points: standings.get(driver.id)?.points ?? 0, wins: standings.get(driver.id)?.wins ?? 0 }))
        .sort((a, b) => b.points - a.points || b.wins - a.wins || a.name.localeCompare(b.name, window.mvmOS?.lang))
        .map(r => `<tr><td>${countryFlag(r.country)}${esc(r.name)}</td><td>${esc(teamLogoOf(r.team)+r.team)}</td><td>${r.points}</td><td>${r.overall}</td>
          <td>${Math.round(r.car)}</td><td>${r.pit != null ? r.pit.toFixed(1) + ' s' : '—'}</td>
          <td>${r.character ? esc(_t('ap_style_' + characterStyle(r.character))) : '—'}</td></tr>`).join('');
    };
    let content;
    switch (tab) {
      case 'calendar':
        content = `
      <div class="ap-card" data-league-schedule><h2>${esc(_t('ap_league_season',{n:league.season}))}${league.formation?' · '+esc(_t('ap_league_formation')):''}</h2>
        ${league.friday == null ? `<p class="ap-hint">${esc(_t('ap_league_calendar_pending'))}</p>` : `
          <p class="ap-hint">${esc(_t('ap_league_schedule'))}</p>
          <p>${esc(_t('ap_league_week',{n:league.week,date:careerDate(league.friday,'date')}))}</p>
          ${league.division==null?`<p class="ap-hint">${esc(_t('ap_league_waiting'))}</p>`:''}`}
        </div>${league.calendar.length?`<div class="ap-card"><h2>${esc(_t('ap_calendar'))}</h2><div class="ap-season-calendar">
          ${league.calendar.map((entry,i)=>`<div class="${i+1===league.round?'ready':i+1<league.round?'complete':''}"><b>${esc(_t('ap_round',{n:i+1}))}</b><span>${esc(trackName(entry.track))}</span><small>${esc(careerDate(entry.friday,'date'))}</small>
            ${entry.settled_cost != null ? `<b>${esc(_t('ap_weekend_paid',{cost:money(entry.settled_cost)}))}</b>` : entry.cost_estimate != null ? `<b>${esc(_t('ap_weekend_estimate',{cost:money(entry.cost_estimate)}))}</b>` : ''}</div>`).join('')}</div></div>`:''}
        `;
        break;
      case 'weekend':
        content = `
      ${multi ? `<p class="ap-warn">${esc(_t('ap_solo_only'))}</p>` : ''}
      <div class="ap-card"><h2>${esc(_t('ap_weekend'))} ${esc(_t('ap_round', { n: s.round }))} · ${esc(trackName(roundTrack(s)))}</h2>
        ${complete?`<p>${esc(_t('ap_hm_league_done'))}</p>`:''}
        <div class="ap-weekend-stages">${phases.map((p,i)=>`<div class="${!complete&&s.stage===i?'current':(complete||i<s.stage)?'done':''}">${(complete||i<s.stage)?'✓ ':''}${esc(_t('ap_phase_'+p))}</div>`).join('')}</div>
        ${weekendClock(league)}
        ${!complete?`<p class="ap-hint">${esc(_t('ap_team_cars_hint'))}</p>
          ${!raceReady?`<p class="ap-warn">${esc(_t(hasDrivers?'ap_race_both_cars':'ap_division_requirements'))}</p>`:''}
          <button class="ap-btn ap-go" data-weekend-start ${can?'':'disabled'}>${esc(_t('ap_start_phase',{phase:_t('ap_phase_'+s.phase)}))}</button>
          ${activeRunPanel()}
          <p class="ap-hint">${esc(_t('ap_weekend_pay_at_finish'))}</p>${teamEnergy(s)}
          <p class="ap-hint">${esc(_t(s.phase==='race'?'ap_race_rules':'ap_weekend_session_rule',{n:s.race_laps}))}</p>
          <p class="ap-hint">${esc(_t('ap_recovery_rule'))}</p>${forecastHtml(s)}`:''}
        ${s.grid.length?`<h3>${esc(_t('ap_starting_grid'))}</h3><div class="ap-scroll"><table class="ap-table">${s.grid.map((r,i)=>`<tr class="${isMine(r.id)?'best':''}"><td>${i+1}</td><td>${esc(personName(r))}${r.out&&r.q?` <small class="ap-q-out">Q${r.q}</small>`:''}</td><td>${lapStr(r.time)}</td></tr>`).join('')}</table></div>`:''}</div>
        `;
        break;
      case 'setup':
        content = `<div class="ap-card"><h2>${esc(_t('ap_team_cars'))}</h2>
          <p class="ap-hint">${esc(_t(s.locked_setup ? (s.phase === 'race' ? 'ap_parc_ferme_fuel' : 'ap_parc_ferme') : 'ap_weekend_setup_hint'))}</p>
          <div class="ap-teamcars">${teamCars}</div></div>
          <div class="ap-card"><h2>${esc(_t('ap_tyre_sets'))}</h2><p class="ap-hint">${esc(_t('ap_tyre_sets_hint'))}</p>${raceLapsHtml(s)}
            ${s.slots.map(slot => `<div data-tyre-car="${esc(slot.car_id)}"><h3>${esc(personName(slot, _t('ap_car_number', { n: slot.number })))}</h3>
              ${tyreSetsHtml(slot, weekendSets.get(slot.car_id), 'data-wset', sessionCompound(s), false, {}, locked)}${tyreNotesHtml(s, slot)}</div>`).join('')}</div>`;
        break;
      case 'standings':
        content = `
${divisionsFirst().map(div=>`<div class="ap-card">
        <h2>${esc(_t('ap_division',{n:div.level}))} · ${div.teams.length}/10</h2>
        <div class="ap-scroll"><table class="ap-table"><tr><th>#</th><th>${esc(_t('ap_team_col'))}</th><th>${esc(_t('ap_points'))}</th><th>${esc(_t('ap_wins'))}</th></tr>
          ${div.teams.map((team,i)=>`<tr class="${team.mine?'best':''}"><td>${i+1}</td><td>${esc(teamLabel(team.name,team.mine))}</td><td>${team.points}</td><td>${team.wins}</td></tr>`).join('')}</table></div></div>`).join('')}
        `;
        break;
      case 'drivers':
        content = divisionsFirst().map(division => {
          const drivers = driversOf(division);
          return `<div class="ap-card" data-driver-division="${division.level}">
            <h2>${esc(_t('ap_division', { n: division.level }))}</h2>
            ${drivers.length ? driverTable(drivers) : `<p class="ap-hint">${esc(_t('ap_no_ranked_drivers'))}</p>`}
          </div>`;
        }).join('');
        break;
      case 'field':
        content = `
      <div class="ap-card"><h2>${esc(_t('ap_division_field', opponentCount))}</h2><div class="ap-scroll"><table class="ap-table">
        <tr><th>${esc(_t('ap_tab_driver'))}</th><th>${esc(_t('ap_team_col'))}</th><th>${esc(_t('ap_season_points'))}</th>
          <th>${esc(_t('ap_overall'))}</th><th>${esc(_t('ap_car_level', { n: '' }))}</th><th>${esc(_t('ap_stop_short'))}</th><th>${esc(_t('ap_character'))}</th></tr>
        ${opponentRows()}</table></div></div>
        `;
        break;
      case 'history':
        content = `
      ${league.results.length?`<div class="ap-card"><h2>${esc(_t('ap_race_history'))}</h2>${league.results.slice().reverse().map(r=>`<details><summary>${esc(_t('ap_round',{n:r.week}))} · ${esc(trackName(r.track))}${r.simulated?' · '+esc(_t('ap_league_simulated')):''}</summary>
        <div class="ap-scroll"><table class="ap-table">${r.classification.map((c,i)=>`<tr class="${c.owner==='human'?'best':''}"><td>${c.position||i+1}</td><td>${esc(personName(c))}${c.fastest?divisionUI.fastestMarker(_t,lapStr(c.best_lap)):''}</td><td>${c.dnf?'DNF':lapStr(c.time)}</td><td>${c.points}</td></tr>`).join('')}</table></div>${divisionUI.weekendFinance(r.finance,_t,money)}${divisionUI.prizeBreakdown(r,_t,money)}${divisionUI.ticketsHtml(r.tickets,_t,money)}</details>`).join('')}</div>`:''}
      ${seasonHistoryHtml(league)}
      ${league.hosting_results?.length ? `<div class="ap-card"><h2>${esc(_t('ap_fin_hosting'))}</h2>${league.hosting_results.slice().reverse().map(r=>`<details><summary>${esc(_t('ap_round',{n:r.week}))} · ${esc(_t('ap_division',{n:r.division}))}</summary>${divisionUI.ticketsHtml(r.tickets,_t,money)}</details>`).join('')}</div>` : ''}
      ${s.results.length?`<div class="ap-card"><h2>${esc(_t('ap_race_history'))}</h2>${s.results.slice().reverse().map(r=>`<details><summary>${esc(_t('ap_round',{n:r.round}))} · ${r.points} ${esc(_t('ap_points'))} · ${money(r.prize)}</summary><div class="ap-scroll"><table class="ap-table">${r.classification.map(c=>`<tr class="${isMine(c.id)?'best':''}"><td>${c.position}</td><td>${esc(personName(c))}</td><td>${c.dnf?'DNF':lapStr(c.time)}</td><td>${c.points}</td></tr>`).join('')}</table></div></details>`).join('')}</div>`:''}
        `;
        break;
    }

    render(host, `${pageHeading('ap_divisions', 'championship', 'ap_paddock_division')}
      <div class="ap-subtabs" role="tablist" aria-label="${esc(_t('ap_divisions'))}" data-ui-scroll="division">
        ${tabs.map(([key, label, params]) => `<button type="button" role="tab" id="ap-division-tab-${key}" aria-controls="ap-division-panel"
          aria-selected="${tab === key}" tabindex="${tab === key ? 0 : -1}" class="${tab === key ? 'on' : ''}" data-division-tab="${key}">${esc(_t(label, params))}</button>`).join('')}
      </div>
      <div class="ap-garage ap-garage-one ap-season-page" id="ap-division-panel" role="tabpanel" aria-labelledby="ap-division-tab-${tab}" tabindex="0">
        <div class="ap-col">${content}</div>
      </div>`);

    const tablist = host.querySelector('[role="tablist"]');
    const selectTab = async (key, reveal = false) => {
      const visit = ++navigation;
      divisionTab = key;
      await paintDivision();
      if (visit !== navigation) return;
      const selected = host.querySelector(`[data-division-tab="${key}"]`);
      selected?.focus({ preventScroll: true });
      if (reveal) selected?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      host.scrollTop = 0;
    };
    tablist.querySelectorAll('[data-division-tab]').forEach(button => on(button, 'click', () => selectTab(button.dataset.divisionTab)));
    on(tablist, 'keydown', event => {
      const index = tabs.findIndex(([key]) => key === event.target.dataset.divisionTab);
      if (index < 0) return;
      const next = { ArrowLeft: (index + tabs.length - 1) % tabs.length, ArrowRight: (index + 1) % tabs.length, Home: 0, End: tabs.length - 1 }[event.key];
      if (next === undefined) return;
      event.preventDefault();
      selectTab(tabs[next][0], true);
    });
    bindResume(host);
    host.querySelectorAll('[data-wset]').forEach(button => on(button, 'click', () => {
      weekendSets.set(button.closest('[data-tyre-car]').dataset.tyreCar, button.dataset.wset);
      paintDivision();
    }));
    host.querySelectorAll('[data-pick-car]').forEach(button => on(button, 'click', async () => {
      if (divisionCarOpening) return;
      divisionCarOpening = true;
      const visit = ++navigation;
      host.querySelectorAll('[data-pick-car]').forEach(entry => entry.disabled = true);
      try {
        if (button.dataset.pickCar !== teamRoster().active_car) {
          const result = await openCar(button.dataset.pickCar);
          if (!result) return;
          setups = {};
          adopt(result.d);
          paintStatus();
        }
        if (visit === navigation && divisionTab === 'setup') await openSetup(roundTrack(G.division), 'division');
      } catch (_) {
        notifyGame(_t('ap_error'));
      } finally {
        divisionCarOpening = false;
        if (screen === 'division') paintDivision();
      }
    }));
    on(host.querySelector('[data-weekend-start]'), 'click', async event => {
      if (busy) return;
      busy = true;
      event.currentTarget.disabled = true;
      if (!await flushSetup()) { busy = false; paintDivision(); return; }
      curTrack = roundTrack(s);
      const tyreSet = weekendSets.get(activeSlot.car_id);
      const chosen = activeSlot.tyres.find(tyre => tyre.id === tyreSet);
      mp.send({ type: 'ap_run', kind: 'd5_' + s.phase, compound: chosen?.compound || 'M',
        tyre_set: tyreSet, tyre_set2: weekendSets.get(otherSlot.car_id), setup: setup(), track: curTrack });
    });
    startEnergyRefresh();
  }

  let hallPurchase = false;
  function hallView() {
    const h = G.training_hall, limit = h.limit;
    const now = h.server_time + Math.max(0, performance.now() - h.received_at) / 1000;
    const recovering = h.recoveries.filter(([ready]) => ready > now);
    const remaining = Math.max(0, limit - recovering.length);
    const [ready, duration] = recovering[Math.max(0, recovering.length - limit)] || [now, h.step];
    const wait = ready - now;
    const fill = Math.max(0, Math.min(1, 1 - wait / duration));
    const value = `${remaining} / ${limit}`;
    const text = wait ? _t('ap_hall_wait', { time: durationText(wait) }) : _t('ap_hall_full');
    return { limit, remaining, value, text, fill, cooldown: Math.max(0, h.recovery_upgrade_at - now) };
  }
  // The three days of a league weekend with a live countdown: what is open and how long it stays, or when it opens.
  const WEEKEND_ICONS = { practice: '🧪', qualifying: '⏱', race: '🏁' };
  function clockText(seconds) {
    const n = Math.max(0, Math.ceil(seconds)), days = Math.floor(n / 86400), r = n % 86400;
    const hms = Math.floor(r / 3600) + ':' + String(Math.floor(r % 3600 / 60)).padStart(2, '0') + ':' + String(r % 60).padStart(2, '0');
    return days ? _t('ap_wk_days', { n: days }) + ' ' + hms : hms;
  }
  function windowState(start, end, now) {
    if (now >= end) return { kind: 'closed', status: _t('ap_wk_closed'), time: '✓', fill: 100 };
    if (now >= start) return { kind: 'open', status: _t('ap_wk_ends_in'), time: clockText(end - now), fill: (end - now) / (end - start) * 100 };
    return { kind: 'soon', status: _t('ap_wk_starts_in'), time: clockText(start - now), fill: 0 };
  }
  function weekendClock(league) {
    const windows = league?.windows;
    if (!windows?.length || windows.some(w => w.start == null || w.end == null)) return '';
    const now = Date.now() / 1000;
    return `<section class="ap-weekend-clock" data-weekend-clock>${windows.map(w => {
      const st = windowState(w.start, w.end, now);
      const label = w.phase === 'practice' ? _t('ap_wk_practices') : _t('ap_phase_' + w.phase);
      return `<div class="ap-wk-row ${st.kind}" data-wk-start="${w.start}" data-wk-end="${w.end}">
        <span class="ap-hall-icon" aria-hidden="true">${WEEKEND_ICONS[w.phase] || '⏱'}</span>
        <span class="ap-wk-copy"><b>${esc(label)}</b><span data-wk-status>${esc(st.status)}</span></span>
        <strong data-wk-time>${esc(st.time)}</strong>
        <span class="ap-wk-bar" aria-hidden="true"><i style="--fill:${st.fill.toFixed(2)}%"></i></span></div>`;
    }).join('')}</section>`;
  }
  function updateWeekendClock() {
    if (!root?.isConnected) return;
    const now = Date.now() / 1000;
    root.querySelectorAll('[data-weekend-clock] .ap-wk-row').forEach(row => {
      const st = windowState(+row.dataset.wkStart, +row.dataset.wkEnd, now);
      row.className = 'ap-wk-row ' + st.kind;
      const status = row.querySelector('[data-wk-status]'), time = row.querySelector('[data-wk-time]');
      if (status.textContent !== st.status) status.textContent = st.status;
      if (time.textContent !== st.time) time.textContent = st.time;
      row.querySelector('.ap-wk-bar i').style.setProperty('--fill', st.fill.toFixed(2) + '%');
    });
  }
  function rechargeSlots(meter) {
    return Array.from({length:meter.limit},(_,i)=>i<meter.remaining?'<i class="available"></i>':i===meter.remaining?`<i class="filling" style="--fill:${(meter.fill*100).toFixed(1)}%"></i>`:'<i class="used"></i>').join('');
  }
  function trainingHall(detail = false) {
    const h = hallView();
    const stats = `<span class="ap-hall-main"><span class="ap-hall-icon" aria-hidden="true">⏱</span><span class="ap-hall-copy">${detail ? '' : `<b>${esc(_t('ap_hall_title'))}</b>`}<span data-hall-status>${esc(h.text)}</span></span><strong data-hall-count>${esc(h.value)}</strong>${detail ? '' : '<span aria-hidden="true">↗</span>'}</span>
      <span class="ap-hall-slots" style="--hall-capacity:${h.limit}" data-hall-slots aria-hidden="true">${rechargeSlots(h)}</span>`;
    return detail ? `<section class="ap-hall" data-training-hall aria-label="${esc(_t('ap_hall_title'))}">${stats}<p class="ap-hint">${esc(_t('ap_hall_rules'))}</p></section>`
      : `<button type="button" class="ap-hall ap-hall-link" data-training-hall data-open-hall>${stats}</button>`;
  }
  function hallQuote() {
    const h = G.training_hall;
    return [h.limit, h.capacity_price, h.recovery_level, h.recovery_price, h.discount, G.driver.budget].join('/');
  }
  function paintHall(message = '') {
    const host = $('#ap-hall'), h = G.training_hall;
    const card = (kind, icon, current, next) => {
      const price = h[kind + '_price'];
      return `<article class="ap-card ap-hall-upgrade"><div class="ap-hall-upgrade-head"><span class="ap-hall-icon" aria-hidden="true">${icon}</span><div><h2>${esc(_t('ap_hall_' + kind))}</h2><p>${esc(current)}</p></div></div>
        <p class="ap-hint">${esc(next)}</p>
        ${price == null ? '' : `<p class="ap-hint" data-hall-availability="${kind}" hidden></p>
        <button type="button" class="ap-btn" data-hall-buy="${kind}" disabled><span>${esc(_t('ap_hall_upgrade'))}</span><strong>${esc(money(price))}</strong></button>`}</article>`;
    };
    render(host, `<div class="ap-hall-page">
      ${pageHeading('ap_hall_title', 'training-hall')}
      ${trainingHall(true)}
      <div class="ap-hall-upgrades">
        ${card('capacity', '▦', _t('ap_hall_places', { n: h.limit, max: h.max_capacity }), _t(h.capacity_price == null ? 'ap_hall_capacity_max' : 'ap_hall_capacity_next', { n: h.limit + 1 }))}
        ${card('recovery', '⏱', _t('ap_hall_interval', { time: durationText(h.step), n: h.recovery_level + 1 }), _t('ap_hall_recovery_next', { time: durationText(h.next_step), n: h.recovery_level + 2 }))}
      </div>
      <div class="ap-hall-footer"><p class="ap-hint">${esc(_t(h.discount ? 'ap_hall_discount' : 'ap_hall_discount_hint', { n: h.discount }))}</p><button type="button" class="ap-btn ap-ghost" data-hall-staff>${esc(_t('ap_staff'))} ↗</button></div>
      <p class="ap-hall-feedback" role="status">${esc(message)}</p>
    </div>`);
    on(host.querySelector('[data-hall-staff]'), 'click', () => openStaff('pilots'));
    host.querySelectorAll('[data-hall-buy]').forEach(button => on(button, 'click', () => buyHallUpgrade(button.dataset.hallBuy)));
    updateTrainingHall();
  }
  async function buyHallUpgrade(kind) {
    if (hallPurchase) return;
    const h = G.training_hall, career = G.career.started, game = appNode;
    const price = h[kind + '_price'], level = kind === 'capacity' ? h.limit : h.recovery_level;
    if (!await confirmGame(_t('ap_hall_confirm', { upgrade: _t('ap_hall_' + kind), price: money(price) }))) return;
    if (appNode !== game || G?.career.started !== career) return;
    hallPurchase = true;
    updateTrainingHall();
    let message;
    try {
      const r = await api('/train/hall/upgrade', { kind, level, price, career });
      if (appNode !== game || G?.career.started !== career) return;
      if (r.d.training_hall) {
        G.training_hall = r.d.training_hall;
        G.driver = { ...G.driver, budget: r.d.budget };
        screenCache.delete('driver');
        screenCache.delete('team');
        paintStatus();
      }
      message = _t(r.ok ? 'ap_hall_upgraded' : ({hall_quote:'ap_hall_quote', hall_cooldown:'ap_hall_cooldown_error', budget:'ap_no_budget'})[r.d.error] || 'ap_error');
    } catch (_) {
      message = _t('ap_error');
    } finally {
      hallPurchase = false;
      if (screen === 'hall' && appNode === game && G?.career.started === career) {
        const host = $('#ap-hall'), top = host.scrollTop;
        paintHall(message);
        host.scrollTop = top;
        const nextButton = host.querySelector(`[data-hall-buy="${kind}"]:not(:disabled)`) || host.querySelector('[data-hall-staff]');
        nextButton?.focus({ preventScroll: true });
      }
    }
  }
  function syncTrainButtons() {
    if(!root)return;
    const ok=!!G.training_hall?.remaining&&!G.career.active_session;
    root.querySelectorAll('[data-g]').forEach(b=>b.disabled=!ok||G.driver.energy<G.costs.train_energy);
    root.querySelectorAll('[data-crew-train]').forEach(b=>{const m=Object.values(G.crew.cars).flatMap(c=>Object.values(c.members)).find(x=>x?.id===b.dataset.member);b.disabled=!ok||!m||m.energy<G.crew.train_energy;});
    root.querySelectorAll('[data-staff-train]').forEach(b=>{const m=Object.values(G.specialists.members).find(x=>x?.id===b.dataset.member);b.disabled=!ok||!m||m.energy<G.specialists.train_energy;});
  }
  function updateTrainingHall() {
    if(!G||!root?.isConnected)return;
    const h=hallView();
    const shortcut=$('#ap-hall-shortcut'), count=$('.ap-hall-chip-value',shortcut), value=`${h.remaining}/${h.limit}`;
    if(count.textContent!==value){
      count.textContent=value;
      shortcut.style.setProperty('--ready',`${h.remaining / h.limit * 100}%`);
      const label=`${_t('ap_hall_title')} · ${_t('ap_hall_status',{n:h.remaining,m:h.limit})}`;
      shortcut.title=label;
      shortcut.setAttribute('aria-label',label);
    }
    if (['team', 'driver', 'hall', 'setup'].includes(screen)) {
      const host = $('#ap-' + screen);
      host.querySelectorAll('[data-hall-count]').forEach(n => n.textContent = h.value);
      host.querySelectorAll('[data-hall-status]').forEach(n => n.textContent = h.text);
      host.querySelectorAll('[data-hall-slots]').forEach(n => {
        n.style.setProperty('--hall-capacity', h.limit);
        n.innerHTML = rechargeSlots(h);
      });
      host.querySelectorAll('[data-hall-buy]').forEach(b => {
        const kind = b.dataset.hallBuy, wait = kind === 'recovery' && h.cooldown;
        const price = G.training_hall[kind + '_price'];
        const status = host.querySelector(`[data-hall-availability="${kind}"]`);
        const reason = wait ? _t('ap_hall_cooldown', { time: durationText(wait) }) : price > G.driver.budget ? _t('ap_no_budget') : '';
        b.disabled = hallPurchase || !!reason || price == null;
        status.hidden = !reason;
        if (status.textContent !== reason) status.textContent = reason;
      });
    }
    if(G.training_hall&&G.training_hall.remaining!==h.remaining){G.training_hall.remaining=h.remaining;syncTrainButtons();}
  }
  // ── training ──
  // A top-layer dialog stays above the game's overlays, including in fullscreen.
  let gameDialog = null;
  function gameMessage(message, question = false) {
    if (gameDialog) return question ? Promise.resolve(false) : gameDialog.then(() => gameMessage(message));
    const host = root?.querySelector('.ap-app');
    if (!host?.isConnected) return Promise.resolve(false);
    let finish;
    const result = new Promise(resolve => { finish = resolve; });
    gameDialog = result;
    const previous = document.activeElement;
    const dialog = document.createElement('dialog');
    dialog.className = 'ap-message';
    dialog.setAttribute('aria-labelledby', 'ap-message-title');
    dialog.setAttribute('aria-describedby', 'ap-message-text');
    render(dialog, `<div class="ap-message-heading"><span aria-hidden="true">🏁</span><h2 id="ap-message-title">${esc(_t('ap_title'))}</h2></div><p id="ap-message-text">${esc(message)}</p><div class="ap-message-actions">${question ? `<button type="button" class="ap-btn ap-ghost" data-message-cancel>${esc(_t('ap_cancel'))}</button>` : ''}<button type="button" class="ap-btn" data-message-accept>${esc(_t(question ? 'ap_confirm' : 'ap_close'))}</button></div>`);
    host.append(dialog);
    let settled = false;
    const done = value => {
      if (settled) return;
      settled = true;
      observer.disconnect();
      dialog.close();
      dialog.remove();
      gameDialog = null;
      if (previous?.isConnected) previous.focus({ preventScroll: true });
      finish(value);
    };
    const observer = new MutationObserver(() => { if (!dialog.isConnected) done(false); });
    observer.observe(document.documentElement, { childList: true, subtree: true });
    dialog.querySelector('[data-message-accept]').onclick = () => done(true);
    on(dialog.querySelector('[data-message-cancel]'), 'click', () => done(false));
    on(dialog, 'cancel', e => { e.preventDefault(); done(false); });
    on(dialog, 'close', () => done(false));
    dialog.showModal();
    dialog.querySelector(question ? '[data-message-cancel]' : '[data-message-accept]').focus();
    return result;
  }
  const confirmGame = message => gameMessage(message, true);
  const notifyGame = message => gameMessage(message);

  function modal(html) { const m = $('#ap-modal'); m.hidden = !html; render(m, html || ''); return m; }
  async function startTraining(game, member) {
    if (trainingStarting || !$('#ap-modal')?.hidden) return;
    trainingStarting = true;
    let r;
    try { r = await api('/train/start', member ? { game, member } : { game }); }
    finally { trainingStarting = false; }
    if (!r.ok) { notifyGame(careerError(r.d.error)); return; }
    G.driver = r.d.driver; G.crew=r.d.crew;if(r.d.specialists)G.specialists=r.d.specialists;G.training_hall=r.d.training_hall;if(r.d.training_refs)G.training_refs=r.d.training_refs;paintStatus();
    const staffGame = game.startsWith('staff_'), tid = r.d.tid, mechanic = member && !staffGame ? G.crew.trainings[game].game : game;
    const m = modal(`<div class="ap-dlg"><div class="ap-bar"><h2>${GAMEICON[game] || ''} ${esc(_t('ap_tr_' + game))}</h2><button class="ap-btn ap-sm ap-ghost" id="ap-tg-x">✕</button></div>
      <p class="ap-hint">${esc(_t('ap_trd_' + game))}</p><div id="ap-tg" class="ap-tg"></div></div>`);
    const trainingBox = $('#ap-tg', m);
    let h = null, finished = false;
    const close = () => { if (h) h.destroy(); modal(''); if (member) load2().then(() => { if (screen === 'driver') paintDriver(); }); else paintDriver(); };
    on($('#ap-tg-x', m), 'click', async () => { if (finished || await confirmGame(_t('ap_tg_quit'))) close(); });
    const T = await import(asset('/apps/' + GAME_ID + (staffGame ? '/staff-train.js' : member ? '/crew-train.js' : '/pilot-train.js')));
    if (!trainingBox.isConnected) return;
    h = T.run(mechanic, trainingBox, _t, async raw => {
      if (finished) return;
      finished = true;
      const blockedKeys = new Set(trainingKeys);
      if (h) h.destroy();
      const f = await api('/train/finish', { tid, result: raw });
      if (f.ok) { G.training_hall=f.d.training_hall;G.driver = f.d.driver; if (member) { G.crew = f.d.crew; if (f.d.specialists) G.specialists = f.d.specialists; } else { G.training_levels = f.d.training_levels; G.training_refs = f.d.training_refs || G.training_refs; lastGains = null; lastPotential = f.d.gains; } paintStatus(); }
      const pct = f.ok ? Math.round(f.d.percent) : 0;
      const fatigue=game==='fitness'&&raw.buckets?Math.round(Math.max(0,1-(raw.buckets[4]+raw.buckets[5])/Math.max(1,raw.buckets[0]+raw.buckets[1]))*100):null;
      const gains = f.ok ? Object.entries(f.d.gains).map(([k, v]) => `<li>${esc(_t('ap_k_' + k))} <b class="${v < 0 ? 'neg' : ''}">${v > 0 ? '+' : ''}${v.toFixed(2)}</b></li>`).join('') : '';
      const lost = f.ok && Object.values(f.d.gains).some(v => v < 0);
      const raised = f.ok && !member && f.d.potential && Object.values(f.d.gains).some(v => v > 0);
      if (!trainingBox.isConnected) return;
      render(trainingBox, `<div class="ap-result" tabindex="-1"><div class="ap-score">${pct > 0 ? '+' : ''}${pct}%</div><div class="ap-hint">${esc(_t('ap_tg_step'))}</div>${member || !f.ok ? '' : `<p class="ap-hint">${esc(_t('ap_tg_measured'))}: <b>${esc(trainVal(game, f.d.measured))}</b> · </p>`}
        ${f.ok && f.d.coach ? `<p class="ap-hint">${esc(_t('ap_tg_coach', { n: f.d.coach }))}</p>` : ''}${fatigue!==null?`<p class="ap-hint">${esc(_t('ap_endurance_drop',{n:fatigue}))}</p>`:''}${lost ? `<div class="ap-warn">${esc(_t('ap_tg_loss'))}</div>` : ''}${raised ? `<p class="ap-hint">${esc(_t('ap_tg_potential'))}</p>` : ''}
        <ul>${gains || `<li>${esc(_t('ap_tg_nogain'))}</li>`}</ul>
        <button class="ap-btn" id="ap-tg-ok">${esc(_t('ap_close'))}</button> <button class="ap-btn ap-ghost" id="ap-tg-again" ${(staffGame ? Object.values(G.specialists.members).some(x => x && x.id === member && x.energy >= G.specialists.train_energy) : member ? (G.crew.cars && Object.values(G.crew.cars).some(c => Object.values(c.members).some(x => x && x.id === member && x.energy >= G.crew.train_energy))) : G.driver.energy >= G.costs.train_energy) && !G.career.active_session && G.training_hall?.remaining ? '' : 'disabled'}>${esc(_t('ap_again'))}</button></div>`);
      const result = $('.ap-result', m);
      // A key held during play must be released before it can activate a result button.
      const guardKey = e => {
        if (!activationKey(e)) return;
        if (e.type === 'keydown' && !e.repeat) blockedKeys.delete(e.code);
        const blocked = blockedKeys.has(e.code) || (e.type === 'keydown' && e.repeat);
        if (e.type === 'keyup') blockedKeys.delete(e.code);
        if (blocked) { e.preventDefault(); e.stopImmediatePropagation(); }
      };
      on(result, 'keydown', guardKey, true);
      on(result, 'keyup', guardKey, true);
      result.focus({preventScroll:true});
      on($('#ap-tg-ok', m), 'click', close);
      on($('#ap-tg-again', m), 'click', () => { modal(''); startTraining(game, member); });
    }, { difficulty: r.d.difficulty, settings: r.d.settings });
    const canvas = $('canvas', m);
    if (canvas) { canvas.tabIndex = 0; canvas.focus({preventScroll:true}); }
  }

  async function paintFinances(initialTab) {
    const host=$('#ap-finance');
    if (!host.hasChildNodes()) render(host, `<div class="ap-empty">${esc(_t('ap_preparing'))}</div>`);
    const mod=await import(asset('/apps/' + GAME_ID + '/finance.js'));
    if(screen!=='finance')return;
    await mod.paint(host,{t:_t,esc,money,api,asset,initialTab,confirm:confirmGame,heading:()=>pageHeading('ap_finances', 'finances'),
      updateBalance:balance=>{G.driver.budget=balance;paintStatus();}});
  }

  // ── statistics ──
  async function paintStats() {
    const host = $('#ap-stats');
    if (!G) return;
    if (!host.hasChildNodes()) render(host, `<div class="ap-empty">…</div>`);
    const r = await api('/runs?track=' + encodeURIComponent(curTrack));
    if (!r.ok) { render(host, `<div class="ap-empty">${esc(_t('ap_error'))}</div>`); return; }
    history = r.d.runs; histTrack = curTrack; const b = r.d.bests; tinfo().bests = b;
    const secCells = [0, 1, 2].map(i => {
      const mine = b.sectors && b.sectors[i], rec = b.record_sectors && b.record_sectors[i];
      const cls = mine != null && rec != null && mine <= rec + 0.0005 ? 'purple' : 'green';
      return `<div class="ap-sectile ${mine == null ? '' : cls}"><small>S${i + 1}</small><b>${secStr(mine)}</b><em>${esc(_t('ap_record_s'))} ${secStr(rec)}</em></div>`;
    }).join('');
    const rows = history.map(x => `<button type="button" data-run="${x.id}" class="ap-session-record ap-record-open">${sessionCardHtml(x)}<span class="ap-record-more" aria-hidden="true">↗</span></button>`).join('');
    render(host, `${pageHeading('ap_tab_stats', 'statistics')}<div class="ap-statspg">
      <div class="ap-card"><div class="ap-bar"><h2>${esc(trackName(curTrack))}</h2></div>
        <div class="ap-cond ap-cond4"><div><span>${esc(_t('ap_your_best'))}</span><b>${lapStr(b.best)}</b></div><div><span>${esc(_t('ap_theoretical'))}</span><b>${lapStr(b.theoretical)}</b></div>
          <div><span>${esc(_t('ap_track_record'))}</span><b>${lapStr(b.record)}</b></div><div><span>${esc(_t('ap_runs_n'))}</span><b>${b.runs || 0} · 🏁 ${b.races || 0}</b></div></div>
        <h3>${esc(_t('ap_best_sectors'))}</h3><div class="ap-sectiles">${secCells}</div></div>
      <div class="ap-card"><h3>${esc(_t('ap_all_runs'))}</h3>${rows ? `<div class="ap-session-records ap-record-grid">${rows}</div>` : `<div class="ap-hint">${esc(_t('ap_no_runs'))}</div>`}</div>
      <div id="ap-rundetail" data-ui-preserve></div></div>`);
    host.querySelectorAll('[data-run]').forEach(tr => on(tr, 'click', () => showRun(+tr.dataset.run)));
  }

  async function showRun(id) {
    const box = $('#ap-rundetail');
    const r = await api('/run/' + id);
    if (!r.ok) return;
    const x = r.d, bs = tinfo().bests || {}, recS = bs.record_sectors || [];
    const divisionUI = x.tickets || x.weekend?.classification?.length
      ? await import(asset('/apps/' + GAME_ID + '/division.js')) : null;
    if (!box?.isConnected) return;
    const best = [0, 1, 2].map(i => Math.min(...x.laps_log.filter(l => l.valid && l['s' + (i + 1)] != null).map(l => l['s' + (i + 1)]).concat([1e9])));
    const rows = x.laps_log.map(l => {
      const cells = [1, 2, 3].map(n => {
        const v = l['s' + n]; if (v == null) return '<td>–</td>';
        const cls = !l.valid || l.pit ? '' : (recS[n - 1] != null && v <= recS[n - 1] + 0.0005 ? 'purple' : v <= best[n - 1] + 0.0005 ? 'green' : 'yellow');
        return `<td class="ap-sc ${cls}">${secStr(v)}</td>`;
      }).join('');
      return `<tr class="${l.valid ? '' : 'inv'}"><td>${l.n}</td><td>${lapStr(l.lap_time)}${l.pen ? ` <small>+${l.pen}s</small>` : ''}${l.pit ? ' 🅿' : ''}</td>${cells}</tr>`;
    }).join('');
    render(box, `<div class="ap-card"><div class="ap-bar"><h3>${x.weekend?esc(_t('ap_round',{n:x.weekend.round}))+' · '+esc(_t('ap_phase_'+x.weekend.phase)):x.kind==='qualifying' ? '⏱' : x.kind === 'race' ? '🏁' : '🧪'} ${esc(dateStr(x.at))}</h3><button class="ap-btn ap-sm ap-ghost" id="ap-rd-x">✕</button></div>
      <div class="ap-chips ap-chips-l">${setupChips(x.setup)} ${x.final_setup && JSON.stringify(x.final_setup) !== JSON.stringify(x.setup) ? '→ ' + setupChips(x.final_setup) : ''}</div>
      <table class="ap-table"><tr><th>#</th><th>${esc(_t('ap_time_h'))}</th><th>S1</th><th>S2</th><th>S3</th></tr>${rows}</table>
      ${x.weekend?.classification?.length ? divisionUI.classificationHtml(x.weekend.classification,_t,lapStr,personName) : ''}
      ${x.tickets ? divisionUI.ticketsHtml(x.tickets,_t,money) : ''}
      ${x.kind === 'race' && x.position ? `<div class="ap-hint">${esc(_t('ap_position', { n: x.position, m: 11 }))} · ${lapStr(x.race_time)} · ${money(x.prize)}</div>` : ''}</div>`);
    on($('#ap-rd-x'), 'click', () => { render(box, ''); });
    box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  // ── sending the car out ──
  async function sendOut() {
    if (busy || pending || practiceStarts()?.remaining === 0) return;
    const ids = markedIds(), team = teamRoster();
    if (!ids.length) return;
    ensureCarSets(G.warehouse.tyres.filter(t => Math.max(...t.wear) < .98), recShown(cond(cfg.hour)));   // no worn-out set and no set on two cars
    busy = true; $('#ap-send').disabled = true;
    if (!await flushSetup()) { busy = false; paintSession(); return; }
    // the open car leads; with only another car ticked, that car is opened first
    const leadId = ids.includes(team.active_car) ? team.active_car : ids[0], otherId = ids.find(id => id !== leadId) || null;
    const leadSetup = { ...carSetupOf(leadId) }, otherSetup = otherId ? { ...carSetupOf(otherId) } : null, sets = { ...carSets };
    if (leadId !== team.active_car) {
      const r = await openCar(leadId);
      if (!r) { busy = false; paintSession(); return; }
      setups = {}; adopt(r.d); paintStatus();
    }
    setups[curTrack] = leadSetup;
    queueSetupSave(curTrack, leadSetup);
    if (!await flushSetup()) { busy = false; paintSession(); return; }
    cleanCarDrivers();
    mp.send({ type: 'ap_run', kind: 'practice', compound: G.warehouse.tyres.find(t => t.id === sets[leadId])?.compound, tyre_set: sets[leadId], setup: leadSetup, track: curTrack,
      ...(carDrivers[leadId] ? { driver: carDrivers[leadId] } : {}),
      ...(otherId ? { both: true, tyre_set2: sets[otherId], setup2: otherSetup, ...(carDrivers[otherId] ? { driver2: carDrivers[otherId] } : {}) } : {}) });
  }

  async function onGo(msg) {
    sndStop();scStop();
    if(divisionPlayback){divisionPlayback.destroy();divisionPlayback=null;}
    if(msg.kind==='d5_race'||msg.kind==='academy_race'){
      const kart=msg.kind==='academy_race';
      if(view){view.destroy();view=null;}run=null;sndStop();scStop();pb.playing=false;
      pending=msg;busy=true;if(msg.driver)G.driver=msg.driver;G.career.active_session={id:msg.session,kind:msg.kind};paintStatus();
      go('track');const host=$('#ap-track');render(host, `<div class="ap-load">${esc(_t('ap_preparing'))}</div>`);
      try{
        const M=await loadMods();track=useTrack(msg.track);if(!track)throw new Error('track');
        divisionPlayback=M.DIVISION.playRace({host,M,track,payload:{...msg,my_logo:G.team?.team_logo||'🦅',team_logos:G.team_logos||{},site:siteOf(msg.track),tyre_cost:G.tyre_cost,spares:G.warehouse.parts,wx_half:wxH(),tyre_err:FX.tyreErr(lvl('strategist')),tyre_notes:kart?{}:Object.fromEntries((G.division?.slots||[]).map(x=>[x.key,x.tyre_notes||{}])),tyre_cliff:CLIFF},t:_t,money,time:lapStr,personName,shortName,recordDates,recordTrackName:trackName(msg.track),RaceModel:M.RACE.Race,sound:{factory:M.AUDIO.createEngineAudio,context:audioContext,mode:sndMode,changed:setSoundMode},
          confirmRetire:()=>confirmGame(_t('ap_pit_retire_confirm')),
          sendRetire:async command=>(await api('/race/retire',{session:msg.session, ...command})).ok,
          sendMode:command=>new Promise(resolve=>{modeAck=resolve;send({type:'ap_mode',mode:command.mode,at:command.t,car:command.car||'player'});}),
          sendPit:command=>new Promise(resolve=>{pitAck=resolve;send({type:'ap_pit',compound:command.compound,set:command.set,at:command.t,wing:command.wing===true,wing_unit:command.wing_unit,service:command.service,pass:command.pass===true,cancel:command.cancel===true,car:command.car||'player'});}),
          saveProgress:kart?null:value=>send({type:'ap_progress',session:msg.session,progress:{t:value,pbt:value,armed:false,inputs:[]}}),
          onFinish:async report=>{
            if(!kart){send({type:'ap_result',session:msg.session,...report});return;}
            const finish=async()=>{
              try {
                let r;
                do {
                  r=await api('/academy/race/finish',{session:msg.session,race_result:report.race_result});
                  if(!r.ok)throw Error(r.d.error);
                  if(r.d.pending)await new Promise(resolve=>setTimeout(resolve,2000));
                } while(r.d.pending && divisionPlayback?.session===msg.session);
                if(r.d.pending||divisionPlayback?.session!==msg.session)return;
                busy=false;divisionPlayback.showResult(r.d);await load2();
              } catch(e) {
                if(divisionPlayback?.session!==msg.session)return;
                const button=document.createElement('button');button.className='ap-btn ap-kart-retry';button.textContent=_t('ap_kart_retry');
                button.onclick=()=>{button.remove();finish();};host.querySelector('.ap-ctl')?.appendChild(button);
              }
            };
            await finish();
          },
          onGarage:()=>{divisionPlayback.destroy();divisionPlayback=null;render(host, '');if(kart)openStaff('academy');else go('division');}});
        divisionPlayback.session=msg.session;pending=null;
      }catch(e){console.error(e);pending=null;busy=false;render(host, `<div class="ap-empty">${esc(_t('ap_no_webgl'))}</div>`);}
      return;
    }
    if(msg.locked_setup&&G.division)G.division.locked_setup={...msg.setup};
    pending = msg; myCol = msg.col || 0;
    G.driver = msg.driver; G.career.active_session={id:msg.session,kind:msg.kind};paintStatus();
    go('track');
    const host = $('#ap-track');
    render(host, `<div class="ap-load"><div class="ap-load-t">${esc(_t('ap_preparing'))}</div><div class="ap-bar2"><i style="width:60%"></i></div></div>`);
    let M;
    try { M = await loadMods(); } catch (e) { console.error(e); render(host, `<div class="ap-empty">${esc(_t('ap_no_webgl'))}</div>`); pending = null; busy = false; return; }
    const SIM = M.SIM;
    track = useTrack(msg.track);
    if (!track) { render(host, `<div class="ap-empty">${esc(_t('ap_error'))}</div>`); pending = null; busy = false; return; }
    const mk = m => new SIM.Run({ track, setup: m.setup, skills: m.skills, forecast: msg.forecast, startHour: msg.hour_frac ?? msg.hour, laps: msg.laps, compound: m.compound,
      seed: m.seed, mods: m.mods || null, character:m.character, tyreSet: m.tyre_set || null, energy:m.start_energy??100, energyCost:msg.energy??0, race: false, lockedSetup:!!msg.locked_setup, duration: msg.duration, parts: m.parts, fail: m.fail, crash: m.crash, lazy: true, ersVersion: msg.ers_version });
    const mates = [{ key: msg.key || (msg.other?.key === 'player' ? 'player2' : 'player'), name: msg.driver?.name || G.driver.name, msg, saved: msg.progress && msg.progress.inputs ? msg.progress : null }];
    if (msg.other) mates.push({ key: msg.other.key, name: msg.other.name, msg: { ...msg, ...msg.other, sectors: msg.kind === 'practice' ? msg.sectors : { ...msg.sectors, personal: [null, null, null] } }, saved: msg.progress?.cars?.[msg.other.key] || null });
    const bar = host.querySelector('.ap-bar2 i');
    for (const m of mates) m.run = mk(m.msg);
    runGroup = new SIM.RunGroup(mates.map(m => m.run));
    // in qualifying the two cars never meet on the track, like the rivals; only the selected one is shown
    runGroup.isolated = qualSession = msg.kind === 'qualifying' || msg.weekend?.phase === 'qualifying';
    const ko = msg.weekend?.knockout && msg.timing_field?.length ? msg.weekend.knockout : null;
    koState = ko ? { ko, field: msg.timing_field, zero: mates[0].run.lightsOut, decided: [], told: 0 } : null;
    if (koState) runGroup.afterStep = () => mods.TIMING.knockoutStep(koState, mates);
    if (mates.some(m => m.saved)) {
      runGroup.restoreBegin(mates.map(m => m.saved));
      while (!runGroup.restoreStep(14)) {
        const until = Math.max(1, ...mates.map(m => m.saved?.t || 0));
        if (bar) bar.style.width = Math.min(98, 10 + 88 * mates[0].run.t / until) + '%';
        await new Promise(r => setTimeout(r, 0));
      }
    } else runGroup.advance(40, LEAD);
    cars = mates.map(m => ({ key: m.key, name: m.name, msg: m.msg, run: m.run, secColors: {},
      sec: { personal: (m.msg.sectors.personal || [null, null, null]).slice(), record: (m.msg.sectors.record || [null, null, null]).slice(), run: [null, null, null], shown: 0 }, savedInputs: m.run.inputs.length }));
    carIdx = 0; run = cars[0].run; secColors = cars[0].secColors; sec = cars[0].sec;
    const saved = mates[0].saved;
    const active = cars.filter(c => !c.run.done);
    const recorded = (active.length ? active : cars).map(c => availOf(c.run));
    const playable = active.length ? Math.min(...recorded) : Math.max(...recorded);
    pb = { t: saved ? Math.min(saved.pbt || 0, playable) : 0, speed: 1, playing: true, sent: false, skip: false, msg, lightsOut: run.lightsOut, wxAt: 0 };
    saveAt = 0; savedInputs = cars.reduce((n, c) => n + c.run.inputs.length, 0);
    pitModal = false; tyreWait = false; summary = null;
    buildTrackScreen();
    pending = null;
  }

  // ── league qualifying: Q1, Q2, Q3 ──
  // The timed laps of the team's cars, in session seconds, as far as `time` (absolute).
  const teamKoLaps = (r, time) => mods.TIMING.knockoutTeamLaps(r, time, koState.zero);
  const fieldKoLaps = (b, elapsed) => mods.TIMING.knockoutFieldLaps(b, elapsed);
  const koField = () => {
    const field = pb.msg?.timing_field;
    return koState && field ? mods.TIMING.knockoutField(field, koState.ko, koState.decided, Math.max(0, pb.t - pb.lightsOut)) : field;
  };
  // Each part starts from nothing: the records of the part are made by the laps begun in it, not by the part before.
  function partFrom() {
    if (!koState) return -Infinity;
    const p = mods.TIMING.knockoutPart(koState.ko, koState.decided, Math.max(0, pb.t - pb.lightsOut));
    return p.known ? pb.lightsOut + koState.ko.cuts[p.known - 1] : -Infinity;
  }
  const lapInPart = (start, from) => !(start < from - 1e-6);
  function recordField() {
    const field = koField(), from = partFrom();
    return !field || from === -Infinity ? field : field.map(r => ({ ...r, laps: r.laps.filter(l => lapInPart((l.start ?? l.at - l.time) + pb.lightsOut, from)) }));
  }
  // between two parts the cars stand in the boxes and the clock waits for the first car to be released
  const partBreak = () => !!koState && mods.TIMING.partBreak(koState, cars.map(c => ({ key: c.key, run: c.run })));
  // the clock of the session: in a qualifying in parts, the time left in the part that is being driven
  function sessionClock(t) {
    const elapsed = Math.max(0, t - pb.lightsOut);
    // a car that is not on a timed lap does not wait for the end of the part: it is back in the box
    const timedLap = end => !!run && !run.done && run.timedLapBefore(pb.lightsOut + end);
    if (koState) {
      const p = mods.TIMING.knockoutPart(koState.ko, koState.decided, elapsed), end = p.until ?? pb.msg.duration, left = Math.max(0, end - elapsed);
      if (partBreak()) return 'Q' + p.part + ' · ' + _t('ap_q_break');
      return 'Q' + p.part + ' · ' + (left > 0 ? _t('ap_time_left', { time: fmtClock(left) }) : timedLap(end) ? _t('ap_finish_current_lap') : _t('ap_q_back_to_box'));
    }
    const remaining = pb.msg.duration == null ? null : Math.max(0, pb.msg.duration - elapsed);
    return remaining == null ? '' : remaining > 0 ? _t('ap_time_left', { time: fmtClock(remaining) }) : timedLap(pb.msg.duration) ? _t('ap_finish_current_lap') : _t('ap_q_back_to_box');
  }
  // When the replay reaches a cut: the team's cars that are out are said on the radio.
  function knockoutNews() {
    if (!koState || !radio) return;
    const elapsed = Math.max(0, pb.t - pb.lightsOut);
    while (koState.told < koState.decided.length && koState.decided[koState.told].at <= elapsed) {
      const d = koState.decided[koState.told++];
      for (const c of cars) if (d.out.includes(c.key)) {
        radioMsgs.unshift({ id: ++radioId, tone: 'bad', fresh: true, lap: fmtClock(d.at),
          text: _t('ap_q_knocked_car', { name: personName(c), n: koState.told, pos: d.places[c.key] }) });
      }
      radioMsgs.length = Math.min(radioMsgs.length, RADIO_KEEP); paintRadio(); if (radioMode !== 'open') radioShow('peek');
    }
  }

  // ── the track view ──
  function sessionRecordEntries() {
    const from = partFrom();
    const entries = cars.map(car => ({
      id: car.key,
      name: personName(car),
      best: car.run.laps.reduce((best, lap) => lap.valid && !lap.out && !lap.pit && !lap.pen && lapInPart(lap.t0, from) &&
        lap.t0 + lap.time <= pb.t + 1e-6 ? Math.min(best ?? Infinity, lap.time) : best, null),
      last: (lap => lap && { time: lap.time, valid: lap.valid && !lap.pit && !lap.pen })(car.run.laps.findLast(lap => !lap.out && lap.t0 + lap.time <= pb.t + 1e-6)),
    }));
    const elapsed = pb.t - pb.lightsOut;
    for (const rival of recordField() || []) {
      const best = rival.laps.reduce((time, lap) => lap.valid && lap.at <= elapsed + 1e-6
        ? Math.min(time ?? Infinity, lap.time) : time, null);
      const last = rival.laps.filter(lap => lap.at <= elapsed + 1e-6).reduce((x, lap) => !x || lap.at > x.at ? lap : x, null);
      entries.push({ id: rival.id, name: personName(rival), best, last: last && { time: last.time, valid: last.valid !== false } });
    }
    if (multi && pb.msg.track !== 'own') {
      for (const row of board) {
        const peer = peers[row.pid];
        if (row.pid !== pb.msg.pid && row.running && peer?.track === pb.msg.track && peer.pilot) {
          entries.push({ id: row.pid, name: personName(displayNames({ pilot: { ...peer.pilot } }).pilot),
            best: peer.best, record: peer.pilot.record });
        }
      }
    }
    return entries;
  }

  function paintTrack() {
    const host = $('#ap-track');
    if(divisionPlayback)return;
    if (run && !summary && !host.querySelector('.ap-view')) buildTrackScreen();
    else if (!run) host.innerHTML = `<div class="ap-empty">${esc(_t('ap_no_run'))}</div>`;
    if (view) view.resize();
  }

  function isPracticeSession(msg) {
    return msg.kind === 'practice' || /^fp[123]$/.test(msg.weekend?.phase);
  }
  // A practice without a field (a private one) judges the sectors against the car alone. A league practice has the
  // whole field, so its sector colours are shared exactly as in qualifying: one purple per sector in the session.
  function soloSession(msg) {
    return isPracticeSession(msg) && !(msg?.timing_field?.length);
  }

  function buildTrackScreen() {
    const host = $('#ap-track'), M = mods;
    host.innerHTML = `
      <div class="ap-view">
        <div class="ap-3d" id="ap-3d"></div>
        <div class="ap-hud">
          <div class="ap-tower"><div class="ap-tower-head"><b>${esc(_t('ap_classification'))}</b><span>${esc(_t('ap_best'))}</span></div><div id="h-own-position" class="ap-own-position" hidden></div><div id="h-order"></div></div>
          <div class="ap-hud-l">
            <div class="ap-speed"><b id="h-speed">0</b><small>km/h</small><span id="h-gear">N</span></div>
            ${M.DIVISION.drivingMetersHtml(_t)}
            <div class="ap-tyres" id="h-tyres"></div>
          </div>
          <div class="ap-hud-t"><div id="h-lap" class="ap-laptxt"></div><div id="h-session-clock" class="ap-session-clock"></div><div id="h-time" class="ap-laptime">0:00.000</div>
            <div class="ap-sectors" id="h-secs"><div id="hs0"><small>S1</small><b>–</b><em></em></div><div id="hs1"><small>S2</small><b>–</b><em></em></div><div id="hs2"><small>S3</small><b>–</b><em></em></div></div>
            ${isPracticeSession(pb.msg) ? '' : '<div id="h-last" class="ap-hint"></div>'}</div>
          <div class="ap-hud-r"><canvas id="h-map" width="170" height="120"></canvas>${M.DIVISION.trackRecordButton(_t, lapStr, pb.msg.track_records?.time)}
            <div class="ap-gauges"><div title="${esc(_t('ap_hud_fuel'))}">⛽ <b id="h-fuel"></b></div><div title="${esc(_t('ap_hud_ers'))}"><b id="h-ers"></b></div><div id="h-wx"></div></div></div>
          <div class="ap-lights" id="h-lights" hidden></div>
          <div class="ap-banner" id="h-banner" hidden></div>
          <div class="ap-goals" id="h-goals" aria-live="polite"></div>
          <div id="h-active-rivals" class="ap-active-rivals"></div><div id="h-names"></div>
          <div class="ap-radio shut" id="h-radio"><button type="button" class="ap-radio-head" id="h-radio-head" aria-expanded="false" aria-label="${esc(_t('ap_radio'))}"><span><span class="ap-radio-ic">🎙️</span><span class="ap-radio-tt"> ${esc(_t('ap_radio'))}</span></span><i aria-hidden="true">▾</i></button><div class="ap-radio-list" id="h-radio-list" aria-live="polite"></div></div>
        </div>
        <div class="ap-ctl">
          <div class="ap-cams" id="h-cams">${['chase', 'cockpit', 'tv', 'heli', 'nose', 'orbit'].map(c => `<button data-cam="${c}">${esc(_t('ap_cam_' + c))}</button>`).join('')}</div>
          ${cars.length > 1 ? `<div class="ap-watch" id="h-cars">${cars.map((c, i) => `<button data-car="${i}" data-team-car="${esc(c.key)}" title="${esc(_t('ap_watch_car'))}">${esc(personName(c))}</button>`).join('')}</div>` : ''}
          <button class="ap-boxbtn" id="h-box"></button>
          <div class="ap-modewrap"><button class="ap-boxbtn ap-modebtn" id="h-mode" aria-haspopup="true" aria-expanded="false"></button><div class="ap-modemenu" id="h-modemenu" hidden>${['auto', 'push', 'easy', 'charge'].map(k => `<button type="button" data-mode="${k}">${esc(_t('ap_mode_' + k))}</button>`).join('')}</div></div>
          <div class="ap-speeds" id="h-speeds"><button id="h-rp"></button><button id="h-snd">${mods.DIVISION.soundIcon(sndMode)}</button></div>
        </div>
      </div>`;
    M.DIVISION.bindTrackRecords(host.querySelector('.ap-view'), {
      t: _t, time: lapStr, name: trackName(pb.msg.track), trackRecords: pb.msg.track_records, entries: sessionRecordEntries, dates: recordDates,
    });
    spectate = null; pendingWatch = null;
    if (view) { view.destroy(); view = null; }
    view = M.VIEW.createView(M.THREE, $('#ap-3d'), track, { low: matchMedia('(pointer:coarse)').matches, compound: pb.msg.compound, livery: pb.msg.livery, venue: pb.msg.venue, site: siteOf(pb.msg.track) });
    view.setConditions(M.SIM.condAt(pb.msg.forecast, pb.msg.hour_frac ?? pb.msg.hour), pb.msg.hour_frac ?? pb.msg.hour);
    view.setCompound(compoundAt(cars[carIdx], pb.t));
    view.setRun(run.frames);
    view.setEvents(run.events);
    view.setCamera('chase');
    view.onTick = tick;
    host.querySelectorAll('[data-cam]').forEach(b => b.addEventListener('click', () => { view.setCamera(b.dataset.cam); markCam(); }));
    host.querySelectorAll('[data-sp]').forEach(b => b.addEventListener('click', () => {
      if (b.dataset.sp === 'skip') { if (!pitModal) pb.skip = true; } else { pb.speed = +b.dataset.sp; pb.skip = false; }
      markSpeed();
    }));
    const phoneWx = window.matchMedia('(max-width: 640px)');
    let wxCloseTimer = null;
    $('#h-wx').onclick = ev => {
      const box = ev.currentTarget;
      if (phoneWx.matches && !box.classList.contains('open')) {
        box.classList.add('open'); clearTimeout(wxCloseTimer);
        wxCloseTimer = setTimeout(() => box.classList.remove('open'), 7000);
        return;
      }
      box.classList.remove('open'); clearTimeout(wxCloseTimer);
      const w = pb.wxLast; if (!w || !M.FX.wxShortOn(wxH())) return;
      const lapSec = w.lap > 0 ? w.t / w.lap : 95;
      M.DIVISION.openWeatherLaps($('#ap-track .ap-view'), M.DIVISION.weatherLapsHtml(M, pb.msg.forecast, w.hr, lapSec, Math.min(w.laps, w.lap + 1), w.laps, _t, wxH()));
    };
    rpQueue = []; rpActive = null; rpBanner = null;
    viewCar = carIdx; tvDir = new M.DIVISION.TvDirector(); tvTagEl = null; tvCar = null; tvWas = false; tvClock = 0; tvNext = 0;
    M.DIVISION.bindReplayButton($('#h-rp'), _t, mode => { if (mode === 'off') { rpQueue = []; endReplay(); } });
    const paintSound=M.DIVISION.bindSoundButton($('#h-snd'),{engine:()=>snd,mode:()=>sndMode,t:_t,setMode:setSoundMode});
    view.paintSound=paintSound;
    host.querySelectorAll('[data-car]').forEach(b => b.addEventListener('click', () => switchCar(+b.dataset.car)));
    $('#h-order').addEventListener('click', e => {
      const row = e.target.closest('.ap-order-row');
      if (!row) return;
      if (row.classList.contains('teammate')) switchCar(1 - carIdx);
      else if (row.classList.contains('mine')) { if (spectate) switchCar(carIdx); }
      else if (row.classList.contains('watchable')) { if (spectate?.id === row.dataset.teamCar) stopWatching(); else watchRival(row.dataset.teamCar); }
    });
    markCars();
    $('#h-box').addEventListener('click', () => { if (!spectate && run && !run.done && !run.pitState) { run.pitRequest = run.pitRequest === true ? false : true; paintBox(); } });
    const modeMenu = $('#h-modemenu'), modeBtn = $('#h-mode');
    const closeModeMenu = () => { modeMenu.hidden = true; modeBtn.setAttribute('aria-expanded', 'false'); };
    modeBtn.addEventListener('click', e => { e.stopPropagation(); const open = modeMenu.hidden; modeMenu.hidden = !open; modeBtn.setAttribute('aria-expanded', String(open)); paintMode(); });
    modeMenu.addEventListener('click', e => {
      const b = e.target.closest('[data-mode]'); if (!b) return;
      e.stopPropagation(); if (!spectate && run && !run.done && !run.pitState) run.setMode(b.dataset.mode);
      closeModeMenu(); paintMode();
    });
    document.addEventListener('click', e => { if (!modeMenu.hidden && !e.target.closest('.ap-modewrap')) closeModeMenu(); });
    drawMapBase(); markCam(); markSpeed(); paintBox();
    radio = mods.RADIO.createRadio(); radioMsgs = []; if (pb.t > 1) radio.reset(true);
    // after a reload the cuts already passed are not said again
    if (koState) koState.told = koState.decided.filter(d => d.at <= Math.max(0, pb.t - pb.lightsOut)).length;
    $('#h-radio-head').addEventListener('click', () => radioShow(radioMode === 'open' ? 'shut' : 'open'));
    view.resize();
    mods.DIVISION.fitHud($('#ap-track .ap-view'), _t);
    sndStart();
  }
  const markCam = () => root.querySelectorAll('[data-cam]').forEach(b => b.classList.toggle('on', b.dataset.cam === view.camera));
  const markSpeed = () => root.querySelectorAll('[data-sp]').forEach(b => b.classList.toggle('on', +b.dataset.sp === pb.speed && !pb.skip));

  // The driver mode button: what is in force now, and with a soft pulse what it changes to at the next timing point.
  function paintMode() {
    const b = $('#h-mode'); if (!b || !run) return;
    const name = k => _t('ap_mode_' + (k || 'auto'));
    const pending = run.modePending !== undefined && run.modePending !== run.modeActive;
    const text = '⚙ ' + name(run.modeActive) + (pending ? ' → ' + name(run.modePending) : '');
    if (b.textContent !== text) b.textContent = text;
    b.classList.toggle('pending', pending);
    b.classList.toggle('reverting', pending && !!run.modeAuto);
    b.disabled = !!spectate || !!run.done || !!run.pitState || !!run.pitRequest;
    if (b.disabled) { const mm = $('#h-modemenu'); if (mm) mm.hidden = true; }
    $('#h-modemenu')?.querySelectorAll('[data-mode]').forEach(o => {
      const k = o.dataset.mode === 'auto' ? null : o.dataset.mode;
      o.classList.toggle('on', k === run.modeActive);
      o.classList.toggle('next', pending && k === run.modePending);
    });
  }
  function paintBox() {
    paintMode();
    const b = $('#h-box'); if (!b || !run) return;
    const S = view ? view.S : { lap: 0 };
    const can = !run.done && !run.pitState && !pitModal && S.lap < run.pushLaps;
    b.disabled = !!spectate || (!can && !run.pitRequest);
    b.classList.toggle('armed', !spectate && run.pitRequest === true);
    b.textContent = run.pitState ? '🅿 ' + _t('ap_pit_lane') : run.pitRequest === true ? '🅿 ' + _t('ap_box_armed') : '🅿 ' + _t('ap_box');
  }

  // minimap with the sector marks
  let mapBase = null;
  function mapBounds() {
    let a = 1e9, b = -1e9, c = 1e9, d = -1e9;
    for (let i = 0; i < track.N; i++) { a = Math.min(a, track.x[i]); b = Math.max(b, track.x[i]); c = Math.min(c, track.y[i]); d = Math.max(d, track.y[i]); }
    const w = 170, h = 120, s = Math.min((w - 16) / (b - a), (h - 16) / (d - c));
    return { a, d, s, ox: (w - (b - a) * s) / 2, oy: (h - (d - c) * s) / 2 };
  }
  const mapXY = (m, x, y) => [m.ox + (x - m.a) * m.s, m.oy + (m.d - y) * m.s];
  function drawMapBase() {
    const m = mapBounds(); mapBase = m;
    const c = $('#h-map'); if (!c) return; const g = c.getContext('2d');
    g.clearRect(0, 0, 170, 120);
    g.strokeStyle = 'rgba(255,255,255,.75)'; g.lineWidth = 3; g.lineJoin = 'round'; g.beginPath();
    for (let i = 0; i <= track.N; i += 3) { const [x, y] = mapXY(m, track.x[i % track.N], track.y[i % track.N]); i ? g.lineTo(x, y) : g.moveTo(x, y); }
    g.closePath(); g.stroke();
    // pit lane
    const P = track.pit; g.strokeStyle = 'rgba(120,200,255,.9)'; g.lineWidth = 2; g.beginPath();
    for (let k = P.inA; k < track.N + P.outB; k += 2) { const i = k % track.N; const [x, y] = mapXY(m, P.line.x[i], P.line.y[i]); k === P.inA ? g.moveTo(x, y) : g.lineTo(x, y); }
    g.stroke();
    // sector marks
    for (const f of track.sectors) { const i = Math.round(f * track.N); const [x, y] = mapXY(m, track.x[i], track.y[i]); g.fillStyle = '#ffd23f'; g.fillRect(x - 3, y - 3, 6, 6); }
    mapBase.img = g.getImageData(0, 0, 170, 120);
  }
  function drawMap(S) {
    const c = $('#h-map'); if (!c || !mapBase) return; const g = c.getContext('2d');
    g.putImageData(mapBase.img, 0, 0);
    const [sx, sy] = mapXY(mapBase, track.x[0], track.y[0]); g.fillStyle = '#fff'; g.fillRect(sx - 2, sy - 5, 4, 10);
    // the field of the session, placed by its timetable
    const field = koField();
    if (field && mods?.TIMING?.rivalPosition) {
      const el = Math.max(0, pb.t - pb.lightsOut);
      for (const r of field) {
        const q = mods.TIMING.rivalPosition(r, el, track.sectors); if (!q) continue;
        const i = Math.floor(q.frac * track.N) % track.N, [x, y] = mapXY(mapBase, track.x[i], track.y[i]);
        g.fillStyle = q.kind === 'flying' ? '#6fa8ff' : 'rgba(111,168,255,.55)'; g.beginPath(); g.arc(x, y, 3.6, 0, 7); g.fill(); g.strokeStyle = 'rgba(8,12,20,.9)'; g.lineWidth = 1.2; g.stroke();
      }
    }
    for (const k in peers) { const p = peers[k]; const [x, y] = mapXY(mapBase, p.x, p.y); g.fillStyle = '#7bb6ff'; g.beginPath(); g.arc(x, y, 3.5, 0, 7); g.fill(); }
    // our car stands out: a bigger red dot with a white ring and a halo
    let mine = S;
    if (spectate) {
      const o = cars[carIdx].run, n = o.frames.length / o.FRAME, a = Math.max(0, Math.min(n - 1, Math.floor(pb.t * 30))) * o.FRAME;
      mine = n > 1 ? { x: o.frames[a + 1], y: o.frames[a + 2] } : S;
      // the watched driver is marked on the map
      const [wx, wy] = mapXY(mapBase, S.x, S.y); g.strokeStyle = '#ffd800'; g.lineWidth = 2; g.beginPath(); g.arc(wx, wy, 7, 0, 7); g.stroke();
    }
    const [x, y] = mapXY(mapBase, mine.x, mine.y);
    g.fillStyle = 'rgba(255,77,77,.28)'; g.beginPath(); g.arc(x, y, 9 + 2 * Math.sin(performance.now() / 260), 0, 7); g.fill();
    g.fillStyle = '#ff3b3b'; g.beginPath(); g.arc(x, y, 5.2, 0, 7); g.fill(); g.strokeStyle = '#fff'; g.lineWidth = 2; g.stroke();
    // the teammate is drawn last so it stays visible when the two cars run side by side
    if (cars.length > 1 && !qualSession) {
      const o = cars[1 - carIdx].run, n = o.frames.length / o.FRAME, a = Math.max(0, Math.min(n - 1, Math.floor(pb.t * 30))) * o.FRAME;
      if (n > 1 && !finished(o)) { const [mx, my] = mapXY(mapBase, o.frames[a + 1], o.frames[a + 2]); g.fillStyle = '#ffd166'; g.beginPath(); g.arc(mx, my, 4.2, 0, 7); g.fill(); g.strokeStyle = 'rgba(8,12,20,.9)'; g.lineWidth = 1.2; g.stroke(); }
    }
  }

  // ── keeping the simulation just ahead of the replay ──
  function feedOne(r) {
    if (!r || r.done) return;
    if (r.waiting === 'decide') {
      // the pit call stays open until the replay itself reaches the point where the driver must know
      if (pb.skip || pb.t >= r.t - 0.3) r.resolve();
      return;
    }
    if (r.waiting === 'service') return;
    r.advance(8, pb.skip ? undefined : pb.t + LEAD * Math.max(1, pb.speed / 2));
  }
  const allRuns = () => (cars.length ? cars.map(c => c.run) : [run]);
  // The final timing event can fall between the last sampled frame and the finish line.
  const availOf = r => Math.max(0, (r.frames.length / r.FRAME - 1) / 30, r.done ? r.finishT ?? 0 : 0);
  // a car that has taken the chequered flag leaves the track a moment later instead of standing on the line
  const finished = r => !!r && r.done && pb.t > availOf(r) + 1.2;
  function feedSim() {
    if (!runGroup) { for (const r of allRuns()) feedOne(r); return; }
    for (const r of allRuns()) if (r.waiting === 'decide') feedOne(r);
    runGroup.advance(8, pb.skip ? undefined : pb.t + LEAD * Math.max(1, pb.speed / 2));
  }

  // Pit decisions may already be simulated ahead of the replay. Show the tyres at the watched time.
  // A goal of a practice reached by either car is announced for a few seconds, with the name of the driver and how many
  // of the goals it makes; the car that is not watched is announced as well.
  const goalSeen = new Map(), goalNotes = [];
  function paintGoalNotes() {
    const host = $('#h-goals'); if (!host) return;
    const t = pb.t, now = performance.now();
    for (const car of cars) {
      const ref = car.msg?.practice_ref;
      if (!ref || !isPracticeSession(car.msg) || !car.run?.laps) continue;
      const g = mods.TIMING.practiceGoals(car.run.laps.filter(l => l.t0 + l.time <= t + 1e-6), ref);
      const prev = goalSeen.get(car.key);
      if (prev && t >= prev.t && t - prev.t < 3 && g.hits > prev.hits) {
        const fresh = g.items.filter(x => x.hit && !(prev.wet === g.wet && prev.keys.has(x.key)));
        const goal = fresh.map(x => x.lap ? _t('ap_goal_lap') : (x.c ? _t('ap_c_' + x.c) + ' ' : '🌧 ') + 'S' + (x.sec + 1)).join(', ');
        goalNotes.push({ text: _t('ap_goal_note', { who: car.name || '', goal, hits: g.hits, n: g.n }), until: now + 5000 });
      }
      goalSeen.set(car.key, { t, hits: g.hits, wet: g.wet, keys: new Set(g.items.filter(x => x.hit).map(x => x.key)) });
    }
    while (goalNotes.length && goalNotes[0].until <= now) goalNotes.shift();
    const html = goalNotes.map(n => `<div class="ap-goal-note">${esc(n.text)}</div>`).join('');
    if (host.dataset.html !== html) { host.dataset.html = html; host.innerHTML = html; }
  }
  function compoundAt(car, time) {
    return car.run.pits.findLast(p => p.t <= time)?.compound || car.msg.compound;
  }

  // The car that is watched changes; everything that belongs to one car is kept with it.
  function switchCar(i) {
    endReplay();
    if (spectate || pendingWatch) { const was = carIdx, on = !!spectate; stopWatching(); if (on && i === was) return; }
    if (!cars.length || i === carIdx || pitModal || !cars[i]) return;
    const c = cars[carIdx];
    c.sec = sec; c.secColors = secColors;
    carIdx = i; const n = cars[i];
    run = n.run; pb.msg = n.msg; sec = n.sec; secColors = n.secColors;
    hud._n = -1; const order = $('#h-order'); if (order) order._timingTick = -1;
    view.setRun(run.frames); view.setEvents(run.events); view.setCompound(compoundAt(n, pb.t)); view.setLivery(pb.msg.livery); viewCar = carIdx;
    view.removeGhost('mate');
    radioClear(true);
    const state = view.sample(pb.t);
    hud(state); mods.DIVISION.updateDrivingMeters($('#ap-track'), state, _t);
    sndUpdate(state); drawMap(state);
    markCars(); paintBox();
    mods.DIVISION.fitHud($('#ap-track .ap-view'), _t);
  }
  const markCars = () => root.querySelectorAll('[data-car]').forEach(b => b.classList.toggle('on', !spectate && +b.dataset.car === carIdx));

  // ── replay of incidents ──
  // A spin, a contact, a crash or a failure of one of the team's cars is shown again a moment after it happened, from the car it
  // happened to, from a few seconds before. The session goes on behind the picture and the live picture comes back as it was.
  // The cars of the field are only timings in these sessions, so there is nothing to show of them.
  const REPLAY_INCIDENTS = new Set(['spin', 'contact', 'crash', 'failure']);
  let rpQueue = [], rpActive = null, rpBanner = null;
  function noteReplays(previousTime) {
    if (spectate || pb.skip || pb.sent || !mods?.DIVISION || mods.DIVISION.replayMode() === 'off') return;
    (cars.length ? cars : [{ run }]).forEach((c, i) => {
      for (const e of c.run.events) {
        if (e.t > previousTime && e.t <= pb.t && REPLAY_INCIDENTS.has(e.type) && !rpQueue.some(x => x.car === i && Math.abs(x.t - e.t) < 3)) rpQueue.push({ car: i, t: e.t, type: e.type });
      }
    });
  }
  function endReplay() {
    if (!rpActive) return;
    rpActive = null;
    rpBanner?.hide();
    tvDir?.reset(); tvCar = null;
    view?.setCamera(view.camera);
  }
  function stepReplay(dt) {
    if (rpActive) {
      rpActive.rt += dt;
      if (rpActive.rt >= rpActive.to || pb.sent || spectate || pitModal) endReplay();
      return;
    }
    while (rpQueue.length && pb.t - rpQueue[0].t > 40) rpQueue.shift();
    if (!rpQueue.length || pb.skip || pb.sent || spectate || pitModal || !pb.playing || pb.t < rpQueue[0].t + mods.DIVISION.REPLAY_AFTER) return;
    const it = rpQueue.shift(), car = cars[it.car] || cars[carIdx] || { run, msg: pb.msg, name: '' };
    const from = Math.max(0, it.t - mods.DIVISION.REPLAY_BEFORE), to = Math.min(it.t + mods.DIVISION.REPLAY_AFTER, availOf(car.run));
    if (to - from < 2) return;
    rpActive = { car: cars[it.car] ? it.car : carIdx, rt: from, to };
    rpBanner = rpBanner || mods.DIVISION.replayBanner($('#ap-track .ap-view'), _t);
    rpBanner.show(_t('ap_rp_' + it.type, { a: car.name || '' }), endReplay);
    view.setCamera(view.camera);
    if (view.camera === 'tv') view.setTv('post');
  }

  // ── the television camera ──
  // The picture is cut between the team's cars like a broadcast: the one with something happening (a spin, a crash, a stop in
  // the pit lane) is shown, and otherwise they take turns from changing angles. A cut is at once; the director is in division.js.
  const TV_HEAT = { crash: 110, spin: 90, failure: 80, contact: 70, slide: 30, offtrack: 25 };
  let viewCar = 0, tvDir = null, tvTagEl = null, tvCar = null, tvWas = false, tvClock = 0, tvNext = 0;
  // the car the picture is on may not be the watched one: its run is put in the view
  function syncViewCar() {
    const want = rpActive ? rpActive.car : tvCar != null && !pitModal ? tvCar : carIdx;
    if (spectate || pendingWatch || !cars[want] || want === viewCar) return;
    const c = cars[want]; viewCar = want;
    view.setRun(c.run.frames); view.setEvents(c.run.events); view.setCompound(compoundAt(c, pb.t)); view.setLivery(c.msg.livery);
  }
  function tvCandidates() {
    const list = cars.length ? cars : [{ run, msg: pb.msg, name: '' }], pitAt = Math.max(0, (mods.SIM.FRAME_FIELDS || []).indexOf('pit'));
    const out = [];
    list.forEach((c, i) => {
      const r = c.run; if (finished(r) && list.some(x => !finished(x.run))) return;
      let score = 10;
      for (const e of r.events) { const age = pb.t - e.t; if (age >= 0 && age <= 8 && TV_HEAT[e.type]) score = Math.max(score, TV_HEAT[e.type] * (1 - age / 10)); }
      const n = r.frames.length / r.FRAME, a = Math.max(0, Math.min(n - 1, Math.floor(pb.t * 30))) * r.FRAME;
      const pit = n > 1 && (r.frames[a + pitAt] === 2 || r.frames[a + pitAt] === 3);
      if (pit) score = Math.max(score, 25);
      out.push({ key: i, score, shots: score >= 25 ? ['post', 'heli', 'side'] : ['chase', 'front', 'side', 'heli', 'post', 'nose'] });
    });
    return out;
  }
  function tvStep(dt) {
    const on = !!view && view.camera === 'tv' && !spectate;
    if (on !== tvWas) { tvWas = on; tvDir?.reset(); tvCar = null; if (!on) tvTagEl?.hide(); }
    if (!on || rpActive || pitModal || !tvDir) return;
    tvClock += dt;
    if (tvClock < tvNext && tvCar != null) return;
    tvNext = tvClock + .25;
    const d = tvDir.update(tvClock, tvCandidates());
    if (d.key == null) return;
    if (d.cut) view.setTv(d.shot);
    if (d.key !== tvCar) {
      tvCar = d.key;
      tvTagEl = tvTagEl || mods.DIVISION.tvTag($('#ap-track .ap-view'));
      tvTagEl.set('📺 ' + (cars[tvCar]?.name || ''));
    }
  }

  const PRACTICE_INCIDENTS = new Set(['offtrack', 'slide', 'spin', 'contact', 'crash']);
  function followPracticeIncident(previousTime) {
    if (spectate || cars.length !== 2 || pb.msg.kind !== 'practice' || pb.sent) return false;
    if (!pb.incident) {
      const car = 1 - carIdx;
      const event = cars[car].run.events.find(e =>
        e.t > previousTime && e.t <= pb.t && PRACTICE_INCIDENTS.has(e.type));
      if (!event) return false;
      pb.incident = { car, time: event.t };
    }
    // Keep the moment visible even when playback jumps ahead or a pit dialog is open.
    const { car, time } = pb.incident;
    pb.t = time;
    if (pitModal) return false;
    pb.incident = null;
    if (pb.skip) { pb.skip = false; markSpeed(); }
    switchCar(car);
    return true;
  }

  // ── watching a computer driver ──
  // The computer drivers of a session drove it with the same simulation as ours (session_field.mjs). The one that is
  // picked is driven again here from what it decided, and is shown as the watched car; our own cars are not touched.
  function paintSpectate() {
    const host = $('#ap-track .ap-view'); if (!host) return;
    host.classList.toggle('spectating', !!spectate);
    let box = host.querySelector('#h-spectate');
    if (!spectate && !pendingWatch) { box?.remove(); return; }
    if (!box) { box = document.createElement('div'); box.id = 'h-spectate'; box.className = 'ap-spectate'; host.appendChild(box); box.addEventListener('click', e => { if (e.target.closest('button')) stopWatching(); }); }
    const rival = pb?.msg?.timing_field?.find(r => r.id === (pendingWatch || spectate).id);
    const html = `<span>${pendingWatch ? esc(_t('ap_watch_loading')) : '👁 ' + esc(_t('ap_watching', { name: personName(rival || {}) }))}</span><button type="button">${esc(_t('ap_watch_stop'))}</button>`;
    if (box._html !== html) { box.innerHTML = html; box._html = html; }
  }
  async function watchRival(id) {
    endReplay();
    if (!pb || pitModal || !mods?.SIM || !view || pendingWatch || spectate?.id === id) return;
    const rival = pb.msg.timing_field?.find(r => r.id === id && r.replay);
    if (!rival) return;
    const rp = rival.replay, token = {};
    pendingWatch = { id, token };
    paintSpectate();
    const spec = new mods.SIM.Run({ track, setup: rp.setup, skills: rp.skills, forecast: pb.msg.forecast, startHour: pb.msg.hour_frac ?? pb.msg.hour, laps: 80, compound: rp.compound, seed: rp.seed,
      mods: rp.mods, character: rp.character || undefined, energy: 100, energyCost: 0, race: false, lockedSetup: pb.msg.weekend?.phase === 'qualifying', duration: pb.msg.duration, parts: {}, lazy: true, ersVersion: pb.msg.ers_version || 3 });
    spec.launchAt += rp.launchAt;
    spec.restoreBegin(rp.inputs);
    // catch up with the replay: the driver is simulated from the lights to where the session is now
    while (spec._rs && spec.t < pb.t - pb.lightsOut + spec.lightsOut + 3) {
      spec.restoreStep(14);
      await new Promise(r => setTimeout(r, 0));
      if (pendingWatch?.token !== token || !view) return;      // the view was left, or the picking was cancelled
    }
    if (pendingWatch?.token !== token || !view) return;
    pendingWatch = null;
    // our own car's sector state is kept while another driver is on the screen
    if (!spectate) { cars[carIdx].sec = sec; cars[carIdx].secColors = secColors; }
    const car = { run: spec, msg: { ...pb.msg, compound: rp.compound }, key: 'rival:' + id };
    spectate = { id, run: spec, car, shift: pb.lightsOut - spec.lightsOut };
    run = spec; sec = { personal: [null, null, null], record: [null, null, null], run: [null, null, null], shown: 0 }; secColors = {};
    hud._n = -1; const order = $('#h-order'); if (order) order._timingTick = -1;
    view.setRun(spec.frames); view.setEvents(spec.events); view.setCompound(compoundAt(car, pb.t)); view.setTeamColor(rival.col ?? 1);
    view.removeGhost('mate');
    paintSpectate(); markCars(); paintBox();
    const state = view.sample(pb.t - spectate.shift);
    hud(state); drawMap(state);
  }
  function stopWatching() {
    if (pendingWatch) { pendingWatch = null; if (!spectate) { paintSpectate(); return; } }
    if (!spectate) return;
    spectate = null;
    view?.removeGhost('own');
    paintSpectate();
    if (!cars.length || !view) return;
    const n = cars[carIdx];
    run = n.run; sec = n.sec; secColors = n.secColors;
    hud._n = -1; const order = $('#h-order'); if (order) order._timingTick = -1;
    view.setRun(run.frames); view.setEvents(run.events); view.setCompound(compoundAt(n, pb.t)); view.setLivery(n.msg.livery); viewCar = carIdx;
    radioClear(true);
    const state = view.sample(pb.t);
    hud(state); drawMap(state);
    markCars(); paintBox();
  }

  // ── playback ──
  let saveAt = 0, savedInputs = 0;
  // the server keeps how far the session got and what was decided, for a reload
  function saveProgress(force = false) {
    if (!cars.length || (!force && cars.every(c => c.run.done)) || pb.sent || !pb.msg?.session) return;
    const now = performance.now(), count = cars.reduce((n, c) => n + c.run.inputs.length, 0);
    if (!force && now - saveAt < 3000 && count === savedInputs) return;
    saveAt = now; savedInputs = count;
    const lead = cars[0].run, progress = { t: lead.t, pbt: pb.t, armed: !!lead.pitRequest, pass: lead.pitRequest === 'pass', inputs: lead.inputs };
    if (cars.length > 1) progress.cars = { [cars[1].key]: { t: cars[1].run.t, armed: !!cars[1].run.pitRequest, pass: cars[1].run.pitRequest === 'pass', inputs: cars[1].run.inputs } };
    send({type:'ap_progress', session: pb.msg.session, progress });
  }
  function tick(dt) {
    if (!run) return;
    const previousTime = pb.t;
    feedSim();
    saveProgress();
    const runs = allRuns(), going = r => !r.done && r.waiting !== 'service', live = runs.filter(r => !r.done);
    // time moves only as far as every car that is still driving has been simulated
    const avail = live.length ? Math.min(...live.map(availOf)) : Math.max(...runs.map(availOf));
    if (pb.skip && runs.some(going)) {
      for (let g = 0; g < 40 && runs.some(going) && !runs.some(r => r.waiting === 'service'); g++) {
        for (const r of runs) if (r.waiting === 'decide') r.resolve();
        runGroup ? runGroup.advance(30) : runs.filter(going).forEach(r => r.advance(30));
      }
      const still = runs.filter(r => !r.done);
      pb.t = still.length ? Math.min(...still.map(r => Math.min(r.t, availOf(r)))) : Math.max(...runs.map(availOf));
    }
    else if (pb.playing) pb.t = Math.min(pb.t + dt * (pb.skip ? 60 : pitModal ? 1 : pb.speed), avail);
    if (pitModal && run.waiting === 'service') {
      // the car stands at its box and the session clock keeps running at real speed, for the other car too
      // (between two parts of the qualifying it does not run: the next part starts when a car is released)
      for (let k = 0, n = Math.min(480, Math.ceil(dt * 240)); k < n && !partBreak(); k++) {
        for (const r of runs) if (r.waiting === 'decide') r.resolve();
        runGroup ? runGroup.step() : runs.filter(r => !r.done).forEach(r => r.step());
      }
      const left = pb.msg.duration == null ? 1 : pb.msg.duration - Math.max(0, run.t - pb.lightsOut);
      const ck = $('#ap-pit-clock'); if (ck) ck.textContent = sessionClock(run.t);
      if (left <= 0) { const go = $('#ap-pit-go'); if (go && !go.disabled) go.click(); }
    }
    // out of the qualifying while standing at the box: the car's session is over, the box closes
    if (pitModal && run.knocked) { $('#ap-pitpanel')?.remove(); pitModal = false; pb.playing = true; paintBox(); }
    if (pb.skip && runs.every(r => r.done)) { pb.t = Math.max(...runs.map(availOf)); pb.skip = false; markSpeed(); }
    // a watched driver is simulated a little ahead of the replay, in the time left between two frames
    if (spectate?.run) {
      if (spectate.run._rs) spectate.run.restoreStep(5);
      if (spectate.run._rs) pb.t = Math.min(pb.t, availOf(spectate.run) + spectate.shift - 0.05);
    }
    const followingIncident = followPracticeIncident(previousTime);
    noteReplays(previousTime);
    // the car that stands at its box is shown, and the player may work on it
    const served = !followingIncident && runs.find(r => r.waiting === 'service' && pb.t >= availOf(r) - 0.05);
    if (served && !pitModal) { if (served !== run) switchCar(runs.indexOf(served)); }
    stepReplay(dt);
    tvStep(dt);
    syncViewCar();
    const S = view.sample(rpActive ? rpActive.rt : spectate ? pb.t - spectate.shift : pb.t);
    if (spectate && spectate.run.done && !spectate.run._rs && S.t >= availOf(spectate.run) - 0.05) { stopWatching(); return; }
    if (served && !pitModal && served === run) openPit();
    if (runs.every(r => r.done) && pb.t >= avail - 1e-6 && !pb.sent) finishRun();
    // the watched car has finished and left the track: follow the one that is still running
    if (!spectate && cars.length > 1 && finished(run) && !finished(cars[1 - carIdx].run) && !mods.TIMING.heldLap(run.laps, pb.t)) switchCar(1 - carIdx);
    // the other car is a ghost on the circuit
    if (qualSession) view.removeGhost('mate');
    else if (cars.length > 1) {
      const o = cars[1 - viewCar], r = o.run, n = r.frames.length / r.FRAME, a = Math.max(0, Math.min(n - 1, Math.floor((rpActive ? rpActive.rt : pb.t) * 30))) * r.FRAME;
      if (finished(r)) view.removeGhost('mate');
      else if (n > 1) view.ghost('mate', { x: r.frames[a + 1], y: r.frames[a + 2], psi: r.frames[a + 3], delta: r.frames[a + 7], col: 0, livery: o.msg.livery, name: o.name });
    }
    if (spectate) {
      const o = cars[carIdx].run, n = o.frames.length / o.FRAME, a = Math.max(0, Math.min(n - 1, Math.floor(pb.t * 30))) * o.FRAME;
      if (finished(o) || n < 2) view.removeGhost('own');
      else view.ghost('own', { x: o.frames[a + 1], y: o.frames[a + 2], psi: o.frames[a + 3], delta: o.frames[a + 7], col: 0, livery: cars[carIdx].msg.livery, name: cars[carIdx].name });
    }
    // start lights
    const lo = pb.lightsOut, lights = $('#h-lights');
    if (!run.race) { lights.hidden = true; view.lights(0); }
    else if (pb.t < lo + 1.2) {
      const n = pb.t < lo ? Math.max(0, Math.min(5, Math.floor((pb.t - 1.0) / 0.8) + 1)) : 0;
      view.lights(n); lights.hidden = false; lights.innerHTML = [0, 1, 2, 3, 4].map(i => `<i class="${i < n ? 'on' : ''}"></i>`).join('');
      if (pb.t >= lo) lights.hidden = true;
    } else { lights.hidden = true; view.lights(0); }
    hudAcc += dt;
    if (hudAcc > 0.05) { hudAcc = 0; hud(S); paintBox(); if (++fitN % 6 === 0) mods.DIVISION.fitHud($('#ap-track .ap-view'), _t); }
    posAcc += dt;
    if (posAcc > 0.125 && pb.playing && !pb.sent && !spectate && !rpActive) { posAcc = 0; send({type:'ap_pos', x: S.x, y: S.y, psi: S.psi, delta: S.delta, v: Math.hypot(S.u, S.v), lap: S.lap, col: myCol, best: mods.TIMING.qualifyingTiming(run,S.t,S.lap,timingBase()).bestLap }); }
    mods.DIVISION.updateDrivingMeters($('#ap-track'),S,_t);
    sndUpdate(S);view.paintSound?.();
    drawMap(S);
    if (!spectate && !rpActive && viewCar === carIdx) radioTick(S);
    knockoutNews();
    const nm = $('#h-names');
    if (nm) nm.innerHTML = view.ghostList().map(g => { const p = view.project(g.x, g.y); return p.ok ? `<div class="ap-tag" style="left:${p.x}px;top:${p.y}px">${esc(personName(g))}</div>` : ''; }).join('');
  }

  // The driver's radio: what happens on the track, said as it happens, in a block at the right of the picture.
  const RADIO_KEEP = 40, RADIO_SHOW_MS = 9000;
  // A new message shows alone for a few seconds and the block folds back to its title. The title opens the whole
  // list, which stays open (and scrolls) until the title is pressed again.
  let radioTimer = 0, radioMode = 'shut';
  function radioShow(mode) {
    clearTimeout(radioTimer);
    const box = $('#h-radio'); if (!box) return;
    radioMode = mode;
    box.classList.remove('shut', 'peek', 'open'); box.classList.add(mode);
    $('#h-radio-head')?.setAttribute('aria-expanded', mode === 'open');
    mods.DIVISION.fitHud($('#ap-track .ap-view'), _t);
    if (mode === 'peek') radioTimer = setTimeout(() => radioShow('shut'), RADIO_SHOW_MS);
  }
  function radioText(m) {
    const v = ((m.variant - 1) % 2) + 1;
    for (const k of ['ap_rd_' + m.key + '_' + v, 'ap_rd_' + m.key + '_1', 'ap_rd_' + m.key]) { const x = _t(k, m.params); if (x !== k) return x; }
    return '';
  }
  function paintRadio() {
    const box = $('#h-radio-list'); if (!box) return;
    const keep = box.scrollTop;
    box.innerHTML = radioMsgs.map(m => `<div class="ap-radio-msg ${m.tone}${m.fresh ? ' new' : ''}"><em>${esc(m.lap)}</em><span>${esc(m.text)}</span></div>`).join('');
    box.scrollTop = keep;
    for (const m of radioMsgs) m.fresh = false;
  }
  function radioClear(mute) { if (radio) radio.reset(mute); radioMsgs = []; paintRadio(); radioShow('shut'); }
  let radioT = 0;
  function radioTick(S) {
    if (!radio || !run || !pb.msg || !mods) return;
    const t = pb.t, hr = (pb.msg.hour_frac ?? pb.msg.hour) + t / 3600;
    if (t + 0.5 < radioT && radioMsgs.length) { radioMsgs = []; paintRadio(); }
    radioT = t;
    const out = radio.update({ run, fr: S.fr || 0, t, quiet: pb.skip, cond: mods.SIM.condAt(pb.msg.forecast, hr), refSectors: ownSectors(), fb: run.drv?.fb || 0,
      duration: pb.msg.duration, initialCompound: pb.msg.compound, compounds: mods.SIM.COMPOUNDS, fmt: lapStr, fmtS: secStr, fmtD: d => Math.abs(d).toFixed(3), part: k => _t('ap_part_' + k) });
    for (const m of out) {
      const text = radioText(m); if (!text) continue;
      radioMsgs.unshift({ id: ++radioId, text, tone: m.tone, fresh: true, lap: fmtClock(t - (pb.lightsOut || 0)) });
    }
    if (out.length) { radioMsgs.length = Math.min(radioMsgs.length, RADIO_KEEP); paintRadio(); if (radioMode !== 'open') radioShow('peek'); }
  }
  const fmtClock = sec => { const x = Math.max(0, Math.floor(sec)); return Math.floor(x / 60) + ':' + String(x % 60).padStart(2, '0'); };

  // Colours and radio compare with this run only (its own sectors, and the field in a weekend), never with the best ever set on the circuit: the driver sees how this drive goes.
  function ownSectors() { return null; }
  // Two cars in one session are judged together: a sector that the other car has made faster takes the purple away from this one
  // (this one then shows green if it is its own best), and the other car is coloured the same way against this one.
  let mateTiming = null;
  // the team's other car in the lap timer too: its name, its lap time and its three sector marks
  // In place of the three sectors: what the car is doing while its lap is not timed.
  function sectorState(box, status) {
    if (!box) return;
    let el = box.querySelector(':scope > .ap-sec-state');
    if (!el) { el = document.createElement('div'); el.className = 'ap-sec-state'; box.appendChild(el); }
    const text = status ? _t('ap_status_' + status) : '';
    if (el.textContent !== text) el.textContent = text;
    box.classList.toggle('idle', !!status);
  }
  function paintMateTimer(mt, buildSecs) {
    const gone = () => document.querySelectorAll('.ap-mate-part').forEach(n => n.remove());
    if (!mt || cars.length < 2) { gone(); return; }
    let who = $('#h-mate-who');
    if (!who) {
      who = document.createElement('div'); who.id = 'h-mate-who'; who.className = 'ap-ph-who ap-mate-part';
      const tm = document.createElement('div'); tm.id = 'h-mate-time'; tm.className = 'ap-laptime ap-mate-part';
      const sc = document.createElement('div'); sc.id = 'h-mate-secs'; sc.className = 'ap-sectors ap-mate-part';
      sc.innerHTML = [1, 2, 3].map(n => `<div class="sc"><small>S${n}</small><b></b><em></em></div>`).join('');
      $('#h-secs').after(who, tm, sc);
    }
    const o = cars[1 - carIdx], oLap = lapAtT(o.run, pb.t), cur = o.run.laps.find(x => x.n === oLap), prev = o.run.laps.find(x => x.n === oLap - 1);
    const l0 = cur ? cur.t0 : prev ? prev.t0 + prev.time : 0;
    const nm = Array.from(String(o.name || '').replace(/[\u{1F1E6}-\u{1F1FF}]/gu, '').trim()).slice(0, 3).join('');
    const rank = $('#h-order [data-team-car="' + CSS.escape(String(o.key)) + '"] b')?.textContent.trim();
    who.textContent = (rank ? rank + ' ' : '') + nm; who.title = o.name || '';
    const oStatus = o.run.race ? 'flying' : trackStatusAt(o.run, pb.t);
    $('#h-mate-time').textContent = oLap >= 0 && !untimed(oStatus) ? lapStr(Math.max(0, pb.t - l0)) : '–:––.–––';
    const splits = buildSecs(mods.TIMING.displayedSectors(mt, pb.t), false, mt);
    sectorState($('#h-mate-secs'), untimed(oStatus) && !mods.TIMING.heldLap(mt.completed, pb.t) ? oStatus : null);
    [...$('#h-mate-secs').querySelectorAll(':scope > .sc')].forEach((el, k) => {
      el.className = splits[k].cls;
      el.querySelector('b').textContent = splits[k].b;
      el.querySelector('em').textContent = splits[k].em;
    });
  }
  const lapAtT = (r, t) => r.frames[Math.max(0, Math.min(r.frames.length / r.FRAME - 1, Math.floor(t * 30))) * r.FRAME + Math.max(0, (simMod?.FRAME_FIELDS || []).indexOf('lap'))] || 0;
  // A practice is judged against the driver himself: the car's reference is fixed by the server for the session
  function withPractice(base, car) {
    const ref = car?.msg?.practice_ref;
    return ref && isPracticeSession(car.msg) ? { ...base, practice: { ref, compoundAt: t => compoundAt(car, t) } } : base;
  }
  function bothTiming(t, lp) {
    const base = withPractice(timingBase(), cars[carIdx]);
    const mine = mods.TIMING.qualifyingTiming(run, t, lp, base);
    if (cars.length < 2) return { mine, mate: null };
    const o = cars[1 - carIdx], oLap = lapAtT(o.run, t);
    // Without a field (a private practice) the two cars are still judged together: one purple per sector between them.
    const oBase = withPractice(soloSession(pb.msg) ? {} : { ...o.sec, field: recordField(), offset: pb.lightsOut, own: null, from: partFrom() }, o);
    const mate = mods.TIMING.qualifyingTiming(o.run, t, oLap, oBase);
    return { mine: mods.TIMING.qualifyingTiming(run, t, lp, { ...base, mates: [mate.marks] }), mate: mods.TIMING.qualifyingTiming(o.run, t, oLap, { ...oBase, mates: [mine.marks] }) };
  }
  function timingBase() { return soloSession(pb.msg) ? {} : { ...sec, field: recordField(), offset: pb.lightsOut, own: ownSectors(), from: partFrom() }; }
  const splitTime = (time, sector) => time == null ? '—' : sector === 2 || time >= 60 ? lapStr(time) : time.toFixed(3);

  function hud(S) {
    const v = Math.hypot(S.u, S.v) * 3.6;
    $('#h-speed').textContent = Math.round(v);
    $('#h-gear').textContent = S.gear < 0 ? 'R' : v < 3 ? 'N' : S.gear;
    const compound = compoundAt(spectate ? spectate.car : cars[carIdx], S.t);
    view.setCompound(compound);
    const fr = S.fr || 0, F = run.frames, tC = mods.SIM.COMPOUNDS[compound].Topt;
    const temps = [F[fr + 12], F[fr + 13], F[fr + 14], F[fr + 15]];
    const completed = run.laps.filter(l => l.t0 + l.time <= S.t + 1e-6);
    {
      const tempCol = t => { const d = (t - tC) / 22; return d < -1 ? '#4da3ff' : d < -0.4 ? '#7fd6ff' : d < 0.6 ? '#4fd18b' : d < 1.2 ? '#f2c230' : '#ff5a4d'; };
      const wears = [F[fr + 32], F[fr + 33], F[fr + 34], F[fr + 35]];
      const tyreStop = run.pits.findLast(p => p.tyres && p.t <= S.t)?.t ?? -Infinity;
      const n = completed.length;
      if (hud._n !== n || hud._tyreStop !== tyreStop) {
        hud._n = n; hud._tyreStop = tyreStop;
        const rows = mods.ANALYSIS.lapRows({ laps: completed });
        hud._ty = mods.ANALYSIS.tyreStats(rows.filter((r, i) => completed[i].t0 >= tyreStop), { compoundNow: compound });
      }
      if (hud._ty.mean > 0.0005) hud._ty.lapsLeft = Math.max(0, (CLIFF - wears.reduce((a, b) => a + b, 0) / 4) / hud._ty.mean);
      const tErr = FX ? FX.tyreErr(lvl('strategist')) : null, left = tErr != null && hud._ty && hud._ty.lapsLeft != null ? lapsSpan(Math.max(0, hud._ty.lapsLeft), tErr) : null;
      $('#h-tyres').innerHTML = mods.DIVISION.tyreHudHtml({compound,wear:wears,temps,tempColor:tempCol,remaining:true},_t)
        +(left==null?'':`<div class="ap-wheel-footer"><span>${esc(_t('ap_rt_left',{n:left}))}</span></div>`);
    }
    $('#h-fuel').textContent = (F[fr + 17] / FUEL_KG_PER_L).toFixed(1) + ' L';
    const ers = $('#h-ers'), charge = Math.round(F[fr + 18] * 100);
    if (run.ersFrames && mods.DIVISION.ersHudHtml) {
      const sample = Math.floor(fr / run.FRAME) * 4;
      const power = run.ersFrames[sample], state = run.ersFrames[sample + 1];
      // live totals of the lap in progress (they restart at the line)
      const total = [run.ersFrames[sample + 2], run.ersFrames[sample + 3]];
      const html = mods.DIVISION.ersHudHtml(charge, state, power, total, _t);
      if (ers._html !== html) { ers.innerHTML = html; ers._html = html; }
    } else {
      ers.textContent = '🔋 ' + charge + '%';
    }
    const nowMs0 = performance.now();
    const hr = (pb.msg.hour_frac ?? pb.msg.hour) + S.t / 3600;
    const cn = mods.SIM.condAt(pb.msg.forecast, hr);
    // the last lap the forecast can reach: the finish of a race or a lap count, or what still fits in a timed session
    const lapSecNow = S.lap > 0 ? S.t / S.lap : 95;
    const lastLap = run.sessionDuration ? S.lap + Math.max(1, Math.ceil(Math.max(0, run.lightsOut + run.sessionDuration - S.t) / lapSecNow))
      : run.race ? run.pushLaps + 1 : run.pushLaps;
    pb.wxLast = { hr, t: S.t, lap: S.lap, laps: lastLap };
    if (!pb.wxTextAt || nowMs0 - pb.wxTextAt > 2000) { pb.wxTextAt = nowMs0; $('#h-wx').innerHTML = wxNowHtml(mods.SIM, pb.msg.forecast, hr, cn); }
    const nowMs = performance.now();
    if (!pb.wxAt || nowMs - pb.wxAt > 1500) { pb.wxAt = nowMs; view.setConditions(cn, hr); }
    // laps
    const L = run.laps, lp = S.lap, race = pb.msg.kind === 'race';
    let start = 0, label = S.t < pb.lightsOut + 1 ? _t('ap_pre') : _t(race ? 'ap_lapn' : 'ap_outlap', { n: 1, m: run.pushLaps + 1 });
    if (lp >= 0) { const rec = L.find(l => l.n === lp); start = rec ? rec.t0 : lapStartOf(lp); label = race ? _t('ap_lapn', { n: lp + 1, m: run.pushLaps + 1 }) : lp === 0 ? _t('ap_outlap') : _t('ap_lapn', { n: lp, m: run.pushLaps }); }
    if(pb.msg.duration&&lp>=1){const phase=pb.msg.weekend?.phase||(pb.msg.kind==='qualifying'?'qualifying':'practice');label=_t(phase==='qualifying'?'ap_qual_lap':'ap_practice_lap',{n:lp});}
    $('#h-session-clock').textContent=sessionClock(S.t);
    $('#h-lap').dataset.n = Math.max(0, race ? lp + 1 : lp); if (pb.msg.duration) delete $('#h-lap').dataset.m; else $('#h-lap').dataset.m = race ? run.pushLaps + 1 : run.pushLaps;
    $('#h-lap').textContent = (race ? '🏁 ' : '') + label + (S.pit === 1 || S.pit === 2 ? ' · 🅿' : '');
    // A lap that cannot count is not timed: the out lap, a deleted lap, the lap into the box, the garage.
    const ownStatus = race ? 'flying' : trackStatusAt(run, S.t);
    if (ownStatus === 'charge') $('#h-lap').textContent += ' · ' + _t('ap_status_charge');
    $('#h-time').textContent = lp >= 0 && !untimed(ownStatus) ? lapStr(Math.max(0, S.t - start)) : '–:––.–––';
    const both = bothTiming(S.t, lp), timing = both.mine; mateTiming = both.mate;
    const practice = isPracticeSession(pb.msg), solo = soloSession(pb.msg);
    const showLapSplits = practice || pb.msg.kind === 'qualifying' || pb.msg.weekend?.phase === 'qualifying';
    // With a field (qualifying, league practice) the gaps are to the best lap of the session; alone, to the car's own best.
    const sessionBest = showLapSplits ? mods.TIMING.sessionBestLap(
      recordField(), S.t, pb.lightsOut, timing.bestLapData, mateTiming?.bestLapData
    ) : null;
    Object.assign(secColors,timing.colors);
    if ((lp >= 1 || race && lp >= 0) && timing.invalid && ownStatus !== 'charge') $('#h-lap').textContent += ' · ' + _t('ap_lap_deleted');
    const deltaText = d => d == null ? '—' : (d > 0 ? '+' : d < 0 ? '−' : '±') + Math.abs(d).toFixed(3);
    const cumStr = x => x == null ? '—' : x >= 60 ? lapStr(x) : x.toFixed(3);
    // In a practice the reference is the driver's own best on the tyre of the lap: the sector, the first two together
    // and the best lap, whichever tyres it was set on.
    const practiceCar = result => result === mateTiming && cars.length > 1 ? cars[1 - carIdx] : cars[carIdx];
    const practiceReference = (cells, result) => {
      const car = practiceCar(result), ref = car?.msg?.practice_ref;
      if (!ref || !isPracticeSession(car.msg)) return null;
      const tyre = cells.find(Boolean)?.compound || compoundAt(car, S.t);
      return { sectors: [0, 1, 2].map(i => mods.TIMING.practiceRefSector(ref, tyre, i)), lap: mods.TIMING.practiceRefLap(ref, tyre) };
    };
    const splitsOf = (cells, result) => mods.TIMING.lapSplits(
      cells, practiceReference(cells, result) || mods.TIMING.bestSectorReference(cells, result.overallBests, sessionBest?.time ?? result.bestLap), result.completed.find(l => l.n === cells[2]?.lap)?.time
    );
    const buildSecs = (cells, live, result = timing) => {
      if (showLapSplits) return splitsOf(cells, result).map((split, i) => {
        const mark = cells[i], current = live && S.sec === i && lp >= 0;
        return {cls:'sc '+(mark ? split.color : current ? 'cur' : ''), b:splitTime(split.best, i),
          em:mark ? mark.valid ? splitTime(split.actual, i)+' '+deltaText(split.delta) : '✖' : current ? '…' : ''};
      });
      let refCum = 0, myCum = 0, refOk = true, myOk = true;
      return [0,1,2].map(i => {
        const mark=cells[i];
        const ref = mark ? mark.valid ? (mark.delta == null ? mark.time : mark.time - mark.delta) : null : result.overallBests[i];
        refOk = refOk && ref != null; refCum += ref ?? 0;
        myOk = myOk && !!mark && mark.valid; myCum += mark?.valid ? mark.time : 0;
        return {cls:'sc '+(mark ? mark.color : live && S.sec === i && lp >= 0 ? 'cur' : ''),b:cumStr(refOk ? refCum : null),
          em:mark ? mark.valid ? myOk ? cumStr(myCum)+' '+deltaText(refOk ? myCum-refCum : null) : '✖' : '✖' : live && S.sec === i && lp >= 0 ? '…' : ''};
      });
    };
    const shownCells = mods.TIMING.displayedSectors(timing, S.t);
    const shown = buildSecs(shownCells, shownCells === timing.cells);
    sectorState($('#h-secs'), untimed(ownStatus) && !mods.TIMING.heldLap(timing.completed, S.t) ? ownStatus : null);
    for (let i=0;i<3;i++) {
      const el=$('#hs'+i),x=shown[i];
      el.className=x.cls;
      el.querySelector('b').textContent=x.b;
      el.querySelector('em').textContent=x.em;
    }
    paintMateTimer(mateTiming, buildSecs);
    const last = $('#h-last');
    if (last) {
      const lastL = timing.completed.findLast(l => !l.out);
      last.textContent = lastL ? _t('ap_last')+' '+lapStr(lastL.time)+(!lastL.valid || lastL.pit || lastL.pen ? ' ✖' : '')+(lastL.pen ? ' +'+lastL.pen+'s' : '')+(!practice && timing.bestLap != null ? ' · '+_t('ap_best')+' '+lapStr(timing.bestLap) : '') : '';
    }
    if (spectate) {
      // the classification stays the one of our own car, whoever is watched
      const own = cars[carIdx], ownLap = lapAtT(own.run, pb.t);
      const ownBase = withPractice(solo ? {} : { ...own.sec, field: recordField(), offset: pb.lightsOut, own: ownSectors(), from: partFrom() }, own);
      const ownTiming = mods.TIMING.qualifyingTiming(own.run, pb.t, ownLap, ownBase);
      paintOrder(ownTiming.bestLap, ownTiming, { ...S, t: pb.t, lap: ownLap }, showLapSplits ? mods.TIMING.sessionBestLap(recordField(), pb.t, pb.lightsOut, ownTiming.bestLapData, mateTiming?.bestLapData) : null);
    } else paintOrder(timing.bestLap,timing,S,sessionBest);
    paintGoalNotes();
    const latest=timing.latest, bn=$('#h-banner');
    if (latest && latest.valid && S.t-latest.t < 3) {
      const split = showLapSplits ? splitsOf(timing.cells, timing)[latest.sec] : null;
      bn.hidden=false; bn.className='ap-banner sec-'+(split?.color || latest.color);
      bn.textContent='S'+(latest.sec+1)+'  '+(split ? splitTime(split.actual, latest.sec) : secStr(latest.time))+'  '+deltaText(split ? split.delta : latest.delta);
    }
    const ban = $('#h-banner');
    if (latest && latest.valid && S.t-latest.t < 3) { /* the current lap's sector result */ }
    else {
      const ev = run.events.filter(e => e.t <= S.t && e.t > S.t - 4 && ['spin', 'crash', 'limits', 'error', 'failure', 'pit-in', 'pit-stop', 'recovering', 'rejoined', 'recovery', 'garage', 'fuel'].includes(e.type));
      if (ev.length) { const e = ev[ev.length - 1]; ban.hidden = false; ban.className = 'ap-banner'; ban.textContent = e.type === 'failure' ? _t('ap_ev_failure', { part: _t('ap_part_' + e.part) }) : e.type === 'limits' && pb.msg.kind === 'race' ? _t('ap_ev_penalty') : (e.type === 'crash' && e.heavy ? _t('ap_ev_crash_h') : _t('ap_ev_' + e.type.replace('-', '_'))); }
      else if (S.pit === 3) { ban.hidden=false; ban.className='ap-banner'; ban.textContent=_t('ap_ev_recovery'); }
      else if (!(pb.sent && run.done)) ban.hidden = true;
    }
  }
  // the team's other car, as it stands in the timing now
  function mateRows() {
    if (cars.length < 2) return [];
    const o = cars[1 - carIdx], t = pb.t, r = o.run;
    const clean = r.laps.filter(l => l.t0 + l.time <= t + 1e-6 && l.valid && !l.out && !l.pit && !l.pen);
    return [{ id: o.key||'mate', name: o.name, compound: r.pits.findLast(p => p.t <= t)?.compound || o.msg.compound, status: trackStatusAt(r, t), best: clean.length ? Math.min(...clean.map(l => l.time)) : null, cells: mods.TIMING.classificationSectors(mateTiming) }];
  }
  // What a car is doing at a moment of the replay, outside a race: in the garage, on an out lap, a timed lap,
  // a deleted lap or the lap into the box. Only a timed lap shows its sectors.
  const trackStatusAt = (r, t) => {
    // a car whose session has ended for good (out of the qualifying, retired, not repairable) says it is out
    if (r && !r.race && r.done && (r.knocked || r.dnf) && t >= (r.finishT || 0)) return 'knocked';
    if (!r || r.done && t >= (r.finishT || 0) || t < (r.lightsOut || 0)) return 'pit';
    const n = r.frames.length / r.FRAME, a = Math.max(0, Math.min(n - 1, Math.floor(t * 30))) * r.FRAME;
    if (r.frames[a + 30] === 2 || r.frames[a + 30] === 3) return 'pit';
    if (r.race) return 'flying';
    const e = r.events.findLast(x => x.type === 'lapkind' && x.t <= t + 1e-6);
    return ({ push: 'flying', out: 'out', in: 'in', void: 'void', charge: 'charge' })[e ? e.kind : 'out'] || 'flying';
  };
  const untimed = status => status !== 'flying';
  // Phone: the left side belongs to the classification; the cars on a flying lap, with their sectors, stand on the right,
  // under the instruments already there and above the radio, and only as many as fit.
  function placeRivalCards(active) {
    const view = active.closest('.ap-view'), cards = [...active.children].filter(c => !c.classList.contains('leaving'));
    cards.forEach(c => c.style.removeProperty('display'));
    if (innerWidth > 640 || !view) { active.style.removeProperty('top'); return; }
    const vr = view.getBoundingClientRect();
    let top = 0;
    for (const el of view.querySelectorAll('.ap-hud-r, .ap-hud-t')) {
      const r = el.getBoundingClientRect();
      if (r.height && r.left + r.width / 2 > vr.left + vr.width / 2) top = Math.max(top, r.bottom - vr.top);
    }
    active.style.top = (top ? top + 6 : 56) + 'px';
    // whatever stands below the cards on the right sets how far down they may go
    const stop = [view.querySelector('.ap-radio'), view.querySelector('.ap-phone-switch'), view.querySelector('.ap-ctl')].map(el => { const r = el && el.getBoundingClientRect(); return r && r.height && r.top - vr.top > top ? r.top - vr.top : Infinity; });
    const limit = Math.min(...stop, vr.height) - 6;
    for (const c of cards) if (c.getBoundingClientRect().bottom - vr.top > limit) c.style.display = 'none';
  }
  function paintOrder(best,timing=null,state=null,sessionBest=null) {
    const host=$('#h-order'); if (!host || !pb.msg) return;
    const cells = mods.TIMING.classificationSectors(timing);
    if(pb.msg.timing_field){
      const tick=Math.floor(pb.t*10);
      if(host._timingTick===tick&&host._timingBest===best)return;
      host._timingTick=tick;host._timingBest=best;
      host.closest('.ap-tower').classList.add('ap-session-tower');
      host.closest('.ap-view')?.classList.add('ap-rival-cards');
      const teamMarks = [...(timing?.marks || []), ...(mateTiming?.marks || [])].map(m => ({...m,t:m.t-pb.lightsOut}));
      const elapsed=Math.max(0,pb.t-pb.lightsOut),field=koField();
      let rows=mods.TIMING.sessionClassification(field,elapsed,cars[carIdx]?.name||G.driver.name,best,teamMarks,mateRows(),cars[carIdx]?.key||'player',soloSession(pb.msg),G.team?.team_name||'');
      if(koState){
        // in parts: the time in the part that is being driven, and the cars that are out keep their places
        const known=mods.TIMING.knockoutPart(koState.ko,koState.decided,elapsed).known,laps=new Map(field.map(b=>[b.id,fieldKoLaps(b,elapsed)]));
        for(const c of cars)laps.set(c.key,teamKoLaps(c.run,pb.t));
        const ownKey=cars[carIdx]?.key||'player',status=new Map(rows.map(r=>[r.pid,r.status]));
        rows=mods.TIMING.knockoutRows(rows,laps,koState.ko,known,ownKey);
        // our own rows get their status below; keep it there for the one that is out
        for(const r of rows)if(r.mine&&!r.knocked)r.status=status.get(r.pid);
      }
      const own=rows.find(r=>r.mine),caption=$('#h-own-position');
      const delta=x=>x==null?'—':'+'+x.toFixed(3);
      caption.hidden=false;const ownText=_t('ap_position',{n:own.position,m:rows.length})+' · '+delta(own.gap);if(caption.textContent!==ownText)caption.textContent=ownText;
      const head=host.closest('.ap-tower').querySelector('.ap-tower-head span'),heading=_t('ap_best')+' / '+_t('ap_gap');if(head.textContent!==heading)head.textContent=heading;
      scStep(rows,elapsed);
      const ownRow=rows.find(r=>r.mine);
      const ownRun=cars[carIdx]?.run||run,pit=ownRun.pits.findLast(p=>p.t<=pb.t);
      Object.assign(ownRow,{compound:pit?.compound||cars[carIdx]?.msg.compound||pb.msg.compound,status:ownRow.knocked?'knocked':trackStatusAt(ownRun,pb.t),cells});
      const tyre=r=>`<i class="ap-tyre-badge tyre-${esc(r.compound||'M')}" title="${esc(_t('ap_c_'+(r.compound||'M')))}">${esc(r.compound||'M')}</i>`;
      const status=r=>_t('ap_status_'+(r.status||'pit'));
      const code=r=>r.status==='knocked'?'✕':r.status==='pit'?'P':r.status==='out'?'↗':r.status==='in'?'↘':'●';
      const bars=r=>untimed(r.status)?`<span class="ap-rival-state">${esc(status(r))}</span>`:`<span class="ap-sector-bars">${[0,1,2].map(i=>`<i class="${r.cells?.[i]?.color||''}" title="S${i+1}${r.cells?.[i]?' '+secStr(r.cells[i].time):''}"></i>`).join('')}</span>`;
      // the team: its logo in a column of its own, between the place and the name, and its name small under the driver
      const teamOf=r=>r.mine||r.teammate?(r.team||_t('ap_your_team')):r.team;
      const teamLogo=r=>{const tn=teamOf(r);if(!tn)return '<i class="ap-team-logo"></i>';const lg=(r.mine||r.teammate?myLogo():teamLogoOf(tn)).trim();return `<i class="ap-team-logo" title="${esc(tn)}">${esc(lg)}</i>`;};
      const teamTag=r=>{const tn=teamOf(r);return tn?`<small class="ap-rival-team">${esc(tn)}</small>`:'';};
      const rowHtml=r=>`<b>${r.position}</b>${teamLogo(r)}<span class="ap-rival-info"><span class="ap-rival-name">${esc(personName(r))}${teamTag(r)}</span><span class="ap-rival-meta"><i class="ap-track-status" aria-label="${esc(status(r))}">${code(r)}</i>${bars(r)}</span></span><span class="ap-tyre-col">${tyre(r)}</span><strong>${lapStr(r.best)}<small>${delta(r.gap)}</small></strong>`;
      // Keyed rows slide to their new place; a driver who climbs is lifted and lit, and a long climb takes longer so it can be followed.
      const rh=innerWidth<=650?46:52,keep=host._rows||(host._rows=new Map()),ids=new Set(rows.map(r=>r.pid));
      host.classList.add('ap-session-order');host.style.setProperty('--rh',rh+'px');let spacer=host.querySelector(':scope > .ap-order-spacer');
      if(!spacer){spacer=document.createElement('div');spacer.className='ap-order-spacer';host.prepend(spacer);}
      spacer.style.height=rows.length*rh+'px';
      for(const [pid,el] of keep) if(!ids.has(pid)){el.remove();keep.delete(pid);}
      rows.forEach((r,i)=>{
        let el=keep.get(r.pid);
        if(!el||el.parentNode!==host){el=document.createElement('div');el.className='ap-order-row';el._i=i;el.style.setProperty('--i',i);keep.set(r.pid,el);host.insertBefore(el,host.querySelector(':scope > .ap-order-pin'));}
        if(el._i!==i){
          const d=Math.abs(el._i-i);el.style.transitionDuration=Math.min(1.8,.45+.12*d)+'s';
          if(i<el._i){el.classList.add('gain');clearTimeout(el._gain);el._gain=setTimeout(()=>el.classList.remove('gain'),Math.min(1.8,.45+.12*d)*1000+500);}
          el._i=i;el.style.setProperty('--i',i);
        }
        el.dataset.teamCar=r.pid;el.dataset.trackStatus=r.status||'pit';el.classList.toggle('mine',!!r.mine);el.classList.toggle('teammate',!!r.teammate);el.classList.toggle('watched',spectate?.id===r.pid);el.classList.toggle('watchable',!r.mine&&!r.teammate&&!!pb.msg.timing_field?.find(x=>x.id===r.pid&&x.replay));
        const html=rowHtml(r);if(el._html!==html){el.innerHTML=html;el._html=html;}
        const title=r.name+(r.team?' · '+r.team:'')+' · '+status(r);if(el.title!==title)el.title=title;
      });
      mods.DIVISION.focusClassification(host,state?.lap);
      const active=$('#h-active-rivals');
      if(active){
        active.style.bottom=(host.closest('.ap-view').querySelector('.ap-ctl').offsetHeight+10)+'px';
        // Three places, held until the lap that was started in them is over: nobody is swapped out half way.
        // A free place goes to the fastest rival on a flying lap, and while nobody has a time yet to the one who left first.
        const now=Math.max(0,pb.t-pb.lightsOut);
        if(active._t==null||now<active._t-.5)active._slots=[];
        active._t=now;
        const slots=active._slots||(active._slots=[]),byId=new Map(rows.map(r=>[r.pid,r]));
        for(let i=slots.length-1;i>=0;i--){
          const slot=slots[i],r=byId.get(slot.pid);
          if(!r){slots.splice(i,1);continue;}
          if(now>=slot.lapEnd+mods.TIMING.SECTOR_HOLD_SECONDS)slots.splice(i,1);
        }
        if(slots.length<3){
          const taken=new Set(slots.map(x=>x.pid)),timed=rows.some(r=>!r.mine&&r.best!=null);
          rows.filter(r=>!r.mine&&r.status==='flying'&&r.lapEnd!=null&&!taken.has(r.pid))
            .sort((a,b)=>(timed?(a.best??Infinity)-(b.best??Infinity):0)||a.lapStart-b.lapStart||String(a.pid).localeCompare(String(b.pid)))
            .slice(0,3-slots.length).forEach(r=>slots.push({pid:r.pid,lapEnd:r.lapEnd}));
        }
        const cumStr=x=>x==null?'—':x>=60?lapStr(x):x.toFixed(3),deltaText=d=>d==null?'—':(d>0?'+':d<0?'−':'±')+Math.abs(d).toFixed(3);
        const body=r=>{
          const cum=r.cells.reduce((sum,c)=>sum+(c?.time ?? 0),0);
          const splits=mods.TIMING.lapSplits(r.cells,mods.TIMING.bestSectorReference(r.cells,timing.overallBests,sessionBest?.time ?? timing.bestLap),r.lapTime).map((s,i)=>({
            color:s.color,time:splitTime(s.actual,i),ref:splitTime(s.best,i),
            gap:r.cells[i] ? (r.cells[i].valid ? deltaText(s.delta) : '✖') : ''
          }));
          const name=esc(personName(r));
          if(r.status==='void'){
            const label=`<div class="ap-sec-state">${esc(_t('ap_status_void'))}</div>`;
            const short=esc(Array.from(String(r.name).replace(/[\u{1F1E6}-\u{1F1FF}]/gu,'').trim()).slice(0,3).join(''));
            const head=`<div class="ap-ph-who" title="${name}">${r.position??''} ${short}</div><div class="ap-laptime">–:––.–––</div>`;
            return `<div class="ap-rival-timer">${head}<div class="ap-sectors idle">${label}</div></div>
              <div class="ap-rival-timer ap-rival-detail">${head}${tyre(r)}<div class="ap-sectors ap-sector-expanded idle">${label}</div></div>
              <div class="ap-rival-card-head"><b>${r.position??''} ${name}</b>${tyre(r)}</div><div class="ap-rival-splits idle">${label}</div>`;
          }
          const shortName=esc(Array.from(String(r.name).replace(/[\u{1F1E6}-\u{1F1FF}]/gu,'').trim()).slice(0,3).join(''));
          const timerHeader=`<div class="ap-ph-who" title="${name}">${r.position??''} ${shortName}</div><div class="ap-laptime">${r.cells?.[0]?cumStr(cum):'—'}</div>`;
          return `<div class="ap-rival-timer">${timerHeader}<div class="ap-sectors">${splits.map(s=>`<div class="sc ${s.color}"></div>`).join('')}</div></div>
            <div class="ap-rival-timer ap-rival-detail">${timerHeader}${tyre(r)}<div class="ap-sectors ap-sector-expanded">${splits.map((s,i)=>`<div class="sc ${s.color}"><small>S${i+1}</small><b>${s.ref}</b><em>${s.gap?s.time+' '+s.gap:''}</em></div>`).join('')}</div></div>
            <div class="ap-rival-card-head"><b>${r.position??''} ${name}</b>${tyre(r)}</div><div class="ap-rival-splits">${splits.map((s,i)=>`<div class="${s.color}"><small>S${i+1}</small><b>${s.ref}</b><em>${s.gap?s.time+' '+s.gap:''}</em></div>`).join('')}</div>`;
        };
        if(!active._tap){
          active._tap=true;
          active.addEventListener('click',e=>{
            const card=e.target.closest('.ap-rival-card:not(.leaving)');
            if(!card||innerWidth>640)return;
            const on=!card.classList.contains('open');
            active.querySelector('.ap-rival-card.open:not(.leaving)')?.classList.remove('open');
            active.closest('.ap-view').classList.remove('ap-hud-open');
            if(on)card.classList.add('open');
          });
        }
        // Cards are kept per rival: a new one slides in, one that has finished its last sector stays readable, then fades out while the next ones close the gap.
        const els=active._els||(active._els=new Map()),wanted=new Set(slots.map(x=>x.pid));
        for(const [pid,el] of els) if(!wanted.has(pid)){
          els.delete(pid);el.classList.add('leaving');el.addEventListener('animationend',()=>el.remove(),{once:true});setTimeout(()=>el.remove(),1200);
        }
        slots.forEach(x=>{
          const r=byId.get(x.pid);let el=els.get(x.pid);
          if(!el){el=document.createElement('div');el.className='ap-rival-card entering';el.style.setProperty('--enter-delay',(active.querySelector('.ap-rival-card.leaving')?.6:0)+'s');els.set(x.pid,el);active.appendChild(el);el.addEventListener('animationend',()=>el.classList.remove('entering'),{once:true});}
          const html=body(r);if(el._html!==html){el.innerHTML=html;el._html=html;}
        });
        placeRivalCards(active);
      }
      return;
    }
    // Room bests belong to a player across runs, not to either car in this session.
    // Watching another car must only change the highlight, never its time or tie-break.
    const pid=pb.msg.pid, rows=multi ? board.filter(r => r.pid !== pid).map(r => ({...r,best:peers[r.pid]?.best ?? r.best})) : [];
    rows.push({pid:cars[carIdx]?.key||'player',name:cars[carIdx]?.name || pb.msg.name || G.driver.name || _t('ap_you'),best,mine:true,cells});
    for(const t of mateRows())rows.push({pid:t.id,name:t.name,best:t.best,teammate:true,cells:t.cells});
    rows.sort((a,b) => (a.best ?? Infinity)-(b.best ?? Infinity) || String(a.pid).localeCompare(String(b.pid)));
    host.innerHTML=rows.map((r,i) => `<div data-team-car="${esc(r.pid)}" class="ap-order-row ${r.mine ? 'mine' : ''}${r.teammate ? ' teammate' : ''}"><b>${i+1}</b><span>${esc(personName(r))}</span>${r.cells?`<span class="ap-sector-bars">${[0,1,2].map(i=>`<i class="${r.cells[i]?.color||''}"></i>`).join('')}</span>`:''}<strong>${lapStr(r.best)}</strong></div>`).join('');
    mods.DIVISION.focusClassification(host,state?.lap);
  }
  function lapStartOf(n) { const l = run.laps.find(x => x.n === n - 1); return l ? l.t0 + l.time : 0; }

  // ── the pit box: first what the car did, then what the rules allow you to change ──
  const TYRE_NAMES = ['FL', 'FR', 'RL', 'RR'];
  const wearCol = w => (w < 0.4 ? '#4fd18b' : w < 0.62 ? '#f2c230' : w < CLIFF ? '#ff9a4d' : '#ff5a5a');
  // The team's advised range for each setting: the bar shows the range, the marker where the car is now.
  function sugBarsHtml(sug) {
    return sug.items.slice(0, 7).map(it => {
        const span = it.max - it.min, lo = (it.lo - it.min) / span * 100, hi = (it.hi - it.min) / span * 100, cur = (it.cur - it.min) / span * 100;
        const fmt = v => (it.step < 1 ? (+v).toFixed(1) : Math.round(v)) + (it.unit ? ' ' + it.unit : '');
        return `<div class="ap-sug${it.inRange ? ' ok' : ''}"><div class="ap-set-h"><label>${esc(_t('ap_s_' + it.key))}</label><output>${it.inRange ? '✓ ' + esc(_t('ap_an_in_range')) : (it.move > 0 ? '▲ ' : '▼ ') + esc(_t('ap_an_move', { lo: fmt(it.lo), hi: fmt(it.hi) }))}</output></div>
          <div class="ap-sugbar"><i style="left:${lo}%;width:${Math.max(2, hi - lo)}%"></i><b style="left:${cur}%" title="${esc(fmt(it.cur))}"></b>${it.prior != null ? `<u style="left:${(it.prior - it.min) / span * 100}%" title="★ ${esc(fmt(it.prior))}"></u>` : ''}</div></div>`;
    }).join('');
  }

  function analysisHtml(an, locked) {
    const rows = an.rows.filter(r => !r.out).slice(-6);
    const bal = u => (u > 0.012 ? _t('ap_an_under') : u < -0.012 ? _t('ap_an_over') : _t('ap_an_neutral'));
    const table = rows.length ? `<div class="ap-scroll"><table class="ap-table ap-an-table"><tr><th>#</th><th>${esc(_t('ap_time_h'))}</th><th>${esc(_t('ap_an_balance'))}</th><th>${esc(_t('ap_an_locks'))}</th><th>${esc(_t('ap_an_spin'))}</th><th>${esc(_t('ap_an_temps'))}</th><th>${esc(_t('ap_an_wear_lap'))}</th></tr>${rows.map(r => `<tr class="${r.valid ? '' : 'inv'}"><td>${r.n}</td><td>${lapStr(r.time)}${r.pit ? ' 🅿' : ''}</td>
        <td>${r.m ? esc(bal(r.m.us)) : '–'}</td><td>${r.m ? r.m.lockF.toFixed(1) + ' / ' + r.m.lockR.toFixed(1) + ' s' : '–'}</td><td>${r.m ? r.m.spin.toFixed(1) + ' s' : '–'}</td>
        <td>${r.m ? Math.round(r.m.tAvg.reduce((a, b) => a + b, 0) / 4) + '°' : '–'}</td><td>${(r.wearDelta.reduce((a, b) => a + b, 0) / 4 * 100).toFixed(1)}%</td></tr>`).join('')}</table></div>` : `<p class="ap-hint">${esc(_t('ap_an_no_data'))}</p>`;
    const ty = an.tyres, tiles = ty.wear.map((w, i) => {
      const left = 100 - Math.round(Math.max(0, Math.min(1, w)) * 100);
      return `<div class="ap-tyretile"><small>${TYRE_NAMES[i]}</small><b style="color:${wearCol(w)}">${left}%</b><div class="ap-meter"><i style="width:${left}%;background:${wearCol(w)}"></i></div><em>${Math.round(rows.length ? rows[rows.length - 1].tyreT[i] : 0)}°</em></div>`;
    }).join('');
    const tyreBlock = `<h3>${esc(_t('ap_an_tyres'))} · ${esc(_t('ap_c_' + ty.compound))} · ${esc(_t('ap_hud_left'))}</h3><div class="ap-tyretiles">${tiles}</div>
      <p class="ap-hint">${ty.samples ? esc(_t('ap_an_tyre_rate', { rate: (ty.mean * 100).toFixed(1), n: ty.samples })) + (ty.lapsLeft != null && FX && FX.tyreErr(lvl('strategist')) != null ? ' ' + esc(_t('ap_an_laps_left', { n: lapsSpan(ty.lapsLeft, FX.tyreErr(lvl('strategist'))) })) : '') : esc(_t('ap_an_no_data'))}</p>`;
    let sug = '';
    if (locked) sug = `<p class="ap-hint">${esc(_t('ap_an_locked'))}</p>`;
    else if (an.sug.n || an.sug.items.length) {
      const items = sugBarsHtml(an.sug);
      sug = `<h3>${esc(_t('ap_an_suggest_title'))}</h3><p class="ap-hint">${esc(an.sug.n ? _t('ap_an_suggest_hint', { n: an.sug.n }) : _t('ap_an_prior_hint'))}</p><div class="ap-sugs">${items}</div>`;
    }
    return table + tyreBlock + sug;
  }

  // The parts of the car at the box: how each stands (its wear and what the crashes did) and which spares of the team's
  // warehouse can go on instead. Nothing is repaired on the spot; a part that is not changed is repaired in the garage.
  const PART_ORDER = ['frontWing', 'rearWing', 'floor', 'suspension', 'brakes', 'engine', 'gearbox', 'battery'];
  const SWAP_SECONDS = { frontWing: 4, rearWing: 4, floor: 10, suspension: 10, brakes: 8, battery: 8, engine: 15, gearbox: 15 };
  const hurt = k => run.partDamage?.[k] || 0;
  const usedSpares = () => new Set(cars.flatMap(c => (c.run.swaps || []).map(x => x.unit)));
  // during a race weekend a better design than the one the car began it with is not offered
  const sparesOf = k => { const used = usedSpares(), carId = cars[carIdx]?.msg.car_id; return (G.warehouse.parts || []).filter(u => u.part === k && u.wear < 0.98 && !used.has(u.id) && !(u.weekend_locked_cars || []).includes(carId)); };
  const spareLabel = u => _t('ap_pit_spare', { ver: u.ver || 1, left: Math.round((1 - u.wear) * 100) });
  function carConditionHtml() {
    const rows = PART_ORDER.map(k => {
      const wear = pb.msg.parts?.[k] || 0, dmg = hurt(k), left = Math.max(0, 1 - wear - dmg), spares = sparesOf(k);
      const fix = spares.length
        ? `<label class="ap-service-option">${esc(_t('ap_pit_swap'))} <select data-swap="${k}"><option value="">${esc(_t('ap_pit_keep'))}</option>${spares.map(u => `<option value="${esc(u.id)}">${esc(spareLabel(u))}</option>`).join('')}</select><b>${SWAP_SECONDS[k]} s</b></label>`
        : `<p class="ap-hint">${esc(_t('ap_pit_no_spare'))}</p>`;
      return `<div class="ap-set"><div class="ap-set-h"><label>${esc(_t('ap_part_' + k))}</label><output style="color:${healthCol(1 - left)}">${Math.round(left * 100)}%${dmg > 0.005 ? ' · ' + esc(_t('ap_pit_damaged', { n: Math.round(dmg * 100) })) : ''}</output></div><div class="ap-meter"><i style="width:${Math.round(left * 100)}%;background:${healthCol(1 - left)}"></i></div>${fix}</div>`;
    }).join('');
    return `<div id="ap-pit-parts"><h3>${esc(_t('ap_pit_condition'))}</h3><p class="ap-hint">${esc(_t('ap_pit_condition_hint'))}</p>${rows}<p class="ap-warn" id="ap-pit-must-repair" hidden>${esc(_t('ap_pit_must_repair'))}</p></div>`;
  }
  // part -> unit id for every spare chosen; the same unit cannot go on two parts, and each part has its own list
  const swapChoice = () => Object.fromEntries([...document.querySelectorAll('#ap-pitpanel [data-swap]')].filter(i => i.value).map(i => [i.dataset.swap, i.value]));
  const swapTime = r => Object.keys(r || {}).reduce((a, k) => a + (SWAP_SECONDS[k] ?? 10), 0);
  // The car's overall damage after the chosen swaps: too much and it cannot go back out.
  function projectedDamage(r) {
    const all = Object.values(run.partDamage || {}).reduce((a, b) => a + b, 0), left = Object.keys(run.partDamage || {}).filter(k => !(r || {})[k]).reduce((a, k) => a + run.partDamage[k], 0);
    return all > 0 ? run.damage * left / all : 0;
  }

  function openPit() {
    pitModal = true; pb.skip = false; pb.speed = 1; markSpeed();
    const M = mods, weekend = !!pb.msg.tyres, locked = !!pb.msg.locked_setup;
    const cur = run.compoundNow, s = run.setup, rec = recShown(run.condNow || cond(pb.msg.hour));
    const rows = M.ANALYSIS.lapRows(run), an = { rows, tyres: M.ANALYSIS.tyreStats(rows, run), sug: adviceFor(M.ANALYSIS, run, rows, pb.msg.track, run.condNow || cond(pb.msg.hour)) };
    const sugOf = k => an.sug.items.find(x => x.key === k);
    // Every set of the weekend can go on except the one on the car; a set taken off earlier in this session goes back
    // with the wear it came off with.
    const log = run.tyreLogNow ? run.tyreLogNow() : [], onCar = run.mount?.id ?? pb.msg.tyre_set?.id;
    const wearNow = Object.fromEntries(log.map(e => [e.set, e.wear]));
    const freshSets = weekend ? { tyres: (pb.msg.tyres || []).filter(t => t.id !== onCar).map(t => wearNow[t.id] ? { ...t, wear: wearNow[t.id].slice(), runs: (t.runs || 0) + 1 } : t) } : null;
    let pc = 'keep', pset = null;
    const sliderHtml = k => {
      const d = G.defs.find(x => x.key === k), sg = sugOf(k), band = sg ? `<i class="ap-rngband" aria-hidden="true" style="left:${(sg.lo - d.min) / (d.max - d.min) * 100}%;width:${Math.max(2, (sg.hi - sg.lo) / (d.max - d.min) * 100)}%"></i>` : '';
      return `<div class="ap-set"><div class="ap-set-h"><label>${esc(_t('ap_s_' + k))}</label><output>${fmtSet(d, s[k])}</output></div><div class="ap-step"><button type="button" class="ap-nudge" data-nudge="-1" aria-label="−">−</button><div class="ap-rng${sg ? ' has-advice' : ''}">${band}<input type="range" data-pk="${k}" min="${d.min}" max="${d.max}" step="${d.step}" value="${s[k]}"></div><button type="button" class="ap-nudge" data-nudge="1" aria-label="+">+</button></div>${k === 'engine' ? `<p class="ap-hint">${esc(_t('ap_h_engine'))}</p>` : ''}</div>`;
    };
    const sl = (locked ? [] : PIT_SET).map(sliderHtml).join(''), pr = (locked ? [] : ['pressF', 'pressR', 'camberF', 'camberR']).map(sliderHtml).join('');
    const tyreChoice = weekend
      ? `<div class="ap-setrow"><button class="ap-setchip ap-keepchip on" data-pset="">${mods.DIVISION.keepTyresHtml({ compound: cur, wear: Array.from(run.wear), set: run.mount?.id }, _t)}</button></div>${tyreSetsHtml(freshSets, null, 'data-pset', rec)}`
      : `<div class="ap-comps ap-comps6">${['keep'].concat(G.compounds).map(k => k === 'keep'
        ? `<button class="ap-comp on" data-pc="keep"><b>${esc(_t('ap_pit_keep'))}</b><small>${esc(_t('ap_c_' + cur))}</small></button>`
        : `<button class="ap-comp" data-pc="${k}">${k === rec ? `<span class="ap-rec">★</span>` : ''}<i style="background:${ICON[k]}"></i><b>${esc(_t('ap_c_' + k))}</b><em>${money(G.tyre_cost[k])}</em></button>`).join('')}</div>`;
    const entry = cars[carIdx], car = teamRoster().cars.find(c => c.id === entry?.msg.car_id);
    const carLabel = car ? _t('ap_car_number', { n: car.number }) + (car.name ? ' · ' + car.name : '') : _t('ap_car_number', { n: entry?.key === 'player2' ? 2 : 1 });
    const ov = document.createElement('div'); ov.className = 'ap-pitpanel'; ov.id = 'ap-pitpanel';
    ov.innerHTML = `<div class="ap-pit-in"><div class="ap-pit-heading"><div class="ap-bar"><h2>🅿 ${esc(_t('ap_pit_title'))}</h2><b id="ap-pit-clock" class="ap-pit-clock"></b></div><p class="ap-pit-car"><b>${esc(carLabel)}</b> · ${esc(personName(entry || pb.msg.driver || G.driver))}</p></div>
      <div class="ap-pit-tabs"><button data-ptab="an" class="on">📊 ${esc(_t('ap_pit_tab_analysis'))}</button><button data-ptab="ch">🔧 ${esc(_t('ap_pit_tab_changes'))}</button></div>
      <p class="ap-hint">${esc(_t('ap_pit_hint_running'))}</p>${carConditionHtml()}
      <div id="ap-pit-an">${analysisHtml(an, locked)}</div>
      <div id="ap-pit-ch" hidden>
        <h3>${esc(_t('ap_tyres'))}</h3>${tyreChoice}
        <div class="ap-pit-cols"><div>${sl}</div><div id="ap-pit-pr" hidden>${pr}</div></div>
        <div class="ap-cost"><span id="ap-pit-info"></span><b id="ap-pit-cost"></b></div></div>
      ${run.fuel <= 0 ? `<p class="ap-warn" id="ap-pit-no-fuel">⛽ ${esc(_t('ap_pit_no_fuel'))}</p>` : ''}<button class="ap-btn ap-go" id="ap-pit-go">${esc(_t('ap_pit_release'))}</button>
      <button class="ap-btn ap-ghost ap-pit-retire" id="ap-pit-retire">${esc(_t('ap_pit_retire'))}</button></div>`;
    $('#ap-track .ap-view').appendChild(ov);
    let deciding = false;
    const release = $('#ap-pit-go'), retire = $('#ap-pit-retire');
    const choose = () => (weekend ? !!pset : pc !== 'keep');
    const collect = () => {
      const ch = { swap: swapChoice() }; ov.querySelectorAll('[data-pk]').forEach(i => { ch[i.dataset.pk] = +i.value; });
      if (weekend && pset) { const t = freshSets.tyres.find(x => x.id === pset); ch.set = { id: t.id, compound: t.compound, wear: t.wear }; ch.compound = t.compound; }
      else if (!weekend && pc !== 'keep') ch.compound = pc;
      return ch;
    };
    const info = () => {
      const ch = collect(), wings = ['frontWing', 'rearWing'].filter(k => ch[k]!=null && +ch[k] !== run.setup[k]).length, tyres = choose();
      const bars = ['arbF', 'arbR'].filter(k => ch[k]!=null && +ch[k] !== run.setup[k]).length, dur = 0.5 + swapTime(ch.swap) + (tyres ? 2.0 : 0) + wings * 1.6 + bars * 0.8;
      $('#ap-pit-info').textContent = _t('ap_pit_time', { n: dur.toFixed(1) });
      const price = tyres && !weekend ? G.tyre_cost[pc] : 0;
      $('#ap-pit-cost').textContent = price ? money(price) : '';
      const stillWrecked = projectedDamage(ch.swap) >= 0.85;
      $('#ap-pit-must-repair').hidden = !stillWrecked;
      release.disabled = deciding || run.fuel <= 0 || (price > 0 && G.driver.budget < price) || stillWrecked;
      $('#ap-pit-pr').hidden = !tyres;
    };
    ov.querySelectorAll('[data-ptab]').forEach(b => b.addEventListener('click', () => { ov.querySelectorAll('[data-ptab]').forEach(x => x.classList.toggle('on', x === b)); $('#ap-pit-an').hidden = b.dataset.ptab !== 'an'; $('#ap-pit-ch').hidden = b.dataset.ptab !== 'ch'; }));
    ov.querySelectorAll('[data-pc]').forEach(b => b.addEventListener('click', () => { pc = b.dataset.pc; ov.querySelectorAll('[data-pc]').forEach(x => x.classList.toggle('on', x === b)); info(); }));
    ov.querySelectorAll('[data-pset]').forEach(b => b.addEventListener('click', () => { pset = b.dataset.pset || null; ov.querySelectorAll('[data-pset]').forEach(x => x.classList.toggle('on', x === b)); info(); }));
    nudgeWire(ov);
    ov.querySelectorAll('[data-pk]').forEach(i => i.addEventListener('input', () => { const d = G.defs.find(x => x.key === i.dataset.pk); i.closest('.ap-set').querySelector('output').textContent = fmtSet(d, +i.value); info(); }));
    ov.querySelectorAll('[data-swap]').forEach(i => i.addEventListener('change', info));
    info();
    const closePit = () => { ov.remove(); pitModal = false; pb.playing = true; paintBox(); };
    retire.addEventListener('click', async () => {
      if (deciding) return;
      deciding = retire.disabled = release.disabled = true;
      const confirmed = await confirmGame(_t('ap_pit_retire_confirm'));
      if (!ov.isConnected) return;
      if (!confirmed) { deciding = retire.disabled = false; info(); return; }
      run.service({retire:true});
      saveProgress(true);
      closePit();
      const next = cars.findIndex(c => !c.run.done);
      if (next !== -1) switchCar(next);
    });
    release.addEventListener('click', async () => {
      if (deciding) return;
      const ch = collect(); deciding = retire.disabled = release.disabled = true;
      if (choose() || Object.keys(ch.swap).length) {
        tyreWait = true;
        const ack = new Promise(res => { pitAck = res; });
        send({type:'ap_pit', compound: choose() ? ch.compound : null, set: ch.set ? ch.set.id : undefined, swap: Object.keys(ch.swap).length ? ch.swap : undefined, car: cars[carIdx]?.key });
        const ok = await ack;
        tyreWait = false;
        if (!ok) { notifyGame(_t('ap_no_budget')); deciding = retire.disabled = false; info(); return; }
        if (ch.set) { pb.msg.mounted = [...(pb.msg.mounted || []), ch.set.id]; }
        if (pb.lastAck?.swap) { ch.swap = pb.lastAck.swap; ch.mods = pb.lastAck.mods; }
      }
      run.service(ch);
      closePit();
    });
  }
  let pitAck = null;
  let modeAck = null;

  // ── engine sound and commentary: the speaker button cycles everything / no commentary / nothing, kept in the database ──
  function setSoundMode(mode) {
    sndMode = mode; sndOn = mode !== 'off';
    if (!sndOn) sndStop(); else sndStart();
    api('/sound-mode', { mode }).catch(() => {});
  }
  function sndStart() {
    if(!sndOn||snd||!mods?.AUDIO)return;
    try{snd=mods.AUDIO.createEngineAudio({enabled:sndOn,context:audioContext()});}catch(_){snd=null;}
  }
  function sndUpdate(S) {
    snd?.update({rpm:S.rpm,gear:S.gear,throttle:S.thr,speed:Math.hypot(S.u,S.v),time:S.t,
      camera:view?.camera,playing:pb.playing&&screen==='track'&&!pb.sent&&sndOn&&S.fuel>0&&!finished(run)});
  }
  function sndStop() {if(snd){snd.destroy();snd=null;}}
  // the commentator of a practice or qualifying session: made with the session, fed by the classification
  let sc = null;
  function scStop() {if(sc){sc.c.destroy();sc=null;}}
  function scStep(rows, elapsed) {
    if (!mods?.COMMENTARY || !pb.msg) return;
    if (sc && sc.msg !== pb.msg) scStop();
    const host = $('#ap-track .ap-view'); if (!host) return;
    if (!sc) {
      const scope = qualSession ? 'quali' : isPracticeSession(pb.msg) ? 'practice' : null;
      if (!scope) return;
      sc = { msg: pb.msg, c: mods.COMMENTARY.createCommentary({ race: null, payload: pb.msg, t: _t, host, asset: p => window.asset ? window.asset(p) : p,
        nameOf: id => personName(rowName.get(id) || { id }) || id, enabled: () => sndMode === 'full', scope, water: () => run?.condNow?.water || 0,
        identityOf: id => nameIdentities.get(id) }) };
    }
    rows.forEach(r => rowName.set(r.pid, r));
    sc.c.stepSession({ elapsed, duration: pb.msg.duration, rows });
  }
  const rowName = new Map();

  // ── the run is over: report, then read the result ──
  function finishRun() {
    if (pb.sent) return;
    endReplay();
    stopWatching();
    pb.sent = true;
    if (allRuns().some(r => mods.TIMING.heldLap(r.laps, pb.t))) {
      pb.summaryAt = performance.now() + mods.TIMING.SECTOR_HOLD_SECONDS * 1000;
    }
    sndStop();scStop();
    // fuel burnt per lap on laps without a stop (the outlap excluded), so the team can advise the fuel to load next time
    const fuelPerLap = r => { const used = []; r.laps.forEach((l, i) => { const p = r.laps[i - 1]; if (i >= 1 && p && !l.pit && !p.pit && p.fuel > l.fuel) used.push(p.fuel - l.fuel); }); return used.length ? +(used.reduce((x, y) => x + y, 0) / used.length).toFixed(3) : 0; };
    const reportOf = r => ({ duration: r.finishT ? r.finishT - r.lightsOut : Math.max(0, r.t - r.lightsOut),
      laps: r.laps.map(l => ({ time: l.time, valid: l.valid, invalidated: r.events.some(e => e.lap === l.n && ['limits','crash','recovering','recovery','fuel'].includes(e.type)), out: l.out, sectors: l.sectors, pen: l.pen, pit: l.pit, compound: l.compound,
        drive: { slip: !!l.slip, water: l.water || 0, lock: (l.m?.lockF || 0) + (l.m?.lockR || 0), spin: l.m?.spin || 0, us: l.m?.us || 0 } })),
      fuel_lap: fuelPerLap(r), dnf: r.dnf, impact: r.impact, failed: r.failed, spins: r.spins, bottoming: r.bottomT, race_time: r.raceTime(),
      pits: r.pits.map(p => ({ compound: p.compound, tyres: p.tyres })), final_setup: r.setup, damage_parts: r.partDamage, swap_log: r.swaps, tyre_log: r.tyreLogNow(),
      lights: r.lightsOut, lap0: r.laps[0]?.t0, knocked: r.knocked || undefined });
    if (pb.msg.kind === 'practice') setups[pb.msg.track || curTrack] = { ...cars[0].run.setup };   // the next run starts from where this one ended
    const msg = { type: 'ap_result', session: pb.msg.session, ...reportOf(cars[0].run) };
    if (cars.length > 1) msg.other = reportOf(cars[1].run);
    send(msg);
    const ban = $('#h-banner'); if (ban) { ban.hidden = false; ban.className = 'ap-banner'; ban.textContent = run.dnf ? _t('ap_dnf_' + run.dnf) : _t('ap_chequered'); }
  }

  function onSummary(msg) {
    summary = msg; busy = false;
    G.driver = msg.driver; G.career=msg.career || G.career;G.division=msg.division || G.division;
    if(msg.kind==='d5_race'&&divisionPlayback){paintStatus();divisionPlayback.showResult(msg);load2();return;}
    if(msg.weekend?.phase?.startsWith('fp')&&cars.length)setups[curTrack]={...cars[0].run.setup};
    lastGains = msg.gains; lastPotential = null; tinfo().bests = msg.bests; histTrack = ''; paintStatus();
    const host = $('#ap-track');
    const ov = document.createElement('div'); ov.className = 'ap-sum';
    let selected = 0;
    const show = i => {
      selected = i;
      render(ov, summaryHtml(msg, i));
      drawChart(ov.querySelector('#ap-chart'), cars[i]?.run || run);
    };
    show(selected);
    const playback = pb, trackView = host.querySelector('.ap-view');
    const open = () => {
      if (summary === msg && pb === playback && trackView?.isConnected) trackView.appendChild(ov);
    };
    const wait = (pb.summaryAt ?? 0) - performance.now();
    if (wait > 0) setTimeout(open, wait); else open();
    ov.addEventListener('click', e => {
      const pick = e.target.closest('[data-summary-car]');
      if (pick && ov.contains(pick)) { show(+pick.dataset.summaryCar); return; }
      if (e.target.closest('#ap-s-garage')) { ov.remove(); go(msg.weekend?'division':'garage'); }
      if (e.target.closest('#ap-s-replay')) {
        ov.remove(); switchCar(selected); radioClear(); pb.t = 0; pb.playing = true; pb.sent = true; pb.speed = 1; sec.shown = 0; markSpeed(); sndStart();
      }
    });
    load2();
  }
  async function load2() { const r = await api('/state'); if (r.ok) { const keep = setups; adopt(r.d); setups = keep; G.driver = r.d.driver; paintStatus(); } }

  function comments(simulation = run) {
    const r = simulation.report(), fb = simulation.drv.fb, k = 1 - 0.35 * fb, out = [];
    const T = simulation.P.comp.Topt;
    if (r.dnf === 'crash') out.push('crash');
    if (r.understeer > 0.012 * k + 0.008) out.push('under'); else if (r.understeer < -0.012 * k - 0.008) out.push('over'); else out.push('balanced');
    if (r.lockF > 0.5 * k) out.push('lockF');
    if (r.lockR > 0.25 * k) out.push('lockR');
    if (r.spin > 7 * k) out.push('spin');
    if (r.bottoming > 0.8 * k) out.push('bottom');
    if (r.maxT > T + 16) out.push('hot'); else if (r.minT < T - 28 && simulation.laps.length > 2) out.push('cold');
    if (r.wear > 0.18) out.push('wear');
    if (r.fuelLeft < 0.4) out.push('fuelLow'); else if (r.fuelLeft > 14 && !r.dnf) out.push('fuelHeavy');
    return out;
  }

  function summaryHtml(result, selected = 0) {
    const entry = cars[selected] || cars[0], simulation = entry?.run || run;
    const m = selected === 1 && result.other
      ? { ...result, ...result.other, qualification: result.other.qualification || null }
      : { ...result, cost: result.other ? result.cost - (result.other.cost || 0) : result.cost };
    const reference = entry?.msg || pb.msg;
    const solo = soloSession(reference);
    // A league session is billed with the whole weekend: its money appears only in the weekend's account after the race.
    const weekendBill = !!(reference?.deferred_cost || m.weekend);
    const teammate = result.other ? (selected === 1 ? result.laps : result.other.laps) : [];
    const race = m.kind === 'race',q=m.qualification,fin=m.goal && entry?.msg?.practice_ref ? mods.TIMING.practiceFinalColours(m.laps,entry.msg.practice_ref) : mods.TIMING.finalSectorColours(m.laps,solo ? null : reference?.timing_field,null,teammate);
    const rows = m.laps.map((l, i) => {
      const cells = l.sectors.map((s, n) => `<span class="ap-sc ${fin[i + ':' + n] || ''}">${secStr(s)}</span>`).join('');
      return `<tr class="${l.valid ? (m.best && l.time === m.best.time ? 'best' : '') : 'inv'}"><td>${l.out ? _t('ap_out') : race ? i + 1 : i}</td><td>${lapStr(l.time)}${!l.valid && !l.out ? ' <small class="ap-lap-deleted">'+esc(_t('ap_invalid'))+'</small>' : ''}${l.pen ? ` <small>+${l.pen}s</small>` : ''}${l.pit ? ' 🅿' : ''}</td>
      <td class="sec">${cells}</td><td>${race || q ? '' : (l.valid ? l.points : (l.out ? '–' : esc(_t('ap_invalid'))))}</td></tr>`;
    }).join('');
    const gains = Object.entries(m.gains || {}).map(([k, v]) => `<span class="${v < 0 ? 'neg' : ''}">${esc(_t('ap_k_' + k))} ${v > 0 ? '+' : ''}${v.toFixed(2)}</span>`).join('');
    const gainsLost = Object.entries(m.gains_lost || {}).sort((a, b) => b[1] - a[1]).map(([k, v]) => `<span class="neg">${esc(_t('ap_k_' + k))} ${v.toFixed(2)}</span>`).join('');
    // the goals of a practice: how many of the driver's own times were beaten, and so how much of the learning he keeps
    const goal = m.goal ? `<h3>${esc(_t('ap_goal_h'))}</h3><p>${esc(_t(m.goal.wet ? 'ap_goal_line_wet' : 'ap_goal_line', { hits: m.goal.hits, n: m.goal.targets, pct: Math.round(m.goal.share * 100) }))}</p>
      <div class="ap-tags">${m.goal.items.map(g => `<span class="${g.hit ? '' : 'neg'}">${g.lap ? esc(_t('ap_goal_lap')) : (g.c ? esc(_t('ap_c_' + g.c)) + ' ' : '') + 'S' + (g.sec + 1)} ${g.hit ? '✓' : '✗'}</span>`).join('')}</div>` : '';
    const cm = comments(simulation).map(c => `<li>${esc(_t('ap_fb_' + c))}</li>`).join('');
    const wear = Object.entries(m.wear || {}).filter(([, v]) => v > 0.004).map(([k, v]) => `<span>${esc(_t('ap_part_' + k))} −${Math.round(v * 100)}%</span>`).join('');
    const dmg = Object.entries(m.damage || {}).filter(([, v]) => v > 0.01).map(([k, v]) => `<span class="neg">${esc(_t('ap_part_' + k))} −${Math.round(v * 100)}%</span>`).join('');
    const top = q ? `<div class="ap-big"><small>${esc(_t('ap_qualifying'))}</small><b>${esc(_t(q.medal ? 'ap_medal_'+q.medal : 'ap_no_medal'))}</b></div><div class="ap-big"><small>${esc(_t('ap_best_three'))}</small><b>${lapStr(q.average)}</b></div><div class="ap-big"><small>${esc(_t('ap_valid_laps'))}</small><b>${q.clean_laps} / ${q.timed_laps}</b></div><div class="ap-big"><small>${esc(_t('ap_prize'))}</small><b>+${money(m.reward)}</b></div><div class="ap-big"><small>${esc(_t('ap_sponsor_bonus'))}</small><b>+${money(m.sponsor_bonus)}</b></div>` : race
      ? `<div class="ap-big"><small>${esc(_t('ap_position_h'))}</small><b>${m.race ? 'P' + m.race.position + ' / ' + m.race.field : '–'}</b></div>
         <div class="ap-big"><small>${esc(_t('ap_race_time'))}</small><b>${m.race ? lapStr(m.race.time) : '–'}</b></div>
         <div class="ap-big"><small>${esc(_t('ap_prize'))}</small><b class="${m.race && m.race.prize ? 'ap-good' : ''}">+${money(m.race ? m.race.prize : 0)}</b></div>`
      : `<div class="ap-big"><small>${esc(_t('ap_best'))}</small><b>${m.best ? lapStr(m.best.time) : '–'}</b></div>
         <div class="ap-big"><small>${esc(_t('ap_points'))}</small><b>${m.best ? m.best.points : 0}</b></div>`;
    return `<div class="ap-sum-in">
      <h2>${m.weekend ? esc(_t('ap_round',{n:m.weekend.round}))+' · '+esc(_t('ap_phase_'+m.weekend.phase))+' · ' : ''}${q ? '⏱ '+esc(_t('ap_qual_result')) : race ? '🏁 ' + esc(_t('ap_race_result')) : '🧪 ' + esc(_t('ap_result'))}</h2>
      ${m.dnf ? `<div class="ap-dnfbar">${esc(m.dnf === 'failure' ? _t('ap_dnf_failure', { part: _t('ap_part_' + (m.failed || 'engine')) }) : _t('ap_dnf_' + m.dnf))}</div>` : ''}
      ${q ? `<p class="ap-hint">${esc(_t('ap_qual_result_hint'))}</p><p class="ap-hint">${esc(m.career?.licensed ? _t('ap_license_ready') : _t('ap_license_progress',{n:m.career?.qualifications || 0,s:m.career?.silver_sessions ? 1 : 0}))}</p>` : ''}
      ${m.cheat ? `<div class="ap-dnfbar">${esc(_t('ap_cheat'))}</div>` : ''}
      <div class="ap-sum-top">${top}${weekendBill ? '' : `<div class="ap-big"><small>${esc(_t('ap_spent_h'))}</small><b class="ap-bad">−${money(m.cost)}</b></div>`}</div>
      ${result.tickets && !weekendBill ? mods?.DIVISION.ticketsHtml(result.tickets,_t,money) || '' : ''}
      ${result.other ? `<div class="ap-sum-cars">${[result, result.other].map((r, i) => `<button type="button" data-summary-car="${i}" class="${selected === i ? 'on' : ''}" aria-pressed="${selected === i}"><b>${esc(personName(cars[i] || (i ? result.other : result.driver || G.driver)))}</b><span>${r.best ? lapStr(r.best.time) : '–'}</span><small>${(r.laps || []).filter(l=>l.valid).length} ${esc(_t('ap_valid_laps'))}</small></button>`).join('')}</div>` : ''}
      <div class="ap-sum-grid">
        <div><table class="ap-table"><tr><th>#</th><th>${esc(_t('ap_time_h'))}</th><th>${esc(_t('ap_sectors'))}</th><th>${race || q ? '' : esc(_t('ap_points'))}</th></tr>${rows}</table>
          <canvas id="ap-chart" width="520" height="170"></canvas><div class="ap-hint">${esc(_t('ap_chart_hint'))}</div></div>
        <div><h3>🎙️ ${esc(_t('ap_radio'))}</h3><ul class="ap-fb">${cm}</ul>
          ${wear ? `<h3>${esc(_t('ap_wear_added'))}</h3><div class="ap-tags">${wear}</div>` : ''}
          ${dmg ? `<h3>${esc(_t('ap_damage'))}</h3><div class="ap-tags">${dmg}</div>` : ''}
          ${gains ? `<h3>${esc(_t('ap_learned'))}</h3><div class="ap-tags">${gains}</div>` : (m.cheat ? '' : `<div class="ap-hint">${esc(_t('ap_learn_none'))}</div>`)}
          ${gainsLost ? `<h3>${esc(_t('ap_learn_lost'))}</h3><div class="ap-tags">${gainsLost}</div>` : ''}${goal}</div>
      </div>
      ${m.weekend?.classification?.length ? mods.DIVISION.classificationHtml(m.weekend.classification,_t,lapStr,personName) : ''}
      ${m.weekend ? `<p class="ap-hint">${esc(_t('ap_recovery_rule'))}</p>` : ''}
      <div class="ap-sum-btns"><button class="ap-btn" id="ap-s-garage">🔧 ${esc(_t('ap_to_garage'))}</button><button class="ap-btn ap-ghost" id="ap-s-replay">⟲ ${esc(_t('ap_replay'))}</button></div></div>`;
  }

  function drawChart(c, simulation = run) {
    if (!c) return; const g = c.getContext('2d'), W = c.width, H = c.height, F = simulation.frames, FS = simulation.FRAME;
    g.clearRect(0, 0, W, H); g.lineWidth = 1;
    g.fillStyle = 'rgba(10,14,22,.9)'; g.fillRect(0, 0, W, H);
    const lapsV = simulation.laps.filter(l => !l.out);
    const pick = [];
    const bl = lapsV.filter(l => l.valid && !l.pit).sort((a, b) => a.time - b.time)[0]; const ll = lapsV[lapsV.length - 1];
    if (bl) pick.push([bl, '#4fd18b']); if (ll && ll !== bl) pick.push([ll, '#f2c230']);
    g.strokeStyle = 'rgba(255,255,255,.08)'; g.fillStyle = 'rgba(255,255,255,.4)'; g.font = '10px sans-serif';
    for (let v = 0; v <= 350; v += 50) { const y = H - 14 - v / 350 * (H - 24); g.beginPath(); g.moveTo(26, y); g.lineTo(W, y); g.stroke(); g.fillText(v, 2, y + 3); }
    for (const [l, col] of pick) {
      g.strokeStyle = col; g.lineWidth = 1.6; g.beginPath(); let first = true;
      for (let f = Math.floor(l.from); f < Math.ceil(l.to); f++) {
        const a = f * FS, idx = F[a + 22], sp = Math.hypot(F[a + 4], F[a + 5]) * 3.6;
        const x = 26 + idx / track.N * (W - 30), y = H - 14 - sp / 350 * (H - 24);
        if (first) { g.moveTo(x, y); first = false; } else g.lineTo(x, y);
      }
      g.stroke();
    }
  }

  // ── the room is over ──
  function onOver(msg) {
    over = msg; sndStop();scStop();
    go('garage');
    closeGarageView();
    const host = $('#ap-garage');
    const rows = msg.board.map((r, i) => `<tr><td>${i + 1}</td><td>${esc(personName(r))}</td><td>${r.best != null ? lapStr(r.best) : '–'}</td><td>${r.points}</td></tr>`).join('');
    host.innerHTML = `<div class="ap-final"><h2>🏁 ${esc(_t('ap_final'))}</h2>
      <table class="ap-table"><tr><th>#</th><th></th><th>${esc(_t('ap_best'))}</th><th>${esc(_t('ap_points'))}</th></tr>${rows}</table>
      <section data-gh-results></section>
      <div class="ap-sum-btns"><button class="ap-btn" id="ap-new">${esc(_t('ap_new_visit'))}</button><button class="ap-btn ap-ghost" id="ap-hub">${esc(_t('ap_to_hub'))}</button></div></div>`;
    $('#ap-hub').addEventListener('click', () => { location.href = '/pub/gamehub/?game=' + GAME_ID; });
    $('#ap-new').addEventListener('click', async e => {
      e.target.disabled = true;
      const r = await fetch('/api/pub/gamehub/mp/rooms', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-GH-Token': token() }, body: JSON.stringify({ game_id: GAME_ID, max_players: 1 }) });
      if (r.status === 409) { location.href = '/pub/gamehub/?game=' + GAME_ID; return; }
      if (r.ok) location.href = (await r.json()).play_url; else e.target.disabled = false;
    });
    root.querySelector('.ap-tabs').style.display = 'none'; $('#ap-header-menu').hidden = true;
  }

  // ── messages from the room (registered at load time) ──
  mp.on('ap_cfg', m => { cfg.laps = m.cfg.laps; cfg.hour = m.cfg.hour; cfg.hourSet = true; multi = !!m.multi; board = m.board || []; if (root && screen === 'setup' && G && !over) paintSession(); });
  mp.on('ap_board', m => { board = m.board || []; if (root && screen === 'setup' && multi && G && !over) paintSetup(); });
  mp.on('ap_career_reset', async () => {
    nameIdentities.clear();
    if(divisionPlayback){divisionPlayback.destroy();divisionPlayback=null;}
    pb.playing=false;pb.sent=true;busy=false;pending=null;run=null;summary=null;lastGains=null;lastPotential=null;
    if(view){view.destroy();view=null;}closeGarageView();
    setups={};history=[];histTrack='';gview='cars';pview='list';screen='home';teamView='overview';curTrack='own';cfg={laps:3,hour:12};compound='M';sec=null;secColors={};
    $('#ap-track').innerHTML='';$('#ap-stats').innerHTML='';$('#ap-driver').innerHTML='';
    await load();
  });
  mp.on('ap_go',async m => { await namesReady; receiveGo(displayNames(m)); });
  mp.on('ap_err', async m => { clearTimeout(resumeTimer);resumeBusy=false;busy = false; notifyGame(careerError(m.code)); await load2();if(screen==='division')paintDivision();if(screen==='team')paintTeam();if(screen==='setup')paintSetup();if(screen==='garage')paintGarage(); });
  mp.on('ap_mode_ok', m => { if (modeAck) { modeAck(!!m.ok); modeAck = null; } });
  mp.on('ap_pit_ok', m => { if (m.budget != null && G) { G.driver.budget = m.budget; paintStatus(); } if (pitAck) { pb.lastAck = m; pitAck(!!m.ok); pitAck = null; } });
  mp.on('ap_summary', m => { if (root) onSummary(displayNames(m)); });
  mp.on('ap_pos', m => {
    peers[m.pid] = { x:m.x, y:m.y, best:m.best, track:m.track, pilot:m.pilot };
    if (view && pb.msg?.kind !== 'qualifying') view.ghost(m.pid, { x:m.x, y:m.y, psi:m.psi, delta:m.delta, col:m.col, livery:m.livery, name:m.name });
  });
  mp.on('ap_gone', m => { delete peers[m.pid]; if (view) view.removeGhost(m.pid); });
  mp.on('ap_over', m => { if (root) onOver(m); });

  // A solo room has nothing to set up and nobody to wait for, so the lobby is skipped: the host's own start
  // request goes out as soon as the lobby shows. A room for friends keeps its lobby and its Start button.
  let autoStarting = false;
  async function renderSetup() {
    if (autoStarting || !mp.isHost()) return;
    autoStarting = true;
    try {
      const rooms = await (await fetch('/api/pub/gamehub/mp/rooms/mine', { headers: { 'X-GH-Token': token() } })).json();
      const room = Array.isArray(rooms) && rooms.find(r => r.room_id === mp.roomId());
      if (!room || room.max_players !== 1 || room.status !== 'lobby') { autoStarting = false; return; }
      const button = document.getElementById('gh-start-btn');
      if (button) button.disabled = true;
      const r = await fetch('/api/pub/gamehub/mp/rooms/' + encodeURIComponent(mp.roomId()) + '/start', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ gh_token: token(), settings: {} }) });
      if (!r.ok) { autoStarting = false; if (button) button.disabled = false; }
    } catch (_) { autoStarting = false; }
  }

  mp.registerGame({
    id: GAME_ID,
    name: _t('ap_title'),
    renderSetup,
    renderGame,
    exitButton: false,
    saveable: false,
    snapshot: () => null,
    pause: () => { snd?.update({playing:false});clearInterval(divisionTimer);clearInterval(hallTimer);if(divisionPlayback)divisionPlayback.pause();pb.playing = false; },
    resume: () => { startEnergyRefresh();if(divisionPlayback&&screen==='track')divisionPlayback.resume();if(screen==='division')paintDivision();if (screen === 'garage' && gview === 'car' && root && !over) paintGarage(); if (run && !pb.sent && !pitModal) pb.playing = true; },
  });
})();
