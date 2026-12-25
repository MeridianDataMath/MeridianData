// The source market's price at the moment of a bet (scripts/build-snapshot.mjs: attachPricesAtBet and what it is made of),
// against stand-ins of Polymarket, Kalshi and the exchange's question list: which price is taken, which is refused, which
// legs are on one match, and what is asked again. No network; the pauses between requests are cut short.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'md-prices-')), file = path.join(dir, 'prices.json');
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
process.argv.push('--cache', file);   // (the builder reads it when it is loaded)
const wait = globalThis.setTimeout; globalThis.setTimeout = (f, ms, ...a) => wait(f, ms > 15000 ? ms : 0, ...a);
const { attachPricesAtBet, polymarketAt, kalshiMid, kalshiGroups, kalshiKey, KALSHI_SPREAD, restorePrices, slipPrices, updateCache } = await import('../scripts/build-snapshot.mjs');
const P = globalThis.MD.predict, SITE = globalThis.MD.api.SITE_URL + '/data/';

// ---- the stand-in world: what each source knows (reset by every test) and what it was asked
const NOW = Math.floor(Date.now() / 1000), H = 3600, D = 86400, near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, `${msg || ''} ${a} is not ${b}`);
let world, asked;
const fresh = () => { world = { gamma: {}, src: {}, pm: {}, minutes: {}, hours: {}, old: {}, cutoff: NOW - 60 * D, refuse: new Set(), site: {} }; asked = { gamma: 0, list: 0, pm: 0, kalshi: 0, archive: 0, site: [] }; for (const f of fs.readdirSync(dir)) if (/^prices/.test(f)) fs.rmSync(path.join(dir, f)); };
const json = (x, status = 200) => new Response(JSON.stringify(x), { status, headers: { 'content-type': 'application/json' } }), refused = () => json({ error: 'no' }, 403);
const within = (list, q) => (list || []).filter((c) => c.end_period_ts >= Number(q.get('start_ts')) && c.end_period_ts <= Number(q.get('end_ts')));
globalThis.fetch = async (url, opts) => {
  const u = new URL(url), q = u.searchParams;
  if (url.startsWith(SITE)) { const f = url.slice(SITE.length); asked.site.push(f); return world.refuse.has(f) ? json({}, 503) : world.site[f] ? json(world.site[f]) : new Response('<h1>404</h1>', { status: 404 }); }
  if (u.host.startsWith('gamma')) { asked.gamma++; return world.refuse.has('gamma') ? refused() : u.pathname !== '/markets/keyset' ? json([]) : json({ markets: q.getAll('condition_ids').filter((id) => world.gamma[id]).map((id) => ({ conditionId: id, clobTokenIds: JSON.stringify([world.gamma[id].token, 'no']), events: [Object.assign({ id: 1 }, world.gamma[id].event)] })) }); }
  if (u.host.startsWith('data-api')) {
    asked.pm++; if (world.refuse.has('pm') || world.refuse.has(q.get('token_id'))) return refused();
    const all = (world.pm[q.get('token_id')] || []).map(([timestamp, price, resolution_seconds = 300]) => ({ timestamp, price: String(price), resolution_seconds }));
    if (q.has('as_of')) return json({ data: all.filter((x) => x.timestamp <= Number(q.get('as_of'))).slice(-1) });
    return json({ data: all.filter((x) => x.timestamp >= Number(q.get('start')) && x.timestamp < Number(q.get('end'))) });
  }
  if (u.host.includes('kalshi')) {
    if (u.pathname.endsWith('/cutoff')) return json({ market_settled_ts: new Date(world.cutoff * 1000).toISOString() });
    const list = q.get('period_interval') === '60' ? world.hours : world.minutes, old = u.pathname.match(/historical\/markets\/(.+)\/candlesticks$/);
    asked[old ? 'archive' : 'kalshi']++; if (world.refuse.has('kalshi')) return refused();
    if (old) return world.old[old[1]] ? json({ candlesticks: within(world.old[old[1]], q) }) : json(world.moved ? { error: { code: 'not_found', message: 'not found' } } : { error: { code: 'failed_to_get_market_by_ticker:_not_found', message: 'failed to get market by ticker: not found' } }, 404);
    if (world.moved) return json({ candles: [] });
    return json({ markets: q.get('market_tickers').split(',').filter((k) => world.minutes[k] || world.hours[k]).map((k) => ({ market_ticker: k, candlesticks: within(list[k], q) })) });
  }
  asked.list++; const { variables: v } = JSON.parse(opts.body);
  return json({ data: { conditions: { pageInfo: {}, nodes: v.filter.conditionIds.map((id) => ({ conditionId: id, similarMarket: world.src[id] ? { markets: [world.src[id]] } : null })) } } });
};
/** a candle that ended at t with this book */
const candle = (t, bid, ask) => ({ end_period_ts: t, yes_bid: { close_dollars: String(bid) }, yes_ask: { close_dollars: String(ask) } });
let ids = 0; const id = () => '0x' + (++ids).toString(16).padStart(64, '0');
/** a question of Kalshi's, or of Polymarket's (its price from the five-minute samples given) */
const kalshi = (ticker, side = 'yes') => { const c = id(); world.src[c] = `https://kalshi.example/x?op_market_ticker=${ticker.toLowerCase()}&op_order_side=${side}`; return c; };
const poly = (event, samples) => { const c = id(); world.gamma[c] = { token: 't' + c.slice(-6), event }; world.pm['t' + c.slice(-6)] = samples; return c; };
/** a bet of 1 against `cp` on these questions ('-' in front: on NO), placed at t (seconds) */
const bet = (legs, t, { cp = 1, cat = 'sports', done } = {}) => P.norm({ predictionId: id(), predictor: '0x' + 'b'.repeat(40), counterparty: '0x' + 'a'.repeat(40), predictorCollateral: '1' + '0'.repeat(18), counterpartyCollateral: cp + '0'.repeat(18), createdAt: new Date(t * 1000).toISOString(), settled: false,
  pickConfig: { pickConfigId: id(), resolved: false, picks: legs.map((l) => ({ conditionId: l.replace('-', ''), predictedOutcome: l[0] === '-' ? 'NO' : 'YES', condition: { question: 'Q', endTime: t + D, settled: !!done, settledAt: done || null, category: { name: cat[0].toUpperCase() + cat.slice(1), slug: cat } } })) } });
const again = (norms) => norms.map((n) => { const m = JSON.parse(JSON.stringify(n)); m.vig = m.sameEvent = undefined; for (const k of m.picks) k.priceAtBet = undefined; return m; });
const kept = () => JSON.parse(fs.readFileSync(file, 'utf8')).preds;
/** what a build publishes of these predictions (their status and slips files), and a price cache as it left it */
const publish = (norms, builtAt = Date.now(), durationMs) => { const out = { 'predict-status.json': { builtAt, durationMs, vigCoverage: norms.filter((n) => n.vig != null).length } }; for (const n of norms) { const f = 'slips/' + n.id.slice(2, 4) + '.json'; (out[f] = out[f] || { slips: {} }).slips[n.id] = P.slim(n); } return JSON.parse(JSON.stringify(out)); };
const store = (norms, prices) => fs.writeFileSync(file, JSON.stringify({ v: 1, preds: Object.fromEntries(norms.map((n, i) => [n.id, { p: prices[i], ids: n.picks.map((k) => k.id), at: 1 }])) }));
/** a bet whose id begins with these two digits, so in the slips file of that name */
const under = (two, n) => { n.id = '0x' + two + n.id.slice(4); return n; };
/** these published files as this machine's copy (texts as they are: a file cut off) */
const mine = path.join(dir, 'mine'), copy = (files) => { fs.rmSync(mine, { recursive: true, force: true }); for (const [f, x] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(mine, f)), { recursive: true }); fs.writeFileSync(path.join(mine, f), typeof x === 'string' ? x : JSON.stringify(x)); } };

test('Kalshi\'s price is the middle of the book at the end of the last minute before the bet; a book that says no price gives none', () => {
  const T = 1000000;
  near(kalshiMid([candle(T - 60, 0.4, 0.42), candle(T, 0.5, 0.54), candle(T + 60, 0.8, 0.82)], T), 0.52, 'the minute that ended with the bet, never one after it');
  near(kalshiMid([candle(T - 30, 0.5, 0.54), candle(T - 3600, 0.1, 0.12)], T), 0.52, 'in any order');
  near(kalshiMid([{ end_period_ts: T - 60, yes_bid: { close: '0.4000' }, yes_ask: { close: '0.4200' } }], T), 0.41, 'its archive names the fields otherwise');
  assert.equal(kalshiMid([], T), undefined, 'no candle: not known'); assert.equal(kalshiMid([candle(T + 1, 0.4, 0.42)], T), undefined);
  assert.equal(kalshiMid([candle(T, 0, 0.3)], T), null, 'nobody bids'); assert.equal(kalshiMid([candle(T, 0.4, 1)], T), null, 'nobody asks');
  assert.equal(kalshiMid([candle(T - 60, 0.4, 0.42), candle(T, 0.2, 0.6)], T), null, 'too wide to mean anything, whatever the book was before');
  near(kalshiMid([candle(T, 0.4, 0.4 + KALSHI_SPREAD)], T), 0.45, 'the limit itself still counts');
});

test('Kalshi is asked for as many legs a request as it takes, the newest bets first', () => {
  const T = 2000000, legs = Array.from({ length: 450 }, (_, i) => ({ k: 'M' + (i % 130), t: T - ((i * 7919) % 450) * 600 })), groups = kalshiGroups(legs, H, 60);
  assert.equal(groups.reduce((a, g) => a + g.legs.length, 0), 450); assert.equal(groups[0].to, T, 'the newest first');
  for (const g of groups) {
    assert.ok(g.k.size <= 100 && g.k.size * ((g.to - g.from) / 60 + 1) <= 10000, `${g.k.size} markets over ${(g.to - g.from) / 60} minutes`);
    for (const l of g.legs) assert.ok(g.k.has(l.k) && g.from <= l.t - H && l.t <= g.to, 'an hour before every bet is in the window');
  }
  assert.ok(groups.length < 90, String(groups.length));
  assert.deepEqual(kalshiGroups([{ k: 'A', t: 90000 }, { k: 'B', t: 90000 }], H, 60, 1, 5000).length, 2, 'the archive takes one market');
});

test('Kalshi\'s markets on one game share a match key; a date or a year is no match', () => {
  assert.equal(new Set(['KXEPLGAME-26DEC26TOTBOU-TOT', 'KXEPLTOTAL-26DEC26TOTBOU-3', 'KXEPLBTTS-26DEC26TOTBOU'].map(kalshiKey)).size, 1);
  assert.notEqual(kalshiKey('KXEPLGAME-26DEC26TOTBOU-TOT'), kalshiKey('KXEPLGAME-26DEC26ARSCHE-ARS'));
  assert.notEqual(kalshiKey('KXBTCD-26DEC2417-T90000'), kalshiKey('KXETHD-26DEC2417-T3000'), 'two assets at one hour'); assert.equal(kalshiKey('KXBTCD-26DEC2417-T90000'), kalshiKey('KXBTCD-26DEC2417-T95000'));
  assert.notEqual(kalshiKey('KXNFLDPOTY-27-A'), kalshiKey('KXNFLMVP-27-B')); assert.notEqual(kalshiKey('KXCPIYOY-26DEC-T3'), kalshiKey('KXFED-26DEC-T4'));
});

test('Polymarket\'s price: as last seen before the bet; from five-minute samples only where they agree around it, and never the payout', async () => {
  fresh(); const at = (list, t) => { world.pm.x = list; return polymarketAt('x', t, NOW); };
  assert.equal(await at([[NOW - 2 * D - 40, 0.61, 60], [NOW - 2 * D + 20, 0.8, 60]], NOW - 2 * D), 0.61, 'a recent bet: the last observation'); assert.equal(asked.pm, 1);
  const t = NOW - 20 * D;
  assert.equal(await at([[t - 400, 0.4], [t - 100, 0.42], [t + 200, 0.45], [t + 500, 0.7]], t), 0.42, 'an older one: the sample before it');
  assert.equal(await at([[t - 100, 0.42], [t + 200, 0.55]], t), null, 'the price ran in those five minutes: not known');
  assert.equal(await at([[t - 100, 0.42], [t + 200, 1, 0]], t), null, 'the market settled next: its payout is no price');
  assert.equal(await at([[t - 100, 0.42, 1800], [t + 1700, 0.43, 1800]], t), null, 'samples half an hour apart are none');
  assert.equal(await at([[t + 3000, 0.3], [t + 3300, 0.6]], t), 0.3, 'no sample in the hours before: the first after'); assert.equal(await at([], t), null);
  assert.equal(await at([], NOW - H), undefined, 'a bet of the last hours: asked again later');
  world.refuse.add('pm'); await assert.rejects(() => at([], t), 'a refusal is not "there is none"');
});

test('a question of Kalshi\'s gets its price at the bet: its side, a NO pick, a market that did not move, one long settled', async () => {
  fresh(); const t = NOW - 5 * D;
  world.minutes = { 'KXA-26DEC20AABB-AA': [candle(t - 600, 0.3, 0.32), candle(t - 30, 0.6, 0.62), candle(t + 30, 0.9, 0.92)], 'KXB-26DEC20CCDD-CC': [candle(t - 30, 0.2, 0.7)] };
  world.hours = { 'KXC-26DEC20EEFF-EE': [candle(t - 2 * D, 0.44, 0.46)] };
  world.old = { 'KXD-26SEP20GGHH-GG': [candle(NOW - 80 * D - 30, 0.7, 0.72)] };
  const yes = kalshi('KXA-26DEC20AABB-AA'), turned = kalshi('KXA-26DEC20AABB-AA', 'no');
  const norms = [bet([yes], t), bet(['-' + yes], t), bet([turned], t), bet([kalshi('KXB-26DEC20CCDD-CC')], t), bet([kalshi('KXC-26DEC20EEFF-EE')], t), bet([kalshi('KXD-26SEP20GGHH-GG')], NOW - 80 * D, { done: NOW - 79 * D }), bet([id()], t)];
  assert.deepEqual(await attachPricesAtBet(norms), { polymarket: null, kalshi: null });
  assert.deepEqual(norms.map((n) => n.picks[0].priceAtBet), [0.61, 0.61, 0.39, null, 0.45, 0.71, null]);
  near(norms[0].vig, 0.5 - 0.61, 'a YES pick'); near(norms[1].vig, 0.5 - 0.39, 'a NO pick'); near(norms[2].vig, 0.5 - 0.39, 'the question\'s YES is that market\'s NO');
  assert.deepEqual(norms.map((n) => n.kalshi), [true, true, true, false, true, true, false]); assert.equal(asked.archive, 1);
  // what is known, and what the source has answered that it does not have, is not asked for again
  asked.kalshi = asked.archive = 0; const next = again(norms); await attachPricesAtBet(next);
  assert.deepEqual([asked.kalshi, asked.archive, asked.pm], [0, 0, 0]); assert.deepEqual(next.map((n) => n.picks[0].priceAtBet), [0.61, 0.61, 0.39, null, 0.45, 0.71, null]);
});

test('combos: the legs of one game are one match on Kalshi too; with a leg from each source only what is known to be apart counts', async () => {
  fresh(); const t = NOW - 20 * D, k = (ticker) => { world.minutes[ticker] = [candle(t - 30, 0.49, 0.51)]; return kalshi(ticker); }, sample = [[t - 100, 0.5], [t + 200, 0.5]];
  const win = k('KXEPLGAME-26DEC05TOTBOU-TOT'), total = k('KXEPLTOTAL-26DEC05TOTBOU-3'), other = k('KXEPLGAME-26DEC05ARSCHE-ARS'), btc = k('KXBTCD-26DEC0517-T90000');
  const game = poly({ id: 5, gameId: 77 }, sample), cup = poly({ id: 6 }, sample), vote = poly({ id: 7 }, sample);
  const norms = [bet([win, total], t, { cp: 3 }), bet([win, other], t, { cp: 3 }), bet([win, game], t, { cp: 3 }), bet([win, cup], t, { cp: 3, cat: 'sports' }), bet([win, vote], t, { cp: 3, cat: 'politics' }), bet([btc, game], t, { cp: 3 }), bet([btc, vote], t, { cp: 3, cat: 'politics' })];
  await attachPricesAtBet(norms); for (const n of norms) near(n.vig, 0, 'every leg has its price');
  assert.deepEqual(norms.map((n) => n.sameEvent), [true, false, null, null, false, false, null], 'one game; two games; a game on both sides; a game and a sports question; a game and a vote; a price and a game; two questions that are no games');
  const c = P.aggregate(norms, { records: false }).vig.coverage; assert.deepEqual([c.clean, c.total, c.kalshi, c.sameEvent], [3, 7, 3, 1]);
});

test('a price once known stays when its source refuses to say it again; what failed is asked again, what was answered is not', async () => {
  fresh(); const t = NOW - 20 * D, a = poly({ id: 1 }, [[t - 100, 0.4], [t + 200, 0.4]]), b = poly({ id: 2 }, [[t - 100, 0.7], [t + 200, 0.7]]);
  const n = bet([a, b], t), prices = (x) => Object.fromEntries(x.picks.map((k) => [k.id, k.priceAtBet])); world.refuse.add('t' + b.slice(-6));
  assert.equal((await attachPricesAtBet([n])).polymarket instanceof Error, true, 'half of the requests failed: said'); assert.deepEqual(prices(n), { [a]: 0.4, [b]: null }); assert.equal(n.vig, null);
  // the next build, with everything refused
  world.refuse.add('pm'); const [m] = again([n]); await attachPricesAtBet([m]); assert.deepEqual(prices(m), { [a]: 0.4, [b]: null }, 'refused: the known one is kept');
  world.refuse.clear(); asked.pm = 0; const [l] = again([n]); await attachPricesAtBet([l]); assert.deepEqual(prices(l), { [a]: 0.4, [b]: 0.7 }); assert.equal(asked.pm, 1, 'only the missing one was asked for');
  near(l.vig, 0.5 - 0.28); assert.equal(kept()[n.id].x, undefined);
});

test('a market Kalshi does not have (any more) is an answer, no refusal: the others are read, and it is asked for again for a week only', async () => {
  fresh(); const t = NOW - 2 * D, gone = (i, at) => bet([kalshi('KXGONE-26DEC2' + i + 'AA-X')], at); world.old = { 'KXD-26SEP20GGHH-GG': [candle(NOW - 80 * D - 30, 0.7, 0.72)] };
  const lost = Array.from({ length: 7 }, (_, i) => gone(i, t - i * 60)), long = gone(9, NOW - 9 * D), known = bet([kalshi('KXD-26SEP20GGHH-GG')], NOW - 80 * D, { done: NOW - 79 * D }), all = [...lost, long, known];
  assert.deepEqual(await attachPricesAtBet(all), { polymarket: null, kalshi: null }, 'no part that failed'); assert.equal(known.picks[0].priceAtBet, 0.71, 'read, although seven before it were not there');
  asked.archive = 0; const next = again(all); assert.equal((await attachPricesAtBet(next)).kalshi, null); assert.equal(asked.archive, 7, 'the one of nine days ago has no price for good'); assert.equal(kept()[long.id].x, 1); assert.equal(kept()[lost[0].id], undefined);
  // Kalshi's address gone, or its answer in another form: nothing it said, so nothing is settled by it
  world.moved = true; const [old] = again([long]); fs.rmSync(file); assert.match((await attachPricesAtBet([old])).kalshi.message, /refused/); assert.equal(kept()[long.id], undefined);
});

test('a lost price cache: every price comes back from the last published snapshot, the vigs the same to the last digit, and no source is asked for them', async () => {
  fresh(); const t = NOW - 90 * D, q = () => id(), all = [bet([q()], t, { cp: 2 }), under('ab', bet([q(), '-' + q(), q()], t, { cp: 7 })), under('ab', bet([q(), q()], t)), bet([q()], t)];
  store(all, [[0.3127], [0.7419, 0.1383, 0.0971], [0.55, null], [null]]); await attachPricesAtBet(all); assert.deepEqual(all.map((n) => n.vig != null), [true, true, false, false]);
  world.site = publish(all); fs.rmSync(file);
  const back = again(all); assert.equal(await restorePrices(back, []), 3); await attachPricesAtBet(back);
  back.forEach((n, i) => { assert.equal(n.vig, all[i].vig); assert.equal(n.fairAtBet, all[i].fairAtBet); assert.deepEqual(n.picks.map((k) => k.priceAtBet), all[i].picks.map((k) => k.priceAtBet)); });
  assert.deepEqual(asked.site.slice().sort(), ['predict-status.json', 'slips/00.json', 'slips/ab.json']); assert.equal(asked.pm + asked.kalshi, 0);
  // the cache is whole again: the next build asks the site for its status only
  asked.site = []; assert.equal(await restorePrices(again(all), []), 0); assert.deepEqual(asked.site, ['predict-status.json']);
  // a copy of this machine with as many prices is read instead of the site's files, one with fewer is not
  for (const [list, files] of [[all, 1], [all.slice(0, 1), 3]]) { copy(publish(list, Date.now() - H * 1000)); fs.rmSync(file); asked.site = []; assert.equal(await restorePrices(again(all), [path.join(dir, 'none'), mine]), 3); assert.equal(asked.site.length, files); }
  // whatever is left of the cache: an empty file, half of one, one that holds nothing
  const text = fs.readFileSync(file, 'utf8');
  for (const x of ['', text.slice(0, 90), '{}', 'null', '{"preds":null}']) { fresh(); world.site = publish(all); fs.writeFileSync(file, x); const next = again(all); assert.equal(await restorePrices(next, []), 3, x); await attachPricesAtBet(next); assert.deepEqual(next.map((n) => n.vig), all.map((n) => n.vig)); }
});

test('one lost price is noticed: the cache is counted as the snapshot counts its own, those placed before its build began and without self-matches', async () => {
  fresh(); const t = NOW - 90 * D, old = [bet([id()], t), bet([id(), id()], t), bet([id()], t)], self = bet([id()], t), later = [2, 3].map((h) => bet([id()], NOW - h * H)); self.counterparty = self.predictor;
  store(old, [[0.3], [0.6, 0.2], [0.35]]); await attachPricesAtBet(old); world.site = publish(old, (NOW - D) * 1000, 8 * 60000); later.push(bet([id()], NOW - D - 240));   // (the last while that snapshot was being built)
  // more entries than the snapshot counts, and one of its three is not among them
  store([old[0], old[1], self, ...later], [[0.3], [0.6, 0.2], [0.5], [0.4], [0.4], [0.4]]);
  const next = again([...old, self, ...later]); assert.equal(await restorePrices(next, []), 1); await attachPricesAtBet(next); assert.equal(next[2].picks[0].priceAtBet, 0.35);
  asked.site = []; assert.equal(await restorePrices(again([...old, self, ...later]), []), 0); assert.deepEqual(asked.site, ['predict-status.json'], 'whole again');
});

test('of a copy on this machine that was cut off while it was written comes what can be read, the rest from the site; a file the site does not give stops nothing the copy has', async () => {
  fresh(); const t = NOW - 90 * D, all = ['00', 'ab', 'cd'].map((two) => under(two, bet([id()], t))), prices = [[0.3], [0.4], [0.5]]; store(all, prices); await attachPricesAtBet(all); world.site = publish(all, Date.now() - H * 1000);
  // newer than the site's: its status is there, one file is whole, one is half a file, one is not there yet
  const { 'slips/cd.json': none, ...part } = publish(all); part['slips/ab.json'] = JSON.stringify(part['slips/ab.json']).slice(0, 60); copy(part); fs.rmSync(file);
  assert.equal(await restorePrices(again(all), [mine]), 3); assert.deepEqual(Object.values(kept()).map((x) => x.p[0]).sort(), [0.3, 0.4, 0.5]); assert.deepEqual(asked.site.slice().sort(), ['predict-status.json', 'slips/ab.json', 'slips/cd.json']);
  copy(publish(all.slice(0, 2), Date.now() - 2 * H * 1000)); fs.rmSync(file); world.refuse.add('slips/ab.json'); assert.equal(await restorePrices(again(all), [mine]), 3);
});

test('prices are lost and the site does not say what it has: no build from an older copy on this machine, and the next one finds the loss again', async () => {
  fresh(); const t = NOW - 90 * D, all = [bet([id()], t), bet([id()], t), bet([id()], t)]; store(all, [[0.3], [0.4], [0.5]]); await attachPricesAtBet(all); world.site = publish(all); copy(publish(all.slice(0, 2), Date.now() - 9 * D * 1000));
  for (const left of [all.slice(0, 1), []]) {
    store(left, [[0.3]]); const was = fs.readFileSync(file, 'utf8'); world.refuse.add('predict-status.json');
    await assert.rejects(() => restorePrices(again(all), [mine]), /the last snapshot, which has its prices, was not read/); assert.equal(fs.readFileSync(file, 'utf8'), was);
    world.refuse.clear(); assert.equal(await restorePrices(again(all), [mine]), 3 - left.length);
  }
  // nothing is missing that this machine knows of: the build goes on
  world.refuse.add('predict-status.json'); assert.equal(await restorePrices(again(all), [mine]), 0);
});

test('an older copy of the price cache gets what it lacks; a price it knows stays, whatever the snapshot says', async () => {
  fresh(); const t = NOW - 90 * D, a = bet([id()], t), b = bet([id(), id()], t), c = bet([id()], t);
  store([a, b, c], [[0.9], [0.6, 0.2], [0.35]]); await attachPricesAtBet([a, b, c]); world.site = publish([a, b, c]);
  store([a, b], [[0.4], [0.5, null]]); const next = again([a, b, c]); assert.equal(await restorePrices(next, []), 2); await attachPricesAtBet(next);
  assert.deepEqual(next.map((n) => n.picks.map((k) => k.priceAtBet)), [[0.4], [0.5, 0.2], [0.35]]);
});

test('prices the last snapshot has and this build could not read stop it, and what was read is kept: its own snapshot would replace their only copy', async () => {
  fresh(); const t = NOW - 90 * D, all = ['00', 'ab', 'cd'].map((two) => under(two, bet([id()], t))); store(all, [[0.3], [0.4], [0.5]]); await attachPricesAtBet(all); world.site = publish(all); fs.rmSync(file);
  world.refuse.add('predict-status.json'); await assert.rejects(() => restorePrices(again(all), []), /no price cache, and the last snapshot, which has its prices, was not read/); world.refuse.clear();
  world.refuse.add('slips/ab.json'); await assert.rejects(() => restorePrices(again(all), []), /1 of 3 files with prices the cache lacks were not read .*would replace their only copy/); assert.deepEqual(Object.values(kept()).map((x) => x.p[0]).sort(), [0.3, 0.5]);
  world.refuse.clear(); assert.equal(await restorePrices(again(all), []), 1); assert.equal(kept()[all[1].id].p[0], 0.4);
  // with a cache of its own a build goes on when the site does not answer; a site without a snapshot has nothing to lose
  world.refuse.add('predict-status.json'); assert.equal(await restorePrices(again(all), []), 0); fresh(); assert.equal(await restorePrices(again(all), []), 0);
});

test('a published slip gives its prices to the same legs only: side and question at every place, one reworded question allowed', () => {
  const n = bet([id(), '-' + id(), id()], NOW - 90 * D); n.picks.forEach((k, i) => { k.q = 'Question ' + i; k.priceAtBet = [0.1, 0.2, 0.3][i]; });
  const row = (f) => { const s = JSON.parse(JSON.stringify(P.slim(n))); if (f) f(s.k); return slipPrices(n, s); };
  assert.deepEqual(row(), [0.1, 0.2, 0.3]); assert.deepEqual(row((k) => { k[1][0] = 'Question 1, reworded'; }), [0.1, 0.2, 0.3]); assert.deepEqual(row((k) => { k[0][6] = null; }), [null, 0.2, 0.3]);
  assert.equal(row((k) => { k.reverse(); }), null, 'another order'); assert.equal(row((k) => { [k[0], k[2]] = [k[2], k[0]]; for (const x of k) x[5] = null; }), null, 'two legs on the same side changed places (a decided leg has no id there)'); assert.equal(row((k) => { k[1][1] = 1; }), null, 'the other side');
  assert.equal(row((k) => { k.pop(); }), null); assert.equal(row((k) => { k[2][5] = id(); }), null, 'another question by its id'); assert.equal(slipPrices(n, undefined), null, 'not in the snapshot');
});

test('bets priced from the last snapshot still get their match and their source from Kalshi\'s question', async () => {
  fresh(); const t = NOW - 20 * D, k = (ticker) => { world.minutes[ticker] = [candle(t - 30, 0.49, 0.51)]; return kalshi(ticker); }, all = [bet([k('KXEPLGAME-26DEC05TOTBOU-TOT'), k('KXEPLTOTAL-26DEC05TOTBOU-3')], t, { cp: 3 })];
  await attachPricesAtBet(all); assert.deepEqual([all[0].sameEvent, all[0].kalshi], [true, true]); world.site = publish(all); fs.rmSync(file); asked.kalshi = 0;
  const back = again(all); assert.equal(await restorePrices(back, []), 1); await attachPricesAtBet(back); assert.deepEqual([back[0].sameEvent, back[0].kalshi, asked.kalshi], [true, true, 0]);
});

test('a price cache that would lose prices, or cannot be read, stays beside the new one', () => {
  fresh(); const beside = () => fs.readdirSync(dir).filter((f) => /^prices-.+\.json$/.test(f)).map((f) => fs.readFileSync(path.join(dir, f), 'utf8')), all = [bet([id()], NOW), bet([id(), id()], NOW)];
  store(all, [[0.4], [0.5, 0.6]]); const was = fs.readFileSync(file, 'utf8'), preds = kept();
  updateCache({ resolved: { x: 1 } }); updateCache({ preds: Object.assign({}, preds, { more: { p: [0.7], ids: [id()] } }) }); assert.equal(beside().length, 0, 'nothing lost: nothing kept beside');
  store(all, [[0.4], [0.5, 0.6]]); updateCache({ preds: { [all[0].id]: preds[all[0].id] } }); assert.deepEqual(beside(), [was]); assert.equal(Object.keys(kept()).length, 1);
  fs.writeFileSync(file, was.slice(0, 80)); updateCache({ resolved: {} }); assert.ok(beside().includes(was.slice(0, 80)), 'half a file: whoever repairs it finds it'); assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { resolved: {} });
});

test('Kalshi has its minute a build, and no build waits for a source that refuses: its part is named, the other source\'s prices stand', async () => {
  // (bets three weeks apart: a request each)
  fresh(); const t = NOW - 20 * D, ticker = (i) => 'KXA-26DEC05AA' + i + '-X', mk = () => Array.from({ length: 8 }, (_, i) => { const at = t - i * 20 * D; world.minutes[ticker(i)] = [candle(at - 30, 0.5, 0.52)]; return bet([kalshi(ticker(i))], at); });
  const norms = mk(), pm = bet([poly({ id: 1 }, [[t - 100, 0.4], [t + 200, 0.4]])], t);
  // no time left: nothing is asked, nothing is wrong, the next build does it
  assert.deepEqual(await attachPricesAtBet([...norms, pm], null, { kalshiMs: -1 }), { polymarket: null, kalshi: null }); assert.equal(asked.kalshi, 0); assert.ok(norms.every((n) => n.vig == null)); assert.ok(pm.vig != null);
  world.refuse.add('kalshi'); const why = await attachPricesAtBet(again(norms)); assert.match(why.kalshi.message, /refused/); assert.equal(why.polymarket, null); assert.equal(asked.kalshi, 5, 'left alone after five refusals');
  assert.match((await attachPricesAtBet(again(norms.slice(0, 1)))).kalshi.message, /refused 1 of 1/, 'said where there is one bet to ask for, too');
  world.refuse.clear(); const back = again(norms); assert.equal((await attachPricesAtBet(back)).kalshi, null); assert.ok(back.every((n) => n.picks[0].priceAtBet === 0.51));
  // a few questions a build are looked up for their market, the rest in the next ones
  fresh(); const many = mk(); await attachPricesAtBet(many, null, { links: 4 }); assert.equal(many.filter((n) => n.vig != null).length, 4);
  // Polymarket's list of markets refused: said, and asked again, not taken for "these are not Polymarket's" (for a week)
  fresh(); const q = bet([poly({ id: 1 }, [[t - 100, 0.4], [t + 200, 0.4]])], t); world.refuse.add('gamma'); assert.match((await attachPricesAtBet([q])).polymarket.message, /refused/);
  world.refuse.clear(); const [r] = again([q]); assert.equal((await attachPricesAtBet([r])).polymarket, null); assert.equal(r.picks[0].priceAtBet, 0.4);
});
