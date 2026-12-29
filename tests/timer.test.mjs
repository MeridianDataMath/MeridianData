// The site's timer (cron/worker.js) against a stand-in GitHub and ntfy: it starts the deploy, switches the workflow on again
// only after GitHub's own 60-day rule, never after somebody switched it off, and tells a refusal, and a token that ends soon,
// without flooding. No network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { github } from '../scripts/check-sources.mjs';

const cron = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../cron'), read = (f) => fs.readFileSync(path.join(cron, f), 'utf8');
const { default: worker } = await import('data:text/javascript;charset=utf-8,' + encodeURIComponent(read('worker.js')));   // (a .js file outside a "type": "module" package)
const TITLE = 'MeridianDataHub: the timer cannot start the deploy', ENV = { DISPATCH_TOKEN: 'secret-token' };

/** One run of the Worker. dispatch: GitHub's answers to each start, in order (0: no answer); state: the workflow's; topic:
 *  what ntfy holds of the topic (a string), or the status it answers with; ends: when the token does, in GitHub's header
 *  → { calls, log, pushed, waited } */
const run = async ({ dispatch = [200], state = 'active', topic = '', env = ENV, at = Date.UTC(2026, 11, 24, 13, 14), ends } = {}) => {
  const calls = [], log = [], pushed = [], waited = [], real = { fetch: globalThis.fetch, setTimeout: globalThis.setTimeout, log: console.log }; let n = 0;
  globalThis.fetch = async (url, opts = {}) => {
    const u = new URL(url), method = opts.method || 'GET'; assert.ok(opts.signal, 'a time limit on ' + url);
    if (u.host === 'ntfy.sh') {
      if (method === 'POST') { pushed.push({ to: u.pathname, title: opts.headers.Title, text: opts.body }); return new Response('{}'); }
      calls.push('ntfy ' + u.pathname + u.search); return typeof topic === 'number' ? new Response('', { status: topic }) : new Response(topic);
    }
    assert.equal(opts.headers['x-github-api-version'], github('')['x-github-api-version'], 'the version the health job asks with'); const headers = ends ? { 'github-authentication-token-expiration': ends } : {};
    const what = u.pathname.replace('/repos/MeridianDataMath/MeridianData/actions/workflows/pages.yml', ''); calls.push(method + ' ' + (what || 'workflow'));
    if (what === '/dispatches') { const s = dispatch[Math.min(n++, dispatch.length - 1)]; if (!s) throw new TypeError('network'); return s === 204 ? new Response(null, { status: 204, headers }) : new Response(s === 200 ? '{"workflow_run_id":1}' : '{"message":"GitHub\'s words"}', { status: s, headers }); }
    if (what === '/enable') return new Response(null, { status: 204 });
    return state === null ? new Response('{"message":"Bad credentials"}', { status: 401 }) : new Response(JSON.stringify({ id: 1, path: '.github/workflows/pages.yml', state }));
  };
  globalThis.setTimeout = (f, ms) => { waited.push(ms); return real.setTimeout(f, 0); }; console.log = (s) => log.push(s);
  try { await worker.scheduled({ scheduledTime: at }, env); } finally { globalThis.fetch = real.fetch; globalThis.setTimeout = real.setTimeout; console.log = real.log; }
  return { calls, log: log.join('\n'), pushed, waited };
};
const withTopic = Object.assign({ NTFY_TOPIC: 'a-secret/topic' }, ENV);

test('the timer starts the deploy and asks nothing else', async () => {
  const r = await run({ env: withTopic }); assert.deepEqual(r.calls, ['POST /dispatches']); assert.equal(r.log, 'deploy started'); assert.deepEqual(r.pushed, []);
  assert.equal((await run({ dispatch: [204] })).log, 'deploy started', 'GitHub answered 204 until its version of March 2026');
});

test('a workflow GitHub switched off after 60 days without a commit is switched on again; one switched off by hand stays off', async () => {
  const idle = await run({ dispatch: [422, 204], state: 'disabled_inactivity', env: withTopic });
  assert.deepEqual(idle.calls, ['POST /dispatches', 'GET workflow', 'PUT /enable', 'POST /dispatches']); assert.match(idle.log, /switched on again: HTTP 204\ndeploy started$/); assert.deepEqual(idle.pushed, []);
  for (const state of ['disabled_manually', 'disabled_fork']) {
    const r = await run({ dispatch: [422, 204], state }); assert.deepEqual(r.calls, ['POST /dispatches', 'GET workflow'], state); assert.match(r.log, new RegExp(`no deploy: the workflow is switched off on GitHub \\(${state}\\) and stays off`));
  }
  assert.match((await run({ dispatch: [422], state: 'disabled_manually', env: withTopic })).pushed[0].text, /^The deploy workflow is switched off on GitHub \(disabled_manually\) and stays off until/);
});

test('a refusal is told in the log, and pushed only when the Worker has a topic, without what GitHub said', async () => {
  const quiet = await run({ dispatch: [401], state: null }); assert.deepEqual(quiet.calls, ['POST /dispatches', 'GET workflow'], 'nothing switched on, ntfy not asked'); assert.match(quiet.log, /^dispatch refused: HTTP 401 \{"message":"GitHub's words"\}$/); assert.deepEqual(quiet.pushed, []);
  const told = await run({ dispatch: [401], state: null, env: withTopic }); assert.equal(told.pushed.length, 1);
  assert.deepEqual(told.pushed[0], { to: '/a-secret%2Ftopic', title: TITLE, text: 'GitHub refused to start the deploy: HTTP 401 (the token has expired or was revoked). The site keeps the data it has until this is put right.' });
  assert.ok(!/secret-token|GitHub's words/.test(JSON.stringify(told.pushed)) && !told.log.includes('secret'), 'neither the token nor the topic is written anywhere');
  const none = await run({ env: { NTFY_TOPIC: 't' } }); assert.match(none.log, /^no DISPATCH_TOKEN/); assert.match(none.pushed[0].text, /has no GitHub token/); assert.equal((await run({ env: {} })).pushed.length, 0);
});

test('a hiccup at GitHub is asked again after ten seconds; nothing is pushed for it', async () => {
  for (const first of [502, 0]) { const r = await run({ dispatch: [first, 204], env: withTopic }); assert.deepEqual(r.calls, ['POST /dispatches', 'POST /dispatches']); assert.deepEqual(r.waited, [10000]); assert.equal(r.log, 'deploy started'); assert.deepEqual(r.pushed, []); }
  const gone = await run({ dispatch: [0], env: withTopic }); assert.match(gone.log, /dispatch refused: no answer/); assert.match(gone.pushed[0].text, /^GitHub did not answer\./);
});

test('the brake: one message while one of the last eleven hours is still in the topic', async () => {
  const at = Date.UTC(2026, 11, 24, 13, 44), said = (title) => JSON.stringify({ id: 'x', time: 1, event: 'message', topic: 't', title, message: 'm' }) + '\n', on = (o) => run(Object.assign({ dispatch: [401], state: null, env: withTopic, at }, o));
  const first = await on(); assert.equal(first.pushed.length, 1); assert.ok(first.calls.includes(`ntfy /a-secret%2Ftopic/json?poll=1&since=${at / 1000 - 11 * 3600}`), first.calls.join());
  assert.equal((await on({ topic: said('MeridianDataHub: the site needs a look') + said(TITLE) })).pushed.length, 0, 'told already');
  assert.equal((await on({ topic: said('MeridianDataHub: the site needs a look') })).pushed.length, 1, 'another alarm of the site\'s is not this one');
  // the topic cannot be read: four runs a day push, not all 48
  let n = 0; for (let i = 0; i < 48; i++) n += (await on({ topic: 429, at: Date.UTC(2026, 11, 24, 0, 14) + i * 1800000 })).pushed.length; assert.equal(n, 4);
});

test('a token that ends soon is told 14 and 7 days before and daily from the third, once a day, while it still works', async () => {
  const on = (left, o) => run(Object.assign({ ends: '2027-01-15 09:30:00 UTC', env: withTopic, at: Date.UTC(2027, 0, 15 - left, 12, 14) }, o)), told = [];
  for (let left = 20; left >= 0; left--) if ((await on(left)).pushed.length) told.push(left); assert.deepEqual(told, [14, 7, 3, 2, 1, 0]);
  const r = await on(3); assert.deepEqual(r.calls, ['POST /dispatches']); assert.match(r.log, /^deploy started\nthe GitHub token ends on 2027-01-15, 3 days from now\n/); assert.equal(r.pushed[0].title, 'MeridianDataHub: the timer\'s GitHub token ends soon');
  assert.match(r.pushed[0].text, /ends on 2027-01-15, in 3 days\. After that .* DISPATCH_TOKEN, type Secret \(not Text\)\.$/); assert.match((await on(1)).pushed[0].text, /in 1 day\. /); assert.match((await on(0)).pushed[0].text, /ends on 2027-01-15, today\. /); assert.ok(!r.pushed[0].text.includes('secret'));
  let n = 0; for (let i = 0; i < 48; i++) n += (await on(3, { at: Date.UTC(2027, 0, 12, 0, 14) + i * 1800000 })).pushed.length; assert.equal(n, 1, 'one message that day, not 48');
  assert.equal((await on(3, { ends: '2027-01-15 02:30:00 -0700' })).pushed.length, 1, 'the other form GitHub gives the time in');
  for (const ends of [undefined, 'never']) { const none = await on(3, { ends }); assert.equal(none.log, 'deploy started'); assert.deepEqual(none.pushed, []); }
  const quiet = await on(3, { env: ENV }); assert.match(quiet.log, /the GitHub token ends on 2027-01-15/); assert.deepEqual(quiet.pushed, [], 'no topic: in the log');
  const over = await on(0, { dispatch: [401], state: null }); assert.deepEqual(over.pushed.map((p) => p.title), [TITLE], 'refused, it is that message');
});

test('the Worker\'s logs are kept, and nothing can call it from outside', () => {
  const conf = JSON.parse(read('wrangler.jsonc').replace(/^\s*\/\/.*$/gm, '')); assert.equal(conf.keep_vars, true, 'a new version of the timer leaves its settings in the dashboard alone'); assert.equal(conf.name, 'meridiandatahub-cron', 'under the site\'s name it would take the site\'s place');
  assert.deepEqual(conf.observability, { enabled: true }); assert.deepEqual(conf.triggers, { crons: ['14,44 * * * *'] });
  assert.equal(conf.workers_dev, false); assert.equal(conf.preview_urls, false); assert.equal(conf.route, undefined); assert.equal(conf.routes, undefined);
});
