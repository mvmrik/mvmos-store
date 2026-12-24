(() => {
  'use strict';

  const base = '/apps/weather/';
  let assetLoad;
  function load() {
    if (assetLoad) return assetLoad;
    assetLoad = Promise.all(['weather.css', 'i18n.js', 'scene.js', 'sky.js', 'detail.js', ...(!mvmOS.dateTimePicker ? ['/datetime-picker.js'] : [])].map(file => {
      return new Promise((resolve, reject) => {
        const path = file.startsWith('/') ? file : base + file;
        const isStyle = file.endsWith('.css');
        const el = document.createElement(isStyle ? 'link' : 'script');
        if (isStyle) {
          el.rel = 'stylesheet';
          el.href = window.asset(path);
        } else {
          el.src = window.asset(path);
        }
        el.onload = resolve;
        el.onerror = () => { el.remove(); reject(new Error(path)); };
        document.head.append(el);
      });
    })).catch(error => {
      assetLoad = null;
      throw error;
    });
    return assetLoad;
  }

  const element = (tag, className, content) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (content != null) node.textContent = content;
    if (tag === 'button') node.type = 'button';
    return node;
  };
  const labels = () => window.WeatherI18n[mvmOS.lang] || window.WeatherI18n[mvmOS.pubLang] || window.WeatherI18n.en;
  const sofia = {id: 727011, name: 'Sofia', local: 'София', country: 'BG', lat: 42.6977, lon: 23.3219};
  // Coverage and range are shown as the provider publishes them; `cc` marks sources credited under CC BY 4.0.
  const PROVIDERS = {
    met: {name: 'MET Norway', coverage: 'coverageWorld', days: 10, cc: true,
      links: [['MET Norway', 'https://api.met.no/weatherapi/locationforecast/2.0/documentation']]},
    dwd: {name: 'DWD MOSMIX', coverage: 'coverageStations', days: 10,
      links: [['DWD MOSMIX', 'https://www.dwd.de/EN/ourservices/met_application_mosmix/met_application_mosmix.html'], ['Bright Sky', 'https://brightsky.dev/']]},
    nws: {name: 'NWS', coverage: 'coverageUs', days: 7,
      links: [['NOAA National Weather Service', 'https://www.weather.gov/']]},
    smhi: {name: 'SMHI', coverage: 'coverageNordic', days: 10, cc: true,
      links: [['SMHI', 'https://opendata.smhi.se/']]}
  };
  const login = () => location.replace('/pub/apphub/?return=' + encodeURIComponent(location.href));

  // `surface` is 'widget' or 'wallpaper' when the desktop draws the scene by itself: no toolbar,
  // no controls, nothing to click; the place and the forecast come from the profile as in the app.
  function mount(root, {publicPage = false, surface = null} = {}) {
    const lifetime = new AbortController();
    const token = () => publicPage ? localStorage.getItem('apphub_token') : AppHub.getToken();
    const prefix = publicPage ? '/pub/weather' : '/api/apps/weather';
    const picker = mvmOS.dateTimePicker;
    const lang = mvmOS.lang || mvmOS.pubLang || 'en';
    const messages = labels();
    const t = (key, values = {}) => messages[key].replace(/\{(\w+)\}/g, (_, name) => values[name]);
    const regionNames = new Intl.DisplayNames(lang, {type: 'region'});
    const weekdays = new Intl.DateTimeFormat(lang, {weekday: 'short', timeZone: 'UTC'});
    const number = new Intl.NumberFormat(lang, {maximumFractionDigits: 0});
    const decimal = new Intl.NumberFormat(lang, {maximumFractionDigits: 1});
    const percent = new Intl.NumberFormat(lang, {style: 'percent', maximumFractionDigits: 0});
    // Forecast values are kept in °C, m/s and hPa; the shared units follow the system or the Apps Hub profile.
    const units = mvmOS.units;
    const temperature = v => units.format('temperature', v, {lang});
    const tempShort = v => units.format('temperature', v, {lang, short: true});
    const speed = v => units.format('speed', v, {lang});
    const pressure = v => units.format('pressure', v, {lang});
    const showDate = (epoch, type) => picker.format(picker.fromEpoch(epoch, {type}), {type, lang});

    const ui = element('section', surface ? `wx-app wx-surface wx-surface-${surface}` : 'wx-app');
    ui.innerHTML = `
      <div class="wx-shell">
        <div class="wx-toolbar">
          <button type="button" class="wx-brand" aria-haspopup="dialog" aria-expanded="false"><span aria-hidden="true">⚙</span><strong></strong></button>
          <div class="wx-places">
            <form class="wx-search" role="search">
              <span aria-hidden="true">⌕</span>
              <input type="search" maxlength="80" autocomplete="off">
            </form>
            <div class="wx-results" hidden></div>
          </div>
          <button type="button" class="wx-saved" aria-pressed="false"></button>
          <section class="wx-settings" role="dialog" hidden></section>
        </div>
        <div class="wx-stage">
          <div class="wx-spinner" aria-hidden="true"></div>
          <canvas aria-hidden="true"></canvas>
          <div class="wx-segments" role="group"></div>
          <div class="wx-sky">
            <div class="wx-orb wx-sky-time" role="slider" tabindex="0" hidden>
              <canvas width="88" height="88" aria-hidden="true"></canvas>
            </div>
            <button type="button" class="wx-orb wx-sky-next" hidden>
              <canvas width="88" height="88" aria-hidden="true"></canvas>
            </button>
          </div>
          <section class="wx-current" hidden>
            <div class="wx-summary">
              <span class="wx-interval"></span>
              <div class="wx-temperature">
                <strong>—</strong><span aria-hidden="true"></span>
              </div>
              <p class="wx-condition"></p>
              <p class="wx-range"></p>
            </div>
            <dl class="wx-metrics"></dl>
          </section>
          <div class="wx-corner">
            <div class="wx-drive">
              <button type="button" data-step="-1">←</button>
              <button type="button" data-step="0"><strong></strong><small></small></button>
              <button type="button" data-step="1">→</button>
            </div>
          </div>
          <p class="wx-sources"></p>
        </div>
        <div class="wx-status" role="status" hidden></div>
      </div>`;
    root.replaceChildren(ui);
    const find = selector => ui.querySelector(selector);
    const search = find('input');
    const results = find('.wx-results');
    const stage = find('.wx-stage');
    const road = find('.wx-segments');
    const previous = find('[data-step="-1"]');
    const today = find('[data-step="0"]');
    const next = find('[data-step="1"]');
    const savedButton = find('.wx-saved');
    const settingsButton = find('.wx-brand');
    const settingsPanel = find('.wx-settings');
    const status = find('.wx-status');
    const current = find('.wx-current');
    const skyTime = find('.wx-sky-time');
    const skyNext = find('.wx-sky-next');

    find('.wx-brand strong').textContent = t('title');
    settingsButton.title = t('settings');
    settingsButton.setAttribute('aria-label', `${t('title')} · ${t('settings')}`);
    settingsPanel.setAttribute('aria-label', t('settings'));
    search.placeholder = t('search');
    search.setAttribute('aria-label', t('search'));
    road.setAttribute('aria-label', t('road'));
    skyTime.setAttribute('aria-label', t('skyTime'));
    skyTime.title = t('skyHint');
    [previous, next].forEach((button, i) => button.setAttribute('aria-label', t(['previous', 'next'][i])));

    const segments = Array.from({length: 7}, () => {
      const segment = element('button', 'wx-segment');
      segment.hidden = true;
      segment.onclick = () => {
        if (performance.now() < swipeUntil) return;
        const index = Number(segment.dataset.day);
        if (inspected && index === dayIndex) openDetail();
        else selectDay(index, undefined, true);
      };
      // A press that is held on the road opens the forecast of all days; a quick click still opens the day.
      let roadHold = 0, roadStart = null;
      const stopRoadHold = () => { clearTimeout(roadHold); roadHold = 0; };
      segment.addEventListener('pointerdown', event => {
        if (!event.isPrimary || event.button !== 0) return;
        stopRoadHold();
        roadStart = [event.clientX, event.clientY];
        roadHold = setTimeout(() => {
          roadHold = 0;
          swipeUntil = performance.now() + 700;
          openOverview();
        }, 550);
      });
      segment.addEventListener('pointermove', event => {
        if (roadHold && roadStart && Math.hypot(event.clientX - roadStart[0], event.clientY - roadStart[1]) > 10) stopRoadHold();
      });
      for (const name of ['pointerup', 'pointercancel', 'pointerleave']) segment.addEventListener(name, stopRoadHold);
      segment.addEventListener('contextmenu', event => { if (roadHold || performance.now() < swipeUntil) event.preventDefault(); });
      road.append(segment);
      return segment;
    });
    const scene = WeatherScene.create(find('.wx-stage > canvas'), segments, current);

    let settings = {default: null, primary: 'auto', secondary: 'auto'};
    let place = sofia, data, days = [], dayIndex = 0, timeIndex = 0, saved = [];
    let inspected = false, swipeUntil = 0, heldMode = null;
    let timeline = [], slotIndex = 0, previousArc, drag, pinned = false;
    let typed = false, forecastRequest, searchRequest, searchTimer, saving = false, savedReady = false;

    async function api(path, {method = 'GET', signal = lifetime.signal} = {}) {
      const response = await fetch(prefix + path, {method, signal, headers: {'X-Pub-Token': token() || ''}});
      if (!response.ok) {
        if (response.status === 401 && publicPage) login();
        throw new Error(String(response.status));
      }
      return response.json();
    }

    function placeName(city) {
      return lang === 'bg' && city.country === 'BG' ? city.local : city.name;
    }

    let signSavedButton = null;
    function updateSave() {
      const marked = saved.some(city => city.id === place.id);
      for (const button of [savedButton, signSavedButton]) {
        if (!button) continue;
        button.textContent = marked ? '★' : '☆';
        button.title = t(marked ? 'remove' : 'save');
        button.setAttribute('aria-label', button.title);
        button.setAttribute('aria-pressed', marked);
        button.disabled = !savedReady || saving;
      }
    }

    let statusTimer = 0;
    status.onclick = event => { if (!event.target.closest('button')) status.hidden = true; };
    function showStatus(key, retry) {
      clearTimeout(statusTimer);
      // The scene shows a default clear sky until the forecast arrives, so it
      // stays blurred with a spinner for as long as the real weather is awaited.
      stage.classList.toggle('wx-loading', key === 'loading' || key === 'locating');
      status.hidden = !key;
      status.replaceChildren();
      if (key) status.append(element('span', '', t(key)));
      if (retry) {
        const button = element('button', '', t('retry'));
        button.onclick = retry;
        status.append(button);
      }
      // A plain notice fades away by itself so it never hides the weather for long.
      if (key && !retry && key !== 'loading' && key !== 'locating') statusTimer = setTimeout(() => { status.hidden = true; }, 6000);
    }

    function describe(point) {
      return t(WeatherScene.condition(point));
    }

    function render() {
      if (!typed && document.activeElement !== search) search.value = placeName(place);
      updateSave();
      current.hidden = !inspected || !days.length;
      for (const entry of days) {
        const name = weekdays.format(new Date(entry.date + 'T12:00:00Z'));
        entry.label.range = name.charAt(0).toLocaleUpperCase(lang) + name.slice(1);
        entry.label.day = number.format(Number(entry.date.split('-')[2]));
      }
      previous.disabled = !days.length || dayIndex === 0;
      today.disabled = !days.length;
      next.disabled = !days.length || dayIndex >= days.length - 1;
      const day = days[dayIndex];
      const point = day?.points[timeIndex];
      const isCurrent = point && point.time <= Date.now() / 1000 && slotIndex === 0;
      today.querySelector('strong').textContent = day ? (dayIndex === 0 ? t('today') : picker.format(day.date, {type: 'date', lang})) : t('today');
      today.querySelector('small').textContent = point ? (isCurrent ? t('now') + ' · ' : '') + showDate(point.time, 'time') : '';
      today.setAttribute('aria-label', `${t('today')}${point ? ' · ' + showDate(point.time, 'datetime') : ''}`);
      const used = data?.providers || [];
      find('.wx-interval').textContent = point?.provider && used.length > 1 && point.provider !== used[0]
        ? PROVIDERS[point.provider]?.name || ''
        : point?.hours > 1 ? t('interval', {hours: point.hours}) : '';
      find('.wx-temperature strong').textContent = tempShort(point?.temperature);
      find('.wx-temperature strong').setAttribute('aria-label', temperature(point?.temperature));
      find('.wx-temperature span').textContent = point ? WeatherScene.icon(point) : '';
      find('.wx-condition').textContent = point ? describe(point) : '';
      find('.wx-range').textContent = day ? `↓ ${tempShort(day.min)}  ↑ ${tempShort(day.max)}` : '';
      renderCredits(used);

      segments.forEach((segment, i) => {
        const target = days[dayIndex + i];
        segment.hidden = !target;
        if (!target) return;
        segment.dataset.day = dayIndex + i;
        const name = dayIndex + i === 0 ? t('today') : weekdays.format(new Date(target.date + 'T12:00:00Z'));
        segment.setAttribute('aria-label', `${name}, ${picker.format(target.date, {type: 'date', lang})}`);
        segment.setAttribute('aria-pressed', inspected && i === 0);
        const opensDetail = inspected && i === 0;
        if (opensDetail) segment.setAttribute('aria-haspopup', 'dialog'); else segment.removeAttribute('aria-haspopup');
        segment.title = opensDetail ? t('openDetails') : '';
      });
      renderSky();
      if (!point || !inspected) {
        scene.setDetails(null);
        if (heldMode) applyHeld();
        return;
      }
      const windDirection = point.direction == null ? '' : `${number.format(point.direction)}°`;
      const metrics = [
        ['feels', point.feels, temperature, undefined, 'thermometer'],
        ['wind', point.wind, speed, windDirection, 'wind'],
        ['gust', point.gust, speed, undefined, 'gust'],
        ['humidity', point.humidity, n => percent.format(n / 100), undefined, 'drop'],
        ['pressure', point.pressure, pressure, undefined, 'gauge'],
        ['clouds', point.clouds, n => percent.format(n / 100), undefined, 'cloud'],
        ['precipitation', point.precipitation, n => `${decimal.format(n)} mm`, undefined, 'umbrella']
      ];
      find('.wx-metrics').replaceChildren(...metrics.filter(([, value]) => typeof value === 'number').map(([key, value, format, direction]) => {
        const block = element('div');
        const result = element('dd', '', format(value));
        if (direction) {
          const arrow = element('span', 'wx-wind', '↓');
          arrow.style.rotate = direction;
          arrow.title = t('windFrom', {direction});
          arrow.setAttribute('aria-label', arrow.title);
          const bearing = element('span', 'wx-wind-direction');
          bearing.append(arrow, element('small', '', direction));
          result.append(' ', bearing);
        }
        block.append(element('dt', '', t(key)), result);
        return block;
      }));
      const wind = typeof point.wind === 'number';
      const gust = typeof point.gust === 'number';
      const bearing = point.direction == null ? null : point.direction;
      scene.setDetails({
        pair: [
          {
            glyph: WeatherScene.icon(point),
            head: tempShort(point.temperature),
            sub: {text: day ? `↓ ${tempShort(day.min)}  ↑ ${tempShort(day.max)}` : '', bearing: null, degrees: ''},
            cell: {glyph: 'thermometer', value: typeof point.feels === 'number' ? tempShort(point.feels) : '—'}
          },
          {
            glyph: 'wind',
            head: wind ? speed(point.wind) : '—',
            sub: {text: gust ? speed(point.gust) : '', bearing, degrees: windDirection},
            cell: {glyph: 'umbrella', value: typeof point.precipitation === 'number' ? `${decimal.format(point.precipitation)} mm` : '—'}
          }
        ],
        icon: WeatherScene.icon(point), temperature: tempShort(point.temperature), condition: '', range: '', cells: []
      });
      if (heldMode) applyHeld();
    }

    // Clicking the day that is already open shows its detailed forecast over the app.
    let detail = null;
    function openDetail() {
      const day = days[dayIndex];
      if (!day || detail) return;
      detail = WeatherDetail.open({
        day: {...day, start: day.sample, sample: dayIndex === 0 ? day.sample : daySummary(day)}, next: days[dayIndex + 1]?.points[0], place, lang, t, picker, units, number, decimal, percent, showDate, publicPage, host: ui,
        sky: WeatherSky, icon: WeatherScene.icon, describe,
        onClose: () => { detail = null; }
      });
    }

    // Holding the road shows every day together, as one point per day, in the same window as one day's details.
    function openOverview() {
      if (detail || !days.length) return;
      detail = WeatherDetail.open({
        days: days.map((entry, index) => ({...entry, sample: index === 0 ? entry.sample : daySummary(entry)})),
        place, lang, t, picker, units, number, decimal, percent, showDate, publicPage, host: ui,
        sky: WeatherSky, icon: WeatherScene.icon, describe,
        onClose: () => { detail = null; }
      });
    }

    function setOrb(element, slot) {
      element.style.setProperty('--orb-x', `${slot.x * 100}%`);
      element.style.setProperty('--orb-y', `${slot.y * 100}%`);
      element.dataset.body = slot.arc.sun ? 'sun' : 'moon';
      WeatherSky.paint(element.querySelector('canvas'), slot);
    }

    // The panel of an opened day shows the hour that is selected (first the hour closest to midday), and changes with it.
    // The whole day (what the road shows ahead, and the detailed forecast) is taken from all its hours.
    function daySummary(day) {
      const point = day.sample;
      if (!day.summary) {
        const numbers = key => day.points.map(entry => entry[key]).filter(value => typeof value === 'number');
        const winds = numbers('wind'), gusts = day.points.map(entry => entry.gust ?? entry.wind).filter(value => typeof value === 'number');
        const rain = numbers('precipitation');
        day.summary = {
          ...point,
          symbol: day.wettest?.symbol ?? point.symbol,
          wind: winds.length ? winds.reduce((a, b) => a + b, 0) / winds.length : point.wind,
          gust: gusts.length ? Math.max(...gusts) : point.gust,
          precipitation: rain.length ? rain.reduce((a, b) => a + b, 0) : point.precipitation
        };
      }
      return day.summary;
    }

    function renderSky() {
      const slot = timeline[slotIndex];
      skyTime.hidden = !slot;
      skyNext.hidden = true;
      if (!slot) return;
      skyTime.toggleAttribute('data-jump', previousArc !== slot.arc);
      const arcChanged = previousArc !== slot.arc;
      previousArc = slot.arc;
      setOrb(skyTime, slot);
      if (ghosts.length && arcChanged) showGhosts();
      
      const label = [t(slot.arc.sun ? 'sun' : 'moon'), showDate(slot.point.time, 'datetime'), describe(slot.point)];
      if (slot.phase) label.push(t('moonLight', {percent: percent.format(slot.phase.lit)}));
      skyTime.setAttribute('aria-valuemin', 0);
      skyTime.setAttribute('aria-valuemax', timeline.length - 1);
      skyTime.setAttribute('aria-valuenow', slotIndex);
      skyTime.setAttribute('aria-valuetext', label.join(' · '));
      const following = timeline[slotIndex + 1];
      if (!following || following.arc.sun === slot.arc.sun) return;
      setOrb(skyNext, following);
      skyNext.style.setProperty('--orb-x', '8.3%');
      skyNext.style.setProperty('--orb-y', '39.3%');
      skyNext.title = `${t(following.arc.sun ? 'sun' : 'moon')} · ${showDate(following.point.time, 'datetime')}`;
      skyNext.setAttribute('aria-label', skyNext.title);
      skyNext.hidden = false;
    }

    function selectSlot(index, reveal = true, keepRoadFocus = false) {
      const slot = timeline[index];
      if (!slot) return;
      slotIndex = index;
      dayIndex = slot.day;
      timeIndex = slot.hour;
      inspected = reveal;
      render();
      scene.set(days, dayIndex, slot.point, false, inspected, place.lat);
      if (keepRoadFocus) segments[0].focus({preventScroll: true});
      if (data.stale) showStatus('stale', () => openPlace(place));
    }

    function selectDay(index, hour, keepRoadFocus = false, reveal = true) {
      const day = days[index];
      if (!day) return;
      const selectedHour = hour ?? (index === 0 ? 0 : day.points.indexOf(day.sample));
      selectSlot(day.offset + selectedHour, reveal, keepRoadFocus);
    }

    skyNext.onclick = () => {
      selectSlot(slotIndex + 1);
      skyTime.focus({preventScroll: true});
    };
    skyTime.onkeydown = event => {
      const movement = {ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1};
      let target;
      if (Object.hasOwn(movement, event.key)) target = slotIndex + movement[event.key];
      else if (event.key === 'Home') target = 0;
      else if (event.key === 'End') target = timeline.length - 1;
      else if (event.key === ' ' || event.key === 'Enter') target = slotIndex;
      else return;
      event.preventDefault();
      event.stopPropagation();
      selectSlot(Math.max(0, Math.min(timeline.length - 1, target)));
    };

    const skyLayer = find('.wx-sky');
    let ghosts = [];
    function showGhosts() {
      hideGhosts();
      const active = timeline[slotIndex];
      if (!active) return;
      for (let i = 0; i < timeline.length; i++) {
        const slot = timeline[i];
        if (slot.arc !== active.arc) continue;
        const dot = element('span', 'wx-ghost');
        dot.style.left = `${slot.x * 100}%`;
        dot.style.top = `${slot.y * 100}%`;
        // A ghost is a stop the body can jump to with one click.
        dot.onclick = event => {
          event.stopPropagation();
          if (i !== slotIndex) selectSlot(i);
        };
        ghosts.push(dot);
      }
      skyLayer.prepend(...ghosts);
    }
    function hideGhosts() {
      ghosts.forEach(dot => dot.remove());
      ghosts = [];
    }
    skyTime.onpointerenter = () => { if (!drag) showGhosts(); };
    skyTime.onpointerleave = () => { if (!drag && !pinned) hideGhosts(); };
    skyTime.onfocus = () => { if (!drag) showGhosts(); };
    skyTime.onblur = () => { if (!drag && !pinned) hideGhosts(); };
    // Clicking the Sun or Moon keeps the stops visible until it is clicked again or the user clicks elsewhere.
    function unpin() {
      if (!pinned) return;
      pinned = false;
      if (!skyTime.matches(':hover, :focus-visible')) hideGhosts();
    }
    document.addEventListener('pointerdown', event => {
      if (pinned && !event.target.closest?.('.wx-sky-time, .wx-ghost')) unpin();
    }, {capture: true, signal: lifetime.signal});

    skyTime.onpointerdown = event => {
      const active = timeline[slotIndex];
      if (!active || !event.isPrimary || event.button !== 0) return;
      event.preventDefault();
      const bounds = stage.getBoundingClientRect();
      let first = slotIndex, last = slotIndex;
      while (timeline[first - 1]?.arc === active.arc) first--;
      while (timeline[last + 1]?.arc === active.arc) last++;
      drag = {id: event.pointerId, first, last, start: slotIndex, startX: event.clientX, left: bounds.left, width: bounds.width,
        offset: (event.clientX - bounds.left) / bounds.width - active.x};
      skyTime.setPointerCapture(event.pointerId);
      skyTime.setAttribute('data-dragging', '');
      skyTime.focus({preventScroll: true});
      if (!inspected) selectSlot(slotIndex);
      showGhosts();
    };

    function dragPosition(event) {
      return (event.clientX - drag.left) / drag.width - drag.offset;
    }

    skyTime.onpointermove = event => {
      if (drag?.id !== event.pointerId) return;
      const x = dragPosition(event);
      let best = drag.first;
      for (let i = drag.first + 1; i <= drag.last; i++) {
        if (Math.abs(timeline[i].x - x) < Math.abs(timeline[best].x - x)) best = i;
      }
      if (best !== slotIndex) selectSlot(best);
    };

    skyTime.onpointerup = event => {
      if (drag?.id !== event.pointerId) return;
      const x = dragPosition(event);
      const moved = event.clientX - drag.startX;
      if (Math.abs(moved) < 4 && slotIndex === drag.start) {
        pinned = !pinned;
        if (!pinned && event.pointerType !== 'mouse') hideGhosts();
      } else if (moved > 18 && x > Math.min(.95, timeline[drag.last].x + .057)) selectSlot(drag.last + 1);
      else if (moved < -18 && x < Math.max(.05, timeline[drag.first].x - .057)) selectSlot(drag.first - 1);
      drag = null;
      skyTime.removeAttribute('data-dragging');
      if (!pinned && !skyTime.matches(':hover, :focus-visible')) hideGhosts();
    };
    skyTime.onlostpointercapture = () => {
      drag = null;
      if (!pinned && !skyTime.matches(':hover, :focus-visible')) hideGhosts();
      skyTime.removeAttribute('data-dragging');
    };

    // Holding the flags, the Sun or Moon, or the open sky swaps the road text for related data until release.
    const compass = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
    const beaufortLimits = [.3, 1.6, 3.4, 5.5, 8, 10.8, 13.9, 17.2, 20.8, 24.5, 28.5, 32.7];
    const hourUnit = new Intl.NumberFormat(lang, {style: 'unit', unit: 'hour', unitDisplay: 'narrow', maximumFractionDigits: 0});
    const minuteUnit = new Intl.NumberFormat(lang, {style: 'unit', unit: 'minute', unitDisplay: 'narrow', maximumFractionDigits: 0});
    const minuteChange = new Intl.NumberFormat(lang, {style: 'unit', unit: 'minute', unitDisplay: 'narrow', signDisplay: 'exceptZero', maximumFractionDigits: 0});
    const meterFormat = new Intl.NumberFormat(lang, {style: 'unit', unit: 'meter', maximumFractionDigits: 0});
    const kilometerFormat = new Intl.NumberFormat(lang, {style: 'unit', unit: 'kilometer', maximumFractionDigits: 1});
    const sight = meters => meters < 1000 ? meterFormat.format(Math.round(meters / 10) * 10) : kilometerFormat.format(meters / 1000);
    const clock = epoch => typeof epoch === 'number' ? showDate(epoch, 'time') : '—';
    const duration = seconds => {
      const minutes = Math.round(seconds / 60);
      return minutes < 1 ? '—' : `${hourUnit.format(Math.floor(minutes / 60))} ${minuteUnit.format(minutes % 60)}`;
    };
    const arrowed = (delta, text) => `${Math.abs(delta) < .05 ? '→' : delta > 0 ? '↑' : '↓'} ${text}`;
    const later = (point, hours) => {
      const wanted = point.time + hours * 3600;
      return days.flatMap(entry => entry.points).find(entry => entry.time >= wanted);
    };

    function windDetails(slot) {
      const point = slot.point, day = days[slot.day];
      if (typeof point.wind !== 'number') return null;
      const force = beaufortLimits.filter(limit => point.wind >= limit).length;
      const cells = [];
      if (typeof point.direction === 'number') {
        cells.push({glyph: 'compass', label: t('windOrigin'), value: t('compass' + compass[Math.round(point.direction / 45) % 8]),
          bearing: point.direction, degrees: `${number.format(point.direction)}°`});
      }
      if (typeof point.gust === 'number') cells.push({glyph: 'gust', label: t('gust'), value: speed(point.gust), bearing: null, degrees: ''});
      cells.push({glyph: 'flag', label: t('beaufort'), value: `${number.format(force)} Bf`, bearing: null, degrees: ''});
      const peak = Math.max(...day.points.map(entry => entry.gust ?? entry.wind ?? 0));
      cells.push({glyph: 'peak', label: t('windPeak'), value: speed(peak), bearing: null, degrees: ''});
      const ahead = later(point, 3);
      if (ahead && typeof ahead.wind === 'number') {
        const delta = ahead.wind - point.wind;
        cells.push({glyph: 'wind', label: t('windTrend'), value: arrowed(delta, speed(Math.abs(delta))), bearing: null, degrees: ''});
      }
      return {icon: '💨', temperature: speed(point.wind), condition: t('bf' + force), range: '', cells};
    }

    function bodyDetails(slot) {
      const sun = slot.arc.sun;
      const day = days[slot.day];
      const start = picker.toEpoch(day.date + 'T00:00');
      const date = offset => new Date(Date.parse(day.date + 'T00:00:00Z') + offset * 86400000).toISOString().slice(0, 10);
      const end = picker.toEpoch(date(1) + 'T00:00');
      if (start == null || end == null) return null;
      const body = sun ? 'sun' : 'moon';
      const info = WeatherSky.bodyDay(start, end, place, body);
      const elevation = (sun ? WeatherSky.solarElevation : WeatherSky.moonElevation)(slot.point.time, place) * 180 / Math.PI;
      const cells = [
        {glyph: 'horizon', label: t('altitudeNow'), value: `${decimal.format(elevation)}°`, bearing: null, degrees: ''},
        {glyph: 'up', label: t('altitudeMax'), value: `${decimal.format(info.highest)}°`, bearing: null, degrees: ''}
      ];
      if (sun) {
        const before = picker.toEpoch(date(-1) + 'T00:00');
        if (before != null) {
          const yesterday = WeatherSky.bodyDay(before, start, place, body);
          cells.push({glyph: 'clock', label: t('dayChange'), value: minuteChange.format(Math.round((info.above - yesterday.above) / 60)), bearing: null, degrees: ''});
        }
      }
      return {
        icon: sun ? '☀' : '☾', temperature: duration(info.above),
        condition: t(sun ? 'dayLength' : 'moonUp'),
        range: `↑ ${clock(info.rise)}  ↓ ${clock(info.set)}`, cells
      };
    }

    function airDetails(slot) {
      const point = slot.point;
      if (typeof point.temperature !== 'number' || typeof point.humidity !== 'number' || point.humidity <= 0) return null;
      // Magnus formula for the dew point.
      const gamma = Math.log(point.humidity / 100) + 17.62 * point.temperature / (243.12 + point.temperature);
      const dew = 243.12 * gamma / (17.62 - gamma);
      const comfort = dew < 10 ? 'dewDry' : dew < 16 ? 'dewComfortable' : dew < 21 ? 'dewHumid' : 'dewMuggy';
      const cells = [{glyph: 'drop', label: t('humidity'), value: percent.format(point.humidity / 100), bearing: null, degrees: ''}];
      if (typeof point.visibility === 'number') cells.push({glyph: 'fog', label: t('visibility'), value: sight(point.visibility), bearing: null, degrees: ''});
      let range = '';
      const ahead = later(point, 3);
      if (ahead && typeof ahead.pressure === 'number' && typeof point.pressure === 'number') {
        const delta = ahead.pressure - point.pressure;
        const word = delta > 1 ? 'pressureRising' : delta < -1 ? 'pressureFalling' : 'pressureSteady';
        range = arrowed(Math.abs(delta) < 1 ? 0 : delta, t(word));
        cells.push({glyph: 'gauge', label: t('pressureChange'), value: arrowed(Math.abs(delta) < 1 ? 0 : delta, pressure(Math.abs(delta))), bearing: null, degrees: ''});
      }
      const base = Math.max(0, (point.temperature - dew) * 125);
      if ((point.clouds ?? 0) >= 15) cells.push({glyph: 'cloudBase', label: t('cloudBase'), value: meterFormat.format(Math.round(base / 10) * 10), bearing: null, degrees: ''});
      return {icon: '💧', temperature: tempShort(dew), condition: `${t('dewPoint')} · ${t(comfort)}`, range, cells};
    }

    // While a reading is held, the other days on the road show the same reading instead of their date:
    // wind and the day's strongest gust, sunrise and sunset, humidity and visibility. The hour is the one that is selected.
    function heldLabels(slot) {
      const clockOfDay = slot.point.time - picker.toEpoch(days[slot.day].date + 'T00:00');
      days.forEach((entry, index) => {
        if (index === slot.day) return;
        const start = picker.toEpoch(entry.date + 'T00:00');
        const wanted = start == null ? null : start + clockOfDay;
        const point = wanted == null ? null : entry.points.reduce((best, next) =>
          !best || Math.abs(next.time - wanted) < Math.abs(best.time - wanted) ? next : best, null);
        let left = '', right = '';
        if (heldMode === 'wind' && point) {
          if (typeof point.wind === 'number') left = speed(point.wind);
          const peak = Math.max(...entry.points.map(next => next.gust ?? next.wind ?? 0));
          if (peak > 0) right = speed(peak);
        } else if (heldMode === 'body') {
          const next = picker.toEpoch(new Date(Date.parse(entry.date + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10) + 'T00:00');
          if (start != null && next != null) {
            const info = WeatherSky.bodyDay(start, next, place, days[slot.day] && timeline[slotIndex].arc.sun ? 'sun' : 'moon');
            // The earlier event of the day is on the left. For the Sun that is the sunrise; the Moon can set in the morning before it rises.
            const events = [['↑', info.rise], ['↓', info.set]].sort((a, b) => (a[1] ?? Infinity) - (b[1] ?? Infinity));
            left = `${events[0][0]} ${clock(events[0][1])}`;
            right = `${events[1][0]} ${clock(events[1][1])}`;
          }
        } else if (heldMode === 'air' && point) {
          if (typeof point.humidity === 'number') left = percent.format(point.humidity / 100);
          if (typeof point.visibility === 'number') right = sight(point.visibility);
        }
        if (left || right) {
          entry.label.day = left;
          entry.label.range = right;
        }
      });
    }

    function applyHeld(clear = false) {
      const slot = timeline[slotIndex];
      if (slot) heldLabels(slot);
      const build = slot && {wind: windDetails, body: bodyDetails, air: airDetails}[heldMode];
      const content = build?.(slot);
      if (content) {
        scene.setDetails(content, true);
        if (clear) scene.clearReadings();
      }
    }

    let hold = null;
    function endHold() {
      if (!hold) return;
      clearTimeout(hold.timer);
      window.removeEventListener('pointermove', hold.move);
      window.removeEventListener('pointerup', endHold);
      window.removeEventListener('pointercancel', endHold);
      const shown = heldMode != null;
      hold = null;
      heldMode = null;
      if (shown) render();
    }
    function startHold(mode, event, delay) {
      if (!event.isPrimary || event.button !== 0 || !days.length || !timeline.length) return;
      endHold();
      const startX = event.clientX, startY = event.clientY;
      const show = () => {
        heldMode = mode;
        applyHeld(true);
      };
      const move = moved => {
        if (Math.hypot(moved.clientX - startX, moved.clientY - startY) > (heldMode ? 40 : 10)) endHold();
      };
      hold = {timer: delay ? setTimeout(show, delay) : null, move};
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', endHold);
      window.addEventListener('pointercancel', endHold);
      if (!delay) show();
    }
    const stageCanvas = find('.wx-stage > canvas');
    stageCanvas.addEventListener('pointerdown', event => {
      if (scene.flagAt(event.clientX, event.clientY)) startHold('wind', event, 0);
      else if (scene.skyAt(event.clientX, event.clientY)) startHold('air', event, 380);
    }, {signal: lifetime.signal});
    // The town sign opens its own place search on the scene, as if asking the way to another town.
    let signPanel = null;
    function closeSignSearch() {
      signPanel?.remove();
      signPanel = signSavedButton = null;
    }
    function openSignSearch() {
      if (signPanel) return signPanel.querySelector('input').focus();
      signPanel = element('div', 'wx-sign-search');
      const form = element('form', 'wx-search');
      form.setAttribute('role', 'search');
      const field = element('input');
      field.type = 'search';
      field.maxLength = 80;
      field.autocomplete = 'off';
      field.placeholder = placeName(place);
      field.setAttribute('aria-label', t('search'));
      form.append(element('span', '', '⌕'), field);
      const list = element('div', 'wx-sign-results');
      signSavedButton = element('button', 'wx-saved');
      signSavedButton.type = 'button';
      const bar = element('div', 'wx-sign-bar');
      bar.append(form, signSavedButton);
      signPanel.append(bar, list);
      stage.append(signPanel);
      updateSave();
      const gear = element('button', 'wx-saved wx-sign-settings', '⚙');
      gear.type = 'button';
      gear.title = t('settings');
      gear.setAttribute('aria-label', t('settings'));
      gear.onclick = () => { closeSignSearch(); settingsButton.click(); };
      bar.append(gear);
      signSavedButton.onclick = async () => {
        await toggleSaved();
        if (signPanel && !field.value.trim()) field.dispatchEvent(new Event('input'));
        field.focus();
      };
      let timer = 0, request = null;
      const show = (cities, key) => {
        list.replaceChildren();
        if (key) list.append(element('div', 'wx-result-message', t(key)));
        if (!key && !field.value.trim()) {
          // Automatic goes first: the place of this device, as in the settings.
          const auto = element('button', 'wx-result wx-result-auto');
          auto.type = 'button';
          auto.append(element('strong', '', t('providerAuto')));
          auto.onclick = async () => {
            auto.disabled = true;
            try {
              const found = await locate();
              closeSignSearch();
              remember('auto');
              openPlace(found);
            } catch (error) {
              if (error.name === 'AbortError' || !signPanel) return;
              show(savedByRecent(), 'locationUnavailable');
            }
          };
          list.append(auto);
        }
        for (const city of cities) {
          const button = element('button', 'wx-result');
          button.type = 'button';
          button.append(element('strong', '', placeName(city)), element('span', '', regionNames.of(city.country)));
          button.onclick = () => { closeSignSearch(); remember(city); openPlace(city); };
          list.append(button);
        }
      };
      const run = () => {
        clearTimeout(timer);
        request?.abort();
        const value = field.value.trim();
        if (!value) return show(savedByRecent());
        if (value.length < 2) return show([]);
        const mine = request = new AbortController();
        show([], 'searching');
        timer = setTimeout(async () => {
          try {
            const cities = await api('/locations?q=' + encodeURIComponent(value), {signal: mine.signal});
            if (!mine.signal.aborted) show(cities, cities.length ? null : 'noResults');
          } catch (error) {
            if (error.name !== 'AbortError') show([], 'searchError');
          }
        }, 240);
      };
      field.oninput = run;
      form.onsubmit = event => { event.preventDefault(); (list.querySelector('.wx-result:not(.wx-result-auto)') || list.querySelector('button'))?.click(); };
      signPanel.addEventListener('keydown', event => {
        if (event.key === 'Escape') { event.stopPropagation(); closeSignSearch(); }
        else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault();
          const items = [...list.querySelectorAll('button')], at = items.indexOf(document.activeElement);
          if (event.key === 'ArrowDown') (items[at + 1] || items[0])?.focus();
          else if (at > 0) items[at - 1].focus();
          else field.focus();
        }
      });
      run();
      field.focus();
    }
    if (!surface) {
      stageCanvas.addEventListener('click', event => {
        if (scene.signAt(event.clientX, event.clientY)) openSignSearch();
      }, {signal: lifetime.signal});
      stageCanvas.addEventListener('pointermove', event => {
        stageCanvas.style.cursor = scene.signAt(event.clientX, event.clientY) ? 'pointer' : '';
      }, {signal: lifetime.signal});
      document.addEventListener('pointerdown', event => {
        if (signPanel && !signPanel.contains(event.target)) closeSignSearch();
      }, {signal: lifetime.signal});
    }
    skyTime.addEventListener('pointerdown', event => startHold('body', event, 380), {signal: lifetime.signal});
    stage.addEventListener('contextmenu', event => { if (hold) event.preventDefault(); }, {signal: lifetime.signal});
    lifetime.signal.addEventListener('abort', endHold);

    // Painted on the road: the day of the month on the left and the day's lowest and highest temperature on the right.
    // The temperatures are filled in at render time so they follow the display unit.
    function dateLabel(date) {
      return {day: number.format(Number(date.split('-')[2])), range: ''};
    }

    function groupPoints(points) {
      const grouped = new Map();
      for (const point of points) {
        point.night = WeatherSky.solarElevation(point.time, place) < WeatherSky.horizon;
        point.date = picker.fromEpoch(point.time, {type: 'date'});
        const entries = grouped.get(point.date) || [];
        entries.push(point);
        grouped.set(point.date, entries);
      }
      const todayDate = picker.fromEpoch(Date.now() / 1000, {type: 'date'});
      return [...grouped].filter(([date]) => date >= todayDate).map(([date, entries]) => {
        const midday = picker.toEpoch(date + 'T12:00');
        // Every day is opened at the hour closest to midday. What the day brings (rain, snow, the strongest wind) is
        // taken from all its hours: see `wettest` here and `shown` below.
        const amount = point => /rain|snow|sleet|thunder/.test(point.symbol || '') && typeof point.precipitation === 'number'
          ? point.precipitation : 0;
        const wettest = entries.reduce((best, point) => amount(point) > amount(best) ? point : best, entries[0]);
        const sample = entries.filter(point => point.symbol).reduce((best, point) => {
          return !best || Math.abs(point.time - midday) < Math.abs(best.time - midday) ? point : best;
        }, null) || entries[0];
        const intervalWithinDay = point => point.hours && picker.fromEpoch(point.time + point.hours * 3600 - 1, {type: 'date'}) === date;
        const min = Math.min(...entries.map(point => Math.min(point.temperature, intervalWithinDay(point) ? point.min ?? Infinity : Infinity)));
        const max = Math.max(...entries.map(point => Math.max(point.temperature, intervalWithinDay(point) ? point.max ?? -Infinity : -Infinity)));
        return {date, min, max, sample, wettest: amount(wettest) >= .05 ? wettest : null, points: entries, label: dateLabel(date)};
      }).map((day, i) => {
        if (i !== 0 || day.date !== todayDate) return day;
        const now = Date.now() / 1000;
        const current = day.points.findLastIndex(point => point.time <= now);
        const first = Math.max(0, current);
        return {...day, points: day.points.slice(first), sample: day.points[first]};
      });
    }

    let loadedAt = 0;
    let shownHour = Math.floor(Date.now() / 3600000);
    const REFRESH_MS = 30 * 60 * 1000;

    // The place the person chose last is kept in this browser and opened again after a reload.
    // The desktop widget and wallpaper keep following the default place from the settings.
    function remember(choice) {
      if (surface) return;
      try {
        localStorage.setItem('weather.last', JSON.stringify(choice));
        if (choice !== 'auto') {
          const recent = [choice.id, ...recentIds().filter(id => id !== choice.id)].slice(0, 50);
          localStorage.setItem('weather.recent', JSON.stringify(recent));
        }
      } catch (error) { /* storage blocked */ }
    }
    function recentIds() {
      try {
        const ids = JSON.parse(localStorage.getItem('weather.recent'));
        return Array.isArray(ids) ? ids : [];
      } catch (error) { return []; }
    }
    // Saved places with the one opened most recently first (the rest keep their saved order).
    function savedByRecent() {
      const recent = recentIds();
      const rank = city => { const at = recent.indexOf(city.id); return at < 0 ? recent.length : at; };
      return saved.map((city, index) => ({city, index})).sort((a, b) => rank(a.city) - rank(b.city) || a.index - b.index).map(item => item.city);
    }
    function remembered() {
      if (surface) return null;
      try {
        const choice = JSON.parse(localStorage.getItem('weather.last'));
        if (choice === 'auto') return choice;
        const valid = choice && Number.isInteger(choice.id) && typeof choice.name === 'string' && typeof choice.local === 'string'
          && typeof choice.country === 'string' && Number.isFinite(choice.lat) && Number.isFinite(choice.lon);
        return valid ? choice : null;
      } catch (error) { return null; }
    }

    async function openPlace(city) {
      forecastRequest?.abort();
      const request = forecastRequest = new AbortController();
      place = city;
      scene.setPlace(placeName(city), lang === 'bg' && city.country === 'BG' && city.local !== city.name ? city.name : '');
      data = null;
      days = [];
      timeline = [];
      pinned = false;
      hideGhosts();
      previousArc = null;
      dayIndex = timeIndex = slotIndex = 0;
      inspected = false;
      render();
      scene.set([], 0, null, true);
      showStatus('loading');
      try {
        applyForecast(await api('/forecast/' + city.id, {signal: request.signal}), request);
      } catch (error) {
        if (error.name !== 'AbortError') showStatus('error', () => openPlace(city));
      }
    }

    function applyForecast(forecast, request) {
      if (request.signal.aborted) return;
      const grouped = groupPoints(forecast.points);
      if (!grouped.length) throw new Error('Empty forecast');
      data = forecast;
      days = grouped;
      timeline = WeatherSky.timeline(days, place, picker);
      let offset = 0;
      for (const day of days) {
        day.offset = offset;
        offset += day.points.length;
      }
      loadedAt = Date.now();
      shownHour = Math.floor(Date.now() / 3600000);
      showStatus(null);
      selectDay(0, undefined, false, true);
    }

    // Quiet refresh: only for a visible, untouched view, so it never moves what the person is looking at.
    // The hour moves on by itself: when the clock passes into a new hour (or day) an untouched view
    // is regrouped from the forecast it already has, so "now" follows the time without a request.
    async function refreshQuietly() {
      if (!place || !data || document.hidden) return;
      if (pinned || dayIndex !== 0 || slotIndex !== 0 || hold) return;
      const hour = Math.floor(Date.now() / 3600000);
      if (hour !== shownHour) {
        shownHour = hour;
        const fetchedAt = loadedAt;
        try { applyForecast(data, {signal: {aborted: false}}); } catch (error) { /* keep what is shown */ }
        loadedAt = fetchedAt;
      }
      if (Date.now() - loadedAt < REFRESH_MS) return;
      const request = forecastRequest = new AbortController();
      try {
        applyForecast(await api('/forecast/' + place.id, {signal: request.signal}), request);
      } catch (error) {
        loadedAt = Date.now() - REFRESH_MS + 120000;
      }
    }
    const refreshTimer = setInterval(refreshQuietly, 60000);
    document.addEventListener('visibilitychange', refreshQuietly, {signal: lifetime.signal});
    lifetime.signal.addEventListener('abort', () => clearInterval(refreshTimer));

    function showResults(cities, key) {
      results.hidden = !cities.length && !key;
      results.replaceChildren();
      if (key) results.append(element('div', 'wx-result-message', t(key)));
      if (cities.length && !search.value.trim()) results.append(element('div', 'wx-result-message', t('saved')));
      for (const city of cities) {
        const button = element('button', 'wx-result');
        button.append(element('strong', '', placeName(city)), element('span', '', regionNames.of(city.country)));
        button.onclick = () => {
          typed = false;
          results.hidden = true;
          openPlace(city);
          search.blur();
        };
        results.append(button);
      }
    }

    function searchCities() {
      clearTimeout(searchTimer);
      searchRequest?.abort();
      const value = typed ? search.value.trim() : '';
      if (!value) {
        showResults(saved);
        return;
      }
      if (value.length < 2) {
        showResults([]);
        return;
      }
      const request = searchRequest = new AbortController();
      showResults([], 'searching');
      searchTimer = setTimeout(async () => {
        try {
          const cities = await api('/locations?q=' + encodeURIComponent(value), {signal: request.signal});
          if (!request.signal.aborted) showResults(cities, cities.length ? null : 'noResults');
        } catch (error) {
          if (error.name !== 'AbortError') showResults([], 'searchError');
        }
      }, 240);
    }

    search.onfocus = () => { search.select(); searchCities(); };
    search.oninput = () => { typed = true; searchCities(); };
    search.onblur = () => setTimeout(() => {
      if (!toolbar.contains(document.activeElement)) { typed = false; search.value = placeName(place); }
    }, 0);
    search.onkeydown = event => {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        results.querySelector('button')?.focus();
      } else if (event.key === 'Escape') {
        closeResults();
      }
    };
    find('form').onsubmit = event => {
      event.preventDefault();
      if (!results.hidden) results.querySelector('button')?.click();
    };
    function closeResults() {
      clearTimeout(searchTimer);
      searchRequest?.abort();
      results.hidden = true;
      if (document.activeElement !== search) { typed = false; search.value = placeName(place); }
    }
    const toolbar = find('.wx-places');
    document.addEventListener('pointerdown', event => { if (!toolbar.contains(event.target)) closeResults(); }, {signal: lifetime.signal});
    toolbar.addEventListener('focusout', event => { if (!toolbar.contains(event.relatedTarget)) closeResults(); });
    results.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        search.focus();
        closeResults();
      }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const sibling = event.key === 'ArrowDown' ? event.target.nextElementSibling : event.target.previousElementSibling;
        if (sibling?.tagName === 'BUTTON') sibling.focus();
        else if (event.key === 'ArrowUp') search.focus();
      }
    });

    function renderCredits(used) {
      const credits = [];
      const link = (label, url) => {
        const anchor = element('a', '', label);
        anchor.href = url;
        anchor.target = '_blank';
        anchor.rel = 'noopener';
        return anchor;
      };
      for (const id of used) {
        const provider = PROVIDERS[id];
        if (!provider) continue;
        const group = element('span', 'wx-credit');
        provider.links.forEach(([label, url], i) => {
          if (i) group.append(element('span', 'wx-sep', ' / '));
          group.append(link(label, url));
        });
        credits.push(group);
      }
      const sources = find('.wx-sources');
      sources.hidden = !data;
      if (!data) return;
      const parts = credits.flatMap((credit, i) => i ? [element('span', 'wx-sep', ' · '), credit] : [credit]);
      const names = element('span', 'wx-credits');
      names.append(...parts);
      sources.replaceChildren(names, element('span', 'wx-updated', showDate(data.updated, 'datetime')));
    }

    async function chooseProviders(primary, secondary) {
      const previous = settings;
      settings = {...settings, primary, secondary};
      renderSettings();
      try {
        await api(`/settings/providers?primary=${primary}&secondary=${secondary}`, {method: 'PUT'});
      } catch (error) {
        if (error.name === 'AbortError') return;
        settings = previous;
        showStatus('settingsError');
        renderSettings();
        return;
      }
      openPlace(place);
    }

    function providerSection() {
      const label = id => id === 'auto' ? t('providerAuto') : id === 'none' ? t('providerNone') : (() => {
        const provider = PROVIDERS[id];
        return `${provider.name} — ${t(provider.coverage)} · ${t('providerDays', {days: provider.days})}`;
      })();
      const field = (name, value, ids, change) => {
        const row = element('label', 'wx-provider');
        row.append(element('span', '', t(name)));
        const select = element('select');
        for (const id of ids) {
          const item = element('option', '', label(id));
          item.value = id;
          item.selected = id === value;
          select.append(item);
        }
        select.onchange = () => change(select.value);
        row.append(select);
        return row;
      };
      const ids = Object.keys(PROVIDERS);
      const secondaryIds = ['auto', 'none', ...ids.filter(id => id !== settings.primary)];
      const secondary = secondaryIds.includes(settings.secondary) ? settings.secondary : 'auto';
      return [
        element('h3', '', t('providers')),
        field('primaryProvider', settings.primary, ['auto', ...ids], value => chooseProviders(value, settings.secondary)),
        field('secondaryProvider', secondary, secondaryIds, value => chooseProviders(settings.primary, value)),
        element('p', 'wx-settings-note', t('providersHint'))
      ];
    }

    function closeSettings(restoreFocus = false) {
      if (settingsPanel.hidden) return;
      settingsPanel.hidden = true;
      settingsButton.setAttribute('aria-expanded', 'false');
      if (restoreFocus) settingsButton.focus();
    }

    async function chooseDefault(value) {
      const previousValue = settings.default;
      settings = {...settings, default: value};
      try {
        await api('/settings/default?value=' + (value ?? 'none'), {method: 'PUT'});
        // A new default place takes over from the place remembered after the last search.
        try { localStorage.removeItem('weather.last'); } catch (error) { /* storage blocked */ }
        if (data && !data.stale) showStatus(null);
      } catch (error) {
        if (error.name === 'AbortError') return;
        settings = {...settings, default: previousValue};
        showStatus('settingsError');
      }
      renderSettings();
    }

    async function removeSaved(city) {
      try {
        await api('/saved/' + city.id, {method: 'DELETE'});
        saved = saved.filter(item => item.id !== city.id);
        if (settings.default === city.id) settings = {...settings, default: null};
        if (data && !data.stale) showStatus(null);
      } catch (error) {
        if (error.name === 'AbortError') return;
        showStatus('savedError');
      }
      updateSave();
      renderSettings();
    }

    function renderSettings() {
      const head = element('div', 'wx-settings-head');
      const close = element('button', 'wx-settings-close', '×');
      close.title = t('settingsClose');
      close.setAttribute('aria-label', t('settingsClose'));
      close.onclick = () => closeSettings(true);
      head.append(element('h2', '', t('settings')), close);

      const choices = element('div', 'wx-settings-list');
      choices.setAttribute('role', 'radiogroup');
      choices.setAttribute('aria-label', t('defaultLocation'));
      const option = (label, value, city) => {
        const row = element('div', 'wx-option-row');
        const choice = element('label', 'wx-option');
        const input = element('input');
        input.type = 'radio';
        input.name = 'wx-default-location';
        input.checked = settings.default === value;
        input.onchange = () => chooseDefault(value);
        const text = element('span', '', label);
        if (city) text.append(element('small', '', regionNames.of(city.country)));
        choice.append(input, text);
        row.append(choice);
        if (city) {
          const remove = element('button', 'wx-option-remove', '×');
          remove.title = t('removePlace', {name: placeName(city)});
          remove.setAttribute('aria-label', remove.title);
          remove.onclick = () => removeSaved(city);
          row.append(remove);
        }
        return row;
      };
      choices.append(option(t('autoLocation'), 'auto'));
      for (const city of saved) choices.append(option(placeName(city), city.id, city));
      const children = [head, element('h3', '', t('defaultLocation')), choices];
      if (!saved.length) children.push(element('p', 'wx-settings-note', t('noSaved')));
      children.push(element('p', 'wx-settings-note', t('defaultHint')), ...providerSection());
      settingsPanel.replaceChildren(...children);
    }

    settingsButton.onclick = () => {
      if (!settingsPanel.hidden) return closeSettings();
      closeResults();
      renderSettings();
      settingsPanel.hidden = false;
      settingsButton.setAttribute('aria-expanded', 'true');
      settingsPanel.querySelector('input:checked, input')?.focus();
    };
    document.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || settingsPanel.hidden) return;
      event.stopPropagation();
      closeSettings(true);
    }, {capture: true, signal: lifetime.signal});
    const bar = find('.wx-toolbar');
    document.addEventListener('pointerdown', event => { if (!bar.contains(event.target)) closeSettings(); }, {signal: lifetime.signal});
    bar.addEventListener('focusout', event => { if (event.relatedTarget && !bar.contains(event.relatedTarget)) closeSettings(); });

    function locate() {
      return new Promise((resolve, reject) => {
        if (!navigator.geolocation) return reject(new Error('unsupported'));
        navigator.geolocation.getCurrentPosition(resolve, reject, {timeout: 15000, maximumAge: 60000});
      }).then(({coords}) => api(`/nearest?lat=${coords.latitude.toFixed(4)}&lon=${coords.longitude.toFixed(4)}`));
    }

    const toggleSaved = async () => {
      const city = place;
      const marked = saved.some(item => item.id === city.id);
      saving = true;
      updateSave();
      try {
        await api('/saved/' + city.id, {method: marked ? 'DELETE' : 'PUT'});
        saved = marked ? saved.filter(item => item.id !== city.id) : [...saved, city];
        if (marked && settings.default === city.id) settings = {...settings, default: null};
        if (!settingsPanel.hidden) renderSettings();
        if (data && !data.stale) showStatus(null);
      } catch (error) {
        if (error.name !== 'AbortError') showStatus('savedError');
      } finally {
        saving = false;
        updateSave();
      }
    };
    savedButton.onclick = toggleSaved;

    previous.onclick = () => selectDay(dayIndex - 1);
    today.onclick = () => selectDay(0, 0);
    next.onclick = () => selectDay(dayIndex + 1);
    stage.onkeydown = event => {
      if (event.target.closest('.wx-sky') || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
      event.preventDefault();
      selectDay(dayIndex + (event.key === 'ArrowRight' ? 1 : -1), undefined, road.contains(event.target));
    };
    let touchStart;
    stage.addEventListener('touchstart', event => {
      touchStart = event.target.closest('.wx-drive, .wx-sky') ? null : event.touches[0];
    }, {passive: true});
    stage.addEventListener('touchend', event => {
      if (!touchStart) return;
      const end = event.changedTouches[0];
      const dx = end.clientX - touchStart.clientX;
      const dy = end.clientY - touchStart.clientY;
      if (Math.abs(dx) > 60 && Math.abs(dx) > 1.4 * Math.abs(dy)) {
        swipeUntil = performance.now() + 400;
        selectDay(dayIndex + (dx < 0 ? 1 : -1));
      } else if (Math.abs(dy) > 40 && Math.abs(dy) > 1.2 * Math.abs(dx)) {
        swipeUntil = performance.now() + 400;
        selectDay(dayIndex + (dy < 0 ? -1 : 1));
      }
      touchStart = null;
    }, {passive: true});

    let wheelSum = 0, wheelUntil = 0;
    stage.addEventListener('wheel', event => {
      if (!days.length || event.ctrlKey) return;
      event.preventDefault();
      const now = performance.now();
      if (now < wheelUntil) return;
      wheelSum += event.deltaMode === 1 ? event.deltaY * 32 : event.deltaY;
      if (Math.abs(wheelSum) < 40) return;
      const step = wheelSum > 0 ? -1 : 1;
      wheelSum = 0;
      wheelUntil = now + 320;
      selectDay(dayIndex + step);
    }, {passive: false, signal: lifetime.signal});
    stage.addEventListener('touchcancel', () => { touchStart = null; }, {passive: true});

    const frame = surface ? root : root.parentElement || root;
    function fitStage() {
      if (surface) {
        stage.style.height = `${root.clientHeight}px`;
        return;
      }
      const area = publicPage ? window.innerHeight : frame.clientHeight;
      const top = publicPage
        ? stage.getBoundingClientRect().top + window.scrollY
        : stage.getBoundingClientRect().top - frame.getBoundingClientRect().top + frame.scrollTop;
      stage.style.height = `${Math.max(405, Math.round(area - top - 0))}px`;
    }
    window.addEventListener('resize', fitStage, {signal: lifetime.signal});
    const frameObserver = window.ResizeObserver ? new ResizeObserver(fitStage) : null;
    frameObserver?.observe(frame);
    requestAnimationFrame(fitStage);

    // A change in the system's units shows at once on the desktop.
    window.addEventListener('settings-changed', () => { if (days.length) selectSlot(slotIndex, inspected); }, {signal: lifetime.signal});

    render();
    showStatus('loading');
    async function start() {
      await Promise.all([picker.ready(), units.ready()]);
      if (lifetime.signal.aborted) return;
      // Independent requests, so they run together instead of one after the other.
      const [savedResult, settingsResult] = await Promise.allSettled([api('/saved'), api('/settings')]);
      if (lifetime.signal.aborted) return;
      if (savedResult.status === 'fulfilled') {
        saved = savedResult.value;
        savedReady = true;
      } else {
        if (savedResult.reason?.name === 'AbortError') return;
        savedReady = false;
      }
      if (settingsResult.status === 'fulfilled') settings = {primary: 'auto', secondary: 'auto', ...settingsResult.value};
      else if (settingsResult.reason?.name === 'AbortError') return;
      // With Automatic chosen (in the settings, or last in the search list) the place of this device is found at every
      // opening; a city picked from the saved places only holds until the next opening.
      const automatic = settings.default === 'auto' || remembered() === 'auto';
      const last = automatic ? null : remembered();
      let first = last || saved.find(city => city.id === settings.default) || saved[0] || sofia;
      let failed = false;
      if (automatic) {
        showStatus('locating');
        try {
          // The desktop draws this at every start, so it never asks for the location itself.
          if (surface && (await navigator.permissions?.query({name: 'geolocation'}).catch(() => null))?.state !== 'granted') throw new Error('not allowed');
          first = await locate();
        } catch (error) {
          if (error.name === 'AbortError' || lifetime.signal.aborted) return;
          failed = true;
        }
      }
      if (lifetime.signal.aborted) return;
      await openPlace(first);
      if (lifetime.signal.aborted || !data) return;
      if (failed && !surface) showStatus('locationUnavailable');
      else if (!savedReady) showStatus('savedError', start);
    }
    start();
    return {
      destroy() {
        lifetime.abort();
        detail?.close();
        frameObserver?.disconnect();
        closeResults();
        forecastRequest?.abort();
        scene.destroy();
      }
    };
  }

  async function bootPublic() {
    if (!localStorage.getItem('apphub_token')) return login();
    await (mvmOS.i18nReady || Promise.resolve());
    await load();
    const root = document.querySelector('#weather-root');
    let view, language;
    function open() {
      if (view && language === mvmOS.lang) return;
      language = mvmOS.lang;
      document.title = labels().title;
      view?.destroy();
      view = mount(root, {publicPage: true});
    }
    open();
    window.addEventListener('i18n-loaded', open);
  }

  window.WeatherApp = {load, mount, bootPublic, title: () => labels().title};
})();
