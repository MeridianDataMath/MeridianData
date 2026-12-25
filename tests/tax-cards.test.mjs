// The Tax center's USDe lots card on a stand-in page (tests/_dom.mjs), from a real account's captured rows: what the
// card and its files say when what they were built from has a gap. And the live read of a wallet's Predict record.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { page } from './_dom.mjs';
import { load, root } from './_load.mjs';
import { perps, events } from './_tax-fixture.mjs';

const tab = page();
Object.defineProperty(Object.getPrototypeOf(tab.document.body), 'options', { get() { return this.querySelectorAll('option'); } });   // (a select's)
const TAX = ['core', 'tz', 'periods', 'fx', 'ledger', 'load', 'fills', 'funding', 'predict', 'lots', 'holdings', 'summary', 'methodology', 'exports', 'ui', 'view-lots', 'view-holdings', 'view-predict'];
const MD = load(['js/util.js', 'js/api.js', 'js/analytics.js', 'js/ui.js', 'js/router.js', 'js/predict/api.js', 'js/predict/analytics.js', ...TAX.map((f) => 'js/tax/' + f + '.js')]);
const T = MD.tax, LO = T.lots, P = MD.predict, PR = T.predict;
const DAY = 86400000, ADDR = '0x' + 'a1'.repeat(20);
const settle = async () => { for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r)); };

// 0x2f46… to 1 Oct 2026: its whole history as T.load.lifetime returns it
const d = perps('perps-0x2f46-to-2026-10-01.json');
const TR = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/tax/transfers-0x2f46.json'), 'utf8')).transfers, tokenOf = (name) => (d.tokens.find((t) => t.name === name) || {}).address;
const transfers = TR.rows.map((r) => Object.fromEntries(TR.cols.map((c, i) => [c, r[i]]))).map((t) => Object.assign(t, { tokenAddress: tokenOf(t.tokenName), toTokenAddress: tokenOf(t.toTokenName) }));
const start = Math.floor(d.createdAt / DAY) * DAY, end = Date.UTC(2026, 9, 1);
const lifetime = (o = {}) => {
  const ev = events(MD, d, start, end); ev.transfers = transfers.filter((t) => t.createdAt < end);
  if (o.without) ev.fills = ev.fills.filter((f, i) => i !== o.without);
  const D = T.fills.disposals(ev, { ledger: { days: [], totals: { realized: 0, C: { realized: 0 } } }, period: { start, end, tz: 'UTC' }, ref: d.ref, tz: 'UTC' });
  return { ev, D, dayRows: d.balance.filter((r) => Number(r.time) < end) };
};
/** the card for September 2026, FIFO per pool; o: {perps (lifetime's options), predict (the Predict card's data), others,
 *  act (what the reader does with it)} */
async function card(o = {}) {
  T.load.lifetime = async () => lifetime(o.perps); MD.util.clockSkew = end + 15 * 60000 - Date.now();   // a quarter past midnight on 1 October by the exchange's clock
  const el = tab.document.createElement('div'), left = new AbortController(), ends = []; tab.document.body.appendChild(el); let L = null;
  T.viewLots.render(el, { addr: ADDR, sa: { id: d.sid, createdAt: d.createdAt }, others: o.others || [], ref: d.ref, period: { start: Date.UTC(2026, 8, 1), end, tz: 'UTC', preset: 'cal', startText: 'a', endText: 'b' }, money: T.fx.money(null, 'UTC'), fname: (k) => k + '.csv',
    params: { lot: 'fifo', lscope: 'pool' }, predict: async () => o.predict || { missing: true }, signal: left.signal, onCleanup: (f) => ends.push(f), onResult: (x) => { L = x; } });
  await settle(); if (o.act) await o.act(el); left.abort(); for (const f of ends) f(); el.remove();
  const files = L.files(), f = T.exports.build('lots-disposals', files.ectx);
  return { text: el.textContent, L, warnings: L.warnings, file: f, rows: Object.fromEntries(files.extra), completeness: files.extra.filter((r) => r[0] === 'Completeness').map((r) => r[1]) };
}

test('the USDe lots of a whole account: the flows add up to the exchange\'s balance, nothing is marked', async () => {
  const c = await card();
  assert.match(c.text, /The perps flows add up to the exchange's balance in every pool\./);
  assert.deepEqual(c.warnings, []); assert.deepEqual(c.file.warnings, []); assert.deepEqual(c.completeness, []);
  assert.doesNotMatch(c.text, /Incomplete:/); assert.doesNotMatch(c.text, /other subaccount/);
});

test('opening lots: the browser is asked to keep them, one it would not store is said, and one added or restored in another tab stays when the next is typed in', async () => {
  const KEY = 'md.tax.lots.' + ADDR, stored = () => JSON.parse(tab.store.get(KEY) || '[]').map((x) => x.date), said = () => (tab.document.querySelector('.toast') || {}).textContent, { setItem } = localStorage; let asked = 0;
  Object.defineProperty(globalThis.navigator, 'storage', { configurable: true, value: { persisted: async () => false, persist: async () => { asked++; } } });
  try {
    await card({ act: async (el) => {
      assert.match(el.textContent, /Saved in this browser for this wallet only; nothing is sent anywhere\. The browser may delete them \(Safari does after seven days without a visit\): save a copy\./); assert.ok(el.querySelector('a[href="#/favorites?at=copy"]'));
      const [date, units, cost] = el.querySelectorAll('input'), add = async (d) => { date.value = d; units.value = '10'; cost.value = '9'; el.querySelectorAll('button').find((b) => b.textContent === 'Add').click(); await settle(); };
      localStorage.setItem = () => { throw new Error('QuotaExceededError'); }; await add('2026-07-01'); assert.match(said(), /would not store the lot .*kept for this tab only/); assert.equal(asked, 0); assert.match(el.textContent, /Opening lots \(1\)/); localStorage.setItem = setItem;
      await add('2026-07-02'); assert.deepEqual(stored(), ['2026-07-01', '2026-07-02']); assert.equal(asked, 1);
      tab.otherTab(KEY, [{ at: 'out', date: '2026-06-01', units: 5, cost: 5, ccy: 'USD' }]); await settle(); assert.match(el.textContent, /Opening lots \(1\).*2026-06-01/); await add('2026-07-03'); assert.deepEqual(stored(), ['2026-06-01', '2026-07-03']);
    } });
  } finally { localStorage.setItem = setItem; delete globalThis.navigator.storage; tab.store.delete(KEY); }
});

test('a fill that could not be read: the lots\' own files name the position and the pool it leaves off, as the card does', async () => {
  const c = await card({ perps: { without: 40 } });
  for (const w of [c.warnings, c.file.warnings, c.completeness]) {
    assert.ok(w.some((x) => /^1 position\(s\) whose fills do not reproduce the exchange's totals$/.test(x)), 'the position');
    assert.ok(w.some((x) => /^the perps flows here do not add up to the exchange's balance in: \w+ pool /.test(x)), 'the pool');
  }
  assert.match(c.text, /Incomplete: .*do not reproduce.*do not add up to the exchange's balance/); assert.doesNotMatch(c.text, /add up to the exchange's balance in every pool/);
});

// a prediction the wallet won, as the API lists it: settled on day d of August (null: by nobody yet)
const PW = '0x' + 'b2'.repeat(20), aug = (d, h = 0) => Date.UTC(2026, 7, d, h), wei = (x) => (BigInt(Math.round(x * 1e6)) * 1000000000000n).toString();
const won = (id, stake, cp, d) => ({ predictionId: id, predictor: PW, counterparty: '0x' + 'e1'.repeat(20), predictorCollateral: wei(stake), counterpartyCollateral: wei(cp), predictorToken: 'tp' + id, counterpartyToken: 'tc' + id, settled: d != null, result: d != null ? 'PREDICTOR_WINS' : null,
  createdAt: new Date(aug(1)).toISOString(), settledAt: d != null ? new Date(aug(d)).toISOString() : null, createTxHash: '0xp' + id, settleTxHash: d != null ? '0xs' + id : null,
  pickConfig: { pickConfigId: 'pc-' + id, resolved: true, result: 'PREDICTOR_WINS', picks: [{ conditionId: 'c' + id, predictedOutcome: 'YES', condition: { question: 'Q', endTime: aug(2) / 1000, settled: true, settledAt: aug(2) / 1000, resolvedToYes: true, nonDecisive: false } }] } });

test('live: a win is dated by its payout, from the wallet\'s file or else from its own transfers, and tokens it still holds are not collected', async () => {
  // (w5: collected on day 8, though the API never called it settled)
  const raw = Object.assign([won('w1', 10, 15, 3), won('w2', 20, 30, 4), won('w3', 1, 119, 5), won('w4', 3, 4, 6), won('w5', 2, 3, null)], { total: 5 });
  // the file knows when w1 was paid; w3 was settled by someone, its tokens are in the wallet; the transfers have w2's payout on
  // day 20 (and a stake and money from elsewhere); w4's is nowhere: said, not guessed
  const f1 = P.norm(won('w1', 10, 15, 3)); f1.paid = { t: aug(9), tx: '0xfile' };
  const pages = [[['0xother', PW, 50, aug(21), '0xno'], [P.ESCROW, PW, 50, aug(20), '0xyes'], [P.ESCROW, PW, 5, aug(8), '0xw5']], [[PW, P.ESCROW, 20, aug(1), '0xpw2']], [[P.ESCROW, PW, 7, aug(1), '0xold']]], asked = [];
  const was = {}, stub = { live: async () => true, account: async () => ({ history: [] }), predictionsOf: async () => raw, claimableOf: async () => [{ side: 'PREDICTOR', balance: wei(120), pickConfig: { pickConfigId: 'pc-w3', result: 'PREDICTOR_WINS' } }],
    snapshotFile: async () => ({ builtAt: aug(30), predictions: [JSON.parse(JSON.stringify(P.slim(f1, { stx: true })))], trades: [], cash: { at: aug(29), xf: [[aug(28), -5, null, '0xout']], xfN: 1, bh: [] } }),
    gql: async (q, v) => { asked.push(v); const i = v.after ? Number(v.after) : 0; return { collateralTransfers: { pageInfo: { hasNextPage: i < 2, endCursor: String(i + 1) }, nodes: pages[i].map(([from, to, x, t, tx]) => ({ from, to, value: wei(x), timestamp: new Date(t).toISOString(), transactionHash: tx })) } }; } };
  stub.wallets = { predictAddress: async () => ({ address: PW, via: PW }) };
  for (const k of Object.keys(stub)) { was[k] = P[k]; P[k] = stub[k]; }
  try {
    const D = await T.viewPredict.load(ADDR), when = (id) => { const c = PR.dates(D.prep.mine.find((x) => x.n.id === id)).claim; return c && [c.t, c.exact, c.tx]; };
    assert.deepEqual(['w1', 'w2', 'w3', 'w4', 'w5'].map(when), [[aug(9), true, '0xfile'], [aug(20), true, '0xyes'], null, [aug(6), false, '0xsw4'], [aug(8), true, '0xw5']]);
    assert.deepEqual(asked.map((v) => [v.h, v.after]), [[PW, null], [PW, '1']], 'read back to the earliest win without a date (day 2, when w5 was decided), no further');
    assert.match(PR.payoutNote(D.prep), /^1 payout \(7\.00 USDe\)/); assert.deepEqual(D.prep.transfers.list, [{ t: aug(28), amount: -5, tx: '0xout' }], 'the file\'s transfers, for the lots');
    // a read that fails leaves the settlement's date, said so; one that is cancelled stops the card
    P.gql = async () => { throw new Error('busy'); }; const E = await T.viewPredict.load(ADDR); assert.match(PR.payoutNote(E.prep), /^2 payouts \(57\.00 USDe\)/); assert.match(PR.gaps(E.prep, { claims: true })[1], /^1 win \(payout 5\.00 USDe\) decided, whose winning tokens are no longer held/);
    P.claimableOf = async () => { throw new Error('busy'); }; assert.match(PR.payoutNote((await T.viewPredict.load(ADDR)).prep), /^3 payouts \(177\.00 USDe\)/);
    P.gql = async () => { throw Object.assign(new Error('aborted'), { name: 'AbortError' }); }; await assert.rejects(T.viewPredict.load(ADDR), { name: 'AbortError' });
  } finally { for (const k of Object.keys(was)) P[k] = was[k]; }
});

test('live: a prediction placed in the second where the exchange\'s list ends, but not on it any more, is in the report all the same', async () => {
  // three, the two older ones placed in one second; the list ends between them, the file has a row for each
  const list = [won('c1', 10, 15, 3), won('c2', 20, 30, 4), won('c3', 5, 7, 5)]; list[0].createdAt = new Date(aug(1, 5)).toISOString();
  const file = { builtAt: aug(30), predictions: [JSON.parse(JSON.stringify(P.slim(P.norm(list[0]), { stx: true })))], trades: [], rows: P.taxRows(list.map(P.norm), PW, () => false), rowsFmt: P.ROWS_FMT, truncated: true, total: 3, newest: 1 };
  const was = {}, stub = { live: async () => true, account: async () => ({ history: [] }), predictionsOf: async () => Object.assign(list.slice(0, 2), { truncated: true, total: 3 }), claimableOf: async () => [], snapshotFile: async () => file, gql: async () => { throw new Error('busy'); }, wallets: { predictAddress: async () => ({ address: PW, via: PW }) } };
  for (const k of Object.keys(stub)) { was[k] = P[k]; P[k] = stub[k]; }
  try {
    const { prep } = await T.viewPredict.load(ADDR); assert.deepEqual(prep.items.map((it) => it.stakeW).sort((a, b) => a - b), [5, 10, 20]);
    assert.deepEqual(PR.unlisted(prep, { start: aug(1), end: aug(20), tz: 'UTC' }).map((it) => it.stakeW), [5], 'and the record says that it cannot list it');
  } finally { Object.assign(P, was); }
});

test('a payout without a date of its own marks what goes by the claim under every basis: the figures only when claimed, the record and what is not claimed always', async () => {
  const was = {}, stub = { live: async () => false, wallets: { predictAddress: async () => ({ address: PW, via: PW }) }, snapshotFile: async () => ({ builtAt: aug(30), predictions: [won('w1', 10, 15, 3), won('w2', 20, 30, null)].map((x) => JSON.parse(JSON.stringify(P.slim(Object.assign(P.norm(x), x.settled ? {} : { toClaim: true }), { stx: true })))), trades: [] }) };
  for (const k of Object.keys(stub)) { was[k] = P[k]; P[k] = stub[k]; }
  try {
    for (const mode of PR.MODES) {
      const el = tab.document.createElement('div'); tab.document.body.appendChild(el); let c = null;
      await T.viewPredict.render(el, { addr: ADDR, period: { start: aug(1), end: aug(20), tz: 'UTC', preset: 'cal' }, fname: (k) => k + '.csv', money: T.fx.money(null, 'UTC'), pnlEl: (x) => String(x), mode, signal: new AbortController().signal, onDraw: (x) => { c = x; } });
      const marked = Object.fromEntries(['predict-daily', 'predict-record', 'predict-unclaimed', 'predict-koinly'].map((id) => [id, T.exports.build(id, c).warnings.join()])), dated = /^1 payout \(25\.00 USDe\) dated by the transaction that closed the prediction on-chain/, all = mode === 'claim';
      assert.match(el.textContent, all ? /the money may have arrived later\./ : /the money may have arrived later\. Under this basis only the claim figure here and what is listed as not claimed go by it\./, mode);
      assert.match(marked['predict-record'], dated, mode); assert.match(marked['predict-unclaimed'], dated, mode);
      for (const id of ['predict-daily', 'predict-koinly']) if (all) assert.match(marked[id], dated, id); else assert.equal(marked[id], '', mode + ' ' + id);
      el.remove();
    }
  } finally { for (const k of Object.keys(was)) P[k] = was[k]; }
});

test('a wallet with more predictions than its file keeps in full: the card and the record speak of a gap only where the period has one', async () => {
  const early = P.norm(won('w0', 5, 5, 3)), late = P.norm(won('w1', 10, 15, 3)); for (const n of [early, late]) n.paid = { t: n.settledAt, tx: n.stx };
  const back = 40 * DAY; early.t -= back; early.settledAt -= back; early.paid.t -= back; for (const k of early.picks) { k.settledAt -= back; k.endTime -= back; }
  const file = JSON.parse(JSON.stringify({ builtAt: aug(30), truncated: true, total: 2, newest: 1, predictions: [P.slim(late, { stx: true })], rows: P.taxRows([late, early], PW, () => false), rowsFmt: P.ROWS_FMT, trades: [] }));
  const was = {}, stub = { live: async () => false, wallets: { predictAddress: async () => ({ address: PW, via: PW }) }, snapshotFile: async () => file }; for (const k of Object.keys(stub)) { was[k] = P[k]; P[k] = stub[k]; }
  try {
    for (const [from, lacks] of [[aug(1), 0], [aug(1) - 30 * DAY, 0], [aug(1) - 60 * DAY, 1]]) {
      const el = tab.document.createElement('div'); tab.document.body.appendChild(el); let c = null;
      await T.viewPredict.render(el, { addr: ADDR, period: { start: from, end: aug(20), tz: 'UTC', preset: 'cal' }, fname: (k) => k + '.csv', money: T.fx.money(null, 'UTC'), pnlEl: (x) => String(x), mode: 'claim', signal: new AbortController().signal, onDraw: (x) => { c = x; } });
      const record = T.exports.build('predict-record', c); assert.equal(record.rows.length, 1); assert.equal(c.fig.won, 1 + lacks, 'the figures have every one');
      if (lacks) { assert.match(el.textContent, /the per-prediction export lacks 1 of this period\./); assert.deepEqual(record.warnings, ['This file lists the newest 1 of the wallet\'s 2 predictions only: 1 more of this period is in the period totals, not listed here.']); }
      else { assert.doesNotMatch(el.textContent, /in full/); assert.deepEqual(record.warnings, []); }
      el.remove();
    }
  } finally { for (const k of Object.keys(was)) P[k] = was[k]; }
});

test('an address with predictions of its own whose Predict wallet could not be read, or the other way round: the card, its files and the methodology say what is missing', async () => {
  const was = {}, stub = { live: async () => false, snapshotFile: async () => ({ builtAt: aug(30), predictions: [won('w1', 10, 15, 3)].map((x) => { const n = P.norm(x); n.paid = { t: aug(5), tx: '0xpay' }; return JSON.parse(JSON.stringify(P.slim(n, { stx: true }))); }), trades: [] }) };
  for (const k of Object.keys(stub).concat('wallets')) was[k] = P[k]; Object.assign(P, stub);
  const show = async (pw) => {
    P.wallets = { predictAddress: async () => pw }; const el = tab.document.createElement('div'); tab.document.body.appendChild(el); let c = null, D = null;
    await T.viewPredict.render(el, { addr: PW, period: { start: aug(1), end: aug(20), tz: 'UTC', preset: 'cal' }, fname: (k) => k + '.csv', money: T.fx.money(null, 'UTC'), pnlEl: (x) => String(x), mode: 'claim', signal: new AbortController().signal, onData: (x) => { D = x; }, onDraw: (x) => { c = x; } });
    const text = el.textContent; el.remove(); return { text, files: ['predict-daily', 'predict-record', 'predict-koinly'].map((id) => T.exports.build(id, c)), gaps: PR.gaps(D.prep, { pw: D.pw, period: c.period, claims: true }) };
  };
  try {
    const unread = new Error('HTTP 503'), other = '0x' + 'd4'.repeat(20);
    for (const [pw, card, words] of [[{ address: PW, wallet: other, via: null, active: true, also: null, unread }, /The record of this address's Predict wallet could not be read just now: these are only the predictions placed from the address itself\. Reload to try again/, 'the record of this address\'s Predict wallet could not be read: only predictions placed from the address itself are in'],
      [{ address: PW, wallet: PW, via: PW, active: true, also: null, alsoUnread: unread }, /whether the address itself has predictions of its own too could not be read: any are not in these figures/, 'whether the address itself has Meridian Predict predictions of its own, beside those of its Predict wallet, could not be read: any it has are not in these figures']]) {
      const x = await show(pw); assert.match(x.text, card); assert.ok(!x.text.includes(other.slice(0, 6))); assert.deepEqual(x.gaps, [words]); for (const f of x.files) assert.deepEqual(f.warnings, [words], f.name);
    }
    const ok = await show({ address: PW, wallet: PW, via: PW, active: true, also: null }); assert.deepEqual(ok.gaps, []); assert.doesNotMatch(ok.text, /could not be read/); for (const f of ok.files) assert.deepEqual(f.warnings, []);
  } finally { for (const k of Object.keys(was)) P[k] = was[k]; }
});

test('the lots of a Predict wallet: its transfers are moves, said with the time they were read; what its record lacks is on the card and in the files', async () => {
  const at = Date.UTC(2026, 9, 1, 0, 5), xf = [[aug(20), -40, null, '0xout'], [aug(1) - DAY, 100, null, '0xin']], pw = { address: PW, via: PW };
  const prep = (cash, n = P.norm(won('w2', 20, 30, 4))) => PR.prepare({ norms: [n], trades: [], addr: PW, builtAt: at, cash });
  const paid = P.norm(won('w2', 20, 30, 4)); paid.paid = { t: aug(6), tx: '0xpay' };
  const ok = await card({ predict: { pw, prep: prep({ at, xf, xfN: 2, bh: [[at, 90]] }, paid) } });
  assert.deepEqual(ok.warnings, []); assert.match(ok.text, /Transfers of the Predict wallet \(2, read [^)]+\) are moves between it and the wallet outside Meridian, never a disposal: .* With them its flows add up to its recorded balance\./);
  assert.match(ok.rows['Transfers of the Predict wallet'], /^2 in or out, read 2026-10-01 00:05 UTC: moves/);
  assert.ok(ok.L.runs.disposal.disposals.every((x) => !['received', 'sent'].includes(x.kind)));
  // an older file: no payout dates, no transfers read; and a balance the flows do not reach
  for (const [cash, want] of [[undefined, [/^1 payout \(50\.00 USDe, before the period\) dated by the transaction that closed/, /^the snapshot has not read the transfers of the Predict wallet yet/]], [{ at, xf, xfN: 2, bh: [[at, 95]] }, [/^1 payout/, /^the Predict wallet's flows here are 5\.00 USDe below its recorded balance of 2026-10-01/]]]) {
    const c = await card({ predict: { pw, prep: prep(cash) } });
    for (const w of [c.warnings, c.file.warnings, c.completeness]) { assert.equal(w.length, 2); want.forEach((re, i) => assert.match(w[i], re)); }
    assert.match(c.text, /Incomplete: 1 payout/); assert.doesNotMatch(c.text, /add up to its recorded balance/);
  }
});

test('the holdings: position fees that could not be read at a past instant are named on the card and in its file, and the net equity there says it is before them', async () => {
  const P = { start: Date.UTC(2026, 8, 1), end, tz: 'UTC', preset: 'cal', startText: 'a', endText: 'b' }, led = T.ledger.build({ balance: d.balance, volume: [], ref: d.ref, period: T.periods.resolve({ from: '2026-09-01', to: '2026-09-30', tz: 'UTC' }, { now: end + DAY }) });
  const { ev, D } = lifetime(), show = async (heldFees) => {
    const el = tab.document.createElement('div'); tab.document.body.appendChild(el);
    const v = T.viewHoldings.render(el, { addr: ADDR, sid: d.sid, ref: d.ref, period: P, money: T.fx.money(null, 'UTC'), fname: (k) => k + '.csv', now: end + DAY, led, positions: d.positions, upnl: Promise.resolve([P.start, P.end].map((t) => ({ spec: { res: 'day1', rowT: t - DAY, at: t, now: false }, rows: [] }))), predict: () => null, signal: new AbortController().signal, methodology: null });
    v.setDetail(Object.assign({}, ev, { heldFees }), D, null); await settle(); const text = el.textContent; el.remove(); return { text, warnings: v.warnings(), file: (await v.fileParts()).file };
  };
  const one = (amount) => ({ byPos: new Map([['x', { positionId: 'x', productId: d.positions[0].productId, amount }]]), net: amount });
  const ok = await show(new Map([[P.start, one(0)], [P.end, one(12.5)]])); assert.match(ok.text, /Position fees accrued, not settled \(mPerps\)\$0\.00\$12\.50/); assert.deepEqual(ok.warnings, []); assert.doesNotMatch(ok.text, /could not be read \(/); assert.equal(ok.text.split('net of unsettled funding and position fees').length, 3, 'the row and the change in equity say what is taken off');
  const bad = await show(new Map([[P.start, one(0)], [P.end, { error: 'HTTP 503' }]])), words = 'the mPerp position fees charged and not settled at the period end could not be read (HTTP 503): the equity net of unsettled funding there is before them';
  assert.match(bad.text, /Position fees accrued, not settled \(mPerps\)\$0\.00could not be read/); assert.ok(bad.text.includes('T' + words.slice(1) + '.')); assert.deepEqual(bad.warnings, [words]); assert.deepEqual(bad.file.warnings, [words]); assert.doesNotMatch(bad.text, /funding and position fees/);
});

test('no Predict record found, and the address\'s own could not be read: the holdings, the USDe lots and their files say that it is not known', async () => {
  const unread = new Error('HTTP 503'), words = 'whether the address itself has Meridian Predict predictions of its own, beside those of its Predict wallet, could not be read: any it has are not in these figures';
  const P = { start: Date.UTC(2026, 8, 1), end, tz: 'UTC', preset: 'cal', startText: 'a', endText: 'b' }, holdings = async (D) => {
    const el = tab.document.createElement('div'); tab.document.body.appendChild(el);
    const v = T.viewHoldings.render(el, { addr: ADDR, sid: null, ref: d.ref, period: P, money: T.fx.money(null, 'UTC'), fname: (k) => k + '.csv', now: end + DAY, led: null, positions: [], upnl: null, predict: () => D, signal: new AbortController().signal, methodology: null });
    await settle(); el.remove(); return [v.warnings(), (await v.fileParts()).file.warnings];
  };
  for (const [pw, want] of [[{ address: PW, wallet: PW, via: PW, active: null, also: null, unread, alsoUnread: unread }, [words]], [{ address: PW, wallet: PW, via: PW, active: false, also: null }, []]]) {
    const D = { missing: true, live: false, pw }, c = await card({ predict: D });
    for (const w of [c.warnings, c.file.warnings, c.completeness, ...await holdings(D)]) assert.deepEqual(w, want);
    assert.equal(/Incomplete: whether the address itself/.test(c.text), want.length > 0);
  }
});

test('a wallet with other subaccounts, and an address with predictions beside its Predict wallet\'s: said on the card and in the files', async () => {
  const prep = PR.prepare({ norms: [], trades: [], addr: ADDR });
  const c = await card({ others: ['s-2', 's-3'], predict: { pw: { address: '0x' + 'b2'.repeat(20), via: ADDR, also: ADDR }, prep } });
  assert.match(c.text, /This wallet has 2 other subaccounts: what is held there is not in these lots/); assert.match(c.rows['Scope of the data'], /other subaccounts \(s-2, s-3\)/);
  for (const w of [c.warnings, c.file.warnings, c.completeness]) assert.ok(w.some((x) => /^the address itself has Meridian Predict predictions of its own/.test(x)));
});
