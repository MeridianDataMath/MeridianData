// A whole perps build (scripts/build-snapshot.mjs --perps) against a stand-in exchange: with every field there it writes
// the leaderboard, and with one missing or renamed that the figures need it stops, says which, and writes nothing (it
// published an account's money as 0). No network; run from a copy, since the build keeps files beside the scripts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { PERPS_FIELDS, lacking, fieldWatch, archiveClock } from '../scripts/build-snapshot.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), USD = '0x' + 'a'.repeat(40), T = Date.now() - 5 * 86400000;
const product = (o) => ({ id: 'p1', ticker: 'BTCUSD', displayTicker: 'BTC-USD', status: 'ACTIVE', marginMode: 'CROSS', baseTokenName: 'BTC', quoteTokenAddress: USD, takerFee: '0.0003', maxLeverage: 50, openMarketInitialMargin: '0.02', maintenanceMargin: '0.01', ...o });
const balance = (o) => ({ tokenAddress: USD, tokenName: 'USD', amount: '1000', available: '900', totalUsed: '100', ...o });
const position = (o) => ({ id: 'x', productId: 'p1', side: 0, size: '0.5', cost: '25000', realizedPnl: '10', unrealizedPnl: '50', feesAccruedUsd: '1', fundingUsd: '0', fundingAccruedUsd: '0', positionFeeUsd: '0', positionFeeAccruedUsd: '0', totalIncreaseNotional: '25000', totalIncreaseQuantity: '0.5', totalDecreaseNotional: '0', totalDecreaseQuantity: '0', createdAt: T, updatedAt: T, isLiquidated: false, wasDeleveraged: false, ...o });
// the exchange's own figures of such an account, which paid in 1,000 and has 50 of open PnL
const performance = { asOf: Date.now(), equityUsd: '1050', periods: ['24h', '7D', '30D', 'all'].map((period) => ({ period, startTime: T, openingEquityUsd: '0', depositsUsd: '1000', withdrawalsUsd: '0', pnlUsd: '50', timeWeightedReturn: '0.05', maxDrawdown: '0.01', closedPositions: 0, winRate: null })) };
// its history: a row for every bucket up to the running one, as the exchange gives them, of which this has the running one alone
const H = 3600000, bucket = (ago = 0) => ({ time: Math.floor((Date.now() - ago) / (2 * H)) * 2 * H, equityUsd: '1050', depositsUsd: '1000', withdrawalsUsd: '0', pnlUsd: '50', timeWeightedReturn: '0' });
/** The build against eight accounts (world.accounts) with these rows each, `before` the leaderboard published before it, `kept` what the
 *  build before it kept; its time is up after so many answers of the exchange (world.endAfter), and the exchange's figures of the first
 *  so many accounts (world.hang) are two days old; of one account (world.lost) nothing can be read: { r: the process, file and rows: the leaderboard, null when none was written, levels: data/levels.json, or null, asked:
 *  how often each address was read, saved: whether it left the next build a copy, cache: what else the next build finds } */
async function build(world, before, kept) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'md-perps-')), at = (f) => path.join(dir, f);
  fs.cpSync(path.join(root, 'js'), at('js'), { recursive: true }); fs.mkdirSync(at('scripts')); fs.copyFileSync(path.join(root, 'scripts/build-snapshot.mjs'), at('scripts/build-snapshot.mjs'));
  const answers = { '/v1/product': [product()], '/v1/token': [{ id: 't1', address: USD, name: 'USD' }], '/v1/product/market-price': [{ productId: 'p1', oraclePrice: '50100', bestBidPrice: '50099', bestAskPrice: '50101' }],
    '/v1/subaccount/all': Array.from({ length: world.accounts || 8 }, (_, i) => ({ id: 's' + i, account: '0x' + String(i).repeat(40).slice(0, 40), createdAt: T })), '/v1/subaccount/balance': [balance()], '/v1/position': [position()], ...Object.fromEntries(Object.entries(world).filter(([k]) => k.startsWith('/'))) };
  // the archive answers at some of the same addresses with rows of its own (an account's balance over time)
  const { performance: figures = performance, history = [bucket()], traded = '900', ledger = {} } = world, archive = { '/v1/subaccount/performance': figures, '/v1/subaccount/performance-history': history, '/v1/subaccount/total-volume': { volumeUsd: traded }, '/v1/subaccount/balance': [{ time: T, tokenId: 't1', balance: '1000', deposit: '1000', withdrawal: '0', realizedPnl: '0', realizedFunding: '0', tradingFee: '0', ...ledger }], '/v1/subaccount/unrealized-pnl': [{ time: T, tokenId: 't1', unrealizedPnl: '0' }] };
  fs.writeFileSync(at('stub.mjs'), `import fs from 'node:fs'; const wait = globalThis.setTimeout, answers = ${JSON.stringify(answers)}, archive = ${JSON.stringify(archive)};
    let end = null, left = ${world.endAfter || 0}; globalThis.setTimeout = (f, ms, ...a) => (left && ms > 60000 ? (end = f, { unref() {} }) : wait(f, ms > 60000 ? ms : 0, ...a));   // (the build's own end stays)
    globalThis.fetch = async (url) => { const u = new URL(url); if (!/meridian\\.xyz$/.test(u.host) || /thedatahub/.test(u.host)) return new Response('', { status: 404 }); fs.appendFileSync('${at('asked.txt').replace(/\\/g, '/')}', u.host.split('.')[0] + u.pathname + '\\n'); if (left && !--left && end) end(); let b = (/^archive/.test(u.host) ? archive : answers)[u.pathname]; if (u.pathname.endsWith('/performance') && Number(u.searchParams.get('subaccountId').slice(1)) < ${world.hang || 0}) b = { ...b, asOf: b.asOf - 2 * 86400000 }; if (u.searchParams.get('subaccountId') === '${world.lost || '-'}') b = 'down'; if (b === 'down') return new Response('{"message":"not calculated yet"}', { status: 503 }); return new Response(JSON.stringify(b && !Array.isArray(b) ? b : { data: b || [] })); };`); if (before) { fs.mkdirSync(at('out')); fs.writeFileSync(at('out/leaderboard.json'), JSON.stringify(before)); }
  const keptAt = at('data/cache/perps-funding.json'); if (kept) { fs.mkdirSync(path.dirname(keptAt), { recursive: true }); fs.writeFileSync(keptAt, JSON.stringify(kept)); }
  const r = await new Promise((done) => execFile(process.execPath, ['--import', pathToFileURL(at('stub.mjs')).href, at('scripts/build-snapshot.mjs'), '--perps', '--out', at('out')], { timeout: 60000 }, (e, stdout, stderr) => done({ status: e ? e.code : 0, stdout, stderr })));
  const json = (f) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null), file = json(at('out/leaderboard.json')), levels = json(at('out/levels.json')), cache = json(keptAt), asked = {}; for (const x of fs.readFileSync(at('asked.txt'), 'utf8').split('\n')) asked[x] = (asked[x] || 0) + 1;
  const saved = fs.existsSync(at('data/cache/leaderboard-last.json')); fs.rmSync(dir, { recursive: true, force: true }); return { r, file, rows: file && file.rows, levels, asked, saved, cache };
}

test('with every field there the leaderboard is written, each account at its money and with the exchange\'s figures, which the build counts again', async () => {
  const { r, rows, file, asked } = await build({}); assert.equal(r.status, 0, r.stderr);
  assert.equal(rows.length, 8); assert.ok(rows.every((x) => x.equity === 1050 && x.balance === 1000 && x.openCount === 1), 'equity: 1,000 of balance and 50 of open PnL');
  assert.ok(rows.every((x) => x.basis === 'net' && !x.soft && !('own' in x) && ['24h', '7d', '30d', 'all'].every((iv) => x.stats[iv].pnl === 50 && x.stats[iv].roi === 5 && x.stats[iv].twr === 5 && x.stats[iv].ddPct === 1))); assert.deepEqual(file.control.pnl, { of: 8, off: 0, max: 0 }); assert.equal(file.soft, 0); assert.equal(file.dataAt, performance.asOf, 'how far the data goes');
  assert.equal(asked['archive/v1/subaccount/performance'], 8); assert.ok(!asked['archive/v1/subaccount/funding'] && !asked['archive/v1/subaccount/position-fee'], 'no charge is read'); assert.doesNotMatch(r.stderr, /::warning::/);
});

test('after the leaderboard the levels of the accounts with a position, four reads each; when those fail the leaderboard stands and no levels are written', async () => {
  const stop = { id: 'o1', productId: 'p1', side: 1, quantity: '0', filled: '0', price: '0', stopPrice: '48000', stopType: 1, stopPriceType: 1, status: 'PENDING', triggered: 'NOT_TRIGGERED', reduceOnly: true, close: true };
  const [good, bad, none] = await Promise.all([build({ '/v1/order': [stop] }), build({ '/v1/order': 'down' }), build({ '/v1/position': [] })]); for (const x of [good, bad, none]) { assert.equal(x.r.status, 0, x.r.stderr); assert.equal(x.rows.length, 8); }
  const { levels, asked } = good; assert.deepEqual([levels.v, levels.failed, levels.pools, levels.markets], [1, 0, { [USD]: 1000 }, [{ id: 'p1', ticker: 'BTC-USD', name: 'Bitcoin' }]]); assert.ok(levels.builtAt >= good.file.builtAt, 'the leaderboard first');
  assert.deepEqual(levels.rows.map((x) => [x.sid, x.positions[0].size, x.pending[0].stopPrice, x.balances[0].amount]), good.rows.map((x) => [x.sid, 0.5, 48000, 1000]));
  assert.deepEqual(['order', 'position', 'subaccount/balance'].map((k) => asked['api/v1/' + k]), [16, 24, 17], 'the orders twice each, their positions and balances once more, and the liquidator\'s pools'); assert.match(good.r.stdout, /levels\.json: 8 accounts with an open position, .* KB, 33 requests in/);
  assert.equal(bad.levels, null); assert.match(bad.r.stderr, /::warning::levels\.json not written: \d of 8 accounts could not be read/); assert.equal(none.levels, null); assert.match(none.r.stderr, /levels\.json not written: no account holds a position/); assert.equal(none.asked['api/v1/order'], undefined, 'nobody to ask about');
});

test('the exchange gives no figures of its own, or others than its ledger: the build goes on, and says so', async () => {
  const other = JSON.parse(JSON.stringify(performance)); other.periods[3].pnlUsd = '950'; const [none, off] = await Promise.all([build({ performance: 'down' }), build({ performance: other })]);
  assert.equal(none.r.status, 0, none.r.stderr); assert.ok(none.rows.every((x) => x.basis === 'own' && x.soft.join() === 'performance' && x.stats.all.pnl === 50 && x.stats.all.roi === 5), 'worked out from its history'); assert.equal(none.file.control, undefined); assert.equal(none.file.soft, 8); assert.match(none.r.stderr, /::warning::the exchange gave no performance figures for 8 of 8 accounts/);
  assert.equal(off.r.status, 0, off.r.stderr); assert.equal(off.rows[0].stats.all.pnl, 950, 'the exchange\'s own figure is the one shown'); assert.deepEqual(off.file.control.pnl, { of: 8, off: 8, max: 900 }); assert.match(off.r.stderr, /::warning::the exchange's net PnL differs from its own ledger in more than one account of twenty/);
});

test('an account that holds nothing and has not traded for a month keeps its row after three small reads: unless something moved, a day passed, or the row is an older build\'s or the published one\'s, without its curve', async () => {
  const quiet = { ...performance, periods: performance.periods.map((p) => (p.period === 'all' ? p : { ...p, openingEquityUsd: '1050', depositsUsd: '0', pnlUsd: '0' })) }, idle = { '/v1/position': [], performance: quiet }, first = await build(idle), read = 'archive/v1/subaccount/performance'; assert.equal(first.r.status, 0, first.r.stderr); assert.equal(first.asked[read], 8); assert.ok(first.rows.every((x) => x.fullAt > T && x.stats['30d'].volume === 0));
  const was = (change) => ({ ...first.file, rows: first.rows.map((x) => ({ ...x, fullAt: Date.now(), ...change })) }), month = JSON.parse(JSON.stringify(first.rows[0].stats)), [same, moved, traded, old, app, fee, flat] = await Promise.all([build(idle, was()), build({ ...idle, '/v1/subaccount/balance': [balance({ amount: '1001' })] }, was()), build({ ...idle, traded: '901' }, was()), build(idle, was({ fullAt: Date.now() - 86400000 })), build(idle, was({ basis: 'app' })), build(idle, was({ stats: { ...month, '30d': { ...month['30d'], pnl: -1 } } })), build(idle, was({ curve: undefined }))]);
  for (const x of [same, moved, traded, old, app, fee, flat]) { assert.equal(x.r.status, 0, x.r.stderr); assert.equal(x.rows.length, 8); }
  assert.equal(same.asked[read], undefined, 'nothing moved: its figures are not read again'); assert.deepEqual([same.asked['api/v1/subaccount/balance'], same.asked['archive/v1/subaccount/total-volume']], [8, 8]); assert.match(same.r.stdout, /8 accounts as they were/); assert.deepEqual(same.rows.map((x) => x.stats), first.rows.map((x) => x.stats));
  assert.deepEqual([moved, traded, old, app, fee, flat].map((x) => x.asked[read]), [8, 8, 8, 8, 8, 8], 'fee: something in its month will leave it during the day'); assert.equal(moved.rows[0].balance, 1001); assert.ok(same.rows.concat(flat.rows).every((x) => x.curve.length > 1), 'every row has the curve for its card');
});

test('an account that paid in and out again without trading: what that cost it is on its row, read once a day', async () => {
  const cost = { ...performance, equityUsd: '0', periods: performance.periods.map((p) => (p.period === 'all' ? { ...p, depositsUsd: '100', withdrawalsUsd: '99', pnlUsd: '-1', timeWeightedReturn: '-0.01' } : { ...p, depositsUsd: '0', pnlUsd: '0', timeWeightedReturn: null, maxDrawdown: null })) };
  const empty = { '/v1/position': [], '/v1/subaccount/balance': [balance({ amount: '0', available: '0', totalUsed: '0' })], traded: '0', performance: cost }, first = await build(empty); assert.equal(first.r.status, 0, first.r.stderr);
  for (const x of first.rows) { assert.equal(x.inactive, true); assert.deepEqual([x.stats.all.pnl, x.stats.all.roi, x.stats.all.twr, x.stats['30d'].pnl, x.stats.all.closed], [-1, -1, -1, 0, 0]); assert.equal(x.soft, undefined); }
  const again = await build(empty, first.file); assert.equal(again.r.status, 0, again.r.stderr); assert.equal(again.asked['archive/v1/subaccount/performance'], undefined); assert.deepEqual(again.rows.map((x) => x.stats), first.rows.map((x) => x.stats));
  const none = await build({ ...empty, performance: 'down' }); assert.ok(none.rows.every((x) => x.inactive && x.stats.all.pnl === 0 && x.stats.all.roi === null && x.stats.all.ddPct === null), 'nothing known of it: nothing there');
});

test('the build\'s own count: a price that has moved is no difference, money paid in since the exchange\'s answer and a ledger it cannot count with are none either, and figures that are 0 for everybody are not published', async () => {
  // the exchange worked its figures out at 1,050 of equity; the price is 1.5 % lower by now (0.5 of a coin at 49,350: 325 under its entry)
  const [moved, bare, paid, fee, zero] = await Promise.all([build({ '/v1/product/market-price': [{ productId: 'p1', oraclePrice: '49350', bestBidPrice: '49349', bestAskPrice: '49351' }] }), build({ ledger: { realizedPnl: undefined } }), build({ ledger: { time: Date.now(), deposit: '3000' } }), build({ ledger: { time: Date.now(), withdrawal: '1.004' } }), build({ performance: { ...performance, periods: performance.periods.map((p) => ({ ...p, pnlUsd: '0' })) } })]);
  assert.equal(moved.r.status, 0, moved.r.stderr); assert.equal(moved.rows[0].equity, 675); assert.deepEqual(moved.file.control.pnl, { of: 8, off: 0, max: 0 }); assert.doesNotMatch(moved.r.stderr, /::warning::/);
  assert.equal(bare.r.status, 0, bare.r.stderr); assert.ok(bare.rows.every((x) => x.stats.all.pnl === 50 && !x.carried)); assert.equal(bare.file.control.pnl.of, 0);
  // 2,000 more paid in since the exchange's answer: in the ledger, not in its equity
  assert.equal(paid.r.status, 0, paid.r.stderr); assert.deepEqual(paid.file.control.pnl, { of: 0, off: 0, max: 0 }); assert.equal(paid.file.control.closed.of, 8); assert.doesNotMatch(paid.r.stderr, /::warning::/); assert.deepEqual(fee.file.control.pnl, { of: 0, off: 0, max: 0 }, 'a little over the dollar that rounding may leave');
  assert.equal(zero.r.status, 1, zero.r.stdout); assert.equal(zero.rows, null); assert.match(zero.r.stderr, /leaderboard\.json not written: the exchange gives a net PnL of 0 for 8 of 8 accounts/);
});

test('an archive that has stood still for over three hours stops the build within its first accounts: it says since when, and leaves the leaderboard published before as it is; one less far behind is built, and the file says how far its data goes', async () => {
  const asOf = (h) => ({ ...performance, asOf: Date.now() - h * H }), before = (await build({ accounts: 40 })).file, late = asOf(2.9), read = 'archive/v1/subaccount/performance';
  const [soon, still, history, none, few] = await Promise.all([build({ performance: late }), build({ performance: asOf(48), accounts: 80 }, before), build({ history: [bucket(9 * H)] }), build({ performance: 'down' }), build({ accounts: 40, hang: 10 })]);
  assert.equal(soon.r.status, 0, soon.r.stderr); assert.equal(soon.file.dataAt, late.asOf); assert.ok(soon.file.builtAt - soon.file.dataAt > 2.8 * H); assert.ok(soon.saved);
  assert.equal(still.r.status, 1, 'it was built: ' + still.r.stdout); assert.match(still.r.stderr, /::error::the leaderboard is not built, the one published last stays online: the exchange's performance figures stopped at 20\d\d-\d\d-\d\d \d\d:\d\d UTC, 48\.0 h ago/); assert.deepEqual(still.file, before); assert.ok(!still.saved, 'nothing of it is left to the next build');
  assert.ok(still.asked[read] < 40, still.asked[read] + ' of 80 accounts were read'); assert.doesNotMatch(still.r.stderr, /row failed/);
  assert.equal(history.r.status, 1); assert.match(history.r.stderr, /the exchange's performance history stopped at 20\d\d-\d\d-\d\d \d[02468]:00 UTC, [789]\.\d h ago/); assert.equal(history.file, null);
  assert.equal(none.r.status, 0, none.r.stderr); assert.ok(none.file.builtAt - none.file.dataAt < 60000, 'without figures of the exchange its history says it: up to now');
  assert.equal(few.r.status, 0, few.r.stderr); assert.equal(few.asked[read], 40); assert.equal(few.file.dataAt, performance.asOf, 'the figures of ten accounts hang, the first ones read: no reason to stop the others');
});

test('how far the archive goes: of a source the newest answer counts, of the sources the one that ends first', () => {
  const now = Date.UTC(2026, 11, 29, 12), c = archiveClock(() => now); assert.equal(c.at(), null); assert.equal(c.behind(), null);
  c.see('figures', now - 50 * H); c.see('figures', 0); assert.equal(c.at(), now - 50 * H); assert.equal(c.behind(2), null, 'one account alone'); assert.equal(c.behind(), "the exchange's figures stopped at 2026-12-27 10:00 UTC, 50.0 h ago");
  c.see('figures', now - H); assert.equal(c.at(), now - H); assert.equal(c.behind(), null, 'the clock is the same for every account: one that is behind says nothing');
  c.see('history', now - 4 * H); assert.equal(c.at(), now - 4 * H); assert.match(c.behind(), /history stopped at 2026-12-29 08:00 UTC, 4\.0 h ago/);
  c.see('history', now + H); assert.equal(c.at(), now - H, 'the running bucket ends later'); c.see('figures', now + 1000); assert.equal(c.at(), now, 'never later than now');
});

test('a build whose time is up starts no further account: the ones left keep their earlier row, and the file is written', async () => {
  const before = (await build({ accounts: 40 })).file, { r, file, asked } = await build({ accounts: 40, endAfter: 100 }, before); assert.equal(r.status, 0, r.stderr); assert.match(r.stderr, /the build's time is up/);
  const read = asked['archive/v1/subaccount/performance']; assert.ok(read < 15, `${read} of 40 accounts were read, most of them after the end`);
  assert.equal(file.rows.length, 40); assert.ok(file.partial && file.skipped > 20 && file.carried >= file.skipped && file.carried === file.rows.filter((x) => x.carried).length, JSON.stringify({ ...file, rows: 0 }));
});

test('what an order costs is kept from build to build in the cache the deploy already carries, and the profiles count on the median', async () => {
  const at = Date.now(), H = 3600000, book = (bps) => ({ bids: [[String(50000 * (1 - bps / 1e4)), '100']], asks: [[String(50000 * (1 + bps / 1e4)), '100']] }), closed = position({ size: '0', cost: '0', totalDecreaseNotional: '25000', totalDecreaseQuantity: '0.5' });
  const world = { '/v1/position': [closed], '/v1/product/market-liquidity': book(9) }, past = Array.from({ length: 4 }, (_, i) => [at - (4 - i) * H, 2, 2, 2, 2, 2]), first = await build(world), next = await build(world, null, { v: 1, a: {}, off: { x: 5 }, books: { p1: [[at - 30 * H, 8, 8, 8, 8, 8], ...past] } });
  assert.equal(first.r.status, 0, first.r.stderr); assert.equal(first.rows[0].copy.slipBps, 9); assert.equal(first.rows[0].copy.books, 1); assert.deepEqual(first.cache.books.p1.map((x) => x.slice(1)), [[9, 9, 9, 9, 9]]);
  assert.equal(next.rows[0].copy.slipBps, 2, 'four books alike and this one'); assert.equal(next.rows[0].copy.slipNowBps, 9); assert.equal(next.rows[0].copy.books, 5);
  assert.deepEqual(next.cache.books.p1.slice(0, 4), past, 'the one of 30 hours ago is gone'); assert.equal(next.cache.books.p1.length, 5); assert.deepEqual(next.cache.off, { x: 5 }, 'the rest of the file stays');
  assert.deepEqual(next.file.track, { size: 2000, days: [14, 30, 45].map((d) => ({ d, called: 0, traded: 0, up: 0, n: 0, open: 0, usd: 0 })) }, 'how the label would have done, for the page');
  assert.match(next.r.stdout, /a copier's share: 0 of 0 moved by 10 points or more without a new closed position/);
});

test('what earlier builds found out about an account goes on: since when the site calls it Copyable; and that its gains are one half of a hedge, for as long as an account cannot be read, which may be the other half', async () => {
  const world = { '/v1/position': [position({ size: '0', cost: '0', totalDecreaseNotional: '25000', totalDecreaseQuantity: '0.5' })] }, first = await build(world); assert.equal(first.r.status, 0, first.r.stderr); assert.ok(first.rows.every((x) => x.copy && !('legs' in x) && !('since' in x)), 'the minutes of its positions are not published');
  const since = { at: T, pnl: 1500, closed: 12 }, was = { ...first.file, rows: first.rows.map((x) => ({ ...x, fullAt: x.fullAt - 2 * 86400000, since, copy: { ...x.copy, mirror: 1 } })) }, [all, part] = await Promise.all([build(world, was), build({ ...world, lost: 's7' }, was)]);
  assert.equal(all.r.status, 0, all.r.stderr); assert.equal(all.file.failed, 0); assert.ok(all.rows.every((x) => !x.carried && !x.copy.mirror), 'all of them read, and no hedge among them'); for (const x of all.rows.concat(part.rows)) assert.deepEqual(x.since, since);
  assert.equal(part.r.status, 0, part.r.stderr); assert.equal(part.file.failed, 1); assert.deepEqual(part.rows.map((x) => [x.sid, !!x.carried, x.copy.mirror]).sort(), first.rows.map((x) => [x.sid, x.sid === 's7', 1]).sort());
});

test('a field of the balances, positions, products or prices missing or renamed: the build stops, names it, and writes nothing', async () => {
  const cases = [
    ['balances', { '/v1/subaccount/balance': [balance({ amount: undefined, balance: '1000' })] }, /the exchange's balances came without amount/],
    ['positions', { '/v1/position': [position({ size: undefined, quantity: '0.5' })] }, /the exchange's positions came without size/],
    ['products', { '/v1/product': [product({ status: undefined, state: 'ACTIVE' })] }, /the exchange's products came without status/],
    ['prices', { '/v1/product/market-price': [{ productId: 'p1', markPrice: '50100' }] }, /the exchange's market prices came without oraclePrice/],
    ['no market', { '/v1/product': [product({ status: 'LIVE' })] }, /the exchange lists no active market/],
  ];
  const lane = async () => { for (let c; (c = cases.shift());) { const [name, world, said] = c, { r, rows } = await build(world); assert.equal(r.status, 1, name + ': ' + r.stdout); assert.match(r.stderr, said); assert.equal(rows, null, name + ': no file'); } };
  await Promise.all([lane(), lane(), lane()]);
});

test('the fields a row needs: every one is asked for, text that is no number is missing, 0 is not; a few odd rows cost their accounts only', () => {
  const real = { '/v1/product': product(), '/v1/product/market-price': { productId: 'p1', oraclePrice: '1' }, '/v1/subaccount/balance': balance(), '/v1/position': position() };
  // the archive's lists too, by their whole address (the balance's path is the same on both): the volume, and what stands in for the
  // exchange's own figures, whose fields their reader checks itself (A.performance, A.performanceHistory)
  const lists = Object.keys(PERPS_FIELDS).filter((at) => !(at in real)); assert.deepEqual(lists.map((at) => at.replace(/^https:\/\/[^/]+/, '@')).sort(), ['balance', 'unrealized-pnl', 'volume'].map((x) => '@/v1/subaccount/' + x));
  for (const at of lists) real[at] = Object.fromEntries(PERPS_FIELDS[at].any.concat(PERPS_FIELDS[at].num).map((k) => [k, '1']));
  for (const [at, f] of Object.entries(PERPS_FIELDS)) {
    assert.deepEqual(lacking(at, real[at]), [], at);
    for (const k of f.any.concat(f.num)) assert.deepEqual(lacking(at, { ...real[at], [k]: undefined }), [k]);
    for (const k of f.num) { assert.deepEqual(lacking(at, { ...real[at], [k]: 'n/a' }), [k]); assert.deepEqual(lacking(at, { ...real[at], [k]: '0' }), []); }
  }
  assert.deepEqual(lacking('/v1/order', {}), [], 'what no row is worked out from is not watched');
  const w = fieldWatch(), good = Array.from({ length: 9 }, () => balance()); assert.equal(w.see('/v1/subaccount/balance', good), good); assert.equal(w.gone(), null);
  assert.throws(() => w.see('/v1/subaccount/balance', [balance({ amount: null })]), /balances came without amount/, 'this account is built from its earlier row');
  assert.equal(w.gone(), null, 'one of ten'); assert.throws(() => w.see('/v1/position', [position({ cost: '' })])); assert.match(w.gone(), /positions came without cost/); assert.equal(w.gone(5), null, 'not on one row alone');
  // the ledger is for the site's own count: the account that cannot do without it fails, the build does not end
  const spare = fieldWatch(), ledger = lists.find((at) => /balance$/.test(at)); assert.throws(() => spare.see(ledger, [{ ...real[ledger], realizedPnl: undefined }]), /daily ledger came without realizedPnl/); assert.equal(spare.gone(), null);
});
