/* MeridianDataHub — bootstrap: sidebar, topbar, global search, router */
(function () {
  const MD = window.MD; const U = MD.util; const A = MD.api; const AN = MD.analytics; const h = U.h;

  const SECTIONS = [
    { title: 'Perps', items: [
      { name: 'home', path: '/', icon: 'home', label: 'Home' },
      { name: 'dashboard', path: '/dashboard', icon: 'grid', label: 'Dashboard', prefix: '/market' },   // (a market's page belongs to it)
      { name: 'account', path: '/account', icon: 'account', label: 'Account' },
      { name: 'favorites', path: '/favorites', icon: 'starFill', label: 'Favorites' },
      { name: 'leaderboard', path: '/leaderboard', icon: 'trophyFill', label: 'Leaderboard' },
    ] },
    // tools that span perps and Predict sit between the two, ruled off above and below
    { title: null, rule: true, items: [
      { name: 'copytrade', path: '/copytrade', icon: 'users', label: 'Copy trading', bar: 'Copy' },
      { name: 'tax', path: '/tax', icon: 'receipt', label: 'Tax center' },
    ] },
    { title: 'Predict', items: [
      { name: 'predict', path: '/predict', icon: 'target', label: 'Overview', aria: 'Predict overview', bar: 'Predict' },
      { name: 'predict', path: '/predict/bettors', icon: 'ticket', label: 'Bettors', prefix: '/predict/bettor' },
      { name: 'predict', path: '/predict/questions', icon: 'help', label: 'Questions' },
      { name: 'predict', path: '/predict/makers', icon: 'layers', label: 'Market makers' },
      { name: 'predict', path: '/predict/vig', icon: 'scale', label: 'Vig & edge' },
    ] },
  ];
  const TITLES = { home: 'Home', account: 'Account', favorites: 'Favorites', leaderboard: 'Leaderboard', dashboard: 'Dashboard', market: 'Markets', tax: 'Tax center', copytrade: 'Copy trading', predict: 'Predict', status: 'Data status' };
  const PATH_TITLES = { '/predict': 'Predict · Overview', '/predict/bettors': 'Predict · Bettors', '/predict/questions': 'Predict · Questions', '/predict/makers': 'Predict · Market makers', '/predict/vig': 'Predict · Vig & edge', '/predict/bettor': 'Predict · Bettor' };
  const X_URL = 'https://x.com/meridiandotxyz';
  const ALERTS_X_URL = 'https://x.com/LookonMeridian';   // this site's Meridian Predict alerts on X (its bot is not in this repository)

  /** What the top bar shows. A text is the page's name and its h1; a node is the page's own: an account's header (`name`: the
   *  h1 then, for a screen reader only), or the title of a page with an h1 in it. A phone's bar has room for the last part of a name:
   *  "Bettors" for "Predict · Bettors", and "Predict" for its Overview. */
  const titleEl = (text) => { const [a, b] = text.split(' · '); return h('h1.title', !b ? a : b === 'Overview' ? [a, h('span.wide-only', ' · ' + b)] : [h('span.wide-only', a + ' · '), b]); };
  MD.setTopbar = (what, name) => { const t = U.$('#topbar-title'); if (t) U.replace(t, name ? h('h1.sr-only', name) : null, typeof what === 'string' ? titleEl(what) : what); };

  /** The last few searches that found something, newest first, kept in this browser only: the home page offers them as
   *  shortcuts under its search box. */
  const RECENT_KEY = 'md.recentSearches', RECENT_MAX = 5;
  const leftOut = (v) => { const t = MD.searchTerm(v); return !!(t.v && U.isExcluded(t.v)); };
  MD.recent = {
    // (never a wallet the site leaves out: its search opens "not shown", and its chip stayed on Home)
    list() { const l = U.storage.get(RECENT_KEY, []); return Array.isArray(l) ? l.filter((v) => typeof v === 'string' && v && !leftOut(v)) : []; },
    add(v) { v = String(v || '').trim(); if (U.isAddress(v)) v = v.toLowerCase(); if (!v || leftOut(v)) return; U.storage.set(RECENT_KEY, [v].concat(this.list().filter((x) => x.toLowerCase() !== v.toLowerCase())).slice(0, RECENT_MAX)); },
    clear() { U.storage.set(RECENT_KEY, []); },
    forget(v) { v = String(v || '').trim().toLowerCase(); U.storage.set(RECENT_KEY, this.list().filter((x) => x.toLowerCase() !== v)); },
  };
  /** What a search box was given, as the site can open it: a pasted link (this site's share or page links, Meridian's
   *  app) gives the slip id, the address or the market in it; an id or address without its 0x gets one. */
  MD.searchTerm = (raw) => {
    const v = String(raw || '').trim();
    const slip = /0x[0-9a-fA-F]{64}(?![0-9a-fA-F])/.exec(v), addr = /0x[0-9a-fA-F]{40}(?![0-9a-fA-F])/.exec(v);
    if (slip) return { slip: slip[0].toLowerCase() };
    if (/^[0-9a-fA-F]{64}$/.test(v)) return { slip: '0x' + v.toLowerCase() };
    // (a link's sub= too: the account opens on that subaccount, not the first)
    if (addr) { const sub = /[?&]sub=([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i.exec(v); return sub ? { v: addr[0], sub: sub[1].toLowerCase() } : { v: addr[0] }; }
    if (/^[0-9a-fA-F]{40}$/.test(v)) return { v: '0x' + v };
    const market = /\/market\/([\w.-]+)/.exec(v) || /^(?:https?:\/\/)?app\.meridian\.xyz\/([\w.]+-[\w.]+)\/?(?:[?#]|$)/i.exec(v); if (market) return { v: market[1] };   // (this site's, or Meridian's app: app.meridian.xyz/ETH-USD)
    const uuid = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.exec(v);
    return { v: uuid && !U.isUuid(v) && /^https?:|[#?&=]/.test(v) ? uuid[0] : v };
  };
  /** Opens what a search text means: a market's page, an account, a bettor, a slip. Returns {ok} or {error}. */
  // the page it opens is opened only if the reader is still where the search started (a lookup can take seconds)
  // (the recent search keeps what was found, the market's ticker, the address or the id, not the link it was pasted as: its
  // chip read "https:…79e0")
  MD.search = async (raw) => { const at = U.here(); const r = await find(raw, () => U.here() === at); if (r && r.ok && r.recent !== false) { const t = MD.searchTerm(raw); MD.recent.add(r.found || t.slip || t.v || raw); } return r; };
  async function find(raw, still = () => true) {
    const t = MD.searchTerm(raw);
    if (t.slip) { if (still()) MD.router.navigate('/predict/p/' + t.slip); return { ok: true }; }
    const v = t.v;
    const go = (path, params) => { if (still()) MD.router.navigate(path, params); return { ok: true }; };
    if (!v) return { error: 'Enter a market, a wallet address or a subaccount ID' };
    if (U.isAddress(v)) {
      if (U.isExcluded(v)) return go('/account', { address: v.toLowerCase() });   // U.EXCLUDED
      let subs;
      try { subs = await A.subaccountsOf(v); } catch (e) { return { error: 'Lookup failed: ' + e.message }; }
      if (subs.length) return go('/account', { address: v.toLowerCase(), sub: t.sub && subs.some((s) => s.id === t.sub) ? t.sub : subs[0].id });
      // no perps account: a Predict wallet (the smart account the Meridian app places predictions from) opens its
      // owner's Predict tab when the owner trades perps, else its bettor page; an owner without perps its Predict wallet
      const W = MD.predict.wallets;
      const r = await W.predictAddress(v);
      if (r.error) {
        // the wallet lookup failed: the address may still have predictions of its own
        if (await W.hasActivity(v).catch(() => false)) return go('/predict/bettor', { address: v.toLowerCase() });
        return { error: 'No perps account for this address, and its Predict wallet could not be looked up (Robinhood Chain RPC): try again' };
      }
      if (r.owner && r.owner !== v.toLowerCase()) { const os = await A.subaccountsOf(r.owner).catch(() => []); if (os.length) return go('/account', { address: r.owner, sub: os[0].id, tab: 'predict' }); }
      if (r.active === null && r.unread) return { error: 'No perps account for this address, and whether it has Meridian Predict activity could not be read just now: try again' };
      if (r.active !== false) return go('/predict/bettor', { address: r.address });
      // a linked signer (the Meridian app's trading session key, or an API key) signs for an account without being one;
      // Meridian's record of it does not say whose it is
      const sg = await A.signerByAddress(v).catch(() => null);
      if (sg) return { error: `This address is a linked signer (${sg.category === 'API' ? 'an API key' : sg.category === 'TRADE_SESSION' ? 'a trading session key of the Meridian app' : 'a signing key'}${sg.name ? ' named "' + sg.name + '"' : ''}, ${String(sg.status || '').toLowerCase()}${sg.linkedAt ? ', linked ' + U.fmtDate(sg.linkedAt) : ''}): it signs for a Meridian account but is not one, and Meridian's API does not say whose` };
      return { error: 'No Meridian perps account or Predict activity found for this address' };
    }
    if (U.isUuid(v)) {
      try {
        const sa = await A.subaccount(v);
        if (U.isExcluded(sa.account)) { MD.recent.forget(v); return Object.assign(go('/account', { address: sa.account, sub: sa.id }), { recent: false }); }   // (its page: "not shown")
        return go('/account', { address: sa.account, sub: sa.id });
      }
      catch (e) { return { error: e.status === 404 ? 'Subaccount not found' : 'Lookup failed: ' + e.message }; }
    }
    if (!/^0x/i.test(v)) {
      let markets; try { markets = await A.products(); } catch (e) { return { error: 'The markets could not be read: ' + e.message }; }
      const p = AN.marketOf(v, markets); if (p) return Object.assign(go(U.marketPath(p.displayTicker)), { found: p.displayTicker });
    }
    return { error: 'Nothing found. Enter a market (ETH or gold), a wallet address (0x and 40 characters), a subaccount ID, a slip id or a link to one of them' };
  }

  /** "How is this number calculated?" — one modal, linked from the leaderboard, copy trading, the Performance tab and the tax center. */
  MD.DEFINITIONS = [
    ['PnL (interval)', 'As Meridian\'s Trade Stats shows it (Net P&L), read from the exchange itself: the equity now less the equity at the start of the interval, less what was deposited and plus what was withdrawn since. Unrealized PnL at the oracle price, funding and every fee (trading, position and withdrawal fees) are in it. 24h, 7d and 30d count back from the start of the current hour; all time, and an account younger than the interval, starts with the hour the account was created in. Funding and position fees count when they settle into the balance (at a position\'s next fill): what is charged to the open positions and not settled yet is not in it, and the tooltip says how much that is. The PnL chart starts at 0 at the start of the interval. The exchange works its figures out about every five minutes; between two answers an account\'s page moves PnL, trading return and equity on by what the equity has moved since. Where the exchange gives no figures, the site works them out from its history by the same definition, and the tooltip says so. The build of the leaderboard also counts every account\'s all-time PnL, closed positions and wins again by itself: Data status shows where the two differ.'],
    ['Trading return', 'As Meridian\'s Trade Stats: each hour\'s return on the money then in the account, compounded over the interval, so that the money deposited or withdrawn is neither a gain nor a loss; the fee of a withdrawal is a loss. It says how well the money was traded; ROI says what was made of the money put in. The two differ when money came in or left on the way.'],
    ['Volume (interval)', 'As Meridian\'s Trade Stats: the traded notional since the start of its window: 24h from the start of the hour 24 hours before the current one (24 to 25 hours), 7d and 30d from the start of the UTC day holding the moment 7 or 30 days before the current hour began (7 to 8 or 30 to 31 days); all time the exchange\'s total for the account.'],
    ['Equity', 'Meridian\'s Trade Equity: the margin balances of every pool (all pools are USD-equivalent tokens) + unrealized PnL − the funding and mPerp position fees charged to open positions and not settled yet. The equity chart is Meridian\'s: balance + unrealized PnL at the end of each bucket, before what is charged and not settled yet. A pool\'s figure is its balance, as Meridian\'s Balances table shows it under "Equity".'],
    ['Unrealized PnL', 'As Meridian\'s app: (oracle price − entry price) × size, summed over the open positions, before funding and fees; beside a position, its P&L % is the price move since the entry (a fall, for a short), with no leverage in it. The site\'s net figure, in the tooltip, also counts the funding charged since the position\'s last fill and the mPerp position fees not settled yet: the amount Trade Equity counts above the balances.'],
    ['ROI', 'PnL ÷ (the equity at the start of the interval + the deposits since); all time on the deposits. "—" when there was nothing at risk.'],
    ['Max drawdown', 'As Meridian\'s Trade Stats: the largest fall of the trading return from an earlier peak inside the interval, in percent, measured at the end of each hour. The money deposited or withdrawn moves neither: of a withdrawal only its fee counts as a loss, and a loss taken on small capital is not diluted by money added later. On the account page the line below it is in dollars for 24h (the largest fall of the PnL between the hours of its chart); for the longer ranges it says from when to when the account fell. Where the exchange gives no figures, the site reads its history in steps of up to a day: the drawdown can have been larger, and the page says so.'],
    ['Sharpe', 'The site\'s own figure, from the exchange\'s history of equity and PnL: mean ÷ standard deviation of the returns, annualized. A return is the PnL of 2 hours for 7d, of 8 hours for 30d and of a day for all time, over the equity at its start plus what was deposited in it, so money moving in or out does not change it. Shown only with at least 10 returns that cover 5 days or more, at least 3 of them made by trading (not by the fee of a withdrawal alone): a day of returns says nothing (its error is about 19), so there is none for 24h. The leaderboard colours it only when it lies two standard errors from zero.'],
    ['Closed PnL', 'As Meridian\'s app (its Closed P&L): a position\'s realized PnL − trading fees + funding settled into the balance (− if paid); mPerp position fees are not in it. Its P&L % is that over the notional opened. The site\'s net figure in the tooltip takes the position fees off too, as the win rate, profit factor and expectancy do.'],
    ['TP / SL', 'As Meridian\'s app: the trigger prices of the take-profit and stop-loss stop orders that close the whole position (the nearest of each kind to the price when there are several), and the number of take-profit / stop-loss groups set on part of it ("Partial"); stops of an order bracket whose entry has not filled yet are left out. The site\'s nearest exit levels, from every stop and reduce-only order (whole or partial), with the distance from the mark and the PnL at the level before fees, are in the tooltip.'],
    ['Win rate', 'As Meridian\'s Trade Stats: the closed positions that made money or broke even (realized − trading fees − position fees + funding received − funding paid) ÷ the positions closed in the interval. On Predict, as Meridian\'s app counts it (its Positions Won / Lost and Win Rate, two decimals): won ÷ (won + lost) over the decided predictions, each at its verdict, claimed or not, except those whose tokens the wallet had sold before it. The site\'s own count, every decided prediction, sold or not, is in each figure\'s tooltip; the win rates by category and by number of legs, which the app has no counterpart for, and the Copy trading page\'s record against the odds (predictions sharing a question counted as one bet) keep that count. Meridian has no refund outcome: a leg that resolves 50/50 settles the prediction as a loss for the bettor.'],
    ['Settled vs claimed (Predict)', 'A prediction is settled (decided) once every leg has resolved on Meridian and the verdict is recorded (pickConfig.resolved). Results, PnL, the won / lost records and win rates (see Win rate) and their dates count from that moment, across the site. A prediction whose result is known only on Polymarket, a leg not yet settled on Meridian, shows as open, as in the app, with the Polymarket result in its tooltip; a lost prediction\'s payout shows $0.00, with the missed payout in the tooltip. It is paid out (claimed) only when the winner collects, which can be weeks later; "unclaimed" is money the winner has not collected yet, and a claim changes no result and no record (the tax center alone dates Predict results by the claim by default, and by the settlement on Meridian or the source market\'s resolution on request, with the period\'s figure under all three side by side and none marked as the one that applies). "Unresolved on Meridian" is the small set of questions Meridian\x27s own resolver has not resolved although Polymarket has.'],
    ['Predict wallet', 'The Meridian app does not place predictions from the address a trader signs in with (the one that owns the perps account) but from a smart account it controls: a ZeroDev Kernel account on Robinhood Chain whose address follows from its owner. An account page\'s Predict tab, the tax center and the search use that wallet; a bettor page links back to its owner. Market makers and a few wallets that bet directly have no such account and show their own address.'],
    ['Tax center', 'Records for one wallet\'s Meridian perps subaccount and Meridian Predict activity, built in your browser from the exchange\'s public data and the published Predict snapshot. MeridianDataHub is not a tax adviser, and no tax is computed. A period (a fiscal-year preset or a custom range of local dates) runs from local midnight in the time zone chosen on the page; fills, settlements, transfers and Predict events count by their exact time, and the exchange\'s daily ledger is split hour by hour on the UTC days a boundary cuts (an hour a boundary cuts in its middle, in a zone a half hour off UTC, counts in the period it starts in). A disposal is each reduction of a position (a partial close, a close, a liquidation or an auto-deleverage), booked against the position\'s average entry, the exchange\'s own method; each UTC day\'s disposals, funding and position fees are checked against the exchange\'s ledger, and the balances reconcile. Funding and mPerp position fees are shown two ways, neither marked as the one that applies: as separate items when they settle (at the position\'s next fill), or inside each disposal\'s result. Meridian Predict counts both sides of every prediction and books a result at its claim by default, or at the settlement on Meridian or the source market\'s resolution on request, with the period under all three side by side. On request, USDe lots match every USDe unit in and out by the method and scope you pick (FIFO, LIFO, a moving average or UK pooling), with both readings of deposits side by side. Holdings give values at the period\'s start and end; gains and losses by class sum each disposal\'s own cash flows. Every report file starts with the report\'s methodology (a tax tool\'s file keeps the tool\'s own header first: its methodology is in the import notes and the ZIP), and a file that cannot be whole says so in its name (-INCOMPLETE). Left out on purpose: computing tax, allowances or loss limits; choosing a treatment where the rules are unsettled; trader status or elections; anything outside Meridian beyond the opening lots entered; filing.'],
    ['Profit factor', 'Sum of the net results (realized − trading fees − position fees + funding received − funding paid) of winning closed positions ÷ the absolute sum for losing ones; ∞ when there are wins and no losses. Above 1 means the wins outweigh the losses.'],
    ['Expectancy', 'Average net result per closed position.'],
    ['Trading style', 'Average holding time of closed positions: ' + MD.analytics.STYLES.map(([name, to]) => (to === Infinity ? 'otherwise ' + name : name + ' < ' + (to < U.DAY ? to / U.HOUR + ' h' : to / U.DAY + (to === U.DAY ? ' day' : ' days')))).join(', ') + '.'],
    ['Copyability (Copy trading)', '0–100 for accounts with at least 3 closed positions, results first, as the large exchanges rank their lead traders: 55% results (profit: all-time PnL on a log scale, $10,000 or more for full marks; return: ROI on deposits, 50% or more for full marks), 25% risk (drawdown, liquidations, the share of profitable weeks (Monday to Sunday, UTC), how much of the wins is one position), 20% copy friction (what a copier keeps, hold times, slippage for a $2,000 position (or the account\'s median entry size when smaller) by the median of the last 24 hours\' order books, one a build, the share of a 90th-percentile-size order today\'s books fill within 1% of the mid). Parts that cannot be measured are left out of their pillar rather than counted as zero. Only hard limits cap the score, with their reason shown: not profitable → 30; no trade for 30 days, a drawdown of 60% or more, or a quarter of positions liquidated → 50; under $500 made all-time, nothing left for a copier after its own costs, fewer than 10 closed positions, nothing open and no trade for 14 days, or a gain made mostly by one half of a hedge between two accounts or to more than a quarter by fills off the market price → 59, so an account found so is listed but not Copyable. Not every such hedge can be found, and nobody can see who is behind a wallet: a short record of a new one proves little, whatever its label. Copyable: 60 or more (and so none of these); Copy with care: 45 or more. "Could be luck" stands beside either label when the average result per position is less than two standard errors above zero (a t under 2, over every closed position): chance alone can give that, and among hundreds of accounts some pass even 2 by chance. Profit, return and the limit for an account not profitable read the all-time PnL and ROI shown beside the score; drawdown and the profitable weeks read the same figures of the exchange. The PnL and ROI columns can show 7 or 30 days instead; the score always reads all-time figures.'],
    ['Copier keeps (Copy trading)', 'The share of the leader\'s average result per position (each counted once, after their trading and position fees and with funding; from 10 positions on the lower of two averages, the plain one and the one with the most extreme 5% on each side, at least one position, cut back, so that neither a jackpot nor a blow-up out of sight carries it) left after a copier\'s own costs, in and out: the taker fees it pays beyond the leader\'s, slippage for a $2,000 position (or the leader\'s median entry size when smaller; the median of the last 24 hours\' order books, so that one thin minute moves nothing), and the price move one minute after the leader\'s most recent fills (up to 400, on one-minute oracle candles; fills more than 5% from the oracle left out). A move in the copier\'s favour, or a leader who paid more in fees, counts as no cost rather than a gain, so it is never more than 100%. Where nothing would be left it says why: unrealized profit (most of the account\'s PnL is in its open positions, which it leaves out), too fast to copy (the minute\'s delay costs more than the leader makes a trade) or edge too thin (a copier\'s fees and slippage cost more); no edge when the leader\'s closed positions lose money on average; not measured where the fills or order books to measure it are missing. Green only where the result is clear of chance (a t of 2 or more).'],
    ['Behind the result (Copy simulator)', 'The most held at once: over the whole replay, the largest sum of what the copier had open at one moment, each position\'s quantity at the price of its last fill. The average is over time, from the first position to now, or to the last close when nothing is open. The margin is that most at the leverage you pick, or at a market\'s highest leverage where that is less; an account needs more than it, as losses come on top. It changes no result. The five best positions and the median one show whether the net rests on a few. If the list has called the leader Copyable, that day is marked in the chart and the net is split into positions opened before and after it: only the ones after it test the label, since it was given on the ones before. The simulator\'s share of the leader\'s net counts positions by size since the start date; Copier keeps in the list counts every closed position once.'],
    ['Does the label work? (Copy trading)', 'The order of the list has not been shown to predict results. Tested on the site\'s own snapshots, the score of 24 Oct 2026 and what each account made on its money by 11 Nov went together with a rank correlation of 0.05 (95% range −0.16 to 0.25, 93 accounts that traded on), the score of 11 Nov and the results by 28 Dec with 0.15 (−0.04 to 0.33, 110 accounts). What did tell something: accounts losing so far were later in profit less often than the others (21% against 44% from 11 Nov on), and leaders quiet for two weeks with nothing open seldom traded again. Over the list stands what this page would have said 30 days ago: the label by today\'s formula from what was known by then (positions closed, balances and PnL up to that day, 00:00 UTC; the drawdown at the days\' ends where its lowest point came later), and what a copier has made since with every position those leaders opened, $2,000 each, after what copying costs today, the ones still open at the market price. The same for each leader in its breakdown. Accounts whose list of positions is cut off at 5,000, or whose copying costs could not be measured, are left out of it.'],
    ['Funding', 'Shown with the trader\'s sign: positive = received, negative = paid. Meridian charges funding every hour but moves it into the balance only when the position is increased, reduced or closed; until then it is the position\'s unsettled funding, which equity (Meridian\'s Trade Equity) and the site\'s net unrealized PnL count and Meridian\'s Unrealized P&L and PnL do not. The open positions tables show each position\'s funding since it opened, as Meridian\'s app does: what settled at its fills plus what is still unsettled (a cell\'s tooltip gives the split). PnL, as Meridian\'s app has it, counts funding when it settles; the Funding figures count it when it is charged; a figure labelled "settled" counts it when it reaches the balance, and the Tax center lists it when it settles, per position and settlement (the hourly charges between two fills of a position settle as one amount), received and paid kept apart, and beside that inside each disposal\'s result (both readings side by side, neither marked as the one that applies). The archive\'s realizedFunding already uses the trader\'s sign; the position endpoints (fundingUsd, fundingAccruedUsd) and the archive\'s funding history report the opposite, and the site flips them.'],
    ['Fees', 'Trading fees paid, plus the position fees of mPerps and the fees of withdrawals where an account paid them (the account page shows the split). All of them are in the PnL, the position fees once they are settled. The Tax center lists the fees of withdrawals apart: its Fees and its Net result are without them. Negative fees mean fees received: the exchange\'s own fee collector looks like that.'],
    ['Liquidation price', 'An estimate from the app\'s pool maths: maintenance margin = notional × (the market\'s maintenance margin in Meridian\'s product data, 0.5% on BTC + taker fee), solved per position with the equity left after the other positions\' maintenance margin, the other positions held at their marks. "none" when even a fall to zero would not liquidate a long; a liquidation more than 500% from the mark is tagged ">500%".'],
    ['Meridian OI (Predict)', 'Collateral still in escrow on Meridian for a question: bettor stakes plus the market makers\' matching collateral of every prediction on it that has not been claimed yet (open, or decided and unclaimed); a combo counts in full on each of its questions.'],
    ['Sponsored stakes (Predict)', 'On some bets a sponsor pays part of the stake, or all of it, and the payout still goes to the bettor. A bettor\'s PnL and ROI count its own part of the stake only, as the exchange\'s account history does; the odds, the multiplier, the volume and the market maker\'s result go by the whole stake.'],
    ['Vig (Predict)', 'Locked odds (stake ÷ pool) minus the mirrored market\'s price at the moment the bet was placed, Polymarket\'s or, for a question mirrored from Kalshi, Kalshi\'s, from that market\'s own price history (last sample at or before the bet; combos multiply the legs, and combos with legs on the same match or asset are shown separately because that product ignores correlation). Positive = the bettor paid above the fair price; that margin is the market maker\'s quoted edge.'],
    ['Realized edge (Predict)', 'On decided bets (claimed or not): average locked odds (the win probability bettors paid for) versus the share they actually won, with a 95% interval that allows for bets on the same question winning or losing together, and bettor ROI = each bet\'s result (payout − stake, or the stake lost) ÷ stake, whoever paid the stake, as if held to the verdict, before secondary-market trades. Outcomes include correlation and bettor skill, so this is the maker\'s realized take; a gap inside the interval could be luck.'],
  ];
  const defList = (items) => h('div.kv', items.flatMap(([k, v]) => [h('div.k', k), h('div.def', v)]));
  /** The labels and column headers of the page itself, with the explanations a mouse finds by resting on them: for the
   *  keyboard, a screen reader and a phone (js/tips.js) */
  const pageDefs = () => {
    const g = MD.tips ? MD.tips.onPage(U.$('#main')) : [];
    return !g.length ? null : [h('h3', 'On this page'), h('p.muted.small', 'Tap a label or a figure to read this beside it, hold it where a tap opens something, or rest on it with a mouse.'),
      g.map((x) => [x.head ? h('h4.defs-of', x.head) : null, defList(x.items)]), h('h3.defs-all', 'On the whole site')];
  };
  MD.openDefinitions = () => MD.ui.modal({ title: 'How the numbers are calculated', body: h('div', pageDefs(), defList(MD.DEFINITIONS), h('p.muted.small', { style: { margin: '14px 0 0' } }, 'MeridianDataHub is an independent site, not affiliated with Meridian. Perps figures are computed from Meridian\'s public API, archive and oracle price candles. Predict figures come from Meridian Predict\'s API, plus Polymarket\'s prices and resolutions and reads from Polygon and Robinhood Chain where a page or definition says so; values taken from a snapshot before Polymarket answers are marked as estimates. Some figures are the site\'s own calculations rather than values the exchange reports, and their definitions or tooltips say so: liquidation prices, the PnL a take-profit or stop-loss would book at its level (before fees), copyability\'s slippage and what a copier keeps, the copy simulator\'s and paper copy\'s fills, and the 24h volume (24h base volume at today\'s price). The Tax center adds its own (see its entry above): report-currency amounts at official daily rates of each amount\'s local date (NBP table A for PLN, the last business day before; the Bank of Canada for CAD; the ECB\'s euro reference rates crossed through the euro for every other currency, and for PLN and CAD on request), published with the site at each deploy (frankfurter.dev for the ECB\'s when a file is missing), each converted amount in the exports with its rate and the rate\'s date; its disposals, replayed from each position\'s fills at average entry (the exchange\'s own method: it reproduces the realized PnL of every fill); its funding settlements, each hourly charge on the position\'s next fill; and its mPerp position fees, which the exchange records only as a balance change, attributed to the fills of their pool in the hour they settled in (by notional when two positions were filled in that hour). Amounts are USD-equivalent (USDe-settled) unless another report currency is chosen in the Tax center. Times are shown in your local time zone unless marked UTC; the Tax center uses the time zone chosen on it for its periods, months, quarters, dates and times (its daily ledger keeps the exchange\'s UTC days), and the per-day charts and the share cards use UTC days.')) });
  const DEFS_LABEL = 'What the figures mean';   // the way to it on every page: the top bar, on a phone the More menu
  MD.defsLink = () => h('a.defs.small', { href: '#', onclick: (e) => { e.preventDefault(); MD.openDefinitions(); } }, U.icon('help'), 'How are these calculated?');

  MD.router.pages.notfound = { async mount(root) {
    MD.setTopbar('Page not found'); document.title = 'Page not found · MeridianDataHub (unofficial)';
    const go = (href, icon, label) => h('a.btn.sm', { href }, U.icon(icon), label);
    U.replace(root, h('div.page', h('div.card', h('div.empty', h('div', { style: { fontSize: '15px', color: 'var(--text-1)', marginBottom: '6px' } }, 'There is no page at this address.'), h('div', { style: { marginBottom: '14px' } }, 'The link may be mistyped or from an older version of the site.'),
      h('div.row.wrap', { style: { justifyContent: 'center', gap: '6px' } }, go('#/', 'home', 'Home'), go('#/dashboard', 'grid', 'Dashboard'), go('#/leaderboard', 'trophy', 'Leaderboard'), go('#/copytrade', 'users', 'Copy trading'), go('#/predict', 'target', 'Predict'))))));
  } };

  // Account / Tax center reopen the last viewed account; before any has been viewed in this browser they open the
  // pages' own "pick an account" screens (a bare "#/" made the buttons look dead on a fresh domain).
  // (never a wallet the site leaves out: the rail's Account and Tax links are built from it)
  /** The account the rail's Account and Tax links reopen (never a left-out wallet's). */
  MD.rememberAccount = (address, sub) => {
    if (!U.isAddress(address) || U.isExcluded(address)) return;
    U.storage.set('md.lastAccount', { address: String(address).toLowerCase(), sub: sub || undefined });
    const a = U.$('#rail a.nav[data-name="account"]'); if (a) a.href = U.href(lastAccountHref());
    const t = U.$('#rail a.nav[data-name="tax"]'); if (t) t.href = U.href(lastAccountHref().replace('#/account', '#/tax'));
  };
  function lastAccountHref() { const last = U.storage.get('md.lastAccount', null); return last && !U.isExcluded(last.address) ? U.accountUrl(last.address, last.sub) : '#/account'; }

  // ---- sidebar (expanded with labels by default on desktop; collapsible to icons, remembered) ----
  const RAIL_KEY = 'md.rail.collapsed';
  const railCollapsed = () => { const v = U.storage.get(RAIL_KEY, null); return v === null ? window.innerWidth < 1024 : !!v; };
  function applyRail(collapsed) {
    const app = U.$('.app'); if (!app) return;
    app.classList.toggle('rail-collapsed', collapsed);
    const t = U.$('#rail .toggle');
    // exactly one label is ever visible: the inline text while expanded, the hover tooltip while collapsed
    const label = collapsed ? 'Expand sidebar' : 'Collapse sidebar';
    if (t) { U.replace(t, U.icon(collapsed ? 'panelOpen' : 'panelClose'), h('span.lbl', label), h('span.tip', label)); t.title = label; t.setAttribute('aria-label', label); }
  }
  // a phone's bottom bar holds the main pages and More (13 icons in a row scrolled sideways, Predict and Data status out
  // of sight): these sit behind More there. Of the Predict pages the Overview, Bettors and Questions stay in the bar, in
  // that order (user 10-31); the others are in More and in Predict's own tabs
  const PHONE_MORE = new Set(['account', 'favorites', 'tax', 'status']);
  const PHONE_PREDICT = new Set(['/predict', '/predict/bettors', '/predict/questions']);
  const inMore = (n) => PHONE_MORE.has(n.name) || (n.name === 'predict' && !PHONE_PREDICT.has(n.path));
  function openMore(btn) {
    const close = () => { menu.remove(); btn.setAttribute('aria-expanded', 'false'); for (const t of ['pointerdown', 'focusin']) document.removeEventListener(t, outside, true); document.removeEventListener('keydown', onKey, true); };
    const outside = (e) => { if (!menu.contains(e.target) && e.target !== btn && !btn.contains(e.target)) close(); };
    const onKey = (e) => { if (e.key === 'Escape') { close(); btn.focus(); } };
    const links = U.$$('#rail a.nav').filter((a) => a.classList.contains('ph-more')).map((a) => h('a.more-link', { href: a.getAttribute('href'), class: a.classList.contains('active') ? 'active' : null, 'aria-current': a.classList.contains('active') ? 'page' : null, onclick: () => close() }, a.querySelector('svg').cloneNode(true), h('span', a.dataset.label || '')));
    // the rail's outside links, in its order (Trade on Meridian, Meridian on X, @LookonMeridian, Docs): a phone's bar hides them
    const exts = U.$$('#rail a.nav.ext').map((a) => { const ic = a.querySelector('svg'), lbl = a.querySelector('.lbl');
      return h('a.more-link', { href: a.getAttribute('href'), target: '_blank', rel: 'noopener', class: Array.from(a.classList).filter((c) => c.startsWith('ic-')).join(' ') || null, onclick: () => close() }, ic ? ic.cloneNode(true) : null, h('span', lbl ? lbl.textContent : a.textContent)); });
    const defs = h('button.more-link', { type: 'button', onclick: () => { close(); btn.focus(); MD.openDefinitions(); } }, U.icon('help'), h('span', DEFS_LABEL));   // (More has the focus again when the dialog closes)
    const menu = h('nav.more-menu', { 'aria-label': 'More pages' }, links, defs, exts.length ? h('div.more-rule') : null, exts);
    document.body.appendChild(menu); btn.setAttribute('aria-expanded', 'true');
    // the focus arriving elsewhere (Tab past its last link, by way of the browser's own bar) closes it too: it stayed drawn
    // over the page
    for (const t of ['pointerdown', 'focusin']) document.addEventListener(t, outside, true); document.addEventListener('keydown', onKey, true);
    const first = menu.querySelector('a'); if (first) first.focus();
  }
  function renderRail() {
    const rail = U.$('#rail');
    // aria-label: the link's name when the rail shows icons only (collapsed), where the label text is hidden; a phone's bar
    // has a short name under each icon (`bar`: a word of the full one)
    const navLink = (n) => h('a.nav', { href: n.name === 'account' ? lastAccountHref() : n.name === 'tax' ? lastAccountHref().replace('#/account', '#/tax') : '#' + n.path, class: inMore(n) ? 'ph-more' : null, 'aria-label': n.aria || n.label, dataset: { name: n.name, path: n.path, prefix: n.prefix || '', label: n.label } },
      U.icon(n.icon), h('span.lbl', n.label, n.badge ? h('span.chip.accent', { style: { marginLeft: '8px' } }, n.badge) : null), h('span.tip', n.label), inMore(n) ? null : h('span.bar-lbl', n.bar || n.label));
    // color: the icon's colour (.ic-<color>), as the sections above have theirs
    const ext = (href, icon, label, color) => h('a.nav.ext', { href, target: '_blank', rel: 'noopener', class: color ? 'ic-' + color : null, 'aria-label': label + ' (opens in a new tab)' }, icon, h('span.lbl', label), h('span.ext-ico', U.icon('external')), h('span.tip', label));
    U.replace(rail,
      // the site's own mark, and under its name that it is unofficial (Google's Safe Browsing took the site, Meridian's logo
      // beside its name, for a Meridian lookalike on 2026-11-25)
      h('a.logo', { href: '#/', title: 'MeridianDataHub · unofficial, not affiliated with Meridian' }, h('img', { src: 'assets/favicon.svg', alt: '' }), h('span.brandtxt', h('span.word', 'Meridian', h('span', 'DataHub')), h('span.unofficial', 'Unofficial · not affiliated with Meridian'))),
      SECTIONS.map((s) => [s.rule ? h('div.rule') : h('div.sec', s.title), s.items.map(navLink), s.rule ? h('div.rule') : null]),
      h('span.spacer'),
      h('div.sec', 'Meridian'),
      ext(A.APP_URL, U.icon('activity'), 'Trade on Meridian', 'teal'),   // a plain icon: Meridian's symbol was here until 2026-11-26
      ext(X_URL, U.icon('x'), 'Meridian on X', 'cyan'),
      ext(ALERTS_X_URL, U.icon('radar'), '@LookonMeridian', 'orange'),
      ext('https://docs.meridian.xyz', U.icon('book'), 'Docs', 'blue'),
      navLink({ name: 'status', path: '/status', icon: 'pulse', label: 'Data status' }),   // last in the rail (user 10-16)
      h('button.nav.more-btn', { type: 'button', 'aria-label': 'More pages', 'aria-haspopup': 'true', 'aria-expanded': 'false', onclick: (e) => { const b = e.currentTarget; if (U.$('.more-menu')) { U.$('.more-menu').remove(); b.setAttribute('aria-expanded', 'false'); } else openMore(b); } }, U.icon('more'), h('span.bar-lbl', 'More')),
      h('button.toggle', { type: 'button', onclick: () => { const c = !U.$('.app').classList.contains('rail-collapsed'); U.storage.set(RAIL_KEY, c); applyRail(c); } }));
    applyRail(railCollapsed());
    // a phone's own text size makes the words of the bar larger than it has room for: they pushed More off the screen, and are cut
    // instead (css .tight). Told whenever a word or the bar (the phone turned) changes its size; on a wide screen there are none
    const fit = () => { rail.classList.remove('tight'); rail.classList.toggle('tight', rail.scrollWidth > rail.clientWidth + 1); };
    if (typeof ResizeObserver !== 'undefined') { const ro = new ResizeObserver(() => requestAnimationFrame(fit)); for (const x of [rail, ...U.$$('.bar-lbl', rail)]) ro.observe(x); }
    // collapsed rail: the hover label sits just right of the row it names (fixed, so the rail's overflow cannot clip it)
    if (!rail.__tips) { rail.__tips = true; rail.addEventListener('mouseover', (e) => { const row = e.target.closest('a.nav, .toggle'); const tip = row && row.querySelector('.tip'); if (!tip) return; const r = row.getBoundingClientRect(); tip.style.top = (r.top + r.height / 2) + 'px'; tip.style.left = (r.right + 10) + 'px'; }); }
  }

  // Meridian's maintenance notice: one element kept across pages (the router empties #main on every page change, which
  // took the notice with it before the check had answered), put back at the top of each page
  let banner = null;
  // a phone's bar has no room for the search field beside the page's name: the magnifier lays it over the bar (css .finding), until
  // the cross, Escape, a page change, the focus going on elsewhere (Shift+Tab reached what lies under it) or, with nothing in it, a
  // tap elsewhere puts it away
  const showFind = (on, back) => {
    const bar = U.$('.topbar'), open = U.$('#find-open'); if (!bar || !open) return;
    bar.classList.toggle('finding', on); open.setAttribute('aria-expanded', String(on));
    if (on) U.$('#mini-search input').focus(); else if (back) open.focus();
  };
  function onRoute(route) {
    if (MD.tips) MD.tips.close();
    const mainEl = U.$('#main'); if (banner && mainEl && banner.parentNode !== mainEl) mainEl.insertBefore(banner, mainEl.firstChild);
    U.$$('#rail a.nav').forEach((a) => {
      const p = a.dataset.path;
      const on = p === route.path || (a.dataset.prefix && route.path.startsWith(a.dataset.prefix)) || (route.name !== 'predict' && p !== undefined && a.dataset.name === route.name);
      a.classList.toggle('active', !!on);
      if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    const more = U.$('.more-menu'); if (more) more.remove();   // a page change closes the phone's More menu
    const mb = U.$('#rail .more-btn'); if (mb) { mb.setAttribute('aria-expanded', 'false'); mb.classList.toggle('active', U.$$('#rail a.nav.ph-more.active').length > 0); }
    const own = (o, k) => (Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined);   // (#/constructor is no title)
    const title = own(PATH_TITLES, route.path) || own(TITLES, route.name);
    MD.setTopbar(route.name === 'home' ? h('span.title', title) : title || 'MeridianDataHub');   // (Home's h1 is in the page)
    for (const id of ['#mini-search', '#find-open']) { const e = U.$(id); if (e) e.style.display = route.name === 'home' ? 'none' : ''; }   // (Home has a search of its own)
    showFind(false);
    const main = U.$('#main'); if (main) { main.classList.toggle('home', route.name === 'home'); main.dataset.route = route.name; }
    if (route.name === 'account' && route.params.address) MD.rememberAccount(route.params.address, route.params.sub);
    // 45: a wallet's page names its wallet in the tab (every bettor's and account's read the same), a slip is a slip
    const who = U.isAddress(route.params.address) && !U.isExcluded(route.params.address) ? ' ' + U.shortAddr(route.params.address, 4) : '';
    const tabTitle = route.path.startsWith('/predict/p/') ? 'Predict · Slip' : title ? title + (route.name === 'account' || route.name === 'tax' || route.path === '/predict/bettor' ? who : '') : '';
    // every tab says the site is unofficial (Google's Safe Browsing took it for a Meridian lookalike on 2026-11-25)
    document.title = (tabTitle ? tabTitle + ' · ' : '') + 'MeridianDataHub (unofficial)';
  }

  // the exchange's clock (half the round trip allowed for): a device clock off by more than half a minute is corrected in
  // the ages, the stale marks and the windows asked of the exchange (U.now). Read again when it failed, and when the
  // device's clock has been set meanwhile (a laptop that woke, a late time sync), seen against the page's own running time:
  // the error measured before would be wrong by as much. An answer that took over ten seconds is not used: the laptop slept
  // meanwhile, or the clock was set, and half of the wait would count as the clock's error
  let clockAt = null, reading = false; const deviceRun = () => Date.now() - performance.now();
  function readClock() {
    const t0 = Date.now(); reading = true;
    const read = A.get(A.BASE + '/v1/time', { ttl: 0 }).then((r) => { const t = U.num(r && r.time), t1 = Date.now(); if (t > 0 && t1 >= t0 && t1 - t0 < 10000) { const skew = t - (t0 + t1) / 2; U.clockSkew = Math.abs(skew) > 30000 ? skew : 0; clockAt = deviceRun(); } }).catch(() => {}).then(() => { reading = false; });
    const within = (ms) => Promise.race([read, new Promise((r) => setTimeout(r, ms))]);
    U.clockReady = within(4000); U.clockSoon = within(1000);
  }
  MD.checkClock = () => { if (reading) return; if (clockAt == null || Math.abs(deviceRun() - clockAt) > 15000) readClock(); };
  function boot() {
    renderRail();
    readClock(); U.every(60000, MD.checkClock);
    const input = U.$('#mini-search input');
    const mini = U.$('#mini-search');
    const FIND = 'Search by market, wallet address or subaccount ID';
    input.setAttribute('aria-label', FIND); input.setAttribute('enterkeyhint', 'search');
    const open = h('button.btn.icon.ghost#find-open', { type: 'button', 'aria-label': FIND, 'aria-expanded': 'false', 'aria-controls': 'mini-search', onclick: () => showFind(true) }, U.icon('search'));
    mini.parentNode.insertBefore(open, mini); mini.appendChild(h('button.btn.icon.ghost#find-close', { type: 'button', 'aria-label': 'Close the search', onclick: () => showFind(false, true) }, U.icon('x')));
    const finding = () => open.getAttribute('aria-expanded') === 'true';
    mini.addEventListener('keydown', (e) => { if (e.key === 'Escape' && finding()) showFind(false, true); });
    document.addEventListener('pointerdown', (e) => { if (finding() && !input.value && !mini.contains(e.target)) showFind(false); });
    document.addEventListener('focusin', (e) => { if (finding() && !mini.contains(e.target)) showFind(false); });
    mini.parentNode.insertBefore(h('button.btn.sm.icon.ghost#page-defs', { type: 'button', title: DEFS_LABEL, 'aria-label': DEFS_LABEL, onclick: () => MD.openDefinitions() }, U.icon('help')), mini);
    const skip = U.$('#skip-link'); if (skip) skip.addEventListener('click', () => MD.router.focusPage());
    const touch = window.matchMedia ? window.matchMedia('(max-width: 720px), (hover: none)') : null;
    const setPlaceholder = () => { input.placeholder = touch && touch.matches ? 'Market or address' : 'Market or address…  ( / )'; };
    setPlaceholder(); if (touch) touch.addEventListener('change', setPlaceholder);
    mini.addEventListener('submit', async (e) => {
      e.preventDefault(); if (mini.classList.contains('busy')) return;
      mini.classList.add('busy'); mini.setAttribute('aria-busy', 'true'); input.readOnly = true;
      let r; try { r = await MD.search(input.value); } finally { mini.classList.remove('busy'); mini.removeAttribute('aria-busy'); input.readOnly = false; }
      if (r.error) U.toast(r.error, Math.max(3000, r.error.length * 55)); else { input.value = ''; showFind(false); }
    });
    // "/" focuses the search box (desktop shortcut)
    document.addEventListener('keydown', (e) => {
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target; if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      const mini = U.$('#mini-search'); const target = mini && mini.style.display !== 'none' ? input : U.$('.hero form input');
      if (target === input && getComputedStyle(mini).display === 'none') showFind(true);
      if (target) { e.preventDefault(); target.focus(); target.select(); }
    });
    banner = U.$('#banner');
    MD.router.start(U.$('#main'), onRoute);
    // leader alerts follow their accounts on every page, from whichever tab of this browser owns the job
    if (MD.alerts && MD.alerts.state().leaders.length) MD.alerts.start();
    // read at start and every five minutes, so a maintenance that starts or ends while the site is open shows or goes
    const maint = () => A.maintenance().then((m) => { if (!banner || !m || typeof m.isEnabled !== 'boolean') return; if (m.isEnabled) U.replace(banner, h('div.notice', { role: 'status' }, 'Meridian is currently in maintenance mode; data may be stale.')); else U.clear(banner); }).catch(() => {});
    maint(); setInterval(maint, 5 * 60000);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
