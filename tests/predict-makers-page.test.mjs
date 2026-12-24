// The Market makers page, a market maker's own page and the Vig & edge page as a visitor reads them, drawn into a small
// stand-in document. A maker's totals count every bet it took, as the exchange does; the bets listed can be fewer. The pages
// must agree with themselves all the same: the chart ends at the Maker PnL tile, the bars add up to the Volume tile, and
// no text or count turns on the difference between the two.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { roleHistory, unlistedPicks } from '../scripts/build-snapshot.mjs';
import { load, near } from './_load.mjs';

// just enough of a document for U.h, js/ui.js and the pages: elements that keep their children and text
class El {
  constructor(tag) {
    const el = this; Object.assign(el, { tagName: tag, kids: [], attrs: {}, dataset: {}, style: { setProperty() {} }, className: '', title: '', hidden: false, parentNode: null });
    const list = () => el.className.split(' ').filter(Boolean);
    el.classList = { contains: (c) => list().includes(c), add: (...c) => { el.className = Array.from(new Set(list().concat(c))).join(' '); }, remove: (...c) => { el.className = list().filter((x) => !c.includes(x)).join(' '); }, toggle: (c, on) => { (on === undefined ? !list().includes(c) : on) ? el.classList.add(c) : el.classList.remove(c); } };
  }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  removeAttribute(k) { delete this.attrs[k]; }
  addEventListener() {}
  removeEventListener() {}
  appendChild(c) { c.parentNode = this; this.kids.push(c); return c; }
  append(...c) { for (const x of c) this.appendChild(x); }
  prepend(...c) { for (const x of c) x.parentNode = this; this.kids.unshift(...c); }
  replaceChildren(...c) { this.kids = []; this.append(...c); }
  removeChild(c) { this.kids = this.kids.filter((x) => x !== c); }
  remove() { if (this.parentNode) this.parentNode.removeChild(this); }
  querySelector() { return null; }
  querySelectorAll() { return []; }
  get childNodes() { return this.kids; }
  get children() { return this.kids.filter((k) => k.tagName); }
  get firstChild() { return this.kids[0] || null; }
  get lastChild() { return this.kids[this.kids.length - 1] || null; }
  get content() { return { firstChild: new El('svg') }; }   // a template's
  get textContent() { return this.data != null ? this.data : this.kids.map((k) => k.textContent).join(' '); }
  set textContent(t) { this.kids = t ? [text(t)] : []; }
  /** its text and every title in it */
  all() { return [this.title, this.data != null ? this.data : ''].concat(this.kids.map((k) => k.all())).filter(Boolean).join(' '); }
}
const text = (t) => Object.assign(new El(), { data: String(t) });
const idle = class { observe() {} unobserve() {} disconnect() {} };
Object.assign(globalThis, { Node: El, MutationObserver: idle, ResizeObserver: idle, innerWidth: 1280, setInterval: () => 0, fetch: async () => { throw new Error('no network in a test'); }, addEventListener() {},
  requestAnimationFrame: () => 0, matchMedia: () => ({ matches: false, addEventListener() {} }), location: { hash: '', href: 'https://site.test/', search: '' }, document: Object.assign(new El('document'), { createElement: (t) => new El(t), createTextNode: text, body: new El('body'), documentElement: new El('html') }) });
const drawn = [];
const MD = load(['js/util.js', 'js/router.js', 'js/api.js', 'js/ui.js']);
MD.charts = new Proxy({ timeSeries: (c, o) => drawn.push(o), colors: () => ({}) }, { get: (o, k) => o[k] || (() => {}) }); MD.setTopbar = () => {};   // no canvas: what each line or bar chart was given
load(['js/predict/api.js', 'js/predict/analytics.js', 'js/predict/wallets.js', 'js/predict/resolution.js', 'js/cards.js', 'js/pages/predict.js']);
const P = MD.predict, U = MD.util;

const DAY = 86400000, T0 = Date.UTC(2026, 9, 1), WON = 'PREDICTOR_WINS', LOST = 'COUNTERPARTY_WINS';
const wei = (x) => (BigInt(Math.round(x * 1e6)) * 1000000000000n).toString();
const w = (c) => '0x' + c.repeat(40);
const ME = w('a'), OTHER = w('b'), BUYER = w('c'), MAKER = w('1'), UNSEEN = w('9');
const json = (x) => JSON.parse(JSON.stringify(x));
const pred = (id, day, stake, cp, verdict, { predictor = ME, sponsored = 0, pc = 'pc-' + id, counterparty = MAKER } = {}) => P.norm({ predictionId: id, predictor, counterparty, predictorCollateral: wei(stake), counterpartyCollateral: wei(cp), predictorToken: 'tp-' + pc, counterpartyToken: 'tc-' + pc,
  settled: !!verdict, result: verdict, createdAt: new Date(T0 + day * DAY + 3600000).toISOString(), settledAt: verdict ? new Date(T0 + day * DAY + 9 * 3600000).toISOString() : null, sponsorship: sponsored ? { sponsor: w('5'), collateral: wei(sponsored) } : null,
  pickConfig: { pickConfigId: pc, resolved: !!verdict, result: verdict, picks: [{ conditionId: 'c-' + pc, predictedOutcome: 'YES', condition: { question: 'Question ' + id + '?', endTime: Math.floor((T0 + (day + (verdict ? 0.2 : 900)) * DAY) / 1000), settled: !!verdict, settledAt: verdict ? Math.floor((T0 + (day + 0.2) * DAY) / 1000) : null, resolvedToYes: verdict ? verdict === WON : null, category: { name: 'Crypto', slug: 'crypto' } } }] } });

// what the site lists, and three more bets the same maker took: a win, a large loss and an open one
const listed = [pred('a', 0, 100, 150, LOST, { sponsored: 50 }), pred('b', 1, 40, 60, WON), pred('c', 2, 30, 30, LOST), pred('d', 3, 20, 25, LOST, { predictor: OTHER }), pred('e', 4, 10, 20, WON, { predictor: OTHER }), pred('f', 5, 12, 12, null), pred('g', 6, 15, 15, null, { predictor: OTHER })];
for (const n of listed) P.applyAtBet(n, [n.odds - 0.02]);   // (the vig page needs a price at the bet)
const more = [pred('x', 2, 5, 9, LOST, { predictor: UNSEEN }), pred('y', 3, 700, 1234.56, WON, { predictor: UNSEEN }), pred('z', 6, 7, 8, null, { predictor: UNSEEN })];
const sale = { t: T0 + 5.5 * DAY, seller: ME, buyer: BUYER, tokens: 24, paid: 14, pc: 'pc-f', pid: 'f', side: 'P', q: 'Question f?', vP: null, vC: null, dAt: null, sa: null };
const site = () => {
  P.EXCLUDED.add(UNSEEN); let agg; try { agg = json(P.aggregate(listed.concat(more), { trades: [sale] })); } finally { P.EXCLUDED.delete(UNSEEN); }
  const row = agg.makers.find((r) => r.address === MAKER);
  const file = json(Object.assign({ address: MAKER, builtAt: T0 + 8 * DAY, total: listed.length, newest: listed.length, truncated: false, aggRow: { role: 'maker', row }, predictions: listed.slice().reverse().map((n) => P.slim(n)) }, roleHistory(listed.concat(more), [], MAKER, true)));
  return { row, file, snap: { remote: true, builtAt: Date.now(), agg, trades: [sale], predictions: listed.length } };
};
const open = async (path, params, { snap, file }) => {
  P.live = async () => false; P.loadSnapshot = async () => snap; P.snapshotFile = async (f) => (f === 'bettors/' + MAKER + '.json' ? file : null); P.wallets.ownerOf = async () => null;
  const root = new El('div'); drawn.length = 0; const err = console.error; let failed = null; console.error = (e) => { failed = e; };
  try { await MD.router.pages.predict.mount(root, { path, params }, { signal: new AbortController().signal, onCleanup() {} }); } finally { console.error = err; }
  if (failed) throw failed;
  return root;
};
const usd = (x) => U.fmtUsd(x, { sign: true, dp: 0 });

test('Market makers: the note says why the two sides do not mirror each other, and prints no figure for what is left', async () => {
  const s = site(), T = s.snap.agg.totals, page = (await open('/predict/makers', {}, s)).all(), makers = s.snap.agg.makers.reduce((x, r) => x + r.pnl, 0);
  const note = page.slice(page.indexOf('Each prediction is zero-sum'));
  assert.ok(note.includes(usd(T.bettorPnl)) && note.includes(usd(makers)), 'both totals'); assert.match(note, /sponsors paid \$50(\.00)? of their stakes/); assert.match(note, /counts every prediction it took, as its account history at the exchange does\./);
  const left = T.bettorPnl + makers + s.snap.agg.secondary.toOthers - T.sponsored; assert.ok(Math.abs(left) > 500, 'this market leaves a large one');
  for (const x of [left, left + T.sponsored]) assert.equal(page.includes(U.fmtUsd(Math.abs(x), { dp: 0 })), false, 'not ' + usd(x));
});

test('a market maker\'s page: the chart ends at its PnL tile, the bars add up to its volume, and no count or note turns on bets it does not list', async () => {
  const s = site(), root = await open('/predict/bettor', { address: MAKER }, s), page = root.all();
  const pnl = drawn.find((o) => o.label === 'PnL'), bars = drawn.find((o) => o.label === 'Collateral');
  assert.ok(s.row.pnl < -1000); assert.ok(page.includes(usd(s.row.pnl)), 'the tile'); near(assert, pnl.points[pnl.points.length - 1].y, s.row.pnl, 0.006, 'the chart\'s end');
  near(assert, bars.points.reduce((x, p) => x + p.y, 0), s.row.wagered, 0.02, 'the bars');
  assert.equal(pnl.titleFmt, U.fmtDayUTC, 'its points are UTC days');
  assert.match(page, /Open positions 2 /, 'the two rows of the table'); assert.doesNotMatch(page, /of 3 open|not loaded|every one it took|Adds up the predictions/);
  assert.match(page, /the predictions listed here/, 'its tables say what they add up, as on every maker\'s page');
  // the card and its link preview draw the same curve
  const K = MD.cards.make({ U, P }); assert.equal(K.walletCurve(s.file, MAKER), s.file.curve); assert.match(K.walletSvg(s.row, s.file, true), /Equity curve · /);
});

test('Vig & edge: the makers\' take is the other side of the same bets, and nothing of its own is published for it', async () => {
  const s = site(), R = s.snap.agg.vig.realized, page = (await open('/predict/vig', {}, s)).all();
  assert.deepEqual(Object.keys(R).filter((k) => !['overall', 'singles', 'combosOnly', 'combosSameEvent', 'combosUnknown', 'byOddsBucket', 'byCat'].includes(k)), []);
  assert.ok(page.includes('Maker take ' + U.fmtPct(-R.overall.roi * 100, { sign: true, dp: 1 })), 'the bettors\' result turned round'); assert.match(page, /the other side of the same bets/);
});

test('a maker\'s history in its file: every bet it took, one point per UTC day; a bettor\'s keeps each settlement', () => {
  const M = roleHistory(listed.concat(more), [], MAKER, true), B = roleHistory(listed.filter((n) => n.predictor === ME), [], ME, false);
  assert.ok(M.curve.every(([s]) => s % 86400 === 0)); assert.equal(M.curve.length, 6, 'the day before the first result, then the five days with one'); assert.equal(M.curve[0][1], 0);
  assert.deepEqual(M.curve.map((p) => p[1]), [0, 100, 40, 75, -1139.56, -1159.56]); assert.equal(M.daily.reduce((x, d) => x + d[1], 0).toFixed(2), '1563.56');
  assert.equal(B.curve.length, 4); assert.ok(B.curve.slice(1).every(([s]) => s % 86400 !== 0), 'the instants of the verdicts'); assert.equal(B.curve[3][1], -50 + 60 - 30);
  assert.equal(roleHistory([listed[5]], [], MAKER, true).curve, undefined, 'nothing decided yet: no curve');
});

test('claimable positions on picks that no listed prediction is on are known, so no file names them', () => {
  assert.deepEqual(Array.from(unlistedPicks(listed, more)).sort(), ['pc-x', 'pc-y', 'pc-z']);
  assert.deepEqual(Array.from(unlistedPicks(listed.concat(pred('h', 1, 5, 5, LOST, { pc: 'PC-X' })), more)).sort(), ['pc-y', 'pc-z'], 'a pick a listed bet is on too stays');
});
