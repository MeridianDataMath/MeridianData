/* MeridianDataHub — what the Dashboard and a market's page share (index.html loads it with either): funding as the app shows
   it, the markets' prices and closures kept current, the live trades, the liquidations, and the stop map and the liquidation
   map with what they are drawn from */
(function () {
  const MD = window.MD; const U = MD.util; const A = MD.api; const AN = MD.analytics; const UI = MD.ui; const h = U.h;
  const isAbort = (e) => e && e.name === 'AbortError';

  // ---- funding as Meridian's app shows it (pure: tests/dashboard.test.mjs holds them to the app) ----
  /** A funding rate (a fraction per hour; the API sends 9-decimal strings) × mult, in percent at 4 dp. Rounded half away
   *  from zero on the exact decimal, as the app does (it multiplies 9-decimal integers and lets Intl round): rate × 8760
   *  in floats can land a hair under a rounding edge and print the last digit one lower. */
  const ratePct = (rate, mult = 1) => { const n = Math.round(U.num(rate) * 1e9) * mult; const q = Math.floor((Math.abs(n) + 500) / 1000); return (n < 0 ? -q : q) / 1e4; };
  /** The mark-price gap an mPerp (isolated) market is inside at t, or null. The app pauses funding there ("Paused"):
   *  no funding row is charged inside the window, a position fee is charged instead. Cross markets never pause.
   *  Of overlapping gaps, the one that ends last, so "until" is when funding can resume. */
  const fundingGap = (p, gaps, t) => (p && p.marginMode === 'ISOLATED'
    ? (gaps || []).filter((g) => g.productId === p.id && g.startTime <= t && t < g.endTime).sort((a, b) => b.endTime - a.endTime)[0] || null : null);
  /** One market's funding: the projected rate for the next hourly charge from /v1/funding/projected-rate (the app's
   *  figure; the WebSocket's fr1h only stands in when REST has none, as it moves less often and drifts from it), the
   *  rate of the last hourly charge, and the app's 1y figure (projected × 24 × 365, not the last charge annualized). */
  const fundingOf = (p, { projected, live, gaps, t }) => {
    const pj = projected && projected[p.id], has = (v) => v != null && v !== '';
    const raw = pj && has(pj.fundingRateProjected1h) ? pj.fundingRateProjected1h : live && has(live.fr1h) ? live.fr1h : null;
    const gap = fundingGap(p, gaps, t);
    return { lastPct: ratePct(p.fundingRate1h), lastAprPct: ratePct(p.fundingRate1h, 24 * 365), projPct: raw == null ? null : ratePct(raw), aprPct: raw == null ? null : ratePct(raw, 24 * 365), paused: !!gap, until: gap ? gap.endTime : null };
  };
  // ---- mPerp position fees (Meridian's docs: Position Fees): charged on longs and shorts alike while the reference market
  // is closed (a mark-price gap), every few minutes (15 so far), by position size, paid to the exchange ----
  /** The last finished gap of a product at least minMs long (the weekend; gold and silver also close an hour each
   *  weekday evening, SPY and QQQ only at weekends, as of Oct 2026), or null. */
  const lastLongGap = (gaps, pid, t, minMs = 12 * 3600000) => (gaps || []).filter((g) => g.productId === pid && g.endTime <= t && g.endTime - g.startTime >= minMs).sort((a, b) => b.endTime - a.endTime)[0] || null;
  /** A window's applied charges added up: {n, rate (Σ of the per-charge rates: about the share of a position's value the
   *  window cost), perUnit (Σ USD per unit), maxRate, cadence}. */
  const chargesSum = (rows) => {
    const list = rows || []; let rate = 0, perUnit = 0, maxRate = 0;
    for (const r of list) { const x = U.num(r.positionFeeRate); rate += x; perUnit += U.num(r.chargePerUnitUsd); if (x > maxRate) maxRate = x; }
    return { n: list.length, rate, perUnit, maxRate, cadence: list.length ? U.num(list[0].cadenceMinutes) || null : null };
  };
  /** A decimal rate as a percent with the trailing zeros dropped: 0.00005 → "0.005%", 0.0025 → "0.25%", 0.02 → "2%". */
  const pctT = (x) => (+(U.num(x) * 100).toFixed(4)) + '%';
  // ---- trading fees: the REST history carries each fill's fees; the WebSocket sends none, so a live fill's are worked
  // out from the market's fee rates (marked ≈). Takers have paid 0.005% and makers nothing so far (Oct 2026) ----
  /** A tape row's fees in USD: {taker, maker, exact}. */
  const tradeFee = (t) => (t.takerFeeUsd != null
    ? { taker: U.num(t.takerFeeUsd), maker: U.num(t.makerFeeUsd), exact: true }
    : { taker: U.num(t.size) * U.num(t.price) * U.num(t.takerRate), maker: U.num(t.size) * U.num(t.price) * U.num(t.makerRate), exact: false });
  /** The last 24 hours' trading fees from the Markets rows: each market's 24h volume at the mark × its taker and its maker
   *  fee. Meridian's 24h volume counts each trade once (the REST trades of a day add up to it, checked Oct 21). */
  const fees24h = (rows) => { let taker = 0, maker = 0; for (const r of rows || []) { taker += r.volUsd * U.num(r.p.takerFee); maker += r.volUsd * U.num(r.p.makerFee); } return { taker, maker }; };
  /** A market's open interest against its cap. Meridian caps each side (maxOpenInterestUsd: the open interest of one side)
   *  while its openInterest counts both, so one side is half of it: {side, cap, share}, in USD at the mark; null without
   *  a cap. */
  const oiUse = (p, mark) => { const cap = U.num(p.maxOpenInterestUsd); if (!(cap > 0)) return null; const side = (U.num(p.openInterest) / 2) * U.num(mark); return { side, cap, share: side / cap }; };
  // live-feed rows from the REST history and from a WebSocket fill: the product's tick and lot ride along, so price and
  // size print at the app's decimals (a size at a fixed 4 dp showed a 1.19645 BTC fill as 1.1965, off the lot grid), and
  // its fee rates, for a fill the feed sends without its fees
  const restTrade = (p, r) => ({ id: r.id, t: r.createdAt, ticker: p.displayTicker, tick: p.tickSize, lot: p.lotSize, side: r.takerSide, size: r.filled, price: r.price, takerOrder: r.takerOrderId || null, makerOrder: r.makerOrderId || null,
    takerFeeUsd: r.takerFeeUsd ?? null, makerFeeUsd: r.makerFeeUsd ?? null, takerRate: p.takerFee, makerRate: p.makerFee });
  const wsTrades = (p, m) => { const d = m.data || {}; return (d.d || []).map((it) => ({ id: it.id, t: d.t || m.t, ticker: p.displayTicker, tick: p.tickSize, lot: p.lotSize, side: it.sd, size: it.sz, price: it.px, taker: it.sids && it.sids[0], maker: it.sids && it.sids[1], takerRate: p.takerFee, makerRate: p.makerFee, newAt: Date.now() })); };
  // when a minute's read last brought the products anew (into the rows A.ref keeps five minutes)
  let productsAt = 0;
  const M = (MD.markets = { ratePct, fundingGap, fundingOf, restTrade, wsTrades, lastLongGap, chargesSum, pctT, tradeFee, fees24h, oiUse });
  /** fn, called only while the tab is seen, and once on the return to it (its trades go on, its prices for a minute: A.ws) */
  M.whileSeen = (ctx, fn) => {
    let missed = false;
    const back = () => { if (!document.hidden && missed) { missed = false; fn(); } };
    document.addEventListener('visibilitychange', back); ctx.onCleanup(() => document.removeEventListener('visibilitychange', back));
    return () => { if (document.hidden) missed = true; else fn(); };
  };
  /** Every account but the wallets the site leaves out (U.EXCLUDED: neither counted nor listed); their subaccounts go into
   *  `hidden`, so that their trades and liquidations are left out too. As long as the list was never read whole (hidden.unread)
   *  nobody can tell whose they are: trades and liquidations are shown without their accounts */
  M.accounts = async (hidden, o) => { if (hidden.unread == null) hidden.unread = true; const list = await A.allSubaccounts(o); for (const sa of list) if (U.isExcluded(sa.account)) hidden.add(sa.id); if (!list.truncated) hidden.unread = false; return list.filter((sa) => !hidden.has(sa.id)); };
  /** Whether the prices are live: a dot, a word, and where they come from; show(F) after each change */
  M.liveLine = () => {
    const dot = h('span.status-dot.warn'), txt = h('span.dim.small', 'connecting'), via = h('span', 'prices via WebSocket');
    return { dot, txt, via, show(F) {
      const s = A.ws.status, open = s === 'open', early = Date.now() - F.mounted < 10000;   // (the word "closed" would be read as the market's)
      dot.className = 'status-dot ' + (open ? 'ok' : early || s === 'connecting' ? 'warn' : 'bad');
      txt.textContent = open ? 'live' : early ? 'connecting' : 'prices at ' + U.fmtTime(F.pricesAt);
      via.textContent = open ? 'prices via WebSocket' : 'prices over REST';
      txt.title = open ? '' : 'No live connection (some networks block it): the prices are read once a minute';
    } };
  };
  // funding cells: the app's format (4 dp, a minus but no plus), greyed "Paused" on an mPerp market inside a closure
  const pct4 = (x) => U.fmtPct(x, { dp: 4 });
  const rateEl = (x, title) => (x == null ? h('span.dim', { title: 'projected rate not available yet' }, '—') : h('span', { class: x < 0 ? 'neg' : '', title: title || null }, pct4(x)));   // (coloured only where it is the exception: shorts pay)
  Object.assign(M, { pct4, rateEl });
  /**
   * The markets behind a page and their figures, kept current while it is open. of(ref): which markets the page is about,
   * every open one unless given; needs: the fields of a market it shows (A.ref). It has every open market's price, and of its
   * own the projected funding and the closures of the next 7 days; once started (F.start) their live ticks too, and a new read
   * of all that once a minute. Rejects without the products or the prices: they are the page. The page puts in what it has
   * besides: subs and hidden (M.accounts), caps (A.marketCaps), fees (A.projectedPositionFee).
   */
  M.feed = async (ctx, { needs, of = (ref) => ref.active }) => {
    const [ref] = await Promise.all([A.ref({ signal: ctx.signal, needs }), U.clockSoon]), list = of(ref), own = list.map((p) => p.id);
    const F = { ref, list, live: {}, gaps: [], gapsBy: {}, gapsErr: null, fees: {}, caps: null, subs: null, hidden: new Set(), seen: new Map(), mounted: Date.now(), pricesAt: Date.now() };
    // (by the hour: one address an hour. gapsErr: never read yet, the minute's refresh tries again)
    const readGaps = async () => { const t = Math.floor(U.now() / U.HOUR) * U.HOUR; F.gaps = await A.gaps(own, t, t + 7 * U.DAY, ctx); F.gapsBy = U.groupBy(F.gaps, (g) => g.productId); F.gapsErr = null; };
    [F.prices, F.projected] = await Promise.all([A.marketPrices(ref.active.map((p) => p.id), ctx), A.projectedFunding(own, ctx).catch(() => ({})), readGaps().catch((e) => { F.gapsErr = e; })]);
    const { live, prices, projected } = F, liveAt = {}; F.mounted = F.pricesAt = Date.now();   // live: ticker → its last Ticker message's data
    // The stream brings the prices and the volumes. Open interest, the last funding charge and the volume of a market the
    // stream has not named come with the products, the projected rates by themselves, both once a minute: from when they are
    // (at), and since when a read of them has been due (it failed, or has no answer yet)
    const read = F.read = { products: { at: Math.max(A.readAt(A.PRODUCTS), productsAt) || F.mounted, due: 0 }, projected: { at: Object.keys(projected).length ? F.mounted : 0, due: 0 } };
    /** An amber "… as of 12:34" while a read has been due for over 20 s, else null. parts: [what it brings, the read] */
    F.asOf = (...parts) => {
      const old = parts.filter(([, r]) => r.at && r.due && Date.now() - r.due > 20000), by = {}; for (const [what, r] of old) (by[U.fmtHM(r.at)] = by[U.fmtHM(r.at)] || []).push(what);
      return !old.length ? null : h('span', { style: { color: 'var(--amber)' }, title: 'Read once a minute, and the reads since then have failed' }, Object.entries(by).map(([t, what]) => (what.join(' and ') + ' as of ' + t).trim()).join(' · '));
    };
    F.mark = (p) => { const l = live[p.ticker]; if (l && U.num(l.markPx)) return U.num(l.markPx); const px = prices[p.id]; return px ? U.num(px.oraclePrice) : 0; };
    /** What it stood at 24 hours ago (0: not known) */
    F.was = (p) => U.num((live[p.ticker] || {}).markPx24h || (prices[p.id] || {}).price24hAgo);
    /** The closure a market is in, else its next one, or null */
    F.gapOf = (p) => (F.gapsBy[p.id] || []).filter((g) => g.endTime > U.now()).sort((a, b) => a.startTime - b.startTime)[0] || null;
    F.closureNote = (p) => {
      const g = F.gapOf(p), t = U.now(); if (!g) return null;   // (a page redraws on every tick, so the countdown reads the clock, not the mount time)
      if (g.startTime <= t) return h('span.closure', 'closed · reopens in ' + U.fmtCountdown(g.endTime - t));
      return h('span.closure', { style: { color: 'var(--text-3)' } }, 'closes in ' + U.fmtCountdown(g.startTime - t));
    };
    /** A closed market's next position fee, as the app shows it (F.fees: A.projectedPositionFee) */
    F.nextFee = (p) => { const x = F.fees[p.id]; return x ? `${pct4(U.num(x.positionFeeRate) * 100)} / ${x.cadenceMinutes}m at ${U.fmtHM(x.scheduledAt)}` : null; };
    const pausedEl = (f, p) => h('span.dim', { title: `Funding is paused while this mPerp market is closed (until ${U.fmtWhen(f.until)}): no funding is charged in the window, a position fee is charged instead${F.nextFee(p) ? ' (next: ' + F.nextFee(p) + ')' : ''} · last charge ${pct4(f.lastPct)}` }, 'Paused');
    F.projEl = (f, p) => (f.paused ? pausedEl(f, p) : rateEl(f.projPct, 'last hourly charge ' + pct4(f.lastPct)));
    // in a closure Meridian projects no funding (its projected rate is 0, the app's 1y figure paused): the last hourly
    // charge before the closure, annualized, says what the market was costing and will likely cost again once it reopens
    F.lastAprEl = (f, p) => h('span', { title: `Funding is paused while this mPerp market is closed (until ${U.fmtWhen(f.until)}): Meridian projects none in the window, so its app's 1y figure is paused. This is the last hourly charge before the closure (${pct4(f.lastPct)}) × 24 × 365${F.nextFee(p) ? '; meanwhile a position fee is charged (next: ' + F.nextFee(p) + ')' : ''}` },
      h('span.dim', { class: f.lastAprPct < 0 ? 'neg' : '' }, pct4(f.lastAprPct)), h('span.xs.dim', ' last'));
    /** One market's figures now */
    F.row = (p) => {
      const l = live[p.ticker] || {}, px = prices[p.id] || {}, m = F.mark(p), p24 = F.was(p);
      const bid = U.num(l.bidPx || px.bestBidPrice), ask = U.num(l.askPx || px.bestAskPrice);
      // the quantity at the best bid and ask comes with the live feed only (REST sends the prices alone)
      const bidAmt = l.bidPx ? U.num(l.bidAmt) : 0, askAmt = l.askPx ? U.num(l.askAmt) : 0;
      // one source per field, shared by every figure of a page: REST open interest matched the open positions while the
      // WebSocket oi lagged for minutes; volume takes the live figure when there is one
      const oiN = U.num(p.openInterest), volN = U.num(l.vol24h || p.volume24h);
      // the clock, not the mount time: a closure that starts while the page is open pauses funding on the next render
      const f = fundingOf(p, { projected, live: l, gaps: F.gaps, t: U.now() });
      return { p, cat: AN.marketCategory(p), size: AN.marketSize(p, F.caps, m, p24), m, chg: p24 ? ((m - p24) / p24) * 100 : null, bid, ask, bidAmt, askAmt, spread: bid && ask ? ((ask - bid) / ((ask + bid) / 2)) * 100 : null, oiUsd: oiN * m, volUsd: volN * m, volRest: !l.vol24h, f };
    };
    /** Markets ([{ p, mark }]) in the Markets table's order: by category, as Hyperliquid groups them, then the largest asset
     *  outside Meridian first (AN.marketSize; Meridian's 24h volume for one without a size) */
    F.sort = (rows) => {
      const catIx = (p) => AN.MARKET_CATS.findIndex(([k]) => k === AN.marketCategory(p));
      const sz = (x) => { const z = AN.marketSize(x.p, F.caps, x.mark, F.was(x.p)); return z ? z.order || z.usd : 0; };
      return rows.sort((a, b) => catIx(a.p) - catIx(b.p) || sz(b) - sz(a) || U.num(b.p.volume24h) * b.mark - U.num(a.p.volume24h) * a.mark);
    };
    // a market without a tick for a minute (that connection blocked or dropped, or no market of this page) is priced over
    // REST; its last tick goes, so that F.mark and F.row take the newer figures
    const pricesWithoutTicks = async () => {
      if (A.ws.status === 'open') await U.sleep(2000, ctx.signal);   // (a tab shown again has its ticks back within that)
      const quiet = (p) => !(U.since(liveAt[p.ticker]) < 60000), late = ref.active.filter(quiet); if (!late.length) return false;
      Object.assign(prices, await A.marketPrices(late.map((p) => p.id), ctx));
      F.pricesAt = Date.now(); for (const p of late) if (quiet(p)) delete live[p.ticker];
      return true;
    };
    /** From now on: on.tick(anew) after every price that comes (anew: the market's first in 5 seconds), on.status() when the connection changes. And once a minute (not
     *  while the tab is hidden: U.every) the products (last funding charge, cumulative funding, open interest, REST volume), the
     *  projected rates and the closures, which change on the exchange every hour or faster: on.rest() after the first two,
     *  on.gaps() after the third, on.last() at the end */
    F.start = (on) => {
      for (const p of list) ctx.onCleanup(A.ws.subscribe('Ticker', p.ticker, (m) => { const anew = !(U.since(liveAt[p.ticker]) < 5000); live[p.ticker] = m.data; liveAt[p.ticker] = Date.now(); on.tick(anew); }));
      ctx.onCleanup(A.ws.onStatus(on.status));
      const part = async (r, get) => { r.due = r.due || Date.now(); try { await get(); r.at = Date.now(); r.due = 0; } catch (_) {} };   // (one that fails keeps its figures, which say of when they are: F.asOf)
      ctx.onCleanup(U.every(60000, async () => {
        pricesWithoutTicks().then((some) => { if (some) { on.tick(); on.status(); } }, () => {});
        await Promise.all([part(read.products, async () => {
          const r = await A.get(A.PRODUCTS, { signal: ctx.signal, want: (b) => Array.isArray(b.data) });   // no ttl: A.ref's 5-minute cache would hand back the same objects
          for (const p of r.data) if (ref.byId[p.id]) Object.assign(ref.byId[p.id], p);   // ref.active and ref.byId hold the same objects
          productsAt = Date.now();
        }), part(read.projected, async () => { Object.assign(projected, await A.projectedFunding(own, ctx)); })]);
        if (ctx.signal.aborted) return;
        on.rest();
        if (F.hidden.unread) F.subs = await M.accounts(F.hidden, { signal: ctx.signal, ttl: 300000 }).catch(() => F.subs);   // (until then no trade and no liquidation says whose it is)
        try { await readGaps(); on.gaps(); } catch (_) {}
        if (!ctx.signal.aborted) on.last();
      }));
    };
    return F;
  };

  // ---- live trades ----
  // a fill's fees, on its notional: the REST history's own figures, a live fill's worked out from the fee rates (≈)
  const feeUsd = (x) => (x > 0 && x < 0.01 ? '$' + x.toPrecision(2) : U.fmtUsd(x, { dp: x > 0 && x < 1 ? 4 : 2 }));
  const feeTitle = (t) => {
    const f = tradeFee(t), n = U.num(t.size) * U.num(t.price), ap = f.exact ? '' : '≈';
    return `Notional ${U.fmtUsd(n)} · taker fee ${ap}${feeUsd(f.taker)}${n ? ' (' + pctT(f.taker / n) + ')' : ''} · maker fee ${f.maker ? ap + feeUsd(f.maker) : 'none'}` + (f.exact ? '' : ' · worked out from the market\'s fee rates: the live feed sends a fill without its fees');
  };
  /**
   * The latest trades of the feed's markets in `body` (a div.feed.tape.pause-hover), the newest first, and every new one as it
   * comes. WebSocket fills carry both subaccount ids; the REST history only carries order ids, so those rows are resolved to
   * their taker / maker through the public order endpoint in the background (cached, a few at a time). note: where it says that
   * there is no live connection; rows: how many it shows, of one market (else what the box holds, more as it is scrolled).
   * Who traded when goes into F.seen, for the maps
   */
  M.tape = (ctx, F, body, { note, rows = 0 }) => {
    let trades = [];
    const { list, hidden, seen } = F, SHOW = rows || 60;
    const saw = (t) => { for (const sid of [t.taker, t.maker]) if (sid && !(seen.get(sid) >= t.t)) seen.set(sid, t.t); };
    const openAccount = async (t, which) => {
      let sid = t[which];
      if (!sid && t[which + 'Order']) { try { sid = (await A.order(t[which + 'Order'], ctx)).subaccountId; t[which] = sid; } catch (_) {} }
      if (sid && hidden.has(sid)) sid = null;   // a left-out wallet's (U.EXCLUDED)
      if (sid) MD.router.navigate('/account', { address: '', sub: sid }); else U.toast('Account not available for this trade');
    };
    const tradeRow = (t) => {
      const link = (which, label) => { const sid = t[which]; return !hidden.unread && (sid || t[which + 'Order']) ? h('a', { href: sid ? U.accountUrl('', sid) : '#', title: sid || 'resolving…', onclick: (e) => { e.preventDefault(); e.stopPropagation(); openAccount(t, which); } }, label) : h('span.dim', label); };
      const clickable = !hidden.unread && !!(t.taker || t.takerOrder);
      const row = h('div.it', { class: (U.justIn(t) ? 'flash ' : '') + (clickable ? 'click' : ''), title: clickable ? 'Open the account that took this trade' : undefined, dataset: { focusKey: 'trade:' + t.id } },
        h('span.t', U.fmtFeedTime(t.t)), rows ? null : h('span.m', t.ticker), U.sideEl(t.side), h('span.num', U.fmtQty(t.size, t.lot) + ' @ ' + U.fmtPrice(t.price, t.tick)), h('span.num.dim', { title: feeTitle(t) }, U.fmtUsd(U.num(t.size) * U.num(t.price))),
        h('span.xs.tm', link('taker', 'taker'), h('span.dim', ' · '), link('maker', 'maker')));   // .tm: left out on a phone (css)
      return clickable ? UI.opens(row, () => openAccount(t, 'taker')) : row;
    };
    // a trade shows once both its accounts are known: a left-out wallet's (U.EXCLUDED) showed until its orders were read
    const known = (t) => (t.taker || !t.takerOrder) && (t.maker || !t.makerOrder);
    const shownTrades = () => trades.filter((t) => known(t) && !hidden.has(t.taker) && !hidden.has(t.maker)).slice(0, SHOW);
    let seedErr = null;   // no market's trades could be read
    const renderTrades = () => { const v = shownTrades(); U.replaceLive(body, v.length ? v.map(tradeRow) : trades.length ? UI.loading('Reading the latest trades…') : seedErr ? UI.error(seedErr, () => seedTrades(), 'The trades could not be read: ') : UI.empty('No trades yet')); };
    const renderTradesSoon = U.throttle(M.whileSeen(ctx, renderTrades), 400);   // (a burst of fills redrew the list for each)
    // each row costs two order reads, half of all the Dashboard asks for: only what the list's box shows, more as it is scrolled
    const wanted = () => { if (rows) return rows; const row = body.querySelector('.it'), H = row ? row.offsetHeight : 0; return H ? Math.min(SHOW, Math.ceil((body.scrollTop + body.clientHeight) / H) + 5) : 5; };
    if (!rows) body.addEventListener('scroll', U.throttle(() => resolveVisible(), 200), { passive: true });
    let resolving = false;
    const resolveVisible = async () => {
      if (resolving) return; resolving = true;
      try {
        // the newest first, until the list's box is full
        const asked = new Set(), next = () => (ctx.signal.aborted || shownTrades().length >= wanted() ? null : trades.find((t) => !known(t) && !asked.has(t)));
        await Promise.all(Array.from({ length: 4 }, async () => {
          for (let t; (t = next());) {
            asked.add(t);
            await Promise.all(['taker', 'maker'].map(async (which) => {
              if (t[which] || !t[which + 'Order']) return;
              try { t[which] = (await A.order(t[which + 'Order'], ctx)).subaccountId || null; if (!t[which]) t[which + 'Order'] = null; } catch (e) { if (e.name !== 'AbortError') t[which + 'Order'] = null; }
            }));
            saw(t);
            if (!ctx.signal.aborted) renderTradesSoon();
          }
        }));
      } finally { resolving = false; }
    };
    // SHOW rows per market: one market can fill at most SHOW rows, so the newest SHOW of the merged list are exactly the
    // newest SHOW trades (with fewer per market a busy market's older trades went missing). Merged by id with what the
    // socket delivered while the reads were out (they replaced it), and read again after a reconnect: the socket sends
    // no trades from the outage
    const seedTrades = async () => {
      let bad = 0, last = null; const seed = (await Promise.all(list.map((p) => A.trades(p.id, 60, ctx).then((x) => x.map((r) => restTrade(p, r))).catch((e) => { bad++; last = e; return []; })))).flat();
      if (ctx.signal.aborted) return;
      seedErr = bad && bad === list.length ? last : null;
      if (A.ws.status !== 'closed') note.textContent = ''; else if (!seedErr) note.textContent = ' · no live connection: read once a minute, last at ' + U.fmtTime(Date.now());   // (when a read last came, not when it was last tried)
      const ids = new Set(seed.map((t) => t.id));
      trades = U.sortBy(seed.concat(trades.filter((t) => !ids.has(t.id))), (t) => t.t, true).slice(0, 200);
      renderTrades();
      resolveVisible();
    };
    seedTrades(); ctx.onCleanup(U.every(60000, () => { if (A.ws.status !== 'open' || seedErr) seedTrades(); }));
    for (const p of list) ctx.onCleanup(A.ws.subscribe('TradeFill', p.ticker, (m) => {
      for (const t of wsTrades(p, m)) { trades.unshift(t); saw(t); }   // one at a time, as before: the last fill of a batch ends on top
      trades = trades.slice(0, 200); renderTradesSoon();
    }));
    let wsDown = false;   // (asked for above, so "closed" is a real one; a stream that opens only after a refusal missed as much as one that dropped)
    ctx.onCleanup(A.ws.onStatus((st) => { if (st === 'closed') wsDown = true; if (st === 'open') { note.textContent = ''; if (wsDown) { wsDown = false; seedTrades(); } } }));
  };

  // ---- liquidations ----
  // the API's cause (LiquidationCause) in plain words: what took the pool's equity below its maintenance margin
  const CAUSES = {
    MarkChanged: ['Price move', 'A mark price change took the margin pool\'s equity below its maintenance margin; in a cross pool the price that moved can be another market\'s. A liquidation closes every position in that pool.'],
    Funding: ['Funding', 'A funding payment took the pool\'s equity below the maintenance margin.'],
    PositionFee: ['Position fee', 'An mPerp position fee took the pool\'s equity below the maintenance margin; it can happen while the market is closed and the price is frozen.'],
  };
  const causeEl = (r) => {
    const c = CAUSES[r.cause]; if (!c) return UI.chip(r.cause || '—', 'red');
    const charge = r.cause === 'Funding' && U.num(r.fundingChargeUsd) ? ` Funding charged: ${U.fmtUsd(r.fundingChargeUsd)}.` : '';
    return h('span', { title: c[1] + charge + ` (API cause: ${r.cause})` }, r.cause === 'MarkChanged' ? h('span.dim', c[0]) : UI.chip(c[0], 'amber'));
  };
  /** Liquidations as the exchange reports them (A.liquidations) in a table; one: of one market, which is then no column */
  M.liqTable = (rows, { ref, subs, hidden }, one) => {
    const subOf = new Map((subs || []).map((sa) => [sa.id, sa]));
    return UI.table({
      cols: [
        { key: 't', label: 'Time', render: (r) => h('span.dim', U.fmtDateTimeS(r.createdAt)) },
        { key: 'acct', label: 'Account', render: (r) => { const sa = subOf.get(r.subaccountId); return sa ? U.addrLink(sa.account, sa.id) : hidden.unread ? h('span.dim', { title: 'The list of accounts could not be read' }, '—') : h('a.addr', { href: U.accountUrl('', r.subaccountId) }, U.shortAddr(r.subaccountId, 4)); } },
        one ? null : { key: 'm', label: 'Market', render: (r) => UI.marketLink(ref.byId[r.productId] && ref.byId[r.productId].displayTicker) },
        { key: 'side', label: 'Side', render: (r) => U.sideEl(r.positionSide, true) },
        { key: 'cost', label: 'Notional', num: true, title: 'USD value of the position closed by the liquidation (size × liquidation fill price), as the exchange reports it; not the trader\'s loss', render: (r) => U.fmtUsd(r.cost) },
        { key: 'px', label: 'Liq. price', num: true, render: (r) => U.fmtPrice(r.liquidationPrice, ref.byId[r.productId] && ref.byId[r.productId].tickSize) },
        { key: 'cause', label: 'Cause', title: 'What took the margin pool below its maintenance margin: a price move, a funding payment or an mPerp position fee', render: causeEl },
      ].filter(Boolean), rows, empty: 'No liquidations recorded', phone: { title: one ? 'acct' : 'm', aside: 'cost', half: !!one },
    });
  };

  // ---------- the stop map and the liquidation map ----------
  // What both are drawn from: of every account that holds something its stops, closing orders, positions and balances
  // (AN.readExits), by subaccount { sa, r, at: when it was read }. The perps build reads them every half hour of every account
  // with an open position (data/levels.json, scripts/build-snapshot.mjs): the maps show that at once and then read those
  // accounts again. (Reading every account took a thousand requests and more than a minute, before anything was shown.)
  // Kept while the site is open. whole: when every account was last looked at, the time of the file or of a Rescan (full);
  // at: when those that hold something were last read here; mine: the same for one market's; all, n: how those readings went
  let S = null;
  const holds = (e) => e.r.positions.length > 0 || e.r.pending.length > 0;
  // the maps' range (percent each side of the mark), their smallest level (USD) and the market shown beside each: as last
  // chosen while the site is open
  const CHOSEN = { range: 10, min: 0, stop: null, liq: null };
  const FILE_EVERY = 35 * 60000, RECENT = 2 * 60000;   // a new file comes every half hour; what was read under two minutes ago is not read again on opening a map
  /** data/levels.json; null without one (a 404, on some hosts a page instead) */
  const levelsFile = async (signal) => {
    try {
      const r = await fetch('data/levels.json', { cache: 'no-cache', signal }); if (!r.ok || !/json/.test(r.headers.get('content-type') || '')) return null;
      const j = await r.json(), whole = (x) => x && x.sid && ['pending', 'positions', 'working', 'balances'].every((k) => Array.isArray(x[k]));
      return j && j.v === 1 && j.builtAt > 0 && Array.isArray(j.rows) && j.rows.every(whole) ? j : null;
    } catch (e) { if (isAbort(e)) throw e; return null; }
  };
  /** Takes the file in. What was read here since it was built stays; an account that is not in it held no position then */
  const takeFile = (f) => {
    const by = new Map(S ? Array.from(S.by).filter(([, e]) => e.at >= f.builtAt) : []), later = !!S && S.at > f.builtAt;
    for (const r of f.rows) if (!by.has(r.sid) && !U.isExcluded(r.account)) by.set(r.sid, { sa: { id: r.sid, account: r.account }, r, at: f.builtAt });
    S = { by, whole: f.builtAt, full: false, at: later ? S.at : 0, mine: S ? S.mine : {}, pools: f.pools || (S && S.pools) || null, n: later ? S.n : { failed: f.failed || 0, total: f.rows.length } };
  };
  /**
   * Both maps: their elements (stop and liq, each the body of a card), filled once start(F) has the markets. Each opens with its
   * figures across the exchange (tiles) and the map: every market on one axis, percent from its mark, a dot for the levels at
   * each distance (user 12-11: "major improvements"; a list of prices for one market at a time showed neither where the money
   * sits nor which market to look at). Beside the map, the market chosen on it: its totals near the mark and every level by
   * price. The per-market table is folded under them. only (a product): the maps of that market's page, its levels alone.
   */
  M.maps = (ctx, { only = null } = {}) => {
    const wait = () => UI.loading('Loading the levels…');
    const smSummary = h('span'), smTiles = h('div.stats.smap-tiles');
    const smCtl = h('div.lmap-ctl');        // the map's range and smallest size
    const smMap = h('div.lmap', wait()), smLegend = h('div.lmap-legend');
    const smSel = h('div.smap-sel');        // the market the levels beside the map are of
    const smBands = h('div.smap-bands');    // stops that sell below and buy above the mark, within 1, 2 and 5%
    const smLadder = h('div.smap'), smSide = h('div.lmap-side', smSel, smBands, smLadder), smTable = h('div');
    // the liquidation map (user 10-19: liquidations "a whole own field"): the liquidation prices, apart from the stops, with
    // the liquidator's pool for each market and the jump that would drain it
    const lmSummary = h('span'), lmTiles = h('div.stats.smap-tiles');
    const lmCtl = h('div.lmap-ctl'), lmMap = h('div.lmap', wait()), lmLegend = h('div.lmap-legend'), lmSel = h('div.smap-sel');
    const lmBands = h('div.smap-bands.lm-bands');   // longs liquidated below and shorts above the mark, within 1, 2 and 5%
    const lmPool = h('div.smap-bands.lm-pool');      // the liquidator's pool for the market and the jump that drains it
    const lmLadder = h('div.smap.lm'), lmSide = h('div.lmap-side', lmSel, lmBands, lmPool, lmLadder), lmTable = h('div');
    const BANDS = [1, 2, 5];   // percent from the mark
    // how far a reading is, in both cards beside what is shown meanwhile; what came of a Rescan is said too
    const busyEls = [h('span.scan-now'), h('span.scan-now')]; let counts = [];
    const againBtn = (line) => h('button.btn.sm', { type: 'button', disabled: true, title: only ? 'Reads the accounts with a position or a stop in this market again' : 'Reads every account, about a minute: also positions opened since that list was made, and the entry stops of accounts without a position', onclick: () => (only ? mine() : load(true)).then(() => { if (!ctx.signal.aborted) UI.say(line.textContent); }) }, U.icon('refresh'), only ? 'Read again' : 'Rescan');
    const smAgain = againBtn(smSummary), lmAgain = againBtn(lmSummary);
    const progress = (what) => { smAgain.disabled = lmAgain.disabled = !!what; counts = busyEls.map((el) => { const n = h('span'); U.replace(el, what ? h('span.loading', S ? ' · ' : null, h('span.spinner'), what, n) : null); return n; }); };
    const body = (summary, busy, btn, tiles, ctl, map, legend, side, table, note) => h('div.smap-body.first', { class: only ? 'one' : null }, h('div.card-head', h('span.dim.small', summary, busy), h('span.grow'), btn), only ? null : tiles,
      h('div.smap-wrap', h('div.lmap-main', ctl, map, legend), side), only ? null : UI.fold('Every market in numbers', note, () => table, { card: false }));
    const smBody = body(smSummary, busyEls[0], smAgain, smTiles, smCtl, smMap, smLegend, smSide, smTable, 'orders by type, stops within 2% of the mark, the nearest stop-loss');
    const lmBody = body(lmSummary, busyEls[1], lmAgain, lmTiles, lmCtl, lmMap, lmLegend, lmSide, lmTable, 'positions, the nearest liquidations, the liquidator\'s pools');

    // ---- the reading ----
    let F = null, busy = false, drawn = false, tried = 0, onDraw = () => {};   // tried: when the last reading ended, also one that failed
    let L = [];   // every level of what is known (AN.accountLevels: TP / SL / entry stops and liquidation prices, with what each does to the market: its flow)
    const draw = () => {
      L = Array.from(S.by.values()).flatMap((e) => (U.isExcluded(e.sa.account) ? [] : AN.accountLevels(e.sa, e.r, { ref: F.ref, mark: F.mark }))); drawn = true;
      renderStopMap(); renderLiqMap(); onDraw();   // each falls back to its first market when the one shown has gone
    };
    /** Reads these accounts, four at a time. Every account's open positions, not only those a snapshot saw holding some; its
     *  other orders only where there is one. Of one that could not be read whole, what was known stays, and it is counted */
    const readAll = async (accounts, by, what) => {
      let ok = 0, failed = 0, done = 0, down = 0; progress(what);
      const tick = () => { done++; if (done % 10 === 0 || done === accounts.length) for (const n of counts) n.textContent = ' ' + done + ' of ' + accounts.length; };
      const one = async (sa) => {
        if (down >= 5) { failed++; return; }   // five accounts in a row unread: the exchange does not answer, so the rest is not asked (the next reading tries again)
        const at = U.now(), r = await AN.readExits(sa.id, { signal: ctx.signal }), was = by.get(sa.id); down = r.ok ? 0 : down + 1;
        if (r.ok) ok++; else failed++;
        if (r.ok || !was || !holds(was)) by.set(sa.id, { sa: { id: sa.id, account: sa.account }, r, at });
      };
      await U.pLimit(accounts.map((sa) => () => one(sa).finally(tick)), 4);
      if (ctx.signal.aborted) throw new DOMException('Aborted', 'AbortError');
      return { ok, failed, gone: down >= 5 };
    };
    // the liquidator's margin pools, by currency: what it can lose on the positions it takes over (unread: as they were)
    const readPools = async () => { const lb = await A.balances(AN.LIQUIDATOR_SID, { signal: ctx.signal }).catch((e) => { if (isAbort(e)) throw e; return null; }); if (lb) S.pools = Object.fromEntries(lb.map((b) => [String(b.tokenAddress).toLowerCase(), U.num(b.amount)])); };
    // a fresh list of the accounts (F.subs), so that those opened after the page loaded are in it; the last good one stands in
    // when the read fails, and with none at all the reading fails
    const accountList = async () => { try { F.subs = await M.accounts(F.hidden, { signal: ctx.signal, ttl: 60000 }); } catch (e) { if (isAbort(e) || !F.subs) throw e; } return F.subs; };
    const snapshot = async () => { const LB = MD.router.pages.leaderboard; if (LB) await LB.loadRemote(false, true); const c = LB && LB.cache(true); return { at: (c && c.builtAt) || 0, row: new Map(((c && c.rows) || []).map((r) => [r.sid, r])) }; };
    /** The accounts that held a position in the leaderboard's snapshot, without a file that says so */
    const holders = async (snap, list, by) => {
      const r = await readAll(list, by, 'Reading the accounts with an open position…');
      if (r.ok) { S = { by, whole: snap.at, full: false, at: U.now(), mine: {}, pools: null, n: { failed: r.failed, total: list.length } }; await readPools(); draw(); }
      return r;
    };
    /** Every account: those that held a position in the last snapshot first, shown before the others are read */
    const everyone = async () => {
      const t0 = U.now(), snap = await snapshot(), list = await accountList(), was = (sa) => snap.row.get(sa.id) || {};
      const ask = list.filter((sa) => !was(sa).inactive);   // (empty, without a position or any trade in the last snapshot: nothing to find)
      const [first, rest] = S ? [[], ask] : [ask.filter((sa) => was(sa).openCount > 0), ask.filter((sa) => !(was(sa).openCount > 0))], by = S ? S.by : new Map();
      const a = first.length ? await holders(snap, first, by) : { ok: 0, failed: 0 }, b = a.gone ? { ok: 0, failed: rest.length } : await readAll(rest, by, first.length ? 'Reading the others…' : 'Reading every account…');
      const ok = a.ok + b.ok, failed = a.failed + b.failed, n = { ok, failed, total: list.length, skipped: list.length - ask.length };
      S = Object.assign(S || { mine: {}, pools: null }, { by, full: true, at: U.now(), n, all: n, whole: failed > ask.length / 10 ? (S ? S.whole : 0) : t0 });   // (one that mostly failed is done again: no list of who holds what)
      S.all.at = S.at; await readPools(); draw();
    };
    /** Those that hold something (in this market, on its page) again, with those seen trading since (F.seen: M.tape), which may
     *  hold something now */
    const inMarket = (e) => [e.r.positions, e.r.pending].some((l) => l.some((x) => x.productId === only.id));
    const theSame = async () => {
      const list = Array.from(S.by.values()).filter((e) => holds(e) && (!only || inMarket(e))).map((e) => e.sa), had = new Set(list.map((sa) => sa.id));
      const since = Array.from(F.seen).filter(([sid, t]) => !had.has(sid) && !F.hidden.has(sid) && t > (S.by.get(sid) || { at: S.whole }).at).map(([sid]) => sid);
      if (since.length) {
        const known = () => new Map((F.subs || []).map((sa) => [sa.id, sa])); let of = known();
        if (since.some((sid) => !of.has(sid))) { await accountList().catch((e) => { if (isAbort(e)) throw e; }); of = known(); }
        for (const sid of since) if (of.has(sid)) list.push(of.get(sid));
      }
      const r = await readAll(list, S.by, S.at ? 'reading them again…' : 'reading them now…');
      S.n = { failed: r.failed, total: list.length }; if (r.ok || !list.length) { if (only) S.mine[only.id] = U.now(); else S.at = U.now(); }
      await readPools(); draw();
    };
    // one reading at a time; one that fails leaves what is shown, and says so
    const run = async (f) => {
      if (busy || !F) return; busy = true; let failure = null;
      try { await f(); } catch (e) {
        if (isAbort(e)) return;
        failure = e.message; if (!S) for (const el of [smMap, lmMap]) U.replace(el, UI.error(e, () => (only ? mine() : load(true)), 'The accounts could not be scanned: '));
      } finally { busy = false; tried = U.now(); progress(null); if (failure) for (const el of busyEls) U.replace(el, h('span.neg', S ? ' · ' : null, 'scan failed: ' + failure)); }
    };
    /** Brings both up to date: the file, when a newer one may be there, then the accounts in it again; every account when asked
     *  (all), and without a file from the last two hours. A market's page takes the file alone: mine() reads its accounts */
    const load = (all) => run(async () => {
      if (!all && !(S && U.now() - S.whole < FILE_EVERY)) { const f = await levelsFile(ctx.signal); if (f && !(S && S.whole >= f.builtAt)) { takeFile(f); drawn = false; } }
      if (S && !drawn) draw();
      if (only) { if (!S) for (const el of [smMap, lmMap]) U.replace(el, h('div.empty', h('div', { style: { marginBottom: '10px' } }, 'The levels the site reads every half hour could not be loaded.'), h('button.btn.sm', { type: 'button', onclick: () => mine() }, U.icon('refresh'), 'Read them from the exchange'))); onDraw(); return; }
      await (all || !S || U.now() - S.whole > UI.STALE_MS ? everyone() : theSame());
    });
    const mine = () => run(async () => {
      if (S) return theSame();
      const snap = await snapshot(), list = (await accountList()).filter((sa) => (snap.row.get(sa.id) || {}).openCount > 0); const r = await holders(snap, list, new Map());
      if (!r.ok) throw new Error(list.length ? `${r.failed} of ${list.length} accounts could not be read` : 'which accounts hold a position is not known just now');
    });
    // the accounts that could not be read whole: before, their missing levels looked like none
    const unread = () => (S.n.failed ? h('span', { style: { color: 'var(--amber)' }, title: 'A read of their orders, positions or balances failed, or they have more orders than the site\'s own file takes: their levels are from the reading before, or missing. The next reading tries them again.' }, `${S.n.failed} account${S.n.failed === 1 ? '' : 's'} could not be read · `) : null);
    /** Whose levels are shown and of when */
    const whose = () => {
      const at = only ? Math.max(S.at, S.mine[only.id] || 0) : S.at, a = S.all;
      if (S.full && a && a.at === at) return `${a.ok} of ${a.total} accounts checked${a.skipped ? ` (${a.skipped} skipped: empty and never traded in the last snapshot)` : ''} · at ${U.fmtTime(at)}`;
      const again = at > S.whole ? `, read again at ${U.fmtTime(at)}` : null;
      return h('span', { title: 'Every half hour the site reads which accounts hold a position, and their orders. ' + (only ? '"Read again" asks the exchange for those in this market now.' : 'While a map is open and on the screen those are read again every two minutes, with every account seen trading since.') + ' Not in it: a position opened by another account since, and the entry stops of accounts without a position' + (only ? '.' : ' (Rescan finds both).') },
        S.full ? 'every account checked at ' : 'accounts with an open position at ', U.fmtHM(S.whole), again || [' (', U.agoEl(S.whole), ')', UI.staleNote(S.whole, 'the levels were read ' + U.fmtDateTime(S.whole))]);
    };
    const usdC = (x) => U.fmtUsd(x, { compact: true });
    const many = (n, what) => `${n} ${what}${n === 1 ? '' : 's'}`, accountsOf = (levels) => many(new Set(levels.map((l) => l.sid)).size, 'account');
    const nearest = (list, m) => list.reduce((a, l) => (!a || Math.abs(l.price - m) < Math.abs(a.price - m) ? l : a), null);
    const NB = String.fromCharCode(160);   // a no-break space: an arrow stays with its figure
    // a ladder's rows: the levels within WIN% of the mark, grouped by price (binned to 0.25% of the mark over 40 prices)
    // and by what keyOf returns; the rest are counted above and below
    const WIN = 20;
    const ladderRows = (levels, m, keyOf) => {
      const dense = new Set(levels.filter((l) => m > 0 && Math.abs(l.price - m) <= m * WIN / 100).map((l) => l.price)).size > 40;
      const bin = dense && m > 0 ? m * 0.0025 : 0;
      const level = (pr) => (bin ? Math.round(pr / bin) * bin : pr);
      const rows = {};
      for (const l of levels) {
        const k = level(l.price) + '|' + keyOf(l);
        const r = rows[k] || (rows[k] = { price: level(l.price), kind: l.kind, flow: l.flow, side: l.posSide, usd: 0, items: [] });
        r.usd += l.usd; r.items.push(l);
      }
      // (levels under the smallest size chosen on the map are counted, not listed)
      const every = Object.values(rows).sort((a, b) => b.price - a.price), all = every.filter((r) => r.usd >= mapMin);
      const far = (r, up) => (m > 0 ? (up ? r.price > m * (1 + WIN / 100) : r.price < m * (1 - WIN / 100)) : false);
      return { bin, list: all.filter((r) => !far(r, true) && !far(r, false)), farUp: all.filter((r) => far(r, true)), farDown: all.filter((r) => far(r, false)), small: every.length - all.length };
    };
    const farNote = (l, up) => (l.length ? h('div.xs.dim.center', { style: { padding: '6px' } }, `${l.length} more level${l.length === 1 ? '' : 's'} over ${WIN}% ${up ? 'above' : 'below'} the mark (${usdC(U.sum(l, (r) => r.usd))})`) : null);
    const ladderBody = (hdr, lad, m, cur, rowEl) => [hdr, farNote(lad.farUp, true), lad.list.filter((r) => r.price > m).map(rowEl),
      h('div.mid', h('span.bold', 'mark ' + U.fmtPrice(m, cur.p.tickSize)), h('span.dim.xs', '  ' + cur.p.displayTicker)),
      lad.list.filter((r) => r.price <= m).map(rowEl), farNote(lad.farDown, false),
      lad.small ? h('div.xs.dim.center', { style: { padding: '6px' } }, `${lad.small} level${lad.small === 1 ? '' : 's'} under ${usdC(mapMin)} not listed`) : null,
      lad.bin ? h('div.xs.dim.center', { style: { padding: '6px' } }, 'levels binned to 0.25% of mark') : null];
    const nearCell = (l, r) => (l ? h('span', U.fmtPrice(l.price, r.p.tickSize), h('span.xs.dim', ' ' + U.fmtPct(((l.price - r.mark) / r.mark) * 100, { sign: true, dp: 1 }))) : h('span.dim', '—'));
    // (a level's accounts are listed when it is opened: forty strangers with 2,000 stops each were 400,000 elements nobody saw)
    const toggleDetail = (detail, lines) => (e) => { const open = detail.style.display === 'none'; if (open && !detail.firstChild) U.append(detail, lines()); detail.style.display = open ? '' : 'none'; if (e && e.currentTarget && e.currentTarget.setAttribute) e.currentTarget.setAttribute('aria-expanded', String(open)); };   // (its state announced)

    // ---- the map both cards open with: every market on one axis, percent from its mark; a dot for the levels at each
    // distance, its size their dollars (AN.levelDots), the largest on the map 26 px across. A market's name shows its
    // levels beside the map, a dot lists its accounts under its row. The range and the smallest size shown are the
    // reader's, shared by both maps. A market's page has its own track alone ----
    const RANGES = [5, 10, 20, 50], SIZES = [[0, 'All'], [100, '$100+'], [1000, '$1K+'], [10000, '$10K+']];
    const pctS = (d) => U.fmtPct(d, { sign: true, dp: Math.abs(d) < 10 ? 1 : 0 });
    const dotPx = (usd, max) => Math.round(6 + 20 * Math.sqrt(Math.min(1, usd / max)));
    const itemId = (i) => i.sid + '|' + i.kind + '|' + i.price;   // a level across rescans (a dot's place moves with the mark)
    const sumCell = (arrow, v, cls) => h('span', { class: v ? cls : 'dim' }, arrow + NB + usdC(v));
    const legendKey = (cls, text) => h('span', h('i.ldot', { class: cls }), text);
    // the reader's choices; each card has the two controls, made once (a control redrawn under the keyboard lost its focus) and
    // showing the one choice
    let mapRange = CHOSEN.range, mapMin = CHOSEN.min, smMarket = CHOSEN.stop, lmMarket = CHOSEN.liq; const ctlSegs = [];
    ctx.onCleanup(() => Object.assign(CHOSEN, { range: mapRange, min: mapMin }, only ? null : { stop: smMarket, liq: lmMarket }));
    const mapCtl = () => {
      const pick = (set) => (v) => { set(v); for (const c of ctlSegs) { c.range.set(mapRange); c.size.set(mapMin); } if (S && F) { renderStopMap(); renderLiqMap(); } };
      const range = UI.seg(RANGES.map((r) => ({ v: r, label: '±' + r + '%', title: `The levels within ${r}% of each market's mark` })), mapRange, pick((v) => { mapRange = v; }), 'sm');
      const size = UI.seg(SIZES.map(([v, label]) => ({ v, label, title: v ? `Only levels of ${label.slice(0, -1)} or more, on the map and in the list of levels` : 'Every level, however small' })), mapMin, pick((v) => { mapMin = v; }), 'sm');
      ctlSegs.push({ range, size });
      return [h('span', h('span.dim.xs', 'Range'), range), h('span', h('span.dim.xs', 'Size'), size)];
    };
    U.append(smCtl, mapCtl()); U.append(lmCtl, mapCtl());
    /** The map's rows. o: { what ('stops' | 'liq': the track's lanes), rows [{ pid, p, map (AN.levelDots), sum (the cells
     *  of its figures), marks (more on its track) }], cols (the figures' columns: a class), head (their headers), sel (the
     *  market chosen), onSel(pid), pick (the level whose dot is open: itemId), onPick(id, pid), noun (a level, for the
     *  count beyond the range), dotTitle(row, dot), item(row) → (level) → its line in an open dot's list } */
    const mapRows = (o) => {
      const max = Math.max(1, ...o.rows.map((r) => r.map.maxUsd));
      const left = (d) => (50 + (d / mapRange) * 50).toFixed(2) + '%';
      const isOn = (x) => o.pick != null && x.items.some((i) => itemId(i) === o.pick);
      const dotEl = (r, x) => {
        const px = dotPx(x.usd, max), on = isOn(x), t = o.dotTitle(r, x), id = itemId(x.items[0]);
        return h('button.ldot', { type: 'button', class: [x.lane, x.tp ? 'tp' : '', x.guarded ? 'guarded' : '', on ? 'on' : ''].filter(Boolean).join(' '), style: { left: left(x.d), width: px + 'px', height: px + 'px' },
          title: t, 'aria-label': t, 'aria-expanded': String(on), dataset: { focusKey: 'lmap:' + o.what + ':' + id }, onclick: () => o.onPick(on ? null : id, r.pid) });
      };
      const rowEl = (r) => {
        const on = !only && r.pid === o.sel, b = r.map.beyond, open = r.map.dots.find(isOn);
        // more beyond the range: an arrow at that end of the track (its count and dollars in the tooltip; a wider range shows them)
        const off = (side, x) => (x.n ? h('span.off', { class: side, title: `${x.n} more ${o.noun}${x.n === 1 ? '' : 's'} over ${mapRange}% ${side === 'l' ? 'below' : 'above'} the mark: ${U.fmtUsd(x.usd)}` }, side === 'l' ? '‹' : '›') : null);
        return [h('div.lmap-row', { class: on ? 'sel' : null },
          only ? null : h('button.lmap-name', { type: 'button', 'aria-pressed': String(on), title: 'Show every level of ' + r.p.displayTicker, dataset: { focusKey: 'lmap:' + o.what + ':' + r.pid }, onclick: () => o.onSel(r.pid) }, r.p.displayTicker),
          h('div.lmap-track', { class: o.what }, h('i.mid'), r.marks || null, off('l', b.down), off('r', b.up),
            r.map.dots.slice().sort((a, c) => c.usd - a.usd).map((x) => dotEl(r, x))),   // the small ones last: over the big ones, within reach
          only ? null : h('div.lmap-sum', { class: o.cols }, r.sum)),
        open ? h('div.lmap-detail', h('div.hd', h('span.bold.small', o.dotTitle(r, open)), h('button.btn.sm.icon.ghost', { type: 'button', title: 'Close', 'aria-label': 'Close', onclick: () => o.onPick(null) }, U.icon('x'))), open.items.map(o.item(r))) : null];
      };
      const ticks = [-1, -0.5, 0, 0.5, 1].map((f) => h('span.tk', { style: { left: (50 + f * 50) + '%' } }, f === 0 ? 'mark' : U.fmtPct(f * mapRange, { sign: true, dp: Number.isInteger(f * mapRange) ? 0 : 1 })));
      return [h('div.lmap-row.axis', only ? null : h('span'), h('div.lmap-track.ax', ticks), only ? null : h('div.lmap-sum.hd', { class: o.cols }, o.head)), o.rows.map(rowEl)];
    };
    // a chosen market's levels come into view where they sit under the map (a phone, a narrow window); beside it they
    // already are
    const showSide = (el) => { const r = el.getBoundingClientRect(); if (r.top < 56 || r.top > window.innerHeight * 0.75) U.scrollTo(el); };
    let smPick = null, lmPick = null;   // the level whose dot is open on each map

    // ---- stop map: the orders (TP / SL / entry stops); a stop fires as a market order into the order book ----
    const KIND_WORD = { TP: 'take-profit', SL: 'stop-loss', ENTRY: 'entry stop' };
    /** A stop map order's line in a list (a level's, a dot's): the account, what the order does and what stands in its
     *  way, its size. mk: its market's entry; withPrice: the order's kind and price too (a dot can hold several). */
    const stopItem = (mk, withPrice) => {
      const { ls, fires } = mk, m = mk.mark, tick = mk.p.tickSize, lot = mk.p.lotSize;
      // the exit of the same position the price reaches before an order that cannot happen (AN.stopFires)
      const blocker = (i) => nearest(ls.filter((l) => l.pos === i.pos && l !== i && fires.get(l) > 0 && (i.price > m ? l.price > m && l.price <= i.price : l.price <= m && l.price >= i.price)), i.price);
      const note = (i) => {
        const f = fires.get(i);
        if (f > 0) return f < i.qty * 0.999 ? ' · only ' + U.fmtQty(f, lot) + ' left by then' : '';
        const b = blocker(i);
        return ' · won\'t happen: ' + (!b ? 'the position is closed by then' : b.kind === 'LIQ' ? 'liquidated first at ' + U.fmtPrice(b.price, tick) : 'closed first by its ' + (b.kind === 'TP' ? 'take-profit' : 'stop-loss') + ' at ' + U.fmtPrice(b.price, tick));
      };
      return (i) => h('div.row.small',
        h('a.addr', { href: U.accountUrl(i.account, i.sid) }, U.shortAddr(i.account)),
        withPrice ? h('span.num', U.fmtPrice(i.price, tick)) : null,
        h('span.dim', (withPrice ? KIND_WORD[i.kind] + ' · ' : '') + (i.kind === 'ENTRY' ? 'opens ' : 'closes ') + i.posSide + ' · ' + (i.mech === 'limit' ? 'reduce-only limit' : 'stop' + (i.trigger === 'last' ? ' (last px)' : '')) + (i.oco ? ' · OCO' : '') + note(i)),
        h('span.grow'), h('span.num', U.fmtQty(i.qty, lot) + ' · ' + U.fmtUsd(i.usd, { compact: true })));
    };
    const stopDotTitle = (r, x) => {
      const kinds = [...new Set(x.items.map((i) => KIND_WORD[i.kind]))];
      const what = kinds.length > 1 ? 'orders' : x.n === 1 ? kinds[0] : kinds[0] + (kinds[0].endsWith('s') ? 'es' : 's');
      return `${r.p.displayTicker} ${x.exact ? '' : '≈'}${U.fmtPrice(x.price, r.p.tickSize)} (${pctS(x.d)}) · ${x.n} ${what} · ${x.lane === 'sell' ? 'sells' : 'buys'} ${usdC(x.usd)}`;
    };
    function renderStopMap() {
      const byMarket = U.groupBy(L, (l) => l.productId);
      // each market's liquidation prices stay in its levels, unlisted here: a stop behind its position's liquidation
      // never fires (AN.stopFires); the liquidation map lists them
      const markets = F.sort(Object.keys(byMarket).filter((pid) => F.ref.byId[pid] && (!only || pid === only.id) && byMarket[pid].some((l) => l.kind !== 'LIQ')).map((pid) => {
        const ls = byMarket[pid]; const p = F.ref.byId[pid]; const m = F.mark(p);
        const fires = AN.stopFires(ls, m);   // what of each level can fire, each position once
        const orders = ls.filter((l) => l.kind !== 'LIQ'), sl = orders.filter((l) => l.kind === 'SL');
        return { pid, p, mark: m, ls, fires, orders, tp: orders.filter((l) => l.kind === 'TP'), sl, en: orders.filter((l) => l.kind === 'ENTRY'),
          accounts: new Set(orders.map((l) => l.sid)).size, near2: AN.stopPressure(ls, m, 2, fires),
          nearSl: nearest(sl.filter((l) => fires.get(l) > 0), m),   // one behind its position's liquidation never fires
          // on the map: its orders that can fire as dots, and what would sell below and buy above within the map's range
          map: AN.levelDots(ls, m, fires, { what: 'stops', range: mapRange, min: mapMin }), near: AN.stopPressure(ls, m, mapRange, fires) };
      }));
      const O = L.filter((l) => l.kind !== 'LIQ' && (!only || l.productId === only.id));
      U.replace(smSummary, unread(), `${many(O.length, 'order')} · ${accountsOf(O)} · `, whose());
      // (none: the note alone, as while the first scan runs)
      smBody.classList.toggle('first', !markets.length);
      if (!markets.length) { for (const el of [smTiles, smLegend, smSel, smBands, smLadder, smTable]) U.replace(el); U.replace(smMap, S.n.failed ? UI.error(`${S.n.failed} of ${S.n.total} accounts could not be read, and the others hold no stop orders${only ? ' in this market' : ''}`, retry) : UI.empty(only ? 'No stop orders in this market.' : 'No stop orders on the exchange right now.')); return; }
      const cur = markets.find((x) => x.pid === smMarket) || markets[0]; smMarket = cur.pid;
      if (!only) {
        // across the exchange, within the map's range: what would sell into a fall and buy into a rise (each position
        // once), and the biggest level among those stops
        let big = null;
        for (const x of markets) for (const d of x.map.dots) if (!d.tp && (d.lane === 'sell' ? d.d <= 0 : d.d > 0) && (!big || d.usd > big.d.usd)) big = { x, d };
        const sells = U.sum(markets, (x) => x.near.sells), buys = U.sum(markets, (x) => x.near.buys);
        U.replace(smTiles,
          UI.stat('Stop orders', U.fmtNum(O.length, 0), `${accountsOf(O)} · ${many(markets.length, 'market')}`),
          UI.stat('Would sell in a fall', usdC(sells), `stop-losses and sell stops up to ${mapRange}% below the marks`, sells ? 'neg' : ''),
          UI.stat('Would buy in a rise', usdC(buys), `stop-losses and buy stops up to ${mapRange}% above the marks`, buys ? 'pos' : ''),
          UI.stat('Biggest stop on the map', big ? `${big.x.p.baseTokenName} ${big.d.lane === 'sell' ? '▼' : '▲'}${NB}${usdC(big.d.usd)}` : '—',
            big ? `${big.d.lane === 'sell' ? 'sells' : 'buys'} at ${big.d.exact ? '' : '≈'}${U.fmtPrice(big.d.price, big.x.p.tickSize)} · ${pctS(big.d.d)}` : `no stop within ${mapRange}% of its mark`));
      }
      U.replace(smMap, mapRows({ what: 'stops', noun: 'order', cols: 'c2', sel: smMarket, pick: smPick,
        head: [h('span', { title: `Stop-losses and sell stops up to ${mapRange}% below the mark: what would sell into the order book as the price falls to them, each position once. Take-profits trade against the move and are not counted.` }, '▼ sells'),
          h('span', { title: `Stop-losses and buy stops up to ${mapRange}% above the mark: what would buy into the order book as the price rises to them, each position once. Take-profits trade against the move and are not counted.` }, '▲ buys')],
        rows: markets.map((x) => Object.assign(x, { sum: [sumCell('▼', x.near.sells, 'neg'), sumCell('▲', x.near.buys, 'pos')] })),
        onSel: (pid) => { smMarket = pid; renderStopMap(); showSide(smSide); }, onPick: (id, pid) => { smPick = id; if (pid) smMarket = pid; renderStopMap(); },
        dotTitle: stopDotTitle, item: (r) => stopItem(r, true) }));
      U.replace(smLegend, legendKey('sell', 'sells when the price gets there'), legendKey('buy', 'buys'), legendKey('sell tp', 'ring: a take-profit, which trades against the move'),
        h('span', 'size: the dollars at the level'), h('span', 'an order that cannot fire is only in the list, dimmed'));
      const { ls, fires } = cur, m = cur.mark, tick = cur.p.tickSize;
      if (!only) U.replace(smSel, h('span.bold', UI.marketLink(cur.p.displayTicker)), h('span.dim.small', ' · every level by price · click one for its accounts'));
      // the stops that would sell into a fall and buy into a rise near the mark, each position once
      U.replace(smBands, BANDS.map((b) => { const pr = AN.stopPressure(ls, m, b, fires); return h('div.band', { title: `Within ${b}% of the mark: ${U.fmtUsd(pr.sells)} of stops below it would sell into the order book as the price falls to them (longs' stop-losses, sell entry stops) and ${U.fmtUsd(pr.buys)} above it would buy as it rises (shorts' stop-losses, buy entry stops); a stop fires as a market order. Each position counts once, at the exit the price reaches first, as if it moves there step by step; a stop behind its position's liquidation never fires (the liquidation map lists those). Take-profits trade against the move and are not counted.` },
        h('span.k', 'within ' + b + '%'), h('span.neg', '▼' + NB + usdC(pr.sells), h('span.w', ' sells')), h('span.pos', '▲' + NB + usdC(pr.buys), h('span.w', ' buys'))); }));
      // the ladder lists every order at its full size; one its position cannot reach is dimmed, with the reason
      const lad = ladderRows(cur.orders, m, (l) => l.kind + '|' + l.flow);
      const maxUsd = Math.max(1, ...lad.list.map((r) => r.usd));
      const KINDS = { TP: ['TP', 'green'], SL: ['SL', 'red'], ENTRY: ['entry', 'blue'] };
      const item = stopItem(cur);
      const rowEl = (r) => {
        const dist = m > 0 ? ((r.price - m) / m) * 100 : null;
        const accts = new Set(r.items.map((i) => i.sid)).size;
        const dead = !r.items.some((i) => fires.get(i) > 0);
        const detail = h('div.smap-detail', { style: { display: 'none' } });
        const title = dead ? 'Won\'t happen: these positions are closed by then (a nearer exit, or their liquidation)' : r.flow === 'sell' ? 'Sells when the price gets here' : 'Buys when the price gets here';
        const el = h('div.lvl', { class: r.flow + (dead ? ' dead' : ''), title, role: 'button', tabindex: 0, 'aria-expanded': 'false', onclick: toggleDetail(detail, () => r.items.map(item)), onkeydown: (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) { e.preventDefault(); e.currentTarget.click(); } } },
          h('i', { style: { width: (r.usd / maxUsd) * 100 + '%' } }),
          h('span', (lad.bin ? '≈' : '') + U.fmtPrice(r.price, tick)),
          h('span', { class: dist == null ? '' : dist > 0 ? 'pos' : 'neg' }, dist == null ? '' : U.fmtPct(dist, { sign: true, dp: 1 })),
          h('span', UI.chip(KINDS[r.kind][0], KINDS[r.kind][1])),
          h('span', { class: r.flow === 'sell' ? 'neg' : 'pos' }, r.flow === 'sell' ? '▼ sell' : '▲ buy'),
          h('span.num', usdC(r.usd)),
          h('span.dim', accts + (accts === 1 ? ' acct' : ' accts')));
        return [el, detail];
      };
      U.replace(smLadder, ladderBody(h('div.hdr', h('span', 'Price'), h('span', 'vs mark'), h('span', 'Type'), h('span', 'Then'), h('span', 'Notional'), h('span', 'Accounts')), lad, m, cur, rowEl));
      U.replace(smTable, UI.table({
        cols: [
          { key: 'm', label: 'Market', render: (r) => UI.marketLink(r.p.displayTicker) },
          { key: 'n', label: 'TP / SL / entry', num: true, title: 'Take-profits, stop-losses and entry stops', render: (r) => h('span', h('span.pos', String(r.tp.length)), h('span.dim', ' / '), h('span.neg', String(r.sl.length)), h('span.dim', ' / '), String(r.en.length)) },
          { key: 'sells', label: '▼ Sells ≤2%', num: true, title: 'Stops within 2% below the mark that would sell into the order book in a fall, each position once', render: (r) => h('span.neg', usdC(r.near2.sells)) },
          { key: 'buys', label: '▲ Buys ≤2%', num: true, title: 'Stops within 2% above the mark that would buy into the order book in a rise, each position once', render: (r) => h('span.pos', usdC(r.near2.buys)) },
          { key: 'nsl', label: 'Nearest SL', num: true, title: 'The stop-loss closest to the mark that can fire (one behind its position\'s liquidation never does)', render: (r) => nearCell(r.nearSl, r) },
          { key: 'a', label: 'Accounts', num: true, render: (r) => String(r.accounts) },
        ], rows: markets, onRow: (r) => { smMarket = r.pid; renderStopMap(); showSide(smSide); }, rowClass: (r) => (r.pid === smMarket ? 'sel' : ''), phone: { title: 'm', aside: 'a' },
      }));
    }

    // ---- liquidation map: every open position's liquidation price, and Meridian's liquidator ----
    // A liquidated position goes to the liquidator account at its bankruptcy price, not into the order book. The
    // liquidator's pool in the market's currency pays for a jump past that price; when it cannot, Meridian force-closes
    // positions on the winning side (auto-deleveraging). The jump that would drain each pool: AN.liquidatorDrain.
    const jump = (x, up) => (x == null ? h('span.dim', (up ? '▲' : '▼') + NB + '>30%') : h(up ? 'span.pos' : 'span.neg', (up ? '▲' : '▼') + NB + x.toFixed(1) + '%'));
    /** A liquidation price's line in a list (a level's, a dot's): the account, its side, where its margin is gone and the
     *  stop-loss that closes it first, its size. mk: its market's entry; withPrice: the liquidation price too. */
    const liqItem = (mk, withPrice) => {
      const { ls, fires } = mk, m = mk.mark, tick = mk.p.tickSize, lot = mk.p.lotSize;
      const stopFirst = (i) => nearest(ls.filter((l) => l.pos === i.pos && l.kind !== 'LIQ' && fires.get(l) > 0 && (i.posSide === 'long' ? l.price <= m && l.price >= i.price : l.price > m && l.price <= i.price)), i.price);
      return (i) => {
        const f = fires.get(i), s = f >= i.qty * 0.999 ? null : stopFirst(i);
        return h('div.row.small',
          h('a.addr', { href: U.accountUrl(i.account, i.sid) }, U.shortAddr(i.account)),
          withPrice ? h('span.num', U.fmtPrice(i.price, tick)) : null,
          h('span.dim', i.posSide + (i.bk != null ? ' · margin gone at ' + U.fmtPrice(i.bk, tick) : '') + (s ? ' · its stop-loss at ' + U.fmtPrice(s.price, tick) + (f > 0 ? ' closes part of it first' : ' closes it first, unless a gap jumps past it') : '')),
          h('span.grow'), h('span.num', U.fmtQty(i.qty, lot) + ' · ' + U.fmtUsd(i.usd, { compact: true })));
      };
    };
    const liqDotTitle = (r, x) => `${r.p.displayTicker} ${x.exact ? '' : '≈'}${U.fmtPrice(x.price, r.p.tickSize)} (${pctS(x.d)}) · ${x.n} ${x.lane}${x.n === 1 ? '' : 's'} liquidated · ${usdC(x.usd)}`
      + (x.guarded ? ` · ${x.n === 1 ? 'its stop-loss closes it' : 'their stop-losses close them'} first, unless a gap jumps past` : '');
    function renderLiqMap() {
      const byMarket = U.groupBy(L, (l) => l.productId);
      const markets = F.sort(Object.keys(byMarket).filter((pid) => F.ref.byId[pid] && (!only || pid === only.id) && byMarket[pid].some((l) => l.kind === 'LIQ')).map((pid) => {
        const ls = byMarket[pid]; const p = F.ref.byId[pid]; const m = F.mark(p);
        const fires = AN.stopFires(ls, m);   // a position whose stop-loss closes it first is not liquidated as the price moves there
        const lq = ls.filter((l) => l.kind === 'LIQ');
        const reached = (side) => lq.filter((l) => l.posSide === side && fires.get(l) > 0);
        const pool = S.pools ? S.pools[String(p.quoteTokenAddress).toLowerCase()] || 0 : null;
        return { pid, p, mark: m, ls, fires, lq, longs: lq.filter((l) => l.posSide === 'long').length, shorts: lq.filter((l) => l.posSide === 'short').length,
          near5: AN.stopPressure(ls, m, 5, fires), nearLong: nearest(reached('long'), m), nearShort: nearest(reached('short'), m),
          pool, drain: pool == null ? null : AN.liquidatorDrain(lq, m, pool), shared: AN.marketCategory(p) === 'crypto',
          // on the map: its liquidation prices as dots, and what is liquidated within the map's range, each position once
          map: AN.levelDots(ls, m, fires, { what: 'liq', range: mapRange, min: mapMin }), near: AN.stopPressure(ls, m, mapRange, fires) };
      }));
      const LQ = L.filter((l) => l.kind === 'LIQ' && (!only || l.productId === only.id));
      U.replace(lmSummary, unread(), `${many(LQ.length, 'position')} with a liquidation price · ${accountsOf(LQ)} · ${S.pools ? '' : 'the liquidator\'s pools could not be read · '}`, whose());
      lmBody.classList.toggle('first', !markets.length);
      if (!markets.length) { for (const el of [lmTiles, lmLegend, lmSel, lmBands, lmPool, lmLadder, lmTable]) U.replace(el); U.replace(lmMap, S.n.failed ? UI.error(`${S.n.failed} of ${S.n.total} accounts could not be read, and no position of the others has a liquidation price${only ? ' in this market' : ''}`, retry) : UI.empty(only ? 'No position in this market has a liquidation price.' : 'No open position has a liquidation price right now.')); return; }
      const cur = markets.find((x) => x.pid === lmMarket) || markets[0]; lmMarket = cur.pid;
      if (!only) {
        // across the exchange, within the map's range: what is liquidated in a fall and in a rise (each position once), the
        // biggest of those liquidations, and the pool a jump empties first (ADL after that: user 10-18)
        let big = null, worst = null;
        for (const x of markets) {
          for (const d of x.map.dots) if (!d.guarded && (!big || d.usd > big.d.usd)) big = { x, d };
          if (x.drain) for (const [up, v] of [[false, x.drain.down], [true, x.drain.up]]) if (v != null && (!worst || v < worst.v)) worst = { x, up, v };
        }
        U.replace(lmTiles,
          UI.stat('Positions', U.fmtNum(LQ.length, 0), `${accountsOf(LQ)} · ${many(markets.length, 'market')}`),
          UI.stat('Longs liquidated in a fall', usdC(U.sum(markets, (x) => x.near.liqDown)), `up to ${mapRange}% below the marks`),
          UI.stat('Shorts liquidated in a rise', usdC(U.sum(markets, (x) => x.near.liqUp)), `up to ${mapRange}% above the marks`),
          UI.stat('Biggest on the map', big ? `${big.x.p.baseTokenName} ${big.d.lane === 'long' ? '▼' : '▲'}${NB}${usdC(big.d.usd)}` : '—',
            big ? `${big.d.n === 1 ? 'a ' + big.d.lane : big.d.n + ' ' + big.d.lane + 's'} liquidated at ${big.d.exact ? '' : '≈'}${U.fmtPrice(big.d.price, big.x.p.tickSize)} · ${pctS(big.d.d)}` : `no liquidation within ${mapRange}% of its mark`),
          UI.stat('Pool drained first', worst ? `${worst.x.p.baseTokenName} ${worst.up ? '▲' : '▼'}${NB}${worst.v.toFixed(1)}%` : S.pools ? 'none within 30%' : '—',
            worst ? `a jump there empties its ${usdC(worst.x.pool)} pool, then winning positions are force-closed` : S.pools ? 'no jump of up to 30% empties a liquidator pool' : 'the liquidator\'s pools could not be read', worst && worst.v <= 5 ? 'neg' : ''));
      }
      // a market's track also shows where a jump empties the liquidator's pool, when that is within the range
      const drainMarks = (x) => {
        if (!x.drain) return null;
        const at = (v, up) => (v != null && v <= mapRange ? h('i.drain', { style: { left: (50 + ((up ? v : -v) / mapRange) * 50).toFixed(2) + '%' }, title: `A jump of ${up ? '+' : '−'}${v.toFixed(1)}% in one go would empty the liquidator's ${usdC(x.pool)} pool for ${x.p.displayTicker}: after that Meridian force-closes winning positions (auto-deleveraging)` }) : null);
        return [at(x.drain.down, false), at(x.drain.up, true)];
      };
      // a row's third figure: the smaller of the two jumps that empty its pool (the pool itself and both jumps are in the
      // market's own figures beside the map, and in the table under it)
      const drainCell = (x) => {
        const d = x.drain && x.drain.down, u = x.drain && x.drain.up;
        if (d == null && u == null) return h('span.dim', { title: x.drain ? `No jump of up to 30% empties the liquidator's ${usdC(x.pool)} pool for ${x.p.displayTicker}` : 'The liquidator\'s pools could not be read' }, '—');
        return u != null && (d == null || u <= d) ? jump(u, true) : jump(d, false);
      };
      U.replace(lmMap, mapRows({ what: 'liq', noun: 'liquidation price', cols: 'c3', sel: lmMarket, pick: lmPick,
        head: [h('span', { title: `Longs liquidated up to ${mapRange}% below the mark as the price falls there, each position once (one whose stop-loss closes it first is left out)` }, '▼ longs'),
          h('span', { title: `Shorts liquidated up to ${mapRange}% above the mark as the price rises there, each position once (one whose stop-loss closes it first is left out)` }, '▲ shorts'),
          h('span', { title: 'The smallest jump of the price in one go (a gap at a reopening) that would make the liquidator lose more than its pool for the market; after that Meridian force-closes winning positions (auto-deleveraging). —: none of up to 30%' }, 'pool gone at')],
        rows: markets.map((x) => Object.assign(x, { marks: drainMarks(x), sum: [sumCell('▼', x.near.liqDown, 'neg'), sumCell('▲', x.near.liqUp, 'pos'), drainCell(x)] })),
        onSel: (pid) => { lmMarket = pid; renderLiqMap(); showSide(lmSide); }, onPick: (id, pid) => { lmPick = id; if (pid) lmMarket = pid; renderLiqMap(); },
        dotTitle: liqDotTitle, item: (r) => liqItem(r, true) }));
      U.replace(lmLegend, legendKey('long', 'liquidated when the price gets there: longs left of the mark, shorts right'), legendKey('long guarded', 'dashed: a stop-loss closes it first, unless a gap jumps past'),
        h('span', h('i.drain-key'), 'a jump to here empties the liquidator\'s pool'), h('span', 'size: the dollars at the level'));
      const { ls, fires } = cur, m = cur.mark, tick = cur.p.tickSize, base = cur.p.baseTokenName;
      if (!only) U.replace(lmSel, h('span.bold', UI.marketLink(cur.p.displayTicker)), h('span.dim.small', ' · every liquidation price · click one for its accounts'));
      // the positions liquidated as the price moves within 1, 2 and 5% of the mark, each once
      U.replace(lmBands, BANDS.map((b) => { const pr = AN.stopPressure(ls, m, b, fires); return h('div.band', { title: `Within ${b}% of the mark: ${U.fmtUsd(pr.liqDown)} of longs below it and ${U.fmtUsd(pr.liqUp)} of shorts above it are liquidated as the price moves there, each position once (one whose stop-loss closes it first is left out, though a gap can jump past the stop). The liquidator takes them over; nothing is sold into the order book.` },
        h('span.k', 'within ' + b + '%'), h('span.neg', '▼' + NB + usdC(pr.liqDown), h('span.w', ' longs')), h('span.pos', '▲' + NB + usdC(pr.liqUp), h('span.w', ' shorts'))); }));
      // the liquidator's pool for the market, and the jump that would drain it
      U.replace(lmPool,
        h('div.band', { title: `What Meridian's liquidator account holds in the market's margin pool, read at the scan. It takes every liquidated position over at its bankruptcy price (where the trader's margin is gone) and pays for a jump past that price from this pool.${cur.shared ? ' Every crypto market shares it.' : ''}` },
          h('span.k', 'liquidator pool'), h('span', cur.pool == null ? '—' : U.fmtUsd(cur.pool)), h('span.xs.dim', cur.shared ? 'shared by every crypto market' : 'for ' + cur.p.displayTicker + ' only')),
        h('div.band', { title: `How far the price would have to jump from the mark in one go (a gap at a reopening) for the liquidator to lose more than its pool on the positions the jump liquidates, each counted whole (a gap passes their stops too). Then Meridian auto-deleverages: it force-closes winning positions on the other side outside the order book, ${base} shorts after a fall and ${base} longs after a rise.${cur.shared ? ' As if this market moved alone: a fall across the coins drains the shared pool sooner.' : ''}` },
          h('span.k', 'drained by a jump of'), cur.drain ? h('span', jump(cur.drain.down, false), ' ', jump(cur.drain.up, true)) : h('span.dim', '—'), h('span.xs.dim', 'then winning positions are force-closed')));
      // the ladder: every liquidation price by price and side; one its position's stop-loss comes before is dimmed
      const lad = ladderRows(cur.lq, m, (l) => l.posSide);
      const maxUsd = Math.max(1, ...lad.list.map((r) => r.usd));
      const item = liqItem(cur);
      const rowEl = (r) => {
        const dist = m > 0 ? ((r.price - m) / m) * 100 : null;
        const accts = new Set(r.items.map((i) => i.sid)).size;
        const dead = !r.items.some((i) => fires.get(i) > 0);
        const detail = h('div.smap-detail', { style: { display: 'none' } });
        const title = dead ? 'Their stop-losses close these positions first, unless a gap jumps past them' : (r.side === 'long' ? 'Longs liquidated when the price falls here' : 'Shorts liquidated when the price rises here') + ': the liquidator takes them over, nothing is sold into the order book';
        const el = h('div.lvl', { class: dead ? 'dead' : null, title, role: 'button', tabindex: 0, 'aria-expanded': 'false', onclick: toggleDetail(detail, () => r.items.map(item)), onkeydown: (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) { e.preventDefault(); e.currentTarget.click(); } } },
          h('i', { style: { width: (r.usd / maxUsd) * 100 + '%' } }),
          h('span', (lad.bin ? '≈' : '') + U.fmtPrice(r.price, tick)),
          h('span', { class: dist == null ? '' : dist > 0 ? 'pos' : 'neg' }, dist == null ? '' : U.fmtPct(dist, { sign: true, dp: 1 })),
          h('span', UI.chip(r.side, r.side === 'long' ? 'green' : 'red')),
          h('span.num', usdC(r.usd)),
          h('span.dim', accts + (accts === 1 ? ' acct' : ' accts')));
        return [el, detail];
      };
      U.replace(lmLadder, ladderBody(h('div.hdr', h('span', 'Liq. price'), h('span', 'vs mark'), h('span', 'Side'), h('span', 'Notional'), h('span', 'Accounts')), lad, m, cur, rowEl));
      // a liquidation over 100% away (a short with far more margin than it needs) is practically never: no figures
      const liqCell = (l, r) => (l && Math.abs(l.price / r.mark - 1) >= 1 ? h('span.dim', { title: U.fmtPrice(l.price, r.p.tickSize) }, '>+100%') : nearCell(l, r));
      U.replace(lmTable, UI.table({
        cols: [
          { key: 'm', label: 'Market', render: (r) => UI.marketLink(r.p.displayTicker) },
          { key: 'n', label: 'Longs / shorts', num: true, title: 'Open positions with a liquidation price', render: (r) => r.longs + ' / ' + r.shorts },
          { key: 'nl', label: 'Nearest long', num: true, title: 'The long liquidated first as the price falls (one whose stop-loss closes it before is left out)', render: (r) => liqCell(r.nearLong, r) },
          { key: 'ns', label: 'Nearest short', num: true, title: 'The short liquidated first as the price rises (one whose stop-loss closes it before is left out; over 100% away it practically never is)', render: (r) => liqCell(r.nearShort, r) },
          { key: 'w5', label: 'Liq. ≤5%', num: true, title: 'Positions liquidated within 5% of the mark, ▼ longs below it and ▲ shorts above it, each once', render: (r) => { const d = r.near5.liqDown, u = r.near5.liqUp; return d || u ? h('span', d ? h('span.neg', '▼' + NB + usdC(d)) : null, d && u ? ' ' : null, u ? h('span.pos', '▲' + NB + usdC(u)) : null) : h('span.dim', '—'); } },
          { key: 'pool', label: 'Liquidator pool', num: true, title: 'What Meridian\'s liquidator account holds in the market\'s margin pool (the crypto markets share one)', render: (r) => (r.pool == null ? h('span.dim', '—') : h('span', usdC(r.pool), r.shared ? h('span.xs.dim', ' shared') : null)) },
          { key: 'drain', label: 'Pool drained by', num: true, title: 'The jump of the price, in one go (a gap at a reopening), that would make the liquidator lose more than its pool; after that Meridian force-closes winning positions (auto-deleveraging)', render: (r) => (r.drain ? h('span', jump(r.drain.down, false), ' ', jump(r.drain.up, true)) : h('span.dim', '—')) },
        ], rows: markets, onRow: (r) => { lmMarket = r.pid; renderLiqMap(); showSide(lmSide); }, rowClass: (r) => (r.pid === lmMarket ? 'sel' : ''), phone: { title: 'm', aside: 'drain' },
      }));
    }

    const retry = () => (only ? mine() : load(true));
    /** The positions open in this market (only), the largest first, each as its account stands (AN.accountState) at the marks
     *  now; null: none known yet */
    const positions = () => (!S ? null : Array.from(S.by.values()).filter((e) => !U.isExcluded(e.sa.account) && e.r.positions.some((x) => x.productId === only.id)).map((e) => {
      const prices = Object.fromEntries(e.r.positions.map((x) => [x.productId, { oraclePrice: F.ref.byId[x.productId] ? F.mark(F.ref.byId[x.productId]) : 0 }]));
      return { sa: e.sa, known: e.r.balances.length > 0, x: AN.accountState({ balances: e.r.balances, positions: e.r.positions, ref: F.ref, prices }).positions.find((x) => x.p.productId === only.id) };
    }).sort((a, b) => b.x.notional - a.x.notional));
    return { stop: smBody, liq: lmBody, load, mine, positions, whose: () => (S ? whose() : null),
      /** The feed (M.feed) the maps go by; drawnFn after each time they are drawn from newly read levels */
      start: (feed, drawnFn) => { F = feed; if (drawnFn) onDraw = drawnFn; smAgain.disabled = lmAgain.disabled = false; },
      /** For a map that is looked at: what was read under two minutes ago as it is, else load(). Asked every few seconds, it reads
       *  every two minutes (also when the exchange does not answer) */
      open: () => { if (U.now() - Math.max(S ? S.at : 0, tried) >= RECENT) return load(); if (S && !drawn) draw(); },
      /** The same levels at the marks now; not while a reader is in them (an open level, the pointer or the keyboard on them) */
      redraw: () => { if (S && F && drawn && !busy && ![smBody, lmBody].some((b) => b.matches(':hover') || b.contains(document.activeElement) || b.querySelector('.lmap-detail, [aria-expanded="true"]'))) draw(); },
      /** The markets in their order again, once their sizes have arrived (F.caps) */
      reorder: () => { if (S && F && drawn) { renderStopMap(); renderLiqMap(); } } };
  };
})();
