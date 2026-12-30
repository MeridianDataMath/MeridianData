// What an account made, as the exchange says it and as the site works it out where the exchange does not: the readers of
// its performance endpoints (A.performance, A.performanceHistory), the requests an interval takes (AN.loadRows), the
// leaderboard's rows (AN.buildLeaderboardRow) and the build's own count beside them (AN.controlOf).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, near } from './_load.mjs';
import { NOW, accounts, answer as world } from './_world.mjs';

const MD = load(['js/util.js', 'js/api.js', 'js/analytics.js']), { api: A, analytics: AN, util: U } = MD, H = U.HOUR, D = U.DAY, MIN = 60000;
const answer = (status, body) => ({ ok: status < 400, status, statusText: 'HTTP ' + status, headers: { get: () => null }, text: async () => JSON.stringify(body) });
/** f() at the moment `now`, every request answered by fetch(URL) → [status, body]; no pause between the tries */
async function on(fetch, now, f) {
  const was = [globalThis.fetch, Date.now, U.sleep]; globalThis.fetch = async (url) => answer(...await fetch(new URL(url))); Date.now = () => now; U.sleep = async () => {}; A.clearCache('');
  try { return await f(); } finally { [globalThis.fetch, Date.now, U.sleep] = was; }
}
const last = (u) => u.pathname.split('/').pop();

// ---- the exchange's own figures
const period = (name, o) => ({ period: name, startTime: 5, openingEquityUsd: '100.5', depositsUsd: '10', withdrawalsUsd: '20', pnlUsd: '-7.25', timeWeightedReturn: '-0.0625', maxDrawdown: '0.125', peakTime: 1, troughTime: 2, closedPositions: 3, winRate: '0.625', ...o });
const PERIODS = ['24h', '7D', '30D', 'all'], figures = (o, change = {}) => ({ asOf: 77, equityUsd: '83.25', periods: PERIODS.map((p) => period(p, { ...o, ...change[p] })) });
const read = (status, body) => on(() => [status, body], NOW, () => A.performance('s'));

test('the exchange\'s figures: each interval under the site\'s name for it, shares in per cent, and what it leaves empty is unknown, not 0', async () => {
  const p = await read(200, figures({}, { '7D': { pnlUsd: '7', timeWeightedReturn: null, maxDrawdown: null, closedPositions: 0, winRate: null } }));
  assert.deepEqual(Object.keys(p), ['at', 'equity', '24h', '7d', '30d', 'all']); assert.deepEqual([p.at, p.equity], [77, 83.25]);
  assert.deepEqual(p.all, { from: 5, opening: 100.5, deposits: 10, withdrawals: 20, pnl: -7.25, twr: -6.25, dd: 12.5, peak: 1, trough: 2, closed: 3, winRate: 62.5 }); assert.deepEqual([p['7d'].pnl, p['7d'].twr, p['7d'].dd, p['7d'].closed, p['7d'].winRate], [7, null, null, 0, null]);
});

test('none for this account yet (503) or no such account (404): null, which the site works out itself; a renamed field or a missing interval is a failed read, never $0', async () => {
  assert.equal(await read(503, { message: 'not calculated yet' }), null); assert.equal(await read(404, { message: 'Not found' }), null);
  for (const bad of [[500, { message: 'down' }], [200, figures({ pnlUsd: undefined, netPnlUsd: '7' })], [200, figures({ openingEquityUsd: 'n/a' })], [200, { asOf: 1, equityUsd: '1', periods: figures({}).periods.slice(0, 3) }], [200, { data: [] }]]) await assert.rejects(read(...bad), JSON.stringify(bad).slice(0, 80));
});

// ---- its history, of an account whose every moment is known: what it had made by t, and what was paid in (+) and taken out
const BORN = Date.UTC(2026, 8, 1, 9, 41), MOVED = [[0, 1000], [20 * D + 3 * H + 5 * MIN, 300], [20 * D + 4 * H, -50], [41 * D + 70 * MIN, -100], [60 * D, 25]].map(([t, v]) => [BORN + t, v]);
/** its return since `from` as the exchange compounds it: hour by hour, each on the equity it began with and what was paid in during it */
const HOURS = [1]; for (let t = Math.floor(BORN / H) * H, i = 0; i < 24 * 262; t += H, i++) { const base = equity(t) + moved(t + H, 1) - moved(t, 1); HOURS.push(HOURS[i] * (base > 1 ? 1 + (made(t + H) - made(t)) / base : 1)); }
const index = (t) => { const i = (t - Math.floor(BORN / H) * H) / H, k = Math.max(0, Math.floor(i)), at = Math.floor(BORN / H) * H + k * H, base = equity(at) + moved(t, 1) - moved(at, 1); return i <= 0 ? 1 : i === k ? HOURS[k] : HOURS[k] * (base > 1 ? 1 + (made(t) - made(at)) / base : 1); };
function made(t) { return (t <= BORN ? 0 : 90 * Math.sin((t - BORN) / (9 * H)) + (0.4 * (t - BORN)) / H); } function moved(t, sign) { return U.sum(MOVED.filter(([at, v]) => at < t && v * sign > 0), ([, v]) => Math.abs(v)); } function equity(t) { return moved(t, 1) - moved(t, -1) + made(t); }
/** The archive's answers about it: a range from one bucket to the resolution's longest, up to now and not past it, from the start of
 *  its first bucket; the P&L runs on from there, the transfers are each bucket's own */
const archive = (asked = []) => (u) => {
  const q = u.searchParams, now = Date.now(), res = q.get('resolution'), ms = A.RES[res].ms, start = +q.get('startTime'), end = q.has('endTime') ? +q.get('endTime') : now; asked.push(last(u) + ' ' + res);
  if (last(u) !== 'performance-history') return [500, {}]; if (end > now || end - start < ms || end - start > { hour1: 3, hour2: 7, hour8: 30, day1: 120 }[res] * D) return [400, { message: 'date range out of bounds' }];
  const rows = [], first = Math.floor(Math.max(start, BORN) / ms) * ms; for (let t = first; t <= end; t += ms) { const e = Math.min(t + ms, now); rows.push({ time: t, equityUsd: String(equity(e)), depositsUsd: String(moved(e, 1) - moved(t, 1)), withdrawalsUsd: String(moved(e, -1) - moved(t, -1)), pnlUsd: String(made(e) - made(first)), timeWeightedReturn: String(index(e) / index(first) - 1) }); }
  return [200, { data: rows, hasNext: false }];
};

test('an interval takes one request of the history, at any minute of the day, and its bars are what the account made in each bucket since the interval\'s first moment', async () => {
  // two days after it opened, every 23 minutes while the transfers of day 20 pass out of the 7 and of the 30 days, and every half
  // minute around the end of an hour, when a week less a minute begins in the next bucket
  const nows = [2 * D, 48 * D, 119 * D].map((x) => BORN + x); for (const day of [27, 50]) { for (let x = -2 * H; x < 14 * H; x += 23 * MIN) nows.push(BORN + day * D + x); for (let x = -7; x < 3; x++) nows.push(BORN + day * D + 6 * H + 19 * MIN + x * 30000 - 1, BORN + day * D + 7 * H + 19 * MIN + x * 30000); }
  let two = 0;
  for (const now of nows) for (const iv of Object.keys(AN.INTERVALS)) {
    const asked = [], what = iv + ' at ' + new Date(now).toISOString(), ms = A.RES[AN.resFor(iv)].ms, rows = await on(archive(asked), now, () => AN.loadRows('s', iv, BORN, {}));
    if ((now % H >= H - 2 * MIN || now % H < 6 * MIN) && /^(7|30)d$/.test(iv) && asked.length === 2) two++;   // (or the first six: the exchange's answer can be from before the hour began) else assert.deepEqual(asked, ['performance-history ' + AN.resFor(iv)], what);
    const from = AN.startFor(iv, BORN, now), p = { from, opening: equity(from), deposits: moved(now, 1) - moved(from, 1), withdrawals: moved(now, -1) - moved(from, -1), pnl: made(now) - made(from) }, o = { iv, createdAt: BORN, now };
    const { bars } = AN.periodStats(p, rows, o); assert.ok(bars[0].t <= from && bars[0].t + ms > from, what + ': begins in its first bucket');
    bars.forEach((b, i) => { assert.equal(b.t, bars[0].t + i * ms, what); near(assert, b.v, made(Math.min(b.t + ms, now)) - made(Math.max(b.t, from)), 1e-6, what + ', bucket ' + i); }); assert.ok(bars[bars.length - 1].t + ms > now, what + ': ends now');
    // the same worked out without the exchange's figures: from the start of that first bucket
    const own = AN.periodStats(null, rows, o); near(assert, own.pnl, made(now) - made(own.from), 1e-6, what + ', without them'); near(assert, own.opening, equity(own.from), 1e-6, what); assert.ok(own.from <= from && own.from > from - ms, what);
    // its return as well, whatever the length of the buckets: to the exchange's own compounding of the hours
    near(assert, own.twr, (index(now) / index(own.from) - 1) * 100, 1e-6, what + ', return without them'); assert.equal(own.exact, true); assert.equal(own.ddFloor, iv !== '24h');
  }
  assert.ok(two > 0, 'the last two minutes were among them');
});

test('on the day an account is opened its volume by days comes too: the archive refuses a span under one bucket, and without the volume there was no chart and no leaderboard row', async () => {
  const born = Date.UTC(2026, 9, 5, 3, 7), midnight = Date.UTC(2026, 9, 6), traded = (from, to) => (from <= born + MIN && born + MIN < to ? 750 : 0);
  const volume = (late) => (u) => { const q = u.searchParams, now = Date.now() - late, ms = A.RES[q.get('resolution')].ms, start = +q.get('startTime'), end = q.has('endTime') ? +q.get('endTime') : now; if (end > now || end - start < ms) return [400, { message: 'date range (' + (end - start) + ') is less than the minimum' }];
    const data = []; for (let t = Math.floor(start / ms) * ms; t <= end; t += ms) data.push({ time: t, volumeUsd: String(traded(t, Math.min(t + ms, now))) }); return [200, { data, hasNext: false }]; };
  for (const now of [born + 6 * MIN, born + H, born + 9 * H, midnight - 1, midnight, midnight + 30000, midnight + 9 * H, midnight + D, midnight + 9 * D]) for (const late of [0, 60000]) for (const iv of Object.keys(AN.INTERVALS)) {
    const rows = await on(volume(late), now, () => AN.volumeRows('s', iv, born, {})), from = AN.appWindow(iv, born, now - 6 * MIN).from, what = iv + ' at ' + new Date(now).toISOString() + ', its clock ' + late + ' ms behind';
    assert.equal(U.sum(rows, (b) => b.volume), from <= born ? 750 : 0, what); assert.equal(rows[0].t, from, what + ': nothing before the window');
  }
});

test('an account opened today: its history comes in one request too, a bucket earlier than it was opened, for the archive refuses a span under one bucket', async () => {
  for (const now of [6 * MIN, 59 * MIN, 61 * MIN, 5 * H, 14 * H, 23 * H, 25 * H, 2 * D, 3 * D].map((x) => BORN + x)) for (const iv of Object.keys(AN.INTERVALS)) {
    const asked = [], ms = A.RES[AN.resFor(iv)].ms, what = iv + ' at ' + new Date(now).toISOString(), rows = await on(archive(asked), now, () => AN.loadRows('s', iv, BORN, {})), from = AN.startFor(iv, BORN, now - 6 * MIN);
    assert.deepEqual(asked, ['performance-history ' + AN.resFor(iv)], what); assert.ok(rows[0].t <= from && rows[0].t + ms > from, what + ': begins in its first bucket');
    const own = AN.periodStats(null, rows, { iv, createdAt: BORN, now }); assert.equal(own.exact, true, what); near(assert, own.pnl, made(now) - made(own.from), 1e-6, what); near(assert, own.twr, (index(now) / index(own.from) - 1) * 100, 1e-6, what);
  }
});

test('an account that made nothing today has 0 there and for this month, not what a sum of floats leaves over', () => {
  const rows = [0.1, 0.2, 0].map((pnl, i) => ({ t: NOW - (NOW % D) - (2 - i) * D, equity: 100, deposit: 0, withdrawal: 0, pnl, ret: 0 })), p = { from: rows[0].t, opening: 100, deposits: 0, withdrawals: 0, pnl: 0.3, twr: 0, dd: 0 }, { bars } = AN.periodStats(p, rows, { iv: 'all', createdAt: rows[0].t, now: NOW });
  assert.notEqual(0.3 - (0.1 + 0.2), 0); assert.equal(bars[2].v, 0); assert.equal(U.fmtUsd(bars[2].v, { sign: true }), '$0.00');
});

test('figures of the exchange from before the hour began: their first hour is in the chart, and nothing made after them is', async () => {
  const hour = BORN + 27 * D + 19 * MIN, now = hour + 3 * MIN, at = hour - 2 * MIN;   // (09:41 + 19 min: a full hour; the answer is five minutes old)
  for (const iv of ['24h', '7d', '30d']) {
    const rows = await on(archive(), now, () => AN.loadRows('s', iv, BORN, {})), ms = A.RES[AN.resFor(iv)].ms, from = AN.startFor(iv, BORN, at), p = { from, opening: equity(from), deposits: moved(at, 1) - moved(from, 1), withdrawals: moved(at, -1) - moved(from, -1), pnl: made(at) - made(from) };
    const x = AN.periodStats(p, rows, { iv, createdAt: BORN, now: at }); assert.ok(x.bars[0].t <= from, iv); near(assert, x.bars[0].v, made(Math.min(x.bars[0].t + ms, at)) - made(from), 1e-6, iv); near(assert, U.sum(x.bars, (b) => b.v), p.pnl, 1e-9); assert.ok(x.bars[x.bars.length - 1].t < at, iv + ': no bucket begun after it');
    // a history that begins later all the same (a bucket is missing): what was made before is in its first bar, not in the last one
    const late = AN.periodStats(p, rows.slice(2), { iv, createdAt: BORN, now: at }); near(assert, late.bars[0].v, made(late.bars[0].t + ms) - made(from), 1e-6, iv); near(assert, late.bars[late.bars.length - 1].v, x.bars[x.bars.length - 1].v, 1e-6, iv);
  }
});

test('money paid in after the exchange worked its figures out is no profit of the account\'s first day', async () => {
  const paid = BORN + 60 * D, now = paid + 3 * MIN, at = paid - 2 * MIN;   // ($25 paid in; the history has it, the figures of five minutes ago have not)
  const rows = await on(archive(), now, () => AN.loadRows('s', 'all', BORN, {})), from = AN.startFor('all', BORN, at), p = { from, opening: 0, deposits: moved(at, 1), withdrawals: moved(at, -1), pnl: made(at) };
  const { bars, curve } = AN.periodStats(p, rows, { iv: 'all', createdAt: BORN, now: at }); assert.equal(moved(now, 1) - moved(at, 1), 25);
  bars.forEach((b) => near(assert, b.v, made(Math.min(b.t + D, at)) - made(Math.max(b.t, from)), 1e-6, new Date(b.t).toISOString())); near(assert, curve[1].v, made(bars[0].t + D), 1e-6); near(assert, curve[curve.length - 1].v, p.pnl, 1e-9);
});

test('figures up to this moment: what the equity moved by since the exchange\'s answer goes on top; not where something may have been paid in or out', () => {
  const now = BORN + 30 * D, at = now - 5 * MIN, one = { pnl: 50, twr: 5, dd: 3 }, perf = { at, equity: 1000, '24h': one, '7d': { ...one, twr: null }, '30d': one, all: one }, rows = [{ t: now - 2 * H, equity: 990, pnl: 4, ret: 0.01 }, { t: now - H, equity: 1000, pnl: 10, ret: 0.02 }];
  const acct = { balance: 900, grossUpnl: 120 }, ledger = [{ t: now - 2 * H, balance: 800, deposit: 100, withdrawal: 0 }, { t: now - H, balance: 900, deposit: 0, withdrawal: 0 }], live = (o) => AN.upToNow({ perf, rows, ledger, acct, ms: H, now, ...o });
  const x = live({}); assert.deepEqual([x.at, x.rows, x.perf.at, x.perf.equity], [now, rows, now, 1020]); assert.deepEqual(['24h', '7d', '30d', 'all'].map((iv) => x.perf[iv].pnl), [70, 70, 70, 70]); near(assert, x.perf.all.twr, (1.05 * 1.02 - 1) * 100, 1e-9); assert.equal(x.perf['7d'].twr, null); assert.equal(x.perf.all.dd, 3, 'measured at the end of each hour'); assert.equal(perf.all.pnl, 50, 'the answer itself stays as it is');
  // the balance is not in the ledger yet, a transfer in the hour of the answer or after it, no equity known: as the exchange said, of when it said it
  for (const o of [{ acct: { balance: 1400, grossUpnl: 120 } }, { ledger: [] }, { ledger: [ledger[0], { ...ledger[1], deposit: 25 }] }, { ledger: [ledger[0], { ...ledger[1], withdrawal: 25 }] }, { acct: null }, { perf: { ...perf, equity: null } }]) { const y = live(o); assert.equal(y.at, at, JSON.stringify(o)); assert.equal(y.perf.all.pnl, 50); assert.equal(y.rows, rows); }
  // the same transfer counted by the exchange already (its deposits since the interval began are the ledger's): it was before the answer, and the figures go on; one that came after it stays out
  const in25 = [ledger[0], { ...ledger[1], deposit: 25 }], had = (deposits) => ({ ...perf, all: { ...one, deposits, withdrawals: 0 } });
  assert.deepEqual([live({ ledger: in25, iv: 'all', perf: had(125) }).at, live({ ledger: in25, iv: 'all', perf: had(125) }).perf.all.pnl], [now, 70]); assert.equal(live({ ledger: in25, iv: 'all', perf: had(100) }).at, at);
  const out = [ledger[0], { ...ledger[1], withdrawal: 26, wfee: 1 }], gone = (withdrawals) => ({ ...perf, all: { ...one, deposits: 100, withdrawals } }); assert.deepEqual([25, 0].map((w) => live({ ledger: out, iv: 'all', perf: gone(w) }).at), [now, at], '25 taken out, for a fee of 1');
  // none from the exchange: the bucket in progress goes on in its place
  const own = live({ perf: null }); assert.deepEqual([own.at, own.perf, own.rows.length, own.rows[0]], [now, null, 2, rows[0]]); assert.deepEqual([own.rows[1].equity, own.rows[1].pnl], [1020, 30]); near(assert, own.rows[1].ret, 1.02 * 1.02 - 1, 1e-12); assert.equal(live({ perf: null, rows: [] }).at, now);
  assert.equal(live({ perf: null, rows: [rows[0], { ...rows[1], ret: undefined }] }).rows[1].ret, undefined, 'from the ledger, which has no returns');
});

test('a return left over from adding and subtracting is none: three that moved are three', () => {
  const t0 = BORN, rows = Array.from({ length: 40 }, (_, i) => ({ t: Math.floor(t0 / D) * D + i * D, equity: 1000, deposit: i ? 0 : 1000, withdrawal: 0, pnl: i < 2 ? 5 : 1e-13, ret: 0 })), o = { iv: 'all', createdAt: t0, now: Math.floor(t0 / D) * D + 40 * D - 1 };
  assert.equal(AN.periodStats(null, rows, o).sharpe, null); rows[5].pnl = -3; assert.ok(AN.periodStats(null, rows, o).sharpe != null);
});

test('a longer history comes in several requests and has every bucket once, each with what it made by itself', async () => {
  const now = BORN + 260 * D + 5 * H, asked = [], rows = await on(archive(asked), now, () => A.performanceHistory('s', { start: BORN, resolution: 'day1' }));
  assert.equal(asked.length, 3); assert.equal(rows.length, 261); rows.forEach((r, i) => { assert.equal(r.t, Math.floor(BORN / D) * D + i * D); const e = Math.min(r.t + D, now); near(assert, r.pnl, made(e) - made(r.t), 1e-6, 'day ' + i); near(assert, r.equity, equity(e), 1e-6); });
  near(assert, U.sum(rows, (r) => r.deposit), 1325, 1e-9); near(assert, U.sum(rows, (r) => r.withdrawal), 150, 1e-9);
});

// ---- the small exchange of the golden pages: what it says of its accounts against what its ledger comes to
const exchange = (change = () => null) => (u) => { const other = change(u); if (other) return other; const b = world(u.href); return b == null ? [404, { message: 'Not found' }] : [200, b]; };
const unread = (...names) => exchange((u) => (names.includes(last(u)) ? [500, { message: 'down' }] : null));

test('without the history each bucket comes from the ledger, to the cent the same; a read that is called off stays called off', async () => {
  for (const { id, createdAt } of accounts) for (const iv of Object.keys(AN.INTERVALS)) {
    const rows = await on(exchange(), NOW, () => AN.loadRows(id, iv, createdAt, {})), at = new Map((await on(unread('performance-history'), NOW, () => AN.loadRows(id, iv, createdAt, {}))).map((r) => [r.t, r])); assert.ok(rows.length > 1);
    for (const r of rows.slice(1)) for (const k of ['equity', 'pnl', 'deposit', 'withdrawal']) near(assert, (at.get(r.t) || {})[k] ?? 0, r[k], 0.005, `${iv} ${new Date(r.t).toISOString()} ${k}`);
  }
  const renamed = exchange((u) => (last(u) === 'performance-history' ? [200, { data: world(u.href).data.map(({ pnlUsd, ...r }) => ({ ...r, pnl: pnlUsd })), hasNext: false }] : null)), sid = accounts[0].id;
  for (const build of [false, true]) { A.NO_TTL = build; try { await on(renamed, NOW, () => assert.rejects(A.performanceHistory(sid, { start: NOW - D, resolution: 'hour1' }), (e) => e instanceof A.ApiError)); } finally { A.NO_TTL = false; } }   // (the snapshot build's own reader, which judges each row, too)
  assert.ok((await on(renamed, NOW, () => AN.loadRows(sid, '24h', accounts[0].createdAt, {}))).some((r) => r.pnl), 'the ledger stands in');
  const empty = exchange((u) => (last(u) === 'performance-history' ? [200, { data: [], hasNext: false }] : null)), sum = (rows) => U.sum(rows, (r) => r.pnl);
  near(assert, sum(await on(empty, NOW, () => AN.loadRows(sid, 'all', accounts[0].createdAt, {}))), sum(await on(exchange(), NOW, () => AN.loadRows(sid, 'all', accounts[0].createdAt, {}))), 0.02, 'an empty history is not a PnL of $0');
  let asked = 0; const counted = exchange((u) => { asked++; return last(u) === 'performance-history' ? [200, { data: [], hasNext: false }] : null; });
  assert.deepEqual(await on(counted, NOW, () => AN.loadRows(sid, 'all', accounts[0].createdAt, { perf: Promise.resolve({}) })), []); assert.equal(asked, 1, 'beside the exchange\'s own figures it costs the build no further request');
  assert.ok((await on(counted, NOW, () => AN.loadRows(sid, 'all', accounts[0].createdAt, { perf: Promise.resolve(null) }))).length, 'without them the ledger stands in there as well');
  const off = new AbortController(); off.abort(); await on(exchange(), NOW, () => assert.rejects(AN.loadRows(sid, '7d', 0, { signal: off.signal }), (e) => e.name === 'AbortError'));
});

const board = async (fetch, ctx = {}) => on(fetch, NOW, async () => { const ref = await A.ref(), prices = await A.marketPrices(ref.active.map((p) => p.id)), rows = []; for (const sa of accounts) rows.push(await AN.buildLeaderboardRow(sa, ref, prices, ctx)); return rows; });
const says = (id) => Object.fromEntries(world('https://archive.meridian.xyz/v1/subaccount/performance?subaccountId=' + id).periods.map((p) => [p.period.replace('D', 'd'), p]));

test('a leaderboard row has the exchange\'s figures in every interval, the volume of its app\'s windows, and what is owed beside them', async () => {
  const asked = [], rows = await board((u) => { if (u.host.startsWith('archive')) asked.push(last(u)); return exchange()(u); }), four = rows.filter((r) => !r.inactive); assert.equal(four.length, 4);
  for (const r of four) {
    const p = says(r.sid); assert.equal(r.basis, 'net'); assert.equal(r.soft, undefined); assert.equal(r.own, undefined, 'not published');
    for (const iv of Object.keys(AN.INTERVALS)) { const s = r.stats[iv], x = p[iv]; near(assert, s.pnl, +x.pnlUsd, 0.0051, iv); for (const [mine, theirs] of [[s.twr, x.timeWeightedReturn], [s.ddPct, x.maxDrawdown], [s.winRate, x.winRate]]) if (theirs == null) assert.equal(mine, null); else near(assert, mine, theirs * 100, 1e-4, iv); assert.equal(s.closed, x.closedPositions); const base = +x.openingEquityUsd + +x.depositsUsd; near(assert, s.roi, (x.pnlUsd / base) * 100, 1e-3, iv); }
    assert.equal(r.closedCount, p.all.closedPositions); near(assert, r.winRate, p.all.winRate * 100, 1e-4); near(assert, r.curve[r.curve.length - 1][1], r.stats.all.pnl, 0.011, 'the card\'s line ends at its PnL'); near(assert, r.stats.all.volume, r.volumeAll, 0.0051);
  }
  // volume: the main account's fills of the last 24 whole hours, and of the UTC days since the one a week and thirty days back
  const main = rows[0], fills = world('https://api.meridian.xyz/v1/order/fill?subaccountId=' + main.sid + '&limit=1000').data, since = (t) => U.sum(fills.filter((f) => f.createdAt >= t), (f) => f.filled * f.price); for (const iv of ['24h', '7d', '30d']) near(assert, main.stats[iv].volume, since(AN.appWindow(iv, 0, NOW).from), 0.011, iv);
  assert.ok(main.owed > 0.01); assert.equal(AN.pnlTitle(main), `Not in it yet: ${U.fmtUsd(-main.owed, { sign: true })} of funding and position fees charged to the open positions, which count when they settle`); assert.equal(AN.rowNote(main), null);
  assert.ok(!asked.includes('funding') && !asked.includes('position-fee')); assert.ok(asked.length <= 9 * accounts.length, asked.length + ' reads of the archive for ' + accounts.length + ' accounts');   // (up to 33 each: every charge since the account opened)
});

test('below zero without a trade: the tooltip of the PnL says that this is what withdrawals cost, and only then', () => {
  const row = (s, more) => ({ basis: 'net', owed: 0, openCount: 0, stats: { '30d': { pnl: -5, volume: 0, closed: 0, ...s }, all: { pnl: 173.09, volume: 9000, closed: 12 } }, ...more }), WHY = 'Nothing was traded in this time: this is what Meridian charged for withdrawals';
  assert.equal(AN.pnlTitle(row(), '30d'), WHY); assert.equal(AN.pnlTitle(row({ pnl: -1, closed: null }), '30d'), WHY, 'also where the positions closed are not known');
  for (const [what, r] of [['traded', row({ volume: 10 })], ['a position ended', row({ closed: 1 })], ['holds one', row({}, { openCount: 1 })], ['nothing lost', row({ pnl: 0 })], ['a gain', row({ pnl: 5 })], ['no whole dollars', row({ pnl: -5.4 })], ['volume not known', row({ volume: null })]]) assert.equal(AN.pnlTitle(r, '30d'), null, what);
  assert.equal(AN.pnlTitle(row(), 'all'), null, 'it traded in the other interval'); assert.equal(AN.pnlTitle(row()), null, 'no interval named'); assert.equal(AN.pnlTitle(null, '30d'), null);
  assert.match(AN.pnlTitle(row({}, { basis: 'own' }), '30d'), /^The exchange gave no figures for this account/, 'where the figure comes from goes first'); assert.match(AN.pnlTitle(row({}, { owed: 2 }), '30d'), /^Not in it yet: -\$2\.00/);
});

test('where the exchange gives none, the row says so and has the same by the same definition; it counts as not fully built', async () => {
  const [given, own, bare] = [await board(exchange()), await board(unread('performance')), await board(unread('performance', 'performance-history'))];
  given.forEach((g, i) => { if (g.inactive) return; for (const r of [own[i], bare[i]]) {
    assert.equal(r.basis, 'own'); assert.deepEqual(r.soft, ['performance']); assert.match(AN.rowNote(r), /^The exchange gave no figures for this account/); assert.equal(AN.pnlTitle(r), AN.rowNote(r));
    for (const iv of ['24h', 'all']) { near(assert, r.stats[iv].pnl, g.stats[iv].pnl, 0.011, iv); near(assert, r.stats[iv].roi, g.stats[iv].roi, 1e-3, iv); near(assert, r.stats[iv].twr, g.stats[iv].twr, r === own[i] ? 1e-3 : 0.02, iv + ': the trading return'); assert.equal(r.stats[iv].closed, null); }
    near(assert, r.stats['24h'].ddPct, g.stats['24h'].ddPct, 1e-3, 'hour by hour, as the exchange measures it'); assert.ok(r.stats.all.ddPct > 2 && r.stats.all.ddPct <= g.stats.all.ddPct + 1e-6, 'at its days\' ends, never deeper than at every hour\'s'); assert.equal(r.closedCount, g.closedCount, 'counted from its positions'); near(assert, r.winRate, g.winRate, 1e-3); } });
  assert.match(AN.rowNote({ basis: 'app' }), /^From an older build/); assert.match(AN.rowNote({}), /^From an older build/); assert.equal(AN.rowNote(null), null); assert.equal(AN.pnlTitle({ basis: 'net', owed: 0 }), null);
});

test('an account with more positions than the site reads: how many it had and closed is the exchange\'s count, and all-time volume its total', async () => {
  const was = A.positions, sid = accounts[0].id, p = says(sid).all, total = exchange((u) => (last(u) === 'total-volume' ? [200, { volumeUsd: '987654.32' }] : null)); A.positions = async (...a) => Object.assign((await was(...a)).slice(0, 4), { truncated: true });
  try {
    const [row] = await board(total); assert.equal(row.posTrunc, true); assert.deepEqual([row.positionsCount, row.closedCount], [p.closedPositions + row.openCount, p.closedPositions]); assert.ok(row.openCount && p.closedPositions > 4); assert.equal(row.stats.all.volume, 987654.32); assert.ok(row.stats['30d'].volume < 987654);
    const [own] = await board(exchange((u) => (last(u) === 'performance' ? [500, {}] : total(u)))); assert.equal(own.basis, 'own'); assert.equal(own.positionsCount, 4, 'without its figures the site\'s own count, marked as cut'); assert.equal(own.posTrunc, true);
  } finally { A.positions = was; }
});

test('the copy profile does not wait for the exchange\'s figures: a row without them has one, by the site\'s own', async () => {
  const copy = () => ({ copy: { depth: {}, candles: { at: async () => null } } }), given = await board(exchange(), copy()), own = await board(unread('performance'), copy()); given.forEach((g, i) => { assert.equal(!!own[i].copy, !!g.copy); if (g.copy) assert.equal(own[i].copy.closed, g.copy.closed); }); assert.ok(given.filter((g) => g.copy).length >= 3);
});

test('without the exchange\'s figures no interval\'s drawdown is smaller than that of a shorter one inside it', async () => {
  // down by a third five hours ago (07:00 UTC) and back up: seen by the hour, at no 2-hour, 8-hour or daily end
  const was = { ...A }, end = Math.floor(NOW / H) * H, eq = (t) => (t === end - 5 * H ? 670 : 1000), born = end - 60 * D;
  Object.assign(A, { performance: async () => null, performanceHistory: async (sid, o) => { const ms = A.RES[o.resolution].ms, rows = []; for (let t = Math.floor(Math.max(o.start, born) / ms) * ms; t <= end; t += ms) rows.push({ t, equity: eq(Math.min(t + ms, end)), deposit: t <= born ? 1000 : 0, withdrawal: 0, pnl: eq(Math.min(t + ms, end)) - (t <= born ? 1000 : eq(t)) }); return rows; },
    balances: async () => [{ tokenId: 'usd', tokenName: 'USD', amount: '1000', available: '1000', totalUsed: '0' }], openPositions: async () => [], positions: async () => [], totalVolume: async () => 0, history: async () => [] });
  try { const r = await on(() => [404, null], NOW, () => AN.buildLeaderboardRow({ id: 's', account: '0x1', createdAt: born }, { byId: {}, tokenById: {}, active: [] }, {}, {})), dd = ['24h', '7d', '30d', 'all'].map((iv) => r.stats[iv].ddPct); assert.equal(r.basis, 'own'); dd.forEach((x) => near(assert, x, 33, 1e-6, dd.join())); } finally { Object.assign(A, was); }
});

test('a row\'s labels of the past get the day of the exchange\'s deepest fall and the day an old winner was paid off the market', async () => {
  // a position a day since 80 days ago, $20 each; the one that closed 35 days ago made $600 more, bought 30% under the market 15 days before; 70% down at the worst, 20 days ago
  const was = { ...A }, born = NOW - 80 * D, at = (d) => NOW - d * D, usd = (t) => 2000 + 20 * Math.floor((t - born) / D) + (t > at(35) ? 600 : 0), prod = { id: 'p', ticker: 'PUSD', displayTicker: 'P-USD', takerFee: '0.0001' }, book = { asks: [['100.01', '10000']], bids: [['99.99', '10000']] };
  const trade = (d) => ({ id: 'x' + d, productId: 'p', side: 0, size: '0', createdAt: at(d === 35 ? 50 : d) - 3 * H, updatedAt: at(d), realizedPnl: d === 35 ? '620' : '20', feesAccruedUsd: '0', fundingAccruedUsd: '0', positionFeeAccruedUsd: '0', totalIncreaseNotional: '2000', totalDecreaseNotional: '2020', totalIncreaseQuantity: '20', totalDecreaseQuantity: '20' }), fill = (d, price) => ({ productId: 'p', side: 0, price, filled: '20', createdAt: at(d) - 3 * H });
  Object.assign(A, { performance: async () => { const p = { from: 0, opening: 0, deposits: 2000, withdrawals: 0, pnl: usd(NOW) - 2000, twr: 110, dd: 70, trough: at(20), closed: 79, winRate: 100 }; return { at: NOW, equity: usd(NOW), '24h': p, '7d': p, '30d': p, all: p }; }, performanceHistory: async (sid, o) => { const ms = A.RES[o.resolution].ms, rows = []; for (let t = Math.floor(Math.max(o.start, born) / ms) * ms; t <= NOW; t += ms) { const first = t <= born, end = usd(Math.min(t + ms, NOW)); rows.push({ t, equity: end, deposit: first ? 2000 : 0, withdrawal: 0, pnl: end - (first ? 2000 : usd(t)) }); } return rows; },
    balances: async () => [{ tokenId: 'usd', tokenName: 'USD', amount: String(usd(NOW)), available: '0', totalUsed: '0' }], openPositions: async () => [], positions: async () => Array.from({ length: 79 }, (_, i) => trade(79 - i)), totalVolume: async () => 3e5, history: async () => [], page: async (base, path, q) => (path === '/v1/order/fill' ? Object.assign([fill(2, '100')], { truncated: true }) : [fill(+q.positionId.slice(1), q.positionId === 'x35' ? '70' : '100')]) });
  try {
    const row = await on(() => [404, null], NOW, () => AN.buildLeaderboardRow({ id: 's', account: '0x1', createdAt: born }, { byId: { p: prod }, byTicker: { PUSD: prod }, products: [prod], tokenById: {}, active: [prod] }, {}, { copy: { depth: { p: book }, candles: { at: async () => 100 } } }));
    assert.deepEqual(row.copy.past.map((x) => [x.d, x.score >= AN.COPY.copyableAt ? 'free' : x.score]), [[14, 50], [30, 59], [45, 'free']], 'the fall was behind the first day only, the bargain behind the first two');
  } finally { Object.assign(A, was); }
});

test('the build counts every account again from the ledger and the positions: the same here, and a figure of the exchange\'s that is off is counted', async () => {
  const rows = await board(exchange(), { control: true }); assert.deepEqual(AN.controlOf(rows), { n: 4, pnl: { of: 4, off: 0, max: 0 }, closed: { of: 4, off: 0, max: 0 }, won: { of: 4, off: 0, max: 0 } });
  const wrong = await board(exchange((u) => { if (last(u) !== 'performance' || !u.search.includes(accounts[1].id)) return null; const b = JSON.parse(JSON.stringify(world(u.href))), all = b.periods.find((p) => p.period === 'all'); all.pnlUsd = String(+all.pnlUsd + 500); all.closedPositions += 2; return [200, b]; }), { control: true }), c = AN.controlOf(wrong);
  assert.deepEqual([c.pnl.of, c.pnl.off, c.closed.off, c.closed.max], [4, 1, 1, 2]); near(assert, c.pnl.max, 500, 1);
  // a list of positions that was cut short, or a ledger that cannot be read, is not compared; nor is a row without a count
  const r = rows[0], less = (own) => ({ ...r, own: { ...r.own, ...own } }); assert.deepEqual(AN.controlOf([less({ closed: null }), less({ pnl: null }), { ...r, own: undefined }, { ...r, stats: {} }]), { n: 2, pnl: { of: 1, off: 0, max: 0 }, closed: { of: 1, off: 0, max: 0 }, won: { of: 1, off: 0, max: 0 } }); assert.equal(AN.controlOf([{ ...r, own: undefined }]), null);
});
