/* MeridianDataHub — Account page: Overview / Live / Performance / Rewards / Predict */
(function () {
  const MD = window.MD; const U = MD.util; const A = MD.api; const AN = MD.analytics; const UI = MD.ui; const C = MD.charts; const h = U.h;

  const TABS = [['overview', 'Overview'], ['live', 'Live'], ['performance', 'Performance'], ['rewards', 'Rewards'], ['predict', 'Predict']];
  const RANGES = [{ v: '24h', label: '24h' }, { v: '7d', label: '7d' }, { v: '30d', label: '30d' }, { v: 'all', label: 'All time' }];

  /** The account as it is now, for figures that end at this moment (AN.upToNow), and its open positions */
  const stateNow = async (sid, ref, o) => {
    const [balances, open] = await Promise.all([A.balances(sid, o), A.openPositions(sid, o)]), ids = Array.from(new Set(open.map((p) => p.productId)));
    return { open, acct: AN.accountState({ balances, positions: open, ref, prices: ids.length ? await A.marketPrices(ids, o) : {} }) };
  };
  // Equity curve flex (js/flex.js): the account's card for a period, from the same series and figures as the Overview tab
  const FLEX_PERIODS = [{ v: '24h', label: '24 hours' }, { v: '7d', label: '7 days' }, { v: '30d', label: '30 days' }, { v: 'all', label: 'All time' }];
  function openFlex(addr, sa, ref) {
    const sid = sa.id, born = sa.createdAt, o = { ttl: 60000 }; const K = MD.cards.make({ U, P: MD.predict }); let posP = null;
    MD.flex.open({
      address: addr, what: 'account', periods: FLEX_PERIODS, period: 'all', shareUrl: A.shareUrl('a', addr),
      build: async (p) => {
        if (!posP) { posP = A.positions(sid, Object.assign({ maxPages: AN.POS_PAGES }, o)); posP.catch(() => { posP = null; }); }   // (one read for every period; one that failed is asked again, not kept for all of them)
        const [perf, rows, positions, { open, acct }, ledger, volumes] = await Promise.all([A.performance(sid).catch(() => null), AN.loadRows(sid, p, born, o), posP, stateNow(sid, ref, { ttl: 5000 }),
          AN.loadSeries(sid, { start: U.now() - U.DAY, resolution: 'hour1', withVolume: false, withUpnl: false, ttl: 5000 }).catch(() => []), p === 'all' ? A.totalVolume(sid, o) : AN.volumeRows(sid, p, born, o)]);
        const live = AN.upToNow({ perf: perfNow(perf), rows, ledger, acct, ms: U.HOUR, iv: '24h' }), x = AN.periodStats(live.perf && live.perf[p], live.rows, { iv: p, createdAt: born, now: live.at });
        const from = AN.appWindow(p, born, live.at).from, volume = p === 'all' ? volumes : U.sum(volumes.filter((b) => b.t >= from), (b) => b.volume);
        const curve = x.curve.map((c) => [Math.round(c.t / 1000), Math.round(c.v * 100) / 100]);
        // the positions of the period: those open now and those closed in it, for all time as the Performance tab counts them, in the
        // list where it is whole. Without the exchange's count, those open or updated since its start (a close is the last update)
        const all = AN.positionStats(positions, ref), ps = p === 'all' ? all : AN.positionStats(positions.filter((q) => U.num(q.size) !== 0 || U.num(q.updatedAt) >= x.from), ref);
        const wr = x.closed == null ? ps.winRate : x.winRate, cut = positions.truncated, n = x.closed == null ? U.fmtNum(ps.count, 0) + (cut ? '+' : '') : U.fmtNum(p === 'all' && !cut ? ps.count : x.closed + open.length, 0), dd = (x.ddFloor && x.ddPct > 0 ? '≥ ' : '') + U.fmtDd(x.ddPct), wrTxt = wr == null ? '—' : U.fmtPct(wr, { dp: 0 });
        const style = all.style && all.style !== '—' ? all.style : null;
        return {
          kind: 'perps', address: addr, period: FLEX_PERIODS.find((q) => q.v === p).label, pnl: x.pnl, roi: x.roi, curve, periodRange: K.range(curve[0][0] * 1000, curve[curve.length - 1][0] * 1000),
          stats: [['Win rate', wrTxt], ['Max drawdown', dd], ['Volume', U.fmtUsd(volume, { compact: true })], ['Positions', n]],
          statsHidden: [['Win rate', wrTxt], ['Max drawdown', dd], ['Positions', n], ['Style', style || '—']],
          // a named wallet (AN.KNOWN: Meridian's own accounts, the market maker) or the exchange's own account is not a
          // trader, as on the share card
          footRight: (AN.known({ account: addr }) ? AN.known({ account: addr }).label + ' · ' : AN.exchangeAccount({ sid }) ? 'Exchange account · ' : style ? style + ' trader · ' : '') + 'since ' + K.date(sa.createdAt),
        };
      },
    });
  }
  const METRICS = [{ v: 'pnl', label: 'PnL' }, { v: 'volume', label: 'Volume' }, { v: 'balance', label: 'Balance' }, { v: 'equity', label: 'Equity' }, { v: 'funding', label: 'Funding' }, { v: 'fees', label: 'Fees' }];

  // a tab's own context: aborted when the tab or the page is left; a cleanup registered after that runs at once
  const child = (ctx) => { const ac = new AbortController(); const c = { signal: ac.signal, cleanup: [], onCleanup(f) { if (ac.signal.aborted) { try { f(); } catch (_) {} } else this.cleanup.push(f); }, abort() { ac.abort(); this.cleanup.splice(0).forEach((f) => { try { f(); } catch (_) {} }); } }; ctx.onCleanup(() => c.abort()); ctx.signal.addEventListener('abort', () => ac.abort()); return c; };
  const isAbort = (e) => e && e.name === 'AbortError';
  // the funding charges read so far, by account and range (the last 40): what is over 6 hours old never changes, so a
  // reload or another visit asks for the newest windows only (A.fundingCharges, o.cache)
  const CHARGES = new Map();
  const chargeCache = (sid, range) => { const k = sid + '|' + range; return { get: () => CHARGES.get(k), set: (_, v) => { CHARGES.delete(k); CHARGES.set(k, v); if (CHARGES.size > 40) CHARGES.delete(CHARGES.keys().next().value); } }; };
  /** "#/account" with nothing selected yet: search box, favorites, and pointers to the places that list accounts. */
  function pickAccountCard() {
    const input = h('input.input', { placeholder: 'Wallet address (0x…) or subaccount ID', autocomplete: 'off', spellcheck: 'false', style: { flex: '1', minWidth: '240px' } });
    const err = h('div.small.neg', { style: { minHeight: '18px', marginTop: '6px' } });
    const btn = h('button.btn', { type: 'submit' }, U.icon('search'), 'Open');
    const form = h('form', { onsubmit: async (e) => { e.preventDefault(); err.textContent = ''; btn.disabled = true; const r = await MD.search(input.value); btn.disabled = false; if (r.error) err.textContent = r.error; } }, h('div.row.wrap', { style: { gap: '8px' } }, input, btn));
    const favs = U.favorites.list();
    return h('div.stack',
      h('div.card', h('h2', { style: { marginBottom: '6px' } }, 'Open an account'), h('p.muted', { style: { margin: '0 0 12px', maxWidth: '640px' } }, 'Every Meridian account is public. Paste a wallet address or a subaccount ID to see its equity, positions, orders, fills, performance and rewards.'), form, err),
      favs.length ? h('div.card.tight', h('div.card-head', h('h2', 'Favorites')), h('div', { style: { padding: '6px 8px' } }, favs.slice(0, 12).map((f) => h('a.btn.sm.ghost', { href: U.accountUrl(f.address, f.subaccountId), style: { margin: '2px' } }, U.icon('star'), f.label || U.shortAddr(f.address, 4))))) : null,
      h('div.card', h('h3', { style: { marginBottom: '8px' } }, 'Find accounts'), h('div.row.wrap', { style: { gap: '6px' } },
        h('a.btn.sm', { href: '#/leaderboard' }, U.icon('trophy'), 'Leaderboard'), h('a.btn.sm', { href: '#/copytrade' }, U.icon('users'), 'Copyable leaders'), h('a.btn.sm', { href: '#/dashboard' }, U.icon('grid'), 'Dashboard trade tape'))));
  }
  const tickerOf = (ref, pid) => (ref.byId[pid] ? ref.byId[pid].displayTicker : U.shortAddr(pid, 4));
  const tickOf = (ref, pid) => (ref.byId[pid] ? ref.byId[pid].tickSize : null);
  // sizes at the market's lot-size decimals, padded, as Meridian's app shows them (U.fmtQty)
  const lotOf = (ref, pid) => (ref.byId[pid] ? ref.byId[pid].lotSize : null);
  const baseOf = (prod) => prod.baseTokenName || String(prod.displayTicker || '').split('-')[0];
  /** Meridian's margin ratio (AN.marginRatio) as its app prints it */
  const mrTxt = (x) => (x == null ? '—' : x >= 1 ? '100%+' : U.fmtPct(x * 100, { dp: 2 }));

  // Tooltips the Overview's tiles and the Performance tab share: what each figure of Meridian's Trade Stats counts, in its words
  const PNL_TITLE = 'As Meridian\'s Trade Stats (Net P&L): what the account made, unrealized PnL, funding and all fees included (those of withdrawals too), the money deposited or withdrawn left out.';
  const TWR_TITLE = 'As Meridian\'s Trade Stats (Trading Return): each hour\'s return on the money then in the account, compounded, so the money deposited or withdrawn is neither a gain nor a loss; the fee of a withdrawal is a loss.';
  const DD_TITLE = 'As Meridian\'s Trade Stats: the largest fall of the trading return from an earlier peak, measured at the end of each hour. Money withdrawn does not count as one, the fee of a withdrawal does.';
  const WIN_TITLE = 'As Meridian\'s Trade Stats: the share of the closed positions that made money or broke even, funding and all fees counted.';
  /** The exchange works those figures out about every five minutes: an answer that has stood still for a quarter of an hour is
   *  none any more, and the site works them out itself (AN.periodStats) */
  const perfNow = (perf) => (perf && U.now() - perf.at < 15 * 60000 ? perf : null);
  /** What the tooltips say where it did. every: the time between two points of the history they come from */
  const OWN = '\n\nThe exchange gave no figures of its own just now: worked out by the site from its history, ';
  const ownNote = (perf) => (perf ? '' : OWN + 'by the same definition.'), ownTwrNote = (perf, x, every) => (perf ? '' : OWN + (x.exact ? 'by the same definition.' : `one return for each ${every} instead of for each hour, so it is an estimate.`));
  const ownDdNote = (perf, x, every) => (perf ? '' : OWN + (x.ddFloor ? `read once for each ${every} instead of for each hour: the real one is this or larger.` : 'by the same definition.'));
  /** When the largest fall began and ended, as the exchange dates it ("Dec 16 – Dec 25") */
  const fallDates = (p) => (p && p.dd > 0 && p.peak && p.trough ? Array.from(new Set([p.peak, p.trough].map(U.fmtDateShort))).join(' – ') : null);
  /** What a sum of fees is made of, where it is not trading fees alone: "$1.71 trading · $0.13 position (mPerps) · $8.00 for withdrawals" */
  const feeSplit = (...sums) => (sums.slice(1).some((v) => Math.abs(v) > 0.005) ? ['trading', 'position (mPerps)', 'for withdrawals'].map((what, i) => (Math.abs(sums[i]) > 0.005 ? U.fmtUsd(sums[i]) + ' ' + what : '')).filter(Boolean).join(' · ') : null);
  /** The funding and position fees charged to the open positions and not settled yet, which that PnL leaves out until then */
  const owedNote = (owed) => (Math.abs(owed) >= 0.01 ? `\n\nNot in it yet: ${fmtS(-owed)} of funding and position fees charged to the open positions, which count when they settle.` : '');
  const withTitle = (el, title) => { if (title) el.title = title; return el; };
  const fmtS = (v) => U.fmtUsd(v, { sign: true });

  /** table with cursor-based server paging */
  function cursorTable({ fetchPage, cols, empty, pageSize = 25, onRow, phone }) {
    const wrap = h('div');
    let page = 1, cursors = [null], hasNext = false, rows = [], loading = false;
    const render = () => U.replace(wrap, UI.table({ cols, rows, empty, onRow, phone }), UI.cursorPager({ page, hasNext, count: rows.length, loading, onPrev: () => go(page - 1), onNext: () => go(page + 1) }));
    const go = async (p) => {
      if (p < 1) return; loading = true; render();
      try {
        const r = await fetchPage(cursors[p - 1], pageSize);
        rows = r.rows; hasNext = r.hasNext; page = p;
        if (r.hasNext && cursors.length === p) cursors.push(r.nextCursor);
      } catch (e) { if (isAbort(e)) return; rows = []; hasNext = false; U.replace(wrap, UI.error(e, () => go(p))); loading = false; return; }
      loading = false; render();
    };
    go(1);
    wrap.reload = () => { cursors = [null]; go(1); };
    return wrap;
  }

  // column tooltips shared by the Overview's and the Live tab's open positions
  const UPNL_TITLE = 'As Meridian\'s app (its P&L column): (oracle price − entry) × size, before funding and fees, and in brackets its P&L %, the price move since the entry (a fall, for a short) with no leverage in it. Hover or tap a cell for the site\'s net figure: the funding charged since the position\'s last fill and not settled yet (received +, paid −; the unsettled part of the Funding column) and the unsettled mPerp position fees counted too, the amount that counts in equity.';
  const RPNL_TITLE = 'Gross PnL booked on partial closes of this position, before fees and funding (Positions history shows its Closed PnL)';
  const FUND_TITLE = 'Funding since the position opened (received +, paid −), as Meridian\'s app shows it: settled into the balance at its fills, plus charged every hour since its last fill and not settled yet. The unsettled part counts in equity and in the site\'s net unrealized figure, not in Meridian\'s P&L. Hover or tap a cell for the split';
  // an open position's funding since it opened: settled at its fills (fundingAccruedUsd) and charged since its last fill,
  // not settled yet (fundingUsd, the row's funding); both fields are positive when paid
  const fundCell = (r) => {
    const settled = -U.num(r.p.fundingAccruedUsd), unsettled = -U.num(r.funding);
    return h('span', { title: `Settled into the balance at its fills: ${U.fmtUsd(settled, { sign: true, dp: 2 })}\nSince its last fill, not settled yet: ${U.fmtUsd(unsettled, { sign: true, dp: 2 })} (in equity and the site's net unrealized figure)` }, U.pnlEl(settled + unsettled));
  };
  const pfeeTitle = (ref) => 'Position fees since the position opened (paid −), as Meridian\'s app shows them: ' + AN.mperpText('the isolated markets', ref.products) + ' charge them, crypto perps do not. Settled into the balance at its fills, plus charged since its last fill and not settled yet (that part counts in equity). Hover or tap a cell for the split; the Position fees tab lists every charge';
  // an open position's mPerp position fees since it opened, as the app's Position Fee column: settled at its fills
  // (positionFeeAccruedUsd) and charged since its last fill (positionFeeUsd, the row's positionFee); positive when paid
  const pfeeCell = (r) => {
    const settled = -U.num(r.p.positionFeeAccruedUsd), unsettled = -U.num(r.positionFee);
    if (!settled && !unsettled && r.prod && r.prod.marginMode === 'CROSS') return h('span.dim', { title: 'Crypto perps charge no position fee' }, '—');
    return h('span', { title: `Settled into the balance at its fills: ${U.fmtUsd(settled, { sign: true, dp: 2 })}\nSince its last fill, not settled yet: ${U.fmtUsd(unsettled, { sign: true, dp: 2 })} (in equity)` }, U.pnlEl(settled + unsettled));
  };
  // Meridian's P&L and P&L % (gross, the price move); the site's net figure and its return on initial margin in the tooltip
  const upnlCell = (r) => h('span', { title: `Site's net figure incl. unsettled funding and position fees: ${fmtS(r.net)}` + (r.roe != null ? `\nIts return on initial margin: ${U.fmtUsd(r.net)} ÷ (${U.fmtUsd(r.notional)} ÷ ${r.lev}×) = ${U.fmtPct(r.roe, { sign: true, dp: 1 })}` : '') },
    U.pnlEl(r.upnl), r.pnlPct != null ? h('span.dim.xs', ' (' + U.fmtPct(r.pnlPct, { sign: true, dp: 2 }) + ')') : null);
  const TPSL_TITLE = 'As Meridian\'s app: the trigger prices of the take profit and the stop loss set on the whole position (the nearest of each kind when there are several), and the take profits and stop losses set on part of it counted ("Partial"). Hover or tap a cell for the site\'s nearest exit levels: every stop or reduce-only order, whole or partial, with its distance from the mark and its PnL.';
  /** an exit level of AN.attachStops in words: price, how much, how it was placed, distance from the mark, PnL there */
  const exitTxt = (e, r) => U.fmtPrice(e.price, r.prod.tickSize) + (e.qty != null ? ' for ' + U.fmtQty(e.qty, r.prod.lotSize) : ' for the whole position')
    + (e.kind === 'limit' ? ', a reduce-only limit' : e.trigger === 'last' ? ', a stop on the last price' : '') + (e.oco ? ', OCO' : '')
    + (e.distPct != null ? ' · ' + U.fmtPct(e.distPct, { sign: true, dp: 1 }) + ' from the mark' : '') + ' · ' + fmtS(e.pnl) + ' at the level before fees';
  /** TP / SL as Meridian's app (AN.appTpSl): the whole-position take profit / stop loss and the partial ones counted; the
   *  site's nearest exit levels (stops and reduce-only limits, whole or partial: AN.attachStops) in the tooltip */
  const tpslCell = (r) => {
    // the stop orders could not be read (and none were read before): "—" would say there are none
    if (r.stopsUnknown) return h('span.dim', { title: 'The stop orders of this account could not be read: whether this position has a take profit or a stop loss is not known' }, '?');
    const near = (label, list) => (list && list.length ? `Nearest ${label}: ${exitTxt(list[0], r)}` + (list.length > 1 ? ` (+${list.length - 1} more)` : '') : `No ${label}`);
    const title = 'The site\'s nearest exit levels, from stop and reduce-only orders, whole or partial:\n' + near('take profit', r.tp) + '\n' + near('stop loss', r.sl);
    const whole = r.appTp != null || r.appSl != null;
    if (!whole && !r.partialTpSl) return h('span.dim', { title }, '—');
    const px = (v, cls) => (v == null ? h('span.dim', '—') : h('span', { class: cls }, U.fmtPrice(v, r.prod.tickSize)));
    return h('div.tpsl', { title }, whole ? h('div', px(r.appTp, 'pos'), h('span.dim', ' / '), px(r.appSl, 'neg')) : null, r.partialTpSl ? h('div.xs.dim', 'Partial: ' + r.partialTpSl) : null);
  };
  /** liquidation price cell — / none: no price, or a long the pool keeps above maintenance even at zero */
  const liqCell = (r) => {
    if (r.liqPrice == null) return '—';
    if (r.long && r.liqPrice <= 0) return h('span.dim', { title: 'The pool stays above its maintenance margin even at a price of zero' }, 'none');
    return h('span', U.fmtPrice(r.liqPrice, r.prod.tickSize), h(r.distPct < 15 ? 'span.xs' : 'span.xs.dim', UI.liqTone(r.distPct), ' ' + (r.distPct > 500 ? '>500%' : U.fmtPct(r.distPct, { dp: 1 }))));
  };
  const flags = (o, tick) => {
    const f = []; const m = AN.orderMeta(o);
    if (m.stop) f.push(m.kind + ' @' + U.fmtPrice(o.stopPrice, tick) + (m.trigger === 'last' ? ' (last)' : ''));
    if (o.reduceOnly) f.push('RO'); if (o.postOnly) f.push('PO'); if (o.close) f.push('CLOSE');
    if (m.oco) f.push('OCO'); else if (m.oto) f.push('OTO');
    if (o.timeInForce && o.timeInForce !== 'GTD') f.push(o.timeInForce);
    return f.join(' · ');
  };
  // why an order ended unfilled (Meridian's rejectedReason, on canceled orders as well as rejected ones), in words where the
  // name leaves no doubt, otherwise as Meridian names it
  const REASONS = {
    InsufficientBalance: 'not enough balance', ImmediateMatchPostOnly: 'post-only, and it would have matched at once',
    OrderIncreasesPosition: 'reduce-only, and it would have added to the position', UnfilledImmediateOrCancel: 'immediate-or-cancel: the part not filled at once',
    UnfilledFillOrKill: 'fill-or-kill: it could not fill in full at once', UnfilledMarketOrder: 'a market order: the part not filled',
    MarketOrderReachedMaxSlippage: 'the market order reached its slippage limit', QuantityAboveMaximum: 'larger than the market\'s largest order',
    Liquidation: 'the account was liquidated', SignerRevoked: 'the signer that placed it was revoked', AccountSuspended: 'the account is suspended',
    ExchangeSuspended: 'the exchange was suspended', OcoFilled: 'the other order of its OCO pair filled', CausesImmediateLiquidation: 'it would have liquidated the account at once',
    InstrumentOpenValueCapExceeded: 'the market\'s open-interest cap', RiskLimitExceeded: 'a risk limit', DuplicateSameSideOco: 'an OCO order on the side of one already there',
    TriggerCanceled: 'its trigger was canceled',
  };
  const reasonTxt = (r) => (r ? REASONS[r] || r.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase() : null);
  // an order's OCO / OTO group (groupId): the other orders of it still active, in the flags' tooltip
  const groupNote = (o, list, ref) => {
    if (!o.groupId) return null;
    const others = (list || []).filter((x) => x.groupId === o.groupId && x.id !== o.id);
    const m = AN.orderMeta(o), kind = m.oco ? 'OCO' : m.oto ? 'OTO' : 'contingency';
    return `In an ${kind} group` + (others.length ? ' with: ' + others.map((x) => { const xm = AN.orderMeta(x); return (xm.stop ? xm.kind + ' @' + U.fmtPrice(x.stopPrice, tickOf(ref, x.productId)) : x.type.toLowerCase() + (U.num(x.price) ? ' @' + U.fmtPrice(x.price, tickOf(ref, x.productId)) : '')); }).join(', ') : ' (no other order of it is active)');
  };
  const orderCols = (ref, list) => [
    { key: 'm', label: 'Symbol', render: (r) => UI.marketCell(tickerOf(ref, r.productId)) },
    { key: 'side', label: 'Side', render: (r) => U.sideEl(r.side) },
    { key: 'type', label: 'Type', render: (r) => { const m = AN.orderMeta(r); return m.stop ? h('span', m.kind, h('span.dim.xs', ' ' + r.type.toLowerCase())) : r.type; } },
    { key: 'price', label: 'Price', num: true, render: (r) => { const m = AN.orderMeta(r); if (m.stop) return h('span', U.fmtPrice(r.stopPrice, tickOf(ref, r.productId)), h('span.dim.xs', ' trigger')); return U.num(r.price) ? U.fmtPrice(r.price, tickOf(ref, r.productId)) : 'MKT'; } },
    { key: 'qty', label: 'Quantity', num: true, render: (r) => (AN.orderMeta(r).whole ? h('span.dim', 'all') : U.fmtQty(r.quantity, lotOf(ref, r.productId))) },
    { key: 'filled', label: 'Filled', num: true, render: (r) => U.fmtQty(r.filled, lotOf(ref, r.productId)) },
    { key: 'value', label: 'Value', num: true, title: 'Limit price × order quantity', render: (r) => { const v = U.num(r.price) * U.num(r.quantity); return v > 0 ? U.fmtUsd(v) : h('span.dim', '—'); } },
    { key: 'status', label: 'Status', render: (r) => UI.chip(r.status, r.status === 'NEW' ? 'accent' : r.status === 'PENDING' ? 'amber' : r.status === 'FILLED_PARTIAL' ? 'blue' : '') },
    { key: 'flags', label: 'Flags', render: (r) => h('span.dim.small', { title: groupNote(r, list, ref) }, flags(r, tickOf(ref, r.productId))) },
    { key: 'created', label: 'Created', render: (r) => h('span.dim', U.fmtDateTimeS(r.createdAt)) },
  ];
  // ---- the Live tab's transfers and liquidations: a REST transfer row and the WebSocket's TokenTransfer and
  // SubaccountLiquidation events (Meridian's docs: WebSocket, Account Events) as one kind of feed item ----
  const transferItem = (r) => ({ id: r.id, kind: 'transfer', t: U.num(r.createdAt), typ: r.type, st: r.status, amt: r.amount, fee: r.fee, token: r.tokenName, toToken: r.toTokenName || null, eid: U.num(r.lzDestinationEid) || 0, tx: r.finalizedTransactionHash || r.initiatedTransactionHash || null });
  const wsTransferItem = (m) => { const d = (m && m.data) || {}; return { id: d.id, kind: 'transfer', t: U.num(d.t || (m && m.t)), typ: d.typ, st: d.st, amt: d.amt, fee: d.fee, token: d.tName, toToken: d.toTName || null, eid: U.num(d.lzEid) || 0, tx: d.finTx || d.iniTx || null }; };
  // a liquidation closes every position of one margin pool: each with its ticker, the mark price then and its size
  // (negative: a short)
  const wsLiqItem = (m) => { const d = (m && m.data) || {}; const t = U.num(d.t || (m && m.t)); return { id: 'liq|' + t, kind: 'liq', t, positions: (d.d || []).map((x) => ({ ticker: x.s, px: x.px, sz: U.num(x.sz) })) }; };
  /** An event onto the feed (newest first, 50 kept): a transfer already listed, whose status changed, is updated where it is. */
  const pushEvent = (list, it) => {
    const i = it.id ? list.findIndex((x) => x.id === it.id) : -1;
    if (i >= 0) { const copy = list.slice(); copy[i] = Object.assign({}, list[i], it, { newAt: Date.now() }); return copy; }
    return [Object.assign({ newAt: Date.now() }, it)].concat(list).slice(0, 50);
  };
  const STATUS_CHIP = { NEW: 'accent', PENDING: 'amber', FILLED_PARTIAL: 'blue', FILLED: 'green', REJECTED: 'red' };
  /** Every order of the account, newest first (Order history): the open orders' columns without the value, the status
   *  with Meridian's reason under it, who placed the order (the wallet itself or one of its linked signers: sigs, by
   *  address) and its last change */
  const historyCols = (ref, owner, sigs) => orderCols(ref).filter((c) => c.key !== 'value').map((c) => (c.key !== 'status' ? c : {
    key: 'status', label: 'Status', title: 'The order\'s status and, for one that ended unfilled, Meridian\'s reason',
    render: (r) => h('div', UI.chip(r.status, STATUS_CHIP[r.status] || ''), r.rejectedReason ? h('div.xs.dim', { title: 'Meridian\'s reason: ' + r.rejectedReason }, reasonTxt(r.rejectedReason)) : null),
  })).concat([
    { key: 'by', label: 'Placed by', title: 'The wallet itself, or one of its linked signers: the Meridian app\'s trading session key, or an API key', render: (r) => {
      const s = String(r.sender || '').toLowerCase(); if (!s) return h('span.dim', '—');
      if (s === owner) return h('span.dim', 'the wallet');
      const sg = sigs[s];
      return h('span', { title: 'Signer ' + s + (sg && sg.status ? ' · ' + sg.status.toLowerCase() : '') }, sg ? (sg.name ? sg.name + ' · ' : '') + (sg.category === 'API' ? 'API key' : sg.category === 'TRADE_SESSION' ? 'trading session' : 'linked signer') : 'signer ' + U.shortAddr(s, 4));
    } },
    { key: 'upd', label: 'Last change', render: (r) => h('span.dim', U.fmtDateTimeS(r.updatedAt)) },
  ]);

  MD.router.pages.account = {
    reasonTxt, transferItem, wsTransferItem, wsLiqItem, pushEvent, toClaim,   // tests/account-page.test.mjs
    async mount(root, route, ctx) {
      const page = h('div.page');
      root.appendChild(page);
      MD.setTopbar('Account');
      // a path-style link (/account/<address>, as /a/<address> is) opens that address; another segment is no account (both
      // fell back to the last account seen in this browser without a word)
      let seg = (route.path.split('/')[2] || '').trim(); try { seg = decodeURIComponent(seg); } catch (_) {}
      if (seg && !route.params.address) {
        if (U.isAddress(seg)) { MD.router.go(U.accountUrl(seg.toLowerCase(), route.params.sub), { replace: true }); return; }
        U.replace(page, h('div.card', h('div.error', 'Invalid address. Enter a 0x wallet address (40 hex characters) or a subaccount ID.'))); return;
      }
      let addr = (route.params.address || '').trim().toLowerCase();
      const subParam = route.params.sub;
      if (!addr && !subParam) {
        // nothing asked for: reopen the last account seen in this browser, else offer a way to pick one
        const last = U.storage.get('md.lastAccount', null);
        if (last && U.isAddress(last.address) && !U.isExcluded(last.address)) { MD.router.go(U.accountUrl(last.address, last.sub), { replace: true }); return; }
        U.replace(page, pickAccountCard());
        return;
      }
      U.replace(page, UI.loading('Loading the account…'));   // (a slow exchange left the page without a word)
      let subs = [];
      try {
        if (!addr && subParam && U.isUuid(subParam)) {
          const sa = await A.subaccount(subParam, ctx); addr = String(sa.account || '').toLowerCase();
          if (U.isAddress(addr) && !U.isExcluded(addr) && !ctx.signal.aborted) { MD.router.setParams({ address: addr }, { silent: true }); MD.rememberAccount(addr, subParam); document.title = 'Account ' + U.shortAddr(addr, 4) + ' · MeridianDataHub (unofficial)'; }
        }
        if (!U.isAddress(addr)) { U.replace(page, h('div.card', h('div.error', 'Invalid address. Enter a 0x wallet address (40 hex characters) or a subaccount ID.'))); return; }
        if (U.isExcluded(addr)) { U.replace(page, h('div.card', h('div.empty', 'This account is not shown on this site.'))); return; }   // U.EXCLUDED
        subs = await A.subaccountsOf(addr, ctx);
      } catch (e) { if (isAbort(e)) return; U.replace(page, UI.error(e, () => MD.router.reload())); return; }
      if (!subs.length) {
        const predictLine = h('div.small', { style: { marginTop: '8px' } });
        U.replace(page, h('div.card', h('div.empty', h('div', { style: { marginBottom: '8px' } }, 'No Meridian perps subaccounts are registered for ', h('span.addr', addr), '.'), h('div.small', 'Perps accounts appear here once the wallet has deposited on ', h('a', { href: A.APP_URL, target: '_blank', rel: 'noopener' }, 'app.meridian.xyz'), '. ', h('a', { href: U.explorerAddr(addr), target: '_blank', rel: 'noopener' }, 'View on explorer')), predictLine)));
        // Predict has wallets of its own: this address may be one (a smart account; its owner holds the perps account),
        // or own one with predictions, or bet directly
        (async () => {
          const W = MD.predict.wallets; const a = addr.toLowerCase();
          const r = await W.resolve(a).catch(() => ({ owner: null, wallet: null, isWallet: false }));
          if (ctx.signal.aborted) return;
          const btn = (w) => h('a.btn.sm', { href: '#/predict/bettor?address=' + w, style: { marginLeft: '4px' } }, U.icon('target'), 'Open the bettor page');
          if (r.isWallet) { U.replace(predictLine, 'This is a Meridian Predict wallet: the smart account the Meridian app places predictions from, owned by ', h('a.addr', { href: U.accountUrl(r.owner, null, 'predict'), title: r.owner }, U.shortAddr(r.owner, 6)), ' (its perps account, if it has one, is under that address).', btn(a)); return; }
          for (const w of [r.wallet, a].filter(Boolean)) {
            if (!(await W.hasActivity(w, { signal: ctx.signal }).catch(() => false)) || ctx.signal.aborted) continue;
            U.replace(predictLine, w === a ? 'It does have Meridian Predict activity.' : h('span', 'It has Meridian Predict activity through its Predict wallet ', h('span.addr', { title: w }, U.shortAddr(w, 6)), '.'), btn(w));
            return;
          }
          // a linked signer signs for an account without being one (Meridian's record of it does not say whose)
          const sg = await A.signerByAddress(a, ctx).catch(() => null);
          if (sg && !ctx.signal.aborted) U.replace(predictLine, `It is a linked signer: ${sg.category === 'API' ? 'an API key' : sg.category === 'TRADE_SESSION' ? 'a trading session key of the Meridian app' : 'a signing key'}${sg.name ? ' named "' + sg.name + '"' : ''} (${String(sg.status || '').toLowerCase()}${sg.linkedAt ? ', linked ' + U.fmtDate(sg.linkedAt) : ''}${sg.expiresAt ? ', expires ' + U.fmtDate(sg.expiresAt) : ''}) that signs for a Meridian account; Meridian's API does not say whose.`);
        })().catch(() => {});
        return;
      }
      const sa = subs.find((s) => s.id === subParam) || subs[0];
      // a sub= of another wallet (or none): the link names the subaccount shown, not the one asked for
      if (sa.id !== subParam && !ctx.signal.aborted) MD.router.setParams({ sub: sa.id }, { silent: true });
      const fav = { address: addr, subaccountId: sa.id };
      let ref;
      try { [ref] = await Promise.all([A.ref(ctx), U.clockSoon]); } catch (e) { if (isAbort(e)) return; U.replace(page, UI.error(e, () => MD.router.reload())); return; }

      // ---- topbar header ----
      const subSel = h('select', { 'aria-label': 'Subaccount', onchange: (e) => MD.router.navigate('/account', { address: addr, sub: e.target.value, tab: route.params.tab || 'overview' }) }, subs.map((s) => h('option', { value: s.id, selected: s.id === sa.id }, U.subLabel(s, subs))));
      // the UTC day, like the flex card, the share card and the all-time curve's first day
      const since = { text: U.fmtDayUTC(sa.createdAt).replace(' (UTC day)', ' UTC'), title: 'Subaccount created ' + new Date(U.num(sa.createdAt)).toISOString().replace('T', ' ').slice(0, 16) + ' UTC'
        + (sa.createdBlockNumber ? ' · created in Robinhood Chain block ' + sa.createdBlockNumber : '') + (sa.registeredBlockNumber ? ', registered in block ' + sa.registeredBlockNumber : '') };
      const head = h('div.acct-head',
        h('span.addr-box', h('span', { title: addr }, U.shortAddr(addr, 6)), U.copyBtn(addr)),
        UI.starBtn(fav, 'btn icon'),
        h('span.subsel', h('span.wide-only', 'sub:'), subSel),
        h('a.btn.sm.ghost', { href: '#/tax?address=' + encodeURIComponent(addr) + '&sub=' + encodeURIComponent(sa.id), title: 'Tax center for this account' }, U.icon('receipt'), 'Tax'),
        h('a.btn.sm.ghost.explorer', { href: U.explorerAddr(addr), target: '_blank', rel: 'noopener', title: 'Robinhood Chain explorer' }, U.icon('external'), 'Explorer'),
        // Share and Flex keep their place where the topbar is short of room; Explorer goes there
        h('button.btn.sm.ghost.share', { 'aria-label': 'Share', title: 'Copy a share link: Discord, X, Telegram and the like show this account\'s card with its PnL', onclick: () => { U.copyText(A.shareUrl('a', addr), 'Share link copied · it shows a preview card'); } }, U.icon('copy'), h('span.lbl', 'Share')),
        h('button.btn.sm.ghost.share', { 'aria-label': 'Flex', title: 'Equity curve flex: this account\'s PnL card, to download, copy or post', onclick: () => openFlex(addr, sa, ref) }, U.icon('trophy'), h('span.lbl', 'Flex')),
        h('span.dim.small.nowrap.since', { title: since.title }, 'since ' + since.text));   // (a phone has it in the Overview's first card)
      // up to 1150 px the topbar has no room for the header's controls, so the header sits in the page above the tabs instead
      // (the topbar cut it off there: Share, Flex and Explorer hidden, the subaccount picker cut short)
      const headSlot = h('div.acct-head-slot');
      const narrow = window.matchMedia('(max-width: 1150px)');
      let slotted = null;   // (moved only when its place changes: a phone's keyboard resizes the window, and a part moved loses the focus)
      const placeHead = () => { if (slotted === narrow.matches) return; slotted = narrow.matches; if (slotted) { headSlot.appendChild(head); MD.setTopbar('Account'); } else { MD.setTopbar(head, 'Account ' + U.shortAddr(addr, 4)); } };
      placeHead(); narrow.addEventListener('change', placeHead); window.addEventListener('resize', placeHead); ctx.onCleanup(() => { narrow.removeEventListener('change', placeHead); window.removeEventListener('resize', placeHead); });
      // (its card is the all-time PnL of one subaccount: another tab or range is lost there, and of a wallet with several it shows the one
      // with the most volume, which need not be the one on the page)
      const plain = { address: addr, sub: subs[0].id, tab: 'overview', range: 'all', metric: 'pnl' };
      MD.router.shareAs(ctx, (r) => (subs.length === 1 && r.name === 'account' && Object.entries(r.params).every(([k, v]) => k === 'table' || v.toLowerCase() === plain[k]) ? A.shareUrl('a', addr) : null));   // (which of the lower tables is open is no part of the card)

      // ---- tabs ----
      let tab = TABS.some((t) => t[0] === route.params.tab) ? route.params.tab : 'overview';
      const tabBody = h('div.tab-body');
      const tabsEl = UI.tabs({ items: TABS, value: tab, onPick: (v) => show(v), label: 'Account sections', panel: tabBody });
      U.replace(page, h('div.stack', headSlot, tabsEl, tabBody));
      let tabCtx = null;
      const state = { addr, sa, subs, ref, fav, since };
      function show(v) {
        tab = v; MD.router.setParams({ tab: v }, { silent: true });
        tabsEl.set(v);
        if (tabCtx) tabCtx.abort();
        const cx = (tabCtx = child(ctx));
        // each tab renders into an element of its own: a tab left while it loads (its reads' failures caught as empty
        // lists) finishes into that, off the page, instead of over the tab the reader picked
        const pane = h('div');
        U.replace(tabBody, pane);
        const fn = { overview: mountOverview, live: mountLive, performance: mountPerformance, rewards: mountRewards, predict: mountPredict }[v];
        fn(pane, state, cx).catch((e) => { if (!isAbort(e) && tabCtx === cx) { console.error(e); U.replace(pane, UI.error(e, () => show(v))); } });
      }
      state.showTab = show;   // lets a tab switch to another one without reloading the page
      show(tab);
    },
  };

  // =====================================================================
  // Overview
  // =====================================================================
  async function mountOverview(el, st, cx) {
    const { sa, ref, since } = st;
    const sid = sa.id;
    const q = MD.router.parse().params;   // a hand-edited link with an unknown range or metric falls back rather than failing the tab
    let range = RANGES.some((r) => r.v === q.range) ? q.range : 'all';
    let metric = METRICS.some((m) => m.v === q.metric) ? q.metric : 'pnl';
    let cumulative = U.storage.get('md.chart.cum', true);

    const stateCard = h('div.card.state-card', UI.loading('Loading account state…'));
    const chartCanvas = h('canvas');
    const chartBox = h('div.chart-box', h('div.watermark', 'MeridianDataHub'), chartCanvas);
    const tiles = h('div.stats.four'), sinceLine = h('div.dim.xs', { style: { margin: '10px 0 8px', flex: 'none' } });   // eight figures of the range, and since when they count
    const metricSeg = UI.seg(METRICS, metric, (v) => { metric = v; MD.router.setParams({ metric: v }, { silent: true }); drawChart(); }, 'sm');
    const cumBox = UI.checkbox('Cumulative', cumulative, (v) => { cumulative = v; U.storage.set('md.chart.cum', v); drawChart(); });
    const rangeSeg = UI.seg(RANGES, range, (v) => { range = v; MD.router.setParams({ range: v }, { silent: true }); loadRange(); }, 'sm');
    const chartCard = h('div.card.chart-fill', h('div.row.wrap', { style: { marginBottom: '12px', flex: 'none' } }, metricSeg, cumBox, h('span.grow'), rangeSeg), chartBox, sinceLine, h('div', { style: { flex: 'none' } }, tiles));
    const tablesCard = h('div.card.tight');
    // auto-refresh of balances / positions / orders (like the reference site's "30s" control), and of the archive series
    // once a balance has moved (reloadSeries)
    const REFRESH = [{ v: 0, label: 'Off' }, { v: 15, label: '15s' }, { v: 30, label: '30s' }, { v: 60, label: '60s' }];
    let refreshSec = U.num(U.storage.get('md.refresh', 30)); let refreshT = null; let lastLoad = 0;
    const updLbl = h('span.dim.small.nowrap', { style: { minWidth: '97px', textAlign: 'right' } });   // (as wide as "updated 48m ago": at 360 px the row broke in two and closed again as the seconds went from 5 to 10, and the chart under it jumped)
    const refreshSeg = UI.seg(REFRESH, refreshSec, (v) => { refreshSec = v; U.storage.set('md.refresh', v); schedule(); }, 'sm');
    const glance = h('div.row.wrap', { style: { gap: '6px', alignItems: 'center' } });   // Predict at a glance (predictGlance)
    // the refresh controls stay together on the right, also when a narrow screen wraps them under the Predict line
    const refreshRow = h('div.row.wrap', { style: { gap: '8px' } }, glance, h('div.row.wrap', { style: { gap: '8px', marginLeft: 'auto', justifyContent: 'flex-end' } }, updLbl, h('span.dim.small.nowrap', 'Auto-refresh'), refreshSeg));
    const overview = h('div.overview', stateCard, chartCard), stack = h('div.stack', refreshRow, overview, tablesCard);
    U.replace(el, stack);
    // on a phone the account's figures come first, that row after them
    const phone = window.matchMedia('(max-width: 720px)');
    const placeRefresh = () => { if (phone.matches) overview.insertBefore(refreshRow, chartCard); else stack.insertBefore(refreshRow, overview); };
    placeRefresh(); phone.addEventListener('change', placeRefresh); cx.onCleanup(() => phone.removeEventListener('change', placeRefresh));
    function schedule() {
      clearTimeout(refreshT);
      if (!refreshSec) return;
      // a hidden tab skips the refresh (and reads at once when it shows again)
      refreshT = setTimeout(async () => { if (cx.signal.aborted) return; if (document.hidden) { missedRefresh = true; schedule(); return; } try { await loadBase(true); } catch (e) { if (isAbort(e)) return; } schedule(); }, refreshSec * 1000);
    }
    let missedRefresh = false;
    const onVis = () => { if (!document.hidden && missedRefresh && !cx.signal.aborted) { missedRefresh = false; loadBase(true).catch(() => {}); } };
    document.addEventListener('visibilitychange', onVis); cx.onCleanup(() => document.removeEventListener('visibilitychange', onVis));
    const updTick = setInterval(() => { if (lastLoad) updLbl.textContent = 'updated ' + U.fmtAgo(lastLoad); }, 5000);
    cx.onCleanup(() => { clearTimeout(refreshT); clearInterval(updTick); });

    // ---- state + tables (base data) ----
    let base = null;
    // the exchange's figures of every range come at their own pace: a slow answer holds up neither the balances nor the
    // positions. Until the first one, or for 4 seconds, the chart and its figures wait for it; one that comes later draws itself
    let given = null, held = true;   // given: its last answer (A.performance); a failed read leaves the one before (perfNow)
    const readGiven = () => { let late = false; const got = A.performance(sid, cx).then((p) => { given = p; }, (e) => { if (isAbort(e)) throw e; }).then(() => { if (late && !cx.signal.aborted) drawChart(); }); got.catch(() => {}); return () => Promise.race([got, U.sleep(4000, cx.signal)]).then(() => { late = true; held = false; }); };
    async function loadBase(refresh) {
      // a failed read of the orders or the stops keeps the list last read (and says so), never an empty one: "Open orders
      // 0" and no TP / SL on a failed refresh read as an account without any
      const failed = [];
      const figures = readGiven();
      const orRead = (p, k) => p.catch((e) => { if (isAbort(e)) throw e; failed.push(k); return base && base[k + 'Read'] ? base[k + 'Read'] : null; });
      const [balances, positions, working0, pending0, vol] = await Promise.all([
        A.balances(sid, cx), A.openPositions(sid, cx), orRead(A.openOrders(sid, cx), 'working'), orRead(A.pendingOrders(sid, cx), 'pending'), A.totalVolume(sid, { signal: cx.signal, ttl: 60000 }).catch(() => null),
      ]);
      const working = working0 || [], pending = pending0 || [];
      // ordersErr: null when both lists were read now; else whether an earlier read stands in for the failed one (old), or
      // nothing is known (unknown), and since when the lists shown are
      const ordersErr = !failed.length ? null : { unknown: !working0 || !pending0, at: base && base.ordersAt };
      const ordersAt = failed.length ? base && base.ordersAt : Date.now();
      const orders = working.concat(pending);
      const pids = Array.from(new Set(positions.map((p) => p.productId)));
      const prices = pids.length ? await A.marketPrices(pids, { signal: cx.signal, ttl: 3000 }) : {};
      const acct = AN.accountState({ balances, positions, ref, prices });
      AN.attachStops(acct.positions, orders); AN.appTpSl(acct.positions, orders);
      if (!pending0) for (const p of acct.positions) p.stopsUnknown = true;
      const sig = balances.map((b) => String(b.tokenAddress).toLowerCase() + ':' + b.amount).sort().join('|');
      if (balSig != null && sig !== balSig) { seriesStale = true; trailTries = 0; }   // a close, partial close, funding settlement, fee or transfer moved a balance
      balSig = sig;
      // and once an hour, five minutes after it (the archive trails): an account that only holds a position moves no balance,
      // but its buckets go on and its funding is charged every hour
      const hourOf = (t) => Math.floor((t - 5 * 60000) / U.HOUR);
      if (series && hourOf(U.now()) > hourOf(series.loadedAt)) seriesStale = true;
      base = { balances, positions, orders, working, pending, workingRead: working0, pendingRead: pending0, ordersErr, ordersAt, acct, vol, prices };
      lastLoad = U.now(); updLbl.textContent = 'updated just now';
      renderState();
      if (refresh) { ttCounts(); if (tt === 'positions' || tt === 'orders') renderTT(); } else renderTables();
      await figures(); drawChart();
      if (refresh && seriesStale) reloadSeries().catch((e) => { if (!isAbort(e)) console.warn('series reload', e); });
    }
    function renderState() {
      const a = base.acct;
      // on a phone these stand first and the others fold behind a line (css .state-card .lo): twelve rows of balances, all of
      // them 0 in most accounts, stood before the chart and the result
      const first = new Set(a.positions.length ? ['Available', 'Margin ratio', 'Open positions', 'If every stop fires', 'Without a stop'] : ['Available', 'Open positions']);
      // what is at risk now: at the stops, and where there is none (not said while the stops are not known)
      const risk = base.pendingRead && a.positions.length ? AN.riskAtStops(a.positions) : null, all = risk && a.equity > 0 ? (risk.change / a.equity) * 100 : null;
      const bare = risk ? risk.open.map(({ r, qty }) => r.ticker + (qty < r.abs * (1 - 1e-9) ? ` (${U.fmtQty(qty, r.prod.lotSize)} of ${U.fmtQty(r.abs, r.prod.lotSize)})` : '')) : [];
      const kv = (k, v, cls, title) => { const lo = first.has(k) ? '' : ' lo'; return [h('span.k', { class: lo.trim(), title: title || null }, k), h('span.v', { class: (cls || '') + lo, title: title || null }, v)]; };
      // a pool's figure is its balance, as Meridian's Balances table shows it under "Equity" (unrealized PnL left out), with
      // its In Use and Available under it; the site's pool equity (balance + its positions' net uPnL) in the tooltip. The
      // ratio is Meridian's: maintenance margin ÷ pool equity, that equity with the net uPnL counted
      const pools = a.pools.map((p) => h('div.pool',
        h('div.name', h('span', p.name === 'USD' ? 'USD (cross)' : p.name + ' (isolated)'),
          h('span.num', { title: `As Meridian's Balances table ("Equity"): the pool's balance, unrealized PnL left out.\nSite's pool equity incl. its positions' unrealized PnL net of unsettled funding and position fees (${fmtS(p.upnl)}): ${U.fmtUsd(p.equity)}` }, U.fmtUsd(p.balance))),
        h('div.bar', h('i', { class: p.marginRatio != null && p.marginRatio > 2 / 3 ? 'bad' : p.marginRatio != null && p.marginRatio > 1 / 3 ? 'warn' : '', style: { width: U.clamp(p.balance > 0 ? (p.used / p.balance) * 100 : 0, 0, 100) + '%' } })),
        h('div.row.xs.dim', { style: { marginTop: '4px', justifyContent: 'space-between' } },
          h('span', { title: 'As Meridian\'s Balances table: the margin in use (the bar: in use ÷ balance) and the margin available, never below 0' }, 'in use ' + U.fmtUsd(p.used, { compact: true }) + ' · available ' + U.fmtUsd(p.available, { compact: true })),
          p.marginRatio != null ? h('span', { title: `Margin ratio, as Meridian's app: maintenance margin ${U.fmtUsd(p.mm)} ÷ pool equity ${U.fmtUsd(p.equity)} (its balance plus its positions' net unrealized PnL). The pool is liquidated at 100%.` }, 'margin ratio ' + mrTxt(p.marginRatio)) : h('span', 'no positions'))));
      const cross = a.pools.find((p) => p.name === 'USD');
      // unrealized PnL as Meridian's app shows it on its account panel (gross); its Trade Equity, like the Equity above,
      // still takes the unsettled funding and position fees off
      const upTitle = `As Meridian's app (Unrealized P&L): the open positions' (oracle price − entry) × size, before funding and fees.\nSite's net figure incl. unsettled funding and position fees: ${fmtS(a.upnl)} (what equity counts above the balance)`;
      U.replace(stateCard,
        h('div.k.dim.small', { title: 'Meridian\'s Trade Equity: the pools\' balances plus unrealized PnL, less the funding and mPerp position fees charged to open positions and not settled yet' }, 'Equity'),
        h('div.big', { class: '' }, U.fmtUsd(a.equity)),
        h('div.small', { style: { marginBottom: '12px' }, title: upTitle }, h('span.dim', 'Unrealized PnL '), U.pnlEl(a.grossUpnl)),
        h('div.kv',
          ...kv('Balance', U.fmtUsd(a.balance)),
          ...kv('Available', U.fmtUsd(a.available), '', 'Margin free for new orders, summed over the pools with each pool counted from 0, as Meridian\'s app does: a pool whose losses exceed its free margin reports less than 0, and nothing is available from it'),
          ...kv('Margin used', U.fmtUsd(a.used)),
          ...kv('Notional', U.fmtUsd(a.notional)),
          ...kv('Leverage', a.leverage != null ? U.fmtNum(a.leverage, 2) + '×' : '—', '', 'Notional ÷ balance, as Meridian\'s app shows the account\'s leverage' + (a.leverageEquity != null ? `. Notional ÷ equity (net unrealized PnL counted): ${U.fmtNum(a.leverageEquity, 2)}×` : '')),
          ...kv('Margin ratio', mrTxt(a.marginRatio), a.marginRatio != null && a.marginRatio > 2 / 3 ? 'neg' : '', 'Maintenance margin ' + U.fmtUsd(a.mm) + ' ÷ equity, over every pool, as Meridian\'s app shows it on the trade page: a pool is liquidated when its own reaches 100%'
            + (cross && cross.marginRatio != null && a.pools.some((p) => p !== cross && p.marginRatio != null) ? `. The cross pool alone (the app's Trade Stats "Cross Margin Ratio"): ${mrTxt(cross.marginRatio)}` : '')),
          ...kv('Open positions', String(a.positions.length)),
          ...kv('Open orders', base.workingRead ? String(base.working.length) : '—', '', base.workingRead ? null : 'The open orders could not be read'),
          ...kv('Stop orders (TP/SL)', base.pendingRead ? String(base.pending.length) : '—', '', base.pendingRead ? null : 'The stop orders could not be read'),
          ...(risk && risk.covered ? kv('If every stop fires', [fmtS(risk.change), all != null ? h('span.dim.xs', ' (' + U.fmtPct(all, { sign: true, dp: 1 }) + ')') : null], U.pnlClass(risk.change), `What the equity moves by from here if the price runs against every open position and its stop losses fill at their triggers, the nearest first: from ${U.fmtUsd(a.equity)} to ${U.fmtUsd(a.equity + risk.change)}. Before slippage and fees: a price that jumps past a stop fills worse. A stop behind the liquidation price is not counted, nor one of an order that has not filled, and a pool loses no more than what is in it: then it is liquidated before its last stop`) : []),
          ...(risk && risk.bare ? kv('Without a stop', U.fmtUsd(risk.bare), '', `Open at the oracle price with no stop loss to end it: ${bare.join(', ')}. It loses with the price until it is closed or liquidated`) : []),
          h('span.sep.lo'),
          ...kv('Volume (all time)', base.vol == null ? '—' : U.fmtUsd(base.vol)),
          h('span.k.ph-only.lo', { title: since.title }, 'Account since'), h('span.day.ph-only.lo', { title: since.title }, since.text)),
        pools.length ? h('div.pools.lo', pools) : h('div.empty.small.lo', 'No balances'),
        h('button.ph-more', { type: 'button', 'aria-expanded': String(stateCard.classList.contains('all')), onclick: (e) => e.currentTarget.setAttribute('aria-expanded', String(stateCard.classList.toggle('all'))) }, U.icon('chevR'), 'Balances, margin and pools'),
        base.ordersErr ? h('div.small', { style: { color: 'var(--amber)', marginTop: '8px' } }, base.ordersErr.unknown ? 'The orders and stops could not be read: their counts and the TP / SL of the positions are not known. ' : 'The last read of the orders and stops failed: those shown are from ' + U.fmtTime(base.ordersErr.at) + '. ',
          h('a', { href: '#', onclick: (e) => { e.preventDefault(); loadBase(true).catch((er) => { if (!isAbort(er)) U.toast('Read failed: ' + er.message); }); } }, 'Try again')) : null);
    }

    // ---- tables ----
    // in the order an account is read (user 10-23: open positions first, then how positions ended): what it holds now
    // (its stops are in the TP / SL column), how its positions ended, what it has waiting; then each fill and each
    // order; then what holding cost; then the money in and out. null: a divider between those groups
    const TT = [['positions', 'Open positions'], ['history', 'Positions history'], ['orders', 'Orders & stops'], null, ['fills', 'Fills history'], ['allorders', 'Order history'], null, ['funding', 'Funding payments'], ['posfees', 'Position fees'], null, ['transfers', 'Deposits, withdrawals & conversions'], ['usde', 'Wallet USDe']];
    // the live tabs' counts, kept current by the refresh
    const ttCount = { positions: () => (base ? base.acct.positions.length : 0), orders: () => (base ? base.orders.length : 0) };
    const ttCounts = () => { for (const [k, f] of Object.entries(ttCount)) { const el = tablesCard.querySelector(`.tabs button[data-v="${k}"] .tab-n`); if (el) el.textContent = f() ? String(f()) : ''; } };
    // the account's linked signers by address, for the Order history's "Placed by" (read once, when that tab opens)
    let sigsP = null;
    const signerMap = () => (sigsP = sigsP || A.signers(sid, cx).then((list) => { const m = {}; for (const s of list) m[String(s.signer).toLowerCase()] = s; return m; }, () => ({})));
    // ---- funding and position-fee payments, as Meridian's Portfolio lists them: every hourly funding charge of the
    // last 30 days and every mPerp position-fee charge of the last 7 days (the archive), newest first; read when the tab
    // opens and kept a minute
    const CHARGE_DAYS = { funding: 30, posfees: 7 };
    const charges = {};   // tab → a read in flight (promise), or {at, rows (null: more than one read holds), err}
    const loadCharges = (k) => {
      const c = charges[k];
      if (c && typeof c.then === 'function') return c;
      if (c && !c.err && U.since(c.at) < 60000) return Promise.resolve(c);
      const start = U.now() - CHARGE_DAYS[k] * U.DAY;
      const p = (k === 'funding' ? A.fundingCharges(sid, start, { signal: cx.signal }) : A.positionFeeCharges(sid, start, { signal: cx.signal }))
        .then((rows) => (charges[k] = { at: Date.now(), rows: rows ? rows.slice().reverse() : null }),
          (e) => { if (isAbort(e)) throw e; return (charges[k] = { at: Date.now(), rows: null, err: e }); });
      charges[k] = p;
      return p;
    };
    const chargePage = { funding: 1, posfees: 1 };
    // charges of $0.00 (a position-fee rate of 0 outside the markets' closures) are hidden unless asked for
    let showZero = false;
    function renderCharges(k) {
      const c = charges[k];
      if (!c || typeof c.then === 'function') {
        U.replace(ttBody, UI.loading('Reading the archive…'));
        loadCharges(k).then(() => { if (tt === k && !cx.signal.aborted) renderCharges(k); }, () => {});
        return;
      }
      if (!c.rows) { U.replace(ttBody, UI.error(c.err || 'More charges than one read holds: the list would be incomplete', () => { delete charges[k]; renderCharges(k); })); return; }
      const fund = k === 'funding';
      // the archive's charge is positive when paid: a payment is its negative, as the app shows it
      const pay = (r) => -U.num(fund ? r.fundingCharge : r.positionFeeCharge);
      const paid = U.sum(c.rows, (r) => Math.min(0, pay(r))), got = U.sum(c.rows, (r) => Math.max(0, pay(r)));
      const zero = c.rows.filter((r) => !pay(r)).length, list = showZero ? c.rows : c.rows.filter((r) => pay(r));
      const pg = Math.min(chargePage[k], Math.max(1, Math.ceil(list.length / 25))), slice = list.slice((pg - 1) * 25, pg * 25);
      const prodOf = (r) => ref.byId[r.productId];
      U.replace(ttBody,
        h('div.dim.small', { style: { padding: '8px 12px 2px' } }, `${U.fmtNum(c.rows.length, 0)} ${fund ? 'hourly funding charges' : 'position-fee charges'} in the last ${CHARGE_DAYS[k]} days (newest first)`
          + (c.rows.length ? ` · paid ${U.fmtUsd(-paid)}` + (fund ? ` · received ${U.fmtUsd(got)}` : '') + ` · net ${U.fmtUsd(paid + got, { sign: true })}` : '')
          + (fund ? '' : ' · ' + AN.mperpText('the isolated markets', ref.products) + ' charge them; crypto perps do not'),
          zero ? h('span', ' · ', UI.checkbox(`show the ${U.fmtNum(zero, 0)} charges of $0.00`, showZero, (v) => { showZero = v; chargePage[k] = 1; renderCharges(k); })) : null),
        UI.table({
          cols: [
            { key: 't', label: 'Time', render: (r) => h('span.dim', U.fmtDateTimeS(r.time)) },
            { key: 'm', label: 'Market', render: (r) => UI.marketCell(prodOf(r) ? prodOf(r).displayTicker : r.productTicker || '—') },
            { key: 'side', label: 'Side', render: (r) => U.sideEl(r.positionSide, true) },
            { key: 'size', label: 'Size', num: true, render: (r) => h('span', U.fmtQty(r.positionQuantity, prodOf(r) && prodOf(r).lotSize),
              !fund && r.referencePrice != null ? h('div.dim.xs', U.fmtUsd(Math.abs(U.num(r.positionQuantity) * U.num(r.referencePrice)))) : null) },
            { key: 'rate', label: fund ? 'Funding rate' : 'Rate', num: true, title: fund ? 'The hour\'s funding rate (positive: longs pay shorts)' : 'The position-fee rate of the charge (both sides pay)',
              render: (r) => U.fmtPct(U.num(fund ? r.fundingRate : r.rate) * 100, { dp: 4 }) },
            { key: 'pay', label: 'Payment', num: true, title: 'Received +, paid −', render: (r) => U.pnlEl(pay(r)) },
          ], phone: { title: 'm', aside: 'pay' }, rows: slice, empty: fund ? 'No funding charged in the last 30 days' : zero ? 'Only charges of $0.00 in the last 7 days' : 'No position fees charged in the last 7 days',
        }),
        list.length > 25 ? UI.pager({ page: pg, pageSize: 25, total: list.length, onPage: (p) => { chargePage[k] = p; renderCharges(k); } }) : null);
    }
    // kept in the link (silently): Back from a market's page, or a reload, returns to the same table; else set on the first render:
    // an account holding nothing opens on how its positions ended
    let tt = TT.some((x) => x && x[0] === q.table) ? q.table : null;
    const ttBody = h('div');
    function renderTables() {
      if (tt == null) tt = base && !base.acct.positions.length ? 'history' : 'positions';
      const tabs = UI.tabs({ items: TT.map((x) => x && [x[0], x[1], ttCount[x[0]] ? h('span.tab-n') : null]), value: tt, onPick: (v) => { tt = v; MD.router.setParams({ table: v }, { silent: true }); renderTT(); }, label: 'Account tables', panel: ttBody });
      tabs.style.padding = '0 8px';
      U.replace(tablesCard, tabs, ttBody);
      ttCounts();
      renderTT();
    }
    function renderTT() {
      const a = base.acct;
      if (tt === 'positions') {
        U.replace(ttBody, UI.table({
          cols: [
            { key: 'm', label: 'Symbol', render: (r) => UI.marketCell(UI.marketLink(r.ticker), r.prod.marginMode === 'CROSS' ? 'cross' : 'isolated') },
            { key: 'side', label: 'Side', render: (r) => U.sideEl(r.long, true) },
            { key: 'size', label: 'Size', num: true, render: (r) => U.fmtQty(r.abs, r.prod.lotSize) },
            { key: 'entry', label: 'Entry price', num: true, render: (r) => U.fmtPrice(r.entry, r.prod.tickSize) },
            { key: 'mark', label: 'Mark', num: true, render: (r) => (r.mark ? U.fmtPrice(r.mark, r.prod.tickSize) : '—') },
            { key: 'cost', label: 'Notional', num: true, render: (r) => U.fmtUsd(r.notional) },
            { key: 'upnl', label: 'Unrealized PnL', num: true, cls: 'cell-tight', title: UPNL_TITLE + ' The site\'s return on initial margin (net figure ÷ (notional at the mark ÷ the leverage Meridian\'s app offers on the market, 1 ÷ its initial margin: 50× on BTC)) is in the tooltip too.', render: upnlCell },
            { key: 'tpsl', label: 'TP / SL', num: true, cls: 'cell-tight', title: TPSL_TITLE, render: tpslCell },
            { key: 'rpnl', label: 'Realized PnL', num: true, title: RPNL_TITLE, render: (r) => U.pnlEl(r.realized) },
            { key: 'fund', label: 'Funding', num: true, title: FUND_TITLE, render: fundCell },
            { key: 'pfee', label: 'Position fee', num: true, title: pfeeTitle(ref), render: pfeeCell },
            { key: 'liq', label: 'Liq. price', num: true, cls: 'cell-tight', title: 'Estimated liquidation price (pool maintenance margin)', render: (r) => liqCell(r) },
            { key: 'upd', label: 'Updated', render: (r) => h('span.dim', U.fmtAgo(r.p.updatedAt)) },
          ], rows: a.positions, empty: 'No open positions', phone: { title: 'm', aside: 'upnl', hide: ['upd', 'pfee'] },
        }));
      } else if (tt === 'orders') {
        U.replace(ttBody, UI.table({ cols: orderCols(ref, base.orders), phone: { title: 'm', aside: 'value', hide: ['flags'] }, rows: U.sortBy(base.orders, (o) => o.createdAt, true), empty: base.ordersErr && base.ordersErr.unknown ? 'The orders and stops could not be read' : 'No open orders or stops' }));
      } else if (tt === 'allorders') {
        const sigs = {};   // filled before the first page renders
        U.replace(ttBody, cursorTable({
          fetchPage: async (cursor, n) => { Object.assign(sigs, await signerMap()); return A.ordersPage(sid, cursor, n, cx); }, empty: 'No orders yet', phone: { title: 'm', aside: 'status', hide: ['flags', 'by', 'upd'] },
          cols: historyCols(ref, st.addr, sigs),
        }));
      } else if (tt === 'fills') {
        U.replace(ttBody, cursorTable({
          fetchPage: (cursor, n) => A.fillsPage(sid, cursor, n, cx), empty: 'No fills yet', phone: { title: 'm', aside: 'cost', hide: ['maker'] },
          cols: [
            { key: 'm', label: 'Symbol', render: (r) => UI.marketCell(tickerOf(ref, r.productId)) },
            { key: 'side', label: 'Side', render: (r) => U.sideEl(r.side) },
            { key: 'filled', label: 'Filled', num: true, render: (r) => U.fmtQty(r.filled, lotOf(ref, r.productId)) },
            { key: 'price', label: 'Price', num: true, render: (r) => U.fmtPrice(r.price, tickOf(ref, r.productId)) },
            { key: 'cost', label: 'Cost', num: true, render: (r) => U.fmtUsd(U.num(r.filled) * U.num(r.price)) },
            { key: 'fee', label: 'Fee', num: true, render: (r) => U.fmtUsd(r.feeUsd) },
            { key: 'type', label: 'Type', render: (r) => r.type },
            { key: 'maker', label: 'Maker', render: (r) => (r.isMaker ? 'Yes' : 'No') },
            { key: 'ro', label: '', name: 'Reduce-only', render: (r) => (r.reduceOnly ? UI.chip('RO') : '') },
            { key: 't', label: 'Time', render: (r) => h('span.dim', U.fmtDateTimeS(r.createdAt)) },
          ],
        }));
      } else if (tt === 'history') {
        U.replace(ttBody, cursorTable({
          fetchPage: (cursor, n) => A.positionsPage(sid, cursor, n, cx), empty: 'No positions yet', phone: { title: 'm', aside: 'rpnl', hide: ['pfee', 'created'] },
          cols: [
            { key: 'm', label: 'Symbol', render: (r) => UI.marketCell(ref.byId[r.productId] ? UI.marketLink(tickerOf(ref, r.productId)) : tickerOf(ref, r.productId)) },
            { key: 'side', label: 'Side', render: (r) => U.sideEl(r.side, true) },
            { key: 'status', label: 'Status', render: (r) => (U.num(r.size) !== 0 ? UI.chip('OPEN', 'accent') : r.isLiquidated ? UI.chip('LIQUIDATED', 'red') : r.wasDeleveraged ? UI.chip('ADL', 'amber') : UI.chip('CLOSED')) },
            { key: 'size', label: 'Qty opened', num: true, title: 'Total quantity opened over the position\'s life; adding again after a partial close counts again, so this can exceed the largest size the position reached', render: (r) => U.fmtQty(r.totalIncreaseQuantity, lotOf(ref, r.productId)) },
            { key: 'cost', label: 'Cost', num: true, title: 'Total notional opened', render: (r) => U.fmtUsd(r.totalIncreaseNotional) },
            { key: 'avg', label: 'Avg entry', num: true, title: 'Average price of all fills that opened or added to the position (Cost ÷ Qty opened). For an open position that was partly closed and then added to, this differs from the Entry price under Open positions, which is the average entry of the size still open', render: (r) => (U.num(r.totalIncreaseQuantity) ? U.fmtPrice(U.num(r.totalIncreaseNotional) / U.num(r.totalIncreaseQuantity), tickOf(ref, r.productId)) : '—') },
            // Meridian's Closed P&L (AN.closedPnl); the site's net figure, position fees taken off too, in the tooltip
            { key: 'rpnl', label: 'Closed PnL', num: true, cls: 'cell-tight', title: 'As Meridian\'s app (its Closed P&L): realized PnL less trading fees, plus settled funding (minus if paid); mPerp position fees are not in it. In brackets its P&L %, on the notional opened. An open position shows what its partial closes booked so far. Hover or tap a cell for the site\'s net figure, position fees taken off too', render: (r) => { const c = AN.closedPnl(r); return h('span', { title: `Site's net figure incl. position fees: ${fmtS(c.site)}` }, U.pnlEl(c.pnl), c.pct != null ? h('span.dim.xs', ' (' + U.fmtPct(c.pct, { sign: true, dp: 2 }) + ')') : null); } },
            { key: 'fund', label: 'Funding', num: true, title: 'Settled funding (negative = paid)', render: (r) => U.pnlEl(-U.num(r.fundingAccruedUsd)) },
            // trading fees alone, as Meridian's app shows Fees; the mPerp position fees in a column of their own
            { key: 'fees', label: 'Fees', num: true, title: 'Trading fees paid on the position\'s fills', render: (r) => U.fmtUsd(r.feesAccruedUsd) },
            { key: 'pfee', label: 'Position fee', num: true, title: 'mPerp position fees settled into the balance (the isolated markets charge them; Meridian\'s app has no column for them on closed positions). An open position\'s unsettled ones count in equity and in the site\'s net unrealized figure under Open positions', render: (r) => (U.num(r.positionFeeAccruedUsd) ? U.fmtUsd(r.positionFeeAccruedUsd) : h('span.dim', '—')) },
            { key: 'created', label: 'Created', render: (r) => h('span.dim', U.fmtDateTimeS(r.createdAt)) },
            { key: 'closed', label: 'Closed', render: (r) => h('span.dim', U.num(r.size) !== 0 ? '—' : U.fmtDateTimeS(r.updatedAt)) },
          ],
        }));
      } else if (tt === 'funding' || tt === 'posfees') {
        renderCharges(tt);
      } else if (tt === 'transfers') {
        // withdrawals initiated and not finalized yet, above the list (none most of the time)
        const inFlight = h('div');
        A.activeWithdrawals(sid, cx).then((rows) => {
          if (!rows.length || cx.signal.aborted || tt !== 'transfers') return;
          const tok = (a) => (ref.tokenByAddr[String(a).toLowerCase()] || {}).name || U.shortAddr(a, 4);
          U.replace(inFlight, h('div.small', { style: { padding: '8px 12px', color: 'var(--amber)' } }, `${rows.length} withdrawal${rows.length === 1 ? '' : 's'} in flight: ` + rows.map((w) => `${U.fmtNum(w.amount, 2)} ${tok(w.token)} (${String(w.status).toLowerCase()}, initiated ${U.fmtDateTimeS(w.createdAt)}${U.num(w.lzDestinationEid) > 0 ? ', to ' + U.lzChainName(w.lzDestinationEid) : ''})`).join(' · ')));
        }, () => {});
        // where a withdrawal went: the wallet on Robinhood Chain, or across LayerZero to another chain
        const routeCell = (r) => {
          if (r.type !== 'WITHDRAW') return h('span.dim', r.type === 'DEPOSIT' ? 'from the wallet' : 'within the account');
          const to = U.lzAddress(r.lzDestinationAddress), other = to && to !== st.addr;
          const who = other ? h('span.addr', { title: to }, U.shortAddr(to, 4)) : 'the wallet';
          return U.num(r.lzDestinationEid) > 0 ? h('span', { title: 'Bridged out by LayerZero (endpoint ' + r.lzDestinationEid + ') to ' + (to || '—') }, '→ ' + U.lzChainName(r.lzDestinationEid) + ' · ', who) : h('span.dim', '→ ', who);
        };
        const blocks = (r) => [r.initiatedBlockNumber ? 'initiated in block ' + r.initiatedBlockNumber + (r.initiatedTransactionHash ? ' (tx ' + r.initiatedTransactionHash + ')' : '') : null, r.finalizedBlockNumber ? 'finalized in block ' + r.finalizedBlockNumber + (r.finalizedTransactionHash ? ' (tx ' + r.finalizedTransactionHash + ')' : '') : null].filter(Boolean).join(', ') || null;
        U.replace(ttBody, inFlight, cursorTable({
          fetchPage: (cursor, n) => A.transfersPage(sid, cursor, n, cx), empty: 'No transfers yet', phone: { title: 'type', aside: 'amt' },
          cols: [
            { key: 'type', label: 'Type', render: (r) => UI.chip(r.type, r.type === 'DEPOSIT' ? 'green' : r.type === 'WITHDRAW' ? 'red' : 'blue') },
            { key: 'token', label: 'Token', render: (r) => r.type === 'CONVERT' ? h('span', String(r.tokenName || ''), h('span.dim', ' → '), r.toTokenName) : r.tokenName },   // as text: an object in h()'s second place would be read as attributes
            { key: 'amt', label: 'Amount', num: true, render: (r) => U.fmtNum(r.amount, 2) },
            { key: 'fee', label: 'Fee', num: true, render: (r) => U.fmtNum(r.fee, 2) },
            { key: 'route', label: 'Where', title: 'A withdrawal\'s destination: the wallet on Robinhood Chain, or another chain across LayerZero', render: routeCell },
            { key: 'status', label: 'Status', render: (r) => UI.chip(r.status, r.status === 'COMPLETED' ? 'green' : r.status === 'REJECTED' ? 'red' : 'amber') },
            { key: 'tx', label: 'Tx', render: (r) => { const tx = r.finalizedTransactionHash || r.initiatedTransactionHash; return tx ? h('a.addr', { href: U.explorerTx(tx), target: '_blank', rel: 'noopener', title: blocks(r) }, U.shortAddr(tx, 6)) : '—'; } },
            { key: 't', label: 'Time', render: (r) => h('span.dim', U.fmtDateTimeS(r.createdAt)) },
          ],
        }));
      } else if (tt === 'usde') {
        // the wallet's USDe as Meridian records it: bridged in and out across LayerZero, and transfers on Robinhood Chain
        const USDE_TYPE = { DEPOSIT: ['Bridged in', 'green'], WITHDRAW: ['Bridged out', 'red'], TRANSFER: ['Transfer', 'blue'] };
        // Meridian's exchange contract (the signing domain's verifying contract) holds the USDe behind the accounts: a
        // transfer from it is the account's withdrawal reaching the wallet
        let exch = null;
        const who = (a) => { const x = String(a || '').toLowerCase(); return !x ? h('span.dim', '—') : x === st.addr ? h('span', 'this wallet') : x === exch ? h('span', { title: a + ' · Meridian\'s exchange contract' }, 'Meridian exchange')
          : U.RELAY.has(x) ? h('span', { title: a + ' · Relay\'s router on Robinhood Chain: Meridian\'s app deposits through Relay, from another chain or token' }, 'Relay (bridge)') : h('span.addr', { title: a }, U.shortAddr(a, 4)); };
        const route = (r) => (r.type === 'TRANSFER'
          ? h('span', who(r.fromAddress), h('span.dim', ' → '), who(r.toAddress))
          : h('span', { title: (r.senderAddress && r.senderAddress !== r.fromAddress ? 'Sent by ' + r.senderAddress + ' through ' + r.fromAddress : 'From ' + (r.fromAddress || '—')) + ' on ' + U.chainName(r.sourceChainId) + ' to ' + (r.destinationAddress || U.lzAddress(r.lzDestinationAddress) || '—') + (r.destinationChainId ? ' on ' + U.chainName(r.destinationChainId) : '') + (r.lzDestinationEid ? ' (LayerZero endpoint ' + r.lzDestinationEid + ')' : '') },
            U.chainName(r.sourceChainId) + ' → ' + (r.destinationChainId ? U.chainName(r.destinationChainId) : U.lzChainName(r.lzDestinationEid)), h('span.dim', ' · '), who(r.senderAddress || r.fromAddress), h('span.dim', ' → '), who(r.destinationAddress || U.lzAddress(r.lzDestinationAddress))));
        const txs = (r) => {
          const a = U.explorerTxOn(r.sourceChainId, r.initiatedTransactionHash), dest = r.destinationChainId || r.sourceChainId;
          const b = r.finalizedTransactionHash && r.finalizedTransactionHash !== r.initiatedTransactionHash ? U.explorerTxOn(dest, r.finalizedTransactionHash) : null;
          const link = (href, label, title) => (href ? h('a', { href, target: '_blank', rel: 'noopener', title }, label) : null);
          return h('span', link(a, b ? 'sent' : 'tx', 'On ' + U.chainName(r.sourceChainId) + ', block ' + (r.initiatedBlockNumber || '—')), b ? h('span.dim', ' · ') : null, link(b, 'arrived', 'On ' + U.chainName(dest) + ', block ' + (r.finalizedBlockNumber || '—')));
        };
        U.replace(ttBody, h('div.dim.small', { style: { padding: '8px 12px 2px' } }, 'The wallet\'s USDe as Meridian records it, newest first: bridged in from another chain, bridged out, and transfers on Robinhood Chain. It is the wallet\'s, not this subaccount\'s alone; a bridge stays pending until the other chain\'s side arrives.'),
          cursorTable({
            fetchPage: async (cursor, n) => { if (!exch) { const c = await A.rpcConfig(cx).catch(() => null); exch = c && c.domain ? String(c.domain.verifyingContract).toLowerCase() : null; } return A.usdeTransfersPage(st.addr, cursor, n, cx); },
            empty: 'No USDe moves recorded for this wallet', phone: { title: 'type', aside: 'amt' },
            cols: [
              { key: 'type', label: 'Type', render: (r) => UI.chip((USDE_TYPE[r.type] || [r.type])[0], (USDE_TYPE[r.type] || [])[1] || '') },
              { key: 'amt', label: 'Amount', num: true, render: (r) => U.fmtNum(r.amount, 2) + ' USDe' },
              { key: 'route', label: 'From → to', render: route },
              { key: 'status', label: 'Status', render: (r) => UI.chip(r.status, r.status === 'COMPLETED' ? 'green' : 'amber') },
              { key: 'tx', label: 'Tx', render: txs },
              { key: 't', label: 'Time', render: (r) => h('span.dim', { title: r.finalizedAt && r.finalizedAt !== r.initiatedAt ? 'Arrived ' + U.fmtDateTimeS(r.finalizedAt) : null }, U.fmtDateTimeS(r.initiatedAt || r.createdAt)) },
            ],
          }));
      }
    }

    // ---- series / chart ----
    const seriesCache = new Map();
    let series = null, loadingRange = false, seriesErr = null;   // seriesErr: the range's history could not be read
    let balSig = null, seriesStale = false, seriesGen = 0, reloadAt = 0, trailTries = 0;
    // the archive can trail the live balance briefly (or a range comes from the 60 s request cache): such a series is
    // reloaded on a later refresh, at most once a minute and three times per balance change (an account whose archive
    // never catches up, such as the exchange's fee account, would otherwise reload the whole range on every refresh)
    const trails = (ledger) => !base || AN.behind(ledger, base.acct.balance);
    /** A range's history: rows (equity and net PnL per bucket, AN.loadRows), the exchange's ledger (balance, fees, settled
     *  funding) and the volume of Meridian's window. funding: the charges, once they are read (readFunding) */
    async function readRange(r, ttl) {
      const born = sa.createdAt, loadedAt = U.now(), at = Math.min(given ? given.at : loadedAt, loadedAt - 6 * 60000), o = { signal: cx.signal, ttl, at };   // (at: the windows of an answer from before this hour began)
      const [rows, ledger, volume] = await Promise.all([AN.loadRows(sid, r, born, o), AN.loadSeries(sid, Object.assign({ start: AN.startFor(r, born, at), resolution: AN.resFor(r), withVolume: false, withUpnl: false }, o)), AN.volumeRows(sid, r, born, o)]);
      return { rows, ledger, volume, loadedAt, funding: undefined };
    }
    async function reloadSeries() {
      if (U.since(reloadAt) < 60000) return;
      reloadAt = Date.now();
      const r = range, gen = ++seriesGen, s = await readRange(r, 0);
      await readFunding(s, r);   // the figures on show stay until the new ones are whole
      if (cx.signal.aborted || gen !== seriesGen || r !== range) return;   // the range was switched meanwhile
      seriesCache.clear(); seriesCache.set(r, s); series = s;
      seriesStale = trails(s.ledger) && ++trailTries < 3;
      drawChart();
    }
    async function loadRange() {
      const key = range;
      seriesErr = null;
      if (seriesCache.has(key)) { series = seriesCache.get(key); loadingRange = false; drawChart(); return; }   // (a load still running for another range then ends without drawing)
      loadingRange = true; drawChart();
      let s;
      try { s = await readRange(key, 60000); seriesCache.set(key, s); } catch (e) {
        if (isAbort(e) || key !== range) return;
        // drawn as an error with a Retry (and the tiles the history is for as "—"), which the 30 s refresh keeps: before,
        // the refresh turned "History unavailable" back into a spinner that never ended
        series = null; seriesErr = e; loadingRange = false; drawChart(); return;
      }
      if (key !== range) return;   // another range was picked meanwhile: its own load draws the chart
      series = s;
      if (base && s.ledger.length && trails(s.ledger) && trailTries < 3) seriesStale = true;
      loadingRange = false; drawChart();
    }
    /** The funding charged in a range, hour by hour: what settled in it alone would leave out what is still owed, and count
     *  what was charged before it. Read only where there can be any (some settled in it, or is owed now), and for all time,
     *  a request for every three days since the account opened, only for its chart: the sum is what settled + what is owed */
    function readFunding(s, r) {
      if (!base || s.fundingP || (r === 'all' && metric !== 'funding')) return s.fundingP;
      const any = base.acct.unsettledFunding || s.ledger.some((b) => b.funding);
      return (s.fundingP = (any ? A.fundingCharges(sid, AN.startFor(r, sa.createdAt), { signal: cx.signal, cache: chargeCache(sid, r) }) : Promise.resolve([]))
        .then((c) => { s.funding = c; }, () => { s.funding = null; }).then(() => { if (!cx.signal.aborted && series === s) drawChart(); }));
    }
    function drawChart() {
      U.$$('.overlay', chartBox).forEach((o) => o.remove());
      const s = loadingRange ? null : series, over = (...kids) => { C.destroy(chartCanvas); chartBox.appendChild(h('div.overlay', ...kids)); };
      if (loadingRange || held || (!s && !seriesErr)) { over(h('span.loading', h('span.spinner'), 'Loading history…')); return; }
      if (s) readFunding(s, range);
      const ms = A.RES[AN.resFor(range)].ms, live = AN.upToNow({ perf: perfNow(given), rows: s ? s.rows : [], ledger: s ? s.ledger : [], acct: base && base.acct, ms, iv: range }), perf = live.perf, nowT = live.at;
      const x = AN.periodStats(perf && perf[range], live.rows, { iv: range, createdAt: sa.createdAt, now: nowT });
      const from = x.from, ledger = s ? s.ledger.filter((b) => b.t + ms > from) : [], owed = base ? base.acct.unsettledFunding : 0, owedFees = base ? base.acct.unsettledPositionFee : 0;
      const charged = s && s.funding ? s.funding.filter((c) => U.num(c.time) >= from) : null, asCharged = !!charged || range === 'all';   // (for all time: all that settled + what is owed)
      sinceLine.textContent = (range === 'all' ? 'Since the account was created, ' : 'Since ') + U.fmtDateTime(from) + (U.now() - nowT > 10 * 60000 ? ', up to ' + U.fmtHM(nowT) : '');   // (figures that are not up to now are said to be)
      drawTiles();
      if (!s) { over(h('div', { style: { textAlign: 'center' } }, h('div', 'History unavailable: ' + (seriesErr.message || seriesErr)), h('button.btn.sm', { style: { marginTop: '8px' }, onclick: () => loadRange() }, 'Retry'))); return; }
      const level = metric === 'balance' || metric === 'equity', line = level || cumulative;
      cumBox.querySelector('input').disabled = level;
      if (metric === 'funding' && s.funding === undefined) { over(h('span.loading', h('span.spinner'), 'Reading the funding charges…')); return; }
      // archive rows hold end-of-bucket values under the bucket's start: lines plot them at the bucket's end; bars keep
      // the start, they stand for the whole bucket
      const end = (b) => Math.min(b.t + ms, nowT); let pts, tooltipLabel;
      if (metric === 'pnl') pts = line ? x.curve.map((c) => ({ x: c.t, y: c.v })) : x.bars.map((b) => ({ x: b.t, y: b.v }));
      else if (metric === 'equity') {
        pts = [{ x: from, y: x.opening }].concat(s.rows.filter((r) => r.t >= from && r.t + ms <= nowT).map((r) => ({ x: r.t + ms, y: r.equity })));
        if (base) pts.push({ x: nowT, y: perf && perf.equity != null ? perf.equity : base.acct.balance + base.acct.grossUpnl });
        tooltipLabel = (r) => ['Equity ' + U.fmtUsd(r.y), 'balance + unrealized PnL, as Meridian\'s Trade Stats chart'];
      } else if (metric === 'balance') {
        const before = s.ledger.filter((b) => b.t + ms <= from).pop();
        pts = [{ x: from, y: before ? before.balance : 0 }].concat(ledger.map((b) => ({ x: end(b), y: b.balance })));
      } else {
        let rows = s.volume.filter((b) => b.t >= AN.appWindow(range, sa.createdAt, nowT).from).map((b) => ({ t: b.t, v: b.volume }));   // (as its tile counts: read for up to 6 minutes ago, it can hold a bucket more)
        if (metric === 'fees') { rows = ledger.map((b) => ({ t: b.t, v: b.fee + b.posFee + b.wfee })); if (range === 'all' && rows.length) rows[rows.length - 1].v += owedFees; }
        if (metric === 'funding') { const by = new Map(); for (const c of charged || []) { const t = Math.floor(U.num(c.time) / ms) * ms; by.set(t, (by.get(t) || 0) - U.num(c.fundingCharge)); } rows = ledger.map((b) => ({ t: b.t, v: charged ? by.get(b.t) || 0 : b.funding })); }
        let acc = 0; pts = rows.map((b) => { acc += b.v; return line ? { x: end(b), y: acc } : { x: b.t, y: b.v }; });
        if (line && rows.length) pts.unshift({ x: Math.min(rows[0].t, from), y: 0 });
      }
      const col = C.colors(), last = pts.length ? pts[pts.length - 1].y : 0;
      const color = metric === 'volume' ? col.blue : metric === 'fees' ? col.amber : level ? col.accent : last >= 0 ? col.green : col.red;
      const label = (metric === 'funding' && !charged ? 'Funding settled' : METRICS.find((m) => m.v === metric).label) + (level ? '' : cumulative ? ' (cumulative)' : '');
      // day bars are UTC days; line points are real instants and keep the local date and time
      C.timeSeries(chartCanvas, { points: pts, color, type: line ? 'line' : 'bar', label, tooltipLabel, zero: true, signColors: metric === 'pnl' || metric === 'funding', xMin: pts.length ? Math.min(pts[0].x, from) : from, xMax: nowT, beginAtZero: metric === 'volume' || metric === 'fees', titleFmt: range === 'all' && !line ? U.fmtDayUTC : undefined });

      /** The range's figures. A figure the history is needed for is "—" without one, and the funding "…" until its charges are read */
      function drawTiles() {
        const tile = (k, v, sub, cls, title) => withTitle(UI.stat(k, v, sub, cls), title), pct = (v) => (v == null ? '—' : U.fmtPct(v, { sign: true, dp: 1 }));
        const every = { '24h': 'hour', '7d': '2 hours', '30d': '8 hours', all: 'day' }[range], src = ownNote(perf), hourly = ms <= U.HOUR;
        const settled = U.sum(ledger, (b) => b.funding), fund = charged ? -U.sum(charged, (c) => U.num(c.fundingCharge)) : settled - (range === 'all' ? owed : 0);
        // (the fee of a withdrawal is in the PnL, as the exchange has it: an account that only withdrew stood at -$5.00 beside fees of $0.00)
        const fee = U.sum(ledger, (b) => b.fee), pfee = U.sum(ledger, (b) => b.posFee) + (range === 'all' ? owedFees : 0), wfee = U.sum(ledger, (b) => b.wfee), split = feeSplit(fee, pfee, wfee);
        const unsettled = range !== 'all' && owedFees >= 0.005, countedFrom = ledger.length && ledger[0].t < from ? ` Counted from ${U.fmtDateTime(ledger[0].t)}, in steps of ${every === 'hour' ? 'an hour' : every === 'day' ? 'a day' : every}.` : '';   // (the ledger's bucket that the range begins in counts whole)
        const known = !!(perf || s), waiting = s && s.funding === undefined && range !== 'all', byHour = asCharged || waiting || !s, win = AN.appWindow(range, sa.createdAt, nowT);
        U.replace(tiles,
          tile('PnL', known ? fmtS(x.pnl) : '—', x.roi != null ? 'ROI ' + pct(x.roi) : null, U.pnlClass(x.pnl), PNL_TITLE + ` ROI: on the ${U.fmtUsd(Math.max(x.opening, 0))} of equity at the start` + (x.deposits ? ` and the ${U.fmtUsd(x.deposits)} deposited since.` : '.') + owedNote(owed + owedFees) + src),
          tile('Trading return', pct(x.twr), x.exact || x.twr == null ? null : 'an estimate', U.pnlClass(x.twr), TWR_TITLE + ownTwrNote(perf, x, every)),
          tile('Win rate', x.winRate == null ? '—' : U.fmtPct(x.winRate, { dp: 1 }), x.closed == null ? null : `${U.fmtNum(x.closed, 0)} position${x.closed === 1 ? '' : 's'} closed`, '', WIN_TITLE),
          // (in dollars only where the chart has a point for every hour, which is when it is measured: read between the days, the
          // fall of all time came out smaller than that of its last 30 days)
          tile('Max drawdown', U.fmtDd(x.ddPct), hourly ? (s && x.ddUsd ? U.fmtUsd(x.ddUsd) : null) : x.ddFloor ? (x.ddPct == null ? null : 'or larger') : fallDates(perf && perf[range]), '',
            DD_TITLE + (hourly ? (s && x.ddUsd ? ' In dollars: the largest fall of the PnL at those moments.' : '') : fallDates(perf && perf[range]) ? ' The dates: when it began and when it ended.' : '') + ownDdNote(perf, x, every)),
          tile('Volume', range === 'all' && base && base.vol != null ? U.fmtUsd(base.vol) : s ? U.fmtUsd(U.sum(s.volume.filter((b) => b.t >= win.from), (b) => b.volume)) : '—', null, '', 'As Meridian\'s Trade Stats: what was traded ' + (win.all ? 'since the account was created.' : 'since ' + U.fmtDateTime(win.from) + (range === '24h' ? ', in whole hours.' : ', in whole UTC days.'))),
          tile(byHour ? 'Funding' : 'Funding settled', waiting ? h('span.dim', '…') : s ? fmtS(fund) : '—', null, waiting || !s ? '' : U.pnlClass(fund), byHour ? 'The funding charged every hour, settled into the balance or still owed (received +, paid −).' : 'The hourly charges could not be read: the funding that settled into the balance (received +, paid −), whenever it was charged.' + countedFrom),
          tile('Fees', s ? U.fmtUsd(fee + pfee + wfee) : '—', !s ? null : unsettled ? `+ ${U.fmtUsd(owedFees)} of position fees not settled yet` : split, '', `Trading fees, the position fees of the mPerps (${range === 'all' ? 'settled into the balance or still owed' : 'as they settle into the balance'}) and the fees of withdrawals.` + (unsettled ? ` Not in it yet: ${U.fmtUsd(owedFees)} of position fees charged to the open positions.` + (split ? ` In it: ${split}.` : '') : '') + countedFrom),
          tile('Sharpe', s ? U.ratioFmt(x.sharpe) : '—', range === '24h' ? 'too short for one' : 'annualized · ' + ({ '7d': '2-hourly', '30d': '8-hourly', all: 'daily' })[range] + ' returns', '', 'The site\'s own figure: the mean of the returns in the exchange\'s history over how much they vary.'
            + (x.sharpe == null ? ` Worked out from at least ${AN.SHARPE.returns} returns over ${AN.SHARPE.days} days, at least ${AN.SHARPE.moved} of the returns made by trading.` : ` Its standard error is about ${U.fmtNum(AN.sharpeError(range, sa.createdAt), 1)}` + (AN.sharpeStands(x.sharpe, range, sa.createdAt) ? '.' : ': within chance.'))));
      }
    }

    // (the Predict line after the account itself: its scripts and data held up the figures and the chart on a slow line)
    try { await Promise.all([loadBase(), loadRange()]); }
    finally { if (!cx.signal.aborted) predictGlance(glance, st, cx).catch((e) => { if (!isAbort(e)) console.warn('predict glance', e); }); }
    schedule();
  }

  // =====================================================================
  // Live
  // =====================================================================
  async function mountLive(el, st, cx) {
    const { sa, ref } = st; const sid = sa.id;
    const status = h('span.status-dot');
    const statusTxt = h('span.dim.small', 'connecting');
    const posBody = h('div.scroll-y'), ordBody = h('div.scroll-y'), fillBody = h('div.feed.pause-hover'), evBody = h('div.feed.pause-hover'), book = h('div.book'), bookTitle = h('span.dim.small');
    const mktTrades = h('div.feed.pause-hover', UI.loading('Loading trades…')), mktTitle = h('span.dim.small');
    const mktFill = h('div.feed-fill', mktTrades);   // the market's trade tape fills whatever height the position / order / fill cards leave beside the book
    const mkSel = h('select.input.sm', { 'aria-label': 'Market', style: { width: 'auto' }, onchange: (e) => selectMarket(e.target.value) }, ref.active.map((p) => h('option', { value: p.ticker }, p.displayTicker)));
    // the book: the levels nearest the touch (top), every level (all), or every resting limit order with the account
    // that placed it (orders); the choice is this viewer's, remembered in this browser
    const BOOK_TOP = 12, BOOK_MODES = ['top', 'all', 'orders'];
    let bookMode = BOOK_MODES.includes(U.storage.get('md.book.mode', 'top')) ? U.storage.get('md.book.mode', 'top') : 'top';
    const bookSeg = UI.seg([
      { v: 'top', label: 'Top ' + BOOK_TOP, title: 'The ' + BOOK_TOP + ' price levels nearest the spread on each side' },
      { v: 'all', label: 'All levels', title: 'Every price level with a resting limit order, on both sides' },
      { v: 'orders', label: 'Orders', title: 'Every resting limit order on its own row, with the account that placed it' },
    ], bookMode, (v) => setBookMode(v), 'sm');
    // the note under the book: its text, and the Orders view's button, made once (a button made again on every tick
    // loses a click or the keyboard focus)
    const noteText = h('span'), again = h('button.btn.ghost.sm', { hidden: true, onclick: () => readOrders(true) }, 'Read all again');
    const bookNote = h('div.book-note.dim.xs', noteText, ' ', again);
    let bookHook = null;   // the book's render, once the book below is set up (the first reload runs before it)
    // shown once the first reads are in: the cards stood as bare headings, and the fills jumped down a screen below them
    U.replace(el, UI.loading('Loading positions, orders and fills…'));
    const live = h('div.live',
      h('div.stack',
        h('div.card.tight', h('div.card-head', h('h2', 'Open positions'), status, statusTxt), posBody),
        h('div.card.tight', h('div.card-head', h('h2', 'Orders & stops')), ordBody),
        h('div.card.tight', h('div.card-head', h('h2', 'Fills'), h('span.dim.small', 'live')), fillBody),
        h('div.card.tight', h('div.card-head', h('h2', 'Transfers & liquidations'), h('span.dim.small', 'deposits, withdrawals and conversions as their status changes, and a liquidation the moment it happens')), evBody)),
      h('div.card.tight.feed-card', h('div.card-head', h('h2', 'Order book'), mkSel), h('div.book-bar', h('div.center', bookTitle), bookSeg), h('div', { style: { flex: 'none' } }, book), bookNote,
        h('div.card-head', { style: { borderTop: '1px solid var(--border-2)', flex: 'none' } }, h('h2', 'Market trades'), mktTitle), mktFill));

    const marks = {}; // ticker -> {mark, bid, ask}
    let positions = [], orders = [], fills = [], ordersRead = false;   // ordersRead: an order read has worked once
    // a read that failed (and nothing read before it): its list says so, with a Retry, instead of "No …"
    const err = { live: null, orders: null, fills: null, events: null, mkt: null };
    const failNote = (what, e, retry) => UI.error(e, retry, what + ' could not be read: ');
    const prices = {};
    // the word beside the dot: live; or that the last read failed, or that there is no live connection (some networks block
    // it: everything here is then read once a minute), with the time of what is shown. A closed position stood there as
    // open, its PnL moving, when the one read at the event failed
    let behind = false, readAt = 0; const mountedAt = Date.now(), early = () => Date.now() - mountedAt < 10000;
    const say = () => {
      const open = A.ws.status === 'open', at = readAt ? ' · as of ' + U.fmtTime(readAt) : '';
      status.className = 'status-dot ' + (behind ? 'warn' : open ? 'ok' : early() ? 'warn' : 'bad');
      statusTxt.textContent = behind ? 'could not be read again' + at : open ? 'live' : early() ? 'connecting' : 'no live connection' + at;
      statusTxt.title = open || early() ? '' : 'Some networks block it: positions, orders, fills and transfers are read once a minute';
    };
    const renderPos = () => {
      const px = {};
      for (const p of positions) { const prod = ref.byId[p.productId]; const m = prod && marks[prod.ticker]; px[p.productId] = m ? { oraclePrice: m.mark } : prices[p.productId]; }
      const acct = AN.accountState({ balances: [], positions, ref, prices: px });
      AN.attachStops(acct.positions, orders); AN.appTpSl(acct.positions, orders);
      // the orders could not be read and none were before: whether a position has a TP or an SL is not known ("?", not "—")
      if (err.orders && !ordersRead) for (const r of acct.positions) r.stopsUnknown = true;
      U.replaceLive(posBody, UI.table({
        cols: [
          { key: 'm', label: 'Symbol', render: (r) => UI.marketCell(UI.marketLink(r.ticker)) },
          { key: 'side', label: 'Side', render: (r) => U.sideEl(r.long, true) },
          { key: 'size', label: 'Size', num: true, render: (r) => U.fmtQty(r.abs, r.prod.lotSize) },
          { key: 'entry', label: 'Entry', num: true, render: (r) => U.fmtPrice(r.entry, r.prod.tickSize) },
          { key: 'mark', label: 'Mark', num: true, render: (r) => (r.mark ? U.fmtPrice(r.mark, r.prod.tickSize) : '—') },
          { key: 'notional', label: 'Notional', num: true, render: (r) => U.fmtUsd(r.notional) },
          { key: 'upnl', label: 'Unrealized PnL', num: true, title: UPNL_TITLE, render: upnlCell },
          { key: 'tpsl', label: 'TP / SL', num: true, title: TPSL_TITLE, render: tpslCell },
          { key: 'rpnl', label: 'Realized', num: true, title: RPNL_TITLE, render: (r) => U.pnlEl(r.realized) },
          { key: 'fund', label: 'Funding', num: true, title: FUND_TITLE, render: fundCell },
          { key: 'pfee', label: 'Position fee', num: true, title: pfeeTitle(ref), render: pfeeCell },
          { key: 'upd', label: 'Updated', render: (r) => h('span.dim', U.fmtAgo(r.p.updatedAt)) },
        ], rows: acct.positions, rowKey: (r) => r.p.id, empty: err.live ? 'The positions could not be read' : 'No open positions', phone: { title: 'm', aside: 'upnl', hide: ['upd', 'pfee'] },
      }));
    };
    // an order read that failed keeps the orders read before, and says so; with none read before, the failure and a Retry
    const renderOrd = () => U.replaceLive(ordBody, err.orders && !ordersRead ? failNote('The orders', err.orders, reload) : [
      err.orders ? h('div.small', { style: { color: 'var(--amber)', padding: '6px 12px' }, title: String(err.orders.message || err.orders) }, 'The latest read of the orders failed: these are the orders read before') : null,
      UI.table({ cols: orderCols(ref, orders), phone: { title: 'm', aside: 'value', hide: ['flags'] }, rows: U.sortBy(orders, (o) => o.createdAt, true), rowKey: (o) => o.id, empty: err.live ? 'The orders could not be read' : 'No open orders or stops' })]);
    const fillRow = (f) => h('div.it', { class: U.justIn(f) ? 'flash' : '', dataset: { focusKey: 'fill:' + f.id } }, h('span.t', U.fmtFeedTime(f.createdAt)), h('span.m', tickerOf(ref, f.productId)), U.sideEl(f.side), h('span.num', U.fmtQty(f.filled, lotOf(ref, f.productId)) + ' @ ' + U.fmtPrice(f.price, tickOf(ref, f.productId))), h('span.grow'), h('span.num.dim', U.fmtUsd(U.num(f.filled) * U.num(f.price))), h('span.xs.dim', f.isMaker ? 'maker' : 'taker'));
    const renderFills = () => U.replaceLive(fillBody, fills.length ? fills.slice(0, 40).map(fillRow) : err.fills ? failNote('The fills', err.fills, loadFills) : UI.empty('No fills yet'));
    let events = [];
    const evAt = (e) => ({ class: U.justIn(e) ? 'flash' : '', dataset: { focusKey: 'ev:' + e.id + ':' + e.st } });   // (a transfer whose status changed is a new row, which flashes)
    const evRow = (e) => (e.kind === 'liq'
      ? h('div.it', evAt(e), h('span.t', U.fmtFeedTime(e.t)), UI.chip('Liquidated', 'red'),
        h('span.small', e.positions.map((p) => { const prod = ref.byTicker[p.ticker]; return (prod ? prod.displayTicker : p.ticker) + ' ' + (p.sz < 0 ? 'short ' : 'long ') + U.fmtQty(Math.abs(p.sz), prod && prod.lotSize) + ' at the mark ' + U.fmtPrice(p.px, prod && prod.tickSize); }).join(' · ')))
      : h('div.it', evAt(e), h('span.t', U.fmtFeedTime(e.t)), UI.chip(e.typ, e.typ === 'DEPOSIT' ? 'green' : e.typ === 'WITHDRAW' ? 'red' : 'blue'),
        h('span.num', U.fmtNum(e.amt, 2) + ' ' + (e.token || '') + (e.toToken ? ' → ' + e.toToken : '')), e.eid ? h('span.xs.dim', '→ ' + U.lzChainName(e.eid)) : null, U.num(e.fee) ? h('span.xs.dim', 'fee ' + U.fmtNum(e.fee, 2)) : null, h('span.grow'),
        h('span.xs', { class: e.st === 'COMPLETED' ? 'pos' : e.st === 'REJECTED' ? 'neg' : '' }, String(e.st || '').toLowerCase()), e.tx ? h('a.xs', { href: U.explorerTx(e.tx), target: '_blank', rel: 'noopener', title: e.tx }, 'tx') : null));
    const renderEvents = () => U.replaceLive(evBody, events.length ? events.slice(0, 20).map(evRow) : err.events ? failNote('The transfers', err.events, loadEvents) : UI.empty('No transfers yet'));

    async function reload() {
      try {
        // the orders apart from the positions: a failed order read keeps the orders read before (renderOrd)
        let ordErr = null;
        const [p, o] = await Promise.all([A.openPositions(sid, cx), A.activeOrders(sid, cx).catch((e) => { if (isAbort(e)) throw e; ordErr = e; return null; })]);
        positions = p; err.live = null; err.orders = ordErr; behind = !!ordErr; readAt = Date.now(); say();
        if (o) { orders = o; ordersRead = true; }
        if (A.ws.status !== 'open') for (const k of Object.keys(marks)) delete marks[k];   // (the stream's last marks are older than the prices read now)
        const pids = Array.from(new Set(positions.map((x) => x.productId)));
        if (pids.length) Object.assign(prices, await A.marketPrices(pids, { signal: cx.signal, ttl: 3000 }));
        renderPos(); renderOrd(); if (bookHook) bookHook();   // the book marks this account's own resting orders
      } catch (e) {
        if (isAbort(e)) return;
        console.warn(e); behind = true; say();
        // a refresh that fails keeps what is shown and says from when it is, and is made again within a minute; a first
        // read that fails says so
        if (!positions.length && !orders.length) { err.live = e; renderPos(); renderOrd(); }
      }
    }
    // a busy account's events rarely leave a 500 ms lull, which a debounce waited for (20 s and more); a throttle reloads
    // at most every 3 s and still applies the last event
    const reloadThrottled = U.throttle(reload, 3000);
    // the latest fills and transfers over REST (again after a reconnect: the account streams send no snapshot), merged by
    // id with what the socket delivered meanwhile
    async function loadFills() {
      try { const f = await A.fillsPage(sid, null, 30, cx); const ids = new Set(f.rows.map((x) => x.id)); fills = U.sortBy(f.rows.concat(fills.filter((x) => !ids.has(x.id))), (x) => U.num(x.createdAt), true).slice(0, 100); err.fills = null; }
      catch (e) { if (isAbort(e)) return; err.fills = e; }
      if (!cx.signal.aborted) renderFills();
    }
    function loadEvents() {
      return A.transfersPage(sid, null, 10, cx).then((r) => {
        if (cx.signal.aborted) return;
        const rest = r.rows.map(transferItem); const ids = new Set(rest.map((x) => x.id));
        events = U.sortBy(rest.concat(events.filter((e) => e.kind === 'liq' || !ids.has(e.id))), (x) => U.num(x.t), true); err.events = null; renderEvents();
      }, (e) => { if (isAbort(e) || cx.signal.aborted) return; err.events = e; renderEvents(); });
    }
    await Promise.all([loadFills(), reload()]);
    if (cx.signal.aborted) return;   // the viewer left during the first loads: no subscription would ever be cleaned up
    U.replace(el, live);
    // the last transfers to start the feed with; the WebSocket adds the rest as they happen
    loadEvents();

    // WS subscriptions
    let curMarket = null, unsubBook = null;
    const throttledPos = U.throttle(renderPos, 1000), posAnew = U.debounce(renderPos, 100);   // (posAnew: the first ticks after a gap, together)
    cx.onCleanup(A.ws.onStatus(say)); cx.onCleanup(U.every(5000, say));
    cx.onCleanup(U.every(60000, () => { const off = A.ws.status !== 'open'; if (off || behind) reload(); if (off) { loadFills(); loadEvents(); const prod = ref.byTicker[curMarket]; if (prod) loadTrades(curMarket, prod); } }));
    for (const p of ref.active) cx.onCleanup(A.ws.subscribe('Ticker', p.ticker, (m) => { const d = m.data, anew = !(U.since((marks[d.s] || {}).at) < 5000); marks[d.s] = { mark: U.num(d.markPx), bid: U.num(d.bidPx), ask: U.num(d.askPx), at: Date.now() }; if (positions.some((x) => ref.byId[x.productId] && ref.byId[x.productId].ticker === d.s)) (anew ? posAnew : throttledPos)(); if (d.s === curMarket) drawBook(); }));
    cx.onCleanup(A.ws.subscribe('PositionUpdate', sid, () => reloadThrottled()));
    cx.onCleanup(A.ws.subscribe('OrderUpdate', sid, () => reloadThrottled()));
    cx.onCleanup(A.ws.subscribe('OrderFill', sid, (m) => {
      const d = m.data || {}; const items = Array.isArray(d.d) ? d.d : [];
      for (const it of items) {
        const prod = ref.byTicker[it.s];
        fills.unshift({ id: it.id, orderId: it.oid, productId: prod ? prod.id : it.s, side: it.sd, filled: it.sz, price: it.px, feeUsd: it.fee, isMaker: it.m, type: it.typ, createdAt: it.t || d.t, newAt: Date.now() });
      }
      fills = fills.slice(0, 100); renderFills(); reloadThrottled();
    }));
    // deposits, withdrawals and conversions as their status changes, and liquidations (each closes a pool's positions)
    cx.onCleanup(A.ws.subscribe('TokenTransfer', sid, (m) => { events = pushEvent(events, wsTransferItem(m)); renderEvents(); }));
    cx.onCleanup(A.ws.subscribe('SubaccountLiquidation', sid, (m) => { events = pushEvent(events, wsLiqItem(m)); renderEvents(); reloadThrottled(); }));

    // a reconnect (the laptop slept, the network dropped, Meridian closed the socket at its time limit): the account
    // streams send no snapshot when they are subscribed again (only L2Book does), so positions, orders, fills, transfers
    // and the market's trades are read over REST, or what happened during the outage would never show
    // (one that opens only after a refusal missed as much)
    let wsDown = false;
    cx.onCleanup(A.ws.onStatus((s) => {
      if (s === 'closed') wsDown = true;
      if (s === 'open' && wsDown) { wsDown = false; reload(); loadFills(); loadEvents(); const prod = ref.byTicker[curMarket]; if (prod) loadTrades(curMarket, prod); }
    }));

    // order book
    // (lb.loaded: the market's first message is in; until then the book shows its loader)
    const lb = AN.liveBook(), { bids, asks } = lb;
    // whenever the book is asked for anew (a new connection, a tab that was hidden) its next message is the whole book. It
    // carries the latest update's pt and t, so after a gap of exactly one update it would still chain: start afresh then
    const bookOpts = { again: lb.restart };
    cx.onCleanup(U.every(5000, () => { if (!lb.loaded && A.ws.status !== 'open' && !early()) U.replace(book, UI.empty('The order book comes over the live connection, and there is none right now')); }));
    let centerNext = true;    // the next render of a full book scrolls the spread into the middle of its box
    // every resting limit order of every account (AN.restingOrders), read on request: the public book has no owners.
    // A full read asks every subaccount (one request each); a quick read asks again only the subaccounts that had orders
    // resting (a market maker re-quoting moves the book every few seconds)
    let l3 = null, l3Busy = null, l3Err = null, l3Progress = null, l3Tried = 0, l3FullTried = 0, l3WantFull = false;
    const L3_QUICK_MS = 5000, L3_FULL_MS = 10 * 60000;   // (540 requests a full read, nearly every one of an account without an order)
    function readOrders(full = true) {
      // a full read asked for during another read runs after it
      if (l3Busy) { if (full) l3WantFull = true; return l3Busy; }
      if (!l3) full = true;
      l3Err = null; l3Tried = Date.now(); if (full) { l3WantFull = false; l3FullTried = l3Tried; l3Progress = [0, 0]; }
      again.disabled = true;
      l3Busy = (async () => {
        const all = full ? await A.allSubaccounts({ signal: cx.signal }) : null;
        const subs = all ? all.filter((s) => !U.isExcluded(s.account)) : null;   // the left-out wallets (U.EXCLUDED), as on the dashboard's maps
        const owner = full ? new Map(subs.map((s) => [s.id, s.account])) : l3.owner;
        const ids = full ? subs.map((s) => s.id) : Array.from(new Set([sid, ...l3.orders.map((o) => o.sid), ...l3.failedIds]));
        if (full) { l3Progress = [0, ids.length]; renderNote(); }
        const res = await U.pLimit(ids.map((id) => () => A.openOrders(id, { signal: cx.signal })), 8, full ? (n) => { l3Progress = [n, ids.length]; renderNote(); } : null);
        if (cx.signal.aborted) return;
        const rows = [], failedIds = new Set(); let truncated = 0;
        res.forEach((r, i) => { if (!r.ok) { failedIds.add(ids[i]); return; } if (r.value.truncated) truncated++; rows.push(...r.value); });
        if (failedIds.size === ids.length && ids.length) throw new Error('no account\'s orders could be read');
        const fresh = AN.restingOrders(rows, (id) => owner.get(id)), now = Date.now();
        // the orders last known of the subaccounts it could not read stay (named in the note), and a quick read keeps
        // those of the subaccounts it did not ask
        const asked = new Set(ids);
        const kept = l3 ? l3.orders.filter((o) => failedIds.has(o.sid) || (!full && !asked.has(o.sid))) : [];
        l3 = full ? { at: now, fullAt: now, orders: kept.concat(fresh), owner, accounts: ids.length, failedIds, truncated, listCut: !!all.truncated }
          : Object.assign({}, l3, { at: now, orders: kept.concat(fresh), failedIds, truncated: Math.max(l3.truncated, truncated) });
      })().catch((e) => { if (!isAbort(e)) l3Err = e; }).finally(() => {
        l3Busy = null; l3Progress = null; if (cx.signal.aborted) return;
        if (l3WantFull) readOrders(true); else renderBook();
      });
      return l3Busy;
    }
    function setBookMode(v) {
      if (!BOOK_MODES.includes(v)) return;
      bookMode = v; U.storage.set('md.book.mode', v); bookSeg.set(v);
      if (!bookHook) return;   // still loading: the book starts in this mode
      centerNext = true;
      if (v === 'orders' && (!l3 || U.since(l3.fullAt) > L3_FULL_MS)) readOrders(true);
      renderBook();
    }
    const sideWord = (s) => (s === 'a' ? 'sell' : 'buy');
    // this account's resting orders as of its last reload (OrderUpdate), in place of the read's: they are fresher
    const ordersNow = () => (l3 ? l3.orders.filter((o) => o.sid !== sid).concat(AN.restingOrders(orders, () => sa.account || st.addr)) : []);
    const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many);
    const setNote = (text, button) => { U.replaceLive(noteText, text); again.hidden = !button; again.disabled = !!l3Busy; };
    function renderNote() {
      const prod = ref.byTicker[curMarket];
      if (!prod || !lb.loaded) { setNote('', false); return; }
      const na = Array.from(asks.values()).filter((q) => q > 0).length, nb = Array.from(bids.values()).filter((q) => q > 0).length;
      if (bookMode === 'top') {
        setNote(na > BOOK_TOP || nb > BOOK_TOP ? `The ${BOOK_TOP} levels nearest the spread on each side, of ${plural(na, 'ask', 'asks')} and ${plural(nb, 'bid', 'bids')}` : `Every level: ${plural(na, 'ask', 'asks')} and ${plural(nb, 'bid', 'bids')}`, false);
        return;
      }
      if (bookMode === 'all') { setNote(`Every price level with a resting limit order: ${plural(na, 'ask', 'asks')} and ${plural(nb, 'bid', 'bids')}`, false); return; }
      // the page opened on Orders (the remembered choice): the first read starts with the first book the viewer sees
      if (!l3 && !l3Busy && !l3FullTried && !document.hidden) readOrders(true);
      const reading = l3Progress ? `${l3 ? 'reading all subaccounts again' : 'Reading every account\'s working orders'}… ${l3Progress[0]} of ${l3Progress[1] || '?'}` : null;
      if (reading && !l3) { setNote(reading, false); return; }
      if (!l3) { setNote(l3Err ? 'The orders could not be read (' + (l3Err.message || l3Err) + ').' : l3Busy ? 'Reading every account\'s working orders…' : '', !!l3Err || !l3Busy); return; }
      const list = ordersNow(), here = list.filter((o) => o.productId === prod.id);
      const owners = new Set(here.map((o) => o.account || o.sid)).size, nf = l3.failedIds.size;
      const ck = AN.bookCheck(asks, bids, list, prod.id), live = na + nb;
      const parts = [`${plural(here.length, 'resting limit order', 'resting limit orders')} from ${plural(owners, 'account', 'accounts')}: `
        + `${nf ? (l3.accounts - nf) + ' of ' + l3.accounts : 'all ' + l3.accounts} subaccounts read at ${U.fmtTime(l3.fullAt)}`
        + (l3.at > l3.fullAt ? `, those with orders again at ${U.fmtTime(l3.at)}` : '')];
      parts.push(!live && !here.length ? 'the live book is empty'
        : !ck.differ.length ? `they add up to the live book at ${live === 1 ? 'its one level' : 'all ' + live + ' levels'}`
        : `${plural(ck.differ.length, 'price level differs', 'price levels differ')} from the live book (orders placed, changed, filled or canceled since)`);
      if (nf) parts.push(`${plural(nf, 'subaccount', 'subaccounts')} could not be read: ${nf === 1 ? 'its' : 'their'} orders as last read`);
      if (l3.truncated) parts.push(`${l3.truncated === 1 ? '1 subaccount has' : l3.truncated + ' subaccounts have'} more than 1,000 working orders: only the first 1,000 are here`);
      if (l3.listCut) parts.push('the subaccount list was cut short');
      if (l3Err) parts.push('the last read failed (' + (l3Err.message || l3Err) + ')');
      if (reading) parts.push(reading);
      setNote(parts.join(' · ') + '.', true);
      // the book moved on: ask the subaccounts with orders again (every 5 s at most), and every subaccount every ten
      // minutes at most (a new account's orders; the button does it at once); never while the tab is hidden. A failed read counts as a read
      if (ck.differ.length && !l3Busy && !document.hidden) {
        if (U.since(Math.max(l3.fullAt, l3FullTried)) > L3_FULL_MS) readOrders(true);
        else if (U.since(Math.max(l3.at, l3Tried)) > L3_QUICK_MS) readOrders(false);
      }
    }
    function renderBook() {
      const prod = ref.byTicker[curMarket]; if (!prod || !lb.loaded) return;
      const tick = prod.tickSize, lot = prod.lotSize, unit = baseOf(prod), full = bookMode !== 'top', byOrder = bookMode === 'orders' && !!l3;
      const now = centerNext || byOrder !== book.classList.contains('pause-hover');   // the market or the view the visitor chose, or the orders once they are read: shown at once
      book.classList.toggle('full', full); book.classList.toggle('pause-hover', byOrder);
      const all = (m, asc) => Array.from(m.entries()).filter(([, q]) => q > 0).sort((x, y) => (asc ? x[0] - y[0] : y[0] - x[0]));
      const a = all(asks, true), b = all(bids, false);
      // this account's own resting orders, by side and price (marked on their levels)
      const own = AN.ordersAtLevels(AN.restingOrders(orders), prod.id);
      const m = marks[curMarket];
      // the centre as Meridian's book shows it: the mid price, the mark (its oracle price) beside it, the spread at 2 dp
      const bm = AN.bookMid(a.length ? a[0][0] : null, b.length ? b[0][0] : null);
      const mid = h('div.mid', h('span.bold', { title: 'Mid price: (best bid + best ask) ÷ 2, the centre of Meridian\'s order book' }, bm.mid != null ? U.fmtPrice(bm.mid, tick) : '—'),
        m && m.mark ? h('span.dim.xs', { title: 'Mark price (the oracle price Meridian\'s app shows beside the mid), which open positions are valued at' }, '  mark ' + U.fmtPrice(m.mark, tick)) : null,
        h('span.dim.xs', bm.spreadPct != null ? '  spread ' + U.fmtPct(bm.spreadPct, { dp: 2 }) : ''));
      let head, upper, lower;
      if (byOrder) {
        // one row per order; within a price the oldest sits nearest the spread. The bar is the order's USD value
        // against the largest order on this market
        const list = ordersNow().filter((o) => o.productId === prod.id);
        const sellO = list.filter((o) => o.side === 'a').sort((x, y) => y.price - x.price || y.createdAt - x.createdAt);
        const buyO = list.filter((o) => o.side === 'b').sort((x, y) => y.price - x.price || x.createdAt - y.createdAt);
        const maxUsd = Math.max(1e-9, ...list.map((o) => o.qty * o.price));
        const tip = (o) => `${sideWord(o.side)} ${U.fmtQty(o.qty, lot)} ${unit} at ${U.fmtPrice(o.price, tick)} (${U.fmtUsd(o.qty * o.price)})`
          + (o.createdAt ? ' · placed ' + U.fmtDateTime(o.createdAt) : '') + (o.expiresAt ? ' · expires ' + U.fmtDateTime(o.expiresAt) : '')
          + (o.postOnly ? ' · post-only' : '') + (o.reduceOnly ? ' · reduce-only' : '') + (o.account ? ' · account ' + o.account : '') + ' · subaccount ' + o.sid;
        const who = (o) => (o.sid === sid ? h('span.own', 'this account') : o.account ? h('a', { href: U.accountUrl(o.account, o.sid, 'live') }, U.shortAddr(o.account, 4)) : h('span.dim', '—'));
        const row = (o) => h('div.lvl.ord', { class: (o.side === 'a' ? 'ask' : 'bid') + (o.sid === sid ? ' mine' : ''), title: tip(o), dataset: { focusKey: 'ord:' + o.id } },
          h('i', { style: { width: ((o.qty * o.price) / maxUsd) * 100 + '%' } }), h('span', U.fmtPrice(o.price, tick)), h('span', U.fmtQty(o.qty, lot)), h('span', who(o)), h('span', o.createdAt ? U.fmtAgo(o.createdAt).replace(' ago', '') : '—'));
        head = h('div.hdr.ord', h('span', 'Price'), h('span', 'Size (' + unit + ')'), h('span', 'Account'), h('span', 'Age'));
        upper = sellO.length ? sellO.map(row) : [h('div.book-empty', 'No resting sell orders')];
        lower = buyO.length ? buyO.map(row) : [h('div.book-empty', 'No resting buy orders')];
      } else {
        const ta = full ? a : a.slice(0, BOOK_TOP), tb = full ? b : b.slice(0, BOOK_TOP);
        // Total as Meridian's book shows it by default: the size from the touch out to this level, in the base asset, at
        // its lot size; the levels' USD value (each at its own price) is the row's tooltip, and the bars follow the size
        const rowsA = AN.bookDepth(ta).map((r) => Object.assign(r, { side: 'a' })), rowsB = AN.bookDepth(tb).map((r) => Object.assign(r, { side: 'b' }));
        const max = Math.max(rowsA.length ? rowsA[rowsA.length - 1].c : 0, rowsB.length ? rowsB[rowsB.length - 1].c : 0, 1e-9);
        const lvl = (r) => {
          const mineQ = own[r.side].get(r.p);
          return h('div.lvl', { class: (r.side === 'a' ? 'ask' : 'bid') + (mineQ ? ' mine' : ''), title: `From the touch to this level: ${U.fmtQty(r.c, lot)} ${unit}, worth ${U.fmtUsd(r.usd)} (each level at its own price)` + (mineQ ? `\nThis account: ${U.fmtQty(mineQ, lot)} of the ${U.fmtQty(r.q, lot)} at this price` : ''), dataset: { focusKey: 'lvl:' + r.side + r.p } },
            h('i', { style: { width: (r.c / max) * 100 + '%' } }), h('span', U.fmtPrice(r.p, tick)), h('span', U.fmtQty(r.q, lot)), h('span', U.fmtQty(r.c, lot)));
        };
        head = h('div.hdr', h('span', 'Price'), h('span', 'Size (' + unit + ')'), h('span', { title: 'The size from the touch out to the level, as Meridian\'s order book shows it; hover or tap a level for its USD value' }, 'Total (' + unit + ')'));
        upper = rowsA.length ? rowsA.slice().reverse().map(lvl) : [h('div.book-empty', 'No asks')];
        lower = rowsB.length ? rowsB.map(lvl) : [h('div.book-empty', 'No bids')];
      }
      // a full book scrolls in its own box: keep the spread where the viewer left it while levels come and go above it
      const at = () => (full ? book.querySelector('.mid') : null), was = centerNext ? null : at(), off = was ? was.offsetTop - book.scrollTop : null;
      (now ? U.replaceNow : U.replaceLive)(book, head, upper, mid, lower);
      const is = at();
      if (is && centerNext) book.scrollTop = Math.max(0, is.offsetTop - (book.clientHeight - is.offsetHeight) / 2);
      else if (is && off != null) book.scrollTop = Math.max(0, is.offsetTop - off);
      centerNext = false;
      U.replaceLive(bookTitle, prod.displayTicker + ' · mid ' + (bm.mid != null ? U.fmtPrice(bm.mid, tick) : '—') + ' · mark ' + (m && m.mark ? U.fmtPrice(m.mark, tick) : '—'));
      renderNote();
    }
    // (a busy market's book moves many times a second: twice is what an eye follows)
    const drawBook = U.throttle(renderBook, 500);
    bookHook = renderBook;
    const onShow = () => { if (!document.hidden && bookMode === 'orders') renderBook(); };
    document.addEventListener('visibilitychange', onShow);
    cx.onCleanup(() => document.removeEventListener('visibilitychange', onShow));
    let unsubTrades = null, mktRows = [];
    const mktRow = (t) => h('div.it', { class: (U.justIn(t) ? 'flash ' : '') + (t.mine ? 'mine' : ''), dataset: { focusKey: 'mkt:' + t.id } }, h('span.t', U.fmtFeedTime(t.t)), U.sideEl(t.side), h('span.num', U.fmtQty(t.size, t.lot) + ' @ ' + U.fmtPrice(t.price, t.tick)), h('span.grow'), h('span.num.dim', U.fmtUsd(U.num(t.size) * U.num(t.price))), t.mine ? UI.chip(t.mine, 'accent') : null);
    const renderMkt = () => U.replaceLive(mktTrades, mktRows.length ? mktRows.slice(0, 80).map(mktRow) : err.mkt ? failNote('The trades', err.mkt, () => selectMarket(curMarket)) : UI.empty('No trades yet'));
    // the market's latest trades over REST, merged by id with what the socket delivered meanwhile (again after a reconnect)
    function loadTrades(ticker, prod) {
      A.trades(prod.id, 40, cx).then((rows) => { if (curMarket !== ticker) return; mktRows = U.sortBy(rows.map((r) => ({ id: r.id, t: r.createdAt, tick: prod.tickSize, lot: prod.lotSize, side: r.takerSide, size: r.filled, price: r.price })).concat(mktRows.filter((x) => !rows.some((r) => r.id === x.id))), (t) => t.t, true); err.mkt = null; renderMkt(); }).catch((e) => { if (curMarket === ticker && !isAbort(e)) { err.mkt = e; renderMkt(); } });
    }
    let lastResub = 0, resubTimer = null;
    cx.onCleanup(() => clearTimeout(resubTimer));
    function selectMarket(ticker) {
      clearTimeout(resubTimer); resubTimer = null;
      if (unsubBook) unsubBook();
      if (unsubTrades) unsubTrades();
      curMarket = ticker; lb.clear(); mkSel.value = ticker; centerNext = true;
      book.classList.remove('full', 'pause-hover'); U.replace(book, UI.loading('Loading order book…')); noteText.textContent = ''; again.hidden = true;
      const prod = ref.byTicker[ticker];
      mktRows = []; err.mkt = null; U.replace(mktTrades, UI.loading('Loading trades…')); mktTitle.textContent = prod ? prod.displayTicker + ' · all accounts' : '';
      if (prod) {
        loadTrades(ticker, prod);
        unsubTrades = A.ws.subscribe('TradeFill', ticker, (m) => {
          const d = m.data || {};
          for (const it of d.d || []) { const sids = it.sids || []; const mine = sids[0] === sa.id ? 'this account · taker' : sids[1] === sa.id ? 'this account · maker' : null; mktRows.unshift({ id: it.id, t: d.t || m.t, tick: prod.tickSize, lot: prod.lotSize, side: it.sd, size: it.sz, price: it.px, mine, newAt: Date.now() }); }
          mktRows = mktRows.slice(0, 200); renderMkt();
        });
      }
      // after a missed update (AN.liveBook, behind) the whole book is asked for again, at most every 10 s: resubscribing
      // sends it
      const askAgain = () => {
        resubTimer = null; if (!lb.behind || curMarket !== ticker || cx.signal.aborted) return;
        lastResub = Date.now(); if (unsubBook) unsubBook(); unsubBook = A.ws.subscribe('L2Book', ticker, onBook, bookOpts);
      };
      const onBook = (m) => {
        if (curMarket !== ticker) return;
        // (a market's first book at once: a price that came just before it had begun the half second, with nothing to draw)
        const first = !lb.loaded; lb.apply(m.data || {}); (first ? renderBook : drawBook)();
        if (lb.behind && !resubTimer) resubTimer = setTimeout(askAgain, Math.max(0, lastResub + 10000 - Date.now()));
      };
      unsubBook = A.ws.subscribe('L2Book', ticker, onBook, bookOpts);
      cx.onCleanup(() => { if (unsubBook) unsubBook(); if (unsubTrades) unsubTrades(); });
    }
    const biggest = positions.length ? U.sortBy(positions, (p) => Math.abs(U.num(p.cost)), true)[0] : null;
    selectMarket(biggest && ref.byId[biggest.productId] ? ref.byId[biggest.productId].ticker : (ref.active[0] && ref.active[0].ticker));
  }

  // =====================================================================
  // Performance
  // =====================================================================
  async function mountPerformance(el, st, cx) {
    const { sa, ref } = st; const sid = sa.id;
    U.replace(el, UI.loading('Crunching positions and history…'));
    const o = { signal: cx.signal, ttl: 60000 }, born = sa.createdAt;
    const [positions, fills, rows, ledger, given, { open: openPos, acct }, volAll] = await Promise.all([
      A.positions(sid, Object.assign({ maxPages: AN.POS_PAGES }, o)),
      A.fills(sid, { maxPages: 5, signal: cx.signal }).catch(() => []),
      AN.loadRows(sid, 'all', born, o), AN.loadSeries(sid, Object.assign({ start: AN.startFor('all', born), resolution: 'day1', withVolume: false, withUpnl: false }, o)),
      A.performance(sid, cx).catch((e) => { if (isAbort(e)) throw e; return null; }), stateNow(sid, ref, { signal: cx.signal, ttl: 5000 }), A.totalVolume(sid, o).catch(() => null),
    ]);
    const live = AN.upToNow({ perf: perfNow(given), rows, ledger, acct, ms: U.DAY, iv: 'all' }), perf = live.perf;
    const ps = AN.positionStats(positions, ref), x = AN.periodStats(perf && perf.all, live.rows, { iv: 'all', createdAt: born, now: live.at });
    // the exchange counts every position ever closed; the list above ends at the newest 5,000
    const closed = x.closed == null ? ps.closed.length : x.closed, winRate = x.closed == null ? ps.winRate : x.winRate, won = Math.round((closed * U.num(winRate)) / 100);
    const owed = U.sum(openPos, (p) => U.num(p.fundingUsd)), owedFees = U.sum(openPos, (p) => U.num(p.positionFeeUsd));   // charged to the open positions, not settled yet
    const fundAll = U.sum(ledger, (b) => b.funding) - owed, fees = U.sum(ledger, (b) => b.fee), posFees = U.sum(ledger, (b) => b.posFee) + owedFees, wFees = U.sum(ledger, (b) => b.wfee);
    const besides = [Math.abs(posFees) > 0.005 ? U.fmtUsd(posFees) + ' position fees (settled or still owed)' : null, wFees > 0.005 ? U.fmtUsd(wFees) + ' for withdrawals' : null].filter(Boolean);
    const dwDp = Math.max(x.deposits, x.withdrawals) >= 1000 ? 0 : 2;   // one precision for both numbers in the tile
    const makerN = fills.filter((f) => f.isMaker).length;
    // what decides first, as tiles: what was made, how, and at what risk; the other figures as a list under the charts
    // (sixteen equal tiles stood before the first chart: 1,480 px of them on a phone)
    const m = (k, v, s, cls, title) => withTitle(UI.stat(k, v, s, cls), title);
    const row = (k, v, s, cls, title) => h('div.fig', h('div.k', h('span', { title: title || null }, k), s ? h('div.s', U.kid(s)) : null), h('div.v', { class: cls || '' }, v));
    const grid = h('div.stats',
      m('Total PnL', fmtS(x.pnl), 'net · incl. unrealized', U.pnlClass(x.pnl), PNL_TITLE + owedNote(owed + owedFees) + ownNote(perf)),
      m('ROI', x.roi != null ? U.fmtPct(x.roi, { sign: true, dp: 1 }) : '—', 'on deposits', U.pnlClass(x.roi), 'Total PnL ÷ the deposits since the account was created'),
      m('Trading return', x.twr != null ? U.fmtPct(x.twr, { sign: true, dp: 1 }) : '—', 'transfers left out', U.pnlClass(x.twr), TWR_TITLE + ownTwrNote(perf, x, 'day')),
      m('Win rate', winRate != null ? U.fmtPct(winRate, { dp: 1 }) : '—', `${won}W / ${closed - won}L of ${closed} closed`, '', WIN_TITLE),
      m('Profit factor', ps.profitFactor == null ? '—' : ps.profitFactor === Infinity ? '∞' : U.fmtNum(ps.profitFactor, 2), 'net wins ÷ net losses'),
      m('Expectancy', ps.expectancy != null ? fmtS(ps.expectancy) : '—', 'avg net per closed position', U.pnlClass(ps.expectancy)),
      m('Max drawdown', U.fmtDd(x.ddPct), x.ddFloor ? (x.ddPct == null ? null : 'or larger') : fallDates(perf && perf.all), '', DD_TITLE + (fallDates(perf && perf.all) ? ' The dates: when it began and when it ended.' : '') + ownDdNote(perf, x, 'day')),
      m('Sharpe', U.ratioFmt(x.sharpe), 'daily returns, annualized', '', 'The site\'s own figure: the mean of the daily returns in the exchange\'s history over how much they vary'));
    const figures = h('div.figs',   // (read down: how it trades, then what it cost and moved)
      row('Avg win / loss', (ps.avgWin != null ? U.fmtUsd(ps.avgWin) : '—') + ' / ' + (ps.avgLoss != null ? U.fmtUsd(ps.avgLoss) : '—')),
      row('Largest win / loss', (ps.largestWin != null ? U.fmtUsd(ps.largestWin) : '—') + ' / ' + (ps.largestLoss != null ? U.fmtUsd(ps.largestLoss) : '—')),
      row('Trading style', ps.style, ps.avgDuration != null ? 'avg hold ' + U.fmtDuration(ps.avgDuration) : 'no closed positions'),
      row('Long / short', `${ps.longs} / ${ps.shorts}`, 'positions'),
      // (the exchange's count where the list ends before the first position)
      row('Positions', positions.truncated && x.closed == null ? U.fmtNum(ps.count, 0) + '+' : U.fmtNum(positions.truncated ? x.closed + openPos.length : ps.count, 0), `${ps.open.length} open · ${ps.liquidated} liquidated`),
      row('Volume', volAll == null ? '—' : U.fmtUsd(volAll, { compact: true })),
      row('Fees paid', U.fmtUsd(fees + posFees + wFees), [besides.length ? 'incl. ' + besides.join(' and ') : null, fills.length ? `${U.fmtPct((makerN / fills.length) * 100, { dp: 0 })} maker of last ${fills.length} fills` : null].filter(Boolean).join(' · ') || null),
      row('Funding (net)', fmtS(fundAll), 'positive = received · incl. unsettled on open positions', U.pnlClass(fundAll)),
      row('Deposits / withdrawals', U.fmtUsd(x.deposits, { compact: true, dp: dwDp }) + ' / ' + U.fmtUsd(x.withdrawals, { compact: true, dp: dwDp })));

    const c1 = h('canvas'), c2 = h('canvas'), c3 = h('canvas');
    const perMarket = UI.table({
      cols: [
        { key: 'm', label: 'Market', render: (r) => UI.marketCell(r.ticker) },
        { key: 'count', label: 'Positions', num: true, render: (r) => String(r.count) },
        { key: 'closed', label: 'Closed', num: true, render: (r) => String(r.closed) },
        { key: 'wr', label: 'Win rate', num: true, render: (r) => (r.closed ? U.fmtPct((r.wins / r.closed) * 100, { dp: 0 }) : '—') },
        { key: 'pnl', label: 'Net PnL (closed)', num: true, title: 'The site\'s net result of the closed positions: realized PnL less trading and position fees, plus funding (Meridian\'s Closed P&L leaves position fees out)', render: (r) => U.pnlEl(r.pnl) },
        { key: 'vol', label: 'Volume', num: true, render: (r) => U.fmtUsd(r.vol, { compact: true }) },
        { key: 'ls', label: 'Long %', num: true, render: (r) => U.fmtPct((r.longs / r.count) * 100, { dp: 0 }) },
      ], rows: ps.byMarket, empty: 'No positions yet', phone: { title: 'm', aside: 'pnl' },
    });
    // the months under the days, as figures: "what did I make this month" stood nowhere but in the Tax center
    const months = AN.byMonth(x.bars).slice(-6).reverse(), thisMonth = AN.byMonth([{ t: U.now(), v: 0 }])[0].t, monthName = (t) => new Date(t).toLocaleDateString('en-US', { month: 'long', timeZone: 'UTC', year: new Date(t).getUTCFullYear() === new Date(U.now()).getUTCFullYear() ? undefined : 'numeric' });
    const byMonth = h('div.months', { title: 'The days\' PnL added up by UTC month' + (AN.byMonth(x.bars).length > 6 ? ', the last six' : '') }, months.map((b) => h('span', h('span.dim', (b.t === thisMonth ? 'This month' : monthName(b.t)) + ' '), U.pnlEl(b.v))));   // (in its first minutes the newest one can be the month before: the exchange's figures are older)
    const dayNote = 'UTC days, today up to now: together they add up to Total PnL. Meridian\'s own P&L calendar leaves position fees and the fees of withdrawals out, so on a day with one of them its figure is higher; it labels a UTC day with the local date that day starts on, a date earlier west of UTC.';
    U.replace(el, h('div.stack', grid, h('div.row', { style: { marginTop: '-8px' } }, h('span.grow'), MD.defsLink()),
      h('div.grid.cols-2', h('div.card', h('h3', { 'aria-level': 2, style: { marginBottom: '10px' } }, 'Cumulative PnL'), h('div.chart-box.sm', c1), h('div.chart-note', 'Since the account was created, ending at Total PnL.')), h('div.card', h('h3', { 'aria-level': 2, style: { marginBottom: '10px' } }, 'Daily PnL'), h('div.chart-box.sm', c2), byMonth, UI.explain(h('div.chart-note', dayNote), 'What a day\'s bar holds'))),
      UI.card('Trades, costs and transfers', figures, h('span.dim.small', 'all time')),
      h('div.grid.cols-2.wl', UI.card('By market', perMarket), h('div.card.chart-fill', h('h3', { style: { marginBottom: '10px', flex: 'none' } }, 'Net PnL by market (closed)'), h('div.chart-box.sm', c3))),
      positions.truncated ? h('div.notice', `Only the most recent ${positions.length.toLocaleString('en-US')} positions were analysed.`) : null));
    const nowT = U.now();
    const col = C.colors();
    C.timeSeries(c1, { points: x.curve.map((c) => ({ x: c.t, y: c.v })), signColors: true, label: 'PnL', xMax: nowT });   // real instants: local date and time
    C.timeSeries(c2, { points: x.bars.map((b) => ({ x: b.t, y: b.v })), type: 'bar', color: col.accent, signColors: true, label: 'PnL', xMax: nowT, titleFmt: U.fmtDayUTC });
    const closedMk = ps.byMarket.filter((r) => r.closed > 0);   // a market with only an open position has no closed result to show
    C.bars(c3, closedMk.map((r) => r.ticker), closedMk.map((r) => r.pnl), { horizontal: true });
  }

  /** One line on the Overview: the account's Predict result, the same figures as its Predict tab, loaded after the page.
   *  Nothing when the account has no Predict activity or its Predict wallet cannot be looked up. */
  /** A Predict wallet's winnings to claim: read from the winning tokens it holds (F.claim), else an estimate, said as one
   *  (as on its Predict page) */
  function toClaim(F, dp = () => ({})) {
    const v = U.fmtUsd(F.unclaimedPayout, dp(F.unclaimedPayout));
    return F.claim ? { text: v + ' to claim', cls: 'pos', title: null } : { text: v + ' won, not marked as claimed', cls: 'muted', title: 'An estimate: the balances to claim were not read. A prediction already paid through another claim on the same picks still counts here' };
  }
  async function predictGlance(slot, st, cx) {
    await MD.need('predict');   // P.walletHeadline is in the Predict pages' scripts
    const P = MD.predict;
    const r = await P.wallets.predictAddress(st.addr, { signal: cx.signal });
    if (cx.signal.aborted || r.error || r.active === false) return;
    const x = await P.walletHeadline(r.address, cx);
    if (cx.signal.aborted || !x) return;
    const F = x.F; const n = x.agg ? x.agg.n : x.mine.length;
    const sep = () => h('span.dim.small', '·');
    const dp = (v) => (Math.abs(U.num(v)) >= 100 ? { dp: 0 } : {});   // as on the Predict tab: whole dollars from $100
    const toTab = h('a.small', { href: U.accountUrl(st.addr, st.sa.id, 'predict'), title: 'Open the Predict tab', onclick: (e) => { if (st.showTab) { e.preventDefault(); st.showTab('predict'); } } }, 'Predict tab →');
    U.replace(slot, UI.chip('Predict', 'accent'),
      h('span.small', { title: F.sponsorNote ? U.capitalize(F.sponsorNote) : null }, h('span.dim', x.isMaker ? (x.marketMaker ? 'Maker PnL ' : 'Counterparty PnL ') : 'Net PnL '), U.pnlEl(F.pnl, dp(F.pnl)), F.sponsorNote ? h('span.dim', ' on its own stakes') : null), sep(),
      // the record as Meridian's app counts it (each prediction at its verdict, unless sold before), the site's count in the title
      h('span.small', `${U.fmtNum(n, 0)} prediction${n === 1 ? '' : 's'} · `, h('span', { title: F.recordTitle || null }, `${U.fmtNum(F.won || 0, 0)}W / ${U.fmtNum(F.lost || 0, 0)}L`), F.open ? ` · ${U.fmtNum(F.open, 0)} open` : ''),
      F.unclaimedWon && !x.isMaker ? [sep(), ((w) => h('span.small.' + w.cls, { title: w.title }, w.text))(toClaim(F, dp))] : null,
      sep(), toTab);
    slot.title = 'Meridian Predict, from ' + (r.via ? 'this account\'s Predict wallet ' + r.via + ' (the smart account the Meridian app places its predictions from)' : r.address);
  }

  // =====================================================================
  // Predict (same view as #/predict/bettor, inline)
  // =====================================================================
  // Predictions are not placed from the perps address: the Meridian app places them through a smart account the
  // address owns (its Predict wallet, js/predict/wallets.js), so the tab shows that wallet.
  async function mountPredict(el, st, cx) {
    const wrap = h('div', UI.loading('Finding this account\'s Predict wallet…'));
    const who = h('span.dim.small');
    const openBtn = h('a.btn.sm.ghost', { href: '#/predict/bettor?address=' + encodeURIComponent(st.addr) }, U.icon('external'), 'Open in Predict section');
    U.replace(el, h('div.stack', h('div.row.wrap', { style: { gap: '6px' } }, who, h('span.grow'), openBtn), wrap));
    const [r0] = await Promise.all([MD.predict.wallets.predictAddress(st.addr, { signal: cx.signal }), MD.need('predict')]);   // (renderBettor is in the Predict pages' scripts)
    if (cx.signal.aborted) return;
    // a Predict wallet the site leaves out (U.EXCLUDED) is no Predict wallet here: never named, linked or shown
    const r = Object.assign({}, r0);
    if (r.via && U.isExcluded(r.via)) { r.via = null; r.address = st.addr; }
    if (r.also && U.isExcluded(r.also)) r.also = null;
    openBtn.href = U.href('#/predict/bettor?address=' + encodeURIComponent(r.address));
    if (r.error) U.replace(who, h('span.small', { style: { color: 'var(--amber)' } }, 'Could not look up this account\'s Predict wallet (the Robinhood Chain RPC did not answer): showing predictions placed from the address itself.'));
    else if (r.via) U.replace(who, 'Predict wallet ', h('a.addr', { href: '#/predict/bettor?address=' + r.via, title: r.via }, U.shortAddr(r.via, 6)), U.copyBtn(r.via), ' · the smart account this address controls; the Meridian app places its predictions from it',
      r.also ? h('span', { style: { color: 'var(--amber)' } }, ' · the address itself has predictions of its own too: ', h('a.addr', { href: '#/predict/bettor?address=' + r.also, title: r.also }, U.shortAddr(r.also, 4))) : null);
    else U.replace(who, 'Meridian Predict activity of this address');
    await MD.predict.renderBettor(wrap, r.address, cx, { embedded: true });
  }

  // =====================================================================
  // Rewards
  // =====================================================================
  // Meridian's referral program (its announcement, passed on by the site's owner 2026-10-20): until 31 Dec 2026 a referrer
  // gets 20% of the perps fees its referees pay (in USDe), 20% of the Meridian Points they earn, and USDe based on their
  // weighted volume on Meridian Predict; from 1 Jan 2027 the rate is 10%. Referral points are public (points/summary,
  // referralPoints); the USDe rewards are not: the app reads /v1/referral/summary with the owner's wallet signature.
  const REF_PROMO_END = Date.UTC(2027, 0, 1);   // the end of 31 Dec 2026 (UTC)
  const REF_TERMS = {
    promo: (t = Date.now()) => t < REF_PROMO_END,
    pointsShare: (t = Date.now()) => (t < REF_PROMO_END ? '20% until 31 Dec 2026, then 10%' : '10%'),
    daysLeft: (t = Date.now()) => Math.max(0, Math.ceil((REF_PROMO_END - t) / 86400000)),
  };
  /** The referral program, and what this address's public figure, its referral points, comes to over every season. */
  function referralCard(seasons, failed) {
    const t = Date.now(), promo = REF_TERMS.promo(t), days = REF_TERMS.daysLeft(t);
    const all = U.sum(seasons, (s) => U.num(s.referralPoints)), cur = seasons[0];
    return h('div.card',
      h('div.row', { style: { marginBottom: '8px', gap: '8px', alignItems: 'baseline' } }, h('h2', 'Referral program'), UI.chip(promo ? '20% until 31 Dec' : '10%', promo ? 'amber' : ''), h('span.grow'), promo ? h('span.dim.small', days + (days === 1 ? ' day' : ' days') + ' left at 20%') : null),
      h('p.muted', { style: { margin: '0 0 12px', maxWidth: '780px' } }, promo
        ? 'Meridian pays a referrer part of what the people it referred bring in. Until 31 Dec 2026: 20% of the perps fees they pay, in USDe; 20% of the Meridian Points they earn; and USDe based on their weighted volume on Meridian Predict. From 1 Jan 2027 the rate goes back to 10%.'
        : 'Meridian pays a referrer part of what the people it referred bring in: 10% of the perps fees they pay, in USDe, and of the Meridian Points they earn, and USDe based on their weighted volume on Meridian Predict (it was 20% until 31 Dec 2026).'),
      h('div.stats',
        withTitle(UI.stat('Referral points', failed ? '—' : U.fmtNum(all, 0), failed ? 'could not be read' : seasons.length > 1 ? 'all ' + seasons.length + ' seasons' : cur ? 'season ' + cur.season : 'none yet'), 'Public: Meridian\'s points data gives every address the points credited to it for the people it referred')),
      h('div.small.dim', { style: { marginTop: '10px' } }, 'Its USDe referral rewards, the fee share and the Predict rewards, are not public: Meridian\'s app shows them only to the address\'s owner, after a signature from its wallet, on the ', h('a', { href: A.REFERRALS_URL, target: '_blank', rel: 'noopener' }, 'Referrals page'), '.'));
  }
  /** The Rewards tab's "Last distribution" tile: the points the most recent distribution added to the season, trading and
   *  referral, against Meridian's figures from before it (the Rank tile says where it moved the rank). */
  const lastDrop = (s) => {
    const d = U.num(s.totalPoints) - U.num(s.previousTotalPoints), dr = U.num(s.referralPoints) - U.num(s.previousReferralPoints);
    const has = s.previousTotalPoints != null || s.previousReferralPoints != null;
    return withTitle(UI.stat('Last distribution', has ? (d + dr > 0 ? '+' : '') + U.fmtNum(d + dr, 0) : '—', has ? U.fmtNum(d, 0) + ' trading · ' + U.fmtNum(dr, 0) + ' referral' : null),
      'The points the most recent distribution added to this season: the season\'s totals now against Meridian\'s figures from before it' + (s.updatedAt ? ' (updated ' + U.fmtDateTime(s.updatedAt) + ')' : ''));
  };
  async function mountRewards(el, st, cx) {
    const { addr, sa } = st;
    U.replace(el, UI.loading('Loading points…'));
    // a read that fails is said as such ("No points recorded" and "No linked signers" read as facts); a tab left meanwhile
    // stops here (its abort is not a failed read)
    const fails = {};
    const or = (p, k, v) => p.catch((e) => { if (isAbort(e)) throw e; fails[k] = e; return v; });
    const orNull = (p) => p.catch((e) => { if (isAbort(e)) throw e; return null; });
    const [summaries, total, signers, quota] = await Promise.all([or(A.pointsSummary(addr, cx), 'points', []), orNull(A.pointsTotal(cx)), or(A.signers(sa.id, cx), 'signers', []), A.signerQuota(sa.id, cx).catch((e) => { if (isAbort(e)) throw e; return null; })]);
    const cards = [];
    const seasons = U.sortBy(summaries, (s) => s.season, true);
    // what was distributed in each of its seasons: a share of another season's total says nothing
    const totals = new Map(await Promise.all(seasons.map(async (s) => [s.season, await orNull(A.pointsTotal(cx, s.season))])));
    if (fails.points) cards.push(h('div.card', UI.error(fails.points, () => st.showTab('rewards'), 'The points could not be read: ')));
    else if (!seasons.length) {
      cards.push(h('div.card', h('div.empty', h('div', { style: { marginBottom: '6px' } }, 'No points recorded for this address yet.'), h('div.small', 'Meridian distributes points per season and epoch: this address has none in the epochs distributed so far.'))));
    }
    for (const s of seasons) {
      const inSeason = totals.get(s.season), share = inSeason && U.num(inSeason.totalPoints) > 0 ? (U.num(s.totalPoints) / U.num(inSeason.totalPoints)) * 100 : null;
      const epochs = h('div.chart-box.sm'); const cv = h('canvas'); epochs.appendChild(cv);
      const once = s.previousTotalPoints != null && !(U.num(s.previousTotalPoints) + U.num(s.previousReferralPoints) > 0);   // (every point from one distribution: no history to draw yet)
      // Total points as Meridian's points page: trading plus referral points (the API keeps them apart), the split under it
      const tp = U.num(s.totalPoints), rp = U.num(s.referralPoints);
      cards.push(h('div.card', h('div.row', { style: { marginBottom: '12px' } }, h('h2', 'Season ' + s.season), UI.chip('Tier ' + (s.tier != null ? s.tier : '—'), 'accent'), h('span.grow'), h('span.dim.small', 'updated ' + U.fmtAgo(s.updatedAt))),
        h('div.stats', UI.stat('Rank', s.rank ? '#' + s.rank : '—', s.previousRank > 0 && s.previousRank !== s.rank ? 'was #' + s.previousRank : null),
          withTitle(UI.stat('Total points', U.fmtNum(tp + rp, 0), U.fmtNum(tp, 0) + ' trading · ' + U.fmtNum(rp, 0) + ' referral' + (once ? ' · all from the last distribution' : '')), 'Trading points plus referral points, as Meridian\'s points page shows the total'),
          withTitle(UI.stat('Referral points', U.fmtNum(rp, 0), rp > 0 && tp + rp > 0 ? U.fmtPct((rp / (tp + rp)) * 100, { dp: 1 }) + ' of its points' : 'none this season'), 'Points from the people this address referred: Meridian\'s referral program gives a referrer a share of the points they earn (' + REF_TERMS.pointsShare() + ')'),
          withTitle(UI.stat('Share of season', share != null ? U.fmtPct(share, { dp: 4 }) : '—', share != null ? 'of ' + U.fmtCompact(inSeason.totalPoints) + ' distributed' : null), 'This address\'s trading points ÷ all trading points distributed in the season (referral points left out of both)'),
          // what the most recent distribution added: the season's points now against before it (Meridian keeps both)
          once ? null : lastDrop(s)),
        once ? null : [h('h3', { style: { margin: '16px 0 8px' } }, 'Points by epoch'), epochs, h('div.chart-note', 'Trading and referral points per epoch, as Meridian\'s points history shows them')]));
      if (once) continue;
      // epoch history: epochs probed from the first, up to two empty ones after the last with points (the API does not
      // say how many epochs there are; an address that earned nothing in the first epochs still has its later ones read)
      (async () => {
        const pts = []; let misses = 0, failed = null;
        for (let e = 1; e <= 24 && !(pts.length && misses >= 2); e++) {
          let rows = [];
          try { rows = await A.points(addr, s.season, e, cx); } catch (err) { if (isAbort(err)) return; failed = e; break; }
          if (!rows.length) { misses++; continue; }
          misses = 0; for (const r of rows) pts.push({ epoch: e, points: U.num(r.points), ref: U.num(r.referralPoints) });
        }
        if (!pts.length) { U.replace(epochs, UI.empty(failed ? 'The epochs could not be read: open the tab again in a moment' : 'No epoch breakdown available')); return; }
        if (failed) epochs.after(h('div.chart-note', `Epoch ${failed} and later could not be read: open the tab again in a moment`));
        // trading and referral points stacked, so the epochs a referral brought points in stand out
        const col = C.colors();
        C.stackedBars(cv, pts.map((p) => 'E' + p.epoch), [{ label: 'Trading', values: pts.map((p) => p.points), color: col.accent }, { label: 'Referral', values: pts.map((p) => p.ref), color: col.amber }], { fmt: (v) => U.fmtNum(v, 0) + ' pts', axisFmt: (v) => U.fmtCompact(v) });
      })();
    }
    cards.push(referralCard(seasons, fails.points));
    if (total) cards.push(h('div.card', h('div.row', h('h2', 'Exchange-wide points'), h('span.grow'), h('span.dim.small', 'updated ' + U.fmtAgo(total.updatedAt))), h('div.stats', { style: { marginTop: '10px' } }, UI.stat('Total distributed', U.fmtNum(total.totalPoints, 0)), UI.stat('Referral points', U.fmtNum(total.referralPoints, 0)))));
    // the signers, with when each was linked and revoked (the Robinhood Chain blocks in the tooltips), and the account's
    // quota: how many it may link in a period, and how long before expiry one can be refreshed
    const blockLink = (n, label) => (n ? h('a', { href: U.explorerBlock(n), target: '_blank', rel: 'noopener', title: 'Robinhood Chain block ' + n }, label) : h('span', label));
    const quotaNote = quota && quota.maxLinkedSignersInPeriod != null
      ? h('div.dim.small', { style: { padding: '8px 12px' } }, `Linked in the last ${quota.maxLinkedSignersPeriodDays} days: ${quota.linkedSignersUsedInPeriod} of the ${quota.maxLinkedSignersInPeriod} the account may link in that time · a signer can be refreshed from ${quota.linkedSignerRefreshHoursBeforeExpiry} hours (${U.fmtNum(quota.linkedSignerRefreshHoursBeforeExpiry / 24, 0)} days) before it expires`)
      : null;
    cards.push(h('div.card.tight', h('div.card-head', h('h2', 'Linked signers (API keys)'), h('span.dim.small', 'keys that sign for the account: the Meridian app\'s trading session, or an API key')), UI.table({
      cols: [
        { key: 'name', label: 'Name', render: (r) => r.name || '—' },
        { key: 'signer', label: 'Signer', render: (r) => h('span.addr', { title: r.signer }, U.shortAddr(r.signer, 6)) },
        { key: 'cat', label: 'Category', render: (r) => (r.category === 'TRADE_SESSION' ? 'trading session' : r.category === 'API' ? 'API key' : r.category || '—') },
        { key: 'status', label: 'Status', render: (r) => UI.chip(r.status, r.status === 'ACTIVE' ? 'green' : r.status === 'REVOKED' ? 'red' : '') },
        { key: 'linked', label: 'Linked', render: (r) => h('span.dim', blockLink(r.blockNumber, U.fmtDate(r.linkedAt || r.createdAt))) },
        { key: 'exp', label: 'Expires', render: (r) => h('span.dim', r.expiresAt ? U.fmtDate(r.expiresAt) : '—') },
        { key: 'rev', label: 'Revoked', render: (r) => (r.revokedAt || r.revokedBlockNumber ? h('span.neg', blockLink(r.revokedBlockNumber, r.revokedAt ? U.fmtDateTime(r.revokedAt) : 'block ' + r.revokedBlockNumber)) : h('span.dim', '—')) },
      ], rows: signers, empty: fails.signers ? 'The linked signers could not be read: ' + (fails.signers.message || fails.signers) : 'No linked signers', phone: { title: 'name', aside: 'status' },
    }), quotaNote));
    U.replace(el, h('div.stack', cards));
  }
})();
