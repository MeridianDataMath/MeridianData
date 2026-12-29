// A stand-in for everybody the site reads from, for the tests of scripts/check-sources.mjs and of the health job that runs
// it: Meridian's API, its stream and its app, the other services, the live site itself. Each answers as it did on
// 28 December 2026, in the same form with made-up values. Nothing here reaches the network.
import { asked as hosts, routes } from '../scripts/check-sources.mjs';

const H = 3600000, ORIGINS = { 'api.meridian.xyz': 'api', 'archive.meridian.xyz': 'archive', 'tradingview.meridian.xyz': 'tradingview' };
export const A1 = '0x' + 'a1'.repeat(20), A2 = '0x' + 'a2'.repeat(20), A3 = '0x' + 'a3'.repeat(20);
export const SITE = 'https://site.example', POLICY = `default-src 'self'; connect-src 'self' ${hosts().join(' ')}; object-src 'none'`;
const iso = (t) => new Date(t).toISOString(), sec = (t) => Math.floor(t / 1000);
export const json = (body, status = 200, headers = { 'access-control-allow-origin': '*' }) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

/** The start page of a made-up app and its scripts, as a build leaves them. release: goes into the file names and into every
 *  short name; words: the sentences of its Trade Stats; folder: the release's own, where it has one ('dpl_…/') */
export const app = (release = 'aaaa1111', words = ['Net gain of the period, fees and funding counted.', 'A closed position that breaks even counts as a win.'], folder = '') => ({
  '/': `<!doctype html><script>boot()</script><script type="module" crossorigin="" src="/assets/${folder}index-${release}.js"></script><link rel="modulepreload" href="/assets/${folder}vendor-${release}.js">`,
  [`/assets/${folder}index-${release}.js`]: `const ${release.slice(0, 4)}=["assets/${folder}trade-stats.lazy-${release}.js"];import("./trade-stats.lazy-${release}.js");`,
  [`/assets/${folder}trade-stats.lazy-${release}.js`]: `!function(){try{e._sentryDebugIds[n]="${release}-dead-beef"}catch{}}();import{t as ${release.slice(0, 4)}}from"./vendor-${release}.js";function ${release.slice(4)}(e){return{label:"Return",tip:\`${words[0]}\`,b:'${words[1]}',c:\`Largest fall: \${e.maxDrawdown===null?"none":\`\${${release.slice(0, 4)}(e.maxDrawdown)} of the equity\`} so far\`,className:"text-loss flex",v:e.pnlUsd,w:e.winRate}}`,
});

/** → { fetchImpl, asked: every request made (its line of the list for the exchange, else host and path), urls: the same in
 *  full, origins }. turn: what answers otherwise, by that name or its start: a function (body, url, how often asked) → a body,
 *  or a Response */
export function world(now, turn = {}) {
  const asked = [], urls = [], origins = {}, files = turn.app || app();
  // an account's lists, the second account the only one with points; the ids are those the lists give
  const lines = new Map(routes({ account: A1, sid: 's1' }, { now, market: 'm1', ticker: 'BTCUSD', isolated: ['m2'], closing: 'm2', position: 'q1', order: 'o1', signer: 'k1' }).map((l) => [l[0], l]));
  const own = { 'api /v1/product': [{ id: 'm1', ticker: 'BTCUSD', status: 'ACTIVE', marginMode: 'CROSS' }, { id: 'm2', ticker: 'XAUUSD', status: 'ACTIVE', marginMode: 'ISOLATED' }], 'api /v1/product/mark-price-gap': [{ productId: 'm2' }], 'api /v1/position': [{ id: 'q1' }], 'api /v1/order': [{ id: 'o1' }], 'api /v1/linked-signer': [{ signer: 'k1' }], 'archive /v1/subaccount/performance': ['24h', '7D', '30D', 'all'].map((period) => ({ period })) };
  const exchange = (name, url) => {
    const [, , where, want, { newest, within } = {}] = lines.get(name), of = Object.fromEntries(want.split(' ').map((k) => [k, '1'])); if (typeof newest === 'string') of[newest] = within > H ? now - 2 * H : now;
    const rows = name === 'api /v1/points/summary' && url.searchParams.get('address') !== A2 ? [] : (own[name] || [{}]).map((x) => ({ ...of, ...x }));
    return where === 'data' || where === 'periods' ? { [where]: rows, hasNext: true, nextCursor: 'c', asOf: now, equityUsd: '1' } : where ? { [where]: rows[0] } : rows[0];
  };
  const market = (id) => ({ conditionId: id, question: 'Will it?', slug: 'will-it', startDate: iso(now), endDate: iso(now), closed: false, acceptingOrders: true, outcomes: '["Yes","No"]', outcomePrices: '["0.4","0.6"]', clobTokenIds: `["7${id.slice(-1)}","8"]`, events: [], description: '', resolvedBy: '', negRisk: false, version: 'v2', createdAt: iso(now - 30000), closedTime: iso(now - 300000).replace('T', ' ').replace('Z', '+00') });
  const services = {
    'gamma-api.polymarket.com': (u) => ({ markets: (u.searchParams.has('condition_ids') ? u.searchParams.getAll('condition_ids') : ['0xc1', '0xc2', '0xc3']).map(market) }),
    'data-api.polymarket.com/v2/resolutions': (u) => ({ data: u.searchParams.get('condition').split(',').map((id, i) => ({ condition_id: id, status: 'resolved', last_update_timestamp: iso(now - 600000), resolved_at: iso(now), ...(i ? { reporter: 'CHAINLINK' } : { reporter: 'UMA_OO', uma: { state: 'settled', proposal: { proposed_at: iso(now), expires_at: iso(now), price: '1' } } }) })) }),
    'data-api.polymarket.com/v2/prices-history': () => ({ data: [{ timestamp: sec(now) - 3600, price: 0.4, resolution_seconds: 3600 }] }),
    'clob.polymarket.com': (u, o) => Object.fromEntries(JSON.parse(o.body).map((x) => [x.token_id, '0.055'])),
    'api.elections.kalshi.com': () => ({ markets: [{ ticker: 'K-1', status: 'active', last_price_dollars: '0.1', yes_bid_dollars: '0.1', yes_ask_dollars: '0.2', expected_expiration_time: iso(now), close_time: iso(now), rules_primary: 'x', created_time: iso(now - H), result: 'yes', settlement_value_dollars: '1', settlement_ts: iso(now - H) }] }),
    'api.frankfurter.dev': () => ({ rates: { [iso(now - 24 * H).slice(0, 10)]: { USD: 1.1, PLN: 4.2 } } }),
    'coins.llama.fi': () => ({ coins: { x: { symbol: 'USDe', prices: [{ timestamp: sec(now), price: 1 }] } } }),
    'api.coingecko.com': () => [{ id: 'bitcoin', symbol: 'btc', current_price: 1, market_cap: 2, last_updated: iso(now) }],
    'ntfy.sh': () => ({ healthy: true }),
  };
  const node = () => [{ id: 1, result: { timestamp: '0x' + sec(now).toString(16) } }, { id: 2, result: '0x' }];
  const fetchImpl = async (url, o = {}) => {
    const u = new URL(url), from = ORIGINS[u.host], name = from ? from + ' ' + u.pathname.replace(/\/[sokq]\d$/, (id) => (id[1] === 'k' ? '/:signer' : '/:id')) : u.host + u.pathname;
    asked.push(name); urls.push(String(url)); origins[u.host] = o.headers && o.headers.origin;
    const n = asked.filter((x) => x === name).length, other = Object.keys(turn).find((k) => typeof turn[k] === 'function' && (from ? name === k : name.startsWith(k)));
    const service = Object.keys(services).find((k) => name.startsWith(k));
    let body = from ? (lines.has(name) ? exchange(name, u) : null) : service ? services[service](u, o) : /publicnode|1rpc|robinhood/.test(u.host) ? node() : u.host === 'api.github.com' ? { tree: [{ path: 'predict.json', type: 'blob', size: 2e6 }, { path: 'README.md', type: 'blob', size: 9e9 }] } : null;
    if (u.host === 'app.meridian.xyz') body = files[u.pathname];
    if (url.startsWith(SITE)) body = u.pathname === '/' ? '<!doctype html>' : u.pathname === '/data/home.json' ? { lb: { builtAt: now, books: [{ account: A1, sid: 's1' }, { account: A3, sid: 's3' }], top: [{ account: A2, sid: 's2' }] } } : null;
    if (other) { body = turn[other](body, u, n); if (body instanceof Response) return body; }
    if (typeof body === 'string') return new Response(body, { headers: { 'content-type': 'text/html', 'content-security-policy': turn.policy === undefined ? POLICY : turn.policy } });
    return body == null ? json({ message: 'Not found' }, 404) : json(body);
  };
  return { asked, urls, origins, fetchImpl };
}

/** The exchange's stream: it takes every request and sends each market's prices and book at once. turn: a stream's name →
 *  'refused', 'silent', 'deaf' (no answer to the request), or what it sends instead; down: it does not open, mute: nor fails */
export const stream = (turn = {}) => class {
  constructor() { this.said = (o) => setImmediate(() => { if (!this.closed) this.onmessage({ data: JSON.stringify(o) }); }); setImmediate(() => (turn.mute ? 0 : turn.down ? this.onerror({}) : this.onopen())); }
  send(text) {
    const { type, symbol } = JSON.parse(text).data, t = turn[type]; if (t === 'deaf') return; this.said(t === 'refused' ? { ok: false, code: 'VALIDATION_ERROR' } : { ok: true });
    const data = { Ticker: { s: symbol, markPx: '1', markPx24h: '1', bidPx: '1', askPx: '1', bidAmt: '1', askAmt: '1', vol24h: '1', fr1h: '0' }, L2Book: { s: symbol, a: [], b: [] } }[type];
    if (typeof t === 'object') this.said({ e: type, data: { s: symbol, ...t } }); else if (data && !t) this.said({ e: type, data });
  }
  close() { this.closed = true; }
};
