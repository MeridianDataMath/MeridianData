/* MeridianDataHub — copy simulator: replay a leader's fills as a follower who acts a little later, at taker fees, with
   slippage at their own size, and see what would have been kept. Pure functions over public data (fills, positions,
   one-minute oracle candles, today's books); the page wires them to settings and charts. */
(function () {
  const MD = window.MD; const U = MD.util; const A = MD.api; const AN = MD.analytics;
  const S = (MD.copysim = {});
  const EPS = 1e-9;

  /**
   * Position episodes from a subaccount's fills, oldest first: a position opens when the net quantity of a market leaves
   * zero and closes when it returns there. A fill that crosses zero (a reversal) is split into the closing part and the
   * opening part of the next episode. Fills are ordered by time, then by id (UUIDv7, so time-ordered) for fills that
   * share a millisecond. Each episode: {pid, start, end (null while open), side (+1 long), fills: [{t, q (signed), px,
   * fee, maker, oid}], qty (open quantity, signed)}.
   */
  S.episodes = function (fills, positions) {
    const rows = fills.slice().sort((a, b) => (U.num(a.createdAt) - U.num(b.createdAt)) || (String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0));
    const done = [], open = {};
    // The exchange's own position records anchor the reconstruction: at every recorded close the net quantity is zero.
    // When the fill window starts inside an older position, the running quantity is off by that position's size and
    // every later episode in the market would be a phantom; forcing a close at the record's close time stops that at
    // the first known close. A record that closes without a fill of its own (a liquidation) is closed the same way.
    const closes = {};
    for (const p of positions || []) if (U.num(p.size) === 0 && U.num(p.totalDecreaseQuantity) > 0) (closes[p.productId] || (closes[p.productId] = [])).push({ t: U.num(p.updatedAt), createdAt: U.num(p.createdAt), px: U.num(p.totalDecreaseNotional) / U.num(p.totalDecreaseQuantity), dn: U.num(p.totalDecreaseNotional), dq: U.num(p.totalDecreaseQuantity), p });
    for (const list of Object.values(closes)) list.sort((a, b) => a.t - b.t);
    const idx = {}, ended = {};   // ended: close times of episodes the fills themselves closed, per market
    const forceCloses = (pid, before) => {
      const list = closes[pid]; if (!list) return;
      while ((idx[pid] || 0) < list.length && list[idx[pid] || 0].t < before) {
        const c = list[idx[pid] || 0]; idx[pid] = (idx[pid] || 0) + 1;
        if ((ended[pid] || []).some((t) => Math.abs(t - c.t) < 1000)) continue;   // a fill closed this record: nothing to force
        const e = open[pid]; if (!e || e.start > c.t) continue;
        const matched = Math.abs(e.start - c.createdAt) < 5000;
        // the remainder the exchange closed is priced at what the record's decreases took beyond the episode's own: the
        // average of all of them, the leader's own trims included, replayed a liquidation after a trim at a price it never
        // got (35-43 % of the loss missing). The average stands in where the episode's fills do not account for the rest.
        const own = e.fills.filter((f) => Math.sign(f.q) === -e.side);
        const ownQ = own.reduce((a, f) => a + Math.abs(f.q), 0), ownN = own.reduce((a, f) => a + Math.abs(f.q) * f.px, 0);
        const remQ = c.dq - ownQ, remN = c.dn - ownN;
        const px = matched && remQ > EPS && remN > 0 && Math.abs(remQ - Math.abs(e.qty)) <= 0.01 * Math.abs(e.qty) ? remN / remQ : c.px;
        e.fills.push({ t: c.t, q: -e.qty, px, fee: 0, maker: false, synthetic: true, oid: null });
        e.qty = 0; e.end = c.t; e.forced = true; if (!matched) e.partial = true;
        done.push(e); delete open[pid];
      }
    };
    for (const f of rows) {
      const filled = U.num(f.filled), px = U.num(f.price); if (!(filled > 0) || !(px > 0)) continue;
      const q = (U.sideName(f.side) === 'BUY' ? 1 : -1) * filled; const t = U.num(f.createdAt);
      forceCloses(f.productId, t);
      const feeRate = U.num(f.feeUsd) / (filled * px);   // the leader's own rate on this fill (maker or taker)
      let e = open[f.productId]; let rest = q;
      if (e && Math.sign(e.qty) !== Math.sign(q) && Math.abs(q) > Math.abs(e.qty) + EPS) {
        // crosses zero: close what is open at this price, the remainder opens the next episode
        const closeQ = -e.qty;
        e.fills.push({ t, q: closeQ, px, fee: Math.abs(closeQ) * px * feeRate, maker: !!f.isMaker, oid: f.orderId });
        e.qty = 0; e.end = t; done.push(e); (ended[f.productId] || (ended[f.productId] = [])).push(t); delete open[f.productId]; e = null; rest = q - closeQ;
      }
      if (!e) e = open[f.productId] = { pid: f.productId, start: t, end: null, side: Math.sign(rest), qty: 0, fills: [] };
      e.fills.push({ t, q: rest, px, fee: Math.abs(rest) * px * feeRate, maker: !!f.isMaker, oid: f.orderId });
      e.qty += rest;
      if (Math.abs(e.qty) < EPS) { e.qty = 0; e.end = t; done.push(e); (ended[f.productId] || (ended[f.productId] = [])).push(t); delete open[f.productId]; }
    }
    for (const pid of Object.keys(open)) forceCloses(pid, Infinity);   // records that closed after the last fill (a liquidation at the end)
    return done.concat(Object.values(open)).sort((a, b) => a.start - b.start);
  };

  /**
   * Attach the exchange's own position record to each episode (funding, position fees, liquidation flag), and flag
   * episodes the fill window cannot have seen whole: when the exchange says a position in that market was already open
   * at the episode's first fill, that fill was a reduction or close of an older position (the fill history is
   * fetched newest-first and cut off), not an opening, and the episode is left out of the replay.
   * Records are matched nearest first across all episodes (within 5 s, each record used once), so a fast flipper's
   * episodes a second apart each get their own record, not the newest one in the market.
   */
  S.attachPositions = function (episodes, positions) {
    const pairs = [];
    episodes.forEach((e, i) => { for (const p of positions || []) { if (p.productId !== e.pid) continue; const d = Math.abs(U.num(p.createdAt) - e.start); if (d < 5000) pairs.push([d, i, p]); } });
    pairs.sort((x, y) => x[0] - y[0]);
    const match = new Map(), taken = new Set();
    for (const [, i, p] of pairs) if (!match.has(i) && !taken.has(p)) { match.set(i, p); taken.add(p); }
    episodes.forEach((e, i) => {
      const p = match.get(i) || null;
      e.pos = p;
      if (!p && (positions || []).some((p) => p.productId === e.pid && U.num(p.createdAt) < e.start - 5000 && (U.num(p.size) !== 0 || U.num(p.updatedAt) >= e.start))) e.partial = true;
      e.liq = !!(p && p.isLiquidated);
      e.fundingRecv = p ? -(U.num(p.fundingAccruedUsd) + U.num(p.fundingUsd)) : 0;   // + = received; an open position's charged-but-unapplied funding is in fundingUsd
      e.fundingSettled = p ? -U.num(p.fundingAccruedUsd) : 0;   // the settled part alone, + = received: what Meridian's Closed P&L counts
      e.posFee = p ? U.num(p.positionFeeAccruedUsd) + U.num(p.positionFeeUsd) : 0;
    });
    return episodes;
  };

  /**
   * The copy agent's own fills from its order records ({id, pid, side, reduceOnly, close, fills: [{id, t, px, qty, fee}]}),
   * oldest first: a reduction or close counts only up to what the agent's own openings hold in that market; the rest
   * closed a position it adopted at start, one traded by hand (Close all) or one whose opening order has left the
   * 1000-order log, and is left out. Rows shaped like /v1/order/fill, for S.episodes.
   */
  S.agentFills = function (recs) {
    const all = [];
    for (const r of recs || []) for (const fl of r.fills || []) all.push({ r, fl });
    all.sort((x, y) => (x.fl.t - y.fl.t) || (String(x.fl.id) < String(y.fl.id) ? -1 : String(x.fl.id) > String(y.fl.id) ? 1 : 0));
    const held = {}, out = [];
    for (const { r, fl } of all) {
      const dir = r.side === 'BUY' ? 1 : -1; const h0 = held[r.pid] || 0; let q = fl.qty;
      if (r.reduceOnly || r.close) q = Math.min(q, Math.max(0, -dir * h0));
      if (!(q > 1e-12)) continue;
      held[r.pid] = h0 + dir * q;
      out.push({ id: fl.id, createdAt: fl.t, productId: r.pid, side: dir > 0 ? 0 : 1, filled: q, price: fl.px, feeUsd: fl.fee * (q / fl.qty), orderId: r.id });
    }
    return out;
  };

  /**
   * The exchange's position record of an episode when it is the episode's whole position: closed, with exactly the
   * quantity the episode opened. Its own figures (realizedPnl, feesAccruedUsd, the exit) are then the episode's; a record
   * that also holds fills outside the episode (a position the copy agent adopted, or one traded by hand) is not. Else null.
   */
  S.wholeRecord = function (e) {
    const p = e.pos; if (e.qty || !p || U.num(p.size) || !(U.num(p.totalDecreaseQuantity) > 0)) return null;
    const qty = U.sum(e.fills.filter((f) => Math.sign(f.q) === e.side), (f) => Math.abs(f.q));
    return Math.abs(U.num(p.totalIncreaseQuantity) - qty) <= 1e-9 * Math.max(1, qty) ? p : null;
  };

  /** The average entry of what an episode still holds, as the exchange keeps it (cost ÷ size): every opening or adding
   *  fill adds its notional, every reduction takes out cost at the average, so a cut does not move it. null when flat. */
  S.avgEntry = function (e) {
    let q = 0, cost = 0;
    for (const f of e.fills) {
      const a = Math.abs(f.q);
      if (Math.sign(f.q) === e.side) { q += a; cost += a * f.px; } else if (q > EPS) { const cut = Math.min(a, q); cost -= cost * (cut / q); q -= cut; }
    }
    return q > EPS ? cost / q : null;
  };

  /**
   * Leader's own result of an episode: gross from its fills (cash flow), fees, funding, position fee, entry notional, and
   * the result two ways.
   *   app: Meridian's own figure for the position. Closed: its Closed P&L, realizedPnl − fundingAccruedUsd − feesAccruedUsd
   *        (trading fees and settled funding, no position fees), from the exchange's record when it is the whole position
   *        (fromRecord), else the same sum from the fills. Open: its positions table's P&L, (mark − average entry) × size,
   *        gross of fees and funding (what partial closes realized waits for the close, as in the app). appPct is the app's
   *        percent beside it: Closed P&L ÷ the notional opened (totalIncreaseNotional), or the open price move from the
   *        average entry, signed for the side.
   *   net: the site's, gross − trading fees − position fees + all funding received (settled, and charged but not yet
   *        settled); open ones include their partial closes. The copy simulator models the copier on this basis.
   */
  S.leaderResult = function (e, mark) {
    const m = e.qty ? mark || e.fills[e.fills.length - 1].px : 0;
    const gross = -U.sum(e.fills, (f) => f.q * f.px) + (e.qty ? e.qty * m : 0);
    const fees = U.sum(e.fills, (f) => f.fee);
    const entryNotional = U.sum(e.fills.filter((f) => Math.sign(f.q) === e.side), (f) => Math.abs(f.q) * f.px);
    const funding = e.fundingRecv || 0, fundingSettled = e.fundingSettled || 0, posFee = e.posFee || 0;
    const rec = S.wholeRecord(e);
    let app, appPct;
    if (e.qty) { const avg = S.avgEntry(e); app = avg == null ? 0 : e.qty * (m - avg); appPct = avg ? (e.side * (m - avg)) / avg : null; }
    else {
      app = rec ? U.num(rec.realizedPnl) - U.num(rec.fundingAccruedUsd) - U.num(rec.feesAccruedUsd) : gross - fees + fundingSettled;
      const opened = rec ? U.num(rec.totalIncreaseNotional) : entryNotional; appPct = opened > 0 ? app / opened : null;
    }
    return { open: !!e.qty, gross, fees, funding, fundingSettled, posFee, net: gross - fees + funding - posFee, app, appPct, fromRecord: !!rec, entryNotional, entryQty: U.sum(e.fills.filter((f) => Math.sign(f.q) === e.side), (f) => Math.abs(f.q)) };
  };

  /** The notional of the leader's opening order: every fill of the episode's first order, not just its first piece. */
  S.firstOrderNotional = function (e) {
    const first = e.fills[0]; const same = first.oid ? e.fills.filter((f) => f.oid === first.oid && Math.sign(f.q) === e.side) : [first];
    return { qty: U.sum(same, (f) => Math.abs(f.q)), notional: U.sum(same, (f) => Math.abs(f.q) * f.px) };
  };

  /** The most a fixed-size or per-fill copy may hold in one position: `maxPos` when set, else five times `size`. A leader
   *  who opens small and scales in would otherwise make the copier's position any multiple of the size it asked for. */
  S.maxPosition = (settings) => (settings.mode === 'ratio' ? Infinity : settings.maxPos > 0 ? settings.maxPos : S.MAX_SCALE * settings.size);
  S.MAX_SCALE = 5;

  /**
   * Replay one episode as a copier. settings: {mode: 'fixed' | 'perfill' | 'ratio', size (USD), ratio, maxPos (USD),
   * delaySec, slipBps (per pid or number), feeRate (per pid or number), priceAt(pid, t, px, delaySec) → price the copier gets;
   * priceAt.mark, the same → the market's price there, which dollars are turned into quantities at (left out: priceAt)}.
   *   fixed:   the leader's opening order is `size` USD for the copier; later adds follow in proportion, up to `maxPos`.
   *   perfill: every entry fill is `size` USD, up to `maxPos` in the position.
   *   ratio:   every fill is `ratio` × the leader's quantity.
   * In every mode a reduction cuts the copier's position by the same share as the leader's, so a capped position is
   * still closed when the leader closes. Funding and position fees scale with the copier's share of the leader's
   * position size × time over the episode.
   */
  S.replayEpisode = async function (e, settings, mark) {
    const fo = S.firstOrderNotional(e);
    // sized and capped at the market's price, as the agent does, never at the leader's own: a leader's fill at $0.01, with the
    // market at $140, made a copy of "$2,000 per position" one of 28 million
    const markAt = (f) => (f.synthetic ? f.px : (settings.priceAt.mark || settings.priceAt)(e.pid, f.t, f.px, settings.delaySec));
    const kFixed = settings.mode === 'ratio' ? settings.ratio : settings.size / (fo.qty * (await markAt(e.fills[0])));
    const maxPos = S.maxPosition(settings);
    const slip = typeof settings.slipBps === 'number' ? settings.slipBps : (settings.slipBps && settings.slipBps[e.pid]) || 0;
    const feeRate = typeof settings.feeRate === 'number' ? settings.feeRate : (settings.feeRate && settings.feeRate[e.pid]) || 0.0003;
    let cash = 0, fees = 0, driftCost = 0, slipCost = 0, notional = 0, entryNotional = 0, entryQty = 0, leaderQty = 0, copierQty = 0, capped = false;
    // funding and position fees accrue with size × time: the copier's share of them is the ratio of the two positions' size-time
    let intL = 0, intC = 0, lastT = e.start;
    const span = (t) => { if (t > lastT) { intL += Math.abs(leaderQty) * (t - lastT); intC += Math.abs(copierQty) * (t - lastT); lastT = t; } };
    const legs = [];
    for (const f of e.fills) {
      span(f.t);
      let q;
      const entry = Math.sign(f.q) === e.side;
      if (!entry) { q = leaderQty ? (f.q / leaderQty) * copierQty : 0; if (Math.abs(q) > Math.abs(copierQty)) q = -copierQty; }   // the same share as the leader cut
      else {
        const at = settings.mode === 'ratio' ? 0 : await markAt(f); q = settings.mode === 'perfill' ? Math.sign(f.q) * (settings.size / at) : f.q * kFixed;
        const room = settings.mode === 'ratio' ? Infinity : maxPos / at - Math.abs(copierQty);   // what the cap still allows in this position
        if (Math.abs(q) > room + EPS) { q = Math.sign(q) * Math.max(0, room); capped = true; }
      }
      if (Math.abs(q) < EPS) { leaderQty += f.q; continue; }   // nothing to do for the copier (the cap is full, or nothing to cut)
      const dir = Math.sign(q);
      const late = f.synthetic ? f.px : await settings.priceAt(e.pid, f.t, f.px, settings.delaySec);   // a liquidation exit is taken at the leader's exit price
      const px = late * (1 + (dir * slip) / 1e4);
      cash -= q * px; const n = Math.abs(q) * px; notional += n; if (dir === e.side) { entryNotional += n; entryQty += Math.abs(q); } const fee = n * feeRate; fees += fee;
      driftCost += q * (late - f.px);                 // paid because the price moved before the copier acted: a buy at a higher price, a sell at a lower one
      slipCost += Math.abs(q) * late * (slip / 1e4);
      leaderQty += f.q; copierQty += q;
      legs.push({ t: f.t + settings.delaySec * 1000, q, px, leaderPx: f.px, fee });
    }
    span(e.end || Date.now());
    const k = intL > 0 ? intC / intL : kFixed;    // the copier's share of the leader's position, for funding and position fees
    const openQ = copierQty; const m = openQ ? (mark || e.fills[e.fills.length - 1].px) : 0;
    const gross = cash + openQ * m;
    const funding = (e.fundingRecv || 0) * k, posFee = (e.posFee || 0) * k;
    return { k, gross, fees, funding, posFee, driftCost, slipCost, net: gross - fees + funding - posFee, notional, entryNotional, entryQty, legs, capped };
  };

  /**
   * Replay every episode of a leader that opened at or after `since`. Returns per-episode rows (leader vs copier), totals,
   * cumulative curves for both (the leader's scaled to the copier's size), the copier's max drawdown on its own cumulative
   * net, the money it held (T.held: S.held), what its five best positions made (T.best5) and the median one (T.median).
   */
  S.replay = async function ({ episodes, settings, marks, since = 0, ref }) {
    const rows = []; let partial = 0, noFunding = 0, unmarked = 0;
    for (const e of episodes) {
      if (e.start < since) continue;
      // (a selection, even an empty one, is a filter: with every market chip off it replayed every market, while paper copy
      // read the same choice as following none)
      if (settings.markets && !settings.markets.has(e.pid)) continue;
      if (e.partial) { partial++; continue; }
      const mark = e.qty ? marks && marks[e.pid] : null;
      if (e.qty && !mark) { unmarked++; continue; }   // open with no price to mark it: left out rather than guessed, and counted (Data limits)
      if (!e.pos) noFunding++;
      const L = S.leaderResult(e, mark); const Cp = await S.replayEpisode(e, settings, mark);
      const prod = ref && ref.byId[e.pid];
      rows.push({ e, ticker: prod ? prod.displayTicker : e.pid, long: e.side > 0, open: !!e.qty, liq: e.liq, t0: e.start, t1: e.end || Date.now(), hold: (e.end || Date.now()) - e.start, L, C: Cp,
        leaderBps: L.entryNotional ? (L.net / L.entryNotional) * 1e4 : null, leaderAppBps: L.appPct != null ? L.appPct * 1e4 : null, copierBps: Cp.entryNotional ? (Cp.net / Cp.entryNotional) * 1e4 : null });
    }
    rows.sort((a, b) => a.t1 - b.t1);
    // leaderApp: the leader's positions as Meridian's app shows them (L.app); leaderNet: its own dollars on the site's net
    // basis, the copier's; leaderScaled: that net scaled to the copier's size position by position, which the share kept
    // and the leader's curve are measured against (dollars at two sizes would only show the size ratio, and the app's
    // figure, without position fees, would count those as copying costs)
    const T = { leaderApp: 0, leaderNet: 0, leaderScaled: 0, copierNet: 0, fees: 0, drift: 0, slip: 0, funding: 0, posFee: 0, n: rows.length, wins: 0, open: 0, liq: 0, capped: 0, notional: 0, partial, noFunding, unmarked };
    let cum = 0, cumL = 0, peak = 0, dd = 0; const curve = [], curveL = [];
    for (const [i, r] of rows.entries()) {
      const lAtC = r.L.entryQty ? r.L.net * (r.C.entryQty / r.L.entryQty) : 0;   // the leader's result at the copier's size, by quantity: by dollars, a leader's fill near $0 made it any multiple
      T.leaderApp += r.L.app; T.leaderNet += r.L.net; T.leaderScaled += lAtC; T.copierNet += r.C.net; T.fees += r.C.fees; T.drift += r.C.driftCost; T.slip += r.C.slipCost; T.funding += r.C.funding; T.posFee += r.C.posFee; T.notional += r.C.notional;
      if (r.C.net > 0) T.wins++; if (r.open) T.open++; if (r.liq) T.liq++; if (r.C.capped) T.capped++;
      cum += r.C.net; cumL += lAtC; curve.push({ x: r.t1, y: cum }); curveL.push({ x: r.t1, y: cumL });
      if (r.open && rows[i + 1] && rows[i + 1].open) continue;   // (what is open is all booked now, at one moment)
      if (cum > peak) peak = cum; if (peak - cum > dd) dd = peak - cum;
    }
    T.maxDd = dd; T.winRate = rows.length ? (T.wins / rows.length) * 100 : null; T.held = S.held(rows);
    const nets = rows.map((r) => r.C.net).sort((a, b) => b - a), mid = nets.length >> 1;
    T.best5 = U.sum(nets.slice(0, 5), (x) => x); T.median = !nets.length ? null : nets.length % 2 ? nets[mid] : (nets[mid - 1] + nets[mid]) / 2;
    T.edgeKept = T.leaderScaled > 0 ? (T.copierNet / T.leaderScaled) * 100 : null;
    return { rows, T, curve, curveL };
  };

  /**
   * The money a copy ties up, from the copier's own fills in the order of time: each position's quantity at the price of its
   * last fill. {usd, at, by: [[pid, usd]] (the most held at one moment, and in which markets), avg (over time, from the first
   * fill to the last one, or to now while a position is open)}. All fills of a moment count before it is measured: a reversal
   * closes one position and opens the next at once, and never held both.
   */
  S.held = function (rows, now = Date.now()) {
    const legs = rows.flatMap((r) => r.C.legs.map((l) => ({ t: l.t, r, l }))).sort((a, b) => a.t - b.t), open = new Map(), out = { usd: 0, at: null, by: [], avg: 0 };
    let end = 0, area = 0;
    legs.forEach(({ t, r, l }, i) => {
      const q = (open.has(r) ? open.get(r).q : 0) + l.q, next = legs[i + 1]; if (Math.abs(q) * l.px < 0.01) open.delete(r); else open.set(r, { q, px: l.px });
      if (next && next.t === t) return;
      const by = Array.from(open, ([x, o]) => [x.e.pid, Math.abs(o.q) * o.px]), usd = U.sum(by, (x) => x[1]);
      end = next ? next.t : open.size ? Math.max(t, now) : t; area += usd * (end - t); if (usd > out.usd) Object.assign(out, { usd, at: t, by });
    });
    out.avg = legs.length && end > legs[0].t ? area / (end - legs[0].t) : out.usd;
    return out;
  };

  /**
   * The price a copier gets `delaySec` after a leader's fill: the oracle's of that moment, on a straight line between its
   * one-minute closes; without a delay the leader's own, to compare with. `mark`: the oracle's whatever the delay, for the
   * sizes. (In the fill's own minute the line started at the leader's own price: one that swept a thin book, or caught a
   * wick with a resting order, handed the copier a price nobody else got.) Counts the fills that had no candle: there the
   * fill price is used, and no drift.
   */
  S.priceAtFactory = function (candles, ref) {
    const stats = { fills: 0, noCandle: 0 };
    const line = async (pid, at) => {
      const prod = ref.byId[pid], m = Math.floor(at / 60000) * 60000, to = prod ? await candles.at(prod.ticker, at) : null; if (to == null) return null;
      const from = await candles.at(prod.ticker, m - 1); return from == null ? to : from + (to - from) * ((at - m) / 60000);
    };
    const fn = async (pid, t, px, delaySec) => {
      if (!delaySec) return px;
      stats.fills++; const v = await line(pid, t + delaySec * 1000); if (v == null) stats.noCandle++; return v == null ? px : v;
    };
    fn.mark = async (pid, t, px, delaySec) => { const v = await line(pid, t + delaySec * 1000); return v == null ? px : v; };
    fn.stats = stats;
    return fn;
  };

  /** Slippage per market for a copier's notional, from today's books (bps, average of both sides; 60 when unfillable). */
  S.slippageFor = function (depth, ref, notional) {
    const out = {};
    for (const p of ref.active) if (depth[p.id]) out[p.id] = AN.oneWay(depth[p.id], notional);
    return out;
  };

  /** Everything the page needs for one leader: fills, positions, episodes, books, candle cache, marks. */
  S.load = async function (sid, { signal, maxFillPages = 30 } = {}) {
    const ref = await A.ref({ signal });
    const [fills, positions, depth] = await Promise.all([
      A.page(A.BASE, '/v1/order/fill', { subaccountId: sid }, { maxPages: maxFillPages, signal }),
      A.positions(sid, { maxPages: 5, signal }),
      (async () => { const d = {}; await U.pLimit(ref.active.map((p) => async () => { try { d[p.id] = await A.liquidity(p.id, { signal }); } catch (_) {} }), 4); return d; })(),
    ]);
    const episodes = S.attachPositions(S.episodes(fills, positions), positions);
    const pm = await A.marketPrices(ref.active.map((p) => p.id), { signal, ttl: 10000 }).catch(() => ({}));
    const marks = {}; for (const [pid, x] of Object.entries(pm)) marks[pid] = U.num(x.oraclePrice) || U.num(x.markPrice) || null;
    const oldestFill = fills.length ? Math.min(...fills.map((f) => U.num(f.createdAt))) : null;
    return { ref, fills, positions, episodes, depth, marks, candles: AN.candleCache({ signal }), truncated: !!fills.truncated, oldestFill, positionsTruncated: !!positions.truncated };
  };
})();
