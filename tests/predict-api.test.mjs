// Predict API client: what it asks again (P.gql)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, withClock } from './_load.mjs';

const MD = load(['js/util.js', 'js/api.js', 'js/predict/api.js']);
const P = MD.predict, U = MD.util;

/** P.gql against answers given in turn (each one a JSON body served with HTTP 200), no real waiting */
async function withAnswers(answers, fn) {
  const fetch0 = globalThis.fetch, sleep0 = U.sleep; let n = 0;
  globalThis.fetch = async () => { const a = answers[Math.min(n++, answers.length - 1)]; return { ok: true, status: 200, headers: { get: () => null }, json: async () => a }; };
  U.sleep = async () => {};
  try { return await fn(() => n); } finally { globalThis.fetch = fetch0; U.sleep = sleep0; }
}
const TIMEOUT = { errors: [{ message: 'Query timeout: raw.$queryRaw exceeded 8000ms', extensions: { code: 'INTERNAL_SERVER_ERROR' } }] };

test('P.gql asks again after the API\'s query timeout (twice), other errors at once', async () => {
  await withAnswers([TIMEOUT, TIMEOUT, { data: { ok: 1 } }], async (calls) => {
    assert.deepEqual(await P.gql('{ ok }'), { ok: 1 }); assert.equal(calls(), 3);
  });
  await withAnswers([TIMEOUT, TIMEOUT, TIMEOUT, { data: { ok: 1 } }], async (calls) => {
    await assert.rejects(P.gql('{ ok }'), /Query timeout/); assert.equal(calls(), 3);
  });
  await withAnswers([TIMEOUT, { data: { ok: 1 } }], async (calls) => {
    await assert.rejects(P.gql('{ ok }', null, { retry: false }), /Query timeout/); assert.equal(calls(), 1);
  });
  await withAnswers([{ errors: [{ message: 'Cannot query field "x"' }] }, { data: { ok: 1 } }], async (calls) => {
    await assert.rejects(P.gql('{ x }'), /Cannot query field/); assert.equal(calls(), 1);
  });
});

test('P.gql: a 429 waits what its headers ask, and a page that is left ends that wait at once', () => withClock(async (pass) => {
  const f0 = globalThis.fetch; let asked = 0, got = null, ended = null;
  globalThis.fetch = async (url, opt) => { if (opt.signal && opt.signal.aborted) throw new DOMException('Aborted', 'AbortError'); asked++; return asked % 2 ? { ok: false, status: 429, headers: { get: (k) => (k === 'ratelimit-reset' ? '40' : null) }, json: async () => ({}) } : { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ data: { ok: 1 } }) }; };
  try {
    P.gql('{ ok }').then((d) => { got = d; }); await pass(40999); assert.equal(asked, 1); await pass(1); assert.equal(asked, 2, 'a second after the limit starts anew'); assert.deepEqual(got, { ok: 1 });
    const ctl = new AbortController(); P.gql('{ ok }', null, { signal: ctl.signal }).catch((e) => { ended = e; }); await pass(20000); assert.equal(asked, 3); assert.equal(ended, null);
    ctl.abort(); await pass(0); assert.equal(ended && ended.name, 'AbortError', 'not after the other 21 s'); await pass(60000); assert.equal(asked, 3);
  } finally { globalThis.fetch = f0; }
}));

test('P.gql: an answer without data (a page of the host, one cut off, a list) is a failed read said in words, and is not kept', async () => {
  for (const bad of [null, {}, { data: null }, { data: {} }, { data: [{ x: 1 }, { x: 2 }] }]) {
    const v = { bad: JSON.stringify(bad) };
    await withAnswers([bad, { data: { ok: 1 } }], async (calls) => {
      await assert.rejects(P.gql('{ ok }', v, { ttl: 60000 }), (e) => e instanceof P.GqlError && /Unreadable answer from the Predict API/.test(e.message));
      assert.deepEqual(await P.gql('{ ok }', v, { ttl: 60000 }), { ok: 1 }); assert.equal(calls(), 2);
    });
  }
});

test('P.gql in the snapshot builder (P.strict): a partial answer is asked twice more and then fails; the pages take it', async () => {
  const PARTIAL = { data: { a: 1, b: null }, errors: [{ message: 'b failed', path: ['b'] }] };
  await withAnswers([PARTIAL, { data: { a: 1, b: 2 } }], async (calls) => { assert.deepEqual(await P.gql('{ a b }'), { a: 1, b: null }, 'the pages: what came back'); assert.equal(calls(), 1); });
  P.strict = true;
  try {
    await withAnswers([PARTIAL, { data: { a: 1, b: 2 } }], async (calls) => { assert.deepEqual(await P.gql('{ a b }'), { a: 1, b: 2 }); assert.equal(calls(), 2); });
    await withAnswers([PARTIAL], async (calls) => { await assert.rejects(P.gql('{ a b }'), /Partial answer: b failed/); assert.equal(calls(), 3); });
  } finally { P.strict = false; }
});

test('a wallet, question or slip file without a build time of its own takes the snapshot\'s (predict-status.json)', async () => {
  const fetch0 = globalThis.fetch; const asked = [];
  globalThis.fetch = async (url) => { asked.push(url); const body = url.endsWith('predict-status.json') ? { builtAt: 1792800000000 } : url.includes('slips/') ? { slips: {} } : { builtAt: 5, x: 1 }; return { ok: true, status: 200, json: async () => body }; };
  try {
    assert.equal((await P.snapshotFile('slips/0a.json')).builtAt, 1792800000000);
    assert.equal((await P.snapshotFile('bettors/0x1.json')).builtAt, 5, 'a file with its own keeps it');
    await P.snapshotFile('questions/0x2.json');
    assert.equal(asked.filter((u) => u.endsWith('predict-status.json')).length, 1, 'the status is read once a minute at most');
  } finally { globalThis.fetch = fetch0; }
});

test('P.snapshotFile: a file that is not there is null, one that could not be read throws (no "no activity" on a dropped connection)', async () => {
  const fetch0 = globalThis.fetch;
  const html = { ok: true, status: 200, headers: { get: (k) => (k === 'content-type' ? 'text/html; charset=utf-8' : null) }, json: async () => { throw new SyntaxError('Unexpected token <'); } };
  const answer = (r) => { globalThis.fetch = async () => (r instanceof Error ? Promise.reject(r) : r); };
  try {
    answer(html); assert.equal(await P.snapshotFile('bettors/0xabc0.json'), null, 'the site\'s own page in its place: no such file');
    answer({ ok: false, status: 404, headers: { get: () => null } }); assert.equal(await P.snapshotFile('bettors/0xabc1.json'), null, 'a 404: no such file');
    answer(new TypeError('Failed to fetch')); await assert.rejects(P.snapshotFile('bettors/0xabc2.json'), (e) => e.code === 'NETWORK' && /could not be read/.test(e.message));
    answer({ ok: false, status: 503, headers: { get: () => null } }); await assert.rejects(P.snapshotFile('bettors/0xabc3.json'), (e) => e.code === 503);
    answer({ ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => { throw new TypeError('network error'); } }); await assert.rejects(P.snapshotFile('bettors/0xabc4.json'), (e) => e.code === 'NETWORK', 'a download cut off');
    answer({ ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({ builtAt: 7, predictions: [] }) }); assert.deepEqual(await P.snapshotFile('x1.json'), { builtAt: 7, predictions: [] });
    const ab = Object.assign(new Error('aborted'), { name: 'AbortError' }); answer(ab); const ac = new AbortController(); ac.abort(); await assert.rejects(P.snapshotFile('x2.json', { signal: ac.signal }), (e) => e.name === 'AbortError', 'the caller abort ends its wait');
  } finally { globalThis.fetch = fetch0; }
});

test('P.snapshotFile: one read of a file for a minute, shared by every caller (a wallet file went out two or three times)', async () => {
  const fetch0 = globalThis.fetch; let n = 0;
  globalThis.fetch = async () => { n++; return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({ builtAt: 9, predictions: [] }) }; };
  try {
    const [a, b] = await Promise.all([P.snapshotFile('shared.json'), P.snapshotFile('shared.json')]);
    await P.snapshotFile('shared.json');
    assert.equal(n, 1); assert.equal(a, b);
  } finally { globalThis.fetch = fetch0; }
});

test('P.account: an account older than the exchange\'s 365 days an answer is read in pieces, every day once', async () => {
  const D = 86400, start = P.EXCHANGE_START_SEC, keep = [P.gql, Date.now, U.clockSkew], wei = (x) => String(BigInt(x) * 10n ** 18n); let asked = [], now = start + 500 * D + 3600;
  Date.now = () => now * 1000;
  // the exchange: a bucket for every UTC day the window touches, its cumulative PnL counted from the account's start
  P.gql = async (q, v) => {
    const to = v.to || Date.now() / 1000 + U.clockSkew / 1000, days = []; asked.push([v.from, v.to]); for (let d = Math.floor(v.from / D); d * D <= to; d++) days.push(d);
    if (days.length > 366 || to - v.from > 365 * D) throw new Error('Too many buckets (' + days.length + '). Maximum for DAY interval is 365');
    return { account: { stats: { totalVolume: wei(900) }, collateralBalance: { amount: wei(7) }, statsHistory: { nodes: days.map((d) => ({ timestamp: d * D, realizedPnl: wei(1), cumulativePnl: wei(d - start / D + 1), volume: wei(2), predictionsTotal: 1 })) } } };
  };
  const whole = (x, days) => { assert.equal(x.history.length, days); x.history.forEach((h, i) => { assert.equal(h.t, (start + i * D) * 1000); assert.equal(h.cumPnl, i + 1); }); assert.equal(x.balance, 7); assert.equal(x.totalVolume, 900); };
  try {
    whole(await P.account('0xA', { fromSec: start }), 501); assert.equal(asked.length, 2);
    now = start + 1100 * D; asked = []; whole(await P.account('0xA', { fromSec: start }), 1101); assert.equal(asked.length, 4);
    now = start + 200 * D; asked = []; whole(await P.account('0xA', { fromSec: start }), 201); assert.deepEqual(asked, [[start, null]], 'one question while it fits');
    // a window in the middle of the days, and one with an end; a device whose clock is behind asks as the exchange counts
    now = start + 500 * D; asked = []; const mid = await P.account('0xA', { fromSec: start + 50000, toSec: start + 400 * D + 5 }); assert.equal(mid.history.length, 401); assert.equal(new Set(mid.history.map((h) => h.t)).size, 401); assert.equal(asked[asked.length - 1][1], start + 400 * D + 5);
    U.clockSkew = 200 * D * 1000; now = start + 300 * D; whole(await P.account('0xA', { fromSec: start }), 501);
    // a piece that fails fails the account: half a history is none
    const ok = P.gql; let n = 0; P.gql = async (...a) => { if (++n === 2) throw new Error('down'); return ok(...a); }; await assert.rejects(P.account('0xA', { fromSec: start }), /down/);
  } finally { [P.gql, Date.now, U.clockSkew] = keep; }
});

test('P.predictionsWindowed: as many windows as asked for, whatever the span, and every second in one of them', async () => {
  const all = P.predictionsAll, got = []; P.predictionsAll = async ({ filter }) => { got.push(filter.createdAt); return []; };
  try {
    for (const span of [2399, 2400, 2401]) {
      got.length = 0; await P.predictionsWindowed({ fromSec: 1000, toSec: 1000 + span, windows: 24 }); assert.equal(got.length, 24, String(span));
      got.sort((a, b) => a.gte - b.gte); got.forEach((x, i) => assert.equal(x.gte, i ? got[i - 1].lte + 1 : 1000)); assert.equal(got[23].lte, 1000 + span);
    }
  } finally { P.predictionsAll = all; }
});

test('P.predictionsWindowed: its window ends at the exchange\'s now, not this device\'s', async () => {
  const keep = [P.predictionsAll, U.clockSkew]; let to = 0; P.predictionsAll = async ({ filter }) => { to = Math.max(to, filter.createdAt.lte); return []; };
  try { U.clockSkew = 7200000; await P.predictionsWindowed({ fromSec: Math.floor(Date.now() / 1000) - 86400 }); assert.ok(Math.abs(to - (Date.now() + 7200000) / 1000) < 60); } finally { [P.predictionsAll, U.clockSkew] = keep; }
});
