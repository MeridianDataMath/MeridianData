// What the Predict pages are drawn from (P.loadSnapshot: the published snapshot, the one already held, or one built in the
// browser where the exchange answers this site) and the Bettors table on it: its order, filters, places and page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { P, U, MD, open, fire, seconds, pred, wallet, ME, OTHER, MAKER, WON, NOW, DAY } from './_predict.mjs';

const MIN = 60000, builtAt = (ago) => Date.now() - ago * MIN;
const agg = () => JSON.parse(JSON.stringify(P.aggregate([pred('a', { verdict: WON }), pred('b', { predictor: OTHER })], { trades: [] })));
const answer = (o) => ({ ok: true, status: 200, headers: { get: () => null }, json: async () => o }), refusal = (status) => ({ ok: false, status, headers: { get: () => null } });
/** loadSnapshot against these answers for data/predict.json, one a request; held: a snapshot it has already */
const load = async (answers, { held = null, live = false, windowed } = {}, fn) => {
  const keep = [P.live, P.predictionsWindowed]; let n = 0; P._snap = held; P._snapAt = 0; P.live = async () => live; if (windowed) P.predictionsWindowed = windowed;
  globalThis.fetch = async (url) => { assert.equal(url, 'data/predict.json'); const a = answers[Math.min(n++, answers.length - 1)]; if (a instanceof Error) throw a; return a; };
  try { return await fn(() => n); } finally { [P.live, P.predictionsWindowed] = keep; P._snap = null; P._snapAt = 0; }
};
const real = P.loadSnapshot;

test('the published snapshot: one download for everyone who asks, kept for a minute, never exchanged for an older one', async () => {
  const at = builtAt(10); await load([answer({ builtAt: at, agg: agg() }), answer({ builtAt: at + MIN, agg: agg() }), answer({ builtAt: at - 60 * MIN, agg: agg() })], {}, async (asked) => {
    const [a, b] = await Promise.all([real({}), real({})]); assert.equal(a, b); assert.equal(asked(), 1); assert.equal(a.remote, true); assert.equal(a.builtAt, at);
    assert.equal(await real({}), a); assert.equal(asked(), 1); await seconds(61); const c = await real({}); assert.equal(asked(), 2); assert.equal(c.builtAt, at + MIN);
    await seconds(61); assert.equal((await real({})).builtAt, at + MIN, 'an older file, as a cache on the way may give'); assert.equal(asked(), 3);
  });
});

test('no published snapshot and no exchange either: the one held stays, else the reason is said', async () => {
  const held = { builtAt: builtAt(300), agg: agg(), remote: true };
  await load([refusal(503)], { held }, async () => assert.equal(await real({}), held));
  for (const [a, why] of [[refusal(404), /not published/], [refusal(503), /HTTP 503/], [new TypeError('Failed to fetch'), /no connection/], [Object.assign(answer(null), { json: async () => { throw new SyntaxError('<!doctype'); } }), /not published/], [answer({ builtAt: 1 }), /no data/]]) await load([a], {}, () => assert.rejects(real({}), why));
});

test('where the exchange answers this site, the browser builds one of the last 14 days, once, by the exchange\'s clock', async () => {
  const windows = [], windowed = async (w) => { windows.push(w); await seconds(1); return []; }, skew = U.clockSkew;
  try {
    U.clockSkew = 3 * 3600000;   // this device is three hours behind
    await load([refusal(404)], { live: true, windowed }, async () => {
      const [a, b] = await Promise.all([real({}), real({})]); assert.equal(a, b); assert.equal(windows.length, 1); assert.equal(a.remote, false); assert.equal(a.windowDays, 14); assert.equal(a.source, 'browser');
      assert.ok(Math.abs(windows[0].toSec - U.now() / 1000) < 5, 'up to now'); assert.equal(windows[0].toSec - windows[0].fromSec, 14 * 86400); assert.equal(a.fromSec, windows[0].fromSec); assert.ok(Math.abs(a.builtAt - U.now()) < 5000);
    });
    // one it built a quarter of an hour ago at most is still good
    const held = { builtAt: U.now() - 10 * MIN, agg: agg(), remote: false }; await load([refusal(404)], { held, live: true, windowed }, async () => { assert.equal(await real({}), held); assert.equal(windows.length, 1); });
    const old = { builtAt: U.now() - 20 * MIN, agg: agg(), remote: false }; await load([refusal(404)], { held: old, live: true, windowed }, async () => { assert.notEqual(await real({}), old); assert.equal(windows.length, 2); });
  } finally { U.clockSkew = skew; }
});

// ---- the Bettors table: 60 wallets, each worth a little less than the one before
const who = (i) => wallet((0x10 + i).toString(16)), CATS = ['Crypto', 'Sports', 'Politics'];
const board = () => { const a = agg(), base = a.bettors[0]; a.bettors = Array.from({ length: 60 }, (_, i) => Object.assign({}, base, { address: who(i), n: i % 4 === 0 ? 2 : i % 4 === 1 ? 5 : i % 4 === 2 ? 12 : 30, wagered: 100 + i, pnl: 1000 - i * 50, roi: i === 7 ? null : i, topCat: CATS[i % 3], biggestWin: i, last: NOW - i * DAY, won: 1, lost: 1, appWon: i, appLost: 60 - i, appWinRate: (i / 60) * 100 })); return a; };
const bettors = async (params, fn, rows) => { const a = board(); if (rows) a.bettors = rows; P.loadSnapshot = async () => ({ remote: true, builtAt: NOW, agg: a, trades: [], predictions: 60 }); const p = await open('/predict/bettors', params); p.list = () => p.table('Bettor').rows.map((r) => r.querySelector('a.addr').title); p.places = () => p.table('Bettor').rows.map((r) => r.children[0].textContent); try { await fn(p); } finally { p.close(); } };

test('Bettors: the best net PnL first, 25 to a page; a column\'s head turns the order, and the place is that of the order shown', async () => {
  await bettors({}, (p) => {
    assert.deepEqual(p.list(), Array.from({ length: 25 }, (_, i) => who(i))); assert.deepEqual(p.places().slice(3, 5), ['4', '5']); assert.match(p.text(), /60 of 60 bettors · /);
    p.table('Bettor').sort('Net PnL'); assert.equal(p.list()[0], who(59), 'the largest loss first'); p.table('Bettor').sort('Best win'); assert.equal(p.list()[0], who(59), 'a new column starts with its best'); p.table('Bettor').sort('Bettor'); assert.equal(p.list()[0], who(0), 'addresses start at the front');
    p.table('Bettor').sort('Win rate'); assert.equal(p.list()[0], who(59), 'as Meridian\'s app counts it, not the verdicts (all 1 to 1)'); p.table('Bettor').sort('ROI'); assert.equal(p.list()[0], who(59));
  });
  await bettors({ page: '3', sort: 'wagered:asc' }, (p) => { assert.deepEqual(p.list(), Array.from({ length: 10 }, (_, i) => who(50 + i))); assert.equal(p.places()[0], '51'); });
  await bettors({ page: '99', sort: 'nonsense', min: '7', cat: 'nonsense' }, (p) => { assert.equal(p.list().length, 10, 'the last page there is'); assert.match(p.text(), /60 of 60 bettors · /, 'values that are none are ignored'); });
});

test('a snapshot from a builder that counted the claimed predictions only: the count at the verdict is shown, and not called the app\'s', async () => {
  const old = agg(), T = old.totals; for (const r of old.bettors.concat(old.makers, T)) delete r.appV; Object.assign(T, { won: 3, lost: 1, winRate: 75, appWon: 1, appLost: 1, appWinRate: 50 }); Object.assign(old.bettors[0], { won: 3, lost: 1, winRate: 75, appWon: 1, appLost: 1, appWinRate: 50 });
  P.loadSnapshot = async () => ({ remote: true, builtAt: NOW, agg: old, trades: [], predictions: 4 });
  const p = await open('/predict'); const t = p.tile('Bettor win rate'); assert.equal(t.v, '75.00%'); assert.equal(t.sub, 'of decided predictions'); assert.match(t.title, /^Every decided prediction at its verdict/); p.close();
  const q = await open('/predict/bettors'), c = q.table('Bettor').col('Win rate')[0]; assert.equal(c.textContent, '75.00%'); assert.match(c.querySelector('[title]').title, /predates the app's counts/); q.close();
});

test('Bettors by ROI or win rate: under 10 decided bets come after the others, grey, under a line and without a medal', async () => {
  // every third wallet has 12 bets behind its rates, the others one; ROI and win rate rise with the number of the wallet
  const rows = board().bettors.map((b, i) => Object.assign(b, { roi: i, decided: 40, rec: Object.assign({}, b.rec, { n: i % 3 ? 1 : 12 }) })), enough = (i) => i % 3 === 0;
  await bettors({ sort: 'roi' }, (p) => {
    const first = Array.from({ length: 20 }, (_, i) => who(57 - 3 * i)), rest = Array.from({ length: 60 }, (_, i) => 59 - i).filter((i) => !enough(i)).map(who), lines = () => p.table('Bettor').el.querySelectorAll('tbody tr').map((r) => (r.classList.contains('group') ? r.textContent : r.classList.contains('few') ? 'few' : ''));
    assert.deepEqual(p.list(), first.concat(rest.slice(0, 5))); assert.deepEqual(p.places().slice(18, 22), ['19', '20', '21', '22']); assert.match(p.text(), /60 of 60 bettors · /, 'every one stays on the board');
    assert.deepEqual(lines().slice(19), ['', 'Under 10 decided bets (predictions that share a question count as one): too few for this rate to say much', 'few', 'few', 'few', 'few', 'few']); assert.equal(p.root.querySelectorAll('.medal').length, 3);
    p.table('Bettor').sort('ROI'); assert.deepEqual(p.list().slice(0, 21), first.slice().reverse().concat(who(1)), 'from the worst up as well'); assert.equal(p.root.querySelectorAll('.medal').length, 0);
    p.table('Bettor').sort('Win rate'); assert.deepEqual(p.list(), first.concat(rest.slice(0, 5))); assert.match(p.table('Bettor').el.querySelectorAll('th').find((x) => x.textContent === 'Win rate').title, /Sorted by it, bettors with under 10 decided bets come after the others$/);
    p.table('Bettor').sort('Best win'); assert.equal(p.list()[0], who(59)); assert.ok(lines().every((x) => !x), 'an amount is no rate');
    p.press('25'); p.table('Bettor').sort('ROI'); assert.equal(p.list().length, 15); p.press('1');
  }, rows);
  // the few only: no medal for the first of them
  await bettors({ sort: 'roi' }, (p) => { assert.equal(p.root.querySelectorAll('.medal').length, 0); assert.equal(p.places()[0], '1'); }, rows.filter((_, i) => !enough(i)));
});

test('Bettors: a sponsored bettor\'s ROI is the one on its full stakes, as if nobody had paid a part; its own money\'s stands in the tooltip', async () => {
  // 129 bets, $299 staked, $295 of it by a sponsor: the bets lost $160, the bettor made $135 on $4
  const rows = board().bettors.slice(0, 3); Object.assign(rows[0], { roi: 3379.2, sponsored: 295, heldRoi: -60, fullRoi: -53.4 }); Object.assign(rows[1], { roi: null, sponsored: 50, heldRoi: 3, fullRoi: 10 }); Object.assign(rows[2], { roi: 5, heldRoi: 8, sponsored: undefined });
  const cells = (p) => p.table('Bettor').col('ROI').map((c) => [c.textContent, (c.querySelector('[title]') || {}).title]);
  await bettors({ sort: 'roi' }, (p) => {
    assert.deepEqual(p.list(), [who(1), who(2), who(0)], 'by the figure shown'); const c = cells(p); assert.deepEqual(c.map((x) => x[0]), ['+10%', '+5%', '-53%'], 'nobody paid for the second: its own');
    assert.match(c[2][1], /^On its full stakes, as if nobody had paid a part of them\. A sponsor paid \$295 of them; on its own money, as Net PnL counts it: \+3,379%$/); assert.match(c[0][1], /A sponsor paid all of them \(\$50\.00\), so there is no return on its own money$/); assert.equal(c[1][1], undefined);
    assert.match(p.table('Bettor').el.querySelectorAll('th').find((x) => x.textContent === 'ROI').title, /Where a sponsor paid part of them: the return on the full stakes, as if nobody had/);
  }, rows);
  for (const r of rows) delete r.fullRoi;   // a snapshot from before
  await bettors({ sort: 'roi' }, (p) => { const c = cells(p); assert.deepEqual(c.map((x) => x[0]), ['+3,379%', '+5%', '—']); assert.match(c[0][1], /count its own money only/); assert.doesNotMatch(p.titles(), /full stakes/); }, rows);
});

test('Bettors: the line to the ideas says how the published ideas file picks its bettors: by the bets at the full stake, before 29 December 2026 by what they made', async () => {
  const rows = board().bettors.slice(0, 3); for (const r of rows) delete r.heldPnl;
  await bettors({}, (p) => { assert.match(p.text(), /Open slips of the bettors who made the most: Predict ideas from winning bettors/); assert.doesNotMatch(p.text(), /at the full stake/); }, rows);
  rows[0].heldPnl = 0; await bettors({}, (p) => assert.match(p.text(), /Open slips of the bettors whose bets made the most at the full stake: Predict ideas from winning bettors/), rows);
});

test('Bettors: bets won against the number the odds implied, by the difference, with the chance of luck in the tooltip', async () => {
  const rows = board().bettors.slice(0, 4); for (const r of rows) delete r.heldPnl; const rec = [{ n: 1, won: 1, expected: 0.0753, luck: 0.0753, predictions: 1 }, { n: 305, won: 106, expected: 91.9083, luck: 0.0288, predictions: 700 }, { n: 318, won: 39, expected: 47.72, luck: 0.93, predictions: 318 }, null]; rows.forEach((r, i) => { r.rec = rec[i]; });
  await bettors({ sort: 'rec' }, (p) => {
    assert.deepEqual(p.table('Bettor').col('Won / expected').map((c) => c.textContent), ['106 / 91.9', '1 / 0.1', '39 / 47.7', '—']); const t = p.table('Bettor').col('Won / expected').map((c) => (c.querySelector('[title]') || {}).title);
    assert.match(t[0], /^305 decided bets \(700 predictions: .*\), 106 won where the locked odds implied 91\.9\. If every bet had exactly the chance its odds priced, a record this good would come about 1 in 34 times by luck alone\.$/); assert.match(t[1], /^1 decided bet, 1 won .* about 1 in 13 times by luck alone/); assert.match(t[2], /about 93% of the time by luck alone/);
    p.table('Bettor').sort('Won / expected'); assert.deepEqual(p.table('Bettor').col('Won / expected').map((c) => c.textContent), ['39 / 47.7', '1 / 0.1', '106 / 91.9', '—']);
  }, rows);
  // the rows of the builder of 29 December 2026: a bet placed under its source market's price counts at that price
  for (const r of rows) r.heldPnl = 0; await bettors({ sort: 'rec' }, (p) => assert.match(p.table('Bettor').col('Won / expected')[0].querySelector('[title]').title, /106 won where the locked odds \(or, where it was higher, its source market's price at the bet\) implied 91\.9\./), rows);
});

test('Bettors: the filters shorten the board and its places, a full address is found whatever they are', async () => {
  await bettors({}, (p) => {
    p.press('10'); assert.match(p.text(), /30 of 60 bettors · 10\+ predictions/); assert.deepEqual(p.list().slice(0, 3), [who(2), who(3), who(6)]); assert.equal(p.places()[4], '5');
    const cat = p.root.querySelector('select'); cat.value = 'Sports'; fire(cat, 'change'); assert.match(p.text(), /10 of 60 bettors · 10\+ predictions · top category Sports/); assert.ok(p.list().every((a) => (parseInt(a.slice(2, 4), 16) - 0x10) % 3 === 1));
    const box = p.root.querySelector('input.input'), type = (s) => { box.value = s; fire(box, 'input'); }, rank = p.places()[p.list().indexOf(who(7))]; type(who(7).slice(0, 8)); assert.deepEqual(p.list(), [who(7)]); assert.equal(p.places()[0], rank, 'its place on the board, not in the search');
    type(who(0)); assert.deepEqual(p.list(), [who(0)], 'two predictions, Crypto: outside both filters'); assert.equal(p.places()[0], '—'); type('0xnobody'); assert.match(p.text(), /No bettors match/);
  });
});

test('Overview: the list of the latest predictions says "lost" as soon as the slip\'s own page does', async () => {
  const a = agg(), n = pred('z', { verdict: null }); Object.assign(n.picks[0], { settled: true, resolvedToYes: !n.picks[0].yes }); assert.equal(P.appPending(n), 'lost');
  a.tape = [Object.assign({}, a.tape[0], P.compact(n))]; P.loadSnapshot = async () => ({ remote: true, builtAt: NOW, agg: a, trades: [], predictions: 3 }); const p = await open('/predict');
  try { const row = p.root.querySelectorAll('.feed .it, .it.tape').find((x) => x.textContent.includes(U.shortAddr(n.predictor))); assert.ok(row, 'the row'); assert.equal(row.querySelectorAll('.chip').pop().textContent, 'lost · awaiting settlement'); } finally { p.close(); }
});
