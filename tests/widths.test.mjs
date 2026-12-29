// What has to agree about a window's width: the leaderboard's filters, which the stylesheet folds and the script moves, and
// the bar of tabs, which shows the open one wherever it stands. How wide the tables are was measured in a browser: from
// 1280 px on none is wider than its card (the Tax center's list of all transactions from 1440 px on; the Dashboard's
// thirteen columns of market specs scroll), and none is shown as phone rows.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { page } from './_dom.mjs';
import { load } from './_load.mjs';

const read = (f) => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const tab = page(), doc = tab.document;
// what a cell's words and icons take as drawn (el.drawn), and who watches which element for its size
doc.createRange = () => ({ selectNodeContents(el) { this.el = el; }, getBoundingClientRect() { return { width: this.el.drawn || 0 }; } });
const sized = new Map(); globalThis.ResizeObserver = class { constructor(fn) { this.fn = fn; } observe(el) { sized.set(el, this.fn); } unobserve() {} disconnect() {} };
const changed = []; globalThis.MutationObserver = class { constructor(fn) { changed.push(fn); } observe() {} disconnect() {} };
const MD = load(['js/util.js', 'js/ui.js']), h = MD.util.h, UI = MD.ui;

test('tiles stand in even rows as soon as they are on the page, not a moment later: everything under them jumped', () => {
  const w0 = globalThis.innerWidth, tiles = h('div.stats', [1, 2, 3, 4, 5, 6, 7, 8].map((i) => h('div.stat', String(i)))); Object.assign(tiles, { clientWidth: 1170 }); globalThis.innerWidth = 1440;
  try { doc.body.appendChild(tiles); for (const fn of changed) fn([{ type: 'childList', target: doc.body, addedNodes: [tiles] }]); assert.equal(tiles.style.gridTemplateColumns, 'repeat(4, minmax(0, 1fr))', 'four and four, not seven and one'); } finally { globalThis.innerWidth = w0; tiles.remove(); }
});

test('the leaderboard\'s filters are folded by the stylesheet and moved by the script at the same width', () => {
  const css = /@media \(max-width: (\d+)px\) \{\s*\.lb \{ grid-template-columns: minmax\(0, 1fr\); \}/.exec(read('css/app.css')), js = /const narrow = window\.matchMedia\('\(max-width: (\d+)px\)'\)/.exec(read('js/pages/leaderboard.js'));
  assert.ok(css && js, 'both rules are there'); assert.equal(js[1], css[1]);
  assert.ok(Number(css[1]) >= 1663, 'beside the filters the eleven columns need a window of 1663 px');
});

test('the open tab of a bar that scrolls is brought into sight, and the reader\'s own scrolling is left alone', () => {
  // five tabs of 100 px in a bar of 300: what lies where follows from how far the bar is scrolled
  const bar = h('nav.tabs', [0, 1, 2, 3, 4].map((i) => h('a', { href: '#/' + i }, 'Tab ' + i))), tabs = bar.children, at = (el, left, width) => { el.getBoundingClientRect = () => ({ left: left(), right: left() + width, width }); };
  Object.assign(bar, { clientWidth: 300, scrollWidth: 500, scrollLeft: 0 }); at(bar, () => 40, 300); tabs.forEach((t, i) => at(t, () => 40 + i * 100 - bar.scrollLeft, 100));
  const open = (i) => { tabs.forEach((t, j) => t.classList.toggle('on', i === j)); UI.fitTabs(); return bar.scrollLeft; };
  doc.body.appendChild(bar);
  assert.equal(open(1), 0, 'in sight: nothing moves'); assert.equal(open(3), 200, 'in the middle of the bar');
  bar.scrollLeft = 0; UI.fitTabs(); assert.equal(bar.scrollLeft, 0, 'the reader scrolled back: the same tab does not pull the bar again');
  assert.equal(open(2), 100, 'under the fade at the edge: out of sight as well'); assert.equal(bar.classList.contains('fits'), false);
  bar.scrollLeft = 200; UI.fitTabs(); assert.equal(bar.classList.contains('fits'), true, 'at its end: no fade');
});

test('cards on a phone whose reader has enlarged the text: once a title or its figure is wider than its place, both take a line of their own', async () => {
  const w0 = globalThis.innerWidth, wrap = h('div.tbl-wrap.ph', h('table.tbl', h('tr', h('td.ph-title', '0x1234…5678'), h('td.ph-aside', '+$51,187.54'), h('td', 'more')))); doc.body.appendChild(wrap);
  const [title, figure, other] = wrap.querySelectorAll('td'), big = () => { UI.fitTabs(); return wrap.classList.contains('big'); }; for (const c of [title, figure, other]) Object.assign(c, { clientWidth: 100, scrollWidth: 100, drawn: 100, getBoundingClientRect: () => ({ width: 100 }) });
  try {
    globalThis.innerWidth = 390; other.scrollWidth = other.drawn = 300; assert.equal(big(), false, 'the other cells wrap');
    title.scrollWidth = 108; assert.equal(big(), false, 'the area for a thumb around the copy button is no word: every row of the Leaderboard has it at 360 px');
    figure.scrollWidth = figure.drawn = 141; globalThis.innerWidth = 1366; assert.equal(big(), false, 'a wide window has no cards'); globalThis.innerWidth = 390;
    // enlarged while the page is open: nothing is added and the window keeps its size, only the table grows
    assert.ok(sized.has(wrap)); sized.get(wrap)(); await new Promise((r) => setTimeout(r, 80)); assert.equal(wrap.classList.contains('big'), true);
  } finally { globalThis.innerWidth = w0; wrap.remove(); }
  const css = read('css/app.css'); assert.match(css, /\.tbl-wrap\.ph table\.tbl td\.ph-title \.chip \{ white-space: normal; \}/, 'a tag wider than its place ("Meridian liquidator account") breaks instead of switching the whole table');
  assert.match(css, /\.tbl-wrap\.ph\.big table\.tbl td\.ph-title, \.tbl-wrap\.ph\.big table\.tbl td\.ph-aside \{ grid-column: 1 \/ -1;/);
});

test('two cards side by side on a laptop: the tables that fit half a window are tables there, not phone rows', () => {
  const css = read('css/app.css'), cols = [1, 2, 3, 4, 5].map((i) => ({ key: 'k' + i, label: 'K' + i, render: () => String(i) })), cls = (phone) => UI.table({ cols, rows: [{}], phone }).className.trim();
  assert.equal(cls(undefined), 'tbl-wrap ph'); assert.equal(cls({ half: true }), 'tbl-wrap ph half'); assert.equal(cls({ half: 'slim' }), 'tbl-wrap ph half slim'); assert.match(css, /@media screen and \(min-width: 1120px\) \{ \.tbl-wrap\.ph\.half\.slim \{ container-name: none; \} \}/); assert.equal(cls(false), 'tbl-wrap');
  const from = /@media screen and \(min-width: (\d+)px\) \{ \.tbl-wrap\.ph\.half \{ container-name: none; \} \}/.exec(css); assert.ok(from, 'the phone rows ask for a container of the name tblph'); assert.ok(Number(from[1]) >= 1260 && Number(from[1]) <= 1280, 'from 1260 px on each half has the 479 px they need');
  // the Dashboard's liquidations need 624 px: beside the live trades where the window has them, under both cards below that, with no width between the two rules
  const beside = /@media \(min-width: (\d+)px\) \{ \.grid\.cols-2\.feeds \{ grid-template-columns: minmax\(0, 1fr\) minmax\(624px, 1fr\); \} \}/.exec(css), under = /@media screen and \(min-width: (\d+)px\) and \(max-width: (\d+)px\) \{\s*\.grid\.cols-2\.feeds > \.stack \{ display: contents; \}\s*\.grid\.cols-2\.feeds > \.stack > \.card:first-child \{ grid-column: 1 \/ -1; order: 1; \}\s*\}/.exec(css);
  assert.ok(beside && under); assert.equal(Number(under[2]) + 1, Number(beside[1])); assert.match(css, new RegExp('@media \\(max-width: ' + (Number(under[1]) - 1) + 'px\\) \\{[^@]*\\.grid\\.cols-2, \\.grid\\.cols-2\\.wl \\{ grid-template-columns: minmax\\(0, 1fr\\); \\}'), 'narrower: one column');
  // the pages say it of their pairs, and which cells may take a second line where a table of the whole width was cut at 1280 px
  const src = (f) => read('js/pages/' + f + '.js'); for (const [f, n] of [['home', 1], ['dashboard', 1], ['market', 1], ['predict', 6], ['copysim', 1]]) assert.ok(src(f).split(/half: (?:true|'slim')/).length > n, f);
  for (const [f, label] of [['dashboard', 'Bid / Ask'], ['dashboard', 'Status'], ['copytrade', 'Copier keeps'], ['predict', 'Active'], ['predict', 'Bettor ROI'], ['predict', 'Top category'], ['predict', 'Category'], ['account', 'Closed PnL'], ['account', 'Unrealized PnL'], ['account', 'TP / SL'], ['account', 'Liq. price'], ['copysim', 'Opened \\(UTC\\)'], ['status', 'Deposits'], ['status', 'Withdrawals']]) assert.match(src(f), new RegExp(`label: '${label}',( num: true,)? cls: 'cell-tight'`), f + ': ' + label);
  assert.match(src('copytrade'), /h\('span\.row\.row-tight', [^\n]*h\('span\.score'/);   // (the verdict under its number: lower than the two buttons one above the other)
  assert.match(src('predict'), /h\('div\.row\.row-tight', [^\n]*makerName\(r\.address\)/);
  // only where the table's own box is narrow: with room for one line every row of Copy trading took two (80 px instead of
  // 49, at 1366 to 1728 px). Beside the scroll bar a window of 1366 px leaves 1,083 px (one line, closer columns), one of 1280 px 997
  const tight = /@container tblph \(min-width: 561px\) and \(max-width: (\d+)px\) \{ \.res-cell \{ min-width: (\d+)px; \} table\.tbl td\.cell-tight \{ white-space: normal; \} \.row\.row-tight \{ flex-wrap: wrap; \} \}/.exec(css); assert.ok(tight); assert.ok(Number(tight[1]) >= 1014 && Number(tight[1]) < 1083, tight[1]); assert.ok(Number(tight[2]) <= 130);
  const close = /@container tblph \(min-width: 900px\) and \(max-width: (\d+)px\) \{([\s\S]*?)\n\}/.exec(css); assert.ok(close); assert.ok(Number(close[1]) >= 1083 && Number(close[1]) < 1100, close[1]); for (const side of ['left', 'right']) assert.match(close[2], new RegExp(`\\.mkt-body table\\.tbl td:not\\(:(first|last)-child\\) \\{ padding-${side}: 5px; \\}`));
  assert.equal(css.split('cell-tight').length - 1, 2); assert.match(css, /\(max-width: 1420px\) \{ \.half table\.tbl td\.cell-tight \{/); assert.equal(css.split('row-tight').length - 1, 1);
});

test('what stays on one line stays inside its card: a trade on a tablet held sideways, "Read again" beside it, a closed market at 1280 px', () => {
  const css = read('css/app.css'), least = /@media screen and \(min-width: 981px\) and \(max-width: 1359px\) \{ \.grid\.cols-2\.feeds \{ grid-template-columns: minmax\((\d+)px, 1fr\) minmax\(0, 1fr\); \} \}/.exec(css);
  assert.ok(least && Number(least[1]) >= 430 + 10 + 2, 'the line of a trade, the scroll bar of its list, the card\'s borders');
  assert.match(css, /\.scan-now \{ display: inline-block; min-width: min\(34ch, 100%\); \}/);
  const two = /@container tblph \(min-width: (\d+)px\) and \(max-width: (\d+)px\) \{ td \.closure \{ [^}]*white-space: normal; \} \}/.exec(css); assert.ok(two && Number(two[1]) <= 1004 && Number(two[2]) === 1023, 'on one line the Markets take 1024 px, their card has 1004');
});

test('a table kept as one beside another card lists its rows after all where it does not fit: enlarged text, larger amounts', async () => {
  const w0 = globalThis.innerWidth, wrap = h('div.tbl-wrap.ph.half', h('table.tbl', h('tr', h('td', 'x')))); doc.body.appendChild(wrap); globalThis.innerWidth = 1280;
  try {
    Object.assign(wrap, { clientWidth: 488, scrollWidth: 488 }); UI.fitTabs(); assert.equal(wrap.classList.contains('half'), true, 'it fits');
    wrap.scrollWidth = 503; assert.ok(sized.has(wrap), 'enlarged on the open page: only its size tells'); sized.get(wrap)(); await new Promise((r) => setTimeout(r, 80)); assert.equal(wrap.classList.contains('half'), false); assert.equal(wrap.classList.contains('ph'), true);
  } finally { globalThis.innerWidth = w0; wrap.remove(); }
});

test('css/app.css: a bar of tabs fades at every width, paper gets whole figures and full pages, high contrast marks what is chosen', () => {
  const css = read('css/app.css'), print = css.slice(css.indexOf('@media print {')).split('\n}\n')[0], high = css.slice(css.indexOf('@media (forced-colors: active) {')).split('\n}\n')[0];
  assert.match(css, /^\.tabs \{ -webkit-mask-image: linear-gradient/m, 'outside every media query'); assert.match(css, /^\.tabs\.fits \{ -webkit-mask-image: none;/m);
  assert.match(print, /\n {2}\.stats \{ grid-template-columns: repeat\(4, minmax\(0, 1fr\)\) !important; \}/, 'js/ui.js writes the columns on the element'); assert.match(print, /\.card \{ break-inside: auto;/); assert.match(print, /tr, \.stat, \.card-head \{ break-inside: avoid; \}/); assert.match(print, /\.tabs \{ -webkit-mask-image: none;/);
  for (const what of ['.tabs .on', '.seg .on', '.rail a.nav.active']) assert.ok(high.includes(what), what); assert.match(high, /outline: 2px solid Highlight/);
});

test('every colour a text can have is dark enough to read on paper: the tax report is made to be printed', () => {
  const css = read('css/app.css'), of = (t) => Object.fromEntries([...t.matchAll(/(--[\w-]+): (#[0-9a-f]+)/g)].map((m) => [m[1], m[2]])), screen = of(/:root \{([^}]*)\}/.exec(css)[1]), paper = of(/@media print \{\s*:root \{([^}]*)\}/.exec(css)[1]);
  const light = (hex) => { const x = hex.length === 4 ? [...hex.slice(1)].map((c) => c + c) : hex.slice(1).match(/../g); return [0.2126, 0.7152, 0.0722].reduce((s, k, i) => { const v = parseInt(x[i], 16) / 255; return s + k * (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); }, 0); };
  // (--bg-1 is the text on a filled button, and no button is printed)
  const texts = [...new Set([...css.matchAll(/(?<![-\w])color: var\((--[\w-]+)\)/g)].map((m) => m[1]))].filter((t) => t !== '--bg-1' && (paper[t] || screen[t])), pale = texts.filter((t) => 1.05 / (light(paper[t] || screen[t]) + 0.05) < 4.5);
  assert.ok(texts.length >= 12, texts.join()); assert.deepEqual(pale, []);
});

test('the account\'s figures stand whole on a tablet: a row of its card has no more pairs than the narrowest card has room for', () => {
  const m = /@container \(min-width: (\d+)px\) \{\s*\.state-card \.kv \{ grid-template-columns: repeat\((\d), max-content minmax\(0, 1fr\)\); column-gap: (\d+)px; \}\s*\.state-card \.kv \.v \{ padding-right: (\d+)px; \}\s*\.state-card \.kv \.v:nth-of-type\((\d+)n\)/.exec(read('css/app.css')); assert.ok(m, 'the rule is there');
  const [width, pairs, gap, pad, last] = m.slice(1).map(Number); assert.equal(last, 2 * pairs, 'the last figure of a row ends at the card\'s edge');
  // measured in Chrome: "Stop orders (TP/SL)" takes 115 px, "$1,759,074.73" 101 px, "-$900.00 (-5.6%)" 115 px
  assert.ok((width - (2 * pairs - 1) * gap) / pairs - 115 - pad >= 115, 'a row of ' + pairs + ' pairs in ' + width + ' px cuts "-$900.00 (-5.6%)"');
});
