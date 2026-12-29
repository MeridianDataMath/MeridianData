// The Data status page's reading of the exchange's configuration: token kinds (Meridian's docs: Supported Tokens) and
// what a route costs in rate-limit points (System Limits). Then what the last Predict build says of itself: the parts that
// failed, in words, and its comparison with Meridian's own figures.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { load } from './_load.mjs';
import { page } from './_dom.mjs';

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
  assert.ok(names.size >= 21, 'the builder names its parts'); for (const n of names) assert.ok(S.PARTS.has(n), n + ' has words on the Data status page');
  for (const n of S.PARTS.keys()) assert.ok(names.has(n), n + ' is a part the builder still names');
  assert.deepEqual(S.failedParts({ missing: 1204, failed: ['predictions'] }), ['1,204 predictions the exchange counts: missing from every figure here until a build reads them'], 'with their number');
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

test('the perps card goes by the age of the exchange\'s data, not by the build\'s; the Predict card by its build, with the time of the newest prediction', async () => {
  page(); const M = load(['js/util.js', 'js/router.js', 'js/ui.js', 'js/api.js', 'js/pages/status.js']), H = 3600000; M.setTopbar = () => {};
  const cards = async (perps, predict) => {
    const now = Date.now(), at = (x) => ({ builtAt: now - x.built * H, dataAt: x.data == null ? undefined : now - x.data * H }); M.router.pages.leaderboard = { loadRemote: async () => ({ ...at(perps), rows: [] }) };
    globalThis.fetch = async (u) => { if (String(u) === 'data/home.json' && perps.levels !== undefined) return new Response(JSON.stringify({ levels: { accounts: 95, builtAt: now - perps.levels * H, failed: perps.failed } }), { headers: { 'content-type': 'application/json' } }); if (!String(u).includes('predict-status')) throw new Error('no network'); return new Response(JSON.stringify({ ...at(predict), predictions: 5 }), { headers: { 'content-type': 'application/json' } }); };
    const root = document.createElement('div'), left = new AbortController(); document.body.appendChild(root); M.router.pages.status.mount(root, {}, { signal: left.signal, onCleanup() {} });
    const card = (s) => root.querySelectorAll('.card').find((c) => c.textContent.startsWith(s) && c.textContent.includes('Built')); for (const end = Date.now() + 5000; !(card('Perps snapshot') && card('Predict snapshot')) && Date.now() < end;) await new Promise((r) => setTimeout(r, 5));
    left.abort(); red = card('Perps snapshot').querySelectorAll('.neg').length; const text = ['Perps snapshot', 'Predict snapshot'].map((s) => card(s).textContent); root.remove(); return text;
  }; let red;
  const [old, quiet] = await cards({ built: 0, data: 2.5 }, { built: 0.1, data: 9 }); assert.match(old, /^Perps snapshotstaleBuilt\d+s ago · .*Data up to2h ago · /); assert.match(quiet, /^Predict snapshotfreshBuilt6m ago · .*Newest prediction9h ago · /, 'nobody bet for nine hours: no fault of the data');
  const [late, before] = await cards({ built: 0.7, data: 0.8 }, { built: 3 }); assert.match(late, /^Perps snapshotlateBuilt42m ago · .*Data up to48m ago/); assert.match(before, /^Predict snapshotstaleBuilt3h ago/); assert.doesNotMatch(before, /Newest prediction/, 'a file from before it');
  assert.match((await cards({ built: 0.2 }, { built: 0 }))[0], /^Perps snapshotfreshBuilt12m ago(?!.*Data up to)/, 'a leaderboard from before it goes by its build');
  // the stops and liquidation prices have their own age: their part of the build can fail alone
  const [maps] = await cards({ built: 0.2, levels: 0.2 }, { built: 0 }); assert.match(maps, /Stops and liquidation prices95 accounts with an open position · 12m ago/); assert.equal(red, 0); const [stuck] = await cards({ built: 0.2, levels: 5, failed: 3 }, { built: 0 }); assert.match(stuck, /95 accounts with an open position, 3 not read whole · 5h ago/); assert.equal(red, 1);
});

test('the Predict card says how many predictions the build has not read; a file from before it counted them goes by the exchange\'s total', async () => {
  page(); const M = load(['js/util.js', 'js/router.js', 'js/ui.js', 'js/api.js', 'js/pages/status.js']); M.setTopbar = () => {};
  const card = async (status) => {
    globalThis.fetch = async (u) => { if (!String(u).includes('predict-status')) throw new Error('no network'); return new Response(JSON.stringify(Object.assign({ builtAt: Date.now(), predictions: 16000, apiTotal: 16100, preLaunch: 15 }, status)), { headers: { 'content-type': 'application/json' } }); };
    const root = document.createElement('div'), left = new AbortController(); document.body.appendChild(root); M.router.pages.status.mount(root, {}, { signal: left.signal, onCleanup() {} });
    const el = () => root.querySelectorAll('.card').find((c) => /^Predict snapshot/.test(c.textContent) && c.textContent.includes('16,000'));
    for (const end = Date.now() + 5000; !el() && Date.now() < end;) await new Promise((r) => setTimeout(r, 5));
    left.abort(); const text = el().textContent; root.remove(); return text;
  };
  const few = await card({ health: { complete: true, missing: 4, failed: [] } }); assert.match(few, /4 more counted by the exchange, not read yet/); assert.match(few, /all read, none carried over/); assert.doesNotMatch(few, /Fewer predictions than/);
  const many = await card({ health: { complete: true, missing: 85, failed: ['predictions'] } }); assert.match(many, /1 part failed/); assert.match(many, /85 predictions the exchange counts: missing from every figure/);
  assert.doesNotMatch(await card({ health: { complete: true, missing: 0, failed: [] } }), /not read yet|Fewer predictions than/);
  // what the list of the Questions page is made of: how many of its questions are open, where the file says so
  const list = { questions: 1506, questionsLive: 505 }; assert.match(await card(Object.assign({ questionsOpen: 121 }, list)), /Questions page list1,506: 121 open, 384 more in bets still open or not claimed yet, then the 1,001 other questions of the most recently settled predictions/); assert.match(await card(list), /Questions page list1,506: 505 in bets still open or not claimed yet, then the 1,001 other questions/);
  // what the figures leave out, and why
  assert.match(await card({ selfMatched: 7, privateBets: 1 }), /15 dated before launch \(29 Jun 2026\) left out · 7 self-matched \(one wallet on both sides\) and 1 taken only by a private wallet \(no market maker\) left out of the Predict figures/); assert.match(await card({ selfMatched: 7 }), /· 7 self-matched \(one wallet on both sides\) left out of the Predict figures/); assert.doesNotMatch(await card({ privateBets: 0 }), /left out of the Predict/);
  assert.match(await card({ health: { complete: true, failed: [] } }), /Fewer predictions than the API counts/, 'an older file: 85 short of the exchange\'s total'); assert.doesNotMatch(await card({ apiTotal: 16040 }), /Fewer predictions than|not read yet/);
});
