// Predict: how stakes a sponsor paid read on the wallet page, the PnL and slip cards, their link previews and in the tax
// report: the wallet's own money in every result and cost, the sponsor's part named with its amount where there is any,
// and nothing about it anywhere else, a file from before the field included. And a market maker's page and card take its
// totals from its row, which counts every bet it took.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, near } from './_load.mjs';

const MD = load(['js/util.js', 'js/router.js', 'js/api.js', 'js/analytics.js', 'js/predict/api.js', 'js/predict/analytics.js', 'js/predict/wallets.js', 'js/cards.js', 'js/pages/predict.js',
  'js/tax/core.js', 'js/tax/tz.js', 'js/tax/periods.js', 'js/tax/fx.js', 'js/tax/predict.js', 'js/tax/summary.js', 'js/tax/methodology.js']);
const U = MD.util, P = MD.predict, T = MD.tax, PR = T.predict, K = MD.cards.make({ U, P });
const DAY = 86400000, HOUR = 3600000, T0 = Date.UTC(2026, 7, 3);
const wei = (x) => (BigInt(Math.round(x * 1e6)) * 1000000000000n).toString();
const w = (c) => '0x' + c.repeat(40);
const ME = w('a'), MAKER = w('1'), BUYER = w('c'), SPONSOR = w('5');
const WON = 'PREDICTOR_WINS', LOST = 'COUNTERPARTY_WINS', VOID = 'NON_DECISIVE';
const json = (x) => JSON.parse(JSON.stringify(x));
const clean = (svg) => { assert.doesNotMatch(svg, /undefined|NaN|Infinity|\[object|-\$0\.00/); return svg; };

/** a prediction as the API has it, through P.norm; sponsored: what a sponsor paid of the stake */
const pred = ({ id, stake, cp, sponsored, verdict = null, claimed = false, t = T0, predictor = ME, counterparty = MAKER }) => P.norm({ predictionId: id, predictor, counterparty, predictorCollateral: wei(stake), counterpartyCollateral: wei(cp), predictorToken: 'tp-' + id, counterpartyToken: 'tc-' + id,
  settled: claimed, result: claimed ? verdict : null, createdAt: new Date(t).toISOString(), settledAt: claimed ? new Date(t + 2 * DAY).toISOString() : null, sponsorship: sponsored == null ? null : { sponsor: SPONSOR, collateral: wei(sponsored) },
  pickConfig: { pickConfigId: 'pc-' + id, resolved: !!verdict, result: verdict, picks: [{ conditionId: 'c-' + id, predictedOutcome: 'YES', condition: { question: 'Question ' + id + '?', endTime: Math.floor((t + DAY) / 1000), settled: !!verdict, settledAt: verdict ? Math.floor((t + DAY) / 1000) : null, resolvedToYes: verdict === WON, nonDecisive: verdict === VOID } }] } });
const trade = ({ t, seller, buyer, tokens, paid, n, side = 'P' }) => Object.assign({ t, seller, buyer, tokens, paid, pc: n.pc, pid: n.id, side, q: 'Q', dAt: n.decided ? P.decidedAt(n) : null, sa: n.settledAt }, !n.decided ? { vP: null, vC: null } : n.won ? { vP: 1, vC: 0 } : { vP: 0, vC: 1 });
/** the wallet's file as the snapshot builder writes it */
const fileOf = (addr, list, extra) => json(Object.assign({ address: addr, builtAt: T0 + 9 * DAY, newest: list.length, truncated: false, predictions: list.map(P.slim), trades: [] }, extra));
const slip = (o) => P.full(json(P.slim(pred(o))));
const words = (svg) => Array.from(svg.matchAll(/<text[^>]*>([^<]*)</g), (m) => m[1]).join(' ');   // a long line is wrapped into two

// ---------- the wallet page ----------
const headline = async (addr, file) => {
  const keep = [P.live, P.snapshotFile, P.loadSnapshot];
  P.live = async () => false; P.snapshotFile = async () => file; P.loadSnapshot = async () => null;
  try { return await P.walletHeadline(addr, { signal: new AbortController().signal }); } finally { [P.live, P.snapshotFile, P.loadSnapshot] = keep; }
};

test('a bettor\'s page: PnL and ROI on its own money, and a note with the amount only where a sponsor paid', async () => {
  const bets = [pred({ id: 'a', stake: 100, cp: 153.19, sponsored: 50, verdict: WON, claimed: true }), pred({ id: 'b', stake: 40, cp: 60, verdict: LOST, claimed: true }), pred({ id: 'c', stake: 20, cp: 20, sponsored: 20 })];
  const { F, isMaker } = await headline(ME, fileOf(ME, bets));
  assert.equal(isMaker, false); near(assert, F.pnl, 203.19 - 40, 1e-6); near(assert, F.roi, (163.19 / 90) * 100, 1e-6);
  assert.match(F.sponsorNote, /sponsor/); assert.match(F.sponsorNote, /\$50/, 'the decided stakes only: the open one\'s is not in the PnL yet');
  const plain = await headline(ME, fileOf(ME, [bets[1]])); assert.equal(plain.F.sponsorNote, ''); near(assert, plain.F.pnl, -40, 1e-9);
  // the same bets in a file from before the field: read as it was built, and nothing said about sponsors
  const old = fileOf(ME, bets); for (const p of old.predictions) delete p.sp;
  const o = await headline(ME, old); near(assert, o.F.pnl, 153.19 - 40, 1e-6); assert.equal(o.F.sponsorNote, '');
  // all of its decided stakes sponsored: a result, but no return on nothing
  const free = await headline(ME, fileOf(ME, [pred({ id: 'f', stake: 2, cp: 6, sponsored: 2, verdict: WON, claimed: true })])); near(assert, free.F.pnl, 8, 1e-9); assert.equal(free.F.roi, null);
});

test('a maker\'s page takes its totals from its row, whatever the size of its file; without one, from the predictions listed', async () => {
  const bets = [pred({ id: 'a', stake: 100, cp: 150, sponsored: 50, verdict: LOST, claimed: true }), pred({ id: 'b', stake: 40, cp: 60, verdict: WON, claimed: true, predictor: BUYER })];
  const listed = await headline(MAKER, fileOf(MAKER, bets));
  assert.equal(listed.isMaker, true); near(assert, listed.F.pnl, 100 - 60, 1e-9, 'the whole stake it took, less the collateral it lost'); assert.equal(listed.F.sponsorNote, '', 'its side has no sponsor');
  const row = Object.assign(json(P.aggregate(bets)).makers[0], { n: 5, pnl: -260, wagered: 900 });
  const x = await headline(MAKER, fileOf(MAKER, bets, { aggRow: { role: 'maker', row } }));
  assert.equal(x.F.pnl, -260); assert.equal(x.agg.n, 5); assert.equal(x.F.fromSnap, false, 'its tables still hold every prediction listed'); assert.equal(x.F.sponsorNote, '');
  assert.equal(x.F.pnlAt, T0 + 9 * DAY, 'as of the snapshot');
  // a bettor's own file is not read this way
  const b = await headline(ME, fileOf(ME, [bets[0]], { aggRow: { role: 'maker', row } })); near(assert, b.F.pnl, -50, 1e-9);
});

// ---------- cards and link previews ----------
test('a slip card and its preview: the bettor\'s own result, and what a sponsor paid of the stake', () => {
  const lost = slip({ id: 'l', stake: 25, cp: 75, sponsored: 12.5, verdict: LOST, claimed: true });
  let svg = clean(K.slipSvg(lost));
  assert.match(svg, />-\$12\.50</, 'it lost its own part'); assert.match(words(svg), /\$25\.00 stake \(\$12\.50 from a sponsor\) · would have paid \$100/);
  const won = slip({ id: 'w', stake: 25, cp: 60, sponsored: 12.5, verdict: WON, claimed: true });
  svg = clean(K.slipSvg(won)); assert.match(svg, />\+\$72\.50</, '85 paid, 12.50 of its own staked'); assert.match(words(svg), /\$85\.00 paid on a \$25\.00 stake \(\$12\.50 from a sponsor\)/); assert.match(svg, />3\.40×</, 'the multiplier is the bet\'s');
  assert.match(K.slipText(won).title, /^Won \+\$72\.50 on a \$25\.00 /); assert.match(K.slipText(won).description, /with \$12\.50 of the stake from a sponsor/);
  const free = slip({ id: 'f', stake: 2, cp: 6, sponsored: 2, verdict: LOST, claimed: true });
  svg = clean(K.slipSvg(free)); assert.match(svg, />\$0\.00</, 'it lost nothing of its own'); assert.match(words(svg), /\$2\.00 stake \(all from a sponsor\) · would have paid \$8\.00/);
  // a bet nobody sponsored says nothing about it, and neither does one from a file from before the field
  const before = json(P.slim(pred({ id: 'l', stake: 25, cp: 75, sponsored: 12.5, verdict: LOST, claimed: true }))); delete before.sp;
  for (const n of [slip({ id: 'n', stake: 25, cp: 75, verdict: LOST, claimed: true }), P.full(before)]) { svg = clean(K.slipSvg(n)); assert.match(svg, />-\$25\.00</); assert.match(words(svg), /\$25\.00 stake · would have paid \$100/); assert.doesNotMatch(svg + JSON.stringify(K.slipText(n)), /sponsor/); }
});

test('a wallet\'s card names the sponsor\'s part of its stakes, without the amount when dollars are hidden', () => {
  const row = { address: ME, n: 3, won: 1, lost: 1, pnl: 163.19, roi: 181.3, wagered: 160, winRate: 50, avgOdds: 0.4, first: T0, topCat: 'Sports', sponsored: 50 };
  const svg = clean(K.walletSvg(row, null, false)); assert.match(svg, /Top category Sports · since Aug 3, 2026 · a sponsor paid \$50(\.00)? of its stakes</);
  const hidden = K.flexSvg(Object.assign(K.walletInput(row, null, false), { hideAmounts: true })); assert.match(hidden, /a sponsor paid part of its stakes</); assert.doesNotMatch(hidden, /\$\d/);
  assert.match(K.walletText(row, false).description, /a sponsor paid \$50(\.00)? of its stakes, not counted as its own/);
  const plain = Object.assign({}, row); delete plain.sponsored;
  assert.doesNotMatch(K.walletSvg(plain, null, false) + K.walletText(plain, false).description, /sponsor/); assert.match(K.walletSvg(plain, null, false), /Top category Sports · since Aug 3, 2026</);
  assert.doesNotMatch(K.walletSvg(row, null, true) + K.walletText(row, true).description, /sponsor/, 'not on a maker\'s');
});

test('curves: a bettor\'s ends at its own result, a maker\'s at the whole stakes it took; a maker\'s card draws the one the snapshot built', () => {
  const bets = [pred({ id: 'a', stake: 100, cp: 150, sponsored: 50, verdict: LOST, claimed: true }), pred({ id: 'b', stake: 40, cp: 60, sponsored: 10, verdict: WON, claimed: true, t: T0 + DAY })];
  const end = (c) => c[c.length - 1][1];
  near(assert, end(K.walletCurve(fileOf(ME, bets), ME)), -50 + 70, 1e-9); near(assert, end(K.walletCurve(fileOf(MAKER, bets), MAKER)), 100 - 60, 1e-9);
  const row = { address: MAKER, n: 20, won: 10, lost: 10, pnl: 40, roi: 4, wagered: 1000, winRate: 50, first: T0 };
  assert.match(clean(K.walletSvg(row, fileOf(MAKER, bets), true)), /Equity curve · /, 'a file from before it: from its predictions');
  // the file's own curve counts every bet the maker took, as its row does: it is the one drawn, whatever the file's size
  const more = Object.assign({}, row, { n: 21, pnl: -3910.27 }), curve = [[T0 / 1000 - 86400, 0], [T0 / 1000, 100], [T0 / 1000 + 86400, -3910.27]];
  assert.deepEqual(K.walletCurve(fileOf(MAKER, bets, { curve }), MAKER), curve); assert.deepEqual(K.walletCurve(fileOf(MAKER, bets, { curve, truncated: true }), MAKER), curve); assert.equal(K.walletCurve(fileOf(MAKER, bets, { truncated: true }), MAKER), null);
  const svg = clean(K.walletSvg(more, fileOf(MAKER, bets, { curve }), true)); assert.match(svg, />-\$3,910\.27</); assert.match(svg, /Equity curve · /);
});

// ---------- the tax report ----------
const USD = T.fx.money(null, 'UTC'), YEAR = { start: Date.UTC(2026, 0, 1), end: Date.UTC(2027, 0, 1), tz: 'UTC' };
const ctx = (mode, money = USD) => ({ tz: 'UTC', money, mode, period: YEAR, fname: (k) => k + '.csv' });
const col = (f, name) => { const c = f.columns.find((x) => x[0] === name); assert.ok(c, 'no column ' + name); return c[1]; };
const figs = (prep, mode, money = USD) => PR.figures(PR.book(prep, mode), PR.tail(prep, mode, YEAR), YEAR, money, 'UTC');
const book = () => {
  const won = pred({ id: 'w', stake: 100, cp: 153.19, sponsored: 50, verdict: WON, claimed: true }), lost = pred({ id: 'l', stake: 30, cp: 40, sponsored: 10, verdict: LOST, claimed: true, t: T0 + HOUR }), open = pred({ id: 'o', stake: 20, cp: 60, sponsored: 5, t: T0 + 2 * HOUR }), sold = pred({ id: 's', stake: 10, cp: 30, sponsored: 5, t: T0 + 3 * HOUR });
  return { norms: [won, lost, open, sold], trades: [trade({ t: T0 + 4 * HOUR, seller: ME, buyer: BUYER, tokens: 40, paid: 4, n: sold })] };
};
const SP_WORDS = /sponsor/i;
/** a file of sections as it is written: titles, column names and cells */
const printed = (f) => JSON.stringify(f.sections.map((s) => [s.title, s.columns.map((c) => c[0]), s.rows.map((r) => (Array.isArray(r) ? r : s.columns.map((c) => c[1](r))))]));

test('the tax report: the own stake is the cost, the sponsored part stands beside it, with one line about its tax', () => {
  const prep = PR.prepare(Object.assign(book(), { addr: ME }));
  for (const mode of PR.MODES) {
    const F = figs(prep, mode);
    near(assert, F.winGain, 253.19 - 50, 1e-9, mode); near(assert, F.lostStakes, 20, 1e-9, mode); near(assert, F.payouts, 253.19, 1e-9); near(assert, F.ledgerLosses, -1, 1e-9, 'sold for 4, its own part cost 5');
    near(assert, F.pnl, 203.19 - 20 - 1, 1e-9, mode + ': the money it made'); near(assert, F.winGain - F.lostStakes + F.ledgerGains + F.ledgerLosses, F.pnl, 1e-9);
    assert.equal(F.wagered, 160, 'the wagered figure stays the whole stakes'); assert.equal(F.sponsored, 70); assert.equal(F.sponsoredWon, 50);
  }
  assert.equal(prep.sponsored, 70);
  const said = PR.sponsorText(prep); assert.match(said, /\$70\.00/); assert.match(said, /a question for a tax adviser\.$/); assert.equal(said.match(/tax adviser/g).length, 1);
  assert.ok(PR.footnote('claim', prep).includes(said));
  // the files: the cost is the own part, the sponsor's a column of its own at the end
  const f = PR.recordFile(prep, ctx('claim')), r = f.rows.find((x) => x.n.id === 'w'), last = f.columns[f.columns.length - 1][0];
  assert.match(last, SP_WORDS); assert.equal(col(f, last)(r), '50'); assert.equal(col(f, 'Own stake or collateral USD')(r), '50'); assert.equal(col(f, 'Cost USD (own stake or collateral × share held)')(r), '50'); assert.equal(col(f, 'Net USD (± PnL × share held)')(r), '203.19');
  const d = PR.dailyFile(figs(prep, 'claim'), ctx('claim')); assert.equal(d.columns.filter((c) => SP_WORDS.test(c[0])).length, 2);
  const sum = (name) => d.rows.reduce((a, x) => a + Number(col(d, name)(x)), 0); near(assert, sum('Of the wagered: paid by a sponsor USD'), 70, 1e-6); near(assert, sum('Of the winnings: the sponsor\'s part of won stakes USD'), 50, 1e-6);
  const S = T.summary.summaryFile({ period: YEAR, money: USD, fname: (k) => k + '.csv', perps: null, hold: [], predict: { prep, mode: 'claim' }, lots: null, warnings: [] }).sections[0].rows;
  const line = (k) => S.find((x) => x[0].startsWith(k)); assert.equal(line('Predict stakes paid by a sponsor')[1], '70'); assert.equal(line('Predict winnings that are the sponsor')[1], '50'); assert.match(line('Predict winnings (')[0], /own stake/);
  // by class: proceeds less costs is the result, the costs its own money
  const c = T.summary.predict(prep, 'claim', YEAR, USD); near(assert, c.proceeds - c.costs, figs(prep, 'claim').pnl, 1e-9); near(assert, c.costs, 50 + 20 + 5, 1e-9);
});

test('the USDe lots: what leaves the wallet is its own part of a stake, what comes in is the whole payout', () => {
  const cash = PR.cash(PR.prepare(Object.assign(book(), { addr: ME }))), of = (kind) => cash.filter((c) => c.kind === kind).map((c) => c.amount);
  assert.deepEqual(of('stake'), [-50, -20, -15, -5]); assert.equal(of('payout').length, 1); near(assert, of('payout')[0], 253.19, 1e-9); assert.deepEqual(of('sale'), [4]);
  assert.deepEqual(PR.cash(PR.prepare({ addr: ME, norms: [pred({ id: 'a', stake: 10, cp: 30, sponsored: 10 })], trades: [] })), [], 'a stake a sponsor paid whole takes nothing out of the wallet');
});

test('a wallet without a sponsor, a maker and a file from before the field: the report says nothing about sponsors', () => {
  const bare = book(); bare.norms = bare.norms.map((n) => Object.assign({}, n, { sponsored: 0, pnl: n.won ? n.cp : n.lost ? -n.stake : 0 }));
  const lists = [PR.prepare(Object.assign(bare, { addr: ME })), PR.prepare(Object.assign(book(), { addr: MAKER }))];
  for (const prep of lists) {
    assert.equal(PR.sponsorText(prep), null); assert.doesNotMatch(PR.footnote('claim', prep), SP_WORDS);
    const f = PR.recordFile(prep, ctx('claim')), F = figs(prep, 'claim'), d = PR.dailyFile(F, ctx('claim'));
    assert.equal(f.columns.concat(d.columns).some((c) => SP_WORDS.test(c[0])), false); assert.equal(F.sponsored, 0);
    assert.doesNotMatch(printed(T.summary.summaryFile({ period: YEAR, money: USD, fname: (k) => k + '.csv', perps: null, hold: [], predict: { prep, mode: 'claim' }, lots: null, warnings: [] })), SP_WORDS);
  }
  near(assert, figs(lists[1], 'claim').pnl, -153.19 + 30, 1e-9, 'the maker: the whole stake of the lost bet, less its collateral on the won one');
});

test('a truncated file\'s rows: the same report as every prediction loaded, the sponsored part included; open stakes at an instant cost the own part', () => {
  const { norms, trades } = book();
  const full = PR.prepare({ norms, trades, addr: ME }), rows = json(P.taxRows(norms, ME, (n) => n.id === 's')), cut = PR.prepare({ norms: json(norms.slice(0, 1).map(P.slim)).map(P.unslim), trades: [], rows, rowsFmt: P.ROWS_FMT, truncated: true, total: 4, newest: 1, addr: ME });
  const a = figs(full, 'claim'), b = figs(cut, 'claim');
  for (const k of ['winGain', 'lostStakes', 'wagered', 'sponsored', 'sponsoredWon']) near(assert, b[k], a[k], 1e-3, k);
  // before its sale the traded bet is an open one like the others: a compact row finds it by its time and whole stake
  const rowed = PR.prepare({ norms, trades, rows, rowsFmt: P.ROWS_FMT, truncated: true, total: 4, newest: 1, addr: ME });
  for (const prep of [full, rowed]) { const h = PR.holdingsAt(prep, T0 + 3.5 * HOUR); assert.equal(h.open.n, 4); near(assert, h.open.cost, 50 + 20 + 15 + 5, 1e-3); assert.equal(h.tokens.n, 0); }
  assert.equal(PR.holdingsAt(rowed, T0 + 5 * HOUR).open.n, 3, 'sold since');
});
