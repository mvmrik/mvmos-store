(() => {
  'use strict';

  // The detailed forecast of one day: an overview, linked charts by hour, an hour strip and the Sun and Moon.
  // It only draws what it is given; every number stays in the app's base units (°C, m/s, hPa, mm) and is
  // converted and formatted at the moment of drawing, so the system or profile units, language and clock apply.
  const SVG = 'http://www.w3.org/2000/svg';
  const COLORS = {
    temperature: '#e8743b', feels: '#d8a21e', rain: '#3b8be8', wind: '#1fa896', gust: '#a566e0',
    low: '#3b8be8', humidity: '#2aa6d6', clouds: '#8793a6', pressure: '#4aa35a'
  };
  const BEAUFORT = [.3, 1.6, 3.4, 5.5, 8, 10.8, 13.9, 17.2, 20.8, 24.5, 28.5, 32.7];

  const html = (tag, className, content) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (content != null) node.textContent = content;
    if (tag === 'button') node.type = 'button';
    return node;
  };
  const svg = (tag, attributes = {}, parent) => {
    const node = document.createElementNS(SVG, tag);
    for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
    parent?.append(node);
    return node;
  };
  const isNumber = value => typeof value === 'number' && Number.isFinite(value);

  // A tidy step (1, 2, 5 × 10ⁿ) for an axis with about `count` intervals.
  function niceStep(span, count) {
    const raw = span / count;
    const power = Math.pow(10, Math.floor(Math.log10(raw)));
    const fraction = raw / power;
    return (fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 5 ? 5 : 10) * power;
  }

  function open(context) {
    const {place, lang, t, picker, sky, units, icon, describe, number, decimal, percent, showDate, publicPage, host, onClose} = context;
    // With `days` the same window shows every day as one point per day (the overview that opens when the road is held).
    const period = Array.isArray(context.days);
    const day = period ? {date: context.days[0].date, sample: context.days[0].sample, points: []} : context.day;
    const nextOf = date => new Date(Date.parse(date + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10);
    const average = values => values.reduce((a, b) => a + b, 0) / values.length;
    const numbers = (list, key) => list.map(point => point[key]).filter(isNumber);
    // One point per day: the highest and lowest temperature, the rain that falls in all, the average and strongest wind...
    const dayPoints = period ? context.days.map(entry => {
      const begin = picker.toEpoch(entry.date + 'T00:00');
      const list = entry.points || [];
      const mean = key => { const values = numbers(list, key); return values.length ? average(values) : null; };
      const rain = numbers(list, 'precipitation');
      const gusts = list.map(point => isNumber(point.gust) ? Math.max(point.gust, point.wind ?? 0) : point.wind).filter(isNumber);
      const winds = numbers(list, 'wind');
      return {
        time: begin + 43200, barStart: begin, hours: 24, date: entry.date, symbol: entry.sample?.symbol, night: false,
        temperature: entry.max, max: entry.max, min: entry.min,
        precipitation: rain.length ? rain.reduce((sum, value) => sum + value, 0) : null,
        wind: winds.length ? average(winds) : null, gust: gusts.length ? Math.max(...gusts) : null,
        humidity: mean('humidity'), clouds: mean('clouds'), pressure: mean('pressure'), sample: entry.sample
      };
    }).filter(point => isNumber(point.temperature) && isNumber(point.barStart)) : [];
    const points = period ? dayPoints : day.points.filter(point => isNumber(point.temperature));
    const closing = !period && isNumber(context.next?.time) && context.next.time === picker.toEpoch(nextOf(day.date) + 'T00:00') && isNumber(context.next.temperature) ? context.next : null;
    const hoursOf = point => point.hours > 1 ? point.hours : 1;
    const dayStart = period ? dayPoints[0]?.barStart : picker.toEpoch(day.date + 'T00:00');
    const nextDate = nextOf(period ? context.days.at(-1).date : day.date);
    const dayEnd = picker.toEpoch(nextDate + 'T00:00');
    const weekdayShort = new Intl.DateTimeFormat(lang, {weekday: 'short', timeZone: 'UTC'});
    const dayName = date => { const name = weekdayShort.format(new Date(date + 'T12:00:00Z')); return `${name.charAt(0).toLocaleUpperCase(lang) + name.slice(1)} ${number.format(Number(date.slice(8, 10)))}`; };
    // The time over a readout: the hour, or the day when the whole forecast is shown.
    const stamp = point => period ? dayName(point.date) : clock(point.time) + (hoursOf(point) > 1 ? ` – ${clock(point.time + hoursOf(point) * 3600)}` : '');
    const first = points[0]?.time ?? dayStart;
    const from = period ? dayStart : Math.max(dayStart, Math.floor(first / 3600) * 3600);
    const to = dayEnd;
    const clock = epoch => isNumber(epoch) ? showDate(epoch, 'time') : '—';
    const temp = value => units.format('temperature', value, {lang, short: true});
    const tempFull = value => units.format('temperature', value, {lang});
    const speed = value => units.format('speed', value, {lang});
    const pressure = value => units.format('pressure', value, {lang});
    const mm = value => `${decimal.format(Math.round(value * 10) / 10)} mm`;
    const pct = value => percent.format(value / 100);
    const compass = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
    const bearingName = degrees => t('compass' + compass[Math.round(degrees / 45) % 8]);
    const force = value => BEAUFORT.filter(limit => value >= limit).length;
    const series = key => points.filter(point => isNumber(point[key]));
    const gustOf = point => isNumber(point.gust) ? Math.max(point.gust, point.wind ?? 0) : point.wind;
    const maxOf = (list, get) => list.reduce((best, point) => !best || get(point) > get(best) ? point : best, null);
    const minOf = (list, get) => list.reduce((best, point) => !best || get(point) < get(best) ? point : best, null);

    const opener = document.activeElement;
    const overlay = html('div', `wx-detail${publicPage ? ' wx-detail-fixed' : ''}`);
    const panel = html('div', 'wx-detail-panel');
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    overlay.append(panel);

    const weekday = new Intl.DateTimeFormat(lang, {weekday: 'long', timeZone: 'UTC'}).format(new Date(day.date + 'T12:00:00Z'));
    const heading = period ? t('daysTitle') : `${weekday.charAt(0).toLocaleUpperCase(lang) + weekday.slice(1)}, ${picker.format(day.date, {type: 'date', lang})}`;
    panel.setAttribute('aria-label', `${period ? t('daysTitle') : t('dayDetails')} · ${heading}`);
    const head = html('header', 'wx-detail-head');
    const title = html('div', 'wx-detail-title');
    const sample = day.sample || points[0];
    const glyph = html('span', 'wx-detail-icon', sample ? icon(sample) : '');
    glyph.setAttribute('aria-hidden', 'true');
    const names = html('div');
    const place1 = place.local && lang === 'bg' ? place.local : place.name;
    names.append(html('h2', '', heading), html('p', '', period ? [place1, `${dayName(context.days[0].date)} – ${dayName(context.days.at(-1).date)}`].filter(Boolean).join(' · ') : [place1, sample ? describe(sample) : ''].filter(Boolean).join(' · ')));
    title.append(glyph, names);
    const close = html('button', 'wx-detail-close', '×');
    close.setAttribute('aria-label', t('closeDetails'));
    close.title = t('closeDetails');
    head.append(title, close);
    const body = html('div', 'wx-detail-body');
    panel.append(head, body);

    // ---- Sun and Moon of the day.
    const sun = period ? null : sky.bodyDay(dayStart, dayEnd, place, 'sun');
    const moon = period ? null : sky.bodyDay(dayStart, dayEnd, place, 'moon');
    const phase = period ? null : sky.moonPhase(dayStart + 12 * 3600);
    const hourUnit = new Intl.NumberFormat(lang, {style: 'unit', unit: 'hour', unitDisplay: 'narrow', maximumFractionDigits: 0});
    const minuteUnit = new Intl.NumberFormat(lang, {style: 'unit', unit: 'minute', unitDisplay: 'narrow', maximumFractionDigits: 0});
    const duration = seconds => {
      const minutes = Math.round(seconds / 60);
      return minutes < 1 ? '—' : `${hourUnit.format(Math.floor(minutes / 60))} ${minuteUnit.format(minutes % 60)}`;
    };

    // ---- Overview tiles.
    if (!period) {
    const tiles = [];
    const addTile = (glyph, label, value, note, color) => tiles.push({glyph, label, value, note, color});
    const rainy = series('precipitation');
    if (rainy.length) {
      const total = rainy.reduce((sum, point) => sum + point.precipitation, 0);
      const wet = rainy.filter(point => point.precipitation >= .05);
      const wettest = maxOf(rainy, point => point.precipitation);
      addTile('☂', t('precipitation'), total >= .05 ? mm(total) : '0 mm',
        wet.length ? t('wetHours', {hours: number.format(wet.reduce((sum, point) => sum + hoursOf(point), 0))}) + (wettest.precipitation >= .05 ? ` · ${t('peakAt', {time: clock(wettest.time)})}` : '') : t('dryDay'), COLORS.rain);
    }
    const winds = series('wind');
    if (winds.length) {
      const average1 = average(winds.map(point => point.wind));
      addTile('💨', t('wind'), speed(average1), `${t('bf' + force(average1))} · ${number.format(force(average1))} Bf`, COLORS.wind);
      const gustiest = maxOf(winds, gustOf);
      addTile('🌬', t('windPeak'), speed(gustOf(gustiest)), `${t('gust')} · ${t('peakAt', {time: clock(gustiest.time)})}`, COLORS.gust);
    }
    const humid = series('humidity');
    if (humid.length) {
      const low = Math.min(...humid.map(point => point.humidity)), high = Math.max(...humid.map(point => point.humidity));
      addTile('💧', t('humidity'), `${pct(low)} … ${pct(high)}`, t('detailAverage', {value: pct(average(humid.map(point => point.humidity)))}), COLORS.humidity);
    }
    const cloudy = series('clouds');
    if (cloudy.length) {
      addTile('☁', t('clouds'), pct(average(cloudy.map(point => point.clouds))), t('detailAverageNote'), COLORS.clouds);
    }
    const pressures = series('pressure');
    if (pressures.length) {
      const low = Math.min(...pressures.map(point => point.pressure)), high = Math.max(...pressures.map(point => point.pressure));
      const delta = pressures.at(-1).pressure - pressures[0].pressure;
      addTile('⏲', t('pressure'), pressure(average(pressures.map(point => point.pressure))),
        `${Math.abs(delta) < 1 ? '→ ' + t('pressureSteady') : delta > 0 ? '↑ ' + t('pressureRising') : '↓ ' + t('pressureFalling')}`, COLORS.pressure);
    }
    addTile('🌅', t('sunrise'), clock(sun.rise), `${t('sunset')} ${clock(sun.set)}`, '#f0a830');
    addTile('☀', t('dayLength'), duration(sun.above), `${t('altitudeMax')} ${decimal.format(sun.highest)}°`, '#f0a830');

    const overview = html('section', 'wx-detail-section wx-detail-widget');
    const hero = html('div', 'wx-detail-hero');
    const heroIcon = html('span', 'wx-detail-hero-icon', sample ? icon(sample) : '');
    heroIcon.setAttribute('aria-hidden', 'true');
    const heroTemp = html('strong', 'wx-detail-hero-temp', temp(day.max));
    heroTemp.setAttribute('aria-label', tempFull(day.max));
    const heroLow = html('span', 'wx-detail-hero-low', `↓ ${temp(day.min)}`);
    const heroNote = html('p', 'wx-detail-hero-note', sample ? describe(sample) : '');
    const hottest = points.length ? maxOf(points, point => point.temperature) : null;
    const coldest = points.length ? minOf(points, point => point.temperature) : null;
    const heroTimes = html('p', 'wx-detail-hero-times', hottest ? `↑ ${clock(hottest.time)}  ↓ ${clock(coldest.time)}` : '');
    const heroRow = html('div', 'wx-detail-hero-row');
    heroRow.append(heroTemp, heroLow);
    const heroMain = html('div', 'wx-detail-hero-main'), heroInfo = html('div', 'wx-detail-hero-info');
    heroMain.append(heroIcon, heroRow);
    heroInfo.append(heroNote, heroTimes);
    hero.append(heroMain, heroInfo);
    const makeStat = tile => {
      const card = html('div', 'wx-detail-stat');
      card.style.setProperty('--tile', tile.color);
      const glyph1 = html('span', 'wx-detail-stat-icon', tile.glyph);
      glyph1.setAttribute('aria-hidden', 'true');
      const text = html('div');
      text.append(html('small', '', tile.label), html('strong', '', tile.value), html('em', '', tile.note));
      card.append(glyph1, text);
      return card;
    };
    const half = Math.ceil(tiles.length / 2);
    const leftStats = html('div', 'wx-detail-stats'), rightStats = html('div', 'wx-detail-stats');
    leftStats.classList.add('wx-stats-left'); rightStats.classList.add('wx-stats-right');
    leftStats.append(...tiles.slice(0, half).map(makeStat));
    rightStats.append(...tiles.slice(half).map(makeStat));
    const widget = html('div', 'wx-detail-widget-grid');
    widget.append(hero, leftStats, rightStats);
    overview.append(widget);
    body.append(overview);
    }

    // ---- The readout for the chosen hour, shared by every chart.
    let selected = period ? 0 : Math.max(0, points.indexOf(day.start ?? day.sample));
    const readout = html('div', 'wx-detail-readout');
    readout.setAttribute('aria-live', 'polite');
    function renderReadout() {
      const point = points[selected];
      if (!point) return;
      const cells = [];
      const add = (label, value, color) => cells.push([label, value, color]);
      if (period) { add(t('tempHigh'), tempFull(point.max), COLORS.temperature); add(t('tempLow'), tempFull(point.min), COLORS.low); }
      else add(t('detailTemperature'), tempFull(point.temperature), COLORS.temperature);
      if (isNumber(point.feels)) add(t('feels'), tempFull(point.feels), COLORS.feels);
      if (isNumber(point.precipitation)) add(t('precipitation'), mm(point.precipitation), COLORS.rain);
      if (isNumber(point.wind)) add(t('wind'), speed(point.wind) + (isNumber(point.direction) ? ` · ${bearingName(point.direction)}` : ''), COLORS.wind);
      if (isNumber(point.gust)) add(t('gust'), speed(point.gust), COLORS.gust);
      if (isNumber(point.humidity)) add(t('humidity'), pct(point.humidity), COLORS.humidity);
      if (isNumber(point.clouds)) add(t('clouds'), pct(point.clouds), COLORS.clouds);
      if (isNumber(point.pressure)) add(t('pressure'), pressure(point.pressure), COLORS.pressure);
      const label = html('div', 'wx-detail-readout-head');
      const shown = period ? point.sample || point : point;
      label.append(html('strong', '', stamp(point)), html('span', '', `${icon(shown)} ${describe(shown)}`));
      const values = html('dl');
      for (const [name, value, color] of cells) {
        const cell = html('div');
        cell.style.setProperty('--dot', color);
        cell.append(html('dt', '', name), html('dd', '', value));
        values.append(cell);
      }
      readout.replaceChildren(label, values);
    }

    // ---- Charts.
    const charts = [];
    const chartsSection = html('section', 'wx-detail-section');
    chartsSection.append(html('h3', '', t(period ? 'detailChartsDays' : 'detailCharts')), html('p', 'wx-detail-hint', t(period ? 'detailChartHintDays' : 'detailChartHint')), readout);
    body.append(chartsSection);

    // Night bands for the whole domain.
    const night = [];
    if (!period) {
      let begin = null;
      for (let time = from; time <= to; time += 600) {
        const dark = sky.solarElevation(time, place) < sky.horizon;
        if (dark && begin == null) begin = time;
        if ((!dark || time + 600 > to) && begin != null) { night.push([begin, Math.min(time, to)]); begin = null; }
      }
    }
    const ticks = [];
    if (period) for (const point of points) ticks.push({time: point.time, label: dayName(point.date)});
    else for (let hour = 0; hour <= 24; hour += 3) {
      const time = hour === 24 ? dayEnd : picker.toEpoch(`${day.date}T${String(hour).padStart(2, '0')}:00`);
      if (isNumber(time) && time >= from && time <= to) ticks.push({time, hour});
    }

    // spec: {title, color, get(point) -> value in display units, bars, unit, min, max, lines, areas, formatTick, reference}
    function chartCard(spec) {
      // The lines run on to midnight, where the next day begins, so the chart does not stop at 23:00.
      const data = (closing && !spec.bars ? [...points, closing] : points).filter(point => spec.lines.some(line => isNumber(spec.value(point, line))) || (spec.bars && isNumber(spec.value(point, spec.bars))));
      if (!data.length) return;
      const card = html('div', 'wx-detail-chart');
      const legend = html('div', 'wx-detail-legend');
      const heading1 = html('h4', '', spec.title);
      legend.append(heading1);
      for (const entry of spec.legend) {
        const item = html('span', '', entry.label);
        item.style.setProperty('--dot', entry.color);
        if (entry.dashed) item.dataset.dashed = '';
        legend.append(item);
      }
      const holder = html('div', 'wx-detail-svg');
      const tipBox = html('div', 'wx-detail-tip');
      tipBox.hidden = true;
      card.append(legend, holder, tipBox);
      chartsSection.append(card);
      const state = {card, holder, spec, data, tipBox, svg: null, cursor: null, plot: null};
      tipBox.onclick = () => { tipChart = null; charts.forEach(drawTip); };
      charts.push(state);
    }

    function drawChart(state) {
      const {spec, data, holder} = state;
      const width = Math.max(260, Math.floor(holder.clientWidth || 320));
      const compact = width < 480;
      const height = spec.height || (compact ? 170 : 200);
      const left = 44, right = 10, top = 12 + (spec.rowAbove || 0), bottom = 22 + (spec.rowBelow || 0);
      const plot = {left, right: width - right, top, bottom: height - bottom};
      const pick = (point, line) => spec.value(point, line);
      const everything = [];
      for (const point of data) for (const line of spec.lines) { const v = pick(point, line); if (isNumber(v)) everything.push(v); }
      if (spec.bars) for (const point of data) { const v = pick(point, spec.bars); if (isNumber(v)) everything.push(v); }
      let low = spec.min ?? Math.min(...everything), high = spec.max ?? Math.max(...everything);
      if (spec.floor != null) high = Math.max(high, spec.floor);
      if (!(high > low)) high = low + (spec.minSpan || 1);
      high = Math.max(high, low + (spec.minSpan || 0));
      if (spec.pad !== false) { const pad = (high - low) * .1; if (spec.min == null) low -= pad; if (spec.max == null) high += pad; }
      const step = niceStep(high - low, compact ? 3 : 4);
      low = Math.floor(low / step + 1e-9) * step;
      high = Math.ceil(high / step - 1e-9) * step;
      const x = time => plot.left + (time - from) / (to - from) * (plot.right - plot.left);
      const y = value => plot.bottom - (value - low) / (high - low) * (plot.bottom - plot.top);
      state.plot = plot; state.x = x;

      const root = svg('svg', {width, height, viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': spec.title});
      const defs = svg('defs', {}, root);
      const clip = svg('clipPath', {id: `${spec.id}-clip`}, defs);
      svg('rect', {x: plot.left, y: plot.top - 2, width: plot.right - plot.left, height: plot.bottom - plot.top + 4}, clip);
      for (const [begin, end] of night) {
        svg('rect', {class: 'wx-night', x: x(begin), y: plot.top, width: Math.max(0, x(end) - x(begin)), height: plot.bottom - plot.top}, root);
      }
      for (let value = low; value <= high + step / 2; value += step) {
        const position = y(value);
        svg('line', {class: 'wx-grid', x1: plot.left, x2: plot.right, y1: position, y2: position}, root);
        svg('text', {class: 'wx-axis', x: plot.left - 6, y: position + 4, 'text-anchor': 'end'}, root).textContent = spec.formatTick(value);
      }
      const every = compact ? 2 : 1;
      ticks.forEach((tick, index) => {
        if (index % every) return;
        const position = x(tick.time);
        svg('line', {class: 'wx-grid wx-grid-x', x1: position, x2: position, y1: plot.top, y2: plot.bottom}, root);
        const label = svg('text', {class: 'wx-axis', x: position, y: plot.bottom + 15, 'text-anchor': position > plot.right - 14 ? 'end' : position < plot.left + 14 ? 'start' : 'middle'}, root);
        label.textContent = tick.label ?? showDate(tick.time, 'time');
      });
      for (const mark of spec.reference || []) {
        if (mark.value < low || mark.value > high) continue;
        svg('line', {class: 'wx-reference', x1: plot.left, x2: plot.right, y1: y(mark.value), y2: y(mark.value), stroke: mark.color || 'currentColor'}, root);
        svg('text', {class: 'wx-axis wx-reference-label', x: plot.right - 2, y: y(mark.value) - 3, 'text-anchor': 'end', fill: mark.color || 'currentColor'}, root).textContent = mark.label;
      }
      if (low < 0 && high > 0) svg('line', {class: 'wx-zero', x1: plot.left, x2: plot.right, y1: y(0), y2: y(0)}, root);

      const layer = svg('g', {'clip-path': `url(#${spec.id}-clip)`}, root);
      if (spec.bars) {
        for (const point of data) {
          const value = pick(point, spec.bars);
          if (!isNumber(value) || value <= 0) continue;
          const begin = x(point.barStart ?? point.time), end = x((point.barStart ?? point.time) + hoursOf(point) * 3600);
          const top1 = y(value);
          svg('rect', {class: 'wx-bar', x: begin + .75, y: top1, width: Math.max(1.5, end - begin - 1.5), height: Math.max(1.5, plot.bottom - top1), rx: 2, fill: spec.color}, layer);
        }
      }
      for (const line of spec.lines) {
        const run = data.filter(point => isNumber(pick(point, line)));
        if (!run.length) continue;
        const path = run.map((point, index) => `${index ? 'L' : 'M'}${x(point.time).toFixed(1)},${y(pick(point, line)).toFixed(1)}`).join('');
        if (line.area) {
          const gradient = svg('linearGradient', {id: `${spec.id}-${line.key}-fill`, x1: 0, y1: 0, x2: 0, y2: 1}, defs);
          svg('stop', {offset: '0%', 'stop-color': line.color, 'stop-opacity': .38}, gradient);
          svg('stop', {offset: '100%', 'stop-color': line.color, 'stop-opacity': .02}, gradient);
          svg('path', {d: `${path}L${x(run.at(-1).time).toFixed(1)},${plot.bottom}L${x(run[0].time).toFixed(1)},${plot.bottom}Z`, fill: `url(#${spec.id}-${line.key}-fill)`}, layer);
        }
        svg('path', {d: path, class: 'wx-line', stroke: line.color, 'stroke-dasharray': line.dashed ? '5 4' : 'none', 'stroke-width': line.width || 2.4}, layer);
        if (run.length <= 30 && !line.dashed) for (const point of run) svg('circle', {cx: x(point.time), cy: y(pick(point, line)), r: 2.6, fill: line.color, class: 'wx-dot'}, layer);
      }
      // The peak and the lowest value of the main line, written on the chart.
      if (spec.extremes) {
        const main = spec.lines[0];
        const run = data.filter(point => isNumber(pick(point, main)));
        const top1 = maxOf(run, point => pick(point, main)), bottom1 = minOf(run, point => pick(point, main));
        for (const [point, above] of [[top1, true], [bottom1, false]]) {
          if (!point || (point === top1 && top1 === bottom1 && !above)) continue;
          const px = x(point.time), py = y(pick(point, main));
          const anchor = px > plot.right - 30 ? 'end' : px < plot.left + 30 ? 'start' : 'middle';
          svg('text', {class: 'wx-peak', x: px, y: above ? py - 7 : py + 15, 'text-anchor': anchor, fill: main.color}, root).textContent = spec.formatPeak(pick(point, main));
        }
      }
      // Wind direction arrows under the plot.
      if (spec.arrows) {
        const every2 = Math.max(1, Math.ceil(data.length / Math.floor((plot.right - plot.left) / 34)));
        data.forEach((point, index) => {
          if (index % every2 || !isNumber(point.direction)) return;
          const arrow = svg('text', {class: 'wx-arrow', x: x(point.time), y: plot.top - 2, 'text-anchor': 'middle', transform: `rotate(${point.direction} ${x(point.time)} ${plot.top - 6})`}, root);
          arrow.textContent = '↓';
        });
      }
      state.cursor = svg('line', {class: 'wx-cursor', y1: plot.top, y2: plot.bottom, x1: 0, x2: 0}, root);
      state.markers = spec.lines.map(line => svg('circle', {class: 'wx-marker', r: 4.6, stroke: line.color, cx: -20, cy: -20}, root));
      state.scale = {y};
      const hit = svg('rect', {class: 'wx-hit', x: plot.left, y: 0, width: plot.right - plot.left, height}, root);
      const choose = event => {
        const bounds = root.getBoundingClientRect();
        const time = from + (event.clientX - bounds.left - plot.left) / (plot.right - plot.left) * (to - from);
        let best = 0, distance = Infinity;
        points.forEach((point, index) => {
          const centre = point.barStart != null ? point.time : point.time + hoursOf(point) * 1800;
          const gap = Math.abs(centre - time);
          if (gap < distance) { distance = gap; best = index; }
        });
        if (best !== selected || tipChart !== state) { selected = best; tipChart = state; update(); }
      };
      hit.addEventListener('pointerdown', choose);
      hit.addEventListener('pointermove', event => { if (event.buttons || event.pointerType === 'mouse') choose(event); });
      holder.replaceChildren(root);
      state.svg = root;
      moveCursor(state);
    }

    // The values of this chart at the chosen hour sit over the chart's title while the chart is the one clicked;
    // a click anywhere else, or on the values themselves, hides them again.
    let tipChart = null;
    function drawTip(state) {
      const point = points[selected];
      const rows = state.spec.tip && point ? state.spec.tip(point) : [];
      state.tipBox.hidden = state !== tipChart || !rows.length;
      state.card.classList.toggle('wx-tip-on', !state.tipBox.hidden);
      if (state.tipBox.hidden) return;
      const time = html('strong', '', stamp(point));
      const items = rows.map(([label, value, color]) => {
        const item = html('span');
        item.style.setProperty('--dot', color);
        item.append(html('small', '', label), html('b', '', value));
        return item;
      });
      state.tipBox.replaceChildren(time, ...items);
    }

    function moveCursor(state) {
      if (!state.cursor) return;
      const point = points[selected];
      if (!point) return;
      const px = state.x(point.time + (state.spec.bars && point.barStart == null ? hoursOf(point) * 1800 : 0));
      state.cursor.setAttribute('x1', px);
      state.cursor.setAttribute('x2', px);
      drawTip(state);
      state.spec.lines.forEach((line, index) => {
        const value = state.spec.value(point, line);
        const marker = state.markers[index];
        if (!isNumber(value)) { marker.setAttribute('cx', -20); return; }
        marker.setAttribute('cx', state.x(point.time));
        marker.setAttribute('cy', state.scale.y(value));
      });
    }

    // Every chart, the readout and the hour strip follow the one chosen hour.
    let strip = [];
    function update() {
      charts.forEach(moveCursor);
      renderReadout();
      strip.forEach((cell, index) => cell.setAttribute('aria-current', index === selected ? 'true' : 'false'));
      const cell = strip[selected];
      if (cell && cell.scrollIntoView) {
        const container = cell.parentElement;
        container.scrollTo?.({left: cell.offsetLeft - container.clientWidth / 2 + cell.clientWidth / 2, behavior: 'smooth'});
      }
    }

    const toTemp = value => units.convert('temperature', value);
    const toSpeed = value => units.convert('speed', value);
    const toPressure = value => units.convert('pressure', value);
    const unitTick = (symbol, digits = 0) => {
      const format = new Intl.NumberFormat(lang, {maximumFractionDigits: digits});
      return value => format.format(Math.round(value * 100) / 100);
    };
    const tempSymbol = units.symbol('temperature'), speedSymbol = units.symbol('speed'), pressureSymbol = units.symbol('pressure');

    chartCard(period ? {
      id: 'wx-c-temperature', title: `${t('detailTemperature')} (${tempSymbol})`,
      legend: [{label: t('tempHigh'), color: COLORS.temperature}, {label: t('tempLow'), color: COLORS.low}],
      lines: [
        {key: 'max', color: COLORS.temperature, area: true},
        {key: 'min', color: COLORS.low, width: 2.4}
      ],
      value: (point, line) => isNumber(point[line.key]) ? toTemp(point[line.key]) : null,
      formatTick: unitTick(tempSymbol), formatPeak: value => `${decimal.format(Math.round(value))}°`, extremes: true, color: COLORS.temperature,
      tip: point => [[t('tempHigh'), tempFull(point.max), COLORS.temperature], [t('tempLow'), tempFull(point.min), COLORS.low]]
    } : {
      id: 'wx-c-temperature', title: `${t('detailTemperature')} (${tempSymbol})`, height: undefined,
      legend: [{label: t('detailTemperature'), color: COLORS.temperature}, {label: t('feels'), color: COLORS.feels, dashed: true}],
      lines: [
        {key: 'temperature', color: COLORS.temperature, area: true},
        {key: 'feels', color: COLORS.feels, dashed: true, width: 2}
      ],
      value: (point, line) => isNumber(point[line.key]) ? toTemp(point[line.key]) : null,
      formatTick: unitTick(tempSymbol), formatPeak: value => `${decimal.format(Math.round(value))}°`, extremes: true, color: COLORS.temperature,
      tip: point => [[t('detailTemperature'), tempFull(point.temperature), COLORS.temperature], ...(isNumber(point.feels) ? [[t('feels'), tempFull(point.feels), COLORS.feels]] : [])]
    });
    chartCard({
      id: 'wx-c-rain', title: `${t('precipitation')} (mm)`,
      legend: [{label: t('precipitation'), color: COLORS.rain}],
      lines: [], bars: 'precipitation', color: COLORS.rain, min: 0, minSpan: 1, pad: false,
      value: (point, line) => point[line === 'precipitation' ? 'precipitation' : line.key],
      formatTick: unitTick('mm', 1),
      tip: point => isNumber(point.precipitation) ? [[t('precipitation'), mm(point.precipitation), COLORS.rain]] : []
    });
    chartCard({
      id: 'wx-c-wind', title: `${t('detailWind')} (${speedSymbol})`, rowAbove: 12,
      legend: [{label: t('wind'), color: COLORS.wind}, {label: t('gust'), color: COLORS.gust, dashed: true}],
      lines: [
        {key: 'wind', color: COLORS.wind, area: true},
        {key: 'gust', color: COLORS.gust, dashed: true, width: 2}
      ],
      value: (point, line) => isNumber(point[line.key]) ? toSpeed(point[line.key]) : null,
      min: 0, minSpan: toSpeed(6), pad: false, arrows: !period,
      reference: [6, 8, 10].map(level => ({value: toSpeed(BEAUFORT[level - 1]), label: `${level} Bf`, color: '#d98a29'})),
      formatTick: unitTick(speedSymbol, speedSymbol === 'm/s' ? 1 : 0),
      tip: point => [...(isNumber(point.wind) ? [[t('wind'), speed(point.wind) + (isNumber(point.direction) ? ` ${bearingName(point.direction)}` : ''), COLORS.wind]] : []),
        ...(isNumber(point.gust) ? [[t('gust'), speed(point.gust), COLORS.gust]] : [])]
    });
    chartCard({
      id: 'wx-c-air', title: `${t('detailAir')} (%)`,
      legend: [{label: t('humidity'), color: COLORS.humidity}, {label: t('clouds'), color: COLORS.clouds}],
      lines: [{key: 'humidity', color: COLORS.humidity, area: true}, {key: 'clouds', color: COLORS.clouds}],
      value: (point, line) => point[line.key], min: 0, max: 100, pad: false, formatTick: unitTick('%'),
      tip: point => [...(isNumber(point.humidity) ? [[t('humidity'), pct(point.humidity), COLORS.humidity]] : []),
        ...(isNumber(point.clouds) ? [[t('clouds'), pct(point.clouds), COLORS.clouds]] : [])]
    });
    chartCard({
      id: 'wx-c-pressure', title: `${t('pressure')} (${pressureSymbol})`,
      legend: [{label: t('pressure'), color: COLORS.pressure}],
      lines: [{key: 'pressure', color: COLORS.pressure, area: true}],
      value: (point, line) => isNumber(point[line.key]) ? toPressure(point[line.key]) : null, minSpan: toPressure(1013) - toPressure(1010),
      formatTick: unitTick(pressureSymbol, pressureSymbol === 'inHg' ? 2 : 0),
      tip: point => isNumber(point.pressure) ? [[t('pressure'), pressure(point.pressure), COLORS.pressure]] : []
    });

    // ---- Hour by hour.
    if (points.length) {
      const hourly = html('section', 'wx-detail-section');
      hourly.append(html('h3', '', t(period ? 'detailDays' : 'detailHourly')));
      const scroller = html('div', 'wx-detail-strip');
      scroller.setAttribute('role', 'list');
      points.forEach((point, index) => {
        const cell = html('button', 'wx-detail-hour');
        cell.setAttribute('role', 'listitem');
        const rain = isNumber(point.precipitation) && point.precipitation >= .05;
        const shown = period ? point.sample || point : point;
        cell.append(html('small', '', period ? dayName(point.date) : clock(point.time)), html('span', 'wx-detail-hour-icon', icon(shown)), html('strong', '', temp(point.temperature)));
        if (period) cell.append(html('small', '', temp(point.min)));
        const rainLine = html('em', rain ? 'wx-wet' : '', rain ? mm(point.precipitation) : '·');
        const windLine = html('span', 'wx-detail-hour-wind');
        if (isNumber(point.wind)) {
          if (isNumber(point.direction)) {
            const arrow = html('i', '', '↓');
            arrow.style.rotate = `${point.direction}deg`;
            windLine.append(arrow);
          }
          windLine.append(document.createTextNode(speed(point.wind)));
        }
        cell.append(rainLine, windLine);
        cell.onclick = () => { selected = index; update(); };
        scroller.append(cell);
        strip.push(cell);
      });
      hourly.append(scroller);
      body.append(hourly);
    }

    // ---- Sun and Moon: two cards, each with a bar of the day (bright while the body is up) and its curve of height.
    const span = dayEnd - dayStart;
    function bodyCard(kind, info) {
      const isSun = kind === 'sun';
      const elevation = time => (isSun ? sky.solarElevation(time, place) : sky.moonElevation(time, place)) * 180 / Math.PI;
      const bright = isSun ? '#f6c453' : '#d9e3f4', dark = isSun ? '#1d2c4a' : '#141f36';
      const section = html('section', 'wx-detail-section');
      section.append(html('h3', '', t(kind)));
      const card = html('div', 'wx-detail-sky');
      const bar = html('div', 'wx-detail-daybar');
      bar.setAttribute('role', 'img');
      bar.setAttribute('aria-label', `${t(isSun ? 'sunrise' : 'moonrise')} ${clock(info.rise)}, ${t(isSun ? 'sunset' : 'moonset')} ${clock(info.set)}`);
      const stops = [], values = [];
      for (let time = dayStart; time <= dayEnd; time += 900) {
        const height = elevation(time);
        values.push(height);
        // From deep night to full light, by the height of the body above the horizon.
        const light = Math.max(0, Math.min(1, (height + (isSun ? 8 : 2)) / (isSun ? 24 : 12)));
        stops.push(`color-mix(in srgb, ${bright} ${Math.round(light * 100)}%, ${dark}) ${((time - dayStart) / span * 100).toFixed(2)}%`);
      }
      bar.style.background = `linear-gradient(90deg, ${stops.join(',')})`;
      const low = Math.min(...values, 0), high = Math.max(...values, 1);
      const yOf = value => 100 - (value - low) / (high - low) * 88 - 6;
      const curve = svg('svg', {class: 'wx-detail-curve', viewBox: '0 0 100 100', preserveAspectRatio: 'none', 'aria-hidden': 'true'});
      svg('line', {x1: 0, x2: 100, y1: yOf(0), y2: yOf(0), class: 'wx-curve-horizon', 'vector-effect': 'non-scaling-stroke'}, curve);
      svg('path', {d: values.map((v, i) => `${i ? 'L' : 'M'}${(i / (values.length - 1) * 100).toFixed(2)},${yOf(v).toFixed(2)}`).join(''),
        class: 'wx-curve-line', 'vector-effect': 'non-scaling-stroke'}, curve);
      bar.append(curve);
      for (const [time, glyph1, label] of [[info.rise, '↑', t(isSun ? 'sunrise' : 'moonrise')], [info.set, '↓', t(isSun ? 'sunset' : 'moonset')]]) {
        if (!isNumber(time)) continue;
        const mark = html('span', 'wx-detail-mark', `${glyph1} ${clock(time)}`);
        mark.title = `${label} ${clock(time)}`;
        mark.style.left = `${Math.max(2, Math.min(98, (time - dayStart) / span * 100))}%`;
        bar.append(mark);
      }
      const ticksRow = html('div', 'wx-detail-daybar-ticks');
      ticks.forEach((tick, index) => { if (index % 2 === 0) ticksRow.append(html('span', '', showDate(tick.time, 'time'))); });
      const facts = html('dl', 'wx-detail-facts');
      const fact = (label, value) => { const cell = html('div'); cell.append(html('dt', '', label), html('dd', '', value)); facts.append(cell); };
      fact(t(isSun ? 'sunrise' : 'moonrise'), clock(info.rise));
      fact(t(isSun ? 'sunset' : 'moonset'), clock(info.set));
      fact(t(isSun ? 'dayLength' : 'moonUp'), duration(info.above));
      fact(t('altitudeMax'), `${decimal.format(info.highest)}°`);
      if (!isSun) {
        const glyphMoon = phase.lit < .06 ? '🌑' : phase.lit > .94 ? '🌕' : phase.waxing ? (phase.lit < .5 ? '🌒' : '🌔') : (phase.lit < .5 ? '🌘' : '🌖');
        fact(t('moonPhase'), `${glyphMoon} ${t('moonLight', {percent: percent.format(phase.lit)})}`);
      }
      card.append(bar, ticksRow, facts);
      section.append(card);
      body.append(section);
    }
    if (!period) {
      bodyCard('sun', sun);
      bodyCard('moon', moon);
    } else {
      // The whole forecast: sunrise, sunset and day length, then the Moon's rise, set and phase, one row per day.
      const table = (kind, columns, rowOf) => {
        const section = html('section', 'wx-detail-section');
        section.append(html('h3', '', t(kind)));
        const list = html('div', 'wx-detail-table');
        const header = html('div', 'wx-detail-row wx-detail-row-head');
        header.append(html('span'), ...columns.map(label => html('span', '', label)));
        list.append(header);
        for (const point of points) {
          const start = point.barStart, end = picker.toEpoch(nextOf(point.date) + 'T00:00');
          if (!isNumber(start) || !isNumber(end)) continue;
          const row = html('div', 'wx-detail-row');
          row.append(html('strong', '', dayName(point.date)), ...rowOf(start, end).map(value => html('span', '', value)));
          list.append(row);
        }
        section.append(list);
        body.append(section);
      };
      table('sun', [t('sunrise'), t('sunset'), t('dayLength')], (start, end) => {
        const info = sky.bodyDay(start, end, place, 'sun');
        return [clock(info.rise), clock(info.set), duration(info.above)];
      });
      table('moon', [t('moonrise'), t('moonset'), t('moonPhase')], (start, end) => {
        const info = sky.bodyDay(start, end, place, 'moon');
        const lit = sky.moonPhase(start + 12 * 3600);
        const glyphMoon = lit.lit < .06 ? '🌑' : lit.lit > .94 ? '🌕' : lit.waxing ? (lit.lit < .5 ? '🌒' : '🌔') : (lit.lit < .5 ? '🌘' : '🌖');
        return [clock(info.rise), clock(info.set), `${glyphMoon} ${percent.format(lit.lit)}`];
      });
    }

    // ---- Showing, closing, keeping up with the width.
    (host || document.body).append(overlay);
    const lifetime = new AbortController();
    const redraw = () => charts.forEach(state => { drawChart(state); });
    const observer = window.ResizeObserver ? new ResizeObserver(() => redraw()) : null;
    observer?.observe(body);
    requestAnimationFrame(() => { redraw(); update(); });
    renderReadout();

    let closed = false;
    function finish() {
      if (closed) return;
      closed = true;
      lifetime.abort();
      observer?.disconnect();
      overlay.remove();
      if (opener?.isConnected) opener.focus({preventScroll: true});
      onClose?.();
    }
    close.onclick = finish;
    overlay.addEventListener('pointerdown', event => { if (event.target === overlay) finish(); });
    overlay.addEventListener('pointerdown', event => {
      if (tipChart && !event.target.closest?.('.wx-hit, .wx-detail-tip')) { tipChart = null; charts.forEach(drawTip); }
    }, {capture: true});
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape') { event.stopPropagation(); finish(); return; }
      if (event.key !== 'Tab') return;
      const focusable = [...panel.querySelectorAll('button')];
      if (!focusable.length) return;
      const firstItem = focusable[0], lastItem = focusable.at(-1);
      if (event.shiftKey && document.activeElement === firstItem) { event.preventDefault(); lastItem.focus(); }
      else if (!event.shiftKey && document.activeElement === lastItem) { event.preventDefault(); firstItem.focus(); }
    }, {capture: true, signal: lifetime.signal});
    close.focus({preventScroll: true});
    return {close: finish};
  }

  window.WeatherDetail = {open};
})();
