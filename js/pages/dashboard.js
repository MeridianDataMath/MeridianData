/* MeridianDataHub — Exchange dashboard: markets, live trades, liquidations, closures, funding, stop map (closed until opened).
   What it shares with a market's page is in js/markets.js */
(function () {
  const MD = window.MD; const U = MD.util; const A = MD.api; const AN = MD.analytics; const UI = MD.ui; const C = MD.charts; const M = MD.markets; const h = U.h;
  const isAbort = (e) => e && e.name === 'AbortError';

  // which of the two maps were open when the page was left: open again on a visit within 2 minutes (Back from an account)
  const MAPS = { stop: false, liq: false, left: 0 };
  MD.router.pages.dashboard = {
    async mount(root, route, ctx) {
      MD.setTopbar('Dashboard');
      // the tiles with their labels and lines of the usual length until the first figures: nothing below them moves then
      const soon = (k, sub) => UI.stat(k, h('span.dim', '…'), sub ? h('span.soon', sub) : null);
      const tiles = h('div.stats', soon('Active markets'), soon('24h volume'), soon('Trading fees 24h', 'takers 0.0175% · makers 0.0025%'), soon('Open interest', 'long + short · one side $1.00M'), soon('Accounts', 'newest 10m ago'), soon('Points distributed', 'updated 10d ago'));
      const mktBody = h('div.mkt-body.tall-list', UI.loading('Loading markets…'));
      const tradesBody = h('div.feed.tape.pause-hover', UI.loading('Loading trades…')), tapeNote = h('span');
      const liqBody = h('div', UI.loading('Loading…'));
      const gapBody = h('div', UI.loading('Loading…'));
      const fundBody = h('div');
      const pfBody = h('div');   // the Funding card's mPerp position fees, under the funding table
      const conn = M.liveLine();
      const mktOld = h('span.small', { hidden: true }), fundOld = h('span.small', { hidden: true });   // of when the figures are that the stream does not bring (asOf)
      const catSel = h('span.seg-box');   // the Markets' category buttons (renderCatSel); a phone scrolls them sideways
      // stop map and liquidation map: both cards are closed on every visit, so the page does not read the accounts behind them on
      // load; opening either starts what they share (user 10-18: "not load instantly by default … hidden by default")
      const maps = M.maps(ctx), smBody = maps.stop, lmBody = maps.liq; for (const b of [smBody, lmBody]) b.style.display = 'none';
      const stopCard = h('div.card.tight.collapsible');
      const liqCard = h('div.card.tight.collapsible');
      let scanOpen = () => {};   // the maps need the markets loaded below: until then opening only shows the card
      const toggleCard = (card, body, head) => { const open = !card.classList.contains('open'); card.classList.toggle('open', open); body.style.display = open ? '' : 'none'; head.setAttribute('aria-expanded', String(open)); scanOpen(); };
      const smHead = h('button.card-head.toggle-head', { type: 'button', 'aria-expanded': 'false', onclick: () => toggleCard(stopCard, smBody, smHead) },
        h('span.chev', U.icon('chevR')), h('h2', 'Stop map'), h('span.dim.small', 'take-profits, stop-losses and entry stops, for every market at once · ▼ sells / ▲ buys into the order book when the price gets there · click a dot or a level for the accounts'), h('span.grow'), h('span.dim.small.toggle-hint'));
      const lmHead = h('button.card-head.toggle-head', { type: 'button', 'aria-expanded': 'false', onclick: () => toggleCard(liqCard, lmBody, lmHead) },
        h('span.chev', U.icon('chevR')), h('h2', 'Liquidation map'), h('span.dim.small', 'where every open position gets liquidated, for every market at once · Meridian\'s liquidator takes them over, not the order book · the jump that would drain its pool, after which winning positions are force-closed · click a dot or a level for the accounts'), h('span.grow'), h('span.dim.small.toggle-hint'));
      U.append(stopCard, [smHead, smBody]);
      U.append(liqCard, [lmHead, lmBody]);
      const kept = U.since(MAPS.left) < 120000;
      const reopen = (card, body, head) => { card.classList.add('open'); body.style.display = ''; head.setAttribute('aria-expanded', 'true'); };
      if (kept && MAPS.stop) reopen(stopCard, smBody, smHead);
      if (kept && MAPS.liq) reopen(liqCard, lmBody, lmHead);
      // market specs: each market's limits and settings as Meridian's product data has them; closed until opened, and the
      // choice is kept in this browser (it loads nothing of its own)
      const SPECS_KEY = 'md.dash.specsOpen';
      const specsBody = h('div', { style: { display: 'none' } }, UI.loading('Loading markets…'));
      const specsCard = h('div.card.tight.collapsible');
      let renderSpecs = () => {};   // set once the markets are loaded
      const setSpecs = (open) => { specsCard.classList.toggle('open', open); specsBody.style.display = open ? '' : 'none'; specsHead.setAttribute('aria-expanded', String(open)); U.storage.set(SPECS_KEY, open); if (open) renderSpecs(); };
      const specsHead = h('button.card-head.toggle-head', { type: 'button', 'aria-expanded': 'false', onclick: () => setSpecs(!specsCard.classList.contains('open')) },
        h('span.chev', U.icon('chevR')), h('h2', 'Market specs'), h('span.dim.small', 'leverage, margins, open-interest caps, order limits, fees and price feeds of every market, as Meridian\'s product data has them'), h('span.grow'), h('span.dim.small.toggle-hint'));
      U.append(specsCard, [specsHead, specsBody]);
      if (U.storage.get(SPECS_KEY, false) === true) setSpecs(true);
      U.replace(root, h('div.page', h('div.stack', tiles,
        h('div.card.tight', h('div.card-head', h('h2', 'Markets'), conn.dot, conn.txt, mktOld, catSel, h('span.grow'), h('span.dim.small', conn.via, h('span.wide-only', ' · sparkline = 7d oracle price · click a column to sort'))), mktBody),
        h('div.grid.cols-2.feeds',
          h('div.card.tight.feed-card', h('div.card-head', h('h2', 'Live trades'), h('span.dim.small', 'all markets · click a trade to open the account that took it', tapeNote)), h('div.feed-fill', tradesBody)),
          h('div.stack', h('div.card.tight', h('div.card-head', h('h2', 'Liquidations'), h('span.dim.small', 'latest 20')), liqBody), h('div.card.tight', h('div.card-head', h('h2', 'Market closures (mPerps)'), h('span.dim.small', 'next 7 days')), gapBody))),
        h('div.card.tight', h('div.card-head', h('h2', 'Funding'), h('span.dim.small', 'projected next charge, as Meridian\'s app shows it · last hourly charge · annualized from the projected rate · the largest asset first, as in Markets', h('span.wide-only', '; click a column to sort')), fundOld), fundBody, pfBody),
        specsCard, stopCard, liqCard)));
      UI.balanceStats();   // the tiles' even rows from the first look on

      // the markets and their prices are the page: without them it says why, with a Retry
      let F, points;
      try {
        let subs; const hidden = new Set();
        [F, subs, points] = await Promise.all([M.feed(ctx, { needs: 'volume24h openInterest takerFee makerFee fundingRate1h' }), M.accounts(hidden, ctx).catch(() => null), A.pointsTotal(ctx).catch(() => null)]);
        Object.assign(F, { subs, hidden });
      } catch (e) {
        if (isAbort(e)) return;
        U.replace(root, h('div.page', h('div.card', UI.error(e, () => MD.router.reload(), 'The markets could not be read from Meridian: '))));
        return;
      }
      if (ctx.signal.aborted) return;   // left while loading (the catches above take its abort for a failed read): no live feed or timers for a page that is gone
      const { ref, read, asOf, mark, closureNote } = F;
      const putOld = (el, x) => { if (el.textContent !== (x ? x.textContent : '')) { U.replace(el, x); el.hidden = !x; } };

      // ---- mPerp position fees, under the funding table: the next projected charge while a market is closed (the app's
      // "Next position fee"), the current or next closure, the last weekend's charges added up, and the per-unit total
      // since launch (the product's cumulativePositionFeeUsd). The rate is set per charge: last weekend (Oct 17-19) QQQ's
      // added up to 0.0045 %, gold's to 0 ----
      const iso = ref.active.filter((p) => p.marginMode === 'ISOLATED'), isoIds = iso.map((p) => p.id);
      const pfLast = {};
      const pfRate = (x) => U.fmtPct(U.num(x) * 100, { dp: 4 });   // a decimal rate per charge, printed as the app does (4 dp)
      function renderPf() {
        if (!iso.length) { U.clear(pfBody); return; }
        const t = U.now();
        const rows = iso.map((p) => ({ p, gap: F.gapOf(p), last: pfLast[p.id] || null }));
        const nowCell = (r) => { const g = r.gap; if (!g) return h('span.dim', 'open');
          return g.startTime <= t ? h('span.closure', 'closed · reopens ' + U.fmtWhen(g.endTime)) : h('span.dim', 'open · next closure ' + U.fmtWhen(g.startTime) + ' → ' + U.fmtWhen(g.endTime)); };
        // Meridian's estimate of the closure's move (the mark-price gap's sigmas): one standard deviation of the price's
        // return over the whole closure, the greater of the historic and the options-implied figure; the fee is set from it
        const sig = (x) => U.fmtPct(U.num(x) * 100, { dp: 2 });
        const sigmaNote = (g) => `one standard deviation of the price's move over the closure ±${sig(g.effectiveSigma)}, the greater of the figure from past closures (${sig(g.historicSigma)}) and the one implied by options volatility (${g.impliedSigma != null && g.impliedSigma !== '' ? sig(g.impliedSigma) : 'none for this closure'})`;
        const riskCell = (r) => { const g = r.gap; if (!g || g.effectiveSigma == null) return h('span.dim', '—');
          return h('span', { title: `${g.startTime <= t ? 'This closure' : 'The next closure'} (${U.fmtWhen(g.startTime)} → ${U.fmtWhen(g.endTime)}): Meridian puts ${sigmaNote(g)}, and works the position fee out with it` }, '±' + sig(g.effectiveSigma)); };
        const lastCell = (r) => { const s = r.last; if (!s) return h('span.dim', '—'); const base = r.p.baseTokenName || 'unit';
          return h('span', { title: `${U.fmtWhen(s.g.startTime)} → ${U.fmtWhen(s.g.endTime)}: ${s.n} charges${s.cadence ? ', every ' + s.cadence + ' min' : ''}, adding up to ${pfRate(s.rate)} of a position's value, long or short alike (${U.fmtUsd(s.perUnit, { dp: 4 })} per ${base}; the largest single charge ${U.fmtPct(s.maxRate * 100, { dp: 6 })})` + (s.g.effectiveSigma != null ? `; Meridian put ${sigmaNote(s.g)}` : '') + (s.truncated ? ' · more charges than were read' : '') },
            pfRate(s.rate), h('span.xs.dim', ' ≈ ' + U.fmtUsd(s.rate * 10000, { dp: 2 }) + ' per $10K')); };
        // the initial margin Meridian's product data sets while the market is open and while it is closed
        const imCell = (p) => { const o = U.num(p.openMarketInitialMargin), c = U.num(p.closedMarketInitialMargin);
          return h('span', { title: `The initial margin Meridian's product data sets for ${p.displayTicker}: ${M.pctT(o)} of a position's value while the market is open, ${M.pctT(c)} while it is closed (a mark-price gap); its maintenance margin is ${M.pctT(p.maintenanceMargin)}` },
            M.pctT(o), c !== o ? h('span', h('span.dim', ' → '), M.pctT(c)) : h('span.xs.dim', ' both')); };
        const cads = Array.from(new Set(Object.values(pfLast).map((s) => s.cadence).concat(Object.values(F.fees).map((x) => U.num(x.cadenceMinutes))).filter((x) => x > 0)));
        U.replaceLive(pfBody, h('div', { style: { borderTop: '1px solid var(--border-2)' } },
          h('div.card-head', h('h3', 'Position fees (mPerps)'), h('span.dim.small', 'charged instead of funding while the reference market is closed · the next charge as Meridian\'s app shows it · last weekend added up · Meridian\'s estimate of the move over a closure')),
          UI.table({ cols: [
            { key: 'm', label: 'Market', render: (r) => UI.marketLink(r.p.displayTicker) },
            { key: 'now', label: 'Now', render: nowCell },
            { key: 'next', label: 'Next charge', num: true, title: 'The projected rate of the next position fee, as Meridian\'s app shows it (Next position fee): per charge, how often, and when; it can change before then. Only while the market is closed', render: (r) => { const x = F.nextFee(r.p); return x ? h('span', x) : h('span.dim', { title: 'Charged only while the market is closed' }, '—'); } },
            { key: 'risk', label: 'Typical closure move', num: true, title: 'Meridian\'s estimate of how far the price moves over the current closure, or the next one: one standard deviation (σ) of its return over the whole closure, from past closures or options volatility, whichever is greater. Meridian works the position fee out with it', render: riskCell },
            { key: 'wk', label: 'Last weekend', num: true, title: 'The charges of the last weekend closure added up: about the share of a position\'s value it cost, long or short alike; hover or tap a figure for the window and the dollars per unit', render: lastCell },
            { key: 'im', label: 'Initial margin open → closed', num: true, title: 'The initial margin Meridian\'s product data sets while the market is open and while it is closed (a mark-price gap), as a share of a position\'s value', render: (r) => imCell(r.p) },
            { key: 'cum', label: 'Since launch / unit', num: true, title: 'Position fee paid by a one-unit position held through every closure since launch, long or short alike: the sum of the per-unit charges, as Meridian\'s product data reports it', render: (r) => h('span', { title: r.p.positionFeeUpdatedAt ? 'Last charged ' + U.fmtWhen(r.p.positionFeeUpdatedAt) : null }, U.fmtUsd(r.p.cumulativePositionFeeUsd, { dp: 4 }) + ' / ' + (r.p.baseTokenName || 'unit')) },
          ], rows, rowKey: (r) => r.p.id, phone: { title: 'm', aside: 'wk', hide: ['cum'] } }),
          h('div.footer-note', 'Meridian charges a position fee on mPerp positions while their reference market is closed (the mark-price gaps listed under Market closures): ' + (cads.length === 1 ? 'every ' + cads[0] + ' minutes' : 'every few minutes') + ', on longs and shorts alike, by position size, paid to the exchange rather than between longs and shorts; funding is paused meanwhile. Each charge has its own rate, worked out with Meridian\'s estimate of the move over the closure (', h('a', { href: 'https://docs.meridian.xyz/trading/perpetual-futures/position-fees', target: '_blank', rel: 'noopener' }, 'Meridian\'s docs'), ').')));
      }
      const loadPf = async () => {
        if (!iso.length) return;
        try { F.fees = await A.projectedPositionFee(isoIds, ctx); } catch (e) { if (isAbort(e)) return; }
        try {
          const t = Math.ceil(U.now() / 3600000) * 3600000; const past = await A.gaps(isoIds, t - 9 * U.DAY, t, ctx);   // (by the hour: one address an hour)
          // a weekend's charges are read once: the next weekend replaces them
          await Promise.all(iso.map(async (p) => {
            const g = M.lastLongGap(past, p.id, t); if (!g || (pfLast[p.id] && pfLast[p.id].g.endTime === g.endTime)) return;
            const rows = await A.positionFeeApplied(p.id, g.startTime, g.endTime, ctx);
            pfLast[p.id] = Object.assign({ g, truncated: !!rows.truncated }, M.chargesSum(rows));
          }));
        } catch (e) { if (isAbort(e)) return; }
        renderPf();
      };

      function renderTiles() {
        // summed from the Markets table's own rows, so the tiles always equal the column totals
        const rows = ref.active.map(F.row), subs = F.subs;
        let vol = 0, oi = 0;
        for (const r of rows) { vol += r.volUsd; oi += r.oiUsd; }
        // the fees those trades paid: each market's 24h volume × its taker fee (and maker fee, nothing so far)
        const quiet = rows.filter((r) => r.volRest).length, volOld = () => (quiet ? asOf([quiet < rows.length ? 'partly' : '', read.products]) : null);
        const fz = M.fees24h(rows), rates = (k) => Array.from(new Set(ref.active.map((p) => M.pctT(p[k])))).join(' / ');
        U.replaceLive(tiles, UI.stat('Active markets', String(ref.active.length), ref.products.length - ref.active.length ? (ref.products.length - ref.active.length) + ' pending/delisted' : null),
          UI.stat(h('span', { title: '24 h traded quantity (base units) × current mark price, summed over markets' }, '24h volume'), U.fmtUsd(vol, { compact: true }), volOld()),
          UI.stat(h('span', { title: `The trading fees of the last 24 hours, worked out: each market's 24h volume × its taker fee (${rates('takerFee')}) and its maker fee (${rates('makerFee')}), summed over markets; one taker pays on each trade` }, 'Trading fees 24h'), '≈' + U.fmtUsd(fz.taker + fz.maker, { compact: true }), volOld() || 'takers ' + rates('takerFee') + ' · makers ' + rates('makerFee')),
          UI.stat('Open interest', U.fmtUsd(oi, { compact: true }), asOf(['', read.products]) || 'long + short · one side ' + U.fmtUsd(oi / 2, { compact: true })),
          UI.stat('Accounts', subs ? String(subs.length) : '—', subs && subs.length ? 'newest ' + U.fmtAgo(Math.max(...subs.map((s) => s.createdAt))) : null), UI.stat('Points distributed', points ? U.fmtCompact(points.totalPoints) : '—', points ? 'updated ' + U.fmtAgo(points.updatedAt) : null));
      }
      const sparkName = (p) => p.displayTicker + ', price over the last 7 days';
      const { rateEl } = M, { projEl, lastAprEl } = F;   // the funding cells
      // Markets by category, as Hyperliquid groups them (AN.MARKET_CATS: Crypto, Stocks, Indices, Commodities, FX, Pre-IPO),
      // each under a header with its count and totals (a category Meridian has no market in, one line saying so); the
      // buttons show one category (remembered in this browser), and a column header sorts the markets inside each category
      // (until one is clicked: the asset's size outside Meridian, the largest first: AN.marketSize, crypto by CoinGecko's
      // market cap, loaded below)
      const CAT_KEY = 'md.dash.mktCat';
      let mktCat = U.storage.get(CAT_KEY, 'all'); if (!AN.MARKET_CATS.some(([k]) => k === mktCat)) mktCat = 'all';
      let catSeen = '';
      // a table's order, once chosen, is in the address, so that Back, a reload and a shared link show it (as the Leaderboard's)
      const sortIn = (param, sorts) => { const m = /^([a-z]+)(:asc)?$/.exec(route.params[param] || ''); return m && Object.keys(sorts).includes(m[1]) ? { key: m[1], desc: !m[2] } : { key: 'cap', desc: true }; };
      const sorted = (param, was, k) => {   // a new column sorts the largest first (the market name A to Z); the same column again reverses it
        const s = { key: k, desc: was.key === k ? !was.desc : k !== 'm' };
        MD.router.setParams({ [param]: s.key === 'cap' && s.desc ? null : s.key + (s.desc ? '' : ':asc') }, { silent: true });
        return s;
      };
      const sizeOf = (r) => (r.size ? r.size.order || r.size.usd : null);
      const SORTS = { cap: sizeOf, m: (r) => r.p.displayTicker, px: (r) => r.m, chg: (r) => r.chg, fr: (r) => (r.f.paused ? null : r.f.projPct), oi: (r) => r.oiUsd, vol: (r) => r.volUsd };
      // the Funding table: the same categories (those with markets) in the same order, the largest asset first, until a
      // column is clicked; a paused market (an mPerp inside a closure) sorts last on the projected figures
      const FUND_SORTS = { cap: sizeOf, m: (r) => r.p.displayTicker, proj: (r) => (r.f.paused ? null : r.f.projPct), fr: (r) => r.f.lastPct, apr: (r) => (r.f.paused ? r.f.lastAprPct : r.f.aprPct) };
      let mktSort = sortIn('sort', SORTS), fundSort = sortIn('fsort', FUND_SORTS);
      // both tables' size column: the figure for a coin (CoinGecko), a metal, a company or an index fund (estimates, ≈); an
      // order only for the rest
      const SIZE_TIP = { coingecko: 'CoinGecko market cap', metal: 'Estimated: the metal above ground (World Gold Council and others) × the mark price', fund: 'Estimated: the fund\'s shares outstanding (October 2026) × the mark price, the value of all its shares', stock: 'Estimated: the company\'s shares outstanding (as it last reported them in 2026) × the mark price' };
      const capCol = { key: 'cap', label: 'Market cap', num: true, sortVal: 1, title: 'How big the asset is outside Meridian: a coin\'s market cap (CoinGecko); at the mark price, the value of all shares of a company or an index fund (SPY, QQQ), or of all the gold, silver or platinum above ground; other markets are ordered by their usual size without a figure', render: (r) => (r.size && r.size.src !== 'hint' ? h('span', { title: SIZE_TIP[r.size.src] }, (r.size.src === 'coingecko' ? '' : '≈') + U.fmtUsd(r.size.usd, { compact: true })) : h('span.dim', '—')) };
      const catHead = (name, list, totals) => h('div.mkt-group', h('span.name', name),
        list.length ? h('span.dim', list.length + (list.length === 1 ? ' market' : ' markets')) : h('span.dim', 'none on Meridian yet'), list.length && totals ? h('span.dim', totals(list)) : null);
      // the Bid / Ask cell's tooltip: the quantity at the top of the book on each side (the live feed's bidAmt and askAmt)
      const baTitle = (r) => {
        const side = (name, px, qty) => (px ? `${name} ${U.fmtPrice(px, r.p.tickSize)}` + (qty ? ` for ${U.fmtQty(qty, r.p.lotSize)} ${r.p.baseTokenName || ''} (${U.fmtUsd(qty * px, { compact: true })})` : '') : `no ${name}`);
        return side('best bid', r.bid, r.bidAmt) + ' · ' + side('best ask', r.ask, r.askAmt) + (r.spread != null ? ' · spread ' + U.fmtPct(r.spread, { dp: 3 }) : '') + (r.bidAmt || r.askAmt ? '' : ' · the quantities come with the live feed');
      };
      const renderCatSel = (rows) => {
        const n = {}; for (const r of rows) n[r.cat] = (n[r.cat] || 0) + 1;
        const seen = JSON.stringify(n) + '|' + mktCat; if (seen === catSeen) return; catSeen = seen;
        const label = (name, k) => h('span', name, h('span.n', ' ' + k));
        U.replace(catSel, UI.seg([{ v: 'all', label: label('All', rows.length) }].concat(AN.MARKET_CATS.map(([k, name]) => ({ v: k, label: label(name, n[k] || 0), title: n[k] ? null : 'No ' + name + ' markets on Meridian yet' }))), mktCat,
          (v) => { mktCat = v; U.storage.set(CAT_KEY, v); renderMarkets(true); }, 'sm'));
      };
      // now: a sort or a category the visitor chose, shown at once (U.replaceNow, U.replaceLive)
      function renderMarkets(now) {
        const put = now ? U.replaceNow : U.replaceLive;
        const rows = ref.active.map(F.row);
        renderCatSel(rows);
        putOld(mktOld, asOf(['open interest' + (rows.every((r) => r.volRest) ? ', volume' : ''), read.products], ['funding', read.projected])); putOld(fundOld, asOf(['last charges', read.products], ['projected rates', read.projected]));
        const groups = AN.MARKET_CATS.filter(([k]) => mktCat === 'all' || k === mktCat).map(([k, name]) => {
          const list = U.sortBy(rows.filter((r) => r.cat === k), SORTS[mktSort.key] || SORTS.cap, mktSort.desc);
          return { head: catHead(name, list, (l) => '24h volume ' + U.fmtUsd(U.sum(l, (r) => r.volUsd), { compact: true }) + ' · open interest ' + U.fmtUsd(U.sum(l, (r) => r.oiUsd), { compact: true })), rows: list };
        });
        put(mktBody, UI.table({
          cols: [
            // the taker fee as set (0.005% shows as 0.005%, not rounded up to 0.01%)
            // the leverage the app offers (AN.productMargin): 1 ÷ the initial margin, an mPerp's closed-market one while it is closed
            { key: 'm', label: 'Market', sortVal: 1, render: (r) => { const pm = AN.productMargin(r.p); return UI.marketCell(UI.marketLink(r.p.displayTicker), (r.p.marginMode === 'CROSS' ? 'cross' : 'isolated') + ' · ' + (r.f.paused && pm.levClosed ? pm.levClosed + '× while closed' : pm.lev + '×') + ' · taker fee ' + (+(U.num(r.p.takerFee) * 100).toFixed(4)) + '%'); } },
            capCol,
            { key: 'px', label: 'Mark price', num: true, sortVal: 1, title: 'live mark price; the oracle price is shown until the first live update arrives', render: (r) => U.fmtPrice(r.m, r.p.tickSize) },
            { key: 'chg', label: '24h', num: true, sortVal: 1, title: 'mark price now against the oracle price 24 hours ago', render: (r) => UI.pct(r.chg, { dp: 2 }) },
            { key: 'ba', label: 'Bid / Ask', num: true, cls: 'cell-tight', title: 'Best bid and best ask, and the spread between them · hover or tap a market\'s for the quantity waiting at each', render: (r) => h('span', { title: baTitle(r) }, h('span.nowrap', h('span', r.bid ? U.fmtPrice(r.bid, r.p.tickSize) : '—'), h('span.dim', ' / '), h('span', r.ask ? U.fmtPrice(r.ask, r.p.tickSize) : '—')), r.spread != null ? h('span.xs.dim', ' ' + U.fmtPct(r.spread, { dp: 3 })) : null) },
            // the app's Funding column: the projected rate, not the last charge (they can differ in sign); Paused in a closure
            { key: 'fr', label: 'Funding 1h', num: true, sortVal: 1, title: 'Projected rate for the next hourly charge, as Meridian\'s app shows it · positive = longs pay · hover or tap a rate for the last charge · Paused: an mPerp market inside a closure, when no funding is charged. It moves as the hour\'s samples come in: this page reads it every minute, Meridian\'s app every 5 minutes, so the two can differ in the last digit for a few minutes', render: (r) => projEl(r.f, r.p) },
            { key: 'oi', label: 'Open interest', num: true, sortVal: 1, title: 'Long and short positions added together, as Meridian reports open interest; one side is half of it', render: (r) => U.fmtUsd(r.oiUsd, { compact: true }) },
            { key: 'vol', label: '24h volume', num: true, sortVal: 1, title: '24 h traded quantity (base units) × current mark price', render: (r) => U.fmtUsd(r.volUsd, { compact: true }) },
            { key: 'spark', label: '7d', render: (r) => h('canvas.spark', { width: 110, height: 30, role: 'img', 'aria-label': sparkName(r.p), dataset: { focusKey: 'spark:' + r.p.ticker } }) },   // (by its key the one drawn on stays: drawSparks)
            { key: 'note', label: 'Status', cls: 'cell-tight', render: (r) => closureNote(r.p) || h('span.xs.dim', r.p.marginMode === 'CROSS' ? '24/7' : 'open') },
          ], groups, sort: mktSort, rowKey: (r) => r.p.id,
          // a phone: the market and its price on the first line, the figures under them, no bid/ask or sparkline
          phone: { title: 'm', aside: 'px', hide: ['ba', 'spark'] },
          onSort: (k) => { mktSort = sorted('sort', mktSort, k); renderMarkets(true); },
        }));
        const fundGroups = AN.MARKET_CATS.map(([k, name]) => ({ name, list: U.sortBy(rows.filter((r) => r.cat === k), FUND_SORTS[fundSort.key] || FUND_SORTS.cap, fundSort.desc) }))
          .filter((g) => g.list.length).map((g) => ({ head: catHead(g.name, g.list), rows: g.list }));
        put(fundBody, UI.table({
          groups: fundGroups, sort: fundSort, rowKey: (r) => r.p.id,
          phone: { title: 'm', aside: 'apr', hide: ['base', 'cum', 'upd'] },   // a phone: the rates only
          onSort: (k) => { fundSort = sorted('fsort', fundSort, k); renderMarkets(true); },
          cols: [
            { key: 'm', label: 'Market', sortVal: 1, render: (r) => UI.marketLink(r.p.displayTicker) },
            capCol,
            { key: 'proj', label: 'Projected 1h', num: true, sortVal: 1, title: 'Projected rate for the next hourly charge, the figure Meridian\'s app shows · positive = longs pay. It moves as the hour\'s samples come in: this page reads it every minute, Meridian\'s app every 5 minutes, so the two can differ in the last digit for a few minutes', render: (r) => projEl(r.f, r.p) },
            // history, so it stands in a closure too: the charge taken before the market closed
            { key: 'fr', label: 'Last 1h', num: true, sortVal: 1, title: 'Rate charged at the last hourly funding · positive = longs paid', render: (r) => rateEl(r.f.lastPct) },
            { key: 'apr', label: 'Annualized', num: true, sortVal: 1, title: 'Projected 1h rate × 24 × 365, the app\'s 1y figure. While an mPerp market is closed (funding paused, Meridian projects none), its last hourly charge × 24 × 365 instead, marked "last"', render: (r) => (r.f.paused ? lastAprEl(r.f, r.p) : rateEl(r.f.aprPct)) },
            { key: 'base', label: 'Baseline / clamp / max APR', num: true, render: (r) => h('span.dim', U.fmtPct(U.num(r.p.fundingBaselineApr) * 100, { dp: 0 }) + ' / ' + U.fmtPct(U.num(r.p.fundingClampApr) * 100, { dp: 0 }) + ' / ' + U.fmtPct(U.num(r.p.fundingMaxApr) * 100, { dp: 0 })) },
            // a per-unit index (the sum of the hourly per-unit charges), not money paid on the market
            { key: 'cum', label: 'Cumulative funding / unit', num: true, title: 'Funding paid by a one-unit long held since funding began (negative = received); the sum of the hourly per-unit charges', render: (r) => U.fmtUsd(r.p.cumulativeFundingUsd) + ' / ' + (r.p.baseTokenName || 'unit') },
            { key: 'upd', label: 'Updated', render: (r) => h('span.dim', U.fmtAgo(r.p.fundingUpdatedAt)) },
          ],
        }));
        drawSparks();
      }
      const sparkData = {};
      async function loadSparks() {
        await Promise.all(ref.active.map(async (p) => { try { const c = await A.candles(p.ticker, '240', U.now() - 7 * U.DAY, U.now(), 42, ctx); sparkData[p.ticker] = c.map((x) => x.c); } catch (_) {} }));
        drawSparks();
      }
      function drawSparks() { for (const cv of mktBody.querySelectorAll('canvas')) { const p = ref.byTicker[cv.dataset.focusKey.slice(6)], v = p && sparkData[p.ticker]; if (v && !cv.__chart) C.sparkline(cv, v, { name: sparkName(p), fmt: (x) => U.fmtPrice(x, p.tickSize) }); } }
      const drawMarkets = M.whileSeen(ctx, () => { renderMarkets(); renderTiles(); }), renderMarketsThrottled = U.throttle(drawMarkets, 1500);
      const drawAnew = U.debounce(drawMarkets, 100);   // the first ticks after a gap, together: with one of them the other prices are as old as the gap
      renderTiles(); renderMarkets(); loadSparks(); loadPf();
      F.start({ tick: (anew) => (anew ? drawAnew : renderMarketsThrottled)(), status: () => conn.show(F), rest: () => { renderMarketsThrottled(); renderSpecs(); }, gaps: () => { renderGaps(); renderMarketsThrottled(); },
        last: loadPf });   // the next position fee changes every charge; the last weekend's figure only after a new weekend

      // ---- the maps: read only while one of them is open and on the screen (the page can stay open all day, scrolled
      // elsewhere): at once on opening it or on coming back to it, then every 2 minutes (maps.open knows when one is due).
      // What was found stays meanwhile ----
      const inSight = new Map(), eye = window.IntersectionObserver && new IntersectionObserver((seen) => { for (const s of seen) inSight.set(s.target, s.isIntersecting); scanOpen(); });
      maps.start(F);
      scanOpen = () => { if ([stopCard, liqCard].some((c) => c.classList.contains('open') && (!eye || inSight.get(c)))) maps.open(); };
      if (eye) { eye.observe(stopCard); eye.observe(liqCard); }
      ctx.onCleanup(() => { if (eye) eye.disconnect(); Object.assign(MAPS, { stop: stopCard.classList.contains('open'), liq: liqCard.classList.contains('open'), left: Date.now() }); });
      scanOpen(); ctx.onCleanup(U.every(5000, () => scanOpen()));   // one opened while the page was still loading, or kept open from the last visit; then whenever one is due (U.every: none while the tab is hidden)

      // ---- market specs (the card under Funding): every market's limits and settings from its product data, by category
      // in the Markets table's order; redrawn with the products every minute while open ----
      renderSpecs = () => {
        if (!specsCard.classList.contains('open')) return;
        const list = F.sort(ref.active.map((p) => ({ p, mark: mark(p) })));
        const groups = AN.MARKET_CATS.map(([k, name]) => ({ name, rows: list.filter((r) => AN.marketCategory(r.p) === k) })).filter((g) => g.rows.length).map((g) => ({ head: catHead(g.name, g.rows), rows: g.rows }));
        const imS = (p) => { const o = U.num(p.openMarketInitialMargin), c = U.num(p.closedMarketInitialMargin);
          return c !== o ? h('span', M.pctT(o), h('span.xs.dim', ' open · '), h('span', { class: c > o ? 'neg' : '' }, M.pctT(c)), h('span.xs.dim', ' closed')) : h('span', M.pctT(o)); };
        const share = (x) => (x > 0 && x < 0.0005 ? '<0.1%' : U.fmtPct(x * 100, { dp: 1 }));
        const usdC = (x) => U.fmtUsd(x, { compact: true });
        const oiS = (r) => { const u = M.oiUse(r.p, r.mark); if (!u) return h('span.dim', '—');
          return h('span', { title: `Meridian caps the open interest of each side of ${r.p.displayTicker} at ${U.fmtUsd(u.cap, { dp: 0 })}: its longs (and as much in shorts) are worth ${U.fmtUsd(u.side, { dp: 0 })} at the mark price now, ${share(u.share)} of the cap` },
            usdC(u.side), h('span.dim', ' of '), usdC(u.cap), h('span.xs.dim', ' ' + share(u.share))); };
        const plain = (x) => U.fmtQty(x);   // up to 6 decimals, the trailing zeros dropped: "0.1 – 1,002,492"
        // a quantity at most at the step's decimals, the trailing zeros dropped, as the app writes its Max Order Size
        const lotPlain = (x, lot) => new Intl.NumberFormat('en-US', { maximumFractionDigits: (String(lot || '').split('.')[1] || '').length }).format(U.num(x));
        const impS = (p) => { const b = U.num(p.fundingBidImpactSizeUsd), a = U.num(p.fundingAskImpactSizeUsd); return b === a ? usdC(b) : usdC(b) + ' / ' + usdC(a); };
        const listedS = (p) => h('div.mkt-row', h('div', p.blockNumber ? h('a', { href: U.explorerBlock(p.blockNumber), target: '_blank', rel: 'noopener', title: 'Registered on Robinhood Chain in block ' + p.blockNumber }, U.fmtDate(p.createdAt)) : U.fmtDate(p.createdAt)),
          h('div.sub', 'on-chain #' + (p.onchainId != null ? p.onchainId : '—') + ' · engine ' + (p.engineType != null ? p.engineType : '—')));
        U.replaceLive(specsBody, h('div', UI.table({
          cols: [
            { key: 'm', label: 'Market', render: (r) => UI.marketCell(UI.marketLink(r.p.displayTicker), r.p.marginMode === 'CROSS' ? 'cross margin' : 'isolated margin') },
            { key: 'lev', label: 'Max leverage', num: true, title: 'The highest leverage Meridian\'s app offers on the market: 1 ÷ its initial margin (BTC: 2% → 50×), and on an mPerp while its market is closed 1 ÷ the closed-market initial margin. The product data\'s own maxLeverage field (100 for BTC) is what the app falls back on only where a market has no initial margin; hover or tap a figure for it', render: (r) => { const pm = AN.productMargin(r.p); return h('span', { title: 'The product data\'s maxLeverage field: ' + r.p.maxLeverage + '×' }, pm.lev + '×', pm.levClosed ? h('span.xs.dim', ' · ' + pm.levClosed + '× closed') : null); } },
            { key: 'im', label: 'Initial margin', num: true, title: 'The initial margin Meridian\'s product data sets, as a share of a position\'s value: while the market is open, and while it is closed (an mPerp\'s mark-price gap) where that differs', render: (r) => imS(r.p) },
            { key: 'mm', label: 'Maint. margin', num: true, title: 'The equity a margin pool must keep for a position, as a share of its value: below it the pool is liquidated. On every market so far it is 1 ÷ (2 × the product data\'s maxLeverage field), as Meridian\'s docs give it', render: (r) => M.pctT(r.p.maintenanceMargin) },
            { key: 'oi', label: 'Open interest / cap', num: true, title: 'Meridian caps the open interest of each side of a market: one side\'s positions at the mark price now, the cap, and how much of it they use', render: oiS },
            { key: 'pos', label: 'Max position', num: true, title: 'The largest position one account can hold in the market, by value', render: (r) => usdC(r.p.maxPositionNotionalUsd) },
            { key: 'qty', label: 'Order size', num: true, title: 'The smallest order and the largest Meridian\'s app lets one place (its Min and Max Order Size): 10% of the max position\'s value at the price now, never more than the exchange\'s own per-order limit; hover or tap a figure for the sums', render: (r) => {
              const base = r.p.baseTokenName || '', mx = AN.appMaxOrder(r.p, r.mark), cap = U.num(r.p.maxPositionNotionalUsd) * AN.MAX_ORDER_NOTIONAL_RATIO, maxQ = U.num(r.p.maxQuantity);
              const why = r.mark > 0 && cap > 0 ? (mx >= maxQ ? `the exchange's own per-order limit, ${plain(maxQ)} ${base} (10% of the max position, ${U.fmtUsd(cap, { dp: 0 })}, would be more at ${U.fmtPrice(r.mark, r.p.tickSize)})` : `10% of the max position, ${U.fmtUsd(cap, { dp: 0 })}, at ${U.fmtPrice(r.mark, r.p.tickSize)}, to the step below; the exchange's own per-order limit is ${plain(maxQ)} ${base}`) : `the exchange's own per-order limit (no price yet)`;
              return h('span', { title: `Smallest order ${plain(r.p.minQuantity)} ${base}; the largest Meridian's app lets one place is ${lotPlain(mx, r.p.lotSize)} ${base}: ${why}` }, plain(r.p.minQuantity) + ' – ' + lotPlain(mx, r.p.lotSize) + ' ' + base);
            } },
            { key: 'tl', label: 'Tick / lot', num: true, title: 'The step of an order\'s price and of its quantity', render: (r) => h('span', r.p.tickSize, h('span.dim', ' / '), r.p.lotSize) },
            { key: 'px', label: 'Price limits', num: true, title: 'The lowest and the highest price Meridian\'s app accepts in an order: from the product\'s min price to one tick under its max price, which it does not accept itself', render: (r) => { const pr = AN.appPriceRange(r.p); return h('span', { title: `Meridian's product data: min price ${r.p.minPrice}, max price ${r.p.maxPrice} (not accepted itself)` }, plain(pr.lo) + ' – ' + plain(pr.hi)); } },
            { key: 'fee', label: 'Taker / maker fee', num: true, title: 'The fee on each trade, as a share of its value: the taker\'s and the maker\'s', render: (r) => M.pctT(r.p.takerFee) + ' / ' + M.pctT(r.p.makerFee) },
            { key: 'imp', label: 'Funding impact size', num: true, title: 'The order size funding reads the order book at: the average price of selling (the impact bid) and of buying (the impact ask) this many dollars at once, against the mark price, sampled through the hour (Meridian\'s docs: Funding Rates)', render: (r) => impS(r.p) },
            { key: 'feed', label: 'Pyth feed', num: true, title: 'The id of the Pyth price feed the market\'s oracle price comes from', render: (r) => (r.p.pythFeedId != null ? '#' + r.p.pythFeedId : '—') },
            { key: 'listed', label: 'Listed', title: 'When the market was listed (a link to the Robinhood Chain block it was registered in), its id on-chain and the engine type it was registered with', render: (r) => listedS(r.p) },
          ], groups, rowKey: (r) => r.p.id, phone: { title: 'm', aside: 'lev', hide: ['tl', 'px'], wide: ['oi'] },
        }), h('div.footer-note', asOf(['', read.products]) ? ['From Meridian\'s product data, ', asOf(['', read.products])] : 'From Meridian\'s product data, refreshed every minute', '; open interest at the mark price. Funding reads the order book at the impact size (', h('a', { href: 'https://docs.meridian.xyz/trading/perpetual-futures/funding-rates', target: '_blank', rel: 'noopener' }, 'Meridian\'s docs'), ').')));
      };
      renderSpecs();

      // the coins' market caps (CoinGecko, kept 12 hours in this browser) order the crypto markets; until they arrive, or
      // without them, each coin's last known size does (AN.marketSize)
      A.marketCaps(ref.active.filter((p) => AN.marketCategory(p) === 'crypto').map((p) => p.baseTokenName), ctx)
        .then((c) => { F.caps = c; renderMarketsThrottled(); maps.reorder(); })
        .catch((e) => { if (!isAbort(e)) console.warn('market caps', e && e.message); });

      M.tape(ctx, F, tradesBody, { note: tapeNote });

      // ---- liquidations: each by its wallet (the subaccount list), a left-out wallet's not at all ----
      // (read every 30 s: the rows stay when one read fails)
      let liqRead = false;
      async function loadLiq() {
        try { const rows = (await A.liquidations(20, ctx)).filter((r) => !F.hidden.has(r.subaccountId)); U.replace(liqBody, M.liqTable(rows, F)); liqRead = true; } catch (e) { if (!isAbort(e) && !liqRead) U.replace(liqBody, UI.error(e, loadLiq)); }
      }
      loadLiq();
      ctx.onCleanup(U.every(30000, loadLiq));

      // ---- closures ----
      // a function so the minute refresh can redraw it: "closed now" is read against the clock at each render
      const GAPS_SHOWN = 12; let gapsAll = false;
      function renderGaps() {
        const t = U.now();
        const every = F.gaps.filter((g) => g.endTime > t).sort((a, b) => a.startTime - b.startTime);
        const upcoming = gapsAll ? every : every.slice(0, GAPS_SHOWN);
        const more = every.length - Math.min(every.length, GAPS_SHOWN);
        U.replace(gapBody, UI.table({
          cols: [
            { key: 'm', label: 'Market', render: (g) => UI.marketLink(ref.byId[g.productId] && ref.byId[g.productId].displayTicker) },
            { key: 's', label: 'Closes', render: (g) => h('span', { class: g.startTime <= t ? 'neg' : '' }, g.startTime <= t ? 'closed now' : U.fmtWhen(g.startTime)) },
            { key: 'e', label: 'Reopens', render: (g) => U.fmtWhen(g.endTime) },
            { key: 'd', label: 'Duration', num: true, render: (g) => U.fmtDuration(g.endTime - g.startTime) },
          ], rows: upcoming, empty: F.gapsErr ? 'The closures could not be read: tried again every minute' : 'No closures scheduled', phone: { title: 'm', aside: 'd', half: 'slim' },
        }), more > 0 ? h('div.pager', h('span.dim.small', `${upcoming.length} of ${every.length}`), h('span.grow'), h('button.btn.sm', { type: 'button', 'aria-expanded': String(gapsAll), dataset: { focusKey: 'gaps:all' }, onclick: () => { gapsAll = !gapsAll; renderGaps(); } }, gapsAll ? `Show the first ${GAPS_SHOWN}` : `Show ${more} more`)) : null);
      }
      renderGaps();
    },
  };
})();
