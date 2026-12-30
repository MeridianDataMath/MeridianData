// Perps analytics: the archive's cumulative fields, what an account made over an interval (drawdown net of flows), book
// slippage, copyability caps.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, near, withClock } from './_load.mjs';

const MD = load(['js/util.js', 'js/api.js', 'js/analytics.js']);
const AN = MD.analytics, U = MD.util;
const D = U.DAY, T0 = Date.UTC(2026, 8, 1);

test('the archive\'s flow fields are running totals per token: buckets are their differences', () => {
  // day 1: deposit 1,000, realized +50, fee −2 paid; day 2: realized −20 more, withdrawal 100 plus a 1 fee
  const bal = [
    { time: T0, tokenId: 'usd', balance: 1048, realizedPnl: 50, tradingFee: -2, realizedFunding: 0, deposit: 1000, withdrawal: 0, withdrawalFee: 0, depositFee: 0 },
    { time: T0 + D, tokenId: 'usd', balance: 927, realizedPnl: 30, tradingFee: -2, realizedFunding: 0, deposit: 1000, withdrawal: -100, withdrawalFee: -1, depositFee: 0 },
  ];
  const s = AN.buildSeries({ balance: bal, upnl: [{ time: T0, unrealizedPnl: 5 }, { time: T0 + D, unrealizedPnl: 0 }], volume: [] });
  near(assert, s[0].pnl, 48, 1e-9, 'day 1: realized − fee'); near(assert, s[0].deposit, 1000, 1e-9);
  near(assert, s[1].pnl, -20, 1e-9, 'day 2'); near(assert, s[1].withdrawal, 101, 1e-9, 'withdrawal includes its fee'); near(assert, s[1].wfee, 1, 1e-9);
  near(assert, s[0].equity, 1053, 1e-9, 'equity = balance + unrealized');
});

test('mPerp position fees: the balance change no recorded flow explains, counted in PnL', () => {
  // day 1: deposit 1,000, fee 1; day 2: realized +20, fee 1 more, and the balance 10.58 lower than that explains
  const bal = [
    { time: T0, tokenId: 'xau', balance: 999, realizedPnl: 0, tradingFee: -1, realizedFunding: 0, deposit: 1000, withdrawal: 0, withdrawalFee: 0, depositFee: 0, conversionIn: 0, conversionOut: 0 },
    { time: T0 + D, tokenId: 'xau', balance: 1000 + 20 - 2 - 10.58, realizedPnl: 20, tradingFee: -2, realizedFunding: 0, deposit: 1000, withdrawal: 0, withdrawalFee: 0, depositFee: 0, conversionIn: 0, conversionOut: 0 },
  ];
  const s = AN.buildSeries({ balance: bal, upnl: [], volume: [] });
  near(assert, s[0].posFee, 0, 1e-9, 'no residual, no position fee');
  near(assert, s[1].posFee, 10.58, 1e-9, 'paid: positive');
  near(assert, s[1].fee, 1, 1e-9, 'trading fees stay apart');
  near(assert, s[1].pnl, 20 - 1 - 10.58, 1e-9, 'pnl = realized − fee − posFee + funding');
  // the account they are credited to: its balance rises with no flow behind it
  const collector = AN.buildSeries({ balance: [
    { time: T0, tokenId: 'usd', balance: 100, deposit: 100 },
    { time: T0 + D, tokenId: 'usd', balance: 121.62, deposit: 100 },
  ] });
  near(assert, collector[1].posFee, -21.62, 1e-9, 'credited: negative');
  near(assert, collector[1].pnl, 21.62, 1e-9, 'and income in PnL');
  // a conversion between two tokens of one account is a flow on both, not a fee
  const conv = AN.buildSeries({ balance: [
    { time: T0, tokenId: 'a', balance: 500, deposit: 500 }, { time: T0, tokenId: 'b', balance: 0 },
    { time: T0 + D, tokenId: 'a', balance: 300, deposit: 500, conversionOut: -200 }, { time: T0 + D, tokenId: 'b', balance: 200, conversionIn: 200 },
  ] });
  near(assert, conv[1].posFee, 0, 1e-9); near(assert, conv[1].pnl, 0, 1e-9);
  // and they are off what an interval made
  near(assert, AN.periodStats(null, AN.ledgerRows(s), { iv: 'all', createdAt: T0 + D, now: T0 + 2 * D - 1 }).pnl, 8.42, 1e-9);
});

test('the ledger as rows of what each bucket made: a transfer\'s fee is an expense, the transfer is not; the unrealized PnL counts by its change', () => {
  // day 1: 1,000 paid in, a trading fee of 1, the open position 7 ahead; day 2: realized +20, a fee of 1 more, funding −4
  // settled, 100 taken out for a fee of 1, and the position only 3 ahead now
  const s = AN.buildSeries({ balance: [{ time: T0, tokenId: 'usd', balance: 999, deposit: 1000, tradingFee: -1 },
    { time: T0 + D, tokenId: 'usd', balance: 913, deposit: 1000, tradingFee: -2, realizedPnl: 20, realizedFunding: -4, withdrawal: -100, withdrawalFee: -1 }], upnl: [{ time: T0, unrealizedPnl: 7 }, { time: T0 + D, unrealizedPnl: 3 }] });
  const before = JSON.stringify(s), rows = AN.ledgerRows(s); assert.equal(JSON.stringify(s), before, 'the series is not changed');
  assert.deepEqual(rows, [{ t: T0, equity: 1006, deposit: 1000, withdrawal: 0, pnl: 6 }, { t: T0 + D, equity: 916, deposit: 0, withdrawal: 100, pnl: 20 - 1 - 4 - 1 + (3 - 7) }]);
  near(assert, rows[1].equity, rows[0].equity + rows[1].pnl + rows[1].deposit - rows[1].withdrawal, 1e-9, 'the equity before, what was made, what was moved');
});

/** rows as AN.loadRows gives them; what is left out is 0 */
const row = (t, equity, pnl, o) => ({ t, equity, pnl, deposit: 0, withdrawal: 0, ...o });

test('an interval\'s figures are the exchange\'s own, and its bars and its line are divided so that they end at its PnL', () => {
  // 30 days are 8-hour buckets, and the interval begins 3 hours into the first one. In that bucket 100 was paid in before it
  // began and 50 after, and the account lost 30 before and made 70 after; then +80 and 200 taken out; then, in the bucket in
  // progress, 30 paid in and −20 so far. Since that last row the account made 5 more
  const H = U.HOUR, E = 8 * H, from = T0 + 3 * H, now = T0 + 3 * E - H, rows = [row(T0, 1120, 40, { deposit: 150 }), row(T0 + E, 1000, 80, { withdrawal: 200 }), row(T0 + 2 * E, 1010, -20, { deposit: 30 })];
  const p = { from, opening: 1000, deposits: 80, withdrawals: 200, pnl: 135, twr: 12.5, dd: 3.25, closed: 4, winRate: 75 }, o = { iv: '30d', createdAt: T0 - 90 * D, now }, was = JSON.stringify(rows);
  const st = AN.periodStats(p, rows, o); assert.equal(JSON.stringify(rows), was, 'the rows are not changed');
  assert.deepEqual([st.pnl, st.twr, st.ddPct, st.closed, st.winRate, st.from, st.opening, st.deposits, st.withdrawals], [135, 12.5, 3.25, 4, 75, from, 1000, 80, 200]);
  near(assert, st.roi, (135 / 1080) * 100, 1e-9, 'on the equity at the start and what was paid in since');
  assert.deepEqual(st.bars, [{ t: T0, v: 70 }, { t: T0 + E, v: 80 }, { t: T0 + 2 * E, v: -15 }], 'the first bucket from the interval\'s first moment, the last one up to now');
  assert.deepEqual(st.curve, [{ t: from, v: 0 }, { t: T0 + E, v: 70 }, { t: T0 + 2 * E, v: 150 }, { t: now, v: 135 }]); near(assert, st.ddUsd, 15, 1e-9);
  // the transfers of the first bucket all after its first moment, or all before it
  const at = (deposits, opening) => AN.periodStats({ ...p, deposits, opening, pnl: 1015 - opening - deposits + 200 }, rows, o).bars[0].v;
  near(assert, at(180, 1000), 1120 - 1000 - 150, 1e-9); near(assert, at(30, 1130), -10, 1e-9);
  // without the history: the figures all the same, over one bucket
  const bare = AN.periodStats(p, [], o); assert.deepEqual([bare.pnl, bare.ddPct, bare.sharpe], [135, 3.25, null]); assert.deepEqual(bare.curve, [{ t: from, v: 0 }, { t: now, v: 135 }]);
  // an account that has just been opened, or a hand-made one with nothing in it
  const none = AN.periodStats({ ...p, opening: 0, deposits: 0, withdrawals: 0, pnl: 0, twr: null, dd: null, closed: 0, winRate: null }, [], o); assert.deepEqual([none.pnl, none.roi, none.twr, none.ddPct, none.winRate], [0, null, null, null, null]);
});

test('the bucket the interval begins in, without the exchange\'s figures: it cannot be divided, so the interval begins with it and says so; never before the account did', () => {
  // seven days are 2-hour buckets: at 15:20 the interval begins at 15:00, in the bucket of 14:00
  const H = U.HOUR, now = T0 + 10 * D + 15 * H + 20 * 60000, first = T0 + 3 * D + 14 * H, rows = []; for (let t = first - 2 * H; t <= now; t += 2 * H) rows.push(row(t, 500 + rows.length, 1));
  const st = AN.periodStats(null, rows, { iv: '7d', createdAt: T0, now }); assert.equal(st.from, first); assert.equal(st.curve[0].t, first); assert.equal(st.pnl, rows.length - 1); assert.equal(st.opening, 500);
  assert.equal(AN.periodStats(null, rows.slice(1), { iv: '7d', createdAt: first + H + 60000, now }).from, first + H, 'the hour it was created in');
  assert.equal(AN.periodStats({ from: first + H, opening: 500, deposits: 0, withdrawals: 0, pnl: 80 }, rows, { iv: '7d', createdAt: T0, now }).from, first + H, 'with them: from their first moment');
});

test('funding charges: windows of 1 h to 3 days back from now, rows kept once and in time order', async () => {
  const A = MD.api, H = U.HOUR, page = A.page, calls = [];
  // the stub serves one charge per hour from the hour startTime falls in up to endTime (or now), newest window first
  A.page = async (base, p, params) => {
    calls.push(Object.assign({ at: Date.now() }, params));
    const out = []; const end = params.endTime == null ? Date.now() : params.endTime;
    for (let t = Math.floor(params.startTime / H) * H; t <= end; t += H) out.push({ positionId: 'p1', time: t, fundingCharge: '1' }, { positionId: 'p2', time: t, fundingCharge: '-1' });
    return out;
  };
  try {
    const start = Date.now() - 10 * D;
    const rows = await A.fundingCharges('sid', start);
    assert.ok(calls.length >= 4, 'covers 10 days in windows under 3 days');
    assert.equal(calls[0].endTime, null, 'the first window ends at the archive\'s own clock');
    for (const c of calls) { const span = (c.endTime == null ? c.at : c.endTime) - c.startTime; assert.ok(span >= H && span <= 3 * D, 'span ' + span); }
    assert.ok(calls[calls.length - 1].startTime <= start, 'reaches back to start');
    const keys = rows.map((r) => r.positionId + '|' + r.time);
    assert.equal(new Set(keys).size, keys.length, 'no row twice');
    for (let i = 1; i < rows.length; i++) assert.ok(rows[i].time >= rows[i - 1].time, 'ascending');
    const hours = new Set(rows.map((r) => r.time));
    assert.equal(rows.length, 2 * hours.size, 'every hour of both positions');
  } finally { A.page = page; }
});

test('curve points sit at the end of their bucket; the bucket in progress gives way to now', () => {
  const days = [row(T0, 1000, 0), row(T0 + D, 1010, 10), row(T0 + 2 * D, 1005, -5)], now = T0 + 2 * D + 5 * U.HOUR, o = { iv: 'all', createdAt: T0 + D, now };
  const st = AN.periodStats(null, days, o);
  assert.deepEqual(st.curve, [{ t: T0 + D, v: 0 }, { t: T0 + 2 * D, v: 10 }, { t: now, v: 5 }], 'the start, each bucket\'s end, now');
  assert.deepEqual(st.bars, [{ t: T0 + D, v: 10 }, { t: T0 + 2 * D, v: -5 }], 'a bar stands for its whole bucket');
  // the archive has no row yet of the day that began a minute ago: what came since is in one added for it, and the last
  // finished day keeps its place on the line
  const late = AN.periodStats({ from: T0 + D, opening: 1000, deposits: 0, withdrawals: 0, pnl: 8 }, days, { ...o, now: T0 + 3 * D + 60000 });
  assert.deepEqual(late.curve.map((c) => [c.t, c.v]), [[T0 + D, 0], [T0 + 2 * D, 10], [T0 + 3 * D, 5], [T0 + 3 * D + 60000, 8]]); assert.deepEqual(late.bars[2], { t: T0 + 3 * D, v: 3 });
});

test('PnL by month: the days of a UTC month added up, whatever hour its first bar begins at', () => {
  const day = (m, d, v, h = 0) => ({ t: Date.UTC(2026, m, d, h), v });
  assert.deepEqual(AN.byMonth([day(9, 30, 5, 23), day(9, 31, -2), day(10, 1, 7), day(11, 31, 1), { t: Date.UTC(2027, 0, 1), v: 3 }]), [{ t: Date.UTC(2026, 9, 1), v: 3 }, { t: Date.UTC(2026, 10, 1), v: 7 }, { t: Date.UTC(2026, 11, 1), v: 1 }, { t: Date.UTC(2027, 0, 1), v: 3 }]); assert.deepEqual(AN.byMonth([]), []);
});

test('exit levels: a partly filled reduce-only exit counts only its unfilled part', () => {
  // long 7 left after 4 of a reduce-only sell of 10 filled (availableQuantity is not reduced by fills)
  const pos = () => ({ p: { productId: 'HYPE' }, long: true, abs: 7, entry: 93.6955, mark: 95 });
  const order = (filled) => ({ productId: 'HYPE', side: '1', status: 'FILLED_PARTIAL', reduceOnly: true, price: '100', quantity: '10', availableQuantity: '10', filled: String(filled), stopPrice: '0' });
  const [r] = AN.attachStops([pos()], [order(4)]);
  assert.equal(r.tp.length, 1); near(assert, r.tp[0].qty, 6, 1e-12); near(assert, r.tp[0].pnl, 6 * (100 - 93.6955), 1e-9);
  const [gone] = AN.attachStops([pos()], [order(10)]);
  assert.equal(gone.tp.length + gone.sl.length, 0, 'a fully consumed remainder is not an exit');
  const [all] = AN.attachStops([pos()], [Object.assign(order(0), { quantity: '0', availableQuantity: '0', close: true })]);
  assert.equal(all.tp[0].qty, null, 'a close-all order still covers the whole position');
});

test('stop map: each position counts once, at the exits the price reaches first; liquidations apart from the stops', () => {
  // a level as the Dashboard's scan makes it (flow: what it does when reached)
  const lv = (pos, posQty, kind, price, qty, side) => ({ pos, posQty, kind, price, qty, posSide: side, mech: kind === 'LIQ' ? 'liq' : 'stop',
    flow: kind === 'ENTRY' ? (side === 'long' ? 'buy' : 'sell') : side === 'long' ? 'sell' : 'buy' });
  // QQQ, 10-19: a long's two stop-losses at 705 sit behind its liquidation at 712.76: it is liquidated first, they never fire
  const qLiq = lv('q', 0.14, 'LIQ', 712.76, 0.14, 'long'), qSl = [lv('q', 0.14, 'SL', 705, 0.14, 'long'), lv('q', 0.14, 'SL', 705, 0.14, 'long')];
  const qf = AN.stopFires([qSl[0], qLiq, qSl[1]], 718.76);
  near(assert, qf.get(qLiq), 0.14, 1e-12); assert.equal(qf.get(qSl[0]), 0); assert.equal(qf.get(qSl[1]), 0);
  const qp = AN.stopPressure([qSl[0], qLiq, qSl[1]], 718.76, 2, qf);
  assert.equal(qp.sells, 0, 'no stop sells'); near(assert, qp.liqDown, 0.14 * 712.76, 1e-9, 'the long is liquidated, apart');
  near(assert, AN.stopPressure([qSl[0], qLiq, qSl[1]], 718.76, 2).sells, 2 * 0.14 * 705, 1e-9, 'without fires: every level whole, as before');
  // SPY, 10-19: a long's whole-position stop at 750.94 closes it before its liquidation at 748.56; its take-profit above
  // is not counted (it sells into a rise, against the move)
  const sTp = lv('s', 9.141, 'TP', 780.44, 9.141, 'long'), sSl = lv('s', 9.141, 'SL', 750.94, 9.141, 'long'), sLiq = lv('s', 9.141, 'LIQ', 748.56, 9.141, 'long');
  const sf = AN.stopFires([sLiq, sTp, sSl], 767.33);
  near(assert, sf.get(sSl), 9.141, 1e-12); assert.equal(sf.get(sLiq), 0); near(assert, sf.get(sTp), 9.141, 1e-12, 'the other side has its own walk');
  const sp = AN.stopPressure([sLiq, sTp, sSl], 767.33, 5, sf);
  near(assert, sp.sells, 9.141 * 750.94, 1e-9); assert.equal(sp.liqDown, 0); assert.equal(sp.buys, 0, 'a take-profit is not a buy or a sell here');
  // partial stops take their part in the order the price reaches them; the liquidation takes what is left
  const p1 = lv('p', 10, 'SL', 98, 4, 'long'), p2 = lv('p', 10, 'SL', 96, 4, 'long'), p3 = lv('p', 10, 'SL', 94, 4, 'long'), pLiq = lv('p', 10, 'LIQ', 95, 10, 'long');
  const pf = AN.stopFires([p3, pLiq, p2, p1], 100);
  assert.deepEqual([pf.get(p1), pf.get(p2), pf.get(pLiq), pf.get(p3)], [4, 4, 2, 0]);
  const pp = AN.stopPressure([p1, p2, p3, pLiq], 100, 5, pf);
  near(assert, pp.sells, 4 * 98 + 4 * 96, 1e-9); near(assert, pp.liqDown, 2 * 95, 1e-9);
  // a stop at the liquidation price goes first; shorts above the mark buy; an entry stop has no position and fires whole
  const tSl = lv('t', 2, 'SL', 103, 2, 'short'), tLiq = lv('t', 2, 'LIQ', 103, 2, 'short'), uLiq = lv('u', 1, 'LIQ', 101, 1, 'short');
  const entry = { kind: 'ENTRY', price: 102, qty: 3, posSide: 'long', mech: 'stop', flow: 'buy' };
  const tf = AN.stopFires([tLiq, tSl, uLiq, entry], 100);
  near(assert, tf.get(tSl), 2, 1e-12); assert.equal(tf.get(tLiq), 0); near(assert, tf.get(entry), 3, 1e-12);
  const tp = AN.stopPressure([tLiq, tSl, uLiq, entry], 100, 5, tf);
  near(assert, tp.buys, 2 * 103 + 3 * 102, 1e-9); near(assert, tp.liqUp, 101, 1e-9); assert.equal(tp.sells + tp.liqDown, 0);
  // the band's edge: 2% holds what is within 2% and nothing past it
  const tp2 = AN.stopPressure([tLiq, tSl, uLiq, entry], 100, 2, tf);
  near(assert, tp2.buys, 3 * 102, 1e-9, 'the stop at +3% is outside'); near(assert, tp2.liqUp, 101, 1e-9);
});

test('the maps\' dots: levels by percent from the mark, each lane its own, what cannot fire left out, the rest summed', () => {
  const lv = (pos, posQty, kind, price, qty, side) => ({ pos, posQty, kind, price, qty, posSide: side, mech: kind === 'LIQ' ? 'liq' : 'stop',
    flow: kind === 'ENTRY' ? (side === 'long' ? 'buy' : 'sell') : side === 'long' ? 'sell' : 'buy' });
  // mark 100. A long (a): a stop-loss at 98, a take-profit at 104, liquidated at 90. A long (b): a stop-loss at 97.9 that
  // its liquidation at 98.5 comes before. A short (c): a stop-loss at 103, liquidated at 130. An entry stop to buy at 101.
  const aSl = lv('a', 10, 'SL', 98, 10, 'long'), aTp = lv('a', 10, 'TP', 104, 10, 'long'), aLiq = lv('a', 10, 'LIQ', 90, 10, 'long');
  const bSl = lv('b', 5, 'SL', 97.9, 5, 'long'), bLiq = lv('b', 5, 'LIQ', 98.5, 5, 'long');
  const cSl = lv('c', 2, 'SL', 103, 2, 'short'), cLiq = lv('c', 2, 'LIQ', 130, 2, 'short');
  const entry = { kind: 'ENTRY', price: 101, qty: 3, posSide: 'long', mech: 'stop', flow: 'buy' };
  const all = [aSl, aTp, aLiq, bSl, bLiq, cSl, cLiq, entry], fires = AN.stopFires(all, 100);
  const s = AN.levelDots(all, 100, fires, { what: 'stops', range: 10 });
  // (b's stop-loss never fires: it is not on the map; a liquidation price is no stop)
  assert.deepEqual(s.dots.map((x) => [x.lane, x.tp, x.price, +x.d.toFixed(6), x.n]), [['sell', false, 98, -2, 1], ['buy', false, 101, 1, 1], ['buy', false, 103, 3, 1], ['sell', true, 104, 4, 1]]);
  near(assert, s.dots[0].usd, 980, 1e-9); near(assert, s.maxUsd, 1040, 1e-9, 'the largest dot: the take-profit');
  assert.ok(s.dots.every((x) => x.exact && !x.guarded)); assert.equal(s.dots[0].items[0], aSl, 'a dot keeps its levels');
  assert.deepEqual(s.beyond, { down: { usd: 0, n: 0 }, up: { usd: 0, n: 0 } });
  // a narrower range: what is past it is summed at its end, and a size under `min` leaves the map
  const s2 = AN.levelDots(all, 100, fires, { what: 'stops', range: 2.5, min: 500 });
  assert.deepEqual(s2.dots.map((x) => x.price), [98], 'the $303 entry stop is under $500');
  assert.equal(s2.beyond.up.n, 2); near(assert, s2.beyond.up.usd, 206 + 1040, 1e-9); assert.equal(s2.beyond.down.n, 0);
  // liquidations: every position whole, its side its lane; guarded when a stop-loss closes it first
  const q = AN.levelDots(all, 100, fires, { what: 'liq', range: 10 });
  assert.deepEqual(q.dots.map((x) => [x.lane, x.price, x.guarded, x.usd]), [['long', 90, true, 900], ['long', 98.5, false, 492.5]], 'a\'s stop-loss at 98 closes it before 90');
  assert.equal(q.beyond.up.n, 1); near(assert, q.beyond.up.usd, 260, 1e-9, 'the short\'s liquidation at +30%');
  // levels in one bin of the axis (20% over 80 bins: 0.25% wide) are one dot at their dollar-weighted distance; lanes apart
  const near1 = [lv('x', 1, 'SL', 95.02, 1, 'long'), lv('y', 3, 'SL', 95.08, 3, 'long'), lv('z', 1, 'SL', 105.05, 1, 'short')];
  const g = AN.levelDots(near1, 100, AN.stopFires(near1, 100), { what: 'stops', range: 10 });
  assert.equal(g.dots.length, 2); assert.equal(g.dots[0].n, 2); assert.equal(g.dots[0].exact, false);
  near(assert, g.dots[0].d, (-4.98 * 95.02 + -4.92 * 3 * 95.08) / (95.02 + 3 * 95.08), 1e-9); near(assert, g.dots[0].price, 100 * (1 + g.dots[0].d / 100), 1e-9);
  assert.deepEqual(AN.levelDots(all, 0, fires).dots, [], 'no mark, no map');
});

test('liquidation map: the bankruptcy price, and the jump that would drain the liquidator\'s pool', () => {
  // an isolated 50x SPY long (k = 1/(2·50) + the 0.005% taker fee): its margin is gone k below its liquidation price
  const ST = '0xspy';
  const ref = { byId: { spy: { id: 'spy', displayTicker: 'SPY-USD', quoteTokenAddress: ST, quoteTokenName: 'SPY', maxLeverage: 50, takerFee: '0.00005' } } };
  const st = AN.accountState({ balances: [{ tokenAddress: ST, tokenName: 'SPY', amount: '700', available: '0', totalUsed: '700' }],
    positions: [{ productId: 'spy', size: '20', cost: '15000', fundingUsd: '0', positionFeeUsd: '0' }], ref, prices: { spy: { oraclePrice: '760' } } });
  const r = st.positions[0], k = 1 / 100 + 0.00005;
  near(assert, AN.bankruptcyPrice(r), 760 - (700 + 20 * (760 - 750)) / 20, 1e-9, 'where the pool\'s equity is 0');
  near(assert, AN.bankruptcyPrice(r), r.liqPrice * (1 - k), 1e-9, 'alone in its pool: the liquidation price × (1 − k)');
  // the exchange's own trigger leaves the taker fee out of the margin: a little further from the mark than the app's price
  near(assert, AN.bankruptcyPrice(r), r.trigPrice * (1 - 1 / 100), 1e-9, 'the trigger at the maintenance margin alone'); assert.ok(r.trigPrice < r.liqPrice && r.trigPrice < r.mark);
  // two positions in one pool: at each trigger the pool holds exactly the maintenance margin of both, no fee in it
  const R2 = { byId: { a: { id: 'a', displayTicker: 'A-USD', quoteTokenAddress: ST, quoteTokenName: 'USDe', maxLeverage: 20, takerFee: '0.001' }, b: { id: 'b', displayTicker: 'B-USD', quoteTokenAddress: ST, quoteTokenName: 'USDe', maxLeverage: 10, takerFee: '0.001' } } };
  const two = AN.accountState({ balances: [{ tokenAddress: ST, tokenName: 'USDe', amount: '500', available: '0', totalUsed: '500' }], ref: R2, prices: { a: { oraclePrice: '100' }, b: { oraclePrice: '50' } },
    positions: [{ productId: 'a', size: '30', cost: '3000', fundingUsd: '0', positionFeeUsd: '0' }, { productId: 'b', size: '-40', cost: '2000', fundingUsd: '0', positionFeeUsd: '0' }] });
  for (const p of two.positions) { const o = two.positions.find((x) => x !== p), eq = 500 + p.size * (p.trigPrice - p.mark); near(assert, eq, p.abs * p.trigPrice * p.mmr + o.notional * o.mmr, 1e-6, p.ticker); }
  // a jump past the bankruptcy price costs the liquidator the difference: 10 × (94 − x) > 47.5 from x < 89.25, so the
  // first 0.1 step past it is 10.8%
  const L = (side, price, bk, qty) => ({ posSide: side, price, bk, qty });
  assert.deepEqual(AN.liquidatorDrain([L('long', 95, 94, 10)], 100, 47.5), { down: 10.8, up: null });
  // a position the jump liquidates before its margin is gone pays the liquidator what was left, which covers the others
  assert.equal(AN.liquidatorDrain([L('long', 95, 94, 10), L('long', 90, 50, 10)], 100, 47.5).down, null, 'a gain of 10 × (x − 50) outweighs it');
  // shorts on a rise; an empty pool drains on any loss; none past max
  assert.deepEqual(AN.liquidatorDrain([L('short', 105, 106, 10)], 100, 47.5), { down: null, up: 10.8 });
  assert.equal(AN.liquidatorDrain([L('short', 105, 106.05, 10)], 100, 0).up, 6.1, 'an empty pool: any loss at all');
  assert.equal(AN.liquidatorDrain([L('long', 50, 49, 10)], 100, 47.5).down, null, 'over 30%: not within it');
  assert.equal(AN.liquidatorDrain([L('long', 50, 49, 10)], 100, 47.5, 60).down, 55.8);
});

test('drawdown and PnL ignore deposits and withdrawals', () => {
  // start 1,000; lose 100; deposit 500 (not a gain); lose 50; withdraw 400 (not a loss)
  const rows = [row(T0, 1000, 0), row(T0 + D, 900, -100), row(T0 + 2 * D, 1400, 0, { deposit: 500 }), row(T0 + 3 * D, 1350, -50), row(T0 + 4 * D, 950, 0, { withdrawal: 400 })];
  const st = AN.periodStats(null, rows, { iv: 'all', createdAt: T0 + D, now: T0 + 5 * D - 1 });
  near(assert, st.pnl, -150, 1e-9, 'PnL = trading only');
  near(assert, st.ddUsd, 150, 1e-9, 'drawdown in USD = trading losses since the peak');
  near(assert, st.deposits, 500, 1e-9); near(assert, st.withdrawals, 400, 1e-9);
  near(assert, st.roi, (-150 / (1000 + 500)) * 100, 1e-9, 'ROI on starting equity + deposits');
  // time-weighted: −100 on 1,000 (−10 %), then −50 on 1,400 (−3.57 %) compound to 13.21 %
  near(assert, st.ddPct, (1 - 0.9 * (1 - 50 / 1400)) * 100, 1e-9, 'drawdown % compounds the returns on the capital at the time'); near(assert, st.twr, -st.ddPct, 1e-9, 'and so does the trading return');
});

test('Sharpe uses the drawdown\'s base: paying in, topping up or withdrawing and paying in again does not change it', () => {
  // thirty days on $1,000 with small gains and losses; the same trading while everything but $1 is taken out on day 10 and
  // paid in again on day 11, and while the account is topped up tenfold on a day it trades
  const gain = (i) => (i % 3 === 0 ? -12 : i % 3 === 1 ? 20 : 6), of = (s, days) => AN.periodStats(null, s, { iv: 'all', createdAt: T0 + D, now: T0 + (days + 1) * D - 1 });
  const run = (flows) => {
    const s = [row(T0, 1000, 0)]; let eq = 1000;
    for (let i = 1; i <= 30; i++) { const f = flows[i] || {}, base = eq + (f.dep || 0), pnl = base > 1 ? (gain(i) / 1000) * base : 0, out = f.wd === 'all' ? base + pnl - 1 : 0; eq = base + pnl - out; s.push(row(T0 + i * D, eq, pnl, { deposit: f.dep || 0, withdrawal: out })); }
    return of(s, 30);
  };
  const plain = run({}); assert.ok(plain.sharpe > 1, 'a steady winner: ' + plain.sharpe);
  near(assert, run({ 15: { dep: 9000 } }).sharpe, plain.sharpe, 1e-9, 'a deposit on a trading day');
  const again = run({ 10: { wd: 'all' }, 11: { dep: 999 } }); near(assert, again.sharpe, plain.sharpe, 1e-9, 'withdrawn and paid in again');
  // the case it came from: $76 left, $9,996 paid in, $956 lost the same day is −9.5 %, not −1,259 %
  const s = [row(T0, 76, 0), row(T0 + D, 9116, -956, { deposit: 9996 })]; let eq = 9116; for (let i = 2; i <= 20; i++) { const g = i % 4 ? 90 : -40; eq += g; s.push(row(T0 + i * D, eq, g)); }
  const st = of(s, 20); assert.ok(st.pnl > 0 && st.sharpe > 0, `made ${st.pnl}, Sharpe ${st.sharpe}`);
  near(assert, st.ddPct, (956 / (76 + 9996)) * 100, 1e-9, 'the drawdown on the same base');
});

test('an account that only withdrew has no Sharpe: the fees of its withdrawals are no trading', () => {
  // thirty days on $10,000, $500 withdrawn on every sixth for a dollar each; and made on the first days
  const run = (days) => { let eq = 10000; const s = [row(T0, eq, 0)]; for (let i = 1; i <= 30; i++) { const out = i % 6 ? 0 : 500, pnl = (i <= days ? 20 + i : 0) - (out ? 1 : 0); eq += pnl - out; s.push(row(T0 + i * D, eq, pnl, { withdrawal: out })); } return AN.periodStats(null, s, { iv: 'all', createdAt: T0 + D, now: T0 + 31 * D - 1 }); };
  const idle = run(0); near(assert, idle.pnl, -5, 1e-9); assert.equal(idle.sharpe, null); assert.equal(run(AN.SHARPE.moved - 1).sharpe, null, 'too few days of trading beside them'); assert.ok(run(AN.SHARPE.moved).sharpe > 0, 'enough of them');
  // three days of one trade, $4.06 withdrawn on the first of them: that day made more than the fee, so it was traded on
  const trade = [[-1.0165, 4.06], [-0.0471, 0], [-0.3734, 0]], s = [row(T0, 100, 0)]; let eq = 100; for (let i = 1; i <= 30; i++) { const [pnl, out] = trade[i - 1] || [0, 0]; eq += pnl - out; s.push(row(T0 + i * D, eq, pnl, { withdrawal: out })); }
  assert.ok(AN.periodStats(null, s, { iv: 'all', createdAt: T0 + D, now: T0 + 31 * D - 1 }).sharpe < 0, 'a day with both');
  assert.deepEqual([[-1, 999], [-2, 50], [-0.5 - 0.5, 1], [-1, 0], [-1.01, 999], [1, 999], [0, 999], [-1, undefined]].map(([pnl, out]) => AN.feesAlone(pnl, out)), [true, true, true, false, false, false, false, false]);
});

test('Sharpe needs days, not only buckets: none for 24h, and one within chance is not coloured', () => {
  const H = U.HOUR, now0 = T0 + 50 * D - 1, last = (iv, ms, n) => AN.periodStats(null, Array.from({ length: n }, (_, i) => row(now0 + 1 - (n - i) * ms, 1000 + i, i % 2 ? 3 : -1, { deposit: i ? 0 : 1000 })), { iv, createdAt: now0 + 1 - n * ms, now: now0 }).sharpe;
  assert.equal(last('24h', H, 24), null, '24 hourly returns are one day'); assert.equal(last('7d', 2 * H, 12 * AN.SHARPE.days - 1), null); assert.ok(last('7d', 2 * H, 12 * AN.SHARPE.days) > 0);
  const now = T0 + 400 * D;
  near(assert, AN.sharpeError('7d', T0, now), Math.sqrt(365 / 7), 1e-9); near(assert, AN.sharpeError('30d', now - 10 * D, now), Math.sqrt(36.5), 1e-9, 'an account younger than the window');
  near(assert, AN.sharpeError('all', T0, now), Math.sqrt(365 / 400), 1e-9); assert.equal(AN.sharpeError('all', null, now), null, 'no age known');
  assert.equal(AN.sharpeStands(14, '7d', T0, now), false); assert.equal(AN.sharpeStands(-15, '7d', T0, now), true); assert.equal(AN.sharpeStands(null, '7d', T0, now), false);
});

test('what a rate needs to be ranked with the others: capital behind a return, positions behind a win rate, a Sharpe clear of chance on the side looked at', () => {
  const now = MD.util.now(), row = (equity, all, o) => ({ equity, createdAt: now - 100 * D, stats: { all, '24h': null }, ...o }), by = (r, key, desc = true) => AN.ranksBy(r, key, 'all', desc);
  // the capital: PnL ÷ ROI, or what is there now less the PnL (a flat account, and one that made cents)
  assert.equal(AN.capitalOf(row(12, { pnl: 10, roi: 500 }), 'all'), 2); assert.equal(AN.capitalOf(row(0, { pnl: 2500, roi: 50 }), 'all'), 5000, 'what it withdrew counts');
  assert.equal(AN.capitalOf(row(250, { pnl: 0, roi: 0 }), 'all'), 250); assert.equal(AN.capitalOf(row(100.05, { pnl: 0.05, roi: 0.0549 }), 'all'), 100);
  for (const key of ['roi', 'ddPct']) {
    assert.equal(by(row(12, { pnl: 10, roi: 500 }), key), false, key + ': $2'); assert.equal(by(row(7500, { pnl: 2500, roi: 50 }), key), true, key + ': $5,000');
    assert.equal(by(row(96.73, { pnl: -3.27, roi: -3.27 }), key), true, key + ': the $100 it deposited'); assert.equal(by(row(95, { pnl: -4, roi: -4.0404 }), key), false, key + ': $99');
    assert.equal(by(row(250, { pnl: 0, roi: 0 }), key), true, key + ': flat'); assert.equal(by(row(20, { pnl: 0, roi: 0 }), key), false, key + ': flat, on $20');
  }
  // nothing traded: the fees of its withdrawals are no drawdown to rank by, whatever stands behind them
  const paid = row(5000, { pnl: -2, roi: -0.04, ddPct: 0.04, volume: 0, closed: 0 }); assert.equal(by(paid, 'ddPct', false), false); assert.equal(by(paid, 'roi'), true); assert.equal(by({ ...paid, openCount: 1 }, 'ddPct', false), true, 'it holds something');
  // positions closed in the interval; a row of an older build has the count of all time only
  assert.equal(by(row(9, { pnl: 1, roi: 1, closed: 1, winRate: 100 }), 'winRate'), false); assert.equal(by(row(9, { pnl: 1, roi: 1, closed: 10, winRate: 60 }), 'winRate'), true);
  assert.equal(by(row(9, { pnl: 1, roi: 1 }, { closedCount: 20 }), 'winRate'), true); assert.equal(AN.ranksBy(row(9, { pnl: 1, roi: 1 }, { closedCount: 20 }), 'winRate', '24h', true), false, 'no figures of that interval');
  // 100 days old: two standard errors are 3.8
  const sharpe = (v, equity = 5000) => row(equity, { pnl: 0, roi: 0, sharpe: v });
  assert.equal(by(sharpe(6), 'sharpe'), true); assert.equal(by(sharpe(3), 'sharpe'), false, 'within chance'); assert.equal(by(sharpe(6, 50), 'sharpe'), false, 'on $50');
  assert.equal(by(sharpe(-9), 'sharpe'), false, 'clearly bad is no place among the best'); assert.equal(by(sharpe(-9), 'sharpe', false), true, 'but among the worst'); assert.equal(by(sharpe(6), 'sharpe', false), false); assert.equal(by(sharpe(null), 'sharpe'), false);
});

test('losing a little and then withdrawing the rest is a small drawdown, not 100 %', () => {
  // 0xf92a…: deposited 184, lost 30.59, withdrew everything
  const st = AN.periodStats(null, [row(T0, 184, 0, { deposit: 184 }), row(T0 + D, 153.41, -30.59), row(T0 + 2 * D, 0, 0, { withdrawal: 153.41 })], { iv: 'all', createdAt: T0, now: T0 + 3 * D - 1 });
  near(assert, st.ddPct, (30.59 / 184) * 100, 1e-9);
  near(assert, st.ddUsd, 30.59, 1e-9);
});

test('book slippage walks the book from the mid; an order the book cannot absorb has no price', () => {
  const book = { asks: [[101, 10], [102, 10]], bids: [[99, 10], [98, 10]] };   // mid 100
  const buy = AN.bookSlippage(book, true, 1010 + 510);   // 10 @ 101, then 5 @ 102
  near(assert, buy.bps, ((1520 / 15 - 100) / 100) * 1e4, 1e-6, 'average price vs mid');
  const huge = AN.bookSlippage(book, true, 1e6);
  assert.equal(huge.bps, null); near(assert, huge.filled, 2030 / 1e6, 1e-9, 'share it could fill');
});

test('one minute of thin books moves no copy cost: the median of the day counts, and what the books say now stands beside it', () => {
  const book = (spread, size = 1e6) => ({ asks: [[100 + spread / 100, size]], bids: [[100 - spread / 100, size]] }), H = 3600000, now = Date.now(), day = (costs) => ({ [P_ID]: costs.map((x, i) => [now - (costs.length - i) * H / 2, x, x, x, x, x]) });
  const profile = (depth) => AN.buildCopyProfile({ positions: Array.from({ length: 5 }, (_, i) => closedPos(i, { totalIncreaseNotional: '3000' })), ref: cref, depth, decays: { drift1: 0, drift5: 0, n: 9 } });
  const after = (costs, spread) => { const depth = { [P_ID]: book(spread) }, kept = day(costs); AN.keepBooks(depth, kept, now); return { kept, c: profile(depth) }; };
  const one = after(Array(47).fill(2), 9); assert.equal(one.c.slipBps, 2, '47 books alike and one thin one'); assert.equal(one.c.slipOwnBps, 2, 'at the leader\'s own size too'); assert.equal(one.c.slipNowBps, 9); assert.equal(one.c.books, 48);
  assert.equal(after(Array(23).fill(2).concat(Array(24).fill(9)), 9).c.slipBps, 9, 'more than half of the day'); assert.equal(after([2, 4], 3).c.slipBps, 3);
  assert.deepEqual([after([], 9).c.slipBps, after([], 9).c.books], [9, 1], 'nothing kept yet: this build\'s own books'); assert.equal(profile({ [P_ID]: book(9) }).slipNowBps, undefined, 'books of no build: as they are');
  // two markets, each by its share of the positions; the count is that of the market with the fewest books
  const depth2 = { [P_ID]: book(9), q: book(6) }, ref2 = { byTicker: {}, byId: { ...cref.byId, q: { id: 'q', ticker: 'QUSD', displayTicker: 'Q-USD', takerFee: '0.00005' } } }; AN.keepBooks(depth2, { ...day([2, 2, 2, 2]), q: day([6])[P_ID] }, now);
  const two = AN.buildCopyProfile({ positions: [0, 1, 2, 3, 4].map((i) => closedPos(i, { productId: i < 3 ? P_ID : 'q', totalIncreaseNotional: '3000' })), ref: ref2, depth: depth2 }); near(assert, two.slipBps, 3.6, 1e-9, '(3 × 2 + 2 × 6) ÷ 5'); assert.equal(two.books, 2);
  // kept a day, one entry a build; what is older, from the future or no row of costs goes, and so does a market without any
  const kept = { [P_ID]: [[now - 25 * H, 5, 5, 5, 5, 5], [now - 23 * H, 1, 1, 1, 1, 1], [now + H, 5, 5, 5, 5, 5], [now - H, 5], 'x'], gone: [[now - 30 * H, 1, 1, 1, 1, 1]], odd: 7 }, depth = { [P_ID]: book(3) };
  AN.keepBooks(depth, kept, now); assert.deepEqual(kept, { [P_ID]: [[now - 23 * H, 1, 1, 1, 1, 1], [now, 3, 3, 3, 3, 3]] }); assert.deepEqual(depth[P_ID].day, { n: 2, now: [3, 3, 3, 3, 3], bps: [2, 2, 2, 2, 2] });
  // between two sizes on the line, under the first as the first, over the last by the book itself
  assert.deepEqual([100, 500, 1250, 2000, 12500, 50000, 50001].map((usd) => AN.costAt([1, 3, 5, 9, 20], usd)), [1, 1, 2, 3, 7, 20, null]);
  const big = { [P_ID]: book(3, 400) }; AN.keepBooks(big, {}, now); assert.equal(AN.buildCopyProfile({ positions: [closedPos(0, { totalIncreaseNotional: '60000' })], ref: cref, depth: big }).slipOwnBps, 60, 'its own $60,000: more than the book holds');
});

test('a larger order never costs less: 60 bps as soon as one side of the book cannot fill it, and at most', () => {
  const lame = { asks: [[100.1, 1e4]], bids: [[99.9, 30]] };   // the bids hold $2,997
  assert.deepEqual([500, 2000, 5000, 20000].map((usd) => Math.round(AN.oneWay(lame, usd) * 100) / 100), [10, 10, 60, 60]); assert.equal(AN.oneWay({ asks: [[102, 1e4]], bids: [[98, 1e4]] }, 500), 60); assert.equal(AN.oneWay({ asks: [], bids: [[1, 1]] }, 500), 60);
});

test('the score says which books its slippage comes from', () => {
  const note = (patch) => AN.copyScore(with_(patch)).parts.find((p) => p.key === 'slip').note;
  assert.match(note({ books: 48, slipNowBps: 9 }), /^2\.0 bps to enter \$2,000 at the median depth of 24 h/); for (const patch of [{}, { books: 1, slipNowBps: 2 }]) assert.match(note(patch), /^2\.0 bps to enter \$2,000 at today's depth/);
});

// a profile that is copyable on every count; each test breaks one thing and expects its limit
const good = () => ({ stats: { all: { pnl: 5000, roi: 25, ddPct: 8 } }, copy: { closed: 60, hold: { scalp: 2, intra: 10, swing: 40, long: 8 }, holdMed: 2 * D, tStat: 5, netTrimBps: 60, feesBps: 1, feeBps: 0.5, drift1: 2.5, weeksActive: 12, weeksPos: 10, liq: 0, top: 12, slipBps: 2, copySize: 2000, notMed: 3000, slipOwnBps: 3, depthOk: 100, notP90: 6000, lastAt: Date.now() - D, perWeek: 5, tenureD: 120 } });
const with_ = (patch, stats) => { const r = good(); Object.assign(r.copy, patch); if (stats) Object.assign(r.stats.all, stats); return r; };

test('copyability: results first; a profitable, steady account is Copyable and a bigger result scores higher', () => {
  const sc = AN.copyScore(good()); assert.equal(sc.verdict, 'Copyable'); assert.ok(sc.total >= AN.COPY.copyableAt, 'score ' + sc.total);
  assert.ok(AN.copyScore(with_({}, { pnl: 50000 })).total > AN.copyScore(with_({}, { pnl: 1000 })).total, 'more PnL, higher score');
  // a scalper with a thin edge but a big result stays copyable: friction is a fifth of the score, not a veto
  const busy = AN.copyScore(with_({ hold: { scalp: 50, intra: 10, swing: 0, long: 0 }, netTrimBps: 10, drift1: 2, tStat: 1 }, { pnl: 20000, roi: 60 }));
  assert.equal(busy.parts.find((p) => p.key === 'edge').v, 0.2, 'keeps 20%: 10 bps, 8 bps of costs');
  assert.equal(busy.verdict, 'Copyable', 'score ' + busy.total);
});

test('the word beside a score is that of the number shown: 60 is Copyable, 59 is not, 45 is with care, 44 is hard to copy', () => {
  const seen = new Set(); for (let pnl = 500; pnl < 12000; pnl += 1) for (const top of [12, 95]) { const sc = AN.copyScore(with_({ closed: 12, tStat: 1, weeksActive: 3, weeksPos: 1, hold: { scalp: 60, intra: 30, swing: 10, long: 0 }, netTrimBps: 12, drift1: 2.2, top }, { pnl, roi: pnl / 400, ddPct: 45 }));
    assert.equal(sc.verdict, sc.total >= AN.COPY.copyableAt ? 'Copyable' : sc.total >= AN.COPY.careAt ? 'Copy with care' : 'Hard to copy', `${sc.total} at $${pnl}`); seen.add(sc.total); }
  for (const at of [44, 45, 59, 60]) assert.ok(seen.has(at), 'a score of ' + at + ' was among them: ' + [...seen].sort((x, y) => x - y).join(' '));
});

test('copyability limits: only the hard ones cap the score, each with its reason; a small winner is listed, never Copyable', () => {
  const cases = [
    [with_({}, { pnl: -10 }), 30, /not profitable/],
    [with_({ lastAt: Date.now() - 45 * D }), 50, /no trade for 45 days/],
    [with_({}, { ddPct: 65 }), 50, /max drawdown/],
    [with_({ liq: 15 }), 50, /15 of 60 positions ended in liquidation/],
    [with_({}, { pnl: 120 }), AN.COPY.copyableAt - 1, /under \$500 made all-time/],
    [with_({ netTrimBps: 5, drift1: 2 }), AN.COPY.copyableAt - 1, /no measured gain for a copier: its costs take all/],
    [with_({ netTrimBps: -3 }), AN.COPY.copyableAt - 1, /no measured gain for a copier: the leader's positions make nothing/],
  ];
  for (const [row, at, why] of cases) {
    const sc = AN.copyScore(row);
    assert.ok(sc.total <= at, `${why}: ${sc.total} > ${at}`);
    assert.ok(sc.caps.some((x) => x.at === at && why.test(x.why)), `${why}: reason shown`);
  }
  assert.equal(AN.copyScore(with_({}, { pnl: -10 })).verdict, 'Losing so far');
  assert.notEqual(AN.copyScore(with_({}, { pnl: 120 })).verdict, 'Copyable');
  assert.equal(AN.copyScore(with_({ closed: 2 })), null, 'fewer than 3 closed: no score');
  assert.ok(AN.copyScore(with_({ closed: 3 })), '3 closed: scored');
  // the green label and the measurement beside it agree: however big the result, nothing kept is never Copyable; not measured caps nothing
  assert.notEqual(AN.copyScore(with_({ netTrimBps: 5, drift1: 2 }, { pnl: 1e6, roi: 500 })).verdict, 'Copyable');
  assert.equal(AN.copyScore(with_({ drift1: null }, { pnl: 1e6, roi: 500 })).caps.length, 0);
  // too few positions to tell skill from luck: never Copyable, whatever they made; from the tenth on no limit
  const few = AN.copyScore(with_({ closed: 9 }, { pnl: 1e6, roi: 500 })); assert.equal(few.verdict, 'Copy with care'); assert.ok(few.total < AN.COPY.copyableAt); assert.ok(few.caps.some((x) => /too few to tell skill from luck/.test(x.why)));
  assert.equal(AN.copyScore(with_({ closed: 10 }, { pnl: 1e6, roi: 500 })).verdict, 'Copyable');
  // no longer limits: a noisy mean, one jackpot, sizes beyond the books, a thin edge left
  for (const row of [with_({ closed: 10 }), with_({ tStat: 1.2 }), with_({ top: 70 }), with_({ depthOk: 30 }), with_({ netTrimBps: 12, drift1: 2.2 })]) assert.equal(AN.copyScore(row).caps.length, 0);
});

test('an account that holds nothing and has not traded for 14 days is never Copyable, however good its record; one with a position open is not quiet', () => {
  const at = (days, open = 0) => AN.copyScore(with_({ lastAt: Date.now() - days * D, open }, { pnl: 1e6, roi: 500 })), full = at(1).total; assert.ok(full > 90);
  assert.equal(at(13.7).total, full); assert.equal(at(13.7).caps.length, 0);
  for (const days of [14, 29]) { const sc = at(days + 0.7); assert.equal(sc.total, AN.COPY.copyableAt - 1); assert.equal(sc.verdict, 'Copy with care'); assert.match(sc.caps[0].why, new RegExp(`no trade for ${days} days and nothing open`)); assert.equal(at(days, 1).total, full, 'a position still open'); }
  assert.equal(at(31).total, 50); assert.deepEqual(at(31).caps.map((x) => x.why), ['no trade for 31 days'], 'the lower limit is the one shown');
  assert.equal(AN.quietDays({ closed: 5 }), 0, 'no trade on record: nothing to say'); near(assert, AN.quietDays({ lastAt: Date.now() - 20 * D, open: 0 }), 20, 0.01);
});

test('copyability: a leader without a positive per-position result says so in its friction; nothing capped keeps raw = total', () => {
  const sc = AN.copyScore(with_({ netTrimBps: -3 }));
  const edge = sc.parts.find((p) => p.key === 'edge'); assert.match(edge.note, /do not make money/); assert.equal(edge.v, 0, 'nothing to keep: a measured zero');
  assert.ok(sc.raw >= sc.total, `raw ${sc.raw} ≥ total ${sc.total}`);
  // costs above a thin result: none kept, said with both figures (a price move in the copier's favour is no gain)
  assert.match(AN.copyScore(with_({ netTrimBps: 0.1, drift1: -5 })).parts.find((p) => p.key === 'edge').note, /a copier's costs \(4\.0 bps a position\) are more than the leader makes \(0\.1 bps\)/);
  const plain = AN.copyScore(good()); assert.equal(plain.caps.length, 0); assert.equal(plain.raw, plain.total, 'nothing capped: raw = total');
});

test('copyability notes: what was made and what full marks take, a loss said as one, weeks by their first day', () => {
  const note = (r, key) => AN.copyScore(r).parts.find((p) => p.key === key).note;
  assert.equal(note(good(), 'profit'), 'all-time PnL +$5,000 ($10,000+ for full marks)'); assert.equal(note(with_({}, { pnl: -10 }), 'profit'), 'not profitable so far');
  assert.match(note(good(), 'dd'), /8\.0/); assert.match(note(good(), 'steady'), /weeks start Monday 00:00 UTC/);
});

// ---- the copy profile (AN.buildCopyProfile) on closed positions of $1,000 entry each
const P_ID = 'p';
const cref = { byTicker: {}, byId: { [P_ID]: { id: P_ID, ticker: 'PUSD', displayTicker: 'P-USD', takerFee: '0.00005' } } };
const closedPos = (i, o) => Object.assign({ id: 'x' + i, productId: P_ID, side: '0', size: '0', totalIncreaseQuantity: '10', totalDecreaseQuantity: '10', totalIncreaseNotional: '1000', totalDecreaseNotional: '1000', realizedPnl: '0', feesAccruedUsd: '0', positionFeeAccruedUsd: '0', fundingAccruedUsd: '0', createdAt: T0 + i * 3600000, updatedAt: T0 + i * 3600000 + 600000 }, o);
const atBps = (b) => String((b / 1e4) * 1000);   // a result in bps of the $1,000 entry, as USD
const tight = { asks: [[100.01, 1e6]], bids: [[99.99, 1e6]] };   // mid 100, 1 bps each side at any size

test('copy profile: winsorized from 10 positions, one position on each side at 20, the plain mean below 10', () => {
  const nine = [0, 1, 2, 3, 4, 5, 6, 7, 1000].map((b, i) => closedPos(i, { realizedPnl: atBps(b) }));
  const p9 = AN.buildCopyProfile({ positions: nine, ref: cref });
  assert.equal(p9.nTrim, 9); near(assert, p9.netTrimBps, Math.round(((28 + 1000) / 9) * 10) / 10, 1e-9, 'plain mean: the 1,000 stays');
  const twenty = [-500].concat(Array.from({ length: 18 }, (_, i) => i + 1), [500]).map((b, i) => closedPos(i, { realizedPnl: atBps(b) }));
  const p20 = AN.buildCopyProfile({ positions: twenty, ref: cref });
  assert.equal(p20.nTrim, 20);
  near(assert, p20.netTrimBps, (1 + 171 + 18) / 20, 1e-9, '−500 → 1 and 500 → 18: one clipped on each side');
  near(assert, p20.grossTrimBps, 9.5, 1e-9);
});

test('a blow-up counts in full and a jackpot does not: a copier counts on the lower of the two averages, and t is over every position', () => {
  const book = { depth: { [P_ID]: tight }, decays: { drift1: 0, drift5: 0, n: 10 } }, of = (list) => AN.buildCopyProfile(Object.assign({ positions: list.map((b, i) => closedPos(i, { realizedPnl: atBps(b) })), ref: cref }, book));
  const row = (c) => ({ stats: { all: { pnl: 50000, roi: 90, ddPct: 5 } }, copy: Object.assign(c, { lastAt: Date.now() }) });
  // 21 positions at +1 % and one at −40 %: "keeps 94 % of +1.00 %" for a copier who lost 0.86 % a position
  const blown = of(Array(21).fill(100).concat([-4000]));
  assert.equal(blown.netTrimBps, 100); assert.equal(blown.netMeanBps, -86.4); assert.deepEqual(blown.worst, { bps: -4000, t: 'P-USD', at: T0 + 21 * 3600000 + 600000 });
  assert.equal(AN.copyKeep(blown).kept, null); assert.equal(AN.copyKeep(blown).lead, -86.4); assert.equal(blown.leaderBps, -86.4); assert.equal(AN.copyScore(row(blown)).verdict, 'Copy with care');
  near(assert, blown.seBps, 186.4, 0.05); assert.equal(blown.tStat, -0.5, 'the mean of all 22 over its error'); assert.equal(AN.couldBeLuck(blown), true);
  // the other way round: one jackpot among small losses is no edge either
  const lucky = of(Array(21).fill(-20).concat([4000])); assert.ok(lucky.netMeanBps > 100); assert.equal(AN.copyKeep(lucky).lead, -20); assert.equal(AN.copyKeep(lucky).kept, null);
  // steady results: both averages alike, far from chance
  const steady = of(Array.from({ length: 22 }, (_, i) => 80 + (i % 3) * 20)); assert.ok(steady.tStat > 20); assert.equal(AN.couldBeLuck(steady), false); assert.equal(AN.copyScore(row(steady)).verdict, 'Copyable');
  assert.equal(AN.couldBeLuck({ tStat: null }), false); assert.equal(AN.couldBeLuck({ tStat: 1.9 }), true); assert.equal(AN.couldBeLuck({ tStat: 2 }), false);
  assert.equal(AN.copyKeep({ netTrimBps: 60, feesBps: 1, feeBps: 0.5, slipBps: 1, drift1: 0 }).lead, 60, 'a snapshot from before the plain average was kept');
});

test('no return is shown on capital of a dollar or less: cents would make thousands of percent', () => {
  const roi = (deposits, pnl) => AN.periodStats({ from: T0, opening: 0, deposits, withdrawals: 0, pnl }, [], { iv: 'all', createdAt: T0, now: T0 + D }).roi;
  assert.equal(roi(1, 40), null); assert.equal(roi(0.2, 40), null); near(assert, roi(2, 1), 50, 1e-9);
});

// ---- what the label would have been, and what a copier made since (AN.pastLabels)
const NOW = Date.UTC(2026, 11, 24, 15, 40), today = Date.UTC(2026, 11, 24);
const at = (days, h = 12) => today - days * D + h * 3600000;
/** 12 positions of 60 to 80 days ago that made 1 % each, $20 a day on $1,000 put in, and what a test adds */
const past = (more = [], o = {}) => {
  const was = MD.util.now; MD.util.now = () => NOW; try {
    const positions = Array.from({ length: 12 }, (_, i) => closedPos(i, { createdAt: at(80 - i), updatedAt: at(79 - i), realizedPnl: atBps(100 + i % 3) })).concat(more);
    const daily = Array.from({ length: 90 }, (_, i) => ({ t: today - (90 - i) * D, pnl: 20, equity: 1000 + 20 * (i + 1), deposit: i ? 0 : 1000, withdrawal: 0, volume: 1000 })).map(o.day || ((b) => b));
    const list = Object.assign(o.positions || positions, o.cut ? { truncated: true } : {});
    return AN.buildCopyProfile(Object.assign({ positions: list, daily, equity: 2800, createdAt: at(90), ref: cref, depth: { [P_ID]: tight }, decays: { drift1: 1, drift5: 1, n: 24, offUsd: 0, off: [] } }, o.with)).past;
  } finally { MD.util.now = was; }
};
const opened = (i, days, bps, o) => closedPos(100 + i, Object.assign({ createdAt: at(days), updatedAt: at(days - 1), realizedPnl: atBps(bps) }, o));

test('what a copier made since an earlier day, by hand: every position opened since at $2,000 each, after today\'s costs, one still open at the market price', () => {
  // in and out: 1 bps of fees beyond the leader's none, 2 of slippage, 2 of delay. 200 and −50 bps closed; 40 open, less 10 of funding and 5 of position fees not settled yet
  const got = past([opened(1, 20, 200), opened(2, 18, -50), opened(3, 10, 0, { size: '10', totalDecreaseQuantity: '0', totalDecreaseNotional: '0', unrealizedPnl: atBps(40), fundingUsd: atBps(10), positionFeeUsd: atBps(5), updatedAt: at(2) })]);
  assert.deepEqual(got.map((x) => [x.d, x.v, x.n, x.open, x.usd]), [[14, 'Copyable', 1, 1, 4], [30, 'Copyable', 3, 1, 32], [45, 'Copyable', 3, 1, 32]]);   // (25 − 5) and (195 − 55 + 20) bps of $2,000
  assert.equal(past([opened(1, 14, 100, { createdAt: at(14, 0) })])[0].n, 0, 'the day begins at 00:00 UTC, and what was opened by then was there'); assert.equal(past([opened(1, 14, 100, { createdAt: at(14, 0) + 1 })])[0].n, 1);
  // $1,000 (this leader's size) costs 1 bps in this book, the $2,000 the result is said for 50.5: 200 less 1 of fees, 101 of slippage and 2 of delay
  const step = { asks: [[100.01, 9.999], [101, 1e6]], bids: [[99.99, 10.001], [99, 1e6]] }, thin = past([opened(1, 20, 200)], { with: { depth: { [P_ID]: step } } }); near(assert, thin.find((x) => x.d === 30).usd, 19, 1);
});

test('the label of an earlier day knows nothing of what came after it: not a result, not a loss, not how an open position ended', () => {
  const label = (more, o) => past(more, o).map((x) => [x.d, x.score, x.v]), plain = label([opened(1, 50, 0, { updatedAt: at(12) })]), of = (l, d) => l.find((x) => x[0] === d);
  assert.deepEqual(plain.map((x) => x[2]), ['Copyable', 'Copyable', 'Copyable']);
  // the position open on each of the three days ends in a loss of all it had, a liquidation; the account loses everything from the first of these days on; 40 more positions lose
  const ruin = [opened(1, 50, -10000, { updatedAt: at(12), isLiquidated: true })].concat(Array.from({ length: 40 }, (_, i) => opened(2 + i, 13 - i / 4, -900)));
  assert.deepEqual(label(ruin, { day: (b) => (b.t >= at(14, 0) ? Object.assign(b, { pnl: -400, equity: 5 }) : b) }), plain);
  // and what was known is used: a loss before the day takes the label from that day on
  const bad = label([opened(1, 50, 0, { updatedAt: at(12) }), ...Array.from({ length: 12 }, (_, i) => opened(2 + i, 40 - i / 2, -900))]); assert.equal(of(bad, 45)[2], 'Copyable'); assert.notEqual(of(bad, 30)[2], 'Copyable'); assert.equal(of(bad, 45)[1], of(plain, 45)[1]);
  // quiet then: no trade for 20 days and nothing open; the same with a position open is not
  const still = (b) => (b.t >= at(65, 0) ? Object.assign(b, { volume: 0 }) : b), quiet = (more) => of(label(more, { day: still }), 45)[2];
  assert.notEqual(quiet([]), 'Copyable'); assert.equal(quiet([opened(1, 66, 0, { updatedAt: at(12) })]), 'Copyable'); assert.notEqual(quiet([opened(1, 44, 0, { updatedAt: at(12) })]), 'Copyable', 'that it would trade again was not known'); assert.equal(of(label([]), 45)[2], 'Copyable', 'the days\' volume shows it was trading');
  // gains off the market count from the day they were made; a sum without its days always
  const off = (list, sum) => label([], { with: { decays: { drift1: 1, drift5: 1, n: 24, offUsd: sum, off: list } } }).map((x) => x[2] === 'Copyable');
  assert.deepEqual(off([[at(20), 900]], 900), [false, true, true]); assert.deepEqual(off([], 900), [false, false, false]); assert.deepEqual(off([[at(5), 900]], 900), [true, true, true]);
  // the exchange measures a drawdown at each hour's end, the days here only at theirs: its figure counts from the day its lowest point was behind
  const fell = (days) => label([], { with: { perf: { dd: 70, trough: days == null ? null : at(days, 0) } } }).map((x) => x[2] === 'Copyable'); assert.deepEqual(fell(30), [false, false, true]); assert.deepEqual(fell(29), [false, true, true]); assert.deepEqual(fell(null), [true, true, true]);
});

test('no label of the past where there was no score, where copying costs are not measured, and where the position list is cut off', () => {
  const young = Array.from({ length: 12 }, (_, i) => opened(i, 25 - i / 2, 100)); assert.deepEqual(past([], { positions: young }).map((x) => x.d), [14], 'on the exchange for 25 days');
  assert.equal(past([], { with: { decays: null } }), undefined); assert.equal(past([], { with: { depth: null } }), undefined); assert.equal(past([], { cut: true }), undefined);
  assert.equal(past([], { with: { asOf: NOW } }), undefined, 'the profile of an earlier day has none of its own');
});

test('how the page would have done, over the traders it lists: called, traded on, made money for a copier, and the sum', () => {
  let i = 0; const row = (list, o) => Object.assign({ sid: 'r' + (++i), account: '0x' + String(i).padStart(40, '0'), volumeAll: 1, stats: { all: { pnl: 1 } }, copy: { past: list } }, o), day = (v, n, usd, open = 0, d = 30) => ({ d, score: 70, v, n, open, usd });
  const rows = [row([day('Copyable', 10, 300, 1), day('Copyable', 2, 5, 0, 14)]), row([day('Copyable', 3, -120)]), row([day('Copyable', 0, 0)]), row([day('Copy with care', 50, 9999)]), row(null), row([day('Copyable', 5, 9999)], { inactive: true }), { sid: 'x', copy: null }];
  assert.deepEqual(AN.track(rows), { size: 2000, days: [{ d: 14, called: 1, traded: 1, up: 1, n: 2, open: 0, usd: 5 }, { d: 30, called: 3, traded: 2, up: 1, n: 13, open: 1, usd: 180 }, { d: 45, called: 0, traded: 0, up: 0, n: 0, open: 0, usd: 0 }] });
});

test('copy profile: the 90th percentile by nearest rank, weeks from Monday 00:00 UTC', () => {
  const ten = Array.from({ length: 10 }, (_, i) => closedPos(i, { totalIncreaseNotional: String((i + 1) * 100) }));
  const p = AN.buildCopyProfile({ positions: ten, ref: cref });
  assert.equal(p.notP90, 900, 'the 9th of 10, not the largest'); assert.equal(p.notMed, 550);
  // Sat 26 and Sun 27 Sep 2026 against Mon 28 and Tue 29: two weeks, one profitable (Thursday weeks made it one)
  const MON = Date.UTC(2026, 8, 28); assert.equal(new Date(MON).getUTCDay(), 1);
  const day = (t, pnl) => ({ t, pnl, upnl: 0, volume: 100 });
  const w = AN.buildCopyProfile({ positions: ten, ref: cref, daily: [day(MON - 2 * D, 10), day(MON - D, 10), day(MON, -5), day(MON + D, -5)] });
  assert.equal(w.weeksActive, 2); assert.equal(w.weeksPos, 1);
  // a week with nothing but the fee of a withdrawal is none; one is, in which a position held moved, also beside a withdrawal, or something was traded
  const quiet = (week, pnl, withdrawal, volume = 0) => ({ t: MON + 7 * week * D, pnl, upnl: 0, volume, withdrawal }), weeks = (...days) => { const x = AN.buildCopyProfile({ positions: ten, ref: cref, daily: days }); return [x.weeksPos, x.weeksActive]; };
  assert.deepEqual(weeks(day(MON, 10), quiet(1, -1, 999), quiet(2, -2, 5000), quiet(3, 0, 0)), [1, 1]); assert.deepEqual(weeks(day(MON, 10), quiet(1, -3.5, 0), quiet(2, -1.73, 500), quiet(3, -1, 100, 50)), [1, 4]);
});

test('book slippage within a band: depth for big trades counts only the asks within 1% of the mid', () => {
  const book = { asks: [[100.5, 0.1], [110, 100]], bids: [[99.5, 100]] };   // mid 100: $10.05 within 1%, the rest 10% out
  const wide = AN.bookSlippage(book, true, 1005);
  assert.equal(wide.filled, 1, 'fills within 20%'); assert.ok(wide.bps > 100, 'at more than 1% on average');
  const near1 = AN.bookSlippage(book, true, 1005, 0.01);
  near(assert, near1.filled, 0.01, 1e-9); assert.equal(near1.bps, null);
  const p = AN.buildCopyProfile({ positions: Array.from({ length: 5 }, (_, i) => closedPos(i, { totalIncreaseNotional: '1005' })), ref: cref, depth: { [P_ID]: book } });
  assert.equal(p.depthOk, 1, '1% of a 90th-percentile order fills within 1%');
});

test('copy profile: position fees stay in the result; a copier\'s costs, never a gain, so it keeps at most all of it', () => {
  // 50 bps gross, 5 bps trading fees, 2 bps position fees: 43 bps kept
  const pos = Array.from({ length: 5 }, (_, i) => closedPos(i, { realizedPnl: atBps(50), feesAccruedUsd: atBps(5), positionFeeAccruedUsd: atBps(2) }));
  const decays = { drift1: 1, drift5: 2, n: 10 };
  const p = AN.buildCopyProfile({ positions: pos, ref: cref, depth: { [P_ID]: tight }, decays });
  near(assert, p.netTrimBps, 43, 1e-9); near(assert, p.feesBps, 5, 1e-9); near(assert, p.posFeeBps, 2, 1e-9);
  near(assert, p.feeBps, 0.5, 1e-9); near(assert, p.slipBps, 1, 1e-9);
  // the leader paid 5 bps in trading fees, a copier 1: not counted as a saving (a copier mirroring every fill pays as many)
  near(assert, p.copyBps, 43 - 2 * (1 + 1), 1e-9, 'slippage and drift in and out; the position fees stay in');
  near(assert, p.edgeLeft, Math.round((39 / 43) * 1000) / 10, 1e-9);
  // a thin result with the price turning in the copier's favour after the fills: not counted, nothing kept
  const thin = Array.from({ length: 5 }, (_, i) => closedPos(i, { realizedPnl: atBps(4.57), feesAccruedUsd: atBps(4.5) }));
  const q = AN.buildCopyProfile({ positions: thin, ref: cref, depth: { [P_ID]: tight }, decays: { drift1: -1, drift5: 0, n: 10 } });
  near(assert, q.leaderBps, 0.1, 1e-9); near(assert, q.copyBps, -1.9, 1e-9, 'the waterfall line from the rounded rows');
  assert.equal(q.edgeLeft, 0);
});

test('AN.copyKeep: what a copier keeps, from the waterfall\'s rounded rows; nothing in its favour counted, never above 100%', () => {
  assert.deepEqual(AN.copyKeep({ netTrimBps: 246.6, feesBps: 0.1, feeBps: 0.5, slipBps: 1, drift1: -1.6 }), { lead: 246.6, fees: 0.9, slip: 2, drift: 0, cost: 2.9, copier: 243.7, kept: 98.8 });
  const k = AN.copyKeep({ netTrimBps: 372.6, feesBps: 0.2, feeBps: 0.5, slipBps: 0.9, drift1: 147.9 });   // a bot: the price moves 148 bps in the minute after its fills
  assert.equal(k.cost, 298.4); assert.equal(k.copier, 74.2); assert.equal(k.kept, 19.9);
  assert.equal(AN.copyKeep({ netTrimBps: 1.7, feesBps: 1, feeBps: 0.5, slipBps: 0.8, drift1: -7.5 }).kept, 5.9, 'was 877% while a favourable move counted as a gain');
  assert.equal(AN.copyKeep({ netTrimBps: 2.3, feesBps: 1, feeBps: 0.5, slipBps: 0.8, drift1: 3.6 }).kept, 0, 'costs above the result: none kept');
  assert.equal(AN.copyKeep({ netTrimBps: -77.2, feesBps: 1, feeBps: 0.5, slipBps: 1, drift1: 2.8 }).kept, null, 'no result per position: nothing to keep');
  assert.equal(AN.copyKeep({ netTrimBps: 60, feesBps: 1, feeBps: 0.5, slipBps: 1 }), null, 'a part not measured');
});

test('price drift: exactly one and five minutes after the fill, a fill far off the oracle left out', async () => {
  const M = 60000, T = Math.floor((Date.now() - 3600000) / M) * M;   // a closed hour
  const closes = new Map([['P|' + T, 100.5], ['P|' + (T + M), 101], ['P|' + (T + 4 * M), 102], ['P|' + (T + 5 * M), 104]]);
  for (let k = 0; k < 10; k++) closes.set('BTC|' + (T + k * M), 81000);
  const candles = { at: async (tk, t) => { const v = closes.get(tk + '|' + Math.floor(t / M) * M); return v == null ? null : v; } };
  const ref = { byId: { p: { ticker: 'P' }, btc: { ticker: 'BTC' } } };
  const fills = [
    { productId: 'p', side: 0, price: '100', filled: '1', createdAt: T + 20000 },
    { productId: 'btc', side: 1, price: '1', filled: '0.00047', createdAt: T + 30000 },   // a market sell that hit a $1 bid
  ];
  const d = await AN.fillDrift(fills, ref, candles);
  assert.equal(d.n, 1, 'the $1 fill is left out');
  // 80 s after the minute start: a third of the way from the 100.5 close to the 101 close; 320 s: from 102 to 104
  near(assert, d.drift1, Math.round(((100.5 + 0.5 / 3 - 100) / 100) * 1e5) / 10, 1e-9);
  near(assert, d.drift5, Math.round(((102 + 2 / 3 - 100) / 100) * 1e5) / 10, 1e-9);
  // a fill whose five-minute mark falls in a minute that has not closed yet is not measured yet
  const fresh = await AN.fillDrift([{ productId: 'p', side: 0, price: '100', filled: '1', createdAt: Date.now() - 90000 }], ref, { at: async () => 100 });
  assert.equal(fresh.n, 0);
});

test('a candle host that fails or hangs costs a bounded number of requests and seconds, not hours', async () => {
  const A = MD.api, real = A.candles; const M = 60000, W = 3000 * M, T = Math.floor((Date.now() - 86400000 * 30) / W) * W;
  try {
    // down: a window that failed is not asked again; after three failed windows nothing more is asked
    let calls = 0; A.candles = async () => { calls++; throw new Error('HTTP 503'); };
    const c = AN.candleCache({});
    for (let i = 0; i < 20; i++) assert.equal(await c.at('P', T + i * M), null);
    assert.equal(calls, 1, 'one window, read once (it was read again on every lookup, three tries each)');
    for (let w = 1; w <= 6; w++) await c.at('P', T + w * W);
    assert.equal(calls, 3, 'after three failed windows the host is not asked again in this build'); assert.equal(c.failed(), 3);
    // hanging: the window is given up after CANDLE_WINDOW_MS, its retries included
    A.candles = (t, r, f, to, n, o) => new Promise((_, rej) => o.signal.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' }))));
    await withClock(async (pass) => { let got; AN.candleCache({}).at('P', T).then((v) => { got = v; }); await pass(AN.CANDLE_WINDOW_MS - 1); assert.equal(got, undefined); await pass(1); assert.equal(got, null, 'cut at the window limit'); });
    // the caller leaving still ends the lookup with its abort
    const ctl = new AbortController(); const p = AN.candleCache({ signal: ctl.signal }).at('P', T); ctl.abort();
    await assert.rejects(p, (e) => e.name === 'AbortError');
    // healthy: one request per window, closes by minute
    A.candles = async (t, r, f) => [{ t: f, c: 101 }, { t: f + M, c: 102 }];
    const w = AN.candleCache({}), told = []; await w.warm([['P', T], ['P', T + M], ['Q', T]], { tell: (n, all) => told.push(n + '/' + all) }); assert.deepEqual(told, ['0/2', '1/2', '2/2'], 'each window once'); assert.equal(await w.at('P', T + 30000), 101); assert.equal(w.size(), 2);
    const x = AN.candleCache({}); await x.warm([['P', T]], { stopped: () => true }); assert.equal(x.size(), 0, 'stopped');
    const h = AN.candleCache({}); assert.equal(await h.at('P', T + 30000), 101); assert.equal(await h.at('P', T + M + 5), 102); assert.equal(h.failed(), 0);
  } finally { A.candles = real; }
});

test('a market by its ticker, its asset or the asset\'s name, in any case; the one open for trading first', () => {
  const m = (base, status = 'ACTIVE', quote = 'USD') => ({ baseTokenName: base, ticker: base + quote, displayTicker: base + '-' + quote, status }), list = ['BTC', 'ETH', 'ENA', 'XAU', 'QQQ', 'SPY', 'NVDA', 'ANT'].map((b) => m(b)), of = (x, l = list) => { const p = AN.marketOf(x, l); return p && p.displayTicker; };
  for (const [text, ticker] of [['eth', 'ETH-USD'], ['ETH-USD', 'ETH-USD'], ['ethusd', 'ETH-USD'], ['eth/usd', 'ETH-USD'], [' Ether', 'ETH-USD'], ['gold', 'XAU-USD'], ['Nasdaq', 'QQQ-USD'], ['s&p 500', 'SPY-USD'], ['nvda', 'NVDA-USD'], ['Nvidia', 'NVDA-USD'], ['ant', 'ANT-USD'], ['Anthropic', 'ANT-USD']]) assert.equal(of(text), ticker, text);
  for (const text of ['', '-', 'usd', 'eth usd gold', 'bit', 'doge', '0x12', null]) assert.equal(of(text), null, String(text) + ': no market is guessed');
  assert.equal(of('ETH-USD', [m('ETH', 'HALTED'), m('ETH')]), 'ETH-USD'); assert.equal(AN.marketOf('eth', [m('ETH', 'HALTED', 'USDE'), m('ETH')]).status, 'ACTIVE'); assert.equal(AN.marketOf('eth', [m('ETH', 'HALTED')]).status, 'HALTED', 'its page says that it is not open');
  assert.equal(AN.marketName(m('XAG')), 'Silver'); assert.equal(AN.marketName(m('ANT')), 'Anthropic'); assert.equal(AN.marketName(m('NEW')), null, 'a ticker without a name here goes by itself');
});

test('market categories as Hyperliquid files them: a cross market is crypto; an mPerp an index, commodity, currency or pre-IPO by name, else a stock', () => {
  const cat = (base, mode = 'ISOLATED') => AN.marketCategory({ baseTokenName: base, marginMode: mode });
  assert.deepEqual(AN.MARKET_CATS.map(([k]) => k), ['crypto', 'stocks', 'indices', 'commodities', 'fx', 'preipo'], 'Hyperliquid\'s order: Crypto, then its Tradfi tabs');
  // Meridian's markets in October 2026
  for (const b of ['BTC', 'ETH', 'SOL', 'HYPE', 'NEAR', 'ZEC', 'VVV', 'ENA', 'LIT']) assert.equal(cat(b, 'CROSS'), 'crypto', b);
  assert.equal(cat('SPY'), 'indices', 'the S&P 500 (Hyperliquid: US500, SP500)'); assert.equal(cat('QQQ'), 'indices', 'the Nasdaq-100 (USTECH, XYZ100)');
  assert.equal(cat('XAU'), 'commodities', 'gold'); assert.equal(cat('xag'), 'commodities', 'silver, in any letter case');
  assert.equal(cat('EUR'), 'fx'); assert.equal(cat('OPENAI'), 'preipo');
  assert.equal(cat('TSLA'), 'stocks', 'an mPerp not named above'); assert.equal(cat('SMH'), 'stocks', 'a sector fund, as on Hyperliquid');
  assert.equal(cat('GAS', 'CROSS'), 'crypto', 'a cross market is crypto whatever its name'); assert.equal(AN.marketCategory({}), 'crypto');
});

test('size outside Meridian: a coin\'s CoinGecko cap at its price, metals, index funds and listed companies from the mark, the rest by their usual size', () => {
  const A = MD.api;
  const p = (base, mode = 'CROSS') => ({ baseTokenName: base, marginMode: mode });
  // CoinGecko's rows: the largest coin of each symbol counts; a symbol it does not return is null
  const caps = A.parseMarketCaps([{ symbol: 'lit', id: 'lighter', market_cap: 7.4e8, current_price: 2.96 }, { symbol: 'lit', id: 'litentry', market_cap: 3e7, current_price: 0.6 }, { symbol: 'btc', id: 'bitcoin', market_cap: 1.6e12, current_price: 81000 }], ['BTC', 'LIT', 'VVV']);
  assert.deepEqual(caps.LIT, { mcap: 7.4e8, price: 2.96, id: 'lighter' }); assert.equal(caps.VVV, null);
  assert.deepEqual(AN.marketSize(p('BTC'), caps, 81500), { usd: 1.6e12, src: 'coingecko' });
  // a coin of that symbol at another price is another coin: its last known size orders it instead
  assert.equal(AN.marketSize(p('LIT'), caps, 0.6).src, 'hint');
  assert.equal(AN.marketSize(p('VVV'), caps, 22).src, 'hint', 'not answered: the last known size');
  // gold and silver: the metal above ground at the mark
  const gold = AN.marketSize(p('XAU', 'ISOLATED'), null, 4000), silver = AN.marketSize(p('XAG', 'ISOLATED'), null, 50);
  assert.equal(gold.src, 'metal'); near(assert, gold.usd, 216265 * 32150.75 * 4000, 1);
  assert.ok(gold.usd > silver.usd);
  // indices by their companies\' value: the S&P 500 before the Nasdaq-100; nothing known: null
  assert.ok(AN.marketSize(p('SPY', 'ISOLATED')).usd > AN.marketSize(p('QQQ', 'ISOLATED')).usd);
  // an index fund at its mark: the value of its shares, still ranked by its index like any index market
  const spy = AN.marketSize(p('SPY', 'ISOLATED'), null, 768), qqq = AN.marketSize(p('QQQ', 'ISOLATED'), null, 719);
  assert.equal(spy.src, 'fund'); near(assert, spy.usd, 1066480000 * 768, 1); near(assert, qqq.usd, 674900000 * 719, 1);
  assert.ok(spy.order > qqq.order); assert.equal(spy.order, AN.marketSize(p('US500', 'ISOLATED')).usd, 'the same index as US500');
  // a company Meridian lists: its shares outstanding at the mark, held to the price and market cap companiesmarketcap.com gave on 30 December 2026
  const of = (b, mark, was) => AN.marketSize(p(b, 'ISOLATED'), null, mark, was); for (const [b, mark, said] of [['AAPL', 338.77, 4.923e12], ['NVDA', 136.32, 3.271e12], ['ANT', 151.57, 2.025e12]]) { const z = of(b, mark); assert.equal(z.src, 'stock', b); near(assert, z.usd, said, 1e10, b); near(assert, of(b, mark * 1.5).usd, z.usd * 1.5, 1, b + ' with its price'); }
  // one that lost a third or more within a day was split, whatever it stood at, and the count is of before; no price, or a company without a count: an order only
  for (const [b, mark, was] of [['ANT', 76, 152], ['AAPL', 500 / 3, 250], ['NVDA', 70, 700], ['QQQ', 334, 668], ['ANT', undefined], ['AAPL', 0, 340], ['TSLA', 400, 400]]) assert.equal(of(b, mark, was).src, 'hint', `${b} at ${mark} after ${was}`);
  for (const [b, mark, was] of [['ANT', 50, 52], ['ANT', 102, 152], ['NVDA', 178, 136], ['AAPL', 340, 0], ['AAPL', 340, null], ['SPY', 728, 735]]) assert.equal(of(b, mark, was).src, b === 'SPY' ? 'fund' : 'stock', `${b} at ${mark} after ${was}: its price, not a split`);
  assert.equal(AN.marketSize(p('ANT'), null, 0.4).src, 'hint', 'a coin of that ticker is no company');
  assert.deepEqual(['ANT', 'TSLA', 'NVDA', 'AAPL'].sort((a, b) => of(b).usd - of(a).usd), ['AAPL', 'NVDA', 'ANT', 'TSLA'], 'the same order without a price');
  assert.equal(AN.marketSize(p('NEWCOIN'), caps, 1), null);
  // Meridian\'s crypto markets in October 2026, without CoinGecko: the largest first
  const order = ['LIT', 'ENA', 'BTC', 'HYPE', 'SOL', 'ETH', 'ZEC', 'NEAR', 'VVV'].sort((a, b) => AN.marketSize(p(b)).usd - AN.marketSize(p(a)).usd);
  assert.deepEqual(order, ['BTC', 'ETH', 'SOL', 'ZEC', 'HYPE', 'NEAR', 'ENA', 'VVV', 'LIT']);
});

test('the market maker is known by its wallet, in any letter case, so the home page\'s top wallets leave it out', () => {
  assert.ok(AN.marketMaker({ account: '0x2F46C3FCE6BDA596C2771BCA618C4F69AE3E56B2', sid: 'any' }));
  assert.equal(AN.marketMaker({ account: '0xa6b9cf0000000000000000000000000000000000' }), null);
  assert.equal(AN.marketMaker({}), null); assert.equal(AN.marketMaker(null), null);
});

test('Meridian\'s own accounts are named by wallet (the liquidator, the fee collector) and flagged on their rows', async () => {
  const EX = '01a047c4-2be2-774c-ae58-1e45d2f2a99d', FEES = '01a047c4-2bd1-70db-9c88-6b93739534a5';
  const LIQ_W = '0x15982b91cfbcb0ef69d8d4c4c98c0003881917f7', FEES_W = '0xff68fda91b0e785b4aee674d3b428c4ab6d8eaa7';
  assert.equal(AN.known({ account: LIQ_W.toUpperCase().replace('0X', '0x') }).label, 'Meridian liquidator account');
  assert.equal(AN.known({ account: FEES_W }).label, 'Meridian fee collector');
  assert.equal(AN.known({ account: '0x2f46c3fce6bda596c2771bca618c4f69ae3e56b2' }).label, 'Market maker');
  assert.ok(AN.exchangeAccount({ account: FEES_W })); assert.equal(AN.marketMaker({ account: FEES_W }), null);
  // a row with no wallet: only the liquidator's subaccount id is known
  assert.ok(AN.exchangeAccount({ sid: EX })); assert.equal(AN.exchangeAccount({ sid: FEES }), null); assert.equal(AN.exchangeAccount(null), null);
  // an empty account takes the inactive path, so no archive is needed; the flags are set either way
  const A = MD.api, saved = { balances: A.balances, openPositions: A.openPositions, totalVolume: A.totalVolume };
  Object.assign(A, { balances: async () => [], openPositions: async () => [], totalVolume: async () => 0 });
  try {
    const ref = { byId: {}, active: [] };
    const row = await AN.buildLeaderboardRow({ id: EX, account: LIQ_W, createdAt: T0 }, ref, {}, {});
    assert.equal(row.exchange, true); assert.equal(row.role, 'Meridian liquidator account'); assert.equal(row.inactive, true);
    const fees = await AN.buildLeaderboardRow({ id: FEES, account: FEES_W, createdAt: T0 }, ref, {}, {});
    assert.equal(fees.exchange, true); assert.equal(fees.role, 'Meridian fee collector');
    const other = await AN.buildLeaderboardRow({ id: 'x', account: '0x' + '1'.repeat(40), createdAt: T0 }, ref, {}, {});
    assert.equal('exchange' in other, false, 'an ordinary row gains no field'); assert.equal('role' in other, false);
  } finally { Object.assign(A, saved); }
});

test('a total volume that cannot be read is unknown, not 0: an account that traded is never blanked as inactive', async () => {
  const A = MD.api, saved = { balances: A.balances, openPositions: A.openPositions, totalVolume: A.totalVolume, positions: A.positions, performance: A.performance, history: A.history };
  Object.assign(A, { balances: async () => [], openPositions: async () => [], totalVolume: async () => { throw new A.ApiError(503, 'Service Unavailable', 'u'); }, positions: async () => [], performance: async () => null, history: async () => [] });
  try {
    const sa = { id: 's', account: '0x' + '2'.repeat(40), createdAt: T0 }, ref = { byId: {}, active: [] };
    const row = await AN.buildLeaderboardRow(sa, ref, {}, {});
    assert.equal(row.inactive, false, 'unread: built in full'); assert.equal(row.volumeAll, null);
    A.totalVolume = async () => 0;
    assert.equal((await AN.buildLeaderboardRow(sa, ref, {}, {})).inactive, true, 'read as 0 with nothing held: inactive');
  } finally { Object.assign(A, saved); }
});

test('copy profile: leverage on the equity the account traded with, none past the exchange\'s highest; no t without noise', () => {
  const ten = Array.from({ length: 10 }, (_, i) => closedPos(i, { realizedPnl: atBps(10 + (i % 3)) }));   // $1,000 positions
  const day = (t, equity, volume) => ({ t, pnl: 0, equity, volume });
  // traded on $500 (two active days), withdrew down to $1: 2× on the equity traded with, not 1,000×
  const daily = [day(T0, 500, 2000), day(T0 + D, 500, 1000), day(T0 + 2 * D, 1, 0)];
  assert.equal(AN.buildCopyProfile({ positions: ten, ref: cref, daily, equity: 1 }).lev, 2);
  assert.equal(AN.buildCopyProfile({ positions: ten, ref: cref, equity: 400 }).lev, 2.5, 'no active day on record: the equity now');
  assert.equal(AN.buildCopyProfile({ positions: ten, ref: cref, equity: 1 }).lev, null, '1,000× is past any market\'s leverage: no figure');
  const capped = Object.assign({}, cref, { products: [{ openMarketInitialMargin: '0.02' }, { openMarketInitialMargin: '0.04' }] });
  assert.equal(AN.buildCopyProfile({ positions: ten, ref: capped, equity: 25 }).lev, 40);
  assert.equal(AN.buildCopyProfile({ positions: ten, ref: capped, equity: 19 }).lev, null, 'past 50×, the highest here');
  // results all alike: no spread to measure against, so no t (it came out in the billions)
  const same = Array.from({ length: 6 }, (_, i) => closedPos(i, { realizedPnl: String(0.26 + i * 1e-12) }));
  assert.equal(AN.buildCopyProfile({ positions: same, ref: cref }).tStat, null);
  const t = AN.buildCopyProfile({ positions: ten, ref: cref }).tStat;
  assert.ok(Number.isFinite(t) && Math.abs(t) <= 99.9, String(t));
});

test('a closed position\'s net: its result less trading fees, funding paid and position fees', () => {
  assert.equal(AN.positionStats([{ size: '0', side: 0, totalDecreaseQuantity: '1', realizedPnl: '10', feesAccruedUsd: '1', fundingAccruedUsd: '2', positionFeeAccruedUsd: '3' }]).totalNet, 4);
});
