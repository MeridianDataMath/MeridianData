// The Predict build compares the site's PnL with the exchange's own account history for a few wallets each time
// (scripts/build-snapshot.mjs: exchangeCheck and its parts). It must see a wrong way of counting, stay silent about bets
// that settled between the two reads, and never hold up or stop a build.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CHECK, checkPlan, checkWindows, checkCuts, datedResults, pnlOff, exchangeCheck, RAW_V, usableRaw } from '../scripts/build-snapshot.mjs';
import { load, near, withClock } from './_load.mjs';

const P = load(['js/util.js', 'js/api.js', 'js/predict/api.js', 'js/predict/analytics.js']).predict;
const DAY = 86400000, HOUR = 3600000, DAY0 = Date.UTC(2026, 11, 20), NOW = DAY0 + 4 * DAY + 15 * HOUR;
const w = (c) => '0x' + c.repeat(40);
const wei = (x) => (BigInt(Math.round(x * 1e6)) * 1000000000000n).toString();
const cuts = checkCuts(NOW);

test('which wallets: every market maker, the largest by result and by sponsored stakes, the rest by turns until all had theirs', () => {
  const rows = Array.from({ length: 20 }, (_, i) => ({ address: 'w' + String(i).padStart(2, '0'), pnl: i === 7 ? -900 : i === 3 ? 500 : i, sponsored: i === 5 ? 300 : i === 7 ? 900 : i === 9 ? 20 : 0, maker: i === 19 || i === 0 }));
  const a = checkPlan(rows, null);
  assert.deepEqual(a.list.slice(0, 6), ['w00', 'w19', 'w07', 'w03', 'w05', 'w09'], 'makers, the two largest results either way, the two next by sponsored stakes');
  assert.deepEqual(a.list.slice(6), ['w01', 'w02', 'w04', 'w06']); assert.equal(a.next, 'w06');
  const seen = new Set(); let from = null;
  for (let i = 0; i < 5; i++) { const p = checkPlan(rows, from); p.list.forEach((x) => seen.add(x)); assert.equal(p.list.length, 10); assert.equal(new Set(p.list).size, 10); from = p.next; }
  assert.equal(seen.size, 20, 'every wallet within a few builds');
  assert.equal(checkPlan(rows, 'w18').list[6], 'w01', 'after the last one it starts over'); assert.deepEqual(checkPlan([], null), { list: [], next: null });
  assert.equal(checkPlan(rows.slice(0, 2), null).list.length, 2);
});

test('the requests: whole UTC days, never more buckets than asked for, none left out', () => {
  const from = P.LAUNCH_SEC, to = Math.floor(NOW / 1000);
  for (const days of [CHECK.makerDays, CHECK.maxDays]) {
    const list = checkWindows(from, to, days);
    assert.equal(list[0][0], from); assert.equal(list[list.length - 1][1], to);
    list.forEach(([a, b], i) => { assert.ok(Math.ceil((b - a) / 86400) <= days); assert.equal(a % 86400, 0); if (i) assert.equal(a, list[i - 1][1] + 1); });
  }
  assert.ok(CHECK.makerDays <= 40 && CHECK.maxDays <= 365 && CHECK.atOnce <= 4 && CHECK.allMs <= 30000 && CHECK.readMs <= 8000);
});

test('off only where the two differ for good: not for what settled between the reads, or was booked a little later', () => {
  const site = 100, results = [{ t: DAY0 - 5 * DAY, pnl: 70 }, { t: DAY0 + DAY, pnl: 30 }], same = [{ t: DAY0 - 5 * DAY, pnl: 70 }, { t: DAY0 + DAY, pnl: 30 }];
  assert.equal(pnlOff(site, results, same, cuts), null);
  assert.equal(pnlOff(site, results, same.concat({ t: DAY0 + 4 * DAY, pnl: -40 }), cuts), null, 'decided after the site read its predictions');
  assert.equal(pnlOff(site + 12, results.concat({ t: DAY0 + 4 * DAY + HOUR, pnl: 12 }), same, cuts), null, 'decided today, not in the exchange\'s history yet');
  assert.equal(pnlOff(100.04, results, same, cuts), null, 'a few cents are rounding');
  assert.deepEqual(pnlOff(-429.42, [{ t: DAY0 - 5 * DAY, pnl: -429.42 }], [{ t: DAY0 - 5 * DAY, pnl: 427.58 }], cuts), { site: -429.42, exchange: 427.58 }, 'a wrong way of counting');
  assert.deepEqual(pnlOff(site, results, same.concat({ t: DAY0 - 2 * DAY, pnl: 5 }, { t: DAY0 + 4 * DAY, pnl: 1 }), cuts), { site: 100, exchange: 106 }, 'the same with something settled in between');
  assert.equal(cuts.length, 2); assert.ok(cuts.every((t) => t % DAY === 0 && t <= NOW - 6 * HOUR)); assert.equal(checkCuts(DAY0 + 2 * HOUR)[0], DAY0 - DAY, 'just after midnight the day before is not taken yet');
});

test('a wallet\'s dated results add up to its PnL on the site: own money, sales and the maker\'s side', () => {
  const ME = w('a'), MAKER = w('1'), OTHER = w('b');
  const pred = (id, stake, cp, verdict, sponsored, t) => P.norm({ predictionId: id, predictor: ME, counterparty: MAKER, predictorCollateral: wei(stake), counterpartyCollateral: wei(cp), predictorToken: 'tp' + id, counterpartyToken: 'tc' + id, settled: false, result: null, createdAt: new Date(t).toISOString(), settledAt: null, sponsorship: sponsored ? { sponsor: w('5'), collateral: wei(sponsored) } : null,
    pickConfig: { pickConfigId: 'pc' + id, resolved: !!verdict, result: verdict, picks: [{ conditionId: 'c' + id, predictedOutcome: 'YES', condition: { question: 'Q', settled: !!verdict, settledAt: verdict ? (t + DAY) / 1000 : null, resolvedToYes: verdict ? verdict === 'PREDICTOR_WINS' : null } }] } });
  const all = [pred('1', 100, 150, 'PREDICTOR_WINS', 50, DAY0), pred('2', 40, 60, 'COUNTERPARTY_WINS', 40, DAY0 + DAY), pred('3', 10, 30, 'COUNTERPARTY_WINS', 5, DAY0), pred('4', 5, 5, null, 0, DAY0)];
  const trades = [{ t: DAY0 + HOUR, seller: ME, buyer: OTHER, tokens: 40, paid: 4, pc: 'pc3', side: 'P', vP: 0, vC: 1, dAt: DAY0 + DAY, sa: null, q: 'Q' }];
  const agg = P.aggregate(all, { trades });
  for (const [a, row] of [[ME, agg.bettors.find((r) => r.address === ME)], [MAKER, agg.makers.find((r) => r.address === MAKER)]]) {
    const res = datedResults(all, trades, a); near(assert, res.reduce((x, r) => x + r.pnl, 0), row.pnl, 1e-9);
  }
  assert.deepEqual(datedResults(all, trades, ME).map((r) => [Math.round((r.t - DAY0) / HOUR), Math.round(r.pnl * 100) / 100]).sort((x, y) => x[0] - y[0]), [[1, -1], [24, 200], [48, 0]].sort((x, y) => x[0] - y[0]));
});

const wallet = (address, site, days = 365) => ({ address, site, results: [{ t: DAY0 - 5 * DAY, pnl: site }], days });
test('the check: what differs is named, a wallet that could not be read is not compared, and nothing throws', async () => {
  const read = async (a, gte) => { if (a === 'broken') throw new Error('Query timeout'); if (a === 'odd') return [{ t: DAY0, pnl: NaN }]; if (a === 'gone') return null; return gte <= (DAY0 - 5 * DAY) / 1000 ? [{ t: DAY0 - 5 * DAY, pnl: a === 'wrong' ? 5 : 100 }] : []; };
  const r = await exchangeCheck([wallet('fine', 100), wallet('wrong', 100), wallet('broken', 100), wallet('odd', 100), wallet('gone', 100)], read, { cuts, now: NOW });
  assert.deepEqual(r, { at: NOW, checked: 2, off: [{ address: 'wrong', site: 100, exchange: 5 }] });
  assert.deepEqual(await exchangeCheck([], read, { cuts, now: NOW }), { at: NOW, checked: 0, off: [] });
});

test('the check is bounded: four requests at a time, one of a wallet, and it ends on time whatever a request does', async () => {
  let running = 0, most = 0, asked = 0, twice = 0; const busy = new Set();
  const read = async (a, gte) => { asked++; running++; most = Math.max(most, running); if (busy.has(a)) twice++; busy.add(a); await new Promise((r) => setTimeout(r, 2)); running--; busy.delete(a); return [{ t: gte * 1000, pnl: 0 }]; };
  const many = Array.from({ length: 6 }, (_, i) => Object.assign(wallet('m' + i, 0, 40), { results: [] }));
  const r = await exchangeCheck(many, read, { cuts, now: NOW }); assert.equal(r.checked, 6); assert.equal(most, 4); assert.equal(asked, 6 * checkWindows(P.LAUNCH_SEC, Math.floor(NOW / 1000), 40).length);
  assert.equal(twice, 0, 'the largest maker\'s windows at once ran into the time limit, so none was ever compared');
  // a request that fails once is asked once more, one that fails again is not
  let tries = 0; const once = async (a, gte, lte) => { if (++tries === 2) throw new Error('aborted'); return read(a, gte, lte); };
  assert.equal((await exchangeCheck(many.slice(0, 1), once, { cuts, now: NOW })).checked, 1);
  tries = 0; let named = null; assert.equal((await exchangeCheck(many.slice(0, 1), async () => { tries++; throw new Error('Query timeout'); }, { cuts, now: NOW, missed: (l) => { named = l; } })).checked, 0); assert.equal(tries, 2); assert.deepEqual(named, ['m0'], 'the build\'s log names it');
  // a request that never answers: the rest is compared, the build goes on when the check's time is up
  const stuck = (a, gte) => (a === 'stuck' ? new Promise(() => {}) : read(a, gte)); let s = null;
  await withClock(async (pass) => { exchangeCheck([wallet('stuck', 100), Object.assign(wallet('ok', 0), { results: [] })], stuck, { cuts, now: NOW }).then((x) => { s = x; }); await pass(CHECK.allMs - 1); assert.equal(s, null); await pass(1); });
  assert.equal(s && s.checked, 1);
});

test('a raw cache from before the sponsorship was asked for is read again, once', () => {
  assert.equal(usableRaw({ v: 1, at: 1, full: 1, nodes: { a: {} } }), null); assert.equal(usableRaw(null), null); assert.equal(usableRaw({ v: RAW_V }), null);
  const now = { v: RAW_V, at: 1, full: 1, nodes: { a: {} } }; assert.equal(usableRaw(now), now);
});
