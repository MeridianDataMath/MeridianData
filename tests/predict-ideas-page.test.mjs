// The card "Predict ideas from winning bettors": who is on it and why, what following it has returned, the slips on offer,
// and its compact form on the Predict overview. A file from before the bettors were picked by what their bets make
// whoever copies them still reads as what it is.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { P, U, MD, tab, open, reader, settle, pred, json, ME, OTHER, WON, LOST, NOW, DAY } from './_predict.mjs';

// ME: nine of twelve even bets won, half of every stake a sponsor's (own money +$1,200, copied +$600), and an open slip a
// sponsor paid half of; OTHER: ten of twelve (+$800 both ways), without one
const run = (who, won, sponsored) => Array.from({ length: 12 }, (_, i) => Object.assign(pred(who.slice(2, 4) + i, { verdict: i < won ? WON : LOST, t: NOW - (30 - i) * DAY, predictor: who }), sponsored ? { sponsored, pnl: i < won ? 100 + sponsored : sponsored - 100 } : {}));
const slip = (i, o) => Object.assign(pred('0x' + String(i).padStart(64, '0'), { stake: 25, cp: 75, t: NOW - i * 3600000 }), o);
const file = (slips = [slip(1, { sponsored: 12.5 })]) => { const list = run(ME, 9, 50).concat(run(OTHER, 10, 0), slips); return json(Object.assign({ builtAt: NOW - 600000, criteria: P.IDEAS }, P.ideas(list, P.aggregate(list), NOW), { luck: { mean: 9.468, lo: 4, hi: 16 }, since: { on: { n: 1348, bettors: 18, stake: 234709, roi: -0.0012, lo: -0.1793, hi: 0.1199 }, off: { n: 14854, bettors: 823, stake: 495965, roi: -0.0938, lo: -0.1797, hi: -0.015 } } })); };
/** The same as a builder from before wrote it: no word on the rule, none of the new figures */
const older = () => { const f = file(); delete f.criteria.basis; delete f.luck; delete f.since; for (const b of f.bettors) for (const k of ['heldPnl', 'heldStake', 'heldRoi']) delete b[k]; return f; };
const card = async (f, o) => {
  P.snapshotFile = async (rel) => (rel === 'predict-ideas.json' ? f : null); const left = new AbortController(), ends = [], el = P.ideasCard({ signal: left.signal, onCleanup: (x) => ends.push(x) }, o); tab.document.body.appendChild(el); await settle();
  return Object.assign(reader(el), { close() { left.abort(); ends.forEach((x) => x()); el.remove(); } });
};

test('the bettors are listed by what their bets make whoever copies them, beside their PnL as the app has it', async () => {
  const c = await card(file()); c.press('Winning bettors'); const t = c.table('If copied');
  assert.deepEqual(t.col('PnL').map((x) => x.textContent), ['+$800', '+$1,200']); assert.deepEqual(t.col('If copied').map((x) => x.textContent), ['+$800', '+$600']); assert.deepEqual(t.col('ROI if copied').map((x) => x.textContent), ['+67%', '+50%']);
  assert.match(t.cell('If copied', ME).querySelector('[title]').title, /at the full stake, held to the verdict, no sponsor's money and no token sales: \+\$600 on \$1,200 \(\+50\.0%\)/); assert.match(t.cell('PnL', ME).querySelector('[title]').title, /A sponsor paid \$600 of this bettor's stakes/);
  assert.match(c.text(), /at least 10 decided bets, which made at least \$500 at the full stake, held to the verdict/); assert.doesNotMatch(c.text(), /token trades included\), the biggest first/); c.close();
});

test('a file that could not be read is said to be that, with a Retry, not that the first ideas are still to come', async () => {
  let c = await card(null); assert.match(c.text(), /The first ideas arrive with the next Predict snapshot/); c.close();
  c = await card(Promise.reject(new Error('The snapshot could not be read (HTTP 503)'))); assert.match(c.text(), /could not be read \(HTTP 503\)/); assert.doesNotMatch(c.text(), /first ideas arrive|with the next snapshot/);
  const f = file(); P.snapshotFile = async () => f; c.press('Retry'); await settle(); assert.match(c.text(), /1 open slip/); assert.doesNotMatch(c.text(), /could not be read/); c.close();
});

test('a slip a sponsor paid part of says so', async () => {
  const c = await card(file([slip(1, { sponsored: 12.5 }), slip(2, { predictor: OTHER })])), cells = c.table('Their odds').col('Their odds').map((x) => x.textContent);
  assert.deepEqual(c.table('Their odds').rows[0].children.filter((x) => x.classList.contains('ph-wide')).map((x) => x.textContent.replace(/^YES.*/, 'the picks')), ['the picks', 'Copy to MeridianSlip'], 'on a phone the slip and its buttons have two thirds of a line: in one third the button is cut');
  assert.deepEqual(c.table('Their odds').rows[0].children.map((x) => x.classList.contains('cell-tight') || !!x.querySelector('.row-tight')), [true, false, false, true, true, true], 'on a laptop these take a second line, instead of pushing the buttons out of the card');
  assert.match(cells[0], /bet \$25\.00a sponsor paid \$12\.50 of it$/); assert.match(cells[1], /bet \$25\.00$/); assert.match(c.table('Their odds').col('Bettor')[0].textContent, /PnL \+\$1,200 · if copied \+\$600/); c.close();
});

test('luck and the walk forward stand on the card in two sentences with the file\'s figures', async () => {
  const c = await card(file()); assert.match(c.text(), /Luck alone would put about 9 bettors \(4 to 16\) on this list; 2 are on it\. Bets placed by bettors who met its bar at that moment have returned -0\.1% \(95% range -18% to \+12%\), all other bets -9\.4%\./);
  assert.match(c.titles(), /1,348 decided bets of 18 bettors, \$234,709 staked, against 14,854 decided bets of 823 bettors, \$495,965 staked \(95% range -18% to -2%\)/); c.close();
  const few = file(); Object.assign(few.since.on, { n: 0, bettors: 0, stake: 0, roi: null, lo: null, hi: null }); few.luck.mean = 1.2; few.bettors.pop(); const d = await card(few); assert.match(d.text(), /about 1 bettor \(4 to 16\) on this list; 1 is on it\. /); assert.doesNotMatch(d.text(), /have returned -|have returned \+/); d.close();
});

test('a file from before says what it is: the bettors\' own PnL, no column it has no figures for, and nothing about luck', async () => {
  const c = await card(older()); assert.doesNotMatch(c.text(), /Luck alone would|copied|at the full stake/); assert.match(c.table('Their odds').col('Bettor')[0].textContent, /PnL \+\$1,2009W \/ 3L/);
  c.press('Winning bettors'); const heads = c.table('PnL').el.querySelectorAll('th').map((x) => x.textContent); assert.deepEqual(heads.slice(0, 4), ['Bettor', 'PnL', 'ROI', 'Record']); assert.match(c.text(), /at least \$500 of profit \(PnL over all their predictions, position-token trades included\)/); c.close();
});

test('on the Overview: the newest slips, then the bettors and the rule behind their own folds, without switches', async () => {
  const agg = json(P.aggregate(run(ME, 9, 50))), f = file(Array.from({ length: 7 }, (_, i) => slip(i + 1, { predictor: i % 2 ? ME : OTHER })));
  P.loadSnapshot = async () => ({ remote: true, builtAt: NOW - 600000, agg, trades: [], predictions: 12 }); P.snapshotFile = async (rel) => (rel === 'predict-ideas.json' ? f : null);
  const p = await open('/predict'), el = p.root.querySelector('#predict-ideas'), c = reader(el); assert.equal(el.querySelectorAll('.seg').length, 0);
  assert.equal(c.table('Slip').rows.length, 5); assert.match(c.text(), /2 more on Copy trading/); assert.match(c.text(), /7 open slips · 2 winning bettors/); assert.match(c.text(), /Luck alone would put about 9 bettors/); assert.doesNotMatch(c.text(), /A record is no promise/);
  const fold = (name) => el.querySelectorAll('button.toggle-head').find((b) => b.textContent.startsWith(name)); assert.equal(fold('Winning bettors').getAttribute('aria-expanded'), 'false'); fold('Winning bettors').click(); assert.equal(c.table('If copied').rows.length, 2); fold('How they are picked').click(); assert.match(c.text(), /A record is no promise/); p.close();
  // none on offer: it says so, without the button of the full card
  f.ideas = []; f.builtAt++; const q = await open('/predict'); assert.match(q.root.querySelector('#predict-ideas').textContent, /No slip from a winning bettor is open to copy right now\. There are 2 winning bettors/); assert.equal(q.root.querySelector('#predict-ideas').querySelectorAll('button').some((b) => /^See the winning/.test(b.textContent)), false); q.close();
});

test('the Bettors page links to the card, and that link brings the reader to it', async () => {
  const agg = json(P.aggregate(run(ME, 9, 50))); P.loadSnapshot = async () => ({ remote: true, builtAt: NOW, agg, trades: [], predictions: 12 }); P.snapshotFile = async () => file();
  const b = await open('/predict/bettors'); assert.ok(b.root.querySelectorAll('a').some((a) => a.getAttribute('href') === '#/predict?show=ideas')); b.close();
  const was = [U.scrollTo, MD.router.setParams], to = [], set = []; U.scrollTo = (el) => to.push(el.id); MD.router.setParams = (p, o) => set.push([p, o]);
  try { const p = await open('/predict', { show: 'ideas' }); assert.deepEqual(to, ['predict-ideas']); assert.deepEqual(set, [[{ show: null }, { silent: true }]], 'and the address is the plain one again'); p.close(); (await open('/predict')).close(); assert.equal(to.length, 1); } finally { [U.scrollTo, MD.router.setParams] = was; }
});
