/* MeridianDataHub — Leaderboard: every subaccount, ranked, with a client-side build engine + cache */
(function () {
  const MD = window.MD; const U = MD.util; const A = MD.api; const AN = MD.analytics; const UI = MD.ui; const h = U.h;
  // v5: rows with the exchange's own figures (AN.buildLeaderboardRow basis 'net'); one built here before them (v3, v4) would
  // outrank a newer published snapshot for up to half an hour, with figures by another definition, so it is dropped
  const KEY = 'md.lb.v5';
  for (const old of ['md.lb.v3', 'md.lb.v4']) U.storage.del(old);
  const INTERVALS = [{ v: '24h', label: '24h' }, { v: '7d', label: '7d' }, { v: '30d', label: '30d' }, { v: 'all', label: 'All' }];
  const STYLES = AN.STYLES.map(([name]) => name);
  const PAGE = 25;
  let building = null;

  // the published snapshot, and the same rows without what only the copy scores and the cards are made of (copy, curve):
  // 122 KB to load instead of 184 (scripts/build-pages.mjs)
  const WHOLE = 'data/leaderboard.json', LITE = 'data/leaderboard-lite.json';
  /** One of the two as it is published, without the left-out wallets (U.EXCLUDED); null where there is none. When /leaderboard
   *  is the page a visit opens on, index.html has asked for the light one already: that answer is taken, once */
  const read = async (file) => {
    const ask = () => fetch(file, { cache: 'no-cache' }), early = MD.asked && MD.asked[file]; if (early) delete MD.asked[file];
    const r = await (early ? early.catch(ask) : ask()).catch(() => { throw new Error('The published leaderboard did not load: check the connection and try again'); });
    if (r.status === 404 || (r.ok && /text\/html/i.test(r.headers.get('content-type') || ''))) return null;
    if (!r.ok) throw new Error(`The published leaderboard did not load (the site answered ${r.status}): try again in a moment`);
    let j; try { j = await r.json(); } catch (_) { throw new Error('The published leaderboard arrived incomplete: try again'); }
    if (!j || !Array.isArray(j.rows)) throw new Error('The published leaderboard could not be read: try again');
    return Object.assign(j, { remote: true, lite: file === LITE, rows: j.rows.filter((r) => !(r && U.isExcluded(r.account))) });
  };

  const P = (MD.router.pages.leaderboard = {
    _remote: undefined, _remoteAt: 0, _remoteErr: null,
    /** newest of: local build (localStorage / memory) and the published snapshot (the light one only for a caller who says that
     *  it is enough: lite, as in loadRemote) */
    cache(lite) {
      const all = [U.storage.get(KEY, null), P._mem, P._remote].filter((c) => c && Array.isArray(c.rows) && (lite || !c.lite));
      const best = all.sort((a, b) => b.builtAt - a.builtAt)[0] || null;
      if (best) best.rows = best.rows.filter((r) => !(r && U.isExcluded(r.account)));   // left-out wallets (U.EXCLUDED), a local build too
      return best;
    },
    /** Fetch the snapshot published next to the site (built by GitHub Actions); resolves null if absent. Re-checks at most
     *  once a minute unless forced. A page that only ranks the accounts or looks one up says so (lite) and gets the light one,
     *  or the whole one where that is here already or the only one there is; whoever says nothing gets the whole one.
     *  Absent is a 404, or a page served in its place (some hosts answer a missing file so). A read that fails (no
     *  answer, a 5xx, a cut-off body) is not "absent": P._remoteErr holds it, the snapshot read before stays in use, and
     *  the page offers a Retry rather than a browser build, the thousands of requests only a missing file justifies */
    async loadRemote(force, lite) {
      const whole = () => !!P._remote && !P._remote.lite;
      if (!force && P._remote !== undefined && (lite || !P._remote || whole()) && U.since(P._remoteAt) < 60000) return P._remote;
      try {
        const j = (lite && !whole() && await read(LITE)) || await read(WHOLE);
        if (j && !(j.lite && whole())) P._remote = j; else if (P._remote === undefined) P._remote = null;   // (a light one the whole one has overtaken is dropped)
        P._remoteErr = null;
      } catch (e) { P._remoteErr = e; if (P._remote === undefined) P._remote = null; }
      P._remoteAt = Date.now();
      return lite || whole() ? P._remote : null;
    },
    /** What a snapshot covers (AN.snapshotCoverage), or the coverage a summary carries without the rows (the home page's
     *  data/home.json: cov) */
    coverage(data) { return data && data.cov ? data.cov : AN.snapshotCoverage(data); },
    /** After a snapshot's age, on every page that ranks it (Leaderboard, Copy trading, Home): ' · N of M accounts
     *  missing', ' · N from an earlier build', or ' · partial build' for a browser build that did not count its accounts;
     *  null when the snapshot is whole. */
    coverageNote(data) {
      const c = P.coverage(data); if (!c) return null;
      const s = (n) => (n === 1 ? '' : 's');
      const out = [];
      if (c.missing) out.push(h('span.neg', { title: `${c.missing} account${s(c.missing)} could not be built for this snapshot and had no recent row to fall back on: left out of every ranking until a build reaches ${c.missing === 1 ? 'it' : 'them'}` }, ` · ${c.missing} of ${c.accounts} accounts missing`));
      else if (c.partial && !c.carried) out.push(h('span.neg', { title: 'Some accounts could not be built: they are left out' }, ' · partial build'));
      if (c.carried) out.push(h('span', { style: { color: 'var(--amber)' }, title: `${c.carried} account${s(c.carried)} could not be rebuilt for this snapshot: ${c.carried === 1 ? 'its row is' : 'their rows are'} carried over from an earlier build (the oldest from ${U.fmtWhen(c.oldest)}, ${U.fmtAgo(c.oldest)}) and marked "older" where listed` }, ` · ${c.carried} from an earlier build`));
      return out.length ? out : null;
    },
    /** A carried row's mark beside its account: equity, PnL and the rest are as of an earlier build */
    carriedChip(r) {
      return r && r.carried ? h('span.chip.amber', { title: `This account could not be rebuilt for the latest snapshot: its figures are from the build of ${U.fmtWhen(r.builtAt)} (${U.fmtAgo(r.builtAt)})` }, 'older') : null;
    },
    async mount(root, route, ctx) {
      MD.setTopbar(h('h1.title.with-ic', h('span.ic-gold', U.icon('trophyFill')), h('span.t', 'Leaderboard')));
      // the published snapshot takes seconds on a weak line: say so while it comes, rather than a blank page. One read before
      // is shown at once, and a newer one when it is here (`look` below): Back from an account waited for the answer
      const asked = P.loadRemote(false, true);
      if (!P._remote) { U.replace(root, h('div.page', h('div.card', UI.loading('Loading the leaderboard…')))); await asked; if (ctx.signal.aborted) return; }
      // the view is kept in the link (silently), so Back from an account returns to the same page, order and search, and
      // the scroll position the router restores lands on the same rows; a hand-edited value that is not one falls back
      const pr = route.params;
      const sortP = /^([a-zA-Z]+)(:asc)?$/.exec(pr.sort || '');
      // A column in one place: its cell (render), the value it sorts and is filtered by (sortVal; null, shown '—', comes after the
      // others), the direction that puts the best first (best: the medals go with that order only: sorted the other way, the
      // biggest loss took gold; none for a column without a best) and whether a phone leaves it out (phHide). A rate ranks the
      // accounts with enough behind it (enough, few: UI.sortRows); the others come after them and take no medal
      const s = (r) => r.stats && r.stats[state.interval], winRate = (r) => (s(r) && s(r).winRate != null ? s(r).winRate : state.interval === 'all' ? r.winRate : null);   // (a row carried over from an older build, or without the exchange's figures, has the all-time one only)
      const enough = (key) => (r, desc) => AN.ranksBy(r, key, state.interval, desc), SMALL = `Under $${AN.RANKED.capital} of capital in this interval`, LAST = `Accounts with under $${AN.RANKED.capital} of capital come after the others`;
      let rankOf = new Map(), podium = () => false;
      const cols = [
        { key: 'rank', label: '#', render: (r) => UI.rank(rankOf.get(r.sid), podium(r)) },
        { key: 'account', label: 'Account', sortVal: (r) => r.account, render: (r) => h('div.row.cell-chips', h('span.row', { style: { gap: '6px', flexWrap: 'nowrap' } }, UI.starBtn({ address: r.account, subaccountId: r.sid, name: r.name }), U.addrLink(r.account, r.sid), U.copyBtn(r.account)), AN.known(r) ? h('span.chip.amber', { title: AN.known(r).title }, AN.known(r).label) : r.inactive ? h('span.xs.dim', 'inactive') : AN.exchangeAccount(r) ? h('span.chip.amber', { title: AN.exchangeAccount(r) }, 'exchange account') : AN.noTrades(r) && r.stats && r.stats.all && r.stats.all.pnl ? h('span.chip.amber', { title: `No trades on record: its all-time PnL (${U.fmtUsd(r.stats.all.pnl, { sign: true })}) is ` + (r.stats.all.pnl < 0 ? 'what Meridian charged for withdrawals' : 'fees or funding received, not trading') }, 'no trades') : null, P.carriedChip(r)) },
        { key: 'equity', label: 'Equity', num: true, best: 'desc', sortVal: (r) => r.equity, render: (r) => UI.money2(r.equity) },
        // the exchange's own figures of the interval (AN.buildLeaderboardRow); a cell's tooltip says what is not in them yet
        { key: 'pnl', label: 'PnL', num: true, best: 'desc', sortVal: (r) => (s(r) ? s(r).pnl : 0), title: 'As Meridian\'s Trade Stats (Net P&L): what the account made in the interval, unrealized PnL, funding and all fees included (those of withdrawals too), the money deposited or withdrawn left out', render: (r) => (s(r) ? h('span', { title: AN.pnlTitle(r, state.interval) }, U.pnlEl(s(r).pnl)) : '—') },
        { key: 'volume', label: 'Volume', num: true, best: 'desc', sortVal: (r) => (s(r) ? s(r).volume : 0), title: 'As Meridian\'s Trade Stats: 24h in whole hours, 7d and 30d in whole UTC days', render: (r) => (s(r) ? h('span', { title: AN.rowNote(r) }, UI.money2(s(r).volume)) : '—') },
        { key: 'roi', label: 'ROI', num: true, best: 'desc', sortVal: (r) => (s(r) ? s(r).roi : null), enough: enough('roi'), few: SMALL, title: `PnL ÷ capital: the equity at the start of the interval + the deposits since. ${LAST}. Hover or hold a cell for the trading return, which Meridian's Trade Stats shows`, render: (r) => h('span', { title: AN.rowNote(r) || [s(r) && s(r).twr != null ? 'Trading return (each hour\'s return compounded; transfers left out, but not their fees): ' + U.fmtPct(s(r).twr, { sign: true, dp: 1 }) : null, AN.idleNote(r, state.interval)].filter(Boolean).join('\n') || null }, UI.pct(s(r) ? s(r).roi : null)) },
        { key: 'positions', label: 'Positions', num: true, best: 'desc', phHide: true, sortVal: (r) => r.positionsCount, title: 'Total positions (open in brackets)', render: (r) => h('span', r.posTrunc ? { title: r.basis === 'net' ? 'Its trading style is worked out from the newest 5,000 of them' : `The newest ${U.fmtNum(r.positionsCount, 0)} positions were read; the account has more` } : {}, U.fmtPositions(r), r.openCount ? h('span.dim.xs', ' (' + r.openCount + ')') : null) },
        { key: 'winRate', label: 'Win rate', num: true, best: 'desc', sortVal: (r) => winRate(r), enough: enough('winRate'), few: `Fewer than ${AN.RANKED.closed} positions closed in this interval`, title: `As Meridian's Trade Stats: the share of the positions closed in the interval that made money or broke even, funding and all fees counted. Accounts with fewer than ${AN.RANKED.closed} closed come after the others`, render: (r) => (winRate(r) == null ? h('span.dim', '—') : h('span', { title: s(r).closed != null ? `${U.fmtNum(s(r).closed, 0)} position${s(r).closed === 1 ? '' : 's'} closed` : null }, U.fmtPct(winRate(r), { dp: 1 }))) },
        { key: 'sharpe', label: 'Sharpe', num: true, best: 'desc', phHide: true, sortVal: (r) => (s(r) && state.interval !== '24h' ? s(r).sharpe : null), enough: enough('sharpe'), few: (desc) => `Not clearly ${desc ? 'above' : 'below'} zero, or under $${AN.RANKED.capital} of capital`, title: `The site's own figure, from the returns in the exchange's history. Coloured only when it says more than chance (two standard errors from zero: about 14 for 7d, 7 for 30d, less the older the account for all time): those are ranked first. None for 24h, which is too short for one. ${LAST}`, render: (r) => { const v = s(r) ? s(r).sharpe : null; return v == null || state.interval === '24h' ? h('span.dim', '—') : AN.sharpeStands(v, state.interval, r.createdAt) ? h('span', { class: U.pnlClass(v) }, U.fmtNum(v, 2)) : h('span.muted', { title: 'Within chance: its standard error is about ' + U.fmtNum(AN.sharpeError(state.interval, r.createdAt), 1) }, U.fmtNum(v, 2)); } },
        { key: 'ddPct', label: 'Max DD', num: true, best: 'asc', sortVal: (r) => { const x = s(r); return x && (x.ddPct > 0 || x.volume || x.pnl) ? x.ddPct : null; }, enough: enough('ddPct'), few: `Under $${AN.RANKED.capital} of capital, or nothing but fees of withdrawals, in this interval`, title: `Max drawdown, as Meridian's Trade Stats: the largest fall of the trading return from an earlier peak in the interval, measured at the end of each hour. Money withdrawn does not count as one, the fee of a withdrawal does. Accounts with under $${AN.RANKED.capital} of capital, or nothing but fees of withdrawals in the interval, come after the others`, render: (r) => { const v = s(r) ? s(r).ddPct : null; return v == null ? h('span.dim', '—') : h('span', { title: AN.rowNote(r) || AN.idleNote(r, state.interval) }, U.fmtDd(v)); } },   // (0 where nothing moved is ranked last, it says nothing)
        { key: 'style', label: 'Trading style', sortVal: (r) => { const i = STYLES.indexOf(r.style); return i < 0 ? null : i; }, render: (r) => (r.style === '—' ? h('span.dim', '—') : r.style) },
      ];
      const colOf = (k) => cols.find((x) => x.key === k && x.sortVal);
      const state = {
        interval: INTERVALS.some((x) => x.v === pr.interval) ? pr.interval : 'all',   // all time unless the link names one (user 11-10: it opened on 30d)
        sort: sortP && colOf(sortP[1]) ? { key: sortP[1], desc: !sortP[2] } : { key: 'pnl', desc: true },
        page: Math.max(1, Math.floor(U.num(pr.page)) || 1), q: String(pr.q || '').trim().toLowerCase(), favOnly: pr.fav === '1', style: STYLES.includes(pr.style) ? pr.style : '', min: {}, max: {},
      };
      const RANGES = ['equity', 'volume', 'pnl', 'roi', 'winRate', 'sharpe', 'ddPct'];   // (min.<key> and max.<key> in the link)
      for (const k of RANGES) for (const which of ['min', 'max']) { const v = pr[which + '.' + k]; const n = Number(v); if (v != null && String(v).trim() !== '' && Number.isFinite(n)) state[which][k] = n; }
      const saveState = () => MD.router.setParams({ interval: state.interval === 'all' ? null : state.interval, page: state.page > 1 ? state.page : null, sort: state.sort.key === 'pnl' && state.sort.desc ? null : state.sort.key + (state.sort.desc ? '' : ':asc'), q: state.q || null, fav: state.favOnly ? '1' : null, style: state.style || null, ...Object.fromEntries(RANGES.flatMap((k) => [['min.' + k, state.min[k] ?? null], ['max.' + k, state.max[k] ?? null]])) }, { silent: true });
      const tableWrap = h('div');
      const progress = h('div');
      const filters = h('div');
      const summary = h('span.dim.small');
      const updateBtn = h('button.btn.sm', { onclick: () => build(true) }, U.icon('refresh'), 'Update');
      // narrow screens stack the filters under the table, so a toolbar above it carries the interval and a Filters toggle
      const lbEl = h('div.lb', { class: pr.filters === '1' ? 'open' : '' });
      const toolbar = h('div.row.lb-toolbar');
      const intervalNote = 'The figures are those of the selected interval, all but ROI and Sharpe as Meridian\'s Trade Stats has them; equity, positions and trading style are the account\'s own, whatever the interval';
      const renderToolbar = () => { const seg = UI.seg(INTERVALS, state.interval, (v) => { state.interval = v; state.page = 1; MD.router.setParams({ interval: v }, { silent: true }); renderFilters(); renderTable(); }, 'sm'); seg.title = intervalNote; U.replace(toolbar, seg, h('button.btn.sm', { class: lbEl.classList.contains('open') ? 'on' : '', 'aria-expanded': String(lbEl.classList.contains('open')), dataset: { focusKey: 'lb:filters' }, onclick: () => { lbEl.classList.toggle('open'); MD.router.setParams({ filters: lbEl.classList.contains('open') ? '1' : null }, { silent: true }); renderToolbar(); } }, U.icon('filter'), lbEl.classList.contains('open') ? 'Hide filters' : 'Filters')); };
      const filtersCard = h('div.card.filters', filters);
      // one header row: what is shown, then (narrow screens) the interval and the filters toggle, then Update
      const headRow = h('div.row.wrap', { style: { rowGap: '8px' } }, summary, h('span.grow'), toolbar, updateBtn);
      U.replace(root, h('div.page', U.append(lbEl, [h('div.stack', headRow, progress, h('div.card.tight', tableWrap)), filtersCard])));
      // narrow screens: the filters sit right under the header row that toggles them; wide screens: the side column
      const narrow = window.matchMedia('(max-width: 1680px)');
      let under = null;   // (moved only when their place changes: a phone's keyboard resizes the window, and a field moved loses the focus while it is typed in)
      const placeFilters = () => { if (under === narrow.matches) return; under = narrow.matches; if (under) headRow.after(filtersCard); else lbEl.appendChild(filtersCard); };
      placeFilters(); narrow.addEventListener('change', placeFilters); window.addEventListener('resize', placeFilters); ctx.onCleanup(() => { narrow.removeEventListener('change', placeFilters); window.removeEventListener('resize', placeFilters); });
      ctx.onCleanup(U.on('favorites', () => renderTable()));

      const numInput = (k, which, ph) => h('input.input.sm', { type: 'number', placeholder: ph || which, 'aria-label': (which === 'min' ? 'Minimum ' : 'Maximum ') + k, value: state[which][k] ?? '', oninput: (e) => { const v = e.target.value; if (v === '') delete state[which][k]; else state[which][k] = U.num(v); state.page = 1; renderTable(); } });
      const minmax = (k, unit) => h('div.minmax', h('div.row', numInput(k, 'min', 'Min'), h('span.dim.xs', unit)), h('div.row', numInput(k, 'max', 'Max'), h('span.dim.xs', unit)));
      const fld = (label, el) => h('div', { style: { marginBottom: '10px' } }, h('label.lbl', label), el);
      function renderFilters() {
        U.replace(filters,
          h('div.row', h('h2', 'Filters'), h('span.grow'), h('button.btn.sm.ghost', { onclick: () => { state.q = ''; state.favOnly = false; state.style = ''; state.min = {}; state.max = {}; state.page = 1; renderFilters(); renderTable(); } }, 'Reset all')),
          h('div.lb-find', h('input.input', { placeholder: 'Search by address', 'aria-label': 'Search accounts by address', value: state.q, oninput: (e) => { state.q = e.target.value.trim().toLowerCase(); state.page = 1; renderTable(); } }),
            UI.seg([{ v: 'all', label: 'All' }, { v: 'fav', label: '★ Favorites' }], state.favOnly ? 'fav' : 'all', (v) => { state.favOnly = v === 'fav'; state.page = 1; renderTable(); })),
          h('div.sec', h('h3', 'Interval'), UI.seg(INTERVALS, state.interval, (v) => { state.interval = v; state.page = 1; MD.router.setParams({ interval: v }, { silent: true }); renderToolbar(); renderTable(); }), h('div.dim.xs', { style: { marginTop: '6px' } }, intervalNote)),
          h('div.sec.fields', h('h3', 'Account metrics'), fld('Equity', minmax('equity', '$')), fld('Volume', minmax('volume', '$')), fld('PnL', minmax('pnl', '$')),
            fld('Trading style', h('select.input.sm', { 'aria-label': 'Trading style', onchange: (e) => { state.style = e.target.value; state.page = 1; renderTable(); } }, h('option', { value: '' }, 'All'), STYLES.map((s) => h('option', { value: s, selected: state.style === s }, s))))),
          h('div.sec.fields', h('h3', 'Performance metrics'), fld('ROI', minmax('roi', '%')), fld('Win rate', minmax('winRate', '%')), fld('Sharpe ratio', minmax('sharpe', '')), fld('Max drawdown', minmax('ddPct', '%'))),
          h('div.sec.small.dim', 'Every subaccount on the exchange, from the public Meridian API. A snapshot is published every 30 minutes; an account it could not rebuild keeps its row from an earlier one, marked "older". Update rebuilds one in your browser right now.'),
          h('div.sec', MD.defsLink()));
      }
      renderFilters(); renderToolbar();

      function rowsFiltered(data) {
        const favs = new Set(U.favorites.list().map((f) => f.subaccountId));
        const val = (r, k) => colOf(k).sortVal(r);
        let rows = data.rows.slice();
        if (state.q) rows = rows.filter((r) => r.account.includes(state.q) || r.sid.includes(state.q));
        if (state.favOnly) rows = rows.filter((r) => favs.has(r.sid));
        if (state.style) rows = rows.filter((r) => r.style === state.style);
        for (const k of Object.keys(state.min)) rows = rows.filter((r) => { const v = val(r, k); return v != null && v >= state.min[k]; });
        for (const k of Object.keys(state.max)) rows = rows.filter((r) => { const v = val(r, k); return v != null && v <= state.max[k]; });
        rows = UI.sortRows(rows, cols, state.sort);
        // a row's rank on the whole leaderboard in the same order, not its place in the filtered list
        rankOf = new Map(UI.sortRows(data.rows, cols, state.sort).map((r, i) => [r.sid, i + 1]));
        return rows;
      }

      function renderTable() {
        const data = P.cache(true);
        // a published file that did not load is not a missing one: a Retry, never a browser build behind the visitor's back
        if ((!data || !data.rows) && P._remoteErr) { U.replace(tableWrap, UI.error(P._remoteErr, retryRemote)); U.replace(summary, ''); return; }
        if (!data || !data.rows) { U.replace(tableWrap, h('div.empty', h('div', { style: { marginBottom: '10px' } }, 'The leaderboard has not been built yet.'), h('button.btn.primary', { onclick: () => build(true) }, 'Build leaderboard'), h('div.xs', { style: { marginTop: '10px' } }, 'A build sends Meridian several thousand requests from this browser, about ten for each account, and takes a few minutes.'))); U.replace(summary, ''); return; }
        const rows = rowsFiltered(data);
        const total = rows.length; const pages = Math.max(1, Math.ceil(total / PAGE)); if (state.page > pages) state.page = pages;
        const slice = rows.slice((state.page - 1) * PAGE, state.page * PAGE);
        const onSort = (k) => { if (state.sort.key === k) state.sort.desc = !state.sort.desc; else state.sort = { key: k, desc: colOf(k).best === 'desc' }; state.page = 1; renderTable(); };
        podium = colOf(state.sort.key).best === (state.sort.desc ? 'desc' : 'asc') ? UI.ranks(cols, state.sort) : () => false;
        const tbl = UI.table({
          rowKey: (r) => r.sid, sort: state.sort, onSort,
          // a phone: rank, account and PnL on the first line; equity, volume, ROI, win rate, drawdown and style under them, and
          // whatever else the list is sorted by
          phone: { lead: 'rank', title: 'account', aside: 'pnl', hide: cols.filter((x) => x.phHide && x.key !== state.sort.key).map((x) => x.key) },
          cols,
          rows: slice, empty: 'No accounts match the filters',
          onRow: (r) => { MD.router.go(U.accountUrl(r.account, r.sid)); },
        });
        U.keepFocus(tableWrap, () => U.replace(tableWrap, tbl, UI.pager({ page: state.page, pageSize: PAGE, total, onPage: (p) => { state.page = p; renderTable(); tableWrap.scrollIntoView({ block: 'start' }); } })));
        saveState();
        shownBuiltAt = data.builtAt;
        renderSummary(data);
      }
      function renderSummary(data) {
        if (!data) return;
        U.replace(summary, `${data.rows.length} accounts · snapshot ${U.fmtAgo(UI.asOf(data))}`, data.remote ? h('span.dim', ' · published snapshot') : h('span.dim', ' · built in this browser'), !data.remote && P._remoteErr ? h('span.neg', { title: P._remoteErr.message }, ' · the published snapshot did not load') : null, P.coverageNote(data), UI.staleNote(UI.asOf(data), 'the publishing job may be down, or the exchange gives nothing newer; press Update to rebuild in your browser'));
      }
      // keep the page current: re-check the published snapshot every minute, tick the age label every 30 s
      let shownBuiltAt = 0;
      const look = async () => {
        if (ctx.signal.aborted) return;
        await P.loadRemote(false, true);
        if (ctx.signal.aborted) return;   // (a table drawn now would write its view into the next page's address)
        const c = P.cache(true);
        if (c && c.builtAt !== shownBuiltAt && !building) renderTable(); else renderSummary(c);
      };
      asked.then(look); ctx.onCleanup(U.every(30000, look));   // (not while the tab is hidden)

      async function build(force) {
        if (building) return;
        building = true; updateBtn.disabled = true;
        const bar = h('i', { style: { width: '0%' } });
        const txt = h('span.dim.small', 'Listing accounts…');
        U.replace(progress, h('div.stack', { style: { gap: '6px' } }, h('div.row', txt, h('span.grow'), h('button.btn.sm.ghost', { onclick: () => { cancel = true; } }, 'Cancel')), h('div.progress', bar)));
        let cancel = false;
        try {
          const ref = await A.ref(ctx);
          // built and counted as the deploy builds them (the left-out wallets, U.EXCLUDED, neither built nor counted): a count
          // that had them read "2 of 381 accounts missing"
          const subs = (await A.allSubaccounts({ signal: ctx.signal, ttl: force ? 0 : 60000 })).filter((sa) => !U.isExcluded(sa.account));
          const ids = ref.active.map((p) => p.id);
          // read again once a minute: a build runs for minutes, and rows built later took the prices of its start (as the
          // snapshot build reads them)
          let prices = await A.marketPrices(ids, { signal: ctx.signal, ttl: 10000 }), pricesAt = Date.now();
          const priced = async () => {
            if (U.since(pricesAt) < 60000) return prices;
            pricesAt = Date.now();
            try { prices = await A.marketPrices(ids, { signal: ctx.signal, ttl: 0 }); } catch (e) { if (e.name === 'AbortError') throw e; }   // a failed read keeps the last prices
            return prices;
          };
          const rows = new Array(subs.length); let done = 0;
          const tasks = subs.map((sa, i) => async () => {
            if (cancel || ctx.signal.aborted) return;
            try { rows[i] = await AN.buildLeaderboardRow(sa, ref, await priced(), ctx); }
            catch (e) { if (e.name === 'AbortError') throw e; console.warn('leaderboard row failed', sa.id, e); rows[i] = null; }
            done++; bar.style.width = ((done / subs.length) * 100).toFixed(1) + '%'; txt.textContent = `Analysing accounts… ${done}/${subs.length}`;
          });
          await U.pLimit(tasks, 4);
          if (ctx.signal.aborted) return;
          // a cancelled build is dropped: the snapshot already shown stays (home, favorites and the dashboard read the same cache)
          if (cancel) { U.replace(progress); return; }
          const ok = rows.filter(Boolean); if (ok.length * 2 < subs.length) throw new Error('Most accounts could not be read, so the list from before stays: try again in a moment');
          const snapshot = { builtAt: U.now(), rows: ok, partial: ok.length < subs.length, accounts: subs.length };   // accounts: how many are missing (P.coverage)
          if (!U.storage.set(KEY, snapshot)) U.toast('Snapshot too large for local storage; shown for this session only');
          P._mem = snapshot;
          U.replace(progress);
          renderTable(); UI.say('Leaderboard updated');
        } catch (e) {
          if (e.name !== 'AbortError') U.replace(progress, UI.error(e, () => build(true)));
        } finally { building = false; updateBtn.disabled = false; }
      }
      async function retryRemote() {
        U.replace(tableWrap, UI.loading('Loading the leaderboard…'));
        await P.loadRemote(true, true);
        if (ctx.signal.aborted) return;
        renderTable();
      }
      // (no build of its own accord, without any snapshot either: that is thousands of requests, minutes of the visitor's own
      // rate limit, and a copy of the site without data/ sent them at every visit)
      renderTable();
    },
  });

})();
