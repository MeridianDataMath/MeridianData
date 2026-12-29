// The account page against Meridian's app: the account state as the app shows it (available never below 0 per pool,
// leverage on the balance, margin ratio = maintenance ÷ equity), the window its volume counts, and the order book's centre
// and Total. (Its PnL, return, drawdown and win rate: tests/performance.test.mjs.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, near } from './_load.mjs';

const MD = load(['js/util.js', 'js/api.js', 'js/analytics.js']);
const AN = MD.analytics, U = MD.util, A = MD.api;
const H = U.HOUR, D = U.DAY;

test('position-fee charges: 5-hour windows back from the next whole hour, boundary rows kept once, null when a window is cut short', async () => {
  const page = A.page, calls = [];
  // the stub serves one charge every 15 minutes from startTime to endTime (or now), both ends inclusive like the archive
  A.page = async (base, p, params) => {
    calls.push(Object.assign({ at: Date.now(), path: p }, params));
    const out = []; const end = params.endTime == null ? Date.now() : params.endTime; const Q = 15 * 60000;
    for (let t = Math.ceil(params.startTime / Q) * Q; t <= end; t += Q) out.push({ positionId: 'p1', time: t + 88, positionFeeCharge: '0.5' });
    if (params.startTime % Q === 0 && params.startTime > 0) out.unshift({ positionId: 'p1', time: params.startTime - Q + 88, positionFeeCharge: '0.5' });   // the 5-minute bucket before the start comes back too
    return out;
  };
  try {
    const start = Date.now() - 2 * D;
    const rows = await A.positionFeeCharges('sid', start);
    assert.ok(calls.every((c) => c.path === '/v1/subaccount/position-fee'));
    assert.ok(calls.length >= 10, 'two days in windows of 5 hours');
    assert.equal(calls.filter((c) => c.endTime == null).length, 1, 'only the newest window ends at the archive\'s own clock');
    for (const c of calls) { const span = (c.endTime == null ? c.at : c.endTime) - c.startTime; assert.ok(span > 0 && span <= 5 * H, 'span ' + span); }
    assert.ok(Math.min(...calls.map((c) => c.startTime)) <= start, 'reaches back to start');
    const keys = rows.map((r) => r.positionId + '|' + r.time);
    assert.equal(new Set(keys).size, keys.length, 'no row twice');
    for (let i = 1; i < rows.length; i++) assert.ok(rows[i].time > rows[i - 1].time, 'ascending');
    // o.end bounds the rows
    const end = Date.now() - D;
    const early = await A.positionFeeCharges('sid', start, { end });
    assert.ok(early.length && early.every((r) => r.time < end));
    // a window with more rows than are read: no partial list
    A.page = async () => Object.assign([], { truncated: true });
    assert.equal(await A.positionFeeCharges('sid', Date.now() - 6 * H), null);
  } finally { A.page = page; }
});

test('account state as Meridian\'s app: available never below 0 per pool, leverage on the balance, margin ratio = maintenance ÷ equity', () => {
  const USD = '0xusd', XT = '0xxau';
  const ref = { byId: {
    btc: { id: 'btc', displayTicker: 'BTC-USD', quoteTokenAddress: USD, quoteTokenName: 'USD', maxLeverage: 10, takerFee: '0.00005' },
    xau: { id: 'xau', displayTicker: 'XAU-USD', quoteTokenAddress: XT, quoteTokenName: 'XAU', maxLeverage: 20, takerFee: '0.00005' },
  } };
  const balances = [{ tokenAddress: USD, tokenName: 'USD', amount: '100', available: '-20', totalUsed: '50' }, { tokenAddress: XT, tokenName: 'XAU', amount: '1000', available: '300', totalUsed: '200' }];
  const positions = [
    { productId: 'btc', size: '0.01', cost: '800', fundingUsd: '0', positionFeeUsd: '0' },
    { productId: 'xau', size: '1', cost: '4000', fundingUsd: '5', positionFeeUsd: '30' },
  ];
  const a = AN.accountState({ balances, positions, ref, prices: { btc: { oraclePrice: '81000' }, xau: { oraclePrice: '4010' } } });
  near(assert, a.available, 300, 1e-9, 'the cross pool\'s −20 counts as 0, as the app clamps each pool');
  const usd = a.pools.find((p) => p.name === 'USD'), xau = a.pools.find((p) => p.name === 'XAU');
  near(assert, usd.available, 0, 1e-9);
  near(assert, usd.equity, 100 + 10, 1e-9); near(assert, xau.equity, 1000 + 10 - 5 - 30, 1e-9, 'net of unsettled funding and position fee');
  near(assert, a.unsettledPositionFee, 30, 1e-9); near(assert, a.unsettledFunding, 5, 1e-9);
  const mmU = 810 * (1 / 20 + 0.00005), mmX = 4010 * (1 / 40 + 0.00005);
  near(assert, usd.marginRatio, mmU / 110, 1e-12); near(assert, xau.marginRatio, mmX / 975, 1e-12);
  near(assert, a.mm, mmU + mmX, 1e-9); near(assert, a.marginRatio, (mmU + mmX) / 1085, 1e-12, 'all pools: maintenance ÷ equity');
  near(assert, a.leverage, 4820 / 1100, 1e-12, 'notional ÷ balance'); near(assert, a.leverageEquity, 4820 / 1085, 1e-12, 'notional ÷ equity');
  // Meridian's Unrealized P&L is gross, the site's net figure takes the unsettled funding and position fee off
  near(assert, a.grossUpnl, 20, 1e-9); near(assert, a.upnl, 20 - 5 - 30, 1e-9); near(assert, xau.grossUpnl, 10, 1e-9);
  // its P&L %: the price move since the entry, no leverage (BTC 80,000 → 81,000 is +1.25%, not ×10)
  const btc = a.positions.find((r) => r.ticker === 'BTC-USD');
  near(assert, btc.pnlPct, 1.25, 1e-9); near(assert, btc.roe, (10 / (810 / 10)) * 100, 1e-9, 'the site\'s return on initial margin stays');
  const short = AN.accountState({ balances: [], positions: [{ productId: 'btc', size: '-0.02', cost: '1600', fundingUsd: '0', positionFeeUsd: '0' }], ref, prices: { btc: { oraclePrice: '72000' } } }).positions[0];
  near(assert, short.upnl, 160, 1e-9); near(assert, short.pnlPct, 10, 1e-9, 'a short gains on the fall');
  // the app's edge cases: nothing held → 0; equity at or under 0 → 1 (it prints "100%+")
  assert.equal(AN.marginRatio(0, 100), 0); assert.equal(AN.marginRatio(5, 0), 1); assert.equal(AN.marginRatio(5, -3), 1); near(assert, AN.marginRatio(5, 20), 0.25, 1e-12);
  const empty = AN.accountState({ balances: [balances[0]], positions: [], ref, prices: {} });
  assert.equal(empty.marginRatio, null, 'no position: no ratio'); assert.equal(empty.pools[0].marginRatio, null); assert.equal(empty.leverage, 0);
  assert.equal(AN.accountState({ balances: [], positions: [], ref, prices: {} }).leverage, null, 'no balance: no leverage');
});

test('the leverage Meridian\'s app offers: 1 ÷ the initial margin (BTC 50×, not the product\'s maxLeverage 100), an mPerp\'s closed figure while closed', () => {
  // the products as the API sent them on 2026-10-21; the app showed BTC at 50×
  const btc = { marginMode: 'CROSS', maxLeverage: 100, openMarketInitialMargin: '0.02', closedMarketInitialMargin: '0.02', maintenanceMargin: '0.005' };
  assert.deepEqual(AN.productMargin(btc), { im: 0.02, lev: 50, imClosed: null, levClosed: null, mm: 0.005 });
  const qqq = { marginMode: 'ISOLATED', maxLeverage: 200, openMarketInitialMargin: '0.01', closedMarketInitialMargin: '0.04', maintenanceMargin: '0.0025' };
  assert.deepEqual(AN.productMargin(qqq), { im: 0.01, lev: 100, imClosed: 0.04, levClosed: 25, mm: 0.0025 });
  assert.equal(AN.productMargin({ marginMode: 'CROSS', maxLeverage: 50, openMarketInitialMargin: '0.05' }).lev, 20, 'SOL');
  assert.equal(AN.productMargin({ marginMode: 'ISOLATED', maxLeverage: 5, openMarketInitialMargin: '0.2', closedMarketInitialMargin: '0.2' }).levClosed, null, 'the same while closed: no second figure');
  // without an initial margin the app falls back on maxLeverage; one it cannot read makes it 1×; a share is rounded down
  assert.deepEqual(AN.productMargin({ maxLeverage: 10 }), { im: 0.1, lev: 10, imClosed: null, levClosed: null, mm: 0.05 });
  assert.equal(AN.productMargin({ maxLeverage: 100, openMarketInitialMargin: '0' }).lev, 1);
  assert.equal(AN.productMargin({ maxLeverage: 100, openMarketInitialMargin: '0.03' }).lev, 33);
  // the return on initial margin follows it: $10 on $810 of BTC at 2% is +61.7%, not +123% at 1%
  const ref = { byId: { btc: Object.assign({ id: 'btc', displayTicker: 'BTC-USD', quoteTokenAddress: '0xusd', quoteTokenName: 'USD', takerFee: '0.00005' }, btc) } };
  const r = AN.accountState({ balances: [], positions: [{ productId: 'btc', size: '0.01', cost: '800', fundingUsd: '0', positionFeeUsd: '0' }], ref, prices: { btc: { oraclePrice: '81000' } } }).positions[0];
  near(assert, r.roe, (10 / (810 * 0.02)) * 100, 1e-9); assert.equal(r.lev, 50);
  near(assert, r.mm, 810 * (0.005 + 0.00005), 1e-9, 'maintenance from the product\'s own field');
});

test('Max Order Size as Meridian\'s app shows it: 10% of the max position\'s value at the price, at most the per-order limit; its price range', () => {
  // its Market Configuration panel, 2026-10-21: BTC 2.41257 at an oracle price of 82,899, HYPE 2,000 (the limit), VVV 953.25
  const btc = { maxQuantity: '25', minQuantity: '0.00013', lotSize: '0.00001', maxPositionNotionalUsd: '2000000' };
  near(assert, AN.appMaxOrder(btc, 82899), 2.41257, 1e-9);
  assert.equal(AN.appMaxOrder({ maxQuantity: '2000', minQuantity: '0.13', lotSize: '0.01', maxPositionNotionalUsd: '2000000' }, 45), 2000);
  near(assert, AN.appMaxOrder({ maxQuantity: '5000', minQuantity: '0.39', lotSize: '0.01', maxPositionNotionalUsd: '250000' }, 26.226), 953.25, 1e-9);
  assert.equal(AN.appMaxOrder(btc, 0), 25, 'no price: the per-order limit');
  assert.equal(AN.appMaxOrder(Object.assign({}, btc, { maxPositionNotionalUsd: '1' }), 82899), 0.00013, 'never below the smallest order');
  // "Enter 1 to 10,078,803 in steps of 1": the max price itself is not accepted
  assert.deepEqual(AN.appPriceRange({ minPrice: '1', maxPrice: '10078804', tickSize: '1' }), { lo: 1, hi: 10078803 });
  assert.deepEqual(AN.appPriceRange({ minPrice: '0.1', maxPrice: '1004602', tickSize: '0.1' }), { lo: 0.1, hi: 1004601.9 });
  assert.deepEqual(AN.appPriceRange({ minPrice: '0.00001', maxPrice: '100', tickSize: '0.00001' }), { lo: 0.00001, hi: 99.99999 });
});

test('order book as Meridian\'s: the mid in the centre, Total the size from the touch in the base asset at its lot size', () => {
  // BTC at 20:15:27 UTC: bid 85,658, ask 85,675
  const m = AN.bookMid(85675, 85658);
  near(assert, m.mid, 85666.5, 1e-9); assert.equal(U.fmtPrice(m.mid, '1'), '85,667', 'at the tick\'s decimals, half up as the app rounds');
  assert.equal(U.fmtPct(m.spreadPct, { dp: 2 }), '0.02%');
  assert.deepEqual(AN.bookMid(null, 85658), { mid: null, spreadPct: null }, 'a side empty');
  // the third ask level out: the app's Total 1.16725 BTC; the levels' value 100,024.10
  const asks = AN.bookDepth([[85680, 0.52526], [85693, 0.11673], [85704, 0.52526]]);
  assert.equal(U.fmtQty(asks[2].c, '0.00001'), '1.16725');
  near(assert, asks[2].usd, 85680 * 0.52526 + 85693 * 0.11673 + 85704 * 0.52526, 1e-6);
  assert.equal(U.fmtUsd(asks[2].usd), '$100,024.10');
  assert.equal(U.fmtQty(1.19645, '0.00001'), '1.19645', 'a level at the lot size, not rounded to 4 dp');
  assert.deepEqual(AN.bookDepth(null), []);
});

// ---- Meridian's Trade Stats volume (AN.appWindow), TP / SL and Closed P&L as its app shows them ----
test('Meridian\'s windows: 24h from the start of the hour a day ago, 7D and 30D from the UTC day holding the hour 7 or 30 days ago', () => {
  const now = Date.UTC(2026, 9, 5, 20, 17);
  assert.deepEqual(AN.appWindow('24h', 0, now), { from: Date.UTC(2026, 9, 4, 20), unit: H, all: false });
  assert.deepEqual(AN.appWindow('7d', 0, now), { from: Date.UTC(2026, 8, 28), unit: D, all: false });
  assert.deepEqual(AN.appWindow('30d', 0, now), { from: Date.UTC(2026, 8, 5), unit: D, all: false });
  assert.deepEqual(AN.appWindow('all', Date.UTC(2026, 8, 20, 13), now), { from: Date.UTC(2026, 8, 20), unit: D, all: true });
});

test('the volume of a window: every bucket from its first hour or UTC day on, the same in 2-hour buckets as in days', async () => {
  // (in the first six minutes of an hour, and of a UTC day, the reading begins a bucket earlier, which the page leaves out)
  const history = A.history, clock = Date.now, today = Math.floor(clock() / U.DAY) * U.DAY; let now = 0, asked = []; Date.now = () => now;
  // 7 traded in every hour: a bucket holds what was traded in it so far
  A.history = async (kind, sid, o) => { asked.push([kind, o.resolution]); const ms = A.RES[o.resolution].ms, rows = []; for (let t = Math.floor(o.start / ms) * ms; t <= now; t += ms) rows.push({ time: t, volumeUsd: String(7 * (Math.min(t + ms, now) - t) / H) }); return rows; };
  try {
    for (now of [today + 20000, today + 4 * H + 60000, today + 13 * H + 27 * 60000, today + 24 * H - 1000]) {
      const at = new Date(now).toISOString().slice(11, 19) + ' ', from = (iv) => AN.appWindow(iv, 0, now).from; asked = [];
      const sum = async (iv, o) => U.sum((await AN.volumeRows('s', iv, 0, o)).filter((b) => b.t >= from(iv)), (b) => b.volume), since = (iv) => 7 * (now - from(iv)) / H;
      for (const iv of ['24h', '7d', '30d']) near(assert, await sum(iv), since(iv), 1e-6, at + iv);
      near(assert, await sum('7d', { resolution: 'day1' }), since('7d'), 1e-6, at + 'the 7 days in whole days');
      assert.deepEqual(asked, [['volume', 'hour1'], ['volume', 'hour2'], ['volume', 'hour8'], ['volume', 'day1']]);
    }
  } finally { A.history = history; Date.now = clock; }
});

test('TP / SL as Meridian\'s app: the whole-position stops nearest the price, partial ones counted in groups', () => {
  const pos = (long, pid = 'sol') => ({ p: { productId: pid }, long });
  let id = 0;
  const o = (x) => Object.assign({ id: 'o' + ++id, productId: 'sol', status: 'PENDING', triggered: 'NOT_TRIGGERED', close: true, stopPrice: '0', clientOrderId: '' }, x);
  const orders = [
    o({ side: 1, stopType: 0, stopPrice: '120' }), o({ side: 1, stopType: 0, stopPrice: '110' }),   // take profits of a long: the lowest
    o({ side: 1, stopType: 1, stopPrice: '90' }), o({ side: 1, stopType: 1, stopPrice: '95' }),     // stop losses: the highest
    o({ side: 1, stopType: 0, stopPrice: '105', clientOrderId: 'ui0tpsl0otoc0form0abc' }),          // its entry has not filled
    o({ side: 1, stopType: 1, stopPrice: '97', clientOrderId: 'ui0tpsl0otoc0form0abd', triggered: 'OTO_ORDER_TRIGGERED' }),
    o({ side: 1, stopType: 0, stopPrice: '130', close: false, groupId: 'g1', groupContingencyType: 1 }), o({ side: 1, stopType: 1, stopPrice: '80', close: false, groupId: 'g1', groupContingencyType: 1 }),
    o({ side: 1, stopType: 0, stopPrice: '140', close: false }),
    o({ side: 0, stopType: 1, stopPrice: '150', close: false, clientOrderId: 'ui0cond0form0xyz' }),   // a conditional entry, not a TP/SL
    o({ side: 1, status: 'NEW', triggered: 'TRIGGERED', price: '115', reduceOnly: true, close: false, stopType: undefined }),   // a reduce-only limit: not a TP/SL
    o({ productId: 'btc', side: 1, stopType: 0, stopPrice: '99999' }),
  ];
  const [long] = AN.appTpSl([pos(true)], orders);
  assert.equal(long.appTp, 110); assert.equal(long.appSl, 97); assert.equal(long.partialTpSl, 2, 'an OCO pair and a single');
  const [short] = AN.appTpSl([pos(false)], [o({ side: 0, stopType: 0, stopPrice: '80' }), o({ side: 0, stopType: 0, stopPrice: '85' }), o({ side: 0, stopType: 1, stopPrice: '120' }), o({ side: 0, stopType: 1, stopPrice: '110' })]);
  assert.equal(short.appTp, 85); assert.equal(short.appSl, 110);
  const [none] = AN.appTpSl([pos(true, 'eth')], orders);
  assert.equal(none.appTp, null); assert.equal(none.appSl, null); assert.equal(none.partialTpSl, 0);
});

test('what is at risk at the stops: each part of a position once, at the first stop the price reaches, and what has none is named', () => {
  const pos = (long, o) => ({ long, abs: 10, mark: 100, entry: 90, liqPrice: long ? 50 : 150, sl: [], tp: [], ...o }), stop = (price, qty = null, kind = 'stop', order = {}) => ({ price, qty, kind, order: { status: 'PENDING', ...order } }), at = (...rows) => { const { open, ...x } = AN.riskAtStops(rows); return { ...x, open: open.map((e) => e.qty) }; };
  assert.deepEqual(at(), { change: 0, covered: 0, bare: 0, open: [] });
  assert.deepEqual(at(pos(true, { sl: [stop(80)] })), { change: -200, covered: 1000, bare: 0, open: [] }, 'a long, whole'); assert.deepEqual(at(pos(false, { sl: [stop(130)] })), { change: -300, covered: 1000, bare: 0, open: [] }, 'a short, whole');
  // two partial ones, listed the far one first: 4 at 95, 6 of the 8 at 85, nothing left for the third
  assert.equal(at(pos(true, { sl: [stop(85, 8), stop(95, 4), stop(70, 10)] })).change, -4 * 5 - 6 * 15); assert.deepEqual(at(pos(true, { sl: [stop(85, 3), stop(95, 4)] })), { change: -20 - 45, covered: 700, bare: 300, open: [3] }, 'a part without one');
  assert.equal(at(pos(true, { entry: 60, sl: [stop(95)] })).change, -50, 'a stop that keeps a gain still gives some of it back');
  assert.deepEqual(at(pos(true, { sl: [stop(50)] }), pos(false, { sl: [stop(160, 5), stop(110, 5)] })), { change: -50, covered: 500, bare: 1500, open: [10, 5] }, 'one at or behind the liquidation never fires');
  assert.deepEqual(at(pos(true, { liqPrice: 0, sl: [stop(1)] })), { change: -990, covered: 1000, bare: 0, open: [] }, 'never liquidated'); assert.deepEqual(at(pos(true, { liqPrice: null, sl: [stop(80, 5)] })).open, [5]);
  assert.deepEqual(at(pos(true, { sl: [stop(80, null, 'limit')], tp: [stop(120)] })), { change: 0, covered: 0, bare: 1000, open: [10] }, 'a limit order and a take profit stop no loss');
  // a stop-limit that has fired rests in the book, and one of an order that has not filled waits for that order: neither ends a loss now
  for (const o of [{ status: 'NEW' }, { status: 'FILLED_PARTIAL' }, { triggered: 'NOT_TRIGGERED', clientOrderId: 'ui0otoc0a1b2' }]) assert.deepEqual(at(pos(true, { sl: [stop(80, null, 'stop', o)] })), { change: 0, covered: 0, bare: 1000, open: [10] }, JSON.stringify(o));
  assert.equal(at(pos(true, { sl: [stop(80, null, 'stop', { triggered: 'NOT_TRIGGERED', clientOrderId: 'ui0stop0a1b2' })] })).change, -200, 'one that waits for its price');
  // two positions of one pool with $150 in it, 200 and 100 to their stops: it is liquidated before the last; another pool is on its own
  const pool = { equity: 150 }, other = { equity: 5000 }; assert.equal(at(pos(true, { pool, sl: [stop(80)] }), pos(false, { pool, sl: [stop(110)] })).change, -150); assert.equal(at(pos(true, { pool, sl: [stop(80)] }), pos(false, { pool: other, sl: [stop(110)] })).change, -150 - 100);
  // no oracle price just now: from the price the exchange's unrealized PnL is at (a long from 90, $100 up: 100; a short from 110, $100 up: 100)
  assert.equal(at(pos(true, { mark: 0, upnl: 100, sl: [stop(80)] })).change, -200); assert.equal(at(pos(false, { mark: 0, entry: 110, upnl: 100, sl: [stop(130)] })).change, -300);
});

test('Closed P&L as Meridian\'s app: realized less funding settled and trading fees, position fees left out', () => {
  // 0x66af656e…'s XAU position closed 2026-10-03: the app shows −$1.09, the site's net −$2.82
  const c = AN.closedPnl({ realizedPnl: '-0.92', feesAccruedUsd: '0.165862', fundingAccruedUsd: '0', positionFeeAccruedUsd: '1.729488', totalIncreaseNotional: '417.41' });
  assert.equal(U.fmtUsd(c.pnl), '-$1.09'); assert.equal(U.fmtUsd(c.site), '-$2.82');
  near(assert, c.pct, (c.pnl / 417.41) * 100, 1e-12);
  near(assert, AN.closedPnl({ realizedPnl: '10', fundingAccruedUsd: '-2', feesAccruedUsd: '1' }).pnl, 11, 1e-12, 'funding received adds');
  assert.equal(AN.closedPnl({ realizedPnl: '1' }).pct, null);
});
