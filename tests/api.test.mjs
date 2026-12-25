// The site's API client (js/api.js), the one the pages and the snapshot builder share: every GET has a time limit, and
// no answer, a 5xx or a 429 is tried again (a 429 after what Retry-After asks); any other 4xx is final, and the caller's
// abort stops it at once. Against a fake fetch; the pauses between tries are skipped.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, withClock } from './_load.mjs';

const MD = load(['js/util.js', 'js/api.js']);
const A = MD.api, U = MD.util;
const answer = (status, body, headers = {}) => ({ ok: status >= 200 && status < 300, status, statusText: 'HTTP ' + status, headers: { get: (k) => headers[k.toLowerCase()] ?? null }, text: async () => (body == null ? '' : JSON.stringify(body)) });
async function withFetch(steps, fn) {
  const f0 = globalThis.fetch, s0 = U.sleep, t0 = A.TIMEOUT_MS; const calls = [], waits = [];
  globalThis.fetch = async (url, opt) => { const s = steps[Math.min(calls.length, steps.length - 1)]; calls.push(url); return typeof s === 'function' ? s(opt) : s; };
  U.sleep = async (ms) => { waits.push(ms); };
  try { return await fn(calls, waits); } finally { globalThis.fetch = f0; U.sleep = s0; A.TIMEOUT_MS = t0; }
}

test('a 5xx or no answer is tried again; the third failure is the answer', async () => {
  await withFetch([answer(503), answer(200, { x: 1 })], async (calls) => { assert.deepEqual(await A.get('https://api.test/a'), { x: 1 }); assert.equal(calls.length, 2); });
  await withFetch([() => { throw new TypeError('fetch failed'); }, answer(200, { y: 2 })], async (calls) => { assert.deepEqual(await A.get('https://api.test/b'), { y: 2 }); assert.equal(calls.length, 2); });
  await withFetch([answer(500, { message: 'boom' })], async (calls) => {
    await assert.rejects(A.get('https://api.test/c'), (e) => e.status === 500 && e.message === 'boom');
    assert.equal(calls.length, 3);
  });
});

const page = (text) => ({ ok: true, status: 200, statusText: 'OK', headers: { get: () => null }, text: async () => text });
test('a 200 that holds no answer is tried three times, then fails, and is not kept: the next read asks again', async () => {
  const row = { id: 'x', ticker: 'X', status: 'ACTIVE', quoteTokenAddress: '0x1', tokenAddress: '0x1', amount: '1' }, good = answer(200, { data: [row] });
  for (const bad of [page('<!doctype html><title>Back soon</title>'), page(''), page('null'), page('{"data":[{"id"'), answer(200, { items: [] })]) {
    A.clearCache();
    await withFetch([bad, bad, bad, good], async (calls) => {
      await assert.rejects(A.products(), (e) => e instanceof A.ApiError && /cannot read/.test(e.message));
      assert.equal(calls.length, 3);
      assert.deepEqual(await A.products(), [row], 'asked again, not answered from the cache'); assert.equal(calls.length, 4);
    });
  }
  A.clearCache();
  await withFetch([page('<html>'), good], async (calls) => { assert.equal((await A.balances('s')).length, 1); assert.equal(calls.length, 2); });
});

test('a list without its rows, or a total without its figure, is never "none": every reader fails', async () => {
  const reads = { balances: () => A.balances('s'), openPositions: () => A.openPositions('s'), positionsPage: () => A.positionsPage('s'), activeOrders: () => A.activeOrders('s'), tokens: () => A.tokens(), trades: () => A.trades('p'), liquidations: () => A.liquidations(), marketPrices: () => A.marketPrices(['p']), projectedFunding: () => A.projectedFunding(['p']),
    projectedPositionFee: () => A.projectedPositionFee(['p']), rateLimitConfig: () => A.rateLimitConfig(), pointsSummary: () => A.pointsSummary('0x1'), points: () => A.points('0x1', 1), totalVolume: () => A.totalVolume('s'), candles: () => A.candles('BTCUSD', '60', 0, 1), marketCaps: () => A.marketCaps(['BTC']) };
  for (const [name, read] of Object.entries(reads)) { A.clearCache(); await withFetch([answer(200, { message: 'renamed' })], async () => { await assert.rejects(read(), (e) => e instanceof A.ApiError, name); }); }
  // an empty list and a zero are answers
  A.clearCache();
  await withFetch([answer(200, { data: [] })], async (calls) => { assert.equal((await A.openPositions('s')).length, 0); assert.equal(calls.length, 1); });
  await withFetch([answer(200, { volumeUsd: '0' })], async () => { assert.equal(await A.totalVolume('s'), 0); });
  await withFetch([answer(200, { s: 'no_data' })], async () => { assert.deepEqual(await A.candles('BTCUSD', '60', 0, 1), []); });
});

test('an answer one reader takes is not passed on to another that cannot read it, neither shared nor kept', async () => {
  const list = (b) => Array.isArray(b.data), url = 'https://api.test/two';
  await withFetch([answer(200, { message: 'renamed' }), answer(200, { data: [1] })], async (calls) => {
    const any = A.get(url, { ttl: 60000 }), rows = A.get(url, { ttl: 60000, want: list });   // one request for both
    assert.deepEqual(await any, { message: 'renamed' }); await assert.rejects(rows, (e) => e instanceof A.ApiError && /cannot read/.test(e.message)); assert.equal(calls.length, 1);
    assert.deepEqual(await A.get(url, { ttl: 60000, want: list }), { data: [1] }, 'asked again, not answered from what was kept'); assert.equal(calls.length, 2);
  });
});

test('a list that does not say how to go on is marked as cut short, never taken for the whole', async () => {
  const rows = [{ id: 1 }, { id: 2 }], read = (...pages) => withFetch(pages.map((b) => answer(200, b)), async (calls) => { const r = await A.page('https://api.test', '/list', {}, { limit: 2 }); assert.equal(calls.length, pages.length); return [r.length, r.truncated]; });
  assert.deepEqual(await read({ data: rows, hasNext: true, next: 'renamed' }), [2, true]); assert.deepEqual(await read({ data: rows, more: true }), [2, true]);
  assert.deepEqual(await read({ data: rows, more: true, nextCursor: 'x' }, { data: rows.slice(1) }), [3, false]);
  assert.deepEqual(await read({ data: rows, hasNext: false }), [2, false]); assert.deepEqual(await read({ data: rows.slice(1) }), [1, false]);
  await withFetch([answer(200, { data: rows, hasNext: true, next: 'renamed' })], async () => { assert.equal((await A.pageOne('https://api.test', '/list', {}, { limit: 2 })).hasNext, false, 'no "next page" that would be the first one again'); });
});

test('an answer without what was asked for is a failure: no markets, no account, no signer, no time, no book, no candles', async () => {
  for (const [read, bad] of [[() => A.products(), { data: [], hasNext: false }], [() => A.tokens(), { data: [], hasNext: false }], [() => A.subaccount('s'), { data: [] }], [() => A.signerByAddress('0x1'), { data: [] }], [() => A.serverTime(), { now: 1 }], [() => A.liquidity('p'), { productId: 'p', levels: [] }], [() => A.candles('BTCUSD', '60', 0, 1), { s: 'ok', time: [1] }], [() => A.candles('BTCUSD', '60', 0, 1), { s: 'error', errmsg: 'Internal error' }]]) {
    A.clearCache(); await withFetch([answer(200, bad)], async (calls) => { await assert.rejects(read(), (e) => e instanceof A.ApiError && /cannot read/.test(e.message), JSON.stringify(bad)); assert.equal(calls.length, 3); });
  }
  A.clearCache(); await withFetch([answer(200, { s: 'error', errmsg: 'Symbol not found: NEW-Perp' })], async () => { assert.deepEqual(await A.candles('NEW', '60', 0, 1), [], 'a market it has no history of yet'); });
});

test('a shared request: a reader that leaves takes nothing from the others, and the last one out cancels the fetch', async () => {
  const f0 = globalThis.fetch; let fetches = 0, cancelled = 0, reply = null; const gone = (e) => e.name === 'AbortError', url = 'https://api.test/shared';
  globalThis.fetch = (u, { signal }) => { fetches++; return new Promise((res, rej) => { reply = () => res(answer(200, { n: fetches })); signal.addEventListener('abort', () => { cancelled++; rej(new DOMException('Aborted', 'AbortError')); }); }); };
  try {
    const a = new AbortController(), b = new AbortController(), p1 = A.get(url, { signal: a.signal }), p2 = A.get(url, { signal: b.signal }), p3 = A.get(url);
    a.abort(); await assert.rejects(p1, gone);
    assert.equal(cancelled, 0, 'the first reader started the fetch, and still two wait for it');
    reply(); assert.deepEqual([await p2, await p3], [{ n: 1 }, { n: 1 }]); assert.equal(fetches, 1);
    const c = new AbortController(), d = new AbortController(), p4 = A.get(url, { signal: c.signal }), p5 = A.get(url, { signal: d.signal });
    c.abort(); assert.equal(cancelled, 0); d.abort(); assert.equal(cancelled, 1, 'nobody waits any more');
    const p6 = A.get(url); assert.equal(fetches, 3, 'whoever asks next starts a new one');
    await assert.rejects(p4, gone); await assert.rejects(p5, gone); reply(); assert.deepEqual(await p6, { n: 3 });
    await assert.rejects(A.get(url, { signal: c.signal }), gone); assert.equal(fetches, 3, 'a reader that has left already asks for nothing');
  } finally { globalThis.fetch = f0; }
});

test('a kept answer from the future (this device\'s clock was set back) is read again, not shown for an hour', () => withFetch([answer(200, { n: 1 }), answer(200, { n: 2 }), answer(200, { n: 3 })], async (calls) => {
  const now0 = Date.now, url = 'https://api.test/clock-back', at = now0(); let now = at; Date.now = () => now;
  try {
    assert.deepEqual([await A.get(url, { ttl: 5000 }), await A.get(url, { ttl: 5000 })], [{ n: 1 }, { n: 1 }]);
    now = at - 3600000; assert.deepEqual(await A.get(url, { ttl: 5000 }), { n: 2 }); assert.deepEqual(await A.get(url, { ttl: 5000 }), { n: 2 }); assert.equal(calls.length, 2);
    now += 6000; assert.deepEqual(await A.get(url, { ttl: 5000 }), { n: 3 });
  } finally { Date.now = now0; }
}));

test('a 429 waits what Retry-After asks (1 to 10 s, 3 s when it says nothing); a 404 is final at once', async () => {
  await withFetch([answer(429, null, { 'retry-after': '4' }), answer(200, { ok: 1 })], async (calls, waits) => { await A.get('https://api.test/d'); assert.deepEqual(waits, [4000]); });
  await withFetch([answer(429), answer(429, null, { 'retry-after': '120' }), answer(200, { ok: 1 })], async (calls, waits) => { await A.get('https://api.test/e'); assert.deepEqual(waits, [3000, 10000]); });
  await withFetch([answer(404, { message: 'Not found' })], async (calls) => { await assert.rejects(A.get('https://api.test/f'), (e) => e.status === 404); assert.equal(calls.length, 1); });
});

test("the caller's abort ends a 429's wait at once (the snapshot build's deadline does not wait out a minute)", () => withClock(async (pass) => {
  const f0 = globalThis.fetch, s0 = U.sleep, w0 = A.RETRY_WAIT_MAX_MS; let asked = 0, ended = null, pause = null;
  globalThis.fetch = async () => { asked++; return answer(429, null, { 'retry-after': '30' }); };
  // A.get lets its reader go at the abort whatever the wait does, so the wait itself is watched: one that runs on keeps the build's process up
  U.sleep = (ms, signal) => { const p = s0(ms, signal); pause = ms; p.then(() => { pause = 'over'; }, (e) => { pause = e.name; }); return p; };
  A.RETRY_WAIT_MAX_MS = 60000;
  try {
    const ctl = new AbortController(); A.get('https://api.test/wait', { signal: ctl.signal, ttl: 0 }).catch((e) => { ended = e; });
    await pass(29000); assert.equal(asked, 1); assert.equal(ended, null, 'in the 30 s wait'); assert.equal(pause, 30000);
    ctl.abort(); await pass(0); assert.equal(ended && ended.name, 'AbortError', 'ended at the abort, not after the 30 s wait'); assert.equal(pause, 'AbortError', 'and the wait with it');
    await pass(60000); assert.equal(asked, 1, 'nothing is asked again');
  } finally { globalThis.fetch = f0; U.sleep = s0; A.RETRY_WAIT_MAX_MS = w0; }
  // and a pause given no signal still just waits
  let over = false; U.sleep(20).then(() => { over = true; }); await pass(19); assert.equal(over, false); await pass(1); assert.equal(over, true);
}));

test('a request that hangs is given up at the time limit (and tried again); the caller\'s abort is never retried', async () => {
  const hang = (opt) => new Promise((resolve, reject) => opt.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError'))));
  await withFetch([hang], async (calls) => {
    A.TIMEOUT_MS = 20;
    await assert.rejects(A.get('https://api.test/g'), (e) => e.status === 0 && /No answer within 0\.02 s/.test(e.message));
    assert.equal(calls.length, 3);
  });
  await withFetch([hang], async (calls) => {
    const ctl = new AbortController(); setTimeout(() => ctl.abort(), 10);
    await assert.rejects(A.get('https://api.test/h', { signal: ctl.signal }), (e) => e.name === 'AbortError');
    assert.equal(calls.length, 1);
  });
});

test('funding charges: with the snapshot build\'s cache, only the windows after the kept ones are read', async () => {
  const H = 3600000, now = Date.now(), start = now - 10 * 24 * H;
  const asked = [];
  const charge = (t, f) => ({ positionId: 'p', time: t, fundingCharge: String(f) });
  // every window answers its own hour-aligned charges: one per 6 hours, 1 USD each
  globalThis.fetch0 = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = new URL(url); const from = Number(u.searchParams.get('startTime')), to = Number(u.searchParams.get('endTime')) || now; asked.push([from, to]);
    const rows = []; for (let t = Math.ceil(from / (6 * H)) * 6 * H; t <= to; t += 6 * H) if (t < now) rows.push(charge(t, 1));
    return { ok: true, status: 200, headers: { get: () => null }, text: async () => JSON.stringify({ data: rows }) };
  };
  try {
    const store = {}; const cache = { get: (sid) => store[sid] || null, set: (sid, e) => { store[sid] = e; } };
    const a = await A.fundingCharges('s', start, { cache });
    const windows = asked.length; asked.length = 0;
    assert.ok(windows >= 4, 'ten days: four windows or more'); assert.ok(store.s && store.s.until <= now - 6 * H && store.s.rows.length > 30);
    const b = await A.fundingCharges('s', start, { cache });
    // the windows lie on one grid (71 hours), so the span after the kept charges (their last 6 hours) is one window, or two
    // where a grid edge falls inside it: asserting one failed for 6 hours in every 71 and held up every deploy (10-26)
    const W = 3 * 24 * H - H, want = []; for (let e = Math.ceil(Date.now() / W) * W; e > store.s.until; e -= W) want.push(e);
    assert.ok(want.length === 1 || want.length === 2);
    assert.equal(asked.length, want.length, 'the second read asks only the windows after the kept charges');
    assert.ok(asked.every(([from]) => from + W > store.s.until), 'no window wholly before the kept ones');
    // (a read without the cache also returns what its first window holds before `start`; the kept ones start there)
    const from = (rows) => rows.filter((r) => Number(r.time) >= start).map((r) => [Number(r.time), Number(r.fundingCharge)]);
    assert.deepEqual(from(b), from(a), 'the same charges from the start on, once each');
    assert.equal((await A.fundingCharges('s', start - 30 * 24 * H, { cache })).length > a.length, true, 'an earlier start than kept reads everything again');
  } finally { globalThis.fetch = globalThis.fetch0; delete globalThis.fetch0; }
});

// A fake archive with its limits: a request spanning less than one bucket (funding: an hour) or more than the resolution's
// maximum (funding: 3 days; position fees: 5 hours), measured to its own clock when no endTime is sent, or an endTime past that clock, gets a 400.
// Its clock runs `lag` ms behind the site's; rowsFor(from, to, bucket ms) gives the rows of a window.
const archive = (lag, rowsFor) => async (url) => {
  const u = new URL(url), clock = Date.now() - lag;
  const res = u.pathname.endsWith('/funding') ? A.RES.hour1 : u.pathname.endsWith('/position-fee') ? { ms: 5 * 60000, max: 5 * U.HOUR } : A.RES[u.searchParams.get('resolution')];
  const from = Number(u.searchParams.get('startTime')), to = u.searchParams.has('endTime') ? Number(u.searchParams.get('endTime')) : clock;
  if (to > clock || to - from < res.ms || to - from > res.max) return answer(400, { message: ['date range (' + (to - from) + ') out of bounds'] });
  return answer(200, { data: rowsFor(from, to, res.ms) });
};
const bal = (t) => ({ time: t, tokenId: 'x', balance: '1', realizedPnl: '0', realizedFunding: '0', tradingFee: '0', deposit: '0', withdrawal: '0' });   // a row of the archive's balances
const buckets = (from, to, ms) => { const out = []; for (let t = Math.ceil(from / ms) * ms; t <= to; t += ms) out.push(t); return out; };

test('funding charges: no window under an hour, minutes after a grid edge too (the archive rejects one: no funding was read in that hour)', async () => {
  const H = U.HOUR, W = 3 * U.DAY - H, now0 = Date.now, f0 = globalThis.fetch;
  const edge = Math.floor(now0() / W) * W;   // an edge of the windows' grid (whole multiples of 71 hours)
  try {
    for (const lag of [0, 60000]) for (const after of [0, 60000, 30 * 60000, H - 1, H + 30 * 60000, 2 * H, 3 * H, W - 60000]) {
      const now = edge + after, start = now - 10 * U.DAY; Date.now = () => now;
      globalThis.fetch = archive(lag, (from, to) => buckets(from, to, H).map((t) => ({ positionId: 'p', time: t, fundingCharge: '1' })));
      const rows = await A.fundingCharges('s' + lag + '-' + after, start);
      const want = buckets(start, now - lag, H);
      const got = new Set(rows.map((r) => r.time));
      assert.ok(want.every((t) => got.has(t)), after + ' ms after an edge: every hour since the start');
      assert.equal(got.size, rows.length, 'each hour once');
    }
  } finally { Date.now = now0; globalThis.fetch = f0; }
});

test('a device clock hours off: the windows follow the measured clock, and the first one waits for the measurement', async () => {
  const f0 = globalThis.fetch, soon = U.clockSoon, H = U.HOUR, row = (t) => ({ ...bal(t), positionId: 'p', fundingCharge: '1', positionFeeCharge: '1' });
  try {
    for (const lag of [3 * H, 40 * U.DAY, -3 * H]) {   // the device's clock ahead of the exchange's, far ahead, behind it
      let asked = 0; const serve = archive(lag, (from, to, ms) => buckets(from, to, ms).map(row)); globalThis.fetch = (url) => { asked++; return serve(url); };
      let measured; U.clockSkew = 0; U.clockSoon = new Promise((r) => { measured = () => { U.clockSkew = -lag; r(); }; });
      const now = Date.now() - lag, start = now - 4 * U.DAY, sid = 'clock' + lag, reads = [A.fundingCharges(sid, start), A.history('balance', sid, { start, resolution: 'hour1' }), A.positionFeeCharges(sid, start)];
      for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); assert.equal(asked, 0, 'no window is asked for before the clock is known'); measured();
      const [funding, history, fees] = await Promise.all(reads);
      for (const [name, rows, ms] of [['funding', funding, H], ['history', history, H], ['position fees', fees, 5 * 60000]]) { const got = new Set(rows.map((r) => r.time)); assert.ok(buckets(start, now, ms).every((t) => got.has(t)), name + ': every bucket up to the exchange\'s now, with a clock ' + lag / H + ' h off'); }
    }
  } finally { globalThis.fetch = f0; U.clockSkew = 0; U.clockSoon = soon; }
});

test('history: no chunk under a bucket, however the range divides into chunks (the archive rejects one)', async () => {
  const now0 = Date.now, f0 = globalThis.fetch;
  try {
    for (const [resolution, tail] of [['day1', 30 * 60000], ['day1', U.DAY - 1], ['hour1', 1000], ['hour1', 59 * 60000], ['hour2', U.HOUR]]) for (const lag of [0, 60000]) {
      const res = A.RES[resolution], chunk = res.max - 1000;
      // a range a whole chunk and `tail` long, ending now (no endTime sent) or 10 days ago
      const start = Math.floor(now0() / res.ms) * res.ms - 3 * res.max, end = start + chunk + tail;
      globalThis.fetch = archive(lag, (from, to, ms) => buckets(from, to, ms).map(bal));
      for (const closed of [false, true]) {
        Date.now = () => (closed ? end + 10 * U.DAY : end);
        const rows = await A.history('balance', 's', closed ? { start, end, resolution } : { start, resolution });
        assert.deepEqual(rows.map((r) => r.time), buckets(start, closed ? end : end - lag, res.ms), resolution + ', ' + tail + ' ms past a chunk' + (closed ? '' : ', to now') + ': every bucket once');
      }
    }
  } finally { Date.now = now0; globalThis.fetch = f0; }
});

test('position fees up to an hour that has just passed: the open window stays under the archive\'s five hours', async () => {
  const now0 = Date.now, f0 = globalThis.fetch, H = U.HOUR, top = Math.floor(now0() / H) * H; let now = top;
  globalThis.fetch = async (url) => { const u = new URL(url), from = Number(u.searchParams.get('startTime')), to = u.searchParams.get('endTime'), span = (to ? Number(to) : now) - from; if (span > 5 * H) return answer(400, { error: 'range too large' }); const rows = []; for (let t = Math.ceil(from / H) * H; t <= (to ? Number(to) : now); t += H) rows.push({ positionId: 'p', time: t, positionFeeCharge: '1' }); return answer(200, { data: rows }); };
  try {
    Date.now = () => now;
    for (const late of [0, 1, 60000, 119000, 121000]) { now = top + late; const rows = await A.positionFeeCharges('late' + late, top - 12 * H, { end: top }); assert.deepEqual(rows.map((r) => r.time).filter((t) => t >= top - 12 * H), Array.from({ length: 12 }, (_, i) => top - (12 - i) * H), late + ' ms past the hour'); }
  } finally { Date.now = now0; globalThis.fetch = f0; }
});

test('position fees: with the snapshot build\'s cache, only the windows after the kept ones are read, one sum per charge time', async () => {
  const H = 3600000, now = Date.now(), start = now - 2 * 24 * H;
  const asked = [];
  // two positions charged every 15 minutes, 0.5 USD each; both ends of a window are inclusive (a shared bucket twice)
  globalThis.fetch0 = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = new URL(url); const from = Number(u.searchParams.get('startTime')), to = Number(u.searchParams.get('endTime')) || now; asked.push([from, to]);
    const rows = []; for (let t = Math.ceil(from / (15 * 60000)) * 15 * 60000; t <= to; t += 15 * 60000) if (t < now) for (const p of ['p1', 'p2']) rows.push({ positionId: p, time: t, positionFeeCharge: '0.5' });
    return { ok: true, status: 200, headers: { get: () => null }, text: async () => JSON.stringify({ data: rows }) };
  };
  try {
    const store = {}; const cache = { get: (sid) => store[sid] || null, set: (sid, e) => { store[sid] = e; } };
    const a = await A.positionFeeCharges('s', start, { cache });
    const windows = asked.length; asked.length = 0;
    assert.ok(windows >= 9, 'two days of 5-hour windows'); assert.ok(store.s && store.s.until <= now - 6 * H);
    assert.ok(store.s.rows.every((x) => x[1] === 1), 'kept: one sum per charge time (both positions)');
    const b = await A.positionFeeCharges('s', start, { cache });
    assert.ok(asked.length <= 2, 'the second read asks only the windows after the kept charges (' + asked.length + ')');
    const sum = (rows) => rows.filter((r) => Number(r.time) >= start).reduce((t, r) => t + Number(r.positionFeeCharge), 0);
    assert.equal(sum(b), sum(a), 'the same charges from the start on');
    const c = await A.positionFeeCharges('s', start, {});
    assert.equal(sum(c), sum(a), 'and the same as without a cache');
  } finally { globalThis.fetch = globalThis.fetch0; delete globalThis.fetch0; }
});

test('a market field that only some pages make figures of: without it their read fails and no other page\'s, on one and the same request', async () => {
  const p = { id: 'p', ticker: 'X', status: 'ACTIVE', quoteTokenAddress: '0x1', volume24h: '5', openInterest: '2' }, f0 = globalThis.fetch; let row = p, calls = 0;
  globalThis.fetch = async (url) => { calls++; return answer(200, { data: [/token/.test(url) ? { id: 't', address: '0x1', name: 'USD' } : row], hasNext: false }); };
  try {
    A.clearCache(); assert.equal((await A.ref({ needs: 'volume24h openInterest' })).active.length, 1);
    for (const k of ['volume24h', 'openInterest']) {
      A.clearCache(); calls = 0; row = { ...p, [k + 'Usd']: p[k] }; delete row[k];
      const [sums, account] = await Promise.allSettled([A.ref({ needs: 'volume24h openInterest' }), A.ref()]);
      assert.ok(sums.reason instanceof A.ApiError && /cannot read/.test(sums.reason.message), k); assert.equal(account.value && account.value.active.length, 1, k); assert.equal(calls, 2, 'the markets and the tokens, once each');
    }
  } finally { globalThis.fetch = f0; A.clearCache(); }
});

test('rows without a field that figures are made of (it has another name now) are a failure, not an account without money, positions, results or points', async () => {
  const start = Date.now() - U.DAY, lists = [
    [() => A.balances('s'), { tokenAddress: '0x1', amount: '5' }],
    [() => A.openPositions('s'), { productId: 'p', side: 0, size: '1', cost: '2', realizedPnl: '0', fundingUsd: '0', positionFeeUsd: '0', createdAt: 1, updatedAt: 1 }],
    [() => A.fillsPage('s'), { productId: 'p', side: 0, price: '1', filled: '1', feeUsd: '0', createdAt: 1 }],
    [() => A.marketPrices(['p']), { productId: 'p', oraclePrice: '5' }],
    [() => A.pointsSummary('0x1'), { season: 1, totalPoints: '5', referralPoints: '0' }],
    [() => A.history('balance', 's', { start, resolution: 'day1' }), bal(start)],
    [() => A.fundingCharges('s', start), { time: start, positionId: 'p', fundingCharge: '1' }],
  ];
  const answers = (rows, f) => { A.clearCache(); return withFetch([answer(200, { data: rows, hasNext: false })], f); };
  for (const [read, row] of lists) for (const [field, value] of Object.entries(row)) {
    const renamed = { ...row, [field + 'Usd']: value }; delete renamed[field];
    await answers([renamed, renamed], () => assert.rejects(read(), (e) => e instanceof A.ApiError && /cannot read/.test(e.message), field));
    for (const rows of [[], [row], [{ ...row, [field]: null }], [renamed, row]]) await answers(rows, () => read());   // (no rows, no value, or one odd row among others: an answer)
  }
  A.NO_TTL = true; try { await answers([{ tokenAddress: '0x1', cash: '5' }], async () => assert.equal((await A.balances('s')).length, 1, 'the snapshot build judges the rows itself')); } finally { A.NO_TTL = false; }
});
