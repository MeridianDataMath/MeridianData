/* MeridianDataHub — Data status (#/status): are the published snapshots fresh, is the exchange answering, and how is it
   set up (its contract, tokens and rate limits)? The perps snapshot is built by GitHub Actions every 30 minutes, the
   Predict snapshot on the site owner's computer (the Predict API refuses datacenter IPs) and pushed to the repository
   MeridianData-snapshots; each carries its own build time and how far its data goes, so their age is read from the files. */
(function () {
  const MD = window.MD; const U = MD.util; const A = MD.api; const UI = MD.ui; const h = U.h;
  const isAbort = (e) => e && e.name === 'AbortError';
  const LATE_MS = 45 * 60000;   // a build every 30 minutes that GitHub often starts late

  /** fresh / late / stale / missing, with the colour the chip takes: the perps snapshot goes by its data (UI.asOf), the Predict one by its
   *  build (hours can pass without a bet) */
  const ageState = (at) => {
    if (!at) return ['not published', 'red'];
    const age = U.now() - at;   // (the exchange's clock where the device's is off)
    return age > UI.STALE_MS ? ['stale', 'red'] : age > LATE_MS ? ['late', 'amber'] : ['fresh', 'green'];
  };
  const NOT_READ = ['not read', 'amber'];   // (this visit's connection, not the file's age)
  const kv = (pairs) => h('div.kv.wrap-v', pairs.filter(Boolean).map(([k, v, cls]) => [h('span.k', k), h('span.v', { class: cls || '' }, v)]));
  const when = (t) => (t ? `${U.fmtAgo(t)} · ${U.fmtDateTime(t)}` : '—');
  /** kv with its values beside their labels, for a card as wide as the page (in a narrow card they sit on the right) */
  const kvL = (pairs) => { const el = kv(pairs); el.classList.add('left'); return el; };

  // ---- the exchange's configuration (pure: tests/status.test.mjs) ----
  const ZERO = /^0x0{40}$/i;
  /** A token's kind, as Meridian's docs name them (Supported Tokens): virtual (a name with no address and no balance: a
   *  market's base asset), synthetic (an internal balance with a concrete backing token: an isolated margin pool) or
   *  concrete (an ERC-20 that can be deposited and withdrawn). */
  const tokenKind = (t) => (!t || !t.address || ZERO.test(t.address) ? 'virtual' : t.backingTokenId ? 'synthetic' : 'concrete');
  /** A route's cost in rate-limit points: "1", or "1 + 0.1 a row" for a paginated route. */
  const routeCost = (r) => (r.type === 'PAGINATED' ? String(U.num(r.basePoints)) + (U.num(r.pointsPerRow) ? ' + ' + U.num(r.pointsPerRow) + ' a row' : '') : String(U.num(r.fixedPoints)));

  // ---- what the last Predict build says of itself (predict-status.json's health; pure: tests/status.test.mjs) ----
  // each part scripts/build-snapshot.mjs can name in health.failed: what it is, and what the pages go by without it
  const PARTS = new Map(Object.entries({
    predictions: ['predictions the exchange counts', 'missing from every figure here until a build reads them'],
    prices: ['Polymarket\'s prices at the moment of each bet', 'the newest predictions show no vig yet'],
    'kalshi-prices': ['Kalshi\'s prices at the moment of each bet', 'the newest predictions on its questions show no vig yet'],
    'settlement-times': ['when wins were decided', 'the pages estimate it from the questions\' end'],
    redemptions: ['when wallets cashed in tokens they had bought', 'the tax center dates those claims by the latest one it knows'],
    payouts: ['when the payouts of the newest wins arrived', 'the tax center dates them by their settlement for now'],
    claims: ['the winnings still to claim, by token balance', 'every win Meridian does not mark as claimed counts instead, which can read too high'],
    'claims-onchain': ['the on-chain check of the winnings still to claim', 'Meridian\'s own balances stand unchecked'],
    'condition-counts': ['how many questions Meridian lists', 'the count is left out'],
    questions: ['Meridian\'s list of questions with open interest', 'only some of them are listed, or those of the predictions alone'],
    'question-sources': ['source links and volumes of some questions', 'left out'],
    'oi-onchain': ['open interest, read on-chain', 'the pools of the predictions not yet settled stand in, which can read too high'],
    'relay-fee': ['the fee for sending a question\'s result from Polygon', 'left out'],
    competitions: ['Meridian\'s competitions', 'left out'],
    standings: ['the standings of a competition', 'the ones read last are carried over'],
    'monthly-leaderboard': ['the monthly leaderboard of July to September', 'left out'],
    matches: ['the matches behind the questions', 'their names and start times are left out'],
    hot: ['Meridian\'s Hot lists', 'left out'],
    tags: ['Meridian\'s tags', 'the tag filters are left out'],
    kalshi: ['the state of the questions from Kalshi', 'left out'],
    cash: ['the deposits, withdrawals and cash of the wallets', 'their pages show them as last read, or not at all'],
    'tax-rows': ['the tax rows of a wallet with over 600 predictions', 'its tax figures cover the newest ones only'],
    'sponsored void': ['a void prediction with a sponsored stake', 'its bettor\'s result is left at 0, as it is not known yet who gets the sponsor\'s part back'],
  }));
  /** The parts that failed in the build, in words (a name without any here as it is); null for a file that does not say. The
   *  comparison with Meridian that found a difference is no part that failed: its own line says it (checkText). Missing
   *  predictions come with their number (health.missing) */
  const failedParts = (health) => (health && Array.isArray(health.failed) ? health.failed.filter((p) => p !== 'exchange check').map((p) => (p === 'predictions' && health.missing > 0 ? U.fmtNum(health.missing, 0) + ' ' : '') + (PARTS.has(p) ? PARTS.get(p).join(': ') : String(p))) : null);
  /** What the perps build counted again by itself, against the exchange's figures (AN.controlOf) */
  const controlText = (c) => [['all-time PnL', c.pnl, (v) => U.fmtUsd(v)], ['closed positions', c.closed, (v) => U.fmtNum(v, 0)], ['wins', c.won, (v) => U.fmtNum(v, 0)]].filter(([, x]) => x && x.of)
    .map(([name, x, txt]) => (x.off ? `${name}: ${U.fmtNum(x.off, 0)} of ${U.fmtNum(x.of, 0)} accounts differ from the exchange, by ${txt(x.max)} at most` : `${name}: the exchange's figure for all ${U.fmtNum(x.of, 0)} accounts`)).join(' · ');
  /** The build's comparison of some wallets' PnL with Meridian's own figure, in words; null when it made none */
  const checkText = (c) => {
    if (!c || !(c.checked > 0)) return null;
    const off = Array.isArray(c.off) ? c.off : [], n = (x) => (x == null ? '—' : U.fmtNum(x, 2));
    return (off.length ? `${off.length} of ${c.checked} wallets compared show another PnL here than on Meridian: ` + off.slice(0, 3).map((x) => `${U.shortAddr(x.address)} ${n(x.site)} here, ${n(x.exchange)} there`).join('; ') + (off.length > 3 ? `; and ${off.length - 3} more` : '')
      : `the PnL of ${c.checked} wallets is the same here as on Meridian`) + (c.at ? ` · compared ${U.fmtAgo(c.at)}` : '');
  };

  MD.router.pages.status = {
    tokenKind, routeCost, PARTS, failedParts, checkText, controlText,
    async mount(root, route, ctx) {
      MD.setTopbar(h('span.title', 'Data status'));
      const perps = h('div.card', UI.loading('Reading the perps snapshot…'));
      const predict = h('div.card', UI.loading('Reading the Predict snapshot…'));
      const api = h('div.card', UI.loading('Pinging the exchange…'));
      const conf = h('div.card', UI.loading('Reading the exchange\'s configuration…'));
      U.replace(root, h('div.page', h('div.stack',
        h('div.card', h('h1', { style: { margin: '0 0 6px', fontSize: '20px' } }, 'Is the data current?'),
          UI.explain(h('p.muted', { style: { margin: 0, maxWidth: '820px' } }, 'Live pages (accounts, dashboard, order books) read the exchange directly. The leaderboard, copyability scores and the Predict section read published snapshots: the perps one is rebuilt by GitHub Actions every 30 minutes, the Predict one every 30 minutes on the site owner\'s computer (the Predict API refuses requests from datacenter addresses), and both are published with the site. This page shows how old each one is right now.'), 'Where the data comes from')),
        h('div.grid.cols-2', perps, api), predict,
        conf,
        h('div.footer-note', 'Times in your local time zone. "Late" means the data of the perps snapshot, or the last Predict build, is older than 45 minutes, "stale" older than two hours. A stale snapshot is also flagged on the Leaderboard, Copy trading, the Predict Overview, Bettors, Questions, Market makers and Vig & edge pages, and on slip pages.'))));

      // ---- perps snapshot (data/leaderboard.json; the light one the Leaderboard loads has no copy profiles to count); its
      // card is drawn again every minute and the file read again every five, so a page left open turns "fresh" into "late" and "stale" on time
      let levels = null;   // when the stops and liquidation prices are from, as the home page's summary says (their own file is 70 KB)
      const readLevels = async () => {
        try { const r = await fetch('data/home.json', { cache: 'no-cache', signal: ctx.signal }); if (r.ok && /json/i.test(r.headers.get('content-type') || '')) levels = (await r.json()).levels || null; } catch (e) { if (isAbort(e)) throw e; }
      };
      const drawPerps = async (force) => {
        try {
          if (force) await readLevels();
          const LB = MD.router.pages.leaderboard; const s = !LB ? null : force || LB._remote === undefined || (LB._remote && LB._remote.lite) ? await LB.loadRemote(true) : LB._remote;   // between reads: the one in memory
          if (ctx.signal.aborted) return;
          const [state, cls] = !s && LB && LB._remoteErr ? NOT_READ : ageState(UI.asOf(s));
          U.replace(perps, h('div.row', { style: { marginBottom: '10px', gap: '8px' } }, h('h2', 'Perps snapshot'), UI.chip(state, cls)),
            s ? kv([
              ['Built', when(s.builtAt)],
              s.dataAt ? ['Data up to', when(s.dataAt)] : null,   // (an exchange that gives nothing newer for three hours stops the build)
              ['Builder', s.source === 'github-actions' ? 'GitHub Actions' : s.source === 'local' ? 'a local run' : s.source || '—'],
              // rows include the ones carried over from an earlier build (mergeRows in scripts/build-snapshot.mjs: carried,
              // missing; an older snapshot has neither and lists only what it built); failed is after the retries, with what
              // the exchange's API answered (failReasons, since 2026-10-16: the Action's log is for the repo's admin only)
              ['Accounts', `${U.fmtNum(s.rows.length - (s.carried || 0), 0)} of ${U.fmtNum(s.accounts || s.rows.length, 0)} built` + (s.carried ? ` · ${s.carried} carried over from an earlier build` : '') + (s.missing ? ` · ${s.missing} missing` : '') + (s.failed ? ` · ${s.failed} failed${s.retried ? ' after retrying' : ''}` + (s.failReasons && Object.keys(s.failReasons).length ? ' (' + Object.entries(s.failReasons).sort((a, b) => b[1] - a[1]).map(([w, n]) => w + (n > 1 ? ' ×' + n : '')).join('; ') + ')' : '') : '') + (s.skipped ? ` · ${s.skipped} not reached in the ${U.fmtDuration((s.budgetS || 0) * 1000)} budget` : '') + (s.partial ? ' · partial' : ''), s.failed || s.skipped || s.missing ? 'neg' : ''],
              s.control ? ['Counted again by the site', controlText(s.control)] : null,   // (how many of the exchange's figures its own ledger and position lists confirm)
              ['Copy profiles', `${U.fmtNum(s.rows.filter((r) => r.copy && r.copy.driftN).length, 0)} accounts with their price move after a fill measured`],
              levels && levels.builtAt > 0 ? ['Stops and liquidation prices', `${U.fmtNum(levels.accounts, 0)} accounts with an open position${levels.failed ? `, ${levels.failed} not read whole` : ''} · ${U.fmtAgo(levels.builtAt)}`, U.since(levels.builtAt) > UI.STALE_MS ? 'neg' : ''] : null,
              s.durationMs ? ['Build took', U.fmtDuration(s.durationMs)] : null,
            ]) : LB && LB._remoteErr ? UI.error(LB._remoteErr, () => drawPerps(true)) : h('div.empty', 'No published perps snapshot. The Leaderboard page can build one in the browser.'),
            h('div.dim.xs', { style: { marginTop: '10px' } }, 'Used by: Leaderboard, Copy trading (scores, also in the simulator), Home (top wallets), Favorites (PnL 30d), Dashboard and the markets\' pages (the stop and liquidation maps).'));
        } catch (e) { if (!isAbort(e)) U.replace(perps, UI.error(e)); }
      };
      drawPerps(true);

      // ---- Predict snapshot (data/predict-status.json, a few hundred bytes written next to the 1 MB snapshot): read again
      // every minute
      const drawPredict = async () => {
        try {
          let s = null, unread = null;
          // (the host answers unknown paths with the app's index.html, status 200: only JSON counts)
          try { const r = await fetch('data/predict-status.json', { cache: 'no-cache', signal: ctx.signal }); if (r.ok && /json/i.test(r.headers.get('content-type') || '')) s = await r.json(); else if (!r.ok && r.status !== 404) unread = 'HTTP ' + r.status; } catch (e) { if (isAbort(e)) return; unread = 'no connection'; }
          // a publish from before the status file existed: read the snapshot's own header (the 1 MB the Predict pages load anyway)
          if (!s && !unread) await MD.need('predict').catch(() => {});   // (P.loadSnapshot is in the Predict pages' scripts)
          if (!s && !unread && MD.predict && MD.predict.loadSnapshot) {
            U.replace(predict, UI.loading('No status file yet: reading the Predict snapshot itself…'));
            try { const p = await MD.predict.loadSnapshot({ signal: ctx.signal }); const cov = p && p.agg && p.agg.vig ? p.agg.vig.coverage : null; if (p && p.remote) s = { builtAt: p.builtAt, source: p.source, predictions: p.predictions, apiTotal: p.apiTotal, preLaunch: p.preLaunch, bettors: p.agg && p.agg.bettors.length, makers: p.agg && MD.predict.splitMakers(p.agg.makers).makers.length, questions: p.questionsWithOi && p.questionsWithOi.length, recentFrom: p.recentFrom, selfMatched: p.agg && p.agg.totals.selfMatched, privateBets: p.agg && p.agg.totals.privateBets, vigCoverage: cov ? cov.withAtBet : null, vigTotal: cov ? cov.total : null, vigClean: cov ? cov.clean : null, vigSameEvent: cov ? cov.sameEvent : null, requests: p.requests, retries: p.retries, durationMs: p.durationMs }; } catch (e) { if (isAbort(e)) return; }
          }
          if (ctx.signal.aborted) return;
          const [state, cls] = s && s.error ? ['failed', 'red'] : unread ? NOT_READ : ageState(s && s.builtAt);
          const failed = failedParts(s && s.health), check = checkText(s && s.health && s.health.check), differs = !!check && (s.health.check.off || []).length > 0;
          // (its own count of what it read, or, in a file that lacks it, more than 50 short of what the API counts; a count of
          // the missing ones, where the build made one, names them itself: over 10 are a part that failed)
          const missing = (s && s.health && s.health.missing) || 0, counted = !!s && !!s.health && s.health.missing != null;
          const leftOut = [s && s.selfMatched ? `${s.selfMatched} self-matched (one wallet on both sides)` : null, s && s.privateBets ? `${s.privateBets} taken only by a private wallet (no market maker)` : null].filter(Boolean).join(' and ');
          const short = !!s && ((s.health && s.health.complete === false) || (!counted && s.apiTotal && s.predictions < s.apiTotal - (s.preLaunch || 0) - 50));
          U.replace(predict, h('div.row.wrap', { style: { marginBottom: '10px', gap: '8px' } }, h('h2', 'Predict snapshot'), UI.chip(state, cls), failed && failed.length ? UI.chip(failed.length === 1 ? '1 part failed' : failed.length + ' parts failed', 'amber') : null, differs ? UI.chip('differs from Meridian', 'amber') : null),
            s ? kvL([
              ['Built', when(s.builtAt)],
              s.dataAt ? ['Newest prediction', when(s.dataAt)] : null,
              !failed ? null : failed.length ? ['Failed or carried over', failed.map((t, i) => h('div', { style: { marginTop: i ? '6px' : 0 } }, t))] : ['Parts of it', 'all read, none carried over from an earlier build'],
              check ? ['Compared with Meridian', check, differs ? 'neg' : ''] : null,
              ['Builder', s.source === 'pc' ? 'the site owner\'s computer' : s.source === 'github-actions' ? 'GitHub Actions' : s.source || '—'],
              s.error ? ['Error', s.error, 'neg'] : null,
              s.predictions != null ? ['Predictions', `${U.fmtNum(s.predictions, 0)}` + (s.preLaunch ? ` · ${s.preLaunch} dated before launch (29 Jun 2026) left out` : '') + (leftOut ? ` · ${leftOut} left out of the Predict figures` : '') + (missing ? ` · ${U.fmtNum(missing, 0)} more counted by the exchange, not read yet` : ''), short || missing > 10 ? 'neg' : ''] : null,
              short ? ['', 'Fewer predictions than the API counts: some are missing from this snapshot', 'neg'] : null,
              s.bettors != null ? ['Bettors · market makers', `${U.fmtNum(s.bettors, 0)} · ${U.fmtNum(s.makers || 0, 0)}`] : null,
              // the tail is the questions of recently settled predictions (a lost combo's other legs may not be settled yet), not recently settled questions
              s.questions != null ? ['Questions page list', (s.questionsLive != null ? `${U.fmtNum(s.questions, 0)}: ${s.questionsOpen != null ? `${U.fmtNum(s.questionsOpen, 0)} open, ${U.fmtNum(s.questionsLive - s.questionsOpen, 0)} more` : U.fmtNum(s.questionsLive, 0)} in bets still open or not claimed yet, then the ${U.fmtNum(s.questions - s.questionsLive, 0)} other questions of the most recently settled predictions` : `${U.fmtNum(s.questions, 0)}: the questions in bets still open or not claimed yet, then those of the most recently settled predictions`) + (s.recentFrom ? ` (settled since ${U.fmtDateTime(s.recentFrom)})` : '')] : null,
              // predictions with the source market's price at the moment of the bet (the vig needs it), on the base the Vig & edge page uses
              s.vigCoverage != null ? ['Priced at bet time', `${U.fmtNum(s.vigCoverage, 0)} of ${U.fmtNum(s.vigTotal != null ? s.vigTotal : s.predictions - (s.selfMatched || 0), 0)}` + (s.vigClean != null ? ` · ${U.fmtNum(s.vigClean, 0)} in the vig figures, ${U.fmtNum(s.vigSameEvent || 0, 0)} combos with legs on one match or asset shown apart` + (s.vigCoverage > s.vigClean + (s.vigSameEvent || 0) ? `, ${U.fmtNum(s.vigCoverage - s.vigClean - (s.vigSameEvent || 0), 0)} whose legs may be on one match left out` : '') : '')] : null,
              s.requests != null ? ['API requests', `${U.fmtNum(s.requests, 0)}` + (s.retries ? ` · ${s.retries} retried` : '')] : null,
              s.durationMs ? ['Build took', U.fmtDuration(s.durationMs)] : null,
            ]) : unread ? UI.error('The Predict snapshot could not be read (' + unread + ')', drawPredict) : h('div.empty', 'No Predict snapshot published yet.'),
            h('div.dim.xs', { style: { marginTop: '10px' } }, 'Used by: every Predict page, the Predict tab of an account, the tax center\'s Predict ledger, and the Predict ideas on Copy trading.'));
        } catch (e) { if (!isAbort(e)) U.replace(predict, UI.error(e)); }
      };
      drawPredict();
      let ticks = 0;
      ctx.onCleanup(U.every(60000, () => { ticks++; drawPerps(ticks % 5 === 0); drawPredict(); }));

      // ---- the exchange itself: round trip to /v1/time, clock offset, maintenance flag, WebSocket state (a failed read
      // offers a Retry: it stayed "unreachable" for as long as the page was open)
      const drawApi = async () => {
        try {
          const t0 = Date.now(); const t = await A.serverTime({ signal: ctx.signal }); const rtt = Date.now() - t0;
          const offset = U.num(t && t.time) - (t0 + rtt / 2);
          const m = await A.maintenance({ signal: ctx.signal }).catch(() => null);
          if (ctx.signal.aborted) return;
          const ws = h('span');
          ctx.onCleanup(A.ws.onStatus((s) => { ws.textContent = s === 'open' ? 'connected' : s; }));
          // the flag is known only when the exchange answered with one; a failed check says so instead of "off"
          const known = !!m && typeof m.isEnabled === 'boolean'; const maint = known && m.isEnabled;
          const alerting = !!(MD.alerts && MD.alerts.isOwner && MD.alerts.isOwner() && (MD.alerts.state().leaders || []).length);
          U.replace(api, h('div.row', { style: { marginBottom: '10px', gap: '8px' } }, h('h2', 'Exchange API'), UI.chip(maint ? 'maintenance' : 'answering', maint ? 'amber' : 'green')),
            kv([
              ['Round trip', `${rtt} ms`],
              ['Your clock', Math.abs(offset) < 1000 ? 'within 1 s of the exchange' : `${(Math.abs(offset) / 1000).toFixed(1)} s ${offset > 0 ? 'behind' : 'ahead of'} the exchange`, Math.abs(offset) > 5000 ? 'neg' : ''],
              ['Maintenance', !known ? 'unknown (the maintenance check did not answer)' : maint ? 'on (the exchange reports maintenance mode)' : 'off', maint ? 'neg' : !known ? 'dim' : ''],
              ['WebSocket (this tab)', ws],
            ]),
            h('div.dim.xs', { style: { marginTop: '10px' } }, alerting
              ? 'This tab is listening for leader alerts on this socket, so "closed" or "connecting" means the connection dropped and is being retried.'
              : 'This is this browser tab\'s own connection, not the exchange\'s service. It opens only while something uses it (the dashboard, an account\'s Live tab, a paper copy in the copy simulator, leader alerts) and closes 20 seconds after the last one stops, so "closed" here is normal.'));
        } catch (e) { if (!isAbort(e)) U.replace(api, h('div.row', { style: { marginBottom: '10px', gap: '8px' } }, h('h2', 'Exchange API'), UI.chip('unreachable', 'red')), h('div.neg.small', String(e.message || e)), h('button.btn.sm', { style: { marginTop: '8px' }, onclick: () => { U.replace(api, UI.loading('Asking the exchange…')); drawApi(); } }, 'Retry')); }
      };
      drawApi();

      // ---- the exchange's configuration: its contract and signing domain, its tokens, and the API's rate limits (what each
      // route costs, and this browser's budget from the headers of the exchange's last answers)
      const drawConf = async () => {
        try {
          const [tokens, products, rpc, routes] = await Promise.all([A.tokens(ctx), A.products(ctx).catch(() => []), A.rpcConfig(ctx).catch(() => null), A.rateLimitConfig(ctx).catch(() => null)]);
          if (ctx.signal.aborted) return;
          const byId = {}; for (const t of tokens) byId[t.id] = t;
          const poolOf = {}; for (const p of products) poolOf[String(p.quoteTokenAddress).toLowerCase()] = p;   // a synthetic token is a market's quote token
          const units = (x, t) => U.fmtQty(x) + ' ' + (t.erc20Symbol || t.name);
          // a synthetic token's accounting address spells its name and ends in zeros ("XAUUSD" is 0x584155555344 and 28
          // zeros): shortened as usual, gold's and silver's would both read 0x5841…0000
          const addr = (a, link) => h('span', link ? h('a.addr', { href: U.explorerAddr(a), target: '_blank', rel: 'noopener', title: a }, U.shortAddr(a))
            : h('span.addr', { title: a }, /0{8}$/.test(a) ? a.replace(/(00)+$/, '') + '…' : U.shortAddr(a)), ' ', U.copyBtn(a));
          const kindEl = (t) => (tokenKind(t) === 'concrete'
            ? h('span', { title: 'An ERC-20 token: deposited and withdrawn while the exchange allows it' }, 'concrete')
            : h('span', { title: 'An internal balance with an accounting address, not an ERC-20: it cannot be deposited or withdrawn, and converts 1:1 with its backing token' }, 'synthetic'));
          const tokenSub = (t) => {
            if (t.erc20Symbol) return `${t.erc20Name} (${t.erc20Symbol}) · ${t.erc20Decimals} decimals`;
            const pool = poolOf[String(t.address).toLowerCase()], back = byId[t.backingTokenId];
            return (pool ? pool.displayTicker + '\'s isolated margin pool' : 'an isolated margin pool') + (back ? ', backed by ' + back.name : '');
          };
          const open = (on, rest) => (on ? h('span', h('span.pos', 'open'), rest ? h('span.dim', ' · ' + rest) : null) : h('span.dim', 'closed'));
          const order = { concrete: 0, synthetic: 1 };
          const listed = tokens.filter((t) => tokenKind(t) !== 'virtual').sort((a, b) => order[tokenKind(a)] - order[tokenKind(b)] || U.num(a.addedBlockNumber) - U.num(b.addedBlockNumber));
          const virt = tokens.filter((t) => tokenKind(t) === 'virtual').sort((a, b) => U.num(a.addedBlockNumber) - U.num(b.addedBlockNumber)).map((t) => t.name);
          // this browser's budget on each host, read from the headers of the exchange's last answer to this tab; once the
          // window has reset it is full again
          const hosts = [['Exchange API', A.BASE], ['Archive API', A.ARCHIVE]].map(([name, u]) => [name, new URL(u).host]);
          const budget = h('div');
          const drawBudget = () => U.replace(budget, kvL(hosts.map(([name, host]) => {
            const b = A.rateLimits[host]; if (!b) return [name, 'not asked yet from this tab', 'dim'];
            const left = b.reset - (Date.now() - b.at) / 1000;
            return [name, left <= 0 ? `${U.fmtNum(b.limit, 0)} points (the window has reset since its last answer)` : `${U.fmtNum(b.remaining, 0)} of ${U.fmtNum(b.limit, 0)} points left · the window resets in ${Math.ceil(left)} s`, b.remaining < b.limit * 0.1 && left > 0 ? 'neg' : ''];
          })));
          drawBudget(); const bt = setInterval(drawBudget, 1000); ctx.onCleanup(() => clearInterval(bt));
          const d = rpc && rpc.domain;
          U.replace(conf, h('div.row', { style: { marginBottom: '10px', gap: '8px' } }, h('h2', 'Exchange configuration'), h('span.dim.small', 'as Meridian\'s API reports it')),
            d ? kvL([
              ['Exchange contract', addr(d.verifyingContract, true)],
              ['Chain', (U.num(d.chainId) === 4663 ? 'Robinhood Chain · ' : '') + 'chain id ' + d.chainId],
              ['Signed actions', `EIP-712 domain "${d.name}", version ${d.version}: ` + Object.keys(rpc.signatureTypes || {}).join(', ')],
            ]) : null,
            h('h3', { style: { margin: '18px 0 8px' } }, 'Tokens'),
            UI.table({
              cols: [
                { key: 'n', label: 'Token', render: (t) => UI.marketCell(t.name, tokenSub(t)) },
                { key: 'k', label: 'Kind', render: kindEl },
                { key: 'a', label: 'Address', render: (t) => addr(t.address, tokenKind(t) === 'concrete') },
                { key: 'dep', label: 'Deposits', cls: 'cell-tight', title: 'Whether new deposits are accepted, the smallest one and its fee', render: (t) => open(t.depositEnabled, 'min ' + units(t.minDeposit, t) + (U.num(t.depositFee) ? ' · fee ' + units(t.depositFee, t) : ' · no fee')) },
                { key: 'wd', label: 'Withdrawals', cls: 'cell-tight', title: 'Whether withdrawals are accepted, and the fee each one pays', render: (t) => open(t.withdrawEnabled, U.num(t.withdrawFee) ? 'fee ' + units(t.withdrawFee, t) : 'no fee') },
                { key: 'oft', label: 'LayerZero', title: 'The LayerZero OFT or adapter contract that carries the token to and from other chains', render: (t) => (!t.lzOftAddress || ZERO.test(t.lzOftAddress) ? h('span.dim', '—') : addr(t.lzOftAddress, true)) },
                { key: 'add', label: 'Added', render: (t) => h('span', t.addedBlockNumber ? h('a', { href: U.explorerBlock(t.addedBlockNumber), target: '_blank', rel: 'noopener', title: 'Added in Robinhood Chain block ' + t.addedBlockNumber }, U.fmtDate(t.createdAt)) : U.fmtDate(t.createdAt), t.removedBlockNumber ? h('span.neg', ' · removed in block ' + t.removedBlockNumber) : null) },
              ], rows: listed, phone: { title: 'n', aside: 'k', wide: ['dep'] },
            }),
            virt.length ? h('div.dim.xs', { style: { marginTop: '8px' } }, `Virtual tokens, names with no address and no balance (the markets' base assets): ${virt.join(', ')}.`) : null,
            h('h3', { style: { margin: '18px 0 8px' } }, 'API rate limits'),
            budget,
            routes && routes.length ? h('details', { style: { marginTop: '10px' } }, h('summary.small', { style: { cursor: 'pointer', color: 'var(--text-2)' } }, `What each route costs, in points (${routes.length} routes)`),
              UI.table({ cols: [
                { key: 'm', label: 'Method', render: (r) => h('span.dim', r.method) },
                { key: 'p', label: 'Route', cls: 'wrap-any', render: (r) => h('span.addr', r.path.replace(/\/$/, '')) },
                { key: 'c', label: 'Points', num: true, title: 'A fixed cost, or a base cost plus a share of a point for each row a page returns', render: routeCost },
              ], rows: routes, phone: false })) : null,
            h('div.dim.xs', { style: { marginTop: '10px' } }, 'Meridian counts the points of every request against the address it comes from (each visitor\'s browser has its own budget) and, when the request is signed, against the account too; a request over the budget is refused until the window resets (', h('a', { href: 'https://docs.meridian.xyz/developer-guides/trading-api/system-limits', target: '_blank', rel: 'noopener' }, 'Meridian\'s docs: System Limits'), ').'));
        } catch (e) { if (!isAbort(e)) U.replace(conf, h('div.row', { style: { marginBottom: '10px', gap: '8px' } }, h('h2', 'Exchange configuration')), UI.error(e, () => { U.replace(conf, UI.loading('Reading the exchange\'s configuration…')); drawConf(); })); }
      };
      drawConf();
    },
  };
})();
