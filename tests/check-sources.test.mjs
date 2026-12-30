// The watch over what the site reads from others (scripts/check-sources.mjs) against a stand-in for all of them (_sources.mjs):
// what counts as a change and what does not, what is asked when, and that the lists it goes by name all that js/ reads.
// When a problem is told is the health job's affair (deploy-health.test.mjs). No network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { root, withClock } from './_load.mjs';
import { A1, SITE, app, json, stream, world } from './_sources.mjs';
import { asked as hosts, blocked, definitions, routes, services, streams, texts, watch } from '../scripts/check-sources.mjs';

const H = 3600000, DAY = 24 * H, NOW = Date.UTC(2026, 11, 28, 23), just = (t, but) => { const all = { exchange: t, services: t, tried: t, size: t }; delete all[but]; return all; };
/** One run of the watch. turn: what the world answers otherwise; only: the part looked at (the others count as asked just now);
 *  streams: what the stream does otherwise, on a clock of its own, as the check waits 20 seconds for what does not come */
const run = async (turn = {}, { only, seen = {}, now = NOW, streams: s, ...o } = {}) => {
  const w = world(now, turn), log = [], go = () => watch({ site: SITE, now, seen: { since: NOW, live: true, ...seen, ...(only && just(now, only === 'app' ? 'tried' : only)) }, pace: 0, token: 't', log: (x) => log.push(x), fetchImpl: w.fetchImpl, WebSocketImpl: stream(s), ...o });
  const r = s ? await withClock(async (pass) => { let end; go().then((x) => { end = x; }); while (!end) await pass(5000); return end; }) : await go();
  return { ...r, wrong: Object.fromEntries(Object.entries(r.found).filter(([, what]) => what)), asked: w.asked, urls: w.urls, origins: w.origins, log: log.join('\n') };
};
const names = (r) => Object.keys(r.wrong).sort();

test('everybody answers as before: nothing to tell, each address asked once, as a visitor\'s browser asks; nobody is asked again before it is due', async () => {
  const r = await run(); assert.deepEqual([r.wrong, r.hints], [{}, []], r.log);
  // nothing twice, but for a list that is empty: about another account then (the second has points, the third is not needed)
  assert.deepEqual(r.urls.filter((u, i) => r.urls.indexOf(u) !== i), []); assert.equal(r.asked.filter((x) => x === 'api /v1/points/summary').length, 2); assert.equal(r.asked.filter((x) => x === 'api /v1/position').length, 1);
  for (const [name] of routes({}, { now: NOW })) assert.ok(r.asked.includes(name), name + ' was not asked'); assert.equal(Object.keys(r.found).filter((k) => k.startsWith('stream ')).length, streams.length);
  assert.equal(r.origins['api.meridian.xyz'], SITE); assert.equal(r.origins['data-api.polymarket.com'], SITE); assert.equal(r.origins['api.elections.kalshi.com'], undefined, 'Kalshi refuses a page\'s request; no page asks it');
  assert.ok(!r.log.includes(A1) && !/::(warning|error)::/.test(r.log), r.log);
  const later = async (h) => (await run({}, { seen: r.seen, now: NOW + h * H })).asked; assert.deepEqual(await later(0.5), [], 'half an hour later'); assert.deepEqual(await later(5.5), []);
  const six = await later(6 - 0.1); assert.ok(six.includes('api /v1/time') && !six.some((x) => /polymarket|app\.meridian|github/.test(x)), 'six hours later: the exchange'); assert.ok((await later(24)).some((x) => x.startsWith('app.meridian')));
  assert.ok((await run({}, { seen: { ...r.seen, exchange: NOW + 9 * DAY } })).asked.includes('api /v1/time'), 'a time from the future counts for nothing');
});

test('a renamed field, an address that is gone, one closed to other sites, a time in another unit, lists without a next page: each named, the rest left alone', async () => {
  const r = await run({
    'api /v1/funding/projected-rate': ({ data: [{ fundingRateProjected1h, ...x }] }) => ({ data: [{ ...x, projectedRate: fundingRateProjected1h }] }), 'api /v1/position/liquidation': () => json({ message: 'gone' }, 410),
    'archive /v1/subaccount/performance': (b) => json(b, 200, {}), 'api /v1/time': () => ({ time: Math.floor(NOW / 1000) }), 'api /v1/order/trade': ({ data }) => ({ data }), 'tradingview /v1/oracle-price/history': () => new Response('<html>'),
    'api /v1/rpc/config': () => ({ name: 'Meridian' }),
  }, { only: 'exchange' });
  assert.deepEqual(names(r), ['api /v1/funding/projected-rate', 'api /v1/order/trade', 'api /v1/position/liquidation', 'api /v1/rpc/config', 'api /v1/time', 'archive /v1/subaccount/performance', 'tradingview /v1/oracle-price/history']);
  assert.match(r.wrong['api /v1/funding/projected-rate'], /^Meridian's \/v1\/funding\/projected-rate no longer answers as the pages read it: without fundingRateProjected1h\. .*js\/api\.js/); assert.match(r.wrong['api /v1/position/liquidation'], /: HTTP 410\. /);
  assert.match(r.wrong['archive /v1/subaccount/performance'], /no longer lets another site's pages read it/); assert.match(r.wrong['api /v1/time'], /its newest entry is 2\d+\.\d days old/); assert.match(r.wrong['api /v1/order/trade'], /without hasNext, nextCursor/); assert.match(r.wrong['api /v1/rpc/config'], /its answer has another form/);
  assert.equal(r.found['api /v1/position'], null); assert.equal(r.found.api, null); assert.equal(r.seen.exchange, NOW, 'asked, so not due again for six hours');
});

test('the figures the exchange works out itself: every period the pages show, its own time, and a history that goes on', async () => {
  const P = 'archive /v1/subaccount/performance', why = async (turn, name = P) => (await run({ [name]: turn }, { only: 'exchange' })).wrong[name] || '', each = (f) => (b) => ({ ...b, periods: b.periods.map(f) });
  const periods = [.../const PERIODS = \{([^}]*)\}/.exec(fs.readFileSync(path.join(root, 'js/api.js'), 'utf8'))[1].matchAll(/(\w+)'?: '/g)].map((m) => m[1]); assert.equal(periods.length, 4);
  for (const k of periods) assert.match(await why((b) => ({ ...b, periods: b.periods.filter((p) => p.period !== k) })), new RegExp(`as the pages read it: no figures for ${k}\\. `));
  assert.match(await why(each((p) => (p.period === '7D' ? { ...p, openingEquityUsd: null } : p))), /no figures for 7D\. /); assert.match(await why(each(({ timeWeightedReturn, ...p }) => p)), /without timeWeightedReturn\. /);
  assert.match(await why(({ equityUsd, ...b }) => b), /without equityUsd\. /); assert.match(await why((b) => ({ ...b, asOf: NOW - 5 * H })), /its newest entry is 5\.0 h old\. /); assert.match(await why(({ asOf, ...b }) => b), /its times are written in another way/);
  assert.equal(await why(each((p) => ({ ...p, timeWeightedReturn: null, maxDrawdown: null, winRate: null }))), '', 'an account without a closed position has no win rate');
  assert.match(await why(({ data }) => ({ data: data.map((r) => ({ ...r, time: NOW - 5 * H })) }), P + '-history'), /its newest entry is 5\.0 h old\. /, 'an archive that stands still');
});

test('one refused request is no change, nor what one account lacks; what all three lack is', async () => {
  const r = await run({ 'api /v1/position': (b, u, n) => (n === 1 ? json({}, 503) : b), 'api /v1/token/transfer': (b, u) => (u.searchParams.get('subaccountId') === 's1' ? { data: [] } : b), 'archive /v1/subaccount/performance': (b, u, n) => (n < 3 ? json({}, 503) : b) }, { only: 'exchange' });
  assert.deepEqual(r.wrong, {}); assert.equal(r.asked.filter((x) => x === 'api /v1/token/transfer').length, 2);
  const none = await run({ 'api /v1/token/transfer': () => ({ data: [] }), 'api /v1/token/withdraw': () => ({ data: [] }) }, { only: 'exchange' }); assert.deepEqual(names(none), ['api /v1/token/transfer'], 'withdrawals under way there may well be none of'); assert.match(none.wrong['api /v1/token/transfer'], /an empty list/);
});

test('an exchange that is down is one line after four addresses, not forty; asked to wait, the check stops and says nothing', async () => {
  const off = Object.fromEntries(routes({}, { now: NOW }).map(([name]) => [name, () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } }); }]));
  const r = await run(off, { only: 'exchange' }); assert.deepEqual(names(r), ['api']); assert.match(r.wrong.api, /Meridian's API is down, or has moved: 4 addresses in a row went wrong, the last one \(api \/v1\/token\) with no answer, ECONNREFUSED/);
  assert.equal(new Set(r.asked).size, 1 + 4, 'home.json and four addresses'); assert.equal(r.seen.exchange, undefined, 'and all of it is asked again at the next run');
  // half of it, on a host of its own: said too, by the address that shows it
  const half = await run(Object.fromEntries(Object.entries(off).filter(([name]) => name.startsWith('archive ')).map(([name]) => [name, () => json({}, 502)])), { only: 'exchange' }); assert.match(half.wrong.api, /\(archive \/v1\/subaccount\/[\w-]+\) with HTTP 502/);
  // five addresses gone, one after the other, are five changes of an exchange that is there
  const signers = Object.fromEntries(Object.entries(off).filter(([name]) => /signer|usde|token\/(transfer|withdraw)/.test(name)).map(([name]) => [name, () => json({}, 404)])), gone = await run(signers, { only: 'exchange' }); assert.deepEqual(names(gone), ['api /v1/linked-signer', 'api /v1/linked-signer/quota', 'api /v1/token/transfer', 'api /v1/token/withdraw', 'api /v1/usde/transfer']);
  const wait = await run({ 'api /v1/token': () => json({}, 429), 'api /v1/time': () => json({}, 410) }, { only: 'exchange' }); assert.deepEqual(names(wait), ['api /v1/time']); assert.equal(wait.asked.at(-1), 'api /v1/token'); assert.match(wait.log, /ended early: asked to wait \(HTTP 429\)/); assert.equal(wait.seen.exchange, undefined);
});

test('the stream: a request it refuses, prices that stay out or come without a field, one that does not open', async () => {
  const r = await run({}, { only: 'exchange', streams: { L2Book: 'silent', Ticker: { markPx: '1' }, OrderFill: 'refused', TradeFill: { d: [{ id: '1', sd: 0, sz: '1' }] } } });
  assert.deepEqual(names(r), ['stream L2Book', 'stream OrderFill', 'stream Ticker', 'stream TradeFill']); assert.match(r.wrong['stream L2Book'], /nothing came in 20 s/); assert.match(r.wrong['stream OrderFill'], /the request for it is refused \(VALIDATION_ERROR\)/);
  assert.match(r.wrong['stream Ticker'], /without markPx24h, bidPx, askPx/); assert.match(r.wrong['stream TradeFill'], /without px, sids/); assert.equal(r.found['stream OrderUpdate'], null, 'quiet, and its request taken');
  const down = await run({}, { only: 'exchange', streams: { down: true } }); assert.deepEqual(names(down), ['stream'], 'one line, not eight'); assert.match(down.wrong.stream, /is down, or has moved: it does not open/);
  // neither open nor closed; open, and deaf from the second request on: what was not asked for is not called fine
  const mute = await run({}, { only: 'exchange', streams: { mute: true } }); assert.match(mute.wrong.stream, /it does not open/); const deaf = await run({}, { only: 'exchange', streams: { L2Book: 'deaf' } });
  assert.equal(names(deaf).length, streams.length - 1); assert.match(deaf.wrong['stream OrderFill'], /refused \(no answer\)/); assert.equal(deaf.found['stream Ticker'], null);
  // GitHub's machines may never have been let in: that is no news about the visitors
  const never = await run({}, { only: 'exchange', streams: { down: true }, seen: { live: undefined } }); assert.deepEqual(never.wrong, {}); assert.match(never.log, /::warning::Meridian's stream has never opened for this machine/); assert.equal((await run({}, { only: 'exchange', seen: { live: undefined } })).seen.live, true);
});

test('the other services: what was lost in December would be seen, by host, with what the site has from it', async () => {
  const uma = (b) => ({ data: b.data.map(({ uma: x, ...r }) => r) }), old = (k, t) => (b) => ({ markets: b.markets.map((m) => ({ ...m, [k]: t })) });
  const r = await run({ 'data-api.polymarket.com/v2/resolutions': uma, 'clob.polymarket.com': () => json({}, 410), 'api.frankfurter.dev': () => ({ rates: { '2026-12-18': { USD: 1, PLN: 4 } } }), 'polygon-bor-rpc.publicnode.com': () => [{ id: 1, result: { timestamp: '0x6a000000' } }, { id: 2, result: '0x' }], 'api.elections.kalshi.com': (b) => json(b, 200, {}) }, { only: 'services' });
  assert.deepEqual(names(r), ['service api.frankfurter.dev', 'service clob.polymarket.com', 'service data-api.polymarket.com', 'service polygon-bor-rpc.publicnode.com']);
  assert.match(r.wrong['service data-api.polymarket.com'], /^data-api\.polymarket\.com no longer answers as the site reads it: without uma\.state, uma\.proposal\.proposed_at, uma\.proposal\.expires_at, uma\.proposal\.price\. The site has from it: .*js\/predict\/resolution\.js/); assert.match(r.wrong['service clob.polymarket.com'], /HTTP 410\. The site has from it: the live chance/);
  assert.match(r.wrong['service api.frankfurter.dev'], /its newest entry is 11\.0 days old/); assert.match(r.wrong['service polygon-bor-rpc.publicnode.com'], /days old/);
  // a new kind of market, and answers to another question than the one asked
  const kind = await run({ 'gamma-api.polymarket.com': (b, u) => (u.searchParams.get('order') === 'createdAt' ? old('version', 'v3')(b) : b) }, { only: 'services' }); assert.match(kind.wrong['service gamma-api.polymarket.com'], /its new markets are of a kind the site does not know \(v3\)/);
  const odd = await run({ 'gamma-api.polymarket.com': (b, u) => (u.searchParams.get('order') === 'createdAt' ? old('version', 'v4\n::error::' + 'x'.repeat(9000))(b) : b) }, { only: 'services' }), said = odd.wrong['service gamma-api.polymarket.com']; assert.doesNotMatch(said, /\n/, 'a foreign word starts no line of the log'); assert.ok(said.length < 500, said.length + ' characters');
  const mixed = await run({ 'gamma-api.polymarket.com': (b, u) => (u.searchParams.has('condition_ids') ? old('conditionId', '0xc9')(b) : b) }, { only: 'services' }); assert.match(mixed.wrong['service gamma-api.polymarket.com'], /asked for two markets by their ids, it answers with others/);
  // Polymarket away altogether is one host to tell: the others cannot be asked without it
  const gone = await run({ 'gamma-api.polymarket.com': () => json({}, 500) }, { only: 'services' }); assert.deepEqual(names(gone), ['service gamma-api.polymarket.com']); assert.ok(!('service clob.polymarket.com' in gone.found));
});

test('a service that has refused this machine from the first day on is left out, with a word in the log; one that did answer is told', async () => {
  const no = { '1rpc.io': () => json({}, 403) }, first = await run(no, { only: 'services' }); assert.deepEqual(first.wrong, {}); assert.match(first.log, /::warning::1rpc\.io refuses this machine \(HTTP 403\) and has never answered it: not watched/);
  assert.ok(!first.seen.ok.includes('1rpc.io') && first.seen.ok.includes('ntfy.sh')); const well = await run({}, { only: 'services' }); assert.ok(well.seen.ok.includes('1rpc.io'));
  assert.deepEqual(names(await run(no, { only: 'services', seen: { ok: well.seen.ok } })), ['service 1rpc.io']); assert.deepEqual(names(await run({ '1rpc.io': () => json({}, 500) }, { only: 'services' })), ['service 1rpc.io'], 'an error is not a refusal');
  // some drop the connection of a machine they do not want instead
  const cut = { '1rpc.io': () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } }); } }; assert.deepEqual((await run(cut, { only: 'services' })).wrong, {}); assert.deepEqual(names(await run(cut, { only: 'services', seen: { ok: well.seen.ok } })), ['service 1rpc.io']);
});

test('the live site\'s own policy has to let its pages ask each of them', async () => {
  const r = await run({ policy: "default-src 'self'; connect-src 'self' " + hosts().filter((h) => !/data-api|ws\./.test(h)).join(' ') }, { only: 'services' }); assert.deepEqual(names(r), ['policy']); assert.match(r.wrong.policy, /keeps its pages from asking wss:\/\/ws\.meridian\.xyz, https:\/\/data-api\.polymarket\.com: /);
  assert.match((await run({ policy: '' }, { only: 'services' })).wrong.policy, /without its Content-Security-Policy/); assert.ok(!('policy' in (await run({ policy: '' }, { only: 'services', policy: false })).found), 'the site of another version is not judged');
  assert.deepEqual(blocked("default-src 'none'"), hosts());
});

test('what was wrong is asked again at every run, that alone; something no longer on the lists is over', async () => {
  const open = (...l) => Object.fromEntries(l.map((n) => [n, { since: NOW, said: 0, n: 0 }])), later = (was, turn) => run(turn, { was, seen: just(NOW), now: NOW + 0.5 * H });
  const one = await later(open('api /v1/position/fill')); assert.deepEqual(one.found['api /v1/position/fill'], null); assert.ok(one.asked.length < 10 && !one.asked.includes('api /v1/time') && !one.asked.some((x) => /polymarket/.test(x)), one.asked.join()); assert.equal(one.seen.exchange, NOW, 'the next full round is due as before');
  const group = await later(open('service clob.polymarket.com'), { 'clob.polymarket.com': () => json({}, 410) }); assert.ok(group.wrong['service clob.polymarket.com']); assert.ok(group.asked.every((x) => /polymarket|site\.example/.test(x)), 'its group is asked with it');
  const live = await later(open('stream')); assert.equal(live.found.stream, null); assert.deepEqual((await later({ 'api /v1/time': { since: NOW, said: NOW, n: 1, over: NOW } })).asked, [], 'over: left alone');
  const past = await later(open('api /v0/old', 'service old.example', 'timer')); assert.deepEqual(['api /v0/old', 'service old.example', 'timer'].map((n) => past.found[n]), [null, null, undefined]);
});

test('a part that breaks off leaves the others alone, and after a week without an end somebody is told', async () => {
  const broken = { 'app.meridian.xyz': () => json({}, 403), 'api.github.com': () => json({}, 500), 'site.example/data/home.json': () => 'no list', 'api.coingecko.com': () => json({}, 410) }, r = await run(broken);
  assert.deepEqual(names(r), ['service api.coingecko.com']); assert.match(r.log, /::warning::Meridian's app: not checked, HTTP 403/); assert.match(r.log, /::warning::the size of the Predict snapshot: not checked, HTTP 500/); assert.match(r.log, /none about an account, as home\.json names none/); assert.equal(r.found['api /v1/time'], null);
  assert.deepEqual([r.seen.app, r.seen.size, r.seen.exchange], [undefined, undefined, undefined]);
  const week = await run(broken, { seen: r.seen, now: NOW + 7 * DAY }); assert.deepEqual(names(week), ['blind app', 'blind exchange', 'blind size', 'service api.coingecko.com']); assert.match(week.wrong['blind app'], /^Meridian's app could not be checked for 7\.0 days: /);
  assert.equal((await run({}, { seen: week.seen, now: NOW + 7 * DAY + H })).found['blind exchange'], null);
});

test('a share that was split since the last look is a hint, said once: the site\'s number of its shares is an old one then', async () => {
  const list = [['m1', 'BTC-USD', 'CROSS'], ['m2', 'NVDA-USD', 'ISOLATED'], ['m3', 'QQQ-USD', 'ISOLATED']], look = (h, seen, prices) => run({ 'api /v1/product': ({ data: [x], ...b }) => ({ ...b, data: list.map(([id, displayTicker, marginMode]) => ({ ...x, id, displayTicker, ticker: displayTicker.replace('-', ''), marginMode })) }),
    'api /v1/product/market-price': (b, u) => ({ data: u.searchParams.getAll('productIds').map((id) => ({ ...b.data[0], productId: id, oraclePrice: String(prices[id]) })) }) }, { only: 'exchange', seen: { ...seen, exchange: 0 }, now: NOW + h * H });
  const first = await look(0, {}, { m1: 90000, m2: 1400, m3: 668 }); assert.deepEqual([first.wrong, first.hints, first.seen.prices], [{}, [], { 'NVDA-USD': 1400, 'QQQ-USD': 668 }], 'nothing to compare with yet');
  const fell = await look(6, first.seen, { m1: 45000, m2: 1000, m3: 668 }); assert.deepEqual(fell.hints, [], 'a bad day is none, and a coin has no shares');
  const split = await look(12, fell.seen, { m1: 45000, m2: 100.5, m3: 668 }); assert.equal(split.hints.length, 1); assert.match(split.hints[0], /^NVDA-USD fell from 1000 to 100\.5 since the last look\. If its shares were split, .*js\/analytics\.js \(STOCK_SHARES or FUND_SHARES\)/); assert.deepEqual(split.wrong, {});
  assert.deepEqual((await look(18, split.seen, { m1: 45000, m2: 101, m3: 668 })).hints, [], 'once');
});

test('Meridian\'s app: a new release says nothing, other words about its figures are a hint, said once', async () => {
  const first = await run({}, { only: 'app' }); assert.deepEqual(first.hints, [], 'read for the first time: nothing to compare with'); assert.deepEqual(first.seen.trade.words, ['A closed position that breaks even counts as a win.', 'Largest fall: … so far', 'Net gain of the period, fees and funding counted.', 'Return', 'maxDrawdown', 'pnlUsd', 'winRate', '… of the equity']);
  const day = async (n, seen, release, words) => run({ app: app(release, words) }, { only: 'app', seen: { ...seen, tried: NOW + (n - 1) * DAY }, now: NOW + n * DAY });
  const same = await day(1, first.seen); assert.deepEqual(same.asked, ['app.meridian.xyz/'], 'the release of yesterday: one small request');
  const release = await day(2, same.seen, 'bbbb2222'); assert.deepEqual(release.hints, []); assert.equal(release.seen.trade.main, '/assets/index-bbbb2222.js'); assert.equal(release.asked.length, 3);
  const words = await day(3, release.seen, 'cccc3333', ['Net gain of the period, fees and funding counted.', 'A closed position that breaks even counts as a loss.']); assert.equal(words.hints.length, 1);
  assert.match(words.hints[0], /in other words than before; new: "A closed position that breaks even counts as a loss\."; gone: "A closed position that breaks even counts as a win\."\. Please compare the definitions with the site's \(docs\/metrics\.md\)/);
  assert.deepEqual((await day(4, words.seen, 'dddd4444', ['Net gain of the period, fees and funding counted.', 'A closed position that breaks even counts as a loss.'])).hints, [], 'once');
  const own = await run({ app: app('ffff6666', ['Net gain of the period, fees and funding counted.', 'A closed position that breaks even counts as a loss.'], 'dpl_Ff66/') }, { only: 'app', seen: { ...words.seen, tried: 0 }, now: NOW + 5 * DAY });
  assert.deepEqual([own.hints, own.asked.length, own.seen.trade.main, own.seen.trade.words], [[], 3, '/assets/dpl_Ff66/index-ffff6666.js', words.seen.trade.words], 'a release whose scripts lie in a folder of its own is read in the same way');
  const moved = app('eeee5555'); moved['/assets/index-eeee5555.js'] = 'import("./account-eeee5555.js")'; const lost = await run({ app: moved }, { only: 'app', seen: { ...words.seen, tried: 0 }, now: NOW + 5 * DAY }); assert.match(lost.hints[0], /no longer has its Trade Stats where this check looks/);
  assert.deepEqual((await run({ app: moved }, { only: 'app', seen: { ...lost.seen, tried: 0 }, now: NOW + 6 * DAY })).hints, []);
});

test('texts: quoted ones and templates, one inside another; definitions: words about figures and the fields they are made of', () => {
  assert.deepEqual(texts('a("x\\"y",\'it\\\'s\',`n ${f({a:`in ${b}`})} m`)'), ['x"y', 'it\'s', 'in …', 'n … m']);
  assert.deepEqual(definitions('({className:"text-loss",a:"Fees",b:"fees",c:"M12 Fees{}",d:`Win Rate`,e:x.volumeUsd,f:x.volume,g:`Volume of ${n(e)} so far`})'), ['Fees', 'Volume of … so far', 'Win Rate', 'volumeUsd']);
});

test('the size of the published snapshot against its gate, by the files the gate takes', async () => {
  const tree = (n, size) => ({ 'api.github.com': () => ({ tree: Array.from({ length: n }, (_, i) => ({ path: `slips/${(i % 256).toString(16).padStart(2, '0')}.json`, size })) }) });
  const r = await run(tree(1000, 114000), { only: 'size' }); assert.match(r.wrong.size, /the Predict snapshot has reached 76 % of a limit \(114\.0 of 150\.0 MB\)\. Past it every new one is refused/); assert.equal(r.seen.size, NOW);
  assert.match((await run(tree(6000, 18e3), { only: 'size' })).wrong.size, /75 % of a limit \(6000 of 8000 files\) and 72 % of a limit \(108\.0 of 150\.0 MB\)/); assert.deepEqual((await run(tree(1000, 1e4), { only: 'size' })).wrong, {});
  assert.deepEqual((await run(tree(6000, 18e3), { only: 'size', token: '' })).asked, [], 'by hand, without a token');
});

test('the lists name every address, field, stream and host that the site\'s scripts read', () => {
  const walk = (d) => fs.readdirSync(path.join(root, d), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (e.name === 'dev' ? [] : walk(d + '/' + e.name)) : e.name.endsWith('.js') ? [d + '/' + e.name] : []));
  const js = walk('js').map((f) => fs.readFileSync(path.join(root, f), 'utf8')).join('\n'), on = { BASE: 'api', ARCHIVE: 'archive', TV: 'tradingview' }, any = (name) => name.replace(/\/:\w+$/, '/:id');
  const listed = new Map(routes({}, { now: NOW }).map(([name, , , want]) => [any(name), want.split(' ')])), here = (name, what) => assert.ok(listed.has(name), `${name}: ${what} reads it, so it needs a line in \`routes\` (scripts/check-sources.mjs)`);
  const read = [...js.matchAll(/A\.(BASE|ARCHIVE|TV) ?[+,] ?'(\/v1\/[^'?]*)[^']*'( \+ kind)?/g)].filter((m) => !m[3]).map((m) => on[m[1]] + ' ' + m[2].replace(/\/$/, '/:id')); assert.ok(read.length > 50, 'found in js/');
  // (link, refresh and revoke are written there with the owner's signature, by the copy agent's page: nothing to ask)
  for (const name of new Set(read)) if (!/linked-signer\/(link|refresh|revoke)$/.test(name)) here(name, 'js/');
  for (const [, kind] of js.matchAll(/A\.history\('([\w-]+)'/g)) here('archive /v1/subaccount/' + kind, 'A.history');
  // what a page cannot do without (FIELDS in js/api.js) is asked for
  const must = [...js.matchAll(/\[A\.(BASE|ARCHIVE) \+ '([^']+)'\]: '([^']+)'/g)]; assert.ok(must.length > 12); for (const [, h, p, fields] of must) { const name = on[h] + ' ' + p; here(name, 'FIELDS'); for (const k of fields.split(' ')) assert.ok(listed.get(name).includes(k), `${name}: ${k}`); }
  // and nothing else: a line, or a field in it, that no page reads any more would raise an alarm over nothing
  const kept = new Set([...read, ...[...js.matchAll(/A\.history\('([\w-]+)'/g)].map((m) => 'archive /v1/subaccount/' + m[1])]), word = new Set(js.match(/\w+/g));
  for (const [name, fields] of listed) { assert.ok(kept.has(name), `${name}: nothing in js/ reads it any more, so its line in \`routes\` goes too`); for (const k of fields) assert.ok(word.has(k), `${name}: nothing in js/ reads ${k}`); }
  for (const [, type] of js.matchAll(/ws\.subscribe\('(\w+)'/g)) assert.ok(streams.some((s) => s[0] === type), 'the stream ' + type);
  const policy = /^\s+Content-Security-Policy: .*?connect-src ([^;]*)/m.exec(fs.readFileSync(path.join(root, '_headers'), 'utf8'))[1].trim().split(/\s+/).filter((h) => !/^'self'$|^http:\/\/(127\.0\.0\.1|localhost):/.test(h)); assert.ok(policy.length > 10);
  for (const h of policy) assert.ok(hosts().includes(h), `${h}: the pages may ask it (_headers), so it needs a line in \`services\` (scripts/check-sources.mjs)`);
  assert.equal(services.flat().every((l) => l.host && l.want), true);
});
