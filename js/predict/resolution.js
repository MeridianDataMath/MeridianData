/* MeridianDataHub — Predict resolution tracker.
 * A Meridian Predict question mirrors a Polymarket market (same conditionId; a few mirror one of Kalshi's, below), and Polymarket resolves through
 * UMA's optimistic oracle: someone proposes an outcome with a bond, a challenge window runs, a dispute sends it to a
 * second proposal and finally a UMA token vote. Meridian settles the question after Polymarket has resolved it.
 * This module reads (1) the market from Polymarket's public Gamma API and (2) the live oracle request from the
 * UMA CTF adapter + optimistic oracle on Polygon, or of a Protocol V2 market (all new ones since December 2026) from
 * Polymarket's Data API, and turns them into one "where is this in the pipeline" state.
 * These sources allow browser requests from any origin; nothing here needs the Predict API. */
(function () {
  const MD = window.MD; const U = MD.util; const P = MD.predict; const h = U.h;
  const R = (P.res = {});

  R.GAMMA = 'https://gamma-api.polymarket.com/markets/keyset';   // (/markets itself is announced to end: "sunset: 1 May 2026")
  R.RPCS = ['https://polygon-bor-rpc.publicnode.com', 'https://1rpc.io/matic'];
  R.RESOLUTIONS = 'https://data-api.polymarket.com/v2/resolutions';
  R.LIVENESS = 7200;                 // UMA default challenge window (s); many sports, price and weather markets set a shorter customLiveness
  R.TTL_MARKET = 5 * 60000; R.TTL_ORACLE = 60000;
  R.RETRY_MS = 15000;                // the pause before questions whose request failed are asked for again, where the refusal names none
  R.TIMEOUT_MS = 20000;              // a request still unanswered then has failed
  R.POLYGONSCAN = 'https://polygonscan.com/address/';
  const SEL = { getQuestion: '0x58c039cd', optimisticOracle: '0x22302922', getRequest: '0xa9904f9b' };
  const IDENT = '5945535f4f525f4e4f5f51554552590000000000000000000000000000000000'; // bytes32("YES_OR_NO_QUERY")
  const E18 = 10n ** 18n, HALF = 5n * 10n ** 17n, INT_MIN = -(2n ** 255n);
  const lc = (s) => String(s || '').toLowerCase();
  const isAbort = (e) => e && e.name === 'AbortError';
  /** f(signal), given up after R.TIMEOUT_MS: a request that hung left the page at "checking…" for minutes. The caller's
   *  abort still comes through as an AbortError. */
  const within = async (signal, f) => {
    const ctl = new AbortController(), stop = () => ctl.abort(); let timer; if (signal) { if (signal.aborted) stop(); signal.addEventListener('abort', stop, { once: true }); }
    try { return await Promise.race([f(ctl.signal), new Promise((_, no) => { timer = setTimeout(() => { no(new Error('no answer')); stop(); }, R.TIMEOUT_MS); })]); }
    finally { clearTimeout(timer); if (signal) signal.removeEventListener('abort', stop); }
  };
  const jsonArr = (s) => { try { const v = JSON.parse(s); return Array.isArray(v) ? v : null; } catch (e) { return null; } };
  const ts = (s) => { if (!s) return null; const t = Date.parse(typeof s === 'string' ? s.replace(' ', 'T').replace(/\+00$/, 'Z') : s); return Number.isFinite(t) ? t : null; };

  // ---------------------------------------------------------------- dates
  const DAY = 86400000;
  const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  /** Hours US Eastern time is behind UTC at instant t: daylight time from the 2nd Sunday of March to the 1st Sunday of November. */
  const etOffset = (t) => {
    const y = new Date(t).getUTCFullYear(); const sunday = (mo, n) => 1 + ((7 - new Date(Date.UTC(y, mo, 1)).getUTCDay()) % 7) + (n - 1) * 7;
    return t >= Date.UTC(y, 2, sunday(2, 2), 7) && t < Date.UTC(y, 10, sunday(10, 1), 6) ? 4 : 5;
  };
  /** The deadline a question states in its title ("… by September 30?", "… through Oct 5, 2026"): 11:59 PM ET that day,
   *  or null. When the title has no year, the year whose date lies nearest `near` (ms, the listed end): "by December 31?"
   *  listed to end 2027-01-01 04:59Z is Dec 31, 2026 (11:59 PM ET), not 2027. */
  R.titleDeadline = (text, near) => {
    const mm = /\b(?:by|before|through|thru|until)\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b(?:,?\s+(\d{4}))?/i.exec(text || '');
    if (!mm) return null;
    const mo = MONTHS.indexOf(mm[1].toLowerCase()); const d = Number(mm[2]); if (mo < 0 || d < 1 || d > 31) return null;
    const at = (y) => { const t = Date.UTC(y, mo, d, 23, 59); return t + etOffset(t) * 3600000; };
    if (mm[3]) return at(Number(mm[3]));
    const ref = near || U.now(); const y0 = new Date(ref).getUTCFullYear();
    return [y0 - 1, y0, y0 + 1].map(at).reduce((a, b) => (Math.abs(b - ref) < Math.abs(a - ref) ? b : a));
  };

  // ---------------------------------------------------------------- Polymarket (Gamma)
  const markets = new Map();  // conditionId → { at, m | null }
  // Questions Meridian mirrors from Kalshi (since 13 Oct): Kalshi's market as the Predict snapshot read it (row.k), shaped
  // like a Polymarket one (outcomes Yes / No, prices, closed, resolvedAt) so the lost / won checks and the chances read it
  // too; m.kalshi holds the record. A browser on the site cannot ask Kalshi (403 to other sites' pages), hence the snapshot.
  const kalshiMs = new Map();  // conditionId → m
  const kalshiMarket = (k, src, at, start) => {
    const st = String(k.st || '').toLowerCase(), done = st === 'finalized' || st === 'settled' || st === 'determined';
    // a result: 1 YES, 0 NO; a fair price in between (a cancelled event, Kalshi's "scalar") counts as 50/50, as Meridian
    // settled the one seen (a cancelled player prop at $0.42: non-decisive)
    const sv = Number.isFinite(k.sv) ? k.sv : k.r === 'yes' ? 1 : k.r === 'no' ? 0 : null;
    const res = !done || sv == null ? null : sv >= 0.999 ? 1 : sv <= 0.001 ? 0 : 0.5;
    // the chance now: the middle of the YES bid and ask where the book is tight, else the last price
    const mid = Number.isFinite(k.b) && Number.isFinite(k.a) && k.a > 0 && k.a >= k.b && k.a - k.b <= 0.2 ? (k.a + k.b) / 2 : null;
    const yes = res != null ? res : mid != null ? mid : Number.isFinite(k.p) ? k.p : null;
    return { id: null, kalshi: Object.assign({}, k, { at: at || null, start: start || null, st }), url: src || 'https://kalshi.com/markets', question: '', outcomes: ['Yes', 'No'], prices: yes == null ? [] : [yes, 1 - yes],
      closed: done, closedAt: k.c || null, acceptingOrders: st === 'active', endAt: k.o || k.x || null, resolvedAt: k.s || null, sport: false, gameAt: null, uma: '', umaHistory: [], rules: k.ru || '',
      source: null, tokens: [], adapter: null, negRisk: false, liveness: 0, bond: null, ended: done, listedEnd: null };
  };
  /** The listed questions' Kalshi markets from the questions file (rows with k), at its build time; matches: its matches
   *  (a game's start, which Kalshi's record does not give: its occurrence time is the expected end). */
  R.kalshi = (rows, at, matches) => {
    for (const r of rows || []) if (r && r.k && r.id) kalshiMs.set(lc(r.id), kalshiMarket(r.k, r.src, at, r.ev && matches && matches[r.ev] ? matches[r.ev].t : null));
  };
  // Gamma is untyped JSON: every field that is shown or built into a request is read as the text it should be, so an
  // object where a string belongs (outcomes inside the JSON-in-a-string included) cannot reach the page as one
  const txt = (v) => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');
  const compact = (m) => {
    const ev = m.events && m.events[0]; const evSlug = txt(ev && ev.slug);
    const outcomes = (jsonArr(m.outcomes) || ['Yes', 'No']).map(txt);
    const prices = (jsonArr(m.outcomePrices) || []).map(Number);
    // Polymarket's listed end date is sometimes earlier than the deadline in the question itself (a copied date:
    // "Another GTA VI trailer released by September 30?" was listed as ending Sep 1, like the Aug 31 market beside it).
    // The rules go by the question, so an open market keeps running to the stated deadline; listedEnd keeps the listing.
    let endAt = ts(m.endDate), listedEnd = null;
    const dl = m.closed ? null : R.titleDeadline(txt(m.question), endAt);
    if (dl && endAt && dl - endAt > DAY && dl - endAt < 400 * DAY) { listedEnd = endAt; endAt = dl; }
    // a game's slug keeps the date it was first listed for ("mls-sea-rsl-2026-04-12") when the fixture is re-dated
    const slug = txt(m.slug); const sd = /(\d{4})-(\d{2})-(\d{2})/.exec(evSlug || slug);
    const source = String((ev && ev.resolutionSource) || m.resolutionSource || '');
    const version = lc(txt(m.version)) || 'v1';   // v2: Polymarket's Protocol V2, with none of the uma fields below
    return {
      id: lc(m.conditionId), version, slug, question: txt(m.question),
      url: 'https://polymarket.com/event/' + (evSlug || slug) + (evSlug && evSlug !== slug ? '/' + slug : ''),
      endAt, listedEnd, startAt: ts(m.startDate), gameAt: ts(m.gameStartTime), closed: !!m.closed, closedAt: ts(m.closedTime), acceptingOrders: !!m.acceptingOrders,
      // sports only: weather markets carry a gameStartTime too (the day being measured)
      sport: !!(m.sportsMarketType || (ev && ev.gameId)), listedDay: sd ? Date.UTC(+sd[1], +sd[2] - 1, +sd[3], 12) : null, period: ev && ev.period ? String(ev.period) : null,
      // the game is over (Gamma sets it on game events only): the result is known, though the market can keep trading
      // and Meridian keep taking bets until the market resolves
      ended: !!(ev && ev.ended),
      source: /^https?:\/\//i.test(source) ? source : null, tokens: jsonArr(m.clobTokenIds) || [],
      uma: version === 'v1' ? String(m.umaResolutionStatus || '').toLowerCase() : '', umaHistory: (jsonArr(m.umaResolutionStatuses) || []).map(txt), resolvedAt: ts(m.umaEndDate) || (m.closed ? ts(m.closedTime) : null),
      // the neg-risk adapter (0x69c47De9…) keys its request by negRiskRequestID: getQuestion(questionID) there is empty
      adapter: txt(m.resolvedBy) || null, questionId: txt(m.negRisk && m.negRiskRequestID ? m.negRiskRequestID : m.questionID) || null, negRisk: !!m.negRisk,
      outcomes, prices, rules: txt(m.description), liveness: Number(m.customLiveness) || (version === 'v1' ? R.LIVENESS : 0), bond: Number(m.umaBond) || null,
    };
  };
  /** The outcome Polymarket resolved to, from the settled token prices. */
  R.resolvedOutcome = (m) => { if (!m || !m.prices.length) return null; const i = m.prices.findIndex((p) => p >= 0.99); if (i >= 0) return m.outcomes[i] || null; if (m.prices.every((p) => Math.abs(p - 0.5) < 0.01)) return '50/50'; return null; };
  /** The outcome trading highest: { name, p }. */
  R.leader = (m) => { if (!m || !m.prices.length) return null; let i = 0; m.prices.forEach((p, k) => { if (p > m.prices[i]) i = k; }); return Number.isFinite(m.prices[i]) ? { name: m.outcomes[i] || 'outcome ' + (i + 1), p: m.prices[i] } : null; };
  R.DECIDED = 0.95;   // an unresolved market trading this high on one outcome: the result is known, only the proposal is missing
  // 99.95 % reads 99.9 %, never 100 %: the market has not resolved
  const pct = (p) => (p > 0.99 && p < 1 ? (Math.floor(p * 1000 + 1e-6) / 10).toFixed(1) + '%' : p < 0.01 && p > 0 ? (Math.ceil(p * 1000 - 1e-6) / 10).toFixed(1) + '%' : U.fmtPct(p * 100, { dp: 0 }));
  // the stretch after the scheduled start that the played check measured (R.history asks for at most 3 days)
  const hvWin = (hv, game) => (!hv || !hv.to || !Number.isFinite(hv.to) ? 'hours' : hv.to - game >= 3 * DAY - 60000 ? '3 days' : U.fmtCountdown(hv.to - game));
  /** "Tohoku Rakuten Golden Eagles 27% · Fukuoka SoftBank Hawks 73%" */
  R.oddsText = (m) => {
    if (!m || !m.prices.length) return '';
    const ps = m.prices, sum = ps.reduce((a, p) => a + p, 0);
    let whole = null;
    if (Number.isFinite(sum) && Math.abs(sum - 1) < 0.005 && ps.every((p) => p >= 0.01 && p <= 0.99)) {
      const raw = ps.map((p) => p * 100), base = raw.map((x) => Math.floor(x)); let left = 100 - base.reduce((a, b) => a + b, 0);
      raw.map((x, i) => [x - base[i], i]).sort((a, b) => b[0] - a[0]).forEach(([, i]) => { if (left > 0) { base[i]++; left--; } });
      whole = base;
    }
    return m.outcomes.map((o, i) => o + ' ' + (whole ? whole[i] + '%' : Number.isFinite(ps[i]) ? pct(ps[i]) : '—')).join(' · ');
  };
  /** What Polymarket's game feed says in the event's `period`: 'postponed', 'cancelled' or null (NS, a live period, or
   *  nothing: the feeds of some leagues, NPB and CPBL among them, stay on NS whatever happens). */
  // seen: "POST" (La Liga Levante–Athletic, re-dated), "CAN" (WTA Monterrey Bartunkova–Potapova, never played: 50-50)
  R.feedStatus = (period) => { const p = String(period || '').toLowerCase(); return /^(post|ppd)/.test(p) ? 'postponed' : /^(can|abd|aband)/.test(p) ? 'cancelled' : null; };

  // ---------------------------------------------------------------- odds around a game (Polymarket's Data API)
  // A game that is played moves its odds: the winner trades at 99 % within hours of the final whistle (NPB Rakuten–
  // SoftBank on Sep 20: 38 % at the start, 99.95 % three hours later), and even a tie or an abandoned game leaves the
  // pre-game level. Odds that stay where they were long after the scheduled start mean the game was most likely not played.
  R.PRICES = 'https://data-api.polymarket.com/v2/prices-history';   // (the CLOB's own /prices-history is gone since 11 December 2026: HTTP 410)
  R.NO_RESULT_HOURS = 12;   // this long after the scheduled start with no result, a game is checked for a postponement
  R.IN_PLAY_HOURS = 4;      // where a league's feed never moves (NPB, CPBL: "NS" throughout), a game this soon after its start counts as in play
  R.MOVE = 0.1;             // |median odds after the start − median before| at which the game counts as played (a tie
                            // from 38 % moves 12 points; the rained-out NPB game's median moved half a point)
  R.SWING = 0.25;           // or this wide a swing in the first six hours: in-game trading
  const hist = new Map();   // conditionId → { at, h }
  const median = (a) => { const s = a.slice().sort((x, y) => x - y); const n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : null; };
  /** points [{ t (s), p }] of the first outcome around a game starting at gameAt (ms), up to `end` (ms, the end of the
   *  window asked for) → { pre, post, swing, moved, n, to } or null when there is too little trading to tell. */
  R.playedCheck = (pts, gameAt, end = Infinity) => {
    const pre = [], post = [], early = [];
    for (const x of pts || []) {
      const t = Number(x.t) * 1000, p = Number(x.p); if (!Number.isFinite(t) || !Number.isFinite(p)) continue;
      if (t > end) continue;   // the CLOB's history appended its latest price even when the window's end was long past
      if (t <= gameAt) pre.push(p); else { if (t <= gameAt + 6 * 3600000) early.push(p); if (t >= gameAt + 2 * 3600000) post.push(p); }
    }
    if (!pre.length || post.length < 3) return null;
    const a = median(pre.slice(-12)), b = median(post);
    const decided = (p) => p >= 0.97 || p <= 0.03;
    const swing = early.length ? Math.max(...early) - Math.min(...early) : 0;
    const moved = Math.abs(b - a) >= R.MOVE || swing >= R.SWING || (!decided(a) && post.filter(decided).length >= 2);
    return { pre: a, post: b, swing, moved, n: post.length, to: end };
  };
  R.history = async function (list, { signal, now = U.now() } = {}) {
    const todo = list.filter((m) => m.tokens[0] && m.gameAt && !(hist.get(m.id) && U.since(hist.get(m.id).at) < R.TTL_MARKET));
    await Promise.all(todo.map(async (m) => {
      const from = Math.floor((m.gameAt - 12 * 3600000) / 1000), to = Math.floor(Math.min(now, m.gameAt + 3 * DAY) / 1000);
      try {
        const j = await within(signal, async (signal) => { const r = await fetch(R.PRICES + '?token_id=' + encodeURIComponent(m.tokens[0]) + '&start=' + from + '&end=' + to + '&bucket_seconds=3600', { signal }); if (!r.ok) throw new Error('prices ' + r.status); return r.json(); });
        // (a settled market's series ends with its payout, marked by a resolution of 0: no price)
        const pts = ((j && j.data) || []).filter((x) => x.resolution_seconds !== 0).map((x) => ({ t: x.timestamp, p: x.price }));
        hist.set(m.id, { at: Date.now(), h: R.playedCheck(pts, m.gameAt, to * 1000) });
      } catch (e) { if (isAbort(e)) throw e; }
    }));
  };

  /** Polymarket's record of each question, 40 a request. A request that fails leaves its questions unread (R.get: loaded
   *  false), which is not "no record", and the others are asked all the same; only a refusal for asking too often, or no
   *  answer at all, ends the round, and after that refusal nobody asks until its pause is over. Returns { failed: the ids
   *  without any state, wait: the pause before asking for them again (ms; the refusal's Retry-After where it can be read,
   *  else R.RETRY_MS) }. */
  let resume = 0;   // (until when nothing is asked, on this device)
  R.markets = async function (ids, { signal } = {}) {
    const failed = []; let wait = 0;
    const now = Date.now(); const want = Array.from(new Set(ids.map(lc))).filter((id) => { const c = markets.get(id); return !c || now - c.at > R.TTL_MARKET; });
    if (now < resume) return { failed: want.filter((id) => !markets.has(id)), wait: resume - now };
    const fetchChunk = (chunk, closed) => within(signal, async (signal) => {
      const r = await fetch(R.GAMMA + '?limit=' + chunk.length + (closed ? '&closed=true' : '') + '&' + chunk.map((id) => 'condition_ids=' + id).join('&'), { signal });
      if (!r.ok) { const s = Number(r.headers && r.headers.get && r.headers.get('retry-after')); throw Object.assign(new Error('Gamma ' + r.status), { status: r.status, wait: s > 0 ? Math.min(s, 300) * 1000 : 0 }); }
      const arr = ((await r.json()) || {}).markets; const seen = new Set(); if (!Array.isArray(arr)) throw new Error('Gamma: bad response');   // (not "no record")
      for (const m of arr) { const c = compact(m); markets.set(c.id, { at: now, m: c }); seen.add(c.id); }
      return chunk.filter((id) => !seen.has(id));
    });
    for (let i = 0; i < want.length; i += 40) {
      const chunk = want.slice(i, i + 40);
      try {
        const missing = await fetchChunk(chunk, false);            // Gamma leaves closed (resolved) markets out unless asked
        const gone = missing.length ? await fetchChunk(missing, true) : [];
        for (const id of gone) markets.set(id, { at: now, m: null });
      } catch (e) {   // keep whatever we had; the page renders Meridian-only info
        if (isAbort(e)) throw e;
        const over = !e.status || e.status === 429; wait = Math.max(wait, e.wait || R.RETRY_MS); failed.push(...(over ? want.slice(i) : chunk));
        if (e.status === 429) resume = Date.now() + wait;
        if (over) break;
      }
    }
    return { failed: failed.filter((id) => !markets.has(id)), wait };
  };

  // ---------------------------------------------------------------- UMA oracle on Polygon
  const oracles = new Map();  // conditionId → { at, o | null }
  const ooOf = new Map();     // adapter → optimistic oracle address
  const word = (hex, i) => hex.slice(i * 64, (i + 1) * 64);
  const uint = (hex, i) => BigInt('0x' + (word(hex, i) || '0'));
  const int = (hex, i) => { const v = uint(hex, i); return v >= 2n ** 255n ? v - 2n ** 256n : v; };
  const addr = (hex, i) => { const w = word(hex, i); return w ? '0x' + w.slice(24) : null; };
  const isZero = (a) => !a || /^0x0+$/.test(a);
  const pad = (hex) => hex.padStart(64, '0');
  async function rpc(calls, signal) {
    let last;
    for (const url of R.RPCS) {
      try {
        const arr = await within(signal, async (signal) => { const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(calls), signal }); if (!r.ok) throw new Error('RPC ' + r.status); return r.json(); });
        if (!Array.isArray(arr)) throw new Error('RPC: bad response');
        const byId = new Map(arr.map((x) => [x.id, x])); return calls.map((c) => byId.get(c.id) || {});
      } catch (e) { if (isAbort(e)) throw e; last = e; }
    }
    throw last || new Error('RPC unavailable');
  }
  const call = (id, to, data) => ({ jsonrpc: '2.0', id, method: 'eth_call', params: [{ to, data }, 'latest'] });
  /** UmaCtfAdapter.getQuestion → { requestTs, reward, bond, liveness, resolved, paused, reset, ancillary } or null when the adapter has no such record. */
  function parseQuestion(res) {
    if (!res || !res.result || res.result.length < 2 + 64 * 3) return null;
    const hex = res.result.slice(2); const base = Number(uint(hex, 0)) / 32;
    let heads = null; for (let k = 8; k <= 14; k++) if (uint(hex, base + k) === BigInt((k + 1) * 32)) { heads = k + 1; break; }
    if (!heads) return null;
    const w = (k) => uint(hex, base + k);
    const q = heads === 12
      ? { requestTs: Number(w(0)), reward: w(1), bond: w(2), liveness: Number(w(3)), resolved: w(5) === 1n, paused: w(6) === 1n, reset: w(7) === 1n, refund: w(8) === 1n }
      : { requestTs: Number(w(0)), reward: w(1), bond: w(2), liveness: 0, resolved: w(4) === 1n, paused: w(5) === 1n, reset: w(6) === 1n, refund: w(7) === 1n };
    if (!q.requestTs) return null;
    const off = base + Number(w(heads - 1)) / 32; const len = Number(uint(hex, off));
    q.ancHex = hex.slice((off + 1) * 64, (off + 1) * 64 + len * 2);
    try { q.ancillary = new TextDecoder().decode(Uint8Array.from(q.ancHex.match(/../g) || [], (b) => parseInt(b, 16))); } catch (e) { q.ancillary = ''; }
    const mm = /p1 corresponds to (.+?), p2 to (.+?), p3 to (.+?)(?:\.|,|$)/i.exec(q.ancillary || '');
    q.names = mm ? [mm[1].trim(), mm[2].trim(), mm[3].trim()] : null;
    return q;
  }
  /** OptimisticOracleV2.getRequest → proposer / disputer / proposed price / challenge-window end. */
  function parseRequest(res) {
    if (!res || !res.result || res.result.length < 2 + 64 * 16) return null;
    const hex = res.result.slice(2);
    return { proposer: addr(hex, 0), disputer: addr(hex, 1), settled: uint(hex, 3) === 1n, bond: uint(hex, 9), liveness: Number(uint(hex, 10)), proposedPrice: int(hex, 11), resolvedPrice: int(hex, 12), expiration: Number(uint(hex, 13)) * 1000 || null };
  }
  const priceName = (p, q, m) => {
    if (p == null) return null;
    const names = q.names || (m && m.outcomes.length === 2 && (m.version === 'v2' || /^yes$/i.test(m.outcomes[0])) ? [m.outcomes[1], m.outcomes[0], 'unknown/50-50'] : null);
    if (p === 0n) return names ? names[0] : 'p1'; if (p === E18) return names ? names[1] : 'p2'; if (p === HALF) return '50/50'; if (p === INT_MIN) return 'too early to resolve';
    return p > 0n && p < E18 ? 'a fair price ($' + (Number(p) / 1e18).toFixed(2) + ')' : String(p);   // (Polymarket's "last fair market price", for an event without a result)
  };

  R.oracle = async function (list, { signal } = {}) {
    const now = Date.now();
    const todo = list.filter((x) => x.adapter && x.questionId && !(oracles.get(x.id) && now - oracles.get(x.id).at < R.TTL_ORACLE));
    if (!todo.length) return;
    const adapters = Array.from(new Set(todo.map((x) => x.adapter))).filter((a) => !ooOf.has(a));
    let calls = []; let n = 1;
    for (const x of todo) calls.push(Object.assign(call(n++, x.adapter, SEL.getQuestion + x.questionId.slice(2)), { x }));
    for (const a of adapters) calls.push(Object.assign(call(n++, a, SEL.optimisticOracle), { adapter: a }));
    let res; try { res = await rpc(calls.map(({ x, adapter, ...c }) => c), signal); } catch (e) { if (isAbort(e)) throw e; return; }
    const second = []; n = 1;
    calls.forEach((c, i) => {
      if (c.adapter) { const a = addr((res[i].result || '').slice(2), 0); if (a && !isZero(a)) ooOf.set(c.adapter, a); return; }
      const q = parseQuestion(res[i]);
      if (!q) { oracles.set(c.x.id, { at: now, o: null }); return; }
      const o = Object.assign({ id: c.x.id, adapter: c.x.adapter }, q); oracles.set(c.x.id, { at: now, o }); second.push(o);
    });
    const reqs = second.filter((o) => ooOf.get(o.adapter)).map((o) => {
      const anc = o.ancHex; const data = SEL.getRequest + pad(o.adapter.slice(2).toLowerCase()) + IDENT + pad(o.requestTs.toString(16)) + pad('80') + pad((anc.length / 2).toString(16)) + anc + '0'.repeat((64 - (anc.length % 64)) % 64);
      return Object.assign(call(n++, ooOf.get(o.adapter), data), { o });
    });
    if (!reqs.length) return;
    let res2; try { res2 = await rpc(reqs.map(({ o, ...c }) => c), signal); } catch (e) { if (isAbort(e)) throw e; return; }
    reqs.forEach((c, i) => { const r = parseRequest(res2[i]); if (r) Object.assign(c.o, r, { liveness: r.liveness || c.o.liveness || R.LIVENESS }); });
  };

  // ---------------------------------------------------------------- Protocol V2 (Polymarket's Data API)
  /** The Data API's record of a V2 market in the oracle's own words above; null where it says nothing about a proposal: a
   *  market UMA does not resolve ("Up or Down": Chainlink's prices do), or a state this code does not know. Every dispute
   *  starts a new cycle, and the record tells the current one: from the second on, the first proposal was disputed. */
  const requestV2 = (x) => {
    const u = x.uma || {}, p = u.proposal || {}, d = u.dispute || {}, big = (s) => { try { return BigInt(s); } catch (e) { return null; } };
    const o = { requestTs: ts(u.requested_at) / 1000, reset: u.cycle > 1 }, pays = Array.isArray(x.payouts) ? big(x.payouts[0]) : null;
    if (x.status === 'resolved' || u.state === 'settled') return Object.assign(o, { settled: true, resolvedPrice: pays == null ? big(u.settled_price) : pays * 10n ** 12n, resolvedAt: ts(x.resolved_at) });
    if (x.status === 'arbitration') return Object.assign(o, { arbitration: true });
    if (u.state === 'requested') return o;
    const from = ts(p.proposed_at), to = ts(p.expires_at); if (!/^(proposed|disputed)$/.test(u.state) || !from || !to || (u.state === 'disputed' && !txt(d.disputer))) return null;
    return Object.assign(o, { proposer: txt(p.proposer), proposedPrice: big(p.price), expiration: to, liveness: (to - from) / 1000, review: !!x.extended_review, disputer: u.state === 'disputed' ? txt(d.disputer) : null });
  };
  R.resolutions = async function (list, { signal } = {}) {
    const now = Date.now(), todo = list.filter((m) => !(oracles.get(m.id) && now - oracles.get(m.id).at < R.TTL_ORACLE));
    for (let i = 0; i < todo.length; i += 20) {
      const chunk = todo.slice(i, i + 20); let rows;
      try { rows = (await within(signal, async (signal) => { const r = await fetch(R.RESOLUTIONS + '?condition=' + chunk.map((m) => m.id).join(','), { signal }); if (!r.ok) throw new Error('resolutions ' + r.status); return r.json(); })).data; if (!Array.isArray(rows)) throw new Error('resolutions: bad response'); } catch (e) { if (isAbort(e)) throw e; return; }   // (what was read before stays, and the page's next round asks again)
      const by = new Map(rows.filter(Boolean).map((x) => [lc(x.condition_id), x]));
      for (const m of chunk) oracles.set(m.id, { at: now, o: by.has(m.id) ? requestV2(by.get(m.id)) : null });
    }
  };

  // ---------------------------------------------------------------- loading + lookup
  /** Fetch Polymarket records for these Meridian condition ids and, for the ones past their end or in resolution, the oracle request.
   *  Resolves with what R.markets could not read ({ failed, wait }). */
  R.load = async function (ids, { signal, deep = true, now = U.now() } = {}) {
    const read = await R.markets(ids, { signal });
    if (!deep) return read;
    // (Gamma says when an older market has a proposal before its end; of a V2 one that trades as good as decided it is asked)
    const need = ids.map(lc).map((id) => (markets.get(id) || {}).m).filter((m) => m && !m.closed && (m.uma || !m.acceptingOrders || (m.endAt && m.endAt < now) || (m.gameAt && m.gameAt < now) || (m.version === 'v2' && (R.leader(m) || {}).p >= R.DECIDED)));
    if (need.length) await Promise.all([R.oracle(need.filter((m) => m.version === 'v1'), { signal }), R.resolutions(need.filter((m) => m.version === 'v2'), { signal })]);
    // games long past their start with no result and no proposal: were they played at all?
    const late = need.filter((m) => m.sport && m.gameAt && now - m.gameAt >= R.NO_RESULT_HOURS * 3600000 && !m.uma && !(R.leader(m) && R.leader(m).p >= R.DECIDED) && !R.feedStatus(m.period));
    if (late.length) await R.history(late, { signal, now });
    return read;
  };
  R.get = (id) => { const m = markets.get(lc(id)); const km = kalshiMs.get(lc(id)); const o = oracles.get(lc(id)); const hv = hist.get(lc(id)); return { m: m && m.m ? m.m : km || (m ? m.m : undefined), o: o ? o.o : undefined, hv: hv ? hv.h : undefined, loaded: !!m || !!km, at: m ? m.at : null }; };   // (at: when Polymarket's record was read, by this device's clock)
  /** Which side of a Meridian question the source market resolved to: true = YES (Polymarket's first outcome, the one
   *  Meridian's YES mirrors), false = NO, 'void' = 50/50, null = not resolved or unknown. */
  R.relayFee = null;   // POL, the Polygon reader's quote in the snapshot (predict.json relayFee), set by the page
  R.STUCK_DAYS = 7;   // resolved on the source market this long ago and still unsettled on Meridian = settlement backlog
  R.resolvedYes = (m) => { if (!m || !m.prices || !m.prices.length) return null; const i = m.prices.findIndex((p) => p >= 0.99); if (i === 0) return true; if (i === 1) return false; if (m.prices.every((p) => Math.abs(p - 0.5) < 0.01)) return 'void'; return null; };
  // Meridian's escrow has no refund outcome: a leg that resolves 50/50 (non-decisive) settles the prediction as
  // COUNTERPARTY_WINS, exactly like a leg resolved against the bettor (seen on every such prediction, single legs included).
  /** A pick the source market has already resolved against the bettor, 50/50 included (the question not yet settled on
   *  Meridian): the stake is gone, only the settlement is pending. */
  R.pickLost = (pick, id) => { if (!id || pick.settled) return false; const { m } = R.get(id); if (!m || !(m.closed || m.uma === 'resolved')) return false; const y = R.resolvedYes(m); return y === 'void' ? true : y === true || y === false ? y !== !!pick.yes : false; };
  /** State of one open prediction from its legs [[conditionId, yes], ...] and the source markets loaded so far:
   *  lost = a leg resolved against the bettor or 50/50 (the combo is gone whatever the other legs do); won = every leg
   *  resolved in the bettor's favour (a payout is owed, only the settlement is pending, resolvedAt = the last leg's
   *  resolution); otherwise pending (a leg still open, or not loaded). */
  R.predictionState = (legs) => {
    let won = true, at = 0, unknown = false;
    for (const [id, yes] of legs) {
      const { m } = R.get(id);
      if (!m || !(m.closed || m.uma === 'resolved')) { won = false; if (!m) unknown = true; continue; }
      const y = R.resolvedYes(m);
      if (y === true || y === false) { if (y !== !!yes) return { code: 'lost' }; at = Math.max(at, m.resolvedAt || m.closedAt || 0); }
      else if (y === 'void') return { code: 'lost', void: true };
      else won = false;   // unclear outcome: no payout claim yet
    }
    return won && legs.length ? { code: 'won', at } : { code: 'pending', unknown };
  };
  /** Every leg id of a question's open predictions (q.op from the snapshot), for one R.load. */
  R.legIds = (q) => Array.from(new Set((q.op || []).flatMap((p) => p.k.map((k) => k[0])).filter(Boolean)));
  /** P.questionDead with what the source markets say so far of the legs of its open predictions */
  R.questionDead = (q) => P.questionDead(q, (p) => R.predictionState(p.k).code === 'lost');
  /** Open predictions on a question that are fully won, i.e. payouts owed; those won STUCK_DAYS or more ago are the
   *  settlement backlog. One cashed out to the makers is no one's payout whatever its legs did (a win paid through the
   *  sale, a loss escaped by it): counted apart (cashed: cashedWon of them won, cashedLost lost), never as owed. lost:
   *  lost ones that were not cashed out.
   *  Returns { won, stake, stuck, stuckStake, oldestD, cashed, cashedWon, cashedLost, lost } */
  R.owed = (q, now = U.now()) => {
    const out = { won: 0, stake: 0, stuck: 0, stuckStake: 0, oldestD: 0, cashed: 0, cashedWon: 0, cashedLost: 0, lost: 0 };
    for (const p of q.op || []) {
      const st = R.predictionState(p.k);
      if (P.cashedOut(p)) { out.cashed++; if (st.code === 'won') out.cashedWon++; else if (st.code === 'lost') out.cashedLost++; continue; }
      if (st.code === 'lost') { out.lost++; continue; }
      if (st.code !== 'won') continue;
      out.won++; out.stake += p.s || 0; const d = st.at ? Math.floor((now - st.at) / 86400000) : 0; if (d >= R.STUCK_DAYS) { out.stuck++; out.stuckStake += p.s || 0; if (d > out.oldestD) out.oldestD = d; }
    }
    return out;
  };

  /** What a sports market's own rules (Polymarket's description, m.rules) say about a postponed game: {open: true} it stays
   *  open until the make-up game has been played (686 of the 863 sports markets bet on, 2026-10-20); {by, days} a make-up
   *  game must start by then (68 soccer markets: 14 days), else it resolves 50-50; null when the rules say neither (99). */
  R.postponeRule = (m) => {
    const t = String((m && m.rules) || '').replace(/\s+/g, ' ');
    const d = t.match(/must be rescheduled to a start time on or before ([^(]+?)\s*\((\d+) calendar days/i);
    if (d) return { by: d[1].trim(), days: Number(d[2]) };
    return /postpone[^.]*remain open until/i.test(t) ? { open: true } : null;
  };
  /** What they say about a game started but not finished: {score: 'uefa.com'} it resolves on the official final score
   *  published there (most soccer markets), {split: true} 50-50, {draw: true} a draw; null when they say none of these. */
  R.unfinishedRule = (m) => {
    const t = String((m && m.rules) || '').replace(/\s+/g, ' ');
    const sc = t.match(/started but not completed[^.]*official final score(?: published on ([a-z0-9.-]+\.[a-z]+))?/i);
    if (sc) return { score: sc[1] || null };
    if (/(abandon|not completed)[^.]*50.50/i.test(t)) return { split: true };
    if (/(abandon|not completed)[^.]*resolve to draw/i.test(t)) return { draw: true };
    return null;
  };
  const LOSS = 'which Meridian settles as a loss for the bettor';
  /** The postponement line for a market, from its rules (R.postponeRule). */
  const postponedText = (m) => { const r = R.postponeRule(m);
    return r && r.by ? 'its rules give a make-up game until ' + r.by + ' (' + r.days + ' days), else it resolves 50-50, ' + LOSS
      : r && r.open ? 'the market stays open until the make-up game has been played; if it is cancelled instead, it resolves 50-50, ' + LOSS
        : 'the market\'s rules (ⓘ) say how long it waits for a make-up game'; };
  /** The line for a game the feed marks cancelled: 50-50 where the rules say so (a cancelled game without a make-up game,
   *  or one not played by the reschedule deadline: 539 of the 863 sports markets bet on, 2026-10-20). */
  const cancelledText = (m) => (R.postponeRule(m) ? 'without a make-up game it resolves 50-50, ' + LOSS : 'its rules (ⓘ) say how a cancelled game resolves (most sports markets: 50-50, ' + LOSS + ')');
  /** The unfinished-game line (R.unfinishedRule). */
  const unfinishedText = (m) => { const r = R.unfinishedRule(m);
    return r && r.score !== undefined ? 'a game started but not finished resolves on the official final score' + (r.score ? ' (' + r.score + ')' : '')
      : r && r.split ? 'an abandoned or unfinished game resolves 50-50, ' + LOSS : r && r.draw ? 'an abandoned or unfinished game resolves as a draw'
        : 'its rules (ⓘ) say how an unfinished game resolves'; };

  // ---------------------------------------------------------------- state machine
  /**
   * q: Meridian view { end (ms), settled, yes, nd }.  Returns
   * { code, chip:[text, cls], main, sub, at (ms the main line refers to), outcome, o, m }
   * codes: settled · resolved · paused · vote · disputed · proposed · settling · awaiting · postponed · noresult · trading · unknown
   */
  /** A Kalshi question's state (R.state's codes, for the Ended tab's order): Kalshi determines and settles its markets
   *  itself, then Meridian settles the question. As of the snapshot that read it. */
  const kalshiState = (q, m, now, cd) => {
    const k = m.kalshi, asOf = k.at ? 'Kalshi as of ' + U.fmtAgo(k.at) : 'Kalshi';
    const H = 3600000, start = k.start, end = k.o || k.x || null;
    if (m.closed) {
      const y = R.resolvedYes(m);
      const out = y === true ? 'YES' : y === false ? 'NO' : y === 'void' ? (Number.isFinite(k.sv) && Math.abs(k.sv - 0.5) > 0.001 ? 'a fair price ($' + k.sv.toFixed(2) + ')' : '50/50') : null;
      const owed = q.op ? R.owed(q, now) : null;
      const stuckD = m.resolvedAt ? Math.floor((now - m.resolvedAt) / 86400000) : 0;
      const stuck = owed ? owed.stuck > 0 : stuckD >= R.STUCK_DAYS;
      return { code: 'resolved', stuck, stuckD, owed, chip: stuck ? ['resolved · stuck', 'amber'] : ['resolved · settling', 'blue'], main: (out ? 'Resolved ' + out : 'Determined') + ' on Kalshi' + (m.resolvedAt ? ' ' + cd(m.resolvedAt) : ''),
        sub: (owed && owed.won ? owed.won + ' won prediction' + (owed.won > 1 ? 's' : '') + ' awaiting settlement on Meridian' : 'not settled on Meridian yet') + (y === 'void' ? ' · on Meridian 50/50 settles as a loss for the bettor' : '') + ' · ' + asOf, at: m.resolvedAt, outcome: out, m };
    }
    if (k.st === 'closed') return { code: 'awaiting', chip: ['closed', 'amber'], main: 'Trading closed on Kalshi' + (m.closedAt ? ' ' + cd(m.closedAt) : ''), sub: 'Kalshi determines the result next · ' + asOf, at: m.closedAt, m };
    if (k.st === 'disputed' || k.st === 'amended') return { code: 'disputed', chip: ['under review', 'red'], main: 'Result under review on Kalshi', sub: asOf, m };
    if (k.st === 'inactive' || k.st === 'paused') return { code: 'paused', chip: ['paused', 'amber'], main: 'Trading paused on Kalshi', sub: asOf, m };
    if (start && start > now) return { code: 'trading', chip: ['open', 'accent'], main: 'Starts ' + U.fmtDateTime(start) + ' (' + cd(start) + ')', sub: 'resolves on Kalshi, then on Meridian · ' + asOf, at: start, m };
    if (start && (!end || now < end + 3 * H)) return { code: 'inplay', chip: ['in play', 'accent'], main: 'Started ' + cd(start) + ' · trading on Kalshi', sub: (end ? 'expected to end ' + cd(end) + ' · ' : '') + 'Kalshi settles once the result is in · ' + asOf, at: start, m };
    if (end && now >= end + 3 * H) return { code: 'awaiting', chip: ['awaiting result', 'amber'], main: 'Expected to end ' + cd(end) + ' · still trading on Kalshi', sub: 'Kalshi settles once the result is official · ' + asOf, at: end, m };
    return { code: 'trading', chip: ['open', 'accent'], main: 'Trading on Kalshi' + (end ? ' · expected to end ' + U.fmtDateTime(end) + ' (' + cd(end) + ')' : ''), sub: 'resolves on Kalshi, then on Meridian · ' + asOf, at: end, m };
  };
  R.state = function (q, id, now = U.now()) {
    const { m, o, hv } = R.get(id);
    const cd = (t) => (t > now ? 'in ' + U.fmtCountdown(t - now) : U.fmtAgo(t));
    const live = (s) => (s === 1 ? '1 s' : s < 3600 ? Math.round(s / 60) + ' min' : (s / 3600).toFixed(s % 3600 ? 1 : 0) + ' h');
    if (q.settled) return { code: 'settled', chip: q.nd ? ['50/50', 'amber'] : q.yes ? ['YES', 'green'] : ['NO', 'red'], main: 'Settled on Meridian', sub: m && m.resolvedAt ? (m.kalshi ? 'Kalshi settled ' : 'Polymarket resolved ') + U.fmtDateTime(m.resolvedAt) : null, m, o };
    if (m && m.kalshi) return kalshiState(q, m, now, cd);
    const past = !!q.end && q.end <= now;
    if (!m) return { code: 'unknown', chip: past ? ['ended', ''] : ['open', 'accent'], main: q.end ? (q.end > now ? 'Ends ' + cd(q.end) : 'Ended ' + cd(q.end)) : 'No end time', sub: m === null ? (/kalshi\.com/i.test(String(q.src || '')) ? 'a Kalshi market: the site reads Kalshi through the Predict snapshot, for the questions with Meridian bets (Kalshi does not answer browser requests from other sites)' : 'no Polymarket record for this question') : past ? 'what Polymarket says of it is not read yet' : null, m, o };
    // Meridian's listed end time often comes well before the market itself ends; that is what people mistake for
    // "resolution". It is a listed end, not a betting cutoff: Meridian has taken bets after it
    const meridianEnd = q.end && m.endAt && m.endAt - q.end > 3600000 ? 'Meridian end time ' + (q.end > now ? U.fmtDateTime(q.end) : U.fmtDate(q.end)) : null;
    const liveness = (o && o.liveness) || m.liveness;
    // the bond is set per market (Gamma umaBond, $250 or $500 on nearly every question); unknown, no amount is stated
    const bond = o && o.bond ? Number(o.bond) / 1e6 : m.bond;
    if (m.closed || m.uma === 'resolved' || (o && o.settled)) {
      const out = R.resolvedOutcome(m) || (o && o.settled ? priceName(o.resolvedPrice, o, m) : null); const at = m.resolvedAt || m.closedAt || (o && o.resolvedAt) || null;
      // settlement normally follows within a day or two; beyond a week the question is stuck on Meridian's side
      const stuckD = at ? Math.floor((now - at) / 86400000) : 0;
      const owed = q.op ? R.owed(q, now) : null;
      const stuck = owed ? owed.stuck > 0 : stuckD >= R.STUCK_DAYS;
      // Meridian learns an outcome only when a relay transaction on Polygon sends it over LayerZero; its settlement bot
      // sends them for listed questions, not for unlisted ones (isPublic false), which stay unsettled unless someone sends
      // the relay by hand
      const why = stuck && q.pub === false ? ' · unlisted question: Meridian\'s settlement bot does not relay these from Polygon' : '';
      // one age per row: the chip carries none, the main line dates the question's own resolution, and the payout age
      // (a combo is fully won only at its last leg) is labelled in the sub-line
      // a prediction its bettor sold to the makers is nobody's payout, whatever its picks did (a win paid through the sale,
      // a loss escaped by it): a question with only those, and lost ones, waits for no one. Nor does one whose open bets
      // all lost: nothing is owed, only the makers' side of Meridian's settlement is pending
      const paidOut = !!owed && !owed.won && owed.cashed > 0;
      const noneOwed = !!owed && !owed.won && !owed.cashed && owed.lost > 0;
      const nb = (n, w) => n + ' ' + w + (n > 1 ? 's' : '');
      const cashed = !owed || !owed.cashed ? '' : !paidOut ? ' · ' + owed.cashed + ' more cashed out to a market maker'
        : owed.cashedWon === owed.cashed ? nb(owed.cashed, 'winning bet') + ' cashed out: sold to a market maker before Meridian settled, so nobody is waiting for the payout'
          : owed.cashedLost === owed.cashed ? nb(owed.cashed, 'bet') + ' cashed out before ' + (owed.cashed > 1 ? 'their' : 'its') + ' picks lost: sold to a market maker, so nobody is waiting for a payout'
            : nb(owed.cashed, 'bet') + ' cashed out (' + [owed.cashedWon ? owed.cashedWon + ' won' : null, owed.cashedLost ? owed.cashedLost + ' lost after the sale' : null, owed.cashed - owed.cashedWon - owed.cashedLost ? (owed.cashed - owed.cashedWon - owed.cashedLost) + ' still open on other legs' : null].filter(Boolean).join(', ') + '): sold to a market maker, so nobody is waiting for a payout';
      const lostToo = paidOut && owed.lost ? ' · ' + nb(owed.lost, 'other bet') + ' lost' : '';
      // nothing owed and unlisted: Meridian may never settle it (said once; a stuck one says it in `why`)
      const unlistedNote = (paidOut || noneOwed) && q.pub === false ? ' · unlisted on Meridian: its settlement bot does not relay these, so it may stay unsettled' : '';
      return { code: 'resolved', stuck, paidOut, noneOwed, unlisted: q.pub === false, stuckD, owed, chip: stuck ? ['resolved · stuck', 'amber'] : paidOut ? ['resolved · cashed out', 'green'] : noneOwed ? ['resolved · nothing owed', ''] : ['resolved · settling', 'blue'], main: 'Resolved' + (out ? ' ' + out : '') + (at ? ' ' + cd(at) : ''),
        sub: (stuck ? (owed ? owed.won + ' won prediction' + (owed.won > 1 ? 's' : '') + ' (' + U.fmtUsd(owed.stake) + ') waiting for settlement' + (owed.stuck ? ' · the oldest has been fully won on Polymarket for ' + owed.oldestD + ' days' : '') : 'on Polymarket ' + stuckD + ' days ago · still not settled on Meridian')
          : owed && owed.won ? owed.won + ' won prediction' + (owed.won > 1 ? 's' : '') + ' awaiting settlement on Meridian' : paidOut ? ''
            : noneOwed ? nb(owed.lost, 'bet') + ' on it lost on Polymarket: nothing is owed, only Meridian\'s settlement is pending' : 'on Polymarket · not settled on Meridian yet') + cashed + lostToo + why + unlistedNote, at, outcome: out, m, o };
    }
    if (o && o.arbitration) return { code: 'paused', chip: ['arbitration', 'amber'], main: 'In arbitration on Polymarket', sub: 'no timeline', m, o };
    if (o && o.paused) return { code: 'paused', chip: ['paused', 'amber'], main: 'Resolution paused by Polymarket', sub: 'under review · no timeline', m, o };
    if (o && !isZero(o.disputer)) return { code: 'vote', chip: ['UMA vote', 'red'], main: 'Proposal disputed' + (o.reset ? ' twice' : '') + ' → UMA vote', sub: 'UMA token holders vote on the outcome · Polymarket\'s docs: a 24–48 h debate, then about 48 h of voting', m, o };
    if (o && !isZero(o.proposer)) {
      const out = priceName(o.proposedPrice, o, m); const at = o.expiration; const since = at ? at - liveness * 1000 : null;
      if (at && at < now) return { code: 'settling', chip: ['proposed: ' + out, 'accent'], main: out + ' proposed · window closed ' + cd(at), sub: 'no dispute · ' + (o.review ? 'the proposal is in an extended review, then Polymarket finalizes and Meridian settles' : 'Polymarket finalizes next, then Meridian settles'), at, outcome: out, m, o };
      return { code: 'proposed', chip: ['proposed: ' + out, 'accent'], main: out + ' proposed' + (since ? ' ' + cd(since) : ''), sub: 'challenge window ends ' + (at ? U.fmtHM(at) + ' (' + cd(at) + ')' : 'in ' + live(liveness)) + (o.reset ? ' · 2nd proposal' : ''), at, outcome: out, m, o };
    }
    const challenge = (liveness ? live(liveness) + ' ' : '') + 'challenge window';   // (how long a V2 market's is, only its proposal says: 15 min to 2 h)
    if (o && o.reset) return { code: 'disputed', chip: ['disputed', 'red'], main: 'First proposal disputed', sub: 'waiting for a new proposal · then another ' + challenge, m, o };
    if (/disput|challeng/.test(m.uma)) return { code: 'disputed', chip: ['disputed', 'red'], main: 'Proposal disputed', sub: 'a second proposal comes next; disputed again, it goes to a vote of UMA token holders (4–6 days in all, per Polymarket\'s docs)', m, o };
    // Gamma says proposed but the oracle request is not known here (not read yet, the slip page, an RPC failure): Gamma's
    // updatedAt is a batch-refresh stamp, not the proposal time, so no time is stated
    if (/propos/.test(m.uma)) return { code: 'proposed', chip: ['proposed', 'accent'], main: 'Outcome proposed on UMA', sub: 'challenge window ' + live(liveness) + ' from the proposal', at: null, m, o };
    // Whether anything is proposed Gamma says of the older markets, and of a V2 one only its record (R.resolutions: not read
    // yet, failed, or without a word of it); of a kind this code does not know, nothing here does. Without it the lines speak
    // of the result, never of a proposal nobody made
    const told = m.version === 'v1' || !!o, proposal = (bond ? '$' + U.fmtNum(bond, 0) + ' bond, then a ' : 'a proposal opens a ') + challenge;
    const waits = [told ? 'awaiting proposal' : 'awaiting result', 'amber'], played = told ? 'the outcome is proposed once the final result is in · ' + proposal : 'Polymarket resolves it once the final result is in';
    const nobody = (x) => (x ? 'Polymarket prices ' + x.name + ' at ' + pct(x.p) + ' · ' : '') + (told ? (x ? 'nobody has proposed it yet · ' : 'nobody has proposed an outcome yet · ') + proposal : 'Polymarket resolves it next, then Meridian settles');
    const lead = R.leader(m); const known = lead && lead.p >= R.DECIDED ? lead : null;
    // Sports markets carry the fixture time; the listed end date is only a placeholder (for many leagues start + 7 days).
    // A postponed game keeps its market open until the make-up game has been played, and one cancelled with no make-up
    // resolves 50-50, which Meridian settles as a loss for the bettor. Signs of a postponement, most direct first:
    // Polymarket's game feed says so (period POST: La Liga Levante–Athletic, Sep 16, moved to Oct 21); the fixture was
    // re-dated past the day in the market's slug and Meridian's end time (MLS Seattle–Real Salt Lake, Apr 12 → Sep 24);
    // or, where the feed never changes (NPB, CPBL), the game is long past its start with no result and over the stretch
    // R.history measured (up to 3 days after the start) the median odds stayed within R.MOVE of the pre-game level (NPB
    // Rakuten–SoftBank, Sep 21, rained out: 41 % before, 39 % over the next two days). That is a sign, not a report from
    // the league, so it reads "probably postponed".
    const game = m.sport ? m.gameAt : null;
    if (game) {
      // (the listing's day is kept as noon UTC, which is the next day already from UTC+12 on: shown as noon of that day here)
      const orig = m.listedDay, listed = orig && orig + new Date(orig).getTimezoneOffset() * 60000;
      const moved = !!(orig && game - orig > DAY && !(q.end && q.end > game - DAY));
      const feed = R.feedStatus(m.period);
      const was = moved ? ' from ' + U.fmtDateShort(listed) : '';
      // the league's own date reads the same in every time zone; the start time does not
      const day = U.fmtDateShort(orig && Math.abs(game - orig) <= DAY ? listed : game);
      const base = { at: game, orig: moved ? listed : null, feed, hv, m, o };
      if (feed === 'cancelled') return Object.assign(base, { code: 'postponed', chip: ['cancelled', 'red'], main: 'Game cancelled' + (moved ? ' (postponed' + was + ')' : ''), sub: 'Polymarket\'s game feed marks it cancelled · ' + cancelledText(m) });
      if (game > now) {
        if (moved || feed === 'postponed') return Object.assign(base, { code: 'postponed', chip: ['postponed', 'amber'], main: 'Postponed' + was + ' · now ' + U.fmtWhen(game) + ' (' + cd(game) + ')', sub: postponedText(m) });
        return { code: 'trading', chip: ['open', 'accent'], main: 'Game starts ' + U.fmtDateTime(game) + ' (' + cd(game) + ')', sub: 'resolves after the final result' + (meridianEnd ? ' · ' + meridianEnd : ''), at: game, m, o };
      }
      const what = moved ? 'Make-up game' : 'Game';
      // in play: the game feed shows a live period (not before the start, not over), or, where it never moves, the first
      // R.IN_PLAY_HOURS after the start while the market trades; Gamma's ended flag says it is over
      const per = String(m.period || '').trim();
      const livePeriod = !!per && !feed && !/^(ns|tbd|sched|pre|ft|fin|final|end|aet|ap)\b/i.test(per);
      if (!m.ended && (livePeriod || ((!per || /^ns$/i.test(per)) && m.acceptingOrders && now - game < R.IN_PLAY_HOURS * 3600000))) {
        return Object.assign(base, { code: 'inplay', chip: ['in play', 'accent'], main: what + ' started ' + cd(game) + (moved ? ' (postponed' + was + ')' : '') + (livePeriod ? ' · ' + per : '') + (known ? ' · Polymarket prices ' + known.name + ' at ' + pct(known.p) : ''), sub: 'being played · ' + played });
      }
      // a price this lopsided can come minutes before the end, so "started", not "over"
      if (known) return Object.assign(base, { code: 'awaiting', chip: waits, main: what + ' started ' + cd(game) + ' · Polymarket prices ' + known.name + ' at ' + pct(known.p), sub: played });
      if (feed === 'postponed') return Object.assign(base, { code: 'postponed', chip: ['postponed', 'amber'], main: 'Postponed · not played on ' + day, sub: 'Polymarket\'s game feed marks it postponed · no new date listed yet · ' + postponedText(m) });
      if (now - game >= R.NO_RESULT_HOURS * 3600000) {
        const after = U.fmtCountdown(now - game);
        if (hv && !hv.moved) return Object.assign(base, { code: 'postponed', chip: ['postponed', 'amber'], main: 'Probably postponed · no sign it was played on ' + day, sub: 'no result ' + after + ' after the scheduled start, and in the first ' + hvWin(hv, game) + ' after it the median odds stayed within ' + Math.round(R.MOVE * 100) + ' points of the pre-game level (' + pct(hv.pre) + ' before, ' + pct(hv.post) + ' after) · no new date on Polymarket yet · ' + postponedText(m) });
        return Object.assign(base, { code: 'noresult', chip: ['no result · ' + (now - game >= DAY ? Math.floor((now - game) / DAY) + 'd' : Math.floor((now - game) / 3600000) + 'h'), 'amber'], main: what + ' scheduled ' + U.fmtWhen(game) + ' · no result yet',
          sub: hv ? 'the odds moved after the start, but no winner is priced in (' + R.oddsText(m) + ') · ' + unfinishedText(m) + '; if it was postponed, ' + postponedText(m)
            : 'no result ' + after + ' after the scheduled start · if it was postponed, ' + postponedText(m) });
      }
      return Object.assign(base, { code: 'awaiting', chip: waits, main: what + ' started ' + cd(game) + (moved ? ' (postponed' + was + ')' : ''), sub: played });
    }
    // a market whose listed end date was earlier than the question's own deadline runs to that deadline (compact())
    const listed = m.listedEnd ? 'Polymarket lists ' + U.fmtDate(m.listedEnd) + ' as its end date, earlier than the deadline in the question' : null;
    // Gamma's endDate is only the listed date: a market still taking orders with no outcome priced in has not ended
    // (Karen Bass: listed Jun 3, runoff Nov 3)
    if (m.endAt && m.endAt < now && m.acceptingOrders && !known) return { code: 'trading', chip: ['open', 'accent'], main: 'Still trading on Polymarket · its listed end date (' + U.fmtDate(m.endAt) + ') has passed', sub: ['no outcome priced in yet' + (m.prices.length ? ' (' + R.oddsText(m) + ')' : ''), 'resolves as its rules state', meridianEnd].filter(Boolean).join(' · '), at: m.endAt, m, o };
    if (m.endAt && m.endAt < now) return { code: 'awaiting', chip: waits, main: 'Market ended ' + cd(m.endAt), sub: nobody(known), at: m.endAt, m, o };
    if (!m.acceptingOrders) return { code: 'awaiting', chip: waits, main: 'Trading halted on Polymarket', sub: nobody(null), at: m.endAt, m, o };
    if (!m.endAt) return { code: 'trading', chip: ['open', 'accent'], main: 'No end date on Polymarket', sub: meridianEnd || 'resolves when the outcome is known · see rules', m, o };
    // the end date is a listing or a deadline, not a resolution time: the market resolves when its rules say
    return { code: 'trading', chip: ['open', 'accent'], main: (m.listedEnd ? 'Deadline in the question ' : 'Polymarket end date ') + U.fmtDateTime(m.endAt) + ' (' + cd(m.endAt) + ')', sub: [meridianEnd, listed, 'Polymarket resolves it once the outcome is known under its rules, which can be before or after this date · see rules'].filter(Boolean).join(' · '), at: m.endAt, m, o };
  };

  // ---------------------------------------------------------------- rendering
  R.chip = (q, id) => { const s = R.state(q, id); return MD.ui.chip(s.chip[0], s.chip[1]); };
  /** Resolution column cell: main line, detail line, and an info button that opens the full picture. */
  R.cell = function (q, id, opts = {}) {
    const s = R.state(q, id);
    const btn = h('button.btn.sm.icon.ghost.res-info', { title: 'Resolution details', 'aria-label': 'Resolution details', dataset: { focusKey: 'res:' + id }, onclick: (e) => { e.stopPropagation(); R.openDetails(q, id, opts); } }, U.icon('info'));
    return h('div.res-cell', h('div.row', { style: { gap: '4px', alignItems: 'flex-start' } }, h('div', h('div', { class: s.code === 'unknown' ? 'dim' : '' }, s.main), s.sub ? h('div.xs.dim', s.sub) : null), s.m ? btn : null));
  };
  /** One-line version for lists that show several legs. */
  R.line = function (q, id) {
    const s = R.state(q, id);
    return h('div.res-line', MD.ui.chip(s.chip[0], s.chip[1]), ' ', h('span.small', { class: s.code === 'unknown' ? 'dim' : '' }, s.main));
  };
  R.explainer = () => 'How a question resolves: Polymarket markets settle through UMA\'s optimistic oracle ("Up or Down" ones by Chainlink\'s prices, without a proposal). After the event, one of the proposers UMA has approved for Polymarket proposes the outcome and posts a bond, set per market ($250 or $500 on nearly every question here; a question\'s row shows it once its market has ended); a challenge window follows (2 h by default, 10–60 min on most sports, price and weather markets). An undisputed proposal resolves the market. A dispute forces a second proposal; a second dispute goes to a vote of UMA token holders (a 24–48 h debate, then about 48 h of voting: 4–6 days in all, per Polymarket\'s docs). Meridian settles the question once the result has been relayed from Polygon, usually within minutes of Polymarket resolving (a median of 8 min); its settlement bot skips unlisted questions, which stay unsettled until someone else sends the relay transaction (anyone can' + (R.relayFee ? ', for a fee of about ' + R.relayFee + ' POL' : ', for a small fee in POL') + '). Each sports market\'s rules say what a postponed game does: most keep the question open until the make-up game has been played (one cancelled without a make-up game resolves 50/50), some allow 14 days. On Meridian a leg that resolves 50/50 counts as a loss for the bettor.';

  R.openDetails = function (q, id, opts = {}) {
    const s = R.state(q, id); const m = s.m, o = s.o; const UI = MD.ui;
    const kv = []; const row = (k, v) => { if (v != null && v !== '') kv.push(h('div.k', k), h('div', v)); };
    const short = (a) => h('a', { href: R.POLYGONSCAN + a, target: '_blank', rel: 'noopener', title: a }, U.shortAddr(a, 6));
    row('Status', h('div', UI.chip(s.chip[0], s.chip[1]), ' ', s.main, s.sub ? h('div.xs.dim', s.sub) : null));
    if (m && m.kalshi) {
      const k = m.kalshi, when = (t) => U.fmtDateTime(t) + (t > U.now() ? ' · in ' + U.fmtCountdown(t - U.now()) : ' · ' + U.fmtAgo(t)), c = (x) => (Number.isFinite(x) ? Math.round(x * 100) + '¢' : '—');
      row('Kalshi market', k.t || null);
      row('On Kalshi', ({ active: 'trading', closed: 'trading closed, result not determined yet', determined: 'result determined, settling', finalized: 'settled', settled: 'settled', inactive: 'trading paused', paused: 'trading paused', disputed: 'result under review', amended: 'result amended' }[k.st] || k.st || '—')
        + (m.closed && k.r ? ' · result ' + (k.r === 'scalar' && Number.isFinite(k.sv) ? 'a fair price, $' + k.sv.toFixed(2) + ' a contract' : String(k.r).toUpperCase()) : ''));
      if (!m.closed && (Number.isFinite(k.b) || Number.isFinite(k.p))) row('YES price', c(k.b) + ' bid · ' + c(k.a) + ' ask · last ' + c(k.p));
      if (k.start) row('Game starts', when(k.start));
      if (k.o || k.x) row('Expected to end', when(k.o || k.x));
      if (k.s) row('Settled on Kalshi', when(k.s));
      row('Meridian end time', q.end ? U.fmtDateTime(q.end) : '—');
      row('Read', k.at ? 'with the Predict snapshot, ' + U.fmtAgo(k.at) + ' (every 30 minutes: Kalshi does not answer browser requests from other sites)' : 'with the Predict snapshot');
    } else if (m) {
      // the listed date is a deadline, not when the market closes: one still trading past it says so
      row(m.listedEnd ? 'Deadline in the question' : 'Polymarket end date', m.endAt ? U.fmtDateTime(m.endAt) + (m.endAt > U.now() ? ' · in ' + U.fmtCountdown(m.endAt - U.now()) : ' · ' + U.fmtAgo(m.endAt) + (s.code === 'trading' ? ' · the market is still trading' : '')) + (m.listedEnd ? ' · Polymarket lists ' + U.fmtDateTime(m.listedEnd) + ', which is earlier' : '') + (s.code === 'postponed' || s.code === 'noresult' ? ' · only a placeholder for a game: the market runs until the result is in' : '') : '—');
      if (m.gameAt) row('Fixture', U.fmtDateTime(m.gameAt) + (m.gameAt > U.now() ? ' · in ' + U.fmtCountdown(m.gameAt - U.now()) : ' · ' + U.fmtAgo(m.gameAt)) + (s.orig ? ' · re-dated: first listed for ' + U.fmtDate(s.orig) : ''));
      if (s.code === 'postponed' || s.code === 'noresult') {
        const hv = s.hv;
        row('Game status', s.feed ? 'Polymarket\'s game feed: ' + s.feed + (s.orig ? '; the fixture was moved from ' + U.fmtDate(s.orig) : '')
          : s.orig ? 'moved from ' + U.fmtDate(s.orig) + ' (the date in the market\'s listing and Meridian\'s end time) to ' + U.fmtDateTime(m.gameAt)
          : hv ? 'odds of ' + (m.outcomes[0] || 'the first outcome') + ': ' + pct(hv.pre) + ' before the scheduled start, ' + pct(hv.post) + ' in the first ' + hvWin(hv, m.gameAt) + ' after it (median of ' + hv.n + ' hourly prices). A game that is played moves them, usually to 99 % within hours of the end' + (hv.moved ? '; these moved, so it was probably started' : '; these did not, so it was most likely not played')
          : 'no price history to check whether it was played');
        row('If it is postponed', postponedText(m) + (m.source ? '. Make-up dates are announced by the league (link below)' : ''));
        row('If it is not finished', unfinishedText(m));
      }
      if (!m.closed && m.prices.length) row('Polymarket odds', R.oddsText(m));
      row('Meridian end time', q.end ? U.fmtDateTime(q.end) + (m.endAt && m.endAt - q.end > 3600000 ? ' · ' + U.fmtDuration(m.endAt - q.end) + ' before the market ends' : '') : '—');
      if (q.pub === false) row('Listed on Meridian', 'no — an unlisted question. Meridian\'s settlement bot does not relay results for unlisted questions from Polygon, so once Polymarket resolves it, it stays unsettled on Meridian until someone sends the relay transaction');
      row('Trading on Polymarket', m.closed ? 'closed' : m.acceptingOrders ? 'open' : 'halted (pending resolution)');
      if (o) {
        row('Oracle request', o.requestTs ? 'opened ' + U.fmtDateTime(o.requestTs * 1000) + (o.reset ? ' · reset after a dispute' : '') : null);
        if (!isZero(o.proposer)) row('Proposal', h('span', s.outcome ? h('b', s.outcome) : null, ' by ', short(o.proposer), o.expiration ? ' · challenge window ends ' + U.fmtDateTime(o.expiration) : ''));
        if (!isZero(o.disputer)) row('Disputed by', short(o.disputer));
        row('Challenge window', [o.liveness ? (o.liveness / 60).toFixed(0) + ' min' : null, o.bond ? 'bond ' + U.fmtUsd(Number(o.bond) / 1e6) : null].filter(Boolean).join(' · '));
        if (o.names) row('Outcomes', o.names[0] + ' / ' + o.names[1] + ' / ' + o.names[2]);
      } else if (m.uma) row('UMA status', m.uma + (m.umaHistory.length ? ' (' + m.umaHistory.join(' → ') + ')' : ''));
      const out = R.resolvedOutcome(m); if (out && (m.closed || m.uma === 'resolved')) row('Polymarket outcome', out + (m.resolvedAt ? ' · ' + U.fmtDateTime(m.resolvedAt) : ''));
      row('Resolver contract', m.adapter ? h('span', short(m.adapter), m.negRisk ? ' · multi-outcome (neg-risk) market' : '') : '—');
    }
    const links = h('div.row.wrap', { style: { marginTop: '12px', gap: '6px' } },
      m ? h('a.btn.sm', { href: m.url, target: '_blank', rel: 'noopener' }, U.icon('external'), m.kalshi ? 'Open on Kalshi' : 'Open on Polymarket') : null,
      m && m.source ? h('a.btn.sm.ghost', { href: m.source, target: '_blank', rel: 'noopener', title: 'The resolution source named by the market' }, U.icon('external'), 'Official source · ' + m.source.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/.*$/, '')) : null,
      opts.appUrl ? h('a.btn.sm.ghost', { href: opts.appUrl, target: '_blank', rel: 'noopener' }, U.icon('external'), 'Meridian Predict') : null,
      m && m.kalshi ? null : h('a.btn.sm.ghost', { href: 'https://docs.polymarket.com/polymarket-learn/markets/how-are-markets-resolved', target: '_blank', rel: 'noopener' }, U.icon('external'), 'How resolution works'));
    const body = h('div',
      h('div.kv', kv),
      m && m.rules ? h('div', { style: { marginTop: '14px' } }, h('div.small.dim', { style: { marginBottom: '6px' } }, m.kalshi ? 'Resolution rule (from Kalshi; the full rules on its page)' : 'Resolution rules (from Polymarket)'), h('div.rules', m.rules)) : null,
      h('p.muted.small', { style: { margin: '14px 0 0' } }, m && m.kalshi ? 'How a Kalshi question resolves: Kalshi determines the result of its own market once the event is over and settles it, usually within minutes of the final whistle; a cancelled event settles at a fair price instead of YES or NO. Meridian then settles the question, and a fair-price or 50/50 result settles as a loss for the bettor.' : R.explainer()),
      links);
    UI.modal({ title: q.question || (m && m.question) || 'Resolution', body });
  };
})();
