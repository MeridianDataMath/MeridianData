// The time limits of the Predict build (scripts/build-snapshot.mjs): each request has one, a source that never answers is
// not asked again in the same build, and the whole build has an end. No network: requests that never answer are stand-ins,
// and each test has a limit too, so without the ones it checks it fails instead of waiting.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { getJson, withLimit, PREDICT_MAX, PREDICT_MAX_COLD } from '../scripts/build-snapshot.mjs';

const { MD } = globalThis, builder = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../scripts/build-snapshot.mjs');
/** A server that accepts and never answers: the promise ends only with the request's own signal */
const silent = (_, opts) => new Promise((ok, no) => { if (opts && opts.signal) opts.signal.addEventListener('abort', () => no(opts.signal.reason)); });
/** Runs f with this fetch and no waiting between tries */
const withFetch = async (impl, f) => { const f0 = globalThis.fetch, t0 = globalThis.setTimeout; globalThis.fetch = impl; globalThis.setTimeout = (g) => t0(g, 0); try { return await f(); } finally { globalThis.fetch = f0; globalThis.setTimeout = t0; } };

test('a request without a limit of its own gets one; the caller\'s own stays', { timeout: 10000 }, async () => {
  const hold = setTimeout(() => {}, 5000);   // a real request's socket holds the process; the limit's own timer does not
  await assert.rejects(withLimit(silent, 30)('https://x.test/'), { name: 'TimeoutError' }); clearTimeout(hold);
  const own = new AbortController(), seen = []; const f = withLimit(async (url, opts) => { seen.push(opts); return url; });
  assert.equal(await f('u', { method: 'POST', signal: own.signal }), 'u'); assert.equal(seen[0].signal, own.signal);
  await f('u', { method: 'POST', body: 'b' }); assert.ok(seen[1].signal instanceof AbortSignal); assert.equal(seen[1].method, 'POST'); assert.equal(seen[1].body, 'b');
  // the Predict API's client asks again after a limit, as after any network error
  let n = 0; const s0 = MD.util.sleep; MD.util.sleep = async () => {};
  try {
    const d = await withFetch(async () => { if (++n < 3) throw new DOMException('The operation was aborted due to timeout', 'TimeoutError'); return new Response('{"data":{"x":1}}'); }, () => MD.predict.gql('query { x }', {}, { probe: true }));
    assert.deepEqual(d, { x: 1 }); assert.equal(n, 3);
  } finally { MD.util.sleep = s0; }
});

test('a price source that never answers costs one round of tries, not one for every request after it', { timeout: 10000 }, async () => {
  const asked = []; const dead = async (url, opts) => { assert.ok(opts.signal instanceof AbortSignal, 'a time limit'); asked.push(new URL(url).host); if (url.includes('dead.')) throw new DOMException('timeout', 'TimeoutError'); if (url.includes('down.')) throw new TypeError('fetch failed'); return new Response('[1]'); };
  await withFetch(dead, async () => {
    await assert.rejects(getJson('https://dead.test/a'), { name: 'TimeoutError' }); assert.equal(asked.length, 3);
    for (let i = 0; i < 5; i++) await assert.rejects(getJson('https://dead.test/' + i), /dead\.test does not answer/); assert.equal(asked.length, 3, 'not asked again');
    assert.deepEqual(await getJson('https://other.test/'), [1], 'the others are');
    await assert.rejects(getJson('https://down.test/')); await assert.rejects(getJson('https://down.test/')); assert.equal(asked.filter((h) => h === 'down.test').length, 6, 'one that refuses at once costs nothing: asked again');
  });
});

test('the whole Predict build has an end: it says why, leaves its lock and publishes no data', (t) => {
  assert.ok(PREDICT_MAX > 30 * 60000 && PREDICT_MAX < 3600000 && PREDICT_MAX_COLD > PREDICT_MAX);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'md-build-')), stub = path.join(dir, 'stub.mjs'); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(stub, 'globalThis.fetch = (url, opts) => new Promise(() => { if (!(opts && opts.signal)) console.log("no limit: " + url); setTimeout(() => {}, 1e6); });');
  // (the requests of this build never end: one without an end of its own is stopped here after a minute, with no status)
  const r = spawnSync(process.execPath, ['--import', pathToFileURL(stub).href, builder, '--predict', '--out', path.join(dir, 'out'), '--cache', path.join(dir, 'cache/prices.json'), '--max-min', '0.02'], { encoding: 'utf8', timeout: 60000 });
  assert.equal(r.status, 1, r.stdout + r.stderr); assert.ok(!/no limit: /.test(r.stdout), r.stdout);
  for (const f of ['predict.json', 'predict-status.json']) { const j = JSON.parse(fs.readFileSync(path.join(dir, 'out', f), 'utf8')); assert.match(j.error, /the build was stopped after 0 minutes: a source is answering too slowly or not at all/); assert.equal(j.agg, undefined); }
  assert.ok(!fs.existsSync(path.join(dir, 'cache/prices.json.lock')), 'the next build can start');
});
