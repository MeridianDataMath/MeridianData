// The health job after the deploy (scripts/deploy-health.mjs) against a stand-in site: what counts as a problem, when it is
// told (first seen, after six hours, then daily; the runs between stay green) and what the next run is told by. No network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { root } from './_load.mjs';
import { A1, A2, POLICY, app, json as reply, stream, world } from './_sources.mjs';
import { judge, main, leaderboardProblem, SNAPSHOT_MAX, TIMER_MAX, LB_MAX } from '../scripts/deploy-health.mjs';

const H = 3600000, M = 60000, NOW = Date.UTC(2026, 11, 24, 12, 14);
const answer = (status, type, body, more = {}) => ({ ok: status < 400, status, headers: { get: (k) => (k === 'content-type' ? type : more[k] || null) }, json: async () => JSON.parse(typeof body === 'string' ? body : JSON.stringify(body)), text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) });
const json = (o) => answer(200, 'application/json', o), PAGE = '<!doctype html><base href="/"><meta name="md-build" content="abc123def456"><title>The site</title><script defer src="js/app.0123456789.js"></script>';
const LB = PAGE.replace('The site', 'Leaderboard · The site');
/** data/fx/index.json as built at `t`, a source's last day replaced by `over` (null: the source left out) */
const fx = (t, over = {}) => json({ v: 1, files: Object.fromEntries(['ecb', 'nbp', 'boc', 'usde'].filter((id) => over[id] !== null).map((id) => [id, { file: id + '.json', to: over[id] || new Date(t - 24 * H).toISOString().slice(0, 10) }])) });
/** A site in good order at `t`, `over` replacing an address: a function of how often it was asked, or an answer */
const goodSite = (over = {}, t = NOW) => Object.assign({
  '/': answer(200, 'text/html; charset=utf-8', PAGE, { 'content-security-policy': POLICY }), '/js/app.0123456789.js': answer(200, 'text/javascript', 'MD'), '/leaderboard': answer(200, 'text/html; charset=utf-8', LB), '/no-such-page': answer(404, 'text/html; charset=utf-8', PAGE),
  '/data/predict-status.json': json({ builtAt: t - 9 * M, health: { complete: true, failed: [] } }),
  '/data/home.json': json({ builtAt: t - 4 * M, lb: { builtAt: t - 5 * M, cov: { rows: 500, carried: 0 }, books: [{ account: A1, sid: 's1' }], top: [{ account: A2, sid: 's2' }] } }),
  '/data/leaderboard.json': json({ rows: [] }), '/data/predict.json': json({ agg: {} }), '/data/fx/index.json': fx(t),
  timer: json({ workflow_runs: [{ created_at: new Date(t - 3 * M).toISOString() }] }),
}, over);
/** One run of the script: → { code, log, pushed, asked, state }. others: what the services the site reads from answer
 *  otherwise (_sources.mjs); given, the run is one of GitHub's health job, which asks them (heard: whom it asked) */
const run = async (site, { args = ['--deploy', 'success', '--build', 'abc123def456'], env = {}, state, now = NOW, edge = 0, others, break: broken } = {}) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'md-health-')), file = path.join(dir, 'health.json'), log = [], pushed = [], asked = {}, w = others && world(now, others); let github; test.after(() => { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } catch (_) {} });
  if (state !== undefined) fs.writeFileSync(file, typeof state === 'string' ? state : JSON.stringify(state));
  const fetchImpl = async (url, opts = {}) => {
    const u = new URL(url); if (opts.method === 'POST' && u.host === 'ntfy.sh') { pushed.push({ url, title: opts.headers.Title, text: opts.body }); return site.ntfy || answer(200, 'application/json', '{}'); }
    if (w && u.host !== 'meridian.thedatahub.xyz' && !u.pathname.endsWith('/runs')) return w.fetchImpl(url, opts);
    const at = u.host === 'api.github.com' ? 'timer' : u.pathname; if (at === 'timer') github = opts.headers; asked[at] = (asked[at] || 0) + 1;
    const a = site[at]; return typeof a === 'function' ? a(asked[at]) : a || answer(200, 'text/html', PAGE);   // the host answers an unknown address with the page
  };
  const code = await main(['--state', file].concat(args), { env: Object.assign({ GH_TOKEN: 't', GITHUB_REPOSITORY: 'o/r', NTFY_TOPIC: 'topic' }, w && { GITHUB_JOB: 'health' }, env), fetchImpl, pause: 0, edge, now, log: (s) => { if (broken && broken.test(s)) throw new Error('unheard of'); log.push(s); }, others: { pace: 0, WebSocketImpl: stream() } });
  return { code, log: log.join('\n'), pushed, asked, github, heard: w && w.asked, state: fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null };
};
const down = () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } }); };

test('a problem is told when first seen, after six hours, then once a day; the runs between only log it', () => {
  let state = null; const told = [], start = Date.UTC(2026, 11, 24, 7, 14);
  // a run every half hour for three days, each a few minutes early or late, as GitHub starts them
  for (let i = 0; i < 144; i++) {
    const t = start + i * 30 * M + ((i * 7) % 11 - 5) * M, r = judge(state, { age: 'the snapshot is old' }, t); state = JSON.parse(JSON.stringify(r.state));
    assert.equal(r.alarm.length + r.quiet.length, 1, 'said one way or the other on every run'); if (r.alarm.length) told.push(i / 2);
  }
  assert.deepEqual(told, [0, 6, 30, 54], 'hours after it was first seen');
  // over: said once, and forgotten; the same problem later is a new one
  const over = judge(state, { age: null }, start + 73 * H); assert.equal(over.over.length, 1); assert.match(over.over[0], /the age of the Predict snapshot \(after 7\d\.\d h\)/); assert.deepEqual(over.state.open, {});
  assert.deepEqual(judge(over.state, { age: null }, start + 74 * H).over, []); assert.equal(judge(over.state, { age: 'old again' }, start + 75 * H).alarm.length, 1);
});

test('a problem that comes and goes is told at most every six hours, and its end only when its start was told', () => {
  let state = null; const said = [];
  for (let i = 0; i < 96; i++) {   // two days, one bad run in four: it was 24 alarms and as many "fine again"
    const r = judge(state, { home: i % 4 === 1 ? 'no answer' : null }, NOW + i * 30 * M); state = JSON.parse(JSON.stringify(r.state));
    if (r.alarm.length) said.push('!' + i / 2); if (r.over.length) said.push('ok' + i / 2);
  }
  assert.deepEqual(said, ['!0.5', 'ok1', '!6.5', 'ok7', '!12.5', 'ok13', '!18.5', 'ok19', '!24.5', 'ok25', '!30.5', 'ok31', '!36.5', 'ok37', '!42.5', 'ok43']);
  // back soon after and then staying: told once six hours have passed since it was last told, then daily
  let r = judge(judge(judge(null, { home: 'x' }, NOW).state, { home: null }, NOW + H).state, { home: 'x' }, NOW + 2 * H); assert.deepEqual([r.alarm.length, r.quiet.length], [0, 1]);
  r = judge(r.state, { home: 'x' }, NOW + 5 * H); assert.equal(r.alarm.length, 0); r = judge(r.state, { home: 'x' }, NOW + 6 * H); assert.match(r.alarm[0], /first seen 4\.0 h ago/);
  assert.equal(judge(r.state, { home: 'x' }, NOW + 20 * H).alarm.length, 0); assert.equal(judge(r.state, { home: null }, NOW + 20 * H).over.length, 1);
  // told twice, over, and back: six hours after it was last told as well, not a day, as "fine again" was the last word; then daily
  r = judge(judge(judge(judge(null, { home: 'x' }, NOW).state, { home: 'x' }, NOW + 6 * H).state, { home: null }, NOW + 7 * H).state, { home: 'x' }, NOW + 9 * H); assert.deepEqual([r.alarm.length, r.quiet.length], [0, 1]);
  r = judge(judge(r.state, { home: 'x' }, NOW + 11 * H).state, { home: 'x' }, NOW + 12 * H); assert.match(r.alarm[0], /first seen 3\.0 h ago/); assert.equal(judge(r.state, { home: 'x' }, NOW + 18 * H).alarm.length, 0); assert.equal(judge(r.state, { home: 'x' }, NOW + 36 * H).alarm.length, 1);
  // over, then not checked for a while: nothing of it is left after six hours
  r = judge(judge(null, { home: 'x' }, NOW).state, { home: null }, NOW + H); assert.ok(judge(r.state, {}, NOW + 2 * H).state.open.home); assert.deepEqual(judge(r.state, {}, NOW + 7 * H).state.open, {});
});

test('from the snapshot machine (--push): what ntfy did not take is sent again by the next run; --skip leaves checks out', async () => {
  const args = ['--push'], none = { GH_TOKEN: '', GITHUB_REPOSITORY: '' }, old = { '/data/predict-status.json': json({ builtAt: NOW - 5 * H }) };
  const no = await run(goodSite({ ...old, ntfy: answer(429, 'application/json', '{}') }), { args, env: none }); assert.equal(no.code, 1); assert.equal(no.pushed.length, 1); assert.equal(no.state, null, 'not counted as told');
  const yes = await run(goodSite(old), { args, env: none, state: no.state || {} }); assert.equal(yes.pushed.length, 1); assert.match(yes.pushed[0].text, /snapshot on the site is 5\.0 h old/);
  const next = await run(goodSite(old), { args, env: none, state: yes.state, now: NOW + 30 * M }); assert.deepEqual([next.code, next.pushed.length], [0, 0]);
  assert.equal(next.asked.timer, undefined, 'without a GitHub token the timer is not asked about'); assert.equal(next.asked['/'], undefined, 'nor is a deploy it knows nothing of');
  const skip = await run(goodSite(old), { args: ['--push', '--skip', 'age'], env: none }); assert.deepEqual([skip.code, skip.pushed.length], [0, 0]);
  const fine = await run(goodSite({ ntfy: answer(500, 'x', '') }), { args, env: none, state: yes.state, now: NOW + H }); assert.equal(fine.code, 1); assert.ok(fine.state.open.age, 'its end is told again too'); assert.equal((await run(goodSite(), { args, env: none, state: fine.state, now: NOW + 90 * M })).pushed[0].title, 'MeridianDataHub: fine again');
});

test('a second problem is told at once beside one already told; one that could not be checked stays as it was', () => {
  const first = judge(null, { age: 'old' }, NOW);
  const both = judge(first.state, { age: 'old', home: 'gone' }, NOW + 30 * M); assert.deepEqual(both.alarm, ['gone']); assert.match(both.quiet[0], /^old \(first seen 30 min ago\)$/);
  // the snapshot's age was not read this time: neither over nor told, and still counted from when it was first seen
  const blind = judge(both.state, { home: 'gone' }, NOW + 60 * M); assert.deepEqual(blind.over, []); assert.equal(blind.state.open.age.since, NOW);
  assert.equal(judge(blind.state, { age: 'old', home: null }, NOW + 6 * H).alarm.length, 1, 'six hours after it was first told');
});

test('without a readable state every problem counts as new', () => {
  for (const prev of [null, undefined, 'x', [], { v: 2, open: { age: { since: 1, said: 1, n: 1 } } }, { v: 1 }, { v: 1, open: 'x' }, { v: 1, open: { age: null } }, { v: 1, open: { age: { since: 'x', said: 'y', n: 3 } } }, { v: 1, open: { age: { since: NOW + H, said: NOW + H, n: 5 } } }]) {
    const r = judge(prev, { age: 'old' }, NOW); assert.deepEqual(r.alarm, ['old'], JSON.stringify(prev)); assert.deepEqual(r.state.open.age, { since: NOW, said: NOW, n: 1 });
  }
});

test('a part of the Predict build is told once it has failed for six hours, and not when it recovers before', () => {
  let r = judge(null, { 'part claims': 'claims fails' }, NOW); assert.deepEqual(r.alarm, []); assert.equal(r.quiet.length, 1);
  assert.deepEqual(judge(r.state, { 'part claims': null }, NOW + 2 * H).over, [], 'never told, so nothing to take back');
  r = judge(r.state, { 'part claims': 'claims fails' }, NOW + 5.5 * H); assert.deepEqual(r.alarm, []);
  r = judge(r.state, { 'part claims': 'claims fails' }, NOW + 6 * H); assert.equal(r.alarm.length, 1);
  assert.match(judge(r.state, { 'part claims': null }, NOW + 7 * H).over[0], /the Predict build's part claims/);
});

test('a site in good order: green, nothing pushed, each file asked once', async () => {
  const r = await run(goodSite()); assert.equal(r.code, 0, r.log); assert.deepEqual(r.pushed, []); assert.deepEqual(r.state, { v: 1, open: {} });
  assert.match(r.log, /the deploy is live: build abc123def456/); assert.equal(r.asked['/data/predict-status.json'], 1); assert.ok(!/::(error|warning)::/.test(r.log), r.log);
});

test('a site that is down, answers with errors or with its page for every file fails the run', async () => {
  const all = (a) => { const s = goodSite(); for (const k of Object.keys(s)) if (k !== 'timer') s[k] = a; return s; };
  const off = await run(all(down)); assert.equal(off.code, 1); assert.match(off.log, /::error::the live predict-status\.json was not read \(no answer, ECONNREFUSED\)/); assert.equal(off.asked['/data/home.json'], 3, 'after three tries');
  const err = await run(all(answer(500, 'text/plain', 'oops'))); assert.equal(err.code, 1); assert.match(err.log, /::error::the live home\.json was not read \(HTTP 500\)/);
  const page = await run(all(answer(200, 'text/html', PAGE))); assert.equal(page.code, 1); assert.match(page.log, /::error::the live predict-status\.json was not read \(text\/html came back instead of json\)/);
  assert.equal(page.pushed.length, 1, 'one message for all of it'); assert.equal(page.pushed[0].url, 'https://ntfy.sh/topic'); assert.match(page.pushed[0].text, /predict-status\.json[^]*home\.json/);
  // the next run, half an hour on: the same, logged, green
  const next = await run(all(down), { state: off.state, now: NOW + 30 * M }); assert.equal(next.code, 0, next.log); assert.match(next.log, /::warning::no alarm this time: .*first seen 30 min ago/); assert.deepEqual(next.pushed, []);
  // back again: one message, once
  const back = await run(goodSite(), { state: next.state }); assert.equal(back.code, 0); assert.equal(back.pushed.length, 1); assert.equal(back.pushed[0].title, 'MeridianDataHub: fine again');
  assert.deepEqual((await run(goodSite(), { state: back.state })).pushed, []);
  assert.equal((await run(all(down), { env: { NTFY_TOPIC: '' } })).pushed.length, 0, 'without a topic nothing is pushed');
});

test('a hiccup on the way is no problem: the file is asked again', async () => {
  const r = await run(goodSite({ '/data/predict-status.json': (n) => (n < 3 ? down() : json({ builtAt: NOW - M, health: { complete: true, failed: [] } })) }));
  assert.equal(r.code, 0, r.log); assert.equal(r.asked['/data/predict-status.json'], 3);
});

test('data without a time, from the future, too old, or a home.json without its leaderboard are problems', async () => {
  const bad = async (over, want) => { const r = await run(goodSite(over)); assert.equal(r.code, 1, want + '\n' + r.log); assert.match(r.log, want); };
  await bad({ '/data/predict-status.json': json({ predictions: 5 }) }, /::error::the live predict-status\.json gives no build time/);
  await bad({ '/data/predict-status.json': json({ builtAt: Date.UTC(2031, 0, 1) }) }, /::error::the live predict-status\.json says it was built .* from now/);
  await bad({ '/data/predict-status.json': json({ builtAt: NOW - SNAPSHOT_MAX - 5 * M }) }, /::error::the Predict snapshot on the site is 2\.1 h old: the snapshot machine has stopped publishing/);
  // (the snapshot machine knows of no deploy, and may be the one that works)
  assert.match((await run(goodSite({ '/data/predict-status.json': json({ builtAt: NOW - SNAPSHOT_MAX - 5 * M }) }), { args: [] })).log, /2\.1 h old: the site's updates on GitHub no longer take the newest one \(the last run there says why, unless none has started since\), or the snapshot machine has stopped publishing/);
  await bad({ '/data/home.json': json({ builtAt: NOW, predict: {} }) }, /::error::the live home\.json sums up no leaderboard/);
  await bad({ '/data/home.json': json({ lb: { builtAt: NOW - LB_MAX - M, cov: { rows: 5, carried: 0 } } }) }, /::error::the perps leaderboard on the site is 2\.0 h old/);
  await bad({ '/data/home.json': json({ lb: { builtAt: NOW + 3 * H, cov: { rows: 5, carried: 0 } } }) }, /::error::the perps leaderboard on the site says it was built 3\.0 h from now/);
  await bad({ timer: json({ workflow_runs: [{ created_at: new Date(NOW - TIMER_MAX - M).toISOString() }] }) }, /::error::the Cloudflare timer \(cron\/\) has not dispatched a deploy for 76 min/);
  assert.equal((await run(goodSite({ '/data/predict-status.json': json({ builtAt: NOW + 8 * M }) }))).code, 0, 'a clock a few minutes ahead is fine');
  // GitHub's list of runs not read: no word about the timer, one way or the other
  const blind = await run(goodSite({ timer: answer(502, 'text/html', '') }), { state: { v: 1, open: { timer: { since: NOW - H, said: NOW - H, n: 1 } } } });
  assert.equal(blind.code, 0, blind.log); assert.equal(blind.state.open.timer.since, NOW - H); assert.deepEqual(blind.pushed, []);
});

test('after a deploy that succeeded the live site is the one deployed, with a minute for the edge', async () => {
  const old = answer(200, 'text/html', PAGE.replace('abc123def456', '000000000000'));
  const late = await run(goodSite({ '/': (n) => (n < 4 ? old : answer(200, 'text/html', PAGE)) }), { edge: 60000 }); assert.equal(late.code, 0, late.log); assert.equal(late.asked['/'], 4);
  const stuck = await run(goodSite({ '/': old })); assert.equal(stuck.code, 1); assert.match(stuck.log, /::error::the site is not as this run deployed it: index\.html carries build 000000000000, not this run's abc123def456/);
  const js = await run(goodSite({ '/js/app.0123456789.js': answer(200, 'text/html', PAGE), '/data/predict.json': answer(200, 'application/json', '{"x') }));
  assert.match(js.log, /::error::the site is not as this run deployed it: js\/app\.0123456789\.js: text\/html came back instead of javascript; data\/predict\.json: /);
  // a deploy that failed leaves the last version live: that is not compared, and the snapshot's age says the deploys may be at fault
  const failed = await run(goodSite({ '/': old, '/data/predict-status.json': json({ builtAt: NOW - 3 * H }) }), { args: ['--deploy', 'failure', '--build', ''] });
  assert.equal(failed.asked['/'], undefined); assert.match(failed.log, /::error::the Predict snapshot on the site is 3\.0 h old, and this run's deploy did not succeed \(failure\)/);
  // an older version's scripts (DEPLOY_REF) pass no build id: the files are still checked
  const noId = await run(goodSite({ '/': answer(200, 'text/html', PAGE.replace('abc123def456', '000000000000').replace('<base href="/">', '')) }), { args: ['--deploy', 'success', '--build', ''] }); assert.equal(noId.code, 0, noId.log); assert.equal(noId.asked['/js/app.0123456789.js'], 1);
});

test('after a deploy the light leaderboard answers as JSON, where the page asks for one: without it the Leaderboard is only slower, and nobody would say so', async () => {
  const LITE = '/data/leaderboard-lite.json', on = (a) => goodSite({ '/': answer(200, 'text/html', PAGE + "<script>fetch('data/leaderboard-lite.json')</script>"), [LITE]: a });
  const good = await run(on(json({ rows: [] }))); assert.equal(good.code, 0, good.log); assert.equal(good.asked[LITE], 1);
  for (const [a, why] of [[answer(404, 'text/html', PAGE), 'HTTP 404'], [answer(200, 'text/html', PAGE), 'text/html came back instead of json'], [answer(200, 'application/json', '{"x'), '']]) { const r = await run(on(a)); assert.equal(r.code, 1); assert.ok(r.log.includes('not as this run deployed it: data/leaderboard-lite.json: ' + why), r.log); }
  const before = await run(goodSite()); assert.equal(before.code, 0, before.log); assert.equal(before.asked[LITE], undefined, 'a version from before it (DEPLOY_REF) names none');
});

test('after a deploy a page answers at its own address and a wrong address is a 404; a version from before such pages is not asked', async () => {
  const wrong = async (over, want) => { const r = await run(goodSite(over)); assert.equal(r.code, 1, r.log); assert.match(r.log, want); }, html = (s, t) => answer(s, 'text/html', t);
  await wrong({ '/leaderboard': html(200, PAGE) }, /not as this run deployed it: \/leaderboard is not the page this version has there/);   // the home page there, as before
  await wrong({ '/leaderboard': html(200, LB.replace('abc123def456', '000000000000')) }, /\/leaderboard is not the page this version has there/);
  await wrong({ '/leaderboard': html(404, PAGE) }, /not as this run deployed it: \/leaderboard: HTTP 404/);
  await wrong({ '/no-such-page': html(200, PAGE) }, /an address without a page is answered with a page, not with status 404/); await wrong({ '/no-such-page': html(500, '') }, /answered with HTTP 500, not with status 404/);
  // the edge has a page of the last version for some seconds more
  const late = await run(goodSite({ '/leaderboard': (n) => html(200, n < 3 ? PAGE : LB) }), { edge: 60000 }); assert.equal(late.code, 0, late.log); assert.equal(late.asked['/leaderboard'], 3);
  const before = await run(goodSite({ '/': html(200, PAGE.replace('<base href="/">', '')), '/no-such-page': html(200, PAGE) })); assert.equal(before.code, 0, before.log); assert.equal(before.asked['/leaderboard'], undefined); assert.equal(before.asked['/no-such-page'], undefined);
});

test('a refused snapshot is told once the next run says the same: one alarm with its reason, not a second one about its age', async () => {
  const site = goodSite({ '/data/predict-status.json': json({ builtAt: NOW - 5 * H, health: { complete: true, failed: [] } }) }), env = { SNAPSHOT_REFUSED: '3 of the 829 wallet files it names' };
  // in one run alone (GitHub in trouble for half a minute, or one build not whole) the last accepted one has gone out, and the next run takes the next one
  const once = await run(site, { env }); assert.equal(once.code, 0, once.log); assert.match(once.log, /::warning::no alarm this time: the deploy did not take the newest Predict snapshot/);
  const next = await run(goodSite({}, NOW + 30 * M), { state: once.state, now: NOW + 30 * M }); assert.equal(next.code, 0); assert.ok(!/did not take|taken again/.test(next.log), next.log); assert.equal(next.state.open.refused, undefined);
  const r = await run(site, { env, state: once.state, now: NOW + 30 * M }); assert.equal(r.code, 1);
  assert.equal(r.log.match(/::error::/g).length, 1, r.log); assert.match(r.log, /::error::the deploy did not take the newest Predict snapshot and published the last accepted one: 3 of the 829 wallet files/);
  const taken = await run(goodSite({}, NOW + 60 * M), { state: r.state, now: NOW + 60 * M }); assert.equal(taken.code, 0, taken.log); assert.match(taken.log, /fine again: the newest Predict snapshot, taken again \(after 60 min\)/);
  // refused, and then the deploy failed: nothing went out in its place, so the age of what is live is what counts
  const both = await run(site, { args: ['--deploy', 'failure', '--build', ''], env: { SNAPSHOT_REFUSED: 'x' } }); assert.equal(both.code, 1); assert.match(both.log, /::error::the Predict snapshot on the site is 5\.0 h old, and this run's deploy did not succeed/);
  // the health job alone, started again hours later: what the deploy had found then is not looked at, the live site is
  const env2 = { SNAPSHOT_REFUSED: 'x', PAGES_UNCHECKED: 'x', TESTS_FAILED: 'Tests' }, alone = ['--deploy', '', '--build', 'aaaaaaaaaaaa'], open = { v: 1, open: Object.fromEntries(['refused', 'pages', 'tests'].map((k) => [k, { since: NOW - H, said: 0, n: 0 }])) };
  const fresh = await run(goodSite(), { args: alone, env: env2, state: open }); assert.equal(fresh.code, 0, fresh.log); assert.ok(!/did not take|page check|a test fails|fine again/.test(fresh.log), fresh.log); assert.equal(fresh.asked['/'], undefined, 'nor is this run\'s build looked for');
  const aged = await run(site, { args: alone, env: env2 }); assert.equal(aged.code, 1); assert.match(aged.log, /::error::the Predict snapshot on the site is 5\.0 h old/);
  // text of the snapshot's own cannot start a line of its own (a line starting with "::" is a command to GitHub)
  const odd = await run(goodSite(), { env: { SNAPSHOT_REFUSED: 'x\n::set-output name=a::b' } }); assert.ok(!/^::set-output/m.test(odd.log), odd.log);
});

test('a site that went out without its page check, in this run and the one before, is told, once, and once when it is checked again', async () => {
  const env = { PAGES_UNCHECKED: 'no Chrome here' }, one = await run(goodSite(), { env }); assert.equal(one.code, 0, one.log); assert.match(one.log, /::warning::no alarm this time: the site went out without its whole page check/);
  const a = await run(goodSite(), { env, state: one.state, now: NOW + 30 * M }); assert.equal(a.code, 1); assert.match(a.log, /::error::the site went out without its whole page check \(no Chrome here, on GitHub's runner\)/);
  const b = await run(goodSite(), { env, state: a.state, now: NOW + 40 * M }); assert.equal(b.code, 0, b.log); const c = await run(goodSite(), { state: b.state, now: NOW + 60 * M }); assert.equal(c.code, 0); assert.match(c.log, /fine again: the check of every page before a deploy/);
  assert.equal((await run(goodSite(), { args: ['--deploy', 'failure', '--build', ''], env })).log.includes('page check'), false, 'nothing went out');
});

test('a test that fails on a version that had passed it is told once the next run has seen it too, with the step it is in: the data went out all the same', async () => {
  // one run alone: a slow machine of GitHub's (on 29 December 2026 one failed sound tests, and that was an alarm). The next one passes: nothing was wrong
  const env = { TESTS_FAILED: 'Tests' }, first = await run(goodSite(), { env }); assert.equal(first.code, 0, first.log); assert.match(first.log, /::warning::no alarm this time: a test fails that the live version had passed before/);
  const slow = await run(goodSite(), { state: first.state, now: NOW + 30 * M }); assert.equal(slow.code, 0); assert.ok(!/a test fails|fine again|the tests of the version/.test(slow.log), slow.log); assert.equal(slow.state.open.tests, undefined);
  // a run up to twenty minutes after the first is no second opinion, half an hour after it is (the timer may be some minutes early)
  for (const m of [8, 19]) assert.equal((await run(goodSite(), { env, state: first.state, now: NOW + m * M })).code, 0, m + ' min');
  const a = await run(goodSite(), { env, state: first.state, now: NOW + 25 * M }); assert.equal(a.code, 1); assert.match(a.log, /::error::a test fails that the live version had passed before \(which one: on this run's page at GitHub, under "A test failed"; where no such note stands, in the log of the deploy's step "Tests": by its name, or, if that step was cut off, in the file of the last test there or in the next one\): the data still go out\. Until that test is repaired, push or merge nothing else: a new version that fails it is not published and holds the data back too, until it is reverted\. If the test is about figures, those on the site may be wrong \(first seen 25 min ago\)/);
  const day = { v: 1, open: { tests: { since: NOW - 30 * H, said: NOW - 24 * H, n: 2 } } }; assert.equal((await run(goodSite(), { env, state: day })).code, 1, 'told once a day while it lasts');
  const b = await run(goodSite(), { env, state: a.state, now: NOW + 55 * M }); assert.equal(b.code, 0, b.log); const c = await run(goodSite({}, NOW + 85 * M), { state: b.state, now: NOW + 85 * M }); assert.equal(c.code, 0); assert.match(c.log, /fine again: the tests of the version that is live/);
  assert.ok(!/a test fails/.test((await run(goodSite(), { args: ['--deploy', 'failure', '--build', ''], env })).log), 'a new version that failed them stopped the deploy: that run says so itself');
});

test('parts of the Predict build: in the state from the first run on, told after six hours, gone when the list is', async () => {
  const failing = goodSite({ '/data/predict-status.json': json({ builtAt: NOW - 9 * M, health: { complete: true, failed: ['claims', 'odd\n::name'] } }) });
  const r = await run(failing); assert.equal(r.code, 0, r.log); assert.deepEqual(Object.keys(r.state.open), ['part claims', 'part oddname']);
  const later = await run(goodSite({ '/data/predict-status.json': json({ builtAt: NOW + 6 * H - 9 * M, health: { complete: true, failed: ['claims'] } }), '/data/home.json': json({ lb: { builtAt: NOW + 6 * H, cov: {} } }), timer: json({ workflow_runs: [{ created_at: new Date(NOW + 6 * H).toISOString() }] }) }), { state: r.state, now: NOW + 6 * H });
  assert.equal(later.code, 1); assert.match(later.log, /::error::the Predict build names "claims" as failed or carried over/); assert.deepEqual(Object.keys(later.state.open), ['part claims']);
});

test('a wallet whose PnL is not Meridian\'s own: told at once and by name, and not over because the next build compared others', async () => {
  const X = '0x' + 'ab'.repeat(20), Y = '0x' + 'cd'.repeat(20);
  const at = (now, health) => goodSite({ '/data/predict-status.json': json({ builtAt: now - 9 * M, health: Object.assign({ complete: true, failed: [] }, health) }), '/data/home.json': json({ lb: { builtAt: now, cov: {} } }), '/data/fx/index.json': fx(now), timer: json({ workflow_runs: [{ created_at: new Date(now).toISOString() }] }) });
  const off = (...list) => ({ failed: ['exchange check'], check: { at: 1, checked: 11, off: list } }), none = { check: { at: 1, checked: 11, off: [] } };
  let r = await run(at(NOW, off({ address: X, site: 1000.5, exchange: -3 }))); assert.equal(r.code, 1, r.log);
  assert.match(r.log, /::error::the PnL the site shows is not Meridian's own for 1 of the 11 wallets the last Predict build compared: 0xabab…abab 1000\.50 here, -3\.00 there/); assert.deepEqual(Object.keys(r.state.open), ['exchange'], 'one problem, not a failed part as well');
  // the builds after it compare other wallets: nothing found there takes nothing back, and one more within hours is the same problem
  const run2 = async (h, health) => { const now = NOW + h * H; r = await run(at(now, health), { state: r.state, now }); return r; };
  await run2(0.5, none); assert.equal(r.code, 0, r.log); assert.deepEqual(r.pushed, []); assert.deepEqual(Object.keys(r.state.open), ['exchange']);
  await run2(3, off({ address: Y, site: 1, exchange: 2 })); assert.equal(r.code, 0, r.log); assert.match(r.log, /::warning::no alarm this time: .*0xcdcd…cdcd/);
  await run2(100, off({ address: X, site: 1000.5, exchange: -3 })); assert.equal(r.code, 1, 'its turn again, days later'); assert.equal(r.pushed.length, 1);
  await run2(101, { failed: [] }); assert.deepEqual(Object.keys(r.state.open), ['exchange'], 'a build that made no comparison says nothing either way');
  await run2(100 + 7 * 24 - 1, none); assert.deepEqual(r.pushed, []);
  await run2(100 + 7 * 24, none); assert.equal(r.code, 0); assert.equal(r.pushed.length, 1); assert.match(r.pushed[0].text, /^fine again: |PnL.*Meridian's own, no difference found for a week/); assert.deepEqual(r.state.open, {});
  // what the file says cannot start a line of its own here either, nor stop the check
  const odd = await run(at(NOW, off({ address: '\n::set-output name=a::b', site: '\n::x', exchange: null }, null))); assert.equal(odd.code, 1); assert.ok(!/^::(set-output|x)/m.test(odd.log), odd.log);
});

test('a held-back version (DEPLOY_REF) is said on every run, without an alarm; a broken state file does not stop the check', async () => {
  const r = await run(goodSite(), { env: { DEPLOY_REF: 'a1b2c3d' }, state: '{"v":1,"op' }); assert.equal(r.code, 0); assert.match(r.log, /::warning::DEPLOY_REF is set: the site's code stays at a1b2c3d/); assert.deepEqual(r.state, { v: 1, open: {} });
});

test('the leaderboard on the site goes stale: its file not rebuilt, or most of its rows carried, for two hours', () => {
  const now = Date.UTC(2026, 9, 24, 20, 14);
  assert.equal(leaderboardProblem({ builtAt: now - H, cov: { rows: 380, carried: 2, oldest: now - 3 * H } }, now), null, 'a few rows carried: fine');
  const old = leaderboardProblem({ builtAt: now - 3 * H, cov: { rows: 380, carried: 0 } }, now);
  assert.match(old.what, /3\.0 h old: the perps build has failed on every run/); assert.equal(old.age, 3 * H);
  const carried = leaderboardProblem({ builtAt: now - 10 * 60000, cov: { rows: 380, carried: 300, oldest: now - LB_MAX - 60000 } }, now);
  assert.match(carried.what, /300 of the leaderboard's 380 rows are carried/);
  assert.equal(leaderboardProblem({ builtAt: now - 10 * 60000, cov: { rows: 380, carried: 300, oldest: now - H } }, now), null, 'carried, but not yet for two hours');
  // with fullAt (the last build mostly its own): its age, which only grows, not the oldest row's, which levels off
  const lev = leaderboardProblem({ builtAt: now - 10 * 60000, fullAt: now - 3 * H, cov: { rows: 380, carried: 300, oldest: now - H } }, now);
  assert.match(lev.what, /none of the builds since 3\.0 h ago built most of them/); assert.equal(lev.age, 3 * H);
  assert.equal(leaderboardProblem({ builtAt: now - 10 * 60000, fullAt: now - H, cov: { rows: 380, carried: 300, oldest: now - 5 * H } }, now), null, 'a build mostly its own an hour ago: fine');
  assert.equal(leaderboardProblem(null, now), null); assert.equal(leaderboardProblem({}, now), null);
});

test('the script the live page names is the one asked for: by its content now, by its plain name in a release from before (DEPLOY_REF)', async () => {
  const old = await run(goodSite({ '/': answer(200, 'text/html', PAGE.replace('app.0123456789.js', 'app.js?v=1')), '/js/app.js': answer(200, 'text/javascript', 'MD') }));
  assert.equal(old.code, 0, old.log); assert.equal(old.asked['/js/app.js'], 1); assert.equal(old.asked['/js/app.0123456789.js'], undefined);
  const none = await run(goodSite({ '/': answer(200, 'text/html', PAGE.replace(/<script.*/, '')) })); assert.equal(none.code, 1); assert.match(none.log, /index\.html names no js\/app/);
  const gone = await run(goodSite({ '/js/app.0123456789.js': answer(404, 'text/plain', 'Not found') })); assert.equal(gone.code, 1); assert.match(gone.log, /js\/app\.0123456789\.js: /);
});

test('rates that stopped, data that stopped under a new build time, a timer GitHub refuses to speak of: problems; what the next run can find out is not', async () => {
  const told = async (over, want) => { const r = await run(goodSite(over)); assert.equal(r.code, 1, want + '\n' + r.log); assert.match(r.log, want); assert.equal(r.log.match(/::error::/g).length, 1, r.log); }, fine = async (over) => { const r = await run(goodSite(over)); assert.equal(r.code, 0, r.log); return r.log; };
  const day = (n) => new Date(NOW - n * 24 * H).toISOString().slice(0, 10), status = (h) => ({ '/data/predict-status.json': json({ builtAt: NOW - 9 * M, dataAt: NOW - h * H }) }), home = (h, built = NOW - 5 * M) => ({ '/data/home.json': json({ builtAt: NOW - 4 * M, lb: { builtAt: built, dataAt: NOW - h * H }, levels: { builtAt: built, accounts: 95 } }) });
  await told({ '/data/fx/index.json': fx(NOW, { nbp: day(45) }) }, /::error::the Tax center has no new rates from the Polish central bank \(until 2026-11-09\): /); await told({ '/data/fx/index.json': fx(NOW, { ecb: day(8), usde: null }) }, /from the ECB \(until 2026-12-16\), DefiLlama \(the price of USDe\) \(none\)/);
  await told({ '/data/fx/index.json': answer(404, 'text/html', PAGE) }, /::error::the live data\/fx\/index\.json was not read \(HTTP 404\)/); await fine({ '/data/fx/index.json': fx(NOW, { ecb: day(6), boc: day(6) }) });   // (over Christmas or Easter)
  await told(status(25), /::error::the Predict snapshot on the site was built 9 min ago, but the newest entry in it is 25\.0 h old: /); await fine(status(23)); await told(home(3.2, NOW - 30 * M), /::error::the perps leaderboard on the site was built 30 min ago, but the newest entry in it is 3\.2 h old: /); await fine(home(2.9)); await fine({ '/data/home.json': json({ lb: { builtAt: NOW - 5 * M, dataAt: null } }) });   // (one that does not say is no problem)
  // the stops and liquidation prices beside a current leaderboard; as old as it they are the same fault, told once; a version without them says nothing
  const maps = (h, built = NOW - 5 * M) => ({ '/data/home.json': json({ lb: { builtAt: built }, levels: { builtAt: NOW - h * H, accounts: 95 } }) }); await told(maps(2.1), /::error::the stops and liquidation prices on the site \(data\/levels\.json\) are 2\.1 h old while the leaderboard is current: /); await fine(maps(1.9)); await told(maps(5, NOW - 5 * H), /::error::the perps leaderboard on the site is 5\.0 h old: /);
  // none at all where the version has them: told once that has lasted two hours, and over when they are there. (The one before names no dataAt, above)
  const bare = (h, levels) => ({ '/data/home.json': json({ lb: { builtAt: NOW + h * H, dataAt: NOW + h * H }, levels }) }); let kept; const none = async (h, levels) => { const r = await run(goodSite(bare(h, levels), NOW + h * H), { state: kept, now: NOW + h * H }); kept = r.state; return r; };
  for (const h of [0, 0.5, 1, 1.5]) { const r = await none(h); assert.equal(r.code, 0, r.log); assert.match(r.log, /::warning::no alarm this time: the site has no stops and liquidation prices/); }
  assert.match((await none(2)).log, /::error::the site has no stops and liquidation prices \(data\/levels\.json\): .*\(first seen 2\.0 h ago\)/); assert.equal((await none(2.5)).code, 0); assert.match((await none(3, { builtAt: NOW + 3 * H, accounts: 95 })).log, /fine again: the file with the stops and liquidation prices \(after 3\.0 h\)/);
  // an old leaderboard after a deploy that failed, or to the snapshot machine, which knows of none: the deploys may be what stopped
  const late = home(3.5, NOW - 2.5 * H), why = async (args) => (await run(goodSite(late), { args })).log; assert.match(await why(['--deploy', 'failure']), /leaderboard on the site is 2\.5 h old, and this run's deploy did not succeed \(failure\): the deploys may be what stopped/); assert.match(await why(['--push']), /leaderboard on the site is 2\.5 h old: no deploy has gone out since, or the perps build fails on every run/);
  // not built since: that alone, not its data's age as well. A build that stops over old data is both, one after the other, and over together
  await told(home(3.5, NOW - 2.5 * H), /::error::the perps leaderboard on the site is 2\.5 h old: /);
  let state; const at = async (h, over) => { const r = await run(goodSite(over, NOW + h * H), { state, now: NOW + h * H }); state = r.state; return r; }; await at(0, home(3.2)); const then = await at(2, home(3.2)), end = await at(3, home(-2.9, NOW + 2.9 * H));
  assert.match(then.log, /::error::the perps leaderboard on the site is 2\.1 h old: /); assert.doesNotMatch(then.log, /fine again/); assert.equal(end.code, 0, end.log); assert.match(end.log, /fine again: .*the data in the perps leaderboard \(after 3\.0 h\)/); assert.match(end.log, /fine again: .*the perps leaderboard \(after 60 min\)/);
  const { authorization, ...how } = (await run(goodSite())).github; assert.deepEqual([authorization, how['x-github-api-version']], ['Bearer t', '2026-03-10']);
  for (const s of [401, 403, 404, 410]) await told({ timer: answer(s, 'application/json', '{}') }, new RegExp(`::error::nobody can tell whether the Cloudflare timer .* GitHub refuses the question \\(HTTP ${s}\\)`));
  for (const a of [answer(429, 'application/json', '{}'), answer(502, 'text/html', ''), down]) assert.match(await fine({ timer: a }), /::warning::the timer's runs were not read/);
  // a refusal told, and then the timer really stops: another problem, told at once
  const hidden = await run(goodSite({ timer: answer(403, 'application/json', '{}') })), stopped = await run(goodSite({ timer: json({ workflow_runs: [{ created_at: new Date(NOW - 100 * M).toISOString() }] }) }, NOW + H), { state: hidden.state, now: NOW + H });
  assert.equal(stopped.code, 1, stopped.log); assert.match(stopped.log, /::error::the Cloudflare timer \(cron\/\) has not dispatched a deploy for 2\.7 h/); assert.match(stopped.log, /fine again: GitHub's word on the Cloudflare timer/);
});

test('what the site reads from others: asked by GitHub\'s health job alone, when due; a change there is told once it has lasted two hours', async () => {
  const all = await run(goodSite(), { others: {} }); assert.equal(all.code, 0, all.log); assert.deepEqual([all.pushed, all.state.open], [[], {}]); assert.ok(all.heard.length > 60); assert.ok(!/::(error|warning)::/.test(all.log), all.log); assert.equal(all.state.seen.exchange, NOW);
  const at = (h, state, others = {}, o = {}) => run(goodSite({}, NOW + h * H), { others, state, now: NOW + h * H, ...o }), next = await at(0.5, all.state); assert.deepEqual([next.code, next.heard], [0, []]); assert.deepEqual(next.state.seen, all.state.seen);
  // the snapshot machine, and any other job; what was asked when is kept for the job that asks
  const mac = await at(0, { v: 1, open: {}, seen: { since: 5 } }, {}, { args: ['--push'], env: { GITHUB_JOB: '' } }); assert.deepEqual([mac.code, mac.heard, mac.state.seen], [0, [], { since: 5 }]); assert.deepEqual((await at(0, {}, {}, { env: { GITHUB_JOB: 'deploy' } })).heard, []);
  const gone = { 'api /v1/position/liquidation': () => reply({}, 410), '1rpc.io': () => reply({}, 500) }; let r = await at(24, all.state, gone); assert.equal(r.code, 0, r.log); assert.deepEqual(r.pushed, []); assert.match(r.log, /::warning::no alarm this time: Meridian's \/v1\/position\/liquidation no longer answers as the pages read it: HTTP 410/);
  for (const h of [24.5, 25, 25.5]) { r = await at(h, r.state, gone); assert.deepEqual([r.code, r.pushed], [0, []], h + '\n' + r.log); assert.ok(r.heard.length < 12 && r.heard.includes('api /v1/position/liquidation'), 'only what is open: ' + r.heard); }
  r = await at(26, r.state, gone); assert.equal(r.code, 1, r.log); assert.equal(r.pushed.length, 1); const said = r.pushed[0].text.split('\n').sort(); assert.equal(said.length, 2); assert.match(said[0], /^1rpc\.io no longer answers .* \(first seen 2\.0 h ago\)$/); assert.match(said[1], /^Meridian's \/v1\/position\/liquidation .* \(first seen 2\.0 h ago\)$/);
  r = await at(26.5, r.state); assert.equal(r.code, 0); assert.deepEqual([r.pushed[0].title, r.pushed[0].text.split('\n').sort()], ['MeridianDataHub: fine again', ['Meridian\'s /v1/position/liquidation (after 2.5 h)', 'the service 1rpc.io (after 2.5 h)']]);
  // the live site's own policy, unless what is live is an older version (DEPLOY_REF) or not this run's
  const bare = { '/': answer(200, 'text/html; charset=utf-8', PAGE) }, policy = async (o) => Object.keys((await run(goodSite(bare), { others: {}, ...o })).state.open).includes('policy');
  assert.deepEqual([await policy(), await policy({ env: { DEPLOY_REF: 'v1' } }), await policy({ args: ['--deploy', 'failure'] })], [true, false, false]);
  // away for a run or two: nothing to anybody
  r = await at(24, all.state, gone); r = await at(24.5, r.state, gone); r = await at(25, r.state); assert.deepEqual([r.pushed, r.state.open], [[], {}]);
});

test('other words in Meridian\'s app are a hint: pushed once under a title of its own; with no phone to take it the run is red once', async () => {
  const first = (await run(goodSite(), { others: {} })).state, others = { app: app('bbbb2222', ['Net gain of the period, fees counted.', 'A closed position that breaks even counts as a win.']) }, at = (h, state, o = {}) => run(Object.assign(goodSite({}, NOW + h * H), o.site), { others, state, now: NOW + h * H, env: o.env });
  const r = await at(24, first); assert.equal(r.code, 0, r.log); assert.deepEqual(r.pushed.map((p) => p.title), ['MeridianDataHub: please compare']); assert.match(r.pushed[0].text, /in other words than before; new: "Net gain of the period, fees counted\."; gone: "Net gain of the period, fees and funding counted\."/); assert.match(r.log, /::notice::Meridian's app/); assert.deepEqual((await at(48, r.state)).pushed, []);
  const mail = await at(24, first, { env: { NTFY_TOPIC: '' } }); assert.equal(mail.code, 1); assert.match(mail.log, /::error::Meridian's app describes/); assert.equal((await at(24.5, mail.state, { env: { NTFY_TOPIC: '' } })).code, 0);
  assert.equal((await at(24, first, { site: { ntfy: answer(500, 'text/plain', '') } })).code, 1);
});

test('a Predict snapshot near its limits is told at once, then weekly: there are weeks to act', async () => {
  const others = { 'api.github.com': () => ({ tree: [{ path: 'predict.json', size: 114e6 }] }) }, told = []; let state;
  for (let d = 0; d < 15; d++) { const now = NOW + d * 24 * H, r = await run(goodSite({}, now), { others, state, now }); state = r.state; if (r.code) { told.push(d); assert.match(r.log, /::error::the Predict snapshot has reached 76 % of a limit \(114\.0 of 150\.0 MB\)/); } }
  assert.deepEqual(told, [0, 7, 14]);
});

test('a part of the check that breaks off is a problem of its own and hides no other; a message too long for a phone is cut', async () => {
  const site = goodSite({ '/data/home.json': answer(500, 'text/plain', '') }), r = await run(site, { break: /dispatched by the timer/ }); assert.equal(r.code, 1);
  assert.match(r.log, /::error::the health check's own part "timer" broke off \(unheard of\)/); assert.match(r.log, /::error::the live home\.json was not read/); assert.match((await run(goodSite(), { state: r.state, now: NOW + H })).log, /fine again: the health check's own part timer/);
  const w = await run(site, { others: {}, break: /addresses asked/ }); assert.match(w.log, /::warning::Meridian's API: not checked, unheard of/); assert.match(w.log, /::error::the live home\.json was not read/); assert.ok(!w.state.seen.exchange && w.state.seen.services, 'asked again at the next run');
  const lost = await run(site, { others: { 'app.meridian.xyz': () => reply({}, 403) }, break: /: not checked, / }); assert.match(lost.log, /::warning::what the site reads from others was not checked: unheard of/); assert.match(lost.log, /::error::the live home\.json was not read/);
  // sixty problems due at once: ntfy takes 4,096 bytes, and makes a file of more
  const failed = Array.from({ length: 60 }, (_, i) => 'step ' + i), many = await run(goodSite({ '/data/predict-status.json': json({ builtAt: NOW, health: { failed } }) }), { state: { v: 1, open: Object.fromEntries(failed.map((p) => ['part ' + p, { since: NOW - 7 * H, said: 0, n: 0 }])) } });
  assert.equal(many.log.match(/::error::/g).length, 60); assert.ok(Buffer.byteLength(many.pushed[0].text) < 4096); assert.match(many.pushed[0].text, /\nand more: the log of the run has all of it$/);
});
