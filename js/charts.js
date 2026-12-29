/* MeridianDataHub — Chart.js wrappers with the site theme */
(function () {
  const MD = window.MD; const U = MD.util;
  const C = (MD.charts = {});
  const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
  const hexA = (hex, a) => {
    const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
    return m ? `rgba(${parseInt(m[1], 16)},${parseInt(m[2], 16)},${parseInt(m[3], 16)},${a})` : hex;
  };
  C.colors = () => ({ accent: css('--accent') || '#23d4bc', green: css('--green') || '#34d487', red: css('--red') || '#ef454a', blue: css('--accent-2') || '#6895ff', amber: css('--amber') || '#f5b64a', text: css('--text-3') || '#85858d', grid: '#1c1c1e' });

  // Chart.js (200 KB) is loaded the first time a chart is drawn (MD.need('charts')), not with every first visit; a draw
  // asked for before it is in runs once it is, on the same canvas
  let ready = false;
  const setup = () => {
    if (ready || !window.Chart) return; ready = true;
    Chart.defaults.font.family = css('--font') || 'Geist, sans-serif';
    Chart.defaults.font.size = 11;
    Chart.defaults.color = css('--text-3') || '#85858d';   // (the axes' figures too: 5.1:1 on a card, WCAG AA for small text)
    Chart.defaults.animation = false;
    Chart.defaults.plugins.legend.display = false;
  };
  setup();
  // (one that did not load says so where the chart goes, with a Retry: the box stayed empty without a word)
  const later = (fn, args) => {
    if (MD.need) MD.need('charts').then(() => { setup(); if (window.Chart) fn.apply(null, args); }).catch((e) => {
      const at = args && args[0]; const UIx = MD.ui;
      if (!at || !at.parentNode || !UIx || at.parentNode.querySelector(':scope > .chart-failed')) return;
      const box = U.h('div.chart-failed', UIx.error('The chart did not load (' + ((e && e.message) || e) + ')', () => { box.remove(); later(fn, args); }));
      at.parentNode.insertBefore(box, at);
    });
    return null;
  };

  const xTick = (range) => (v) => {
    if (range <= 2 * U.DAY) return U.fmtHM(v);
    if (range <= 120 * U.DAY) return U.fmtDateShort(v);
    return U.fmtDateShort(v) + ' ’' + String(new Date(v).getFullYear()).slice(2);
  };
  /** Time-axis ticks on round local times: whole hours under two days, then midnights, then month starts. Chart.js's
   *  linear scale steps in round milliseconds, so a "Sep 19" label could sit at 07:12 and a point drawn at midnight
   *  read as the day before. */
  C.timeTicks = (min, max, maxCount = 8) => {
    const span = max - min; if (!(span > 0)) return [];
    const out = []; const fits = (n) => n <= maxCount;
    if (span < 2 * U.DAY) {
      const hs = [1, 2, 3, 6, 12].find((k) => fits(span / (k * 3600000))) || 12;
      const d = new Date(min); d.setMinutes(0, 0, 0); if (d.getTime() < min) d.setHours(d.getHours() + 1);
      while (d.getHours() % hs) d.setHours(d.getHours() + 1);
      for (; d.getTime() <= max; d.setHours(d.getHours() + hs)) out.push(d.getTime());
      return out;
    }
    const ds = [1, 2, 3, 7, 14].find((k) => fits(span / (k * U.DAY)));
    if (ds) {
      const d = new Date(min); d.setHours(0, 0, 0, 0); if (d.getTime() < min) d.setDate(d.getDate() + 1);
      for (; d.getTime() <= max; d.setDate(d.getDate() + ds)) out.push(d.getTime());
      return out;
    }
    const ms = [1, 2, 3, 6, 12].find((k) => fits(span / (k * 30.44 * U.DAY))) || 12;
    const d = new Date(min); d.setHours(0, 0, 0, 0); d.setDate(1); if (d.getTime() < min) d.setMonth(d.getMonth() + 1);
    while (d.getMonth() % ms) d.setMonth(d.getMonth() + 1);
    for (; d.getTime() <= max; d.setMonth(d.getMonth() + ms)) out.push(d.getTime());
    return out;
  };
  /** Money on an axis: whole dollars ("$500", "-$1,500", "$12.5K"); with the axis's step (step), as many decimals as the
   *  step needs in the unit shown, so no two ticks read the same ("$12.05K | $12.10K", not "$12.1K | $12.1K"); without
   *  it, cents only where a value has them. */
  C.axisUsd = (v, step) => {
    if (!(step > 0)) return U.fmtUsd(v, { compact: true, dp: Math.abs(v) < 10 && v % 1 !== 0 ? 2 : 0 });
    const dpFor = (div) => Math.min(3, Math.max(0, Math.ceil(-Math.log10(step / div) - 1e-9)));
    return U.fmtUsd(v, { compact: true, dp: dpFor(1), unitDp: dpFor });
  };
  /** The step between an axis's ticks (Chart.js hands a tick callback the ticks), for the formatters above. */
  const stepOf = (ticks) => (ticks && ticks.length > 1 ? Math.abs(ticks[1].value - ticks[0].value) : null);
  /** A value-axis formatter as Chart.js calls it (value, index, ticks), handed (value, step) */
  const axisCb = (fmt) => (v, i, ticks) => fmt(v, stepOf(ticks));
  const alignTicks = (axis) => { const t = C.timeTicks(axis.min, axis.max, 8); if (t.length >= 2) axis.ticks = t.map((value) => ({ value })); };
  /** The label of a time axis's tick: "14:00", "Oct 17" or "Jul 1 ’26". On a chart too narrow for all of them every second or
   *  third has one, so that none touches the next, and the others keep their line. (Chart.js's own skipping, off here,
   *  takes the ticks to reach from end to end, and it lets a bar chart shrink with every tick it drops.) */
  const timeLabel = function (v, i, ticks) {
    const range = this.max - this.min, n = ticks.length, wide = range <= 2 * U.DAY ? 32 : range <= 120 * U.DAY ? 37 : 46;   // px of the widest label, at 11 px
    const gap = Math.min(...ticks.slice(1).map((t, k) => t.value - ticks[k].value)) / (range * (this.options.offset ? n / (n - 1) : 1)) * this.width;   // px from one tick to the next (offset: half a step of room at both ends)
    return n > 1 && i % Math.min(n - 1, Math.max(1, Math.ceil((wide + 5) / gap))) ? '' : xTick(range)(v);
  };

  // Chart.js keeps every chart in its registry until destroy(), and with it the canvas and whatever page that canvas
  // was on; a responsive chart whose canvas has left the page also keeps observers on the whole document. So every
  // chart is kept here: the router destroys them all on a page change (destroyAll), and a chart whose canvas has been
  // off the page for 15 s (a tab switched away, a dialog closed, a panel redrawn with a new canvas) is destroyed by the
  // sweep, run on each new chart and every 20 s. (The wait: a canvas drawn before it is attached, or held back by
  // U.replaceLive while the reader hovers, is not mistaken for one that has gone.)
  const live = new Set();
  const kill = (ch) => { const cv = ch.canvas; live.delete(ch); try { ch.destroy(); } catch (_) {} if (cv && cv.__chart === ch) cv.__chart = null; };   // (destroy() drops ch.canvas)
  C.destroy = (canvas) => { if (canvas && canvas.__chart) kill(canvas.__chart); };
  C.destroyAll = () => { for (const ch of Array.from(live)) kill(ch); };
  C.sweep = () => { const now = Date.now(); for (const ch of Array.from(live)) { const cv = ch.canvas; if (cv && cv.isConnected) ch.__offAt = 0; else if (!ch.__offAt) ch.__offAt = now; else if (now - ch.__offAt >= 15000) kill(ch); } };
  C.count = () => live.size;
  const keep = (canvas, chart) => { C.sweep(); canvas.__chart = chart; live.add(chart); return chart; };
  // a canvas does not take a typeface that arrives after it was drawn: its charts once more (the first visit on a slow line)
  if (typeof document !== 'undefined' && document.fonts && document.fonts.addEventListener) document.fonts.addEventListener('loadingdone', () => { for (const ch of live) ch.update('none'); });
  if (typeof setInterval === 'function' && typeof document !== 'undefined') { const t = setInterval(C.sweep, 20000); if (t && t.unref) t.unref(); }   // (unref: a Node test run is not kept alive by it)

  // ---- a chart in words: to a screen reader its canvas is a picture, named by what it shows (opts.name, else its card's
  // heading, else opts.label), from when to when, and the last, highest and lowest of its values. Written at every draw,
  // so the name keeps up with the data, and before Chart.js is there ----
  const inWords = (canvas, opts, parts) => {
    if (!canvas || !canvas.setAttribute) return;
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', [opts.name || U.headOf(canvas) || opts.label || 'Chart'].concat(parts.length ? parts : ['No data yet']).join('. '));
  };
  const known = (values) => values.filter((v) => v != null && Number.isFinite(Number(v)));
  const ends = (values, fmt) => { const v = known(values); return v.length ? `last ${fmt(v[v.length - 1])}, highest ${fmt(v.reduce((a, b) => (b > a ? b : a)))}, lowest ${fmt(v.reduce((a, b) => (b < a ? b : a)))}` : 'no data yet'; };
  const fromTo = (xs, fmt) => { const day = ' (UTC day)', a = String(fmt(Math.min(...xs))), b = String(fmt(Math.max(...xs))); return a === b ? a : `From ${a.replace(day, '')} to ${b.replace(day, '')}` + (b.endsWith(day) ? ' (UTC days)' : ''); };
  /** Lines or bars over time: [{ label, points: [{x, y}], fmt }] */
  const timeInWords = (canvas, opts, series) => {
    const some = series.filter((s) => s.points && s.points.length), xs = some.flatMap((s) => [s.points[0].x, s.points[s.points.length - 1].x]);
    inWords(canvas, opts, some.length ? [fromTo(xs, opts.titleFmt || U.fmtDateTime)].concat(some.map((s) => U.capitalize((some.length > 1 && s.label ? s.label + ': ' : '') + ends(s.points.map((p) => p.y), s.fmt)))).concat((opts.marks || []).map((m) => `${U.capitalize(m.label)} ${(opts.titleFmt || U.fmtDateTime)(m.x)}`)) : []);
  };
  /** A value per label: each of them when they are few (`text`: i → the value as the chart says it) */
  const LISTED = 12;
  const labelsInWords = (canvas, opts, labels, values, text) => {
    const at = (i) => labels[i] + ': ' + text(i), is = values.map((v, i) => i).filter((i) => known([values[i]]).length);
    const best = (up) => is.reduce((a, i) => ((up ? values[i] > values[a] : values[i] < values[a]) ? i : a), is[0]);
    inWords(canvas, opts, !is.length ? [] : [(opts.catTitle ? opts.catTitle + '. ' : '') + (is.length <= LISTED ? is.map(at).join('; ') : `${is.length} bars. Highest ${at(best(true))}; lowest ${at(best(false))}`)]);
  };

  /** Moments marked on a time chart: a dashed line from top to bottom, with its name on the side that has more room */
  const markLines = (marks, color) => ({ id: 'marks', afterDatasetsDraw(chart) {
    const ctx = chart.ctx, a = chart.chartArea; ctx.save(); ctx.font = labelFont(); ctx.fillStyle = ctx.strokeStyle = color; ctx.setLineDash([4, 4]); ctx.textBaseline = 'top';
    for (const m of marks) { const x = chart.scales.x.getPixelForValue(m.x), left = x - a.left > a.right - x; if (x < a.left || x > a.right) continue; ctx.beginPath(); ctx.moveTo(x, a.top); ctx.lineTo(x, a.bottom); ctx.stroke(); ctx.textAlign = left ? 'right' : 'left'; ctx.fillText(m.label, x + (left ? -6 : 6), a.top + 2); }
    ctx.restore();
  } });
  /**
   * line/bar chart of time series. opts: {points:[{x,y}], color, type:'line'|'bar', yFmt, tooltipLabel, zero:true,
   * marks: [{x, label}] (moments to tell apart: a dashed line each),
   * titleFmt (the tooltip's title from x; a local date and time unless given, U.fmtDayUTC for per-UTC-day buckets),
   * name (what it shows, for a screen reader; its card's heading unless given)}
   */
  /** A line's colour above and below zero: one gradient down the chart that changes at the zero line (a pixel under it, so
   *  a line that lies on zero has one colour) */
  const zeroSplit = (chart, up, down) => {
    const a = chart.chartArea, y = chart.scales && chart.scales.y; if (!a || !y || !(a.bottom > a.top)) return up;
    const at = (y.getPixelForValue(0) + 1 - a.top) / (a.bottom - a.top);
    if (at >= 1) return up; if (at <= 0) return down;
    const g = chart.ctx.createLinearGradient(0, a.top, 0, a.bottom);
    g.addColorStop(0, up); g.addColorStop(at, up); g.addColorStop(at, down); g.addColorStop(1, down);
    return g;
  };
  C.timeSeries = function (canvas, opts) {
    timeInWords(canvas, opts, (opts.series || [opts]).map((s) => ({ label: s.label, points: s.points, fmt: opts.tipFmt || U.fmtUsd })));
    if (!window.Chart) return later(C.timeSeries, [canvas, opts]);
    const col = C.colors();
    const pts = opts.points || [];
    const color = opts.color || col.accent;
    const type = opts.type || 'line';
    const yFmt = opts.yFmt || C.axisUsd;
    // monotone interpolation stays smooth but never overshoots between points (a plain spline through a few daily
    // points drew peaks and dips the data never had); short series show their points so the reader sees where data is
    const dots = (n) => (type === 'line' && n <= 40 ? 2 : 0);
    // signColors: a signed quantity (PnL, funding) is green above zero and red below, whatever `color` is: its bars, and a
    // line with its fill, which change colour where they cross zero (one colour for a whole line, that of its last value,
    // drew the months an account was down in green once it had recovered). stepped: a result that only changes at its
    // points (a settled prediction, a closed position) holds its value until the next one; a curve through them showed
    // money that was never there
    const sign = !!opts.signColors, bySign = (c) => (c.raw && c.raw.y < 0 ? col.red : col.green);
    const barBg = sign ? (c) => hexA(bySign(c), 0.6) : hexA(color, 0.55);
    const lineInk = sign && type === 'line' ? (c) => zeroSplit(c.chart, col.green, col.red) : color, dotInk = sign && type === 'line' ? bySign : color;
    const ds = {
      data: pts, borderColor: lineInk, backgroundColor: type === 'bar' ? barBg : hexA(color, 0.12),
      borderWidth: type === 'bar' ? 0 : 2, pointRadius: dots(pts.length), pointBackgroundColor: dotInk, pointBorderWidth: 0, pointHoverRadius: 4, pointHoverBackgroundColor: dotInk, pointHoverBorderColor: '#0e0e0f',
      fill: type === 'line' && opts.fill !== false ? (sign ? { target: 'origin', above: hexA(col.green, 0.12), below: hexA(col.red, 0.12) } : 'origin') : false, cubicInterpolationMode: 'monotone', borderRadius: 2, maxBarThickness: 18, stepped: opts.stepped || false,
    };
    // several lines on one chart: opts.series = [{points, color, label}] (no fill, a legend)
    const datasets = opts.series ? opts.series.map((sr) => Object.assign({}, ds, { data: sr.points, label: sr.label, borderColor: sr.color, pointBackgroundColor: sr.color, pointRadius: dots((sr.points || []).length), backgroundColor: hexA(sr.color, 0.1), fill: false, borderDash: sr.dash || undefined })) : [ds];
    const config = {
      type,
      data: { datasets },
      options: {
        responsive: true, maintainAspectRatio: false, parsing: false, normalized: true,
        interaction: { mode: 'nearest', axis: 'x', intersect: false },
        scales: {
          // bounds 'data': the axis ends at the data (or xMin / xMax), not at the next round number of milliseconds, which
          // left up to a week of empty chart after the last point; bars get a half-bar margin at each end instead. Labels
          // take their format from the axis span, as the ticks do (a plain function: Chart.js calls it with the scale as this)
          x: { type: 'linear', min: opts.xMin, max: opts.xMax, bounds: 'data', offset: type === 'bar', afterBuildTicks: alignTicks, grid: { color: col.grid, drawTicks: false }, border: { display: false }, ticks: { maxTicksLimit: 8, autoSkip: false, maxRotation: 0, callback: timeLabel, padding: 8 } },
          y: { position: 'right', grid: { color: (c) => (c.tick.value === 0 && opts.zero !== false ? '#3a3a3d' : col.grid), drawTicks: false }, border: { display: false }, ticks: { maxTicksLimit: 6, callback: axisCb(yFmt), padding: 8 }, beginAtZero: opts.beginAtZero || false },
        },
        plugins: {
          legend: { display: !!opts.series, position: 'top', align: 'end', labels: { boxWidth: 8, boxHeight: 8, usePointStyle: true, pointStyle: 'circle', padding: 12 } },
          tooltip: {
            backgroundColor: '#1e1e1f', borderColor: '#2a2a2c', borderWidth: 1, titleColor: '#a1a1a8', bodyColor: '#ececee', padding: 10, displayColors: !!opts.series,
            callbacks: {
              title: (items) => (items[0] ? (opts.titleFmt || U.fmtDateTime)(items[0].raw.x) : ''),
              label: (item) => (opts.tooltipLabel ? opts.tooltipLabel(item.raw, item.dataset) : (item.dataset.label || opts.label || '') + ' ' + (opts.tipFmt || U.fmtUsd)(item.raw.y)),
            },
          },
        },
      },
    };
    if (opts.marks && opts.marks.length) config.plugins = [markLines(opts.marks, col.text)];
    // a chart that already exists on this canvas is updated in place (auto-refresh every 30 s): no flicker, and a
    // tooltip the reader is hovering survives the refresh
    const existing = canvas.__chart;
    if (existing && existing.config.type === type) { existing.data = config.data; existing.options = config.options; existing.update('none'); return existing; }
    C.destroy(canvas);
    return keep(canvas, new Chart(canvas, config));
  };

  /** opts: {name (what it shows, for a screen reader), fmt (its values there), color} */
  C.sparkline = function (canvas, values, opts = {}) {
    if (opts.name) inWords(canvas, opts, known(values || []).length ? ['First ' + (opts.fmt || U.fmtUsd)(known(values)[0]) + ', ' + ends(values, opts.fmt || U.fmtUsd)] : []);
    if (!values || values.length < 2) return null;
    if (!window.Chart) return later(C.sparkline, [canvas, values, opts]);
    C.destroy(canvas);
    const col = C.colors();
    const up = values[values.length - 1] >= values[0];
    const color = opts.color || (up ? col.green : col.red);
    const chart = new Chart(canvas, {
      type: 'line',
      data: { labels: values.map((_, i) => i), datasets: [{ data: values, borderColor: color, borderWidth: 1.5, pointRadius: 0, fill: 'origin', backgroundColor: hexA(color, 0.1), cubicInterpolationMode: 'monotone' }] },
      options: { responsive: false, maintainAspectRatio: false, animation: false, events: [], scales: { x: { display: false }, y: { display: false, bounds: 'data' } }, layout: { padding: { top: 2, bottom: 2 } }, plugins: { tooltip: { enabled: false }, legend: { display: false } } },
    });
    return keep(canvas, chart);
  };

  // ---- text a chart draws on itself (a value at a bar's end, beside a dot): the page's text colour, the ticks' font ----
  const INK = '#ececee';
  const labelFont = () => { const f = (window.Chart && Chart.defaults.font) || {}; return (f.size || 11) + 'px ' + (f.family || 'sans-serif'); };
  // the room such a text needs, without a canvas to measure on (a chart is often built before its canvas is on the page)
  const textWidth = (s) => Math.ceil(String(s == null ? '' : s).length * 6.6);
  const TIP = { backgroundColor: '#1e1e1f', borderColor: '#2a2a2c', borderWidth: 1, titleColor: '#a1a1a8', bodyColor: '#ececee', padding: 10 };
  /** Draws each bar's text at its end: above a rising bar and below a falling one; right of a horizontal bar (a falling
   *  one's starts at the baseline, on its empty side, never over the category names). texts[i]: null for none. */
  const barLabels = (texts, horizontal) => ({
    id: 'barLabels',
    afterDatasetsDraw(chart) {
      const ctx = chart.ctx, meta = chart.getDatasetMeta(0), data = chart.data.datasets[0].data;
      if (!meta || !meta.data) return;
      ctx.save(); ctx.font = labelFont(); ctx.fillStyle = INK;
      meta.data.forEach((bar, i) => {
        if (texts[i] == null) return;
        const neg = Number(data[i]) < 0;
        if (horizontal) { ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillText(texts[i], (neg ? bar.base : bar.x) + 6, bar.y); }
        else { ctx.textAlign = 'center'; ctx.textBaseline = neg ? 'top' : 'bottom'; ctx.fillText(texts[i], bar.x, bar.y + (neg ? 5 : -4)); }
      });
      ctx.restore();
    },
  });

  /** Bars, green when ≥ 0 and red below (all in opts.color instead, for a quantity that is neither a gain nor a loss).
   *  opts: {horizontal, fmt (the tooltip's value), axisFmt (value-axis ticks; C.axisUsd unless given), valueLabels (i →
   *  the text drawn at bar i's end; room is made for it), tip (i → the tooltip's line or lines, instead of fmt), tipTitle
   *  (i → its title), catTitle (the category axis's title), everyLabel (no category label is left out: they slant when
   *  they do not fit)} */
  C.bars = function (canvas, labels, values, opts = {}) {
    labelsInWords(canvas, opts, labels, values, (i) => (opts.valueLabels && opts.valueLabels(i)) || (opts.fmt || U.fmtUsd)(values[i]));
    if (!window.Chart) return later(C.bars, [canvas, labels, values, opts]);
    C.destroy(canvas);
    const col = C.colors();
    const hz = !!opts.horizontal;
    const colors = values.map((v) => opts.color || (v >= 0 ? col.green : col.red));
    const texts = opts.valueLabels ? values.map((_, i) => opts.valueLabels(i)) : null;
    const valueAxis = { grid: { color: col.grid, drawTicks: false }, border: { display: false }, ticks: { callback: axisCb(opts.axisFmt || C.axisUsd) } };
    const catAxis = { grid: { color: col.grid, drawTicks: false }, border: { display: false }, ticks: opts.everyLabel ? { autoSkip: false, maxRotation: 45 } : {} };
    if (opts.catTitle) catAxis.title = { display: true, text: opts.catTitle, color: col.text, font: { size: 11 }, padding: { top: 2, bottom: 0 } };
    // room for the texts: above and below the bars of a vertical chart, past the longest bar of a horizontal one; and
    // fewer ticks, as every bar says its value
    if (texts) valueAxis.ticks.maxTicksLimit = 6;
    if (texts && !hz) valueAxis.grace = '14%';
    const callbacks = { label: (it) => (opts.tip ? opts.tip(it.dataIndex) : (opts.fmt || U.fmtUsd)(it.raw)) };
    if (opts.tipTitle) callbacks.title = (items) => (items[0] ? opts.tipTitle(items[0].dataIndex) : '');
    const options = {
      responsive: true, maintainAspectRatio: false, indexAxis: hz ? 'y' : 'x',
      scales: hz ? { x: valueAxis, y: catAxis } : { x: catAxis, y: valueAxis },
      plugins: { tooltip: Object.assign({}, TIP, { displayColors: false, callbacks }) },
    };
    if (texts && hz) options.layout = { padding: { right: Math.max(0, ...texts.map(textWidth)) + 10 } };
    const chart = new Chart(canvas, {
      type: 'bar',
      data: { labels, datasets: [{ data: values, backgroundColor: colors.map((c) => hexA(c, 0.6)), borderColor: colors, borderWidth: 1, borderRadius: 3, maxBarThickness: 26 }] },
      options,
      plugins: texts ? [barLabels(texts, hz)] : [],
    });
    return keep(canvas, chart);
  };

  /** Bars stacked per label from several series [{label, values, color}], with a legend (e.g. trading and referral points
   *  per epoch). opts: {fmt (tooltip values; U.fmtNum at 0 dp unless given), axisFmt (value-axis ticks)} */
  C.stackedBars = function (canvas, labels, series, opts = {}) {
    const fmt = opts.fmt || ((v) => U.fmtNum(v, 0));
    inWords(canvas, opts, labels.length ? [labels.length > 1 ? `${labels[0]} to ${labels[labels.length - 1]}` : labels[0]].concat(series.map((s) => s.label + ': ' + ends(s.values, fmt))) : []);
    if (!window.Chart) return later(C.stackedBars, [canvas, labels, series, opts]);
    C.destroy(canvas);
    const col = C.colors();
    const chart = new Chart(canvas, {
      type: 'bar',
      data: { labels, datasets: series.map((s) => ({ label: s.label, data: s.values, stack: 'all', backgroundColor: hexA(s.color, 0.6), borderColor: s.color, borderWidth: 1, borderRadius: 3, maxBarThickness: 26 })) },
      options: {
        responsive: true, maintainAspectRatio: false,
        scales: { x: { stacked: true, grid: { display: false }, border: { display: false } }, y: { stacked: true, grid: { color: col.grid, drawTicks: false }, border: { display: false }, ticks: { callback: axisCb(opts.axisFmt || C.axisUsd) } } },
        plugins: { legend: { display: true, position: 'top', align: 'end', labels: { color: col.text, boxWidth: 10, boxHeight: 10, usePointStyle: true, pointStyle: 'rectRounded' } }, tooltip: { backgroundColor: '#1e1e1f', borderColor: '#2a2a2c', borderWidth: 1, callbacks: { label: (it) => it.dataset.label + ': ' + fmt(it.raw) } } },
      },
    });
    return keep(canvas, chart);
  };

  /** Lines over a strip of bars on one time axis: two panels on one canvas, the lines' (three quarters of the height)
   *  above the bars' (the vig per week over that week's predictions, so a thin week is seen to be thin). Straight lines
   *  from point to point. opts: {lines: [{points: [{x, y}], color, label, dash, fmt (the tooltip's value)}], bars:
   *  {points, color, label, fmt}, yFmt (the lines' axis), barAxisFmt (the bars' axis), titleFmt ((x, index) → the
   *  tooltip's title)} */
  C.linesOverBars = function (canvas, opts) {
    timeInWords(canvas, opts, opts.lines.concat([opts.bars]).map((s) => ({ label: s.label, points: s.points, fmt: s.fmt || String })));
    if (!window.Chart) return later(C.linesOverBars, [canvas, opts]);
    C.destroy(canvas);
    const col = C.colors();
    const line = (s) => ({ type: 'line', label: s.label, data: s.points, yAxisID: 'y', fmt: s.fmt, borderColor: s.color, backgroundColor: s.color, borderWidth: 2, borderDash: s.dash || undefined,
      pointRadius: s.points.length <= 40 ? 2.5 : 0, pointBackgroundColor: s.color, pointBorderWidth: 0, pointHoverRadius: 4, pointHoverBackgroundColor: s.color, pointHoverBorderColor: '#0e0e0f', fill: false, tension: 0 });
    const b = opts.bars, barColor = b.color || col.text;
    const bars = { type: 'bar', label: b.label, data: b.points, yAxisID: 'y2', fmt: b.fmt, backgroundColor: hexA(barColor, 0.45), borderColor: barColor, borderWidth: 0, borderRadius: 2, maxBarThickness: 18 };
    const grid = { color: col.grid, drawTicks: false };
    const chart = new Chart(canvas, {
      type: 'line',
      data: { datasets: opts.lines.map(line).concat([bars]) },
      options: {
        responsive: true, maintainAspectRatio: false, parsing: false, normalized: true,
        interaction: { mode: 'index', intersect: false },
        scales: {
          // offset: half a bar's room at each end, for the lines' points as well (one axis for both panels)
          x: { type: 'linear', bounds: 'data', offset: true, afterBuildTicks: alignTicks, grid, border: { display: false }, ticks: { maxTicksLimit: 8, autoSkip: false, maxRotation: 0, callback: timeLabel, padding: 8 } },
          // the two value axes share the right side, one above the other (in the order given: the lines' on top)
          y: { position: 'right', stack: 'panels', stackWeight: 3, beginAtZero: true, grid, border: { display: false }, ticks: { maxTicksLimit: 5, callback: axisCb(opts.yFmt || C.axisUsd), padding: 8 } },
          // (its top tick goes unnamed: it sits on the lines' zero, and the two labels ran into each other)
          y2: { position: 'right', stack: 'panels', stackWeight: 1, beginAtZero: true, grace: '12%', grid, border: { display: false }, ticks: { maxTicksLimit: 3, padding: 8,
            callback: function (v, i, ticks) { return v === this.max ? '' : (opts.barAxisFmt || ((x) => U.fmtNum(x, 0)))(v, stepOf(ticks)); } } },
        },
        plugins: {
          // a line's key is a stroke of its own (dashed where the line is), the bars' a block
          legend: { display: true, position: 'top', align: 'end', labels: { color: col.text, usePointStyle: true, pointStyleWidth: 18, boxHeight: 7, padding: 12,
            generateLabels: (ch) => ch.data.datasets.map((d, i) => ({ text: d.label, datasetIndex: i, hidden: !ch.isDatasetVisible(i), fontColor: col.text, fillStyle: d.type === 'bar' ? d.backgroundColor : d.borderColor, strokeStyle: d.borderColor, lineWidth: d.type === 'bar' ? 0 : 2, lineDash: d.borderDash || [], pointStyle: d.type === 'bar' ? 'rectRounded' : 'line' })) } },
          tooltip: Object.assign({}, TIP, { displayColors: true, usePointStyle: true, boxWidth: 8, boxHeight: 8, boxPadding: 4, callbacks: {
            title: (items) => (items[0] ? (opts.titleFmt || U.fmtDateTime)(items[0].raw.x, items[0].dataIndex) : ''),
            label: (it) => it.dataset.label + ' ' + (it.dataset.fmt || String)(it.raw.y),
          } }),
        },
      },
    });
    return keep(canvas, chart);
  };

  /** A dot per label with its interval as a thin bar through it, against a dashed reference line (each odds range's
   *  wins per 100 its odds implied, with the 95% interval, against 100). opts: {colors (one per dot) or color, ref (the
   *  reference line's value), valueLabels (i → the text right of dot i), tip (i → the tooltip's lines), tipTitle (i →
   *  its title), axisFmt (value-axis ticks), catTitle (the category axis's title), min, max (the value axis; else the
   *  tens around the intervals and the reference)} */
  C.dotRange = function (canvas, labels, values, lo, hi, opts = {}) {
    labelsInWords(canvas, opts, labels, values, (i) => (opts.valueLabels && opts.valueLabels(i)) || String(values[i]));
    if (!window.Chart) return later(C.dotRange, [canvas, labels, values, lo, hi, opts]);
    C.destroy(canvas);
    const col = C.colors();
    const colors = values.map((_, i) => (opts.colors && opts.colors[i]) || opts.color || col.accent);
    const all = lo.concat(hi, values, opts.ref != null ? [opts.ref] : []).filter((x) => Number.isFinite(x));
    const min = opts.min != null ? opts.min : Math.floor((Math.min(...all) - 2) / 10) * 10;
    const max = opts.max != null ? opts.max : Math.ceil((Math.max(...all) + 2) / 10) * 10;
    const texts = opts.valueLabels ? values.map((_, i) => opts.valueLabels(i)) : null;
    const refLine = { id: 'refLine', beforeDatasetsDraw(chart) {
      if (opts.ref == null) return;
      const ctx = chart.ctx, a = chart.chartArea, y = chart.scales.y.getPixelForValue(opts.ref);
      ctx.save(); ctx.strokeStyle = col.text; ctx.lineWidth = 1.5; ctx.setLineDash([5, 4]); ctx.beginPath(); ctx.moveTo(a.left, y); ctx.lineTo(a.right, y); ctx.stroke(); ctx.restore();
    } };
    const dotLabels = { id: 'dotLabels', afterDatasetsDraw(chart) {
      if (!texts) return;
      const ctx = chart.ctx, meta = chart.getDatasetMeta(0);
      ctx.save(); ctx.font = labelFont(); ctx.fillStyle = INK; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      meta.data.forEach((p, i) => { if (texts[i] != null) ctx.fillText(texts[i], p.x + 9, p.y); });
      ctx.restore();
    } };
    const callbacks = { label: (it) => (opts.tip ? opts.tip(it.dataIndex) : String(it.raw)) };
    if (opts.tipTitle) callbacks.title = (items) => (items[0] ? opts.tipTitle(items[0].dataIndex) : '');
    const catAxis = { grid: { display: false }, border: { display: false }, ticks: { autoSkip: false, maxRotation: 45 } };
    if (opts.catTitle) catAxis.title = { display: true, text: opts.catTitle, color: col.text, font: { size: 11 }, padding: { top: 2, bottom: 0 } };
    const chart = new Chart(canvas, {
      type: 'bar',
      data: { labels, datasets: [
        // the dots over their intervals (the lower order is drawn last)
        { type: 'line', data: values, order: 1, showLine: false, pointRadius: 5, pointHoverRadius: 6, pointBackgroundColor: colors, pointHoverBackgroundColor: colors, pointBorderColor: '#131314', pointHoverBorderColor: '#131314', pointBorderWidth: 2 },
        { type: 'bar', data: lo.map((l, i) => [l, hi[i]]), order: 2, backgroundColor: colors.map((c) => hexA(c, 0.75)), borderWidth: 0, barThickness: 2 },
      ] },
      options: {
        responsive: true, maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        layout: { padding: { right: texts ? Math.max(0, ...texts.map(textWidth)) : 0 } },
        scales: { x: catAxis, y: { min, max, grid: { color: col.grid, drawTicks: false }, border: { display: false }, ticks: { callback: axisCb(opts.axisFmt || ((v) => U.fmtNum(v, 0))) } } },
        plugins: { tooltip: Object.assign({}, TIP, { displayColors: false, filter: (it) => it.datasetIndex === 0, callbacks }) },
      },
      plugins: [refLine, dotLabels],
    });
    return keep(canvas, chart);
  };
})();
