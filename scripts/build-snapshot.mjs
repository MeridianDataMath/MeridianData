#!/usr/bin/env node
/**
 * Builds the shared snapshots the site serves to every visitor:
 *   data/leaderboard.json — perps leaderboard (every subaccount, all intervals)
 *   data/levels.json      — the stops, targets and liquidation prices of every account with an open position, and the markets
 *                           (levelsOf below: read after the leaderboard is written)
 *   data/predict.json     — Meridian Predict aggregates (bettors, makers, vig, categories, combos, daily series, tape, big wins)
 *                           plus bettors/<address>.json, questions/<conditionId>.json and slips/<2 hex>.json (every prediction by id)
 *   data/predict-ideas.json — winning bettors and their slips the site still offers to copy (undecided, no leg past its
 *     listed end, settled or closed; the Copy trading page)
 * Reuses the site's own browser modules so the numbers match a local build.
 * Runs in GitHub Actions (see .github/workflows/pages.yml). Needs Node 22+ (package.json).
 *
 *   node scripts/build-snapshot.mjs                 # both
 *   node scripts/build-snapshot.mjs --perps         # leaderboard only (what GitHub Actions runs: the Predict API
 *                                                   #   returns 403 to datacenter IPs, so that snapshot is built on a PC)
 *   node scripts/build-snapshot.mjs --predict --out <dir>   # stops after 55 minutes (--max-min <n>: another limit)
 *
 * The pure helpers below are exported for tests/snapshot-build.test.mjs; importing this file builds and writes nothing.
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flag = (n) => args.includes('--' + n);
// run as a script (by this file's name, so a different drive-letter case or a linked folder still builds), or imported
const asScript = /(^|[\\/])build-snapshot\.mjs$/i.test(process.argv[1] || '');
const outDir = args.includes('--out') ? path.resolve(args[args.indexOf('--out') + 1]) : path.join(root, 'data');
const doPredict = asScript && (flag('predict') || !flag('perps'));
const doPerps = asScript && (flag('perps') || !flag('predict'));

// minimal browser shims for the classic-script modules
globalThis.window = globalThis;
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
for (const f of ['js/util.js', 'js/api.js', 'js/analytics.js', 'js/predict/api.js', 'js/predict/analytics.js', 'js/cards.js']) {
  vm.runInThisContext(fs.readFileSync(path.join(root, f), 'utf8'), { filename: f });
}
const { MD } = globalThis;
const A = MD.api, AN = MD.analytics, U = MD.util, P = MD.predict;
const KC = MD.cards.make({ U, P });   // the wallet curve the pages draw (curveFromPredictions), for the truncated wallet files
if (asScript) fs.mkdirSync(outDir, { recursive: true });

// Wallet addresses and condition ids come from the Predict API and become file names (bettors/<address>.json,
// questions/<id>.json): only well-formed ones do, so a malformed or hostile value can never point outside the output
// directory. The maps keyed by them have no prototype, so a key like "__proto__" is just another key.
const isAddr = (a) => /^0x[0-9a-f]{40}$/.test(a);          // P.norm and P.compactTrade lower-case them
const isCond = (id) => /^0x[0-9a-f]{64}$/i.test(id);       // kept as the API writes it: the site asks for questions/<that id>.json
const dict = () => Object.create(null);
const shown = (v) => JSON.stringify(String(v).slice(0, 80));   // one log line, whatever the value holds
const badWallets = new Set(), badConds = new Set();
const keepWallet = (a) => isAddr(a) || (badWallets.add(a), false);
const keepCond = (id) => isCond(id) || (badConds.add(id), false);

// ---------------------------------------------------------------- the source market's price at bet time
// The Predict API only exposes a question's source probability as it is now, so a real vig needs the price the mirrored
// market showed when the bet was placed. For a question of Polymarket's (Meridian's conditionId is Polymarket's): Gamma API →
// the YES outcome's token → the price history of Polymarket's Data API (polymarketAt). For one of Kalshi's (most of them
// since 13 October 2026): the market's ticker in the question's source link → Kalshi's candles (kalshiMid).
// Results persist in a cache file (data/cache/polymarket-prices.json, gitignored) so a run only fetches new predictions.
const GAMMA = 'https://gamma-api.polymarket.com/markets/keyset';   // (/markets itself is announced to end: "sunset: 1 May 2026")
/** Polymarket's markets of these conditions: { markets: [...] }; anything else is a refusal, not "it has none". */
const gammaMarkets = async (ids, closed) => { const j = await getJson(GAMMA + '?limit=' + ids.length + (closed ? '&closed=true' : '') + '&' + ids.map((id) => 'condition_ids=' + id).join('&')); if (!j || !Array.isArray(j.markets)) throw new Error('refused'); return j.markets; };
const PM_HISTORY = 'https://data-api.polymarket.com/v2/prices-history';   // the CLOB's own /prices-history is gone since 11 December 2026 (HTTP 410)
const cacheFile = args.includes('--cache') ? path.resolve(args[args.indexOf('--cache') + 1]) : path.join(root, 'data', 'cache', 'polymarket-prices.json');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** The price cache, whole (an unreadable one, or one that holds nothing, reads as empty) */
const readCache = () => { try { return JSON.parse(fs.readFileSync(cacheFile, 'utf8')) || {}; } catch (_) { return {}; } };
/** A file written whole beside its place and swapped in: a crash or a full disk mid-write leaves the last good file, never
 *  half of one (a half-written price cache read as empty, and the next run asked Polymarket for every price again) */
export const writeAtomic = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); const tmp = `${file}.tmp-${process.pid}`; fs.writeFileSync(tmp, text); fs.renameSync(tmp, file); };
/** How many prices at a bet a cache holds */
const pricesIn = (preds) => Object.values(preds || {}).reduce((a, c) => a + (c && Array.isArray(c.p) ? c.p.filter((p) => p != null).length : 0), 0);
/** Fields of the price cache replaced, the others kept as they are on disk. It is the only copy of the older prices
 *  (PM_REACH): a file that would lose some of them, or that is there and cannot be read, is first kept beside it. */
export const updateCache = (fields) => {
  let was = {}, why = '';
  try { was = JSON.parse(fs.readFileSync(cacheFile, 'utf8')) || {}; } catch (e) { if (e.code !== 'ENOENT') why = 'could not be read (' + e.message + ')'; }
  const had = pricesIn(was.preds), next = Object.assign(was, fields), has = pricesIn(next.preds);
  if (has < had) why = `held ${had} prices, the new one ${has}`;
  if (why) { const aside = cacheFile.replace(/\.json$/, '') + '-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json'; fs.copyFileSync(cacheFile, aside); console.warn(`  predict: the price cache ${why}: the old file is kept as ${path.basename(aside)}`); }
  writeAtomic(cacheFile, JSON.stringify(next));
};
// Polymarket and Kalshi: what they are asked for is optional, so a try is cut off after 20 seconds (Node itself waits five
// minutes), and a host that let every try of a request run out is not asked again in this build: its parts are left to
// the next one, named in health.failed, instead of holding up all the rest
const silent = new Set();
export async function getJson(url, tries = 3, none = null) {
  const { host } = new URL(url);
  for (let i = 0; ; i++) {
    if (silent.has(host)) throw new Error(host + ' does not answer');
    try {
      const r = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(20000) });
      if (r.status === 429 || r.status >= 500) throw new Error('HTTP ' + r.status);
      if (none && r.status === 404 && none.test(await r.text())) return { none: true };   // (none: the source's words for a thing it does not have, which is an answer, not a refusal)
      if (!r.ok) return null;
      return await r.json();
    } catch (e) { if (i >= tries - 1) { if (e && e.name === 'TimeoutError') silent.add(host); throw e; } await sleep(1500 * (i + 1)); }
  }
}
const lc = (id) => String(id).toLowerCase();
/** A cached price-at-bet entry's prices in the order of n's legs: by condition id. An entry from before the ids were kept
 *  holds them in the API's leg order as it was read (`order`: the API's condition ids for this prediction, as read now),
 *  never P.norm's sorted order: applied by position onto the sorted legs, three in four old combos carried other legs'
 *  prices and the published vig read a fifth too high (3.65 % for 3.07 %). Such an entry without the order: a single leg
 *  only. null when there is none. (The API has also listed a combo's legs in different orders over time: prices kept by
 *  position alone landed on other legs, a fair price of 0.032 instead of 0.153; those old combos are priced again.) */
export const cachedPrices = (n, c, order) => {
  if (!c || !Array.isArray(c.p)) return null;
  const byId = (ids) => { const by = new Map(ids.map((id, i) => [lc(id), c.p[i]])); return n.picks.map((k) => { const v = by.get(lc(k.id)); return v === undefined ? null : v; }); };
  if (Array.isArray(c.ids) && c.ids.length === c.p.length) return byId(c.ids);
  if (Array.isArray(order) && order.length === c.p.length) return byId(order);
  return c.p.length === 1 && n.picks.length === 1 ? c.p : null;
};
/** Whether a prediction's price at bet is looked up (again): no entry, an entry that does not cover its legs, or legs
 *  without a price that their source has not answered for yet (x: it has, and there is none to be had). A combo kept by
 *  leg position only keeps the prices it has: it is from before 25 October 2026, and no source has that time minute by
 *  minute any more (PM_REACH). */
export const needsPrice = (n, c) => {
  if (!c || !Array.isArray(c.p) || c.p.length !== n.picks.length) return true;
  if (Array.isArray(c.ids)) { const ids = new Set(c.ids.map(lc)); if (!n.picks.every((k) => ids.has(lc(k.id)))) return true; }
  else if (n.picks.length > 1) return false;
  return !(c.x || c.p.every((p) => p != null));
};
/** How old a bet may be for Polymarket's history to say its price: five-minute samples are kept for 60 days at least (and
 *  one-minute ones for 7); older ones are half an hour or three hours apart, which is no price of a game under way */
const PM_REACH = 62 * 86400000;
/** Polymarket's YES price at a moment (seconds): its midpoint as last seen at or before it, exact for the last six days,
 *  from the five-minute samples before that, where the ones around the bet are at most 5 points apart: in a game or a
 *  15-minute market five minutes are long (of 281 bets priced by the minute before, one in 20 read 6 points off or more
 *  from the sample alone, 1.5 with this rule, which drops one in eight). For a market without a sample in the 6 hours before,
 *  the first of the 6 hours after. null: there is none; undefined: not known yet (the 6 hours are not over). Throws when
 *  Polymarket refuses. */
export async function polymarketAt(token, t, now = Date.now() / 1000) {
  const H6 = 6 * 3600;
  const ask = async (q) => { const j = await getJson(PM_HISTORY + '?token_id=' + encodeURIComponent(token) + '&' + q); if (!j || !Array.isArray(j.data)) throw new Error('Polymarket refused a price history'); return j.data.map((x) => ({ t: x.timestamp, p: Number(x.price), res: x.resolution_seconds })).filter((x) => x.p > 0 && x.p < 1); };
  if (now - t < 6 * 86400) { const [x] = await ask('as_of=' + t); if (x && x.res < 300 && t - x.t <= H6) return x.p; }
  // (a settled market's series ends with its payout, marked by a resolution of 0: no price)
  const s = (await ask('start=' + (t - H6) + '&end=' + (t + H6))).filter((x) => x.res > 0 && x.res <= 300);
  const before = s.filter((x) => x.t + 60 <= t).pop(), after = s.find((x) => x.t + 60 > t);   // a sample is taken within the minute it is stamped with
  if (after && (!before || Math.abs(after.p - before.p) <= 0.05)) return (before || after).p;
  return after || now - t > H6 ? null : undefined;
}
/** Kalshi's YES price at a bet (t in seconds): the middle of the best bid and ask at the end of the last candle that ended
 *  at or before it. Kalshi writes a candle only for a minute in which something moved, so an older one still stands.
 *  undefined: no candle; null: a book that says no price: a side empty (it reads 0 or 1), or the two further apart than
 *  KALSHI_SPREAD: the middle is then further from what one pays than the vig it is to measure (about 4 points). Of 14,957
 *  legs up to 24 December three in four stood 1 cent apart, 97 in 100 at most 5 and 99 in 100 at most 10; beyond 10 the
 *  vig grew with the book (7 points at 15 cents, 16 above 40), so it measured the book, not the maker. */
export function kalshiMid(candles, t) {
  let c = null; for (const x of candles || []) if (x && x.end_period_ts <= t && (!c || x.end_period_ts > c.end_period_ts)) c = x;
  if (!c) return undefined;
  const close = (s) => kNum(s && (s.close_dollars != null ? s.close_dollars : s.close)), b = close(c.yes_bid), a = close(c.yes_ask);   // (its archive says close)
  return b > 0 && a != null && a < 1 && a >= b && a - b <= KALSHI_SPREAD + 1e-9 ? (a + b) / 2 : null;
}
export const KALSHI_SPREAD = 0.1;
/** Kalshi legs ({ k: ticker, t: seconds }) as the fewest requests it accepts (at most 100 markets, and 10,000 candles'
 *  places over one window common to them), the newest bets first. look: how far before a bet the window begins, step: a
 *  candle's length, both in seconds. */
export function kalshiGroups(legs, look, step, markets = 100, places = 10000) {
  const out = [];
  for (const l of legs.slice().sort((a, b) => b.t - a.t)) {
    const g = out[out.length - 1], n = g ? g.k.size + (g.k.has(l.k) ? 0 : 1) : 0;
    if (g && n <= markets && n * (Math.ceil((g.to - l.t + look) / step) + 1) <= places) { g.k.add(l.k); g.from = l.t - look; g.legs.push(l); }
    else out.push({ from: l.t - look, to: l.t, k: new Set([l.k]), legs: [l] });
  }
  return out;
}
/** What a Kalshi ticker is about, as Polymarket's match keys are: the event without the series, so that a game's winner,
 *  total and both-teams-to-score are one match (KXEPLGAME-, KXEPLTOTAL- and KXEPLBTTS-26DEC26TOTBOU); with the series
 *  (after a dash) where the event is only a date or a year (KXBTCD-26DEC2417, KXNFLDPOTY-27). */
export const kalshiKey = (ticker) => { const [series, ev = ''] = String(ticker).split('-'); return 'k' + (/^(\d\d)?((JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)(\d\d)?)?(H?\d{2,4})?$/.test(ev) ? series + '-' + ev : ev); };
/** Whether a Kalshi leg and a Polymarket leg are known to be about different things: when one is a match and the other is
 *  not. Each source names its matches its own way (a date and letters, an event's number), so two matches, or two other
 *  questions (a cup's winner on both), can be the same thing without a key in common. */
const apart = (kal, pol) => { const game = /(^| )g/.test(pol.event || ''); return kal.event.includes('-') ? game : !game && pol.cat !== 'Sports'; };
/** At most this long a build asks Kalshi for prices (ms), and at most this many questions are looked up for their ticker:
 *  a backlog is worked off over the next builds, the newest bets first */
const KALSHI_MS = 60000, LINKS_PER_RUN = 1000;
/** Kalshi's words for a market it does not have (its 404 for an address that is gone names no market) */
const NO_MARKET = /market[^"]*not.found/i;
/** Kalshi's price at each leg's bet, as l.v (null: it has none; undefined: not asked, or not answered): at most three
 *  requests a second, for `ms` in all (stat: how many were asked and refused). Throws when Kalshi does not answer, or
 *  refuses five in a row or half of them; what it did answer stands. */
async function kalshiAt(legs, ms, stat) {
  const until = Date.now() + ms, HOUR = 3600; let last = 0, row = 0;
  const get = async (url) => {
    await sleep(Math.max(0, last + 340 - Date.now())); last = Date.now(); stat.asked++;
    // (an answer in another form than these is no answer: "no price" is only what Kalshi said)
    const a = await getJson(url, 3, NO_MARKET), j = a && (a.markets || a.candlesticks || a.market_settled_ts || a.none) ? a : null; if (j) row = 0; else { row++; stat.bad++; }
    if (row >= 5) throw new Error('Kalshi refused five requests in a row');
    return j;
  };
  const read = async (groups, step, url, candles) => {
    for (const g of groups) {
      if (Date.now() > until) return;
      const j = await get(url(g) + 'start_ts=' + g.from + '&end_ts=' + g.to + '&period_interval=' + step / 60);
      if (j) for (const l of g.legs) { const c = candles(j, l); l.v = c ? kalshiMid(c, l.t) : undefined; l.step = c ? step : 0; }
    }
  };
  // minute by minute from an hour before the bet; for a market that did not move in it, hour by hour over the week before
  const both = async (list, group, url, candles) => {
    await read(group(list, HOUR, 60), 60, url, candles);
    const quiet = list.filter((l) => l.step === 60 && l.v === undefined);
    await read(group(quiet, 7 * 86400, HOUR), HOUR, url, candles);
    for (const l of quiet) if (l.step === HOUR && l.v === undefined) l.v = null;
  };
  // markets settled some weeks ago are only in Kalshi's archive (its own cutoff says from when), one market a request. One
  // that is in neither is asked for again for a week after the bet (the slip may be Kalshi's); after that it has no price
  let cutoff = 0;
  if (legs.some((l) => l.done && Date.now() - l.done > 14 * 86400000)) { const c = await get(KALSHI_OLD + '/cutoff'); cutoff = (c && kTime(c.market_settled_ts)) || 0; }
  const live = legs.filter((l) => !(l.done && l.done < cutoff));
  await both(live, kalshiGroups, (g) => KALSHI + '/candlesticks?market_tickers=' + [...g.k].join(',') + '&', (j, l) => { const m = (j.markets || []).find((x) => String(x.market_ticker).toUpperCase() === l.k); return m && (m.candlesticks || []); });
  const old = legs.filter((l) => !live.includes(l) || l.step === 0), byMarket = (list, look, step) => { const by = new Map(); for (const l of list) { if (!by.has(l.k)) by.set(l.k, []); by.get(l.k).push(l); } return [...by.values()].flatMap((x) => kalshiGroups(x, look, step, 1, 5000)).sort((a, b) => b.to - a.to); };
  await both(old, byMarket, (g) => KALSHI_OLD + '/markets/' + [...g.k][0] + '/candlesticks?', (j, l) => j.candlesticks || (Date.now() / 1000 - l.t > 7 * 86400 ? [] : null));
  if (stat.bad && stat.bad * 2 >= stat.asked) throw new Error('Kalshi refused ' + stat.bad + ' of ' + stat.asked + ' requests');
}
// A cache that is lost, unreadable or an older copy: the prices it lacks are in the last published snapshot, whose slips
// files (slips/<first two hex digits of the id>.json) have every prediction's legs with the price each was counted with, to
// the cache's own four decimals, so the vig comes out the same to the last digit. Everything else in the cache can be read again.
/** The prices a slips file's row gives n's legs, null for one it has none for. Both list the legs by condition id (P.norm),
 *  which the row names for undecided legs only: side and question must be the same at every place, one question may have
 *  been reworded since. null: these are not the same legs, or not in this order. */
export const slipPrices = (n, s) => {
  const k = (s && s.k) || [];
  if (k.length !== n.picks.length || !n.picks.every((p, i) => !!k[i][1] === p.yes && (!k[i][5] || lc(k[i][5]) === lc(p.id)))) return null;
  return n.picks.filter((p, i) => k[i][0] !== p.q).length <= 1 ? k.map((x) => (typeof x[6] === 'number' ? x[6] : null)) : null;
};
/** Every snapshot with prices there is, the one with the most first: { list: [{ at (it has the predictions placed up to
 *  then: when its build began), built, priced (its predictions with a vig), where, read(file): null when it has none }], why:
 *  the error when the published one could not be asked }. Of this machine's copies (dirs) what can be read counts: one may be
 *  older than the published one, or cut off while it was written. */
async function snapshots(dirs) {
  const here = (dir) => async (f) => { try { return JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch (_) { return null; } };
  const site = async (f) => { const j = await getJson(A.SITE_URL + '/data/' + f, 3, /^/); if (!j) throw new Error(f + ' refused'); return j.none ? null : j; };   // (only a 404 says that there is none)
  const list = []; let why = null;
  for (const [where, read] of [...dirs.map((d) => ['this machine\'s copy', here(d)]), ['the published site', site]]) {
    try { const s = await read('predict-status.json'); if (s && s.vigCoverage > 0) list.push({ at: s.builtAt - (s.durationMs || 0), built: s.builtAt, priced: s.vigCoverage, where, read }); } catch (e) { why = e; }
  }
  return { list: list.sort((a, b) => b.priced - a.priced), why };
}
/** Puts the prices the last snapshots show and the cache lacks into the cache (a price it knows stays) and returns how many
 *  predictions got one. Nothing but a snapshot's status is read while the cache has all prices of as many predictions,
 *  counted as the snapshot does: those placed before its build, self-matches left out. The snapshot of this build replaces the
 *  published one, the only copy of the older prices: what the cache lost and could not be read there throws. */
export async function restorePrices(norms, dirs = Array.from(new Set([outDir, path.join(root, 'data')]))) {
  const preds = Object.assign(dict(), readCache().preds), whole = (n) => !needsPrice(n, preds[n.id]) && preds[n.id].p.every((p) => p != null);
  const has = (at) => norms.filter((n) => n.t <= at && !P.selfMatch(n) && whole(n)).length, short = (s) => has(s.at) < s.priced, any = has(Infinity) > 0, { list, why } = await snapshots(dirs);
  // (what this machine's older copy has would hide the rest of the loss from the next build: nothing is taken from it then)
  if (why && (!any || list.some(short))) throw new Error(`${any ? 'prices missing in the price cache' : 'no price cache'}, and the last snapshot, which has its prices, was not read: ${why.message}`);
  if (why) console.warn('  predict: the last snapshot was not read, so prices the cache may have lost are not looked for:', why.message);
  const done = new Set(); let failed = null;
  for (const [i, s] of list.entries()) {
    if (!list.slice(0, i + 1).some(short)) continue;   // (one before it that did not give all it counts: the rest can be in this one)
    const was = has(s.at), todo = norms.filter((n) => n.t <= s.at && needsPrice(n, preds[n.id])), files = Array.from(new Set(todo.map((n) => lc(n.id).slice(2, 4)))), slips = dict();
    const got = await U.pLimit(files.map((f) => () => s.read('slips/' + f + '.json')), 4); let count = 0, prices = 0;
    for (const r of got) if (r.ok && r.value) Object.assign(slips, r.value.slips);
    for (const n of todo) {
      const known = cachedPrices(n, preds[n.id]) || [], old = slipPrices(n, slips[lc(n.id)]); if (!old) continue;
      const p = old.map((v, i) => (known[i] != null ? known[i] : v)), more = p.filter((v, i) => v != null && known[i] == null).length; if (!more) continue;
      preds[n.id] = { p, ids: n.picks.map((k) => k.id), at: Date.now() }; done.add(n.id); count++; prices += more;
    }
    const left = s.priced - has(s.at), bad = got.filter((r) => !r.ok);
    console.log(`  predict: the price cache had all prices of ${was} predictions, the snapshot of ${new Date(s.built).toISOString().slice(0, 16)}Z (${s.where}) of ${s.priced}: ${prices} prices of ${count} predictions taken from it` + (left > 0 ? `, ${left} predictions still without` : ''));
    if (bad.length) failed = { s, text: `${bad.length} of ${files.length} files with prices the cache lacks were not read (${bad[0].error.message})` };
  }
  if (done.size) updateCache({ preds });
  if (failed && short(failed.s)) throw new Error(failed.text + ': no snapshot this time, it would replace their only copy');
  return done.size;
}
/** Each prediction's prices at its bet (P.applyAtBet), from the cache or their source; { polymarket, kalshi }: why that
 *  source gave none, if so (both null: all is well). */
export async function attachPricesAtBet(norms, apiOrder, { kalshiMs = KALSHI_MS, links = LINKS_PER_RUN } = {}) {
  const orderOf = (n) => (apiOrder ? apiOrder.get(n.id) : null);   // the API's leg order, for entries kept by position (cachedPrices)
  const cache = Object.assign({ v: 1, tokens: {}, preds: {} }, readCache());
  cache.tokens = Object.assign(dict(), cache.tokens); cache.preds = Object.assign(dict(), cache.preds);
  const save = () => updateCache({ v: cache.v || 1, tokens: cache.tokens, preds: cache.preds });
  const now = Date.now();
  // 1. which predictions still need prices, the newest bets first (one of the last minutes waits for the next build: its
  // source may not have that minute yet)
  // a single leg kept by position has only one place: it takes its id at once
  for (const n of norms) { const c = cache.preds[n.id]; if (c && Array.isArray(c.p) && !Array.isArray(c.ids) && n.picks.length === 1 && c.p.length === 1) c.ids = [n.picks[0].id]; }
  const todo = norms.filter((n) => now - n.t > 3 * 60000 && needsPrice(n, cache.preds[n.id])).sort((a, b) => b.t - a.t);
  console.log(`  predict: price-at-bet cache ${Object.keys(cache.preds).length} predictions, ${todo.length} without all their prices`);
  // 2. YES-token ids from Gamma for the conditions involved (closed markets need a second pass with closed=true)
  // (also the match each market belongs to, so combos with legs on the same match can be told apart; evv 2: the match
  // keys below, so a token cached with the older bare event id is looked up once more)
  const condIds = Array.from(new Set(norms.flatMap((n) => n.picks.map((k) => k.id)).filter(isCond)));   // they go into the URL as they are
  const needTok = condIds.filter((id) => { const t = cache.tokens[id]; return !t || t.evv !== 2 || (!t.yes && !t.k && now - t.at > 7 * 86400000); });
  // a failed request stops the lookups for this run and keeps what came back: the rest is asked again next run, and the
  // prices below still apply (a throw here would leave every prediction without its vig)
  let tokFailed = false;
  for (let i = 0; i < needTok.length && !tokFailed; i += 40) {
    const chunk = needTok.slice(i, i + 40); const seen = new Set();
    for (const closed of [false, true]) {
      const rest = chunk.filter((id) => !seen.has(id)); if (!rest.length) break;
      let arr = null;   // (a refusal, null, is not "Polymarket does not have them": that would leave them without a price for a week)
      try { arr = await gammaMarkets(rest, closed); }
      catch (e) { console.warn('  predict: Gamma market lookup failed, the rest is asked again next run:', e.message); tokFailed = e; break; }
      for (const m of arr) {
        let toks = []; try { toks = JSON.parse(m.clobTokenIds || '[]'); } catch (_) {}
        const id = String(m.conditionId || '').toLowerCase(); if (!isCond(id)) continue; seen.add(id);
        const e0 = m.events && m.events[0];
        // one match, not one Polymarket event: a game's More Markets / Exact Score / player-prop events are children of its
        // main event (parentEventId) and not every child carries the game's gameId; an asset's "above ___ on <date>" and
        // "price on <date>" events are one price at one time. Two legs sharing any of these keys are on one match
        const root = e0 ? (e0.parentEventId || e0.id || e0.slug) : null;
        const sm = e0 && String(e0.slug || '').match(/^([a-z0-9]+)-(?:above|price)-on-(.+)$/);
        const ev = root == null ? null : ['r' + root].concat(e0.gameId ? ['g' + e0.gameId] : [], sm ? ['s' + sm[1] + '|' + sm[2]] : []).join(' ');
        cache.tokens[id] = Object.assign({}, cache.tokens[id], { yes: toks[0] || null, outcomes: (() => { try { return JSON.parse(m.outcomes || '[]'); } catch (_) { return []; } })(), ev, evv: 2, at: now });
      }
      await sleep(150);
    }
    if (!tokFailed) for (const id of chunk) if (!seen.has(id)) cache.tokens[id] = Object.assign({ yes: null }, cache.tokens[id], { ev: null, evv: 2, at: now, k: undefined });
  }
  // a question Gamma does not have mirrors a market of Kalshi's: its ticker is in the question's source link (k; no: the
  // question's YES is that market's NO), and says which match it is on
  const why = { polymarket: null, kalshi: null };
  // (the bets still without a price first; one whose price came from the last snapshot needs its match too)
  const noTok = Array.from(new Set(todo.concat(norms).flatMap((n) => n.picks.map((k) => k.id)))).filter((id) => { const t = cache.tokens[id]; return t && !t.yes && t.k === undefined; }).slice(0, links);
  try {
    for (let i = 0; i < noTok.length; i += 25) {
      const pg = await P.conditions({ conditionIds: noTok.slice(i, i + 25), first: 25 });
      for (const c of pg.nodes || []) { const src = P.compactQuestion(c).src, k = kalshiTicker(src), t = cache.tokens[c.conditionId]; if (t) Object.assign(t, { k }, k ? { ev: kalshiKey(k) } : {}, k && /[?&]op_order_side=no\b/i.test(src) ? { no: 1 } : {}); }
    }
  } catch (e) { why.kalshi = e; }
  const tok = (k) => (k.id && cache.tokens[k.id]) || {};
  for (const n of norms) for (const k of n.picks) k.event = tok(k).ev || null;
  // a combo with legs from both sources counts as one on different matches only where that is known
  for (const n of norms) { const kal = n.picks.filter((k) => tok(k).k), pol = n.picks.filter((k) => !tok(k).k); if (kal.length && pol.length && P.applyAtBet(n, null).sameEvent === false && !kal.every((a) => pol.every((b) => apart(a, b)))) for (const k of pol) k.event = null; }
  // 3. the price of every leg that has none yet, from the source its question mirrors
  const legs = [];   // t: the bet's time in seconds, y: Polymarket's token, k: Kalshi's ticker, v: the answer
  for (const n of todo) {
    const have = cachedPrices(n, cache.preds[n.id], orderOf(n));
    n.picks.forEach((k, i) => { const t = tok(k); if ((!have || have[i] == null) && (t.k || (t.yes && now - n.t < PM_REACH))) legs.push({ n, i, t: Math.floor(n.t / 1000), y: t.yes, k: t.k, done: k.settledAt }); });
  }
  const pm = legs.filter((l) => l.y), kal = legs.filter((l) => !l.y); let next = 0, asked = 0, bad = 0, row = 0; const stat = { asked: 0, bad: 0 };
  // Polymarket: a few requests in flight, about 8 a second (it takes 20); after 20 refusals in a row it is left alone
  const lane = async () => { while (next < pm.length && row < 20) { const l = pm[next++]; asked++; try { l.v = await polymarketAt(l.y, l.t); row = 0; } catch (e) { bad++; row++; why.polymarket = e; } await sleep(250); } };
  await Promise.all([lane(), lane(), lane(), kal.length ? kalshiAt(kal, kalshiMs, stat).catch((e) => { why.kalshi = e; }) : null]);
  if (bad * 2 < asked) why.polymarket = null;   // a few of many: only those bets wait for the next build
  if (tokFailed) why.polymarket = tokFailed;
  // 4. record, apply, save. A price is kept for good. A source that answered without one is not asked again once every leg
  // of the prediction is answered (x); what was refused or not reached is asked again next run, and takes nothing away
  const byPred = new Map(); for (const l of legs) { if (!byPred.has(l.n)) byPred.set(l.n, []); byPred.get(l.n)[l.i] = l; }
  for (const [n, ls] of byPred) {
    if (!ls.some((l) => l && l.v !== undefined)) continue;
    const have = cachedPrices(n, cache.preds[n.id], orderOf(n));
    const p = n.picks.map((k, i) => { const l = ls[i], v = l && l.v != null ? (tok(k).no ? 1 - l.v : l.v) : have ? have[i] : null; return v == null ? null : Math.round(v * 10000) / 10000; });
    cache.preds[n.id] = Object.assign({ p, ids: n.picks.map((k) => k.id), at: now, w: 1 }, p.includes(null) && p.every((x, i) => x != null || (ls[i] && ls[i].v === null)) ? { x: 1 } : {});
  }
  for (const n of norms) { P.applyAtBet(n, cachedPrices(n, cache.preds[n.id], orderOf(n))); n.kalshi = n.picks.some((k) => k.priceAtBet != null && !!tok(k).k); }
  save();
  const got = norms.filter((n) => n.vig != null).length, left = kal.filter((l) => l.v === undefined).length;
  console.log(`  predict: price-at-bet ready for ${got}/${norms.length} predictions (${asked} legs asked of Polymarket, ${bad} refused; ${kal.length - left} of ${kal.length} of Kalshi, ${stat.asked} requests, ${stat.bad} refused${left ? ', the rest in the next builds' : ''})`);
  return why;
}

// ---------------------------------------------------------------- when each prediction settled
// The exchange keeps no decision time. A won prediction was decided when its last leg resolved, which Polymarket records
// (umaEndDate, else closedTime) and which can be a day before the leg's listed end (a price question about Sep 28 is
// listed to end on the 29th): the listed end would date the win late, and the date would move as snapshots pass it.
// Looked up once per question for the big wins' legs and kept in the price cache (resolved: id → {t, at}).
const gammaTime = (s) => { const t = typeof s === 'string' ? Date.parse(s.replace(' ', 'T').replace(/\+00$/, 'Z')) : NaN; return Number.isFinite(t) ? t : null; };
async function attachDecidedAt(norms) {
  const cache = readCache();
  const resolved = Object.assign(dict(), cache.resolved);
  const now = Date.now();
  // Every decided prediction first, from Meridian's own leg settlement times (condition.settledAt): a win when its last
  // leg settled, a loss when the first leg settled against the bettor (P.legVerdictAt). That is the moment the slip
  // settled, whether or not anyone has claimed it since, and every page dates results by it.
  let fromLegs = 0;
  for (const n of norms) { const v = P.legVerdictAt(n); if (v) { n.decidedAt = Math.min(v, now); fromLegs++; } }
  // Below, Polymarket's resolution times, only for a win paying more than P.BIG_WIN whose legs carry no settlement time:
  // the big wins (net PnL above it) are among them, since the payout includes the PnL; a traded position's own result is
  // only known in P.aggregate, and one that somehow beats its payout (the page dates that itself) would be the only
  // exception
  const wins = norms.filter((n) => n.won && n.pool > P.BIG_WIN && !n.decidedAt);
  const lc = (id) => String(id || '').toLowerCase();
  // and every leg of every decided prediction, for the tax center's verdict date basis (when the source market resolved,
  // P.sourceVerdictAt: slim leg element 11, vt, in the wallet files): the big wins' legs first, then the rest, at most
  // about 150 requests a run, so the first runs fill the cache over a few builds and later ones ask only for new legs
  const winIds = wins.flatMap((n) => n.picks.map((k) => lc(k.id)));
  const legIds = norms.filter((n) => n.decided).flatMap((n) => n.picks.map((k) => lc(k.id)));
  const ids = Array.from(new Set(winIds.concat(legIds).filter(isCond)));
  const need = ids.filter((id) => { const r = resolved[id]; return !r || (r.t == null && now - r.at > 86400000); });   // no time yet: asked again after a day
  // two passes like the token lookup: Gamma leaves closed markets out unless asked, and a market UMA has resolved may not
  // be marked closed yet
  let failed = false, requests = 0;
  for (let i = 0; i < need.length && !failed && requests < 150; i += 40) {
    const chunk = need.slice(i, i + 40); const seen = new Set();
    for (const closed of [true, false]) {
      const rest = chunk.filter((id) => !seen.has(id)); if (!rest.length) break;
      let arr = null; requests++;
      try { arr = await gammaMarkets(rest, closed); }
      catch (e) { console.warn('  predict: resolution times failed, the page dates these big wins itself for now:', e.message); failed = true; break; }
      for (const m of arr) { const id = lc(m.conditionId); if (!isCond(id)) continue; const t = gammaTime(m.umaEndDate) || (m.closed ? gammaTime(m.closedTime) : null); if (t) { seen.add(id); resolved[id] = { t, at: now }; } }
      await sleep(150);
    }
    if (!failed) for (const id of chunk) if (!seen.has(id)) resolved[id] = { t: null, at: now };
  }
  // the last leg's resolution (its listed end where Polymarket has no time), never after the claim. A win whose last leg
  // has no time yet and a listed end still ahead is left undated (the page estimates it) rather than dated by this build,
  // which would move it at every run
  let dated = 0;
  for (const n of wins) {
    let at = n.t, unknown = false;
    for (const k of n.picks) { const r = resolved[lc(k.id)]; const e = (r && r.t) || k.endTime || 0; if (!(r && r.t) && e > now) unknown = true; if (e > at) at = e; }
    if (unknown && !n.settledAt) continue;
    n.decidedAt = Math.min(at, n.settledAt || Infinity, now); dated++;
  }
  // each decided leg's source-market resolution (null where Polymarket has none, or it is not looked up yet)
  let withVt = 0;
  try { for (const n of norms) if (n.decided) for (const k of n.picks) { const r = resolved[lc(k.id)]; k.verdictAt = r && r.t ? r.t : null; if (k.verdictAt) withVt++; } }
  catch (e) { console.warn('  predict: source resolution times not attached:', e.message); }
  updateCache({ resolved });
  console.log(`  predict: ${fromLegs} decided predictions dated from Meridian's leg settlement times; big wins without them dated ${dated} of ${wins.length} (${need.length} resolution times to look up, ${requests} requests this run, ${Object.keys(resolved).length} cached, ${withVt} decided legs with a source time)`);
}

// ---------------------------------------------------------------- secondary market
// Every trade (the market is small), each tied to its pick configuration and side through the predictions' position
// tokens (predictorToken / counterpartyToken, shared by every prediction on the same picks), with the value per token
// once the picks are decided: 1 for the winning side, 0 for the losing one, the side's collateral share when void.
/** The trades read, once each (by id), checked against the count the API gave with the first page: a list read only in
 *  part would book the missing sales as never made, so it throws (no snapshot this run; the published one stays). A
 *  left-out wallet's trades, either side (P.EXCLUDED), are dropped. */
export function completeTrades(raw, total, excluded = P.EXCLUDED) {
  const ids = new Set(), all = [];
  for (const x of raw || []) { const k = x && x.id != null ? String(x.id) : JSON.stringify(x); if (ids.has(k)) continue; ids.add(k); all.push(x); }
  if (total != null && all.length < total) throw new Error(`trades: read ${all.length} of the ${total} the API counts`);
  return all.filter((x) => !excluded.has(String(x.seller || '').toLowerCase()) && !excluded.has(String(x.buyer || '').toLowerCase()));
}
async function buildTrades(norms) {
  const got = []; let after = null, total = null;
  do { const pg = await P.trades({ first: 25, after }); if (total == null) total = pg.totalCount; got.push(...pg.nodes); after = pg.pageInfo.hasNextPage ? pg.pageInfo.endCursor : null; } while (after);
  const raw = completeTrades(got, total);
  const byTok = dict();
  for (const n of norms) for (const [tok, side] of [[n.tokP, 'P'], [n.tokC, 'C']]) if (tok) (byTok[tok] || (byTok[tok] = { side, list: [] })).list.push(n);
  let unmapped = 0;
  const out = raw.map((x) => {
    const t = P.compactTrade(x); const token = String(x.token || '').toLowerCase(); const m = byTok[token];
    if (!m) { unmapped++; return Object.assign(t, { token }); }
    const list = m.list; const n0 = list[0]; const dec = list.find((n) => n.decided);
    const pool = list.reduce((a, n) => a + n.pool, 0), stake = list.reduce((a, n) => a + n.stake, 0), cp = list.reduce((a, n) => a + n.cp, 0);
    const claims = list.filter((n) => n.settled && n.settledAt).map((n) => n.settledAt);
    for (const n of list) n.pcTraded = true;
    // vt: when the source markets resolved the picks (P.sourceVerdictAt), only where every leg's time is known: a buyer
    // with no prediction of its own on them dates its verdict by it on the tax center's verdict basis
    let vt; try { const v = dec ? P.sourceVerdictAt(dec) : null; vt = v && v.exact ? v.t : undefined; } catch (_) { vt = undefined; }
    return Object.assign(t, { token, pc: n0.pc, side: m.side, pid: n0.id, q: n0.picks[0] ? n0.picks[0].q : '', legs: n0.legs,
      vP: dec ? (dec.nd ? stake / pool : dec.won ? 1 : 0) : null, vC: dec ? (dec.nd ? cp / pool : dec.won ? 0 : 1) : null,
      dAt: dec ? Math.max(...list.map(P.decidedAt)) : null, sa: claims.length ? Math.max(...claims) : null, vt });
  }).sort((a, b) => b.t - a.t);
  if (unmapped) console.warn(`  predict: ${unmapped} of ${raw.length} trades have a token no prediction carries`);
  out.total = raw.length;
  return out;
}

// ---------------------------------------------------------------- own redemptions (the tax center's claim dates)
// A claim burns the wallet's whole balance of a position token (Transfer wallet → 0x0, emitted by the token). The API
// flags only the prediction a claim went through, and a buyer has no prediction to flag, so for the tokens a trading
// wallet's ledger still held at a verdict that pays, its own burns say when it redeemed them (P.redemptionTimes).
// scripts/burns.mjs reads them from Robinhood Chain with eth_getLogs one token at a time (the RPC spans 10M blocks for
// one address but only 30 000 without one, which it refused every run when this read whole wallets), from the first
// placement on the token's pick configuration, paced (the RPC answers bursts with 429), at most 10 calls per request
// and BURN_CAP a run. Each token's progress, width and burns are kept under 'burnRead' in the price cache, so a later
// run reads only new blocks and a token whose every holder has redeemed is not read again. A wallet gets rd in its file
// only once every position it held at a paying verdict is redeemed or read to the chain head; until then the page keeps
// the older rule (its own claim on that side, else the latest claim on the pick configuration) and says so.
const RH_RPC = 'https://rpc.mainnet.chain.robinhood.com';
const BURN_CAP = args.includes('--burn-cap') ? Number(args[args.indexOf('--burn-cap') + 1]) : 300;
async function rpcBatch(calls) {
  const body = JSON.stringify(calls.map((c, i) => ({ jsonrpc: '2.0', id: i, method: c.method, params: c.params })));
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(RH_RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body, signal: AbortSignal.timeout(20000) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json(); const arr = Array.isArray(j) ? j : [j];
      const byId = new Map(arr.map((x) => [x && x.id, x]));
      return calls.map((_, k) => byId.get(k) || { error: { message: 'no answer' } });
    } catch (e) { if (i >= 2) throw e; await sleep(2000 * (i + 1)); }
  }
}
async function attachRedemptions(norms, trades) {
  // the reader is loaded here, inside the caller's try: if it fails, the files go out without rd, never without a snapshot
  const B = await import('./burns.mjs');
  // what each trading wallet held at a verdict that pays, per pick configuration and side (its ledger, as P.aggregate
  // builds it: its own predictions on the traded pick configurations, self-matches left out)
  const tradedPc = new Set(trades.map((t) => t.pc).filter(Boolean));
  const byW = dict();
  for (const n of norms) if (n.pc && tradedPc.has(n.pc) && !P.selfMatch(n)) for (const a of new Set([n.predictor, n.counterparty])) (byW[a] || (byW[a] = [])).push(n);
  const wallets = new Set(); for (const t of trades) if (t.pc) for (const a of [t.seller, t.buyer]) if (isAddr(a)) wallets.add(a);
  const held = dict();
  for (const w of wallets) {
    const at = B.heldAt(P.ledger(byW[w] || [], trades, w).events); if (Object.keys(at).length) held[w] = at;
  }
  // each side's token, and the first placement on each pick configuration (its tokens' first block)
  const byTok = dict(), tokOf = dict(), first = dict();
  for (const n of norms) {
    if (n.tokP) { byTok[n.tokP] = n.pc + '|P'; tokOf[n.pc + '|P'] = n.tokP; }
    if (n.tokC) { byTok[n.tokC] = n.pc + '|C'; tokOf[n.pc + '|C'] = n.tokC; }
    if (n.pc && n.tx && !(first[n.pc] && first[n.pc].t <= n.t)) first[n.pc] = { t: n.t, tx: n.tx };
  }
  const cache = readCache();
  const state = cache.burnRead && cache.burnRead.t ? cache.burnRead : { t: {} };
  const head = parseInt((await rpcBatch([{ method: 'eth_blockNumber', params: [] }]))[0].result, 16);
  if (!(head > 0)) throw new Error('no chain head');
  const args0 = { held, tokOf, byTok, state, head, redemptionTimes: P.redemptionTimes };
  const want = Array.from(B.redemptions(args0).open).map((token) => { const f = first[byTok[token].split('|')[0]]; return { token, tx: f ? f.tx : null }; });
  const r = await B.readBurns({ rpc: rpcBatch, state, want, head, cap: BURN_CAP, batch: 10, pause: 300, sleep, log: (s) => console.warn(s) });
  // 'burns' was the whole-wallet reader's progress, never advanced: replaced
  updateCache({ burnRead: state, burns: undefined });
  const { rd } = B.redemptions(args0);
  const found = Object.values(rd).reduce((a, x) => a + Object.keys(x).length, 0);
  const blind = Object.values(held).reduce((a, h) => a + Object.keys(h).filter((k) => !tokOf[k]).length, 0);
  console.log(`  predict: own redemptions for ${Object.keys(rd).length} of ${Object.keys(held).length} wallets holding tokens at a verdict that pays (${found} redeemed; ${r.calls} RPC calls this run, ${r.refused} refused, ${r.read} of ${want.length} tokens to read now at the head ${head}${blind ? `; ${blind} positions without a known token` : ''})`);
  return rd;
}

// ---------------------------------------------------------------- claimable winnings (the app's Claimable Payout)
// The app's Claim card sums positions(holder, claimable: true): the position tokens a wallet still holds on a pick
// configuration whose verdict pays their side, by balance (a claim burns the whole balance). It reads the token, not
// prediction.settled: a prediction can be settled while its winner still holds the tokens (settling and redeeming are
// separate calls) and unsettled after the winner's tokens were sold or redeemed through another prediction on the same
// picks, so the flag alone misstates what is left to claim in both directions. P.aggregate takes the balances (a
// wallet's win is unclaimed while it still holds the winning token), each wallet file gets claim: [{pc, side, bal}]
// (empty when nothing is claimable) and predict.json agg.claimAt, the read's time; a failed read leaves all of it out, so
// the pages keep their older rule. The API answers the query only with a holder ("Claimable positions require holder"),
// caps one field at 3 aliases a request and refuses batched requests, so one request asks about three wallets, and only
// wallets that can hold a paying token: the winner of a decided prediction (the bettor of a win, the maker of a loss)
// and a buyer on the secondary market once the pick configuration is decided. A wallet whose
// last answer was empty and that has won or bought nothing since is not asked again until that answer is CLAIM_RECHECK_MS
// old (CLAIM_REFRESH of those a run, the oldest first; a token sent to it outside the market shows up then): a run asks
// about the wallets with winnings still to claim, the new winners and a slice of the rest. Kept under 'claimRead' in the
// price cache: {w: {address: {at, k, n}}}, k the wallet's decided wins and buys when asked, n its claimable positions.
export const CLAIM_RECHECK_MS = 12 * 3600000;
export const CLAIM_REFRESH = 30;
const CLAIM_MAX_REQUESTS = 400;   // ~160 on a first run (no cache) with 480 wallets to ask; past this the read fails
/** address → how many decided predictions it won (either side; a void one pays nothing in the app) and decided pick
 *  configurations it bought on: the count changes whenever it may have come to hold a paying token since. */
export function claimCandidates(norms, trades) {
  const k = dict();
  for (const n of norms) { if (!n.decided || n.nd) continue; const w = n.won ? n.predictor : n.counterparty; if (isAddr(w)) k[w] = (k[w] || 0) + 1; }
  for (const t of trades || []) if (t.pc && (t.vP != null || t.vC != null) && isAddr(t.buyer)) k[t.buyer] = (k[t.buyer] || 0) + 1;
  return k;
}
/** Which candidates to ask this run (seen: the cache's {address: {at, k, n}}): every one never asked, holding something
 *  claimable at its last answer, or with a new win or buy since; then up to `refresh` of the others whose answer is
 *  older than `recheckMs`, the oldest first. */
export function claimPlan(cand, seen, now, { recheckMs = CLAIM_RECHECK_MS, refresh = CLAIM_REFRESH } = {}) {
  const must = [], old = [];
  for (const a of Object.keys(cand)) { const s = seen[a]; if (!s || !(s.n === 0) || s.k !== cand[a]) must.push(a); else if (now - s.at > recheckMs) old.push(a); }
  old.sort((a, b) => seen[a].at - seen[b].at);
  return must.concat(old.slice(0, refresh));
}
/** One page of positions(holder, claimable: true) → [{pc, side, bal}] as the app counts them: a row with its
 *  prediction, a balance above zero, on the side the verdict pays (NON_DECISIVE pays nothing in the app); bal in USDe
 *  (a winning token pays 1). */
export function claimEntries(nodes) {
  const out = [];
  for (const p of nodes || []) {
    if (!p || !p.prediction || !p.prediction.predictionId) continue;
    let wei; try { wei = BigInt(p.balance); } catch (_) { continue; }
    const side = p.side === 'PREDICTOR' ? 'P' : p.side === 'COUNTERPARTY' ? 'C' : null, res = p.pickConfig && p.pickConfig.result;
    if (!(wei > 0n) || !(side === 'P' ? res === 'PREDICTOR_WINS' : side === 'C' && res === 'COUNTERPARTY_WINS')) continue;
    out.push({ pc: p.pickConfigId || p.pickConfig.pickConfigId, side, bal: Math.round(P.usd(p.balance) * 1e6) / 1e6 });
  }
  return out;
}
const claimQuery = (k) => `query Claimable(${Array.from({ length: k }, (_, i) => `$h${i}: Address!, $a${i}: String`).join(', ')}) { ${Array.from({ length: k }, (_, i) => `h${i}: positions(first: ${P.PAGE}, after: $a${i}, filter: { holder: $h${i}, chainId: ${P.CHAIN}, claimable: true }, orderBy: { field: CREATED_AT, direction: DESC }) { pageInfo { hasNextPage endCursor } nodes { side balance pickConfigId prediction { predictionId } pickConfig { result } } }`).join(' ')} }`;
/** → {at, of: {address: [{pc, side, bal}]}} for every candidate (an empty list for one not asked: nothing claimable at
 *  its last answer and nothing new since); throws when a request fails, after keeping the answers already complete. */
async function attachClaims(norms, trades) {
  const at = Date.now();
  const cache = readCache();
  const seen = Object.assign(dict(), cache.claimRead && cache.claimRead.w);
  const cand = claimCandidates(norms, trades);
  const ask = claimPlan(cand, seen, at);
  // three wallets a request; a wallet with more than a page goes back in the queue with its cursor
  const of = dict(), queue = ask.map((a) => [a, null]); let requests = 0, failure = null;
  while (queue.length && !failure) {
    if (requests >= CLAIM_MAX_REQUESTS) { failure = new Error(`over ${CLAIM_MAX_REQUESTS} requests`); break; }
    const batch = queue.splice(0, 3); const vars = {};
    batch.forEach(([a, after], i) => { vars['h' + i] = a; vars['a' + i] = after; });
    let d = null; requests++;
    try { d = await P.gql(claimQuery(batch.length), vars); } catch (e) { failure = e; break; }
    batch.forEach(([a], i) => {
      const pg = d && d['h' + i]; if (!pg || !Array.isArray(pg.nodes)) { failure = failure || new Error('no answer for ' + a); return; }
      (of[a] || (of[a] = [])).push(...claimEntries(pg.nodes));
      if (pg.pageInfo && pg.pageInfo.hasNextPage && pg.pageInfo.endCursor) queue.push([a, pg.pageInfo.endCursor]);
      else seen[a] = { at, k: cand[a], n: of[a].length };   // complete: remembered
    });
  }
  updateCache({ claimRead: { w: seen } });
  if (failure) throw new Error(`${failure.message} (${requests} requests, ${ask.length} wallets to ask)`);
  for (const a of Object.keys(cand)) if (!of[a]) of[a] = [];
  const holders = Object.values(of).filter((l) => l.length).length, total = Object.values(of).reduce((s, l) => s + l.reduce((x, e) => x + e.bal, 0), 0);
  console.log(`  predict: claimable winnings ${total.toFixed(2)} USDe in ${holders} wallets (asked ${ask.length} of ${Object.keys(cand).length} that can hold a paying token, ${requests} requests)`);
  return { at, of };
}
// The API's claimable positions can lag the chain: on 2026-10-20 it still listed 40 tokens for 0xc1ce…2bf2 to claim on a
// July win, though the wallet had sold them to the Vault in the very transactions that placed its bets and redeemed the
// rest on 15 Sep (its balance of the token is 0; every other listed position matched the chain). So each listed position
// is read on-chain, its side's position token's balanceOf at the chain head (40 calls a request): the lower balance
// counts and a position the chain shows empty is dropped. A failed read keeps the API's answer (agg.claimOnChain unset).
/** The reads for a claimable read's positions (of: wallet → [{pc, side, bal}]): each position with its side's token,
 *  from the predictions' tokens (a position whose token no prediction carries is not read). */
export function claimReads(of, norms) {
  const tokOf = dict();
  for (const n of norms) { const pc = String(n.pc || '').toLowerCase(); if (!pc) continue; if (n.tokP) tokOf[pc + '|P'] = n.tokP; if (n.tokC) tokOf[pc + '|C'] = n.tokC; }
  const out = [];
  for (const a of Object.keys(of)) for (const e of of[a]) { const tok = tokOf[String(e.pc || '').toLowerCase() + '|' + e.side]; if (tok && isAddr(a)) out.push({ a, e, tok }); }
  return out;
}
/** The balanceOf call for a read: {method, params} for rpcBatch. */
export const balanceCall = (r) => ({ method: 'eth_call', params: [{ to: r.tok, data: '0x70a08231' + r.a.slice(2).padStart(64, '0') }, 'latest'] });
/** Apply the chain's answers (rpcBatch results, in the reads' order) to the positions in `of`: a lower balance counts (to a
 *  millionth of a USDe, as claimEntries), an empty position is dropped, a call without an answer leaves the API's balance.
 *  Returns {read, lowered, dropped, unread}. */
export function capClaims(of, reads, results) {
  let lowered = 0, unread = 0;
  reads.forEach((r, i) => {
    const x = results[i]; const hex = x && !x.error && typeof x.result === 'string' ? x.result : null;
    if (!hex || !/^0x[0-9a-f]+$/i.test(hex)) { unread++; return; }
    // 18 decimals, rounded to a millionth as claimEntries rounds the API's balance (truncating made equal balances differ
    // by 0.000001); a winning token pays 1 USDe
    const bal = Math.round(Number(BigInt(hex)) / 1e12) / 1e6;
    if (bal < r.e.bal - 5e-7) { r.e.bal = bal; lowered++; }
  });
  let dropped = 0;
  for (const a of Object.keys(of)) { const before = of[a].length; of[a] = of[a].filter((e) => e.bal > 1e-9); dropped += before - of[a].length; }
  return { read: reads.length - unread, lowered, dropped, unread };
}
// ---------------------------------------------------------------- Meridian OI (the Questions page)
// Meridian's open interest on a question (its app's Open Interest sort, its API's openInterest) is the collateral still in
// escrow behind the predictions on it, a combo in full on each of its questions. On-chain, per pick configuration:
// undecided → its bettor-side token's totalSupply (each P + C pair is 1 USDe in escrow; a market maker that buys a bettor's
// side back and merges the pair takes it out), decided → the winning token's totalSupply (what its holders can still
// redeem). Checked 2026-10-20: equal to the API's figure on 298 of 301 questions, the other three bet on between the
// reads. The figure from the predictions' own pools overstated it where a maker had merged a bought-back bet (0x3f6a…'s
// two Fed singles, sold to 0xea41… on Oct 16: $3.5K each), and the API gives unlisted questions 0, the chain their real
// figure. A decided pick configuration read empty stays empty (its tokens are redeemed and no new ones are minted), so the
// price cache keeps those ('oiDone') and a run reads only the rest. A failed read throws (the caller falls back).
/** The supply reads for the pick configurations on these questions (want: a Set of condition ids), less the drained
 *  decided ones in done: [{pc, ids, tok, decided}], the token being the bettor side's (undecided) or the winner's. */
export function escrowReads(norms, want, done = {}) {
  const pcs = new Map();
  for (const n of norms) {
    if (!n.pc) continue; const ids = n.picks.map((k) => k.id); if (!ids.some((id) => want.has(id))) continue;
    const x = pcs.get(n.pc) || { pc: n.pc, ids: new Set(), tokP: n.tokP, tokC: n.tokC, decided: false, makerWon: false };
    ids.forEach((id) => x.ids.add(id));
    if (n.decided) { x.decided = true; x.makerWon = !n.won && !n.nd; }
    pcs.set(n.pc, x);
  }
  return Array.from(pcs.values()).filter((x) => !(x.decided && done[x.pc])).map((x) => ({ pc: x.pc, ids: Array.from(x.ids), tok: x.decided && x.makerWon ? x.tokC : x.tokP, decided: x.decided })).filter((r) => r.tok);
}
/** The escrow per question from the supply answers (rpcBatch results, in the reads' order): {per: {id: USDe}, drained:
 *  [pc] (decided, empty: never read again), unread}. */
export function escrowSum(reads, results) {
  const per = {}, drained = []; let unread = 0;
  reads.forEach((r, i) => {
    const x = results[i]; const hex = x && !x.error && typeof x.result === 'string' && /^0x[0-9a-f]+$/i.test(x.result) ? x.result : null;
    if (!hex) { unread++; return; }
    const v = Number(BigInt(hex)) / 1e18;
    if (r.decided && v < 1e-9) drained.push(r.pc);
    for (const id of r.ids) per[id] = (per[id] || 0) + v;
  });
  return { per, drained, unread };
}
async function escrowOnChain(norms, want) {
  const cache = readCache();
  const done = Object.assign(dict(), cache.oiDone && typeof cache.oiDone === 'object' ? cache.oiDone : null);
  const reads = escrowReads(norms, want, done), results = [];
  for (let i = 0; i < reads.length; i += 25) { if (i) await sleep(250); results.push(...await rpcBatch(reads.slice(i, i + 25).map((r) => ({ method: 'eth_call', params: [{ to: r.tok, data: '0x18160ddd' }, 'latest'] })))); }
  const s = escrowSum(reads, results);
  if (s.unread) throw new Error(`${s.unread} of ${reads.length} token supplies unread`);
  for (const pc of s.drained) done[pc] = 1;
  updateCache({ oiDone: done });
  return s.per;
}
// The fee Meridian's Polygon reader asks to send a question's result over to Robinhood Chain (quoteResolution; anyone can
// send it with requestResolution): 2.9 POL on 2026-09-23, 0.111 on 2026-10-20, so the page quotes it from each snapshot
const POLYGON_RPC = 'https://polygon-bor-rpc.publicnode.com', POLYGON_READER = '0x3E402e220fB36f4d849F8B3B3b139f68ddb69c98';
async function quoteRelayFee(conditionId) {
  if (!isCond(conditionId)) return null;
  const r = await fetch(POLYGON_RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to: POLYGON_READER, data: '0x8439252e' + conditionId.slice(2).toLowerCase().padStart(64, '0') }, 'latest'] }), signal: AbortSignal.timeout(15000) });
  const j = await r.json();
  if (j.error || typeof j.result !== 'string' || j.result.length < 66) return null;
  return Number(BigInt(j.result.slice(0, 66))) / 1e18;
}

async function checkClaimsOnChain(norms, claims) {
  const reads = claimReads(claims.of, norms), results = [];
  for (let i = 0; i < reads.length; i += 40) { if (i) await sleep(300); results.push(...await rpcBatch(reads.slice(i, i + 40).map(balanceCall))); }
  const r = capClaims(claims.of, reads, results);
  console.log(`  predict: claimable positions read on-chain: ${r.read} of ${reads.length}, ${r.lowered} hold less than the API lists (${r.dropped} nothing)${r.unread ? `, ${r.unread} unread (the API's balance stands)` : ''}`);
  return r.unread === 0;
}

// ---------------------------------------------------------------- Meridian's own lists
// The site's origin cannot ask the Predict API, so what Meridian's app lists beside the predictions travels with the
// snapshot: its competitions and their standings, the matches the listed questions belong to, its Hot
// lists and its most used tags. A left-out wallet (P.EXCLUDED) is in none of them.
const round2 = (x) => Math.round(x * 100) / 100;
const numOr = (v) => (v == null || v === '' ? null : Number(v) || 0);
const outWallet = (a) => !isAddr(a) || P.EXCLUDED.has(a);
export const COMP_STANDINGS = 25;
/** A competition as the snapshot keeps it: its window (ms), prizes by place, rules, how many matches, groups and
 *  questions it names (and how many questions qualify in all), and its standings best first, up to COMP_STANDINGS and as
 *  many settled ones: each entry's place, wallet, multiplier, payout and stake (USDe), the prediction behind it, and `pe`
 *  on one not settled yet. */
export function compactCompetition(c, standings, eligibleN, out = outWallet, legsOf = null) {
  const k = (c && c.eligibleMarketKinds) || {};
  const rows = (standings || []).map((x) => Object.assign({}, x, { account: String((x && x.account) || '').toLowerCase() })).filter((x) => !out(x.account)).sort((a, b) => a.rank - b.rank);
  // pending: a prediction not settled yet, which counts only if it wins. Meridian's app counts and lists the settled ones
  // (the first 25), and with "Show pending" the first 25 of all: both are kept, a pending one marked `pe` (2026-10-30)
  const settled = rows.filter((x) => !x.pending), keep = new Set(rows.slice(0, COMP_STANDINGS).concat(settled.slice(0, COMP_STANDINGS)));
  return {
    slug: c.slug, title: c.title, label: c.label || null, start: c.startsAt ? Date.parse(c.startsAt) : null, end: c.endsAt ? Date.parse(c.endsAt) : null,
    payouts: (c.payouts || []).map((v) => Number(v) || 0), unit: c.prizeUnit || 'USDe', minStake: Number(c.minStake) || 0, minLegs: c.minLegs || null, rankBy: c.rankBy || null, noEarlySales: !!c.disqualifyEarlySales,
    markets: { games: (k.gameEventIds || []).length, groups: (k.groupIds || []).length, questions: (k.conditionIds || []).length, eligible: eligibleN == null ? null : eligibleN },
    entries: settled.length, pending: rows.length - settled.length,
    // l: the prediction's legs, from the snapshot's own predictions (the standings do not carry them)
    standings: rows.filter((x) => keep.has(x)).map((x) => { const id = x.predictionId || null, l = id && legsOf ? legsOf.get(String(id).toLowerCase()) : null; return Object.assign({ r: x.rank, a: x.account, m: x.multiplier == null ? null : Math.round(Number(x.multiplier) * 1e4) / 1e4, p: round2(P.usd(x.payout)), s: round2(P.usd(x.stake)), id }, l ? { l } : null, x.pending ? { pe: 1 } : null); }),
  };
}
/** A competition whose standings could not be read: the last snapshot's standings of it, marked with when they were read
 *  (`asOf`), else none and `standingsUnread` (never "0 entries", which it would have read as) */
export function carryStandings(fresh, prev, prevAt, out = outWallet) {
  // only standings that were read: a build that could not read them either carried an empty list, which the next one took
  // for standings "as read 30 min ago" with nobody in them; a wallet left out since (P.EXCLUDED) is dropped from them
  if (prev && Array.isArray(prev.standings) && !prev.standingsUnread) {
    const standings = prev.standings.filter((x) => !(x && x.a && out(String(x.a).toLowerCase())));
    // a left-out wallet's standing leaves the entries (settled) or the pending count, whichever it was in
    const gone = prev.standings.filter((x) => !standings.includes(x)), gonePending = gone.filter((x) => x && x.pe).length;
    return Object.assign({}, fresh, { entries: prev.entries == null ? null : Math.max(0, prev.entries - (gone.length - gonePending)), pending: Math.max(0, (prev.pending || 0) - gonePending), standings, markets: Object.assign({}, fresh.markets, { eligible: prev.markets ? prev.markets.eligible : null }), asOf: prev.asOf || prevAt || null });
  }
  return Object.assign({}, fresh, { entries: null, pending: null, standings: [], standingsUnread: true });
}
async function readCompetitions(legsOf, prevList, prevAt, failed) {
  const d = await P.gql('{ competitions { slug title label startsAt endsAt payouts prizeUnit minStake minLegs rankBy disqualifyEarlySales eligibleMarketKinds { gameEventIds groupIds conditionIds } } }');
  const prevOf = new Map((prevList || []).filter((c) => c && c.slug && c.legacy == null).map((c) => [c.slug, c]));
  const out = [];
  for (const c of (d && d.competitions) || []) {
    let st = null, elig = null;
    try {
      const s = await P.gql('query($s: String!) { competition(slug: $s) { eligibleConditionIds leaderboard { rank account multiplier predictionId payout stake pending } } }', { s: c.slug });
      st = (s.competition && s.competition.leaderboard) || []; elig = s.competition && Array.isArray(s.competition.eligibleConditionIds) ? s.competition.eligibleConditionIds.length : null;
    } catch (e) { console.warn('  predict: the standings of competition', shown(c.slug), 'failed, the last ones read stand in:', e.message); if (failed) failed.push('standings'); }
    const row = compactCompetition(c, st || [], elig, outWallet, legsOf);
    out.push(st ? row : carryStandings(row, prevOf.get(c.slug), prevAt));
  }
  return out.sort((a, b) => (b.end || 0) - (a.end || 0));
}
// Meridian's monthly Predict Leaderboard, before the competitions above: its app works the standings out from the
// predictions (no API list) and still shows them (read from its code 2026-10-21). Four cycles from 1 July 2026 16:00 UTC,
// three of 21 days (the third runs to 3 September), then 3 to 30 September, which its competitions page lists as "Monthly
// Competition"; its leaderboard page steps back through the others. Each pays the same USD prizes plus a token bonus.
const LEGACY_START = Date.UTC(2026, 6, 1, 16), LEGACY_LEN = 21 * 86400000, LEGACY_SEP = Date.UTC(2026, 8, 3, 16), LEGACY_END = Date.UTC(2026, 8, 30, 16);
export const LEGACY_PAYOUTS = [2500, 1000, 500, 250, 250, 100, 100, 100, 100, 100];
const LEGACY_BONUS = [['$cashcat', [25000, 10000, 5000, 2500, 2500, 1000, 1000, 1000, 1000, 1000]], ['PONS', [75000, 30000, 15000, 7500, 7500, 3000, 3000, 3000, 3000, 3000]], ['$cashcat', [12500, 5000, 2500, 1250, 1250, 500, 500, 500, 500, 500]], ['HOOD', [25, 10, 5, 2.5, 2.5, 1, 1, 1, 1, 1]]];
// the predictions its leaderboard never counts (its blocklist)
const LEGACY_BLOCKED = new Set(['0x06cd38afaf33dd44a568f94c470c34d489c14501632f9ad7689bf653a3e9ef67', '0x6c76074155c95246a73067468afe58048209343c162716e69d0e442ee894067a', '0x1077e445321906fd538d71a99eef82b53e5876fa399a079f5d8f0aa2c3d5ecbf', '0xc3a988f69e93b9b98949d65bb0c7f47b98fdba530e95f8dd6335781ac1c5ca62', '0xdaf737c407de9ad1f634af43de2fcba71cd9caa42ca48a24720ae3d1197225de', '0x1b2b2d8ae56dfe1c2ffe66e2f75f013df68788e11369148522fb2c161a86b368', '0x0290d6f345542f309b893c533522a7876ec0d16913e999112c03d48613d144d4', '0x0d78b3ebf74d965da67306d86f5e04a0f85c3173cc79e43f401cf5b6a3ee8f55', '0xdf8fed35fa06803db437b25e04ed0ab82ded79e184767556b08a413c45c2782b', '0xd1b7abde2332f097fa2d32fe519ad184161f04c1df3183853c5f080d0a5c0ab8', '0xeda70ffcafc0d1e1e85ca10c889993bc57707f08bb9027b6bd146c7bade4168c', '0xf165c34b7193512273387cd832d82d10bc152ffbd50b2ee9985d43a4ee25ee9f', '0x92920d295b090fc901f8f90450bdff004a53be12d07b306845342c1e3d1b0057']);
export const legacyCycle = (i) => { const start = i <= 2 ? LEGACY_START + i * LEGACY_LEN : LEGACY_SEP; return { i, start, end: i === 2 ? LEGACY_SEP : i === 3 ? LEGACY_END : start + LEGACY_LEN }; };
/** A cycle's standings as its app works them out: a winning prediction (settled by the API's own claim, not one paid by
 *  a claim on its token) of 2 legs or more and a stake of 25 or more, placed and settled within the cycle, not on the
 *  blocklist, whose bettor sold none of its tokens before the settlement (trades within the cycle); each wallet's best
 *  multiplier (payout ÷ stake), best first, ranked before the left-out wallets go. (The app also wants every leg resolved
 *  by Meridian's own resolver: all were in these cycles, its 37 standings of September checked 2026-10-21.) */
export function legacyStandings(norms, trades, cy, out = outWallet) {
  const firstSale = new Map();
  for (const t of trades || []) { if (!(t.t >= cy.start && t.t <= cy.end)) continue; const k = t.seller + '|' + t.token, x = firstSale.get(k); if (x === undefined || t.t < x) firstSale.set(k, t.t); }
  const best = new Map();
  for (const n of norms || []) {
    if (!n.settled || n.viaToken || n.result !== 'PREDICTOR_WINS' || n.legs < 2 || LEGACY_BLOCKED.has(String(n.id).toLowerCase())) continue;
    const sa = n.settledAt; if (!sa || sa < cy.start || sa > cy.end || !(n.t >= cy.start && n.t <= cy.end)) continue;
    if (n.tokP) { const s = firstSale.get(n.predictor + '|' + n.tokP); if (s !== undefined && s < sa) continue; }
    if (!(n.stake >= 25)) continue;
    const m = (n.stake + n.cp) / n.stake, b = best.get(n.predictor);
    if (!b || m > b.m) best.set(n.predictor, { a: n.predictor, m, s: n.stake, p: n.stake + n.cp, id: n.id, l: n.legs });
  }
  return [...best.values()].sort((a, b) => b.m - a.m).map((x, i) => Object.assign(x, { r: i + 1 })).filter((x) => !out(x.a));
}
/** The four cycles as the snapshot keeps a competition (compactCompetition), with `bonus` (the token prizes by place),
 *  `legacy` (the cycle, for its app's link) and `weeks` (its app's "3-Week Competition") */
export function legacyCompetitions(norms, trades, out = outWallet) {
  const day = (t) => new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(t);
  return [0, 1, 2, 3].map((i) => {
    const cy = legacyCycle(i), rows = legacyStandings(norms, trades, cy, out), [unit, bonus] = LEGACY_BONUS[i];
    return {
      slug: 'legacy-cycle-' + i, title: i === 3 ? 'Monthly Competition' : 'Predict Leaderboard · ' + day(cy.start) + ' – ' + day(cy.end), label: 'Predict Leaderboard', legacy: i, weeks: Math.round((cy.end - cy.start) / (7 * 86400000)),
      start: cy.start, end: cy.end, payouts: LEGACY_PAYOUTS.slice(), unit: 'USD', bonus: { unit, payouts: bonus.slice() }, minStake: 25, minLegs: 2, rankBy: 'MULTIPLIER', noEarlySales: true,
      markets: null, entries: rows.length,
      standings: rows.slice(0, COMP_STANDINGS).map((x) => ({ r: x.r, a: x.a, m: Math.round(x.m * 1e4) / 1e4, p: round2(x.p), s: round2(x.s), id: x.id, l: x.l })),
    };
  });
}
/** A match (Meridian's cluster of the questions on one event) as the snapshot keeps it: name, start (ms), league, and the
 *  app's volume over 24 hours and 7 days (the mirrored markets', low-odds trading left out; the API answers at most two
 *  volume windows in one request). */
export const compactMatch = (p) => ({ n: p.name || null, t: p.startTime ? Date.parse(p.startTime) : null, lg: (p.teams || []).map((t) => t.league).find(Boolean) || null,
  v: { d1: numOr(p.d1), d7: numOr(p.d7) } });
// ---- Kalshi: the questions Meridian mirrors from Kalshi (since 13 Oct) as Kalshi has them. A browser on the site cannot
// ask Kalshi (its API answers 403 to other sites' pages), so the snapshot carries each one's state, result, prices and
// times (row.k), read by the market ticker in the question's source link (op_market_ticker) ----
export const KALSHI = 'https://api.elections.kalshi.com/trade-api/v2/markets';
const KALSHI_OLD = 'https://api.elections.kalshi.com/trade-api/v2/historical';
export const kalshiTicker = (src) => { const m = /[?&]op_market_ticker=([A-Za-z0-9._-]+)/.exec(String(src || '')); return m ? m[1].toUpperCase() : null; };
const kNum = (v) => { if (v == null || v === '') return null; const n = Number(v); return Number.isFinite(n) ? n : null; };
const kTime = (v) => { const t = Date.parse(v || ''); return Number.isFinite(t) ? t : null; };
/** A Kalshi market as the snapshot keeps it, empty fields left out: t ticker, st status (active, closed, determined,
 *  finalized…), r result (yes / no), sv settlement value (1, 0, 0.5 for a tie), p last price, b / a YES bid / ask, o the
 *  event's expected end (occurrence_datetime: a game's end, not its start), x expected expiration, c trading close,
 *  s settlement time, ru its main rule (300 characters at most). */
export function kalshiRow(m) {
  const o = { t: m.ticker || null, st: m.status || null, r: m.result || null, sv: kNum(m.settlement_value_dollars), p: kNum(m.last_price_dollars), b: kNum(m.yes_bid_dollars), a: kNum(m.yes_ask_dollars),
    o: kTime(m.occurrence_datetime), x: kTime(m.expected_expiration_time), c: kTime(m.close_time), s: kTime(m.settlement_ts), ru: m.rules_primary ? String(m.rules_primary).slice(0, 300) : null };
  for (const k of Object.keys(o)) if (o[k] == null) delete o[k];
  return o;
}
/** Each listed Kalshi question's market (row.k), 50 tickers a request. Returns how many were asked and read. */
export async function readKalshi(rows) {
  const by = new Map();
  for (const q of rows) { const t = kalshiTicker(q.src); if (!t) continue; if (!by.has(t)) by.set(t, []); by.get(t).push(q); }
  const tickers = Array.from(by.keys()); let read = 0;
  for (let i = 0; i < tickers.length; i += 50) {
    const chunk = tickers.slice(i, i + 50);
    const j = await getJson(KALSHI + '?limit=' + chunk.length + '&tickers=' + chunk.map(encodeURIComponent).join(','));
    for (const m of (j && j.markets) || []) { const qs = by.get(String(m.ticker || '').toUpperCase()); if (!qs) continue; const k = kalshiRow(m); for (const q of qs) q.k = k; read++; }
    if (i + 50 < tickers.length) await sleep(200);
  }
  return { asked: tickers.length, read };
}

export async function readMatches(evIds) {   // exported for a check against the live API
  const ids = Array.from(new Set((evIds || []).filter((x) => x != null && x !== '').map(String)));
  const out = dict(), win = (w) => `displayVolume(filter: {}, window: ${w}, excludeLowOdds: true)`;
  for (let i = 0; i < ids.length; i += P.PAGE) {
    const d = await P.gql(`query($ids: [String!]!, $n: Int!) { clustersConnection(first: $n, filter: { externalEventIds: $ids }) { nodes { preview { externalEventId name startTime teams { league } d1: ${win('TWENTY_FOUR_HOURS')} d7: ${win('SEVEN_DAYS')} } } } }`, { ids: ids.slice(i, i + P.PAGE), n: P.PAGE });
    for (const n of (d.clustersConnection && d.clustersConnection.nodes) || []) { const p = n && n.preview; if (p && p.externalEventId != null && p.name) out[String(p.externalEventId)] = compactMatch(p); }   // (some come without a name: nothing to show)
  }
  return out;
}
// Meridian's app's question list as it opens (its default view, hotFilter): questions not resolved yet, in every category
// but the price ones, the 15-minute up/down questions left out, a chance between 1 and 99 % (it hides the others until
// asked), a match's questions as one entry; sorted by the mirrored markets' volume over a window of its sort menu
// (Breaking 1H, Trending 4H, Hot 24H, its default, Top 7D), low-odds trading left out. As its code builds it (read
// 2026-10-21), with the groups it never lists (its disabledPredictGroups), its price categories and its first page of 15.
export const HOT_N = 15, HOT_HIDDEN_GROUPS = new Set([925, 926]), HOT_NO_CATS = new Set(['prices-crypto', 'prices-equity', 'prices-commodities']);
export const HOT_WINDOWS = {
  h1: { order: 'SIMILAR_MARKET_VOLUME_1H_FILTERED', filter: 'ONE_HOUR_FILTERED', cluster: 'ONE_HOUR', field: 'similarMarketVolumeFiltered1h' },
  h4: { order: 'SIMILAR_MARKET_VOLUME_4H_FILTERED', filter: 'FOUR_HOURS_FILTERED', cluster: 'FOUR_HOURS', field: 'similarMarketVolumeFiltered4h' },
  d1: { order: 'SIMILAR_MARKET_VOLUME_24H_FILTERED', filter: 'TWENTY_FOUR_HOURS_FILTERED', cluster: 'TWENTY_FOUR_HOURS', field: 'similarMarketVolumeFiltered24h' },
  d7: { order: 'SIMILAR_MARKET_VOLUME_7D_FILTERED', filter: 'SEVEN_DAYS_FILTERED', cluster: 'SEVEN_DAYS', field: 'similarMarketVolumeFiltered7d' },
};
export const hotFilter = (cats, win) => ({ categorySlugs: cats, resolutionStatus: 'UNRESOLVED', excludeTags: ['15 Minute Up/Down'], estimatedPrice: { gte: 0.01, lte: 0.99 }, similarMarketVolumeWindow: HOT_WINDOWS[win].filter, clustered: true });
/** Whether the app lists a group: one of its questions between 1 and 99 % (or without a price), or all of them settled */
const hotGroupShown = (cs) => cs.length > 0 && (cs.every((c) => c.settled) || cs.some((c) => { const p = c.estimatedPrice == null ? NaN : Number(c.estimatedPrice); return !Number.isFinite(p) || (p >= 0.01 && p <= 0.99); }));
/** A Hot list as the snapshot keeps it, in the app's order: a match (k 'm': its name, start, league and the API's volume
 *  of its questions over the window), a group (k 'g': its questions' volumes added up, every one of them, and how many)
 *  or a question (k 'c'), each with its category and match (ev). `nodes`: the list's nodes, a group's questions all read
 *  (the API pages them 25 at a time), their volume as `vol`. The groups the app does not list are left out. */
export function hotRows(nodes, hidden = HOT_HIDDEN_GROUPS) {
  const gid = (x) => (x == null ? null : Number(x)), ev = (x) => (x == null || x === '' ? null : String(x));
  return (nodes || []).filter(Boolean).map((n) => {
    if (n.__typename === 'ConditionGroupCluster') {
      const p = n.preview || {};
      if (!p.name || hidden.has(gid(p.anchorGroup && p.anchorGroup.groupId))) return null;
      return { k: 'm', id: ev(p.externalEventId), q: p.name, cat: p.category ? p.category.name : null, ev: ev(p.externalEventId), t: p.startTime ? Date.parse(p.startTime) : null, lg: (p.teams || []).map((t) => t && t.league).find(Boolean) || null, v: round2(Number(p.vol) || 0) };
    }
    if (n.__typename === 'ConditionGroup') {
      const cs = (n.conditions && n.conditions.nodes) || [];
      if (hidden.has(gid(n.groupId)) || !hotGroupShown(cs)) return null;
      return { k: 'g', id: String(n.groupId), q: n.name, cat: n.category ? n.category.name : null, ev: ev(n.externalEventId), v: round2(cs.reduce((s, c) => s + (Number(c.vol) || 0), 0)), n: cs.length };
    }
    if (n.__typename === 'Condition') {
      if (hidden.has(gid(n.conditionGroup && n.conditionGroup.groupId))) return null;
      return { k: 'c', id: n.conditionId, q: n.question, cat: n.category ? n.category.name : null, ev: ev(n.conditionGroup && n.conditionGroup.externalEventId), v: round2(Number(n.vol) || 0) };
    }
    return null;
  }).filter(Boolean);
}
/** Meridian stake by group and by match (the questions sharing an event id), each prediction once however many of its
 *  legs are in it: { g: { groupId: USDe }, ev: { eventId: USDe } }; `qOf` maps a question id to its listed row (g, ev).
 *  A question's own sw counts a combo on every question it includes, so adding those up would count it twice. */
export function stakeByGroup(norms, qOf) {
  const g = dict(), ev = dict();
  for (const n of norms || []) {
    const gs = new Set(), es = new Set();
    for (const k of n.picks || []) { const q = qOf.get(k.id); if (!q) continue; if (q.g != null) gs.add(String(q.g)); if (q.ev != null) es.add(String(q.ev)); }
    for (const x of gs) g[x] = (g[x] || 0) + n.stake;
    for (const x of es) ev[x] = (ev[x] || 0) + n.stake;
  }
  return { g, ev };
}
/** The Hot lists' rows with mw, the stake placed through Meridian on the question (`swOf`), the group or the match
 *  (stakeByGroup), where there is any; `stakes` marks a snapshot that has them */
export function hotStakes(hot, swOf, by) {
  for (const w of Object.keys(HOT_WINDOWS)) for (const r of (hot && hot[w]) || []) { const v = r.k === 'g' ? by.g[r.id] : r.k === 'm' ? by.ev[r.ev] : swOf(r.id); if (v > 0) r.mw = round2(v); }
  if (hot) hot.stakes = true;
  return hot;
}
/** One list (a key of HOT_WINDOWS): its first page, then the rest of each group's questions the way the app reads them
 *  (the same request again from the group's cursor) */
async function readHotList(cats, win) {
  const w = HOT_WINDOWS[win], f = hotFilter(cats, win);
  const query = `query($f: QuestionFilter!, $n: Int!, $gca: String) { questions(first: $n, filter: $f, orderBy: { field: ${w.order}, direction: DESC }) { edges { node { __typename
    ... on Condition { conditionId question vol: ${w.field} category { name } conditionGroup { groupId externalEventId } }
    ... on ConditionGroup { groupId name externalEventId category { name } conditions(first: 25, after: $gca) { nodes { vol: ${w.field} estimatedPrice settled } pageInfo { hasNextPage endCursor } } }
    ... on ConditionGroupCluster { preview { name externalEventId startTime category { name } anchorGroup { groupId } teams { league } vol: displayVolume(filter: $f, window: ${w.cluster}, excludeLowOdds: true) } } } } } }`;
  const nodesOf = (d) => ((d.questions && d.questions.edges) || []).map((e) => e && e.node).filter(Boolean);
  const nodes = nodesOf(await P.gql(query, { f, n: HOT_N }));
  for (const g of nodes) {
    if (g.__typename !== 'ConditionGroup' || !g.conditions) continue;
    let pi = g.conditions.pageInfo || {}, pages = 0;
    while (pi.hasNextPage && pi.endCursor && pages++ < 8) {
      const again = nodesOf(await P.gql(query, { f, n: HOT_N, gca: pi.endCursor })).find((x) => x.__typename === 'ConditionGroup' && String(x.groupId) === String(g.groupId));
      if (!again || !again.conditions) break;
      g.conditions.nodes = (g.conditions.nodes || []).concat(again.conditions.nodes || []); pi = again.conditions.pageInfo || {};
    }
  }
  return hotRows(nodes);
}
/** All four lists; one that fails is left out (its tab with it) and the others kept: on 2026-10-21 18:13 CEST one
 *  timeout cost the snapshot every list. Throws only when none could be read. */
export async function readHot() {   // exported for a check against the live API
  const cats = ((await P.gql('{ categories(first: 25) { nodes { slug } } }')).categories.nodes || []).map((c) => c.slug).filter((s) => s && !HOT_NO_CATS.has(s));
  const out = { at: Date.now() }, failed = [];
  for (const win of Object.keys(HOT_WINDOWS)) { try { out[win] = await readHotList(cats, win); } catch (e) { failed.push(win + ': ' + e.message); } }
  if (failed.length === Object.keys(HOT_WINDOWS).length) throw new Error(failed.join('; '));
  if (failed.length) console.warn('  predict: Hot lists left out (' + failed.join('; ') + ')');
  return out;
}
async function readTags() {
  const d = await P.gql('{ tags(first: 20, orderBy: { field: CONDITION_COUNT, direction: DESC }) { nodes { name } } }');
  return ((d.tags && d.tags.nodes) || []).map((t) => t.name).filter(Boolean);
}

// ---------------------------------------------------------------- wallets' cash
// Each wallet's deposits and withdrawals on Meridian's chain as its app lists them (collateralTransfers without the
// protocol's own) and its cash balance day by day (collateralBalanceHistory), kept in a cache beside the price cache. A
// build reads the wallets never read (the most recently active first), then those active since their last read, then
// those not read for a day (a tax report of a period that has ended is complete once its wallet was read after it), within a request budget; the rest wait for a later build.
const cashFile = path.join(path.dirname(cacheFile), 'predict-cash.json');
export const CASH_BUDGET = 240, CASH_PAGES = 40, CASH_STALE_MS = 86400000;   // 40 pages: 1,000 transfers (8 cut them at 200 unsaid)
/** The wallets a build reads, in order: `active` maps each wallet to its last activity (ms), `cache` holds what was read. */
export function cashPlan(active, cache, now, max) {
  const never = [], since = [], stale = [];
  for (const [a, t] of Object.entries(active)) {
    const c = cache[a];
    if (!c) never.push([a, t]); else if (t > c.at) since.push([a, t]); else if (now - c.at > CASH_STALE_MS) stale.push([a, t]);
  }
  const by = (x, y) => y[1] - x[1];
  return never.sort(by).concat(since.sort(by), stale.sort(by)).slice(0, max).map((x) => x[0]);
}
/** A wallet's transfers as its file keeps them, newest first: [ms, USDe (+ in, − out), the other address, tx]. */
export function cashTransfers(nodes, addr) {
  return (nodes || []).map((x) => {
    const from = String(x.from || '').toLowerCase(), to = String(x.to || '').toLowerCase(), v = round2(P.usd(x.value)), out = from === addr;
    return [Date.parse(x.timestamp), out ? -v : v, out ? to : from, x.transactionHash || null];
  }).filter((x) => x[0] && x[1]).sort((a, b) => b[0] - a[0]);
}
/** Its balance day by day, oldest first: [ms, USDe], from `from` on (the history runs back as far as it is paged, at 0
 *  before the wallet had anything) and from the day before its first balance that is not 0. */
export const cashBalances = (nodes, from = 0, trim = true) => {
  const list = (nodes || []).map((x) => [Date.parse(x.timestamp), round2(P.usd(x.amount))]).filter((x) => x[0] && x[0] >= from).sort((a, b) => a[0] - b[0]);
  if (!trim) return list;   // a read of the latest days only, to merge into the kept ones (mergeBalances): its zeros are real
  const i = list.findIndex((x) => x[1] !== 0);
  return i < 0 ? [] : list.slice(Math.max(0, i - 1));
};
/** A wallet's transfers as published: the other address of one with a wallet the site leaves out is blanked (null), so a
 *  listed wallet's file never names it under "From / to" (the cache keeps it as read) */
export const publicCash = (xf, out = outWallet) => (xf || []).map((x) => (x[2] && isAddr(x[2]) && out(x[2]) ? [x[0], x[1], null, x[3]] : x));
/** The transfers read since a wallet's last read merged into the kept ones: newest first, each once */
export function mergeTransfers(fresh, kept) {
  const seen = new Set(), out = [];
  for (const x of (fresh || []).concat(kept || [])) { const k = x[0] + '|' + x[1] + '|' + (x[3] || ''); if (seen.has(k)) continue; seen.add(k); out.push(x); }
  return out.sort((a, b) => b[0] - a[0]);
}
/** Its daily balances: the kept ones, each day the fresh read covers taken from it; oldest first */
export function mergeBalances(fresh, kept) {
  // the API's daily buckets end at the moment of each request (22:50:14 one read, 22:51:20 the next), so a fresh read never
  // matched the kept days by time and added a new set at each read (14 points on one day for a maker). The kept ones from
  // the fresh read's first day on are replaced by it; before that one point a UTC day is kept (its last), which also thins
  // out what earlier builds piled up
  const f = (fresh || []).slice().sort((a, b) => a[0] - b[0]); const from = f.length ? Math.floor(f[0][0] / 86400000) * 86400000 : Infinity;   // the fresh read's first UTC day
  const day = new Map();
  for (const x of kept || []) { if (!(x[0] < from)) continue; const k = Math.floor(x[0] / 86400000); const cur = day.get(k); if (!cur || x[0] > cur[0]) day.set(k, x); }
  return Array.from(day.values()).concat(f).sort((a, b) => a[0] - b[0]);
}
/** Where a wallet's balance history needs reading back to: two days before its first activity or transfer, not before
 *  the exchange's start. */
export const cashFrom = (first, xf) => { const t = Math.min(first || Infinity, ...(xf || []).map((x) => x[0])); return Number.isFinite(t) ? Math.max(P.EXCHANGE_START_SEC * 1000, t - 2 * 86400000) : P.EXCHANGE_START_SEC * 1000; };
/**
 * One wallet, at most `budget` requests; `first` its first prediction or trade (ms). With `kept`, an entry an earlier build
 * read in full (v 2), only what is newer is read and merged in: the transfers back to a day before the newest kept one,
 * the balances back to two days before the last kept day. cut: the budget ran out before what was needed (read again
 * later). more: there were more than CASH_PAGES pages of transfers, so the oldest are not in the list (the page says so).
 */
async function readCashOf(addr, budget, first, kept) {
  let used = 0;
  const all = async (q, pick, stop) => {
    const nodes = []; let after = null, pages = 0;
    do {
      used++; const c = pick(await P.gql(q, { a: addr, c: P.CHAIN, first: P.PAGE, after })) || {}; const got = c.nodes || [];
      nodes.push(...got); pages++; after = c.pageInfo && c.pageInfo.hasNextPage ? c.pageInfo.endCursor : null;
      if (stop && got.length && stop(got[got.length - 1])) after = null;   // the page reached back far enough
    } while (after && pages < CASH_PAGES && used < budget);
    return { nodes, cut: !!after && pages < CASH_PAGES, capped: !!after && pages >= CASH_PAGES };
  };
  const inc = !!(kept && kept.v === 2 && Array.isArray(kept.xf) && Array.isArray(kept.bh));
  const newest = inc && kept.xf.length ? kept.xf[0][0] : null;
  const xf = await all('query($a: Address!, $c: Int, $first: Int!, $after: String) { collateralTransfers(first: $first, after: $after, filter: { account: $a, chainId: $c, excludeProtocol: true }, orderBy: { field: TIMESTAMP, direction: DESC }) { pageInfo { hasNextPage endCursor } nodes { from to timestamp transactionHash value } } }', (d) => d.collateralTransfers, newest ? (x) => Date.parse(x.timestamp) < newest - 86400000 : null);
  // more new transfers than CASH_PAGES pages since the last read leave a gap before the kept ones: this read stands alone
  const merge = inc && !xf.capped;
  const fresh = cashTransfers(xf.nodes, addr), transfers = merge ? mergeTransfers(fresh, kept.xf) : fresh, from = cashFrom(first, transfers);
  const lastDay = merge && kept.bh.length ? kept.bh[kept.bh.length - 1][0] : null, since = lastDay ? Math.max(from, lastDay - 2 * 86400000) : from;
  const bh = xf.cut ? { nodes: [], cut: true } : await all('query($a: Address!, $c: Int, $first: Int!, $after: String) { account(address: $a, chainId: $c) { collateralBalanceHistory(first: $first, after: $after, intervalSeconds: 86400) { pageInfo { hasNextPage endCursor } nodes { timestamp amount } } } }', (d) => d.account && d.account.collateralBalanceHistory, (x) => Date.parse(x.timestamp) < since);
  const balances = lastDay ? mergeBalances(cashBalances(bh.nodes, since, false), kept.bh) : cashBalances(bh.nodes, from);
  return { used, cut: xf.cut || bh.cut, entry: { v: 2, at: Date.now(), xf: transfers, bh: balances, more: xf.capped || (merge && kept.more) || undefined } };
}
/** { cache: every wallet's cash as last read, failed: why, when not one of the wallets asked now could be read } */
async function readCash(active, first) {
  let cache = dict(), failed = null;
  try { Object.assign(cache, JSON.parse(fs.readFileSync(cashFile, 'utf8')).w || {}); } catch (_) {}
  let used = 0, read = 0;
  for (const a of cashPlan(active, cache, Date.now(), CASH_BUDGET)) {
    if (used >= CASH_BUDGET) break;
    try { const r = await readCashOf(a, CASH_BUDGET - used, first[a], cache[a]); used += r.used; if (!r.cut) { cache[a] = r.entry; read++; } }
    catch (e) { used++; failed = e; console.warn('  predict: the cash of', a, 'failed:', e.message); }
  }
  try { writeAtomic(cashFile, JSON.stringify({ v: 1, w: cache })); }
  catch (e) { console.warn('  predict: the cash cache was not saved:', e.message); }
  console.log(`  predict: cash of ${read} wallets read (${used} requests), ${Object.keys(cache).length} kept, ${cashPlan(active, cache, Date.now(), Infinity).length} left for later builds`);
  return { cache, failed: read ? null : failed };
}

// ---------------------------------------------------------------- payouts
// When each win's money arrived: anyone can settle a prediction, and the protocol's contract (P.ESCROW) pays when its winner
// claims, so the contract's own transfers date the wins (P.matchPayouts; the tax center's claim basis). The API lists them
// newest first with the stakes that went in: some 1,930 pages by 24 Dec 2026. A build reads what is new since the last one,
// then goes on with the older ones where the last build stopped, PAYOUT_PAGES pages in all; kept beside the price cache.
const payoutFile = path.join(path.dirname(cacheFile), 'predict-payouts.json');
export const PAYOUT_PAGES = 150;
/** The payouts among the contract's transfers: [ms, winner, USDe, tx]. */
export const payoutRows = (nodes, out = outWallet) => (nodes || []).filter((x) => String(x.from || '').toLowerCase() === P.ESCROW)
  .map((x) => [Date.parse(x.timestamp), String(x.to || '').toLowerCase(), Math.round(P.usd(x.value) * 1e6) / 1e6, x.transactionHash || null]).filter((r) => r[0] && r[2] > 0 && !out(r[1]));
/**
 * The payouts kept so far (kept: {v, to, from (ms: every one between the two is in rows), cursor (where the older ones go
 * on), done (nothing older is left), rows}, null at first) with at most `pages` more pages of the list. page(cursor) →
 * {nodes, next}. Returns {state, error}: a read that fails leaves what is whole (state) and says so.
 */
export async function readPayouts(page, kept, pages = PAYOUT_PAGES, out = outWallet) {
  const old = kept && kept.v === 1 && Array.isArray(kept.rows) && kept.to > 0 ? kept : null, launch = P.LAUNCH_SEC * 1000;
  let left = pages, error = null, st = { v: 1, to: 0, from: 0, cursor: null, done: false, rows: [] };
  const next = async () => {
    left--; const p = await page(st.cursor), at = (p.nodes || []).map((x) => Date.parse(x.timestamp)).filter(Boolean);
    if (at.length) { if (!st.to) st.to = at[0]; st.from = at[at.length - 1]; }
    st.rows.push(...payoutRows(p.nodes, out)); st.cursor = p.next || null; st.done = !p.next || (st.from > 0 && st.from < launch);
  };
  // the newest ones, back to an hour before the last build's newest (one the API lists late is still found)
  const met = () => !!old && st.from > 0 && st.from < old.to - 3600000;
  try { while (left > 0 && !st.done && !met()) await next(); } catch (e) { error = e; }
  // (what a read cut off cannot join to the kept ones is dropped: the next build reads it again; more new ones than a build
  // reads start the list anew, and so do those that reach further back than the kept ones, of a build that failed early:
  // joined, what lies between the two would be read again from the kept cursor and stand in the list twice)
  if (old && !st.done && (met() || error)) st = !met() ? old : st.from < old.from ? st : Object.assign({}, old, { to: st.to, rows: st.rows.filter((r) => r[0] > st.from).concat(old.rows.filter((r) => r[0] <= st.from)) });
  try { while (left > 0 && !st.done && !error) await next(); } catch (e) { error = e; }
  return { state: st.to ? st : null, error };
}
/** One page of the contract's transfers (no totalCount: the API takes 20 s to count them). */
export async function payoutPage(after) {
  const c = (await P.gql('query($a: Address!, $c: Int, $first: Int!, $after: String) { collateralTransfers(first: $first, after: $after, filter: { account: $a, chainId: $c }, orderBy: { field: TIMESTAMP, direction: DESC }) { pageInfo { hasNextPage endCursor } nodes { from to timestamp transactionHash value } } }', { a: P.ESCROW, c: P.CHAIN, first: P.PAGE, after: after || null })).collateralTransfers;
  return { nodes: c.nodes, next: c.pageInfo.hasNextPage ? c.pageInfo.endCursor : null };
}
async function attachPayouts(norms, trades) {
  let kept = null; try { kept = JSON.parse(fs.readFileSync(payoutFile, 'utf8')); } catch (_) {}
  const { state, error } = await readPayouts(payoutPage, kept);
  if (state) {
    try { writeAtomic(payoutFile, JSON.stringify(state)); } catch (e) { console.warn('  predict: the payout cache was not saved:', e.message); }
    // a wallet that traded a pick configuration's tokens is paid for its balance, not for its pots (rd dates those)
    const traded = new Set(); for (const t of trades || []) if (t.pc) for (const a of [t.seller, t.buyer]) traded.add(a + '|' + String(t.pc).toLowerCase());
    const r = P.matchPayouts(norms, state.rows, { from: state.done ? 0 : state.from, traded: (w, pc) => traded.has(w + '|' + pc) });
    console.log(`  predict: ${state.rows.length} payouts kept, from ${new Date(state.from).toISOString().slice(0, 10)} on${state.done ? '' : ' (the older ones in later builds)'}: of ${r.wins} wins since then ${r.same} paid by the transaction that settled them, ${r.later} by a later one, ${r.none} not found`);
  }
  if (error) throw error;
}

// ---------------------------------------------------------------- Predict
/** A build's predictions when it reads only what can have changed: the settled ones kept from the last build (`kept`, by
 *  id: a settled prediction's own fields do not change any more) under those read now (`fresh`, which win). Raw nodes,
 *  newest first, each once. */
export function mergeRaw(kept, fresh) {
  const byId = new Map(Object.entries(kept || {}));
  // a fresh copy wins, except an unsettled one over a settled kept one: an indexer resyncing shows settled predictions as
  // open for a while, and taking that copy dropped the prediction from the next build's kept ones until the full read
  for (const x of fresh || []) if (x && x.predictionId) { const k = byId.get(x.predictionId); if (k && k.settled && !x.settled) continue; byId.set(x.predictionId, x); }
  return Array.from(byId.values()).sort((x, y) => P.sec(y.createdAt) - P.sec(x.createdAt) || (x.predictionId < y.predictionId ? -1 : x.predictionId > y.predictionId ? 1 : 0));   // same second: by id
}
/** The settled ones of a build's predictions, by id: the next build's `kept` */
export const settledRaw = (raw) => { const o = dict(); for (const x of raw || []) if (x && x.settled && x.predictionId) o[x.predictionId] = x; return o; };
/** The pick configurations that only the bets in `more` are on, none of the predictions listed (norms): no file names one.
 *  Lower-case ids. */
export function unlistedPicks(norms, more) {
  const pc = (n) => String(n.pc || '').toLowerCase(), listed = new Set(norms.map(pc));
  return new Set(more.map(pc).filter((k) => k && !listed.has(k)));
}
/** What a wallet's file says of every prediction of its role (list: as the bettor, or mk: as the maker), for a page that
 *  cannot add them up itself: {curve (its cumulative PnL), daily ([UTC day, its stakes])}. A maker's curve has one point
 *  per UTC day, as the exchange's account history. */
export function roleHistory(list, trades, addr, mk) {
  const curve = KC.curveFromPredictions(list, trades || [], addr, { byDay: mk }), d = {};
  for (const n of list) { const k = Math.floor(n.t / 864e5) * 864e5; d[k] = (d[k] || 0) + (mk ? n.cp : n.stake); }
  return { curve: curve && curve.length >= 2 ? curve : undefined, daily: Object.entries(d).map(([t, v]) => [Number(t), Math.round(v * 100) / 100]).sort((a, b) => a[0] - b[0]) };
}
/** The raw cache's format. 2: each prediction with who paid part of its stake (P.F.prediction's sponsorship) */
export const RAW_V = 2;
/** The raw cache as read, or null when a build cannot add to it: none, or one of another format (one from before the
 *  sponsorship was asked for would count sponsored stakes as the bettors' own), so everything is read again, once */
export const usableRaw = (j) => (j && j.v === RAW_V && j.nodes && typeof j.nodes === 'object' ? j : null);
/** Whether a build reads every prediction: forced (--full, a test run), no cache, or the first build of a UTC day from
 *  03:00 on (once a day, so what the kept ones carry of their legs is never more than a day old) */
export const fullRead = (cache, now, force) => !!force || !cache || !cache.at || (new Date(now).getUTCHours() >= 3 && new Date(cache.full || 0).toISOString().slice(0, 10) !== new Date(now).toISOString().slice(0, 10));
// ---------- the site's PnL against the exchange's ----------
// Every build compares the PnL the site shows with the exchange's own account history (statsHistory) for a few wallets:
// every market maker, the bettors with the largest results and the largest sponsored stakes, and a few more by turns, so
// that every wallet has been looked at after some days. A way of counting that parts from the exchange's shows there first.
export const CHECK = { tolerance: 0.05, top: 2, turns: 4, makerDays: 40, maxDays: 365, atOnce: 4, readMs: 6000, allMs: 30000 };
/** The wallets a build compares. rows: [{address, pnl, sponsored, maker (a market maker: compared every time)}]; from: the
 *  last wallet the build before took by turns (they go in address order). Returns {list, next (this build's last one)}. */
export function checkPlan(rows, from, { top = CHECK.top, turns = CHECK.turns } = {}) {
  const list = rows.filter((r) => r.maker).map((r) => r.address), rest = rows.filter((r) => !r.maker);
  const most = (f) => list.push(...rest.filter((r) => f(r) > 0 && !list.includes(r.address)).sort((a, b) => f(b) - f(a) || (a.address < b.address ? -1 : 1)).slice(0, top).map((r) => r.address));
  most((r) => Math.abs(r.pnl || 0)); most((r) => r.sponsored || 0);
  const order = rest.map((r) => r.address).sort(), start = Math.max(0, order.findIndex((a) => a > (from || '')));   // past the last one: from the first again
  let next = from || null, left = turns;
  for (let i = 0; i < order.length && left > 0; i++) { const a = order[(start + i) % order.length]; if (list.includes(a)) continue; list.push(a); next = a; left--; }
  return { list, next };
}
/** The requests for a wallet's daily buckets (UTC days) from fromSec to toSec, at most `days` in each: [[gte, lte], …] in
 *  unix seconds. The exchange refuses more than 365, and a large maker's take it seconds: fewer at a time there. */
export function checkWindows(fromSec, toSec, days) {
  const out = [], step = days * 86400;
  for (let a = Math.floor(fromSec / 86400) * 86400; a <= toSec; a += step) out.push([a, Math.min(a + step - 1, toSec)]);
  return out;
}
/** The instants, besides now, at which the two must differ as well: the last two UTC midnights at least six hours before
 *  the predictions were read (ms). What was decided between the two reads, or reaches the exchange's account history
 *  late, is after them, so it raises no alarm; a wrong way of counting shows at all of them. */
export const checkCuts = (readStart) => { const d = Math.floor((readStart - 6 * 3600000) / 86400000) * 86400000; return [d, d - 86400000]; };
/** Whether a wallet's PnL is off: site (what its rows show), results (P.datedResults), days (the exchange's buckets: [{t,
 *  pnl}]). null, or {site, exchange} as they stand now where they differ now and at every cut. */
export function pnlOff(site, results, days, cuts, tolerance = CHECK.tolerance) {
  const sum = (list, f) => list.reduce((a, x) => a + (f(x) ? x.pnl : 0), 0), exchange = sum(days, () => true);
  if (!(Math.abs(site - exchange) > tolerance)) return null;
  return cuts.every((t) => Math.abs(site - sum(results, (x) => x.t >= t) - sum(days, (x) => x.t < t)) > tolerance) ? { site: Math.round(site * 100) / 100, exchange: Math.round(exchange * 100) / 100 } : null;
}
/** Compares the wallets with the exchange: [{address, site, results, days (buckets per request)}]; read(address, gte, lte)
 *  → its daily buckets. At most `atOnce` requests at a time, of one wallet one after another (four of the largest maker's
 *  at once ran into the time limit, in turn each takes one to three seconds), a failed one once more, and `allMs` in all,
 *  whatever a request does; a wallet not read whole by then is not compared, and named to `missed`. Never throws.
 *  Returns {at, checked, off: [{address, site, exchange}]}. */
export async function exchangeCheck(wallets, read, { cuts, from = P.LAUNCH_SEC, now = Date.now(), atOnce = CHECK.atOnce, allMs = CHECK.allMs, tolerance = CHECK.tolerance, missed = () => {} } = {}) {
  const todo = wallets.slice(), got = new Map();
  let over = false, timer;
  const days = async (w, a, b) => { const d = await read(w.address, a, b); if (!Array.isArray(d) || !d.every((x) => Number.isFinite(x.t) && Number.isFinite(x.pnl))) throw new Error('no account history'); return d; };
  const lane = async () => {
    while (!over && todo.length) {
      const w = todo.shift(), all = [];
      try {
        for (const [a, b] of checkWindows(from, Math.floor(now / 1000), w.days)) all.push(...await days(w, a, b).catch((e) => { if (over) throw e; return days(w, a, b); }));
        if (!over) got.set(w, all);
      } catch (_) { /* not read: not compared */ }
    }
  };
  await Promise.race([Promise.all(Array.from({ length: atOnce }, lane)), new Promise((r) => { timer = setTimeout(r, allMs); })]);
  over = true; clearTimeout(timer);
  const done = wallets.filter((w) => got.has(w)); if (done.length < wallets.length) missed(wallets.filter((w) => !got.has(w)).map((w) => w.address));
  const off = done.map((w) => { const d = pnlOff(w.site, w.results, got.get(w), cuts, tolerance); return d ? Object.assign({ address: w.address }, d) : null; }).filter(Boolean);
  return { at: now, checked: done.length, off };
}
/** A wallet's daily PnL at the exchange between two unix seconds */
async function readPnlDays(address, gte, lte) {
  const d = await P.gql('query Check($a: Address!, $from: Int, $to: Int) { account(address: $a) { statsHistory(interval: DAY, filter: { timestamp: { gte: $from, lte: $to } }) { nodes { timestamp realizedPnl } } } }', { a: address, from: gte, to: lte }, { retry: false, signal: AbortSignal.timeout(CHECK.readMs) });
  return d.account.statsHistory.nodes.map((x) => ({ t: x.timestamp * 1000, pnl: P.usd(x.realizedPnl) }));
}
/** The check of a build: agg (P.aggregate), every prediction it counted (all), the trades, the wallets not to compare
 *  (skip) and when the predictions were read. */
async function checkExchange(agg, all, trades, skip, readStart) {
  const rows = new Map(), row = (r) => rows.get(r.address) || rows.set(r.address, { address: r.address, pnl: 0, sponsored: 0, maker: false }).get(r.address);
  for (const r of agg.bettors) { const x = row(r); x.pnl += r.pnl; x.sponsored = r.sponsored || 0; }
  for (const r of agg.makers) { const x = row(r); x.pnl += r.pnl; x.maker = P.isMarketMaker(r.n); }
  const plan = checkPlan(Array.from(rows.values()).filter((r) => !skip.has(r.address)), readCache().checkedLast);
  const wallets = plan.list.map((a) => ({ address: a, site: rows.get(a).pnl, days: rows.get(a).maker ? CHECK.makerDays : CHECK.maxDays, results: P.datedResults(all.filter((n) => n.predictor === a || n.counterparty === a), trades, a) }));
  let missed = [];
  const res = await exchangeCheck(wallets, readPnlDays, { cuts: checkCuts(readStart), missed: (list) => { missed = list; } });
  if (plan.next) updateCache({ checkedLast: plan.next });
  console.log(`  predict: PnL compared with the exchange's for ${res.checked} of ${wallets.length} wallets, ${res.off.length} off` + (missed.length ? `; no answer for ${missed.map((a) => a.slice(0, 8)).join(', ')}` : ''));
  return res;
}
/** How many predictions a read may lack against the exchange's count without being called incomplete: some arrive while it
 *  is read, some the API files late */
const MISSING_OK = 10;
/** How many questions of settled bets the question list holds beside those with money on them. A number of their own: the
 *  open ones took up more of a common 1,200 every month and left the settled ones a few days */
const SETTLED_QUESTIONS = 1000;
async function buildPredict() {
  const t0 = Date.now();
  const toSec = Math.floor(Date.now() / 1000);
  P.minIntervalMs = 330;                       // ≈180 requests/min, under the API's 200/min per IP
  P.strict = true;                             // a partial answer (errors beside data) fails rather than being published
  // the parts this build left out or carried over, each logged where it failed: predict-status.json's health.failed
  const failed = [];
  const lost = (part, e, what) => { failed.push(part); console.warn('predict: ' + what + ':', e && e.message); };
  // the last snapshot this machine published (the kit keeps a copy in the clone's data/): what a failed read carries over
  const prevSnap = (() => { for (const p of [path.join(outDir, 'predict.json'), path.join(root, 'data', 'predict.json')]) { try { const j = JSON.parse(fs.readFileSync(p, 'utf8')); if (j && j.agg) return j; } catch (_) {} } return null; })();
  // sanity probe first so a blocked runner fails loudly with the real reason
  const probe = await P.predictionsCount();
  console.log(`  predict: API reachable, ${probe} predictions in total`);
  // the API also counts launch-day test predictions (no questions attached) that it files before LAUNCH_SEC; they are left out
  let preLaunch = 0, preLaunchOk = true; try { preLaunch = await P.predictionsCount({ createdAt: { lte: P.LAUNCH_SEC - 1 } }); } catch (e) { preLaunchOk = false; console.warn('predict: pre-launch count failed', e.message); }
  let lastLog = 0;
  const limit = args.includes('--limit') ? Number(args[args.indexOf('--limit') + 1]) : 0;   // testing: a page per window only
  // Only what can have changed is read (mergeRaw): the open predictions and those settled since the last build; the ones
  // settled before come from data/cache/predict-raw.json. Everything is read once a day (fullRead: the first build from
  // 03:00 UTC, --full, or without that cache), which also refreshes what the settled ones carry of their legs (a lost
  // combo's other legs keep resolving after it is settled).
  const rawFile = path.join(path.dirname(cacheFile), 'predict-raw.json');
  const rawCache = (() => { try { return usableRaw(JSON.parse(fs.readFileSync(rawFile, 'utf8'))); } catch (_) { return null; } })();
  const readStart = Date.now(); let full = fullRead(rawCache, readStart, !!limit || flag('full'));
  const win = { toSec, concurrency: 4, maxPagesPerWindow: limit ? 1 : 600, onProgress: (n) => { if (Date.now() - lastLog > 10000) { lastLog = Date.now(); console.log(`  predict: ${n} predictions so far (${P.stats.requests} requests, ${P.stats.retries} retries)`); } } };
  const readAll = () => P.predictionsWindowed(Object.assign({ fromSec: P.LAUNCH_SEC, windows: 24 }, win));
  let raw;
  if (full) raw = await readAll();
  else {
    const open = await P.predictionsWindowed(Object.assign({ fromSec: P.LAUNCH_SEC, windows: 8, baseFilter: { settled: false } }, win));
    const since = await P.predictionsWindowed(Object.assign({ fromSec: P.LAUNCH_SEC, windows: 2, baseFilter: { settledAt: { gte: Math.floor((rawCache.at - 3600000) / 1000) } } }, win));
    // the later read last: a prediction in both is taken as `since` saw it (the last copy wins in mergeRaw)
    raw = mergeRaw(rawCache.nodes, open.concat(since)); raw.truncated = open.truncated || since.truncated;
    console.log(`  predict: ${open.length} open and ${since.length} newly settled predictions read, ${Object.keys(rawCache.nodes).length} settled ones from the last build (everything again from ${rawCache.full ? 'the next day\'s first build after 03:00 UTC' : 'the next build'})`);
  }
  // a prediction that settled while the indexer lagged (its settledAt older than the last read − 1 h) is in neither read,
  // nor among the kept ones (it was open then): fewer than the API counts, beyond what the last full read already lacked,
  // reads everything now rather than publish without them until the next day's full read
  const short = () => probe - preLaunch - raw.length;
  if (!full && !limit && preLaunchOk && short() > ((rawCache && rawCache.short) || 0) + MISSING_OK) { console.warn(`  predict: ${short()} fewer predictions than the API counts after reading only what changed: reading everything again`); raw = await readAll(); full = true; }
  // a full read that lacks some is made once more, and what either of the two saw counts (the indexer was behind, or a page came short)
  if (full && !limit && preLaunchOk && short() > MISSING_OK) { console.warn(`  predict: ${short()} fewer predictions than the API counts after reading everything: once more`); const was = raw, again = await readAll(); raw = mergeRaw({}, was.concat(again)); raw.truncated = was.truncated || again.truncated; }
  // still missing: published (a count that stays off must not stop every build), counted, and named beyond a few
  const missing = limit || !preLaunchOk ? null : Math.max(0, short());
  if (missing > MISSING_OK) lost('predictions', new Error(`${missing} of ${probe - preLaunch}`), 'predictions the exchange counts are missing');
  // an incomplete history would publish wrong totals for everyone: better no new snapshot (the previous one stays live)
  if (raw.truncated && !limit) { console.error('predict: a time window hit its page cap, so the history is incomplete; not writing a snapshot (raise windows or maxPagesPerWindow)'); process.exit(1); }
  // a prediction whose predictor or counterparty is not an address is left out whole, so every wallet the aggregates list
  // has its file (the publish step checks that, and that the count stays close to the API's)
  // a left-out wallet's bets (P.EXCLUDED) are not in any file the site reads
  // every prediction the API counts was read (left-out wallets' included: they leave below): the kit refuses a build
  // that is not (predict-status.json health.complete), as after an indexer resync
  const complete = !!limit || raw.length >= 0.98 * (probe - preLaunch);
  const read = (limit ? raw.slice(0, limit) : raw).map(P.norm);
  const all = read.filter((n) => !P.excluded(n));
  const norms = all.filter((n) => [n.predictor, n.counterparty].filter(keepWallet).length === 2);   // both checked: both logged
  const dropped = all.length - norms.length;
  // a claim pays every prediction the wallet holds on that token, the API flags one: the others count as claimed with it
  // (before attachDecidedAt, whose dates are never after the claim)
  console.log('  predict: ' + P.markTokenClaims(norms) + ' decided predictions paid by a claim on the same token');
  // a maker's totals count every bet it took, as the exchange does (claims marked on copies: norms stay as they are)
  const taken = read.filter((n) => P.excluded(n) && !P.selfMatch(n) && isAddr(n.predictor) && isAddr(n.counterparty));
  if (taken.length) P.markTokenClaims(norms.map((n) => Object.assign({}, n)).concat(taken));
  // each prediction's legs in the API's order as read (P.norm sorts them): what prices kept by position were stored in
  const apiOrder = new Map(raw.map((x) => [x && x.predictionId, ((x && x.pickConfig && x.pickConfig.picks) || []).map((k) => k.conditionId)]));
  // (a cache that lost its prices lost the questions' Kalshi markets too: all are looked up now, not some a build, as a combo
  // whose match is not known is in neither vig figure)
  const restored = await restorePrices(norms);
  try {
    const why = await attachPricesAtBet(norms, apiOrder, restored ? { links: Infinity } : {});
    if (why.polymarket) lost('prices', why.polymarket, 'Polymarket gave no prices at the bets, their vig will be missing');
    if (why.kalshi) lost('kalshi-prices', why.kalshi, 'Kalshi gave no prices at the bets, their vig will be missing');
  } catch (e) { lost('prices', e, 'price-at-bet lookup failed, vig will be missing for new predictions'); }
  try { await attachDecidedAt(norms); } catch (e) { lost('settlement-times', e, 'settlement times failed, the page estimates them'); }
  // the secondary market: every trade, tied to its pick configuration and side through the predictions' position tokens,
  // with the verdict (value per token) where it is in, so PnL can follow the tokens rather than the original bettor
  const trades = await buildTrades(norms);
  // when each trading wallet redeemed the tokens it still held at a verdict (rd in its file; the tax center's claim dates)
  let rdOf = dict();
  try { rdOf = await attachRedemptions(norms, trades); } catch (e) { lost('redemptions', e, 'own redemptions failed, the tax center keeps the latest claim for now'); }
  // the app's Claimable Payout per wallet (claim in its file, agg.claimAt): with these balances P.aggregate counts a win
  // as unclaimed while its winner still holds the winning tokens; a failed read leaves all of it out (the settled flag)
  let claims = null;
  try { claims = await attachClaims(norms, trades); }
  catch (e) { lost('claims', e, 'claimable positions failed, the files go out without them'); }
  let claimOnChain = false;
  if (claims) { try { claimOnChain = await checkClaimsOnChain(norms, claims); } catch (e) { lost('claims-onchain', e, 'on-chain read of the claimable positions failed, the API\'s balances stand'); } }
  const agg = P.aggregate(norms.concat(taken), { tapeSize: 25, trades, claims: claims ? claims.of : null });   // the Overview's tape shows 25
  if (claims) { agg.claimAt = claims.at; if (claimOnChain) agg.claimOnChain = true; }
  // when each win's money arrived (pa in the wallet files, the claim time of a truncated file's rows; after the balances: a
  // win still held is not paid yet)
  try { await attachPayouts(norms, trades); } catch (e) { lost('payouts', e, 'the payouts were not all read, the tax center dates those wins by their settlement'); }
  if (agg.secondary) console.log(`  predict: secondary market ${agg.secondary.trades} trades (${agg.secondary.mapped} mapped), ${agg.secondary.volume.toFixed(2)} USDe; to bettors ${agg.secondary.toBettors.toFixed(2)}, makers ${agg.secondary.toMakers.toFixed(2)}, others ${agg.secondary.toOthers.toFixed(2)}`);
  console.log(`  predict: vig coverage ${agg.vig.coverage.withAtBet}/${agg.vig.coverage.total} predictions have a source price at bet time`);
  let counts = null;
  try { counts = await P.conditionCounts(); } catch (e) { lost('condition-counts', e, 'condition counts failed'); }
  // questions with Meridian open interest (the explorer's offline set) + the latest secondary-market trades
  const questions = []; let after = null; let pages = 0;
  try {
    do {
      const pg = await P.conditions({ settled: false, orderBy: 'OPEN_INTEREST', dir: 'DESC', first: 25, after });
      const rows = pg.nodes.map(P.compactQuestion); questions.push(...rows); pages++;
      after = pg.pageInfo.hasNextPage && rows[rows.length - 1].oi > 0 ? pg.pageInfo.endCursor : null;
    } while (after && pages < 60);
  } catch (e) { lost('questions', e, 'questions failed'); }
  const withOi = questions.filter((q) => q.oi > 0 && keepCond(q.id));
  // Meridian activity per question from the predictions themselves: n = predictions ever, b = open predictions (not yet
  // decided), s = bettor stake in those, u = decided but unclaimed, l = last prediction. The explorer shows only questions with bets.
  const qNorms = norms.filter((n) => !P.selfMatch(n));   // a bet against itself moves no money: left out of every figure, the Questions page included
  const act = dict();
  for (const n of qNorms) {
    for (const k of n.picks) {
      const a = act[k.id] || (act[k.id] = { n: 0, b: 0, s: 0, l: 0, by: 0, u: 0, sw: 0 });
      // u: decided, payout not claimed yet: its winner still holds the winning tokens where the balances were read
      // (n.toClaim, P.aggregate), else the settled flag (settling and claiming are separate steps on Meridian)
      a.n++; a.sw += n.stake; if (!n.decided) { a.b++; a.s += n.stake; if (k.yes) a.by++; } else if (n.toClaim != null ? n.toClaim : !n.settled) a.u++; if (n.t > a.l) a.l = n.t;   // by: open bets on YES
    }
  }
  const r2 = (x) => Math.round(x * 100) / 100;
  const rowOf = (k) => ({ id: k.id, q: k.q, short: k.short, cat: k.cat, slug: k.catSlug, tags: k.tags.slice(0, 6), ep: k.ep, oi: 0, v24: 0, v7: 0, end: k.endTime, created: null, settled: k.settled, yes: k.resolvedToYes, nd: k.nonDecisive, pub: k.pub, src: null });
  // plus the questions behind open predictions (a leg can be stuck in resolution) …
  const seenQ = new Set(withOi.map((q) => q.id));
  for (const n of qNorms) {
    if (n.decided && n.settled) continue;   // open, or decided and not yet claimed: still someone's money
    for (const k of n.picks) { if (!seenQ.has(k.id)) { seenQ.add(k.id); if (keepCond(k.id)) withOi.push(rowOf(k)); } }
  }
  const questionsLive = withOi.length;   // the questions in bets still open or not claimed yet, settled ones among them (questionsOpen counts the open ones); the rest of the list is the questions of the most recently settled predictions
  // … and the questions of predictions settled (decided) in the last 30 days, newest settlement first, up to
  // SETTLED_QUESTIONS of them, so "Settled" shows what people bet on; dated by the settlement, not by when a winner
  // claimed. The cap usually cuts the 30-day window to some days: recentFrom says how far back it reaches (the settlement
  // of the last prediction taken, or the window's start when the cap was not reached)
  const settledAt = (n) => P.decidedAt(n) || 0;
  const cutoff30 = Date.now() - 30 * 86400000;
  const recent = qNorms.filter((n) => n.decided && settledAt(n) > cutoff30).sort((a, b) => settledAt(b) - settledAt(a));
  let recentFrom = null;
  for (const n of recent) {
    if (withOi.length - questionsLive >= SETTLED_QUESTIONS) break;
    recentFrom = settledAt(n);
    for (const k of n.picks) { if (!seenQ.has(k.id)) { seenQ.add(k.id); if (keepCond(k.id)) withOi.push(rowOf(k)); } }
  }
  if (withOi.length - questionsLive < SETTLED_QUESTIONS) recentFrom = cutoff30;   // the 30-day window, not the cap, set the limit
  for (const q of withOi) { const a = act[q.id]; q.n = a ? a.n : 0; q.b = a ? a.b : 0; q.s = a ? r2(a.s) : 0; q.l = a ? a.l : null; q.by = a ? a.by : 0; q.u = a ? a.u : 0; q.sw = a ? r2(a.sw) : 0; }   // sw: bettor stake ever placed on the question
  // the rows taken from predictions carry no source link and no volume: Meridian's API has both (by condition id)
  const byQid = new Map(withOi.map((q) => [String(q.id).toLowerCase(), q]));
  const bare = withOi.filter((q) => q.src == null);
  try {
    for (let i = 0; i < bare.length; i += 25) {
      const pg = await P.conditions({ conditionIds: bare.slice(i, i + 25).map((q) => q.id), first: 25 });
      for (const c of pg.nodes || []) { const q = byQid.get(String(c.conditionId).toLowerCase()); if (!q) continue; const x = P.compactQuestion(c); Object.assign(q, { src: x.src, va: x.va, f1: x.f1, f4: x.f4, f24: x.f24, f7: x.f7, v24: x.v24, v7: x.v7, ev: x.ev, g: x.g, ep: x.ep != null ? x.ep : q.ep, pub: x.pub != null ? x.pub : q.pub, tags: x.tags.length ? x.tags : q.tags }); }
    }
  } catch (e) { lost('question-sources', e, 'source links and volumes of the questions taken from predictions failed'); }
  // Meridian OI as Meridian counts it, read on-chain (escrowOnChain); the API's figure is kept to compare. A failed read
  // falls back to the pools of the predictions not yet settled, which overstate it where a maker merged a bought-back bet
  const apiOi = new Map(questions.map((q) => [String(q.id).toLowerCase(), q.oi]));
  let oiFrom = 'pools';
  try {
    const per = await escrowOnChain(qNorms, new Set(withOi.map((q) => q.id)));
    for (const q of withOi) q.oi = r2(per[q.id] || 0);
    oiFrom = 'chain';
    const listed = withOi.filter((q) => apiOi.get(String(q.id).toLowerCase()) > 0), same = listed.filter((q) => Math.abs(apiOi.get(String(q.id).toLowerCase()) - q.oi) < 0.02).length;
    console.log(`  predict: Meridian OI read on-chain for ${withOi.length} questions; equal to the API's openInterest on ${same} of the ${listed.length} it lists (bets placed between the reads differ)`);
  } catch (e) {
    lost('oi-onchain', e, 'open interest on-chain failed, the pools of the predictions not yet settled stand in');
    const escrow = dict();
    for (const n of qNorms) { if (n.settled) continue; for (const id of new Set(n.picks.map((k) => k.id))) escrow[id] = (escrow[id] || 0) + n.pool; }
    for (const q of withOi) q.oi = r2(escrow[q.id] || 0);
  }
  // the fee for sending a question's result from Polygon (anyone can): the Questions page quotes it
  let relayFee = null;
  try { const pol = await quoteRelayFee(withOi.length ? withOi[0].id : null); if (pol != null) relayFee = { pol: Math.round(pol * 1e4) / 1e4, at: Date.now() }; else if (withOi.length) lost('relay-fee', new Error('no answer from the Polygon RPC'), 'relay fee quote failed'); }
  catch (e) { lost('relay-fee', e, 'relay fee quote failed'); }
  // Meridian's own lists beside the predictions (readCompetitions and the rest); each failure leaves its part out
  let competitions = null, matches = null, hot = null, tags = null;
  try { competitions = await readCompetitions(new Map(norms.map((n) => [String(n.id).toLowerCase(), n.legs])), prevSnap && prevSnap.competitions, prevSnap && prevSnap.builtAt, failed); console.log(`  predict: ${competitions.length} competitions`); } catch (e) { lost('competitions', e, 'competitions failed'); }
  // the monthly leaderboard of July to September, worked out from the predictions as Meridian's app does (legacyCompetitions)
  try { const legacy = legacyCompetitions(norms, trades); competitions = (competitions || []).concat(legacy); console.log(`  predict: monthly leaderboard: ${legacy.map((c) => c.entries).join(' / ')} entries in its 4 cycles`); } catch (e) { lost('monthly-leaderboard', e, 'monthly leaderboard failed'); }
  try { matches = await readMatches(withOi.map((q) => q.ev)); console.log(`  predict: ${Object.keys(matches).length} matches of the listed questions`); } catch (e) { lost('matches', e, 'matches failed'); }
  try { hot = await readHot(); hotStakes(hot, (id) => (act[id] ? act[id].sw : 0), stakeByGroup(qNorms, new Map(withOi.map((q) => [q.id, q])))); } catch (e) { lost('hot', e, 'Hot lists failed'); }
  try { tags = await readTags(); } catch (e) { lost('tags', e, 'tags failed'); }
  try { const kr = await readKalshi(withOi); if (kr.asked) console.log(`  predict: Kalshi: ${kr.read} of ${kr.asked} markets read`); } catch (e) { lost('kalshi', e, 'Kalshi markets failed (their questions show no Kalshi state)'); }
  // open predictions per question with every leg (condition id, side) and the stake: whether anyone can still win a
  // question, and who is owed after it resolves, depends on the other legs of each combo, so the page needs them
  // x: 1 marks an open prediction whose bettor has sold all its tokens to market makers (its ledger holds none of them):
  // the bettor was paid through the secondary market and the makers hold both sides, so nobody but them waits for its
  // settlement (the Questions page then counts it as nobody's money still owed)
  const makerSet = new Set((agg.makers || []).map((m) => m.address));
  const sellers = new Set(trades.filter((t) => t.side === 'P' && t.pc).map((t) => t.seller));
  const ledgerBy = dict();
  const cashedOut = (n) => {
    if (!sellers.has(n.predictor)) return false;
    const bp = (ledgerBy[n.predictor] || (ledgerBy[n.predictor] = P.ledger(norms, trades, n.predictor).byPrediction))[n.id];
    return !!bp && bp.held < 1e-3 && trades.every((t) => t.pc !== n.pc || t.side !== 'P' || t.seller !== n.predictor || makerSet.has(t.buyer));
  };
  const openBy = dict();
  for (const n of qNorms) {
    if (n.decided) continue;
    const x = cashedOut(n) ? { x: 1 } : null;
    for (const k of n.picks) { if (!isCond(k.id)) continue; (openBy[k.id] || (openBy[k.id] = [])).push(Object.assign({ id: n.id, s: r2(n.stake), p: n.predictor, k: n.picks.map((y) => [y.id, y.yes ? 1 : 0]) }, x)); }
  }
  for (const q of withOi) if (openBy[q.id]) q.op = openBy[q.id];
  // one file per question with all its predictions, legs keeping their ids (the bettor files drop ids of settled legs)
  const qdir = path.join(outDir, 'questions'); fs.mkdirSync(qdir, { recursive: true });
  const byQ = dict();
  for (const n of qNorms) for (const k of n.picks) if (isCond(k.id)) (byQ[k.id] || (byQ[k.id] = [])).push(n);
  let qfiles = 0;
  for (const q of withOi) {
    const list = (byQ[q.id] || []).sort((a, b) => b.t - a.t || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    // a bettor who traded its position tokens carries what it still held and its own result (h, lp), as the slips do
    fs.writeFileSync(path.join(qdir, q.id + '.json'), JSON.stringify({ id: q.id, q: q.q, total: list.length, predictions: list.slice(0, 400).map((n) => Object.assign(P.slim(n, { ids: true }), agg.soldOf(n))) }));
    qfiles++;
  }
  // a void with a sponsored stake has never been: who gets the sponsor's part back is not known, so its bettor's result is
  // left at 0 and the build says that there is one
  if (norms.some((n) => n.nd && n.sponsored > 0)) lost('sponsored void', new Error('check who got the sponsor\'s part'), 'a sponsored prediction ended void');
  // the site's PnL against the exchange's own, for a few wallets each build (an incomplete read says so by itself)
  let check;
  if (!limit && complete) {
    try {
      check = await checkExchange(agg, norms.concat(taken), trades, new Set(read.filter((n) => P.excluded(n) || !isAddr(n.counterparty)).map((n) => n.predictor)), readStart);
      if (check.off.length) lost('exchange check', new Error(check.off.map((x) => `${x.address.slice(0, 8)} ${x.site} here, ${x.exchange} there`).join('; ')), 'PnL differs from the exchange\'s');
    } catch (e) { console.warn('predict: the comparison with the exchange failed:', e && e.message); }
  }
  const out = { builtAt: Date.now(), source: process.env.GITHUB_ACTIONS ? 'github-actions' : 'pc', fromSec: P.LAUNCH_SEC, predictions: norms.length, apiTotal: probe, preLaunch, oiFrom, relayFee, competitions, questionsFile: 'predict-questions.json', questions: counts ? { all: counts.all.totalCount, open: counts.open.totalCount, settled: counts.settled.totalCount } : null, agg, recentFrom, trades, tradesTotal: trades.total || trades.length, durationMs: Date.now() - t0, requests: P.stats.requests, retries: P.stats.retries, health: { complete, missing, failed, check } };
  // the questions with money on them, the matches they belong to, Meridian's Hot lists and tags: more than half of what
  // predict.json held, and only the Questions page and a prediction's leg links read them (P.loadQuestions)
  fs.writeFileSync(path.join(outDir, 'predict-questions.json'), JSON.stringify({ builtAt: out.builtAt, questionsWithOi: withOi, matches, hot, tags }));
  // the Copy trading page's ideas: winning bettors and their slips the site still offers to copy (a few KB, read on its own)
  const ideas = P.ideas(norms, agg);
  fs.writeFileSync(path.join(outDir, 'predict-ideas.json'), JSON.stringify(Object.assign({ builtAt: out.builtAt, criteria: P.IDEAS }, ideas)));
  console.log(`  predict: ${ideas.bettors.length} winning bettors, ${ideas.ideas.length} open ideas`);
  // one file per wallet (bettor or maker) so a bettor page works without API access; makers keep their latest 600
  const byWallet = dict();
  for (const n of norms) for (const a of [n.predictor, n.counterparty]) if (keepWallet(a)) (byWallet[a] || (byWallet[a] = [])).push(n);
  // (a maker's curve and stakes per day count every bet it took, as its totals do)
  const unlisted = unlistedPicks(norms, taken), everyTaken = dict(); for (const n of taken) if (byWallet[n.counterparty]) (everyTaken[n.counterparty] || (everyTaken[n.counterparty] = [])).push(n);
  // each wallet's secondary-market trades travel with its file (a buyer who never bet gets a file for them alone)
  const tradesOf = dict();
  for (const t of trades) for (const a of new Set([t.seller, t.buyer])) { if (!keepWallet(a)) continue; (tradesOf[a] || (tradesOf[a] = [])).push(t); if (!byWallet[a]) byWallet[a] = []; }
  const dir = path.join(outDir, 'bettors'); fs.mkdirSync(dir, { recursive: true });
  // each wallet's deposits, withdrawals and daily cash (readCash), by its last prediction or trade
  let cash = dict();
  try {
    const active = dict(), first = dict();
    for (const [a, list] of Object.entries(byWallet)) {
      const ts = list.map((n) => n.t).concat((tradesOf[a] || []).map((t) => t.t || 0)).filter((t) => t > 0);
      active[a] = ts.length ? Math.max(...ts) : 0; first[a] = ts.length ? Math.min(...ts) : null;
    }
    const r = await readCash(active, first); cash = r.cache;
    if (r.failed) throw r.failed;
  } catch (e) { lost('cash', e, 'wallet cash failed, the files go out with what was read before'); }
  let files = 0;
  for (const [addr, list] of Object.entries(byWallet)) {
    list.sort((a, b) => b.t - a.t || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));   // same second: by id, so an unchanged file stays the same file
    const truncated = list.length > 600;
    // a truncated file still carries every prediction on a pick configuration the wallet traded, so its ledger is whole,
    // and every older one still open, so its page lists all its open positions (the Vault's went back months further
    // than its newest 600)
    const kept = truncated ? list.slice(0, 600).concat(list.slice(600).filter((n) => !n.decided || (n.pcTraded && (tradesOf[addr] || []).some((t) => t.pc === n.pc)))) : list;
    // a truncated file holds the newest 600 and older traded ones only, so what needs every prediction is written here,
    // for the role the page counts (loadBettor: the side with more predictions in the file): its curve and its stake per
    // UTC day (roleHistory; in every maker's file). newest: how many of the file's predictions are the newest (the rest
    // are the older traded ones)
    const own = list.filter((n) => !P.selfMatch(n)), keptOwn = kept.filter((n) => !P.selfMatch(n));
    const mk = keptOwn.filter((n) => n.counterparty === addr).length > keptOwn.filter((n) => n.predictor === addr).length;
    const role = own.filter((n) => (mk ? n.counterparty : n.predictor) === addr);
    const { curve, daily } = truncated || mk ? roleHistory(mk ? role.concat(everyTaken[addr] || []) : role, tradesOf[addr], addr, mk) : {};
    // the tax center: each prediction's claim transaction and its legs' source-market resolution (stx, vt), the wallet's
    // own redemptions (rd), and in a truncated file a compact row for every prediction of the wallet (rows, rowsFmt), so
    // its period figures are whole
    let rows;
    if (truncated) {
      try { const myPcs = new Set((tradesOf[addr] || []).map((t) => t.pc).filter(Boolean)); rows = P.taxRows(list, addr, (n) => !!(n.pcTraded && myPcs.has(n.pc))); }
      catch (e) { rows = undefined; if (!failed.includes('tax-rows')) failed.push('tax-rows'); console.warn('  predict: tax rows failed for', addr, e.message); }
    }
    // what it can claim now, as the app's Claim card counts it (attachClaims; [] for nothing, left out when the read failed)
    const claim = claims ? (claims.of[addr] || []).filter((c) => !unlisted.has(String(c.pc).toLowerCase())) : undefined;
    // a bettor who traded its position tokens carries what it still held and its own result (h, lp), as the slips do, so
    // its prediction opened from the maker's page shows the bettor's side as it stood
    // its deposits and withdrawals (the newest 200) and daily cash as last read (cash.at), when read yet
    const cs = cash[addr];
    // (its aggregate row: in every maker's file, whose totals count every bet it took, and in a truncated bettor's)
    const aggRow = truncated || mk ? (mk ? agg.makers : agg.bettors).find((r) => r.address === addr) : null;
    fs.writeFileSync(path.join(dir, addr + '.json'), JSON.stringify({ address: addr, total: list.length, truncated, newest: Math.min(list.length, 600), aggRow: aggRow ? { role: mk ? 'maker' : 'bettor', row: aggRow } : undefined, curve, daily, predictions: kept.map((n) => Object.assign(P.slim(n, { stx: true, vt: true }), agg.soldOf(n))), trades: tradesOf[addr] || undefined, rd: rdOf[addr] || undefined, rows, rowsFmt: rows ? P.ROWS_FMT : undefined, claim,
      cash: cs ? { at: cs.at, xf: publicCash(cs.xf.slice(0, 200)), xfN: cs.xf.length, xfMore: cs.more || undefined, bh: cs.bh } : undefined }));
    files++;
  }
  // every prediction by its id, for the slip page (#/predict/p/<id>): one file per first two hex digits of the id
  // (some 50 KB each in December 2026, growing with the count), so a shared slip link loads one small file
  // whoever placed it and however many predictions that wallet has (wallet files stop at 600). A bettor who traded its
  // position tokens carries what it still held and its own result (h, lp), as the big wins do.
  const isPid = (id) => /^0x[0-9a-f]{64}$/i.test(id);
  const sdir = path.join(outDir, 'slips'); fs.mkdirSync(sdir, { recursive: true });
  const shards = dict(); let slips = 0;
  for (const n of norms) { if (!isPid(n.id)) continue; const k = n.id.slice(2, 4).toLowerCase(); (shards[k] || (shards[k] = dict()))[n.id.toLowerCase()] = Object.assign(P.slim(n), agg.soldOf(n)); slips++; }
  for (const [k, list] of Object.entries(shards)) fs.writeFileSync(path.join(sdir, k + '.json'), JSON.stringify({ slips: list }));
  console.log(`  predict: ${slips} slips in ${Object.keys(shards).length} files`);
  // these two last, when no part can fail any more: their health.failed names every one that did (written before the
  // wallet files, they never named the wallets' cash or tax rows)
  out.health.failed = Array.from(new Set(failed));
  fs.writeFileSync(path.join(outDir, 'predict.json'), JSON.stringify(out));
  // a few hundred bytes the site's status page can read without the 1 MB snapshot
  fs.writeFileSync(path.join(outDir, 'predict-status.json'), JSON.stringify({ builtAt: out.builtAt, dataAt: norms.reduce((t, n) => Math.max(t, n.t || 0), 0) || undefined, source: out.source, predictions: norms.length, apiTotal: probe, preLaunch, bettors: agg.bettors.length, makers: P.splitMakers(agg.makers).makers.length, questions: withOi.length, questionsLive, questionsOpen: withOi.filter((q) => P.questionOpen(q, out.builtAt)).length, recentFrom, vigCoverage: agg.vig.coverage.withAtBet, vigTotal: agg.vig.coverage.total, vigClean: agg.vig.coverage.clean, vigSameEvent: agg.vig.coverage.sameEvent, selfMatched: agg.totals.selfMatched || 0, privateBets: agg.totals.privateBets || 0, trades: trades.length, tradesMapped: trades.filter((t) => t.pc).length, requests: P.stats.requests, retries: P.stats.retries, durationMs: out.durationMs, health: out.health }));
  if (badWallets.size) console.warn(`  predict: skipped ${badWallets.size} wallet values that are not addresses (${dropped} predictions left out, the rest trade parties without a file), e.g. ${Array.from(badWallets).slice(0, 3).map(shown).join(', ')}`);
  if (badConds.size) console.warn(`  predict: skipped ${badConds.size} question ids that are not condition ids (no question file, not in the list), e.g. ${Array.from(badConds).slice(0, 3).map(shown).join(', ')}`);
  // the settled predictions for the next build (mergeRaw). A test run (--limit) read only a slice and keeps nothing; a read
  // the API's count calls incomplete is not kept either, and the day's full read counts as done only once one is complete
  // (one cut short by a resync at 03:09 UTC kept every build from then refused until the next day's); short: what that
  // complete full read lacked against the API's count, which the check above allows for
  if (!limit && complete) { try { writeAtomic(rawFile, JSON.stringify({ v: RAW_V, at: readStart, full: full ? readStart : rawCache.full, short: full ? missing || 0 : (rawCache.short || 0), nodes: settledRaw(raw) })); } catch (e) { console.warn('  predict: the prediction cache was not saved:', e.message); } }
  else if (!limit) console.warn('  predict: the prediction cache is kept as it was (this read is incomplete): the next build reads everything again');
  console.log(`wrote ${path.join(outDir, 'predict.json')}: ${norms.length} predictions (API says ${probe}), ${agg.bettors.length} bettors, ${agg.makers.length} makers, ${withOi.length} questions, ${trades.length} trades, ${files} wallet files, ${qfiles} question files, ${P.stats.requests} requests, ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}
/** fetch, with a time limit for the requests that bring none of their own (P.gql's): a server that accepts and never
 *  answers held each try for five minutes. P.gql asks again after it, as after any network error */
export const withLimit = (impl, ms = 60000) => (url, opts) => impl(url, opts && opts.signal ? opts : Object.assign({}, opts, { signal: AbortSignal.timeout(ms) }));
/** How long a whole Predict build may take. One takes a minute or two, the day's full read about five, and one is started
 *  every 30 minutes (none while another runs): a hung one costs two starts at most, and a day on which the API answers ten
 *  times slower still gets its snapshots. Without any cached price (a first build, or a lost cache whose older prices come
 *  from the last snapshot) every question's market is looked up and every other bet priced anew, which can take most of an
 *  hour, and the prices are kept only at the end */
export const PREDICT_MAX = 55 * 60000, PREDICT_MAX_COLD = 2 * 3600000;
if (doPredict) {
  // one Predict build at a time on this machine: two would read and write the same caches. A lock file beside the price
  // cache, holding its build's process id: one whose process is gone (a build killed, a power cut) is taken over at once
  // (it kept every build of the next hour from running), one older than any build may take too (its id is another program's)
  const lock = cacheFile + '.lock';
  try { fs.mkdirSync(path.dirname(lock), { recursive: true }); fs.writeFileSync(lock, String(process.pid), { flag: 'wx' }); }
  catch (e) {
    if (e.code !== 'EEXIST') throw e;
    const age = Date.now() - fs.statSync(lock).mtimeMs; let alive = false;
    try { const pid = Number(fs.readFileSync(lock, 'utf8')); if (pid > 0 && pid !== process.pid) { process.kill(pid, 0); alive = true; } } catch (_) {}
    if (alive && age < PREDICT_MAX_COLD + 10 * 60000) { console.error(`predict: another build holds ${lock} (${Math.round(age / 60000)} min old); not building`); process.exit(1); }
    fs.writeFileSync(lock, String(process.pid));
  }
  process.on('exit', () => { try { if (fs.readFileSync(lock, 'utf8') === String(process.pid)) fs.unlinkSync(lock); } catch (_) {} });
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => process.exit(sig === 'SIGINT' ? 130 : 143));   // through 'exit', which removes the lock
  globalThis.fetch = withLimit(globalThis.fetch);
  // one end for the whole build, however many requests hang one after another (--max-min <minutes>: another one)
  const maxMs = args.includes('--max-min') ? Number(args[args.indexOf('--max-min') + 1]) * 60000 : Object.keys(readCache().preds || {}).length ? PREDICT_MAX : PREDICT_MAX_COLD;
  const late = new Promise((_, no) => setTimeout(() => no(new Error(`the build was stopped after ${Math.round(maxMs / 6000) / 10} minutes: a source is answering too slowly or not at all`)), maxMs).unref());
  try { await Promise.race([buildPredict(), late]); }
  catch (e) {
    // No agg → the site falls back; the error is published so it can be read without Action logs.
    console.warn('predict snapshot failed:', e && e.stack);
    fs.writeFileSync(path.join(outDir, 'predict.json'), JSON.stringify({ builtAt: Date.now(), error: String(e && (e.stack || e.message || e)), requests: P.stats.requests, retries: P.stats.retries }));
    fs.writeFileSync(path.join(outDir, 'predict-status.json'), JSON.stringify({ builtAt: Date.now(), error: String(e && (e.message || e)), requests: P.stats.requests, retries: P.stats.retries }));
    if (!doPerps) process.exit(1);
  }
}
if (asScript && !doPerps) process.exit(0);

// ------------------------------------------------------------------- Perps
// An account whose row fails twice (or is not reached in the time budget) keeps its row from the newest earlier snapshot
// that has one, so the file lists every account and the pages rank the whole exchange: the row is marked carried with
// the time it was built (a row carried again keeps that time), and the pages say how many rows are older than the
// snapshot and how old. A row older than CARRY_MAX_MS is not carried (the account counts as missing): a week-old PnL
// ranked among current ones misleads more than a gap the pages point out.
export const CARRY_MAX_MS = 7 * 86400000;
/** The rows to publish, in the account list's order: each account's row from this run (built: sid → row), else its
 *  newest row in the earlier snapshots `prevs` (any of them null) no older than CARRY_MAX_MS, else none.
 *  → {rows, carried, missing} */
export function mergeRows(subs, built, prevs, now = Date.now()) {
  const old = new Map();
  for (const s of prevs || []) {
    if (!s || !Array.isArray(s.rows)) continue;
    for (const r of s.rows) {
      if (!r || typeof r.sid !== 'string') continue;
      const at = r.carried && r.builtAt ? r.builtAt : s.builtAt;
      const o = old.get(r.sid);
      if (at > 0 && now - at <= CARRY_MAX_MS && (!o || at > o.at)) old.set(r.sid, { r, at });
    }
  }
  const rows = []; let carried = 0, missing = 0;
  for (const sa of subs) {
    const r = built.get(sa.id), o = r ? null : old.get(sa.id);
    if (r) rows.push(r);
    // (a row carried from a build before subaccount names were left out loses its name: shown in the pickers only)
    else if (o) { const c = Object.assign({}, o.r, { carried: true, builtAt: o.at }); delete c.name; rows.push(c); carried++; }
    else missing++;
  }
  return { rows, carried, missing };
}
/** The build order: an account without a row in the earlier snapshots first, then by the age of its newest row, oldest
 *  first (the account list's order among equals). When the time budget runs out, the accounts left are then the ones
 *  built most recently, never the same ones every run (the list is newest first, and the oldest accounts went last). */
/** Per account, the fill drift its newest earlier row had measured (with when), and what it had gained off the market: they
 *  stand in where a build's fills or candles cannot be read (AN.buildLeaderboardRow) */
export function prevDrift(prevs) {
  const m = new Map();
  for (const s of prevs || []) for (const r of (s && Array.isArray(s.rows) ? s.rows : [])) {
    const c = r && r.copy; if (!c || !(c.driftN > 0) || typeof r.sid !== 'string') continue;
    const at = r.driftAt || (r.carried && r.builtAt) || s.builtAt || 0;
    if (!m.has(r.sid) || at > m.get(r.sid).at) m.set(r.sid, { drift1: c.drift1, drift5: c.drift5, n: c.driftN, at, ...(c.offUsd != null ? { offUsd: c.offUsd } : null) });
  }
  return m;
}
/** A row worth building once more: a part read in vain that nothing earlier stands in for */
export const needsRebuild = (r) => !!(r && r.soft && r.soft.some((k) => (k === 'fills' || k === 'candles' ? !r.driftAt : true)));
export function stalestFirst(subs, prevs) {
  const at = new Map();
  for (const s of prevs || []) {
    if (!s || !Array.isArray(s.rows)) continue;
    for (const r of s.rows) { if (!r || typeof r.sid !== 'string') continue; const t = r.carried && r.builtAt ? r.builtAt : s.builtAt; if (t > (at.get(r.sid) || 0)) at.set(r.sid, t); }
  }
  return subs.map((sa, i) => ({ sa, i, t: at.get(sa.id) || 0 })).sort((a, b) => a.t - b.t || a.i - b.i).map((x) => x.sa);
}
/** Why a build must not replace the published snapshot (null: it may): no rows, or more than 5% fewer accounts than the
 *  newest earlier snapshot while that one is under 6 hours old (an account list the API cut short; after 6 hours of
 *  refusals the smaller list is taken as real). */
export function publishProblem(out, prevs, now = Date.now()) {
  if (!out.rows.length) return 'no rows';
  const last = (prevs || []).filter((s) => s && Number(s.accounts) > 0 && s.builtAt > 0).sort((a, b) => b.builtAt - a.builtAt)[0];
  if (last && now - last.builtAt < 6 * 3600000 && out.accounts < last.accounts * 0.95) return `${out.accounts} accounts against ${last.accounts} in the snapshot of ${new Date(last.builtAt).toISOString()} (more than 5% fewer)`;
  return null;
}
/** The snapshots this build replaces: the one in the output directory (a local run's) and the published one (an
 *  Action's checkout has no data/). Either can be absent; nothing here fails the build. */
/** When the leaderboard was last built with at most half its rows its own (not carried over): the health check's alarm
 *  reads this age, which only grows. The oldest carried row's age levels off (stalest-first rebuilds the oldest rows every
 *  run), and a steady 76 to 94 accounts a run raised the alarm 45 runs a day. null: not known (no earlier snapshot has it) */
export const fullAtOf = (out, prevs) => {
  if (!(out && out.rows && out.rows.length)) return null;
  if ((out.carried || 0) / out.rows.length <= 0.5) return out.builtAt;
  const prev = Math.max(0, ...(prevs || []).map((s) => (s && s.fullAt > 0 ? s.fullAt : 0)));
  return prev > 0 ? prev : null;
};
// the last leaderboard a build here wrote, kept between the deploy's runs by its cache (never deployed): the rows to carry
// over, and the file keep-live sends out when the live one cannot be read either
const lastLbFile = path.join(root, 'data', 'cache', 'leaderboard-last.json');
async function previousSnapshots() {
  const out = [];
  try { out.push(JSON.parse(fs.readFileSync(path.join(outDir, 'leaderboard.json'), 'utf8'))); } catch (_) {}
  try { out.push(JSON.parse(fs.readFileSync(lastLbFile, 'utf8'))); } catch (_) {}
  // tried twice: without it the accounts not built this run would be missing instead of carried
  for (let i = 1; i <= 2; i++) {
    try {
      const r = await fetch(A.SITE_URL + '/data/leaderboard.json', { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(30000) });
      if (r.ok) { out.push(await r.json()); break; }
      console.warn(`published leaderboard.json not read: HTTP ${r.status}`);
    } catch (e) { console.warn('published leaderboard.json not read:', e.message); }
    if (i < 2) await sleep(5000);
  }
  return out;
}
/** What the leaderboard's rows are worked out from, by the exchange's address it is read at: `any` must be there, `num` must be a
 *  number (or its text). A field that is missing counts as 0 wherever it is added up (U.num): renamed by the exchange, it
 *  would put every account at $0. spare: only the site's own count and what stands in for the exchange's figures need it: without
 *  it an account that needs it keeps its earlier row, and the build goes on. */
export const PERPS_FIELDS = {
  '/v1/product': { what: 'products', any: ['id', 'ticker', 'displayTicker', 'status', 'marginMode', 'quoteTokenAddress'], num: ['takerFee', 'maxLeverage', 'openMarketInitialMargin', 'maintenanceMargin'] },
  '/v1/product/market-price': { what: 'market prices', any: ['productId'], num: ['oraclePrice'] },
  '/v1/subaccount/balance': { what: 'balances', any: ['tokenAddress'], num: ['amount'] },
  '/v1/position': { what: 'positions', any: ['productId', 'side', 'isLiquidated'], num: ['size', 'cost', 'realizedPnl', 'unrealizedPnl', 'feesAccruedUsd', 'fundingUsd', 'fundingAccruedUsd', 'positionFeeUsd', 'positionFeeAccruedUsd', 'totalIncreaseNotional', 'totalDecreaseNotional', 'totalDecreaseQuantity', 'createdAt', 'updatedAt'] },
  [A.ARCHIVE + '/v1/subaccount/balance']: { what: 'daily ledger', spare: true, any: ['tokenId'], num: ['time', 'balance', 'realizedPnl', 'realizedFunding', 'tradingFee', 'deposit', 'withdrawal'] },
  [A.ARCHIVE + '/v1/subaccount/volume']: { what: 'volume history', any: [], num: ['time', 'volumeUsd'] },
  [A.ARCHIVE + '/v1/subaccount/unrealized-pnl']: { what: 'unrealized PnL history', spare: true, any: [], num: ['time', 'unrealizedPnl'] },
};
/** The needed fields that a row of the exchange's answer lacks */
export const lacking = (path, row) => { const f = PERPS_FIELDS[path]; return f ? f.any.filter((k) => row[k] == null || row[k] === '').concat(f.num.filter((k) => U.known(row[k]) == null)) : []; };
/** Watches the rows read at PERPS_FIELDS' addresses. see(path, rows): the rows, or an error that names what they lack (the
 *  account then keeps its earlier row); gone(least): what most rows of an address lacked, once `least` of them did, in words
 *  (the build then writes nothing), else null. */
export function fieldWatch() {
  const seen = new Map();
  const words = (path, names) => `the exchange's ${PERPS_FIELDS[path].what} came without ${Array.from(names).join(', ')}`;
  return {
    see(path, rows) {
      if (!PERPS_FIELDS[path]) return rows;
      const s = seen.get(path) || { n: 0, bad: 0, names: new Set() }, here = new Set(); seen.set(path, s);
      for (const r of rows) { const l = lacking(path, r); s.n++; if (l.length) s.bad++; for (const k of l) { s.names.add(k); here.add(k); } }
      if (here.size) throw new Error(words(path, here));
      return rows;
    },
    gone(least = 1) { for (const [path, s] of seen) if (!PERPS_FIELDS[path].spare && s.bad >= least && s.bad * 2 > s.n) return words(path, s.names); return null; },
  };
}
/** How far the exchange's archive goes, from which most of a row is made: an archive that stands still answers as ever, and old figures
 *  went out as built just now. see(what, t): one of its answers goes up to t (ms; 0: it does not say); at(): how far the data goes: of
 *  each kind of answer the newest over all accounts counts, of the kinds the one that ends first, and never later than now (null: none
 *  said); behind(least): the kind that ended over BEHIND_MAX ago, in words, once `least` answers said so (the build then writes nothing
 *  and the leaderboard published last stays), else null. */
const BEHIND_MAX = 3 * 3600000;
export function archiveClock(now = Date.now) {
  const seen = new Map(), first = () => Array.from(seen.values()).sort((a, b) => a.t - b.t)[0];
  return {
    see(what, t) { if (!(t > 0)) return; const s = seen.get(what) || { what, t: 0, n: 0 }; seen.set(what, s); s.t = Math.max(s.t, t); s.n++; },
    at: () => (seen.size ? Math.min(now(), first().t) : null),
    behind(least = 1) { const s = first(), age = s ? now() - s.t : 0; return age > BEHIND_MAX && s.n >= least ? `the exchange's ${s.what} stopped at ${new Date(s.t).toISOString().slice(0, 16).replace('T', ' ')} UTC, ${(age / 3600000).toFixed(1)} h ago` : null; },
  };
}
/** data/levels.json: what the stop map, the liquidation map and the markets' pages stand on (js/markets.js). Of every account
 *  that holds an open position (rows: the leaderboard's) its stops, its closing orders, its positions and its balances
 *  (AN.slimExits), read as the maps read them, four accounts at a time; the liquidator's pools; and the markets of the day, for
 *  their pages (scripts/build-pages.mjs). A left-out wallet (U.EXCLUDED) is not in it. Throws when nobody holds a position, or
 *  five accounts in a row or one in ten could not be read: the last file is better than one with holes. Anybody can place
 *  stops by the thousand for nothing, a visitor loads the file whole, and one over 25 MB fails the deploy of the whole site: so
 *  over LEVELS_BYTES the accounts with the most go in without theirs, as not read whole. For the same reason LEVELS_PAGES: some
 *  forty accounts with 2,000 orders each took all of LEVELS_MAX, and there was no file for anybody. Up to five pages of each kind
 *  are read (1,000 orders), but past the first only that many of all accounts together, the largest positions first (on 29 Dec
 *  2026 one of 95 accounts had more than a page, a market maker's 364 quotes). Once they are used up an account has one page of
 *  each, and with more it counts as not read whole.
 *  `asked`: the requests it took */
const LEVELS_BYTES = 3e6, LEVELS_PAGES = 60;   // (70 KB on 29 Dec 2026)
export async function levelsOf(rows, ref, { signal } = {}) {
  const held = rows.filter((r) => r && r.openCount > 0 && !U.isExcluded(r.account)), got = new Array(held.length); let down = 0, failed = 0, cut = 0, asked = 1, further = LEVELS_PAGES;
  if (!held.length) throw new Error('no account holds a position');
  const one = async (r, i) => {
    if (down >= 5) return;
    const x = await AN.readExits(r.sid, { signal, pages: further > 0 ? 5 : 1 }), more = x.ok && !!(x.pending.truncated || x.working.truncated); down = x.ok ? 0 : down + 1; if (!x.ok) failed++; if (more) cut++;
    const past = U.sum([x.pending, x.working], (l) => Math.max(0, Math.ceil(l.length / A.MAX_LIMIT) - 1)); further -= past;
    asked += past + 2 + (x.positions.length || x.pending.length ? 1 : 0) + (x.positions.length ? 1 : 0);
    got[i] = Object.assign({ sid: r.sid, account: r.account }, x.ok && !more ? null : { ok: false }, AN.slimExits(x));
  };
  await U.pLimit(U.sortBy(held.map((r, i) => i), (i) => U.num(held[i].notional), true).map((i) => () => one(held[i], i)), 4);
  if (signal && signal.aborted) throw new Error('its time was up');
  if (down >= 5 || got.includes(undefined) || failed > held.length / 10) throw new Error(`${failed} of ${held.length} accounts could not be read`);
  const bytes = new Map(got.map((r) => [r, JSON.stringify(r).length])); let all = U.sum(got, (r) => bytes.get(r));
  for (const r of U.sortBy(got, (x) => bytes.get(x), true)) { if (all <= LEVELS_BYTES) break; all -= bytes.get(r); if (r.ok !== false) cut++; Object.assign(r, { ok: false, pending: [], working: [] }); }
  const pools = await A.balances(AN.LIQUIDATOR_SID, { signal }).catch(() => null);
  return { file: { v: 1, builtAt: Date.now(), failed: failed + cut, pools: pools && Object.fromEntries(pools.map((b) => [String(b.tokenAddress).toLowerCase(), U.num(b.amount)])),
    markets: ref.active.map((p) => ({ id: p.id, ticker: p.displayTicker, name: AN.marketName(p) || undefined })), rows: got }, asked };
}
const LEVELS_MAX = 120000;   // the longest the levels may take (four requests an account: 27 s for the 95 of 29 Dec 2026 at 270 ms an answer, 60 s for 220), and never past the build's own end
async function buildPerps() {
  const started = Date.now();
  // a 429 waits what Retry-After asks, up to a minute (Meridian asks 20 to 60 s; the browsers' 10 s cap made every request of
  // a penalty fail after two short waits, and its row with it); no answer kept for the whole build (A.NO_TTL)
  A.RETRY_WAIT_MAX_MS = 60000; A.NO_TTL = true;
  // the build's own end, 9.5 minutes after this process started: rows still being read then stop (and are carried over), so
  // the file is written before the step's 10-minute stop (the time budget only kept new accounts from starting, and a slow
  // API ran a build past the step and the job)
  const stop = new AbortController();
  // (in the deploy also 8 minutes after the job started, JOB_START: the cache restores before it and the saves after it
  // could take the job to its 15th minute with the deploy still to come; at least two minutes of reading either way)
  const jobEnd = Number(process.env.JOB_START) > 0 ? Number(process.env.JOB_START) * 1000 + 8 * 60000 : Infinity;
  const deadline = Math.max(Date.now() + 2 * 60000, Math.min(performance.timeOrigin + 9.5 * 60000, jobEnd));
  const endT = setTimeout(() => { console.warn('the build\'s time is up: rows still being read are carried over'); stop.abort(); }, Math.max(0, deadline - Date.now()));
  if (endT.unref) endT.unref();
  const ctx = { signal: stop.signal };
  // the setup reads, each tried once more after a pause (every request already retries its own failures)
  const twice = async (what, f) => { try { return await f(); } catch (e) { console.warn(`${what} failed (${e.message}); once more in 20 s`); await sleep(20000); return f(); } };
  const ref = await twice('products', () => A.ref(ctx));
  // a field the rows need that the exchange does not send (any more) must stop the build, not publish zeros; so must an archive that
  // has stopped. Both stop it early, the archive only after 25 accounts: a few whose own figures hang come first in every build
  // (stalestFirst), and would keep all the others from being built
  const watch = fieldWatch(), clock = archiveClock(), page = A.page, figures = A.performance, stopIfGone = () => { const g = watch.gone() || clock.behind(); if (g) { console.error('::error::the leaderboard is not built, the one published last stays online: ' + g); throw new Error(g); } };
  const check = (path, rows) => { try { watch.see(path, rows); } catch (e) { stopIfGone(); console.warn('::warning::' + e.message + ' on some markets'); } };
  check('/v1/product', ref.products);
  if (!ref.active.length) throw new Error('the exchange lists no active market');
  // (the exchange's own rows: the archive serves an account's balance over time at the same address as its balances)
  A.page = async (base, path, q, ...rest) => {
    const rows = await page(base, path, q, ...rest);
    // (its history has a row for every bucket up to the running one; read up to now, the two-hour ones say it closest)
    if (path === '/v1/subaccount/performance-history' && q.resolution === 'hour2' && !q.endTime) clock.see('performance history', Math.max(...rows.map((r) => U.num(r.time))) + A.RES.hour2.ms);
    try { return watch.see(base === A.BASE ? path : base + path, rows); } finally { if (watch.gone(5) || clock.behind(25)) stop.abort(); }
  };
  A.performance = async (...a) => { const p = await figures(...a); if (p) clock.see('performance figures', p.at); return p; };
  // the left-out wallets' accounts (U.EXCLUDED) are not built at all, nor counted
  const all = await twice('account list', () => A.allSubaccounts({ signal: ctx.signal, ttl: 0 }));
  if (all.truncated) console.warn(`::warning::the account list stopped at ${all.length} accounts (A.allSubaccounts reads 100 pages): raise its maxPages`);
  const subs = all.filter((sa) => !U.isExcluded(sa.account));
  const prices = await twice('prices', () => A.marketPrices(ref.active.map((p) => p.id), ctx));
  check('/v1/product/market-price', Object.values(prices));
  // copy profiles (Copy trading → Leaders): today's books for slippage at each account's size, and one-minute candles for
  // the price drift after each account's fills, shared across accounts
  ctx.copy = await AN.copyContext(ref, ctx);
  console.log(`markets=${ref.active.length} accounts=${subs.length} books=${Object.keys(ctx.copy.depth).length}` + (ctx.copy.missing.length ? ` (no book read: ${ctx.copy.missing.join(', ')})` : ''));
  const prevs = await previousSnapshots();   // the rows to carry over, and the order of this build
  const order = stalestFirst(subs, prevs);
  ctx.prevDrift = prevDrift(prevs);   // the fill drift each account last had measured: it stands in where this build's cannot be
  // marks at most a minute old for each row (its equity, uPnL and every window's PnL are at them; read once at the start, a
  // row built minutes later was off by hundreds of dollars on a 0.3 % move): one read shared by the rows of that minute
  let pricesAt = Date.now(), pricesP = Promise.resolve(prices);
  const livePrices = () => { if (Date.now() - pricesAt > 60000) { pricesAt = Date.now(); const was = pricesP; pricesP = A.marketPrices(ref.active.map((p) => p.id), ctx).catch(() => was); } return pricesP; };
  // An account that holds nothing, has not traded for 30 days, made nothing in them (a fee or a late funding payment would leave a window
  // during the day) and still has the balance, equity and total volume of its last row gets that row again after three small reads
  // instead of a dozen: its figures cannot have changed (28 Dec 2026: the same in 286 of 286 such rows half an hour later; the 287th had a
  // new balance and is read in full). Once every UTC day each is read in full (row.fullAt):
  // a day more in its all-time Sharpe, and anything the three reads would not show. Its copy costs stay those of that build: with no
  // trade for 30 days it is never offered as Copyable (AN.copyScore). A row that is only in the published file is without its
  // curve (scripts/build-cards.mjs) and is read in full
  const lastRow = new Map(); for (const p of prevs) for (const r of (p && p.rows) || []) if (r && !lastRow.has(r.sid)) lastRow.set(r.sid, r);
  const dayNow = Math.floor(Date.now() / U.DAY); let quietN = 0;
  const quietRow = async (sa, signal) => {
    const was = lastRow.get(sa.id), s30 = was && was.stats && was.stats['30d'];
    if (!s30 || was.basis !== 'net' || was.carried || was.soft || was.openCount || s30.volume !== 0 || (was.curve === undefined && !was.inactive) || ['24h', '7d', '30d'].some((iv) => was.stats[iv].pnl !== 0) || Math.floor((was.fullAt || 0) / U.DAY) !== dayNow) return null;
    const o = { signal }, [balances, open, vol] = await Promise.all([A.balances(sa.id, o), A.openPositions(sa.id, o), A.totalVolume(sa.id, o)]);
    if (open.length || vol !== was.volumeAll) return null;
    const acct = AN.accountState({ balances, positions: [], ref, prices: await livePrices() });
    if (acct.balance !== was.balance || acct.equity !== was.equity) return null;
    quietN++; const c = was.curve; return Object.assign({}, was, c && c.length > 1 ? { curve: c.slice(0, -1).concat([[Math.round(Date.now() / 1000), c[c.length - 1][1]]]) } : null);
  };
  // one account's row: when one of its requests fails for good the others it started stop too (they ran on unawaited while
  // the next account started, adding load while the API was refusing)
  const buildRow = async (sa) => {
    const c = new AbortController(); const onStop = () => c.abort(); stop.signal.addEventListener('abort', onStop, { once: true });   // the build's end stops it too
    try { return (await quietRow(sa, c.signal)) || Object.assign(await AN.buildLeaderboardRow(sa, ref, await livePrices(), Object.assign({}, ctx, { signal: c.signal })), { fullAt: Date.now() }); } catch (e) { c.abort(); throw e; }
    finally { stop.signal.removeEventListener('abort', onStop); }
  };
  // what one build keeps for the next: data/cache/perps-funding.json, which the deploy keeps between runs (actions/cache; its
  // name is from when it held every account's funding charges)
  const keptFile = path.join(root, 'data', 'cache', 'perps-funding.json');
  const kept = (() => { try { const j = JSON.parse(fs.readFileSync(keptFile, 'utf8')); return j && typeof j === 'object' ? j : {}; } catch (_) { return {}; } })();
  delete kept.a; delete kept.pf; kept.v = 1;   // (the charges: no figure here is made of them any more)
  kept.off = kept.off && typeof kept.off === 'object' ? kept.off : {};   // what the largest old winners gained off the market, by position (closed: never read again)
  ctx.offMarket = { has: (id) => kept.off[id] != null, get: (id) => kept.off[id], set: (id, v) => { kept.off[id] = Math.round(v * 100) / 100; } };
  kept.books = kept.books && typeof kept.books === 'object' ? kept.books : {}; AN.keepBooks(ctx.copy.depth, kept.books);   // what an order costs in each market, by the books of the last 24 hours: the profiles count on the median
  ctx.control = true;   // each account's figures are also counted by the site itself (AN.controlOf)

  // A time budget (--budget seconds, default 9 minutes: the Action's job has 15 and still has to deploy): four accounts are
  // built at a time and one takes two to three seconds from a PC (the Action's runner is about twice as fast), an active one
  // with fills and candles more. So past a good thousand accounts the build would outlast the job. Accounts not reached keep their earlier row (mergeRows) and the snapshot is marked partial
  // rather than the whole deploy failing.
  const budgetMs = (args.includes('--budget') ? Number(args[args.indexOf('--budget') + 1]) : 540) * 1000;
  // no account is started after the build's own end either (`stop`, which only the rows being read at that moment heard: a build
  // past its end went on with all the others, unstoppable now, up to the budget)
  const over = () => stop.signal.aborted || Date.now() - started > budgetMs;
  let skipped = 0;
  // built stalest first (stalestFirst); results[i] is order[i]'s, mapped back to the account list's order here
  const byOrder = await U.pLimit(
    order.map((sa) => async () => { if (over()) { skipped++; return null; } return buildRow(sa); }),
    4,
    (done, total) => { if (done % 25 === 0 || done === total) console.log(`  ${done}/${total} · ${((Date.now() - started) / 1000).toFixed(0)}s`); },
  );
  stopIfGone();
  const resOf = new Map(order.map((sa, i) => [sa.id, byOrder[i]])); const results = subs.map((sa) => resOf.get(sa.id));
  const built = new Map(), failedAt = [], lastErr = new Map();
  // why a row failed, in a form that adds up across accounts (no addresses, ids or URLs)
  const why = (r) => (r.ok ? 'time budget reached' : String((r.error && r.error.message) || 'error').replace(/https?:\/\/\S+/g, '').replace(/0x[0-9a-f]{6,}|[0-9a-f]{8}-[0-9a-f-]{27,}/gi, '…').replace(/\s+/g, ' ').trim().slice(0, 80));
  results.forEach((r, i) => { if (r.ok) { if (r.value) built.set(subs[i].id, r.value); } else { failedAt.push(i); lastErr.set(i, why(r)); console.warn(`row failed ${subs[i].id}: ${r.error && r.error.message}`); } });
  if (skipped) console.warn(`out of time after ${((Date.now() - started) / 1000).toFixed(0)}s: ${skipped} of ${subs.length} accounts not built this run`);
  // a failed row is built once more, after a pause and two at a time (one of its many requests timed out or was refused
  // under load), while the budget lasts
  if (failedAt.length) {
    await sleep(3000);
    const again = await U.pLimit(failedAt.map((i) => async () => (over() ? null : buildRow(subs[i]))), 2);
    again.forEach((r, j) => { const sa = subs[failedAt[j]]; if (r.ok && r.value) built.set(sa.id, r.value); else { lastErr.set(failedAt[j], why(r)); console.warn(`row failed again ${sa.id}: ${r.ok ? 'time budget reached' : r.error && r.error.message}`); } });
  }
  // still failing: on GitHub's runners Meridian's API refuses some requests under load (built from a PC every account
  // builds: 2026-10-16, 325 of 325), so one last try after a longer pause, one account at a time, while the budget lasts
  const left = failedAt.filter((i) => !built.has(subs[i].id));
  if (left.length && Date.now() - started + 20000 < budgetMs) {
    await sleep(20000);
    const last = await U.pLimit(left.map((i) => async () => (over() ? null : buildRow(subs[i]))), 1);
    last.forEach((r, j) => { const sa = subs[left[j]]; if (r.ok && r.value) built.set(sa.id, r.value); else { lastErr.set(left[j], why(r)); console.warn(`row failed a third time ${sa.id}: ${r.ok ? 'time budget reached' : r.error && r.error.message}`); } });
  }
  // rows built with a part read in vain (row.soft: volume, the exchange's own figures; fills or candles without an earlier
  // drift to stand in) are built once more while the budget lasts, and the fuller row kept
  const softIx = subs.map((sa, i) => i).filter((i) => needsRebuild(built.get(subs[i].id)));
  if (softIx.length && Date.now() - started + 10000 < budgetMs) {
    const again = await U.pLimit(softIx.map((i) => async () => (over() ? null : buildRow(subs[i]))), 2);
    again.forEach((r, j) => { const id = subs[softIx[j]].id; if (r.ok && r.value && (r.value.soft || []).length < (built.get(id).soft || []).length) built.set(id, r.value); });
  }
  // positions held the other way round by another account in the same minutes, over the rows built now
  AN.markMirrors(built, new Map(Array.from(built).filter(([, r]) => r.legs && !AN.known(r)).map(([id, r]) => [id, r.legs])), lastRow, { whole: built.size === subs.length });
  // (nor what the pages work out again from a row's parts, AN.copyKeep)
  for (const r of built.values()) { delete r.legs; if (r.copy) for (const k of ['leaderBps', 'copyBps', 'edgeLeft']) delete r.copy[k]; }
  // the exchange's figures against the site's own count of each account. If it says 0 for most of those that made or lost money, the
  // figures are gone, not the money: then nothing is written, as when a field is missing
  const moved = Array.from(built.values()).filter((r) => r.own && Math.abs(r.own.pnl || 0) > r.own.near), blank = moved.filter((r) => r.stats.all.pnl === 0).length;
  const zeroed = blank >= 5 && blank * 2 > moved.length ? `the exchange gives a net PnL of 0 for ${blank} of ${moved.length} accounts whose money says otherwise` : null;
  const control = AN.controlOf(Array.from(built.values())); for (const r of built.values()) delete r.own;
  if (control) console.log(`  counted by the site too: net PnL differs in ${control.pnl.off} of ${control.pnl.of} accounts (at most $${control.pnl.max}), closed positions in ${control.closed.off} of ${control.closed.of} (${control.closed.max}), wins in ${control.won.off} (${control.won.max})`);
  if (control && control.pnl.off * 20 > control.pnl.of) console.warn('::warning::the exchange\'s net PnL differs from its own ledger in more than one account of twenty');
  const ownN = Array.from(built.values()).filter((r) => r.basis === 'own').length; if (ownN * 4 > built.size) console.warn(`::warning::the exchange gave no performance figures for ${ownN} of ${built.size} accounts: the site worked them out itself`);
  // the record since the site first called an account Copyable: kept whatever becomes of it, so the list can show how its
  // own label has done (AN.labelRecord)
  AN.keepSince(Array.from(built.values()), prevs, Date.now());
  const failedIx = failedAt.filter((i) => !built.has(subs[i].id)), failed = failedIx.length;
  const failReasons = {}; for (const i of failedIx) { const w = lastErr.get(i) || 'error'; failReasons[w] = (failReasons[w] || 0) + 1; }

  const merged = mergeRows(subs, built, built.size < subs.length ? prevs : []);
  const { carried, missing } = merged, rows = merged.rows.filter((r) => !(r && U.isExcluded(r.account)));   // left-out wallets (U.EXCLUDED)
  // partial: not every account was built by this run (carried: rows from an earlier snapshot; missing: accounts without a row)
  const softN = rows.filter((r) => r && !r.carried && r.soft).length;   // built with a part read in vain (row.soft)
  const out = { builtAt: Date.now(), dataAt: clock.at() || undefined, rows, partial: failed > 0 || skipped > 0, soft: softN, control: control || undefined, source: process.env.GITHUB_ACTIONS ? 'github-actions' : 'local', accounts: subs.length, failed, failReasons, skipped, retried: failedAt.length, carried, missing, budgetS: budgetMs / 1000, durationMs: Date.now() - started };
  if (ctx.copy.missing.length) out.booksMissing = ctx.copy.missing;
  out.track = AN.track(rows);   // how the label would have done over the last weeks: a line above Copy trading's list
  const fullAt = fullAtOf(out, prevs); if (fullAt) out.fullAt = fullAt;
  // a build that would replace the published snapshot with an empty or cut-short list writes nothing: the step fails,
  // and the deploy sends the published one out again (scripts/keep-live.mjs)
  const refused = !built.size ? 'no account was built' : zeroed || publishProblem(out, prevs);
  clearTimeout(endT); try { writeAtomic(keptFile, JSON.stringify(kept)); } catch (e) { console.warn('the build\'s cache was not saved:', e.message); }
  // nothing built this run: no file, so keep-live sends the published one out with its own build time (written, it said
  // "built now" over rows all carried, and the pages' stale notes stayed quiet for up to a week)
  if (!built.size) { console.error(`leaderboard.json not written: no account was built this run (${failed} failed${skipped ? ', ' + skipped + ' not reached' : ''})`); process.exit(1); }
  if (refused) { console.error(`leaderboard.json not written: ${refused}`); process.exit(1); }
  const text = JSON.stringify(out);
  writeAtomic(path.join(outDir, 'leaderboard.json'), text);   // whole or not at all: a step stopped mid-write deploys no half file
  try { writeAtomic(lastLbFile, text); } catch (e) { console.warn('the leaderboard was not kept for the next run:', e.message); }
  if (text.length > 20e6) console.warn(`::warning::leaderboard.json is ${(text.length / 1e6).toFixed(1)} MB: Cloudflare takes 25 MB a file`);
  console.log(`  ${quietN} accounts as they were (no position, no trade in 30 days, same balance and volume)`);
  const profiled = rows.filter((r) => r.copy && r.copy.driftN).length;
  // (24 of 98 did within one half hour while one minute's books decided: AN.keepBooks)
  const shares = rows.map((r) => [r.copy, (lastRow.get(r.sid) || {}).copy]).filter(([x, y]) => x && y && x.closed === y.closed).map((two) => two.map((x) => (AN.copyKeep(x) || {}).kept)).filter(([x, y]) => x != null && y != null);
  console.log(`  a copier's share: ${shares.filter(([x, y]) => Math.abs(x - y) >= 10).length} of ${shares.length} moved by 10 points or more without a new closed position`);
  console.log(`wrote ${path.join(outDir, 'leaderboard.json')}: ${rows.length} rows (${built.size} built${softN ? ` (${softN} with a part read in vain)` : ''}, ${carried} carried over, ${missing} missing; ${profiled} with fill drift, ${ctx.copy.candles.size()} candle windows${ctx.copy.candles.failed() ? ', ' + ctx.copy.candles.failed() + ' of them unread' : ''}), ${failed} failed (${failedAt.length} retried), ${skipped} skipped, ${((Date.now() - started) / 1000).toFixed(1)}s`);
  if (!built.size) process.exit(1);   // (not reached: a run that built nothing writes no file, above)
  // the levels last, once the leaderboard is written, in the time that is left: whatever goes wrong here leaves it as it is, and
  // the site the levels it has (keep-live)
  const t0 = Date.now(), room = Math.min(LEVELS_MAX, deadline - t0), file = path.join(outDir, 'levels.json');
  try {
    if (room < 10000) throw new Error('the build took all of its time');
    const { file: levels, asked } = await levelsOf(rows, ref, { signal: AbortSignal.any([stop.signal, AbortSignal.timeout(room)]) }), text = JSON.stringify(levels); writeAtomic(file, text);
    console.log(`wrote ${file}: ${levels.rows.length} accounts with an open position${levels.failed ? ` (${levels.failed} of them not read whole)` : ''}, ${(text.length / 1024).toFixed(1)} KB, ${asked} requests in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  } catch (e) { console.warn(`::warning::levels.json not written: ${e.message}. The maps go on from the last one`); }
}
if (doPerps) {
  // a failure before any row is written leaves no file: the deploy then sends the published one out again (keep-live)
  try { await buildPerps(); } catch (e) { console.error('perps snapshot failed:', (e && (e.stack || e.message)) || e); process.exit(1); }
}
