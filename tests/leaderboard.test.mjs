// The Leaderboard's read of the published snapshot (data/leaderboard.json): a file that failed to load is not a missing
// one. Only for a missing one does the page offer to build the leaderboard in the visitor's browser (thousands of requests,
// at the press of a button: pages.test.mjs); a failed read is kept in P._remoteErr and offered as a Retry.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { load, root } from './_load.mjs';

globalThis.document = undefined;
const MD = load(['js/util.js', 'js/api.js', 'js/analytics.js', 'js/router.js', 'js/pages/leaderboard.js']);
const P = MD.router.pages.leaderboard;

const res = (status, body, type = 'application/json') => ({
  ok: status >= 200 && status < 300, status,
  headers: { get: (k) => (String(k).toLowerCase() === 'content-type' ? type : null) },
  json: async () => { if (body instanceof Error) throw body; return body; },
});
const read = (f) => { globalThis.fetch = f; return P.loadRemote(true); };
const fresh = () => { P._remote = undefined; P._remoteAt = 0; P._remoteErr = null; P._mem = undefined; };

test('absent: a 404, or the site page the host serves in its place', async () => {
  fresh();
  assert.equal(await read(async () => res(404, null)), null);
  assert.equal(P._remoteErr, null);
  fresh();
  assert.equal(await read(async () => res(200, null, 'text/html; charset=utf-8')), null);
  assert.equal(P._remoteErr, null);
});

test('a failed read is not absent: no answer, a 5xx, a cut-off body', async () => {
  const fails = [
    async () => { throw new TypeError('Failed to fetch'); },
    async () => res(503, null),
    async () => res(200, new SyntaxError('Unexpected end of JSON input')),
  ];
  for (const f of fails) {
    fresh();
    assert.equal(await read(f), null);
    assert.ok(P._remoteErr instanceof Error, 'the failure is kept for the Retry');
    assert.match(P._remoteErr.message, /published leaderboard/);
  }
});

test('a failed re-read keeps the snapshot read before; a good one clears the failure', async () => {
  fresh();
  await read(async () => res(200, { builtAt: 1000, rows: [{ sid: 'a', account: '0x' + '1'.repeat(40) }] }));
  assert.equal(P._remote.builtAt, 1000);
  assert.equal(P._remoteErr, null);
  await read(async () => res(502, null));
  assert.equal(P._remote.builtAt, 1000, 'the last snapshot stays in use');
  assert.ok(P._remoteErr);
  await read(async () => res(200, { builtAt: 2000, rows: [] }));
  assert.equal(P._remote.builtAt, 2000);
  assert.equal(P._remoteErr, null);
});

// ---- the light file (scripts/build-pages.mjs): the same rows without what the cards and the copy scores are made of
const LITE = 'data/leaderboard-lite.json', WHOLE = 'data/leaderboard.json', snap = (builtAt, more) => ({ builtAt, rows: [{ sid: 'a', account: '0x' + '1'.repeat(40), ...more }] }), copy = { n: 5 };
/** A site with these files (a function answers itself); → the list of what is asked of it */
const site = (files) => { const asked = []; globalThis.fetch = async (u, o) => { asked.push(u); assert.equal(o.cache, 'no-cache'); const a = files[u]; return typeof a === 'function' ? a() : a ? res(200, structuredClone(a)) : res(404, null); }; return asked; };

test('a page that ranks the accounts or looks one up says so and loads the light file; whoever does not gets the whole one, also right after', async () => {
  fresh(); const asked = site({ [LITE]: snap(1000), [WHOLE]: snap(1000, { copy }) });
  assert.equal((await P.loadRemote(false, true)).rows[0].sid, 'a'); await P.loadRemote(false, true); assert.deepEqual(asked, [LITE], 'once a minute');
  assert.equal(P.cache(true).rows.length, 1); assert.equal(P.cache(), null, 'nobody takes the light one for the whole: every account would be "not copyable"');
  assert.equal((await P.loadRemote()).rows[0].copy.n, 5); assert.deepEqual(asked, [LITE, WHOLE]);
  // the whole one has all that the light one has: once here, it serves both and is the one read again
  assert.equal(P.cache(true).rows[0].copy.n, 5); await P.loadRemote(false, true); assert.equal(asked.length, 2); await P.loadRemote(true, true); assert.deepEqual(asked, [LITE, WHOLE, WHOLE]);
});

test('without a light file (a deploy that made none, a site run locally) every page loads the whole one', async () => {
  for (const none of [undefined, () => res(200, null, 'text/html')]) {
    fresh(); const asked = site({ [LITE]: none, [WHOLE]: snap(1000, { copy }) });
    assert.equal((await P.loadRemote(false, true)).builtAt, 1000); assert.equal(P._remoteErr, null); await P.loadRemote(true, true); assert.deepEqual(asked, [LITE, WHOLE, WHOLE], 'and does not ask for it again');
  }
  fresh(); const asked = site({}); assert.equal(await P.loadRemote(false, true), null); assert.equal(P._remoteErr, null, 'neither: none is published'); await P.loadRemote(false, true); await P.loadRemote(); assert.deepEqual(asked, [LITE, WHOLE]);
});

test('a light file that does not come is a failure like the whole one\'s, and no reason to load more', async () => {
  for (const bad of [() => { throw new TypeError('Failed to fetch'); }, () => res(503, null), () => res(200, new SyntaxError('cut off'))]) {
    fresh(); const asked = site({ [LITE]: bad, [WHOLE]: snap(1000, { copy }) }); assert.equal(await P.loadRemote(false, true), null); assert.match(P._remoteErr.message, /published leaderboard/); assert.deepEqual(asked, [LITE]);
  }
});

test('the whole file does not come while the light one is here: its pages say so, the others go on', async () => {
  fresh(); site({ [LITE]: snap(1000), [WHOLE]: () => res(503, null) }); await P.loadRemote(false, true);
  assert.equal(await P.loadRemote(), null); assert.match(P._remoteErr.message, /503/); assert.equal(P.cache(), null); assert.equal(P.cache(true).builtAt, 1000);
  // a leaderboard built in this browser is no light one: the pages that need more than ranks take it when nothing else is there
  P._mem = snap(500); assert.equal(P.cache().builtAt, 500); assert.equal(P.cache(true).builtAt, 1000);
});

test('a light file that arrives after the whole one, on its way since the page before, does not take its place', async () => {
  fresh(); let come; site({ [LITE]: () => new Promise((r) => { come = () => r(res(200, snap(1000))); }), [WHOLE]: snap(1000, { copy }) });
  const light = P.loadRemote(false, true); await P.loadRemote(); come(); assert.equal((await light).rows[0].copy.n, 5); assert.equal((await P.loadRemote()).rows[0].copy.n, 5);
});

test('index.html asks for the light file on /leaderboard before the scripts run, and the page takes that answer, once', async () => {
  const early = [...fs.readFileSync(path.join(root, 'index.html'), 'utf8').matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).find((s) => s.includes('asked'));
  /** /leaderboard is opened: the early request answered so; → what is asked for after it */
  const open = (answer) => { fresh(); const got = [], ctx = { location: { pathname: '/leaderboard', hash: '', protocol: 'https:' }, document: { addEventListener() {} }, fetch: (u, o) => { got.push([u, o.cache]); return answer(); } }; ctx.window = ctx; vm.runInNewContext(early, ctx); assert.deepEqual(got, [[LITE, 'no-cache']]); MD.asked = ctx.MD.asked; return site({ [LITE]: snap(2000), [WHOLE]: snap(2000, { copy }) }); };
  let asked = open(async () => res(200, snap(1000))); assert.equal((await P.loadRemote(false, true)).builtAt, 1000); assert.deepEqual(asked, []); assert.equal((await P.loadRemote(true, true)).builtAt, 2000, 'read again: a request of its own'); assert.deepEqual(asked, [LITE]);
  asked = open(async () => { throw new TypeError('Failed to fetch'); }); assert.equal((await P.loadRemote(false, true)).builtAt, 2000, 'it did not come through: asked for again'); assert.deepEqual(asked, [LITE]);
  asked = open(async () => res(404, null)); assert.equal((await P.loadRemote(false, true)).rows[0].copy.n, 5); assert.deepEqual(asked, [WHOLE], 'there is none: the whole one, without asking twice');
});
