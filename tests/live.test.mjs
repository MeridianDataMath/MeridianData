// The pages that live off the stream when it is not there, or when a read fails: the account's Live tab and the
// Dashboard's trades are read again every minute and name the moment of what they show, a failed read is said and made
// again, and the maps neither take an account that could not be read for one without orders nor go on asking an exchange
// that does not answer. (A position closed at a failed read stood there as open, its PnL moving.)
process.env.TZ = 'UTC';
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { page } from './_dom.mjs';
import { load } from './_load.mjs';

const tab = page(); mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: Date.UTC(2026, 11, 24, 12) });
const MD = load(['js/util.js', 'js/api.js', 'js/analytics.js', 'js/charts.js', 'js/ui.js', 'js/router.js', 'js/predict/api.js', 'js/predict/wallets.js', 'js/copy/alerts.js', 'js/pages/leaderboard.js', 'js/pages/account.js', 'js/markets.js', 'js/pages/dashboard.js', 'js/app.js']);
const A = MD.api, U = MD.util, never = () => new Promise(() => {}), down = async () => { throw new Error('HTTP 503'); };
console.warn = () => {}; console.error = () => {}; let levels = null; MD.need = never;   // levels: data/levels.json, none at first (a 404)
globalThis.fetch = (url) => (/levels\.json/.test(url) ? Promise.resolve({ ok: !!levels, status: levels ? 200 : 404, headers: { get: () => 'application/json' }, json: async () => levels }) : never()); U.clockSoon = Promise.resolve();
Object.assign(MD.router.pages.leaderboard, { loadRemote: async () => {}, cache: () => null });
const settle = async () => { for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r)); };
const seconds = async (n) => { for (let i = 0; i < n; i++) { mock.timers.tick(1000); await new Promise((r) => setImmediate(r)); } await settle(); };

// the stream: say(topic, key) an event, turn(status) its state; the exchange: two markets, what `x` holds
const ws = { status: 'open', fns: new Set(), heard: new Map(), wants: new Map(), onStatus(f) { this.fns.add(f); f(this.status); return () => this.fns.delete(f); }, subscribe(what, key, f, o = {}) { this.heard.set(what + key, f); this.wants.set(what + key, o); return () => {}; }, turn(s) { this.status = s; for (const f of [...this.fns]) f(s); }, say(what, key, m = {}) { this.heard.get(what + key)(m); } };
const market = (id, ticker) => ({ id, ticker: ticker + 'USD', displayTicker: ticker + '-USD', baseTokenName: ticker, tickSize: '1', lotSize: '0.001', status: 'ACTIVE', marginMode: 'CROSS', category: 'CRYPTO', volume24h: '1000', openInterest: '10', takerFee: '0.000175', makerFee: '0.000025', fundingRate1h: '0', cumulativeFundingUsd: '0', maxLeverage: 20, maintenanceMarginRate: '0.01' });
const active = [market('p1', 'BTC'), market('p2', 'ETH')], ref = { active, products: active, tokens: [], byId: Object.fromEntries(active.map((p) => [p.id, p])), byTicker: Object.fromEntries(active.map((p) => [p.ticker, p])), byDisplay: {} };
const long = { id: 'pos1', productId: 'p1', side: 'BUY', size: '1', cost: '50000', totalIncreaseQuantity: '1', totalIncreaseNotional: '50000', totalDecreaseQuantity: '0', totalDecreaseNotional: '0', realizedPnl: '0', fundingUsd: '0', fundingAccruedUsd: '0', feesAccruedUsd: '0', positionFeesAccruedUsd: '0', updatedAt: Date.now(), createdAt: Date.now() };
const x = { positions: async () => [long], fills: 0, trades: 0, orders: 0 }, me = '0x' + '1'.repeat(40);
const trade = (i) => ({ id: 't' + i, createdAt: Date.now() - i * 1000, takerSide: 'BUY', filled: '1', price: '50000', takerOrderId: 'taker' + i, makerOrderId: 'maker' + i });
Object.assign(A, { ws, ref: async () => ref, subaccountsOf: async () => [{ id: 's1', name: '0x00', account: me, createdAt: Date.now() - 864e5 }], openPositions: (sid) => x.positions(sid), activeOrders: async () => [], pendingOrders: async () => [], openOrders: async () => [], balances: async () => [], marketPrices: async () => ({ p1: { oraclePrice: 50000 }, p2: { oraclePrice: 2000 } }), projectedFunding: async () => ({}), pointsTotal: async () => null,
  fillsPage: async () => { x.fills++; return { rows: [] }; }, transfersPage: async () => ({ rows: [] }), trades: async (pid) => { x.trades++; if (x.tradesDown) return down(); return pid === 'p1' ? Array.from({ length: 60 }, (_, i) => trade(i)) : []; }, order: async (id) => { x.orders++; return { id, subaccountId: 'of-' + id }; }, gaps: async () => [], allSubaccounts: async () => Array.from({ length: 40 }, (_, i) => ({ id: 'a' + i, account: '0x' + String(i).padStart(40, '2'), createdAt: 1 })) });
const open = async (name, params = {}) => {
  const root = tab.document.createElement('div'), left = new AbortController(), ends = []; tab.document.body.appendChild(root); const went = [];
  MD.router.pages[name].mount(root, { name, path: '/' + name, params }, { signal: left.signal, onCleanup: (f) => ends.push(f) }).catch((e) => { if (e.name !== 'AbortError') went.push(e.stack); }); await settle();
  return { text: (s) => { const e = root.querySelector(s); return e ? e.textContent : null; }, all: (s) => root.querySelectorAll(s), async go() { left.abort(); for (const f of ends) f(); root.remove(); ws.fns.clear(); ws.heard.clear(); await settle(); assert.deepEqual(went, []); } };
};
const live = () => open('account', { address: me, sub: 's1', tab: 'live' }), head = (p) => p.all('.live .card-head')[0].textContent, rows = (p) => p.all('.live .scroll-y')[0].querySelectorAll('tbody tr').length;

test('an order book asked for anew, after a gap or in a tab that was hidden, is what comes next, with nothing left of the one before', async () => {
  const p = await live(), book = () => p.all('.live .book .lvl').map((e) => e.textContent.slice(0, 6)), say = (t, pt, bid, ask) => ws.say('L2Book', 'BTCUSD', { data: { s: 'BTCUSD', t, pt, b: [[bid, '1']], a: [[ask, '1']] } });
  say(1, 0, '49990', '50010'); await seconds(1); assert.deepEqual(book(), ['50,010', '49,990']); say(2, 1, '49980', '50020'); await seconds(1); assert.deepEqual(book(), ['50,020', '50,010', '49,990', '49,980'], 'a change is laid over it');
  ws.wants.get('L2BookBTCUSD').again(); say(3, 2, '49970', '50030'); await seconds(1); assert.deepEqual(book(), ['50,030', '49,970']); await p.go();
});

test('the Live tab without a live connection: read again every minute, with the time of what it shows, and no book that never comes', async () => {
  ws.status = 'closed'; const p = await live(); assert.equal(rows(p), 1); assert.match(head(p), /Open positions *connecting$/, 'the first seconds are nobody\'s fault');
  await seconds(15); assert.match(head(p), /no live connection · as of 1[0-9]:00/); assert.match(p.text('.live .book'), /there is none right now/); const at = head(p), n = x.fills;
  x.positions = async () => []; await seconds(50); assert.match(p.text('.live .scroll-y'), /No open positions/); assert.notEqual(head(p), at, 'the time has moved on'); assert.equal(x.fills, n + 1);
  // the stream comes back after all: everything once more, and "live"
  x.positions = async () => [long]; ws.turn('open'); await settle(); assert.equal(rows(p), 1); assert.match(head(p), /live$/); assert.equal(x.fills, n + 2);
  await seconds(120); assert.equal(x.fills, n + 2, 'with a stream nothing is read by the clock'); await p.go();
});

test('the Live tab, one read failed at an event: the position stays, the card says so, and it is read again within a minute', async () => {
  const p = await live(); assert.match(head(p), /live$/); x.positions = down; ws.say('PositionUpdate', 's1'); await seconds(4);
  assert.equal(rows(p), 1); assert.match(head(p), /could not be read again · as of 1[0-9]:0\d/);
  x.positions = async () => []; await seconds(60); assert.match(p.text('.live .scroll-y'), /No open positions/); assert.match(head(p), /live$/); x.positions = async () => [long]; await p.go();
});

// a pointer that can hover (the page's stand-in is a phone otherwise)
const mouse = async (f) => { const was = globalThis.matchMedia; globalThis.matchMedia = (q) => ({ matches: q === '(hover: hover)', addEventListener() {}, removeEventListener() {} }); try { await f(); } finally { tab.pointer(null); globalThis.matchMedia = was; } };
const tick = (ticker, px) => ws.say('Ticker', ticker, { data: { s: ticker, markPx: String(px), bidPx: String(px - 1), askPx: String(px + 1), markPx24h: '50000', vol24h: '10', fr1h: '0' } });

test('a pointer resting on the Dashboard\'s Markets table while prices change: the row under it shows each of them', () => mouse(async () => {
  const p = await open('dashboard'), row = () => p.all('.mkt-body tbody tr').find((r) => /^BTC-USD/.test(r.textContent)), cell = () => row().querySelectorAll('td')[p.all('.mkt-body th').findIndex((e) => e.textContent === 'Mark price')], px = () => cell().textContent, seen = []; tick('BTCUSD', 50000); await seconds(3); assert.match(px(), /50,000/);
  const under = row(), chart = under.querySelector('canvas'); tab.pointer(cell()); assert.ok(p.all('.mkt-body')[0].matches(':hover'));
  for (const n of [50100, 50200, 50300, 50400, 50500]) { tick('BTCUSD', n); await seconds(2); seen.push(px().replace(/\D/g, '')); }
  assert.deepEqual(seen, ['50100', '50200', '50300', '50400', '50500'], 'ten seconds under a resting mouse'); assert.equal(row(), under, 'the row is the same element, so its tooltip and a click stay'); assert.equal(row().querySelector('canvas'), chart, 'and its line is not drawn again');
  assert.equal(p.all('.card-head').filter((e) => e.dataset.paused).length, 0, 'nothing is held back');
  // the focus in a row, by the keyboard, holds nothing back either
  tab.pointer(null); const th = p.all('.mkt-body th').find((e) => e.dataset.focusKey); th.focus(); tab.byKeys(true); tick('BTCUSD', 50600); await seconds(2); assert.match(px(), /50,600/); assert.equal(tab.document.activeElement.dataset.focusKey, th.dataset.focusKey); tab.byKeys(false); th.blur(); await p.go();
}));

test('the Dashboard looked at again after some minutes: the stream brings its prices, and only a market it does not bring is read another way', async () => {
  const p = await open('dashboard'), { marketPrices } = A, read = [], row = (name) => p.all('.mkt-body tbody tr').find((r) => r.textContent.startsWith(name)).textContent; A.marketPrices = async (ids) => { read.push(ids.join()); return { p1: { oraclePrice: 1 }, p2: { oraclePrice: 2222 } }; };
  try {
    const away = async () => { tab.hide(true); await seconds(200); tab.hide(false); await seconds(1); };
    for (const t of ['BTCUSD', 'ETHUSD']) tick(t, 50000); await seconds(3); await away(); tick('BTCUSD', 50600); tick('ETHUSD', 2100); await seconds(1); assert.match(row('BTC-USD'), /50,600/); assert.match(row('ETH-USD'), /2,100/, 'all that came at once is drawn at once'); await seconds(3); assert.deepEqual(read, []);
    await away(); tick('BTCUSD', 50700); await seconds(4); assert.deepEqual(read, ['p2']); assert.match(row('BTC-USD'), /50,700/); assert.match(row('ETH-USD'), /2,222/);
  } finally { A.marketPrices = marketPrices; } await p.go();
});

test('a market\'s first order book stands as soon as it comes, also when a price came just before it', async () => {
  const p = await live(), levels = () => p.all('.live .book .lvl').length; tick('BTCUSD', 50000); assert.equal(levels(), 0);
  ws.say('L2Book', 'BTCUSD', { data: { s: 'BTCUSD', t: 1, pt: 0, b: [['49990', '1']], a: [['50010', '1']] } }); assert.equal(levels(), 2, 'not half a second later'); await p.go();
});

test('the pointer on the Live tab: the positions go on under it; the tape holds still, says since when, and catches up', () => mouse(async () => {
  const p = await live(), mark = () => p.all('.live .scroll-y')[0].querySelectorAll('tbody td')[4].textContent.replace(/\D/g, ''); tick('BTCUSD', 50000); await seconds(2); tab.pointer(p.all('.live .scroll-y')[0].querySelectorAll('tbody td')[4]); const seen = [];
  for (const n of [50100, 50200, 50300]) { tick('BTCUSD', n); await seconds(2); seen.push(mark()); } assert.deepEqual(seen, ['50100', '50200', '50300']);
  const tape = p.all('.live .feed-fill .feed')[0], title = p.all('.live .card-head').find((e) => /^Market trades/.test(e.textContent)), first = () => tape.children[0].textContent; const sold = (id, n) => ws.say('TradeFill', 'BTCUSD', { t: Date.now(), data: { t: Date.now(), d: [{ id, sd: 1, sz: '2', px: String(n), sids: ['x', 'y'] }] } });
  sold('w1', 50400); await seconds(1); assert.match(first(), /50,400/); tab.pointer(tape.children[0]); assert.equal(title.dataset.paused, undefined); sold('w2', 50500); await seconds(1); const at = title.dataset.paused; assert.match(at, /^paused, as of \d\d:\d\d:\d\d$/); assert.match(first(), /50,400/);
  await seconds(30); sold('w3', 50600); await seconds(1); assert.equal(title.dataset.paused, at, 'as of the moment its rows are from'); tab.pointer(title); await seconds(1); assert.match(first(), /50,600/); assert.equal(title.dataset.paused, undefined); await p.go();
}));

test('the Dashboard\'s two tables keep their order in the address, each its own: for Back, a reload and a shared link; a wrong one is no order', async () => {
  const R = MD.router, was = location.hash, here = () => decodeURIComponent(location.hash), at = (hash) => { location.hash = hash; return open('dashboard', R.parse().params); }, table = (p, name) => p.all('.card').find((c) => c.querySelector('h2') && c.querySelector('h2').textContent === name).querySelector('table');
  const order = (p, name) => { const t = table(p, name), on = t.querySelectorAll('th').find((e) => e.getAttribute('aria-sort') !== 'none' && e.getAttribute('aria-sort')); return [on.textContent, on.getAttribute('aria-sort'), ...t.querySelectorAll('tbody tr').map((r) => r.textContent.slice(0, 3)).filter((s) => /BTC|ETH/.test(s))].join(' '); };
  const sort = (p, name, col) => table(p, name).querySelectorAll('th').find((e) => e.textContent === col).click(), plain = ['Market cap descending BTC ETH', 'Market cap descending BTC ETH'], both = (p) => [order(p, 'Markets'), order(p, 'Funding')];
  let p = await at('#/dashboard'); assert.deepEqual(both(p), plain); sort(p, 'Markets', '24h volume'); assert.equal(here(), '#/dashboard?sort=vol'); sort(p, 'Markets', '24h volume'); assert.equal(here(), '#/dashboard?sort=vol:asc');
  sort(p, 'Funding', 'Market'); assert.equal(here(), '#/dashboard?sort=vol:asc&fsort=m:asc'); const chosen = both(p); assert.deepEqual(chosen, ['24h volume ascending ETH BTC', 'Market ascending BTC ETH']);
  // whoever comes back to that address, or gets it from someone, sees the same; the order a page opens with leaves the address as it is
  const link = location.hash; await p.go(); p = await at('#/status'); await p.go(); p = await at(link); assert.deepEqual(both(p), chosen); sort(p, 'Funding', 'Market cap'); sort(p, 'Markets', 'Market cap'); assert.equal(here(), '#/dashboard'); assert.deepEqual(both(p), plain); await p.go();
  for (const bad of ['?sort=nonsense&fsort=px', '?sort=constructor', '?sort=vol:up', '?sort=:asc&fsort=']) { p = await at('#/dashboard' + bad); assert.deepEqual(both(p), plain, bad); await p.go(); }
  location.hash = was;
});

test('a new row flashes once: when the next one comes 5 s later, only that one does', async () => {
  const lit = (feed) => feed.children.map((e, i) => (e.classList.contains('flash') ? i : -1)).filter((i) => i >= 0), sold = (id, n) => ws.say('TradeFill', 'BTCUSD', { t: Date.now(), data: { t: Date.now(), d: [{ id, sd: 1, sz: '2', px: String(n), sids: ['a1', 'a2'] }] } });
  const twice = async (feed, come) => { assert.deepEqual(lit(feed()), [], 'what was there is not new'); for (const n of [1, 2, 3]) { come(n); await seconds(1); assert.deepEqual(lit(feed()), [0], 'row ' + n); await seconds(4); } };
  let p = await open('dashboard'); await seconds(2); await twice(() => p.all('.feed.tape')[0], (n) => sold('d' + n, 50000 + n)); await p.go();
  p = await live(); await seconds(2); const feed = (name) => () => p.all('.card').find((c) => c.querySelector('h2') && c.querySelector('h2').textContent === name).querySelector('.feed');
  await twice(() => p.all('.live .feed-fill .feed')[0], (n) => sold('l' + n, 50000 + n));
  await twice(feed('Fills'), (n) => ws.say('OrderFill', 's1', { data: { t: Date.now(), d: [{ id: 'f' + n, oid: 'o' + n, s: 'BTCUSD', sd: 0, sz: '1', px: '50000', fee: '1', m: false, typ: 'LIMIT' }] } }));
  await twice(feed('Transfers & liquidations'), (n) => ws.say('TokenTransfer', 's1', { data: { id: 'w' + n, t: Date.now(), typ: 'DEPOSIT', st: 'PENDING', amt: '10', fee: '0', tName: 'USDe' } }));
  // a transfer whose status changes is news again, where it stands
  ws.say('TokenTransfer', 's1', { data: { id: 'w1', t: Date.now(), typ: 'DEPOSIT', st: 'COMPLETED', amt: '10', fee: '0', tName: 'USDe' } }); await seconds(1); assert.deepEqual(lit(feed('Transfers & liquidations')()), [2]); await p.go();
});

test('the Dashboard\'s trades: orders looked up only for the rows in sight; without a stream read every minute; none read is not "none"', async () => {
  ws.status = 'closed'; x.orders = x.trades = 0; let p = await open('dashboard'); await seconds(2); const card = () => p.all('.feed-card')[0].textContent;
  assert.ok(x.orders >= 10 && x.orders <= 18, x.orders + ' order look-ups for five rows and what was under way, not 120'); assert.match(card(), /no live connection: read once a minute, last at 1/); assert.equal(x.trades, 2);
  await seconds(60); assert.equal(x.trades, 4); ws.turn('open'); await settle(); assert.equal(x.trades, 6, 'and once when the stream is there'); assert.doesNotMatch(card(), /no live connection/); await seconds(120); assert.equal(x.trades, 6); await p.go();
  x.tradesDown = true; p = await open('dashboard'); assert.match(card(), /The trades could not be read: HTTP 503/); x.tradesDown = false; await seconds(60); assert.doesNotMatch(card(), /could not be read/); assert.match(card(), /BTC-USD/); await p.go();
});

test('the maps: accounts that could not be read are no accounts without orders, and after five in a row the rest is not asked', async () => {
  let asked = 0; const p = await open('dashboard'), card = p.all('.collapsible').find((c) => /^Stop map/.test(c.querySelector('h2').textContent)); x.positions = () => { asked++; return down(); };
  card.querySelector('.toggle-head').click(); await seconds(3); assert.ok(asked >= 5 && asked <= 8, asked + ' of 40 accounts asked');
  for (const m of p.all('.lmap')) { assert.match(m.textContent, /40 of 40 accounts could not be read/); assert.ok(m.querySelector('button')); }
  asked = 0; x.positions = async () => { asked++; return []; }; p.all('.lmap')[0].querySelector('button').click(); await seconds(3); assert.equal(asked, 40, 'Retry asks them all'); assert.match(p.all('.lmap')[0].textContent, /No stop orders on the exchange/);
  x.positions = async () => [long]; await p.go();
});

test('while the list of accounts cannot be read, trades and liquidations are shown without their accounts: one of them may be left out', async () => {
  const { allSubaccounts, liquidations } = A; A.liquidations = async () => [{ id: 'l1', createdAt: Date.now() - 1000, subaccountId: 'left-out', productId: 'p1', positionSide: 0, cost: '100', liquidationPrice: '49000', cause: 'MarkChanged' }];
  const links = (p) => p.all('a').map((a) => a.getAttribute('href') || '').filter((h) => /left-out|of-(taker|maker)/.test(h)).length;
  try {
    ws.status = 'closed'; let p = await open('dashboard'); await seconds(2); assert.ok(links(p) > 2, 'with the list each trade has its accounts: ' + links(p)); await p.go();
    A.allSubaccounts = down; p = await open('dashboard'); await seconds(2); assert.match(p.all('.feed-card')[0].textContent, /BTC-USD/, 'the trades are there'); assert.ok(p.all('td').some((c) => /49,000/.test(c.textContent)), 'and the liquidation'); assert.equal(links(p), 0); await p.go();
    const hidden = new Set(); await assert.rejects(MD.markets.accounts(hidden)); assert.equal(hidden.unread, true); A.allSubaccounts = allSubaccounts; await MD.markets.accounts(hidden); A.allSubaccounts = down; await assert.rejects(MD.markets.accounts(hidden)); assert.equal(hidden.unread, false, 'a later reading that fails takes nothing away');
  } finally { Object.assign(A, { allSubaccounts, liquidations }); ws.status = 'open'; }
});
