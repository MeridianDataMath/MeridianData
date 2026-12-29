// The copy simulator's page (js/pages/copysim.js) over a leader made up here: what stands beside the copier's net (the money it
// ties up, what the net rests on, that the leader was picked for these very trades) and the day the list first called it Copyable.
process.env.TZ = 'UTC';
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { page } from './_dom.mjs';
import { load } from './_load.mjs';

const NOW = Date.UTC(2026, 11, 24, 12), D = 86400000, H = 3600000, SID = 'sid-01', ADDR = '0x' + '01'.repeat(20), tab = page();
mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: NOW });
const MD = load(['js/util.js', 'js/api.js', 'js/analytics.js', 'js/charts.js', 'js/ui.js', 'js/router.js', 'js/home-summary.js', 'js/pages/leaderboard.js', 'js/copy/alerts.js', 'js/copy/sim.js', 'js/copy/paper.js', 'js/pages/copytrade.js', 'js/pages/copysim.js', 'js/app.js']), { analytics: AN, copysim: S, util: U } = MD;
console.warn = () => {}; MD.need = () => new Promise(() => {}); globalThis.fetch = async () => { throw new Error('no network'); };
const settle = async () => { for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r)); };

const market = (id, lev) => ({ id, ticker: id, displayTicker: id.toUpperCase() + '-USD', takerFee: '1e-12', openMarketInitialMargin: String(1 / lev), maxLeverage: 2 * lev }), MARKETS = [market('btc', 50), market('vvv', 5)], ref = { active: MARKETS, byId: Object.fromEntries(MARKETS.map((p) => [p.id, p])) };
/** a position of $1,000 opened `from` days ago at 100 and closed `to` days ago at 100 + gain (%); to null: still open, at 100 */
const trip = (pid, from, to, gain = 0) => ({ pid, start: NOW - from * D, end: to == null ? null : NOW - to * D, side: 1, qty: to == null ? 10 : 0, pos: {}, fundingRecv: 0, posFee: 0, fills: [{ t: NOW - from * D, q: 10, px: 100, fee: 0, oid: 'a' }, ...(to == null ? [] : [{ t: NOW - to * D, q: -10, px: 100 + gain, fee: 0, oid: 'b' }])] });
const listed = (more = {}) => { const all = { pnl: 9000, volume: 1e6, roi: 60, twr: 60, sharpe: null, ddPct: 5, closed: 30, winRate: 60 }; return Object.assign({ sid: SID, account: ADDR, createdAt: NOW - 90 * D, equity: 20000, volumeAll: 1e6, basis: 'net', owed: 0, stats: { all, '30d': all }, winRate: 60, inactive: false, copy: { closed: 30, open: 1, liq: 0, weeksActive: 12, weeksPos: 9, top: 12, holdMed: 2 * D, hold: { scalp: 0, intra: 5, swing: 20, long: 5 }, notMed: 3000, notP90: 6000, markets: [], lastAt: NOW - H } }, more); };
let drawn = null; MD.charts.timeSeries = (canvas, o) => { drawn = o; };
/** the page over these positions, replayed at once unless `params` say otherwise */
const visit = async (episodes, row, params = {}) => {
  MD.api.subaccountsOf = async () => [{ id: SID, account: ADDR, createdAt: NOW - 90 * D }]; MD.router.pages.leaderboard.loadRemote = async () => ({ builtAt: NOW, rows: row ? [row] : [] });
  S.load = async () => ({ ref, fills: [], positions: [], episodes: episodes.slice().sort((a, b) => a.start - b.start), depth: {}, marks: { btc: 100, vvv: 100 }, candles: { at: async () => null, warm: async () => {} }, truncated: false, oldestFill: NOW - 90 * D, positionsTruncated: false });
  const root = tab.document.createElement('div'), left = new AbortController(); tab.document.body.appendChild(root); drawn = null;
  await MD.copysimPage.mount(root, { path: '/copytrade/sim', params: { address: ADDR, sub: SID, delay: '0', slip: '0', size: '1000', ...params } }, { signal: left.signal, onCleanup() {} }); await settle();
  /** a line of "Behind the result", by its name or a pattern of it */
  const line = (name) => { const kv = root.querySelectorAll('.kv').map((el) => el.children).find((c) => c.some((x) => x.textContent === 'Most held at once')), i = kv ? kv.findIndex((x) => (name.test ? name.test(x.textContent) : x.textContent === name)) : -1; return i < 0 ? null : kv[i + 1]; };
  return { root, line, says: (name) => { const el = line(name); return el && el.textContent; }, margin: () => { const el = line(/^Margin at/), kv = el.parentNode.children; return kv[kv.indexOf(el) - 1].textContent + ': ' + el.textContent; }, notice: () => root.querySelectorAll('.notice').map((x) => x.textContent), tile: (name) => root.querySelectorAll('.stat').find((x) => x.querySelector('.k').textContent === name).querySelector('.v').textContent, close() { left.abort(); root.remove(); } };
};

test('beside the net stands the money it took: the most held at once and when, the average, and the margin at a leverage the reader picks', async () => {
  // two at once for a day: $2,000 of 10 days' $1,000; VVV allows 5× at most
  const p = await visit([trip('btc', 20, 10, 10), trip('vvv', 16, 15, 6), trip('btc', 5, null)], null);
  assert.equal(p.says('Most held at once'), '$2,000 · 2 positions, 2026-12-08 12:00 UTC'); assert.equal(p.says('Held on average'), '$800 · over time, from the first position to now');   // (10 + 1 + 5 days of $1,000) ÷ 20
  assert.match(p.margin(), /^Margin at 10×: \$300 · the net is 53% of it; a move of 15% against the positions takes all of it$/, '$1,000 at 10× and $1,000 at 5×'); assert.match(p.line(/^Margin at/).querySelectorAll('[title]').pop().getAttribute('title'), /VVV-USD 5×$/);
  const pick = (x) => { p.root.querySelectorAll('.seg button').find((b) => b.textContent === x).click(); return p.margin(); };
  assert.match(pick('1×'), /^Margin at 1×: \$2,000 · the net is 8% of it; a move of 100% against the positions takes all of it$/); assert.match(pick('20×'), /\$250 · the net is 64% of it; a move of 13% /); assert.equal(p.tile('Copier net'), '+$160', 'no result depends on it');
  p.close(); const q = await visit([trip('btc', 20, 10, 10)], null, { lev: '5' }); assert.match(q.margin(), /\$200 · the net is 50% of it; a move of 20% /, 'as the link says'); assert.equal(q.says('Held on average'), '$1,000 · over time, from the first position to the last close'); q.close();
});

test('and what the net rests on: the five best positions, the rest of them together, and the median one', async () => {
  const gains = [30, 25, 20, 15, 10, -1, -1, -2, -3, -4], of = (gs) => gs.map((g, i) => trip('btc', 60 - 2 * i, 59 - 2 * i, g));
  const p = await visit(of(gains), null); assert.equal(p.tile('Copier net'), '+$890'); assert.equal(p.says('Five best positions'), '+$1,000 · the other 5 together -$110'); assert.equal(p.says('Median position'), '+$45.00 · half of them did better, half worse'); p.close();
  const q = await visit(of([30, 25, 20, 15, 10, 5, 5, 1, 1, 1]), null); assert.equal(q.says('Five best positions'), '+$1,000 · 88% of the net; the other 5 together +$130'); q.close();
  const few = await visit(of(gains.slice(1)), null); assert.equal(few.line('Five best positions'), null, 'five of nine say little'); assert.equal(few.says('Median position'), '-$10.00 · half of them did better, half worse'); few.close();
});

test('a leader of the list was picked for these very trades, and the page says so before anything else; an account the list does not score carries no such note', async () => {
  const trades = [trip('btc', 20, 10, 10)];
  for (const [row, said] of [[listed(), true], [listed({ stats: { all: { pnl: -900, roi: -20, ddPct: 70 } } }), true], [null, false], [listed({ copy: Object.assign(listed().copy, { closed: 2 }) }), false]]) {
    const p = await visit(trades, row); assert.equal(p.notice().length, said ? 1 : 0); if (said) { assert.match(p.notice()[0], /^Chosen with hindsight\. The list ranks leaders by these same trades/); assert.ok(p.root.textContent.indexOf('Chosen with hindsight') < p.root.textContent.indexOf('Behind the result')); } p.close();
  }
});

test('the head gives the leader the label of the list, with what it rests on beside it', async () => {
  const pill = (p) => p.root.querySelectorAll('.score').map((x) => x.parentNode.parentNode.textContent), trades = [trip('btc', 20, 10, 10)], sure = { netMeanBps: 90, netTrimBps: 80, seBps: 30, tStat: 3 };
  for (const [more, said] of [[sure, /^\d\dCopyable$/], [{ ...sure, seBps: 90, tStat: 1 }, /^\d\dCopyablecould be luck$/], [{ ...sure, open: 0, lastAt: NOW - 20 * D }, /^\d\dCopy with carequiet 20 days$/]]) { const p = await visit(trades, listed({ copy: Object.assign(listed().copy, more) })); assert.match(pill(p).join('|'), said); p.close(); }
  const none = await visit(trades, null); assert.deepEqual(pill(none), []); none.close();
});

test('the day the list first called a leader Copyable stands in the chart and splits the net: what it made before, and what came after it', async () => {
  const day = NOW - 12 * D, trades = [trip('btc', 40, 30, 50), trip('vvv', 14, 11, 20), trip('btc', 10, 8, -30), trip('btc', 6, 5, 2)];   // (the second was open on that day: opened before it)
  const p = await visit(trades, listed({ since: { at: day, pnl: 1, closed: 9 } })); assert.equal(p.tile('Copier net'), '+$420');
  assert.equal(p.says('Before 2026-12-12'), '+$700 · 2 positions opened before the list first called this leader Copyable'); assert.equal(p.says('Since 2026-12-12'), '-$280 · 2 positions opened after it: only these test the label');
  assert.deepEqual(drawn.marks, [{ x: day, label: 'first called Copyable' }]); assert.equal(drawn.xMax, NOW - 5 * D); p.close();
  // called today: nothing after it yet, and the chart reaches to that day
  const q = await visit(trades, listed({ since: { at: NOW - H, pnl: 1, closed: 9 } })); assert.equal(q.says('Since 2026-12-24'), 'no position opened after it'); assert.match(q.says('Before 2026-12-24'), /^\+\$420 · 4 positions /); assert.equal(drawn.xMax, NOW - H); q.close();
  // never called so, called before the replay begins, or not in the list: no split and no line
  for (const [row, params] of [[listed(), {}], [listed({ since: { at: day, pnl: 1, closed: 9 } }), { since: '2026-12-13' }], [null, {}]]) { const r = await visit(trades, row, params); assert.doesNotMatch(r.root.textContent, /Since 20|Before 20/); assert.deepEqual(drawn.marks, []); r.close(); }
});
