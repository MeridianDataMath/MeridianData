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
const { attachPricesAtBet, polymarketAt, kalshiMid, kalshiGroups, kalshiKey, KALSHI_SPREAD } = await import('../scripts/build-snapshot.mjs');
const P = globalThis.MD.predict;

// ---- the stand-in world: what each source knows (reset by every test) and what it was asked
const NOW = Math.floor(Date.now() / 1000), H = 3600, D = 86400, near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, `${msg || ''} ${a} is not ${b}`);
let world, asked;
const fresh = () => { world = { gamma: {}, src: {}, pm: {}, minutes: {}, hours: {}, old: {}, cutoff: NOW - 60 * D, refuse: new Set() }; asked = { gamma: 0, list: 0, pm: 0, kalshi: 0, archive: 0 }; fs.rmSync(file, { force: true }); };
const json = (x, status = 200) => new Response(JSON.stringify(x), { status, headers: { 'content-type': 'application/json' } }), refused = () => json({ error: 'no' }, 403);
const within = (list, q) => (list || []).filter((c) => c.end_period_ts >= Number(q.get('start_ts')) && c.end_period_ts <= Number(q.get('end_ts')));
globalThis.fetch = async (url, opts) => {
  const u = new URL(url), q = u.searchParams;
  if (u.host.startsWith('gamma')) { asked.gamma++; return world.refuse.has('gamma') ? refused() : json(q.getAll('condition_ids').filter((id) => world.gamma[id]).map((id) => ({ conditionId: id, clobTokenIds: JSON.stringify([world.gamma[id].token, 'no']), events: [Object.assign({ id: 1 }, world.gamma[id].event)] }))); }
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
