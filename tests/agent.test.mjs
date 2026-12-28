// The copy agent's decisions: the lines between @pure-begin and @pure-end in agent/copy-agent.mjs, loaded on their own
// (the agent itself needs ethers, a key and the exchange). Cases are the ones checked in dry runs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createHash } from 'node:crypto';
import { root, near, load } from './_load.mjs';

const src = fs.readFileSync(path.join(root, 'agent/copy-agent.mjs'), 'utf8');
const block = src.slice(src.indexOf('// @pure-begin'), src.indexOf('// @pure-end'));
assert.ok(block.length > 100, 'the pure block is marked in agent/copy-agent.mjs');
const A = vm.runInNewContext(block + '\n;({ virtualFill, lateIn, num, roundDown, roundTick, classify, sizeOrder, ownPosition, unsettledOf, tradeEquity, toNetBasis, roomLeft, fitToRoom, reduceQty, defaultCap, MAX_SCALE, LIMITS, checkConfig, priceProblem, parseArgs, parseState, isClockReject, hostOk, dayBaseline, restorePeak, leaderRead, flatAction, resyncFlat, flowsForStops, closedByOrder, openingOrderQty, closeSteps, closeRef, orderLimit, STALE_MARK_MS, fillSide, retryAfterMs, orderOutcome, rebaseStops })', { Math, Number, String, parseFloat, Infinity, Date });
// the dashboard's figures: the site's DOM-free part of the two copy pages (their top level only reads MD.util), with the
// simulator's engine they build on (MD.copysim: episodes, the exchange's records, each position's result)
const MD = load(['js/util.js', 'js/copy/sim.js', 'js/pages/copysim.js', 'js/pages/copyagent.js']);
const plain = (x) => JSON.parse(JSON.stringify(x));   // objects and arrays from the block's own context, compared as data

test('quantities round down to the lot, limits to the tick in the direction that never tightens the cap', () => {
  assert.equal(A.roundDown(0.0905, '0.001'), 0.09);
  assert.equal(A.roundDown(0.3, '0.1'), 0.3, 'no float drift below an exact multiple');
  assert.equal(A.roundDown(1.23999, '0.01'), 1.23);
  assert.equal(A.roundTick(110.43123, '0.01', true), 110.44, 'a buy rounds up');
  assert.equal(A.roundTick(110.43923, '0.01', false), 110.43, 'a sell rounds down');
  assert.equal(A.roundTick(81237.8, '10', true), 81240);
});

test('a leader order is an open, add, reduce, close or reverse', () => {
  assert.equal(A.classify(0, 0.1), 'open');
  assert.equal(A.classify(0.1, 0.2), 'add');
  assert.equal(A.classify(0.2, 0.1), 'reduce');
  assert.equal(A.classify(0.2, 0), 'close');
  assert.equal(A.classify(0.2, -0.1), 'reverse');
  assert.equal(A.classify(-0.2, -0.3), 'add');
});

test('fixed size: the leader\'s whole opening order becomes the size, not its first piece', () => {
  // the leader's order is 0.03 BTC at 80,000; the first group of fills is 0.01
  const r = A.sizeOrder({ mode: 'fixed', size: 20 }, { kind: 'open', leaderDelta: 0.01, px: 80000, orderQty: 0.03 });
  near(assert, r.q * 80000, 20 / 3, 1e-9, 'a third of the size for a third of the order');
  near(assert, r.k, 20 / (0.03 * 80000), 1e-15, 'copy ratio kept for the adds');
});

test('an add scales with what is held, less a reduction still owed', () => {
  // SOL dry run: held 0.18, 0.09 of an earlier reduction still owed, leader had 0.05 and adds 0.1
  const r = A.sizeOrder({ mode: 'fixed', size: 20 }, { kind: 'add', leaderDelta: 0.1, px: 110, followed: true, ownNow: 0.18, prev: 0.05, owed: 0.09 });
  near(assert, r.q, 0.1 * (0.09 / 0.05), 1e-12); assert.equal(r.k, null);
});

test('per-fill and ratio sizing', () => {
  near(assert, A.sizeOrder({ mode: 'perfill', size: 20 }, { kind: 'add', leaderDelta: 5, px: 100 }).q, 0.2, 1e-12);
  near(assert, A.sizeOrder({ mode: 'ratio', ratio: 10 }, { kind: 'open', leaderDelta: 5, px: 100 }).q, 0.5, 1e-12);
});

test('the size limits cut an order to the room left, or skip it below the smallest order', () => {
  // dry run: $100 cap per market, $20 held, the leader adds 100x → a $1,995 add is cut to $80
  const room = A.roomLeft({ curNotional: 20, maxPerMarket: 100 });
  assert.equal(room, 80);
  const cut = A.fitToRoom(1995 / 110, 110, room, 10);
  assert.equal(cut.cut, true); near(assert, cut.q * 110, 80, 1e-9);
  const inside = A.fitToRoom(0.5, 100, 80, 10);   // (an object from the loaded block's own context: compare fields)
  assert.equal(inside.q, 0.5, 'inside the room: unchanged'); assert.equal(inside.cut, false); assert.equal(inside.skip, false);
  assert.equal(A.fitToRoom(1, 100, 5, 10).skip, true, 'room below the minimum order');
  assert.equal(A.roomLeft({ curNotional: 0, maxLeverage: 3, equity: 100, totalNotional: 250 }), 50, 'leverage room');
  assert.equal(A.roomLeft({}), Infinity);
});

test('a reduction takes the leader\'s share of what should be held, plus what is still owed', () => {
  near(assert, A.reduceQty(0.18, 0.5, 0.09), 0.135, 1e-12, 'SOL dry run: 0.09 owed + half of the rest');
  near(assert, A.reduceQty(-0.18, 0.5, 0), 0.09, 1e-12, 'a short reduces by the same size');
  near(assert, A.reduceQty(0.1, 0.5, 0.5), 0.1, 1e-12, 'never more than held');
});

test('the per-market cap defaults to five times the size in the fixed modes', () => {
  assert.equal(A.MAX_SCALE, 5);
  assert.equal(A.defaultCap({ mode: 'fixed', size: 20 }, { maxNotionalPerMarket: 0 }), 100);
  assert.equal(A.defaultCap({ mode: 'perfill', size: 50 }, {}), 250);
  assert.equal(A.defaultCap({ mode: 'fixed', size: 20 }, { maxNotionalPerMarket: 40 }), null, 'a configured cap is kept');
  assert.equal(A.defaultCap({ mode: 'ratio', ratio: 10 }, {}), null, 'ratio copies are not capped by size (the hard ceilings below hold instead)');
});

test('a leader fill is acted on only when it is priced, and priced near the mark', () => {
  assert.equal(A.priceProblem(84100, 84000, 3), null);
  assert.equal(A.priceProblem(84000 * 1.029, 84000, 3), null, 'inside the band');
  assert.match(A.priceProblem(84000 * 1.031, 84000, 3), /off the mark/);
  // the audit's case: the market maker pulls its quotes and a leader sells the minimum into a stub bid far below the mark
  assert.match(A.priceProblem(840, 84000, 3), /99\.0% off the mark/);
  for (const px of [0, NaN, undefined, -5, Infinity]) assert.match(A.priceProblem(px, 84000, 3), /missing or unusable/, String(px));
  assert.equal(A.priceProblem(84000, 0, 3), 'no mark price');
  assert.equal(A.priceProblem(84000, undefined, 3), 'no mark price');
});

test('sized at the mark, a fixed copy is its size whatever the leader paid', () => {
  // fixed $200 at a BTC mark of 84,000: the leader's own price never enters the quantity
  const r = A.sizeOrder({ mode: 'fixed', size: 200 }, { kind: 'open', leaderDelta: 0.01, px: 84000, orderQty: 0.01 });
  near(assert, r.q * 84000, 200, 1e-9);
  near(assert, A.sizeOrder({ mode: 'perfill', size: 200 }, { kind: 'open', leaderDelta: 0.01, px: 84000 }).q * 84000, 200, 1e-9);
});

test('the hard ceilings per order and per position hold in every mode, ratio included', () => {
  assert.ok(A.LIMITS.maxOrderUsd > 0 && A.LIMITS.maxPositionUsd > 0 && A.LIMITS.maxPriceDeviationPct > 0 && A.LIMITS.maxFillAgeMs > 0);
  assert.equal(A.roomLeft({ maxPosition: 5000, maxOrder: 1000 }), 1000, 'the order ceiling');
  assert.equal(A.roomLeft({ curNotional: 4500, maxPosition: 5000, maxOrder: 1000 }), 500, 'the position ceiling');
  assert.equal(A.roomLeft({ curNotional: 5200, maxPosition: 5000, maxOrder: 1000 }), -200, 'over it: no room');
  // 10% of a whale's 60 BTC with the per-market cap and the leverage limit both cleared: 6 BTC ≈ 504,000 USD asked
  const q = A.sizeOrder({ mode: 'ratio', ratio: 10 }, { kind: 'open', leaderDelta: 60, px: 84000 }).q;
  const fit = A.fitToRoom(q, 84000, A.roomLeft({ maxPerMarket: 0, maxLeverage: 0, maxPosition: 5000, maxOrder: 1000 }), 10);
  assert.equal(fit.cut, true); near(assert, fit.q * 84000, 1000, 1e-9, 'cut to the order ceiling');
  assert.equal(A.fitToRoom(q, 84000, A.roomLeft({ curNotional: 4995, maxPosition: 5000, maxOrder: 1000 }), 10).skip, true, 'a position at its ceiling takes nothing more');
});

test('a config that must not trade is refused before anything starts', () => {
  assert.deepEqual(plain(A.checkConfig({})), [], 'left out: defaults');
  assert.deepEqual(plain(A.checkConfig({ risk: { maxOrderUsd: null, maxPositionUsd: null } })), [], 'null: defaults too');
  const example = JSON.parse(fs.readFileSync(path.join(root, 'agent/config.example.json'), 'utf8'));
  assert.deepEqual(plain(A.checkConfig(example)), [], 'the shipped example passes');
  const bad = (cfg, re) => { const e = plain(A.checkConfig(cfg)); assert.equal(e.length, 1, JSON.stringify(cfg) + ' → ' + JSON.stringify(e)); assert.match(e[0], re); };
  bad({ risk: { maxOrderUsd: 0 } }, /risk\.maxOrderUsd is 0: it must be a number above 0/);
  // values that silently changed what the agent does: refused
  bad({ execution: { slippageBps: 5000 } }, /execution\.slippageBps is 5000: .*at most 500/);
  bad({ risk: { onTrip: 'closeall' } }, /risk\.onTrip is "closeall": it must be "reduceOnly" or "closeAll"/);
  bad({ execution: { onLeaderFlat: 'Hold' } }, /execution\.onLeaderFlat is "Hold"/);
  bad({ execution: { onOrphan: 'Close' } }, /execution\.onOrphan is "Close"/);
  bad({ risk: { markets: { deny: 'BTC-USD' } } }, /risk\.markets\.deny must be a list/);
  // the dashboard's port: one it can listen on (99999 stopped the agent at its start)
  bad({ status: { port: 99999 } }, /status\.port is 99999: it must be a whole number from 1024 to 65535/);
  bad({ status: { port: 80 } }, /status\.port is 80/);
  assert.deepEqual(plain(A.checkConfig({ status: { port: 8790 } })), [], 'the default port');
  assert.deepEqual(plain(A.checkConfig({ risk: { markets: { deny: ['btc-usd'] } }, execution: { slippageBps: 500, onLeaderLiquidation: 'hold' } })), [], 'a list of names in any case, the most slippage allowed');
  bad({ risk: { maxPositionUsd: -5 } }, /maxPositionUsd/);
  bad({ risk: { maxOrderUsd: '1000' } }, /maxOrderUsd is "1000"/);
  bad({ risk: { maxPriceDeviationPct: 80 } }, /at most 50/);
  bad({ risk: { maxLeverage: -1 } }, /maxLeverage/);
  bad({ sizing: { mode: 'ratoi' } }, /sizing\.mode/);
  bad({ sizing: { mode: 'fixed', size: 0 } }, /sizing\.size/);
  bad({ sizing: { mode: 'ratio', ratio: 0, size: 2000 } }, /sizing\.ratio/);
  bad({ ntfy: { server: 'http://ntfy.example.com', topic: 't' } }, /ntfy\.server .* https/);
  bad({ ntfy: { server: 'ftp://x' } }, /ntfy\.server/);
  for (const server of ['https://ntfy.sh', 'https://push.example.com/', 'http://localhost:8080', 'http://127.0.0.1', '']) assert.deepEqual(plain(A.checkConfig({ ntfy: { server } })), [], server || 'empty');
  assert.deepEqual(plain(A.checkConfig({ sizing: { mode: 'ratio', ratio: 10, size: 0 } })), [], 'the field the mode ignores may be 0 (the page writes 0 for an empty one)');
  assert.deepEqual(plain(A.checkConfig({ sizing: { mode: 'fixed', size: 2000, ratio: 0 } })), []);
  bad({ execution: { maxFillAgeMs: 0 } }, /maxFillAgeMs/);
  assert.equal(A.checkConfig({ risk: { maxLeverage: 0, maxNotionalPerMarket: 0 } }).length, 0, 'the soft limits may be 0 (off): the ceilings still hold');
  // market orders are gone: an old config asking for them stops the agent rather than trading at any price
  bad({ execution: { type: 'MARKET' } }, /execution\.type is "MARKET": every order is now a limit IOC/);
  assert.deepEqual(plain(A.checkConfig({ execution: { type: 'IOC' } })), []);
  bad({ execution: { closeSlippageBps: 0 } }, /closeSlippageBps is 0: it must be a number above 0 and at most 1000/);
  bad({ execution: { closeSlippageBps: 5000 } }, /closeSlippageBps/);
  bad({ status: { siteControls: 'yes' } }, /status\.siteControls is "yes": it must be confirm or direct/);
  for (const sc of ['confirm', 'direct']) assert.deepEqual(plain(A.checkConfig({ status: { siteControls: sc } })), [], sc);
});

test('a close never goes out at an open-ended price: the slippage cap first, then wider up to the close cap', () => {
  assert.deepEqual(plain(A.closeSteps(15, 200)), [15, 50, 100, 200]);
  assert.deepEqual(plain(A.closeSteps(15, 50)), [15, 50], 'nothing beyond the close cap');
  assert.deepEqual(plain(A.closeSteps(80, 200)), [80, 100, 200], 'a step below the slippage cap is skipped');
  assert.deepEqual(plain(A.closeSteps(300, 200)), [200], 'a slippage cap above the close cap: the close cap alone');
  assert.deepEqual(plain(A.closeSteps(undefined, undefined)), [15, 50, 100, A.LIMITS.closeSlippageBps], 'defaults');
  assert.equal(A.LIMITS.closeSlippageBps, 200);
});

test('a fill\'s side is buy or sell, or it is not used', () => {
  for (const sd of [0, '0', 'BUY', 'buy', ' Buy ']) assert.equal(A.fillSide(sd), 1, JSON.stringify(sd));
  for (const sd of [1, '1', 'SELL', 'sell']) assert.equal(A.fillSide(sd), -1, JSON.stringify(sd));
  // the old parse made anything but 0 a sell: a missing or new value must not copy the opposite trade
  for (const sd of [undefined, null, '', 2, 'LONG', 'B', {}]) assert.equal(A.fillSide(sd), null, JSON.stringify(sd));
});

test('Retry-After: seconds or an HTTP date, never negative', () => {
  const now = Date.UTC(2026, 9, 24, 12, 0, 0);
  assert.equal(A.retryAfterMs('3', now), 3000);
  assert.equal(A.retryAfterMs('0', now), 0);
  assert.equal(A.retryAfterMs(new Date(now + 5000).toUTCString(), now), 5000);
  assert.equal(A.retryAfterMs(new Date(now - 5000).toUTCString(), now), 0, 'a date already past: no wait');
  for (const v of [null, undefined, '', '  ', 'soon']) assert.equal(A.retryAfterMs(v, now), null, JSON.stringify(v));
});

test('an order\'s outcome: a final order\'s own fill counts, the position change stands in when unread', () => {
  const lot = '0.001';
  // the positions read still shows the old size although the IOC filled: no "unfilled" (that would carry a reduction
  // that was made, and the next reduction would take it twice)
  assert.deepEqual(plain(A.orderOutcome({ orderStatus: 'FILLED', filled: 0.5, final: true, before: 1, after: 1, want: 0.5, lot })), { got: 0.5, status: 'filled' });
  assert.deepEqual(plain(A.orderOutcome({ orderStatus: 'CANCELED', filled: 0.2, final: true, before: 1, after: 0.8, want: 0.5, lot })), { got: 0.2, status: 'partial' }, 'an IOC that filled part and cancelled the rest');
  assert.deepEqual(plain(A.orderOutcome({ orderStatus: 'CANCELED', filled: 0, final: true, before: 1, after: 1, want: 0.5, lot })), { got: 0, status: 'unfilled' });
  assert.equal(A.orderOutcome({ orderStatus: 'REJECTED', filled: 0, final: true, before: 1, after: 1, want: 0.5, lot }).status, 'rejected');
  // unread (or not final): the change in position
  assert.deepEqual(plain(A.orderOutcome({ orderStatus: undefined, filled: undefined, final: false, before: -1, after: -0.5, want: 0.5, lot })), { got: 0.5, status: 'filled' });
  assert.deepEqual(plain(A.orderOutcome({ final: false, before: 0, after: 0, want: 0.5, lot })), { got: 0, status: 'unfilled' });
  assert.equal(A.orderOutcome({ orderStatus: 'FILLED', filled: 0.4995, final: true, before: 0, after: 0, want: 0.5, lot }).status, 'filled', 'within a lot of what was asked');
});

test('a resume after a stop counts the stop that would trip again afresh, and leaves the other alone', () => {
  const risk = { dailyLossStop: 100, drawdownStopPct: 15 };
  // today's loss is past its stop, the drawdown is not
  const s = { equity: 9850, dayPnl: -150, flowsDay: 0, ddPct: 5, flowsSinceStart: 0 };
  const rb = plain(A.rebaseStops(s, risk));
  assert.deepEqual(rb, { equityDayStart: 9850 });
  assert.equal(s.equity - rb.equityDayStart - s.flowsDay, 0, 'today\'s loss is 0 again');
  // a deposit earlier today stays taken out: the baseline moves, the flows since it do not
  assert.deepEqual(plain(A.rebaseStops({ equity: 10350, dayPnl: -150, flowsDay: 500, ddPct: 2, flowsSinceStart: 500 }, risk)), { equityDayStart: 9850 });
  // the drawdown past its stop: the peak becomes this equity (flows since it set taken out, as the drawdown counts them)
  assert.deepEqual(plain(A.rebaseStops({ equity: 8000, dayPnl: -20, flowsDay: 0, ddPct: 20, flowsSinceStart: -1000 }, risk)), { equityPeak: 9000 });
  assert.deepEqual(plain(A.rebaseStops({ equity: 8000, dayPnl: -20, flowsDay: 0, ddPct: 20, flowsSinceStart: 0 }, {})), {}, 'stops off: nothing moves');
});

test('a leader\'s add to a position the copy never held: its size stands for the whole position, not for the add', () => {
  const size = (o) => A.sizeOrder({ mode: 'fixed', size: 200 }, Object.assign({ px: 100, followed: false, ownNow: 0 }, o)).q * 100;
  near(assert, size({ kind: 'add', leaderDelta: 1, prev: 1000, next: 1001, orderQty: 1 }), 200 / 1001, 1e-9);
  near(assert, size({ kind: 'open', leaderDelta: 1, prev: 0, next: 1, orderQty: 40 }), 5, 1e-9, 'the first of forty pieces');
  near(assert, size({ kind: 'add', leaderDelta: 1, prev: 20, next: 21, orderQty: 40 }), 5, 1e-9, 'and the twenty-first');
  near(assert, size({ kind: 'reverse', leaderDelta: 3, prev: -5, next: 3, orderQty: 3 }), 200, 1e-9);
  // a cut after adds that were too small to buy: they come off what is sold, or are still missing afterwards
  near(assert, A.reduceQty(2, 0.5, -0.1), 0.95, 1e-12); near(assert, A.reduceQty(2, 0.02, -0.1), -0.058, 1e-12);
});

test('a setting the agent does not know stops it, naming the one that was meant; comments pass', () => {
  const says = (c) => A.checkConfig(c).join(' | ');
  assert.equal(says(JSON.parse(fs.readFileSync(path.join(root, 'agent/config.example.json'), 'utf8'))), '', 'the example');
  assert.match(says({ risk: { dailyLossstop: 100 } }), /risk\.dailyLossstop is not a setting the agent knows \(did you mean dailyLossStop\?\)/);
  assert.match(says({ executoin: {} }), /executoin .*did you mean execution/); assert.match(says({ sizing: { Size: 5 } }), /did you mean size/); assert.match(says({ risk: { markets: { denied: [] } } }), /risk\.markets\.denied/); assert.match(says({ risk: { stopEverythingAt: 5 } }), /it knows maxOrderUsd/);
  assert.equal(says({ $comment: 'x', risk: { _note: 'y' } }), '');
  const l = { sid: 's', address: '0x' }; assert.equal(says({ leaders: Array(16).fill(l) }), ''); assert.match(says({ leaders: Array(17).fill(l) }), /16 at most/); assert.match(says({ leaders: ['0xabc'] }), /each with its sid and address/);
});

test('a dry run\'s trade books what it won or lost less the fee; a flip starts at its own price', () => {
  const near9 = (a, b) => near(assert, a, b, 1e-9), v = (cur, dq, px) => A.virtualFill(cur, dq, px, 0.001);
  let r = v(null, 2, 100); near9(r.cash, -0.2); assert.deepEqual(plain(r.pos), { size: 2, entry: 100 });
  r = v(r.pos, 2, 110); near9(r.pos.entry, 105); r = v(r.pos, -1, 100); near9(r.cash, -5 - 0.1); near9(r.pos.entry, 105);
  r = v(r.pos, -5, 120); near9(r.cash, 3 * 15 - 0.6); assert.deepEqual(plain(r.pos), { size: -2, entry: 120 }); r = v(r.pos, 2, 130); near9(r.cash, -20 - 0.26); assert.equal(r.pos, null);
});

test('a read of a leader older than a fill already handled is not believed there, for two minutes', () => {
  const read = { pos: { a: 10, b: 5 }, at: { a: 1000, b: 9000 } }, now = 100000;
  assert.deepEqual(plain(A.lateIn(read, { a: 5000, b: 9001, c: 7000 }, now)), ['a', 'c']); assert.deepEqual(plain(A.lateIn(read, { a: 5000 }, now + 60000)), []); assert.deepEqual(plain(A.lateIn(read, undefined, now)), []);
});

test('docs/copy-trading.md carries the published agent\'s SHA-256', () => {
  // the deploy publishes the file as committed (LF): a CRLF checkout on Windows must not change the answer
  const sha = createHash('sha256').update(fs.readFileSync(path.join(root, 'agent/copy-agent.mjs'), 'utf8').replace(/\r\n/g, '\n'), 'utf8').digest('hex');
  assert.ok(fs.readFileSync(path.join(root, 'docs/copy-trading.md'), 'utf8').includes('`' + sha + '`'), `docs/copy-trading.md must list agent/copy-agent.mjs's SHA-256 ${sha} (it changed: put the new one in)`);
});

test('the command line: an unknown argument stops the agent; dry comes from the flag, the environment or npm', () => {
  const p = (argv, env) => plain(A.parseArgs(argv, env || {}));
  assert.equal(p(['run']).dry, false); assert.equal(p(['run']).error, null);
  assert.equal(p(['run', '--dry']).dry, true);
  assert.equal(p(['run', '--dry-run']).dry, true);
  for (const typo of ['--dryrun', '—dry', '-dry', 'dry', '--DRY', '--dry=1', '--live']) assert.ok(p(['run', typo]).error, typo + ' must not start a live run');
  assert.equal(p(['run'], { COPY_AGENT_DRY: '1' }).dry, true);
  assert.equal(p(['run'], { COPY_AGENT_DRY: '0' }).dry, false);
  assert.ok(p(['run'], { COPY_AGENT_DRY: 'ture' }).error, 'neither on nor off');
  assert.equal(p(['run'], { npm_config_dry_run: 'true' }).dry, true, 'npm start --dry: npm keeps the flag and passes it on');
  assert.equal(p(['run'], { npm_config_dryrun: 'true' }).dry, true);
  assert.equal(p(['run', '--config', 'config.live.json']).config, 'config.live.json');
  assert.equal(p(['run', '--config=config.live.json', '--dry']).config, 'config.live.json');
  assert.ok(p(['run', '--config']).error); assert.ok(p(['run', '--config', '--dry']).error);
  assert.equal(p(['keygen', '--force']).force, true);
  assert.ok(p(['keygen', '--dry']).error); assert.ok(p(['status', '--force']).error);
  assert.equal(p(['keygen'], { COPY_AGENT_DRY: 'garbage' }).error, null, 'only run reads the environment');
  assert.equal(p([]).cmd, 'help'); assert.equal(p(['--help']).cmd, 'help');
  assert.ok(p(['start']).error);
});

test('a damaged state file is never taken for a fresh start', () => {
  const ok = plain(A.parseState('{"tripped":{"t":1,"why":"today\'s loss 150 USD reached the stop of 100"},"equityDayStart":10150,"dayKey":"2026-09-26","books":{},"orders":[]}'));
  assert.equal(ok.error, undefined); assert.equal(ok.state.tripped.why.slice(0, 11), 'today\'s los'); assert.equal(ok.state.equityDayStart, 10150);
  assert.deepEqual(plain(A.parseState('{}')), { state: {} });
  // cut short by a crash or a full disk, or garbled
  for (const text of ['', '{"tripped":{"t":1,"wh', '[]', 'null', '{"books":[]}', '{"orders":{}}', '{"tripped":true}', '{"equityDayStart":"x"}', '{"dayKey":"yesterday"}', '{"closing":[]}', '{"closing":"x"}', '{"flowsLast":5}', '{"leaderPos":[]}', '{"leaderPosAt":"x"}']) assert.ok(A.parseState(text).error, JSON.stringify(text));
  // a pending close and the last transfer amounts survive a restart
  const kept = plain(A.parseState('{"closing":{"btc":{"why":"leader closed","tries":2,"left":0.01}},"flowsLast":{"day":-50,"peak":-200,"dayKey":"2026-10-24"}}'));
  assert.equal(kept.state.closing.btc.tries, 2); assert.equal(kept.state.flowsLast.peak, -200);
  // the leaders' sizes the last run knew: what a leader did while the agent was down is mirrored at start
  const lp = plain(A.parseState('{"leaderPos":{"L1":{"btc":0.5}},"leaderPosAt":{"L1":{"btc":1792800000000}}}'));
  assert.equal(lp.state.leaderPos.L1.btc, 0.5); assert.equal(lp.state.leaderPosAt.L1.btc, 1792800000000);
});

test('a close prices off the book only where the mark has frozen and the book lies beyond the cap, never far out', () => {
  const now = 1_800_000_000_000, frozen = now - A.STALE_MARK_MS - 1;
  const r = (o) => plain(A.closeRef(Object.assign({ mark: 100, markSince: frozen, capBps: 15, now }, o)));
  // a live mark (moved within the last 5 minutes) is always the reference
  assert.deepEqual(r({ side: 1, bid: 97, markSince: now - 60000 }), { px: 100, from: 'mark', gapPct: null, blocked: false });
  // frozen, and the long's sell at the mark − 15 bps still reaches the bid: the mark stays
  assert.equal(r({ side: 1, bid: 99.9 }).from, 'mark');
  // frozen, the bids 3 % under it (SPY over a weekend): the bid, so the reduce-only sell can fill
  const sell = r({ side: 1, bid: 97, ask: 97.5 }); assert.equal(sell.from, 'book'); assert.equal(sell.px, 97); assert.ok(Math.abs(sell.gapPct + 3) < 1e-9);
  // a short's close buys against the asks
  const buy = r({ side: 0, ask: 104, bid: 103.5, capBps: 200 }); assert.equal(buy.from, 'book'); assert.equal(buy.px, 104);
  assert.equal(r({ side: 0, ask: 101.5, capBps: 200 }).from, 'mark', 'the mark + 200 bps reaches an ask 1.5 % up');
  // a book further than 10 % from the mark (stub quotes) is never followed: blocked, priced off the mark
  const far = r({ side: 1, bid: 85, ask: 85.5 }); assert.equal(far.from, 'mark'); assert.equal(far.px, 100); assert.equal(far.blocked, true);
  // one order alone is no market: a far bid without an ask near it (one that anybody can put there) is not sold to, nor a far ask bought
  for (const one of [{ side: 1, bid: 97 }, { side: 1, bid: 97, ask: 100.01 }, { side: 0, ask: 104, capBps: 200 }, { side: 0, ask: 104, bid: 99.9, capBps: 200 }]) assert.deepEqual([r(one).from, r(one).px, r(one).blocked], ['mark', 100, true], JSON.stringify(one));
  // no book or no mark: the mark
  assert.equal(r({ side: 1, bid: 0 }).from, 'mark'); assert.equal(r({ side: 1, bid: 97, markSince: 0 }).from, 'mark');
});

test('a close priced off the book never goes past the 10 % guard; off the mark it keeps the cap', () => {
  const lim = (side, cr, bps) => A.orderLimit({ side, cr, mark: 100, bps, tick: '0.01' });
  // a weekend mPerp: the mark frozen at 100, the best bid 90.01 (within 10 %): 90.01 less 200 bps would be 88.20
  assert.equal(lim(1, { px: 90.01, from: 'book' }, 200), 90);
  assert.equal(lim(1, { px: 90.01, from: 'book' }, 500), 90, 'a 500 bps cap is held the same');
  assert.equal(lim(1, { px: 97, from: 'book' }, 200), 95.06, 'inside the guard: the bid less the cap, rounded down');
  // a short's close buys: an ask 109.9 plus the cap is held at 110
  assert.equal(lim(0, { px: 109.9, from: 'book' }, 200), 110);
  assert.equal(lim(0, { px: 104, from: 'book' }, 200), 106.08);
  // off the mark the cap applies as before (no guard: the mark is the reference)
  assert.equal(lim(1, { px: 100, from: 'mark' }, 1500), 85);
});

test('a rejection about the time is retried once; the control port answers to its own name only', () => {
  assert.equal(A.isClockReject(400, 'signedAt is too old'), true);
  assert.equal(A.isClockReject(400, 'NonceAlreadyUsed'), true);
  assert.equal(A.isClockReject(400, 'InsufficientBalance'), false);
  assert.equal(A.isClockReject(401, 'signedAt'), false, 'an auth failure is not a clock problem');
  assert.equal(A.isClockReject(undefined, 'signedAt'), false, 'no answer at all: not retried');
  assert.equal(A.hostOk('127.0.0.1:8790', 8790), true);
  assert.equal(A.hostOk('localhost:8790', 8790), true);
  assert.equal(A.hostOk('LOCALHOST:8790', 8790), true);
  for (const h of ['attacker.example:8790', 'attacker.example', '127.0.0.1', '127.0.0.1:8791', '', undefined]) assert.equal(A.hostOk(h, 8790), false, String(h));
});

test('the day\'s loss baseline: the first reading of a UTC day, with deposits and withdrawals counted from it', () => {
  const t0 = Date.parse('2026-10-02T11:40:00Z');
  const fresh = plain(A.dayBaseline({ dayKey: '2026-10-01', equityDayStart: 900, dayBaseAt: t0 - 86400000 }, { day: '2026-10-02', readAt: t0, equity: 6203.07 }));
  assert.deepEqual(fresh, { dayKey: '2026-10-02', equityDayStart: 6203.07, dayBaseAt: t0, fresh: true }, 'a new UTC day starts at this reading');
  const kept = plain(A.dayBaseline({ dayKey: '2026-10-02', equityDayStart: 6203.07, dayBaseAt: t0 }, { day: '2026-10-02', readAt: t0 + 30000, equity: 6150 }));
  assert.deepEqual(kept, { dayKey: '2026-10-02', equityDayStart: 6203.07, dayBaseAt: t0, fresh: false }, 'the same day keeps it, a restart included');
  const old = plain(A.dayBaseline({ dayKey: '2026-10-02', equityDayStart: 1000 }, { day: '2026-10-02', readAt: t0, equity: 6203.07 }));
  assert.deepEqual(old, { dayKey: '2026-10-02', equityDayStart: 6203.07, dayBaseAt: t0, fresh: true }, 'a state file without dayBaseAt starts afresh, not from 00:00');
  // the audit's case: 6,190.28 deposited between 05:38 and 11:08 UTC, the agent started at 11:40 and read again 30 s later
  const transfers = [[Date.parse('2026-10-02T05:38:00Z'), 100], [Date.parse('2026-10-02T06:00:00Z'), 900], [Date.parse('2026-10-02T09:00:00Z'), 2029.94], [Date.parse('2026-10-02T11:08:00Z'), 3161.34]];
  const flowsSince = (since) => transfers.reduce((a, [t, v]) => a + (t > since ? v : 0), 0);
  const dayPnl = 6203.07 - kept.equityDayStart - flowsSince(kept.dayBaseAt);
  near(assert, dayPnl, 0, 1e-9, 'the deposits before the first reading are inside the baseline, not a loss');
});

test('the drawdown peak is restored only with the time its flows count from', () => {
  assert.deepEqual(plain(A.restorePeak({ equityPeak: 1000, peakSince: 1700 }, 5000)), { equityPeak: 1000, peakSince: 1700 }, 'kept across a restart');
  assert.deepEqual(plain(A.restorePeak({ equityPeak: 1000 }, 5000)), { equityPeak: null, peakSince: 5000 }, 'an older agent\'s peak is dropped: its flows are unknown');
  assert.deepEqual(plain(A.restorePeak({}, 5000)), { equityPeak: null, peakSince: 5000 }, 'a fresh start');
  assert.deepEqual(plain(A.restorePeak({ equityPeak: 0, peakSince: 1700 }, 5000)), { equityPeak: 0, peakSince: 1700 });
  // run 1: equity 1000, peak 1000, then 500 withdrawn; after a restart the withdrawal still counts from peakSince
  const p = A.restorePeak({ equityPeak: 1000, peakSince: 1700 }, 5000);
  const equity = 500, flowsSincePeak = -500, adjEquity = equity - flowsSincePeak;   // as refreshOwn takes them out
  near(assert, (p.equityPeak - adjEquity) / p.equityPeak, 0, 1e-12, 'no drawdown from a withdrawal');
  assert.ok(A.parseState('{"dayBaseAt":"today"}').error, 'a garbled dayBaseAt');
  assert.equal(A.parseState('{"peakSince":null,"equityPeak":5}').error, undefined, 'null is "not saved"');
  assert.ok(A.parseState('{"peakSince":"x"}').error, 'a garbled peakSince');
  assert.equal(A.parseState('{"dayBaseAt":1790000000000,"peakSince":1790000000000}').error, undefined);
});

test('a leader\'s re-read says, per market, whether its last record there was a liquidation', () => {
  const open = [{ productId: 'btc', size: '0.5', updatedAt: 100 }];
  const recent = [
    { productId: 'eth', size: '0', isLiquidated: true, updatedAt: 200 }, { productId: 'eth', size: '0', isLiquidated: false, updatedAt: 150 },
    { productId: 'btc', size: '0', isLiquidated: true, updatedAt: 90 },
    { productId: 'sol', size: '0', isLiquidated: false, updatedAt: 300 }, { productId: 'sol', size: '0', isLiquidated: true, updatedAt: 250 },
  ];
  const r = plain(A.leaderRead(open, recent));
  assert.deepEqual(r.pos, { btc: 0.5 });
  assert.equal(r.at.eth, 200); assert.equal(r.at.btc, 100);
  assert.equal(r.liq.eth, true, 'the newest record ended in a liquidation');
  assert.equal(r.liq.btc, false, 'an open position: not liquidated, whatever an older record says');
  assert.equal(r.liq.sol, false, 'an older liquidation does not count when a normal close came after it');
  assert.deepEqual(plain(A.leaderRead(null, undefined)), { pos: {}, at: {}, liq: {} });
});

test('leader flat → the flat option; leader liquidated → the liquidation option, on every re-read', () => {
  const flatHold = { onLeaderFlat: 'hold', onLeaderLiquidation: 'close' }, liqHold = { onLeaderFlat: 'close', onLeaderLiquidation: 'hold' };
  assert.equal(A.flatAction(flatHold, true), 'close', 'flat hold + liquidated close: a liquidation closes the copy');
  assert.equal(A.flatAction(flatHold, false), 'hold');
  assert.equal(A.flatAction(liqHold, true), 'hold', 'liquidated hold: a periodic re-read that finds the liquidation holds too');
  assert.equal(A.flatAction(liqHold, false), 'close');
  assert.equal(A.flatAction({}, true), 'close', 'left out: close'); assert.equal(A.flatAction({}, false), 'close');
});

test('a reversal\'s new side is sized on the rest of the leader\'s order, over all its groups of fills', () => {
  // as onLeaderOrder does: classify each group, add up the part of the order that closed the old position, size the opening
  const copy = (start, groups, orderQty, px = 100000) => {
    let pos = start, closed = 0, out = null;
    for (const q of groups) {
      const prev = pos, next = prev + q, kind = A.classify(prev, next); closed += A.closedByOrder(prev, q); pos = next;
      if (kind === 'open' || kind === 'reverse') out = A.sizeOrder({ mode: 'fixed', size: 200 }, { kind, leaderDelta: kind === 'reverse' ? Math.abs(next) : Math.abs(q), px, orderQty: A.openingOrderQty(orderQty, closed) });
    }
    return out.q * px;
  };
  near(assert, copy(1, [-3], 3), 200, 1e-9, 'long 1, sells 3 in one group: a $200 short, not $133.33');
  near(assert, copy(1, [-1, -2], 3), 200, 1e-9, 'close 1, then open 2 in a later group of the same order');
  near(assert, copy(1, [-0.5, -2.5], 3), 200, 1e-9, 'reduce 0.5, then reverse with 2.5');
  near(assert, copy(0, [1], 3), 200 / 3, 1e-9, 'an opening from flat is still sized on the whole order');
  assert.equal(A.closedByOrder(0, -2), 0); assert.equal(A.closedByOrder(1, 0.5), 0, 'an add closes nothing'); assert.equal(A.closedByOrder(-2, 0.5), 0.5);
  assert.equal(A.openingOrderQty(undefined, 1), undefined, 'no order quantity (ratio / per-fill): unchanged');
  assert.equal(A.openingOrderQty(3, 5), 0, 'nothing left: sizeOrder falls back to the leader\'s change');
});

test('a resync in a flat market: close or hold, and a held liquidation is no longer followed', () => {
  assert.deepEqual(plain(A.resyncFlat({ onLeaderFlat: 'close', onLeaderLiquidation: 'close' }, false)), { action: 'close', unfollow: false });
  // a config that sets only onLeaderFlat: 'hold' keeps the default onLeaderLiquidation 'close': a liquidation closes the copy
  assert.deepEqual(plain(A.resyncFlat({ onLeaderFlat: 'hold', onLeaderLiquidation: 'close' }, true)), { action: 'close', unfollow: false });
  assert.deepEqual(plain(A.resyncFlat({ onLeaderFlat: 'hold', onLeaderLiquidation: 'close' }, false)), { action: 'hold', unfollow: false });
  assert.deepEqual(plain(A.resyncFlat({ onLeaderFlat: 'close', onLeaderLiquidation: 'hold' }, true)), { action: 'hold', unfollow: true });
});

test('the risk stops keep running when the transfer list cannot be read', () => {
  const last = { day: -50, peak: -200, dayKey: '2026-10-02' };
  assert.deepEqual(plain(A.flowsForStops({ day: 10, peak: 30 }, last, '2026-10-02')), { day: 10, peak: 30, stale: false });
  // unreadable: the last full read stands in (the day's only on the same UTC day), never "skip the stops"
  assert.deepEqual(plain(A.flowsForStops({ day: null, peak: null }, last, '2026-10-02')), { day: -50, peak: -200, stale: true });
  assert.deepEqual(plain(A.flowsForStops({ day: null, peak: 30 }, last, '2026-10-03')), { day: 0, peak: 30, stale: true });
  assert.deepEqual(plain(A.flowsForStops({ day: null, peak: null }, null, '2026-10-02')), { day: 0, peak: 0, stale: true });
});

// the audit's live account (0x7c7565ad…, 2026-10-05): two pools, one XAU long paying funding and position fees
const xauRec = { productId: 'xau', size: '33.3634', cost: '139262.16794', fundingUsd: '820.3282402184786', positionFeeUsd: '372.585000573', unrealizedPnl: '-1127.349286' };
const xauBalance = 7114.758728994 + 75.958376294;

test('equity is Meridian\'s Trade Equity: balance + gross uPnL − funding and position fees not yet settled', () => {
  const o = plain(A.ownPosition(xauRec, 4140.31));
  near(assert, o.entry, 139262.16794 / 33.3634, 1e-9, 'entry = |cost ÷ size|');
  near(assert, o.upnl, -1127.349286, 1e-6, 'the per-position uPnL stays gross, as the app\'s positions table shows it');
  near(assert, o.notional, 33.3634 * 4140.31, 1e-6);
  near(assert, o.funding, 820.3282402184786, 1e-12); near(assert, o.posFee, 372.585000573, 1e-12);
  const own = { xau: o };
  near(assert, A.unsettledOf(own), 1192.913240791, 1e-6);
  near(assert, A.tradeEquity(xauBalance, own), 4870.454578, 1e-5, 'the app\'s Trade Equity ($4,870.45), not balance + gross uPnL ($6,063.37)');
  // a short: size negative, cost unsigned; funding received is negative and adds to equity
  const s = plain(A.ownPosition({ size: '-0.235', cost: '180.987051666', fundingUsd: '-0.032138720085', positionFeeUsd: '0' }, 770));
  near(assert, s.entry, 180.987051666 / 0.235, 1e-9); near(assert, s.upnl, 0.037051666, 1e-6);
  near(assert, A.tradeEquity(100, { s }), 100 + 0.037051666 + 0.032138720085, 1e-9);
  assert.equal(A.ownPosition({ size: '0', cost: '0' }, 1), null, 'a flat record is no position');
  near(assert, A.ownPosition(xauRec, undefined).upnl, -1127.349286, 1e-9, 'no mark: the exchange\'s own uPnL stands in');
  assert.equal(A.tradeEquity(250, {}), 250, 'no position: the balance');
});

test('a charge settling into the balance moves neither the equity nor today\'s loss; the charge itself is the loss', () => {
  const pos = (fundingUsd) => ({ xau: plain(A.ownPosition(Object.assign({}, xauRec, { fundingUsd: String(fundingUsd) }), 4140.31)) });
  const before = A.tradeEquity(xauBalance, pos(820.3282402184786));
  const settled = A.tradeEquity(xauBalance - 820.3282402184786, pos(0));   // the same funding, now taken from the balance
  near(assert, settled, before, 1e-6, 'settlement is not a loss');
  // the stop counts the hour's charge when it is charged: $50 more owed is $50 off today's result
  const day = A.dayBaseline({}, { day: '2026-10-05', readAt: 1, equity: before });
  const later = A.tradeEquity(xauBalance, pos(820.3282402184786 + 50));
  near(assert, later - day.equityDayStart, -50, 1e-6);
  // the leverage cap counts on the net equity, not on balance + gross uPnL: at 30x, room for 30 × 4,870.45 less what is held
  near(assert, A.roomLeft({ maxLeverage: 30, equity: before, totalNotional: 33.3634 * 4140.31 }), 30 * 4870.454578 - 33.3634 * 4140.31, 1e-3);
});

test('a state saved on the gross basis moves onto the net one at the first reading, so the upgrade is no loss', () => {
  const m = plain(A.toNetBasis({ equityDayStart: 6203.07, equityPeak: 6500 }, 1192.91));
  near(assert, m.equityDayStart, 5010.16, 1e-9); near(assert, m.equityPeak, 5307.09, 1e-9);
  assert.deepEqual(plain(A.toNetBasis({ equityDayStart: null }, 1192.91)), { equityDayStart: null, equityPeak: null }, 'not saved stays not saved');
  // gross before the upgrade: day result −140.04 (6,063.37 now against 6,203.41 at the baseline); the same just after it,
  // and the drawdown from a 6,600 peak the same in dollars
  const grossNow = xauBalance - 1127.349286, unsettled = 1192.913240791, netNow = A.tradeEquity(xauBalance, { xau: plain(A.ownPosition(xauRec, 4140.31)) });
  const nb = A.toNetBasis({ equityDayStart: 6203.41, equityPeak: 6600 }, unsettled);
  near(assert, netNow - nb.equityDayStart, grossNow - 6203.41, 1e-6, 'today\'s result unchanged by the move');
  near(assert, nb.equityPeak - netNow, 6600 - grossNow, 1e-6, 'the drawdown in dollars unchanged by the move');
  assert.equal(A.parseState('{"equityNet":true,"equityDayStart":5010.16}').error, undefined);
  assert.ok(A.parseState('{"equityNet":"yes"}').error, 'a garbled equityNet');
});

test('the dashboard\'s leverage: Meridian\'s (positions ÷ balance) and the one the agent caps (÷ equity)', () => {
  const CA = MD.copyagentPage;
  near(assert, CA.leverage({ notional: 138094.58, balance: 7190.72, equity: 6023.13 }).balance, 19.2045, 1e-4, 'the app\'s 19.20x, not 22.93x');
  const w = CA.leverage({ notional: 393221.34, balance: 41283.64, equity: 41283.64 + 962.76 });
  near(assert, w.balance, 9.52487, 1e-5, 'the app\'s 9.52x'); near(assert, w.equity, 9.30781, 1e-5, 'on equity, as the cap counts');
  assert.deepEqual(plain(CA.leverage({ notional: 100, balance: 0, equity: -5 })), { balance: null, equity: null }, 'nothing to divide by');
  assert.deepEqual(plain(CA.leverage({})), { balance: null, equity: null }, 'an agent that has not read its account yet');
});

test('a position\'s entry notional, with Meridian\'s Size (quantity opened × the exit price) beside it', () => {
  const CS = MD.copysimPage;
  // the audit's XAU position 01a0fd11-12b7…: 3 opened for $12,555 in two fills, closed at 4,144.41
  const rec = { productId: 'xau', size: '0', totalIncreaseQuantity: '3', totalIncreaseNotional: '12555', totalDecreaseQuantity: '3', totalDecreaseNotional: '12433.23', isLiquidated: false };
  const fills = [{ t: 1, q: 1, px: 4180 }, { t: 2, q: 2, px: 4187.5 }, { t: 3, q: -3, px: 4144.41 }];
  const e = { pid: 'xau', side: 1, qty: 0, fills, pos: rec };
  const z = plain(CS.closedSize(e));
  assert.equal(z.qty, 3); near(assert, z.exitPx, 4144.41, 1e-9); near(assert, z.usd, 12433.23, 1e-6, 'the app\'s $12,433.23, not the $12,555 entry notional');
  near(assert, CS.closedSize(Object.assign({}, e, { pos: null })).usd, 12433.23, 1e-6, 'no record (a dry run): the fills give the same');
  // the record also holds fills that are not this episode's (traded by hand): the episode's own fills
  near(assert, CS.closedSize(Object.assign({}, e, { pos: Object.assign({}, rec, { totalIncreaseQuantity: '4' }) })).qty, 3, 1e-12);
  // a liquidation: the record's liquidation price is the exit, as the app takes it
  const liq = Object.assign({}, rec, { isLiquidated: true, liquidationPrice: '4100' });
  near(assert, CS.closedSize(Object.assign({}, e, { pos: liq })).usd, 12300, 1e-9);
  // a short, and an open position (no exit yet)
  near(assert, CS.closedSize({ side: -1, qty: 0, fills: [{ q: -2, px: 100 }, { q: 1, px: 90 }, { q: 1, px: 80 }], pos: null }).usd, 170, 1e-9);
  assert.deepEqual(plain(CS.closedSize({ side: 1, qty: 2, fills: [{ q: 3, px: 10 }, { q: -1, px: 12 }], pos: null })), { qty: 3, exitPx: null, usd: null });
  const t = CS.sizeTitle(e, 12555, { lotSize: '0.01', tickSize: '0.01' });
  assert.match(t, /Entry notional \$12,555\.00/); assert.match(t, /quantity opened, 3\.00/); assert.match(t, /4,144\.41 exit: \$12,433\.23/);
  assert.match(CS.sizeTitle({ side: 1, qty: 2, fills: [{ q: 2, px: 10 }] }, 20, null), /Still open/);
});
test('Copy history shows Meridian\'s P&L per position, per leader and in the tiles; the site\'s net rides along', () => {
  const CA = MD.copyagentPage, CS = MD.copysimPage;
  // the audit's XAU short (01a0fd11-12b7…) as the agent's own: opened by leader A's order, closed by a close order
  const rec = { id: '01a0fd11', productId: 'xau', feesAccruedUsd: '0.6216615', positionFeeAccruedUsd: '11.06787639', fundingUsd: '0', positionFeeUsd: '0', fundingAccruedUsd: '-11.869723563', realizedPnl: '121.77', size: '0', side: 1, totalIncreaseNotional: '12555', totalIncreaseQuantity: '3', totalDecreaseNotional: '12433.23', totalDecreaseQuantity: '3', createdAt: 1000, updatedAt: 9000, isLiquidated: false };
  // a BTC long of leader B: +$5 on the price, $1 trading fees, $6 of position fees (profitable in the app, not net)
  const btc = { id: 'b1', productId: 'btc', feesAccruedUsd: '1', positionFeeAccruedUsd: '6', fundingUsd: '0', positionFeeUsd: '0', fundingAccruedUsd: '0', realizedPnl: '5', size: '0', side: 0, totalIncreaseNotional: '100', totalIncreaseQuantity: '1', totalDecreaseNotional: '105', totalDecreaseQuantity: '1', createdAt: 2000, updatedAt: 3000, isLiquidated: false };
  const orders = [
    { id: 'o1', pid: 'xau', side: 'SELL', leaderSid: 'A', leaderPx: 4185, fills: [{ id: 'f1', t: 1000, px: 4185, qty: 3, fee: 0 }] },
    { id: 'c1', pid: 'xau', side: 'BUY', reduceOnly: true, close: true, leaderSid: 'A', leaderPx: 4144.5, fills: [{ id: 'f2', t: 8000, px: 4144.7, qty: 0.1, fee: 0.0207235 }, { id: 'f3', t: 9000, px: 4144.4, qty: 2.9, fee: 0.600938 }] },
    { id: 'o2', pid: 'btc', side: 'BUY', leaderSid: 'B', leaderPx: 100, fills: [{ id: 'f4', t: 2000, px: 100, qty: 1, fee: 0.5 }] },
    { id: 'c2', pid: 'btc', side: 'SELL', reduceOnly: true, close: true, leaderSid: 'B', leaderPx: 105, fills: [{ id: 'f5', t: 3000, px: 105, qty: 1, fee: 0.5 }] },
    // an ETH long of leader B still open: 2 at 50, marked at 55
    { id: 'o3', pid: 'eth', side: 'BUY', leaderSid: 'B', leaderPx: 50, fills: [{ id: 'f6', t: 4000, px: 50, qty: 2, fee: 0.03 }] },
  ];
  const S = { orders, leaders: [{ sid: 'A', address: '0xa' }, { sid: 'B', address: '0xb' }], mark: { eth: 55 } };
  const H = CA.history(S, null, [rec, btc, { id: 'e1', productId: 'eth', size: '2', side: 0, createdAt: 4000, fundingAccruedUsd: '0.2', fundingUsd: '0.1', positionFeeAccruedUsd: '0', positionFeeUsd: '0.04' }]);
  const row = (pid) => H.rows.find((r) => r.e.pid === pid);
  near(assert, row('xau').pnl, 133.018062063, 1e-9, 'the app\'s Closed P&L, +$133.02'); near(assert, row('xau').net, 121.950185673, 1e-9, 'the site\'s +$121.95');
  near(assert, row('btc').pnl, 4, 1e-9); near(assert, row('btc').net, -2, 1e-9);
  near(assert, row('eth').pnl, 10, 1e-9, 'open: gross at the mark'); near(assert, row('eth').net, 10 - 0.03 - 0.3 - 0.04, 1e-9);
  near(assert, H.T.realized, 137.018062063, 1e-9); near(assert, H.T.realizedNet, 119.950185673, 1e-9);
  near(assert, H.T.openPnl, 10, 1e-9); near(assert, H.T.openNet, 9.63, 1e-9);
  assert.equal(H.T.wins, 2, 'profitable as the P&L shown says');
  const B = H.leaders.find((p) => p.sid === 'B');
  near(assert, B.pnl, 14, 1e-9); near(assert, B.net, 7.63, 1e-9); assert.equal(B.winRate, 100);
  assert.deepEqual(H.leaders.map((p) => p.sid), ['A', 'B'], 'ranked by P&L');
  near(assert, H.series.B[0].y, 4, 1e-9, 'the chart counts Closed P&L');
  // the tooltips: what the app leaves out, and the site's figure
  const t = CS.pnlTitle(row('xau').L);
  assert.match(t, /Closed P&L/); assert.match(t, /Site's net incl\. position fees and unsettled funding: \+\$121\.95/); assert.match(t, /\(position fees -\$11\.07\)/);
  assert.doesNotMatch(t, /not yet settled|between the fills/, 'nothing else differs here');
  assert.match(CS.pnlTitle(Object.assign({}, row('btc').L, { posFee: 0, net: row('btc').pnl })), /: \+\$4\.00, the same here/, 'no position fee: the two agree');
  assert.match(CS.pnlTitle(row('eth').L), /open position.*\$9\.63/);
});
