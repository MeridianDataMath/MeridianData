/* MeridianDataHub — Favorites page */
(function () {
  const MD = window.MD; const U = MD.util; const A = MD.api; const AN = MD.analytics; const UI = MD.ui; const h = U.h;
  MD.router.pages.favorites = {
    async mount(root, route, ctx) {
      const body = h('div'), bettors = h('div'), age = h('span.dim.small'), copy = h('div');
      const page = h('div.page', h('div.stack', h('div.row', h('h2', 'Favorites'), age, h('span.grow'), h('button.btn.sm', { onclick: () => { drawBettors(); render('all').then(() => { if (!ctx.signal.aborted) UI.say(age.textContent); }); } }, U.icon('refresh'), 'Refresh')), route.params.at === 'copy' ? [copy, body, bettors] : [body, bettors, copy]));   // (at=copy: whoever comes to save a copy finds it first)
      root.appendChild(page);
      // saving and restoring what is kept in this browser (js/backup.js)
      const drawCopy = () => MD.need('favorites').then(() => { if (!ctx.signal.aborted && MD.backup) MD.backup.card(copy, ctx); }, (e) => { if (!ctx.signal.aborted) U.replace(copy, UI.error(e, drawCopy)); });
      drawCopy();
      // the starred Predict bettors (P.starred): its scripts come only where there are any
      const drawBettors = (put) => { bettors.hidden = !U.bettors.list().length; if (!bettors.hidden) MD.need('predict').then(() => { if (!ctx.signal.aborted) MD.predict.starred(bettors, ctx, put); }, (e) => { if (!ctx.signal.aborted) U.replace(bettors, UI.error(e, () => drawBettors())); }); };
      drawBettors();
      const off = U.on('favorites', () => { drawBettors(); render('new'); });
      ctx.onCleanup(off);

      // each account's figures as last read ({ st, vol, at: when, error: why the last read failed, tried: when that was }): a
      // rename, a removal or a reorder redraws from them at once, and a read that fails leaves them in place, marked with
      // their age. The table is always drawn from the list as it is now, so a slow read cannot bring back a removed row
      // (the leaderboard page's helpers, for render() and draw() both: draw() used a name declared in render() only, and a
      // carried row threw, leaving the page on its loading line)
      const LB = MD.router.pages.leaderboard;
      const PER_MINUTE = 40;   // accounts read again each minute, two requests each: a longer list takes turns
      const last = new Map(); let lbBy = {}, reading = 0, failed = null;   // failed: why the last round could not start
      const tried = (f) => { const r = last.get(f.subaccountId); return r ? r.tried : 0; };
      /** which: 'new' (accounts not read yet: the list changed), 'all' (Refresh), 'minute' (the ones read longest ago) */
      async function render(which) {
        const favs = U.favorites.list(), force = which === 'all';
        if (!favs.length) {
          U.replace(age);
          U.replaceNow(body, h('div.card', h('div.empty', h('div', { style: { marginBottom: '10px' } }, (bettors.hidden ? 'No favorites yet.' : 'No account starred yet.') + ' Open an account, or a bettor\'s page, and press the star to keep it here.'),
            h('div.row.wrap', { style: { justifyContent: 'center', gap: '6px' } }, h('a.btn.sm', { href: '#/leaderboard' }, U.icon('trophy'), 'Browse the leaderboard'), h('a.btn.sm', { href: '#/copytrade' }, U.icon('users'), 'Copyable leaders'), h('a.btn.sm', { href: '#/account' }, U.icon('search'), 'Open an account'), h('a.btn.sm', { href: '#/predict/bettors' }, U.icon('target'), 'Predict bettors')))));
          return;
        }
        const need = force ? favs : which === 'minute' ? U.sortBy(favs, tried).slice(0, PER_MINUTE) : favs.filter((f) => !last.has(f.subaccountId));
        if (which === 'new') draw(U.replaceNow);
        if (!need.length || (which === 'minute' && reading)) return;   // (a slow round is not overtaken by the next one)
        if (!body.querySelector('table')) U.replaceNow(body, h('div.card.tight', UI.loading('Loading favorite accounts…')));
        reading++;
        try {
          if (LB && (which !== 'minute' || U.since(LB._remoteAt) > 5 * 60000)) {   // (a new snapshot every half an hour)
            await LB.loadRemote(false, true); const lb = LB.cache(true);
            lbBy = {}; if (lb && lb.rows) for (const r of lb.rows) lbBy[r.sid] = r;
          }
          const ref = await A.ref({ signal: ctx.signal });
          const prices = await A.marketPrices(ref.active.map((p) => p.id), { signal: ctx.signal, ttl: 10000 });
          failed = null;
          // the round ends early when the exchange refuses more for now (429) or four accounts in a row had no answer: the
          // rest are marked as not read, and are the first ones of the next minute (each read is tried three times: with 60
          // stars the page said "Loading" for minutes, and asked an exchange that was down three times as much as usual)
          let stop = null, silent = 0;
          await U.pLimit(need.map((f) => async () => {
            const sid = f.subaccountId, at = U.now(), had = last.get(sid);
            if (stop) { last.set(sid, Object.assign({ at: 0, tried: 0 }, had, { error: stop })); return; }
            // Refresh: nothing kept is used, and what it reads is kept (its volume gave way to the older one a minute later)
            if (force) for (const u of [A.BASE + '/v1/subaccount/balance', A.BASE + '/v1/position', A.ARCHIVE + '/v1/subaccount/total-volume']) A.clearCache(u + '?subaccountId=' + sid);
            let r;
            try {
              const [balances, positions, vol] = await Promise.all([
                A.balances(sid, { signal: ctx.signal, ttl: 30000 }),
                A.openPositions(sid, { signal: ctx.signal, ttl: 30000 }),
                A.totalVolume(sid, { signal: ctx.signal, ttl: 10 * 60000 }).catch(() => (had && had.vol != null ? had.vol : null)),
              ]);
              r = { st: AN.accountState({ balances, positions, ref, prices }), vol, at, tried: at }; silent = 0;
            } catch (e) { r = Object.assign({ at: 0 }, had, { error: e, tried: at }); if (e.status === 429 || (!(e.status >= 400 && e.status < 500) && ++silent >= 4)) stop = e; }
            if (!(last.has(sid) && last.get(sid).tried > at)) last.set(sid, r);   // (a read started later may have answered first)
          }), 4);
        } catch (e) {
          if (ctx.signal.aborted) return;
          failed = e; if (!last.size) { U.replaceNow(body, UI.error(e, () => render('all'))); return; }
        } finally { reading--; }
        if (!ctx.signal.aborted) draw(which === 'minute' ? U.replaceLive : U.replaceNow);
      }
      // (a removal from the keyboard: the focus goes on to the next row's trash button, else the one before, after the last to the page)
      function removeFav(sid, btn) {
        const had = document.activeElement === btn;
        const ids = U.favorites.list().map((f) => f.subaccountId); const i = ids.indexOf(sid); const next = ids[i + 1] || ids[i - 1];
        U.favorites.remove(sid);
        if (!had || !(window.CSS && CSS.escape)) return;
        const to = next && body.querySelector('[data-focus-key="' + CSS.escape('fav:rm:' + next) + '"]');
        if (to) to.focus({ preventScroll: true }); else MD.router.focusPage();
      }
      // put: U.replaceNow, or U.replaceLive for the minute's (not under a selection being made)
      function draw(put) {
        // the favorite as it is now (its name), with the figures last read for it
        const rows = U.favorites.list().filter((f) => last.has(f.subaccountId)).map((f) => Object.assign({}, last.get(f.subaccountId), { f, lb: lbBy[f.subaccountId] }));
        if (!rows.length) return;
        // the age of the oldest figures not marked themselves
        const good = rows.filter((r) => !r.error), bad = failed || (good.length ? null : rows[0].error), why = (e) => String((e && e.message) || e);
        U.replace(age, good.length ? h('span', { title: 'Read again every minute while this page is visible' + (rows.length > PER_MINUTE ? ', ' + PER_MINUTE + ' accounts at a time' : '') }, 'updated ', U.agoEl(Math.min(...good.map((r) => r.at)))) : null,
          bad ? h('span', { style: { color: 'var(--amber)' }, title: why(bad) }, (good.length ? ' · ' : '') + 'the last refresh failed') : null);
        const tbl = UI.table({
          cols: [
            // the name the user gave the wallet (the home page's favorites, or the pencil here), then its address
            { key: 'acct', label: 'Account', render: (r) => h('div.row', r.f.label ? h('b.fav-label', { title: 'Your name for this wallet' }, r.f.label) : null, U.addrLink(r.f.address, r.f.subaccountId), U.copyBtn(r.f.address)) },
            { key: 'equity', label: 'Equity', num: true, render: (r) => (!r.st ? h('span.neg', { title: why(r.error) }, 'error') : r.error ? h('span', h('span.xs.aged', { style: { color: 'var(--amber)' }, title: 'The last read of this account failed (' + why(r.error) + '): its figures are from ' + U.fmtWhen(r.at) }, U.agoEl(r.at)), ' ', UI.usd(r.st.equity)) : UI.usd(r.st.equity)) },
            // Meridian's Unrealized P&L (gross); the site's net figure, what equity counts, in the cell's tooltip
            { key: 'upnl', label: 'Unrealized PnL', num: true, title: 'As Meridian\'s app (Unrealized P&L): the open positions\' (oracle price − entry) × size, before funding and fees. Hover or hold a cell for the site\'s net figure, the unsettled funding and mPerp position fees counted too (the amount that counts in equity)', render: (r) => (!r.st ? '—' : h('span', { title: 'Site\'s net figure incl. unsettled funding and position fees: ' + U.fmtUsd(r.st.upnl, { sign: true }) }, U.pnlEl(r.st.grossUpnl))) },
            { key: 'pos', label: 'Open positions', num: true, render: (r) => (!r.st ? '—' : String(r.st.positions.length)) },
            { key: 'notional', label: 'Notional', num: true, render: (r) => (!r.st ? '—' : UI.usd(r.st.notional, { compact: true })) },
            { key: 'vol', label: 'Volume (all)', num: true, render: (r) => (r.vol == null ? '—' : UI.usd(r.vol, { compact: true })) },
            // a row the snapshot carried over from an earlier build is marked "older", as on the Leaderboard
            { key: 'pnl30', label: 'PnL 30d', num: true, title: 'From the leaderboard snapshot, as Meridian\'s Trade Stats (Net P&L, 30D): unrealized PnL, funding and all fees included (those of withdrawals too), the money deposited or withdrawn left out', render: (r) => (r.lb && r.lb.stats && r.lb.stats['30d'] ? h('span', { title: AN.pnlTitle(r.lb, '30d') }, U.pnlEl(r.lb.stats['30d'].pnl), r.lb.carried && LB ? [' ', LB.carriedChip(r.lb)] : null) : h('span.dim', '—')) },
            { key: 'added', label: 'Added', render: (r) => h('span.dim', U.fmtAgo(r.f.addedAt)) },
            { key: 'rm', label: '', render: (r) => h('div.row', { style: { gap: '2px', flexWrap: 'nowrap' } },
              h('button.btn.sm.icon.ghost', { title: r.f.label ? 'Rename' : 'Give it a name', 'aria-label': (r.f.label ? 'Rename ' : 'Name ') + (r.f.label || U.shortAddr(r.f.address, 4)), dataset: { focusKey: 'fav:name:' + r.f.subaccountId }, onclick: (e) => { e.stopPropagation(); UI.nameFavorite(r.f.subaccountId); } }, U.icon('pencil')),
              h('button.btn.sm.icon.ghost', { title: 'Remove', 'aria-label': 'Remove ' + (r.f.label || U.shortAddr(r.f.address, 4)) + ' from favorites', dataset: { focusKey: 'fav:rm:' + r.f.subaccountId }, onclick: (e) => { e.stopPropagation(); removeFav(r.f.subaccountId, e.currentTarget); } }, U.icon('trash'))) },
          ],
          rows, rowKey: (r) => r.f.subaccountId,
          onRow: (r) => { MD.router.go(U.accountUrl(r.f.address, r.f.subaccountId)); },
        });
        put(body, h('div.card.tight', tbl));
      }
      render('new');
      ctx.onCleanup(U.every(60000, () => { drawBettors(U.replaceLive); render('minute'); }));
    },
  };
})();
