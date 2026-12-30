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
   * pnl (= realized − fee − posFee + funding), deposit, withdrawal (positive, its fee in it), wfee (that fee), volume}.
   * upnl and equity (balance + upnl) are before the funding and position fees charged and not settled yet, as the archive
   * and the app's own figures have them.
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
    let lastBal = 0;
    for (const b of rows) {
      if (b.hasBalance) lastBal = b.balance; else b.balance = lastBal;
      b.pnl = b.realizedPnl - b.fee - b.posFee + b.funding; b.equity = b.balance + b.upnl;
    }
    return rows;
  };

  /** The ledger's series of a subaccount over [start, now], with one bucket more before it for the differences. */
  AN.loadSeries = async function (sid, { start, resolution, signal, ttl, withVolume = true, withUpnl = true }) {
    const res = A.RES[resolution], s = Math.max(0, Math.floor(start / res.ms) * res.ms - res.ms);
    const read = (kind, on) => (on ? A.history(kind, sid, { start: s, resolution, signal, ttl }) : Promise.resolve([]));
    const [balance, upnl, volume] = await Promise.all([read('balance', true), read('unrealized-pnl', withUpnl), read('volume', withVolume)]);
    return AN.buildSeries({ balance, upnl, volume });
  };

  // ---------- What an account made over an interval ----------
  /** An interval's first moment, as Meridian's app counts it: so many days before this hour began, or the hour the account
   *  was created in (all time, and an account younger than the interval). */
  AN.startFor = (iv, createdAt, now = U.now()) => {
    const hour = (t) => Math.floor(t / U.HOUR) * U.HOUR, born = hour(U.num(createdAt) || 1787900000000), len = AN.INTERVALS[iv];
    return Number.isFinite(len) ? Math.max(hour(now) - len, born) : born;
  };
  /** The moment that windows are read for: the exchange's figures can be from before this hour began (at: their moment, where it
   *  is known; else up to 6 minutes ago), and their windows with them */
  const readAt = (o) => Math.min((o && o.at) || Infinity, U.now() - 6 * 60000);
  /** An interval's buckets (AN.resFor), oldest first: the exchange's history of equity and net P&L (A.performanceHistory), or
   *  the same from its ledger where that cannot be read. The first one may begin before the interval does (o.at: readAt). */
  AN.loadRows = async function (sid, iv, createdAt, o) {
    const resolution = AN.resFor(iv), from = AN.startFor(iv, createdAt, readAt(o)), len = AN.INTERVALS[iv], { ms } = A.RES[resolution], bucket = (t) => Math.floor(t / ms);
    // a minute or two short of the whole length, which the archive takes in one request, wherever the first bucket is the
    // same one (in the last two minutes before that bucket ends it would be the next)
    const near = (Math.ceil((U.now() - len) / 60000) + 1) * 60000, begin = bucket(near) === bucket(from) ? Math.max(from, near) : from;
    // (a span under one bucket is refused, which all time by days is on the day an account is opened: a bucket more, as AN.volumeRows)
    const start = U.now() - begin < 2 * ms ? begin - ms : begin;
    // (an empty one says nothing yet, not that nothing was made: the archive follows within minutes. Beside the exchange's own figures,
    // o.perf, the build needs no more than that)
    try { const rows = await A.performanceHistory(sid, Object.assign({ start, resolution }, o)); if (rows.length || (o && o.perf && await o.perf)) return rows; } catch (e) { if (e && e.name === 'AbortError') throw e; }
    return AN.ledgerRows(await AN.loadSeries(sid, Object.assign({ start: from, resolution, withVolume: false }, o)));
  };
  /** A ledger series as such rows: a bucket made its realized PnL and settled funding, less its trading, position and
   *  transfer fees, + the change in unrealized PnL. */
  AN.ledgerRows = (series) => { let up = 0; return series.map((b) => { const r = { t: b.t, equity: b.equity, deposit: b.deposit, withdrawal: b.withdrawal - b.wfee, pnl: b.pnl - b.wfee + b.upnl - up }; up = b.upnl; return r; }); };
  /**
   * An interval's figures. p: the exchange's own (A.performance, its period), or null where they could not be read: then
   * the same are worked out from the rows (AN.loadRows), from the start of the first bucket (up to 7 hours before the
   * interval's: what it made cannot be divided without p). The return is then the same too, compounded from the exchange's
   * own for each bucket (exact; from its ledger, which has none, it is one return per bucket instead of per hour: not
   * exact), and the drawdown, read at the buckets' ends instead of every hour, may be larger than found (ddFloor).
   * o: {iv, createdAt, now (the moment p is from)}.
   * pnl: net, equity now − equity then − deposits + withdrawals; roi: pnl ÷ (equity then + deposits since); twr: the
   * time-weighted return; ddPct: the largest fall of that return; ddUsd: of the pnl, at the buckets' ends; sharpe: of the
   * buckets' returns; closed and winRate: of the positions closed in it (null without p).
   * curve: [{t, v}], what was made since the start at each bucket's end and now; bars: [{t (a bucket's start), v}], what
   * each bucket made. Both end at pnl.
   */
  AN.periodStats = function (p, rows, { iv, createdAt, now = U.now() }) {
    const ms = A.RES[AN.resFor(iv)].ms, start = p ? p.from : AN.startFor(iv, createdAt, now);
    const bars = (rows || []).filter((r) => r.t + ms > start && r.t < now).map((r) => ({ t: r.t, v: r.pnl, eq: r.equity, dep: r.deposit, wd: r.withdrawal, ret: r.ret })), first = bars[0];
    const from = p || !first ? start : Math.max(Math.min(start, first.t), AN.startFor('all', createdAt, now));
    const opening = p ? p.opening : first ? first.eq - first.v - first.dep + first.wd : 0;   // (what was there before the first bucket)
    const dep = U.sum(bars, (b) => b.dep), wd = U.sum(bars, (b) => b.wd);
    // a bucket that began before the interval did (30 days back falls inside an 8-hour one) counts from the interval's first
    // moment: its last equity less the opening one, less what was moved in after that moment. So does one that begins later:
    // what was made before it, in a bucket that is missing, is in it. Not the bucket the account was created in: nothing was before
    // it, and money paid in since p's moment, which the rows have and p has not, was drawn as a profit of that first day
    if (p && first && first.t !== from && !(first.t < from && from <= AN.startFor('all', createdAt, now))) {
      const since = (sum, later, own) => U.clamp(sum - later, 0, first.t > from ? Infinity : own), paid = since(p.deposits, dep - first.dep, first.dep);
      first.v = first.eq - opening - paid + since(p.withdrawals, wd - first.wd, first.wd); first.dep = paid;
    }
    const pnl = p ? p.pnl : U.sum(bars, (b) => b.v);
    // the bucket in progress gives way to now; none there yet (the archive follows within minutes, and an account may be new): one is added
    if (!first || bars[bars.length - 1].t + ms <= now) bars.push({ t: Math.floor(now / ms) * ms, v: 0, eq: first ? bars[bars.length - 1].eq : opening, dep: 0, wd: 0, ret: 0 });
    let v = 0, peak = 0, ddUsd = 0, eq = opening, idx = 1, top = 1, dd = 0, exact = true, moved = 0;
    const curve = [{ t: Math.min(from, now), v: 0 }], rets = [];
    bars.forEach((b, i) => {
      if (i === bars.length - 1) b.v = Math.round((pnl - v) * 1e9) / 1e9 || 0;   // (the archive's 9 decimals: what a sum leaves over made "This month <$0.01" of nothing)
      v += b.v; curve.push({ t: Math.min(b.t + ms, now), v });
      if (v > peak) peak = v; if (peak - v > 0.005) ddUsd = Math.max(ddUsd, peak - v);
      // a bucket's return is on the capital it had, the equity at its start and what was paid in during it: on the equity
      // alone, a day that began with $76 and took in $9,996 before losing $956 counted as −1,259 %
      const base = eq + b.dep; if (base > 1) { const r = b.v / base; rets.push(r); if (Math.abs(r) > 1e-9 && !AN.feesAlone(b.v, b.wd)) moved++; if (b.ret == null && ms > U.HOUR) exact = false; idx *= Math.max(0, 1 + (b.ret == null ? r : b.ret)); top = Math.max(top, idx); dd = Math.max(dd, 1 - idx / top); }
      eq = b.eq;
    });
    // Sharpe from a handful of returns, or from a day or two of them, is noise (AN.sharpeError): it needs AN.SHARPE.returns
    // of them that cover AN.SHARPE.days, so there is none for 24h, and AN.SHARPE.moved that trading made, not the fees of
    // withdrawals alone (AN.feesAlone: an account that did nothing but withdraw showed a Sharpe of -6.5)
    let sharpe = null;
    if (rets.length >= AN.SHARPE.returns && moved >= AN.SHARPE.moved && rets.length * ms >= AN.SHARPE.days * U.DAY) {
      const mean = U.sum(rets) / rets.length, sd = Math.sqrt(U.sum(rets, (x) => (x - mean) ** 2) / (rets.length - 1));
      if (sd > 0) sharpe = (mean / sd) * Math.sqrt((365 * U.DAY) / ms);
    }
    const deposits = p ? p.deposits : dep, capital = Math.max(opening, 0) + deposits;
    return { pnl, roi: capital > 1 ? (pnl / capital) * 100 : null, twr: p ? p.twr : rets.length ? (idx - 1) * 100 : null, ddPct: p ? p.dd : rets.length ? dd * 100 : null, ddUsd, sharpe, closed: p ? p.closed : null, winRate: p ? p.winRate : null,
      exact: !!p || exact, ddFloor: !p && ms > U.HOUR, from, opening, deposits, withdrawals: p ? p.withdrawals : wd, curve, bars: bars.map((b) => ({ t: b.t, v: b.v })) };
  };
  /** Whether the archive's ledger (AN.buildSeries) does not have an account's balance of now yet: it follows within minutes */
  AN.behind = (ledger, balance) => { const last = ledger[ledger.length - 1]; return !last || Math.abs(last.balance - balance) > 0.01; };
  /**
   * What an account has made up to this moment. The exchange works its figures out about every five minutes, while the equity
   * beside them on the page moves with every price: what the equity moved by since then goes on top of each interval's PnL and
   * its return. Not where something may have been paid in or out meanwhile: the ledger (its buckets: ms) is behind the balance,
   * or has a transfer in a bucket that goes on after that moment, unless the exchange has counted as much as the ledger since
   * the interval iv began (then it was before that moment: a day's bucket holds this morning's deposit all day).
   * perf: A.performance, or null: then the last of the rows (AN.loadRows) is moved on; acct: AN.accountState, now (null: not
   * known). → {perf, rows, at: the moment they stand for}
   */
  AN.upToNow = function ({ perf, rows = [], ledger = [], acct, ms, now = U.now(), iv }) {
    const end = rows[rows.length - 1], was = perf ? perf.equity : end ? end.equity : null, since = perf ? perf.at : end ? end.t : now;
    const p = perf && perf[iv], its = p ? ledger.filter((b) => b.t + ms > U.num(p.from)) : [], same = (f, theirs) => Math.abs(U.sum(its, f) - theirs) < 0.01, counted = !!p && same((b) => b.deposit, p.deposits) && same((b) => b.withdrawal - U.num(b.wfee), p.withdrawals);
    if (!acct || was == null || AN.behind(ledger, acct.balance) || (!counted && ledger.some((b) => b.t + ms > since && (b.deposit || b.withdrawal)))) return { perf, rows, at: perf ? perf.at : now };
    const equity = acct.balance + acct.grossUpnl, up = equity - was, by = was > 1 ? Math.max(0, equity / was) : 1;
    if (!perf) return { perf, at: now, rows: rows.slice(0, -1).concat({ ...end, equity, pnl: end.pnl + up, ret: end.ret == null ? end.ret : (1 + end.ret) * by - 1 }) };
    const on = { ...perf, at: now, equity }; for (const iv of Object.keys(AN.INTERVALS)) { const p = perf[iv]; on[iv] = { ...p, pnl: p.pnl + up, twr: p.twr == null ? null : ((1 + p.twr / 100) * by - 1) * 100 }; }
    return { perf: on, rows, at: now };
  };

  /** The fewest returns a Sharpe is worked out from, how many of them made by trading (not 0, nor the fee of a withdrawal
   *  alone: AN.feesAlone), and the days they cover (AN.periodStats). */
  AN.SHARPE = { returns: 10, moved: 3, days: 5 };
  /** Daily bars (AN.periodStats) as UTC months: [{t: its first moment, v}], oldest first. */
  AN.byMonth = (bars) => { const m = new Map(); for (const b of bars) { const d = new Date(b.t), t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth()); m.set(t, (m.get(t) || 0) + b.v); } return Array.from(m, ([t, v]) => ({ t, v })); };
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
      // (a limit order in the book trades against the move, also where it closes at a loss: above the price a sell was drawn as a stop-loss)
      for (const [kind, list] of [['TP', p.tp], ['SL', p.sl]]) for (const e of list) {
        used.add(e.order.id); const qty = e.qty == null ? p.abs : e.qty;
        add({ productId: p.p.productId, price: e.price, kind: e.kind === 'limit' ? 'TP' : kind, posSide, qty, usd: qty * e.price, mech: e.kind, trigger: e.trigger, oco: e.oco, pos, posQty });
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
  /** What data/levels.json keeps of AN.readExits' answers (scripts/build-snapshot.mjs --perps): the fields AN.accountLevels
   *  and AN.accountState go by, under the same names, so the maps and a market's page are drawn from the file as from the
   *  exchange. Its figures as numbers, zeros left out, an order's id as its number in the account; of the limit orders only
   *  those that close a position it holds. */
  AN.slimExits = function (r) {
    const held = new Set(r.positions.map((p) => p.productId)); let n = 0;
    const slim = (x, figures, rest = []) => { const o = {}; for (const k of figures) { const v = U.num(x[k]); if (v) o[k] = v; } for (const k of rest) if (x[k] != null && x[k] !== false) o[k] = x[k]; return o; };
    const orders = (list) => list.filter((o) => U.num(o.stopPrice) > 0 || ((o.reduceOnly || o.close) && held.has(o.productId)))
      .map((o) => Object.assign({ id: ++n }, slim(o, ['quantity', 'availableQuantity', 'filled', 'price', 'stopPrice'], ['productId', 'side', 'status', 'stopType', 'stopPriceType', 'reduceOnly', 'close', 'groupContingencyType']), o.groupId ? { groupId: 1 } : null));
    return { pending: orders(r.pending), positions: r.positions.map((p) => slim(p, ['size', 'cost', 'fundingUsd', 'positionFeeUsd'], ['productId'])), working: orders(r.working), balances: r.balances.map((b) => slim(b, ['amount'], ['tokenAddress'])) };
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
  /** What stands behind a rate that is ranked with the others (AN.ranksBy). capital: dollars behind a return; the deposits
   *  that only try things out, $10 to $30, lie under it, a round $100 on it. closed: positions behind a win rate; two of
   *  three accounts with fewer than five show 100 % or 0 %, one in twenty of those with ten or more. */
  AN.RANKED = { capital: 100, closed: 10 };
  /** The capital a leaderboard row's return over iv was made on: PnL ÷ ROI, or what is there now less the PnL where that is
   *  more (a flat interval has no ROI to divide by, and cents divide badly). */
  AN.capitalOf = (r, iv) => { const s = r.stats[iv]; return Math.max(U.num(r.equity) - s.pnl, s.roi ? (s.pnl / s.roi) * 100 : 0); };
  /** Whether a leaderboard row has enough behind its rate `key` of iv (roi, ddPct, winRate, sharpe) to be ranked by it, best or
   *  worst first; one that has not comes after those that have. A Sharpe must be clear of chance on the side looked at:
   *  with either side, the clear losers stood right after the few clear winners. A drawdown must be more than the fees of
   *  withdrawals: the $1 of a single one took the first places. */
  AN.ranksBy = (r, key, iv, desc) => {
    const s = r.stats && r.stats[iv]; if (!s) return false;
    if (key === 'winRate') return U.num(s.closed != null ? s.closed : iv === 'all' ? r.closedCount : 0) >= AN.RANKED.closed;   // (a row of an older build: all-time only)
    return Math.round(AN.capitalOf(r, iv)) >= AN.RANKED.capital && (key !== 'ddPct' || !AN.onlyWithdrew(r, iv)) && (key !== 'sharpe' || (AN.sharpeStands(s.sharpe, iv, r.createdAt) && (s.sharpe > 0) === desc));
  };

  /** A curve of what was made (AN.periodStats) as at most `max` [unix seconds, USD] pairs from 0,
   *  evenly thinned with the last point kept: small enough to ship in the leaderboard snapshot. */
  AN.compactCurve = (curve, max = 60) => {
    if (!curve || curve.length < 2) return null;
    const base = curve[0].v; const n = curve.length; const out = [];
    const step = Math.max(1, (n - 1) / (max - 1));
    for (let f = 0; f < n - 1; f += step) { const p = curve[Math.round(f)]; out.push([Math.round(p.t / 1000), Math.round((p.v - base) * 100) / 100]); }
    const last = curve[n - 1]; out.push([Math.round(last.t / 1000), Math.round((last.v - base) * 100) / 100]);
    return out;
  };

  /** The window the Volume of the app's Trade Stats counts: 24h the hourly archive from the start of the hour 24 hours ago; 7D and 30D the daily one
   *  from the start of the hour 7 or 30 days ago, which the archive answers with the whole UTC day holding that moment; All
   *  since the subaccount was created. {from: the first bucket's start, unit: the bucket, all} */
  AN.appWindow = (interval, createdAt, now = U.now()) => {
    const sOH = Math.floor(now / U.HOUR) * U.HOUR;
    if (interval === '24h') return { from: sOH - U.DAY, unit: U.HOUR, all: false };
    const n = { '7d': 7, '30d': 30 }[interval];
    if (n) return { from: Math.floor((sOH - n * U.DAY) / U.DAY) * U.DAY, unit: U.DAY, all: false };
    return { from: Math.floor(U.num(createdAt) / U.DAY) * U.DAY, unit: U.DAY, all: true };
  };
  /** That window's buckets, [{t, volume}], in the interval's resolution or another one (o.at: readAt; one more at its start then) */
  AN.volumeRows = async (sid, iv, createdAt, o) => {
    // (the archive refuses a span under one bucket, which all time by days is on the day an account is opened: a bucket more)
    const { from } = AN.appWindow(iv, createdAt, readAt(o)), resolution = AN.resFor(iv), { ms } = A.RES[resolution];
    const rows = await A.history('volume', sid, Object.assign({ start: U.now() - from < 2 * ms ? from - ms : from, resolution }, o));
    return rows.map((r) => ({ t: U.num(r.time), volume: U.num(r.volumeUsd) })).filter((b) => b.t >= from);
  };
  /** The trading styles by the time positions are held on average: [name, up to]. The Leaderboard's filter and the glossary
   *  (js/app.js) take them from here. */
  AN.STYLES = [['Scalper', U.HOUR], ['Intraday', U.DAY], ['Swing', 7 * U.DAY], ['Long-term', Infinity]];
  AN.styleFromDuration = (ms) => (ms == null ? '—' : AN.STYLES.find(([, to]) => ms < to)[0]);
  /** What a position made, net: its realized PnL less trading fees, funding paid and position fees, the last only where asked
   *  for otherwise not counted (Meridian's Closed P&L: AN.closedPnl). */
  AN.netOf = (p, { positionFees = true } = {}) => U.num(p.realizedPnl) - U.num(p.feesAccruedUsd) - U.num(p.fundingAccruedUsd) - (positionFees ? U.num(p.positionFeeAccruedUsd) : 0);
  /** Won: it made money or broke even, as Meridian's Trade Stats count (c: a closed position of AN.positionStats). */
  AN.won = (c) => c.net >= 0;

  /** Position-level stats. Closed positions are those with size 0 and some decrease. */
  AN.positionStats = function (positions, ref) {
    const closed = [], open = [];
    for (const p of positions) {
      const size = U.num(p.size);
      const net = AN.netOf(p);
      const vol = U.num(p.totalIncreaseNotional) + U.num(p.totalDecreaseNotional);
      const row = { p, net, gross: U.num(p.realizedPnl), vol, duration: U.num(p.updatedAt) - U.num(p.createdAt), long: String(p.side) === '0', ticker: (ref && ref.byId[p.productId] && ref.byId[p.productId].displayTicker) || p.productId };
      if (size === 0 && U.num(p.totalDecreaseQuantity) > 0) closed.push(row); else if (size !== 0) open.push(row);
    }
    const wins = closed.filter(AN.won), losses = closed.filter((c) => !AN.won(c));
    const sumW = U.sum(wins, (c) => c.net), sumL = U.sum(losses, (c) => c.net);
    const byMarket = {};
    for (const c of closed.concat(open)) {
      const k = c.ticker; const b = byMarket[k] || (byMarket[k] = { ticker: k, count: 0, closed: 0, wins: 0, pnl: 0, vol: 0, longs: 0 });
      b.count++; b.vol += c.vol; if (c.long) b.longs++;
      if (c.p && U.num(c.p.size) === 0) { b.closed++; b.pnl += c.net; if (AN.won(c)) b.wins++; }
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
    // (fundingUsd, positionFeeUsd; + = paid), for "not in it yet". leverage as Meridian's app ("Trade Account
    // Leverage"): notional ÷ the pools' balance, not equity (its tooltip says equity; its code divides by the balance);
    // leverageEquity the notional ÷ equity. marginRatio: AN.marginRatio of the whole account, as the app's trade panel
    return { equity, balance, upnl, grossUpnl, notional, used, available, mm: mmTotal, unsettledFunding: U.sum(rows, (r) => r.funding), unsettledPositionFee: U.sum(rows, (r) => r.positionFee),
      leverage: balance > 0 ? notional / balance : null, leverageEquity: equity > 0 ? notional / equity : null, marginRatio: mmTotal > 0 ? AN.marginRatio(mmTotal, equity) : null,
      pools: poolList.sort((a, b) => b.equity - a.equity), positions: rows.sort((a, b) => b.notional - a.notional) };
  };

  /**
   * All leaderboard metrics for one subaccount (shared by the browser build and scripts/build-snapshot.mjs).
   * ctx: {signal}. Returns a plain JSON-serialisable row.
   * stats[iv]: {pnl, roi, twr, ddPct, closed, winRate} are the exchange's own (A.performance through AN.periodStats), volume
   * is counted as its app does (AN.appWindow), sharpe is the site's from the exchange's history. basis: 'net', or 'own' where
   * the exchange gave no figures and the site worked them out from its history (AN.periodStats: ddPct is then a floor); a row from a build
   * before 29 December 2026 (carried over for up to a week) has another one (AN.rowNote). owed: the funding and position
   * fees charged to the open positions and not settled yet, which no figure of the exchange's counts before they are.
   */
  AN.buildLeaderboardRow = async function (sa, ref, prices, ctx) {
    const sid = sa.id;
    const o = { signal: ctx && ctx.signal };
    // an unreadable total volume is unknown (null), never 0: with no balance and no open position, 0 would mark an
    // account that traded inactive and blank its row
    const [balances, positionsOpen, vol] = await Promise.all([A.balances(sid, o), A.openPositions(sid, o), A.totalVolume(sid, o).catch((e) => { if (e && e.name === 'AbortError') throw e; return null; })]);
    const acct = AN.accountState({ balances, positions: positionsOpen, ref, prices });
    // the parts read in vain, on the row (row.soft): a figure that falls back (all-time volume from the daily buckets, the
    // site's own working for the exchange's figures, no fill drift) is not a fully built row, and the build reads it again
    const soft = []; if (vol == null) soft.push('volume');
    const r2 = (x) => (x == null ? null : Math.round(x * 100) / 100), r4 = (x) => (x == null ? null : Math.round(x * 1e4) / 1e4);   // (cents, and more digits than a page shows: the published file is read by every visitor)
    // (no subaccount name: shown in the subaccount pickers only, it travelled unused in the published leaderboard.json)
    const row = { sid, account: sa.account, createdAt: sa.createdAt, equity: acct.equity, balance: acct.balance, upnl: acct.upnl, notional: acct.notional, openCount: positionsOpen.length, volumeAll: vol, basis: 'net', owed: r2(acct.unsettledFunding + acct.unsettledPositionFee), stats: {}, winRate: null, positionsCount: 0, closedCount: 0, liquidated: 0, style: '—', inactive: false };
    // for the share cards, which have no MD.analytics: one of Meridian's own accounts, and the label of a named wallet
    if (AN.exchangeAccount({ sid, account: sa.account })) row.exchange = true;
    const known = AN.known({ account: sa.account }); if (known) row.role = known.label;
    if (acct.balance === 0 && !positionsOpen.length && vol === 0) {
      row.inactive = true;   // (vol === 0: read, so never soft)
      // it never traded and is empty: what it made is at most the fee of a withdrawal, which the exchange's figures and its own page have
      const perf = await A.performance(sid, o).catch((e) => { if (e && e.name === 'AbortError') throw e; return null; });
      for (const iv of Object.keys(AN.INTERVALS)) { const x = perf ? AN.periodStats(perf[iv], [], { iv, createdAt: sa.createdAt, now: perf.at }) : {}; row.stats[iv] = { pnl: r2(x.pnl) || 0, volume: 0, roi: r4(x.roi), twr: r4(x.twr), sharpe: null, ddPct: r4(x.ddPct), closed: 0, winRate: null }; }
      return row;
    }
    const copyCtx = ctx && ctx.copy;   // {depth, candles} from AN.copyContext: the snapshot build adds a copy profile per account
    const figures = A.performance(sid, o).catch((e) => { if (e && e.name === 'AbortError') throw e; return null; });
    const so = { signal: o.signal, ttl: 60000 }, born = sa.createdAt, rowsOf = (iv) => AN.loadRows(sid, iv, born, Object.assign({ perf: figures }, so));
    const [positions, perf, r7, r30, rAll, volDay, volHour] = await Promise.all([
      A.positions(sid, { maxPages: AN.POS_PAGES, signal: o.signal }), figures,
      rowsOf('7d'), rowsOf('30d'), rowsOf('all'), AN.volumeRows(sid, 'all', born, so), AN.volumeRows(sid, '24h', born, so),
    ]);
    if (!perf) { row.basis = 'own'; soft.push('performance'); }
    const ps = AN.positionStats(positions, ref);
    // (the exchange counts every position ever closed, the list here is cut at 5,000: what is worked out from it is over the newest)
    row.positionsCount = perf && perf.all.closed != null ? perf.all.closed + positionsOpen.length : ps.count; row.style = ps.style; row.liquidated = ps.liquidated;
    if (positions.truncated) row.posTrunc = true;
    const at = perf ? perf.at : U.now(), curve = {};
    const volumeIn = (iv) => { const { from } = AN.appWindow(iv, born, at); return U.sum((iv === '24h' ? volHour : volDay).filter((b) => b.t >= from), (b) => b.volume); };
    for (const [iv, rows] of [['24h', perf ? [] : await rowsOf('24h')], ['7d', r7], ['30d', r30], ['all', rAll]]) {
      const x = AN.periodStats(perf && perf[iv], rows, { iv, createdAt: born, now: at }); curve[iv] = x.curve;
      row.stats[iv] = { pnl: r2(x.pnl), volume: r2(iv === 'all' && vol ? vol : volumeIn(iv)), roi: r4(x.roi), twr: r4(x.twr), sharpe: r4(x.sharpe), ddPct: r4(x.ddPct), closed: x.closed, winRate: r4(x.winRate) };
    }
    // worked out by the site, each interval's drawdown is read at the ends of its own buckets: a longer one holds the falls of the
    // shorter ones in it, which its wider buckets can miss (8 % for all time beside 24 % for 30 days)
    if (!perf) Object.values(row.stats).reduce((max, x) => { if (x.ddPct != null) x.ddPct = max = Math.max(max, x.ddPct); return max; }, 0);
    row.closedCount = perf && perf.all.closed != null ? perf.all.closed : ps.closed.length; row.winRate = perf && perf.all.closed ? row.stats.all.winRate : ps.winRate;
    // the exchange's figures against what the site can count without them (the snapshot build adds the rows up, AN.controlOf):
    // the closed positions and the wins of its position list, and the net PnL as what is there less what was moved in,
    // from the running totals of its ledger. With positions open at the equity those figures are from: a price that moved more than
    // 1 % in the five minutes since then was counted as a difference. near: what rounding may leave
    if (ctx && ctx.control && perf) {
      const last = new Map(); for (const r of await A.history('balance', sid, Object.assign({ start: U.now() - 2 * U.DAY, resolution: 'day1' }, so)).catch((e) => { if (e && e.name === 'AbortError') throw e; return []; })) last.set(r.tokenId, r);
      const pnl = (positionsOpen.length && perf.equity != null ? perf.equity : acct.balance + acct.grossUpnl) - U.sum(Array.from(last.values()), (r) => U.num(r.deposit) + U.num(r.withdrawal));
      // (what was moved after the exchange's answer is in the ledger and not in that equity: there is nothing to compare then. By
      // the hour, asked only where the two differ)
      const near = 1, moved = last.size && Math.abs(pnl - row.stats.all.pnl) > near && (await AN.loadSeries(sid, Object.assign({ start: perf.at, resolution: 'hour1', withVolume: false, withUpnl: false }, so)).catch((e) => { if (e && e.name === 'AbortError') throw e; return []; })).some((b) => b.t + U.HOUR > perf.at && (b.deposit || b.withdrawal));
      row.own = { closed: positions.truncated ? null : ps.closed.length, won: ps.closed.filter(AN.won).length, pnl: last.size && !moved ? pnl : null, near };
    }
    row.curve = AN.compactCurve(curve.all);   // the all-time PnL line for the account's link preview card, ending at its PnL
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
              decays.offUsd += store.get(c.p.id); decays.off.push([U.num(c.p.updatedAt), store.get(c.p.id)]);
            }
          }
          if (decays && !decays.n && fills.length && copyCtx.candles.failed && copyCtx.candles.failed()) soft.push('candles');   // nothing measured because the candles could not be read
        } catch (e) { if (e && e.name === 'AbortError') throw e; soft.push('fills'); }
        // unmeasured this time: the drift the last build measured stands in, dated, with what it found gained off the market
        // (without them a leader moved from Copy with care to Copyable, and stayed on record as such)
        if ((soft.includes('fills') || soft.includes('candles')) && ctx && ctx.prevDrift && ctx.prevDrift.get(sid)) { const pd = ctx.prevDrift.get(sid); decays = { drift1: pd.drift1, drift5: pd.drift5, n: pd.n, offUsd: pd.offUsd }; row.driftAt = pd.at; }
      }
      row.legs = ps.closed.filter((c) => c.vol / 2 >= AN.MIRROR.minUsd).map((c) => [c.p.productId, c.long ? 1 : 0, U.num(c.p.totalDecreaseQuantity), U.num(c.p.createdAt), U.num(c.p.updatedAt), c.net]);
      const volOn = new Map(volDay.map((b) => [b.t, b.volume])), daily = rAll.map((r) => Object.assign({ volume: volOn.get(r.t) || 0 }, r));
      row.copy = AN.buildCopyProfile({ positions, daily, equity: acct.equity, createdAt: sa.createdAt, ref, depth: copyCtx.depth, decays, perf: perf && perf.all });
    }
    if (soft.length) row.soft = soft;
    return row;
  };

  /** The rows' own counts (row.own) against the exchange's: {n, pnl, closed, won}, each of the three {of (accounts compared),
   *  off (those that differ), max (the largest difference: USD, positions, wins)}; null: nothing to compare. */
  AN.controlOf = function (rows) {
    const at = rows.filter((r) => r && r.own && r.stats && r.stats.all); if (!at.length) return null;
    const compare = (own, theirs, near) => { const d = at.filter((r) => own(r) != null && theirs(r) != null).map((r) => { const x = Math.abs(own(r) - theirs(r)); return x > near(r) ? x : 0; }); return { of: d.length, off: d.filter((x) => x > 0).length, max: Math.round(Math.max(0, ...d) * 100) / 100 }; };
    return { n: at.length, pnl: compare((r) => r.own.pnl, (r) => r.stats.all.pnl, (r) => r.own.near), closed: compare((r) => r.own.closed, (r) => r.stats.all.closed, () => 0), won: compare((r) => (r.own.closed == null ? null : r.own.won), (r) => (r.stats.all.closed == null ? null : Math.round(r.stats.all.closed * U.num(r.stats.all.winRate) / 100)), () => 0) };
  };
  /** What a tooltip says about the origin of a leaderboard row's figures, for every row that is not the exchange's own as of
   *  its build (a published snapshot carries a row over for up to a week); null: there is nothing to say. */
  AN.rowNote = (r) => (!r || r.basis === 'net' ? null : r.basis === 'own' ? 'The exchange gave no figures for this account when the snapshot was built: the site worked them out from its history, by the same definition. The drawdown is read at the ends of 2 hours (7d), 8 hours (30d) and days (all time) instead of every hour, so the real one can be larger'
    : 'From an older build, by the rules of then: mPerp position fees left out of the PnL, and its 7 and 30 days counted in whole UTC days');
  /** Whether what a stretch of time made (pnl) is the fees of its withdrawals alone: the exchange takes $1 of each
   *  (withdrawFee of /v1/token) and counts it in its PnL, so it is a loss of whole dollars beside a withdrawal. Nobody traded
   *  that: it is none of the returns by trading that a Sharpe needs (AN.SHARPE), and no week of the weekly record */
  AN.feesAlone = (pnl, withdrawn) => withdrawn > 0 && pnl < 0 && Math.abs(pnl - Math.round(pnl)) < 1e-6;
  /** An account that traded nothing in an interval and holds nothing, and yet is below zero by whole dollars: the fees of its
   *  withdrawals (30 Dec 2026: so in all 26 such accounts of the last 30 days) */
  AN.onlyWithdrew = (r, iv) => { const s = r && r.stats && r.stats[iv]; return !!s && s.pnl < 0 && s.pnl % 1 === 0 && s.volume === 0 && !(s.closed > 0) && !(r.openCount > 0); };
  AN.idleNote = (r, iv) => (AN.onlyWithdrew(r, iv) ? 'Nothing was traded in this time: this is what Meridian charged for withdrawals' : null);
  /** The tooltip of its PnL: where the figure comes from, what is owed on the open positions and not in it yet, or why it is
   *  below zero without a trade. */
  AN.pnlTitle = (r, iv) => AN.rowNote(r) || (r && Math.abs(U.num(r.owed)) >= 0.01 ? `Not in it yet: ${U.fmtUsd(-r.owed, { sign: true })} of funding and position fees charged to the open positions, which count when they settle` : AN.idleNote(r, iv));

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
    '0x47163ad3c13a280c1da8f5a90bbea9eeac75e252': { kind: 'maker', label: 'Quoting bot', title: 'An automated quoter: a ladder of $500–6,500 orders 1–6% from the price on every market, moved with the price. Not a trader to copy.' },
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
  /** What a text calls the isolated-margin markets (mPerps), with their names from the product list: "the isolated markets
   *  (XAU, SPY, …)"; of: only those it holds for. The exchange lists new ones without notice: names written into a text were
   *  wrong within weeks. */
  AN.mperpText = (label, products, of) => {
    const names = (products || []).filter((p) => p.marginMode === 'ISOLATED' && (!of || of(p))).map((p) => p.baseTokenName || p.displayTicker);
    return names.length ? `${label} (${names.join(', ')})` : label;
  };
  // what a market's asset is called by those who do not know its ticker; a market without a name here goes by its ticker alone
  const MARKET_NAMES = { BTC: 'Bitcoin', ETH: 'Ethereum', SOL: 'Solana', HYPE: 'Hyperliquid', NEAR: 'NEAR Protocol', ZEC: 'Zcash', VVV: 'Venice Token', ENA: 'Ethena', LIT: 'Lighter', XAU: 'Gold', XAG: 'Silver', SPY: 'S&P 500 ETF', QQQ: 'Nasdaq-100 ETF', NVDA: 'Nvidia', AAPL: 'Apple', ANT: 'Anthropic' };
  AN.marketName = (p) => MARKET_NAMES[String((p && p.baseTokenName) || '').toUpperCase()] || null;
  /** The market a search or an address means, in any case: its ticker (ETH-USD, ethusd), its asset (eth) or the asset's name
   *  (gold, nasdaq: from four letters on its beginning is enough). One open for trading before one that is not; null: none */
  AN.marketOf = (text, products) => {
    const key = (x) => String(x || '').toLowerCase().replace(/[^a-z0-9]/g, ''), q = key(text), list = q ? products.slice().sort((a, b) => (b.status === 'ACTIVE') - (a.status === 'ACTIVE')) : [];
    return [(p) => key(p.displayTicker) === q || key(p.ticker) === q, (p) => key(p.baseTokenName) === q, (p) => q.length > 3 && key(AN.marketName(p)).startsWith(q)].reduce((m, is) => m || list.find(is), null) || null;
  };

  // ---------- How big a market's asset is outside Meridian (the Dashboard lists each category by it, the largest first) ----------
  // Crypto: its CoinGecko market cap (A.marketCaps), taken only when CoinGecko's price is within 25% of the mark (another
  // coin of the same symbol is not this market). Gold, silver, platinum: the metal above ground × the mark (World Gold
  // Council: about 216,000 t of gold; about 1.75 million t of silver mined; about 7,800 t of platinum). An index fund (SPY,
  // QQQ): its own market value, its shares outstanding × the mark (companiesmarketcap.com, October 2026), ranked by its
  // index like any index market. A company Meridian lists: the same, by its own last count of its shares. The rest, and a
  // coin CoinGecko does not answer for, by its usual size, only to order them (never shown): an index by its companies'
  // value, a currency by its share of FX turnover (BIS), a company by its market cap or last valuation, a coin by its last
  // known cap.
  const OZ_PER_T = 32150.75;
  const FUND_SHARES = { SPY: 1066480000, QQQ: 674900000 };   // shares outstanding, October 2026 (they move a few % a month)
  // a company's shares outstanding, all its classes: Nvidia's report on its quarter to October 2026 (as of 7 December),
  // Apple's on its year to September 2026 (23 October), Anthropic's prospectus of 18 November 2026 with the shares the banks
  // took on the 20th (class A and N). They change by a few % a year, but a split multiplies them overnight: then the number
  // here has to follow, and the health job says so (scripts/check-sources.mjs)
  const STOCK_SHARES = { NVDA: 24.0e9, AAPL: 14532182000, ANT: 13366642274 };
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
    [4.9e12, 'AAPL'], [3.8e12, 'MSFT'], [3.3e12, 'NVDA'], [3.2e12, 'GOOGL GOOG'], [2.4e12, 'AMZN'], [2e12, 'ANT ANTHROPIC ANTH'], [1.9e12, 'META'], [1.6e12, 'AVGO TSM'], [1.4e12, 'TSLA'], [1e12, 'BRK'], [8e11, 'JPM WMT LLY ORCL'], [7e11, 'V'], [5e11, 'MA NFLX XOM OPENAI'], [4e11, 'COST PLTR AMD SPACEX'], [1e11, 'HOOD'], [8e10, 'COIN MSTR'],
    // coins, by their market cap in October 2026, for when CoinGecko is out of reach
    [1.6e12, 'BTC'], [2.9e11, 'ETH'], [6e10, 'SOL'], [1.8e10, 'ZEC'], [1.7e10, 'HYPE'], [6e9, 'NEAR'], [2.5e9, 'ENA'], [1e9, 'VVV'], [7e8, 'LIT'],
  ]) for (const b of bases.split(' ')) SIZE_HINT[b] = usd;
  /** { usd, src, order? } or null: 'coingecko' (a live market cap), 'metal', 'stock' or 'fund' (an estimate from the mark) or
   *  'hint' (an order only). order, when set, ranks it in its category instead of usd: a fund by its index, as the other indices.
   *  caps: A.marketCaps' answer; mark: the market's price; was: that of 24 hours before (a share that has lost a third of it
   *  or more was split, so the count of the shares is an old one: no figure from it that day). */
  AN.marketSize = (p, caps, mark, was) => {
    const b = String((p && p.baseTokenName) || '').toUpperCase(), counted = mark > 0 && !(mark <= (was * 2) / 3);
    if (AN.marketCategory(p) === 'crypto') {
      const c = caps && caps[b];
      if (c && c.mcap > 0 && c.price > 0 && mark > 0 && Math.abs(c.price / mark - 1) < 0.25) return { usd: c.mcap, src: 'coingecko' };
    } else if (METAL_T[b] && mark > 0) return { usd: METAL_T[b] * OZ_PER_T * mark, src: 'metal' };
    else if (FUND_SHARES[b] && counted) return { usd: FUND_SHARES[b] * mark, src: 'fund', order: SIZE_HINT[b] };
    else if (STOCK_SHARES[b] && counted) return { usd: STOCK_SHARES[b] * mark, src: 'stock' };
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
  /** One way into or out of a market for `notional` USD, in bps of the mid: the average of the book's two sides, at most 60. An
   *  order that either side cannot fill counts as 60 as well, so a larger one never costs less (until 29 Dec 2026 the side that
   *  could fill it counted alone: 60 bps for $5,000 and 15 for $10,000 in one market). */
  AN.oneWay = (book, notional) => { const a = AN.bookSlippage(book, true, notional).bps, b = AN.bookSlippage(book, false, notional).bps; return a == null || b == null ? 60 : Math.min(60, (a + b) / 2); };

  /** The books of a day. A copier does not come at the minute in which a build reads them: a market maker who had pulled his
   *  quotes for a moment took the No. 1 leader's share from 37% to 19% within one half hour, and 9 of 98 shares to 0%, without a
   *  trade of theirs. So the build keeps what an order of each of these sizes costs, one way, and counts on the median. */
  AN.BOOK_SIZES = [500, 2000, 5000, 20000, 50000];
  /** depth: {productId: book} of this build; kept: {productId: [[time, the cost at each size]]}, changed in place: this build's
   *  are added and those over 24 hours old go. Each book gets day = {n (books), bps (the median at each size), now (its own)}. */
  AN.keepBooks = function (depth, kept, now = U.now()) {
    const ok = (r) => Array.isArray(r) && r.length === AN.BOOK_SIZES.length + 1 && r.every(Number.isFinite) && r[0] > now - U.DAY && r[0] < now;
    for (const id of Object.keys(kept)) { const l = Array.isArray(kept[id]) ? kept[id].filter(ok) : []; if (l.length) kept[id] = l; else delete kept[id]; }
    for (const [id, book] of Object.entries(depth)) {
      const cost = AN.BOOK_SIZES.map((usd) => Math.round(AN.oneWay(book, usd) * 100) / 100), l = (kept[id] = (kept[id] || []).concat([[now, ...cost]]));
      book.day = { n: l.length, now: cost, bps: cost.map((_, i) => { const v = l.map((r) => r[i + 1]).sort((x, y) => x - y), m = v.length >> 1; return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2; }) };
    }
    return kept;
  };
  /** The cost of `notional` from the costs at AN.BOOK_SIZES: on the line between two of them, under the first as the first;
   *  null over the last */
  AN.costAt = (bps, notional) => { const s = AN.BOOK_SIZES, i = s.findIndex((x) => notional <= x); return i < 0 ? null : !i ? bps[0] : bps[i - 1] + ((bps[i] - bps[i - 1]) * (notional - s[i - 1])) / (s[i] - s[i - 1]); };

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
   * the books of the last day, price drift in the minutes after each fill, taker fees). Returns a compact JSON block for the snapshot.
   *
   * `depth`: productId → book snapshot (AN.copyContext); `decays`: the drift after the fills (AN.fillDrift). Both optional:
   * without them the friction fields stay null and the score falls back to hold-time proxies.
   * `perf`: the exchange's all-time figures (A.performance), for the labels of the past.
   */
  AN.COPY_SIZE = 2000;   // the copier this score is written for: a $2,000 position, or the leader's median size when that is smaller
  AN.buildCopyProfile = function ({ positions = [], daily = [], equity = 0, createdAt = null, ref, depth, decays, perf = null, asOf = null }) {
    const now = asOf || U.now();   // (asOf: the profile of an earlier day, for AN.pastLabels)
    const ps = AN.positionStats(positions, ref);
    const closed = ps.closed;
    const r1 = (x) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 10) / 10);
    const median = (arr) => { if (!arr.length) return null; const s = arr.slice().sort((a, b) => a - b); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
    const pct = (arr, p) => { if (!arr.length) return null; const s = arr.slice().sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.max(0, Math.ceil(p * s.length) - 1))]; };   // nearest rank: the 90th percentile of 10 sizes is the 9th, not the largest
    const out = { closed: closed.length, open: ps.open.length, closed30: closed.filter((c) => U.num(c.p.updatedAt) > now - 30 * U.DAY).length, liq: ps.liquidated, adl: positions.filter((p) => p.wasDeleveraged).length };
    // hold times
    const holds = closed.map((c) => c.duration).filter((d) => d >= 0);
    out.holdMed = holds.length ? Math.round(median(holds)) : null;
    const bucket = (d) => ['scalp', 'intra', 'swing', 'long'][AN.STYLES.findIndex(([, to]) => d < to)];
    out.hold = { scalp: 0, intra: 0, swing: 0, long: 0 }; for (const d of holds) out.hold[bucket(d)]++;
    // sizes (entry notional of each position: what a copier would mirror)
    const sizes = closed.concat(ps.open).map((c) => U.num(c.p.totalIncreaseNotional)).filter((x) => x > 0);
    out.notMed = sizes.length ? Math.round(median(sizes)) : null; out.notP90 = sizes.length ? Math.round(pct(sizes, 0.9)) : null;
    // ÷ the equity the account traded with: the median of balance + uPnL over its active days. The equity now can be what
    // is left after a withdrawal, which made typical sizes read as 1,000× and more; now's stands in without an active day.
    // Above the exchange's highest leverage (1 ÷ the lowest initial margin) it is no measurement: null
    const eqActive = daily.filter((b) => b.volume > 0).map((b) => b.equity).filter((x) => x > 0);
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
    out.grossMedBps = withCost.length ? r1(median(withCost.map(bps))) : null;
    // A copier at a fixed size gets each position's result in equal measure, so the edge is the plain per-position mean,
    // not the notional-weighted one; from 10 positions on, the most extreme 5% on each side (at least one position) is
    // winsorized so one jackpot or one blow-up cannot carry it; below 10 it is the plain mean. The t-statistic says
    // whether that mean is clear of the noise.
    const mean = (arr) => (arr.length ? U.sum(arr) / arr.length : null);
    const wins5 = (arr) => { if (arr.length < 10) return arr.slice(); const s = arr.slice().sort((a, b) => a - b); const k = Math.max(1, Math.floor(0.05 * s.length)); const lo = s[k], hi = s[s.length - 1 - k]; return arr.map((x) => Math.min(hi, Math.max(lo, x))); };
    const perPos = (f) => withCost.map((c) => (f(c) / U.num(c.p.totalIncreaseNotional)) * 1e4);
    const wGross = wins5(perPos((c) => U.num(c.p.realizedPnl)));
    const nets = perPos((c) => c.net), wNet = wins5(nets);   // what the leader kept (AN.netOf): after trading and position fees, with funding
    out.grossTrimBps = wGross.length ? r1(mean(wGross)) : null;
    out.nTrim = wNet.length;   // the count the mean is over: under 10 nothing is winsorized
    out.netTrimBps = wNet.length ? r1(mean(wNet)) : null;
    // the same results uncut, with the standard error of their mean, and the worst of them: a copier takes a blow-up in full.
    // One loss of 35% among 22 positions read as +0.47% a trade, 93% kept, and their plain mean was −0.68% (AN.copyKeep
    // counts on the lower of the two; until 29 Dec 2026 the t below was worked out after the cut as well)
    const m = mean(nets), se = nets.length > 2 ? Math.sqrt(U.sum(nets, (x) => (x - m) ** 2) / (nets.length - 1) / nets.length) : null, low = nets.indexOf(Math.min(...nets));
    out.netMeanBps = r1(m);
    out.worst = nets.length ? { bps: r1(nets[low]), t: withCost[low].ticker, at: U.num(withCost[low].p.updatedAt) } : null;
    // results all alike (a spread under 0.01 bps) leave no noise to measure against: no t (it came out in the billions);
    // beyond ±99.9 it says nothing more
    const noisy = se != null && se * Math.sqrt(nets.length) > 0.01;
    out.seBps = noisy ? r1(se) : null;
    out.tStat = noisy ? r1(Math.max(-99.9, Math.min(99.9, m / se))) : null;
    const feesRaw = withCost.length ? mean(perPos((c) => U.num(c.p.feesAccruedUsd))) : null;   // the leader's trading fees per position: a copier pays its own instead
    out.feesBps = r1(feesRaw);
    out.posFeeBps = withCost.length ? r1(mean(perPos((c) => U.num(c.p.positionFeeAccruedUsd)))) : null;   // mPerp position fees: a copier holding the same position pays the same per unit, so they stay in the result, like funding
    out.fundPosBps = withCost.length ? r1(mean(perPos((c) => -U.num(c.p.fundingAccruedUsd)))) : null;
    const wins = closed.filter((c) => c.net > 0); const winSum = U.sum(wins, (c) => c.net);
    out.top = wins.length ? r1((Math.max(...wins.map((c) => c.net)) / winSum) * 100) : null;                             // largest win as % of all wins
    // consistency: profitable weeks among active weeks (flow-adjusted daily gains). One in which nothing but the fee of a
    // withdrawal moved is not active
    const weeks = {};
    // weeks from Monday 00:00 UTC (the epoch was a Thursday), as js/predict/analytics.js weekKey
    for (const b of daily) { const k = Math.floor((b.t - 4 * U.DAY) / (7 * U.DAY)); const w = weeks[k] || (weeks[k] = { gain: 0, active: false }); w.gain += b.pnl; if (b.volume > 0 || (Math.abs(b.pnl) > 0.005 && !AN.feesAlone(b.pnl, b.withdrawal))) w.active = true; }
    const active = Object.values(weeks).filter((w) => w.active);
    out.weeksActive = active.length; out.weeksPos = active.filter((w) => w.gain > 0).length;
    // activity
    const times = all.map((c) => U.num(c.p.updatedAt)).concat(all.map((c) => U.num(c.p.createdAt))).filter(Boolean);
    out.lastAt = times.length ? Math.max(...times) : null; out.firstAt = times.length ? Math.min(...times) : null;
    if (createdAt && (!out.firstAt || U.num(createdAt) < out.firstAt)) out.firstAt = U.num(createdAt);   // the position list is a window; the account's age is not
    out.tenureD = out.firstAt ? r1((now - out.firstAt) / U.DAY) : null;
    out.perWeek = out.firstAt && closed.length ? r1(closed.length / Math.max(1, (now - out.firstAt) / (7 * U.DAY))) : null;
    // frictions: slippage at the account's typical size, weighted by its market mix, against the median book of the last 24
    // hours where the build keeps them (book.day, AN.keepBooks; beside it what this build's books say), else against the books
    // given; and how much of its 90th-percentile size these absorb within 1% of the mid
    out.copySize = out.notMed ? Math.min(out.notMed, AN.COPY_SIZE) : null; let fullSlip = null;   // (at the full AN.COPY_SIZE, for AN.pastLabels)
    if (depth && out.notMed && ref) {
      let w = 0, slipSum = 0, slipOwn = 0, slipNow = 0, slipFull = 0, books = Infinity, fillSum = 0, feeSum = 0;
      for (const m of out.markets) {
        const prod = ref.byTicker[m.t] || Object.values(ref.byId).find((p) => p.displayTicker === m.t), book = prod && depth[prod.id]; if (!book) continue;
        const day = book.day, cost = (usd, of) => { const v = day ? AN.costAt(day[of], usd) : null; return v == null ? AN.oneWay(book, usd) : v; };
        w += m.n; slipSum += cost(out.copySize, 'bps') * m.n; slipOwn += cost(out.notMed, 'bps') * m.n; slipNow += cost(out.copySize, 'now') * m.n; slipFull += cost(AN.COPY_SIZE, 'bps') * m.n; books = Math.min(books, day ? day.n : 0);
        const big = AN.bookSlippage(book, true, out.notP90 || out.notMed, 0.01); const ok = big.filled;   // the share of a 90th-percentile order the asks within 1% of the mid absorb
        fillSum += Math.max(0, Math.min(1, ok)) * m.n; feeSum += U.num(prod.takerFee) * 1e4 * m.n;
      }
      if (w && books) { out.slipNowBps = r1(slipNow / w); out.books = books; }   // (how many the median is over, in the market with the fewest)
      if (w) fullSlip = r1(slipFull / w);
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
    if (!asOf && K && !positions.truncated) { const past = AN.pastLabels({ positions, daily, createdAt, ref, depth, decays, perf }, K.fees + 2 * fullSlip + K.drift, now); if (past.length) out.past = past; }
    return out;
  };

  /** The days, counted back from today, on which the page asks what it would have said (AN.pastLabels) */
  AN.PAST_DAYS = [14, 30, 45];
  /** The start of the UTC day d days before now's: every build of a day asks about the same moment */
  AN.pastDay = (d, now = U.now()) => (Math.floor(now / U.DAY) - d) * U.DAY;
  /**
   * What the label would have been on earlier days, and what a copier has made since: the answer to "does it work?" that needs
   * no log of scores kept from then on. The label of a day by today's formula from what was known by then: the positions closed
   * by then (one still open counts as open, whatever became of it), the balance and the PnL of the days before, and the exchange's
   * drawdown (o.perf) where its lowest point was behind that day; where it came later, only the days' ends tell, and they miss a
   * fall within a day (28 Dec 2026: 57.6% by the days, 62.0% by the hours, over the limit of 60). Today's is only what copying
   * costs, the books and the drift of that day being gone. Since: every position opened from that day on, at
   * AN.COPY_SIZE each and `cost` bps (in and out); one still open as if closed at the market price of now, since leaders let
   * their losers run and closed positions alone look better than the copier's account.
   * → [{d, score, v (the verdict), n (positions since), open (of them still open), usd (the copier's result)}], for the days on
   * which there was a score.
   */
  AN.pastLabels = function (o, cost, now) {
    return AN.PAST_DAYS.map((d) => {
      const t0 = AN.pastDay(d, now), closedBy = (p) => U.num(p.size) === 0 && U.num(p.updatedAt) <= t0;
      const daily = o.daily.filter((b) => b.t + U.DAY <= t0), traded = daily.filter((b) => b.volume > 0).pop(), off = o.decays && o.decays.offUsd;
      const copy = AN.buildCopyProfile(Object.assign({}, o, { asOf: t0, daily, positions: o.positions.filter((p) => U.num(p.createdAt) <= t0).map((p) => (closedBy(p) ? p : { productId: p.productId, side: p.side, size: 1, createdAt: p.createdAt, updatedAt: p.createdAt })),
        decays: Object.assign({}, o.decays, { offUsd: off == null ? null : off - U.sum((o.decays.off || []).filter((x) => x[0] > t0), (x) => x[1]) }) }));
      if (traded) copy.lastAt = Math.max(copy.lastAt || 0, traded.t + U.DAY);   // (a fill in a position still open then shows in the day's volume only)
      const all = AN.periodStats(null, daily, { iv: 'all', createdAt: o.createdAt, now: t0 }); if (o.perf && o.perf.trough && o.perf.trough <= t0) all.ddPct = o.perf.dd;
      const sc = AN.copyScore({ stats: { all }, copy }, t0); if (!sc) return null;
      const since = o.positions.filter((p) => U.num(p.createdAt) > t0 && U.num(p.totalIncreaseNotional) > 0), isOpen = (p) => U.num(p.size) !== 0;
      const net = (p) => AN.netOf(p) + (isOpen(p) ? U.num(p.unrealizedPnl) - U.num(p.fundingUsd) - U.num(p.positionFeeUsd) : 0);
      return { d, score: sc.total, v: sc.verdict, n: since.length, open: since.filter(isOpen).length, usd: Math.round(U.sum(since, (p) => net(p) / U.num(p.totalIncreaseNotional) - cost / 1e4) * AN.COPY_SIZE) };
    }).filter(Boolean);
  };

  /**
   * What a copier keeps of a leader's average result per position, in bps of entry notional, from a copy profile's
   * parts: the leader's result after its fees and funding, minus a copier's own costs on the way in and out (the
   * trading fees it pays beyond the leader's, slippage at the copy size, and the price move in the minute after the
   * leader's fills). The leader's result is the lower of two means of the same positions, the plain one and the one with the
   * extremes cut back: neither one jackpot nor a blow-up left out of sight carries it (an older snapshot has the second
   * only). Nothing a copier cannot count on is credited: a leader who paid more in fees, or prices that moved
   * in the copier's favour after the leader's fills (measured on most leaders, a few bps, mostly a resting order filled
   * just before the price turned), count as no cost, so a copier never keeps more than the leader (until 2026-10-23
   * they counted as gains, and "Edge left" read 877% for a leader making 1.7 bps a position).
   * { lead, fees, slip, drift, cost, copier, kept: 0–100 (null when the leader makes nothing per position) }, or null
   * while a part is not measured.
   */
  AN.copyKeep = (c) => {
    if (!c || [c.netTrimBps, c.feesBps, c.feeBps, c.slipBps, c.drift1].some((x) => x == null || !Number.isFinite(x))) return null;
    const r1 = (x) => Math.round(x * 10) / 10;
    const lead = c.netMeanBps == null ? c.netTrimBps : Math.min(c.netTrimBps, c.netMeanBps);
    const fees = r1(Math.max(0, 2 * c.feeBps - c.feesBps)), slip = r1(2 * c.slipBps), drift = r1(2 * Math.max(0, c.drift1));
    const cost = r1(fees + slip + drift), copier = r1(lead - cost);
    return { lead, fees, slip, drift, cost, copier, kept: lead > 0 ? r1(Math.max(0, Math.min(100, (copier / lead) * 100))) : null };
  };

  /**
   * Price drift after each of an account's fills: for a buy, the move up exactly one minute (and five minutes) after it;
   * for a sell, the move down. A copier arriving later pays it. Notional-weighted bps over up to `max` fills (the newest
   * first, as the API returns them). Fills more than 5% from the oracle at the time are left out. off: [[time, USD]], what
   * offUsd adds up.
   */
  AN.fillDrift = async function (fills, ref, candles, max = 400) {
    const rows = fills.filter((f) => U.num(f.filled) > 0 && U.num(f.price) > 0).slice(0, max);
    let w = 0, d1 = 0, d5 = 0, n = 0, offUsd = 0, offN = 0; const off = [];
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
      if (Math.abs(px / ref0 - 1) > AN.OFF_MARKET) { const usd = sign * (ref0 - px) * U.num(f.filled); offUsd += usd; offN++; off.push([t, usd]); }
      if (Math.abs(px / ref0 - 1) > 0.05) return;   // a fill that swept a parked far quote ($1 bid, an ask 56% over the oracle) is not a move a copier pays, and notional-weighted it would outweigh every other fill
      w += notional; d1 += sign * ((p1 - px) / px) * 1e4 * notional; d5 += sign * ((p5 - px) / px) * 1e4 * notional; n++;
    }), 6);
    if (!n || !w) return { drift1: null, drift5: null, n: 0, offUsd, offN, off };
    return { drift1: Math.round((d1 / w) * 10) / 10, drift5: Math.round((d5 / w) * 10) / 10, n, offUsd, offN, off };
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

  /** What the other accounts show of each, once a build has its rows: copy.mirror, the share of its gains that was one half of a
   *  hedge (AN.mirrorShare), and by the positions closed by then the same for its labels of the past, which it takes from
   *  Copyable. rows, legs: Map(sid → row, its legs); last: Map(sid → its row of the build before). An account gone quiet is not
   *  read in full at every build, and its legs are missing then: what an earlier build of the same UTC day found stays. In a build
   *  that could not read every account (whole: false) the missing one can be the other half: what was found on any day stays. */
  AN.markMirrors = function (rows, legs, last, { now = U.now(), whole = true } = {}) {
    const upTo = (t0) => new Map(Array.from(legs, ([sid, l]) => [sid, l.filter((x) => x[4] <= t0)])), share = AN.mirrorShare(legs), then = new Map(AN.PAST_DAYS.map((d) => [d, AN.mirrorShare(upTo(AN.pastDay(d, now)))]));
    for (const [sid, r] of rows) {
      if (!r.copy) continue;
      const w = last && last.get(sid), was = w && w.copy && (!whole || U.num(w.fullAt) >= AN.pastDay(0, now)) ? w.copy : {}, m = Math.max(share.get(sid) || 0, was.mirror || 0);
      if (m > 0) r.copy.mirror = Math.round(m * 100) / 100;
      for (const x of r.copy.past || []) {
        if (!(then.get(x.d).get(sid) >= AN.MIRROR.share) && !(was.past || []).some((y) => y.d === x.d && y.mirrored)) continue;
        x.mirrored = 1; if (x.score >= AN.COPY.copyableAt) { x.score = AN.COPY.copyableAt - 1; x.v = 'Copy with care'; }
      }
    }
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
   * quarter of positions liquidated (50 each), and, listed but never Copyable (59 each), under AN.COPY.minPnl made all-time,
   * no measured gain left for a copier after its own costs (AN.copyKeep), a gain made off the market or by one half of a
   * hedge, fewer than AN.COPY.fullClosed closed positions, or nothing open and no trade for AN.COPY.quietDays days.
   * Copyable from AN.COPY.copyableAt. Null with fewer than AN.COPY.minClosed closed positions.
   */
  AN.COPY = { minClosed: 3, fullClosed: 10, minPnl: 500, copyableAt: 60, careAt: 45, fullPnl: 10000, fullRoi: 50, quietDays: 14, sureT: 2 };
  /** Days since the last trade of an account that holds nothing open (0 while it holds something): it may have stopped. Of
   *  the leaders called Copyable or Copy with care on 11 Nov 2026 that had been quiet like this for 14 to 31 days, 2 of 12
   *  traded again by 28 Dec; of those active in the week before, 17 of 18. */
  AN.quietDays = (c, now = U.now()) => (c && c.lastAt && !c.open ? Math.max(0, (now - c.lastAt) / U.DAY) : 0);
  /** Whether chance alone can give a leader's average result per position: a mean less than AN.COPY.sureT standard errors
   *  above zero (false where there is no t to tell by) */
  AN.couldBeLuck = (c) => !!c && c.tStat != null && c.tStat < AN.COPY.sureT;
  AN.copyScore = function (row, now = U.now()) {
    const c = row.copy; const s = (row.stats && row.stats.all) || {};
    const K = AN.COPY;
    if (!c || !(c.closed >= K.minClosed)) return null;
    const cl = (x, a, b) => Math.min(b, Math.max(a, x));
    const parts = [];
    const daysSince = c.lastAt ? (now - c.lastAt) / U.DAY : null, quiet = AN.quietDays(c, now);
    const add = (pillar, key, label, v, w, note) => { parts.push({ pillar, key, label, v: v == null ? null : cl(v, 0, 1), w, note }); };
    // results, on the all-time PnL the pages show beside the score (net: the exchange's own figure)
    add('results', 'profit', 'Profit', s.pnl > 0 ? cl(Math.log10(s.pnl) / Math.log10(K.fullPnl), 0, 1) : 0, 0.6, s.pnl > 0 ? `all-time PnL ${U.fmtUsd(s.pnl, { sign: true, dp: 0 })} (${U.fmtUsd(K.fullPnl, { dp: 0 })}+ for full marks)` : 'not profitable so far');
    add('results', 'roi', 'Return on deposits', s.roi == null ? null : cl(s.roi / K.fullRoi, 0, 1), 0.4, s.roi == null ? 'no deposits on record' : `ROI ${U.fmtPct(s.roi, { dp: 0 })} (${K.fullRoi}%+ for full marks)`);
    // risk
    add('risk', 'dd', 'Drawdown', s.ddPct == null ? null : cl(1 - s.ddPct / 60, 0, 1), 0.35, s.ddPct == null ? 'no drawdown on record' : `max drawdown ${U.fmtDd(s.ddPct)} (of the trading return, at hourly closes)`);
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
    add('friction', 'slip', 'Slippage for a copier', c.slipBps == null ? null : cl(1 - c.slipBps / 30, 0, 1), 0.15, c.slipBps == null ? 'no book data' : `${U.fmtNum(c.slipBps, 1)} bps to enter ${U.fmtUsd(c.copySize || AN.COPY_SIZE, { compact: true, dp: 0 })} ` + (c.books > 1 ? 'at the median depth of 24 h' : 'at today\'s depth') + (c.slipOwnBps != null && c.slipOwnBps > c.slipBps ? ` (${U.fmtNum(c.slipOwnBps, 1)} bps at their own ${U.fmtUsd(c.notMed, { compact: true, dp: 0 })})` : ''));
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
    if (daysSince != null && daysSince > 30) cap(50, `no trade for ${Math.floor(daysSince)} days`);
    if (s.ddPct != null && s.ddPct >= 60) cap(50, `max drawdown ${U.fmtDd(s.ddPct)}`);
    if (c.closed && c.liq / c.closed >= 0.25) cap(50, `${c.liq} of ${c.closed} positions ended in liquidation`);
    if (!losing && s.pnl < K.minPnl) cap(K.copyableAt - 1, `under ${U.fmtUsd(K.minPnl, { dp: 0 })} made all-time: listed, not counted as copyable`);
    if (!losing && KP && !(KP.kept > 0)) cap(K.copyableAt - 1, 'no measured gain for a copier: ' + (KP.kept == null ? 'the leader\'s positions make nothing after fees and funding' : 'its costs take all of the leader\'s result per position'));
    if (!losing && c.offUsd > 0.25 * s.pnl) cap(K.copyableAt - 1, `${U.fmtUsd(c.offUsd, { dp: 0 })} of its profit came from fills more than ${U.fmtPct(AN.OFF_MARKET * 100, { dp: 0 })} better than the market price at that moment: a copier does not get those`);
    if (!losing && c.mirror >= AN.MIRROR.share) cap(K.copyableAt - 1, `${U.fmtPct(c.mirror * 100, { dp: 0 })} of its gains came from positions another account held the other way round in the same minutes: one half of a hedge`);
    if (!losing && quiet >= K.quietDays) cap(K.copyableAt - 1, `no trade for ${Math.floor(quiet)} days and nothing open: it may have stopped`);
    if (!losing && c.closed < K.fullClosed) cap(K.copyableAt - 1, `${c.closed} closed positions: under ${K.fullClosed}, too few to tell skill from luck`);
    const shown = Math.round(total), verdict = losing ? 'Losing so far' : shown >= K.copyableAt ? 'Copyable' : shown >= K.careAt ? 'Copy with care' : 'Hard to copy';   // (59.6 is shown as 60)
    return { total: shown, raw: Math.round(raw), results: Math.round(results), risk: Math.round(risk), friction: Math.round(friction), verdict, losing, parts, caps: caps.filter((x) => x.at <= Math.round(total) + 0.5) };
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
  /** The traders among a snapshot's rows: Meridian's own accounts (the liquidator, the fee collector: AN.KNOWN, and any row with
   *  no trades), the market makers and the wallets the site leaves out (U.EXCLUDED) are no one to copy */
  AN.traders = (rows) => (rows || []).filter((r) => r && !r.inactive && r.stats && r.stats.all && !U.isExcluded(r.account) && !AN.noTrades(r) && !AN.exchangeAccount(r) && !AN.marketMaker(r));
  /** How this page would have done (AN.pastLabels): of the traders it would have called Copyable d days ago, how many opened a
   *  position since, how many of these made a copier money, and over how many positions how much:
   *  {size, days: [{d, called, traded, up, n, open, usd}]} */
  AN.track = function (rows) {
    const past = AN.traders(rows).map((r) => (r.copy && r.copy.past) || []);
    return { size: AN.COPY_SIZE, days: AN.PAST_DAYS.map((d) => {
      const all = past.map((l) => l.find((x) => x.d === d && x.v === 'Copyable')).filter(Boolean), on = all.filter((x) => x.n > 0), sum = (k) => U.sum(on, (x) => x[k]);
      return { d, called: all.length, traded: on.length, up: on.filter((x) => x.usd > 0).length, n: sum('n'), open: sum('open'), usd: sum('usd') };
    }) };
  };
  /** How the label has done: over every account ever called Copyable (by the time `by`, when given) that has closed at least
   *  one position since, {called, traded, up, median (PnL made since, USD), from (the first label)}; null before the first label */
  AN.labelRecord = function (rows, by = Infinity) {
    const all = (rows || []).filter((r) => r && r.since && r.since.at > 0 && r.since.at <= by && r.stats && r.stats.all); if (!all.length) return null;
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

  // the app's tags ride in clientOrderId: "ui0" + tags joined by "0" + "0" + a random part without zeros
  const appTags = (o) => { const c = String(o.clientOrderId || ''); return c.startsWith('ui0') ? c.split('0').slice(1, -1) : []; };
  /** A stop that waits for its price. Not one that has fired (its limit order may rest unfilled in the book), nor one of a
   *  bracket whose entry has not filled: that one waits for the entry */
  AN.stopWaits = (o) => o.status === 'PENDING' && !(o.triggered === 'NOT_TRIGGERED' && appTags(o).includes('otoc'));
  /**
   * What the open positions lose from here if the price runs against each of them and their stop losses fill at their triggers,
   * the nearest first, each for its quantity until the position is used up. rows: accountState's, after AN.attachStops.
   * change: what the equity moves by, before slippage and fees, no pool more than what is in it (it is liquidated before its
   * last stop); covered and bare: the notional with and without a stop; open: [{r, qty}], the positions with a part no stop
   * covers. A stop at or behind the position's liquidation price never fires, so what it is for has none, nor does one that
   * does not wait for its price (AN.stopWaits); a take profit or a limit order stops no loss.
   */
  AN.riskAtStops = function (rows) {
    const out = { change: 0, covered: 0, bare: 0, open: [] }, by = new Map();   // by: pool → what its stops change
    for (const r of rows) {
      // (without an oracle price now, the one the exchange's unrealized PnL is at)
      const side = r.long ? 1 : -1, px = r.mark || r.entry + (r.abs ? (side * r.upnl) / r.abs : 0); let left = r.abs;
      const stops = (r.sl || []).filter((e) => e.kind === 'stop' && AN.stopWaits(e.order) && (r.liqPrice == null || side * (e.price - r.liqPrice) > 0)).sort((a, b) => side * (b.price - a.price));
      for (const e of stops) { const q = Math.min(left, e.qty == null ? left : e.qty); by.set(r.pool, (by.get(r.pool) || 0) + side * (e.price - px) * q); left -= q; }
      if (left < 1e-9 * r.abs) left = 0;
      out.covered += (r.abs - left) * px; out.bare += left * px; if (left > 0) out.open.push({ r, qty: left });
    }
    for (const [pool, v] of by) out.change += pool && pool.equity > 0 ? Math.max(v, -pool.equity) : v;
    return out;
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
    const live = (orders || []).filter(AN.stopWaits);
    const groups = new Map();
    for (const o of live) {
      if (o.close || o.stopType == null || appTags(o).includes('cond')) continue;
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
    const pnl = AN.netOf(p, { positionFees: false }), n = U.num(p.totalIncreaseNotional);
    return { pnl, pct: n > 0 ? (pnl / n) * 100 : null, site: AN.netOf(p) };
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
})();
