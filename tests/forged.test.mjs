// Records made up by one person with two or more accounts: none of them may read as a leader or a bettor to follow.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load } from './_load.mjs';

const { analytics: AN, predict: P, util: U } = load(['js/util.js', 'js/api.js', 'js/analytics.js', 'js/predict/api.js', 'js/predict/analytics.js']);
const D = 86400000, H = 3600000, now = Date.now();

// ---- perps ----
const prod = { id: 'p', ticker: 'NEARUSD', displayTicker: 'NEAR-USD', takerFee: '0.000175', openMarketInitialMargin: '0.05' };
const ref = { products: [prod], active: [prod], byId: { p: prod }, byTicker: { NEARUSD: prod } };
const candles = { at: async () => 100 };   // the oracle stands at 100
const pos = (i, long, open, close, qty, from, to) => ({ id: 'pos' + i, productId: 'p', side: long ? 0 : 1, size: '0', isLiquidated: false, createdAt: from, updatedAt: to, realizedPnl: String((close - open) * qty * (long ? 1 : -1)), feesAccruedUsd: '1', fundingAccruedUsd: '0', positionFeeAccruedUsd: '0', totalIncreaseNotional: String(open * qty), totalDecreaseNotional: String(close * qty), totalIncreaseQuantity: String(qty), totalDecreaseQuantity: String(qty) });
const book = { p: { bids: Array.from({ length: 20 }, (_, i) => [String(99.99 - i * 0.05), '1000']), asks: Array.from({ length: 20 }, (_, i) => [String(100.01 + i * 0.05), '1000']) } };
const daily = Array.from({ length: 20 }, (_, i) => ({ t: now - (20 - i) * D, pnl: 60, upnl: 0, volume: 1000, balance: 2500, hasBalance: true }));
const scoreOf = (positions, decays, more, pnl = 1200) => { const copy = Object.assign(AN.buildCopyProfile({ positions, daily, equity: 2500, createdAt: now - 20 * D, ref, depth: book, decays }), more); return AN.copyScore({ basis: 'app', stats: { all: { pnl, roi: 48, ddPct: 2 } }, copy }); };
const fill = (side, price, qty, t) => ({ productId: 'p', side, price: String(price), filled: String(qty), createdAt: t });

test('a leader whose profit is one print off the market between two own accounts is not Copyable', async () => {
  const t = now - 10 * D, many = Array.from({ length: 12 }, (_, i) => pos(i, true, 100, 100.4, 5, t + i * D / 2, t + i * D / 2 + 3 * H));
  const drift = { drift1: 1, drift5: 1, n: 24 };
  assert.equal(scoreOf(many, Object.assign({ offUsd: 0 }, drift)).verdict, 'Copyable', 'the same account without the print');
  for (const px of [94.8, 98.5]) {   // 5.2 % under the market (the drift leaves it out), and 1.5 %
    const printed = await AN.fillDrift([fill(0, px, 220, t), fill(1, 100, 220, t + 2 * H)], ref, candles);
    const sc = scoreOf(many.concat(pos(99, true, px, 100, 220, t, t + 2 * H)), Object.assign({ offUsd: printed.offUsd }, drift));
    assert.notEqual(sc.verdict, 'Copyable', 'bought at ' + px); assert.match(sc.caps.map((c) => c.why).join(), /better than the market price/);
  }
});

test('the winning half of a hedge between two accounts is not Copyable; a stranger in the same market is no hedge', () => {
  const leg = (long, net, o = {}) => ['p', long, o.q || 70, o.a || now - 5 * D, o.b || now - 4 * D, net];
  const share = AN.mirrorShare(new Map([['a', [leg(1, 900)]], ['b', [leg(0, -905, { a: now - 5 * D + 11000, b: now - 4 * D + 13000 })]], ['c', [leg(0, 300, { q: 20 })]], ['d', [leg(0, 300, { a: now - 5 * D + 9 * 60000 })]]]));
  assert.equal(share.get('a'), 1); assert.equal(share.get('c'), 0, 'another size'); assert.equal(share.get('d'), 0, 'nine minutes later');
  const t = now - 5 * D; assert.equal(AN.mirrorShare(new Map([['e', [leg(1, 900, { a: t, b: t + 60000 }), leg(0, 300, { a: t + 60000, b: t + 5 * 60000 })]]])).get('e'), 0, 'one who reverses within a minute is no hedge of its own');
  const many = Array.from({ length: 12 }, (_, i) => pos(i, true, 100, 102, 20, now - (15 - i) * D, now - (15 - i) * D + 3 * H)), drift = { drift1: 1, drift5: 1, n: 24, offUsd: 0 };
  assert.equal(scoreOf(many, drift).verdict, 'Copyable'); assert.notEqual(scoreOf(many, drift, { mirror: 1 }).verdict, 'Copyable');
});

test('a hedge takes the label from the days after it closed, and is not forgotten when the losing half has gone quiet', () => {
  const day = (d) => AN.pastDay(d, now), leg = (long, net, closed) => ['p', long, 70, closed - D, closed, net], row = (more) => Object.assign({ fullAt: now, copy: { past: [14, 30, 45].map((d) => ({ d, score: 80, v: 'Copyable', n: 1, open: 0, usd: 1 })) } }, more), is = (r) => r.copy.past.map((x) => x.v === 'Copyable');
  const legs = (closed) => new Map([['won', [leg(1, 900, closed)]], ['lost', [leg(0, -905, closed + 9000)]]]), rows = new Map([['won', row()], ['lost', row()]]);
  AN.markMirrors(rows, legs(day(30) - D), null, { now }); assert.deepEqual(is(rows.get('won')), [false, false, true], 'closed 31 days ago'); assert.equal(rows.get('won').copy.mirror, 1); assert.equal(rows.get('won').copy.past[0].score, AN.COPY.copyableAt - 1); assert.deepEqual(is(rows.get('lost')), [true, true, true]); assert.ok(!('mirror' in rows.get('lost').copy));
  // half an hour later the losing account is not read in full (no trade for 30 days): its legs are missing
  const next = new Map([['won', row()]]), alone = new Map([['won', legs(day(30) - D).get('won')]]); AN.markMirrors(next, alone, rows, { now }); assert.deepEqual(is(next.get('won')), [false, false, true]); assert.equal(next.get('won').copy.mirror, 1);
  // the day after every account is read again: what was found the day before counts no more
  const old = new Map([['won', Object.assign({}, rows.get('won'), { fullAt: day(0) - 1 })]]), fresh = new Map([['won', row()]]); AN.markMirrors(fresh, alone, old, { now }); assert.deepEqual(is(fresh.get('won')), [true, true, true]); assert.ok(!('mirror' in fresh.get('won').copy));
  // … unless that build could not read every account: the one missing may be the other half
  const part = new Map([['won', row()]]); AN.markMirrors(part, alone, old, { now, whole: false }); assert.deepEqual(is(part.get('won')), [false, false, true]); assert.equal(part.get('won').copy.mirror, 1);
});

test('three lucky positions are not enough for the label', () => {
  const few = Array.from({ length: 3 }, (_, i) => pos(i, true, 100, 105, 70, now - (9 - 2 * i) * D, now - (8 - 2 * i) * D));
  assert.notEqual(scoreOf(few, { drift1: 1, drift5: 1, n: 6, offUsd: 0 }).verdict, 'Copyable');
});

test('how the label has done counts everybody who ever had it, also the ones who lost it', () => {
  const row = (sid, pnl, closed) => ({ sid, basis: 'app', stats: { all: { pnl, roi: 48, ddPct: 2 } }, copy: Object.assign(AN.buildCopyProfile({ positions: Array.from({ length: closed }, (_, i) => pos(i, true, 100, 102, 20, now - (closed - i) * D, now - (closed - i) * D + 3 * H)), daily, equity: 2500, createdAt: now - 40 * D, ref, depth: book, decays: { drift1: 1, drift5: 1, n: 9, offUsd: 0 } })) });
  const first = { rows: AN.keepSince([row('a', 2000, 12), row('b', 3000, 12), row('c', 100, 12)], [], 1000) };
  assert.deepEqual(first.rows.map((r) => !!r.since), [true, true, false]);
  const at = (t) => ({ rows: [{ sid: 'a', since: { at: t, pnl: 1, closed: 1 } }] }); for (const prevs of [[at(300), at(200)], [at(200), at(300)]]) assert.equal(AN.keepSince([row('a', 2000, 12)], prevs, 1000)[0].since.at, 200, 'the first day it had the label, whichever file has it');
  const later = AN.keepSince([row('a', 2600, 15), row('b', -500, 20), row('c', 100, 12)], [first], 2000), rec = AN.labelRecord(later);
  assert.deepEqual(rec, { called: 2, traded: 2, up: 1, median: (600 - 3500) / 2, from: 1000 });
  later[1].since.at = 5000; assert.deepEqual(AN.labelRecord(later, 4999), { called: 1, traded: 1, up: 1, median: 600, from: 1000 }, 'labels of some age only'); assert.equal(AN.labelRecord(later, 999), null);
});

// ---- Predict ----
const W = '0x' + 'aa'.repeat(20), C = '0x' + 'cc'.repeat(20), M = '0x' + 'dd'.repeat(20);
let ids = 0;
const bet = (predictor, counterparty, { stake = 25, odds = 0.5, fair = 0.5, won = true, open = false, q = 'q' + (++ids), pc } = {}) => {
  const wei = (x) => (BigInt(Math.round(x * 1e6)) * 1000000000000n).toString(), at = now - 3 * D, res = open ? null : won ? 'PREDICTOR_WINS' : 'COUNTERPARTY_WINS';
  return P.norm({ predictionId: '0x' + String(++ids).padStart(64, '0'), predictor, counterparty, predictorCollateral: wei(stake), counterpartyCollateral: wei(stake / odds - stake), createdAt: new Date(at).toISOString(), settled: !open, result: res, settledAt: open ? null : new Date(at + H).toISOString(),
    pickConfig: { pickConfigId: pc || 'pc' + ids, resolved: !open, result: res, picks: [{ conditionId: q, predictedOutcome: 'YES', priceAtBet: fair, condition: { question: q, endTime: Math.floor((now + 9 * D) / 1000), settled: !open, resolvedToYes: open ? null : won } }] } });
};
const crowd = () => Array.from({ length: 30 }, (_, i) => bet('0x' + String(i + 10).repeat(20), M, { won: i % 3 === 0 }));
const honest = () => Array.from({ length: 12 }, () => bet('0x' + '77'.repeat(20), M, { stake: 100, odds: 0.5, fair: 0.5 }));

test('a bettor who bets against a second wallet of his own is no winning bettor, and no big win', () => {
  const own = Array.from({ length: 12 }, () => bet(W, C, { stake: 250, odds: 0.2, fair: 0.97 })), slip = bet(W, C, { open: true });
  const all = crowd().concat(honest(), own, [slip]), agg = P.aggregate(all), out = P.ideas(all, agg, now);
  assert.deepEqual(out.bettors.map((b) => b.address), ['0x' + '77'.repeat(20)], 'only the one who won against a market maker');
  assert.equal(out.ideas.length, 0); assert.equal(agg.totals.privateBets, 13); assert.ok(!agg.bigWins.some((x) => x.p === W));
  assert.ok(!agg.makers.some((m) => m.address === C), 'nor is his second wallet a market maker');
  // and their own records say so, wherever they are shown
  const kept = all.map((n) => P.unslim(JSON.parse(JSON.stringify(P.slim(n))))); assert.deepEqual(kept.filter((n) => n.privateTaker).map((n) => n.id), own.concat(slip).map((n) => n.id)); assert.ok(!('pv' in JSON.parse(JSON.stringify(P.slim(all[0])))));
});

test('an open bet that a private wallet took is no idea to copy, however good its bettor', () => {
  const H7 = '0x' + '77'.repeat(20), real = bet(H7, M, { open: true }), own = bet(H7, C, { open: true, odds: 0.1 }), all = crowd().concat(honest(), [real, own]);
  const out = P.ideas(all, P.aggregate(all), now); assert.deepEqual(out.ideas.map((x) => String(x.id).toLowerCase()), [real.id.toLowerCase()], 'only the one a market maker took');
});

test('odds far under the source market\'s price do not make a record: the chance is the better of the two', () => {
  const gift = Array.from({ length: 12 }, () => bet(W, M, { stake: 100, odds: 0.2, fair: 0.97 })), all = crowd().concat(gift);
  const b = P.ideas(all, P.aggregate(all), now).bettors.find((x) => x.address === W); assert.ok(b, 'his profit is real: a market maker paid it'); assert.equal(b.tier, null, 'twelve favourites that won say nothing: ' + b.luck);
});

test('position tokens sold to a second wallet, or for more than they can ever pay, are no profit', () => {
  const b = bet(W, M, { stake: 1, odds: 0.5, open: true, pc: 'pc-sold' }), trade = (buyer, paid) => [{ t: now - D, seller: W, buyer, tokens: 2, paid, pc: 'pc-sold', side: 'P', vP: null, vC: null, dAt: null, sa: null, q: 'x' }];
  const pnl = (tr) => { const a = P.aggregate(crowd().concat([b]), { trades: tr }); return (a.bettors.find((x) => x.address === W) || { pnl: 0 }).pnl; };
  assert.ok(pnl(trade(C, 5000)) < 1, 'to an own wallet'); assert.ok(pnl(trade(M, 5000)) < 1, 'at $2,500 a token'); assert.ok(pnl(trade(M, 1.5)) > 0.4, 'a real sale counts');
  const others = Array.from({ length: 4 }, (_, i) => ({ ...trade(C, 0.5)[0], seller: '0x' + String(i + 20).repeat(20) })); assert.ok(pnl(trade(C, 1.5).concat(others)) > 0.4, 'and one to a wallet that buys from many'); assert.ok(pnl(trade(C, 1.5).concat(others.slice(1))) < 1e-9, 'from four of them it is not many');
});

// ---- the CSV files ----
test('no text begins a cell of its own in a spreadsheet, whatever its list separator', () => {
  for (const q of ['Will X win?;=1+1;', 'Will X, Y win?;=1+1;', 'two\n=1+1;', '=1+1', '\t=1+1'])
    for (const sep of [',', ';']) for (const cell of ('2026-12-01' + sep + U.csvCell(q, sep) + sep + '12.5').split(/[;\r\n]/).slice(sep === ',' ? 0 : 99)) assert.ok(!/^"?[=+\-@\t]/.test(cell), JSON.stringify(q) + ' → ' + cell);
});
