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
const bettors = async (params, fn) => { P.loadSnapshot = async () => ({ remote: true, builtAt: NOW, agg: board(), trades: [], predictions: 60 }); const p = await open('/predict/bettors', params); p.list = () => p.table('Bettor').rows.map((r) => r.querySelector('a.addr').title); p.places = () => p.table('Bettor').rows.map((r) => r.children[0].textContent); try { await fn(p); } finally { p.close(); } };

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

test('Bettors: the filters shorten the board and its places, a full address is found whatever they are', async () => {
  await bettors({}, (p) => {
    p.press('10'); assert.match(p.text(), /30 of 60 bettors · 10\+ predictions/); assert.deepEqual(p.list().slice(0, 3), [who(2), who(3), who(6)]); assert.equal(p.places()[4], '5');
    const cat = p.root.querySelector('select'); cat.value = 'Sports'; fire(cat, 'change'); assert.match(p.text(), /10 of 60 bettors · 10\+ predictions · top category Sports/); assert.ok(p.list().every((a) => (parseInt(a.slice(2, 4), 16) - 0x10) % 3 === 1));
    const box = p.root.querySelector('input.input'), type = (s) => { box.value = s; fire(box, 'input'); }, rank = p.places()[p.list().indexOf(who(7))]; type(who(7).slice(0, 8)); assert.deepEqual(p.list(), [who(7)]); assert.equal(p.places()[0], rank, 'its place on the board, not in the search');
    type(who(0)); assert.deepEqual(p.list(), [who(0)], 'two predictions, Crypto: outside both filters'); assert.equal(p.places()[0], '—'); type('0xnobody'); assert.match(p.text(), /No bettors match/);
  });
});
