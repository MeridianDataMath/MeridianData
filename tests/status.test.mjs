// The Data status page's reading of the exchange's configuration: token kinds (Meridian's docs: Supported Tokens) and
// what a route costs in rate-limit points (System Limits). Then what the last Predict build says of itself: the parts that
// failed, in words, and its comparison with Meridian's own figures.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { load } from './_load.mjs';

const MD = load(['js/util.js', 'js/router.js', 'js/pages/status.js']);
const S = MD.router.pages.status;

test('token kinds as the docs name them: virtual, synthetic, concrete', () => {
  // Oct 21: BTC is a name only, XAUUSD the gold market's margin pool backed by USD, USD the merUSD ERC-20
  assert.equal(S.tokenKind({ name: 'BTC', address: '0x0000000000000000000000000000000000000000' }), 'virtual');
  assert.equal(S.tokenKind({ name: 'XAUUSD', address: '0x5841555553440000000000000000000000000000', backingTokenId: 'usd' }), 'synthetic');
  assert.equal(S.tokenKind({ name: 'USD', address: '0xad221259d4a1f2d7376dc1012c561bc86640f009', erc20Symbol: 'merUSD' }), 'concrete');
  assert.equal(S.tokenKind({ name: 'X' }), 'virtual');
});

test('a route costs its fixed points, or a base plus a share of a point a row', () => {
  assert.equal(S.routeCost({ type: 'FIXED', fixedPoints: 50 }), '50');
  assert.equal(S.routeCost({ type: 'PAGINATED', basePoints: 1, pointsPerRow: 0.1 }), '1 + 0.1 a row');
  assert.equal(S.routeCost({ type: 'PAGINATED', basePoints: 5, pointsPerRow: 0 }), '5');
});

test('the parts of the Predict build that failed are named in words, each one the builder can report', () => {
  assert.equal(S.failedParts(undefined), null, 'a file from before the build said so: no word'); assert.equal(S.failedParts({ complete: true }), null);
  assert.deepEqual(S.failedParts({ complete: true, failed: [] }), []);
  assert.deepEqual(S.failedParts({ failed: ['standings', 'a-new-part', 'constructor'] }), ['the standings of a competition: the ones read last are carried over', 'a-new-part', 'constructor']);
  const src = fs.readFileSync(new URL('../scripts/build-snapshot.mjs', import.meta.url), 'utf8'), names = new Set(Array.from(src.matchAll(/(?:lost\(|failed\.push\()'([^']+)'/g), (m) => m[1]));
  names.delete('exchange check');   // no part that failed: the line of the comparison itself says it (below)
  assert.ok(names.size >= 19, 'the builder names its parts'); for (const n of names) assert.ok(S.PARTS.has(n), n + ' has words on the Data status page');
  assert.deepEqual(S.failedParts({ failed: ['exchange check'], check: { at: 1, checked: 3, off: [{}] } }), []);
  assert.deepEqual(S.failedParts({ failed: ['sponsored void', 'exchange check'] }).length, 1); assert.match(S.failedParts({ failed: ['sponsored void'] })[0], /^a void prediction with a sponsored stake: its bettor's result is left at 0/);
});

test('the build\'s comparison with Meridian: said when it was made, with the wallets that differ', () => {
  for (const none of [undefined, null, {}, { at: 1, checked: 0, off: [] }]) assert.equal(S.checkText(none), null);
  const at = Date.now() - 12 * 60000;
  assert.equal(S.checkText({ at, checked: 12, off: [] }), 'the PnL of 12 wallets is the same here as on Meridian · compared 12m ago');
  const off = [1, 2, 3, 4].map((n) => ({ address: '0x' + String(n).repeat(40), site: 1000.5 * n, exchange: n === 2 ? null : -3 }));
  assert.equal(S.checkText({ checked: 12, off }), '4 of 12 wallets compared show another PnL here than on Meridian: 0x1111…1111 1,000.50 here, -3.00 there; 0x2222…2222 2,001.00 here, — there; 0x3333…3333 3,001.50 here, -3.00 there; and 1 more');
});
