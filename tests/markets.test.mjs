// A market's page (js/pages/market.js) and the two maps it shares with the Dashboard (js/markets.js), on the invented
// exchange (tests/_world.mjs): the maps stand from data/levels.json before the exchange has answered for one account, then
// only the accounts that hold something are read again; without the file those are read first; and a market has its page
// under every name of it, also one the site has never heard of. What the pages say, word for word, is in tests/golden/.
process.env.TZ = 'UTC';
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { page } from './_dom.mjs';
import { load, root as repo } from './_load.mjs';
import { levelsOf } from '../scripts/build-snapshot.mjs';
import { marketPage } from '../scripts/build-pages.mjs';
import { NOW, answer, accounts } from './_world.mjs';

const tab = page(); mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: NOW }); console.warn = () => {};
Object.assign(location, { hostname: 'localhost', href: 'http://localhost/' });
Object.assign(globalThis, { scrollTo() {}, requestAnimationFrame: (f) => setTimeout(f, 16), WebSocket: class { constructor() { this.readyState = 0; } send() {} close() {} } });
globalThis.history = { state: null, replaceState(s, _, u) { this.state = s; if (u) location.hash = u; }, pushState() {} };
const MD = load([...fs.readFileSync(path.join(repo, 'index.html'), 'utf8').matchAll(/<script(?: defer)? src="(js\/[^"?]+)"/g)].map((m) => m[1])), { api: A, router: R, util: U } = MD;

// the exchange: asked: every address read, held: those that get no answer for now (hold), said(json): changes what it says
const files = {}; let asked = [], held = null, free = () => {}, said = (t) => t, url0 = (u) => u;
globalThis.fetch = async (url, o) => {
  const f = /^(data\/[^?]+)/.exec(String(url)); asked.push(f ? f[1] : String(url).replace(/^https:\/\/\w+\.meridian\.xyz/, '')); if (!f && held && held.re.test(String(url))) await held.until;
  if (o && o.signal && o.signal.aborted) throw new DOMException('Aborted', 'AbortError');
  const b = f ? files[f[1]] : answer(url0(String(url)), o), t = said(JSON.stringify(b === undefined ? null : b)); return { ok: b !== undefined, status: b === undefined ? 404 : 200, statusText: '', headers: { get: (k) => (/content-type/i.test(k) ? 'application/json' : null) }, text: async () => t, json: async () => JSON.parse(t) };
};
const hold = (re) => { held = { re, until: new Promise((ok) => { free = ok; }) }; }, let1 = () => { held = null; free(); };
const turn = async (n = 30) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); }, pass = async (s) => { for (let i = 0; i < s * 4; i++) { mock.timers.tick(250); await turn(2); } await turn(); };
const ref = await A.ref(), rows = accounts.map((sa, i) => ({ sid: sa.id, account: sa.account, openCount: [3, 1, 1, 0, 0][i], inactive: i === 4 || undefined, stats: { all: {} } }));
const file = Object.assign((await levelsOf(rows, ref)).file, { builtAt: NOW - 10 * 60000 }), HELD = rows.filter((r) => r.openCount).map((r) => r.sid), NONE = rows[3].sid;
/** The reads of accounts (their orders, positions and balances) since the last look: how many, of whom */
const reads = () => { const l = asked.filter((u) => /^\/v1\/(order|position|subaccount\/balance)\?/.test(u)); return { n: l.length, of: new Set(l.map((u) => /subaccountId=([\w-]+)/.exec(u)[1])) }; };

const root = tab.document.createElement('div'); tab.document.body.appendChild(root); R.root = root; const threw = [], e0 = console.error; console.error = (e) => { if (!(e instanceof A.ApiError)) threw.push(String((e && e.stack) || e).split('\n').slice(0, 2).join(' ')); };
const go = async (hash, s = 2) => { location.hash = hash; asked = []; R.dispatch(); await turn(); if (s) await pass(s); };
const text = (el = root) => el.textContent.replace(/\s+/g, ' '), card = (title) => root.querySelectorAll('.card').find((c) => { const h2 = c.querySelector('h2'); return h2 && h2.textContent.trim() === title && !c.querySelector('.card'); }), map = (title) => card(title).querySelector('.smap-body'), press = async (b) => { b.click(); await turn(); };
/** The levels a map lists, and how many dots are on it */
const levels = (title) => [map(title).querySelectorAll('.lvl').map(text), map(title).querySelectorAll('button.ldot').length];
/** Each test starts as a visitor does who has just opened the site: the maps know nothing yet */
const fresh = (name, f) => test(name, async () => {
  mock.timers.setTime(NOW); load(['js/markets.js', 'js/pages/dashboard.js', 'js/pages/market.js']); A.clearCache(''); tab.store.clear(); Object.assign(R.pages.leaderboard, { _remote: null, _remoteAt: 0, _mem: null }); files['data/leaderboard.json'] = { builtAt: NOW - 10 * 60000, rows, accounts: rows.length }; files['data/levels.json'] = file; delete files['data/leaderboard-lite.json']; held = null; threw.length = 0; location.hash = '#/'; R.current = null;
  try { await f(); assert.deepEqual(threw, []); } finally { if (R.ctx) { R.ctx.abort.abort(); for (const c of R.ctx.cleanup.splice(0)) c(); R.ctx.done = true; } held = null; free(); said = (t) => t; url0 = (u) => u; U.clear(root); await turn(); }
});

fresh('the Dashboard\'s maps are closed at first and read nothing; opened, they stand before the exchange has answered for one account, and then read who holds something and nobody else', async () => {
  await go('#/dashboard'); assert.ok(!asked.some((u) => /levels\.json/.test(u))); assert.equal(reads().n, 0); assert.ok(!card('Stop map').classList.contains('open') && !card('Liquidation map').classList.contains('open'));
  hold(/\/v1\/(order|position|subaccount\/balance)\?/); asked = []; await press(card('Stop map').querySelector('.toggle-head'));
  assert.match(text(map('Stop map')), /accounts with an open position at 12:20 \(10m ago\)/, 'whose levels, and of when'); const first = levels('Stop map'), liq = levels('Liquidation map'); assert.ok(first[0].length === 2 && first[1] === 2 && liq[1] === 1, JSON.stringify([first, liq]));
  let1(); await pass(2); const r = reads(); assert.deepEqual([...r.of].filter((x) => !HELD.includes(x)), [MD.analytics.LIQUIDATOR_SID]); assert.ok(r.n <= 4 * HELD.length + 1, r.n + ' reads'); assert.match(text(map('Stop map')), /accounts with an open position at 12:20, read again at 12:30:0/);
  assert.deepEqual(levels('Stop map'), first, 'the file says what the exchange says'); assert.deepEqual(levels('Liquidation map'), liq);
  asked = []; await press(card('Liquidation map').querySelector('.toggle-head')); await pass(2); assert.equal(reads().n, 0, 'the other map stands on the same levels'); await press(card('Liquidation map').querySelector('.toggle-head'));
  asked = []; await pass(125); assert.ok(reads().n > 0 && reads().n <= 4 * HELD.length + 1, 'again every two minutes, the same ones'); assert.ok(!reads().of.has(NONE)); await press(card('Stop map').querySelector('.toggle-head')); asked = []; await pass(130); assert.equal(reads().n, 0, 'closed again: nothing');
});

fresh('a level lists its accounts when it is opened, not before: strangers with thousands of stops each would be hundreds of thousands of lines nobody sees', async () => {
  await go('#/dashboard'); await press(card('Stop map').querySelector('.toggle-head')); await pass(2); const lines = () => root.querySelectorAll('.smap-detail').map((d) => d.childNodes.length), one = map('Stop map').querySelector('.lvl');
  assert.ok(lines().length && lines().every((n) => n === 0), String(lines())); await press(one); const n = lines(); assert.ok(n[0] > 0); assert.match(text(map('Stop map').querySelector('.smap-detail')), /0x/); await press(one); await press(one); assert.deepEqual(lines(), n, 'opened again it lists each once');
});

fresh('an open map reads again every two minutes while it is on the screen, and nothing while nobody sees it', async () => {
  const trade = (...sids) => A.ws.route({ e: 'TradeFill', t: U.now(), data: { s: 'ETHUSD', t: U.now(), d: [{ id: 'm' + U.now(), sd: 0, sz: '1', px: '3100', sids }] } });
  const LQ = MD.analytics.LIQUIDATOR_SID, who = () => [...reads().of].filter((x) => x !== LQ).sort(), next = async (s = 124) => { asked = []; await pass(s); return who(); }, same = HELD.slice().sort();
  await go('#/dashboard'); const c = card('Stop map'), line = () => text(map('Stop map').querySelector('.card-head')); await press(c.querySelector('.toggle-head')); await pass(2); const found = levels('Stop map');
  // what is known stays to be read meanwhile, with its time, and how far the new reading is stands behind it
  hold(/\/v1\/position\?/); assert.deepEqual(await next(), same); assert.match(line(), /at 12:20, read again at 12:30:0\d · reading them again…/); assert.deepEqual(levels('Stop map'), found); let1(); await pass(1); assert.match(line(), /read again at 12:32:\d\dRescan$/);
  // who has traded since is read once more, on either side of the trade; one that cannot be read keeps its levels and is counted
  trade(HELD[0], NONE); assert.deepEqual(await next(), [...HELD, NONE].sort()); assert.deepEqual(await next(), same);
  url0 = (u) => (u.includes(HELD[0]) && /\/v1\/position\?/.test(u) ? 'https://api.meridian.xyz/v1/none' : u); assert.deepEqual(await next(), same); assert.match(line(), /^1 account could not be read · /); assert.deepEqual(levels('Stop map'), found); url0 = (u) => u;
  // scrolled away, or in a hidden tab: nothing; seen again: at once, when the last reading is over two minutes old
  tab.sight(c, false); assert.deepEqual(await next(600), []); tab.sight(c, true); assert.deepEqual(await next(2), same); assert.doesNotMatch(line(), /could not/); tab.sight(c, false); tab.sight(c, true); assert.deepEqual(await next(2), []);
  tab.hide(true); assert.deepEqual(await next(300), []); tab.hide(false); assert.deepEqual(await next(2), same);
  // an exchange that does not answer is asked every two minutes, not every time it is looked whether a reading is due
  url0 = (u) => (/\/v1\/position\?/.test(u) ? 'https://api.meridian.xyz/v1/none' : u); asked = []; await pass(600); const n = asked.filter((u) => /\/v1\/position\?/.test(u)).length; assert.ok(n > 0 && n <= 5 * 3 * HELD.length, n + ' reads of positions in ten minutes'); assert.deepEqual(levels('Stop map'), found);
});

fresh('a map left open is open again when the reader is back within two minutes; on a later visit both are closed, as at first', async () => {
  const open = () => ['Stop map', 'Liquidation map'].map((t) => card(t).classList.contains('open')); await go('#/dashboard'); await press(card('Stop map').querySelector('.toggle-head')); await pass(2);
  await go('#/market', 60); await go('#/dashboard'); assert.deepEqual(open(), [true, false]); await go('#/market', 125); await go('#/dashboard', 5); assert.deepEqual(open(), [false, false]); assert.equal(reads().n, 0);
});

fresh('without the file the accounts that held a position in the leaderboard are read first and drawn before the others', async () => {
  files['data/leaderboard-lite.json'] = files['data/leaderboard.json']; delete files['data/leaderboard.json'];   // (who held one is in the light list too)
  delete files['data/levels.json']; await go('#/dashboard'); hold(new RegExp(NONE)); await press(card('Stop map').querySelector('.toggle-head')); await pass(1);
  assert.deepEqual([...reads().of].sort(), [...HELD, NONE, MD.analytics.LIQUIDATOR_SID].sort()); assert.match(text(map('Stop map')), /Reading the others…/); assert.ok(levels('Stop map')[1] >= 2, 'drawn while the others are read'); assert.ok(!reads().of.has(rows[4].sid), 'one that never held anything is not asked');
  let1(); await pass(1); assert.match(text(map('Stop map')), /4 of 5 accounts checked \(1 skipped: empty and never traded in the last snapshot\)/); asked = []; await pass(125); assert.deepEqual([...reads().of].sort(), [...HELD, MD.analytics.LIQUIDATOR_SID].sort(), 'from then on those that hold something');
});

fresh('levels of over two hours ago are shown with their age, marked, and then every account is read', async () => {
  files['data/levels.json'] = { ...file, builtAt: NOW - 3 * 3600000 }; await go('#/dashboard'); hold(/\/v1\/(order|position)\?/); await press(card('Liquidation map').querySelector('.toggle-head')); const m = map('Liquidation map');
  assert.match(text(m), /accounts with an open position at 09:30 \(3h ago\)/); assert.equal(m.querySelector('.stale-note').hidden, false); assert.ok(levels('Liquidation map')[1] >= 1); let1(); await pass(2); assert.ok(reads().of.has(NONE)); assert.match(text(m), /4 of 5 accounts checked/);
  // the file is asked for again half an hour later; while it is still the old one, what was read since stays
  tab.sight(card('Liquidation map'), false); for (let i = 0; i < 40; i++) { mock.timers.tick(60000); await turn(3); } asked = []; tab.sight(card('Liquidation map'), true); await pass(3); assert.ok(asked.some((u) => /levels\.json/.test(u))); assert.match(text(m), /every account checked at 12:30, read again at 13:1/); assert.ok(!reads().of.has(NONE), 'only who holds something is read again');
});

fresh('a market\'s page: its own map from the file, no account read until asked; and from the Dashboard with its maps open it opens as well', async () => {
  await go('#/dashboard'); await press(card('Stop map').querySelector('.toggle-head')); await pass(2); await go('#/market/eth-usd'); assert.match(text(), /Ethereum ETH-USD/); assert.ok(card('Stop map') && card('Largest longs')); assert.equal(reads().n, 0, 'the levels are here already');
  assert.match(text(card('Largest longs')), /1 account · \$3,100.*0xb2b2…b2b2\$3,1003,080\.0\+\$20/); assert.equal(map('Stop map').querySelectorAll('.lmap-row').filter((x) => !x.classList.contains('axis')).length, 1, 'one market, one line'); assert.equal(map('Stop map').querySelector('.lmap-name'), null);
  for (const t of ['Largest longs', 'Largest shorts', 'Liquidations']) assert.ok(card(t).querySelector('.tbl-wrap').classList.contains('half'), t + ' beside another card: a table on a laptop, where it fits');
  const conn = () => text(root.querySelector('.conn')); A.ws.setStatus('closed'); assert.equal(conn(), 'connecting', 'no "closed" beside the market\'s own hours'); await pass(12); A.ws.setStatus('closed'); assert.match(conn(), /^prices at 12:30:0/);
  asked = []; await press(map('Stop map').querySelectorAll('button').find((b) => /Read again/.test(b.textContent))); await pass(1); const r = reads(); assert.deepEqual([...r.of].sort(), [HELD[0], HELD[1], MD.analytics.LIQUIDATOR_SID].sort(), 'those with a position or a stop in this market'); assert.match(text(map('Stop map')), /read again at 12:30/);
});

fresh('a market\'s page left open takes the next file of the levels, and reads no account for it', async () => {
  await go('#/market/eth-usd'); assert.match(text(map('Stop map')), /at 12:20 \(10m ago\)/); asked = []; files['data/levels.json'] = { ...file, builtAt: NOW + 20 * 60000, rows: file.rows.slice(0, 1) };
  for (let i = 0; i < 34; i++) { mock.timers.tick(60000); await turn(); } assert.match(text(map('Stop map')), /at 12:50 \(1\dm ago\)/); assert.match(text(map('Liquidation map')), /at 12:50/); assert.doesNotMatch(text(card('Largest longs')), /0xb2b2/, 'one that is not in it holds nothing any more'); assert.equal(asked.filter((u) => /levels\.json/.test(u)).length, 1); assert.equal(reads().n, 0);
});

fresh('a market\'s page asks for a fraction of what the Dashboard asks', async () => {
  const count = async (hash) => { A.clearCache(''); await go(hash, 125); return asked.length; }, one = await count('#/market/eth-usd'), all = await count('#/dashboard'); assert.ok(one < all * 0.6, `${one} requests in two minutes, the Dashboard ${all}`);
  await go('#/', 0); A.clearCache(''); await go('#/market/eth-usd', 0); assert.equal(asked.filter((u) => /\/v1\/order\/trade/.test(u)).length, 1, 'the trades of this market alone');
});

fresh('without the file a market\'s page stands all the same, says what is missing and reads the accounts with a position when asked', async () => {
  delete files['data/levels.json']; await go('#/market/eth-usd'); assert.match(text(), /Ethereum ETH-USD.*3,100/); assert.equal(reads().n, 0); assert.match(text(card('Largest longs')), /could not be loaded/);
  assert.match(text(map('Stop map')), /The levels the site reads every half hour could not be loaded/); await press(map('Stop map').querySelectorAll('button').find((b) => /Read them from the exchange/.test(b.textContent))); await pass(2);
  assert.deepEqual([...reads().of].sort(), [...HELD, MD.analytics.LIQUIDATOR_SID].sort()); assert.match(text(card('Largest longs')), /1 account · \$3,100/); assert.ok(levels('Stop map')[1] >= 1);
});

fresh('one market, one address: any name of it leads there; closed for trading or unknown: said, with those that are open', async () => {
  for (const [at, to] of [['ETH', 'eth-usd'], ['gold', 'xau-usd'], ['ETHUSD', 'eth-usd'], ['s%26p500', 'spy-usd']]) { await go('#/market/' + at); assert.equal(location.hash, '#/market/' + to, at); assert.doesNotMatch(text(), /has no market/); }
  await go('#/market/eth-usd'); const made = marketPage({ ticker: 'ETH-USD', name: 'Ethereum' }); assert.equal(document.title, made.title + ' · MeridianDataHub (unofficial)', 'the title of its file (scripts/build-pages.mjs)'); assert.equal(U.marketPath('ETH-USD'), made.path); const links = () => root.querySelectorAll('a.mkt-link').map((a) => a.getAttribute('href'));
  await go('#/market/nonsense'); assert.match(text(), /Meridian has no market “nonsense”\..*open for trading now/); assert.equal(links().length, ref.active.length); assert.ok(links().includes('#/market/eth-usd'));
  said = (t) => t.replace(/("displayTicker":"EUR-USD"[^{}]*?"status":")ACTIVE/, '$1HALTED'); A.clearCache(''); await go('#/market/eur-usd'); assert.match(text(), /EUR-USD is not open for trading on Meridian now\./); assert.equal(links().length, ref.active.length - 1);
  said = (t) => t; await go('#/market'); assert.equal(document.title, 'Markets · MeridianDataHub (unofficial)'); assert.ok(links().length >= 4);
});

fresh('the minute\'s read of the market does not come: its open interest says of when it is, until it does', async () => {
  const tile = () => text(root.querySelectorAll('.stat').find((s) => /^Open interest/.test(s.textContent))); await go('#/market/eth-usd'); assert.match(tile(), /one side \$8\.06M · 40\.3% of the cap$/);
  hold(/\/v1\/product\?/); await pass(125); assert.match(tile(), /\$16\.12Mas of 12:30$/); let1(); await pass(62); assert.match(tile(), /of the cap$/);
});

fresh('on a phone a tap leads from the price to the positions, to either map and to the trades', async () => {
  await go('#/market/eth-usd'); const went = [], b = root.querySelectorAll('.mkt-head .ph-only button'), to = { Positions: 'Largest longs', 'Stop map': 'Stop map', 'Liq. map': 'Liquidation map', Trades: 'Latest trades' }; assert.deepEqual(b.map((x) => x.textContent), Object.keys(to));
  for (const [label, title] of Object.entries(to)) { const c = card(title), el = label === 'Positions' ? c.parentNode : c; el.scrollIntoView = () => went.push(label); await press(b.find((x) => x.textContent === label)); } assert.deepEqual(went, Object.keys(to));
});

fresh('the price goes on under a resting mouse', async () => {
  const media = globalThis.matchMedia; globalThis.matchMedia = (q) => ({ matches: /hover: hover/.test(q), addEventListener() {}, removeEventListener() {} });
  try {
    await go('#/market/eth-usd'); const now = root.querySelector('.mkt-head .now'), { matches } = now; now.matches = function (s) { return s === ':hover' || matches.call(this, s); }; assert.match(text(now), /^3,100/);
    said = (t) => t.replace(/"oraclePrice":"3100[^"]*"/g, '"oraclePrice":"3123.4"'); await pass(62); assert.match(text(now), /^3,123\.4/);
  } finally { globalThis.matchMedia = media; }
});

fresh('in a fall every liquidation is counted, also when more came in a minute than the minute\'s look brings', async () => {
  const id = ref.active.find((p) => p.displayTicker === 'ETH-USD').id, one = (i) => ({ id: 'q' + i, subaccountId: NONE, productId: id, positionId: 'x' + i, liquidationPrice: '3000', cause: 'MarkChanged', cost: '1000', positionSide: 0, createdAt: NOW - 3600000 + i * 1000 });
  let n = 2, limit = 0; url0 = (u) => { const m = /\/position\/liquidation\?limit=(\d+)/.exec(u); if (m) limit = +m[1]; return u; }; said = (t) => (/"liquidationPrice"/.test(t) ? JSON.stringify({ data: Array.from({ length: n }, (_, i) => one(i)).slice(-limit).reverse(), hasNext: n > limit }) : t);
  const tile = () => text(root.querySelectorAll('.stat').find((x) => /^Liquidated, 7 days/.test(text(x)))), looks = () => asked.flatMap((u) => { const m = /\/position\/liquidation\?limit=(\d+)/.exec(u); return m ? [+m[1]] : []; });
  await go('#/market/eth-usd'); assert.match(tile(), /2 positions/); n = 12; await pass(60); assert.match(tile(), /12 positions/); assert.deepEqual(looks(), [200, 20]); n = 57; await pass(60); assert.match(tile(), /57 positions/); assert.deepEqual(looks(), [200, 20, 20, 200]);
});

fresh('who stands on another market\'s link with the keyboard stays there when its price is written anew', async () => {
  await go('#/market/eth-usd'); const eur = () => root.querySelectorAll('.mkt-others a').find((a) => /^EUR-USD/.test(a.textContent)), was = text(eur()); eur().focus();
  said = (t) => t.replace(/"oraclePrice":"1\.17[^"]*"/g, '"oraclePrice":"1.2345"'); await pass(62); assert.notEqual(text(eur()), was); assert.ok(document.activeElement === eur());
});

fresh('what a long paid in funding lately, or received: the last 24 hours and 7 days, in one line', async () => {
  const rates = (...l) => { said = (t) => (/"chargePerUnitUsd"/.test(t) ? JSON.stringify({ data: l.map(([ago, r]) => ({ chargedAt: NOW - ago * 3600000, fundingRate1h: r, chargePerUnitUsd: '0' })), nextCursor: null }) : t); A.clearCache(''); }, line = () => text(card('Funding, last 7 days').querySelector('.card-head'));
  rates([1, '-0.0001'], [23, '-0.0001'], [30, '0.0005']); await go('#/market/eth-usd'); assert.match(line(), /a long received 0\.0200% of its value in 24 hours, paid 0\.0300% in 7 days$/);
  await go('#/'); rates([1, '0.0001'], [30, '0.0005']); await go('#/market/eth-usd'); assert.match(line(), /a long paid 0\.0100% of its value in 24 hours, 0\.0600% in 7 days$/); await go('#/'); rates(); await go('#/market/eth-usd'); assert.match(line(), /7 days$/); assert.match(text(card('Funding, last 7 days')), /No funding was charged in the last 7 days$/); assert.equal(card('Funding, last 7 days').querySelector('canvas'), null, 'no empty chart');
});

fresh('the last 7 days of a market that cannot be read are said with a way to try again; once there, a refresh that fails leaves the chart', async () => {
  const f = globalThis.fetch, c = card, seven = () => c('Price, last 7 days'); let down = true; globalThis.fetch = async (url, o) => (down && /tradingview/.test(String(url)) ? { ok: false, status: 404, statusText: '', headers: { get: () => null }, text: async () => '' } : f(url, o));
  try {
    await go('#/market/eth-usd'); assert.equal(seven().querySelector('canvas'), null); assert.ok(seven().querySelector('.error')); assert.ok(c('Funding, last 7 days').querySelector('canvas'), 'the other one stands'); down = false; await press(seven().querySelectorAll('button').find((b) => b.textContent === 'Retry')); await pass(1); assert.ok(seven().querySelector('canvas')); assert.match(text(seven()), /oracle price, hourly/);
    down = true; A.clearCache(''); await pass(605); assert.ok(seven().querySelector('canvas')); assert.match(text(seven()), /could not be read again/);
  } finally { globalThis.fetch = f; }
});

fresh('a market listed after the last deploy, which no file of the site names, has its page all the same', async () => {
  said = (t) => t.replace(/ETH/g, 'DOGE'); url0 = (u) => u.replace(/DOGE/g, 'ETH'); files['data/levels.json'] = { ...file, markets: [], rows: file.rows.map((r) => r) }; await go('#/market/doge');
  assert.equal(location.hash, '#/market/doge-usd'); assert.match(document.title, /^DOGE-USD: price, funding, open interest · /); assert.match(text(root.querySelector('.mkt-head')), /DOGE-USD.*3,100\.0.*24h.*bid 3,099\.9 \/ ask 3,100\.1/); assert.match(text(), /Largest longs.*1 account/);
});
