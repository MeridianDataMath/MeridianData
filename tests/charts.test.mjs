// Chart wrappers: the options C.bars hands to Chart.js (a stub Chart records them; no canvas is drawn).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load } from './_load.mjs';

load(['js/util.js']);   // before the stubs: util.js wires DOM listeners when it sees a document
const made = [];
globalThis.Chart = class { constructor(canvas, config) { this.config = config; made.push(config); } destroy() {} };
globalThis.Chart.defaults = { font: {}, plugins: { legend: {} } };
globalThis.document = { documentElement: {} };
globalThis.getComputedStyle = () => ({ getPropertyValue: () => '' });
const MD = load(['js/charts.js']);
const C = MD.charts;

test('C.bars: the value axis is in dollars unless the caller gives its own formatter (the tax center\'s report currency)', () => {
  // Chart.js calls a tick callback (value, index, ticks): the formatter gets the value and the step between the ticks
  const tk = [{ value: 0 }, { value: 50 }, { value: 100 }];
  const usd = C.bars({}, ['Jan'], [150]).config.options.scales;
  assert.equal(usd.y.ticks.callback(150, 0, tk), '$150', 'vertical bars: y ticks in dollars');
  assert.equal(usd.x.ticks.callback, undefined, 'the category axis keeps its labels');

  const eur = (v, step) => '€' + v + '/' + step;
  const s = C.bars({}, ['Jan'], [150], { axisFmt: eur }).config.options.scales;
  assert.equal(s.y.ticks.callback(150, 1, tk), '€150/50', 'vertical bars: y ticks from axisFmt, with the step');
  const hz = C.bars({}, ['Jan'], [150], { horizontal: true, axisFmt: eur }).config.options.scales;
  assert.equal(hz.x.ticks.callback(150, 1, tk), '€150/50', 'horizontal bars: x ticks from axisFmt');
  assert.equal(hz.y.ticks.callback, undefined);
  assert.equal(made.length, 3);
});

test('C.bars: a text at each bar\'s end gets its room, the tooltip says what the caller gives, one colour on request', () => {
  const texts = ['−29.3%', '+2.5%'];
  const v = C.bars({}, ['0–5', '25–50'], [-29.3, 2.5], { valueLabels: (i) => texts[i], tip: (i) => ['line ' + i, 'more'], tipTitle: (i) => 'Locked odds ' + i, everyLabel: true, catTitle: 'Locked odds, %' }).config;
  assert.equal(v.options.scales.y.grace, '14%', 'vertical: the value axis runs past the bars, for the texts');
  assert.equal(v.options.layout, undefined);
  assert.equal(v.options.scales.x.ticks.autoSkip, false, 'every category label is kept');
  assert.equal(v.options.scales.x.ticks.callback, undefined);
  assert.equal(v.options.scales.x.title.text, 'Locked odds, %');
  assert.equal(v.plugins.length, 1);
  const tt = v.options.plugins.tooltip.callbacks;
  assert.deepEqual(tt.label({ dataIndex: 1, raw: 2.5 }), ['line 1', 'more']);
  assert.equal(tt.title([{ dataIndex: 0 }]), 'Locked odds 0');
  const [red, green] = v.data.datasets[0].borderColor;
  assert.notEqual(red, green, 'a loss and a gain in their own colours');

  const hz = C.bars({}, ['Sports', 'Crypto'], [3, 2.6], { horizontal: true, color: '#f5b64a', valueLabels: (i) => ['+3.0 pp', '+2.6 pp'][i] }).config;
  assert.ok(hz.options.layout.padding.right >= 40, 'horizontal: room right of the longest bar');
  assert.equal(hz.options.scales.x.grace, undefined);
  assert.deepEqual(hz.data.datasets[0].borderColor, ['#f5b64a', '#f5b64a'], 'a quantity that is no gain or loss: one colour');

  const plain = C.bars({}, ['Jan'], [150]).config;
  assert.equal(plain.plugins.length, 0); assert.equal(plain.options.layout, undefined); assert.equal(plain.options.scales.y.grace, undefined);
  assert.equal(plain.options.plugins.tooltip.callbacks.title, undefined, 'the label is the title unless one is given');
  assert.equal(plain.options.plugins.tooltip.callbacks.label({ raw: 150 }), MD.util.fmtUsd(150), 'dollars unless the caller says otherwise');
});

test('bar texts: above a rising bar and below a falling one; a falling horizontal bar\'s starts at the baseline', () => {
  const draw = (cfg, bars) => {
    const out = []; const ctx = { save() {}, restore() {}, fillText(t, x, y) { out.push([t, x, y, ctx.textAlign, ctx.textBaseline]); } };
    cfg.plugins[0].afterDatasetsDraw({ ctx, data: cfg.data, getDatasetMeta: () => ({ data: bars }) });
    return out;
  };
  const texts = ['+10', '−5', null];
  const v = C.bars({}, ['a', 'b', 'c'], [10, -5, 0], { valueLabels: (i) => texts[i] }).config;
  assert.deepEqual(draw(v, [{ x: 50, y: 20 }, { x: 150, y: 180 }, { x: 250, y: 100 }]), [['+10', 50, 16, 'center', 'bottom'], ['−5', 150, 185, 'center', 'top']], 'none where the caller gives none');
  const hz = C.bars({}, ['a', 'b', 'c'], [10, -5, 0], { horizontal: true, valueLabels: (i) => texts[i] }).config;
  assert.deepEqual(draw(hz, [{ x: 300, y: 20, base: 100 }, { x: 40, y: 60, base: 100 }, { x: 100, y: 90, base: 100 }]),
    [['+10', 306, 20, 'left', 'middle'], ['−5', 106, 60, 'left', 'middle']], 'never over the category names left of the bars');
});

test('C.linesOverBars: the lines\' panel over the bars\' on one time axis; straight lines; the bars\' top tick unnamed', () => {
  const WEEK = 7 * 864e5, pts = (ys) => ys.map((y, i) => ({ x: i * WEEK, y }));
  const c = C.linesOverBars({}, {
    lines: [{ label: 'Median vig', color: '#f5b64a', points: pts([2, 3]), fmt: (x) => x + ' pp' }, { label: 'Average vig', color: '#a1a1a8', dash: [5, 4], points: pts([3, 5]), fmt: (x) => x + ' pp' }],
    bars: { label: 'Predictions', points: pts([500, 17]), fmt: (x) => String(x) }, yFmt: (x) => x + ' pp', titleFmt: (x, i) => 'week ' + i,
  }).config;
  assert.deepEqual(c.data.datasets.map((d) => [d.type, d.yAxisID]), [['line', 'y'], ['line', 'y'], ['bar', 'y2']]);
  assert.ok(c.data.datasets.every((d) => d.type === 'bar' || d.tension === 0), 'from point to point: no curve between two weeks');
  const s = c.options.scales;
  assert.equal(s.y.stack, s.y2.stack, 'one panel over the other'); assert.ok(s.y.stackWeight > s.y2.stackWeight, 'the lines get most of the height');
  assert.equal(s.y.position, 'right'); assert.equal(s.y2.position, 'right');
  assert.equal(s.y.beginAtZero, true); assert.equal(s.y2.beginAtZero, true);
  assert.equal(s.x.offset, true, 'half a bar of room at each end');
  const tk = [{ value: 0 }, { value: 500 }, { value: 1000 }];
  assert.equal(s.y2.ticks.callback.call({ max: 1000 }, 1000, 2, tk), '', 'it sits on the lines\' zero');
  assert.equal(s.y2.ticks.callback.call({ max: 1000 }, 500, 1, tk), '500');
  assert.equal(s.y.ticks.callback(2, 1, tk), '2 pp');
  const tt = c.options.plugins.tooltip.callbacks;
  assert.equal(tt.title([{ raw: { x: WEEK }, dataIndex: 1 }]), 'week 1');
  assert.equal(tt.label({ dataset: c.data.datasets[0], raw: { y: 2 } }), 'Median vig 2 pp');
  assert.equal(tt.label({ dataset: c.data.datasets[2], raw: { y: 17 } }), 'Predictions 17');
  const keys = c.options.plugins.legend.labels.generateLabels({ data: c.data, isDatasetVisible: () => true });
  assert.deepEqual(keys.map((k) => [k.text, k.pointStyle, k.lineDash.length]), [['Median vig', 'line', 0], ['Average vig', 'line', 2], ['Predictions', 'rectRounded', 0]], 'a dashed line\'s key is dashed');
});

test('C.dotRange: a dot per label over its interval; the axis holds the intervals and the reference', () => {
  const c = C.dotRange({}, ['0–5', '5–10'], [73.7, 66.5], [44.2, 49.6], [103.2, 83.5], { ref: 100, colors: ['#a1a1a8', '#ef454a'], valueLabels: (i) => ['74', '67'][i], tip: (i) => ['t' + i], tipTitle: (i) => 'Locked odds ' + i }).config;
  assert.deepEqual(c.data.datasets[1].data, [[44.2, 103.2], [49.6, 83.5]], 'the intervals as bars from low to high');
  assert.deepEqual(c.data.datasets[0].pointBackgroundColor, ['#a1a1a8', '#ef454a']);
  assert.ok(c.data.datasets[0].order < c.data.datasets[1].order, 'the dots are drawn over their intervals');
  assert.equal(c.options.scales.y.min, 40); assert.equal(c.options.scales.y.max, 110);
  const tip = c.options.plugins.tooltip;
  assert.equal(tip.filter({ datasetIndex: 0 }), true); assert.equal(tip.filter({ datasetIndex: 1 }), false, 'one tooltip entry a label, the dot\'s');
  assert.deepEqual(tip.callbacks.label({ dataIndex: 1 }), ['t1']); assert.equal(tip.callbacks.title([{ dataIndex: 0 }]), 'Locked odds 0');
  // the dots' texts go right of them
  const out = []; const ctx = { save() {}, restore() {}, fillText(t, x, y) { out.push([t, x, y]); } };
  c.plugins.find((p) => p.id === 'dotLabels').afterDatasetsDraw({ ctx, getDatasetMeta: () => ({ data: [{ x: 30, y: 80 }, { x: 90, y: 95 }] }) });
  assert.deepEqual(out, [['74', 39, 80], ['67', 99, 95]]);
  const under = C.dotRange({}, ['a'], [98], [96], [99], { ref: 100 }).config.options.scales.y;
  assert.equal(under.min, 90); assert.equal(under.max, 110, 'the reference is on the axis even when every interval is under it');
});

test('charts are let go: all of them on a page change, and one whose canvas has been off the page for 15 s', () => {
  const prev = globalThis.Chart, now = Date.now;
  let destroyed = 0, t = 1e12;
  globalThis.Chart = class { constructor(canvas) { this.canvas = canvas; this.config = { type: 'bar' }; } destroy() { destroyed++; this.canvas = null; } };
  Date.now = () => t;
  try {
    C.destroyAll(); destroyed = 0;
    const on = { isConnected: true }, off = { isConnected: false };
    C.bars(on, ['a'], [1]); C.bars(off, ['a'], [1]);
    assert.equal(C.count(), 2);
    C.sweep(); assert.equal(destroyed, 0, 'a canvas just drawn before it is attached is not taken for gone');
    t += 16000; C.sweep(); assert.equal(destroyed, 1, 'off the page for 15 s: destroyed'); assert.equal(off.__chart, null);
    assert.ok(on.__chart, 'the chart on the page stays'); assert.equal(C.count(), 1);
    C.bars(on, ['a'], [2]); assert.equal(destroyed, 2, 'a new chart on the same canvas replaces the old one'); assert.equal(C.count(), 1);
    C.destroyAll(); assert.equal(destroyed, 3); assert.equal(C.count(), 0); assert.equal(on.__chart, null);
  } finally { globalThis.Chart = prev; Date.now = now; }
});

test('a time axis: every label on a wide chart, every second or third on a phone, so that none touches the next; a line stays at each tick', () => {
  const DAY = 86400000, from = new Date(2026, 9, 3).getTime(), pts = [{ x: 0, y: 1 }];
  for (const x of [C.timeSeries({}, { points: pts }), C.timeSeries({}, { points: pts, type: 'bar' }), C.linesOverBars({}, { lines: [{ label: 'a', points: pts }], bars: { label: 'b', points: pts } })].map((c) => c.config.options.scales.x)) {
    assert.equal(x.ticks.autoSkip, false);
    const at = (days, width) => {
      const max = from + days * DAY, axis = { min: from, max, width, options: { offset: x.offset }, ticks: [] }; x.afterBuildTicks(axis); const n = axis.ticks.length, room = x.offset ? days * DAY / (n - 1) / 2 : 0;
      const px = (v) => (v - from + room) / (days * DAY + 2 * room) * width; return { n, labels: axis.ticks.map((t, i) => [px(t.value), x.ticks.callback.call(axis, t.value, i, axis.ticks)]).filter((l) => l[1]) };
    };
    // the widths in Chrome at 11 px: "20:00", "Nov 28", "Nov 1 ’26"
    for (const width of [205, 275, 315, 420, 900]) for (const days of [1, 1.9, 3, 7, 12, 30, 85, 119, 121, 160, 365, 900]) {
      const { labels } = at(days, width), wide = days <= 2 ? 32.1 : days <= 120 ? 36.2 : 45.3, closest = Math.min(...labels.slice(1).map((l, i) => l[0] - labels[i][0])) - wide;
      assert.ok(labels.length >= 2, `${days} days on ${width} px: ${labels.length} label`); assert.ok(closest >= 4, `${days} days on ${width} px: ${closest.toFixed(1)} px between two labels`);
    }
    assert.equal(at(85, 900).labels.length, 7, 'a wide chart: every two weeks'); assert.equal(at(177, 412).labels.length, at(177, 412).n, 'half a desktop card too: every month'); const phone = at(85, 205); assert.deepEqual(phone.labels.map((l) => l[1]), ['Oct 3', 'Oct 31', 'Nov 28', 'Dec 26']); assert.equal(phone.n, 7);
  }
});

test('axis money: the decimals come from the step, so no two ticks read the same; a unit rolls over after rounding', () => {
  const axis = (from, step, n) => Array.from({ length: n }, (_, i) => C.axisUsd(from + i * step, step));
  assert.deepEqual(axis(12000, 50, 5), ['$12.00K', '$12.05K', '$12.10K', '$12.15K', '$12.20K']);
  assert.deepEqual(axis(10, 0.5, 4), ['$10.0', '$10.5', '$11.0', '$11.5']);
  assert.deepEqual(axis(998000, 1000, 5), ['$998K', '$999K', '$1.000M', '$1.001M', '$1.002M']);
  assert.deepEqual(axis(1480, 10, 3), ['$1,480', '$1,490', '$1,500']);
  assert.equal(C.axisUsd(-1500), '-$1,500', 'without a step: whole dollars');
  assert.equal(C.axisUsd(2.5), '$2.50');
});

test('C.timeSeries: a marked moment is a dashed line with its name on the side that has room, and is in the chart\'s words; none leaves the chart as it was', () => {
  const said = {}, canvas = { setAttribute: (k, v) => { said[k] = v; } }, points = [{ x: 0, y: 1 }, { x: 100, y: 2 }], drawnBy = (marks) => {
    const cfg = C.timeSeries(canvas, { name: 'Result', points, marks, titleFmt: (x) => 'day ' + x }).config; canvas.__chart = null; if (!cfg.plugins) return null;
    const out = [], ctx = { save() {}, restore() {}, setLineDash: (d) => out.push('dash ' + d), beginPath() {}, moveTo: (x) => out.push('line ' + x), lineTo() {}, stroke() {}, fillText(t, x) { out.push(`${t} ${this.textAlign} at ${x}`); } };
    cfg.plugins[0].afterDatasetsDraw({ ctx, chartArea: { left: 0, right: 200, top: 0, bottom: 50 }, scales: { x: { getPixelForValue: (v) => v * 2 } } }); return out;
  };
  assert.deepEqual(drawnBy([{ x: 20, label: 'early' }, { x: 90, label: 'late' }, { x: 120, label: 'off the chart' }]), ['dash 4,4', 'line 40', 'early left at 46', 'line 180', 'late right at 174']);
  assert.match(said['aria-label'], /^Result\. From day 0 to day 100\. Last .*\. Early day 20\. Late day 90\./); assert.equal(drawnBy([]), null); assert.equal(drawnBy(undefined), null); assert.doesNotMatch(said['aria-label'], /Early/);
});
