/* MeridianDataHub — Meridian API client (REST, Archive, TradingView candles, WebSocket) */
(function () {
  const MD = window.MD; const U = MD.util;
  const A = (MD.api = {});

  A.BASE = 'https://api.meridian.xyz';
  A.ARCHIVE = 'https://archive.meridian.xyz';
  A.TV = 'https://tradingview.meridian.xyz';
  A.WS_URL = 'wss://ws.meridian.xyz/v1/stream';
  A.MAX_LIMIT = 200;
  A.SITE_URL = 'https://meridian.thedatahub.xyz';
  /** Share link with a preview card: /a/<address> (perps account) or /p/<address> (Predict wallet). The pages behind them
   *  are written at deploy time (scripts/build-cards.mjs) and send visitors on to the account; unfurlers read the card. */
  A.shareUrl = (kind, address) => A.SITE_URL + '/' + kind + '/' + String(address || '').toLowerCase();
  A.REF = 'BJ9Y51H9XB1L';   // the site owner's Meridian referral code: every link to the Meridian app carries it
  A.APP_URL = 'https://app.meridian.xyz/?ref=' + A.REF;
  A.REFERRALS_URL = 'https://app.meridian.xyz/referrals?ref=' + A.REF;   // the app's Referrals page (an owner's own rewards)

  // ---------- fetch with cache / in-flight dedupe ----------
  const cache = new Map();
  const inflight = new Map();
  A.clearCache = (prefix) => { for (const k of Array.from(cache.keys())) if (!prefix || k.startsWith(prefix)) cache.delete(k); };

  class ApiError extends Error {
    constructor(status, message, url) { super(message); this.status = status; this.url = url; }
  }
  A.ApiError = ApiError;

  /** The rate-limit budget of this browser's address on each Meridian host, from the headers of its last answer
   *  (RateLimit-Limit / -Remaining / -Reset, Meridian's docs: System Limits): { host: { limit, remaining, reset (s), at } }. */
  A.rateLimits = {};
  const noteLimit = (url, res) => {
    const lim = res.headers.get('ratelimit-limit'); if (lim == null) return;
    let host = ''; try { host = new URL(url).host; } catch (_) { return; }
    A.rateLimits[host] = { limit: U.num(lim), remaining: U.num(res.headers.get('ratelimit-remaining')), reset: U.num(res.headers.get('ratelimit-reset')), at: Date.now() };
  };
  A.TIMEOUT_MS = 60000;   // a request still unanswered then is given up (and tried again: rawGet)
  const abortErr = () => new DOMException('Aborted', 'AbortError');
  /** Retry-After or RateLimit-Reset (seconds, or an HTTP date) in ms; null when absent */
  const waitAsked = (res) => { const v = res.headers && res.headers.get && (res.headers.get('retry-after') || res.headers.get('ratelimit-reset')); if (v == null || v === '') return null; const s = Number(v); if (Number.isFinite(s)) return Math.max(0, s * 1000); const t = Date.parse(v); return Number.isFinite(t) ? Math.max(0, t - Date.now()) : null; };
  /** One fetch, body included, within A.TIMEOUT_MS: the caller's abort comes through as an AbortError, the time limit
   *  as ApiError 0 (a request that hangs would otherwise hold a page, or the snapshot build, for good) */
  async function fetchOnce(url, signal) {
    if (signal && signal.aborted) throw abortErr();
    const ctl = new AbortController(); let timedOut = false;
    const onAbort = () => ctl.abort(); if (signal) signal.addEventListener('abort', onAbort, { once: true });
    const timer = setTimeout(() => { timedOut = true; ctl.abort(); }, A.TIMEOUT_MS);
    try { const res = await fetch(url, { signal: ctl.signal, headers: { accept: 'application/json' } }); return { res, text: await res.text() }; }
    catch (e) {
      if (signal && signal.aborted) throw abortErr();
      throw new ApiError(0, (timedOut ? `No answer within ${A.TIMEOUT_MS / 1000} s from Meridian's exchange API` : 'Meridian\'s exchange API did not answer (' + (e && e.message ? e.message : e) + ')') + ': check the connection and try again', url);
    }
    finally { clearTimeout(timer); if (signal) signal.removeEventListener('abort', onAbort); }
  }
  /** GET, tried up to three times: after no answer, a 5xx, a 200 that cannot be read, or a 429 (waiting what Retry-After asks, 1 s to RETRY_WAIT_MAX_MS:
   *  10 s in a browser, a minute in the snapshot build; 3 s when it says nothing). Any other 4xx is final at once, and the
   *  caller's abort stops it between tries too, in the middle of a wait. */
  A.RETRY_WAIT_MAX_MS = 10000;
  /** opts.want of A.get for a list route: its answer holds the rows in `data` */
  const LIST = (b) => Array.isArray(b.data);
  // the fields of a list's rows that figures are made of. Without one of them (it was given another name) the rows read as
  // figures all the same: an equity of -$210, no open position, a drawdown of 100 %, 0 points
  const FIELDS = {
    [A.BASE + '/v1/product']: 'id ticker status quoteTokenAddress', [A.BASE + '/v1/token']: 'id address name',
    [A.BASE + '/v1/product/market-price']: 'productId oraclePrice', [A.BASE + '/v1/order/trade']: 'price filled createdAt',
    [A.BASE + '/v1/subaccount/all']: 'id account createdAt', [A.BASE + '/v1/subaccount']: 'id account',
    [A.BASE + '/v1/subaccount/balance']: 'tokenAddress amount', [A.BASE + '/v1/position']: 'productId side size cost realizedPnl fundingUsd positionFeeUsd createdAt updatedAt',
    [A.BASE + '/v1/order/fill']: 'productId side price filled feeUsd createdAt', [A.BASE + '/v1/token/transfer']: 'type amount fee createdAt',
    [A.BASE + '/v1/points/summary']: 'season totalPoints referralPoints', [A.BASE + '/v1/funding']: 'chargedAt fundingRate1h',
    [A.ARCHIVE + '/v1/subaccount/balance']: 'time tokenId balance realizedPnl realizedFunding tradingFee deposit withdrawal', [A.ARCHIVE + '/v1/subaccount/volume']: 'time volumeUsd',
    [A.ARCHIVE + '/v1/subaccount/unrealized-pnl']: 'time unrealizedPnl', [A.ARCHIVE + '/v1/subaccount/performance-history']: 'time equityUsd depositsUsd withdrawalsUsd pnlUsd', [A.ARCHIVE + '/v1/subaccount/funding']: 'time positionId fundingCharge', [A.ARCHIVE + '/v1/subaccount/position-fee']: 'time positionId positionFeeCharge',
  };
  /** ... and at least one of them has those fields (null is an answer; a row or two without one is the exchange's affair).
   *  The snapshot build (A.NO_TTL) gets the rows as they are: it judges each of them, and can name what is missing */
  const holds = (rows, fields) => !rows.length || rows.some((x) => x && fields.split(' ').every((k) => !k || x[k] !== undefined));
  const rowsOf = (route) => (b) => LIST(b) && (A.NO_TTL || holds(b.data, FIELDS[route] || ''));
  const SOME = (route) => { const ok = rowsOf(route); return (b) => ok(b) && b.data.length > 0; };   // a list that is never empty: an exchange "without markets" read as a volume of $0
  const unread = (status, url) => new ApiError(status, 'An answer came that the site cannot read: try again in a moment', url);
  async function rawGet(url, signal, want) {
    for (let attempt = 1; ; attempt++) {
      let r;
      try { r = await fetchOnce(url, signal); }
      catch (e) { if ((e && e.name === 'AbortError') || attempt >= 3) throw e; await U.sleep(500 * Math.pow(3, attempt - 1), signal); if (signal && signal.aborted) throw abortErr(); continue; }
      const res = r.res; noteLimit(url, res);
      if ((res.status === 429 || res.status >= 500) && attempt < 3) {
        const asked = waitAsked(res);
        // (the wait itself ends at the caller's abort: the snapshot build's deadline must not wait out a minute's Retry-After)
        await U.sleep(res.status === 429 ? Math.min(A.RETRY_WAIT_MAX_MS, Math.max(1000, asked != null ? asked : 3000)) : 500 * Math.pow(3, attempt - 1), signal);
        if (signal && signal.aborted) throw abortErr();
        continue;
      }
      let body = null;
      try { body = r.text ? JSON.parse(r.text) : null; } catch (_) { body = null; }
      if (!res.ok) {
        const msg = body && body.message ? (Array.isArray(body.message) ? body.message.join('; ') : body.message) : res.statusText || ('HTTP ' + res.status);
        throw new ApiError(res.status, msg, url);
      }
      // a 200 that holds no answer (a maintenance page, an empty body, a list without its rows) is a failure like a 5xx:
      // read as "no rows", an account looked empty, and the answer was kept, so that Retry did not ask again
      if (body == null || (want && !want(body))) {
        if (attempt >= 3) throw unread(res.status, url);
        await U.sleep(500 * Math.pow(3, attempt - 1), signal); if (signal && signal.aborted) throw abortErr();
        continue;
      }
      return body;
    }
  }

  /** Expired answers out, and at most 1,000 kept, the oldest dropped first: nothing was ever removed, and a dashboard left
   *  open kept two new mark-price-gap answers a minute for good (about 0.4 MB of JSON an hour) */
  const prune = () => {
    const now = Date.now(); for (const [k, c] of cache) if (c.exp <= now) cache.delete(k);
    if (cache.size > 1000) { let n = cache.size - 1000; for (const k of cache.keys()) { if (n-- <= 0) break; cache.delete(k); } }
  };
  /** GET with optional TTL cache (ms). Identical concurrent requests share one fetch: each reader stops waiting when its
   *  own signal aborts, and the fetch is cancelled only when the last one has left (it ran on the first reader's signal,
   *  and a reader that left took the answer from the others). opts.want(body): whether the answer is what the caller
   *  expects; one that is not is a failure, never kept, and one that another reader took is not passed on. A.NO_TTL (the snapshot build): no answer is kept, since an
   *  account's reads are each asked once and kept them all for the whole build (8 to 20 MB per 100 accounts). */
  A.get = function (url, opts = {}) {
    const ttl = opts.ttl || 0, signal = opts.signal || null, fits = (v) => !opts.want || opts.want(v);
    if (ttl) {
      const c = cache.get(url);
      if (c && c.exp > Date.now() && c.at <= Date.now() && fits(c.value)) return Promise.resolve(c.value);
    }
    if (signal && signal.aborted) return Promise.reject(abortErr());
    let entry = inflight.get(url);
    if (!entry) {
      const e = entry = { ctl: new AbortController(), readers: 0, drop: () => { if (inflight.get(url) === e) inflight.delete(url); }, p: null };
      e.p = rawGet(url, e.ctl.signal, opts.want).then((v) => { if (ttl && !A.NO_TTL) { cache.set(url, { exp: Date.now() + ttl, value: v, at: Date.now() }); if (cache.size > 400) prune(); } e.drop(); return v; }, (err) => { e.drop(); throw err; });
      inflight.set(url, e);
    }
    entry.readers++;
    return new Promise((resolve, reject) => {
      // the last one out takes the request off the list before cancelling it: whoever asks next starts a new one
      const leave = () => { reject(abortErr()); if (--entry.readers === 0) { entry.drop(); entry.ctl.abort(); } };
      const stay = () => { if (signal) signal.removeEventListener('abort', leave); };
      if (signal) signal.addEventListener('abort', leave, { once: true });
      entry.p.then((v) => { stay(); if (fits(v)) resolve(v); else reject(unread(200, url)); }, (e) => { stay(); reject(e); });
    });
  };

  const qs = (params) => {
    const parts = [];
    for (const [k, v] of Object.entries(params || {})) {
      if (v == null || v === '') continue;
      if (Array.isArray(v)) v.forEach((x) => parts.push(encodeURIComponent(k) + '=' + encodeURIComponent(x)));
      else parts.push(encodeURIComponent(k) + '=' + encodeURIComponent(v));
    }
    return parts.length ? '?' + parts.join('&') : '';
  };

  /** Cursor pagination: collects up to maxPages pages of `limit` rows. opts.onPage(pages, rows read so far) after each
   *  page, for a progress line. rows.truncated: there are more than these, also when the answer does not say how to ask for
   *  them (no cursor, or a full page that says nothing of a next one). */
  A.page = async function (base, path, params, opts = {}) {
    const limit = Math.min(A.MAX_LIMIT, opts.limit || A.MAX_LIMIT);
    const maxPages = opts.maxPages || 50, want = rowsOf(base + path);
    const rows = []; let cursor = null; let pages = 0; let hasNext = false, more = false;
    do {
      const url = base + path + qs(Object.assign({}, params, { limit, cursor }));
      const r = await A.get(url, { ttl: opts.ttl, signal: opts.signal, want });
      rows.push(...r.data);
      more = r.hasNext == null ? r.data.length >= limit : !!r.hasNext; hasNext = !!(more && r.nextCursor);
      cursor = hasNext ? r.nextCursor : null;
      pages++;
      if (opts.onPage) opts.onPage(pages, rows.length);
    } while (hasNext && pages < maxPages);
    rows.truncated = more;
    return rows;
  };
  /** Single page with cursor (for server-side paged tables). */
  A.pageOne = async function (base, path, params, opts = {}) {
    const url = base + path + qs(Object.assign({}, params, { limit: Math.min(A.MAX_LIMIT, opts.limit || 25), cursor: opts.cursor || null }));
    const r = await A.get(url, { ttl: opts.ttl, signal: opts.signal, want: rowsOf(base + path) });
    return { rows: r.data, hasNext: !!(r.hasNext && r.nextCursor), nextCursor: r.nextCursor };   // (without its cursor a "next page" would be the first one again)
  };

  // ---------- Reference data (products, tokens) ----------
  const REF_TTL = 5 * 60 * 1000;
  /** When the answer of this address that is kept was read; 0: none is kept */
  A.readAt = (url) => (cache.get(url) || { at: 0 }).at;
  A.PRODUCTS = A.BASE + '/v1/product?limit=200';
  A.products = (o) => A.get(A.PRODUCTS, { ttl: REF_TTL, signal: o && o.signal, want: SOME(A.BASE + '/v1/product') }).then((r) => r.data);
  A.tokens = (o) => A.get(A.BASE + '/v1/token?limit=200', { ttl: REF_TTL, signal: o && o.signal, want: SOME(A.BASE + '/v1/token') }).then((r) => r.data);
  /** Products + tokens with lookup maps. o.needs: the further fields of a market that the asking page makes figures of (its
   *  volume, on Home and the Dashboard): without one of them that page's read fails, and no other's */
  A.ref = async function (o) {
    const [products, tokens] = await Promise.all([A.products(o), A.tokens(o)]);
    if (o && o.needs && !holds(products, o.needs)) throw unread(200, A.BASE + '/v1/product');
    const byId = {}, byTicker = {}, tokenById = {}, tokenByAddr = {};
    for (const p of products) { byId[p.id] = p; byTicker[p.ticker] = p; }
    for (const t of tokens) { tokenById[t.id] = t; tokenByAddr[String(t.address).toLowerCase()] = t; }
    const active = products.filter((p) => p.status === 'ACTIVE');
    return { products, active, byId, byTicker, tokens, tokenById, tokenByAddr };
  };
  A.marketPrices = async (ids, o) => {
    if (!ids || !ids.length) return {};
    const r = await A.get(A.BASE + '/v1/product/market-price' + qs({ productIds: ids }), { ttl: (o && o.ttl) || 5000, signal: o && o.signal, want: rowsOf(A.BASE + '/v1/product/market-price') });
    const m = {}; for (const x of r.data) m[x.productId] = x; return m;
  };
  A.projectedFunding = async (ids, o) => {
    const r = await A.get(A.BASE + '/v1/funding/projected-rate' + qs({ productIds: ids }), { ttl: 30000, signal: o && o.signal, want: LIST });
    const m = {}; for (const x of r.data) m[x.productId] = x; return m;
  };
  A.liquidity = (pid, o) => A.get(A.BASE + '/v1/product/market-liquidity' + qs({ productId: pid }), { signal: o && o.signal, want: (b) => Array.isArray(b.bids) && Array.isArray(b.asks) });
  A.trades = (pid, limit, o) => A.get(A.BASE + '/v1/order/trade' + qs({ productId: pid, limit: limit || 50 }), { ttl: (o && o.ttl) || 0, signal: o && o.signal, want: rowsOf(A.BASE + '/v1/order/trade') }).then((r) => r.data);
  /** One order by id (public): the way to learn which subaccount stood behind a trade from the REST history. Filled orders never change. */
  A.order = (id, o) => A.get(A.BASE + '/v1/order/' + encodeURIComponent(id), { ttl: o && o.ttl != null ? o.ttl : 6 * 3600000, signal: o && o.signal });
  /** Market caps of crypto assets outside Meridian, by symbol: { SYMBOL: { mcap, price, id } or null }. From CoinGecko's
   *  free API, which answers each symbol with the coin of that symbol that has the largest market cap (include_tokens=top);
   *  kept 12 hours in this browser, as sizes move slowly and the free API allows few calls. */
  A.MCAPS_KEY = 'md.mcaps.v1';
  A.marketCaps = async function (symbols, o) {
    const want = Array.from(new Set(symbols.map((s) => String(s).toUpperCase()))).sort();
    const kept = U.storage.get(A.MCAPS_KEY, null);
    if (kept && kept.by && kept.at > Date.now() - 12 * 3600e3 && want.every((s) => s in kept.by)) return kept.by;
    const rows = await A.get('https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&include_tokens=top&per_page=250&symbols=' + encodeURIComponent(want.join(',').toLowerCase()), { signal: o && o.signal, want: Array.isArray });
    const by = A.parseMarketCaps(rows, want);
    U.storage.set(A.MCAPS_KEY, { at: Date.now(), by });
    return by;
  };
  /** CoinGecko's coins/markets rows → { SYMBOL: { mcap, price, id } }, the largest coin per symbol, null for a symbol it
   *  did not return */
  A.parseMarketCaps = (rows, want) => {
    const by = {}; for (const s of want) by[s] = null;
    for (const r of Array.isArray(rows) ? rows : []) {
      const s = String((r && r.symbol) || '').toUpperCase(), mcap = Number(r && r.market_cap) || 0;
      if (s in by && mcap > 0 && !(by[s] && by[s].mcap >= mcap)) by[s] = { mcap, price: Number(r.current_price) || null, id: String(r.id || '') };
    }
    return by;
  };
  A.liquidations = (limit, o) => A.get(A.BASE + '/v1/position/liquidation' + qs({ limit: limit || 50 }), { ttl: 15000, signal: o && o.signal, want: LIST }).then((r) => r.data);
  A.gaps = (ids, start, end, o) => A.page(A.BASE, '/v1/product/mark-price-gap', { productIds: ids, startTime: start, endTime: end }, { ttl: 60000, maxPages: 5, signal: o && o.signal });
  /** mPerp position fees (Meridian's docs: Position Fees, mPerp and Position-Fee API). The next projected charge of each
   *  product inside a mark-price gap, by product id: {productId, scheduledAt, cadenceMinutes, positionFeeRate (a decimal
   *  rate per charge, which can change before scheduledAt)}; a product outside a gap has none. */
  A.projectedPositionFee = async (ids, o) => {
    if (!ids || !ids.length) return {};
    const r = await A.get(A.BASE + '/v1/position-fee/projected-rate' + qs({ productIds: ids }), { ttl: 30000, signal: o && o.signal, want: LIST });
    const m = {}; for (const x of r.data) m[x.productId] = x; return m;
  };
  /** The position-fee charges applied to a product in a window: [{chargedAt, cadenceMinutes, positionFeeRate,
   *  chargePerUnitUsd}], oldest first (a weekend at 15 minutes is about 190). */
  A.positionFeeApplied = (pid, start, end, o) => A.page(A.BASE, '/v1/position-fee', { productId: pid, startTime: start, endTime: end, order: 'asc' }, { ttl: 10 * 60000, maxPages: 5, signal: o && o.signal });
  /** The hourly funding charges of a product in a window: [{chargedAt, fundingRate1h, chargePerUnitUsd}], newest first (7 days
   *  are 168; none while an mPerp's market is closed). A window of full hours keeps to one address an hour. */
  A.fundingRates = (pid, start, end, o) => A.page(A.BASE, '/v1/funding', { productId: pid, startTime: start, endTime: end }, { ttl: 10 * 60000, maxPages: 5, signal: o && o.signal });
  A.maintenance = (o) => A.get(A.BASE + '/v1/maintenance', { ttl: 60000, signal: o && o.signal });
  A.serverTime = (o) => A.get(A.BASE + '/v1/time', { signal: o && o.signal, want: (b) => U.num(b.time) > 0 });
  /** What each route costs in rate-limit points: [{method, path, protocol, type FIXED (fixedPoints) or PAGINATED
   *  (basePoints + pointsPerRow per row returned)}]. */
  A.rateLimitConfig = (o) => A.get(A.BASE + '/v1/rate-limit/config', { ttl: 10 * 60000, signal: o && o.signal, want: LIST }).then((r) => r.data);
  /** The EIP-712 domain the exchange's signed actions use ({ domain: {name, version, chainId, verifyingContract (the
   *  exchange contract deposits go to)}, signatureTypes }). */
  A.rpcConfig = (o) => A.get(A.BASE + '/v1/rpc/config', { ttl: 60 * 60000, signal: o && o.signal });

  // ---------- Accounts ----------
  A.allSubaccounts = (o) => A.page(A.BASE, '/v1/subaccount/all', {}, { ttl: (o && o.ttl) || 60000, maxPages: 100, signal: o && o.signal });
  /** A wallet's subaccounts, the one named "primary" first, as Meridian's app opens it; the others newest first, as the API has
   *  them (every page opened the newest: an almost empty one in 5 of 9 wallets with several). */
  A.subaccountsOf = (address, o) => A.page(A.BASE, '/v1/subaccount', { sender: String(address).toLowerCase() }, { ttl: 60000, signal: o && o.signal }).then((rows) => {
    const i = rows.findIndex((s) => U.subName(s) === 'primary'); return i > 0 ? Object.assign([rows[i], ...rows.slice(0, i), ...rows.slice(i + 1)], { truncated: rows.truncated }) : rows;
  });
  A.subaccount = (id, o) => A.get(A.BASE + '/v1/subaccount/' + encodeURIComponent(id), { ttl: 60000, signal: o && o.signal, want: (b) => !!b.account });
  A.balances = (sid, o) => A.page(A.BASE, '/v1/subaccount/balance', { subaccountId: sid }, { ttl: (o && o.ttl) || 0, signal: o && o.signal });
  A.openPositions = (sid, o) => A.page(A.BASE, '/v1/position', { subaccountId: sid, open: true }, { ttl: (o && o.ttl) || 0, signal: o && o.signal }).then((rows) => rows.filter((p) => U.num(p.size) !== 0));
  A.positions = (sid, o) => A.page(A.BASE, '/v1/position', { subaccountId: sid }, { maxPages: (o && o.maxPages) || 10, ttl: (o && o.ttl) || 0, signal: o && o.signal });
  A.positionsPage = (sid, cursor, limit, o) => A.pageOne(A.BASE, '/v1/position', { subaccountId: sid }, { cursor, limit, signal: o && o.signal });
  /** A position's own fills (liquidation and deleverage fills included, each with its realizedPnl); o.maxPages (5 by
   *  default) for a position with more than 1,000 fills. */
  A.positionFills = (positionId, o) => A.page(A.BASE, '/v1/position/fill', { positionId }, { maxPages: (o && o.maxPages) || 5, ttl: (o && o.ttl) || 60000, signal: o && o.signal });
  A.openOrders = (sid, o) => A.page(A.BASE, '/v1/order', { subaccountId: sid, isWorking: true }, { maxPages: (o && o.pages) || 5, signal: o && o.signal });
  /** Untriggered stop orders (take profit / stop loss) — a separate filter from working orders. */
  A.pendingOrders = (sid, o) => A.page(A.BASE, '/v1/order', { subaccountId: sid, isPending: true }, { maxPages: (o && o.pages) || 5, signal: o && o.signal });
  /** Working + pending orders in one list. Rejects when either read fails: a failure is not "no orders" (turned into an
   *  empty list, the account's Live tab showed "No open orders or stops" and cleared every TP / SL). */
  A.activeOrders = async (sid, o) => { const [w, p] = await Promise.all([A.openOrders(sid, o), A.pendingOrders(sid, o)]); const seen = new Set(); return w.concat(p).filter((x) => (seen.has(x.id) ? false : seen.add(x.id))); };
  A.fillsPage = (sid, cursor, limit, o) => A.pageOne(A.BASE, '/v1/order/fill', { subaccountId: sid }, { cursor, limit, signal: o && o.signal });
  A.fills = (sid, o) => A.page(A.BASE, '/v1/order/fill', { subaccountId: sid, createdAfter: o && o.after }, { maxPages: (o && o.maxPages) || 10, signal: o && o.signal });
  A.transfersPage = (sid, cursor, limit, o) => A.pageOne(A.BASE, '/v1/token/transfer', { subaccountId: sid }, { cursor, limit, signal: o && o.signal });
  /** A wallet's USDe moves, one page, newest first: bridged in (DEPOSIT, from another chain), bridged out (WITHDRAW) and
   *  same-chain transfers (TRANSFER), with the chains and addresses on each side. */
  A.usdeTransfersPage = (address, cursor, limit, o) => A.pageOne(A.BASE, '/v1/usde/transfer', { address: String(address).toLowerCase() }, { cursor, limit, signal: o && o.signal });
  /** Every order of a subaccount, one page, newest first: open, filled, canceled and rejected, each with its status and,
   *  when it ended unfilled, Meridian's reason (rejectedReason), the address that placed it (sender) and its OCO / OTO
   *  group (groupId). */
  A.ordersPage = (sid, cursor, limit, o) => A.pageOne(A.BASE, '/v1/order', { subaccountId: sid }, { cursor, limit, signal: o && o.signal });
  /** Withdrawals initiated and not finalized yet, with their LayerZero destination. */
  A.activeWithdrawals = (sid, o) => A.page(A.BASE, '/v1/token/withdraw', { subaccountId: sid, isActive: true }, { maxPages: 2, ttl: 30000, signal: o && o.signal });
  A.signers = (sid, o) => A.page(A.BASE, '/v1/linked-signer', { subaccountId: sid }, { maxPages: 2, ttl: 60000, signal: o && o.signal });
  /** How many signers the account may link in a period, and how many it has linked in the current one:
   *  {maxLinkedSignersInPeriod, maxLinkedSignersPeriodDays, linkedSignersUsedInPeriod, linkedSignerRefreshHoursBeforeExpiry}. */
  A.signerQuota = (sid, o) => A.get(A.BASE + '/v1/linked-signer/quota' + qs({ subaccountId: sid }), { ttl: 60000, signal: o && o.signal });
  /** A linked signer by its address, or null when the address is none. The record does not say whose signer it is. */
  A.signerByAddress = (address, o) => A.get(A.BASE + '/v1/linked-signer/address/' + String(address).toLowerCase(), { ttl: 60000, signal: o && o.signal, want: (b) => !!b.signer })
    .catch((e) => { if (e && e.status === 404) return null; throw e; });
  A.pointsSummary = (address, o) => A.get(A.BASE + '/v1/points/summary' + qs({ address: String(address).toLowerCase() }), { ttl: 60000, signal: o && o.signal, want: rowsOf(A.BASE + '/v1/points/summary') }).then((r) => r.data);
  A.points = (address, season, epoch, o) => A.get(A.BASE + '/v1/points' + qs({ address: String(address).toLowerCase(), season, epoch }), { ttl: 60000, signal: o && o.signal, want: LIST }).then((r) => r.data);
  /** Every point distributed in a season (without one: what the exchange answers by itself, season 1 while it is the only one). */
  A.pointsTotal = (o, season) => A.get(A.BASE + '/v1/points/total' + qs({ season }), { ttl: 5 * 60000, signal: o && o.signal });

  // ---------- Archive (history) ----------
  A.RES = {
    hour1: { ms: U.HOUR, max: 3 * U.DAY },
    hour2: { ms: 2 * U.HOUR, max: 7 * U.DAY },
    hour4: { ms: 4 * U.HOUR, max: 14 * U.DAY },
    hour8: { ms: 8 * U.HOUR, max: 30 * U.DAY },
    hour12: { ms: 12 * U.HOUR, max: 60 * U.DAY },
    day1: { ms: U.DAY, max: 120 * U.DAY },
    week1: { ms: 7 * U.DAY, max: 364 * U.DAY },
    month1: { ms: 30 * U.DAY, max: Infinity },
  };
  A.totalVolume = (sid, o) => A.get(A.ARCHIVE + '/v1/subaccount/total-volume' + qs({ subaccountId: sid }), { ttl: (o && o.ttl) || 0, signal: o && o.signal, want: (r) => r.volumeUsd != null }).then((r) => U.num(r.volumeUsd));
  // ---- the exchange's own account figures: what its app's Trade Stats shows since 24 December 2026
  const PERIODS = { '24h': '24h', '7D': '7d', '30D': '30d', all: 'all' };
  /** {at (the answer's moment: the figures are live), equity, '24h', '7d', '30d', all}, each period {from, opening (equity
   *  then), deposits, withdrawals, pnl (net: equity now − then − deposits + withdrawals), twr (time-weighted return, %), dd (the
   *  largest fall of that return at hourly closes, %), peak and trough (when that fall began and ended), closed, winRate (%)};
   *  equity is balance + unrealized PnL at the oracle price, before the funding and position fees not settled yet. It works
   *  them out about every five minutes (AN.upToNow goes on from there). twr, dd and winRate are null where there is none. Null: the
   *  exchange has not worked them out (503) or does not know the account (404) */
  A.performance = (sid, o) => A.get(A.ARCHIVE + '/v1/subaccount/performance' + qs({ subaccountId: sid }), { ttl: (o && o.ttl) || 0, signal: o && o.signal, want: (b) => Array.isArray(b.periods) && Object.keys(PERIODS).every((k) => b.periods.some((p) => p && p.period === k && U.known(p.pnlUsd) != null && U.known(p.openingEquityUsd) != null)) })
    .then((b) => {
      const pct = (x) => { const n = U.known(x); return n == null ? null : n * 100; }, out = { at: U.num(b.asOf) || U.now(), equity: U.known(b.equityUsd) };
      for (const p of b.periods) if (PERIODS[p.period]) out[PERIODS[p.period]] = { from: U.num(p.startTime), opening: U.num(p.openingEquityUsd), deposits: U.num(p.depositsUsd), withdrawals: U.num(p.withdrawalsUsd), pnl: U.num(p.pnlUsd), twr: pct(p.timeWeightedReturn), dd: pct(p.maxDrawdown), peak: U.known(p.peakTime), trough: U.known(p.troughTime), closed: U.known(p.closedPositions), winRate: pct(p.winRate) };
      return out;
    }, (e) => { if (e && (e.status === 503 || e.status === 404)) return null; throw e; });
  /** The same figures over time, a row per bucket since `start`, oldest first: {t (its start), equity (at its end), deposit,
   *  withdrawal, pnl (net, made in it), ret (its return, a fraction: its hours' compounded; null: none)}. The archive's P&L and
   *  return run on from the first bucket of each request; as what each bucket made by itself, the rows of several requests join
   *  without a seam. The bucket in progress follows within minutes */
  A.performanceHistory = (sid, o) => A.history('performance-history', sid, Object.assign({}, o, { own: (rows) => {
    if (rows.some((r) => U.known(r.pnlUsd) == null || U.known(r.equityUsd) == null)) throw unread(200, A.ARCHIVE + '/v1/subaccount/performance-history');   // (a renamed field must not read as $0)
    let was = 0, idx = 1; return rows.map((r) => {
      const sum = U.num(r.pnlUsd), pnl = sum - was, all = U.known(r.timeWeightedReturn), ret = all == null || !(idx > 0) ? null : (1 + all) / idx - 1; was = sum; if (all != null) idx = 1 + all;
      return { time: r.time, equity: U.num(r.equityUsd), deposit: U.num(r.depositsUsd), withdrawal: U.num(r.withdrawalsUsd), pnl, ret };
    }); } }))
    .then((rows) => rows.map((r) => ({ t: U.num(r.time), equity: r.equity, deposit: r.deposit, withdrawal: r.withdrawal, pnl: r.pnl, ret: r.ret })));
  /** Hourly funding charges on a subaccount's positions since `start` (archive; fundingCharge: + = paid). The archive serves
   *  1 hour to 3 days per request (it rejects less or more) and floors startTime to the hour, so the windows are 71 hours
   *  each on one grid, back from the grid edge after now, a few at a time; the newest starts 2 hours back at the latest,
   *  and a row two windows share is kept once. Hour-aligned, the same windows within the hour hit the request cache. Null
   *  when a window holds more rows than are read (40 pages): netting against part of the charges would misdate every
   *  earlier bucket, so callers fall back to the settled funding. o.end bounds the windows (charges
   *  before it only; now when left out); o.onProgress(done, total) counts the windows. o.cache (the account page's:
   *  {get(sid), set(sid, entry)}) keeps what was read: charges more than 6 hours old do not change, so only the windows
   *  after the kept ones are read and the kept ones come back as {time, fundingCharge}. */
  A.fundingCharges = async function (sid, start, o) {
    await U.clockSoon; const now = U.now(), end = o && o.end != null ? Math.min(U.num(o.end), now) : null;
    // windows on one grid (whole multiples of W), whatever the range: two reads that overlap (a tax period and the USDe
    // lots' lifetime) ask for the same windows, which the request cache then answers once
    const W = 3 * U.DAY - U.HOUR, top = Math.ceil((end != null ? end : now) / W) * W;
    const cache = end == null && o && o.cache ? o.cache : null;
    const kept0 = cache ? cache.get(sid) : null, kept = kept0 && kept0.from <= start && kept0.until > start && Array.isArray(kept0.rows) ? kept0 : null;
    const readFrom = kept ? kept.until : start;
    const ends = []; for (let e = top; e > readFrom; e -= W) ends.push(e);
    // a window reaching the archive's clock sends no endTime, so the archive ends it there (it rejects an endTime past that).
    // It also rejects a span under an hour, and the newest window starts at the last grid edge: in the hour after an edge
    // (one in every 71) every read failed (10-26). So that window starts 2 hours back at the latest (an hour, and room for
    // a clock ahead of the archive's); what it shares with the window before is kept once
    const open = (e) => e >= now - 2 * 60000, from = (e) => (open(e) ? Math.min(e - W, Math.floor(now / U.HOUR) * U.HOUR - 2 * U.HOUR) : e - W);
    const res = await U.pLimit(ends.map((e) => () => A.page(A.ARCHIVE, '/v1/subaccount/funding', { subaccountId: sid, startTime: from(e), endTime: open(e) ? null : e, order: 'asc' }, { maxPages: 40, ttl: (o && o.ttl) || 0, signal: o && o.signal })), 4, o && o.onProgress);
    const bad = res.find((r) => !r.ok); if (bad) throw bad.error;   // an abort or a failed window, as a serial loop would throw
    const parts = res.map((r) => r.value);
    if (parts.some((p) => !p || p.truncated)) return null;
    const seen = new Set(); const rows = kept ? kept.rows.filter((x) => x[0] >= start).map((x) => ({ time: x[0], fundingCharge: x[1] })) : [];
    for (const part of parts) for (const c of part) { const k = c.positionId + '|' + c.time; if (!seen.has(k) && (end == null || U.num(c.time) < end) && (!kept || U.num(c.time) >= readFrom)) { seen.add(k); rows.push(c); } }
    rows.sort((a, b) => U.num(a.time) - U.num(b.time));
    if (cache) { const until = Math.floor((now - 6 * U.HOUR) / U.HOUR) * U.HOUR; cache.set(sid, { from: kept ? kept.from : start, until, rows: rows.filter((c) => U.num(c.time) < until).map((c) => [U.num(c.time), U.num(c.fundingCharge)]) }); }
    return rows;
  };
  /** mPerp position-fee charges on a subaccount's positions since `start` (archive; positionFeeCharge: + = paid; a row per
   *  position and charge, at most every 15 minutes), read as A.fundingCharges reads funding. The archive aggregates them in
   *  5-minute buckets and serves at most 5 hours per request, so the windows are 5 hours each, back from the next whole
   *  hour, six at a time (a month is about 150 requests: only the Tax center asks, for the days it needs).
   *  Both ends of a window are inclusive, so the 5-minute bucket two windows share comes back in both: kept once. Null
   *  when a window holds more rows than are read (10 pages, 2,000 rows: a 5-hour window has 20 charges per position);
   *  o.end, o.onProgress as for A.fundingCharges. */
  A.positionFeeCharges = async function (sid, start, o) {
    await U.clockSoon; const now = U.now(), end = o && o.end != null ? Math.min(U.num(o.end), now) : null;
    const W = 5 * U.HOUR; let top = Math.ceil((end != null ? end : now) / U.HOUR) * U.HOUR; if (top <= now && top >= now - 2 * 60000) top += U.HOUR;   // (the open window's span stays under 5 hours)
    const ends = []; for (let e = top; e > start; e -= W) ends.push(e);
    // the window reaching the archive's clock sends no endTime (it rejects one past its clock); its span is then under 5 hours
    const res = await U.pLimit(ends.map((e) => () => A.page(A.ARCHIVE, '/v1/subaccount/position-fee', { subaccountId: sid, startTime: e - W, endTime: e >= now - 2 * 60000 ? null : e, order: 'asc' }, { maxPages: 10, ttl: (o && o.ttl) || 0, signal: o && o.signal })), 6, o && o.onProgress);
    const bad = res.find((r) => !r.ok); if (bad) throw bad.error;
    const parts = res.map((r) => r.value);
    if (parts.some((p) => !p || p.truncated)) return null;
    const seen = new Set(), rows = [];
    for (const part of parts) for (const c of part) { const k = c.positionId + '|' + c.time; if (!seen.has(k) && (end == null || U.num(c.time) < end)) { seen.add(k); rows.push(c); } }
    return rows.sort((a, b) => U.num(a.time) - U.num(b.time));
  };
  /**
   * History rows for kind in {balance, unrealized-pnl, volume, performance-history}, automatically chunked to the
   * resolution's max range and paginated. Returns rows sorted ascending by time. onChunk(n, total): after each of the
   * requests a long range takes (one per resolution's maximum span); own(rows): what to make of each request's rows.
   */
  A.history = async function (kind, sid, { start, end, resolution, signal, ttl, onChunk, own }) {
    const res = A.RES[resolution]; if (!res) throw new Error('bad resolution ' + resolution);
    await U.clockSoon; end = end || U.now();
    const rows = [];
    const chunk = Math.min(res.max, 400 * U.DAY) - 1000;
    // from the start of its bucket, which makes the address the same for the bucket's whole length (the request cache). The
    // archive answers with the whole bucket either way, so a range that only fits one request without that keeps its own
    // start, to the minute: seven days of 2-hour buckets took two
    const whole = Math.floor(start / res.ms) * res.ms, minute = Math.ceil(start / 60000) * 60000;
    start = end - whole > chunk && end - minute < chunk - 30000 ? minute : whole;
    let s = start;
    const seen = new Set();
    const chunks = Math.max(1, Math.ceil((end - start) / chunk)); let n = 0;
    while (s < end) {
      let e = Math.min(end, s + chunk);
      // the archive rejects a span under one bucket: a last chunk that would be shorter than two (one, and room for a clock
      // ahead of the archive's when it ends "now") takes them from this one (a day1 read of 120 days and a few hours: its
      // last chunk was those few hours)
      if (e < end && end - e < 2 * res.ms) e = end - 2 * res.ms;
      // the archive rejects an endTime later than its own clock; when the chunk ends "now", let the server default it
      const endParam = e >= U.now() - 2 * 60000 ? null : e;
      const part = await A.page(A.ARCHIVE, '/v1/subaccount/' + kind, { subaccountId: sid, startTime: s, endTime: endParam, resolution, order: 'asc' }, { maxPages: 40, ttl: ttl || 0, signal }).then((r) => (own ? own(r) : r));
      // chunks (and the server's clamping to bucket boundaries) can repeat the boundary bucket → dedupe
      for (const r of part) { const k = r.time + '|' + (r.tokenId || ''); if (seen.has(k)) continue; seen.add(k); rows.push(r); }
      s = e;
      if (onChunk) onChunk(++n, chunks);
    }
    rows.sort((a, b) => a.time - b.time);
    return rows;
  };

  // ---------- Candles (TradingView UDF) ----------
  A.candles = async function (ticker, resolution, fromMs, toMs, countback, o) {
    const url = A.TV + '/v1/oracle-price/history' + qs({ symbol: ticker + '-Perp', resolution, from: Math.floor(fromMs / 1000), to: Math.floor(toMs / 1000), countback });
    // "no_data", or a market it does not know: no candles. Any other "error" (it comes with a 200) is a failure
    const r = await A.get(url, { ttl: 60000, signal: o && o.signal, want: (x) => (x.s === 'ok' ? ['t', 'o', 'h', 'l', 'c', 'v'].every((k) => Array.isArray(x[k])) : x.s === 'no_data' || (x.s === 'error' && /not found/i.test(x.errmsg))) });
    if (r.s !== 'ok') return [];
    return r.t.map((t, i) => ({ t: t * 1000, o: r.o[i], h: r.h[i], l: r.l[i], c: r.c[i], v: r.v[i] }));
  };

  // ---------- WebSocket stream ----------
  /** Prices and order books: nearly all that a page receives (12 MB an hour), and of use only to someone who looks. A tab
   *  hidden for A.HIDDEN_MS gives them up, and has them back as soon as it is shown. Trades, fills and an account's events
   *  go on: the leader alerts tell of them, and one that was missed does not come again */
  const SEEN_ONLY = /^(Ticker|L2Book)\|/; A.HIDDEN_MS = 60000;
  A.ws = ({
    sock: null, status: 'closed', subs: new Map(), handlers: new Map(), statusFns: new Set(), retry: 0, idleT: null, unseen: false,
    key(type, id) { return type + '|' + id; },
    onStatus(fn) { this.statusFns.add(fn); fn(this.status); return () => this.statusFns.delete(fn); },
    setStatus(s) { this.status = s; this.statusFns.forEach((f) => { try { f(s); } catch (_) {} }); },
    ensure() {
      if (this.sock && (this.sock.readyState === 0 || this.sock.readyState === 1)) return;
      clearTimeout(this.idleT); clearTimeout(this.retryT);
      this.setStatus('connecting');
      let sock;
      try { sock = new WebSocket(A.WS_URL); } catch (e) { this.setStatus('closed'); return; }
      this.sock = sock; this.pingAt = 0; let openAt = 0; this.subs.forEach((sub) => { sub.on = false; });
      // every handler first checks that its socket is still the current one: a socket closed and replaced (the idle close,
      // then a page subscribing) reported "closed" over the live one when its close finally came in
      sock.onopen = () => {
        if (this.sock !== sock) return;
        openAt = Date.now(); this.setStatus('open'); this.tell();
      };
      sock.onmessage = (ev) => { if (this.sock !== sock) return; this.lastMsg = Date.now(); this.later(); let m; try { m = JSON.parse(ev.data); } catch (_) { return; } this.route(m); };
      this.lastMsg = Date.now();
      this.watch();
      sock.onclose = () => {
        if (this.sock !== sock) return;
        this.sock = null; this.setStatus('closed');
        // the wait (500 ms, doubling to 15 s) goes back to its start only after a socket that stayed open for 30 s. Reset on
        // opening, a server that accepted and then closed was asked again twice a second, all
        // subscriptions each time. Up to half as long again at random, so that the open pages do not all return at once
        if (openAt && Date.now() - openAt >= 30000) this.retry = 0;
        if (this.subs.size) { const d = Math.min(15000, 500 * Math.pow(2, this.retry++)) * (1 + Math.random() / 2); clearTimeout(this.retryT); this.retryT = setTimeout(() => { if (this.subs.size) this.ensure(); }, d); }   // (one wait at a time: a page that subscribed in between connected by itself, and each such attempt began another round of its own)
      };
      sock.onerror = () => {};
    },
    send(obj) { if (this.sock && this.sock.readyState === 1) this.sock.send(JSON.stringify(obj)); },
    /** Asks for the streams that are wanted now and not on, and gives up those on and not wanted (all, or the one of key k).
     *  A reader's `again` is called whenever its stream is asked for anew: an order book begins with the whole book then */
    tell(k) {
      if (!this.sock || this.sock.readyState !== 1) return;
      for (const key of k ? [k] : [...this.subs.keys()]) {
        const sub = this.subs.get(key), readers = [...this.handlers.get(key).values()], on = !this.unseen || !SEEN_ONLY.test(key) || readers.some((o) => o.unseen);
        if (on === sub.on) continue;
        sub.on = on; if (on) for (const o of readers) if (o.again) o.again();
        this.send(on ? sub.payload : Object.assign({}, sub.payload, { event: 'unsubscribe' }));
      }
    },
    /** Keepalive and liveness. Meridian's server closes a connection that has carried nothing for a minute (code 1006),
     *  which a socket with account streams only (the leader alerts: fills come when the account trades) did every minute,
     *  and fills in the gap were lost. After 20 s with nothing in, a ping goes out ({"event":"ping"}); its pong
     *  ({"e":"pong"}) is traffic both ways. A socket can also stay "open" after the laptop slept or the network blipped
     *  while nothing arrives any more: a ping left unanswered for 10 s, coming back online after 5 s of quiet, or a ping
     *  unanswered for 5 s when the tab becomes visible again force a reconnect, so the status dot and the data are honest.
     *  (In a hidden tab Chrome soon runs an interval once a minute only, no sooner than the server closes: a connection was
     *  lost now and then. A wait that a message begins keeps its time, so there each message begins the next ping's: later.) */
    later() { clearTimeout(this.pingT); if (document.visibilityState !== 'visible') this.pingT = setTimeout(() => this.ping(), 20000); },
    ping() { this.pingAt = Date.now(); this.send({ event: 'ping' }); },
    watch() {
      if (this.watchT) return;
      const open = () => !!(this.sock && this.sock.readyState === 1 && this.subs.size);
      const quiet = () => Date.now() - (this.lastMsg || 0);
      const unanswered = (ms) => this.pingAt > (this.lastMsg || 0) && Date.now() - this.pingAt > ms;
      // closed for the page at once: when the other end is gone the browser waits for its answer before it reports the close
      // (a minute in Chrome), and until then the status said "open" and nobody connected again
      const kick = () => { const s = this.sock; try { s.close(); } catch (_) {} s.onclose(); };
      this.watchT = setInterval(() => {
        if (!open()) return;
        if (unanswered(10000)) { kick(); return; }
        if (quiet() > 20000 && !(this.pingAt > (this.lastMsg || 0))) this.ping();
      }, 5000);
      let hideT = null; const look = (hidden) => { this.unseen = hidden; this.tell(); };
      const seen = () => { clearTimeout(hideT); if (document.visibilityState === 'visible') look(false); else hideT = setTimeout(() => look(true), A.HIDDEN_MS); };
      seen();   // (a page opened in a background tab is hidden from the start, and no event says so)
      window.addEventListener('online', () => { if (open()) { if (quiet() > 5000) kick(); } else if (this.subs.size) { this.retry = 0; this.ensure(); } });   // (the wait after an outage can be 22 s: not once the network is back)
      document.addEventListener('visibilitychange', () => {
        seen(); if (document.visibilityState !== 'visible' || !open() || quiet() < 10000) return;
        this.ping(); setTimeout(() => { if (open() && unanswered(4000)) kick(); }, 5000);
      });
    },
    route(m) {
      if (m && m.ok === false) console.warn('The exchange refused a stream: ' + (m.code || m.message || 'no reason given'));   // (it does not say which one)
      if (!m || !m.e) return;
      const d = m.data || {};
      const keys = [];
      if (d.s) keys.push(this.key(m.e, d.s));
      if (d.sid) keys.push(this.key(m.e, d.sid));
      if (Array.isArray(d.d)) for (const it of d.d) if (it && it.sid) keys.push(this.key(m.e, it.sid));
      const seen = new Set();
      for (const k of keys) {
        if (seen.has(k)) continue; seen.add(k);
        const hs = this.handlers.get(k); if (!hs) continue;
        hs.forEach((o, h) => { try { h(m); } catch (e) { console.error(e); } });
      }
    },
    /** subscribe('Ticker', 'BTCUSD', fn) / subscribe('OrderFill', '<sid>', fn). Returns unsubscribe fn. o: `unseen`, a price
     *  or a book that is needed while nobody looks too; `again()`, see tell. */
    subscribe(type, id, handler, o = {}) {
      const k = this.key(type, id);
      if (!this.handlers.has(k)) this.handlers.set(k, new Map());
      this.handlers.get(k).set(handler, o);
      if (!this.subs.has(k)) {
        const data = /^(L2Book|Ticker|TradeFill)$/.test(type) ? { type, symbol: id } : { type, subaccountId: id };
        this.subs.set(k, { payload: { event: 'subscribe', data }, on: false });
      }
      this.tell(k); this.ensure();
      return () => {
        const hs = this.handlers.get(k); if (hs) hs.delete(handler);
        if (!hs || hs.size === 0) {
          this.handlers.delete(k);
          const sub = this.subs.get(k);
          if (sub) { this.subs.delete(k); if (sub.on) this.send(Object.assign({}, sub.payload, { event: 'unsubscribe' })); }
          if (this.subs.size === 0) { clearTimeout(this.idleT); this.idleT = setTimeout(() => { if (this.subs.size === 0 && this.sock) { try { this.sock.close(); } catch (_) {} } }, 20000); }
        }
      };
    },
  });
})();
