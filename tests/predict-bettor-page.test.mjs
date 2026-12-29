// A bettor's page (js/pages/predict.js loadBettor, headline, renderBettor): the same wallet says the same from its
// snapshot file, live from the exchange, and where only its newest predictions are loaded. What it can claim, its cash and
// its charts say so where a read failed or there is a single day, and a file that could not be read is an error.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { near } from './_load.mjs';
import { P, U, MD, raw, pred, json, open, drawn, settle, seconds, wallet, WON, LOST, ME, OTHER, MAKER, NOW, DAY } from './_predict.mjs';

// one bettor: a win (claimed), a loss, a win nobody has claimed yet, and an open bet
const T = NOW - 10 * DAY, OF = [['a', { t: T, stake: 100, cp: 150, verdict: WON }], ['b', { t: T + DAY, stake: 40, cp: 60, verdict: LOST }], ['c', { t: T + 2 * DAY, stake: 30, cp: 30, verdict: WON, claimed: false }], ['d', { t: T + 5 * DAY, stake: 20, cp: 20 }]];
const PNL = 150 - 40 + 30, STAKED = 100 + 40 + 30;
const of = (list = OF) => list.map(([id, o]) => pred(id, o)).reverse();   // (newest first, as a file has them)
const file = (o = {}, list = of()) => Object.assign({ address: ME, builtAt: NOW - 3600000, total: list.length, truncated: false, newest: list.length, predictions: json(list.map((n) => P.slim(n, { stx: true, vt: true }))), claim: [{ pc: 'pc-c', side: 'P', bal: 60 }] }, o);
let files = {}, snap = null;
P.snapshotFile = async (rel) => { const f = files[rel]; if (f instanceof Error) throw f; return f === undefined ? null : json(f); };
P.loadSnapshot = async () => { if (!snap) throw new Error('no snapshot'); return snap; };
let balance = async () => { throw new Error('Robinhood Chain RPC HTTP 503'); }; P.wallets.balanceOf = (a) => balance(a);
const page = async (o, fn, addr = ME) => { files = o && o.predictions ? { ['bettors/' + addr + '.json']: o } : o || {}; const p = await open('/predict/bettor', { address: addr }); try { return await fn(p); } finally { p.close(); snap = null; P.live = async () => false; } };
const ctx = () => ({ signal: new AbortController().signal });

/** The exchange's answers for the same wallet: its account by day, its predictions, its open positions, what it can claim */
const live = ({ list = OF, truncated = false, claimable, history } = {}) => {
  const rows = list.map(([id, o]) => raw(id, o)).reverse(), day = (t) => Math.floor(t / DAY) * DAY; P.live = async () => true;
  const days = history || [[T, 100, 150, 1, 0, 1], [T + DAY, 40, -40, 0, 1, 1], [T + 2 * DAY, 30, 30, 0, 0, 1], [T + 5 * DAY, 20, 0, 0, 0, 1]]; let cum = 0;   // [placed, volume, pnl, won, lost, total]: its record leaves one win out, so that it and the site's own count can be told apart
  P.account = async () => ({ totalVolume: 190, balance: 12.5, history: days.map(([t, volume, pnl, won, lost, total]) => ({ t: day(t), pnl, cumPnl: (cum += pnl), volume, total, won, lost, pending: total - won - lost, nonDecisive: 0 })) });
  P.predictionsOf = async () => Object.assign(rows, { truncated });
  P.positionsOf = async () => ({ totalCount: 1, nodes: [{ side: 'PREDICTOR', balance: '40000000000000000000', userCollateral: '20000000000000000000', totalPayout: '40000000000000000000', createdAt: new Date(T).toISOString(), prediction: { predictionId: 'd' }, pickConfig: { resolved: false, picks: rows[0].pickConfig.picks } }] });
  P.claimableOf = async () => { if (claimable === null) throw new Error('claims'); return claimable || [{ side: 'PREDICTOR', balance: '60000000000000000000', pickConfig: { pickConfigId: 'pc-c', result: WON } }]; };
};

test('the line that names the owner keeps its place until the lookup answers, and nothing stays where there is none', async () => {
  const was = P.wallets.ownerOf, line = (a) => 'Predict wallet of ' + U.shortAddr(a, 4);
  try {
    for (const owner of [OTHER, null, 'fails']) {
      const asked = []; P.wallets.ownerOf = () => new Promise((yes, no) => asked.push(() => (owner === 'fails' ? no(new Error('RPC')) : yes(owner))));
      await page(file(), async (p) => {
        assert.equal(p.root.querySelector('.soon').textContent, line(ME), 'as long as the line to come'); assert.ok(p.root.querySelector('.stats .stat'), 'the page stands meanwhile');
        for (const answer of asked) answer(); await settle();
        if (owner === 'fails') assert.equal(p.root.querySelector('.soon').textContent, line(ME), 'closing the place would move the page after all'); else assert.equal(p.root.querySelector('.soon'), null);
        assert.deepEqual(p.root.querySelectorAll('.row.wrap a.addr').filter((a) => /^Owner /.test(a.title || a.getAttribute('title') || '') && !a.parentNode.classList.contains('soon')).map((a) => a.parentNode.textContent), owner === OTHER ? [line(OTHER)] : [], 'what is shown');
      });
    }
    // the visitor has left before the answer: nothing is written any more
    let answer; P.wallets.ownerOf = () => new Promise((yes) => { answer = () => yes(OTHER); }); const left = await page(file(), async (p) => p.root); answer(); await settle(); assert.equal(left.querySelector('.soon').textContent, line(ME));
  } finally { P.wallets.ownerOf = was; }
});

test('the figures at the top, from the wallet\'s snapshot file: every verdict in the PnL, the record as Meridian\'s app counts it', async () => {
  const app = P.appRecord(of());
  await page(file(), (p) => {
    const pnl = p.tile('Net PnL'); assert.equal(pnl.v, U.fmtUsd(PNL, { sign: true, dp: 0 })); assert.equal(pnl.cls, 'pos'); assert.match(pnl.sub, /decided, claimed or not/);
    assert.equal(p.tile('Volume').v, '$190'); const rec = p.tile('Record'); assert.equal(rec.v, `${app.won}W / ${app.lost}L`); assert.match(rec.title, /once its verdict is in, claimed or not, unless its tokens were sold before/); assert.match(rec.title, /sold or not: 2W \/ 1L/, 'its verdicts in the tooltip'); assert.match(rec.sub, /1 position open · 1 won, not yet claimed/);
    assert.equal(p.tile('Win rate').v, U.fmtPct(app.winRate, { dp: 2 })); assert.equal(p.tile('Win rate').sub, 'of decided predictions, as Meridian\'s app counts them'); assert.equal(p.tile('ROI').v, U.fmtPct((PNL / STAKED) * 100, { sign: true, dp: 0 })); assert.equal(p.tile('Open').v, '1'); assert.equal(p.tile('Open stake').v, '$20.00');
    const cl = p.tile('Unclaimed winnings'); assert.equal(cl.v, '$60.00'); assert.equal(cl.cls, 'pos'); assert.match(cl.sub, /^1 position to claim/);
    const line = drawn.find((d) => d.o.label === 'PnL').o.points, bars = drawn.find((d) => d.o.label === 'Stakes').o.points; near(assert, line[line.length - 1].y, PNL, 1e-6, 'the chart ends at the tile'); near(assert, bars.reduce((s, x) => s + x.y, 0), 190, 1e-6, 'the bars add up to the volume');
    assert.equal(p.table('Locked odds').rows.length, 1);
  });
});

test('live, the exchange\'s own account gives the same figures, with the cash and the positions it counts', async () => {
  live();
  await page({}, (p) => {
    assert.equal(p.tile('Net PnL').v, U.fmtUsd(PNL, { sign: true, dp: 0 })); assert.match(p.tile('Net PnL').sub, /exchange stats/); assert.equal(p.tile('Volume').v, '$190'); assert.equal(p.tile('Record').v, '1W / 1L'); assert.match(p.tile('Record').title, /2W \/ 1L/);
    assert.equal(p.tile('ROI').v, U.fmtPct((PNL / STAKED) * 100, { sign: true, dp: 0 })); const c = p.tile('Collateral'); assert.match(c.v, /^\$12\.50$|^\$13$/); assert.equal(c.sub, '$60.00 claimable'); assert.equal(p.tile('Open stake'), null); assert.equal(p.tile('Open').v, '1'); assert.equal(p.tile('Unclaimed winnings').v, '$60.00');
  });
  // a bet with both sides of its own moves no money: the exchange counts it, the page does not
  const self = ['s', { t: T + 5 * DAY + 3600000, stake: 7, cp: 5, counterparty: ME }]; live({ list: OF.concat([self]), history: [[T, 100, 150, 1, 0, 1], [T + DAY, 40, -40, 0, 1, 1], [T + 2 * DAY, 30, 30, 0, 0, 1], [T + 5 * DAY, 32, 0, 0, 0, 2]] });
  const acct = P.account; P.account = async (...a) => Object.assign(await acct(...a), { totalVolume: 202 });
  const x = await P.walletHeadline(ME, ctx()); assert.equal(x.m.totalVolume, 190); assert.equal(x.m.selfN, 1); assert.equal(x.m.hist[x.m.hist.length - 1].volume, 20); assert.equal(x.mine.length, 4); near(assert, x.F.pnl, PNL);
  // one of those is pending for the exchange until its verdict, claimed or not: only then is it one of its open ones
  const [a, b, , d] = OF, own = (o) => ['s', Object.assign({ t: T + 5 * DAY + 3600000, stake: 7, cp: 5, counterparty: ME }, o)];
  try { for (const [s, open] of [[own({ verdict: WON, claimed: false }), 1], [own({}), 2]]) { live({ list: [a, b, d, s], truncated: true, history: [[T, 100, 150, 1, 0, 1], [T + DAY, 40, -40, 0, 1, 1], [T + 5 * DAY, 32, 0, 2 - open, 0, 2]] }); assert.equal((await P.walletHeadline(ME, ctx())).F.openPreds, 1); } } finally { P.live = async () => false; }
});

test('the vig of each bet stands there live as well, from the wallet\'s file; a bet placed since says when it comes', async () => {
  // in the file: a single priced at 35% where it locked 40%, one without a price, a combo on one match, a loss whose question has been worded anew since, and a record that is not of these legs
  const list = [['a', { t: T, stake: 100, cp: 150, verdict: WON }], ['b', { t: T + DAY, stake: 40, cp: 60, verdict: LOST }], ['m', { t: T + 2 * DAY, stake: 25, cp: 75, legs: [{ id: 'q2' }, { id: 'q1', yes: false }] }], ['w', { t: T + 3 * DAY, stake: 50, cp: 50, verdict: LOST }], ['x', { t: T + 4 * DAY, stake: 50, cp: 50, verdict: LOST }]];
  const kept = of(list), at = { a: [0.35], m: [0.6, 0.5], w: [0.5], x: [0.4] }; for (const n of kept) { n.picks.forEach((k) => { k.event = n.id === 'm' ? 'e1' : null; }); P.applyAtBet(n, at[n.id] || [null]); }
  const f = file({ claim: [] }, kept); const rec = (id) => f.predictions.find((p) => p.id === id); rec('w').k[0][0] = 'Worded otherwise?'; rec('x').k[0][1] = 0;
  const seen = (p) => { const t = p.table('Vig'); return t.rows.map((r, i) => { const c = t.col('Vig')[i], x = c.querySelector('[title]'); return [t.col('Vig')[i].textContent, x ? x.title : '']; }); };
  assert.deepEqual((await page(f, seen)).slice(1).map((x) => x[0]), ['0.0 pp', '+5.0 pp corr.', '—', '+5.0 pp']);
  live({ list: list.concat([['new', { t: NOW - 60000, stake: 10, cp: 10 }]]) });
  await page({ ['bettors/' + ME + '.json']: f }, async (p) => {
    const now = seen(p); assert.deepEqual(now.map((x) => x[0]), ['—', '—', '0.0 pp', '+5.0 pp corr.', '—', '+5.0 pp']); assert.match(now[0][1], /^The next snapshot brings /); for (const i of [1, 4]) assert.match(now[i][1], /not known for every leg/);
    p.table('Vig').rows[0].click(); await settle(); const said = () => Array.from(document.querySelectorAll('.modal .stat')).find((s) => s.querySelector('.k').textContent === 'Vig').textContent; assert.equal(said(), 'Vig—priced with the next snapshot'); document.querySelector('.modal-bg').remove();
    p.table('Vig').rows[3].click(); await settle(); assert.match(said(), /^Vig\+5\.0 pp/); assert.match(document.querySelector('.modal').textContent, /NOQuestion m\?.*40\.0%.*YESQuestion m\?.*50\.0%/, 'each leg at its own price'); document.querySelector('.modal-bg').remove();
  });
  // no file yet (a wallet's first bet): the same
  live({ list: [['new', { t: NOW - 60000, stake: 10, cp: 10 }]] }); await page({}, (p) => assert.match(seen(p)[0][1], /^The next snapshot brings /));
});

test('a wallet with more predictions than are loaded: its figures cover all of them, and the page says which ones its tables show', async () => {
  const row = { address: ME, n: 900, wagered: 50000, pnl: -1234, won: 300, lost: 590, appWon: 280, appLost: 580, appV: P.APP_V, open: 10, openPos: 8, openWagered: 700, unclaimedWon: 20, unclaimedPayout: 900, roi: -2.5, avgOdds: 0.4, avgLegs: 2, first: T - 60 * DAY, last: T };
  const cut = file({ truncated: true, total: 900, newest: 4, aggRow: { role: 'bettor', row }, curve: [[(T - 60 * DAY) / 1000, 0], [T / 1000, -1234]], daily: [[Math.floor(T / DAY) * DAY - DAY, 40000], [Math.floor(T / DAY) * DAY, 10000]] });
  const figures = (p) => { assert.equal(p.tile('Net PnL').v, U.fmtUsd(-1234, { sign: true, dp: 0 })); assert.equal(p.tile('Volume').v, U.fmtUsd(50000, { compact: true })); assert.equal(p.tile('Record').v, '280W / 580L'); assert.match(p.tile('Record').title, /300W \/ 590L/); assert.equal(p.tile('Open').v, '8'); assert.match(p.text(), /900 predictions · the tables show the newest 4/); };
  await page(cut, (p) => { figures(p); near(assert, drawn.find((d) => d.o.label === 'PnL').o.points.pop().y, -1234); near(assert, drawn.find((d) => d.o.label === 'Stakes').o.points.reduce((s, x) => s + x.y, 0), 50000); });
  // a file without its row: the published snapshot's row for the wallet
  snap = { remote: true, builtAt: NOW, agg: { bettors: [row], makers: [] } }; await page(Object.assign({}, cut, { aggRow: undefined }), figures);
  // a file from a builder that counted the claimed predictions only: its count at the verdict, and called that
  snap = null; await page(Object.assign({}, cut, { aggRow: { role: 'bettor', row: Object.assign({}, row, { appV: undefined }) } }), (p) => { assert.equal(p.tile('Record').v, '300W / 590L'); assert.match(p.tile('Record').title, /^Every decided prediction at its verdict, sold before it or not/); });
  // neither: the loaded ones, said to be the newest only, and no curve that would be another wallet's
  await page(Object.assign({}, cut, { aggRow: undefined, curve: undefined, daily: undefined }), (p) => { assert.equal(p.tile('Net PnL').v, U.fmtUsd(PNL, { sign: true, dp: 0 })); assert.match(p.text(), /its curve comes with the next snapshot/); assert.ok(!drawn.some((d) => d.o.label === 'PnL')); });
  // live, the exchange knows its own totals whatever is loaded
  snap = { remote: true, builtAt: NOW, agg: { bettors: [row], makers: [] } }; live({ truncated: true, history: [[T, 50000, -1234, 280, 580, 900]] }); const x = await P.walletHeadline(ME, ctx()); P.live = async () => false; snap = null; near(assert, x.F.pnl, -1234); assert.equal(x.F.won, 280); assert.equal(x.F.open, 1, 'Meridian\'s own count of its open positions'); assert.ok(x.F.fromSnap);
});

test('a maker\'s page reads from the maker\'s side', async () => {
  const list = of(), row = json(P.aggregate(list, { trades: [] }).makers.find((r) => r.address === MAKER));
  await page(file({ address: MAKER, aggRow: { role: 'maker', row }, claim: [] }, list), (p) => {
    const t = p.tile('Counterparty PnL'); assert.equal(t.v, U.fmtUsd(-PNL, { sign: true, dp: 0 }), 'four bets are no market'); assert.equal(t.cls, 'neg'); assert.equal(p.tile('Avg bettor odds').v !== '—', true); assert.equal(p.tile('Unclaimed winnings'), null);
    assert.ok(drawn.some((d) => d.o.label === 'Collateral'));
  }, MAKER);
});

test('the exchange answers but cannot give this wallet\'s history: its published file is shown, with its time and why; without a file its error is', async () => {
  const broken = () => { live(); P.account = async () => { throw new Error('Internal server error'); }; }, said = /could not give this wallet's history just now, so this shows the published snapshot/;
  broken(); await page(file(), (p) => { assert.equal(p.tile('Net PnL').v, U.fmtUsd(PNL, { sign: true, dp: 0 })); assert.equal(p.tile('Volume').v, '$190'); assert.match(p.text(), /4 predictions · snapshot 1h ago/); assert.match(p.text(), said); assert.doesNotMatch(p.text(), /not available from this domain/); });
  // a market maker with more predictions than its file: the figures over all of them, from its row
  const list = of(), row = json(P.aggregate(list, { trades: [] }).makers.find((r) => r.address === MAKER)); broken();
  await page(file({ address: MAKER, truncated: true, total: 900, newest: 4, aggRow: { role: 'maker', row: Object.assign(row, { n: 900 }) }, claim: [] }, list), (p) => { assert.equal(p.tile('Maker PnL').v, U.fmtUsd(-PNL, { sign: true, dp: 0 })); assert.match(p.text(), /900 predictions · the tables show the newest 4/); assert.match(p.text(), said); }, MAKER);
  // no file, or one that cannot be read either: the exchange's error, never "no activity"
  for (const f of [{}, { ['bettors/' + ME + '.json']: new Error('HTTP 503') }]) { broken(); await page(f, (p) => { assert.match(p.text(), /Internal server error/); assert.doesNotMatch(p.text(), /No Meridian Predict activity/); }); }
  // out of reach altogether, the page says that
  await page(file(), (p) => { assert.match(p.titles(), /not available from this domain/); assert.doesNotMatch(p.text(), /not available from this domain/, 'the figures first, the reason in the tooltip'); assert.doesNotMatch(p.text(), said); });
});

test('what a wallet can claim says so where the balances were not read, instead of passing for the amount', async () => {
  await page(file({ claim: undefined }), (p) => { const t = p.tile('Unclaimed winnings'); assert.equal(t.v, '$60.00'); assert.equal(t.cls, 'muted'); assert.match(t.sub, /^1 won prediction not marked as claimed · an estimate: the balances to claim were not read/); assert.match(t.title, /tokens it bought are not among them/); assert.match(p.tile('Record').sub, /1 won, not marked as claimed/); });
  const claimed = OF.map(([id, o]) => [id, Object.assign({}, o, { claimed: true })]);
  await page(file({ claim: undefined }, of(claimed)), (p) => { const t = p.tile('Unclaimed winnings'); assert.equal(t.v, '—', 'nothing is marked, which is not nothing to claim'); assert.match(t.sub, /^the balances to claim were not read/); });
  await page(file({ claim: [] }, of(claimed)), (p) => assert.equal(p.tile('Unclaimed winnings'), null, 'read, and nothing there'));
  await page(file({ claim: undefined }, of([OF[1], OF[3]])), (p) => assert.equal(p.tile('Unclaimed winnings'), null, 'no win, nothing bought: nothing to claim'));
  live({ claimable: null }); await page({}, (p) => { assert.equal(p.tile('Collateral').sub, 'in Predict · the balances to claim were not read'); assert.match(p.tile('Unclaimed winnings').sub, /an estimate/); });
});

test('the cash chart ends with the balance the wallet has now; where that cannot be read, it says when it ends', async () => {
  const cash = (bh) => ({ at: NOW - 3600000, bh, xf: [], xfN: 0 }), end = Date.UTC(2026, 10, 16, 23), hist = [[end - DAY, 900], [end, 505.08]], usde = () => drawn.filter((d) => d.o.label === 'USDe').map((d) => d.o.points);
  let asked = []; balance = async (a) => { asked.push(a); return 0; };
  await page(file({ cash: cash(hist) }), (p) => { const l = usde().pop(); assert.deepEqual(asked, [ME]); assert.equal(l.length, 3); assert.deepEqual(l[2], { x: U.now(), y: 0 }); assert.match(p.text(), /Cash in the walletUSDe · \$0\.00 now/); });
  balance = async () => { throw new Error('HTTP 503'); };
  await page(file({ cash: cash(hist) }), (p) => { assert.ok(usde().every((l) => l.length === 2)); assert.match(p.text(), /USDe · ends on Nov 16, 2026: the balance now could not be read/); });
  balance = async () => 42; await page(file({ cash: cash([[end, 7]]) }), (p) => { assert.deepEqual(usde().pop().map((x) => x.y), [7, 42], 'one day of history and today'); assert.doesNotMatch(p.text(), /One day so far/); });
  live(); balance = async () => { throw new Error('not asked: live the page has it'); }; await page({ ['bettors/' + ME + '.json']: file({ cash: cash(hist) }) }, () => assert.equal(usde().pop()[2].y, 12.5));
});

test('stakes on one single day: a chart of the days around it, not of years', async () => {
  const at = Date.UTC(2026, 10, 3, 15), one = (t) => file({ claim: [] }, of([['a', { t, stake: 5, cp: 5 }]])), week = () => { const o = drawn.find((d) => d.o.label === 'Stakes').o; assert.equal(o.points.length, 1); assert.equal(o.beginAtZero, true, 'a bar is as long as its amount'); return [o.xMin, o.xMax].map((x) => new Date(x).toISOString().slice(0, 16)); };
  await page(one(at), () => assert.deepEqual(week(), ['2026-10-31T00:00', '2026-11-06T00:00']));
  await page(one(NOW - 3600000), () => assert.deepEqual(week(), ['2026-12-19T00:00', '2026-12-25T00:00'], 'not past today'));
  await page(file(), () => {
    const pnl = drawn.find((d) => d.o.label === 'PnL').o, stakes = drawn.find((d) => d.o.label === 'Stakes').o;
    assert.deepEqual([pnl.xMin, pnl.xMax], [stakes.xMin, stakes.xMax], 'a day stands at the same place in both charts');
    assert.equal(pnl.stepped, 'before', 'a result holds until the next bet settles'); assert.equal(pnl.points[pnl.points.length - 1].x, pnl.xMax, 'and until now');
  });
});

test('a wallet\'s file that cannot be read is an error to try again, and "no activity" is only said of what was read', async () => {
  await page({ ['bettors/' + ME + '.json']: new Error('The snapshot could not be read (HTTP 503)') }, async (p) => { assert.match(p.text(), /could not be read \(HTTP 503\)/); assert.doesNotMatch(p.text(), /No Meridian Predict activity/); files = { ['bettors/' + ME + '.json']: file() }; p.press('Retry'); await settle(); assert.ok(p.tile('Net PnL')); });
  const keep = P.wallets.predictAddress; let r; P.wallets.predictAddress = async () => r;
  try {
    r = { address: OTHER, wallet: OTHER, via: OTHER, active: null, unread: new Error('HTTP 503') };
    await page({}, (p) => { assert.match(p.text(), /No Meridian Predict activity for this address/); assert.match(p.text(), /The record of its Predict wallet 0xb2b2…b2b2 could not be read just now/); p.button('Try again'); });
    r = { address: ME, wallet: null, via: null, active: null, error: new Error('RPC') }; await page({}, (p) => { assert.match(p.text(), /could not be looked up just now/); p.button('Try again'); });
    r = { address: OTHER, wallet: OTHER, via: OTHER, active: false }; await page({}, (p) => assert.doesNotMatch(p.text(), /just now/));
    // a wallet the site leaves out is not named, whether it could be read or not
    P.EXCLUDED.add(OTHER); const said = [], toast = U.toast; U.toast = (s) => said.push(s);
    try { for (const active of [null, true]) { r = { address: OTHER, wallet: OTHER, via: OTHER, active, unread: active ? undefined : new Error('HTTP 503') }; await page({}, (p) => { assert.match(p.text(), /No Meridian Predict activity for this address/); assert.doesNotMatch(p.root.innerHTML || p.text() + p.titles(), /b2b2/); }); } assert.deepEqual(said, []); } finally { P.EXCLUDED.delete(OTHER); U.toast = toast; }
  } finally { P.wallets.predictAddress = keep; }
  await page({}, (p) => assert.match(p.text(), /not shown on this site|No Meridian Predict activity/), wallet('d4'));
});

test('while the balance is being read the card says up to when its history goes; an answer after the reader has left draws nothing', async () => {
  let answer; balance = () => new Promise((ok) => { answer = ok; });
  await page(file({ cash: { at: NOW, bh: [[NOW - 2 * DAY, 1], [NOW - DAY, 2]], xf: [], xfN: 0 } }), async (p) => { assert.match(p.text(), /Cash in the walletUSDe · up to Dec 23, 2026/); const n = drawn.length; p.close(); answer(5); await seconds(1); assert.equal(drawn.length, n, 'nothing is drawn on a page that is gone'); });
});
