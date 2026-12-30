// Home and Favorites (js/pages/home.js, js/pages/favorites.js) on a stand-in page: what they say when a read fails, how
// the figures of a page left open stay current, and a favorite changed in another tab. And the leader alerts' card
// (js/pages/copytrade.js): its settings, and what it says when the browser stores nothing.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { page, fire } from './_dom.mjs';
import { load } from './_load.mjs';

const tab = page();
mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: Date.UTC(2026, 11, 24, 12) });   // (before the scripts: the ages keep a timer of their own)
const MD = load(['js/util.js', 'js/api.js', 'js/analytics.js', 'js/predict/api.js', 'js/predict/analytics.js', 'js/ui.js', 'js/router.js', 'js/home-summary.js', 'js/pages/leaderboard.js', 'js/pages/home.js', 'js/pages/favorites.js', 'js/copy/alerts.js', 'js/pages/copytrade.js', 'js/app.js']);
const U = MD.util, pages = MD.router.pages; console.warn = () => {};

// an exchange with one market (BTC, oracle price 100) where every account holds `cash` and, unless flat, 1 BTC long from
// 90; fail(path): which reads it refuses
const cash = {}, volume = {}, flat = new Set(); let fail = () => false, absent = false, asked = [];   // absent: a refused file of the site is not there at all; fail may give the status it refuses with
const sidOf = (u) => u.searchParams.get('subaccountId');
const answers = {
  '/v1/product': () => [{ id: 'p1', ticker: 'BTCUSD', displayTicker: 'BTC', baseTokenName: 'BTC', status: 'ACTIVE', quoteTokenAddress: '0x1', tickSize: '0.1', lotSize: '0.001', maxLeverage: 10, volume24h: '1000', openInterest: '20', takerFee: '0', makerFee: '0' }],
  '/v1/token': () => [{ id: 'usd', address: '0x1', name: 'USD' }],
  '/v1/product/market-price': () => [{ productId: 'p1', oraclePrice: '100', bestBidPrice: '99', bestAskPrice: '101' }],
  '/v1/subaccount/all': () => [1, 2, 3].map((i) => ({ id: 'n' + i, account: '0x' + String(i).repeat(40), createdAt: i })),
  '/v1/subaccount/balance': (u) => [{ subaccountId: sidOf(u), tokenId: 'usd', tokenAddress: '0x1', tokenName: 'USD', amount: String(cash[sidOf(u)] || 0), withdrawable: '0' }],
  '/v1/position': (u) => (flat.has(sidOf(u)) ? [] : [{ id: 'pos-' + sidOf(u), subaccountId: sidOf(u), productId: 'p1', side: 0, size: '1', cost: '90', realizedPnl: '0', fundingUsd: '0', positionFeeUsd: '0', totalIncreaseNotional: '90', totalIncreaseQuantity: '1', createdAt: 1, updatedAt: 1 }]),
};
const books = [1, 2, 3].map((i) => ({ account: '0x' + String(i).repeat(40), sid: 'b' + i }));
const files = { 'data/home.json': () => ({ builtAt: Date.now(), lb: { builtAt: Date.now(), cov: null, accounts: 3, copyable: 0, top: [], books }, predict: null, status: null }), 'data/leaderboard.json': () => ({ builtAt: Date.now(), rows: [] }),
  'data/leaderboard-lite.json': () => { const lb = files['data/leaderboard.json'](); return { ...lb, rows: lb.rows.map(({ curve, copy, ...row }) => row) }; } };
globalThis.fetch = async (url) => {
  const file = files[String(url)], u = file ? null : new URL(url), path = u ? u.pathname.replace(/\/$/, '') : String(url); asked.push(path + (u && sidOf(u) ? ' ' + sidOf(u) : ''));
  const no = fail(path, u), body = no ? null : file ? file() : path === '/v1/subaccount/total-volume' ? { volumeUsd: String(volume[sidOf(u)] || 5000) } : { data: answers[path](u), hasNext: false };
  return { ok: !!body, status: body ? 200 : no !== true ? no : file && !absent ? 503 : 404, statusText: '', headers: { get: (k) => (/content-type/i.test(k) ? 'application/json' : null) }, text: async () => JSON.stringify(body || {}), json: async () => body };
};
// the reads settle in promises only: let them run, on the test's own clock
const settle = async () => { for (let i = 0; i < 60; i++) await new Promise((r) => setImmediate(r)); };
const minutes = async (n) => { for (let i = 0; i < n; i++) { mock.timers.tick(60000); await settle(); } };
const open = async (name, params = {}) => {
  const root = tab.document.createElement('div'), left = new AbortController(), ends = []; tab.document.body.appendChild(root); MD.api.clearCache(''); asked = [];
  const done = pages[name].mount(root, { name, params }, { signal: left.signal, onCleanup: (f) => ends.push(f) }); await settle(); await done;
  return { root, text: () => root.textContent, row: (s) => root.querySelectorAll('tbody tr').map((r) => r.textContent).find((t) => t.includes(s)), press: (label) => { const b = root.querySelectorAll('button').find((x) => x.textContent.includes(label)); assert.ok(b, 'a button "' + label + '"'); b.click(); return settle(); }, close() { left.abort(); ends.forEach((f) => f()); root.remove(); } };
};
const run = (name, fn) => test(name, async () => {
  fail = () => false; flat.clear(); tab.store.clear(); tab.hide(false); let p = null;
  try { await fn(async (n, params) => { p = await open(n, params); return p; }); } finally { if (p) p.close(); }
});
const FAV = 'md.favorites.v1', fav = (i) => ({ subaccountId: 'f' + i, address: '0x' + String(i).padStart(2, '0').repeat(20), label: 'wallet ' + i, addedAt: Date.now() });

run('the Leaderboard shows the win rate of an account the exchange gave no figures for: the site\'s own count, by which it is ranked', async (visit) => {
  const was = files['data/leaderboard.json'], st = (more) => Object.fromEntries(['24h', '7d', '30d', 'all'].map((iv) => [iv, { pnl: 900, volume: 5000, roi: 9, twr: null, sharpe: 1, ddPct: 5, closed: null, winRate: null, ...more }]));
  const row = (i, more) => ({ sid: 's' + i, account: '0x' + String(i).repeat(40), createdAt: 1, equity: 9000 + i, balance: 9000, upnl: i, notional: 0, openCount: 0, positionsCount: 14, closedCount: 14, volumeAll: 5000, winRate: 78.57, basis: 'net', stats: st({ closed: 14, winRate: 50 }), ...more });
  files['data/leaderboard.json'] = () => ({ builtAt: Date.now(), rows: [row(1, { basis: 'own', stats: st() }), row(2, { winRate: 50 }), row(3, { winRate: 50 })] });
  try { Object.assign(pages.leaderboard, { _remote: undefined, _remoteAt: 0 }); const p = await visit('leaderboard'); assert.match(p.row('0x1111'), /78\.6%|79%/); } finally { files['data/leaderboard.json'] = was; Object.assign(pages.leaderboard, { _remote: undefined, _remoteAt: 0 }); }
});

run('an account that only withdrew: Favorites and the Leaderboard say why it is below zero without a trade, each for its own interval', async (visit) => {
  const was = files['data/leaderboard.json'], st = (pnl, more) => ({ pnl, volume: 0, roi: 0, twr: 0, sharpe: null, ddPct: 0, closed: 0, winRate: null, ...more }), WHY = 'Nothing was traded in this time: this is what Meridian charged for withdrawals';
  const row = { sid: 'f1', account: fav(1).address, createdAt: 1, equity: 1000, balance: 1000, upnl: 0, notional: 0, openCount: 0, positionsCount: 3, closedCount: 3, volumeAll: 5000, winRate: 50, basis: 'net', owed: 0, stats: { '24h': st(0), '7d': st(-1), '30d': st(-5), all: st(-7, { volume: 5000, closed: 3 }) } };
  const says = (p, figure) => p.root.querySelectorAll('tbody span').filter((x) => x.textContent === figure).map((x) => x.title).filter(Boolean).join(), again = () => Object.assign(pages.leaderboard, { _remote: undefined, _remoteAt: 0 });
  files['data/leaderboard.json'] = () => ({ builtAt: Date.now(), rows: [row] }); tab.store.set(FAV, JSON.stringify([fav(1)])); flat.add('f1'); cash.f1 = 1000;
  try {
    again(); const f = await open('favorites'); assert.equal(says(f, '-$5.00'), WHY); f.close();
    again(); const p = await visit('leaderboard'); await p.press('7d'); assert.equal(says(p, '-$1.00'), WHY); await p.press('30d'); assert.equal(says(p, '-$5.00'), WHY); await p.press('24h'); assert.equal(says(p, '$0.00'), ''); await p.press('All'); assert.equal(says(p, '-$7.00'), '', 'it traded before');
  } finally { files['data/leaderboard.json'] = was; again(); }
});

run('Leaderboard: an account that never traded and paid for its withdrawals: its tag, its return and its drawdown say so, and by its drawdown it comes after the others, though a filter finds it by it', async (visit) => {
  const LB = pages.leaderboard, was = [LB._remote, LB._remoteAt, LB._mem], media = globalThis.matchMedia, file = files['data/leaderboard.json'], WHY = 'Nothing was traded in this time: this is what Meridian charged for withdrawals';
  const row = (i, o, all) => ({ sid: 's' + i, account: '0x' + String(i).repeat(40), createdAt: Date.now() - 100 * U.DAY, equity: 5000, positionsCount: 0, closedCount: 0, volumeAll: 0, winRate: null, style: '—', basis: 'net', ...o, stats: { all: { volume: 0, closed: 0, winRate: null, sharpe: null, ...all } } });
  const rows = [row(1, {}, { pnl: -3, roi: -0.06, twr: -0.06, ddPct: 0.06 }), row(2, { positionsCount: 5, closedCount: 5, volumeAll: 5000, style: 'Swing' }, { pnl: 100, volume: 5000, closed: 5, roi: 2, twr: 2, ddPct: 4 }), row(3, {}, { pnl: 25, roi: 0.5, twr: 0.5, ddPct: 0 }), row(4, { equity: 60, positionsCount: 5, closedCount: 5, volumeAll: 500, style: 'Swing' }, { pnl: 1, volume: 500, closed: 5, roi: 2, twr: 2, ddPct: 0.5 })];
  globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} }); files['data/leaderboard.json'] = () => ({ builtAt: Date.now(), rows });
  try {
    [LB._remote, LB._remoteAt, LB._mem] = [undefined, 0, undefined]; const p = await visit('leaderboard'), heads = () => p.root.querySelectorAll('th'), at = (label) => heads().findIndex((x) => x.textContent === label);
    const line = (i) => p.root.querySelectorAll('tbody tr').find((r) => r.children.length > 1 && r.children[1].textContent.includes('0x' + String(i).repeat(4))), says = (i, label) => line(i).children[at(label)].querySelector('span').title, tag = (i) => { const c = line(i).querySelectorAll('.chip').find((x) => x.textContent === 'no trades'); return c ? c.title : null; };
    assert.equal(tag(1), 'No trades on record: its all-time PnL (-$3.00) is what Meridian charged for withdrawals'); assert.equal(tag(2), null); assert.equal(tag(3), 'No trades on record: its all-time PnL (+$25.00) is fees or funding received, not trading');
    assert.deepEqual(['PnL', 'Max DD'].map((c) => says(1, c)), [WHY, WHY]); assert.match(says(1, 'ROI'), /^Trading return .*: -0\.1%\n/); assert.equal(says(1, 'ROI').split('\n')[1], WHY); assert.match(says(2, 'ROI'), /^Trading return .*, but not their fees\): \+2\.0%$/); assert.equal(says(2, 'Max DD'), '');
    const list = (q) => q.root.querySelectorAll('tbody tr').map((r) => (r.children.length > 1 ? r.children[1].textContent.match(/0x(\d)/)[1] : r.textContent));
    heads()[at('Max DD')].click(); await settle(); assert.deepEqual(list(p), ['3', '2', 'Under $100 of capital, or nothing but fees of withdrawals, in this interval', '1', '4'], 'the $3 it paid are no drawdown to rank by'); assert.equal(line(1).querySelector('.medal'), null); assert.match(line(1).textContent, /0\.06%/, 'the figure stays'); p.close();
    assert.deepEqual(list(await visit('leaderboard', { 'max.ddPct': '1' })).sort(), ['1', '3', '4'], 'every account whose figure is under 1%');
  } finally { files['data/leaderboard.json'] = file; globalThis.matchMedia = media; [LB._remote, LB._remoteAt, LB._mem] = was; }
});

run('Favorites reads its figures again every minute, says how old they are, and rests while the tab is hidden', async (visit) => {
  tab.store.set(FAV, JSON.stringify([fav(1), fav(2)])); cash.f1 = 1000; cash.f2 = 2000;
  const p = await visit('favorites');
  assert.match(p.row('wallet 1'), /\$1,010\.00/); assert.match(p.text(), /updated 0s ago/);
  cash.f1 = 500; await minutes(1);
  assert.match(p.row('wallet 1'), /\$510\.00/); assert.match(p.row('wallet 2'), /\$2,010\.00/); assert.match(p.text(), /updated 0s ago/);
  tab.hide(true); asked = []; cash.f1 = 700; await minutes(5); assert.equal(asked.length, 0, 'nothing is read for nobody'); assert.match(p.text(), /updated 5m ago/);
  tab.hide(false); await settle(); assert.match(p.row('wallet 1'), /\$710\.00/, 'back: read at once');
});

run('Favorites: a read that fails keeps the row with its age and the reason, and the next one takes the mark off', async (visit) => {
  tab.store.set(FAV, JSON.stringify([fav(1), fav(2)])); cash.f1 = 1000; cash.f2 = 2000;
  const p = await visit('favorites');
  fail = (path, u) => path === '/v1/subaccount/balance' && sidOf(u) === 'f1'; cash.f2 = 3000; await minutes(2);
  assert.match(p.row('wallet 1'), /2m ago \$1,010\.00/, 'its last figures, marked'); assert.match(p.row('wallet 2'), /\$3,010\.00/); assert.doesNotMatch(p.text(), /last refresh failed/);
  assert.match(p.root.querySelector('.aged').title, /last read of this account failed/);
  fail = (path) => path === '/v1/product/market-price'; await minutes(1);
  assert.match(p.row('wallet 2'), /\$3,010\.00/, 'no prices: the table stays'); assert.match(p.text(), /updated 1m ago · the last refresh failed/);
  await p.press('Refresh'); assert.match(p.row('wallet 1'), /\$1,010\.00/, 'by hand too');
  fail = () => false; cash.f1 = 900; await minutes(1);
  assert.match(p.row('wallet 1'), /\$910\.00/); assert.equal(p.root.querySelector('.aged'), null); assert.doesNotMatch(p.text(), /failed/);
});

run('Favorites: nothing read yet is an error, with a Retry, and the page tries again by itself', async (visit) => {
  tab.store.set(FAV, JSON.stringify([fav(1)])); cash.f1 = 1000; fail = (path) => path === '/v1/product/market-price';
  const p = await visit('favorites'); assert.equal(p.row('wallet 1'), undefined); assert.ok(p.root.querySelector('.error button'));
  fail = (path) => path === '/v1/position'; await p.press('Retry'); assert.match(p.row('wallet 1'), /error/);
  fail = () => false; await minutes(1); assert.match(p.row('wallet 1'), /\$1,010\.00/);
});

run('Favorites: a star set, renamed or removed in another tab shows here at once', async (visit) => {
  const a = fav(1), b = fav(2); tab.store.set(FAV, JSON.stringify([a])); cash.f1 = 1000; cash.f2 = 2000;
  const p = await visit('favorites'); asked = [];
  tab.otherTab(FAV, [b, Object.assign({}, a, { label: 'renamed' })]); await settle();
  assert.match(p.row('wallet 2'), /\$2,010\.00/); assert.match(p.row('renamed'), /\$1,010\.00/); assert.ok(!asked.some((x) => x.endsWith(' f1')), 'only the new one is read');
  tab.otherTab('something.else', 1); tab.otherTab(FAV, [b]); await settle(); assert.equal(p.row('renamed'), undefined);
  tab.otherTab(null); await settle(); assert.match(p.text(), /No favorites yet/);
});

run('Favorites: a list longer than a minute\'s share takes turns, the longest unread first', async (visit) => {
  tab.store.set(FAV, JSON.stringify(Array.from({ length: 50 }, (_, i) => fav(i + 1)))); const p = await visit('favorites');
  const read = () => { const s = new Set(asked.filter((x) => x.startsWith('/v1/position ')).map((x) => x.split(' ')[1])); asked = []; return s; };
  assert.equal(read().size, 50, 'all at the start'); await minutes(1); const one = read(); await minutes(1); const two = read();
  assert.equal(one.size, 40); assert.equal(two.size, 40); assert.equal(new Set([...one, ...two]).size, 50, 'nobody waits longer than two minutes'); assert.equal(p.root.querySelectorAll('tbody tr').length, 50);
});

run('Favorites: what Refresh read stays: the next minute does not bring the older volume back', async (visit) => {
  tab.store.set(FAV, JSON.stringify([fav(1)])); cash.f1 = 1000; volume.f1 = 5e6; const p = await visit('favorites'); assert.match(p.row('wallet 1'), /\$5\.00M/);
  volume.f1 = 9e6; await minutes(1); await p.press('Refresh'); assert.match(p.row('wallet 1'), /\$9\.00M/); await minutes(1); assert.match(p.row('wallet 1'), /\$9\.00M/); assert.match(p.text(), /updated 0s ago/); delete volume.f1;
});

run('Favorites: an exchange that refuses or is down is asked little, and the page says so soon, with every row in place', async (visit) => {
  const stars = JSON.stringify(Array.from({ length: 60 }, (_, i) => fav(i + 1))), seconds = async (n) => { for (let i = 0; i < n * 2; i++) { mock.timers.tick(500); await settle(); } }, rows = (p) => p.root.querySelectorAll('tbody tr');
  for (const status of [429, 503]) {
    tab.store.set(FAV, stars); fail = (path) => /balance|position/.test(path) && status; const p = await open('favorites'); await seconds(15);
    try {
      assert.equal(rows(p).length, 60, status + ': every star has its row'); assert.ok(rows(p).every((r) => /error/.test(r.textContent))); assert.match(p.text(), /the last refresh failed/); assert.ok(asked.length < 80, status + ': ' + asked.length + ' requests');
      asked = []; await seconds(60); assert.ok(asked.length < 80, status + ': ' + asked.length + ' requests in the next minute');
      fail = () => false; await seconds(60); assert.equal(rows(p).filter((r) => !/error/.test(r.textContent)).length, 40, 'back: a minute\'s share is read'); await seconds(60); assert.ok(rows(p).every((r) => !/error/.test(r.textContent)), 'and the rest');
    } finally { p.close(); }
  }
  // accounts that are gone do not hold up the others
  tab.store.set(FAV, stars); fail = (path, u) => /balance/.test(path) && Number(sidOf(u).slice(1)) <= 20; const p = await visit('favorites'); assert.equal(rows(p).filter((r) => /error/.test(r.textContent)).length, 20);
});

run('Home: positions that could not be read are not "None of them has a position open"', async (visit) => {
  fail = (path) => path === '/v1/position'; const p = await visit('home'); const NONE = /None of them has a position/;
  assert.doesNotMatch(p.text(), NONE); assert.ok(p.root.querySelector('.error button'), 'said, with a Retry');
  fail = (path, u) => path === '/v1/position' && sidOf(u) === 'b2'; await minutes(1);
  assert.equal(p.root.querySelectorAll('tbody tr').filter((r) => /BTC/.test(r.textContent)).length, 2); assert.match(p.text(), /the 3 biggest books · 1 could not be read/);
  flat.add('b1'); flat.add('b3'); await minutes(1); assert.doesNotMatch(p.text(), NONE); assert.match(p.text(), /None of the others has a position open/);
  fail = () => false; await minutes(1); assert.match(p.text(), /BTC/); assert.doesNotMatch(p.text(), /could not be read/);
  fail = (path) => path === '/v1/position'; await minutes(1); assert.match(p.text(), /BTC/, 'the table stays'); assert.match(p.text(), /as of \d\d:\d\d \(the last refresh failed\)/);
  fail = () => false; flat.add('b2'); await minutes(1); assert.match(p.text(), NONE, 'read, and true');
});

run('Leaderboard: sorted by a rate, luck and pocket money come after the others, without a medal; nobody leaves and no figure changes', async (visit) => {
  const LB = pages.leaderboard, was = [LB._remote, LB._remoteAt, LB._mem], media = globalThis.matchMedia, file = files['data/leaderboard.json'], old = Date.now() - 100 * U.DAY;
  const row = (i, equity, all) => ({ sid: 's' + i, account: '0x' + String(i).repeat(40), createdAt: old, equity, positionsCount: 5, closedCount: all.closed, winRate: all.winRate, style: 'Swing', stats: { all: { volume: 5, twr: 1, ddPct: 5, ...all } } });
  // 1: $2 at 500 %, one lucky position; 2: $5,000 at 50 %, 20 closed; 3: $1,000 that lost, clearly; 4: $300, neither here nor there; 5: nothing measured
  const rows = [row(1, 12, { pnl: 10, roi: 500, closed: 1, winRate: 100, sharpe: 9 }), row(2, 7500, { pnl: 2500, roi: 50, closed: 20, winRate: 60, sharpe: 6 }), row(3, 600, { pnl: -400, roi: -40, closed: 30, winRate: 20, sharpe: -8 }), row(4, 330, { pnl: 30, roi: 10, closed: 3, winRate: 66.7, sharpe: 2 }), row(5, 0, { pnl: 0, roi: null, closed: 0, winRate: null, sharpe: null, ddPct: null })];
  globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} }); files['data/leaderboard.json'] = () => ({ builtAt: Date.now(), rows });
  try {
    [LB._remote, LB._remoteAt, LB._mem] = [undefined, 0, undefined]; const p = await visit('leaderboard'), head = (label) => p.root.querySelectorAll('th').find((x) => x.textContent === label);
    /** The board as it stands: rank (* with a medal) and account, the line between them in brackets */
    const board = () => p.root.querySelectorAll('tbody tr').map((r) => (r.children.length === 1 ? '[' + r.textContent + ']' : r.children[0].textContent + (r.querySelector('.medal') ? '*' : '') + ' ' + r.children[1].textContent.match(/0x(\d)/)[1])), sort = async (label) => { head(label).click(); await settle(); return board(); };
    const cells = (label) => { const i = p.root.querySelectorAll('th').indexOf(head(label)); return p.root.querySelectorAll('tbody tr').filter((r) => r.children.length > 1).map((r) => r.children[i].textContent).sort(); };
    assert.deepEqual(board(), ['1* 2', '2* 4', '3* 1', '4 5', '5 3'], 'by PnL as before, whoever made it'); const was = ['ROI', 'Win rate', 'Sharpe', 'Max DD'].map(cells);
    assert.deepEqual(await sort('ROI'), ['1* 2', '2* 4', '3* 3', '[Under $100 of capital in this interval]', '4 1', '5 5']);
    assert.deepEqual(await sort('ROI'), ['1 3', '2 4', '3 2', '[Under $100 of capital in this interval]', '4 1', '5 5'], 'the worst first: the same two parts');
    assert.deepEqual(await sort('Win rate'), ['1* 2', '2* 3', '[Fewer than 10 positions closed in this interval]', '3 1', '4 4', '5 5'], '60 % of 20 before 100 % of 1; no medal for a third place that rests on nothing');
    assert.deepEqual(await sort('Sharpe'), ['1* 2', '[Not clearly above zero, or under $100 of capital]', '2 1', '3 4', '4 3', '5 5'], 'the clear loser is not second best');
    assert.deepEqual(await sort('Sharpe'), ['1 3', '[Not clearly below zero, or under $100 of capital]', '2 4', '3 2', '4 1', '5 5']);
    const onPhone = (label) => !p.root.querySelectorAll('tbody tr').find((r) => r.children.length > 1).children[p.root.querySelectorAll('th').indexOf(head(label))].classList.contains('ph-hide'); assert.deepEqual([onPhone('Sharpe'), onPhone('Positions')], [true, false], 'a phone shows what the list is sorted by');
    assert.deepEqual((await sort('Max DD')).slice(-3), ['[Under $100 of capital, or nothing but fees of withdrawals, in this interval]', '4 1', '5 5']); assert.equal(onPhone('Sharpe'), false);
    assert.deepEqual(['ROI', 'Win rate', 'Sharpe', 'Max DD'].map(cells), was); assert.match(p.text(), /5 accounts · snapshot/); assert.match(p.text(), /1-5 of 5/);
    // an account searched for keeps its rank on the whole board, under the line that says why it is there
    await sort('ROI'); const box = p.root.querySelectorAll('input').find((x) => x.placeholder === 'Search by address'); box.value = '0x1111'; fire(box, 'input'); await settle(); assert.deepEqual(board(), ['[Under $100 of capital in this interval]', '4 1']);
  } finally { files['data/leaderboard.json'] = file; globalThis.matchMedia = media; [LB._remote, LB._remoteAt, LB._mem] = was; }
});

run('Leaderboard: a drawdown of 0 is said, one of an interval without anything in it ranks last; a cut list of positions shows the exchange\'s count; an Update that reads almost nothing leaves the list', async (visit) => {
  const LB = pages.leaderboard, was = [LB._remote, LB._remoteAt, LB._mem], media = globalThis.matchMedia, file = files['data/leaderboard.json'];
  const row = (i, o, all) => ({ sid: 's' + i, account: '0x' + String(i).repeat(40), createdAt: Date.now() - 100 * U.DAY, equity: 5000, positionsCount: 5, closedCount: 5, winRate: 50, style: 'Swing', basis: 'net', ...o, stats: { all: { pnl: 100, volume: 5, roi: 2, twr: 2, ...all } } });
  const rows = [row(1, { positionsCount: 9034, posTrunc: true }, { ddPct: 0 }), row(2, { basis: 'own', positionsCount: 5000, posTrunc: true }, { ddPct: 4 }), row(3, {}, { ddPct: 0, pnl: 0, volume: 0, roi: 0 }), row(4, {}, { ddPct: null })];
  globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} }); files['data/leaderboard.json'] = () => ({ builtAt: Date.now(), rows });
  try {
    [LB._remote, LB._remoteAt, LB._mem] = [undefined, 0, undefined]; const p = await visit('leaderboard'), heads = () => p.root.querySelectorAll('th'), at = (label) => heads().findIndex((x) => x.textContent === label);
    const cells = (label) => p.root.querySelectorAll('tbody tr').filter((r) => r.children.length > 1).map((r) => r.children[1].textContent.match(/0x(\d)/)[1] + ' ' + r.children[at(label)].textContent);
    heads()[at('Max DD')].click(); await settle(); assert.deepEqual(cells('Max DD'), ['1 0.00%', '2 4.00%', '3 0.00%', '4 —'], 'the least first'); assert.deepEqual(cells('Positions').slice(0, 3), ['1 9,034', '2 5,000+', '3 5']);
    assert.match(p.root.querySelectorAll('tbody tr')[1].children[at('Max DD')].querySelector('span').title, /The exchange gave no figures/, 'worked out by the site: said here too');
    fail = (path) => /^\/v1\/(subaccount\/balance|position)/.test(path); await p.press('Update'); await minutes(1); assert.match(p.text(), /Most accounts could not be read, so the list from before stays/); assert.equal(cells('Max DD').length, 4);
  } finally { fail = () => false; files['data/leaderboard.json'] = file; globalThis.matchMedia = media; [LB._remote, LB._remoteAt, LB._mem] = was; }
});

run('Leaderboard: a row carried over from an older build has a win rate for all time only: no other interval shows it as its own', async (visit) => {
  const LB = pages.leaderboard, was = [LB._remote, LB._remoteAt, LB._mem], file = files['data/leaderboard.json'], one = { pnl: 100, volume: 5, roi: 2, ddPct: 1 }; files['data/leaderboard.json'] = () => ({ builtAt: Date.now(), rows: [{ sid: 's1', account: '0x' + '1'.repeat(40), createdAt: Date.now() - 100 * U.DAY, equity: 5000, positionsCount: 5, closedCount: 5, winRate: 50, basis: 'app', stats: { all: one, '24h': one } }] });
  try {
    [LB._remote, LB._remoteAt, LB._mem] = [undefined, 0, undefined]; const p = await visit('leaderboard'), cell = () => p.root.querySelectorAll('tbody tr').find((r) => /0x1111/.test(r.textContent)).children[p.root.querySelectorAll('th').findIndex((x) => x.textContent === 'Win rate')].textContent;
    assert.equal(cell(), '50.0%'); await p.press('24h'); assert.equal(cell(), '—');
  } finally { files['data/leaderboard.json'] = file; [LB._remote, LB._remoteAt, LB._mem] = was; }
});

run('Home: a ranking that did not load offers a Retry; only one that does not exist is to be built here', async (visit) => {
  const need = MD.need, predict = MD.predict, LB = pages.leaderboard, was = [LB._remote, LB._remoteAt]; MD.need = async () => {}; MD.predict = { loadSnapshot: async () => null, snapshotFile: async () => null };
  try {
    [LB._remote, LB._remoteAt] = [undefined, 0]; fail = (path) => path.startsWith('data/'); const p = await visit('home');
    assert.doesNotMatch(p.text(), /Build the leaderboard/); assert.match(p.text(), /published leaderboard did not load/);
    fail = () => false; await p.press('Retry'); assert.match(p.text(), /No traders in the snapshot yet/, 'loaded, and empty in this test'); p.close();
    // built here, the summary counts the copyable accounts: from the whole file, as the light one would make it none
    fail = (path) => path === 'data/home.json'; [LB._remote, LB._remoteAt] = [undefined, 0]; (await visit('home')).close(); assert.deepEqual(asked.filter((x) => /leaderboard/.test(x)), ['data/leaderboard.json']);
    [LB._remote, LB._remoteAt] = [undefined, 0]; absent = true; fail = (path) => path.startsWith('data/'); const q = await visit('home'); assert.match(q.text(), /Build the leaderboard to see the top accounts here/);
  } finally { absent = false; MD.need = need; MD.predict = predict; [LB._remote, LB._remoteAt] = was; }
});

run('Leaderboard: without a published file it says so and asks the exchange nothing; its button says what a build takes, and starts one', async (visit) => {
  const LB = pages.leaderboard, was = [LB._remote, LB._remoteAt, LB._mem], media = globalThis.matchMedia; globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  try {
    [LB._remote, LB._remoteAt, LB._mem] = [undefined, 0, undefined]; absent = true; fail = (path) => path.startsWith('data/'); const p = await visit('leaderboard'); await minutes(3);
    assert.match(p.text(), /The leaderboard has not been built yet\.Build leaderboardA build sends Meridian several thousand requests from this browser, about ten for each account, and takes a few minutes\./); assert.deepEqual(asked.filter((x) => !x.startsWith('data/')), []);
    await p.press('Build leaderboard'); assert.ok(asked.includes('/v1/subaccount/all')); assert.ok(p.root.querySelectorAll('button').some((x) => x.textContent === 'Cancel'));
  } finally { absent = false; globalThis.matchMedia = media; [LB._remote, LB._remoteAt, LB._mem] = was; }
});

run('Leaderboard: a published file that did not load is a Retry, never a build of its own; ranks begin at 1', async (visit) => {
  const LB = pages.leaderboard, was = [LB._remote, LB._remoteAt, LB._mem], media = globalThis.matchMedia, row = (i, pnl) => ({ sid: 's' + i, account: '0x' + String(i).repeat(40), equity: 10, stats: { all: { pnl, roi: 1, volume: 5 } } }), file = files['data/leaderboard.json'];
  globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  try {
    [LB._remote, LB._remoteAt, LB._mem] = [undefined, 0, undefined]; fail = (path) => path.startsWith('data/'); const p = await visit('leaderboard'); await minutes(2);
    assert.ok(!asked.includes('/v1/subaccount/all'), 'a build in the browser is thousands of requests: never because a file did not come'); assert.match(p.text(), /did not load/);
    fail = () => false; files['data/leaderboard.json'] = () => ({ builtAt: Date.now(), rows: [row(1, 50), row(2, 900)] }); await p.press('Retry');
    assert.deepEqual(p.root.querySelectorAll('tbody tr').map((r) => r.textContent.match(/^\D*(\d+).*?0x(\d)/).slice(1)), [['1', '2'], ['2', '1']], 'the best first, as number 1');
  } finally { files['data/leaderboard.json'] = file; globalThis.matchMedia = media; [LB._remote, LB._remoteAt, LB._mem] = was; }
});

run('a leaderboard built just now from data that stood still says how old it is, on every page that ranks it', async (visit) => {
  const LB = pages.leaderboard, was = [LB._remote, LB._remoteAt, LB._mem], media = globalThis.matchMedia, kept = { ...files }, home = files['data/home.json'](), row = { sid: 's1', account: '0x' + '1'.repeat(40), equity: 10, volumeAll: 5, positionsCount: 1, stats: { all: { pnl: 50, roi: 1, volume: 5 } } };
  globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  const says = async (name, dataAt) => {
    const lb = { builtAt: Date.now(), dataAt, rows: [row] }; Object.assign(files, { 'data/leaderboard.json': () => lb, 'data/home.json': () => ({ ...home, lb: { ...home.lb, ...lb, top: [row] } }) }); [LB._remote, LB._remoteAt, LB._mem] = [undefined, 0, undefined];
    const p = await visit(name), note = p.root.querySelector('.stale-note'), text = p.text().replace(/\s+/g, ' '); p.close(); return [/(?:snapshot|Data updated) (\w+ ago)/.exec(text)[1], !note.hidden];
  };
  try { for (const name of ['leaderboard', 'copytrade', 'home']) { assert.deepEqual(await says(name, Date.now() - 2.5 * 3600000), ['2h ago', true], name); assert.deepEqual(await says(name, Date.now() - 300000), ['5m ago', false], name); assert.deepEqual(await says(name), ['0s ago', false], name + ', a file from before it'); } }
  finally { Object.assign(files, kept); globalThis.matchMedia = media; [LB._remote, LB._remoteAt, LB._mem] = was; }
});

run('the leaderboard as it opens keeps its plain address, which search engines know; another interval is named in it', async (visit) => {
  const LB = pages.leaderboard, was = [LB._remote, LB._remoteAt], set = MD.router.setParams, media = globalThis.matchMedia, at = {}; globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} }); MD.router.setParams = (patch) => { for (const [k, v] of Object.entries(patch)) if (v == null) delete at[k]; else at[k] = v; };
  try {
    [LB._remote, LB._remoteAt] = [undefined, 0]; const p = await visit('leaderboard'); assert.match(p.text(), /0 accounts · snapshot/); assert.deepEqual(at, {});
    await p.press('30d'); assert.deepEqual(at, { interval: '30d' }); await p.press('All'); assert.deepEqual(at, {}); p.close();
  } finally { MD.router.setParams = set; globalThis.matchMedia = media; [LB._remote, LB._remoteAt] = was; }
});

run('Home: the figures of a refresh that failed say since when, and one never read says so', async (visit) => {
  const tile = (p, k) => p.root.querySelectorAll('.stat').map((s) => s.textContent).find((t) => t.startsWith(k));
  fail = (path) => path === '/v1/subaccount/all'; const p = await visit('home');
  assert.match(tile(p, '24h volume'), /\$100\.0Kall markets/); assert.match(tile(p, 'Perps accounts'), /—could not be read/, 'the volume does not wait for the account list, nor go down with it');
  fail = () => false; await minutes(1); assert.match(tile(p, 'Perps accounts'), /3newest/);
  fail = (path) => /^\/v1\/(product|subaccount)/.test(path); await minutes(6);
  assert.match(tile(p, '24h volume'), /\$100\.0Kas of \d\d:\d\d/); assert.match(tile(p, 'Open interest'), /\$2,000as of \d\d:\d\d/); assert.match(tile(p, 'Perps accounts'), /3as of \d\d:\d\d/);
  fail = () => false; await minutes(1); assert.match(tile(p, '24h volume'), /all markets/); assert.match(tile(p, 'Perps accounts'), /3newest/);
});

run('Home counts the open questions; a file from before they were counted has another figure, under its own name', async (visit) => {
  const own = files['data/home.json'], tile = (p, k) => p.root.querySelectorAll('.stat').map((s) => s.textContent).find((t) => t.startsWith(k)), status = { builtAt: Date.now(), bettors: 836, predictions: 16447, questionsLive: 505 };
  const home = async (st) => { files['data/home.json'] = () => Object.assign(own(), { status: st }); const p = await visit('home'); try { return [tile(p, 'Open questions'), tile(p, 'Questions')]; } finally { p.close(); } };
  try { assert.deepEqual(await home(Object.assign({ questionsOpen: 121 }, status)), ['Open questions121with bets on them', undefined]); assert.deepEqual(await home(status), [undefined, 'Questions505in open or unclaimed bets']); } finally { files['data/home.json'] = own; }
});

run('Home\'s big wins say when the slip that opens has another result: several bets on the same picks, or later ones', async (visit) => {
  const own = files['data/home.json'], win = (id, lp, gp) => ({ id, t: 1000, sa: 9000, p: '0x' + 'a'.repeat(40), c: '0x' + 'b'.repeat(40), s: 2000, cp: 3500, st: 1, pc: '0x1', r: 'COUNTERPARTY_WINS', da: 8000, h: 0.6, lp, gp: { s: 2000, pool: 5500, in: 2000, h: 0, ...gp }, co: { t: 2000, cash: 2635, cost: 2000, tok: 5500 }, k: [['Q ' + id, 1, 0, 8000, 'Sports']] });
  files['data/home.json'] = () => Object.assign(own(), { predict: { builtAt: Date.now(), hasWins: true, week: null, bets: [], wins: [win('alone', 635, { n: 1, lp: 635 }), win('later', -1048, { n: 1, lp: 635 }), win('two', 3658, { n: 2, lp: 5880 })] } });
  const p = await visit('home'); try {
    const rows = p.root.querySelectorAll('.it').filter((r) => /^.*Q (alone|later|two)/.test(r.textContent)), said = rows.map((r) => [/\d bets/.test(r.textContent), (r.querySelectorAll('.num').at(-1).attrs.title || '')]);
    assert.equal(rows.length, 3); assert.deepEqual(said.map((x) => x[0]), [false, false, true]); assert.equal(said[0][1], ''); assert.match(said[1][1], /later bets included/); assert.match(said[2][1], /^2 bets of this bettor on the same picks, counted together/);
  } finally { p.close(); files['data/home.json'] = own; }
});

run('Leader alerts: a setting typed in while another tab writes is kept, beside what the other tab wrote', async (visit) => {
  const KEY = 'md.alerts.v1', kept = () => JSON.parse(tab.store.get(KEY)), p = await visit('copytrade'), field = (s) => p.root.querySelectorAll('input').find((x) => x.placeholder.includes(s) || (x.parentNode.textContent.includes(s) && x.type === 'number'));
  for (const [name, value, read] of [['ntfy topic', 'k7f2-a-name-nobody-guesses-91', (s) => s.ntfy.topic], ['Only orders of at least', '2500', (s) => s.minNotional]]) {
    const el = field(name), told = { id: name, t: 1, kind: 'open', msg: 'told by the other tab' }; el.focus();   // (a field in use is not drawn again)
    tab.otherTab(KEY, Object.assign({}, MD.alerts.state(), { history: [told] })); await settle(); el.value = value; fire(el, 'change'); el.blur();
    assert.equal(String(read(kept())), value, name); assert.deepEqual(kept().history, [told]); assert.equal(String(read(MD.alerts.state())), value);
  }
});

run('Leader alerts: a browser that stores nothing for the site follows until the tab closes, and the card says so', async (visit) => {
  const set = localStorage.setItem, ws = globalThis.WebSocket; globalThis.WebSocket = class { constructor() { this.readyState = 0; } send() {} close() {} };
  const p = await visit('copytrade'), line = /not stored \(this browser's storage for the site is full or blocked\)/; assert.doesNotMatch(p.text(), line);
  try { localStorage.setItem = () => { throw new Error('QuotaExceededError'); }; MD.alerts.follow({ sid: 'f1', address: '0x' + 'ab'.repeat(20) }); await settle(); assert.match(p.text(), /1 followed/); assert.match(p.text(), line); assert.doesNotMatch(p.text(), /kept in this browser/); } finally { localStorage.setItem = set; MD.alerts.unfollow('f1'); await settle(); globalThis.WebSocket = ws; }
  assert.doesNotMatch(p.text(), line);
});
