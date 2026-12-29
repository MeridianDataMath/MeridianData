/* MeridianDataHub — Predict section: overview, bettors, questions, market makers, vig & edge, bettor page */
(function () {
  const MD = window.MD; const U = MD.util; const UI = MD.ui; const C = MD.charts; const h = U.h; const P = MD.predict;
  const isAbort = (e) => e && e.name === 'AbortError';
  const PAGE = 25;

  // ---------- formatting ----------
  const pct = (x, dp = 1) => (x == null || !Number.isFinite(x) ? '—' : U.fmtPct(x * 100, { dp }));
  // locked odds below 1 never read 100% (as the resolution tracker's prices), and neither does a slip's chance before
  // every leg has resolved
  const oddsPct = (o, dp = 1) => (o == null || !Number.isFinite(o) ? '—' : o > 0.99 && o < 1 ? (Math.floor(o * 1000 + 1e-6) / 10).toFixed(1) + '%' : pct(o, o < 0.1 ? 1 : dp));
  const pp = (x, dp = 1) => (x == null || !Number.isFinite(x) ? '—' : (x > 0 ? '+' : '') + (x * 100).toFixed(dp) + ' pp');
  // a near-certain slip keeps the digits that show it pays more than its stake (1.000076 reads 1.0001×, not 1.00×)
  const mult = (m) => (m == null || !Number.isFinite(m) ? '—' : U.fmtNum(m, m < 1.01 ? 4 : m >= 100 ? 0 : 2) + '×');
  // money on the Predict pages: whole dollars from $100 up (cents on a five-figure total are noise), cents only on small stakes
  const usd = (x, o) => U.fmtUsd(x, Math.abs(U.num(x)) >= 100 && !(o && o.dp != null) ? Object.assign({ dp: 0 }, o) : o);
  // one slip's stake, payout and result keep their cents, as Meridian's own slip shows them ($150.41 paying $151.97, not
  // $150 paying $152, which also hid what it pays over the stake)
  const cents = (x, o) => usd(x, Object.assign({ dp: 2 }, o));
  // win rates to two decimals, as Meridian's app shows them (24.01 %)
  const winPct = (x) => (x == null || !Number.isFinite(x) ? '—' : U.fmtPct(x, { dp: 2 }));
  // Records and win rates are Meridian's app's (its Positions Won / Lost and Win Rate, P.appRecord): a prediction counts
  // at its verdict, claimed or not, unless the wallet had sold its tokens before. The site's own count, every decided
  // prediction, sold or not, goes in the title. app false: a snapshot from before its rows kept the app's counts, whose
  // figure is the site's count.
  const recTitle = (app, vWon, vLost) => (app
    ? `As Meridian's app counts them (Positions Won / Lost, Win Rate): a prediction counts once its verdict is in, claimed or not, unless its tokens were sold before. Site's figure, every decided prediction, sold or not: ${U.fmtNum(vWon, 0)}W / ${U.fmtNum(vLost, 0)}L, ${winPct(vWon + vLost ? (vWon / (vWon + vLost)) * 100 : null)}`
    : 'Every decided prediction at its verdict, sold before it or not (this snapshot predates the app\'s counts, which leave out a prediction whose tokens were sold before)');
  /** A row's win rate as the app counts it (P.rowRecord: a bettor's or a maker's row, from its own side), the site's count in its title. */
  const winCell = (r) => { const rec = P.rowRecord(r); return h(rec.winRate == null ? 'span.dim' : 'span', { title: recTitle(rec.app, r.won || 0, r.lost || 0) }, winPct(rec.winRate)); };
  const WIN_COL_TITLE = 'Won ÷ (won + lost) as Meridian\'s app counts them (its Win Rate): each prediction once its verdict is in, claimed or not, unless its tokens were sold before. A figure\'s tooltip has the site\'s own count, every decided prediction, sold or not';
  // a breakdown by category or legs has no counterpart in the app: it counts every decided prediction at its verdict
  const BREAKDOWN_WIN_TITLE = 'Won ÷ (won + lost) over the decided predictions in this row, claimed or not, each at its verdict. Meridian\'s app has no such breakdown; its Win Rate, which leaves out predictions whose tokens were sold before the verdict, is the one the win-rate tiles and the wallets\' rows show';
  // the launch (P.LAUNCH_SEC) as its UTC day: what the snapshot starts from
  const LAUNCH_DAY = new Date(P.LAUNCH_SEC * 1000).toISOString().slice(0, 10);
  const pnlEl = (x) => h('span', { class: 'num ' + U.pnlClass(x) }, usd(x, { sign: true }));
  // What a sponsor paid of a stake is not the bettor's money: its PnL and ROI count its own part (P.ownStake). Said where
  // there is any, and nowhere else (a snapshot from before it was read says nothing either way).
  const sponsored = (v) => v > 0.005;
  /** 'a sponsor paid $50.00 of it', for one prediction's stake; '' where nobody did */
  const stakeNote = (n) => (!sponsored(n.sponsored) ? '' : P.ownStake(n) < 0.005 ? 'a sponsor paid all of it' : `a sponsor paid ${cents(n.sponsored)} of it`);
  const stakeEl = (n) => (stakeNote(n) ? h('span', { title: U.capitalize(stakeNote(n)) }, usd(n.stake)) : usd(n.stake));
  /** The same for a wallet's figures: r.sponsored, what sponsors paid of the stakes its PnL and ROI are about */
  const sponsorTitle = (r) => (sponsored(r.sponsored) ? `A sponsor paid ${usd(r.sponsored)} of this bettor's stakes: PnL and ROI count its own money only` : null);
  /** A bettor's PnL and ROI cells: the note in their tooltip; no ROI where a sponsor paid every stake */
  const ownPnlEl = (r) => (sponsored(r.sponsored) ? h('span', { title: sponsorTitle(r) }, pnlEl(r.pnl)) : pnlEl(r.pnl));
  const ownRoiEl = (r) => (sponsored(r.sponsored) ? h('span', { title: r.roi == null ? `A sponsor paid all of this bettor's stakes (${usd(r.sponsored)}), so there is no return on its own money` : sponsorTitle(r) }, UI.pct(r.roi, { dp: 0 })) : UI.pct(r.roi, { dp: 0 }));
  // The Bettors board's ROI: where a sponsor paid of the stakes, the return on the bettor's own few dollars says nothing about
  // its bets (+3,379% on $4, by bets that lost half of what was staked), so the cell has what it would be had nobody paid a
  // part (fullRoi, once a snapshot has it), its token sales counted as in every other row
  const inFull = (r) => sponsored(r.sponsored) && r.fullRoi != null;
  const boardRoi = (r) => (inFull(r) ? r.fullRoi : r.roi);
  const boardRoiEl = (r) => (inFull(r) ? h('span', { title: `On its full stakes, as if nobody had paid a part of them. A sponsor paid ${r.roi == null ? `all of them (${usd(r.sponsored)}), so there is no return on its own money` : `${usd(r.sponsored)} of them; on its own money, as Net PnL counts it: ${U.fmtPct(r.roi, { sign: true, dp: 0 })}`}` }, UI.pct(r.fullRoi, { dp: 0 })) : ownRoiEl(r));
  const many = (n, one) => U.fmtNum(n, 0) + ' ' + one + (n === 1 ? '' : 's');
  const bettorUrl = (a) => '#/predict/bettor?address=' + encodeURIComponent(a);
  const bettorLink = (a, n) => h('a.addr', { href: bettorUrl(a), title: a, onclick: (e) => e.stopPropagation() }, U.shortAddr(a, n || 4));
  const sideChip = (yes) => (yes == null ? h('span.dim', '—') : UI.chip(yes ? 'YES' : 'NO'));
  /** A text with a search's words marked (P.hitRanges: case and accents ignored) */
  const marked = (s, words) => {
    const r = P.hitRanges(s, words); if (!r.length) return s;
    const out = []; let at = 0;
    for (const [a, b] of r) { if (a > at) out.push(s.slice(at, a)); out.push(h('mark.hit', s.slice(a, b))); at = b; }
    if (at < s.length) out.push(s.slice(at));
    return out;
  };
  // a wallet's Prediction history search, kept while the site stays open (back to the tab, the same words)
  const histQueries = new Map();
  /** A prediction's result from one side (the bettor's unless asMaker). "Unclaimed" is shown only where that side has
   *  something to collect (its win, or a void's refund): a loss is simply lost, whether or not the winner has claimed. */
  const resultChip = (n, asMaker, held = 1, claims = true) => { const r = P.resultFor(n, asMaker, held, claims); return h('span.chip', { class: r.tone, title: r.title || '' }, r.label); };
  /** Why the snapshot's figures leave out bets that are marked so (n.privateTaker, P.publicTakers) */
  const privateWhy = (it) => `Only a private wallet took ${it}: one that takes bets from fewer than ${P.MAKER_BETTORS} bettors. Two wallets of one person can bet against each other at any odds, for nothing.`;
  const vigTone = (v) => (v > 0.02 ? 'neg' : v < -0.02 ? 'pos' : '');
  const vigCell = (v, n) => (v == null ? h('span.dim', { title: n.unpriced ? 'The next snapshot brings the source market\'s price at the moment of this bet (published every 30 minutes)' : 'The source market\'s price at the moment of this bet is not known for every leg' }, '—') : h('span', { class: vigTone(v) }, pp(v), n.sameEvent ? h('span.dim.xs', { title: 'Legs on the same match or asset: fair assumes independence, so this includes correlation pricing' }, ' corr.') : null));
  // An average vig rests on the predictions with a price at the bet for every leg: agg.vig.coverage counts them for the
  // averages over everyone, vigN in a bettor's or a maker's row. Where they are fewer than half (of the last 30 days'
  // predictions, or of the row's own) the average is mostly about other bets than those a reader has in mind: it is
  // grey then, never a signal colour. (The combos with legs on one match, which no average over everyone counts, are no
  // gap: d30.sameEvent of the 30 days' predictions, where the snapshot counts them.) A snapshot from before the builder
  // wrote the period and the 30 days says the count alone, and no average over everyone is coloured on it.
  const enough = (part, all) => (part == null || !(all > 0) ? null : part * 2 >= all);
  const vigNow = (cov) => (cov && cov.d30 ? enough(cov.d30.clean, cov.d30.total - (cov.d30.sameEvent || 0)) : null);
  const avgVigEl = (v, ok, title) => (v == null ? h('span.dim', '—') : h('span', { class: ok === false ? 'muted' : '', title: title || null }, pp(v)));   // (a price, not a gain or a loss: what the bettor pays is the maker's income)
  // the source market's price: Polymarket's, and Kalshi's for the questions mirrored from there once the builder reads
  // those too (coverage.kalshi: how many of the predictions counted have such a leg)
  const srcPrice = (cov) => (cov && cov.kalshi != null ? 'the source market\'s price' : 'Polymarket\'s price');
  const srcNote = (cov) => (cov && cov.kalshi != null ? ' (Polymarket\'s, or Kalshi\'s for a question mirrored from there)' : '');
  const dayUTC = (t) => U.fmtDayUTC(t).replace(' (UTC day)', '');
  const daySpan = (a, b) => { const x = dayUTC(a), y = dayUTC(b); return x === y ? y : (x.slice(-4) === y.slice(-4) ? x.slice(0, -6) : x) + ' to ' + y; };   // "Jun 25 to Dec 23, 2026"
  /** What the averages over everyone rest on, for a tile's second line: how many predictions, from which days, and the
   *  last 30 days: their own average, or their count where it is what makes the tile grey. The tooltip (vigTitle) says
   *  the rest. */
  const vigLine = (cov, n, money) => [`${U.fmtNum(n, 0)} of ${U.fmtNum(cov.total, 0)} predictions`, cov.from && cov.to ? daySpan(cov.from, cov.to) : null, vigNow(cov) === false ? `${U.fmtNum(cov.d30.clean, 0)} of ${U.fmtNum(cov.d30.total, 0)} in the last 30 days` : !money && cov.d30 && cov.d30.avg != null ? 'last 30 days ' + pp(cov.d30.avg) : null].filter(Boolean).join(' · ');
  const vigTitle = (cov, g) => (g ? `What the odds took of every dollar staked: locked odds minus ${srcPrice(cov)} at the moment of the bet${srcNote(cov)}, divided by the locked odds, over the predictions that have that price for every leg. In percentage points: ${pp(g.avg)} on average, median ${pp(g.median)}.${g.costLo == null ? '' : ` ${U.capitalize(costSpan(g))}, measured between bettors.`}`
    : `Locked odds minus ${srcPrice(cov)} at the moment of the bet${srcNote(cov)}, averaged over the predictions that have that price for every leg.`) + ' Combos with legs on the same match or asset are left out.'
    + (cov && cov.kalshi ? ` ${U.fmtNum(cov.kalshi, 0)} of the predictions counted have a leg priced on Kalshi.` : '')
    + (cov && cov.d30 ? ` Of the ${U.fmtNum(cov.d30.total, 0)} predictions placed in the 30 days before the snapshot, ${U.fmtNum(cov.d30.clean, 0)} are counted` + (cov.d30.sameEvent ? ` and ${U.fmtNum(cov.d30.sameEvent, 0)} are such combos` : '') + (vigNow(cov) === false ? ': too few, so the average is mostly about older bets and is shown in grey.' : cov.d30.avg != null ? `; the average of those counted is ${pp(cov.d30.avg)}.` : '.') : '');
  const vigStat = (label, v, cov, sub) => UI.stat(label, v == null ? '—' : h('span', { title: vigTitle(cov) }, pp(v)), sub ? h('span', { title: vigTitle(cov) }, sub) : null, vigNow(cov) === false ? 'muted' : '');
  // The price of a bet is the share of its stake that its odds took (a group of agg.vig: cost, with its 95% range costLo to
  // costHi): in points a long shot looks like the cheapest bet and is the dearest (2 points are 20% of the stake at 10%
  // odds, 4% at 50%). The points stay in the tooltips and the tables. A snapshot from before 29 December 2026 has nothing
  // else: the pages then show those, under their name
  const costSpan = (g) => (g.costLo == null ? null : `95% range ${pct(g.costLo)} to ${pct(g.costHi)}`);
  /** It as a tile: g, the same group in the last 30 days (said where enough bettors are behind it for a range of its own,
   *  and never where the tile is grey for want of them); span: with its 95% range; and what else its second line says. */
  const priceStat = (label, g, cov, d30, span, ...said) => { const old = vigNow(cov) === false, tip = (x) => h('span', { title: vigTitle(cov, g) }, x);
    if (g.cost == null) return UI.stat(label, '—', 'no such bets with a price yet');
    return UI.stat(label, tip(pct(g.cost)), tip(['of the stake', span ? costSpan(g) : null, !old && d30 && d30.costLo != null ? 'last 30 days ' + pct(d30.cost) : null, ...said].filter(Boolean).join(' · ')), old ? 'muted' : ''); };
  /** A bettor's or a maker's own average: vigN of its n predictions, the last of them placed at vigTo (an older snapshot
   *  has no vigTo, one from before October no vigN) */
  const rowVigEl = (r, cov) => { const ok = enough(r.vigN, r.n); return avgVigEl(r.avgVig, ok, r.vigN == null ? null : `Average of ${U.fmtNum(r.vigN, 0)} of ${U.fmtNum(r.n, 0)} predictions` + (r.vigTo ? `, the last of them placed on ${dayUTC(r.vigTo)}` : '') + `: those with ${srcPrice(cov)} at bet time for every leg, combos with legs on the same match or asset left out` + (ok === false ? '. Fewer than half of them, so it is shown in grey' : '')); };
  // (a question still open is never as good as decided: a chance of 0.3 % read "0%", as one without any does)
  const chanceTxt = (v) => (v > 0 && v < 0.005 ? '<1%' : v < 1 && v >= 0.995 ? '>99%' : pct(v, 0));
  const probBar = (p, label) => { const v = p == null ? null : U.clamp(Number(p), 0, 1); return h('div.prob', { title: v == null ? '' : (label || 'YES: ') + pct(v, v > 0 && v < 1 && Math.abs(v - 0.5) > 0.4995 ? 2 : 1) }, h('i', { style: { width: (v == null ? 0 : v * 100) + '%' } }), h('span', v == null ? '—' : chanceTxt(v))); };
  // a question's source market is a link the API hands over: only a web address becomes a button
  const webUrl = (u) => (typeof u === 'string' && /^https?:\/\//i.test(u) ? u : null);
  const onHost = (u, host) => { try { const at = new URL(u).hostname; return at === host || at.endsWith('.' + host); } catch (_) { return false; } };   // by the host, not by a word anywhere in the address
  const srcBtn = (u) => h('a.btn.sm.ghost', { href: u, target: '_blank', rel: 'noopener', title: u }, U.icon('external'), onHost(u, 'polymarket.com') ? 'Polymarket' : 'Source');
  const sourceLink = (c) => { const m = webUrl(c.similarMarket && c.similarMarket.markets && c.similarMarket.markets[0]); return m ? srcBtn(m) : null; };
  /** The market-maker columns the Overview and the Market makers page share (written twice, they drifted apart). T: totals; a: the aggregate. */
  const makerCols = (T, a) => ({   // (share: of what all of them took, as their rows count it)
    share: { key: 's', label: 'Share of predictions', num: true, title: 'Predictions taken ÷ all predictions, by count (not by stake or collateral)', render: (r) => U.fmtPct((r.n / U.sum(a.makers, (m) => m.n)) * 100, { dp: 1 }) },
    committed: { key: 'c', label: 'Collateral committed', num: true, title: 'Sum of collateral put up against bettors', render: (r) => usd(r.wagered, { compact: true }) },
    open: { key: 'o', label: 'Open collateral', num: true, title: 'Maker collateral in predictions not decided yet, as Meridian\'s own account stats count it (deployed collateral). It includes predictions whose bettor-side tokens the maker has since bought back: holding both sides, or having merged them for the collateral, it gets stake + collateral whatever the result, so that part is not at risk.', render: (r) => usd(r.openWagered, { compact: true }) },
    pnl: { key: 'p', label: 'Maker PnL', num: true, title: 'Decided predictions, claimed or not: + the bettor\'s stake on wins, − own collateral on losses' + (a.secondary ? ', plus secondary-market trades' : ''), render: (r) => pnlEl(r.pnl) },
    winRate: { key: 'wr', label: 'Maker win rate', num: true, title: WIN_COL_TITLE + ', from the maker\'s side', render: winCell },
    vig: { key: 'v', label: 'Avg vig quoted', num: true, title: `Locked odds minus ${srcPrice(a.vig.coverage)} at the moment of the bet (quoted, not what the maker realized), averaged over the singles and the combos with every leg on a different match that this maker took. Combos with legs on the same match or asset are left out: those legs are correlated, so the product of their prices is not a fair price (see Vig & edge). Grey: fewer than half of its predictions are in it; a figure's tooltip has the count`, render: (r) => rowVigEl(r, a.vig.coverage) },
    odds: { key: 'ao', label: 'Avg bettor odds', num: true, title: 'Average locked odds of the bettors it took: stake ÷ (stake + collateral)', render: (r) => pct(r.avgOdds, 0) },
    topCat: { key: 'cat', label: 'Top category', title: 'The category with the most predictions taken (a tie goes to the larger stake). Mixed: a combo with legs in more than one category.', render: (r) => r.topCat || '—' },
  });
  // counterparties Meridian's own docs name: its Contracts page lists 0x79cB…552D as the Predict Vault
  const CONTRACTS_URL = 'https://docs.meridian.xyz/protocol-reference/contracts';
  const MAKER_NAMES = { '0x79cb914f3f336426e89fab55a9488ab25770552d': 'Meridian Vault' };
  const makerName = (a) => (MAKER_NAMES[a] ? h('a.dim.xs', { href: CONTRACTS_URL, target: '_blank', rel: 'noopener', title: 'Meridian\'s Predict Vault contract, as Meridian\'s docs list it (Contracts)', onclick: (e) => e.stopPropagation() }, MAKER_NAMES[a]) : null);

  // ---------- snapshot: the newest of data/predict.json (Pages) and the "snapshots" branch (pushed from a PC),
  //            else a recent-window build in the browser ----------
  P.SNAPSHOT_URLS = ['data/predict.json'];
  P._snap = undefined; P._snapAt = 0; P._building = null;
  /** Read a JSON response chunk by chunk so the caller can show download progress. The server sends the snapshot
   *  compressed and chunked (no Content-Length), so the total is the size seen on the previous visit. */
  async function readJson(r, onBytes) {
    if (!r.body || !onBytes) return r.json();
    const reader = r.body.getReader(); const chunks = []; let got = 0;
    const total = Number(r.headers.get('content-length')) || U.storage.get('md.predict.snapBytes', 0) || 0;
    for (;;) { const { done, value } = await reader.read(); if (done) break; chunks.push(value); got += value.length; onBytes(got, total); }
    const buf = new Uint8Array(got); let o = 0; for (const c of chunks) { buf.set(c, o); o += c.length; }
    U.storage.set('md.predict.snapBytes', got);
    return JSON.parse(new TextDecoder().decode(buf));
  }
  let bytesListeners = [];
  P.loadSnapshot = async function ({ signal, onProgress, onBytes, force } = {}) {
    if (!force && P._snap && U.since(P._snapAt) < 60000) return P._snap;
    if (onBytes) bytesListeners.push(onBytes);
    if (P._loading) return P._loading;   // a page that starts the download while another is in flight shares it
    P._loading = (async () => {
    // no abort signal on the shared download: a page change must not kill the fetch the next page is waiting for
    const tell = (got, total) => bytesListeners.forEach((f) => f(got, total));
    let why = null;   // why no snapshot came: not published (the site's page in its place), or no connection / an error
    const found = await Promise.all(P.SNAPSHOT_URLS.map(async (u) => { try { const r = await fetch(u, { cache: 'no-cache' }); if (!r.ok) { why = why || (r.status === 404 ? 'not published' : 'HTTP ' + r.status); return null; } const j = await readJson(r, tell); return j && j.agg ? j : null; } catch (e) { why = why || (e && e.name === 'SyntaxError' ? 'not published' : 'no connection'); return null; } }));
    const best = found.filter(Boolean).sort((a, b) => b.builtAt - a.builtAt)[0];
    if (best && (!P._snap || best.builtAt >= P._snap.builtAt)) { P._snap = Object.assign(P.dropExcluded(best), { remote: true }); P._snapAt = Date.now(); return P._snap; }
    if (P._snap && P._snap.builtAt > U.now() - 15 * 60000) return P._snap;
    // building one in the browser needs the Predict API, which answers this domain only once it allows it (P.live): the
    // public site says the snapshot could not be read (and keeps an older one it has) instead of 28 refused requests
    if (!(await P.live())) {
      if (P._snap) return P._snap;
      throw new Error('The Predict snapshot could not be read (' + (why || 'no data') + '): live queries are not available from this domain, so there is nothing to show until it can be. Try again in a moment.');
    }
    if (!P._building) {
      P._building = (async () => {
        await U.clockSoon; const days = 14; const to = Math.floor(U.now() / 1000); const from = to - days * 86400;
        // not tied to the page that started it (as the download above): a page change must not leave the next page
        // waiting on a build that was aborted
        const raw = await P.predictionsWindowed({ fromSec: from, toSec: to, windows: 7, concurrency: 7, onProgress });
        const norms = raw.map(P.norm); P.markTokenClaims(norms);   // as the snapshot builder does
        const snap = { builtAt: U.now(), source: 'browser', windowDays: days, fromSec: from, agg: P.aggregate(norms), remote: false };
        P._snap = snap; P._snapAt = Date.now();
        return snap;
      })().finally(() => { P._building = null; });
    }
    return P._building;
    })().finally(() => { P._loading = null; bytesListeners = []; });
    return P._loading;
  };
  // the snapshot's age and reach under a page's title: the age keeps itself current (U.agoEl) and the stale mark appears
  // on time, for a page left open
  /** The snapshot's questions (questionsWithOi, matches, Hot lists, tags): a snapshot from a builder that writes them on
   *  their own (questionsFile) has them read and joined to it here, the first time a page needs them; an older one holds
   *  them already. A failed read leaves them out (the pages say so where they list them). */
  let questionsP = null;
  P.loadQuestions = async (snap) => {
    const s = snap || P._snap;
    if (s && s.questionsWithOi) R.kalshi(s.questionsWithOi, s.builtAt, s.matches);   // (an older snapshot held the questions itself)
    if (!s || s.questionsWithOi || !s.questionsFile) return s;
    if (!questionsP || questionsP.for !== s) {
      const p = (async () => { const r = await fetch(P.SNAPSHOT_BASES[0] + s.questionsFile, { cache: 'no-cache' }); if (!r.ok) throw new Error('The questions could not be read (HTTP ' + r.status + ')'); const j = await r.json(); return j; })();
      questionsP = Object.assign(p.then((j) => { for (const k of ['questionsWithOi', 'matches', 'hot', 'tags']) if (j[k] !== undefined) s[k] = j[k]; R.kalshi(j.questionsWithOi, j.builtAt || s.builtAt, j.matches); return s; }, (e) => { questionsP = null; throw e; }), { for: s });
    }
    return questionsP;
  };
  const snapNoteEl = (s) => (s.remote ? h('span', 'snapshot ', U.agoEl(s.builtAt), ' · all predictions since launch', UI.staleNote(s.builtAt)) : h('span', 'built in this browser ', U.agoEl(s.builtAt), ' · predictions placed in the last ' + s.windowDays + ' days only'));
  const offlineNote = 'live queries are not available from this domain (the Predict API does not accept browser requests from it), so this shows the published snapshot';
  const refusedNote = 'the Predict API could not give this wallet\'s history just now, so this shows the published snapshot';
  const loadingCard = (progress) => h('div.card', h('div.empty', h('span.loading', h('span.spinner'), progress)));
  async function withSnapshot(body, ctx, render) {
    const prog = h('span', 'Loading Predict data…');
    const meter = h('div.meter', h('i'));
    U.replace(body, h('div.card', h('div.empty', h('div.stack', { style: { alignItems: 'center', gap: '10px' } }, h('span.loading', h('span.spinner'), prog), meter))));
    UI.progress.start();
    let snap;
    try {
      snap = await P.loadSnapshot({ signal: ctx.signal,
        onBytes: (got, total) => { const f = total ? Math.min(1, got / total) : 0; if (total) { UI.progress.set(0.1 + 0.75 * f); meter.firstChild.style.width = (f * 100).toFixed(0) + '%'; } prog.textContent = 'Downloading snapshot… ' + (total ? Math.round(f * 100) + '%' : U.fmtCompact(got / 1024, 0) + ' KB'); },
        onProgress: (n) => { prog.textContent = `Collecting recent predictions… ${n}`; } });
    } catch (e) { UI.progress.done(); if (isAbort(e)) return; U.replace(body, UI.error(e, () => MD.router.reload())); return; }
    if (ctx.signal.aborted) { UI.progress.done(); return; }
    if (P.res) P.res.relayFee = snap && snap.relayFee && snap.relayFee.pol > 0 ? snap.relayFee.pol : null;
    prog.textContent = 'Rendering…'; UI.progress.set(0.9);
    try { await render(snap); } catch (e) { if (!isAbort(e)) { console.error(e); U.replace(body, UI.error(e, () => MD.router.reload())); } }
    UI.progress.done();
    if (snap && snap.remote && U.now() - snap.builtAt > UI.STALE_MS) {
      body.prepend(h('div.card', { style: { borderColor: 'var(--amber)', padding: '10px 14px' } }, h('div.row', { style: { gap: '8px', alignItems: 'baseline' } },
        UI.chip('stale snapshot', 'amber'), h('span.small', `This Predict snapshot was built ${U.fmtAgo(snap.builtAt)}. It is normally refreshed every 30 minutes, so the publishing job is probably down; figures below are as of ${U.fmtDateTime(snap.builtAt)}.`))));
    }
  }

  // ---------- section header (sub-nav across the Predict pages) ----------
  const SUB = [['/predict', 'Overview'], ['/predict/bettors', 'Bettors'], ['/predict/questions', 'Questions'], ['/predict/makers', 'Market makers'], ['/predict/vig', 'Vig & edge']];
  // links, not buttons: each is a page (open it in a new tab, copy its link), and the one shown is marked for screen readers
  /** A question's page on Meridian's app (its condition id), as the Hot list opens it */
  const questionAppUrl = (id) => P.appPageUrl('/' + encodeURIComponent(String(id || '')));
  const subnav = (path) => h('nav.tabs', { 'aria-label': 'Predict pages' }, SUB.map(([p, l]) => { const on = p === path || (p === '/predict/bettors' && path === '/predict/bettor'); return h('a', { href: '#' + p, class: on ? 'on' : '', 'aria-current': on ? 'page' : null }, l); }));

  MD.router.pages.predict = {
    async mount(root, route, ctx) {
      const path = route.path;
      const body = h('div.stack');
      U.replace(root, h('div.page', h('div.stack', subnav(path), body)));
      // #/predict/p/<predictionId>: a slip, on the same path as Meridian's own shared-prediction page
      const fn = path === '/predict/p' || path.startsWith('/predict/p/') ? mountSlip : { '/predict': mountOverview, '/predict/bettors': mountBettors, '/predict/questions': mountQuestions, '/predict/makers': mountMakers, '/predict/vig': mountVig, '/predict/bettor': mountBettorPage }[path];
      if (!fn) { U.replace(body, h('div.card', h('div.empty', 'Unknown Predict page. ', h('a', { href: '#/predict' }, 'Overview')))); return; }
      await fn(body, route, ctx);
    },
  };

  // a card folded behind its header until opened (UI.fold): the past competitions, a page's tables behind its charts
  const foldCard = (title, note, build) => UI.fold(title, note, build);

  // =====================================================================
  // Overview
  // =====================================================================
  const COMP_ROWS = 25;   // standings shown, as the app shows them (the snapshot keeps the first 25, and the first 25 settled)
  /** Meridian's competitions as of the snapshot (snap.competitions): contests over a set of markets with a prize for each
   *  of the first places, ranked by the best multiplier of a qualifying prediction, and its monthly leaderboard of July to
   *  September (`legacy`: its cycle; USD prizes plus a token `bonus`). The running ones, then the upcoming, in this card
   *  (a button for each when there are more); the ended ones, the latest first, in a card of their own that stays closed
   *  until opened (user 10-30: past standings only for whoever wants them). Under a button its conditions as the app
   *  words them, prizes and standings. A standing opens its prediction, as a row of the live tape or the big wins does
   *  (user 10-21). Null without any (an older snapshot). */
  function competitionsCard(snap, ctx) {
    // the entry's prediction from the snapshot (its slip file), in the dialog the tape and the big wins open
    const openStanding = async (s) => {
      if (!s.id) { U.toast('No prediction listed for this entry'); return; }
      let r = null;
      try { r = await findPrediction(s.id, ctx.signal); } catch (e) { if (isAbort(e)) return; }
      if (ctx.signal.aborted) return;
      if (r && r.n) openPrediction(r.n, ctx); else U.toast('This prediction is not in the snapshot yet');
    };
    const list = Array.isArray(snap.competitions) ? snap.competitions.slice() : [];
    if (!list.length) return null;
    const t0 = U.now();
    const stateOf = (c) => (c.start && c.start > t0 ? 'upcoming' : c.end && c.end <= t0 ? 'ended' : 'running');
    const ORDER = { running: 0, upcoming: 1 };
    const live = list.filter((c) => stateOf(c) !== 'ended').sort((a, b) => ORDER[stateOf(a)] - ORDER[stateOf(b)] || (a.end || 0) - (b.end || 0));
    const past = list.filter((c) => stateOf(c) === 'ended').sort((a, b) => (b.end || 0) - (a.end || 0));
    // one competition: its window, prizes, conditions and standings
    const details = (c) => {
      const st = stateOf(c), t = U.now();
      // the prize for a place: its amount in the competition's unit, plus the token bonus of the monthly leaderboard
      const bonus = c.bonus && Array.isArray(c.bonus.payouts) ? c.bonus : null;
      const prizeOf = (r) => { const a = r >= 1 && r <= c.payouts.length ? c.payouts[r - 1] : 0, b = bonus && r >= 1 && r <= bonus.payouts.length ? bonus.payouts[r - 1] : 0; return a || b ? [a ? U.fmtNum(a, 0) + ' ' + c.unit : null, b ? U.fmtNum(b, b % 1 ? 1 : 0) + ' ' + bonus.unit : null].filter(Boolean).join(' + ') : null; };
      const total = c.payouts.reduce((s, x) => s + x, 0), bonusTotal = bonus ? bonus.payouts.reduce((s, x) => s + x, 0) : 0;
      const places = Math.max(c.payouts.length, bonus ? bonus.payouts.length : 0);
      // the conditions as Meridian's app words them on the competition's page
      const legsRule = c.minLegs > 1 ? `${c.minLegs}+ legs` : 'Any prediction';
      const how = c.rankBy === 'PNL'
        ? ['Entered in-window, counts when settled', c.noEarlySales ? 'Early sales can\'t add to your score' : 'Early sales count at the sale price', 'Ranked by total PnL']
        : ['Entered & settled in-window', c.noEarlySales ? 'Held until settlement' : 'Early sales still count', 'Resolves as a win'];
      const rulesTitle = (c.rankBy === 'PNL' ? 'Ranked by the PnL of the qualifying predictions' : 'Ranked by the multiplier (payout ÷ stake) of each bettor\'s best qualifying prediction: placed and settled within the window, won')
        + (c.noEarlySales ? ', with none of its position tokens sold before its settlement' : '') + '. Each leg of a combo has to be an independent outcome: a combo whose legs imply one another counts as one prediction and Meridian takes it off the standings, as it may other attempts to game the contest';
      const mk = c.markets || {};
      // one naming no match, group or question counts them all (the app's "All markets"; the API lists no eligible ones)
      const named = mk.games || mk.groups || mk.questions;
      const markets = named ? [mk.games ? U.fmtNum(mk.games, 0) + ' matches' : null, mk.groups ? U.fmtNum(mk.groups, 0) + ' question groups' : null, mk.questions ? U.fmtNum(mk.questions, 0) + ' questions' : null].filter(Boolean).join(', ') : 'every question';
      const appLink = c.legacy != null ? P.appPageUrl('/leaderboard', 'cycle=' + c.legacy) : P.appPageUrl('/competitions/' + encodeURIComponent(c.slug));
      // pending (`pe`): a prediction not settled yet, which counts only if it wins. Meridian's app leaves them out of the
      // standings and the entries; a running competition lists them on request, as its "Show pending" does
      const all = c.standings || [], pendN = c.pending || all.filter((s) => s.pe).length;
      let showPending = false;
      const board = h('div');
      const renderBoard = () => {
        const rows = (showPending ? all : all.filter((s) => !s.pe)).slice(0, COMP_ROWS), shown = rows.filter((s) => !s.pe).length;
        U.replace(board, UI.table({ cols: [
          { key: 'r', label: '#', render: (s) => UI.rank(s.r) },
          { key: 'a', label: 'Bettor', render: (s) => h('span', bettorLink(s.a, 5), s.pe ? [' ', h('span.chip.amber', { title: 'Not settled yet: it counts only if it wins. Its multiplier and payout are what it pays if every leg wins' }, 'Pending')] : null) },
          { key: 'l', label: 'Legs', num: true, title: 'The legs of its best qualifying prediction', render: (s) => (s.l ? String(s.l) : h('span.dim', '—')) },
          { key: 's', label: 'Stake', num: true, render: (s) => usd(s.s) },
          { key: 'm', label: 'Multiplier', num: true, title: 'Payout ÷ stake of its best qualifying prediction', render: (s) => mult(s.m) },
          { key: 'p', label: 'Payout', num: true, title: 'What that prediction pays if it wins: its stake and the maker\'s collateral', render: (s) => usd(s.p) },
          { key: 'z', label: 'Prize', num: true, title: 'The prize for this place, as the standings stand', render: (s) => { const p = prizeOf(s.r); return p ? h(s.pe ? 'span.dim' : 'span.pos', p) : h('span.dim', '—'); } },
        ], rows, onRow: openStanding, empty: c.standingsUnread ? 'The standings could not be read for this snapshot; a later one brings them' : st === 'upcoming' ? 'Not started yet' : 'No qualifying prediction yet', phone: { lead: 'r', title: 'a', aside: 'z' } }),
          // standings the snapshot kept from an earlier read (its own read of them failed)
          c.asOf ? h('div.xs', { style: { padding: '6px 14px 0', color: 'var(--amber)' } }, 'Standings as read ', U.agoEl(c.asOf), ': the latest read failed') : null,
          c.entries > shown ? h('div.xs.dim', { style: { padding: '6px 14px' } }, `The first ${shown} of ${U.fmtNum(c.entries, 0)} entries`) : null);
      };
      renderBoard();
      return [h('div', { style: { padding: '10px 14px 6px' } },
        h('div.row.wrap', { style: { gap: '8px', alignItems: 'baseline' } }, h('b', c.title), UI.chip(st, st === 'running' ? 'green' : st === 'upcoming' ? 'blue' : ''),
          h('span.dim.small', (c.weeks ? c.weeks + '-week competition · ' : '') + U.fmtWhen(c.start) + ' → ' + U.fmtWhen(c.end) + (st === 'running' ? ' · ends in ' + U.fmtCountdown(c.end - t) : st === 'upcoming' ? ' · starts in ' + U.fmtCountdown(c.start - t) : '')),
          h('span.grow'), h('a.small.ext', { href: appLink, target: '_blank', rel: 'noopener', title: 'This competition on Meridian\'s app' }, U.icon('external'), 'Meridian\'s page')),
        h('div.small', { style: { marginTop: '4px' } }, `${U.fmtNum(total, 0)} ${c.unit}${bonus ? ` + ${U.fmtNum(bonusTotal, bonusTotal % 1 ? 1 : 0)} ${bonus.unit}` : ''} in prizes for the first ${places} places (${[1, 2, 3].filter((r) => r <= places).map(prizeOf).join(' / ')}${places > 3 ? ' / …' : ''})`),
        h('div.xs.dim', { style: { marginTop: '2px' }, title: rulesTitle }, 'Conditions · ' + [legsRule, `Stake ≥ ${U.fmtUsd(c.minStake, { dp: 0 })}`].concat(how).join(' · ')),
        h('div.xs.dim', { style: { marginTop: '2px' } }, 'Counts predictions on ' + markets + (named && mk.eligible != null ? ` (${U.fmtNum(mk.eligible, 0)} questions in all)` : '')),
        st === 'running' && pendN ? h('div.row', { style: { justifyContent: 'flex-end', marginTop: '6px' } }, UI.checkbox(`Show pending (${pendN})`, false, (v) => { showPending = v; renderBoard(); })) : null),
        board];
    };
    // a button for each competition when there are more than one, and the chosen one under them
    const chooser = (cs) => {
      let cur = cs[0].slug;
      const body = h('div'), render = () => U.replace(body, details(cs.find((x) => x.slug === cur) || cs[0]));
      render();
      return [cs.length > 1 ? h('div', { style: { padding: '8px 12px 0', overflowX: 'auto' } }, UI.seg(cs.map((c) => ({ v: c.slug, label: c.title, title: c.title + ' · ' + stateOf(c) })), cur, (v) => { cur = v; render(); }, 'sm')) : null, body];
    };
    const card = h('div.card.tight', h('div.card-head', h('h2', 'Competitions'), h('span.dim.small', 'Meridian\'s contests: prizes for the best predictions on a set of markets · as of the snapshot · click an entry for its prediction'), h('span.grow'), h('a.btn.sm.ghost', { href: P.appPageUrl('/competitions'), target: '_blank', rel: 'noopener' }, U.icon('external'), 'Competitions')),
      live.length ? chooser(live) : h('div.dim.small', { style: { padding: '10px 14px 12px' } }, 'No competition is running right now'));
    if (!past.length) return card;
    // the ended ones: closed on every visit until opened (user 10-30), built when first opened
    return [card, foldCard('Past competitions', `${past.length} ended · their final standings`, () => chooser(past))];
  }
  async function mountOverview(body, route, ctx) {
    MD.setTopbar('Predict · Overview');
    await withSnapshot(body, ctx, async (snap) => {
      const a = snap.agg; const T = a.totals; const MK = P.splitMakers(a.makers); const M = makerCols(T, a);
      const withSec = !!a.secondary;   // no secondary-market trades in this aggregate (the browser build, or a failed trades fetch)
      const vigCov = a.vig.coverage || null, vigNOf = new Map((a.vig.byCat || []).map((c) => [c.cat, c.n]));   // what the average vigs rest on, and each category's own count
      const own = sponsored(T.sponsored) ? 'own ' : '';   // the bettors' PnL counts their own stakes: said where sponsors paid any
      const tiles = h('div.stats',
        UI.stat('Predictions', U.fmtNum(T.n, 0), T.decided != null ? `${U.fmtNum(T.open, 0)} open · ${U.fmtNum(T.decided, 0)} decided` : `${U.fmtNum(T.open, 0)} open · ${U.fmtNum(T.settled, 0)} settled`),
        UI.stat('Wagered', usd(T.wagered, { compact: true }), 'bettor stakes'),
        UI.stat('Maker collateral', usd(T.cpCommitted, { compact: true }), 'put up against those stakes'),
        UI.stat('Bettors', U.fmtNum(T.bettors, 0), `${MK.makers.length} market maker${MK.makers.length === 1 ? '' : 's'}`),
        // every bettor's record as Meridian's app counts it, added up (the rows' appWon / appLost)
        UI.stat('Bettor win rate', winCell(T), P.rowRecord(T).app ? 'of decided predictions, as Meridian\'s app counts them' : 'of decided predictions'),
        UI.stat('Bettor net result', usd(T.bettorPnl, { sign: true }), (withSec ? 'decided, claimed or not · incl. positions sold on the secondary market' : 'decided, claimed or not · secondary-market sales not counted') + (own ? ` · their own money: sponsors paid ${usd(T.sponsored, { compact: true })} of the stakes` : ''), U.pnlClass(T.bettorPnl)),
        UI.stat('Combos', T.n ? U.fmtPct((T.combos / T.n) * 100, { dp: 0 }) : '—', 'of predictions are multi-leg'),
        a.vig.overall.cost != null ? priceStat('Price of a bet', a.vig.overall, vigCov, a.vig.d30.overall, false, a.vig.singles.n && a.vig.combosOnly.n ? `singles ${pct(a.vig.singles.cost)}, combos ${pct(a.vig.combosOnly.cost)}` : null, vigLine(vigCov, a.vig.overall.n, true))
          : vigStat('Avg vig paid', a.vig.overall.avg, vigCov, a.vig.overall.avg == null ? `odds vs ${srcPrice(vigCov)} at bet time` : vigLine(vigCov || { total: T.n }, a.vig.overall.n)));
      // Claiming is only the cash step: PnL and the category and combo win rates count a prediction at its verdict, so
      // unclaimed wins change none of them, nor the Bettor win rate, which is the app's (recTitle). They get
      // a line under the tiles, not tiles of their own; the questions stuck on Meridian's side live on the Questions page
      // (Ended · unsettled).
      const cWager = h('canvas'), cCount = h('canvas');
      // the live tape and the big wins side by side (stacked where the page is too narrow for both); a row opens the prediction
      const tapeBody = h('div.feed.pause-hover');
      const tapeNote = h('span.dim.small', 'newest first · refreshes every 20 s');
      const tapeCard = h('div.card.tight.feed-card', h('div.card-head', h('h2', 'Live predictions'), tapeNote, h('span.grow'), h('a.btn.sm.ghost', { href: P.APP_URL, target: '_blank', rel: 'noopener' }, U.icon('external'), 'Predict app')), h('div.feed-fill', tapeBody));
      // Recent = the latest settlement first: when the win was decided, never when its payout was claimed, which can be
      // weeks later (0x4a72…: settled Sep 13, claimed Sep 29); a win counts from its settlement whether claimed or not.
      // A cash-out counts from its last sale when the bettor sold everything or nothing is decided yet (the profit was
      // made then)
      // a row on picks whose tokens the bettor traded is its position there (n.group, P.positions): its bets counted
      // together, its result (sales included) and the share of its tokens it still held; an older snapshot's rows have
      // the slip's own figures only
      const soldOut = P.soldOut, fromSale = P.fromSale;   // shared with the home page's Big Predict wins
      const winTime = (n) => (fromSale(n) ? n.cashOut.t : decidedTime(n) || n.t);
      const bigStake = (n) => (n.group ? n.group.s : n.stake);
      // what came back for what went in (stakes and tokens bought); a part cash-out on open picks: what its sales fetched
      // for what the tokens sold had cost (the rest is still at stake)
      const bigMult = (n) => { const g = n.group; if (!g) return n.tradedPnl != null ? (n.stake > 0 ? (P.ownStake(n) + n.tradedPnl) / n.stake : null) : n.multiple;
        if (n.cashOut && !n.decided && !soldOut(n)) return n.cashOut.cost > 0 ? n.cashOut.cash / n.cashOut.cost : null;
        return g.in > 0 ? (g.in - (g.sp || 0) + g.lp) / g.in : null; };   // (over the whole stake, a sponsor's part of it included, as an untraded slip's)
      const BW_SORTS = [
        { v: 'recent', label: 'Recent', title: 'Latest verdict first (claimed or not); a cash-out from its last sale when it sold everything or the picks are still open', val: winTime },
        { v: 'pnl', label: 'PnL', title: `Largest profit first: payout − ${own}stake` + (withSec ? ' (a bettor who traded its tokens: its own result, sales included)' : ''), val: (n) => bigPnl(n) },
        { v: 'mult', label: 'Multiplier', title: 'Highest return on the stake first: payout ÷ stake (a bettor who traded its tokens: what came back ÷ what it staked)', val: (n) => bigMult(n) || 0 }];
      let bwSort = 'recent', bigWins = null, bigAt = 0;
      const bigPnl = P.bigPnl;
      // a win still to claim: where the snapshot read the balances (tc, agg.claimAt), the bettor still holds its winning
      // tokens, as Meridian's app counts a payout to claim; an older snapshot, the API's settled flag (which anyone's
      // settlement sets, and a claim through a twin prediction leaves unset)
      const toClaim = (n) => (n.toClaim != null ? n.won && n.toClaim : !(n.settled && n.settledAt) && n.unclaimed && n.won && !soldOut(n));
      const bwBody = h('div.feed.bigwins'), bwNote = h('span.dim.small');
      const bwCard = h('div.card.tight.feed-card', h('div.card-head', h('h2', 'Big wins'), bwNote, h('span.grow'), UI.seg(BW_SORTS, bwSort, (v) => { bwSort = v; renderBig(); bwBody.scrollTop = 0; }, 'sm')), h('div.feed-fill', bwBody));
      // the tables count each prediction's own result; only the Bettor net result tile adds the secondary-market trades
      const tblPnlTitle = `Payout − ${own}stake on decided predictions (claimed or not), as if every position was held to the verdict` + (withSec ? '; the Bettor net result tile adds secondary-market trades' : '');
      const catTbl = UI.table({ cols: [
        { key: 'c', label: 'Category', cls: 'cell-tight', title: 'Mixed: a combo with legs in more than one category', render: (r) => r.cat },
        { key: 'n', label: 'Predictions', num: true, render: (r) => U.fmtNum(r.n, 0) },
        { key: 'w', label: 'Wagered', num: true, render: (r) => usd(r.wagered, { compact: true }) },
        { key: 'wr', label: 'Bettor win rate', num: true, title: BREAKDOWN_WIN_TITLE, render: (r) => (r.winRate == null ? '—' : U.fmtPct(r.winRate, { dp: 0 })) },
        { key: 'p', label: 'Bettor PnL', num: true, title: tblPnlTitle, render: (r) => pnlEl(r.pnl) },
        { key: 'v', label: 'Avg vig', num: true, title: `Average of locked odds − ${srcPrice(vigCov)} at bet time, over this category's predictions that have that price. Combos with legs on the same match or asset are left out: for those, the product of the legs' prices is not a fair price.` + (vigNow(vigCov) === false ? ' Grey: too few of the last 30 days\' predictions are in the averages, so they are mostly about older bets.' : ''), render: (r) => avgVigEl(r.avgVig, vigNow(vigCov), vigNOf.has(r.cat) ? `Average of ${U.fmtNum(vigNOf.get(r.cat), 0)} of ${U.fmtNum(r.n, 0)} predictions` : null) },
      ], rows: a.categories, phone: { half: true } });
      const comboTbl = UI.table({ cols: [
        { key: 'l', label: 'Legs', render: (r) => (r.legs === 1 ? 'Single' : r.legs + '-leg') },
        { key: 'n', label: 'Predictions', num: true, render: (r) => U.fmtNum(r.n, 0) },
        { key: 'w', label: 'Wagered', num: true, render: (r) => usd(r.wagered, { compact: true }) },
        { key: 'o', label: 'Avg odds', num: true, render: (r) => pct(r.avgOdds) },
        { key: 'm', label: 'Median multiplier', num: true, title: 'Median of payout ÷ stake across these predictions, open and settled (the payout is stake + maker collateral)', render: (r) => mult(r.medianMultiple) },
        { key: 'wr', label: 'Win rate', num: true, title: BREAKDOWN_WIN_TITLE, render: (r) => (r.winRate == null ? '—' : U.fmtPct(r.winRate, { dp: 0 })) },
        { key: 'p', label: 'Bettor PnL', num: true, title: tblPnlTitle, render: (r) => pnlEl(r.pnl) },
      ], rows: a.combos, phone: { half: true } });
      const makersTbl = UI.table({ cols: [
        { key: 'a', label: 'Market maker', render: (r) => h('span', bettorLink(r.address, 6), MAKER_NAMES[r.address] ? [' ', makerName(r.address)] : null) },
        { key: 'n', label: 'Taken', num: true, render: (r) => U.fmtNum(r.n, 0) },
        M.share, M.committed, M.open, M.pnl, M.winRate, M.vig,
        { key: 'f', label: 'Last taken', title: 'When this maker last took the other side of a prediction', render: (r) => h('span.dim', U.agoEl(r.last)) },
      ], rows: MK.makers.slice(0, 5), onRow: (r) => { MD.router.go(bettorUrl(r.address)); } });
      // secondary market: closed by default (few people need it); opening it loads the trades, and the choice is remembered
      const secBody = h('div', UI.loading('Loading secondary market…'));
      const SEC_KEY = 'md.predict.secOpen'; let secLoaded = false;
      const secTotal = snap.tradesTotal || (snap.trades || []).length;
      const secCard = h('div.card.tight.collapsible');
      const setSec = (open) => { secCard.classList.toggle('open', open); secBody.style.display = open ? '' : 'none'; secHead.setAttribute('aria-expanded', String(open)); if (open && !secLoaded) { secLoaded = true; loadSec(); } };
      const secHead = h('button.card-head.toggle-head', { type: 'button', onclick: () => { const open = !secCard.classList.contains('open'); U.storage.set(SEC_KEY, open); setSec(open); } },
        h('span.chev', U.icon('chevR')), h('h2', 'Secondary market'), h('span.dim.small', (secTotal ? U.fmtNum(secTotal, 0) + ' trades · ' : '') + 'positions sold before resolution'), h('span.grow'), h('span.dim.small.toggle-hint'));
      U.append(secCard, [secHead, secBody]);
      // the snapshot's age, kept current while the page stays open (everything here is from this one snapshot)
      const snapEl = h('span.dim.small', snapNoteEl(snap)), ideas = P.ideasCard(ctx, { compact: true });
      U.replace(body,
        // Sapience: its own app repository is "a Next.js client for the Sapience prediction market on the Robinhood (Meridian)
        // deployment"; Kalshi: Meridian's API links 87 questions to kalshi.com, the first bet on one placed 13 Oct (checked 10-20)
        h('div.row.wrap', snapEl, h('span.grow'), UI.explain(h('span.dim.small', 'Meridian Predict runs on ', h('a', { href: 'https://github.com/sapiencexyz/sapience', target: '_blank', rel: 'noopener', title: 'Sapience\'s own app repository, a client for "the Sapience prediction market on the Robinhood (Meridian) deployment"' }, 'Sapience'),
          '; questions mirror Polymarket markets (since 13 Oct also some Kalshi ones), USDe collateral, RFQ auctions against market makers (', h('a', { href: 'https://docs.meridian.xyz/trading/predictions', target: '_blank', rel: 'noopener' }, 'Meridian\'s docs'), ').'), 'About')),
        tiles,
        h('div.grid.cols-2', h('div.card', h('h3', { 'aria-level': 2, style: { marginBottom: '10px' } }, 'Wagered per day (UTC)'), h('div.chart-box.sm', cWager)), h('div.card', h('h3', { 'aria-level': 2, style: { marginBottom: '10px' } }, 'Predictions per day (UTC)'), h('div.chart-box.sm', cCount))),
        h('div.pred-pair', h('div.grid.pred-grid', tapeCard, bwCard)),
        ideas,
        competitionsCard(snap, ctx),
        h('div.grid.cols-2', UI.card('By category', catTbl), UI.card('Singles vs combos', comboTbl)),
        h('div.card.tight', h('div.card-head', h('h2', 'Market makers'), h('span.dim.small', 'who takes the other side of the auctions · click a row for the maker'), h('span.grow'), h('a.small', { href: '#/predict/makers' }, 'all makers')), makersTbl),
        secCard,
        h('div.footer-note', 'Odds = stake ÷ (stake + maker collateral). Vig = those odds minus ' + srcPrice(vigCov) + ' for the same picks at the moment of the bet (' + (vigCov && vigCov.kalshi != null ? 'Polymarket\'s order-book midpoint, or Kalshi\'s for a question mirrored from there' : 'its order-book midpoint') + '; a combo multiplies its legs\' prices); positive means the bettor paid more than that price' + (vigCov && vigCov.sameEvent ? `; the vig averages leave out the ${U.fmtNum(vigCov.sameEvent, 0)} combos with legs on the same match or asset` : '') + '. Predictions, stakes and the per-day charts count at placement; PnL and the category and singles-vs-combos win rates count a prediction at its verdict, claimed or not' + (T.unclaimed ? ` (${U.fmtNum(T.unclaimed, 0)} are not claimed yet${T.fromBalances && a.claimAt ? (a.claimOnChain ? ': their winners still held the winning tokens on-chain when the snapshot read them, ' : ': Meridian\'s app listed their payouts as still to claim when the snapshot read them, ') + U.fmtDateTime(a.claimAt) : ' by Meridian\'s own mark: the balances to claim were not read for this snapshot, so some may be claimed already'}; ${U.fmtNum(T.unclaimedLost || 0, 0)} of them maker wins)` : '') + ': claiming only moves the cash.' + (T.appWon != null ? ' The Bettor win rate and the makers\' win rates are Meridian\'s app\'s Win Rate, which leaves out a prediction whose tokens were sold before its verdict; their tooltips have the count with those.' : '') + (withSec ? ` The bettor net result and maker PnL also count position tokens traded on the secondary market (a sale when it happens, tokens still held at the verdict): ${usd(a.secondary.toBettors, { sign: true })} for bettors. The category and singles-vs-combos tables count each prediction's own result without those trades, so their Bettor PnL adds up to ${usd(T.bettorPnl - a.secondary.toBettors, { sign: true })}.` : '')));
      UI.balanceStats();   // the tiles' even rows at once, not a moment later: the charts and the tape under them jumped up then
      // (the Bettors page's link to the card; then the plain address, so Back returns to where the reader was)
      if (route.params.show === 'ideas') { U.scrollTo(ideas); MD.router.setParams({ show: null }, { silent: true }); }
      const col = C.colors();
      // a.daily is keyed by UTC day: the tooltip names that day, not a local clock time
      C.timeSeries(cWager, { points: a.daily.map((d) => ({ x: d.t, y: d.wagered })), type: 'bar', color: col.accent, label: 'Wagered', titleFmt: U.fmtDayUTC });
      C.timeSeries(cCount, { points: a.daily.map((d) => ({ x: d.t, y: d.n })), type: 'bar', color: col.blue, label: 'Predictions', yFmt: (v) => U.fmtNum(v, 0), tipFmt: (v) => U.fmtNum(v, 0), titleFmt: U.fmtDayUTC });

      // A row of either list opens the prediction (its legs, both sides, the way to the bettor's account); the bettor's
      // and the maker's addresses keep their own links. Rows are reachable with Tab and open with Enter.
      // (dataset.focusKey: a dialog closing after a refresh replaced its row gives the focus to the row that replaced it)
      const predRow = (n, list, cls, ...cells) => h('div.it.click', { class: cls || '', title: 'Details', tabindex: 0, dataset: { focusKey: list + ':' + n.id }, onclick: () => openPrediction(n, ctx), onkeydown: (e) => { if (e.key === 'Enter' && e.target === e.currentTarget) openPrediction(n, ctx); } }, ...cells);
      // (the question shortens, its "+N legs" stays: css .ellipsis.picks; cut off on a phone, a combo read as a single bet)
      const picksCell = (n) => h('span.grow.ellipsis.picks', { title: n.picks.map((k) => (k.yes === true ? 'YES · ' : k.yes === false ? 'NO · ' : '') + k.q).join('\n'), style: { minWidth: '120px' } }, h('span.q', n.picks[0] ? n.picks[0].q : ''), n.legs > 1 ? h('span.dim.xs.legs', '+' + (n.legs - 1) + (n.legs === 2 ? ' leg' : ' legs')) : null);

      // big wins: every win whose net PnL is above P.BIG_WIN, as of the snapshot (a snapshot built before the list has none)
      // (filtered here too: a snapshot built before the list went by net PnL listed every payout above it)
      const setBigWins = (s) => { if (!s || !s.agg || s.builtAt === bigAt) return false; bigAt = s.builtAt; bigWins = s.agg.bigWins ? s.agg.bigWins.map(P.full).filter((n) => bigPnl(n) > P.BIG_WIN) : null; return true; };
      // stake, multiplier and PnL (the payout is stake + PnL; the dialog has it); the figure the list is sorted by is bold,
      // and a narrow card drops the stake (.opt). A bettor who sold part of its tokens before the verdict is marked, and
      // its PnL is its own result, the sale included.
      const bigRow = (n) => {
        const on = (k, opt) => (bwSort === k ? 'on' : opt ? 'opt' : ''); const at = winTime(n), paid = !!(n.settled && n.settledAt); const pl = bigPnl(n);
        const co = n.cashOut, g = n.group, dec = decidedTime(n), lost = n.decided && !n.won && !n.nd;
        const paidBy = g ? (sponsored(g.sp) ? `a sponsor paid ${usd(g.sp)} of it` : '') : stakeNote(n);
        // (settledAt is the on-chain settle, which anyone can send: the payout's claim when the winner sent it, as for 62 of the
        // 63 big wins on 2026-10-20, the other claimed 6 h later; so it is named as the settle, and the claim without a time)
        const when = (co ? 'Cashed out ' + U.fmtDateTime(co.t) + '\n' + (n.decided ? 'Decided ' + U.fmtDateTime(dec || n.t) : 'Not decided yet') : 'Decided ' + U.fmtDateTime(at))
          + (n.won && !soldOut(n) ? (toClaim(n) ? '\nPayout not claimed yet' : paid ? '\nSettled on-chain ' + U.fmtDateTime(n.settledAt) + ', payout claimed' : '\nPayout claimed') : '') + '\nPlaced ' + U.fmtDateTime(n.t);
        // tokens sold before the verdict: what they fetched and cost, from how many bets, and how the picks then went
        const coTitle = co ? `The bettor sold ${U.fmtNum(co.tok, 2)} position tokens before the verdict for ${usd(co.cash)} (they cost ${usd(co.cost)})`
          + (g && g.n > 1 ? `. From ${g.n} bets on these picks, ${usd(g.s)} staked (the row opens the largest)` : '') + (soldOut(n) ? '' : n.decided ? '; the rest it held to the verdict' : '; it still holds the rest')
          + (!n.decided ? '. The picks are not decided yet.' : n.won ? (soldOut(n) ? '. The picks won: the payout went to the buyer.' : '. The picks won.') : lost ? (soldOut(n) ? '. The picks lost: it sold before they did.' : '. The picks lost, and with them what it still held.') : '.')
          + ' PnL is its own result, sales included.' : null;
        const sold = co ? h('span.chip.amber', { title: coTitle }, soldOut(n) ? 'cashed out' : 'part cashed out')
          : n.held != null && n.held < 0.999 ? h('span.chip.amber', { title: soldOut(n) ? 'The bettor sold these position tokens before the verdict: the payout went to the buyer. PnL is the bettor\'s own result, the sale included.' : `The bettor sold ${U.fmtPct((1 - n.held) * 100, { dp: 0 })} of these position tokens before the verdict. PnL is its own result, the sale included.` }, soldOut(n) ? 'sold' : U.fmtPct((1 - n.held) * 100, { dp: 0 }) + ' sold') : null;
        // a win not claimed yet is listed like any other (its time's tooltip says so; no mark on the row)
        const bets = g && g.n > 1 ? h('span.dim.xs', { title: `${g.n} bets by this bettor on the same picks, counted together (they share one position token)` }, g.n + ' bets') : null;
        return predRow(n, 'big', '',
          h('span.t', { title: when }, U.fmtFeedTime(at)), bettorLink(n.predictor), picksCell(n), bets, sold,
          h('span.num.dim.fix.stk.opt', { title: (g && g.n > 1 ? `Staked on these picks (${g.n} bets)` : 'Stake') + (paidBy ? ': ' + paidBy : '') }, usd(bigStake(n))),
          h('span.num.fix.mul', { class: on('mult'), title: g ? (n.cashOut && !n.decided && !soldOut(n) ? 'What its sales fetched ÷ what the tokens sold had cost (the rest is still at stake)' : 'What came back ÷ what went in (stakes and tokens bought), sales included') : n.tradedPnl != null ? 'What came back ÷ what was staked, sales included' : 'Multiplier: payout ÷ stake (the payout, ' + usd(n.pool) + ', is in the dialog)' }, mult(bigMult(n))),
          h('span.num.fix.pl', { class: on('pnl') + ' ' + U.pnlClass(pl), title: g ? 'The bettor\'s PnL on these picks, the sale of its tokens included' + (g.n > 1 ? ' (all ' + g.n + ' bets; the opened slip shows its own share)' : n.tradedPnl != null && Math.abs(n.tradedPnl - g.lp) > 0.005 ? ' (the opened slip shows its share of everything this bettor did on these picks, later bets included)' : '') : n.tradedPnl != null ? 'The bettor\'s PnL, the sale of its tokens included' : 'PnL: payout − ' + (paidBy ? 'its own part of the stake (' + paidBy + ')' : 'stake') }, usd(pl, { sign: true })));
      };
      const renderBig = () => {
        const s = BW_SORTS.find((o) => o.v === bwSort) || BW_SORTS[0];
        const rows = bigWins ? U.sortBy(bigWins, s.val, true) : [];
        U.replace(bwNote, h('span', { title: (withSec ? `Net PnL = payout − ${own}stake. ` + 'A bettor who traded its position tokens counts its own result over its bets on the same picks, sales included; a cash-out (tokens sold before the verdict) is listed when that profit is over ' + usd(P.BIG_WIN) + ', whatever the verdict, from its last sale when it sold everything or the picks are still open.' : `Net PnL = payout − ${own}stake (no secondary-market trades in this snapshot).`) + ' A win counts from its verdict, claimed or not.' }, `net PnL over ${usd(P.BIG_WIN)}` + (bigWins && bigWins.length ? ` · ${U.fmtNum(bigWins.length, 0)} ${snap.remote ? 'since launch' : 'on bets placed in the last ' + snap.windowDays + ' days'}` : '')));
        U.replace(bwBody, rows.length ? rows.map(bigRow) : UI.empty(bigWins ? `No win has made more than ${usd(P.BIG_WIN)} yet` : 'Big wins appear with the next snapshot (published every 30 minutes)'));
      };
      setBigWins(snap); renderBig();

      // live tape (where the API refuses this origin, the snapshot's tape, and the snapshot is re-read to notice a newer one)
      const live = await P.live();
      let tapeRows = a.tape.slice(0, 25).map(P.full);
      if (!live) { tapeNote.textContent = 'as of the snapshot · checked every minute'; tapeNote.title = offlineNote; }
      const tapeRow = (n, flash) => predRow(n, 'tape', flash ? 'flash' : '',
        h('span.t', U.fmtFeedTime(n.t)), bettorLink(n.predictor), sideChip(n.picks[0] ? n.picks[0].yes : null), picksCell(n),
        h('span.num', usd(n.stake)), h('span.num.dim.opt', '@ ' + oddsPct(n.odds)), h('span.num', mult(n.multiple)), h('span.dim.xs.opt2', 'vs ', h('a.addr', { href: bettorUrl(n.counterparty), title: (MK.oneOff.some((x) => x.address === n.counterparty) ? 'One-off counterparty ' : 'Market maker ') + n.counterparty + (MAKER_NAMES[n.counterparty] ? ' (' + MAKER_NAMES[n.counterparty] + ')' : ''), onclick: (e) => e.stopPropagation() }, U.shortAddr(n.counterparty, 3))), (!n.decided && undecidedChip(n, false, n.held == null ? 1 : n.held)) || resultChip(n, false, n.held == null ? 1 : n.held, false));
      const renderTape = (fresh) => U.replaceLive(tapeBody, tapeRows.length ? tapeRows.map((n) => tapeRow(n, fresh && fresh.has(n.id))) : UI.empty('No predictions yet'));
      renderTape();
      let tT = null, tapeDay = new Date().toDateString();
      const pollTape = async () => {
        const day = new Date().toDateString(); if (day !== tapeDay) { tapeDay = day; renderTape(); }
        try {
          let norms;
          if (live) norms = (await P.tape(25, { signal: ctx.signal })).map(P.norm).filter((n) => !P.excluded(n));
          else {
            // the build time from predict-status.json (a few hundred bytes), not the whole snapshot: it re-downloaded and parsed
            // 2 MB every minute; a newer one is offered, and loaded only when taken
            const at = await P.snapshotAt();
            // a newer snapshot: everything here is from the one the page was built with, so offer the new one instead of mixing them
            if (at && at > snap.builtAt) { tT(); U.replace(tapeNote, h('a', { href: '#/predict', title: 'Everything on this page is from the snapshot built ' + U.fmtDateTime(snap.builtAt), onclick: (e) => { e.preventDefault(); MD.router.reload(); } }, 'newer snapshot published · show it')); }
            return;
          }
          const known = new Set(tapeRows.map((r) => r.id)); const fresh = new Set(norms.filter((n) => !known.has(n.id)).map((n) => n.id)); tapeRows = norms; renderTape(fresh);
        } catch (e) { if (!isAbort(e)) console.warn('tape', e); }
      };
      if (live) pollTape();
      tT = U.every(live ? 20000 : 60000, pollTape); ctx.onCleanup(() => tT());   // (not while the tab is hidden)

      // secondary market (loaded the first time the card is opened)
      async function loadSec() {
        try {
          let rows, total;
          if (live) { const t = await P.trades({ first: 10, signal: ctx.signal, ttl: 60000 }); rows = t.nodes.map(P.compactTrade); total = t.totalCount; }
          else { rows = (snap.trades || []).slice(0, 10); total = snap.tradesTotal || rows.length; }
          // the snapshot ties each trade to its prediction (question, and its outcome once decided); live rows lack that
          const byTok = new Map((snap.trades || []).filter((x) => x.pc).map((x) => [x.token, x]));
          rows = rows.map((r) => { const m = byTok.get(r.token); return m && !r.pc ? Object.assign({}, r, { q: m.q, legs: m.legs, side: m.side, vP: m.vP, vC: m.vC }) : r; });
          const outcome = (r) => { const v = r.side === 'C' ? r.vC : r.vP; return v == null ? (r.side ? UI.chip('open', 'accent') : h('span.dim', '—')) : v >= 0.999 ? UI.chip('won', 'green') : v <= 1e-9 ? UI.chip('lost', 'red') : UI.chip('void', 'amber'); };
          U.replace(secBody, UI.table({ cols: [
            { key: 't', label: 'Time', render: (r) => h('span.dim', U.fmtDateTimeS(r.t)) },
            { key: 'q', label: 'Prediction', render: (r) => (r.q ? h('div', { style: { whiteSpace: 'normal', maxWidth: '340px', lineHeight: '1.3' } }, r.q, r.legs > 1 ? h('span.dim.xs', ' +' + (r.legs - 1) + (r.legs === 2 ? ' leg' : ' legs')) : null) : h('span.dim', '—')) },
            { key: 's', label: 'Seller', render: (r) => bettorLink(r.seller) },
            { key: 'b', label: 'Buyer', render: (r) => bettorLink(r.buyer) },
            { key: 'tk', label: 'Face value', num: true, title: 'Position tokens pay 1 USDe each if the prediction wins', render: (r) => usd(r.tokens) },
            { key: 'p', label: 'Paid', num: true, render: (r) => usd(r.paid) },
            { key: 'px', label: 'Price / token', num: true, title: 'Paid ÷ face value: the price of a token that pays 1 USDe if its side wins, i.e. the win chance implied by the trade price', render: (r) => pct(r.px, 1) },
            { key: 'o', label: 'Outcome', title: 'How the traded picks were settled on Meridian: won = each token is worth 1 USDe, lost = nothing, void = its share of the stakes back; open = not settled yet. It shows what the seller gave up, not what the buyer collected: a market maker that buys back the bettor\'s side usually burns those tokens at once with its own opposite-side tokens and takes its collateral back before the verdict', render: outcome },
            { key: 'x', label: '', name: 'Transaction', render: (r) => (r.tx ? h('a.dim.ext', { href: U.explorerTx(r.tx), target: '_blank', rel: 'noopener', title: 'The transaction', 'aria-label': 'The transaction on the block explorer' }, U.icon('external')) : '') },
          ], rows, empty: 'No secondary-market trades' }), h('div.footer-note', `${U.fmtNum(total, 0)} trades in total`));
        } catch (e) { if (!isAbort(e)) U.replace(secBody, UI.error(e)); }
      }
      setSec(!!U.storage.get(SEC_KEY, false));
    });
  }

  // =====================================================================
  // Bettors leaderboard
  // =====================================================================
  async function mountBettors(body, route, ctx) {
    MD.setTopbar('Predict · Bettors');
    await withSnapshot(body, ctx, (snap) => {
      const all = snap.agg.bettors;
      // the view is kept in the link (silently): Back from a bettor returns to the same page, order and filters, and the
      // scroll position the router restores lands on the same rows; a hand-edited value that is not one falls back
      // (every bettor unless the link names a minimum: user 11-10, it opened on those with 3 or more predictions)
      const pr = route.params, sp = /^([a-zA-Z]+)(:asc)?$/.exec(pr.sort || '');
      const KEYS = ['address', 'n', 'wagered', 'pnl', 'roi', 'winRate', 'rec', 'avgOdds', 'combos', 'avgVig', 'biggestWin', 'last'];
      const st = { q: String(pr.q || '').trim().toLowerCase(), minN: [1, 3, 10, 25].includes(+pr.min) ? +pr.min : 1, sort: sp && KEYS.includes(sp[1]) ? { key: sp[1], desc: !sp[2] } : { key: 'pnl', desc: true }, page: Math.max(1, Math.floor(U.num(pr.page)) || 1), cat: pr.cat || '' };
      const save = () => !ctx.signal.aborted && MD.router.setParams({ q: st.q || null, min: st.minN !== 1 ? st.minN : null, cat: st.cat || null, sort: st.sort.key === 'pnl' && st.sort.desc ? null : st.sort.key + (st.sort.desc ? '' : ':asc'), page: st.page > 1 ? st.page : null }, { silent: true });
      // the medals go with a best-first order only (sorted the other way, the biggest loss took gold)
      const BEST = { n: 'desc', wagered: 'desc', pnl: 'desc', roi: 'desc', winRate: 'desc', rec: 'desc', biggestWin: 'desc' };
      // a rate says something from as many decided bets on as the ideas ask for, counted as the record against the odds is
      const LEAST = P.IDEAS.minDecided, rate = { enough: (b) => (b.rec ? b.rec.n : b.decided) >= LEAST, few: `Under ${LEAST} decided bets (predictions that share a question count as one): too few for this rate to say much` };
      const RATE_NOTE = `. Sorted by it, bettors with under ${LEAST} decided bets come after the others`;
      const cats = Array.from(new Set(all.map((b) => b.topCat).filter(Boolean))).sort();
      if (st.cat && !cats.includes(st.cat)) st.cat = '';   // (a link's category that is none of these: all, as the select reads)
      const wrap = h('div');
      const summary = h('span.dim.small');
      const controls = h('div.card', h('div.row.wrap',
        h('input.input', { placeholder: 'Search address', 'aria-label': 'Search bettors by address', value: st.q, style: { maxWidth: '260px' }, oninput: (e) => { st.q = e.target.value.trim().toLowerCase(); st.page = 1; render(); } }),
        h('div.row', h('span.dim.small', 'Min predictions'), UI.seg([{ v: 1, label: '1' }, { v: 3, label: '3' }, { v: 10, label: '10' }, { v: 25, label: '25' }], st.minN, (v) => { st.minN = v; st.page = 1; render(); }, 'sm')),
        h('div.row', h('span.dim.small', 'Top category'), h('select.input.sm', { 'aria-label': 'Top category', style: { width: 'auto' }, onchange: (e) => { st.cat = e.target.value; st.page = 1; render(); } }, h('option', { value: '' }, 'All'), cats.map((c) => h('option', { value: c, selected: c === st.cat }, c)))),
        h('span.grow'), summary));
      let rank = new Map(), enough = () => true;   // the place on the board as filtered and sorted, before the address search; whether it was won with enough behind it
      const atFull = all.some(inFull);
      const cols = [
        { key: 'rank', label: '#', render: (r) => { const i = rank.get(r); return i ? UI.rank(i, BEST[st.sort.key] === (st.sort.desc ? 'desc' : 'asc') && enough(r)) : h('span.dim', { title: 'Below the Min predictions or Top category filter' }, '—'); } },
        { key: 'address', label: 'Bettor', sortVal: (r) => r.address, render: (r) => h('div.row', { style: { gap: '6px' } }, bettorLink(r.address, 5), U.copyBtn(r.address)) },
        // open: Meridian's Open Positions where the snapshot counts them (one per pick configuration and side with tokens
        // still held), else (an older snapshot) the undecided predictions
        { key: 'n', label: 'Predictions', num: true, sortVal: (r) => r.n, render: (r) => { const o = r.openPos != null ? r.openPos : r.open; return h('span', U.fmtNum(r.n, 0), o ? h('span.dim.xs', { title: r.openPos != null ? `${o} open position${o === 1 ? '' : 's'} as Meridian counts them: one per pick configuration and side with tokens still held (bets on the same picks share one; a position sold out is none)` + (r.open !== r.openPos ? ` · ${r.open} undecided prediction${r.open === 1 ? '' : 's'}` : '') : 'Undecided predictions' }, ' (' + o + ' open)') : null); } },
        { key: 'wagered', label: 'Wagered', num: true, sortVal: (r) => r.wagered, render: (r) => usd(r.wagered, { compact: true }) },
        { key: 'pnl', label: 'Net PnL', num: true, sortVal: (r) => r.pnl, render: ownPnlEl },
        Object.assign({ key: 'roi', label: 'ROI', num: true, sortVal: boardRoi, title: 'Net PnL ÷ its own stakes on decided predictions (claimed or not), plus the sold share of open predictions\' stakes' + (atFull ? '. Where a sponsor paid part of them: the return on the full stakes, as if nobody had' : '') + RATE_NOTE, render: boardRoiEl }, rate),
        // (as the app: a prediction whose tokens it sold before the verdict is not in it, its sale is in Net PnL)
        Object.assign({ key: 'winRate', label: 'Win rate', num: true, sortVal: (r) => P.rowRecord(r).winRate, title: WIN_COL_TITLE + '. What it sold them for is in Net PnL' + RATE_NOTE, render: winCell }, rate),
        // (by the difference, a count: by the ratio one long shot that hit, 1 / 0.1, stood above every record of hundreds of bets)
        { key: 'rec', label: 'Won / expected', num: true, sortVal: (r) => (r.rec ? r.rec.won - r.rec.expected : null), title: 'Its decided bets won, and the number the odds it locked implied' + (atFull ? SRC_COUNTS : '') + ', sorted by the difference. Predictions that share a question count as one bet. A figure\'s tooltip says how often luck alone gives a record this good', render: recEl },
        { key: 'avgOdds', label: 'Avg odds', num: true, sortVal: (r) => r.avgOdds, title: 'Average locked odds, stake ÷ (stake + maker collateral), over all its predictions, open ones included', render: (r) => pct(r.avgOdds, 0) },
        { key: 'combos', label: 'Combos', num: true, sortVal: (r) => r.combos / r.n, title: 'Share of its predictions with two or more legs', render: (r) => U.fmtPct((r.combos / r.n) * 100, { dp: 0 }) },
        { key: 'avgVig', label: 'Avg vig paid', num: true, sortVal: (r) => r.avgVig, title: `Locked odds minus ${srcPrice(snap.agg.vig.coverage)} at the moment of the bet${srcNote(snap.agg.vig.coverage)}, averaged over this bettor's singles and its combos with every leg on a different match. Grey: fewer than half of its predictions are in it; a figure's tooltip has the count`, render: (r) => rowVigEl(r, snap.agg.vig.coverage) },
        { key: 'biggestWin', label: 'Best win', num: true, sortVal: (r) => r.biggestWin, title: 'Largest net result on one decided prediction, claimed or not: payout − its own stake, or for a position traded on the secondary market, the bettor\'s own result with the sale', render: (r) => (r.biggestWin > 0 ? usd(r.biggestWin) : h('span.dim', '—')) },
        { key: 'cat', label: 'Top category', cls: 'cell-tight', title: 'The category with the most predictions (a tie goes to the larger stake). Mixed: a combo with legs in more than one category.', render: (r) => r.topCat || '—' },
        { key: 'last', label: 'Last bet', sortVal: (r) => r.last, title: 'When this wallet last placed a prediction', render: (r) => h('span.dim', U.agoEl(r.last)) },
      ];
      function render() {
        let rows = all.filter((b) => b.n >= st.minN);
        if (st.cat) rows = rows.filter((b) => b.topCat === st.cat);
        rows = UI.sortRows(rows, cols, st.sort); rank = new Map(rows.map((b, i) => [b, i + 1])); enough = UI.ranks(cols, st.sort);
        const full = U.isAddress(st.q);
        if (full) rows = all.filter((b) => b.address === st.q);   // a full address is found whatever the filters
        else if (st.q) rows = rows.filter((b) => b.address.includes(st.q));
        const total = rows.length; const pages = Math.max(1, Math.ceil(total / PAGE)); if (st.page > pages) st.page = pages;
        const slice = rows.slice((st.page - 1) * PAGE, st.page * PAGE);
        const onSort = (k) => { if (st.sort.key === k) st.sort.desc = !st.sort.desc; else st.sort = { key: k, desc: k !== 'address' }; st.page = 1; render(); };
        U.replace(wrap, UI.table({ rowKey: (b) => b.address, sort: st.sort, onSort, cols, rows: slice, rowClass: (r) => (enough(r) ? '' : 'few'), phone: { lead: 'rank', title: 'address', aside: 'pnl' }, empty: 'No bettors match', onRow: (r) => { MD.router.go(bettorUrl(r.address)); } }),
          UI.pager({ page: st.page, pageSize: PAGE, total, onPage: (p) => { st.page = p; render(); wrap.scrollIntoView({ block: 'start' }); } }));
        // "364 of 733 bettors · 3+ predictions": the count is of the filtered board, and the filters say so (a full address ignores them)
        const filt = full ? [] : [st.minN > 1 ? `${st.minN}+ predictions` : '', st.cat ? 'top category ' + st.cat : '', st.q ? 'address search' : ''].filter(Boolean);
        U.replace(summary, `${U.fmtNum(total, 0)} of ${U.fmtNum(all.length, 0)} bettors` + (filt.length ? ' · ' + filt.join(' · ') : '') + ' · ', snapNoteEl(snap));
        save();
      }
      U.replace(body, controls, h('div.small.dim', all.some((b) => b.heldPnl != null) ? 'Open slips of the bettors whose bets made the most at the full stake: ' : 'Open slips of the bettors who made the most: ', h('a', { href: '#/predict?show=ideas' }, 'Predict ideas from winning bettors')), h('div.card.tight', wrap), h('div.footer-note', 'Net PnL counts every decided prediction, claimed or not: a win earns the maker\'s collateral, a loss costs the stake' + (snap.agg.secondary ? ', and a position sold on the secondary market counts at its sale' : '; secondary-market sales are not counted in this view') + (sponsored(snap.agg.totals.sponsored) ? '. What a sponsor paid of a stake is not the bettor\'s money, so it is ' + (atFull ? 'not in the PnL; the ROI of such a bettor is that of its bets at the full stake, and the tooltips have the sponsor\'s part and the return on its own money' : 'in neither the PnL nor the ROI; the tooltip of a bettor\'s PnL says how much that was') : '') + '. Open positions still held are excluded. For a wallet that only bets, this is the PnL in Meridian\'s own account stats.'));
      // (checked 2026-10-20 on all 764 bettors: Meridian's account stats give the same PnL, predictions and won / lost for
      // every one, but a wallet with a bet placed against itself, which the site leaves out, and one that bet after the
      // snapshot; the open positions equal Meridian's Open Positions on all 117 with any)
      render();
    });
  }

  // =====================================================================
  // Questions explorer (server-side paged)
  // =====================================================================
  const R = P.res;
  const STATUS_OPTS = [{ v: 'open', label: 'Open', title: 'Money on them and not past their end time on Meridian (the ones past it are under Ended · unsettled)' }, { v: 'ended', label: 'Ended · unsettled', title: 'Past their end time on Meridian but not settled yet — where is each one in the resolution pipeline?' }, { v: 'settled', label: 'Settled' }, { v: 'all', label: 'All' }];
  /** Meridian's view of a question as the resolution tracker wants it (live API row or snapshot row). */
  const qView = (c) => (c.conditionId
    ? { end: c.endTime ? c.endTime * 1000 : null, settled: !!c.settled, yes: c.resolvedToYes, nd: !!c.nonDecisive, pub: c.isPublic, question: c.question, src: c.similarMarket && c.similarMarket.markets ? c.similarMarket.markets[0] : null }
    : { end: c.end || null, settled: !!c.settled, yes: c.yes, nd: !!c.nd, pub: c.pub, question: c.q, op: c.op, src: c.src });   // op: open predictions with their legs (snapshot rows); pub false = unlisted
  const qId = (c) => c.conditionId || c.id;
  // Polymarket's order book: the chance Meridian's app shows for a question is the midpoint of its YES token on
  // Polymarket's CLOB while no older than two minutes (Gamma's outcome price, which the resolution tracker loads, is the
  // last trade and can sit points away in a live match: 36.5 % against the app's 39 %). Kept per token; asked again
  // after a minute at most, by whichever list is on screen.
  const MID_FRESH_MS = 2 * 60000, MID_ASK_MS = 60000;
  const mids = new Map();   // YES token → { p, at }
  let midsAsked = Promise.resolve();   // the request on its way: who wants the same ones meanwhile waits for its answer
  const yesToken = (id) => { const m = id ? R.get(id).m : null; return m && !m.closed && m.tokens && m.tokens[0] ? String(m.tokens[0]) : null; };
  const midNow = (id) => { const t = yesToken(id); const x = t && mids.get(t); return x && x.p != null && U.since(x.at) <= MID_FRESH_MS ? x.p : null; };
  /** Ask the midpoints of these questions' YES tokens (their Polymarket markets loaded first, R.load); true when any came. */
  async function loadMids(ids, signal) {
    const now = Date.now();
    const want = Array.from(new Set((ids || []).map(yesToken).filter(Boolean))).filter((t) => { const x = mids.get(t); return !x || now - x.asked > MID_ASK_MS; });
    if (!want.length) { await midsAsked; return false; }
    for (const t of want) mids.set(t, Object.assign(mids.get(t) || { p: null, at: 0 }, { asked: now }));
    const answer = P.midpoints(want, { signal }); midsAsked = answer.catch(() => {});
    let got = {}; try { got = await answer; } catch (e) { if (isAbort(e)) throw e; return false; }
    for (const [t, p] of Object.entries(got)) mids.set(t, { p, at: Date.now(), asked: now });
    return Object.keys(got).length > 0;
  }
  // YES now: the CLOB midpoint (as the app), else Polymarket's last price (Gamma), else the estimatedPrice Meridian's API
  // reported, which stops following the market once a game starts. from and at: which of them, and when it was read
  const probNow = (c) => {
    const id = qId(c), mid = midNow(id); if (mid != null) return { p: mid, live: true, from: 'the middle of Polymarket\'s order book', at: mids.get(yesToken(id)).at + U.clockSkew };
    const r = R.get(id), m = r.m, p = m && m.prices && m.prices.length ? m.prices[0] : NaN;
    if (Number.isFinite(p)) return m.kalshi ? { p, live: false, kalshi: true, from: 'Kalshi\'s price in the snapshot', at: m.kalshi.at } : { p, live: true, kalshi: false, from: m.closed ? 'Polymarket\'s closing price' : 'Polymarket\'s last price', at: r.at + U.clockSkew };
    const ep = c.ep != null ? c.ep : c.estimatedPrice; return ep == null ? null : { p: Number(ep), live: false, from: 'Meridian\'s estimate in the snapshot, which can lag', at: P._snap && P._snap.builtAt };
  };
  // a settled question shows its result, not a price; a price in whole percent, as Meridian's app rounds it
  const probCell = (c) => { const v = qView(c); if (v.settled) return h('span.dim', v.nd ? 'resolved 50/50' : v.yes === true ? 'resolved YES' : v.yes === false ? 'resolved NO' : 'settled'); const x = probNow(c); return probBar(x && x.p, x && (x.kalshi ? 'Kalshi, as of the snapshot: ' : x.live ? 'Polymarket now: ' : 'Meridian estimate (may lag): ')); };
  /** A question's volume over a window ('24h' / '7d') as Meridian's app shows it on its list cards sorted Hot / Top (the
   *  Filtered window: low-odds trading left out, its lists' default; P.questionVolume), in its format (P.fmtVol); every
   *  trade (the site's figure) and the all-time volume in the title. A row from an older snapshot has only every trade. */
  const volCell = (c, win) => {
    const v = P.questionVolume(c), app = win === '24h' ? v.d24 : v.d7, raw = win === '24h' ? v.raw24 : v.raw7, x = app != null ? app : raw;
    if (!x) return h('span.dim', '—');
    return h('span', { title: app != null ? `The mirrored ${srcName(c)} market's volume over the last ${winText(win)}, low-odds trading left out: what Meridian's app adds up over a group's questions on a list card sorted ${win === '24h' ? 'Hot' : 'Top'} (a question alone in its group shows just this). Every trade: ${P.fmtVol(raw)}` + (v.all != null ? ` · all time ${P.fmtVol(v.all)} (the app's question page)` : '')
      + (v.h1 != null || v.h4 != null ? ` · the shorter windows its Hot lists can sort by: last hour ${P.fmtVol(v.h1)}, 4 hours ${P.fmtVol(v.h4)}` : '')
      : `Every trade on the mirrored ${srcName(c)} market over the last ${winText(win)} (this snapshot predates the figure Meridian's app shows)` }, P.fmtVol(x));
  };
  const winText = (win) => (win === '24h' ? '24 hours' : '7 days');
  /** The market a question mirrors: Kalshi for the ones Meridian links to kalshi.com (since 13 Oct), else Polymarket. */
  const srcName = (c) => (onHost(String((c && (c.src || (c.similarMarket && c.similarMarket.markets && c.similarMarket.markets[0]))) || ''), 'kalshi.com') ? 'Kalshi' : 'Polymarket');
  /** The match a question belongs to (snap.matches, by its group's event id): its name and start, the match's volume
   *  windows in the tooltip; null without one. */
  const matchEl = (snap, c) => {
    const mt = c && c.ev && snap && snap.matches ? snap.matches[c.ev] : null;
    if (!mt || !mt.n) return null;
    const v = mt.v || {};
    return h('span', { title: `${mt.n}${mt.t ? ', starts ' + U.fmtDateTime(mt.t) : ''}${mt.lg ? ' · ' + String(mt.lg).toUpperCase() : ''} · the match's volume on the mirrored markets, every question of it, low-odds trading left out: ${P.fmtVol(v.d1)} in 24 hours, ${P.fmtVol(v.d7)} in 7 days (the cards of Meridian's app count its open questions between 1 and 99 % only)` },
      mt.n + (mt.t ? ' · ' + U.fmtWhen(mt.t) : ''));
  };
  /** The line under a question in the lists: its match, then its first tags */
  const qSub = (snap, c) => { const m = matchEl(snap, c), tags = (c.tags || []).slice(0, 4).join(' · '); return h('div.xs.dim', m, m && tags ? ' · ' : null, tags || null); };
  const volColTitle = (win) => `Volume on the mirrored Polymarket market (Kalshi for the questions from there) over the last ${winText(win)}, low-odds trading left out: the figure Meridian's app adds up over a group's questions on its list cards sorted ${win === '24h' ? 'Hot (24H Volume)' : 'Top (7D Volume)'}. A figure's tooltip has every trade, and the all-time volume its question page shows`;
  const PROB_TITLE = 'The chance of YES now as Meridian\'s app shows it: the midpoint of Polymarket\'s order book, rounded to a whole percent; until that has loaded, Polymarket\'s last price, else Meridian\'s own estimate, which stops moving once a game starts. Settled questions show their result';
  /** The address of a question: the Questions page with its dialog open */
  const questionUrl = (id) => '#/predict/questions?question=' + encodeURIComponent(id);
  /** A question: its chance now, then every prediction on it (from the snapshot's question file), each with all its legs: who bet,
   *  how much, at what odds, and where each leg stands, so a "won" leg can be read together with the rest of the combo.
   *  onClose: the reader closed it (the Questions page takes it out of the address). */
  async function openQuestion(c, ctx, onClose) {
    const id = qId(c); const view = qView(c);
    const chance = h('div.row.wrap', { style: { gap: '8px', marginBottom: '10px' } }), body = h('div', UI.loading('Loading predictions…'));
    const modal = UI.modal({ title: view.question || 'Question', body: h('div', view.settled ? null : chance, body), wide: true, onClose });
    const open = () => !ctx.signal.aborted && document.body.contains(body);
    // the chance with its age, asked again as long as the dialog is open; a settled question's result is in the line under it
    if (!view.settled) {
      const draw = () => { const x = probNow(c); U.replace(chance, x ? [probBar(x.p), h('span.small', 'Chance of YES'), h('span.dim.small', x.from + ', read ', U.agoEl(x.at))] : h('span.dim.small', 'No price for this question yet')); };
      const ask = () => R.load([id], { signal: ctx.signal, deep: false }).then(() => loadMids([id], ctx.signal)).then(() => { if (open()) draw(); }).catch(() => {});
      draw(); ask(); const stop = U.every(30000, () => (open() ? ask() : stop())); ctx.onCleanup(stop);
    }
    let file = null;
    // a file that could not be read is not one that is not written yet: said, with a Retry
    try { file = await P.snapshotFile('questions/' + id + '.json'); } catch (e) { U.replace(body, UI.error(e, () => { modal.close(); openQuestion(c, ctx, onClose); })); return; }
    if (!file) { U.replace(body, h('div.empty', 'No prediction detail for this question in the snapshot yet (it is written by the next snapshot run).')); return; }
    const preds = file.predictions.map(P.unslim);
    const legIds = Array.from(new Set(preds.flatMap((n) => n.picks.map((k) => k.id)).filter(Boolean)));
    // each leg's own state, also on decided predictions: a combo lost on one leg still has legs that went the bettor's
    // way or are open (stamping every leg with the prediction's result made an open question read "lost")
    const legState = (k, n) => { const o = legOutcome(k, n); return o ? h('span.xs', { class: TONE_TEXT[o.tone] || 'dim', title: o.text }, o.label) : h('span.dim.xs', '—'); };
    // a bettor who sold its position tokens (h in the file) was paid through the secondary market: no payout of its own to
    // claim, the buyer's instead. Decided: as of the verdict; undecided: before Meridian settled (the open chip says what
    // the legs did meanwhile)
    const soldChip = (n, before) => {
      const held = n.held == null ? 1 : n.held; if (!(held < 0.999)) return null;
      const all = held < 1e-6, part = U.fmtPct((1 - held) * 100, { dp: 0 }), pays = !n.decided || n.won || n.nd;
      return h('span.chip.amber', { title: (all ? 'The bettor sold its position tokens ' : `The bettor sold ${part} of its position tokens `) + before + (pays ? (all ? ': the payout is the buyer\'s to claim' : ': that share of the payout is the buyer\'s') : '') }, all ? 'cashed out' : part + ' cashed out');
    };
    const predState = (n) => {
      const sold = soldChip(n, n.decided ? 'before the verdict' : 'before Meridian settled');
      // undecided: as Meridian's app shows it, open until Meridian settles its legs, the source markets' verdict in the title
      const state = n.decided ? resultChip(n, false, n.held == null ? 1 : n.held) : undecidedChip(n, false, n.held == null ? 1 : n.held) || UI.chip('open', 'accent');
      return sold ? h('span', state, ' ', sold) : state;
    };
    // the mirrored Polymarket market's all-time volume, as the question's page in Meridian's app shows it ("$16.99M Vol";
    // a snapshot row from before it, or one the snapshot added from open predictions, has none)
    const vAll = P.questionVolume(c).all;
    const volEl = vAll ? h('span.small', { title: 'All-time volume on the mirrored Polymarket market, as the question\'s page in Meridian\'s app shows it' }, P.fmtVol(vAll) + ' Vol') : null;
    const render = () => { const st = R.state(view, id); U.replace(body,
      h('div.row.wrap', { style: { gap: '8px', marginBottom: st.sub ? '2px' : '10px' } }, R.chip(view, id), h('span.small', st.main || ''), h('span.grow'), volEl, h('span.dim.small', `${file.total} prediction${file.total > 1 ? 's' : ''} on this question${file.total > preds.length ? ' · newest ' + preds.length + ' shown' : ''}`),
        h('button.btn.sm.ghost', { type: 'button', dataset: { focusKey: 'question:link' }, title: 'A link that opens this question here', onclick: () => U.copyText(U.link(questionUrl(id)), 'Link copied') }, U.icon('copy'), 'Copy link'),
        h('a.btn.sm.ghost', { href: questionAppUrl(id), target: '_blank', rel: 'noopener', title: 'This question on Meridian Predict' }, U.icon('external'), 'Meridian Predict')),
      st.sub ? h('div.xs.dim', { style: { marginBottom: '10px' } }, st.sub) : null,
      h('div.card.tight', UI.table({ cols: [
        { key: 'b', label: 'Bettor', render: (n) => bettorLink(n.predictor) },
        { key: 't', label: 'Placed', render: (n) => h('span.dim', U.fmtDateTimeS(n.t)) },
        { key: 'legs', label: 'Legs', render: (n) => h('div', { style: { whiteSpace: 'normal', minWidth: '260px', maxWidth: '460px', lineHeight: '1.35' } }, n.picks.map((k) => h('div', { class: k.id === id ? 'bold' : '' }, sideChip(k.yes), ' ', k.q, ' ', legState(k, n)))) },
        { key: 's', label: 'Stake', num: true, render: stakeEl },
        { key: 'o', label: 'Odds', num: true, render: (n) => h('span', oddsPct(n.odds), h('span.dim.xs', ' ' + mult(n.multiple))) },
        // a loss pays the bettor nothing, as Meridian's app shows it ($0.00), the pool it missed in the tooltip
        { key: 'p', label: 'Pays', num: true, render: (n) => ((n.decided && !n.won && !n.nd) || appPending(n) === 'lost' ? h('span', { title: `Missed payout ${cents(n.pool)}: the stake plus the maker's collateral, which goes to the market maker` }, cents(0)) : usd(n.pool)) },
        { key: 'm', label: 'Maker', render: (n) => bettorLink(n.counterparty, 3) },
        { key: 'r', label: 'State', render: predState },
      ], rows: preds, phone: { wide: ['legs'] }, empty: 'No predictions', onRow: (n) => openPrediction(n, ctx) })),
      h('div.footer-note', { style: { textAlign: 'left' } }, 'A combo pays only if every leg resolves in the bettor\x27s favour; one leg resolved against it loses the whole stake even while the others are still open. The bold leg is this question. Click a prediction for its details.')); };
    render();
    if (legIds.length) R.load(legIds, { signal: ctx.signal, deep: false }).then(() => { if (!open()) return; render(); return R.load(legIds, { signal: ctx.signal, deep: true }); }).then(() => { if (open()) render(); }).catch(() => {});
    return modal;
  }

  // ---------- one prediction ----------
  const TONE_TEXT = { green: 'pos', red: 'neg', amber: 'amb' };   // a chip's colour as plain text
  /** Where one leg of a prediction stands for the bettor: Meridian's own result once it has settled the question, else
   *  the verdict (every leg of a won prediction went the bettor's way), else the source market as far as it has loaded.
   *  { label, tone, text }, or null when nothing is known. */
  function legOutcome(k, n) {
    const res = (v, where) => (v === 'void'
      ? { label: '50/50 · a loss', tone: 'amber', text: 'resolved 50/50 ' + where + ': Meridian settles that as a loss for the bettor' }
      : { label: v === !!k.yes ? 'won' : 'lost', tone: v === !!k.yes ? 'green' : 'red', text: 'resolved ' + (v ? 'YES' : 'NO') + ' ' + where });
    if (k.settled && (k.nonDecisive || k.resolvedToYes === true || k.resolvedToYes === false)) return res(k.nonDecisive ? 'void' : k.resolvedToYes, 'on Meridian');
    // a win whose question Meridian has not settled (0x73f05a88…, the $1 test against 0x3106…: Flamengo's league title,
    // paid ten minutes after the bet while the market runs to December): paid, but no result for the leg itself
    if (n.won && !k.settled && !n.partial) return { label: 'paid as won', tone: 'green', text: 'Meridian resolved and paid this prediction as won, but has not settled this question' };
    if (n.won) return { label: 'won', tone: 'green', text: 'the prediction won, so every leg went the bettor\'s way' };
    if (!k.id) return null;
    const st = R.state({ end: k.endTime, settled: false, question: k.q }, k.id);
    if (st.code === 'resolved') { const y = R.resolvedYes(st.m); if (y === true || y === false || y === 'void') return res(y, 'on Polymarket, not settled on Meridian yet'); }
    if (n.decided && !st.m) return null;   // source market not loaded (yet)
    return { label: st.chip[0], tone: st.chip[1], text: st.main + (st.sub ? ' · ' + st.sub : '') };
  }
  /** A leg that went against the bettor (resolved against its pick, or 50/50): Meridian's result, else the source market's. */
  const legAgainst = (k) => {
    if (k.settled && (k.nonDecisive || k.resolvedToYes === true || k.resolvedToYes === false)) return k.nonDecisive || k.resolvedToYes !== !!k.yes;
    const m = k.id ? R.get(k.id).m : null; if (!m || !(m.closed || m.uma === 'resolved')) return false;
    const y = R.resolvedYes(m); return y === 'void' || ((y === true || y === false) && y !== !!k.yes);
  };
  /** Where an undecided prediction stands from its legs: 'lost' once any leg went against the bettor (Meridian's result,
   *  else the source market's, 50/50 included), 'won' once every leg went its way, else null. Not Meridian's app's status
   *  (appPending: Meridian's own legs only), so it is said in titles only (sourceNote). */
  const pendingVerdict = (n) => {
    if (!n || n.decided || !n.picks.length) return null;
    if (n.picks.some(legAgainst)) return 'lost';
    if (n.partial || n.firstLegOnly || n.picks.length < n.legs) return null;   // a record holding only its first leg cannot show every leg won
    const legWon = (k) => {
      if (k.settled && !k.nonDecisive && (k.resolvedToYes === true || k.resolvedToYes === false)) return k.resolvedToYes === !!k.yes;
      const m = k.id ? R.get(k.id).m : null; if (!m || !(m.closed || m.uma === 'resolved')) return false;
      const y = R.resolvedYes(m); return (y === true || y === false) && y === !!k.yes;
    };
    return n.picks.every(legWon) ? 'won' : null;
  };
  const appPending = P.appPending;
  /** Its chip (pv from appPending: Meridian's own legs); asMaker: from the maker's side, whose result is the bettor's turned round. */
  // (the title by pv, what happened on Meridian: a maker's page showed "won" over a leg settled against the bettor with
  // the title "Every leg has settled in the bettor's favour")
  const pendingChip = (pv, asMaker) => {
    const title = pv === 'lost' ? 'A leg has settled against the bettor on Meridian; the prediction itself is not settled yet' : 'Every leg has settled in the bettor\'s favour on Meridian; the prediction itself is not settled yet';
    return (pv === 'lost') !== !!asMaker ? h('span.chip.red', { title }, 'lost · awaiting settlement') : h('span.chip.green', { title }, 'won · awaiting settlement');
  };
  /** What the source markets already say about an undecided prediction Meridian still shows as open (pendingVerdict where
   *  appPending has nothing), from one side, for a title: the site no longer shows it as lost or won (the app does not). */
  // held: the share of the position tokens the bettor still holds (the rest sold on the secondary market)
  const sourceNote = (pv, n, asMaker, held = 1) => {
    const all = !asMaker && held != null && held <= 1e-6, part = !asMaker && !all && held != null && held < 0.999;
    return pv === 'lost'
      ? `On Polymarket a leg has already resolved against the bettor's pick (50/50 counts as a loss on Meridian), so ${asMaker ? 'the market maker wins' : all ? 'the tokens the bettor sold lose their value: the bettor\'s result was fixed by the sale' : part ? 'the bettor loses the share still held (the result on the share sold was fixed by the sale)' : stakeNote(n) ? 'the stake is lost' : 'the bettor loses the stake'} once Meridian settles that leg. Until then Meridian's app shows the prediction as open.`
      : `Every leg has resolved in the bettor's favour on Polymarket, so it pays ${cents(n.pool)} ${asMaker ? 'to the bettor ' : all ? 'to whoever holds the tokens the bettor sold ' : part ? '(to the bettor for the share still held, to the buyers for the rest) ' : ''}once Meridian settles them. Until then Meridian's app shows the prediction as open.`;
  };
  /** An undecided prediction's chip as Meridian's app shows it: Meridian's own legs' verdict (pendingChip), else open, with
   *  the source markets' verdict, if any, in its title; null when there is neither (the caller's own open chip). */
  const undecidedChip = (n, asMaker, held) => { const av = appPending(n); if (av) return pendingChip(av, asMaker); const pv = pendingVerdict(n); return pv ? h('span.chip.accent', { title: sourceNote(pv, n, asMaker, held) }, 'open') : null; };
  /** When a leg was settled: Meridian's own settlement time, else its source market's resolution once loaded, else its
   *  listed end (which can be a day late: a price question about Sep 28 is listed to end on the 29th). */
  const legTime = (k) => { if (k.settledAt) return k.settledAt; const m = k.id ? R.get(k.id).m : null; return (m && (m.resolvedAt || m.closedAt)) || U.num(k.endTime) || null; };
  /** When a decided prediction was settled, for display, never when its payout was claimed; null when it cannot be told.
   *  Meridian's leg settlement times where the record has them (P.legVerdictAt), else the snapshot's time, else: a win
   *  dates from its last leg, a loss from the first leg that went against the bettor (its other legs may run for weeks),
   *  never after the claim. An estimate before the bet (a listed end from before it, as on 0x73f05a88…) dates nothing. */
  const decidedTime = (n) => {
    if (!n.decided) return null;
    const exact = P.legVerdictAt(n) || n.decidedAt; if (exact) return exact;
    const times = (n.won ? n.picks : n.picks.filter(legAgainst)).map(legTime).filter(Boolean);
    if (!times.length) return null;
    const at = n.won ? Math.max(...times) : Math.min(...times);
    if (at < U.num(n.t)) return null;   // only a listed end from before the bet: nothing dates the verdict
    return Math.min(at, n.settledAt || Infinity, U.now());
  };
  /** The bettor's hold on its position tokens: the share it still held at the verdict and its own result with the sale,
   *  from the caller's ledger (opts.held / opts.ledgerPnl: a bettor page) or the record's (the snapshot's h / lp). */
  function ownership(n, opts = {}) {
    const held = opts.held != null ? opts.held : n.held != null ? n.held : 1;
    const soldAll = held < 1e-6;
    return { held, ownPnl: opts.ledgerPnl != null ? opts.ledgerPnl : n.tradedPnl, soldAll, soldPart: !soldAll && held < 0.999, soldPct: U.fmtPct((1 - held) * 100, { dp: 0 }) };
  }
  /** A question the snapshot has a file for (money still on it, then those of the most recently settled
   *  predictions): its row. */
  const qRows = new WeakMap();
  const snapQuestion = (id) => { const s = P._snap; if (!id || !s || !s.questionsWithOi) return null; let m = qRows.get(s); if (!m) { m = new Map(s.questionsWithOi.map((q) => [q.id, q])); qRows.set(s, m); } return m.get(id) || null; };
  /**
   * One prediction in a dialog, opened from any list of predictions: the result, stake, odds and payout, both sides,
   * every leg and where it stands, and the way on to the bettor's account. opts.here: the wallet whose page this is
   * (no button back to it); opts.traded: the caller's ledger says its position tokens were traded (a live record carries
   * no such mark: its pick configuration id is always set, traded or not; a snapshot record's pcTraded is the mark).
   */
  function openPrediction(x, ctx, opts = {}) {
    let n = P.full(x);
    const body = h('div');
    const first = n.picks[0] ? n.picks[0].q : '';
    const modal = UI.modal({ title: n.legs > 1 ? `${n.legs}-leg combo` : first || 'Prediction', body, wide: true });
    const open = () => !ctx.signal.aborted && document.body.contains(body);
    const legView = (k) => { const q = snapQuestion(k.id); return q ? qView(q) : { end: k.endTime, settled: !!k.settled, yes: k.resolvedToYes, nd: !!k.nonDecisive, question: k.q }; };
    if (P._snap && !P._snap.questionsWithOi && P._snap.questionsFile) P.loadQuestions().then(() => { if (open()) render(); }).catch(() => {});
    const render = () => {
      const payout = cents(n.pool), stake = cents(n.stake), paidBy = stakeNote(n);   // (who gets a sponsor's part back in a void is not known)
      // the bettor's position tokens: the share it still held at the verdict and its own result, the sale included (from
      // the caller's ledger, else the snapshot's); a bettor who sold them does not collect the payout
      const { held, ownPnl, soldAll, soldPart, soldPct } = ownership(n, opts);
      // undecided, but the legs Meridian has settled already tell (a leg went against the bettor, or every leg its way), as
      // Meridian's app reads them (appPending); a verdict on the source markets alone leaves it open, as in the app, and
      // is said in the chip's title (undecidedChip)
      const pv = appPending(n);
      const lostNow = (n.decided && !n.won && !n.nd) || pv === 'lost';   // the bettor's, as the app shows it: Loss
      // one wallet on both sides: it nets to zero and is left out of every Predict figure (P.selfMatch)
      const self = P.selfMatch(n);
      // the result chip says won or lost; the sentence says what was paid, never "won <payout>" (the slip page and the
      // cards call the net result "won")
      const what = !n.decided
        ? (pv === 'lost' ? 'lost: a leg has settled against the bettor\'s pick on Meridian; the prediction itself is not settled yet'
          : pv === 'won' ? `every leg has settled in the bettor's favour on Meridian: it pays ${payout} on a ${stake} stake once the prediction is settled`
            : `pays ${payout} on a ${stake} stake if ${n.legs > 1 ? 'every leg wins' : 'it wins'}`)
          + (soldAll ? (pv === 'lost' ? ' · the bettor has sold its tokens' : ', to whoever holds its tokens: the bettor sold them') : soldPart ? ` · the bettor has sold ${soldPct} of its tokens on these picks` : '')
        : n.won ? `${payout} paid on a ${stake} stake` + (soldAll ? ' · the bettor had sold its tokens: the payout goes to the buyer' : soldPart ? ` · the bettor had sold ${soldPct} of its tokens on these picks` : '')
          : n.nd ? (paidBy ? 'void: the stake is paid back' : 'void: the stake goes back to the bettor')
            : `lost the ${stake} stake to the market maker` + (soldAll ? ' · the bettor had sold its tokens before the verdict' : soldPart ? ` · the bettor had sold ${soldPct} of its tokens on these picks` : '');
      const decidedAt = decidedTime(n);
      const kv = (k, v) => (v == null ? null : [h('div.k', k), h('div', v)]);
      const who = (a) => h('div.row', { style: { gap: '6px' } }, bettorLink(a, 6), U.copyBtn(a));
      const traded = opts.traded || n.pcTraded || opts.held != null || n.held != null;
      // the bettor made no sale of its own: its ledger share is known and whole, or it has no ledger entry on these picks
      // (its own bettor page found none; a snapshot record carries h whenever the bettor traded, in the question and
      // wallet files too)
      const keptAll = traded && !soldAll && !soldPart && (opts.held != null || n.held != null || (opts.here ? opts.here === n.predictor : true));
      // a one-off counterparty (P.MAKER_MIN) is no market maker; without the snapshot (a slip page opened directly) the
      // plain 'Counterparty' is never wrong
      const makerRow = P._snap && P._snap.agg ? P._snap.agg.makers.find((r) => r.address === n.counterparty) : null;
      // claimed or not: where the winner's token balance is known (n.toClaim: its own wallet page, or a snapshot that read
      // the balances), by that, as Meridian's app counts a payout to claim (0x67b3…: settled on Meridian, its 1,055.18
      // winning tokens still held: not claimed); else by the API's settled flag
      const tc = n.toClaim != null && !n.nd ? n.toClaim : null;
      const claimedAt = n.settled && n.settledAt ? U.fmtDateTime(n.settledAt) : null;
      U.replace(body,
        h('div.row.wrap', { style: { gap: '8px', marginBottom: '12px' } }, (!n.decided && undecidedChip(n, false, held)) || resultChip(n, false, held), h('span', U.capitalize(what)), h('span.grow'),
          // an open slip can be copied: Meridian's page for it (Add To Slip), under the site's referral code
          slipOpen(n) ? h('a.btn.sm.primary', { href: P.meridianSlipUrl(n.id), target: '_blank', rel: 'noopener', title: 'Opens this slip on Meridian Predict: press Add To Slip there, choose your amount and place it' }, U.icon('external'), 'Copy slip to Meridian') : null,
          n.predictor && n.predictor !== opts.here ? h('a.btn.sm', { class: slipOpen(n) ? '' : 'primary', href: bettorUrl(n.predictor), title: 'Every prediction of this bettor, its PnL and open positions' }, U.icon('account'), 'Open bettor\'s account') : null,
          P.isPredictionId(n.id) && !n.partial ? h('button.btn.sm.ghost', { type: 'button', title: 'A link that shows this slip\'s card in Discord, X, Telegram…, and the card as an image', onclick: () => shareSlip(n) }, U.icon('share'), 'Share') : null,
          P.isPredictionId(n.id) ? h('a.btn.sm.ghost', { href: '#/predict/p/' + n.id.toLowerCase(), title: 'This prediction on its own slip page' }, U.icon('ticket'), 'Slip page') : null,
          n.tx ? h('a.btn.sm.ghost', { href: U.explorerTx(n.tx), target: '_blank', rel: 'noopener', title: 'The transaction that placed it' }, U.icon('external'), 'Transaction') : null),
        h('div.stats', { style: { marginBottom: '14px' } },
          UI.stat('Stake', stake, paidBy || undefined),
          // a loss pays the bettor nothing: $0.00, as Meridian's app shows a lost prediction's payout, the pool it missed in
          // the tooltip (decided, or lost on a leg Meridian has settled)
          lostNow ? UI.stat('Payout', h('span', { title: `Missed payout ${payout}: the stake plus the maker's collateral, which ${n.decided ? 'went' : 'goes'} to the market maker` }, cents(0)), n.decided ? 'the pool went to the market maker' : 'the pool goes to the market maker')
            : UI.stat('Payout', payout, n.decided ? (n.won ? (soldAll ? 'to the token buyer' : soldPart ? `${U.fmtPct(held * 100, { dp: 0 })} to the bettor` : 'to the bettor') : 'split back') : 'if it wins'),
          UI.stat('Odds', oddsPct(n.odds), mult(n.multiple) + ' the stake'),
          // a self-match moves no money: the wallet's two sides cancel out
          self ? UI.stat('Wallet PnL', cents(0), n.decided ? 'bettor ' + cents(n.pnl, { sign: true }) + ', maker ' + cents(P.makerPnl(n), { sign: true }) + ': the same wallet' : 'the same wallet on both sides')
            : ownPnl != null && (n.decided || soldAll || soldPart) ? UI.stat(n.decided ? 'Bettor PnL' : 'Bettor PnL so far', cents(ownPnl, { sign: true }), 'incl. selling its tokens · ' + (n.decided ? cents(n.pnl, { sign: true }) + ' had it kept them' : pv === 'lost' ? cents(-P.ownStake(n), { sign: true }) + ' had it kept them' : cents(n.cp + (n.sponsored || 0), { sign: true }) + ' had it kept them and won'), U.pnlClass(ownPnl))
              : n.decided ? UI.stat('Bettor PnL', cents(n.pnl, { sign: true }), n.won ? (paidBy ? 'payout − its own part of the stake' : 'payout − stake') : paidBy && !n.nd ? (P.ownStake(n) < 0.005 ? 'none of the stake was its own' : 'its own part of the stake') : null, U.pnlClass(n.pnl))
                // lost on its legs, only the settlement pending: what the bettor stands to lose, not what it could win
                : pv === 'lost' ? UI.stat('Bettor PnL', cents(-P.ownStake(n) * held || 0, { sign: true }), (held < 0.999 ? 'on the tokens it still holds, ' : '') + 'once the prediction is settled', 'neg')
                  : UI.stat('To win', cents((n.cp + (n.sponsored || 0)) * held, { sign: true }), held < 0.999 ? 'on the tokens it still holds' : 'the maker\'s collateral' + (paidBy ? ' and the sponsor\'s part of the stake' : '')),
          UI.stat('Vig', n.vig == null || self ? '—' : pp(n.vig), self ? 'not counted: one wallet on both sides' : n.unpriced ? 'priced with the next snapshot' : 'odds vs the source market at bet time' + (n.sameEvent ? ' · some legs on one match or asset' : ''))),
        h('div.kv', { style: { marginBottom: '14px' } },
          kv('Bettor', who(n.predictor)), kv(makerRow && P.isMarketMaker(makerRow.n) ? 'Market maker' : 'Counterparty', n.counterparty ? who(n.counterparty) : null),
          kv('Note', self ? 'Self-matched: the same wallet is the bettor and the market maker, so it nets to zero. It is left out of the Predict figures (totals, leaderboards, vig, the wallet\'s own page and the Questions page).'
            : n.privateTaker ? privateWhy('it') + ' So it is left out of the totals, the leaderboards and the vig; it counts on the wallet\'s own page.' : null),
          kv('Placed', U.fmtDateTimeS(n.t) + ' · ' + U.fmtAgo(n.t)),
          kv('Settled', decidedAt ? h('span', { title: 'When the slip settled on Meridian, claimed or not: a win when its last leg settled, a loss when the first leg settled against the bettor (each leg at Meridian\'s own settlement time where known, else its Polymarket resolution or listed end)' }, U.fmtDateTime(decidedAt)) : null),
          n.won || n.nd ? kv('Paid out', tc === true ? 'not claimed yet' + (claimedAt ? ` (settled on Meridian ${claimedAt}, the winning tokens still held)` : '')
            : tc === false ? (claimedAt ? 'claimed ' + claimedAt : soldAll ? 'the buyer\'s to claim' : 'claimed: the bettor no longer holds the winning tokens')
              : claimedAt ? 'claimed ' + claimedAt : n.unclaimed ? (soldAll ? 'the buyer\'s to claim' : 'not claimed yet') : null)
            : kv('Claimed', tc === true ? 'not yet by the market maker' : claimedAt ? 'by the market maker, ' + claimedAt : tc === false ? 'by the market maker' : null),
          kv('Category', n.cat || null),
          kv('Secondary market', soldAll ? 'the bettor sold all its position tokens before the verdict' : soldPart ? `the bettor sold ${soldPct} of its position tokens before the verdict`
            : !traded ? null
              : keptAll ? 'other wallets traded position tokens on these picks; this bettor sold none of its own'
                // the bettor's own trading is not known here (a maker's page): a lost prediction has no payout to share
                : n.decided && !n.won ? 'position tokens on these picks changed hands before the verdict'
                  : 'position tokens on these picks changed hands before the verdict, so part of the payout may have gone to a buyer')),
        h('div.card.tight', UI.table({ cols: [
          { key: 's', label: 'Pick', render: (k) => sideChip(k.yes) },
          { key: 'q', label: n.legs > 1 ? 'Leg' : 'Question', render: (k) => { const q = snapQuestion(k.id); return h('div', { style: { whiteSpace: 'normal', minWidth: '220px', maxWidth: '520px', lineHeight: '1.3' } },
            // a plain click opens the question's dialog here; a new tab or a copied link opens it on the Questions page
            q ? h('a', { href: questionUrl(k.id), title: 'Every prediction on this question', onclick: (e) => { if (e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return; e.preventDefault(); openQuestion(q, ctx); } }, k.q) : k.q,
            // a settled leg dates from its settlement; an open one shows the end Meridian lists, which is no betting
            // cutoff (Meridian has taken bets after it) and can be long before the question resolves
            k.settled ? h('div.xs.dim', 'settled on Meridian' + (k.settledAt ? ' ' + U.fmtDateTime(k.settledAt) : '')) : k.endTime ? h('div.xs.dim', 'listed end ' + U.fmtDateTime(k.endTime)) : null); } },
          { key: 'c', label: 'Category', render: (k) => k.cat || '—' },
          { key: 'p', label: 'Source at bet', num: true, title: 'The source market\'s probability (Polymarket\'s, or Kalshi\'s for a question mirrored from there) for this pick when the bet was placed', render: (k) => pct(k.fairAtBet, 1) },
          { key: 'r', label: 'Result', title: 'Meridian\'s result once it has settled the question, before that the source market\'s', render: (k) => { const o = legOutcome(k, n); return h('div.row', { style: { gap: '4px', flexWrap: 'nowrap' } },
            o ? h('span.chip', { class: o.tone, title: o.text }, o.label) : h('span.dim', '—'),
            k.id ? h('button.btn.sm.icon.ghost', { title: 'Resolution details', onclick: (e) => { e.stopPropagation(); R.openDetails(legView(k), k.id, { appUrl: questionAppUrl(k.id) }); } }, U.icon('info')) : null); } },
        ], rows: n.picks, empty: 'No legs' })),
        n.partial ? h('div.xs.dim', { style: { marginTop: '8px' } }, `Loading the other ${n.legs > 1 ? 'legs' : 'details'} from the snapshot…`) : n.firstLegOnly ? h('div.xs.dim', { style: { marginTop: '8px' } }, `Only the first of its ${n.legs} legs is in this snapshot.`) : null,
        h('div.footer-note', { style: { textAlign: 'left' } }, 'Odds = stake ÷ payout, and the payout is the stake plus the market maker\'s collateral. A combo pays only if every leg resolves in the bettor\'s favour; a leg that resolves 50/50 counts as a loss on Meridian.'));
    };
    // every leg's source market (details button, and the state of the legs Meridian has not settled yet)
    const loadLegs = () => {
      const ids = Array.from(new Set(n.picks.map((k) => k.id).filter(Boolean))); if (!ids.length) return;
      const deep = n.picks.filter((k) => k.id && !k.settled && !n.won).map((k) => k.id);
      R.load(ids, { signal: ctx.signal, deep: false }).then(() => { if (!open()) return; render(); return deep.length ? R.load(deep, { signal: ctx.signal, deep: true }) : null; }).then(() => { if (open()) render(); }).catch(() => {});
    };
    render(); loadLegs();
    if (n.partial) {
      // the bettor's file has the whole record; without it the dialog says what it lacks rather than loading forever
      const done = (s) => { n = s ? P.unslim(s) : Object.assign({}, n, { partial: false, firstLegOnly: n.legs > 1 }); if (open()) { render(); if (s) loadLegs(); } };
      if (!U.isAddress(n.predictor)) done(null);
      else P.snapshotFile('bettors/' + n.predictor + '.json', { signal: ctx.signal }).then((f) => done(f && (f.predictions || []).find((p) => p.id === n.id))).catch((e) => { if (!isAbort(e)) done(null); });
    }
    return modal;
  }

  // =====================================================================
  // Slip page: #/predict/p/<predictionId>, Meridian's own path (index.html sends /predict/p/<id> here, so a link from
  // the app works with the domain swapped). One prediction as a card, and a way to copy it into Meridian Predict under
  // the site's referral code: Meridian's page for the prediction, whose Add To Slip adds the same picks to the
  // visitor's bet slip.
  // =====================================================================
  /** A leg this page no longer offers to copy: past the end time Meridian lists for it (no betting cutoff: Meridian has
   *  taken bets after it, but the page stops there), settled on Meridian, or its source market closed. */
  const legClosed = (k, now) => (!!k.endTime && k.endTime <= now) || !!k.settled || !!(k.id && R.get(k.id).m && R.get(k.id).m.closed);
  /** Does this page still offer to copy the slip: undecided, with no leg past its listed end time, settled or closed. */
  function slipOpen(n) { const now = U.now(); return !!n && !n.decided && !n.partial && !!n.picks.length && !n.picks.some((k) => legClosed(k, now)); }
  /** A leg whose game has finished (Polymarket's game feed): its result is known though Meridian may still take bets. */
  const gameOver = (k) => { const m = k.id ? R.get(k.id).m : null; return !!(m && m.ended); };
  /** An idea worth showing: the slip is still offered and none of its games has finished. */
  const ideaOpen = (n) => slipOpen(n) && !n.picks.some(gameOver);
  /** One prediction by id: the snapshot's lists in memory while they are fresh (tape, big wins), else its file
   *  slips/<first two hex digits>.json. { n, builtAt, unavailable }: n null with a file read means it is not in the
   *  snapshot; unavailable means the file could not be read (not published yet, a network error). */
  async function findPrediction(id, signal) {
    id = String(id).toLowerCase();
    const a = P._snap && P._snap.agg;
    const row = a && [].concat(a.bigWins || [], a.tape || []).find((x) => String(x.id).toLowerCase() === id);
    const mem = row ? { n: P.full(row), builtAt: P._snap.builtAt } : null;
    if (mem && U.since(P._snapAt) < 60000) return mem;
    let f = null;   // a missing file comes back as the SPA's index.html (status 200): not JSON, so unavailable as well
    try { const r = await fetch(P.SNAPSHOT_BASES[0] + 'slips/' + id.slice(2, 4) + '.json', { cache: 'no-cache', signal }); if (r.ok) f = await r.json(); } catch (e) { if (isAbort(e)) throw e; }
    if (!f || !f.slips || typeof f.slips !== 'object') return mem || { n: null, builtAt: null, unavailable: true };
    const rec = Object.prototype.hasOwnProperty.call(f.slips, id) ? f.slips[id] : null;
    // slip files carry no build time of their own: theirs is the snapshot's (predict-status.json, P.snapshotAt)
    const builtAt = f.builtAt || await P.snapshotAt();
    return rec ? { n: P.full(rec), builtAt } : mem || { n: null, builtAt };
  }
  /** The pick's chance now, { p, live }: 1 or 0 once its question is settled on Meridian (a 50/50 is a loss) or resolved
   *  on Polymarket; else the order book's midpoint as Meridian's app shows it (midNow, while fresh), else Polymarket's
   *  last price once loaded and open; else (live false) the snapshot's estimate (k.ep, Meridian's estimatedPrice, which
   *  freezes once a game starts). none: Polymarket has no market for the question (a Kalshi one, R.get's m null): the
   *  estimate is all there will be, not something waiting for Polymarket to load. */
  const pickNow = (k) => {
    if (k.settled && (k.nonDecisive || k.resolvedToYes === true || k.resolvedToYes === false)) return { p: !k.nonDecisive && k.resolvedToYes === !!k.yes ? 1 : 0, live: true };
    const m = k.id ? R.get(k.id).m : null;
    if (m && (m.closed || m.uma === 'resolved')) { const y = R.resolvedYes(m); if (y === 'void') return { p: 0, live: true }; if (y === true || y === false) return { p: y === !!k.yes ? 1 : 0, live: true }; }
    if (m && m.kalshi && !m.closed && m.prices.length) return { p: k.yes ? m.prices[0] : 1 - m.prices[0], live: false, kalshi: true };
    const mid = midNow(k.id);
    const live = mid != null || !!(m && m.prices && m.prices.length && Number.isFinite(m.prices[0]) && !m.closed);
    const yes = mid != null ? mid : live ? m.prices[0] : k.ep;
    return { p: yes == null ? null : k.yes ? yes : 1 - yes, live, none: !live && !!k.id && m === null };
  };
  const pickProb = (k) => pickNow(k).p;
  /** Whether pickProb has the leg's result or Polymarket's live price, not the snapshot's estimate. */
  const pickLive = (k) => pickNow(k).live;
  /** No Polymarket market for the leg (pickNow none): its chance is Meridian's own estimate, for good */
  const pickNone = (k) => !!pickNow(k).none;
  /** A Kalshi question's leg: its chance is Kalshi's as of the snapshot (pickNow kalshi). */
  const pickKalshi = (k) => !!pickNow(k).kalshi;
  /** A position's chance from its legs' stored estimates, a settled leg counting as won or lost; null while a leg has none. */
  const legNow = (k) => (k.settled ? (!k.nonDecisive && k.resolvedToYes === !!k.yes ? 1 : 0) : k.ep == null ? null : k.yes ? k.ep : 1 - k.ep);
  const winProb = (picks) => (picks.length && picks.every((k) => legNow(k) != null) ? picks.reduce((p, k) => p * legNow(k), 1) : null);
  // live false: Polymarket has not answered (yet), so the chance is Meridian's estimate from the snapshot (pickNow)
  const gauge = (p, live, none, kalshi) => h('span.gauge-wrap', { title: kalshi ? 'Kalshi, as of the Predict snapshot: the chance of this pick (the middle of its YES bid and ask, else its last price)' : none ? 'Meridian\'s estimate: no Polymarket market for this question, and no Kalshi one in the snapshot' : live ? 'Polymarket now: the chance of this pick (its order book\'s midpoint, as Meridian\'s app shows it, once loaded)' : 'Meridian\'s estimate from the snapshot (Polymarket not loaded)' }, h('i.gauge', { style: { background: `conic-gradient(var(--green) ${Math.round(U.clamp(p, 0, 1) * 360)}deg, var(--bg-5) 0)` } }), pct(p, 0));
  const slipHowTo = () => h('div.slip-note', 'Copying opens this slip on Meridian Predict. Press ', h('b', 'Add To Slip'), ' there: its picks join whatever is already in your Meridian slip (clear that first to place exactly this one). Choose your amount and place it; Meridian\'s market makers quote fresh odds, so yours can differ from the ones locked here.');
  const slipBrand = () => h('span.slip-brand', 'Meridian', h('span', 'DataHub'));

  async function mountSlip(body, route, ctx) {
    MD.setTopbar('Predict · Slip');
    const id = route.path.split('/')[3] || '';
    if (!id) { U.replace(body, slipForm()); return; }
    // the sharer's code, from a slip link shared with it (this slip's Meridian buttons): kept for this tab's visit of the
    // slip (a reload keeps it) and taken out of the address, so the page's address, copied and passed on by someone who
    // did not add a code of their own, carries the site's code rather than the sharer's
    const refKey = 'md.slipRef.' + String(id).toLowerCase();
    let ref = U.refCode(route.params.r);
    MD.router.shareAs(ctx, (r) => (r.path === route.path && !Object.keys(r.params).length && P.isPredictionId(id) ? MD.api.shareUrl('s', id) : null));
    if (route.params.r != null) { if (ref) { try { sessionStorage.setItem(refKey, ref); } catch (_) {} } MD.router.setParams({ r: null }, { silent: true }); }
    else { try { ref = U.refCode(sessionStorage.getItem(refKey)); } catch (_) { ref = null; } }
    if (!P.isPredictionId(id)) { U.replace(body, h('div.card', h('div.error', 'That is not a prediction id. A slip link ends in 0x and 64 hex digits, as in app.meridian.xyz/predict/p/0x…')), slipForm()); return; }
    U.replace(body, loadingCard('Loading the slip…'));
    let found;
    try { found = await findPrediction(id, ctx.signal); } catch (e) { if (!isAbort(e)) U.replace(body, UI.error(e, () => MD.router.reload())); return; }
    if (ctx.signal.aborted) return;
    if (!found.n) {
      // not in the snapshot (placed since it was built, a launch-day test the builder leaves out, or no prediction at
      // all: nothing here checks that the id exists), or the snapshot's slip file could not be read: Meridian's own
      // page can open it either way, if it is a real prediction
      U.replace(body, h('div.slip-wrap', h('div.slip',
        h('div.slip-head', slipBrand(), h('span.grow'), UI.chip(found.unavailable ? 'slip files unavailable' : 'not in the snapshot', 'amber')),
        h('p.muted', { style: { margin: 0 } }, found.unavailable
          ? 'The snapshot\'s slip files could not be read just now (they are published with the snapshot every 30 minutes). Try again in a moment, or open the slip on Meridian:'
          : `This prediction id is not in the published snapshot${found.builtAt ? ' (built ' + U.fmtAgo(found.builtAt) + ', refreshed every 30 minutes)' : ''}. A prediction placed since then appears with the next snapshot (launch-day test predictions are left out). If the id is a real prediction, Meridian's own page shows it:`),
        h('a.btn.primary.slip-copy', { href: P.meridianSlipUrl(id, ref), target: '_blank', rel: 'noopener' }, U.icon('external'), 'Open the slip on Meridian Predict'),
        found.unavailable ? h('div.slip-actions', h('button.btn.sm', { type: 'button', onclick: () => mountSlip(body, route, ctx) }, 'Try again')) : null,
        slipHowTo())));
      return;
    }
    renderSlip(body, found.n, found.builtAt, ctx, ref);
  }

  /** The share dialog of a slip (js/flex.js FX.card): its card drawn here, and the /s/<id> link, which unfurls into the
   *  same card once the deploy has made it (js/cards.js slipCardWanted). */
  function shareSlip(n) {
    const K = MD.cards.make({ U, P }), st = K.slipState(n), id = String(n.id).toLowerCase();
    const combo = n.legs > 1 ? `${n.legs}-leg combo` : 'single';
    // a bettor who traded its tokens did not make payout − stake (the card shows its own result), and a self-match made
    // nothing; "pays", not "to win": the dialog's "To win" is the profit, this is the payout
    const post = P.selfMatch(n) ? `A ${mult(n.multiple)} ${combo} on Meridian Predict, self-matched (one wallet on both sides)`
      : st === 'won' ? (n.tradedPnl != null ? `A ${mult(n.multiple)} ${combo} that won on Meridian Predict` : `Won ${usd(n.pnl, { sign: true })} on a ${usd(n.stake)} ${combo}${stakeNote(n) ? ` (${stakeNote(n)})` : ''} on Meridian Predict (${mult(n.multiple)})`)
        : st === 'open' && appPending(n) !== 'lost' ? `A ${usd(n.stake)} ${combo} at ${mult(n.multiple)} on Meridian Predict: pays ${usd(n.pool)} ${appPending(n) ? 'once it is settled, every leg won' : n.legs > 1 ? 'if every leg wins' : 'if it wins'}`
          : `A ${mult(n.multiple)} ${combo} on Meridian Predict`;
    const priv = n.privateTaker && !P.selfMatch(n) ? ', taken only by a private wallet' : '';
    return MD.flex.card({ title: 'Share this slip', alt: K.slipText(n).title, draw: (fontCss) => K.slipSvg(n, { fontCss }), fname: `meridian-slip-${id.slice(2, 10)}.png`,
      shareUrl: MD.api.shareUrl('s', id), refField: true, refDefault: MD.api.REF, card: 'cards/s/' + id + '.png', expected: K.slipCardWanted(n), postText: post + priv });
  }

  function renderSlip(body, n, builtAt, ctx, ref) {
    const wrap = h('div.slip-wrap');
    U.replace(body, wrap);
    const render = () => {
      const now = U.now(), open = slipOpen(n), own = ownership(n);
      const closed = n.picks.filter((k) => legClosed(k, now)).length;
      const kind = n.legs > 1 ? `${n.legs}-leg combo` : 'single';
      // undecided, but the legs Meridian has settled already tell (a leg went against the bettor, or every leg its way), as
      // Meridian's app reads them (appPending); a verdict on the source markets alone leaves the slip live, as in the app
      // (its "Live Combo"), and is said in the titles (src); one wallet on both sides (P.selfMatch)
      const pv = appPending(n), self = P.selfMatch(n);
      const src = !n.decided && !pv ? pendingVerdict(n) : null, srcTitle = src ? sourceNote(src, n, false) : null;
      // a slip past a leg's listed end is no longer offered here, but nothing says Meridian stopped taking bets on it:
      // it awaits its result, it is not "closed"
      const state = n.decided ? (n.won ? UI.chip(own.soldAll ? 'won · sold' : 'won · ' + kind, 'green') : n.nd ? UI.chip('void', 'amber') : UI.chip(own.soldAll ? 'lost · sold' : 'lost · ' + kind, 'red'))
        : pv ? pendingChip(pv) : src ? h('span.chip.accent', { title: srcTitle }, 'live · ' + kind)   // the app's "Live Combo"
          : UI.chip(open ? 'live · ' + kind : 'awaiting result · ' + kind, open ? 'accent' : 'amber');
      const stake = `${cents(n.stake)} stake` + (stakeNote(n) ? ` (${stakeNote(n)})` : '');
      // the result: what the bettor made once decided (its own, where it sold its position tokens), else what it pays
      const pnl = own.ownPnl != null ? own.ownPnl : n.pnl;
      // only a win has a payout for the token buyer (on a loss nobody is paid on the bettor's side; who bought the tokens,
      // often the maker itself, is not said)
      const sold = own.soldAll ? (!n.decided ? ' · the bettor has sold its tokens' : n.won ? ' · the bettor had sold its tokens: the payout goes to the buyer' : ' · the bettor had sold its tokens before the verdict')
        : own.soldPart ? ` · the bettor ${n.decided ? 'had' : 'has'} sold ${own.soldPct} of its tokens on these picks` : '';
      const selfNote = !self ? (n.privateTaker ? h('span', { title: privateWhy('it') }, ' · taken only by a private wallet: left out of the Predict figures') : null) : n.decided ? ' · self-matched: the same wallet was the market maker, so it nets to $0 and is left out of the Predict figures' : ' · self-matched: the same wallet is the market maker';
      const ownLabel = own.ownPnl != null ? ' · the bettor\'s PnL, incl. selling its tokens' : '';
      // (sold before the verdict: the picks' result is not the bettor's)
      const lostK = own.ownPnl != null && own.soldAll ? 'Cashed out before the loss' : own.ownPnl != null && own.soldPart ? 'Lost · part cashed out' : 'Lost';
      const wonK = own.ownPnl != null && own.soldAll ? 'Cashed out before the win' : own.ownPnl != null && own.soldPart ? 'Won · part cashed out' : 'Won';
      // not claimed: the bettor still holds its winning tokens where the snapshot read them (tc), else the API's flag
      const unclaimedWin = n.toClaim != null ? n.toClaim : n.unclaimed && !own.soldAll;
      const [heroK, heroV, heroCls, heroS] = !n.decided
        // lost on its legs, only the settlement pending: what the bettor loses (its own result where it sold them all)
        ? (pv === 'lost' ? (own.soldAll && own.ownPnl != null ? [lostK + ownLabel, cents(own.ownPnl, { sign: true }), U.pnlClass(own.ownPnl)] : [own.soldPart ? 'Lost · on the tokens it still holds' : 'Lost', cents(-P.ownStake(n) * own.held || 0, { sign: true }), 'neg'])
          .concat(`a leg settled against the bettor on Meridian; the prediction itself is not settled yet · ` + (stakeNote(n) ? stakeNote(n).replace('of it', 'of the stake') + ' · ' : '') + `it would have paid ${cents(n.pool)}` + sold)
          : ['Pays', cents(n.pool), '', (pv === 'won' ? 'every leg has settled in the bettor\'s favour on Meridian · the prediction itself is not settled yet' : `on a ${stake}, if ${n.legs > 1 ? 'every leg wins' : 'it wins'}`) + sold])
        : n.won ? [self ? 'Won · bettor side' : wonK + ownLabel, cents(pnl, { sign: true }), U.pnlClass(pnl), `${cents(n.pool)} paid on a ${stake}` + (unclaimedWin ? ' · not claimed yet' : '') + sold]
          : n.nd ? ['Void', cents(pnl, { sign: true }), '', stakeNote(n) ? 'the stake is paid back' : 'the stake goes back to the bettor']
            : [self ? 'Lost · bettor side' : lostK + ownLabel, cents(pnl, { sign: true }), U.pnlClass(pnl), `the ${stake} went to the market maker · it would have paid ${cents(n.pool)}` + sold];
      // the whole slip's chance on Polymarket now (legs as independent), against the odds this bettor locked; until
      // Polymarket answers, Meridian's estimates from the snapshot, and the labels say so
      const probs = n.decided ? [] : n.picks.map(pickProb);
      const fairNow = probs.length && probs.every((p) => p != null) ? probs.reduce((a, p) => a * p, 1) : null;
      const openPicks = n.picks.filter((k) => !k.settled);
      const allLive = openPicks.every(pickLive);
      // the legs not live are ones Polymarket has no market for (Kalshi): Meridian's estimate, not a snapshot waiting on Polymarket
      const noneOnly = !allLive && openPicks.every((k) => pickLive(k) || pickNone(k));
      const decidedAt = decidedTime(n);
      const cell = (k, v, title) => h('div', { title: title || null }, h('div.k', k), h('div.v', v));
      const leg = (k) => {
        const o = legOutcome(k, n); const shut = legClosed(k, now); const p = shut || n.decided ? null : pickProb(k);
        // Meridian's end time is a listed end, not a cutoff (it has taken bets after it)
        const when = k.settled ? 'settled on Meridian' + (k.settledAt ? ' ' + U.fmtWhen(k.settledAt) : '') : !k.endTime ? null : k.endTime <= now ? 'listed end ' + U.fmtDateTime(k.endTime) : n.decided ? 'listed to end ' + U.fmtWhen(k.endTime) : shut ? 'closed on Polymarket' : 'listed end ' + U.fmtWhen(k.endTime);
        const meta = [k.fairAtBet != null ? pct(k.fairAtBet, 0) + ' at bet' : null, when, k.cat || null].filter(Boolean).join(' · ');
        return h('div.slip-leg',
          h('div.side', sideChip(k.yes)),
          h('div.q', h('div', k.q), meta ? h('div.meta', meta) : null),
          h('div.end', p != null ? gauge(p, pickLive(k), pickNone(k), pickKalshi(k)) : null, o ? h('span.chip', { class: o.tone, title: o.text }, o.label) : null));
      };
      const btnShare = (primary) => h('button.btn', { type: 'button', class: primary ? 'primary slip-copy' : 'slip-share', dataset: { focusKey: 'slip:share' }, title: 'A link that shows this slip\'s card in Discord, X, Telegram…, and the card as an image', onclick: () => shareSlip(n) }, U.icon('share'), primary ? 'Share this slip' : 'Share');
      U.replace(wrap, h('div.slip', { class: 'is-' + (n.decided ? (n.won ? 'won' : n.nd ? 'void' : 'lost') : 'open') },
        h('div.slip-head', slipBrand(), h('span.grow'), state),
        h('div.slip-hero', { title: srcTitle },
          h('div.k', heroK),
          h('div.v', { class: heroCls }, heroV),
          h('div.s', heroS, selfNote)),
        h('div.slip-strip',
          cell('Stake', cents(n.stake)),
          cell('Multiplier', mult(n.multiple), 'Payout ÷ stake'),
          cell('Odds', oddsPct(n.odds, 0), 'Locked odds: stake ÷ payout, the price of one USDe of payout'),
          n.decided ? cell('Settled', decidedAt ? U.fmtDate(decidedAt).replace(', ' + new Date().getFullYear(), '') : '—', decidedAt ? U.fmtDateTime(decidedAt) : null)
            : fairNow != null ? cell(allLive ? 'Polymarket now' : noneOnly ? 'Estimate' : 'Est. (snapshot)', oddsPct(fairNow, 0), (allLive ? 'The legs\' Polymarket prices now' : noneOnly ? 'Polymarket\'s prices where it has the market, Meridian\'s estimate for a leg it has not (a Kalshi one)' : 'Meridian\'s estimated prices from the snapshot (Polymarket has not loaded)') + ', multiplied (as if independent), against the ' + oddsPct(n.odds) + ' locked')
              : cell('Placed', U.fmtAgo(n.t))),
        h('div.slip-legs-head', h('span', n.legs > 1 ? `${n.legs} legs` : '1 leg'), h('span.grow'), n.legs > 1 ? h('span', 'every leg must win') : null),
        h('div.slip-legs', n.picks.map(leg)),
        // (data-focus-key: a keyboard user's focus comes back to the button after a refresh redrew the card)
        open ? h('div.slip-cta', h('a.btn.primary.slip-copy', { href: P.meridianSlipUrl(n.id, ref), target: '_blank', rel: 'noopener' }, U.icon('external'), 'Copy slip to Meridian Predict'), btnShare(false))
          : h('div.slip-cta', btnShare(true)),
        !open && !n.decided ? h('div.slip-note', { style: { textAlign: 'center' } }, `${closed} of its ${n.legs} leg${n.legs > 1 ? 's' : ''} ${closed === 1 ? 'has' : 'have'} passed Meridian's listed end time, settled on Meridian or closed on Polymarket, so this page no longer offers to copy it.`) : null,
        open ? slipHowTo() : null,
        h('div.slip-actions',
          h('button.btn.sm.ghost', { type: 'button', dataset: { focusKey: 'slip:details' }, title: 'Stake, odds, both sides, every leg and its resolution', onclick: () => openPrediction(n, ctx) }, U.icon('info'), 'Details'),
          n.predictor ? h('a.btn.sm.ghost', { href: bettorUrl(n.predictor), title: 'Every prediction of this bettor, its PnL and open positions' }, U.icon('account'), 'Bettor ' + U.shortAddr(n.predictor, 4)) : null,
          open ? null : h('a.btn.sm.ghost', { href: P.meridianSlipUrl(n.id, ref), target: '_blank', rel: 'noopener', title: 'Meridian\'s page for this prediction' }, U.icon('external'), 'View on Meridian')),
        h('div.slip-note', { style: { textAlign: 'center' } }, 'Placed ' + U.fmtDateTime(n.t), builtAt ? [' · as of the snapshot built ', U.agoEl(builtAt)] : null, builtAt ? UI.staleNote(builtAt) : null, n.decided ? '' : allLive ? ' · the chances are Polymarket\'s, live.' : noneOnly ? ' · a leg Polymarket has no market for (a Kalshi one) is at Meridian\'s estimate.' : ' · Polymarket has not loaded: the chances are Meridian\'s snapshot estimates.')));
    };
    render();
    // Polymarket for the legs still open: their chances now, and where each one stands; the minute's redraw waits while
    // a button in the card has the keyboard focus
    const ids = Array.from(new Set(n.picks.filter((k) => k.id && !k.settled).map((k) => k.id)));
    const kbdInside = () => { const a = document.activeElement; return !!a && a !== wrap && wrap.contains(a) && U.byKeyboard(a); };
    // (the markets, then their order books' midpoints: the chance as Meridian's app shows it)
    const refresh = () => R.load(ids, { signal: ctx.signal, deep: false }).then(() => { if (!ctx.signal.aborted && !kbdInside()) render(); return loadMids(ids, ctx.signal); }).then((ok) => { if (ok && !ctx.signal.aborted && !kbdInside()) render(); }).catch(() => {});
    if (ids.length) refresh();
    // a decided slip without the snapshot's settlement time: its legs' Polymarket resolutions date it (decidedTime), once
    const done = n.decided && !P.legVerdictAt(n) && !n.decidedAt ? Array.from(new Set(n.picks.filter((k) => k.id && k.settled).map((k) => k.id))) : [];
    if (done.length) R.load(done, { signal: ctx.signal, deep: false }).then(() => { if (!ctx.signal.aborted && !kbdInside()) render(); }).catch(() => {});
    ctx.onCleanup(U.every(60000, () => { if (!ctx.signal.aborted && ids.length) refresh(); }));
  }

  /** No id: paste a Meridian link or an id (a link's id first; a bare id only as the whole input). */
  function slipForm() {
    const input = h('input.input', { placeholder: 'https://app.meridian.xyz/predict/p/0x… or 0x…', 'aria-label': 'A slip link or id', style: { flex: '1', minWidth: '0' } });
    const go = () => { const v = input.value; const m = /\/predict\/p\/(0x[0-9a-f]{64})(?![0-9a-f])/i.exec(v) || /^\s*(0x[0-9a-f]{64})\s*$/i.exec(v); if (!m) { U.toast('No Meridian prediction link or id in that'); return; } MD.router.go('#/predict/p/' + m[1].toLowerCase()); };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
    return h('div.slip-wrap', h('div.slip',
      h('h2', { style: { margin: 0 } }, 'Copy a slip into Meridian Predict'),
      // (Big wins are all decided: none of them can be copied)
      h('p.muted', { style: { margin: 0 } }, 'Paste a Meridian prediction link (app.meridian.xyz/predict/p/0x…) or its id to see the slip here and copy it. Or open a prediction under Live predictions on the ', h('a', { href: '#/predict' }, 'Overview'), ' whose legs are all still open and press Copy slip to Meridian; the ', h('a', { href: '#/copytrade' }, 'Copy trading'), ' page lists ideas from winning bettors this site still offers to copy.'),
      h('div.row', { style: { gap: '8px' } }, input, h('button.btn.primary', { type: 'button', onclick: go }, 'Show slip'))));
  }
  // =====================================================================
  // Ideas from winning bettors (on the Copy trading page, and compact on the Overview): slips this page still offers to
  // copy, from bettors whose bets made at least P.IDEAS.minPnl at the full stake, the biggest first (P.IDEAS, P.ideas);
  // each opens on Meridian. The snapshot writes them to predict-ideas.json (a few KB, so Copy trading does not load the
  // Predict snapshot).
  // =====================================================================
  /** How often luck alone gives a record this good (b.luck = P.luckOf): "1 in 40" when rare, a percentage when not. */
  const luckText = (luck) => (luck == null ? '—' : luck < 1e-4 ? 'under 1 in 10,000' : luck < 0.2 ? '1 in ' + U.fmtNum(Math.floor(1 / luck + 1e-9), 0) : U.fmtPct(luck * 100, { dp: 0 }));   // rounded down: "1 in 10" means 1 in 10 or likelier to be luck
  const luckPhrase = (luck) => (luck < 1e-4 ? 'less than once in 10,000 times' : luck < 0.2 ? `about ${luckText(luck)} times` : `about ${luckText(luck)} of the time`);
  // the record's bets are clusters (P.aggregate's recordOf links predictions through shared questions, so a chain of
  // combos can make one bet); the PnL is something else, the bettor's over all its predictions, token trades included
  // (the new builder's rows, those with heldPnl: a bet placed under its source market's price counts at that price, P.aggregate)
  const SRC_COUNTS = ' (or, where it was higher, its source market\'s price at the bet)';
  const recordText = (b, more = '', src = b.heldPnl != null) => `${many(b.n, 'decided bet')}${b.predictions > b.n ? ` (${U.fmtNum(b.predictions, 0)} predictions: those linked by a shared question, directly or through others, count as one bet)` : ''}, ${U.fmtNum(b.won, 0)} won where the locked odds${src ? SRC_COUNTS : ''} implied ${U.fmtNum(b.expected, 1)}.${more} If every bet had exactly the chance its odds priced, a record this good would come ${luckPhrase(b.luck)} by luck alone.`;
  const recordAndPnl = (b) => recordText(b, ` PnL over all its predictions, position-token trades included: ${usd(b.pnl, { sign: true })}${b.roi != null ? ' (ROI ' + U.fmtPct(b.roi, { sign: true, dp: 0 }) + ' on its decided stake)' : ''}.${sponsored(b.sponsored) ? ` A sponsor paid ${usd(b.sponsored)} of its stakes: PnL and ROI count its own money only.` : ''}`);
  const recEl = ({ rec: r, heldPnl }) => (!r ? h('span.dim', '—') : h('span', { title: recordText(r, '', heldPnl != null) }, `${U.fmtNum(r.won, 0)} / ${U.fmtNum(r.expected, 1)}`));
  // the record the cells show is Meridian's app's (P.ideas' appWon / appLost / appWinRate: its Positions Won / Lost and
  // Win Rate, each prediction at its verdict unless its tokens were sold before); the record against the odds, which the chip and By luck rest on, goes
  // in the title. An ideas file from before the app's counts shows the record against the odds, as it did.
  const ideaApp = (b) => P.rowRecord(b).app;
  const ideaRecord = (b) => (ideaApp(b) ? `${U.fmtNum(b.appWon, 0)}W / ${U.fmtNum(b.appLost || 0, 0)}L · ${winPct(b.appWinRate)}` : `${U.fmtNum(b.won, 0)} of ${U.fmtNum(b.n, 0)} bets won`);
  const ideaTitle = (b) => (ideaApp(b) ? `Won / lost and win rate as Meridian's app counts them (Positions Won / Lost, Win Rate): every prediction on its own, at its verdict, claimed or not, unless its tokens were sold before. Site's record, which the chip and By luck rest on: ` : '') + recordAndPnl(b);
  // a badge where the bettor also beat its odds by a margin luck rarely gives (P.ideas' tier); none otherwise: the list is
  // ranked by what they made, and the By luck column has every bettor's figure
  const recordChip = (b) => (b.tier ? h('span.chip', { class: b.tier === 'strong' ? 'green' : 'blue', title: recordAndPnl(b) }, b.tier === 'strong' ? 'strong record' : 'good record') : null);
  /** What the bettor's decided bets made whoever placed the same at the full stake and held them (P.aggregate's heldPnl) */
  const copiedTitle = (b) => `The same bets at the full stake, held to the verdict, no sponsor's money and no token sales: ${usd(b.heldPnl, { sign: true })} on ${usd(b.heldStake)}${b.heldRoi != null ? ' (' + U.fmtPct(b.heldRoi, { sign: true, dp: 1 }) + ')' : ''}`;
  /** The whole slip's chance on Polymarket now (legs as independent), or null while a leg has none. */
  const slipChance = (n) => { const ps = n.picks.map(pickProb); return ps.length && ps.every((p) => p != null) ? ps.reduce((a, p) => a * p, 1) : null; };
  const COMPACT_SLIPS = 5;
  /** compact (the Overview): the newest slips, then the bettors and how they are picked, each folded; no switches */
  P.ideasCard = function (ctx, { compact = false } = {}) {
    const st = { view: 'slips', show: 'all', sort: 'newest' };
    const body = h('div', UI.loading('Loading ideas from winning bettors…'));
    const summary = h('span.dim.small'), controls = h('span.row.wrap', { style: { gap: '6px' } });
    const check = h('div.small', { style: { padding: '10px 14px 0' } }), how = h('div.footer-note', { style: { textAlign: 'left', padding: '10px 14px' } });
    const bettorsBox = h('div'), bettorsNote = h('span');
    const card = h('div.card.tight', { id: 'predict-ideas' }, h('div.card-head', h('h2', 'Predict ideas from winning bettors'), summary, h('span.grow'), controls), body, check,
      compact ? h('div', { style: { marginTop: '10px' } }, UI.fold('Winning bettors', bettorsNote, () => bettorsBox, { card: false }), UI.fold('How they are picked', 'the bar, the chips, and what an idea is', () => how, { card: false })) : how);
    // a file from before 29 December 2026 lists the bettors by their own PnL
    const held = (f) => !f || (f.criteria || {}).basis === 'held';
    const ret = (x, dp = 0) => U.fmtPct(x * 100, { sign: true, dp });
    /** How far the list can be trusted (P.ideas' luck and since), in two sentences; none from an older file */
    const checkText = (f) => {
      const l = f && f.luck, { on, off } = (f && f.since) || {}; if (!l) return null;
      const range = (r) => (r.lo == null ? '' : `95% range ${ret(r.lo)} to ${ret(r.hi)}`), of = (r) => `${many(r.n, 'decided bet')} of ${many(r.bettors, 'bettor')}, ${usd(r.stake)} staked`;
      return [h('span', { title: 'Mean and 95% range of 1,000 runs of this list\'s rule in which nobody has any skill: each question comes out at the chance its source market gave it when the bet was placed, and legs on one match count as one event' }, `Luck alone would put about ${many(Math.round(l.mean), 'bettor')} (${l.lo} to ${l.hi}) on this list; ${f.bettors.length} ${f.bettors.length === 1 ? 'is' : 'are'} on it. `),
        on && on.roi != null && off.roi != null ? h('span', { title: `${of(on)}, against ${of(off)}${range(off) ? ' (' + range(off) + ')' : ''}: every bet at the full stake and at the odds its bettor locked, held to the verdict, by the bar as it stood when the bet was placed. Whoever copies a slip gets a fresh quote, with the maker's margin on it` }, `Bets placed by bettors who met its bar at that moment have returned ${ret(on.roi, 1)} (${range(on) || 'only ' + many(on.bettors, 'bettor')}), all other bets ${ret(off.roi, 1)}. `) : null];
    };
    const howText = (f) => [
      held(f) ? `Winning bettors: at least ${P.IDEAS.minDecided} decided bets, which made at least ${usd(P.IDEAS.minPnl)} at the full stake, held to the verdict (If copied: without a sponsor's part of a stake and without sales of position tokens, which nobody who copies a slip has). The biggest come first, as the large exchanges rank their lead traders by what they made. PnL is the bettor's own, as Meridian's app counts it. `
        : `Winning bettors: at least ${P.IDEAS.minDecided} decided bets and at least ${usd(P.IDEAS.minPnl)} of profit (PnL over all their predictions, position-token trades included), the biggest first, as the large exchanges rank their lead traders by what they made. `,
      `A chip marks the ones that have also won more of their bets than their locked odds implied, by a margin luck alone rarely gives one bettor: strong at 1 in ${Math.round(1 / P.IDEAS.strongLuck)} or rarer, good at 1 in ${Math.round(1 / P.IDEAS.goodLuck)} or rarer; hover or hold it for the numbers. For that record, predictions that share a question, directly or through a chain of other predictions that do (the same pick placed again, overlapping combos on one match or one round of fixtures), count as one bet, at its largest-stake prediction's own odds and with its own result; and wins count, not money: a long shot that hit counts as one win, however much it paid. A chip ranks records; on its own it does not show skill. `,
      f && f.bettors && f.bettors.some(ideaApp) ? 'The record shown beside it is Meridian\'s app\'s (its Positions Won / Lost and Win Rate): every prediction on its own, at its verdict unless its tokens were sold before, so it can read very differently from the record against the odds; hover or hold it for both. ' : '',
      'An idea is one of their predictions this page still offers to copy: undecided, with no leg past the end time Meridian lists, settled or closed on Polymarket. A slip on a game that has finished is left out, even while Meridian still takes bets on it. Copy to Meridian opens it there, press Add To Slip and choose your amount. ',
      'Meridian\'s makers quote fresh odds and their margin applies to you too; across all bettors, decided bets have returned less than they staked (', h('a', { href: '#/predict/vig' }, 'Vig & edge'), '). A record is no promise.'];
    let file = null, bettors = new Map(), ideas = [], ids = [];
    // the timed redraws wait while a keyboard user is in the card or a dialog is open (a row replaced under an open dialog
    // could not take the focus back)
    const quiet = () => { const a = document.activeElement; return (!!a && card.contains(a) && U.byKeyboard(a)) || !!document.querySelector('.modal-bg'); };
    // the controls are built once and only switched (rebuilding them dropped a keyboard user's focus on every press)
    const segView = UI.seg([{ v: 'slips', label: 'Open slips' }, { v: 'bettors', label: 'Winning bettors' }], st.view, (v) => { st.view = v; render(); }, 'sm');
    const segShow = UI.seg([{ v: 'all', label: 'All', title: 'Every winning bettor' }, { v: 'good', label: 'Beat their odds', title: 'Bettors that also won more of their bets than their odds implied (a good or strong record)' }], st.show, (v) => { st.show = v; render(); }, 'sm');
    const segSort = UI.seg([{ v: 'newest', label: 'Newest' }, { v: 'record', label: 'Top bettors', title: 'The slips of the bettors at the top of the list first' }, { v: 'closing', label: 'Ending soon' }], st.sort, (v) => { st.sort = v; render(); }, 'sm');
    if (!compact) U.append(controls, [segView, segShow, segSort]);
    let unread = null;   // the file is there but could not be read
    const render = () => {
      segShow.style.display = segSort.style.display = st.view === 'slips' ? '' : 'none';
      U.replace(check, checkText(file)); U.replace(how, howText(file));
      if (!file) { U.replace(body, unread ? UI.error(unread, load) : UI.empty('The first ideas arrive with the next Predict snapshot (published every 30 minutes).')); U.replace(summary, ''); U.replace(bettorsNote, unread ? '' : 'with the next snapshot'); return; }
      const now = U.now(), copied = held(file);
      const appRec = Array.from(bettors.values()).some(ideaApp);   // the file has the app's records (P.ideas)
      let rows = ideas.filter(ideaOpen);
      const openCount = new Map(); for (const n of rows) openCount.set(n.predictor, (openCount.get(n.predictor) || 0) + 1);
      U.replace(summary, `${rows.length} open slip${rows.length === 1 ? '' : 's'} · ${bettors.size} winning bettor${bettors.size === 1 ? '' : 's'} · snapshot `, U.agoEl(file.builtAt), UI.staleNote(file.builtAt, 'the Predict publishing job may be down'));
      if (compact) U.replace(bettorsNote, `${bettors.size} · ${copied ? 'by what their bets made at the full stake' : 'by what they made'}`);
      if (compact || st.view === 'bettors') {
        U.replace(compact ? bettorsBox : body, UI.table({ cols: [
          { key: 'b', label: 'Bettor', render: (b) => h('div.row', { style: { gap: '6px' } }, bettorLink(b.address, 5), recordChip(b)) },
          { key: 'p', label: 'PnL', num: true, title: copied ? 'The bettor\'s own, as Meridian\'s app counts it: over all its predictions, position-token trades included' : 'Over all its predictions, position-token trades included: the list is ranked by it', render: ownPnlEl },
          copied ? { key: 'h', label: 'If copied', num: true, title: 'What its decided bets made at the full stake, held to the verdict: without a sponsor\'s money and without sales of position tokens, which nobody who copies a slip has. The list is picked and ranked by it', render: (b) => h('span', { title: copiedTitle(b) }, pnlEl(b.heldPnl)) } : null,
          copied ? { key: 'roi', label: 'ROI if copied', num: true, title: 'If copied ÷ the full stakes of its decided bets', render: (b) => UI.pct(b.heldRoi, { dp: 0 }) } : { key: 'roi', label: 'ROI', num: true, render: ownRoiEl },
          { key: 'r', label: 'Record', title: appRec ? 'Won / lost and win rate as Meridian\'s app counts them (its Positions Won / Lost and Win Rate: every prediction on its own, at its verdict unless its tokens were sold before). The chip and By luck rest on the site\'s record, decided bets (predictions linked by a shared question, directly or through others, count as one) against the number their locked odds' + (copied ? SRC_COUNTS : '') + ' implied: hover or hold a cell for it' : 'Decided bets won (predictions linked by a shared question, directly or through others, count as one), against the number their locked odds implied', render: (b) => h('span', { title: ideaTitle(b) }, ideaRecord(b), ideaApp(b) ? null : h('span.dim.xs', ' · odds implied ' + U.fmtNum(b.expected, 1))) },
          { key: 'z', label: 'By luck', num: true, title: 'How rarely a record this good comes about by luck alone, if every bet had exactly the chance its odds priced', render: (b) => luckText(b.luck) },
          { key: 'w', label: 'Wagered', num: true, render: (b) => usd(b.wagered, { compact: true }) },
          { key: 'o', label: 'Open slips', num: true, title: 'Its open predictions this page still offers to copy, on games that have not finished', render: (b) => { const k = openCount.get(b.address) || 0; return k ? h('b', String(k)) : h('span.dim', '0'); } },
          { key: 'l', label: 'Last bet', render: (b) => h('span.dim', U.agoEl(b.last)) },
        ].filter(Boolean), rows: Array.from(bettors.values()), empty: 'No bettor meets the bar yet', onRow: (b) => { MD.router.go(bettorUrl(b.address)); } }));
        if (!compact) return;
      }
      if (st.show === 'good') rows = rows.filter((n) => !!bettors.get(n.predictor).tier);
      const closesAt = (n) => Math.min(...n.picks.map((k) => k.endTime || Infinity));
      if (st.sort === 'closing') rows = U.sortBy(rows, closesAt, false);
      else if (st.sort === 'newest') rows = U.sortBy(rows, (n) => n.t, true);   // 'record': the file's order (the top of the list, then newest)
      const more = compact ? rows.length - COMPACT_SLIPS : 0; if (more > 0) rows = rows.slice(0, COMPACT_SLIPS);
      const none = `No slip from a winning bettor is open to copy right now. There ${bettors.size === 1 ? 'is 1 winning bettor' : 'are ' + bettors.size + ' winning bettors'}; their new slips appear here with the first Predict snapshot built after they are placed (published every 30 minutes).`;
      U.replace(body, rows.length ? UI.table({ cols: [
        { key: 'b', label: 'Bettor', cls: 'cell-tight', render: (n) => { const b = bettors.get(n.predictor); return h('div', { style: { lineHeight: '1.3' } }, h('div.row.row-tight', { style: { gap: '3px 6px', whiteSpace: 'nowrap' } }, bettorLink(n.predictor, 4), recordChip(b)), h('div.xs.dim', { title: copied ? copiedTitle(b) : null }, `PnL ${usd(b.pnl, { sign: true, compact: true })}${copied ? ' · if copied ' + usd(b.heldPnl, { sign: true, compact: true }) : ''}`), h('div.xs.dim', { title: ideaTitle(b) }, ideaRecord(b))); } },
        { key: 's', label: 'Slip', render: (n) => h('div', { style: { whiteSpace: 'normal', minWidth: '180px', maxWidth: '400px', lineHeight: '1.3' } }, n.picks.slice(0, 2).map((k) => h('div', sideChip(k.yes), ' ', k.q)), n.legs > 2 ? h('div.xs.dim', '+' + (n.legs - 2) + (n.legs === 3 ? ' more leg' : ' more legs')) : null) },
        { key: 'c', label: 'Ends', title: 'The earliest end time Meridian lists among its legs; Meridian has taken bets after it, but this page stops offering a slip once a leg passes it', render: (n) => { const t = closesAt(n); return h('span', { title: U.fmtDateTime(t) }, 'in ' + U.fmtCountdown(t - now)); } },
        { key: 'o', label: 'Their odds', num: true, cls: 'cell-tight', title: 'The odds this bettor locked, and its stake (×: it placed this same slip more than once)', render: (n) => h('div', { style: { lineHeight: '1.3', minWidth: '100px' } }, h('div', oddsPct(n.odds), h('span.dim.xs', ' ' + mult(n.multiple))), h('div.xs.dim', 'bet ' + usd(n.stake) + (n.times > 1 ? ' · ×' + n.times : '')), stakeNote(n) ? h('div.xs', { style: { color: 'var(--amber)' }, title: 'Whoever copies the slip pays the whole stake' }, stakeNote(n)) : null) },
        // against Polymarket's own chance when the bet was placed, not the locked odds (they include the maker's margin);
        // until Polymarket answers (or when it fails), Meridian's estimates from the snapshot, marked
        { key: 'f', label: 'Chance now', num: true, cls: 'cell-tight', title: 'Polymarket\'s chance for the whole slip now (legs taken as independent), and how far it has moved since the bettor placed it. Up: the market has come round to the pick, so a copier gets a shorter price than the bettor did (Meridian\'s makers quote near the market, plus their margin)', render: (n) => {
          const f = slipChance(n); if (f == null) return h('span.dim', '—');
          const live = n.picks.every(pickLive); const d = n.fairAtBet != null ? f - n.fairAtBet : null;
          const tip = [live ? null : `Polymarket's prices have not loaded: this uses Meridian's estimated prices from the snapshot built ${U.fmtAgo(file.builtAt)}, which can lag Polymarket`, n.sameEvent ? 'Some legs are on the same match or asset, so this product of independent chances is only approximate: their real joint chance can be higher or lower' : null].filter(Boolean).join('. ');
          return h(live ? 'span' : 'span.dim', { title: tip || null }, (n.sameEvent ? '≈ ' : '') + oddsPct(f, 0), live ? null : h('span.xs', ' (snapshot)'), d != null && Math.abs(d) >= 0.0005 ? h('span.xs', { class: d > 0 ? 'pos' : 'neg' }, ' ' + pp(d, Math.abs(d) < 0.01 ? 1 : 0)) : null); } },
        { key: 'a', label: '', render: (n) => h('div.row.row-tight', { style: { gap: '6px' } },
          h('a.btn.sm.primary', { href: P.meridianSlipUrl(n.id), target: '_blank', rel: 'noopener', title: 'Opens the slip on Meridian Predict: press Add To Slip there' }, U.icon('external'), 'Copy to Meridian'),
          h('a.btn.sm.ghost', { href: '#/predict/p/' + String(n.id).toLowerCase(), title: 'The slip page, with a link to share' }, 'Slip')) },
      ], rows, phone: { wide: ['s', 'a'] }, onRow: (n) => openPrediction(n, ctx) })
        : !bettors.size ? UI.empty(`No bettor meets the bar right now (at least ${P.IDEAS.minDecided} decided bets${copied ? ' that made ' + usd(P.IDEAS.minPnl) + ' at the full stake' : ' and ' + usd(P.IDEAS.minPnl) + ' of profit'}).`)
        : compact ? UI.empty(none)
        : h('div.empty', h('div', { style: { marginBottom: '10px' } }, st.show === 'good' && ideas.some(ideaOpen) ? 'No open slip from a bettor that beat its odds right now.' : none),
          h('button.btn.sm', { type: 'button', onclick: () => { st.view = 'bettors'; segView.set('bettors'); render(); } }, 'See the winning bettors')),
        more > 0 ? h('div.small.dim', { style: { padding: '6px 14px' } }, `${more} more on `, h('a', { href: '#/copytrade' }, 'Copy trading')) : null);
    };
    // Polymarket for their legs: the chance now, and legs whose market has closed or whose game has finished (no longer
    // shown); R keeps markets five minutes, so asking every minute costs a request at most every five
    const refreshMarkets = () => { if (ids.length) R.load(ids, { signal: ctx.signal, deep: false }).then(() => { if (!ctx.signal.aborted && !quiet()) render(); return loadMids(ids, ctx.signal); }).then((ok) => { if (ok && !ctx.signal.aborted && !quiet()) render(); }).catch(() => {}); };
    const load = async () => {
      let f = null; unread = null; try { f = await P.snapshotFile('predict-ideas.json', { signal: ctx.signal }); } catch (e) { if (isAbort(e)) return; unread = e; }
      if (ctx.signal.aborted || !f || !Array.isArray(f.bettors) || !Array.isArray(f.ideas)) { if (!file) render(); return; }
      if (file && f.builtAt === file.builtAt) return;
      file = f; bettors = new Map(f.bettors.map((b) => [b.address, b]));
      ideas = f.ideas.map((r) => Object.assign(P.full(r), { times: r.x > 1 ? r.x : 1 })).filter((n) => bettors.has(n.predictor));
      ids = Array.from(new Set(ideas.flatMap((n) => n.picks.map((k) => k.id)).filter(Boolean)));
      render(); refreshMarkets();
    };
    load();
    const t1 = U.every(60000, () => { if (ctx.signal.aborted || !file) return; if (!quiet()) render(); refreshMarkets(); });   // countdowns, listed ends, chances
    const t2 = U.every(5 * 60000, () => { if (!ctx.signal.aborted) load(); });                                                     // a new snapshot
    ctx.onCleanup(() => { t1(); t2(); });
    return card;
  };

  let resLoading = 0;   // > 0 while Polymarket / oracle data for the visible rows is on its way (header shows a spinner)
  const resCols = (rows) => [
    { key: 'r', label: h('span', 'Resolution', resLoading ? h('span.spinner.sm', { title: 'loading Polymarket and oracle data' }) : null), title: 'When and how this question resolves — from Polymarket and the UMA oracle', render: (c) => R.cell(qView(c), qId(c), { appUrl: questionAppUrl(qId(c)) }) },
    { key: 's', label: 'Status', render: (c) => R.chip(qView(c), qId(c)) },
  ];
  /** Pull Polymarket + oracle data for the rows on screen, re-rendering as each layer arrives; keeps countdowns fresh. */
  function trackResolution(rows, ctx, rerender, isCurrent) {
    const ids = rows.map(qId).filter(Boolean);
    if (!ids.length) return;
    // a page left meanwhile is never drawn again (its render rewrites the link, which is then the next page's)
    const current = () => !ctx.signal.aborted && isCurrent();
    (async () => {
      resLoading++;
      // the markets first (each row's state and its YES token), then the order book's midpoints (the chance as the app shows it), then the oracle
      try { await R.load(ids, { signal: ctx.signal, deep: false }); if (!current()) return; rerender(); if (await loadMids(ids, ctx.signal) && current()) rerender(); await R.load(ids, { signal: ctx.signal, deep: true }); }
      catch (e) { if (!isAbort(e)) console.warn('resolution tracker', e); }
      finally { resLoading--; }
      if (current()) rerender();
    })();
  }
  // every 30 s (countdowns, prices); fn gets the tick's number, so every fourth (two minutes) can read the resolutions again.
  // Stopped through ctx.onCleanup, which also stops one started after the page was left (an 'abort' listener added then
  // never fires, and the ticker ran for the rest of the visit)
  const resTicker = (ctx, fn) => { let n = 0; ctx.onCleanup(U.every(30000, () => fn(++n))); };
  /** The resolutions of the rows on screen read again (R.load keeps what is still fresh): a "proposed" row turns into
   *  "resolved" or "settled" on a page left open */
  const reResolve = (ids, ctx, redraw) => { if (ids.length) R.load(ids, { signal: ctx.signal }).then(() => { if (!ctx.signal.aborted) redraw(); }).catch(() => {}); };
  /** "Ended · unsettled" order: the ones furthest along the pipeline first, then by end time. */
  const STAGE_RANK = { vote: 0, disputed: 1, proposed: 2, settling: 3, awaiting: 4, noresult: 4, resolved: 5, paused: 6, postponed: 7, unknown: 8, inplay: 8.5, trading: 9, settled: 10 };
  const byStage = (rows) => U.sortBy(rows, (c) => { const st = R.state(qView(c), qId(c)); return (st.code === 'resolved' && st.stuck ? -1 : (STAGE_RANK[st.code] || 0)) * 1e13 + (st.stuck ? (st.at || 0) : (qView(c).end || 0)); });
  const resFootnote = () => h('div.footer-note', { style: { maxWidth: '980px', margin: '0 auto' } }, R.explainer() + ' Click ⓘ on a row for the exact timing, the proposal and dispute status, and the market\'s resolution rules.');

  /** Default view: only questions Meridian users have actually bet on (from the snapshot). With live API access,
   *  `all=1` switches to the server-side explorer over every question on the exchange. */
  async function mountQuestions(body, route, ctx) {
    MD.setTopbar('Predict · Questions');
    const st = { search: route.params.q || '', cat: route.params.cat || '', status: route.params.status || 'open', sort: route.params.sort || 'OPEN_INTEREST', col: { key: route.params.col || 'sw', desc: route.params.dir !== 'asc' }, tag: route.params.tag || '', page: Math.max(1, Math.floor(U.num(route.params.page)) || 1) };
    // The default view never waits for the API probe (a refused CORS preflight can take a second); only `all=1` needs it.
    const liveP = P.live();
    if (route.params.all !== '1' || route.params.question) return mountQuestionsWithBets(body, route, ctx, st, liveP);
    if (!(await liveP)) return mountQuestionsWithBets(body, route, ctx, st, liveP);
    if (ctx.signal.aborted) return;
    let cats = []; let counts = null;
    try { [cats, counts] = await Promise.all([P.categories(ctx), P.conditionCounts(ctx)]); } catch (e) { if (isAbort(e)) return; }
    if (ctx.signal.aborted) return;   // answered from the cache after the page was left: nothing is drawn or linked
    const seenSlug = new Set(); cats = cats.filter((c) => (seenSlug.has(c.slug) ? false : seenSlug.add(c.slug)));
    if (st.cat && cats.length && !seenSlug.has(st.cat)) st.cat = '';   // (a link's category that is none of these: all)
    const wrap = h('div');
    const summary = h('span.dim.small');
    const search = h('input.input', { placeholder: 'Search questions (e.g. Bitcoin, Berlin, Lakers)', 'aria-label': 'Search every question', value: st.search, style: { maxWidth: '360px' } });
    const debounced = U.debounce(() => { st.search = search.value.trim(); load(); }, 400);
    search.addEventListener('input', debounced);
    const catSel = h('select.input.sm', { 'aria-label': 'Category', style: { width: 'auto' }, onchange: (e) => { st.cat = e.target.value; load(); } }, h('option', { value: '' }, 'All categories'), cats.map((c) => h('option', { value: c.slug, selected: c.slug === st.cat }, c.name + (c.slug.startsWith('prices-') ? ' (prices)' : ''))));
    const controls = h('div.card', h('div.row.wrap', search, catSel,
      UI.seg(STATUS_OPTS, st.status, (v) => { st.status = v; load(); }, 'sm'),
      h('div.row', h('span.dim.small', 'Sort'), UI.seg([{ v: 'OPEN_INTEREST', label: 'Meridian OI' }, { v: 'END_TIME', label: 'Ending soon' }, { v: 'CREATED_AT', label: 'Newest' }], st.sort, (v) => { st.sort = v; load(); }, 'sm')),
      h('span.grow'), summary),
      h('div.row.wrap', { style: { marginTop: '8px' } }, h('span.dim.small', 'Every question on the exchange, including the ones nobody has bet on.'), h('a.small', { href: '#/predict/questions', onclick: (e) => { e.preventDefault(); MD.router.setParams({ all: null, q: null, cat: null, status: null, sort: null }); } }, 'Back to questions with Meridian bets')));
    U.replace(body, controls, h('div.card.tight', wrap), h('div.footer-note', counts ? `${U.fmtNum(counts.all.totalCount, 0)} questions on Meridian Predict · ${U.fmtNum(counts.open.totalCount, 0)} open · ${U.fmtNum(counts.settled.totalCount, 0)} settled. Meridian OI is the exchange's open-interest figure (0 for unlisted questions). Vol 24h and 7d are the mirrored Polymarket market's volume with low-odds trading left out, the figures Meridian's app adds up over a group's questions on its list cards; a question's dialog has its all-time volume, as on its page in the app.` : ''), resFootnote());
    let cursors = [null], page = 1, hasNext = false, rows = [], loading = false, reqId = 0, kalshiAsked = false;
    function renderRows(live) {
      if (st.status === 'ended') rows = byStage(rows);
      (live ? U.replaceLive : U.replaceNow)(wrap, UI.table({ rowKey: (c) => qId(c), cols: [
        { key: 'q', label: 'Question', render: (c) => h('div', { style: { whiteSpace: 'normal', minWidth: '220px', maxWidth: '520px', lineHeight: '1.3' } }, h('div', U.kid(c.question)), h('div.xs.dim', (c.tags || []).slice(0, 4).join(' · '))) },
        { key: 'c', label: 'Category', render: (c) => (c.category ? c.category.name : '—') },
        { key: 'p', label: 'Probability', num: true, title: PROB_TITLE, render: probCell },
        { key: 'oi', label: 'Meridian OI', num: true, render: (c) => { const v = P.usd(c.openInterest); return v ? usd(v, { compact: true }) : h('span.dim', '—'); } },
        { key: 'v24', label: 'Vol 24h', num: true, title: volColTitle('24h'), render: (c) => volCell(c, '24h') },
        { key: 'v7', label: 'Vol 7d', num: true, title: volColTitle('7d'), render: (c) => volCell(c, '7d') },
        ...resCols(rows),
        { key: 'l', label: '', name: 'Source', render: (c) => h('div.row', { style: { gap: '4px' } }, sourceLink(c)) },
      ], rows, empty: loading ? 'Loading…' : st.status === 'ended' ? 'Nothing waiting for resolution' : 'No questions match' }),
        UI.cursorPager({ page, hasNext, count: rows.length, loading, onPrev: () => go(page - 1), onNext: () => go(page + 1) }));
    }
    async function go(p) {
      if (p < 1) return; loading = true; renderRows(); const my = ++reqId;
      try {
        // "Ended · unsettled": unsettled questions in end-time order start with the ended ones, so a page is cut off at the first still-running question
        const ended = st.status === 'ended';
        const res = await P.conditions({ search: st.search || undefined, categorySlug: st.cat || undefined, settled: st.status === 'all' ? null : st.status === 'settled', orderBy: ended ? 'END_TIME' : st.sort, dir: ended || st.sort === 'END_TIME' ? 'ASC' : 'DESC', first: PAGE, after: cursors[p - 1], signal: ctx.signal, ttl: 30000 });
        if (my !== reqId || ctx.signal.aborted) return;
        const now = U.now() / 1000;
        rows = ended ? res.nodes.filter((c) => c.endTime && c.endTime < now) : res.nodes;
        hasNext = res.pageInfo.hasNextPage && rows.length === res.nodes.length; page = p; if (hasNext && cursors.length === p) cursors.push(res.pageInfo.endCursor);
        U.replace(summary, ended ? `${rows.length} ended, unsettled on this page` : `${U.fmtNum(res.totalCount, 0)} questions`);
      } catch (e) { if (isAbort(e)) return; if (my !== reqId) return; rows = []; U.replace(wrap, UI.error(e, () => go(p))); loading = false; return; }
      loading = false; renderRows();
      trackResolution(rows, ctx, () => renderRows(true), () => my === reqId);
      if (!kalshiAsked && rows.some((c) => srcName(c) === 'Kalshi')) {
        kalshiAsked = true;
        P.loadSnapshot({ signal: ctx.signal }).then((s) => (s ? P.loadQuestions(s) : null)).then(() => { if (!ctx.signal.aborted && !loading) renderRows(true); }).catch(() => {});
      }
    }
    // the countdowns, and the midpoints of the rows on screen (asked again once a minute is up)
    resTicker(ctx, (n) => { if (loading) return; renderRows(true); loadMids(rows.map(qId), ctx.signal).then((ok) => { if (ok && !loading) renderRows(true); }).catch(() => {}); if (n % 4 === 0) reResolve(rows.map(qId), ctx, () => { if (!loading) renderRows(true); }); });
    function load() { if (ctx.signal.aborted) return; cursors = [null]; MD.router.setParams({ all: '1', q: st.search || null, cat: st.cat || null, status: st.status !== 'open' ? st.status : null, sort: st.sort !== 'OPEN_INTEREST' ? st.sort : null }, { silent: true }); go(1); }
    load();
  }

  /** Questions people have actually bet on through Meridian (from the snapshot): those with money still on them (open
   *  predictions, or decided ones not yet claimed), then those of the most recently settled predictions.
   *  Rows carry n = predictions ever, b = open predictions, s = open stake. */
  const hasBets = (q) => q.oi > 0 || q.b > 0 || q.n > 0 || q.n == null;   // n == null: snapshot older than this field
  const betsNote = (c) => { const parts = []; if (c.b) parts.push(`${c.b}\u00a0open\u00a0bet${c.b > 1 ? 's' : ''}${c.s ? '\u00a0· ' + usd(c.s, { compact: true }) + '\u00a0staked' : ''}`); if (c.u) parts.push(`${c.u} decided, unclaimed`); return parts.length ? parts.join(' · ') : null; };
  /** Meridian's Hot lists as of the snapshot (snap.hot): the first page of its app's question list as it opens (open
   *  questions in every category but prices, 1 to 99 %, the 15-minute up/down ones left out, a match as one entry),
   *  sorted by the mirrored markets' volume over one of the windows of its sort menu (low-odds trading left out): a match,
   *  a group of questions or a question, with what is staked on them through Meridian where this site's list has them (a
   *  question of those opens). Closed until opened, the choice kept in this browser; null without the lists (an older
   *  snapshot: h1 and d1 only, from a list without the app's filter). */
  const HOT_TABS = [{ v: 'h1', label: 'Breaking', win: '1h', title: 'Breaking (1H Volume) in Meridian\'s app' }, { v: 'h4', label: 'Trending', win: '4h', title: 'Trending (4H Volume) in Meridian\'s app' }, { v: 'd1', label: 'Hot', win: '24h', title: 'Hot (24H Volume): the list Meridian\'s app opens with' }, { v: 'd7', label: 'Top', win: '7d', title: 'Top (7D Volume) in Meridian\'s app' }];
  function hotCard(snap, all, show) {
    const hot = snap.hot; const tabs = hot ? HOT_TABS.filter((x) => Array.isArray(hot[x.v])) : [];
    if (!tabs.length) return null;
    const KEY = 'md.predict.hotOpen'; let win = tabs.some((x) => x.v === 'd1') ? 'd1' : tabs[0].v;
    const byId = new Map(all.map((q) => [String(q.id).toLowerCase(), q]));
    // this site's questions of a row: the question itself, a group's questions, a match's questions
    const oursOf = (r) => (r.k === 'c' ? [byId.get(String(r.id).toLowerCase())].filter(Boolean) : r.k === 'g' ? all.filter((q) => q.g != null && String(q.g) === String(r.id)) : r.k === 'm' ? all.filter((q) => q.ev != null && String(q.ev) === String(r.ev)) : []);
    const appOf = (r) => P.appPageUrl(r.k === 'm' ? '/event/' + encodeURIComponent(r.ev || r.id) : '/' + encodeURIComponent(r.id));
    const what = (r) => (r.k === 'g' ? ` · a group of ${r.n} open question${r.n === 1 ? '' : 's'}` : r.k === 'm' ? ' · a match' + (r.lg ? ' · ' + String(r.lg).toUpperCase() : '') + (r.t ? ' · ' + U.fmtWhen(r.t) : '') : '');
    const body = h('div', { style: { display: 'none' } });
    // a group's or a match's row with several questions this site lists: a short list to pick one from
    const pickQuestion = (r, qs) => {
      const m = UI.modal({ title: r.q || 'Questions', body: h('div.stack', { style: { gap: '6px' } }, h('div.small.dim', qs.length + ' of its questions have Meridian bets' + (qs.some((q) => q.settled) ? ', settled ones included' : '') + ':'),
        qs.map((q) => h('button.btn.sm.ghost', { type: 'button', style: { justifyContent: 'flex-start', textAlign: 'left', whiteSpace: 'normal' }, onclick: () => { m.close(); show(q); } }, qView(q).question || q.q))) });
    };
    const draw = () => {
      const rows = hot[win] || [], tab = tabs.find((x) => x.v === win) || tabs[0];
      U.replace(body, h('div', { style: { padding: '8px 12px 0' } }, UI.seg(tabs.map((x) => ({ v: x.v, label: x.label + ' (' + x.win.toUpperCase() + ')', title: x.title })), win, (v) => { win = v; draw(); }, 'sm')),
        UI.table({ cols: [
          { key: 'i', label: '#', render: (r) => UI.rank(rows.indexOf(r) + 1, false) },
          { key: 'q', label: 'Market', render: (r) => h('div', { style: { whiteSpace: 'normal', minWidth: '220px', maxWidth: '520px', lineHeight: '1.3' } },
            h('div', U.kid(r.q), h('span.xs.dim', what(r)), ' ', h('a.xs.ext', { href: appOf(r), target: '_blank', rel: 'noopener', title: 'Its page on Meridian\'s app', onclick: (e) => e.stopPropagation() }, U.icon('external'))),
            r.k === 'm' ? null : qSub(snap, { ev: r.ev })) },
          { key: 'c', label: 'Category', render: (r) => r.cat || '—' },
          { key: 'v', label: 'Volume ' + tab.win, num: true, title: `The mirrored markets' volume over the last ${tab.win}, low-odds trading left out, as Meridian's app shows it on this list: a group's questions added up (those it lists, between 1 and 99 %), a match's open questions together`, render: (r) => P.fmtVol(r.v) },
          { key: 'm', label: 'On Meridian', num: true, title: 'Bettor stakes ever placed through Meridian on the question, or on the group\'s or the match\'s questions: a prediction once, however many of its legs are in it', render: (r) => { const sw = hot.stakes ? r.mw || 0 : oursOf(r).reduce((s, q) => s + (q.sw || 0), 0); return sw ? usd(sw, { compact: true }) : h('span.dim', '—'); } },   // (a snapshot without mw: the listed questions' stakes added up)
        ], rows, empty: 'No list in this snapshot', canRow: (r) => oursOf(r).length > 0, onRow: (r) => { const qs = oursOf(r); if (qs.length === 1) show(qs[0]); else if (qs.length > 1) pickQuestion(r, qs); } }),
        h('div.xs.dim', { style: { padding: '6px 14px' } }, 'As of the snapshot ', U.agoEl(hot.at || snap.builtAt), ', the first page of the list. Any market on the exchange can be on these lists; most have no Meridian bets yet. A row with questions this site lists opens them (a group or a match with several: a list to pick from); one without any has nothing to open here, and the arrow opens Meridian\'s page.'));
    };
    const card = h('div.card.tight.collapsible');
    const set = (open) => { card.classList.toggle('open', open); body.style.display = open ? '' : 'none'; head.setAttribute('aria-expanded', String(open)); if (open && !body.firstChild) draw(); };
    const head = h('button.card-head.toggle-head', { type: 'button', 'aria-expanded': 'false', onclick: () => { const open = !card.classList.contains('open'); U.storage.set(KEY, open); set(open); } },
      h('span.chev', U.icon('chevR')), h('h2', 'Hot on Meridian\'s app'), h('span.dim.small', 'the markets its app lists first, by the volume of the mirrored markets'), h('span.grow'), h('span.dim.small.toggle-hint'));
    U.append(card, [head, body]);
    set(U.storage.get(KEY, false) === true);
    return card;
  }
  /** The address of a question that the snapshot does not have, or that is none (cut short in a chat) */
  const noQuestion = (id, snap, onClose) => UI.modal({ title: 'No such question here', onClose, body: P.isPredictionId(id)
    ? h('div', h('p.muted', { style: { margin: '0 0 12px' } }, 'The snapshot has the questions of open bets and of those settled ' + (snap.recentFrom ? 'since ' + U.fmtDate(snap.recentFrom) : 'last') + '. This one is not among them: nobody has bet on it through Meridian, or its bets were settled earlier.'), h('a.btn.sm', { href: questionAppUrl(id), target: '_blank', rel: 'noopener' }, U.icon('external'), 'Meridian Predict'))
    : h('p.muted', { style: { margin: 0 } }, 'That is not a question\'s id. A link to a question ends in 0x and 64 hex digits.') });
  async function mountQuestionsWithBets(body, route, ctx, st, liveP) {
    await withSnapshot(body, ctx, async (snap) => {
      await P.loadQuestions(snap);
      if (ctx.signal.aborted) return;
      let live = false;
      const all = (snap.questionsWithOi || []).filter(hasBets);
      const cats = Array.from(new Map(all.filter((q) => q.slug).map((q) => [q.slug, q.cat])).entries()).sort((a, b) => a[1].localeCompare(b[1]));
      if (st.cat && !cats.some(([slug]) => slug === st.cat)) st.cat = '';   // (a link's category that is none of these: all, as the select reads)
      // an opened question is in the address (question=<id>): sent, reloaded or gone back to, it opens again, and Back closes it
      const byId = new Map((snap.questionsWithOi || []).map((q) => [String(q.id).toLowerCase(), q]));
      const openId = (id) => { UI.closeModals(); if (id) { const q = byId.get(String(id).toLowerCase()); if (q) openQuestion(q, ctx, dialog.closed); else noQuestion(String(id), snap, dialog.closed); } };
      const dialog = MD.router.dialog(ctx, 'question', openId), show = (q) => dialog.open(qId(q));
      let page = st.page; const wrap = h('div'); const summary = h('span.dim.small');
      const search = h('input.input', { placeholder: 'Search questions with Meridian bets', 'aria-label': 'Search questions with Meridian bets', value: st.search, style: { maxWidth: '360px' }, oninput: U.debounce((e) => { st.search = e.target.value.trim().toLowerCase(); page = 1; render(); }, 250) });
      // on the Open and Ended tabs: an unsettled question whose open predictions have all lost on Polymarket (a leg
      // resolved against the bettor, or 50/50) or were cashed out to the makers (sold to them before Meridian settled,
      // so a maker holds both sides) has nothing at stake for anyone betting; only the makers are waiting for Meridian's
      // settlement (user 10-16: "nothing is at stake there anymore"). It is left out there and counted under the list;
      // Settled and All list every question.
      const alive = (q) => !R.questionDead(q);
      // ended questions plus every leg of their open predictions (a combo's fate depends on all its legs); re-checked on
      // every tick, so questions that pass their end while the page is open get loaded too. What a failed request left
      // unread is asked for again after its pause, twice as long each time and ENDED_TRIES times at most
      const ENDED_TRIES = 5, endedIds = new Set(), loadedEnded = new Set(); let endedTries = 0, endedPause = 0, endedAsk = 'first';   // (endedPause: until when, on this device; endedAsk: first, again, given up)
      // whether anything is at stake on it is not known: Polymarket's state is missing for an ended leg of every open
      // prediction on it that is not known to be lost or cashed out
      const unread = (q) => alive(q) && !!(q.op && q.op.length) && q.op.every((p) => P.cashedOut(p) || R.predictionState(p.k).code === 'lost' || p.k.some(([id]) => endedIds.has(id) && !R.get(id).loaded));
      const endedLabel = () => { const t = U.now(), rows = all.filter((q) => P.atStake(q) && q.end && q.end < t && alive(q)); return 'Ended · unsettled' + (rows.length ? ' (' + (rows.some(unread) ? 'up to ' : '') + rows.length + ')' : ''); };
      if (!['open', 'ended', 'settled', 'all'].includes(st.status)) st.status = 'open';
      // Meridian's most used tags (snap.tags) that these questions carry, as filter buttons
      const tagSet = new Set(all.flatMap((q) => q.tags || []));
      const tagList = (snap.tags || []).filter((x) => tagSet.has(x)).slice(0, 16);
      if (st.tag && !tagSet.has(st.tag)) st.tag = '';
      const tagRow = tagList.length ? h('div', { style: { marginTop: '8px', overflowX: 'auto' } }, UI.seg([{ v: '', label: 'All tags' }].concat(tagList.map((x) => ({ v: x, label: x, title: 'Questions Meridian tags ' + x + ' (among its most used tags)' }))), st.tag || '', (v) => { st.tag = v; page = 1; render(); }, 'sm')) : null;
      const controls = h('div.card', h('div.row.wrap', search,
        h('select.input.sm', { 'aria-label': 'Category', style: { width: 'auto' }, onchange: (e) => { st.cat = e.target.value; page = 1; render(); } }, h('option', { value: '' }, 'All categories'), cats.map(([slug, name]) => h('option', { value: slug, selected: slug === st.cat }, name + (slug.startsWith('prices-') ? ' (prices)' : '')))),
        h('span.status-seg', UI.seg(STATUS_OPTS.map((o) => (o.v === 'ended' ? Object.assign({}, o, { label: endedLabel() }) : o)), st.status, (v) => { st.status = v; page = 1; headerSorted = false; render(); renderBacklog(); }, 'sm')),
        h('span.grow'), summary), tagRow);
      // header sorting like the leaderboard; the Ended tab keeps its pipeline order unless a header is chosen
      const SORTS = { q: (q) => (q.q || '').toLowerCase(), c: (q) => (q.cat || '').toLowerCase(), p: (q) => { if (q.settled) return -1; const x = probNow(q); return x ? x.p : -1; }, sw: (q) => (q.sw || 0) * 1e9 + (q.s || 0), oi: (q) => (q.oi || 0) * 1e9 + (q.s || 0), b: (q) => (q.b || 0) * 1e9 + (q.s || 0), v7: (q) => { const v = P.questionVolume(q); return (v.d7 != null ? v.d7 : v.raw7) || 0; }, end: (q) => q.end || Infinity, l: (q) => q.l || 0 };
      let headerSorted = false;
      const onSort = (k) => { if (!SORTS[k]) return; if (st.col.key === k && (headerSorted || st.status !== 'ended')) st.col.desc = !st.col.desc; else st.col = { key: k, desc: !['q', 'c', 'end'].includes(k) }; headerSorted = true; page = 1; MD.router.setParams({ col: st.col.key === 'sw' ? null : st.col.key, dir: st.col.desc ? null : 'asc' }, { silent: true }); render(); };
      // the link to the full explorer appears once the API probe says this origin may query the exchange directly
      Promise.resolve(liveP).then((ok) => { live = !!ok; if (!live || ctx.signal.aborted) return; controls.appendChild(h('div.row.wrap', { style: { marginTop: '8px' } }, h('span.dim.small', 'Only questions with Meridian bets are listed.'), h('a.small', { href: '#/predict/questions?all=1', onclick: (e) => { e.preventDefault(); MD.router.setParams({ all: '1', q: st.search || null, cat: st.cat || null }); } }, 'Search all ' + (snap.questions ? U.fmtCompact(snap.questions.all, 0) + ' ' : '') + 'questions on the exchange'))); }).catch(() => {});
      const refreshEndedLabel = () => { const btn = Array.from(controls.querySelectorAll('.status-seg button')).find((x) => x.textContent.startsWith('Ended')); if (btn) btn.textContent = endedLabel(); };
      const backlog = h('div');
      const renderBacklog = () => {
        if (st.status !== 'ended') { U.clear(backlog); return; }
        const stuck = all.filter((q) => P.atStake(q) && alive(q) && R.state(q, qId(q)).stuck);
        if (!stuck.length) { U.clear(backlog); return; }
        // predictions, not questions: a combo touching several stuck questions is one payout
        const preds = new Map(); let oldest = 0;
        for (const q of stuck) for (const p of q.op || []) { const ps = R.predictionState(p.k); if (ps.code !== 'won' || P.cashedOut(p) || !(ps.at > 0)) continue; const d = Math.floor((U.now() - ps.at) / 86400000); if (d < R.STUCK_DAYS) continue; preds.set(p.id, p.s || 0); if (d > oldest) oldest = d; }
        const waiting = Array.from(preds.values()).reduce((a, x) => a + x, 0);
        // why: Meridian learns a result only when a relay transaction on Polygon sends it over LayerZero; the settlement
        // bot sends one for every listed question and skips unlisted ones (isPublic false)
        const unlisted = stuck.filter((q) => q.pub === false).length;
        const why = !unlisted ? '' : ` ${unlisted === stuck.length ? (stuck.length > 1 ? 'All of these questions are' : 'The question is') : unlisted + ' of these questions are'} unlisted on Meridian. Meridian learns a result only when a relay transaction on Polygon sends it over, and its settlement bot does not send one for unlisted questions. A single relay per question (by Meridian or anyone, ${P.res.relayFee ? 'a fee of about ' + P.res.relayFee + ' POL' : 'a small fee in POL'}) would make the payout claimable.`;
        U.replace(backlog, h('div.card', { style: { borderColor: 'var(--amber)', padding: '10px 14px' } }, h('div.row.wrap', { style: { gap: '8px', alignItems: 'baseline' } }, UI.chip('unresolved on Meridian', 'amber'),
          h('span.small', `${preds.size} prediction${preds.size > 1 ? 's' : ''} whose legs have all resolved in the bettor's favour on Polymarket, the last one more than ${R.STUCK_DAYS} days ago (oldest ${oldest} days), cannot be claimed because Meridian has not settled the question yet: ${usd(waiting)} of stakes across ${stuck.length} question${stuck.length > 1 ? 's' : ''}.${why} (Decided predictions that simply have not been claimed are a different matter and are not listed here.) The questions are listed first; click one to see the predictions and their legs.`))));
      };
      let renderSeq = 0, shown = []; const tracked = new Set();
      const loadEnded = () => {
        const t = U.now();
        const ids = Array.from(new Set(all.filter((q) => P.atStake(q) && q.end && q.end < t).flatMap((q) => [qId(q)].concat(R.legIds(q))))).filter((id) => !loadedEnded.has(id));
        ids.forEach((id) => endedIds.add(id));
        if (!ids.length || Date.now() < endedPause) return;
        ids.forEach((id) => loadedEnded.add(id));
        R.load(ids, { signal: ctx.signal, deep: false }).then(({ failed, wait }) => {
          if (ctx.signal.aborted) return;
          // (answered in full: what was given up before is worth asking for again, on the next tick)
          if (!failed.length) { endedTries = 0; endedAsk = 'first'; for (const id of loadedEnded) if (!R.get(id).loaded) loadedEnded.delete(id); }
          else if (endedTries >= ENDED_TRIES) endedAsk = 'given up';
          else {
            const ms = wait * 2 ** endedTries++; endedAsk = 'again'; endedPause = Date.now() + ms; failed.forEach((id) => loadedEnded.delete(id));
            U.sleep(ms, ctx.signal).then(loadEnded).catch(() => {});
          }
          refreshEndedLabel(); render(true); renderBacklog();
        }).catch(() => {});
      };
      loadEnded(); refreshEndedLabel();   // ("up to" while the answer is under way too)
      // the tab, search, category, tag, column and page in the link (silently), so Back from a question's bettor returns to
      // this same view
      // (never once the page is left: a late render would write this page's view into the next page's link)
      const save = () => !ctx.signal.aborted && MD.router.setParams({ q: st.search || null, cat: st.cat || null, status: st.status !== 'open' ? st.status : null, tag: st.tag || null, col: st.col.key === 'sw' ? null : st.col.key, dir: st.col.desc ? null : 'asc', page: page > 1 ? page : null }, { silent: true });
      function render(keepTracking) {
        if (ctx.signal.aborted) return;
        save();
        let rows = all.slice(); const t = U.now();
        if (st.search) { const s = st.search.toLowerCase(); rows = rows.filter((q) => (q.q + ' ' + (q.tags || []).join(' ')).toLowerCase().includes(s)); }   // a linked ?q= keeps its case
        if (st.cat) rows = rows.filter((q) => q.slug === st.cat);
        if (st.tag) rows = rows.filter((q) => (q.tags || []).includes(st.tag));
        if (st.status === 'open') rows = rows.filter((q) => P.questionOpen(q, t, () => false));   // (the dead ones too: counted, then left out below)
        else if (st.status === 'settled') rows = rows.filter((q) => q.settled);
        else if (st.status === 'ended') rows = rows.filter((q) => P.atStake(q) && q.end && q.end < t);
        // after the search and category filters, so the count of the ones left out follows them too
        const hideDead = st.status === 'ended' || st.status === 'open';
        const deadN = hideDead ? rows.filter((q) => !alive(q)).length : 0;
        if (hideDead) rows = rows.filter(alive);
        rows = st.status === 'ended' && !headerSorted ? byStage(rows) : U.sortBy(rows, SORTS[st.col.key] || SORTS.sw, st.col.desc);
        const total = rows.length; const pages = Math.max(1, Math.ceil(total / PAGE)); if (page > pages) page = pages;
        const slice = rows.slice((page - 1) * PAGE, page * PAGE); shown = slice;
        (keepTracking ? U.replaceLive : U.replaceNow)(wrap, UI.table({ rowKey: (c) => qId(c), sort: st.status === 'ended' && !headerSorted ? null : st.col, onSort, cols: [
          { key: 'q', label: 'Question', sortVal: 1, render: (c) => h('div', { style: { whiteSpace: 'normal', minWidth: '220px', maxWidth: '520px', lineHeight: '1.3' } }, h('div', U.kid(c.q)), qSub(snap, c)) },
          { key: 'c', label: 'Category', sortVal: 1, cls: 'cell-wrap', render: (c) => c.cat || '—' },
          { key: 'p', label: 'Probability', num: true, sortVal: 1, title: PROB_TITLE, render: probCell },
          { key: 'sw', label: 'Staked on Meridian', num: true, sortVal: 1, title: 'Bettor stakes of every prediction that includes this question (a combo\'s whole stake counts on each of its questions) · predictions', render: (c) => h('div', { style: { lineHeight: '1.25' } }, c.sw ? usd(c.sw, { compact: true }) : h('span.dim', '$0'), c.n ? h('div.xs.dim', { style: { whiteSpace: 'normal' } }, `${c.n}\u00a0prediction${c.n > 1 ? 's' : ''}${c.l ? ' · last\u00a0' + U.fmtAgo(c.l).replace(/ /g, '\u00a0') : ''}`) : null) },
          { key: 'oi', label: 'Meridian OI', num: true, sortVal: 1, title: snap.oiFrom === 'chain' ? 'Meridian\'s open interest on this question, as its app counts it (Sort by Open Interest): the collateral still in escrow behind the predictions on it, i.e. the position tokens of open bets still in circulation and the winning tokens of decided ones not yet redeemed (a combo counts in full on each of its questions), read on-chain for the snapshot. Meridian\'s API gives unlisted questions 0; this is their real figure · open predictions and their bettor stakes' : 'Estimated from the predictions (this snapshot has no on-chain reading of it): stake + maker collateral of every prediction on the question not yet settled, a combo in full on each of its questions; it overstates where a market maker bought a bet back and merged it, which Meridian\'s own figure does not · open predictions and their bettor stakes', render: (c) => h('div', { style: { lineHeight: '1.25' } }, c.oi ? usd(c.oi, { compact: true }) : h('span.dim', '$0'), betsNote(c) ? h('div.xs.dim', { style: { whiteSpace: 'normal', maxWidth: '200px', marginLeft: 'auto' } }, betsNote(c)) : null) },
          { key: 'v7', label: 'Vol 7d', num: true, sortVal: 1, title: volColTitle('7d'), render: (c) => volCell(c, '7d') },
          ...resCols(slice),
          { key: 'l', label: '', name: 'Source', render: (c) => (webUrl(c.src) ? srcBtn(c.src) : '') },
        ], rows: slice, phone: { title: 'q', aside: 'sw', wide: ['r'] }, empty: st.status === 'ended' ? 'Nothing waiting for resolution' : 'No questions match', onRow: show }), UI.pager({ page, pageSize: PAGE, total, onPage: (p) => { page = p; render(); wrap.scrollIntoView({ block: 'start' }); } }));
        // (the Open tab's own questions are not asked for all at once, only what has ended: a combo's ended leg may have lost it)
        const gap = st.status === 'ended' || (hideDead && endedAsk !== 'first') ? rows.filter(unread).length : 0, some = gap === total ? (gap === 1 ? 'it' : 'any of them') : U.fmtNum(gap, 0) + ' of them';
        const gapNote = !gap ? '' : endedAsk === 'first' ? ` · checking ${gap === total ? 'them' : some} with Polymarket…` : ` · Polymarket did not answer for ${some}${endedAsk === 'again' ? ' yet (asked again shortly)' : ' (reload the page to ask again)'}: ${gap === 1 ? 'it' : 'some of these'} may have nothing at stake any more`;
        const deadNote = deadN ? ` · ${U.fmtNum(deadN, 0)} more not listed: nothing is at stake on ${deadN === 1 ? 'it' : 'them'} any more (every open bet was cashed out to a market maker, or has a leg resolved against the bettor on Polymarket)` : '';
        U.replace(summary, (st.status === 'ended' ? `${U.fmtNum(total, 0)} ended, not settled yet` : `${U.fmtNum(total, 0)} question${total === 1 ? '' : 's'} with Meridian bets`) + gapNote + deadNote);
        // rows that move onto the page once their state is known (the Ended tab re-sorts by stage) need their oracle and
        // price checks too, not only the ones visible on the first render
        if (!keepTracking || slice.some((q) => !tracked.has(qId(q)))) { slice.forEach((q) => tracked.add(qId(q))); const my = ++renderSeq; trackResolution(slice, ctx, () => render(true), () => my === renderSeq); }
      }
      U.replace(body, controls, backlog, h('div.card.tight', wrap), hotCard(snap, all, show), h('div.footer-note', 'Only questions people have bet on through Meridian: those with money still on them (open predictions, or decided ones not yet claimed), then the questions of the most recently settled predictions' + (snap.recentFrom ? ', back to those settled ' + U.fmtDateTime(snap.recentFrom) : '') + ', ' + U.fmtNum(all.length, 0) + ' questions in all, as of the snapshot ', U.agoEl(snap.builtAt), UI.staleNote(snap.builtAt, 'the publishing job may be down'), (snap.questions ? ` (the exchange lists ${U.fmtNum(snap.questions.all, 0)} questions in total)` : '') + '. A combo counts in full on every question it includes, so stakes and open interest overlap across rows and do not add up to a total.' + (live ? '' : ' Searching every question on the exchange needs live API access, which the Predict API does not grant to this domain.')), resFootnote());
      render(); if (route.params.question) openId(route.params.question);
      // (shown: the rows on screen, whose midpoints are asked again once a minute is up)
      resTicker(ctx, (n) => { loadEnded(); refreshEndedLabel(); render(true); loadMids(shown.map(qId), ctx.signal).then((ok) => { if (ok && !ctx.signal.aborted) render(true); }).catch(() => {}); if (n % 4 === 0) reResolve(shown.map(qId), ctx, () => render(true)); });
    });
  }

  // =====================================================================
  // Market makers
  // =====================================================================
  async function mountMakers(body, route, ctx) {
    MD.setTopbar('Predict · Market makers');
    await withSnapshot(body, ctx, (snap) => {
      const a = snap.agg; const T = a.totals; const cv = h('canvas'); const MK = P.splitMakers(a.makers); const M = makerCols(T, a);
      // every counterparty, one-off ones included, each with every prediction it took, as the exchange counts them; why the
      // sum is not the bettors' net turned round (what sponsors paid, the secondary market, results booked before the
      // verdict, this count), the note under the table says
      const makerPnl = U.sum(a.makers, (m) => m.pnl || 0);
      const rec = a.makers.reduce((x, m) => { const r = P.rowRecord(m); return { won: x.won + r.won, lost: x.lost + r.lost, app: x.app && r.app, vWon: x.vWon + (m.won || 0), vLost: x.vLost + (m.lost || 0) }; }, { won: 0, lost: 0, app: true, vWon: 0, vLost: 0 });
      const oneOffNote = MK.oneOff.length ? h('div.footer-note', { style: { textAlign: 'left', padding: '10px 14px' } },
        `Not market makers: ${MK.oneOff.length === 1 ? 'a wallet that' : MK.oneOff.length + ' wallets that'} took the other side of fewer than ${P.MAKER_MIN} predictions (a one-off or a test, not a market): `,
        ...MK.oneOff.flatMap((m, i) => [i ? ', ' : '', bettorLink(m.address, 4), ` (${U.fmtNum(m.n, 0)} prediction${m.n === 1 ? '' : 's'}, ${usd(m.wagered)} collateral, ${usd(m.pnl || 0, { sign: true })} PnL)`]),
        `. ${MK.oneOff.length === 1 ? 'It is' : 'They are'} left out of the table and the chart but counted in the tiles above (collateral, PnL, win rate and vig).`) : null;
      const tbl = UI.table({ cols: [
        { key: 'a', label: 'Market maker', render: (r) => h('div.row.row-tight', { style: { gap: '6px' } }, bettorLink(r.address, 6), makerName(r.address), U.copyBtn(r.address)) },
        { key: 'n', label: 'Predictions taken', num: true, render: (r) => U.fmtNum(r.n, 0) },
        M.share, M.committed, M.open, M.pnl, M.winRate, M.vig, M.odds, M.topCat,
        { key: 'f', label: 'Active', cls: 'cell-tight', render: (r) => h('span.dim', U.fmtDate(r.first) + ' → ' + U.fmtAgo(r.last)) },
      ], rows: MK.makers, onRow: (r) => { MD.router.go(bettorUrl(r.address)); } });
      // the Overview's bettor net result against the Maker PnL, from the aggregate: what makes them part
      const reconcile = (() => {
        if (!a.secondary) return null;
        const others = a.secondary.toOthers || 0, early = T.bettorPnl + makerPnl + others;
        // the bettors' side is their own money, the makers' the whole stakes (a snapshot from before the sponsored stakes
        // were read keeps the sentence below)
        if (T.sponsored != null) {
          return h('div.footer-note', `Each prediction is zero-sum: what the bettor's side makes, the counterparty loses. The Overview's bettor net result (${usd(T.bettorPnl, { sign: true })}) is still not the Maker PnL (${usd(makerPnl, { sign: true })}) with the sign reversed: `
            + (sponsored(T.sponsored) ? `it counts the bettors' own money only, and sponsors paid ${usd(T.sponsored)} of their stakes; ` : '') + 'a token sale counts when it is made, and a wallet that holds both sides of a pick books the sure payout when it has both, before the verdict'
            + (Math.abs(others) >= 1 ? `; and wallets that bought position tokens without ever betting or taking a bet made ${usd(others, { sign: true })} on the secondary market` : '') + '. Each maker\'s PnL counts every prediction it took, as its account history at the exchange does.');
        }
        return h('div.footer-note', `Each prediction's result is zero-sum between the bettor and the counterparty. The Overview's bettor net result (${usd(T.bettorPnl, { sign: true })}) is the Maker PnL (${usd(makerPnl, { sign: true })}) with the sign reversed`
          + (Math.abs(others) >= 1 ? `, minus ${usd(others, { sign: true })} made on the secondary market by wallets that bought position tokens without ever betting or taking a bet` : '')
          + (Math.abs(early) >= 1 ? `, plus ${usd(early, { sign: true })} booked on predictions not decided yet (a token sale counts when it is made, and a wallet that holds both sides of a pick books the sure payout when it has both; tokens still held count at the verdict)` : '') + '.');
      })();
      U.replace(body,
        h('div.card', h('h2', { style: { marginBottom: '6px' } }, 'Who takes the other side'), h('p.muted', { style: { margin: '0 0 2px', maxWidth: '900px' } }, 'Market makers compete to take the other side of every bet, and the best quote locks its odds: who they are, how much they commit and how it has gone for them.'), UI.explain(h('p.muted', { style: { margin: 0, maxWidth: '860px' } }, 'Every Meridian prediction is an RFQ auction: the bettor broadcasts a stake, market makers compete to take the other side, and the winning quote locks the odds (', h('a', { href: 'https://docs.meridian.xyz/trading/predictions/placing-a-prediction', target: '_blank', rel: 'noopener' }, 'Meridian\'s docs'), '). The counterparty address is public on every prediction, so this page shows exactly who is making the market, how much they commit, and how it has gone for them.'), 'What this page shows'), h('div.dim.small', { style: { marginTop: '8px' } }, snapNoteEl(snap))),
        h('div.stats', UI.stat('Market makers', String(MK.makers.length), MK.oneOff.length ? `+ ${MK.oneOff.length} one-off counterpart${MK.oneOff.length === 1 ? 'y' : 'ies'}` : null),
          UI.stat('Maker collateral', usd(U.sum(a.makers, (m) => m.wagered || 0), { compact: true }), snap.remote ? 'committed since launch' : `on predictions placed in the last ${snap.windowDays} days`),
          UI.stat('Maker PnL', usd(makerPnl, { sign: true }), 'decided predictions, claimed or not' + (a.secondary && Math.abs(a.secondary.toMakers) >= 1 ? ' · incl. ' + usd(a.secondary.toMakers, { sign: true, compact: true }) + ' from secondary-market trades' : ''), U.pnlClass(makerPnl)),
          // the counterparties' records as Meridian's app counts them, added up
          UI.stat('Maker win rate', h('span', { title: recTitle(rec.app, rec.vWon, rec.vLost) }, rec.won + rec.lost ? winPct((rec.won / (rec.won + rec.lost)) * 100) : '—'), rec.app ? 'of decided predictions, as Meridian\'s app counts them' : null),
          vigStat('Avg vig quoted', a.vig.overall.avg, a.vig.coverage, a.vig.coverage ? vigLine(a.vig.coverage, a.vig.coverage.clean) : 'locked odds vs Polymarket at bet time'),
          a.vig.overall.cost != null ? priceStat('Price of a bet', a.vig.overall, a.vig.coverage, a.vig.d30.overall, false, 'same predictions, every dollar alike') : vigStat('Stake-weighted vig', a.vig.weighted, a.vig.coverage, 'same predictions · big bets count more')),
        h('div.card.tight', tbl, oneOffNote),
        reconcile,
        h('div.card', h('h3', { style: { marginBottom: '10px' } }, 'Maker PnL'), h('div.chart-box.sm', cv)));
      C.bars(cv, MK.makers.map((m) => U.shortAddr(m.address)), MK.makers.map((m) => m.pnl), { horizontal: true });
    });
  }

  // =====================================================================
  // Vig & edge
  // =====================================================================
  async function mountVig(body, route, ctx) {
    MD.setTopbar('Predict · Vig & edge');
    // a page of Meridian Predict's docs, in a new tab
    const doc = (p, text) => h('a', { href: 'https://docs.meridian.xyz/trading/predictions' + p, target: '_blank', rel: 'noopener' }, text);
    await withSnapshot(body, ctx, (snap) => {
      const v = snap.agg.vig; const cv = h('canvas'), cCat = h('canvas'), cOdds = h('canvas'); const cov = v.coverage || null;
      if (!cov || !(cov.withAtBet != null ? cov.withAtBet : cov.clean)) { U.replace(body, h('div.card', h('div.empty', 'No source prices at bet time in this snapshot yet. The snapshot builder fetches them from the source markets\' price histories; the next published snapshot will have them.'))); return; }
      const col = C.colors();
      // The page's charts (user 12-09: two charts and five tables read as lacking). A chart card, its note under it; the
      // tables stay, folded behind "The numbers" under their charts, each with its title over it (no card in a card).
      const chartCard = (title, canvas, note) => h('div.card', h('h3', { style: { marginBottom: '10px' } }, title), h('div.chart-box', canvas), note ? h('p.dim.small', { style: { margin: '8px 0 0' } }, note) : null);
      const sub = (title, table) => h('div', h('div.card-head', h('h2', title)), table);
      // an odds range on a chart's axis: "5–10", its % in the axis's title (short: a phone slants seven of them, none is left out)
      const oddsTick = (b) => Math.round(b.from * 100) + '–' + Math.round(b.to * 100);
      const ODDS_AXIS = 'Locked odds, %';
      const THIN = 100;   // a category with fewer predictions is left to the tables: its average is a handful of bets
      const cats = v.byCat.filter((c) => c.n >= THIN && c.avg != null), thin = v.byCat.filter((c) => c.n > 0 && c.n < THIN);
      const oddsQ = v.byOddsBucket.filter((b) => b.n && b.avg != null);
      const money = v.overall.cost != null;   // (else a snapshot with the points alone)
      const sumTbl = (rows, labelKey, labelFn) => UI.table({ cols: [
        { key: 'k', label: labelKey, cls: 'cell-wrap', render: labelFn },
        { key: 'n', label: 'Predictions', num: true, render: (r) => U.fmtNum(r.n, 0) },
        money ? { key: 'cost', label: 'Price', num: true, cls: 'cell-tight', title: 'What the odds took of the stakes: stake × vig ÷ locked odds, added up, ÷ the stakes. In brackets its 95% range, measured between bettors', render: (r) => (r.cost == null ? '—' : h('span', { class: vigNow(cov) === false ? 'muted' : '' }, pct(r.cost), r.costLo == null ? null : h('span.dim.xs', ` (${costSpan(r).slice('95% range '.length).replace(/%/g, '')})`))) } : null,
        { key: 'avg', label: 'Avg vig', num: true, render: (r) => avgVigEl(r.avg, vigNow(cov)) },
        { key: 'med', label: 'Median vig', num: true, render: (r) => avgVigEl(r.median, vigNow(cov)) },
        { key: 'sh', label: 'Above fair', num: true, title: 'Share of predictions where the bettor paid more than the source probability', render: (r) => (r.share == null ? '—' : U.fmtPct(r.share * 100, { dp: 0 })) },
      ].filter(Boolean), rows, phone: { wide: ['cost'], half: true } });
      // ---- ex-post: locked odds vs what actually happened, on settled bets ----
      // The 95% range of an ROI (roiLo to roiHi: how far it moves when the bettors behind it are drawn again, since one
      // bettor's bets are no independent trials). Red or green only where the range leaves out zero: a figure that a few large
      // bets could have made must not read as a finding. A snapshot from before the ranges colours none.
      const roiTxt = (x) => U.fmtPct(x * 100, { sign: true, dp: 1 });
      const hasRange = (r) => r.roi != null && r.roiLo != null && r.roiHi != null;
      const roiTone = (r) => (!hasRange(r) ? '' : r.roiLo > 0 ? 'pos' : r.roiHi < 0 ? 'neg' : '');
      const roiRange = (r) => roiTxt(r.roiLo) + ' to ' + roiTxt(r.roiHi);
      const roiCell = (r) => (r.roi == null ? h('span.dim', '—') : h('span', { class: roiTone(r) }, roiTxt(r.roi), hasRange(r) ? h('span.dim.xs', ' (' + roiRange(r).replace(/%/g, '') + ')') : null));
      // The 95% interval on the hit rate. 'shared' (the snapshot simulates bets on one question winning or losing together):
      // ± around the hit rate, and the gap is outside it when |gap| > ±. Older snapshots carry a Wilson half-width, which is
      // centred off the raw hit rate: its bounds are worked out here and the implied rate is tested against them.
      const range = (r) => {
        if (r.ciKind === 'shared') return { lo: Math.max(0, r.hit - r.ci), hi: Math.min(1, r.hit + r.ci) };
        if (r.lo != null) return { lo: r.lo, hi: r.hi };
        const z = 1.96, c = (r.hit + (z * z) / (2 * r.n)) / (1 + (z * z) / r.n); return { lo: Math.max(0, c - r.ci), hi: Math.min(1, c + r.ci) };
      };
      const outside = (r) => { if (r.ci == null) return false; if (r.ciKind === 'shared') return Math.abs(r.gap) > r.ci; const b = range(r); return r.implied < b.lo || r.implied > b.hi; };
      const hitCell = (r) => (r.hit == null ? h('span.dim', '—') : h('span', U.fmtPct(r.hit * 100, { dp: 1 }), r.ci == null ? null : r.ciKind === 'shared' ? h('span.dim.xs', ' ±' + U.fmtNum(r.ci * 100, 1)) : h('span.dim.xs', ' (' + U.fmtNum(range(r).lo * 100, 1) + '–' + U.fmtNum(range(r).hi * 100, 1) + ')')));
      const gapCell = (r) => (r.gap == null ? h('span.dim', '—') : h('span', { class: outside(r) ? (r.gap > 0 ? 'neg' : 'pos') : 'dim', title: outside(r) ? 'The implied rate is outside the 95% interval of the realized one' : 'Within the 95% interval: could be luck' }, pp(r.gap)));
      const realTbl = (rows, labelKey, labelFn) => UI.table({ cols: [
        { key: 'k', label: labelKey, cls: 'cell-wrap', render: labelFn },
        { key: 'n', label: 'Decided', num: true, render: (r) => U.fmtNum(r.n, 0) },
        { key: 'imp', label: 'Implied', num: true, title: 'Average locked odds = the win probability the bettors paid for', render: (r) => (r.implied == null ? '—' : U.fmtPct(r.implied * 100, { dp: 1 })) },
        { key: 'hit', label: 'Realized', num: true, title: 'Share actually won, with its 95% interval (bets on the same question counted as winning or losing together)', render: hitCell },
        { key: 'gap', label: 'Implied − realized', num: true, title: 'Positive = bettors won less often than they paid for; coloured when the implied rate is outside the 95% interval', render: gapCell },
        { key: 'roi', label: 'Bettor ROI', num: true, cls: 'cell-tight', title: 'Each bet\'s result (payout − stake, or the stake lost) ÷ stake, whoever paid the stake, as if every position was held to the verdict, before secondary-market trades; the maker side of the same bets is its mirror image' + (hasRange(v.realized.overall) ? '. In brackets its 95% range, measured between bettors; coloured only where that range leaves out zero' : ''), render: roiCell },
      ], rows, phone: { wide: ['roi'], half: true } });
      const bucketLabel = (b) => pct(b.from, 0) + '–' + pct(b.to, 0);
      // what the bets with a price have lost since, in the price's unit (a gain, should it come to one, under its own word)
      const same = v.same && v.same.overall.n ? v.same : null;
      const lostOf = (g) => { const won = g.lost < 0, [lo, hi] = won ? [-g.lostHi, -g.lostLo] : [g.lostLo, g.lostHi]; return { word: won ? 'won' : 'lost', x: pct(Math.abs(g.lost)), span: g.lostLo == null ? null : `95% range ${pct(lo)} to ${pct(hi)}`, tone: g.lostLo == null ? '' : g.lostLo > 0 ? 'neg' : g.lostHi < 0 ? 'pos' : '' }; };
      // plain-language card for bettors, written from the numbers so it stays true as the snapshot changes
      const bettorNote = (r) => {
        if (!r || !r.overall.n) return null;
        const o = r.overall, inRange = (x) => (hasRange(x) ? ` (95% range ${roiRange(x)})` : '');
        // contiguous odds buckets with enough bets and a clearly negative money result, with their wins against the wins
        // their locked odds implied (only these are stated: a positive run can rest on one wallet, which a pooled figure hides)
        // (combo: what of their stakes is on combos, where the snapshot has it: snapshots from before 20 Oct do not)
        // with ranges, only the buckets whose whole range is below zero, each on its own beside its range (one of two together is not known)
        const runs = (pred) => { const out = []; for (const b of r.byOddsBucket) { if (b.n >= 100 && pred(b)) { const w = b.hit * b.n, e = b.implied * b.n, cs = b.comboStake == null ? null : b.comboStake; const last = out[out.length - 1]; if (last && last.to === b.from && !hasRange(b)) { last.to = b.to; last.stake += b.stake; last.pnl += b.pnl; last.wins += w; last.exp += e; last.combo = last.combo == null || cs == null ? null : last.combo + cs; } else out.push({ from: b.from, to: b.to, stake: b.stake, pnl: b.pnl, wins: w, exp: e, combo: cs, roiLo: b.roiLo, roiHi: b.roiHi }); } } return out.map((x) => Object.assign(x, { roi: x.pnl / x.stake })); };
        const bad = runs((b) => b.roi < -0.1 && (!hasRange(b) || b.roiHi < 0));
        const list = (arr, f) => { const s = arr.map(f); return s.length > 2 ? s.slice(0, -1).join(', ') + ' and ' + s[s.length - 1] : s.join(' and '); };
        const runTxt = (x) => `${bucketLabel(x)} odds have returned ${roiTxt(x.roi)} of their stakes${inRange(x)}, winning ${U.fmtNum(x.wins, 0)} times where their odds implied ${U.fmtNum(x.exp, 0)}` + (x.combo != null && x.stake > 0 ? ` (${U.fmtPct((x.combo / x.stake) * 100, { dp: 0 })} of that money on combos)` : '');
        const types = [['singles', r.singles], ['combos with every leg on a different match', r.combosOnly], ['combos with legs on one match or asset', r.combosSameEvent]].filter(([, x]) => x.n >= 100);
        const li = (t, ...c) => h('li', { style: { margin: '0 0 6px' } }, h('b', { style: { color: 'var(--text-1)' } }, t + ' '), ...c);
        // (priced in and lost: on the same bets and in the same unit, so the two can be set side by side)
        const s = same && lostOf(same.overall), both = (g) => `${pct(g.cost)} and ${pct(g.lost)}`;
        return h('div.card', { style: { borderColor: 'var(--accent)' } }, h('h3.wide-only', { style: { marginBottom: '8px' } }, 'How to read this if you bet'),
          UI.explain(h('ul.muted', { style: { margin: 0, paddingLeft: '18px', maxWidth: '900px' } },
            s ? li('Priced in and really lost.', `On the same ${U.fmtNum(same.overall.n, 0)} decided bets the odds had priced in a loss of ${pct(same.overall.cost)} of the stakes${same.overall.costLo == null ? '' : ` (${costSpan(same.overall)})`}, and bettors have really ${s.word} ${s.x}${s.span ? ` (${s.span})` : ''}${same.singles.n && same.combosOnly.n ? `. Priced in and lost on singles: ${both(same.singles)}, on combos: ${both(same.combosOnly)}` : ''}. What is priced in is known when a bet is placed; what is lost has luck in it too. These are the decided bets with ${srcPrice(cov)}, combos with legs on one match left out; all ${U.fmtNum(o.n, 0)} decided bets together have returned ${roiTxt(o.roi)} of their ${U.fmtUsd(o.stake, { compact: true })} in stakes${inRange(o)}.`)
              : li('Two measures.', `Quoted (top of the page): how far the locked odds sat from ${srcPrice(cov)} at that moment, ${pp(v.overall.avg)} on average (median ${pp(v.overall.median)}), on singles and on combos with every leg on a different match (${vigLine(cov, v.overall.n)}). Realized (bottom): decided bets, claimed or not, have returned ${roiTxt(o.roi)} of their ${U.fmtUsd(o.stake, { compact: true })} in stakes${inRange(o)}, pooled over all bettors and every bet type. They cover different bets and use different units, so they do not compare directly: the same gap in points costs a larger share of the stake the lower the odds.`),
            bad.length ? li('Where the money goes.', `Bets at ${list(bad, runTxt)}. Long shots losing the most is the rule on other markets too (the end of this page).`) : null,
            types.length ? li('Bet type.', `Returned so far, pooled: ${list(types, ([k, x]) => k + ' ' + roiTxt(x.roi) + (hasRange(x) ? ` (${roiRange(x)})` : ''))} of stakes${types.some(([, x]) => hasRange(x)) ? ', the 95% range of each in brackets' : ''}.`) : null,
            li('Read it right.', 'Look at Bettor ROI, not the hit-rate gap: a one-point shortfall at 3% odds costs a third of the stake, at 60% odds about 1.7% of it. A gap inside the 95% interval' + (hasRange(o) ? ', or an ROI whose 95% range includes zero,' : '') + ' could be luck. Results count from the exchange\x27s verdict, so unclaimed wins and losses are in. These are pooled past results, not a forecast and not advice: a few large bets or a small sample can swing a bucket, and a single bettor\x27s own result can differ widely from the pool, in either direction.')), 'How to read this if you bet'));
      };
      // the page's themes on other markets, each with its source (user 10-20: what is not Meridian's own data must be shown to
      // hold elsewhere); every figure checked against its source on 20 Oct 2026
      const src = (href, text) => h('a', { href, target: '_blank', rel: 'noopener' }, text);
      const KALSHI = 'https://www.ifo.de/DocDL/cesifo1_wp12122.pdf', NEVADA = 'https://www.library.unlv.edu/gaming/reports/NV_sportsbetting.pdf',
        RACING = 'https://www.nber.org/papers/w15923', POLY = 'https://arxiv.org/abs/2609.12878',
        UKGC = 'https://www.gamblingcommission.gov.uk/licensees-and-businesses/guide/in-play-or-in-running-betting';
      const elsewhere = (r) => {
        const o = r && r.overall && r.overall.n ? r.overall : null;
        const luck = o && hasRange(o) && !roiTone(o) ? ', which could still be luck: the 95% range of the bettors\' ROI includes zero' : '';
        const ours = !o || o.roi == null ? '' : o.roi < 0 ? ` On Meridian, the makers have kept ${U.fmtPct(-o.roi * 100, { dp: 1 })} of the stakes on decided bets so far${luck}.` : ` On Meridian, the bettors are ahead of the makers so far (${U.fmtPct(o.roi * 100, { sign: true, dp: 1 })} of the stakes)${luck}.`;
        const li = (t, ...c) => h('li', { style: { margin: '0 0 6px' } }, h('b', { style: { color: 'var(--text-1)' } }, t + ' '), ...c);
        return h('div.card', h('h3', { style: { marginBottom: '8px' } }, 'The same patterns on other markets'),
          h('ul.muted', { style: { margin: 0, paddingLeft: '18px', maxWidth: '900px' } },
            li('The side that quotes the price earns a margin.', 'On Kalshi, traders who posted prices (makers) lost far less than those who took them: −12% against −31% per contract, 2021–25 (', src(KALSHI, 'Bürgi, Deng & Whelan 2026'), '). Sportsbooks build their margin into the odds: Nevada\'s kept 5.73% of all sports bets since 1984 (', src(NEVADA, 'UNLV Center for Gaming Research'), ').' + ours),
            li('Long shots lose the most.', 'Kalshi contracts under 10¢ lost over 60% of the money put on them (', src(KALSHI, 'Bürgi, Deng & Whelan'), '), and horses at 100/1 or longer return about −61% (', src(RACING, 'Snowberg & Wolfers 2010'), '). On Meridian the long odds come mostly from combos, and parlays are where sportsbooks earn most: Nevada\'s kept 30.74% of parlay stakes since 1992. On Polymarket itself the effect is small and depends on how it is measured, and in sports long shots even gained (', src(POLY, 'Cardozo & Rivero-Wildemauwe 2026'), ').'),
            li('Polymarket\'s price is a fair yardstick.', 'Across 588 million trades, its prices for long shots and favourites were off by less than one percentage point on average (', src(POLY, 'Cardozo & Rivero-Wildemauwe'), '), which is why its price at the moment of a bet stands in for the fair one here' + (cov.kalshi ? ' (Kalshi\'s own for a question mirrored from there)' : '') + '.'),
            li('Live prices lag.', 'In-play, an offered price can trail a game that has just moved: the UK Gambling Commission describes bots betting on such stale prices, and sportsbooks and exchanges delay in-play bets so their odds keep up (', src(UKGC, 'UK Gambling Commission'), ').')),
          h('p.dim.small', { style: { margin: '6px 0 0' } }, 'Other markets\' figures as each source reports them, checked against it on 20 Oct 2026. Every figure about Meridian on this page is computed from its own data.'));
      };
      const realizedSection = (r) => {
        if (!r || !r.overall.n) return null;
        const o = r.overall; const cRoi = h('canvas'), cWin = h('canvas');
        const buckets = r.byOddsBucket.filter((b) => b.n >= 30 && b.implied > 0);
        // combos with a leg whose Polymarket event is unknown get a row of their own, so the rows add up to the decided
        // predictions above (146 of them were left out of the table, in the overall figures only)
        const splits = [{ k: 'Singles', ...r.singles }, { k: 'Combos · different matches', ...r.combosOnly }, { k: 'Combos · legs on one match or asset', ...r.combosSameEvent }]
          .concat(r.combosUnknown && r.combosUnknown.n ? [{ k: 'Combos · a leg\'s match unknown', ...r.combosUnknown }] : []);
        const sec = snap.agg.secondary, T = snap.agg.totals;
        const node = h('div.stack', { style: { marginTop: '8px' } },
          h('div.card', h('h2', { style: { marginBottom: '6px' } }, 'Quote-implied vs realized'), UI.explain([h('p.muted', { style: { margin: '0 0 6px', maxWidth: '900px' } }, 'The other way to measure the edge, needing no source price at all: on decided bets (the exchange\x27s verdict is in, claimed or not), the odds the bettors locked are the win probability they paid for; compare that with how often they actually won. Outcomes carry the real correlation between legs and any skill the bettors have, so this is the maker\'s realized edge rather than a quoted one. It costs waiting for the verdict and some luck: the interval shown is a 95% interval on the hit rate that allows for bets on the same question winning or losing together, and a gap inside it may be chance.'), h('p.muted.small', { style: { margin: 0 } }, 'Money matters more than counts here: a bet at 3% odds that hits 2% of the time loses a third of its stakes on average, while the same one-point gap at 60% odds costs about 1.7% (59 ÷ 60 − 1). Bettor ROI is each bet\'s result (payout − stake, or the stake lost) ÷ stake, as if every position was held to the verdict, and is the number to read; the maker side of the same bets is its mirror image.' + (sponsored(T.sponsored) ? ` It is about the price of the bets, so it takes every stake whole, whoever paid it; the Overview\'s bettor net result counts the bettors\' own money only (sponsors paid ${U.fmtUsd(T.sponsored, { compact: true })} of the stakes)` + (sec && Math.abs(sec.toBettors) >= 1 ? ` and the secondary-market trades between wallets (${U.fmtUsd(sec.toBettors, { sign: true, compact: true })} to bettors)` : '') + ', so it differs from ROI × stake by that much.'
            : sec && Math.abs(sec.toBettors) >= 1 ? ` The Overview\'s bettor net result also counts the secondary-market trades between wallets (${U.fmtUsd(sec.toBettors, { sign: true, compact: true })} to bettors), so it differs from ROI × stake by that much.` : '')),
          h('p.muted.small', { style: { margin: '6px 0 0' } }, hasRange(o) ? 'The 95% range beside a Bettor ROI shows how much it hangs on a few bettors: with the bettors drawn again at random, 95 of 100 results fall inside it, so a figure whose range includes zero could be luck, and only one whose range leaves out zero is coloured. A figure with very few bettors behind it has no range, and with not many more the range is rather too narrow than too wide.' : 'This snapshot has no 95% range for the Bettor ROI, so none is coloured: a few large bets can make one.')])),
          h('div.stats', UI.stat('Decided bets', U.fmtNum(o.n, 0), U.fmtUsd(o.stake, { compact: true }) + ' staked · claimed or not'), UI.stat('Implied win rate', U.fmtPct(o.implied * 100, { dp: 1 }), 'avg locked odds'), UI.stat('Realized win rate', U.fmtPct(o.hit * 100, { dp: 1 }), o.ciKind === 'shared' ? '± ' + U.fmtNum(o.ci * 100, 1) + ' pp (95%, bets on one question together)' : U.fmtNum(range(o).lo * 100, 1) + '–' + U.fmtNum(range(o).hi * 100, 1) + '% (95%)'), UI.stat('Bettor ROI', roiTxt(o.roi), (hasRange(o) ? '95% range ' + roiRange(o) + ' · ' : '') + 'bet result ÷ stake · before secondary-market trades', roiTone(o)), UI.stat('Maker take', roiTxt(-o.roi), (hasRange(o) ? '95% range ' + roiRange({ roiLo: -o.roiHi, roiHi: -o.roiLo }) + ' · ' : '') + 'of stakes · the other side of the same bets', { pos: 'neg', neg: 'pos' }[roiTone(o)] || '')),
          h('div.grid.cols-2',
            chartCard('What bettors got back, by locked odds', cRoi, hasRange(o) ? 'Each dot is a range of locked odds: its bets\' result ÷ their stakes, as if held to the verdict. The line through a dot is its 95% range: red when all of it is under 0%, green when all of it is over, grey when it reaches 0%, so that result could be luck. Hover or tap a dot for the money behind it.' : 'Each bar is a range of locked odds: its bets\' result ÷ their stakes, as if held to the verdict. Hover or tap a bar for the money behind it.'),
            chartCard('Wins for every 100 the odds implied', cWin, 'Under 100, bettors won less often than the odds they locked implied. The line through a dot is its 95% interval: red when all of it is under 100, grey when it reaches 100, so that gap could be luck.')),
          foldCard('The numbers', 'win rates and bettor ROI · by bet type, locked odds and category', () => h('div',
            sub('By bet type', realTbl(splits, 'Type', (x) => x.k)),
            h('div.grid.cols-2', sub('By locked odds', realTbl(r.byOddsBucket.filter((b) => b.n), 'Bettor odds', bucketLabel)), sub('By category', realTbl(r.byCat.filter((c) => c.n >= 20), 'Category', (x) => x.cat))))));
        requestAnimationFrame(() => {
          const name = (b) => 'Locked odds ' + oddsTick(b) + '%';
          // what the bets returned: the page's "number to read", so the long shots' losses are seen, not looked up
          // (with its 95% range through it, as the chart beside it; a long shot's can run far past doubling the stake, so the
          // scale ends at +100% and the tooltip has the figures. Without ranges: bars in one colour)
          const roiOpts = { catTitle: ODDS_AXIS, axisFmt: (x) => U.fmtPct(x, { dp: 0 }), tipTitle: (i) => name(buckets[i]),
            tip: (i) => { const b = buckets[i]; return [roiTxt(b.roi) + ' of stakes', hasRange(b) ? '95% range ' + roiRange(b) : null, usd(b.pnl, { sign: true }) + ' on ' + usd(b.stake) + ' staked', U.fmtNum(b.n, 0) + ' decided bets'].filter(Boolean); } };
          const ys = buckets.map((b) => (b.roi || 0) * 100), end = (k) => buckets.map((b, i) => (hasRange(b) ? b[k] * 100 : ys[i]));
          if (hasRange(o)) C.dotRange(cRoi, buckets.map(oddsTick), ys, end('roiLo'), end('roiHi'), Object.assign(roiOpts, { ref: 0, colors: buckets.map((b) => ({ pos: col.green, neg: col.red }[roiTone(b)] || '#a1a1a8')), valueLabels: (i) => (buckets[i].roi == null ? null : U.fmtPct(ys[i], { sign: true, dp: 0 })) }, end('roiHi').some((x) => x > 100) && ys.every((x) => x < 95) ? { min: -100, max: 100 } : null));
          else C.bars(cRoi, buckets.map(oddsTick), ys, Object.assign(roiOpts, { color: '#a1a1a8', everyLabel: true, valueLabels: (i) => (buckets[i].roi == null ? null : roiTxt(buckets[i].roi)) }));
          // realized against implied as one number a range, wins per 100 the odds implied: the same shortfall in points is a
          // third of the wins at 3% odds and a sixtieth at 60%, which two bars side by side on a 0 to 100% axis never showed
          // (the 95% interval is the hit rate's, on the same scale; coloured as the tables' gap is: when 100 is outside it)
          const per = (b, x) => (x / b.implied) * 100, rg = buckets.map((b) => (b.ci == null ? { lo: b.hit, hi: b.hit } : range(b))), n0 = (x) => U.fmtNum(x, 0);
          C.dotRange(cWin, buckets.map(oddsTick), buckets.map((b) => per(b, b.hit)), buckets.map((b, i) => per(b, rg[i].lo)), buckets.map((b, i) => per(b, rg[i].hi)), {
            ref: 100, colors: buckets.map((b) => (outside(b) ? (b.gap > 0 ? col.red : col.green) : '#a1a1a8')), catTitle: ODDS_AXIS,
            valueLabels: (i) => n0(per(buckets[i], buckets[i].hit)), tipTitle: (i) => name(buckets[i]),
            tip: (i) => { const b = buckets[i]; return [n0(per(b, b.hit)) + ' wins for every 100 the odds implied', b.ci == null ? null : '95% interval ' + n0(per(b, rg[i].lo)) + ' to ' + n0(per(b, rg[i].hi)), 'won ' + pct(b.hit) + ' of ' + U.fmtNum(b.n, 0) + ' bets · odds implied ' + pct(b.implied)].filter(Boolean); },
          });
        });
        return node;
      };
      U.replace(body,
        h('div.card', h('h2', { style: { marginBottom: '6px' } }, 'What the auction costs'), h('p.muted', { style: { margin: '0 0 2px', maxWidth: '900px' } }, money ? 'The vig is the price of a bet: how much worse its odds were than the source market\'s price at that moment, as a share of the stake. A $100 bet at 10% odds with a fair chance of 8% is worth $80 when it is placed, so it costs 20% of the stake; the same 2 points at 50% odds cost 4%. It is the market maker\'s margin.' : 'The vig is how much worse a bettor\'s odds were than the source market\'s price at the moment of the bet, in percentage points. Above zero the bettor paid more than that price: the market maker\'s margin.'), UI.explain([h('p.muted', { style: { margin: '0 0 6px', maxWidth: '900px' } }, 'Meridian Predict prices each bet with a short request-for-quote auction: the request goes to every market maker and the quote with the best odds is taken. A win pays the stake plus the maker\'s collateral and Meridian charges no trading fee, so the odds a bet locks, stake ÷ (stake + maker collateral), are its whole price (Meridian\'s docs: ', doc('/placing-a-prediction', 'the auction'), ', ', doc('/odds-and-payouts', 'odds and payouts'), ', ', doc('/fees-and-collateral', 'fees'), '). The fair price is what the mirrored Polymarket market showed at the moment the bet was placed, taken from Polymarket\'s own price history, its order-book midpoint in 1- or 5-minute samples (the last one at or before the bet; for a market with no sample before it, the first one in the 6 hours after' + (cov.kalshi != null ? '; a 5-minute sample read since late December 2026 counts only where the next one is within 5 points of it, because in a fast market five minutes are long' : '') + ')' + (cov.kalshi != null ? ', and for a question mirrored from Kalshi the middle of the best bid and ask there (none where the two are far apart), from Kalshi\'s own price history' : '') + '. The difference is the vig: how much worse than the source the bettor\'s price was. Positive = the bettor paid more than the source market\'s price: the maker\'s margin over that price.' + (money ? ' Divided by the locked odds it is the share of the stake the bet costs, and a group\'s price counts every dollar staked alike; the points are in the tooltips and in "The numbers". A 95% range says how far a price moves when the bettors behind it are drawn again at random.' : '')), h('p.muted.small', { style: { margin: 0 } }, 'For combos the fair price is the product of the legs\' prices at bet time, which assumes the legs are independent. Legs on the same match (a game\'s main market and its More Markets, Exact Score or player-prop markets) or on one asset at one date and several strikes are correlated, so for those the product is not the fair price: it understates it when the legs go together (a team to win and to cover, two strikes above the same price) and overstates it for a range (above one strike but not above a higher one), and the gap mixes the maker\'s margin with its pricing of that correlation. Combos with legs on one match or asset are shown separately and kept out of the headline figures' + (cov ? `. Included: ${U.fmtNum(cov.clean != null ? cov.clean : cov.withAtBet, 0)} of ${U.fmtNum(cov.total, 0)} predictions` + (cov.from && cov.to ? ', placed ' + daySpan(cov.from, cov.to) : '') + (cov.kalshi ? `, ${U.fmtNum(cov.kalshi, 0)} of them with a leg priced on Kalshi` : '') + ((parts) => (parts.length ? ' (left out: ' + parts.join('; ') + ')' : ''))([cov.total > cov.withAtBet ? `${U.fmtNum(cov.total - cov.withAtBet, 0)} without ${cov.kalshi != null ? 'a price at bet time for every leg' : 'a Polymarket price at bet time, such as bets on the Kalshi markets Meridian has also listed since 13 Oct'}` : null, cov.sameEvent ? `${U.fmtNum(cov.sameEvent, 0)} combos with legs on one match or asset` : null, cov.withAtBet > cov.clean + (cov.sameEvent || 0) ? `${U.fmtNum(cov.withAtBet - cov.clean - (cov.sameEvent || 0), 0)} combos whose legs may be on one match` : null].filter(Boolean)) : '') + '.'),
          h('p.muted.small', { style: { margin: '6px 0 0' } }, 'One cost the vig cannot show: a leg that resolves 50/50 (a cancelled or tied match) counts as a loss on Meridian (', doc('/resolution-and-settlement', 'resolution'), '), while on Polymarket each side\'s share then pays 50¢. Where a market can end that way, Polymarket\'s price overstates the bettor\'s chances on Meridian by half the chance of such an end.')]),
          // the averages are about the past where few recent bets have a price: said in the text, not only by the grey
          vigNow(cov) === false ? h('p.small', { style: { margin: '6px 0 0' } }, h('b', 'Mostly older bets.'), ` Of the ${U.fmtNum(cov.d30.total, 0)} predictions of the last 30 days only ${U.fmtNum(cov.d30.clean, 0)} are in the vig figures, so these say little about today's margin and are shown in grey.`) : null,
          h('div.dim.small', { style: { marginTop: '8px' } }, snapNoteEl(snap))),
        bettorNote(v.realized),
        h('div.stats', money ? [priceStat('Price of a bet', v.overall, cov, v.d30.overall, true, vigLine(cov, v.overall.n, true)),
          same ? ((l) => UI.stat('Really ' + l.word, l.x, ['of the stakes', l.span, `the ${U.fmtNum(same.overall.n, 0)} of these bets decided so far; their odds had priced in ${pct(same.overall.cost)}`].filter(Boolean).join(' · '), l.tone))(lostOf(same.overall)) : null,
          [['Price of a single', 'singles'], ['Price of a combo', 'combosOnly']].map(([label, k]) => priceStat(label, v[k], cov, v.d30[k], true, U.fmtNum(v[k].n, 0) + ' predictions'))]
          : [vigStat('Avg vig', v.overall.avg, cov, vigLine(cov, v.overall.n)), vigStat('Stake-weighted', v.weighted, cov, 'big bets count more'), vigStat('Median', v.overall.median, cov), vigStat('Singles', v.singles.avg, cov, U.fmtNum(v.singles.n, 0) + ' predictions'), vigStat('Combos · different matches', v.combosOnly.avg, cov, U.fmtNum(v.combosOnly.n, 0) + ' predictions')],
        UI.stat('Above fair', v.overall.share == null ? '—' : U.fmtPct(v.overall.share * 100, { dp: 0 }), 'of predictions', vigNow(cov) === false ? 'muted' : ''), v.combosSameEvent && v.combosSameEvent.n ? UI.stat('Combos · legs on one match or asset', money ? h('span', { title: pp(v.combosSameEvent.avg) + ' on average, in percentage points' }, pct(v.combosSameEvent.cost)) : pp(v.combosSameEvent.avg), (money ? 'of the stake · ' : '') + U.fmtNum(v.combosSameEvent.n, 0) + ' predictions · includes correlation pricing, not in the headline', vigNow(cov) === false ? 'muted' : '') : null),
        money ? chartCard('Vig per week, % of the stake', cv, 'Weeks start on Monday, 00:00 UTC. The lines are what the week\'s bets cost for every dollar staked. The bars are the predictions behind them: with few of them, or one very large one, a line can move a lot.')
          : chartCard('Vig per week', cv, 'Weeks start on Monday, 00:00 UTC. The bars are the predictions behind each week: with few of them one bet can move the average a lot, the median much less.'),
        h('div.grid.cols-2',
          chartCard(money ? 'Vig by category, % of the stake' : 'Average vig by category', cCat, thin.length ? `${thin.map((c) => c.cat).join(', ')}: under ${THIN} predictions each, in the numbers below.` : null),
          chartCard(money ? 'Vig by odds, % of the stake' : 'Average vig by odds', cOdds, money ? (oddsQ.every((b, i) => !i || b.cost < oddsQ[i - 1].cost) ? 'The lower the odds, the more of the stake a bet has cost. ' : '') + 'What bettors got back is further down.' : 'The same vig in points costs more of the stake the lower the odds: what bettors got back is further down.')),
        foldCard('The numbers', money ? 'price, vig in points, share above fair · by bet type, category and odds' : 'average and median vig, share above fair · by category and by odds', () => h('div',
          money ? sub('By bet type', sumTbl([['All', v.overall], ['Singles', v.singles], ['Combos · different matches', v.combosOnly], ['Last 30 days', v.d30.overall], ['Last 30 days · singles', v.d30.singles], ['Last 30 days · combos', v.d30.combosOnly], ['Combos · legs on one match or asset', v.combosSameEvent]].filter(([, r]) => r.n).map(([k, r]) => Object.assign({ k }, r)), 'Type', (r) => r.k)) : null,
          h('div.grid.cols-2', sub('By category', sumTbl(v.byCat, 'Category', (r) => r.cat)), sub('By odds', sumTbl(v.byOddsBucket.filter((b) => b.n), 'Bettor odds', (r) => pct(r.from, 0) + ' – ' + pct(r.to, 0)))))),
        UI.explain(h('div.footer-note', 'A negative vig means the bettor locked better odds than the source market showed at that moment. Most of them are bets on something already under way. Of the bets up to 12 Oct with a sports leg, 92 of the 97 with a negative vig were placed after the game had started, against about a third of all bets (checked against Polymarket\'s game start times); of the 120 with a negative vig from 13 Oct to 24 Dec, 91 were on crypto "up or down" markets while their minutes were running. Such prices move by the minute or faster, so the one read here can sit seconds to minutes away from the price the maker quoted against; in about a third of those sports bets the locked odds matched Polymarket\'s price from a few minutes earlier. A single value can be off; averages are the meaningful part.'), 'Why a vig can be negative'),
        realizedSection(v.realized),
        elsewhere(v.realized));
      // The vig per week. As a share of the stake: singles and combos apart, because a line over both would follow which of
      // the two were bet (the week of 7 December 2026 was nine tenths combos: its middle bet cost 40%, two weeks later 8%).
      // In points (an older snapshot): the median beside the average, over the week's predictions. The average alone, as one smooth
      // line, read as the vig doubling in November 2026, when the weeks held 17 to 91 predictions against 300 to 760 before
      // and one bet moved it (the median stayed where it was). Weeks start on a Monday, 00:00 UTC; the one the snapshot
      // was built in is still running.
      const wk = v.weekly.filter((w) => w.avg != null);
      const pp2 = (x) => (x > 0 ? '+' : '') + x.toFixed(2) + ' pp', ppAxis = (x, step) => x.toFixed(step && step < 1 ? 1 : 0) + ' pp';
      const withMedian = wk.some((w) => w.median != null);
      const share = (x) => U.fmtPct(x, { dp: 1 }), shareAxis = (x, step) => U.fmtPct(x, { dp: step && step < 1 ? 1 : 0 });
      const priceLine = (label, k, o) => Object.assign({ label, fmt: share, points: wk.map((w) => ({ x: w.t, y: w[k] == null ? null : w[k] * 100 })) }, o);
      const lines = money ? [priceLine('Singles', 'singles', { color: col.amber }), priceLine('Combos · different matches', 'combos', { color: '#a1a1a8', dash: [5, 4] })] : (withMedian ? [{ label: 'Median vig', color: col.amber, fmt: pp2, points: wk.map((w) => ({ x: w.t, y: (w.median || 0) * 100 })) }] : [])
        .concat([{ label: 'Average vig', color: withMedian ? '#a1a1a8' : col.amber, dash: withMedian ? [5, 4] : null, fmt: pp2, points: wk.map((w) => ({ x: w.t, y: w.avg * 100 })) }]);
      C.linesOverBars(cv, { lines, bars: { label: 'Predictions', points: wk.map((w) => ({ x: w.t, y: w.n || 0 })), fmt: (x) => U.fmtNum(x, 0) }, yFmt: money ? shareAxis : ppAxis,
        titleFmt: (x) => 'Week of ' + U.fmtDayUTC(x).replace(' (UTC day)', '') + ' (Monday, UTC)' + (snap.builtAt && x + 7 * U.DAY > snap.builtAt ? ' · so far' : '') });
      // the quoted vig by category and by odds as bars, in the vig's colour (a price, not a gain or a loss), grey where the
      // tiles are
      const vigCol = vigNow(cov) === false ? '#a1a1a8' : col.amber;
      const vigTip = (r) => [money ? pct(r.cost) + ' of the stake' : null, money ? costSpan(r) : null, 'Average vig ' + pp(r.avg, 2), 'Median ' + pp(r.median, 2), U.fmtNum(r.n, 0) + ' predictions' + (r.share == null ? '' : ' · ' + U.fmtPct(r.share * 100, { dp: 0 }) + ' above fair')].filter(Boolean);
      const vigBar = (r) => (money ? r.cost : r.avg) * 100, vigSays = (r) => (money ? pct(r.cost) : pp(r.avg)), axisFmt = money ? shareAxis : ppAxis;
      C.bars(cCat, cats.map((c) => c.cat), cats.map(vigBar), { horizontal: true, color: vigCol, axisFmt, valueLabels: (i) => vigSays(cats[i]), tipTitle: (i) => cats[i].cat, tip: (i) => vigTip(cats[i]) });
      C.bars(cOdds, oddsQ.map(oddsTick), oddsQ.map(vigBar), { color: vigCol, everyLabel: true, catTitle: ODDS_AXIS, axisFmt, valueLabels: (i) => vigSays(oddsQ[i]), tipTitle: (i) => 'Locked odds ' + oddsTick(oddsQ[i]) + '%', tip: (i) => vigTip(oddsQ[i]) });
    });
  }

  // =====================================================================
  // Bettor page (also used as the Predict tab on the perps account page)
  // =====================================================================
  async function mountBettorPage(body, route, ctx) {
    const addr = String(route.params.address || '').toLowerCase();
    MD.router.shareAs(ctx, (r) => (r.path === route.path && U.isAddress(addr) && Object.entries(r.params).every(([k, v]) => k === 'address' && v.toLowerCase() === addr) ? MD.api.shareUrl('p', addr) : null));
    // a Predict wallet is a smart account; the perps account belongs to its owner (js/predict/wallets.js)
    // (most wallets' owners have no perps account: the account page says so and links back)
    const perpsBtn = h('a.btn.sm.ghost', { href: U.accountUrl(addr), title: 'Account page of this address (its perps account, if it has one)' }, U.icon('account'), 'Perps');
    if (U.isAddress(addr)) P.wallets.ownerOf(addr).then((o) => { if (o) { perpsBtn.href = U.href(U.accountUrl(o)); perpsBtn.title = 'Account page of the owner ' + o + ' (its perps account, if it has one)'; } }).catch(() => {});
    const head = h('div.acct-head', h('span.addr-box', h('span', { title: addr }, U.shortAddr(addr, 6)), U.copyBtn(addr)), U.isAddress(addr) && !P.EXCLUDED.has(addr) ? UI.starBtn({ address: addr }, 'btn icon', U.bettors) : null, perpsBtn, h('button.btn.sm.ghost', { title: 'Copy a share link: Discord, X, Telegram and the like show this wallet\'s card with its result (every wallet that placed or took a prediction by the last snapshot; any other address gets the site\'s card)', onclick: () => { U.copyText(MD.api.shareUrl('p', addr), 'Share link copied · it shows a preview card'); } }, U.icon('copy'), 'Share'), h('a.btn.sm.ghost', { href: U.explorerAddr(addr), target: '_blank', rel: 'noopener' }, U.icon('external'), 'Explorer'));
    // phones: the header goes into the page (the topbar cannot fit it); same arrangement as the perps account page
    const headSlot = h('div.acct-head-slot'); if (body.parentElement) body.parentElement.prepend(headSlot); else body.prepend(headSlot);
    const narrow = window.matchMedia('(max-width: 1020px)');   // (below it the head's last buttons did not fit)
    let slotted = null;   // (moved only when its place changes, as on the account page)
    const placeHead = () => { if (slotted === narrow.matches) return; slotted = narrow.matches; if (slotted) { headSlot.appendChild(head); MD.setTopbar('Predict · Bettor'); } else { MD.setTopbar(head, 'Predict bettor ' + U.shortAddr(addr, 4)); } };
    placeHead(); narrow.addEventListener('change', placeHead); window.addEventListener('resize', placeHead); ctx.onCleanup(() => { narrow.removeEventListener('change', placeHead); window.removeEventListener('resize', placeHead); });
    if (!U.isAddress(addr)) { U.replace(body, h('div.card', h('div.error', 'Invalid address'))); return; }
    await P.renderBettor(body, addr, ctx);
  }
  /** Bettor model from live queries, or from the per-wallet snapshot file when the API refuses this origin or cannot give
   *  this wallet's history (refused). Besides the predictions and history: claim, the winning position tokens the wallet still holds (P.claimRows; live the API's
   *  claimable positions, offline the file's claim where the snapshot read them; null when unknown), selfNorms / selfN /
   *  selfVol, its self-matched predictions (left out of every figure; the app counts them, both sides in its volume), and
   *  pre, its launch-day tests where the figures leave them out (offline: P.PRE_LAUNCH; live they are in, as in the app). */
  async function loadBettor(addr, ctx) {
    if (P.EXCLUDED.has(addr)) return null;   // a left-out wallet (P.EXCLUDED) has no page here
    let refused = null;   // (the exchange answers, but not with this wallet's history: "Internal server error" for the largest market maker)
    const got = (await P.live()) && await Promise.all([
        // from the exchange's start, as the app's all-time figures: the launch-day tests are booked before the launch
        P.account(addr, { interval: 'DAY', fromSec: P.EXCHANGE_START_SEC, signal: ctx.signal, ttl: 60000 }),
        P.predictionsOf(addr, { maxPages: 12, signal: ctx.signal }),
        P.positionsOf(addr, { settled: false, signal: ctx.signal }).catch(() => ({ nodes: [], totalCount: null })),
        P.snapshotFile('bettors/' + addr + '.json', { signal: ctx.signal }).catch(() => null),   // the wallet's secondary-market trades, tied to their predictions by the snapshot builder, its cash, and the price of each leg at the bet
        // its Claimable Payout as the app reads it (a list cut short would understate it: then the old way)
        P.claimableOf(addr, { signal: ctx.signal, maxPages: 40 }).then((r) => (r.truncated ? null : r)).catch((e) => { if (isAbort(e)) throw e; return null; }),
      ]).catch((e) => { if (isAbort(e)) throw e; refused = e; return null; });
    if (got) {
      const [acct, raw, openPos, tf, claimRaw] = got;
      const all = raw.map(P.norm); P.fillFromFile(all, tf && tf.predictions);
      const norms = all.filter((n) => (n.predictor === addr || n.counterparty === addr) && !P.selfMatch(n) && !P.excluded(n));   // a bet against itself moves no money
      P.markTokenClaims(norms);   // decided predictions a claim on the same token already paid
      // the exchange's figures count a self-match (both sides of its volume, pending until its verdict); the site leaves it out
      const self = all.filter((n) => n.predictor === addr && P.selfMatch(n));
      const day = (t) => Math.floor(t / 86400000) * 86400000;
      const hist = self.length ? acct.history.map((x) => { const s = self.filter((n) => day(n.t) === x.t); return s.length ? Object.assign({}, x, { volume: Math.max(0, x.volume - U.sum(s, (n) => n.stake + n.cp)), total: Math.max(0, x.total - s.length) }) : x; }) : acct.history;
      // decided-but-unclaimed positions are not open; a position whose tokens were all sold is not this wallet's any more
      const undecided = (openPos.nodes || []).filter((p) => !(p.pickConfig && p.pickConfig.resolved) && P.usd(p.balance) > 1e-9);
      // the API's picks are the bettor's on either side, so a maker's position wins when they do not all win
      const posRows = undecided.map((p) => { const stake = P.usd(p.userCollateral), payout = P.usd(p.totalPayout); const picks = ((p.pickConfig && p.pickConfig.picks) || []).map((k) => ({ id: k.conditionId || null, q: k.condition ? k.condition.question : k.conditionId, yes: String(k.predictedOutcome).toUpperCase() === 'YES', ep: k.condition ? k.condition.estimatedPrice : null, endTime: k.condition && k.condition.endTime ? k.condition.endTime * 1000 : null, settled: !!(k.condition && k.condition.settled), resolvedToYes: k.condition ? k.condition.resolvedToYes : null, nonDecisive: !!(k.condition && k.condition.nonDecisive) })); const f = winProb(picks); const fair = f == null ? null : p.side === 'COUNTERPARTY' ? 1 - f : f; return { id: (p.prediction && p.prediction.predictionId) || null, side: p.side, stake, payout, odds: payout > 0 ? stake / payout : null, picks, fair, t: P.ms(p.createdAt), ends: picks.reduce((m, k) => (k.endTime && (!m || k.endTime > m) ? k.endTime : m), null) }; });
      // openPosTotal: Meridian's Open Positions, the API's own count (positions with a balance, undecided)
      return { live: true, norms, truncated: !!raw.truncated, hist, totalVolume: Math.max(0, acct.totalVolume - U.sum(self, (n) => n.stake + n.cp)), selfPending: self.filter((n) => !n.decided).length, balance: acct.balance, posRows, openCount: undecided.length, openPosTotal: openPos.totalCount != null ? openPos.totalCount : null, posCapped: (openPos.totalCount || 0) > (openPos.nodes || []).length, builtAt: U.now(), trades: (tf && tf.trades) || [], curve: null, daily: null, older: null, windowFrom: null,
        claim: claimRaw ? P.claimRows(claimRaw) : null, selfNorms: self, selfN: self.length, selfVol: U.sum(self, (n) => n.stake + n.cp), pre: null, cash: (tf && tf.cash) || null };
    }
    const f = await P.snapshotFile('bettors/' + addr + '.json', { signal: ctx.signal }).catch((e) => { throw refused && !isAbort(e) ? refused : e; });
    if (refused && !(f && Array.isArray(f.predictions))) throw refused;   // (a wallet whose history was not read is not one without any)
    return f ? fromFile(addr, f, !!refused) : null;
  }
  /** The same model from the wallet's snapshot file (f) alone; refused: the exchange answers, but not with its history */
  function fromFile(addr, f, refused = false) {
    const every = f.predictions.map(P.unslim);
    // (a self-match is filed under both of its sides, the same wallet: once here)
    const self = Array.from(new Map(every.filter((n) => n.predictor === addr && P.selfMatch(n)).map((n) => [n.id, n])).values());
    const norms = every.filter((n) => !P.selfMatch(n) && !P.excluded(n));
    const asMaker = norms.filter((n) => n.counterparty === addr).length > norms.filter((n) => n.predictor === addr).length;
    const mine = norms.filter((n) => (asMaker ? n.counterparty : n.predictor) === addr);
    const open = mine.filter((n) => !n.decided);
    // an open prediction's legs keep Meridian's result where it has settled the question (P.unslim), and a settled leg
    // counts as won or lost in its chance: its estimatedPrice froze before the settlement; key: the position it belongs
    // to (P.posKey), so the page can show them as Meridian's positions
    const posRows = open.map((n) => ({ id: n.id, key: P.posKey(n, asMaker ? 'C' : 'P'), side: asMaker ? 'COUNTERPARTY' : 'PREDICTOR', stake: asMaker ? n.cp : n.stake, payout: n.pool, odds: asMaker ? (n.pool ? n.cp / n.pool : null) : n.odds, picks: n.picks.map((k) => ({ id: k.id, q: k.q, yes: k.yes, ep: k.ep, endTime: k.endTime, settled: !!k.settled, resolvedToYes: k.settled ? k.resolvedToYes : null, nonDecisive: !!k.nonDecisive })), fair: ((p) => (p == null ? null : asMaker ? 1 - p : p))(winProb(n.picks)), t: n.t, ends: n.picks.reduce((m, k) => (k.endTime && (!m || k.endTime > m) ? k.endTime : m), null) }));
    // build-snapshot.mjs keeps the newest f.newest predictions, then every older one on a pick configuration the wallet
    // traded; a truncated file also carries the curve and the stake per UTC day from every prediction (older files: neither)
    const nHead = f.newest != null ? f.newest : f.truncated ? Math.min(600, f.predictions.length) : f.predictions.length;
    return { live: false, refused, norms, truncated: !!f.truncated, hist: P.historyFromPredictions(mine, addr, asMaker), totalVolume: U.sum(mine, (n) => (asMaker ? n.cp : n.stake)), balance: null, posRows, openCount: open.length, builtAt: f.builtAt, trades: f.trades || [],
      // the snapshot's read of the wallet's winning tokens still held (an older file has none: then the old way)
      claim: Array.isArray(f.claim) ? P.claimRows(f.claim) : null, selfNorms: self, selfN: self.length, selfVol: U.sum(self, (n) => n.stake + n.cp), pre: P.preLaunchOf(addr),
      curve: Array.isArray(f.curve) && f.curve.length >= 2 ? f.curve : null, daily: Array.isArray(f.daily) ? f.daily : null,
      older: f.truncated ? new Set(f.predictions.slice(nHead).map((p) => p.id)) : null, windowFrom: f.truncated && nHead ? f.predictions[nHead - 1].t : null,
      cash: f.cash || null, aggRow: f.aggRow || null };   // its deposits, withdrawals and daily cash as the snapshot last read them (a file from before has none); its aggregate row (a truncated file: the figures over every prediction)
  }
  /** The positions a wallet still holds, from its file's model m and its ledger L, as Meridian counts them
   *  (P.groupPositions): its open predictions without what was sold, and without a position matched in full with the other
   *  side's tokens it bought back, which pays the same whatever the verdict and holds no balance on Meridian (P.riskOf) */
  const heldPositions = (m, L) => P.groupPositions(m.posRows.filter((r) => { const bp = L.byPrediction[r.id]; return !bp || P.riskOf(bp) > 1e-6; }));
  // a position with a leg the source market already resolved against is lost, only the settlement is pending (a leg
  // Meridian has settled is decided: R.pickLost looks at the source market only)
  const lostPos = (r) => r.side !== 'COUNTERPARTY' && r.picks.some((k) => (k.settled ? k.nonDecisive || k.resolvedToYes !== !!k.yes : R.pickLost(k, k.id)));
  /** What a wallet's ledger L says of its prediction n, for the dialog: what it still held, its result with the sale */
  const ledgerOpts = (L, addr, n) => { const bp = L.byPrediction[n.id]; return bp && n.predictor === addr ? { traded: true, held: bp.held, ledgerPnl: bp.pnl } : { traded: !!bp }; };
  /** A wallet's role, token ledger and headline figures, exactly as its bettor page shows them, from loadBettor's model;
   *  null when there is nothing under the address. { asBettor, asMaker, isMaker, marketMaker (a maker that took at least
   *  P.MAKER_MIN predictions; fewer is a one-off counterparty), mine, L, agg, F } */
  async function headline(addr, m, signal) {
    const { norms, hist } = m;
    const asBettor = norms.filter((n) => n.predictor === addr), asMaker = norms.filter((n) => n.counterparty === addr);
    const isMaker = asMaker.length > asBettor.length;
    const mine = isMaker ? asMaker : asBettor;
    // the secondary market: PnL follows the position tokens, so a sold prediction's result is no longer (all) this wallet's
    const L = P.ledger(norms, m.trades || [], addr);
    if (!mine.length && !hist.some((x) => x.total) && !L.trades.length) return null;
    // the winnings to claim from the wallet's winning tokens still held, where read (P.applyClaims; it also marks each won
    // prediction n.toClaim for the chips and the dialog): a self-matched prediction's pot is set apart, and offline a
    // balance on none of the file's predictions or trades too where the snapshot leaves out the wallet's launch-day tests
    // (only where every record names its pick configuration: a file from before pk could not tell its own balances apart)
    const claim = m.claim ? P.applyClaims(norms, addr, m.claim, { self: m.selfNorms || [], pcs: L.trades.map((t) => t.pc).filter(Boolean), dropUnknown: !m.live && !m.truncated && !!m.pre && norms.every((n) => n.pc || n.pk) }) : null;
    // a truncated file counts only its newest won predictions: the positions to claim stand for them
    const claimWon = (c) => (m.truncated ? c.positions : (isMaker ? c.wonC : c.wonP) || (c.payout > 0.005 ? c.positions : 0));
    // The headline figures count from the verdict (claimed or not), the record as the app does (P.appRecord).
    // Offline the history is rebuilt from the claims, so the decided-but-unclaimed results come from the predictions loaded
    // here, and so does the site's record in the tooltips: exact while they are all loaded (up to 300 live, 600 in a
    // snapshot file). A larger account (every market maker, heavy bettors) would count only those inside that window, so its figures come from the published snapshot's aggregate for
    // this wallet instead, which covers every prediction as of its build.
    // (a maker's file has it whatever its size: its totals count every prediction it took, as the exchange does)
    const agg = !m.truncated ? (isMaker && !m.live && m.aggRow && m.aggRow.role === 'maker' ? Object.assign({ at: m.builtAt }, m.aggRow.row) : null) : m.aggRow && m.aggRow.role === (isMaker ? 'maker' : 'bettor') ? Object.assign({ at: m.builtAt }, m.aggRow.row) : await (async () => { try { const snap = await P.loadSnapshot({ signal }); if (!snap || !snap.remote || !snap.agg) return null; const row = (isMaker ? snap.agg.makers : snap.agg.bettors).find((r) => r.address === addr); return row ? Object.assign({ at: snap.builtAt }, row) : null; } catch (e) { return null; } })();
    // Checked against the exchange: its account history books PnL and won / lost at the verdict (its cumulative PnL
    // equals the sum of every decided prediction's result, claimed or not). So live, the PnL is the exchange's as it
    // stands, and so is the record, which is the app's (its Positions Won / Lost); the site's count has the predictions
    // sold before their verdict too, for the tooltips. The snapshot fallback rebuilds its history from claims, so there
    // the unclaimed results are added to the PnL.
    const totals = hist.reduce((a, x) => { a.won += x.won; a.lost += x.lost; a.pending += x.pending; a.nd += x.nonDecisive; a.pnl += x.pnl; return a; }, { won: 0, lost: 0, pending: 0, nd: 0, pnl: 0 });
    const marketMaker = isMaker && P.isMarketMaker(agg ? agg.n : asMaker.length);   // a one-off counterparty (P.MAKER_MIN) is not a market maker, as on the Market makers page
    const fig = agg ? null : P.bettorFigures({ mine, hist, isMaker, live: m.live, ledger: L, truncated: m.truncated, selfPending: m.selfPending || 0, claim });
    // the record is Meridian's app's: live the exchange's own counts, else the snapshot row's
    // (P.rowRecord; a snapshot from before it kept them: its verdict count, appBasis false); vWon / vLost the site's
    // count at the verdict, for the tooltips
    const aRec = agg ? (m.live ? { won: totals.won, lost: totals.lost, app: true } : P.rowRecord(agg)) : null;
    const F = agg
      ? { pnl: m.live ? totals.pnl : agg.pnl, pnlNote: m.live ? 'decided, claimed or not · exchange stats' : 'decided, claimed or not · as of the snapshot ', pnlAt: m.live ? null : agg.at, won: aRec.won, lost: aRec.lost, vWon: agg.won, vLost: agg.lost, appBasis: aRec.app, nd: agg.nd || 0, open: agg.open, unclaimedWon: claim ? claimWon(claim) : agg.unclaimedWon, unclaimedPayout: claim ? claim.payout : agg.unclaimedPayout, claim, roi: agg.roi, sponsored: isMaker ? 0 : agg.sponsored || 0, roiNote: 'on decided stakes and any sold share of open ones · all predictions', avgOdds: agg.avgOdds, avgLegs: agg.avgLegs, fromSnap: !!m.truncated }
      : Object.assign(fig, { appBasis: true, pnlNote: (m.live ? 'decided, claimed or not · exchange stats' : 'decided, claimed or not · from predictions') + (L.trades.length ? ' · incl. the secondary market' : ''),
        roiNote: 'on decided stakes' + (fig.soldOpen > 0.005 ? ' and the sold share of open ones' : '') + (L.trades.length ? ' · incl. the secondary market' : ''), fromSnap: false });
    // Open as Meridian's Open Positions (one per pick configuration and side with tokens still held): live the API's own
    // count, else from the loaded predictions, or the snapshot's row where they are not all loaded (an older snapshot has
    // none: then undecided predictions, as before). openPreds keeps the undecided predictions (the share card counts them).
    const openPos = m.live && m.openPosTotal != null ? m.openPosTotal : agg ? (agg.openPos != null ? agg.openPos : null) : fig.openPos;
    F.openPreds = F.open; F.openIsPos = openPos != null; if (openPos != null) F.open = openPos;
    // the record's tooltip, the site's count at the verdict beside the app's (a summary elsewhere can carry it too)
    F.recordTitle = recTitle(F.appBasis, F.vWon != null ? F.vWon : F.won, F.vLost != null ? F.vLost : F.lost);
    // a bettor with sponsored stakes: how much of them was not its own money ('' for every other wallet)
    F.sponsorNote = sponsored(F.sponsored) ? `a sponsor paid ${usd(F.sponsored)} of its stakes, not counted as its own` : '';
    return { asBettor, asMaker, isMaker, marketMaker, mine, L, agg, F };
  }
  /** Headline figures of a wallet for a summary elsewhere (the perps account's Overview): { m, isMaker, marketMaker, mine, L, F } or null.
   *  F.won / F.lost are the record as Meridian's app counts it (P.appRecord; F.appBasis false: an older
   *  snapshot's count at the verdict), F.vWon / F.vLost the site's count at the verdict, F.recordTitle the tooltip saying both; F.sponsorNote what a sponsor paid
   *  of a bettor's stakes ('' for most). */
  P.walletHeadline = async (addr, ctx) => { const m = await loadBettor(addr, ctx); if (!m) return null; const x = await headline(addr, m, ctx.signal); return x ? Object.assign({ m }, x) : null; };
  // The starred bettors (U.bettors) on the Favorites page: what each holds now, and what it made since it was starred. From
  // the wallets' snapshot files alone, so nothing is asked of the exchange, and the card is as old as the snapshot and says so
  const STARRED_SLIPS = 10;
  let starred = { at: null, by: new Map() };   // what was read of each wallet's file, for as long as its snapshot stands
  async function readStarred(addr, ctx) {
    const f = await P.snapshotFile('bettors/' + addr + '.json', { signal: ctx.signal }), m = f && fromFile(addr, f), x = m && await headline(addr, m, ctx.signal);
    if (!x) return { none: true };
    const { mine, L, F } = x, held = heldPositions(m, L), of = new Map(mine.map((n) => [n.id, n]));
    return { open: F.open, stake: U.sum(held, (r) => r.stake), lost: held.filter(lostPos).length, slips: held.filter((r) => !lostPos(r)).map((r) => Object.assign(r, { addr, L, bet: of.get(r.id) })),
      results: P.datedResults(mine, m.trades, addr), decided: mine.filter((n) => n.decided).map(P.decidedAt), truncated: m.truncated };
  }
  /** Fills el with them, at once from what was read before, then with the wallets not read yet; put: U.replaceNow, or
   *  U.replaceLive for the minute's (not under a selection being made) */
  P.starred = async function (el, ctx, put = U.replaceNow) {
    const why = (x) => 'The last read of this wallet failed: ' + ((x.error && x.error.message) || x.error), fig = (f) => ({ b, x }) => (!x || x.error ? h('span.dim', '—') : x.none ? h('span.dim', { title: 'No prediction of this address is in the last snapshot' }, '—') : f(x, b));
    // (a removal from the keyboard: the focus goes on to the next row's button, else the one before, after the last to the page)
    const remove = (a, btn) => {
      const had = document.activeElement === btn, l = U.bettors.list().map((b) => b.address), i = l.indexOf(a), next = l[i + 1] || l[i - 1], to = next && el.querySelector(`[data-focus-key="bettor:rm:${next}"]`);
      U.bettors.toggle({ address: a }); if (had) { if (to) to.focus({ preventScroll: true }); else MD.router.focusPage(); }
    };
    const draw = () => {
      const rows = U.bettors.list().map((b) => ({ b, x: starred.by.get(b.address) })); if (!rows.length) return;
      if (!rows.some((r) => r.x)) { if (!el.firstChild) put(el, h('div.card.tight', UI.loading('Loading your bettors…'))); return; }
      const all = U.sortBy(rows.flatMap((r) => (r.x && r.x.slips) || []), (r) => r.t, true), lost = U.sum(rows, (r) => (r.x && r.x.lost) || 0), more = all.length - STARRED_SLIPS;
      const since = (r) => { const l = r.x.results.filter((e) => e.t > r.b.addedAt); return l.length ? U.sum(l, (e) => e.pnl) : null; };
      const cut = (x, v) => (x.truncated ? h('span', { title: 'Its file holds its newest predictions and the older ones still open: an older one decided since is not counted here' }, v) : v);
      put(el, h('div.card.tight', h('div.card-head', h('h2', 'Bettors'), starred.at ? h('span.dim.small', 'snapshot ', U.agoEl(starred.at), UI.staleNote(starred.at)) : null),
        UI.table({ rows, rowKey: (r) => r.b.address, phone: { title: 'b', aside: 'p' }, onRow: (r) => { MD.router.go(bettorUrl(r.b.address)); }, cols: [
          { key: 'b', label: 'Bettor', render: ({ b }) => h('div.row', bettorLink(b.address, 5), U.copyBtn(b.address)) },
          { key: 'o', label: 'Open positions', num: true, title: 'Its positions not decided yet, as Meridian\'s app counts them (its Open Positions)', render: (r) => (r.x && r.x.error ? h('span.neg', { title: why(r.x) }, 'error') : fig((x) => U.fmtNum(x.open, 0))(r)) },
          { key: 's', label: 'Open stake', num: true, title: 'The stakes of its open positions', render: fig((x) => usd(x.stake)) },
          { key: 'd', label: 'Decided since', num: true, title: 'Its predictions decided since you starred it, claimed or not', render: fig((x, b) => cut(x, U.fmtNum(x.decided.filter((t) => t > b.addedAt).length, 0))) },
          { key: 'p', label: 'PnL since', num: true, title: 'What its Net PnL gained since you starred it: every prediction at its verdict, claimed or not, and its sales of position tokens; what a sponsor paid of a stake is not counted as its own', render: (r) => fig((x) => { const v = since(r); return v == null ? h('span.dim', { title: 'None of its predictions was decided since you starred it' }, '—') : cut(x, pnlEl(v)); })(r) },
          { key: 't', label: 'Added', render: ({ b }) => h('span.dim', U.fmtAgo(b.addedAt)) },
          { key: 'x', label: '', render: ({ b }) => h('button.btn.sm.icon.ghost', { title: 'Remove', 'aria-label': 'Remove ' + U.shortAddr(b.address, 4) + ' from favorites', dataset: { focusKey: 'bettor:rm:' + b.address }, onclick: (e) => { e.stopPropagation(); remove(b.address, e.currentTarget); } }, U.icon('trash')) },
        ] }),
        h('div.card-head', h('h3', 'What they hold now'), h('span.dim.small', all.length ? 'newest first' + (more > 0 ? ` · ${STARRED_SLIPS} of ${U.fmtNum(all.length, 0)} positions, the others on the bettors' pages` : '') : '')),
        UI.table({ rows: all.slice(0, STARRED_SLIPS), rowKey: (r) => r.addr + r.key, phone: { title: 'q', aside: 's' }, empty: 'No open position still in play', onRow: (r) => openPrediction(r.bet, ctx, ledgerOpts(r.L, r.addr, r.bet)), cols: [
          { key: 'q', label: 'Prediction', render: (r) => h('div', { style: { whiteSpace: 'normal', maxWidth: '460px', lineHeight: '1.3' } }, r.picks.slice(0, 3).map((k) => h('div', sideChip(k.yes), ' ', k.q)), r.picks.length > 3 ? h('div.xs.dim', '+' + many(r.picks.length - 3, 'more leg')) : null) },
          { key: 'b', label: 'Bettor', render: (r) => bettorLink(r.addr) },
          { key: 's', label: 'Stake', num: true, render: (r) => cents(r.stake) },
          { key: 'o', label: 'Locked odds', num: true, render: (r) => h('span', oddsPct(r.odds), h('span.dim.xs', ' ' + mult(r.odds ? 1 / r.odds : null))) },
          { key: 'e', label: 'Ends', title: 'The end time Meridian lists for its last question', render: (r) => (!r.ends ? '—' : r.ends > U.now() ? h('span', { title: U.fmtDateTime(r.ends) }, 'in ' + U.fmtCountdown(r.ends - U.now())) : h('span.dim', { title: 'Its last question was to end ' + U.fmtDateTime(r.ends) + ': the result is not in yet' }, 'pending')) },
          { key: 't', label: 'Placed', render: (r) => h('span.dim', U.agoEl(r.t)) },
        ] }),
        h('div.footer-note', { style: { textAlign: 'left', padding: '10px 14px' } }, lost ? `${many(lost, 'more position')} with a leg already lost only ${lost === 1 ? 'waits' : 'wait'} for the settlement. ` : '', 'From the Predict snapshot (published every 30 minutes): what was placed or decided after it is not here yet. A record is no promise.')));
    };
    draw();
    const at = await P.snapshotAt(); if (at && at !== starred.at) starred = { at, by: new Map(Array.from(starred.by).map(([a, x]) => [a, Object.assign({}, x, { old: true })])) };
    const { by } = starred;
    await U.pLimit(U.bettors.list().filter((b) => { const x = by.get(b.address); return !x || x.old || x.error; }).map(({ address: a }) => async () => {
      try { by.set(a, await readStarred(a, ctx)); } catch (e) { if (!isAbort(e)) by.set(a, { error: e }); }
    }), 4);
    if (!ctx.signal.aborted) draw();
  };
  /** opts.embedded: inside the perps account's Predict tab, which has already resolved the Predict wallet. */
  P.renderBettor = async function (el, addr, ctx, opts = {}) {
    if (P.EXCLUDED.has(String(addr || '').toLowerCase())) { U.replace(el, h('div.card', h('div.empty', 'This account is not shown on this site.'))); return; }
    U.replace(el, loadingCard('Loading bettor history…'));
    UI.progress.start();
    let m;
    try { m = await loadBettor(addr, ctx); } catch (e) { UI.progress.done(); if (isAbort(e)) return; U.replace(el, UI.error(e, () => P.renderBettor(el, addr, ctx, opts))); return; }
    UI.progress.done();
    if (ctx.signal.aborted) return;
    // nothing under this address: when it is a trader's own wallet, its predictions are in its Predict wallet (the
    // smart account the Meridian app places them from), so the stand-alone page moves there
    const noActivity = async (text) => {
      U.replace(el, h('div.card', h('div.empty', text)));
      if (opts.embedded) return;
      const r = await P.wallets.predictAddress(addr, { signal: ctx.signal }).catch(() => null);
      if (r && r.via && P.EXCLUDED.has(r.via)) return;   // (no Predict wallet here: never named, linked or shown)
      // the lookup of that wallet, or its record, could not be read: the answer above is about this address alone, and says so
      if (!ctx.signal.aborted && r && (r.error || (r.unread && r.via))) {
        U.replace(el, h('div.card', h('div.empty', text, h('div.small', { style: { marginTop: '8px' } }, r.error ? 'Whether it places predictions from a Predict wallet (the smart account Meridian\'s app uses) could not be looked up just now. ' : ['The record of its Predict wallet ', h('span.addr', { title: r.wallet }, U.shortAddr(r.wallet, 4)), ' could not be read just now. '], h('button.btn.sm', { type: 'button', onclick: () => P.renderBettor(el, addr, ctx, opts) }, 'Try again')))));
        return;
      }
      // only where there is something to see: an address with no activity anywhere may itself be a Predict wallet nobody
      // has deployed yet, and naming a "wallet" derived from it would be false
      if (ctx.signal.aborted || !r || !r.via || !r.active || r.address === addr) return;
      U.toast(U.shortAddr(addr, 4) + ' places its predictions from its Predict wallet ' + U.shortAddr(r.via, 4)); MD.router.go('#/predict/bettor?address=' + r.via, { replace: true });
    };
    // a wallet whose only predictions are launch-day tests has no file: say so rather than "no activity" (the app counts them)
    const preOnly = P.preLaunchOf(addr);
    if (!m) { noActivity(preOnly ? `Only ${preOnly.n} launch-day test prediction${preOnly.n === 1 ? '' : 's'}, dated before ${LAUNCH_DAY}: the snapshot leaves those out (Meridian's app counts them).` : 'No Meridian Predict activity for this address (as of the last snapshot).'); return; }
    const x = await headline(addr, m, ctx.signal);
    if (ctx.signal.aborted) return;
    if (!x) { noActivity('No Meridian Predict activity for this address.'); return; }
    const { norms, hist } = m;
    const { asBettor, asMaker, isMaker, marketMaker, mine, L, agg, F } = x;
    const heldOf = (n) => { const bp = L.byPrediction[n.id]; return bp ? bp.held : 1; };
    // live positions already carry the balance the wallet holds; the snapshot's open predictions become Meridian's positions
    // (heldPositions: 0xaedd…'s six bets on one Clarity Act YES are one position, $138 paying $726.72)
    const riskOf = (r) => { const bp = L.byPrediction[r.id]; return bp ? P.riskOf(bp) : 1; };
    const posRows = m.live ? m.posRows : heldPositions(m, L);
    // open positions missing from the table: sold out or bought back on the secondary market, or (a truncated file)
    // older than its newest predictions (F.open counts positions held where it can, else undecided predictions, sold
    // ones included)
    const soldOut = m.live ? 0 : P.groupPositions(m.posRows.filter((r) => r.id && heldOf(r) <= 1e-6)).length;
    const matched = m.live ? 0 : P.groupPositions(m.posRows).length - posRows.length - soldOut;
    // (a maker's row counts every prediction it took: its table is counted by itself)
    const nOpen = isMaker && !m.live && agg ? (F.openIsPos ? posRows.length : m.posRows.length) : F.open;
    const older = !m.live && m.truncated ? Math.max(0, nOpen - (F.openIsPos ? posRows.length : m.posRows.length)) : 0;
    const openNote = [posRows.length >= nOpen ? String(posRows.length) : `${posRows.length} of ${U.fmtNum(nOpen, 0)} open`, soldOut ? `${U.fmtNum(soldOut, 0)} sold on the secondary market` : null, matched > 0 ? `${U.fmtNum(matched, 0)} closed by buying the other side back` : null, older ? `${U.fmtNum(older, 0)} older ones not loaded` : null, m.live && m.posCapped ? `the newest ${P.PAGE} positions` : null].filter(Boolean).join(' · ');
    // a truncated file holds its newest predictions and the older ones on positions it traded (loadBettor: older)
    // a truncated file keeps the newest predictions, then the older ones still open and those on positions the wallet
    // traded on the secondary market (an older file: the traded ones only)
    const olderOf = m.older ? mine.filter((n) => m.older.has(n.id)) : [];
    const nOlder = olderOf.length, nNewest = mine.length - nOlder, nOlderOpen = olderOf.filter((n) => !n.decided).length;
    const loaded = 'newest ' + U.fmtNum(nNewest, 0) + (nOlderOpen ? `, ${U.fmtNum(nOlderOpen, 0)} older open ones` : '') + (nOlder - nOlderOpen ? ` and ${U.fmtNum(nOlder - nOlderOpen, 0)} older ones on positions it traded on the secondary market` : '');
    const openRow = (n) => openPrediction(n, ctx, Object.assign({ here: addr }, ledgerOpts(L, addr, n)));
    // what the site leaves out of a wallet's figures, said on each figure it changes (the app counts them): its
    // self-matched predictions (one wallet on both sides: no money moves) and, offline, its launch-day tests (P.PRE_LAUNCH)
    const selfN = m.selfN || 0, pre = m.live ? null : m.pre;
    const leftN = selfN + (pre ? pre.n : 0);
    const exclText = leftN ? 'excl. ' + [selfN ? selfN + ' self-matched' : null, pre ? pre.n + ' pre-launch' : null].filter(Boolean).join(' and ') + ' prediction' + (leftN === 1 ? '' : 's') : '';
    const exclTitle = [selfN ? `${selfN} self-matched prediction${selfN === 1 ? '' : 's'}: this wallet on both sides, which moves no money, so the site leaves ${selfN === 1 ? 'it' : 'them'} out of every figure` : null,
      pre ? `${pre.n} launch-day test prediction${pre.n === 1 ? '' : 's'}, dated on-chain before ${LAUNCH_DAY}, which the snapshot leaves out` : null].filter(Boolean).join('; ') + '. Meridian\'s app counts them.';
    const exclEl = (extra) => (exclText ? h('span', { title: exclTitle + (extra || '') }, exclText) : null);
    const privN = mine.filter((n) => n.privateTaker).length;   // (counted here, and left out of the boards)
    // the app's Claimable Payout and the site's share of it (P.applyClaims), where the balances were read. Where they were
    // not (the read failed, or an older snapshot), the wins Meridian does not mark as claimed stand in for them, and the
    // tile says that this is not the amount: tokens the wallet bought are missing there, a win already paid through another
    // claim on the same picks is not
    const CL = F.claim || null, NOT_READ = 'the balances to claim were not read';
    const mayClaim = CL ? CL.total > 0.005 : !!F.unclaimedWon || mine.some((n) => n.won) || L.trades.some((t) => t.buyer === addr);
    // offline: the cumulative result from the predictions themselves, each at its settlement (js/cards.js
    // curveFromPredictions). A truncated file's curve, and a market maker's, is the one the snapshot built from every
    // prediction; a file built before it carried one gets none (its loaded predictions are not the whole history). A
    // wallet on both sides is drawn for the role the headline counts, ending at the headline: { pts, anchored,
    // byDay (a maker's: one point per UTC day) }
    const verdictCurve = () => {
      if (m.curve) return { pts: m.curve, anchored: false, byDay: m.curve.every(([s]) => s % 86400 === 0) };   // built by the snapshot from every prediction
      if (m.truncated) return null;   // the loaded predictions cannot draw a truncated wallet's whole curve
      const both = !!(asBettor.length && asMaker.length);
      const c = MD.cards.make({ U, P }).curveFromPredictions(both ? mine : norms, m.trades || [], addr);
      if (!c || c.length < 2) return null;
      const shift = both ? F.pnl - c[c.length - 1][1] : 0;
      return { pts: Math.abs(shift) > 0.005 ? c.map(([s, v]) => [s, Math.round((v + shift) * 100) / 100]) : c, anchored: Math.abs(shift) > 0.005 };
    };
    // Equity curve flex (js/flex.js): all time, from the exchange's own history when live, else from the predictions the
    // way the snapshot counts them (decided at the verdict, traded positions through the token ledger); a wallet whose
    // whole curve is not at hand gets its card without one rather than a partial one. A wallet without predictions of its
    // own (it only trades tokens) has no card behind a share link.
    const openFlex = () => {
      const K = MD.cards.make({ U, P });
      MD.flex.open({ address: addr, what: 'wallet', periods: [{ v: 'all', label: 'All time' }], period: 'all', shareUrl: mine.length ? MD.api.shareUrl('p', addr) : null, build: async () => {
        const act = hist.findIndex((x) => x.total || x.pnl);
        const curve = m.live ? (act >= 0 ? hist.slice(Math.max(0, act - 1)).map((x) => [Math.round(x.t / 1000), Math.round(x.cumPnl * 100) / 100]) : null) : (verdictCurve() || {}).pts || null;
        const cats = {}, catW = {}; for (const n of mine) { cats[n.cat] = (cats[n.cat] || 0) + 1; catW[n.cat] = (catW[n.cat] || 0) + (isMaker ? n.cp : n.stake); }
        const topCat = agg ? agg.topCat : P.topCategory(cats, catW);
        const decided = (F.won || 0) + (F.lost || 0);
        // open: undecided predictions, as the cards the snapshot draws count them; the record is the headline's, the
        // app's where F has it (appWon…, as the snapshot's rows carry it: P.rowRecord)
        const row = { address: addr, pnl: F.pnl, roi: F.roi, won: F.won, lost: F.lost, winRate: decided ? (F.won / decided) * 100 : null,
          appWon: F.appBasis ? F.won : undefined, appLost: F.appBasis ? F.lost : undefined, appWinRate: F.appBasis ? (decided ? (F.won / decided) * 100 : null) : undefined, appV: F.appBasis ? P.APP_V : undefined, wagered: agg && !m.live ? agg.wagered : m.totalVolume, n: agg ? agg.n : mine.length, avgOdds: F.avgOdds, open: F.openPreds != null ? F.openPreds : F.open, topCat, first: agg ? agg.first : mine.length ? Math.min(...mine.map((n) => n.t)) : null };
        if (F.sponsored) row.sponsored = F.sponsored; if (privN && !isMaker) row.privateBets = privN;
        const inp = K.walletInput(row, curve && curve.length >= 2 ? curve : null, isMaker);
        if (!inp.curve && !m.live && m.truncated) inp.noCurveText = 'Curve not drawn: over 600 predictions';
        return inp;
      } });
    };
    // the Volume tile and Meridian's Volume, which also counts both sides of a self-match and the launch-day tests
    const volume = agg && !m.live ? agg.wagered : m.totalVolume;   // a snapshot file holds only the newest predictions; the aggregate has them all
    const appVolume = volume + (m.selfVol || 0) + (pre ? pre.v : 0);
    // the open stake held, and Meridian's Active Stake (its deployed collateral), which still counts open positions whose
    // tokens were sold (0xaca4…: $0 held, $182 in the app); a truncated file still holds every prediction on a pick
    // configuration the wallet traded, so the aggregate's open stake less the open ones it sold out of is exact
    const openAll = m.truncated && agg && !m.live ? agg.openWagered : U.sum(m.posRows, (r) => r.stake);
    const openHeld = m.truncated && agg && !m.live ? agg.openWagered - U.sum(m.posRows.filter((r) => r.id && riskOf(r) <= 1e-6), (r) => r.stake) : U.sum(posRows, (r) => r.stake);
    const nPos = (k) => `${U.fmtNum(k, 0)} position${k === 1 ? '' : 's'}`;
    const ownNote = (s) => (F.sponsorNote ? h('span', s, ' · ' + F.sponsorNote) : s);
    // (worded again on hover: its age keeps moving on a page left open)
    const clTip = () => 'The winning position tokens this wallet still holds: one per pick configuration and side, each pays $1' + (m.live ? '' : `, as the snapshot read them ${U.fmtAgo(m.builtAt)}`);
    const tiles = h('div.stats',
      // (the exchange's PnL live, from its start: launch-day tests included, as in the app)
      UI.stat(isMaker ? (marketMaker ? 'Maker PnL' : 'Counterparty PnL') : 'Net PnL', usd(F.pnl, { sign: true }), ownNote(pre ? h('span', F.pnlNote, F.pnlAt ? U.agoEl(F.pnlAt) : null, ' · ', exclEl()) : F.pnlAt ? h('span', F.pnlNote, U.agoEl(F.pnlAt)) : F.pnlNote), U.pnlClass(F.pnl)),
      // a wallet that only trades tokens has placed nothing: what it paid and was paid on the secondary market instead
      !mine.length && L.trades.length ? UI.stat('Traded', usd(U.sum(L.trades, (t) => t.paid), { compact: true }), 'on the secondary market · no predictions placed')
        : UI.stat('Volume', usd(volume, { compact: true }), exclText ? h('span', 'all time · ', exclEl(` Meridian's Volume, with them: ${cents(appVolume)}.`)) : 'all time'),
      // a decided loss is a loss whether or not the winner has claimed: only this side's own wins waiting to be collected are called out
      // (a maker's uncollected wins are its own business and change none of these figures: not called out)
      // the record and win rate as Meridian's app counts them, the site's own count in the tooltip
      UI.stat('Record', h('span', { title: F.recordTitle }, `${U.fmtNum(F.won, 0)}W / ${U.fmtNum(F.lost, 0)}L`), ((s) => (s || exclText ? h('span', s, exclText ? [s ? ' · ' : '', exclEl()] : null) : null))([F.open ? (F.openIsPos ? nPos(F.open) : U.fmtNum(F.open, 0)) + ' open' : null, F.unclaimedWon && !isMaker ? U.fmtNum(F.unclaimedWon, 0) + (CL ? ' won, not yet claimed' : ' won, not marked as claimed') : null, F.nd ? F.nd + ' void' : null].filter(Boolean).join(' · '))),
      UI.stat('Win rate', h('span', { title: F.recordTitle }, F.won + F.lost ? winPct((F.won / (F.won + F.lost)) * 100) : '—'), F.appBasis ? 'of decided predictions, as Meridian\'s app counts them' : 'of decided predictions'),
      UI.stat('ROI', F.roi == null ? '—' : U.fmtPct(F.roi, { sign: true, dp: 0 }), !F.sponsorNote ? F.roiNote : F.roi == null ? 'a sponsor paid all of its decided stakes' : F.roiNote.replace('on decided stakes', 'on its own part of decided stakes'), U.pnlClass(F.roi)),
      UI.stat(isMaker ? 'Avg bettor odds' : 'Avg odds', pct(F.avgOdds, 0), F.avgLegs ? 'avg ' + U.fmtNum(F.avgLegs, 1) + ' legs' : null),
      m.balance == null ? UI.stat('Open stake', usd(openHeld), h('span', { title: 'The stakes of its open positions it still holds. Meridian\'s Active Stake (its deployed collateral) also counts open positions whose tokens were sold, or matched with the other side bought back, on the secondary market' + (openAll - openHeld > 0.005 ? `: ${cents(openAll)}` : '') + '.' },
        (m.truncated && !agg && !m.live ? 'in open positions held · among the predictions loaded' : 'in open positions held') + (openAll - openHeld > 0.005 ? ` · Meridian's Active Stake ${usd(openAll)} counts sold ones too` : '')))
        // the claimable part is the app's Claimable Payout (its winning tokens still held, read now), not the daily
        // history's claimable collateral (0x21a6…: $11,582 there, nothing left to claim)
        : UI.stat('Collateral', usd(m.balance), CL && CL.total > 0.005 ? h('span', { title: 'Meridian\'s Claimable Payout: the winning position tokens this wallet still holds' }, cents(CL.total) + ' claimable') : 'in Predict' + (CL ? '' : ' · ' + NOT_READ)),
      UI.stat('Open', U.fmtNum(F.open, 0), F.openIsPos
        ? h('span', { title: 'Meridian\'s Open Positions: one per pick configuration and side with tokens still held. Bets on the same picks share one position, and a position whose tokens were all sold is none.' }, `position${F.open === 1 ? '' : 's'} held, not yet decided` + (F.openPreds != null && F.openPreds !== F.open ? ` · ${U.fmtNum(F.openPreds, 0)} undecided prediction${F.openPreds === 1 ? '' : 's'}` : ''))
        : F.open === 1 ? 'prediction, not yet decided' : 'predictions, not yet decided'),
      // winnings are collected in the Meridian app (its Predict portfolio claims them all at once). With the balances
      // (CL) it is the app's Claimable Payout, less a self-matched prediction's pot and, offline, the launch-day tests',
      // which the site leaves out and names with the app's figure; to the cent, as the app shows what there is to claim
      !isMaker && mayClaim ? UI.stat('Unclaimed winnings', CL ? cents(F.unclaimedPayout) : F.unclaimedWon ? usd(F.unclaimedPayout) : '—', h('span',
        CL ? h('span', { title: clTip(), onmouseenter: (e) => { e.currentTarget.title = clTip(); } }, `${nPos(CL.positions)} to claim`)
          : h('span', { title: 'What there is to claim is read from the winning position tokens the wallet holds. Without that reading only the predictions it won and Meridian does not mark as claimed can be counted: tokens it bought are not among them, and one already paid through another claim on the same picks still is' }, F.unclaimedWon ? `${U.fmtNum(F.unclaimedWon, 0)} won prediction${F.unclaimedWon > 1 ? 's' : ''} not marked as claimed · an estimate: ${NOT_READ}` : NOT_READ),
        CL && (CL.self > 0.005 || CL.other > 0.005) ? h('div.xs', { title: exclTitle }, [CL.self > 0.005 ? `excl. ${cents(CL.self)} on ${CL.selfN === 1 ? 'a self-matched prediction' : CL.selfN + ' self-matched predictions'}` : null, CL.other > 0.005 ? `excl. ${cents(CL.other)} on pre-launch predictions` : null].filter(Boolean).join(' · ') + ` · Meridian's Claimable Payout ${cents(CL.total)}`) : null,
        h('div', { style: { marginTop: '8px' } }, h('a.btn.sm', { href: P.CLAIM_URL, target: '_blank', rel: 'noopener', title: 'Opens the Predict portfolio in the Meridian app, where the wallet\'s owner claims every payout at once' }, U.icon('external'), 'Claim on Meridian'))), CL ? 'pos' : 'muted') : null);
    const cPnl = h('canvas'), cVol = h('canvas');
    // Cumulative PnL, every result at its settlement (the verdict), never at its claim. Live: the exchange's own daily
    // history, booked at the verdict. Offline that history is rebuilt from claims (the tax center's cash basis), which
    // lags every wallet that leaves wins uncollected, so the curve comes from the verdicts like the headline
    // (verdictCurve, above); a wallet on both sides is drawn for the role the headline counts. A truncated file without
    // the snapshot's curve gets none: the claim-based history of its loaded predictions is not the wallet's.
    const firstAct = hist.findIndex((x) => x.total || x.volume);
    const h2 = firstAct >= 0 ? hist.slice(Math.max(0, firstAct - 1)) : hist;
    let pnlPts = h2.map((x) => ({ x: x.t, y: x.cumPnl })), anchored = false;
    const vc = m.live ? null : verdictCurve();
    if (vc) { anchored = vc.anchored; pnlPts = vc.pts.map(([s, v]) => ({ x: s * 1000, y: v })); }
    const noCurve = !m.live && m.truncated && !vc;
    const pnlNote = !m.live && anchored ? 'ends at the all-time PnL' : null;
    // Daily volume: offline, a truncated file's stake per UTC day from the snapshot (a file built before it carried them:
    // the history of its newest predictions, from the first full day they cover). Live, the exchange's daily volume also
    // counts the wallet's secondary-market trades (every sale and purchase, checked 2026-10-02) while the Volume tile
    // counts predictions only: they are taken out so the bars add up to the tile, as offline.
    const tradeDay = {}; if (m.live) for (const t of m.trades || []) if (t.seller === addr || t.buyer === addr) { const k = Math.floor(t.t / 86400000) * 86400000; tradeDay[k] = (tradeDay[k] || 0) + t.paid; }
    const windowDay = m.windowFrom ? Math.floor(m.windowFrom / 864e5) * 864e5 + 864e5 : null;   // the first full UTC day of the newest predictions
    const volPts = m.daily ? m.daily.map(([t, v]) => ({ x: t, y: v }))
      : m.live ? h2.map((x) => ({ x: x.t, y: Math.max(0, x.volume - (tradeDay[x.t] || 0)) }))
        : (windowDay ? h2.filter((x) => x.t >= windowDay) : h2).map((x) => ({ x: x.t, y: x.volume }));
    const volNote = !m.live && m.truncated && !m.daily && windowDay ? 'since ' + U.fmtDayUTC(windowDay) + ' · newest ' + U.fmtNum(nNewest, 0) + ' predictions' : null;
    // Meridian's Volume bars are its daily account volume, the wallet's token sales and purchases included (0xc1ce…, Jul
    // 16: $369.07 there, $170.61 of stakes): the chart says it shows stakes, and how much trading it leaves out
    const tradedAll = U.sum(L.trades, (t) => t.paid);
    const volTitle = 'The stakes this wallet placed each UTC day' + (isMaker ? ' (its collateral, as the maker)' : '') + '. Meridian\'s Volume bars also count its sales and purchases of position tokens on the secondary market' + (tradedAll > 0.005 ? ` (${usd(tradedAll)} in all)` : ' (none here)') + '; they are left out so the bars add up to the Volume tile.';
    // Open positions: one resolution line per leg (Polymarket + UMA oracle), a combo settles once every leg has resolved
    const legView = (k) => ({ end: k.endTime, settled: !!k.settled, yes: k.resolvedToYes, nd: !!k.nonDecisive, question: k.q });
    const legCell = (r) => h('div.legs', r.picks.map((k) => (k.id
      ? h('div', { style: { cursor: 'pointer' }, title: 'Resolution details', role: 'button', tabindex: 0, onclick: (e) => { e.stopPropagation(); R.openDetails(legView(k), k.id, { appUrl: questionAppUrl(k.id) }); }, onkeydown: (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) { e.preventDefault(); e.stopPropagation(); R.openDetails(legView(k), k.id, { appUrl: questionAppUrl(k.id) }); } } }, R.line(legView(k), k.id))
      : h('div.res-line', h('span.dim.small', k.endTime ? (k.endTime > U.now() ? 'in ' + U.fmtCountdown(k.endTime - U.now()) : 'pending') : '—')))));
    const openWrap = h('div');
    // a row opens its prediction where it is among the loaded predictions (a live position names it too)
    const byId = new Map(posRows.some((r) => r.id) ? norms.map((n) => [n.id, n]) : []);
    // (a position lost already, lostPos, leaves the table: nothing to watch there. It is counted underneath instead)
    // the chance now: the legs' results and Polymarket's prices once loaded (pickProb), else the row's stored chance
    const fairNow = (r) => { const ps = r.picks.map(pickProb); if (!ps.length || ps.some((p) => p == null)) return r.fair; const f = ps.reduce((a, p) => a * p, 1); return r.side === 'COUNTERPARTY' ? 1 - f : f; };
    const renderOpen = () => { const lost = posRows.filter(lostPos); const rows = posRows.filter((r) => !lostPos(r)); U.replaceLive(openWrap, UI.table({ rowKey: (r) => r.key || r.id, phone: { title: 'q', aside: 'p' }, cols: [
      // a position holding several bets on the same picks says so (the row opens the largest of them)
      { key: 'q', label: 'Prediction', render: (r) => h('div', { style: { whiteSpace: 'normal', maxWidth: '460px', lineHeight: '1.3' } }, r.picks.map((k, i) => h('div', sideChip(k.yes), ' ', k.q)), r.n > 1 ? h('div.xs.dim', { title: 'Bets on the same picks and side share one position token: Meridian shows them as one position, their stakes and payouts summed. A click opens the largest.' }, `${r.n} bets, one position`) : null) },
      { key: 'side', label: 'Role', render: (r) => (r.side === 'COUNTERPARTY' ? UI.chip(marketMaker ? 'maker' : 'counterparty', 'blue') : UI.chip('bettor', '')) },
      // one position each: its stake and what it pays to the cent, as Meridian's position cards show them ($138 paying $726.72)
      { key: 's', label: 'Stake', num: true, render: (r) => cents(r.stake) },
      { key: 'o', label: 'Locked odds', num: true, render: (r) => oddsPct(r.odds) },
      { key: 'f', label: 'Chance now', num: true, title: 'This position\'s chance to win now: its legs multiplied, taken as independent. A leg Meridian has settled counts as won or lost, an open one at Polymarket\'s price; until Polymarket has loaded, Meridian\'s estimate' + (m.live ? '' : ' from the snapshot') + ' (marked), which stops moving once a game starts',
        render: (r) => { const f = fairNow(r); if (f == null) return h('span.dim', '—'); const live = r.picks.every(pickLive); const none = !live && r.picks.every((k) => pickLive(k) || pickNone(k)); return h(live ? 'span' : 'span.dim', pct(f, 1), live ? null : h('span.xs', none || m.live ? ' (estimate)' : ' (snapshot)')); } },
      { key: 'p', label: 'Pays', num: true, render: (r) => h('span', cents(r.payout), h('span.dim.xs', ' (' + mult(r.stake ? r.payout / r.stake : null) + ')')) },
      { key: 'e', label: 'Resolution', title: 'Where each leg is in the Polymarket / UMA resolution pipeline', render: legCell },
    ], rows, empty: lost.length ? 'Nothing still in play' : soldOut ? 'No open position still held: sold on the secondary market' : 'No open positions', onRow: byId.size ? (r) => { const n = r.id && byId.get(r.id); if (n) openRow(n); } : null }), lost.length ? h('div.footer-note', { style: { textAlign: 'left', padding: '10px 14px' } }, `${lost.length} position${lost.length > 1 ? 's' : ''} (${usd(U.sum(lost, (r) => r.stake))} staked) with a leg already resolved against this bettor (settled on Meridian, or resolved on Polymarket) only await the prediction's settlement on Meridian.`) : null); };
    renderOpen();
    // the open positions' legs (their oracle too), and the legs of open predictions no longer held (sold), whose history
    // row's chip says in its title whether a leg already decided it on the source market (pendingVerdict)
    const legIds = posRows.flatMap((r) => r.picks.map((k) => k.id)).filter(Boolean);
    const allIds = Array.from(new Set(legIds.concat(mine.filter((n) => !n.decided).flatMap((n) => n.picks.map((k) => k.id)).filter(Boolean))));
    // (then the open legs' order-book midpoints, for the chance now as Meridian's app shows it, asked again each minute)
    const openLegIds = Array.from(new Set(legIds));
    if (allIds.length) (async () => { try { await R.load(allIds, { signal: ctx.signal, deep: false }); if (ctx.signal.aborted) return; renderOpen(); if (mine.some((n) => !n.decided && pendingVerdict(n))) renderHist(); if (await loadMids(openLegIds, ctx.signal) && !ctx.signal.aborted) renderOpen(); if (legIds.length) { await R.load(legIds, { signal: ctx.signal, deep: true }); if (!ctx.signal.aborted) renderOpen(); } } catch (e) { if (!isAbort(e)) console.warn('resolution tracker', e); } })();
    resTicker(ctx, (n) => { renderOpen(); if (openLegIds.length) loadMids(openLegIds, ctx.signal).then((ok) => { if (ok && !ctx.signal.aborted) renderOpen(); }).catch(() => {}); if (n % 4 === 0) reResolve(openLegIds, ctx, renderOpen); });
    let hpage = 1; const histWrap = h('div');
    // the history's search (user 10-21: "trump" lists every bet with a leg about Trump): the predictions with every word
    // of it in a leg's question, category or tags, their own category or a wallet's address, case and accents ignored
    // (P.searchText); the matching legs come first in a row and are marked, and the note sums up what was found
    let hwords = P.searchWords(histQueries.get(addr) || '');
    const hayOf = new WeakMap(), hay = (n) => { let s = hayOf.get(n); if (s == null) hayOf.set(n, (s = P.searchText(n))); return s; };
    const legHit = (k) => (hwords.some((w) => P.fold([k.q, k.cat].concat(k.tags || []).join(' ')).includes(w)) ? 1 : 0);
    // a row's PnL as its column shows it: the ledger's result for traded tokens, else the verdict's (null: none yet)
    const histPnl = (n) => { const bp = L.byPrediction[n.id]; if (bp) return n.decided || Math.abs(bp.pnl) > 0.005 ? bp.pnl : null; return n.decided ? (isMaker ? P.makerPnl(n) : n.pnl) : null; };
    const histNote = h('span.dim.small', 'newest first');
    const searchNote = (list) => {
      let stake = 0, pnl = 0, won = 0, lost = 0, open = 0;
      for (const n of list) { stake += n.stake; pnl += histPnl(n) || 0; if (!n.decided) open++; else if (!n.nd) { if (isMaker ? !n.won : n.won) won++; else lost++; } }
      return [`${U.fmtNum(list.length, 0)} of ${U.fmtNum(mine.length, 0)} found`, list.length ? ` · ${usd(stake)} ${isMaker ? 'bettor stakes' : 'staked'} · ${won} won · ${lost} lost${open ? ` · ${open} open` : ''} · PnL ` : null, list.length ? pnlEl(pnl) : null];
    };
    const histSearch = mine.length > 1 ? h('input.input.sm', { id: 'predict-history-search', type: 'search', value: histQueries.get(addr) || '', placeholder: 'Search, e.g. trump', autocomplete: 'off', 'aria-label': 'Search this wallet\'s predictions', style: { flex: '0 1 240px', minWidth: '150px' },
      title: 'The predictions with every word in a leg\'s question, category or tags, or in a wallet\'s address; case and accents ignored' + (m.truncated ? `. It searches the ${loaded} loaded here` : '') + '. Esc clears it',
      oninput: U.debounce((e) => { histQueries.set(addr, e.target.value); hwords = P.searchWords(e.target.value); hpage = 1; renderHist(); }, 200),
      onkeydown: (e) => { if (e.key === 'Escape' && e.target.value) { e.target.value = ''; histQueries.delete(addr); hwords = []; hpage = 1; renderHist(); } } }) : null;
    const renderHist = () => {
      const list = hwords.length ? mine.filter((n) => P.hasWords(hay(n), hwords)) : mine;
      hpage = Math.min(hpage, Math.max(1, Math.ceil(list.length / PAGE)));
      const slice = list.slice((hpage - 1) * PAGE, hpage * PAGE);
      U.replace(histNote, hwords.length ? searchNote(list) : 'newest first');
      U.replace(histWrap, UI.table({ phone: { title: 'q', aside: 'p' }, cols: [
      { key: 't', label: 'Placed', render: (n) => h('span.dim', U.fmtDateTimeS(n.t)) },
      { key: 'q', label: 'Prediction', render: (n) => { const legs = hwords.length ? n.picks.slice().sort((a, b) => legHit(b) - legHit(a)) : n.picks; return h('div', { style: { whiteSpace: 'normal', maxWidth: '460px', lineHeight: '1.3' } }, legs.slice(0, 3).map((k) => h('div', sideChip(k.yes), ' ', marked(k.q, hwords))), n.legs > 3 ? h('div.xs.dim', '+' + (n.legs - 3) + (n.legs === 4 ? ' more leg' : ' more legs')) : null); } },
      { key: 'c', label: 'Category', render: (n) => marked(n.cat, hwords) },
      { key: 's', label: isMaker ? 'Bettor stake' : 'Stake', num: true, render: isMaker ? (n) => usd(n.stake) : stakeEl },
      { key: 'o', label: isMaker ? 'Bettor odds' : 'Odds', num: true, render: (n) => h('span', oddsPct(n.odds), h('span.dim.xs', ' ' + mult(n.multiple))) },
      { key: 'v', label: 'Vig', num: true, title: 'Locked odds minus the source market\'s price at the moment of the bet', render: (n) => vigCell(n.vig, n) },
      { key: 'cp', label: isMaker ? 'Bettor' : 'Maker', render: (n) => bettorLink(isMaker ? n.predictor : n.counterparty) },
      // 'sold' only for a sale (only a sale lowers held); 'hedged' where the wallet also bought the other side, whose
      // matched amount books its result before the verdict. An undecided prediction is shown as Meridian's app shows it,
      // from this wallet's side: lost or won once the legs Meridian has settled tell, else open, with what the source
      // markets already say in the chip's title (undecidedChip)
      { key: 'r', label: 'Result', render: (n) => { const bp = L.byPrediction[n.id]; return h('span', (!n.decided && undecidedChip(n, isMaker, bp ? bp.held : 1)) || resultChip(n, isMaker, bp ? bp.held : 1),
        bp && bp.held < 0.999 ? h('span.dim.xs', { title: 'This wallet sold these position tokens on the secondary market: its PnL is the sale plus whatever it still held at the verdict' }, bp.held < 1e-6 ? ' sold' : ` ${U.fmtPct((1 - bp.held) * 100, { dp: 0 })} sold`) : null,
        bp && bp.hedged && bp.held >= 0.999 ? h('span.dim.xs', { title: 'This wallet also bought the other side\'s position tokens: the matched amount pays out whatever the verdict, and its result is booked when it held both sides' }, ' hedged') : null); } },
      // a prediction whose tokens were traded shows its share of the ledger's result (the sale, and the verdict on what was
      // still held); an open one without such a result has none yet
      { key: 'p', label: 'PnL', num: true, render: (n) => { const v = histPnl(n); return v == null ? h('span.dim', '—') : pnlEl(v); } },
    ], rows: slice, empty: hwords.length ? 'No prediction of this wallet matches the search' : 'No predictions', onRow: openRow }), list.length > PAGE ? UI.pager({ page: hpage, pageSize: PAGE, total: list.length, onPage: (p) => { hpage = p; renderHist(); } }) : null);
    };
    renderHist();
    // secondary-market trades of this wallet: what it sold or bought, at what price, and what that did
    const secWrap = h('div'); let spage = 1;
    const saleOf = new Map(L.events.filter((e) => e.kind === 'sale' && e.trade).map((e) => [e.trade, e]));
    const tokValue = (t) => (t.side === 'P' ? t.vP : t.vC);
    // the bets behind a sale: those of its position (P.positions: this wallet's bets on the picks and side, which share
    // one token, until a sale leaves it holding nothing), never a bet placed after that
    const positions = L.trades.length ? P.positions(norms, L, addr, 'P').concat(P.positions(norms, L, addr, 'C')) : [];
    // (and placed by the time of the sale: a minute's grace for the trade clock running ahead of the bet's)
    const ownBets = (t) => { const e = saleOf.get(t); const p = e && positions.find((x) => x.sales.includes(e)); return p ? p.bets.filter((n) => n.t <= t.t + 60000) : []; };
    const betsNote = (t) => { const b = ownBets(t); if (!b.length) return null; const s = U.sum(b, (n) => (t.side === 'C' ? n.cp : n.stake)), sp = t.side === 'C' ? 0 : U.sum(b, (n) => n.sponsored || 0);
      return h('div.dim.xs', { title: 'This wallet\'s bets on these picks and side: they share one position token, which is what it sold' }, `from ${b.length} bet${b.length === 1 ? '' : 's'} · ${usd(s)} ${t.side === 'C' ? 'collateral' : 'staked'}` + (sponsored(sp) ? `, ${usd(sp)} of it by a sponsor` : '')); };
    const renderSec = () => { const slice = L.trades.slice((spage - 1) * PAGE, spage * PAGE); U.replace(secWrap, UI.table({ phone: { title: 'q', aside: 'a' }, cols: [
      { key: 't', label: 'When', render: (t) => h('span.dim', U.fmtDateTimeS(t.t)) },
      { key: 'q', label: 'Prediction', render: (t) => h('div', { style: { whiteSpace: 'normal', maxWidth: '420px', lineHeight: '1.3' } }, t.q || '—', t.legs > 1 ? h('span.dim.xs', ' +' + (t.legs - 1) + (t.legs === 2 ? ' leg' : ' legs')) : null, t.seller === addr ? betsNote(t) : null) },
      { key: 'k', label: 'Trade', render: (t) => h('span', t.seller === addr ? UI.chip('sold', 'amber') : UI.chip('bought', 'blue'), h('span.dim.xs', t.seller === addr ? ' to ' : ' from '), bettorLink(t.seller === addr ? t.buyer : t.seller, 3)) },
      { key: 'n', label: 'Tokens', num: true, title: 'A token pays $1 if its side wins', render: (t) => U.fmtNum(t.tokens, 2) },
      { key: 'x', label: 'Price', num: true, title: 'Paid per token, i.e. per $1 of payout', render: (t) => (t.tokens ? U.fmtNum((t.paid / t.tokens) * 100, 1) + '¢' : '—') },
      { key: 'a', label: 'Amount', num: true, title: 'A sale: what the buyer paid for the tokens. A purchase: what this wallet paid', render: (t) => usd(t.paid) },
      // what the tokens sold had cost: the stakes behind them, at this wallet's average cost per token on these picks
      { key: 'c', label: 'Cost', num: true, title: 'A sale: what the tokens sold had cost this wallet (its own stakes on these picks, or what it paid for tokens it bought, at its average cost per token). The result is the amount minus this', render: (t) => { if (t.seller !== addr) return h('span.dim', '—'); const e = saleOf.get(t); return e ? usd(e.cost) : h('span.dim', '—'); } },
      { key: 'o', label: 'Outcome', render: (t) => { const v = tokValue(t); return v == null ? UI.chip('open', 'accent') : v >= 0.999 ? UI.chip('won', 'green') : v <= 1e-9 ? UI.chip('lost', 'red') : UI.chip('void', 'amber'); } },
      { key: 'r', label: 'Result', num: true, title: 'A sale: its price minus what the tokens cost this wallet. A purchase: the payout minus the price, once decided', render: (t) => { if (t.seller === addr) { const e = saleOf.get(t); return e ? h('span', { title: `sold for ${usd(e.cash)} · cost ${usd(e.cost)}` }, pnlEl(e.pnl)) : h('span.dim', '—'); } const v = tokValue(t); return v == null ? h('span.dim', 'open') : pnlEl(t.tokens * v - t.paid); } },
    ], rows: slice, empty: 'No trades' }), L.trades.length > PAGE ? UI.pager({ page: spage, pageSize: PAGE, total: L.trades.length, onPage: (p) => { spage = p; renderSec(); } }) : null); };
    if (L.trades.length) renderSec();
    // the breakdowns from this wallet's side, adding up to the headline (a maker's: the predictions listed): a prediction
    // whose tokens were traded counts its ledger result (the History PnL column), a sale out of a still-open one included;
    // win rate is this side's, odds stay the bettors' (as on the Market makers page)
    const rowPnl = (n) => { const bp = L.byPrediction[n.id]; return bp ? (n.decided || Math.abs(bp.pnl) > 0.005 ? bp.pnl : 0) : n.decided ? (isMaker ? P.makerPnl(n) : n.pnl) : 0; };
    const breakdown = (key) => {
      const g = new Map();
      for (const n of mine) {
        const k = key(n); const r = g.get(k) || { k, n: 0, wagered: 0, oddsSum: 0, oddsN: 0, decided: 0, won: 0, pnl: 0, booked: false };
        r.n++; r.wagered += isMaker ? n.cp : n.stake;
        if (n.odds != null) { r.oddsSum += n.odds; r.oddsN++; }
        if (n.decided && !n.nd) { r.decided++; if (isMaker ? n.lost : n.won) r.won++; }
        const bp = L.byPrediction[n.id]; if (n.decided || (bp && Math.abs(bp.pnl) > 0.005)) r.booked = true;   // only open predictions without a sale: no PnL yet
        r.pnl += rowPnl(n); g.set(k, r);
      }
      return Array.from(g.values()).map((r) => Object.assign(r, { winRate: r.decided ? (r.won / r.decided) * 100 : null, avgOdds: r.oddsN ? r.oddsSum / r.oddsN : null }));
    };
    const catRows = breakdown((n) => n.cat).sort((a, b) => b.wagered - a.wagered), legRows = breakdown((n) => n.legs).sort((a, b) => a.k - b.k);
    const partNote = () => (m.truncated ? h('span.small', { style: { color: 'var(--amber)' }, title: `This wallet has more predictions than are loaded here: these rows add up the ${loaded}, not all of them, so they do not add up to the figures above (which cover every prediction)` }, `the ${U.fmtNum(mine.length, 0)} loaded only`) : isMaker && !m.live ? h('span.small.dim', { title: 'These rows add up the predictions in the table above' }, 'the predictions listed here') : null);
    const sideLabel = isMaker ? (marketMaker ? 'Maker ' : 'Counterparty ') : '';   // a one-off counterparty is no market maker (headline)
    const winCol = { key: 'wr', label: sideLabel ? sideLabel + 'win rate' : 'Win rate', num: true, title: BREAKDOWN_WIN_TITLE, render: (r) => (r.winRate == null ? '—' : U.fmtPct(r.winRate, { dp: 0 })) };
    const pnlCol = { key: 'p', label: sideLabel + 'PnL', num: true, render: (r) => (r.booked ? pnlEl(r.pnl) : h('span.dim', '—')) };
    const catTbl = UI.table({ cols: [{ key: 'c', label: 'Category', title: 'Mixed: a combo with legs in more than one category', render: (r) => r.k }, { key: 'n', label: 'Predictions', num: true, render: (r) => String(r.n) }, { key: 'w', label: isMaker ? 'Collateral committed' : 'Wagered', num: true, render: (r) => usd(r.wagered, { compact: true }) }, winCol, pnlCol], rows: catRows, empty: '—', phone: { half: true } });
    const comboTbl = UI.table({ cols: [{ key: 'l', label: 'Legs', render: (r) => (r.k === 1 ? 'Single' : r.k + '-leg') }, { key: 'n', label: 'Predictions', num: true, render: (r) => String(r.n) }, { key: 'o', label: isMaker ? 'Avg bettor odds' : 'Avg odds', num: true, render: (r) => pct(r.avgOdds, 0) }, winCol, pnlCol], rows: legRows, empty: '—', phone: { half: true } });
    // whose Predict wallet this is: the owner signs in to Meridian with it and holds the perps account (if any). Its place
    // is kept until the lookup answers: coming later, it wrapped the line it stands in, and the page below jumped
    const ownerEl = h('span.small'), ownerLine = (o) => [h('span.dim', 'Predict wallet of '), h('a.addr', { href: U.accountUrl(o, null, 'predict'), title: 'Owner ' + o + ' · its account page (its perps account, if it has one)' }, U.shortAddr(o, 4)), U.copyBtn(o)];
    if (!opts.embedded) {
      if (!marketMaker) U.replace(ownerEl, h('span.soon', ownerLine(addr)));   // (a market maker has none)
      P.wallets.ownerOf(addr).then((o) => { if (!ctx.signal.aborted) U.replace(ownerEl, o ? ownerLine(o) : null); }, () => {});   // (a read that failed leaves the place: closing it would move the page)
    }
    const nPred = (k) => `${U.fmtNum(k, 0)} prediction${k === 1 ? '' : 's'}`;
    // the wallet's cash on Meridian's chain as the snapshot last read it (m.cash): its USDe balance day by day, then what it
    // holds now, and its deposits and withdrawals as Meridian's app lists them (transfers that are not the protocol's own:
    // its bets and payouts are left out, while a position token sold to or bought from a market maker shows up as the
    // maker's payment)
    const cashCard = m.cash ? (() => {
      const c = m.cash, xf = c.xf || [], bh = c.bh || [], all = c.xfN != null ? c.xfN : xf.length;
      const cv = h('canvas');
      // a payment for position tokens (its transaction is one of the wallet's secondary-market trades) is kept apart from
      // the deposits and withdrawals
      const tradeTx = new Set((L.trades || []).map((t) => String(t.tx || '').toLowerCase()).filter(Boolean));
      const traded = (x) => !!x[3] && tradeTx.has(String(x[3]).toLowerCase());
      const ins = U.sum(xf.filter((x) => x[1] > 0 && !traded(x)), (x) => x[1]), outs = -U.sum(xf.filter((x) => x[1] < 0 && !traded(x)), (x) => x[1]), trades = U.sum(xf.filter(traded), (x) => x[1]);
      // the other side named where it is known: USDe arriving from the zero address was minted by its LayerZero bridge, and
      // leaving to it burned; Relay's router (U.RELAY), through which Meridian's app deposits; the other party of a token
      // trade; Meridian's perps exchange contract and the wallet's owner once looked up
      const ZERO_ADDR = '0x0000000000000000000000000000000000000000';
      const names = {}, peers = [];
      const who = (a, inflow, trade) => (!a ? h('span.dim', '—') : a === ZERO_ADDR ? h('span', { title: inflow ? 'USDe minted by its LayerZero bridge: brought in from another chain' : 'USDe burned by its LayerZero bridge: sent to another chain' }, 'the bridge')
        : U.RELAY.has(a) ? h('span', { title: a + ' · Relay\'s router on Robinhood Chain: Meridian\'s app deposits through Relay, from another chain or token' }, 'Relay (bridge)')
        : names[a] ? h('span', { title: a + (names[a] === 'Meridian perps' ? ' · Meridian\'s perps exchange contract' : '') }, names[a])
        : trade ? h('span', { title: 'The payment for position tokens traded on the secondary market (the Secondary market table has the trade)' }, inflow ? 'the buyer of its tokens ' : 'the seller of tokens ', bettorLink(a, 3))
        : h('a.addr', { href: U.accountUrl(a), title: a + ' · its account page', onclick: (e) => e.stopPropagation() }, U.shortAddr(a, 4)));
      const peer = (x) => { const a = x[2], inflow = x[1] > 0, trade = traded(x); const el = h('span', who(a, inflow, trade)); peers.push([el, a, inflow, trade]); return el; };
      Promise.all([P.wallets.ownerOf(addr).catch(() => null), MD.api.rpcConfig().catch(() => null)]).then(([o, rc]) => {
        if (o) names[String(o).toLowerCase()] = 'its owner';
        if (rc && rc.domain && rc.domain.verifyingContract) names[String(rc.domain.verifyingContract).toLowerCase()] = 'Meridian perps';
        for (const [el, a, inflow, trade] of peers) if (names[a]) U.replace(el, who(a, inflow, trade));
      });
      const tbl = UI.table({ cols: [
        { key: 't', label: 'Time', render: (x) => h('span.dim', U.fmtDateTimeS(x[0])) },
        { key: 'v', label: 'USDe', num: true, render: (x) => pnlEl(x[1]) },
        { key: 'p', label: 'From / to', cls: 'wrap-any', render: (x) => h('span', h('span.dim', x[1] > 0 ? 'from ' : 'to '), peer(x)) },   // (wraps: a phone scrolled the card sideways)
        { key: 'tx', label: '', name: 'Transaction', render: (x) => (x[3] ? h('a.dim.ext', { href: U.explorerTx(x[3]), target: '_blank', rel: 'noopener', title: 'The transaction', 'aria-label': 'The transaction on the block explorer' }, U.icon('external')) : '') },
      ], rows: xf.slice(0, 25), empty: 'No deposits or withdrawals', phone: false });
      // xfMore: the snapshot read the newest 1,000 of more (the oldest are not counted)
      const note = `${U.fmtNum(all, 0)}${c.xfMore ? '+' : ''} in all${all > xf.length || c.xfMore ? ` · the newest ${xf.length}:` : ' ·'} in ${usd(ins)}, out ${usd(outs)}` + (trades ? ` · ${usd(trades, { sign: true })} for position tokens traded` : '') + (xf.length > 25 ? ' · the newest 25 listed' : '');
      // Meridian's daily history misses some of the money that left (a wallet emptied on 16 November stood at $505 five weeks
      // later), so the line ends with the balance the wallet has now; where that cannot be read the card says when it ends
      const days = bh.map((x) => ({ x: x[0], y: x[1] })), box = h('div'), upTo = days.length ? dayUTC(days[days.length - 1].x) : '', cashNote = h('span.dim.xs', 'USDe' + (upTo && ' · up to ' + upTo));
      const draw = (now) => {
        const pts = now == null ? days : days.concat({ x: U.now(), y: now });
        if (pts.length < 2) { U.replace(box, h('div.empty.small', days.length ? 'One day so far: ' + usd(days[0].y) : c.at ? 'Meridian has no balance history for this wallet' : 'No balance read yet')); return; }
        if (!cv.parentNode) U.replace(box, h('div.chart-box.sm', cv));
        C.timeSeries(cv, { points: pts, color: C.colors().accent, label: 'USDe' });
      };
      return {
        el: h('div.grid.cols-2',
          h('div.card', h('div.row', { style: { marginBottom: '10px' } }, h('h3', { title: 'The USDe the wallet held day by day (Meridian\'s balance history of the account, read by the snapshot ' + U.fmtAgo(c.at) + '), then what it holds now' }, 'Cash in the wallet'), h('span.grow'), cashNote), box),
          h('div.card.tight', h('div.card-head', h('h3', { title: 'USDe moved in and out of the wallet, as Meridian\'s app lists its deposits and withdrawals: transfers that are not the protocol\'s own, so its bets and payouts are left out. A position token sold to or bought from a market maker shows up as the maker\'s payment, marked, and is not in the in / out totals' }, 'Deposits & withdrawals'), h('span.dim.small', note)), tbl)),
        draw: () => {
          draw(null);
          (m.balance != null ? Promise.resolve(m.balance) : P.wallets.balanceOf(addr)).then((b) => { if (ctx.signal.aborted) return; draw(b); U.replace(cashNote, 'USDe · ' + cents(b) + ' now'); },
            () => { if (!ctx.signal.aborted) U.replace(cashNote, 'USDe · ' + (upTo && 'ends on ' + upTo + ': ') + 'the balance now could not be read'); });
        },
      };
    })() : null;
    U.replace(el, h('div.stack',
      h('div.row.wrap', !mine.length && L.trades.length ? UI.chip('secondary-market trader', 'blue') : isMaker ? UI.chip(marketMaker ? 'market maker' : 'one-off counterparty', 'blue') : UI.chip('bettor', 'accent'), ownerEl, h('span.dim.small', { title: m.live || m.refused ? null : offlineNote }, F.fromSnap ? [`${nPred(agg.n)} · the tables show the ${loaded}; the figures below cover all of them, from the snapshot built `, U.agoEl(agg.at), UI.staleNote(agg.at), m.refused ? ' · ' + refusedNote : null] : m.live ? `${nPred(mine.length)} · figures from Meridian's own account history` : [`${nPred(agg ? agg.n : mine.length)} · snapshot `, U.agoEl(m.builtAt), UI.staleNote(m.builtAt), m.refused ? ' · ' + refusedNote : null], exclText ? [' · ', exclEl()] : null, privN ? [' · ', h('span', { title: privateWhy(privN > 1 ? 'them' : 'it') + ` So ${privN > 1 ? 'they count' : 'it counts'} here, and not on the Bettors page, in the totals or among the winning bettors.` }, `${U.fmtNum(privN, 0)} taken only by a private wallet`)] : null), h('span.grow'), h('button.btn.sm', { title: 'This wallet\'s PnL card, to download, copy or post', onclick: openFlex }, U.icon('trophy'), 'Equity curve flex'), h('a.btn.sm.ghost', { href: P.APP_URL, target: '_blank', rel: 'noopener' }, U.icon('external'), 'Predict app')),
      tiles,
      // offline, a truncated file's curve and daily volume are the snapshot's, from every prediction; say what is shown when they are not
      h('div.grid.cols-2', h('div.card', h('div.row', { style: { marginBottom: '10px' } }, h('h3', { 'aria-level': 2 }, 'Cumulative PnL'), h('span.grow'), pnlNote ? h('span.dim.xs', pnlNote) : null), noCurve ? h('div.empty.small', 'This wallet has more predictions than its file holds; its curve comes with the next snapshot') : h('div.chart-box.sm', cPnl)), h('div.card', h('div.row', { style: { marginBottom: '10px' } }, h('h3', { title: volTitle, 'aria-level': 2 }, 'Stakes per day (UTC)'), h('span.grow'), h('span.dim.xs', { title: volTitle }, (volNote ? volNote + ' · ' : '') + 'excl. token trades')), h('div.chart-box.sm', cVol))),
      UI.card('Open positions', openWrap, h('span.dim.small', openNote)),
      UI.card('Prediction history', histWrap, [histNote, histSearch]),
      L.trades.length ? UI.card('Secondary market', secWrap, h('span.dim.small', `${L.trades.length} trade${L.trades.length > 1 ? 's' : ''} · positions sold or bought before the verdict · ${usd(L.pnl, { sign: true })} from traded positions`)) : null,
      cashCard ? cashCard.el : null,
      // a wallet with more predictions than are loaded: these rows add up what is loaded, which is not the figures above
      h('div.grid.cols-2', UI.card('By category', catTbl, partNote()), UI.card('Singles vs combos', comboTbl, partNote()))));
    UI.balanceStats();   // (as on the Overview: at once, or the chart and the lists jump up a moment later)
    if (cashCard) cashCard.draw();
    const col = C.colors();
    const endPnl = pnlPts.length ? pnlPts[pnlPts.length - 1].y : 0;
    // the daily history (live: statsHistory; offline without a verdict curve: rebuilt per day) and a maker's curve are in
    // UTC days, any other verdict curve in exact settlement times
    // (a chart of one single day: a week around it, up to today; its axis would span years otherwise)
    const week = (pts) => { const x = pts.length ? pts[0].x : 0; if (!x || pts[pts.length - 1].x !== x) return null; const to = Math.min(x + 3 * U.DAY, (Math.floor(U.now() / U.DAY) + 1) * U.DAY); return { xMin: to - 6 * U.DAY, xMax: to }; };
    // both on one time axis up to today, so a day stands at the same place in the two; the result holds until now
    const axis = !noCurve && pnlPts.length > 1 && volPts.length ? { xMin: Math.min(pnlPts[0].x, volPts[0].x), xMax: U.now() } : null;
    if (axis) pnlPts = pnlPts.concat({ x: axis.xMax, y: endPnl });
    if (!noCurve) C.timeSeries(cPnl, Object.assign({ points: pnlPts, signColors: true, stepped: 'before', label: 'PnL', titleFmt: vc && !vc.byDay ? undefined : U.fmtDayUTC }, axis || week(pnlPts)));
    C.timeSeries(cVol, Object.assign({ points: volPts, type: 'bar', color: col.accent, label: isMaker ? 'Collateral' : 'Stakes', titleFmt: U.fmtDayUTC, beginAtZero: true }, axis || week(volPts)));
  };
})();
