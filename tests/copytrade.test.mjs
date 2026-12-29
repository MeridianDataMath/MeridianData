// Copy trading's list of leaders (js/pages/copytrade.js) on a stand-in page: what stands beside a label, what the share a
// copier keeps says about itself, and what the breakdown of a leader adds.
process.env.TZ = 'UTC';
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { page } from './_dom.mjs';
import { load } from './_load.mjs';

const NOW = Date.UTC(2026, 11, 24, 12), D = 86400000, tab = page();
mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: NOW });
const MD = load(['js/util.js', 'js/api.js', 'js/analytics.js', 'js/charts.js', 'js/ui.js', 'js/router.js', 'js/home-summary.js', 'js/pages/leaderboard.js', 'js/copy/alerts.js', 'js/pages/copytrade.js', 'js/app.js']);
const AN = MD.analytics; console.warn = () => {}; MD.need = () => new Promise(() => {});
let file = null; globalThis.fetch = async (url) => ({ ok: !!file && /leaderboard\.json/.test(url), status: 200, headers: { get: () => 'application/json' }, json: async () => file, text: async () => JSON.stringify(file) });
const settle = async () => { for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r)); };

// a leader Copyable on every count, with what a test changes in its profile and its row
let ids = 0;
const leader = (copy = {}, more = {}) => { const i = String(++ids).padStart(2, '0'), all = { pnl: 9000, volume: 1e6, roi: 60, twr: 60, sharpe: null, ddPct: 5, closed: 30, winRate: 60 }; return Object.assign({ sid: 'sid-' + i, account: '0x' + i.repeat(20), createdAt: NOW - 90 * D, equity: 20000, balance: 20000, upnl: 0, notional: 0, openCount: 0, volumeAll: 1e6, basis: 'net', owed: 0, stats: { all, '30d': all, '7d': all, '24h': all }, winRate: 60, positionsCount: 30, closedCount: 30, liquidated: 0, style: 'Swing', inactive: false,
  copy: Object.assign({ closed: 30, open: 1, closed30: 10, liq: 0, adl: 0, holdMed: 2 * D, hold: { scalp: 0, intra: 5, swing: 20, long: 5 }, notMed: 3000, notP90: 6000, lev: 1, markets: [{ t: 'BTC-USD', n: 30, share: 100 }], nMarkets: 1, grossTrimBps: 62, nTrim: 30, netTrimBps: 60, netMeanBps: 55, seBps: 10, tStat: 5.5, worst: { bps: -80, t: 'BTC-USD', at: NOW - 9 * D }, grossMedBps: 50, feesBps: 6, posFeeBps: 0, fundPosBps: 0, top: 12, weeksActive: 12, weeksPos: 9, lastAt: NOW - 3600000, firstAt: NOW - 90 * D, tenureD: 90, perWeek: 2.3, copySize: 2000, slipBps: 1, slipOwnBps: 1, depthOk: 100, feeBps: 3, drift1: 0.5, drift5: 1, driftN: 60 }, copy) }, more); };
/** the page over these rows */
const visit = async (rows, extra = {}) => {
  file = { builtAt: NOW - 600000, rows, accounts: rows.length, ...extra }; MD.api.clearCache(''); const root = tab.document.createElement('div'), left = new AbortController(); tab.document.body.appendChild(root);
  await MD.router.pages.leaderboard.loadRemote(true); await MD.router.pages.copytrade.mount(root, { path: '/copytrade', params: {} }, { signal: left.signal, onCleanup() {} }); await settle();
  const row = (r) => root.querySelectorAll('tbody tr').find((tr) => tr.textContent.includes(MD.util.shortAddr(r.account)));
  /** what a leader's breakdown says: its words, and those of the row with this text */
  const open = async (r) => { row(r).click(); await settle(); const box = tab.document.body.querySelectorAll('.modal-bg').pop(), text = box.textContent, lines = box.querySelectorAll('tr').map((x) => x.textContent); box.querySelector('[aria-label="Close"]').click(); return { text, line: (s) => lines.find((x) => x.includes(s)) }; };
  return { root, text: () => root.textContent, score: (r) => row(r).children[2], keeps: (r) => row(r).children[3], open, close() { left.abort(); root.remove(); } };
};
const notes = (cell) => cell.querySelectorAll('.caution').map((x) => x.textContent), tip = (el) => el.getAttribute('title');
/** the tooltip a cell's text stands under */
const tipOf = (cell) => tip(cell.querySelectorAll('[title]')[0]);

test('a label that rests on few positions, on what chance can give, or on an account gone quiet says so beside it', async () => {
  const sure = leader(), luck = leader({ netMeanBps: 47, seBps: 40, tStat: 1.2 }), few = leader({ closed: 7, nTrim: 7 }), quiet = leader({ open: 0, lastAt: NOW - 20.7 * D }), soon = leader({ open: 0, lastAt: NOW - 13.7 * D }), losing = leader({ tStat: 0.4, open: 0, lastAt: NOW - 40 * D }); losing.stats.all.pnl = -50;
  const p = await visit([sure, luck, few, quiet, soon, losing]);
  assert.deepEqual(notes(p.score(sure)), []); assert.deepEqual(notes(p.score(soon)), [], 'whole days, as the limit and the "13d ago" of the row count them'); assert.deepEqual(notes(p.score(luck)), ['could be luck']); assert.deepEqual(notes(p.score(few)), ['7 closed']); assert.deepEqual(notes(p.score(quiet)), ['quiet 20 days']);
  assert.deepEqual(notes(p.score(losing)), [], 'a label that warns already needs no doubt beside it');
  assert.match(p.score(sure).textContent, /Copyable$/); assert.match(p.score(luck).textContent, /Copyable/, 'the label stays: it is the doubt that is said'); assert.match(p.score(quiet).textContent, /^59Copy with care/);
  const why = tip(p.score(luck).querySelector('.caution')).split('\n'); assert.match(why[0], /not clearly above zero: that takes a t of 2 or more/); assert.match(why[1], /^The plain average is \+0\.47%, give or take 0\.80% \(t = 1\.2\): chance alone can give that\.$/); assert.match(why[2], /^Worst position: -0\.80%, BTC-USD, Dec 15, 2026\.$/);
  p.close();
});

test('the share a copier keeps is green only over a result clear of chance, and its tooltip has the plain average, its range and the worst position', async () => {
  const sure = leader(), luck = leader({ tStat: 1.9, seBps: 29 }), blown = leader({ netTrimBps: 100, netMeanBps: -86.4, seBps: 186.4, tStat: -0.5, nTrim: 22, closed: 22, worst: { bps: -4000, t: 'HYPE-USD', at: NOW - 22 * D } }), old = leader(); for (const k of ['netMeanBps', 'seBps', 'worst']) delete old.copy[k];
  const p = await visit([sure, luck, blown, old]), green = (r) => !!p.keeps(r).querySelector('.pos');
  assert.match(p.keeps(sure).textContent, /^9\d%/); assert.equal(green(sure), true); assert.match(p.keeps(luck).textContent, /^9\d%/); assert.equal(green(luck), false);
  const lines = tipOf(p.keeps(sure)).split('\n'); assert.match(lines[0], /^Per closed position, on average over 30: the leader makes \+0\.55% after its fees and funding\.$/); assert.match(lines[1], /^A copier's costs take 0\.03% \(extra fees 0\.0 bps, slippage 2\.0 bps, a minute's delay 1\.0 bps, in and out\), leaving \+0\.52%\.$/);
  assert.equal(lines[2], 'The plain average is +0.55%, give or take 0.20% (t = 5.5).'); assert.equal(lines[3], 'Worst position: -0.80%, BTC-USD, Dec 15, 2026.');
  // what was hidden: "keeps 94 % of +1.00 %"
  assert.match(p.keeps(blown).textContent, /^no edge/); assert.match(p.keeps(blown).textContent, /-0\.86%/); assert.match(tipOf(p.keeps(blown)), /lose 0\.86% each on average after fees and funding \(22 of them\)[^]*give or take 3\.73% \(t = -0\.5\): chance alone can give that\.\nWorst position: -40\.00%, HYPE-USD, Dec 2, 2026\./);
  const sunk = leader({ netTrimBps: -300, netMeanBps: -320, seBps: 90, tStat: -3.6 }), s = await visit([sunk]); assert.match(tipOf(s.keeps(sunk)), /-3\.20%, give or take 1\.80% \(t = -3\.6\)\.\n/, 'a loss this clear is no matter of chance'); s.close();
  // a jackpot cut back: the lower average counts, and the tooltip says so
  const jack = leader({ netTrimBps: 30, netMeanBps: 80, seBps: 30, tStat: 2.7 }), q = await visit([jack]); assert.match(tipOf(q.keeps(jack)), /the leader makes \+0\.30%[^]*The plain average is \+0\.80%[^]*Without the most extreme 5% on each side it is \+0\.30%: the lower one counts\./); q.close();
  assert.match(tipOf(p.keeps(old)), /the leader makes \+0\.60%/, 'a snapshot from before'); assert.doesNotMatch(tipOf(p.keeps(old)), /plain average|undefined|NaN/);
  p.close();
});

test('the breakdown says what the slippage is read from: the median of the day\'s books beside what they say now, or today\'s alone', async () => {
  const day = leader({ slipBps: 3, slipNowBps: 5.4, books: 48, slipOwnBps: 8, notMed: 9000 }), first = leader({ slipNowBps: 1, books: 1 }), old = leader(), p = await visit([day, first, old]);
  const row = async (r) => (await p.open(r)).line('Slippage for a copier');
  assert.match(await row(day), /3\.0 bps to fill \$2,000, in and out: the median of 24 h \(48 books\) · now 5\.4 bps · 8\.0 bps at their own \$9,000/); for (const r of [first, old]) assert.match(await row(r), /1\.0 bps to fill \$2,000, in and out: against today's books$/);
  p.close();
});

test('a leader\'s breakdown names the range of its average and its worst position', async () => {
  const luck = leader({ netTrimBps: 60, netMeanBps: 47, seBps: 40, tStat: 1.2 }), p = await visit([luck]);
  const { text } = await p.open(luck);
  assert.match(text, /Per position\+47\.0 bps after fees and funding/); assert.match(text, /Likely range-33\.0 bps to \+127\.0 bps · t = 1\.2, under 2: could be luck/); assert.match(text, /Worst position-80\.0 bps · BTC-USD, Dec 15, 2026/);
  assert.match(text, /the lower of two averages over 30 positions: the plain one \(\+0\.47%\) and the one with the most extreme 5% on each side \(at least one position\) cut back \(\+0\.60%\)/);
  p.close();
});
