// Tax center loading (T.load): a read that failed is not kept for the tab as if the range were complete.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, near } from './_load.mjs';
import { perps } from './_tax-fixture.mjs';

const MD = load(['js/util.js', 'js/api.js', 'js/analytics.js', 'js/predict/api.js', 'js/predict/analytics.js', 'js/tax/core.js', 'js/tax/tz.js', 'js/tax/periods.js', 'js/tax/fx.js', 'js/tax/ledger.js', 'js/tax/load.js', 'js/tax/fills.js', 'js/tax/funding.js', 'js/tax/exports.js']);
const A = MD.api, T = MD.tax;
const calls = { charges: 0, history: 0 };
let failCharges = true, failHour = true;
A.positions = async () => [{ id: 'p1', productId: 'btc', side: 0, size: '0', createdAt: Date.UTC(2026, 6, 1, 10), updatedAt: Date.UTC(2026, 6, 2, 10), totalIncreaseQuantity: '1', totalDecreaseQuantity: '1', totalIncreaseNotional: '100', realizedPnl: '10' }];
A.page = async (base, path) => { const rows = path === '/v1/order/fill' ? [
  { id: 'f1', productId: 'btc', side: 0, filled: '1', price: '100', feeUsd: '0.1', type: 'LIMIT', createdAt: Date.UTC(2026, 6, 1, 10) },
  { id: 'f2', productId: 'btc', side: 1, filled: '1', price: '110', feeUsd: '0.1', type: 'LIMIT', createdAt: Date.UTC(2026, 6, 2, 10) }] : []; rows.truncated = false; return rows; };
A.fundingCharges = async () => { calls.charges++; if (failCharges) throw new Error('archive answered 503'); return [{ positionId: 'p1', productId: 'btc', time: Date.UTC(2026, 6, 1, 12), fundingCharge: '0.5' }]; };
A.positionFills = async () => [];
A.history = async (kind, sid, o) => {
  calls.history++;
  if (o.resolution === 'hour1' && failHour) throw new Error('archive answered 502');
  // a day of movement on every split day, so its hours are read
  return [{ time: o.start, balance: [{ amount: '1' }], volume: '1' }, { time: o.start + 86400000, balance: [{ amount: '2' }], volume: '2' }];
};
const ref = { byId: { btc: { id: 'btc', displayTicker: 'BTC-USD', baseTokenName: 'BTC' } }, tokenById: {} };

test('trade detail: funding charges that failed are read again by the next load, not kept as missing for the tab', async () => {
  const start = Date.UTC(2026, 6, 1), end = Date.UTC(2026, 7, 1);   // a past period: closed
  const a = await T.load.events('sid', { start, end, ref, dayRows: [] });
  assert.equal(a.charges, null); assert.ok(a.failed.some((f) => /funding charges/.test(f)));
  failCharges = false;
  const b = await T.load.events('sid', { start, end, ref, dayRows: [] });
  assert.equal(calls.charges, 2, 'read again'); assert.equal(b.charges.length, 1); assert.deepEqual(b.failed, []);
  const c = await T.load.events('sid', { start, end, ref, dayRows: [] });
  assert.equal(calls.charges, 2, 'complete now: kept for the tab'); assert.equal(c, b);
});

/** the position fees of a period (T.fills.disposals' fees) as T.load.events reads them from a captured account d, whose answers stand in for the exchange's (list: its position-fee charges, none unless given); asked: the days read hour by hour */
async function feesOf(d, P, days, list = async () => []) {
  const was = Object.assign({}, A), asked = [], inR = (rows, o) => rows.filter((r) => Number(r.time) >= o.start && Number(r.time) < o.end);
  Object.assign(A, { positions: async () => d.positions, positionFills: async (id) => d.pfOf(id), pageOne: async (base, p, q) => ({ rows: d.pfOf(q.positionId).sort((a, b) => a.createdAt - b.createdAt), hasNext: false }), fundingCharges: async () => [], page: async (base, p) => Object.assign(p === '/v1/order/fill' ? d.fills.slice() : p === '/v1/subaccount/position-fee' ? await list() : [], { truncated: false }),
    history: async (kind, sid, o) => { if (o.resolution === 'hour1') asked.push(new Date(o.start + 3600000).toISOString().slice(0, 10)); return inR(o.resolution === 'hour1' ? d.hour : d.balance, o); } });
  try {
    T.cache.clear(); const ev = await T.load.events(d.sid, { start: P.start, end: P.end, ref: d.ref, days, dayRows: d.balance.filter((r) => Number(r.time) < P.end) }); assert.deepEqual(ev.failed, []);
    return Object.assign(T.fills.disposals(ev, { ledger: { days: [], totals: { realized: 0, C: { realized: 0 } } }, period: P, ref: d.ref, tz: P.tz }).fees, { asked });
  } finally { Object.assign(A, was); }
}

test('a period that ends inside a UTC day: a position fee settled later that day is not in it (0x8ddb…: 10.58 at 07:54 UTC, the New York day ends at 04:00)', async () => {
  const d = perps('perps-0x8ddb-xau-position-fees.json'), P = { start: Date.UTC(2026, 8, 1, 4), end: Date.UTC(2026, 8, 26, 4), tz: 'America/New_York' };
  const cut = await feesOf(d, P), all = await feesOf(d, { start: P.start, end: Date.UTC(2026, 8, 27, 4), tz: P.tz });
  assert.deepEqual(cut.asked, ['2026-09-26'], 'the hours of the day the end cuts');
  assert.deepEqual([cut.unmatched, cut.inP], [[], []], 'neither attributed nor missing'); near(assert, all.inP.reduce((a, s) => a + s.amount, 0), 10.57990724, 1e-6, 'a day later it is in the period'); assert.deepEqual(all.unmatched, []);
});

test('a month that starts inside a UTC day: that day\'s position fees are told apart by its hours, for one position too (0x2f46…: 0.147 settled at 00:19, with 25 more fills to 17:12)', async () => {
  // (nothing was charged that day after 00:00, as the exchange's list has it: the first fill settled it all. Where that list cannot be read, by notional)
  const d = perps('perps-0x2f46-to-2026-10-01.json'), spy = d.products.find((p) => /SPY/.test(JSON.stringify(p))).id, D28 = Date.UTC(2026, 8, 28), HOUR = 3600000; d.positions = d.positions.filter((p) => p.productId === spy);
  const P = { start: Date.UTC(2026, 8, 25), end: Date.UTC(2026, 9, 1), tz: 'UTC' }, seg = (t0, t1) => ({ day: D28, t0, t1, realizedPnl: 0 }), at = (fees) => fees.list.filter((s) => s.t >= D28 && s.t < D28 + 24 * HOUR && s.amount > 1e-9).map((s) => new Date(s.t).toISOString().slice(11, 16));
  const parts = [seg(D28, D28 + 6 * HOUR), seg(D28 + 6 * HOUR, D28 + 24 * HOUR)], down = async () => { throw new Error('HTTP 503'); };
  const whole = await feesOf(d, P), cut = await feesOf(d, P, parts), blind = await feesOf(d, P, undefined, down), blindCut = await feesOf(d, P, parts, down);
  assert.ok(!whole.asked.includes('2026-09-28')); assert.deepEqual(at(whole), ['00:19'], 'a day in one month: its hours are not needed'); assert.deepEqual(whole.shared, []);
  assert.ok(!blind.asked.includes('2026-09-28') && at(blind).length > 20, 'shared by its fills'); assert.ok(blind.shared.includes(D28));
  assert.ok(cut.asked.includes('2026-09-28')); assert.deepEqual(at(cut), ['00:19']); assert.deepEqual(at(blindCut), ['00:19', '00:41', '00:46', '00:51', '00:58'], 'all of it before the cut, in the hour it settled in'); near(assert, cut.byPos.get(d.positions.find((p) => p.id.includes('a351')).id), whole.byPos.get(d.positions.find((p) => p.id.includes('a351')).id), 1e-9);
});

test('the fee charged between two fills of a day is read from the exchange\'s list, only where a quarter hour lies between them; what could not be read is read again', async () => {
  const D = Date.UTC(2026, 8, 1), DAY = 86400000, H = 3600000, M = 60000, was = Object.assign({}, A), asked = [], told = []; let down = true;
  const R = { byId: { xau: { id: 'xau', displayTicker: 'XAU-USD', quoteTokenAddress: '0xT' } }, tokenById: { tx: { id: 'tx', name: 'XAUUSD', address: '0xt' } } };
  // opened at 09:00, added to at 09:05, reduced at 13:20; the next day closed by two fills, at 10:01 and 10:09. Charged 0.01 a quarter hour
  const fill = (t, side, filled) => ({ id: 'f' + t, createdAt: t, side, productId: 'xau', filled: String(filled), price: '4000', feeUsd: '0', type: 'MARKET' }), fills = [fill(D + 9 * H, 0, 1), fill(D + 9 * H + 5 * M, 0, 1), fill(D + 13 * H + 20 * M, 1, 1), fill(D + DAY + 10 * H + M, 1, 0.5), fill(D + DAY + 10 * H + 9 * M, 1, 0.5)];
  const charges = []; for (let t = D + 9 * H + 15 * M; t <= D + DAY + 10 * H; t += 15 * M) charges.push({ positionId: 'x', productId: 'xau', time: t + 120, positionFeeCharge: '0.01' });
  const until = (t) => charges.filter((c) => c.time < t).length / 100, row = (t, b) => ({ time: t, tokenId: 'tx', balance: String(b) });
  Object.assign(A, { positions: async () => Object.assign([{ id: 'x', productId: 'xau', side: 0, size: '0', createdAt: D + 9 * H, updatedAt: D + DAY + 10 * H + 9 * M, totalIncreaseQuantity: '2', totalDecreaseQuantity: '2', totalIncreaseNotional: '8000', realizedPnl: '0', positionFeeAccruedUsd: String(until(Infinity)) }], { truncated: false }), positionFills: async () => [], fundingCharges: async () => [], history: async () => [],
    page: async (base, p, q) => { if (p === '/v1/subaccount/position-fee') { asked.push([q.startTime - D, q.endTime - D]); if (down) throw new Error('HTTP 503'); return Object.assign(charges.filter((c) => c.time >= q.startTime && c.time <= q.endTime), { truncated: false }); } return Object.assign(p === '/v1/order/fill' ? fills.filter((f) => f.createdAt > q.createdAfter && f.createdAt < q.createdBefore) : [], { truncated: false }); } });
  const o = { start: D, end: D + 2 * DAY, ref: R, dayRows: [row(D - DAY, 100), row(D, 100 - until(D + 13 * H + 20 * M)), row(D + DAY, 100 - until(Infinity))], progress: (s) => told.push([s.feeDone, s.feeTotal]) }, P = { start: D, end: D + 2 * DAY, tz: 'UTC' };
  const feesIn = (ev) => { const F = T.fills.disposals(ev, { ledger: { days: [], totals: { realized: 0, C: { realized: 0 } } }, period: P, ref: R, tz: 'UTC' }).fees; assert.deepEqual(F.mismatch, []); return [F.list.map((s) => [(s.t - D) / M, +s.amount.toFixed(6)]), F.shared.map((t) => (t - D) / DAY)]; };
  try {
    T.cache.clear(); const a = await T.load.events('x', o); assert.deepEqual(a.failed, [], 'no total goes by it'); assert.equal(a.feeCharges.get(D).error, 'HTTP 503');
    assert.deepEqual(feesIn(a), [[[540, 0.056667], [545, 0.056667], [800, 0.056667], [2041, 0.83]], [0]], 'the day not read by notional, the next one\'s two fills need no list');
    down = false; asked.length = 0; told.length = 0; const b = await T.load.events('x', o);
    assert.deepEqual(asked, [[9 * H, 14 * H]], 'one request: from the add to the reduction, and none for the next day'); assert.deepEqual(told.at(-1), [1, 1]);
    assert.deepEqual(feesIn(b), [[[800, 0.17], [2041, 0.83]], []], 'nothing at the opening, nor at the second closing fill');
    asked.length = 0; assert.equal(await T.load.events('x', o), b); assert.deepEqual(asked, [], 'kept for the tab');
    // a range read before is not asked for again unless a later fill of the day made it longer; the newest days come first, within a limit
    const span = (n, to) => ({ day: D + n * DAY, from: D + n * DAY + H, to: D + n * DAY + to * H }), had = await T.load.dayFees('x', [span(0, 2)], null); asked.length = 0;
    assert.equal((await T.load.dayFees('x', [span(0, 2)], had)).get(D), had.get(D)); assert.deepEqual(asked, []); await T.load.dayFees('x', [span(0, 3)], had); assert.equal(asked.length, 1);
    // nor is one read right after the day's last fill kept: the archive lists a charge up to two minutes late, and the last one can be missing
    const early = new Map([[D, Object.assign({}, had.get(D), { at: D + 2 * H + 4 * M })]]); asked.length = 0; assert.notEqual((await T.load.dayFees('x', [span(0, 2)], early)).get(D), early.get(D)); assert.equal(asked.length, 1);
    const max = T.load.FEE_READS; T.load.FEE_READS = 4; asked.length = 0; try { const got = await T.load.dayFees('x', [span(0, 2), span(1, 9), span(2, 9)], null); assert.deepEqual(Array.from(got.keys()), [D + 2 * DAY, D + DAY]); assert.equal(asked.length, 4); } finally { T.load.FEE_READS = max; }
    A.positionFeeCharges = async () => { throw Object.assign(new Error('aborted'), { name: 'AbortError' }); }; await assert.rejects(T.load.dayFees('x', [span(0, 2)], null), T.isAbort, 'Cancel ends the load: it does not go on with shares by notional');
  } finally { Object.assign(A, was); T.cache.clear(); }
});

test('archive: an hourly read that failed is read again, a complete archive is kept', async () => {
  const period = { start: Date.UTC(2026, 6, 1, 4), end: Date.UTC(2026, 7, 1, 4), tz: 'UTC' };   // boundaries inside UTC days: split days
  T.periods.splitDays = () => [Date.UTC(2026, 6, 1), Date.UTC(2026, 7, 1)];
  T.ledger.quietDays = () => [];
  const a = await T.load.archive('sid', period);
  assert.ok(a.failed > 0, 'the hourly reads failed');
  failHour = false; const n = calls.history;
  const b = await T.load.archive('sid', period);
  assert.ok(calls.history > n, 'read again'); assert.equal(b.failed, 0);
  const m = calls.history;
  const c = await T.load.archive('sid', period);
  assert.equal(calls.history, m, 'complete: kept for the tab'); assert.equal(c, b);
});

test('a custom range from long before the account read no archive before it existed, and no funding windows when nothing was held', async () => {
  T.cache.clear();
  const asked = []; const h0 = A.history;
  A.history = async (kind, sid, o) => { asked.push(o.start); return []; };
  try {
    const period = { start: Date.UTC(2020, 0, 1), end: Date.UTC(2026, 6, 1), tz: 'UTC' };
    await T.load.archive('sid3', period, { firstT: Date.UTC(2026, 5, 15) });
    assert.ok(asked.length && asked.every((t) => t >= Date.UTC(2026, 5, 14)), 'from the day before the account, not from 2020');
  } finally { A.history = h0; }
  const n = calls.charges;
  await T.load.events('sid4', { start: Date.UTC(2025, 0, 1), end: Date.UTC(2025, 6, 1), ref, dayRows: [] });   // before the only position
  assert.equal(calls.charges, n, 'no position touched: no funding window read');
});
