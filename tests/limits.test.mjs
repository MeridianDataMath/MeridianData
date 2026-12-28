// Four limits the pages state and that no other test held at their edge (each was changed in the code alone: all tests passed)
import test from 'node:test'; import assert from 'node:assert/strict'; import { load } from './_load.mjs';
const { analytics: AN } = load(['js/util.js', 'js/api.js', 'js/analytics.js']), D = 86400000, T0 = Date.UTC(2026, 8, 7), ID = 'p';
const ref = { byTicker: {}, byId: { [ID]: { id: ID, ticker: 'PUSD', displayTicker: 'P-USD', takerFee: '0.00005' } }, products: [] };
const closed = (i, bps) => ({ id: 'x' + i, productId: ID, side: '0', size: '0', totalIncreaseQuantity: '10', totalDecreaseQuantity: '10', totalIncreaseNotional: '1000', totalDecreaseNotional: '1000', realizedPnl: String(bps / 10), feesAccruedUsd: '0', positionFeeAccruedUsd: '0', fundingAccruedUsd: '0', createdAt: T0 + i * 3600000, updatedAt: T0 + i * 3600000 + 600000 });

test('win rate: a position that broke even is closed and not won', () => {
  const st = AN.positionStats([closed(0, 50), closed(1, 0), closed(2, -50), closed(3, 0)], ref);
  assert.equal(st.closed.length, 4); assert.equal(st.winRate, 25);
});

test('Sharpe: from three returns that are not zero, not from two', () => {
  const days = (gains) => Array.from({ length: 21 }, (_, i) => ({ t: T0 + i * D, pnl: gains[i] || 0, realized: gains[i] || 0, fees: 0, posFees: 0, funding: 0, volume: 0, deposit: 0, withdrawal: 0, upnl: 0, balance: 1000, equity: 1000, hasBalance: true }));
  assert.equal(AN.intervalStats(days({ 3: 10, 9: 5 }), T0 + D, null, D).sharpe, null);
  assert.ok(AN.intervalStats(days({ 3: 10, 9: 5, 15: 7 }), T0 + D, null, D).sharpe > 0);
});

test('copy score: "Copy with care" from 45, "Hard to copy" under it, wherever the parts put the total', () => {
  const seen = new Map();
  for (let pnl = 505; pnl < 10000; pnl *= 1.06) for (const roi of [0.5, 5, 10, 15, 20, 30]) for (const dd of [5, 30, 55]) {
    const s = AN.copyScore({ stats: { all: { pnl, roi, ddPct: dd } }, copy: { closed: 60, hold: { scalp: 30, intra: 20, swing: 10, long: 0 }, holdMed: 3600000, netTrimBps: 12, feesBps: 1, feeBps: 0.5, drift1: 2, weeksActive: 12, weeksPos: 3, liq: 0, top: 40, slipBps: 8, copySize: 2000, notMed: 3000, slipOwnBps: 9, depthOk: 60, notP90: 6000, lastAt: Date.now() - D, perWeek: 5, tenureD: 120 } });
    if (s.total !== 45 && s.total !== 60) seen.set(s.total, s.verdict);   // (the two rounded edges)
  }
  assert.ok(seen.has(44) && seen.has(46) && seen.has(41), 'totals on both sides of the limit: ' + [...seen.keys()].sort((a, b) => a - b));
  for (const [total, verdict] of seen) assert.equal(verdict, total > 60 ? 'Copyable' : total > 45 ? 'Copy with care' : 'Hard to copy', 'at ' + total);
});

test('copy profile: 5 % on each side is winsorized, on results that are not symmetric (on −500, 1 … 18, 500 twice as many clipped give the same mean)', () => {
  const p = AN.buildCopyProfile({ positions: [-500, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 40, 90, 500].map((b, i) => closed(i, b)), ref });
  assert.ok(Math.abs(p.netTrimBps - (1 + 136 + 40 + 90 + 90) / 20) < 0.06, String(p.netTrimBps));
});
