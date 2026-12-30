// Every page the router knows, opened through the router on a stand-in page (tests/_dom.mjs), with an exchange and files
// that fail in every way a read can fail, or that answer with nothing: no page throws, then or in the two minutes after,
// each says that something could not be read, and no figure and no "none" stands where nothing was read.
process.env.TZ = 'UTC';
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { page } from './_dom.mjs';
import { load, near } from './_load.mjs';

const tab = page(); mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: Date.UTC(2026, 11, 24, 12) });
// what these pages use of a browser besides (localhost: anywhere else there is no page of the copy agent)
Object.assign(location, { hostname: 'localhost', href: 'http://localhost/' });
Object.assign(globalThis, { scrollTo() {}, requestAnimationFrame: (f) => setTimeout(f, 16), WebSocket: class { constructor() { this.readyState = 0; } send() {} close() {} } });
const MD = load([...readFileSync(new URL('../index.html', import.meta.url), 'utf8').matchAll(/<script(?: defer)? src="(js\/[^"?]+)"/g)].map((m) => m[1]));   // (all of them, the lazy groups too)

const WALLET = '0x' + 'ab'.repeat(20), SID = '01a0b66f-1111-4222-8333-444455556666', ACCOUNT = `address=${WALLET}&sub=${SID}`;
const TABS = ['overview', 'live', 'performance', 'rewards', 'predict'].map((t) => `#/account?${ACCOUNT}&tab=${t}`), OF_ACCOUNT = [...TABS, '#/copytrade/sim?' + ACCOUNT, '#/tax?' + ACCOUNT, '#/favorites'];
const ALL = ['#/', '#/dashboard', '#/market', '#/market/btc-usd', '#/leaderboard', '#/copytrade', '#/copytrade/agent', '#/status', '#/account', '#/tax', ...OF_ACCOUNT, '#/predict', '#/predict/bettors', '#/predict/questions', '#/predict/makers', '#/predict/vig', '#/predict/bettor?address=' + WALLET, '#/predict/p/0x' + 'cd'.repeat(32), '#/notfound'];
const READS_NOTHING = ['#/copytrade/agent', '#/account', '#/tax', '#/notfound'];   // (without an account; the agent's page asks a program on this computer)

/** answer(path, url) → [status, text], or null: no connection */
let answer = null; const text = (b) => (typeof b === 'string' ? b : JSON.stringify(b)), pathOf = (url) => (/^https?:/.test(url) ? new URL(url).pathname.replace(/\/$/, '') : String(url).replace(/^\.\//, ''));
globalThis.fetch = async (url) => {
  const a = answer(pathOf(String(url)), String(url)); if (!a) throw new TypeError('Failed to fetch');
  return { ok: a[0] < 400, status: a[0], statusText: '', headers: { get: (k) => (/retry-after/i.test(k) && a[0] === 429 ? '1' : null) }, text: async () => a[1], json: async () => JSON.parse(a[1]), arrayBuffer: async () => new ArrayBuffer(0) };
};
const root = tab.document.createElement('div'); tab.document.body.appendChild(root); MD.router.root = root; const errors = []; console.warn = () => {};
const settle = async (n) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };
/** The page as it stands two minutes after it was opened (every read tried again, every timer of its run) */
async function visit(hash, stored = {}) {
  tab.store.clear(); for (const [k, v] of Object.entries(stored)) tab.store.set(k, JSON.stringify(v)); tab.store.set('md.favorites.v1', JSON.stringify([{ subaccountId: SID, address: WALLET, label: 'mine', addedAt: Date.now() }])); MD.api.clearCache(''); errors.length = 0;
  const e0 = console.error; console.error = (e) => { if (!(e instanceof MD.api.ApiError)) errors.push(String((e && e.stack) || e).split('\n').slice(0, 3).join(' ')); };   // (a read that failed, and is said on the page)
  try { location.hash = hash; MD.router.current = null; MD.router.dispatch(); await settle(10); for (let s = 0; s < 130; s += 0.5) { mock.timers.tick(500); await settle(3); } } finally { console.error = e0; }
  return root.textContent;
}
const figures = () => root.querySelectorAll('.v, .num').filter((x) => x.tagName !== 'TH' && x.tagName !== 'INPUT').map((x) => x.textContent.trim());
const NONSENSE = /NaN|undefined|Infinity|\[object|\bnull\b/, says = (t) => !!root.querySelector('.error') || /could not|did not (load|answer)|failed|unreachable|not published|snapshot yet/i.test(t);
const NONE = /\bNo (open |working )?(positions?|orders?|trades?|fills?|data|accounts?|transfers?|liquidations?|points|predictions?|bets?|questions?|bettors?|markets?|Meridian perps)\b|\bNone of\b|\bNothing (yet|here|found)/;

test('the pages below are all the router knows', () => assert.deepEqual(Object.keys(MD.router.pages).filter((n) => !ALL.some((h) => MD.router.parse(h).name === n)), []));

/** What is wrong with a page as it stands: something thrown, a word no visitor should read, a figure where `may` allows none */
function wrong(hash, t, may) {
  const out = []; if (errors.length) out.push('threw ' + errors[0]); if (hash !== '#/notfound' && /There is no page at this address/.test(t)) out.push('not opened: there is no such page'); if (NONSENSE.test(t)) out.push('"' + /.{0,30}(NaN|undefined|Infinity|\[object|\bnull\b).{0,20}/.exec(t)[0] + '"');
  const f = figures().filter((x) => /\d/.test(x) && !may(x)); if (f.length) out.push('figures: ' + f.slice(0, 5).join(' | ')); return out.map((x) => hash.replace(ACCOUNT, '…') + ': ' + x);
}

for (const [how, a] of Object.entries({ 'every read is a 503': [503, '{"message":"down"}'], 'there is no connection': null, 'every answer is empty': [200, ''], 'a maintenance page answers': [200, '<!doctype html><title>Back soon</title>'], 'every row has other fields': [200, '{"data":[{"x":1},{"x":2}],"hasNext":false}'], 'nothing is there (404)': [404, '{"message":"Not found"}'], 'the exchange refuses for now (429)': [429, '{"message":"Too many requests"}'] })) {
  test(how + ': every page says so, without a figure', async () => {
    answer = () => a; const bad = [];
    for (const hash of ALL) {
      const t = await visit(hash); bad.push(...wrong(hash, t, () => false)); if (READS_NOTHING.includes(hash)) continue;
      if (NONE.test(t)) bad.push(hash + ': "' + /.{0,20}(\bNo |None of|Nothing ).{0,50}/.exec(t)[0] + '"'); if (!says(t)) bad.push(hash + ' does not say so: ' + t.slice(0, 200));
    }
    assert.deepEqual(bad, []);
  });
}

test('Data status: a Predict snapshot that could not be read is not one that was never published', async () => {
  for (const [a, said, chip, not] of [[[503, '{"message":"down"}'], /The Predict snapshot could not be read \(HTTP 503\)/, /Predict snapshot\s*not read/, /not published|published yet/], [null, /The Predict snapshot could not be read \(no connection\)/, /Predict snapshot\s*not read/, /Predict snapshot\s*not published|published yet/], [[404, 'no such file'], /No Predict snapshot published yet/, /Predict snapshot\s*not published/, /snapshot could not be read|not read/]]) {
    answer = () => a; const t = await visit('#/status'); assert.match(t, said); assert.match(t, chip); assert.doesNotMatch(t, not);
  }
});

// the exchange knows the wallet and its markets, and that is all it says
const row = (x) => ({ data: [x], hasNext: false }), sub = { id: SID, account: WALLET, name: 'primary', createdAt: 1790000000000 };
const CORE = { '/v1/product': row({ id: 'p1', ticker: 'BTCUSD', displayTicker: 'BTC-USD', status: 'ACTIVE', quoteTokenAddress: '0x1', tickSize: '0.1', lotSize: '0.001', maxLeverage: 10, volume24h: '1', openInterest: '1', takerFee: '0.0003', makerFee: '0', fundingRate1h: '0.00001' }), '/v1/token': row({ id: 'usd', address: '0x1', name: 'USD' }), '/v1/product/market-price': row({ productId: 'p1', oraclePrice: '100', bestBidPrice: '99', bestAskPrice: '101' }), '/v1/subaccount': row(sub), ['/v1/subaccount/' + SID]: sub, '/v1/time': { time: Date.now() } };

test('a mistake in the site\'s own code that a page catches, and shows as something that could not be read, stands in the console as well', async () => {
  answer = (path) => (CORE[path] ? [200, text(CORE[path])] : [503, '']); const A = MD.api, slip = async () => { throw new TypeError('a slip'); }, LIVE = '#/account?' + ACCOUNT + '&tab=live';
  for (const [hash, name, lead] of [['#/dashboard', 'ref', 'The markets could not be read from Meridian'], ['#/market/btc-usd', 'ref', 'The market could not be read from Meridian'], ['#/dashboard', 'trades', 'The trades could not be read'], [LIVE, 'fillsPage', 'The fills could not be read'], [LIVE.replace('live', 'rewards'), 'pointsSummary', 'The points could not be read']]) {
    const was = A[name]; A[name] = slip; try { const t = await visit(hash); assert.ok(t.includes(lead + ': a slip'), hash + ' ' + name + ': ' + t.slice(0, 1500)); assert.match(errors.join(), /^TypeError: a slip\s+at /, hash + ' ' + name); } finally { A[name] = was; }
  }
});

test('an account\'s, a bettor\'s and a slip\'s page name the address of their preview card, for as long as they show what it shows', async () => {
  const R = MD.router, was = R.shareAs, SITE = MD.api.SITE_URL, slip = '0x' + 'cd'.repeat(32); let card = null; R.shareAs = (ctx, fn) => { card = fn; };
  answer = (path) => (CORE[path] ? [200, text(CORE[path])] : [503, '']); const at = (hash) => card(R.parse(hash)), open = async (hash) => { card = null; await visit(hash); assert.ok(card, hash); };
  try {
    await open('#/account?' + ACCOUNT); for (const more of ['', '&tab=overview', '&range=all&metric=pnl']) assert.equal(at('#/account?' + ACCOUNT + more), SITE + '/a/' + WALLET, more);
    for (const more of ['&tab=live', '&range=7d', '&metric=fees']) assert.equal(at('#/account?' + ACCOUNT + more), null, more); assert.equal(at('#/account?address=' + WALLET + '&sub=another'), null); assert.equal(at('#/tax?' + ACCOUNT), null);
    // a wallet with two subaccounts: its card is of the one with the most volume, which need not be the one on the page
    const two = '0x' + '5e'.repeat(20), of = (id) => ({ ...sub, id, account: two, name: id === SID ? 'primary' : 'second' }); answer = (path) => (path === '/v1/subaccount' ? [200, text({ data: [of(SID), of('5e5e5e5e-0000-4000-8000-000000000002')], hasNext: false })] : CORE[path] ? [200, text(CORE[path])] : [503, '']);
    await open('#/account?address=' + two); for (const more of ['', '&sub=' + SID]) assert.equal(at('#/account?address=' + two + more), null, 'the address bar\'s own link: ' + more); answer = (path) => (CORE[path] ? [200, text(CORE[path])] : [503, '']);
    await open('#/predict/bettor?address=' + WALLET); assert.equal(at('#/predict/bettor?address=' + WALLET), SITE + '/p/' + WALLET); assert.equal(at('#/predict/bettor?address=' + WALLET + '&t=1'), null); assert.equal(at('#/account?address=' + WALLET), null);
    await open('#/predict/p/' + slip); assert.equal(at('#/predict/p/' + slip), SITE + '/s/' + slip); assert.equal(at('#/predict/p/' + slip + '?r=abcd'), null); assert.equal(at('#/predict'), null);
  } finally { R.shareAs = was; }
});

test('an account of which only the name can be read: no tab shows a figure of it, or says that it has none', async () => {
  answer = (path) => (CORE[path] ? [200, text(CORE[path])] : [503, '{"message":"down"}']); const bad = [];
  for (const hash of OF_ACCOUNT) { const t = await visit(hash); bad.push(...wrong(hash, t, () => false)); if (NONE.test(t)) bad.push(hash + ': "' + /.{0,20}(\bNo |None of|Nothing ).{0,50}/.exec(t)[0] + '"'); if (!says(t)) bad.push(hash + ' does not say so: ' + t.slice(0, 200)); }
  assert.deepEqual(bad, []);
});

test('a market\'s volume, open interest, fees or funding rate has another name: the pages that show it say so, an account\'s goes on', async () => {
  const bad = [], market = CORE['/v1/product'].data[0], list = '{"data":[],"hasNext":false}';
  for (const [k, pages] of Object.entries({ volume24h: ['#/', '#/dashboard', '#/market/btc-usd'], openInterest: ['#/', '#/dashboard', '#/market/btc-usd'], takerFee: ['#/dashboard', '#/market/btc-usd'], makerFee: ['#/dashboard', '#/market/btc-usd'], fundingRate1h: ['#/dashboard', '#/market/btc-usd'] })) {
    answer = (path) => (path === '/v1/product' ? [200, text(row({ ...market, [k]: undefined, [k + 'Usd']: '1' }))] : CORE[path] ? [200, text(CORE[path])] : [503, '']);
    for (const hash of pages) { const t = await visit(hash); bad.push(...wrong(hash + ' ' + k, t, () => false)); if (!says(t)) bad.push(hash + ' ' + k + ' does not say so: ' + t.slice(0, 200)); }
    answer = (path, url) => [200, path === '/v1/product' ? text(row({ ...market, [k]: undefined })) : CORE[path] ? text(CORE[path]) : /total-volume/.test(path) ? '{"volumeUsd":"0"}' : list];
    const t = await visit(TABS[0]); if (errors.length || !/Equity\$0\.00/.test(t) || /cannot read/.test(t)) bad.push('the account without ' + k + ': ' + t.slice(0, 200));
  }
  assert.deepEqual(bad, []);
});

test('the Dashboard has the value of a company it knows the shares of, as an estimate, the largest first; of another it says none, nor of one on the day of a split', async () => {
  const market = CORE['/v1/product'].data[0], MARK = { ANT: 150, TSLA: 400, NVDA: 140, AAPL: 340 }, WAS = { ANT: 155, NVDA: 141 }, stocks = Object.keys(MARK).map((b) => ({ ...market, id: 'p-' + b, ticker: b + 'USD', displayTicker: b + '-USD', baseTokenName: b, marginMode: 'ISOLATED' }));
  answer = (path) => [200, path === '/v1/product' ? text({ data: [market, ...stocks], hasNext: false }) : path === '/v1/product/market-price' ? text({ data: stocks.map((p) => ({ productId: p.id, ...Object.fromEntries(['oraclePrice', 'bestBidPrice', 'bestAskPrice'].map((k) => [k, String(MARK[p.baseTokenName])])), price24hAgo: String(WAS[p.baseTokenName] || 0) })) }) : CORE[path] ? text(CORE[path]) : '{"data":[],"hasNext":false}'];
  const caps = async () => {
    MD.api.clearCache(''); await visit('#/dashboard'); assert.deepEqual(errors, []); const tables = root.querySelectorAll('table').filter((t) => /Market cap/.test(t.textContent)); assert.equal(tables.length, 2, 'Markets and Funding');
    const [a, b] = tables.map((t) => t.querySelectorAll('tbody tr').filter((r) => /^(ANT|TSLA|NVDA|AAPL)-USD/.test(r.textContent)).map((r) => r.children[1])); assert.deepEqual(a.map((c) => c.textContent), b.map((c) => c.textContent)); return a;
  };
  const cells = await caps(); assert.deepEqual(cells.map((c) => c.textContent), ['≈$4.94T', '≈$3.36T', '≈$2.00T', '—']); for (const c of cells.slice(0, 3)) assert.match(c.children[0].title, /^Estimated: the company's shares outstanding .* × the mark price$/);
  MARK.NVDA = 14; assert.deepEqual((await caps()).map((c) => c.textContent), ['≈$4.94T', '—', '≈$2.00T', '—'], 'ten new shares for one overnight');
  await visit('#/market'); assert.deepEqual(root.querySelectorAll('tbody tr').map((r) => /^(ANT|TSLA|NVDA|AAPL)-USD/.exec(r.textContent)).filter(Boolean).map((m) => m[1]), ['AAPL', 'NVDA', 'ANT', 'TSLA'], 'and the list of the markets has the same order that day'); assert.deepEqual(errors, []);
});

test('the Dashboard keeps its liquidations and the time of its trades when a later read fails', async () => {
  let down = false; const liq = { id: 'l1', productId: CORE['/v1/product'].data[0].id, subaccountId: SID, createdAt: 1790000000000, side: 0, quantity: '1', price: '88', liquidationPrice: '88', notional: '88', cause: 'MarkChanged' };
  answer = (path) => (down && /liquidation|\/order\/trade/.test(path) ? [503, '{"message":"down"}'] : path === '/v1/position/liquidation' ? [200, text({ data: [liq], hasNext: false })] : CORE[path] ? [200, text(CORE[path])] : [200, '{"data":[],"hasNext":false}']);
  const card = (t) => root.querySelectorAll('.card').find((c) => c.querySelector('h2') && c.querySelector('h2').textContent.trim() === t).textContent, at = () => (/last at ([\d:]+)/.exec(card('Live trades')) || [])[1];
  Object.defineProperty(MD.api.ws, 'status', { get: () => 'closed', set() {}, configurable: true });   // (a network that lets no live connection through)
  try {
  await visit('#/dashboard'); assert.match(card('Liquidations'), /BTC-USD/); const was = at(); assert.ok(was, card('Live trades'));
  down = true; for (let i = 0; i < 260; i++) { mock.timers.tick(500); await settle(3); } assert.match(card('Liquidations'), /BTC-USD/, 'the rows stay'); assert.equal(at(), was, 'when it last came, not when it was last tried');
  } finally { Object.defineProperty(MD.api.ws, 'status', { value: 'closed', writable: true, enumerable: true, configurable: true }); }
});

test('the list of markets, also under a wrong address, goes on with the prices as every other page does', async () => {
  let price = 100; answer = (path) => (path === '/v1/product/market-price' ? [200, text({ data: [{ productId: CORE['/v1/product'].data[0].id, oraclePrice: String(price), bestBidPrice: String(price), bestAskPrice: String(price) }] })] : CORE[path] ? [200, text(CORE[path])] : [200, '{"data":[],"hasNext":false}']);
  for (const hash of ['#/market', '#/market/nosuch']) { price = 100; assert.match(await visit(hash), /BTC-USD(Bitcoin)?100/, hash); price = 123; for (let i = 0; i < 130; i++) { mock.timers.tick(500); await settle(3); } assert.match(root.textContent, /BTC-USD(Bitcoin)?123/, hash); }
});

{ // an account that opened with $1,000, makes $2 a day and pays $1 of it in funding, charged every hour and settled at once
  const DAY = 86400000, HOUR = 3600000, born = sub.createdAt, days = (t) => Math.max(0, (t - born) / DAY), UNIT = { hour: HOUR, day: DAY }, floor = (t) => Math.floor(t / HOUR) * HOUR;
  const bucket = { balance: (t, e) => ({ time: t, tokenId: 'usd', balance: 1000 + days(e), realizedPnl: 2 * days(e), realizedFunding: -days(e), tradingFee: 0, deposit: 1000, withdrawal: 0 }), 'unrealized-pnl': (t) => ({ time: t, tokenId: 'usd', unrealizedPnl: 0 }), volume: (t) => ({ time: t, volumeUsd: 10 }),
    'performance-history': (t, e, first) => ({ time: t, equityUsd: 1000 + days(e), depositsUsd: t <= born ? 1000 : 0, withdrawalsUsd: 0, pnlUsd: days(e) - days(first), timeWeightedReturn: (1000 + days(e)) / (1000 + days(first)) - 1 }) };
  const history = (name, q) => { const [, unit, n] = /(hour|day)(\d+)/.exec(q.get('resolution')), ms = UNIT[unit] * n, end = Number(q.get('endTime')) || Date.now(), first = Math.floor(Math.max(born, q.get('startTime')) / ms) * ms, rows = []; for (let t = first; t <= end; t += ms) rows.push(bucket[name](t, Math.min(t + ms, Date.now()), first)); return { data: rows, hasNext: false }; };
  const performance = () => ({ asOf: Date.now(), equityUsd: 1000 + days(Date.now()), periods: [['24h', 1], ['7D', 7], ['30D', 30], ['all', 1e4]].map(([period, n]) => { const from = Math.max(floor(born), floor(Date.now()) - n * DAY), pnl = days(Date.now()) - days(from); return { period, startTime: from, openingEquityUsd: from < born ? 0 : 1000 + days(from), depositsUsd: from < born ? 1000 : 0, withdrawalsUsd: 0, pnlUsd: pnl, timeWeightedReturn: 0.031, maxDrawdown: 0.0125, closedPositions: 4, winRate: 0.75 }; }) });
  const charges = (q) => { const rows = []; for (let t = Math.ceil(q.get('startTime') / HOUR) * HOUR; t <= (Number(q.get('endTime')) || Date.now()); t += HOUR) rows.push({ time: t, positionId: 'x', productId: 'p1', fundingCharge: 1 / 24 }); return { data: rows, hasNext: false }; };
  const world = (...down) => (path, url) => { const name = path.split('/').pop(), q = new URL(url).searchParams, there = /archive/.test(url) ? { performance, funding: () => charges(q), 'total-volume': () => ({ volumeUsd: '900' }), ...Object.fromEntries(Object.keys(bucket).map((k) => [k, () => history(k, q)])) }[name] : null; return there ? (down.includes(name) ? [503, ''] : [200, text(there())]) : CORE[path] ? [200, text(CORE[path])] : [200, '{"data":[],"hasNext":false}']; };
  const tile = (k) => root.querySelectorAll('.stat').find((x) => x.querySelector('.k').textContent === k), value = (k) => { const s = tile(k); return s ? s.querySelector('.v').textContent : 'no tile ' + k; }, tip = (k) => (tile(k) || { title: 'no tile ' + k }).title;
  const open = async (...down) => { answer = world(...down); const t = await visit('#/account?' + ACCOUNT + '&range=30d'); assert.deepEqual(errors, [], down.join()); return t; }, OWN = /The exchange gave no figures of its own just now/, eight = ['PnL', 'Trading return', 'Win rate', 'Max drawdown', 'Volume', 'Funding', 'Fees', 'Sharpe'];
  test('an account of which a part cannot be read: each figure says what it is made of, and none waits for another', async () => {
    // everything there: a dollar for each of the 30 days, and one more for each day's part of the hour in progress
    const said = () => [value('PnL'), value('Trading return'), value('Win rate'), value('Max drawdown')], THEIRS = ['+3.1%', '75.0%', '1.25%'], stands = (what) => { const [pnl, ...rest] = said(); assert.match(pnl, /^\+\$30\.0\d$/, what); assert.deepEqual(rest, THEIRS, what); };
    await open(); assert.deepEqual(root.querySelectorAll('.stat .k').map((x) => x.textContent), eight); stands('everything there'); assert.match(value('Funding'), /^-\$30\.\d\d$/); for (const k of eight) assert.doesNotMatch(tip(k), OWN, k);
    // the charges not read: what settled, by its own name; not there yet: "…", and the rest stands
    await open('funding'); stands('no charges'); assert.equal(value('Funding'), 'no tile Funding'); assert.match(value('Funding settled'), /^-\$30\.\d\d$/); assert.match(tip('Funding settled'), /could not be read/);
    const { fetch } = globalThis; globalThis.fetch = (url, o) => (/subaccount\/funding/.test(url) ? new Promise(() => {}) : fetch(url, o));
    try { MD.api.clearCache(''); answer = world(); MD.router.current = null; MD.router.dispatch(); await settle(10); for (let i = 0; i < 6; i++) { mock.timers.tick(500); await settle(3); } stands('charges on their way'); assert.equal(value('Funding'), '…'); assert.match(value('Volume'), /^\$\d/); assert.match(value('Sharpe'), /\d/); } finally { globalThis.fetch = fetch; }
    // the exchange gives no figures of its own: worked out from its history, and said; no history either: from its ledger
    for (const down of [['performance'], ['performance', 'performance-history']]) { await open(...down); assert.match(value('PnL'), /^\+\$30\.\d\d$/, down.join()); assert.match(value('Trading return'), /^\+2\.\d%$/); assert.equal(value('Win rate'), '—'); for (const k of ['PnL', 'Trading return', 'Max drawdown']) assert.match(tip(k), OWN, k); }
    // its figures without any history: they stand, the chart says what is missing, and what only the history tells is not known
    const t = await open('performance-history', 'balance'); assert.match(t, /History unavailable/); stands('no history'); assert.deepEqual(['Funding', 'Fees', 'Sharpe'].map(value), ['—', '—', '—']);
  });

  test('an account that only withdrew: the fees of its withdrawals are in its Fees, as they are in its PnL', async () => {
    // five withdrawals in the last days, a dollar each; the rest of the account stands still
    const taken = (t) => Math.min(5, Math.max(0, Math.floor((t - (Date.now() - 6 * DAY)) / DAY)));
    const page = async (hash, [fee, each] = [0, 1]) => { answer = (path, url) => { const a = world('performance', 'performance-history')(path, url); if (!/archive/.test(url)) return a; if (/funding$/.test(path)) return [200, '{"data":[],"hasNext":false}']; if (!/subaccount\/(balance|volume)$/.test(path)) return a; const rows = JSON.parse(a[1]), ms = rows.data.length > 1 ? rows.data[1].time - rows.data[0].time : DAY; rows.data.forEach((r) => { const n = taken(r.time + ms); Object.assign(r, { realizedPnl: 0, realizedFunding: 0, volumeUsd: 0, tradingFee: -fee * n, balance: 1000 - (100 + fee + each) * n, withdrawal: -100 * n, withdrawalFee: -each * n }); }); return [200, text(rows)]; }; const t = await visit('#/account?' + ACCOUNT + hash); assert.deepEqual(errors, []); return t; };
    await page('&range=30d'); assert.equal(value('PnL'), '-$5.00'); assert.equal(value('Fees'), '$5.00'); assert.match(tile('Fees').textContent, /\$5\.00\$5\.00 for withdrawals$/); assert.match(tip('Fees'), /the fees of withdrawals/); assert.equal(value('Sharpe'), '—');
    await page('&range=30d', [0.5, 0]); assert.equal(value('Fees'), '$2.50'); assert.match(tile('Fees').textContent, /\$2\.50$/, 'trading fees alone: nothing to split'); await page('&range=30d', [0.5, 1]); assert.match(tile('Fees').textContent, /\$7\.50\$2\.50 trading · \$5\.00 for withdrawals$/);
    await page('&range=30d&metric=fees'); assert.match(root.querySelector('canvas').getAttribute('aria-label'), /^Fees \(cumulative\)\..* Last \$5\.00, highest \$5\.00, lowest \$0\.00$/, 'and in the chart');
    await page('&range=all&tab=performance'); assert.match(root.textContent, /Fees paidincl\. \$5\.00 for withdrawals\$5\.00/);
  });

  test('the table a visitor chose on an account is in its address: Back from a market\'s page, or a reload, returns to it', async () => {
    const on = () => root.querySelectorAll('.tabs').at(-1).querySelectorAll('button').find((x) => x.attrs['aria-selected'] === 'true' || x.classList.contains('on')).textContent;
    await open(); const was = on(); root.querySelectorAll('.tabs').at(-1).querySelectorAll('button').find((x) => /^Fills/.test(x.textContent)).click(); await settle(10); assert.match(on(), /^Fills/); assert.doesNotMatch(was, /^Fills/);
    const link = location.hash; assert.match(link, /[?&]table=fills(&|$)/); await visit('#/market/btc-usd'); await visit(link); assert.match(on(), /^Fills/); await visit(link.replace('table=fills', 'table=nonsense')); assert.equal(on(), was);
  });

  test('its figures go on with its equity between two answers of the exchange; a transfer, an answer that stands still and one that does not come', async () => {
    // one position besides, a coin bought at 100: the exchange's figures have it at 100, its price is another by now
    let price = 107, age = 60000, paid = 0; const at = () => floor(Date.now()), OF = '#/account?' + ACCOUNT + '&range=', since = () => root.querySelectorAll('.dim').map((x) => x.textContent).find((x) => /^Since (the account|\w{3} \d)/.test(x)) || '';
    const theirs = () => { const p = performance(); p.asOf = Date.now() - age; p.periods.forEach((x) => { x.peakTime = Date.UTC(2026, 11, 16, 18); x.troughTime = Date.UTC(2026, 11, 20, 11); }); return p; }, fees = { fundingUsd: '0', positionFeeUsd: '1.5' };
    const holds = (path, url) => {
      if (/archive/.test(url)) { if (/performance$/.test(path)) return [200, text(theirs())]; if (!paid || !/subaccount\/balance$/.test(path)) return world()(path, url); const rows = JSON.parse(world()(path, url)[1]); rows.data.forEach((r) => { if (r.time >= at() - 8 * HOUR) { r.balance += paid; r.deposit += paid; } }); return [200, text(rows)]; }
      if (path === '/v1/subaccount/balance') return [200, text(row({ tokenAddress: '0x1', tokenName: 'USD', amount: String(1000 + days(Date.now()) + paid), available: '900', totalUsed: '100' }))];
      if (path === '/v1/position') return [200, text(row({ id: 'x', productId: 'p1', size: '1', side: '0', cost: '100', createdAt: born, updatedAt: born, unrealizedPnl: '0', realizedPnl: '0', totalIncreaseNotional: '100', totalIncreaseQuantity: '1', ...fees }))];
      return /market-price/.test(path) ? [200, text({ data: [{ productId: 'p1', oraclePrice: String(price) }] })] : world()(path, url);
    };
    const go = async (range = '30d') => { answer = holds; await visit(OF + range); assert.deepEqual(errors, []); return value('PnL'); };
    assert.match(await go(), /^\+\$37\.0\d$/, 'the seven dollars since'); assert.doesNotMatch(since(), /up to/); assert.doesNotMatch(tip('PnL'), OWN); near(assert, parseFloat(value('Trading return')), (1.031 * (1 + 7 / 1100) - 1) * 100, 0.06);
    assert.match(tile('Max drawdown').textContent, /1\.25%Dec 16 – Dec 20$/); assert.match(tile('Fees').textContent, /\+ \$1\.50 of position fees not settled yet/); await go('24h'); assert.doesNotMatch(tile('Max drawdown').textContent, /Dec/, 'in dollars there');
    // the same on the Performance tab
    answer = holds; await visit(OF + 'all&tab=performance'); assert.match(value('Total PnL'), new RegExp('^\\+\\$' + Math.floor(days(Date.now()) + 7) + '\\.')); assert.match(tile('Max drawdown').textContent, /Dec 16 – Dec 20$/);
    // $500 paid in this hour: what the exchange said, and once that is more than ten minutes ago, of when it is
    paid = 500; assert.match(await go(), /^\+\$30\.0\d$/); assert.doesNotMatch(since(), /up to/); age = 12 * 60000; assert.match(await go(), /^\+\$30\.0\d$/); assert.match(since(), /, up to \d\d:\d\d$/); paid = 0; assert.match(await go(), /^\+\$37\.0\d$/); assert.doesNotMatch(since(), /up to/);
    // an answer that has stood still for a quarter of an hour is none
    age = 20 * 60000; assert.match(await go(), /^\+\$37\.\d\d$/, 'from the start of its first 8 hours'); assert.match(tip('PnL'), OWN); assert.match(tip('Max drawdown'), /read once for each 8 hours/); assert.match(tile('Max drawdown').textContent, /or larger$/); assert.equal(value('Win rate'), '—');
    // one that does not come: the account is there at once, its figures after four seconds from the history, and the exchange's own when they arrive
    age = 60000; const { fetch } = globalThis; let come = null; globalThis.fetch = (url, o) => (/subaccount\/performance\?/.test(url) && !come ? new Promise((ok) => { come = () => ok(fetch(url, o)); }) : fetch(url, o));
    const pass = async (s) => { for (let i = 0; i < s; i++) { mock.timers.tick(1000); await settle(4); } };
    try {
      MD.api.clearCache(''); MD.router.current = null; MD.router.dispatch(); await settle(20); assert.match(root.querySelector('.state-card').textContent, /^Equity\$1,\d{3}/); assert.match(root.textContent, /Loading history/); assert.match(value('PnL'), /^no tile/);
      await pass(3); assert.match(value('PnL'), /^no tile/, 'waited for'); await pass(2); assert.match(value('PnL'), /^\+\$37\.\d\d$/); assert.match(tip('PnL'), OWN); assert.equal(value('Win rate'), '—');
      come(); await pass(1); assert.doesNotMatch(tip('PnL'), OWN); assert.equal(value('Win rate'), '75.0%'); assert.match(value('PnL'), /^\+\$37\.0\d$/);
    } finally { globalThis.fetch = fetch; }
    // the exchange's total volume cannot be read: the days' volumes come to the same
    answer = (path, url) => (/total-volume/.test(path) ? [503, ''] : holds(path, url)); await visit(OF + 'all'); assert.match(value('Volume'), /^\$\d/);
  });
}

test('the Dashboard while its stream goes on and the minute\'s read does not: open interest, funding and a volume the stream has not brought say of when they are, until it answers again', async () => {
  const fine = (path) => [200, CORE[path] ? text(CORE[path]) : '{"data":[],"hasNext":false}'], ws = MD.api.ws, { subscribe } = ws, now = () => MD.util.fmtHM(Date.now()); let tick = null, live = { markPx: '100', vol24h: '7' };
  const starts = (sel, k) => root.querySelectorAll(sel).find((x) => x.textContent.startsWith(k)), tile = (k) => starts('.stat', k), pass = async (s) => { for (let i = 0; i < s; i++) { tick({ data: live }); mock.timers.tick(1000); await settle(3); } };
  const old = () => [tile('24h volume'), tile('Trading fees'), tile('Open interest'), starts('.card-head', 'Markets'), starts('.card-head', 'Funding')].map((el) => (el.querySelectorAll('span').find((x) => /reads since then have failed/.test(x.title)) || { textContent: '' }).textContent);
  ws.subscribe = (type, key, f) => { if (type === 'Ticker') tick = f; return () => {}; };
  try {
    answer = (path) => (/projected-rate/.test(path) ? [200, text({ data: [{ productId: 'p1', fundingRateProjected1h: '0.00002' }], hasNext: false })] : fine(path)); const good = answer; await visit('#/dashboard'); await pass(5); assert.deepEqual(errors, []); assert.deepEqual(old(), ['', '', '', '', '']);
    // both reads fail: what they brought is from the last one that worked; the volume comes with the stream
    let t = ''; const { get } = MD.api; MD.api.get = (url, o) => get(url, o).then((r) => { if (/product\?limit/.test(url)) t = now(); return r; }); await pass(60); assert.match(t, /^\d\d:\d\d$/); MD.api.get = get;
    answer = (path) => (path === '/v1/product' || /projected-rate/.test(path) ? [503, ''] : fine(path)); await pass(150); assert.deepEqual(old(), ['', '', 'as of ' + t, 'open interest and funding as of ' + t, 'last charges and projected rates as of ' + t]); assert.match(tile('Open interest').textContent, /\$\d/, 'the figure stays');
    live = { markPx: '100' }; await pass(3); assert.deepEqual(old().slice(0, 4), ['as of ' + t, 'as of ' + t, 'as of ' + t, 'open interest, volume and funding as of ' + t], 'a stream that brings no volume');
    answer = good; await pass(62); assert.deepEqual(old(), ['', '', '', '', ''], 'answered again');
    // one of the two
    answer = (path) => (/projected-rate/.test(path) ? [503, ''] : fine(path)); await pass(150); const [, , oi, markets, funding] = old(); assert.equal(oi, ''); assert.match(markets, /^funding as of \d\d:\d\d$/); assert.match(funding, /^projected rates as of \d\d:\d\d$/);
    // no answer at all, neither a failure: said after 20 seconds, not a minute later
    answer = good; await pass(62); assert.deepEqual(old(), ['', '', '', '', '']); const { fetch } = globalThis; globalThis.fetch = (url, o) => (/product\?limit/.test(url) ? new Promise(() => {}) : fetch(url, o)); try { await pass(85); assert.match(old()[2], /^as of \d\d:\d\d$/); } finally { globalThis.fetch = fetch; }
  } finally { ws.subscribe = subscribe; await visit('#/notfound'); }
});

test('the copy agent stopped a minute ago: its page says so by the exchange\'s clock, with the device\'s own right or two hours off', async () => {
  try {
    for (const hours of [0, 2, -2]) {
      let up = true; MD.util.clockSkew = -hours * 3600000;
      answer = (path, url) => (/^http:\/\/127\.0\.0\.1/.test(url) ? (up ? [200, '{}'] : null) : [200, CORE[path] ? text(CORE[path]) : '{"data":[],"hasNext":false}']);
      assert.match(await visit('#/copytrade/agent', { 'md.agent.seen': true }), /polls the agent every 3 s · updated \d/); assert.deepEqual(errors, []);
      up = false; for (let s = 0; s < 60; s += 0.5) { mock.timers.tick(500); await settle(3); }
      assert.match(root.textContent, /· last answer [3-6]\ds ago/, `the device's clock ${hours} hours off`);
    }
  } finally { MD.util.clockSkew = 0; }
});

test('answers that are in order and hold nothing: no page throws, and nothing adds up to more than zero', async () => {
  answer = (path, url) => [200, /graphql/.test(url) ? '{"data":{}}' : /^data\//.test(path) ? '{}' : '{"data":[],"hasNext":false}']; const bad = [];
  for (const hash of ALL) bad.push(...wrong(hash, await visit(hash), (x) => !/[1-9]/.test(x)));
  // and the same for an account that is there and has nothing
  answer = (path, url) => [200, CORE[path] ? text(CORE[path]) : /graphql/.test(url) ? '{"data":{}}' : /^data\//.test(path) ? '{}' : /total-volume/.test(path) ? '{"volumeUsd":"0"}' : '{"data":[],"hasNext":false}'];
  for (const hash of OF_ACCOUNT) bad.push(...wrong(hash, await visit(hash), (x) => !/[1-9]/.test(x)));
  assert.deepEqual(bad, []);
});
