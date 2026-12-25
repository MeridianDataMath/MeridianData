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
import { PERPS_FIELDS, lacking, fieldWatch } from '../scripts/build-snapshot.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), USD = '0x' + 'a'.repeat(40), T = Date.now() - 5 * 86400000;
const product = (o) => ({ id: 'p1', ticker: 'BTCUSD', displayTicker: 'BTC-USD', status: 'ACTIVE', marginMode: 'CROSS', baseTokenName: 'BTC', quoteTokenAddress: USD, takerFee: '0.0003', maxLeverage: 50, openMarketInitialMargin: '0.02', maintenanceMargin: '0.01', ...o });
const balance = (o) => ({ tokenAddress: USD, tokenName: 'USD', amount: '1000', available: '900', totalUsed: '100', ...o });
const position = (o) => ({ id: 'x', productId: 'p1', side: 0, size: '0.5', cost: '25000', realizedPnl: '10', unrealizedPnl: '50', feesAccruedUsd: '1', fundingUsd: '0', fundingAccruedUsd: '0', positionFeeUsd: '0', positionFeeAccruedUsd: '0', totalIncreaseNotional: '25000', totalIncreaseQuantity: '0.5', totalDecreaseNotional: '0', totalDecreaseQuantity: '0', createdAt: T, updatedAt: T, isLiquidated: false, wasDeleveraged: false, ...o });
/** The build against eight accounts with these rows each: { r: the process, rows: the leaderboard's, null when none was written } */
async function build(world) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'md-perps-')), at = (f) => path.join(dir, f);
  fs.cpSync(path.join(root, 'js'), at('js'), { recursive: true }); fs.mkdirSync(at('scripts')); fs.copyFileSync(path.join(root, 'scripts/build-snapshot.mjs'), at('scripts/build-snapshot.mjs'));
  const answers = { '/v1/product': [product()], '/v1/token': [{ id: 't1', address: USD, name: 'USD' }], '/v1/product/market-price': [{ productId: 'p1', oraclePrice: '50100', bestBidPrice: '50099', bestAskPrice: '50101' }],
    '/v1/subaccount/all': Array.from({ length: 8 }, (_, i) => ({ id: 's' + i, account: '0x' + String(i).repeat(40), createdAt: T })), '/v1/subaccount/balance': [balance()], '/v1/position': [position()], ...world };
  // the archive answers at some of the same addresses with rows of its own (an account's balance over time)
  const archive = { '/v1/subaccount/balance': [{ time: T, tokenId: 't1', balance: '1000', deposit: '1000', withdrawal: '0', realizedPnl: '0', realizedFunding: '0', tradingFee: '0' }], '/v1/subaccount/unrealized-pnl': [{ time: T, tokenId: 't1', unrealizedPnl: '0' }] };
  fs.writeFileSync(at('stub.mjs'), `const wait = globalThis.setTimeout, answers = ${JSON.stringify(answers)}, archive = ${JSON.stringify(archive)};
    globalThis.setTimeout = (f, ms, ...a) => wait(f, ms > 60000 ? ms : 0, ...a);   // (the build's own end stays)
    globalThis.fetch = async (url) => { const u = new URL(url); if (!/meridian\\.xyz$/.test(u.host) || /thedatahub/.test(u.host)) return new Response('', { status: 404 }); return new Response(JSON.stringify({ data: (/^archive/.test(u.host) ? archive : answers)[u.pathname] || [] })); };`);
  const r = await new Promise((done) => execFile(process.execPath, ['--import', pathToFileURL(at('stub.mjs')).href, at('scripts/build-snapshot.mjs'), '--perps', '--out', at('out')], { timeout: 60000 }, (e, stdout, stderr) => done({ status: e ? e.code : 0, stdout, stderr })));
  const file = at('out/leaderboard.json'), rows = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')).rows : null;
  fs.rmSync(dir, { recursive: true, force: true }); return { r, rows };
}

test('with every field there the leaderboard is written, each account at its money', async () => {
  const { r, rows } = await build({}); assert.equal(r.status, 0, r.stderr);
  assert.equal(rows.length, 8); assert.ok(rows.every((x) => x.equity === 1050 && x.balance === 1000 && x.openCount === 1), 'equity: 1,000 of balance and 50 of open PnL');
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
  // the archive's lists too, where PnL, volume, drawdown and Sharpe come from, by their whole address (the balance's path is the same on both)
  const lists = Object.keys(PERPS_FIELDS).filter((at) => !(at in real)); assert.deepEqual(lists.map((at) => at.replace(/^https:\/\/[^/]+/, '@')).sort(), ['balance', 'funding', 'position-fee', 'unrealized-pnl', 'volume'].map((x) => '@/v1/subaccount/' + x));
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
});
