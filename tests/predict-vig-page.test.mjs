// The average vigs as a reader meets them (Overview, Bettors, Market makers, Vig & edge): on how many predictions each
// rests and from which days, grey instead of a signal colour where that is less than half, and the words for the price it
// is measured against. And the bettors' returns on Vig & edge: the 95% range beside each, a colour only where it leaves
// out zero. Files from before a build wrote these fields say less, and guess nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { P, U, pred, json, open, drawn, WON, LOST, ME, OTHER, MAKER, NOW, DAY } from './_predict.mjs';

const list = [pred('a', { verdict: WON }), pred('b', { verdict: LOST, predictor: OTHER }), pred('c', { predictor: OTHER }), pred('d', { cat: 'Sports' })];
for (const n of list) P.applyAtBet(n, [n.odds - 0.03]);   // three points dearer than the source's price
const ON = Date.UTC(2026, 5, 25, 9), TO = Date.UTC(2026, 11, 24, 7);
const full = { withAtBet: 8200, clean: 7679, total: 16133, sameEvent: 521, from: ON, to: TO, kalshi: 412, d30: { clean: 1400, total: 2714 } };
const thin = Object.assign({}, full, { d30: { clean: 731, total: 2714 } }), before = { withAtBet: 8692, clean: 8171, total: 15931, sameEvent: 521 };   // before: a file of an older build
/** the snapshot of these bets, with this coverage; bettor and maker: what their rows say of their own averages */
const snapshot = (cov, { bettor = {}, maker = {}, vig = {} } = {}) => {
  const agg = json(P.aggregate(list, { trades: [] })), clear = (r, o) => { for (const k of ['vigN', 'vigTo']) delete r[k]; return Object.assign(r, o); };
  agg.vig.coverage = json(cov); agg.vig.overall.n = cov.clean; Object.assign(agg.vig, vig);
  for (const r of agg.bettors) clear(r, r.address === ME ? bettor : {}); for (const r of agg.makers) clear(r, r.address === MAKER ? maker : {});
  P.loadSnapshot = async () => ({ remote: true, builtAt: NOW, agg, trades: [], predictions: list.length });
};
const on = async (path, fn) => { const p = await open(path); try { await fn(p); } finally { p.close(); } };
const TILES = [['/predict', 'Avg vig paid'], ['/predict/makers', 'Avg vig quoted'], ['/predict/vig', 'Avg vig']];

test('the average vig over everyone says how many predictions it rests on, from which days, and keeps its colour while most recent ones are in it', async () => {
  snapshot(full);
  for (const [path, label] of TILES) await on(path, (p) => {
    const t = p.tile(label); assert.equal(t.v, '+3.0 pp', path); assert.match(t.sub, /7,679 of 16,133 predictions · Jun 25 to Dec 24, 2026/, path); assert.doesNotMatch(t.sub, /last 30 days/);
    assert.ok(!/muted/.test(t.cls), path); assert.match(t.title, /Of the 2,714 predictions placed in the 30 days before the snapshot, 1,400 are counted\./);
  });
});

test('fewer than half of the last 30 days\' predictions: grey everywhere, with the count that makes it so', async () => {
  snapshot(thin);
  for (const [path, label] of TILES) await on(path, (p) => {
    const t = p.tile(label); assert.match(t.cls, /\bmuted\b/, path); assert.match(t.sub, /731 of 2,714 in the last 30 days/, path); assert.match(t.title, /731 are counted: too few, so the average is mostly about older bets and is shown in grey/);
    assert.ok(!t.el.querySelectorAll('.pos').concat(t.el.querySelectorAll('.neg')).length, 'no signal colour');
  });
  await on('/predict', (p) => { for (const c of p.table('Avg vig').col('Avg vig')) assert.equal(c.querySelector('span').className, 'muted'); });
  await on('/predict/vig', (p) => { assert.match(p.text(), /Mostly older bets\. Of the 2,714 predictions of the last 30 days only 731 are in the vig figures/); assert.ok(drawn.filter((d) => d.kind === 'bars' && / pp$/.test(d.o.axisFmt(1))).every((d) => d.o.color === '#a1a1a8')); });
  snapshot(full); await on('/predict', (p) => { for (const c of p.table('Avg vig').col('Avg vig')) assert.equal(c.querySelector('span').className, '', 'a price paid, not a loss: no signal colour'); });
});

test('the combos with legs on one match, left out by design, are no gap; the last 30 days\' own average stands beside the one over all', async () => {
  const d30 = { clean: 1283, total: 2832, sameEvent: 1400, avg: 0.055 }; snapshot(Object.assign({}, full, { d30 }));   // 1,283 of the 1,432 that could count
  for (const [path, label] of TILES) await on(path, (p) => {
    const t = p.tile(label); assert.ok(!/muted/.test(t.cls), path); assert.match(t.sub, /Jun 25 to Dec 24, 2026 · last 30 days \+5\.5 pp/, path); assert.match(t.title, /Of the 2,832 predictions placed in the 30 days before the snapshot, 1,283 are counted and 1,400 are such combos; the average of those counted is \+5\.5 pp\./);
  });
  snapshot(Object.assign({}, full, { d30: Object.assign({}, d30, { clean: 300 }) }));   // 300 of 1,432
  for (const [path, label] of TILES) await on(path, (p) => { const t = p.tile(label); assert.match(t.cls, /\bmuted\b/, path); assert.match(t.sub, /300 of 2,832 in the last 30 days/); assert.doesNotMatch(t.sub, /5\.5/); assert.match(t.title, /300 are counted and 1,400 are such combos: too few/); });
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
  for (const [path, label] of TILES) await on(path, (p) => {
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
    assert.ok(folds.every((f) => !/Mostly older bets/.test(f[1]))); assert.match(p.text(), /Mostly older bets/); assert.ok(!p.tile('Avg vig').el.closest('.ph-fold'));
    // the card whose title is the line itself: its heading is for a wide screen, never both
    const h3 = p.root.querySelectorAll('h3').find((x) => x.textContent === 'How to read this if you bet'); assert.ok(h3.classList.contains('wide-only'));
  });
  await on('/predict', (p) => { const f = p.root.querySelector('.ph-fold'); assert.equal(f.querySelector('button').textContent, 'About'); assert.match(f.textContent, /questions mirror Polymarket markets/); });
  await on('/predict/makers', (p) => assert.match(p.root.querySelector('.ph-fold').textContent, /Every Meridian prediction is an RFQ auction/));
});
