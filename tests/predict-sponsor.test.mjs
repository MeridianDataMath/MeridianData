// Predict: stakes a sponsor paid (sponsorship on Meridian's API). The bettor's result, ROI and token cost go by its own
// money, the odds, volume and everything on the maker's side by the whole stake; and a market maker's totals count every
// bet it took, as the exchange does. The amounts of the first tests are real cases, checked against the wallets' transfers
// and the exchange's account PnL on 2026-12-22.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, near } from './_load.mjs';

const MD = load(['js/util.js', 'js/api.js', 'js/predict/api.js', 'js/predict/analytics.js']);
const P = MD.predict;
const DAY = 86400000, T0 = Date.UTC(2026, 9, 1);
const wei = (x) => (BigInt(Math.round(x * 1e6)) * 1000000000000n).toString();
const w = (c) => '0x' + c.repeat(40);
const ME = w('a'), OTHER = w('b'), MAKER = w('1'), MAKER2 = w('2'), GHOST = w('9'), SPONSOR = w('5');
const json = (x) => JSON.parse(JSON.stringify(x));

/** a raw API prediction. sponsored: what a sponsor paid of the stake (undefined: sponsorship null, as on most) */
const raw = ({ id, stake, cp, sponsored, verdict = null, claimed = false, t = T0, predictor = ME, counterparty = MAKER, pc = 'pc-' + id }) => ({ predictionId: id, predictor, counterparty, predictorCollateral: wei(stake), counterpartyCollateral: wei(cp), predictorToken: 'tp-' + pc, counterpartyToken: 'tc-' + pc,
  settled: claimed, result: claimed ? verdict : null, createdAt: new Date(t).toISOString(), settledAt: claimed ? new Date(t + DAY).toISOString() : null, sponsorship: sponsored == null ? null : { sponsor: SPONSOR, collateral: wei(sponsored) },
  pickConfig: { pickConfigId: pc, resolved: !!verdict, result: verdict, picks: [{ conditionId: 'c-' + id, predictedOutcome: 'YES', condition: { question: 'Q ' + id, endTime: Math.floor((t + DAY / 2) / 1000), settled: !!verdict, settledAt: verdict ? Math.floor((t + DAY / 2) / 1000) : null, category: { name: 'Crypto', slug: 'crypto' } } }] } });
const pred = (o) => P.norm(raw(o));
const WON = 'PREDICTOR_WINS', LOST = 'COUNTERPARTY_WINS', VOID = 'NON_DECISIVE';
const trade = ({ t = T0 + DAY / 4, seller, buyer, tokens, paid, n, side = 'P' }) => Object.assign({ t, seller, buyer, tokens, paid, pc: n.pc, side, dAt: n.decided ? P.decidedAt(n) : null, sa: n.settledAt, q: 'Q' }, !n.decided ? { vP: null, vC: null } : n.won ? { vP: 1, vC: 0 } : { vP: 0, vC: 1 });

test('the API is asked who paid a stake, and a bettor\'s result counts its own part only', () => {
  assert.match(P.F.prediction, /sponsorship \{ sponsor collateral \}/);
  // stake 100, half of it a sponsor's: the wallet paid 50 and received the whole pool, 253.19
  const won = pred({ id: 'w', stake: 100, cp: 153.19, sponsored: 50, verdict: WON, claimed: true });
  assert.equal(won.sponsored, 50); near(assert, won.pnl, 253.19 - 50, 1e-9, 'pool − own stake');
  near(assert, P.ownStake(won), 50, 1e-9, 'own stake');
  near(assert, pred({ id: 'l', stake: 100, cp: 153.19, sponsored: 50, verdict: LOST }).pnl, -50, 1e-9, 'a loss costs its own part');
  const free = pred({ id: 'f', stake: 2, cp: 6, sponsored: 2, verdict: LOST });
  assert.equal(free.pnl, 0, 'a stake paid whole by a sponsor loses nothing'); assert.equal(Object.is(free.pnl, -0), false);
  // what does not go by who paid: odds, multiplier, pool, and the fields of an open or void bet
  near(assert, won.odds, 100 / 253.19, 1e-12); near(assert, won.multiple, 2.5319, 1e-12); near(assert, won.pool, 253.19, 1e-9); assert.equal(won.stake, 100);
  assert.equal(pred({ id: 'o', stake: 10, cp: 10, sponsored: 5 }).pnl, 0);
  assert.equal(pred({ id: 'v', stake: 10, cp: 10, sponsored: 5, verdict: VOID }).pnl, 0, 'who gets a sponsor\'s part back in a void is not known: no result is made up');
  // no sponsorship, or a record from before the field was read: the wallet's own stake
  for (const r of [raw({ id: 'n', stake: 10, cp: 30, verdict: LOST }), (() => { const x = raw({ id: 'n', stake: 10, cp: 30, verdict: LOST }); delete x.sponsorship; return x; })()]) { const n = P.norm(r); assert.equal(n.sponsored, 0); assert.equal(n.pnl, -10); }
  assert.equal(pred({ id: 'x', stake: 10, cp: 30, sponsored: 12, verdict: LOST }).pnl, 0, 'never more than the stake');
});

test('the maker\'s result comes from the whole stake: with a sponsor it is not the bettor\'s turned round', () => {
  const lost = pred({ id: 'l', stake: 100, cp: 153.19, sponsored: 50, verdict: LOST }), won = pred({ id: 'w', stake: 100, cp: 153.19, sponsored: 50, verdict: WON });
  assert.equal(P.makerPnl(lost), 100, 'it takes the whole stake'); near(assert, P.makerPnl(won), -153.19, 1e-9, 'or loses its collateral');
  near(assert, lost.pnl + P.makerPnl(lost), 50, 1e-9, 'the two add up to what the sponsor paid'); near(assert, won.pnl + P.makerPnl(won), 50, 1e-9);
  assert.equal(P.makerPnl(pred({ id: 'o', stake: 5, cp: 5 })), 0); assert.equal(P.makerPnl(pred({ id: 'v', stake: 5, cp: 5, verdict: VOID })), 0);
});

test('the snapshot\'s records keep the sponsored part, and only where there is one', () => {
  for (const n of [pred({ id: 'a', stake: 100, cp: 153.19, sponsored: 50, verdict: WON, claimed: true }), pred({ id: 'b', stake: 2, cp: 9, sponsored: 2, verdict: LOST }), pred({ id: 'c', stake: 4, cp: 9, sponsored: 1.5 })]) {
    for (const rec of [P.slim(n), P.compact(n)].map(json)) assert.equal(rec.sp, n.sponsored, n.id);
    for (const u of [P.unslim(json(P.slim(n))), P.full(json(P.slim(n))), P.full(json(P.compact(n)))]) { near(assert, u.sponsored, n.sponsored, 1e-9); near(assert, u.pnl, n.pnl, 1e-4, n.id + ' result'); near(assert, u.pool, n.pool, 1e-4); }
  }
  const plain = pred({ id: 'p', stake: 10, cp: 10, verdict: LOST });
  for (const rec of [P.slim(plain), P.compact(plain)].map(json)) assert.equal('sp' in rec, false, 'a record without a sponsor stays as it was');
  const old = json(P.slim(plain)); assert.equal(P.unslim(old).sponsored, 0, 'and one from before reads as none'); assert.equal(P.unslim(old).pnl, -10);
});

test('a wallet\'s figures: own stakes in PnL and ROI; no ROI where a sponsor paid them all', () => {
  const mine = [pred({ id: 'a', stake: 100, cp: 153.19, sponsored: 50, verdict: WON, claimed: true }), pred({ id: 'b', stake: 40, cp: 60, verdict: LOST, claimed: true }), pred({ id: 'c', stake: 20, cp: 60, sponsored: 20 })];
  const fig = (list, asMaker) => P.bettorFigures({ mine: list, hist: P.historyFromPredictions(list, asMaker ? MAKER : ME, asMaker), isMaker: asMaker, live: false });
  const F = fig(mine, false);
  near(assert, F.pnl, 203.19 - 40, 1e-9); near(assert, F.roi, (163.19 / 90) * 100, 1e-9, 'over the 90 it staked itself');
  assert.equal(F.sponsored, 50, 'the stakes whose result counts: not the open one\'s');
  const M = fig(mine, true);
  near(assert, M.pnl, 40 - 153.19, 1e-9, 'the maker of the same three'); assert.equal(M.sponsored, 0);
  const free = fig([pred({ id: 'f', stake: 2, cp: 6, sponsored: 2, verdict: WON }), pred({ id: 'g', stake: 1, cp: 6, sponsored: 1, verdict: LOST })], false);
  assert.equal(free.pnl, 8); assert.equal(free.roi, null, 'a gain on nobody\'s money has no return');
  assert.equal(P.roiOf(5, 0.004, 0, true), null); near(assert, P.roiOf(5, 10, 0, true), 50, 1e-9); near(assert, P.roiOf(-3, 0, 10, false), -30, 1e-9);
});

test('a sale: the price less the bettor\'s own part, before the verdict too; the maker\'s side costs the whole collateral', () => {
  // stake 10, half a sponsor's, sold for 4 while it was open: −1, not −6
  const open = pred({ id: 'o', stake: 10, cp: 30, sponsored: 5 });
  const L = P.ledger([open], [trade({ seller: ME, buyer: OTHER, tokens: 40, paid: 4, n: open })], ME);
  near(assert, L.pnl, -1, 1e-9); near(assert, L.replaced, 0, 1e-9);
  // sold, then lost: the ledger takes the place of the bet's own −5
  const lost = pred({ id: 'l', stake: 10, cp: 30, sponsored: 5, verdict: LOST });
  const S = P.ledger([lost], [trade({ seller: ME, buyer: OTHER, tokens: 40, paid: 4, n: lost })], ME);
  near(assert, S.pnl, -1, 1e-9); near(assert, S.replaced, -5, 1e-9); near(assert, S.adj, 4, 1e-9, 'the sale adds its price');
  // half sold, the rest won
  const won = pred({ id: 'w', stake: 10, cp: 30, sponsored: 5, verdict: WON });
  const H = P.ledger([won], [trade({ seller: ME, buyer: OTHER, tokens: 20, paid: 4, n: won })], ME);
  near(assert, H.pnl, 4 - 2.5 + (20 - 2.5), 1e-9);
  // the maker sells its side of the same bet: its own collateral is the cost, the whole stake the replaced result
  const K = P.ledger([lost], [trade({ seller: MAKER, buyer: OTHER, tokens: 40, paid: 12, n: lost, side: 'C' })], MAKER);
  near(assert, K.replaced, 10, 1e-9); near(assert, K.pnl, 12 - 30, 1e-9);
  const pos = P.positions([lost], S, ME)[0];
  assert.equal(pos.stake, 10); assert.equal(pos.sponsored, 5); near(assert, pos.pnl, -1, 1e-9, 'a position keeps the whole stake, with the sponsor\'s part beside it');
});

/** a small market: two bettors, two makers, sponsored stakes on some, and a wallet the lists do not have on the bettor's side */
const market = () => [
  pred({ id: 'a', stake: 1000, cp: 700, sponsored: 500, verdict: WON, claimed: true }), pred({ id: 'b', stake: 60, cp: 40, sponsored: 60, verdict: LOST, claimed: true }), pred({ id: 'c', stake: 30, cp: 40, verdict: LOST, claimed: true }), pred({ id: 'd', stake: 25, cp: 75, sponsored: 12.5 }),
  pred({ id: 'e', stake: 80, cp: 20, predictor: OTHER, counterparty: MAKER2, verdict: WON, claimed: true }), pred({ id: 'f', stake: 8, cp: 20, predictor: OTHER, sponsored: 8, verdict: LOST }),
];
const bare = (list) => list.map((n) => P.norm(Object.assign(raw({ id: n.id, stake: n.stake, cp: n.cp, verdict: n.result, claimed: n.settled, predictor: n.predictor, counterparty: n.counterparty }), { sponsorship: null })));

test('the snapshot\'s rows: a bettor on its own money, its maker on the whole stake, the sums adding up to the sponsors\' money', () => {
  const A = json(P.aggregate(market())), Z = json(P.aggregate(bare(market())));   // Z: the same bets, nobody sponsored
  const row = (X, list, a) => X[list].find((r) => r.address === a);
  const me = row(A, 'bettors', ME), other = row(A, 'bettors', OTHER);
  near(assert, me.pnl, (1700 - 500) + 0 - 30, 1e-9); near(assert, me.roi, (1170 / 530) * 100, 1e-6); assert.equal(me.wagered, 1115); assert.equal(me.sponsored, 560); near(assert, me.biggestWin, 1200, 1e-9);
  near(assert, other.pnl, 20, 1e-9); near(assert, other.roi, 25, 1e-6, 'the free bet is in neither part of the ratio'); assert.equal(other.sponsored, 8);
  assert.equal('sponsored' in row(Z, 'bettors', ME), false, 'a row without a sponsor stays as it was');
  assert.equal(A.totals.sponsored, 568); assert.equal(Z.totals.sponsored, 0, 'a new snapshot says so when there is none; an older one says nothing');
  // everything on the makers' side, the volumes and the market's own figures are the same as without a sponsor
  assert.deepEqual(A.makers, Z.makers); assert.deepEqual(A.vig, Z.vig);
  for (const k of ['volume', 'n', 'settled', 'wagered', 'cpCommitted']) assert.deepEqual(A.totals[k], Z.totals[k], k);
  near(assert, A.bettors.reduce((x, r) => x + r.pnl, 0) + A.makers.reduce((x, r) => x + r.pnl, 0), 568, 1e-9, 'bettors and makers together end up with what the sponsors paid');
  near(assert, Z.bettors.reduce((x, r) => x + r.pnl, 0) + Z.makers.reduce((x, r) => x + r.pnl, 0), 0, 1e-9);
  // the bettor's days carry its own results too
  near(assert, A.bettors.reduce((x, r) => x + r.pnl, 0), A.daily.reduce((x, d) => x + d.settledPnl, 0), 1e-6, 'the days add up to the rows');
});

test('big wins: a result over $500 on the bettor\'s own money, with the sponsor\'s part on a traded position', () => {
  const half = pred({ id: 'h', stake: 700, cp: 300, sponsored: 350, verdict: WON, claimed: true });   // 300 on the whole stake, 650 on its own
  const A = json(P.aggregate([half]));
  assert.deepEqual(A.bigWins.map((r) => [r.id, r.sp]), [['h', 350]]);
  assert.equal(json(P.aggregate(bare([half]))).bigWins.length, 0);
  const sold = json(P.aggregate([half], { trades: [trade({ seller: ME, buyer: OTHER, tokens: 1000, paid: 900, n: half })] })).bigWins;
  assert.equal(sold.length, 1); near(assert, sold[0].gp.lp, 550, 1e-6, 'price − own stake'); assert.equal(sold[0].gp.sp, 350); assert.equal(sold[0].gp.s, 700);
});

test('a maker\'s totals count every bet it took; every list and every other figure stays on the predictions listed', () => {
  P.EXCLUDED.add(GHOST);
  try {
    const listed = market(), more = [pred({ id: 'x', stake: 50, cp: 100, predictor: GHOST, verdict: WON, claimed: true }), pred({ id: 'y', stake: 7, cp: 9, predictor: GHOST, verdict: LOST, claimed: true }), pred({ id: 'z', stake: 3, cp: 9, predictor: GHOST })];
    const A = json(P.aggregate(listed)), B = json(P.aggregate(listed.concat(more)));
    const m = (X) => X.makers.find((r) => r.address === MAKER);
    assert.equal(m(B).n, m(A).n + 3); near(assert, m(B).pnl, m(A).pnl - 100 + 7, 1e-9); near(assert, m(B).wagered, m(A).wagered + 118, 1e-9); assert.equal(m(B).won, m(A).won + 1); assert.equal(m(B).lost, m(A).lost + 1); assert.equal(m(B).open, m(A).open + 1);
    // nothing else moves, the vig page's figures included, and no bet of theirs shows anywhere
    const rest = (X) => { const c = json(X); delete c.makers; delete c.builtAt; delete c.generatedAt; return c; };
    assert.deepEqual(rest(B), rest(A));
    for (const k of ['cats', 'topCat', 'avgLegs', 'avgOdds', 'avgVig', 'biggestWin', 'biggestStake', 'first', 'last']) assert.deepEqual(m(B)[k], m(A)[k], k + ' is made of the predictions listed');
    assert.doesNotMatch(JSON.stringify(B), new RegExp(GHOST), 'its address is nowhere');
    assert.deepEqual(Object.keys(m(B)).sort(), Object.keys(m(A)).sort(), 'and nothing in the row says how many');
    // a maker that is not in the lists itself gets no row through this
    assert.equal(json(P.aggregate(listed.concat([pred({ id: 'q', stake: 5, cp: 5, predictor: GHOST, counterparty: w('7'), verdict: LOST })]))).makers.some((r) => r.address === w('7')), false);
  } finally { P.EXCLUDED.delete(GHOST); }
});

test('a maker that traded its tokens: their cost is that of every bet it took on those picks', () => {
  P.EXCLUDED.add(GHOST);
  try {
    // 40 tokens at 30 and 40 at 10 on the same picks: half of the 80 sold for 25 before the verdict cost 20, not 30
    const a = pred({ id: 'p1', pc: 'pc-p', stake: 10, cp: 30 }), b = pred({ id: 'p2', pc: 'pc-p', stake: 30, cp: 10, predictor: GHOST });
    const sale = trade({ seller: MAKER, buyer: OTHER, tokens: 40, paid: 25, n: a, side: 'C' }), row = (list) => json(P.aggregate(list, { trades: [sale] })).makers[0];
    near(assert, row([a]).pnl, 25 - 30, 1e-9); near(assert, row([a, b]).pnl, 25 - 20, 1e-9); near(assert, row([a, b]).secondary, 5, 1e-9);
    // decided: the sale, and the verdict on the 40 it still holds (they win), nothing counted twice
    const done = [pred({ id: 'p1', pc: 'pc-p', stake: 10, cp: 30, verdict: LOST }), pred({ id: 'p2', pc: 'pc-p', stake: 30, cp: 10, predictor: GHOST, verdict: LOST })];
    near(assert, json(P.aggregate(done, { trades: [Object.assign({}, sale, { vP: 0, vC: 1, dAt: P.decidedAt(done[0]) })] })).makers[0].pnl, 25 + 40 - 40, 1e-9);
  } finally { P.EXCLUDED.delete(GHOST); }
});

test('the ideas\' bettors are picked by what their bets make whoever copies them: at the full stake, held to the verdict', () => {
  /** n decided bets at even odds, the first `won` of them won, sp of every $100 stake a sponsor's */
  const run = (n, won, sp) => Array.from({ length: n }, (_, i) => pred({ id: 'r' + i, stake: 100, cp: 100, sponsored: sp, verdict: i < won ? WON : LOST, claimed: true, t: T0 + i * DAY }));
  const row = (list, trades) => json(P.aggregate(list, { trades })).bettors.find((b) => b.address === ME), figures = (b) => [b.pnl, b.heldPnl, b.heldStake, Math.round(b.heldRoi * 100) / 100];
  const winners = (list, trades) => json(P.ideas(list, P.aggregate(list, { trades }), T0 + 20 * DAY)).bettors;
  // twelve bets, half of every stake a sponsor's: seven won and five lost make the bettor 800 on its own money, a copier 200
  assert.deepEqual(figures(row(run(12, 7, 50))), [800, 200, 1200, 16.67]); assert.deepEqual(winners(run(12, 7, 50)), []);
  // nine won: 600 for a copier, over the $500; the file has the bettor's own figures beside it
  assert.deepEqual(winners(run(12, 9, 50)).map((r) => [r.address, r.pnl, r.roi, r.sponsored, r.heldPnl, r.heldStake, r.heldRoi]), [[ME, 1200, 200, 600, 600, 1200, 50]]);
  // a big bet sold at a profit before it lost: 2,600 for the bettor, 400 lost for whoever held the same bets
  const big = pred({ id: 'big', stake: 1000, cp: 3000, verdict: LOST, claimed: true, t: T0 + 13 * DAY }), sale = [trade({ t: big.t + DAY / 4, seller: ME, buyer: OTHER, tokens: 4000, paid: 3000, n: big })], sold = run(12, 9).concat(big);
  assert.deepEqual(figures(row(sold, sale)), [2600, -400, 2200, -18.18]); assert.deepEqual(winners(sold, sale), []);
  // a void bet and an open one are in neither figure; a maker's row has none of them
  const more = run(12, 9).concat(pred({ id: 'v', stake: 70, cp: 10, verdict: VOID, claimed: true }), pred({ id: 'o', stake: 80, cp: 10 })); assert.deepEqual(figures(row(more)), [600, 600, 1200, 50]);
  assert.deepEqual(Object.keys(json(P.aggregate(more)).makers[0]).filter((k) => /^held/.test(k)), []); assert.equal(row([pred({ id: 'o', stake: 80, cp: 10 })]).heldRoi, null);
  // the bigger result for a copier comes first, whatever the bettor made itself
  const other = run(12, 10).map((n) => Object.assign(n, { id: 'x' + n.id, predictor: OTHER })); assert.deepEqual(winners(run(12, 9, 50).concat(other)).map((r) => [r.address, r.pnl, r.heldPnl]), [[OTHER, 800, 800], [ME, 1200, 600]]);
});

test('fullRoi: the ROI a sponsored bettor would have, had nobody paid a part of its stakes, its token sales counted as everybody\'s', () => {
  // decided bets (one won, one lost, one void), an open one half of which it sold, one sold before it won, one sold before it was lost
  const day = (d) => T0 + d * DAY, bets = (sp) => [
    pred({ id: 'w', stake: 100, cp: 150, sponsored: sp && 40, verdict: WON, claimed: true, t: day(0) }), pred({ id: 'l', stake: 80, cp: 40, sponsored: sp && 80, verdict: LOST, claimed: true, t: day(1) }),
    pred({ id: 'v', stake: 60, cp: 20, sponsored: sp && 30, verdict: VOID, claimed: true, t: day(2) }), pred({ id: 'o', stake: 90, cp: 30, sponsored: sp && 45, t: day(3) }),
    pred({ id: 's', stake: 50, cp: 50, sponsored: sp && 20, verdict: WON, claimed: true, t: day(4) }), pred({ id: 'x', stake: 200, cp: 600, sponsored: sp && 10, verdict: LOST, claimed: true, t: day(5) })];
  const sales = (l) => [['o', 60, 50], ['s', 100, 70], ['x', 800, 500]].map(([id, tokens, paid]) => { const n = l.find((x) => x.id === id); return trade({ t: n.t + DAY / 4, seller: ME, buyer: OTHER, tokens, paid, n }); });
  const row = (sp) => { const l = bets(sp); return json(P.aggregate(l, { trades: sales(l) })).bettors.find((b) => b.address === ME); }, paid = row(true), none = row(0);
  // +150 − 80, void 0; sales: 50 for half of a 90 stake, 70 for one of 50, 500 for one of 200, on 100 + 80 + 60 + 45 + 50 + 200
  near(assert, none.roi, (150 - 80 + 5 + 20 + 300) / 535 * 100, 1e-9); near(assert, paid.fullRoi, none.roi, 1e-9);
  assert.ok(paid.roi > none.roi + 20, 'on its own money it is another'); assert.ok(Math.abs(paid.heldRoi - none.roi) > 50, 'and so it is without the sales');
  assert.ok(!('fullRoi' in none), 'only where a sponsor paid'); assert.ok(!('fullAdj' in paid));
  // everything paid by a sponsor: no return on its own money, one on the full stakes
  const all = json(P.aggregate([pred({ id: 'a', stake: 20, cp: 10, sponsored: 20, verdict: LOST, claimed: true })])).bettors[0]; assert.deepEqual([all.roi, all.fullRoi], [null, -100]);
});

test('a wallet\'s history and the tax rows go by its own money', () => {
  const all = market();
  const H = P.historyFromPredictions(all.filter((n) => n.predictor === ME), ME, false), HM = P.historyFromPredictions(all.filter((n) => n.counterparty === MAKER), MAKER, true);
  near(assert, H.reduce((x, d) => x + d.pnl, 0), 1170, 1e-9); near(assert, HM.reduce((x, d) => x + d.pnl, 0), -700 + 60 + 30, 1e-9, 'the maker\'s days by the whole stake');
  const row = P.taxRows(all, ME).find((x) => x[8] === 500), t = P.fromTaxRow(row);
  assert.equal(t.stakeW, 500); assert.equal(t.pnlW, 1200); assert.equal(t.sponsored, 500); near(assert, t.stakeW + t.pnlW, 1700, 1e-9, 'its payout is the pool');
  const maker = P.taxRows(all, MAKER).map(P.fromTaxRow); near(assert, maker.reduce((x, d) => x + d.pnlW, 0), -700 + 60 + 30 + 8, 1e-9);
  assert.equal(P.taxRows(all, MAKER).every((x) => x.length === 8), true, 'the maker\'s rows, and those without a sponsor, keep their length'); assert.equal(P.ROWS_FMT, 1);
});
