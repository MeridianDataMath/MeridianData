// The pages that live off the stream when it is not there, or when a read fails: the account's Live tab and the
// Dashboard's trades are read again every minute and name the moment of what they show, a failed read is said and made
// again, and the maps neither take an account that could not be read for one without orders nor go on asking an exchange
// that does not answer. (A position closed at a failed read stood there as open, its PnL moving.)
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
const ws = { status: 'open', fns: new Set(), heard: new Map(), onStatus(f) { this.fns.add(f); f(this.status); return () => this.fns.delete(f); }, subscribe(what, key, f) { this.heard.set(what + key, f); return () => {}; }, turn(s) { this.status = s; for (const f of [...this.fns]) f(s); }, say(what, key, m = {}) { this.heard.get(what + key)(m); } };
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
