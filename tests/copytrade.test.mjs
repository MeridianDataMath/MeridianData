// Copy trading's list of leaders (js/pages/copytrade.js) on a stand-in page: what stands beside a label, what the share a
// copier keeps says about itself, and what the breakdown of a leader adds.
process.env.TZ = 'UTC';
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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
const simLinks = (el) => el.querySelectorAll('a').map((a) => a.getAttribute('href')).filter((x) => /copytrade\/sim/.test(x));
/** the page over these rows */
const visit = async (rows, extra = {}) => {
  file = { builtAt: NOW - 600000, rows, accounts: rows.length, ...extra }; MD.api.clearCache(''); const root = tab.document.createElement('div'), left = new AbortController(); tab.document.body.appendChild(root);
  await MD.router.pages.leaderboard.loadRemote(true); await MD.router.pages.copytrade.mount(root, { path: '/copytrade', params: {} }, { signal: left.signal, onCleanup() {} }); await settle();
  const row = (r) => root.querySelectorAll('tbody tr').find((tr) => tr.textContent.includes(MD.util.shortAddr(r.account)));
  /** what a leader's breakdown says: its words, and those of the row with this text */
  const open = async (r) => { row(r).click(); await settle(); const box = tab.document.body.querySelectorAll('.modal-bg').pop(), text = box.textContent, lines = box.querySelectorAll('tr').map((x) => x.textContent), links = simLinks(box); box.querySelector('[aria-label="Close"]').click(); return { text, links, line: (s) => lines.find((x) => x.includes(s)) }; };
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

test('that no check finds every record made up by somebody with several wallets is said where the label is explained, on the page and in the glossary', async () => {
  const p = await visit([leader()]); assert.match(p.text(), /Nobody can see who is behind a wallet,[^]*cannot find all of them: a short record of a new wallet proves little/); p.close();
  const words = readFileSync(new URL('../js/app.js', import.meta.url), 'utf8'); assert.doesNotMatch(words, /never Copyable/); assert.match(words, /nobody can see who is behind a wallet/);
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

test('why nothing is left for a copier: the profit is in open positions, a minute costs what a trade makes, or all costs together do; ten closed positions are no small sample any more', async () => {
  const thin = { netTrimBps: 4, netMeanBps: 4, seBps: 1, tStat: 4 }, held = leader({ ...thin, drift1: 1 }, { upnl: 4500 }), quick = leader({ ...thin, drift1: 2 }), costs = leader({ ...thin, drift1: 1 }), nine = leader({ closed: 9, nTrim: 9 }), ten = leader({ closed: 10, nTrim: 10 }), p = await visit([held, quick, costs, nine, ten]);
  assert.deepEqual([held, quick, costs].map((r) => p.keeps(r).textContent.replace(/of\u00a0.*|\$.*/, '')), ['unrealized profit', 'too fast to copy', 'edge too thin']); assert.match(tipOf(p.keeps(held)), /^\$4,500 of its \$9,000 all-time PnL/); assert.match(tipOf(p.keeps(quick)), /^The price moves 0\.02% against a copier/);
  assert.deepEqual([nine, ten].map((r) => notes(p.score(r))), [['9 closed'], []]); p.close();
});

test('a drawdown of 0 is said, an unknown one is a dash, and a cut list of positions shows the exchange\'s count, or that there are more', async () => {
  const none = leader(), unknown = leader(), long = leader({ closed: 4998 }, { basis: 'net', posTrunc: true, positionsCount: 9034, closedCount: 9032 }), own = leader({ closed: 4998 }, { basis: 'own', posTrunc: true, positionsCount: 5000, closedCount: 4998 });
  none.stats.all.ddPct = 0; unknown.stats.all.ddPct = null; const p = await visit([none, unknown, long, own]), at = (label) => p.root.querySelectorAll('th').findIndex((x) => x.textContent.startsWith(label)), cellOf = (r, label) => p.score(r).parentNode.children[at(label)], cell = (r, label) => cellOf(r, label).textContent, ago = (r) => cellOf(r, 'Closed').querySelector('.xs').textContent;
  assert.deepEqual([none, unknown, long].map((r) => cell(r, 'Max DD')), ['0.00%', '—', '5.00%']); assert.deepEqual([none, long, own].map((r) => cell(r, 'Closed').slice(0, -ago(r).length)), ['30', '9,032', '4,998+']);
  assert.match((await p.open(none)).text, /Drawdown0\.00% · of the trading return, at hourly closes/); assert.match((await p.open(unknown)).text, /Drawdown—Activity/); assert.match((await p.open(long)).text, /Positions9,032 closed \(the newest 4,998 read\) · 1 open/); const week = (await p.open(long)).text.match(/on the exchange · ([\d,.]+) closed \/ week/); assert.equal(week[1], MD.util.fmtNum(9032 / (long.copy.tenureD / 7), 0), 'as many a week as the line above says were closed'); assert.match((await p.open(none)).text, /Positions30 closed · 1 open/); p.close();
});

test('Simulate opens the simulator with the minute\'s delay the share beside it was worked out at, and both say what their share counts', async () => {
  const l = leader(), p = await visit([l]), box = await p.open(l), to = `#/copytrade/sim?address=${l.account}&sub=${l.sid}&delay=60`;
  assert.deepEqual(simLinks(p.root), [to], 'the row\'s'); assert.deepEqual(box.links, [to], 'the breakdown\'s'); assert.match(box.text, /the same moves one minute later, at taker fees, with a \$2,000 position; every closed position counts once/);
  p.close();
});

test('the breakdown says what the slippage is read from: the median of the day\'s books beside what they say now, or today\'s alone', async () => {
  const day = leader({ slipBps: 3, slipNowBps: 5.4, books: 48, slipOwnBps: 8, notMed: 9000 }), first = leader({ slipNowBps: 1, books: 1 }), old = leader(), p = await visit([day, first, old]);
  const row = async (r) => (await p.open(r)).line('Slippage for a copier');
  assert.match(await row(day), /3\.0 bps to fill \$2,000, in and out: the median of 24 h \(48 books\) · now 5\.4 bps · 8\.0 bps at their own \$9,000/); for (const r of [first, old]) assert.match(await row(r), /1\.0 bps to fill \$2,000, in and out: against today's books$/);
  p.close();
});

const back = (d, called, traded, up, n, open, usd) => ({ d, called, traded, up, n, open, usd }), track = (...days) => ({ track: { size: 2000, days } });
test('over the list stands what the label would have been worth 30 days ago, however it turned out, and the other days behind a line', async () => {
  const said = async (...x30) => { const p = await visit([leader()], track(back(14, 9, 9, 9, 99, 0, 9999), back(30, ...x30), back(45, 8, 4, 2, 88, 0, 16))), s = p.root.querySelector('.ct-track p').textContent; p.close(); return s; };
  assert.equal(await said(5, 4, 3, 218, 8, 701), 'Of 5 leaders this page would have called Copyable 30 days ago, 4 traded on and 3 made money for a copier: +$701 over 218 positions of $2,000 (8 still open), after costs.');
  assert.equal(await said(1, 1, 0, 1, 0, -585), 'Of 1 leader this page would have called Copyable 30 days ago, 1 traded on and none made money for a copier: -$585 over 1 position of $2,000, after costs.');
  assert.equal(await said(2, 0, 0, 0, 0, 0), 'Of 2 leaders this page would have called Copyable 30 days ago, none has opened a position since.'); assert.equal(await said(0, 0, 0, 0, 0, 0), 'This page would have called no one Copyable 30 days ago.');
  const p = await visit([leader()], track(back(14, 5, 4, 2, 83, 9, 146), back(30, 5, 4, 3, 218, 8, 701), back(45, 0, 0, 0, 0, 0, 0))), fold = () => p.root.querySelector('.ct-track .sub-fold');
  assert.equal(fold().querySelectorAll('tbody tr').length, 0, 'folded at first'); fold().querySelector('button').click();
  assert.deepEqual(fold().querySelectorAll('tbody tr').map((r) => r.children.map((c) => c.textContent)), [['14 days ago', '5', '4', '2', '83 (9 open)', '+$146'], ['30 days ago', '5', '4', '3', '218 (8 open)', '+$701'], ['45 days ago', '0', '0', '0', '0', '—']]);
  assert.match(fold().textContent, /has not been shown to predict results/);
  // sorting draws the list again, the next snapshot the sentence too: what the reader opened stays open
  p.root.querySelectorAll('button').find((b) => b.textContent === 'All traders').click(); assert.ok(fold().classList.contains('open'));
  file = { ...file, builtAt: NOW, ...track(back(30, 6, 0, 0, 0, 0, 0)) }; tab.document.hidden = false; await MD.router.pages.leaderboard.loadRemote(true); mock.timers.tick(61000); await settle(); assert.match(p.root.querySelector('.ct-track').textContent, /Of 6 leaders/); assert.ok(fold().classList.contains('open'));
  p.close(); const old = await visit([leader()]); assert.equal(old.root.querySelector('.ct-track'), null, 'a snapshot from before has no such figures'); old.close();
});

test('beside it stands how the labels really given have done, once they are two weeks old, over everyone who ever had one', async () => {
  const since = (days, pnl, closed) => ({ since: { at: NOW - days * D, pnl, closed } }), rows = [leader({}, since(20, 8400, 25)), leader({}, since(16, 12000, 29)), leader({}, since(15, 9000, 30)), leader({}, since(3, 100, 5))], x = track(back(30, 0, 0, 0, 0, 0, 0));
  const p = await visit(rows, x), said = p.root.querySelectorAll('.ct-track p').map((e) => e.textContent); assert.equal(said.length, 2);
  assert.equal(said[1], 'Of 3 leaders it really called Copyable two weeks ago or longer, 2 have closed a position since and 1 gained: median -$1,200 at their own sizes.');
  p.root.querySelector('.ct-track button').click(); assert.match(p.root.querySelector('.ct-track').textContent, /The labels really givenThe first on Dec 4, 2026\. A leader stays in that count for good, also without the label\./); p.close();
  const young = await visit([rows[3]], x); assert.equal(young.root.querySelectorAll('.ct-track p').length, 1); young.close();
  const idle = await visit([rows[2]], x); assert.match(idle.root.querySelector('.ct-track').textContent, /Of 1 leader it really called Copyable two weeks ago or longer, none has closed a position since\./); idle.close();
});

test('a leader\'s breakdown says what this page would have said of it earlier, and what a copier has made since', async () => {
  const r = leader({ past: [{ d: 14, score: 82, v: 'Copyable', n: 3, open: 1, usd: -61 }, { d: 30, score: 55, v: 'Copy with care', n: 0, open: 0, usd: 0 }] }, { since: { at: NOW - 20 * D, pnl: 8400, closed: 25 } }), old = leader(), p = await visit([r, old]);
  const { text, line } = await p.open(r); assert.match(text, /What this page would have saidand what a copier with \$2,000 a position made since, after its costs/);
  assert.match(text, /14 days agoCopyable · 82 · since then 3 positions \(1 open\): -\$6130 days agoCopy with care · 55 · no position opened sinceReally calledCopyable since Dec 4, 2026 · its own PnL since: \+\$600/);
  assert.doesNotMatch((await p.open(old)).text, /What this page would have said/); p.close();
});

test('a leader\'s breakdown names the range of its average and its worst position', async () => {
  const luck = leader({ netTrimBps: 60, netMeanBps: 47, seBps: 40, tStat: 1.2 }), p = await visit([luck]);
  const { text } = await p.open(luck);
  assert.match(text, /Per position\+47\.0 bps after fees and funding/); assert.match(text, /Likely range-33\.0 bps to \+127\.0 bps · t = 1\.2, under 2: could be luck/); assert.match(text, /Worst position-80\.0 bps · BTC-USD, Dec 15, 2026/);
  assert.match(text, /the lower of two averages over 30 positions: the plain one \(\+0\.47%\) and the one with the most extreme 5% on each side \(at least one position\) cut back \(\+0\.60%\)/);
  p.close();
});

test('sorted by ROI, win rate or drawdown the leaders with something behind the figure come first, as on the Leaderboard, the others under a line', async () => {
  // 145% made on $42, and three wins of three, led the list
  const all = (r, more) => { Object.assign(r.stats.all, more); return r; }, big = all(leader({}, { winRate: 65 }), { pnl: 9000, roi: 60, winRate: 65, ddPct: 5 }), tiny = all(leader({}, { equity: 71 }), { pnl: 42, roi: 145, ddPct: 1 }), three = all(leader({ closed: 3, nTrim: 3 }, { closedCount: 3, winRate: 100 }), { closed: 3, winRate: 100, roi: 20, pnl: 4000, ddPct: 9 });
  const p = await visit([tiny, three, big]), who = (tr) => { const i = [big, tiny, three].findIndex((x) => tr.textContent.includes(MD.util.shortAddr(x.account))); return i < 0 ? tr.textContent : ['big', 'tiny', 'three'][i]; };
  const sort = async (label) => { p.root.querySelectorAll('th').find((x) => x.textContent.startsWith(label)).click(); await settle(); return p.root.querySelectorAll('table').find((x) => x.textContent.includes('Copyability')).querySelectorAll('tbody tr').map(who); };
  assert.deepEqual(await sort('ROI'), ['big', 'three', 'Under $100 of capital', 'tiny']); assert.deepEqual(await sort('ROI'), ['three', 'big', 'Under $100 of capital', 'tiny'], 'the other way round too');
  assert.deepEqual(await sort('Win rate'), ['big', 'tiny', 'Fewer than 10 closed positions', 'three']); assert.deepEqual(await sort('Max DD'), ['three', 'big', 'Under $100 of capital', 'tiny']);
  assert.equal((await sort('Copyability')).length, 3, 'by its own score nobody is set apart'); p.close();
});
