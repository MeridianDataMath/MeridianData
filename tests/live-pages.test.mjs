// What the live pages stand on: the scan behind the dashboard's two maps (one account's reads and its levels), the order
// book of the account page's Live tab, and an account's history with the charges that follow it. No network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, near } from './_load.mjs';

const MD = load(['js/util.js', 'js/api.js', 'js/analytics.js']);
const { api: A, analytics: AN, util: U } = MD;
const Q = '0x' + '5'.repeat(40);
const ref = { byId: { x: { id: 'x', displayTicker: 'X-USD', quoteTokenAddress: Q, quoteTokenName: 'USDe', maxLeverage: 50, takerFee: '0.001', tickSize: '0.01' } } };
/** the api with some of its reads replaced for one test */
const withApi = async (over, fn) => { const was = {}; for (const k of Object.keys(over)) { was[k] = A[k]; A[k] = over[k]; } try { return await fn(); } finally { Object.assign(A, was); } };
const abort = () => Object.assign(new Error('left'), { name: 'AbortError' });

test('the maps\' scan: an account counts as read only when every read worked; nothing is asked for in vain', async () => {
  const asked = [], reads = (bad) => Object.fromEntries([['pendingOrders', []], ['openPositions', [{ productId: 'x' }]], ['openOrders', []], ['balances', []]].map(([k, v]) => [k, async () => { asked.push(k); if (k === bad) throw new Error('HTTP 503'); return v; }]));
  assert.equal((await withApi(reads(null), () => AN.readExits('s'))).ok, true);
  for (const bad of ['pendingOrders', 'openPositions', 'openOrders', 'balances']) { const r = await withApi(reads(bad), () => AN.readExits('s')); assert.equal(r.ok, false, bad); assert.deepEqual(r[{ pendingOrders: 'pending', openPositions: 'positions', openOrders: 'working', balances: 'balances' }[bad]], []); }
  asked.length = 0; await withApi({ ...reads(null), openPositions: async () => { asked.push('openPositions'); return []; } }, () => AN.readExits('s')); assert.deepEqual(asked, ['pendingOrders', 'openPositions'], 'no positions and no orders: nothing more');
  await assert.rejects(withApi({ ...reads(null), balances: async () => { throw abort(); } }, () => AN.readExits('s')), { name: 'AbortError' }, 'leaving the page is no failed read');
});

test('an account\'s levels: its liquidation where the exchange acts, an entry stop, what each does to the market', () => {
  const sa = { id: 's1', account: '0xabc' }, mark = () => 100;
  const position = { productId: 'x', size: '100', cost: '10000', fundingUsd: '0', positionFeeUsd: '0' };
  const entry = { id: 'o1', productId: 'x', side: '1', quantity: '5', stopPrice: '90', reduceOnly: false, close: false };
  const r = { ok: true, positions: [position], pending: [entry], working: [], balances: [{ tokenAddress: Q, tokenName: 'USDe', amount: '500', available: '0', totalUsed: '500' }] };
  const levels = AN.accountLevels(sa, r, { ref, mark });
  assert.deepEqual(levels.map((l) => [l.kind, l.posSide, l.flow, l.sid]), [['LIQ', 'long', 'sell', 's1'], ['ENTRY', 'short', 'sell', 's1']]);
  near(assert, levels[0].price, (100 - 500 / 100) / (1 - 1 / 100), 1e-9, 'at the maintenance margin, no fee in it'); near(assert, levels[0].usd, 100 * levels[0].price, 1e-9); assert.ok(levels[0].bk < levels[0].price);
  assert.equal(levels[1].usd, 450);
  assert.deepEqual(AN.accountLevels(sa, { ...r, balances: [] }, { ref, mark }).map((l) => l.kind), ['ENTRY'], 'no balances, no liquidation price');
  assert.deepEqual(AN.accountLevels(sa, { ...r, positions: [{ ...position, size: '-100' }], pending: [{ ...entry, side: '0' }] }, { ref, mark }).map((l) => [l.kind, l.flow]), [['LIQ', 'buy'], ['ENTRY', 'buy']], 'a short\'s, and a stop that buys');
  assert.deepEqual(AN.accountLevels(sa, { positions: [], pending: [], working: [], balances: [] }, { ref, mark }), []);
  // bought at 120, the price is 100: a limit order that sells at 105 waits for a rise, whatever the position loses there; a stop at 95 does not
  const under = { ...r, positions: [{ ...position, cost: '12000' }], pending: [{ ...entry, id: 'o3', stopPrice: '95', reduceOnly: true, status: 'PENDING', stopType: 'STOP_LOSS' }], working: [{ id: 'o2', productId: 'x', side: '1', quantity: '5', price: '105', reduceOnly: true, status: 'NEW' }] };
  assert.deepEqual(AN.accountLevels(sa, under, { ref, mark }).filter((l) => l.kind !== 'LIQ').map((l) => [l.kind, l.mech, l.price]).sort((a, b) => a[2] - b[2]), [['SL', 'stop', 95], ['TP', 'limit', 105]]);
});

test('the order book: changes go over the whole book, and a missed update is remembered until a whole one comes', () => {
  const b = AN.liveBook(); const best = () => [Math.max(...b.bids.keys()), Math.min(...b.asks.keys())];
  assert.equal(b.loaded, false);
  b.apply({ t: 1, b: [['100', '1'], ['99', '2']], a: [['101', '1']] }); assert.deepEqual(best(), [100, 101]); assert.equal(b.loaded, true);
  b.apply({ t: 2, pt: 1, a: [['100.5', '3']] }); assert.deepEqual(best(), [100, 100.5]); assert.equal(b.behind, false);
  // the update that took the best bid away never came: the next ones chain, and it stays marked
  b.apply({ t: 4, pt: 3, a: [['100.5', '0']] }); assert.equal(b.behind, true); b.apply({ t: 5, pt: 4 }); b.apply({ t: 6, pt: 5 }); assert.equal(b.behind, true, 'still behind'); assert.deepEqual(best(), [100, 101]);
  b.restart(); b.apply({ t: 7, pt: 6, b: [['99', '2']], a: [['101', '1']] }); assert.equal(b.behind, false); assert.deepEqual(best(), [99, 101], 'the whole book replaces it');
  b.clear(); assert.deepEqual([b.bids.size, b.asks.size, b.loaded, b.last], [0, 0, false, null]);
});

test('charges over six hours old are kept: a reload asks for the newest windows only', async () => {
  const H = U.HOUR, start = Date.now() - 40 * U.DAY, asked = [];
  const page = async (_, path, q) => { asked.push(q.startTime); const rows = []; for (let t = Math.ceil(q.startTime / H) * H; t < (q.endTime || Date.now()); t += H) rows.push({ positionId: 'p', time: t, fundingCharge: '1' }); return rows; };
  const kept = new Map(), cache = { get: () => kept.get('k'), set: (_, v) => kept.set('k', v) };
  await withApi({ page }, async () => {
    const first = await A.fundingCharges('s', start, { cache }); const n = asked.length; assert.ok(n > 10, 'forty days: ' + n + ' windows');
    asked.length = 0; const again = await A.fundingCharges('s', start, { cache }); assert.ok(asked.length <= 2, asked.length + ' windows the second time'); const from = (rows) => rows.map((r) => U.num(r.time)).filter((t) => t >= start);   // (the oldest window starts before it)
    assert.ok(from(first).length > 900); assert.deepEqual(from(again), from(first), 'the same charges, none twice');
  });
});
