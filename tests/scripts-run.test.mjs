// The deploy's builders started as its workflow starts them (.github/workflows/pages.yml), each on a small site in a folder
// of its own: the other tests import parts of them, which says nothing about what `node scripts/…` does. No network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { load } from './_load.mjs';
import { excludedWallets } from '../scripts/check-snapshot.mjs';
import { predictions, wallet, MAKER } from './_world.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), { predict: P } = load(['js/util.js', 'js/api.js', 'js/analytics.js', 'js/predict/api.js', 'js/predict/analytics.js']);
const run = (script, ...args) => new Promise((done) => { const p = spawn(process.execPath, [path.join(root, 'scripts', script), ...args], { cwd: root }); let said = ''; for (const s of [p.stdout, p.stderr]) s.on('data', (d) => { said += d; }); p.on('close', (code) => done({ code, said })); });   // (at 'exit' its last words may still be on their way)
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'md-run-')); test.after(() => { try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 5 }); } catch (_) {} }); return d; }, put = (d, rel, x) => { const f = path.join(d, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof x === 'string' ? x : JSON.stringify(x)); };
const files = (d, rel) => (fs.existsSync(path.join(d, rel)) ? fs.readdirSync(path.join(d, rel)).sort() : []);
const OUT = [...excludedWallets()][0], W = (c) => wallet(c + c), now = Date.now();   // (OUT is a left-out wallet: never in a message)
const row = (account, pnl, i) => { const s = { pnl, volume: 50000 + i, roi: pnl / 100, sharpe: null, ddPct: 5, fees: 10, posFees: 0, funding: 0, sitePnl: pnl, siteVolume: 50000, siteRoi: pnl / 100 }; return { sid: `sid-${i}`, account, createdAt: now - 60 * 86400000, equity: 1000 + pnl, balance: 1000, upnl: pnl, notional: 2000 + i, openCount: 1, volumeAll: 50000 + i, basis: 'app', stats: { '24h': s, '7d': s, '30d': s, all: s }, winRate: 60, positionsCount: 12, closedCount: 11, liquidated: 0, style: 'Swing', inactive: false, curve: [[now - 2 * 86400000, 0], [now, pnl]], copy: null }; };
const norms = predictions.map((x) => P.norm(x)), rows = [row(W('a'), 900, 1), row(W('b'), 300, 2), row(OUT, 99999, 3), row(W('c'), -50, 4)];
/** A small dist/ with a left-out wallet still in its snapshots, as one built from an older list could hold it */
function site() {
  const d = tmp(), at = now - 600000; for (const f of ['index.html', 'robots.txt']) if (fs.existsSync(path.join(root, f))) fs.copyFileSync(path.join(root, f), path.join(d, f));
  const agg = P.aggregate(norms, { trades: [] }); agg.bettors.push({ ...agg.bettors[0], address: OUT }); agg.bigWins.unshift({ ...agg.bigWins[0], p: OUT, pnl: 99999 }); agg.bigBets.unshift({ ...agg.bigBets[0], predictor: OUT, stake: 99999 });
  put(d, 'data/leaderboard.json', { builtAt: at, rows, accounts: rows.length }); put(d, 'data/predict.json', { builtAt: at, predictions: norms.length, agg, trades: [] }); put(d, 'data/predict-status.json', { builtAt: at, predictions: norms.length, questionsLive: 3 });
  put(d, 'data/predict-questions.json', { builtAt: at, questionsWithOi: [{ settled: false, oi: 5, b: 1, end: now + 86400000 }, { settled: false, oi: 5, b: 1, end: now - 1000 }, { settled: true, oi: 5, b: 1, end: null }] });
  put(d, 'data/slips/00.json', { slips: Object.fromEntries(norms.slice(-8).map((n) => [n.id, P.slim(n, { stx: true, vt: true })])) });
  return { d, agg };
}

test('build-home writes what Home shows, without a left-out wallet; with nothing to read it writes nothing and does not fail', async () => {
  const { d } = site(), r = await run('build-home.mjs', '--data', path.join(d, 'data')); assert.equal(r.code, 0, r.said);
  const text = fs.readFileSync(path.join(d, 'data/home.json'), 'utf8'), h = JSON.parse(text);
  assert.deepEqual(h.lb.top.map((x) => x.account || x.a), [W('a'), W('b'), W('c')].slice(0, h.lb.top.length)); assert.ok(h.lb.books.length && h.predict.wins.length && h.predict.bets.length);
  assert.equal(h.status.questionsOpen, 1, 'the open questions, counted by the deploy: the status file of an older builder lacks them'); assert.ok(!text.toLowerCase().includes(OUT), 'a left-out wallet is in home.json'); assert.match(r.said, new RegExp(`: ${(text.length / 1024).toFixed(1).replace('.', '\\.')} KB · ${h.lb.top.length} top wallets`));
  assert.ok(!('levels' in h), 'no levels.json, nothing said of it'); put(d, 'data/levels.json', { v: 1, builtAt: now - 60000, failed: 1, rows: [{ sid: 'sid-1', account: W('a') }, { sid: 'sid-2', account: W('b'), ok: false }] }); await run('build-home.mjs', '--data', path.join(d, 'data')); assert.deepEqual(JSON.parse(fs.readFileSync(path.join(d, 'data/home.json'), 'utf8')).levels, { builtAt: now - 60000, accounts: 2, failed: 1 });
  const none = tmp(), e = await run('build-home.mjs', '--data', none); assert.equal(e.code, 0); assert.match(e.said, /nothing to summarise, no data\/home\.json written/); assert.deepEqual(fs.readdirSync(none), []);
});

const cards = fs.existsSync(path.join(root, 'node_modules/@resvg/resvg-js'));
test('build-cards makes a page and a card for every account, wallet and shared slip, and none for a left-out wallet', { skip: cards ? false : 'the card renderer is not installed (npm ci; the deploy installs it ahead of the tests)' }, async () => {
  const { d, agg } = site(); put(d, 'data/leaderboard.json', { builtAt: now, rows: rows.concat({ ...row('not-an-address', 1, 5) }) });
  const r = await run('build-cards.mjs', '--dist', d, '--jobs', '2', '--deadline', String(Math.floor(Date.now() / 1000) + 120)); assert.equal(r.code, 0, r.said);
  const html = (k) => files(d, k).map((f) => f.replace(/\.html$/, '')), png = (k) => files(d, 'cards/' + k).map((f) => f.replace(/\.png$/, ''));
  assert.deepEqual(html('a'), [W('a'), W('b'), W('c')]); assert.deepEqual(png('a'), html('a'));
  const who = [...new Set([...agg.bettors, ...agg.makers].map((b) => b.address))].filter((a) => a !== OUT).sort(); assert.ok(who.includes(MAKER)); assert.ok(html('p').length === who.length && html('p').every((a, i) => a === who[i]), 'the Predict wallets with a page are not those of the snapshot without the left-out one'); assert.deepEqual(png('p'), html('p'));
  assert.ok(html('s').length > 0); assert.deepEqual(png('s'), html('s'));
  for (const f of ['cards/site.png', `cards/a/${W('a')}.png`]) assert.equal(fs.readFileSync(path.join(d, f)).subarray(1, 4).toString(), 'PNG', f);
  const v = (f) => /og:image" content="[^"]*\/(cards\/[^"?]+)\?v=([0-9a-f]{10})"/.exec(fs.readFileSync(path.join(d, f), 'utf8')) || []; assert.equal(v('index.html')[1], 'cards/site.png', 'the home page points at its new card by version'); assert.equal(v(`a/${W('a')}.html`)[1], `cards/a/${W('a')}.png`);
  const said = [...r.said.matchAll(/cards \d\/2: (\d+) images \((\d+) accounts, (\d+) Predict wallets, (\d+) slips/g)].reduce((s, m) => s.map((x, i) => x + Number(m[i + 1])), [0, 0, 0, 0]); assert.deepEqual(said, [1 + 3 + who.length + html('s').length, 3, who.length, html('s').length], 'its own count');
  assert.match(r.said, /, 1 rows skipped \(not an address\)/); assert.ok(!/failed/.test(r.said), r.said);
  // the leaderboard goes out without the curves its cards were drawn from, and with everything else
  const board = (x) => JSON.parse(fs.readFileSync(path.join(x, 'data/leaderboard.json'), 'utf8')); assert.deepEqual(board(d), JSON.parse(JSON.stringify({ builtAt: now, rows: rows.concat({ ...row('not-an-address', 1, 5) }).map(({ curve, ...x }) => x) }))); assert.deepEqual(files(d, 'data').filter((f) => /tmp/.test(f)), []);
  const one = site(), some = await run('build-cards.mjs', '--dist', one.d, '--only', W('a')); assert.equal(some.code, 0, some.said); assert.deepEqual(files(one.d, 'a'), [W('a') + '.html']); assert.ok(board(one.d).rows.every((x) => x.curve.length === 2), 'a trial with one card (--only) leaves the file as it was');
  assert.ok(fs.readFileSync(path.join(one.d, `cards/a/${W('a')}.png`)).equals(fs.readFileSync(path.join(d, `cards/a/${W('a')}.png`))), 'and draws the same card: the curves were there until the last one was made');
  // no time left, and no room left under Cloudflare's file limit: said, not failed
  const l = site(), late = await run('build-cards.mjs', '--dist', l.d, '--deadline', '1'); assert.equal(late.code, 0); assert.match(late.said, /\d+ left out at the deadline/); assert.deepEqual(files(l.d, 'a'), []);
  const c = site(), full = await run('build-cards.mjs', '--dist', c.d, '--max-cards', '2'); assert.match(full.said, /left out at Cloudflare's file limit/); assert.ok(board(c.d).rows.every((x) => !('curve' in x)), 'in one process too'); assert.equal(files(c.d, 'a').length + files(c.d, 'p').length + files(c.d, 's').length, 2);
});

test('keep-live, started by the deploy, puts back what a builder did not write', async () => {
  const live = { 'data/leaderboard.json': { builtAt: now - 1800000, rows: [row(W('a'), 1, 1)] }, 'data/levels.json': { v: 1, builtAt: now, markets: [{ id: 'p', ticker: 'BTC-USD' }], rows: [] }, 'data/fx/index.json': { v: 1, builtAt: now, files: { ecb: { file: 'ecb.json' } } }, 'data/fx/ecb.json': { dates: ['2026-12-24'], rates: {} } };
  const s = http.createServer((q, a) => { const j = live[q.url.slice(1)]; a.writeHead(j ? 200 : 404, { 'content-type': 'application/json' }).end(j ? JSON.stringify(j) : ''); }); await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  try {
    const d = tmp(), r = await run('keep-live.mjs', '--site', `http://127.0.0.1:${s.address().port}/`, '--data', d); assert.equal(r.code, 0, r.said);
    for (const f of ['leaderboard.json', 'levels.json']) assert.deepEqual(JSON.parse(fs.readFileSync(path.join(d, f), 'utf8')), live['data/' + f]); assert.ok(fs.existsSync(path.join(d, 'fx/ecb.json')) && JSON.parse(fs.readFileSync(path.join(d, 'fx/index.json'), 'utf8')).files.ecb);
    assert.match(r.said, /the perps build wrote no leaderboard\.json: the published one .* goes out again/);
  } finally { s.close(); }
});

test('keep-live --all fills a copy of the site whose data/ is empty or old; a file the site does not give stays as it is', async () => {
  const at = now - 1800000, names = ['leaderboard', 'home', 'predict', 'predict-status', 'predict-questions', 'predict-ideas', 'levels'].map((n) => `${n}.json`), rate = (day) => ({ dates: [day], rates: {} });
  const live = { ...Object.fromEntries(names.map((n) => ['data/' + n, { builtAt: at, is: n }])), 'data/fx/index.json': { v: 1, builtAt: 'today', files: { ecb: { file: 'ecb.json', to: '2026-12-28' } } }, 'data/fx/ecb.json': rate('2026-12-28') };
  const s = http.createServer((q, a) => { const j = live[q.url.slice(1)]; a.writeHead(j ? 200 : 404).end(typeof j === 'string' ? j : JSON.stringify(j)); }); await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  const d = tmp(), fetched = () => run('keep-live.mjs', '--all', '--site', `http://127.0.0.1:${s.address().port}`, '--data', path.join(d, 'data')), read = (f) => JSON.parse(fs.readFileSync(path.join(d, 'data', f), 'utf8'));
  try {
    const r = await fetched(); assert.equal(r.code, 0, r.said); assert.deepEqual(files(d, 'data'), [...names, 'fx'].sort()); for (const n of names) assert.deepEqual(read(n), live['data/' + n]);
    assert.deepEqual([read('fx/index.json').files.ecb.to, read('fx/ecb.json')], ['2026-12-28', rate('2026-12-28')]); assert.match(r.said, new RegExp(`leaderboard\\.json: built ${new Date(at).toISOString()}`)); assert.doesNotMatch(r.said, /the perps build|not read/);
    // the next day: newer files come over the old ones; no answer, a page in a file's place and a file without a build time do not
    for (const n of names) live['data/' + n] = { builtAt: now, is: 'new ' + n }; live['data/home.json'] = '<!doctype html>'; delete live['data/predict-ideas.json']; live['data/predict.json'] = { is: 'cut' }; live['data/fx/index.json'] = { v: 1, builtAt: 'tomorrow', files: { ecb: { file: 'ecb.json', to: '2026-12-29' } } }; live['data/fx/ecb.json'] = rate('2026-12-29');
    const t = await fetched(); assert.equal(t.code, 0, t.said); assert.deepEqual(names.map((n) => read(n).is), ['new leaderboard.json', 'home.json', 'predict.json', 'new predict-status.json', 'new predict-questions.json', 'predict-ideas.json', 'new levels.json']);
    assert.deepEqual([read('fx/index.json').builtAt, read('fx/index.json').files.ecb.to, read('fx/ecb.json')], ['tomorrow', '2026-12-29', rate('2026-12-29')]); assert.match(t.said, /home\.json: not read \(.*\n.*predict\.json: not read \(it has no build time\)[^]*predict-ideas\.json: not read \(HTTP 404\)/);
  } finally { s.close(); }
});
