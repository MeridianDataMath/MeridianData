#!/usr/bin/env node
/**
 * What the site reads from others, asked now and then whether it is still there. None of these services owes the site
 * anything: an address or a field can be gone from one day to the next (Polymarket's price history was, on 11 December 2026,
 * and nobody knew for 13 days). Each is asked as a visitor's browser asks it, so one that no longer lets another site's pages
 * in is found too:
 *   - exchange: every address of Meridian's API that js/ reads, one small request each, and its live stream. And whether a
 *     share it lists was split since: the site multiplies the price with a number of shares of its own then
 *   - services: Polymarket, Kalshi, exchange rates, USDe's price, market sizes, the chains' nodes and ntfy give an answer with
 *     the fields the site reads and a newest entry that is recent; and the site's own Content-Security-Policy lets its pages
 *     ask each of them
 *   - app: the words in which Meridian's app explains the figures of its Trade Stats. The site shows them under the same
 *     names, so when the words change, somebody has to compare the definitions
 *   - size: how near the published Predict snapshot is to the limits of the deploy's gate (scripts/check-snapshot.mjs), past
 *     which every new one is refused
 * Meridian's Predict API is not among them: it refuses data centres (the snapshot machine reads it at every build).
 * The health job runs it (scripts/deploy-health.mjs keeps what was asked when, and tells what is wrong by its own rules):
 * the exchange every 6 hours, the rest once a day, in between only what was wrong the last time.
 *   node scripts/check-sources.mjs [exchange] [services] [app] [--site https://…]      by hand; without a name all three
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NAME, NEAR, usage } from './check-snapshot.mjs';

const MIN = 60000, H = 60 * MIN, DAY = 24 * H, SITE = 'https://meridian.thedatahub.xyz';
const HOSTS = { api: 'https://api.meridian.xyz', archive: 'https://archive.meridian.xyz', tradingview: 'https://tradingview.meridian.xyz' };
const STREAM = 'wss://ws.meridian.xyz', PREDICT = 'https://api.predict.meridian.xyz', APP = 'https://app.meridian.xyz';
const SNAPSHOT = 'https://api.github.com/repos/MeridianDataMath/MeridianData-snapshots/git/trees/HEAD?recursive=1';
/** What GitHub's API is asked with. It gives a version two years' notice, then refuses it */
export const github = (token) => ({ authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2026-03-10' });
/** How often each part is asked, and after how long without an end to it somebody is told that nobody is watching */
export const EVERY = { exchange: 6 * H, services: DAY, app: DAY, size: DAY }, BLIND = 7 * DAY;
const SLACK = 10 * MIN;   // (as in deploy-health.mjs: its runs come half an hour apart, give or take a few minutes)

const PERIODS = ['24h', '7D', '30D', 'all'];
const days = (a, c) => ({ subaccountId: a.sid, startTime: Math.floor(c.now / DAY) * DAY - 30 * DAY, resolution: 'day1', order: 'asc', limit: 5 });
/**
 * What the pages read of the exchange: [address, query, where its rows are ('': the answer itself), the fields the pages
 * read, more]. a: the account asked about; c: what earlier lines gave (a market, an order…); a line whose query lacks a value
 * is left out. more: quiet (it may well hold nothing), newest (its time: a field, or out of the row and the answer) and
 * within (how old at most), also (what else is wrong with it), keep (what later lines ask with), note (what `watch` goes by).
 * The markets trade thinly, some not for days: there `within` is about a time given in another unit, not about a quiet day.
 * tests/check-sources.test.mjs compares the list with js/: an address the pages start to read needs a line here
 */
export const routes = (a, c) => [
  ['api /v1/product', { limit: 200 }, 'data', 'id ticker displayTicker status marginMode engineType onchainId baseTokenName quoteTokenName quoteTokenAddress lotSize tickSize minQuantity maxQuantity minPrice maxPrice makerFee takerFee volume24h openInterest fundingRate1h cumulativePositionFeeUsd maxLeverage maintenanceMargin openMarketInitialMargin closedMarketInitialMargin maxOpenInterestUsd maxPositionNotionalUsd', { keep: (rows) => {
    const on = rows.filter((p) => p.status === 'ACTIVE'), p = on.find((x) => x.ticker === 'BTCUSD') || on[0] || {}; c.market = p.id; c.ticker = p.ticker;
    const isolated = on.filter((x) => x.marginMode === 'ISOLATED'); c.isolated = isolated.length ? isolated.map((x) => x.id) : undefined; c.names = Object.fromEntries(isolated.map((x) => [x.id, x.displayTicker]));
  } }],
  ['api /v1/time', {}, '', 'time', { newest: 'time', within: 10 * MIN }],
  ['api /v1/maintenance', {}, '', 'isEnabled'],
  ['api /v1/token', { limit: 200 }, 'data', 'id address name depositEnabled withdrawEnabled depositFee withdrawFee createdAt'],
  ['api /v1/product/market-price', { productIds: c.market && [c.market].concat(c.isolated || []) }, 'data', 'productId oraclePrice bestBidPrice bestAskPrice price24hAgo', { note: (rows) => {
    c.prices = Object.fromEntries(rows.filter((r) => c.names[r.productId] && r.oraclePrice > 0).map((r) => [c.names[r.productId], Number(r.oraclePrice)]));
  } }],
  ['api /v1/product/market-liquidity', { productId: c.market }, '', 'bids asks'],
  ['api /v1/funding/projected-rate', { productIds: c.market }, 'data', 'productId fundingRateProjected1h'],
  ['api /v1/order/trade', { productId: c.market, limit: 5 }, 'data', 'id price filled takerSide takerOrderId makerOrderId takerFeeUsd createdAt', { newest: 'createdAt', within: 14 * DAY,
    also: (rows, _, b) => (b.hasNext && b.nextCursor ? '' : 'without hasNext, nextCursor: every list on the site would end after its first page') }],
  // the markets that close (metals, stocks): a weekend lies in any nine days
  ['api /v1/product/mark-price-gap', { productIds: c.isolated, startTime: c.now - 9 * DAY, endTime: c.now }, 'data', 'productId startTime endTime effectiveSigma', { keep: ([g]) => { c.closing = g.productId; } }],
  ['api /v1/position-fee', { productId: c.closing, startTime: c.now - 9 * DAY, endTime: c.now, order: 'asc', limit: 5 }, 'data', 'chargedAt cadenceMinutes positionFeeRate chargePerUnitUsd'],
  ['api /v1/funding', { productId: c.market, startTime: c.now - DAY, endTime: c.now, limit: 5 }, 'data', 'chargedAt fundingRate1h', { newest: 'chargedAt', within: 2 * DAY }],
  ['api /v1/position-fee/projected-rate', { productIds: c.isolated }, 'data', 'productId scheduledAt cadenceMinutes positionFeeRate', { quiet: true }],
  ['api /v1/position/liquidation', { limit: 5 }, 'data', 'subaccountId productId positionSide cost liquidationPrice cause createdAt'],
  ['api /v1/rpc/config', {}, 'domain', 'name version chainId verifyingContract'],
  ['api /v1/rate-limit/config', {}, 'data', 'method path type fixedPoints basePoints pointsPerRow'],
  ['api /v1/points/total', {}, '', 'totalPoints referralPoints updatedAt'],
  ['api /v1/subaccount/all', { limit: 5 }, 'data', 'id account name createdAt'],
  ['api /v1/subaccount', { sender: a.account }, 'data', 'id account name createdAt'],
  ['api /v1/subaccount/:id', { id: a.sid }, '', 'id account name createdAt'],
  ['api /v1/subaccount/balance', { subaccountId: a.sid }, 'data', 'tokenAddress tokenName amount available totalUsed'],
  ['api /v1/position', { subaccountId: a.sid, limit: 5 }, 'data', 'id productId side size cost realizedPnl unrealizedPnl fundingUsd fundingAccruedUsd positionFeeUsd positionFeeAccruedUsd feesAccruedUsd totalIncreaseNotional totalIncreaseQuantity totalDecreaseNotional totalDecreaseQuantity isLiquidated wasDeleveraged createdAt updatedAt', { keep: ([p]) => { c.position = p.id; } }],
  ['api /v1/position/fill', { positionId: c.position, limit: 5 }, 'data', 'side price filled feeUsd realizedPnl type createdAt'],
  ['api /v1/order', { subaccountId: a.sid, limit: 5 }, 'data', 'id productId side type price quantity availableQuantity filled status stopPrice postOnly reduceOnly createdAt expiresAt', { keep: ([o]) => { c.order = o.id; } }],
  ['api /v1/order/:id', { id: c.order }, '', 'id subaccountId quantity filled status'],
  ['api /v1/order/fill', { subaccountId: a.sid, limit: 5 }, 'data', 'id orderId productId side price filled feeUsd isMaker type createdAt'],
  ['api /v1/token/transfer', { subaccountId: a.sid, limit: 5 }, 'data', 'id type amount fee tokenName status createdAt'],
  ['api /v1/token/withdraw', { subaccountId: a.sid, isActive: true }, 'data', 'amount status createdAt', { quiet: true }],
  ['api /v1/usde/transfer', { address: a.account, limit: 5 }, 'data', 'type amount status createdAt', { quiet: true }],
  ['api /v1/linked-signer', { subaccountId: a.sid }, 'data', 'signer status expiresAt', { quiet: true, keep: ([s]) => { c.signer = s.signer; } }],
  ['api /v1/linked-signer/address/:signer', { signer: c.signer }, '', 'signer status expiresAt'],
  ['api /v1/linked-signer/quota', { subaccountId: a.sid }, '', 'maxLinkedSignersInPeriod maxLinkedSignersPeriodDays linkedSignersUsedInPeriod'],
  ['api /v1/points/summary', { address: a.account }, 'data', 'season totalPoints referralPoints rank tier', { quiet: true }],
  ['api /v1/points', { address: a.account, season: 1, epoch: 1 }, 'data', 'points referralPoints', { quiet: true }],
  ['archive /v1/subaccount/total-volume', { subaccountId: a.sid }, '', 'volumeUsd'],
  // every headline figure of an account, and its chart. Without one of the four periods, or with an archive that stands still,
  // the pages show figures of their own, or old ones, under the names the exchange's app uses
  ['archive /v1/subaccount/performance', { subaccountId: a.sid }, 'periods', 'period startTime openingEquityUsd depositsUsd withdrawalsUsd pnlUsd timeWeightedReturn maxDrawdown closedPositions winRate', { newest: (_, b) => Number(b.asOf), within: H,
    also: (rows, _, b) => { const gone = PERIODS.filter((k) => !rows.some((p) => p.period === k && p.pnlUsd != null && p.openingEquityUsd != null)); return gone.length ? 'no figures for ' + gone.join(', ') : without([b], 'equityUsd'); } }],
  ['archive /v1/subaccount/performance-history', { subaccountId: a.sid, startTime: Math.floor(c.now / H) * H - 12 * H, resolution: 'hour1', order: 'asc', limit: 50 }, 'data', 'time equityUsd depositsUsd withdrawalsUsd pnlUsd', { newest: 'time', within: 3 * H }],
  ['archive /v1/subaccount/balance', days(a, c), 'data', 'time tokenId balance realizedPnl realizedFunding tradingFee deposit withdrawal depositFee withdrawalFee conversionIn conversionOut'],
  ['archive /v1/subaccount/unrealized-pnl', days(a, c), 'data', 'time unrealizedPnl'],
  ['archive /v1/subaccount/volume', days(a, c), 'data', 'time volumeUsd'],
  // (at most three days at a time, and five hours of the position fees, which only a market that is closed charges)
  ['archive /v1/subaccount/funding', { subaccountId: a.sid, startTime: c.now - 2 * DAY, order: 'asc', limit: 5 }, 'data', 'time positionId fundingCharge'],
  ['archive /v1/subaccount/position-fee', { subaccountId: a.sid, startTime: c.now - 4 * H, order: 'asc', limit: 5 }, 'data', 'time positionId positionFeeCharge', { quiet: true }],
  ['tradingview /v1/oracle-price/history', { symbol: c.ticker && c.ticker + '-Perp', resolution: 60, from: secs(c.now - DAY), to: secs(c.now) }, '', 's t o h l c v'],
];
/** The streams the pages listen to: [name, what it is asked for by, where its fields are ('': its data, 'd': the items in
 *  it), the fields, waited for]. The others come only when somebody trades: there it is enough that the request is taken */
export const streams = [
  ['Ticker', 'symbol', '', 's markPx markPx24h bidPx askPx bidAmt askAmt vol24h fr1h', true], ['L2Book', 'symbol', '', 's a b', true], ['TradeFill', 'symbol', 'd', 'id sd sz px sids'],
  ['OrderFill', 'subaccountId', 'd', 'id oid s sd sz px fee m typ t'], ['OrderUpdate', 'subaccountId', '', ''], ['PositionUpdate', 'subaccountId', '', ''], ['TokenTransfer', 'subaccountId', '', ''], ['SubaccountLiquidation', 'subaccountId', '', ''],
];

const MARKET = 'conditionId question slug startDate endDate closed acceptingOrders outcomes outcomePrices clobTokenIds events description resolvedBy negRisk version';
const GAMMA = { host: 'gamma-api.polymarket.com', rows: (b) => b.markets }, PM_DATA = { host: 'data-api.polymarket.com', rows: (b) => b.data }, KALSHI = { host: 'api.elections.kalshi.com', server: true, rows: (b) => b.markets };
/** The kinds of market js/predict/resolution.js knows. In December 2026 Polymarket went over to v2, whose records lack what
 *  the site read about a proposed outcome: for weeks it said that nobody had proposed one */
const KINDS = ['v1', 'v2'];
/** A chain's node: its newest block, and a call that every chain answers (the site reads contracts there) */
const NODE = { path: () => '', rows: (b) => { const of = (id) => (b.find((x) => x.id === id) || {}).result; return [{ timestamp: (of(1) || {}).timestamp, eth_call: of(2) }]; }, want: 'timestamp eth_call', newest: (r) => Number(r.timestamp) * 1000, within: H,
  body: () => [{ jsonrpc: '2.0', id: 1, method: 'eth_getBlockByNumber', params: ['latest', false] }, { jsonrpc: '2.0', id: 2, method: 'eth_call', params: [{ to: '0x' + '0'.repeat(40), data: '0x' }, 'latest'] }] };
/** The other services, in groups that hang together: a line asks with what an earlier one of its group gave (c), and is left
 *  out without it (path gives nothing). js/predict/, js/tax/fx.js, js/api.js and js/copy/alerts.js read them; server: only the
 *  snapshot machine does, as Kalshi lets no other site's pages in */
export const services = [
  [
    { ...GAMMA, path: () => '/markets/keyset?limit=20&order=createdAt&ascending=false', want: MARKET, newest: 'createdAt', within: DAY, keep: (rows, c) => { c.ids = rows.slice(0, 2).map((m) => m.conditionId); },
      also: (rows) => { const other = [...new Set(rows.map((m) => String(m.version)))].filter((v) => !KINDS.includes(v)); return other.length ? `its new markets are of a kind the site does not know (${oneLine(other.join(', '))})` : ''; } },
    { ...GAMMA, path: (c) => c.ids && '/markets/keyset?limit=2&' + c.ids.map((id) => 'condition_ids=' + id).join('&'), want: 'conditionId', also: (rows, c) => (rows.every((m) => c.ids.includes(m.conditionId)) ? '' : 'asked for two markets by their ids, it answers with others') },
    { ...GAMMA, path: () => '/markets/keyset?limit=20&closed=true&order=closedTime&ascending=false', want: 'conditionId closedTime outcomePrices', newest: 'closedTime', within: DAY, keep: (rows, c) => { c.closed = rows.map((m) => m.conditionId); } },
    { ...GAMMA, path: () => '/markets/keyset?limit=5&closed=false&order=volume24hr&ascending=false', want: 'clobTokenIds', keep: (rows, c) => { c.tokens = rows.map((m) => JSON.parse(m.clobTokenIds)[0]); } },
    { ...PM_DATA, path: (c) => c.closed && '/v2/resolutions?condition=' + c.closed.join(','), want: 'condition_id status', newest: 'last_update_timestamp', within: 2 * DAY,
      // (a market settled by a price feed has no proposal: UMA's are looked at)
      also: (rows) => { const uma = rows.filter((r) => r.reporter === 'UMA_OO'); return uma.length ? without(uma, 'uma.state uma.proposal.proposed_at uma.proposal.expires_at uma.proposal.price') : ''; } },
    { ...PM_DATA, path: (c) => c.tokens && `/v2/prices-history?token_id=${c.tokens[0]}&start=${secs(c.now - 2 * DAY)}&end=${secs(c.now)}&bucket_seconds=3600`, want: 'timestamp price resolution_seconds', newest: (r) => r.timestamp * 1000, within: DAY },
    { host: 'clob.polymarket.com', path: (c) => c.tokens && '/midpoints', body: (c) => c.tokens.map((t) => ({ token_id: t })), rows: (b) => Object.values(b).map((midpoint) => ({ midpoint: Number(midpoint) >= 0 && Number(midpoint) <= 1 ? midpoint : undefined })), want: 'midpoint' },
  ],
  [
    { ...KALSHI, path: (c) => '/trade-api/v2/markets?limit=20&status=open&min_created_ts=' + secs(c.now - DAY), want: 'ticker status last_price_dollars yes_bid_dollars yes_ask_dollars expected_expiration_time close_time rules_primary', newest: 'created_time', within: 2 * DAY },
    { ...KALSHI, path: (c) => '/trade-api/v2/markets?limit=20&status=settled&min_settled_ts=' + secs(c.now - DAY), want: 'ticker status result settlement_value_dollars settlement_ts', newest: 'settlement_ts', within: 2 * DAY },
  ],
  // (a central bank closes for five days at most)
  [{ host: 'api.frankfurter.dev', path: (c) => `/v1/${new Date(c.now - 12 * DAY).toISOString().slice(0, 10)}..?symbols=USD,PLN`, rows: (b) => Object.entries(b.rates).map(([day, r]) => ({ day, ...r })), want: 'USD PLN', newest: 'day', within: 7 * DAY }],
  [{ host: 'coins.llama.fi', path: (c) => `/chart/ethereum:0x4c9EDD5852cd905f086C759E8383e09bff1E68B3?start=${secs(c.now - 5 * DAY)}&span=7&period=1d&searchWidth=600`, rows: (b) => Object.values(b.coins)[0].prices, want: 'timestamp price', newest: (r) => r.timestamp * 1000, within: 3 * DAY }],
  [{ host: 'api.coingecko.com', path: () => '/api/v3/coins/markets?vs_currency=usd&include_tokens=top&per_page=250&symbols=btc,eth', rows: (b) => b, want: 'id symbol current_price market_cap', newest: 'last_updated', within: DAY }],
  [{ ...NODE, host: 'polygon-bor-rpc.publicnode.com' }], [{ ...NODE, host: '1rpc.io', path: () => '/matic' }], [{ ...NODE, host: 'rpc.mainnet.chain.robinhood.com' }],
  [{ host: 'ntfy.sh', path: () => '/v1/health', rows: (b) => b, want: 'healthy' }],
];
/** What the site has from each and where it reads it, for the message about it */
const USED = {
  'gamma-api.polymarket.com': 'the state of predictions on Polymarket\'s questions (js/predict/resolution.js)', 'data-api.polymarket.com': 'whether a game was played and an outcome proposed (js/predict/resolution.js)', 'clob.polymarket.com': 'the live chance of a question (js/predict/api.js)',
  'api.elections.kalshi.com': 'the state of Kalshi\'s questions (scripts/build-snapshot.mjs, on the snapshot machine)', 'api.frankfurter.dev': 'the Tax center\'s newest exchange rates (js/tax/fx.js)', 'coins.llama.fi': 'the price of USDe in the Tax center (js/tax/fx.js)',
  'api.coingecko.com': 'the coins\' market caps on the Dashboard (js/api.js)', 'polygon-bor-rpc.publicnode.com': 'a proposed outcome as the chain has it (js/predict/resolution.js)', '1rpc.io': 'a proposed outcome as the chain has it, while the first node is away (js/predict/resolution.js)',
  'rpc.mainnet.chain.robinhood.com': 'which Predict wallet belongs to an address (js/predict/wallets.js)', 'ntfy.sh': 'alerts on a phone (js/copy/alerts.js), these ones included',
};

function secs(ms) { return Math.floor(ms / 1000); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const oneLine = (s) => String(s).replace(/\s+/g, ' ').trim().slice(0, 200);
const span = (ms) => (ms >= 2 * DAY ? `${(ms / DAY).toFixed(1)} days` : `${(ms / H).toFixed(1)} h`);
const at = (o, k) => k.split('.').reduce((v, p) => (v == null ? undefined : v[p]), o);
/** The fields that none of the rows has, in words, or '' (null is an answer; a row or two without one is the service's affair) */
export function without(rows, fields) { const gone = fields.split(' ').filter((k) => k && !rows.some((r) => at(r, k) !== undefined)); return gone.length ? 'without ' + gone.join(', ') : ''; }
/** A time as a service gives it, in ms: a number in ms, or text ("2026-12-28 23:04:38.33+00" too) */
const time = (v) => (/^\d+$/.test(v) ? Number(v) : Date.parse(String(v).replace(' ', 'T').replace(/\+00$/, 'Z')));

/** One request → whether its answer holds anything; an error says what is wrong with it. line: url, body, rows, want… as in
 *  the lists above */
async function ask(line, c, { fetchImpl, now, origin, stop }) {
  let r;
  try {
    r = await fetchImpl(line.url, { method: line.body ? 'POST' : 'GET', body: line.body && JSON.stringify(line.body(c)), signal: AbortSignal.any([AbortSignal.timeout(10000), stop]),
      headers: Object.assign({ accept: 'application/json' }, line.body && { 'content-type': 'application/json' }, !line.server && { origin }) });
  } catch (e) { throw new Error(e.name === 'TimeoutError' ? 'no answer within 10 s' : `no answer, ${(e.cause && e.cause.code) || oneLine(e.message)}`); }
  if (!r.ok) throw Object.assign(new Error(`HTTP ${r.status}`), { status: r.status });
  const open = r.headers.get('access-control-allow-origin'); if (!line.server && open !== '*' && open !== origin) throw new Error('it no longer lets another site\'s pages read it (access-control-allow-origin)');
  let body, rows; try { body = await r.json(); rows = line.rows(body); } catch (_) { rows = null; }
  if (rows == null) throw new Error('its answer has another form'); if (!Array.isArray(rows)) rows = [rows];
  if (!rows.length) { if (!line.quiet) throw new Error('an empty list'); return false; }
  const wrong = without(rows, line.want); if (wrong) throw new Error(wrong);
  if (line.newest) {
    const t = Math.max(...rows.map((x) => (typeof line.newest === 'function' ? line.newest(x, body) : time(at(x, line.newest)))).filter(Number.isFinite));
    if (!(Math.abs(now - t) <= line.within)) throw new Error(!Number.isFinite(t) ? 'its times are written in another way' : now > t ? `its newest entry is ${span(now - t)} old` : 'its newest entry is from the future');
  }
  const more = line.also ? line.also(rows, c, body) : ''; if (more) throw new Error(more);
  if (line.keep) line.keep(rows, c); if (line.note) line.note(rows); return true;
}
/** Lines asked one after the other, a second apart, each up to three times, about another account where it is about one: one
 *  refused request is no change over there, and what an account lacks the next may have. lines: [{ name, of: (try) → a line for
 *  `ask`, or nothing to ask }]. → { found: { name: what is wrong, or '' }, ended: why it stopped early, or '' }: asked to wait
 *  (429), out of time, or `row` lines in a row without an answer (at the start: with any wrong one), as then it is the whole
 *  service and not one address of it */
async function walk(lines, c, { pace, say, row = Infinity, ...o }) {
  const found = {}; let bad = 0, right = 0;
  for (const { name, of } of lines) {
    let why = null, any = false, last = '';
    for (let i = 0; i < 3 && !any; i++) {
      const line = of(i); if (!line || (why === '' && line.url === last)) break;
      last = line.url; if (pace) await sleep(pace);
      try { any = await ask(line, c, o); why = ''; } catch (e) { if (o.stop.aborted) return { found, ended: 'out of time' }; if (e.status === 429) return { found, ended: 'asked to wait (HTTP 429)' }; why = e.message; }
    }
    if (why === null) continue;
    found[name] = why; say(`${why ? 'BAD' : 'ok '} ${name}${why ? ': ' + why : ''}`);
    if (!why) right++;
    bad = why && (!right || /^(no answer|HTTP 5)/.test(why)) ? bad + 1 : 0; if (bad >= row) return { found, ended: `${row} addresses in a row went wrong, the last one (${name}) with ${why}` };
  }
  return { found, ended: '' };
}

/** The exchange's addresses. accounts: a few with a trading history, tried in turn; only: names to ask again, and the lines
 *  that name what those are asked with. → { found, whole: whether everything was asked, c: what the lines kept } */
export async function askExchange(accounts, { only, log, ...o }) {
  const c = { now: o.now }, of = (k) => (i) => {
    const [name, params, where, want, more] = routes(accounts[Math.min(i, accounts.length - 1)] || {}, c)[k], [host, route] = name.split(' '), q = Object.assign({}, params);
    if (Object.values(q).some((v) => v === undefined)) return null;
    const url = HOSTS[host] + route.replace(/:(\w+)/g, (_, key) => { const v = q[key]; delete q[key]; return encodeURIComponent(v); });
    const query = new URLSearchParams(Object.entries(q).flatMap(([key, v]) => [].concat(v).map((x) => [key, x])));   // (a list: its key once for each)
    return { url: url + (query.size ? '?' + query : ''), rows: (b) => (where ? b[where] : b), want, ...more };
  };
  const lines = routes({}, c).map(([name, , , , more], k) => ({ name, of: of(k), first: !!(more && more.keep) })).filter((l) => !only || only.has(l.name) || l.first);
  const { found: said, ended } = await walk(lines, c, { ...o, row: only ? Infinity : 4 }), found = {}, n = Object.keys(said).length, bad = Object.values(said).filter(Boolean).length;
  log(`Meridian's API: ${n} addresses asked, ${bad ? bad + ' not as the pages read them' : 'all as the pages read them'}${ended ? '; ended early: ' + ended : !accounts.length ? '; none about an account, as home.json names none' : ''}`);
  if (/in a row/.test(ended)) return { found: { api: `Meridian's API is down, or has moved: ${ended}. The pages that read it show an error. If Meridian's own app works, js/api.js has to follow (Meridian's docs: https://docs.meridian.xyz)` }, whole: false, c: {} };
  for (const [name, why] of Object.entries(said)) found[name] = why ? `Meridian's ${name.replace('api ', '')} no longer answers as the pages read it: ${why}. What they show from it is missing or wrong until js/api.js follows (Meridian's docs: https://docs.meridian.xyz)` : null;
  if (!only && !ended) found.api = null;
  return { found, whole: !ended && accounts.length > 0, c };
}

/** The exchange's stream: every request must be taken ({ ok: true }), and a market's prices and book must come with what the
 *  pages read. only: the streams to ask for again → found */
export async function askStreams({ ticker, sid }, { only, ms = 20000, WebSocketImpl = globalThis.WebSocket, say, log }) {
  const list = streams.filter(([type, by]) => (by === 'symbol' ? ticker : sid) && (!only || only.has('stream') || only.has('stream ' + type))), seen = new Map(), refused = new Map(), found = {}; let down = '';
  if (!list.length) return found;
  await new Promise((done) => {
    let ws, i = -1; const end = () => { clearTimeout(t); try { ws.close(); } catch (_) {} done(); };
    const t = setTimeout(() => { if (i < 0) down = 'it does not open'; else for (const s of list.slice(i)) refused.set(s[0], 'no answer'); end(); }, ms);
    const check = () => { if (i >= list.length && list.every(([type, , , , wait]) => !wait || seen.has(type) || refused.has(type))) end(); };
    // one request after the other, as the answers do not say which one they are to
    const next = () => { const s = list[++i]; if (s) ws.send(JSON.stringify({ event: 'subscribe', data: { type: s[0], [s[1]]: s[1] === 'symbol' ? ticker : sid } })); else check(); };
    try { ws = new WebSocketImpl(STREAM + '/v1/stream'); } catch (e) { down = oneLine(e.message); end(); return; }
    ws.onopen = next; ws.onerror = () => { down = down || 'it does not open'; end(); }; ws.onclose = (e) => { down = down || `it closes (${(e && e.code) || 'no code'})`; end(); };
    ws.onmessage = (m) => {
      let x; try { x = JSON.parse(m.data); } catch (_) { return; }
      if (typeof x.ok === 'boolean') { if (list[i]) { if (!x.ok) refused.set(list[i][0], oneLine(x.code || 'no reason')); next(); } return; }
      // (as A.ws finds the page a message is for: by its e, and the market in its s)
      const s = list.find(([type]) => type === x.e), d = x.data || {}; if (!s || seen.has(x.e) || (s[1] === 'symbol' && d.s !== ticker)) return;
      seen.set(x.e, s[2] ? (d[s[2]] || [])[0] || {} : d); check();
    };
  });
  if (down) { log(`Meridian's stream: ${down}`); return { stream: `Meridian's stream (${STREAM}) is down, or has moved: ${down}. The pages read again once a minute instead of showing live figures. A.ws in js/api.js listens to it` }; }
  found.stream = null;
  for (const [type, , , fields, wait] of list) {
    const why = refused.has(type) ? `the request for it is refused (${refused.get(type)})` : seen.has(type) ? without([seen.get(type)], fields) : wait ? `nothing came in ${ms / 1000} s` : '';
    say(`${why ? 'BAD' : 'ok '} stream ${type}${why ? ': ' + why : seen.has(type) ? '' : ' (request taken)'}`);
    found['stream ' + type] = why ? `Meridian's stream ${type} no longer comes as the pages read it: ${why}. A.ws in js/api.js listens to it; without it the pages read again once a minute` : null;
  }
  const bad = Object.values(found).filter(Boolean).length; log(`Meridian's stream: ${list.length} kinds asked for, ${bad ? bad + ' not as the pages read them' : 'all as the pages read them'}`);
  return found;
}

/** Every host the pages ask, for the site's own policy */
export const asked = () => [...new Set([...Object.values(HOSTS), STREAM, PREDICT, ...services.flat().filter((l) => !l.server).map((l) => 'https://' + l.host)])];
/** Which of them a Content-Security-Policy keeps the pages from asking */
export const blocked = (policy, hosts = asked()) => { const names = ((/(?:^|;)\s*connect-src\s+([^;]*)/i.exec(policy) || [])[1] || '').split(/\s+/); return hosts.filter((h) => !names.includes(h)); };

/** The other services. ok: the hosts that have ever answered here as they should; only: names to ask again (with their
 *  group) → { found, ok, whole } */
export async function askServices(ok, { only, log, ...o }) {
  const found = {}, good = new Set(ok);
  const whole = await Promise.all(services.map(async (group) => {
    const c = { now: o.now }, hosts = [...new Set(group.map((l) => l.host))]; if (only && !hosts.some((h) => only.has('service ' + h))) return true;
    const { found: said, ended } = await walk(group.map((l, k) => ({ name: `${l.host} ${k + 1}`, of: () => { const p = l.path(c); return p === undefined ? null : { ...l, url: 'https://' + l.host + p }; } })), c, o);
    if (ended) log(`::warning::${hosts[0]}: ${ended}`);
    for (const h of hosts) {
      const mine = Object.keys(said).filter((name) => name.startsWith(h + ' ')), why = [...new Set(mine.map((name) => said[name]).filter(Boolean))]; if (!mine.length) continue;
      // one that has refused this machine from the first day on (or dropped its connection) refuses GitHub's, which says nothing
      // about a visitor's
      if (why.length && !good.has(h) && why.every((w) => /^(HTTP (401|403|451)$|no answer)/.test(w))) { log(`::warning::${h} refuses this machine (${why[0]}) and has never answered it: not watched`); continue; }
      if (!why.length) good.add(h);
      found['service ' + h] = why.length ? `${h} no longer answers as the site reads it: ${why.join('; ')}. The site has from it: ${USED[h]}` : null;
    }
    return ended !== 'out of time';
  }));
  const n = Object.keys(found).length, bad = Object.values(found).filter(Boolean).length; log(`other services: ${n} asked, ${bad ? bad + ' not as the site reads them' : 'all as the site reads them'}`);
  return { found, ok: [...good].sort(), whole: whole.every(Boolean) };
}

/** Every text in a script: quoted, or a template (what it works out stands as …) */
export function texts(js) {
  const out = []; let i = 0;
  const text = (mark) => { let s = ''; for (i++; i < js.length && js[i] !== mark; i++) { if (js[i] === '\\') s += js[++i]; else if (mark === '`' && js[i] === '$' && js[i + 1] === '{') { i += 2; code(true); s += '…'; } else s += js[i]; } out.push(s); };
  const code = (inside) => { for (let deep = 0; i < js.length; i++) { const x = js[i]; if (x === '`' || x === '"' || x === '\'') text(x); else if (x === '{') deep++; else if (x === '}' && !deep-- && inside) return; } };
  code(false); return out;
}
/** What the app says about its figures: the labels and sentences of a script that speak of them, and the API's fields it takes
 *  them from. Left out is what each release changes though the figures stay the same: the names the build gives to variables
 *  and files, the release's number, the look */
export const definitions = (js) => [...new Set([
  ...texts(js).map(oneLine).filter((s) => /p&l|profit|\bgain|loss|return|drawdown|decline|\b(peak|trough|drop|fall|win)\b|breakeven|equity|deposit|withdraw|volume|\bfees?\b|funding|margin|leverage|closed position/i.test(s) && /^[A-Z\d$…].*[a-z]{2}/.test(s) && !/[{};]|=>|\w\(/.test(s)),
  ...(js.match(/\b(?:[a-z]\w*Usd|timeWeightedReturn|maxDrawdown|winRate|closedPositions)\b/g) || []),
])].sort();
/** The app's Trade Stats: its start page names the main script, that one the Trade Stats' own, and there its `definitions` are
 *  read. A release gives every file a new name, so a new name alone says nothing: the words are compared with those kept (was:
 *  { main, file, words }). → { is: what to keep, hint: what changed, in words, or '' } */
export async function askApp(was, { fetchImpl, stop, log }) {
  const get = async (url) => { const r = await fetchImpl(url, { signal: AbortSignal.any([AbortSignal.timeout(30000), stop]) }); if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.text(); };
  // (since 29 Dec 2026 a release's scripts lie in a folder named after it, all in the same one: the Trade Stats' own is looked for beside the main one)
  const main = (/<script[^>]*\ssrc="(\/assets\/(?:[\w.-]+\/)*[\w.-]+\.js)"/.exec(await get(APP + '/')) || [])[1]; if (!main) throw new Error('its start page names no script');
  if (was && was.main === main) return { is: was, hint: '' };
  const file = (/\/(trade-stats[\w.-]*\.js)/.exec(await get(APP + main)) || [])[1] || '';
  const words = !file ? [] : was && was.file === file ? was.words : definitions(await get(new URL(file, APP + main).href)), is = { main, file, words };
  log(`Meridian's app: ${file ? `${words.length} labels, sentences and fields about the figures of its Trade Stats` : 'no Trade Stats script in it'}`);
  const fresh = was ? words.filter((w) => !was.words.includes(w)) : [], gone = was ? was.words.filter((w) => !words.includes(w)) : []; if (!fresh.length && !gone.length) return { is, hint: '' };
  const some = (what, l) => (l.length ? `; ${what}: ${l.slice(0, 3).map((w) => `"${w.slice(0, 140)}"`).join(', ')}${l.length > 3 ? ` and ${l.length - 3} more` : ''}` : '');
  return { is, hint: words.length ? `Meridian's app describes its Trade Stats in other words than before${some('new', fresh)}${some('gone', gone)}. Please compare the definitions with the site's (docs/metrics.md): it shows these figures under the same names`
    : 'Meridian\'s app no longer has its Trade Stats where this check looks for them. Please look at them in the app, compare the definitions with the site\'s (docs/metrics.md), and repair askApp in scripts/check-sources.mjs' };
}

/**
 * What is due on this run, side by side; a part that fails leaves the others alone. was: the problems open after the last run
 * (judge in deploy-health.mjs); seen: what this function kept then. policy: whether the live site is of this version, so that
 * its Content-Security-Policy can be judged. token: for GitHub's API; without one the snapshot's size is left out.
 * → { found: check → the problem in words, or null; seen; hints: to be said once }. With nothing due and nothing open it asks
 * nobody
 */
export async function watch({ site = SITE, was = {}, seen = {}, now = Date.now(), policy = true, token, limit = 150000, pace = 1000, streamMs, log = () => {}, say = () => {}, fetchImpl = globalThis.fetch, WebSocketImpl }) {
  const found = {}, hints = [], next = Object.assign({ since: now }, seen), stop = AbortSignal.timeout(limit), o = { now, pace, log, say, stop, fetchImpl, origin: new URL(site).origin };
  const due = (part, last = seen[part]) => !(last <= now && now - last < EVERY[part] - SLACK), open = (re) => { const l = Object.keys(was).filter((n) => re.test(n) && !was[n].over); return l.length ? new Set(l) : null; };
  // (what was wrong with something the lists above no longer name is over)
  const OURS = /^(api|archive|tradingview|stream)\b/, THEIRS = /^(service|policy)\b/, names = new Set(['api', 'stream', 'policy', ...routes({}, { now }).map((l) => l[0]), ...streams.map((s) => 'stream ' + s[0]), ...services.flat().map((l) => 'service ' + l.host)]);
  for (const n of Object.keys(was)) if ((OURS.test(n) || THEIRS.test(n)) && !names.has(n)) found[n] = null;
  const exchange = async () => {
    const all = due('exchange'), only = all ? undefined : open(OURS); if (!all && !only) return;
    const home = await fetchImpl(`${site}/data/home.json?t=${now}`, { signal: stop }).then((r) => (r.ok ? r.json() : null)).catch(() => null), lb = (home && home.lb) || {};
    // (one with much open, the best on the leaderboard, another with much open: between them they have a bit of everything)
    const [b = [], t = []] = [lb.books, lb.top], accounts = [b[0], t[0], b[1], t[1]].filter((x) => x && x.sid && x.account).slice(0, 3), a = await askExchange(accounts, { ...o, only }); Object.assign(found, a.found);
    if (a.c.ticker) {
      const live = await askStreams({ ticker: a.c.ticker, sid: (accounts[0] || {}).sid }, { only, ms: streamMs, WebSocketImpl, say, log });
      if (live.stream === null) next.live = true; else if (live.stream && !seen.live) { log('::warning::Meridian\'s stream has never opened for this machine: not watched'); delete live.stream; }   // (as in askServices)
      Object.assign(found, live);
    }
    // a share that lost a third of its price or more since the last look was split: AN.marketSize shows no market cap of it for a day
    const was = seen.prices || {}; next.prices = { ...was, ...a.c.prices };
    for (const [name, price] of Object.entries(a.c.prices || {})) if (price <= (was[name] * 2) / 3) hints.push(`${name} fell from ${was[name]} to ${price} since the last look. If its shares were split, please multiply their number in js/analytics.js (STOCK_SHARES or FUND_SHARES) likewise: the Dashboard's market cap of it is missing for a day, and too small after that`);
    if (all && a.whole) next.exchange = now;
  };
  const others = async () => {
    const all = due('services'), only = all ? undefined : open(THEIRS); if (!all && !only) return;
    if (policy) {
      const r = await fetchImpl(`${site}/?t=${now}`, { signal: stop }).catch(() => null), rule = r && r.ok ? r.headers.get('content-security-policy') : '', no = rule ? blocked(rule) : [];
      if (r && r.ok) found.policy = !rule ? 'the live site comes without its Content-Security-Policy: the host no longer applies _headers' : no.length ? `the live site's own Content-Security-Policy keeps its pages from asking ${no.join(', ')}: what they show from there stays empty until connect-src in _headers names it` : null;
    }
    const a = await askServices([].concat(seen.ok || []), { ...o, only }); Object.assign(found, a.found); next.ok = a.ok; if (all && a.whole) next.services = now;
  };
  const app = async () => {
    if (!due('app', seen.tried)) return;
    next.tried = now; const a = await askApp(seen.trade && Array.isArray(seen.trade.words) ? seen.trade : null, o); next.app = now; next.trade = a.is; if (a.hint) hints.push(a.hint);
  };
  const size = async () => {
    if (!due('size')) return;
    const r = await fetchImpl(SNAPSHOT, { signal: AbortSignal.any([AbortSignal.timeout(30000), stop]), headers: github(token) }); if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const files = ((await r.json()).tree || []).filter((x) => NAME.test(x.path)); if (!files.length) throw new Error('its repository holds none');
    const near = usage(files).filter((u) => u.share >= NEAR).map((u) => `${Math.round(u.share * 100)} % of a limit (${u.what})`); next.size = now;
    found.size = near.length ? `the Predict snapshot has reached ${near.join(' and ')}. Past it every new one is refused, and the Predict pages stay as they are that day. The limits stand in scripts/check-snapshot.mjs; Cloudflare's own are 20,000 files of 25 MB each` : null;
  };
  const parts = [['exchange', 'Meridian\'s API', exchange], ['services', 'the other services the site reads', others], ['app', 'Meridian\'s app', app], ...(token ? [['size', 'the size of the Predict snapshot', size]] : [])];
  await Promise.all(parts.map(([, what, f]) => f().catch((e) => log(`::warning::${what}: not checked, ${oneLine(e.message)}`))));
  // a part that does not come to its end, from the first run on or later: said in its turn too, as nobody reads the log
  for (const [part, what] of parts) { const last = next[part] || next.since; found['blind ' + part] = now - last >= BLIND ? `${what} could not be checked for ${span(now - last)}: a change there would be noticed by nobody. The log of the health job says why (scripts/check-sources.mjs)` : null; }
  return { found, seen: next, hints };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2), i = argv.indexOf('--site'), named = Object.keys(EVERY).filter((p) => argv.includes(p)), now = Date.now();
  // (a part that is not wanted counts as asked just now)
  const seen = Object.fromEntries(Object.keys(EVERY).filter((p) => named.length && !named.includes(p)).map((p) => [p === 'app' ? 'tried' : p, now]));
  const { found, seen: kept } = await watch({ site: i >= 0 ? String(argv[i + 1]).replace(/\/+$/, '') : SITE, seen, now, log: console.log, say: console.log }), bad = Object.values(found).filter(Boolean);
  if (kept.trade) console.log(kept.trade.words.map((w) => '   ' + w).join('\n'));
  console.log(bad.length ? '\n' + bad.join('\n') : '\neverything the site reads is there'); process.exitCode = bad.length ? 1 : 0;
}
