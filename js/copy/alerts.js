/* MeridianDataHub — leader alerts: follow subaccounts and get told when they open, add, reduce, close, reverse or get
   liquidated, straight from the exchange WebSocket. Runs in one tab of this browser (the "owner", elected through
   localStorage so several open tabs do not double-send); delivers as a toast, a browser notification, and optionally an
   ntfy push to a phone. Everything lives in localStorage; nothing is sent anywhere but ntfy when a topic is set. */
(function () {
  const MD = window.MD; const U = MD.util; const A = MD.api;
  const AL = (MD.alerts = {});
  const KEY = 'md.alerts.v1', OWNER = 'md.alerts.owner';
  const TAB = Math.random().toString(36).slice(2, 10);
  const DEF = () => ({ v: 1, leaders: [], events: { open: true, add: false, reduce: false, close: true, reverse: true, liq: true }, minNotional: 0, browser: true, ntfy: { server: 'https://ntfy.sh', topic: '' }, history: [] });
  AL.DEF = DEF; AL.MAX_LEADERS = 15;   // each followed account takes two account streams of the socket's fifty
  let st = null; const subs = new Map(); const pending = new Map(); const seenFills = new Set(); let owner = false; let started = false; let ref = null;
  const GATHER_MS = 2500;   // the fills of one order arrive in pieces: gathered until none has come for this long

  // ---- what is known of each followed leader's positions, by market:
  //   pos   the size, without the orders still being gathered (null after a liquidation, until the next read)
  //   at    the time of the last fill in the exchange's position records when they were read: a fill at or before it is
  //         inside the size, so a copy of it that the socket brings later is not added again
  //   last  the time of the last fill heard here
  //   upto  until when the size was right when they were read: `at`, or the moment before an order still being gathered then
  // and t, when all of this was last true. It is kept in this browser too: after a gap in the listening (a dropped
  // connection, a sleeping laptop, another tab taking over, the next visit within a day) the next read is compared with it
  const BOOK = 'md.alerts.book'; const books = {};
  // what this browser had no room for: 'none' of it was stored (full, or blocked for the site: it lasts until this tab
  // closes), or it is cut 'short' (the log, or the sizes above); '' when all of it is stored. The card and the bell say so
  let bookFits = true, logFits = 200;
  AL.room = () => (logFits < 0 ? 'none' : logFits < 200 || !bookFits ? 'short' : '');
  const bookOf = (sid) => { const b = books[sid] || (U.storage.get(BOOK, null) || {})[sid]; return b && b.pos && b.at && b.last && b.upto && U.now() - b.t < U.DAY ? b : null; };
  const keep = (sid) => {
    const all = U.storage.get(BOOK, null) || {}; for (const k of Object.keys(all)) if (!AL.isFollowed(k)) delete all[k];
    if (books[sid]) { books[sid].t = U.now(); all[sid] = books[sid]; } else delete all[sid];
    bookFits = U.storage.set(BOOK, all); if (!bookFits) U.storage.del(BOOK);   // no room left: against an old copy every next visit would tell the same changes again
  };
  const forget = (sid) => { delete books[sid]; delete liqs[sid]; keep(sid); };   // followed anew: the first read is only where it starts from

  // liquidations told live while a leader's positions were being read ([market, time], here or in the book as `liq`): the
  // book stays as it was before the gap, for that read to compare with, and the read says nothing of these
  const liqs = {};

  const plus = (a, b) => { const s = a + b; return Math.abs(s) <= 1e-9 * Math.max(1, Math.abs(a)) ? 0 : s; };   // (0.3 - 0.1 - 0.2 is flat)
  const kindOf = (prev, next) => (!prev ? 'open' : !next ? 'close' : Math.sign(next) !== Math.sign(prev) ? 'reverse' : Math.abs(next) > Math.abs(prev) ? 'add' : 'reduce');
  const sideOf = (kind, prev, next) => ((kind === 'close' || kind === 'reduce' || kind === 'liq' ? prev : next) > 0 ? 'LONG' : 'SHORT');

  /** Position records → each market's state in them: its open record, else its last closed one (one fill can close a
   *  position and open the next), and the time of its last fill */
  const latest = (rows) => { const m = {}; for (const p of rows) { const x = m[p.productId] || (m[p.productId] = { rec: null, at: 0 }), t = U.num(p.updatedAt) || U.num(p.createdAt); if (!x.rec || U.num(p.size) || (!U.num(x.rec.size) && t > x.at)) x.rec = p; x.at = Math.max(x.at, t); } return m; };

  /** What a market's position records (`mine`, oldest first) say of a gap, as [kind, size before, size after, the position
   *  it is sized by, when]. Two sizes do not say what happened between them: a position closed or liquidated may have been
   *  followed by another, of the same side or size even. `since`: until when the book is right (a record is dated a
   *  moment after its fill came by the socket); `till`: when an order still being gathered began (flush tells what it
   *  did); `told`: the records of liquidations told already */
  function between(from, to, mine, since, till, told) {
    const born = (p) => U.num(p.createdAt), ended = (p) => (U.num(p.size) ? 0 : U.num(p.updatedAt)), out = [];
    // the position known before the gap: of its side, open by then and not ended yet; one the read no longer lists had ended
    // when the next began
    const next = mine.find((p) => born(p) > since + 1), was = from ? mine.find((p) => !U.num(p.side) === from > 0 && born(p) <= since + 1000 && (!ended(p) || ended(p) > since + 1)) : null;
    const end = !from ? 0 : was ? ended(was) : next ? born(next) : 0, gone = end > 0 && end < till, liq = !!(gone && was && was.isLiquidated);
    const cur = mine.find((p) => U.num(p.size)) || mine[mine.length - 1], at = Math.max(0, ...mine.map((p) => U.num(p.updatedAt) || born(p)));
    const fresh = mine.filter((p) => p.isLiquidated && p !== was && born(p) > since + 1);   // opened and liquidated since
    if (gone && (liq || !to || to * from > 0 || fresh.length)) { if (!liq || !told.includes(was)) out.push([liq ? 'liq' : 'close', from, 0, was, end]); if (to) out.push(['open', 0, to, cur, at]); }
    else if (plus(to, -from)) out.push([kindOf(from, to), from, to, cur, at]);
    // (told without a size: a record does not say how much of the position was left by then)
    for (const p of fresh) if (ended(p) < till && !told.includes(p)) out.push(['liq', U.num(p.totalIncreaseQuantity) * (U.num(p.side) ? -1 : 1), 0, null, ended(p)]);
    return out;
  }

  /** Read a leader's positions, tell what changed since they were last known (marked as seen after a gap: no fill was
   *  heard for it), and take them over. True when the read holds a trade so fresh that its fills may still be on their way
   *  here: nothing is done then, the caller waits for them and reads again (`final`: takes it as it is). */
  async function compare(sid, final) {
    const began = U.now(); wasRead.add(sid);
    const [open, recent] = await Promise.all([A.openPositions(sid), A.page(A.BASE, '/v1/position', { subaccountId: sid }, { maxPages: 1, limit: 50 })]);
    // the open positions carry the sizes, the newest records the closes too: per market the later of the two answers counts
    const rec = {}, b = { t: 0, pos: {}, at: {}, last: {}, upto: {} }, a = latest(open), z = latest(recent), gathering = new Map();   // (market → when the first order under way there began)
    for (const id of new Set(Object.keys(a).concat(Object.keys(z)))) { const x = !z[id] || (a[id] && a[id].at >= z[id].at) ? a[id] : z[id]; rec[id] = x.rec; b.at[id] = b.upto[id] = x.at; b.pos[id] = U.num(x.rec.size); }
    if (Object.keys(rec).some((id) => !ref.byId[id])) ref = await A.ref();   // a market listed since this page opened
    if (!subs.has(sid)) return false;   // unfollowed meanwhile
    heartbeat(); if (!subs.has(sid)) return false;   // another tab listens by now, and tells it
    // an order still being gathered is told whole, by flush: what the read holds of it is taken out of the size again
    // (one from before a liquidation that was not heard is over with its position: the records tell what became of that)
    const over = [], wiped = {}; for (const p of open.concat(recent)) if (p.isLiquidated) wiped[p.productId] = Math.max(wiped[p.productId] || 0, U.num(p.updatedAt));
    for (const [k, e] of pending) if (e.sid === sid) { const id = e.prod.id; if (wiped[id] > e.parts[e.parts.length - 1].t) { over.push(k); continue; } gathering.set(id, Math.min(gathering.get(id) || Infinity, e.t)); b.upto[id] = gathering.get(id) - 1; b.pos[id] = plus(b.pos[id] || 0, -U.sum(e.parts, (p) => (p.t <= (b.at[id] || 0) ? p.q : 0))); }
    const all = U.sortBy(Object.values(Object.fromEntries(U.sortBy(open.concat(recent), (p) => U.num(p.updatedAt)).map((p) => [p.id, p]))), (p) => U.num(p.createdAt));   // each record once, in its later copy, the oldest position first
    // the liquidations told already ([market, time]), and the record of one (dated within seconds of its event)
    const known = bookOf(sid), news = [], heard = !known ? liqs[sid] || [] : (known.liq || []).concat(liqs[sid] || [], Object.keys(known.pos).filter((id) => known.pos[id] === null).map((id) => [id, known.last[id] || 0]));
    const liqOf = (id, t) => { const off = (p) => Math.abs(U.num(p.updatedAt) - t); return U.sortBy(all.filter((p) => p.productId === id && p.isLiquidated && off(p) < 5000), off)[0]; };
    if (known) {
      b.last = known.last;
      for (const id of new Set(Object.keys(known.pos).concat(Object.keys(b.pos)))) {
        const from = known.pos[id] || 0, to = b.pos[id] || 0, last = known.last[id] || 0, at = b.at[id] || began - 30000, prod = ref.byId[id], mine = all.filter((p) => p.productId === id);   // (no record of it: flat, as far as the read can know)
        const since = Math.max(known.upto[id] || 0, last);
        // a fill heard here is newer than the read; a market so new that its name did not come yet, or an order under way in one
        // the read has no record of: as it was known, the next read tells it
        if (!prod || (known.pos[id] !== null && (last > at || (gathering.has(id) && !mine.length)))) { b.pos[id] = from; b.at[id] = known.at[id] || 0; b.upto[id] = since; continue; }
        if (known.pos[id] === null && mine.some((p) => U.num(p.size) && U.num(p.createdAt) <= since)) continue;   // liquidated: what the read still holds of that position is not new
        const did = between(from, to, mine, since, gathering.get(id) || Infinity, heard.filter(([m]) => m === id).map(([, t]) => liqOf(id, t)));
        if (!did.length) continue;
        if (!final && (gathering.has(id) || at > began - 3000)) return true;
        // sized at that position's own average price: the exits' for what left, the entries' for what came
        for (const [kind, x, y, p, t] of did) { const out = kind === 'close' || kind === 'reduce' || kind === 'liq', q = p ? U.num(out ? p.totalDecreaseQuantity : p.totalIncreaseQuantity) : 0; news.push({ sid, kind, ticker: prod.displayTicker, pid: id, side: sideOf(kind, x, y), qty: Math.abs(y - x), notional: q > 0 ? Math.abs(y - x) * U.num(out ? p.totalDecreaseNotional : p.totalIncreaseNotional) / q : undefined, t: t || U.now(), tick: prod.tickSize, gap: U.now() }); }
      }
    }
    for (const [id, t] of heard) if (began < t + 60000 && !liqOf(id, t)) { b.pos[id] = null; b.last[id] = Math.max(b.last[id] || 0, t); }   // (told, and the read is from before it)
    for (const k of over) { clearTimeout(pending.get(k).timer); pending.delete(k); }
    delete liqs[sid]; books[sid] = b; keep(sid);
    for (const a of news.sort((x, y) => x.t - y.t)) emit(a);
    return false;
  }
  // leaders whose book may have missed something (being set up, or just reconnected): their orders wait for the read (flush)
  const unsure = new Set(); const wasRead = new Set(); const reading = new Map(); const opening = [];
  /** compare(), one at a time per leader: asked for again meanwhile it runs once more, as the answer under way may be from
   *  before that moment */
  function readBook(sid) {
    const cur = reading.get(sid); if (cur) { cur.again = true; return cur.done; }
    const r = { again: false, done: null };
    r.done = (async () => {
      const held = unsure.has(sid);
      try {
        do { r.again = false; if (await compare(sid, false)) { unsure.add(sid); await U.sleep(GATHER_MS); await compare(sid, true); } } while (r.again);
        unsure.delete(sid);
      } catch (e) { if (!held) unsure.delete(sid); throw e; } finally { reading.delete(sid); }   // (a resync that failed: what was known still holds)
    })();
    reading.set(sid, r); return r.done;
  }

  AL.state = () => (st || (st = Object.assign(DEF(), U.storage.get(KEY, null) || {})));
  /** Stored, with a shorter log when there is no room for all of it (AL.room) */
  AL.save = () => { const s = AL.state(), n = [200, 20, 0].find((n) => U.storage.set(KEY, Object.assign({}, s, { history: s.history.slice(0, n) }))); logFits = n == null ? -1 : n; U.emit('alerts'); };
  /** Whether this page can show a browser notification: Android's browsers have the API but refuse one made by a page
   *  (new Notification throws: they need a service worker), and a browser seen refusing one is remembered */
  AL.pageNotifications = () => typeof window !== 'undefined' && 'Notification' in window && !/Android/i.test((typeof navigator !== 'undefined' && navigator.userAgent) || '') && !AL.state().notifyBroken;
  AL.isFollowed = (sid) => AL.state().leaders.some((l) => l.sid === sid);
  AL.follow = (l) => { const s = AL.state(); if (s.leaders.some((x) => x.sid === l.sid)) return true; if (s.leaders.length >= AL.MAX_LEADERS) { U.toast(`Up to ${AL.MAX_LEADERS} leaders can be followed`); return false; } forget(l.sid); s.leaders.unshift({ sid: l.sid, address: String(l.address || '').toLowerCase(), name: l.name || '', addedAt: Date.now() }); AL.save(); U.keepStorage(); AL.start(); AL.sync(); return true; };
  AL.unfollow = (sid) => { const s = AL.state(); s.leaders = s.leaders.filter((l) => l.sid !== sid); AL.save(); AL.sync(); forget(sid); };
  AL.toggle = (l) => (AL.isFollowed(l.sid) ? (AL.unfollow(l.sid), false) : AL.follow(l));
  /** The leaders and the settings of a restored copy, all at once (js/backup.js); the ntfy topic and the log stay as they
   *  are here. False when the browser would not store them */
  AL.take = ({ leaders, events, minNotional, browser, server }) => {
    const s = AL.state(), sids = (l) => l.map((x) => x.sid), was = sids(s.leaders), now = sids(leaders);
    Object.assign(s, { leaders, events, minNotional, browser }); s.ntfy.server = server; AL.save();
    for (const sid of was.concat(now)) if (!was.includes(sid) || !now.includes(sid)) forget(sid);
    if (now.length) AL.start(); AL.sync(); return logFits >= 0;
  };
  AL.isOwner = () => owner;

  // ---- one tab does the listening: the owner claims a heartbeat in localStorage and the others follow its history
  const STALE = 90000;   // a hidden tab's timers may run once a minute, so its heartbeat must count that long
  const another = () => { const o = U.storage.get(OWNER, null); return !!o && o.id !== TAB && Math.abs(Date.now() - o.t) < STALE; };   // (one dated ahead is from before this device's clock was set back: it would have held for hours)
  // (no room left: the book of sizes makes way, as tabs that cannot see each other's claim all listen and all tell)
  const claim = () => { const me = { id: TAB, t: Date.now() }; if (!U.storage.set(OWNER, me)) { U.storage.del(BOOK); U.storage.set(OWNER, me); } };
  const claimOwner = () => {
    if (another()) { if (owner) { owner = false; AL.sync(); U.emit('alerts'); } return; }
    claim();
    if (!owner) { owner = true; AL.since = U.now(); AL.sync(); U.emit('alerts'); }
  };
  const heartbeat = () => {
    if (!owner) return claimOwner();
    if (another()) { owner = false; AL.sync(); U.emit('alerts'); return; }   // another tab took over (both claimed at once)
    claim();
  };

  /** Start following (called once from the app; safe to call again). */
  AL.start = () => {
    if (started) return; started = true;
    AL.state();
    claimOwner();
    setInterval(heartbeat, 5000);
    const release = () => { if (owner) U.storage.del(OWNER); };   // hand over at once when this tab goes away (pagehide fires where beforeunload does not)
    window.addEventListener('beforeunload', release); window.addEventListener('pagehide', release);
    // a leader whose subscription could not be set up is tried again at once when the browser is back online
    window.addEventListener('online', () => { if (owner) AL.sync(); });
    // a reconnect: fills while the socket was down never arrive (an account stream sends no snapshot when subscribed
    // again), so the positions of every leader read before it are read again, and what changed is told; until then its
    // orders wait (told against the book before the gap, a close was "opened a SHORT"). A read that fails is as good as no
    // listening: set up again later, like one that never came up
    A.ws.onStatus((s) => {
      if (s === 'open') for (const sid of wasRead) { const gen = gens.get(sid); unsure.add(sid); readBook(sid).catch(() => { if (gens.get(sid) === gen && subs.get(sid)) giveUp(sid); }); }
      if (s !== 'connecting') for (const go of opening.splice(0)) go();
    });
    AL.sync();
  };
  // heard by every tab from the start, by one opened before anybody was followed too: that one kept its own empty list, so
  // its next change wiped the others', and nobody listened once the tab that followed had closed
  window.addEventListener('storage', (e) => {
    if (e.key === KEY) {   // another tab followed / unfollowed, or the owner wrote history
      const before = st && st.history.length ? st.history[0].id : null;
      st = null; const now = AL.state();
      if (!owner && now.history.length && now.history[0].id !== before && U.now() - (now.history[0].gap || now.history[0].t) < 120000) U.toast(now.history[0].msg);
      U.emit('alerts'); if (owner) AL.sync(); else if (now.leaders.length) AL.start();
    }
    if (started && e.key === OWNER && !e.newValue) claimOwner();                   // the owner tab closed
  });

  /** Bring the socket subscriptions in line with the followed list (owner only). */
  AL.sync = async () => {
    const s = AL.state();
    const want = owner ? new Set(s.leaders.map((l) => l.sid)) : new Set();
    // an unfollow bumps the leader's generation: a subscription still being set up sees it is no longer wanted
    for (const [sid, un] of subs) if (!want.has(sid)) { if (un) un(); gens.set(sid, (gens.get(sid) || 0) + 1); subs.delete(sid); wasRead.delete(sid); }
    for (const sid of Object.keys(books)) if (!want.has(sid)) delete books[sid];   // (the stored copy stays, for the tab that listens next)
    for (const sid of want) if (!subs.has(sid)) subscribeLeader(sid);
  };

  // each subscription of a leader has a generation: one unfollowed (or unfollowed and followed again) while it was being
  // set up finds a newer generation when its reads come back and undoes only itself (a late cleanup deleted the newer
  // subscription's claim, which then unsubscribed itself: followed, and no alert ever came)
  const gens = new Map();
  // a subscription that could not be set up (the markets or the leader's positions did not load: offline at login, an API
  // blip; without the positions a close would be told as "opened a SHORT") is tried again after
  // 5 s, 15 s, 45 s ... up to 5 minutes (and when the browser comes back online): one failed read left a followed leader
  // unheard all day while the card said "listening"
  let retryT = null, retryN = 0; const failed = new Set();
  const retryLater = () => { if (retryT) return; const d = Math.min(300000, 5000 * Math.pow(3, retryN++)); retryT = setTimeout(() => { retryT = null; AL.sync(); }, d); };
  /** How many followed leaders this tab could not start listening to yet (waiting for a retry) */
  AL.waiting = () => (owner ? AL.state().leaders.filter((l) => failed.has(l.sid)).length : 0);
  const giveUp = (sid) => { const un = subs.get(sid); if (un) un(); subs.delete(sid); wasRead.delete(sid); if (!failed.has(sid)) { failed.add(sid); U.emit('alerts'); } retryLater(); };
  async function subscribeLeader(sid) {
    if (subs.has(sid)) return;
    const gen = (gens.get(sid) || 0) + 1; gens.set(sid, gen);
    subs.set(sid, null);           // claimed: a second call during the awaits below must not subscribe twice
    try { [ref] = await Promise.all([A.ref(), U.clockSoon]); } catch (_) { if (gens.get(sid) === gen) giveUp(sid); return; }   // (whether a trade is fresh is told by the exchange's clock)
    if (gens.get(sid) !== gen) return;
    // the streams first, then, once the socket is open (3 s at most), the positions: an order that comes in between waits
    // for them (flush), and none falls between the two
    unsure.add(sid);
    const unFill = A.ws.subscribe('OrderFill', sid, (m) => {
      const d = m.data || {}; const items = Array.isArray(d.d) ? d.d : [];
      for (const it of items) { const prod = ref.byTicker[it.s]; if (!prod) continue; if (it.id) { if (seenFills.has(it.id)) continue; seenFills.add(it.id); if (seenFills.size > 2000) seenFills.delete(seenFills.values().next().value); } const b = books[sid], t = U.num(it.t || d.t); if (b && t > 0 && t <= (b.at[prod.id] || 0)) continue; onFill(sid, prod, { q: (U.sideName(it.sd) === 'BUY' ? 1 : -1) * U.num(it.sz), px: U.num(it.px), t: t || U.now(), oid: it.oid || it.id }); }
    });
    const unLiq = A.ws.subscribe('SubaccountLiquidation', sid, (m) => {
      heartbeat(); if (!subs.has(sid)) return;   // (another tab took over while this one slept: it tells it)
      const d = m.data || {}, at = U.num(d.t) || U.now(); const items = Array.isArray(d.d) ? d.d : [d];
      // an order still being gathered in that market came before it: told first, against the position it belonged to (told
      // after it, it "opened" a new one), or dropped with it while the positions are not known
      for (const it of items) for (const [k, e] of pending) if (e.sid === sid && e.prod.ticker === it.s && e.t <= at) { if (unsure.has(sid)) { clearTimeout(e.timer); pending.delete(k); } else flush(k); }
      // an unknown market's name is kept as text only: the history is stored and rendered on every visit.
      // sz is the position size at liquidation, signed (negative for a short): the side, and a size that is never negative
      for (const it of items) { const prod = it.s ? ref.byTicker[it.s] : null; const sz = U.num(it.sz); emit({ sid, kind: 'liq', ticker: prod ? prod.displayTicker : (typeof it.s === 'string' ? it.s : ''), pid: prod ? prod.id : null, side: sz < 0 ? 'SHORT' : sz > 0 ? 'LONG' : undefined, qty: Math.abs(sz), px: U.num(it.px), t: at, notional: Math.abs(sz) * U.num(it.px) });
        const b = bookOf(sid); if (!prod) continue;
        if (!b) (liqs[sid] || (liqs[sid] = [])).push([prod.id, at]); else if (unsure.has(sid)) b.liq = (b.liq || []).concat([[prod.id, at]]); else { b.pos[prod.id] = null; b.last[prod.id] = b.at[prod.id] = at; }
        if (b) { books[sid] = b; keep(sid); } }
    });
    // resync positions now and then, in case a fill was missed; stopped with the rest. Orders still being gathered go too:
    // the next read, here or in the tab that listens then, shows them
    let t = null;
    const un = () => { unFill(); unLiq(); clearInterval(t); if (gens.get(sid) === gen || !subs.has(sid)) for (const [k, e] of pending) if (e.sid === sid) { clearTimeout(e.timer); pending.delete(k); } };
    if (A.ws.status === 'connecting') await new Promise((go) => { opening.push(go); setTimeout(go, 3000); });
    let read = true; try { if (gens.get(sid) === gen) await readBook(sid); } catch (_) { read = false; }
    if (gens.get(sid) !== gen || subs.get(sid) !== null) { un(); return; }   // unfollowed (or followed again) meanwhile: not this one
    if (!read) { un(); giveUp(sid); return; }
    subs.set(sid, un);
    t = setInterval(() => { readBook(sid).catch(() => {}); }, 10 * 60000);
    if (failed.delete(sid)) { if (!failed.size) { retryN = 0; clearTimeout(retryT); retryT = null; } U.emit('alerts'); }   // the card stops saying it is retrying
  }

  /** Fills of one order arrive in pieces; gather them for a moment and classify the whole order once. */
  function onFill(sid, prod, f) {
    const key = sid + '|' + prod.id + '|' + f.oid;
    const cur = pending.get(key);
    if (cur) { cur.q += f.q; cur.notional += Math.abs(f.q) * f.px; cur.parts.push({ q: f.q, t: f.t }); clearTimeout(cur.timer); cur.timer = setTimeout(() => flush(key), GATHER_MS); return; }
    pending.set(key, { sid, prod, q: f.q, notional: Math.abs(f.q) * f.px, px: f.px, t: f.t, parts: [{ q: f.q, t: f.t }], timer: setTimeout(() => flush(key), GATHER_MS) });
  }
  function flush(key) {
    const e = pending.get(key); if (!e) return;
    if (unsure.has(e.sid)) { e.timer = setTimeout(() => flush(key), 500); return; }   // its positions are being read: an order can only be told against them
    // an order of that market that began earlier goes first, all of it heard so far: told the other way round, a buy and
    // the sale after it became "opened a SHORT"
    for (const [k, o] of pending) if (o.sid === e.sid && o.prod.id === e.prod.id && o.t < e.t) flush(k);
    pending.delete(key); heartbeat(); if (!subs.has(e.sid)) return;   // (another tab took over while this one slept: it tells it)
    const b = books[e.sid], id = e.prod.id, prev = b.pos[id] || 0, next = plus(prev, e.q), kind = kindOf(prev, next);
    b.pos[id] = next; b.last[id] = Math.max(b.last[id] || 0, ...e.parts.map((p) => p.t)); keep(e.sid);
    emit({ sid: e.sid, kind, ticker: e.prod.displayTicker, pid: id, qty: Math.abs(e.q), px: e.notional / Math.abs(e.q), notional: e.notional, side: sideOf(kind, prev, next), t: e.t, tick: e.prod.tickSize });
  }

  const VERB = { open: 'opened', add: 'added to', reduce: 'reduced', close: 'closed', reverse: 'reversed into', liq: 'was liquidated on' };
  AL.describe = (a) => {
    const who = U.shortAddr(a.address || '', 4);   // the wallet, never its subaccount's name (names are whatever a script typed)
    const size = a.notional ? U.fmtUsd(a.notional, { compact: true, dp: 0 }) : '', gap = a.gap ? ' · seen after a gap' : '';
    if (a.kind === 'liq') return `${who} was liquidated${a.ticker ? ' on ' + a.ticker : ''}${size ? ' · ' + size : ''}${gap}`;
    return `${who} ${VERB[a.kind]} a ${a.side} on ${a.ticker}${size ? ' · ' + size : ''}${a.px ? ' @ ' + U.fmtPrice(a.px, a.tick) : ''}${gap}`;
  };

  function emit(a) {
    const s = AL.state(); const l = s.leaders.find((x) => x.sid === a.sid); if (!l) return;
    a.address = l.address; a.name = l.name; a.id = a.sid.slice(0, 8) + '-' + a.t + '-' + a.kind + (a.pid ? '-' + a.pid : '') + (a.kind === 'liq' && a.ticker ? '-' + a.ticker : '');   // one liquidation event can list several markets: their notifications must not replace each other
    if (!s.events[a.kind]) return;
    if (s.minNotional && a.notional && a.notional < s.minNotional) return;
    a.msg = AL.describe(a);
    s.history.unshift(a); if (s.history.length > 200) s.history.length = 200;
    AL.save();
    const url = U.link(U.accountUrl(l.address, l.sid));
    U.toast(a.msg);
    if (s.browser && AL.pageNotifications() && Notification.permission === 'granted') {
      try { const n = new Notification(a.kind === 'liq' ? 'Leader liquidated' : 'Leader ' + VERB[a.kind].split(' ')[0], { body: a.msg, tag: a.id }); n.onclick = () => { window.focus(); MD.router.go(U.accountUrl(l.address, l.sid)); n.close(); }; }
      catch (_) { s.notifyBroken = true; AL.save(); U.emit('alerts'); }   // a browser that refuses a page's notification: the card then says so
    }
    if (s.ntfy && s.ntfy.topic) AL.push(a, url).then(() => { if (AL.state().ntfy.lastError) { AL.state().ntfy.lastError = null; AL.save(); } }).catch((e) => { AL.state().ntfy.lastError = { t: Date.now(), msg: e.message }; AL.save(); });   // (another tab may have written meanwhile)
  }

  // ---- ntfy: a topic is readable and writable by anyone who knows its name, so the name is the only secret
  /** Why a topic is easy to guess, or null: short, or words with at most a short number at the end ("meridian-alerts-1").
   *  (The separator is required between words: an optional one would let the pattern backtrack exponentially.) */
  AL.topicWarning = (t) => {
    t = String(t || '');
    if (!t) return null;
    if (t.length < 16) return 'a short topic name is easy to guess';
    if (/^[a-z]+(?:[-_.][a-z]+)*[-_.]?[0-9]{0,4}$/i.test(t)) return 'a topic made of words is easy to guess';
    return null;
  };
  /** A fresh topic nobody can guess: 'md-' + 24 characters from 32 that cannot be misread (120 random bits), lower case
   *  so it can be typed into the ntfy app on a phone. */
  AL.newTopic = () => {
    const ABC = 'abcdefghijkmnpqrstuvwxyz23456789';
    for (;;) {
      const t = 'md-' + Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => ABC[b & 31]).join('');
      if (!AL.topicWarning(t)) return t;   // the rare draw with no digit before its tail would read as words
    }
  };
  /** https:// anywhere; plain http:// only to this machine (a local ntfy), where nothing crosses a network in the clear. */
  AL.serverOk = (server) => {
    let u; try { u = new URL(server); } catch (_) { return false; }
    return u.protocol === 'https:' || (u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1'));
  };
  /** The servers this page can push to: ntfy.sh, or a ntfy on this machine. The site's Content-Security-Policy names no
   *  other host (an injected script could otherwise send anything anywhere over https:); a server of one's own works with
   *  the copy agent, which runs outside the browser (AL.serverOk). */
  AL.pageServerOk = (server) => {
    let u; try { u = new URL(server); } catch (_) { return false; }
    return (u.protocol === 'https:' && u.hostname === 'ntfy.sh' && !u.port) || ((u.protocol === 'http:' || u.protocol === 'https:') && (u.hostname === 'localhost' || u.hostname === '127.0.0.1'));
  };
  AL.PAGE_SERVER_MSG = 'the site can push through https://ntfy.sh or a ntfy on this machine (http://localhost) only; a server of your own works with the copy agent, which runs outside the browser';
  /** Publish one alert to ntfy (CORS-enabled; the topic is the only secret). */
  AL.push = async (a, url) => {
    const s = AL.state(); const server = (s.ntfy.server || 'https://ntfy.sh').replace(/\/+$/, '');
    if (!AL.pageServerOk(server)) throw new Error(AL.PAGE_SERVER_MSG);
    const r = await fetch(server + '/' + encodeURIComponent(s.ntfy.topic), { method: 'POST', body: a.msg, headers: { Title: a.kind === 'liq' ? 'Leader liquidated' : 'Leader ' + VERB[a.kind].split(' ')[0], Tags: a.kind === 'liq' ? 'rotating_light' : a.kind === 'open' || a.kind === 'add' ? 'chart_with_upwards_trend' : 'chart_with_downwards_trend', Priority: a.kind === 'liq' ? '4' : '3', Click: url || location.href } });
    if (!r.ok) throw new Error('ntfy ' + r.status);
    return true;
  };
  AL.test = async () => {
    const s = AL.state(); if (!s.ntfy.topic) throw new Error('No topic set');
    const weak = AL.topicWarning(s.ntfy.topic);   // the one message sure to be read on the phone, so the warning rides along
    return AL.push({ kind: 'open', msg: 'MeridianDataHub leader alerts are set up on this device.' + (weak ? ' Careful: ' + weak + '. Anyone who knows the topic can read these alerts and post fake ones; switch to a long random one.' : ''), name: '' }, U.link('#/copytrade'));
  };
  AL.askPermission = async () => { if (!('Notification' in window)) return 'unsupported'; if (Notification.permission === 'granted') return 'granted'; try { return await Notification.requestPermission(); } catch (_) { return Notification.permission; } };
  AL.clearHistory = () => { AL.state().history = []; AL.save(); };
})();
