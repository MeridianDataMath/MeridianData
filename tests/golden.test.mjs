// The whole site on one small exchange (tests/_world.mjs): every page is opened, its switches and its sortable columns are
// pressed, and every word, figure, tooltip and link on it is compared with tests/golden/<page>.txt. A change that moves a
// figure anywhere fails here and names it. Meant? GOLDEN=write node --test tests/golden.test.mjs writes the files again;
// their diff in the commit is the list of all a visitor sees change, on every page: read it before it goes out.
process.env.TZ = 'UTC';
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { page } from './_dom.mjs';
import { liteOf } from '../scripts/build-pages.mjs';
import { load, root as repo } from './_load.mjs';
import { levelsOf } from '../scripts/build-snapshot.mjs';
import { NOW, D, answer, accounts, predictions, atBet, questions, matches, wallet, MAKER } from './_world.mjs';

const tab = page(); mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: NOW }); console.warn = () => {}; Object.defineProperty(crypto, 'getRandomValues', { value: (b) => b.fill(7) });
Object.assign(location, { hostname: 'localhost', href: 'http://localhost/' });
Object.assign(globalThis, { scrollTo() {}, requestAnimationFrame: (f) => setTimeout(f, 16), WebSocket: class { constructor() { this.readyState = 0; } send() {} close() {} } });
const MD = load([...fs.readFileSync(path.join(repo, 'index.html'), 'utf8').matchAll(/<script(?: defer)? src="(js\/[^"?]+)"/g)].map((m) => m[1])), { api: A, analytics: AN, predict: P, util: U } = MD;
const files = {}, loads = new Set(), boards = {}, json = (x) => JSON.parse(JSON.stringify(x));
globalThis.fetch = async (url, init) => {
  const f = /^(?:https?:\/\/localhost\/|\.\/)?(data\/[^?]+)/.exec(String(url)), b = !f ? answer(String(url), init) : f[1] === 'data/leaderboard-lite.json' ? JSON.parse(liteOf(JSON.stringify(files['data/leaderboard.json']))) : files[f[1]]; if (f) loads.add(f[1]); if (!f && b == null) throw new TypeError('Failed to fetch');
  const t = JSON.stringify(b === undefined ? null : b); return { ok: b !== undefined, status: b === undefined ? 404 : 200, statusText: '', headers: { get: (k) => (/content-type/i.test(k) ? 'application/json' : null) }, text: async () => t, json: async () => JSON.parse(t), arrayBuffer: async () => new TextEncoder().encode(t).buffer };
};
const turn = async (n) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); }, pass = async (s) => { for (let i = 0; i < s * 4; i++) { mock.timers.tick(250); await turn(2); } };

/** The published files, made of the same exchange by the site's own builders */
async function publish() {
  const ref = await A.ref(), prices = await A.marketPrices(ref.active.map((p) => p.id)), copy = { depth: {}, candles: AN.candleCache() }; for (const p of ref.active) copy.depth[p.id] = await A.liquidity(p.id);
  const made = async (p) => { let out, bad; p.then((r) => { out = r; }, (e) => { bad = e; }); for (let i = 0; i < 4000 && !out && !bad; i++) { mock.timers.tick(5); await turn(1); } if (!out) throw bad || new Error('an answer does not come'); return out; };
  const rows = []; for (const sa of accounts) rows.push(await made(AN.buildLeaderboardRow(sa, ref, prices, { copy, control: true })));
  const control = AN.controlOf(rows); for (const r of rows) { delete r.own; delete r.curve; }   // (the curves are the cards': none goes out)
  files['data/levels.json'] = Object.assign(json((await made(levelsOf(rows, ref))).file), { builtAt: NOW - 10 * 60000 });
  Object.assign(rows[1], { carried: true, builtAt: NOW - 5 * 3600000 });   // (a favorite whose row is from an earlier build: a state that once broke the Favorites page)
  const norms = predictions.map((p) => P.norm(p)); norms.forEach((n, i) => { const at = atBet(n, i); if (at) P.applyAtBet(n, at); });
  const agg = P.aggregate(norms, { trades: [] }), health = { complete: true, missing: 0, failed: [] }, builtAt = NOW - 10 * 60000, n = norms.length;
  files['data/leaderboard.json'] = { builtAt, dataAt: builtAt - 3 * 60000, rows, partial: false, soft: 0, control, source: 'github-actions', accounts: rows.length, failed: 0, skipped: 0, retried: 0, carried: 1, missing: 0, fullAt: builtAt, track: AN.track(rows) };
  files['data/predict.json'] = { builtAt, source: 'pc', fromSec: Math.floor(NOW / 1000) - 90 * 86400, predictions: n, apiTotal: n, preLaunch: 0, oiFrom: 'chain', competitions: [], questionsFile: 'predict-questions.json', questions: { all: 50, open: 5, settled: 45 }, agg, recentFrom: NOW - 10 * D, trades: [], tradesTotal: 0, health };
  files['data/predict-status.json'] = { builtAt, dataAt: Math.max(...norms.map((x) => x.t)), source: 'pc', predictions: n, apiTotal: n, preLaunch: 0, bettors: 3, makers: 1, questions: 50, questionsLive: 12, questionsOpen: questions.filter((q) => P.questionOpen(q, builtAt)).length, vigCoverage: 34, vigTotal: n, health };
  files['data/predict-ideas.json'] = { builtAt, criteria: P.IDEAS, ...P.ideas(norms, agg, NOW) };
  for (const who of [wallet('a1'), wallet('b2'), wallet('f6'), MAKER]) { const mine = norms.filter((x) => x.predictor === who || x.counterparty === who); files[`data/bettors/${who}.json`] = { address: who, total: mine.length, truncated: false, newest: mine.length, predictions: mine.map((x) => P.slim(x, { stx: true, vt: true })), claim: [], cash: null }; }
  files['data/predict-questions.json'] = { builtAt, questionsWithOi: questions, matches, hot: { at: builtAt, h1: [], h4: [], d1: [{ k: 'm', id: 'KXGAME-1', q: 'North vs South', cat: 'Sports', ev: 'KXGAME-1', t: NOW + 5 * 3600000, lg: 'cup', v: 240 }], d7: [], stakes: true }, tags: ['Today', 'Football'] };
  files['data/home.json'] = MD.homeSummary.build({ lb: json(files['data/leaderboard.json']), snap: json(files['data/predict.json']), status: files['data/predict-status.json'], questions, levels: files['data/levels.json'], now: NOW - 5 * 60000 });
}

// ---- a page in words: a line per block, cells between bars, a tooltip in {}, a link's address in <>, a chart as it is read out
const BLOCK = /^(DIV|P|H\d|TR|LI|SECTION|HEADER|NAV|TABLE|THEAD|TBODY|UL|OL|FOOTER|DETAILS|SUMMARY|FORM|DL|DT|DD)$/;
function words(root) {
  const out = []; let line = ''; const flush = () => { const t = line.replace(/\s+/g, ' ').trim(); if (t) out.push(t); line = ''; };
  const walk = (n, cell) => {   // (a table's row stays on one line, whatever its cells are built of)
    if (!n.tagName) { line += n.textContent; return; } if (n.hidden || n.style.display === 'none') return;
    const block = !cell && BLOCK.test(n.tagName), title = n.getAttribute('title'), href = n.tagName === 'A' ? n.getAttribute('href') : null; if (block) flush(); else if (cell && BLOCK.test(n.tagName)) line += ' '; const td = /^T[DH]$/.test(n.tagName); if (td && line) line += ' | ';
    for (const c of n.childNodes) walk(c, cell || td); if (n.tagName === 'INPUT') line += ` [${n.value || n.placeholder}]`; if (n.tagName === 'CANVAS') line += ` [${n.getAttribute('aria-label') || 'canvas'}]`;
    if (href) line += ` <${href}>`; if (title) line += ` {${title}}`; if (block) flush();
  };
  walk(root); return out;
}
const root = tab.document.createElement('div'); tab.document.body.appendChild(root); MD.router.root = root;
/** Everything the page says when opened, then what each of its switches and sortable columns changes */
async function visit(hash) {
  tab.store.clear(); tab.store.set('md.favorites.v1', JSON.stringify([{ subaccountId: accounts[1].id, address: accounts[1].account, label: 'fast', addedAt: NOW - D }])); tab.store.set('md.bettors.v1', JSON.stringify([{ address: wallet('a1'), addedAt: NOW - 20 * D }])); A.clearCache(''); P._snap = null; P._snapAt = 0;
  mock.timers.setTime(NOW); const threw = [], e0 = console.error; console.error = (e) => { if (!(e instanceof A.ApiError)) threw.push('threw ' + String((e && e.stack) || e).split('\n')[0]); };
  Object.assign(MD.router.pages.leaderboard, { _remote: undefined, _remoteAt: 0 }); loads.clear();   // (each visit is a first one)
  try {
    location.hash = hash; MD.router.current = null; MD.router.dispatch(); await turn(10); await pass(8); const out = words(root); let seen = new Set(out);
    const look = () => { const w = words(root), more = w.filter((x) => !seen.has(x)); seen = new Set(w); return more; }, pressed = new Set(), sorted = new Set();
    const keyOf = (b) => { const g = b.closest('.seg, .tabs'); return (g.getAttribute('aria-label') || '') + '/' + b.textContent.replace(/[\d,.]+/g, '').trim(); }, name = (th) => th.textContent.trim();
    const sortAll = async () => { for (let t = 0; t < root.querySelectorAll('table').length; t++) { const heads = () => { const x = root.querySelectorAll('table')[t]; return x ? x.querySelectorAll('th') : []; }, id = heads().map(name).join(); if (sorted.has(id)) continue; sorted.add(id);
      for (let c = 0; c < heads().length; c++) for (let twice = 0; twice < 2; twice++) { const th = heads()[c]; if (!th || !th.classList.contains('sortable')) continue; (th.querySelector('button') || th).click(); await turn(4); await pass(0.5); const now = heads()[c]; if (now) out.push(`> ${name(now)}, ${now.getAttribute('aria-sort')}: ` + root.querySelectorAll('table')[t].querySelectorAll('tbody tr').map((r) => (r.children[c] ? r.children[c].textContent.trim() : '')).join(' | ')); } } look(); };
    await sortAll();
    for (let n = 0; n < 80; n++) {
      const b = root.querySelectorAll('.seg button, .tabs button, .btn.primary').reverse().find((x) => !x.disabled && !x.classList.contains('on') && (x.classList.contains('primary') ? /^Run/.test(x.textContent) && !pressed.has('Run') : !pressed.has(keyOf(x)))); if (!b) break;
      pressed.add(b.classList.contains('primary') ? 'Run' : keyOf(b)); const label = b.textContent.trim(); b.click(); await turn(6); await pass(label === 'Run' ? 6 : 1.5); out.push('> ' + label, ...look()); await sortAll();
    }
    // what opens at a click: the closed parts of the page, then the first row (or line) of each table and list
    for (let n = 0; n < 12; n++) { const b = root.querySelectorAll('[aria-expanded="false"]').find((x) => !pressed.has('+' + x.textContent.slice(0, 40))); if (!b) break; pressed.add('+' + b.textContent.slice(0, 40)); b.click(); await turn(6); await pass(3); out.push('> open: ' + b.textContent.trim().slice(0, 40), ...look()); await sortAll(); }
    const lists = new Set(); for (const x of root.querySelectorAll('*').filter((e) => e.on.click && (e.tabIndex === 0 || e.getAttribute('tabindex') === '0'))) { if (!x.parentNode || lists.has(x.parentNode) || /^T[DH]$/.test(x.tagName) || !root.contains(x)) continue; lists.add(x.parentNode); const at = location.hash; x.click(); await turn(6); await pass(3); const box = document.body.querySelectorAll('.modal-bg').pop();
      out.push('> row: ' + x.textContent.trim().replace(/\s+/g, ' ').slice(0, 40) + (location.hash !== at ? ' goes to ' + location.hash : ''), ...(box ? words(box) : look())); if (box) box.querySelector('[aria-label="Close"]').click(); if (location.hash !== at) location.hash = at; }
    return out.concat(threw);
  } finally { console.error = e0; }
}

const who = accounts[0], q = `address=${who.account}&sub=${who.id}`;
const PAGES = { home: '#/', dashboard: '#/dashboard', market: '#/market/eth-usd', 'market-closed': '#/market/xau-usd', 'market-unknown': '#/market/doge-usd', leaderboard: '#/leaderboard', 'leaderboard-7d': '#/leaderboard?interval=7d', favorites: '#/favorites', account: '#/account?' + q, copytrade: '#/copytrade', simulator: '#/copytrade/sim?' + q, agent: '#/copytrade/agent', tax: '#/tax?' + q, status: '#/status',
  predict: '#/predict', 'predict-bettors': '#/predict/bettors', 'predict-questions': '#/predict/questions', 'predict-makers': '#/predict/makers', 'predict-vig': '#/predict/vig', 'predict-bettor': '#/predict/bettor?address=' + wallet('a1'), 'predict-maker': '#/predict/bettor?address=' + MAKER, 'predict-slip': '#/predict/p/' + predictions[36].predictionId, notfound: '#/notfound' };
const dir = path.join(repo, 'tests/golden'), WRITE = process.env.GOLDEN === 'write'; if (WRITE) fs.mkdirSync(dir, { recursive: true });
test('the published files are made of the exchange', async () => { await publish(); assert.equal(files['data/leaderboard.json'].rows.length, accounts.length); });
for (const [name, hash] of Object.entries(PAGES)) test(name + ': every word and figure as in tests/golden/' + name + '.txt', async () => {
  const got = await visit(hash), file = path.join(dir, name + '.txt'); boards[name] = [...loads]; if (WRITE) { fs.writeFileSync(file, got.join('\n') + '\n'); return; }
  assert.deepEqual(got, fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n').trimEnd().split('\n'));
});

test('the Leaderboard and Favorites load the light leaderboard and only that; the pages that score the copies or count them, the whole one', () => {
  const by = (f) => Object.keys(boards).filter((name) => boards[name].includes(f));
  assert.deepEqual(by('data/leaderboard-lite.json'), ['leaderboard', 'leaderboard-7d', 'favorites']); for (const name of ['copytrade', 'simulator', 'status']) assert.ok(by('data/leaderboard.json').includes(name), name);
  assert.deepEqual(by('data/leaderboard.json').filter((name) => /^leaderboard|^favorites/.test(name)), [], 'one of the two, not both');
});
