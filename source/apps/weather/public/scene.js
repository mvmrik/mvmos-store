(() => {
  'use strict';

  const clamp = (n, low, high) => Math.min(high, Math.max(low, n));
  const mix = (a, b, t) => a + (b - a) * t;
  const rgb = (color, opacity = 1) => `rgb(${color.map(Math.round).join(' ')} / ${opacity})`;
  const blend = (a, b, t) => a.map((v, i) => mix(v, b[i], t));
  const random = n => {
    const value = Math.sin(n * 127.1 + 31.7) * 43758.5453;
    return value - Math.floor(value);
  };

  function condition(point) {
    const symbol = point?.symbol || '';
    if (symbol.includes('thunder')) return 'thunder';
    for (const type of ['sleet', 'snow', 'rain', 'fog', 'partlycloudy', 'cloudy', 'fair', 'clearsky']) {
      if (symbol.includes(type)) return type === 'clearsky' ? 'clear' : type;
    }
    return 'unavailable';
  }

  const icons = {
    clear: '☀', fair: '🌤', partlycloudy: '⛅', cloudy: '☁', fog: '≋',
    rain: '🌧', snow: '❄', sleet: '🌨', thunder: '⛈', unavailable: '—'
  };
  const icon = point => ['clear', 'fair'].includes(condition(point)) && point.night ? '☾' : icons[condition(point)];

  const wrap = (n, span) => ((n % span) + span) % span;
  const segmentLength = 1.32;
  const roadSamples = [];
  for (let z = 0; z < 42; z += .047 + z * .011) roadSamples.push(z);
  roadSamples.push(42, 52, 72, 108, 160, Infinity);

  // Days are laid out on a screen-friendly scale: the seven sectors share the whole road up to the horizon
  // instead of shrinking to almost nothing and leaving an empty stretch behind them.
  const dayHyperbola = .55, dayLinear = .45, dayEnd = .02, dayCount = 7, dayReach = 1.5;
  const dayScale = u => dayHyperbola / (1 + dayReach * u) + dayLinear * Math.max(0, 1 - (1 - dayEnd) * u / dayCount);
  const depthOfScale = p => 1.58 * (1 / p - 1);
  const nearSlope = depthOfScale(dayScale(.001)) / .001;
  function depthOfDay(u) {
    return u <= 0 ? u * nearSlope : depthOfScale(dayScale(u) / dayScale(0));
  }
  function dayOfDepth(z) {
    if (z <= 0) return z / nearSlope;
    let low = 0, high = 80;
    for (let i = 0; i < 30; i++) {
      const mid = (low + high) / 2;
      if (depthOfDay(mid) < z) low = mid; else high = mid;
    }
    return (low + high) / 2;
  }

  const seasons = [
    {ground: [104, 93, 63], grassFilter: 'sepia(.85) saturate(.72)', grassHeight: .54, treeFilter: 'none'},
    {ground: [75, 109, 46], grassFilter: 'hue-rotate(11deg) saturate(1.25)', grassHeight: 1.15, treeFilter: 'brightness(1.13) saturate(1.24)'},
    {ground: [79, 105, 47], grassFilter: 'none', grassHeight: 1, treeFilter: 'none'},
    {ground: [113, 94, 44], grassFilter: 'sepia(.74) saturate(1.55)', grassHeight: .79, treeFilter: 'sepia(.72) saturate(2.4) hue-rotate(-13deg) brightness(1.16)'}
  ];

  function crosswind(point) {
    return -Math.sin((point?.direction ?? 0) * Math.PI / 180) * (point?.wind ?? 0);
  }

  // A wet symbol with no measured precipitation is not precipitation: nothing falls, so nothing is drawn.
  const dry = point => typeof point?.precipitation === 'number' && point.precipitation < .05;

  function moisture(point) {
    const type = condition(point);
    if (!['rain', 'sleet', 'thunder'].includes(type) || dry(point)) return 0;
    return clamp(.4 + (point.precipitation ?? 0) / (point.hours || 1) * .22, .4, 1) * (type === 'sleet' ? .6 : 1);
  }

  function snowCover(points) {
    let total = 0, any = false;
    for (const point of points) {
      const type = condition(point);
      const share = dry(point) ? 0 : type === 'snow' ? 1 : type === 'sleet' ? .5 : 0;
      if (!share) continue;
      any = true;
      total += share * (point.precipitation ?? (point.hours || 1) * .5);
    }
    return any ? clamp(.8 + total / 5 * .2, .8, 1) : 0;
  }

  function atmosphere(point) {
    const type = condition(point);
    const rain = moisture(point);
    return {
      wind: crosswind(point),
      speed: point?.wind ?? 0,
      gust: Math.max(0, (point?.gust ?? point?.wind ?? 0) - (point?.wind ?? 0)),
      cloud: Math.max((point?.clouds ?? 25) / 100, rain ? .7 : 0),
      rain,
      snow: dry(point) ? 0 : type === 'snow' ? 1 : type === 'sleet' ? .45 : 0,
      cover: dry(point) ? 0 : type === 'snow' ? .86 : type === 'sleet' ? .37 : 0,
      fog: type === 'fog' ? 1 : 0,
      dark: point?.night ? 1 : 0,
      thunder: type === 'thunder' ? 1 : 0
    };
  }

  function create(canvas, segments, current) {
    const ctx = canvas.getContext('2d', {alpha: false});
    // The clouds are drawn on their own transparent canvas above the sun and moon, so they pass in front of them.
    const cloudCanvas = document.createElement('canvas');
    cloudCanvas.setAttribute('aria-hidden', 'true');
    cloudCanvas.className = 'wx-clouds';
    (canvas.parentElement?.querySelector('.wx-sky') || canvas).after(cloudCanvas);
    const cloudCtx = cloudCanvas.getContext('2d');
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    let width = 0, height = 0, frame, last, visible = true, dirty = true;
    const textures = new Map(), scratch = document.createElement('canvas');
    // Lettering is drawn once at a fixed size into a small picture, then laid onto the road row by row.
    function markingTexture(value, ink) {
      const family = getComputedStyle(canvas).fontFamily;
      const key = `${value}|${ink.map(Math.round)}|${family}`;
      let picture = textures.get(key);
      if (picture) return picture;
      const measure = document.createElement('canvas').getContext('2d');
      measure.font = `800 100px ${family}`;
      picture = document.createElement('canvas');
      picture.width = Math.ceil(measure.measureText(value).width) + 8;
      picture.height = 130;
      const paint = picture.getContext('2d');
      paint.font = `800 100px ${family}`;
      paint.textAlign = 'center';
      paint.textBaseline = 'middle';
      paint.fillStyle = rgb(ink);
      paint.fillText(value, picture.width / 2, picture.height / 2 + 4);
      if (textures.size > 80) textures.clear();
      textures.set(key, picture);
      return picture;
    }

    let camera = 0, target = 0, days = [], weather = [], inspected = false, holding = false, flagHits = [], signHit = null;
    let air = atmosphere(), destination = air, cloudOffset = 0, details = null;
    // Every day gets its own sky: the clouds' shapes and places follow the chosen day, and cross-fade when it changes.
    let cloudSeed = 0, cloudBefore = null, cloudFade = 1;
    let signNames = null, signShade = null;
    let activePoint, wipeStart = null, wipeSnow = false, openDay = 0;
    let season = seasons[2], grassHeight = 1;

    function image(name) {
      const asset = new Image();
      asset.onload = () => { dirty = true; };
      asset.src = window.asset('/apps/weather/' + name);
      return asset;
    }
    const meadow = image('meadow.webp');
    const turf = document.createElement('canvas');
    const turfCtx = turf.getContext('2d');
    const turfTile = document.createElement('canvas');
    turfTile.width = turfTile.height = 256;
    const tile = turfTile.getContext('2d');
    tile.fillStyle = '#4f692f';
    tile.fillRect(0, 0, 256, 256);
    // Wrap the pigment patches at the edges so the same tile can cover the whole field.
    for (let i = 0; i < 140; i++) {
      const x = 256 * random(i + 6000), y = 256 * random(i + 6200);
      const radius = 4 + 22 * random(i + 6400);
      for (const dx of [-256, 0, 256]) for (const dy of [-256, 0, 256]) {
        const px = x + dx, py = y + dy;
        if (px + radius < 0 || px - radius > 256 || py + radius < 0 || py - radius > 256) continue;
        const pigment = tile.createRadialGradient(px, py, 0, px, py, radius);
        pigment.addColorStop(0, i % 3 ? '#a4b85455' : '#20351988');
        pigment.addColorStop(1, 'transparent');
        tile.fillStyle = pigment;
        tile.fillRect(px - radius, py - radius, 2 * radius, 2 * radius);
      }
    }
    const flecks = ['#283e1d88', '#b6bb6866', '#78964ea0', '#365524aa', '#d2c97755'];
    for (let i = 0; i < 4600; i++) {
      tile.fillStyle = flecks[i % flecks.length];
      tile.fillRect(256 * random(i + 6700), 256 * random(i + 11300), 1 + random(i + 16000) * 2.2, 1 + random(i + 21000) * 2.6);
    }
    const terrainPixels = tile.getImageData(0, 0, turfTile.width, turfTile.height);
    let turfView, turfPattern, turfSeason, turfSnow;

    function updateTurf(snow) {
      if (turfSeason === season && turfSnow === snow) return false;
      const pixels = tile.createImageData(terrainPixels);
      const snowOpacity = smooth(snow / .22);
      for (let i = 0; i < pixels.data.length; i += 4) {
        const texture = terrainPixels.data[i + 1] - 104;
        // Snow settles in irregular patches, with a little of the ground showing through.
        const coverage = snowOpacity * smooth((snow + texture / 145 - .23) / .58);
        for (let channel = 0; channel < 3; channel++) {
          const ground = season.ground[channel] + texture * .78;
          const powder = 222 + channel * 7 + texture * .18;
          pixels.data[i + channel] = mix(ground, powder, coverage);
        }
        pixels.data[i + 3] = 255;
      }
      tile.putImageData(pixels, 0, 0);
      turfPattern = turfCtx.createPattern(turfTile, 'repeat');
      turfSeason = season;
      turfSnow = snow;
      return true;
    }

    const tufts = Array.from({length: 6}, (_, variant) => {
      const sprite = document.createElement('canvas');
      sprite.width = 100;
      sprite.height = 78;
      const paint = sprite.getContext('2d');
      const tones = ['#354e21', '#53712c', '#789039', '#9fa956', '#b3ad68', '#607537'];
      for (let blade = 0; blade < 43; blade++) {
        const seed = variant * 47 + blade + 27000;
        const base = 17 + 66 * random(seed);
        const length = 13 + 61 * random(seed + 500) ** 1.4;
        const tip = clamp(base + (random(seed + 1000) - .5) * length * .96, 1, 99);
        const bladeWidth = .8 + 3.2 * random(seed + 1500);
        paint.fillStyle = tones[(blade + variant) % tones.length];
        paint.beginPath();
        paint.moveTo(base - bladeWidth, 77);
        paint.quadraticCurveTo(base - bladeWidth, 77 - length * .65, tip, 77 - length);
        paint.quadraticCurveTo(base + bladeWidth * 1.8, 77 - length * .6, base + bladeWidth, 77);
        paint.fill();
        if (blade % 13 === 0 && length > 53) {
          paint.fillStyle = '#d4c184';
          paint.beginPath();
          paint.ellipse(tip, 78 - length, 1.45, 3.6, (tip - base) / length, 0, Math.PI * 2);
          paint.fill();
        }
      }
      const roots = paint.createLinearGradient(0, 60, 0, 78);
      roots.addColorStop(0, '#fff');
      roots.addColorStop(1, 'transparent');
      paint.globalCompositeOperation = 'destination-in';
      paint.fillStyle = roots;
      paint.fillRect(0, 0, sprite.width, sprite.height);
      return sprite;
    });
    let grassSprites = tufts, grassSeason;
    function seasonalGrass() {
      if (grassSeason !== season) {
        grassSeason = season;
        grassSprites = season.grassFilter === 'none' ? tufts : tufts.map(source => {
          const sprite = document.createElement('canvas');
          sprite.width = source.width;
          sprite.height = source.height;
          const paint = sprite.getContext('2d');
          paint.filter = season.grassFilter;
          paint.drawImage(source, 0, 0);
          return sprite;
        });
      }
      return grassSprites;
    }
    const tuftRows = Array.from({length: 96}, (_, row) => Array.from({length: 12}, (_, cluster) => {
      const seed = row * 17 + cluster + 32000;
      return {
        offset: random(seed),
        side: (cluster < 6 ? -1 : 1) * (1.14 + 5.2 * random(seed + 2010) ** 1.6),
        size: .021 + .042 * random(seed + 5010),
        opacity: .66 + .34 * random(seed + 6010),
        variety: (row + cluster * 5) % tufts.length
      };
    }));

    const oak = image('oak.webp');

    const grain = document.createElement('canvas');
    grain.width = grain.height = 144;
    const grainCtx = grain.getContext('2d');
    const pixels = grainCtx.createImageData(144, 144);
    for (let n = 0; n < pixels.data.length; n += 4) {
      const value = random(n + 11);
      pixels.data[n] = pixels.data[n + 1] = pixels.data[n + 2] = value > .48 ? 219 : 11;
      pixels.data[n + 3] = 18 * value;
    }
    grainCtx.putImageData(pixels, 0, 0);
    const asphalt = ctx.createPattern(grain, 'repeat');

    // Real cloud families, each lettered once into its own sprite: puffy fair-weather cumulus with flat bases, wide grey
    // stratus for overcast skies, dark ragged rain cloud, towering thunderheads with an anvil, and thin high cirrus streaks.
    const CLOUD_W = 400, CLOUD_H = 170;
    const palettes = {
      cumulus: {top: '#ffffff', mid: '#f1f4fa', edge: '#d3dbe8', under: '#97a3b6'},
      stratus: {top: '#eef1f6', mid: '#d3d9e3', edge: '#b4bdcb', under: '#8d98aa'},
      nimbus: {top: '#a9b2bf', mid: '#8791a1', edge: '#6e7889', under: '#4f5968'},
      storm: {top: '#c4cad4', mid: '#8b95a5', edge: '#667183', under: '#3d4552'}
    };
    function cloudSprite(kind, variant) {
      const canvas = document.createElement('canvas');
      canvas.width = CLOUD_W;
      canvas.height = CLOUD_H;
      const c = canvas.getContext('2d');
      const seed = variant * 131 + kind.length * 17 + kind.charCodeAt(0);
      const rnd = n => random(seed + n);
      const base = 128;
      function puff(x, y, r, squash, palette) {
        const shading = c.createRadialGradient(x, y - r * .3, 0, x, y, r);
        shading.addColorStop(0, palette.top + 'f2');
        shading.addColorStop(.55, palette.mid + 'b8');
        shading.addColorStop(1, palette.edge + '00');
        c.save();
        c.translate(x, y);
        c.scale(1, squash);
        c.translate(-x, -y);
        c.fillStyle = shading;
        c.fillRect(x - r, y - r, r * 2, r * 2);
        c.restore();
      }
      function flatBase(palette, depth, soft = 7) {
        c.globalCompositeOperation = 'destination-out';
        c.fillStyle = gradient(base - soft, base + soft, [[0, 'rgba(0,0,0,0)'], [1, 'rgba(0,0,0,1)']]);
        c.fillRect(0, base - soft, CLOUD_W, CLOUD_H);
        c.globalCompositeOperation = 'source-atop';
        c.fillStyle = gradient(base - depth, base, [[0, palette.under + '00'], [1, palette.under + 'cc']]);
        c.fillRect(0, base - depth, CLOUD_W, depth + soft);
        c.globalCompositeOperation = 'source-over';
      }
      function gradient(y0, y1, stops) {
        const g = c.createLinearGradient(0, y0, 0, y1);
        stops.forEach(([at, color]) => g.addColorStop(at, color));
        return g;
      }
      if (kind === 'cumulus') {
        const palette = palettes.cumulus, count = 13 + Math.floor(rnd(1) * 9), span = 170 + rnd(2) * 130;
        const left = (CLOUD_W - span) / 2;
        for (let i = 0; i < count; i++) {
          const t = rnd(i + 10), envelope = Math.sin(Math.PI * t) ** .8;
          const r = 16 + envelope * (22 + rnd(i + 30) * 26);
          puff(left + t * span, base - r * .72 - envelope * rnd(i + 50) * 34, r, 1, palette);
        }
        flatBase(palette, 34);
      } else if (kind === 'stratus' || kind === 'nimbus') {
        const palette = palettes[kind], count = 22 + Math.floor(rnd(1) * 10);
        for (let i = 0; i < count; i++) {
          const t = rnd(i + 10), x = 14 + t * (CLOUD_W - 28);
          const edgeFade = Math.sin(Math.PI * t) ** .5;
          puff(x, 84 + (rnd(i + 30) - .5) * (kind === 'nimbus' ? 38 : 22), 20 + rnd(i + 50) * 30 * edgeFade, .4 + rnd(i + 70) * .14, palette);
        }
        flatBase(palette, kind === 'nimbus' ? 26 : 18, 26);
      } else if (kind === 'storm') {
        const palette = palettes.storm, towerLeft = 150 + rnd(1) * 70, towerWidth = 70 + rnd(2) * 40;
        for (let i = 0; i < 20; i++) {
          const rise = rnd(i + 10), x = towerLeft + (rnd(i + 30) - .5) * towerWidth * (1 - rise * .4);
          const r = 20 + (1 - rise) * 16 + rnd(i + 50) * 10;
          puff(x, base - r * .7 - rise * 92, r, 1, palette);
        }
        // The flat anvil spreading out under the top of the tower.
        for (let i = 0; i < 12; i++) {
          const t = rnd(i + 70);
          puff(60 + t * 280, 40 + rnd(i + 90) * 12, 18 + Math.sin(Math.PI * t) * 24, .4, palette);
        }
        flatBase(palette, 42, 8);
      } else {
        // Cirrus: a few long, very thin, slightly curved streaks.
        for (let i = 0; i < 6; i++) {
          const y = 40 + rnd(i + 10) * 90, x0 = 20 + rnd(i + 30) * 120, length = 120 + rnd(i + 50) * 200;
          for (let k = 0; k < 18; k++) {
            const t = k / 17, x = x0 + t * length, bend = Math.sin(t * 2.6 + rnd(i + 70) * 6) * 8;
            puff(x, y + bend + t * 10, 9 + (1 - Math.abs(t - .5) * 2) * 12, .18, {top: '#ffffff', mid: '#f4f7fb', edge: '#ffffff'});
          }
        }
      }
      return canvas;
    }
    const cloudKinds = {cumulus: 5, stratus: 3, nimbus: 3, storm: 3, cirrus: 3};
    const shadedClouds = {};
    for (const [kind, count] of Object.entries(cloudKinds)) {
      shadedClouds[kind] = Array.from({length: count}, (_, variant) => null);
    }
    function shadedCloud(kind, variant) {
      const list = shadedClouds[kind];
      return list[variant] || (list[variant] = shadedSprite(cloudSprite(kind, variant), 170));
    }

    function shadedSprite(source, maxHeight, effect = 'none') {
      const sprite = document.createElement('canvas');
      const spriteCtx = sprite.getContext('2d');
      let lastLighting;
      return (brightness, saturation = 1) => {
        const light = Math.round(brightness * 14) / 14;
        const color = Math.round(saturation * 10) / 10;
        const lighting = light + ':' + color;
        if (lastLighting === lighting) return sprite;
        lastLighting = lighting;
        const scale = Math.min(1, maxHeight / source.height);
        sprite.width = Math.round(source.width * scale);
        sprite.height = Math.round(source.height * scale);
        spriteCtx.filter = `brightness(${light}) saturate(${color})${effect === 'none' ? '' : ' ' + effect}`;
        spriteCtx.drawImage(source, 0, 0, sprite.width, sprite.height);
        return sprite;
      };
    }
    const shadeOak = seasons.map(({treeFilter}) => shadedSprite(oak, 540, treeFilter));
    let leafSnow;
    function snowOnLeaves() {
      if (leafSnow) return leafSnow;
      const sprite = document.createElement('canvas');
      sprite.width = 405;
      sprite.height = 540;
      const paint = sprite.getContext('2d');
      paint.drawImage(oak, 0, 0, 405, 540);
      const shape = paint.getImageData(0, 0, 405, 540);
      const powder = paint.createImageData(405, 540);
      for (let y = 8; y < 390; y++) {
        for (let x = 0; x < 405; x++) {
          const i = (y * 405 + x) * 4;
          const alpha = shape.data[i + 3];
          const green = shape.data[i + 1];
          if (alpha < 110 || green < shape.data[i] || green < 52) continue;
          const above = i - 405 * 4 * 7;
          const edge = (alpha - shape.data[above + 3]) / 255;
          const highlight = (green - shape.data[above + 1]) / 78;
          const coverage = clamp(Math.max(edge * .9, highlight * .46), 0, .92);
          if (!coverage) continue;
          powder.data[i] = 226;
          powder.data[i + 1] = 237;
          powder.data[i + 2] = 245;
          powder.data[i + 3] = alpha * coverage;
        }
      }
      paint.putImageData(powder, 0, 0);
      leafSnow = sprite;
      return sprite;
    }

    function bareTree(variant) {
      const wood = document.createElement('canvas');
      const snow = document.createElement('canvas');
      wood.width = snow.width = 405;
      wood.height = snow.height = 540;
      const bark = wood.getContext('2d');
      const powder = snow.getContext('2d');
      bark.lineCap = powder.lineCap = 'round';
      let seed = 49000 + variant * 1000;
      function branch(x, y, length, angle, thickness, level) {
        const tipX = x + Math.sin(angle) * length;
        const tipY = y - Math.cos(angle) * length;
        const curveX = mix(x, tipX, .37), curveY = mix(y, tipY, .52);
        bark.strokeStyle = level > 2 ? '#514637' : '#655c53';
        bark.lineWidth = thickness;
        bark.beginPath();
        bark.moveTo(x, y);
        bark.quadraticCurveTo(curveX, curveY, tipX, tipY);
        bark.stroke();
        if (level && Math.abs(angle) > .3) {
          const edge = thickness * .3;
          powder.strokeStyle = '#e2edf4';
          powder.lineWidth = Math.max(.8, thickness * .34);
          powder.beginPath();
          powder.moveTo(mix(x, curveX, .24), mix(y, curveY, .24) - edge);
          powder.quadraticCurveTo(curveX, curveY - edge, tipX, tipY - edge * .45);
          powder.stroke();
        }
        if (!level) return;
        for (const sign of [-1, 1]) {
          const joint = .45 + random(seed++) * .38;
          const rootX = (1 - joint) ** 2 * x + 2 * (1 - joint) * joint * curveX + joint ** 2 * tipX;
          const rootY = (1 - joint) ** 2 * y + 2 * (1 - joint) * joint * curveY + joint ** 2 * tipY;
          branch(rootX, rootY, length * (.5 + random(seed++) * .18),
            clamp(angle * .4 + sign * (.47 + random(seed++) * .62), -1.42, 1.42), thickness * .48, level - 1);
        }
        branch(tipX, tipY, length * (.49 + random(seed++) * .18),
          angle * .72 + (random(seed++) - .5) * .54, thickness * .66, level - 1);
      }
      branch(202, 534, 218, (random(seed++) - .5) * .24, 23, 5);
      return {wood: shadedSprite(wood, 540), snow};
    }
    let winterTrees;

    const trees = Array.from({length: 37}, (_, i) => ({
      at: 1.4 + i * .72 + random(i + 89) * .5,
      side: (i % 2 ? 1 : -1) * (2.3 + random(i + 140) * 1.65),
      size: .76 + random(i + 520) * .67,
      phase: random(i + 111) * 9
    }));

    function resize() {
      dirty = true;
      turfView = null;
      const bounds = canvas.getBoundingClientRect();
      width = bounds.width;
      height = bounds.height;
      const scale = Math.min(1.7, devicePixelRatio || 1);
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(height * scale);
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      cloudCanvas.width = canvas.width;
      cloudCanvas.height = canvas.height;
      cloudCtx.setTransform(scale, 0, 0, scale, 0, 0);
    }
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    const visibility = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; });
    visibility.observe(canvas);

    function path(points) {
      ctx.beginPath();
      for (let i = 0; i < points.length; i++) {
        const [x, y] = points[i];
        if (i) ctx.lineTo(x, y);
        else ctx.moveTo(x, y);
      }
      ctx.closePath();
    }

    function polygon(points, color) {
      path(points);
      ctx.fillStyle = color;
      ctx.fill();
    }

    function oval(x, y, rx, ry, color) {
      ctx.beginPath();
      ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
    }

    function gradient(y1, y2, stops) {
      const result = ctx.createLinearGradient(0, y1, 0, y2);
      for (const [stop, color] of stops) result.addColorStop(stop, color);
      return result;
    }

    function smooth(value) {
      const t = clamp(value, 0, 1);
      return t * t * t * (10 + t * (-15 + t * 6));
    }

    function forecastWind(position, key = 'wind') {
      const index = clamp(Math.floor(position), 0, weather.length - 1);
      const left = weather[index]?.[key] ?? air[key];
      const right = weather[index + 1]?.[key] ?? left;
      return mix(left, right, smooth(position - index));
    }

    const heatStops = [
      [-10, [44, 84, 160]], [0, [62, 112, 168]], [8, [72, 112, 130]],
      [16, [92, 100, 92]], [24, [156, 112, 62]], [32, [196, 88, 48]], [40, [214, 58, 44]]
    ];
    function heatColor(temperature) {
      if (!Number.isFinite(temperature)) return [128, 134, 138];
      const value = clamp(temperature, -10, 40);
      for (let i = 1; i < heatStops.length; i++) {
        if (value <= heatStops[i][0]) {
          const [a, ca] = heatStops[i - 1], [b, cb] = heatStops[i];
          return blend(ca, cb, smooth((value - a) / (b - a)));
        }
      }
      return heatStops[heatStops.length - 1][1];
    }

    function windAt(position, z, key = 'wind') {
      const local = forecastWind(position, key);
      const nearby = (forecastWind(position - 1.2, key) + forecastWind(position + 1.2, key)) / 2;
      return mix(air[key], mix(local, nearby, .46), .44 * smooth((z - .35) / 9));
    }

    function fogAt(z, position) {
      const far = forecastWind(position, 'fog');
      return clamp(mix(air.fog, far, smooth(z / 5)), 0, 1);
    }

    const groundDepth = p => p - .37 * p * (1 - p);
    const groundScale = depth => 2 * depth / (.63 + Math.sqrt(.63 ** 2 + 1.48 * depth));

    function groundPoint(z, side, horizon, time) {
      const far = width * .51;
      if (z === Infinity) return [far, horizon, 0];
      const p = 1.58 / (1.58 + z);
      const near = width * .54;
      const halfWidth = Math.min(width * .46, height * .72);
      return [mix(far, near, p) + side * halfWidth * p, horizon + (height - horizon) * groundDepth(p), p];
    }

    function drawTurf(horizon) {
      const groundHeight = height - horizon;
      const cameraDay = Math.round(camera / segmentLength * 512) / 512;
      const snow = Math.round(air.cover * 16) / 16;
      const materialChanged = updateTurf(snow);
      if (!turfView) {
        turf.width = canvas.width;
        turf.height = Math.ceil(groundHeight * ctx.getTransform().d);
        const roadHalfWidth = Math.min(width * .46, height * .72) * turf.width / width;
        const strips = Math.min(80, Math.ceil(groundHeight / 4));
        const rows = Array.from({length: strips + 1}, (_, index) => {
          const y = Math.round(turf.height * index / strips);
          const scale = groundScale(Math.max(.035, y / turf.height));
          return {y, scale, day: dayOfDepth(depthOfScale(scale))};
        });
        turfView = {roadHalfWidth, rows, cameraDay: null};
      }
      if (!turfView.distanceFade || materialChanged) {
        const tint = blend(season.ground, [214, 225, 233], snow);
        turfView.distanceFade = gradient(horizon, horizon + groundHeight * .16, [
          [0, rgb(tint)], [.32, rgb(tint, .91)], [1, rgb(tint, 0)]
        ]);
      }
      if (turfView.cameraDay !== cameraDay || materialChanged) {
        const {roadHalfWidth, rows} = turfView;
        const transform = new DOMMatrix();
        turfCtx.fillStyle = turfPattern;
        for (let i = 1; i < rows.length; i++) {
          const far = rows[i - 1], near = rows[i];
          if (far.y === near.y) continue;
          const scale = (far.scale + near.scale) / 2;
          const center = mix(.51, .54, scale) * turf.width;
          const vertical = -(near.y - far.y) / Math.max(1, (far.day - near.day) * 150);
          transform.a = roadHalfWidth * scale / 71;
          transform.d = vertical;
          transform.e = center;
          transform.f = far.y - vertical * wrap((cameraDay + far.day) * 150, 256);
          turfPattern.setTransform(transform);
          turfCtx.fillRect(0, far.y, turf.width, near.y - far.y);
        }
        turfView.cameraDay = cameraDay;
      }
      ctx.drawImage(turf, 0, horizon, width, groundHeight);
      ctx.fillStyle = turfView.distanceFade;
      ctx.fillRect(0, horizon, width, groundHeight * .16);
    }

    function drawTufts(project, time) {
      const cameraDay = camera / segmentLength;
      const step = .056;
      const first = Math.floor((cameraDay - .1) / step);
      const last = first + 56;
      const motion = reduced.matches ? 0 : clamp(.15 + air.speed * .065 + air.gust * .042, 0, 1);
      const lean = clamp(air.wind * .031, -.45, .45);
      const sprites = seasonalGrass();
      const pixelRatio = ctx.getTransform().a;
      const exposedHeight = grassHeight * (1 - air.cover * .64);
      for (let row = last; row >= first; row--) {
        for (const tuft of tuftRows[wrap(row, tuftRows.length)]) {
          const day = (row + tuft.offset) * step;
          const z = depthOfDay(day - cameraDay);
          const [x, y, p] = project(z, tuft.side);
          const size = height * p * tuft.size * exposedHeight;
          if (p <= .29 || y - size > height || x + size < 0 || x - size > width) continue;
          ctx.globalAlpha = smooth((p - .29) / .16) * tuft.opacity * (1 - air.cover * .53);
          const gust = Math.sin(time * 2.65 - day * 12 + tuft.side * 2) * motion;
          const bend = lean * (1 + gust * .43) + gust * .09;
          const sprite = sprites[tuft.variety];
          ctx.setTransform(pixelRatio, 0, -pixelRatio * bend, pixelRatio, x * pixelRatio, y * pixelRatio);
          ctx.drawImage(sprite, -size * .72, -size, size * 1.44, size);
        }
      }
      ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
      ctx.globalAlpha = 1;
    }

    function drawLandscape(horizon, project, time) {
      const w = width, h = height;
      const overcast = Math.min(1, Math.max(0, air.cloud - .21) * 1.25);
      const zenith = blend(blend([29, 119, 191], [62, 79, 93], overcast), [10, 23, 45], air.dark);
      const haze = blend(blend([199, 224, 229], [151, 167, 174], overcast), [56, 76, 101], air.dark);
      ctx.fillStyle = gradient(0, horizon, [[0, rgb(zenith)], [1, rgb(haze)]]);
      ctx.fillRect(0, 0, w, h);
      drawTurf(horizon);
      drawTufts(project, time);

      let landscapeTop = horizon;
      if (meadow.naturalWidth) {
        const sourceHeight = meadow.naturalHeight;
        const meadowLine = sourceHeight * .521;
        const photoTop = sourceHeight * .462;
        const verticalScale = (h - horizon) / (sourceHeight - meadowLine);
        landscapeTop = horizon - (meadowLine - photoTop) * verticalScale;
        const span = Math.min(meadow.naturalWidth, sourceHeight * w / h);
        const offset = (meadow.naturalWidth - span) / 2;
        ctx.filter = season === seasons[0] ? 'saturate(.38)' : season.treeFilter;
        ctx.drawImage(meadow, offset, photoTop, span, meadowLine - photoTop,
          0, landscapeTop, w, horizon - landscapeTop);
        ctx.filter = 'none';
        const blendTop = landscapeTop - 2;
        ctx.fillStyle = gradient(blendTop, horizon, [
          [0, rgb(blend(zenith, haze, blendTop / horizon))],
          [.11, rgb(blend(zenith, haze, (landscapeTop + 1) / horizon))],
          [.4, `rgba(${haze.map(Math.round).join(',')},.58)`],
          [1, 'transparent']
        ]);
        ctx.fillRect(0, blendTop, w, horizon - blendTop);
      }
      ctx.fillStyle = `rgba(14,32,55,${Math.min(.83, air.dark * .68 + air.cloud * .13 + air.rain * .19)})`;
      ctx.fillRect(0, landscapeTop, w, h - landscapeTop);
      if (air.dark > .02) {
        ctx.globalAlpha = air.dark * (1 - air.cloud * .83);
        for (let i = 0; i < 55; i++) {
          const r = .3 + random(i + 171);
          oval(random(i + 25) * w, random(i + 202) * horizon * .85, r, r, '#e6effc');
        }
        ctx.globalAlpha = 1;
      }
    }

    function drawClouds(horizon) {
      const w = width;
      cloudCtx.clearRect(0, 0, width, height);
      const light = 1 - air.rain * .22 - air.dark * .46;
      // The family follows the forecast: thunder, rain, thick overcast, scattered fair-weather cloud, or high wisps.
      const kindOf = r => {
        if (air.thunder > .3 && r < air.thunder * .9) return 'storm';
        if (air.rain > .12 && r < .25 + air.rain * .8) return 'nimbus';
        if (air.cloud > .6) return r < .72 ? 'stratus' : 'cumulus';
        if (air.cloud < .3) return r < .55 ? 'cirrus' : 'cumulus';
        return r < .8 ? 'cumulus' : 'stratus';
      };
      const layer = (seed, fade) => {
        if (fade <= .01) return;
        for (let i = 0; i < 12; i++) {
          const n = i + seed * 41;
          const kind = kindOf(random(n + 900));
          const variant = Math.floor(random(n + 600) * cloudKinds[kind]);
          const sprite = shadedCloud(kind, variant)(light);
          const spread = kind === 'cirrus' ? 1 : kind === 'storm' ? .7 : 1;
          const opacity = clamp(air.cloud * 2.15 - i * .12, 0, kind === 'cirrus' ? .55 : .85) * fade;
          if (!opacity) continue;
          const size = w * (.22 + random(n + 70) * .4) * spread;
          const x = wrap(random(n + 51) * (w + size) + cloudOffset / (1 + i * .089), w + size) - size;
          const tall = size * sprite.height / sprite.width;
          // Stay in the sky: a cloud never reaches down onto the horizon or the road.
          const y = (horizon * .8 - tall) * (.03 + random(n + 145) * .97);
          cloudCtx.globalAlpha = opacity * (1 - air.dark * .49);
          cloudCtx.drawImage(sprite, x, Math.max(0, y), size, tall);
        }
      };
      if (cloudFade < 1) layer(cloudBefore, 1 - cloudFade);
      layer(cloudSeed, cloudFade);
      cloudCtx.globalAlpha = 1;
    }

    // The forecast details are lettered once into a flat picture (like the dates), then laid on the road row by row.
    let detailsPicture = null;
    function detailsLayout() {
      const row = 110, top = 80;
      if (details.pair) {
        const caption = top + 120, bottom = caption + 160;
        return {top, caption, bottom, height: bottom + 42, pair: true, conditionLines: [], leftCount: 0};
      }
      const conditionLines = details.condition.split(' · ');
      const caption = top + 81;
      const range = caption + (conditionLines.length - 1) * 55 + 58;
      const leftStart = (details.range ? range : range - 58) + 85;
      const cells = details.cells.length;
      const leftCount = clamp(Math.round((cells - (leftStart - top) / row) / 2), 0, cells);
      const rightCount = cells - leftCount;
      const bottom = Math.max(leftStart, top + (rightCount - 1) * row, leftStart + (leftCount - 1) * row);
      return {top, caption, range, conditionLines, leftStart, leftCount, bottom, height: bottom + 42};
    }
    // Plain white line icons on a 24 x 24 grid; nothing in the details block is coloured or spelled out.
    const circle = (x, y, r) => `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`;
    const cloudPath = 'M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242';
    const glyphPaths = {
      sun: `${circle(12, 12, 4)}M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41`,
      moon: 'M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z',
      cloud: 'M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z',
      sunCloud: 'M12 2v2M4.93 4.93l1.41 1.41M20 12h2M19.07 4.93l-1.41 1.41M15.947 12.65a4 4 0 0 0-5.925-4.128M13 22H7a5 5 0 1 1 4.9-6H13a3 3 0 0 1 0 6Z',
      rain: `${cloudPath}M16 14v6M8 14v6M12 16v6`,
      snow: `${cloudPath}M8 15h.01M8 19h.01M12 17h.01M12 21h.01M16 15h.01M16 19h.01`,
      sleet: `${cloudPath}M16 14v2M8 14v2M16 20h.01M8 20h.01M12 16v2M12 22h.01`,
      thunder: 'M6 16.326A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 .5 8.973M13 12l-3 5h4l-3 5',
      fog: `${cloudPath}M16 17H7M17 21H9`,
      wind: 'M17.7 7.7a2.5 2.5 0 1 1 1.8 4.3H2M9.6 4.6A2 2 0 1 1 11 8H2M12.6 19.4A2 2 0 1 0 14 16H2',
      gust: 'M3 8h11a3 3 0 1 0-3-3M3 12h16a3 3 0 1 1-3 3M3 16h7',
      drop: 'M12 22a7 7 0 0 0 7-7c0-2-1-3.9-3-5.5s-3.5-4-4-6.5c-.5 2.5-2 4.9-4 6.5C6 11.1 5 13 5 15a7 7 0 0 0 7 7z',
      thermometer: 'M14 4v10.54a4 4 0 1 1-4 0V4a2 2 0 0 1 4 0Z',
      gauge: 'M12 14l4-4M3.34 19a10 10 0 1 1 17.32 0',
      compass: `${circle(12, 12, 10)}M16.24 7.76l-1.804 5.411a2 2 0 0 1-1.265 1.265L7.76 16.24l1.804-5.411a2 2 0 0 1 1.265-1.265z`,
      umbrella: 'M22 12a10.06 10.06 1 0 0-20 0ZM12 12v8a2 2 0 0 0 4 0M12 2v1',
      flag: 'M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1zM4 22v-7',
      peak: 'M8 3l4 8 5-5 5 15H2L8 3z',
      up: 'M5 12l7-7 7 7M12 19V5',
      horizon: 'M12 2v8M4.93 10.93l1.41 1.41M2 18h2M20 18h2M19.07 10.93l-1.41 1.41M22 22H2M8 6l4-4 4 4M16 18a4 4 0 0 0-8 0',
      clock: `${circle(12, 12, 10)}M12 6v6l4 2`,
      cloudBase: 'M17.5 15H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9ZM7 20h10'
    };
    const glyphOfIcon = {'☀': 'sun', '🌤': 'sunCloud', '⛅': 'sunCloud', '☁': 'cloud', '≋': 'fog', '🌧': 'rain', '❄': 'snow', '🌨': 'sleet', '⛈': 'thunder', '☾': 'moon', '💨': 'wind', '💧': 'drop'};
    const glyphCache = {};
    function drawGlyph(paint, name, x, y, size, color) {
      const d = glyphPaths[name];
      if (!d) return;
      const path = glyphCache[name] || (glyphCache[name] = new Path2D(d));
      paint.save();
      paint.translate(x - size / 2, y - size / 2);
      paint.scale(size / 24, size / 24);
      paint.strokeStyle = color;
      paint.lineWidth = 1.8;
      paint.lineCap = 'round';
      paint.lineJoin = 'round';
      paint.stroke(path);
      paint.restore();
    }

    function detailsTexture(family, width, layout, farScale, nearScale, aspectScale) {
      if (detailsPicture?.source === details && detailsPicture.family === family && detailsPicture.width === width &&
          detailsPicture.farScale === farScale && detailsPicture.nearScale === nearScale &&
          detailsPicture.aspectScale === aspectScale) return detailsPicture;
      const {top, caption, range, conditionLines, leftStart, leftCount, bottom, height} = layout;
      const lanes = [width * .25, width * .75], room = width * .42;
      const columns = [details.cells.slice(0, leftCount), details.cells.slice(leftCount)];
      const picture = document.createElement('canvas');
      picture.width = width;
      picture.height = height;
      const paint = picture.getContext('2d');
      const ink = '#f5e8cc';
      paint.textBaseline = 'middle';
      // Set the spacing before drawing onto the same depth-projected road texture.
      const farDepth = groundDepth(farScale), nearDepth = groundDepth(nearScale);
      const reciprocalSpan = 1 / farScale - 1 / nearScale;
      function rowAt(position) {
        const depth = mix(farDepth, nearDepth, position / height);
        // Invert the quadratic in groundDepth to find this row's position on the texture.
        const scale = groundScale(depth);
        const y = height * (1 / farScale - 1 / scale) / reciprocalSpan;
        const horizontal = aspectScale * scale / nearScale;
        const vertical = reciprocalSpan * scale ** 2 * (.63 + .74 * scale) / (nearDepth - farDepth);
        return {y, size: (nearScale / scale) ** .68, flatten: .66 * horizontal / vertical};
      }
      function paintRow(position, draw) {
        const {y, size, flatten} = rowAt(position);
        paint.save();
        paint.translate(0, y);
        paint.scale(1, flatten);
        draw(size);
        paint.restore();
      }
      const font = (size, weight = 700) => { paint.font = `${weight} ${size}px ${family}`; };
      const measure = (value, size, weight) => {
        font(size, weight);
        return paint.measureText(value).width;
      };
      function write(value, x, y, size, weight = 700, align = 'center') {
        font(size, weight);
        paint.fillStyle = ink;
        paint.textAlign = align;
        paint.fillText(value, x, y);
      }
      function captionLine(value, position) {
        paintRow(position, scale => {
          const size = 58 * scale;
          write(value, lanes[0], 0, Math.min(size, size * room / (measure(value, size, 650) || 1)), 650);
        });
      }
      if (layout.pair) {
        // Two mirrored columns: a big headline, one secondary line and one detail each.
        details.pair.forEach((column, side) => {
          paintRow(top, scale => {
            // A unit after the number (km/h) is lettered smaller, like the mm below.
            const split = /^(.*?\d)\s*([^\d\s].*)$/.exec(column.head);
            const number = split && !/[°%]$/.test(column.head) ? split[1] : column.head;
            const unit = split && number !== column.head ? split[2] : '';
            const gap = unit ? 14 : 0;
            const headWidth = 111 + measure(number, 111) + (unit ? gap + measure(unit, 66) : 0);
            const fit = Math.min(scale, room / headWidth);
            const headLeft = lanes[side] - headWidth * fit / 2;
            drawGlyph(paint, glyphOfIcon[column.glyph] || column.glyph, headLeft + 48 * fit, 0, 96 * fit, ink);
            write(number, headLeft + 111 * fit, 0, 111 * fit, 700, 'left');
            if (unit) write(unit, headLeft + (111 + measure(number, 111) + gap) * fit, 0, 66 * fit, 700, 'left');
          });
          paintRow(caption, scale => {
            const sub = column.sub;
            const extra = sub.bearing == null ? 0 : 55 + measure(sub.degrees, 42);
            const arrowOnly = !sub.text;
            const total = arrowOnly ? 52 : measure(sub.text, 58, 650) + extra;
            const fit = Math.min(scale, room / total);
            const x = lanes[side] - total * fit / 2;
            if (!arrowOnly) write(sub.text, x, 0, 58 * fit, 650, 'left');
            if (sub.bearing == null) return;
            const arrowX = arrowOnly ? lanes[side] : x + measure(sub.text, 58 * fit, 650) + 36 * fit;
            paint.save();
            paint.translate(arrowX, 0);
            paint.rotate(sub.bearing * Math.PI / 180);
            write('↓', 0, 0, 52 * fit);
            paint.restore();
          });
          const cell = column.cell;
          paintRow(bottom, scale => {
            const total = 76 + measure(cell.value, 66);
            const fit = Math.min(scale, room / total);
            const x = lanes[side] - total * fit / 2;
            drawGlyph(paint, cell.glyph, x + 30 * fit, 0, 60 * fit, ink);
            write(cell.value, x + 76 * fit, 0, 66 * fit, 700, 'left');
          });
        });
        detailsPicture = {source: details, family, width, farScale, nearScale, aspectScale, picture};
        return detailsPicture;
      }
      const leftOffset = leftCount ? 0 : (bottom - leftStart + 85) / 2;
      paintRow(top + leftOffset, scale => {
        const headGlyph = glyphOfIcon[details.icon];
        const headText = headGlyph ? details.temperature : `${details.icon} ${details.temperature}`;
        const headWidth = measure(headText, 111) + (headGlyph ? 111 : 0);
        const fit = Math.min(scale, room / headWidth);
        const headLeft = lanes[0] - headWidth * fit / 2;
        if (headGlyph) drawGlyph(paint, headGlyph, headLeft + 48 * fit, 0, 96 * fit, ink);
        write(headText, headLeft + (headGlyph ? 111 * fit : 0), 0, 111 * fit, 700, 'left');
      });
      conditionLines.forEach((line, index) => captionLine(line, caption + index * 55 + leftOffset));
      if (details.range) captionLine(details.range, range + leftOffset);

      columns.forEach((list, side) => list.forEach((cell, index) => {
        const start = side ? top : Math.max(leftStart, bottom - (list.length - 1) * 145);
        const row = list.length > 1 ? mix(start, bottom, index / (list.length - 1)) : (side ? (start + bottom) / 2 : bottom);
        paintRow(row, scale => {
          const extra = cell.bearing == null ? 0 : 55 + measure(cell.degrees, 42);
          const total = 76 + measure(cell.value, 66) + extra;
          const fit = Math.min(scale, room / total);
          const x = lanes[side] - total * fit / 2;
          drawGlyph(paint, cell.glyph, x + 30 * fit, 0, 60 * fit, ink);
          write(cell.value, x + 76 * fit, 0, 66 * fit, 700, 'left');
          if (cell.bearing == null) return;
          const arrowX = x + measure(cell.value, 66 * fit) + 106 * fit;
          paint.save();
          paint.translate(arrowX, 0);
          paint.rotate(cell.bearing * Math.PI / 180);
          write('↓', 0, 0, 48 * fit);
          paint.restore();
          write(cell.degrees, arrowX + 25 * fit, 0, 42 * fit, 700, 'left');
        });
      }));
      detailsPicture = {source: details, family, width, farScale, nearScale, aspectScale, picture};
      return detailsPicture;
    }

    function drawDetails(project) {
      if (!details) return;
      const pixelRatio = ctx.getTransform().d || 1;
      const zAtY = y => {
        let near = 0, far = 80;
        for (let i = 0; i < 26; i++) {
          const mid = (near + far) / 2;
          if (project(mid, 0)[1] > y) near = mid;
          else far = mid;
        }
        return Math.max(near, .002);
      };
      const halfAt = y => { const z = zAtY(y); return project(z, 1)[0] - project(z, 0)[0]; };
      const bottom = height - Math.max(5, height * .008);
      // Keep the whole block inside the nearest day: it never crosses the next divider, even while the road slides.
      const limit = project(Math.max(.5, depthOfDay(1)), 0)[1] + 8;
      const available = bottom - limit;
      if (available < 24) return;
      // The lettering is a rectangle on the ground: it takes at most most of the road's width, and its depth is foreshortened.
      // The picture's own width follows the room that the day's sector gives, so a narrow phone road gets a compact block
      // (bigger lettering) and a wide desktop road a wide, low one.
      const widest = .91, mid = halfAt((bottom + limit) / 2);
      const layout = detailsLayout();
      const wanted = layout.height * .64 * 2 * widest * mid / available;
      const textureWidth = Math.round(clamp(wanted, 780, 1550) / 10) * 10;
      const aspect = layout.height / textureWidth;
      const flat = clamp(available / (aspect * 2 * widest * mid), .52, 1.12);
      const side = Math.min(widest, available / (aspect * flat * 2 * mid));
      const shown = Math.min(available, aspect * flat * 2 * side * mid);
      const near = zAtY(bottom), far = zAtY(bottom - shown);
      const aspectScale = 2 * side * halfAt(bottom) * aspect / shown;
      const {picture} = detailsTexture(getComputedStyle(canvas).fontFamily, textureWidth, layout,
        project(far, 0)[2], project(near, 0)[2], aspectScale);
      const rows = Math.max(2, Math.ceil((project(near, 0)[1] - project(far, 0)[1]) * pixelRatio));
      const edges = [near, far].flatMap(z => [project(z, -side)[0], project(z, side)[0]]);
      const bx = Math.floor(Math.min(...edges)) - 2, bw = Math.ceil(Math.max(...edges)) + 3 - bx;
      const by = Math.floor(project(far, 0)[1]) - 1, bh = Math.ceil(project(near, 0)[1]) + 2 - by;
      if (bw < 2 || bh < 2) return;
      scratch.width = Math.ceil(bw * pixelRatio);
      scratch.height = Math.ceil(bh * pixelRatio);
      const layer = scratch.getContext('2d');
      layer.setTransform(pixelRatio, 0, 0, pixelRatio, -bx * pixelRatio, -by * pixelRatio);
      layer.imageSmoothingQuality = 'high';
      for (let r = 0; r < rows; r++) {
        const z0 = mix(far, near, r / rows), z1 = mix(far, near, (r + 1) / rows);
        const y0 = project(z0, 0)[1], y1 = project(z1, 0)[1];
        const left = project((z0 + z1) / 2, -side)[0], right = project((z0 + z1) / 2, side)[0];
        layer.drawImage(picture, 0, picture.height * r / rows, picture.width, Math.max(1, picture.height / rows),
          left, y0, right - left, y1 - y0 + .6 / pixelRatio);
      }
      ctx.save();
      ctx.globalAlpha = .9;
      ctx.drawImage(scratch, bx, by, bw, bh);
      ctx.restore();
    }

    function readingWipe(project, horizon, time) {
      if (wipeStart === null) return null;
      const progress = reduced.matches ? 1 : clamp((time - wipeStart) / .64, 0, 1);
      if (!progress) return null;
      const far = depthOfDay(1);
      const frontY = mix(project(far, 0)[1], height, smooth(progress));
      const near = depthOfScale(groundScale((frontY - horizon) / (height - horizon)));
      const points = [];
      for (let i = 0; i <= 16; i++) {
        const side = mix(-.93, .93, i / 16);
        const bank = (.035 + random(i + 51000) * .065) * Math.sin(i * Math.PI / 16) * smooth((far - near) * 3);
        points.push(project(far - bank, side));
      }
      for (const sign of [1, -1]) {
        for (let i = 0; i <= 12; i++) {
          const depth = mix(sign === 1 ? far : near, sign === 1 ? near : far, i / 12);
          const edge = .93 + .014 * Math.sin(depth * 32 + sign);
          points.push(project(depth, sign * edge));
        }
      }
      return {far, near, points, progress};
    }

    function roadway(project, time, wipe) {
      const horizon = project(Infinity, 0)[1];
      const fadeDepth = project(85, 0)[1] - horizon;
      const opacityAt = y => smooth((y - horizon) / fadeDepth);

      const ribbon = (a, b, side, spread = 0) => {
        const slice = roadSamples.filter(z => z > a && z < b);
        slice.unshift(a);
        slice.push(b);
        return [...slice.map(z => project(z, side - spread)), ...slice.reverse().map(z => project(z, side + spread))];
      };

      polygon(ribbon(0, Infinity, 0, 1.09), '#7b7861');
      const surface = ctx.createLinearGradient(0, horizon, 0, height);
      const cleared = wipe && ctx.createLinearGradient(0, horizon, 0, height);
      const curb = ctx.createLinearGradient(0, horizon, 0, height);
      surface.addColorStop(0, '#58666b00');
      curb.addColorStop(0, '#58666b00');
      for (let i = roadSamples.length - 2; i >= 0; i--) {
        const depth = roadSamples[i];
        const position = dayOfDepth(depth) + camera / segmentLength;
        const boundary = Math.round(position);
        const before = weather[clamp(boundary - 1, 0, weather.length - 1)], after = weather[clamp(boundary, 0, weather.length - 1)];
        const edge = smooth(clamp((position - boundary + .1) / .2, 0, 1));
        // Every day keeps its own value across its whole sector and only changes at the divider.
        const blendDay = key => key === 'temperature'
          ? (weather.length ? forecastWind(position - .5, key) : NaN)
          : mix(before?.[key] ?? air[key] ?? 0, after?.[key] ?? air[key] ?? 0, edge);
        const snow = blendDay('snow');
        const wet = blendDay('wet') * (1 - snow);
        const fog = fogAt(depth, position);
        const dark = air.dark * .72;
        const lit = blend(blend([58, 66, 75], [37, 60, 74], wet * .6), [240, 245, 249], snow);
        const haze = clamp(depth / 42, 0, 1) * .3;
        const fogColor = [206, 214, 219];
        const finish = base => blend(blend(blend(base, [28, 38, 51], dark), [126, 143, 138], haze), fogColor, fog * (.3 + .55 * clamp(depth / 18, 0, 1)));
        const y = project(depth, 0)[1];
        const stop = clamp((y - horizon) / (height - horizon), 0, 1);
        surface.addColorStop(stop, rgb(finish(lit), opacityAt(y)));
        if (cleared && depth < 8) {
          const asphaltColor = blend(blend([58, 66, 75], [28, 38, 51], dark), [126, 143, 138], haze);
          cleared.addColorStop(stop, rgb(asphaltColor));
        }
        curb.addColorStop(stop, rgb(finish(heatColor(blendDay('temperature'))), opacityAt(y)));
      }
      polygon(ribbon(0, Infinity, 0, 1), surface);
      for (const side of [-1.045, 1.045]) polygon(ribbon(0, Infinity, side, .045), curb);
      if (wipe) polygon(wipe.points, cleared);

      ctx.save();
      path(ribbon(0, 14, 0, 1));
      ctx.clip();
      ctx.fillStyle = asphalt;
      ctx.fillRect(0, 0, width, height);
      ctx.restore();

      const laneInk = gradient(project(16, 0)[1], height, [
        [0, '#dedbce00'], [.22, '#eae2c454'], [.49, '#fff3d4d8'], [1, '#f5e5c7']
      ]);
      for (const side of [-.923, .923]) polygon(ribbon(0, 16, side, .013), laneInk);
      for (let at = Math.floor(camera / .54) * .54; at < camera + 16; at += .54) {
        const z = at - camera;
        if (z + .235 < 0 || z + .235 > 16) continue;
        polygon(ribbon(Math.max(0, z), z + .235, 0, .014), laneInk);
      }

      // The date is painted on the asphalt in each day's sector: the day number in the left lane, the short weekday in the right one.
      const markingFont = getComputedStyle(canvas).fontFamily;
      const pixelRatio = ctx.getTransform().d || 1;
      const nearest = Math.round(target / segmentLength);
      for (let index = 0; index < days.length; index++) {
        const label = days[index].label;
        if (!label || ((inspected || (holding && details)) && index === nearest)) continue;
        const middle = depthOfDay(index + .5 - camera / segmentLength);
        if (!(middle > .25 && middle < 80)) continue;
        const [, baseY, scale] = project(middle, 0);
        const half = project(middle, 1)[0] - project(middle, 0)[0];
        const along = (baseY - project(middle + .05, 0)[1]) / .05;
        const sectorTop = project(depthOfDay(index + 1 - camera / segmentLength), 0)[1];
        const sectorBottom = project(Math.max(0, depthOfDay(index - camera / segmentLength)), 0)[1];
        const alpha = opacityAt(baseY) * (1 - (weather[index]?.fog || 0) * .45);
        if (alpha < .03 || half < 4) continue;
        const ink = blend([245, 232, 204], [62, 72, 88], clamp(weather[index]?.snow ?? 0, 0, 1));
        const fu = half * .5;
        const flat = clamp(along, fu * .5, fu) / fu;
        for (const [side, value, cap] of [[-.46, label.day, .34], [.46, label.range, .2]]) {
          if (!value) continue;
          const paint = markingTexture(value, ink);
          // Size at the sector's centre: it fits the lane's width and stays well inside its own sector.
          const fit = Math.min(
            cap * half,
            .62 * half * 100 / paint.width,
            (sectorBottom - sectorTop) * .42 / flat / .72
          ) / 100;
          // The paint lies on the ground, so every row of the lettering is scaled to the width of the road at its own distance:
          // the letters narrow toward the horizon exactly like the lane lines do.
          const lateral = paint.width * fit / half;
          const span = paint.height * fit * flat / along;
          const near = middle - span / 2, far = middle + span / 2;
          if (near <= 0) continue;
          const rows = Math.max(2, Math.ceil((project(near, 0)[1] - project(far, 0)[1]) * pixelRatio));
          // Rows overlap slightly to leave no seams, so they are laid at full strength on a scratch layer
          // and the whole lettering is put on the road once, at the paint's own opacity.
          const edges = [near, far].flatMap(z => [project(z, side - lateral / 2)[0], project(z, side + lateral / 2)[0]]);
          const bx = Math.floor(Math.min(...edges)) - 2, bw = Math.ceil(Math.max(...edges)) + 3 - bx;
          const by = Math.floor(project(far, 0)[1]) - 1, bh = Math.ceil(project(near, 0)[1]) + 2 - by;
          if (bw < 2 || bh < 2) continue;
          scratch.width = Math.ceil(bw * pixelRatio);
          scratch.height = Math.ceil(bh * pixelRatio);
          const layer = scratch.getContext('2d');
          layer.setTransform(pixelRatio, 0, 0, pixelRatio, -bx * pixelRatio, -by * pixelRatio);
          layer.imageSmoothingQuality = 'high';
          for (let r = 0; r < rows; r++) {
            const z0 = mix(far, near, r / rows), z1 = mix(far, near, (r + 1) / rows);
            const y0 = project(z0, 0)[1], y1 = project(z1, 0)[1];
            const left = project((z0 + z1) / 2, side - lateral / 2)[0], right = project((z0 + z1) / 2, side + lateral / 2)[0];
            layer.drawImage(paint, 0, paint.height * r / rows, paint.width, Math.max(1, paint.height / rows),
              left, y0, right - left, y1 - y0 + .6 / pixelRatio);
          }
          ctx.save();
          ctx.globalAlpha = .8 * alpha;
          ctx.drawImage(scratch, bx, by, bw, bh);
          ctx.restore();
        }
      }

      const pixelScale = ctx.getTransform().d;
      for (let i = 0; i < segments.length; i++) {
        const button = segments[i];
        if (button.hidden) continue;
        const index = Number(button.dataset.day);
        const start = Math.max(0, depthOfDay(index - camera / segmentLength));
        const end = Math.max(.002, depthOfDay(index + 1 - camera / segmentLength));
        const points = ribbon(start, end, 0, 1);
        const x = Math.min(...points.map(point => point[0]));
        const y = Math.min(...points.map(point => point[1]));
        const w = Math.max(...points.map(point => point[0])) - x;
        const h = Math.max(...points.map(point => point[1])) - y;
        const shape = points.map(([px, py]) => `${Math.round(px - x)}px ${Math.round(py - y)}px`).join(',');
        const bounds = `left:${Math.round(x)}px;top:${Math.round(y)}px;width:${Math.ceil(w)}px;height:${Math.ceil(h)}px;clip-path:polygon(${shape})`;
        if (button.dataset.bounds !== bounds) {
          button.style.cssText = bounds;
          button.dataset.bounds = bounds;
        }
        if (i && start > 0) {
          const [left, y, depth] = project(start, -.91);
          const [right] = project(start, .91);
          // Keep the divider on one device-pixel row as the camera moves.
          ctx.fillStyle = rgb([243, 232, 206], .19 * smooth(depth * 4));
          ctx.fillRect(left, Math.floor(y * pixelScale) / pixelScale, right - left, 1 / pixelScale);
        }
        const forecastWet = (weather[index]?.wet || 0) * (1 - (weather[index]?.snow || 0));
        // The stretch you stand on shows only what falls at the chosen hour, the same as the scenery beside it;
        // the days ahead show the worst of their forecast.
        const wet = i === 0 ? (air.rain || 0) * (1 - (weather[index]?.snow || 0)) : forecastWet;
        if (wet < .02) continue;
        for (let j = 0; j < 19; j++) {
          const seed = index * 83 + j * 2;
          const depth = mix(start, end, .08 + random(seed) * .84);
          const side = (random(seed + 1) - .5) * 1.63;
          if (wipe && depth >= wipe.near && depth <= wipe.far) continue;
          const [px, py, p] = project(depth, side);
          const phase = wrap(time * (1.1 + random(seed + 9)) + random(seed + 2), 1);
          const r = (2 + phase * 7) * p;
          ctx.strokeStyle = `rgba(206,232,248,${(1 - phase) * wet * .78})`;
          ctx.lineWidth = Math.max(.65, p);
          ctx.beginPath();
          ctx.ellipse(px, py, r, r * .26, 0, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
      if (inspected || (holding && details)) {
        drawDetails(project);
      }
    }

    function sweepSpray(project, wipe, time) {
      if (!wipe || wipe.progress >= 1) return;
      // The leading edge rolls the snow or water out to both sides of the clear track.
      const ridge = wipe.near - .035 * Math.sin(wipe.progress * Math.PI);
      polygon([
        project(wipe.near, -.91), project(wipe.near, .91),
        project(ridge, .91), project(ridge - .025, 0), project(ridge, -.91)
      ], rgb(wipeSnow ? [214, 231, 242] : [160, 195, 216], (wipeSnow ? .7 : .36) * (1 - air.dark * .55)));
      for (let i = 0; i < 28; i++) {
        const phase = wrap(time * 4 + random(i + 51000), 1);
        const side = (i % 2 ? -1 : 1) * (random(i + 52000) * .86 + phase * .24);
        const [x, y, p] = project(wipe.near, side);
        const size = p * (1.2 + random(i + 53000) * (wipeSnow ? 4.5 : 2.4));
        const lift = Math.sin(phase * Math.PI) * p * (7 + random(i + 54000) * 21);
        oval(x, y - lift, size, size * .72,
          rgb(wipeSnow ? [233, 241, 247] : [183, 217, 231], (1 - phase) * .78));
      }
    }

    const flagStops = [
      [0, [74, 163, 223]], [4, [98, 196, 188]], [7, [245, 215, 70]],
      [11, [240, 140, 45]], [15, [226, 62, 48]], [21, [168, 58, 170]]
    ];
    function flagColor(speed) {
      const value = clamp(speed, 0, 21);
      for (let i = 1; i < flagStops.length; i++) {
        if (value <= flagStops[i][0]) {
          const [a, ca] = flagStops[i - 1], [b, cb] = flagStops[i];
          return blend(ca, cb, (value - a) / (b - a));
        }
      }
      return flagStops[flagStops.length - 1][1];
    }

    function drawFlag(project, side, index, time) {
      const at = (index + .5) * segmentLength;
      const z = depthOfDay(index + .5 - camera / segmentLength);
      const [x, y, p] = project(z, side);
      const post = height * .165 * p;
      if (post < 1.4 || x < -60 || x > width + 60) return;
      const selected = Math.round(target / segmentLength) === index;
      const day = selected ? air : weather[index];
      const cross = day?.wind ?? 0;
      // Gusts, when the forecast has them, set the flag; otherwise the steady wind does.
      const gustSpeed = (day?.speed ?? 0) + (day?.gust ?? 0);
      const speed = Math.max(Math.abs(cross), day?.gust > 0 ? gustSpeed : day?.speed ?? 0);
      const strength = smooth(speed / 12);
      // Calm air lets the flag hang; by about 8 m/s it stands out almost flat.
      const lift = speed < .3 ? .03 : .06 + .94 * smooth(speed / 8);
      const lean = speed > .1 ? cross / speed : 0;
      const fog = fogAt(z, at / segmentLength);
      const light = 1 - air.dark * .5 - air.cloud * .12;
      const top = y - post;
      const reach = Math.max(post * .8, 16);
      flagHits.push([x - reach, top - 6, x + reach, y + 6]);
      ctx.globalAlpha = 1 - fog * .7;
      ctx.strokeStyle = rgb([235, 232, 220].map(v => v * light));
      ctx.lineWidth = Math.max(1.2, post * .035);
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x, top);
      ctx.stroke();
      const length = post * (.4 + .5 * lift);
      const thickness = post * .22;
      const phase = index * 1.7 + side;
      const gustiness = 1 + .25 * strength * Math.sin(time * 1.3 + phase);
      const upper = [], lower = [];
      for (let i = 0; i <= 10; i++) {
        const s = i / 10;
        const wave = Math.sin(time * (2.2 + speed * .75) - s * (3.2 + speed * .22) + phase)
          * thickness * (.06 + .8 * strength) * gustiness * s;
        // When the wind runs along the road the flag points at or away from the viewer, so it also swings gently from side to side.
        const swing = Math.sin(time * (1.7 + speed * .3) - s * 2.4 + phase) * (.12 + .3 * strength) * (1 - Math.abs(lean));
        const px = x + lean * length * s * (.1 + .9 * lift) + (lean ? 0 : s * length * .1) + swing * length * s * (.4 + .6 * lift);
        const py = top + length * s * (1 - lift) * .95 + wave;
        const taper = thickness * (1 - s * .4);
        upper.push([px, py]);
        lower.push([px, py + taper]);
      }
      path([...upper, ...lower.reverse()]);
      ctx.fillStyle = rgb(flagColor(speed).map(v => v * light));
      ctx.fill();
      ctx.globalAlpha = 1;
    }

    // The town sign at the start of the road, on the right: white board, black border, the name in large letters
    // (with the Latin spelling underneath where the local name is not in Latin letters), as when driving into a town.
    function signPicture(family) {
      const picture = document.createElement('canvas');
      picture.width = 640;
      picture.height = signNames.sub ? 250 : 200;
      const paint = picture.getContext('2d');
      const W = picture.width, H = picture.height;
      const board = paint.createLinearGradient(0, 0, 0, H);
      board.addColorStop(0, '#ffffff');
      board.addColorStop(1, '#e4e9ee');
      paint.fillStyle = board;
      paint.beginPath();
      paint.roundRect(0, 0, W, H, 22);
      paint.fill();
      paint.strokeStyle = '#14181d';
      paint.lineWidth = 12;
      paint.beginPath();
      paint.roundRect(14, 14, W - 28, H - 28, 12);
      paint.stroke();
      paint.fillStyle = '#14181d';
      paint.textAlign = 'center';
      paint.textBaseline = 'middle';
      const fit = (text, size, weight) => {
        paint.font = `${weight} ${size}px ${family}`;
        const width = paint.measureText(text).width;
        return width > W - 90 ? size * (W - 90) / width : size;
      };
      const main = signNames.main;
      if (signNames.sub) {
        const mainSize = fit(main, 118, 700), subSize = Math.min(mainSize * .56, fit(signNames.sub, 64, 600));
        paint.font = `700 ${mainSize}px ${family}`;
        paint.fillText(main, W / 2, H * .38);
        paint.font = `600 ${subSize}px ${family}`;
        paint.fillText(signNames.sub, W / 2, H * .75);
      } else {
        paint.font = `700 ${fit(main, 124, 700)}px ${family}`;
        paint.fillText(main, W / 2, H / 2 + 4);
      }
      return picture;
    }

    // The sign keeps its full size and stands farther back along the road, at the nearest spot where the whole board
    // fits between the verge and the frame in the starting view.
    function prepareSign(project) {
      if (!signNames?.main) return null;
      const family = getComputedStyle(canvas).fontFamily;
      if (!signShade || signShade.key !== `${signNames.main}|${signNames.sub}|${family}`) {
        const sprite = signPicture(family);
        signShade = {key: `${signNames.main}|${signNames.sub}|${family}`, sprite, shade: shadedSprite(sprite, 400)};
      }
      if (signShade.side === undefined || signShade.width !== width || signShade.height !== height) {
        const ratio = signShade.sprite.width / signShade.sprite.height * .93;
        let found = null;
        for (let u = .72; u <= 3; u += .04) {
          const restZ = depthOfDay(u);
          const [centre] = project(restZ, 0), [edge, , rp] = project(restZ, 1.14);
          const nominal = height * .165 * rp * .78 * ratio;
          found = {u, side: (edge + nominal / 2 + 6 - centre) / (edge - centre) * 1.14};
          if (edge + nominal + 6 + 8 <= width) break;
        }
        Object.assign(signShade, found, {width, height, ratio: signShade.sprite.width / signShade.sprite.height * .93});
      }
      return signShade;
    }

    function drawSign(project) {
      if (!prepareSign(project)) return;
      const ratio = signShade.ratio;
      const z = depthOfDay(signShade.u - camera / segmentLength);
      if (z < .1) return;
      const [x, y, p] = project(z, signShade.side);
      const unit = height * .165 * p;
      if (unit < 3) return;
      const sprite = signShade.shade(1 - air.dark * .54 - air.cloud * .17);
      const boardHeight = unit * .78, boardWidth = boardHeight * ratio;
      if (x - boardWidth / 2 > width + 20) return;
      const boardBottom = y - unit * 1.05, boardTop = boardBottom - boardHeight;
      ctx.globalAlpha = 1 - fogAt(z, signShade.u) * .7;
      oval(x, y + p, boardWidth * .42, unit * .05, rgb([20, 32, 37], .24 - air.cover * .09));
      // Two steel posts, lit on one side.
      const postWidth = Math.max(1.4, unit * .045);
      const light = 1 - air.dark * .5 - air.cloud * .12;
      for (const dx of [-.3, .3]) {
        ctx.fillStyle = rgb([128, 136, 146].map(v => v * light));
        ctx.fillRect(x + dx * boardWidth - postWidth / 2, boardBottom - boardHeight * .12, postWidth, y - boardBottom + boardHeight * .12);
        ctx.fillStyle = rgb([196, 203, 212].map(v => v * light));
        ctx.fillRect(x + dx * boardWidth - postWidth / 2, boardBottom - boardHeight * .12, postWidth * .38, y - boardBottom + boardHeight * .12);
      }
      // It faces the oncoming road, so it is turned slightly toward the middle.
      ctx.save();
      ctx.translate(x, boardTop + boardHeight / 2);
      ctx.transform(1, -.045, 0, 1, 0, 0);
      ctx.drawImage(sprite, -boardWidth / 2, -boardHeight / 2, boardWidth, boardHeight);
      ctx.restore();
      signHit = [x - boardWidth / 2, boardTop, x + boardWidth / 2, boardBottom];
      ctx.globalAlpha = 1;
    }

    function drawTrees(project, time) {
      flagHits = [];
      signHit = null;
      const winter = season === seasons[0];
      if (winter && !winterTrees) winterTrees = [0, 1, 2].map(bareTree);
      const brightness = 1 - air.dark * .54 - air.cloud * .17;
      const leafy = !winter && oak.naturalWidth ? shadeOak[seasons.indexOf(season)](brightness) : null;
      const snowyLeaves = leafy && air.cover > .04 ? snowOnLeaves() : null;
      const items = [];
      for (let i = 0; i < trees.length; i++) {
        const z = depthOfDay(trees[i].at / segmentLength - camera / segmentLength);
        if (z >= .36 && z <= 40) items.push([z, i]);
      }
      for (let day = 0; day < weather.length; day++) {
        const z = depthOfDay(day + .5 - camera / segmentLength);
        if (z >= .1 && z <= 48) items.push([z, -1, day]);
      }
      if (prepareSign(project)) {
        const signZ = depthOfDay(signShade.u - camera / segmentLength);
        if (signZ >= .1 && signZ <= 48) items.push([signZ, -2]);
      }
      items.sort((a, b) => b[0] - a[0]);
      for (const [z, i, day] of items) {
        if (i === -2) {
          drawSign(project);
          continue;
        }
        if (i < 0) {
          drawFlag(project, -1.14, day, time);
          drawFlag(project, 1.14, day, time);
          continue;
        }
        const tree = trees[i];
        ctx.globalAlpha = 1 - fogAt(z, tree.at / segmentLength) * .85;
        const [x, y, p] = project(z, tree.side);
        const size = height * .45 * p * tree.size;
        if (x + size < 0 || x - size > width) continue;
        const wind = windAt((tree.at / segmentLength), z);
        const gust = Math.sin(time * (1.2 + Math.abs(wind) * .14) + tree.phase);
        const bend = clamp(wind * .012 + gust * (.008 + Math.abs(wind) * .005 + air.gust * .006), -.34, .34);
        oval(x, y + p, size * .29, size * .043, rgb([20, 32, 37], .22 - air.cover * .09));
        const bare = winter ? winterTrees[i % winterTrees.length] : null;
        const sprite = bare ? bare.wood(brightness) : leafy;
        const snow = bare ? bare.snow : snowyLeaves;
        if (sprite) {
          const spriteWidth = size * sprite.width / sprite.height * (.8 + random(i + 191) * .33);
          ctx.save();
          ctx.translate(x, y);
          ctx.transform((i % 3 === 0 ? -1 : 1), 0, -bend * (winter ? .48 : 1), 1, 0, 0);
          ctx.drawImage(sprite, -spriteWidth / 2, -size, spriteWidth, size);
          if (snow && air.cover > .04) {
            ctx.globalAlpha *= air.cover * (1 - air.dark * .5);
            ctx.drawImage(snow, -spriteWidth / 2, -size, spriteWidth, size);
          }
          ctx.restore();
        } else {
          const top = x + size * bend;
          polygon([[x - size * .018, y], [x + size * .025, y], [top, y - size * .75]], '#504333');
          const tones = ['#243818','#40562b','#627844','#758752'];
          for (let j = 0; j < 28; j++) {
            const u = random(i * 83 + j * 4);
            const v = random(i * 31 + j * 17);
            const k = .08 + random(j + 603) * .115;
            oval(top + (u - .5) * size * .60, y - size * (.55 + v * .32), k * size, k * size, tones[j % 4]);
          }
        }
      }
      ctx.globalAlpha = 1;
    }

    function precipitation(time) {
      const rainCount = Math.round(air.rain * 165);
      const snowCount = Math.round(air.snow * 190);
      for (let i = 0; i < rainCount + snowCount; i++) {
        const flake = i >= rainCount;
        const p = .35 + random(i + 18) * .65;
        const speed = (flake ? 48 : 410) * p;
        const drift = air.wind * p * (flake ? 8 : 13);
        const x = wrap(random(i + 89) * width + time * drift, width);
        const y = wrap(random(i + 919) * height + time * speed, height);
        if (flake) {
          oval(x + Math.sin(time * 1.3 + i) * 6 * p, y, p * 3.4, p * 3.2, '#f4faffe6');
        } else {
          ctx.strokeStyle = 'rgba(217,235,247,.46)';
          ctx.lineWidth = .55 + p * .55;
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(x + drift * .052, y + speed * .052);
          ctx.stroke();
        }
      }
      if (!reduced.matches && air.thunder > .5 && time % 14 < .07) {
        ctx.fillStyle = 'rgba(209,226,255,.21)';
        ctx.fillRect(0, 0, width, height);
      }
    }

    function draw(time, delta) {
      const easing = reduced.matches ? 1 : 1 - Math.exp(-delta * 5.7);
      camera = mix(camera, target, easing);
      for (const key of Object.keys(air)) air[key] = mix(air[key], destination[key], easing);
      if (!reduced.matches) cloudOffset += delta * (air.wind * 2.7 + 1.3);
      cloudFade = Math.min(1, cloudFade + delta * 1.6);
      const horizon = height * .495;
      const project = (z, side) => groundPoint(z, side, horizon, time);
      const wipe = readingWipe(project, horizon, time);
      drawLandscape(horizon, project, time);
      drawClouds(horizon);
      roadway(project, time, wipe);
      drawTrees(project, time);
      ctx.save();
      if (wipe) {
        path(wipe.points);
        ctx.rect(0, 0, width, height);
        ctx.clip('evenodd');
      }
      const haze = Math.max(air.fog, fogAt(9, camera / segmentLength + dayOfDepth(9)) * .7);
      if (haze > .02) {
        ctx.fillStyle = gradient(height * .23, height, [
          [0, 'transparent'], [.32, `rgba(218,227,233,${haze * .83})`], [1, 'transparent']
        ]);
        ctx.fillRect(0, height * .23, width, height * .77);
      }
      precipitation(time);
      ctx.restore();
      sweepSpray(project, wipe, time);
    }

    let elapsed = 0;
    function tick(now) {
      frame = requestAnimationFrame(tick);
      if (!visible || !width || !height || (reduced.matches && !dirty) || (last != null && now - last < 27)) return;
      const delta = last == null ? .016 : Math.min(.06, (now - last) / 1000);
      last = now;
      if (!reduced.matches) elapsed += delta;
      draw(elapsed, delta);
      dirty = false;
    }
    resize();
    frame = requestAnimationFrame(tick);
    // The road is wiped clean only while rain or snow is really falling at the opened hour, by itself or by a held click.
    // The road shows the worst of its day, so a day whose road is white or wet is wiped even when the opened hour itself is dry.
    function wipeReadings() {
      if (!details || wipeStart !== null) return;
      const today = weather[openDay];
      wipeSnow = destination.snow > .02 || (today?.snow ?? 0) > .02;
      if (!wipeSnow && destination.rain <= .02 && (today?.wet ?? 0) <= .02) return;
      wipeStart = elapsed;
      dirty = true;
    }

    return {
      flagAt(clientX, clientY) {
        const box = canvas.getBoundingClientRect();
        const x = clientX - box.left, y = clientY - box.top;
        return flagHits.some(([left, top, right, bottom]) => x >= left && x <= right && y >= top && y <= bottom);
      },
      signAt(clientX, clientY) {
        if (!signHit) return false;
        const box = canvas.getBoundingClientRect();
        const x = clientX - box.left, y = clientY - box.top;
        return x >= signHit[0] - 4 && x <= signHit[2] + 4 && y >= signHit[1] - 4 && y <= signHit[3] + 4;
      },
      skyAt(clientX, clientY) {
        const box = canvas.getBoundingClientRect();
        return clientY - box.top < height * .495 - 4 && clientX >= box.left && clientX <= box.right;
      },
      setPlace(main, sub = '') {
        signNames = {main, sub};
        dirty = true;
      },
      setDetails(next, hold = false) {
        details = next;
        holding = hold;
        dirty = true;
      },
      clearReadings() { wipeReadings(); },
      set(nextDays, day, point, jump = false, details = false, latitude = 0) {
        const hourChanged = activePoint !== undefined && activePoint?.time !== point?.time;
        if (days !== nextDays || activePoint !== point) {
          activePoint = point;
          wipeStart = null;
        }
        if (days !== nextDays) {
          days = nextDays;
          weather = days.map(({sample, points}) => ({
            wind: crosswind(sample),
            speed: sample.wind ?? 0,
            // The strongest gust of the whole day, so a windy day ahead shows on its flag even when the midday sample is calm.
            gust: Math.max(0, Math.max(...points.map(point => point.gust ?? point.wind ?? 0)) - (sample.wind ?? 0)),
            temperature: sample.temperature,
            wet: Math.max(...points.map(moisture)),
            now: moisture(points[0]),
            fog: points.filter(point => condition(point) === 'fog').length / points.length,
            snow: snowCover(points)
          }));
        }
        dirty = true;
        const opening = details && (!inspected || Math.round(target / segmentLength) !== day);
        inspected = details;
        target = day * segmentLength;
        openDay = day;
        if (jump) camera = target;
        destination = atmosphere(point);
        // Going to a day with rain, snow or fog clears the road by itself.
        // Moving to another hour of the opened day clears the road too, when rain or snow falls at that hour.
        if ((opening || hourChanged) && !jump) wipeReadings();
        const seed = Math.floor((point?.time ?? 0) / 86400) % 997;
        if (seed !== cloudSeed) {
          cloudBefore = cloudSeed;
          cloudSeed = seed;
          cloudFade = reduced.matches ? 1 : 0;
        }
        const date = days[day]?.date;
        if (date) {
          const month = (Number(date.slice(5, 7)) - 1 + (latitude < 0 ? 6 : 0)) % 12;
          const index = Math.floor((month + 1) / 3) % 4;
          season = seasons[index];
          const springProgress = (month - 2 + (Number(date.slice(8, 10)) - 1) / 31) / 3;
          grassHeight = index === 1 ? mix(.72, season.grassHeight, clamp(springProgress, 0, 1)) : season.grassHeight;
          if ((point?.temperature ?? Infinity) < 3) {
            destination.cover = Math.max(destination.cover, (weather[day]?.snow ?? 0) * .75);
          }
        }
      },
      destroy() {
        cancelAnimationFrame(frame);
        observer.disconnect();
        visibility.disconnect();
        cloudCanvas.remove();
      }
    };
  }
  window.WeatherScene = {create, condition, icon};
})();
