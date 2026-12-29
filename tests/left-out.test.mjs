// A wallet the site leaves out (U.EXCLUDED in js/util.js) is on none of its pages, also where the published files are from
// before it was put on the list and where this browser had kept it: two wallets of the invented exchange (tests/_world.mjs)
// are left out, one with positions, stops and trades, one that was liquidated, and every page that lists accounts is read
// for them, tooltips and links too.
process.env.TZ = 'UTC';
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { page } from './_dom.mjs';
import { load, root as repo } from './_load.mjs';
import { liteOf } from '../scripts/build-pages.mjs';
import { levelsOf } from '../scripts/build-snapshot.mjs';
import { NOW, answer, accounts } from './_world.mjs';

const tab = page(); mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: NOW }); console.warn = () => {};
Object.assign(location, { hostname: 'localhost', href: 'http://localhost/' });
Object.assign(globalThis, { scrollTo() {}, requestAnimationFrame: (f) => setTimeout(f, 16), WebSocket: class { constructor() { this.readyState = 0; } send() {} close() {} } });
const MD = load([...fs.readFileSync(path.join(repo, 'index.html'), 'utf8').matchAll(/<script(?: defer)? src="(js\/[^"?]+)"/g)].map((m) => m[1])), { api: A, analytics: AN, router: R, util: U } = MD;
const files = {}; let asked = [], noList = false;   // noList: the list of accounts gets no answer; 'cut': one that says there is more, not how to ask for it
globalThis.fetch = async (url, o) => {
  const f = /^(data\/[^?]+)/.exec(String(url)); asked.push(String(url)); const list = noList && /\/subaccount\/all/.test(String(url)); if (list && noList !== 'cut') throw new TypeError('no answer'); const b = f ? files[f[1]] : list ? { data: [], hasNext: true } : answer(String(url), o), t = JSON.stringify(b === undefined ? null : b);
  return { ok: b !== undefined, status: b === undefined ? 404 : 200, statusText: '', headers: { get: (k) => (/content-type/i.test(k) ? 'application/json' : null) }, text: async () => t, json: async () => JSON.parse(t) };
};
const turn = async (n = 20) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); }, pass = async (s) => { for (let i = 0; i < s * 4; i++) { mock.timers.tick(250); await turn(2); } await turn(); };
const root = tab.document.createElement('div'); tab.document.body.appendChild(root); R.root = root;
const go = async (hash, s = 4) => { asked = []; A.clearCache(''); Object.assign(R.pages.leaderboard, { _remote: undefined, _remoteAt: 0 }); location.hash = hash; R.current = null; R.dispatch(); await turn(); await pass(s); };
/** All a page says, its tooltips, links and data attributes among it */
const all = (el = root) => el.querySelectorAll('*').concat(el).flatMap((x) => x.getAttributeNames().map((k) => x.getAttribute(k))).concat(el.textContent).join('\n').toLowerCase();

const [main, fast, loser, young] = accounts, OUT = [main, loser], traces = OUT.flatMap((a) => [a.account, a.account.slice(0, 6), a.id]);
/** The published files, made by the builders before the wallets were left out */
const made = async (p) => { let out, bad; p.then((r) => { out = r; }, (e) => { bad = e; }); for (let i = 0; i < 4000 && !out && !bad; i++) { mock.timers.tick(5); await turn(1); } if (!out) throw bad || new Error('an answer does not come'); return out; };
const ref = await A.ref(), prices = await A.marketPrices(ref.active.map((p) => p.id)), rows = []; for (const sa of accounts) rows.push(await made(AN.buildLeaderboardRow(sa, ref, prices, {})));
files['data/leaderboard.json'] = { builtAt: NOW - 10 * 60000, dataAt: NOW - 12 * 60000, rows, partial: false, accounts: rows.length, failed: 0, skipped: 0, carried: 0, missing: 0 };
files['data/leaderboard-lite.json'] = JSON.parse(liteOf(JSON.stringify(files['data/leaderboard.json'])));
files['data/levels.json'] = Object.assign((await made(levelsOf(rows, ref))).file, { builtAt: NOW - 10 * 60000 });
const gone = (where) => { const t = all(); for (const x of traces) assert.ok(!t.includes(x.toLowerCase()), `${where}: ${x.slice(0, 6)}…`); };

test('the invented pages do name them as long as they are not left out', async () => {
  for (const [hash, a] of [['#/leaderboard', main], ['#/leaderboard', loser], ['#/dashboard', loser], ['#/market/btc-usd', main]]) { await go(hash); assert.ok(all().includes(a.id), `${hash}: ${a.id}`); }
});

test('left out: on no list, map, tape, chip or link of any page, though the published files and this browser still have them', async () => {
  for (const a of OUT) U.EXCLUDED.add(a.account);
  tab.store.set('md.recentSearches', JSON.stringify([main.account, 'https://meridian.thedatahub.xyz/account?address=' + loser.account, young.account])); tab.store.set('md.lastAccount', JSON.stringify({ address: main.account, sub: main.id }));
  tab.store.set('md.favorites.v1', JSON.stringify([main, fast].map((a) => ({ subaccountId: a.id, address: a.account, addedAt: NOW - 864e5 })))); tab.store.set('md.bettors.v1', JSON.stringify([{ address: main.account, addedAt: NOW - 864e5 }]));
  for (const hash of ['#/', '#/leaderboard', '#/favorites', '#/copytrade', '#/status', '#/dashboard', '#/market/btc-usd', '#/market/eth-usd']) {
    await go(hash); if (hash === '#/leaderboard' || hash === '#/favorites') assert.ok(all().includes(fast.id), hash + ': the others are there');
    for (const b of root.querySelectorAll('[aria-expanded="false"]')) b.click(); await pass(6); gone(hash);   // (the maps are closed at first)
    for (const a of OUT) assert.deepEqual(asked.filter((u) => u.includes(a.id)), [], hash + ': nothing is asked about it');
  }
  assert.ok(MD.recent.list().includes(young.account) && MD.recent.list().length === 1, 'the recent searches');
});

test('left out: a list built in the browser neither reads nor counts them, and their own pages say that they are not shown', async () => {
  const kept = files['data/leaderboard.json'], lite = files['data/leaderboard-lite.json']; delete files['data/leaderboard.json']; delete files['data/leaderboard-lite.json']; const P = R.pages.leaderboard; P._mem = undefined;
  try {
    await go('#/leaderboard'); const b = root.querySelectorAll('button').find((x) => /^Build|^Update/.test(x.textContent.trim())); b.click(); await pass(30);
    const c = P.cache(true); assert.equal(c.accounts, accounts.length - 2); assert.equal(c.rows.length, accounts.length - 2); gone('a build in the browser'); for (const a of OUT) assert.deepEqual(asked.filter((u) => u.includes(a.id)), []);
  } finally { files['data/leaderboard.json'] = kept; files['data/leaderboard-lite.json'] = lite; }
  for (const hash of ['#/account?address=' + main.account, '#/account?sub=' + main.id, '#/copytrade/sim?address=' + main.account, '#/tax?address=' + main.account]) { await go(hash); assert.match(root.textContent, /This account is not shown on this site/, hash); }
});

test('left out: also when the list of accounts could not be read at first, and is read later', async () => {
  const table = () => root.querySelectorAll('table').find((x) => /Cause/.test(x.textContent) && /Liq\. price/.test(x.textContent));
  for (const how of ['cut', true]) {
    await pass(400); noList = how; try { await go('#/market/eth-usd'); } finally { noList = false; }
    assert.match(table().textContent, /—LONG/, how + ': the liquidation, without its account'); gone('while nobody can tell whose it is');
    await pass(how === 'cut' ? 430 : 190); gone('the list was read since'); assert.ok(asked.some((u) => /\/subaccount\/all/.test(u))); assert.ok(!table() || !/LONG/.test(table().textContent), 'and now it is known to be left out');
  }
});
