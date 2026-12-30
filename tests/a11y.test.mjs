// The shared parts for someone who uses the keyboard or a screen reader (js/ui.js, js/charts.js, css/app.css), on a
// stand-in page (tests/_dom.mjs): a chart in words, what is said by itself and what is not, tabs, rows that open, boxes
// that scroll, and the colours, focus rings and motion of the style sheet.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { page, fire } from './_dom.mjs';
import { load } from './_load.mjs';

const { document } = page(); mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: Date.UTC(2026, 11, 24, 12) });
globalThis.Chart = class {}; Chart.defaults = { font: {}, plugins: { legend: {} } };
const MD = load(['js/util.js', 'js/ui.js', 'js/charts.js']), U = MD.util, UI = MD.ui, C = MD.charts, h = U.h;
const axis = Chart.defaults.color; delete globalThis.Chart;   // from here on Chart.js is not there yet
const css = readFileSync(new URL('../css/app.css', import.meta.url), 'utf8').replace(/\/\*[^]*?\*\//g, '');
/** puts it on the page for the length of fn */
const shown = (el, fn) => { document.body.appendChild(el); try { return fn(el); } finally { el.remove(); } };
const said = () => document.querySelectorAll('.sr-only').filter((x) => x.getAttribute('role') === 'status' && x.getAttribute('aria-live') === 'polite').map((x) => x.textContent).join('|');

test('a dialog opened without a pointer, as a screen reader presses a button, gives the focus back; one opened with the mouse does not', () => {
  const b = h('button', 'Open'); shown(b, () => {
    b.focus(); UI.modal({ title: 'A', body: 'x' }).close(); assert.equal(document.activeElement, b);
    fire(b, 'pointerdown', { pointerType: 'mouse' }); UI.modal({ title: 'A', body: 'x' }).close(); assert.equal(document.activeElement, document.body, '(it would hold a live list still)');
    // whoever closes it himself is told apart from the code and a page change
    let shut = 0; const dlg = () => { UI.modal({ title: 'A', body: 'x', onClose: () => shut++ }); return document.querySelectorAll('.modal-bg').pop(); };
    dlg().querySelector('[aria-label="Close"]').click(); assert.equal(shut, 1); dlg(); fire(document, 'keydown', { key: 'Escape' }); assert.equal(shut, 2); assert.equal(document.querySelectorAll('.modal').length, 0); dlg(); UI.closeModals(); assert.equal(shut, 2);
  });
});

test('on an Android phone Back closes the topmost window, not the page; closed any other way it asks for Back no longer', () => {
  const open = [], real = Object.getOwnPropertyDescriptor(globalThis, 'navigator'), on = (ua) => Object.defineProperty(globalThis, 'navigator', { value: { userAgent: ua }, configurable: true, writable: true }), left = () => document.querySelectorAll('.modal').length;
  window.CloseWatcher = class { constructor() { open.push(this); } destroy() { const i = open.indexOf(this); if (i >= 0) open.splice(i, 1); } };
  const back = () => { const w = open.pop(); if (w) w.onclose({}); return !!w; }; let shut = ''; const dlg = (name) => { UI.modal({ title: name, body: 'x', onClose: () => { shut += name; } }); return document.querySelectorAll('.modal-bg').pop(); };
  try {
    on('Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 Chrome/143.0.0.0 Mobile Safari/537.36'); dlg('A'); dlg('B'); assert.deepEqual([back(), shut, left()], [true, 'B', 1], 'the one on top');
    fire(document, 'keydown', { key: 'Escape' }); assert.deepEqual([shut, left()], ['B', 1], 'a key of Escape reaches the watcher as well: heard twice it would close two'); assert.deepEqual([back(), shut, left(), back()], [true, 'BA', 0, false], 'then the page goes back');
    dlg('C').querySelector('[aria-label="Close"]').click(); assert.equal(open.length, 0); dlg('D'); dlg('E'); UI.closeModals(); assert.deepEqual([open.length, shut], [0, 'BAC'], 'a page change');
    window.CloseWatcher = class { constructor() { throw new Error('no'); } }; dlg('F'); fire(document, 'keydown', { key: 'Escape' }); assert.equal(shut, 'BACF');
    window.CloseWatcher = class { constructor() { open.push(this); } }; on('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/143.0.0.0'); dlg('G'); assert.equal(open.length, 0, 'a computer has no such button'); fire(document, 'keydown', { key: 'Escape' }); assert.equal(shut, 'BACFG');
  } finally { UI.closeModals(); Object.defineProperty(globalThis, 'navigator', real); delete window.CloseWatcher; }
});

test('the text of a dialog is a stop of the Tab key, with a ring: a long one could be scrolled from the keyboard only until the first Tab', () => {
  const m = UI.modal({ title: 'A', body: 'x' }); try { assert.equal(m.scroller.getAttribute('tabindex'), '0'); } finally { m.close(); }
  assert.ok(!/\.modal-body:focus \{[^}]*outline: none/.test(css), 'and it shows where the keyboard is');
  // not at the opening, which puts the focus there itself: a question opened by its address had a bright ring round all of it
  const n = UI.modal({ title: 'A', body: 'x' }); try { assert.equal(document.activeElement, n.scroller); assert.equal(n.scroller.style.outline, 'none'); fire(n.scroller, 'blur'); assert.equal(n.scroller.style.outline, ''); } finally { n.close(); }
});

test('a chart is a picture with words: what it shows, from when to when, its last, highest and lowest value, written again at every draw', () => {
  const cv = h('canvas'), at = (d) => Date.UTC(2026, 11, d), name = () => cv.getAttribute('aria-label'), pts = [{ x: at(1), y: 10 }, { x: at(2), y: -5.5 }, { x: at(3), y: 7 }];
  h('div.card', h('h2', 'Season 1'), h('h3', 'Points'), h('p', 'text'), h('h3', 'Cumulative PnL'), h('div', cv), h('h3', 'Later'));
  C.timeSeries(cv, { points: pts, label: 'PnL', titleFmt: U.fmtDayUTC }); assert.equal(cv.getAttribute('role'), 'img');
  assert.equal(name(), 'Cumulative PnL. From Dec 1, 2026 to Dec 3, 2026 (UTC days). Last $7.00, highest $10.00, lowest -$5.50', 'the heading it stands under');
  C.timeSeries(cv, { points: pts.concat({ x: at(4), y: 12 }), titleFmt: U.fmtDayUTC, tipFmt: (v) => v + ' pts' }); assert.equal(name(), 'Cumulative PnL. From Dec 1, 2026 to Dec 4, 2026 (UTC days). Last 12 pts, highest 12 pts, lowest -5.5 pts');
  C.timeSeries(cv, { points: pts, name: 'Equity', titleFmt: (t) => 'day ' + new Date(t).getUTCDate() }); assert.match(name(), /^Equity\. From day 1 to day 3\. Last/);
  C.timeSeries(cv, { points: [] }); assert.equal(name(), 'Cumulative PnL. No data yet');
  const own = h('canvas'); C.timeSeries(own, { points: pts, label: 'Volume' }); assert.match(own.getAttribute('aria-label'), /^Volume\. From (?:Nov 30|Dec 1), 2026 \d\d:\d\d to Dec [234], 2026 \d\d:\d\d\. Last \$7\.00/, 'without a heading: what its tooltip calls it, in local time (west of Greenwich the evening before)');
  C.timeSeries(cv, { series: [{ label: 'Leader', points: pts }, { label: 'Copier', points: pts.slice(0, 2) }], titleFmt: U.fmtDayUTC });
  assert.equal(name(), 'Cumulative PnL. From Dec 1, 2026 to Dec 3, 2026 (UTC days). Leader: last $7.00, highest $10.00, lowest -$5.50. Copier: last -$5.50, highest $10.00, lowest -$5.50');
  C.linesOverBars(cv, { lines: [{ label: 'Median', points: pts, fmt: (v) => v + ' pp' }], bars: { label: 'Bets', points: pts.map((p) => ({ x: p.x, y: 3 })), fmt: String }, titleFmt: U.fmtDayUTC }); assert.match(name(), /Median: last 7 pp, highest 10 pp, lowest -5\.5 pp\. Bets: last 3, highest 3, lowest 3$/);
  C.stackedBars(cv, ['E1', 'E2'], [{ label: 'Trading', values: [5, 9] }, { label: 'Referral', values: [0, 1] }]); assert.equal(name(), 'Cumulative PnL. E1 to E2. Trading: last 9, highest 9, lowest 5. Referral: last 1, highest 1, lowest 0');
  C.stackedBars(cv, ['E1'], [{ label: 'Trading', values: [5] }]); assert.match(name(), /PnL\. E1\. Trading: last 5/, 'one epoch is no span'); C.timeSeries(cv, { points: [pts[0]], titleFmt: U.fmtDayUTC }); assert.match(name(), /PnL\. Dec 1, 2026 \(UTC day\)\. Last \$10\.00/);
  C.sparkline(cv, [4, 8, 6], { name: 'BTC, price over the last 7 days', fmt: String }); assert.equal(name(), 'BTC, price over the last 7 days. First 4, last 6, highest 8, lowest 4');
});

test('a bar or a dot for each market or range is read with its value; many of them by their number, the highest and the lowest', () => {
  const cv = h('canvas'), name = () => cv.getAttribute('aria-label'); h('div.card', h('h3', 'PnL by market'), cv);
  C.bars(cv, ['BTC', 'ETH', 'SOL'], [120, -4.2, null], {}); assert.equal(name(), 'PnL by market. BTC: $120.00; ETH: -$4.20');
  C.dotRange(cv, ['0–5', '5–10'], [74, 66], [60, 50], [90, 80], { catTitle: 'Locked odds, %', valueLabels: (i) => ['74', '66'][i] }); assert.equal(name(), 'PnL by market. Locked odds, %. 0–5: 74; 5–10: 66');
  C.bars(cv, Array.from({ length: 20 }, (_, i) => 'M' + i), Array.from({ length: 20 }, (_, i) => 5 - i), {}); assert.equal(name(), 'PnL by market. 20 bars. Highest M0: $5.00; lowest M19: -$14.00');
  C.bars(cv, [], [], {}); assert.equal(name(), 'PnL by market. No data yet');
});

test('a failure is said at once; drawn again by the page\'s own refresh, or beside itself, it is not said twice; after a Retry it is', () => {
  const box = h('div'); let tries = 0; const draw = (m) => { const e = UI.error(m, () => { tries++; }); U.replace(box, e); return e; };
  shown(box, () => {
    const e = draw(new Error('HTTP 503')); assert.equal(e.getAttribute('role'), 'alert'); assert.match(e.textContent, /^HTTP 503Retry$/);
    assert.equal(draw('HTTP 503').getAttribute('role'), null, 'the same words again'); const again = draw('HTTP 503'); assert.equal(again.getAttribute('role'), null);
    again.querySelector('button').click(); assert.equal(tries, 1); assert.equal(draw('HTTP 503').getAttribute('role'), 'alert', 'the answer to a Retry'); assert.equal(draw('Offline').getAttribute('role'), 'alert', 'another failure');
    U.replace(box, 'fine again'); assert.equal(draw('Offline').getAttribute('role'), 'alert', 'back after it had gone');
  });
});

test('a mistake in the site\'s own code that its page shows in a box is in the console too, once and with its place; an answer that did not come is not', () => {
  const box = h('div'), printed = [], was = console.error, draw = (e, lead) => { const el = UI.error(e, null, lead); U.replace(box, el); return el.textContent; }; console.error = (e) => printed.push(e);
  try {
    shown(box, () => {
      const odd = new TypeError('x is not a function'), name = new DOMException('The tag name is not valid', 'InvalidCharacterError'), LEAD = 'The fills could not be read: ';
      assert.equal(draw(odd, LEAD), LEAD + 'x is not a function'); assert.deepEqual(printed, [odd]); draw(odd, LEAD); assert.equal(printed.length, 1, 'drawn again by the page\'s own refresh'); draw(name); assert.deepEqual(printed, [odd, name]);
      printed.length = 0; for (const e of ['This browser has no room for it', new Error('HTTP 503'), new TypeError('Failed to fetch'), new TypeError('NetworkError when attempting to fetch resource.'), new TypeError('Load failed'), new DOMException('Aborted', 'AbortError'), new DOMException('signal timed out', 'TimeoutError'), null]) draw(e, LEAD);
      assert.deepEqual(printed, []); assert.equal(box.textContent, LEAD + 'Error');
    });
  } finally { console.error = was; }
});

test('what a page waits for is said once it takes a moment, and that it is there; one of many, and nothing of a page left or a failure', () => {
  const route = h('div.route'), a = h('div'), b = h('div'), pass = (ms) => { for (let t = 0; t < ms; t += 50) mock.timers.tick(50); }; U.append(route, [a, b]);
  const wait = () => { U.replace(a, UI.loading('Loading trades…')); U.replace(b, UI.loading('Loading markets…')); };
  shown(route, () => {
    wait(); pass(700); assert.equal(said(), '', 'not yet'); U.replace(a, 'trades'); U.replace(b, 'markets'); pass(2000); assert.equal(said(), '', 'a quick answer: nothing to say');
    wait(); pass(900); assert.equal(said(), 'Loading trades…'); U.replace(a, 'trades'); pass(500); assert.equal(said(), 'Loaded', 'the one said is there'); U.replace(b, 'markets'); pass(12000); assert.equal(said(), '', '(the words are taken away once they are said)');
    wait(); pass(900); U.replace(b, 'markets'); U.replace(a, UI.error('HTTP 503')); pass(500); assert.notEqual(said(), 'Loaded', 'a failure speaks for itself'); pass(12000);
    wait(); pass(900); U.replace(a, UI.loading('Reading the snapshot instead…')); U.replace(b, 'markets'); pass(500); assert.notEqual(said(), 'Loaded', 'another wait took its place'); pass(800); assert.equal(said(), 'Reading the snapshot instead…'); pass(12000);
  });
  shown(route, () => { wait(); pass(900); route.remove(); pass(500); assert.notEqual(said(), 'Loaded', 'the page was left'); }); pass(12000);
});

test('a bar of tabs is one stop for the Tab key: arrows, Home and End move along it, Enter opens, and what is chosen and where it shows is told', () => {
  const panel = h('div'), picked = [], bar = UI.tabs({ items: [['a', 'Overview'], null, ['b', 'Orders', h('span.tab-n', '3')], ['c', 'Fills']], value: 'a', onPick: (v) => picked.push(v), label: 'Account tables', panel });
  const t = bar.querySelectorAll('[role="tab"]'), stops = () => t.map((x) => x.tabIndex).join(' '), chosen = () => t.map((x) => x.getAttribute('aria-selected')).join(' '), key = (k, o) => fire(document.activeElement, 'keydown', Object.assign({ key: k }, o));
  shown(h('div', bar, panel), () => {
    assert.equal(bar.getAttribute('role'), 'tablist'); assert.equal(bar.getAttribute('aria-label'), 'Account tables'); assert.equal(bar.querySelectorAll('.tab-sep').length, 1); assert.deepEqual([stops(), chosen()], ['0 -1 -1', 'true false false']);
    assert.equal(panel.getAttribute('role'), 'tabpanel'); assert.equal(t[1].getAttribute('aria-controls'), panel.id); assert.equal(panel.getAttribute('aria-labelledby'), t[0].id);
    t[0].focus(); assert.ok(key('ArrowRight').defaultPrevented); assert.equal(document.activeElement, t[1]); assert.deepEqual([stops(), chosen(), picked.length], ['-1 0 -1', 'true false false', 0], 'passing one opens nothing');
    key('End'); assert.equal(document.activeElement, t[2]); key('ArrowRight'); assert.equal(document.activeElement, t[0], 'round'); key('ArrowLeft'); assert.equal(document.activeElement, t[2]); key('Home'); assert.equal(document.activeElement, t[0]);
    key('ArrowRight'); assert.ok(!key('ArrowLeft', { altKey: true }).defaultPrevented, 'Alt and an arrow go back a page'); assert.equal(document.activeElement, t[1]);
    fire(t[1], 'focusout', { relatedTarget: document.body }); assert.equal(stops(), '0 -1 -1', 'left without opening: Tab comes back to the chosen one');
    t[1].click(); assert.deepEqual(picked, ['b']); assert.deepEqual([stops(), chosen()], ['-1 0 -1', 'false true false']); assert.ok(t[1].classList.contains('on')); assert.equal(panel.getAttribute('aria-labelledby'), t[1].id);
    bar.set('c'); assert.equal(chosen(), 'false false true', 'set from outside'); assert.deepEqual(picked, ['b']);
  });
});

test('a row that opens says so and opens with Enter; a column without a heading has a name to hear, and a picker says what is chosen', () => {
  const opened = [], col = (o) => Object.assign({ key: 'v', label: 'Value' }, o), rows = [{ v: 1 }, { v: 2 }];
  shown(UI.table({ cols: [col(), { key: 'x', label: '', name: 'Transaction', render: () => 'tx' }, { key: 'b', label: '', render: () => h('button', 'Remove') }], rows, onRow: (r) => opened.push(r.v), canRow: (r) => r.v === 1 }), (t) => {
    const [one, two] = t.querySelectorAll('tbody tr'), hint = document.querySelector('#' + one.getAttribute('aria-describedby'));
    assert.equal(hint.textContent, 'Enter opens it'); assert.equal(hint.hidden, true); fire(one, 'keydown', { key: 'Enter' }); fire(one.querySelector('button'), 'keydown', { key: 'Enter' }); one.querySelector('button').click(); assert.deepEqual(opened, [1], 'a button in it keeps its own key');
    assert.equal(two.getAttribute('aria-describedby'), null); assert.ok(!(two.tabIndex >= 0), 'a row that opens nothing is no stop');
    assert.deepEqual(t.querySelectorAll('th').map((x) => x.textContent), ['Value', 'Transaction', 'Actions']); assert.equal(t.querySelectorAll('th .sr-only').length, 2, 'not shown');
  });
  const row = UI.opens(h('div.it', { title: 'Open the account' }), () => {}); assert.equal(row.getAttribute('aria-describedby'), null, 'its own words, where it has them'); assert.equal(row.tabIndex, 0);
  const pick = UI.pick({ options: [{ v: 'eur', label: 'Euro' }, { v: 'usd', label: 'US dollar' }], value: 'eur', onChange() {}, label: 'Report in' }).querySelector('button'); assert.equal(pick.getAttribute('aria-label'), 'Report in: Euro');
});

test('a box that scrolls with nothing in it to Tab to is a stop of its own, named by its card or its tab; not when it fits or holds a link', () => {
  const style = globalThis.getComputedStyle; globalThis.getComputedStyle = () => ({ overflowX: 'auto', overflowY: 'auto', getPropertyValue: () => '' });
  const box = (kid, tall = 500) => Object.assign(h('div.feed', kid), { scrollHeight: tall, clientHeight: 200, scrollWidth: 300, clientWidth: 300 }), is = (el) => [el.getAttribute('tabindex'), el.getAttribute('role'), el.getAttribute('aria-label'), el.getAttribute('aria-labelledby')];
  const fills = box('a fill'), links = box(h('a', { href: '#/x' }, 'x')), fits = box('a fill', 200), tabbed = box('an order');
  try {
    shown(h('div', h('div.card', h('h2', 'Fills'), fills, links, fits), h('div.card', h('div#p', { role: 'tabpanel', 'aria-labelledby': 't1' }, tabbed))), () => {
      UI.scrollStops(); assert.deepEqual(is(fills), ['0', 'region', 'Fills', null]); for (const x of [links, fits]) assert.deepEqual(is(x), [null, null, null, null]); assert.deepEqual(is(tabbed), ['0', 'region', null, 't1']);
      fills.focus(); fills.appendChild(h('a', { href: '#/x' }, 'x')); UI.scrollStops(); assert.equal(is(fills)[0], '0', 'not taken from under the focus'); fills.blur(); UI.scrollStops(); assert.deepEqual(is(fills), [null, null, null, null]);
    });
  } finally { globalThis.getComputedStyle = style; }
});

test('someone who asked their system for less motion gets none: the style sheet stops it, and a jump down the page is one', () => {
  const at = css.indexOf('@media (prefers-reduced-motion: reduce)'); assert.ok(at > 0); assert.match(css.slice(at, at + 260), /\*, \*::before, \*::after \{ animation: none !important; transition: none !important; scroll-behavior: auto !important; \}/);
  const was = globalThis.matchMedia, went = [], el = { scrollIntoView: (o) => went.push(o.behavior) };
  try { U.scrollTo(el); globalThis.matchMedia = (q) => ({ matches: /reduced-motion: reduce/.test(q) }); U.scrollTo(el); } finally { globalThis.matchMedia = was; } assert.deepEqual(went, ['smooth', 'auto']);
  for (const f of ['pages/copytrade', 'pages/dashboard', 'markets', 'pages/market']) assert.doesNotMatch(readFileSync(new URL(`../js/${f}.js`, import.meta.url), 'utf8'), /behavior: 'smooth'/, f);
});

test('what the keyboard reaches on a phone, or on a wide screen at 200 %, stops above the bottom bar with its ring, not under it', () => {
  const ph = css.slice(css.indexOf('@media screen and (max-width: 720px)')), bar = /\.rail \{ position: fixed;[^}]*?bottom: 0; height: (\d+)px/.exec(ph), room = /\.main \{[^}]*scroll-padding-bottom: (\d+)px/.exec(ph);
  assert.ok(bar && room); assert.ok(Number(room[1]) >= Number(bar[1]) + 4, room[1] + ' over a bar of ' + bar[1]);
});

test('a dialog\'s cross, larger for a thumb on a phone, stands in line with the title\'s first words and makes the head no higher', () => {
  const ph = css.slice(css.indexOf('@media screen and (max-width: 720px)')), num = (re, s) => Number(re.exec(s)[1]), words = num(/\.modal-head h2 \{ font-size: (\d+)px/, css) * num(/\.modal-head h2 \{[^}]*line-height: ([\d.]+)/, css);
  const cross = num(/\.btn\.sm \{ min-height: (\d+)px/, ph), m = /\.modal-head > \.btn \{ margin: -(\d+)px -\d+px -(\d+)px 0/.exec(ph) || [0, 0, 0];
  assert.ok(Math.abs(cross / 2 - m[1] - words / 2) < 1.5, 'its middle is ' + (cross / 2 - m[1]) + ', that of the words ' + words / 2); assert.ok(cross - m[1] - m[2] <= words + 1, 'no higher than the words');
  assert.doesNotMatch(ph, /\.modal-head \.btn \{/, 'the buttons in a leader\'s title keep their place');
});

test('with the text of a phone twice as large a heading takes a second line and a tax page\'s time zone gives way: neither is cut nor widens the page', () => {
  const all = css.slice(0, css.indexOf('@media screen and (max-width: 720px)')), ph = css.slice(css.indexOf('@media screen and (max-width: 720px)'));
  assert.match(all, /\.card-head \{ display: flex; align-items: center; flex-wrap: wrap;/); assert.match(ph, /\n  \.card-head h2 \{ white-space: normal; \}/);
  assert.match(all, /\.pick-val \{ overflow: hidden; text-overflow: ellipsis;/); assert.match(ph, /\n  \.row\.wrap > :has\(> \.pick\), \.row > \.pick \{ min-width: 0; max-width: 100%; \}/);
});

test('small and pale words read at least 4.5 to 1 on what they stand on, the figures on a chart\'s axes among them', () => {
  const v = Object.fromEntries([...css.slice(0, css.indexOf('color-scheme')).matchAll(/(--[\w-]+): (#[0-9a-f]{6}|rgba\([^)]*\));/g)].map((m) => [m[1], m[2]]));
  const rgb = (c) => (c[0] === '#' ? [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)) : c.match(/[\d.]+/g).map(Number)), over = (top, ground) => { const [r, g, b, a = 1] = rgb(top), u = rgb(ground); return [r, g, b].map((x, i) => x * a + u[i] * (1 - a)); };
  const lum = (c) => { const [r, g, b] = c.map((x) => (x / 255 <= 0.03928 ? x / 255 / 12.92 : ((x / 255 + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; }, ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  for (const ground of ['--bg-0', '--bg-1', '--bg-2', '--bg-3', '--bg-4', '--bg-5']) assert.ok(ratio(rgb(v['--text-3']), rgb(v[ground])) >= 4.5, 'the pale text on ' + ground);
  for (const [ink, dim] of [['--green', '--green-dim'], ['--red-ink', '--red-dim'], ['--amber', '--amber-dim'], ['--accent', '--accent-dim']]) assert.ok(ratio(rgb(v[ink]), over(v[dim], v['--bg-2'])) >= 4.5, 'a chip in ' + ink);
  assert.match(css, /::placeholder \{ color: var\(--text-3\); opacity: 1; \}/); assert.match(css, /\.chip\.red \{[^}]*color: var\(--red-ink\)/); assert.match(css, /\.score\.red \{[^}]*color: var\(--red-ink\)/);
  // charts: --text-3, and where the sheet cannot be read the same colour
  assert.equal(axis, v['--text-3']); assert.equal(C.colors().text, v['--text-3']);
});

test('the focus is seen everywhere: whatever takes the ring away gives another sign', () => {
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => [m[1].trim(), m[2]]), all = rules.map((r) => r[0]).join(', ');
  assert.match(rules.find((r) => r[0] === ':focus-visible')[1], /outline: 2px solid var\(--accent\)/);
  const bare = rules.filter(([, d]) => /outline: (none|0)\b/.test(d)).flatMap(([s]) => s.split(/,\s*/)).filter((s) => !/:focus|:hover|\.on$/.test(s));
  assert.ok(bare.length >= 4); for (const s of bare) { const last = s.split(' ').pop(); assert.ok(all.includes(s + ':focus') || all.includes(s.slice(0, -last.length - 1) + `:has(${last}:focus-visible)`), s + ' shows no focus'); }
  // inside what clips it: a ring drawn around these was cut to a sliver
  const inset = rules.filter(([, d]) => /outline-offset: -2px/.test(d)).map((r) => r[0]).join(', '); for (const s of ['tr.clickable', '.tabs button', '.seg button', '.feed .it', '.acct-head .btn', '.toggle-head']) assert.ok(inset.includes(s + ':focus-visible'), s);
});
