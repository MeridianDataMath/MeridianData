// The vig as a reader meets it (Overview, Bettors, Market makers, Vig & edge): the price of a bet as a share of its stake,
// the averages in percentage points, on how many predictions each rests and from which days, grey instead of a signal
// colour where that is less than half, and the words for the price it is measured against. And the bettors' returns on Vig
// & edge: the 95% range beside each, a colour only where it leaves out zero. Files from before a build wrote these fields
// say less, and guess nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { P, U, pred, json, open, drawn, WON, LOST, ME, OTHER, MAKER, NOW, DAY } from './_predict.mjs';

const list = [pred('a', { verdict: WON }), pred('b', { verdict: LOST, predictor: OTHER }), pred('c', { predictor: OTHER }), pred('d', { cat: 'Sports' })];
for (const n of list) P.applyAtBet(n, [n.odds - 0.03]);   // three points dearer than the source's price
const ON = Date.UTC(2026, 5, 25, 9), TO = Date.UTC(2026, 11, 24, 7);
const full = { withAtBet: 8200, clean: 7679, total: 16133, sameEvent: 521, from: ON, to: TO, kalshi: 412, d30: { clean: 1400, total: 2714 } };
const thin = Object.assign({}, full, { d30: { clean: 731, total: 2714 } }), before = { withAtBet: 8692, clean: 8171, total: 15931, sameEvent: 521 };   // before: a file of an older build
/** the snapshot of these bets, with this coverage; bettor and maker: what their rows say of their own averages; points: as
 *  the builds up to 28 December 2026 wrote it, the vig in percentage points alone */
const snapshot = (cov, { bettor = {}, maker = {}, vig = {}, points = cov === before } = {}) => {
  const agg = json(P.aggregate(list, { trades: [] })), clear = (r, o) => { for (const k of ['vigN', 'vigTo']) delete r[k]; return Object.assign(r, o); };
  agg.vig.coverage = json(cov); agg.vig.overall.n = cov.clean; Object.assign(agg.vig, vig);
  if (points) { const v = agg.vig; delete v.d30; delete v.same; for (const g of [v.overall, v.singles, v.combosOnly, v.combosSameEvent, v.combosUnknown, ...v.byCat, ...v.byOddsBucket]) for (const k of ['cost', 'costLo', 'costHi']) delete g[k]; for (const w of v.weekly) { delete w.singles; delete w.combos; } }
  for (const r of agg.bettors) clear(r, r.address === ME ? bettor : {}); for (const r of agg.makers) clear(r, r.address === MAKER ? maker : {});
  P.loadSnapshot = async () => ({ remote: true, builtAt: NOW, agg, trades: [], predictions: list.length });
};
const on = async (path, fn) => { const p = await open(path); try { await fn(p); } finally { p.close(); } };
// the headline figure of each page, in a file of today (3 points at 50% odds: 6% of the stake) and in one with the points alone
const TILES = [['/predict', 'Price of a bet', '6.0%'], ['/predict/makers', 'Avg vig quoted', '+3.0 pp'], ['/predict/makers', 'Price of a bet', '6.0%'], ['/predict/vig', 'Price of a bet', '6.0%']];
const POINTS = [['/predict', 'Avg vig paid', '+3.0 pp'], ['/predict/makers', 'Avg vig quoted', '+3.0 pp'], ['/predict/vig', 'Avg vig', '+3.0 pp']];
/** each of them with this coverage, from both kinds of file: fn(tile, path, whether it names the predictions it rests on) */
const headlines = async (cov, fn, o = {}) => { for (const points of [false, true]) { snapshot(cov, Object.assign({ points }, o)); for (const [path, label, v] of points ? POINTS : TILES) await on(path, (p) => { const t = p.tile(label); assert.ok(t, path + ' ' + label); assert.equal(t.v, v, path); fn(t, path, !(path === '/predict/makers' && label === 'Price of a bet')); }); } };

test('the average vig over everyone says how many predictions it rests on, from which days, and keeps its colour while most recent ones are in it', async () => {
  await headlines(full, (t, path, named) => {
    if (named) assert.match(t.sub, /7,679 of 16,133 predictions · Jun 25 to Dec 24, 2026/, path); assert.doesNotMatch(t.sub, /last 30 days/);
    assert.ok(!/muted/.test(t.cls), path); assert.match(t.title, /Of the 2,714 predictions placed in the 30 days before the snapshot, 1,400 are counted\./);
  });
});

test('fewer than half of the last 30 days\' predictions: grey everywhere, with the count that makes it so', async () => {
  await headlines(thin, (t, path, named) => {
    assert.match(t.cls, /\bmuted\b/, path); if (named) assert.match(t.sub, /731 of 2,714 in the last 30 days/, path); assert.match(t.title, /731 are counted: too few, so the average is mostly about older bets and is shown in grey/);
    assert.ok(!t.el.querySelectorAll('.pos').concat(t.el.querySelectorAll('.neg')).length, 'no signal colour');
  });
  // (a price for those few is not said beside it either, whatever the file has)
  const few = { n: 731, avg: 0.05, median: 0.05, share: 1, cost: 0.1, costLo: 0.05, costHi: 0.2 }; snapshot(thin, { vig: { d30: { overall: few, singles: few, combosOnly: few } } });
  await on('/predict/vig', (p) => { for (const l of ['Price of a bet', 'Price of a single']) assert.doesNotMatch(p.tile(l).sub, /last 30 days 10/); });
  await on('/predict', (p) => { for (const c of p.table('Avg vig').col('Avg vig')) assert.equal(c.querySelector('span').className, 'muted'); });
  for (const points of [false, true]) { snapshot(thin, { points }); await on('/predict/vig', (p) => { assert.match(p.text(), /Mostly older bets\. Of the 2,714 predictions of the last 30 days only 731 are in the vig figures/); const b = drawn.filter((d) => d.kind === 'bars').slice(0, 2); assert.ok(b.length === 2 && b.every((d) => d.o.color === '#a1a1a8' && (points ? / pp$/ : /%$/).test(d.o.axisFmt(1)))); }); }
  snapshot(full); await on('/predict', (p) => { for (const c of p.table('Avg vig').col('Avg vig')) assert.equal(c.querySelector('span').className, '', 'a price paid, not a loss: no signal colour'); });
});

test('the combos with legs on one match, left out by design, are no gap; the last 30 days\' own average stands beside the one over all', async () => {
  const d30 = { clean: 1283, total: 2832, sameEvent: 1400, avg: 0.055 }, late = { overall: { n: 1283, avg: 0.055, median: 0.05, share: 1, cost: 0.095, costLo: 0.076, costHi: 0.178 } }; Object.assign(late, { singles: late.overall, combosOnly: late.overall });   // 1,283 of the 1,432 that could count
  await headlines(Object.assign({}, full, { d30 }), (t, path, named) => {
    assert.ok(!/muted/.test(t.cls), path); assert.match(t.sub, /%$/.test(t.v) ? /^of the stake · last 30 days 9\.5%/ : /Jun 25 to Dec 24, 2026 · last 30 days \+5\.5 pp/, path); assert.match(t.title, /Of the 2,832 predictions placed in the 30 days before the snapshot, 1,283 are counted and 1,400 are such combos; the average of those counted is \+5\.5 pp\./);
  }, { vig: { d30: late } });
  await headlines(Object.assign({}, full, { d30: Object.assign({}, d30, { clean: 300 }) }), (t, path, named) => { assert.match(t.cls, /\bmuted\b/, path); if (named) assert.match(t.sub, /300 of 2,832 in the last 30 days/); assert.doesNotMatch(t.sub, /5\.5|9\.5/); assert.match(t.title, /300 are counted and 1,400 are such combos: too few/); }, { vig: { d30: late } });   // 300 of 1,432
  // the groups named on Vig & edge add up to all of them: 16,133 = 7,679 counted + 7,000 without a price + 521 + 933
  snapshot(Object.assign({}, full, { withAtBet: 9133 })); await on('/predict/vig', (p) => assert.match(p.text(), /Included: 7,679 of 16,133 predictions, placed Jun 25 to Dec 24, 2026, 412 of them with a leg priced on Kalshi \(left out: 7,000 without a price at bet time for every leg; 521 combos with legs on one match or asset; 933 combos whose legs may be on one match\)/));
});

test('Vig & edge says what its prices leave out and where the negative vigs come from', async () => {
  snapshot(full); await on('/predict/vig', (p) => {
    assert.match(p.text(), /a 5-minute sample read since late December 2026 counts only where the next one is within 5 points of it/);
    // most of them are bets on a thing under way; which things, and how many, by period
    assert.match(p.text(), /Most of them are bets on something already under way\. .*92 of the 97 .*of the 120 with a negative vig from 13 Oct to 24 Dec, 91 were on crypto "up or down" markets/); assert.doesNotMatch(p.text(), /Nearly all of them/);
  });
});

test('a file from before the period was written says its count and nothing else, and is not coloured on it', async () => {
  snapshot(before);
  for (const [path, label] of POINTS) await on(path, (p) => {
    const t = p.tile(label); assert.match(t.sub, /8,171 of 15,931 predictions/, path); assert.doesNotMatch(t.sub, /days|20\d\d|undefined|NaN/); assert.ok(!/muted|neg|pos/.test(t.cls)); assert.match(t.title, /Polymarket's price at the moment of the bet,/);
  });
  await on('/predict', (p) => { for (const c of p.table('Avg vig').col('Avg vig')) assert.equal(c.querySelector('span').className, ''); });
  await on('/predict/vig', (p) => { assert.doesNotMatch(p.text(), /Mostly older bets|Invalid|undefined|NaN/); assert.doesNotMatch(p.text(), /within 5 points of it/, 'the rule its prices were not read by'); });
});

test('the words name Kalshi\'s prices where the snapshot has them, and only there', async () => {
  const words = async () => { let s = ''; for (const path of ['/predict', '/predict/bettors', '/predict/makers', '/predict/vig']) await on(path, (p) => { s += p.titles().split('\n').filter((t) => /price at (the moment|bet time)/.test(t)).join('\n') + '\n'; }); return s; };
  snapshot(full, { bettor: { vigN: 1, n: 1 } }); let w = await words(); assert.match(w, /the source market's price at the moment of the bet \(Polymarket's, or Kalshi's for a question mirrored from there\)/); assert.match(w, /412 of the predictions counted have a leg priced on Kalshi/); assert.doesNotMatch(w, /Polymarket's price at/);
  snapshot(before, { bettor: { vigN: 1, n: 1 } }); w = await words(); assert.match(w, /Polymarket's price at/); assert.doesNotMatch(w, /Kalshi|the source market's price/);
});

test('a bettor\'s or a maker\'s own average is grey when under half of its predictions have a price, and says how many and until when', async () => {
  for (const [path, col, who, address] of [['/predict/bettors', 'Avg vig paid', 'bettor', ME], ['/predict/makers', 'Avg vig quoted', 'maker', MAKER], ['/predict', 'Avg vig quoted', 'maker', MAKER]]) {
    const cell = async (o) => { snapshot(full, { [who]: Object.assign({ n: 235 }, o) }); let c = null; await on(path, (p) => { c = p.table(col).cell(col, address).querySelector('span'); }); return c; };
    const few = await cell({ vigN: 9, vigTo: TO }); assert.equal(few.className, 'muted', path); assert.match(few.title, /Average of 9 of 235 predictions, the last of them placed on Dec 24, 2026: .*Fewer than half of them, so it is shown in grey/);
    const most = await cell({ vigN: 200, vigTo: TO }); assert.equal(most.className, '', path); assert.match(most.title, /Average of 200 of 235 predictions/); assert.doesNotMatch(most.title, /grey/);
    const old = await cell({}); assert.equal(old.className, '', path + ': not known, not coloured'); assert.equal(old.title, '');
  }
});

// ---- the price of a bet
const group = (n, cost, lo, hi, avg, o) => Object.assign({ n, avg, median: avg - 0.01, share: 0.95, cost, costLo: lo, costHi: hi }, o), lost = (n, cost, x, lo, hi) => ({ n, stake: 531607, cost, costLo: cost - 0.02, costHi: cost + 0.03, lost: x, lostLo: lo, lostHi: hi });
const PRICE = {
  overall: group(7679, 0.11, 0.084, 0.136, 0.033), singles: group(5793, 0.049, 0.039, 0.06, 0.028), combosOnly: group(5118, 0.193, 0.171, 0.244, 0.04), combosSameEvent: group(5313, 0.278, 0.186, 0.361, 0.08),
  d30: { overall: group(1400, 0.095, 0.076, 0.178, 0.053), singles: group(532, 0.074, 0.052, 0.105, 0.04), combosOnly: group(12, 0.217, null, null, 0.061) },
  same: { overall: lost(10680, 0.11, 0.111, 0.052, 0.204), singles: lost(5632, 0.049, 0.07, -0.004, 0.171), combosOnly: lost(5048, 0.192, 0.167, 0.076, 0.351) },
  byOddsBucket: [[0, 0.1, 2525, 0.363, 0.016], [0.1, 0.25, 1914, 0.19, 0.038], [0.9, 1, 1172, 0.014, 0.02]].map(([from, to, n, c, avg]) => group(n, c, c * 0.9, c * 1.1, avg, { from, to })).concat([{ from: 0.5, to: 0.75, n: 0, avg: null, median: null, share: null, cost: null, costLo: null, costHi: null }]),
  byCat: [group(7593, 0.115, 0.082, 0.143, 0.034, { cat: 'Sports' }), group(24, 0.139, null, null, 0.027, { cat: 'Culture' })],
  weekly: [{ t: Date.UTC(2026, 11, 7), n: 615, wagered: 9000, avg: 0.063, median: 0.055, singles: 0.085, combos: 0.277 }, { t: Date.UTC(2026, 11, 14), n: 3, wagered: 90, avg: 0.02, median: 0.02, singles: null, combos: 0.158 }],
};

test('Vig & edge: a bet\'s price is a share of its stake, for singles and combos, all time and in the last 30 days; the points are in the tooltips', async () => {
  snapshot(full, { vig: PRICE });
  await on('/predict/vig', (p) => {
    const said = (l) => { const t = p.tile(l); return [t.v, t.sub]; };
    assert.deepEqual(said('Price of a bet'), ['11.0%', 'of the stake · 95% range 8.4% to 13.6% · last 30 days 9.5% · 7,679 of 16,133 predictions · Jun 25 to Dec 24, 2026']);
    assert.deepEqual(said('Price of a single'), ['4.9%', 'of the stake · 95% range 3.9% to 6.0% · last 30 days 7.4% · 5,793 predictions']);
    assert.deepEqual(said('Price of a combo'), ['19.3%', 'of the stake · 95% range 17.1% to 24.4% · 5,118 predictions'], 'its last 30 days are a handful of bettors: no range, not said');
    assert.match(p.tile('Price of a combo').title, /divided by the locked odds.* In percentage points: \+4\.0 pp on average, median \+3\.0 pp\./); assert.match(p.tile('Combos · legs on one match or asset').sub, /^of the stake · 5,313 predictions/); assert.equal(p.tile('Combos · legs on one match or asset').v, '27.8%');
    for (const l of ['Avg vig', 'Stake-weighted', 'Median', 'Singles', 'Combos · different matches']) assert.equal(p.tile(l), null, l);
    assert.match(p.text(), /A \$100 bet at 10% odds with a fair chance of 8% is worth \$80 when it is placed, so it costs 20% of the stake; the same 2 points at 50% odds cost 4%\./);
    // the charts say the same unit; the dearest bets are the longest odds, and the bar that was the shortest in points is the tallest
    const titles = p.root.querySelectorAll('h3').map((x) => x.textContent); for (const t of ['Vig per week, % of the stake', 'Vig by category, % of the stake', 'Vig by odds, % of the stake']) assert.ok(titles.includes(t), t); assert.match(p.text(), /The lower the odds, the more of the stake a bet has cost\./);
    const [week] = drawn.filter((d) => d.kind === 'linesOverBars'), [cat, odds] = drawn.filter((d) => d.kind === 'bars');
    assert.deepEqual(odds.args[1].map((x) => +x.toFixed(1)), [36.3, 19, 1.4]); assert.deepEqual([0, 1, 2].map(odds.o.valueLabels), ['36.3%', '19.0%', '1.4%']); assert.deepEqual(odds.o.tip(0), ['36.3% of the stake', '95% range 32.7% to 39.9%', 'Average vig +1.60 pp', 'Median +0.60 pp', '2,525 predictions · 95% above fair']);
    assert.deepEqual(cat.args.slice(0, 2), [['Sports'], [11.5]]); assert.equal(cat.o.axisFmt(20, 10), '20%');
    // a line for the singles and one for the combos, a week without any left open: over both, it would follow which were bet
    assert.deepEqual(week.o.lines.map((l) => [l.label, l.points.map((x) => (x.y == null ? null : +x.y.toFixed(1)))]), [['Singles', [8.5, null]], ['Combos · different matches', [27.7, 15.8]]]); assert.deepEqual([week.o.lines[0].fmt(8.5), week.o.yFmt(20, 20), week.o.bars.points.map((x) => x.y)], ['8.5%', '20%', [615, 3]]);
    // the numbers: the price first, its range, then the points
    p.press('The numbers'); const t = p.table('Price'); assert.deepEqual(t.rows.map((r) => r.children.slice(0, 4).map((c) => c.textContent).join(' | ')), ['All | 7,679 | 11.0% (8.4 to 13.6) | +3.3 pp', 'Singles | 5,793 | 4.9% (3.9 to 6.0) | +2.8 pp', 'Combos · different matches | 5,118 | 19.3% (17.1 to 24.4) | +4.0 pp', 'Last 30 days | 1,400 | 9.5% (7.6 to 17.8) | +5.3 pp', 'Last 30 days · singles | 532 | 7.4% (5.2 to 10.5) | +4.0 pp', 'Last 30 days · combos | 12 | 21.7% | +6.1 pp', 'Combos · legs on one match or asset | 5,313 | 27.8% (18.6 to 36.1) | +8.0 pp']);
  });
  // (the Overview's tile has the range in its tooltip)
  await on('/predict', (p) => { const t = p.tile('Price of a bet'); assert.match(t.sub, /^of the stake · last 30 days 9\.5% · singles 4\.9%, combos 19\.3% · /); assert.match(t.title, /median \+2\.3 pp\. 95% range 8\.4% to 13\.6%, measured between bettors\. Combos with legs/); });
  // the chart's note is about what it shows: no such sentence where the odds and the price do not go together
  snapshot(full, { vig: Object.assign({}, PRICE, { byOddsBucket: PRICE.byOddsBucket.slice(0, 2).reverse() }) }); await on('/predict/vig', (p) => assert.doesNotMatch(p.text(), /The lower the odds, the more/));
});

test('Vig & edge: what the odds priced in stands beside what the same bets really lost', async () => {
  snapshot(full, { vig: Object.assign({ realized: realized(true) }, PRICE) });
  await on('/predict/vig', (p) => {
    const t = p.tile('Really lost'); assert.deepEqual([t.v, t.cls, t.sub], ['11.1%', 'neg', 'of the stakes · 95% range 5.2% to 20.4% · the 10,680 of these bets decided so far; their odds had priced in 11.0%']);
    assert.match(p.text(), /Priced in and really lost\. On the same 10,680 decided bets the odds had priced in a loss of 11\.0% of the stakes \(95% range 9\.0% to 14\.0%\), and bettors have really lost 11\.1% \(95% range 5\.2% to 20\.4%\)\. Priced in and lost on singles: 4\.9% and 7\.0%, on combos: 19\.2% and 16\.7%\./);
    assert.match(p.text(), /all 900 decided bets together have returned -5\.0% of their/); assert.doesNotMatch(p.text(), /do not compare directly/);
  });
  // a gain under its own word, its range turned round with it, and no colour while zero is inside
  snapshot(full, { vig: Object.assign({ realized: realized(true) }, PRICE, { same: Object.assign({}, PRICE.same, { overall: lost(10680, 0.11, -0.03, -0.08, 0.01) }) }) });
  await on('/predict/vig', (p) => { const t = p.tile('Really won'); assert.deepEqual([t.v, t.cls], ['3.0%', '']); assert.match(t.sub, /^of the stakes · 95% range -1\.0% to 8\.0% · /); assert.equal(p.tile('Really lost'), null); assert.match(p.text(), /bettors have really won 3\.0% \(95% range -1\.0% to 8\.0%\)/); });
});

test('a file with the points alone shows them under their name, and nothing of a price', async () => {
  snapshot(full, { vig: Object.assign({ realized: realized(true) }, json(PRICE)), points: true });
  await on('/predict/vig', (p) => {
    assert.deepEqual(['Avg vig', 'Stake-weighted', 'Median', 'Singles', 'Combos · different matches', 'Combos · legs on one match or asset'].map((l) => p.tile(l).v), ['+3.3 pp', '+3.0 pp', '+2.3 pp', '+2.8 pp', '+4.0 pp', '+8.0 pp']);
    const titles = p.root.querySelectorAll('h3').map((x) => x.textContent); for (const t of ['Vig per week', 'Average vig by category', 'Average vig by odds']) assert.ok(titles.includes(t), t);
    const [week] = drawn.filter((d) => d.kind === 'linesOverBars'), [, odds] = drawn.filter((d) => d.kind === 'bars'); assert.deepEqual(week.o.lines.map((l) => l.label), ['Median vig', 'Average vig']); assert.equal(odds.o.valueLabels(0), '+1.6 pp'); assert.equal(odds.o.tip(0)[0], 'Average vig +1.60 pp');
    p.press('The numbers'); assert.ok(!p.root.querySelectorAll('th').some((x) => x.textContent === 'Price')); assert.match(p.text(), /Two measures\./); assert.doesNotMatch(p.text() + p.titles(), /of the stake ·|Price of a|Really lost|undefined|NaN/);
  });
});

// ---- the bettors' returns
const bucket = (from, to, roi, lo, hi) => ({ from, to, n: 200, implied: (from + to) / 2, hit: 0.1, gap: 0.02, ci: 0.05, ciKind: 'shared', stake: 1000, pnl: roi * 1000, comboStake: 400, roi, ...(lo == null ? {} : { roiLo: lo, roiHi: hi }) });
const realized = (ranges) => {
  const b = (...a) => (ranges ? bucket(...a) : bucket(...a.slice(0, 3))), whole = (o) => Object.assign(b(0, 1, ...o), { n: 900 });
  return { overall: whole([-0.05, -0.18, 0.09]), singles: whole([-0.12, -0.2, -0.03]), combosOnly: whole([0.04, -0.3, 0.5]), combosSameEvent: whole([0.3, 0.1, 0.6]), byOddsBucket: [b(0, 0.05, -0.416, -0.61, -0.12), b(0.05, 0.1, -0.3, -0.7, 0.2), b(0.5, 0.7, 0.08, 0.01, 0.15)], byCat: [Object.assign(b(0, 1, 0.2, -0.1, 0.4), { cat: 'Sports' })] };
};
const cells = (p) => p.root.querySelectorAll('table').flatMap((t) => { const i = t.querySelectorAll('th').findIndex((x) => x.textContent === 'Bettor ROI'); return i < 0 ? [] : t.querySelectorAll('tbody tr').map((r) => r.children[i].querySelector('span')); });

test('Vig & edge: the 95% range stands beside each return, and only one that leaves out zero has a colour', async () => {
  snapshot(full, { vig: { realized: realized(true) } });
  await on('/predict/vig', async (p) => {
    p.press('The numbers'); for (const b of p.root.querySelectorAll('button').filter((x) => x.textContent.startsWith('The numbers')).slice(1)) b.click();
    const got = cells(p).map((s) => s.className + ' ' + s.textContent);
    assert.deepEqual(got, ['neg -12.0% (-20.0 to -3.0)', ' +4.0% (-30.0 to +50.0)', 'pos +30.0% (+10.0 to +60.0)', 'neg -41.6% (-61.0 to -12.0)', ' -30.0% (-70.0 to +20.0)', 'pos +8.0% (+1.0 to +15.0)', ' +20.0% (-10.0 to +40.0)']);
    const roi = p.tile('Bettor ROI'), take = p.tile('Maker take'); assert.equal(roi.v, '-5.0%'); assert.equal(roi.cls, '', 'zero is inside'); assert.match(roi.sub, /^95% range -18\.0% to \+9\.0%/); assert.match(take.sub, /^95% range -9\.0% to \+18\.0%/, 'the same range, turned round');
    const d = drawn.find((x) => x.kind === 'dotRange' && x.o.ref === 0); assert.deepEqual(d.o.colors, ['red', '#a1a1a8', 'green']); assert.deepEqual(d.args[2].map(Math.round), [-61, -70, 1]); assert.deepEqual(d.args[3].map(Math.round), [-12, 20, 15]);
    const text = p.text(); assert.equal(text.split('only one whose range leaves out zero is coloured').length, 2, 'said once, in plain words'); assert.match(text, /which could still be luck/);
    const note = text.slice(text.indexOf('Where the money goes.'), text.indexOf('Bet type.')); assert.match(note, /0%–5% odds have returned -41\.6% of their stakes \(95% range -61\.0% to -12\.0%\)/); assert.doesNotMatch(note, /5%–10%|-30\.0%/, 'a loss that could be luck is no advice');
  });
});

test('Vig & edge: without ranges no return has a colour, and the page says why', async () => {
  snapshot(before, { vig: { realized: realized(false) } });
  await on('/predict/vig', async (p) => {
    for (const b of p.root.querySelectorAll('button').filter((x) => x.textContent.startsWith('The numbers'))) b.click();
    assert.ok(cells(p).length >= 7); assert.ok(cells(p).every((s) => s.className === '' && /^[+-]\d+\.\d%$/.test(s.textContent)));
    assert.equal(p.tile('Bettor ROI').cls, ''); assert.equal(p.tile('Maker take').cls, ''); assert.doesNotMatch(p.tile('Bettor ROI').sub, /range/);
    assert.ok(drawn.some((x) => x.kind === 'bars' && x.o.color === '#a1a1a8' && /%$/.test(x.o.valueLabels(0)))); assert.match(p.text(), /This snapshot has no 95% range for the Bettor ROI, so none is coloured/);
  });
});

test('on a phone Vig & edge shows its figures first: its explanations wait behind a line each, the warning about older bets does not', async () => {
  snapshot(thin);
  await on('/predict/vig', (p) => {
    const folds = p.root.querySelectorAll('.ph-fold').map((f) => [f.querySelector('button').textContent, f.querySelector('.ph-fold-body').textContent]);
    assert.deepEqual(folds.map((f) => f[0]), ['How this is worked out', 'How to read this if you bet', 'Why a vig can be negative', 'How this is worked out']);
    for (const [i, text] of [/The difference is the vig[\s\S]*For combos[\s\S]*One cost the vig cannot show/, /Look at Bettor ROI, not the hit-rate gap/, /A negative vig means/, /The other way to measure the edge/].entries()) assert.match(folds[i][1], text);
    assert.ok(folds.every((f) => !/Mostly older bets/.test(f[1]))); assert.match(p.text(), /Mostly older bets/); assert.ok(!p.tile('Price of a bet').el.closest('.ph-fold'));
    // the card whose title is the line itself: its heading is for a wide screen, never both
    const h3 = p.root.querySelectorAll('h3').find((x) => x.textContent === 'How to read this if you bet'); assert.ok(h3.classList.contains('wide-only'));
  });
  await on('/predict', (p) => { const f = p.root.querySelector('.ph-fold'); assert.equal(f.querySelector('button').textContent, 'About'); assert.match(f.textContent, /questions mirror Polymarket markets/); });
  await on('/predict/makers', (p) => assert.match(p.root.querySelector('.ph-fold').textContent, /Every Meridian prediction is an RFQ auction/));
});
