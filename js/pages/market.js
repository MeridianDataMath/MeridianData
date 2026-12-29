/* MeridianDataHub — one market (/market/eth-usd): its price, funding, open interest and volume now, the last 7 days, who holds
   it, the stops and liquidations waiting around its price, its latest trades and liquidations. The parts are the Dashboard's,
   for one market (js/markets.js). An address that names no market lists those there are */
(function () {
  const MD = window.MD; const U = MD.util; const A = MD.api; const AN = MD.analytics; const UI = MD.ui; const C = MD.charts; const M = MD.markets; const h = U.h;
  const isAbort = (e) => e && e.name === 'AbortError';
  const DAYS = 7, ROWS = 8;   // the charts' days; how many trades, liquidations and holders of each side are listed
  const usdC = (x) => U.fmtUsd(x, { compact: true });
  const tab = (title) => { document.title = title + ' · MeridianDataHub (unofficial)'; };

  /** Every open market with its figures, live as the Dashboard's: at /market, and under a line that says what is wrong with the address */
  function list(root, F, ctx, wrong) {
    const body = h('div');
    U.replace(root, h('div.page', h('div.stack', wrong ? h('div.card', h('div.empty', h('div', { style: { fontSize: '15px', color: 'var(--text-1)', marginBottom: '6px' } }, wrong), 'These are open for trading now:')) : null,
      h('div.card.tight', h('div.card-head', h('h2', 'Markets'), h('span.dim.small', 'open for trading on Meridian now · more figures on the ', h('a', { href: '#/dashboard' }, 'Dashboard'))), body))));
    const draw = () => U.replaceLive(body, UI.table({
        cols: [
          { key: 'm', label: 'Market', render: (r) => UI.marketCell(UI.marketLink(r.p.displayTicker), AN.marketName(r.p)) },
          { key: 'px', label: 'Price', num: true, render: (r) => U.fmtPrice(r.m, r.p.tickSize) },
          { key: 'chg', label: '24h', num: true, render: (r) => UI.pct(r.chg, { dp: 2 }) },
          { key: 'fr', label: 'Funding 1h', num: true, render: (r) => F.projEl(r.f, r.p) },
          { key: 'oi', label: 'Open interest', num: true, render: (r) => usdC(r.oiUsd) },
          { key: 'vol', label: '24h volume', num: true, render: (r) => usdC(r.volUsd) },
        ], rows: F.sort(F.list.map((p) => ({ p, mark: F.mark(p) }))).map((x) => F.row(x.p)), rowKey: (r) => r.p.id, phone: { title: 'm', aside: 'px' },
      }));
    draw(); const soon = U.throttle(M.whileSeen(ctx, draw), 1500), none = () => {}; F.start({ tick: soon, status: none, rest: soon, gaps: none, last: none });
  }

  MD.router.pages.market = {
    async mount(root, route, ctx) {
      let asked = route.path.split('/')[2] || ''; try { asked = decodeURIComponent(asked); } catch (_) {}
      MD.setTopbar(asked ? 'Markets · ' + asked.toUpperCase().slice(0, 24) : 'Markets');
      // the page as it will stand, with the tiles' labels and lines of the usual length, until the first figures
      const soon = (k, sub) => UI.stat(k, h('span.dim', '…'), h('span.soon', sub));
      const head = h('div.card.mkt-head', UI.loading('Loading the market…'));
      const tiles = h('div.stats', soon('Funding 1h', 'longs pay shorts · 13.1% a year'), soon('Open interest', 'one side $1.00M · 10% of the cap'), soon('24h volume', 'trading fees ≈$1.00K'), soon('Long / short', 'accounts with a position'), soon('Liquidated, 7 days', '10 positions'), soon('Low – high, 7 days', 'oracle price'));
      U.replace(root, h('div.page', h('div.stack', head, tiles)));
      UI.balanceStats();

      // the market and its price are the page: without them it says why, with a Retry
      let p = null, F;
      try {
        const needs = 'volume24h openInterest takerFee makerFee fundingRate1h', ref = await A.ref({ signal: ctx.signal, needs });
        p = asked ? AN.marketOf(asked, ref.products) : null;
        const own = p && U.marketPath(p.displayTicker);
        if (p && own !== route.path) { MD.router.navigate(own, route.params, { replace: true }); return; }   // (/market/ETH, /market/gold: its own address)
        F = await M.feed(ctx, { needs, of: () => (p && p.status === 'ACTIVE' ? [p] : ref.active) });
      } catch (e) {
        if (isAbort(e)) return;
        U.replace(root, h('div.page', h('div.card', UI.error('The market could not be read from Meridian: ' + ((e && e.message) || e), () => MD.router.reload()))));
        return;
      }
      if (ctx.signal.aborted) return;
      if (F.list[0] !== p) {
        if (asked && U.paged) { const no = h('meta', { name: 'robots', content: 'noindex' }); document.head.appendChild(no); ctx.onCleanup(() => no.remove()); }   // (no page for a search index)
        tab(asked ? 'No such market' : 'Markets');
        list(root, F, ctx, p ? `${p.displayTicker} is not open for trading on Meridian now.` : asked ? `Meridian has no market “${asked.slice(0, 40)}”.` : null);
        return;
      }
      const T = p.displayTicker, base = p.baseTokenName || '', name = AN.marketName(p), iso = p.marginMode !== 'CROSS', px = (x) => U.fmtPrice(x, p.tickSize);
      MD.setTopbar('Markets · ' + T); tab(`${T}${name ? ' (' + name + ')' : ''}: price, funding, open interest`);

      // ---- its figures now ----
      const conn = M.liveLine(), now = h('div.now'), when = h('div.small.when'); let liq = null, span = null, maps = null;
      const pm = AN.productMargin(p), terms = [iso ? 'isolated margin' : 'cross margin', `up to ${pm.lev}×` + (iso && pm.levClosed ? ` (${pm.levClosed}× while closed)` : ''), `taker fee ${M.pctT(p.takerFee)}, maker ${M.pctT(p.makerFee)}`].join(' · ');
      U.replace(head, h('div.who', h('h2', name || T, name ? h('span.dim', ' ' + T) : null), h('span.dim.small', terms)), now, when);
      const closed = () => { const g = F.gapOf(p); return g && g.startTime <= U.now() ? g : null; };
      const renderNow = () => {
        const r = F.row(p), g = F.gapOf(p), shut = closed(), side = M.oiUse(p, r.m), f = r.f, hold = maps && maps.positions(), t = U.now();
        U.replaceLive(now, h('span.px', px(r.m)), h('span', UI.pct(r.chg, { dp: 2 }), h('span.dim.small', ' 24h')), h('span.dim.small', { title: 'The best bid and the best ask in the order book now' }, `bid ${r.bid ? px(r.bid) : '—'} / ask ${r.ask ? px(r.ask) : '—'}`));
        U.replace(when, shut ? h('span.closure', `closed since ${U.fmtWhen(shut.startTime)} · reopens ${U.fmtWhen(shut.endTime)}, in ${U.fmtCountdown(shut.endTime - t)}`) : h('span.dim', !iso ? 'open 24/7' : g ? `open · closes ${U.fmtWhen(g.startTime)}, in ${U.fmtCountdown(g.startTime - t)}` : F.gapsErr ? 'its closures could not be read' : 'open'), h('span.conn', conn.dot, conn.txt));
        const fees = M.fees24h([r]), old = F.asOf(['', F.read.products]);
        U.replaceLive(tiles,
          UI.stat(h('span', { title: 'The projected rate of the next hourly charge, as Meridian\'s app shows it' }, 'Funding 1h'), F.projEl(f, p), f.paused ? (F.nextFee(p) ? 'position fee instead: ' + F.nextFee(p) : 'none while the market is closed') : f.projPct == null ? 'last charge ' + M.pct4(f.lastPct) : `${f.projPct < 0 ? 'shorts pay longs' : 'longs pay shorts'} · ${U.fmtPct(Math.abs(f.aprPct), { dp: 1 })} a year`),
          UI.stat(h('span', { title: 'Long and short positions added together, as Meridian reports open interest; one side is half of it. Meridian caps each side' }, 'Open interest'), usdC(r.oiUsd), old || `one side ${usdC(r.oiUsd / 2)}` + (side ? ` · ${U.fmtPct(side.share * 100, { dp: 1 })} of the cap` : '')),
          UI.stat(h('span', { title: 'The quantity traded in 24 hours × the mark price now' }, '24h volume'), usdC(r.volUsd), `trading fees ≈${usdC(fees.taker + fees.maker)}`),
          UI.stat(h('span', { title: 'How many of the accounts on this site are long and how many short in this market' }, 'Long / short'), hold ? `${hold.filter((e) => e.x.long).length} / ${hold.filter((e) => !e.x.long).length}` : '—', 'accounts with a position'),
          UI.stat(h('span', { title: 'The value of the positions liquidated in this market' }, 'Liquidated, 7 days'), liq ? usdC(liq.usd) : '—', liq ? `${liq.n} position${liq.n === 1 ? '' : 's'}` + (liq.from ? ' since ' + U.fmtWhen(liq.from) : '') : 'could not be read yet'),
          UI.stat(h('span', { title: 'The lowest and the highest oracle price of the last 7 days' }, 'Low – high, 7 days'), span ? `${px(span[0])} – ${px(span[1])}` : '—', 'oracle price'));
      };
      const renderNowSoon = U.throttle(M.whileSeen(ctx, renderNow), 1000);

      // ---- the last 7 days ----
      const cPx = h('canvas'), cFund = h('canvas'), pxNote = h('span.dim.small'), fundNote = h('span.dim.small'), [pxBox, fundBox] = [1, 2].map(() => h('div.chart-box.sm', UI.loading()));
      // (a chart comes into its card once there is something to draw; a later read that fails leaves it there)
      const put = (box, el) => { if (el.parentNode !== box) U.replace(box, el); }, failed = (box, chart, note) => (e) => { if (isAbort(e)) return; if (chart.parentNode) note.textContent = 'could not be read again'; else U.replace(box, UI.error(e, loadDays)); };
      const loadDays = async () => {
        const t = Math.ceil(U.now() / U.HOUR) * U.HOUR, from = t - DAYS * U.DAY, soFar = U.now() - U.DAY;   // (by the hour: one address an hour)
        await Promise.all([
          A.candles(p.ticker, '60', from, t, DAYS * 24, ctx).then((c) => {
            if (!c.length) return U.replace(pxBox, UI.empty('No prices in the last 7 days'));
            span = [Math.min(...c.map((x) => x.l)), Math.max(...c.map((x) => x.h))]; pxNote.textContent = 'oracle price, hourly'; renderNowSoon(); put(pxBox, cPx);
            C.timeSeries(cPx, { points: c.map((x) => ({ x: x.t, y: x.c })), color: C.colors().accent, label: 'Price', yFmt: px, tipFmt: px });
          }, failed(pxBox, cPx, pxNote)),
          A.fundingRates(p.id, from, t, ctx).then((rows) => {
            const sum = (l) => U.sum(l, (r) => U.num(r.fundingRate1h)) * 100, day = sum(rows.filter((r) => r.chargedAt > soFar)), all = sum(rows), paid = (x) => (x < 0 ? 'received ' : 'paid ') + M.pct4(Math.abs(x));
            fundNote.textContent = rows.length ? `a long ${paid(day)} of its value in 24 hours, ${day < 0 === all < 0 ? M.pct4(Math.abs(all)) : paid(all)} in 7 days` : ''; if (!rows.length) return U.replace(fundBox, UI.empty('No funding was charged in the last 7 days'));
            put(fundBox, cFund);
            C.timeSeries(cFund, { points: rows.map((r) => ({ x: r.chargedAt, y: U.num(r.fundingRate1h) * 100 })).reverse(), type: 'bar', color: C.colors().accent, label: 'Funding', yFmt: M.pct4, tipFmt: M.pct4, xMin: from, xMax: t });
          }, failed(fundBox, cFund, fundNote)),
        ]);
      };

      // ---- who holds it: from what the maps are drawn from ----
      const longs = h('div', UI.loading('Loading the positions…')), shorts = h('div', UI.loading('Loading the positions…')), longNote = h('span.dim.small'), shortNote = h('span.dim.small'), more = { long: false, short: false };
      const acct = (e) => { const k = AN.known(e.sa); return h('span', U.addrLink(e.sa.account, e.sa.id), k ? [' ', h('span.chip.amber', { title: k.title }, k.label)] : null); };
      const liqEl = (e) => {
        const x = e.x; if (!e.known || x.liqPrice == null) return h('span.dim', '—');
        if (x.long && x.liqPrice <= 0) return h('span.dim', { title: 'The pool stays above its maintenance margin even at a price of zero' }, 'none');
        return h('span', { ...UI.liqTone(x.distPct), title: `${U.fmtPct(x.distPct, { dp: 1 })} from the mark, as Meridian's app works it out; the exchange itself liquidates at ${px(x.trigPrice)}` }, px(x.liqPrice));
      };
      const holdersOf = (key, body, note, all) => {
        const l = all && all.filter((e) => e.x.long === (key === 'long')), rows = l && (more[key] ? l : l.slice(0, ROWS));
        note.textContent = l && l.length ? `${l.length} account${l.length === 1 ? '' : 's'} · ${usdC(U.sum(l, (e) => e.x.notional))}` : '';
        U.replace(body, !l ? UI.empty('The positions the site reads every half hour could not be loaded.') : UI.table({
          cols: [
            { key: 'a', label: 'Account', render: acct },
            { key: 'v', label: 'Notional', num: true, title: 'The position\'s size at the mark price now', render: (e) => h('span', { title: U.fmtQty(e.x.abs, p.lotSize) + ' ' + base }, U.fmtUsd(e.x.notional, { dp: 0 })) },
            { key: 'e', label: 'Entry price', num: true, render: (e) => px(e.x.entry) },
            { key: 'u', label: 'Unrealized PnL', num: true, title: 'As Meridian\'s app: (mark price − entry) × size, before funding and fees; hover or tap a figure for the site\'s net figure', render: (e) => h('span', { title: 'Site\'s net figure incl. unsettled funding and position fees: ' + U.fmtUsd(e.x.net, { sign: true }) }, U.pnlEl(e.x.upnl, { dp: 0 })) },
            { key: 'l', label: 'Liq. price', num: true, title: 'Estimated from the account\'s balance and all its positions in the pool', render: liqEl },
          ], rows, empty: key === 'long' ? 'No account on this site is long' : 'No account on this site is short', phone: { title: 'a', aside: 'v', half: true },
        }), l && l.length > ROWS ? h('div.pager', h('span.dim.small', `${rows.length} of ${l.length}`), h('span.grow'), h('button.btn.sm', { type: 'button', 'aria-expanded': String(more[key]), dataset: { focusKey: 'holders:' + key }, onclick: () => { more[key] = !more[key]; renderHolders(); } }, more[key] ? `Show the first ${ROWS}` : 'Show all')) : null);
      };
      const renderHolders = () => { const all = maps.positions(); holdersOf('long', longs, longNote, all); holdersOf('short', shorts, shortNote, all); };

      // ---- its latest liquidations: the exchange gives those of every market together, 200 at most ----
      const liqBody = h('div', UI.loading('Loading…')), liqNote = h('span.dim.small'); let liqs = [], back = 0, seen = 0;   // seen: the newest one read so far, of any market
      const loadLiq = async () => {
        let rows; const first = () => Math.min(...rows.map((r) => r.createdAt));
        // (in a fall a minute's 20 do not reach back to the last look: 18 came in one minute on 8 Nov 2026)
        try { rows = await A.liquidations(back ? 20 : 200, ctx); if (back && rows.length >= 20 && first() > seen) rows = await A.liquidations(200, ctx); } catch (e) { if (!isAbort(e) && !back) U.replace(liqBody, UI.error(e, loadLiq)); return; }
        if (!back) back = rows.length ? first() : U.now();
        seen = Math.max(seen, ...rows.map((r) => r.createdAt));
        const known = new Set(liqs.map((r) => r.id)), fresh = rows.filter((r) => r.productId === p.id && !known.has(r.id));
        liqs = U.sortBy(fresh.concat(liqs).filter((r) => !F.hidden.has(r.subaccountId)), (r) => r.createdAt, true);   // (all of them, each time: the list of accounts may have been read since)
        const week = U.now() - DAYS * U.DAY, l = liqs.filter((r) => r.createdAt > week); liq = { n: l.length, usd: U.sum(l, (r) => U.num(r.cost)), from: rows.length >= 200 && back > week ? back : liq && liq.from };
        liqNote.textContent = liqs.length ? `latest ${Math.min(ROWS, liqs.length)}` : ''; renderNow();
        U.replace(liqBody, liqs.length ? M.liqTable(liqs.slice(0, ROWS), F, true) : UI.empty(`No position in this market was liquidated since ${U.fmtWhen(back)}.`));
      };

      // ---- the page ----
      const card = (title, note, body, cls) => h('div.card.tight', { class: cls || null }, h('div.card-head', h('h2', title), note), body), chart = (box) => h('div', { style: { padding: '12px' } }, box);
      maps = M.maps(ctx, { only: p }); const tapeNote = h('span'), tape = h('div.feed.tape.one.pause-hover', UI.loading('Loading trades…')), others = h('div.row.wrap.mkt-others');
      const renderOthers = () => U.replace(others, F.sort(F.ref.active.filter((x) => x !== p).map((x) => ({ p: x, mark: F.mark(x) }))).map(({ p: x, mark }) => h('a.btn.sm', { href: '#' + U.marketPath(x.displayTicker), title: AN.marketName(x) || null, dataset: { focusKey: 'market:' + x.id } }, x.displayTicker, h('span.num.dim', U.fmtPrice(mark, x.tickSize)), UI.pct(F.row(x).chg, { dp: 1 }))));
      const held = h('div.grid.cols-2', card('Largest longs', longNote, longs), card('Largest shorts', shortNote, shorts)), trades = card('Latest trades', h('span.dim.small', 'click a trade to open the account that took it', tapeNote), h('div.feed-fill', tape), 'feed-card short');
      const stopMap = card('Stop map', h('span.dim.small', 'take-profits, stop-losses and entry stops: ▼ sell / ▲ buy into the order book when the price gets there'), maps.stop), liqMap = card('Liquidation map', h('span.dim.small', 'where the open positions get liquidated: Meridian\'s liquidator takes them over, not the order book'), maps.liq);
      // (on a phone the maps are three to four screens under the price: a tap leads there)
      head.appendChild(h('div.ph-only', h('div.row.wrap', [['Positions', held], ['Stop map', stopMap], ['Liq. map', liqMap], ['Trades', trades]].map(([label, el]) => h('button.btn.sm', { type: 'button', onclick: () => U.scrollTo(el) }, label)))));
      U.append(root.querySelector('.stack'), [
        h('div.grid.cols-2', card('Price, last 7 days', pxNote, chart(pxBox)), card('Funding, last 7 days', fundNote, chart(fundBox))), held,
        h('div.grid.cols-2', stopMap, liqMap),
        h('div.grid.cols-2', trades, card('Liquidations', liqNote, liqBody)),
        h('div.card.tight', h('div.card-head', h('h2', 'Other markets'), h('span.dim.small', 'price and its change in 24 hours · everything side by side on the ', h('a', { href: '#/dashboard' }, 'Dashboard'))), others),
      ]);
      const loadFee = async () => { if (!iso || !closed()) return; try { F.fees = await A.projectedPositionFee([p.id], ctx); renderNow(); } catch (_) {} };   // charged instead of funding while it is closed
      maps.start(F, () => { renderHolders(); renderNow(); }); renderNow(); renderOthers(); loadDays(); loadFee(); maps.load();
      F.start({ tick: renderNowSoon, status: () => conn.show(F), rest: () => { renderNowSoon(); renderOthers(); if (maps.positions()) { maps.redraw(); renderHolders(); } }, gaps: renderNowSoon, last: loadFee });
      ctx.onCleanup(U.every(10 * 60000, loadDays)); ctx.onCleanup(U.every(5 * 60000, () => maps.load()));   // (the levels: asked for only once a newer file may be there)
      // the accounts, for the wallets of the liquidations and to leave out the trades of those the site does not show
      F.subs = await M.accounts(F.hidden, ctx).catch(() => null); if (ctx.signal.aborted) return;
      M.tape(ctx, F, tape, { note: tapeNote, rows: ROWS }); loadLiq(); ctx.onCleanup(U.every(60000, loadLiq));
    },
  };
})();
