// The snapshot builder's pure helpers (scripts/build-snapshot.mjs; importing it builds nothing): perps rows carried over
// from an earlier snapshot when this run cannot build them, and the Predict claimable read (which wallets to ask, what
// counts as claimable, as the app's Claim card counts it). Then the Leaderboard's coverage of a snapshot, which the
// Leaderboard, Copy trading and Home pages say after its age. No network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load } from './_load.mjs';
import { readPayouts, payoutPage, payoutRows, LEGACY_PAYOUTS, fullAtOf, publicCash, prevDrift, needsRebuild, mergeRows, stalestFirst, publishProblem, completeTrades, mergeRaw, settledRaw, fullRead, cachedPrices, needsPrice, carryStandings, mergeTransfers, mergeBalances, CARRY_MAX_MS, claimCandidates, claimPlan, claimEntries, claimReads, balanceCall, capClaims, escrowReads, escrowSum, CLAIM_RECHECK_MS, CLAIM_REFRESH, compactCompetition, COMP_STANDINGS, compactMatch, hotRows, hotFilter, HOT_WINDOWS, readHot, stakeByGroup, hotStakes, legacyCycle, legacyStandings, legacyCompetitions, cashPlan, cashTransfers, cashBalances, cashFrom, CASH_STALE_MS } from '../scripts/build-snapshot.mjs';

const MD = globalThis.MD;   // the builder loaded util, api, analytics and Predict into this process
MD.router = MD.router || { pages: {} }; MD.ui = MD.ui || {};
load(['js/pages/leaderboard.js']);
const LB = MD.router.pages.leaderboard;

const H = 3600000, NOW = Date.UTC(2026, 9, 5, 21, 0);
const row = (sid, o) => Object.assign({ sid, account: '0x' + sid.padStart(40, '0'), equity: 100, stats: { all: { pnl: 1 } } }, o);
const subs = (...ids) => ids.map((id) => ({ id }));

test('mergeRows: built rows in the account list\'s order; an account not built keeps its earlier row, marked carried with when it was built', () => {
  const prev = { builtAt: NOW - 2 * H, rows: [row('a', { equity: 50 }), row('b', { equity: 70, name: 't-xau-5k-01' }), row('gone')] };
  const built = new Map([['a', row('a', { equity: 55 })], ['c', row('c')]]);
  const m = mergeRows(subs('a', 'b', 'c', 'd'), built, [prev], NOW);
  assert.deepEqual(m.rows.map((r) => r.sid), ['a', 'b', 'c']);   // 'gone' is no longer listed; 'd' has no row anywhere
  assert.equal(m.rows[0].equity, 55); assert.equal(m.rows[0].carried, undefined); assert.equal(m.rows[0].builtAt, undefined);
  assert.equal(m.rows[1].equity, 70); assert.equal(m.rows[1].carried, true); assert.equal(m.rows[1].builtAt, NOW - 2 * H);
  assert.equal(m.carried, 1); assert.equal(m.missing, 1);
  assert.equal(prev.rows[1].carried, undefined, 'the earlier snapshot\'s row is copied, not changed');
  assert.ok(!('name' in m.rows[1]), 'a carried row loses the subaccount name an older build wrote (shown in the pickers only)');
  // fullAt: this build's time while at most half its rows are carried; otherwise the last one's, unknown without one
  assert.equal(fullAtOf({ builtAt: 9, rows: [1, 2, 3, 4], carried: 2 }, []), 9);
  assert.equal(fullAtOf({ builtAt: 9, rows: [1, 2, 3, 4], carried: 3 }, [{ fullAt: 5 }, { fullAt: 7 }, {}]), 7);
  assert.equal(fullAtOf({ builtAt: 9, rows: [1, 2, 3, 4], carried: 3 }, [{ builtAt: 8 }]), null);
});

test('mergeRows: the newest row wins across the local and the published snapshot; a row carried twice keeps its first build time', () => {
  const local = { builtAt: NOW - 30 * 24 * H, rows: [row('a', { equity: 1 })] };                     // a weeks-old local file
  const published = { builtAt: NOW - H, rows: [row('a', { equity: 2, carried: true, builtAt: NOW - 5 * H }), row('b', { equity: 3 })] };
  const older = { builtAt: NOW - 3 * H, rows: [row('a', { equity: 4 })] };                          // built after the carried row's own build
  const m = mergeRows(subs('a', 'b'), new Map(), [local, published, older], NOW);
  assert.equal(m.rows[0].equity, 4); assert.equal(m.rows[0].builtAt, NOW - 3 * H);
  assert.equal(m.rows[1].equity, 3); assert.equal(m.rows[1].builtAt, NOW - H);
  const again = mergeRows(subs('a'), new Map(), [published], NOW);
  assert.equal(again.rows[0].builtAt, NOW - 5 * H, 'not the snapshot it was carried in');
});

test('mergeRows: a row older than CARRY_MAX_MS is not carried; missing or malformed earlier snapshots are no rows', () => {
  const stale = { builtAt: NOW - CARRY_MAX_MS - H, rows: [row('a')] };
  const m = mergeRows(subs('a', 'b'), new Map([['b', row('b')]]), [null, stale, { rows: 'x' }, { builtAt: NOW, rows: [null, { sid: 7 }] }], NOW);
  assert.deepEqual(m.rows.map((r) => r.sid), ['b']); assert.equal(m.carried, 0); assert.equal(m.missing, 1);
  assert.deepEqual(mergeRows(subs('a'), new Map([['a', row('a')]]), [], NOW), { rows: [row('a')], carried: 0, missing: 0 });
});

const W = (c) => '0x' + c.repeat(40);
const pos = (o) => Object.assign({ side: 'PREDICTOR', balance: '1055180000000000000000', pickConfigId: '0xpc1', prediction: { predictionId: '0xp1' }, pickConfig: { result: 'PREDICTOR_WINS' } }, o);

test('claimEntries: only the side the verdict pays, with a balance and its prediction, as the app\'s Claim card counts it', () => {
  assert.deepEqual(claimEntries([pos()]), [{ pc: '0xpc1', side: 'P', bal: 1055.18 }]);
  assert.deepEqual(claimEntries([pos({ side: 'COUNTERPARTY', pickConfig: { result: 'COUNTERPARTY_WINS' }, balance: '40000000000000000000', pickConfigId: '0xpc2' })]), [{ pc: '0xpc2', side: 'C', bal: 40 }]);
  assert.deepEqual(claimEntries([
    pos({ side: 'COUNTERPARTY' }),                                          // the losing side of a predictor win
    pos({ balance: '0' }),                                                  // redeemed
    pos({ prediction: null }),                                              // the app keeps a row only with its prediction
    pos({ pickConfig: { result: 'NON_DECISIVE' } }),                       // pays nothing in the app
    pos({ balance: 'not a number' }), null,
  ]), []);
  assert.equal(claimEntries([pos({ balance: '255944457987075770000' })])[0].bal, 255.944458);   // to a millionth
  assert.deepEqual(claimEntries(null), []);
});

test('claimCandidates: the winner of each decided prediction and each buyer once its pick configuration is decided', () => {
  const a = W('a'), b = W('b'), c = W('c'), d = W('d');
  const norms = [
    { decided: true, won: true, nd: false, predictor: a, counterparty: b },    // a won
    { decided: true, won: false, nd: false, predictor: a, counterparty: b },   // the maker b won
    { decided: true, won: true, nd: false, predictor: a, counterparty: b },
    { decided: false, won: false, nd: false, predictor: c, counterparty: b },  // open: nobody holds a paying token yet
    { decided: true, won: false, nd: true, predictor: c, counterparty: b },    // void: pays nothing in the app
    { decided: true, won: true, nd: false, predictor: 'nope', counterparty: b },
  ];
  const trades = [{ pc: '0xpc', vP: 1, vC: 0, buyer: d, seller: a }, { pc: '0xpc2', vP: null, vC: null, buyer: c, seller: a }, { pc: null, vP: 1, buyer: c }];
  assert.deepEqual(Object.assign({}, claimCandidates(norms, trades)), { [a]: 2, [b]: 1, [d]: 1 });
});

test('claimPlan: new wallets, wallets with something to claim and wallets with a new win are asked; the rest only when their answer is old, a few a run', () => {
  const now = NOW;
  const cand = { [W('1')]: 1, [W('2')]: 3, [W('3')]: 2, [W('4')]: 1, [W('5')]: 1, [W('6')]: 1 };
  const seen = {
    [W('2')]: { at: now - H, k: 3, n: 2 },                         // still has winnings to claim
    [W('3')]: { at: now - H, k: 1, n: 0 },                         // won again since
    [W('4')]: { at: now - H, k: 1, n: 0 },                         // nothing since, recent: skipped
    [W('5')]: { at: now - CLAIM_RECHECK_MS - 2 * H, k: 1, n: 0 },  // old answers: refreshed, the oldest first
    [W('6')]: { at: now - CLAIM_RECHECK_MS - 5 * H, k: 1, n: 0 },
    [W('9')]: { at: now, k: 1, n: 0 },                              // no longer a candidate
  };
  assert.deepEqual(claimPlan(cand, seen, now), [W('1'), W('2'), W('3'), W('6'), W('5')]);
  assert.deepEqual(claimPlan(cand, seen, now, { refresh: 1 }), [W('1'), W('2'), W('3'), W('6')]);
  assert.ok(CLAIM_REFRESH > 0);
});

test('claimReads / capClaims: each claimable position is read on-chain; the lower balance counts and an empty one is dropped (the API listed 40 tokens 0xc1ce… no longer held)', () => {
  const a = W('a'), b = W('b'), tokP = W('1'), tokC = W('2'), tok2 = W('3');
  const norms = [{ pc: '0xPC1', tokP, tokC }, { pc: '0xpc2', tokP: tok2, tokC: W('4') }, { pc: null, tokP: W('5') }];
  const of = { [a]: [{ pc: '0xpc1', side: 'P', bal: 40 }, { pc: '0xpc2', side: 'P', bal: 12.5 }, { pc: '0xunknown', side: 'P', bal: 3 }], [b]: [{ pc: '0xpc1', side: 'C', bal: 7 }], nope: [{ pc: '0xpc1', side: 'P', bal: 1 }] };
  const reads = claimReads(of, norms);
  // a position whose token no prediction carries, and a wallet that is not an address, are not read
  assert.deepEqual(reads.map((r) => [r.a, r.tok]), [[a, tokP], [a, tok2], [b, tokC]]);
  assert.deepEqual(balanceCall(reads[0]), { method: 'eth_call', params: [{ to: tokP, data: '0x70a08231' + a.slice(2).padStart(64, '0') }, 'latest'] });
  const hex = (usde) => '0x' + (BigInt(Math.round(usde * 1e6)) * 1000000000000n).toString(16);
  // the chain: a holds none of the first (sold and redeemed), less of the second; b's answer is missing
  const r = capClaims(of, reads, [{ result: '0x0' }, { result: hex(10.25) }, { error: { message: 'no answer' } }]);
  assert.deepEqual(r, { read: 2, lowered: 2, dropped: 1, unread: 1 });
  assert.deepEqual(of[a], [{ pc: '0xpc2', side: 'P', bal: 10.25 }, { pc: '0xunknown', side: 'P', bal: 3 }]);
  assert.deepEqual(of[b], [{ pc: '0xpc1', side: 'C', bal: 7 }]);   // unread: the API's balance stands
  // more on-chain than the API lists (tokens sent from outside the market): the API's figure stays, as the app shows it
  const of2 = { [a]: [{ pc: '0xpc1', side: 'P', bal: 5 }] };
  assert.deepEqual(capClaims(of2, claimReads(of2, norms), [{ result: hex(9) }]), { read: 1, lowered: 0, dropped: 0, unread: 0 });
  assert.equal(of2[a][0].bal, 5);
  // the same balance on both sides, however its last wei round, is not lower (claimEntries rounds the API's to a millionth)
  const of4 = { [a]: [{ pc: '0xpc1', side: 'P', bal: 255.944458 }] };
  assert.equal(capClaims(of4, claimReads(of4, norms), [{ result: '0x' + (255944457987075770000n).toString(16) }]).lowered, 0);
  // an empty answer ("0x": no contract there) is no balance
  const of3 = { [a]: [{ pc: '0xpc1', side: 'P', bal: 5 }] };
  assert.equal(capClaims(of3, claimReads(of3, norms), [{ result: '0x' }]).unread, 1);
});

test('Leaderboard coverage: carried rows and missing accounts of a new snapshot; an older snapshot counts accounts short of its list', () => {
  const lb = { builtAt: NOW, accounts: 5, missing: 1, partial: true, rows: [row('a'), row('b', { carried: true, builtAt: NOW - 3 * H }), row('c', { carried: true, builtAt: NOW - H }), row('d')] };
  assert.deepEqual(LB.coverage(lb), { accounts: 5, rows: 4, carried: 2, oldest: NOW - 3 * H, missing: 1, partial: true });
  // the published file the audit read: 219 rows of 222 accounts, 3 failed, no carried rows yet
  const old = { builtAt: NOW, accounts: 222, failed: 3, partial: true, rows: Array.from({ length: 219 }, (_, i) => row('s' + i)) };
  assert.deepEqual(LB.coverage(old), { accounts: 222, rows: 219, carried: 0, oldest: null, missing: 3, partial: true });
  // a browser build from before it counted its accounts: partial, nothing to count
  assert.deepEqual(LB.coverage({ builtAt: NOW, partial: true, rows: [row('a')] }), { accounts: null, rows: 1, carried: 0, oldest: null, missing: 0, partial: true });
  // whole: nothing to say
  const whole = { builtAt: NOW, accounts: 2, partial: false, rows: [row('a'), row('b')] };
  assert.equal(LB.coverage(whole).missing, 0); assert.equal(LB.coverageNote(whole), null); assert.equal(LB.carriedChip(row('a')), null);
  assert.equal(LB.coverage(null), null); assert.equal(LB.coverageNote({}), null);
});

test('escrowReads / escrowSum: Meridian OI per question from the position tokens still out (undecided: the bettor side; decided: the winner\'s), drained decided ones never read again', () => {
  const n = (pc, ids, o) => Object.assign({ pc, picks: ids.map((id) => ({ id })), tokP: pc + '-P', tokC: pc + '-C', decided: false, won: false, nd: false }, o);
  const norms = [
    n('pc1', ['qa']),                                     // a single, open
    n('pc1', ['qa']),                                     // the same picks again: one pick configuration
    n('pc2', ['qa', 'qb']),                               // a combo, open: counts in full on both questions
    n('pc3', ['qb'], { decided: true, won: false }),      // the maker won: its token is what is still to redeem
    n('pc4', ['qb'], { decided: true, won: true }),       // the bettor won, already drained (cached)
    n('pc5', ['qz']),                                     // a question not asked about
    n(null, ['qa']),                                      // no pick configuration
  ];
  const reads = escrowReads(norms, new Set(['qa', 'qb']), { pc4: 1 });
  assert.deepEqual(reads.map((r) => [r.pc, r.tok, r.decided, r.ids.join()]), [['pc1', 'pc1-P', false, 'qa'], ['pc2', 'pc2-P', false, 'qa,qb'], ['pc3', 'pc3-C', true, 'qb']]);
  const hex = (usde) => '0x' + (BigInt(Math.round(usde * 1e6)) * 1000000000000n).toString(16);
  // pc1 holds 100 (both bets' pools, less any merged), pc2 25, pc3 drained
  const s = escrowSum(reads, [{ result: hex(100) }, { result: hex(25) }, { result: '0x0' }]);
  assert.deepEqual(s.per, { qa: 125, qb: 25 });
  assert.deepEqual(s.drained, ['pc3']);
  assert.equal(s.unread, 0);
  assert.equal(escrowSum(reads, [{ result: hex(1) }, { error: { message: 'x' } }, { result: '0x' }]).unread, 2);
});

// Meridian's own lists the snapshot carries (the shapes read on 2026-10-21); `out` stands in for the left-out wallets
const WL = (k) => '0x' + String(k).repeat(40).slice(0, 40);
const wei = (usde) => (BigInt(Math.round(usde * 1e6)) * 1000000000000n).toString();
const out = (a) => a === WL('d');

test('compactCompetition: window, prizes, rules, market counts and the standings best first, a left-out wallet not listed', () => {
  const c = { slug: 'nfl-week-4', title: 'NFL Week 4', label: 'NFL', startsAt: '2026-09-30T04:00:00.000Z', endsAt: '2026-10-06T13:00:00.000Z', payouts: ['200', '75', '50'], prizeUnit: 'USDe', minStake: '10', minLegs: 2, rankBy: 'MULTIPLIER', disqualifyEarlySales: true, eligibleMarketKinds: { gameEventIds: ['885112', '909431'], groupIds: [], conditionIds: [] } };
  const st = [{ rank: 2, account: WL('B'), multiplier: 8.761949443, predictionId: '0x2', payout: wei(87.62), stake: wei(10) }, { rank: 1, account: WL('a'), multiplier: 15.588582223, predictionId: '0x1', payout: wei(210.45), stake: wei(13.5) }, { rank: 3, account: WL('d'), multiplier: 5, payout: wei(50), stake: wei(10) }];
  const x = compactCompetition(c, st, 36, out, new Map([['0x1', 4]]));
  assert.equal(x.start, Date.UTC(2026, 8, 30, 4)); assert.equal(x.end, Date.UTC(2026, 9, 6, 13));
  assert.deepEqual(x.payouts, [200, 75, 50]); assert.equal(x.minStake, 10); assert.equal(x.minLegs, 2); assert.equal(x.rankBy, 'MULTIPLIER'); assert.equal(x.noEarlySales, true);
  assert.deepEqual(x.markets, { games: 2, groups: 0, questions: 0, eligible: 36 });
  assert.equal(x.entries, 2);
  // l: the legs of the prediction, where the snapshot has it
  assert.deepEqual(x.standings, [{ r: 1, a: WL('a'), m: 15.5886, p: 210.45, s: 13.5, id: '0x1', l: 4 }, { r: 2, a: WL('b'), m: 8.7619, p: 87.62, s: 10, id: '0x2' }]);
  assert.equal(compactCompetition(c, Array.from({ length: 40 }, (_, i) => ({ rank: i + 1, account: WL(i % 9 + 1), payout: wei(1), stake: wei(1) })), null, out).standings.length, COMP_STANDINGS);
});

test('compactCompetition: a standing not settled yet is kept marked and left out of the entries, as Meridian\'s app counts them', () => {
  const c = { slug: 'monthly-combo-2026-10-30', title: 'Monthly Combo Competition', label: 'All', startsAt: '2026-10-30T04:00:00.000Z', endsAt: '2026-12-01T05:00:00.000Z', payouts: ['1750', '850'], prizeUnit: 'USD', minStake: '25', minLegs: 2, rankBy: 'MULTIPLIER', disqualifyEarlySales: true, eligibleMarketKinds: { gameEventIds: [], groupIds: [], conditionIds: [] } };
  const st = [{ rank: 1, account: WL('e'), multiplier: 1.2234398, predictionId: '0x9', payout: wei(183.52), stake: wei(150), pending: true }, { rank: 2, account: WL('a'), multiplier: 1.1, predictionId: '0x1', payout: wei(27.5), stake: wei(25), pending: false }, { rank: 3, account: WL('d'), multiplier: 1.05, payout: wei(26.25), stake: wei(25), pending: true }];
  const x = compactCompetition(c, st, 0, out);
  assert.equal(x.entries, 1); assert.equal(x.pending, 1, 'the left-out wallet counted in neither');
  assert.deepEqual(x.standings.map((s) => [s.r, s.a, s.pe || 0]), [[1, WL('e'), 1], [2, WL('a'), 0]]);
  assert.deepEqual(x.markets, { games: 0, groups: 0, questions: 0, eligible: 0 }, 'every market: none named');
  // the app's two views: the first 25 of all (pending first here) and the first 25 settled, both kept
  const many = Array.from({ length: 60 }, (_, i) => ({ rank: i + 1, account: WL(i % 9 + 1), payout: wei(1), stake: wei(1), pending: i < 30 }));
  const y = compactCompetition(c, many, null, out);
  assert.equal(y.entries, 30); assert.equal(y.pending, 30);
  assert.equal(y.standings.length, 2 * COMP_STANDINGS);
  assert.deepEqual([y.standings[COMP_STANDINGS - 1].r, y.standings[COMP_STANDINGS].r, y.standings.at(-1).r], [25, 31, 55]);
});

test('publicCash: a transfer with a left-out wallet loses its address; compactMatch: a match\'s name, start, league and volume windows', () => {
  // a transfer with a left-out wallet is published without its address; the others as read
  assert.deepEqual(publicCash([[2, 10, WL('d'), '0xa'], [1, -5, WL('c'), '0xb'], [0, 3, null, null]], out), [[2, 10, null, '0xa'], [1, -5, WL('c'), '0xb'], [0, 3, null, null]]);
  const x = compactMatch({ externalEventId: '909431', name: 'Colts vs. Commanders', startTime: '2026-10-04T13:30:00.000Z', teams: [{ league: 'nfl' }, { league: 'nfl' }], d1: 4810386.74, d7: '5000000' });
  assert.deepEqual(x, { n: 'Colts vs. Commanders', t: Date.UTC(2026, 9, 4, 13, 30), lg: 'nfl', v: { d1: 4810386.74, d7: 5000000 } });
});

test('hotRows: the app\'s list in its order: a match, a group\'s questions added up, a question; the groups it hides left out', () => {
  const nodes = [
    { __typename: 'ConditionGroupCluster', preview: { name: 'Philadelphia at New York', externalEventId: 'KXNBAGAME-26OCT20PHINYK', startTime: '2026-10-20T23:30:00.000Z', category: { name: 'Sports' }, anchorGroup: { groupId: 99001 }, teams: [{ league: null }, { league: 'nba' }], vol: 25778210.4 } },
    { __typename: 'ConditionGroup', groupId: 20516, name: 'Fed Decision in October?', externalEventId: '27824', category: { name: 'Economy & Finance' }, conditions: { nodes: [{ vol: 900000, estimatedPrice: 0.87 }, { vol: 95450.004, estimatedPrice: '0.14' }] } },
    { __typename: 'Condition', conditionId: '0x9ed2', question: 'Kim Jong Un out by December 31?', vol: 228490, category: { name: 'Geopolitics' }, conditionGroup: null },
    // the app does not list these: a group whose every question is under 1 % or over 99 %, its hidden groups (925, 926)
    { __typename: 'ConditionGroup', groupId: 1, name: 'Long shots', conditions: { nodes: [{ vol: 5, estimatedPrice: 0.004 }, { vol: 5, estimatedPrice: 0.995 }] } },
    { __typename: 'ConditionGroup', groupId: 925, name: 'Hidden', conditions: { nodes: [{ vol: 5, estimatedPrice: 0.5 }] } },
    { __typename: 'Condition', conditionId: '0xh', question: 'In a hidden group', vol: 5, conditionGroup: { groupId: '926' } },
    { __typename: 'ConditionGroupCluster', preview: { name: 'Hidden match', anchorGroup: { groupId: 925 }, vol: 5 } },
    { __typename: 'ConditionGroupCluster', preview: { name: null, vol: 5 } },
  ];
  assert.deepEqual(hotRows(nodes), [
    { k: 'm', id: 'KXNBAGAME-26OCT20PHINYK', q: 'Philadelphia at New York', cat: 'Sports', ev: 'KXNBAGAME-26OCT20PHINYK', t: Date.UTC(2026, 9, 20, 23, 30), lg: 'nba', v: 25778210.4 },
    { k: 'g', id: '20516', q: 'Fed Decision in October?', cat: 'Economy & Finance', ev: '27824', v: 995450, n: 2 },
    { k: 'c', id: '0x9ed2', q: 'Kim Jong Un out by December 31?', cat: 'Geopolitics', ev: null, v: 228490 },
  ]);
  // a group without prices, or all of it settled, is listed; an empty one is not
  assert.equal(hotRows([{ __typename: 'ConditionGroup', groupId: 2, name: 'x', conditions: { nodes: [{ vol: 1, estimatedPrice: null }] } }]).length, 1);
  assert.equal(hotRows([{ __typename: 'ConditionGroup', groupId: 3, name: 'y', conditions: { nodes: [{ vol: 1, estimatedPrice: 1, settled: true }] } }]).length, 1);
  assert.equal(hotRows([{ __typename: 'ConditionGroup', groupId: 4, name: 'z', conditions: { nodes: [] } }]).length, 0);
});

test('hotFilter: the app\'s list as it opens, sorted by one window of its menu', () => {
  assert.deepEqual(hotFilter(['crypto', 'sports'], 'd1'), { categorySlugs: ['crypto', 'sports'], resolutionStatus: 'UNRESOLVED', excludeTags: ['15 Minute Up/Down'], estimatedPrice: { gte: 0.01, lte: 0.99 }, similarMarketVolumeWindow: 'TWENTY_FOUR_HOURS_FILTERED', clustered: true });
  assert.deepEqual(Object.keys(HOT_WINDOWS), ['h1', 'h4', 'd1', 'd7']);
  assert.equal(HOT_WINDOWS.h1.order, 'SIMILAR_MARKET_VOLUME_1H_FILTERED'); assert.equal(HOT_WINDOWS.d7.cluster, 'SEVEN_DAYS');
});

test('readHot: a list that fails is left out and the others kept; none read is an error', async () => {
  const P = MD.predict, gql0 = P.gql; const asked = [];
  const node = { __typename: 'Condition', conditionId: '0xc', question: 'Q', vol: 5, category: { name: 'Sports' }, conditionGroup: null };
  try {
    P.gql = async (q, v) => {
      if (/categories/.test(q)) return { categories: { nodes: [{ slug: 'sports' }, { slug: 'prices-crypto' }] } };
      const win = Object.keys(HOT_WINDOWS).find((w) => q.includes(HOT_WINDOWS[w].order)); asked.push(win);
      assert.deepEqual(v.f.categorySlugs, ['sports']);
      if (win === 'h4') throw new Error('Query timeout: raw.$queryRaw exceeded 8000ms');
      return { questions: { edges: [{ node }] } };
    };
    const hot = await readHot();
    assert.deepEqual(asked, ['h1', 'h4', 'd1', 'd7']);
    assert.deepEqual(Object.keys(hot).filter((k) => k !== 'at'), ['h1', 'd1', 'd7']); assert.equal(hot.d1[0].id, '0xc');
    P.gql = async (q) => { if (/categories/.test(q)) return { categories: { nodes: [{ slug: 'sports' }] } }; throw new Error('down'); };
    await assert.rejects(readHot(), /h1: down; h4: down; d1: down; d7: down/);
  } finally { P.gql = gql0; }
});

test('stakeByGroup / hotStakes: Meridian stake per group and match, a prediction once however many of its legs are in it', () => {
  const qOf = new Map([['0xq1', { g: '20516', ev: 'E1' }], ['0xq2', { g: '20516', ev: 'E1' }], ['0xq3', { g: '7', ev: 'E2' }], ['0xq4', {}]]);
  const norms = [
    { stake: 10, picks: [{ id: '0xq1' }, { id: '0xq2' }] },   // two legs in one group and match: once
    { stake: 5, picks: [{ id: '0xq1' }, { id: '0xq3' }] },    // one leg in each of two groups
    { stake: 7, picks: [{ id: '0xq4' }, { id: '0xother' }] },  // no group known
  ];
  const by = stakeByGroup(norms, qOf);
  assert.deepEqual(Object.assign({}, by.g), { 20516: 15, 7: 5 }); assert.deepEqual(Object.assign({}, by.ev), { E1: 15, E2: 5 });
  const hot = { at: 1, d1: [{ k: 'g', id: '20516' }, { k: 'm', id: 'E2', ev: 'E2' }, { k: 'c', id: '0xq4' }, { k: 'g', id: '99' }], h1: [] };
  hotStakes(hot, (id) => (id === '0xq4' ? 7.004 : 0), by);
  assert.deepEqual(hot.d1.map((r) => r.mw), [15, 5, 7, undefined]); assert.equal(hot.stakes, true);
});

test('legacyCycle: the monthly leaderboard\'s four cycles from 1 July 16:00 UTC', () => {
  assert.deepEqual([0, 1, 2, 3].map((i) => { const c = legacyCycle(i); return [new Date(c.start).toISOString().slice(0, 16), new Date(c.end).toISOString().slice(0, 16)]; }),
    [['2026-07-01T16:00', '2026-07-22T16:00'], ['2026-07-22T16:00', '2026-08-12T16:00'], ['2026-08-12T16:00', '2026-09-03T16:00'], ['2026-09-03T16:00', '2026-09-30T16:00']]);
});

test('legacyStandings: a settled win of 2+ legs and 25+ placed and settled in the cycle, held to its settlement; each wallet\'s best', () => {
  const cy = legacyCycle(3), t0 = cy.start + 86400000, H = 3600000;
  const win = (id, who, o) => Object.assign({ id, predictor: who, t: t0, settledAt: t0 + 5 * H, settled: true, result: 'PREDICTOR_WINS', legs: 3, stake: 25, cp: 100, tokP: '0xt' + id }, o);
  const norms = [
    win('a1', WL('a')), win('a2', WL('a'), { cp: 200 }),                     // a: its best, 9x
    win('b1', WL('b'), { stake: 50, cp: 100 }),                               // b: 3x
    win('c1', WL('c'), { legs: 1, cp: 900 }),                                 // one leg
    win('c2', WL('c'), { stake: 24.99, cp: 900 }),                            // under 25
    win('c3', WL('c'), { t: cy.start - H, cp: 900 }),                         // placed before the cycle
    win('c4', WL('c'), { settledAt: cy.end + H, cp: 900 }),                   // settled after it
    win('c5', WL('c'), { viaToken: true, cp: 900 }),                          // paid by a claim on its token: the API still has it pending
    win('c6', WL('c'), { result: 'COUNTERPARTY_WINS', cp: 900 }),
    win('c7', WL('c'), { cp: 900 }),                                          // its token sold before the settlement
    win('0x06cd38afaf33dd44a568f94c470c34d489c14501632f9ad7689bf653a3e9ef67', WL('c'), { cp: 900 }),   // on the blocklist
    win('e1', WL('e'), { cp: 50 }),                                           // e: sold after the settlement, still counts
    win('d1', WL('d'), { cp: 500 }),                                          // a left-out wallet: ranked, then dropped
  ];
  const trades = [{ t: t0 + H, seller: WL('c'), token: '0xtc7' }, { t: t0 + 6 * H, seller: WL('e'), token: '0xte1' }];
  const st = legacyStandings(norms, trades, cy, out);
  assert.deepEqual(st.map((x) => [x.r, x.a, x.id, Math.round(x.m * 100) / 100, x.l]), [[2, WL('a'), 'a2', 9, 3], [3, WL('b'), 'b1', 3, 3], [4, WL('e'), 'e1', 3, 3]]);
  assert.equal(st[0].p, 225); assert.equal(st[0].s, 25);
});

test('legacyCompetitions: the four cycles as competitions, USD prizes and the token bonus of each', () => {
  const cs = legacyCompetitions([], [], out);
  assert.deepEqual(cs.map((c) => [c.slug, c.title, c.weeks, c.bonus.unit, c.bonus.payouts[0]]), [
    ['legacy-cycle-0', 'Predict Leaderboard · Jul 1 – Jul 22', 3, '$cashcat', 25000], ['legacy-cycle-1', 'Predict Leaderboard · Jul 22 – Aug 12', 3, 'PONS', 75000],
    ['legacy-cycle-2', 'Predict Leaderboard · Aug 12 – Sep 3', 3, '$cashcat', 12500], ['legacy-cycle-3', 'Monthly Competition', 4, 'HOOD', 25]]);
  assert.deepEqual(cs[3].payouts, LEGACY_PAYOUTS); assert.equal(LEGACY_PAYOUTS.reduce((x, y) => x + y, 0), 5000);
  assert.equal(cs[3].unit, 'USD'); assert.equal(cs[3].legacy, 3); assert.equal(cs[3].minStake, 25); assert.equal(cs[3].entries, 0); assert.equal(cs[3].markets, null);
});

test('cashPlan: wallets never read first, then active since their last read, then a week unread, each the most recently active first', () => {
  const now = Date.UTC(2026, 9, 21), H = 3600000;
  const active = { [WL(1)]: now - 5 * H, [WL(2)]: now - H, [WL(3)]: now - 2 * H, [WL(4)]: now - 30 * 24 * H, [WL(5)]: now - 3 * H };
  const cache = { [WL(3)]: { at: now - 10 * H }, [WL(4)]: { at: now - CASH_STALE_MS - H }, [WL(5)]: { at: now - H } };
  assert.deepEqual(cashPlan(active, cache, now, 10), [WL(2), WL(1), WL(3), WL(4)]);   // WL(5): read since its last activity
  assert.deepEqual(cashPlan(active, cache, now, 1), [WL(2)]);
  // a wallet's transfers: in +, out − with the other address, newest first; its balance oldest first
  const me = WL('e');
  const xf = cashTransfers([{ from: WL('F'), to: me, timestamp: '2026-10-20T14:15:00.000Z', transactionHash: '0xa', value: wei(84.5) }, { from: me, to: WL('f'), timestamp: '2026-10-20T14:41:59.000Z', transactionHash: '0xb', value: wei(1256.34) }, { from: WL('f'), to: me, timestamp: '2026-10-19T00:00:00.000Z', value: '0' }], me);
  assert.deepEqual(xf, [[Date.UTC(2026, 9, 20, 14, 41, 59), -1256.34, WL('f'), '0xb'], [Date.UTC(2026, 9, 20, 14, 15), 84.5, WL('f'), '0xa']]);
  assert.deepEqual(cashBalances([{ timestamp: '2026-10-20T22:25:48.141Z', amount: wei(0.66) }, { timestamp: '2026-10-19T22:25:48.141Z', amount: wei(0.36) }]), [[Date.UTC(2026, 9, 19, 22, 25, 48, 141), 0.36], [Date.UTC(2026, 9, 20, 22, 25, 48, 141), 0.66]]);
  // the history runs back at 0 as far as it is paged: kept from `from` on, from the day before the first balance not 0
  const day = (d) => ({ timestamp: new Date(Date.UTC(2026, 9, d, 22)).toISOString(), amount: d >= 10 ? wei(d) : '0' });
  assert.deepEqual(cashBalances([12, 11, 10, 9, 8, 3].map(day), Date.UTC(2026, 9, 5)).map((x) => x[1]), [0, 10, 11, 12]);
  assert.deepEqual(cashBalances([2, 1].map(day)), []);
  // two days before its first activity or transfer, never before the exchange's start
  assert.equal(cashFrom(Date.UTC(2026, 9, 10), [[Date.UTC(2026, 9, 12), 5]]), Date.UTC(2026, 9, 8));
  assert.equal(cashFrom(Date.UTC(2026, 9, 10), [[Date.UTC(2026, 9, 3), 5]]), Date.UTC(2026, 9, 1));
  assert.equal(cashFrom(null, []), MD.predict.EXCHANGE_START_SEC * 1000);
});

test('a row read only in part: the drift measured before stands in, and only what nothing stands in for is built again', () => {
  const T = Date.UTC(2026, 9, 24, 20);
  const prevs = [
    { builtAt: T - 3600000, rows: [{ sid: 'a', copy: { drift1: 1.5, drift5: 2.5, driftN: 120 } }, { sid: 'b', copy: { drift1: null, drift5: null, driftN: 0 } }] },
    { builtAt: T - 1800000, rows: [{ sid: 'a', copy: { drift1: 1.1, drift5: 2.1, driftN: 130 } }, { sid: 'd', copy: { drift1: 1, drift5: 1, driftN: 24, offUsd: 2500 } }, { sid: 'c', carried: true, builtAt: T - 86400000, copy: { drift1: 3, drift5: 4, driftN: 50 } }] },
    null,
  ];
  const m = prevDrift(prevs);
  assert.deepEqual(m.get('a'), { drift1: 1.1, drift5: 2.1, n: 130, at: T - 1800000 }, 'the newest measurement');
  assert.equal(m.get('d').offUsd, 2500, 'what it gained off the market goes with it: a cap of its label rests on that');
  assert.equal(m.has('b'), false, 'nothing measured: nothing to stand in');
  assert.equal(m.get('c').at, T - 86400000, 'a carried row: when it was built');
  assert.equal(needsRebuild({ soft: ['volume'] }), true);
  assert.equal(needsRebuild({ soft: ['fills'], driftAt: T }), false, 'the earlier drift stands in');
  assert.equal(needsRebuild({ soft: ['candles'] }), true, 'nothing stands in');
  assert.equal(needsRebuild({}), false); assert.equal(needsRebuild(null), false);
});

test('the perps build goes stalest first, and never replaces the published list with an empty or cut-short one', () => {
  const prev = { builtAt: NOW - H, accounts: 4, rows: [row('a'), row('b'), row('c', { carried: true, builtAt: NOW - 30 * H })] };
  // d has no row (first), c's row is a day old (next), a and b were built last run (last, in list order)
  assert.deepEqual(stalestFirst(subs('a', 'b', 'c', 'd'), [prev]).map((s) => s.id), ['d', 'c', 'a', 'b']);
  assert.deepEqual(stalestFirst(subs('a', 'b'), []).map((s) => s.id), ['a', 'b'], 'nothing earlier: the list\'s order');
  assert.equal(publishProblem({ rows: [row('a')], accounts: 4 }, [prev], NOW), null);
  assert.equal(publishProblem({ rows: [], accounts: 4 }, [prev], NOW), 'no rows');
  const many = { builtAt: NOW - H, accounts: 378, rows: [] };
  assert.match(publishProblem({ rows: [row('a')], accounts: 350 }, [many], NOW), /350 accounts against 378 .*more than 5% fewer/);
  assert.equal(publishProblem({ rows: [row('a')], accounts: 360 }, [many], NOW), null, 'under 5% fewer');
  assert.equal(publishProblem({ rows: [row('a')], accounts: 350 }, [Object.assign({}, many, { builtAt: NOW - 7 * H })], NOW), null, 'after 6 hours of refusals the smaller list is taken');
});

test('trades: every one the API counts, once each, without a left-out wallet\'s; a short read throws', () => {
  const t = (id, seller, buyer) => ({ id, seller, buyer });
  const out = new Set([WL('x')]);
  assert.deepEqual(completeTrades([t('1', WL(1), WL(2)), t('2', WL(2), WL(3)), t('2', WL(2), WL(3))], 2, out).map((x) => x.id), ['1', '2'], 'a trade read twice (pages shifting) counts once');
  assert.throws(() => completeTrades([t('1', WL(1), WL(2))], 3, out), /read 1 of the 3 the API counts/);
  assert.deepEqual(completeTrades([t('1', WL(1), WL(2)), t('2', WL('x'), WL(2)), t('3', WL(1), WL('X'))], 3, out).map((x) => x.id), ['1'], 'either side, any case');
  assert.equal(completeTrades([t('1', WL(1), WL(2))], null, out).length, 1, 'no count given: what was read');
});

test('a competition whose standings could not be read keeps the last ones read, dated; with none, says so (never 0 entries)', () => {
  const fresh = { slug: 'oct', title: 'October', entries: 0, standings: [], markets: { games: 3, groups: 0, questions: 0, eligible: null } };
  const prev = { slug: 'oct', entries: 41, standings: [{ r: 1, a: WL(1) }], markets: { eligible: 120 } };
  const c = carryStandings(fresh, prev, 1792790000000);
  assert.equal(c.entries, 41); assert.equal(c.standings.length, 1); assert.equal(c.asOf, 1792790000000); assert.equal(c.markets.eligible, 120); assert.equal(c.markets.games, 3);
  assert.equal(carryStandings(fresh, Object.assign({}, prev, { asOf: 1792700000000 }), 1792790000000).asOf, 1792700000000, 'carried again: its first read\'s time');
  const none = carryStandings(fresh, null, null);
  assert.equal(none.entries, null); assert.equal(none.standingsUnread, true); assert.deepEqual(none.standings, []);
  // a second failed read: still unread, never "as read" with nobody in them
  const again = carryStandings(fresh, none, 1792790000000); assert.equal(again.standingsUnread, true); assert.equal(again.asOf, undefined);
  // a wallet left out since the last read is dropped from what is carried
  const left = carryStandings(fresh, { entries: 41, standings: [{ r: 1, a: WL(1) }, { r: 2, a: WL(2) }], markets: {} }, 1, (a) => a === WL(1));
  assert.deepEqual(left.standings.map((x) => x.a), [WL(2)]); assert.equal(left.entries, 40);
  // the pending count is carried too, and a left-out wallet's pending standing leaves it, not the entries
  const pend = carryStandings(fresh, { entries: 5, pending: 2, standings: [{ r: 1, a: WL(1), pe: 1 }, { r: 2, a: WL(2) }], markets: {} }, 1, (a) => a === WL(1));
  assert.equal(pend.entries, 5); assert.equal(pend.pending, 1);
  assert.equal(none.pending, null);
});

test('cash read since the last build merges into what was kept: transfers once each, the latest days replaced', () => {
  const D = 86400000, T = Date.UTC(2026, 9, 20);
  const kept = [[T, -50, WL(2), '0xb'], [T - 3 * D, 100, WL(1), '0xa']];
  assert.deepEqual(mergeTransfers([[T + D, 20, WL(3), '0xc'], [T, -50, WL(2), '0xb']], kept), [[T + D, 20, WL(3), '0xc'], [T, -50, WL(2), '0xb'], [T - 3 * D, 100, WL(1), '0xa']]);
  assert.deepEqual(mergeBalances([[T, 60], [T + D, 0]], [[T - 2 * D, 100], [T - D, 100], [T, 50]]), [[T - 2 * D, 100], [T - D, 100], [T, 60], [T + D, 0]]);
  // buckets that end at each read's own moment (a minute apart): replaced, not piled up; old piles thinned to one a day
  const m = 60000, kept2 = [[T - 2 * D, 100], [T - 2 * D + m, 101], [T - D, 90], [T - D + m, 91], [T, 80], [T + m, 81]];
  assert.deepEqual(mergeBalances([[T - D + 2 * m, 92], [T + 2 * m, 82]], kept2), [[T - 2 * D + m, 101], [T - D + 2 * m, 92], [T + 2 * m, 82]]);
  // a read of the latest days only keeps its zeros (the wallet emptied): no trimming as for a whole history
  const day = (d, v) => ({ timestamp: new Date(T + d * D).toISOString(), amount: wei(v) });
  assert.deepEqual(cashBalances([day(1, 0), day(0, 0)], T, false).map((x) => x[1]), [0, 0]);
  assert.deepEqual(cashBalances([day(1, 0), day(0, 0)], T), []);
});

test('payouts of the protocol\'s contract: the newest since the last build, then the older ones where it stopped, each once; a failed read keeps what is whole', async () => {
  const P = MD.predict, H = 3600000, T = Date.UTC(2026, 9, 20), out = (a) => a === WL(9);
  // the contract's transfers, newest first, one an hour: every third a stake that went in, one payout to a wallet left out
  const node = (h, to = WL(1), v = 10 + h) => ({ from: h % 3 ? P.ESCROW.toUpperCase().replace('0X', '0x') : WL(4), to: h % 3 ? to : P.ESCROW, value: wei(v), timestamp: new Date(T + h * H).toISOString(), transactionHash: '0x' + h });
  const list = (n) => Array.from({ length: n }, (_, i) => node(n - 1 - i, n - 1 - i === 4 ? WL(9) : WL(1)));
  assert.deepEqual(payoutRows([node(1, WL(2).toUpperCase().replace('0X', '0x'), 1.23456789), node(3), node(4, WL(9))], out), [[T + H, WL(2), 1.234568, '0x1']]);
  // the API's pages of 4; its cursor is the last row's own (rows added later do not move it)
  let asked = [], fail = null;
  const api = (l) => async (cur) => { asked.push(cur); if (fail && fail(cur)) throw new Error('429'); const i = cur == null ? 0 : l.findIndex((x) => x.transactionHash === cur) + 1; const nodes = l.slice(i, i + 4); return { nodes, next: i + 4 < l.length ? nodes[nodes.length - 1].transactionHash : null }; };
  const hours = (st) => st.rows.map((r) => (r[0] - T) / H), want = (a, b) => Array.from({ length: a - b + 1 }, (_, i) => a - i).filter((h) => h % 3 && h !== 4);
  // a first build with 3 pages of 24 rows: the newest 12
  const one = await readPayouts(api(list(24)), null, 3, out);
  assert.equal(one.error, null); assert.deepEqual([one.state.done, one.state.to, one.state.from, one.state.cursor], [false, T + 23 * H, T + 12 * H, '0x12']); assert.deepEqual(hours(one.state), want(23, 12));
  // the next one, 5 rows later: what is new, then on from where the first stopped, to the end of its pages
  asked = []; const two = await readPayouts(api(list(29)), JSON.parse(JSON.stringify(one.state)), 4, out);
  assert.deepEqual(asked, [null, '0x25', '0x12', '0x8']); assert.deepEqual(hours(two.state), want(28, 4)); assert.deepEqual([two.state.to, two.state.from, two.state.done], [T + 28 * H, T + 4 * H, false]);
  // a page that fails while it goes on: what was read stays, said; the build after it finishes the list, each payout once
  fail = (cur) => cur === '0x25'; const cut = await readPayouts(api(list(29)), one.state, 4, out);
  assert.equal(cut.error.message, '429'); assert.deepEqual(cut.state, one.state, 'the new ones that do not reach the kept ones yet are read again');
  fail = (cur) => cur === '0x8'; const part = await readPayouts(api(list(29)), one.state, 9, out); assert.equal(part.error.message, '429'); assert.deepEqual(hours(part.state), want(28, 8)); assert.equal(part.state.cursor, '0x8');
  fail = null; asked = []; const all = await readPayouts(api(list(29)), part.state, 9, out); assert.deepEqual(hours(all.state), want(28, 0)); assert.equal(all.state.done, true); assert.equal(all.error, null);
  asked = []; const again = await readPayouts(api(list(30)), all.state, 9, out); assert.deepEqual(asked, [null]); assert.deepEqual(hours(again.state), want(29, 0)); assert.equal(again.state.done, true);
  // a build that failed on its second page kept little: the next one's new pages reach further back and take its place, each payout once
  fail = (cur) => cur === '0x20'; const early = await readPayouts(api(list(24)), null, 9, out); assert.deepEqual(hours(early.state), want(23, 20));
  fail = null; assert.deepEqual(hours((await readPayouts(api(list(26)), early.state, 9, out)).state), want(25, 0));
  // more new ones than a build reads: the list starts anew rather than with a hole in it; nothing read at all: no state
  const anew = await readPayouts(api(list(60)), all.state, 2, out); assert.deepEqual([anew.state.from, anew.state.done], [T + 52 * H, false]); assert.deepEqual(hours(anew.state), want(59, 52));
  fail = () => true; assert.deepEqual((await readPayouts(api(list(9)), null, 2, out)).state, null); assert.deepEqual((await readPayouts(api(list(9)), { v: 0, rows: [] }, 2, out)).state, null);
  // the page as the API answers it: the contract's own transfers, never counted
  const gql = P.gql, seen = []; P.gql = async (q, v) => { seen.push([q, v]); return { collateralTransfers: { pageInfo: { hasNextPage: seen.length < 2, endCursor: 'c1' }, nodes: [node(1)] } }; };
  try { assert.equal((await payoutPage(null)).next, 'c1'); assert.deepEqual(await payoutPage('c1'), { nodes: [node(1)], next: null }); } finally { P.gql = gql; }
  assert.deepEqual(seen.map((x) => [x[1].a, x[1].after, /totalCount/.test(x[0])]), [[P.ESCROW, null, false], [P.ESCROW, 'c1', false]]);
  // before the launch there is nothing to pay
  fail = null; const late = P.LAUNCH_SEC; P.LAUNCH_SEC = (T + 20 * H) / 1000; try { assert.equal((await readPayouts(api(list(24)), null, 9, out)).state.from, T + 16 * H); } finally { P.LAUNCH_SEC = late; }
});

test('prices at bet by condition id: a combo the API lists in another order keeps each price on its leg', () => {
  const n = (ids) => ({ picks: ids.map((id) => ({ id })) });
  const now = Date.UTC(2026, 9, 24);
  const entry = { p: [0.435, 0.71, 0.575, 0.335], ids: ['0xnz', '0xws', '0xsk', '0xal'], at: now - 1000, w: 1 };
  // the API's order today: Ann Li first
  assert.deepEqual(cachedPrices(n(['0xal', '0xnz', '0xsk', '0xws']), entry), [0.335, 0.435, 0.575, 0.71]);
  assert.equal(needsPrice(n(['0xal', '0xnz', '0xsk', '0xws']), entry), false, 'kept by id: nothing to look up');
  assert.equal(needsPrice(n(['0xal', '0xnz', '0xsk', '0xother']), entry), true, 'a leg it does not cover');
  // an entry from before the ids were kept (before 25 October 2026) stands, a combo's too: its prices cannot be read
  // again, as no source keeps that time minute by minute (they were asked for again while Polymarket still did)
  assert.equal(needsPrice(n(['0xa']), { p: [0.5], at: 1 }), false);
  assert.deepEqual(cachedPrices(n(['0xa']), { p: [0.5], at: 1 }), [0.5]);
  assert.equal(needsPrice(n(['0xa', '0xb']), { p: [0.5, 0.4], at: 1, w: 1 }), false);
  assert.equal(needsPrice(n(['0xa', '0xb']), { p: [0.5, null], at: 1, w: 1 }), false, 'nor what it lacks');
  // its prices are mapped through the API's leg order as read (they were stored in it), never by
  // position onto the legs P.norm sorted: the API listed this combo NZ, WS, SK, AL; the legs are sorted AL, NZ, SK, WS
  const old = { p: [0.435, 0.71, 0.575, 0.335], at: 1, w: 1 };
  assert.deepEqual(cachedPrices(n(['0xal', '0xnz', '0xsk', '0xws']), old, ['0xnz', '0xws', '0xsk', '0xal']), [0.335, 0.435, 0.575, 0.71]);
  assert.equal(cachedPrices(n(['0xal', '0xnz', '0xsk', '0xws']), old), null, 'without the order a combo kept by position has no prices (rather than wrong ones)');
  assert.deepEqual(cachedPrices(n(['0xa', '0xb']), { p: [0.5, 0.4], at: 1 }, ['0xb', '0xa']), [0.4, 0.5]);
  // legs without a price are asked for in the next build, whether the request failed or their source was not asked (the
  // questions mirrored from Kalshi were kept as null while only Polymarket was); never again once the source has answered
  // that there is none (x)
  assert.equal(needsPrice(n(['0xa']), { p: [null], ids: ['0xa'], at: now - 1000, w: 1 }), true);
  assert.equal(needsPrice(n(['0xa', '0xb']), { p: [0.5, null], ids: ['0xa', '0xb'], at: now - 1000, w: 1 }), true);
  assert.equal(needsPrice(n(['0xa']), { p: [null], ids: ['0xa'], at: 1, w: 1, x: 1 }), false);
  assert.equal(needsPrice(n(['0xa']), undefined), true);
});

test('incremental Predict reads: kept settled predictions under those read now; everything once a day from 03:00 UTC', () => {
  const node = (id, createdAt, settled, v) => ({ predictionId: id, createdAt: 1792000000 + createdAt, settled, v });   // seconds, as the API gives them
  const kept = { a: node('a', 100, true, 'old'), b: node('b', 200, true, 'old') };
  const fresh = [node('b', 200, true, 'new'), node('c', 300, false, 'new'), node('d', 50, true, 'new')];
  const merged = mergeRaw(kept, fresh);
  assert.deepEqual(merged.map((x) => x.predictionId + ':' + x.v), ['c:new', 'b:new', 'a:old', 'd:new'], 'newest first, read ones win, each once');
  assert.deepEqual(Object.keys(settledRaw(merged)).sort(), ['a', 'b', 'd'], 'only settled ones are kept for the next build');
  // an indexer resyncing shows a settled prediction as open for a while: that copy does not replace the settled one kept
  const resync = mergeRaw(kept, [node('a', 100, false, 'stale')]);
  assert.equal(resync.find((x) => x.predictionId === 'a').v, 'old'); assert.ok(settledRaw(resync).a, 'still kept for the next build');
  // the later read last: a prediction open at the first read and settled at the second is taken as settled
  assert.equal(mergeRaw({}, [node('e', 400, false, 'open read'), node('e', 400, true, 'since read')])[0].v, 'since read');
  const day = (h, d = 24) => Date.UTC(2026, 9, d, h, 9);
  const cache = { at: day(1), full: day(4, 23) };   // the last full read was yesterday
  assert.equal(fullRead(cache, day(2), false), false, 'before 03:00 UTC: not yet');
  assert.equal(fullRead(cache, day(3), false), true, 'the first build from 03:00 UTC reads everything');
  assert.equal(fullRead(Object.assign({}, cache, { full: day(3) }), day(3, 24) + 30 * 60000, false), false, 'once that day');
  assert.equal(fullRead(null, day(12), false), true, 'no cache');
  assert.equal(fullRead(cache, day(1), true), true, '--full');
});
