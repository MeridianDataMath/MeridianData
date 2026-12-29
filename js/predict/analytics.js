/* MeridianDataHub — Predict analytics: normalise predictions and aggregate bettors, makers, vig, categories, combos, series.
   Shared by the browser and scripts/build-snapshot.mjs (Node). */
(function () {
  const MD = window.MD; const U = MD.util;
  const P = (MD.predict = MD.predict || {});
  const DAY = 86400000;

  // the bettor's result on its own money: a win pays it the whole pool, whoever paid the stake; a loss costs it its own part
  const ownPnl = (won, stake, cp, sponsored) => (won ? cp + sponsored : sponsored - stake);

  /** Normalise one raw prediction into plain numbers. */
  P.norm = function (p) {
    const stake = P.usd(p.predictorCollateral), cp = P.usd(p.counterpartyCollateral), pool = stake + cp;
    // what a sponsor paid of the stake (Meridian's sponsored bets), 0 on most; the rest is the bettor's own money (P.ownStake)
    const sponsored = p.sponsorship ? Math.min(stake, P.usd(p.sponsorship.collateral)) : 0;
    const picks = ((p.pickConfig && p.pickConfig.picks) || []).map((k) => {
      const c = k.condition || {};
      const ep = c.estimatedPrice == null ? null : Number(c.estimatedPrice);
      const yes = String(k.predictedOutcome).toUpperCase() === 'YES';
      return { id: k.conditionId, q: c.question || c.shortName || k.conditionId, short: c.shortName || c.question || '', yes, ep, fair: ep == null ? null : (yes ? ep : 1 - ep), priceAtBet: k.priceAtBet == null ? null : Number(k.priceAtBet), event: k.event || null, settled: !!c.settled, resolvedToYes: c.resolvedToYes, nonDecisive: !!c.nonDecisive, settledAt: c.settled && c.settledAt ? P.legTime(c.settledAt) : null, pub: c.isPublic == null ? null : !!c.isPublic, cat:(c.category && c.category.name) || 'Other', catSlug: (c.category && c.category.slug) || 'other', endTime: c.endTime ? c.endTime * 1000 : null, tags: c.tags || [] };
    }).sort((a, b) => { const x = String(a.id).toLowerCase(), y = String(b.id).toLowerCase(); return x < y ? -1 : x > y ? 1 : 0; });   // one order whatever order the API lists a combo's legs in (it has varied)
    let fair = null;
    if (picks.length && picks.every((k) => k.fair != null)) { fair = 1; for (const k of picks) fair *= k.fair; }
    const odds = pool > 0 ? stake / pool : null;
    const cats = Array.from(new Set(picks.map((k) => k.cat)));
    // Two steps on the exchange: a prediction is DECIDED once its pickConfig resolves (every leg resolved on Meridian,
    // verdict recorded on-chain), and SETTLED only when the winner claims. Most of the "unsettled" tail is decided and
    // simply unclaimed, so results count from the verdict; settlement is the cash step.
    const pc = p.pickConfig || {};
    const settled = !!p.settled;
    const verdict = settled ? p.result : pc.resolved ? pc.result : null;
    const decided = settled || (!!pc.resolved && !!verdict);
    const won = decided && verdict === 'PREDICTOR_WINS';
    // NON_DECISIVE exists in the API's enum, but Meridian's escrow settles a 50/50 leg as COUNTERPARTY_WINS (a loss for
    // the bettor) and no prediction has ever carried this result; kept as "void, stake returned" in case it ever appears
    const nd = decided && verdict === 'NON_DECISIVE';
    const n = {
      id: p.predictionId, t: P.ms(p.createdAt), settledAt: p.settledAt ? P.ms(p.settledAt) : null,
      predictor: String(p.predictor || '').toLowerCase(), counterparty: String(p.counterparty || '').toLowerCase(),
      stake, cp, pool, sponsored, odds, multiple: stake > 0 ? pool / stake : null,
      legs: picks.length, combo: picks.length > 1, picks, fair,
      // fairNow / vigNow: against the source market's price as the API reports it now (hindsight for settled bets).
      // fair-at-bet / vig: against the source's price at the moment of the bet (Polymarket price history), set by P.applyAtBet.
      fairNow: fair, vigNow: odds != null && fair != null ? odds - fair : null,
      fairAtBet: null, vig: null, vigPct: null,
      cat: cats.length === 1 ? cats[0] : cats.length > 1 ? 'Mixed' : 'Other', cats,
      settled, decided, unclaimed: decided && !settled, result: verdict || null, won, lost: decided && !won && !nd, nd,
      pnl: decided && !nd ? ownPnl(won, stake, cp, sponsored) : 0,        // bettor's result once decided, on its own money (void = 0)
      endsAt: p.pickConfig && p.pickConfig.endsAt ? P.ms(p.pickConfig.endsAt) : null,
      tx: p.createTxHash || null, stx: p.settleTxHash || null,   // the placement and the claim
      // position tokens are per pick configuration and side (every prediction on the same picks shares them); the
      // secondary market trades these, so they tie a trade back to its predictions
      pc: pc.pickConfigId || null, tokP: p.predictorToken ? String(p.predictorToken).toLowerCase() : null, tokC: p.counterpartyToken ? String(p.counterpartyToken).toLowerCase() : null,
    };
    P.applyAtBet(n, picks.map((k) => k.priceAtBet));
    return n;
  };
  /** The bettor's own money in a prediction: its stake less what a sponsor paid of it (a record from before the snapshot
   *  kept that has none). Its PnL, ROI, token cost and tax figures go by this; odds, multiplier, payout, vig, volume and
   *  everything on the maker's side by the whole stake. */
  P.ownStake = (n) => n.stake - (n.sponsored || 0);
  /** The market maker's result on a decided prediction: the whole stake, whoever paid it, or its own collateral lost. With a
   *  sponsor it is not the bettor's result turned round: the two add up to what the sponsor paid. */
  P.makerPnl = (n) => (n.decided && !n.nd ? (n.won ? -n.cp : n.stake) : 0);
  /** Attach the source market's YES price at bet time for each leg (null = unknown) and derive fair-at-bet and the true vig:
   *  locked odds − fair-at-bet, > 0 when the bettor paid above the price the source market showed at that moment. */
  P.applyAtBet = function (n, prices) {
    let fair = 1, ok = n.picks.length > 0;
    n.picks.forEach((k, i) => { const p = prices && prices[i] != null && Number.isFinite(Number(prices[i])) ? Number(prices[i]) : null; k.priceAtBet = p; k.fairAtBet = p == null ? null : (k.yes ? p : 1 - p); if (p == null) ok = false; else fair *= k.fairAtBet; });
    n.fairAtBet = ok ? fair : null;
    n.vig = ok && n.odds != null ? n.odds - fair : null;
    n.vigPct = ok && n.odds != null && fair ? (n.odds - fair) / fair : null;
    // combos whose legs sit on the same match or asset are correlated, so "fair = product of the legs" is not the fair price
    // and the measured vig includes the maker's correlation pricing; sameEvent is null when a leg's event is unknown.
    // A leg's event is one or more match keys (build-snapshot.mjs: root event, gameId, asset and date), space-separated;
    // legs sharing any key are on one match (an older bare event id is a single key), whatever is known of the others
    const evs = n.picks.map((k) => k.event);
    if (n.picks.length < 2) n.sameEvent = false;
    else { const seen = new Set(); const hit = evs.some((e) => { const ks = e ? String(e).split(' ') : []; const h = ks.some((x) => seen.has(x)); ks.forEach((x) => seen.add(x)); return h; }); n.sameEvent = hit ? true : evs.some((e) => !e) ? null : false; }
    return n;
  };

  /** Compact row for the tape: the fields the Overview's tape has always read, plus every leg (k, as in P.slim, with its
   *  question id), the transaction, the claim time and the traded pick configuration, so a row can be opened (P.full). */
  P.compact = (n) => ({ id: n.id, t: n.t, predictor: n.predictor, counterparty: n.counterparty, stake: r4(n.stake), cp: r4(n.cp), odds: n.odds == null ? null : r4(n.odds), fair: n.fair == null ? null : r4(n.fair), legs: n.legs, q: n.picks[0] ? n.picks[0].q : '', yes: n.picks[0] ? n.picks[0].yes : null, cat: n.cat, settled: n.settled, decided: n.decided, unclaimed: n.unclaimed, nd: n.nd, won: n.won, pnl: r4(n.pnl),
    k: slimLegs(n, true), tx: n.tx || undefined, sa: n.settledAt || undefined, da: n.decidedAt || undefined, pc: n.pcTraded ? n.pc : undefined, stx: n.stx || undefined, tc: tcOf(n), sp: spOf(n) });
  // tc: the winner still holds its winning tokens (1) or not (0), where the snapshot read the balances (P.aggregate's claims)
  const tcOf = (n) => (n.toClaim == null ? undefined : n.toClaim ? 1 : 0);
  // sp: what a sponsor paid of the stake (left out of a record without one)
  const spOf = (n) => (n.sponsored > 0 ? r4(n.sponsored) : undefined);
  /** A big win: the bettor won and its net PnL (payout − its own stake; for a bettor who sold its tokens, its own result with
   *  the sale) is above this many dollars (the Overview lists them). */
  P.BIG_WIN = 500;
  /** A big bet: a stake of at least this many dollars (the median stake is about $25). The snapshot keeps the newest of
   *  them (agg.bigBets) for the home page's Latest big bets. */
  P.BIG_BET = 100;
  /** A big-win row's figures, shared by the Overview's Big wins and the home page. soldOut: the bettor sold every position
   *  token before the verdict. fromSale: its profit dates from its last sale (it sold everything, or the picks are still
   *  open). bigPnl: its PnL, its own result over its bets on the same picks where it traded its tokens, sales included. */
  P.soldOut = (n) => (n.group ? n.group.h < 1e-6 : n.held != null && n.held < 1e-6);
  P.fromSale = (n) => !!(n.cashOut && (P.soldOut(n) || !n.decided));
  P.bigPnl = (n) => (n.group ? n.group.lp : n.tradedPnl != null ? n.tradedPnl : n.pnl);
  /** A market maker is a counterparty that has taken at least this many predictions. Anyone can take the other side of a
   *  prediction once (0x3106…88d1: a single $1 against $1 at 50 %, settled ten minutes later), which is a test, not a
   *  market; such one-off counterparties are named apart from the makers (their results still count in the totals). */
  P.MAKER_MIN = 5;
  /** Whether a counterparty that took n predictions is a market maker (the Market makers page, a bettor page, its card). */
  P.isMarketMaker = (n) => n >= P.MAKER_MIN;
  /** Two wallets of one person can bet against each other at any odds they like, for nothing (the exchange takes no fee),
   *  and one of them then has any record and any profit it wants. So a bettor's figures count only bets taken by a wallet
   *  that takes them from at least MAKER_BETTORS different bettors (the three market makers: 161 to 520), and only token
   *  sales to such a wallet or to one that buys from at least BUYER_SELLERS sellers, at no more than the $1 a token can
   *  ever pay. publicTakers is empty where nobody takes that many (one wallet's own bets): nothing is left out then. */
  P.MAKER_BETTORS = 20; P.BUYER_SELLERS = 5;
  const tally = (rows, a, b) => { const m = new Map(); for (const x of rows || []) { if (!m.has(x[a])) m.set(x[a], new Set()); m.get(x[a]).add(x[b]); } return m; };
  const atLeast = (m, n) => new Set(Array.from(m).filter(([, v]) => v.size >= n).map(([k]) => k));
  P.publicTakers = (norms) => atLeast(tally(norms.filter((n) => !P.selfMatch(n)), 'counterparty', 'predictor'), P.MAKER_BETTORS);
  P.openTrades = (trades, takers) => { const buyers = atLeast(tally(trades, 'buyer', 'seller'), P.BUYER_SELLERS); return (trades || []).filter((t) => (takers.has(t.buyer) || buyers.has(t.buyer)) && t.paid <= t.tokens * 1.0001); };
  P.splitMakers = (rows) => ({ makers: (rows || []).filter((m) => P.isMarketMaker(m.n)), oneOff: (rows || []).filter((m) => !P.isMarketMaker(m.n)) });
  /** The category with the most predictions; a tie goes to the larger stake, then the name (it went to whichever tied category the wallet used last). */
  P.topCategory = (cats, catW) => Object.keys(cats || {}).sort((a, b) => cats[b] - cats[a] || ((catW && catW[b]) || 0) - ((catW && catW[a]) || 0) || (a < b ? -1 : 1))[0] || null;
  const r4 =(x) => (x == null ? null : Math.round(x * 1e4) / 1e4);
  const avg = (arr) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null);
  const median = (arr) => { if (!arr.length) return null; const s = arr.slice().sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  const dayKey = (ms) => Math.floor(ms / DAY) * DAY;
  const weekKey = (ms) => Math.floor((ms - 4 * DAY) / (7 * DAY)) * 7 * DAY + 4 * DAY;   // Monday 00:00 UTC
  // random numbers from a fixed seed: a rebuild from the same bets gives the same figures
  const seeded = () => { let seed = 1; return () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296); };
  // The 95 % range [lo, hi] of Σ gain(n) ÷ Σ stake over a list of bets, measured between bettors: one bettor's bets win and
  // lose together (the same pick again, the same method), and a few of them stake most of the money, so it is the bettors
  // that are drawn again, 4,000 times and in a fixed order, and the middle 95 % of what comes out is the range. Fewer than
  // `least` bettors are too few to tell from each other: no range
  const rangeOf = (list, gain, least = 20) => {
    const by = new Map(); for (const n of list) { let g = by.get(n.predictor); if (!g) by.set(n.predictor, g = [0, 0]); g[0] += gain(n); g[1] += n.stake; }
    const g = Array.from(by.keys()).sort().map((a) => by.get(a)), G = g.length; if (G < least) return [null, null];
    const rnd = seeded(), out = Float64Array.from({ length: 4000 }, () => { let a = 0, stake = 0; for (let i = 0; i < G; i++) { const x = g[Math.floor(rnd() * G)]; a += x[0]; stake += x[1]; } return stake > 0 ? a / stake : 0; }).sort();
    return [out[99], out[3900]];
  };
  // a leg's question; what a bet made at its full stake, held to the verdict; whether its vig is a price (a single, or a
  // combo with every leg on a different match: legs on one match or asset are correlated, and so may be legs whose match
  // is not known)
  const legKey = (k) => k.id || 'q:' + k.q;
  const heldPnl = (n) => -P.makerPnl(n);
  const cleanVig = (n) => n.vig != null && n.sameEvent === false;
  // what a bet's odds took of its stake, in dollars: $100 at 10% odds with a fair chance of 8% are worth $80. Added up and
  // divided by the stakes it is the price of a bet; the vig in points calls the dearest bets (long odds) the cheapest
  const vigCost = (n) => (n.stake * n.vig) / n.odds;

  /** A prediction's result from one side (the bettor's unless asMaker): {label, tone, title}. "Unclaimed" is shown only
   *  where that side has something to collect (its win, or a void's refund) and still holds the tokens (held: the share
   *  not sold on the secondary market): a loss is simply lost, whether or not the winner has claimed. claims = false
   *  leaves the claim out altogether (the Overview's live feed: just won, lost or void). */
  P.resultFor = (n, asMaker, held = 1, claims = true) => {
    if (!n.decided) return { label: 'open', tone: 'accent' };
    // where the winner's token balance is known (n.toClaim, P.applyClaims): still held is still to claim, as Meridian's
    // app counts it, whatever the API's settled flag says; elsewhere that flag and the share not sold
    const won = asMaker ? n.lost : n.won; const left = claims && (n.toClaim != null ? n.toClaim : n.unclaimed);
    const mineToClaim = claims && (n.toClaim != null && won ? n.toClaim : n.unclaimed && held > 1e-6);
    if (n.nd) return { label: mineToClaim ? 'void · refund unclaimed' : 'void', tone: 'amber' };
    if (won) return { label: mineToClaim ? 'won · unclaimed' : 'won', tone: 'green' };
    return { label: 'lost', tone: 'red', title: left ? (asMaker ? 'The bettor has not collected the payout yet' : 'The market maker has not collected the pool yet') : null };
  };

  /** A ledger entry's share of the side's tokens the verdict still settles (P.ledger's atRisk: not sold, not matched
   *  with the other side), what a balance on Meridian is; an entry from before atRisk, its held share. */
  const riskOf = (bp) => (bp.atRisk != null ? bp.atRisk : bp.held);
  P.riskOf = riskOf;
  /** The position a prediction's tokens belong to, as Meridian counts positions: its pick configuration and a side ('P'
   *  the bettor's, 'C' the maker's); every prediction on the same picks and side shares it. A record that carries no pick
   *  configuration id (an older wallet file kept it only where its tokens were traded) goes by its picks, which are
   *  what a pick configuration is. */
  const lc = (s) => String(s || '').toLowerCase();
  const pcOf = (n) => (n.pc || n.pk ? lc(n.pc || n.pk) : null);
  P.posKey = (n, side) => (pcOf(n) || 'k:' + n.picks.map((k) => (k.id || 'q:' + k.q) + (k.yes ? '+' : '-')).sort().join(',')) + '|' + side;
  /** Open position rows grouped as Meridian's app shows them (its Open Positions: one per holder, pick configuration and
   *  side; Stake = the collateral summed, Payout = the pots summed, ×payout ÷ stake): rows [{key (P.posKey), id, stake,
   *  payout, t, …}] → one row per key, in the order of each key's first row, with n (its bets), ids, stake and payout
   *  summed, odds = stake ÷ payout, t the earliest bet and id its largest bet (the one a click opens). */
  P.groupPositions = function (rows) {
    const by = new Map();
    for (const r of rows || []) {
      const g = by.get(r.key);
      if (!g) { by.set(r.key, Object.assign({}, r, { n: 1, ids: [r.id], top: r })); continue; }
      g.n++; g.ids.push(r.id); g.stake += r.stake; g.payout += r.payout; if (r.t < g.t) g.t = r.t;
      if (r.stake > g.top.stake) g.top = r;
    }
    return Array.from(by.values()).map((g) => { g.id = g.top.id; g.odds = g.payout > 0 ? g.stake / g.payout : null; delete g.top; return g; });
  };

  /** Claimable positions as [{pc, side 'P' | 'C', bal}] (USDe: a winning token pays 1), from the API's positions(holder,
   *  claimable: true) rows or a wallet file's claim entries ({pc, side, bal}). Like Meridian's Claim card, only a token
   *  on its pick configuration's winning side with a balance counts (a 50/50 pays nothing there). */
  P.claimRows = (list) => (list || []).map((x) => {
    if (x.pickConfig || x.balance != null) {
      const side = x.side === 'COUNTERPARTY' ? 'C' : x.side === 'PREDICTOR' ? 'P' : null; const res = x.pickConfig && x.pickConfig.result;
      const wins = res ? (side === 'P' ? res === 'PREDICTOR_WINS' : res === 'COUNTERPARTY_WINS') : true;
      return { pc: lc(x.pickConfig && x.pickConfig.pickConfigId), side, bal: wins ? P.usd(x.balance) : 0 };
    }
    return { pc: lc(x.pc), side: x.side === 'C' ? 'C' : x.side === 'P' ? 'P' : null, bal: Number(x.bal) || 0 };
  }).filter((c) => c.pc && c.side && c.bal > 1e-9);
  /** The side that collects a decided prediction ('P' its bettor, 'C' its maker), null while open or void. */
  const winnerSide = (n) => (n.decided && !n.nd ? (n.won ? 'P' : n.lost ? 'C' : null) : null);
  /**
   * A wallet's winnings to claim as Meridian's app counts them (its Predict portfolio's Claimable Payout): the balance of
   * every winning position token it still holds. A claim redeems the whole balance, so a decided prediction the wallet won
   * is still to claim exactly while its token is held, and n.toClaim says so on each of them. The API's settled flag is
   * not that: anyone's settlement sets it (0x67b3…: settled, 1,055.18 winning tokens still held, $1,055.18 to claim in the
   * app) and a twin paid by a claim on its token keeps it unset (0x44db…: $0 in the app, $38.87 by the flag).
   * claim: P.claimRows' rows; o.self: the wallet's self-matched predictions (left out of every site figure: their pot,
   * the wallet's on both sides, is set apart from a balance it shares); o.pcs: pick configurations the wallet traded tokens
   * on; o.dropUnknown: a balance on none of the wallet's predictions or trades is set apart (a snapshot leaves out the
   * wallet's pre-launch predictions). Returns {total (the app's figure), payout (the site's: total − self − other),
   * positions (balances in payout), wonP / wonC (predictions to claim as the bettor / the maker), self, selfN, other, otherN}.
   */
  P.applyClaims = function (norms, addr, claim, o = {}) {
    addr = lc(addr);
    const rows = P.claimRows(claim); const left = new Map();
    for (const c of rows) { const k = c.pc + '|' + c.side; left.set(k, (left.get(k) || 0) + c.bal); }
    const own = new Set(); let wonP = 0, wonC = 0;
    for (const n of norms || []) {
      const pc = pcOf(n); if (!pc) continue;
      if (n.predictor === addr) own.add(pc + '|P'); if (n.counterparty === addr) own.add(pc + '|C');
      const s = winnerSide(n); if (!s || (s === 'P' ? n.predictor : n.counterparty) !== addr) continue;
      n.toClaim = (left.get(pc + '|' + s) || 0) > 1e-9;
      if (n.toClaim) { if (s === 'P') wonP++; else wonC++; }
    }
    let self = 0, selfN = 0;
    for (const n of o.self || []) {
      const s = winnerSide(n), pc = pcOf(n); if (!s || !pc) continue;
      const k = pc + '|' + s, b = left.get(k) || 0; if (b <= 1e-9) continue;
      const take = Math.min(b, n.pool); left.set(k, b - take); self += take; selfN++;
    }
    const pcs = new Set(Array.from(o.pcs || []).map(lc));
    let other = 0, otherN = 0, positions = 0;
    for (const [k, b] of left) {
      if (b <= 1e-9) continue;
      if (o.dropUnknown && !own.has(k) && !pcs.has(k.split('|')[0])) { other += b; otherN++; continue; }
      positions++;
    }
    const total = U.sum(rows, (c) => c.bal);
    return { total, payout: Math.max(0, total - self - other), positions, wonP, wonC, self, selfN, other, otherN };
  };

  /** Won / lost and the win rate (percent) as Meridian's app counts them: its Predict portfolio's Positions Won / Lost
   *  are the sums of the exchange's statsHistory predictionsWon / predictionsLost. A prediction leaves pending there at its
   *  verdict, claimed or not, and counts for the wallet as long as it still held tokens of it: one it had sold (or matched
   *  in full with the other side's tokens) is neither won nor lost, and a sale takes from the oldest of its bets on the
   *  same picks first (kept, P.ledger). A void (NON_DECISIVE) is neither. Checked 2026-12-24 on 306 wallets, the three
   *  market makers among them: the same as the exchange's counts on 301, where the API's settled flag alone, which they
   *  followed until at least 2026-10-25, gives 28. asMaker: from the maker's side; byPrediction: the wallet's ledger's,
   *  if it traded position tokens. */
  P.appRecord = function (norms, asMaker, byPrediction) {
    let won = 0, lost = 0;
    for (const n of norms || []) { if (!n.decided || n.nd || soldBefore(byPrediction, n)) continue; if (asMaker ? n.lost : n.won) won++; else lost++; }
    return { won, lost, winRate: won + lost ? (won / (won + lost)) * 100 : null };
  };
  const soldBefore = (byPrediction, n) => { const bp = byPrediction && byPrediction[n.id]; return !!bp && !bp.kept; };
  /** A row's record for display (a P.aggregate bettor or maker row, its totals, or a page's): the app's counts (appWon /
   *  appLost / appWinRate) with app true, or from a snapshot built before the rows kept them, the row's own verdict count
   *  (won / lost / winRate: every decided prediction, claimed or not) with app false. appV says that they follow
   *  P.appRecord: builders until 24 December 2026 counted claimed predictions only, by then the exchange's figure for 460
   *  of 833 bettors, while the verdict count was for 738, so theirs are not shown either. */
  P.APP_V = 2;
  P.rowRecord = (r) => (r && r.appWon != null && r.appV === P.APP_V ? { won: r.appWon, lost: r.appLost || 0, winRate: r.appWinRate, app: true } : { won: (r && r.won) || 0, lost: (r && r.lost) || 0, winRate: r && r.winRate != null ? r.winRate : null, app: false });
  /** ROI in percent on one base, for the snapshot's rows (P.aggregate) and a wallet page (P.bettorFigures): the PnL (secondary market included) over the stakes that have met their result, i.e. decided predictions' stakes plus the sold share of open ones (a sale books its result before the verdict, so its stake belongs in the base). A bettor's stakes are its own money (P.ownStake). Null with neither, and where they come to less than half a cent: a wallet whose bets were all paid by a sponsor has a PnL, no return on a stake. */
  P.roiOf = (pnl, decidedStake, soldOpenStake, anyDecided) => { const base = decidedStake + (soldOpenStake || 0); return (anyDecided || soldOpenStake > 1e-9) && base >= 0.005 ? (pnl / base) * 100 : null; };
  /**
   * A wallet's headline figures from its own loaded predictions (all of them: the page uses the snapshot aggregate when
   * they are not) and its history: exchange stats when live (P.account), else rebuilt from claims (P.historyFromPredictions).
   * Checked against the exchange: its history books PnL and won / lost at the verdict (claimed or not) and already follows
   * secondary-market trades. So live the PnL is the exchange's as it stands; the claim-based fallback adds the decided-
   * but-unclaimed results and the ledger's adjustment. A won prediction whose tokens were sold is not this wallet's to
   * claim.
   * The record is the app's (won / lost: its Positions Won / Lost, P.appRecord): live the exchange's own counts, else
   * counted from the loaded predictions. vWon / vLost are the site's count, every decided prediction at its verdict, sold
   * before it or not.
   * ROI is this PnL as the snapshot's rows count it (P.roiOf; soldOpen: the sold share of open stakes in its base). Avg
   * odds and legs come from the wallet's own row for its role: a maker's are its bettors' odds, as on the Market makers page.
   * Open counts the loaded predictions when they are all loaded; otherwise (truncated) the exchange's pending count (a
   * history rebuilt from claims: less the unclaimed ones), less its self-matched ones still pending (selfPending: the site
   * leaves a self-match out). openPos
   * counts them as Meridian's Open Positions do (one per pick configuration and side, P.posKey, with tokens still held:
   * six bets on one pick are one position, a position sold out is none), null when not all are loaded.
   * claim (P.applyClaims, when the wallet's token balances are known): the winnings to claim are its balances, in place
   * of the decided predictions the API has not flagged settled.
   */
  P.bettorFigures = function ({ mine, hist, isMaker, live, ledger, truncated, selfPending, claim }) {
    const totals = hist.reduce((a, x) => { a.won += x.won; a.lost += x.lost; a.pending += x.pending; a.nd += x.nonDecisive; a.pnl += x.pnl; return a; }, { won: 0, lost: 0, pending: 0, nd: 0, pnl: 0 });
    const heldOf = (n) => { const bp = ledger && ledger.byPrediction[n.id]; return bp ? bp.held : 1; };
    const riskShare = (n) => { const bp = ledger && ledger.byPrediction[n.id]; return bp ? riskOf(bp) : 1; };   // what a balance holds (openPos)
    // the wallet's own row: mine is one role of one wallet, so a maker's row is makers[0] (bettors[0] of the predictions a
    // maker took is its most profitable counterparty, whose ROI and odds the page used to show)
    const sm = P.bettorSummary(mine); const s = (isMaker ? (sm.makers || [])[0] : sm.stats) || {};
    const unclaimed = mine.filter((n) => n.unclaimed);
    // the site's count at the verdict: of the loaded predictions, or where they are not all loaded the history's counts
    // plus what those leave out (live, predictions it had sold before; rebuilt from claims, the unclaimed ones)
    const bp = ledger && ledger.byPrediction, leftOut = live ? mine.filter((n) => soldBefore(bp, n)) : unclaimed;
    const atVerdict = (won) => (truncated ? totals[won ? 'won' : 'lost'] : 0) + (truncated ? leftOut : mine).filter((n) => n.decided && !n.nd && !!(isMaker ? n.lost : n.won) === won).length;
    const uWon = unclaimed.filter((n) => (isMaker ? n.lost : n.won));
    const uPnl = U.sum(unclaimed, (n) => (isMaker ? P.makerPnl(n) : n.pnl));
    const pnl = live ? totals.pnl : totals.pnl + uPnl + (ledger ? ledger.adj : 0);
    // the snapshot rows' ROI (P.roiOf): this PnL over decided stakes and the sold share of open ones
    const stakeOf = (n) => (isMaker ? n.cp : P.ownStake(n));
    const decided = mine.filter((n) => n.decided);
    const soldOpen = U.sum(mine.filter((n) => !n.decided), (n) => stakeOf(n) * (1 - heldOf(n)));
    // with the balances: this role's won predictions still held, or where none is (tokens bought, a truncated file) the
    // positions, so a payout to claim always comes with a count (the account page shows the line on it)
    const cWon = claim ? (isMaker ? claim.wonC : claim.wonP) || (claim.payout > 0.005 ? claim.positions : 0) : 0;
    // offline the history is rebuilt from the claims a file records: the app's record comes from the predictions themselves
    const app = live ? { won: totals.won, lost: totals.lost } : P.appRecord(mine, isMaker, bp);
    return {
      pnl,
      won: app.won, lost: app.lost,
      vWon: atVerdict(true), vLost: atVerdict(false), nd: totals.nd,
      open: truncated ? Math.max(0, totals.pending - (live ? 0 : unclaimed.length) - (selfPending || 0)) : mine.filter((n) => !n.decided).length,
      openPos: truncated ? null : new Set(mine.filter((n) => !n.decided && riskShare(n) > 1e-6).map((n) => P.posKey(n, isMaker ? 'C' : 'P'))).size,
      unclaimedWon: claim ? cWon : uWon.filter((n) => heldOf(n) > 1e-6).length, unclaimedPayout: claim ? claim.payout : U.sum(uWon, (n) => n.pool * heldOf(n)), claim: claim || null,
      roi: P.roiOf(pnl, U.sum(decided, stakeOf), soldOpen, decided.length > 0), soldOpen, avgOdds: s.avgOdds, avgLegs: s.avgLegs,
      sponsored: isMaker ? 0 : U.sum(mine, (n) => (n.sponsored || 0) * (n.decided ? 1 : 1 - heldOf(n))),   // as the snapshot rows' sponsored
    };
  };

  /** A condition's settlement time on Meridian (unix seconds from the API) in ms. */
  P.legTime = (x) => { const v = Number(x); return Number.isFinite(v) && v > 0 ? (v < 1e12 ? v * 1000 : v) : typeof x === 'string' ? P.ms(x) : null; };
  /** When a prediction was settled on Meridian, from its legs' own settlement times (the API keeps none for the
   *  prediction): a win when its last leg settled, a loss when the first leg settled against the bettor (a combo lost on
   *  its first leg is decided while a later leg, months out, is open). Null when the legs carry no times (records from
   *  before they were kept). Never before the bet or after the claim. */
  P.legVerdictAt = (n) => {
    const legs = n.picks || []; if (!n.decided || !legs.length) return null;
    let at = null;
    if (n.won) { if (legs.every((k) => k.settledAt)) at = Math.max(...legs.map((k) => k.settledAt)); }
    else { const against = legs.filter((k) => k.settled && k.settledAt && (k.nonDecisive || k.resolvedToYes === !k.yes)); if (against.length) at = Math.min(...against.map((k) => k.settledAt)); }
    return at == null ? null : Math.min(Math.max(U.num(n.t), at), n.settledAt || Infinity);
  };
  /** When a prediction was settled (decided): Meridian's own leg settlement times (P.legVerdictAt), else the snapshot's
   *  time (n.decidedAt, 'da'), else an estimate: a win from its last question's end, a loss from the first leg settled
   *  against the bettor, else its last question's end; never before the bet, after its claim, or after now. */
  P.decidedAt = (n) => {
    const exact = P.legVerdictAt(n) || n.decidedAt; if (exact) return exact;
    const legs = n.picks || [];
    const against = n.won ? [] : legs.filter((k) => k.settled && (k.nonDecisive || k.resolvedToYes === !k.yes) && U.num(k.endTime));
    const at = against.length ? Math.min(...against.map((k) => U.num(k.endTime))) : Math.max(0, ...legs.map((k) => U.num(k.endTime) || 0));
    return Math.min(Math.max(U.num(n.t), at), n.settledAt || Infinity, U.now());
  };
  /** When the source markets resolved a decided prediction ({t, exact}), from each leg's resolution on its source
   *  market (k.verdictAt: the snapshot's per-leg vt, from Polymarket's UMA resolution): a win when its last leg
   *  resolved, a loss (or void) when the first leg against the bettor did. A leg without that time counts at its
   *  Meridian settlement, and a prediction with neither at P.decidedAt; exact only when every leg used had its source
   *  time. Never before the bet or after Meridian settled it (P.decidedAt). Null while undecided. */
  P.sourceVerdictAt = (n) => {
    if (!n || !n.decided) return null;
    const dec = P.decidedAt(n);
    const legs = n.picks || []; const timeOf = (k) => k.verdictAt || k.settledAt || null;
    const use = n.won ? legs : legs.filter((k) => k.settled && (k.nonDecisive || k.resolvedToYes === !k.yes));
    let t = null, exact = false;
    if (use.length && (n.won ? use.every(timeOf) : use.some(timeOf))) {
      const ts = use.map(timeOf).filter(Boolean);
      t = n.won ? Math.max(...ts) : Math.min(...ts);
      exact = use.every((k) => k.verdictAt);
    }
    if (t == null) return { t: dec, exact: false };
    return { t: Math.min(Math.max(U.num(n.t), t), dec), exact };
  };

  /**
   * One wallet's secondary-market ledger over the pick configurations it traded. Position tokens belong to a pick
   * configuration and a side (every prediction on the same picks shares them); one token pays 1 USDe if its side wins,
   * nothing if it loses, its share of the side's collateral if the question is void. Per pick configuration and side the
   * wallet's tokens carry an average cost (its own predictions add the pool at its collateral, purchases add what was
   * paid), and:
   *   - a sale books its proceeds minus the average cost of the tokens sold, at the sale;
   *   - holding both sides books the matched amount (it pays for sure) minus its cost, at the moment both are held;
   *   - what is still held settles at the verdict (tokens × value − cost).
   * Checked against the exchange's own account PnL on 2026-09-22 for every wallet that ever traded (79 sellers, both
   * large buyers): per-prediction results replaced by this ledger reproduce it to the cent, open positions included.
   * trades: compact trades {t, seller, buyer, tokens, paid, pc, side 'P' | 'C', vP, vC (value per token once decided,
   * null while open), dAt (decision time), sa (claim time)}.
   * Returns {events: [{t, pc, kind 'sale' | 'set' | 'verdict', pnl, tokens, cash, cost, claimAt}], pnl (realized, verdict
   * basis), replaced (the per-prediction results of the wallet's own decided predictions on those pick configurations),
   * adj = pnl − replaced, byPrediction: {id: {pnl, held (the share of its side's tokens not sold; a matched set still
   * holds them), kept (some of its own tokens are left when what was sold or matched comes out of the oldest of the
   * wallet's bets on those picks first: the exchange's won / lost and pending count only these, P.appRecord), decided,
   * hedged (part of them matched with the other side)}}, open: {pc: {tokens, cost}}, trades (the wallet's, newest first)}.
   * A verdict event also carries side (the side whose tokens it settles), heldP / heldC (tokens held at the verdict) and
   * vt / vtExact (when the source markets resolved: P.sourceVerdictAt of an own prediction, else the trades' vt, else the
   * Meridian decision). Its claimAt, for tokens that pay: the wallet's own redemption (rd: {'<pc>|<P|C>': ms}, the
   * snapshot's record of its burns, P.redemptionTimes), else its earliest own claim on that side (that claim redeemed the
   * whole balance; none while it still holds the tokens, n.toClaim: a settlement can be anyone's), else null (not redeemed)
   * when rd is given; without rd (an older snapshot) the latest claim on the pick
   * configuration by anyone (sa). Worthless tokens have nothing to redeem: the latest own claim or sa, as a lost
   * prediction is booked when the winner claims.
   */
  P.ledger = function (norms, trades, addr, rd) {
    addr = String(addr || '').toLowerCase();
    const EPS = 1e-9; const pcs = {};
    const at = (pc) => pcs[pc] || (pcs[pc] = { pc, ev: [], own: [], vP: null, vC: null, dAt: null, sa: null, q: null, vt: null, vtExact: false });
    const mine = (trades || []).filter((t) => t.pc && (t.seller === addr || t.buyer === addr));
    for (const t of mine) {
      const b = at(t.pc);
      b.ev.push({ t: t.t, kind: t.seller === addr ? 'sell' : 'buy', side: t.side, q: t.tokens, cash: t.paid, trade: t });
      if (t.vP != null) { b.vP = t.vP; b.vC = t.vC; }
      if (t.dAt) b.dAt = t.dAt; if (t.sa) b.sa = t.sa; if (!b.q) b.q = t.q || null;
      if (t.vt && !b.vtExact) { b.vt = t.vt; b.vtExact = true; }   // a trade carries vt only when the source times are known
    }
    for (const n of norms || []) {
      if (!n.pc || !pcs[n.pc]) continue;
      const b = pcs[n.pc]; const asP = n.predictor === addr, asC = n.counterparty === addr; if (!asP && !asC) continue;
      b.own.push(n);
      if (asP) b.ev.push({ t: n.t, kind: 'own', side: 'P', q: n.pool, cash: P.ownStake(n), n });   // what its tokens cost it: its own money
      if (asC) b.ev.push({ t: n.t, kind: 'own', side: 'C', q: n.pool, cash: n.cp, n });
      if (n.decided && b.vP == null) { b.vP = n.nd ? n.stake / n.pool : n.won ? 1 : 0; b.vC = n.nd ? n.cp / n.pool : n.won ? 0 : 1; }
      if (n.decided && !b.dAt) b.dAt = P.decidedAt(n);
      if (n.decided && !b.vtExact) { const v = P.sourceVerdictAt(n); if (v && (v.exact || !b.vt)) { b.vt = v.t; b.vtExact = v.exact; } }
    }
    const events = [], byPrediction = {}, open = {}; let pnl = 0, replaced = 0;
    for (const b of Object.values(pcs)) {
      b.ev.sort((x, y) => (x.t - y.t) || ((x.kind === 'own' ? 0 : 1) - (y.kind === 'own' ? 0 : 1)));
      // short: tokens sold before the acquisition that supplied them shows up. The trade and prediction clocks differ by
      // seconds, and some wallets sell a bet's tokens the moment it is placed, so a sale can precede its own prediction;
      // its cost is charged when the tokens arrive (or at the verdict at their value, if they never do)
      const hold = { P: { q: 0, c: 0, shorts: [] }, C: { q: 0, c: 0, shorts: [] } }; let pcPnl = 0, setQ = 0;
      const book = (e) => { events.push(Object.assign({ pc: b.pc, q: b.q }, e)); pnl += e.pnl; pcPnl += e.pnl; return events[events.length - 1]; };
      for (const e of b.ev) {
        const hs = hold[e.side];
        if (e.kind === 'sell') {
          const take = Math.min(e.q, hs.q); const basis = hs.q > EPS ? hs.c * (take / hs.q) : 0;
          hs.q -= take; hs.c -= basis; if (hs.q < EPS) { hs.q = 0; hs.c = 0; }
          const sale = book({ t: e.t, kind: 'sale', side: e.side, tokens: e.q, cash: e.cash, cost: basis, pnl: e.cash - basis, trade: e.trade });
          if (e.q - take > EPS) hs.shorts.push({ sale, q: e.q - take });
          continue;
        }
        let q = e.q, cash = e.cash;
        while (hs.shorts.length && q > EPS) {   // these tokens were already sold: their cost completes that sale
          const s = hs.shorts[0]; const cover = Math.min(s.q, q); const basis = cash * (cover / q);
          s.sale.cost += basis; s.sale.pnl -= basis; pnl -= basis; pcPnl -= basis;
          s.q -= cover; q -= cover; cash -= basis; if (s.q < EPS) hs.shorts.shift();
        }
        hs.q += q; hs.c += cash;
        const m = Math.min(hold.P.q, hold.C.q);
        if (m > EPS) {   // both sides held: m tokens pay m whatever happens
          const cP = hold.P.c * (m / hold.P.q), cC = hold.C.c * (m / hold.C.q);
          setQ += m; hold.P.q -= m; hold.P.c -= cP; hold.C.q -= m; hold.C.c -= cC;
          book({ t: e.t, kind: 'set', tokens: m, cash: m, cost: cP + cC, pnl: m - cP - cC });
        }
      }
      // tokens still short at the end came from outside the ledger (a transfer): they are owed at their value
      const short = (hs) => U.sum(hs.shorts, (s) => s.q);
      const heldP = hold.P.q - short(hold.P), heldC = hold.C.q - short(hold.C), heldCost = hold.P.c + hold.C.c;
      if (b.vP != null) {
        const value = heldP * b.vP + heldC * b.vC;
        const side = heldP > EPS && (heldC <= EPS || heldP * b.vP >= heldC * b.vC) ? 'P' : 'C';
        const claimed = b.own.filter((n) => n.settled && n.settledAt);
        const ownSide = claimed.filter((n) => (side === 'P' ? n.predictor : n.counterparty) === addr).map((n) => n.settledAt);
        const burn = rd ? rd[b.pc + '|' + side] : undefined;
        const stillHeld = b.own.some((n) => n.toClaim && (side === 'P' ? n.won && n.predictor === addr : n.lost && n.counterparty === addr));
        const claimAt = value > EPS
          ? (burn || (stillHeld ? null : ownSide.length ? Math.min(...ownSide) : rd ? null : (claimed.length ? Math.max(...claimed.map((n) => n.settledAt)) : b.sa || null)))   // winnings: cash only once this wallet redeems
          : (claimed.length ? Math.max(...claimed.map((n) => n.settledAt)) : b.sa || null);   // worthless: booked when the winners claim
        const dAt = b.dAt || U.now();
        if (Math.abs(heldP) > EPS || Math.abs(heldC) > EPS || Math.abs(heldCost) > EPS) book({ t: dAt, kind: 'verdict', side, heldP, heldC, tokens: heldP + heldC, cash: value, cost: heldCost, pnl: value - heldCost, claimAt, vt: b.vt ? Math.min(b.vt, dAt) : dAt, vtExact: !!b.vt && b.vtExact });
      } else open[b.pc] = { tokens: heldP + heldC, cost: heldCost };
      // the per-prediction results this replaces, and each own prediction's share of the pick configuration's result
      const ownPoolP = U.sum(b.own.filter((n) => n.predictor === addr), (n) => n.pool), ownPoolC = U.sum(b.own.filter((n) => n.counterparty === addr), (n) => n.pool);
      const ownPool = ownPoolP + ownPoolC, gone = { P: Math.max(0, ownPoolP - heldP), C: Math.max(0, ownPoolC - heldC) };
      for (const n of b.own.slice().sort((x, y) => x.t - y.t)) {
        if (n.decided) replaced += (n.predictor === addr ? n.pnl : 0) + (n.counterparty === addr ? P.makerPnl(n) : 0);
        const side = n.predictor === addr ? 'P' : 'C'; const sidePool = side === 'P' ? ownPoolP : ownPoolC;
        // under a thousandth of a token left is rounding (the files keep stake and collateral to 4 decimals), not a holding
        const heldTok = (side === 'P' ? heldP : heldC) + setQ;   // a matched set still holds its tokens (it pays the same whatever the verdict): only a sale lowers held
        const share = (tok) => (sidePool > 0 && tok >= 1e-3 ? Math.max(0, Math.min(1, tok / sidePool)) : 0);
        const out = Math.min(gone[side], n.pool); gone[side] -= out;
        // held: the share not sold (labels, claimability); atRisk: the share the verdict itself settles, a matched set's
        // result already booked at the set (the tax center's settled-bets export multiplies the result by it)
        byPrediction[n.id] = { pnl: ownPool > 0 ? pcPnl * (n.pool / ownPool) : 0, held: share(heldTok), atRisk: share(side === 'P' ? heldP : heldC), kept: n.pool - out >= 1e-3, decided: b.vP != null, hedged: setQ > EPS };
      }
    }
    events.sort((a, b) => a.t - b.t);
    return { events, pnl, replaced, adj: pnl - replaced, byPrediction, open, trades: mine.slice().sort((a, b) => b.t - a.t) };
  };
  /** A wallet's results as the site counts them, each at its date: its decided predictions at the verdict, what its token
   *  trades made of the ones it traded (P.ledger) at theirs: [{t (ms), pnl}]. Together they are its PnL on the site. */
  P.datedResults = function (list, trades, addr) {
    const L = P.ledger(list, trades, addr), out = L.events.map((e) => ({ t: e.t, pnl: e.pnl }));
    for (const n of list) if (n.decided && !P.selfMatch(n) && !L.byPrediction[n.id]) out.push({ t: P.decidedAt(n), pnl: (n.predictor === addr ? n.pnl : 0) + (n.counterparty === addr ? P.makerPnl(n) : 0) });
    return out;
  };

  /**
   * A wallet's positions on the pick configurations it traded, from its ledger L (P.ledger) on one side (P: its bets as
   * the bettor, C: as the market maker): its bets there and the tokens of that side it bought and sold, split where a
   * sale leaves it holding nothing, so a bet placed after that starts a new position. Returns [{pc, side, bets (norms),
   * sales (L's sale events), buys (trades), t0, t1 (its first event and its last sale, or its first event), stake (its
   * bets' stake or collateral), in (that plus what it paid for tokens), sponsored (what a sponsor paid of those stakes: not
   * its own money, so not in the cost its pnl counts), pnl (its sales and matched sets at the ledger's
   * average cost, and on the last position the verdict on what it still held), held (share of its tokens still held at
   * its end), out (a sale left it holding nothing), decided}]. A sale out of tokens the wallet did not have yet (the
   * trade clock running seconds ahead of its own bet) does not split.
   */
  P.positions = function (norms, L, addr, side = 'P') {
    addr = String(addr || '').toLowerCase();
    const EPS = 1e-6, out = [];
    const pcs = new Set((L && L.trades || []).filter((t) => t.pc && t.side === side).map((t) => t.pc));
    for (const pc of pcs) {
      const bets = (norms || []).filter((n) => n.pc === pc && (side === 'P' ? n.predictor : n.counterparty) === addr && !P.selfMatch(n) && !P.excluded(n));
      const items = bets.map((n) => ({ t: n.t, k: 0, q: n.pool, cash: side === 'P' ? n.stake : n.cp, n }))
        .concat(L.trades.filter((t) => t.pc === pc && t.side === side && t.buyer === addr && t.seller !== addr).map((t) => ({ t: t.t, k: 1, q: t.tokens, cash: t.paid, buy: t })))
        .concat(L.events.filter((e) => e.kind === 'sale' && e.pc === pc && e.side === side).map((e) => ({ t: e.t, k: 2, q: e.tokens, sale: e })))
        .sort((x, y) => x.t - y.t || x.k - y.k);
      const sets = L.events.filter((e) => e.kind === 'set' && e.pc === pc);
      const verdict = L.events.find((e) => e.kind === 'verdict' && e.pc === pc) || null;
      let cur = null, hold = 0;
      const start = (t) => { cur = { pc, side, bets: [], sales: [], buys: [], t0: t, t1: t, stake: 0, in: 0, sponsored: 0, got: 0, pnl: 0, held: 0, out: false, decided: !!verdict }; out.push(cur); };
      for (const it of items) {
        if (!cur || (cur.out && it.k !== 2)) start(it.t);
        if (it.k === 2) { hold -= it.q; cur.sales.push(it.sale); cur.pnl += it.sale.pnl; cur.t1 = it.t; if (Math.abs(hold) <= EPS && cur.got > EPS) { hold = 0; cur.out = true; } continue; }
        hold += it.q; cur.got += it.q; cur.in += it.cash;
        if (it.n) { cur.bets.push(it.n); cur.stake += it.cash; if (side === 'P') cur.sponsored += it.n.sponsored || 0; } else cur.buys.push(it.buy);
        if (!cur.sales.length) cur.t1 = it.t;
      }
      const list = out.filter((p) => p.pc === pc);
      for (const e of sets) { const p = list.filter((x) => x.t0 <= e.t).pop() || list[0]; if (p) p.pnl += e.pnl; }
      const last = list[list.length - 1];
      if (last && verdict) last.pnl += verdict.pnl;
      if (last && !last.out) last.held = last.got > EPS ? Math.max(0, Math.min(1, hold / last.got)) : 0;
      for (const p of list) delete p.got;
    }
    return out;
  };

  /** Where an undecided prediction stands as Meridian's app shows it: its status comes from the legs Meridian has settled
   *  only ('lost' once one went against the bettor, 50/50 included; 'won' once every leg settled its way), else it is
   *  Open (a "Live" slip) whatever the source markets say. */
  P.appPending = (n) => {
    if (!n || n.decided || !n.picks.length) return null;
    const onMeridian = (k) => k.settled && (k.nonDecisive || k.resolvedToYes === true || k.resolvedToYes === false);
    if (n.picks.some((k) => onMeridian(k) && (k.nonDecisive || k.resolvedToYes !== !!k.yes))) return 'lost';
    if (n.partial || n.firstLegOnly || n.picks.length < n.legs) return null;
    return n.picks.every((k) => onMeridian(k) && !k.nonDecisive && k.resolvedToYes === !!k.yes) ? 'won' : null;
  };
  /** A prediction a wallet made against itself. */
  P.selfMatch = (n) => !!n.predictor && n.predictor === n.counterparty;
  /** Wallets the site leaves out of everything it shows (U.EXCLUDED), with every bet they are on (either side). */
  P.EXCLUDED = U.EXCLUDED;
  P.excluded = (n) => !!n && (P.EXCLUDED.has(n.predictor) || P.EXCLUDED.has(n.counterparty));
  /** A loaded snapshot without the left-out wallets: their row among the bettors and the makers, their bets in the tape
   *  and the big wins (a snapshot built before a wallet was left out still has them). */
  P.dropExcluded = function (snap) {
    const a = snap && snap.agg, out = (x) => P.EXCLUDED.has(x);
    if (!a) return snap;
    if (Array.isArray(a.bettors)) a.bettors = a.bettors.filter((r) => !out(r.address));
    if (Array.isArray(a.makers)) a.makers = a.makers.filter((r) => !out(r.address));
    if (Array.isArray(a.tape)) a.tape = a.tape.filter((t) => !out(t.predictor) && !out(t.counterparty));
    if (Array.isArray(a.bigBets)) a.bigBets = a.bigBets.filter((t) => !out(t.predictor) && !out(t.counterparty));
    if (Array.isArray(a.bigWins)) a.bigWins = a.bigWins.filter((w) => !out(w.p) && !out(w.c));
    // Meridian's own lists (the builder leaves them out of these already)
    if (Array.isArray(snap.competitions)) for (const c of snap.competitions) if (Array.isArray(c.standings)) c.standings = c.standings.filter((s) => !out(s.a));
    return snap;
  };
  /** A claim redeems the wallet's whole balance of a position token (one pick configuration and side: tokP / tokC are
   *  shared by every prediction on the same picks), but the API flags only the prediction the claim went through as
   *  settled; the wallet's other decided predictions on that token were paid by the same claim (checked on-chain:
   *  2026-10-01, bettors' 251 such wins, $32.7K; 2026-10-02, the makers' 726 on 305 tokens; every token at 0). They are
   *  marked claimed at that claim's time; viaToken says the API still calls them unsettled. Returns how many were marked. */
  P.markTokenClaims = function (norms) {
    const key = (n) => (n.won ? n.predictor + '|' + n.tokP : n.counterparty + '|' + n.tokC);   // the winner's wallet and token
    const at = new Map();
    // the earliest claim: it redeemed the whole balance (every prediction on the token shares one verdict, so all were
    // placed before it); a later claim on the same token redeemed nothing
    // (with its transaction, which is then the claim of every prediction it paid)
    for (const n of norms) if (n.settled && n.settledAt && !n.nd && (n.won ? n.tokP : n.tokC)) { const k2 = key(n); const c = at.get(k2); if (!c || n.settledAt < c.t) at.set(k2, { t: n.settledAt, stx: n.stx || null }); }
    let k = 0;
    for (const n of norms) { if (!n.unclaimed || n.nd || !(n.won ? n.tokP : n.tokC)) continue; const c = at.get(key(n)); if (c && c.t >= n.t) { n.settled = true; n.unclaimed = false; n.settledAt = c.t; n.viaToken = true; if (!n.stx && c.stx) n.stx = c.stx; k++; } }
    return k;
  };
  /** When each win's money arrived. Anyone's transaction settles a prediction, often the claim itself, but a win can be
   *  settled by one and collected by another, seconds or days later (24 Dec 2026: 107 of 285 wins, 5 of them over a day). A
   *  claim burns the winner's whole balance of a position token, and the protocol's contract (P.ESCROW) pays it in one
   *  transfer: the pots of all of its predictions on that token together. rows: those payouts, [[ms, to, USDe, tx], …];
   *  o.from: the time they are complete back to (a win settled before it is not looked up); o.traded(wallet, pc): it traded
   *  those tokens, so its balance is not its pots (P.ledger dates them by its burns). Sets n.paid {t, tx} on each win found:
   *  the payout of its pots in the transaction that settled one of them, else the first of that amount since that no other
   *  win took. A win whose tokens are still held (n.toClaim) is not collected. Returns {wins (looked up, one per wallet and
   *  token), same (paid by the settling transaction), later, none}. */
  P.matchPayouts = function (norms, rows, o = {}) {
    const to = new Map(), by = new Map(), used = new Set();
    for (const r of rows || []) { if (!to.has(r[1])) to.set(r[1], []); to.get(r[1]).push(r); }
    for (const l of to.values()) l.sort((a, b) => a[0] - b[0]);
    for (const n of norms || []) {
      const s = winnerSide(n), pc = pcOf(n); if (!s || !pc || n.toClaim || P.selfMatch(n)) continue;
      const w = s === 'P' ? n.predictor : n.counterparty, k = w + '|' + pc + '|' + s; if (o.traded && o.traded(w, pc)) continue;
      if (!by.has(k)) by.set(k, { w, list: [], usd: 0, at: Infinity });
      const g = by.get(k); g.list.push(n); g.usd += n.pool; g.at = Math.min(g.at, n.settled && n.settledAt ? n.settledAt : P.decidedAt(n));
    }
    // (the files keep amounts to 4 decimals)
    const take = (g, ok) => {
      const r = (to.get(g.w) || []).find((x) => !used.has(x) && Math.abs(x[2] - g.usd) <= 2e-4 * g.list.length + 1e-6 && ok(x)); if (!r) return false;
      used.add(r); for (const n of g.list) n.paid = { t: r[0], tx: r[3] || null }; return true;
    };
    const wins = Array.from(by.values()).filter((g) => g.at >= (o.from || 0)).sort((a, b) => a.at - b.at);
    const rest = wins.filter((g) => !take(g, (x) => g.list.some((n) => n.stx && lc(n.stx) === lc(x[3]))));
    const none = rest.filter((g) => !take(g, (x) => x[0] >= g.at - 60000)).length;
    return { wins: wins.length, same: wins.length - rest.length, later: rest.length - none, none };
  };
  /** Aggregate normalised predictions (self-matches left out). Returns plain JSON. trades: the secondary market (see P.ledger), optional.
   *  tape (the newest tapeSize), bigBets (the newest bigBetsSize stakes of P.BIG_BET or more) and bigWins (every win whose
   *  net PnL is above P.BIG_WIN, latest verdict first) are slim records with every leg's question id, so a page can show
   *  and open each one.
   *  claims (optional): wallet → its claimable positions (the API's positions(holder, claimable: true) rows or P.claimRows'
   *  entries), read for every wallet at once, so a wallet missing has none. With them a decided prediction is unclaimed
   *  while its winner still holds the winning tokens (n.toClaim, kept in the records as tc), as Meridian's app counts a
   *  payout to claim, and a row's unclaimedPayout is its balances; without them, the API's settled flag as before.
   *  A row's openPos: its open positions as Meridian counts them (P.posKey, tokens still held). */
  P.aggregate = function (norms, { tapeSize = 25, bigBetsSize = 25, trades = null, bigWins = true, records = true, claims = null } = {}) {
    // a self-match (one wallet on both sides: a test at launch, $0.50 against itself) moves no money and is no market
    // making; counted in its figures it made its wallet a "market maker" with one prediction
    const selfMatched = norms.filter(P.selfMatch).length;
    if (selfMatched) norms = norms.filter((n) => !P.selfMatch(n));
    // (and a bet only a private wallet took, or a token sale to one, is worth no more than a self-match; its record says so)
    const takers = P.publicTakers(norms), aside = takers.size ? norms.filter((n) => !takers.has(n.counterparty)) : [], privateBets = aside.length;
    for (const n of aside) n.privateTaker = true;
    if (privateBets) norms = norms.filter((n) => takers.has(n.counterparty));
    if (takers.size && trades) trades = P.openTrades(trades, takers);
    // a maker's totals (predictions, collateral, record, result) count every bet it took, as the exchange does
    const rest = norms.filter((n) => P.excluded(n) && !P.EXCLUDED.has(n.counterparty));
    norms = norms.filter((n) => !P.excluded(n));   // left-out wallets (P.EXCLUDED): none of their bets is among the predictions listed
    // claimable balances by wallet, pick configuration and side; every decided prediction learns whether its winner still
    // holds the winning tokens (one balance pays all of the wallet's predictions on that token)
    let claimBal = null;
    if (claims) {
      claimBal = new Map();
      const each = claims instanceof Map ? Array.from(claims.entries()) : Object.entries(claims);
      for (const [a, list] of each) for (const c of P.claimRows(list)) { const k = lc(a) + '|' + c.pc + '|' + c.side; claimBal.set(k, (claimBal.get(k) || 0) + c.bal); }
      for (const n of norms.concat(rest)) { const s = winnerSide(n), pc = pcOf(n); if (s && pc) n.toClaim = (claimBal.get((s === 'P' ? n.predictor : n.counterparty) + '|' + pc + '|' + s) || 0) > 1e-9; }
    }
    // still to claim: the winner's tokens where they are known, else the API's flag (a void, a record without its pick configuration)
    const toClaim = (n) => (n.toClaim != null ? n.toClaim : !n.settled);
    const bettors = {}, makers = {}, cats = {}, combos = {}, daily = {}, weeks = {};
    const acc = (m, k, init) => m[k] || (m[k] = init());
    // decided = verdict in (claimed or not); settled = claimed; unclaimed = decided, not claimed (unclaimedWon / unclaimedPayout: money this side can collect)
    // (r*: the record against the odds, see finish; decided predictions with odds, not void)
    // (won / lost / winRate: the site's count, every decided prediction at its verdict, sold before it or not; appWon /
    // appLost / appWinRate: Meridian's app's, P.appRecord, without those it had sold, soldWon / soldLost: the pages show
    // these, a snapshot from before them the site's)
    const side = () => ({ n: 0, wagered: 0, open: 0, openWagered: 0, decided: 0, settled: 0, unclaimed: 0, unclaimedWon: 0, unclaimedPayout: 0, won: 0, lost: 0, soldWon: 0, soldLost: 0, pnl: 0, combos: 0, legs: 0, legsN: 0, oddsSum: 0, oddsN: 0, vigSum: 0, vigN: 0, biggestWin: 0, biggestStake: 0, first: null, last: null, cats: {}, catW: {}, rBets: [], paid: 0, heldPnl: 0, heldStake: 0 });
    // a side's totals (paid: what sponsors paid of a bettor's decided stakes, neither its cost nor its loss; heldPnl on
    // heldStake: what somebody would have made who placed a bettor's decided bets at the full stake and held them to the
    // verdict, without its sponsor's money and its token sales)
    const tally = (s, n, asMaker) => {
      s.n++; s.wagered += asMaker ? n.cp : n.stake;
      if (n.decided) { s.decided++; if (!toClaim(n)) s.settled++; else { s.unclaimed++; const w = asMaker ? n.lost : n.won; if (w) { s.unclaimedWon++; s.unclaimedPayout += n.pool; if (claimBal) (s.claimKeys || (s.claimKeys = new Set())).add(pcOf(n) + '|' + (asMaker ? 'C' : 'P')); } } if (n.nd) s.nd = (s.nd || 0) + 1; else { const w = asMaker ? n.lost : n.won; if (w) s.won++; else s.lost++; } s.pnl += asMaker ? P.makerPnl(n) : n.pnl; if (!asMaker) { s.paid += n.sponsored || 0; if (!n.nd) { s.heldPnl += heldPnl(n); s.heldStake += n.stake; } } }
      else { s.open++; s.openWagered += asMaker ? n.cp : n.stake; (s.openNs || (s.openNs = [])).push(n); }
    };
    const bump = (s, n, asMaker) => {
      tally(s, n, asMaker);
      s.legs += n.legs; s.legsN++; if (n.combo) s.combos++;
      if (n.odds != null) { s.oddsSum += n.odds; s.oddsN++; }
      if (cleanVig(n)) { s.vigSum += n.vig; s.vigN++; if (!(s.vigTo >= n.t)) s.vigTo = n.t; }
      if (n.decided) { const pnl = asMaker ? P.makerPnl(n) : n.pnl; if (pnl > s.biggestWin) s.biggestWin = pnl; }
      const st = asMaker ? n.cp : n.stake; if (st > s.biggestStake) s.biggestStake = st;
      // the record against the odds (bettors; recordOf): a leg is its question id, or its text where a file dropped the id
      if (!asMaker && n.decided && !n.nd && n.odds > 0 && n.odds < 1) s.rBets.push({ id: n.id, t: n.t, p: Math.max(n.odds, Math.min(0.9999, n.fairAtBet || 0)), won: n.won, stake: n.stake, legs: n.picks.map(legKey) });
      if (s.first == null || n.t < s.first) s.first = n.t; if (s.last == null || n.t > s.last) s.last = n.t;
      s.cats[n.cat] = (s.cats[n.cat] || 0) + 1;
      s.catW[n.cat] = (s.catW[n.cat] || 0) + (asMaker ? n.cp : n.stake);
    };
    const finish = (s, isBettor, addr) => { const decided = s.won + s.lost; s.winRate = decided ? (s.won / decided) * 100 : null; s.appWon = s.won - s.soldWon; s.appLost = s.lost - s.soldLost; s.appWinRate = s.appWon + s.appLost ? (s.appWon / (s.appWon + s.appLost)) * 100 : null; s.appV = P.APP_V; s.roi = P.roiOf(s.pnl, s.wagered - s.openWagered - s.paid, s.soldOpen || 0, s.decided > 0); s.avgOdds = s.oddsN ? s.oddsSum / s.oddsN : null; s.avgVig = s.vigN ? s.vigSum / s.vigN : null; s.avgLegs = s.legsN ? s.legs / s.legsN : null; s.topCat = P.topCategory(s.cats, s.catW);
      s.rec = isBettor && records ? recordOf(s.rBets) : null;
      if (isBettor) s.heldRoi = s.heldStake >= 0.005 ? (s.heldPnl / s.heldStake) * 100 : null; else { delete s.heldPnl; delete s.heldStake; }
      // open positions as Meridian counts them: one per pick configuration and side with a balance; one this wallet sold
      // out of, or matched in full with the other side's tokens it bought (a maker buying the bettor's side back burns
      // both at once: checked 2026-10-05, 0x79cb…'s 33 such positions are none in the API), is none (its ledger's atRisk)
      const bp = addr && ledgerOf[addr]; const side = isBettor ? 'P' : 'C';
      s.openPos = new Set((s.openNs || []).filter((n) => !(bp && bp[n.id] && riskOf(bp[n.id]) < 1e-6)).map((n) => P.posKey(n, side))).size;
      // with the balances, what this row has to claim is what its winning tokens still held pay
      if (claimBal) s.unclaimedPayout = U.sum(Array.from(s.claimKeys || []), (k) => claimBal.get(addr + '|' + k) || 0);
      // sponsored: what a sponsor paid of the stakes its PnL and ROI count (decided, and the sold share of open ones); on a
      // row that has any only, with fullRoi: the ROI it would have, had nobody paid a part of its stakes, its token sales as
      // they were (the Bettors board's, so that a column says the same of every row)
      if (s.paid > 0) { s.sponsored = s.paid; s.fullRoi = P.roiOf(s.heldPnl + (s.fullAdj || 0), s.wagered - s.openWagered, s.soldOpen || 0, s.decided > 0); }
      for (const k of ['oddsSum', 'oddsN', 'vigSum', 'legs', 'legsN', 'rBets', 'catW', 'soldOpen', 'soldWon', 'soldLost', 'openNs', 'claimKeys', 'paid', 'fullAdj']) delete s[k]; return s; };   // vigN stays: how many predictions avgVig covers, the last of them placed at vigTo
    // The record against the odds (bettors): rec = { n bets, of them won, expected wins (the sum of their locked chances),
    // luck, predictions }, luck = P.luckOf: how likely that many wins or more would be if every bet's true chance were
    // exactly its locked odds. Counted in wins, not money: one 50× long shot that hit weighs one win, not fifty.
    // Bets, not predictions: luck needs independent trials, and predictions that share a question share their fate (the
    // same pick placed again: 0xec7a… had 11 predictions on 3 outcomes; combos built on one match or tournament). So the
    // predictions linked through shared questions are one bet, and that bet is one real event: its largest-stake
    // prediction, at that prediction's own odds and with its own result (a chance and an outcome that belong together;
    // averaging the odds of a group while counting it won on most of its stake could turn one big winning single and
    // small losing combos around it into a clean win). Every decided prediction counts, sold or not: a copier holds a
    // pick to the verdict, and leaving out what was sold dropped the losers bettors dumped mid-event.
    function recordOf(bets) {
      if (!bets.length) return null;
      const parent = bets.map((_, i) => i);
      const find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
      const byLeg = new Map();
      bets.forEach((b, i) => { for (const k of b.legs) { if (byLeg.has(k)) parent[find(i)] = find(byLeg.get(k)); else byLeg.set(k, i); } });
      const groups = new Map(); bets.forEach((b, i) => { const r = find(i); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(b); });
      const ps = []; let won = 0;
      for (const g of groups.values()) {
        const rep = g.reduce((a, b) => (b.stake > a.stake || (b.stake === a.stake && (b.t < a.t || (b.t === a.t && String(b.id) < String(a.id)))) ? b : a));   // the largest stake; the earliest of equal ones, and of two in one second always the same one
        ps.push(rep.p); if (rep.won) won++;
      }
      // unrounded: the tiers compare it with 0.02 / 0.1 (0x7dbb…: 0.10017, rounded to 0.1, read as good); luckText formats it for display
      return { n: ps.length, won, expected: r4(U.sum(ps)), luck: P.luckOf(ps, won), predictions: bets.length };
    }
    const vigAll = [], vigByCat = {};
    let totals = { n: 0, wagered: 0, cpCommitted: 0, decided: 0, settled: 0, unclaimed: 0, unclaimedWon: 0, unclaimedWonPayout: 0, unclaimedLost: 0, won: 0, lost: 0, bettorPnl: 0, open: 0, openWagered: 0, combos: 0 };
    for (const n of norms) {
      totals.n++; totals.wagered += n.stake; totals.cpCommitted += n.cp; if (n.combo) totals.combos++;
      if (n.decided) { totals.decided++; if (!toClaim(n)) totals.settled++; else { totals.unclaimed++; if (n.won) { totals.unclaimedWon++; totals.unclaimedWonPayout += n.pool; } else if (!n.nd) totals.unclaimedLost++; } if (n.nd) totals.nd = (totals.nd || 0) + 1; else if (n.won) totals.won++; else totals.lost++; totals.bettorPnl += n.pnl; } else { totals.open++; totals.openWagered += n.stake; }
      const b = acc(bettors, n.predictor, side); bump(b, n, false);
      const m = acc(makers, n.counterparty, side); bump(m, n, true);
      const c = acc(cats, n.cat, () => ({ cat: n.cat, n: 0, wagered: 0, settled: 0, won: 0, pnl: 0, vig: [] })); c.n++; c.wagered += n.stake; if (n.decided) { c.settled++; if (n.won) c.won++; c.pnl += n.pnl; } if (cleanVig(n)) c.vig.push(n.vig);
      const k = acc(combos, n.legs, () => ({ legs: n.legs, n: 0, settled: 0, won: 0, wagered: 0, pnl: 0, odds: [], multiples: [] })); k.n++; k.wagered += n.stake; if (n.decided) { k.settled++; if (n.won) k.won++; k.pnl += n.pnl; } if (n.odds != null) k.odds.push(n.odds); if (n.multiple != null) k.multiples.push(n.multiple);
      const d = acc(daily, dayKey(n.t), () => ({ t: dayKey(n.t), n: 0, wagered: 0, bettors: new Set(), settledPnl: 0, settledN: 0 })); d.n++; d.wagered += n.stake; d.bettors.add(n.predictor);
      // results on the day they settled (decided), claimed or not; no page draws them yet
      if (n.decided) { const v = dayKey(P.decidedAt(n)); const ds = acc(daily, v, () => ({ t: v, n: 0, wagered: 0, bettors: new Set(), settledPnl: 0, settledN: 0 })); ds.settledPnl += n.pnl; ds.settledN++; }
      if (cleanVig(n)) { vigAll.push(n); const wk = acc(weeks, weekKey(n.t), () => ({ t: weekKey(n.t), bets: [] })); wk.bets.push(n); (vigByCat[n.cat] || (vigByCat[n.cat] = [])).push(n); }
    }
    // secondary market: a wallet that sold (or bought) position tokens gets the ledger's result in place of the
    // per-prediction one for those pick configurations. The adjustment goes to the wallet's bettor row, or its maker row
    // when it only makes markets; a wallet in neither (a buyer who never bet) is counted apart.
    let secondary = null;
    const ledgerOf = Object.create(null);   // wallet → its ledger's byPrediction (the wallets that traded)
    const ledgerAll = Object.create(null);  // wallet → its whole ledger (big wins: its positions, P.positions)
    const inFull = (n) => (n.sponsored > 0 ? Object.assign({}, n, { sponsored: 0, pnl: heldPnl(n) }) : n);   // the bet as if nobody had paid a part of it
    if (trades && trades.length) {
      const tradedPc = new Set(trades.map((t) => t.pc).filter(Boolean));
      const decidedBy = {}; for (const n of norms) if (n.decided) (decidedBy[n.predictor] || (decidedBy[n.predictor] = [])).push(n);   // each bettor's decided predictions (its best win)
      const byW = {}; for (const n of norms) if (n.pc && tradedPc.has(n.pc)) { (byW[n.predictor] || (byW[n.predictor] = [])).push(n); if (n.counterparty !== n.predictor) (byW[n.counterparty] || (byW[n.counterparty] = [])).push(n); }
      for (const n of rest) if (n.pc && tradedPc.has(n.pc) && makers[n.counterparty]) (byW[n.counterparty] || (byW[n.counterparty] = [])).push(n);   // (a maker's tokens cost it what every bet it took on those picks did)
      const wallets = new Set(); for (const t of trades) if (t.pc) { wallets.add(t.seller); wallets.add(t.buyer); }
      secondary = { trades: trades.length, mapped: trades.filter((t) => t.pc).length, volume: U.sum(trades, (t) => t.paid), toBettors: 0, toMakers: 0, toOthers: 0 };
      for (const w of wallets) {
        const L = P.ledger(byW[w] || [], trades, w); ledgerOf[w] = L.byPrediction; ledgerAll[w] = L;
        if (Math.abs(L.adj) < 1e-9 && !Object.keys(L.byPrediction).length) continue;
        const b = bettors[w], m = makers[w];
        const row = b && (!m || b.n >= m.n) ? b : m;
        if (row) { row.pnl += L.adj; row.secondary = (row.secondary || 0) + L.adj; if (row === b) { totals.bettorPnl += L.adj; secondary.toBettors += L.adj; } else secondary.toMakers += L.adj; }
        else secondary.toOthers += L.adj;
        if (b && row === b) b.fullAdj = byW[w] && byW[w].some((n) => n.sponsored > 0) ? P.ledger(byW[w].map(inFull), trades, w).adj : L.adj;   // the adjustment to what its bets made at the full stake (finish: fullRoi)
        // a won prediction whose tokens were sold is not this wallet's to claim any more (with the balances, finish counts
        // what is still held)
        if (row && !claimBal) for (const n of byW[w] || []) { const bp = L.byPrediction[n.id]; if (!bp || !n.unclaimed) continue; const ownWin = row === b ? n.won : n.lost; if (ownWin && bp.held < 1) { row.unclaimedPayout -= n.pool * (1 - bp.held); if (bp.held < 1e-6) row.unclaimedWon--; } }
        // a sale out of a still-open prediction is realized at the sale, so its stake joins the ROI base (finish, P.roiOf)
        if (row) for (const n of byW[w] || []) { const bp = L.byPrediction[n.id]; if (!bp || n.decided || !(bp.held < 1)) continue; if ((row === b ? n.predictor : n.counterparty) === w) { row.soldOpen = (row.soldOpen || 0) + (row === b ? n.stake : n.cp) * (1 - bp.held); if (row === b) row.paid += (n.sponsored || 0) * (1 - bp.held); } }
        // decided predictions whose tokens it had sold before the verdict: not in its record as the app counts it (finish)
        for (const n of byW[w] || []) { const asMaker = n.counterparty === w, r = asMaker ? m : b; if (r && n.decided && !n.nd && soldBefore(L.byPrediction, n)) { if (asMaker ? n.lost : n.won) r.soldWon++; else r.soldLost++; } }
        // the best win counts the bettor's own result where it traded the tokens (as big wins do): a win sold before the verdict is not its win
        if (b) { let best = 0; for (const n of decidedBy[w] || []) { const bp = L.byPrediction[n.id]; const v = bp ? bp.pnl : n.pnl; if (v > best) best = v; } b.biggestWin = best; }
      }
    }
    for (const n of rest) if (makers[n.counterparty]) tally(makers[n.counterparty], n, true);
    const rowsOf = (m, key) => Object.keys(m).map((a) => Object.assign({ [key]: a }, finish(m[a], m === bettors, a)));
    const since30 = U.now() - 30 * 86400000, vigNew = vigAll.filter((n) => n.t > since30);
    const costOf = (list) => { const stake = U.sum(list, (n) => n.stake); return stake > 0 ? U.sum(list, vigCost) / stake : null; };
    // a group's vig: in points (avg, median), and as a share of the stakes with its range between bettors (cost, costLo, costHi)
    const vigSummary = (list) => { const v = list.map((n) => n.vig), [costLo, costHi] = records ? rangeOf(list, vigCost) : [null, null];
      return { n: v.length, avg: avg(v), median: median(v), share: v.length ? v.filter((x) => x > 0).length / v.length : null, cost: costOf(list), costLo, costHi }; };
    const single = (n) => !n.combo, combo = (n) => n.combo, byType = (list, f) => ({ overall: f(list), singles: f(list.filter(single)), combosOnly: f(list.filter(combo)) });
    // the same decided bets twice, in one unit: what their odds priced in, and what they really lost of the stakes
    const pricedAndLost = (list) => { const { n, cost, costLo, costHi } = vigSummary(list), stake = U.sum(list, (x) => x.stake), [lostLo, lostHi] = rangeOf(list, P.makerPnl); return { n, stake, cost, costLo, costHi, lost: stake > 0 ? U.sum(list, P.makerPnl) / stake : null, lostLo, lostHi }; };
    const vig = Object.assign(byType(vigAll, vigSummary), {   // (combosOnly: every leg on a different match, in the headline)
      weighted: vigAll.length ? vigAll.reduce((a, n) => a + n.vig * n.stake, 0) / Math.max(1e-9, vigAll.reduce((a, n) => a + n.stake, 0)) : null,
      byCat: Object.keys(vigByCat).map((c) => Object.assign({ cat: c }, vigSummary(vigByCat[c]))).sort((a, b) => b.n - a.n),
      combosSameEvent: vigSummary(norms.filter((n) => n.vig != null && n.sameEvent === true)),   // legs on the same match or asset: includes correlation pricing, kept out of the headline
      combosUnknown: vigSummary(norms.filter((n) => n.vig != null && n.combo && n.sameEvent == null)),
      byOddsBucket: [[0, 0.1], [0.1, 0.25], [0.25, 0.5], [0.5, 0.75], [0.75, 0.9], [0.9, 1.01]].map(([a, b]) => Object.assign({ from: a, to: Math.min(1, b) }, vigSummary(vigAll.filter((n) => n.odds >= a && n.odds < b)))),
      // (singles, combos: their price that week; one line over both would follow which of the two were bet, not their price)
      weekly: Object.values(weeks).sort((a, b) => a.t - b.t).map(({ t, bets }) => ({ t, n: bets.length, wagered: U.sum(bets, (n) => n.stake), avg: avg(bets.map((n) => n.vig)), median: median(bets.map((n) => n.vig)), singles: costOf(bets.filter(single)), combos: costOf(bets.filter(combo)) })),
      d30: byType(vigNew, vigSummary),
      same: records ? byType(vigAll.filter((n) => n.decided && !n.nd), pricedAndLost) : null,
      // how many predictions have a source price at bet time (the rest have none yet, or no source market), and what the
      // averages rest on: clean of total are counted, the first placed at from, the last at to, kalshi of them with a leg
      // priced from Kalshi; d30: the same for the 30 days before now, with their own average
      coverage: { withAtBet: norms.filter((n) => n.vig != null).length, clean: vigAll.length, sameEvent: norms.filter((n) => n.vig != null && n.sameEvent === true).length, total: norms.length, source: 'price history',
        from: vigAll.length ? vigAll.reduce((a, n) => Math.min(a, n.t), Infinity) : null, to: vigAll.length ? vigAll.reduce((a, n) => Math.max(a, n.t), 0) : null, kalshi: vigAll.filter((n) => n.kalshi).length,
        d30: { clean: vigNew.length, total: norms.filter((n) => n.t > since30).length, sameEvent: norms.filter((n) => n.t > since30 && n.vig != null && n.sameEvent === true).length, avg: avg(vigNew.map((n) => n.vig)) } },
    });
    // Ex-post view, no source price needed: on settled bets, the odds the bettors locked (their implied win probability)
    // against how often they actually won, and the money-weighted result. Correlation and bettor skill are in the outcomes,
    // so this is the maker's realized edge; the price is luck (± = 95% interval on the hit rate, allowing for bets on the
    // same question winning or losing together) and needing settlement.
    const settledBets = norms.filter((n) => n.decided && !n.nd && n.odds != null);   // decided, claimed or not
    // Bets on the same question win or lose together (41 singles on one Fed decision), so the hit rate does not spread like
    // independent coin flips: it is simulated with every question resolved once for all its bets, YES with its Polymarket
    // price at bet (averaged over the bets on it; without one, the locked odds of the singles on it, else 1/2), 1,000 runs
    // with a fixed seed so a rebuild gives the same figures. ± = 1.96 standard deviations of the simulated hit rate.
    let sharedSd = null;
    if (records && settledBets.length) {
      const qIx = new Map(), qAcc = [];
      const legIx = settledBets.map((n) => n.picks.map((k) => {
        const key = k.id || 'q:' + k.q + '|' + (k.endTime || ''); let i = qIx.get(key);
        if (i == null) { i = qAcc.length; qIx.set(key, i); qAcc.push([0, 0, 0, 0]); }
        const a = qAcc[i];
        if (k.priceAtBet != null) { a[0] += k.priceAtBet; a[1]++; } else if (n.picks.length === 1) { a[2] += k.yes ? n.odds : 1 - n.odds; a[3]++; }
        return k.yes ? i + 1 : -(i + 1);
      }));
      const qYes = qAcc.map(([s, c, s2, c2]) => Math.min(0.999, Math.max(0.001, c ? s / c : c2 ? s2 / c2 : 0.5)));
      const rnd = seeded(), wins = Array.from({ length: 1000 }, () => { const o = qYes.map((p) => rnd() < p); return Uint8Array.from(legIx, (ls) => (ls.every((x) => (x > 0 ? o[x - 1] : !o[-x - 1])) ? 1 : 0)); });
      const pos = new Map(settledBets.map((n, i) => [n, i]));
      sharedSd = (list) => {
        const ix = list.map((n) => pos.get(n));
        const hs = wins.map((w) => { let s = 0; for (const i of ix) s += w[i]; return s / ix.length; });
        const m = hs.reduce((a, b) => a + b, 0) / hs.length;
        return Math.sqrt(hs.reduce((a, b) => a + (b - m) * (b - m), 0) / (hs.length - 1));
      };
    }
    const realizedOf = (list) => {
      const k = list.length; if (!k) return { n: 0, implied: null, hit: null, ci: null, gap: null, stake: 0, pnl: 0, roi: null, roiLo: null, roiHi: null, comboStake: 0 };
      const implied = list.reduce((a, n) => a + n.odds, 0) / k, hit = list.filter((n) => n.won).length / k;
      const stake = list.reduce((a, n) => a + n.stake, 0), pnl = list.reduce((a, n) => a + heldPnl(n), 0);   // on the whole stake, whoever paid it: the maker's side turned round
      // how much of it was staked on combos (on Meridian the long odds come almost only from combos: the Vig & edge page says so)
      const comboStake = list.reduce((a, n) => a + (n.combo ? n.stake : 0), 0);
      const [roiLo, roiHi] = records ? rangeOf(list, heldPnl) : [null, null];   // (one wallet's figures, worked out in its page: nothing shows them)
      // without the simulation (a single wallet's figures): the Wilson interval, which stays honest at a 0 % or 100 % hit
      // rate (a one-bet bucket reaches that trivially); it is centred off the raw hit rate, so its bounds are given as well
      const z = 1.96;
      if (sharedSd) return { n: k, implied, hit, ci: z * sharedSd(list), ciKind: 'shared', gap: implied - hit, stake, pnl, roi: stake > 0 ? pnl / stake : null, roiLo, roiHi, comboStake };
      const ci = (z * Math.sqrt((hit * (1 - hit)) / k + (z * z) / (4 * k * k))) / (1 + (z * z) / k), c = (hit + (z * z) / (2 * k)) / (1 + (z * z) / k);
      return { n: k, implied, hit, ci, ciKind: 'wilson', lo: Math.max(0, c - ci), hi: Math.min(1, c + ci), gap: implied - hit, stake, pnl, roi: stake > 0 ? pnl / stake : null, roiLo, roiHi, comboStake };
    };
    const realized = {
      overall: realizedOf(settledBets),
      singles: realizedOf(settledBets.filter((n) => !n.combo)),
      combosOnly: realizedOf(settledBets.filter((n) => n.combo && n.sameEvent === false)),
      combosSameEvent: realizedOf(settledBets.filter((n) => n.combo && n.sameEvent === true)),
      combosUnknown: realizedOf(settledBets.filter((n) => n.combo && n.sameEvent == null)),
      byOddsBucket: [[0, 0.05], [0.05, 0.1], [0.1, 0.25], [0.25, 0.5], [0.5, 0.75], [0.75, 0.9], [0.9, 1.01]].map(([a, b]) => Object.assign({ from: a, to: Math.min(1, b) }, realizedOf(settledBets.filter((n) => n.odds >= a && n.odds < b)))),
      byCat: Object.keys(cats).map((c) => Object.assign({ cat: c }, realizedOf(settledBets.filter((n) => n.cat === c)))).filter((r) => r.n).sort((a, b) => b.n - a.n),
    };
    vig.realized = realized;
    const out = {
      totals: Object.assign(totals, { selfMatched, privateBets, bettors: Object.keys(bettors).length, makers: Object.keys(makers).length, winRate: totals.won + totals.lost ? (totals.won / (totals.won + totals.lost)) * 100 : null }),
      bettors: rowsOf(bettors, 'address').sort((a, b) => b.pnl - a.pnl),
      makers: rowsOf(makers, 'address').sort((a, b) => b.n - a.n),
      categories: Object.values(cats).map((c) => ({ cat: c.cat, n: c.n, wagered: c.wagered, settled: c.settled, won: c.won, winRate: c.settled ? (c.won / c.settled) * 100 : null, pnl: c.pnl, avgVig: avg(c.vig) })).sort((a, b) => b.wagered - a.wagered),
      combos: Object.values(combos).map((k) => ({ legs: k.legs, n: k.n, settled: k.settled, won: k.won, winRate: k.settled ? (k.won / k.settled) * 100 : null, wagered: k.wagered, pnl: k.pnl, avgOdds: avg(k.odds), avgMultiple: avg(k.multiples), medianMultiple: median(k.multiples) })).sort((a, b) => a.legs - b.legs),
      daily: Object.values(daily).sort((a, b) => a.t - b.t).map((d) => ({ t: d.t, n: d.n, wagered: d.wagered, bettors: d.bettors.size, settledPnl: d.settledPnl, settledN: d.settledN })),
      vig,
      secondary,
      tape: norms.slice().sort((a, b) => b.t - a.t).slice(0, tapeSize).map((n) => Object.assign(P.compact(n), sold(n))),
      bigBets: norms.filter((n) => n.stake >= P.BIG_BET).sort((a, b) => b.t - a.t).slice(0, bigBetsSize).map((n) => Object.assign(P.compact(n), sold(n))),
      bigWins: bigWins ? bigList() : undefined,
    };
    // what sponsors paid of the stakes the bettors' results count: the bettors' and the makers' results on the same bets
    // add up to it, not to zero (always there, so a page can tell a snapshot from before it was read, which says nothing)
    out.totals.sponsored = U.sum(out.bettors, (b) => b.sponsored || 0);
    // the bettors' records as the app counts them, added up
    const appWon = U.sum(out.bettors, (b) => b.appWon), appLost = U.sum(out.bettors, (b) => b.appLost);
    Object.assign(out.totals, { appWon, appLost, appWinRate: appWon + appLost ? (appWon / (appWon + appLost)) * 100 : null, appV: P.APP_V });
    // with the balances the bettors' payout to claim is theirs, not the pots of the predictions they won (a pot shared
    // with a twin, or partly sold, pays only what is held)
    // (fromBalances: the unclaimed counts follow the balances, so a page can say so)
    if (claimBal) { out.totals.unclaimedWonPayout = U.sum(out.bettors, (b) => b.unclaimedPayout || 0); out.totals.fromBalances = true; }
    // the same {h, lp} for any record the caller writes (the snapshot's slip files); not enumerable, so not in the JSON
    Object.defineProperty(out, 'soldOf', { value: sold, enumerable: false });
    return out;
    // a bettor who sold its position tokens before the verdict does not collect the payout: its share still held (h) and
    // its own result on the prediction, the sale included (lp), from its ledger
    function sold(n) { const bp = ledgerOf[n.predictor] && ledgerOf[n.predictor][n.id]; return bp ? { h: r4(bp.held), lp: r4(bp.pnl) } : null; }
    // Big wins: what a bettor made, above P.BIG_WIN. A slip it kept: payout − stake, at its verdict. On picks whose
    // position tokens it traded, its bets share one token, so a position (P.positions: its bets until a sale leaves it
    // holding nothing) counts once, at its largest bet, with its own result: its sales, and the verdict on what it still
    // held. Listed when over P.BIG_WIN as a cash-out (it sold), whatever the verdict, or as a win (it held to a win). A
    // cash-out counts from its last sale when it sold everything or the picks are still open. Records keep the slip's
    // own h and lp (sold) and add gp {n, s, pool, in (stakes + tokens bought), lp, h (share still held), sp (what a sponsor
    // paid of the stakes, where one did)} and, for the
    // sales, co {t, cash, cost, tok} (P.unslim: group, cashOut). Newest first.
    function bigList() {
      const out = [];
      for (const n of norms) {
        const bp = ledgerOf[n.predictor] && ledgerOf[n.predictor][n.id];
        if (!bp && n.won && n.pnl > P.BIG_WIN) out.push({ at: P.decidedAt(n) || n.t, rec: P.slim(n, { ids: true }) });
      }
      for (const w of Object.keys(ledgerAll)) {
        for (const pos of P.positions(norms, ledgerAll[w], w, 'P')) {
          if (!(pos.pnl > P.BIG_WIN) || !pos.bets.length) continue;
          const cashed = pos.sales.length > 0, won = !!pos.bets[0].won;
          if (!cashed && !(pos.decided && won)) continue;   // nothing sold and no win: no result of its own yet (or a hedge's)
          const top = pos.bets.slice().sort((x, y) => y.stake - x.stake || x.t - y.t)[0];
          const rec = Object.assign(P.slim(top, { ids: true }), sold(top));
          rec.gp = { n: pos.bets.length, s: r4(pos.stake), pool: r4(U.sum(pos.bets, (x) => x.pool)), in: r4(pos.in), lp: r4(pos.pnl), h: r4(pos.held), sp: pos.sponsored > 0 ? r4(pos.sponsored) : undefined };
          if (cashed) rec.co = { t: pos.t1, cash: r4(U.sum(pos.sales, (e) => e.cash)), cost: r4(U.sum(pos.sales, (e) => e.cost)), tok: r4(U.sum(pos.sales, (e) => e.tokens)) };
          out.push({ at: cashed && (pos.out || !pos.decided) ? pos.t1 : P.decidedAt(top) || top.t, rec });
        }
      }
      return out.sort((a, b) => b.at - a.at).map((x) => x.rec);
    }
  };

  /** How likely `won` or more wins out of bets with these chances would be by luck alone, if each bet's true chance were
   *  exactly its locked odds: the upper tail of the Poisson-binomial distribution, exact at any size. Exact matters:
   *  long shots make the distribution far from normal. d[k] = P(k wins so far) for k < won, and d[won] = P(won or more),
   *  a bin that absorbs (a win there stays a win), so the work is bets × won. */
  P.luckOf = function (ps, won) {
    if (won <= 0) return 1;
    if (won > ps.length) return 0;
    const d = new Float64Array(won + 1); d[0] = 1;
    ps.forEach((p, i) => {
      for (let k = Math.min(i + 1, won); k >= 1; k--) d[k] = k === won ? d[k] + d[k - 1] * p : d[k] * (1 - p) + d[k - 1] * p;
      d[0] *= 1 - p;
    });
    return Math.min(1, Math.max(0, d[won]));
  };

  /** Winning bettors and their ideas to copy (the Copy trading page, from the snapshot's predict-ideas.json), ranked by
   *  what their bets made, as the large exchanges rank their lead traders: a winning bettor has at least minDecided decided
   *  bets (rec.n: predictions linked by a shared question count once), and those made at least minPnl at the full stake,
   *  held to the verdict (heldPnl; basis says so in the file, which counted the bettor's own PnL before), the most first.
   *  Whoever copies a slip pays all of it and holds it: a sponsor's money and a token sale are the bettor's alone, and 5
   *  of the 17 bettors listed by their own PnL on 28 December 2026 had lost at the full stake.
   *  Its tier is a badge on top: whether it has also won more of its bets than its locked odds implied, and how rarely
   *  luck alone gives that record (strong at strongLuck or rarer, good at goodLuck). Plain thresholds, not a cut across
   *  every bettor tested: with some 150 bettors, luck alone is expected to give up to a tenth of them a good record, so a
   *  tier ranks records and does not establish skill. */
  P.IDEAS = { minDecided: 10, minPnl: 500, strongLuck: 0.02, goodLuck: 0.1, basis: 'held' };
  /** How far the list can be trusted, for the same file. bets: the decided bets with odds of the bettors counted; tested:
   *  the bettors with minDecided of them.
   *  luck { mean, lo, hi }: how many bettors would reach minPnl if nobody had any skill (mean and 95 % range of 1,000 runs):
   *  every question comes out once for everybody, at the source market's chance when the bet was placed. Legs on one match
   *  move together, and some bets have no such chance: those are one draw for the whole slip, at its locked odds × the
   *  share of the wins such odds implied that bets of its kind really had.
   *  since { on, off }: what the bets have returned, at the full stake and held, that were placed by a bettor who met the
   *  bar at that moment (on: what following the list would have done), and all others: { n, bettors, stake, roi, lo, hi }. */
  function ideasCheck(bets, tested) {
    const { minDecided, minPnl } = P.IDEAS, kindOf = (n) => (n.combo ? 'combo ' + n.sameEvent : 'single');
    const kinds = {}, ix = new Map(), who = new Map(tested.map((b, i) => [b.address, i]));
    for (const n of bets) { const k = kinds[kindOf(n)] || (kinds[kindOf(n)] = { won: 0, implied: 0 }); if (n.won) k.won++; k.implied += n.odds; }
    const drawOf = (key) => { if (!ix.has(key)) ix.set(key, ix.size); return ix.get(key); };
    const whole = (n) => { const k = kinds[kindOf(n)]; return [drawOf(n.picks.map((x) => legKey(x) + (x.yes ? '+' : '-')).sort().join()), true, (n.odds * k.won) / k.implied]; };
    const sim = bets.filter((n) => who.has(n.predictor)).map((n) => ({ i: who.get(n.predictor), cp: n.cp, stake: n.stake, legs: cleanVig(n) ? n.picks.map((k) => [drawOf(legKey(k)), k.yes, k.priceAtBet]) : [whole(n)] }));
    const flat = (get, Type) => Type.from(sim.flatMap((b) => b.legs.map(get))), q = flat((l) => l[0], Int32Array), yes = flat((l) => (l[1] ? 1 : 0), Uint8Array), p = flat((l) => l[2], Float64Array);   // (flat: 1,000 runs over some 20,000 legs)
    const rnd = seeded(), u = new Float64Array(ix.size), counts = Array.from({ length: 1000 }, () => {
      for (let i = 0; i < u.length; i++) u[i] = rnd();
      const made = new Float64Array(tested.length); let l = 0;
      for (const b of sim) { let won = true; for (const end = l + b.legs.length; l < end; l++) if ((u[q[l]] < p[l] ? 1 : 0) !== yes[l]) won = false; made[b.i] += won ? b.cp : -b.stake; }
      return made.reduce((a, x) => a + (x >= minPnl ? 1 : 0), 0);
    }).sort((a, b) => a - b);
    const on = [], off = [], by = new Map(); for (const n of bets) { if (!by.has(n.predictor)) by.set(n.predictor, []); by.get(n.predictor).push(n); }
    for (const list of by.values()) {
      // its record as it stood at each bet: the verdicts so far, linked through shared questions as recordOf links them
      const root = new Map(), find = (k) => { while (root.get(k) !== k) k = root.get(k); return k; }; let n = 0, made = 0;
      for (const [, verdict, b] of list.flatMap((x) => [[x.t, 0, x], [P.decidedAt(x), 1, x]]).sort((x, y) => x[0] - y[0] || x[1] - y[1])) {
        if (!verdict) { (n >= minDecided && made >= minPnl ? on : off).push(b); continue; }
        const me = 'bet ' + b.id; root.set(me, me); n++; made += heldPnl(b);
        for (const k of b.picks.map(legKey)) { if (!root.has(k)) root.set(k, me); else if (find(k) !== find(me)) { root.set(find(k), find(me)); n--; } }
      }
    }
    // (ten bettors are enough for a range here: it is the few on the list the question is about, and without one a figure
    // near zero would read as exact)
    const returned = (list) => { const stake = U.sum(list, (n) => n.stake), [lo, hi] = rangeOf(list, heldPnl, 10); return { n: list.length, bettors: new Set(list.map((n) => n.predictor)).size, stake: Math.round(stake), roi: stake > 0 ? r4(U.sum(list, heldPnl) / stake) : null, lo: r4(lo), hi: r4(hi) }; };
    return { luck: { mean: U.sum(counts, (x) => x) / counts.length, lo: counts[24], hi: counts[975] }, since: { on: returned(on), off: returned(off) } };
  }
  /** { bettors, ideas, tested, luck, since }: every winning bettor, the biggest result first, with its tier, its record as
   *  the app counts it and the number of its ideas; those ideas, the bettor's predictions the site still offers to copy at
   *  `now` (undecided, every leg before the end time Meridian lists for it, a listed end and no betting cutoff, and not
   *  settled, the bettor still holding at least half its tokens), the biggest winner's first, then newest; tested = bettors
   *  with a record; luck and since: ideasCheck. agg: P.aggregate over the same norms (its bettor rows and soldOf). */
  P.ideas = function (norms, agg, now = Date.now()) {
    const tested = agg.bettors.filter((b) => b.rec && b.rec.n >= P.IDEAS.minDecided);
    // (a record at goodLuck or rarer has more wins than its odds implied: luckOf is P(that many wins or more))
    const tierOf = (b) => (b.rec.won <= b.rec.expected ? null : b.rec.luck <= P.IDEAS.strongLuck ? 'strong' : b.rec.luck <= P.IDEAS.goodLuck ? 'good' : null);
    const result = (b) => (b.heldPnl != null ? b.heldPnl : b.pnl);   // (rows from before the figure: the bettor's own)
    const winning = tested.filter((b) => result(b) >= P.IDEAS.minPnl);
    const byAddr = new Map(winning.map((b) => [b.address, b]));
    const sold = (n) => (agg.soldOf ? agg.soldOf(n) : null);
    const held = (n) => { const s = sold(n); return s && s.h != null ? s.h : 1; };
    const takers = P.publicTakers(norms), counted = norms.filter((n) => !P.selfMatch(n) && (!takers.size || takers.has(n.counterparty)) && !P.excluded(n));
    const open = counted.filter((n) => byAddr.has(n.predictor) && !n.decided && n.picks.length && n.picks.every((k) => k.endTime && k.endTime > now && !k.settled) && held(n) >= 0.5);
    const r2 = (x) => (x == null ? null : Math.round(x * 100) / 100), r4 = (x) => (x == null ? null : Math.round(x * 1e4) / 1e4);
    const ranked = winning.slice().sort((a, b) => result(b) - result(a) || a.rec.luck - b.rec.luck);
    const rank = new Map(ranked.map((b, i) => [b.address, i]));
    // one idea per bettor and set of picks: the same slip placed again (0x2dc3… put the same 97% favourite on four
    // times) is the newest of them, with the count (x)
    const same = (n) => n.predictor + '|' + n.picks.map((k) => k.id + ':' + (k.yes ? 1 : 0)).sort().join(',');
    const seen = new Map(), ideas = [];
    for (const n of open.sort((a, b) => rank.get(a.predictor) - rank.get(b.predictor) || b.t - a.t)) {
      const k = same(n); if (seen.has(k)) { seen.get(k).x++; continue; }
      const rec = Object.assign(P.slim(n, { ids: true }), sold(n), { x: 1 }); seen.set(k, rec); ideas.push(rec);
    }
    const count = {}; for (const r of ideas) count[r.p] = (count[r.p] || 0) + 1;
    // won / n / expected: the record against the odds, which the tier rests on; appWon / appLost / appWinRate: the row's
    // record as Meridian's app counts it (P.appRecord, appV), the one the page shows (added: a file
    // from before them has none, and the page shows the record against the odds as it did); pnl and roi: the bettor's own,
    // as the app shows them; heldPnl, heldStake, heldRoi: the same bets at the full stake, held (P.aggregate)
    const bettors = ranked.map((b) => ({ address: b.address, luck: b.rec.luck, tier: tierOf(b), n: b.rec.n, predictions: b.rec.predictions, won: b.rec.won, expected: b.rec.expected, appWon: b.appWon, appLost: b.appLost, appWinRate: r2(b.appWinRate), appV: b.appV, pnl: r4(b.pnl), roi: r2(b.roi), heldPnl: r4(b.heldPnl), heldStake: r2(b.heldStake), heldRoi: r2(b.heldRoi), wagered: r2(b.wagered), last: b.last, topCat: b.topCat, ideas: count[b.address] || 0, sponsored: b.sponsored > 0 ? r2(b.sponsored) : undefined }));
    const bets = counted.filter((n) => n.decided && !n.nd && n.odds > 0 && n.odds < 1);
    return Object.assign({ bettors, ideas, tested: tested.length }, bets.length ? ideasCheck(bets, tested) : null);
  };

  /** Bettor-level summary from that bettor's own predictions (subset of aggregate). */
  // (no record: it is the snapshot's, over every prediction with its question ids; a wallet file has neither)
  P.bettorSummary = (norms) => { const a = P.aggregate(norms, { tapeSize: 0, bigWins: false, records: false }); return { stats: a.bettors[0] || null, categories: a.categories, combos: a.combos, daily: a.daily, makers: a.makers }; };

  /** Slim record for the per-wallet snapshot files (≈400 bytes); P.unslim restores everything P.norm produces. */
  // Open predictions keep the leg's conditionId (6th element) so the resolution tracker can look the market up; settled
  // ones don't need it, except where o.ids asks for every leg's (question files, the Overview's tape and big wins).
  // Meridian's result for a settled question (9th element) says which legs won or lost a decided prediction.
  // leg = [question, yes, sourcePriceNow, endTime, category, conditionId, priceAtBet, polymarket event, result (1 YES, 0 NO, 2 50/50),
  //        Meridian settlement (s), source-market resolution (s, vt: only where o.vt asks, the wallet files)]
  // o.stx adds the claim's transaction (the wallet files; slips and question files stay small), and there the pick
  // configuration of a prediction whose tokens were not traded (pk; pc stays the mark of a traded one): a wallet page
  // groups its open bets into Meridian's positions by it and finds the balances it still has to claim (P.applyClaims)
  // tc: P.compact's (the winner still holds its winning tokens, where the balances were read); tk: claimed with its token's
  // claim (P.markTokenClaims: st 1, while the API still calls it unsettled)
  // sp: what a sponsor paid of the stake s, where one did (a record from before it was kept reads as the bettor's own)
  // pv: only a private wallet took it, so the snapshot's figures leave it out (P.publicTakers, totals.privateBets)
  // pa (with o.stx): when a win's payout arrived (n.paid, P.matchPayouts): 1 with the transaction that settled it, else
  // [ms, tx]; left out where no payout was found or looked up
  const paOf = (n) => (!n.paid ? undefined : n.settled && n.stx && lc(n.stx) === lc(n.paid.tx) ? 1 : [n.paid.t, n.paid.tx || undefined]);
  const legResult = (k) => (k.settled ? (k.nonDecisive ? 2 : k.resolvedToYes ? 1 : 0) : null);
  function slimLegs(n, ids, vt) { return n.picks.map((k) => { const a = [k.q, k.yes ? 1 : 0, k.ep, k.endTime, k.cat, (ids || !n.settled) && k.id ? k.id : null, k.priceAtBet == null ? null : r4(k.priceAtBet), n.picks.length > 1 ? k.event || null : null, legResult(k), k.settled && k.settledAt ? Math.round(k.settledAt / 1000) : null, vt && k.verdictAt ? Math.round(k.verdictAt / 1000) : null]; while (a.length > 5 && a[a.length - 1] == null) a.pop(); return a; }); }
  P.slim = (n, o) => ({ id: n.id, t: n.t, sa: n.settledAt, p: n.predictor, c: n.counterparty, s: r4(n.stake), cp: r4(n.cp), st: n.settled ? 1 : 0, pc: n.pcTraded ? n.pc : undefined, dv: n.decided && !n.settled ? (n.won ? 1 : n.nd ? 2 : 0) : undefined, r: n.result, tx: n.tx, cat: n.cat, da: n.decidedAt || undefined, k: slimLegs(n, !!(o && o.ids), !!(o && o.vt)), stx: o && o.stx && n.stx ? n.stx : undefined,
    pk: o && o.stx && !n.pcTraded && n.pc ? n.pc : undefined, tc: tcOf(n), tk: n.viaToken ? 1 : undefined, sp: spOf(n), pv: n.privateTaker ? 1 : undefined, pa: o && o.stx ? paOf(n) : undefined });
  P.unslim = function (s) {
    if (s.picks) return s;                               // already a full record
    const stake = s.s || 0, cp = s.cp || 0, pool = stake + cp, sponsored = Math.min(stake, s.sp || 0);
    const picks = (s.k || []).map(([q, yes, ep, endTime, cat, id, pb, ev, res, sat, vt]) => ({ id: id || null, q, short: q, yes: !!yes, ep, fair: ep == null ? null : (yes ? ep : 1 - ep), priceAtBet: pb == null ? null : pb, event: ev || null, settled: res != null, resolvedToYes: res === 1 ? true : res === 0 ? false : null, nonDecisive: res === 2, settledAt: res != null && sat ? sat * 1000 : null, verdictAt: vt ? vt * 1000 : null, cat: cat || s.cat, catSlug: null, endTime: endTime || null, tags: [] }));
    let fair = null; if (picks.length && picks.every((k) => k.fair != null)) { fair = 1; for (const k of picks) fair *= k.fair; }
    const odds = pool > 0 ? stake / pool : null; const settled = !!s.st; const decided = settled || s.dv != null;
    const won = settled ? s.r === 'PREDICTOR_WINS' : s.dv === 1; const nd = settled ? s.r === 'NON_DECISIVE' : s.dv === 2;
    const n = { id: s.id, t: s.t, settledAt: s.sa || null, predictor: s.p, counterparty: s.c, stake, cp, pool, sponsored, odds, multiple: stake > 0 ? pool / stake : null, legs: picks.length, combo: picks.length > 1, picks, fair, fairNow: fair, vigNow: odds != null && fair != null ? odds - fair : null, fairAtBet: null, vig: null, vigPct: null, cat: s.cat, cats: Array.from(new Set(picks.map((k) => k.cat))), settled, decided, unclaimed: decided && !settled, result: settled ? (s.r || null) : decided ? (won ? 'PREDICTOR_WINS' : nd ? 'NON_DECISIVE' : 'COUNTERPARTY_WINS') : null, won, lost: decided && !won && !nd, nd, pnl: decided && !nd ? ownPnl(won, stake, cp, sponsored) : 0, endsAt: null, tx: s.tx || null, stx: s.stx || null, pc: s.pc || null, pcTraded: !!s.pc,   // a file keeps pc only where its tokens were traded
      // big wins and tape rows: when it was decided (from the source markets' resolution), and for a bettor who traded its
      // position tokens the share it still held at the verdict and its own result, the sale included (P.aggregate)
      decidedAt: s.da || null, held: s.h == null ? null : s.h, tradedPnl: s.lp == null ? null : s.lp,
      // an untraded prediction's pick configuration (wallet files), and whether its winner still holds the winning tokens
      pk: s.pk || null, toClaim: s.tc == null ? null : !!s.tc,
      // when its payout arrived (wallet files; null: not known)
      paid: s.pa === 1 ? { t: s.sa, tx: s.stx || null } : Array.isArray(s.pa) ? { t: s.pa[0], tx: s.pa[1] || null } : null,
      // big wins: a traded position (its bets on the same picks, counted together) and its sales (P.aggregate's bigList)
      group: s.gp || null, cashOut: s.co || null };
    if (s.pv) n.privateTaker = true;
    if (s.tk) n.viaToken = true;   // a file from before tk: every claimed record reads as the API's own claim
    return P.applyAtBet(n, picks.map((k) => k.priceAtBet));
  };
  /** What the exchange's answers do not carry: each leg's price when the bet was placed, and that only a private wallet took
   *  it. kept: the records of the wallet's published file (P.slim, the newest first). A bet's legs never change and stand in
   *  the same order on both sides (P.norm); not told by their text, which Meridian words anew at times. A bet placed after
   *  the newest record is marked unpriced: its price comes with the next snapshot. */
  P.fillFromFile = function (norms, kept) {
    const by = new Map((kept || []).map((s) => [s.id, s])), newest = kept && kept.length ? kept[0].t : 0;
    const same = (p, x) => (!x[5] || x[5] === p.id) && !!x[1] === p.yes;   // (a claimed bet's file record has no ids)
    for (const n of norms) {
      const s = by.get(n.id); if (!s) { n.unpriced = n.t > newest; continue; }
      const k = s.k || []; if (s.pv) n.privateTaker = true;
      if (k.length !== n.picks.length || !n.picks.every((p, i) => same(p, k[i]))) continue;
      n.picks.forEach((p, i) => { p.event = k[i][7] || null; }); P.applyAtBet(n, k.map((x) => x[6]));
    }
  };
  /** Any stored prediction row as a full record: a full record as it is, a slim one (big wins, wallet and question
   *  files) unslimmed, a tape row (P.compact) through the slim form. A tape row from before rows kept every leg has the
   *  first one only: marked partial, with its real leg count, so a page can complete it from the bettor's file. */
  P.full = function (x) {
    if (x.picks) return x;
    if (x.p) return P.unslim(x);
    const decided = !!x.decided, settled = !!x.settled;
    const n = P.unslim({ id: x.id, t: x.t, sa: x.sa, p: x.predictor, c: x.counterparty, s: x.stake, cp: x.cp, st: settled ? 1 : 0, pc: x.pc, dv: decided && !settled ? (x.won ? 1 : x.nd ? 2 : 0) : undefined,
      r: settled ? (x.won ? 'PREDICTOR_WINS' : x.nd ? 'NON_DECISIVE' : 'COUNTERPARTY_WINS') : null, tx: x.tx, stx: x.stx, cat: x.cat, h: x.h, lp: x.lp, da: x.da, tc: x.tc, sp: x.sp, k: x.k || [[x.q || '', x.yes ? 1 : 0]] });
    if (!x.k) Object.assign(n, { legs: x.legs || 1, combo: (x.legs || 1) > 1, partial: true });
    return n;
  };

  /** Daily account history reconstructed from a wallet's own predictions (used when the API is not reachable). */
  P.historyFromPredictions = function (norms, address, asMaker) {
    const days = {};
    const at = (t) => { const k = dayKey(t); return days[k] || (days[k] = { t: k, pnl: 0, volume: 0, total: 0, won: 0, lost: 0, pending: 0, nonDecisive: 0, deployed: 0, claimable: 0 }); };
    for (const n of norms) {
      const d = at(n.t); d.total++; d.volume += asMaker ? n.cp : n.stake;
      if (n.settled && n.settledAt) { const s = at(n.settledAt); const pnl = asMaker ? P.makerPnl(n) : n.pnl; s.pnl += pnl; if ((asMaker ? n.lost : n.won)) s.won++; else if (n.result === 'NON_DECISIVE') s.nonDecisive++; else s.lost++; }
      else if (!n.settled) d.pending++;
    }
    const rows = Object.values(days).sort((a, b) => a.t - b.t);
    let cum = 0; for (const r of rows) { cum += r.pnl; r.cumPnl = cum; }
    return rows;
  };

  /** When a wallet redeemed its position tokens, from its own burns (a claim burns the wallet's whole balance of the
   *  token: Transfer wallet → 0x0, read from the chain by the snapshot builder). logs: [{token, amount (tokens), t (ms)}];
   *  byTok: token address → '<pc>|<P|C>' (object or Map); held: '<pc>|<P|C>' → tokens held at the verdict, or {tokens,
   *  after (the verdict, ms)}: burns more than a day before it are not this redemption. Returns {'<pc>|<P|C>': ms}: the
   *  burn at which the tokens burned reach the tokens held (a hundredth of a token, or 0.01 %, short is rounding: the
   *  files keep amounts to 4 decimals), else the last burn (fewer tokens than the ledger counts reached the wallet);
   *  none for tokens never burned. */
  P.redemptionTimes = function (logs, byTok, held) {
    const keyOf = (tok) => { const a = String(tok || '').toLowerCase(); return byTok instanceof Map ? byTok.get(a) : byTok[a]; };
    const by = {};
    for (const l of logs || []) { const key = keyOf(l.token); if (key && held[key] != null) (by[key] || (by[key] = [])).push(l); }
    const out = {};
    for (const key of Object.keys(by)) {
      const hd = typeof held[key] === 'number' ? { tokens: held[key] } : held[key];
      const from = hd.after != null ? hd.after - DAY : -Infinity;
      const list = by[key].filter((l) => l.t >= from && l.amount > 0).sort((a, b) => a.t - b.t);
      if (!list.length) continue;
      const need = hd.tokens - Math.max(0.01, hd.tokens * 1e-4);
      let cum = 0, at = null;
      for (const l of list) { cum += l.amount; if (cum >= need) { at = l.t; break; } }
      out[key] = at != null ? at : list[list.length - 1].t;
    }
    return out;
  };

  /** The tax center's compact rows for a wallet file that keeps only its newest predictions (rowsFmt 1): every
   *  prediction of the wallet in either role (self-matches left out), newest first, as
   *  [t (ms), stakeW (its own money: collateral less what a sponsor paid), pnlW (its result once decided, signed for its role; 0 while open or void),
   *   code, claimable (s, P.decidedAt), verdict (s, P.sourceVerdictAt), claim (s: a win when its payout arrived, n.paid,
   *   and 0 while its winning tokens are still held; else the transaction that settled it, by either side; a loss no
   *   transaction settled, when its winner was paid), traded (1: a pick configuration the wallet traded, booked through P.ledger), sponsored (what a sponsor paid of the
   *   stake, on top of stakeW; on a row that has any only)], 0 where a time is not there.
   *  code: the result from the wallet's side in bits 0-1 (0 open, 1 won, 2 lost, 3 void), +4 claimable estimated, +8
   *  verdict without its source time (the Meridian settlement or less), +16 the wallet is the maker, +32 the claim is the
   *  payout's own time (without it a win's is the settling transaction's: none was found, or an older file), +64 no claim
   *  is known although the winning tokens are no longer the winner's (PR.dates' gone). */
  P.ROWS_FMT = 1;
  P.taxRows = function (norms, addr, isTraded) {
    addr = String(addr || '').toLowerCase();
    const s = (t) => (t ? Math.round(t / 1000) : 0);
    return (norms || []).filter((n) => (n.predictor === addr || n.counterparty === addr) && !P.selfMatch(n) && !P.excluded(n)).sort((a, b) => b.t - a.t).map((n) => {
      const mk = n.counterparty === addr;
      const res = !n.decided ? 0 : n.nd ? 3 : (mk ? n.lost : n.won) ? 1 : 2;
      const exactDec = n.decided && !!(P.legVerdictAt(n) || n.decidedAt);
      const v = n.decided ? P.sourceVerdictAt(n) : null;
      const traded = !!(isTraded && isTraded(n));
      const paid = n.paid && !n.toClaim && (res === 1 || (res === 2 && !n.settled)) ? n.paid : null, held = res === 1 && n.toClaim;
      const claim = paid ? s(paid.t) : n.settled && !held ? s(n.settledAt) : 0, gone = !claim && n.toClaim === false && !(res === 1 ? traded : n.pcTraded);
      const code = res + (n.decided && !exactDec ? 4 : 0) + (v && !v.exact ? 8 : 0) + (mk ? 16 : 0) + (paid ? 32 : 0) + (gone ? 64 : 0);
      const row = [n.t, r4(mk ? n.cp : P.ownStake(n)), r4(mk ? P.makerPnl(n) : n.pnl), code, n.decided ? s(P.decidedAt(n)) : 0, v ? s(v.t) : 0, claim, traded ? 1 : 0];
      if (!mk && n.sponsored > 0) row.push(r4(n.sponsored));   // added at the end: a page from before it reads the row as it did
      return row;
    });
  };
  /** One P.taxRows row as {t, stakeW, pnlW, res ('open' | 'won' | 'lost' | 'void'), maker, claimable {t, exact},
   *  verdict {t, exact}, claim (ms or null), paid (the claim is its payout's own time), gone (no claim is known although
   *  the winning tokens are no longer the winner's), traded, and sponsored where a sponsor paid part of the stake}. */
  P.fromTaxRow = (r) => {
    const code = r[3] | 0, res = ['open', 'won', 'lost', 'void'][code & 3];
    return Object.assign({ t: r[0], stakeW: r[1], pnlW: r[2], res, maker: !!(code & 16), claimable: r[4] ? { t: r[4] * 1000, exact: !(code & 4) } : null, verdict: r[5] ? { t: r[5] * 1000, exact: !(code & 8) } : null, claim: r[6] ? r[6] * 1000 : null, traded: !!r[7] }, code & 32 ? { paid: true } : null, code & 64 ? { gone: true } : null, r[8] > 0 ? { sponsored: r[8] } : null);
  };
  /** Compact question row for the snapshot's question explorer. The source market's volume (USD, not wei): v24 / v7 its
   *  last 24 hours and 7 days; va all time, f24 / f7 the windows without low-odds trading, the figures Meridian's app shows
   *  (P.questionVolume). A row from before va / f24 / f7 has only v24 / v7. */
  P.compactQuestion = (c) => ({ id: c.conditionId, q: c.question, short: c.shortName, cat: c.category ? c.category.name : null, slug: c.category ? c.category.slug : null, tags: (c.tags || []).slice(0, 6), ep: c.estimatedPrice == null ? null : Number(c.estimatedPrice), oi: P.usd(c.openInterest), v24: Number(c.similarMarketVolume24h) || 0, v7: Number(c.similarMarketVolume7d) || 0,
    va: c.similarMarketVolume == null ? undefined : Number(c.similarMarketVolume) || 0, f24: c.similarMarketVolumeFiltered24h == null ? undefined : Number(c.similarMarketVolumeFiltered24h) || 0, f7: c.similarMarketVolumeFiltered7d == null ? undefined : Number(c.similarMarketVolumeFiltered7d) || 0,
    f1: c.similarMarketVolumeFiltered1h == null ? undefined : Number(c.similarMarketVolumeFiltered1h) || 0, f4: c.similarMarketVolumeFiltered4h == null ? undefined : Number(c.similarMarketVolumeFiltered4h) || 0,
    ev: c.conditionGroup && c.conditionGroup.externalEventId != null ? String(c.conditionGroup.externalEventId) : undefined,   // its match (the snapshot's matches)
    g: c.conditionGroup && c.conditionGroup.groupId != null ? String(c.conditionGroup.groupId) : undefined,   // its group (the Hot lists' groups)
    end: c.endTime ? c.endTime * 1000 : null, created: c.createdAt ? P.ms(c.createdAt) : null, settled: !!c.settled, yes: c.resolvedToYes, nd: !!c.nonDecisive, pub: c.isPublic == null ? null : !!c.isPublic, src: c.similarMarket && c.similarMarket.markets ? c.similarMarket.markets[0] : null });
  /** An open bet on a question (q.op in the snapshot) whose bettor sold all its tokens to market makers (x): paid out
   *  through the secondary market, the makers hold both sides and nobody else waits for its settlement. */
  P.cashedOut = (p) => p.x === 1;
  /** An unsettled question none of whose open bets is anyone's money still owed: each was cashed out to the makers, or is
   *  lost(p), a leg of it resolved against its bettor, which only a page knows that asked the source market
   *  (R.questionDead). Only the makers are waiting, so lists and counts leave it out. Unknown without the open bets. */
  P.questionDead = (q, lost = () => false) => !q.settled && !!(q.op && q.op.length) && q.op.every((p) => P.cashedOut(p) || lost(p));
  /** Money rides on a question: not settled on the exchange, with open bets on it or an escrow not claimed yet */
  P.atStake = (q) => !q.settled && (q.oi > 0 || q.b > 0 || q.b == null);
  /** An open question, by the one rule of the Questions page's Open tab, which every count of them goes by (Home, Data
   *  status): money rides on it, its listed end is not past at t, and it is not dead. */
  P.questionOpen = (q, t, dead = P.questionDead) => P.atStake(q) && !(q.end && q.end < t) && !dead(q);
  /** A question's source-market volume as Meridian's app shows it, from a live API row or a snapshot row
   *  (P.compactQuestion): all = all time (its market page's "… Vol"), d24 / d7 = the windows its list cards show sorted
   *  Hot / Top (the Filtered fields: its lists leave out low-odds trading by default, excludeLowOdds), h1 / h4 the
   *  shorter windows its Hot lists can sort by, raw24 / raw7 = the
   *  unfiltered windows the app never shows. null where the row does not carry the field (an older snapshot's rows have
   *  only raw24 / raw7; the snapshot's rows for questions it adds from open predictions have no volume at all). */
  P.questionVolume = (c) => {
    const num = (v) => (v == null || v === '' ? null : Number(v) || 0);
    return c && c.conditionId ? { all: num(c.similarMarketVolume), h1: num(c.similarMarketVolumeFiltered1h), h4: num(c.similarMarketVolumeFiltered4h), d24: num(c.similarMarketVolumeFiltered24h), d7: num(c.similarMarketVolumeFiltered7d), raw24: num(c.similarMarketVolume24h), raw7: num(c.similarMarketVolume7d) }
      : { all: num(c && c.va), h1: num(c && c.f1), h4: num(c && c.f4), d24: num(c && c.f24), d7: num(c && c.f7), raw24: num(c && c.v24), raw7: num(c && c.v7) };
  };
  /** Volume as Meridian's app writes it ("$12.35k Vol"): to the cent below $10,000, else two decimals with k, M, B or T
   *  ($2.72M, $12.35k); "—" when unknown. */
  P.fmtVol = (x) => {
    if (x == null || !Number.isFinite(Number(x))) return '—';
    const v = Number(x), a = Math.abs(v), sg = v < 0 ? '-' : '';
    if (a < 1e4) return sg + '$' + a.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const [d, u] = a >= 1e12 ? [1e12, 'T'] : a >= 1e9 ? [1e9, 'B'] : a >= 1e6 ? [1e6, 'M'] : [1e3, 'k'];
    return sg + '$' + (a / d).toFixed(2) + u;
  };
  P.compactTrade = (x) => { const tokens = P.usd(x.tokenAmount), paid = P.usd(x.price); return { t: x.executedAt * 1000, seller: String(x.seller || '').toLowerCase(), buyer: String(x.buyer || '').toLowerCase(), tokens, paid, px: tokens > 0 ? paid / tokens : null, tx: x.txHash, token: String(x.token || '').toLowerCase() }; };

  // ---------- searching a wallet's predictions (its Prediction history) ----------
  /** A text folded for searching, lower case and without accents (Mbappé finds mbappe), with each folded character's
   *  index in the original so a match can be marked where it is: { f, map }. */
  P.foldMap = (s) => {
    const t = String(s == null ? '' : s); let f = ''; const map = [];
    for (let i = 0; i < t.length; i++) for (const c of t[i].normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()) { f += c; map.push(i); }
    return { f, map };
  };
  P.fold = (s) => P.foldMap(s).f;
  /** A query's words, folded: "Trump  Tariffs" → ['trump', 'tariffs'] */
  P.searchWords = (q) => P.fold(q).split(/\s+/).filter(Boolean);
  /** What a prediction is found by: its legs' questions, categories and tags, its category and both wallets, folded */
  P.searchText = (n) => P.fold([].concat(...((n && n.picks) || []).map((k) => [k.q, k.short !== k.q ? k.short : null, k.cat].concat(k.tags || [])), n && n.cat, n && n.predictor, n && n.counterparty).filter(Boolean).join(' · '));
  /** Whether a folded text holds every word */
  P.hasWords = (folded, words) => words.every((w) => folded.includes(w));
  /** Where the words are in a text: [start, end) ranges of the original, in order and merged, to mark them */
  P.hitRanges = (s, words) => {
    if (!s || !words || !words.length) return [];
    const { f, map } = P.foldMap(s), r = [];
    for (const w of words) for (let i = f.indexOf(w); i >= 0; i = f.indexOf(w, i + 1)) r.push([map[i], map[i + w.length - 1] + 1]);
    r.sort((a, b) => a[0] - b[0]);
    const out = [];
    for (const x of r) { const last = out[out.length - 1]; if (last && x[0] <= last[1]) last[1] = Math.max(last[1], x[1]); else out.push(x.slice()); }
    return out;
  };
})();
