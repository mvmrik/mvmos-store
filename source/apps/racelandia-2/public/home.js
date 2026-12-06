const personName = (c, p) => c.personName ? c.personName(p) : p?.name || '';
const { render, on } = window.RacelandiaUI;
// Racelandia - the home dashboard: what the team's people would tell the owner today.
//
// Only advice: every number comes from the state the server already sent (the staff, their levels, the
// warehouse, the lab, the pilots and the career); nothing is decided or stored here.

const HIRE_ORDER = ['strategist', 'mechanic', 'engineer', 'coach', 'doctor', 'manager', 'meteorologist', 'scout'];
const ROLE_ICON = { doctor: '🩺', coach: '📋', engineer: '🎧', strategist: '♟️', meteorologist: '🌦️', mechanic: '🔩', scout: '🔭', manager: '💼' };
const ADVICE_PRIORITIES = [2, 1, 0];
const WEAR_LIMIT = .98, NEAR_WORN = .7, PART_WORN = .5, TIRED = 40, RUNWAY_DAYS = 7;

const minutes = (sec, c) => {
  sec = Math.max(0, Math.round(sec));
  const d = Math.floor(sec / 86400), h = Math.floor(sec % 86400 / 3600), m = Math.floor(sec % 3600 / 60);
  return d ? `${d} ${c.t('ap_unit_d')} ${h} ${c.t('ap_unit_h')}` : h ? `${h} ${c.t('ap_unit_h')} ${m} ${c.t('ap_unit_min')}` : `${Math.max(1, m)} ${c.t('ap_unit_min')}`;
};
const tyreWear = set => Math.max(...set.wear);
const target = (field, value) => `[data-${field}="${CSS.escape(String(value))}"]`;

// What a level does, in the numbers of the ap_fx_<role> texts (the same formulas as the staff screen)
const wxHalf = lv => Math.round(Math.max(0, Math.min(100, 1.2 * (100 - lv))) / 2);
const effect = (role, lv) => ({ doctor: Math.round(lv / 2), coach: (lv / 100).toFixed(2), engineer: Math.round(30 * lv / 100), strategist: Math.round(40 * Math.max(0, 100 - lv) / 100),
  meteorologist: wxHalf(lv), mechanic: Math.round(lv), scout: Math.round(Math.max(45, lv)), manager: Math.round(lv) }[role]);

// One report for each person of the team and one for the team itself. A report is the list of what that person
// has to say: { sev: 2 needs attention / 1 can be improved / 0 in order, icon, text, act: { label, run } }
function reports(c) {
  const { G, t } = c, S = G.specialists || {}, M = S.members || {}, team = G.team, d = G.driver;
  const carName = car => c.carName(car);
  const go = (label, run) => ({ label, run });
  const to = (label, screen, selector) => go(label, () => c.go(screen, selector));
  const staff = (label, tab, selector) => go(label, () => c.openStaff(tab, selector));
  const specialist = role => staff('ap_specialists', 'specialists', target('specialist-role', role));
  const specialistTraining = member => staff('ap_train', 'specialists', '[data-staff-train]' + target('member', member.id));
  const pilot = (id, selector, label = 'ap_pilots') => id
    ? go(label, () => c.openPilot(id, selector))
    : staff('ap_pilots', 'pilots', '[data-training-hall]');
  const garage = (car, selector) => go('ap_tab_garage', () => c.openCar(car.id, selector));
  const crewAt = (car, selector, label = 'ap_pit_crew') => go(label, () => c.openCrew(car.id, selector));
  const exercise = skill => G.games.find(g => (c.gameSkills[g] || []).includes(skill));
  const items = {}, say = (who, sev, icon, text, act) => (items[who] = items[who] || []).push({ sev, icon, text, act });

  const daily = (S.daily || 0) + Object.values(G.crew?.cars || {}).reduce((a, x) => a + (x.daily || 0), 0) + team.pilots.reduce((a, p) => a + (p.salary || 0), 0);
  const income = G.career?.sponsor_base || 0;

  // ── the manager: the sponsors (the money itself is on the finance screen) ──
  const sponsorOffers = to('ap_sp_offers', 'finance', '[data-sponsor-offers]');
  if (!(income > 0)) say('manager', 1, '🤝', t('ap_hm_sponsor_none'), sponsorOffers);
  else say('manager', income >= daily ? 0 : 1, '🤝', t('ap_hm_sponsor_ok', { income: c.money(income), costs: c.money(daily) }),
    income >= daily ? to('ap_sponsors', 'finance', '[data-sponsor-contracts]') : sponsorOffers);

  // ── the strategist: the tyres ──
  const live = (G.warehouse?.tyres || []).filter(u => tyreWear(u) < WEAR_LIMIT), cars = team.cars.length;
  const nearly = live.filter(u => tyreWear(u) >= NEAR_WORN).length;
  const worstSet = live.reduce((worst, set) => !worst || tyreWear(set) > tyreWear(worst) ? set : worst, null);
  const tyres = set => go('ap_tyres', () => c.openTyres(false, set ? target('ui-key', 'tyre-' + set.id) : '[data-warehouse-stock]'));
  const buyTyres = go('ap_wh_cart', () => c.openTyres(true, '.ap-cartlist'));
  if (live.length < cars) say('strategist', 2, '🛞', t('ap_hm_tyres_few', { n: live.length, m: cars }), buyTyres);
  else {
    const rec = M.strategist ? c.recCompound() : null;
    say('strategist', 0, '🛞', rec ? t('ap_hm_tyres_ok_rec', { n: live.length, m: cars, compound: t('ap_c_' + rec) }) : t('ap_hm_tyres_ok', { n: live.length, m: cars }), tyres(live.find(u => u.compound === rec)));
  }
  if (live.length) {
    const sets = {}; live.forEach(u => { sets[u.compound] = (sets[u.compound] || 0) + 1; });
    say('strategist', 0, '🛞', t('ap_hm_tyres_sets', { list: Object.entries(sets).map(([k, n]) => `${t('ap_c_' + k)} ${n}`).join(', '), pct: Math.round(tyreWear(worstSet) * 100) }), tyres(worstSet));
  }
  if (nearly) say('strategist', 1, '🛞', t('ap_hm_tyres_worn', { n: nearly }), buyTyres);

  // ── the chief mechanic: the laboratory and the worn parts ──
  const L = G.lab || {};
  const lab = (part, selector) => go('ap_tab_lab', () => c.openLab(part, selector));
  if (L.research?.status === 'ready') say('mechanic', 2, '🔬', t('ap_hm_lab_ready'), lab(L.research.part, '[data-rdecide="accept"]'));
  else if (L.research) say('mechanic', 0, '🔬', t('ap_hm_lab_running', { part: t('ap_part_' + L.research.part), time: minutes(L.research.done_at - L.now, c) }), lab(L.research.part, '[data-lab-research]'));
  else say('mechanic', 1, '🔬', t('ap_hm_lab_idle'), lab(null, '[data-lab-parts] h2'));
  team.cars.forEach(car => {
    const parts = Object.entries(car.parts || {}).sort((a, b) => b[1] - a[1]);
    const worn = parts.filter(([, w]) => w >= PART_WORN);
    if (worn.length) say('mechanic', worn[0][1] >= NEAR_WORN ? 2 : 1, '🔧', t('ap_hm_parts_worn', { car: carName(car), list: worn.map(([k, w]) => `${t('ap_part_' + k)} ${Math.round((1 - w) * 100)}%`).join(', ') }), garage(car, target(worn[0][1] >= .999 ? 'replace-part' : 'part', worn[0][0])));
    else {
      const top = parts[0];
      if (top) say('mechanic', 0, '🔧', t('ap_hm_parts_ok', { car: carName(car), part: t('ap_part_' + top[0]), pct: Math.round((1 - top[1]) * 100) }), garage(car, target('car-part', top[0])));
    }
  });
  team.cars.forEach(car => {
    const crew = G.crew?.cars?.[car.id]; if (!crew) return;
    const slots = Object.entries(crew.members), empty = slots.filter(([, m]) => !m);
    if (empty.length) say('mechanic', 1, '🛠️', t('ap_hm_crew_empty', { car: carName(car), n: empty.length, m: slots.length }), crewAt(car, target('crew-position', empty[0][0])));
    else {
      const weak = slots.slice().sort((a, b) => a[1].level - b[1].level)[0];
      if (weak) say('mechanic', 0, '🛠️', t('ap_hm_crew_train', { car: carName(car), name: personName(c, weak[1]), pos: t('ap_pos_' + weak[0]), level: Math.round(weak[1].level) }), crewAt(car, '[data-crew-train]' + target('member', weak[1].id), 'ap_train'));
    }
  });


  // ── the driver coach: the weakest skill of the pilot ──
  if (M.coach && d.has_driver && G.skills?.length) {
    const hall = c.hall(), skills = G.skills.map(k => [k, d.skills[k]]).sort((a, b) => a[1] - b[1]);
    const [weak, value] = skills[0], game = exercise(weak);
    if (d.energy < TIRED) say('coach', 1, '🎓', t('ap_hm_coach_rest', { name: personName(c, d), e: Math.floor(d.energy) }), pilot(d.pilot_id, '[data-driver-energy]'));
    else if (!hall.remaining) say('coach', 0, '🎓', t('ap_hm_coach_wait'), pilot(d.pilot_id, '[data-training-hall]'));
    else if (game) say('coach', 1, '🎓', t('ap_hm_coach_train', { name: personName(c, d), skill: t('ap_k_' + weak), v: value.toFixed(1), game: t('ap_tr_' + game), n: hall.remaining }), pilot(d.pilot_id, target('training-game', game), 'ap_train'));
  }

  // ── the race engineer: where a test run would teach the team the most ──
  if (M.engineer && c.pilotOk) {
    const usable = G.tracks.filter(x => x.usable);
    const fresh = usable.filter(x => !(x.bests?.runs)).sort((a, b) => (a.own ? -1 : 0) - (b.own ? -1 : 0))[0];
    const gap = usable.filter(x => x.bests?.best != null && x.bests?.record != null).map(x => [x, x.bests.best - x.bests.record]).sort((a, b) => b[1] - a[1])[0];
    const circuits = go('ap_circuits', c.openCircuits);
    const practice = track => go('ap_practice', () => c.openTrack(track.id, '#ap-laps-heading'));
    say('engineer', 0, '📐', t('ap_hm_test_count', { n: usable.filter(x => x.bests?.runs).length, m: usable.length }), circuits);
    if (fresh) say('engineer', 1, '📐', t('ap_hm_test_new', { track: c.trackName(fresh.id) }), practice(fresh));
    else if (gap && gap[1] > .05) say('engineer', 1, '📐', t('ap_hm_test_gap', { track: c.trackName(gap[0].id), gap: gap[1].toFixed(1) }), practice(gap[0]));
    else say('engineer', 0, '📐', t('ap_hm_test_ok'), circuits);
  }

  // ── the team doctor: tired people ──
  const tired = team.pilots.filter(p => p.energy < TIRED && p.id !== d.pilot_id);
  const energy = p => pilot(p?.pilot_id || p?.id, '[data-driver-energy]');
  tired.forEach(p => say('doctor', 1, '🩺', t('ap_hm_energy_low', { name: personName(c, p), e: Math.floor(p.energy) }), energy(p)));
  const lowest = (d.has_driver ? [d, ...team.pilots] : team.pilots).reduce((a, p) => !a || p.energy < a.energy ? p : a, null);
  if (lowest) say('doctor', 0, '🩺', t('ap_hm_energy_min', { name: personName(c, lowest), e: Math.floor(lowest.energy) }), energy(lowest));
  if (!tired.length) say('doctor', 0, '🩺', t('ap_hm_energy_ok'), energy(lowest));

  // ── the meteorologist: what their level lets the team see ──
  if (M.meteorologist) {
    const half = wxHalf(M.meteorologist.level);
    const forecast = c.pilotOk && c.weatherTrack ? go('ap_weather_title', () => c.openTrack(c.weatherTrack, '[data-practice-weather]')) : specialist('meteorologist');
    if (half < 30) say('meteorologist', 0, '🌦️', t('ap_hm_wx_short_on'), forecast);
    else say('meteorologist', 1, '🌦️', t('ap_hm_wx_short_off'), specialistTraining(M.meteorologist));
  }
  const career = (key, sev, icon, text, act) => {
    say('career', sev, icon, text, { ...act, key });
  };
  if (G.transfers) {
    const { initial, auctions, starter_places: places } = G.transfers;
    const open = auctions.filter(a => !a.closed);
    const offers = open.filter(a => !a.mine);
    const leading = offers.filter(a => a.leading).length;
    const soonest = open.reduce((first, a) => Math.min(first, a.ends), Infinity);
    const count = t('ap_hm_transfer_open', { n: offers.length, leading });
    const summary = initial ? t('ap_hm_transfer_start', { summary: count }) : count;
    const end = soonest < Infinity ? ' · ' + t('ap_hm_transfer_deadline', { date: c.careerDate(soonest) }) : '';
    if (G.transfers.can_bid) {
      career('transfers', initial && places ? 2 : !initial && offers.length ? 1 : 0, '🏁', summary + end, staff('ap_transfers', 'transfers', '[data-transfer-sort]'));
    } else {
      career('transfers', 2, '🏁', t('ap_no_track_hint'), go(G.own ? 'ap_edit_track' : 'ap_tb_open', c.openOwnCircuit));
    }
  }

  const a = G.academy;
  if (a) {
    const ready = a.roster.filter(p => p.ready && !p.listed).length;
    const full = a.roster.length >= a.limit;
    const offers = staff('ap_academy', 'academy', '[data-academy-offers]');
    if (ready && !G.career.active_session) {
      career('academy', 1, '🔭', t('ap_hm_academy_ready', { n: ready }), staff('ap_academy', 'academy', '[data-academy-action="graduate"]'));
    } else if (a.can_sign && !full && !a.signed && a.offers.length) {
      career('academy', 1, '🔭', t('ap_hm_academy_offers', { n: a.offers.length }), offers);
    } else if (full || a.signed) {
      career('academy', 0, '🔭', t(full ? 'ap_academy_full' : 'ap_academy_week'), offers);
    }

    if (!c.multi) {
      const kart = staff('ap_hm_kart', 'academy', '.ap-academy-start');
      if (G.career.active_session?.kind === 'academy_race') {
        career('kart', 2, '🏎️', t('ap_active_run_hint'), staff('ap_resume_run', 'academy', '[data-resume-run]'));
      } else if (!a.roster.some(p => !p.ready)) {
        career('kart', 0, '🏎️', t('ap_hm_kart_junior'), staff('ap_hm_kart', 'academy', '[data-academy-offers]'));
      } else if (!G.own && !G.career.active_session) {
        career('kart', 1, '🏎️', t('ap_kart_track'), go('ap_tb_open', c.openOwnCircuit));
      } else {
        const status = a.starts ? t('ap_kart_starts', { n: a.starts, limit: a.start_limit })
          : t('ap_kart_next', { date: c.careerDate(a.next_start) });
        const available = !!G.own && a.starts > 0 && !G.career.active_session;
        career('kart', available ? 1 : 0, '🏎️', status, available ? staff('ap_hm_kart', 'academy', '[data-kart-start]') : kart);
      }
    }
  }

  const division = G.division, league = division?.league;
  if (league?.friday != null) {
    const weekend = t('ap_league_week', { n: league.week, date: c.careerDate(league.friday, 'date') });
    const today = division.entered && c.leagueDayReady;
    const status = today
      ? t('ap_hm_league_today', { phase: t('ap_phase_' + division.phase), track: c.roundTrackName })
      : league.division == null ? t('ap_league_waiting')
      : division.raced || (league.phase && division.entered) ? t('ap_hm_league_done') : '';
    career('league', today && !c.multi ? 2 : 0, '🏆', [weekend, status].filter(Boolean).join(' · '),
      to('ap_divisions', 'division', today ? '.ap-weekend-stages' : '[data-league-schedule]'));
  }

  // ── the pilots: who drives what, how rested they are, where the active pilot is strong and weak ──
  if (!G.transfers?.initial || team.pilots.length) {
    team.cars.forEach(car => { if (!car.pilot_id) say('pilots', 2, '🏎️', t('ap_hm_pilot_nocar', { car: carName(car) }), garage(car, '#ap-assignment-pilot')); });
  }
  team.pilots.forEach(p => {
    const car = team.cars.find(x => x.pilot_id === p.id);
    say('pilots', 0, '🧑‍✈️', car ? t('ap_hm_pilot_car', { name: personName(c, p), car: carName(car), overall: p.overall, e: Math.floor(p.energy) }) : t('ap_hm_pilot_reserve', { name: personName(c, p), overall: p.overall, e: Math.floor(p.energy) }), pilot(p.id, '.ap-who'));
  });
  if (d.has_driver && G.skills?.length) {
    const sk = G.skills.map(k => [k, d.skills[k]]).sort((a, b) => a[1] - b[1]), weak = sk[0], best = sk[sk.length - 1];
    say('pilots', 0, '📊', t('ap_hm_pilot_skills', { name: personName(c, d), best: t('ap_k_' + best[0]), bv: best[1].toFixed(1), weak: t('ap_k_' + weak[0]), wv: weak[1].toFixed(1) }), pilot(d.pilot_id, target('train-skill', weak[0])));
  }
  if (!M.coach) say('pilots', 1, '🎓', t('ap_hm_pilot_nocoach'), specialist('coach'));

  // ── every specialist: their own training ──
  const need = S.train_energy || 30;
  Object.values(M).filter(Boolean).forEach(m => {
    if (m.energy >= need && m.headroom > .5) say(m.role, 1, '🎯', t('ap_hm_spec_train', { name: personName(c, m), role: t('ap_role_' + m.role), level: Math.round(m.level), n: Math.round(m.headroom) }), specialistTraining(m));
  });

  const out = [{ role: 'career', items: items.career || [] }, { role: 'pilots', items: items.pilots || [] }];
  HIRE_ORDER.forEach(role => out.push({ role, items: items[role] || [], member: M[role] || null }));
  return out;
}

const worst = r => r.items.reduce((a, i) => Math.max(a, i.sev), 0);
const voice = (c, r) => !r.member ? c.t(r.role === 'career' ? 'ap_hm_career' : 'ap_pilots') : `${c.t('ap_role_' + r.role)} · ${personName(c, r.member)} · ${c.t('ap_spec_level')} ${Math.round(r.member.level)}`;

export function paintHome(host, c) {
  const { t, esc, adviceFilter } = c, all = reports(c);
  const selected = sev => adviceFilter === 'all' || adviceFilter.includes(String(sev));
  const acts = new Map();
  const shown = all.filter(r => r.role === 'career' || r.role === 'pilots' || r.member).flatMap(r => {
    const items = r.items.filter(it => selected(it.sev));
    return items.length || (r.member && selected(0) && !r.items.length) ? [{ ...r, items }] : [];
  }).sort((a, b) => (b.role === 'career') - (a.role === 'career') || worst(b) - worst(a));
  const missing = selected(1) ? all.filter(r => HIRE_ORDER.includes(r.role) && !r.member) : [];
  const filters = ADVICE_PRIORITIES.map(sev =>
    `<button type="button" data-hm-filter="${sev}" aria-pressed="${selected(sev)}">
      <i aria-hidden="true"></i>${esc(t('ap_hm_filter_' + sev))}</button>`).join('');
  const action = (id, act) => {
    acts.set(id, act.run);
    return `<button class="ap-btn ap-sm ap-ghost" data-hm="${id}">${esc(t(act.label))} ▸</button>`;
  };
  const cards = shown.map(r => {
    const sev = worst(r), icon = ROLE_ICON[r.role] || (r.role === 'career' ? '📅' : '🧑‍✈️');
    const lines = r.items.map((it, i) => `<li class="sev${it.sev}"${it.act.key ? ` data-hm-item="${it.act.key}"` : ''}><span aria-hidden="true">${it.icon}</span><p>${esc(it.text)}</p>${action(it.act.key || r.role + '-' + i, it.act)}</li>`).join('');
    return `<div class="ap-hm-card sev${sev}" data-hm-card="${r.role}"><div class="ap-hm-i" aria-hidden="true">${icon}</div><div class="ap-hm-b"><small>${esc(voice(c, r))}</small>
      ${r.member ? `<p class="ap-hint">${esc(t('ap_fx_' + r.role, { n: effect(r.role, r.member.level) }))}</p>` : ''}
      <ul class="ap-hm-list">${lines || `<li class="sev0"><span aria-hidden="true">✅</span><p>${esc(t('ap_hm_nothing'))}</p></li>`}</ul></div></div>`;
  }).join('');
  const none = missing.map(r => `<div class="ap-hm-card none sev1" data-hm-card="${r.role}"><div class="ap-hm-i" aria-hidden="true">${ROLE_ICON[r.role]}</div><div class="ap-hm-b"><small>${esc(t('ap_role_' + r.role))}</small>
      <p>${esc(t('ap_hm_spec_hire', { role: t('ap_role_' + r.role), does: t('ap_role_' + r.role + '_does') }))}</p>
      ${action(r.role, { label: 'ap_specialists', run: () => c.openStaff('specialists', target('specialist-role', r.role)) })}</div></div>`).join('');
  render(host, `${c.heading}<div class="ap-garage ap-garage-one"><div class="ap-col">
    <div class="ap-hm-filters" role="group" aria-label="${esc(t('ap_hm_filter_label'))}">${filters}</div>
    <div class="ap-hm-filter-status" role="status">${c.adviceFilterFailed ? esc(t('ap_hm_filter_error')) : ''}</div>
    <div class="ap-hm-grid">${cards || none ? cards + none : `<p role="status" class="ap-empty">${esc(t('ap_hm_filter_empty'))}</p>`}</div></div></div>`);
  host.querySelectorAll('[data-hm-filter]').forEach(b => on(b, 'click', () => {
    const toggled = Number(b.dataset.hmFilter);
    const priorities = ADVICE_PRIORITIES.filter(sev => sev === toggled ? !selected(sev) : selected(sev));
    c.setHomeAdviceFilter(priorities.length === ADVICE_PRIORITIES.length ? 'all' : priorities.join(''));
  }));
  let opening = false;
  host.querySelectorAll('[data-hm]').forEach(b => on(b, 'click', async () => {
    if (opening) return;
    opening = true;
    try { await acts.get(b.dataset.hm)(); }
    finally { opening = false; }
  }));
}
