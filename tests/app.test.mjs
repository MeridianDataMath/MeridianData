// js/app.js. The device's clock against the exchange's (U.now): measured at start, again when it failed or the device's
// clock was set meanwhile, waited for a second at most, and used for the interval windows and the ages. And what the
// search box makes of what it is given.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { load, near } from './_load.mjs';

// timers that outlive a test (the ages on a page, the limit of a wait) shall not hold this process open
for (const k of ['setInterval', 'setTimeout']) { const f = globalThis[k]; globalThis[k] = (...a) => { const t = f(...a); if (t && t.unref) t.unref(); return t; }; }
globalThis.document = { readyState: 'loading', addEventListener() {}, querySelectorAll: () => [], querySelector: () => null };   // (loading: app.js defines itself and does not start)
const MD = load(['js/util.js', 'js/api.js', 'js/analytics.js']); MD.router = { pages: {} }; load(['js/app.js']); const U = MD.util, AN = MD.analytics, H = U.HOUR;
// what this machine shows (off ms ahead of the true time), and an exchange that knows the true time
const real = Date.now; let off = 0, asked = 0, down = false; Date.now = () => real() + off;
const exchange = async () => { asked++; if (down) return { ok: false, status: 404, statusText: '', headers: { get: () => null }, text: async () => '' }; return { ok: true, status: 200, headers: { get: () => null }, text: async () => JSON.stringify({ time: String(real()) }) }; };
globalThis.fetch = exchange;
const check = async () => { MD.checkClock(); await U.clockReady; };

test('the glossary says what the Predict figures do: records at the verdict, claimed or not; prices of Kalshi\'s markets too', () => {
  // (the styles' limits stand once, in js/analytics.js)
  const d = new Map(MD.DEFINITIONS), said = d.get('Trading style'); assert.equal(said, 'Average holding time of closed positions: Scalper < 1 h, Intraday < 1 day, Swing < 7 days, otherwise Long-term.'); for (const [name, to] of MD.analytics.STYLES) { assert.ok(said.includes(name)); assert.equal(MD.analytics.styleFromDuration(Math.min(to, 1e12) - 1), name); } assert.match(d.get('Win rate'), /over the decided predictions, each at its verdict, claimed or not, except those whose tokens the wallet had sold before it/);
  for (const k of ['Win rate', 'Settled vs claimed (Predict)']) assert.doesNotMatch(d.get(k), /predictions that have been claimed|only once it is claimed|but the won \/ lost counts/);
  assert.match(d.get('Vig (Predict)'), /Polymarket's or, for a question mirrored from Kalshi, Kalshi's/);
});

test('an error of hours is corrected, one of seconds is left alone, and a clock set right meanwhile is measured again', async () => {
  off = 2 * H; await check(); near(assert, U.clockSkew, -2 * H, 5000); near(assert, U.now(), real(), 5000); assert.equal(asked, 1);
  assert.equal(AN.startFor('24h'), Math.floor(real() / H) * H - U.DAY, 'the 24h window'); assert.equal(AN.appWindow('24h').from, Math.floor(real() / H) * H - U.DAY);
  assert.equal(U.fmtAgo(real() - 5.5 * 60000), '5m ago');   // (not at the edge of a minute: the measured error may be half a millisecond off)
  await check(); assert.equal(asked, 1, 'nothing changed: not asked again');
  off = 0; await check(); assert.equal(U.clockSkew, 0, 'the old correction would now be wrong by two hours'); assert.equal(asked, 2);
  off = 5000; await check(); assert.equal(asked, 2); assert.equal(U.clockSkew, 0);
  off = -3 * H; down = true; await check(); assert.equal(asked, 3); await check(); assert.equal(asked, 4, 'it failed: tried again at the next check');
  down = false; await check(); near(assert, U.clockSkew, 3 * H, 5000); off = 0; await check();
});

test('an answer that was under way for an hour (the laptop slept) is not believed; the next measurement is', async () => {
  let arrive; globalThis.fetch = () => { asked++; const time = String(real()); return new Promise((r) => { arrive = () => r({ ok: true, status: 200, headers: { get: () => null }, text: async () => JSON.stringify({ time }) }); }); };
  try {
    const n = asked; off = H; MD.checkClock(); const first = U.clockReady; await new Promise((r) => setImmediate(r)); MD.checkClock(); assert.equal(asked, n + 1, 'one measurement at a time');
    off = 2 * H; arrive(); await first; assert.equal(U.clockSkew, 0, 'half of the wait is not an error of the clock');
    globalThis.fetch = exchange; await check(); near(assert, U.clockSkew, -2 * H, 5000);
  } finally { globalThis.fetch = exchange; off = 0; await check(); }
});

test('an exchange that does not answer holds the first window back for a second, no longer', async () => {
  mock.timers.enable({ apis: ['setTimeout'] }); globalThis.fetch = () => new Promise(() => {});
  try {
    off = H; MD.checkClock(); let gone = false; U.clockSoon.then(() => { gone = true; }); const turn = () => new Promise((r) => setImmediate(r));
    mock.timers.tick(900); await turn(); assert.equal(gone, false); mock.timers.tick(150); await turn(); assert.equal(gone, true); assert.equal(U.clockSkew, 0);
  } finally { mock.timers.reset(); globalThis.fetch = exchange; off = 0; }
});

test('the search says "no activity" only when it knows: a Predict record that could not be read is said and can be tried again', async () => {
  const x = '0x' + '5c'.repeat(20), went = [], keep = [MD.api.subaccountsOf, MD.api.signerByAddress, MD.predict, MD.router.navigate, globalThis.location]; let found; globalThis.location = { hash: '#/' };
  MD.api.subaccountsOf = async () => []; MD.api.signerByAddress = async () => null; MD.router.navigate = (path, params) => went.push([path, params && params.address]);
  MD.predict = { wallets: { predictAddress: async () => found, hasActivity: async () => false } };
  try {
    found = { address: x, owner: x, via: x, active: null, unread: new Error('HTTP 503') }; assert.match((await MD.search(x)).error, /could not be read just now: try again/); assert.deepEqual(went, []);
    found = { address: x, owner: x, via: x, active: false }; assert.match((await MD.search(x)).error, /No Meridian perps account or Predict activity found/);
    found = { address: x, owner: x, via: x, active: true }; assert.ok((await MD.search(x)).ok); assert.deepEqual(went, [['/predict/bettor', x]]);
  } finally { [MD.api.subaccountsOf, MD.api.signerByAddress, MD.predict, MD.router.navigate, globalThis.location] = keep; }
});

test('the search opens a market by its ticker, its asset or its name, in any case; an address or an id goes where it went, without asking for the markets; nonsense is said', async () => {
  const m = (base, status = 'ACTIVE') => ({ baseTokenName: base, ticker: base + 'USD', displayTicker: base + '-USD', status }), went = [], store = {}, sub = '01a0b66f-1111-4222-8333-444455556666'; let read = 0, refused = false;
  const keep = [MD.api.products, MD.api.subaccountsOf, MD.api.subaccount, MD.router.navigate, globalThis.location, U.storage.get, U.storage.set]; globalThis.location = { hash: '#/' }; U.storage.get = (k, d) => (k in store ? store[k] : d); U.storage.set = (k, v) => { store[k] = v; };
  MD.api.products = async () => { read++; if (refused) throw new Error('HTTP 503'); return ['BTC', 'ETH', 'XAU', 'NVDA'].map((b) => m(b)); }; MD.api.subaccountsOf = async () => [{ id: sub }]; MD.api.subaccount = async () => ({ id: sub, account: '0x' + 'ab'.repeat(20) }); MD.router.navigate = (path, params) => went.push(path + (params && params.sub ? ' ' + params.sub : ''));
  try {
    for (const [text, path, name] of [['ETH', '/market/eth-usd', 'ETH-USD'], ['eth-usd', '/market/eth-usd', 'ETH-USD'], [' nvda ', '/market/nvda-usd', 'NVDA-USD'], ['Gold', '/market/xau-usd', 'XAU-USD'], ['https://meridian.thedatahub.xyz/market/btc-usd?x=1', '/market/btc-usd', 'BTC-USD'], ['http://localhost:8080/#/market/xau-usd', '/market/xau-usd', 'XAU-USD']]) {
      went.length = 0; assert.deepEqual(await MD.search(text), { ok: true, found: name }, text); assert.deepEqual(went, [path], text); assert.equal(MD.recent.list()[0], name, 'the recent search is the market');
    }
    assert.deepEqual(MD.recent.list(), ['XAU-USD', 'BTC-USD', 'NVDA-USD', 'ETH-USD'], 'each once'); read = went.length = 0;
    await MD.search('0x' + 'ab'.repeat(20)); await MD.search(sub); await MD.search('0x' + 'c1'.repeat(32)); assert.deepEqual(went, ['/account ' + sub, '/account ' + sub, '/predict/p/0x' + 'c1'.repeat(32)]); assert.equal(read, 0);
    const two = sub.replace('66f', '77f'), link = 'https://meridian.thedatahub.xyz/account?address=0x' + 'ab'.repeat(20) + '&sub='; MD.api.subaccountsOf = async () => [{ id: sub }, { id: two }]; went.length = 0; await MD.search(link + two); await MD.search(link + sub.replace('66f', '88f')); assert.deepEqual(went, ['/account ' + two, '/account ' + sub], 'the subaccount of the link, if the wallet has it');
    went.length = 0; const l = MD.recent.list(); for (const text of ['Cuba', '0x1234']) assert.match((await MD.search(text)).error, /^Nothing found\. Enter a market \(ETH or gold\), a wallet address/); assert.match((await MD.search(' ')).error, /^Enter a market, a wallet address/); refused = true; assert.equal((await MD.search('eth')).error, 'The markets could not be read: HTTP 503'); assert.deepEqual(went, []); assert.deepEqual(MD.recent.list(), l);
  } finally { [MD.api.products, MD.api.subaccountsOf, MD.api.subaccount, MD.router.navigate, globalThis.location, U.storage.get, U.storage.set] = keep; }
});

test('the search box opens an address, a subaccount or a slip, also from a pasted link or without the 0x', () => {
  const a = 'Ab'.repeat(20), id = '01A0b66f-1111-4222-8333-444455556666', slip = 'C1'.repeat(32), t = MD.searchTerm;
  assert.deepEqual(t('  0x' + a + ' '), { v: '0x' + a }); assert.deepEqual(t(a), { v: '0x' + a });
  assert.deepEqual(t('https://meridian.thedatahub.xyz/a/0x' + a), { v: '0x' + a });
  assert.deepEqual(t('https://meridian.thedatahub.xyz/#/account?address=0x' + a + '&sub=' + id), { v: '0x' + a, sub: id.toLowerCase() });
  assert.deepEqual(t('0x' + slip), { slip: '0x' + slip.toLowerCase() }); assert.deepEqual(t('https://meridian.thedatahub.xyz/s/0x' + slip + '?r=abcd'), { slip: '0x' + slip.toLowerCase() });
  assert.deepEqual(t(id), { v: id }); assert.deepEqual(t('https://x.test/#/account?sub=' + id), { v: id });
  for (const u of ['https://app.meridian.xyz/ETH-USD', 'https://app.meridian.xyz/ETH-USD?ref=x', 'app.meridian.xyz/ETH-USD/', 'https://meridian.thedatahub.xyz/market/ETH-USD?x=1']) assert.deepEqual(t(u), { v: 'ETH-USD' }, u);
  assert.deepEqual(t('https://app.meridian.xyz/portfolio'), { v: 'https://app.meridian.xyz/portfolio' });
  assert.deepEqual(t('0x1234'), { v: '0x1234' }); assert.deepEqual(t(null), { v: '' });
});
