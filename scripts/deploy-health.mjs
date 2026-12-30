#!/usr/bin/env node
/**
 * After the deploy (the health job in .github/workflows/pages.yml): fails the run, which GitHub mails to the account the
 * workflow runs as, when the live site does not answer as it should or its data has stopped updating. On every run:
 *   - predict-status.json and home.json answer as JSON (asked three times, a few seconds apart). No answer, an HTTP error,
 *     a page instead of the file, no build time, one over 10 minutes ahead and a home.json without its leaderboard are
 *     problems: they were warnings nobody read, so a site that was down passed
 *   - the Predict snapshot live on the site is over 2 hours old (the snapshot machine, or its push, has stopped; or the
 *     deploys themselves, which the alarm then says when this run's deploy failed or none is known: on the snapshot machine,
 *     and where GitHub's "Re-run failed jobs" starts the health job alone)
 *   - a part of the Predict build (predict-status.json, health.failed) has failed in every build for 6 hours
 *   - the Predict build found a wallet whose PnL on the site is not Meridian's own (health.check). Most wallets are compared
 *     by turns, every few days, so this is told at once, by name, and is over when a week has shown no difference
 *   - the perps leaderboard live on the site (its summary in home.json) is over 2 hours old (the build fails on every run
 *     and the published file goes out again), or most of its rows have been carried from earlier builds for that long
 *   - the data in one of the two have stopped though it was built lately: its newest entry (dataAt) is over 24 hours old in
 *     the snapshot, over 3 hours in the leaderboard
 *   - the stops and liquidation prices live on the site (data/levels.json, as home.json sums it up) are over 2 hours old though
 *     the leaderboard is not: their part of the perps build fails, and the maps read every account in the browser; or the site
 *     has had none at all for two hours (no build has written them yet, or keep-live could not read the published ones)
 *   - an official exchange rate of the Tax center (data/fx/index.json) ends over 7 days ago
 *   - the Cloudflare timer (cron/) has not dispatched the deploy for over 75 minutes (its Worker stopped, or its GitHub
 *     token expired), or GitHub refuses to say
 * After a deploy that succeeded also, with a minute for Cloudflare's edge: index.html carries this run's build, the js/app
 * it names answers as JavaScript, /leaderboard is a page of its own and an address that is none a 404, leaderboard.json, the
 * light one and predict.json answer as JSON. And, once the next run has seen it too (one run alone had a slow machine, or
 * GitHub was in trouble): that the deploy did not take the newest Predict snapshot (scripts/check-snapshot.mjs) and published
 * the last accepted one, that the site went out without its whole page check, and that a test fails which this version had passed
 * before. None of the three stops a deploy.
 * And a few times a day, in GitHub's health job only, whether what the site reads from others is still there: Meridian's API,
 * the other services, the definitions in Meridian's app, the snapshot's size (scripts/check-sources.mjs).
 * A problem is told when it is first seen, again after 6 hours, then once a day while it lasts; the runs between only log
 * it and stay green (GitHub mails every red run, and 48 mails a day are read by nobody). What was told when is kept between
 * the runs in --state (the deploy's cache); without it every problem counts as new. With NTFY_TOPIC set (a repository
 * secret) the same text is pushed there too, and once more when a problem is over. One that comes and goes is told at most
 * every 6 hours. Anybody who knows the topic can read it, as anybody can the log: no address in full, nothing private.
 *   node scripts/deploy-health.mjs [--site https://…] [--deploy success] [--build <id>] [--state health.json]
 *   (GH_TOKEN, GITHUB_REPOSITORY, NTFY_TOPIC, NTFY_SERVER, SNAPSHOT_REFUSED, PAGES_UNCHECKED, TESTS_FAILED, DEPLOY_REF)
 * The snapshot machine runs it as well, from outside GitHub, with --push: there the push is the only way it is told, so one
 * that ntfy did not take is sent again by the next run. --skip age,home leaves checks out.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { github, watch } from './check-sources.mjs';

const MIN = 60000, H = 60 * MIN;
export const SNAPSHOT_MAX = 2 * H, TIMER_MAX = 75 * MIN, LB_MAX = 2 * H, CARRIED_SHARE = 0.5, AHEAD_MAX = 10 * MIN, PART_MAX = 6 * H, TURNS_MAX = 7 * 24 * H;
/** A central bank is closed for five days at most (Christmas, Easter), so a rate older than a week has stopped coming */
export const RATES_MAX = 7 * 24 * H, OUTAGE = 2 * H;
/** How old the newest entry of a file may be: hours pass without a bet, but Meridian works the accounts' figures out anew every
 *  few minutes */
export const STATUS_BEHIND = 24 * H, HOME_BEHIND = 3 * H;
export const AGAIN = 6 * H, DAILY = 24 * H, WEEKLY = 7 * DAILY;
const SLACK = 10 * MIN;   // the runs come half an hour apart, give or take a few minutes: due now rather than half an hour late
const ago = (ms) => (ms >= 2 * H ? `${(ms / H).toFixed(1)} h` : `${Math.round(ms / MIN)} min`);
/** The perps leaderboard as the live home.json sums it up (lb: builtAt, cov) → { age, what } when it is stale: not rebuilt
 *  for LB_MAX (the build fails on every run and keep-live sends the published file out again), or most of its rows carried
 *  from earlier builds for that long (the build runs, its reads fail); or built in the future, which would pass for fresh
 *  whatever its age. null when fine or unknown. deploy: how this run's deploy ended; one that failed, or none known of ('': the
 *  snapshot machine), says nothing of the perps build: the deploys may be what stopped */
export const leaderboardProblem = (lb, now, deploy = 'success') => {
  if (!lb || !(lb.builtAt > 0)) return null;
  const age = now - lb.builtAt;
  if (age < -AHEAD_MAX) return { age, what: `the perps leaderboard on the site says it was built ${ago(-age)} from now: nothing can tell how old it is` };
  if (age >= LB_MAX) return { age, what: `the perps leaderboard on the site is ${ago(age)} old${deploy === 'success' ? ': the perps build has failed on every run since (the published file goes out again; see the "Build perps snapshot" step)' : deploy ? `, and this run's deploy did not succeed (${deploy}): the deploys may be what stopped, not the perps build` : ': no deploy has gone out since, or the perps build fails on every run (see the last runs on GitHub)'}` };
  const c = lb.cov;
  // most rows carried: for how long the leaderboard has gone without a build mostly its own (fullAt). The oldest carried
  // row's age levels off, as stalest-first rebuilds the oldest rows every run, and alarmed on almost every run; a summary
  // without fullAt (an older build) falls back to it
  if (c && c.rows > 0 && c.carried / c.rows > CARRIED_SHARE) {
    const since = lb.fullAt > 0 ? lb.fullAt : c.oldest;
    if (since > 0 && now - since >= LB_MAX) return { age: now - since, what: `${c.carried} of the leaderboard's ${c.rows} rows are carried from earlier builds, ${lb.fullAt > 0 ? 'none of the builds since ' + ago(now - since) + ' ago built most of them' : 'the oldest ' + ago(now - since) + ' old'}: the perps build runs but its reads fail` };
  }
  return null;
};

/** The problems open in a state file as it was read ({} for none, or one that cannot be read) */
const openOf = (state) => (state && state.v === 1 && state.open && typeof state.open === 'object' ? state.open : {});
// what a check is called once it is fine again
const NAMES = { status: 'predict-status.json on the live site', age: 'the age of the Predict snapshot', home: 'home.json on the live site', leaderboard: 'the perps leaderboard', timer: 'the Cloudflare timer', 'timer unread': 'GitHub\'s word on the Cloudflare timer', exchange: 'the PnL compared with Meridian\'s own, no difference found for a week', refused: 'the newest Predict snapshot, taken again', live: 'the site after its deploy', pages: 'the check of every page before a deploy', tests: 'the tests of the version that is live',
  rates: 'the Tax center\'s official rates', 'behind home': 'the data in the perps leaderboard', levels: 'the stops and liquidation prices', 'no levels': 'the file with the stops and liquidation prices', 'behind status': 'the data in the Predict snapshot', api: 'Meridian\'s API', stream: 'Meridian\'s stream', policy: 'the site\'s Content-Security-Policy', size: 'the size of the Predict snapshot' };
// (a check with a name of two parts by the first: a part of the Predict build, and what scripts/check-sources.mjs asks)
const KINDS = { part: 'the Predict build\'s part', api: 'Meridian\'s', archive: 'Meridian\'s', tradingview: 'Meridian\'s', stream: 'Meridian\'s stream', service: 'the service', blind: 'the check of', check: 'the health check\'s own part' };
const called = (name) => NAMES[name] || name.replace(/^\w+/, (kind) => KINDS[kind] || kind);
/** How long a check has to be wrong before it is told: a part of the Predict build recovers on its own, what is somebody else's
 *  may be down for an hour, and what goes wrong in one deploy alone (a test, the newest snapshot, the page check) had a slow
 *  machine or GitHub in trouble: the next one is half an hour later */
const patience = (name) => (/^part /.test(name) ? PART_MAX : /^(api|archive|tradingview|stream|service|policy|no levels)\b/.test(name) ? OUTAGE : /^(tests|refused|pages)$/.test(name) ? 30 * MIN : 0);
/** How long after it was told for the nth time it is told again: weekly where there are weeks to act */
const repeat = (name, n) => (/^(size|blind)\b/.test(name) ? WEEKLY : n === 1 ? AGAIN : DAILY);
/**
 * What this run says about what it found, and the state the next run goes by. `found`: check → the problem in words, or
 * null when it is in order; a check that could not be made is left out, and a problem open there stays open, unsaid either
 * way. `prev`: the last run's state ({ v: 1, open: { check: { since, said, n } } }: seen since, last told at, how often);
 * without a readable one every problem is new. A problem is told when it is first seen (some once they have lasted, patience),
 * again after AGAIN, then every DAILY (some every WEEKLY, repeat). One that is over stays in the state (over: when) until AGAIN
 * after it was last told: back before then it is not told as new (one bad run in four was fifty messages in two days), nor is
 * its next end. Still there AGAIN after it was last told it is, however often it had been: "fine again" was the last word.
 * → { alarm, quiet, over, state }, the first three in words
 */
export function judge(prev, found, now) {
  const was = openOf(prev), open = {}, alarm = [], quiet = [], over = [];
  const kept = (e) => !(e && e.over) || now - e.said < AGAIN - SLACK;
  for (const name of Object.keys(was)) if (!(name in found) && kept(was[name])) open[name] = was[name];
  for (const [name, what] of Object.entries(found)) {
    const e = was[name] && was[name].since <= now && kept(was[name]) ? was[name] : null, n = e && e.n > 0 && e.said <= now ? e.n : 0;
    if (!what) {
      if (n && !e.over && !e.back) over.push(`${called(name)} (after ${ago(now - e.since)})`);
      if (n) { const o = Object.assign({ over: now }, e); if (kept(o)) open[name] = o; }
      continue;
    }
    const since = e && !e.over ? e.since : now;
    const due = n ? now - e.said >= repeat(name, e.back ? 1 : n) - SLACK : now - since >= patience(name) - SLACK;
    open[name] = due ? { since, said: now, n: n + 1 } : Object.assign({ since, said: n ? e.said : 0, n }, n && (e.over || e.back) ? { back: true } : {});
    (due ? alarm : quiet).push(what + (now - since >= MIN ? ` (first seen ${ago(now - since)} ago)` : ''));
  }
  return { alarm, quiet, over, state: { v: 1, open } };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const oneLine = (s) => String(s).replace(/\s+/g, ' ').trim().slice(0, 600);   // a line of the log starting with "::" is a command to GitHub
/** One address, asked up to `tries` times with a pause between (a hiccup of the runner's network is no outage). kind: what
 *  its content type must name, as a host may answer a missing file with a page and status 200.
 *  → { body } (parsed for 'json'), or { error (in words), status (of an HTTP error, else 0) } */
async function read(url, kind, { fetchImpl, pause, tries = 3, headers = {} }) {
  let error = '', status = 0;
  for (let i = 0; i < tries; i++) {
    if (i) await sleep(pause);
    try {
      const r = await fetchImpl(url, { signal: AbortSignal.timeout(15000), headers: Object.assign({ 'cache-control': 'no-cache' }, headers) });
      if (!r.ok) throw Object.assign(new Error(`HTTP ${r.status}`), { status: r.status });
      const type = (r.headers && r.headers.get('content-type')) || 'no type';
      if (!type.toLowerCase().includes(kind)) throw new Error(`${type} came back instead of ${kind}`);
      const text = await r.text(); return { body: kind === 'json' ? JSON.parse(text) : text };
    } catch (e) { status = e.status || 0; error = e.name === 'TimeoutError' ? 'no answer within 15 s' : e.cause && e.cause.code ? `no answer, ${e.cause.code}` : oneLine(e.message); }
  }
  return { error, status };
}

/** Everything this run can check on the live site, side by side. → judge's `found` */
export async function checkSite({ site, deploy, build, refused, unchecked, tests, runsUrl, token, was = {}, now, fetchImpl, pause, edge, log }) {
  const found = {}, bad = (what) => what || null;
  const ask = (rel, kind, tries) => read(`${site}/${rel}?t=${Date.now()}`, kind, { fetchImpl, pause, tries });
  // data that have stopped (dataAt: the time of a file's newest entry, ms; one without it says nothing), counted to now and not to
  // the build, which may have stopped over them. A file that is old itself is told as that alone: its data are old with it
  const behind = (name, dataAt, builtAt, max, old, what) => {
    const age = now - dataAt; if (!(dataAt > 0) || (age > max && old)) return;
    found['behind ' + name] = bad(age > max && `${what} was built ${ago(now - builtAt)} ago, but the newest entry in it is ${ago(age)} old: Meridian gives old data, or the build no longer reads the newest. The figures are of that time`);
  };
  const status = async () => {
    const { body: s, error } = await ask('data/predict-status.json', 'json');
    const b = s ? Number(s.builtAt) : 0, age = now - b;
    found.status = bad(error ? `the live predict-status.json was not read (${error})`
      : !(b > 0) ? 'the live predict-status.json gives no build time: neither the Predict pages nor this check can tell how old the snapshot is'
        : age < -AHEAD_MAX && `the live predict-status.json says it was built ${ago(-age)} from now: the pages and this check take it for fresh whatever its age`);
    if (found.status) return;
    log(`Predict snapshot live: built ${ago(Math.max(0, age))} ago`);
    // (a refused snapshot says why the live one is old: one alarm, not two with different reasons)
    if (age < SNAPSHOT_MAX) found.age = null;
    else if (!refused) found.age = deploy && deploy !== 'success' ? `the Predict snapshot on the site is ${ago(age)} old, and this run's deploy did not succeed (${deploy}): the deploys may be what stopped, not the snapshot machine` : `the Predict snapshot on the site is ${ago(age)} old: ${deploy ? '' : 'the site\'s updates on GitHub no longer take the newest one (the last run there says why, unless none has started since), or '}the snapshot machine has stopped publishing (Mac mini: its launchd job, its push to MeridianData-snapshots, or the machine itself)`;
    behind('status', s.dataAt, b, STATUS_BEHIND, age >= SNAPSHOT_MAX, 'the Predict snapshot on the site');
    // the wallets compared change from build to build: one that finds no difference takes back nothing told within TURNS_MAX
    const check = s.health && s.health.check, off = check && Array.isArray(check.off) ? check.off.filter(Boolean) : null, usd = (n) => (Number.isFinite(n) ? n.toFixed(2) : '?');
    if (off && off.length) found.exchange = `the PnL the site shows is not Meridian's own for ${off.length} of the ${Number(check.checked)} wallets the last Predict build compared: ${off.slice(0, 3).map((x) => { const a = String(x.address).replace(/\W/g, ''); return `${a.slice(0, 6)}…${a.slice(-4)} ${usd(x.site)} here, ${usd(x.exchange)} there`; }).join('; ')}${off.length > 3 ? '; and more' : ''} (a rule of the exchange may have changed: then other wallets are wrong too)`;
    else if (off && !(was.exchange && now - was.exchange.said < TURNS_MAX)) found.exchange = null;
    const failed = s.health && Array.isArray(s.health.failed) ? s.health.failed.filter((p) => p !== 'exchange check') : null;   // (that one is told above)
    if (!failed) return;
    for (const name of Object.keys(was)) if (/^part /.test(name)) found[name] = null;
    for (const p of failed) { const part = String(p).replace(/[^\w -]/g, '').slice(0, 40); found['part ' + part] = `the Predict build names "${part}" as failed or carried over: the Data status page says what that means for the figures`; }
  };
  const home = async () => {
    const { body: j, error } = await ask('data/home.json', 'json'), lb = j && j.lb;
    found.home = bad(error ? `the live home.json was not read (${error})` : !(lb && lb.builtAt > 0) && 'the live home.json sums up no leaderboard: the site has none, or the step that writes the summary fails');
    if (found.home) return;
    log(`perps leaderboard live: built ${ago(Math.max(0, now - lb.builtAt))} ago`);
    const p = leaderboardProblem(lb, now, deploy); found.leaderboard = p && p.what;
    behind('home', lb.dataAt, lb.builtAt, HOME_BEHIND, !!p, 'the perps leaderboard on the site');
    // (a version from before that file names none, nor its dataAt; with a leaderboard as old the build itself is what fails, told above)
    const old = j.levels && j.levels.builtAt > 0 ? now - j.levels.builtAt : null; if (old != null && !p) found.levels = bad(old >= LB_MAX && `the stops and liquidation prices on the site (data/levels.json) are ${ago(old)} old while the leaderboard is current: their part of the "Build perps snapshot" step fails, and says why in a warning. The maps call them stale and read every account in the browser`);
    if (lb.dataAt > 0 && !p) found['no levels'] = bad(old == null && 'the site has no stops and liquidation prices (data/levels.json): their part of the "Build perps snapshot" step fails on every run, and says why in a warning. The maps read every account in the browser, and no market has a page file of its own');
  };
  // after a deploy the edge may answer with the last version for some seconds: what is wrong is asked again until `edge` is up
  const live = async () => {
    if (deploy !== 'success') return;
    found.refused = bad(refused && `the deploy did not take the newest Predict snapshot and published the last accepted one: ${refused}`);
    found.pages = bad(unchecked && `the site went out without its whole page check (${unchecked}, on GitHub's runner): a page that is broken could go out unseen`);
    found.tests = bad(tests && `a test fails that the live version had passed before (which one: on this run's page at GitHub, under "A test failed"; where no such note stands, in the log of the deploy's step "${tests}": by its name, or, if that step was cut off, in the file of the last test there or in the next one): the data still go out. Until that test is repaired, push or merge nothing else: a new version that fails it is not published and holds the data back too, until it is reverted. If the test is about figures, those on the site may be wrong`);
    const until = Date.now() + edge;
    const settle = async (f) => { for (;;) { const wrong = await f(); if (!wrong || Date.now() >= until) return wrong; await sleep(pause); } };
    const wrong = (await Promise.all([
      settle(async () => {
        const { body, error } = await ask('', 'html', 1); if (error) return `index.html: ${error}`;
        const id = (/<meta name="md-build" content="([^"]*)">/.exec(body) || [])[1];
        if (build && id !== build) return `index.html carries build ${oneLine(id || 'none')}, not this run's ${build}`;
        const app = (/ src="\/?(js\/app(?:\.[0-9a-f]{10})?\.js)(?:\?[^"]*)?"/.exec(body) || [])[1]; if (!app) return 'index.html names no js/app';
        const script = await ask(app, 'javascript', 1); if (script.error) return `${app}: ${script.error}`;
        // the pages at addresses of their own (scripts/build-pages.mjs). A version from before them (DEPLOY_REF) has no <base>
        if (!body.includes('<base href="/">')) return null;
        const lite = 'data/leaderboard-lite.json', light = body.includes(lite) ? await ask(lite, 'json', 1) : {}; if (light.error) return `${lite}: ${light.error}`;   // (nor does one from before that file name it)
        const title = (html) => (/<title>([^<]*)</.exec(html) || [])[1], page = await ask('leaderboard', 'html', 1), none = await ask('no-such-page', 'html', 1);
        return page.error ? `/leaderboard: ${page.error}` : title(page.body) === title(body) || !page.body.includes(`<meta name="md-build" content="${id}">`) ? '/leaderboard is not the page this version has there'
          : none.error !== 'HTTP 404' && `an address without a page is answered with ${none.error || 'a page'}, not with status 404`;
      }),
      ...[['data/leaderboard.json', 'json'], ['data/predict.json', 'json']].map(([rel, kind]) => settle(async () => { const { error } = await ask(rel, kind, 1); return error && `${rel}: ${error}`; })),
    ])).filter(Boolean);
    found.live = bad(wrong.length && `the site is not as this run deployed it: ${wrong.join('; ')}`);
    if (!wrong.length) log(`the deploy is live${build ? ': build ' + build : ''}`);
  };
  const rates = async () => {
    const { body: j, error } = await ask('data/fx/index.json', 'json'), files = (j && j.files) || {}, of = { ecb: 'the ECB', nbp: 'the Polish central bank', boc: 'the Bank of Canada', usde: 'DefiLlama (the price of USDe)' };
    const old = Object.keys(of).filter((id) => !(now - Date.parse(files[id] && files[id].to) <= RATES_MAX)).map((id) => `${of[id]} (${files[id] ? 'until ' + oneLine(files[id].to) : 'none'})`);
    found.rates = bad(error ? `the live data/fx/index.json was not read (${error}): the Tax center is without its official rates` : old.length && `the Tax center has no new rates from ${old.join(', ')}: a report for later days goes by the last one, or another source's, and says so. The deploy's step "Official exchange rates (data/fx)" says why (scripts/build-fx.mjs)`);
  };
  const timer = async () => {
    if (!token || !runsUrl) return;
    const { body: j, error, status: code } = await read(runsUrl, 'json', { fetchImpl, pause, headers: github(token) });
    // (refused, it stays refused, and a timer that stops then is seen by nobody; with GitHub in trouble the next run asks again)
    if (error && code >= 400 && code < 500 && code !== 429) { found['timer unread'] = `nobody can tell whether the Cloudflare timer (cron/) still starts the deploys: GitHub refuses the question (${error}). Its API's version may have ended (github() in scripts/check-sources.mjs), or the health job have lost its right "actions: read"`; return; }
    if (error) { log(`::warning::the timer's runs were not read: ${error}`); return; }
    found['timer unread'] = null; const run = ((j && j.workflow_runs) || [])[0], age = run ? now - Date.parse(run.created_at) : Infinity;
    log(`last run dispatched by the timer: ${run ? ago(Math.max(0, age)) + ' ago' : 'none'}`);
    found.timer = bad(age >= TIMER_MAX && `the Cloudflare timer (cron/) has ${run ? 'not dispatched a deploy for ' + ago(age) : 'never dispatched a deploy'}: check the meridiandatahub-cron Worker's Cron Trigger and its DISPATCH_TOKEN`);
  };
  // (one that breaks on something nobody thought of leaves the others alone, and is a problem itself: nobody would miss it)
  await Promise.all(Object.entries({ status, home, live, rates, timer }).map(async ([name, f]) => {
    found['check ' + name] = null; try { await f(); } catch (e) { found['check ' + name] = `the health check's own part "${name}" broke off (${oneLine(e.message)}): nobody watches that until scripts/deploy-health.mjs is repaired`; }
  }));
  return found;
}

/** → the exit code: 1 when this run raises an alarm. The rest is for the tests: a stand-in fetch, no pauses, a clock */
export async function main(argv, { env = process.env, fetchImpl = globalThis.fetch, pause = 5000, edge = 75000, now = Date.now(), log = console.log, others = {} } = {}) {
  const at = (n, d) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : d);
  const stateFile = at('--state', ''); let prev = null;
  if (stateFile) try { prev = JSON.parse(fs.readFileSync(stateFile, 'utf8')); } catch (_) { log('no state from an earlier run: every problem counts as new'); }
  if (env.DEPLOY_REF) log(`::warning::DEPLOY_REF is set: the site's code stays at ${oneLine(env.DEPLOY_REF)}, and nothing pushed since goes out until the variable is deleted`);
  const deploy = at('--deploy', ''), was = openOf(prev), seen = prev && prev.seen, site = String(at('--site', 'https://meridian.thedatahub.xyz')).replace(/\/+$/, '');
  // what the site reads from others, when it is due: in GitHub's health job only (the runner names the job), as the snapshot
  // machine runs this script too and one asker is enough
  const sources = env.GITHUB_JOB !== 'health' ? null : watch({ site, was, seen: seen || {}, now, policy: deploy === 'success' && !env.DEPLOY_REF, token: env.GH_TOKEN, log, fetchImpl, ...others }).catch((e) => { log(`::warning::what the site reads from others was not checked: ${oneLine(e.message)}`); return null; });
  const found = await checkSite({
    site, deploy, build: at('--build', ''),
    refused: deploy === 'success' ? oneLine(env.SNAPSHOT_REFUSED || '') : '',   // (a deploy that failed published nothing in its place)
    unchecked: oneLine(env.PAGES_UNCHECKED || ''), tests: oneLine(env.TESTS_FAILED || ''),
    runsUrl: env.GITHUB_REPOSITORY && `https://api.github.com/repos/${env.GITHUB_REPOSITORY}/actions/workflows/pages.yml/runs?event=workflow_dispatch&per_page=1`, token: env.GH_TOKEN,
    was, now, fetchImpl, pause, edge, log,
  }), heard = await sources;
  if (heard) Object.assign(found, heard.found);
  for (const name of String(at('--skip', '')).split(',')) delete found[name.trim()];
  const { alarm, quiet, over, state } = judge(prev, found, now), hints = heard ? heard.hints : [];
  if (heard || seen) state.seen = heard ? heard.seen : seen;
  for (const b of quiet) log(`::warning::no alarm this time: ${b}`);
  for (const b of over) log(`fine again: ${b}`);
  for (const b of alarm) log(`::error::${b}`);
  const push = async (title, tag, lines) => {
    if (!env.NTFY_TOPIC || !lines.length) return true;
    const text = lines.join('\n'), body = text.length > 3500 ? text.slice(0, 3500) + '…\nand more: the log of the run has all of it' : text;   // (ntfy makes a file of what is over 4,096 bytes)
    try {
      const r = await fetchImpl(`${String(env.NTFY_SERVER || 'https://ntfy.sh').replace(/\/+$/, '')}/${encodeURIComponent(env.NTFY_TOPIC)}`, { method: 'POST', body, headers: { Title: title, Tags: tag }, signal: AbortSignal.timeout(15000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return true;
    } catch (e) { log(`::warning::ntfy did not take the message: ${oneLine(e.message)}`); return false; }
  };
  const told = await push('MeridianDataHub: the site needs a look', 'warning', alarm), closed = await push('MeridianDataHub: fine again', 'white_check_mark', over);
  // (on GitHub the red run is mailed whatever ntfy does)
  if (argv.includes('--push') && !(told && closed)) return 1;
  if (stateFile) try { fs.writeFileSync(stateFile, JSON.stringify(state)); } catch (e) { log(`::warning::the state was not kept (${e.message}): the next run tells every problem again`); }
  // said once, and no problem of the site's: a message of its own where there is a phone to take it, else the mail of a red run
  const noted = !hints.length || (!!env.NTFY_TOPIC && await push('MeridianDataHub: please compare', 'mag', hints)); for (const h of hints) log(`::${noted ? 'notice' : 'error'}::${h}`);
  return alarm.length || !noted ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (e) => { console.error(`::error::${e.message}`); process.exitCode = 1; });
