// What holds a page still while it loads: the Dashboard, Copy trading, Predict, a bettor, an account and Home's buttons keep
// the place of what comes later, so nothing a visitor is reading or about to press moves. The heights were measured in Chrome;
// here: the places are there from the first look, what fills them does not wait for the rest, and css/app.css knows them.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { page } from './_dom.mjs';
import { load, root as repo } from './_load.mjs';

const tab = page();
mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: Date.UTC(2026, 11, 24, 12) });
const MD = load(['js/util.js', 'js/api.js', 'js/analytics.js', 'js/charts.js', 'js/ui.js', 'js/router.js', 'js/predict/api.js', 'js/predict/wallets.js', 'js/copy/alerts.js', 'js/predict/analytics.js', 'js/predict/resolution.js', 'js/cards.js', 'js/home-summary.js', 'js/pages/leaderboard.js', 'js/pages/home.js', 'js/pages/account.js', 'js/markets.js', 'js/pages/dashboard.js', 'js/pages/copytrade.js', 'js/pages/predict.js', 'js/app.js']);
const css = fs.readFileSync(path.join(repo, 'css/app.css'), 'utf8'), UI = MD.ui; console.warn = () => {};
globalThis.history = { replaceState() {}, pushState() {} }; globalThis.getComputedStyle = () => ({ getPropertyValue: () => '' });

// what the pages ask for: files() has the site's own answers, the exchange never answers
let files = {}; const asked = [], waiting = new Set();
globalThis.fetch = (url) => new Promise((ok) => {
  const f = String(url).replace(/\?.*/, ''); asked.push(f); const go = () => { if (files[f]) ok({ ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => files[f], text: async () => JSON.stringify(files[f]) }); else waiting.add(go); }; go();
});
const settle = async () => { for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r)); };
const answer = async (more) => { files = Object.assign({}, files, more); const w = [...waiting]; waiting.clear(); for (const go of w) go(); await settle(); };
const balanced = []; UI.balanceStats = () => balanced.push(tab.document.querySelectorAll('.stats .stat').length);   // (how many tiles stand each time their rows are made even)
let groups = [], wrong = []; MD.need = (n) => { groups.push(n); return new Promise(() => {}); };
/** the page as it stands before any answer; go(): the visitor leaves */
const open = async (name, params = {}, route = {}) => {
  const root = tab.document.createElement('div'), left = new AbortController(); tab.document.body.appendChild(root); balanced.length = 0; groups = []; asked.length = 0;
  MD.router.pages[name].mount(root, Object.assign({ name, path: '/' + name, params }, route), { signal: left.signal, onCleanup() {} }).catch((e) => { if (e.name !== 'AbortError') wrong.push(e.stack); }); await settle();
  return { root, one: (s) => root.querySelector(s), all: (s) => root.querySelectorAll(s), async go() { left.abort(); root.remove(); waiting.clear(); files = {}; await settle(); assert.deepEqual(wrong.splice(0), []); } };
};

test('the Dashboard shows its tiles with their labels, and the Markets\' place, before the first answer', async () => {
  const p = await open('dashboard');
  assert.deepEqual(p.all('.stats .stat .k').map((x) => x.textContent), ['Active markets', '24h volume', 'Trading fees 24h', 'Open interest', 'Accounts', 'Points distributed']);
  assert.equal(p.all('.stats .stat .soon').length, 4, 'the lines under the figures keep their height'); assert.deepEqual(balanced, [6], 'in rows as even as later on');
  assert.ok(p.one('.tall-list .empty .loading')); assert.equal(p.one('.card-head .seg-box').textContent, ''); assert.match(p.one('.card-head').textContent, /connecting/);
  await p.go();
});

test('Home keeps the line under each of its figures, and the place of its two tables, until their answers', async () => {
  const p = await open('home'), lines = () => p.all('.stats .stat .soon').length;
  assert.equal(p.all('.stats .stat').length, 5); assert.equal(lines(), 5); assert.equal(p.all('.five .empty .loading').length, 2); assert.match(p.all('.card-head .soon')[0].textContent, /the 8 biggest books/);
  await answer({ 'data/home.json': { builtAt: Date.now(), lb: { builtAt: Date.now(), cov: null, accounts: 3, copyable: 0, top: [], books: [] }, predict: null, status: { builtAt: Date.now(), bettors: 835, predictions: 16300, questionsLive: 531, questionsOpen: 121 } } });
  assert.equal(lines(), 3, 'the Predict figures are there: their lines are read, no longer kept'); assert.match(p.one('.stats').textContent, /16,300 predictions.*Open questions121with bets on them/);
  await p.go();
});

test('Copy trading keeps the place of its leaders and of the line over them until the snapshot is there', async () => {
  const p = await open('copytrade');
  assert.ok(p.one('.tall-list .empty .loading')); assert.match(p.one('.card-head .soon').textContent, /traders · .* scored · .* copyable · snapshot/); 
  await answer({ 'data/leaderboard.json': { builtAt: Date.now(), rows: [] } }); assert.equal(p.one('.card-head .soon'), null); assert.equal(p.one('.tall-list .loading'), null);
  await p.go();
});

test('Back on the Leaderboard the rows read before stand at once, and a newer snapshot as soon as it is here; one that comes when the visitor has gone on is written into no other page\'s address', async () => {
  const LB = MD.router.pages.leaderboard, LITE = 'data/leaderboard-lite.json', was = [LB._remote, LB._remoteAt], media = globalThis.matchMedia, { setParams } = MD.router, at = Date.now(); let written = 0;
  const row = (i, pnl) => ({ sid: 's' + i, account: '0x' + String(i).repeat(40), equity: 10, stats: { all: { pnl, roi: 1, volume: 5 } } }), ranked = (p) => p.all('tbody tr').map((r) => (r.textContent.match(/0x(\d)/) || [])[1]).join('');
  globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  try {
    [LB._remote, LB._remoteAt] = [undefined, 0]; const n = await open('leaderboard'); assert.ok(n.one('.card .loading'), 'the first time: that it is coming'); await n.go();
    [LB._remote, LB._remoteAt] = [{ builtAt: at - 40 * 60000, remote: true, lite: true, rows: [row(1, 50)] }, at - 5 * 60000]; const p = await open('leaderboard'); assert.equal(ranked(p), '1', 'before any answer'); assert.deepEqual(asked, [LITE]);
    await answer({ [LITE]: { builtAt: at, rows: [row(1, 50), row(2, 900)] } }); assert.equal(ranked(p), '21', 'not only at the next look, in half a minute'); await p.go();
    const q = await open('leaderboard'); assert.equal(ranked(q), '21'); assert.deepEqual(asked, [], 'once a minute'); mock.timers.tick(30000); mock.timers.tick(31000); await settle(); assert.deepEqual(asked, [LITE]); const late = [...waiting]; await q.go();
    MD.router.setParams = () => { written++; }; files = { [LITE]: { builtAt: at + 60000, rows: [row(2, 900)] } }; for (const f of late) f(); await settle(); assert.equal(LB._remote.builtAt, at + 60000); assert.equal(written, 0);
  } finally { globalThis.matchMedia = media; MD.router.setParams = setParams; [LB._remote, LB._remoteAt] = was; files = {}; }
});

test('Predict puts its tiles in even rows as it draws them, not a moment later', async () => {
  const p = await open('predict'); assert.deepEqual(balanced, []);
  await answer({ 'data/predict.json': { v: 1, builtAt: Date.now(), agg: MD.predict.aggregate([]) } });
  assert.equal(p.all('.stats .stat').length, 8); assert.deepEqual(balanced, [8]);
  await p.go();
});

test('a bettor\'s page does the same', async () => {
  const P = MD.predict, was = { live: P.live, snapshotFile: P.snapshotFile, loadSnapshot: P.loadSnapshot }, me = '0x' + 'a'.repeat(40), t = Date.now() - 864e5;
  const bet = P.norm({ predictionId: 'b1', predictor: me, counterparty: '0x' + '1'.repeat(40), predictorCollateral: '10000000000000000000', counterpartyCollateral: '20000000000000000000', createdAt: new Date(t).toISOString(), pickConfig: { pickConfigId: 'pc', picks: [{ conditionId: 'c', predictedOutcome: 'YES', condition: { question: 'Question?', endTime: Math.floor(t / 1000) + 9e5 } }] } });
  const file = JSON.parse(JSON.stringify({ address: me, builtAt: Date.now(), newest: 1, truncated: false, predictions: [P.slim(bet)], trades: [] })); Object.assign(P, { live: async () => false, snapshotFile: async () => file, loadSnapshot: async () => null });
  const el = tab.document.createElement('div'), left = new AbortController(); tab.document.body.appendChild(el); balanced.length = 0;
  try { await P.renderBettor(el, me, { signal: left.signal, onCleanup() {} }); } finally { Object.assign(P, was); left.abort(); }
  const n = el.querySelectorAll('.stats .stat').length; assert.ok(n >= 6, n + ' tiles'); assert.deepEqual(balanced, [n]); el.remove();
});

test('an account asks for its own figures before the scripts and data of its Predict line', async () => {
  const A = MD.api, address = '0x' + '1'.repeat(40), late = [], was = { ...A }, slow = () => new Promise((_, no) => late.push(no));
  Object.assign(A, { subaccountsOf: async () => [{ id: 's1', account: address, createdAt: Date.now() - 864e5 }], ref: async () => ({ byId: {}, active: [], products: [], tokens: [] }), balances: slow, openPositions: slow, openOrders: slow, pendingOrders: slow, totalVolume: slow });
  const p = await open('account', { address }); assert.ok(p.one('.state-card .empty .loading'), 'the card stands, its figures to come'); assert.ok(late.length); assert.equal(groups.includes('predict'), false);
  console.error = () => {}; for (const no of late) no(new Error('no answer')); await settle(); assert.ok(groups.includes('predict'), 'then the line, also when the figures did not come');
  Object.assign(A, was); await p.go();
});

test('css/app.css has the places the pages keep', () => {
  for (const rule of [/\.soon \{ visibility: hidden; \}/, /\.card \.tall-list:has\(> \.empty > \.loading\) \{ min-height: 100vh; \}/, /\.card-head \.seg-box:empty \{ width: \d+px; height: \d+px; \}/, /\.state-card > \.empty:has\(> \.loading\) \{ min-height: \d+px; \}/, /\.app:has\(> \.rail:empty\) \{ --rail: var\(--rail-min\); \}/, /\.home-body \.five > \.empty:has\(> \.loading\) \{ min-height: \d+px; \}/]) assert.match(css, rule);
  // Home's buttons: each that gets its figure later (js/pages/home.js) has the width of one from the start, whether its link
  // is '#/dashboard' or '/dashboard' (the published site)
  const home = fs.readFileSync(path.join(repo, 'js/pages/home.js'), 'utf8'), chips = Object.fromEntries([...home.matchAll(/\bgo\('(\w+)', '(#\/\w+)'/g)].map((m) => [m[1], m[2]])); assert.match(css, /\.n:empty::after \{ visibility: hidden; \}/);
  for (const key of ['dash', 'lb', 'pred', 'copy']) { assert.ok(home.includes(`setFig('${key}'`), key); assert.ok(css.includes(`.hero .quick [href$="${chips[key].slice(1)}"] .n:empty::after { content: ' · `), key); }
  // the letters drawn until the site's font is there are as wide and as high as its own
  assert.equal((css.match(/font-family: "Geist stand-in";/g) || []).length, 2); assert.match(css, /--font: "Geist", "Geist stand-in",/);
  assert.ok(Number(/\.five > \.empty:has\(> \.loading\) \{ min-height: (\d+)px/.exec(css)[1]) >= 200 && Number(/\.five > \.empty:has\(> \.loading\) \{ min-height: (\d+)px/.exec(css)[1]) <= 260, 'five rows and their heads: 227 px');
  for (const m of css.matchAll(/stand-in";[^}]*size-adjust: ([\d.]+)%; ascent-override: ([\d.]+)%; descent-override: ([\d.]+)%/g)) { assert.ok(Math.abs((m[1] * m[2]) / 100 - 100.5) < 0.3, m[0]); assert.ok(Math.abs((m[1] * m[3]) / 100 - 29.5) < 0.3, m[0]); }
  // and its figures as wide as Geist Mono's, 0.6 em each: Consolas has 1126 of 2048 (a tenth less, and every table's columns moved)
  const mono = [...css.matchAll(/font-family: "Geist Mono stand-in";[^}]*local\("Consolas[^}]*size-adjust: ([\d.]+)%/g)].map((m) => Number(m[1])); assert.equal(mono.length, 2); for (const x of mono) assert.ok(Math.abs((x / 100) * (1126 / 2048) - 0.6) < 0.0005, x + '%'); assert.match(css, /--mono: "Geist Mono", "Geist Mono stand-in", Menlo,/);
});
