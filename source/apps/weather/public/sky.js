(() => {
  'use strict';

  const radians = Math.PI / 180;
  const daySeconds = 86400;
  const horizon = -.833 * radians;
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  const sin = degrees => Math.sin(degrees * radians);

  function solarElevation(time, place) {
    // NOAA's fractional-year approximation, with longitude east of Greenwich.
    const date = new Date(time * 1000);
    const day = (time * 1000 - Date.UTC(date.getUTCFullYear(), 0, 1)) / 86400000;
    const angle = 2 * Math.PI * day / 365.2422;
    const declination = .006918 - .399912 * Math.cos(angle) + .070257 * Math.sin(angle)
      - .006758 * Math.cos(2 * angle) + .000907 * Math.sin(2 * angle)
      - .002697 * Math.cos(3 * angle) + .00148 * Math.sin(3 * angle);
    const equation = 229.18 * (.000075 + .001868 * Math.cos(angle) - .032077 * Math.sin(angle)
      - .014615 * Math.cos(2 * angle) - .040849 * Math.sin(2 * angle));
    const minutes = ((time % daySeconds + daySeconds) % daySeconds) / 60;
    const hourAngle = (minutes / 4 + place.lon + equation / 4 - 180) * radians;
    const latitude = place.lat * radians;
    return Math.asin(clamp(Math.sin(latitude) * Math.sin(declination)
      + Math.cos(latitude) * Math.cos(declination) * Math.cos(hourAngle), -1, 1));
  }

  function moonPhase(time) {
    // Leading periodic longitude terms are sufficient for the rendered phase.
    const days = time / daySeconds - 10957.5;
    const sunAnomaly = 357.529 + .98560028 * days;
    const moonAnomaly = 134.963 + 13.064993 * days;
    const elongation = 297.850 + 12.190749 * days;
    const latitude = 93.272 + 13.229350 * days;
    const solar = 280.466 + .98564736 * days + 1.915 * sin(sunAnomaly) + .020 * sin(2 * sunAnomaly);
    const lunar = 218.316 + 13.176396 * days + 6.289 * sin(moonAnomaly)
      + 1.274 * sin(2 * elongation - moonAnomaly) + .658 * sin(2 * elongation)
      + .214 * sin(2 * moonAnomaly) - .186 * sin(sunAnomaly) - .114 * sin(2 * latitude);
    const angle = ((lunar - solar) % 360 + 360) % 360 * radians;
    return {lit: (1 - Math.cos(angle)) / 2, waxing: angle < Math.PI};
  }

  function moonElevation(time, place) {
    // Low-precision lunar position (about a degree): enough for rise and set within a few minutes.
    const days = time / daySeconds - 10957.5;
    const sunAnomaly = 357.529 + .98560028 * days;
    const moonAnomaly = 134.963 + 13.064993 * days;
    const elongation = 297.850 + 12.190749 * days;
    const node = 93.272 + 13.229350 * days;
    const longitude = (218.316 + 13.176396 * days + 6.289 * sin(moonAnomaly)
      + 1.274 * sin(2 * elongation - moonAnomaly) + .658 * sin(2 * elongation)
      + .214 * sin(2 * moonAnomaly) - .186 * sin(sunAnomaly) - .114 * sin(2 * node)) * radians;
    const latitude = (5.128 * sin(node) + .2806 * sin(moonAnomaly + node)
      + .2777 * sin(moonAnomaly - node) + .1732 * sin(2 * elongation - node)) * radians;
    const obliquity = (23.439 - 4e-7 * days) * radians;
    const rightAscension = Math.atan2(Math.sin(longitude) * Math.cos(obliquity) - Math.tan(latitude) * Math.sin(obliquity), Math.cos(longitude));
    const declination = Math.asin(clamp(Math.sin(latitude) * Math.cos(obliquity)
      + Math.cos(latitude) * Math.sin(obliquity) * Math.sin(longitude), -1, 1));
    const hourAngle = (280.46061837 + 360.98564736629 * days + place.lon) * radians - rightAscension;
    const observer = place.lat * radians;
    return Math.asin(clamp(Math.sin(observer) * Math.sin(declination)
      + Math.cos(observer) * Math.cos(declination) * Math.cos(hourAngle), -1, 1));
  }

  const moonHorizon = .125 * radians;

  // Rise, set, highest point and time above the horizon of the Sun or Moon within [start, end).
  function bodyDay(start, end, place, body) {
    const elevation = time => body === 'sun' ? solarElevation(time, place) : moonElevation(time, place);
    const limit = body === 'sun' ? horizon : moonHorizon;
    let up = elevation(start) >= limit;
    let since = up ? start : null;
    let above = 0, rise = null, set = null, high = elevation(start), left = start;
    for (let right = start + 900; right <= end + 899; right += 900) {
      const at = Math.min(right, end);
      const value = elevation(at);
      high = Math.max(high, value);
      const next = value >= limit;
      if (next !== up) {
        let low = left, top = at;
        while (top - low > 10) {
          const mid = (low + top) / 2;
          if ((elevation(mid) >= limit) === up) low = mid; else top = mid;
        }
        if (next) { since = top; rise ??= top; }
        else { above += top - since; since = null; set ??= top; }
        up = next;
      }
      left = at;
      if (at >= end) break;
    }
    if (since != null) above += end - since;
    return {rise, set, above, highest: high / radians};
  }

  function solarCrossings(start, end, place) {
    const crossings = [];
    let left = start;
    let above = solarElevation(left, place) >= horizon;
    for (let right = start + 900; right <= end; right += 900) {
      const next = solarElevation(right, place) >= horizon;
      if (next !== above) {
        let low = left, high = right;
        while (high - low > 10) {
          const mid = (low + high) / 2;
          if ((solarElevation(mid, place) >= horizon) === above) low = mid;
          else high = mid;
        }
        crossings.push(high);
        above = next;
      }
      left = right;
    }
    return crossings;
  }

  function timeline(days, place, picker) {
    const first = days[0].points[0].time;
    const last = days.at(-1).points.at(-1).time;
    const crossings = solarCrossings(first - 36 * 3600, last + 37 * 3600, place);
    let cursor = 0;
    let arc;
    return days.flatMap(({date, points}, day) => {
      const midnight = picker.toEpoch(date + 'T00:00') ?? points[0].time;
      const nextDate = new Date(Date.parse(date + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10);
      const nextMidnight = picker.toEpoch(nextDate + 'T00:00') ?? midnight + daySeconds;
      return points.map((point, hour) => {
        while (crossings[cursor] <= point.time) cursor++;
        const elevation = solarElevation(point.time, place);
        const sun = elevation >= horizon;
        const realArc = cursor > 0 && cursor < crossings.length && crossings[cursor] - crossings[cursor - 1] < 30 * 3600;
        const start = realArc ? crossings[cursor - 1] : midnight;
        const end = realArc ? crossings[cursor] : nextMidnight;
        if (!arc || arc.start !== start || arc.sun !== sun) arc = {start, end, sun};
        const progress = clamp((point.time - start) / Math.max(1, end - start), 0, 1);
        const rise = sun && realArc ? (elevation - horizon) / (Math.PI / 2) : .59 * Math.sin(Math.PI * progress);
        return {
          day, hour, point, arc,
          x: .083 + .834 * progress,
          y: .393 - .256 * clamp(rise, 0, 1),
          phase: sun ? null : moonPhase(point.time)
        };
      });
    });
  }

  function paint(canvas, entry) {
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, 88, 88);
    const moon = entry.phase;
    const radius = moon ? 25 : 27;
    const glow = ctx.createRadialGradient(44, 44, radius * .57, 44, 44, 44);
    glow.addColorStop(0, moon ? 'rgba(190,219,255,.55)' : 'rgba(255,215,119,.85)');
    glow.addColorStop(1, 'transparent');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, 88, 88);

    const light = ctx.createRadialGradient(36, 34, 2, 44, 44, radius);
    light.addColorStop(0, moon ? '#fffdf0' : '#fffef3');
    light.addColorStop(1, moon ? '#bacbe2' : '#ffda82');
    ctx.beginPath();
    ctx.arc(44, 44, radius, 0, Math.PI * 2);
    ctx.fillStyle = moon ? '#26354c' : light;
    ctx.fill();
    if (!moon) return;

    // Project the terminator as a half ellipse between the poles of the disk.
    ctx.save();
    ctx.translate(44, 44);
    if (!moon.waxing) ctx.scale(-1, 1);
    const terminator = 1 - 2 * moon.lit;
    ctx.beginPath();
    ctx.arc(0, 0, radius, -Math.PI / 2, Math.PI / 2);
    for (let i = 0; i <= 30; i++) {
      const angle = Math.PI * i / 30;
      ctx.lineTo(terminator * radius * Math.sin(angle), radius * Math.cos(angle));
    }
    ctx.closePath();
    const lunarLight = ctx.createLinearGradient(-radius, -radius, radius, radius);
    lunarLight.addColorStop(0, '#fffdf0');
    lunarLight.addColorStop(1, '#adc0d6');
    ctx.fillStyle = lunarLight;
    ctx.fill();
    ctx.clip();
    for (const [x, y, w, h] of [[-8, -9, 7, 4], [6, 8, 8, 5], [12, -9, 5, 6], [-8, 11, 5, 3], [3, -17, 3, 3]]) {
      ctx.beginPath();
      ctx.ellipse(x, y, w, h, .4, 0, Math.PI * 2);
      ctx.fillStyle = '#45607c28';
      ctx.fill();
    }
    ctx.restore();
    ctx.beginPath();
    ctx.arc(44, 44, radius, 0, Math.PI * 2);
    ctx.strokeStyle = '#afc9f3b8';
    ctx.stroke();
  }

  window.WeatherSky = {solarElevation, moonElevation, bodyDay, horizon, moonPhase, timeline, paint};
})();
