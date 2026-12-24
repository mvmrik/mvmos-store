// mvmAI public chat page.
(function () {
  if (window.MvmaiWidget) return;

  var API = '/pub/mvmai';

  function t(key, vars) {
    var s = (window.t || function (k) { return k; })(key);
    if (vars) {
      for (var k in vars) s = s.replace('{' + k + '}', vars[k]);
    }
    return s;
  }

  // The language the page is shown in, which mvmAI answers and writes in.
  function uiLang() {
    return (window.mvmOS && window.mvmOS.lang) || null;
  }

  // An app's name in the user's language (the manifest's name_i18n).
  function appName(app) {
    return window.mvmOS && window.mvmOS.appName ? window.mvmOS.appName(app) : app.name;
  }

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (char) {
      return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char];
    });
  }

  function highlightedCode(value, language) {
    var lang = String(language || 'text').toLowerCase();
    var code = String(value == null ? '' : value);
    if (lang === 'diff' || lang === 'patch') return code.split('\n').map(function (line) {
      var cls = line.startsWith('@@') ? 'hunk' : line.startsWith('+') && !line.startsWith('+++') ? 'add' : line.startsWith('-') && !line.startsWith('---') ? 'del' : '';
      return '<span class="mvmai-diff-' + cls + '">' + esc(line) + '</span>';
    }).join('\n');
    if (!/^(js|javascript|jsx|ts|typescript|tsx|json|py|python|bash|sh|shell|sql|css|html|xml|php|c|cpp|java|go|rust|rb|ruby|yaml|yml)$/.test(lang)) return esc(code);
    var token = /("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\/\/[^\n]*|\/\*[\s\S]*?\*\/|#[^\n]*|\b(?:const|let|var|function|return|if|else|for|while|class|new|await|async|import|export|from|def|print|try|except|raise|with|as|pass|in|is|not|and|or|None|True|False|true|false|null|undefined|SELECT|FROM|WHERE|INSERT|UPDATE|DELETE|CREATE|TABLE|echo|fi|then|do|done|sudo)\b|\b\d+(?:\.\d+)?\b)/g;
    var result = '', cursor = 0, match;
    while ((match = token.exec(code))) {
      result += esc(code.slice(cursor, match.index));
      var text = match[0], cls = /^['"`]/.test(text) ? 'string' : /^(\/\/|\/\*|#)/.test(text) ? 'comment' : /^\d/.test(text) ? 'number' : 'keyword';
      result += '<span class="mvmai-code-' + cls + '">' + esc(text) + '</span>'; cursor = token.lastIndex;
    }
    return result + esc(code.slice(cursor));
  }

  function codeBlock(code, language) {
    return '<pre class="mvmai-code-block"><code>' + highlightedCode(code, language) + '</code></pre>';
  }

  function nl2br(value) {
    var source = String(value == null ? '' : value), pattern = /```([\w+-]*)[^\S\n]*\n([\s\S]*?)(?:```|$)/g;
    var result = '', cursor = 0, match;
    while ((match = pattern.exec(source))) {
      result += esc(source.slice(cursor, match.index)).replace(/\n/g, '<br>');
      result += codeBlock(match[2], match[1]); cursor = pattern.lastIndex;
    }
    return result + esc(source.slice(cursor)).replace(/\n/g, '<br>');
  }

  // Markdown for assistant answers: everything is escaped first, only the
  // tags below are ever produced, and links are limited to http(s).
  function mdInline(src) {
    var hold = [];
    function keep(html) { hold.push(html); return '\u0000' + (hold.length - 1) + '\u0000'; }
    var s = String(src == null ? '' : src);
    s = s.replace(/`([^`\n]+)`/g, function (a, c) { return keep('<code class="mvmai-md-code">' + esc(c) + '</code>'); });
    s = s.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, function (a, t, u) {
      return keep('<a href="' + esc(u) + '" target="_blank" rel="noopener noreferrer">' + mdInline(t) + '</a>');
    });
    s = s.replace(/(^|[\s(])(https?:\/\/[^\s<]*[^\s<.,;:!?)\]])/g, function (a, pre, u) {
      return pre + keep('<a href="' + esc(u) + '" target="_blank" rel="noopener noreferrer">' + esc(u) + '</a>');
    });
    s = esc(s);
    s = s.replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|\W)__(?=\S)([\s\S]*?\S)__(?=\W|$)/g, '$1<strong>$2</strong>')
      .replace(/~~(?=\S)([\s\S]*?\S)~~/g, '<del>$1</del>')
      .replace(/(^|[^*\w])\*(?=[^\s*])([^*\n]*?[^\s*])\*(?![*\w])/g, '$1<em>$2</em>')
      .replace(/(^|[^_\w])_(?=[^\s_])([^_\n]*?[^\s_])_(?![_\w])/g, '$1<em>$2</em>');
    for (var n = 0; n < 4 && s.indexOf('\u0000') >= 0; n++) {
      s = s.replace(/\u0000(\d+)\u0000/g, function (a, k) { return hold[+k]; });
    }
    return s;
  }

  function mdCells(line) {
    var row = line.trim().replace(/\\\|/g, '\u0001');
    if (row.charAt(0) === '|') row = row.slice(1);
    if (row.charAt(row.length - 1) === '|') row = row.slice(0, -1);
    return row.split('|').map(function (c) { return c.replace(/\u0001/g, '|').trim(); });
  }

  function mdBlocks(text) {
    var lines = String(text).replace(/\r/g, '').split('\n'), out = '', i = 0, para = [], m;
    var LIST = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
    var SEP = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
    function flush() {
      if (para.length) { out += '<p>' + para.map(mdInline).join('<br>') + '</p>'; para = []; }
    }
    while (i < lines.length) {
      var line = lines[i];
      if (!line.trim()) { flush(); i++; continue; }
      if ((m = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line))) {
        flush();
        var level = Math.min(m[1].length + 2, 6);
        out += '<h' + level + ' class="mvmai-md-h">' + mdInline(m[2]) + '</h' + level + '>'; i++; continue;
      }
      if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) { flush(); out += '<hr>'; i++; continue; }
      if (line.indexOf('|') >= 0 && i + 1 < lines.length && lines[i + 1].indexOf('|') >= 0 && SEP.test(lines[i + 1])) {
        flush();
        var head = mdCells(line), align = mdCells(lines[i + 1]).map(function (c) {
          return /^:-+:$/.test(c) ? 'center' : /-:$/.test(c) ? 'right' : /^:-/.test(c) ? 'left' : '';
        });
        var cell = function (tag, value, k) {
          return '<' + tag + (align[k] ? ' style="text-align:' + align[k] + '"' : '') + '>' + mdInline(value) + '</' + tag + '>';
        };
        out += '<div class="mvmai-md-table-wrap"><table class="mvmai-md-table"><thead><tr>' +
          head.map(function (c, k) { return cell('th', c, k); }).join('') + '</tr></thead><tbody>';
        i += 2;
        while (i < lines.length && lines[i].trim() && lines[i].indexOf('|') >= 0) {
          var cells = mdCells(lines[i]);
          out += '<tr>' + head.map(function (c, k) { return cell('td', cells[k] || '', k); }).join('') + '</tr>';
          i++;
        }
        out += '</tbody></table></div>';
        continue;
      }
      if (/^\s{0,3}>/.test(line)) {
        flush();
        var quote = [];
        while (i < lines.length && /^\s{0,3}>/.test(lines[i])) { quote.push(lines[i].replace(/^\s{0,3}>\s?/, '')); i++; }
        out += '<blockquote class="mvmai-md-quote">' + mdBlocks(quote.join('\n')) + '</blockquote>';
        continue;
      }
      if (LIST.test(line)) {
        flush();
        var stack = [];
        while (i < lines.length && (m = LIST.exec(lines[i]))) {
          var ind = m[1].replace(/\t/g, '    ').length, tag = /\d/.test(m[2]) ? 'ol' : 'ul';
          while (stack.length && ind < stack[stack.length - 1].ind) out += '</li></' + stack.pop().tag + '>';
          var top = stack[stack.length - 1];
          if (top && ind === top.ind && top.tag !== tag) { out += '</li></' + stack.pop().tag + '>'; top = null; }
          if (top && ind === top.ind) out += '</li><li>';
          else {
            var start = tag === 'ol' && parseInt(m[2], 10) !== 1 ? ' start="' + parseInt(m[2], 10) + '"' : '';
            out += '<' + tag + start + '><li>'; stack.push({ind: ind, tag: tag});
          }
          out += mdInline(m[3]); i++;
          while (i < lines.length && lines[i].trim() && !LIST.test(lines[i]) && /^\s+\S/.test(lines[i])) {
            out += '<br>' + mdInline(lines[i].trim()); i++;
          }
          if (i + 1 < lines.length && !lines[i].trim() && LIST.test(lines[i + 1])) i++;
        }
        while (stack.length) out += '</li></' + stack.pop().tag + '>';
        continue;
      }
      para.push(line); i++;
    }
    flush();
    return out;
  }

  // Charts: a ```chart block with JSON becomes an inline SVG drawn here
  // from numbers only; every text is escaped and nothing else is accepted.
  var CHART_COLORS = ['#4e9af1', '#f2a33a', '#47b881', '#e4572e', '#9b6bd6', '#2ec4c4', '#e0609b', '#9aa5b1'];

  function chartNum(value) {
    var n = Number(value);
    return isFinite(n) ? n : 0;
  }

  function chartFormat(value, unit) {
    var n = Math.abs(value) >= 100 ? Math.round(value * 10) / 10 : Math.round(value * 100) / 100;
    var text = n.toLocaleString(undefined, {maximumFractionDigits: 2});
    return unit ? text + (/^[%°]/.test(unit) ? '' : ' ') + unit : text;
  }

  function chartTicks(lo, hi) {
    if (hi === lo) { hi = lo + 1; }
    var raw = (hi - lo) / 5, mag = Math.pow(10, Math.floor(Math.log10(raw))), step = mag;
    [1, 2, 2.5, 5, 10].some(function (k) { step = k * mag; return raw <= step; });
    var start = Math.floor(lo / step) * step, end = Math.ceil(hi / step) * step, list = [];
    for (var v = start; v <= end + step / 1000 && list.length < 12; v += step) list.push(Math.round(v / step) * step);
    return list;
  }

  function chartSvg(spec) {
    if (!spec || typeof spec !== 'object') return null;
    var type = String(spec.type || 'bar').toLowerCase();
    if (['bar', 'hbar', 'line', 'area', 'pie', 'donut'].indexOf(type) < 0) return null;
    var labels = (Array.isArray(spec.labels) ? spec.labels : []).slice(0, 60).map(function (x) { return String(x); });
    var rawSeries = Array.isArray(spec.series) ? spec.series : [];
    if (!rawSeries.length && Array.isArray(spec.data)) rawSeries = [{name: spec.title || '', data: spec.data}];
    var series = rawSeries.slice(0, 8).map(function (x, i) {
      var data = Array.isArray(x && x.data) ? x.data : [];
      return {name: String((x && x.name) || ''), data: data.slice(0, 60).map(chartNum), color: CHART_COLORS[i % CHART_COLORS.length]};
    }).filter(function (x) { return x.data.length; });
    if (!series.length) return null;
    var count = Math.max.apply(null, series.map(function (x) { return x.data.length; }));
    if (labels.length < count) for (var li = labels.length; li < count; li++) labels.push(String(li + 1));
    var unit = String(spec.unit || '').slice(0, 12), title = String(spec.title || '').slice(0, 120), stacked = !!spec.stacked;
    var W = 640, H = 320, out = '', top = title ? 34 : 14;
    function text(x, y, value, anchor, extra) {
      return '<text x="' + x + '" y="' + y + '" font-size="11" fill="currentColor"' + (anchor ? ' text-anchor="' + anchor + '"' : '') + (extra || '') + '>' + esc(value) + '</text>';
    }
    function cut(value, max) { value = String(value); return value.length > max ? value.slice(0, max - 1) + '…' : value; }
    if (title) out += text(W / 2, 20, title, 'middle', ' font-weight="700" font-size="13"');
    var legend = series.length > 1 && type !== 'pie' && type !== 'donut';

    if (type === 'pie' || type === 'donut') {
      var data = series[0].data.map(function (v) { return Math.max(0, v); }), total = data.reduce(function (a, b) { return a + b; }, 0);
      if (!total) return null;
      var cx = 170, cy = top + (H - top) / 2, r = Math.min(120, (H - top) / 2 - 8), angle = -Math.PI / 2;
      data.forEach(function (v, i) {
        if (!v) return;
        var color = CHART_COLORS[i % CHART_COLORS.length], tip = labels[i] + ': ' + chartFormat(v, unit) + ' (' + Math.round(v / total * 1000) / 10 + '%)';
        if (v === total) out += '<circle cx="' + cx + '" cy="' + cy + '" r="' + r + '" fill="' + color + '"><title>' + esc(tip) + '</title></circle>';
        else {
          var next = angle + v / total * Math.PI * 2, large = next - angle > Math.PI ? 1 : 0;
          out += '<path d="M' + cx + ' ' + cy + ' L' + (cx + r * Math.cos(angle)).toFixed(2) + ' ' + (cy + r * Math.sin(angle)).toFixed(2) +
            ' A' + r + ' ' + r + ' 0 ' + large + ' 1 ' + (cx + r * Math.cos(next)).toFixed(2) + ' ' + (cy + r * Math.sin(next)).toFixed(2) +
            ' Z" fill="' + color + '" stroke="var(--pub-surface2,#313244)" stroke-width="1.5"><title>' + esc(tip) + '</title></path>';
          angle = next;
        }
      });
      if (type === 'donut') out += '<circle cx="' + cx + '" cy="' + cy + '" r="' + (r * 0.58).toFixed(1) + '" fill="var(--pub-surface2,#313244)"/>' +
        text(cx, cy + 4, chartFormat(total, unit), 'middle', ' font-weight="700" font-size="13"');
      var ly = Math.max(top + 6, cy - Math.min(data.length, 12) * 11);
      data.slice(0, 12).forEach(function (v, i) {
        out += '<rect x="330" y="' + (ly + i * 22 - 9) + '" width="12" height="12" rx="2" fill="' + CHART_COLORS[i % CHART_COLORS.length] + '"/>' +
          text(350, ly + i * 22 + 1, cut(labels[i], 22) + ' — ' + chartFormat(v, unit) + ' (' + Math.round(v / total * 1000) / 10 + '%)');
      });
      return svgWrap(out, W, H);
    }

    var bottomSpace = (type === 'hbar' ? 14 : (count > 8 ? 62 : 34)) + (legend ? 22 : 0);
    var longest = labels.reduce(function (m, x) { return Math.max(m, Math.min(x.length, 18)); }, 0);
    var left = type === 'hbar' ? Math.min(150, 14 + longest * 6.2) : 56, right = 16;
    var pw = W - left - right, ph = H - top - bottomSpace;
    var lo = 0, hi = 0;
    for (var k = 0; k < count; k++) {
      var pos = 0, neg = 0;
      series.forEach(function (x) {
        var v = x.data[k] || 0;
        if (stacked && (type === 'bar' || type === 'area')) { if (v >= 0) pos += v; else neg += v; }
        else { pos = Math.max(pos, v); neg = Math.min(neg, v); }
      });
      hi = Math.max(hi, pos); lo = Math.min(lo, neg);
    }
    if (type === 'line' && !stacked) {
      var all = [].concat.apply([], series.map(function (x) { return x.data; }));
      if (Math.min.apply(null, all) > 0 && Math.min.apply(null, all) > (Math.max.apply(null, all)) * 0.5) lo = Math.min.apply(null, all);
    }
    var ticks = chartTicks(lo, hi), min = ticks[0], max = ticks[ticks.length - 1] || 1;
    var horizontal = type === 'hbar';
    function pos2(v) { return horizontal ? left + pw * (v - min) / (max - min) : top + ph * (1 - (v - min) / (max - min)); }
    ticks.forEach(function (tv) {
      var p = pos2(tv);
      if (horizontal) out += '<line x1="' + p.toFixed(1) + '" y1="' + top + '" x2="' + p.toFixed(1) + '" y2="' + (top + ph) + '" stroke="currentColor" stroke-opacity=".15"/>' + text(p.toFixed(1), top + ph + 13, chartFormat(tv, ''), 'middle');
      else out += '<line x1="' + left + '" y1="' + p.toFixed(1) + '" x2="' + (W - right) + '" y2="' + p.toFixed(1) + '" stroke="currentColor" stroke-opacity=".15"/>' + text(left - 6, (p + 4).toFixed(1), chartFormat(tv, ''), 'end');
    });
    var band = (horizontal ? ph : pw) / count;
    labels.slice(0, count).forEach(function (label, i) {
      var c = (horizontal ? top : left) + band * (i + 0.5);
      if (horizontal) out += text(left - 6, (c + 4).toFixed(1), cut(label, 18), 'end');
      else if (count > 8) out += text(c.toFixed(1), top + ph + 14, cut(label, 14), 'end', ' transform="rotate(-35 ' + c.toFixed(1) + ' ' + (top + ph + 14) + ')"');
      else out += text(c.toFixed(1), top + ph + 16, cut(label, 16), 'middle');
    });
    var zero = pos2(0);
    if (type === 'bar' || horizontal) {
      var groupW = band * 0.72, barW = stacked ? groupW : groupW / series.length;
      for (var i = 0; i < count; i++) {
        var up = 0, down = 0;
        series.forEach(function (x, si) {
          var v = x.data[i] || 0, a = zero, b;
          if (stacked) { if (v >= 0) { a = pos2(up); up += v; b = pos2(up); } else { a = pos2(down); down += v; b = pos2(down); } }
          else b = pos2(v);
          var along = (horizontal ? top : left) + band * i + (band - groupW) / 2 + (stacked ? 0 : barW * si);
          var tip = (series.length > 1 ? x.name + ' · ' : '') + labels[i] + ': ' + chartFormat(v, unit);
          out += horizontal
            ? '<rect x="' + Math.min(a, b).toFixed(1) + '" y="' + along.toFixed(1) + '" width="' + Math.max(1, Math.abs(b - a)).toFixed(1) + '" height="' + (barW - 1).toFixed(1) + '" rx="2" fill="' + x.color + '"><title>' + esc(tip) + '</title></rect>'
            : '<rect x="' + along.toFixed(1) + '" y="' + Math.min(a, b).toFixed(1) + '" width="' + Math.max(1, barW - 1).toFixed(1) + '" height="' + Math.max(1, Math.abs(b - a)).toFixed(1) + '" rx="2" fill="' + x.color + '"><title>' + esc(tip) + '</title></rect>';
        });
      }
      out += horizontal ? '<line x1="' + zero.toFixed(1) + '" y1="' + top + '" x2="' + zero.toFixed(1) + '" y2="' + (top + ph) + '" stroke="currentColor" stroke-opacity=".5"/>'
        : '<line x1="' + left + '" y1="' + zero.toFixed(1) + '" x2="' + (W - right) + '" y2="' + zero.toFixed(1) + '" stroke="currentColor" stroke-opacity=".5"/>';
    } else {
      var base = new Array(count).fill(0);
      series.forEach(function (x) {
        var pts = [], lows = [];
        for (var j = 0; j < count; j++) {
          var v = x.data[j] || 0, px = left + band * (j + 0.5), start = stacked ? base[j] : 0;
          if (stacked) base[j] += v;
          pts.push([px, pos2(stacked ? base[j] : v)]); lows.push([px, pos2(type === 'area' ? start : 0)]);
        }
        var d = pts.map(function (q, j) { return (j ? 'L' : 'M') + q[0].toFixed(1) + ' ' + q[1].toFixed(1); }).join(' ');
        if (type === 'area') out += '<path d="' + d + ' ' + lows.reverse().map(function (q) { return 'L' + q[0].toFixed(1) + ' ' + q[1].toFixed(1); }).join(' ') + ' Z" fill="' + x.color + '" fill-opacity=".28"/>';
        out += '<path d="' + d + '" fill="none" stroke="' + x.color + '" stroke-width="2.2" stroke-linejoin="round"/>';
        pts.forEach(function (q, j) {
          if (count <= 40) out += '<circle cx="' + q[0].toFixed(1) + '" cy="' + q[1].toFixed(1) + '" r="3" fill="' + x.color + '"><title>' + esc((series.length > 1 ? x.name + ' · ' : '') + labels[j] + ': ' + chartFormat(x.data[j] || 0, unit)) + '</title></circle>';
        });
      });
      out += '<line x1="' + left + '" y1="' + (top + ph) + '" x2="' + (W - right) + '" y2="' + (top + ph) + '" stroke="currentColor" stroke-opacity=".5"/>';
    }
    if (legend) {
      var lx = left;
      series.forEach(function (x) {
        out += '<rect x="' + lx + '" y="' + (H - 14) + '" width="11" height="11" rx="2" fill="' + x.color + '"/>' + text(lx + 16, H - 4, cut(x.name || '—', 18));
        lx += 28 + Math.min(18, (x.name || '—').length) * 6.4;
      });
    }
    return svgWrap(out, W, H);
  }

  function svgWrap(inner, W, H) {
    return '<div class="mvmai-chart"><svg viewBox="0 0 ' + W + ' ' + H + '" role="img" xmlns="http://www.w3.org/2000/svg" font-family="system-ui,sans-serif">' + inner + '</svg></div>';
  }

  function chartBlock(code) {
    try { return chartSvg(JSON.parse(code)); } catch (e) { return null; }
  }

  function markdown(value) {
    var source = String(value == null ? '' : value), pattern = /```([\w+-]*)[^\S\n]*\n([\s\S]*?)(?:```|$)/g;
    var result = '', cursor = 0, match;
    while ((match = pattern.exec(source))) {
      result += mdBlocks(source.slice(cursor, match.index));
      result += (String(match[1]).toLowerCase() === 'chart' && chartBlock(match[2])) || codeBlock(match[2], match[1]); cursor = pattern.lastIndex;
    }
    return result + mdBlocks(source.slice(cursor));
  }

  function chatAtEnd(list) {
    return list.scrollHeight - list.clientHeight - list.scrollTop <= 2;
  }

  var changingChatLists = new WeakSet();
  function updateChatList(list, update) {
    if (!list || changingChatLists.has(list)) return update();
    // Measure before changing the layout. Nested updates keep the outer decision.
    var follow = chatAtEnd(list);
    changingChatLists.add(list);
    try {
      return update();
    } finally {
      changingChatLists.delete(list);
      if (follow) list.scrollTop = list.scrollHeight;
    }
  }

  var stylesInjected = false;
  function injectStyles() {
    if (stylesInjected) return;
    stylesInjected = true;
    var style = document.createElement('style');
    style.textContent = `
      .mvmai-code-block{background:#151922;color:#d9e2f1;text-align:left;padding:12px;border:1px solid #45475a;border-radius:7px;white-space:pre;overflow:auto;max-height:440px;max-width:100%;font:12px/1.6 ui-monospace,monospace;margin:8px 0}.mvmai-code-keyword{color:#cba6f7}.mvmai-code-string{color:#a6e3a1}.mvmai-code-number{color:#fab387}.mvmai-code-comment{color:#94a3b8}.mvmai-diff-add{color:#b5f2c1;background:#1c3c2a;display:inline-block;min-width:100%}.mvmai-diff-del{color:#ffbdc5;background:#48252e;display:inline-block;min-width:100%}.mvmai-diff-hunk{color:#91caff}.mvmai-git-file{display:block;max-width:100%;overflow-wrap:anywhere;background:none;border:0;color:var(--pub-accent,#89b4fa);text-align:left;cursor:pointer;padding:5px 0;font:12px ui-monospace,monospace}.mvmai-diff-dialog .mvmai-pub-dialog{width:min(1100px,96vw);max-width:96vw;max-height:90vh}.mvmai-diff-dialog .mvmai-code-block{max-height:65vh}.mvmai-diff-content{min-height:0;overflow:auto}.mvmai-diff-title{overflow-wrap:anywhere}.mvmai-live-preview{min-width:0;text-align:left!important}.mvmai-live-row{min-width:0}.mvmai-live-tool>summary{display:flex;align-items:center;gap:8px;list-style:none;cursor:pointer;min-width:0}.mvmai-live-tool>summary::-webkit-details-marker{display:none}.mvmai-live-tool>summary::before{content:'▸';flex-shrink:0}.mvmai-live-tool[open]>summary::before{content:'▾'}.mvmai-live-tool-status{font-size:.7rem;color:var(--pub-dim,#94a3b8);flex-shrink:0}.mvmai-live-tool-summary{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0;font:12px/1.5 ui-monospace,monospace;color:var(--pub-fg,#cdd6f4)}.mvmai-live-stream{display:flex;flex-direction:column;gap:.7rem;flex-shrink:0;width:100%;min-width:0}.mvmai-live-row{flex-shrink:0;animation:mvmai-live-enter .2s ease-out}.mvmai-live-archive{display:flex;flex-direction:column;gap:.7rem;margin-top:.7rem}.mvmai-git-plus{color:color-mix(in srgb,#a6e3a1 35%,var(--pub-fg,var(--text,#cdd6f4)));font-weight:700}.mvmai-git-minus{color:color-mix(in srgb,#f38ba8 35%,var(--pub-fg,var(--text,#cdd6f4)));font-weight:700}@keyframes mvmai-live-enter{from{opacity:0;transform:translateY(5px)}to{opacity:1;transform:none}}@media(prefers-reduced-motion:reduce){.mvmai-live-row{animation:none}}
      .mvmai-widget,.mvmai-widget *{box-sizing:border-box}
      .mvmai-widget{height:100%;width:100%;display:flex;flex-direction:column;background:var(--pub-bg,#1e1e2e);
        color:var(--pub-fg,#cdd6f4);font-family:system-ui,sans-serif;overflow:hidden;position:relative}
      .mvmai-chat-col{flex:1;min-width:0;min-height:0;display:flex;flex-direction:column;overflow:hidden}
      .mvmai-widget.mvmai-desktop{flex-direction:row;--pub-accent:var(--accent,#89b4fa);--pub-on-accent:var(--on-accent,#1e1e2e)}
      .mvmai-widget.mvmai-native-sidebar :is(.mvmai-sidebar-backdrop,.mvmai-hist-btn){display:none}
      @media(min-width:768px){
        .window:has(.mvmai-native-sidebar) .as-mobile-menu-btn{display:none!important}
        .mvmai-widget.mvmai-desktop :is(.mvmai-sidebar-backdrop,.mvmai-hist-btn){display:none}
        .mvmai-widget.mvmai-desktop .mvmai-sidebar{
          position:relative;top:auto;left:auto;bottom:auto;width:240px;max-width:240px;
          transform:none;box-shadow:none}
      }
      .mvmai-login,.mvmai-error{display:flex;align-items:center;justify-content:center;height:100%;
        color:var(--pub-fg2,#a6adc8);text-align:center;padding:1.25rem}
      .mvmai-header{display:flex;align-items:center;gap:.6rem;padding:.75rem .9rem;flex-shrink:0;
        border-bottom:1px solid var(--pub-border,#45475a)}
      .mvmai-header-title{font-weight:700;font-size:1rem}
      .mvmai-header{position:relative}
      .mvmai-more-btn{display:none;margin-left:auto;background:none;border:0;cursor:pointer;font-size:1.1rem;line-height:1;padding:.2rem .5rem;border-radius:.4rem;color:inherit;opacity:.8}
      .mvmai-more-btn:hover{opacity:1;background:var(--pub-surface2,#313244)}
      .mvmai-header.mvmai-collapsed .mvmai-more-btn{display:inline-block}
      .mvmai-more-menu{position:absolute;right:.5rem;top:calc(100% + 2px);z-index:30;display:flex;flex-direction:column;gap:.1rem;min-width:11rem;max-width:calc(100% - 1rem);padding:.3rem;
        background:var(--pub-surface1,#1e1e2e);color:var(--pub-fg,#cdd6f4);border:1px solid var(--pub-border,#45475a);border-radius:.5rem;box-shadow:0 8px 24px rgba(0,0,0,.35)}
      .mvmai-more-menu[hidden]{display:none}
      .mvmai-more-menu>button{display:flex;align-items:center;gap:.6rem;width:100%;margin:0!important;max-width:none;text-align:left;opacity:1;padding:.5rem .6rem;font-size:.9rem;white-space:nowrap}
      .mvmai-more-label{display:none;font-size:.82rem}
      .mvmai-more-menu .mvmai-more-label{display:inline;overflow:hidden;text-overflow:ellipsis}
      .mvmai-header-title{display:none}
      .mvmai-browser-btn,.mvmai-browser-dialog button{font:inherit;color:var(--pub-fg,#cdd6f4);
        background:var(--pub-surface1,#1e1e2e);border:1px solid var(--pub-border,#45475a);border-radius:.4rem;padding:.3rem .6rem;cursor:pointer}
      .mvmai-browser-btn{display:inline-flex;align-items:center;gap:.4rem;max-width:45%;min-width:0;font-size:.8rem}
      .mvmai-browser-btn .mvmai-browser-active-label{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .mvmai-browser-mode{display:inline-block;width:.7rem;height:.7rem;box-sizing:border-box;flex:none;
        vertical-align:baseline;border:1px solid #553600;border-radius:50%;background:#eab308}
      .mvmai-browser-mode[data-automatic="true"]{border-color:#134b29;background:#22c55e}
      .mvmai-browser-status .mvmai-browser-mode{margin-inline-end:.4rem}
      .mvmai-browser-dialog{position:fixed;inset:0;margin:auto;padding:1.25rem;width:min(28rem,calc(100% - 2rem));
        max-width:none;max-height:calc(100% - 2rem);overflow:auto;border:1px solid var(--pub-border,#45475a);
        border-radius:.9rem;background:var(--pub-surface1,#181825);color:var(--pub-fg,#cdd6f4);
        box-shadow:0 18px 48px #0005;line-height:1.5}
      .mvmai-browser-dialog h2{font-size:1.1rem;line-height:1.3}
      .mvmai-browser-status{margin-top:.85rem;font-weight:600;overflow-wrap:anywhere}
      .mvmai-browser-help{margin-top:.3rem;color:var(--pub-fg2,#a6adc8);font-size:.875rem}
      .mvmai-browser-tabs-title{margin:.85rem 0 .2rem;font-size:.875rem;font-weight:600}
      .mvmai-browser-tabs{list-style:none;padding:0;margin:0;max-height:14rem;overflow:auto}
      .mvmai-browser-tabs li{display:flex;align-items:center;justify-content:space-between;gap:.6rem;
        padding:.5rem 0;border-top:1px solid var(--pub-border,#45475a);font-size:.875rem}
      .mvmai-browser-tabs li:first-child{border-top:0}
      .mvmai-browser-tabs li[aria-current="true"]{
        border-inline-start:2px solid var(--pub-accent,#89b4fa);padding-inline-start:.5rem}
      .mvmai-browser-tab-label{flex:1;min-width:0;overflow-wrap:anywhere}
      .mvmai-browser-tab-site{display:block;color:var(--pub-fg2,#a6adc8);font-size:.8rem}
      .mvmai-browser-automatic{display:flex;align-items:center;gap:.35rem;width:fit-content;
        margin-top:.3rem;font-size:.8rem;cursor:pointer}
      .mvmai-browser-automatic input{flex:none;margin:0}
      .mvmai-browser-tabs button{flex:none}
      .mvmai-browser-actions{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:.5rem;margin-top:1.25rem}
      .mvmai-browser-actions button{min-height:2.25rem;padding:.35rem .8rem;font-size:.875rem}
      .mvmai-browser-actions .mvmai-browser-link:not(:disabled){background:var(--pub-accent,#89b4fa);
        color:var(--pub-on-accent,#1e1e2e);border-color:transparent}
      .mvmai-browser-actions button:disabled{opacity:.55;cursor:default}
      .mvmai-browser-dialog::backdrop{background:#0007}
      .mvmai-badge{font-size:.68rem;font-weight:700;padding:.15rem .5rem;border-radius:1rem;
        background:var(--pub-accent,#89b4fa);color:var(--pub-on-accent,var(--pub-surface1,#1e1e2e));white-space:nowrap}
      .mvmai-price{margin-left:auto;font-size:.72rem;color:var(--pub-dim,#6c7086);white-space:nowrap}
      .mvmai-list{flex:1;min-height:0;overflow-y:auto;padding:.9rem;display:flex;flex-direction:column;gap:.7rem}
      .mvmai-start{flex:none;margin:auto;display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,15rem),1fr));
        gap:.9rem;width:100%;max-width:56rem}
      .mvmai-start:has(> :only-child){max-width:26rem}
      .mvmai-start-card{min-width:0;display:flex;flex-direction:column;align-items:center;gap:.75rem;padding:1rem}
      .mvmai-start-home .mvmai-start-card{border:1px solid var(--pub-border,#45475a);border-radius:.8rem;background:var(--pub-surface1,#181825)}
      .mvmai-start-title{margin:0;text-align:center;overflow-wrap:anywhere;font-weight:600;font-size:1rem;color:var(--pub-fg,#cdd6f4)}
      .mvmai-start-new{border:0;border-radius:.6rem;min-height:2.75rem;padding:.5rem 1rem;font:inherit;font-size:.9rem;
        font-weight:600;cursor:pointer;background:var(--pub-accent,#89b4fa);color:var(--pub-on-accent,#1e1e2e)}
      .mvmai-start-new:hover{box-shadow:inset 0 0 0 2px var(--pub-on-accent,#1e1e2e)}
      .mvmai-start-list{display:flex;flex-direction:column;gap:.15rem;width:100%;text-align:left}
      .mvmai-start-chat{width:100%;min-height:2.5rem;padding:.45rem .6rem;border:0;border-radius:.4rem;background:transparent;
        color:var(--pub-fg,#cdd6f4);text-align:start;font:inherit;font-size:.825rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;cursor:pointer}
      .mvmai-start-chat:hover,.mvmai-start-chat:focus-visible{background:var(--pub-surface2,#313244)}
      .mvmai-start-card button:focus-visible{outline:2px solid var(--pub-fg,#cdd6f4);outline-offset:2px}
      .mvmai-start-empty{color:var(--pub-fg2,#a6adc8);font-size:.8rem;text-align:center}
      .mvmai-welcome{color:var(--pub-fg2,#a6adc8);font-size:.85rem;text-align:center;margin:auto;padding:1rem}
      .mvmai-widget .mvmai-msg{display:block;max-width:85%;padding:.55rem .75rem;border-radius:.7rem;font-size:.88rem;line-height:1.45;
        overflow-wrap:anywhere;white-space:normal;user-select:text;-webkit-user-select:text}
      .mvmai-msg.assistant p,.mvmai-msg.assistant ul,.mvmai-msg.assistant ol,.mvmai-msg.assistant blockquote,.mvmai-msg.assistant .mvmai-md-table-wrap,.mvmai-msg.assistant .mvmai-md-h,.mvmai-msg.assistant .mvmai-code-block{margin:.45rem 0}
      .mvmai-msg.assistant>:first-child{margin-top:0}
      .mvmai-msg.assistant ul,.mvmai-msg.assistant ol{padding-left:1.3rem}
      .mvmai-msg.assistant li{margin:.15rem 0}
      .mvmai-msg.assistant li>ul,.mvmai-msg.assistant li>ol{margin:.15rem 0}
      .mvmai-msg.assistant .mvmai-md-h{font-size:1rem;line-height:1.3}
      .mvmai-msg.assistant h3.mvmai-md-h{font-size:1.1rem}
      .mvmai-msg.assistant h4.mvmai-md-h{font-size:1rem}
      .mvmai-msg.assistant hr{border:0;border-top:1px solid var(--pub-border,#45475a);margin:.6rem 0}
      .mvmai-msg.assistant a{color:var(--pub-accent,#89b4fa);text-decoration:underline}
      .mvmai-md-code{background:rgba(127,127,127,.2);padding:.05rem .3rem;border-radius:4px;font:.82em ui-monospace,Consolas,monospace;overflow-wrap:anywhere}
      .mvmai-md-quote{border-left:3px solid var(--pub-border,#45475a);padding-left:.7rem;color:var(--pub-fg2,#a6adc8)}
      .mvmai-md-table-wrap{overflow-x:auto;max-width:100%}
      .mvmai-md-table{border-collapse:collapse;font-size:.84rem;min-width:max-content}
      .mvmai-md-table th,.mvmai-md-table td{border:1px solid var(--pub-border,#45475a);padding:.3rem .6rem;text-align:left;vertical-align:top;overflow-wrap:normal}
      .mvmai-md-table th{background:rgba(127,127,127,.18);font-weight:700}
      .mvmai-md-table tbody tr:nth-child(even){background:rgba(127,127,127,.08)}
      .mvmai-chart{margin:.5rem 0;max-width:640px}
      .mvmai-chart svg{display:block;width:100%;height:auto}
      .mvmai-msg.user{align-self:flex-end;background:var(--pub-accent,#89b4fa);color:var(--pub-on-accent,var(--pub-surface1,#1e1e2e))}
      .mvmai-msg.assistant{align-self:flex-start;background:var(--pub-surface2,#313244)}
      .mvmai-msg-meta{display:flex;flex-wrap:wrap;gap:.2rem .55rem;margin-top:.45rem;padding-top:.35rem;
        border-top:1px solid var(--pub-border,rgba(255,255,255,.09));color:var(--pub-dim,#6c7086);
        font-size:.68rem;line-height:1.2;min-width:0}
      .mvmai-msg.user .mvmai-msg-meta{color:inherit;border-top-color:currentColor}
      .mvmai-msg.user a{color:inherit}
      .mvmai-provider-label{min-width:0;overflow-wrap:anywhere}
      .mvmai-msg-time{margin-left:auto;white-space:nowrap}
      .mvmai-msg.system-note{align-self:center;background:none;color:var(--pub-dim,#6c7086);font-size:.78rem;
        text-align:center;max-width:100%}
      .mvmai-tool-card{align-self:flex-start;max-width:90%;background:var(--pub-crust,#2a2a3d);
        border:1px solid var(--pub-border,#45475a);border-radius:.6rem;padding:.6rem .75rem;font-size:.8rem}
      .mvmai-tool-card .mvmai-tool-head{font-weight:600;margin-bottom:.3rem;display:flex;gap:.4rem;align-items:center}
      .mvmai-tool-card .mvmai-tool-cmd{font-family:monospace;background:var(--pub-surface2,#313244);
        padding:.3rem .45rem;border-radius:.35rem;overflow-wrap:anywhere;margin-bottom:.3rem}
      .mvmai-tool-card .mvmai-tool-out{font-family:monospace;font-size:.74rem;white-space:pre-wrap;
        overflow-wrap:anywhere;max-height:14rem;overflow-y:auto;color:var(--pub-fg2,#a6adc8)}
      .mvmai-tool-card .mvmai-dangerous{color:var(--pub-red,#f38ba8)}
      .mvmai-tool-card .mvmai-tool-toggle{background:none;border:1px solid var(--pub-border,#45475a);
        color:var(--pub-dim,#6c7086);border-radius:.35rem;padding:.15rem .5rem;font-size:.72rem;
        cursor:pointer;margin:.1rem 0 .3rem;display:inline-block}
      .mvmai-tool-card .mvmai-tool-toggle:hover{color:var(--pub-fg,#cdd6f4);border-color:var(--pub-accent,#89b4fa)}
      .mvmai-msg.system-note .mvmai-tool-toggle{background:none;border:1px solid var(--pub-border,#45475a);
        color:var(--pub-dim,#6c7086);border-radius:.35rem;padding:.15rem .5rem;font-size:.72rem;
        cursor:pointer;margin-top:.3rem}
      .mvmai-msg.system-note .mvmai-tool-out{text-align:left;font-family:monospace;font-size:.74rem;
        white-space:pre-wrap;overflow-wrap:anywhere;max-height:14rem;overflow-y:auto;
        color:var(--pub-fg2,#a6adc8);margin-top:.3rem;background:var(--pub-surface2,#313244);
        border-radius:.35rem;padding:.4rem .5rem}
      .mvmai-confirm-row{display:flex;gap:.5rem;margin-top:.4rem}
      .mvmai-confirm-row button{border:0;border-radius:.4rem;padding:.35rem .8rem;font-size:.8rem;
        font-weight:600;cursor:pointer}
      .mvmai-confirm-yes{background:var(--pub-accent,#89b4fa);color:var(--pub-on-accent,var(--pub-surface1,#1e1e2e))}
      .mvmai-confirm-no{background:var(--pub-border,#45475a);color:var(--pub-fg,#cdd6f4)}
      .mvmai-inputbar{display:flex;gap:.5rem;padding:.75rem .9rem;flex-shrink:0;
        border-top:1px solid var(--pub-border,#45475a)}
      .mvmai-composer-model{display:flex;flex-wrap:wrap;align-items:center;gap:.3rem .45rem;
        flex-shrink:0;padding:.5rem .9rem 0;color:var(--pub-fg2,#a6adc8);
        border-top:1px solid var(--pub-border,#45475a);font-size:.76rem;line-height:1.35;overflow-wrap:anywhere}
      .mvmai-usage-list{display:flex;flex:1 1 22rem;min-width:0;gap:.4rem}
      .mvmai-usage-bar{position:relative;display:flex;align-items:center;justify-content:space-between;gap:.35rem;
        flex:1;min-width:0;height:1.5rem;box-sizing:border-box;padding:0 .4rem;overflow:hidden;
        border-radius:.2rem;background:color-mix(in srgb,var(--pub-bg,#1e1e2e) 90%,var(--pub-fg,#cdd6f4) 10%);
        box-shadow:inset 0 0 0 1px var(--pub-border,#45475a);font-size:.69rem;white-space:nowrap}
      .mvmai-usage-fill{position:absolute;inset:3px;--mvmai-usage-cell:calc(1.5rem - 6px);
        background:linear-gradient(to right,#53c878 0%,#8bce55 35%,#e8ce49 55%,#ee9852 75%,#e55b63 100%);
        --mvmai-usage-mask:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 22 20'%3E%3Crect width='20' height='20' rx='2'/%3E%3C/svg%3E");
        -webkit-mask-image:var(--mvmai-usage-mask);mask-image:var(--mvmai-usage-mask);
        -webkit-mask-size:calc(var(--mvmai-usage-cell) + 2px) var(--mvmai-usage-cell);
        mask-size:calc(var(--mvmai-usage-cell) + 2px) var(--mvmai-usage-cell);
        -webkit-mask-position:left top;mask-position:left top;
        -webkit-mask-repeat:repeat-x;mask-repeat:repeat-x}
      .mvmai-usage-caption,.mvmai-usage-reset{position:relative;z-index:1;display:inline-flex;align-items:center;
        gap:.3rem;min-width:0;box-sizing:border-box;height:1.1rem;padding:0 .28rem;border-radius:.25rem;
        background:var(--pub-surface1,#181825);color:var(--pub-fg,#cdd6f4);
        border:1px solid var(--pub-border,#45475a);box-shadow:0 1px 2px rgba(0,0,0,.16);
        line-height:1;font-variant-numeric:tabular-nums}
      .mvmai-usage-window{min-width:0;font-weight:700;overflow:hidden;text-overflow:ellipsis}
      .mvmai-usage-percent{font-weight:700;flex-shrink:0}
      .mvmai-usage-reset{font-weight:600;margin-left:auto;flex-shrink:0}
      .mvmai-usage-next{display:none}
      .mvmai-composer-model[hidden]{display:none}
      .mvmai-foot{display:inline-flex;align-items:center;justify-content:flex-end;gap:.7rem;max-width:100%;min-width:0;vertical-align:middle}
      .mvmai-foot[hidden]{display:none}
      .mvmai-foot .mvmai-composer-label{flex:0 1 auto;min-width:0}
      .mvmai-foot .mvmai-usage-row{flex:none}
      .mvmai-foot.mvmai-foot-bar{display:flex;width:100%;justify-content:space-between;gap:.6rem;padding:0 .75rem .5rem;font-size:.72rem;color:var(--pub-fg2,#a6adc8)}
      .mvmai-foot-bar .mvmai-composer-label{flex:1 1 auto;min-width:0;max-width:none;color:var(--pub-fg,#cdd6f4)}
      .mvmai-foot-bar .mvmai-usage-row{flex:none}
      .mvmai-foot.mvmai-foot-bar[hidden]{display:none}
      .mvmai-composer-model:not(.mvmai-foot){flex-wrap:nowrap;gap:.6rem;padding-bottom:.35rem}
      .mvmai-composer-model:not(.mvmai-foot) .mvmai-composer-label{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .mvmai-composer-model:not(.mvmai-foot) .mvmai-foot{flex:0 0 auto}
      .mvmai-composer-model:not(.mvmai-foot) .mvmai-usage-mini-track{width:2.4rem}
      .mvmai-foot .mvmai-composer-label{font:inherit;color:var(--text,inherit);max-width:16rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .mvmai-foot .mvmai-composer-label.mvmai-model-change{border:0;background:none;padding:0;cursor:pointer;text-decoration:underline dotted;text-underline-offset:2px}
      .mvmai-foot .mvmai-composer-label.mvmai-model-change:hover{color:var(--accent,#89b4fa)}
      .mvmai-usage-mini{display:inline-flex;align-items:center;gap:.3rem;white-space:nowrap;font-variant-numeric:tabular-nums}
      .mvmai-usage-mini-track{position:relative;width:3rem;height:.32rem;border-radius:.2rem;overflow:hidden;background:color-mix(in srgb,var(--text,#cdd6f4) 18%,transparent)}
      .mvmai-usage-mini-fill{position:absolute;inset:0;background:linear-gradient(to right,#53c878 0%,#8bce55 35%,#e8ce49 55%,#ee9852 75%,#e55b63 100%)}
      .mvmai-composer-label.mvmai-model-change{border:0;background:none;color:inherit;padding:0;
        font:inherit;text-align:left;cursor:pointer;text-decoration:underline;text-decoration-style:dotted;text-underline-offset:3px}
      .mvmai-composer-label.mvmai-model-change:hover{color:var(--pub-accent,#89b4fa)}
      .mvmai-composer-label.mvmai-model-change:focus-visible{outline:2px solid var(--pub-accent,#89b4fa);outline-offset:3px}
      .mvmai-composer-model:not([hidden])~.mvmai-inputbar{border-top:0}
      .mvmai-chat-col{position:relative}
      .mvmai-whereami{display:flex;flex-wrap:wrap;align-items:center;gap:.25rem .7rem;padding:.35rem .9rem;flex-shrink:0;font-size:.76rem;
        background:var(--pub-surface1,#181825);border-bottom:1px solid var(--pub-border,#45475a);color:var(--pub-fg2,#a6adc8)}
      .mvmai-whereami[hidden]{display:none}
      .mvmai-whereami b{color:var(--pub-fg,#cdd6f4)}
      .mvmai-widget .mvmai-branch-locked{min-width:0;overflow-wrap:anywhere;color:var(--pub-fg,#cdd6f4)}
      .mvmai-whereami .mvmai-where-path{color:var(--pub-dim,#6c7086);overflow-wrap:anywhere}
      .mvmai-branch-warn{display:inline-flex;align-items:center;justify-content:center;width:1.1rem;height:1.1rem;border-radius:50%;
        background:var(--pub-warn,#f9e2af);color:#1e1e2e;font-weight:800;font-size:.72rem;cursor:pointer;border:0;padding:0}
      .mvmai-branch-pop{position:absolute;z-index:45;width:260px;max-width:calc(100% - 1.2rem);padding:.6rem .7rem;border-radius:10px;font-size:.78rem;
        background:var(--pub-surface1,#181825);border:1px solid var(--pub-border,#45475a);color:var(--pub-fg2,#a6adc8);box-shadow:0 8px 24px rgba(0,0,0,.35);
        display:flex;flex-direction:column;gap:.45rem}
      .mvmai-branch-pop-btn{align-self:flex-start;border:0;border-radius:8px;padding:.35rem .6rem;cursor:pointer;font-size:.8rem;
        background:var(--pub-accent,#89b4fa);color:var(--pub-on-accent,var(--pub-surface1,#1e1e2e));text-align:start;overflow-wrap:anywhere;max-width:100%}
      .mvmai-branch-pop-alt{border-top:1px solid var(--pub-border,#45475a);padding-top:.45rem;font-size:.75rem}
      .mvmai-branch-pop-link{display:inline;border:0;padding:0;background:none;color:var(--pub-accent,#89b4fa);
        font:inherit;text-decoration:underline;cursor:pointer;text-align:start;overflow-wrap:anywhere;max-width:100%}
      .mvmai-branch-pop-link:disabled{opacity:.65;cursor:default}
      .mvmai-branch-label{font-size:.78rem;color:var(--pub-dim,#6c7086);margin:.55rem 0 .25rem}
      .mvmai-branch-search{width:100%;box-sizing:border-box;padding:.4rem .5rem;border-radius:8px;border:1px solid var(--pub-border,#45475a);
        background:var(--pub-surface2,#11111b);color:var(--pub-fg,#cdd6f4);font:inherit;font-size:.82rem}
      .mvmai-branch-list{max-height:9rem;overflow-y:auto;margin-top:.3rem;border:1px solid var(--pub-border,#45475a);border-radius:8px}
      .mvmai-branch-item{display:block;width:100%;text-align:left;border:0;background:transparent;color:var(--pub-fg,#cdd6f4);padding:.35rem .55rem;cursor:pointer;font:inherit;font-size:.8rem}
      .mvmai-branch-item:hover{background:var(--pub-border,#45475a)}
      .mvmai-branch-item.active{background:var(--pub-accent,#89b4fa);color:var(--pub-on-accent,var(--pub-surface1,#1e1e2e))}
      .mvmai-branch-item.none{font-style:italic}
      .mvmai-proj-branch-field{position:relative}
      .mvmai-proj-branch-field .mvmai-branch-list{position:absolute;inset-inline:0;top:100%;z-index:2;background:var(--pub-surface1,#181825)}
      .mvmai-proj-branch-field .mvmai-branch-item{overflow-wrap:anywhere}
      .mvmai-branch-mode{width:100%;margin-top:.25rem;padding:.3rem;border-radius:6px;border:1px solid var(--pub-border,#45475a);background:var(--pub-surface2,#11111b);color:var(--pub-fg,#cdd6f4);font:inherit;font-size:.78rem}
      .mvmai-msg-place{font-size:.72rem;color:var(--pub-dim,#6c7086);margin:0 0 .35rem;font-weight:600}
      .mvmai-proj-editor{position:absolute;inset:0;z-index:40;display:flex;flex-direction:column;background:var(--pub-bg,#1e1e2e);color:var(--pub-fg,#cdd6f4);min-height:0}
      .mvmai-proj-editor-head{display:flex;align-items:center;gap:.7rem;padding:.7rem .9rem;border-bottom:1px solid var(--pub-border,#45475a);flex-shrink:0}
      .mvmai-proj-editor-head button{background:none;border:0;color:inherit;font-size:1.1rem;cursor:pointer;padding:.2rem .4rem}
      .mvmai-proj-editor-title{font-weight:700;font-size:1rem}
      .mvmai-proj-editor-body{flex:1;min-height:0;overflow:auto;padding:1rem .9rem 1.5rem;display:flex;flex-direction:column;gap:1.1rem}
      .mvmai-proj-editor-col{width:100%;max-width:56rem;margin:0 auto;display:flex;flex-direction:column;gap:1.1rem}
      .mvmai-proj-box{border:1px solid var(--pub-border,#45475a);border-radius:.6rem;padding:.9rem;display:flex;flex-direction:column;gap:.55rem;background:var(--pub-surface1,#181825)}
      .mvmai-proj-box h3{margin:0;font-size:.95rem}
      .mvmai-proj-box input[type=text],.mvmai-proj-box textarea{width:100%;box-sizing:border-box;background:var(--pub-surface2,#313244);color:inherit;border:1px solid var(--pub-border,#45475a);border-radius:.4rem;padding:.5rem .6rem;font:inherit}
      .mvmai-proj-box textarea{resize:vertical;min-height:5rem}
      .mvmai-proj-row{display:flex;gap:.4rem;align-items:center}
      .mvmai-proj-row input{flex:1;min-width:0}
      .mvmai-proj-row button,.mvmai-proj-editor-foot button,.mvmai-proj-add{background:var(--pub-border,#45475a);color:inherit;border:0;border-radius:.4rem;padding:.45rem .8rem;cursor:pointer;font:inherit;flex-shrink:0}
      .mvmai-proj-sec-head{display:flex;align-items:center;gap:.6rem;flex-wrap:wrap}
      .mvmai-proj-sec-head input[type=text]{flex:1;min-width:10rem;font-weight:600}
      .mvmai-proj-sec-default{display:flex;align-items:center;gap:.35rem;font-size:.8rem;white-space:nowrap;cursor:pointer}
      .mvmai-proj-editor-foot{display:flex;justify-content:flex-end;gap:.6rem;padding:.7rem .9rem;border-top:1px solid var(--pub-border,#45475a);flex-shrink:0}
      .mvmai-proj-editor-foot .mvmai-proj-save{background:var(--pub-accent,#89b4fa);color:var(--on-accent,#11111b);font-weight:600}
      .mvmai-sec-remove{margin-left:auto;background:transparent;color:var(--pub-danger,#e0435f);border:1px solid currentColor;border-radius:.4rem;padding:.35rem .7rem;font:inherit;font-size:.8rem;cursor:pointer;white-space:nowrap}
      .mvmai-sec-remove:hover{background:color-mix(in srgb,var(--pub-danger,#e0435f) 14%,transparent)}
      .mvmai-sec-remove:focus-visible{outline:2px solid var(--pub-danger,#e0435f);outline-offset:2px}
      .mvmai-proj-lbl{font-size:.78rem;font-weight:600;color:var(--pub-fg2,#a6adc8);margin-top:.15rem}
      .mvmai-proj-err{color:var(--pub-danger,#f38ba8);font-size:.85rem}
      .mvmai-proj-err[hidden]{display:none}
      .mvmai-input{flex:1;resize:none;min-height:2.3rem;max-height:8rem;background:var(--pub-surface2,#313244);
        color:var(--pub-fg,#cdd6f4);border:1px solid var(--pub-border,#45475a);border-radius:.5rem;
        padding:.5rem .65rem;font:inherit;font-size:.88rem;outline:none}
      .mvmai-send{background:var(--pub-accent,#89b4fa);color:var(--pub-on-accent,var(--pub-surface1,#1e1e2e));border:0;border-radius:.5rem;
        padding:0 1rem;font-weight:700;cursor:pointer;font-size:.88rem}
      .mvmai-send:disabled{opacity:.5;cursor:default}
      .mvmai-thumbs{display:flex;flex-wrap:wrap;gap:.35rem;margin-top:.4rem}
      .mvmai-thumb{height:64px;max-width:120px;border-radius:.4rem;object-fit:cover;cursor:zoom-in;
        border:1px solid var(--pub-border,#45475a);background:var(--pub-surface2,#313244)}
      .mvmai-thumb.mvmai-genimg{display:block;height:auto;max-height:280px;max-width:100%;object-fit:contain}
      .mvmai-chip .mvmai-thumb{height:28px;max-width:44px;border-radius:.25rem}
      .mvmai-lightbox{position:absolute;inset:0;z-index:80;background:rgba(0,0,0,.82);display:flex;
        align-items:center;justify-content:center;padding:1rem;cursor:zoom-out}
      .mvmai-lightbox img{max-width:100%;max-height:100%;border-radius:.4rem;box-shadow:0 0 30px rgba(0,0,0,.6)}
      .mvmai-lightbox-close{position:absolute;top:.6rem;right:.6rem;width:2.4rem;height:2.4rem;border-radius:50%;border:0;cursor:pointer;
        background:rgba(0,0,0,.65);color:#fff;font-size:1.1rem;line-height:1}
      .mvmai-term-btn{margin-left:0;background:none;border:0;cursor:pointer;font-size:1rem;line-height:1;padding:.2rem .4rem;border-radius:.4rem;color:inherit;opacity:.8}
      .mvmai-gal-btn{margin-left:auto;background:none;border:0;cursor:pointer;font-size:1rem;line-height:1;padding:.2rem .4rem;border-radius:.4rem;color:inherit;opacity:.8}
      .mvmai-gal-btn:hover{opacity:1;background:var(--pub-surface2,#313244)}
      .mvmai-gal-btn+.mvmai-term-btn{margin-left:0}
      .mvmai-gal-btn+.mvmai-price{margin-left:.6rem}
      .mvmai-mcp-btn{background:none;border:0;cursor:pointer;font-size:1rem;line-height:1;padding:.2rem .4rem;border-radius:.4rem;color:inherit;opacity:.8}
      .mvmai-mcp-btn:hover{opacity:1;background:var(--pub-surface2,#313244)}
      .mvmai-login-btn{position:relative;background:none;border:0;cursor:pointer;font-size:1rem;line-height:1;padding:.2rem .4rem;border-radius:.4rem;color:inherit;opacity:.8}
      .mvmai-login-btn:hover{opacity:1;background:var(--pub-surface2,#313244)}
      .mvmai-login-btn[data-state]::after{content:"";position:absolute;right:.1rem;top:.1rem;width:.5rem;height:.5rem;border-radius:50%;border:1px solid var(--pub-surface1,#181825)}
      .mvmai-login-btn[data-state="in"]::after{background:var(--pub-green,#a6e3a1)}
      .mvmai-login-btn[data-state="out"]::after{background:var(--pub-red,#f38ba8)}
      .mvmai-login-row{display:flex;flex-direction:column;gap:.5rem;padding:.7rem;border-radius:.6rem;background:var(--pub-surface2,#313244)}
      .mvmai-login-name{font-weight:700;font-size:.9rem}
      .mvmai-login-state{font-size:.8rem;display:flex;align-items:center;gap:.4rem}
      .mvmai-login-state::before{content:"";width:.55rem;height:.55rem;border-radius:50%;background:var(--pub-dim,#6c7086)}
      .mvmai-login-state.in::before{background:var(--pub-green,#a6e3a1)}
      .mvmai-login-state.out::before{background:var(--pub-red,#f38ba8)}
      .mvmai-login-select{width:100%;box-sizing:border-box;background:var(--pub-surface1,#181825);color:var(--pub-fg,#cdd6f4);
        border:1px solid var(--pub-border,#45475a);border-radius:.5rem;padding:.45rem .6rem;font:inherit;font-size:.84rem}
      .mvmai-login-step{font-size:.8rem}
      .mvmai-login-link{display:block;overflow-wrap:anywhere;font-size:.78rem;color:var(--pub-accent,#89b4fa)}
      .mvmai-login-codebox{display:flex;align-items:stretch;gap:.4rem}
      .mvmai-login-code{flex:1;font:700 1.4rem ui-monospace,monospace;letter-spacing:.12em;text-align:center;padding:.5rem;border-radius:.5rem;background:var(--pub-surface1,#181825);user-select:all;-webkit-user-select:all;cursor:text}
      .mvmai-login-actions{display:flex;gap:.5rem;flex-wrap:wrap}
      .mvmai-login-btn-x{border:0;border-radius:.5rem;padding:.45rem 1rem;font:inherit;font-size:.82rem;font-weight:600;cursor:pointer;
        background:var(--pub-surface1,#181825);color:var(--pub-fg,#cdd6f4);border:1px solid var(--pub-border,#45475a)}
      .mvmai-login-btn-x:hover:not(:disabled){filter:brightness(1.15)}
      .mvmai-login-btn-x:disabled{opacity:.5;cursor:default}
      .mvmai-login-btn-x.primary{background:var(--pub-accent,#89b4fa);color:var(--pub-on-accent,var(--pub-surface1,#1e1e2e));border-color:transparent}
      .mvmai-login-btn-x.danger{color:var(--pub-red,#f38ba8)}
      .mvmai-login-dialog .mvmai-pub-dialog-actions{justify-content:flex-end}
      .mvmai-login-dialog .mvmai-pub-dialog{width:min(92vw,420px);max-width:none;overflow-y:auto}
      .mvmai-mcp-btn+.mvmai-price{margin-left:.6rem}
      .mvmai-mcp-btn.pinned{opacity:1;background:var(--pub-accent,#89b4fa);color:var(--pub-on-accent,var(--pub-surface1,#1e1e2e));font-weight:700;font-size:1rem}
      .mvmai-mcp-btn.pinned::after{content:attr(data-n);margin-left:.25rem;font-size:.85rem}
      .mvmai-mcp-btn.pinned:hover{filter:brightness(1.1);background:var(--pub-accent,#89b4fa)}
      .mvmai-gal.mvmai-mcp{z-index:95}
      .mvmai-mcp-pin{display:flex;align-items:center;gap:.35rem;margin-top:.45rem;font-size:.92rem;color:var(--pub-fg,#cdd6f4)}
      .mvmai-mcp-hint{font-size:.88rem;color:var(--pub-fg2,#a6adc8);margin:0 0 .7rem;line-height:1.4}
      .mvmai-model-connectors{margin-top:.7rem}
      .mvmai-pub-dialog .mvmai-model-connectors label.mvmai-mcp-pin{display:flex;flex-direction:row;align-items:center;justify-content:flex-start;gap:.5rem;margin:.3rem 0 0;font-size:1rem;font-weight:400;text-align:left;color:var(--pub-fg,#cdd6f4)}
      .mvmai-pub-dialog .mvmai-model-connectors input[type=checkbox]{width:auto;margin:0;flex:0 0 auto}
      .mvmai-model-connectors button{margin-top:.5rem;background:var(--pub-surface2,#313244);color:var(--pub-fg,#cdd6f4);border:1px solid var(--pub-border,#45475a);border-radius:.4rem;padding:.25rem .6rem;font-size:.76rem;cursor:pointer}
      .mvmai-mcp .mvmai-gal-body{max-width:46rem;width:100%;margin:0 auto;box-sizing:border-box}
      .mvmai-mcp-intro{color:var(--pub-fg2,#a6adc8);font-size:1rem;line-height:1.45;margin:0 0 .8rem}
      .mvmai-mcp-card{border:1px solid var(--pub-border,#45475a);border-radius:.6rem;padding:.65rem .75rem;margin-bottom:.6rem;background:var(--pub-surface1,transparent)}
      .mvmai-mcp-row{display:flex;align-items:center;gap:.5rem;flex-wrap:wrap}
      .mvmai-mcp-name{font-weight:700;font-size:1.05rem;margin-right:auto;overflow-wrap:anywhere}
      .mvmai-mcp .mvmai-gal-body>button,.mvmai-mcp-row button,.mvmai-mcp-actions button{background:var(--pub-surface2,#313244);color:var(--pub-fg,#cdd6f4);border:1px solid var(--pub-border,#45475a);border-radius:.4rem;padding:.22rem .55rem;font-size:.9rem;cursor:pointer}
      .mvmai-mcp .mvmai-gal-body>button.primary,.mvmai-mcp-row button.primary,.mvmai-mcp-actions button.primary{background:var(--pub-accent,#89b4fa);color:var(--pub-on-accent,var(--pub-surface1,#1e1e2e));border-color:transparent;font-weight:700}
      .mvmai-mcp-row button[disabled],.mvmai-mcp-actions button[disabled]{opacity:.55;cursor:default}
      .mvmai-mcp-on{display:inline-flex;align-items:center;gap:.3rem;font-size:.92rem;color:var(--pub-fg2,#a6adc8)}
      .mvmai-mcp-meta{font-size:.9rem;color:var(--pub-fg2,#a6adc8);margin-top:.3rem;overflow-wrap:anywhere}
      .mvmai-mcp-err,.mvmai-mcp-warn{font-size:.92rem;line-height:1.4;color:var(--pub-fg,#cdd6f4);margin-top:.4rem;padding:.4rem .6rem;border-radius:.4rem;border-left:3px solid var(--pub-red,#e05555);background:color-mix(in srgb,var(--pub-red,#e05555) 14%,transparent);overflow-wrap:anywhere}
      .mvmai-mcp-err:empty{display:none}
      .mvmai-mcp-warn{border-left-color:var(--pub-yellow,#e0a040);background:color-mix(in srgb,var(--pub-yellow,#e0a040) 16%,transparent)}
      .mvmai-mcp-card details{margin-top:.45rem;font-size:.92rem}
      .mvmai-mcp-card summary{cursor:pointer;color:var(--pub-fg2,#a6adc8)}
      .mvmai-mcp-instr{white-space:pre-wrap;margin:.35rem 0;color:var(--pub-fg2,#a6adc8);line-height:1.4;overflow-wrap:anywhere}
      .mvmai-mcp-tool{display:flex;gap:.45rem;align-items:flex-start;padding:.25rem 0;border-top:1px solid var(--pub-border,#45475a)}
      .mvmai-mcp-tool b{font-size:.92rem;overflow-wrap:anywhere}
      .mvmai-mcp-tool span{display:block;color:var(--pub-fg2,#a6adc8);font-size:.85rem;line-height:1.35;overflow-wrap:anywhere}
      .mvmai-mcp-tool b .mvmai-mcp-ro{display:inline;border:1px solid var(--pub-border,#45475a);border-radius:.3rem;padding:0 .3rem;font-size:.8rem;margin-left:.3rem;font-weight:400;color:var(--pub-fg2,#a6adc8)}
      .mvmai-mcp-form label{display:block;font-size:.9rem;color:var(--pub-fg2,#a6adc8);margin:.6rem 0 .2rem}
      .mvmai-mcp-form input[type=text],.mvmai-mcp-form input[type=password],.mvmai-mcp-form select,.mvmai-mcp-form textarea{width:100%;box-sizing:border-box;background:var(--pub-surface2,#313244);color:var(--pub-fg,#cdd6f4);border:1px solid var(--pub-border,#45475a);border-radius:.4rem;padding:.4rem .5rem;font:inherit;font-size:1rem}
      .mvmai-mcp-form textarea{min-height:3.6rem;font-family:monospace;font-size:.9rem}
      .mvmai-mcp-note{font-size:.88rem;color:var(--pub-fg2,#a6adc8);margin-top:.25rem;line-height:1.4}
      .mvmai-mcp-actions{display:flex;gap:.5rem;margin-top:.9rem}
      .mvmai-mcp-ctool>summary{display:flex;align-items:center;flex-wrap:wrap;gap:.35rem;cursor:pointer}
      .mvmai-mcp-ctool>summary b{font-size:1rem;overflow-wrap:anywhere}
      .mvmai-mcp-ro{border:1px solid var(--pub-border,#45475a);border-radius:.3rem;padding:0 .3rem;font-size:.8rem;color:var(--pub-fg2,#a6adc8)}
      .mvmai-mcp-prow{display:flex;gap:.35rem;flex-wrap:wrap;align-items:center;margin-bottom:.35rem}
      .mvmai-mcp-prow input[type=text]{flex:1 1 7rem;width:auto}
      .mvmai-mcp-prow select{flex:0 1 8rem;width:auto}
      .mvmai-mcp-testform{display:none;margin-top:.4rem}
      .mvmai-mcp-test.open .mvmai-mcp-testform{display:block}
      .mvmai-mcp-testout{white-space:pre-wrap;overflow-wrap:anywhere;max-height:14rem;overflow:auto;margin:.5rem 0 0;padding:.5rem;border:1px solid var(--pub-border,#45475a);border-radius:.4rem;background:var(--pub-surface2,#313244);color:var(--pub-fg,#cdd6f4);font-size:.74rem}
      .mvmai-mcp-testout.bad{border-color:var(--pub-danger,#f38ba8)}
      .mvmai-mcp-form select{max-width:100%}
      .mvmai-mcp-sub{font-size:.85rem;margin:1rem 0 .5rem}
      .mvmai-mcp-adv{margin:.8rem 0;font-size:.85rem}.mvmai-mcp-adv>summary{cursor:pointer;font-weight:600}
      .mvmai-mcp-copy{display:flex;gap:.4rem;align-items:flex-start}
      .mvmai-mcp-copy input,.mvmai-mcp-copy pre{flex:1;min-width:0;margin:0}
      .mvmai-mcp-copy pre{white-space:pre-wrap;overflow-wrap:anywhere;background:var(--pub-surface2,#313244);color:var(--pub-fg,#cdd6f4);border:1px solid var(--pub-border,#45475a);border-radius:.4rem;padding:.4rem .5rem;font-size:.72rem}
      .mvmai-mcp-copy button{background:var(--pub-surface2,#313244);color:var(--pub-fg,#cdd6f4);border:1px solid var(--pub-border,#45475a);border-radius:.4rem;padding:.25rem .6rem;font-size:.76rem;cursor:pointer;flex-shrink:0}
      .mvmai-gal{position:absolute;inset:0;z-index:70;background:var(--pub-bg,#1e1e2e);display:flex;flex-direction:column;min-height:0}
      .mvmai-gal-head{display:flex;align-items:center;gap:.5rem;flex-wrap:wrap;padding:.6rem .9rem;flex-shrink:0;border-bottom:1px solid var(--pub-border,#45475a)}
      .mvmai-gal-head b{font-size:.95rem;margin-right:auto}
      .mvmai-gal-tabs{display:flex;gap:.3rem}
      .mvmai-gal-tabs button,.mvmai-gal-close{background:var(--pub-surface2,#313244);color:var(--pub-fg,#cdd6f4);border:1px solid var(--pub-border,#45475a);border-radius:.4rem;padding:.25rem .6rem;font-size:.78rem;cursor:pointer}
      .mvmai-gal-tabs button.on{background:var(--pub-accent,#89b4fa);color:var(--pub-on-accent,var(--pub-surface1,#1e1e2e));border-color:transparent;font-weight:700}
      .mvmai-gal-body{flex:1;min-height:0;overflow-y:auto;padding:.8rem .9rem}
      .mvmai-gal-wrap{overflow-x:auto}
      .mvmai-gal-table{width:100%;border-collapse:collapse;font-size:.8rem}
      .mvmai-gal-table th{text-align:left;font-size:.7rem;text-transform:uppercase;letter-spacing:.04em;color:var(--pub-fg2,#a6adc8);
        padding:.4rem .5rem;border-bottom:1px solid var(--pub-border,#45475a);white-space:nowrap;position:sticky;top:0;background:var(--pub-bg,#1e1e2e)}
      .mvmai-gal-table td{padding:.4rem .5rem;border-bottom:1px solid var(--pub-border,#45475a);vertical-align:middle}
      .mvmai-gal-table .c-prev{width:64px}
      .mvmai-gal-table .c-prev img,.mvmai-gal-table .c-prev .mvmai-gal-ico{width:56px;height:56px;border-radius:.4rem;object-fit:cover;display:flex;align-items:center;
        justify-content:center;background:var(--pub-surface2,#313244);font-size:1.5rem;cursor:default}
      .mvmai-gal-table .c-prev img{cursor:zoom-in}
      .mvmai-gal-table .c-name{min-width:9rem;max-width:16rem;overflow-wrap:anywhere}
      .mvmai-gal-table .c-chat{min-width:8rem;max-width:14rem}
      .mvmai-gal-table .c-chat .mvmai-gal-link{text-align:left}
      .mvmai-gal-table .c-num{white-space:nowrap;color:var(--pub-fg2,#a6adc8)}
      .mvmai-gal-table .c-act{white-space:nowrap;text-align:right}
      .mvmai-gal-table .c-act button{background:var(--pub-border,#45475a);color:var(--pub-fg,#cdd6f4);border:0;border-radius:.3rem;padding:.25rem .5rem;font-size:.85rem;cursor:pointer;margin-left:.2rem}
      .mvmai-gal-link{background:none!important;border:0;padding:0!important;color:var(--pub-accent,#89b4fa)!important;cursor:pointer;font:inherit;text-decoration:underline}
      .mvmai-gal-empty{text-align:center;color:var(--pub-fg2,#a6adc8);padding:2.5rem 1rem;font-size:.86rem}
      .mvmai-term-btn+.mvmai-price{margin-left:.6rem}
      .mvmai-term-btn:hover{opacity:1;background:var(--pub-surface2,#313244)}
      .mvmai-inputbar{position:relative;align-items:flex-end}
      .mvmai-inputbar .mvmai-send{flex-shrink:0;width:auto;height:auto;min-height:2.3rem;border-radius:.5rem;padding:0 1rem;white-space:nowrap}
      .mvmai-attach{flex-shrink:0;min-height:2.3rem;width:2.3rem;border:1px solid var(--pub-border,#45475a);border-radius:.5rem;
        background:var(--pub-surface2,#313244);color:var(--pub-fg,#cdd6f4);cursor:pointer;font-size:1rem;padding:0}
      .mvmai-chips{display:flex;flex-wrap:wrap;gap:.35rem;padding:.5rem .9rem 0;flex-shrink:0}
      .mvmai-chips[hidden]{display:none}
      .mvmai-chip{display:flex;align-items:center;gap:.35rem;max-width:100%;background:var(--pub-surface2,#313244);
        border:1px solid var(--pub-border,#45475a);border-radius:1rem;padding:.2rem .35rem .2rem .65rem;font-size:.76rem}
      .mvmai-chip.busy{opacity:.6}
      .mvmai-downloads{display:flex;flex-wrap:wrap;gap:.4rem;margin-top:.5rem}
      .mvmai-download{cursor:pointer;background:var(--pub-surface2,#313244);color:inherit;border:1px solid var(--pub-border,#45475a);border-radius:.5rem;padding:.35rem .7rem;font:inherit;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .mvmai-chip span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:14rem}
      .mvmai-chip button{background:none;border:0;color:var(--pub-fg2,#a6adc8);cursor:pointer;padding:0 .3rem;font-size:.8rem}
      .mvmai-stop{flex-shrink:0;min-height:2.3rem;width:2.3rem;border:0;border-radius:.5rem;cursor:pointer;
        background:var(--pub-red,#f38ba8);color:var(--pub-surface1,#1e1e2e);font-size:.95rem;font-weight:700}
      .mvmai-stop[hidden]{display:none}
      .mvmai-queue{display:flex;flex-direction:column;gap:.35rem;padding:.5rem .9rem 0;flex-shrink:0;max-height:10rem;overflow-y:auto}
      .mvmai-queue[hidden]{display:none}
      .mvmai-queue-head{font-size:.72rem;color:var(--pub-dim,#6c7086)}
      .mvmai-queue-item{display:flex;align-items:center;gap:.4rem;background:var(--pub-surface2,#313244);
        border:1px dashed var(--pub-border,#45475a);border-radius:.5rem;padding:.3rem .4rem .3rem .6rem;font-size:.82rem}
      .mvmai-queue-item.urgent{border-style:solid;border-color:var(--pub-accent,#89b4fa)}
      .mvmai-queue-text{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      .mvmai-queue-item button{background:none;border:0;color:var(--pub-fg2,#a6adc8);cursor:pointer;
        font-size:.74rem;padding:.15rem .35rem;border-radius:.3rem;white-space:nowrap}
      .mvmai-queue-item button:hover{background:var(--pub-border,#45475a)}
      .mvmai-app-btn{background:var(--pub-surface2,#313244);color:var(--pub-fg,#cdd6f4);border:1px solid var(--pub-border,#45475a);
        border-radius:.5rem;min-width:2.3rem;height:2.3rem;padding:0 .5rem;cursor:pointer;font-size:.95rem;
        display:flex;align-items:center;gap:.3rem;max-width:11rem;flex-shrink:0}
      .mvmai-app-btn.chosen{border-color:var(--pub-accent,#89b4fa)}
      .mvmai-app-btn .mvmai-app-name{font-size:.78rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      .mvmai-app-pop{position:absolute;left:.9rem;bottom:calc(100% - .3rem);z-index:6;width:15rem;max-height:18rem;overflow-y:auto;
        background:var(--pub-surface1,#181825);border:1px solid var(--pub-border,#45475a);border-radius:.6rem;
        box-shadow:0 8px 24px rgba(0,0,0,.35);padding:.35rem}
      .mvmai-app-pop[hidden]{display:none}
      .mvmai-app-pop .mvmai-app-hint{font-size:.74rem;color:var(--pub-dim,#6c7086);padding:.3rem .45rem .45rem;line-height:1.4}
      .mvmai-app-item{display:flex;align-items:center;gap:.5rem;width:100%;background:none;border:0;color:var(--pub-fg,#cdd6f4);
        padding:.45rem .5rem;border-radius:.4rem;cursor:pointer;font-size:.84rem;text-align:left}
      .mvmai-app-item:hover,.mvmai-app-item.active{background:var(--pub-surface2,#313244)}
      .mvmai-review{max-width:min(28rem,92%)}
      .mvmai-review .mvmai-review-sum{color:var(--pub-fg2,#a6adc8);margin-bottom:.5rem;line-height:1.4}
      .mvmai-review label{display:block;font-size:.74rem;color:var(--pub-dim,#6c7086);margin:.45rem 0 .2rem}
      .mvmai-review input,.mvmai-review select,.mvmai-review textarea{width:100%;box-sizing:border-box;
        background:var(--pub-surface2,#313244);color:var(--pub-fg,#cdd6f4);border:1px solid var(--pub-border,#45475a);
        border-radius:.4rem;padding:.35rem .5rem;font:inherit;font-size:.82rem}
      .mvmai-review input[type=checkbox]{width:auto}
      .mvmai-review textarea{min-height:3.5rem;font-family:monospace;font-size:.76rem}
      .mvmai-review .mvmai-review-state{margin-top:.5rem;font-weight:600}
      .mvmai-batch-nav{display:flex;align-items:center;justify-content:space-between;gap:.5rem;margin-bottom:.4rem}
      .mvmai-batch-nav button{background:var(--pub-surface2,#313244);color:var(--pub-fg,#cdd6f4);border:1px solid var(--pub-border,#45475a);
        border-radius:.4rem;width:2rem;height:1.8rem;font-size:1rem;cursor:pointer}
      .mvmai-batch-nav button:disabled{opacity:.35;cursor:default}
      .mvmai-batch-pos{font-weight:600;font-size:.82rem}
      .mvmai-batch-page[hidden]{display:none}
      .mvmai-review label.mvmai-batch-include{display:flex;align-items:center;gap:.4rem;font-size:.8rem;
        color:var(--pub-fg,#cdd6f4);margin-top:.6rem;cursor:pointer}
      .mvmai-confirm-yes:disabled{opacity:.5;cursor:default}
      .mvmai-typing{align-self:flex-start;color:var(--pub-dim,#6c7086);font-size:.82rem;
        display:flex;align-items:center;gap:.6rem;height:20px}
      .mvmai-typing canvas{width:100px;height:18px;display:block}
      .mvmai-typing time{font-variant-numeric:tabular-nums;font-size:.75rem;min-width:3.2em}
      .mvmai-hist-btn{background:none;border:0;color:inherit;font-size:1.15rem;cursor:pointer;padding:.15rem .35rem;
        border-radius:.4rem;line-height:1}
      .mvmai-hist-btn:hover{background:var(--pub-surface2,#313244)}
      .mvmai-sidebar-backdrop{position:absolute;inset:0;background:rgba(0,0,0,.4);z-index:4;
        opacity:0;pointer-events:none;transition:opacity .18s ease}
      .mvmai-sidebar-backdrop.open{opacity:1;pointer-events:auto}
      .mvmai-sidebar{
        background:var(--pub-surface1,#181825);border-right:1px solid var(--pub-border,#45475a);
        display:flex;flex-direction:column;flex-shrink:0;padding:0;gap:0;overflow:hidden}
      .mvmai-sidebar:not(.as-sidebar){position:absolute;top:0;left:0;bottom:0;width:80%;max-width:280px;
        transform:translateX(-100%);transition:transform .18s ease;z-index:5}
      .mvmai-sidebar:not(.as-sidebar).open{transform:translateX(0)}
      .mvmai-sidebar-head{padding:.7rem;border-bottom:1px solid var(--pub-border,#45475a);flex-shrink:0;
        display:flex;align-items:center;gap:.5rem}
      .mvmai-new-chat{flex:1;min-width:0;padding:.5rem;border:1px solid var(--pub-border,#45475a);border-radius:.5rem;
        background:var(--pub-surface2,#313244);color:var(--pub-fg,#cdd6f4);cursor:pointer;font-size:.84rem;
        font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      .mvmai-sidebar-list{flex:1;min-height:0;overflow-y:auto;padding:.4rem}
      .mvmai-sidebar-toolbar{display:flex;align-items:center;gap:.3rem;padding:.3rem .55rem;
        border-top:1px solid var(--pub-border,#45475a);flex-shrink:0}
      .mvmai-toolbar-branch{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .mvmai-toolbar-branch .mvmai-sidebar-filetree-branch{padding:0}
      .mvmai-archive-link,.mvmai-filetree-link{background:none;border:1px solid transparent;border-radius:.4rem;
        color:var(--pub-fg2,#a6adc8);cursor:pointer;font:inherit;font-size:.78rem;padding:.2rem .4rem;white-space:nowrap}
      .mvmai-archive-link:hover,.mvmai-filetree-link:hover,.mvmai-archive-link.active,.mvmai-filetree-link.active{
        background:var(--pub-surface2,#313244);border-color:var(--pub-border,#45475a)}
      .mvmai-archive-actions{padding:0 .55rem;flex-shrink:0}
      .mvmai-archive-delete-all{background:none;border:0;color:var(--pub-red,#f38ba8);cursor:pointer;font:inherit;
        font-size:.78rem;padding:.2rem .1rem;text-align:left}
      .mvmai-archive-delete-all:hover{text-decoration:underline}
      .mvmai-archive-list{max-height:38%;overflow-y:auto;padding:.2rem .4rem .5rem;flex-shrink:0}
      .mvmai-archive-list[hidden]{display:none}
      .mvmai-filetree-nav[hidden]{display:none}
      .mvmai-archive-notice{padding:.7rem .9rem;border-top:1px solid var(--pub-border,#45475a);
        color:var(--pub-fg2,#a6adc8);font-size:.82rem}
      .mvmai-archive-notice[hidden]{display:none}
      .mvmai-archive-restore{margin-left:.5rem;border:1px solid var(--pub-border,#45475a);border-radius:.4rem;
        background:var(--pub-surface2,#313244);color:inherit;padding:.25rem .5rem;cursor:pointer}
      .mvmai-session-row{display:flex;align-items:center;gap:.2rem;padding:.5rem .55rem;border-radius:.4rem;
        cursor:pointer;font-size:.82rem}
      .mvmai-session-row:hover,.mvmai-session-row.active{background:var(--pub-surface2,#313244)}
      .mvmai-session-row.pinned{box-shadow:inset 3px 0 var(--pub-accent,#89b4fa)}
      .mvmai-session-row.mvmai-session-main{position:relative;overflow:hidden;--mvmai-actions-width:6.6rem}
      .mvmai-session-row.mvmai-session-main.pinned{--mvmai-actions-width:4.4rem}
      .mvmai-session-activity{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;
        opacity:.25;color:var(--pub-accent,#89b4fa)}
      .mvmai-session-text{flex:1;min-width:0;position:relative;z-index:1}
      .mvmai-session-title{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .mvmai-session-row.active .mvmai-session-title{white-space:normal;overflow:visible;text-overflow:clip;overflow-wrap:anywhere}
      .mvmai-session-project,.mvmai-archive-project{display:block;margin-top:.1rem;font-size:.68rem;font-weight:600;color:var(--pub-accent,#89b4fa);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .mvmai-session-branch{display:block;margin-top:.1rem;font-size:.68rem;font-weight:600;
        color:var(--pub-accent,#89b4fa);overflow-wrap:anywhere}
      .mvmai-session-label{display:block;margin-top:.1rem;font-size:.68rem;color:var(--pub-fg2,#a6adc8);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .mvmai-session-edit{flex:1;min-width:0;padding:.28rem .4rem;border:1px solid var(--pub-accent,#89b4fa);
        border-radius:.3rem;background:var(--pub-bg,#1e1e2e);color:inherit;font:inherit;outline:none}
      .mvmai-session-row .mvmai-s-btn{opacity:.55;background:none;border:0;color:inherit;cursor:pointer;
        font-size:.82rem;padding:.15rem .3rem;flex-shrink:0}
      .mvmai-session-row .mvmai-s-btn:hover{opacity:1}
      .mvmai-session-actions{display:none}
      .mvmai-session-menu{position:absolute;z-index:50;min-width:10rem;max-width:calc(100% - .5rem);
        padding:.25rem;border:1px solid var(--pub-border,#45475a);border-radius:.5rem;
        background:var(--pub-surface1,#181825);box-shadow:0 .4rem 1.3rem rgba(0,0,0,.25)}
      .mvmai-session-menu[hidden]{display:none}
      .mvmai-session-menu button{display:block;width:100%;padding:.45rem .6rem;border:0;border-radius:.3rem;
        background:none;color:var(--pub-fg,#cdd6f4);font:inherit;font-size:.8rem;text-align:left;cursor:pointer}
      .mvmai-session-menu button:hover,.mvmai-session-menu button:focus-visible{background:var(--pub-surface2,#313244)}
      .mvmai-session-menu button:disabled{opacity:.5;cursor:default}
      .mvmai-no-sessions{color:var(--pub-dim,#6c7086);font-size:.78rem;padding:.7rem .5rem;text-align:center}
      .mvmai-exec-wrap{flex:1;min-width:0}
      .mvmai-exec-btn{width:100%;display:flex;align-items:center;justify-content:center;gap:.35rem;white-space:nowrap;
        overflow:hidden;text-overflow:ellipsis;
        padding:.4rem .5rem;border:1px solid var(--pub-border,#45475a);border-radius:.5rem;
        background:var(--pub-surface2,#313244);color:var(--pub-fg,#cdd6f4);cursor:pointer;font-size:.78rem}
      .mvmai-exec-btn.on{border-color:var(--pub-accent,#89b4fa);color:var(--pub-accent,#89b4fa)}
      .mvmai-exec-btn.auto{background:var(--pub-accent,#89b4fa);color:var(--pub-on-accent,var(--pub-surface1,#1e1e2e));border-color:var(--pub-accent,#89b4fa)}
      .mvmai-exec-menu{position:absolute;top:3rem;left:.6rem;width:240px;max-width:calc(100% - 1.2rem);z-index:40;
        background:var(--pub-surface1,#181825);border:1px solid var(--pub-border,#45475a);border-radius:.5rem;
        padding:.6rem;display:flex;flex-direction:column;gap:.5rem;font-size:.78rem}
      .mvmai-exec-menu[hidden]{display:none}
      .mvmai-exec-row{display:flex;align-items:flex-start;gap:.4rem;cursor:pointer;line-height:1.35;overflow-wrap:anywhere}
      .mvmai-exec-row input{margin-top:.15rem;flex-shrink:0;cursor:pointer}
      .mvmai-exec-mode-wrap{display:flex;flex-direction:column;gap:.4rem;padding-top:.4rem;
        border-top:1px solid var(--pub-border,#45475a)}
      .mvmai-exec-mode-wrap[hidden]{display:none}
      .mvmai-exec-mode-label{font-size:.72rem;color:var(--pub-dim,#6c7086)}
      .mvmai-projects-section{border-top:1px solid var(--pub-border,#45475a);padding-top:.4rem;margin-top:.4rem}
      .mvmai-projects-head{display:flex;align-items:center;justify-content:space-between;padding:.3rem .5rem;
        font-size:.68rem;font-weight:700;color:var(--pub-dim,#6c7086);text-transform:uppercase;letter-spacing:.05em}
      .mvmai-project-new-btn{background:none;border:0;color:inherit;font-size:1rem;cursor:pointer;padding:0 .3rem}
      .mvmai-project-row{display:flex;align-items:center;gap:.3rem;padding:.5rem .55rem;border-radius:.4rem;
        cursor:pointer;font-size:.82rem}
      .mvmai-project-row:hover,.mvmai-project-row.active{background:var(--pub-surface2,#313244)}
      .mvmai-project-row-title{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .mvmai-project-row .mvmai-s-btn{opacity:.55;background:none;border:0;color:inherit;cursor:pointer;
        font-size:.82rem;padding:.15rem .3rem;flex-shrink:0}
      .mvmai-project-row .mvmai-s-btn:hover{opacity:1}
      .mvmai-project-badge{margin-left:auto;font-size:.68rem;color:var(--pub-dim,#6c7086);white-space:nowrap;
        overflow:hidden;text-overflow:ellipsis;max-width:40%}
      .mvmai-sidebar-project-header{display:flex;flex-direction:column;gap:.3rem;padding:.5rem .5rem .4rem;
        border-bottom:1px solid var(--pub-border,#45475a);flex-shrink:0}
      .mvmai-sidebar-project-header[hidden]{display:none}
      .mvmai-sidebar-back{align-self:flex-start;background:none;border:0;color:var(--pub-accent,#89b4fa);
        cursor:pointer;font-size:.78rem;padding:.15rem .2rem}
      .mvmai-sidebar-project-title{font-size:.85rem;font-weight:700;padding:0 .2rem;overflow:hidden;
        text-overflow:ellipsis;white-space:nowrap}
      .mvmai-sidebar-filetree{flex-shrink:0;max-height:38%;overflow-y:auto;border-top:1px solid var(--pub-border,#45475a);
        padding:.4rem}
      .mvmai-sidebar-filetree[hidden]{display:none}
      .mvmai-sidebar-filetree.collapsed .mvmai-sidebar-filetree-body,
      .mvmai-sidebar-filetree.collapsed .mvmai-sidebar-filetree-hint{display:none}
      .mvmai-sidebar-filetree:empty{display:none;border-top:none;padding:0}
      .mvmai-sidebar-filetree-branch{font-size:.7rem;color:var(--pub-dim,#6c7086);padding:.1rem .4rem .3rem;
        display:block;text-decoration:none}
      a.mvmai-sidebar-filetree-branch-link{color:var(--pub-accent,#89b4fa);cursor:pointer}
      a.mvmai-sidebar-filetree-branch-link:hover{text-decoration:underline}
      .mvmai-sidebar-filetree-hint{font-size:.66rem;color:var(--pub-dim,#6c7086);opacity:.75;
        padding:0 .4rem .3rem;font-style:italic}
      .mvmai-ft-dir,.mvmai-ft-file{display:flex;align-items:center;gap:.3rem;padding:.3rem .4rem;border-radius:.35rem;
        font-size:.78rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      .mvmai-ft-dir{cursor:pointer}
      .mvmai-ft-dir:hover{background:var(--pub-surface2,#313244)}
      .mvmai-ft-name{flex:1;overflow:hidden;text-overflow:ellipsis}
      .mvmai-ft-children{padding-left:.7rem}
      .mvmai-ft-badge{font-size:.62rem;font-weight:700;padding:0 .3rem;border-radius:.3rem;flex-shrink:0}
      .mvmai-ft-badge.mvmai-ft-M{background:color-mix(in srgb,var(--pub-yellow,#e0a000) 20%,transparent);color:var(--pub-yellow,#e0a000)}
      .mvmai-ft-badge.mvmai-ft-A{background:color-mix(in srgb,var(--pub-green,#4cae5a) 20%,transparent);color:var(--pub-green,#4cae5a)}
      .mvmai-ft-badge.mvmai-ft-D{background:color-mix(in srgb,var(--pub-red,#e25555) 20%,transparent);color:var(--pub-red,#e25555)}
      .mvmai-ft-badge.mvmai-ft-U{background:rgba(127,127,127,.2);color:var(--pub-dim,#6c7086)}
      .mvmai-ft-badge.mvmai-ft-dir-badge{background:color-mix(in srgb,var(--pub-yellow,#e0a000) 25%,transparent);color:var(--pub-yellow,#e0a000);border-radius:1rem;
        min-width:1.1em;text-align:center}
      .mvmai-browse-row{padding:.5rem .55rem;cursor:pointer;font-size:.82rem;border-radius:.4rem}
      .mvmai-browse-row:hover{background:var(--pub-surface2,#313244)}
      .mvmai-pub-dialog-backdrop{position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:20;display:flex;
        align-items:center;justify-content:center}
      .mvmai-pub-dialog{background:var(--pub-surface1,#181825);border:1px solid var(--pub-border,#45475a);
        border-radius:.6rem;padding:1rem;width:88%;max-width:340px;max-height:75%;display:flex;flex-direction:column;
        gap:.6rem;overflow:hidden}
      .mvmai-pub-dialog-title{font-weight:700;font-size:.92rem}
      .mvmai-pub-dialog input,.mvmai-pub-dialog textarea{width:100%;box-sizing:border-box;background:var(--pub-surface2,#313244);
        color:var(--pub-fg,#cdd6f4);border:1px solid var(--pub-border,#45475a);border-radius:.4rem;
        padding:.4rem .55rem;font:inherit;font-size:.84rem}
      .mvmai-model-fields{display:flex;flex-direction:column;gap:.55rem}
      .mvmai-model-fields label{display:flex;flex-direction:column;gap:.25rem;font-size:.78rem}
      .mvmai-model-fields select{width:100%;box-sizing:border-box;background:var(--pub-surface2,#313244);
        color:var(--pub-fg,#cdd6f4);border:1px solid var(--pub-border,#45475a);border-radius:.4rem;
        padding:.4rem .55rem;font:inherit;font-size:.84rem}
      .mvmai-model-dialog .mvmai-pub-dialog{width:min(90vw,390px);max-width:none;padding:1.25rem;
        gap:1rem;border-radius:.9rem;box-shadow:0 20px 60px rgba(0,0,0,.3);overflow-y:auto}
      .mvmai-model-dialog .mvmai-pub-dialog-title{font-size:1.05rem;line-height:1.35}
      .mvmai-model-loading{display:flex;align-items:center;justify-content:center;gap:.7rem;
        min-height:5.5rem;color:var(--pub-fg2,#a6adc8);font-size:.82rem}
      .mvmai-model-loading[hidden]{display:none}
      .mvmai-model-spinner{width:1.2rem;height:1.2rem;border:2px solid var(--pub-border,#45475a);
        border-top-color:var(--pub-accent,#89b4fa);border-radius:50%;animation:mvmai-model-spin .7s linear infinite}
      @keyframes mvmai-model-spin{to{transform:rotate(360deg)}}
      .mvmai-model-dialog .mvmai-model-fields{gap:.85rem;flex-shrink:0}
      .mvmai-model-dialog .mvmai-model-fields[hidden],.mvmai-model-dialog .mvmai-pub-dialog-actions[hidden]{display:none}
      .mvmai-model-dialog .mvmai-model-fields label{gap:.4rem;font-size:.8rem;font-weight:600}
      .mvmai-model-dialog .mvmai-model-fields label[hidden]{display:none}
      .mvmai-model-dialog .mvmai-model-fields select{min-height:2.75rem;border-radius:.55rem;padding:.55rem .7rem}
      .mvmai-model-row{display:flex;align-items:flex-end;gap:.45rem}
      .mvmai-model-row[hidden]{display:none}
      .mvmai-model-row label{flex:1;min-width:0}
      .mvmai-model-row button{display:grid;place-items:center;min-width:2.75rem;height:2.75rem;
        color:var(--pub-fg,#cdd6f4);background:var(--pub-surface2,#313244);
        border:1px solid var(--pub-border,#45475a);border-radius:.55rem;cursor:pointer}
      .mvmai-model-row button[hidden]{display:none}
      .mvmai-model-row button:hover{background:var(--pub-surface3,var(--pub-surface1,#181825))}
      .mvmai-model-row button:focus-visible{outline:2px solid var(--pub-fg,#cdd6f4);outline-offset:2px}
      .mvmai-model-row button svg{width:1rem;height:1rem;fill:none;stroke:currentColor;stroke-width:1.75}
      .mvmai-model-preset-name input{min-height:2.5rem}
      .mvmai-model-name-actions{display:flex;justify-content:flex-end;gap:.45rem;margin-top:.45rem}
      .mvmai-model-name-actions button{min-height:2.5rem;padding:.45rem .8rem;border:0;border-radius:.5rem;
        font:inherit;font-size:.82rem;font-weight:600;cursor:pointer}
      .mvmai-model-name-actions button:hover{filter:brightness(1.1)}
      .mvmai-model-branch-status{color:var(--pub-fg,#cdd6f4);overflow-wrap:anywhere}
      .mvmai-model-preset-status{color:var(--pub-fg,#cdd6f4);font-size:.8rem;overflow-wrap:anywhere}
      .mvmai-model-dialog .mvmai-pub-dialog-actions{display:block}
      .mvmai-model-dialog .mvmai-model-confirm{width:100%;min-height:2.8rem;border:0;border-radius:.6rem;
        background:var(--pub-accent,#89b4fa);color:var(--pub-on-accent,var(--pub-surface1,#1e1e2e));font-size:.9rem;font-weight:700;
        cursor:pointer;transition:filter .15s,transform .15s}
      .mvmai-model-dialog .mvmai-model-confirm:hover:not(:disabled){filter:brightness(1.1);transform:translateY(-1px)}
      .mvmai-model-dialog .mvmai-model-confirm:focus-visible{outline:2px solid var(--pub-fg,#cdd6f4);outline-offset:3px}
      .mvmai-model-dialog .mvmai-model-confirm:disabled{opacity:.55;cursor:default}
      .mvmai-pub-dialog textarea{resize:vertical}
      .mvmai-pub-dialog-list{flex:1;overflow-y:auto;min-height:120px;border:1px solid var(--pub-border,#45475a);
        border-radius:.4rem}
      .mvmai-pub-dialog-path{font-size:.72rem;color:var(--pub-dim,#6c7086);font-family:monospace;overflow-wrap:anywhere}
      .mvmai-pub-dialog-hint{font-size:.72rem;color:var(--pub-dim,#6c7086)}
      .mvmai-pub-dialog-err{color:var(--pub-red,#f38ba8);font-size:.78rem}
      .mvmai-pub-dialog-actions{display:flex;gap:.5rem;justify-content:flex-end}
      .mvmai-branch-ask .mvmai-pub-dialog{width:min(90vw,380px);max-width:none;padding:1.25rem;gap:1rem;border-radius:.9rem;box-shadow:0 20px 60px rgba(0,0,0,.3)}
      .mvmai-branch-ask .mvmai-pub-dialog-title{font-size:1.05rem;line-height:1.35}
      .mvmai-branch-ask-rows{display:flex;flex-direction:column;gap:.45rem}
      .mvmai-branch-ask-row{display:flex;flex-direction:column;gap:.2rem;padding:.55rem .7rem;border-radius:.55rem;background:var(--pub-surface2,#313244)}
      .mvmai-branch-ask-label{font-size:.72rem;color:var(--pub-dim,#6c7086)}
      .mvmai-branch-ask-name{font:600 .88rem ui-monospace,monospace;overflow-wrap:anywhere;color:var(--pub-fg,#cdd6f4)}
      .mvmai-branch-ask .mvmai-pub-dialog-actions{flex-direction:column}
      .mvmai-branch-ask .mvmai-pub-dialog-actions button{width:100%;min-height:2.6rem;border:0;border-radius:.6rem;font:inherit;font-size:.88rem;font-weight:700;cursor:pointer;overflow-wrap:anywhere}
      @media (max-width:640px){
        .mvmai-session-row.mvmai-session-main{touch-action:pan-y}
        .mvmai-session-main .mvmai-session-text{transition:margin-right .18s ease}
        .mvmai-session-main.revealed .mvmai-session-text{margin-right:var(--mvmai-actions-width)}
        .mvmai-session-main .mvmai-session-actions{position:absolute;top:0;right:0;bottom:0;
          display:flex;width:var(--mvmai-actions-width);background:var(--pub-surface2,#313244);
          transform:translateX(100%);transition:transform .18s ease}
        .mvmai-session-main.revealed .mvmai-session-actions{transform:translateX(0)}
        .mvmai-session-main .mvmai-session-actions .mvmai-s-btn{flex:1;opacity:1;padding:0;
          border-left:1px solid var(--pub-border,#45475a);font-size:1rem}
        .mvmai-usage-list{flex-basis:10rem}
        .mvmai-usage-list.switchable{cursor:pointer;touch-action:manipulation}
        .mvmai-usage-list.switchable .mvmai-usage-bar{display:none}
        .mvmai-usage-list.switchable .mvmai-usage-bar.current{display:flex}
        .mvmai-usage-list.switchable .mvmai-usage-next{display:inline;position:relative;z-index:1;
          color:#111;font-size:1rem;line-height:1;flex-shrink:0}
        .mvmai-widget:not(.mvmai-desktop) .mvmai-inputbar{flex-wrap:wrap;gap:.5rem;padding:.65rem .75rem}
        .mvmai-widget:not(.mvmai-desktop) .mvmai-input{order:-1;flex:0 0 100%;min-width:0;min-height:3.6rem;
          max-height:35dvh;font-size:1rem}
        .mvmai-widget:not(.mvmai-desktop) .mvmai-app-btn,
        .mvmai-widget:not(.mvmai-desktop) .mvmai-attach,
        .mvmai-widget:not(.mvmai-desktop) .mvmai-stop,
        .mvmai-widget:not(.mvmai-desktop) .mvmai-send{min-height:2.2rem;height:2.2rem}
        .mvmai-widget:not(.mvmai-desktop) .mvmai-attach{width:2.2rem}
        .mvmai-widget:not(.mvmai-desktop) .mvmai-send,
        .mvmai-widget:not(.mvmai-desktop) .mvmai-stop{padding:0 .8rem;font-size:.82rem}
        .mvmai-widget:not(.mvmai-desktop) .mvmai-send{margin-left:auto}
      }
    `;
    document.head.appendChild(style);
  }

  function mount(root, opts) {
    opts = opts || {};
    injectStyles();
    var token = localStorage.getItem('apphub_token');
    if (!token) {
      root.innerHTML = '<div class="mvmai-login">' + esc(t('mvmai_pub_login_required')) + '</div>';
      if (opts.onNeedLogin) opts.onNeedLogin(root);
      return { destroy: function () {} };
    }

    var isDesktop = !!opts.isDesktopApp;
    var extensionBrowser = opts.browserExtension;
    var hasBrowserControls = isDesktop || !!extensionBrowser;
    var me = null;
    var publicPrefs = {};
    var history = [];       // {role, content, tool_calls?, tool_call_id?}
    var sending = false;
    var sessionId = null;
    // The provider and model the open chat is pinned to (shown to the administrator).
    var chatLabel = null;
    var chatProvider = null;
    var chatModel = null;
    var chatReasoningEffort = '';
    var chatPreset = null;
    var newProjectModel = null; // Confirmed choice for the next new chat.
    var draftPins = [];         // Connectors pinned to the new chat that has no first message yet.
    var pinsBySession = {};     // Connectors pinned to each saved chat.
    var projects = [];
    var activeProject = null;   // {id, name, path} — fixed at session creation
    var viewScope = 'all';      // what the sidebar lists: 'all' chats (home), 'none' (chats without a project) or 'project'
    var sessionsCache = [];
    var projectPoll = null;
    var providerPoll = null;
    var usagePoll = null;
    var browserPoll = null;
    var browserEvents = extensionBrowser ? new AbortController() : null;
    var titleRefreshTimer = null;
    var termPanel = null;    // the Premium terminal panel, once made
    var termLoading = null;
    var sessionMenuCleanup = null;
    var mobileSidebarCleanup = null;
    var openChatCleanup = null;
    var reviewCleanups = new Set();

    function api(path, options) {
      options = options || {};
      var headers = Object.assign(
        {'X-Pub-Token': token, 'Content-Type': 'application/json'},
        options.headers || {}
      );
      if (isDesktop) headers['X-MvmAI-Surface'] = 'desktop';
      if (extensionBrowser?.proof && (path === '/chat' || path.startsWith('/browser/'))) {
        headers['X-MvmAI-Browser'] = extensionBrowser.proof;
      }
      return (window.mvmAICredits?.fetch || fetch)(API + path, Object.assign({}, options, {headers: headers})).then(async function (response) {
        var data = await response.json().catch(function () { return {__invalidResponse: true}; });
        if (response.status === 401 && opts.onNeedLogin) opts.onNeedLogin(root);
        data.__status = response.status;
        return data;
      });
    }

    root.innerHTML = '<div class="mvmai-error">' + esc(t('mvmai_pub_thinking')) + '</div>';

    api('/me').then(function (data) {
      if (data.__status !== 200) {
        root.innerHTML = '<div class="mvmai-error">' + esc(t('mvmai_pub_unauthorized')) + '</div>';
        return;
      }
      me = data;
      if (isDesktop) { renderShell(); return; }
      fetch('/api/pub/apphub/me', {headers: {'X-Pub-Token': token}})
        .then(function (response) { return response.ok ? response.json() : {}; })
        .then(function (prefs) { publicPrefs = prefs; })
        .catch(function () {})
        .then(renderShell);
    });

    function formatMessageTime(seconds) {
      if (!seconds) return '';
      var date = new Date(Number(seconds) * 1000);
      if (isNaN(date.getTime())) return '';
      var prefs = isDesktop ? (window._vosSettings || {}) : publicPrefs;
      var options = {year: 'numeric', month: '2-digit', day: '2-digit'};
      if (isDesktop && prefs.timezone) options.timeZone = prefs.timezone;
      var parts;
      try { parts = new Intl.DateTimeFormat(uiLang() || undefined, options).formatToParts(date); }
      catch (_) { delete options.timeZone; parts = new Intl.DateTimeFormat(uiLang() || undefined, options).formatToParts(date); }
      var values = {};
      parts.forEach(function (part) { values[part.type] = part.value; });
      var format = prefs.date_format || 'DD/MM/YYYY';
      var dateText = format === 'YYYY-MM-DD' ? values.year + '-' + values.month + '-' + values.day
        : format === 'MM/DD/YYYY' ? values.month + '/' + values.day + '/' + values.year
        : values.day + '/' + values.month + '/' + values.year;
      var timeOptions = {hour: '2-digit', minute: '2-digit', hour12: prefs.time_format === '12'};
      if (options.timeZone) timeOptions.timeZone = options.timeZone;
      return dateText + ' ' + date.toLocaleTimeString(uiLang() || undefined, timeOptions);
    }

    function refreshMessageTimes() {
      root.querySelectorAll('.mvmai-msg-time').forEach(function (el) {
        el.textContent = formatMessageTime(Date.parse(el.dateTime) / 1000);
      });
    }
    if (isDesktop) window.addEventListener('settings-changed', refreshMessageTimes);

    // The app picker exists where the data bridge does; on the desktop of an
    // install without Premium it is still shown, locked, and opens the
    // Premium dialog. The public page never shows it without the bridge.
    function showAppPicker() {
      return !!(me.has_api_bridge || (isDesktop && !me.bridge_premium && window.mvmOS && window.mvmOS.premiumGate));
    }

    function modelWithReasoning(label, effort) {
      return effort === undefined ? label : label + ' · ' + t('mvmai_pub_reasoning_' + (effort || 'default'));
    }

    function messagePlaceholder() {
      return t('mvmai_pub_placeholder');
    }

    // The terminal panel of the desktop (Premium). With the setting on it is
    // a button; on an install without Premium it is still shown, locked, and
    // opens the Premium dialog. The public page never has it.
    function terminalButtonShown() {
      return !!(isDesktop && me.is_admin && (me.terminal || (!me.bridge_premium && window.mvmOS && window.mvmOS.premiumGate)));
    }

    function renderShell() {
      var desktopBody = isDesktop && window.mvmOS?.initMobileSidebar && root.closest('.window-body');
      var priceHint = '';
      if (me.credit_price) {
        priceHint = '<div class="mvmai-price">' + esc(t('mvmai_pub_price_hint', {
          price: me.credit_price, balance: me.credit_balance
        })) + '</div>';
      }
      root.innerHTML = `<div class="mvmai-widget${isDesktop ? ' mvmai-desktop' : ''}${desktopBody ? ' mvmai-native-sidebar' : ''}">
        <div class="mvmai-sidebar-backdrop"></div>
        <div class="mvmai-sidebar${desktopBody ? ' as-sidebar' : ''}">
          <div class="mvmai-sidebar-head">
            <button class="mvmai-new-chat">+ ${esc(t('mvmai_pub_new_chat'))}</button>
            ${me.is_admin ? `<div class="mvmai-exec-wrap">
              <button class="mvmai-exec-btn" type="button"><span>⚡</span><span class="mvmai-exec-state"></span></button>
              <div class="mvmai-exec-menu" hidden>
                <div class="mvmai-exec-mode-label">${esc(t('mvmai_pub_exec_mode_label'))}</div>
                <label class="mvmai-exec-row"><input type="radio" name="mvmai-pub-exec-mode" value="readonly"> ${esc(t('mvmai_pub_exec_off'))}</label>
                <label class="mvmai-exec-row"><input type="radio" name="mvmai-pub-exec-mode" value="confirm"> ${esc(t('mvmai_pub_exec_mode_confirm'))}</label>
                <label class="mvmai-exec-row"><input type="radio" name="mvmai-pub-exec-mode" value="auto"> ${esc(t('mvmai_pub_exec_mode_auto'))}</label>
                <div class="mvmai-exec-mode-label" style="margin-top:.6rem">${esc(t('mvmai_pub_branch_mode_label'))}</div>
                <select class="mvmai-branch-mode">
                  <option value="ask">${esc(t('mvmai_pub_branch_mode_ask'))}</option>
                  <option value="auto">${esc(t('mvmai_pub_branch_mode_auto'))}</option>
                  <option value="none">${esc(t('mvmai_pub_branch_mode_none'))}</option>
                </select>
              </div>
            </div>` : ''}
          </div>
          <div class="mvmai-sidebar-project-header" hidden>
            <button class="mvmai-sidebar-back" type="button">← ${esc(t('mvmai_pub_all_chats'))}</button>
            <span class="mvmai-sidebar-project-title"></span>
          </div>
          <div class="mvmai-sidebar-list"></div>
          <div class="mvmai-sidebar-toolbar">
            <span class="mvmai-toolbar-branch"></span>
            <div class="mvmai-filetree-nav" hidden><button class="mvmai-filetree-link" type="button" aria-expanded="false"></button></div>
            <div class="mvmai-archive-nav"><button class="mvmai-archive-link" type="button" aria-expanded="false"></button></div>
          </div>
          <div class="mvmai-archive-actions"><button class="mvmai-archive-delete-all" type="button" hidden>${esc(t('mvmai_pub_delete_all_archived'))}</button></div>
          <div class="mvmai-archive-list" hidden></div>
          <div class="mvmai-sidebar-filetree" hidden></div>
          ${me.is_admin ? `<div class="mvmai-projects-section">
            <div class="mvmai-projects-head">
              <span>${esc(t('mvmai_pub_projects_title'))}</span>
              <button class="mvmai-project-new-btn" type="button" title="${esc(t('mvmai_pub_new_project'))}">+</button>
            </div>
            <div class="mvmai-projects-list"></div>
          </div>` : ''}
        </div>
        <div class="mvmai-chat-col">
          <div class="mvmai-header">
            <button class="mvmai-hist-btn" title="${esc(t('mvmai_pub_history'))}">🕘</button>
            <span class="mvmai-header-title">🤖 ${esc(t('mvmai_pub_title'))}</span>
            ${me.is_admin ? '<span class="mvmai-badge">' + esc(t('mvmai_pub_admin_badge')) + '</span>' : ''}
            <span class="mvmai-project-badge" hidden></span>
            <button class="mvmai-gal-btn" type="button" title="${esc(t('mvmai_gal_title'))}">🖼</button>
            <button class="mvmai-mcp-btn" type="button" title="${esc(t('mvmai_mcp_title'))}">🔌</button>
            ${me.cli_login ? '<button class="mvmai-login-btn" type="button" title="' + esc(t('mvmai_login_btn')) + '">🔑</button>' : ''}
            ${hasBrowserControls ? '<button class="mvmai-browser-btn" type="button">' + esc(t('mvmai_browser_title')) + '</button>' : ''}
            ${terminalButtonShown() ? '<button class="mvmai-term-btn" type="button" title="' + esc(t('mvmai_pub_term_title')) + '">🖥</button>' : ''}
            ${priceHint}
          </div>
          <div class="mvmai-whereami" hidden></div>
          <div class="mvmai-list"></div>
          <div class="mvmai-queue" hidden></div>
          <div class="mvmai-chips" hidden></div>
          ${me.is_admin ? '<div class="mvmai-composer-model" hidden></div>' : ''}
          <div class="mvmai-archive-notice" hidden>${esc(t('mvmai_pub_archived_readonly'))}<button class="mvmai-archive-restore" type="button">${esc(t('mvmai_pub_restore'))}</button></div>
          <div class="mvmai-inputbar">
            ${showAppPicker() ? '<button class="mvmai-app-btn" type="button" title="' + esc(t('mvmai_pub_app_pick')) + '"><span class="mvmai-app-icon">🧩</span><span class="mvmai-app-name" hidden></span></button><div class="mvmai-app-pop" hidden></div>' : ''}
            <button class="mvmai-attach" type="button" title="${esc(t('mvmai_pub_attach'))}">📎</button>
            <input class="mvmai-file" type="file" multiple hidden>
            <textarea class="mvmai-input" rows="1" placeholder="${esc(messagePlaceholder())}"></textarea>
            <button class="mvmai-send">${esc(t('mvmai_pub_send'))}</button>
            <button class="mvmai-stop" type="button" hidden title="${esc(t('mvmai_pub_stop'))}">■</button>
          </div>
        </div>
      </div>`;

      var chatShell = root.querySelector('.mvmai-widget');
      var listEl = root.querySelector('.mvmai-list');
      var inputEl = root.querySelector('.mvmai-input');
      var composerModelEl = root.querySelector('.mvmai-composer-model');
      // Where the model and the usage live: in the footer (window footer on the
      // desktop, Apps Hub footer on the public page); on a phone between the
      // attach and send buttons, as the model with both limits under it; and
      // only when neither exists, in the row above the input.
      var footHost = null;
      var footRow = composerModelEl;
      if (footRow) {
        footHost = document.createElement('span');
        footHost.className = 'mvmai-foot';
        footHost.hidden = true;
        var phoneQuery = window.matchMedia('(max-width:640px)');
        var placeHost = function () {
          var footCustom = isDesktop
            ? (root.closest('.window') && root.closest('.window').querySelector('.window-footer-custom'))
            : document.querySelector('.mvm-ftr');
          var sendBtn = root.querySelector('.mvmai-send');
          var mode = phoneQuery.matches && sendBtn ? 'bar' : (footCustom ? 'foot' : 'row');
          footHost.classList.toggle('mvmai-foot-bar', mode === 'bar');
          footRow.hidden = mode !== 'row';
          if (mode === 'bar') { var inputBar = root.querySelector('.mvmai-inputbar'); inputBar.after(footHost); }
          else if (mode === 'foot') {
            if (isDesktop) footCustom.appendChild(footHost);
            else { footHost.style.cssText = 'order:-1;flex:1 1 auto;justify-content:flex-start;margin-right:auto'; footCustom.prepend(footHost); }
          } else footRow.appendChild(footHost);
        };
        placeHost();
        if (phoneQuery.addEventListener) phoneQuery.addEventListener('change', function () { placeHost(); refreshComposer(); });
        composerModelEl = footHost;
      }
      var sendEl = root.querySelector('.mvmai-send');
      var stopEl = root.querySelector('.mvmai-stop');
      var queueEl = root.querySelector('.mvmai-queue');
      var sidebarEl = root.querySelector('.mvmai-sidebar');
      var backdropEl = root.querySelector('.mvmai-sidebar-backdrop');
      var sidebarListEl = root.querySelector('.mvmai-sidebar-list');
      var archiveLinkEl = root.querySelector('.mvmai-archive-link');
      var archiveListEl = root.querySelector('.mvmai-archive-list');
      var archiveDeleteAllEl = root.querySelector('.mvmai-archive-delete-all');
      var archiveNoticeEl = root.querySelector('.mvmai-archive-notice');
      var archiveRestoreEl = root.querySelector('.mvmai-archive-restore');
      var archiveExpanded = false;
      var archivedSession = false;
      var usageProvider = null;
      var usageModel = null;
      var usageData = null;
      var usageFetchedAt = 0;
      var usageRequest = 0;
      var usageVisibleIndex = 0;
      // The last good reading per account: kept when a refresh fails, and kept in
      // the browser between visits, so the meter is there from the first moment of
      // a chat instead of appearing only when the first reading arrives.
      var USAGE_SAVED = 'mvmai_usage_v1';
      function loadUsageStore() {
        var out = {};
        try {
          var raw = JSON.parse(localStorage.getItem(USAGE_SAVED) || '{}');
          Object.keys(raw).forEach(function (k) {
            if (raw[k] && raw[k].data && Date.now() - raw[k].at < 86400000) out[k] = raw[k].data;
          });
        } catch (_) {}
        return out;
      }
      function saveUsage(key, data) {
        try {
          var raw = JSON.parse(localStorage.getItem(USAGE_SAVED) || '{}');
          raw[key] = {at: Date.now(), data: data};
          localStorage.setItem(USAGE_SAVED, JSON.stringify(raw));
        } catch (_) {}
      }
      var usageStore = loadUsageStore();
      var usageDisplayKey = null;
      var histBtn = root.querySelector('.mvmai-hist-btn');
      // When the header buttons do not fit (phones, narrow windows) they move
      // into a menu behind one button. The same elements are moved, so every
      // handler and state mark keeps working.
      (function () {
        var header = root.querySelector('.mvmai-header');
        var first = header && header.querySelector('.mvmai-gal-btn');
        if (!header || !first || !window.ResizeObserver) return;
        var items = ['.mvmai-gal-btn', '.mvmai-mcp-btn', '.mvmai-login-btn', '.mvmai-browser-btn', '.mvmai-term-btn']
          .map(function (sel) { return header.querySelector(sel); }).filter(Boolean);
        var moreBtn = document.createElement('button');
        moreBtn.type = 'button';
        moreBtn.className = 'mvmai-more-btn';
        moreBtn.textContent = '⋯';
        moreBtn.title = t('mvmai_more');
        moreBtn.setAttribute('aria-haspopup', 'true');
        var menu = document.createElement('div');
        menu.className = 'mvmai-more-menu';
        menu.hidden = true;
        first.before(moreBtn);
        header.appendChild(menu);
        items.forEach(function (btn) {
          if (btn.title && !btn.querySelector('.mvmai-more-label')) {
            var label = document.createElement('span');
            label.className = 'mvmai-more-label';
            label.textContent = btn.title;
            btn.appendChild(label);
          }
        });
        var collapsed = false;
        function place(toMenu) {
          items.forEach(function (btn) { if (toMenu) menu.appendChild(btn); else moreBtn.before(btn); });
          collapsed = toMenu;
          header.classList.toggle('mvmai-collapsed', toMenu);
          if (!toMenu) menu.hidden = true;
        }
        var busy = false;
        function fit() {
          if (busy || !root.isConnected) return;
          busy = true;
          place(false);
          if (header.scrollWidth > header.clientWidth + 1) place(true);
          busy = false;
        }
        new ResizeObserver(fit).observe(header);
        moreBtn.onclick = function (event) { event.stopPropagation(); menu.hidden = !menu.hidden; };
        menu.addEventListener('click', function (event) { if (event.target.closest('button')) setTimeout(function () { menu.hidden = true; }, 0); });
        document.addEventListener('click', function (event) {
          if (!menu.hidden && !menu.contains(event.target) && event.target !== moreBtn) menu.hidden = true;
        });
        fit();
      })();
      var newChatBtn = root.querySelector('.mvmai-new-chat');
      var appBtn = root.querySelector('.mvmai-app-btn');
      var appPop = root.querySelector('.mvmai-app-pop');
      var appKey = 'mvmai_app_' + (isDesktop ? 'desktop' : 'public');
      var chosenApp = null;
      var bridgeApps = null;

      // In a project with no chat opened, the composer stays hidden until an
      // existing chat is opened or a new one gets its model chosen.
      function projectStartState() { return !!(me.is_admin && !sessionId && !newProjectModel); }
      // Remember the latest chat configuration separately for each project and for chats without a project.
      function lastModelKey(project) { return 'mvmai_last_model_' + (project ? 'p_' + project.id : 'none'); }
      function readLastModel(project) {
        try { var v = JSON.parse(localStorage.getItem(lastModelKey(project)) || 'null'); return v && typeof v.provider === 'string' ? v : null; } catch (_) { return null; }
      }
      function rememberModel(project, provider, model, effort, preset) {
        try {
          localStorage.setItem(lastModelKey(project), JSON.stringify({provider: provider, model: model, reasoning_effort: effort, preset_id: preset?.id}));
        } catch (_) {}
      }
      function currentUsageProvider() {
        return chatProvider || (newProjectModel && newProjectModel.provider) || me.provider || null;
      }
      function currentUsageModel() {
        if (chatProvider) return chatModel || '';
        if (newProjectModel) return newProjectModel.model || '';
        return me.model || '';
      }
      var claudeAliases = {};
      var claudeCatalogRequest;
      function loadClaudeModels() {
        if (!claudeCatalogRequest) {
          claudeCatalogRequest = api('/model-options/cli-models', {
            method: 'POST', body: JSON.stringify({provider: 'claude-cli'})
          }).then(function (data) {
            claudeAliases = data.model_aliases || {};
            return data;
          });
        }
        return claudeCatalogRequest;
      }
      // An open chat keeps the provider it started with; a new one takes the
      // one chosen in the settings.
      function currentLabel() {
        if (!me || !me.is_admin) return null;
        var label = chatLabel || (newProjectModel && newProjectModel.label) || me.provider_label || null;
        if (label && currentUsageProvider() === 'claude-cli') {
          var model = currentUsageModel();
          var suffix = model ? ' · ' + model : '';
          if (label === 'Claude CLI' + suffix) {
            var resolved = claudeAliases[model];
            if (typeof resolved === 'string') return 'Claude CLI · ' + resolved;
            if (!claudeCatalogRequest && (sessionId || newProjectModel)) {
              loadClaudeModels().then(refreshComposer).catch(function () {});
            }
          }
        }
        return label;
      }

      function resetCountdown(timestamp) {
        var total = Math.max(0, Math.ceil((Number(timestamp) * 1000 - Date.now()) / 60000));
        var days = Math.floor(total / 1440);
        var hours = Math.floor(total % 1440 / 60);
        var minutes = total % 60;
        var parts = [];
        if (days) parts.push(days + t('mvmai_pub_usage_days'));
        if (hours) parts.push(hours + t('mvmai_pub_usage_hours'));
        parts.push(minutes + t('mvmai_pub_usage_minutes'));
        return parts.join(' ');
      }
      function usageBar(window, label) {
        if (!window || !Number.isFinite(Number(window.used_percent))) return null;
        var percent = Math.round(Number(window.used_percent));
        {
          var mini = document.createElement('span');
          mini.className = 'mvmai-usage-mini';
          var track = document.createElement('span');
          track.className = 'mvmai-usage-mini-track';
          var miniFill = document.createElement('span');
          miniFill.className = 'mvmai-usage-mini-fill';
          miniFill.style.clipPath = 'inset(0 ' + (100 - Math.max(0, Math.min(100, percent))) + '% 0 0)';
          track.appendChild(miniFill);
          mini.append(document.createTextNode(label + ' ' + percent + '%'), track);
          var tip = label + ' ' + percent + '%';
          if (window.resets_at) tip += ' · 🕒 ' + resetCountdown(window.resets_at);
          mini.title = tip;
          mini.setAttribute('role', 'progressbar');
          mini.setAttribute('aria-label', tip);
          mini.setAttribute('aria-valuemin', '0');
          mini.setAttribute('aria-valuemax', '100');
          mini.setAttribute('aria-valuenow', String(Math.max(0, Math.min(100, percent))));
          return mini;
        }
        var bar = document.createElement('span');
        bar.className = 'mvmai-usage-bar';
        var fill = document.createElement('span');
        fill.className = 'mvmai-usage-fill';
        fill.style.clipPath = 'inset(0 ' + (100 - Math.max(0, Math.min(100, percent))) + '% 0 0)';
        var name = document.createElement('span');
        name.className = 'mvmai-usage-window';
        name.textContent = label;
        var value = document.createElement('span');
        value.className = 'mvmai-usage-percent';
        value.textContent = percent + '%';
        var caption = document.createElement('span');
        caption.className = 'mvmai-usage-caption';
        caption.append(name, value);
        bar.append(fill, caption);
        var description = label + ' ' + percent + '%';
        if (window.resets_at) {
          var reset = document.createElement('span');
          reset.className = 'mvmai-usage-reset';
          reset.textContent = '🕒 ' + resetCountdown(window.resets_at);
          bar.appendChild(reset);
          description += ' ' + reset.textContent;
        }
        bar.setAttribute('role', 'progressbar');
        bar.setAttribute('aria-label', description);
        bar.setAttribute('aria-valuemin', '0');
        bar.setAttribute('aria-valuemax', '100');
        bar.setAttribute('aria-valuenow', String(Math.max(0, Math.min(100, percent))));
        bar.title = t('mvmai_pub_usage_used');
        return bar;
      }
      function usageKey() {
        var provider = currentUsageProvider();
        return provider + '|' + (provider === 'gemini-cli' ? currentUsageModel() : '');
      }
      function paintUsage() {
        // A refresh that fails or is still on its way never blanks the meter:
        // the last good reading stays until a new one replaces it.
        var data = usageData && !usageData.unavailable ? usageData : usageStore[usageKey()];
        if (!composerModelEl || composerModelEl.hidden || !data || data.hide) return;
        var models = data.models || [];
        var bars = currentUsageProvider() === 'gemini-cli'
          ? models.map(function (window) {
              return usageBar(window, models.length === 1 ? t('mvmai_pub_usage_day') : window.model_label);
            }).filter(Boolean)
          : [usageBar(data.five_hour, t('mvmai_pub_usage_five_hour')),
            usageBar(data.week, t('mvmai_pub_usage_week'))].filter(Boolean);
        if (bars.length) {
          var displayKey = [viewVersion, sessionId || 'new', currentUsageProvider(), currentUsageModel()].join(':');
          if (displayKey !== usageDisplayKey) { usageDisplayKey = displayKey; usageVisibleIndex = 0; }
          usageVisibleIndex %= bars.length;
          var list = document.createElement('span');
          list.className = 'mvmai-foot mvmai-usage-row';
          if (footHost && footHost.classList.contains('mvmai-foot-bar') && bars.length > 1) {
            // Phone: one limit next to the model, a tap shows the other one.
            var showOnly = function () { bars.forEach(function (bar, i) { bar.style.display = i === usageVisibleIndex ? '' : 'none'; }); };
            var tapNext = function () { usageVisibleIndex = (usageVisibleIndex + 1) % bars.length; showOnly(); };
            list.style.cursor = 'pointer';
            list.title = t('mvmai_pub_usage_switch');
            list.setAttribute('role', 'button');
            list.tabIndex = 0;
            list.onclick = tapNext;
            list.onkeydown = function (event) { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); tapNext(); } };
            showOnly();
          }
          bars.forEach(function (bar) { list.appendChild(bar); });
          composerModelEl.appendChild(list);
          return;
        } else {
          var unavailable = document.createElement('span');
          unavailable.textContent = t('mvmai_pub_usage_unavailable');
          composerModelEl.appendChild(unavailable);
        }
      }
      function updateUsage(force) {
        var provider = currentUsageProvider();
        var model = provider === 'gemini-cli' ? currentUsageModel() : '';
        if (!me.is_admin || archivedSession || !['claude-cli', 'codex-cli', 'gemini-cli'].includes(provider) || projectStartState()) {
          usageProvider = null; usageModel = null; usageData = null; usageRequest++;
          return;
        }
        if (provider !== usageProvider || model !== usageModel) {
          usageProvider = provider; usageModel = model; usageData = null; usageFetchedAt = 0; usageRequest++;
        }
        if (!force && Date.now() - usageFetchedAt < 60000) return;
        usageFetchedAt = Date.now();
        var request = ++usageRequest;
        api('/cli-usage?provider=' + encodeURIComponent(provider) + '&model=' + encodeURIComponent(model) +
          (force ? '&fresh=1' : '')).then(function (data) {
          if (request !== usageRequest || provider !== currentUsageProvider() ||
              model !== (provider === 'gemini-cli' ? currentUsageModel() : '') || !root.isConnected) return;
          usageData = data.__status === 200 ? data : {unavailable: true};
          if (data.__status === 200 && !data.unavailable) { usageStore[provider + '|' + model] = data; saveUsage(provider + '|' + model, data); }
          refreshComposer();
        }).catch(function () {
          if (request !== usageRequest || provider !== currentUsageProvider() ||
              model !== (provider === 'gemini-cli' ? currentUsageModel() : '') || !root.isConnected) return;
          usageData = {unavailable: true};
          refreshComposer();
        });
      }
      function refreshComposer() {
        paintMcp();
        var bar = root.querySelector('.mvmai-inputbar');
        if (bar) bar.style.display = (projectStartState() || archivedSession) ? 'none' : '';
        archiveNoticeEl.hidden = !archivedSession;
        if (termBtn) termBtn.hidden = archivedSession;
        if (archivedSession && termPanel) termPanel.setChat(null);
        inputEl.placeholder = messagePlaceholder();
        if (composerModelEl) {
          var label = currentLabel();
          composerModelEl.textContent = '';
          if (label) {
            var canChoose = me.is_admin && !archivedSession;
            var labelEl = document.createElement(canChoose ? 'button' : 'span');
            labelEl.className = 'mvmai-composer-label' + (canChoose ? ' mvmai-model-change' : '');
            var effort = ['codex-cli', 'claude-cli'].includes(currentUsageProvider())
              ? (chatProvider ? chatReasoningEffort : newProjectModel && newProjectModel.reasoning_effort)
              : undefined;
            var preset = newProjectModel?.preset || (sessionId ? chatPreset : null);
            var modelDescription = modelWithReasoning(label, preset?.reasoning_effort || effort);
            labelEl.textContent = preset ? preset.name : modelDescription;
            if (preset) labelEl.title = modelDescription;
            if (canChoose) {
              labelEl.type = 'button';
              if (!preset) labelEl.title = t(sessionId ? 'mvmai_pub_model_change_title' : 'mvmai_pub_model_confirm_title');
              labelEl.disabled = sending;
              labelEl.onclick = function () { chooseProjectModel(!!sessionId); };
            }
            composerModelEl.appendChild(labelEl);
          }
          composerModelEl.hidden = !label || archivedSession;
          updateUsage(false);
          paintUsage();
        }
      }
      refreshComposer();
      if (me.is_admin) usagePoll = setInterval(function () {
        if (!root.isConnected) { clearInterval(usagePoll); return; }
        if (!document.hidden) { refreshComposer(); }
      }, 60000);

      function paintAppBtn() {
        if (!appBtn) return;
        appBtn.classList.toggle('chosen', !!chosenApp);
        appBtn.querySelector('.mvmai-app-icon').textContent = chosenApp ? chosenApp.icon : '🧩';
        var nameEl = appBtn.querySelector('.mvmai-app-name');
        nameEl.hidden = !chosenApp;
        nameEl.textContent = chosenApp ? appName(chosenApp) : '';
        appBtn.title = chosenApp ? t('mvmai_pub_app_chosen', {name: appName(chosenApp)}) : t('mvmai_pub_app_pick');
      }

      function chooseApp(app) {
        chosenApp = app;
        paintAppBtn();
        appPop.hidden = true;
        inputEl.focus();
      }

      function renderAppPop() {
        appPop.innerHTML = '';
        var hint = document.createElement('div');
        hint.className = 'mvmai-app-hint';
        hint.textContent = bridgeApps && bridgeApps.length ? t('mvmai_pub_app_hint') : t('mvmai_pub_app_none_available');
        appPop.appendChild(hint);
        var items = [{id: '', icon: '💬', name: t('mvmai_pub_app_no_app')}].concat((bridgeApps || []).slice().sort(function (x, y) { return appName(x).localeCompare(appName(y)); }));
        items.forEach(function (app) {
          var b = document.createElement('button');
          b.type = 'button';
          b.className = 'mvmai-app-item' + ((chosenApp ? chosenApp.id : '') === app.id ? ' active' : '');
          b.innerHTML = '<span>' + esc(app.icon) + '</span><span>' + esc(appName(app)) + '</span>';
          b.addEventListener('click', function () { chooseApp(app.id ? app : null); });
          appPop.appendChild(b);
        });
      }

      function loadBridgeApps() {
        return api('/bridge-apps').then(function (data) {
          bridgeApps = data.__status === 200 ? (data.apps || []) : [];
          // The chosen app belongs to the chat it was chosen in; drop an old browser-wide choice.
          try { localStorage.removeItem(appKey); } catch (_) {}
        });
      }

      if (appBtn && !me.has_api_bridge) {
        window.mvmOS.premiumGate(appBtn, t('mvmai_pub_app_premium'));
      } else if (appBtn) {
        loadBridgeApps();
        appBtn.addEventListener('click', function (e) {
          e.stopPropagation();
          if (!appPop.hidden) { appPop.hidden = true; return; }
          (bridgeApps ? Promise.resolve() : loadBridgeApps()).then(function () {
            renderAppPop();
            appPop.hidden = false;
          });
        });
        appPop.addEventListener('click', function (e) { e.stopPropagation(); });
        document.addEventListener('click', function () { if (appPop) appPop.hidden = true; });
      }

      function refreshProviderMetadata() {
        if (!me.is_admin) return Promise.resolve();
        return api('/me').then(function (freshMe) {
          if (freshMe.__status !== 200) return;
          me = freshMe;
          refreshComposer();
        }, function () {
          // Keep the last metadata until a later refresh succeeds.
        });
      }

      // A search box over a short list of branches; the first entry means "no branch".
      function branchPicker(host, branches, value, onChange) {
        var current = value || '';
        var all = branches.slice();
        if (current && all.indexOf(current) < 0) all.unshift(current);
        host.innerHTML = '<input class="mvmai-branch-search" type="text" autocomplete="off" placeholder="' + esc(t('mvmai_pub_branch_search')) + '"><div class="mvmai-branch-list" role="listbox"></div>';
        var input = host.querySelector('.mvmai-branch-search'), list = host.querySelector('.mvmai-branch-list');
        function paint() {
          var q = input.value.trim().toLowerCase();
          list.textContent = '';
          function add(label, v, cls) {
            var b = document.createElement('button');
            b.type = 'button';
            b.className = 'mvmai-branch-item' + (cls ? ' ' + cls : '') + (current === v ? ' active' : '');
            b.setAttribute('role', 'option');
            b.setAttribute('aria-selected', String(current === v));
            b.textContent = label;
            b.onclick = function (e) { e.stopPropagation(); current = v; onChange(v); paint(); };
            list.appendChild(b);
          }
          if (!q) add(t('mvmai_pub_branch_none'), '', 'none');
          var shown = all.filter(function (x) { return !q || x.toLowerCase().indexOf(q) >= 0; });
          shown.forEach(function (x) { add('⎇ ' + x, x); });
          if (q && !shown.length) {
            var empty = document.createElement('div');
            empty.className = 'mvmai-branch-item';
            empty.textContent = t('mvmai_pub_branch_no_match');
            list.appendChild(empty);
          }
        }
        input.oninput = paint;
        paint();
        var saved = current && list.querySelector('.active');
        if (saved && list.clientHeight) {
          var listTop = list.getBoundingClientRect().top + list.clientTop;
          var savedTop = saved.getBoundingClientRect().top - listTop;
          if (savedTop + saved.offsetHeight > list.clientHeight) {
            list.scrollTop = savedTop - (list.clientHeight - saved.offsetHeight) / 2;
          }
        }
      }

      function chatBranch() {
        if (sessionId) {
          var row = sessionsCache.filter(function (x) { return x.id === sessionId; })[0];
          return row ? row.branch || '' : '';
        }
        return (newProjectModel && newProjectModel.branch) || '';
      }

      function checkoutBranch(project, branch) {
        return api('/projects/' + encodeURIComponent(project.id) + '/checkout', {
          method: 'POST', body: JSON.stringify({branch: branch, section_id: project.section_id || ''})
        });
      }

      function switchToBranch(project, branch) {
        if (project.locked_branch || activeProject !== project) return Promise.resolve(false);
        return checkoutBranch(project, branch).then(function (r) {
          if (r.__status !== 200 || r.error) {
            if (r.error !== 'branch_locked') addNote(t('mvmai_pub_branch_switch_failed', {error: r.error || r.__status}));
            return false;
          }
          if (activeProject && activeProject.id === project.id && (activeProject.section_id || '') === (project.section_id || '')) {
            currentBranch = branch;
            updateWhereBar();
            renderInlineFileTree(true);
          }
          addNote(t('mvmai_pub_branch_switched', {branch: branch}));
          return true;
        });
      }

      function closeBranchPop() {
        root.querySelectorAll('.mvmai-branch-pop').forEach(function (el) { el.remove(); });
      }
      function saveChatBranch(id, branch) {
        return api('/sessions/' + encodeURIComponent(id) + '/branch', {method: 'POST', body: JSON.stringify({branch: branch})}).then(function (result) {
          if (result.__status === 200) {
            var row = sessionsCache.find(function (s) { return s.id === id; });
            if (row) row.branch = result.branch;
            if (sessionId === id) updateWhereBar();
            refreshSessionList().catch(function () {});
          }
          return result;
        });
      }

      function openBranchWarn(anchor) {
        var want = chatBranch(), project = activeProject, branch = currentBranch, id = sessionId;
        if (!want || !branch || want === branch || !project || project.locked_branch) return;
        closeBranchPop();
        var pop = document.createElement('div');
        pop.className = 'mvmai-branch-pop';
        pop.innerHTML = '<div>' + esc(t('mvmai_pub_branch_warn_text', {now: branch})) + '</div>' +
          '<button type="button" class="mvmai-branch-pop-btn">⎇ <b></b></button>' +
          '<div>' + esc(t('mvmai_pub_branch_warn_hint')) + '</div>';
        pop.querySelector('b').textContent = want;
        var checkout = pop.querySelector('.mvmai-branch-pop-btn');
        checkout.onclick = function () { pop.remove(); switchToBranch(project, want); };
        if (me.is_admin && !archivedSession && (id || newProjectModel)) {
          var alt = document.createElement('div'), useCurrent = document.createElement('button');
          alt.className = 'mvmai-branch-pop-alt';
          useCurrent.type = 'button';
          useCurrent.className = 'mvmai-branch-pop-link';
          useCurrent.textContent = branch;
          useCurrent.setAttribute('aria-label', t('mvmai_pub_branch_warn_use_current', {branch: branch}));
          var label = t('mvmai_pub_branch_warn_use_current').split('{branch}');
          alt.append(label[0], useCurrent, label[1] || '');
          var status = document.createElement('div');
          status.hidden = true;
          status.setAttribute('role', 'status');
          pop.append(alt, status);
          useCurrent.onclick = function () {
            if (activeProject !== project || sessionId !== id || currentBranch !== branch) { pop.remove(); return; }
            if (!id) {
              newProjectModel.branch = branch;
              pop.remove();
              updateWhereBar();
              return;
            }
            checkout.disabled = useCurrent.disabled = true;
            status.hidden = true;
            saveChatBranch(id, branch).then(function (result) {
              if (result.__status !== 200) throw new Error(result.error);
              pop.remove();
            }).catch(function () {
              status.textContent = t('mvmai_pub_err');
              status.hidden = false;
              checkout.disabled = useCurrent.disabled = false;
            });
          };
        }
        var widget = root.querySelector('.mvmai-widget');
        widget.appendChild(pop);
        var wr = widget.getBoundingClientRect(), br = anchor.getBoundingClientRect();
        pop.style.top = (br.bottom - wr.top + 6) + 'px';
        pop.style.left = Math.max(8, Math.min(br.left - wr.left, wr.width - 272)) + 'px';
        pop.addEventListener('click', function (e) { e.stopPropagation(); });
        setTimeout(function () { document.addEventListener('click', closeBranchPop, {once: true}); }, 0);
      }

      // Opening a chat that belongs to another branch than the folder is on: ask, switch or ignore, as set.
      function checkBranchOnOpen(id) {
        var row = sessionsCache.filter(function (x) { return x.id === id; })[0];
        var project = activeProject;
        if (!me.is_admin || !row || !row.branch || !project || project.locked_branch || !project.path || archivedSession) return;
        if (chatContexts[id] && chatContexts[id].sending) return;
        Promise.all([api('/branch-settings'), api('/projects/' + encodeURIComponent(project.id) + '/branches' + sectionQuery(project, true))]).then(function (res) {
          var mode = res[0].__status === 200 ? res[0].mode : 'ask', info = res[1];
          if (mode === 'none' || sessionId !== id || activeProject !== project) return;
          if (info.__status !== 200 || !info.is_repo || info.error || !info.current) return;
          if (info.current === row.branch || (info.branches || []).indexOf(row.branch) < 0) return;
          currentBranch = info.current;
          updateWhereBar();
          if (mode === 'auto') { switchToBranch(project, row.branch); return; }
          var backdrop = document.createElement('div');
          backdrop.className = 'mvmai-pub-dialog-backdrop mvmai-branch-ask';
          backdrop.innerHTML = '<div class="mvmai-pub-dialog" role="dialog" aria-modal="true">' +
            '<div class="mvmai-pub-dialog-title"></div><div class="mvmai-branch-ask-rows">' +
            '<div class="mvmai-branch-ask-row"><span class="mvmai-branch-ask-label mvmai-ba-chat"></span><code class="mvmai-branch-ask-name mvmai-ba-chat-name"></code></div>' +
            '<div class="mvmai-branch-ask-row"><span class="mvmai-branch-ask-label mvmai-ba-now"></span><code class="mvmai-branch-ask-name mvmai-ba-now-name"></code></div></div>' +
            '<div class="mvmai-pub-dialog-actions"><button type="button" class="mvmai-confirm-yes"></button><button type="button" class="mvmai-confirm-no"></button></div></div>';
          backdrop.querySelector('.mvmai-pub-dialog-title').textContent = t('mvmai_pub_branch_ask_text');
          backdrop.querySelector('.mvmai-ba-chat').textContent = t('mvmai_pub_branch_ask_chat');
          backdrop.querySelector('.mvmai-ba-chat-name').textContent = row.branch;
          backdrop.querySelector('.mvmai-ba-now').textContent = t('mvmai_pub_branch_ask_now');
          backdrop.querySelector('.mvmai-ba-now-name').textContent = info.current;
          backdrop.querySelector('.mvmai-confirm-no').textContent = t('mvmai_pub_branch_ask_stay');
          backdrop.querySelector('.mvmai-confirm-yes').textContent = t('mvmai_pub_branch_ask_switch', {chat: row.branch});
          root.querySelector('.mvmai-widget').appendChild(backdrop);
          backdrop.querySelector('.mvmai-confirm-no').onclick = function () { backdrop.remove(); };
          backdrop.querySelector('.mvmai-confirm-yes').onclick = function () { backdrop.remove(); switchToBranch(project, row.branch); };
        });
      }

      // Change or remove the branch of one chat from its menu.
      function openBranchDialog(s) {
        if (!s.project_id || root.querySelector('.mvmai-branch-dialog')) return;
        var project = projectOfSession(s) || {id: s.project_id, path: ''};
        if (project.locked_branch) return;
        var backdrop = document.createElement('div');
        backdrop.className = 'mvmai-pub-dialog-backdrop mvmai-branch-dialog';
        backdrop.innerHTML = '<div class="mvmai-pub-dialog" role="dialog" aria-modal="true">' +
          '<div class="mvmai-pub-dialog-title"></div><div class="mvmai-branch-picker"><div class="mvmai-pub-dialog-hint"></div></div>' +
          '<div class="mvmai-pub-dialog-actions"><button type="button" class="mvmai-confirm-no"></button>' +
          '<button type="button" class="mvmai-confirm-yes" disabled></button></div></div>';
        backdrop.querySelector('.mvmai-pub-dialog-title').textContent = t('mvmai_pub_branch_dialog_title');
        backdrop.querySelector('.mvmai-confirm-no').textContent = t('mvmai_pub_cancel');
        var save = backdrop.querySelector('.mvmai-confirm-yes');
        save.textContent = t('mvmai_pub_branch_save');
        root.querySelector('.mvmai-widget').appendChild(backdrop);
        backdrop.querySelector('.mvmai-confirm-no').onclick = function () { backdrop.remove(); };
        var picked = s.branch || '';
        var host = backdrop.querySelector('.mvmai-branch-picker');
        api('/projects/' + encodeURIComponent(s.project_id) + '/branches' + sectionQuery(project, true)).then(function (info) {
          if (!backdrop.isConnected) return;
          if (info.__status !== 200 || !info.is_repo || info.error) {
            host.querySelector('.mvmai-pub-dialog-hint').textContent = t('mvmai_pub_git_not_repo');
            return;
          }
          branchPicker(host, info.branches || [], picked, function (v) { picked = v; });
          save.disabled = false;
        });
        save.onclick = function () {
          save.disabled = true;
          saveChatBranch(s.id, picked).then(function (r) {
            if (r.error === 'branch_locked') { backdrop.remove(); return; }
            if (r.__status !== 200) { save.disabled = false; return; }
            backdrop.remove();
          }).catch(function () { save.disabled = false; });
        };
      }

      function chooseProjectModel(switching) {
        switching = switching === true;
        if (!me.is_admin || root.querySelector('.mvmai-model-dialog')) return;
        if (archivedSession || sending || (switching ? !sessionId : !!sessionId)) return;
        var draftVersion = viewVersion;
        var draftProject = switching ? null : activeProject;
        var project = draftProject && (projects.find(function (p) { return p.id === draftProject.id; }) || draftProject);
        var selectedProject = null;
        var draftSection = draftProject && draftProject.section_id || '';
        var dialogTitle = t(switching ? 'mvmai_pub_model_change_title' : 'mvmai_pub_new_chat');
        var backdrop = document.createElement('div');
        backdrop.className = 'mvmai-pub-dialog-backdrop mvmai-model-dialog';
        backdrop.innerHTML = '<div class="mvmai-pub-dialog" role="dialog" aria-modal="true" aria-label="' + esc(dialogTitle) + '">' +
          '<div class="mvmai-pub-dialog-title">' + esc(dialogTitle) + '</div>' +
          (switching ? '' : '<div class="mvmai-model-fields mvmai-model-destination">' +
            '<label>' + esc(t('mvmai_pub_chat_project')) + '<select class="mvmai-model-project"></select></label>' +
            '<label hidden>' + esc(t('mvmai_pub_section_pick')) + '<select class="mvmai-model-section"></select></label></div>') +
          '<div class="mvmai-model-loading" role="status"><span class="mvmai-model-spinner"></span><span>' + esc(t('mvmai_pub_model_loading')) + '</span></div>' +
          '<div class="mvmai-model-fields mvmai-model-settings" hidden>' +
          '<div class="mvmai-model-row mvmai-model-provider-row"><label><span>' + esc(t('mvmai_pub_model_provider')) + '</span><select class="mvmai-model-provider"></select></label>' +
          '<button type="button" class="mvmai-model-preset-delete" hidden><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 3v7m4-7v7"/></svg></button></div>' +
          '<div class="mvmai-model-preset-status" role="status" hidden></div>' +
          '<div class="mvmai-model-row mvmai-model-value"><label>' + esc(t('mvmai_pub_model_model')) + '<select class="mvmai-model-select"></select></label></div>' +
          '<div class="mvmai-model-row mvmai-model-effort" hidden><label>' + esc(t('mvmai_pub_reasoning_effort')) + '<select></select></label>' +
          '<button type="button" class="mvmai-model-preset-save" hidden><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4h13l3 3v13H4zM8 4v6h8V4M8 20v-6h8v6"/></svg></button></div>' +
          '<form class="mvmai-model-preset-name" hidden><label>' + esc(t('mvmai_pub_model_preset_name')) + '<input required maxlength="80"></label>' +
          '<div class="mvmai-model-name-actions"><button type="button" class="mvmai-confirm-no">' + esc(t('mvmai_pub_cancel')) + '</button>' +
          '<button type="submit" class="mvmai-confirm-yes">' + esc(t('mvmai_pub_save')) + '</button></div></form>' +
          '<div class="mvmai-model-branch" hidden></div>' +
          (switching ? '' : '<div class="mvmai-model-connectors" hidden></div>') + '</div>' +
          '<div class="mvmai-pub-dialog-hint mvmai-model-status" hidden></div>' +
          '<div class="mvmai-pub-dialog-hint mvmai-model-branch-status" role="status" hidden></div>' +
          '<div class="mvmai-pub-dialog-actions" hidden>' +
          '<button type="button" class="mvmai-confirm-yes mvmai-model-confirm" disabled>' + esc(t(switching ? 'mvmai_pub_model_change_confirm' : 'mvmai_pub_model_confirm')) + '</button></div></div>';
        root.querySelector('.mvmai-widget').appendChild(backdrop);
        var loadingEl = backdrop.querySelector('.mvmai-model-loading');
        var fieldsEl = backdrop.querySelector('.mvmai-model-settings');
        var actionsEl = backdrop.querySelector('.mvmai-pub-dialog-actions');
        var providerSel = backdrop.querySelector('.mvmai-model-provider');
        var modelSel = backdrop.querySelector('.mvmai-model-select');
        var providerLabel = providerSel.parentElement.querySelector('span');
        var modelRow = backdrop.querySelector('.mvmai-model-value');
        var effortField = backdrop.querySelector('.mvmai-model-effort');
        var effortSel = effortField.querySelector('select');
        var savePresetBtn = backdrop.querySelector('.mvmai-model-preset-save');
        var deletePresetBtn = backdrop.querySelector('.mvmai-model-preset-delete');
        var presetNameForm = backdrop.querySelector('.mvmai-model-preset-name');
        var presetName = presetNameForm.querySelector('input');
        for (var [button, key] of [[savePresetBtn, 'mvmai_pub_model_preset_save'], [deletePresetBtn, 'mvmai_pub_model_preset_delete']]) {
          button.title = t(key);
          button.setAttribute('aria-label', button.title);
        }
        var statusEl = backdrop.querySelector('.mvmai-model-status');
        var presetStatusEl = backdrop.querySelector('.mvmai-model-preset-status');
        var confirmBtn = backdrop.querySelector('.mvmai-model-confirm');
        var catalog, requestSeq = 0;
        var modelLoading = true, branchLoading = false, confirming = false;
        var presets = [], presetGroup = document.createElement('optgroup'), selectedPreset = null;
        var presetState = null;
        var providerCatalogs = new Map();
        var presetChecks = new Map();
        var changingPresets = false;
        presetGroup.label = t('mvmai_pub_model_presets');
        var destinationEl = backdrop.querySelector('.mvmai-model-destination');
        var projectSel = backdrop.querySelector('.mvmai-model-project');
        var sectionSel = backdrop.querySelector('.mvmai-model-section');
        var branchHost = backdrop.querySelector('.mvmai-model-branch');
        var branchStatus = backdrop.querySelector('.mvmai-model-branch-status');
        var pickedBranch = '', folderBranch = '';
        // Connectors for the new chat: pinned to it, so it tries them first.
        var chosenPins = draftPins.slice();
        var connHost = backdrop.querySelector('.mvmai-model-connectors');
        function loadModalConnectors() {
          if (!connHost) return;
          api('/mcp/connectors').then(function (d) {
            if (!backdrop.isConnected || d.__status !== 200) return;
            var list = (d.connectors || []).filter(function (c) { return c.enabled; });
            connHost.replaceChildren();
            connHost.hidden = false;
            var title = document.createElement('div');
            title.className = 'mvmai-branch-label';
            title.textContent = '🔌 ' + t('mvmai_mcp_chat_connectors');
            connHost.appendChild(title);
            if (!list.length) {
              var none = document.createElement('div');
              none.className = 'mvmai-pub-dialog-hint';
              none.textContent = t('mvmai_mcp_chat_none');
              connHost.appendChild(none);
            }
            list.forEach(function (c) {
              var row = document.createElement('label');
              row.className = 'mvmai-mcp-pin';
              var box = document.createElement('input');
              box.type = 'checkbox';
              box.checked = chosenPins.indexOf(c.id) >= 0;
              box.onchange = function () {
                chosenPins = chosenPins.filter(function (x) { return x !== c.id; });
                if (box.checked) chosenPins.push(c.id);
              };
              row.appendChild(box);
              row.appendChild(document.createTextNode(c.name));
              connHost.appendChild(row);
            });
            var manage = document.createElement('button');
            manage.type = 'button';
            manage.textContent = t('mvmai_mcp_manage');
            manage.onclick = function () { openConnectors({onClose: loadModalConnectors}); };
            connHost.appendChild(manage);
          });
        }
        loadModalConnectors();
        function updateConfirm() {
          actionsEl.hidden = modelLoading || !presetNameForm.hidden;
          confirmBtn.disabled = modelLoading || branchLoading || confirming || changingPresets || !presetNameForm.hidden ||
            (selectedPreset && presetState !== 'available');
        }
        function loadBranches() {
          var target = selectedProject;
          var locked = target && target.locked_branch;
          branchStatus.hidden = true;
          pickedBranch = '';
          folderBranch = '';
          branchLoading = !!(target && target.path && !locked);
          updateConfirm();
          branchHost.replaceChildren();
          branchHost.hidden = !locked;
          branchHost.classList.toggle('mvmai-branch-locked', !!locked);
          if (locked) {
            branchHost.textContent = t('mvmai_pub_lock_to_branch') + ' ' + locked;
          }
          if (!branchLoading) return;
          api('/projects/' + encodeURIComponent(target.id) + '/branches' + sectionQuery(target, true)).then(function (info) {
            if (!backdrop.isConnected || selectedProject !== target || info.__status !== 200 || !info.is_repo || info.error) return;
            folderBranch = info.current || '';
            if (newProjectModel && draftProject?.id === target.id && draftSection === (target.section_id || '')) {
              pickedBranch = newProjectModel.branch || '';
            }
            branchHost.hidden = false;
            branchHost.innerHTML = '<div class="mvmai-branch-label">' + esc(t('mvmai_pub_branch_label')) + '</div><div class="mvmai-branch-picker"></div>';
            branchPicker(branchHost.querySelector('.mvmai-branch-picker'), info.branches || [], pickedBranch, function (v) { pickedBranch = v; });
          }).catch(function () {}).finally(function () {
            if (!backdrop.isConnected || selectedProject !== target) return;
            branchLoading = false;
            updateConfirm();
          });
        }
        function selectDestination(sectionId) {
          var sections = project?.sections || [];
          sectionSel.parentElement.hidden = !sections.length;
          sectionSel.replaceChildren();
          if (sections.length) {
            sectionSel.add(new Option(mainLabel(project), ''));
            sections.forEach(function (section) { sectionSel.add(new Option(section.name, section.id)); });
          }
          selectedProject = withSection(project, sectionId);
          sectionSel.value = selectedProject?.section_id || '';
          loadBranches();
        }
        if (projectSel) {
          function renderProjectOptions() {
            projectSel.replaceChildren(new Option(t('mvmai_pub_no_project'), ''));
            projects.forEach(function (item) { projectSel.add(new Option(item.name, item.id)); });
            if (project && !projects.some(function (item) { return item.id === project.id; })) {
              projectSel.add(new Option(project.name, project.id));
            }
            projectSel.value = project?.id || '';
          }
          renderProjectOptions();
          if (!projects.length) projectsReady.then(function () {
            if (backdrop.isConnected) renderProjectOptions();
          }).catch(function () {});
          projectSel.onchange = function () {
            project = projects.find(function (item) { return item.id === projectSel.value; }) || null;
            selectDestination(project?.id === draftProject?.id && newProjectModel ? draftSection : '');
            if (catalog) loadPreferredModel();
          };
          sectionSel.onchange = function () {
            selectedProject = withSection(project, sectionSel.value);
            loadBranches();
          };
          selectDestination(newProjectModel ? draftSection : '');
        }
        function setLoading(busy) {
          modelLoading = busy;
          loadingEl.hidden = !busy;
          fieldsEl.hidden = busy;
          providerSel.disabled = busy;
          modelSel.disabled = busy;
          updateConfirm();
          if (busy) statusEl.hidden = true;
        }
        function labelFor(provider, model) {
          var option = Array.from(providerSel.options).find(function (item) { return item.value === provider; });
          var name = option ? option.textContent : provider;
          if (provider === 'claude-cli' && Object.hasOwn(claudeAliases, model)) model = claudeAliases[model];
          return name + (model ? ' · ' + model : '');
        }
        function providerCatalog(provider) {
          if (!providerCatalogs.has(provider)) {
            var cli = (catalog.cli_providers || []).find(function (entry) { return entry.id === provider; });
            if (cli && !cli.models_dynamic) {
              providerCatalogs.set(provider, Promise.resolve({models: cli.model_choices || [], __status: 200}));
            } else {
              var path = cli ? '/model-options/cli-models' : '/model-options/models';
              var request = api(path, {method: 'POST', body: JSON.stringify({provider: provider})}).then(function (data) {
                if (provider === 'claude-cli' && data.__status === 200) claudeAliases = data.model_aliases || {};
                return data;
              }).catch(function () { return {}; });
              if (provider === 'claude-cli') claudeCatalogRequest = request;
              providerCatalogs.set(provider, request);
            }
          }
          return providerCatalogs.get(provider);
        }
        async function checkPreset(preset) {
          var cli = (catalog.cli_providers || []).find(function (entry) { return entry.id === preset.provider; });
          if (!cli && !(catalog.api_providers || []).some(function (entry) { return entry.id === preset.provider; })) return 'missing';
          if (catalog.fixed_connection && (preset.provider !== catalog.provider || preset.model !== catalog.model)) return 'connection';
          if (preset.reasoning_effort && !(cli?.reasoning_efforts || []).includes(preset.reasoning_effort)) return 'missing';
          if (!preset.model && !preset.reasoning_effort) return 'available';
          var data = await providerCatalog(preset.provider);
          if (data.__status !== 200 || data.catalog_available === false || !Array.isArray(data.models)) return 'unverified';
          var aliases = data.model_aliases || {};
          if (preset.model && cli && !cli.models_dynamic && !data.models.length) return 'unverified';
          if (preset.model && !data.models.includes(preset.model) && !Object.hasOwn(aliases, preset.model) &&
              !Object.values(aliases).includes(preset.model)) return 'missing';
          var levels = data.reasoning_by_model?.[preset.model] || data.reasoning_by_model?.[aliases[preset.model]];
          return preset.reasoning_effort && Array.isArray(levels) && !levels.includes(preset.reasoning_effort) ? 'missing' : 'available';
        }
        function showPresetState(state) {
          presetState = state;
          presetStatusEl.hidden = !state || state === 'available';
          if (!presetStatusEl.hidden) {
            presetStatusEl.textContent = t(state === 'checking' ? 'mvmai_pub_model_loading' : 'mvmai_pub_model_preset_' + state);
          }
          updateConfirm();
        }
        function renderPresetOptions() {
          presetGroup.replaceChildren();
          presets.forEach(function (preset) { presetGroup.appendChild(new Option(preset.name, 'preset:' + preset.id)); });
          presetGroup.hidden = !presets.length;
        }
        function selectPreset(preset) {
          var seq = ++requestSeq;
          presetNameForm.hidden = true;
          selectedPreset = preset;
          providerSel.value = 'preset:' + preset.id;
          providerLabel.textContent = t('mvmai_pub_model_model');
          modelRow.hidden = effortField.hidden = savePresetBtn.hidden = true;
          deletePresetBtn.hidden = false;
          statusEl.hidden = true;
          showPresetState('checking');
          setLoading(false);
          (presetChecks.get(preset.id) || checkPreset(preset)).then(function (state) {
            if (seq === requestSeq && backdrop.isConnected) showPresetState(state);
          });
        }
        function manualChoice() {
          return {provider: providerSel.value, model: modelSel.value, reasoning_effort: effortSel.value};
        }
        function updatePresetMatch(matchAutomatically) {
          presetNameForm.hidden = true;
          updateConfirm();
          var choice = manualChoice();
          var existing = presets.find(function (preset) {
            return preset.provider === choice.provider && preset.model === choice.model &&
              preset.reasoning_effort === choice.reasoning_effort;
          });
          if (existing && matchAutomatically) {
            var focus = modelRow.contains(document.activeElement) || effortField.contains(document.activeElement);
            selectPreset(existing);
            if (focus) providerSel.focus();
            return;
          }
          (effortField.hidden ? modelRow : effortField).appendChild(savePresetBtn);
          savePresetBtn.hidden = !choice.provider || !!existing;
        }
        async function changePresetLibrary(path, options, apply) {
          changingPresets = true;
          updateConfirm();
          fieldsEl.inert = true;
          if (destinationEl) destinationEl.inert = true;
          statusEl.hidden = true;
          try {
            var response = await api(path, options);
            if (!backdrop.isConnected) return;
            if (response.__status !== 200) throw new Error('model_preset');
            apply(response);
          } catch (_) {
            statusEl.textContent = t('mvmai_pub_err');
            statusEl.hidden = false;
          } finally {
            changingPresets = false;
            fieldsEl.inert = false;
            if (destinationEl) destinationEl.inert = false;
            updateConfirm();
            if (backdrop.isConnected) (presetNameForm.hidden ? providerSel : presetName).focus();
          }
        }
        savePresetBtn.onclick = function () {
          presetNameForm.hidden = false;
          presetName.value = '';
          updateConfirm();
          presetName.focus();
        };
        function cancelPresetName() {
          presetNameForm.hidden = true;
          updateConfirm();
          savePresetBtn.focus();
        }
        presetNameForm.querySelector('.mvmai-confirm-no').onclick = cancelPresetName;
        presetName.onkeydown = function (event) {
          if (event.key === 'Escape') { event.preventDefault(); cancelPresetName(); }
        };
        presetNameForm.onsubmit = function (event) {
          event.preventDefault();
          var name = presetName.value.trim();
          if (!name) { presetName.value = ''; presetName.reportValidity(); return; }
          changePresetLibrary('/model-presets', {method: 'POST', body: JSON.stringify({...manualChoice(), name: name})}, function (data) {
            if (!presets.some(function (preset) { return preset.id === data.preset.id; })) presets.push(data.preset);
            renderPresetOptions();
            selectPreset(data.preset);
          });
        };
        deletePresetBtn.onclick = function () {
          var preset = selectedPreset;
          if (!preset) return;
          var available = presetState === 'available';
          changePresetLibrary('/model-presets/' + encodeURIComponent(preset.id), {method: 'DELETE'}, function () {
            presets = presets.filter(function (item) { return item.id !== preset.id; });
            presetChecks.delete(preset.id);
            renderPresetOptions();
            if (chatPreset?.id === preset.id) chatPreset = null;
            if (newProjectModel?.preset?.id === preset.id) newProjectModel.preset = null;
            Object.values(chatContexts).forEach(function (ctx) {
              if (ctx.chatPreset?.id === preset.id) ctx.chatPreset = null;
            });
            refreshComposer();
            providerSel.value = preset.provider;
            if (!providerSel.value && providerSel.options.length) {
              providerSel.value = Array.from(providerSel.options).find(function (item) { return item.parentElement !== presetGroup; })?.value || '';
            }
            var keep = available && providerSel.value === preset.provider;
            loadModels(keep ? preset.model : '', keep ? preset.reasoning_effort : '');
          });
        };
        function loadModels(current, effort, matchAutomatically = false) {
          selectedPreset = null;
          showPresetState(null);
          presetNameForm.hidden = true;
          providerLabel.textContent = t('mvmai_pub_model_provider');
          modelRow.hidden = false;
          deletePresetBtn.hidden = savePresetBtn.hidden = true;
          var seq = ++requestSeq, provider = providerSel.value;
          setLoading(true);
          statusEl.hidden = true;
          modelSel.innerHTML = '';
          var cli = (catalog.cli_providers || []).filter(function (p) { return p.id === provider; })[0];
          function finish(models, failed, reasoningByModel = {}, aliases = {}) {
            if (seq !== requestSeq || !backdrop.isConnected) return;
            if (!switching && current && Object.hasOwn(aliases, current)) current = aliases[current];
            function addModel(value) {
              var label = value || t('mvmai_pub_model_default');
              if (Object.hasOwn(aliases, value)) label += ' · ' + aliases[value];
              modelSel.add(new Option(label, value));
            }
            modelSel.innerHTML = '';
            addModel('');
            models.forEach(addModel);
            if (current && !models.includes(current)) addModel(current);
            modelSel.value = current || '';
            function updateEfforts(selected) {
              var levels = Object.hasOwn(reasoningByModel, modelSel.value)
                ? reasoningByModel[modelSel.value] : (cli && cli.reasoning_efforts) || [];
              effortSel.replaceChildren(new Option(t('mvmai_pub_reasoning_default'), ''));
              levels.forEach(function (level) {
                effortSel.add(new Option(t('mvmai_pub_reasoning_' + level), level));
              });
              effortSel.value = levels.includes(selected) ? selected : '';
              effortField.hidden = !levels.length;
            }
            modelSel.onchange = function () {
              updateEfforts(effortSel.value);
              updatePresetMatch(true);
            };
            effortSel.onchange = function () { updatePresetMatch(true); };
            updateEfforts(effort);
            setLoading(false);
            statusEl.textContent = failed ? t('mvmai_pub_model_failed') : '';
            statusEl.hidden = !failed;
            updatePresetMatch(matchAutomatically);
          }
          providerCatalog(provider).then(function (data) {
            finish(data.models || [], data.__status !== 200 || (cli && !(data.models || []).length), data.reasoning_by_model, data.model_aliases);
          }).catch(function () {
            finish([], true);
          });
        }
        function loadPreferredModel() {
          var draft = selectedProject?.id === draftProject?.id ? newProjectModel : null;
          var last = (switching || draft) ? null : readLastModel(selectedProject);
          var knownProviders = (catalog.cli_providers || []).concat(catalog.api_providers || []);
          if (last && !knownProviders.some(function (item) { return item.id === last.provider; })) last = null;
          var presetId = switching ? chatPreset?.id : draft?.preset?.id || last?.preset_id;
          var preset = presets.find(function (item) { return item.id === presetId; });
          if (preset) { selectPreset(preset); return; }
          var preferred = switching ? {provider: chatProvider, model: chatModel, reasoning_effort: chatReasoningEffort}
            : draft || last || catalog;
          providerSel.value = preferred.provider;
          if (!providerSel.value) providerSel.value = knownProviders[0]?.id || '';
          var matches = providerSel.value === preferred.provider;
          loadModels(matches ? preferred.model || '' : '', matches ? preferred.reasoning_effort || '' : '');
        }
        api('/model-options').then(function (data) {
          if (!backdrop.isConnected) return;
          if (data.__status !== 200) {
            loadingEl.hidden = true;
            statusEl.textContent = t('mvmai_pub_err'); statusEl.hidden = false;
            return;
          }
          catalog = data;
          presets = data.presets || [];
          providerSel.appendChild(presetGroup);
          renderPresetOptions();
          function group(label, providers) {
            if (!providers.length) return;
            var g = document.createElement('optgroup'); g.label = label;
            providers.forEach(function (p) {
              var o = document.createElement('option'); o.value = p.id; o.textContent = p.name; g.appendChild(o);
            });
            providerSel.appendChild(g);
          }
          group(t('mvmai_pub_model_cli_group'), data.cli_providers || []);
          group(t('mvmai_pub_model_api_group'), data.api_providers || []);
          presets.forEach(function (preset) { presetChecks.set(preset.id, checkPreset(preset)); });
          providerSel.onchange = function () {
            var value = providerSel.value;
            var preset = presets.find(function (item) { return 'preset:' + item.id === value; });
            if (preset) { selectPreset(preset); return; }
            var previous = selectedPreset;
            var sameProvider = previous?.provider === value;
            var keep = sameProvider && presetState === 'available';
            loadModels(keep ? previous.model : '', keep ? previous.reasoning_effort : '', !sameProvider);
          };
          loadPreferredModel();
          confirmBtn.onclick = function () {
            var preset = selectedPreset;
            var {provider, model, reasoning_effort: effort} = preset || manualChoice();
            if (switching) {
              if (provider === chatProvider && model === (chatModel || '') && effort === chatReasoningEffort && preset?.id === chatPreset?.id) {
                backdrop.remove();
                inputEl.focus();
                return;
              }
              var switchContext = saveChatContext();
              var switchId = sessionId;
              confirming = true;
              fieldsEl.inert = true;
              updateConfirm();
              api('/sessions/' + encodeURIComponent(switchId) + '/model', {method: 'POST', body: JSON.stringify({
                provider: provider, model: model, reasoning_effort: effort, preset_id: preset?.id || '', messages: switchContext.history
              })}).then(function (result) {
                if (result.__status !== 200) {
                  statusEl.textContent = t(result.error === 'chat_busy' || result.error === 'chat_changed' ? 'mvmai_pub_model_change_busy' : 'mvmai_pub_model_change_failed');
                  statusEl.hidden = false; return;
                }
                if (result.unchanged) {
                  backdrop.remove();
                  if (switchContext === chatContext) inputEl.focus();
                  return;
                }
                if (result.marker) {
                  switchContext.history.push(result.marker);
                  addModelSwitchNote(result.marker, switchContext);
                }
                switchContext.chatProvider = result.provider;
                switchContext.chatModel = result.model;
                switchContext.chatReasoningEffort = result.reasoning_effort || '';
                switchContext.chatPreset = result.model_preset || null;
                switchContext.chatLabel = result.provider_label;
                rememberModel(switchContext.activeProject, result.provider, result.model, switchContext.chatReasoningEffort, switchContext.chatPreset);
                backdrop.remove();
                syncChatContext(switchContext);
                refreshSessionList();
                if (switchContext === chatContext) inputEl.focus();
              }).catch(function () {
                statusEl.textContent = t('mvmai_pub_model_change_failed');
                statusEl.hidden = false;
              }).finally(function () {
                confirming = false;
                fieldsEl.inert = false;
                updateConfirm();
              });
              return;
            }
            var target = selectedProject;
            var checkout = target && target.path && (target.locked_branch || (pickedBranch !== folderBranch && pickedBranch));
            var finishNew = function () {
              if (!backdrop.isConnected || viewVersion !== draftVersion) return;
              var projectChanged = target?.id !== activeProject?.id;
              if (target !== activeProject) {
                activeProject = target;
                currentBranch = '';
              }
              if (projectChanged) {
                viewScope = target ? 'project' : 'none';
                refreshSessionList();
              }
              if (target) currentBranch = checkout || folderBranch || currentBranch;
              newProjectModel = {provider: provider, model: model, reasoning_effort: effort, label: labelFor(provider, model), branch: pickedBranch, preset: preset};
              draftPins = chosenPins.slice();
              if (chatContext) chatContext.draftPins = draftPins;
              rememberModel(target, provider, model, effort, preset);
              applyScopeChrome();
              backdrop.remove(); refreshComposer(); showWelcome(); inputEl.focus();
            };
            if (!checkout) { finishNew(); return; }
            confirming = true;
            updateConfirm();
            destinationEl.inert = true;
            fieldsEl.inert = true;
            branchStatus.hidden = true;
            checkoutBranch(target, checkout).then(function (result) {
              if (result.__status !== 200 || result.error) throw new Error(result.error || result.__status);
              finishNew();
            }).catch(function (error) {
              if (!backdrop.isConnected || viewVersion !== draftVersion) return;
              branchStatus.textContent = t('mvmai_pub_branch_switch_failed', {error: error.message});
              branchStatus.hidden = false;
              fieldsEl.inert = false;
              destinationEl.inert = false;
              confirming = false;
              updateConfirm();
            });
          };
        }).catch(function () {
          if (!backdrop.isConnected) return;
          loadingEl.hidden = true;
          statusEl.textContent = t('mvmai_pub_err'); statusEl.hidden = false;
        });
      }

      // The work is done by the Premium code (premium/public/terminal.js),
      // fetched only when the server says the setting is on.
      var termBtn = root.querySelector('.mvmai-term-btn');
      function loadTerminalCode() {
        if (window.MvmaiPremium && window.MvmaiPremium.createTerminal) return Promise.resolve();
        if (termLoading) return termLoading;
        termLoading = fetch(window.asset(API + '/premium/terminal.js'), {headers: {'X-Pub-Token': token, 'X-MvmAI-Surface': 'desktop'}, cache: 'no-store'}).then(function (r) {
          if (!r.ok) throw new Error(String(r.status));
          return r.text();
        }).then(function (code) {
          var script = document.createElement('script');
          script.textContent = code;
          document.head.appendChild(script);
          script.remove();
        });
        termLoading.catch(function () { termLoading = null; });
        return termLoading;
      }
      function terminalPanel() {
        if (termPanel) return termPanel;
        termPanel = window.MvmaiPremium.createTerminal({
          widgetEl: root.querySelector('.mvmai-widget'),
          colEl: root.querySelector('.mvmai-chat-col'),
          toggleEl: termBtn,
          t: t,
          getProject: function () { return activeProject; },
        });
        return termPanel;
      }
      if (termBtn) {
        if (me.terminal) {
          termBtn.onclick = function () {
            loadTerminalCode().then(function () { terminalPanel().toggle(); }).catch(function () { addNote(t('mvmai_pub_err')); });
          };
          // A chat with a pinned terminal shows it at once.
          loadTerminalCode().then(function () { terminalPanel().setChat(sessionId); }).catch(function () {});
        } else {
          window.mvmOS.premiumGate(termBtn, t('mvmai_pub_term_premium'));
        }
      }

      // ── Gallery ──────────────────────────────────────────────────────────
      // Every file the user sent or the model offered, over all chats: pictures
      // as a grid, anything else as a list to download. Free for everyone; each
      // person sees only their own files.
      var galBtn = root.querySelector('.mvmai-gal-btn');
      function galSize(n) {
        if (n < 1024) return n + ' B';
        if (n < 1048576) return (n / 1024).toFixed(0) + ' KB';
        return (n / 1048576).toFixed(1) + ' MB';
      }
      function openGallery() {
        var widget = root.querySelector('.mvmai-widget');
        if (widget.querySelector('.mvmai-gal')) return;
        var panel = document.createElement('div');
        panel.className = 'mvmai-gal';
        panel.innerHTML = '<div class="mvmai-gal-head"><b>🖼 ' + esc(t('mvmai_gal_title')) + '</b><div class="mvmai-gal-tabs"></div>' +
          '<button class="mvmai-gal-close" type="button">✕ ' + esc(t('mvmai_gal_close')) + '</button></div><div class="mvmai-gal-body"></div>';
        widget.appendChild(panel);
        var bodyEl = panel.querySelector('.mvmai-gal-body');
        var tabsEl = panel.querySelector('.mvmai-gal-tabs');
        var items = [], filter = 'all', urls = [], othersExpanded = false;
        var galleryProject = activeProject;
        var headers = {'X-Pub-Token': token};
        function close() {
          urls.forEach(function (u) { URL.revokeObjectURL(u); });
          if (observer) observer.disconnect();
          panel.remove();
          document.removeEventListener('keydown', onKey);
        }
        function onKey(e) { if (e.key === 'Escape' && !widget.querySelector('.mvmai-lightbox')) close(); }
        document.addEventListener('keydown', onKey);
        panel.querySelector('.mvmai-gal-close').onclick = close;

        function fileUrl(it, dl) { return API + '/gallery/file?id=' + encodeURIComponent(it.id) + (dl ? '&download=1' : ''); }
        function getBlob(it, dl) {
          return fetch(fileUrl(it, dl), {headers: headers}).then(function (r) {
            if (!r.ok) throw new Error('gone');
            return r.blob();
          });
        }
        function download(it) {
          getBlob(it, true).then(function (blob) {
            var a = document.createElement('a');
            a.href = URL.createObjectURL(blob);
            a.download = it.name;
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
          }).catch(function () { addNote(t('mvmai_gal_failed')); });
        }
        function remove(it) {
          if (!window.confirm(t(it.kind === 'sent' ? 'mvmai_gal_delete_confirm' : 'mvmai_gal_remove_confirm', {name: it.name}))) return;
          fetch(API + '/gallery/delete', {method: 'POST', headers: {'X-Pub-Token': token, 'Content-Type': 'application/json'},
            body: JSON.stringify({ids: [it.id]})}).then(function (r) {
            if (!r.ok) throw new Error('failed');
            items = items.filter(function (x) { return x.id !== it.id; });
            render();
          }).catch(function () { addNote(t('mvmai_gal_failed')); });
        }
        function chatLink(it) {
          if (!it.chat_id) return null;
          var a = document.createElement('button');
          a.type = 'button';
          a.className = 'mvmai-gal-link';
          a.textContent = it.chat_title || t('mvmai_gal_open_chat');
          a.onclick = function () { close(); openSession(it.chat_id); };
          return a;
        }
        function when(it) { return new Date(it.time * 1000).toLocaleDateString(undefined, {day: 'numeric', month: 'short', year: 'numeric'}); }
        var observer = ('IntersectionObserver' in window) ? new IntersectionObserver(function (entries) {
          entries.forEach(function (en) {
            if (!en.isIntersecting) return;
            observer.unobserve(en.target);
            en.target._load();
          });
        }, {root: bodyEl, rootMargin: '200px'}) : null;
        function iconBtn(text, title, fn) {
          var b = document.createElement('button');
          b.type = 'button';
          b.textContent = text;
          b.title = title;
          b.onclick = fn;
          return b;
        }
        function previewCell(it) {
          var td = document.createElement('td');
          td.className = 'c-prev';
          if (!it.image) {
            td.innerHTML = '<div class="mvmai-gal-ico">📄</div>';
            return td;
          }
          var img = document.createElement('img');
          img.alt = it.name;
          td.appendChild(img);
          td._load = function () {
            getBlob(it).then(function (blob) {
              var u = URL.createObjectURL(blob);
              urls.push(u);
              img.src = u;
              img.onclick = function () { openLightbox(u); };
            }).catch(function () {});
          };
          if (observer) observer.observe(td); else td._load();
          return td;
        }
        function cell(cls, text) {
          var td = document.createElement('td');
          td.className = cls;
          if (text !== undefined) td.textContent = text;
          return td;
        }
        function row(it) {
          var tr = document.createElement('tr');
          tr.appendChild(previewCell(it));
          tr.appendChild(cell('c-name', it.name));
          var chat = cell('c-chat');
          var link = chatLink(it);
          if (link) chat.appendChild(link);
          tr.appendChild(chat);
          tr.appendChild(cell('c-num', when(it)));
          tr.appendChild(cell('c-num', galSize(it.size)));
          var act = cell('c-act');
          act.appendChild(iconBtn('⬇', t('mvmai_gal_download'), function () { download(it); }));
          act.appendChild(iconBtn('🗑', t('mvmai_gal_delete'), function () { remove(it); }));
          tr.appendChild(act);
          return tr;
        }
        function render() {
          tabsEl.innerHTML = '';
          [['all', 'mvmai_gal_all'], ['sent', 'mvmai_gal_sent'], ['received', 'mvmai_gal_received']].forEach(function (f) {
            var b = document.createElement('button');
            b.type = 'button';
            b.textContent = t(f[1]);
            b.className = filter === f[0] ? 'on' : '';
            b.onclick = function () { filter = f[0]; render(); };
            tabsEl.appendChild(b);
          });
          if (observer) observer.disconnect();
          bodyEl.innerHTML = '';
          var shown = items.filter(function (it) { return filter === 'all' || it.kind === filter; });
          if (!galleryProject) { appendFiles(bodyEl, shown); return; }
          var current = [], other = [];
          shown.forEach(function (it) {
            var belongs = (it.project_ids || []).indexOf(galleryProject.id) !== -1 || it.project_id === galleryProject.id;
            (belongs ? current : other).push(it);
          });
          var heading = document.createElement('h3');
          heading.textContent = t('mvmai_gal_project_files', {name: galleryProject.name});
          bodyEl.appendChild(heading);
          appendFiles(bodyEl, current);
          if (other.length) {
            var details = document.createElement('details');
            details.className = 'mvmai-gal-other';
            var summary = document.createElement('summary');
            summary.textContent = t('mvmai_gal_other_files') + ' (' + other.length + ')';
            summary.style.cssText = 'cursor:pointer;padding:12px 0;font-weight:600';
            details.appendChild(summary);
            var loaded = false;
            function showOther() {
              if (!loaded) { appendFiles(details, other); loaded = true; }
            }
            details.ontoggle = function () {
              othersExpanded = details.open;
              if (details.open) showOther();
            };
            bodyEl.appendChild(details);
            details.open = othersExpanded;
            if (othersExpanded) showOther();
          }
        }
        function appendFiles(parent, shown) {
          if (!shown.length) {
            var empty = document.createElement('div');
            empty.className = 'mvmai-gal-empty';
            empty.textContent = t('mvmai_gal_empty');
            parent.appendChild(empty);
            return;
          }
          var wrap = document.createElement('div');
          wrap.className = 'mvmai-gal-wrap';
          var table = document.createElement('table');
          table.className = 'mvmai-gal-table';
          table.innerHTML = '<thead><tr><th></th><th>' + esc(t('mvmai_gal_col_name')) + '</th><th>' + esc(t('mvmai_gal_col_chat')) +
            '</th><th>' + esc(t('mvmai_gal_col_date')) + '</th><th>' + esc(t('mvmai_gal_col_size')) + '</th><th></th></tr></thead>';
          var tb = document.createElement('tbody');
          shown.forEach(function (it) { tb.appendChild(row(it)); });
          table.appendChild(tb);
          wrap.appendChild(table);
          parent.appendChild(wrap);
        }
        bodyEl.innerHTML = '<div class="mvmai-gal-empty">…</div>';
        fetch(API + '/gallery', {headers: headers}).then(function (r) {
          if (!r.ok) throw new Error('failed');
          return r.json();
        }).then(function (d) { items = d.items || []; render(); }).catch(function () {
          bodyEl.innerHTML = '';
          var err = document.createElement('div');
          err.className = 'mvmai-gal-empty';
          err.textContent = t('mvmai_gal_failed');
          bodyEl.appendChild(err);
        });
      }
      if (galBtn) galBtn.onclick = openGallery;

      // ── Connectors ───────────────────────────────────────────────────────
      // The profile's own MCP servers. They belong to the profile, not to a
      // chat: once added, their tools are there in every chat.
      // Signing in to the CLI model that runs this profile's chats, without a
      // terminal: the address and code come from the CLI itself (see cli_login.py).
      var loginBtn = root.querySelector('.mvmai-login-btn');
      var loginDialog = null;
      function loginPaintDot(targets) {
        if (!loginBtn) return;
        var out = targets.some(function (x) { return x.logged_in === false; });
        var known = targets.some(function (x) { return x.logged_in === true; });
        if (out) loginBtn.dataset.state = 'out';
        else if (known) loginBtn.dataset.state = 'in';
        else delete loginBtn.dataset.state;
      }
      function loginRefreshDot() {
        if (!loginBtn) return Promise.resolve();
        return api('/cli-login').then(function (data) {
          if (data.__status === 200) loginPaintDot(data.targets || []);
        }).catch(function () {});
      }
      function openLoginDialog() {
        if (loginDialog) return;
        var backdrop = document.createElement('div');
        backdrop.className = 'mvmai-pub-dialog-backdrop mvmai-login-dialog';
        backdrop.innerHTML = '<div class="mvmai-pub-dialog" role="dialog" aria-modal="true" aria-label="' + esc(t('mvmai_login_title')) + '">' +
          '<div class="mvmai-pub-dialog-title">' + esc(t('mvmai_login_title')) + '</div>' +
          '<div class="mvmai-login-body"></div>' +
          '<div class="mvmai-pub-dialog-err mvmai-login-err" hidden></div>' +
          '<div class="mvmai-pub-dialog-actions"><button type="button" class="mvmai-login-close mvmai-login-btn-x">'+esc(t('mvmai_login_close'))+'</button></div></div>';
        root.appendChild(backdrop);
        loginDialog = backdrop;
        var body = backdrop.querySelector('.mvmai-login-body');
        var errEl = backdrop.querySelector('.mvmai-login-err');
        var timer = null, busy = false, typing = false, lastKey = '', lastTargets = [];
        var loginImages = null;
        function close() {
          clearTimeout(timer); timer = null;
          backdrop.remove(); loginDialog = null;
          loginRefreshDot();
        }
        backdrop.querySelector('.mvmai-login-close').onclick = close;
        backdrop.addEventListener('mousedown', function (e) { if (e.target === backdrop) close(); });
        // Works on a secure page and falls back to a hidden field on a plain one.
        function copyText(text) {
          return new Promise(function (resolve, reject) {
            var fallback = function () {
              var area = document.createElement('textarea');
              area.value = text; area.setAttribute('readonly', '');
              area.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
              backdrop.appendChild(area); area.select();
              var ok = false;
              try { ok = document.execCommand('copy'); } catch (_) {}
              area.remove();
              ok ? resolve() : reject();
            };
            if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(text).then(resolve, fallback);
            else fallback();
          });
        }
        function showError(key) { errEl.textContent = key ? t(key) : ''; errEl.hidden = !key; }
        function post(path, provider, code) {
          busy = true;
          return api('/cli-login/' + path, {method: 'POST', body: JSON.stringify({provider: provider, code: code || ''})})
            .then(function (data) { busy = false; return data; }, function (e) { busy = false; throw e; });
        }
        function render(targets) {
          lastTargets = targets;
          // A half-typed code must survive the periodic refresh.
          var key = JSON.stringify([loginImages]) + JSON.stringify(targets.map(function (x) {
            return [x.provider, x.logged_in, x.installed, x.install, x.pending && [x.pending.running, x.pending.ok, x.pending.url, x.pending.code, x.pending.needs_code, x.pending.submitted]];
          }));
          if (key === lastKey || typing) return;
          lastKey = key;
          body.textContent = '';
          targets.forEach(function (x) {
            var row = document.createElement('div');
            row.className = 'mvmai-login-row';
            var name = document.createElement('div');
            name.className = 'mvmai-login-name';
            name.textContent = x.name + (x.user ? ' · ' + t('mvmai_login_account', {user: x.user}) : '');
            row.appendChild(name);
            var pend = x.pending && x.pending.running ? x.pending : null;
            var state = document.createElement('div');
            state.className = 'mvmai-login-state ' + (!x.installed ? 'out' : x.logged_in === true ? 'in' : x.logged_in === false ? 'out' : '');
            state.textContent = t(!x.installed ? 'mvmai_login_not_installed' : x.logged_in === true ? 'mvmai_login_signed_in' : x.logged_in === false ? 'mvmai_login_signed_out' : 'mvmai_login_unknown');
            row.appendChild(state);
            var actions = document.createElement('div');
            actions.className = 'mvmai-login-actions';
            function button(label, handler, kind) {
              var b = document.createElement('button');
              b.type = 'button'; b.className = 'mvmai-login-btn-x' + (kind ? ' ' + kind : ''); b.textContent = label; b.onclick = handler;
              actions.appendChild(b); return b;
            }
            if (!x.installed) {
              if (x.install && x.install.running) {
                var installing = document.createElement('div');
                installing.className = 'mvmai-pub-dialog-hint';
                installing.textContent = t('mvmai_login_installing');
                row.appendChild(installing);
              } else {
                if (x.install && x.install.ok === false) {
                  var installFailed = document.createElement('div');
                  installFailed.className = 'mvmai-pub-dialog-err';
                  installFailed.textContent = t('mvmai_login_install_failed');
                  row.appendChild(installFailed);
                }
                button(t('mvmai_login_install'), function () {
                  showError('');
                  post('install', x.provider).then(function (data) {
                    if (data.__status !== 200) showError('mvmai_login_install_failed');
                    lastKey = ''; setTimeout(function () { poll(true); }, 800);
                  }).catch(function () { showError('mvmai_login_install_failed'); });
                }, 'primary');
              }
            } else if (pend) {
              var step1 = document.createElement('div');
              step1.className = 'mvmai-login-step';
              step1.textContent = t(pend.url ? 'mvmai_login_open' : 'mvmai_login_starting');
              row.appendChild(step1);
              if (pend.url) {
                var link = document.createElement('a');
                link.className = 'mvmai-login-link'; link.href = pend.url; link.target = '_blank'; link.rel = 'noopener noreferrer';
                link.textContent = pend.url;
                if (pend.code) link.onclick = function () { copyText(pend.code).catch(function () {}); };
                row.appendChild(link);
                var step2 = document.createElement('div');
                step2.className = 'mvmai-login-step';
                if (pend.code) {
                  step2.textContent = t('mvmai_login_enter_code');
                  row.appendChild(step2);
                  var box = document.createElement('div');
                  box.className = 'mvmai-login-codebox';
                  var code = document.createElement('div');
                  code.className = 'mvmai-login-code'; code.textContent = pend.code;
                  var copy = document.createElement('button');
                  copy.type = 'button'; copy.className = 'mvmai-login-btn-x'; copy.textContent = t('mvmai_login_copy');
                  copy.onclick = function () {
                    copyText(pend.code).then(function () {
                      copy.textContent = t('mvmai_login_copied');
                      setTimeout(function () { copy.textContent = t('mvmai_login_copy'); }, 1500);
                    }).catch(function () {});
                  };
                  box.appendChild(code); box.appendChild(copy);
                  row.appendChild(box);
                } else if (pend.needs_code) {
                  step2.textContent = t('mvmai_login_paste_code');
                  row.appendChild(step2);
                  var input = document.createElement('input');
                  input.type = 'text'; input.autocomplete = 'off'; input.spellcheck = false;
                  input.disabled = !!pend.submitted;
                  input.oninput = function () { typing = !!input.value; };
                  row.appendChild(input);
                  var send = button(t('mvmai_login_send'), function () {
                    var value = input.value.trim();
                    if (!value || busy) return;
                    showError('');
                    post('code', x.provider, value).then(function (data) {
                      typing = false; lastKey = '';
                      if (data.__status !== 200) showError('mvmai_login_bad_code');
                      poll(true);
                    }).catch(function () { showError('mvmai_login_error'); });
                  }, 'primary');
                  send.disabled = !!pend.submitted;
                  input.onkeydown = function (e) { if (e.key === 'Enter') send.click(); };
                }
              }
              var waiting = document.createElement('div');
              waiting.className = 'mvmai-pub-dialog-hint';
              waiting.textContent = t('mvmai_login_waiting') + (pend.expires_in ? ' · ' + t('mvmai_login_expires', {min: Math.max(1, Math.ceil(pend.expires_in / 60))}) : '');
              row.appendChild(waiting);
              button(t('mvmai_login_cancel'), function () {
                typing = false; lastKey = '';
                post('cancel', x.provider).then(function () { poll(true); });
              });
            } else if (x.can_login === false) {
              var manual = document.createElement('div');
              manual.className = 'mvmai-pub-dialog-hint';
              manual.textContent = t('mvmai_login_manual');
              row.appendChild(manual);
            } else {
              if (x.pending && x.pending.running === false && x.pending.ok === false && x.logged_in !== true) {
                var failed = document.createElement('div');
                failed.className = 'mvmai-pub-dialog-err';
                failed.textContent = t('mvmai_login_failed');
                row.appendChild(failed);
              }
              var mainBtn = button(t(x.logged_in === true ? 'mvmai_login_logout' : 'mvmai_login_start'), function () {
                showError('');
                if (x.logged_in === true) {
                  if (!window.confirm(t('mvmai_login_logout_confirm', {name: x.name}))) return;
                  post('logout', x.provider).then(function () { lastKey = ''; poll(true); });
                } else {
                  post('start', x.provider).then(function (data) {
                    if (data.__status !== 200) showError('mvmai_login_error');
                    lastKey = ''; setTimeout(function () { poll(true); }, 1500);
                  }).catch(function () { showError('mvmai_login_error'); });
                }
              }, x.logged_in === true ? 'danger' : 'primary');
            }
            row.appendChild(actions);
            body.appendChild(row);
          });
          if (loginImages) {
            var imgRow = document.createElement('div');
            imgRow.className = 'mvmai-login-row';
            var imgLabel = document.createElement('div');
            imgLabel.className = 'mvmai-login-name';
            imgLabel.textContent = t('mvmai_login_images_label');
            var imgSelect = document.createElement('select');
            imgSelect.className = 'mvmai-login-select';
            [{id: 'default', name: t('mvmai_login_images_default')}].concat(loginImages.options || []).forEach(function (o) {
              var opt = document.createElement('option');
              opt.value = o.id;
              opt.textContent = o.name + (o.id !== 'default' && !o.ready ? ' (' + t('mvmai_login_images_not_signed') + ')' : '');
              imgSelect.appendChild(opt);
            });
            imgSelect.value = loginImages.choice;
            imgSelect.onchange = function () {
              showError('');
              var chosen = imgSelect.value;
              api('/cli-login/images', {method: 'POST', body: JSON.stringify({choice: chosen})}).then(function (data) {
                if (data.__status !== 200) showError('mvmai_login_error');
                lastKey = ''; poll(true);
              }).catch(function () { showError('mvmai_login_error'); });
            };
            var imgHint = document.createElement('div');
            imgHint.className = 'mvmai-pub-dialog-hint';
            var picked = (loginImages.options || []).filter(function (o) { return o.id === loginImages.choice; })[0];
            imgHint.textContent = t(loginImages.choice === 'default' || !picked
              ? 'mvmai_login_images_default_hint'
              : !picked.ready ? 'mvmai_login_images_own_needs'
              : picked.id === 'codex-cli' ? 'mvmai_login_images_own_hint' : 'mvmai_login_images_svg_hint');
            imgRow.append(imgLabel, imgSelect, imgHint);
            body.appendChild(imgRow);
          }
        }
        function poll(now) {
          clearTimeout(timer);
          if (!backdrop.isConnected) return;
          var go = function () {
            api('/cli-login').then(function (data) {
              if (!backdrop.isConnected) return;
              if (data.__status === 200) { loginPaintDot(data.targets || []); loginImages = data.images || null; render(data.targets || []); }
              var running = (data.targets || []).some(function (x) { return (x.pending && x.pending.running) || (x.install && x.install.running); });
              timer = setTimeout(function () { poll(); }, running ? 3000 : 15000);
            }).catch(function () { timer = setTimeout(function () { poll(); }, 15000); });
          };
          if (now) go(); else timer = setTimeout(go, 0);
        }
        body.textContent = t('mvmai_login_unknown');
        poll(true);
      }
      if (loginBtn) {
        loginBtn.onclick = openLoginDialog;
        loginRefreshDot();
      }
      var mcpBtn = root.querySelector('.mvmai-mcp-btn');
      // What is pinned to the chat on screen: its own connectors once it is
      // saved, the ones chosen so far while it is still a new chat.
      function currentPins() { return sessionId ? (pinsBySession[sessionId] || []) : draftPins; }
      function paintMcp() {
        if (!mcpBtn) return;
        var n = currentPins().length;
        mcpBtn.classList.toggle('pinned', n > 0);
        mcpBtn.dataset.n = n ? String(n) : '';
        mcpBtn.title = n ? t('mvmai_mcp_btn_pinned', {n: n}) : t('mvmai_mcp_title');
      }
      function writePins(ids) {
        if (!sessionId) {
          draftPins = ids;
          if (chatContext) chatContext.draftPins = ids;
          paintMcp();
          return Promise.resolve();
        }
        var id = sessionId, before = pinsBySession[id];
        pinsBySession[id] = ids;
        paintMcp();
        return api('/mcp/pins', {method: 'POST', body: JSON.stringify({session_id: id, connector_ids: ids})}).then(function (d) {
          if (d.__status === 200) pinsBySession[id] = d.connector_ids || ids; else if (before) pinsBySession[id] = before; else delete pinsBySession[id];
          paintMcp();
        });
      }
      function togglePin(connectorId, on) {
        var ids = currentPins().filter(function (x) { return x !== connectorId; });
        if (on) ids.push(connectorId);
        return writePins(ids);
      }
      function forgetPin(connectorId) {
        draftPins = draftPins.filter(function (x) { return x !== connectorId; });
        Object.keys(pinsBySession).forEach(function (k) {
          pinsBySession[k] = pinsBySession[k].filter(function (x) { return x !== connectorId; });
        });
        paintMcp();
      }
      api('/mcp/pins').then(function (d) { if (d.__status === 200) { pinsBySession = d.pins || {}; paintMcp(); } });
      function mcpErrText(raw) {
        var s = String(raw || '');
        var cut = s.indexOf(':');
        var code = (cut < 0 ? s : s.slice(0, cut)).trim();
        var key = 'mvmai_mcp_err_' + code;
        var arg = cut < 0 ? '' : s.slice(cut + 1).trim();
        if (code === 'custom_limits' && arg) { var ln = t('mvmai_mcp_lim_' + arg); if (ln && ln !== 'mvmai_mcp_lim_' + arg) arg = ln; }
        var text = t(key, {name: arg});
        return !text || text === key ? s : text;
      }
      function openConnectors(opts) {
        opts = opts || {};
        var widget = root.querySelector('.mvmai-widget');
        if (widget.querySelector('.mvmai-mcp')) return;
        var panel = document.createElement('div');
        panel.className = 'mvmai-gal mvmai-mcp';
        panel.innerHTML = '<div class="mvmai-gal-head"><b>🔌 ' + esc(t('mvmai_mcp_title')) + '</b>' +
          '<div class="mvmai-gal-tabs"><button type="button" class="on" data-tab="in">' + esc(t('mvmai_mcp_tab_in')) + '</button>' +
          '<button type="button" data-tab="out" hidden>' + esc(t('mvmai_mcp_tab_out')) + '</button></div>' +
          '<button class="mvmai-gal-close" type="button">✕ ' + esc(t('mvmai_mcp_close')) + '</button></div><div class="mvmai-gal-body"></div>';
        widget.appendChild(panel);
        var bodyEl = panel.querySelector('.mvmai-gal-body');
        var connectors = [], canStdio = false;
        function close() { panel.remove(); document.removeEventListener('keydown', onKey); if (opts.onClose) opts.onClose(); }
        function onKey(e) { if (e.key === 'Escape') close(); }
        document.addEventListener('keydown', onKey);
        panel.querySelector('.mvmai-gal-close').onclick = close;

        function el(tag, cls, text) {
          var n = document.createElement(tag);
          if (cls) n.className = cls;
          if (text !== undefined) n.textContent = text;
          return n;
        }
        function button(text, fn, cls) {
          var b = el('button', cls || '', text);
          b.type = 'button';
          b.onclick = fn;
          return b;
        }
        function failText(data) { return mcpErrText(data && (data.error || data.detail)) || t('mvmai_mcp_failed'); }
        function replace(item) {
          var i = connectors.findIndex(function (c) { return c.id === item.id; });
          if (i >= 0) connectors[i] = item; else connectors.push(item);
        }

        function card(c) {
          var box = el('div', 'mvmai-mcp-card');
          var row = el('div', 'mvmai-mcp-row');
          row.appendChild(el('span', 'mvmai-mcp-name', c.name));
          var on = el('label', 'mvmai-mcp-on');
          var check = document.createElement('input');
          check.type = 'checkbox';
          check.checked = c.enabled;
          check.onchange = function () {
            api('/mcp/connectors/' + c.id, {method: 'PATCH', body: JSON.stringify({enabled: check.checked})})
              .then(function (d) { if (d.__status === 200) replace(d.connector); else check.checked = !check.checked; });
          };
          on.appendChild(check);
          on.appendChild(document.createTextNode(t('mvmai_mcp_on')));
          row.appendChild(on);
          var refresh = button(t('mvmai_mcp_refresh'), function () {
            refresh.disabled = true;
            refresh.textContent = t('mvmai_mcp_checking');
            api('/mcp/connectors/' + c.id + '/refresh', {method: 'POST'}).then(function (d) {
              if (d.__status === 200) replace(d.connector);
              render();
            });
          });
          row.appendChild(refresh);
          row.appendChild(button(t('mvmai_mcp_edit'), function () { form(c); }));
          row.appendChild(button(t('mvmai_mcp_remove'), function () {
            if (!window.confirm(t('mvmai_mcp_remove_confirm', {name: c.name}))) return;
            api('/mcp/connectors/' + c.id, {method: 'DELETE'}).then(function (d) {
              if (d.__status !== 200) return;
              connectors = connectors.filter(function (x) { return x.id !== c.id; });
              forgetPin(c.id);
              render();
            });
          }));
          box.appendChild(row);
          var pin = el('label', 'mvmai-mcp-pin');
          var pinBox = document.createElement('input');
          pinBox.type = 'checkbox';
          pinBox.checked = currentPins().indexOf(c.id) >= 0;
          pinBox.onchange = function () { togglePin(c.id, pinBox.checked); };
          pin.appendChild(pinBox);
          pin.appendChild(document.createTextNode('📌 ' + t('mvmai_mcp_pin')));
          box.appendChild(pin);
          var where = c.transport === 'stdio' ? c.command : c.url;
          var meta = (c.server_name ? c.server_name + ' · ' : '') + (c.tools.length ? t('mvmai_mcp_tools_n', {n: c.tools.length}) : t('mvmai_mcp_tools_none'));
          box.appendChild(el('div', 'mvmai-mcp-meta', meta + ' · ' + where));
          if (c.last_error) box.appendChild(el('div', 'mvmai-mcp-err', mcpErrText(c.last_error)));
          if (c.instructions) {
            var d1 = el('details');
            d1.appendChild(el('summary', '', t('mvmai_mcp_instructions')));
            d1.appendChild(el('div', 'mvmai-mcp-instr', c.instructions));
            box.appendChild(d1);
          }
          if (c.tools.length) {
            var d2 = el('details');
            d2.appendChild(el('summary', '', t('mvmai_mcp_tools') + ' (' + c.tools.length + ')'));
            c.tools.forEach(function (tool) {
              var line = el('div', 'mvmai-mcp-tool');
              var cb = document.createElement('input');
              cb.type = 'checkbox';
              cb.checked = tool.enabled;
              cb.onchange = function () {
                tool.enabled = cb.checked;
                var off = c.tools.filter(function (x) { return !x.enabled; }).map(function (x) { return x.name; });
                api('/mcp/connectors/' + c.id, {method: 'PATCH', body: JSON.stringify({disabled_tools: off})});
              };
              var text = el('div');
              var name = el('b', '', tool.name);
              if (tool.read_only) name.appendChild(el('span', 'mvmai-mcp-ro', t('mvmai_mcp_read_only')));
              text.appendChild(name);
              if (tool.description) text.appendChild(el('span', '', tool.description.slice(0, 240)));
              line.appendChild(cb);
              line.appendChild(text);
              d2.appendChild(line);
            });
            box.appendChild(d2);
          }
          return box;
        }

        var tab = 'in', outReady = false;
        var tabBtns = panel.querySelectorAll('.mvmai-gal-tabs button');
        tabBtns.forEach(function (b) {
          b.onclick = function () { tab = b.dataset.tab; render(); };
        });
        function render() {
          tabBtns.forEach(function (b) { b.classList.toggle('on', b.dataset.tab === tab); });
          if (tab === 'out') renderOut(); else renderIn();
        }
        function renderIn() {
          bodyEl.replaceChildren();
          bodyEl.appendChild(el('p', 'mvmai-mcp-intro', t('mvmai_mcp_intro')));
          bodyEl.appendChild(el('p', 'mvmai-mcp-hint', t('mvmai_mcp_pin_hint')));
          var add = button(t('mvmai_mcp_add'), function () { form(null); }, 'primary');
          add.style.marginBottom = '.8rem';
          bodyEl.appendChild(add);
          if (!connectors.length) bodyEl.appendChild(el('div', 'mvmai-gal-empty', t('mvmai_mcp_empty')));
          connectors.forEach(function (c) { bodyEl.appendChild(card(c)); });
        }

        // ── For outside clients: MCP addresses to our own apps ──────────────
        // Tokens are the External API's own (the same ones Apps Hub lists);
        // this only makes them in the shape an MCP client needs and shows how
        // to connect. Where the feature does not exist on this server the tab
        // is not offered on the public page, and on the desktop it is locked.
        var MCP_BASE = location.origin + '/pub/api/v1';
        function ext(path, method, body) {
          return fetch('/api/pub/extapi' + path, {method: method || 'GET', headers: {'X-Pub-Token': token, 'Content-Type': 'application/json'},
            body: body ? JSON.stringify(body) : undefined}).then(function (r) {
            return r.json().catch(function () { return {}; }).then(function (d) { d.__status = r.status; return d; });
          });
        }
        function probeOut() {
          return (isDesktop ? fetch('/api/extapi/features').then(function (r) { return r.ok ? r.json() : {available: false}; }).catch(function () { return {available: false}; })
            : Promise.resolve({available: true})).then(function (f) {
            if (!f.available) return {locked: true};
            return ext('/tokens').then(function (d) { return d.__status === 200 ? {state: d} : {gone: true}; });
          });
        }
        function copyText(text, btn) {
          function done() { var old = btn.textContent; btn.textContent = '✓ ' + t('mvmai_mcp_out_copied'); setTimeout(function () { btn.textContent = old; }, 1500); }
          if (navigator.clipboard && window.isSecureContext) { navigator.clipboard.writeText(text).then(done, function () {}); return; }
          var ta = document.createElement('textarea');
          ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
          document.body.appendChild(ta); ta.select();
          try { document.execCommand('copy'); done(); } catch (e) {}
          ta.remove();
        }
        function copyBox(label, text, multiline) {
          var wrap = el('div');
          wrap.appendChild(el('label', '', label));
          var row = el('div', 'mvmai-mcp-copy');
          var box = el(multiline ? 'pre' : 'input');
          if (multiline) box.textContent = text; else { box.type = 'text'; box.readOnly = true; box.value = text; }
          row.appendChild(box);
          row.appendChild(button(t('mvmai_mcp_out_copy'), function (e) { copyText(text, e.currentTarget); }));
          wrap.appendChild(row);
          return wrap;
        }
        // Validity of a token or connection: a choice in a select, and the end it stands for
        // (undefined = unchanged, "" = no end, null = a date is missing, else ISO).
        function validSelect(current) {
          var sel = document.createElement('select');
          if (current !== undefined) sel.add(new Option(t('mvmai_mcp_valid_keep', {value: current ? new Date(current).toLocaleString() : t('mvmai_mcp_valid_noend')}), 'keep'));
          [['none', 'valid_none'], ['1w', 'valid_1w'], ['1m', 'valid_1m'], ['3m', 'valid_3m'], ['1y', 'valid_1y'], ['custom', 'valid_custom']].forEach(function (o) {
            sel.add(new Option(t('mvmai_mcp_' + o[1]), o[0]));
          });
          // The shared mvmOS date control (it follows the person's own date format);
          // a native field only where that is not loaded.
          var date = document.createElement('span'), getDate = function () { return ''; };
          date.hidden = true;
          sel.onchange = function () {
            date.hidden = sel.value !== 'custom';
            if (sel.value !== 'custom' || date.firstChild) return;
            var tm = new Date(Date.now() + 86400000);
            var min = tm.getFullYear() + '-' + String(tm.getMonth() + 1).padStart(2, '0') + '-' + String(tm.getDate()).padStart(2, '0');
            if (window.mvmOS && window.mvmOS.dateTimePicker) {
              var pk = window.mvmOS.dateTimePicker.create(date, {type: 'date', required: true, label: t('mvmai_mcp_valid_custom'), min: min});
              getDate = function () { return pk.value || ''; };
              pk.open();
            } else {
              var ni = document.createElement('input');
              ni.type = 'date'; ni.min = min; date.appendChild(ni);
              getDate = function () { return ni.value || ''; };
            }
          };
          var wrap = el('div', 'mvmai-mcp-row');
          wrap.appendChild(sel); wrap.appendChild(date);
          wrap.end = function () {
            var c = sel.value;
            if (c === 'keep') return undefined;
            if (c === 'none') return '';
            var d = new Date();
            if (c === 'custom') {
              if (!getDate()) return null;
              var e = new Date(getDate() + 'T23:59:59');
              return isNaN(e) ? null : e.toISOString();
            }
            if (c === '1w') d.setDate(d.getDate() + 7);
            else if (c === '1m') d.setMonth(d.getMonth() + 1);
            else if (c === '3m') d.setMonth(d.getMonth() + 3);
            else if (c === '1y') d.setFullYear(d.getFullYear() + 1);
            return d.toISOString();
          };
          return wrap;
        }
        function inviteInfo(created, name) {
          var card = el('div', 'mvmai-mcp-card');
          card.appendChild(el('div', 'mvmai-mcp-name', '✓ ' + name));
          card.appendChild(el('div', 'mvmai-mcp-warn', t('mvmai_mcp_invite_once')));
          var form = el('div', 'mvmai-mcp-form');
          form.appendChild(copyBox(t('mvmai_mcp_invite_address'), location.origin + created.invite_path));
          form.appendChild(el('div', 'mvmai-mcp-note', t('mvmai_mcp_invite_how')));
          card.appendChild(form);
          return card;
        }
        function outAddress(keys) {
          return MCP_BASE + '/mcp' + (keys.length === 1 ? (keys[0].indexOf('c:') === 0 ? '/c/' + keys[0].slice(2) : '/' + keys[0]) : '');
        }
        function connectInfo(created, keys, name) {
          var url = outAddress(keys);
          var id = 'mvmos-' + (keys.length === 1 ? keys[0].replace(/^c:/, '') : 'apps');
          var card = el('div', 'mvmai-mcp-card');
          card.appendChild(el('div', 'mvmai-mcp-name', '✓ ' + name));
          card.appendChild(el('div', 'mvmai-mcp-warn', t('mvmai_mcp_out_once')));
          var form = el('div', 'mvmai-mcp-form');
          form.appendChild(copyBox(t('mvmai_mcp_out_address'), url));
          form.appendChild(copyBox(t('mvmai_mcp_out_token'), created.token));
          form.appendChild(copyBox(t('mvmai_mcp_out_claude_code'),
            'claude mcp add --transport http ' + id + ' ' + url + ' --header "Authorization: Bearer ' + created.token + '"', true));
          var cfg = {mcpServers: {}};
          cfg.mcpServers[id] = {command: 'npx', args: ['-y', 'mcp-remote', url, '--header', 'Authorization:${MVMOS_AUTH}'],
            env: {MVMOS_AUTH: 'Bearer ' + created.token}};
          form.appendChild(copyBox(t('mvmai_mcp_out_claude_desktop'), JSON.stringify(cfg, null, 2), true));
          form.appendChild(el('div', 'mvmai-mcp-note', t('mvmai_mcp_out_manual')));
          card.appendChild(form);
          return card;
        }
        function renderOut(created) {
          bodyEl.replaceChildren(el('div', 'mvmai-gal-empty', '…'));
          probeOut().then(function (r) {
            if (tab !== 'out') return;
            if (r.state && r.state.is_admin) {
              return ext('/custom').then(function (d) { return [r, d.__status === 200 ? (d.custom || []) : []]; });
            }
            return [r, []];
          }).then(function (pair) {
            if (!pair || tab !== 'out') return;
            var r = pair[0], custom = pair[1];
            bodyEl.replaceChildren();
            bodyEl.appendChild(el('p', 'mvmai-mcp-intro', t('mvmai_mcp_out_intro')));
            if (r.locked) {
              var lock = button(t('mvmai_mcp_out_create'), function () {}, 'primary');
              bodyEl.appendChild(lock);
              if (window.mvmOS && window.mvmOS.premiumGate) window.mvmOS.premiumGate(lock, t('mvmai_mcp_out_premium'));
              return;
            }
            if (r.gone) { bodyEl.appendChild(el('div', 'mvmai-gal-empty', t('mvmai_mcp_out_failed'))); return; }
            var apps = r.state.apps || [], tokens = r.state.tokens || [], admin = !!r.state.is_admin;
            // Everything a token can point at, by key: an app id, or "c:<slug>" for an own app.
            var names = {};
            apps.forEach(function (a) { names[a.id] = a; });
            custom.forEach(function (c) { names['c:' + c.slug] = {id: 'c:' + c.slug, name: c.name, custom: c}; });
            if (created) bodyEl.appendChild(created);
            if (!apps.length && !custom.length && !admin) { bodyEl.appendChild(el('div', 'mvmai-gal-empty', t('mvmai_mcp_out_none'))); return; }
            var f = el('div', 'mvmai-mcp-form mvmai-mcp-card');
            f.appendChild(el('div', 'mvmai-mcp-name', t('mvmai_mcp_out_new')));
            var appSel = document.createElement('select');
            function group(label) { var g = document.createElement('optgroup'); g.label = label; appSel.appendChild(g); return g; }
            // Nothing is chosen at first. Own apps come first, the apps below them.
            appSel.add(new Option(t('mvmai_mcp_out_pick'), ''));
            if (custom.length || admin) {
              var gc = group(t('mvmai_mcp_out_group_custom'));
              custom.forEach(function (c) { gc.appendChild(new Option('🧩 ' + c.name, 'c:' + c.slug)); });
              if (admin) gc.appendChild(new Option(t('mvmai_mcp_out_custom_new'), '+new'));
            }
            if (apps.length) {
              var ga = group(t('mvmai_mcp_out_group_apps'));
              apps.forEach(function (a) { ga.appendChild(new Option((a.icon || '') + ' ' + (a.name_i18n && a.name_i18n[uiLang()] || a.name), a.id)); });
              if (apps.length > 1) ga.appendChild(new Option(t('mvmai_mcp_out_all'), '*'));
            }
            appSel.value = '';
            var accSel = document.createElement('select');
            accSel.add(new Option(t('mvmai_mcp_out_read'), 'read'));
            accSel.add(new Option(t('mvmai_mcp_out_full'), 'full'));
            var methodSel = document.createElement('select');
            methodSel.add(new Option(t('mvmai_mcp_method_invite'), 'oauth'));
            methodSel.add(new Option(t('mvmai_mcp_method_token'), 'token'));
            var methodHint = el('div', 'mvmai-mcp-note', t('mvmai_mcp_method_invite_hint'));
            methodHint.hidden = false;
            methodSel.onchange = function () { methodHint.hidden = methodSel.value !== 'oauth'; };
            var validIn = validSelect();
            var nameIn = document.createElement('input');
            nameIn.type = 'text'; nameIn.maxLength = 80;
            var lastSel = '', named = false;
            function suggest() {
              var a = names[appSel.value];
              if (!appSel.value) { nameIn.value = ''; return; }
              nameIn.value = (a ? a.name : t('mvmai_mcp_out_all')) + ' · MCP';
            }
            nameIn.oninput = function () { named = true; };
            appSel.onchange = function () {
              if (appSel.value === '+new') { appSel.value = lastSel; customForm(null); return; }
              lastSel = appSel.value;
              if (!named) suggest();
            };
            [[t('mvmai_mcp_out_app'), appSel], [t('mvmai_mcp_out_access'), accSel], [t('mvmai_mcp_method_label'), methodSel],
              [null, methodHint], [t('mvmai_mcp_valid_label'), validIn], [t('mvmai_mcp_out_name'), nameIn]].forEach(function (x) {
              if (x[0]) f.appendChild(el('label', '', x[0]));
              f.appendChild(x[1]);
            });
            var state = el('div', 'mvmai-mcp-err');
            var make = button(t('mvmai_mcp_out_create'), function () {
              if (!appSel.value) { state.textContent = t('mvmai_mcp_out_pick'); return; }
              state.textContent = '';
              var full = accSel.value === 'full', scopes = {}, keys;
              if (appSel.value.indexOf('c:') === 0) {
                var cd = names[appSel.value].custom;
                // The token follows the app: tools added or removed later apply to it at once.
                if (full || cd.tools.some(function (tl) { return tl.read; })) scopes[appSel.value] = full ? '*' : 'read';
                keys = [appSel.value];
              } else {
                var chosen = appSel.value !== '*' ? [names[appSel.value]] : apps;
                chosen.forEach(function (a) {
                  if (full ? a.functions.length : a.functions.some(function (fn) { return fn.access === 'read'; })) scopes[a.id] = full ? '*' : 'read';
                });
                keys = chosen.map(function (a) { return a.id; });
              }
              var end = validIn.end();
              if (end === null) { state.textContent = t('mvmai_mcp_error_expires'); return; }
              var body = {name: nameIn.value, scopes: scopes, method: methodSel.value};
              if (end !== undefined) body.expires = end;
              make.disabled = true;
              ext('/tokens', 'POST', body).then(function (d) {
                make.disabled = false;
                if (d.__status !== 200 || !(d.token || d.invite)) {
                  state.textContent = d.detail === 'extapi_error_scopes' ? t('mvmai_mcp_out_noscope')
                    : d.detail === 'extapi_error_expires' ? t('mvmai_mcp_error_expires') : t('mvmai_mcp_out_failed');
                  return;
                }
                renderOut(d.invite ? inviteInfo(d, d.name) : connectInfo(d, keys, d.name));
              });
            }, 'primary');
            var actions = el('div', 'mvmai-mcp-actions');
            actions.appendChild(make);
            actions.appendChild(button(t('mvmai_mcp_cancel'), function () { f.hidden = true; newRow.style.display = ''; }));
            f.appendChild(state);
            f.appendChild(actions);
            // The form is not on screen all the time: the addresses already made
            // come first, with a button below them that opens it.
            var newSlot = el('div');
            var newRow = el('div', 'mvmai-mcp-row');
            var openNew = button(t('mvmai_mcp_out_new'), function () { f.hidden = false; newRow.style.display = 'none'; }, 'primary');
            newRow.appendChild(openNew);
            newSlot.appendChild(newRow);
            newSlot.appendChild(f);
            f.hidden = true;
            bodyEl.appendChild(newSlot);
            if (admin) {
              bodyEl.appendChild(el('h4', 'mvmai-mcp-sub', t('mvmai_mcp_out_custom_section')));
              bodyEl.appendChild(el('div', 'mvmai-mcp-meta', t('mvmai_mcp_out_custom_hint')));
              if (!custom.length) bodyEl.appendChild(el('div', 'mvmai-gal-empty', t('mvmai_mcp_custom_none')));
              custom.forEach(function (c) {
                var box = el('div', 'mvmai-mcp-card');
                var row = el('div', 'mvmai-mcp-row');
                row.appendChild(el('span', 'mvmai-mcp-name', '🧩 ' + c.name));
                row.appendChild(button(t('mvmai_mcp_custom_edit'), function () { customForm(c); }));
                row.appendChild(button(t('mvmai_mcp_out_delete'), function () {
                  if (!window.confirm(t('mvmai_mcp_custom_delete_confirm', {name: c.name}))) return;
                  ext('/custom/' + c.id, 'DELETE').then(function () { renderOut(); });
                }));
                box.appendChild(row);
                box.appendChild(el('div', 'mvmai-mcp-meta', t('mvmai_mcp_custom_tools_n', {n: c.tools.length}) + ' · ' + c.base_url));
                bodyEl.appendChild(box);
              });
              bodyEl.appendChild(button(t('mvmai_mcp_out_custom_new'), function () { customForm(null); }));
            }
            bodyEl.appendChild(el('h4', 'mvmai-mcp-sub', t('mvmai_mcp_out_mine')));
            if (!tokens.length) bodyEl.appendChild(el('div', 'mvmai-gal-empty', t('mvmai_mcp_out_empty_list')));
            tokens.forEach(function (tk) {
              var box = el('div', 'mvmai-mcp-card');
              var row = el('div', 'mvmai-mcp-row');
              row.appendChild(el('span', 'mvmai-mcp-name', tk.name));
              var invite = tk.method === 'oauth';
              row.appendChild(button(t('mvmai_mcp_tok_edit'), function () { tokenForm(tk, names); }));
              if (invite) row.appendChild(button(t('mvmai_mcp_invite_new'), function () {
                if (!window.confirm(t('mvmai_mcp_invite_new_confirm', {name: tk.name}))) return;
                ext('/tokens/' + tk.id + '/invite', 'POST').then(function (d) {
                  if (d.__status !== 200 || !d.invite) { renderOut(); return; }
                  renderOut(inviteInfo(d, d.name));
                });
              }));
              row.appendChild(button(t('mvmai_mcp_out_delete'), function () {
                if (!window.confirm(t('mvmai_mcp_out_delete_confirm', {name: tk.name}))) return;
                ext('/tokens/' + tk.id, 'DELETE').then(function () { renderOut(); });
              }));
              box.appendChild(row);
              var ids = Object.keys(tk.scopes || {});
              box.appendChild(el('div', 'mvmai-mcp-meta', ids.map(function (id) {
                var sc = tk.scopes[id];
                return (names[id] ? names[id].name : id) + ' (' + (sc === '*' ? t('mvmai_mcp_out_full') : sc === 'read' ? t('mvmai_mcp_out_read') : sc.length) + ')';
              }).join(', ')));
              if (!invite) box.appendChild(el('div', 'mvmai-mcp-meta', outAddress(ids)));
              if (invite) {
                box.appendChild(el('div', 'mvmai-mcp-meta', tk.status === 'waiting' ? t('mvmai_mcp_status_waiting', {date: new Date(tk.invite_expires).toLocaleString()})
                  : tk.status === 'connected' ? t('mvmai_mcp_status_connected') : t('mvmai_mcp_status_closed')));
              }
              var validity = tk.expires_at ? t(tk.expired ? 'mvmai_mcp_expired_label' : 'mvmai_mcp_valid_until', {date: new Date(tk.expires_at).toLocaleString()}) : t('mvmai_mcp_valid_noend');
              var vl = el('div', 'mvmai-mcp-meta', validity);
              if (tk.expired) vl.style.color = '#e05555';
              box.appendChild(vl);
              var used = tk.last_used_at ? t('mvmai_mcp_out_last_used', {when: new Date(tk.last_used_at).toLocaleString()}) : t('mvmai_mcp_out_never');
              box.appendChild(el('div', 'mvmai-mcp-meta', (invite ? t('mvmai_mcp_badge_invite') : tk.prefix + '…') + ' · ' + used));
              bodyEl.appendChild(box);
            });
            if (!tokens.length) openNew.click();
          });
        }

        // ── Changing a token: only what cannot break it ────────────────────
        // The token itself is never shown again and never changes; only its
        // name and what it may reach do. Whoever holds it keeps using it.
        function tokenForm(tk, names) {
          var scopes = JSON.parse(JSON.stringify(tk.scopes || {}));
          var original = tk.scopes || {};
          bodyEl.replaceChildren();
          bodyEl.appendChild(el('h4', 'mvmai-mcp-sub', t('mvmai_mcp_tok_edit_title')));
          bodyEl.appendChild(el('p', 'mvmai-mcp-intro', t('mvmai_mcp_tok_edit_note')));
          var f = el('div', 'mvmai-mcp-form mvmai-mcp-card');
          bodyEl.appendChild(f);
          var nameIn = document.createElement('input');
          nameIn.type = 'text'; nameIn.maxLength = 80; nameIn.value = tk.name;
          f.appendChild(el('label', '', t('mvmai_mcp_out_name')));
          f.appendChild(nameIn);
          var validIn = validSelect(tk.expires_at || null);
          f.appendChild(el('label', '', t('mvmai_mcp_valid_label')));
          f.appendChild(validIn);
          var box = el('div');
          f.appendChild(box);
          var state = el('div', 'mvmai-mcp-err');
          function label(key) { return names[key] ? names[key].name : key; }
          function canRead(key) {
            var n = names[key];
            if (!n) return false;
            return n.custom ? n.custom.tools.some(function (tl) { return tl.read; })
              : (n.functions || []).some(function (fn) { return fn.access === 'read'; });
          }
          function paint() {
            box.replaceChildren();
            box.appendChild(el('label', '', t('mvmai_mcp_tok_apps')));
            var keys = Object.keys(scopes);
            keys.forEach(function (key) {
              var row = el('div', 'mvmai-mcp-row');
              row.appendChild(el('span', 'mvmai-mcp-name', label(key)));
              var sel = document.createElement('select');
              var cur = scopes[key] === '*' ? 'full' : scopes[key] === 'read' ? 'read' : 'list';
              if (canRead(key) || cur === 'read') sel.add(new Option(t('mvmai_mcp_out_read'), 'read'));
              sel.add(new Option(t('mvmai_mcp_out_full'), 'full'));
              if (Array.isArray(original[key])) sel.add(new Option(t('mvmai_mcp_tok_list', {n: original[key].length}), 'list'));
              sel.value = cur;
              sel.onchange = function () { scopes[key] = sel.value === 'full' ? '*' : sel.value === 'read' ? 'read' : original[key]; };
              row.appendChild(sel);
              var rm = button(t('mvmai_mcp_tok_remove'), function () { delete scopes[key]; paint(); });
              if (keys.length < 2) rm.disabled = true;
              row.appendChild(rm);
              box.appendChild(row);
            });
            var free = Object.keys(names).filter(function (k) { return !(k in scopes) && (names[k].custom || (names[k].functions || []).length); });
            if (free.length) {
              var add = document.createElement('select');
              add.add(new Option(t('mvmai_mcp_tok_add'), ''));
              free.forEach(function (k) { add.add(new Option((names[k].custom ? '🧩 ' : (names[k].icon || '') + ' ') + names[k].name, k)); });
              add.onchange = function () {
                if (!add.value) return;
                scopes[add.value] = '*';
                paint();
              };
              box.appendChild(add);
            }
          }
          paint();
          f.appendChild(state);
          var actions = el('div', 'mvmai-mcp-actions');
          var save = button(t('mvmai_mcp_tok_save'), function () {
            var name = nameIn.value.trim();
            if (!name) { state.textContent = t('mvmai_mcp_out_name'); return; }
            var end = validIn.end();
            if (end === null) { state.textContent = t('mvmai_mcp_error_expires'); return; }
            var body = {name: name, scopes: scopes};
            if (end !== undefined) body.expires = end;
            save.disabled = true;
            ext('/tokens/' + tk.id, 'PUT', body).then(function (d) {
              save.disabled = false;
              if (d.__status !== 200) { state.textContent = d.detail === 'extapi_error_expires' ? t('mvmai_mcp_error_expires') : t('mvmai_mcp_out_failed'); return; }
              renderOut();
            });
          }, 'primary');
          actions.appendChild(save);
          actions.appendChild(button(t('mvmai_mcp_tok_cancel'), function () { renderOut(); }));
          f.appendChild(actions);
        }

        // ── An own app: the editor of its definition ───────────────────────
        // The definition is plain data (tools with a method and path, or a
        // command); nothing here runs until an outside client calls it. "Try
        // it" runs one tool for real, a changing one only after a confirmation.
        function customForm(def) {
          var d = def ? JSON.parse(JSON.stringify(def)) : {name: '', base_url: '', auth_type: 'none', auth_name: '', has_secret: false,
            instructions: '', wants: '', project_path: '', run_as: '', tools: []};
          var secretTyped = '';
          bodyEl.replaceChildren();
          bodyEl.appendChild(el('h4', 'mvmai-mcp-sub', t(def ? 'mvmai_mcp_custom_title_edit' : 'mvmai_mcp_custom_title_new')));
          bodyEl.appendChild(el('p', 'mvmai-mcp-intro', t('mvmai_mcp_custom_intro')));
          var f = el('div', 'mvmai-mcp-form');
          bodyEl.appendChild(f);
          function line(label, node) { f.appendChild(el('label', '', label)); f.appendChild(node); return node; }
          function input(type, value, on, ph) {
            var i = document.createElement('input');
            i.type = type; i.value = value || ''; if (ph) i.placeholder = ph;
            i.oninput = function () { on(i.value); };
            return i;
          }
          function area(value, on, ph, rows) {
            var a = document.createElement('textarea');
            a.value = value || ''; if (ph) a.placeholder = ph; if (rows) a.rows = rows;
            a.oninput = function () { on(a.value); };
            return a;
          }
          function select(options, value, on) {
            var s = document.createElement('select');
            options.forEach(function (o) { s.add(new Option(o[1], o[0])); });
            s.value = value;
            s.onchange = function () { on(s.value); };
            return s;
          }
          line(t('mvmai_mcp_custom_name'), input('text', d.name, function (v) { d.name = v; })).maxLength = 80;
          line(t('mvmai_mcp_custom_base_url'), input('text', d.base_url, function (v) { d.base_url = v; }, 'http://127.0.0.1:8000'));
          var authBox = el('div');
          f.appendChild(authBox);
          function paintAuth() {
            authBox.replaceChildren();
            authBox.appendChild(el('label', '', t('mvmai_mcp_custom_auth')));
            authBox.appendChild(select([['none', t('mvmai_mcp_custom_auth_none')], ['bearer', t('mvmai_mcp_custom_auth_bearer')],
              ['header', t('mvmai_mcp_custom_auth_header')]], d.auth_type, function (v) { d.auth_type = v; paintAuth(); }));
            if (d.auth_type === 'header') {
              authBox.appendChild(el('label', '', t('mvmai_mcp_custom_auth_name')));
              authBox.appendChild(input('text', d.auth_name, function (v) { d.auth_name = v; }, 'X-API-Key'));
            }
            if (d.auth_type !== 'none') {
              authBox.appendChild(el('label', '', t('mvmai_mcp_custom_secret')));
              var s = input('password', '', function (v) { secretTyped = v; }, d.has_secret ? t('mvmai_mcp_custom_secret_saved') : '');
              s.autocomplete = 'new-password';
              authBox.appendChild(s);
              authBox.appendChild(el('div', 'mvmai-mcp-note', t('mvmai_mcp_custom_secret_note')));
            }
          }
          paintAuth();
          // The folder is chosen with the shared picker, which also reaches shared
          // servers; typing a path works too. A chosen shared folder travels as
          // its id and path, so the server reads it through the sharing helpers.
          f.appendChild(el('label', '', t('mvmai_mcp_custom_folder')));
          var folderRow = el('div', 'mvmai-mcp-copy');
          var folderIn = input('text', d.project_path, function (v) { d.project_path = v; d._shared = null; }, '/var/www/my-app');
          folderRow.appendChild(folderIn);
          if (window.mvmOS && window.mvmOS.filePicker) {
            folderRow.appendChild(button(t('mvmai_mcp_custom_pick_folder'), function () {
              window.mvmOS.filePicker.ready().then(function () {
                return window.mvmOS.filePicker.open({mode: 'directory', sources: ['server', 'shared'], server: {roots: ['/'], start: '/var/www'},
                  labels: {title_directory: t('mvmai_mcp_custom_pick_folder'), where_directory: t('mvmai_mcp_custom_pick_where')}});
              }).then(function (r) {
                if (!r || !r.folder) return;
                var sh = r.folder.shared;
                if (sh) { d._shared = {folderId: sh.folderId, path: sh.path || ''}; d.project_path = (sh.folderName || '') + ':/' + String(sh.path || '').replace(/^\//, ''); }
                else if (r.folder.path) { d._shared = null; d.project_path = r.folder.path; }
                folderIn.value = d.project_path;
              });
            }));
          }
          f.appendChild(folderRow);
          line(t('mvmai_mcp_custom_run_as'), input('text', d.run_as, function (v) { d.run_as = v.trim(); }, 'ai-readonly'));
          f.appendChild(el('div', 'mvmai-mcp-note', t('mvmai_mcp_custom_run_as_note')));
          line(t('mvmai_mcp_custom_wants'), area(d.wants, function (v) { d.wants = v; }, t('mvmai_mcp_custom_wants_ph'), 3));
          var genState = el('div', 'mvmai-mcp-note');
          var gen = button(t('mvmai_mcp_custom_generate'), function () {
            if (d.tools.length && !window.confirm(t('mvmai_mcp_custom_generate_replace', {n: d.tools.length}))) return;
            gen.disabled = true; genState.className = 'mvmai-mcp-note'; genState.textContent = t('mvmai_mcp_custom_generating');
            api('/mcp/generate', {method: 'POST', body: JSON.stringify({folder: d._shared ? '' : d.project_path, shared: d._shared || null, wants: d.wants, base_url: d.base_url})}).then(function (r) {
              gen.disabled = false;
              if (r.__status !== 200 || !r.tools) {
                genState.className = 'mvmai-mcp-err'; genState.textContent = mcpErrText(r.error || r.detail) || t('mvmai_mcp_failed');
                return;
              }
              d.tools = r.tools;
              if (r.instructions && !d.instructions) d.instructions = r.instructions;
              genState.textContent = t('mvmai_mcp_custom_generated');
              instr.value = d.instructions;
              paintTools();
            });
          });
          f.appendChild(el('div', 'mvmai-mcp-actions')).appendChild(gen);
          f.appendChild(genState);
          var instr = line(t('mvmai_mcp_custom_instructions'), area(d.instructions, function (v) { d.instructions = v; }, t('mvmai_mcp_custom_instructions_ph'), 3));
          // Advanced settings: the limits of this app. Empty means the default
          // shown in the field; anything typed must stay inside the range.
          var LIMITS = [['command_seconds_max', 60, 1, 900], ['http_seconds', 25, 1, 300], ['result_chars', 100000, 1000, 2000000],
            ['description_chars', 500, 100, 2000], ['instructions_chars', 4000, 500, 20000], ['tools_max', 40, 1, 200],
            ['params_max', 20, 1, 50], ['arg_chars', 10000, 100, 200000]];
          var adv = document.createElement('details');
          adv.className = 'mvmai-mcp-adv';
          d.limits_set = d.limits_set || {};
          var advSum = document.createElement('summary');
          advSum.textContent = t('mvmai_mcp_custom_advanced');
          adv.appendChild(advSum);
          adv.appendChild(el('div', 'mvmai-mcp-note', t('mvmai_mcp_custom_advanced_note')));
          LIMITS.forEach(function (L) {
            var key = L[0];
            adv.appendChild(el('label', '', t('mvmai_mcp_lim_' + key) + ' (' + L[2] + '–' + L[3] + ')'));
            var inp = input('number', d.limits_set[key] != null ? String(d.limits_set[key]) : '', function (v) {
              if (v === '') delete d.limits_set[key]; else d.limits_set[key] = parseInt(v, 10);
            }, String(L[1]));
            inp.min = L[2]; inp.max = L[3]; inp.step = 1;
            adv.appendChild(inp);
          });
          if (Object.keys(d.limits_set).length) adv.open = true;
          f.appendChild(adv);
          f.appendChild(el('h4', 'mvmai-mcp-sub', t('mvmai_mcp_custom_tools')));
          var toolsBox = el('div');
          f.appendChild(toolsBox);

          function payload() {
            return {id: d.id, name: d.name, base_url: d.base_url, auth_type: d.auth_type, auth_name: d.auth_name,
              secret: secretTyped !== '' ? secretTyped : null, instructions: d.instructions, wants: d.wants,
              project_path: d.project_path, run_as: d.run_as || '', limits_set: d.limits_set || {}, tools: d.tools};
          }
          function paintTools() {
            toolsBox.replaceChildren();
            d.tools.forEach(function (tl, i) { toolsBox.appendChild(toolCard(tl, i)); });
            toolsBox.appendChild(button(t('mvmai_mcp_custom_tool_add'), function () {
              d.tools.push({name: '', description: '', kind: 'http', method: 'GET', path: '/', read: true, params: [], _open: true});
              paintTools();
            }));
          }
          function toolCard(tl, i) {
            var box = document.createElement('details');
            box.className = 'mvmai-mcp-card mvmai-mcp-ctool';
            box.open = !!tl._open;
            var sum = document.createElement('summary');
            function paintSum() {
              sum.replaceChildren();
              sum.appendChild(el('b', '', tl.name || '…'));
              sum.appendChild(el('span', 'mvmai-mcp-ro', tl.kind === 'command' ? '⌘' : (tl.method || 'GET')));
              sum.appendChild(el('span', 'mvmai-mcp-ro', t(tl.read ? 'mvmai_mcp_custom_reads' : 'mvmai_mcp_custom_changes')));
            }
            paintSum();
            box.appendChild(sum);
            var body = el('div', 'mvmai-mcp-form');
            box.appendChild(body);
            function row(label, node) { body.appendChild(el('label', '', label)); body.appendChild(node); }
            row(t('mvmai_mcp_custom_tool_name'), input('text', tl.name, function (v) { tl.name = v; paintSum(); }, 'list_orders'));
            row(t('mvmai_mcp_custom_tool_desc'), area(tl.description, function (v) { tl.description = v; }, '', 2));
            row(t('mvmai_mcp_custom_tool_kind'), select([['http', t('mvmai_mcp_custom_kind_http')], ['command', t('mvmai_mcp_custom_kind_command')]],
              tl.kind || 'http', function (v) { tl.kind = v; if (v === 'command' && !tl.argv) tl.argv = ['']; paintKind(); paintSum(); }));
            var kindBox = el('div');
            body.appendChild(kindBox);
            function paintKind() {
              kindBox.replaceChildren();
              function r2(label, node) { kindBox.appendChild(el('label', '', label)); kindBox.appendChild(node); }
              if (tl.kind === 'command') {
                r2(t('mvmai_mcp_custom_argv'), area((tl.argv || []).join('\n'), function (v) { tl.argv = v.split('\n'); }, 'php\nartisan\norders:list\n{status}', 4));
                kindBox.appendChild(el('div', 'mvmai-mcp-note', t('mvmai_mcp_custom_argv_hint')));
                r2(t('mvmai_mcp_custom_cwd'), input('text', tl.cwd, function (v) { tl.cwd = v; }, '/var/www/my-app'));
                r2(t('mvmai_mcp_custom_timeout'), input('text', String(tl.timeout || 20), function (v) { tl.timeout = parseInt(v, 10) || 20; }));
              } else {
                r2(t('mvmai_mcp_custom_method'), select(['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map(function (m) { return [m, m]; }),
                  tl.method || 'GET', function (v) { tl.method = v; paintSum(); }));
                r2(t('mvmai_mcp_custom_path'), input('text', tl.path, function (v) { tl.path = v; }, '/api/orders/{id}'));
              }
            }
            paintKind();
            var ro = document.createElement('label');
            ro.className = 'mvmai-mcp-on';
            var roc = document.createElement('input');
            roc.type = 'checkbox'; roc.checked = !!tl.read;
            roc.onchange = function () { tl.read = roc.checked; paintSum(); };
            ro.appendChild(roc); ro.appendChild(document.createTextNode(' ' + t('mvmai_mcp_custom_read_label')));
            body.appendChild(ro);
            body.appendChild(el('label', '', t('mvmai_mcp_custom_params')));
            var pBox = el('div');
            body.appendChild(pBox);
            function paintParams() {
              pBox.replaceChildren();
              (tl.params = tl.params || []).forEach(function (p, pi) {
                var pr = el('div', 'mvmai-mcp-prow');
                pr.appendChild(input('text', p.name, function (v) { p.name = v; }, 'id'));
                pr.appendChild(select(['string', 'integer', 'number', 'boolean'].map(function (k) { return [k, t('mvmai_mcp_custom_type_' + k)]; }),
                  p.type || 'string', function (v) { p.type = v; }));
                var rq = document.createElement('label');
                rq.className = 'mvmai-mcp-on';
                var rqc = document.createElement('input');
                rqc.type = 'checkbox'; rqc.checked = !!p.required;
                rqc.onchange = function () { p.required = rqc.checked; };
                rq.appendChild(rqc); rq.appendChild(document.createTextNode(' ' + t('mvmai_mcp_custom_param_required')));
                pr.appendChild(rq);
                pr.appendChild(input('text', p.description, function (v) { p.description = v; }, t('mvmai_mcp_custom_param_desc')));
                pr.appendChild(button('✕', function () { tl.params.splice(pi, 1); paintParams(); paintTest(); }));
                pBox.appendChild(pr);
              });
              pBox.appendChild(button(t('mvmai_mcp_custom_param_add'), function () {
                tl.params.push({name: '', type: 'string', required: false, description: ''}); paintParams(); paintTest();
              }));
            }
            paintParams();
            var testBox = el('div', 'mvmai-mcp-test');
            body.appendChild(testBox);
            function paintTest() {
              testBox.replaceChildren();
              var open = el('div', 'mvmai-mcp-actions');
              var openBtn = button(t('mvmai_mcp_custom_test'), function () {
                testBox.classList.toggle('open');
                if (testBox.classList.contains('open')) paintTestForm();
              });
              open.appendChild(openBtn);
              testBox.appendChild(open);
              var inner = el('div', 'mvmai-mcp-testform');
              testBox.appendChild(inner);
              function paintTestForm() {
                inner.replaceChildren();
                var vals = {};
                (tl.params || []).filter(function (p) { return p.name; }).forEach(function (p) {
                  inner.appendChild(el('label', '', p.name + (p.required ? ' *' : '')));
                  inner.appendChild(input('text', '', function (v) { vals[p.name] = v; }, p.description || ''));
                });
                var out = el('pre', 'mvmai-mcp-testout');
                var run = button(t('mvmai_mcp_custom_test_run'), function () {
                  if (!tl.read && !window.confirm(t('mvmai_mcp_custom_test_confirm'))) return;
                  var args = {};
                  Object.keys(vals).forEach(function (k) { if (vals[k] !== '') args[k] = vals[k]; });
                  run.disabled = true; out.className = 'mvmai-mcp-testout'; out.textContent = '…';
                  ext('/custom/test', 'POST', {definition: payload(), tool: tl.name, args: args, confirmed: !tl.read}).then(function (r) {
                    run.disabled = false;
                    if (r.__status !== 200) { out.className = 'mvmai-mcp-testout bad'; out.textContent = t('mvmai_mcp_custom_test_fail') + ': ' + mcpErrText(r.detail || r.error); return; }
                    out.className = 'mvmai-mcp-testout' + (r.ok ? '' : ' bad');
                    out.textContent = (r.ok ? t('mvmai_mcp_custom_test_ok') : t('mvmai_mcp_custom_test_fail')) + '\n' + String(r.text || '').slice(0, 4000);
                  });
                });
                var ra = el('div', 'mvmai-mcp-actions'); ra.appendChild(run);
                inner.appendChild(ra);
                inner.appendChild(out);
              }
              if (testBox.classList.contains('open')) paintTestForm();
            }
            paintTest();
            var rm = el('div', 'mvmai-mcp-actions');
            rm.appendChild(button(t('mvmai_mcp_custom_remove'), function () { d.tools.splice(i, 1); paintTools(); }));
            body.appendChild(rm);
            return box;
          }
          paintTools();
          var state = el('div', 'mvmai-mcp-err');
          f.appendChild(state);
          var actions = el('div', 'mvmai-mcp-actions');
          var save = button(t('mvmai_mcp_custom_save'), function () {
            save.disabled = true; state.textContent = '';
            var body = payload();
            body.tools = body.tools.map(function (tl) { var c = Object.assign({}, tl); delete c._open; return c; });
            ext(def ? '/custom/' + def.id : '/custom', def ? 'PUT' : 'POST', body).then(function (r) {
              save.disabled = false;
              if (r.__status !== 200) { state.textContent = mcpErrText(r.detail || r.error) || t('mvmai_mcp_failed'); return; }
              renderOut();
            });
          }, 'primary');
          actions.appendChild(save);
          actions.appendChild(button(t('mvmai_mcp_custom_cancel'), function () { renderOut(); }));
          f.appendChild(actions);
        }
        // Offered only where the feature exists for this profile.
        probeOut().then(function (r) { if (r.state || r.locked) { outReady = true; panel.querySelector('[data-tab="out"]').hidden = false; } });

        // The add / edit form.
        function form(c) {
          bodyEl.replaceChildren();
          var f = el('div', 'mvmai-mcp-form');
          bodyEl.appendChild(f);
          var fields = {};
          function field(label, input, key) {
            f.appendChild(el('label', '', label));
            f.appendChild(input);
            fields[key] = input;
            return input;
          }
          function text(type, value, placeholder) {
            var i = document.createElement('input');
            i.type = type;
            i.value = value || '';
            if (placeholder) i.placeholder = placeholder;
            return i;
          }
          function select(options, value) {
            var s = document.createElement('select');
            options.forEach(function (o) {
              var op = document.createElement('option');
              op.value = o[0]; op.textContent = o[1];
              s.appendChild(op);
            });
            s.value = value;
            return s;
          }
          field(t('mvmai_mcp_name'), text('text', c && c.name), 'name').maxLength = 60;
          var transport = c ? c.transport : 'http';
          var types = [['http', t('mvmai_mcp_type_http')]];
          if (canStdio) types.push(['stdio', t('mvmai_mcp_type_stdio')]);
          var typeSel = field(t('mvmai_mcp_type'), select(types, transport), 'transport');
          var httpBox = el('div'), stdioBox = el('div');
          f.appendChild(httpBox);
          f.appendChild(stdioBox);
          var url = text('text', c && c.url, 'https://');
          httpBox.appendChild(el('label', '', t('mvmai_mcp_url')));
          httpBox.appendChild(url);
          var cmd = text('text', c && c.command, 'npx -y some-mcp-server');
          stdioBox.appendChild(el('label', '', t('mvmai_mcp_command')));
          stdioBox.appendChild(cmd);
          var env = document.createElement('textarea');
          env.placeholder = 'KEY=value';
          var envTouched = false;
          env.oninput = function () { envTouched = true; };
          stdioBox.appendChild(el('label', '', t('mvmai_mcp_env')));
          stdioBox.appendChild(env);
          if (c && c.env_keys.length) stdioBox.appendChild(el('div', 'mvmai-mcp-note', t('mvmai_mcp_env_set', {keys: c.env_keys.join(', ')})));
          stdioBox.appendChild(el('div', 'mvmai-mcp-note', t('mvmai_mcp_stdio_note')));
          var authSel = field(t('mvmai_mcp_auth'), select([['none', t('mvmai_mcp_auth_none')], ['bearer', t('mvmai_mcp_auth_bearer')],
            ['header', t('mvmai_mcp_auth_header')]], c ? c.auth_type : 'none'), 'auth_type');
          var authBox = el('div');
          f.appendChild(authBox);
          var headerName = text('text', c && c.auth_name, 'X-API-Key');
          var headerWrap = el('div');
          headerWrap.appendChild(el('label', '', t('mvmai_mcp_header_name')));
          headerWrap.appendChild(headerName);
          authBox.appendChild(headerWrap);
          var secret = text('password', '');
          secret.autocomplete = 'new-password';
          var secretTouched = false;
          secret.oninput = function () { secretTouched = true; };
          authBox.appendChild(el('label', '', t('mvmai_mcp_token')));
          authBox.appendChild(secret);
          if (c && c.has_secret) authBox.appendChild(el('div', 'mvmai-mcp-note', t('mvmai_mcp_token_saved')));
          var confirmSel = field(t('mvmai_mcp_confirm'), select([['writes', t('mvmai_mcp_confirm_writes')],
            ['never', t('mvmai_mcp_confirm_never')]], c ? c.confirm : 'writes'), 'confirm');
          function sync() {
            httpBox.hidden = typeSel.value !== 'http';
            stdioBox.hidden = typeSel.value !== 'stdio';
            authBox.hidden = authSel.value === 'none';
            headerWrap.hidden = authSel.value !== 'header';
          }
          typeSel.onchange = sync;
          authSel.onchange = sync;
          sync();
          var state = el('div', 'mvmai-mcp-err');
          f.appendChild(state);
          var actions = el('div', 'mvmai-mcp-actions');
          var save = button(t('mvmai_mcp_save'), function () {
            var data = {name: fields.name.value, transport: typeSel.value, auth_type: authSel.value, confirm: confirmSel.value};
            if (typeSel.value === 'http') data.url = url.value; else data.command = cmd.value;
            if (typeSel.value === 'stdio' && (envTouched || !c)) data.env = env.value;
            if (authSel.value === 'header') data.auth_name = headerName.value;
            if (authSel.value !== 'none' && (secretTouched || !c)) data.secret = secret.value;
            save.disabled = true;
            state.textContent = '';
            save.textContent = t('mvmai_mcp_checking');
            api(c ? '/mcp/connectors/' + c.id : '/mcp/connectors', {method: c ? 'PATCH' : 'POST', body: JSON.stringify(data)})
              .then(function (d) {
                if (d.__status === 200 && d.connector) { replace(d.connector); render(); return; }
                save.disabled = false;
                save.textContent = t('mvmai_mcp_save');
                state.textContent = failText(d);
              });
          }, 'primary');
          actions.appendChild(save);
          actions.appendChild(button(t('mvmai_mcp_cancel'), render));
          f.appendChild(actions);
        }

        bodyEl.appendChild(el('div', 'mvmai-gal-empty', '…'));
        api('/mcp/connectors').then(function (d) {
          if (d.__status !== 200) { bodyEl.replaceChildren(el('div', 'mvmai-gal-empty', t('mvmai_mcp_failed'))); return; }
          connectors = d.connectors || [];
          canStdio = !!d.can_stdio;
          render();
        });
      }
      if (mcpBtn) { mcpBtn.onclick = function () { openConnectors(); }; paintMcp(); }

      if (me.is_admin) {
        providerPoll = setInterval(function () {
          if (!root.isConnected) { clearInterval(providerPoll); return; }
          if (!document.hidden) refreshProviderMetadata();
        }, 30000);
      }

      if (me.is_admin) {
        var execWrap = root.querySelector('.mvmai-exec-wrap');
        var execBtn = root.querySelector('.mvmai-exec-btn');
        var execMenu = root.querySelector('.mvmai-exec-menu');
        var execState = { enabled: false, auto: false };

        function renderExecBtn() {
          execBtn.classList.toggle('on', execState.enabled && !execState.auto);
          execBtn.classList.toggle('auto', execState.enabled && execState.auto);
          execBtn.querySelector('.mvmai-exec-state').textContent = !execState.enabled
            ? t('mvmai_pub_exec_off') : (execState.auto ? t('mvmai_pub_exec_auto_short') : t('mvmai_pub_exec_confirm'));
          var mode = !execState.enabled ? 'readonly' : (execState.auto ? 'auto' : 'confirm');
          var radio = execMenu.querySelector('input[name="mvmai-pub-exec-mode"][value="' + mode + '"]');
          if (radio) radio.checked = true;
        }

        function saveExecMode(mode) {
          execState.enabled = mode !== 'readonly';
          execState.auto = mode === 'auto';
          renderExecBtn();
          api('/exec-settings', {method: 'POST', body: JSON.stringify({enabled: execState.enabled, auto: execState.auto})});
        }

        var branchModeSel = execMenu.querySelector('.mvmai-branch-mode');
        api('/branch-settings').then(function (data) { if (data.__status === 200 && data.mode) branchModeSel.value = data.mode; });
        branchModeSel.onchange = function () { api('/branch-settings', {method: 'POST', body: JSON.stringify({mode: branchModeSel.value})}); };
        api('/exec-settings').then(function (data) {
          if (data.__status !== 200) return;
          execState.enabled = !!data.enabled;
          execState.auto = !!data.auto;
          renderExecBtn();
        });

        // The menu lives in the window itself, not in the sidebar, whose edge would cut it off.
        root.querySelector('.mvmai-widget').appendChild(execMenu);
        execBtn.onclick = function (e) {
          e.stopPropagation();
          execMenu.hidden = !execMenu.hidden;
          if (!execMenu.hidden) {
            var wr = root.querySelector('.mvmai-widget').getBoundingClientRect();
            var br = execBtn.getBoundingClientRect();
            execMenu.style.top = (br.bottom - wr.top + 6) + 'px';
            execMenu.style.left = Math.max(8, Math.min(br.left - wr.left, wr.width - 248)) + 'px';
          }
        };
        document.addEventListener('click', function (e) { if (!execWrap.contains(e.target) && !execMenu.contains(e.target)) execMenu.hidden = true; });
        execMenu.querySelectorAll('input[name="mvmai-pub-exec-mode"]').forEach(function (r) {
          r.addEventListener('change', function (e) { if (e.target.checked) saveExecMode(e.target.value); });
        });
      }

      var projectsListEl = root.querySelector('.mvmai-projects-list');
      var projectBadgeEl = root.querySelector('.mvmai-project-badge');
      var newProjectBtn = root.querySelector('.mvmai-project-new-btn');

      var sidebarProjectHeaderEl = root.querySelector('.mvmai-sidebar-project-header');
      var filetreeNavEl = root.querySelector('.mvmai-filetree-nav');
      var filetreeLinkEl = root.querySelector('.mvmai-filetree-link');
      var sidebarFiletreeEl = root.querySelector('.mvmai-sidebar-filetree');
      var projectsSectionEl = root.querySelector('.mvmai-projects-section');
      var branchSlotEl = root.querySelector('.mvmai-toolbar-branch');
      var filetreeExpanded = false;
      var filetreeProjectId = null;

      function syncFiletreeVisibility() {
        var projectId = activeProject && activeProject.path ? activeProject.id + '|' + activeProject.path : null;
        if (projectId !== filetreeProjectId) {
          filetreeProjectId = projectId;
          filetreeExpanded = false;
          lastGitSignature = '';
          sidebarFiletreeEl.innerHTML = '';
          branchSlotEl.innerHTML = '';
        }
        filetreeNavEl.hidden = !projectId;
        sidebarFiletreeEl.hidden = !projectId || !filetreeExpanded;
        sidebarFiletreeEl.classList.toggle('collapsed', !filetreeExpanded);
        filetreeLinkEl.textContent = '📁';
        filetreeLinkEl.title = t('mvmai_pub_view_files');
        filetreeLinkEl.setAttribute('aria-label', t('mvmai_pub_view_files'));
        filetreeLinkEl.classList.toggle('active', filetreeExpanded);
        filetreeLinkEl.setAttribute('aria-expanded', String(filetreeExpanded));
      }

      filetreeLinkEl.onclick = function () {
        filetreeExpanded = !filetreeExpanded;
        syncFiletreeVisibility();
        if (filetreeExpanded) renderInlineFileTree(true);
      };

      function updateProjectBadge() {
        updateWhereBar();
        if (!projectBadgeEl) return;
        if (!activeProject) { projectBadgeEl.hidden = true; return; }
        projectBadgeEl.hidden = false;
        projectBadgeEl.textContent = '📁 ' + activeProject.name + (activeProject.section_name ? ' · ' + activeProject.section_name : '');
      }

      // The project as the open chat uses it: the chosen section's folder replaces the project folder.
      function withSection(p, sectionId) {
        if (!p) return p;
        var pick = (p.sections || []).filter(function (x) { return x.id === sectionId; })[0] || null;
        if (!pick) return Object.assign({}, p, {section_id: '', section_name: '', locked_branch: p.main_locked_branch || ''});
        return Object.assign({}, p, {path: pick.path || p.path, section_id: pick.id, section_name: pick.name,
          locked_branch: pick.locked_branch || ''});
      }
      function mainLabel(p) { return (p && p.main_name) || t('mvmai_pub_section_general'); }
      function sectionQuery(project, first) {
        return project && project.section_id ? (first ? '?' : '&') + 'section_id=' + encodeURIComponent(project.section_id) : '';
      }

      var whereEl = root.querySelector('.mvmai-whereami');
      var currentBranch = '';

      // The section is chosen from the strip above the chat: a click lists the sections of the project.
      function openSectionPop(anchor) {
        var raw = activeProject && projects.filter(function (x) { return x.id === activeProject.id; })[0];
        if (!raw || sending || archivedSession) return;
        closeBranchPop();
        var pop = document.createElement('div');
        pop.className = 'mvmai-branch-pop';
        var list = document.createElement('div');
        list.className = 'mvmai-branch-list';
        [{id: '', name: mainLabel(raw)}].concat(raw.sections || []).forEach(function (x) {
          var b = document.createElement('button');
          b.type = 'button';
          b.className = 'mvmai-branch-item' + (x.id === (activeProject.section_id || '') ? ' active' : '');
          b.textContent = '📂 ' + x.name;
          b.onclick = function () {
            closeBranchPop();
            if (x.id === (activeProject.section_id || '')) return;
            switchSection(saveChatContext(), raw, x.id, 'user', null);
          };
          list.appendChild(b);
        });
        pop.appendChild(list);
        var widget = root.querySelector('.mvmai-widget');
        widget.appendChild(pop);
        var wr = widget.getBoundingClientRect(), br = anchor.getBoundingClientRect();
        pop.style.top = (br.bottom - wr.top + 6) + 'px';
        pop.style.left = Math.max(8, Math.min(br.left - wr.left, wr.width - 272)) + 'px';
        pop.addEventListener('click', function (e) { e.stopPropagation(); });
        setTimeout(function () { document.addEventListener('click', closeBranchPop, {once: true}); }, 0);
      }
      function updateWhereBar() {
        if (!whereEl) return;
        if (!activeProject) { whereEl.hidden = true; return; }
        whereEl.hidden = false;
        whereEl.replaceChildren();
        function part(html) { var span = document.createElement('span'); span.innerHTML = html; whereEl.appendChild(span); }
        part('📁 <b>' + esc(activeProject.name) + '</b>');
        var raw = projects.filter(function (x) { return x.id === activeProject.id; })[0];
        if ((raw && (raw.sections || []).length) || activeProject.section_name) {
          part('📂 <b>' + esc(activeProject.section_name || mainLabel(activeProject)) + '</b> ▾');
          var secEl = whereEl.lastChild;
          secEl.style.cursor = 'pointer';
          secEl.title = t('mvmai_pub_section_pick');
          secEl.setAttribute('role', 'button');
          secEl.tabIndex = 0;
          secEl.onclick = function (e) { e.stopPropagation(); openSectionPop(secEl); };
          secEl.onkeydown = function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openSectionPop(secEl); } };
        }
        if (activeProject.locked_branch) {
          part('⎇ <b>' + esc(activeProject.locked_branch) + '</b> 🔒');
          whereEl.lastChild.className = 'mvmai-branch-locked';
          whereEl.lastChild.title = t('mvmai_pub_lock_to_branch') + ' ' + activeProject.locked_branch;
        } else if (currentBranch) {
          part('⎇ <b>' + esc(currentBranch) + '</b>');
          // Like the branch in the sidebar: opens Git Manager on this repository, when it is installed.
          if (typeof GitManager !== 'undefined' && activeProject.path) {
            var link = whereEl.lastChild, repoPath = activeProject.path;
            link.style.cursor = 'pointer';
            link.style.color = 'var(--pub-accent,#89b4fa)';
            link.setAttribute('role', 'button');
            link.tabIndex = 0;
            var open = function () { GitManager.openRepo(repoPath); };
            link.onclick = open;
            link.onkeydown = function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } };
          }
          // The chat belongs to another branch than the folder is on now.
          var wanted = chatBranch();
          if (wanted && wanted !== currentBranch) {
            var warn = document.createElement('button');
            warn.type = 'button';
            warn.className = 'mvmai-branch-warn';
            warn.textContent = '!';
            warn.title = t('mvmai_pub_branch_warn_title', {chat: wanted});
            warn.setAttribute('aria-label', warn.title);
            warn.onclick = function (e) { e.stopPropagation(); openBranchWarn(warn); };
            whereEl.appendChild(warn);
          }
        }
        if (activeProject.path) part('<span class="mvmai-where-path">' + esc(activeProject.path) + '</span>');
        else if (activeProject.remote) part('<span class="mvmai-where-path">SSH · ' + esc(activeProject.remote.name || '') + ' · /' + esc(activeProject.remote.folder || '') + '</span>');
      }

      function renderProjects() {
        if (!projectsListEl) return;
        projectsListEl.innerHTML = '';
        var noneRow = document.createElement('div');
        noneRow.className = 'mvmai-project-row mvmai-project-none';
        noneRow.innerHTML = '<span class="mvmai-project-row-title"></span>';
        noneRow.querySelector('.mvmai-project-row-title').textContent = '📂 ' + t('mvmai_pub_no_project');
        noneRow.onclick = enterNoProjectView;
        projectsListEl.appendChild(noneRow);
        if (!projects.length) {
          projectsListEl.insertAdjacentHTML('beforeend', '<div class="mvmai-no-sessions">' + esc(t('mvmai_pub_no_projects')) + '</div>');
          return;
        }
        projects.forEach(function (p) {
          var row = document.createElement('div');
          row.className = 'mvmai-project-row';
          row.innerHTML =
            '<span class="mvmai-project-row-title"></span>' +
            '<button class="mvmai-s-btn mvmai-project-edit-btn" title="' + esc(t('mvmai_pub_edit')) + '">✎</button>' +
            '<button class="mvmai-s-btn mvmai-project-del-btn" title="' + esc(t('mvmai_pub_delete')) + '">🗑</button>';
          row.querySelector('.mvmai-project-row-title').textContent = p.name;
          row.onclick = function () { enterProjectView(p); };
          row.querySelector('.mvmai-project-edit-btn').onclick = function (e) {
            e.stopPropagation();
            showEditProjectDialog(p);
          };
          row.querySelector('.mvmai-project-del-btn').onclick = function (e) {
            e.stopPropagation();
            if (!confirm(t('mvmai_pub_project_del_confirm'))) return;
            api('/projects/' + p.id, {method: 'DELETE'}).then(function () {
              if (activeProject && activeProject.id === p.id) exitProjectView();
              loadProjects();
            });
          };
          projectsListEl.appendChild(row);
        });
      }

      function loadProjects() {
        return api('/projects').then(function (data) {
          if (data.__status !== 200) return;
          projects = data.projects || [];
          renderProjects();
          refreshProjectStart();
          if (viewScope === 'all' && me.is_admin) refreshSessionList();  // project labels need the names
        });
      }

      // Header, projects list and file tree follow what the sidebar is showing.
      function applyScopeChrome() {
        var inScope = viewScope !== 'all';
        sidebarProjectHeaderEl.hidden = !inScope;
        if (viewScope === 'none') sidebarProjectHeaderEl.querySelector('.mvmai-sidebar-project-title').textContent = '📂 ' + t('mvmai_pub_no_project');
        else if (viewScope === 'project' && activeProject) sidebarProjectHeaderEl.querySelector('.mvmai-sidebar-project-title').textContent = '📁 ' + activeProject.name;
        if (projectsSectionEl) projectsSectionEl.hidden = inScope;
        if (activeProject) renderInlineFileTree();
        else { if (sidebarFiletreeEl) sidebarFiletreeEl.innerHTML = ''; syncFiletreeVisibility(); }
        updateProjectBadge();
      }

      function enterNoProjectView() {
        newChatView();
        activeProject = null;
        viewScope = 'none';
        newProjectModel = null;
        var modelDialog = root.querySelector('.mvmai-model-dialog');
        if (modelDialog) modelDialog.remove();
        applyScopeChrome();
        sessionId = null; draftPins = [];
        archivedSession = false;
        chatLabel = null;
        chatProvider = null;
        chatModel = null;
        chatReasoningEffort = '';
        history = [];
        if (termPanel) termPanel.setChat(null);
        refreshComposer();
        showWelcome();
        refreshSessionList();
      }

      function enterProjectView(p) {
        newChatView();
        activeProject = withSection(p, null);
        viewScope = 'project';
        api('/projects/' + encodeURIComponent(p.id) + '/open', {method: 'POST'}).then(function (data) {
          if (data.__status === 200) loadProjects();
        });
        sidebarProjectHeaderEl.hidden = false;
        sidebarProjectHeaderEl.querySelector('.mvmai-sidebar-project-title').textContent = '📁 ' + p.name;
        if (projectsSectionEl) projectsSectionEl.hidden = true;
        updateProjectBadge();
        refreshSessionList();
        renderInlineFileTree();
        // Opening a project never continues whatever chat was open before.
        sessionId = null; draftPins = [];
        archivedSession = false;
        newProjectModel = null;
        chatLabel = null;
        chatProvider = null;
        chatModel = null;
        chatReasoningEffort = '';
        history = [];
        if (termPanel) termPanel.setChat(null);
        var modelDialog = root.querySelector('.mvmai-model-dialog');
        if (modelDialog) modelDialog.remove();
        refreshComposer();
        showProjectStart();
      }

      function exitProjectView() {
        newChatView();
        activeProject = null;
        viewScope = 'all';
        newProjectModel = null;
        var modelDialog = root.querySelector('.mvmai-model-dialog');
        if (modelDialog) modelDialog.remove();
        sidebarProjectHeaderEl.hidden = true;
        if (projectsSectionEl) projectsSectionEl.hidden = false;
        if (sidebarFiletreeEl) sidebarFiletreeEl.innerHTML = '';
        syncFiletreeVisibility();
        updateProjectBadge();
        sessionId = null; draftPins = [];
        archivedSession = false;
        newProjectModel = null;
        chatLabel = null;
        chatProvider = null;
        chatModel = null;
        chatReasoningEffort = '';
        history = [];
        if (termPanel) termPanel.setChat(null);
        refreshComposer();
        showWelcome();
        refreshSessionList();
      }

      sidebarProjectHeaderEl.querySelector('.mvmai-sidebar-back').onclick = exitProjectView;

      function fillDir(dirPath, container, statusMap, rootPath) {
        return fetch('/api/files?path=' + encodeURIComponent(dirPath), {headers: {'X-Pub-Token': token}})
          .then(function (r) { return r.json(); })
          .then(function (data) {
            var entries = (data.entries || data.files || data || []).filter(function (f) { return f.name.indexOf('.') !== 0; });
            entries.sort(function (a, b) {
              if ((a.type === 'dir') !== (b.type === 'dir')) return a.type === 'dir' ? -1 : 1;
              return a.name.localeCompare(b.name);
            });
            container.innerHTML = '';
            entries.forEach(function (f) {
              var full = dirPath.replace(/\/$/, '') + '/' + f.name;
              var rel = full.slice(rootPath.length + 1);
              var row = document.createElement('div');
              row.className = f.type === 'dir' ? 'mvmai-ft-dir' : 'mvmai-ft-file';
              var badge = '';
              if (f.type === 'dir') {
                var prefix = rel + '/';
                var changeCount = Object.keys(statusMap).filter(function (k) { return k.indexOf(prefix) === 0; }).length;
                if (changeCount) badge = '<span class="mvmai-ft-badge mvmai-ft-dir-badge" title="' + changeCount + '">' + changeCount + '</span>';
              } else if (statusMap[rel]) {
                badge = '<span class="mvmai-ft-badge mvmai-ft-' + statusMap[rel] + '">' + statusMap[rel] + '</span>';
              }
              row.innerHTML = '<span class="mvmai-ft-name">' + (f.type === 'dir' ? '📁' : '📄') + ' ' + esc(f.name) + '</span>' + badge;
              if (f.type === 'dir') {
                row.addEventListener('click', function () {
                  var next = row.nextElementSibling;
                  if (next && next.classList.contains('mvmai-ft-children')) { next.remove(); return; }
                  var sub = document.createElement('div');
                  sub.className = 'mvmai-ft-children';
                  row.after(sub);
                  fillDir(full, sub, statusMap, rootPath);
                });
              } else if (typeof CodeEditor !== 'undefined') {
                // Only present inside the mvmOS desktop shell — the public
                // page never loads codeeditor.js, so this stays read-only there.
                row.style.cursor = 'pointer';
                row.addEventListener('click', function () { CodeEditor.openFile(full); });
              }
              container.appendChild(row);
            });
            if (!entries.length) container.innerHTML = '<div class="mvmai-no-sessions">∅</div>';
          });
      }

      var lastGitSignature = '';
      var filetreeRenderId = 0;
      var gitPending = false;
      projectPoll = setInterval(function () {
        if (!root.isConnected) { clearInterval(projectPoll); return; }
        if (!document.hidden && activeProject && !gitPending) renderInlineFileTree(true);
      }, 20000);

      function renderInlineFileTree(quiet) {
        if (!sidebarFiletreeEl) return;
        syncFiletreeVisibility();
        if (!activeProject || !activeProject.path) return;
        var project = activeProject;
        var renderId = ++filetreeRenderId;
        gitPending = true;
        api('/projects/' + project.id + '/git-status' + sectionQuery(project, true)).then(function (git) {
          if (!activeProject || activeProject.id !== project.id || !root.isConnected || renderId !== filetreeRenderId) return;
          var signature = JSON.stringify([project.id, project.section_id, project.locked_branch, git]);
          var existingBody = sidebarFiletreeEl.querySelector('.mvmai-sidebar-filetree-body');
          if (quiet && signature === lastGitSignature && (!filetreeExpanded || (existingBody && existingBody.dataset.loaded))) return;
          var statusMap = {};
          ((git && git.added) || []).forEach(function (f) { statusMap[f] = 'A'; });
          ((git && git.modified) || []).forEach(function (f) { statusMap[f] = 'M'; });
          ((git && git.deleted) || []).forEach(function (f) { statusMap[f] = 'D'; });
          ((git && git.untracked) || []).forEach(function (f) { statusMap[f] = 'U'; });
          currentBranch = git && git.is_repo && !git.error ? git.branch || '' : '';
          updateWhereBar();
          var branchLabel = project.locked_branch ? '⎇ ' + project.locked_branch + ' 🔒' :
            git.error ? t('mvmai_pub_git_error') : git && git.is_repo ? ('⎇ ' + git.branch) : t('mvmai_pub_git_not_repo');
          var hasGitManager = typeof GitManager !== 'undefined';
          var canOpenGitManager = !project.locked_branch && git && git.is_repo && hasGitManager;
          var showInstallHint = !project.locked_branch && git && git.is_repo && !hasGitManager;
          // Keep the visible branch/tree in place until the complete replacement
          // is ready, avoiding intermediate loading and empty-directory layouts.
          var nextTree = document.createElement('div');
          var nextBranch = document.createElement('div');
          nextBranch.innerHTML = canOpenGitManager
            ? '<a href="#" class="mvmai-sidebar-filetree-branch mvmai-sidebar-filetree-branch-link">' + esc(branchLabel) + '</a>'
            : '<div class="mvmai-sidebar-filetree-branch">' + esc(branchLabel) + '</div>';
          if (project.locked_branch) nextBranch.firstChild.classList.add('mvmai-branch-locked');
          nextTree.innerHTML =
            (showInstallHint && filetreeExpanded ? '<div class="mvmai-sidebar-filetree-hint">' + esc(t('mvmai_pub_install_git_manager_hint')) + '</div>' : '') +
            '<div class="mvmai-sidebar-filetree-body"></div>';
          if (canOpenGitManager) {
            var branchLink = nextBranch.querySelector('.mvmai-sidebar-filetree-branch-link');
            var repoPath = activeProject.path;
            branchLink.addEventListener('click', function (e) {
              e.preventDefault();
              GitManager.openRepo(repoPath);
            });
          }
          var nextBody = nextTree.querySelector('.mvmai-sidebar-filetree-body');
          var ready = filetreeExpanded ? fillDir(project.path, nextBody, statusMap, project.path).then(function () {
            nextBody.dataset.loaded = 'true';
          }) : Promise.resolve();
          return ready.then(function () {
            if (!activeProject || activeProject.id !== project.id || !root.isConnected || renderId !== filetreeRenderId) return;
            sidebarFiletreeEl.replaceChildren.apply(sidebarFiletreeEl, Array.from(nextTree.childNodes));
            branchSlotEl.replaceChildren.apply(branchSlotEl, Array.from(nextBranch.childNodes));
            lastGitSignature = signature;
          });
        }).catch(function () {
          if (renderId === filetreeRenderId) lastGitSignature = '';
        }).finally(function () { if (renderId === filetreeRenderId) gitPending = false; });
      }

      function showFolderPicker(startPath, onSelect) {
        var backdrop = document.createElement('div');
        backdrop.className = 'mvmai-pub-dialog-backdrop';
        backdrop.innerHTML =
          '<div class="mvmai-pub-dialog">' +
          '<div class="mvmai-pub-dialog-title">' + esc(t('mvmai_pub_browse_title')) + '</div>' +
          '<div class="mvmai-pub-dialog-path"></div>' +
          '<div class="mvmai-pub-dialog-list"></div>' +
          '<div class="mvmai-pub-dialog-actions">' +
          '<button class="mvmai-confirm-no">' + esc(t('mvmai_pub_cancel')) + '</button>' +
          '<button class="mvmai-confirm-yes">' + esc(t('mvmai_pub_browse_select')) + '</button>' +
          '</div></div>';
        document.body.appendChild(backdrop);
        var pathEl = backdrop.querySelector('.mvmai-pub-dialog-path');
        var listEl2 = backdrop.querySelector('.mvmai-pub-dialog-list');
        var current = startPath || '/';

        function load(path) {
          api('/browse?path=' + encodeURIComponent(path)).then(function (data) {
            if (data.__status !== 200) return;
            current = data.path;
            pathEl.textContent = current;
            listEl2.innerHTML = '';
            if (data.parent) {
              var up = document.createElement('div');
              up.className = 'mvmai-browse-row';
              up.textContent = t('mvmai_pub_browse_up');
              up.onclick = function () { load(data.parent); };
              listEl2.appendChild(up);
            }
            (data.dirs || []).forEach(function (name) {
              var row = document.createElement('div');
              row.className = 'mvmai-browse-row';
              row.textContent = '📁 ' + name;
              row.onclick = function () { load(current.replace(/\/$/, '') + '/' + name); };
              listEl2.appendChild(row);
            });
          });
        }
        load(current);

        backdrop.querySelector('.mvmai-confirm-no').onclick = function () { backdrop.remove(); };
        backdrop.querySelector('.mvmai-confirm-yes').onclick = function () { onSelect(current); backdrop.remove(); };
      }

      // Same browse endpoint, but files are selectable too (used for picking
      // an instructions file such as CLAUDE.md) — folders are only for navigating.
      function showFilePicker(startPath, onSelect) {
        var backdrop = document.createElement('div');
        backdrop.className = 'mvmai-pub-dialog-backdrop';
        backdrop.innerHTML =
          '<div class="mvmai-pub-dialog">' +
          '<div class="mvmai-pub-dialog-title">' + esc(t('mvmai_pub_browse_title')) + '</div>' +
          '<div class="mvmai-pub-dialog-path"></div>' +
          '<div class="mvmai-pub-dialog-list"></div>' +
          '<div class="mvmai-pub-dialog-actions">' +
          '<button class="mvmai-confirm-no">' + esc(t('mvmai_pub_cancel')) + '</button>' +
          '</div></div>';
        document.body.appendChild(backdrop);
        var pathEl = backdrop.querySelector('.mvmai-pub-dialog-path');
        var listEl2 = backdrop.querySelector('.mvmai-pub-dialog-list');
        var current = startPath || '/';

        function load(path) {
          api('/browse?path=' + encodeURIComponent(path)).then(function (data) {
            if (data.__status !== 200) return;
            current = data.path;
            pathEl.textContent = current;
            listEl2.innerHTML = '';
            if (data.parent) {
              var up = document.createElement('div');
              up.className = 'mvmai-browse-row';
              up.textContent = t('mvmai_pub_browse_up');
              up.onclick = function () { load(data.parent); };
              listEl2.appendChild(up);
            }
            (data.dirs || []).forEach(function (name) {
              var row = document.createElement('div');
              row.className = 'mvmai-browse-row';
              row.textContent = '📁 ' + name;
              row.onclick = function () { load(current.replace(/\/$/, '') + '/' + name); };
              listEl2.appendChild(row);
            });
            (data.files || []).forEach(function (name) {
              var row = document.createElement('div');
              row.className = 'mvmai-browse-row';
              row.textContent = '📄 ' + name;
              row.onclick = function () {
                onSelect(current.replace(/\/$/, '') + '/' + name);
                backdrop.remove();
              };
              listEl2.appendChild(row);
            });
          });
        }
        load(current);

        backdrop.querySelector('.mvmai-confirm-no').onclick = function () { backdrop.remove(); };
      }

      // The project editor fills the chat column like the chat itself; saving or cancelling shows the chat again.
      function showNewProjectDialog() { openProjectEditor(null); }
      function showEditProjectDialog(p) { openProjectEditor(p); }

      function openProjectEditor(p) {
        var col = root.querySelector('.mvmai-chat-col');
        var old = col.querySelector('.mvmai-proj-editor');
        if (old) old.remove();
        var editor = document.createElement('div');
        editor.className = 'mvmai-proj-editor';
        function branchField(id, cls) {
          return '<label class="mvmai-proj-lbl" for="' + id + '">' + esc(t('mvmai_pub_lock_to_branch')) + '</label>' +
            '<div class="mvmai-proj-branch-field"><input type="text" id="' + id + '" class="' + cls + '" maxlength="250" spellcheck="false" autocapitalize="off" autocomplete="off" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="' + id + '-options">' +
            '<div id="' + id + '-options" class="mvmai-branch-list" role="listbox" hidden></div></div>' +
            '<div class="mvmai-pub-dialog-hint mvmai-proj-branch-status" role="status" hidden></div>';
        }
        editor.innerHTML =
          '<div class="mvmai-proj-editor-head"><button type="button" class="mvmai-proj-back" aria-label="' + esc(t('mvmai_pub_cancel')) + '">←</button>' +
          '<span class="mvmai-proj-editor-title">' + esc(t(p ? 'mvmai_pub_edit_project' : 'mvmai_pub_new_project')) + '</span></div>' +
          '<div class="mvmai-proj-editor-body"><div class="mvmai-proj-editor-col">' +
          '<div class="mvmai-proj-box mvmai-proj-general"><h3>' + esc(t('mvmai_pub_project_general')) + '</h3>' +
          '<label class="mvmai-proj-lbl">' + esc(t('mvmai_pub_project_name_full')) + '</label>' +
          '<input type="text" class="mvmai-proj-name" placeholder="' + esc(t('mvmai_pub_project_name_full')) + '">' +
          '<label class="mvmai-proj-lbl">' + esc(t('mvmai_pub_main_name_label')) + '</label>' +
          '<input type="text" class="mvmai-proj-main-name" placeholder="' + esc(t('mvmai_pub_section_general')) + '">' +
          '<div class="mvmai-proj-row"><input type="text" class="mvmai-proj-path" readonly placeholder="' + esc(t('mvmai_pub_project_path_optional')) + '">' +
          '<button type="button" class="mvmai-proj-path-browse">' + esc(t('mvmai_pub_project_browse')) + '</button>' +
          '<button type="button" class="mvmai-proj-path-clear" title="' + esc(t('mvmai_pub_clear')) + '">✕</button></div>' +
          '<div class="mvmai-pub-dialog-hint">' + esc(t('mvmai_pub_project_path_hint')) + '</div>' +
          branchField('mvmai-proj-main-branch', 'mvmai-proj-main-branch') +
          '<textarea class="mvmai-proj-instr" placeholder="' + esc(t('mvmai_pub_instructions_label')) + '"></textarea>' +
          '<div class="mvmai-proj-row"><input type="text" class="mvmai-proj-file" placeholder="' + esc(t('mvmai_pub_instructions_file_label')) + '">' +
          '<button type="button" class="mvmai-proj-file-browse">' + esc(t('mvmai_pub_project_browse')) + '</button>' +
          '<button type="button" class="mvmai-proj-file-clear" title="' + esc(t('mvmai_pub_clear')) + '">✕</button></div>' +
          '<div class="mvmai-pub-dialog-hint">' + esc(t('mvmai_pub_instructions_hint')) + '</div></div>' +
          '<div class="mvmai-proj-sections-head"><h3 style="margin:0">' + esc(t('mvmai_pub_section_title')) + '</h3>' +
          '<div class="mvmai-pub-dialog-hint">' + esc(t('mvmai_pub_section_hint')) + '</div></div>' +
          '<div class="mvmai-proj-sections" style="display:flex;flex-direction:column;gap:1.1rem"></div>' +
          '<div><button type="button" class="mvmai-proj-add">' + esc(t('mvmai_pub_section_add')) + '</button></div>' +
          '</div></div>' +
          '<div class="mvmai-proj-editor-foot"><span class="mvmai-proj-err" hidden style="margin-right:auto"></span>' +
          '<button type="button" class="mvmai-proj-cancel">' + esc(t('mvmai_pub_cancel')) + '</button>' +
          '<button type="button" class="mvmai-proj-save">' + esc(t(p ? 'mvmai_pub_save' : 'mvmai_pub_project_create')) + '</button></div>';
        col.appendChild(editor);
        function q(sel, scope) { return (scope || editor).querySelector(sel); }
        function close() { editor.remove(); }
        var nameEl = q('.mvmai-proj-name'), mainNameEl = q('.mvmai-proj-main-name'), pathEl = q('.mvmai-proj-path'), instrEl = q('.mvmai-proj-instr'), fileEl = q('.mvmai-proj-file');
        var errEl = q('.mvmai-proj-err'), listBox = q('.mvmai-proj-sections');
        nameEl.value = p ? p.name || '' : '';
        mainNameEl.value = p ? p.main_name || '' : '';
        var mainBranchEl = q('.mvmai-proj-main-branch');
        mainBranchEl.value = p ? p.main_locked_branch || '' : '';
        var remote = p && p.remote ? {connection_id: p.remote.connection_id, folder: p.remote.folder || '', name: p.remote.name || ''} : null;
        function remoteLabel() { return 'SSH · ' + remote.name + ' · /' + (remote.folder || ''); }
        function loadBranchOptions(input, path, sshFolder) {
          var list = input.nextElementSibling;
          var status = input.parentElement.nextElementSibling;
          var branches = [], options = [], active = -1, typed = false;
          if (input.branchRequest) input.branchRequest.abort();
          input.placeholder = t('mvmai_pub_branch_none');
          function showStatus(key) {
            status.textContent = key ? t(key) : '';
            status.hidden = !key;
          }
          function closeSuggestions() {
            list.hidden = true;
            input.setAttribute('aria-expanded', 'false');
            input.removeAttribute('aria-activedescendant');
            active = -1;
          }
          function choose(branch) {
            input.value = branch;
            showStatus();
            closeSuggestions();
          }
          function renderSuggestions() {
            closeSuggestions();
            var query = input.value.trim().toLowerCase();
            if (!branches.length || document.activeElement !== input) return;
            showStatus();
            if (!query) return;
            var prefix = [], other = [];
            for (var branch of branches) {
              var name = branch.toLowerCase();
              if (name.startsWith(query)) {
                prefix.push(branch);
                if (prefix.length === 8) break;
              } else if (other.length < 8 && name.includes(query)) {
                other.push(branch);
              }
            }
            options = prefix.concat(other).slice(0, 8).map(function (match, index) {
              var option = document.createElement('div');
              option.id = list.id + '-' + index;
              option.className = 'mvmai-branch-item';
              option.setAttribute('role', 'option');
              option.setAttribute('aria-selected', 'false');
              option.textContent = match;
              option.onpointerdown = function (event) { event.preventDefault(); };
              option.onclick = function () { choose(match); };
              return option;
            });
            list.replaceChildren(...options);
            if (!options.length) {
              showStatus('mvmai_pub_branch_no_match');
              return;
            }
            list.hidden = false;
            input.setAttribute('aria-expanded', 'true');
          }
          input.oninput = function () { typed = true; renderSuggestions(); };
          input.onblur = function () {
            typed = false;
            if (branches.length) showStatus();
            closeSuggestions();
          };
          input.onkeydown = function (event) {
            if (list.hidden) return;
            if (event.key === 'Escape') {
              event.preventDefault();
              event.stopPropagation();
              closeSuggestions();
            } else if (event.key === 'Enter' && active >= 0) {
              event.preventDefault();
              choose(options[active].textContent);
            } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              var delta = event.key === 'ArrowDown' ? 1 : -1;
              var next = active < 0 && delta < 0 ? options.length - 1 : (active + delta + options.length) % options.length;
              if (active >= 0) {
                options[active].classList.remove('active');
                options[active].setAttribute('aria-selected', 'false');
              }
              active = next;
              options[active].classList.add('active');
              options[active].setAttribute('aria-selected', 'true');
              input.setAttribute('aria-activedescendant', options[active].id);
              options[active].scrollIntoView({block: 'nearest'});
            }
          };
          closeSuggestions();
          showStatus();
          if (!path && !sshFolder) return;
          var request = new AbortController();
          input.branchRequest = request;
          showStatus('mvmai_pub_loading');
          api('/projects/branch-options', {
            method: 'POST', body: JSON.stringify({path: path, remote: sshFolder}), signal: request.signal
          }).then(function (info) {
            if (request.signal.aborted || !input.isConnected) return;
            if (info.__status !== 200 || info.error) {
              showStatus('mvmai_pub_branch_load_failed');
            } else if (!info.is_repo) {
              showStatus('mvmai_pub_branch_no_repo');
            } else {
              branches = info.branches || [];
              showStatus(branches.length ? '' : 'mvmai_pub_branch_no_match');
              if (branches.length) input.placeholder = t('mvmai_pub_branch_search');
              if (typed) renderSuggestions();
            }
          }).catch(function () {
            if (!request.signal.aborted && input.isConnected) showStatus('mvmai_pub_branch_load_failed');
          });
        }
        function updateMainBranches() {
          loadBranchOptions(mainBranchEl, remote ? '' : pathEl.value, remote);
          cards.forEach(function (card) { if (!card.path.value) card.updateBranches(); });
        }
        pathEl.value = remote ? remoteLabel() : (p ? p.path || '' : '');
        instrEl.value = p ? p.instructions || '' : '';
        fileEl.value = p ? p.instructions_file || '' : '';
        q('.mvmai-proj-back').onclick = close;
        q('.mvmai-proj-cancel').onclick = close;
        // One picker for the project folder: this server and the SSH folders (a folder on another server).
        q('.mvmai-proj-path-browse').onclick = async function () {
          try {
            await mvmOS.filePicker.ready();
            var r = await mvmOS.filePicker.open({mode: 'directory', sources: ['server', 'shared'], server: {roots: ['~', '/']}});
            if (!r || !r.folder) return;
            var sh = r.folder.shared;
            if (sh) {
              remote = {shared_id: sh.folderId, folder: sh.path || '', name: sh.folderName || ''};
              pathEl.value = remoteLabel();
            } else {
              remote = null;
              pathEl.value = r.folder.path || '';
            }
            updateMainBranches();
            errEl.hidden = true;
          } catch (e) {
            errEl.textContent = String((e && e.message) || e); errEl.hidden = false;
          }
        };
        q('.mvmai-proj-path-clear').onclick = function () { remote = null; pathEl.value = ''; updateMainBranches(); };
        q('.mvmai-proj-file-browse').onclick = async function () { try { await mvmOS.filePicker.ready(); var r = await mvmOS.filePicker.open({mode: 'file', sources: ['server']}); if (!r) return; var fe = r.files && r.files[0]; if (fe) fileEl.value = (fe.path || fe.relativePath || ''); } catch (e) { errEl.textContent = String((e && e.message) || e); errEl.hidden = false; } };
        q('.mvmai-proj-file-clear').onclick = function () { fileEl.value = ''; };

        var cards = [], nextBranchField = 0;
        function addSection(sec) {
          sec = sec || {};
          var box = document.createElement('div');
          box.className = 'mvmai-proj-box mvmai-proj-section';
          var branchId = 'mvmai-section-branch-' + (++nextBranchField);
          box.innerHTML =
            '<div class="mvmai-proj-sec-head"><input type="text" class="mvmai-sec-name" placeholder="' + esc(t('mvmai_pub_section_name_label')) + '">' +
            '<button type="button" class="mvmai-sec-remove">' + esc(t('mvmai_pub_section_remove')) + '</button></div>' +
            '<div class="mvmai-proj-row"><input type="text" class="mvmai-sec-path" readonly placeholder="' + esc(t('mvmai_pub_project_path_optional')) + '">' +
            '<button type="button" class="mvmai-sec-path-browse">' + esc(t('mvmai_pub_project_browse')) + '</button>' +
            '<button type="button" class="mvmai-sec-path-clear" title="' + esc(t('mvmai_pub_clear')) + '">✕</button></div>' +
            branchField(branchId, 'mvmai-sec-branch') +
            '<textarea class="mvmai-sec-desc" style="min-height:3.5rem" placeholder="' + esc(t('mvmai_pub_section_description_label')) + '"></textarea>' +
            '<textarea class="mvmai-sec-instr" placeholder="' + esc(t('mvmai_pub_instructions_label')) + '"></textarea>' +
            '<div class="mvmai-proj-row"><input type="text" class="mvmai-sec-file" placeholder="' + esc(t('mvmai_pub_instructions_file_label')) + '">' +
            '<button type="button" class="mvmai-sec-file-browse">' + esc(t('mvmai_pub_project_browse')) + '</button>' +
            '<button type="button" class="mvmai-sec-file-clear" title="' + esc(t('mvmai_pub_clear')) + '">✕</button></div>';
          listBox.appendChild(box);
          var card = {id: sec.id || '', box: box};
          function f(sel) { return box.querySelector(sel); }
          var branchEl = f('.mvmai-sec-branch');
          card.path = f('.mvmai-sec-path');
          card.updateBranches = function () {
            loadBranchOptions(branchEl, card.path.value || (remote ? '' : pathEl.value), card.path.value ? null : remote);
          };
          f('.mvmai-sec-name').value = sec.name || '';
          card.path.value = sec.path || '';
          branchEl.value = sec.locked_branch || '';
          f('.mvmai-sec-desc').value = sec.description || '';
          f('.mvmai-sec-instr').value = sec.instructions || '';
          f('.mvmai-sec-file').value = sec.instructions_file || '';
          f('.mvmai-sec-path-browse').onclick = async function () {
            try {
              await mvmOS.filePicker.ready();
              var r = await mvmOS.filePicker.open({mode: 'directory', sources: ['server'], server: {roots: ['~', '/']}});
              if (!r || !r.folder || r.folder.shared) return;
              card.path.value = r.folder.path || '';
              card.updateBranches();
              errEl.hidden = true;
            } catch (e) {
              errEl.textContent = String((e && e.message) || e); errEl.hidden = false;
            }
          };
          f('.mvmai-sec-path-clear').onclick = function () { card.path.value = ''; card.updateBranches(); };
          f('.mvmai-sec-file-browse').onclick = async function () { try { await mvmOS.filePicker.ready(); var r = await mvmOS.filePicker.open({mode: 'file', sources: ['server']}); if (!r) return; var fe = r.files && r.files[0]; if (fe) f('.mvmai-sec-file').value = (fe.path || fe.relativePath || ''); } catch (e) { errEl.textContent = String((e && e.message) || e); errEl.hidden = false; } };
          f('.mvmai-sec-file-clear').onclick = function () { f('.mvmai-sec-file').value = ''; };
          f('.mvmai-sec-remove').onclick = function () {
            if (!confirm(t('mvmai_pub_section_remove_confirm'))) return;
            cards.splice(cards.indexOf(card), 1);
            box.remove();
          };
          card.value = function () {
            return {id: card.id, name: f('.mvmai-sec-name').value.trim(), path: card.path.value.trim(),
              locked_branch: branchEl.value.trim(),
              description: f('.mvmai-sec-desc').value, instructions: f('.mvmai-sec-instr').value,
              instructions_file: f('.mvmai-sec-file').value.trim()};
          };
          cards.push(card);
          card.updateBranches();
          return card;
        }
        ((p && p.sections) || []).forEach(addSection);
        loadBranchOptions(mainBranchEl, remote ? '' : pathEl.value, remote);
        q('.mvmai-proj-add').onclick = function () {
          var card = addSection({});
          card.box.scrollIntoView({block: 'nearest'});
          card.box.querySelector('.mvmai-sec-name').focus();
        };

        q('.mvmai-proj-save').onclick = function () {
          var btn = this;
          errEl.hidden = true;
          var name = nameEl.value.trim();
          if (!name) { errEl.hidden = false; errEl.textContent = t('mvmai_pub_project_name_required'); nameEl.focus(); return; }
          var sections = cards.map(function (c) { return c.value(); });
          if (sections.some(function (x) { return !x.name; })) { errEl.hidden = false; errEl.textContent = t('mvmai_pub_section_name_required'); return; }
          btn.disabled = true;
          var payload = {name: name, main_name: mainNameEl.value.trim(), main_locked_branch: mainBranchEl.value.trim(),
            path: remote ? '' : pathEl.value.trim(), remote: remote || {}, instructions: instrEl.value, instructions_file: fileEl.value.trim(), sections: sections};
          api(p ? '/projects/' + p.id : '/projects', {method: p ? 'PATCH' : 'POST', body: JSON.stringify(payload)}).then(function (data) {
            if (data.__status !== 200) {
              errEl.hidden = false; errEl.textContent = data.error === 'invalid_locked_branch' ? t('mvmai_pub_invalid_locked_branch') : data.error || 'Error';
              btn.disabled = false;
              return;
            }
            close();
            var saved = data.project;
            if (p && activeProject && activeProject.id === p.id) {
              activeProject = withSection(saved, activeProject.section_id);
              sidebarProjectHeaderEl.querySelector('.mvmai-sidebar-project-title').textContent = '📁 ' + saved.name;
              renderInlineFileTree();
              updateProjectBadge();
              refreshComposer();
            }
            loadProjects();
          });
        };
        nameEl.focus();
      }

      var projectsReady = Promise.resolve();
      if (me.is_admin && newProjectBtn) {
        newProjectBtn.onclick = showNewProjectDialog;
        projectsReady = loadProjects();
      }

      function showWelcome() {
        if (projectStartState()) { showProjectStart(); return; }
        var welcomeKey = me.is_admin ? 'mvmai_pub_welcome_admin'
          : (me.has_api_bridge ? 'mvmai_pub_welcome_user_bridge' : 'mvmai_pub_welcome_user_plain');
        listEl.innerHTML = '<div class="mvmai-welcome">' + esc(t(welcomeKey)) + '</div>';
      }
      showWelcome();

      function refreshProjectStart() {
        if (listEl.firstElementChild?.classList.contains('mvmai-start')) showProjectStart();
      }

      function showProjectStart() {
        if (!projectStartState()) return;
        var home = viewScope === 'all' && !activeProject;
        var grouped = new Map();
        sessionsCache.forEach(function (session) {
          if (session.archived_at) return;
          var key = session.project_id || null;
          if (!grouped.has(key)) grouped.set(key, []);
          grouped.get(key).push(session);
        });
        var grid = document.createElement('div');
        grid.className = 'mvmai-start' + (home ? ' mvmai-start-home' : '');
        (home ? [null].concat(projects) : [activeProject]).forEach(function (project) {
          var card = document.createElement('section');
          card.className = 'mvmai-start-card';
          var name = project ? project.name : t('mvmai_pub_no_project');
          var title = document.createElement('h2');
          title.className = 'mvmai-start-title';
          title.textContent = (project ? '📁 ' : '📂 ') + name;
          var newBtn = document.createElement('button');
          newBtn.type = 'button';
          newBtn.className = 'mvmai-start-new';
          newBtn.textContent = '+ ' + t('mvmai_pub_new_chat');
          newBtn.setAttribute('aria-label', t('mvmai_pub_new_chat') + ' · ' + name);
          newBtn.onclick = function () {
            if (home && project) enterProjectView(project);
            closeSidebar();
            chooseProjectModel();
          };
          card.append(title, newBtn);

          var rows = grouped.get(project ? project.id : null) || [];
          if (home) {
            rows = rows.sort(function (a, b) {
              return (b.last_sent_at ?? b.updated_at ?? 0) - (a.last_sent_at ?? a.updated_at ?? 0);
            }).slice(0, 3);
          }
          var list = document.createElement('div');
          list.className = 'mvmai-start-list';
          if (!rows.length && !home) {
            var none = document.createElement('div');
            none.className = 'mvmai-start-empty';
            none.textContent = t('mvmai_pub_no_sessions');
            list.appendChild(none);
          }
          rows.forEach(function (session) {
            var button = document.createElement('button');
            button.type = 'button';
            button.className = 'mvmai-start-chat';
            button.textContent = button.title = session.title || t('mvmai_pub_new_chat');
            button.onclick = function () { openSession(session.id); };
            list.appendChild(button);
          });
          if (list.childElementCount) card.appendChild(list);
          grid.appendChild(card);
        });
        listEl.replaceChildren(grid);
      }

      function scrollDown() { listEl.scrollTop = listEl.scrollHeight; }

      function openSidebar() { sidebarEl.classList.add('open'); backdropEl.classList.add('open'); }
      function closeSidebar() {
        closeSessionMenu();
        closeSessionActions();
        sidebarEl.classList.remove('open', 'mobile-open');
        backdropEl.classList.remove('open');
        if (desktopBody) chatShell.querySelector('.as-sidebar-overlay')?.remove();
      }
      if (desktopBody) {
        var mobileSidebarQuery = window.matchMedia('(max-width: 767px)');
        var sidebarInitialized = false;
        function syncDesktopSidebar() {
          if (!mobileSidebarQuery.matches) {
            if (sidebarInitialized) closeSidebar();
            return;
          }
          if (!sidebarInitialized) {
            window.mvmOS.initMobileSidebar(desktopBody);
            sidebarInitialized = true;
          }
        }
        syncDesktopSidebar();
        mobileSidebarQuery.addEventListener('change', syncDesktopSidebar);
        mobileSidebarCleanup = function () { mobileSidebarQuery.removeEventListener('change', syncDesktopSidebar); };
      }
      histBtn.onclick = function () { openSidebar(); refreshSessionList(); };
      backdropEl.onclick = closeSidebar;
      archiveLinkEl.onclick = function () {
        archiveExpanded = !archiveExpanded;
        renderArchiveList();
      };

      function restoreSession(id) {
        if (sending) return;
        api('/sessions/' + encodeURIComponent(id) + '/restore', {method: 'POST'}).then(function (data) {
          if (data.__status !== 200) return;
          if (sessionId === id) {
            archivedSession = false;
            refreshComposer();
            if (termPanel) termPanel.setChat(id);
          }
          refreshSessionList();
        });
      }

      function renderArchiveList() {
        var archived = sessionsCache.filter(function (s) { return !!s.archived_at && inViewScope(s); });
        archiveLinkEl.textContent = '🗃 ' + archived.length;
        archiveLinkEl.title = t('mvmai_pub_archived') + ' (' + archived.length + ')';
        archiveLinkEl.setAttribute('aria-label', archiveLinkEl.title);
        archiveLinkEl.classList.toggle('active', archiveExpanded);
        archiveLinkEl.setAttribute('aria-expanded', String(archiveExpanded));
        archiveListEl.hidden = !archiveExpanded;
        archiveDeleteAllEl.hidden = !archiveExpanded || !archived.length;
        if (!archiveExpanded) return;
        archiveListEl.innerHTML = '';
        if (!archived.length) {
          archiveListEl.innerHTML = '<div class="mvmai-no-sessions">' + esc(t('mvmai_pub_no_archived')) + '</div>';
          return;
        }
        archived.forEach(function (s) {
          var row = document.createElement('div');
          row.className = 'mvmai-session-row' + (s.id === sessionId ? ' active' : '');
          row.innerHTML = '<div class="mvmai-session-text"><span class="mvmai-session-title"></span>' +
            renderSessionProject(s) + '</div>' +
            '<button class="mvmai-s-btn mvmai-s-restore" title="' + esc(t('mvmai_pub_restore')) + '">↩</button>' +
            '<button class="mvmai-s-btn mvmai-s-delete" title="' + esc(t('mvmai_pub_delete')) + '">🗑</button>';
          row.querySelector('.mvmai-session-title').textContent = s.title || t('mvmai_pub_new_chat');
          row.onclick = function () { openSession(s.id); };
          row.querySelector('.mvmai-s-restore').onclick = function (e) {
            e.stopPropagation();
            restoreSession(s.id);
          };
          row.querySelector('.mvmai-s-delete').onclick = function (e) {
            e.stopPropagation();
            if (sending || !confirm(t('mvmai_pub_delete_confirm'))) return;
            api('/sessions/' + encodeURIComponent(s.id), {method: 'DELETE'}).then(function (data) {
              if (data.__status !== 200) return;
              if (s.id === sessionId) {
                sessionId = null; draftPins = []; archivedSession = false; chatLabel = null; chatProvider = null; chatModel = null; chatReasoningEffort = ''; history = [];
                if (termPanel) termPanel.setChat(null);
                refreshComposer(); showWelcome();
              }
              refreshSessionList();
            });
          };
          archiveListEl.appendChild(row);
        });
      }

      archiveDeleteAllEl.onclick = function () {
        if (sending || !confirm(t('mvmai_pub_delete_all_archived_confirm'))) return;
        // At home that is every archived chat; inside a project or "No project" only the ones listed there.
        var doomed = sessionsCache.filter(function (s) { return !!s.archived_at && inViewScope(s); });
        var removal = viewScope === 'all'
          ? api('/sessions/archived', {method: 'DELETE'})
          : Promise.all(doomed.map(function (s) { return api('/sessions/' + encodeURIComponent(s.id), {method: 'DELETE'}); }))
            .then(function (results) { return {__status: results.every(function (r) { return r.__status === 200; }) ? 200 : 500}; });
        removal.then(function (data) {
          if (data.__status !== 200) return;
          if (archivedSession && (viewScope === 'all' || doomed.some(function (s) { return s.id === sessionId; }))) {
            sessionId = null; draftPins = []; archivedSession = false; chatLabel = null; chatProvider = null; chatModel = null; chatReasoningEffort = ''; history = [];
            if (termPanel) termPanel.setChat(null);
            refreshComposer(); showWelcome();
          }
          refreshSessionList();
        });
      };
      archiveRestoreEl.onclick = function () {
        if (sessionId && archivedSession) restoreSession(sessionId);
      };

      var sessionMenuEl = document.createElement('div');
      sessionMenuEl.className = 'mvmai-session-menu';
      sessionMenuEl.setAttribute('role', 'menu');
      sessionMenuEl.setAttribute('aria-label', t('mvmai_pub_chat_actions_hint'));
      sessionMenuEl.hidden = true;
      sidebarEl.appendChild(sessionMenuEl);
      var revealedSessionRow = null;

      function closeSessionMenu() { sessionMenuEl.hidden = true; }
      function closeSessionActions() {
        if (revealedSessionRow) revealedSessionRow.classList.remove('revealed');
        revealedSessionRow = null;
      }
      function revealSessionActions(row) {
        closeSessionMenu();
        closeSessionActions();
        row.classList.add('revealed');
        revealedSessionRow = row;
      }

      function toggleSessionPin(s) {
        api('/sessions/' + encodeURIComponent(s.id) + '/pin', {
          method: 'POST', body: JSON.stringify({pinned: !s.pinned_at})
        }).then(function (data) { if (data.__status === 200) refreshSessionList(); });
      }

      function archiveActiveSession(s) {
        if (chatContexts[s.id] && chatContexts[s.id].sending) return;
        api('/sessions/' + encodeURIComponent(s.id) + '/archive', {method: 'POST'}).then(function (data) {
          if (data.__status !== 200) return;
          if (s.id === sessionId) { archivedSession = true; refreshComposer(); }
          refreshSessionList();
        });
      }

      function renameSession(s, row) {
        var titleEl = row.querySelector('.mvmai-session-title');
        if (!titleEl) return;
        var input = document.createElement('input');
        var finished = false;
        input.className = 'mvmai-session-edit';
        input.type = 'text';
        input.value = s.title || '';
        input.setAttribute('aria-label', t('mvmai_pub_rename'));
        titleEl.replaceWith(input);
        input.focus();
        input.select();

        function finish(save) {
          if (finished) return;
          finished = true;
          var next = input.value.trim();
          if (!save || !next || next === (s.title || '')) {
            refreshSessionList();
            return;
          }
          api('/sessions/' + encodeURIComponent(s.id), {
            method: 'PATCH', body: JSON.stringify({title: next})
          }).then(function () { refreshSessionList(); });
        }
        input.addEventListener('click', function (event) { event.stopPropagation(); });
        input.addEventListener('keydown', function (event) {
          if (event.key === 'Enter') { event.preventDefault(); finish(true); }
          else if (event.key === 'Escape') { event.preventDefault(); finish(false); }
        });
        input.addEventListener('blur', function () { finish(true); });
      }

      function openSessionMenu(s, row, clientX, clientY, focusMenu) {
        closeSessionActions();
        sessionMenuEl.textContent = '';
        function addAction(label, action, disabled) {
          var button = document.createElement('button');
          button.type = 'button';
          button.setAttribute('role', 'menuitem');
          button.textContent = label;
          button.disabled = !!disabled;
          button.onclick = function (event) { event.stopPropagation(); closeSessionMenu(); action(); };
          sessionMenuEl.appendChild(button);
        }
        addAction(t(s.pinned_at ? 'mvmai_pub_unpin' : 'mvmai_pub_pin'), function () { toggleSessionPin(s); });
        addAction(t('mvmai_pub_rename'), function () { renameSession(s, row); });
        if (me.is_admin && s.project_id && !s.archived_at && !projectOfSession(s)?.locked_branch) {
          addAction(t('mvmai_pub_branch_menu'), function () { openBranchDialog(s); });
        }
        if (!s.pinned_at) addAction(t('mvmai_pub_archive'), function () { archiveActiveSession(s); },
          chatContexts[s.id] && chatContexts[s.id].sending);
        sessionMenuEl.hidden = false;
        var bounds = sidebarEl.getBoundingClientRect();
        sessionMenuEl.style.left = Math.max(4, Math.min(clientX - bounds.left, bounds.width - sessionMenuEl.offsetWidth - 4)) + 'px';
        sessionMenuEl.style.top = Math.max(4, Math.min(clientY - bounds.top, bounds.height - sessionMenuEl.offsetHeight - 4)) + 'px';
        if (focusMenu) sessionMenuEl.querySelector('button').focus();
      }

      function onSessionMenuPointer(event) {
        if (!sessionMenuEl.hidden && !sessionMenuEl.contains(event.target)) closeSessionMenu();
        if (revealedSessionRow && !revealedSessionRow.contains(event.target)) closeSessionActions();
      }
      function onSessionMenuKey(event) {
        if (event.key === 'Escape' && !sessionMenuEl.hidden) { closeSessionMenu(); event.preventDefault(); }
      }
      document.addEventListener('pointerdown', onSessionMenuPointer);
      document.addEventListener('keydown', onSessionMenuKey);
      function onSessionListScroll() { closeSessionMenu(); closeSessionActions(); }
      sidebarListEl.addEventListener('scroll', onSessionListScroll);
      sessionMenuCleanup = function () {
        document.removeEventListener('pointerdown', onSessionMenuPointer);
        document.removeEventListener('keydown', onSessionMenuKey);
        sidebarListEl.removeEventListener('scroll', onSessionListScroll);
      };

      // Chats of what the sidebar shows (home = every project), and the label saying which project one belongs to.
      function inViewScope(s) {
        if (viewScope === 'all') return true;
        return viewScope === 'project' && activeProject ? s.project_id === activeProject.id : !s.project_id;
      }
      function projectOfSession(s) {
        if (s.id === sessionId && activeProject && activeProject.id === s.project_id) return activeProject;
        return withSection(projects.find(function (p) { return p.id === s.project_id; }), s.section_id);
      }

      function renderSessionProject(s) {
        if (viewScope !== 'all' || !me.is_admin) return '';
        var owner = projectOfSession(s);
        var label = owner ? '📁 ' + owner.name : '📂 ' + t('mvmai_pub_no_project');
        if (owner && (owner.sections || []).length) {
          label += ' · 📂 ' + (owner.section_name || mainLabel(owner));
        }
        var branch = owner && (owner.locked_branch || s.branch);
        return '<span class="mvmai-session-project">' + esc(label) + '</span>' +
          (branch ? '<span class="mvmai-session-branch">⎇ ' + esc(branch) +
            (owner.locked_branch ? ' 🔒' : '') + '</span>' : '');
      }

      function refreshSessionList() {
        if (titleRefreshTimer) { clearTimeout(titleRefreshTimer); titleRefreshTimer = null; }
        return api('/sessions').then(function (data) {
          if (data.__status !== 200) return;
          closeSessionMenu();
          closeSessionActions();
          sessionsCache = data.sessions || [];
          refreshProjectStart();
          if (me.is_admin && activeProject) updateWhereBar();
          if (sessionsCache.some(function (s) { return s.title_pending; })) {
            titleRefreshTimer = setTimeout(refreshSessionList, 2500);
          }
          var current = sessionsCache.filter(function (s) { return s.id === sessionId; })[0];
          if (current && archivedSession !== !!current.archived_at) {
            archivedSession = !!current.archived_at;
            refreshComposer();
          }
          var sessions = sessionsCache.filter(function (s) {
            return !s.archived_at && inViewScope(s);
          });
          renderArchiveList();
          if (!sessions.length) {
            sidebarListEl.innerHTML = '<div class="mvmai-no-sessions">' + esc(t('mvmai_pub_no_sessions')) + '</div>';
            return;
          }
          sidebarListEl.innerHTML = '';
          sessions.forEach(function (s) {
            var row = document.createElement('div');
            row.className = 'mvmai-session-row mvmai-session-main' + (s.id === sessionId ? ' active' : '') + (s.pinned_at ? ' pinned' : '');
            row.innerHTML =
              '<div class="mvmai-session-text"><span class="mvmai-session-title"></span>' +
              renderSessionProject(s) +
              (s.label ? '<span class="mvmai-session-label"></span>' : '') + '</div>' +
              '<div class="mvmai-session-actions">' +
              '<button class="mvmai-s-btn mvmai-s-pin" type="button" title="' +
              esc(t(s.pinned_at ? 'mvmai_pub_unpin' : 'mvmai_pub_pin')) + '" aria-label="' +
              esc(t(s.pinned_at ? 'mvmai_pub_unpin' : 'mvmai_pub_pin')) + '">📌</button>' +
              '<button class="mvmai-s-btn mvmai-s-rename" type="button" title="' + esc(t('mvmai_pub_rename')) +
              '" aria-label="' + esc(t('mvmai_pub_rename')) + '">✎</button>' +
              (s.pinned_at ? '' : '<button class="mvmai-s-btn mvmai-s-archive" type="button" title="' +
              esc(t('mvmai_pub_archive')) + '" aria-label="' + esc(t('mvmai_pub_archive')) + '">🗃</button>') + '</div>';
            row.querySelector('.mvmai-session-title').textContent = s.title || t('mvmai_pub_new_chat');
            if (chatContexts[s.id] && chatContexts[s.id].sending) {
              var workingTurn = chatContexts[s.id].turn;
              if (workingTurn) {
                var working = document.createElement('canvas');
                working.className = 'mvmai-session-activity';
                working.setAttribute('aria-hidden', 'true');
                row.insertBefore(working, row.firstChild);
                workingTurn.sidebarCanvas = working;
                row.setAttribute('aria-busy', 'true');
              }
            }
            if (s.label) row.querySelector('.mvmai-session-label').textContent = s.label;
            row.tabIndex = 0;
            row.setAttribute('role', 'group');
            row.setAttribute('aria-label', s.title || t('mvmai_pub_new_chat'));
            row.title = (s.title || t('mvmai_pub_new_chat')) + '\n' + t('mvmai_pub_chat_actions_hint');
            row.querySelector('.mvmai-s-pin').onclick = function (event) {
              event.stopPropagation(); closeSessionActions(); toggleSessionPin(s);
            };
            row.querySelector('.mvmai-s-rename').onclick = function (event) {
              event.stopPropagation(); closeSessionActions(); renameSession(s, row);
            };
            var mobileArchive = row.querySelector('.mvmai-s-archive');
            if (mobileArchive) {
              mobileArchive.disabled = !!(chatContexts[s.id] && chatContexts[s.id].sending);
              mobileArchive.onclick = function (event) {
                event.stopPropagation(); closeSessionActions(); archiveActiveSession(s);
              };
            }
            var suppressClickUntil = 0;
            var holdTimer = null;
            var holdX = 0, holdY = 0;
            var trackingTouch = false;
            function cancelHold() { if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; } }
            row.onclick = function () {
              if (Date.now() < suppressClickUntil) return;
              if (row.classList.contains('revealed')) { closeSessionActions(); return; }
              closeSessionMenu();
              openSession(s.id);
            };
            row.oncontextmenu = function (event) {
              event.preventDefault();
              cancelHold();
              if (event.pointerType === 'touch') suppressClickUntil = Date.now() + 600;
              openSessionMenu(s, row, event.clientX, event.clientY, false);
            };
            row.onpointerdown = function (event) {
              if (event.pointerType !== 'touch' || row.querySelector('.mvmai-session-actions').contains(event.target)) return;
              trackingTouch = true;
              holdX = event.clientX; holdY = event.clientY;
              cancelHold();
              holdTimer = setTimeout(function () {
                holdTimer = null;
                suppressClickUntil = Date.now() + 600;
                openSessionMenu(s, row, holdX, holdY, false);
              }, 500);
            };
            row.onpointermove = function (event) {
              if (holdTimer && (Math.abs(event.clientX - holdX) > 10 || Math.abs(event.clientY - holdY) > 10)) cancelHold();
            };
            row.onpointerup = function (event) {
              cancelHold();
              if (trackingTouch && window.matchMedia('(max-width:640px)').matches) {
                var dx = event.clientX - holdX;
                var dy = event.clientY - holdY;
                if (Math.abs(dx) > 35 && Math.abs(dx) > Math.abs(dy) * 1.2) {
                  if (dx < 0) revealSessionActions(row);
                  else closeSessionActions();
                  suppressClickUntil = Date.now() + 600;
                }
              }
              trackingTouch = false;
            };
            row.onpointercancel = function () { cancelHold(); trackingTouch = false; };
            row.onkeydown = function (event) {
              if (event.target !== row) return;
              if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
                event.preventDefault();
                var bounds = row.getBoundingClientRect();
                openSessionMenu(s, row, bounds.left + 12, bounds.bottom, true);
              } else if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                openSession(s.id);
              }
            };
            sidebarListEl.appendChild(row);
          });
        });
      }

      function openSession(id) {
        var requestVersion = ++viewVersion;
        function scrollOpenedChatDown() {
          var openedContext = chatContext;
          scrollDown();
          requestAnimationFrame(function () {
            if (chatContext === openedContext && sessionId === id) scrollDown();
          });
        }
        Promise.all([api('/sessions/' + encodeURIComponent(id) + '/messages?lang=' + encodeURIComponent(uiLang() || 'en')),
          projectsReady, sessionsReady]).then(function (responses) {
          var data = responses[0];
          if (data.__status !== 200 || requestVersion !== viewVersion) return;
          var cached = chatContexts[id];
          if (cached === chatContext) { closeSidebar(); scrollOpenedChatDown(); refreshSessionList(); if (me.is_admin) loadProjects(); return; }
          if (cached) restoreChatContext(cached); else newChatView();
          sessionId = id;
          archivedSession = !!data.archived_at;
          newProjectModel = null;
          var modelDialog = root.querySelector('.mvmai-model-dialog');
          if (modelDialog) modelDialog.remove();
          chatLabel = data.provider_label || null;
          chatProvider = data.provider || null;
          chatModel = data.model || null;
          chatReasoningEffort = data.reasoning_effort || '';
          chatPreset = data.model_preset || null;
          refreshComposer();
          var row = sessionsCache.filter(function (s) { return s.id === id; })[0];
          var pid = row && row.project_id;
          activeProject = pid ? withSection(projects.filter(function (p) { return p.id === pid; })[0] || {id: pid, name: pid, path: ''}, row.section_id) : null;
          if (termPanel) termPanel.setChat(archivedSession ? null : id);
          if (activeProject) { if (viewScope === 'none') viewScope = 'project'; }
          else if (viewScope === 'project') viewScope = 'all';
          applyScopeChrome();
          if (!cached) {
            history = data.messages || [];
            listEl.innerHTML = '';
            var any = false;
            history.forEach(function (m) {
              if (m.role === 'model_switch') {
                addModelSwitchNote(m);
                any = true;
              } else if (m.role === 'section_switch') {
                addSectionNote(m, null, null);
                any = true;
              } else if (m.role === 'summary' && m.content) {
                addCompactedNote(m.content);
                any = true;
              } else if ((m.role === 'user' || m.role === 'assistant') && m.content) {
                addBubble(m.role, m.content, null, m.created_at, null, m.provider_label, m.duration_ms, m.place);
                any = true;
              } else if (m.role === 'tool' && m.content && m.content.indexOf('"image_id"') >= 0) {
                // A picture made earlier in this chat.
                try {
                  var made = JSON.parse(m.content);
                  if (made.image_id) {
                    var pic = document.createElement('div');
                    pic.className = 'mvmai-tool-card';
                    pic.innerHTML = '<div class="mvmai-tool-head">🖼 ' + esc(t('mvmai_pub_image_done')) + '</div>';
                    listEl.appendChild(pic);
                    showGeneratedImage(pic, made.image_id);
                    any = true;
                  }
                } catch (e) { /* not a picture */ }
              }
            });
            if (!any) showWelcome();
          }
          saveChatContext();
          closeSidebar();
          scrollOpenedChatDown();
          refreshSessionList().then(function () { updateWhereBar(); checkBranchOnOpen(id); });
          if (me.is_admin) loadProjects();
        });
      }

      newChatBtn.onclick = function () {
        newChatView();
        // From home or "No project" a new chat has no project; inside a project it belongs to it.
        if (viewScope !== 'project') { activeProject = null; applyScopeChrome(); }
        sessionId = null; draftPins = [];
        archivedSession = false;
        newProjectModel = null;
        if (termPanel) termPanel.setChat(null);
        chatLabel = null;
        chatProvider = null;
        chatModel = null;
        chatReasoningEffort = '';
        refreshComposer();
        history = [];
        showWelcome();
        closeSidebar();
        refreshSessionList();
        if (me.is_admin) chooseProjectModel();
      };

      var sessionsReady = refreshSessionList();

      // Files the model offers: [[file:/abs/path]] (administrators, fetched from the
      // server) and ```file:name.ext blocks (text made right here in the browser).
      function extractDownloads(content) {
        var files = [];
        var text = String(content || '').replace(/```file:([^\s`]{1,120})[^\n]*\n([\s\S]*?)```/g, function (all, name, body) {
          files.push({name: name.replace(/[\\/]/g, '_'), text: body});
          return '';
        });
        if (me && me.is_admin) {
          text = text.replace(/\[\[file:(\/[^\]\n]{1,1000})\]\]/g, function (all, path) {
            files.push({name: path.split('/').pop(), path: path});
            return '';
          });
        }
        return {text: text.trim(), files: files};
      }

      function saveBlob(blob, name) {
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = url; a.download = name;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(function () { URL.revokeObjectURL(url); }, 10000);
      }

      function downloadRow(files) {
        var row = document.createElement('div');
        row.className = 'mvmai-downloads';
        files.forEach(function (f) {
          // A picture the model offers is shown as a preview that opens larger on click.
          var ext = f.path && /\.(png|jpe?g|webp|gif)$/i.exec(f.name);
          if (ext) {
            var headers = {'X-Pub-Token': token};
            if (isDesktop) headers['X-MvmAI-Surface'] = 'desktop';
            fetch(API + '/download?path=' + encodeURIComponent(f.path), {headers: headers})
              .then(function (r) { if (!r.ok) throw new Error('gone'); return r.blob(); })
              .then(async function (blob) {
                var type = {png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif'}[ext[1].toLowerCase()];
                var img = makeThumb(URL.createObjectURL(new Blob([blob], {type: type})));
                img.classList.add('mvmai-genimg');
                img.alt = f.name;
                var wrap = document.createElement('div');
                wrap.style.flex = '0 0 100%';
                wrap.appendChild(img);
                await img.decode().catch(() => {});
                updateChatList(row.closest('.mvmai-list'), () => row.prepend(wrap));
              }).catch(function () {});
          }
          var b = document.createElement('button');
          b.type = 'button';
          b.className = 'mvmai-download';
          b.textContent = '⬇ ' + f.name;
          b.onclick = function () {
            if (f.path) {
              b.disabled = true;
              var headers = {'X-Pub-Token': token};
              if (isDesktop) headers['X-MvmAI-Surface'] = 'desktop';
              fetch(API + '/download?path=' + encodeURIComponent(f.path), {headers: headers})
                .then(function (r) { if (!r.ok) throw new Error('x'); return r.blob(); })
                .then(function (blob) { saveBlob(blob, f.name); })
                .catch(function () { addNote(t('mvmai_pub_download_failed')); })
                .then(function () { b.disabled = false; });
            } else {
              saveBlob(new Blob([f.text], {type: 'text/plain;charset=utf-8'}), f.name);
            }
          };
          row.appendChild(b);
        });
        return row;
      }

      // A picture shown larger over the chat; a click or Escape closes it.
      function openLightbox(src) {
        var box = document.createElement('div');
        box.className = 'mvmai-lightbox';
        var img = document.createElement('img');
        img.src = src;
        box.appendChild(img);
        function close() { box.remove(); document.removeEventListener('keydown', onKey); }
        function onKey(e) { if (e.key === 'Escape') close(); }
        var x = document.createElement('button');
        x.type = 'button';
        x.className = 'mvmai-lightbox-close';
        x.textContent = '✕';
        x.title = t('mvmai_gal_close');
        x.onclick = function (e) { e.stopPropagation(); close(); };
        box.appendChild(x);
        box.onclick = close;
        document.addEventListener('keydown', onKey);
        root.querySelector('.mvmai-widget').appendChild(box);
      }

      function makeThumb(src) {
        var img = document.createElement('img');
        img.className = 'mvmai-thumb';
        img.src = src;
        img.onclick = function (e) { e.stopPropagation(); openLightbox(src); };
        return img;
      }

      // Small pictures of what was attached: the ones sent a moment ago come
      // with the message; in an older chat the images the administrator saved on
      // the server are fetched again (they stay a week).
      function addThumbs(el, thumbs, content) {
        var box = document.createElement('div');
        box.className = 'mvmai-thumbs';
        (thumbs || []).forEach(function (src) { box.appendChild(makeThumb(src)); });
        if (!thumbs && me && me.is_admin) {
          var re = /\[Attached file saved on the server: ([^\]]+\.(?:png|jpe?g|webp|gif))\]/gi, m;
          while ((m = re.exec(content || ''))) {
            (function (path) {
              fetch(API + '/attachment?path=' + encodeURIComponent(path), {headers: {'X-Pub-Token': token}}).then(function (r) {
                if (!r.ok) throw new Error('gone');
                return r.blob();
              }).then(async function (blob) {
                var img = makeThumb(URL.createObjectURL(blob));
                await img.decode().catch(() => {});
                updateChatList(el.closest('.mvmai-list'), () => {
                  box.appendChild(img);
                  if (!box.parentNode) el.appendChild(box);
                });
              }).catch(function () {});
            })(m[1]);
          }
        }
        if (thumbs && thumbs.length) el.appendChild(box);
      }

      function formatElapsed(milliseconds) {
        var seconds = Math.max(0, Math.floor(milliseconds / 1000));
        return Math.floor(seconds / 60) + ':' + ('0' + seconds % 60).slice(-2);
      }

      function addBubble(role, content, thumbs, createdAt, ctx, savedLabel, durationMs, place) {
        var targetList = ctx ? ctx.listEl : listEl;
        var el = document.createElement('div');
        el.className = 'mvmai-msg ' + role;
        var offered = role === 'assistant' ? extractDownloads(content) : null;
        el.innerHTML = role === 'assistant' ? markdown(offered ? offered.text : content) : nl2br(content);
        if (role === 'assistant' && place && (place.s || place.b)) {
          var placeEl = document.createElement('div');
          placeEl.className = 'mvmai-msg-place';
          var placeName = place.s || (activeProject && (activeProject.sections || []).length ? mainLabel(activeProject) : '');
          placeEl.textContent = [placeName ? '📂 ' + placeName : '', place.b ? '⎇ ' + place.b : ''].filter(Boolean).join(' · ');
          el.insertBefore(placeEl, el.firstChild);
        }
        if (offered && offered.files.length) el.appendChild(downloadRow(offered.files));
        if (role === 'user') addThumbs(el, thumbs, content);
        var label = role === 'assistant' ? (savedLabel || (ctx ? ctx.chatLabel : currentLabel())) : null;
        var time = formatMessageTime(createdAt);
        if (label || time) {
          var meta = document.createElement('div');
          meta.className = 'mvmai-msg-meta';
          if (label) {
            var providerEl = document.createElement('span');
            providerEl.className = 'mvmai-provider-label';
            providerEl.textContent = label;
            meta.appendChild(providerEl);
          }
          if (time) {
            var timeEl = document.createElement('time');
            timeEl.className = 'mvmai-msg-time';
            timeEl.dateTime = new Date(Number(createdAt) * 1000).toISOString();
            timeEl.textContent = time;
            if (role === 'assistant' && Number.isFinite(durationMs) && durationMs >= 0) {
              timeEl.textContent += ' (' + formatElapsed(durationMs) + ')';
            }
            meta.appendChild(timeEl);
          }
          el.appendChild(meta);
        }
        updateChatList(targetList, () => targetList.appendChild(el));
        return el;
      }

      function addNote(text, ctx) {
        var targetList = ctx ? ctx.listEl : listEl;
        var el = document.createElement('div');
        el.className = 'mvmai-msg system-note';
        el.textContent = text;
        updateChatList(targetList, () => targetList.appendChild(el));
      }

      function addModelSwitchNote(message, ctx) {
        try {
          var details = JSON.parse(message.content || '{}');
          addNote(t('mvmai_pub_model_changed', {model: modelWithReasoning(details.to || '', details.reasoning_effort)}), ctx);
        } catch (e) {}
      }

      function addCompactedNote(summaryText) {
        var el = document.createElement('div');
        el.className = 'mvmai-msg system-note';
        el.textContent = t('mvmai_pub_compacted_note');
        if (summaryText) {
          var body = document.createElement('div');
          body.className = 'mvmai-tool-out';
          body.textContent = summaryText;
          body.hidden = true;
          var toggle = document.createElement('button');
          toggle.type = 'button';
          toggle.className = 'mvmai-tool-toggle';
          function sync() {
            toggle.textContent = (body.hidden ? '▸ ' : '▾ ') + t(body.hidden ? 'mvmai_pub_view_summary' : 'mvmai_pub_show_less');
          }
          toggle.onclick = () => updateChatList(el.closest('.mvmai-list'), () => { body.hidden = !body.hidden; sync(); });
          sync();
          el.appendChild(document.createElement('br'));
          el.appendChild(toggle);
          el.appendChild(body);
        }
        updateChatList(listEl, () => listEl.appendChild(el));
      }

      // Shows only a short single-line preview of a command/output block by
      // default; the rest (full multi-line command, full output) stays
      // hidden behind a toggle so long tool output doesn't dominate the
      // chat, but is one click away when the user wants to inspect it.
      function shortPreview(text) {
        var s = text || '';
        var line = s.split('\n')[0];
        if (line.length > 80) return line.slice(0, 80) + '…';
        if (s.indexOf('\n') !== -1) return line + ' …';
        return line;
      }

      function addDetailsToggle(card) {
        var details = document.createElement('div');
        details.hidden = true;
        var toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = 'mvmai-tool-toggle';
        function sync() {
          toggle.textContent = (details.hidden ? '▸ ' : '▾ ') + t(details.hidden ? 'mvmai_pub_show_more' : 'mvmai_pub_show_less');
        }
        toggle.onclick = () => updateChatList(card.closest('.mvmai-list'), () => { details.hidden = !details.hidden; sync(); });
        sync();
        card.appendChild(toggle);
        card.appendChild(details);
        return details;
      }

      function openGitDiff(project, path) {
        var previous = document.activeElement, overlay = document.createElement('div');
        overlay.className = 'mvmai-pub-dialog-backdrop mvmai-diff-dialog';
        overlay.innerHTML = '<section class="mvmai-pub-dialog" role="dialog" aria-modal="true"><strong class="mvmai-diff-title"></strong><p class="mvmai-pub-dialog-hint"></p><div class="mvmai-diff-content"></div><button type="button" class="mvmai-confirm-no"></button></section>';
        overlay.querySelector('section').setAttribute('aria-label',path);
        overlay.querySelector('strong').textContent = path;
        overlay.querySelector('p').textContent = t('mvmai_pub_git_diff_hint');
        var content = overlay.querySelector('.mvmai-diff-content'), button = overlay.querySelector('button');button.textContent = t('mvmai_gal_close');
        function close() {overlay.remove();if (previous && previous.isConnected) previous.focus({preventScroll:true});}
        button.onclick = close;overlay.onmousedown = function(e){if(e.target === overlay) close();};
        overlay.onkeydown = function(e){if(e.key === 'Escape') close();if(e.key === 'Tab'){e.preventDefault();button.focus();}};
        root.appendChild(overlay);button.focus();
        api('/projects/' + encodeURIComponent(project.id) + '/git-diff?path=' + encodeURIComponent(path) + sectionQuery(project, false)).then(function(data){
          if(!overlay.isConnected)return;
          if(data.__status !== 200 || !data.is_repo){content.textContent=t('mvmai_pub_git_diff_error');return;}
          content.innerHTML = data.diff ? codeBlock(data.diff,'diff') : esc(t('mvmai_pub_git_diff_empty'));
          if(data.truncated){var note=document.createElement('p');note.textContent=t('mvmai_pub_git_diff_truncated');content.appendChild(note);}
        }).catch(function(){content.textContent=t('mvmai_pub_git_diff_error');});
      }

      function collapseGitPanels(turn) {
        if (!turn) return;
        Object.keys(turn.gitPanels || {}).forEach(function (k) { turn.gitPanels[k].panel.open = false; });
      }

      // What the AI changed in this answer, per section folder. No tokens are involved: it is local git status.
      // When the changes are in another section than the open one, the chat follows the work there.
      function updateGitChanges(current, ctx, force) {
        var project = ctx.activeProject;
        if(!me.is_admin || !project || !project.path || (!force && current.gitPending) || (!force && Date.now()-(current.gitCheckedAt||0)<5000))return Promise.resolve();
        var raw = projects.filter(function (x) { return x.id === project.id; })[0] || project;
        var multi = (raw.sections || []).length > 0;
        var targets = [], seen = {};
        function addTarget(key, name, path) { if (path && !seen[path]) { seen[path] = 1; targets.push({key: key, name: name, path: path}); } }
        if (multi) {
          addTarget('', mainLabel(raw), raw.path);
          raw.sections.forEach(function (x) { addTarget(x.id, x.name, x.path); });
        } else {
          addTarget('', '', project.path);
        }
        // The open section always has a place in the list, even when it shares its folder with another.
        var activeKey = project.section_id || '';
        if (!targets.some(function (x) { return x.key === activeKey; })) targets.push({key: activeKey, name: project.section_name || '', path: project.path});
        current.gitPending=true;current.gitCheckedAt=Date.now();
        var version=current.gitVersion=(current.gitVersion||0)+1;
        var since=encodeURIComponent(current.gitSince || current.startedAt / 1000);
        current.gitPanels = current.gitPanels || {};
        return current.gitLast = Promise.all(targets.map(function (tg) {
          return api('/projects/'+encodeURIComponent(project.id)+'/git-status?stats=true&since='+since+(tg.key ? '&section_id='+encodeURIComponent(tg.key) : '')).then(function (git) { return {tg: tg, git: git}; });
        })).then(results => updateChatList(ctx.listEl, () => {
          if(version!==current.gitVersion)return;
          var counts = {};
          results.forEach(function (r) {
            var key = r.tg.key, git = r.git, entry = current.gitPanels[key];
            var files = git.__status===200 && git.is_repo ? [].concat(git.added||[],git.modified||[],git.deleted||[],git.untracked||[]).filter(function(path,i,all){return all.indexOf(path)===i;}).sort() : [];
            if(!files.length){if(entry){entry.panel.remove();delete current.gitPanels[key];}return;}
            counts[key] = files.length;
            if(!entry){
              // The AI worked in another section than the open one: say so, before the files. The open section stays.
              if (multi && key !== activeKey) {
                current.visited = current.visited || {};
                if (!current.visited[key]) {
                  current.visited[key] = true;
                  recordSectionNote(ctx, raw, activeKey, key, 'ai', true, current);
                }
              }
              var panel=document.createElement('details');panel.className='mvmai-msg system-note';
              var title=document.createElement('summary');title.textContent=t('mvmai_pub_git_changes')+(multi ? ' · 📂 '+(r.tg.name||mainLabel(raw)) : '');panel.appendChild(title);
              var body=document.createElement('div');panel.appendChild(body);panel.open=ctx.turn===current;body.style.cssText='max-height:220px;overflow:auto';
              ctx.listEl.insertBefore(panel,current.livePanel || (current.typing && current.typing.isConnected ? current.typing : null));
              entry=current.gitPanels[key]={panel:panel,body:body,signature:null};
            }
            var signature=JSON.stringify([files,git.stats||{}]);if(signature===entry.signature)return;entry.signature=signature;entry.body.replaceChildren();
            var diffProject = multi ? withSection(raw, key) : project;
            files.forEach(function(path){var button=document.createElement('button');button.type='button';button.className='mvmai-git-file';button.textContent=path;var count=(git.stats||{})[path];if(count && !count.binary && !count.unavailable){var plus=document.createElement('span'),minus=document.createElement('span');plus.className='mvmai-git-plus';minus.className='mvmai-git-minus';plus.textContent=' +'+count.added;minus.textContent=' −'+count.deleted;button.appendChild(plus);button.appendChild(minus);}button.onclick=function(){openGitDiff(diffProject,path);};entry.body.appendChild(button);});
          });
        })).catch(function(){}).finally(function(){if(version===current.gitVersion)current.gitPending=false;});
      }

      // A change of section, by the AI's work or by the person: shown in the chat and kept in its history.
      function sectionNoteText(marker) {
        var d = {};
        try { d = JSON.parse(marker.content || '{}'); } catch (e) {}
        var from = (d.from && d.from.name) || t('mvmai_pub_section_general'), to = (d.to && d.to.name) || t('mvmai_pub_section_general');
        var text = d.by === 'back' ? t('mvmai_pub_section_back', {to: to}) : t(d.by === 'ai' ? 'mvmai_pub_section_switched_ai' : 'mvmai_pub_section_switched_user', {from: from, to: to});
        return '📂 ' + text + (d.to && d.to.path ? ' · ' + d.to.path : '');
      }
      function addSectionNote(marker, ctx, current) {
        var targetList = ctx ? ctx.listEl : listEl;
        var el = document.createElement('div');
        el.className = 'mvmai-msg system-note';
        el.textContent = sectionNoteText(marker);
        var ref = current && current.livePanel ? current.livePanel : (current && current.typing && current.typing.isConnected ? current.typing : null);
        updateChatList(targetList, () => targetList.insertBefore(el, ref?.parentNode === targetList ? ref : null));
      }
      // Writes a note about a section into the chat and its history. With visit, the chat's own section is untouched.
      function recordSectionNote(ctx, raw, fromId, toId, by, visit, current) {
        var sid = ctx.sessionId || (ctx === chatContext ? sessionId : null);
        function nameOf(id) { var x = (raw.sections || []).filter(function (y) { return y.id === id; })[0]; return x ? x.name : (raw.main_name || ''); }
        function pathOf(id) { var x = (raw.sections || []).filter(function (y) { return y.id === id; })[0]; return (x && x.path) || raw.path || ''; }
        function fallbackMarker() {
          return {role: 'section_switch', created_at: Math.floor(Date.now() / 1000), content: JSON.stringify({
            from: {id: fromId || '', name: nameOf(fromId), path: pathOf(fromId)}, to: {id: toId || '', name: nameOf(toId), path: pathOf(toId)}, by: by})};
        }
        function record(marker) {
          (ctx.history || history).push(marker);
          addSectionNote(marker, ctx, current);
        }
        // Shown at once, so it stands before the files it is about; kept on the server in the background.
        record(fallbackMarker());
        if (sid) api('/sessions/' + encodeURIComponent(sid) + '/section', {method: 'POST', body: JSON.stringify({section_id: toId || '', from_id: fromId || '', by: by, visit: !!visit})}).then(function (result) {
          if (!visit && result.__status === 200) refreshSessionList();
        });
      }

      // Only the person changes the section of a chat.
      function switchSection(ctx, raw, sectionId, by, current) {
        var before = ctx.activeProject;
        var fromId = before && before.section_id || '';
        if (fromId === (sectionId || '')) return;
        var next = withSection(raw, sectionId);
        ctx.activeProject = next;
        if (ctx === chatContext) {
          activeProject = next;
          currentBranch = '';
          renderInlineFileTree();
          updateProjectBadge();
          closeBranchPop();
        }
        recordSectionNote(ctx, raw, fromId, sectionId || '', by, false, current);
      }

      // Public progress is paced locally; it never enters model history.
      function renderLiveEvent(event, current, ctx, typing) {
        if (!current.livePanel) {
          var stream=document.createElement('div');stream.className='mvmai-live-stream';
          current.livePanel=stream;current.liveBody=stream;current.liveItems=Object.create(null);
          ctx.listEl.insertBefore(stream,typing && typing.isConnected ? typing : null);
        }
        var key=event.kind+':'+event.key,row=current.liveItems[key];
        if(!row){
          row=document.createElement('div');row.className='mvmai-msg assistant mvmai-live-row';
          current.liveItems[key]=row;current.liveBody.appendChild(row);
          if(current.liveBody.children.length>100){var oldest=current.liveBody.firstChild;Object.keys(current.liveItems).forEach(function(k){if(current.liveItems[k]===oldest)delete current.liveItems[k];});oldest.remove();}
        }
        if(event.kind==='message'){row.innerHTML=markdown(event.text);return;}
        const wasOpen=!!row.querySelector('.mvmai-live-tool')?.open;
        row.replaceChildren();
        var details=document.createElement('details'),summary=document.createElement('summary'),status=document.createElement('span'),preview=document.createElement('code'),body=document.createElement('div');
        details.className='mvmai-live-tool';details.open=wasOpen;
        status.className='mvmai-live-tool-status';status.textContent=t(event.status==='done'?'mvmai_pub_live_done':'mvmai_pub_live_running');
        preview.className='mvmai-live-tool-summary';preview.textContent=event.text.split(/\r?\n/)[0].slice(0,160)+(event.text.includes('\n')||event.text.length>160?' …':'');
        summary.appendChild(status);summary.appendChild(preview);details.appendChild(summary);
        body.innerHTML=codeBlock(event.text,event.language || 'bash');
        if(event.output){var pre=document.createElement('pre');pre.className='mvmai-code-block';pre.textContent=event.output;body.appendChild(pre);}
        details.appendChild(body);row.appendChild(details);
      }

      function showLiveActivity(data, current, ctx, typing) {
        current.liveQueue=current.liveQueue||[];current.livePending=current.livePending||Object.create(null);
        (data.events||[]).forEach(function(event){
          if(event.seq<=(current.eventSeq||0))return;
          current.eventSeq=event.seq;if(!event.text)return;
          var key=event.kind+':'+event.key;
          if(!current.livePending[key])current.liveQueue.push(key);
          current.livePending[key]=event;
        });
        if(current.liveTimer || !current.liveQueue.length)return;
        function next(){
          current.liveTimer=null;
          if(current.stopped || !ctx.listEl.isConnected)return;
          var key=current.liveQueue.shift(),event=current.livePending[key];delete current.livePending[key];
          if (event) updateChatList(ctx.listEl, () => renderLiveEvent(event, current, ctx, typing));
          // Keep the cooldown even after the last item so two poll batches cannot burst.
          current.liveTimer=setTimeout(function(){current.liveTimer=null;if(current.liveQueue.length)next();},350);
        }
        next();
      }

      function collapseLiveProgress(current, ctx) {
        if(!current)return;
        if(current.liveTimer){clearTimeout(current.liveTimer);current.liveTimer=null;}
        if(current.livePanel && current.livePanel.tagName==='DETAILS'){current.livePanel.open=false;return;}
        // Final answers are never delayed by the visual queue. Store its tail behind
        // the collapsed summary, without flashing a batch of messages on screen.
        var remaining=(current.liveQueue||[]).map(function(key){return current.livePending[key];}).filter(Boolean);
        current.liveQueue=[];current.livePending=Object.create(null);
        if(!current.livePanel && !remaining.length)return;
        if(!current.livePanel)renderLiveEvent(remaining.shift(),current,ctx,current.typing);
        var stream=current.livePanel,panel=document.createElement('details'),title=document.createElement('summary'),body=document.createElement('div');
        panel.className='mvmai-live-preview mvmai-msg system-note';title.textContent=t('mvmai_pub_live_progress');body.className='mvmai-live-archive';panel.appendChild(title);panel.appendChild(body);
        stream.replaceWith(panel);while(stream.firstChild)body.appendChild(stream.firstChild);
        current.livePanel=panel;current.liveBody=body;
        remaining.forEach(function(event){renderLiveEvent(event,current,ctx,current.typing);});
      }

      function addTyping(ctx) {
        var targetList = ctx ? ctx.listEl : listEl;
        var current = ctx && ctx.turn;
        if (current && current.activityCleanup) current.activityCleanup();
        var el = document.createElement('div');
        el.className = 'mvmai-typing';
        var canvas = document.createElement('canvas');
        canvas.width = 200; canvas.height = 36;
        canvas.setAttribute('role', 'img');
        var clock = document.createElement('time');
        el.appendChild(canvas); el.appendChild(clock);
        var pen = canvas.getContext('2d');
        var baseline = 16;
        var samples = new Array(50).fill(baseline);
        var energy = 0, energyAt = Date.now(), seq = 0, tick = 0;
        var startedAt = current ? current.startedAt : Date.now();
        var reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        function decayEnergy(now) {
          energy *= Math.exp(-Math.max(0, now - energyAt) / 2000);
          if (energy < .15) energy = 0;
          energyAt = now;
        }
        el.updateActivity = function (data) {
          if (Number(data.activity_seq) > seq) {
            var count = Number(data.activity_seq) - seq;
            seq = Number(data.activity_seq);
            decayEnergy(Date.now());
            if (data.activity_age != null && data.activity_age < 6) {
              // Any burst of activity lifts the line well up, and a bigger one
              // lifts it to the top, so a CLI that reports a few big events
              // (Codex) shows as clearly as one that streams every word
              // (Claude). This measures incoming activity, not reasoning
              // complexity.
              energy = Math.max(energy, Math.min(14, 9 + 5 * Math.min(1, Math.log2(1 + count) / 6)));
            }
          }
        };
        function draw() {
          clock.textContent = formatElapsed(Date.now() - startedAt);
          decayEnergy(Date.now());
          var active = energy > 0;
          var label = t(active ? 'mvmai_pub_activity_active' : 'mvmai_pub_activity_waiting');
          canvas.setAttribute('aria-label', label); el.title = label;
          tick++;
          // Between bursts the line keeps a faint pulse, so a flat line never
          // looks like a chat that has stopped.
          var wave = active ? energy * [0, .25, .7, 1, .45, 0][tick % 6] : 1.6 * (1 + Math.sin(tick * .5)) / 2;
          samples.shift(); samples.push(baseline - wave);
          if (current && current.sidebarCanvas && current.sidebarCanvas.isConnected) {
            var background = current.sidebarCanvas;
            var width = background.clientWidth || 200, height = background.clientHeight || 40;
            if (background.width !== width * 2 || background.height !== height * 2) {
              background.width = width * 2; background.height = height * 2;
            }
            var bg = background.getContext('2d');
            if (bg) {
              bg.setTransform(2, 0, 0, 2, 0, 0);
              bg.clearRect(0, 0, width, height);
              bg.strokeStyle = getComputedStyle(background).color;
              bg.lineWidth = 1.5; bg.lineJoin = 'round';
              bg.beginPath();
              samples.forEach(function (y, i) {
                var x = i * width / (samples.length - 1);
                var scaledY = (reducedMotion ? baseline : y) / 18 * height;
                if (i) bg.lineTo(x, scaledY); else bg.moveTo(x, scaledY);
              });
              bg.stroke();
            }
          }
          if (!pen) return;
          pen.setTransform(2, 0, 0, 2, 0, 0);
          pen.clearRect(0, 0, 100, 18);
          pen.strokeStyle = getComputedStyle(el).color;
          pen.lineWidth = 1.2; pen.lineJoin = 'round';
          pen.beginPath();
          samples.forEach(function (y, i) {
            if (i) pen.lineTo(i * 2, reducedMotion ? baseline : y); else pen.moveTo(0, reducedMotion ? baseline : y);
          });
          pen.stroke();
          pen.beginPath(); pen.arc(98, reducedMotion ? baseline : samples[49], active ? 1.8 : 1, 0, Math.PI * 2);
          pen.fillStyle = pen.strokeStyle; pen.fill();
        }
        updateChatList(targetList, () => targetList.appendChild(el));
        draw();
        var timer = setInterval(function () {
          if (!root.isConnected || (ctx && ctx.turn !== current)) { clearInterval(timer); return; }
          draw();
        }, 120);
        var remove = el.remove.bind(el);
        if (current) current.activityCleanup = function () { clearInterval(timer); };
        // The sidebar keeps settling while a tool runs between model steps.
        el.remove = function () { if (!current) clearInterval(timer); remove(); };
        return el;
      }

      function parseArgs(raw) {
        try { return JSON.parse(raw || '{}'); } catch (e) { return {}; }
      }

      function runToolCall(call, ctx) {
        ctx = ctx || saveChatContext();
        var name = call.function && call.function.name;
        var args = parseArgs(call.function && call.function.arguments);

        if (name === 'browser_tab' && hasBrowserControls) {
          var current = ctx.turn;
          var job = browserCalls.then(async function () {
            if (!current || current.stopped) return {error: 'stopped'};
            var finished = false, reviewTimer;
            async function checkReview() {
              var state = await api('/browser/status', {signal: current.controller?.signal}).catch(function () {});
              if (finished || current.stopped) return;
              if (state?.review_pending) addNote(t('mvmai_browser_review'), ctx);
              else reviewTimer = setTimeout(checkReview, 700);
            }
            if (['click', 'fill', 'open_tab'].includes(args.action)) reviewTimer = setTimeout(checkReview, 700);
            try {
              return await api('/browser/call', {method: 'POST',
                signal: current.controller?.signal,
                body: JSON.stringify({action: args.action, tab_id: args.tab_id, selector: args.selector, url: args.url, text: args.text})
              });
            } finally {
              finished = true;
              clearTimeout(reviewTimer);
            }
          });
          browserCalls = job.catch(function () {});
          return job.catch(function () { return {error: 'browser_disconnected'}; }).then(function (data) {
            var image = data.image;
            delete data.image;
            delete data.__status;
            return {
              role: 'tool', tool_call_id: call.id,
              content: image ? 'Screenshot attached. ' + JSON.stringify(data) : JSON.stringify(data),
              images: image ? [image] : undefined
            };
          });
        }

        if (name === 'run_command') {
          return runCommandCall(args, ctx).then(function (resultText) {
            return {role: 'tool', tool_call_id: call.id, content: resultText};
          });
        }

        if (name === 'inspect_server') {
          return inspectServerCall(args, ctx).then(function (resultText) {
            return {role: 'tool', tool_call_id: call.id, content: resultText};
          });
        }

        // A tool that changes data first becomes a form the user reviews,
        // corrects and saves; reads run straight away.
        return api('/tool-preview', {method: 'POST', body: JSON.stringify({name: name, arguments: args, lang: uiLang()})})
          .then(function (pv) {
            if (pv.__status === 200 && pv.write) return reviewToolCall(call, name, args, pv, ctx);
            return readToolCall(call, name, args, ctx);
          });
      }

      // The editable form of one change: its card, and how to read the
      // values the user left in it.
      function buildReview(pv) {
        var card = document.createElement('div');
        card.className = 'mvmai-tool-card mvmai-review';
        card.innerHTML = '<div class="mvmai-tool-head">' + esc(pv.app.icon) + ' ' + esc(appName(pv.app)) + ' · ' + esc(pv.action) + '</div>' +
          (pv.summary ? '<div class="mvmai-review-sum">' + esc(pv.summary) + '</div>' : '');
        var inputs = [];
        pv.fields.forEach(function (f) {
          var label = document.createElement('label');
          label.textContent = f.label + (f.required ? ' *' : '');
          var input, picker = null;
          var value = f.value === null || f.value === undefined ? '' : f.value;
          if (f.options && f.options.length) {
            input = document.createElement('select');
            var opts = f.options.slice();
            if (value !== '' && !opts.some(function (o) { return String(o.value) === String(value); })) {
              opts.unshift({value: value, label: String(value)});
            }
            if (!f.required || value === '') opts.unshift({value: '', label: '—'});
            opts.forEach(function (o) {
              var op = document.createElement('option');
              op.value = String(o.value);
              op.textContent = o.label;
              input.appendChild(op);
            });
            input.value = String(value);
          } else if (f.type === 'bool') {
            input = document.createElement('input');
            input.type = 'checkbox';
            input.checked = value === true || value === 'true';
          } else if (f.type === 'json' || (f.type === 'text' && String(value).length > 60)) {
            input = document.createElement('textarea');
            input.value = String(value);
          } else if ((f.type === 'date' || f.type === 'time') && window.mvmOS && window.mvmOS.dateTimePicker) {
            // The shared mvmOS picker, so the date follows the person's own
            // display settings instead of the browser's.
            var host = document.createElement('div');
            try { picker = window.mvmOS.dateTimePicker.create(host, {type: f.type, required: !!f.required, label: f.label, value: String(value)}); }
            catch (e) { picker = window.mvmOS.dateTimePicker.create(host, {type: f.type, required: !!f.required, label: f.label}); }
            input = picker.input;
          } else {
            input = document.createElement('input');
            input.type = f.type === 'number' ? 'number' : (f.type === 'date' || f.type === 'time' ? f.type : 'text');
            if (f.type === 'number') input.step = 'any';
            input.value = String(value);
          }
          card.appendChild(label);
          card.appendChild(picker ? picker.button.parentNode : input);
          inputs.push({f: f, el: input, picker: picker, before: f.type === 'bool' ? input.checked : input.value});
        });
        var observer = new MutationObserver(function () { if (!card.isConnected) cleanupPickers(); });
        function cleanupPickers() {
          inputs.forEach(function (i) { if (i.picker) { i.picker.destroy(); i.picker = null; } });
          observer.disconnect(); reviewCleanups.delete(cleanupPickers);
        }
        reviewCleanups.add(cleanupPickers);
        observer.observe(root, {childList: true, subtree: true});
        var state = document.createElement('div');
        state.className = 'mvmai-review-state';
        return {
          card: card,
          state: state,
          lock: function () { inputs.forEach(function (i) { i.el.disabled = true; if (i.picker) i.picker.button.disabled = true; }); },
          collect: function () {
            var values = {}, changed = {}, missing = false;
            inputs.forEach(function (i) {
              var v = i.f.type === 'bool' ? i.el.checked : i.el.value;
              i.el.style.borderColor = '';
              if (i.picker) i.picker.button.style.borderColor = '';
              if (i.f.type !== 'bool' && i.f.required && String(v).trim() === '') {
                i.el.style.borderColor = 'var(--pub-red,#f38ba8)';
                if (i.picker) i.picker.button.style.borderColor = 'var(--pub-red,#f38ba8)';
                missing = true;
              }
              if (i.f.type === 'bool' || String(v).trim() !== '') values[i.f.id] = v;
              if (v !== i.before) changed[i.f.id] = v;
            });
            return {values: values, changed: changed, missing: missing};
          }
        };
      }

      function cancelledMsg(call) {
        return {role: 'tool', tool_call_id: call.id, content: JSON.stringify({
          cancelled: true, note: 'The user cancelled this change. Nothing was saved.'
        })};
      }

      // Runs a reviewed change and tells the model what was really saved.
      function saveReviewed(call, name, form, got) {
        form.state.textContent = t('mvmai_pub_review_saving');
        return api('/tool-call', {method: 'POST', body: JSON.stringify({name: name, arguments: got.values, confirmed: true, lang: uiLang()})})
          .then(function (data) {
            if (data.__status === 200) {
              form.state.textContent = '✓ ' + t('mvmai_pub_review_saved');
              var pictures = data.result && Array.isArray(data.result.images) ? data.result.images : undefined;
              if (pictures) delete data.result.images;
              var out = {saved: true, result: data.result};
              if (Object.keys(got.changed).length) out.user_changed = got.changed;
              return {ok: true, msg: {role: 'tool', tool_call_id: call.id, content: JSON.stringify(out), images: pictures}};
            }
            form.state.textContent = t('mvmai_pub_err') + ': ' + (data.error || data.__status);
            return {ok: false, msg: {role: 'tool', tool_call_id: call.id, content: JSON.stringify({error: data.error || 'failed', saved: false})}};
          });
      }

      async function reviewToolCall(call, name, args, pv, ctx) {
        if (window.mvmOS && window.mvmOS.dateTimePicker) await window.mvmOS.dateTimePicker.ready();
        ctx = ctx || saveChatContext();
        var listEl = ctx.listEl;
        return new Promise(function (resolve) {
          var form = buildReview(pv);
          var card = form.card;
          var row = document.createElement('div');
          row.className = 'mvmai-confirm-row';
          row.innerHTML = '<button class="mvmai-confirm-yes">' + esc(t('mvmai_pub_review_save')) + '</button>' +
            '<button class="mvmai-confirm-no">' + esc(t('mvmai_pub_review_cancel')) + '</button>';
          card.appendChild(row);
          card.appendChild(form.state);
          updateChatList(listEl, () => listEl.appendChild(card));

          row.querySelector('.mvmai-confirm-no').addEventListener('click', function () {
            form.lock();
            row.remove();
            form.state.textContent = t('mvmai_pub_review_cancelled');
            resolve(cancelledMsg(call));
          });

          row.querySelector('.mvmai-confirm-yes').addEventListener('click', function () {
            var got = form.collect();
            if (got.missing) { form.state.textContent = t('mvmai_pub_review_required'); return; }
            form.lock();
            row.remove();
            saveReviewed(call, name, form, got).then(function (r) { resolve(r.msg); });
          });
        });
      }

      // Several changes asked for in one reply become one card with a page
      // per change: the user goes through them, corrects or leaves out any,
      // and saves them all at once.
      async function reviewBatch(items, ctx) {
        if (window.mvmOS && window.mvmOS.dateTimePicker) await window.mvmOS.dateTimePicker.ready();
        ctx = ctx || saveChatContext();
        var listEl = ctx.listEl;
        return new Promise(function (resolve) {
          var box = document.createElement('div');
          box.className = 'mvmai-tool-card mvmai-review mvmai-batch';
          var nav = document.createElement('div');
          nav.className = 'mvmai-batch-nav';
          nav.innerHTML = '<button class="mvmai-batch-prev" type="button">‹</button>' +
            '<span class="mvmai-batch-pos"></span>' +
            '<button class="mvmai-batch-next" type="button">›</button>';
          box.appendChild(nav);
          var pages = items.map(function (it) {
            var form = buildReview(it.pv);
            var page = document.createElement('div');
            page.className = 'mvmai-batch-page';
            form.card.className = 'mvmai-batch-form';
            var inc = document.createElement('label');
            inc.className = 'mvmai-batch-include';
            inc.innerHTML = '<input type="checkbox" checked> ' + esc(t('mvmai_pub_review_include'));
            page.appendChild(form.card);
            page.appendChild(inc);
            page.appendChild(form.state);
            box.appendChild(page);
            var check = inc.querySelector('input');
            check.addEventListener('change', function () { form.card.style.opacity = check.checked ? '' : '.45'; });
            return {it: it, form: form, page: page, check: check};
          });
          var row = document.createElement('div');
          row.className = 'mvmai-confirm-row';
          row.innerHTML = '<button class="mvmai-confirm-yes"></button>' +
            '<button class="mvmai-confirm-no">' + esc(t('mvmai_pub_review_cancel_all')) + '</button>';
          box.appendChild(row);
          var state = document.createElement('div');
          state.className = 'mvmai-review-state';
          box.appendChild(state);

          var cur = 0;
          var yes = row.querySelector('.mvmai-confirm-yes');
          function show(i) {
            cur = Math.max(0, Math.min(pages.length - 1, i));
            pages.forEach(function (p, k) { p.page.hidden = k !== cur; });
            nav.querySelector('.mvmai-batch-pos').textContent = t('mvmai_pub_review_page', {a: cur + 1, b: pages.length});
            nav.querySelector('.mvmai-batch-prev').disabled = cur === 0;
            nav.querySelector('.mvmai-batch-next').disabled = cur === pages.length - 1;
            state.textContent = '';
            count();
          }
          // Until the last page the main button only moves on, so nothing is
          // saved before the user has seen every change in the batch.
          function count() {
            if (cur < pages.length - 1) {
              yes.textContent = t('mvmai_pub_review_next', {a: cur + 2, b: pages.length});
              yes.disabled = false;
              return;
            }
            var n = pages.filter(function (p) { return p.check.checked; }).length;
            yes.textContent = t('mvmai_pub_review_save_all', {n: n});
            yes.disabled = !n;
          }
          pages.forEach(function (p) { p.check.addEventListener('change', count); });
          nav.querySelector('.mvmai-batch-prev').onclick = function () { show(cur - 1); };
          nav.querySelector('.mvmai-batch-next').onclick = function () { show(cur + 1); };
          show(0);
          updateChatList(listEl, () => listEl.appendChild(box));

          function lockAll() {
            pages.forEach(function (p) { p.form.lock(); p.check.disabled = true; });
            row.remove();
          }

          row.querySelector('.mvmai-confirm-no').addEventListener('click', function () {
            lockAll();
            state.textContent = t('mvmai_pub_review_cancelled');
            resolve(pages.map(function (p) { return cancelledMsg(p.it.call); }));
          });

          yes.addEventListener('click', function () {
            if (cur < pages.length - 1) {
              var here = pages[cur].check.checked ? pages[cur].form.collect() : null;
              if (here && here.missing) { state.textContent = t('mvmai_pub_review_required'); return; }
              show(cur + 1);
              return;
            }
            var gots = pages.map(function (p) { return p.check.checked ? p.form.collect() : null; });
            var bad = gots.findIndex(function (g) { return g && g.missing; });
            if (bad >= 0) { show(bad); state.textContent = t('mvmai_pub_review_required'); return; }
            lockAll();
            state.textContent = t('mvmai_pub_review_saving');
            Promise.all(pages.map(function (p, k) {
              if (!gots[k]) {
                p.form.state.textContent = t('mvmai_pub_review_cancelled');
                return Promise.resolve({ok: false, skipped: true, msg: cancelledMsg(p.it.call)});
              }
              return saveReviewed(p.it.call, p.it.name, p.form, gots[k]);
            })).then(function (rs) {
              var saved = rs.filter(function (r) { return r.ok; }).length;
              var tried = rs.filter(function (r) { return !r.skipped; }).length;
              state.textContent = (saved === tried ? '✓ ' : '') + t('mvmai_pub_review_saved_n', {a: saved, b: tried});
              resolve(rs.map(function (r) { return r.msg; }));
            });
          });
        });
      }

      // The tool calls of one reply, in their order: changes that need the
      // user's review are gathered into one paged card when there are several.
      function runToolCalls(calls, ctx) {
        ctx = ctx || saveChatContext();
        var plain = function (c) {
          var n = c.function && c.function.name;
          return n === 'run_command' || n === 'inspect_server' || n === 'browser_tab';
        };
        if (calls.length < 2) return Promise.all(calls.map(function (call) { return runToolCall(call, ctx); }));
        return Promise.all(calls.map(function (call) {
          if (plain(call)) return {call: call};
          var name = call.function && call.function.name;
          var args = parseArgs(call.function && call.function.arguments);
          return api('/tool-preview', {method: 'POST', body: JSON.stringify({name: name, arguments: args, lang: uiLang()})})
            .then(function (pv) { return {call: call, name: name, args: args, pv: pv}; });
        })).then(function (items) {
          var writes = items.filter(function (it) { return it.pv && it.pv.__status === 200 && it.pv.write; });
          var batch = writes.length > 1 ? reviewBatch(writes, ctx) : Promise.resolve([]);
          return Promise.all(items.map(function (it) {
            if (!it.pv) return runToolCall(it.call, ctx);
            if (writes.length > 1 && writes.indexOf(it) >= 0) {
              return batch.then(function (msgs) { return msgs[writes.indexOf(it)]; });
            }
            if (it.pv.__status === 200 && it.pv.write) return reviewToolCall(it.call, it.name, it.args, it.pv, ctx);
            return readToolCall(it.call, it.name, it.args, ctx);
          }));
        });
      }

      // A picture the generator made, shown in a card; it is fetched with the
      // token, so it is a blob here and never a link anyone could share.
      function showGeneratedImage(card, imageId) {
        var box = document.createElement('div');
        box.className = 'mvmai-gen';
        updateChatList(card.closest('.mvmai-list'), () => card.appendChild(box));
        fetch(API + '/generated/' + encodeURIComponent(imageId), {headers: {'X-Pub-Token': token}}).then(function (r) {
          if (!r.ok) throw new Error('missing');
          return r.blob();
        }).then(async function (blob) {
          var url = URL.createObjectURL(blob);
          var img = document.createElement('img');
          img.className = 'mvmai-gen-img';
          img.alt = '';
          img.src = url;
          await img.decode().catch(() => {});
          updateChatList(box.closest('.mvmai-list'), () => {
            box.innerHTML = '<a class="mvmai-gen-dl" download="' + esc(imageId) + '" href="' + url + '">⬇ ' + esc(t('mvmai_pub_image_download')) + '</a>';
            box.prepend(img);
          });
        }).catch(function () {
          updateChatList(box.closest('.mvmai-list'), () => { box.textContent = t('mvmai_pub_image_failed'); });
        });
      }
      function imageErrorText(code) {
        if (code === 'insufficient_credits') return t('mvmai_pub_image_credits');
        if (code === 'daily_limit') return t('mvmai_pub_image_limit');
        if (code === 'image_refused') return t('mvmai_pub_image_refused');
        return t('mvmai_pub_image_failed');
      }

      function readToolCall(call, name, args, ctx) {
        ctx = ctx || saveChatContext();
        var listEl = ctx.listEl;
        var card = document.createElement('div');
        card.className = 'mvmai-tool-card';
        card.innerHTML = name === 'generate_image'
          ? '<div class="mvmai-tool-head">🖼 ' + esc(t('mvmai_pub_image_making')) + '</div>'
          : '<div class="mvmai-tool-head">🔧 ' + esc(t('mvmai_pub_using_tool', {name: name})) + '</div>';
        updateChatList(listEl, () => listEl.appendChild(card));

        return api('/tool-call', {method: 'POST', body: JSON.stringify({name: name, arguments: args, lang: uiLang()})})
          .then(data => updateChatList(listEl, () => {
            var content;
            if (name === 'generate_image') {
              var head = card.querySelector('.mvmai-tool-head');
              if (data.__status === 200 && data.result && data.result.image_id) {
                if (head) head.textContent = '🖼 ' + t('mvmai_pub_image_done');
                showGeneratedImage(card, data.result.image_id);
                content = JSON.stringify(data.result);
              } else {
                if (head) head.textContent = '🖼 ' + imageErrorText(data.error);
                content = JSON.stringify({error: data.error || 'image_failed'});
              }
              return {role: 'tool', tool_call_id: call.id, content: content};
            }
            var pictures;
            if (data.__status === 200) {
              pictures = data.result && Array.isArray(data.result.images) ? data.result.images : undefined;
              if (pictures) delete data.result.images;
              content = JSON.stringify(data.result);
            } else {
              content = JSON.stringify({error: data.error || t('mvmai_pub_not_available')});
              var out = document.createElement('div');
              out.className = 'mvmai-tool-out';
              out.textContent = data.error === 'not_available' ? t('mvmai_pub_not_available') : mcpErrText(data.error || '');
              card.appendChild(out);
            }
            return {role: 'tool', tool_call_id: call.id, content: content, images: pictures};
          }));
      }

      function inspectServerCall(args, ctx) {
        ctx = ctx || saveChatContext();
        var listEl = ctx.listEl, activeProject = ctx.activeProject;
        var card = document.createElement('div');
        card.className = 'mvmai-tool-card';
        var fullCmd = args.command || '';
        card.innerHTML =
          '<div class="mvmai-tool-head">🔎 ' + esc(t('mvmai_pub_using_tool', {name: 'inspect_server'})) + '</div>' +
          '<div class="mvmai-tool-cmd">' + esc(shortPreview(fullCmd)) + '</div>';
        var details = addDetailsToggle(card);
        if (fullCmd !== shortPreview(fullCmd)) {
          var fullCmdEl = document.createElement('div');
          fullCmdEl.className = 'mvmai-tool-cmd';
          fullCmdEl.textContent = fullCmd;
          details.appendChild(fullCmdEl);
        }
        updateChatList(listEl, () => listEl.appendChild(card));
        return api('/inspect', {method: 'POST', body: JSON.stringify({
          command: args.command || '', reason: args.reason || '', project_id: activeProject ? activeProject.id : null,
          section_id: activeProject ? activeProject.section_id || '' : null
        })}).then(function (data) {
          var content = data.__status === 200 ? JSON.stringify(data.result) : JSON.stringify({error: data.error || 'forbidden'});
          var out = document.createElement('div');
          out.className = 'mvmai-tool-out';
          out.textContent = data.__status === 200 ? JSON.stringify(data.result, null, 2) : (data.error || 'forbidden');
          updateChatList(listEl, () => details.appendChild(out));
          return content;
        });
      }

      function runCommandCall(args, ctx) {
        ctx = ctx || saveChatContext();
        var listEl = ctx.listEl, activeProject = ctx.activeProject;
        var card = document.createElement('div');
        card.className = 'mvmai-tool-card';
        var fullCmd = args.command || '';
        card.innerHTML =
          '<div class="mvmai-tool-head">▶ ' + esc(t('mvmai_pub_cmd_label')) + '</div>' +
          '<div class="mvmai-tool-cmd">' + esc(shortPreview(fullCmd)) + '</div>' +
          (args.reason ? '<div style="color:var(--pub-dim,#6c7086);font-size:.76rem;margin-bottom:.3rem">' +
            esc(t('mvmai_pub_reason_label')) + ': ' + esc(args.reason) + '</div>' : '');
        var details = addDetailsToggle(card);
        if (fullCmd !== shortPreview(fullCmd)) {
          var fullCmdEl = document.createElement('div');
          fullCmdEl.className = 'mvmai-tool-cmd';
          fullCmdEl.textContent = fullCmd;
          details.appendChild(fullCmdEl);
        }
        updateChatList(listEl, () => listEl.appendChild(card));

        function exec(confirmed) {
          return api('/exec', {method: 'POST', body: JSON.stringify({command: args.command, confirmed: confirmed, project_id: activeProject ? activeProject.id : null, section_id: activeProject ? activeProject.section_id || '' : null})});
        }

        function renderResult(data) {
          if (data.blocked) {
            var b = document.createElement('div');
            b.className = 'mvmai-dangerous';
            b.textContent = t('mvmai_pub_blocked') + ': ' + (data.reason || '');
            card.appendChild(b);
            return t('mvmai_pub_blocked') + ': ' + (data.reason || '');
          }
          var out = document.createElement('div');
          out.className = 'mvmai-tool-out';
          out.textContent =
            (data.stdout || '') + (data.stderr ? '\n' + data.stderr : '') +
            '\n[' + t('mvmai_pub_exit_code') + ' ' + data.code + ']';
          details.appendChild(out);
          return JSON.stringify({stdout: data.stdout, stderr: data.stderr, code: data.code});
        }

        return exec(false).then(function (data) {
          if (data.pending) {
            return new Promise(resolve => updateChatList(listEl, () => {
              var row = document.createElement('div');
              row.className = 'mvmai-confirm-row';
              if (data.is_dangerous) {
                var warn = document.createElement('div');
                warn.className = 'mvmai-dangerous';
                warn.textContent = t('mvmai_pub_dangerous');
                card.appendChild(warn);
              }
              var q = document.createElement('div');
              q.textContent = t('mvmai_pub_run_q');
              card.appendChild(q);
              var yes = document.createElement('button');
              yes.className = 'mvmai-confirm-yes';
              yes.textContent = t('mvmai_pub_run_yes');
              var no = document.createElement('button');
              no.className = 'mvmai-confirm-no';
              no.textContent = t('mvmai_pub_run_no');
              row.appendChild(yes);
              row.appendChild(no);
              card.appendChild(row);
              yes.onclick = function () {
                row.remove();
                exec(true).then(result => resolve(updateChatList(listEl, () => renderResult(result))));
              };
              no.onclick = function () {
                row.remove();
                var cancelled = document.createElement('div');
                cancelled.textContent = t('mvmai_pub_cancelled');
                card.appendChild(cancelled);
                resolve(t('mvmai_pub_cancelled'));
              };
            }));
          }
          return updateChatList(listEl, () => renderResult(data));
        });
      }

      // ── history compaction ─────────────────────────────────────────────────────
      // Once a chat grows past 2x the keep-recent count, fold everything except
      // the most recent `keepRecent` messages into a single running summary, so
      // token cost per message stays bounded instead of re-sending the whole
      // conversation forever. The summary is stateless and uncharged by mvmAI;
      // The next message then starts a new CLI session from this summary.
      // keepRecent itself defaults to 20 and is only adjustable
      // with a Premium licence (me.compact_keep_recent, resolved server-side
      // in premium/backend.py's resolve_compact_keep_recent).
      function compactKeepRecent() {
        var v = me && me.compact_keep_recent;
        return (typeof v === 'number' && v > 0) ? v : 20;
      }

      function maybeCompact() {
        var keepRecent = compactKeepRecent();
        var nonSummary = history.filter(function (m) { return m.role !== 'summary'; });
        if (nonSummary.length < keepRecent * 2) return;
        var toSummarize = nonSummary.slice(0, nonSummary.length - keepRecent);
        if (!toSummarize.length) return;

        var prevSummary = history.filter(function (m) { return m.role === 'summary'; })[0];
        var prevText = prevSummary ? prevSummary.content : null;
        var historyLines = toSummarize
          .filter(function (m) { return m.role === 'user' || m.role === 'assistant' || m.role === 'tool' || m.role === 'model_switch'; })
          .map(function (m) {
            var label = m.role === 'user' ? 'User' : (m.role === 'assistant' ? 'Assistant' : (m.role === 'model_switch' ? 'Model change' : 'Tool result'));
            return label + ': ' + (m.content || '');
          })
          .join('\n');
        var compactInstruction = prevText
          ? 'Here is the previous summary:\n' + prevText + '\n\nHere is the new conversation to add to it:\n' + historyLines + '\n\nWrite an updated single summary covering everything. Be concise but include key topics, decisions, context, and which run_command/tool calls actually succeeded (with their real results) so that capability is not lost or doubted later.'
          : 'Summarize this conversation concisely. Include key topics, decisions, important context, and which run_command/tool calls actually succeeded (with their real results) so that capability is not lost or doubted later:\n' + historyLines;

        var compactedChat = saveChatContext();
        var lengthBefore = history.length;
        api('/chat', {method: 'POST', body: JSON.stringify({
          messages: [{role: 'user', content: compactInstruction}],
          no_persist: true,
          session_id: sessionId,
          compact_cli: false,
          compact_last: history[history.length - 1],
          app_id: chosenApp ? chosenApp.id : null,
          lang: uiLang(),
        })}).then(function (data) {
          if (data.__status !== 200 || !data.message || !data.message.content) {
            if (data.__status !== 409 && chatContext === compactedChat) {
              addBubble('assistant', t('mvmai_pub_compact_failed'));
            }
            return;
          }
          // A new message went out meanwhile; summarise after its answer.
          if (chatContext !== compactedChat || sending || history.length !== lengthBefore) return;
          var recent = nonSummary.slice(nonSummary.length - keepRecent);
          history = [{role: 'summary', content: data.message.content}].concat(recent);
          compactedChat.history = history;
          updateChatList(listEl, () => {
            // Keep older bubbles visible while the user is reading them.
            if (chatAtEnd(listEl)) {
              listEl.innerHTML = '';
              recent.forEach(function (m) {
                if (m.role === 'model_switch') addModelSwitchNote(m);
                else if (m.role === 'section_switch') addSectionNote(m, null, null);
                else if ((m.role === 'user' || m.role === 'assistant') && m.content) addBubble(m.role, m.content, null, m.created_at, null, m.provider_label, m.duration_ms, m.place);
              });
            }
            addCompactedNote(data.message.content);
          });
        }).catch(function () {
          if (chatContext === compactedChat) addBubble('assistant', t('mvmai_pub_compact_failed'));
        });
      }

      // Messages written while mvmAI is answering wait here, visible above the
      // input: each can be removed, or marked to be shown to the model at its
      // next step without stopping the answer.
      // ── Attachments ──────────────────────────────────────────────────────
      // An administrator's files are uploaded to the server and the message
      // carries their path. Anyone else sends images inside the message and
      // text or PDF text as plain text; originals are kept for their gallery.
      var attachEl = root.querySelector('.mvmai-attach');
      var fileEl = root.querySelector('.mvmai-file');
      var chipsEl = root.querySelector('.mvmai-chips');
      var pending = [];
      var TEXT_EXT = /\.(txt|md|csv|tsv|json|xml|log|html?|ya?ml|ini|conf|js|ts|py|php|sql|sh|css)$/i;
      var MAX_TEXT = 60000, MAX_IMAGES = 6, MAX_FILE = 25 * 1024 * 1024;
      var PDFJS = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js';
      var PDFJS_WORKER = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';

      function pendingImages() {
        return pending.reduce(function (n, p) { return n + (p.images ? p.images.length : 0); }, 0);
      }

      function renderChips() {
        chipsEl.hidden = !pending.length;
        chipsEl.innerHTML = '';
        pending.forEach(function (p) {
          var chip = document.createElement('div');
          chip.className = 'mvmai-chip' + (p.busy ? ' busy' : '');
          chip.innerHTML = '<span></span><button type="button" title="' + esc(t('mvmai_pub_attach_remove')) + '">✕</button>';
          chip.querySelector('span').textContent = '📎 ' + p.name + (p.busy ? ' …' : '');
          // An image shows as a small picture, larger on a click.
          if (p.thumb) {
            var th = makeThumb(p.thumb);
            chip.insertBefore(th, chip.firstChild);
            chip.querySelector('span').textContent = (p.busy ? '… ' : '') + p.name;
          }
          chip.querySelector('button').onclick = function () {
            pending.splice(pending.indexOf(p), 1);
            renderChips();
          };
          chipsEl.appendChild(chip);
        });
      }

      function shrinkImage(file) {
        return new Promise(function (resolve, reject) {
          var url = URL.createObjectURL(file);
          var img = new Image();
          img.onload = function () {
            var scale = Math.min(1, 1600 / Math.max(img.width, img.height));
            var canvas = document.createElement('canvas');
            canvas.width = Math.round(img.width * scale);
            canvas.height = Math.round(img.height * scale);
            var ctx = canvas.getContext('2d');
            ctx.fillStyle = '#fff';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
            URL.revokeObjectURL(url);
            resolve(canvas.toDataURL('image/jpeg', 0.85));
          };
          img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('image')); };
          img.src = url;
        });
      }

      function loadPdfJs() {
        if (window.pdfjsLib) { window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER; return Promise.resolve(window.pdfjsLib); }
        return new Promise(function (resolve, reject) {
          var sc = document.createElement('script');
          sc.src = PDFJS;
          sc.onload = function () { window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER; resolve(window.pdfjsLib); };
          sc.onerror = function () { reject(new Error('pdfjs')); };
          document.head.appendChild(sc);
        });
      }

      // The text of a PDF; a scan with no text becomes its first pages as images.
      function readPdf(file) {
        return Promise.all([loadPdfJs(), file.arrayBuffer()]).then(function (r) {
          return r[0].getDocument({data: r[1]}).promise;
        }).then(function (pdf) {
          var pages = Math.min(pdf.numPages, 40), chain = Promise.resolve([]);
          for (var i = 1; i <= pages; i++) (function (n) {
            chain = chain.then(function (acc) {
              return pdf.getPage(n).then(function (pg) { return pg.getTextContent(); }).then(function (tc) {
                acc.push(tc.items.map(function (it) { return it.str; }).join(' '));
                return acc;
              });
            });
          })(i);
          return chain.then(function (texts) {
            var text = texts.join('\n\n').trim();
            if (text.length >= 40 * Math.min(pages, 5)) return {text: text.slice(0, MAX_TEXT)};
            var shots = Promise.resolve([]);
            for (var j = 1; j <= Math.min(pdf.numPages, Math.max(1, MAX_IMAGES - pendingImages())); j++) (function (n) {
              shots = shots.then(function (acc) {
                return pdf.getPage(n).then(function (pg) {
                  var vp = pg.getViewport({scale: 1.6});
                  var canvas = document.createElement('canvas');
                  canvas.width = vp.width; canvas.height = vp.height;
                  return pg.render({canvasContext: canvas.getContext('2d'), viewport: vp}).promise.then(function () {
                    acc.push(canvas.toDataURL('image/jpeg', 0.85));
                    return acc;
                  });
                });
              });
            })(j);
            return shots.then(function (images) { return {images: images}; });
          });
        });
      }

      function addFile(file) {
        var uploadContext = saveChatContext();
        var uploadPending = pending;
        if (file.size > (me.is_admin ? 500 * 1024 * 1024 : MAX_FILE)) { addNote(t('mvmai_pub_attach_big')); return; }
        var item = {name: file.name || 'file', busy: true};
        var isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name || '');
        var isImage = /^image\/(png|jpeg|webp|gif)$/.test(file.type);
        var jobs = [];
        var inline = null;
        if (isImage) {
          if (pendingImages() >= MAX_IMAGES) { addNote(t('mvmai_pub_attach_limit', {n: MAX_IMAGES})); return; }
          inline = shrinkImage(file).then(function (url) { item.images = [url]; item.thumb = url; });
        } else if (isPdf) {
          inline = readPdf(file).then(function (r) { item.text = r.text; item.images = r.images; });
        } else if (/^text\//.test(file.type) || TEXT_EXT.test(file.name || '')) {
          inline = file.slice(0, MAX_TEXT * 4).text().then(function (txt) { item.text = txt.slice(0, MAX_TEXT); });
        } else if (!me.is_admin) {
          addNote(t('mvmai_pub_attach_type'));
          return;
        }
        if (me.is_admin) {
          // The administrator's file is also kept on the server, so the model can
          // work with the original; what it can read inline reaches it in every mode.
          var headers = {'X-Pub-Token': token, 'X-File-Name': encodeURIComponent(file.name || 'file'),
            'Content-Type': 'application/octet-stream'};
          jobs.push(fetch(API + '/attach', {method: 'POST', headers: headers, body: file}).then(function (r) {
            return r.json().catch(function () { return {}; }).then(function (d) {
              if (!r.ok || !d.path) throw new Error(d.error === 'too_big' ? 'big' : 'failed');
              item.uploadId = d.id;
              item.path = d.path;
              item.dir = d.dir || '';
            });
          }));
          // A file that cannot be read inline still goes up; a failed reading must not block it.
          if (inline) jobs.push(inline.catch(function () {}));
        } else {
          jobs.push(inline);
          // Kept only for the gallery; the model gets the file inside the message.
          jobs.push(fetch(API + '/attach', {method: 'POST', headers: {'X-Pub-Token': token, 'X-File-Name': encodeURIComponent(file.name || 'file'),
            'Content-Type': 'application/octet-stream'}, body: file}).then(function (r) {
              return r.json().then(function (d) { if (r.ok) item.uploadId = d.id; });
            }).catch(function () {}));
        }
        var job = Promise.all(jobs);
        uploadPending.push(item);
        if (pending === uploadPending) renderChips();
        job.then(function () { item.busy = false; if (pending === uploadPending) renderChips(); }).catch(function (e) {
          uploadPending.splice(uploadPending.indexOf(item), 1);
          if (pending === uploadPending) renderChips();
          addNote(t(e && e.message === 'big' ? 'mvmai_pub_attach_big' : 'mvmai_pub_attach_failed'), uploadContext);
        });
      }

      // The message as the model gets it (content, images) and as the user sees it (shown).
      function buildMessage(text, att) {
        var content = text, shown = text, images = [], thumbs = [], attachmentIds = [];
        att.forEach(function (a) {
          if (a.uploadId) attachmentIds.push(a.uploadId);
          if (a.thumb) thumbs.push(a.thumb);
          shown += (shown ? '\n' : '') + '📎 ' + a.name;
          if (a.path) content += '\n\n[Attached file saved on the server: ' + a.path + ']';
          if (a.dir) content += '\n[It is an archive; its contents were unpacked to: ' + a.dir + ']';
          if (a.text) content += '\n\n[Attached file: ' + a.name + ']\n' + a.text + '\n[End of attached file]';
          if (a.images && a.images.length) {
            images = images.concat(a.images);
            content += '\n\n[Attached ' + (a.images.length > 1 ? a.images.length + ' images' : 'image') + ': ' + a.name + ']';
          }
        });
        return {content: content.trim(), shown: shown, images: images, thumbs: thumbs, attachmentIds: attachmentIds};
      }

      attachEl.onclick = function () { fileEl.click(); };
      fileEl.onchange = function () {
        Array.prototype.forEach.call(fileEl.files, addFile);
        fileEl.value = '';
      };
      inputEl.addEventListener('paste', function (e) {
        var files = (e.clipboardData && e.clipboardData.files) || [];
        if (!files.length) return;
        e.preventDefault();
        Array.prototype.forEach.call(files, addFile);
      });

      var queue = [];
      var turn = null;
      var chatContexts = Object.create(null), chatContext = null, viewVersion = 0;
      var browserCalls = Promise.resolve();

      function newChatId() {
        return Array.from(crypto.getRandomValues(new Uint8Array(16)), function (b) {
          return ('0' + b.toString(16)).slice(-2);
        }).join('');
      }

      if (hasBrowserControls) {
        var browserButton = root.querySelector('.mvmai-browser-btn');
        var browserDialog = document.createElement('dialog');
        browserDialog.className = 'mvmai-browser-dialog';
        var browserTitle = document.createElement('h2');
        browserTitle.id = 'mvmai-browser-title-' + newChatId();
        browserTitle.textContent = t('mvmai_browser_title');
        browserDialog.setAttribute('aria-labelledby', browserTitle.id);
        var browserNotice = document.createElement('p');
        browserNotice.className = 'mvmai-browser-status';
        browserNotice.setAttribute('role', 'status');
        var browserHelp = document.createElement('p');
        browserHelp.className = 'mvmai-browser-help';
        var browserControls = document.createElement('div');
        browserControls.className = 'mvmai-browser-actions';
        var browserTabsTitle = document.createElement('h3');
        browserTabsTitle.className = 'mvmai-browser-tabs-title';
        browserTabsTitle.id = browserTitle.id + '-tabs';
        browserTabsTitle.textContent = t('mvmai_browser_shared_tabs');
        var browserTabs = document.createElement('ul');
        browserTabs.className = 'mvmai-browser-tabs';
        browserTabs.setAttribute('aria-labelledby', browserTabsTitle.id);
        var closeBrowser = document.createElement('button');
        closeBrowser.type = 'button';
        closeBrowser.autofocus = true;
        closeBrowser.textContent = t('mvmai_browser_close');
        closeBrowser.onclick = function () { browserDialog.close(); };
        var linkBrowser;
        if (extensionBrowser) {
          linkBrowser = document.createElement('button');
          linkBrowser.type = 'button';
          linkBrowser.className = 'mvmai-browser-link';
          linkBrowser.textContent = t('mvmai_browser_link');
          linkBrowser.onclick = function () { extensionBrowser.link?.(); };
          browserControls.append(linkBrowser);
          root.addEventListener('mvmai-browser-error', function () {
            browserNotice.textContent = t('mvmai_browser_error');
          }, {signal: browserEvents.signal});
        }
        browserControls.append(closeBrowser);
        browserDialog.append(browserTitle, browserNotice, browserHelp, browserTabsTitle, browserTabs, browserControls);
        root.querySelector('.mvmai-widget').append(browserDialog);

        var previousTabs;
        var browserRevision = 0;
        var browserChanging = false;
        function browserMode(tab) {
          var indicator = document.createElement('span');
          indicator.className = 'mvmai-browser-mode';
          indicator.dataset.automatic = String(!!tab.automatic);
          var mode = t(tab.automatic ? 'mvmai_browser_automatic' : 'mvmai_browser_shared');
          indicator.setAttribute('role', 'img');
          indicator.setAttribute('aria-label', mode);
          indicator.title = mode;
          return indicator;
        }

        function paintBrowserLabel(element, value, tab) {
          var mode = tab ? String(!!tab.automatic) : '';
          if (element.textContent === value && (element.dataset.mode || '') === mode) return;
          element.dataset.mode = mode;
          var label = document.createElement('span');
          label.className = 'mvmai-browser-active-label';
          label.textContent = value;
          element.replaceChildren(...(tab ? [browserMode(tab), label] : [label]));
        }

        function paintBrowserStatus(state) {
          var tabs = state.tabs?.length ? state.tabs : state.origin ? [{id: '', origin: state.origin}] : [];
          var selected = tabs.find(function (tab) { return tab.id === (state.active_tab || ''); });
          var active = state.origin && selected?.available !== false ? selected : null;
          var status = selected?.available === false ? t('mvmai_browser_tab_paused') :
            active ? t('mvmai_browser_active_tab', {site: active.title || active.origin}) :
            t(!state.online ? 'mvmai_browser_offline' :
              tabs.length ? 'mvmai_browser_active_unshared' : 'mvmai_browser_no_tab');
          var label = state.online ? status : t('mvmai_browser_title');
          paintBrowserLabel(browserButton, label, active);
          browserButton.title = active ? status + ' · ' + t(active.automatic ? 'mvmai_browser_automatic' : 'mvmai_browser_shared') : status;
          paintBrowserLabel(browserNotice, status, active);
          var candidate = state.online && !active && extensionBrowser?.current;
          browserHelp.hidden = state.online && (!!active || (!!extensionBrowser && !candidate));
          browserHelp.textContent = candidate ? t('mvmai_browser_active_tab', {site: candidate.title || candidate.origin}) :
            t(state.online ? 'mvmai_browser_choose_tab' : 'mvmai_browser_signin_hint');
          if (linkBrowser) {
            linkBrowser.hidden = !state.online || (!candidate &&
              (extensionBrowser.current !== undefined || !!state.tabs?.length));
            linkBrowser.disabled = !state.online || !extensionBrowser.link;
          }
          var signature = JSON.stringify([state.site_automatic, tabs]);
          if (signature !== previousTabs) {
            previousTabs = signature;
            browserTabsTitle.hidden = browserTabs.hidden = !tabs.length;
            browserTabs.replaceChildren(...tabs.map(function (tab) { return renderBrowserTab(tab, state.site_automatic); }));
          }
          Array.from(browserTabs.children).forEach(function (row, index) {
            if (tabs[index] === selected) row.setAttribute('aria-current', 'true');
            else row.removeAttribute('aria-current');
          });
        }

        function renderBrowserTab(tab, configurable) {
          var row = document.createElement('li');
          row.dataset.tabId = tab.id;
          if (tab.available !== false) row.append(browserMode(tab));
          var label = document.createElement('div');
          label.className = 'mvmai-browser-tab-label';
          label.textContent = tab.title || tab.origin;
          if (tab.title) {
            var site = document.createElement('span');
            site.className = 'mvmai-browser-tab-site';
            site.textContent = tab.origin;
            label.append(site);
          }
          if (configurable && tab.id) {
            var automatic = document.createElement('label');
            automatic.className = 'mvmai-browser-automatic';
            var checkbox = document.createElement('input');
            checkbox.type = 'checkbox';
            checkbox.checked = !!tab.automatic;
            checkbox.disabled = tab.available === false && !tab.automatic;
            checkbox.onchange = function () { changeBrowserAutomatic(tab, checkbox); };
            automatic.append(checkbox, t('mvmai_browser_automatic'));
            label.append(automatic);
          }
          var remove = document.createElement('button');
          remove.type = 'button';
          remove.textContent = t('mvmai_browser_remove_tab');
          remove.setAttribute('aria-label', t('mvmai_browser_remove_named_tab', {site: tab.title || tab.origin}));
          remove.onclick = function () { disconnectBrowserTab(tab.id, remove); };
          row.append(label, remove);
          return row;
        }

        var browserRefreshing = false;
        async function refreshBrowser() {
          if (browserRefreshing || browserChanging) return;
          if (extensionBrowser && !extensionBrowser.proof) {
            paintBrowserStatus({});
            return;
          }
          browserRefreshing = true;
          var revision = browserRevision;
          var proof = extensionBrowser?.proof;
          try {
            var state = await api('/browser/status');
            if (revision === browserRevision && proof === extensionBrowser?.proof && state.__status === 200) paintBrowserStatus(state);
          } catch (_) {} finally { browserRefreshing = false; }
        }

        async function changeBrowserAutomatic(tab, checkbox) {
          var enabled = checkbox.checked;
          if (browserChanging) {
            checkbox.checked = !!tab.automatic;
            return;
          }
          var hadFocus = document.activeElement === checkbox;
          browserChanging = true;
          browserRevision++;
          checkbox.disabled = true;
          try {
            var state = await api('/browser/automatic', {method: 'POST',
              body: JSON.stringify({tab_id: tab.id, origin: tab.origin, enabled: enabled})});
            if (state.__status !== 200) throw new Error('browser_request');
            paintBrowserStatus(state);
            if (hadFocus && browserDialog.open && document.activeElement === document.body) {
              Array.from(browserTabs.children).find(function (row) { return row.dataset.tabId === tab.id; })
                ?.querySelector('input')?.focus();
            }
          } catch (_) {
            checkbox.checked = !!tab.automatic;
            browserNotice.textContent = t('mvmai_browser_error');
          } finally {
            browserChanging = false;
            checkbox.disabled = false;
          }
        }

        async function disconnectBrowserTab(tabId, button) {
          if (browserChanging) return;
          browserChanging = true;
          browserRevision++;
          button.disabled = true;
          try {
            var state = await api('/browser/disconnect' + (tabId ? '?tab_id=' + encodeURIComponent(tabId) : ''),
              {method: 'POST'});
            if (state.__status !== 200) throw new Error('browser_request');
            paintBrowserStatus(state);
            if (browserDialog.open) (browserTabs.querySelector('button') || closeBrowser).focus();
          } catch (_) {
            browserNotice.textContent = t('mvmai_browser_error');
          } finally {
            browserChanging = false;
            button.disabled = false;
          }
        };
        browserButton.onclick = function () {
          browserDialog.showModal();
          refreshBrowser();
        };
        if (extensionBrowser) {
          root.addEventListener('mvmai-browser-change', refreshBrowser, {signal: browserEvents.signal});
        }
        paintBrowserStatus({});
        refreshBrowser();
        var browserTick = 0;
        browserPoll = setInterval(function () {
          if (!root.isConnected) { clearInterval(browserPoll); return; }
          if (document.hidden) return;
          // Fast only while the browser dialog is open; otherwise a slow background check.
          if (browserDialog.open || ++browserTick % 10 === 0) refreshBrowser();
        }, 2000);
      }

      function saveChatContext() {
        if (!chatContext) chatContext = {listEl: listEl};
        Object.assign(chatContext, {history: history, sessionId: sessionId, sending: sending, turn: turn,
          queue: queue, activeProject: activeProject, archivedSession: archivedSession,
          chatLabel: chatLabel, chatProvider: chatProvider, chatModel: chatModel, chatReasoningEffort: chatReasoningEffort, chatPreset: chatPreset,
          newProjectModel: newProjectModel, draftPins: draftPins, chosenApp: chosenApp, pending: pending, draft: inputEl.value});
        if (sessionId) chatContexts[sessionId] = chatContext;
        return chatContext;
      }
      function syncChatContext(ctx) {
        if (chatContext !== ctx) return;
        history = ctx.history; sessionId = ctx.sessionId; queue = ctx.queue;
        turn = ctx.turn; sending = ctx.sending; archivedSession = ctx.archivedSession;
        chatLabel = ctx.chatLabel; chatProvider = ctx.chatProvider; chatModel = ctx.chatModel;
        chatReasoningEffort = ctx.chatReasoningEffort || '';
        chatPreset = ctx.chatPreset || null;
        newProjectModel = ctx.newProjectModel;
        draftPins = ctx.draftPins || [];
        stopEl.hidden = !sending;
        refreshComposer(); renderQueue();
      }
      function newChatView() {
        saveChatContext(); viewVersion++;
        var nextList = listEl.cloneNode(false);
        listEl.replaceWith(nextList); listEl = nextList;
        chatContext = {listEl: nextList};
        queue = []; turn = null; pending = []; inputEl.value = ''; sending = false; chatPreset = null;
        chosenApp = null; paintAppBtn(); draftPins = [];
        stopEl.hidden = true; renderQueue(); renderChips();
      }
      function restoreChatContext(ctx) {
        saveChatContext();
        listEl.replaceWith(ctx.listEl); listEl = ctx.listEl; chatContext = ctx;
        activeProject = ctx.activeProject; chosenApp = ctx.chosenApp;
        pending = ctx.pending || []; inputEl.value = ctx.draft || '';
        syncChatContext(ctx); renderChips(); paintAppBtn();
      }


      function renderQueue() {
        queueEl.hidden = !queue.length;
        queueEl.innerHTML = queue.length ? '<div class="mvmai-queue-head">' + esc(t('mvmai_pub_queued')) + '</div>' : '';
        queue.forEach(function (q) {
          var item = document.createElement('div');
          item.className = 'mvmai-queue-item' + (q.urgent ? ' urgent' : '');
          item.innerHTML = '<span class="mvmai-queue-text"></span>' +
            (q.urgent ? '<span class="mvmai-queue-head">' + esc(t('mvmai_pub_queue_next_step')) + '</span>'
              : '<button type="button" class="mvmai-queue-now">' + esc(t('mvmai_pub_queue_now')) + '</button>') +
            '<button type="button" class="mvmai-queue-del" title="' + esc(t('mvmai_pub_queue_remove')) + '">✕</button>';
          item.querySelector('.mvmai-queue-text').textContent = q.text;
          item.querySelector('.mvmai-queue-text').title = q.text;
          var now = item.querySelector('.mvmai-queue-now');
          if (now) now.onclick = function () {
            var index = queue.indexOf(q);
            if (index < 0) return;
            queue.splice(index, 1);
            queue.unshift(q);
            if (turn) stopTurn(); else finishTurn();
          };
          item.querySelector('.mvmai-queue-del').onclick = function () {
            queue.splice(queue.indexOf(q), 1);
            renderQueue();
          };
          queueEl.appendChild(item);
        });
      }

      // Ends the answer: the next waiting message, if any, is sent on its own.
      function finishTurn(ctx) {
        ctx = ctx || saveChatContext();
        // The AI worked in another section during this answer: it is back with the person's section now.
        var finishing = ctx.turn;
        if (finishing && finishing.visited && Object.keys(finishing.visited).length && ctx.activeProject) {
          Promise.resolve(finishing.gitLast).then(function () {
            var raw = projects.filter(function (x) { return x.id === ctx.activeProject.id; })[0] || ctx.activeProject;
            var own = ctx.activeProject.section_id || '';
            recordSectionNote(ctx, raw, Object.keys(finishing.visited)[0], own, 'back', true, null);
          });
        }
        updateChatList(ctx.listEl, () => {
          collapseGitPanels(ctx.turn);
          collapseLiveProgress(ctx.turn, ctx);
          if (ctx.turn && ctx.turn.activityCleanup) ctx.turn.activityCleanup();
          if (ctx.turn && ctx.turn.sidebarCanvas) ctx.turn.sidebarCanvas.remove();
          ctx.turn = null; ctx.sending = false;
          syncChatContext(ctx);
        });
        refreshSessionList();
        if (ctx === chatContext && !ctx.queue.length && !ctx.archivedSession) maybeCompact();
        if (ctx.queue.length) {
          var next = ctx.queue.shift();
          if (ctx === chatContext) renderQueue();
          sendText(next.msg, ctx);
        }
      }

      function stopTurn() {
        if (!turn) return;
        var current = turn;
        current.stopped = true;
        if (current.controller) current.controller.abort();
        if (current.typing) current.typing.remove();
        api('/stop', {method: 'POST', body: JSON.stringify({turn_id: current.id})}).catch(function () {});
        // Forms still waiting for a decision can no longer be saved.
        listEl.querySelectorAll('.mvmai-review .mvmai-confirm-row').forEach(function (row) {
          var card = row.closest('.mvmai-review');
          card.querySelectorAll('input,select,textarea').forEach(function (el) { el.disabled = true; });
          row.remove();
        });
        // Every tool call needs an answer before the conversation goes on.
        for (var i = history.length - 1; i >= 0 && history[i].role !== 'user'; i--) {
          var m = history[i];
          if (m.role === 'assistant' && m.tool_calls) {
            var answered = history.slice(i + 1).map(function (x) { return x.tool_call_id; });
            m.tool_calls.forEach(function (tc) {
              if (answered.indexOf(tc.id) < 0) {
                history.push({role: 'tool', tool_call_id: tc.id, content: JSON.stringify({
                  stopped: true, note: 'The user stopped waiting for this tool. An in-flight change may already have been saved; check the app before retrying.'
                })});
              }
            });
            break;
          }
        }
        addNote(t('mvmai_pub_stopped'));
        finishTurn();
      }

      function send() {
        if (archivedSession) return;
        if (projectStartState()) {
          chooseProjectModel();
          return;
        }
        if (pending.some(function (p) { return p.busy; })) return;
        var text = inputEl.value.trim();
        if (!text && !pending.length) return;
        var msg = buildMessage(text, pending);
        pending = [];
        renderChips();
        inputEl.value = '';
        inputEl.style.height = 'auto';
        if (sending) {
          queue.push({text: msg.shown, msg: msg, urgent: false});
          renderQueue();
          return;
        }
        sendText(msg);
      }

      function sendText(msg, ctx) {
        ctx = ctx || saveChatContext();
        ctx.sending = true;
        var history = ctx.history, queue = ctx.queue;
        var current = ctx.turn = {id: Math.random().toString(36).slice(2) + Date.now().toString(36), stopped: false, startedAt: Date.now()};
        syncChatContext(ctx);
        var sentAt = Math.floor(Date.now() / 1000);
        addBubble('user', msg.shown, msg.thumbs, sentAt, ctx);
        history.push({role: 'user', content: msg.content, attachment_ids: msg.attachmentIds, images: msg.images.length ? msg.images : undefined, created_at: sentAt});

        function step() {
          if (current.stopped) return;
          // Waiting messages marked to be sent now join the answer here,
          // between two of its steps.
          queue.filter(function (q) { return q.urgent; }).forEach(function (q) {
            queue.splice(queue.indexOf(q), 1);
            var queuedAt = Math.floor(Date.now() / 1000);
            addBubble('user', q.msg.shown, q.msg.thumbs, queuedAt, ctx);
            history.push({role: 'user', content: q.msg.content, attachment_ids: q.msg.attachmentIds, images: q.msg.images.length ? q.msg.images : undefined, created_at: queuedAt});
          });
          if (ctx === chatContext) renderQueue();
          current.eventSeq = 0; current.liveItems = null; current.livePanel = null;
          var typing = current.typing = addTyping(ctx);
          current.controller = window.AbortController ? new AbortController() : null;
          // A new chat gets its id here, so it is saved and listed at once
          // instead of after the answer.
          var firstRequest = !ctx.sessionId;
          if (firstRequest) {
            ctx.sessionId = newChatId();
            chatContexts[ctx.sessionId] = ctx;
            syncChatContext(ctx);
            if (ctx === chatContext && termPanel) termPanel.setChat(ctx.sessionId, true);
          }
          setTimeout(function () { refreshSessionList(); if (me.is_admin) loadProjects(); }, 1500);
          function awaitTurn(data) {
            if (Number.isFinite(data.git_since) && !current.gitSince) current.gitSince = data.git_since;
            typing.updateActivity(data);
            showLiveActivity(data, current, ctx, typing);
            updateGitChanges(current, ctx, false);
            if (data.__status !== 202 || !data.pending) return Promise.resolve(data);
            return new Promise(function (resolve) { setTimeout(resolve, 2000); }).then(function () {
              if (current.stopped) return {error: 'stopped'};
              return api('/chat/turn/' + encodeURIComponent(current.id) + '?after=' + (current.eventSeq || 0),
                {signal: current.controller ? current.controller.signal : undefined});
            }).then(awaitTurn);
          }
          api('/chat', {method: 'POST', signal: current.controller ? current.controller.signal : undefined,
            body: JSON.stringify({messages: history, session_id: ctx.sessionId, project_id: ctx.activeProject ? ctx.activeProject.id : null, section_id: ctx.activeProject ? ctx.activeProject.section_id || '' : null,
              project_model: ctx.newProjectModel && firstRequest ? {provider: ctx.newProjectModel.provider, model: ctx.newProjectModel.model, reasoning_effort: ctx.newProjectModel.reasoning_effort, branch: ctx.newProjectModel.branch || '', preset_id: ctx.newProjectModel.preset?.id || ''} : null,
              app_id: ctx.chosenApp ? ctx.chosenApp.id : null, turn_id: current.id, lang: uiLang(),
              connectors: ctx.draftPins && !pinsBySession[ctx.sessionId] ? ctx.draftPins : undefined,
              elapsed_ms: Math.max(0, Date.now() - current.startedAt)})}).then(awaitTurn).then(data => updateChatList(ctx.listEl, () => {
            if (current.stopped) return;
            typing.remove();
            // The model has seen the images; they are not sent again.
            history.forEach(function (m) { delete m.images; });
            // A malformed response has no useful HTTP error code to display.
            if (data.__status !== 200 || data.error || !data.message) {
              if (data.error === 'archived') {
                ctx.queue = [];
                ctx.archivedSession = true;
                finishTurn(ctx);
                if (ctx === chatContext && ctx.sessionId) openSession(ctx.sessionId);
                return;
              }
              var key = data.error === 'insufficient_credits' ? 'mvmai_pub_insufficient_credits'
                : (data.__status === 401 ? 'mvmai_pub_unauthorized' : null);
              addNote(data.__invalidResponse ? t('mvmai_pub_err')
                : (key ? t(key) : (t('mvmai_pub_err') + ': ' + (data.error || data.__status))), ctx);
              if (data.images) addNote(t('mvmai_pub_images_failed'), ctx);
              finishTurn(ctx);
              return;
            }
            if (data.session_id) { ctx.sessionId = data.session_id; chatContexts[ctx.sessionId] = ctx; }
            if (ctx.sessionId && ctx.draftPins && ctx.draftPins.length && !pinsBySession[ctx.sessionId]) {
              pinsBySession[ctx.sessionId] = ctx.draftPins.slice();
            }
            ctx.draftPins = [];
            if (ctx === chatContext) draftPins = [];
            if (data.provider_label) {
              ctx.chatLabel = data.provider_label; ctx.chatProvider = data.provider || null; ctx.chatModel = data.model || null;
              ctx.chatReasoningEffort = data.reasoning_effort || '';
              ctx.chatPreset = data.model_preset || null;
              ctx.newProjectModel = null;
              if (ctx === chatContext) updateUsage(true);
            }
            syncChatContext(ctx);
            var msg = data.message;
            updateGitChanges(current, ctx, true);
            collapseGitPanels(current);
            collapseLiveProgress(current, ctx);
            history.push(msg);
            if (msg.content) addBubble('assistant', msg.content, null, msg.created_at, ctx, null, msg.duration_ms, msg.place);

            if (msg.tool_calls && msg.tool_calls.length) {
              runToolCalls(msg.tool_calls, ctx).then(function (toolMsgs) {
                if (current.stopped) return;
                toolMsgs.forEach(function (tm) { history.push(tm); });
                step();
              });
            } else {
              finishTurn(ctx);
            }
          })).catch(() => updateChatList(ctx.listEl, () => {
            if (current.stopped) return;
            typing.remove();
            addNote(t('mvmai_pub_err'), ctx);
            finishTurn(ctx);
          }));
        }
        // Settings can change while this widget remains mounted in the
        // desktop app. Refresh the admin/provider metadata before the turn so
        // the response label reflects the provider the backend will actually
        // read from the database for this request.
        refreshProviderMetadata().then(function () { step(); }).catch(function () { step(); });
      }

      stopEl.onclick = stopTurn;
      sendEl.onclick = send;
      inputEl.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          send();
        }
      });
      inputEl.addEventListener('input', function () {
        inputEl.style.height = 'auto';
        inputEl.style.height = Math.min(inputEl.scrollHeight, 128) + 'px';
      });

      // Another app (Nostradamus "Start a discussion") can ask for one of the user's
      // chats to be opened: by an event when mvmAI is already open, by a one-shot
      // key when it is only now being opened.
      function takeOpenRequest(id) {
        try { if (!id || localStorage.getItem('mvmai_open_chat') === id) localStorage.removeItem('mvmai_open_chat'); } catch (_) {}
      }
      function onOpenChatRequest(event) {
        var id = event && event.detail;
        if (!id) return;
        takeOpenRequest(id);
        openSession(String(id));
      }
      window.addEventListener('mvmai-open-chat', onOpenChatRequest);
      openChatCleanup = function () { window.removeEventListener('mvmai-open-chat', onOpenChatRequest); };
      var requestedChat = null;
      try { requestedChat = localStorage.getItem('mvmai_open_chat'); } catch (_) {}
      if (requestedChat) { takeOpenRequest(requestedChat); openSession(requestedChat); }
    }

    return { destroy: function () {
      if (footHost) footHost.remove();
      clearInterval(projectPoll); clearInterval(providerPoll); clearInterval(usagePoll); clearInterval(browserPoll); clearTimeout(titleRefreshTimer);
      if (sessionMenuCleanup) sessionMenuCleanup();
      if (mobileSidebarCleanup) mobileSidebarCleanup();
      if (openChatCleanup) openChatCleanup();
      reviewCleanups.forEach(function (cleanup) { cleanup(); });
      if (isDesktop) window.removeEventListener('settings-changed', refreshMessageTimes);
      browserEvents?.abort();
      if (termPanel) termPanel.destroy();
    } };
  }

  window.MvmaiWidget = { mount: mount };
})();
