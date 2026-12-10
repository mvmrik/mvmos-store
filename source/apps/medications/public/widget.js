(() => {
  'use strict';
  const base = '/pub/medications';
  const forms = ['tablet', 'capsule', 'liquid', 'drops', 'powder', 'sachet', 'spray', 'injection', 'patch', 'cream', 'inhaler', 'other'];
  // Realistic drawings of every form, tinted with the medication's colour.
  const drawings = {
    tablet:'<circle class="mp-a" cx="16" cy="16" r="11"/><circle class="mp-o" cx="16" cy="16" r="9.2"/>' +
      '<path class="mp-score" d="M8.5 20.5 23.5 11.5"/><ellipse class="mp-w" cx="12" cy="11" rx="3.5" ry="1.6" transform="rotate(-30 12 11)"/>',
    capsule:'<g transform="rotate(-35 16 16)"><path class="mp-b" d="M16 10.5h-5.5a5.5 5.5 0 0 0 0 11H16z"/>' +
      '<path class="mp-a" d="M16 10.5h5.5a5.5 5.5 0 0 1 0 11H16z"/><rect class="mp-w" x="8" y="12" width="15" height="1.8" rx=".9"/></g>',
    liquid:'<path class="mp-a" d="M9.7 16.5h12.6l-1 10.3c-.1 1.3-1 2.2-2.2 2.2h-6.2c-1.2 0-2.1-.9-2.2-2.2z"/>' +
      '<path class="mp-w" d="M9.7 16.5h12.6l-.1 1.2H9.8z"/>' +
      '<path class="mp-g" d="M6.5 5.5 8.6 7h14.8l-2.1 19.8c-.1 1.3-1 2.2-2.2 2.2h-6.2c-1.2 0-2.1-.9-2.2-2.2L8.6 7"/>' +
      '<path class="mp-l" d="M19.3 11h2.6M19.7 15h2.1M18.9 19h2.5M19.3 23h1.7"/>',
    drops:'<path class="mp-k" d="M12.5 4.3a3.5 3.5 0 0 1 7 0V9h-7z"/><rect class="mp-s" x="11.5" y="8.5" width="9" height="4" rx="1"/>' +
      '<rect class="mp-b" x="9" y="12" width="14" height="17" rx="3.5"/><rect class="mp-w" x="11" y="17" width="10" height="7" rx="1"/>' +
      '<path class="mp-a" d="M16 18.3c1.3 1.6 2 2.6 2 3.4a2 2 0 0 1-4 0c0-.8.7-1.8 2-3.4z"/>',
    powder:'<path class="mp-s" d="M20 17.5 29 11.6a1.4 1.4 0 0 1 1.5 2.3L22 19.3z"/>' +
      '<path class="mp-g2" d="M3 17.5h19.5a9.75 8 0 0 1-19.5 0z"/>' +
      '<path class="mp-a" d="M4.6 17.6C6.6 12.2 10 10 12.8 10s6.3 2.2 8.2 7.6z"/>' +
      '<circle class="mp-w" cx="10.5" cy="13.5" r=".9"/><circle class="mp-w" cx="14" cy="12.2" r=".7"/><circle class="mp-w" cx="16" cy="15" r=".8"/>',
    sachet:'<path class="mp-a" d="M8 6.5 10 4.5l2 2 2-2 2 2 2-2 2 2 2-2 2 2v19l-2 2-2-2-2 2-2-2-2 2-2-2-2 2-2-2z"/>' +
      '<rect class="mp-b" x="8" y="12" width="16" height="7"/><circle class="mp-w" cx="16" cy="15.5" r="2.2"/>' +
      '<path class="mp-l2" d="M8 9h16M8 22.5h16"/>',
    spray:'<rect class="mp-s" x="14" y="2.5" width="4" height="9" rx="2"/><rect class="mp-b" x="10.5" y="10.5" width="11" height="4" rx="1.2"/>' +
      '<rect class="mp-a" x="9.5" y="14" width="13" height="15.5" rx="3.5"/><rect class="mp-w" x="11.5" y="18" width="9" height="7" rx="1"/>',
    injection:'<g transform="rotate(-40 16 16)"><rect class="mp-s" x="1" y="15.4" width="6" height="1.2" rx=".6"/>' +
      '<rect class="mp-g" x="7" y="12" width="15" height="8" rx="1.3"/><rect class="mp-a" x="8.3" y="13.2" width="8.5" height="5.6" rx=".6"/>' +
      '<path class="mp-l" d="M10 12v2.5M13 12v2.5M16 12v2.5M19 12v2.5"/><rect class="mp-k" x="22" y="9.5" width="1.6" height="13" rx=".8"/>' +
      '<rect class="mp-s" x="17" y="14.9" width="11" height="2.2" rx="1"/><rect class="mp-k" x="27.5" y="11.5" width="2" height="9" rx="1"/></g>',
    patch:'<rect class="mp-a" x="3" y="10" width="26" height="12" rx="6" transform="rotate(-18 16 16)"/>' +
      '<rect class="mp-pad" x="11.5" y="11.5" width="9" height="9" rx="1.8" transform="rotate(-18 16 16)"/>' +
      '<g class="mp-dots" transform="rotate(-18 16 16)"><circle cx="7" cy="14" r=".7"/><circle cx="7" cy="18" r=".7"/>' +
      '<circle cx="25" cy="14" r=".7"/><circle cx="25" cy="18" r=".7"/></g>',
    cream:'<path class="mp-a" d="M8 4h16v3.5l-2.4 17h-11.2L8 7.5z"/><path class="mp-l2" d="M8 6h16"/>' +
      '<rect class="mp-w" x="11" y="11" width="10" height="7" rx="1"/><rect class="mp-b" x="12.5" y="24" width="7" height="5.5" rx="1.4"/>',
    inhaler:'<rect class="mp-s" x="12.5" y="2.5" width="8" height="11" rx="2.5"/>' +
      '<path class="mp-a" d="M10 9.5h12.5V21H28a2 2 0 0 1 2 2v4.5a2 2 0 0 1-2 2H13a3 3 0 0 1-3-3z"/>' +
      '<rect class="mp-b" x="22.5" y="22.8" width="7.5" height="5" rx="1.5"/><rect class="mp-w" x="12.5" y="12" width="2" height="12" rx="1"/>',
    other:'<ellipse class="mp-a" cx="16" cy="16" rx="12.5" ry="7.5" transform="rotate(-25 16 16)"/>' +
      '<path class="mp-score" d="M10.5 18.6 21.5 13.4"/><ellipse class="mp-w" cx="11" cy="13" rx="4" ry="1.4" transform="rotate(-25 11 13)"/>'
  };
  const colors = ['mint', 'iris', 'rose', 'sky', 'amber', 'slate'];
  const units = ['tablet', 'capsule', 'ml', 'l', 'mg', 'mcg', 'g', 'iu', 'drop', 'sachet', 'spray', 'dose', 'patch', 'puff', 'unit'];
  const modes = ['daily', 'weekdays', 'days', 'weeks', 'months', 'hours', 'once', 'as_needed'];
  const intervals = ['days', 'weeks', 'months', 'hours'];
  const tabs = { dashboard:'▦', items:'✚', history:'≡', insights:'▥', settings:'⚙' };
  const lang = () => window.mvmOS?.lang || window.mvmOS?.pubLang || 'en';
  const t = (key, vars = {}) => {
    const strings = window.MedicationsI18n;
    return (strings[lang()]?.[key] || strings.en[key] || key).replace(/\{(\w+)\}/g, (match, slot) => vars[slot] ?? match);
  };
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c =>
    ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'})[c]);
  const l = (key, vars) => esc(t(key, vars));
  const checked = yes => yes ? ' checked' : '';
  const button = (text, attrs = '', kind = '') => '<button type="button" class="med-btn ' + kind + '" ' + attrs + '>' + text + '</button>';
  const checkbox = (text, name, on) => '<label class="med-check"><input type="checkbox" name="' + name + '"' + checked(on) + '><span>' + text + '</span></label>';
  const field = (label, contents) => '<label class="med-field"><span>' + l(label) + '</span>' + contents + '</label>';
  const input = (name, value, attrs = '') => '<input name="' + name + '" value="' + esc(value) + '" ' + attrs + '>';
  const options = (values, prefix, selected) => values.map(value => '<option value="' + value + '"' +
    (value === selected ? ' selected' : '') + '>' + l(prefix + value) + '</option>').join('');
  const select = (name, values, prefix, selected) => '<select name="' + name + '">' + options(values, prefix, selected) + '</select>';
  const empty = key => '<p class="med-empty">' + l(key) + '</p>';
  const nowEpoch = () => Math.floor(Date.now() / 1000);

  function pill(item, extra = '') {
    const shape = item.form;
    return '<span class="med-pill ' + extra + '" data-color="' + esc(item.color) + '" data-shape="' + esc(shape) +
      '" aria-hidden="true"><i><svg viewBox="0 0 32 32">' + (drawings[shape] || drawings.other) + '</svg></i></span>';
  }

  async function request(url, opts = {}, credits = false) {
    const token = window.AppHub?.getToken?.() || localStorage.getItem('apphub_token');
    const headers = { 'X-Pub-Token': token || '', ...(opts.headers || {}) };
    if (opts.body) headers['Content-Type'] = 'application/json';
    const send = credits && window.mvmAICredits ? window.mvmAICredits.fetch : fetch;
    const response = await send(url, { ...opts, headers }, credits ? t('ai_add') : undefined);
    if (response.status === 204) return null;
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(typeof data.detail === 'string' ? data.detail : response.status === 422 ? 'invalid' : 'error');
      error.status = response.status;
      throw error;
    }
    return data;
  }

  async function renderSettings(container) {
    try {
      const data = await request('/api/apps/medications/settings');
      container.innerHTML = '<div class="med-admin" data-med-premium="' + data.premium + '">' +
        checkbox(l('ai_assistant'), 'assistant', data.assistant) + '<small>' + l('ai_owner_hint') + '</small></div>';
      if (!data.premium) window.mvmOS.premiumGate?.(container.querySelector('label'), t('ai_owner_hint'));
    } catch {
      container.textContent = t('error');
    }
  }

  async function saveSettings(container) {
    const controls = container.querySelector('.med-admin[data-med-premium="true"]');
    if (!controls) return;
    const values = { assistant:controls.querySelector('[name="assistant"]').checked };
    await request('/api/apps/medications/settings', { method:'PUT', body:JSON.stringify(values) });
  }

  function mount(root, opts = {}) {
    const picker = window.mvmOS.dateTimePicker;
    const aiBase = (opts.publicView ? base : '/api/apps/medications') + '/ai';
    const shell = document.createElement('section');
    shell.className = 'med-app';
    const view = document.createElement('div');
    shell.append(view);
    root.replaceChildren(shell);
    const appearance = () => {
      const channels = getComputedStyle(shell).backgroundColor.match(/[\d.]+/g)?.slice(0, 3).map(Number);
      if (channels?.length === 3) {
        const [r, g, b] = channels;
        shell.dataset.appearance = r * .299 + g * .587 + b * .114 > 145 ? 'light' : 'dark';
      }
    };
    const observer = new MutationObserver(appearance);
    observer.observe(document.documentElement, {attributes:true, attributeFilter:['style','class']});
    observer.observe(document.body, {attributes:true, attributeFilter:['style','class']});
    appearance();
    const st = { open:'', animating:false, arriving:false, tab:'dashboard', day:'', dateRange:30, filter:'', data:null, ai:null, error:'', dead:false };
    let dateHandle, modal, revision = 0, premiumScript;
    const number = value => new Intl.NumberFormat(lang(), { maximumFractionDigits:6 }).format(value);
    const formatDate = value => picker.format(value, { type:'date', lang:lang() });
    const display = (epoch, type = 'datetime') => picker.format(picker.fromEpoch(epoch, {type}), {type, lang:lang()});
    const dose = item => number(item.amount) + ' ' + t('unit_' + item.unit);
    const today = () => picker.fromEpoch(nowEpoch(), { type:'date' });
    const put = (path, body, method = 'PUT') => request(base + path, { method, body:JSON.stringify(body) });
    const describe = error => t(window.MedicationsI18n.en[error.message] ? error.message : 'error');

    async function refresh() {
      const stamp = ++revision;
      try {
        const params = new URLSearchParams({ day:st.day, days:st.dateRange, tz:picker.settings().timeZone });
        const data = await request(base + '/data?' + params);
        if (stamp !== revision || st.dead) return;
        st.data = data;
        st.error = '';
      } catch (error) {
        if (stamp !== revision || st.dead) return;
        if (error.status === 401 && opts.onNeedLogin) return opts.onNeedLogin();
        st.error = error.status === 401 ? t('login_required') : describe(error);
      }
      render();
    }

    function sectionOf(epoch) {
      const h = +picker.fromEpoch(epoch, { type:'time' }).slice(0, 2);
      return h >= 5 && h < 12 ? 'morning' : h >= 12 && h < 17 ? 'afternoon' : h >= 17 && h < 22 ? 'evening' : 'night';
    }

    function box() {
      const { events, medications } = st.data;
      const doses = events.filter(e => e.kind === 'dose');
      const parts = { morning:'☀', afternoon:'◐', evening:'☼', night:'☾' };
      const groups = Object.fromEntries(Object.keys(parts).map(part => [part, doses.filter(e => sectionOf(e.due) === part)]));
      if (st.open && !groups[st.open]?.length) st.open = '';
      const label = (part, items) => {
        const left = items.filter(e => e.status === 'pending').length;
        const count = !items.length ? '' : left ? '<span class="med-left" title="' + l('remaining') + '">' + number(left) + '</span>' :
          '<span class="med-left" data-done title="' + l('taken') + '">✓</span>';
        return '<span aria-hidden="true">' + parts[part] + '</span><strong class="med-lid-name">' + l(part) + '</strong>' + count;
      };
      // Every compartment is shut with a clear plastic lid, so what is left inside shows through it.
      const lid = (part, items) => '<span class="med-lid" aria-hidden="true"><span class="med-lid-label">' + label(part, items) +
        '</span><i class="med-notch"></i></span>';
      // Scatter only the doses still left in the compartment, at stable pseudo-random spots.
      const scatter = items => items.filter(e => e.status === 'pending').flatMap(e =>
        Array.from({ length:['tablet', 'capsule'].includes(e.unit) ? Math.min(Math.max(Math.ceil(e.amount), 1), 4) : 1 }, (_, n) => [e, n]))
        .map(([e, n], k) => {
          let h = 2166136261;
          for (const c of e.id + ':' + n) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
          const rand = shift => ((h >>> shift) & 255) / 255;
          // Golden-ratio steps spread any number of pills over the floor below the printed label.
          const x = (k * .618 + rand(0) * .35) % 1, y = (k * .382 + .15 + rand(8) * .45) % 1;
          return '<span class="med-loose" style="left:' + (8 + x * 64).toFixed(1) + '%;top:' +
            (26 + y * 50).toFixed(1) + '%;rotate:' + Math.round(rand(16) * 300 - 150) + 'deg">' + pill(e) + '</span>';
        }).join('');
      // The box sits in a frame; opening a compartment moves the camera closer to it instead of opening a window.
      const tray = '<div class="med-tray" role="group" aria-label="' + l('daily_box') + '">' + Object.keys(parts).map(part => {
        const items = groups[part];
        if (!items.length) return '<article class="med-compartment" data-empty data-slot="' + part + '" aria-label="' + l(part) +
          '"><span class="med-well"></span>' + lid(part, items) + '</article>';
        return '<article class="med-compartment' + (st.open === part ? ' med-held' : '') + '" data-slot="' + part +
          '"><button type="button" class="med-open" data-part="' + part + '" aria-label="' + l(part) + '"><span class="med-well">' +
          scatter(items) + '</span>' + lid(part, items) + '</button></article>';
      }).join('') + '</div>';
      const open = groups[st.open];
      const sheet = !open ? '' : '<section class="med-sheet' + (st.arriving ? ' med-enter' : '') + '" aria-label="' + l(st.open) + '">' +
        '<button type="button" class="med-zoom-head" data-part="" aria-label="' + l('close') + '">' + label(st.open, open) +
        '<span class="med-zoom-close" aria-hidden="true">×</span></button><div class="med-sheet-list">' + open.map(e =>
          '<button type="button" class="med-dose" data-open="' + e.id + '" data-status="' + e.status + '">' + pill(e) +
          '<span class="med-dose-info"><b>' + esc(e.name) + '</b><small>' + esc(display(e.due, 'time')) + ' · ' +
          esc(dose(e)) + '</small></span><span class="med-mark" aria-label="' + l(statusLabel(e)) + '">' +
          ({taken:'✓', skipped:'—', pending:'›'})[e.status] + '</span></button>').join('') + '</div></section>';
      const stage = '<div class="med-stage' + (open ? ' med-focused' : '') + '">' + tray + sheet + '</div>';
      const manual = st.day <= st.data.today ? medications.filter(med => med.as_needed_day) : [];
      const purchases = events.filter(e => e.kind === 'purchase');
      return stage + (doses.length ? '' : empty('empty_box')) +
        (manual.length ? '<h2>' + l('other_intakes') + '</h2><div class="med-list">' + manual.map(item =>
          button(pill(item) + '<span>' + esc(item.name) + ' <small>' + esc(dose(item)) + '</small></span><span>＋</span>',
            'data-manual="' + item.id + '"', 'med-line')).join('') + '</div>' : '') +
        (purchases.length ? '<h2>' + l('purchase') + '</h2>' + eventList(purchases) : '');
    }

    function statusLabel(event) {
      if (event.kind === 'purchase' && event.status === 'taken') return 'bought';
      if (event.status === 'pending' && event.due < nowEpoch() && event.kind === 'dose') return 'unrecorded';
      return event.status;
    }

    function eventList(events) {
      return '<div class="med-list">' + events.map(e => '<button type="button" class="med-line med-btn" data-open="' + e.id + '">' +
        pill(e) + '<span class="med-line-name"><b>' + esc(e.name) + '</b><small>' + esc(display(e.due)) +
        (e.kind === 'purchase' ? ' · ' + l('purchase') : ' · ' + esc(dose(e))) + '</small></span><span class="med-status" data-status="' +
        e.status + '">' + l(statusLabel(e)) + '</span></button>').join('') + '</div>';
    }

    function items() {
      const add = '<div class="med-actions">' + button('＋ ' + l('add'), 'data-add', 'med-primary') + '</div>';
      if (!st.data.medications.length) return add + empty('empty_items');
      return add + '<div class="med-item-grid">' + st.data.medications.map(item =>
        '<article class="med-card med-item">' + pill(item) + '<div><h3>' + esc(item.name) + '</h3><p>' +
        l('form_' + item.form) + ' · ' + esc(dose(item)) + (item.strength ? ' · ' + esc(item.strength) : '') +
        '</p><small>' + esc(item.rules.map(r => t('mode_' + r.mode)).join(' · ')) +
        '</small></div>' + button(l('edit'), 'data-edit="' + item.id + '"') + '</article>').join('') + '</div>';
    }

    function filters(withItems) {
      const unique = new Map(st.data.medications.map(item => [item.id, item.name]));
      st.data.past.forEach(e => unique.set(e.medication_id, e.name));
      return '<div class="med-filters">' + (withItems ? '<select aria-label="' + l('items') +
        '" data-filter><option value="">' + l('all') + '</option>' + [...unique].map(([id,name]) =>
          '<option value="' + id + '"' + (id === st.filter ? ' selected' : '') + '>' + esc(name) + '</option>').join('') +
        '</select>' : '') + '<div class="med-period">' + [7, 30, 90].map(days =>
        button(l('days', {count:number(days)}), 'data-period="' + days + '" aria-pressed="' + (days === st.dateRange) + '"')).join('') + '</div></div>';
    }

    function history() {
      const filtered = st.data.past.filter(e => !st.filter || e.medication_id === st.filter);
      return filters(true) + (filtered.length ? eventList(filtered) : empty('empty_history'));
    }

    function stats() {
      const { counts, series, past } = st.data;
      const total = counts.taken + counts.skipped + counts.unrecorded;
      const ratio = total ? new Intl.NumberFormat(lang(), { style:'percent' }).format(counts.taken / total) : '—';
      const max = Math.max(1, ...series.map(d => d.taken + d.skipped + d.unrecorded));
      const labels = ['taken', 'skipped', 'unrecorded'];
      const groups = new Map();
      for (const e of past) {
        if (e.kind !== 'dose') continue;
        const entry = groups.get(e.medication_id) || { name:e.name, taken:0, skipped:0, unrecorded:0 };
        entry[e.status === 'pending' ? 'unrecorded' : e.status]++;
        groups.set(e.medication_id, entry);
      }
      const legend = labels.map(key => '<span><i data-count="' + key + '"></i>' + l(key) + '</span>').join('');
      return filters(false) +
        '<div class="med-metrics"><article class="med-card"><b>' + ratio + '</b><span>' + l('rate') + '</span></article>' +
        [...labels, 'manual'].map(key => '<article class="med-card"><b>' + number(counts[key]) + '</b><span>' +
          l(key === 'manual' ? 'other_intakes' : key) + '</span></article>').join('') + '</div>' +
        '<article class="med-card med-chart"><h2>' + l('trend') + '</h2><div class="med-legend">' + legend +
        '</div><div class="med-chart-bars">' + series.map(d => {
          const label = formatDate(d.day) + ' · ' + labels.map(key => t(key) + ' ' + number(d[key])).join(' · ');
          return '<button type="button" class="med-bar" data-day="' + d.day + '" title="' + esc(label) +
            '" aria-label="' + esc(label) + '">' + labels.slice().reverse().map(key => d[key] ?
              '<i data-count="' + key + '" style="height:' + (d[key] / max * 100) + '%"></i>' : '').join('') + '</button>';
        }).join('') + '</div><div class="med-chart-dates"><span>' + esc(formatDate(series[0].day)) +
        '</span><span>' + esc(formatDate(series.at(-1).day)) + '</span></div></article>' +
        (groups.size ? '<article class="med-card med-breakdown"><h2>' + l('per_med') + '</h2>' + [...groups.values()].map(e =>
          '<div><b>' + esc(e.name) + '</b><span>' + labels.map(key => l(key) + ' ' + number(e[key])).join(' · ') +
          '</span></div>').join('') + '</article>' : '');
    }

    function settings() {
      return '<article class="med-card med-health"><h2>' + l('health') + '</h2><p>' + l('health_hint') +
        '</p>' + checkbox(l('health_share'), 'health', st.data.health) + '</article>';
    }

    function render() {
      if (st.dead) return;
      dateHandle?.destroy();
      dateHandle = null;
      // Keep the scrolled tab bar where it was; the whole view is drawn again.
      const tabScroll = view.querySelector('.med-tabs')?.scrollLeft || 0;
      const body = st.data && ({dashboard:box, items, history, insights:stats, settings})[st.tab]();
      const dateSwitcher = st.tab === 'dashboard' && st.data ? '<div class="med-date">' +
        button('‹', 'data-shift="-1" aria-label="' + l('previous') + '"') + '<div data-day-picker></div>' +
        button('›', 'data-shift="1" aria-label="' + l('next') + '"') +
        (st.day === st.data.today ? '' : button(l('today'), 'data-day="' + st.data.today + '"')) + '</div>' : '';
      view.innerHTML = '<div class="med-layout"><header class="med-head"><div class="med-brand">' +
        '<span class="med-emblem">' + pill({form:'capsule', color:'mint'}) + '</span><h1>' + l('title') +
        '</h1></div></header><nav class="med-tabs" aria-label="' + l('title') + '">' + Object.entries(tabs).map(([key, icon]) =>
        '<button type="button" aria-current="' + (st.tab === key ? 'page' : 'false') + '" data-tab="' + key +
        '"><span aria-hidden="true">' + icon + '</span>' + l(key) + '</button>').join('') +
        '</nav>' + dateSwitcher + '<main class="med-content">' + (st.error ? '<p class="med-error" role="alert">' +
        esc(st.error) + '</p>' : '') + (body || (st.error ? '' : empty('loading'))) + '</main></div>';
      const nav = view.querySelector('.med-tabs');
      nav.scrollLeft = tabScroll;
      // Bring a partly hidden active tab fully into view, without moving the page.
      // The bar snaps to tab starts, so align the tab to its own snap point.
      const active = nav.querySelector('[aria-current=page]');
      const bar = nav.getBoundingClientRect(), current = active.getBoundingClientRect();
      if (current.left < bar.left || current.right > bar.right) active.scrollIntoView({block:'nearest', inline:'start'});
      const stage = view.querySelector('.med-stage.med-focused');
      if (stage) camera(stage);
      const host = shell.querySelector('[data-day-picker]');
      if (host) dateHandle = picker.create(host, {type:'date', label:t('dashboard'), value:st.day,
        onChange:day => switchDay(day)});
    }

    function switchDay(day) {
      if (!day || day === st.day && st.tab === 'dashboard') return;
      st.day = day;
      st.tab = 'dashboard';
      refresh();
    }

    function dialog(title, html) {
      modal?.close();
      const node = document.createElement('dialog');
      node.className = 'med-dialog';
      node.setAttribute('aria-label', t(title));
      node.innerHTML = '<header><h2>' + l(title) + '</h2>' + button('×', 'data-close aria-label="' + l('close') + '"') +
        '</header>' + html;
      const scope = [];
      const dispose = () => scope.splice(0).forEach(handle => handle.destroy());
      node.querySelector('[data-close]').onclick = () => node.close();
      node.addEventListener('close', () => {
        dispose();
        node.remove();
        if (modal === node) modal = null;
      }, {once:true});
      node.track = handle => { scope.push(handle); return handle; };
      node.release = handle => {
        const index = scope.indexOf(handle);
        if (index >= 0) scope.splice(index, 1);
        handle.destroy();
      };
      modal = node;
      shell.append(node);
      node.showModal();
      return node;
    }

    function eventDialog(event, manual = false) {
      const buy = event.kind === 'purchase';
      // An as-needed intake on an earlier day is recorded at the time the person chooses.
      const past = manual && st.day !== st.data.today;
      const recorded = event.recorded ? '<p>' + l('recorded_at', {date:display(event.recorded)}) + '</p>' : '';
      const state = !manual ? '<p class="med-status" data-status="' + event.status + '">' + l(statusLabel(event)) + '</p>' : '';
      const actions = manual ? button(l('taken'), 'data-state="taken"', 'med-primary') :
        event.kind === 'manual' ? button(l('delete_entry'), 'data-state="delete"', 'med-danger') :
        (event.status === 'taken' ? '' : button(l(buy ? 'bought' : 'taken'), 'data-state="taken"', 'med-primary')) +
        (event.status === 'skipped' ? '' : button(l('skip'), 'data-state="skipped"')) +
        (event.status === 'pending' ? '' : button(l('reset'), 'data-state="pending"'));
      const node = dialog(buy ? 'purchase' : 'record', '<div class="med-event">' + pill(event) + '<h3>' +
        esc(event.name) + '</h3><p>' + (buy ? '' : esc(dose(event))) +
        (event.due ? ' · ' + esc(display(event.due)) : '') + '</p>' +
        (event.notes ? '<p class="med-notes">' + esc(event.notes) + '</p>' : '') + state + recorded + '</div>' +
        (past ? '<div class="med-field" data-intake-time><span>' + l('time') + '</span></div>' : '') +
        '<p class="med-error" role="alert"></p><footer class="med-actions">' + actions + '</footer>');
      const requestId = manual ? crypto.randomUUID() : null;
      const timeHost = node.querySelector('[data-intake-time]');
      const clock = timeHost && node.track(picker.create(timeHost, {type:'time', label:t('time'), required:true,
        value:picker.fromEpoch(nowEpoch(), {type:'time'})}));
      node.querySelectorAll('[data-state]').forEach(control => {
        control.onclick = async () => {
          const status = control.dataset.state;
          if (status === 'delete' && !confirm(t('delete_hint'))) return;
          node.querySelectorAll('button').forEach(el => { el.disabled = true; });
          try {
            if (manual) {
              const due = clock ? clock.validate() && picker.toEpoch(st.day + 'T' + clock.value, {type:'datetime'}) : null;
              if (clock && (!due || due > nowEpoch())) throw new Error('invalid');
              await put('/items/' + event.id + '/intake/' + requestId, clock ? {due} : {}, 'POST');
            }
            else if (status === 'delete') await request(base + '/intake/' + event.id, {method:'DELETE'});
            else await put('/events/' + event.id, {status});
            node.close();
            await refresh();
          } catch (error) {
            node.querySelector('[role=alert]').textContent = describe(error);
            node.querySelectorAll('button').forEach(el => { el.disabled = false; });
          }
        };
      });
    }

    function editor(existing) {
      const editable = structuredClone(existing || {
        name:'', notes:'', info:'', strength:'', form:'tablet', color:'mint', amount:'', unit:'tablet',
        tz:picker.settings().timeZone, rules:[], purchase:null, reminders:true, important:true,
      });
      const newRule = () => ({mode:'daily', start:today(), end:null, times:['08:00'], interval:1, weekdays:[], amount:null});
      if (!editable.rules.length) editable.rules.push(newRule());
      const node = dialog(existing ? 'edit' : 'add', '<form><div class="med-editor-top">' +
        '<div data-preview>' + pill(editable) + '</div><div class="med-grid">' +
        field('name', input('name', editable.name, 'maxlength="120" required autofocus')) +
        field('strength', input('strength', editable.strength, 'maxlength="120"')) +
        field('form', select('form', forms, 'form_', editable.form)) +
        field('amount', input('amount', editable.amount, 'type="number" step="any" min="0.000001" max="1000000" required')) +
        field('unit', select('unit', units, 'unit_', editable.unit)) + '</div></div>' +
        '<fieldset class="med-colors"><legend>' + l('color') + '</legend>' + colors.map(color =>
          '<label title="' + l('color_' + color) + '"><input type="radio" name="color" value="' + color +
          '" aria-label="' + l('color_' + color) + '"' + checked(color === editable.color) +
          '><span data-color="' + color + '"></span></label>').join('') + '</fieldset>' +
        field('notes', '<textarea name="notes" rows="2" maxlength="1000">' + esc(editable.notes) + '</textarea>') +
        '<section class="med-form-section med-info" data-info' + (editable.info ? '' : ' hidden') + '><h3>' + l('info_title') +
        '</h3><textarea name="info" rows="10" maxlength="6000" aria-label="' + l('info_title') + '"' +
        (editable.info ? '' : ' hidden') + '>' + esc(editable.info || '') + '</textarea><ul class="med-sources"></ul><p class="med-notice"' +
        (editable.info ? '' : ' hidden') + '>' + l('info_notice') + '</p></section>' +
        '<section class="med-form-section"><h3>' + l('schedule') + '</h3><div data-rules></div>' +
        button('＋ ' + l('add_rule'), 'data-add-rule') + '</section><section class="med-form-section">' +
        checkbox(l('reminders'), 'reminders', editable.reminders) +
        checkbox(l('important'), 'important', editable.important) + '</section>' +
        '<section class="med-form-section"><h3>' + l('purchase') + '</h3>' +
        checkbox(l('purchase_on'), 'buy', !!editable.purchase) + '<div data-buy></div></section>' +
        '<p class="med-error" role="alert"></p><footer class="med-actions">' +
        (existing ? button(l('archive'), 'data-archive', 'med-danger') : '') +
        '<button type="submit" class="med-btn med-primary">' + l('save') + '</button></footer></form>');
      const form = node.querySelector('form');
      // Addresses inside a text box cannot be opened, so the sources are repeated as links.
      const showSources = () => {
        form.querySelector('.med-sources').innerHTML = [...new Set(form.elements.info.value.match(/https:\/\/[^\s<>"')\]]+/g) || [])]
          .slice(0, 8).map(url => url.replace(/[.,;]+$/, '')).map(url => '<li><a href="' + esc(url) +
            '" target="_blank" rel="noopener noreferrer">' + esc(url) + '</a></li>').join('');
      };
      showSources();
      form.elements.info.addEventListener('input', showSources);
      const rulesHost = form.querySelector('[data-rules]');
      let rules = [], buyHandles = [];
      const err = form.querySelector('[role=alert]');
      const value = (target, name) => target.querySelector('[name="' + name + '"]').value;
      const pickerField = (target, label, type, value, options = {}) => {
        const scope = document.createElement('div');
        scope.className = 'med-field';
        const text = document.createElement('span');
        text.textContent = t(label);
        scope.append(text);
        target.append(scope);
        const config = { type, label:t(label), value, required:true, timeZone:editable.tz, ...options };
        return node.track(type === 'range' ? picker.createRange(scope, {...config, type:'date'}) : picker.create(scope, config));
      };
      const dayNames = Array.from({length:7}, (_, index) => {
        return new Intl.DateTimeFormat(lang(), {weekday:'short', timeZone:'UTC'}).format(new Date(Date.UTC(2024, 0, index + 1)));
      });
      const weekOrder = picker.settings().weekStarts === 'monday' ? [0,1,2,3,4,5,6] : [6,0,1,2,3,4,5];

      function readRules() {
        return rules.map(({row, start, times, type}) => {
          const period = type === 'range' ? start.value : {from:start.value, to:null};
          const interval = row.querySelector('[name="interval"]');
          const amount = row.querySelector('[name="rule_amount"]');
          return {
            mode:value(row, 'mode'), start:period.from, end:period.to || null,
            times:times.map(control => control.value), interval:interval ? Number(interval.value) : 1,
            weekdays:[...row.querySelectorAll('[name="weekday"]:checked')].map(el => +el.value),
            amount:amount?.value ? Number(amount.value) : null,
          };
        });
      }

      function drawRules(data) {
        rules.forEach(entry => [entry.start, ...entry.times].forEach(node.release));
        rulesHost.replaceChildren();
        rules = data.map((rule, index) => {
          const row = document.createElement('div');
          row.className = 'med-rule';
          const asNeeded = rule.mode === 'as_needed';
          const single = ['hours','once'].includes(rule.mode);
          const range = rule.mode !== 'once' && !!rule.end;
          const type = range ? 'range' : 'date';
          row.innerHTML = '<div class="med-rule-head">' + field('frequency', select('mode', modes, 'mode_', rule.mode)) +
            (data.length > 1 ? button(l('remove'), 'data-remove-rule') : '') + '</div><div class="med-grid" data-rule-date></div>' +
            (rule.mode === 'once' ? '' : checkbox(l('end'), 'limited', range)) +
            (intervals.includes(rule.mode) ? field('interval', input('interval', rule.interval, 'type="number" min="1" max="365" required') + '<small>' + l('mode_' + rule.mode) + '</small>') : '') +
            (rule.mode === 'weekdays' ? '<fieldset class="med-week"><legend>' + l('weekdays') + '</legend>' +
              weekOrder.map(day => '<label><input type="checkbox" name="weekday" value="' + day + '"' +
              checked(rule.weekdays.includes(day)) + '><span>' + esc(dayNames[day]) + '</span></label>').join('') +
              '</fieldset>' : '') + '<div data-times class="med-grid"></div>' +
            (!asNeeded && !single && rule.times.length < 24 ? button('＋ ' + l('add_time'), 'data-add-time') : '') +
            (!asNeeded ? field('schedule_amount', input('rule_amount', rule.amount, 'type="number" step="any" min="0.000001" max="1000000" placeholder="' + l('optional') + '"')) : '');
          rulesHost.append(row);
          const start = pickerField(row.querySelector('[data-rule-date]'), range ? 'period' : 'start', type,
            range ? {from:rule.start, to:rule.end} : rule.start);
          const scheduleTimes = asNeeded ? [] : (single ? rule.times.slice(0, 1) : rule.times);
          const times = scheduleTimes.map((clock, clockIndex) => {
            const handle = pickerField(row.querySelector('[data-times]'), 'time', 'time', clock);
            if (scheduleTimes.length > 1) {
              const remove = document.createElement('button');
              remove.type = 'button';
              remove.className = 'med-btn med-remove-time';
              remove.textContent = t('remove');
              remove.onclick = () => {
                const current = readRules();
                current[index].times.splice(clockIndex, 1);
                drawRules(current);
              };
              handle.button.parentElement.append(remove);
            }
            return handle;
          });
          row.querySelector('[name="mode"]').onchange = () => {
            const current = readRules();
            if (current[index].mode !== 'as_needed' && !current[index].times.length) current[index].times = ['08:00'];
            if (current[index].mode === 'once') current[index].end = null;
            drawRules(current);
          };
          const limited = row.querySelector('[name="limited"]');
          if (limited) limited.onchange = () => {
            const current = readRules();
            current[index].end = limited.checked ? (current[index].end || current[index].start) : null;
            drawRules(current);
          };
          row.querySelector('[data-remove-rule]')?.addEventListener('click', () => {
            const current = readRules();
            current.splice(index, 1);
            drawRules(current);
          });
          row.querySelector('[data-add-time]')?.addEventListener('click', () => {
            const current = readRules();
            const unused = Array.from({length:24}, (_, h) => String(h).padStart(2, '0') + ':00')
              .find(clock => !current[index].times.includes(clock));
            current[index].times.push(unused || '08:30');
            drawRules(current);
          });
          return {row, start, times, type};
        });
        form.querySelector('[data-add-rule]').hidden = data.length >= 12;
      }

      function readPurchase() {
        const { elements } = form;
        if (!elements.buy.checked || !buyHandles.length) return null;
        return { mode:elements.buy_mode.value, interval:Number(elements.buy_interval?.value || 1),
          start:buyHandles[0].value, clock:buyHandles[1].value };
      }

      function drawPurchase(purchase) {
        const host = form.querySelector('[data-buy]');
        buyHandles.forEach(node.release);
        buyHandles = [];
        host.replaceChildren();
        if (!form.elements.buy.checked) return;
        const data = purchase || { mode:'once', start:today(), clock:'09:00', interval:1 };
        host.innerHTML = '<div class="med-grid" data-buy-plan>' +
          field('frequency', select('buy_mode', ['once','days','weeks','months'], 'mode_', data.mode)) +
          (data.mode !== 'once' ? field('interval', input('buy_interval', data.interval, 'type="number" min="1" max="365" required')) : '') +
          '</div>';
        const plan = host.querySelector('[data-buy-plan]');
        buyHandles = [pickerField(plan, 'start', 'date', data.start), pickerField(plan, 'time', 'time', data.clock)];
        form.elements.buy_mode.onchange = () => drawPurchase(readPurchase());
      }

      const preview = () => {
        form.querySelector('[data-preview]').innerHTML = pill({
          form:form.elements.form.value, color:form.elements.color.value,
        });
      };
      form.addEventListener('change', event => {
        if (['color','form'].includes(event.target.name)) preview();
      });
      form.querySelector('[data-add-rule]').onclick = () => drawRules([...readRules(), newRule()]);
      form.elements.buy.onchange = () => drawPurchase(editable.purchase);
      form.elements.reminders.onchange = () => { form.elements.important.disabled = !form.elements.reminders.checked; };
      form.elements.reminders.onchange();
      drawRules(editable.rules);
      drawPurchase(editable.purchase);
      form.onsubmit = async event => {
        event.preventDefault();
        const { elements } = form;
        const payload = {
          name:elements.name.value.trim(), notes:elements.notes.value.trim(), info:elements.info.value.trim(), strength:elements.strength.value.trim(),
          form:elements.form.value, color:elements.color.value,
          amount:Number(elements.amount.value), unit:elements.unit.value, tz:editable.tz,
          reminders:elements.reminders.checked, important:elements.important.checked,
          rules:readRules(), purchase:readPurchase(),
        };
        if (!payload.name || !rules.every(r => r.start.validate() && r.times.every(h => h.validate())) ||
          !buyHandles.every(handle => handle.validate())) {
          err.textContent = t('invalid');
          return;
        }
        const submit = form.querySelector('[type=submit]');
        submit.disabled = true;
        await save();
        async function save() {
          try {
            await put('/items' + (existing ? '/' + existing.id : ''), payload, existing ? 'PUT' : 'POST');
            node.close();
            await refresh();
          } catch (error) {
            err.textContent = describe(error);
            submit.disabled = false;
          }
        }
      };
      form.querySelector('[data-archive]')?.addEventListener('click', async event => {
        if (!confirm(t('archive_hint'))) return;
        event.target.disabled = true;
        try {
          await request(base + '/items/' + existing.id, {method:'DELETE'});
          node.close();
          await refresh();
        } catch (error) {
          err.textContent = describe(error);
          event.target.disabled = false;
        }
      });

      showAI();

      async function showAI() {
        try {
          st.ai = await request(aiBase);
        } catch {
          return;
        }
        if (!node.isConnected || opts.publicView && !st.ai.enabled) return;
        const section = form.querySelector('[data-info]');
        const cost = st.ai.credits?.text > 0 ? ' · ' + l('ai_cost', {cost:st.ai.credits.text}) : '';
        const infoRow = document.createElement('div');
        infoRow.className = 'med-ai-row';
        infoRow.innerHTML = button('✦ ' + l('info_ask') + cost);
        section.querySelector('h3').after(infoRow);
        // The form is long: the answer to this button has to show next to it, not at the bottom.
        const infoError = document.createElement('p');
        infoError.className = 'med-error';
        infoError.setAttribute('role', 'alert');
        infoRow.after(infoError);
        section.hidden = false;
        const loadAI = () => {
          premiumScript ||= new Promise((resolve, reject) => {
            const script = document.createElement('script');
            script.src = window.asset(base + '/ai-ui.js');
            script.onload = resolve;
            script.onerror = reject;
            document.head.append(script);
          }).catch(error => { premiumScript = null; throw error; });
          return premiumScript;
        };
        // Both AI buttons are locked without Premium and unavailable while AI is switched off.
        const wire = (row, run, message = err) => {
          const aiButton = row.querySelector('button');
          if (!st.ai.premium) window.mvmOS.premiumGate?.(row);
          aiButton.onclick = async () => {
            if (!st.ai.enabled) {
              message.textContent = t('ai_unavailable');
              return;
            }
            aiButton.disabled = true;
            message.textContent = '';
            try {
              await loadAI();
              if (node.isConnected) await run(aiButton);
            } catch (error) {
              if (error.message !== 'credit_cancelled') message.textContent = describe(error);
            } finally {
              aiButton.disabled = false;
            }
          };
        };
        wire(infoRow, async aiButton => {
          const name = form.elements.name.value.trim();
          if (!name) {
            infoError.textContent = t('info_need_name');
            return;
          }
          const label = aiButton.innerHTML;
          aiButton.textContent = t('info_asking');
          try {
            const info = await window.MedicationsAI.info({
              body:{ name, strength:form.elements.strength.value.trim(), form:form.elements.form.value, lang:lang() },
              ask:body => request(aiBase + '/info', {method:'POST', body:JSON.stringify(body)}, true),
            });
            if (!node.isConnected) return;
            form.elements.info.value = info;
            showSources();
            form.elements.info.hidden = section.querySelector('.med-notice').hidden = false;
            infoError.textContent = t('ai_review');
          } finally {
            aiButton.innerHTML = label;
          }
        }, infoError);
        if (existing) return;
        const row = document.createElement('div');
        row.className = 'med-ai-row';
        row.innerHTML = button('✦ ' + l('ai_add'));
        form.prepend(row);
        wire(row, () => {
            window.MedicationsAI.open(node, {
              t, l, opts:st.ai, describe,
              extract:body => request(aiBase, {method:'POST', body:JSON.stringify({...body, lang:lang()})}, true),
              apply(draft) {
                for (const key of ['name','strength','form']) {
                  if (draft[key]) form.elements[key].value = draft[key];
                }
                if (draft.amount) form.elements.amount.value = draft.amount;
                if (draft.unit) form.elements.unit.value = draft.unit;
                if (draft.rules) drawRules(draft.rules.map(rule => ({...rule, start:rule.start || today(),
                  times:rule.times.length || rule.mode === 'as_needed' ? rule.times : ['08:00']})));
                preview();
                err.textContent = t('ai_review');
              },
            });
        });
      }
    }

    const wait = ms => new Promise(done => setTimeout(done, ms));

    // Point the camera at the open compartment: scale the whole box around it until it fills the frame.
    function camera(stage) {
      const tray = stage.querySelector('.med-tray');
      const cell = st.open && tray.querySelector('[data-slot="' + st.open + '"]');
      const W = tray.offsetWidth, H = tray.offsetHeight;
      // A wide, low box on a large screen gets a taller frame, so the camera can really come close.
      stage.style.height = stage.offsetHeight + 'px';
      void stage.offsetHeight;
      if (!cell) {
        tray.style.transform = '';
        stage.style.height = H + 'px';
        return;
      }
      const frame = Math.max(H, Math.min(W, 480));
      const w = cell.offsetWidth, h = cell.offsetHeight;
      const scale = Math.min(W / w, frame / h);
      const x = tray.clientLeft + cell.offsetLeft + w / 2, y = tray.clientTop + cell.offsetTop + h / 2;
      stage.style.height = frame + 'px';
      tray.style.transform = 'translate(' + (W / 2 - scale * x) + 'px,' + (frame / 2 - scale * y) + 'px) scale(' + scale + ')';
      const sheet = stage.querySelector('.med-sheet');
      if (sheet) {
        const width = Math.min(W, Math.max(w * scale, 560)), height = Math.min(frame, h * scale);
        Object.assign(sheet.style, { left:(W - width) / 2 + 'px', top:(frame - height) / 2 + 'px', width:width + 'px', height:height + 'px' });
      }
    }

    // Lift the clear lid, move the camera closer until the compartment fills the frame, then list what is inside.
    async function openCompartment(compartment, part) {
      compartment.classList.add('med-lifting');
      await wait(420);
      if (st.dead || st.tab !== 'dashboard' || st.open) return;
      const stage = compartment.closest('.med-stage');
      st.open = part;
      compartment.classList.replace('med-lifting', 'med-held');
      stage.classList.add('med-moving', 'med-focused');
      camera(stage);
      await wait(800);
      if (st.dead || st.open !== part) return;
      st.arriving = true;
      render();
    }

    // The reverse: put the list away, move the camera back over the whole box, then let the lid fall shut.
    async function closeCompartment() {
      const part = st.open;
      const stage = view.querySelector('.med-stage');
      const sheet = stage?.querySelector('.med-sheet');
      if (!stage) return;
      sheet?.classList.add('med-leave');
      await wait(280);
      sheet?.remove();
      st.open = '';
      stage.classList.add('med-moving');
      stage.classList.remove('med-focused');
      camera(stage);
      await wait(800);
      stage.querySelector('[data-slot="' + part + '"]')?.classList.replace('med-held', 'med-shutting');
      await wait(400);
      if (!st.dead && !st.open) render();
    }

    shell.onclick = async event => {
      const target = event.target.closest('button');
      if (!target || target.closest('dialog')) return;
      const data = target.dataset;
      if ('add' in data && st.data) return editor();
      if (data.open) {
        const found = [...st.data.events, ...st.data.past].find(e => e.id === data.open);
        if (found) eventDialog(found);
      } else if (data.manual) {
        const med = st.data.medications.find(item => item.id === data.manual);
        if (med) eventDialog(med, true);
      } else if (data.edit) {
        editor(st.data.medications.find(item => item.id === data.edit));
      } else if ('part' in data) {
        if (st.animating) return;
        const compartment = target.closest('.med-compartment');
        if (!matchMedia('(prefers-reduced-motion: reduce)').matches && (data.part || st.open)) {
          st.animating = true;
          try {
            await (data.part ? openCompartment(compartment, data.part) : closeCompartment());
          } finally {
            st.animating = false;
            st.arriving = false;
          }
          return;
        }
        st.open = data.part;
        render();
      } else if (data.period) {
        st.dateRange = +data.period;
        await refresh();
      } else if (data.tab) {
        st.tab = data.tab;
        render();
      } else if (data.day) {
        switchDay(data.day);
      } else if (data.shift) {
        // Use UTC only for arithmetic on the canonical date, independent of DST.
        const epoch = picker.toEpoch(st.day, {type:'date', timeZone:'UTC'});
        const day = picker.fromEpoch(epoch + +data.shift * 86400, {type:'date', timeZone:'UTC'});
        switchDay(day);
      }
    };

    shell.onchange = async event => {
      const control = event.target;
      if (control.matches('[data-filter]')) {
        st.filter = control.value;
        render();
      } else if (control.matches('[name="health"]')) {
        control.disabled = true;
        try {
          const result = await put('/health', {enabled:control.checked});
          st.data.health = result.enabled;
          st.error = '';
        } catch (error) {
          st.error = describe(error);
        }
        render();
      }
    };

    const settingsChanged = () => {
      appearance();
      if (st.day && !modal) refresh();
    };
    window.addEventListener('settings-changed', settingsChanged);
    window.addEventListener('i18n-loaded', settingsChanged);

    let timer;
    picker.ready().then(async () => {
      if (st.dead) return;
      st.day = today();
      render();
      await refresh();
      if (opts.eventId && /^[a-f0-9]{32}$/.test(opts.eventId) && !st.dead) {
        try {
          const event = await request(base + '/events/' + opts.eventId);
          if (!st.dead) eventDialog(event);
        } catch (error) {
          st.error = describe(error);
          render();
        }
      }
      if (st.dead) return;
      timer = setInterval(() => {
        if (!modal && !document.hidden) {
          if (st.day === st.data?.today) st.day = today();
          refresh();
        }
      }, 60000);
    });
    return { destroy() {
      st.dead = true;
      observer.disconnect();
      clearInterval(timer);
      window.removeEventListener('settings-changed', settingsChanged);
      window.removeEventListener('i18n-loaded', settingsChanged);
      dateHandle?.destroy();
      modal?.close();
      shell.remove();
    } };
  }

  window.MedicationsWidget = { mount, t, renderSettings, saveSettings };
})();
