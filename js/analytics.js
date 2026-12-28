/* MeridianDataHub — account analytics: series building, interval stats, position stats, margin state */
(function () {
  const MD = window.MD; const U = MD.util; const A = MD.api;
  const AN = (MD.analytics = {});

  AN.INTERVALS = { '24h': U.DAY, '7d': 7 * U.DAY, '30d': 30 * U.DAY, all: Infinity };
  /** Resolution used for each interval's series. */
  AN.resFor = (interval) => ({ '24h': 'hour1', '7d': 'hour2', '30d': 'hour8', all: 'day1' }[interval] || 'day1');

  // every flow the archive's balance rows record, as running totals per token (outflows negative)
  const FLOWS = ['realizedPnl', 'tradingFee', 'realizedFunding', 'deposit', 'withdrawal', 'withdrawalFee', 'depositFee', 'conversionIn', 'conversionOut'];
  /**
   * Merge archive rows (balance per token, unrealized pnl per token, volume) into one series.
   * Every bucket: {t, balance, upnl, equity, realizedPnl, fee (trading fees paid, positive), posFee (mPerp position fees
   * paid, positive; negative on the account they are credited to), funding (signed, + received),
   * pnl (= realized − fee − posFee + funding), deposit, withdrawal (positive), volume,
   * appCum, grossUpnl, appPnl: Meridian's Trade Stats P&L at the bucket's end, appPnl = appCum + grossUpnl, where appCum
   * is the archive's cumulative realizedPnl + realizedFunding + tradingFee summed over the tokens (running totals, so the
   * series' first bucket carries everything before it) and grossUpnl the archive's unrealized PnL. AN.netOfUnsettled
   * leaves both alone: they stay on the app's basis (funding when settled, gross uPnL, no position fees)}
   */
  AN.buildSeries = function ({ balance = [], upnl = [], volume = [] }) {
    const m = new Map();
    const at = (t) => { let b = m.get(t); if (!b) { b = { t, balance: 0, upnl: 0, realizedPnl: 0, fee: 0, posFee: 0, funding: 0, deposit: 0, withdrawal: 0, wfee: 0, volume: 0, hasBalance: false }; m.set(t, b); } return b; };
    // The archive reports flows (realizedPnl, tradingFee, realizedFunding, deposit, withdrawal, fees) as
    // running totals per token; `balance` is the end-of-bucket level. Diff consecutive buckets per token.
    const byToken = U.groupBy(balance, (r) => r.tokenId || r.tokenAddress || 'x');
    for (const rows of Object.values(byToken)) {
      rows.sort((a, b) => a.time - b.time);
      let prev = null;
      for (const r of rows) {
        const b = at(r.time); b.hasBalance = true;
        const d = (k) => U.num(r[k]) - (prev ? U.num(prev[k]) : 0);
        b.balance += U.num(r.balance);
        b.realizedPnl += d('realizedPnl');
        b.fee += -d('tradingFee');
        b.funding += d('realizedFunding');
        b.deposit += d('deposit');
        b.withdrawal += -d('withdrawal') - d('withdrawalFee') - d('depositFee');
        b.wfee += -d('withdrawalFee') - d('depositFee');   // the fee part of the line above (an expense, unlike the transfer itself)
        // mPerp position fees leave the balance but the archive has no field for them: the part of the balance change no
        // listed flow explains (rounded to the archive's 9 decimals, so float noise on a large balance is not a fee)
        b.posFee += -Math.round((d('balance') - FLOWS.reduce((a, k) => a + d(k), 0)) * 1e9) / 1e9;
        prev = r;
      }
    }
    for (const r of upnl) { const b = at(r.time); b.upnl += U.num(r.unrealizedPnl); }
    for (const r of volume) { const b = at(r.time); b.volume += U.num(r.volumeUsd); }
    const rows = Array.from(m.values()).sort((a, b) => a.t - b.t);
    // carry balance forward across buckets that only had upnl/volume rows
    let lastBal = 0, cum = 0;
    for (const b of rows) {
      if (b.hasBalance) lastBal = b.balance; else b.balance = lastBal;
      b.pnl = b.realizedPnl - b.fee - b.posFee + b.funding; b.equity = b.balance + b.upnl;
      cum += b.realizedPnl - b.fee + b.funding;   // a token without a row in this bucket keeps its running total
      b.appCum = cum; b.grossUpnl = b.upnl; b.appPnl = cum + b.upnl;
    }
    return rows;
  };

  /** Fetch + build the series for a subaccount over [start, now]. Adds one prior bucket for deltas. With `charges`, also
   *  the funding charged since then (series.charges, for AN.netOfUnsettled; null when not asked for or not readable).
   *  With `positions` (A.positions rows, or a promise of them), also the mPerp position fees charged from where they can
   *  matter to it (AN.positionFeeFrom): series.posCharges {rows, from}, null when none can or they could not be read
   *  (AN.netLive takes both). late: the series comes back without waiting for either (a request per 71 hours of the
   *  account's life for the funding, a busy account's 153 windows of fees took about 9 s, all for figures the chart does not
   *  show by default); series.chargesLate and series.posChargesLate add them to it when read. caches: { funding, fees },
   *  what they keep between reads (o.cache). */
  AN.loadSeries = async function (sid, { start, resolution, signal, ttl, withVolume = true, charges = false, positions = null, late = false, caches = {} }) {
    const res = A.RES[resolution];
    const s = Math.max(0, Math.floor(start / res.ms) * res.ms - res.ms);
    const soft = (e) => { if (e && e.name === 'AbortError') throw e; return null; };   // unreadable: that part keeps the settled basis
    // read alongside the series: an account never charged a position fee asks nothing more
    const pf = positions ? Promise.resolve(positions).then((ps) => { const from = AN.positionFeeFrom(ps, s); return from == null ? null : A.positionFeeCharges(sid, from, { signal, ttl, cache: caches.fees, spans: AN.openSpans(ps, true) }).then((rows) => (rows ? { rows, from } : null)); }).catch(soft) : Promise.resolve(null);
    const cf = charges ? Promise.resolve(positions).catch(() => null).then((ps) => A.fundingCharges(sid, s, { signal, ttl, cache: caches.funding, spans: AN.openSpans(ps) })).catch(soft) : Promise.resolve(null);
    if (late) for (const p of [pf, cf]) p.catch(() => {});   // (theirs to handle only once the series is there)
    const [balance, upnl, volume, ch, pc] = await Promise.all([
      A.history('balance', sid, { start: s, resolution, signal, ttl }),
      A.history('unrealized-pnl', sid, { start: s, resolution, signal, ttl }),
      withVolume ? A.history('volume', sid, { start: s, resolution, signal, ttl }) : Promise.resolve([]),
      late ? null : cf, late ? null : pf,
    ]);
    const series = AN.buildSeries({ balance, upnl, volume });
    series.charges = ch; series.posCharges = pc;
    // late: the charges follow the series (chargesPending until the funding's are read, or could not be)
    if (late) {
      series.chargesPending = charges;
      series.chargesLate = cf.then((x) => { series.charges = x; series.chargesPending = false; return x; });
      series.posChargesLate = pf.then((x) => { series.posCharges = x; return x; });
    }
    return series;
  };

  /** mPerps (the isolated markets: XAU, XAG, SPY, QQQ) charge a position fee. They opened on 16 Sep 2026: the archive
   *  holds no position-fee charge before that. */
  AN.POSITION_FEE_START = Date.UTC(2026, 8, 16);
  /**
   * Where the position-fee charges must be read from (A.positionFeeCharges) to net a series whose first bucket starts at
   * s0 (AN.netOfUnsettled): the opening of the first position that was ever charged a fee and was still open at s0 or
   * opened after it. No earlier charge can be owed at a bucket from s0 on (a position closed before s0 settled its fees
   * at its close), and before that opening nothing is owed. Null when no position qualifies: nothing to read.
   * positions: A.positions rows. A list cut short (positions.truncated) can lack an older one, so then, with one
   * qualifying in it or a fee owed now (owedNow: Σ positionFeeUsd of the open positions), it is s0.
   */
  AN.positionFeeFrom = function (positions, s0, owedNow) {
    let from = null;
    for (const p of positions || []) {
      if (!(U.num(p.positionFeeAccruedUsd) + U.num(p.positionFeeUsd) > 0)) continue;   // never charged one
      if (U.num(p.size) === 0 && U.num(p.updatedAt) < s0) continue;                     // closed (and settled) before s0
      const c = U.num(p.createdAt); if (from == null || c < from) from = c;
    }
    if (positions && positions.truncated && (from != null || U.num(owedNow) > 0.005)) from = s0;
    return from == null ? null : Math.max(from, U.num(s0), AN.POSITION_FEE_START);
  };

  /** When the account's positions were open (fees: only those ever charged an mPerp position fee): [[from, to]], to null while one
   *  is, an hour more at both ends. Outside these the archive has no charge to list, so A.fundingCharges and
   *  A.positionFeeCharges leave those windows out. null, every window is read: the list is not there, empty, or cut short (an older position may be missing) */
  AN.openSpans = (positions, fees) => (!Array.isArray(positions) || !positions.length || positions.truncated ? null : positions.filter((p) => !fees || U.num(p.positionFeeAccruedUsd) + U.num(p.positionFeeUsd) > 0)
    .map((p) => [U.num(p.createdAt) - U.HOUR, U.num(p.size) !== 0 ? null : U.num(p.updatedAt) + U.HOUR]));

  /** The archive's unrealized PnL leaves out funding charged to open positions but not yet settled into the balance
   *  (Meridian settles it when a position is increased, reduced or closed); the live figures subtract it. This puts every
   *  bucket on that basis: owed at a bucket's end = owed now − charges after it − funding settled after it. Adds
   *  fundingCharged per bucket (+ = received, like funding). Returns a new series marked netted, or the series as it is
   *  when there are no charges.
   *  pf: the mPerp position fees, which the live figures subtract the same way (positionFeeUsd): {charges
   *  (A.positionFeeCharges rows), owed (Σ positionFeeUsd now), from (AN.positionFeeFrom)}, or null. Without them every
   *  interval would end at a uPnL net of all the fees owed now and start at one net of none, booking fees charged days
   *  before it began. Netted alike: owed at a bucket's end = owed now − charged after it + settled after it (the
   *  buckets' posFee). A position fee is a cost to both sides, so nothing is ever owed to the account and the running
   *  figure stops at 0 (the exchange's account, credited every fee, has them as negative posFee); a bucket that ends by
   *  `from` owes nothing (no position charged one had opened). Adds posFeeCharged per bucket (+ = paid, like posFee:
   *  what the bucket's PnL books, settled in it plus the change in what is owed) and marks the series posNetted. */
  AN.netOfUnsettled = function (series, charges, unsettledNow, bucketMs, pf) {
    const pfOk = !!(pf && pf.charges);
    if ((!charges && !pfOk) || !series || !series.length) return series;
    const out = series.map((b) => Object.assign({}, b));
    if (charges) {
      const ch = charges.map((c) => [U.num(c.time), U.num(c.fundingCharge)]).sort((a, b) => a[0] - b[0]);
      let owed = U.num(unsettledNow), i = ch.length - 1;
      for (let k = out.length - 1; k >= 0; k--) {
        const b = out[k];
        while (i >= 0 && ch[i][0] >= b.t + bucketMs) owed -= ch[i--][1];   // charged after this bucket ended
        b.upnl -= owed; b.equity -= owed;
        let inside = 0; while (i >= 0 && ch[i][0] >= b.t) inside += ch[i--][1];
        b.fundingCharged = -inside;
        owed -= inside + b.funding;   // at the bucket's start: less what was charged in it and what settled in it (+ received)
      }
      out.netted = true;
    }
    if (pfOk) {
      const ch = pf.charges.map((c) => [U.num(c.time), U.num(c.positionFeeCharge)]).sort((a, b) => a[0] - b[0]);
      const from = U.num(pf.from), owedEnd = new Array(out.length);
      let owed = U.num(pf.owed), i = ch.length - 1;
      for (let k = out.length - 1; k >= 0; k--) {
        const b = out[k];
        while (i >= 0 && ch[i][0] >= b.t + bucketMs) owed -= ch[i--][1];   // charged after this bucket ended
        owed = b.t + bucketMs <= from ? 0 : Math.max(0, owed);
        b.upnl -= owed; b.equity -= owed; owedEnd[k] = owed;
        let inside = 0; while (i >= 0 && ch[i][0] >= b.t) inside += ch[i--][1];
        owed -= inside - (b.posFee || 0);   // at the bucket's start: less what was charged in it, plus what settled in it
      }
      const start0 = out[0].t <= from ? 0 : Math.max(0, owed);   // owed at the first bucket's start (nothing before `from`)
      for (let k = 0; k < out.length; k++) out[k].posFeeCharged = (out[k].posFee || 0) + owedEnd[k] - (k ? owedEnd[k - 1] : start0);
      out.posNetted = true;
    }
    return out;
  };

  /** A series from AN.loadSeries on the live figures' basis (AN.accountState's equity and net uPnL): every bucket net of
   *  the funding and the mPerp position fees owed at its end, as far as their charges could be read. */
  AN.netLive = (series, acct, bucketMs) => (!series ? series : AN.netOfUnsettled(series, series.charges, acct.unsettledFunding, bucketMs,
    series.posCharges ? { charges: series.posCharges.rows, owed: acct.unsettledPositionFee, from: series.posCharges.from } : null));

  /**
   * Stats over buckets with t >= start. live: {upnl, equity} for the current moment (optional).
   */
  AN.intervalStats = function (series, start, live, bucketMs) {
    const inRange = series.filter((b) => b.t >= start);
    const before = series.filter((b) => b.t < start);
    const prev = before.length ? before[before.length - 1] : null;
    const upnlStart = prev ? prev.upnl : 0;
    const eqStart = prev ? prev.equity : 0;
    let realized = 0, fees = 0, posFees = 0, funding = 0, volume = 0, deposits = 0, withdrawals = 0;
    for (const b of inRange) { realized += b.pnl; fees += b.fee; posFees += b.posFee || 0; funding += b.funding; volume += b.volume; deposits += b.deposit; withdrawals += b.withdrawal; }
    // funding charged inside the interval (+ = received), known once AN.netOfUnsettled has put the series on that basis;
    // likewise the mPerp position fees charged inside it (+ = paid): those its PnL books, settled or still owed
    const fundingCharged = series.netted ? U.sum(inRange, (b) => b.fundingCharged || 0) : null;
    const posFeesCharged = series.posNetted ? U.sum(inRange, (b) => b.posFeeCharged || 0) : null;
    const last = inRange.length ? inRange[inRange.length - 1] : prev;
    const upnlEnd = live && live.upnl != null ? live.upnl : last ? last.upnl : 0;
    const pnl = realized + (upnlEnd - upnlStart);
    // Drawdown on a flow-adjusted curve (deposits/withdrawals removed → trading losses only).
    // ddUsd = loss since the high-water mark, in dollars.
    const bm = bucketMs || U.DAY; const nowT = U.now();
    // archive rows carry end-of-bucket values under the bucket's start: each point sits at the bucket's end (the one in progress at now)
    const curve = [{ t: prev ? Math.max(start, prev.t + bm) : start, v: eqStart, eq: eqStart }];
    let acc = eqStart, pu = upnlStart;
    for (const b of inRange) { acc += b.pnl + (b.upnl - pu); pu = b.upnl; curve.push({ t: Math.min(b.t + bm, nowT), v: acc, eq: b.equity }); }
    if (live && live.upnl != null && live.equity != null) {
      const p = { t: nowT, v: acc + (live.upnl - pu), eq: live.equity };
      const lastB = inRange[inRange.length - 1];
      if (lastB && lastB.t + bm > nowT) curve[curve.length - 1] = p; else curve.push(p);   // the bucket in progress is replaced by the live figure: one point per moment
    }
    let peak = -Infinity, ddUsd = 0;
    for (const p of curve) { if (p.v > peak) peak = p.v; const d = peak - p.v; if (d > 0.005 && d > ddUsd) ddUsd = d; }
    // ddPct on a time-weighted return index: each bucket's gain on the capital it had (equity at its start plus that
    // bucket's deposits), compounded, so money moving in or out changes neither the index nor the drawdown. The old
    // base (equity at the trough + the loss) went to zero when an account lost a little and then withdrew the rest,
    // which read as a 100 % drawdown.
    // The same returns make the Sharpe below: on the equity at the bucket's start alone, a day that began with $76 and took
    // in $9,996 before losing $956 counted as −1,259 %, and profitable accounts showed a negative Sharpe.
    let idx = 1, idxPeak = 1, ddPct = 0, capEq = eqStart, capUp = upnlStart;
    const step = (gain, deposit, eqAfter) => {
      const base = capEq + (deposit || 0), ret = base > 1 ? gain / base : null;
      if (ret != null) { idx *= Math.max(0, 1 + ret); if (idx > idxPeak) idxPeak = idx; const dd = (1 - idx / idxPeak) * 100; if (dd > ddPct) ddPct = dd; }
      capEq = eqAfter; return ret;
    };
    const rets = [];
    for (const b of inRange) { const r = step(b.pnl + (b.upnl - capUp), b.deposit, b.equity); if (r != null) rets.push(r); capUp = b.upnl; }
    if (live && live.upnl != null && live.equity != null) step(live.upnl - capUp, 0, live.equity);
    // Sharpe from a handful of returns, or from a day or two of them, is noise (AN.sharpeError), so it needs at least 10
    // returns that cover AN.SHARPE_DAYS days: never for 24h. Buckets follow AN.resFor (1 h for 24h, 2 h for 7d, 8 h for 30d,
    // 1 day for all-time) on every page.
    let sharpe = null;
    const nz = rets.filter((r) => r !== 0), per = bucketMs || U.DAY;
    if (rets.length >= 10 && nz.length >= 3 && rets.length * per >= AN.SHARPE_DAYS * U.DAY) {
      const mean = rets.reduce((a, x) => a + x, 0) / rets.length;
      const sd = Math.sqrt(rets.reduce((a, x) => a + (x - mean) * (x - mean), 0) / (rets.length - 1));
      if (sd > 0) sharpe = (mean / sd) * Math.sqrt((365 * U.DAY) / per);
    }
    const capital = Math.max(eqStart, 0) + deposits;
    const roi = capital > 1 ? (pnl / capital) * 100 : null;
    return { pnl, realized, fees, posFees, posFeesCharged, funding, fundingCharged, volume, deposits, withdrawals, upnlStart, upnlEnd, eqStart, ddUsd, ddPct, sharpe, roi, buckets: inRange.length, curve };
  };

  /** The fewest days of returns a Sharpe is worked out from (AN.intervalStats). */
  AN.SHARPE_DAYS = 5;
  /** One account's orders and positions for the dashboard's maps: { ok, pending, positions, working, balances }. ok: every
   *  read worked; a part that could not be read is empty, and the account must not count as checked. */
  AN.readExits = async function (sid, o) {
    let ok = true;
    const read = (p) => p.catch((e) => { if (e && e.name === 'AbortError') throw e; ok = false; return []; });
    const pending = await read(A.pendingOrders(sid, o)), positions = await read(A.openPositions(sid, o));
    const working = positions.length || pending.length ? await read(A.openOrders(sid, o)) : [];
    // the balances give each position its liquidation price (its margin pool's equity against its maintenance margin)
    const balances = positions.length ? await read(A.balances(sid, o)) : [];
    return { ok, pending, positions, working, balances };
  };
  /**
   * What those do at which price, one row per level: every TP and SL of its positions, every stop that opens or adds to
   * one, and each position's liquidation (LIQ: where the exchange closes it, trigPrice; bk: where its margin is gone and
   * the liquidator takes it over, AN.bankruptcyPrice; none without balances). flow: closing a long (its TP, SL or
   * liquidation) sells, closing a short buys; an entry stop buys or sells as it opens. sa: { id, account }; r: AN.readExits;
   * mark(product) → its mark price.
   */
  AN.accountLevels = function (sa, r, { ref, mark }) {
    if (!r.pending.length && !r.positions.length) return [];
    const px = {}; for (const p of r.positions) { const prod = ref.byId[p.productId]; px[p.productId] = { oraclePrice: prod ? mark(prod) : 0 }; }
    const st = AN.accountState({ balances: r.balances, positions: r.positions, ref, prices: px });
    AN.attachStops(st.positions, r.working.concat(r.pending));
    const used = new Set(), out = [];
    const add = (l) => out.push(Object.assign(l, { flow: (l.kind === 'ENTRY') === (l.posSide === 'long') ? 'buy' : 'sell', account: sa.account, sid: sa.id }));
    for (const p of st.positions) {
      const posSide = p.long ? 'long' : 'short', pos = sa.id + '|' + p.p.productId, posQty = p.abs;   // its exits share it (AN.stopFires counts it once)
      for (const [kind, list] of [['TP', p.tp], ['SL', p.sl]]) for (const e of list) {
        used.add(e.order.id); const qty = e.qty == null ? p.abs : e.qty;
        add({ productId: p.p.productId, price: e.price, kind, posSide, qty, usd: qty * e.price, mech: e.kind, trigger: e.trigger, oco: e.oco, pos, posQty });
      }
      if (r.balances.length && p.trigPrice > 0) add({ productId: p.p.productId, price: p.trigPrice, kind: 'LIQ', posSide, qty: p.abs, usd: p.abs * p.trigPrice, mech: 'liq', pos, posQty, bk: AN.bankruptcyPrice(p) });
    }
    for (const od of r.pending) {   // stops that open or add to a position
      if (used.has(od.id) || od.reduceOnly || od.close) continue;
      const qty = U.num(od.quantity), price = U.num(od.stopPrice); if (!(qty > 0 && price > 0)) continue;
      add({ productId: od.productId, price, kind: 'ENTRY', posSide: String(od.side) === '0' ? 'long' : 'short', qty, usd: qty * price, mech: 'stop', trigger: AN.orderMeta(od).trigger, oco: false });
    }
    return out;
  };

  /**
   * One market's live order book from its L2Book messages (m.data: t, pt, a and b as [price, size]). The first message
   * after a (re)subscribe is the whole book, up to 100 levels a side; each later one carries the levels that changed, its pt
   * the previous message's t. One that does not chain means an update was missed: its levels go over the book kept, and
   * `behind` stays set until a whole book has come, so that the page asks for one (it used to forget a miss within 10 s of
   * the last time it asked).
   */
  AN.liveBook = function () {
    const b = { bids: new Map(), asks: new Map(), last: null, behind: false, loaded: false };
    b.restart = () => { b.last = null; };   // subscribed again: the next message is whole
    b.clear = () => { b.bids.clear(); b.asks.clear(); b.last = null; b.behind = b.loaded = false; };
    b.apply = (d) => {
      if (b.last == null) { b.bids.clear(); b.asks.clear(); b.behind = false; } else if (d.pt !== b.last) b.behind = true;
      b.last = d.t; b.loaded = true;
      for (const [side, rows] of [[b.asks, d.a], [b.bids, d.b]]) for (const [p, q] of rows || []) { const n = U.num(q); if (n === 0) side.delete(U.num(p)); else side.set(U.num(p), n); }
    };
    return b;
  };

  /** Pages of 200 positions (the newest first) behind an account's win rate, style and counts, in the snapshot, on the
   *  account page and in its cards alike: with fewer on one of them the same account had two win rates. */
  AN.POS_PAGES = 25;
  /** The standard error of an annualized Sharpe over interval iv for an account created at createdAt: about √(365 ÷ days
   *  covered), whatever the bucket size (19 for one day, 7 for seven, 1 for a year). */
  AN.sharpeError = (iv, createdAt, now = U.now()) => {
    const age = U.num(createdAt) > 0 ? (now - U.num(createdAt)) / U.DAY : Infinity, win = AN.INTERVALS[iv] ? AN.INTERVALS[iv] / U.DAY : Infinity;
    const days = Math.min(age, win); return Number.isFinite(days) && days > 0 ? Math.sqrt(365 / days) : null;
  };
  /** Whether a Sharpe says more than chance: at least two standard errors from zero. Pages colour it only then. */
  AN.sharpeStands = (v, iv, createdAt, now) => { const e = AN.sharpeError(iv, createdAt, now); return v != null && (e == null || Math.abs(v) >= 2 * e); };

  /** A flow-adjusted cumulative PnL curve (intervalStats' `curve`) as at most `max` [unix seconds, USD] pairs from 0,
   *  evenly thinned with the last point kept: small enough to ship in the leaderboard snapshot. */
  AN.compactCurve = (curve, max = 60) => {
    if (!curve || curve.length < 2) return null;
    const base = curve[0].v; const n = curve.length; const out = [];
    const step = Math.max(1, (n - 1) / (max - 1));
    for (let f = 0; f < n - 1; f += step) { const p = curve[Math.round(f)]; out.push([Math.round(p.t / 1000), Math.round((p.v - base) * 100) / 100]); }
    const last = curve[n - 1]; out.push([Math.round(last.t / 1000), Math.round((last.v - base) * 100) / 100]);
    return out;
  };

  // ---------- Meridian's own figures (its app's Trade Stats) ----------
  /** The window Meridian's Trade Stats reads for an interval (its archiveHelpers): 24h the hourly series from the start of
   *  the hour 24 hours ago; 7D and 30D the daily series from the start of the hour 7 or 30 days ago, which the archive
   *  answers with the whole UTC day holding that moment; All the daily series since the subaccount was created.
   *  {from: its first bucket's start, unit: the app's bucket, all} */
  AN.appWindow = (interval, createdAt, now = U.now()) => {
    const sOH = Math.floor(now / U.HOUR) * U.HOUR;
    if (interval === '24h') return { from: sOH - U.DAY, unit: U.HOUR, all: false };
    const n = { '7d': 7, '30d': 30 }[interval];
    if (n) return { from: Math.floor((sOH - n * U.DAY) / U.DAY) * U.DAY, unit: U.DAY, all: false };
    return { from: Math.floor(U.num(createdAt) / U.DAY) * U.DAY, unit: U.DAY, all: true };
  };
  /** Where a series must start to hold both the site's window (AN.startFor) and Meridian's (AN.appWindow). */
  AN.seriesStart = (interval, createdAt) => Math.min(AN.startFor(interval, createdAt), AN.appWindow(interval, createdAt).from);

  /**
   * An interval's PnL, volume and ROI as Meridian's Trade Stats shows them, from a series of AN.loadSeries (its appPnl per
   * bucket: cumulative realized PnL + funding settled + trading fees, + the archive's gross unrealized PnL; position fees
   * not in it). PnL = the value now − the value at the end of the window's first app bucket (the first one the series
   * has, as the app takes the first row the archive returns); all time the value now. Volume = every bucket of the
   * window, the first one whole; all time o.volumeAll (the archive's total-volume, as the app) when given.
   * The series may be finer than the app's buckets (hourly, 2- or 8-hourly for days): they nest in them.
   * o: {createdAt, bucketMs (the series'), live: {grossUpnl} (the open positions' unrealized PnL now: the value now takes
   * it in place of the archive's last, which follows it within minutes), volumeAll, now}.
   * ROI = PnL ÷ (equity, balance + gross uPnL, at the PnL's start + deposits after it), as AN.intervalStats on its own.
   * curve: [{t, v (PnL since the start), level (the app's running total)}] from the start to now, each point at its
   * bucket's end and the bucket in progress replaced by now; bars: [{t (a bucket's start), v (the change in it)}], the
   * app's bar view, adding up to pnl. Null without a bucket in or before the window.
   */
  AN.appStats = function (series, interval, o = {}) {
    const now = o.now || U.now(), bm = o.bucketMs || U.DAY;
    const w = AN.appWindow(interval, o.createdAt, now);
    const s = (series || []).filter((b) => b.appPnl != null);
    const rows = s.filter((b) => b.t >= w.from);
    const before = s.filter((b) => b.t < w.from);
    if (!rows.length && !before.length) return null;
    // the end of the app's first bucket: the one holding the series' first bucket of the window
    const firstEnd = rows.length ? w.from + (Math.floor((rows[0].t - w.from) / w.unit) + 1) * w.unit : w.from;
    const baseRow = w.all ? null : s.filter((b) => b.t < firstEnd).pop() || null;
    const base = baseRow ? baseRow.appPnl : 0;
    const lastRow = rows.length ? rows[rows.length - 1] : before[before.length - 1];
    const gross = o.live && o.live.grossUpnl != null && Number.isFinite(o.live.grossUpnl) ? o.live.grossUpnl : lastRow.grossUpnl;
    const end = lastRow.appCum + gross;
    const pnl = end - base;
    const volume = w.all && o.volumeAll != null ? U.num(o.volumeAll) : U.sum(rows, (b) => b.volume || 0);
    const after = w.all ? rows : rows.filter((b) => b.t >= firstEnd);
    const eqStart = baseRow ? baseRow.balance + baseRow.grossUpnl : 0;
    const deposits = U.sum(after, (b) => b.deposit || 0) + (w.all ? U.sum(before, (b) => b.deposit || 0) : 0);
    const capital = Math.max(eqStart, 0) + deposits;
    const roi = capital > 1 ? (pnl / capital) * 100 : null;
    const t0 = w.all ? Math.max(w.from, Math.min(U.num(o.createdAt) || w.from, rows.length ? rows[0].t : w.from)) : firstEnd;
    const curve = [{ t: t0, v: 0, level: base }], bars = [];
    let prev = base;
    for (const b of after) { curve.push({ t: Math.min(b.t + bm, now), v: b.appPnl - base, level: b.appPnl }); bars.push({ t: b.t, v: b.appPnl - prev }); prev = b.appPnl; }
    const p = { t: now, v: pnl, level: end };
    const lastB = after[after.length - 1];
    // the bucket in progress gives way to now; the change since the last bucket's end goes on it, or on now's bucket
    if (lastB && lastB.t + bm > now) { curve[curve.length - 1] = p; bars[bars.length - 1].v += end - lastB.appPnl; }
    else { curve.push(p); bars.push({ t: Math.floor(now / bm) * bm, v: end - prev }); }
    return { pnl, volume, roi, eqStart, deposits, from: w.from, pnlFrom: w.all ? t0 : firstEnd, base, end, curve, bars };
  };

  AN.styleFromDuration = (ms) => (ms == null ? '—' : ms < U.HOUR ? 'Scalper' : ms < U.DAY ? 'Intraday' : ms < 7 * U.DAY ? 'Swing' : 'Long-term');

  /** Position-level stats. Closed positions are those with size 0 and some decrease. */
  AN.positionStats = function (positions, ref) {
    const closed = [], open = [];
    for (const p of positions) {
      const size = U.num(p.size);
      const net = U.num(p.realizedPnl) - U.num(p.feesAccruedUsd) - U.num(p.fundingAccruedUsd) - U.num(p.positionFeeAccruedUsd);
      const vol = U.num(p.totalIncreaseNotional) + U.num(p.totalDecreaseNotional);
      const row = { p, net, gross: U.num(p.realizedPnl), vol, duration: U.num(p.updatedAt) - U.num(p.createdAt), long: String(p.side) === '0', ticker: (ref && ref.byId[p.productId] && ref.byId[p.productId].displayTicker) || p.productId };
      if (size === 0 && U.num(p.totalDecreaseQuantity) > 0) closed.push(row); else if (size !== 0) open.push(row);
    }
    const wins = closed.filter((c) => c.net > 0), losses = closed.filter((c) => c.net < 0);
    const sumW = U.sum(wins, (c) => c.net), sumL = U.sum(losses, (c) => c.net);
    const byMarket = {};
    for (const c of closed.concat(open)) {
      const k = c.ticker; const b = byMarket[k] || (byMarket[k] = { ticker: k, count: 0, closed: 0, wins: 0, pnl: 0, vol: 0, longs: 0 });
      b.count++; b.vol += c.vol; if (c.long) b.longs++;
      if (c.p && U.num(c.p.size) === 0) { b.closed++; b.pnl += c.net; if (c.net > 0) b.wins++; }
    }
    const durations = closed.map((c) => c.duration).filter((d) => d >= 0);
    const avgDur = durations.length ? U.sum(durations) / durations.length : null;
    return {
      closed, open, count: positions.length,
      wins: wins.length, losses: losses.length,
      winRate: closed.length ? (wins.length / closed.length) * 100 : null,
      profitFactor: sumL < 0 ? sumW / -sumL : wins.length ? Infinity : null,
      avgWin: wins.length ? sumW / wins.length : null, avgLoss: losses.length ? sumL / losses.length : null,
      largestWin: wins.length ? Math.max(...wins.map((c) => c.net)) : null, largestLoss: losses.length ? Math.min(...losses.map((c) => c.net)) : null,
      totalNet: U.sum(closed, (c) => c.net), totalVol: U.sum(closed.concat(open), (c) => c.vol),
      avgDuration: avgDur, style: AN.styleFromDuration(avgDur),
      longs: closed.concat(open).filter((c) => c.long).length, shorts: closed.concat(open).filter((c) => !c.long).length,
      liquidated: positions.filter((p) => p.isLiquidated).length,
      byMarket: Object.values(byMarket).sort((a, b) => b.vol - a.vol),
      expectancy: closed.length ? U.sum(closed, (c) => c.net) / closed.length : null,
    };
  };

  /** Meridian's margin ratio: maintenance margin ÷ equity, the pool (or account) liquidated at 1. 0 with no margin held,
   *  1 at an equity of 0 or less, as the app computes it (it shows "100%+" from 1 on). */
  AN.marginRatio = (mm, equity) => (!(mm > 0) ? 0 : !(equity > 0) ? 1 : mm / equity);

  /** A market's margins and the leverage Meridian's app offers on it, as its app works them out (getProductMargin, read in
   *  its code 2026-10-21): the leverage is 1 ÷ the open-market initial margin, rounded down (BTC: 2 % → 50×, while the
   *  product's maxLeverage says 100: the app falls back on that only without an initial margin; a field it cannot read
   *  makes it 1×); an isolated market whose closed-market initial margin is higher uses that while it is closed (QQQ:
   *  1 % → 100× open, 4 % → 25× closed). The maintenance margin is the product's own, else 1 ÷ (2 × maxLeverage).
   *  { im, lev, imClosed, levClosed (null when the same), mm } */
  AN.productMargin = (p) => {
    const ratio = (v) => { if (v == null || v === '') return undefined; const n = Number(v); return n > 0 && n <= 1 ? n : 1; };   // 1: unreadable, the app's 1×
    const levOf = (r) => Math.max(1, Math.floor(1 / r + 1e-9));
    const maxLev = U.num(p && p.maxLeverage) || 1;
    const open = ratio(p && p.openMarketInitialMargin);
    const im = open !== undefined ? open : 1 / maxLev, lev = open !== undefined ? levOf(open) : maxLev;
    const closed = ratio(p && p.closedMarketInitialMargin);
    const shut = p && p.marginMode === 'ISOLATED' && closed !== undefined && closed > im ? closed : null;
    const mmField = ratio(p && p.maintenanceMargin);
    return { im, lev, imClosed: shut, levClosed: shut ? levOf(shut) : null, mm: mmField !== undefined ? mmField : 1 / (2 * maxLev) };
  };

  /** The largest order Meridian's app lets one place on a market (its Market Configuration's Max Order Size, read in its
   *  code and on its panel 2026-10-21): 10 % of the market's max position value (maxOrderNotionalRatio, its config's default)
   *  at the price, to the lot below, never below the smallest order nor above the exchange's own per-order limit
   *  (maxQuantity: BTC 25, while 10 % of $2M at $82,900 is 2.41254 BTC); without a price, that limit. */
  AN.MAX_ORDER_NOTIONAL_RATIO = 0.1;
  AN.appMaxOrder = (p, price) => {
    const maxQ = U.num(p && p.maxQuantity), minQ = U.num(p && p.minQuantity), lot = U.num(p && p.lotSize), cap = U.num(p && p.maxPositionNotionalUsd) * AN.MAX_ORDER_NOTIONAL_RATIO;
    if (!(price > 0) || !(cap > 0)) return maxQ;
    let q = cap / price; if (lot > 0) q = Math.floor(q / lot + 1e-9) * lot;
    return Math.min(maxQ > 0 ? maxQ : Infinity, Math.max(q, minQ));
  };
  /** The prices Meridian's app accepts in an order (its price check: "Enter … to … in steps of …"): from the min price (at
   *  least one tick) to one tick under the max price, which it does not accept itself. { lo, hi } */
  AN.appPriceRange = (p) => {
    const tick = U.num(p && p.tickSize) || 0, lo = Math.max(U.num(p && p.minPrice), tick), mx = U.num(p && p.maxPrice);
    const dp = (String((p && p.tickSize) || '').split('.')[1] || '').length, r = (x) => Number(x.toFixed(dp));
    return { lo: tick > 0 ? r(Math.ceil(lo / tick - 1e-9) * tick) : lo, hi: tick > 0 ? r(Math.floor(mx / tick + 1e-9) * tick - tick) : mx };
  };

  /**
   * Live margin state from balances + open positions + prices. Mirrors the app's pool maths:
   * pool equity = balance + Σ(uPnL − unapplied funding − unapplied position fee);
   * maintenance = Σ notional × (the product's maintenance margin, 1/(2·maxLeverage) on every market so far, + takerFee);
   * liq price solved per position.
   */
  AN.accountState = function ({ balances = [], positions = [], ref, prices = {} }) {
    const pools = {};
    for (const b of balances) {
      const key = String(b.tokenAddress).toLowerCase();
      // available as the app reads it: never below 0. A pool whose losses exceed its free margin reports a negative figure,
      // and summed raw it took that from the other pools' (−$2,175.58 isolated plus $75.96 cross showed −$2,099.62)
      pools[key] = { key, name: b.tokenName, balance: U.num(b.amount), available: Math.max(0, U.num(b.available)), used: U.num(b.totalUsed), upnl: 0, grossUpnl: 0, mm: 0, notional: 0, positions: [] };
    }
    const rows = [];
    for (const p of positions) {
      const prod = ref && ref.byId[p.productId]; if (!prod) continue;
      const key = String(prod.quoteTokenAddress).toLowerCase();
      const pool = pools[key] || (pools[key] = { key, name: prod.quoteTokenName, balance: 0, available: 0, used: 0, upnl: 0, grossUpnl: 0, mm: 0, notional: 0, positions: [] });
      const size = U.num(p.size); const abs = Math.abs(size);
      const px = prices[p.productId]; const mark = px ? U.num(px.oraclePrice) : 0;
      const entry = abs > 0 ? U.num(p.cost) / abs : 0;
      const upnlApi = U.num(p.unrealizedPnl);
      const upnl = mark > 0 && entry > 0 ? size * (mark - entry) : upnlApi;
      const net = upnl - U.num(p.fundingUsd) - U.num(p.positionFeeUsd);
      const notional = abs * (mark || entry);
      const pm = AN.productMargin(prod), lev = pm.lev;   // the leverage the app offers: its initial margin, for the return on it
      const k = pm.mm + U.num(prod.takerFee);
      const mm = notional * k;
      // pnlPct: Meridian's P&L % beside its P&L (upnl, gross): the price move since the entry, a fall for a short, in percent;
      // no leverage, funding or fees in it
      const pnlPct = mark > 0 && entry > 0 ? ((mark - entry) / entry) * (size > 0 ? 100 : -100) : null;
      const row = { p, prod, ticker: prod.displayTicker, size, abs, long: size > 0, mark, entry, upnl, net, pnlPct, notional, mm, k, mmr: pm.mm, trigPrice: null, lev, im: pm.im, pool, funding: U.num(p.fundingUsd), positionFee: U.num(p.positionFeeUsd), realized: U.num(p.realizedPnl), roe: null, liqPrice: null, distPct: null, leverage: null };
      pool.upnl += net; pool.grossUpnl += upnl; pool.mm += mm; pool.notional += notional; pool.positions.push(row); rows.push(row);
    }
    let equity = 0, balance = 0, upnl = 0, grossUpnl = 0, notional = 0, used = 0, available = 0, mmTotal = 0;
    const poolList = Object.values(pools);
    // the price at which a position's pool falls to its maintenance margin, the other positions held at their marks; k: the
    // margin per dollar of notional, eq: the pool's equity left for this position
    const liqAt = (r, eq, k) => Math.max(0, r.long ? (r.mark - eq / r.abs) / (1 - k) : (r.mark + eq / r.abs) / (1 + k));
    for (const pool of poolList) {
      pool.equity = pool.balance + pool.upnl;
      const mm0 = U.sum(pool.positions, (r) => r.notional * r.mmr);
      pool.marginRatio = pool.mm > 0 ? AN.marginRatio(pool.mm, pool.equity) : null;   // null: no position, nothing held
      pool.leverage = pool.equity > 0 ? pool.notional / pool.equity : null;
      for (const r of pool.positions) {
        const eqFor = pool.equity - pool.mm + r.mm;
        if (r.abs > 0 && r.mark > 0) {
          // liqPrice: Meridian's app counts the taker fee into the maintenance margin, so its figure is a touch early.
          // trigPrice: the exchange liquidates at the maintenance margin alone (60 of 60 liquidations of December 2026)
          r.liqPrice = liqAt(r, eqFor, r.k);
          r.trigPrice = liqAt(r, pool.equity - mm0 + r.notional * r.mmr, r.mmr);
          r.distPct = eqFor <= r.mm ? 0 : Math.abs((r.liqPrice - r.mark) / r.mark) * 100;
        }
        const margin = r.notional * r.im;   // its initial margin at the leverage the app offers (the open-market figure)
        r.roe = margin > 0 ? (r.net / margin) * 100 : null;
        r.leverage = pool.equity > 0 ? r.notional / pool.equity : null;
      }
      equity += pool.equity; balance += pool.balance; upnl += pool.upnl; grossUpnl += pool.grossUpnl; notional += pool.notional; used += pool.used; available += pool.available; mmTotal += pool.mm;
    }
    // upnl: the site's net figure (what counts in equity); grossUpnl: Meridian's "Unrealized P&L", Σ (oracle − entry) ×
    // size with no funding or fees (its Trade Equity still takes the unsettled ones off, as equity here does).
    // unsettledFunding / unsettledPositionFee: the open positions' funding and mPerp position fees not yet in the balance
    // (fundingUsd, positionFeeUsd; + = paid), for AN.netOfUnsettled. leverage as Meridian's app ("Trade Account
    // Leverage"): notional ÷ the pools' balance, not equity (its tooltip says equity; its code divides by the balance);
    // leverageEquity the notional ÷ equity. marginRatio: AN.marginRatio of the whole account, as the app's trade panel
    return { equity, balance, upnl, grossUpnl, notional, used, available, mm: mmTotal, unsettledFunding: U.sum(rows, (r) => r.funding), unsettledPositionFee: U.sum(rows, (r) => r.positionFee),
      leverage: balance > 0 ? notional / balance : null, leverageEquity: equity > 0 ? notional / equity : null, marginRatio: mmTotal > 0 ? AN.marginRatio(mmTotal, equity) : null,
      pools: poolList.sort((a, b) => b.equity - a.equity), positions: rows.sort((a, b) => b.notional - a.notional) };
  };

  /**
   * All leaderboard metrics for one subaccount (shared by the browser build and scripts/build-snapshot.mjs).
   * ctx: {signal}. Returns a plain JSON-serialisable row.
   * basis 'app' (rows built before it have none): stats[iv].pnl, .volume and .roi and the all-time curve are Meridian's
   * Trade Stats figures (AN.appStats, its windows); sitePnl, siteVolume and siteRoi keep the site's net figures over the
   * rolling windows (AN.intervalStats), on which sharpe, ddPct, fees, posFees and funding stay.
   */
  AN.buildLeaderboardRow = async function (sa, ref, prices, ctx) {
    const sid = sa.id;
    const o = { signal: ctx && ctx.signal };
    // an unreadable total volume is unknown (null), never 0: with no balance and no open position, 0 would mark an
    // account that traded inactive and blank its row
    const [balances, positionsOpen, vol] = await Promise.all([A.balances(sid, o), A.openPositions(sid, o), A.totalVolume(sid, o).catch((e) => { if (e && e.name === 'AbortError') throw e; return null; })]);
    const acct = AN.accountState({ balances, positions: positionsOpen, ref, prices });
    // the parts read in vain, on the row (row.soft): a figure that falls back (all-time volume from the daily buckets, the
    // settled basis for funding and position fees, no fill drift) is not a fully built row, and the build reads it again
    const soft = []; if (vol == null) soft.push('volume');
    // (no subaccount name: shown in the subaccount pickers only, it travelled unused in the published leaderboard.json)
    const row = { sid, account: sa.account, createdAt: sa.createdAt, equity: acct.equity, balance: acct.balance, upnl: acct.upnl, notional: acct.notional, openCount: positionsOpen.length, volumeAll: vol, basis: 'app', stats: {}, winRate: null, positionsCount: 0, closedCount: 0, liquidated: 0, style: '—', inactive: false };
    // for the share cards, which have no MD.analytics: one of Meridian's own accounts, and the label of a named wallet
    if (AN.exchangeAccount({ sid, account: sa.account })) row.exchange = true;
    const known = AN.known({ account: sa.account }); if (known) row.role = known.label;
    if (acct.balance === 0 && !positionsOpen.length && vol === 0) {
      row.inactive = true;   // (vol === 0: read, so never soft)
      for (const iv of Object.keys(AN.INTERVALS)) row.stats[iv] = { pnl: 0, volume: 0, roi: null, sharpe: null, ddPct: null, fees: 0, posFees: 0, funding: 0, sitePnl: 0, siteVolume: 0, siteRoi: null };
      return row;
    }
    const copyCtx = ctx && ctx.copy;   // {depth, candles} from AN.copyContext: the snapshot build adds a copy profile per account
    // each interval on the account page's buckets (AN.resFor), so both pages show the same figures
    const sAll = AN.startFor('all', sa.createdAt), s7 = AN.startFor('7d', sa.createdAt), s30 = AN.startFor('30d', sa.createdAt), s24 = U.now() - U.DAY;
    const so = { signal: o.signal, ttl: 60000 };
    const [positions, daily, hourly, h2, h8, charges] = await Promise.all([
      A.positions(sid, { maxPages: AN.POS_PAGES, signal: o.signal }),
      AN.loadSeries(sid, Object.assign({ start: sAll, resolution: 'day1' }, so)),
      AN.loadSeries(sid, Object.assign({ start: s24, resolution: 'hour1' }, so)),
      AN.loadSeries(sid, Object.assign({ start: s7, resolution: 'hour2' }, so)),
      AN.loadSeries(sid, Object.assign({ start: s30, resolution: 'hour8' }, so)),
      // unreadable: the rows keep the settled basis; the snapshot build keeps what it read (ctx.fundingCache, A.fundingCharges)
      A.fundingCharges(sid, sAll - U.DAY, Object.assign({ cache: ctx && ctx.fundingCache }, so)).catch((e) => { if (e && e.name === 'AbortError') throw e; return null; }),
    ]);
    // the mPerp position fees charged, read from where they can matter to the 30-day series on (AN.positionFeeFrom: none
    // for an account never charged one). All-time days before that keep the settled basis: a fee charged then and still
    // owed is booked on that day, and the all-time figure is the same either way
    const pfFrom = AN.positionFeeFrom(positions, h8.length ? h8[0].t : s30, acct.unsettledPositionFee);
    const pfRows = pfFrom == null ? null : await A.positionFeeCharges(sid, pfFrom, Object.assign({ cache: ctx && ctx.positionFeeCache }, so)).catch((e) => { if (e && e.name === 'AbortError') throw e; return null; });
    const pf = pfRows ? { charges: pfRows, owed: acct.unsettledPositionFee, from: pfFrom } : null;
    if (!charges) soft.push('funding'); if (pfFrom != null && !pfRows) soft.push('posFees');
    const net = (s, ms) => AN.netOfUnsettled(s, charges, acct.unsettledFunding, ms, pf);
    const dailyN = net(daily, U.DAY);
    const ps = AN.positionStats(positions, ref);
    row.winRate = ps.winRate; row.positionsCount = ps.count; row.style = ps.style; row.closedCount = ps.closed.length; row.liquidated = ps.liquidated;
    if (positions.truncated) row.posTrunc = true;   // the newest positions only: the counts and win rate are over those
    const live = { upnl: acct.upnl, equity: acct.equity };
    // Meridian's figures: 24h from the hourly series (it starts an hour before the app's window), 7d, 30d and all time from
    // the daily one, the app's own buckets for them
    const ao = { createdAt: sa.createdAt, live: { grossUpnl: acct.grossUpnl } };
    const app = {
      '24h': AN.appStats(hourly, '24h', Object.assign({ bucketMs: U.HOUR }, ao)),
      '7d': AN.appStats(daily, '7d', Object.assign({ bucketMs: U.DAY }, ao)),
      '30d': AN.appStats(daily, '30d', Object.assign({ bucketMs: U.DAY }, ao)),
      all: AN.appStats(daily, 'all', Object.assign({ bucketMs: U.DAY, volumeAll: vol || null }, ao)),   // a failed read (null) falls back to the daily buckets
    };
    // the site's: funding and posFees (mPerp position fees) as charged when the charges were readable, else as settled, so
    // that sitePnl = realized − fees − posFees + funding + the change in price uPnL; fees are trading fees
    const pick = (s, a) => ({ pnl: a ? a.pnl : s.pnl, volume: a ? a.volume : s.volume, roi: a ? a.roi : s.roi, sharpe: s.sharpe, ddPct: s.ddPct, fees: s.fees, posFees: s.posFeesCharged != null ? s.posFeesCharged : s.posFees, funding: s.fundingCharged != null ? s.fundingCharged : s.funding, sitePnl: s.pnl, siteVolume: s.volume, siteRoi: s.roi });
    row.stats['24h'] = pick(AN.intervalStats(net(hourly, U.HOUR), s24, live, U.HOUR), app['24h']);
    row.stats['7d'] = pick(AN.intervalStats(net(h2, 2 * U.HOUR), s7, live, 2 * U.HOUR), app['7d']);
    row.stats['30d'] = pick(AN.intervalStats(net(h8, 8 * U.HOUR), s30, live, 8 * U.HOUR), app['30d']);
    const all = AN.intervalStats(dailyN, sAll, live, U.DAY);
    row.stats.all = pick(all, app.all);
    row.curve = AN.compactCurve(app.all ? app.all.curve : all.curve);   // the all-time PnL line for the account's link preview card, ending at its PnL
    if (copyCtx) {
      // fills and the price drift after them only for accounts with a track record worth copying (the candle cache is shared)
      let decays = null;
      // the newest 400 fills are all the drift measures (two pages); a market maker or one of Meridian's own accounts is never
      // offered to copy, so its fills are not read at all
      if (ps.closed.length >= 3 && !row.exchange && !(known && known.kind === 'maker')) {
        try {
          const fills = await A.page(A.BASE, '/v1/order/fill', { subaccountId: sid }, { maxPages: 2, signal: o.signal }); decays = await AN.fillDrift(fills, ref, copyCtx.candles);
          // fillDrift's reads swallow an abort (each candle read fails on its own): a drift cut off by the build's deadline
          // measured only some fills, or none, and the row went out as fully built
          if (o.signal && o.signal.aborted) throw new DOMException('Aborted', 'AbortError');
          if (fills.truncated && row.stats.all.pnl >= AN.COPY.minPnl) {
            const oldest = Math.min(...fills.map((f) => U.num(f.createdAt))), store = (ctx && ctx.offMarket) || new Map();
            for (const c of ps.closed.filter((x) => x.gross > 0 && U.num(x.p.createdAt) < oldest).sort((a, b) => b.gross - a.gross).slice(0, 5)) {
              if (!store.has(c.p.id)) store.set(c.p.id, (await AN.fillDrift(await A.page(A.BASE, '/v1/position/fill', { positionId: c.p.id }, { maxPages: 1, signal: o.signal }), ref, copyCtx.candles)).offUsd);
              decays.offUsd += store.get(c.p.id);
            }
          }
          if (decays && !decays.n && fills.length && copyCtx.candles.failed && copyCtx.candles.failed()) soft.push('candles');   // nothing measured because the candles could not be read
        } catch (e) { if (e && e.name === 'AbortError') throw e; soft.push('fills'); }
        // unmeasured this time: the drift the last build measured stands in, dated (the friction part of the score is 45 %,
        // and dropping it moved a leader from Copy with care to Copyable)
        if ((soft.includes('fills') || soft.includes('candles')) && ctx && ctx.prevDrift && ctx.prevDrift.get(sid)) { const pd = ctx.prevDrift.get(sid); decays = { drift1: pd.drift1, drift5: pd.drift5, n: pd.n }; row.driftAt = pd.at; }
      }
      row.legs = ps.closed.filter((c) => c.vol / 2 >= AN.MIRROR.minUsd).map((c) => [c.p.productId, c.long ? 1 : 0, U.num(c.p.totalDecreaseQuantity), U.num(c.p.createdAt), U.num(c.p.updatedAt), c.net]);
      row.copy = AN.buildCopyProfile({ positions, daily: dailyN, equity: acct.equity, createdAt: sa.createdAt, ref, depth: copyCtx.depth, decays });
    }
    if (soft.length) row.soft = soft;
    return row;
  };

  /** A leaderboard row whose PnL, volume and ROI are Meridian's (AN.buildLeaderboardRow); a row from an older build (a
   *  published snapshot carries one over up to a week) has the site's net figures there instead. */
  AN.isAppBasis = (r) => !!r && r.basis === 'app';
  /** The tooltip of a leaderboard row's PnL for interval iv: the site's own figure beside Meridian's, or what an older
   *  row's figure is. */
  AN.sitePnlTitle = (r, iv) => {
    const s = r && r.stats && r.stats[iv]; if (!s) return null;
    const win = iv === 'all' ? '' : ', over a rolling window';
    if (!AN.isAppBasis(r)) return `From an older build: the site's net figure (funding and mPerp position fees as charged, unrealized PnL net of what is owed${win}), not Meridian's`;
    return s.sitePnl == null ? null : `Site's net figure incl. unsettled funding and mPerp position fees${win}: ` + U.fmtUsd(s.sitePnl, { sign: true }) + (s.siteRoi != null ? ' (ROI ' + U.fmtPct(s.siteRoi, { sign: true, dp: 1 }) + ')' : '');
  };
  /** The tooltip of an older row's volume or ROI (headers describe Meridian's figures; such a row holds the site's). */
  AN.siteRowNote = (r, iv) => (AN.isAppBasis(r) ? null : `From an older build: the site's figure${iv === 'all' ? '' : ' over a rolling window'}, not Meridian's`);

  /** A leaderboard row that never traded: no volume and no positions. The exchange's fee-collector subaccount is one —
   *  its "PnL" is fees received — so lists of traders leave these out and the leaderboard labels them. */
  AN.noTrades = (r) => !(U.num(r.volumeAll) > 0) && !(r.positionsCount > 0) && !(r.openCount > 0);

  /** Wallets the site names: Meridian's own accounts (kind 'exchange') and the market makers (kind 'maker'). None is a
   *  trader to copy, so lists of traders leave them out; the Leaderboard and Copy trading mark each with its label (the
   *  title is the tooltip) and its share card names it. Keyed by wallet address. */
  AN.KNOWN = {
    '0x15982b91cfbcb0ef69d8d4c4c98c0003881917f7': { kind: 'exchange', label: 'Meridian liquidator account', title: 'Meridian\'s liquidator account: created with the markets at launch, days before any user account. It takes over liquidated traders\' positions (SOL, 25 Sep 2026), and the position fees charged on mPerps are credited to it. Its PnL is not trading.' },
    '0xff68fda91b0e785b4aee674d3b428c4ab6d8eaa7': { kind: 'exchange', label: 'Meridian fee collector', title: 'Meridian\'s fee collector: the exchange\'s trading fees are paid into it. It never trades, so its PnL is fees received, not trading.' },
    '0x2f46c3fce6bda596c2771bca618c4f69ae3e56b2': { kind: 'maker', label: 'Market maker', title: 'Quotes both sides of every market: the exchange\'s market maker, not a trader to copy.' },
    // the automated quoters, left out of Copy trading at the user's request (10-23) as the market maker is: thousands of
    // orders a day, none from Meridian's app, that follow the price (measured on every account's orders 16-23 Oct)
    '0x5eee1e16d60db74da4b1c57eae862edc45f2f77f': { kind: 'maker', label: 'Quoting bot', title: 'An automated quoter: it keeps orders 2–5% either side of the price on every market (3% on most) and moves them within about a second of the price moving. Not a trader to copy.' },
    '0xfb2bd7617ce9ef2c98096d6d126e3d3d8a03580e': { kind: 'maker', label: 'Quoting bot', title: 'An automated quoter: $12 orders about 0.15% either side of the price on BTC and ETH, replaced every 30 seconds or so. Not a trader to copy.' },
    '0x6dc099816468aa9ac52dec9c6f312046243e0b5b': { kind: 'maker', label: 'Quoting bot', title: 'An automated quoter: $20–40 orders 0.05–0.3% either side of the price on BTC, ETH, SPY, XAU and XAG, replaced every 20–80 seconds. Not a trader to copy.' },
    '0xce9288d0899301fb8521224445408c5aee85b06d': { kind: 'maker', label: 'Quoting bot', title: 'An automated quoter: $10 orders 0.03% either side of the price on BTC and ETH, replaced every 3–4 seconds. Not a trader to copy.' },
    '0x5d47e5d242a8f66a6286b0a2353868875f5d6068': { kind: 'maker', label: 'Quoting bot', title: 'An automated quoter: $13 orders next to the price on BTC, replaced continuously (16–22 Oct). Not a trader to copy.' },
    '0x7d7b8c8ea0a0ab66ab74f606035f253c6ab48b50': { kind: 'maker', label: 'Quoting bot', title: 'An automated quoter: $10 orders next to the price on BTC and ETH, replaced continuously (20 Oct). Not a trader to copy.' },
    '0xb056d755f88938086032e1f1695f2ca70a12af9f': { kind: 'maker', label: 'Quoting bot', title: 'An automated quoter: $10 orders next to the price on BTC, replaced continuously (21–23 Oct). Not a trader to copy.' },
    '0x47163ad3c13a280c1da8f5a90bbea9eeac75e252': { kind: 'maker', label: 'Quoting bot', title: 'An automated quoter: a ladder of $500–6,500 orders 1–6% from the price on all 13 markets, moved with the price. Not a trader to copy.' },
  };
  AN.known = (r) => (r && AN.KNOWN[String(r.account || '').toLowerCase()]) || null;
  /** The liquidator account's subaccount: its margin pools are what it can lose on the positions it takes over
   *  (AN.liquidatorDrain; the Dashboard's liquidation map reads them) */
  AN.LIQUIDATOR_SID = '01a047c4-2be2-774c-ae58-1e45d2f2a99d';
  /** The subaccounts the exchange credits itself, by id (the liquidator account's, for a row that carries no wallet). */
  AN.EXCHANGE = {
    [AN.LIQUIDATOR_SID]: AN.KNOWN['0x15982b91cfbcb0ef69d8d4c4c98c0003881917f7'].title,
  };
  /** One of Meridian's own accounts (its tooltip), else null */
  AN.exchangeAccount = (r) => { const k = AN.known(r); return (k && k.kind === 'exchange' ? k.title : null) || (r && AN.EXCHANGE[r.sid]) || null; };
  /** A market maker (its tooltip), else null */
  AN.marketMaker = (r) => { const k = AN.known(r); return k && k.kind === 'maker' ? k.title : null; };

  // ---------- Market categories, as Hyperliquid's market selector groups them: Crypto, then its Tradfi tabs in their
  //            order (Stocks, Indices, Commodities, FX, Pre-IPO); its info endpoint `perpCategories` files each market ----------
  AN.MARKET_CATS = [['crypto', 'Crypto'], ['stocks', 'Stocks'], ['indices', 'Indices'], ['commodities', 'Commodities'], ['fx', 'FX'], ['preipo', 'Pre-IPO']];
  // the base assets Hyperliquid files under each Tradfi tab, by its own names and the usual tickers for them (S&P 500:
  // SPY, US500, SP500; Nasdaq-100: QQQ, USTECH, XYZ100; gold: XAU, GOLD …); a sector or theme fund (SMH, GDX) is a stock there
  const CAT_BY_BASE = {};
  for (const [cat, bases] of Object.entries({
    indices: 'SPY QQQ DIA IWM VOO VTI SPX NDX DJI RUT VIX US500 SP500 USA500 USTECH US100 NAS100 XYZ100 US30 US2000 SMALL2000 JP225 N225 KR200 DAX FTSE HSI',
    commodities: 'XAU XAG XPT XPD GOLD SILVER PLATINUM PALLADIUM COPPER ALUMINIUM OIL USOIL WTI BRENT BRENTOIL CL GAS NATGAS HO CORN WHEAT SOY',
    fx: 'EUR GBP JPY KRW CHF AUD CAD NZD CNH MXN DXY',
    preipo: 'OPENAI OAI ANTHROPIC ANTH SPACEX OURA',
  })) for (const b of bases.split(' ')) CAT_BY_BASE[b] = cat;
  /** A market's category (a key of AN.MARKET_CATS), as Hyperliquid files the same asset. A cross market is crypto; an
   *  isolated (mPerp) one, which follows its exchange's hours, is an index, a commodity, a currency or a pre-IPO company by
   *  its base asset, else a stock. */
  AN.marketCategory = (p) => (p && p.marginMode === 'ISOLATED' ? CAT_BY_BASE[String(p.baseTokenName || '').toUpperCase()] || 'stocks' : 'crypto');

  // ---------- How big a market's asset is outside Meridian (the Dashboard lists each category by it, the largest first) ----------
  // Crypto: its CoinGecko market cap (A.marketCaps), taken only when CoinGecko's price is within 25% of the mark (another
  // coin of the same symbol is not this market). Gold, silver, platinum: the metal above ground × the mark (World Gold
  // Council: about 216,000 t of gold; about 1.75 million t of silver mined; about 7,800 t of platinum). An index fund (SPY,
  // QQQ): its own market value, its shares outstanding × the mark (companiesmarketcap.com, October 2026), ranked by its
  // index like any index market. The rest, and a coin
  // CoinGecko does not answer for, by its usual size, only to order them (never shown): an index by its companies' value, a
  // currency by its share of FX turnover (BIS), a company by its market cap or last valuation, a coin by its last known cap.
  const OZ_PER_T = 32150.75;
  const FUND_SHARES = { SPY: 1066480000, QQQ: 674900000 };   // shares outstanding, October 2026 (they move a few % a month)
  const METAL_T = { XAU: 216265, GOLD: 216265, XAG: 1751000, SILVER: 1751000, XPT: 7800, PLATINUM: 7800 };
  const SIZE_HINT = {};
  for (const [usd, bases] of [
    // indices
    [57e12, 'SPY US500 SP500 USA500 SPX VOO'], [30e12, 'QQQ USTECH US100 NAS100 XYZ100 NDX'], [16e12, 'DIA US30 DJI'], [6e12, 'JP225 N225'], [4e12, 'FTSE DAX HSI'], [3e12, 'IWM US2000 SMALL2000 RUT VTI'], [2e12, 'KR200'],
    // commodities without a metal stock above: oil, gas, copper, grains (by yearly output)
    [2.5e12, 'OIL USOIL WTI BRENT BRENTOIL CL'], [3e11, 'COPPER'], [2e11, 'NATGAS GAS HO'], [1e11, 'CORN WHEAT SOY ALUMINIUM'], [8e10, 'XPD PALLADIUM'],
    // currencies, by share of FX turnover
    [31e12, 'EUR'], [17e12, 'JPY'], [13e12, 'GBP'], [7e12, 'CNH CNY'], [6e12, 'AUD CAD'], [5e12, 'CHF'], [2e12, 'HKD SGD KRW MXN NZD'], [1e12, 'DXY'],
    // companies (the largest by market cap) and pre-IPO valuations
    [4.5e12, 'NVDA'], [3.8e12, 'MSFT AAPL'], [3.2e12, 'GOOGL GOOG'], [2.4e12, 'AMZN'], [1.9e12, 'META'], [1.6e12, 'AVGO TSM'], [1.4e12, 'TSLA'], [1e12, 'BRK'], [8e11, 'JPM WMT LLY ORCL'], [7e11, 'V'], [5e11, 'MA NFLX XOM OPENAI'], [4e11, 'COST PLTR AMD SPACEX'], [2e11, 'ANTHROPIC ANTH'], [1e11, 'HOOD'], [8e10, 'COIN MSTR'],
    // coins, by their market cap in October 2026, for when CoinGecko is out of reach
    [1.6e12, 'BTC'], [2.9e11, 'ETH'], [6e10, 'SOL'], [1.8e10, 'ZEC'], [1.7e10, 'HYPE'], [6e9, 'NEAR'], [2.5e9, 'ENA'], [1e9, 'VVV'], [7e8, 'LIT'],
  ]) for (const b of bases.split(' ')) SIZE_HINT[b] = usd;
  /** { usd, src, order? } or null: 'coingecko' (a live market cap), 'metal' or 'fund' (an estimate from the mark) or 'hint'
   *  (an order only). order, when set, ranks it in its category instead of usd: a fund by its index, as the other indices.
   *  caps: A.marketCaps' answer; mark: the market's price. */
  AN.marketSize = (p, caps, mark) => {
    const b = String((p && p.baseTokenName) || '').toUpperCase();
    if (AN.marketCategory(p) === 'crypto') {
      const c = caps && caps[b];
      if (c && c.mcap > 0 && c.price > 0 && mark > 0 && Math.abs(c.price / mark - 1) < 0.25) return { usd: c.mcap, src: 'coingecko' };
    } else if (METAL_T[b] && mark > 0) return { usd: METAL_T[b] * OZ_PER_T * mark, src: 'metal' };
    else if (FUND_SHARES[b] && mark > 0) return { usd: FUND_SHARES[b] * mark, src: 'fund', order: SIZE_HINT[b] };
    return SIZE_HINT[b] ? { usd: SIZE_HINT[b], src: 'hint' } : null;
  };

  /** What a leaderboard snapshot covers (null without one): the accounts listed when it was built, its rows, the rows
   *  carried over from an earlier build because this one could not rebuild them (mergeRows in scripts/build-snapshot.mjs)
   *  and when the oldest of those was built, and the accounts with no row at all. A snapshot from before rows were
   *  carried does not count them: every account short of its list is missing. */
  AN.snapshotCoverage = (data) => {
    if (!data || !Array.isArray(data.rows)) return null;
    const carried = data.rows.filter((r) => r && r.carried);
    const accounts = data.accounts > 0 ? data.accounts : null;
    const missing = data.missing != null ? data.missing : accounts ? Math.max(0, accounts - data.rows.length) : 0;
    const oldest = carried.reduce((m, r) => Math.min(m, r.builtAt || data.builtAt), Infinity);
    return { accounts, rows: data.rows.length, carried: carried.length, oldest: carried.length ? oldest : null, missing, partial: !!data.partial };
  };

  // ---------- Copy trading: what a follower would actually keep ----------
  /**
   * A taker order of `notional` USD walked through one side of the book: average price paid vs the mid, in bps.
   * Levels further than `band` (default 20%) from the mid are ignored (parked far quotes are not liquidity). `filled` is
   * the share of the notional the book can absorb inside that band; bps is null when it cannot absorb all of it.
   */
  AN.bookSlippage = function (book, buy, notional, band = 0.2) {
    const lv = (side) => (side || []).map(([p, q]) => [U.num(p), U.num(q)]).filter(([p, q]) => p > 0 && q > 0);
    const asks = lv(book && book.asks).sort((a, b) => a[0] - b[0]), bids = lv(book && book.bids).sort((a, b) => b[0] - a[0]);
    if (!asks.length || !bids.length) return { bps: null, filled: 0, mid: null };
    const mid = (asks[0][0] + bids[0][0]) / 2;
    let left = notional, cost = 0, qty = 0;
    for (const [p, q] of buy ? asks : bids) {
      if (Math.abs(p - mid) / mid > band) break;
      const take = Math.min(left, p * q); cost += take; qty += take / p; left -= take;
      if (left <= 1e-9) break;
    }
    const filled = notional > 0 ? (notional - Math.max(left, 0)) / notional : 1;
    if (left > 1e-9 || !qty) return { bps: null, filled, mid };
    return { bps: (Math.abs(cost / qty - mid) / mid) * 1e4, filled: 1, mid };
  };

  /**
   * One-minute oracle candles, fetched in 3,000-bar windows and kept for the run, so "the price exactly N minutes after a
   * fill" is two lookups and a straight line between those closes. Shared by every account of a snapshot build (the same
   * market-days come up again and again).
   */
  AN.CANDLE_WINDOW_MS = 20000; AN.CANDLE_FAILS_MAX = 3;
  AN.candleCache = function (o) {
    const W = 3000 * 60000; const wins = new Map(); let fails = 0; const outer = o && o.signal;
    const load = async (ticker, k) => {
      const key = ticker + '|' + k; if (wins.has(key)) return wins.get(key);
      // the candle host failing or hanging must not stall a build: a window gets CANDLE_WINDOW_MS in all, its retries
      // included; one that failed stays empty for this cache's life (one build, one simulator run); after CANDLE_FAILS_MAX
      // failed windows no more are asked for, and the drift reads "not measured". (Every lookup of a failed window asked
      // again before, three tries each: some 200 requests an account while the host failed, hours while it hung.)
      if (fails >= AN.CANDLE_FAILS_MAX) { const p = Promise.resolve(new Map()); wins.set(key, p); return p; }
      const c = new AbortController(); const onAbort = () => c.abort();
      if (outer) { if (outer.aborted) c.abort(); else outer.addEventListener('abort', onAbort, { once: true }); }
      const timer = setTimeout(() => c.abort(), AN.CANDLE_WINDOW_MS);
      const p = A.candles(ticker, '1', k * W, (k + 1) * W, 3000, { signal: c.signal })
        .then((rows) => { const m = new Map(); for (const x of rows) m.set(x.t, x.c); return m; })
        .catch((e) => { if (outer && outer.aborted) throw e; fails++; return new Map(); })
        .finally(() => { clearTimeout(timer); if (outer) outer.removeEventListener('abort', onAbort); });
      wins.set(key, p); return p;
    };
    return {
      /** close of the minute containing t (ms), or null when the window has no bar there */
      async at(ticker, t) { const minute = Math.floor(t / 60000) * 60000; const m = await load(ticker, Math.floor(minute / W)); const v = m.get(minute); return v == null ? null : U.num(v); },
      /** Reads the windows these moments ([ticker, ms]) lie in ahead of time, `jobs` at once instead of one after another;
       *  tell(read, all) after each; once stopped() says so, no more are begun */
      async warm(moments, { jobs = 6, tell = () => {}, stopped = () => false } = {}) {
        const need = new Map(); for (const [ticker, t] of moments) { const k = Math.floor(t / W); need.set(ticker + '|' + k, [ticker, k]); }
        tell(0, need.size); await U.pLimit(Array.from(need.values(), ([ticker, k]) => () => (stopped() ? null : load(ticker, k))), jobs, tell);
      },
      size() { return wins.size; },
      /** windows that could not be read */
      failed() { return fails; },
    };
  };

  /**
   * Everything a would-be copier needs to know about an account, from its positions, fills and daily series:
   * sizes, hold times, markets, consistency, and the frictions of following (slippage at the account's size against
   * today's books, price drift in the minutes after each fill, taker fees). Returns a compact JSON block for the snapshot.
   *
   * `depth`: productId → book snapshot (AN.copyContext); `candles`: AN.candleCache. Both optional: without them the
   * friction fields stay null and the score falls back to hold-time proxies.
   */
  AN.COPY_SIZE = 2000;   // the copier this score is written for: a $2,000 position, or the leader's median size when that is smaller
  AN.buildCopyProfile = function ({ positions = [], daily = [], equity = 0, createdAt = null, ref, depth, decays }) {
    const now = U.now();
    const ps = AN.positionStats(positions, ref);
    const closed = ps.closed;
    const r1 = (x) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 10) / 10);
    const median = (arr) => { if (!arr.length) return null; const s = arr.slice().sort((a, b) => a - b); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
    const pct = (arr, p) => { if (!arr.length) return null; const s = arr.slice().sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.max(0, Math.ceil(p * s.length) - 1))]; };   // nearest rank: the 90th percentile of 10 sizes is the 9th, not the largest
    const out = { closed: closed.length, open: ps.open.length, closed30: closed.filter((c) => U.num(c.p.updatedAt) > now - 30 * U.DAY).length, liq: ps.liquidated, adl: positions.filter((p) => p.wasDeleveraged).length };
    // hold times
    const holds = closed.map((c) => c.duration).filter((d) => d >= 0);
    out.holdMed = holds.length ? Math.round(median(holds)) : null;
    const bucket = (d) => (d < U.HOUR ? 'scalp' : d < U.DAY ? 'intra' : d < 7 * U.DAY ? 'swing' : 'long');
    out.hold = { scalp: 0, intra: 0, swing: 0, long: 0 }; for (const d of holds) out.hold[bucket(d)]++;
    // sizes (entry notional of each position: what a copier would mirror)
    const sizes = closed.concat(ps.open).map((c) => U.num(c.p.totalIncreaseNotional)).filter((x) => x > 0);
    out.notMed = sizes.length ? Math.round(median(sizes)) : null; out.notP90 = sizes.length ? Math.round(pct(sizes, 0.9)) : null;
    // ÷ the equity the account traded with: the median of balance + uPnL over its active days. The equity now can be what
    // is left after a withdrawal, which made typical sizes read as 1,000× and more; now's stands in without an active day.
    // Above the exchange's highest leverage (1 ÷ the lowest initial margin) it is no measurement: null
    const eqActive = daily.filter((b) => b.volume > 0 && b.hasBalance).map((b) => U.num(b.balance) + U.num(b.upnl)).filter((x) => x > 0);
    const eqRef = eqActive.length ? median(eqActive) : equity;
    const levMax = ref && ref.products ? Math.max(0, ...ref.products.map((p) => (U.num(p.openMarketInitialMargin) > 0 ? 1 / U.num(p.openMarketInitialMargin) : 0))) || 100 : 100;
    const lev = out.notMed && eqRef > 0 ? Math.round((out.notMed / eqRef) * 100) / 100 : null;
    out.lev = lev != null && lev <= levMax ? lev : null;
    // markets (share of positions)
    const all = closed.concat(ps.open); const byT = U.groupBy(all, (c) => c.ticker);
    out.markets = Object.entries(byT).map(([t, arr]) => ({ t, n: arr.length, share: r1((arr.length / all.length) * 100) })).sort((a, b) => b.n - a.n).slice(0, 6);
    out.nMarkets = Object.keys(byT).length;
    // result per position in bps of entry notional: gross, and net of trading fees (funding left out on both sides)
    const withCost = closed.filter((c) => U.num(c.p.totalIncreaseNotional) > 0);
    const bps = (c) => (U.num(c.p.realizedPnl) / U.num(c.p.totalIncreaseNotional)) * 1e4;
    const costSum = U.sum(withCost, (c) => U.num(c.p.totalIncreaseNotional));
    out.grossBps = withCost.length ? r1(U.sum(withCost, (c) => U.num(c.p.realizedPnl)) / costSum * 1e4) : null;        // notional-weighted
    out.netFeeBps = withCost.length ? r1(U.sum(withCost, (c) => U.num(c.p.realizedPnl) - U.num(c.p.feesAccruedUsd) - U.num(c.p.positionFeeAccruedUsd)) / costSum * 1e4) : null;
    out.grossMedBps = withCost.length ? r1(median(withCost.map(bps))) : null;
    out.fundBps = withCost.length ? r1(U.sum(withCost, (c) => -U.num(c.p.fundingAccruedUsd)) / costSum * 1e4) : null;   // received, a copier gets it too
    // A copier at a fixed size gets each position's result in equal measure, so the edge is the plain per-position mean,
    // not the notional-weighted one; from 10 positions on, the most extreme 5% on each side (at least one position) is
    // winsorized so one jackpot or one blow-up cannot carry it; below 10 it is the plain mean. The t-statistic says
    // whether that mean is clear of the noise.
    const mean = (arr) => (arr.length ? U.sum(arr) / arr.length : null);
    const wins5 = (arr) => { if (arr.length < 10) return arr.slice(); const s = arr.slice().sort((a, b) => a - b); const k = Math.max(1, Math.floor(0.05 * s.length)); const lo = s[k], hi = s[s.length - 1 - k]; return arr.map((x) => Math.min(hi, Math.max(lo, x))); };
    const perPos = (f) => withCost.map((c) => (f(c) / U.num(c.p.totalIncreaseNotional)) * 1e4);
    const wGross = wins5(perPos((c) => U.num(c.p.realizedPnl)));
    const wNet = wins5(perPos((c) => U.num(c.p.realizedPnl) - U.num(c.p.feesAccruedUsd) - U.num(c.p.positionFeeAccruedUsd) - U.num(c.p.fundingAccruedUsd)));   // what the leader kept: gross − fees + funding received
    out.grossTrimBps = wGross.length ? r1(mean(wGross)) : null;
    out.nTrim = wNet.length;   // the count the mean is over: under 10 nothing is winsorized
    out.netTrimBps = wNet.length ? r1(mean(wNet)) : null;
    const sd = wNet.length > 2 ? Math.sqrt(U.sum(wNet, (x) => (x - mean(wNet)) ** 2) / (wNet.length - 1)) : null;
    // results all alike (a spread under 0.01 bps) leave no noise to measure against: no t (it came out in the billions);
    // beyond ±99.9 it says nothing more
    out.tStat = sd > 0.01 ? r1(Math.max(-99.9, Math.min(99.9, mean(wNet) / (sd / Math.sqrt(wNet.length))))) : null;
    const feesRaw = withCost.length ? mean(perPos((c) => U.num(c.p.feesAccruedUsd))) : null;   // the leader's trading fees per position: a copier pays its own instead
    out.feesBps = r1(feesRaw);
    out.posFeeBps = withCost.length ? r1(mean(perPos((c) => U.num(c.p.positionFeeAccruedUsd)))) : null;   // mPerp position fees: a copier holding the same position pays the same per unit, so they stay in the result, like funding
    out.fundPosBps = withCost.length ? r1(mean(perPos((c) => -U.num(c.p.fundingAccruedUsd)))) : null;
    const wins = closed.filter((c) => c.net > 0); const winSum = U.sum(wins, (c) => c.net);
    out.top = wins.length ? r1((Math.max(...wins.map((c) => c.net)) / winSum) * 100) : null;                             // largest win as % of all wins
    // consistency: profitable weeks among active weeks (flow-adjusted daily gains)
    const weeks = {}; let prevUp = null;
    // weeks from Monday 00:00 UTC (the epoch was a Thursday), as js/predict/analytics.js weekKey
    for (const b of daily) { const gain = b.pnl + (prevUp == null ? 0 : b.upnl - prevUp); prevUp = b.upnl; const k = Math.floor((b.t - 4 * U.DAY) / (7 * U.DAY)); const w = weeks[k] || (weeks[k] = { gain: 0, active: false }); w.gain += gain; if (b.volume > 0 || Math.abs(gain) > 0.005) w.active = true; }
    const active = Object.values(weeks).filter((w) => w.active);
    out.weeksActive = active.length; out.weeksPos = active.filter((w) => w.gain > 0).length;
    // activity
    const times = all.map((c) => U.num(c.p.updatedAt)).concat(all.map((c) => U.num(c.p.createdAt))).filter(Boolean);
    out.lastAt = times.length ? Math.max(...times) : null; out.firstAt = times.length ? Math.min(...times) : null;
    if (createdAt && (!out.firstAt || U.num(createdAt) < out.firstAt)) out.firstAt = U.num(createdAt);   // the position list is a window; the account's age is not
    out.tenureD = out.firstAt ? r1((now - out.firstAt) / U.DAY) : null;
    out.perWeek = out.firstAt && closed.length ? r1(closed.length / Math.max(1, (now - out.firstAt) / (7 * U.DAY))) : null;
    // frictions: slippage at the account's typical size against today's books, weighted by its market mix; and how much
    // of its 90th-percentile size the books absorb within 1% of the mid
    out.copySize = out.notMed ? Math.min(out.notMed, AN.COPY_SIZE) : null;
    if (depth && out.notMed && ref) {
      let w = 0, slipSum = 0, slipOwn = 0, fillSum = 0, feeSum = 0;
      const both = (book, notional) => { const s = AN.bookSlippage(book, true, notional), s2 = AN.bookSlippage(book, false, notional); const v = s.bps != null && s2.bps != null ? (s.bps + s2.bps) / 2 : s.bps != null ? s.bps : s2.bps; return v == null ? 60 : Math.min(v, 60); };   // unfillable counts as 60 bps
      for (const m of out.markets) {
        const prod = ref.byTicker[m.t] || Object.values(ref.byId).find((p) => p.displayTicker === m.t); if (!prod || !depth[prod.id]) continue;
        w += m.n; slipSum += both(depth[prod.id], out.copySize) * m.n; slipOwn += both(depth[prod.id], out.notMed) * m.n;
        const big = AN.bookSlippage(depth[prod.id], true, out.notP90 || out.notMed, 0.01); const ok = big.filled;   // the share of a 90th-percentile order the asks within 1% of the mid absorb
        fillSum += Math.max(0, Math.min(1, ok)) * m.n; feeSum += U.num(prod.takerFee) * 1e4 * m.n;
      }
      out.slipBps = w ? r1(slipSum / w) : null; out.slipOwnBps = w ? r1(slipOwn / w) : null; out.depthOk = w ? r1((fillSum / w) * 100) : null; out.feeBps = w ? r1(feeSum / w) : null;
    } else { out.slipBps = null; out.slipOwnBps = null; out.depthOk = null; out.feeBps = null; }
    // drift after the account's own fills (measured by the caller, which has the candles): notional-weighted bps a
    // copier gives up by acting exactly 1 and 5 minutes later, positive = worse price (fills more than 5% from the
    // oracle at the time are left out)
    out.drift1 = decays ? decays.drift1 : null; out.drift5 = decays ? decays.drift5 : null; out.driftN = decays ? decays.n : 0;
    out.offUsd = decays && decays.offUsd != null ? Math.round(decays.offUsd) : null;
    // what is left for a copier per position (AN.copyKeep, from the rounded rows so the page's waterfall adds up)
    const K = out.grossTrimBps != null ? AN.copyKeep(out) : null;
    out.leaderBps = K ? K.lead : null; out.copyBps = K ? K.copier : null; out.edgeLeft = K ? K.kept : null;
    return out;
  };

  /**
   * What a copier keeps of a leader's average result per position, in bps of entry notional, from a copy profile's
   * parts: the leader's result after its fees and funding, minus a copier's own costs on the way in and out (the
   * trading fees it pays beyond the leader's, slippage at the copy size, and the price move in the minute after the
   * leader's fills). Nothing a copier cannot count on is credited: a leader who paid more in fees, or prices that moved
   * in the copier's favour after the leader's fills (measured on most leaders, a few bps, mostly a resting order filled
   * just before the price turned), count as no cost, so a copier never keeps more than the leader (until 2026-10-23
   * they counted as gains, and "Edge left" read 877% for a leader making 1.7 bps a position).
   * { lead, fees, slip, drift, cost, copier, kept: 0–100 (null when the leader makes nothing per position) }, or null
   * while a part is not measured.
   */
  AN.copyKeep = (c) => {
    if (!c || [c.netTrimBps, c.feesBps, c.feeBps, c.slipBps, c.drift1].some((x) => x == null || !Number.isFinite(x))) return null;
    const r1 = (x) => Math.round(x * 10) / 10;
    const lead = c.netTrimBps;
    const fees = r1(Math.max(0, 2 * c.feeBps - c.feesBps)), slip = r1(2 * c.slipBps), drift = r1(2 * Math.max(0, c.drift1));
    const cost = r1(fees + slip + drift), copier = r1(lead - cost);
    return { lead, fees, slip, drift, cost, copier, kept: lead > 0 ? r1(Math.max(0, Math.min(100, (copier / lead) * 100))) : null };
  };

  /**
   * Price drift after each of an account's fills: for a buy, the move up exactly one minute (and five minutes) after it;
   * for a sell, the move down. A copier arriving later pays it. Notional-weighted bps over up to `max` fills (the newest
   * first, as the API returns them). Fills more than 5% from the oracle at the time are left out.
   */
  AN.fillDrift = async function (fills, ref, candles, max = 400) {
    const rows = fills.filter((f) => U.num(f.filled) > 0 && U.num(f.price) > 0).slice(0, max);
    let w = 0, d1 = 0, d5 = 0, n = 0, offUsd = 0, offN = 0;
    await U.pLimit(rows.map((f) => async () => {
      const prod = ref.byId[f.productId]; if (!prod) return;
      const t = U.num(f.createdAt), px = U.num(f.price), sign = U.sideName(f.side) === 'BUY' ? 1 : -1, notional = U.num(f.filled) * px;
      // the price exactly ms after the fill, interpolated between one-minute closes as the copy simulator does (null until that minute has closed)
      const after = async (ms) => { const target = t + ms; const m0 = Math.floor(t / 60000) * 60000, mT = Math.floor(target / 60000) * 60000; if (mT + 60000 > U.now()) return null; const cT = await candles.at(prod.ticker, target); if (cT == null) return null; if (mT === m0) return px + (cT - px) * Math.min(1, ms / (m0 + 60000 - t)); const cP = await candles.at(prod.ticker, mT - 1); const from = cP == null ? px : cP; return from + (cT - from) * ((target - mT) / 60000); };
      const [p0, p1, p5] = await Promise.all([candles.at(prod.ticker, t), after(60000), after(5 * 60000)]);
      if (p1 == null || p5 == null) return;
      const ref0 = p0 != null ? p0 : p1;   // the oracle at the fill (a minute later when that bar is missing)
      // what a fill more than AN.OFF_MARKET off the oracle gained by its price alone (a loss counts against it): two
      // accounts of one person can print any price where the book is thin, and one of them then shows the gain
      if (Math.abs(px / ref0 - 1) > AN.OFF_MARKET) { offUsd += sign * (ref0 - px) * U.num(f.filled); offN++; }
      if (Math.abs(px / ref0 - 1) > 0.05) return;   // a fill that swept a parked far quote ($1 bid, an ask 56% over the oracle) is not a move a copier pays, and notional-weighted it would outweigh every other fill
      w += notional; d1 += sign * ((p1 - px) / px) * 1e4 * notional; d5 += sign * ((p5 - px) / px) * 1e4 * notional; n++;
    }), 6);
    if (!n || !w) return { drift1: null, drift5: null, n: 0, offUsd, offN };
    return { drift1: Math.round((d1 / w) * 10) / 10, drift5: Math.round((d5 / w) * 10) / 10, n, offUsd, offN };
  };
  AN.OFF_MARKET = 0.01;

  /** How much of each account's gains came from positions another account held the other way round: the same market and
   *  size, opened and closed within the same minutes. One of the two always wins: the winner shows a hedge's better half,
   *  not a view of the market. legs: Map(sid → [[productId, long, quantity, opened, closed, net]]). → Map(sid → 0–1) */
  AN.MIRROR = { minUsd: 100, qty: 0.02, open: 120000, close: 600000, share: 0.5 };
  AN.mirrorShare = function (legs) {
    const M = AN.MIRROR, slot = (t) => Math.floor(t / M.open), by = new Map(), out = new Map();
    for (const [sid, list] of legs) for (const l of list) { const k = l[0] + '|' + l[1] + '|' + slot(l[3]); if (!by.has(k)) by.set(k, []); by.get(k).push([sid, l]); }
    for (const [sid, list] of legs) {
      let won = 0, mirrored = 0;
      for (const l of list) {
        if (!(l[5] > 0)) continue; won += l[5];
        const near = [-1, 0, 1].flatMap((d) => by.get(l[0] + '|' + (1 - l[1]) + '|' + (slot(l[3]) + d)) || []);
        if (near.some(([other, m]) => other !== sid && Math.abs(m[3] - l[3]) <= M.open && Math.abs(m[4] - l[4]) <= M.close && Math.abs(m[2] / l[2] - 1) <= M.qty)) mirrored += l[5];
      }
      out.set(sid, won > 0 ? mirrored / won : 0);
    }
    return out;
  };

  /** Shared inputs for the copy profiles of one build: today's books for every active market, and a candle cache. */
  AN.copyContext = async function (ref, o) {
    const depth = {}, missing = [];   // a book that cannot be read (after the request's own retries) is named, not hidden
    await U.pLimit(ref.active.map((p) => async () => { try { depth[p.id] = await A.liquidity(p.id, o); } catch (e) { if (e && e.name === 'AbortError') throw e; missing.push(p.displayTicker); } }), 4);
    return { depth, missing, candles: AN.candleCache(o) };
  };

  /**
   * Copyability score, 0–100, from a snapshot row's copy profile. Results first, as the large exchanges rank their lead
   * traders (PnL and ROI up front, drawdown beside them), then how hard the account is to copy. Three pillars, each 0–100
   * with its parts exposed for the page:
   *   results  55%  how much it made (all-time PnL on a log scale, AN.COPY.fullPnl for full marks) and how efficiently
   *                 (ROI on deposits, AN.COPY.fullRoi for full marks)
   *   risk     25%  drawdown, liquidations, profitable weeks, how much of the wins is one position
   *   friction 20%  how much of the per-position result survives being copied a minute later at this size, hold times,
   *                 slippage, depth
   * Only hard limits cap it, each with its reason: not profitable (30), no trade for 30+ days, a drawdown of 60%+ or a
   * quarter of positions liquidated (50 each), and, listed but never Copyable (59 each), under AN.COPY.minPnl made all-time
   * or no measured gain left for a copier after its own costs (AN.copyKeep).
   * Copyable from AN.COPY.copyableAt. Null with fewer than AN.COPY.minClosed closed positions.
   */
  AN.COPY = { minClosed: 3, fullClosed: 10, minPnl: 500, copyableAt: 60, careAt: 45, fullPnl: 10000, fullRoi: 50 };
  AN.copyScore = function (row) {
    const c = row.copy; const s = (row.stats && row.stats.all) || {};
    const K = AN.COPY;
    if (!c || !(c.closed >= K.minClosed)) return null;
    const cl = (x, a, b) => Math.min(b, Math.max(a, x));
    const parts = [];
    const daysSince = c.lastAt ? (U.now() - c.lastAt) / U.DAY : null;
    const add = (pillar, key, label, v, w, note) => { parts.push({ pillar, key, label, v: v == null ? null : cl(v, 0, 1), w, note }); };
    // results, on the all-time PnL the pages show beside the score: Meridian's (row.basis 'app'), or the site's net figure
    // on a row built before; drawdown and consistency stay on the site's net PnL
    const basisTxt = AN.isAppBasis(row) ? ' (as Meridian\'s app)' : ' (the site\'s net figure)';
    add('results', 'profit', 'Profit', s.pnl > 0 ? cl(Math.log10(s.pnl) / Math.log10(K.fullPnl), 0, 1) : 0, 0.6, s.pnl > 0 ? `all-time PnL ${U.fmtUsd(s.pnl, { sign: true, dp: 0 })}${basisTxt} (${U.fmtUsd(K.fullPnl, { dp: 0 })}+ for full marks)` : 'not profitable so far' + basisTxt);
    add('results', 'roi', 'Return on deposits', s.roi == null ? null : cl(s.roi / K.fullRoi, 0, 1), 0.4, s.roi == null ? 'no deposits on record' : `ROI ${U.fmtPct(s.roi, { dp: 0 })} (${K.fullRoi}%+ for full marks)`);
    // risk
    add('risk', 'dd', 'Drawdown', s.ddPct == null ? null : cl(1 - s.ddPct / 60, 0, 1), 0.35, s.ddPct == null ? 'no drawdown on record' : `max drawdown ${U.fmtDd(s.ddPct)} (on the site's net PnL)`);
    add('risk', 'liq', 'Liquidations', cl(1 - (c.liq / Math.max(c.closed, 1)) * 4, 0, 1), 0.25, c.liq ? `${c.liq} liquidated of ${c.closed}` : 'never liquidated');
    add('risk', 'steady', 'Consistency', c.weeksActive >= 2 ? c.weeksPos / c.weeksActive : null, 0.25, c.weeksActive >= 2 ? `${c.weeksPos} of ${c.weeksActive} active weeks profitable (weeks start Monday 00:00 UTC)` : 'fewer than 2 active weeks');
    add('risk', 'conc', 'Concentration', c.top == null ? null : cl(1 - (c.top - 30) / 70, 0, 1), 0.15, c.top == null ? 'no winning position yet' : `largest win is ${U.fmtPct(c.top, { dp: 0 })} of all wins`);
    // copy friction
    const scalp = c.closed ? c.hold.scalp / c.closed : 0, intra = c.closed ? c.hold.intra / c.closed : 0;
    // what a copier keeps of the leader's result per position (AN.copyKeep); a leader whose positions do not make money
    // after fees leaves nothing to keep: a measured zero, not an unknown
    const KP = AN.copyKeep(c);
    add('friction', 'edge', 'Kept by a copier', KP == null ? null : KP.kept == null ? 0 : KP.kept / 100, 0.45, KP == null ? 'not measurable yet' : KP.kept == null ? 'the leader\'s positions do not make money after fees and funding: nothing to keep'
      : KP.kept <= 0 ? `a copier's costs (${U.fmtNum(KP.cost, 1)} bps a position) are more than the leader makes (${U.fmtNum(KP.lead, 1)} bps)` : `a copier keeps ${U.fmtPct(KP.kept, { dp: 0 })} of the leader's ${U.fmtNum(KP.lead, 1)} bps a position after fees, slippage and a minute's delay`);
    add('friction', 'hold', 'Hold times', cl(1 - scalp - intra * 0.4, 0, 1), 0.25, `median hold ${c.holdMed == null ? '—' : U.fmtDuration(c.holdMed)} · ${U.fmtPct(scalp * 100, { dp: 0 })} scalps`);
    add('friction', 'slip', 'Slippage for a copier', c.slipBps == null ? null : cl(1 - c.slipBps / 30, 0, 1), 0.15, c.slipBps == null ? 'no book data' : `${U.fmtNum(c.slipBps, 1)} bps to enter ${U.fmtUsd(c.copySize || AN.COPY_SIZE, { compact: true, dp: 0 })} at today's depth` + (c.slipOwnBps != null && c.slipOwnBps > c.slipBps ? ` (${U.fmtNum(c.slipOwnBps, 1)} bps at their own ${U.fmtUsd(c.notMed, { compact: true, dp: 0 })})` : ''));
    add('friction', 'depth', 'Depth for their big trades', c.depthOk == null ? null : c.depthOk / 100, 0.15, c.depthOk == null ? 'no book data' : `${U.fmtPct(c.depthOk, { dp: 0 })} of a ${U.fmtUsd(c.notP90 || 0, { compact: true, dp: 0 })} order fills within 1%`);
    // a pillar is the weighted mean of its known parts (unknown parts are left out, not counted as zero)
    const pillar = (name) => { const ps = parts.filter((p) => p.pillar === name && p.v != null); const w = U.sum(ps, (p) => p.w); return w ? (U.sum(ps, (p) => p.v * p.w) / w) * 100 : 0; };
    const results = pillar('results'), risk = pillar('risk'), friction = pillar('friction');
    let total = 0.55 * results + 0.25 * risk + 0.2 * friction;
    const raw = total;   // before the caps, for the page's formula line
    // the hard limits: a single one must not be averaged away by strong pillars. Each carries its reason for the page.
    const caps = [];
    const cap = (at, why) => { if (total > at) { total = at; } caps.push({ at, why }); };
    const losing = !(s.pnl > 0);
    if (losing) cap(30, 'not profitable so far');
    if (daysSince != null && daysSince > 30) cap(50, `no trade for ${Math.round(daysSince)} days`);
    if (s.ddPct != null && s.ddPct >= 60) cap(50, `max drawdown ${U.fmtDd(s.ddPct)}`);
    if (c.closed && c.liq / c.closed >= 0.25) cap(50, `${c.liq} of ${c.closed} positions ended in liquidation`);
    if (!losing && s.pnl < K.minPnl) cap(K.copyableAt - 1, `under ${U.fmtUsd(K.minPnl, { dp: 0 })} made all-time: listed, not counted as copyable`);
    if (!losing && KP && !(KP.kept > 0)) cap(K.copyableAt - 1, 'no measured gain for a copier: ' + (KP.kept == null ? 'the leader\'s positions make nothing after fees and funding' : 'its costs take all of the leader\'s result per position'));
    if (!losing && c.offUsd > 0.25 * s.pnl) cap(K.copyableAt - 1, `${U.fmtUsd(c.offUsd, { dp: 0 })} of its profit came from fills more than ${U.fmtPct(AN.OFF_MARKET * 100, { dp: 0 })} better than the market price at that moment: a copier does not get those`);
    if (!losing && c.mirror >= AN.MIRROR.share) cap(K.copyableAt - 1, `${U.fmtPct(c.mirror * 100, { dp: 0 })} of its gains came from positions another account held the other way round in the same minutes: one half of a hedge`);
    if (!losing && c.closed < K.fullClosed) cap(K.copyableAt - 1, `${c.closed} closed positions: under ${K.fullClosed}, too few to tell skill from luck`);
    const verdict = losing ? 'Losing so far' : total >= K.copyableAt ? 'Copyable' : total >= K.careAt ? 'Copy with care' : 'Hard to copy';
    return { total: Math.round(total), raw: Math.round(raw), results: Math.round(results), risk: Math.round(risk), friction: Math.round(friction), verdict, losing, parts, caps: caps.filter((x) => x.at <= Math.round(total) + 0.5) };
  };

  /** row.since = {at, pnl, closed}: when the site first called the account Copyable, with its all-time PnL and closed
   *  positions then. Carried from build to build and never dropped, so that nobody is left out because it went badly. */
  AN.keepSince = function (rows, prevs, now) {
    const old = new Map();
    for (const s of prevs || []) for (const r of (s && Array.isArray(s.rows) ? s.rows : [])) if (r && r.since && r.since.at > 0 && !(old.get(r.sid) && old.get(r.sid).at <= r.since.at)) old.set(r.sid, r.since);
    for (const r of rows) {
      if (old.has(r.sid)) { r.since = old.get(r.sid); continue; }
      const sc = AN.copyScore(r); if (sc && sc.verdict === 'Copyable') r.since = { at: now, pnl: Math.round(r.stats.all.pnl * 100) / 100, closed: r.copy.closed };
    }
    return rows;
  };
  /** How the label has done: over every account ever called Copyable that has closed at least one position since,
   *  {called, traded, up, median (PnL made since, USD), from (the first label)}; null before the first label */
  AN.labelRecord = function (rows) {
    const all = (rows || []).filter((r) => r && r.since && r.since.at > 0 && r.stats && r.stats.all); if (!all.length) return null;
    const made = all.filter((r) => r.copy && r.copy.closed > r.since.closed).map((r) => r.stats.all.pnl - r.since.pnl).sort((a, b) => a - b), m = made.length >> 1;
    return { called: all.length, traded: made.length, up: made.filter((x) => x > 0).length, median: made.length ? (made.length % 2 ? made[m] : (made[m - 1] + made[m]) / 2) : null, from: Math.min(...all.map((r) => r.since.at)) };
  };

  /** Describe an order's stop / grouping semantics. */
  AN.orderMeta = function (o) {
    const stop = U.num(o.stopPrice) > 0;
    return {
      stop,
      kind: stop ? (String(o.stopType) === '0' ? 'TP' : 'SL') : null,
      trigger: String(o.stopPriceType) === '0' ? 'last' : 'mark',
      oco: !!o.groupId && String(o.groupContingencyType) === '1',
      oto: !!o.groupId && String(o.groupContingencyType) === '0',
      whole: !!o.close || U.num(o.quantity) === 0,
      pending: o.status === 'PENDING' || o.triggered === 'NOT_TRIGGERED',
    };
  };

  /**
   * Attach exit levels to accountState position rows from the account's active orders (working + pending).
   * Sets r.tp and r.sl: arrays of {price, qty (null = whole position), kind:'stop'|'limit', trigger, oco, distPct, pnl, order},
   * nearest to the mark first. Stops use the exchange's TP/SL type; a reduce-only limit order on the closing side
   * counts as a limit exit and is a take profit when it sits beyond the entry price.
   */
  AN.attachStops = function (rows, orders) {
    for (const r of rows) {
      const closingSide = r.long ? '1' : '0';
      const tp = [], sl = [];
      for (const o of orders || []) {
        if (o.productId !== r.p.productId || String(o.side) !== closingSide) continue;
        if (!/^(NEW|PENDING|FILLED_PARTIAL)$/.test(o.status)) continue;
        const m = AN.orderMeta(o);
        let price, kind;
        if (m.stop) { price = U.num(o.stopPrice); kind = 'stop'; }
        else { if (!(o.reduceOnly || o.close)) continue; price = U.num(o.price); if (!(price > 0)) continue; kind = 'limit'; }
        // availableQuantity does not go down as the order fills, so the unfilled part is it less what has filled
        const remaining = Math.max(0, (U.num(o.availableQuantity) || U.num(o.quantity)) - U.num(o.filled));
        if (!m.whole && !(remaining > 0)) continue;   // a fully consumed remainder is not a whole-position exit
        const qty = m.whole ? null : Math.min(remaining, r.abs);
        const ref = r.mark || r.entry;
        const distPct = ref > 0 ? ((price - ref) / ref) * 100 : null;
        const pnl = (r.long ? 1 : -1) * (qty == null ? r.abs : qty) * (price - r.entry);
        const e = { price, qty, kind, trigger: m.trigger, oco: m.oco, distPct, pnl, order: o };
        const isTp = m.stop ? m.kind === 'TP' : (r.long ? price >= r.entry : price <= r.entry);
        (isTp ? tp : sl).push(e);
      }
      const near = (a, b) => Math.abs(a.distPct == null ? 0 : a.distPct) - Math.abs(b.distPct == null ? 0 : b.distPct);
      r.tp = tp.sort(near); r.sl = sl.sort(near);
    }
    return rows;
  };

  // ---------- The stop map (Dashboard): what fires as the price moves ----------
  /** How much of each stop map level can fire (a Map level → quantity), each position counted once: walking from the mark
   *  outwards on each side, its exits take its size in the order the price reaches them (a stop before a liquidation at
   *  the same price) and its liquidation takes what is left, so an exit behind a whole-position one, or behind the
   *  liquidation, gets 0. As if the price moves there step by step: a gap can jump past a stop to the liquidation.
   *  levels: { kind 'TP'|'SL'|'ENTRY'|'LIQ', price, qty, pos (the position's key), posQty (its size) }; an entry stop
   *  (no pos) opens a position of its own and fires whole. */
  AN.stopFires = (levels, mark) => {
    const fires = new Map(), byPos = new Map();
    for (const l of levels) {
      if (!l.pos) { fires.set(l, l.qty); continue; }
      if (!byPos.has(l.pos)) byPos.set(l.pos, []);
      byPos.get(l.pos).push(l);
    }
    for (const exits of byPos.values()) for (const up of [false, true]) {
      let left = exits[0].posQty;
      const side = exits.filter((l) => (up ? l.price > mark : l.price <= mark))
        .sort((a, b) => (up ? a.price - b.price : b.price - a.price) || (a.kind === 'LIQ') - (b.kind === 'LIQ'));
      for (const l of side) { const q = Math.max(0, l.kind === 'LIQ' ? left : Math.min(l.qty, left)); fires.set(l, q); left -= q; }
    }
    return fires;
  };

  /** Within pct of the mark, in dollars at the levels' prices, each position once (fires: AN.stopFires; without it every
   *  level whole): sells, the stops below the mark that sell into the order book as the price falls to them (longs'
   *  stop-losses, sell entry stops; a stop fires as a market order), buys, those above that buy as it rises (shorts'
   *  stop-losses, buy entry stops), and liqDown / liqUp, the longs below and shorts above that are liquidated there,
   *  which Meridian hands to its liquidator account instead of sending them into the book. Take-profits trade against
   *  the move and are not counted. levels also carry flow ('sell' | 'buy') and mech ('stop' | 'limit' | 'liq'). */
  AN.stopPressure = (levels, mark, pct, fires) => {
    const lo = mark * (1 - pct / 100), hi = mark * (1 + pct / 100);
    const r = { sells: 0, buys: 0, liqDown: 0, liqUp: 0 };
    for (const l of levels) {
      const q = fires && fires.has(l) ? fires.get(l) : l.qty;
      if (!(q > 0)) continue;
      const below = l.price <= mark && l.price >= lo, above = l.price > mark && l.price <= hi;
      if (l.kind === 'LIQ') { if (below) r.liqDown += q * l.price; else if (above) r.liqUp += q * l.price; }
      else if (l.mech === 'stop' && l.kind !== 'TP') { if (below && l.flow === 'sell') r.sells += q * l.price; else if (above && l.flow === 'buy') r.buys += q * l.price; }
    }
    return r;
  };

  /** One market's levels as dots for the Dashboard's maps, whose axis every market shares: percent from its mark. The
   *  levels within `range` percent of the mark are grouped in bins of the axis (2 × range ÷ bins wide) and by lane, a dot
   *  for each group at its dollar-weighted distance; those beyond are only summed (beyond.down / beyond.up: { usd, n }).
   *  what 'stops': the orders, each at what of it can fire (fires: AN.stopFires, each position once; one that cannot is
   *  left out), in the lane of what it does to the book ('sell' | 'buy'), a take-profit (tp: it trades against the move
   *  that reaches it) apart from the stops that add to the move. what 'liq': the liquidation prices, each at its
   *  position's whole size, lanes 'long' | 'short'; a dot is `guarded` when a stop-loss closes every position in it
   *  first (a gap can still jump past the stops). A dot under `min` dollars is left out.
   *  → { dots: [{ d, price, exact (one price), usd, n, lane, tp, guarded, items }] by distance, beyond, maxUsd } */
  AN.levelDots = (levels, mark, fires, o = {}) => {
    const what = o.what || 'stops', range = o.range || 10, bins = o.bins || 80, min = o.min || 0;
    const beyond = { down: { usd: 0, n: 0 }, up: { usd: 0, n: 0 } };
    if (!(mark > 0)) return { dots: [], beyond, maxUsd: 0 };
    const w = (2 * range) / bins, groups = new Map();
    for (const l of levels) {
      const liq = l.kind === 'LIQ';
      if (liq !== (what === 'liq') || !(l.price > 0)) continue;
      const fired = fires && fires.has(l) ? fires.get(l) : l.qty;
      const qty = liq ? l.qty : fired;
      if (!(qty > 0)) continue;
      const usd = qty * l.price, d = (l.price / mark - 1) * 100;
      if (Math.abs(d) > range) { const b = d > 0 ? beyond.up : beyond.down; b.usd += usd; b.n++; continue; }
      const lane = liq ? l.posSide : l.flow, tp = !liq && l.kind === 'TP';
      const key = Math.round(d / w) + '|' + lane + (tp ? '|tp' : '');
      let g = groups.get(key);
      if (!g) groups.set(key, (g = { usd: 0, sum: 0, lane, tp, guarded: liq, lo: l.price, hi: l.price, items: [] }));
      g.usd += usd; g.sum += d * usd; g.items.push(l);
      if (l.price < g.lo) g.lo = l.price; if (l.price > g.hi) g.hi = l.price;
      if (liq && fired > 0) g.guarded = false;
    }
    const dots = [...groups.values()].filter((g) => g.usd >= min).map((g) => {
      const d = g.sum / g.usd, exact = g.lo === g.hi;
      return { d, price: exact ? g.lo : mark * (1 + d / 100), exact, usd: g.usd, n: g.items.length, lane: g.lane, tp: g.tp, guarded: g.guarded, items: g.items };
    }).sort((a, b) => a.d - b.d);
    return { dots, beyond, maxUsd: dots.reduce((m, x) => Math.max(m, x.usd), 0) };
  };

  /** Where a position's margin is gone, the rest of its pool held where it is (its bankruptcy price): its pool's equity
   *  is 0 there. Meridian's liquidator takes a liquidated position over at that price. For a position alone in its pool
   *  (an mPerp) it is the liquidation price × (1 − k) for a long, × (1 + k) for a short (k: its maintenance rate).
   *  r: an AN.accountState position row; null without a price. */
  AN.bankruptcyPrice = (r) => (r && r.abs > 0 && r.mark > 0 && r.pool && Number.isFinite(r.pool.equity)
    ? Math.max(0, r.long ? r.mark - r.pool.equity / r.abs : r.mark + r.pool.equity / r.abs) : null);

  /** How big a jump of the price, in percent from the mark (0.1 steps up to max; null: not within it), would leave
   *  Meridian's liquidator a bigger loss than its pool, each way. It takes every position the jump liquidates over at the
   *  position's bankruptcy price: a jump past that price costs it the difference, one that stops short of it earns it
   *  the margin left. When its pool cannot cover the loss, Meridian auto-deleverages: it force-closes positions on the
   *  winning side, outside the order book. A jump is a gap (a reopening), so each position it crosses counts whole, its
   *  stops passed too. liqs: { price (the liquidation price), bk (the bankruptcy price), qty, posSide }. */
  AN.liquidatorDrain = (liqs, mark, pool, max = 30) => {
    const at = (up) => {
      if (!(mark > 0) || !(pool >= 0)) return null;
      for (let i = 1; i <= max * 10; i++) {
        const x = mark * (1 + (up ? i : -i) / 1000);
        let loss = 0;
        for (const l of liqs) {
          if (l.bk == null) continue;
          if (up ? l.posSide === 'short' && l.price <= x : l.posSide === 'long' && l.price >= x) loss += l.qty * (up ? x - l.bk : l.bk - x);
        }
        if (loss > pool) return i / 10;
      }
      return null;
    };
    return { down: at(false), up: at(true) };
  };

  /**
   * TP / SL as Meridian's app shows them on an open position (its positions table): the stop price of the whole-position
   * take profit and stop loss among the untriggered stop orders (status PENDING) that close the position (close: true)
   * on its closing side, the nearest to the price of each kind when there are several (a long: the lowest take profit,
   * the highest stop loss; a short the other way). Partial ones (close: false; not a conditional entry the app placed)
   * are only counted, in groups (an OCO pair is one), per market: Meridian prints "Partial: n" or "n Details". Orders
   * of an OTO bracket whose entry has not filled yet (triggered NOT_TRIGGERED, tagged otoc by the app) are left out.
   * Sets r.appTp, r.appSl (prices, null when none) and r.partialTpSl on accountState rows.
   */
  AN.appTpSl = function (rows, orders) {
    // the app's tags ride in clientOrderId: "ui0" + tags joined by "0" + "0" + a random part without zeros
    const tags = (o) => { const c = String(o.clientOrderId || ''); return c.startsWith('ui0') ? c.split('0').slice(1, -1) : []; };
    const live = (orders || []).filter((o) => o.status === 'PENDING' && !(o.triggered === 'NOT_TRIGGERED' && tags(o).includes('otoc')));
    const groups = new Map();
    for (const o of live) {
      if (o.close || o.stopType == null || tags(o).includes('cond')) continue;
      const g = groups.get(o.productId) || new Set();
      g.add(o.groupId && String(o.groupContingencyType) === '1' ? o.groupId : o.id); groups.set(o.productId, g);
    }
    for (const r of rows) {
      const closing = r.long ? '1' : '0';
      const whole = live.filter((o) => o.close && o.productId === r.p.productId && String(o.side) === closing && U.num(o.stopPrice) > 0);
      const px = (kind) => whole.filter((o) => String(o.stopType) === kind).map((o) => U.num(o.stopPrice));
      const tp = px('0'), sl = px('1');
      r.appTp = tp.length ? (r.long ? Math.min(...tp) : Math.max(...tp)) : null;
      r.appSl = sl.length ? (r.long ? Math.max(...sl) : Math.min(...sl)) : null;
      r.partialTpSl = (groups.get(r.p.productId) || new Set()).size;
    }
    return rows;
  };

  /** A position's result as Meridian's app shows it under Closed P&L: realized PnL − funding settled (+ = paid) − trading
   *  fees, mPerp position fees not in it; pct on the notional opened (its Closed P&L %). The site's net figure takes
   *  the position fees off too (AN.positionStats). */
  AN.closedPnl = (p) => {
    const pnl = U.num(p.realizedPnl) - U.num(p.fundingAccruedUsd) - U.num(p.feesAccruedUsd);
    const n = U.num(p.totalIncreaseNotional);
    return { pnl, pct: n > 0 ? (pnl / n) * 100 : null, site: pnl - U.num(p.positionFeeAccruedUsd) };
  };

  // ---------- the order book ----------
  /** The book's centre as Meridian's app shows it: the mid price, (best ask + best bid) ÷ 2, and the spread as a percent
   *  of it. Nulls while a side is empty. */
  AN.bookMid = (bestAsk, bestBid) => (bestAsk > 0 && bestBid > 0 ? { mid: (bestAsk + bestBid) / 2, spreadPct: ((bestAsk - bestBid) / ((bestAsk + bestBid) / 2)) * 100 } : { mid: null, spreadPct: null });
  /** One side's levels, [[price, size]] from the touch outwards, with Meridian's Total: the size from the touch out to the
   *  level (c, in the base asset). usd: the same levels' value, each at its own price (a running size × the level's
   *  price would turn a dust bid far from the touch into a few dollars). [{p, q, c, usd}] */
  AN.bookDepth = (levels) => { let c = 0, usd = 0; return (levels || []).map(([p, q]) => { c += q; usd += q * p; return { p, q, c, usd }; }); };

  // ---------- the order book, order by order ----------
  // The public book (L2Book, market-liquidity) has every price level but not who rests there. Every subaccount's
  // working orders (GET /v1/order?isWorking=true, public per subaccount) add up to it level by level, so read from all
  // subaccounts they give each resting limit order with the account that placed it.

  /** The resting limit orders among order rows (A.openOrders / A.activeOrders): a LIMIT that is live (not a stop still
   *  waiting for its trigger, not pending) with quantity left. owner(subaccountId) → the account address, if known.
   *  Returns [{id, sid, account, productId, side 'a' (sell) | 'b' (buy), price, qty (the unfilled part, as the book
   *  shows it), createdAt, expiresAt (ms, null if none), postOnly, reduceOnly}]. */
  AN.restingOrders = function (rows, owner) {
    const out = [];
    for (const o of rows || []) {
      if (!o || o.type !== 'LIMIT' || o.triggered === 'NOT_TRIGGERED' || !(o.status === 'NEW' || o.status === 'FILLED_PARTIAL')) continue;
      const price = U.num(o.price);
      // availableQuantity does not go down as the order fills (AN.attachStops): the unfilled part is it less what filled
      const qty = Math.max(0, (U.num(o.availableQuantity) || U.num(o.quantity)) - U.num(o.filled));
      if (!(price > 0) || !(qty > 0)) continue;
      out.push({ id: o.id, sid: o.subaccountId, account: owner ? owner(o.subaccountId) || null : null, productId: o.productId,
        side: String(o.side) === '1' || o.side === 'SELL' ? 'a' : 'b', price, qty, createdAt: U.num(o.createdAt) || null,
        expiresAt: U.num(o.expiresAt) > 0 ? U.num(o.expiresAt) * 1000 : null, postOnly: !!o.postOnly, reduceOnly: !!o.reduceOnly });
    }
    return out;
  };

  /** One product's resting orders summed per side and price: {a: Map price → qty, b: Map}. */
  AN.ordersAtLevels = function (orders, productId) {
    const lv = { a: new Map(), b: new Map() };
    for (const o of orders || []) if (o.productId === productId) lv[o.side].set(o.price, (lv[o.side].get(o.price) || 0) + o.qty);
    return lv;
  };

  /** The orders against the live book (asks, bids: Maps price → qty): levels where the two agree, and those that do not
   *  ({side, price, book, orders}, either 0 where it has nothing). Quantities carry 9 decimals; sums are compared to that. */
  AN.bookCheck = function (asks, bids, orders, productId) {
    const lv = AN.ordersAtLevels(orders, productId), differ = []; let matched = 0;
    for (const [side, live] of [['a', asks], ['b', bids]]) {
      for (const p of new Set([...live.keys(), ...lv[side].keys()])) {
        const b = Math.max(0, live.get(p) || 0), q = lv[side].get(p) || 0;
        if (!(b > 0) && !(q > 0)) continue;
        if (Math.abs(b - q) <= 1e-9 * Math.max(1, b)) matched++; else differ.push({ side, price: p, book: b, orders: q });
      }
    }
    return { matched, differ };
  };

  /** Interval start timestamp for an interval key. */
  AN.startFor = (interval, accountCreatedAt) => {
    const len = AN.INTERVALS[interval];
    if (len === Infinity) return Math.max(0, Math.floor((accountCreatedAt || 1787900000000) / U.DAY) * U.DAY);
    return U.now() - len;
  };
})();
