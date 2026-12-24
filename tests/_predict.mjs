// The Predict pages for their tests: js/pages/predict.js and the readers behind it on the stand-in page (tests/_dom.mjs),
// predictions to put on them, and a page opened the way the router opens it. The clock stands at NOW until a test moves
// it, nothing reaches the network, and a chart is not drawn: drawn keeps what each one was given.
import { mock } from 'node:test';
import assert from 'node:assert/strict';
import { page as dom, fire } from './_dom.mjs';
import { load } from './_load.mjs';

export const DAY = 86400000, NOW = Date.UTC(2026, 11, 24, 12), WON = 'PREDICTOR_WINS', LOST = 'COUNTERPARTY_WINS';
export const tab = dom();
mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: NOW });   // (before the scripts: the ages keep a timer of their own)
globalThis.requestAnimationFrame = (f) => { queueMicrotask(f); return 0; }; globalThis.history = { replaceState() {}, pushState() {} };
// (what these pages use of a document beyond the stand-in's own)
const E = tab.document.body.constructor; E.prototype.prepend = function (...c) { for (const x of c.reverse()) this.insertBefore(x, this.firstChild); }; Object.defineProperty(E.prototype, 'parentElement', { get() { return this.parentNode; } });
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
globalThis.fetch = async (url) => { throw new TypeError('no network in a test: ' + url); };
export const drawn = [];
export const MD = load(['js/util.js', 'js/router.js', 'js/api.js', 'js/ui.js']);
const draw = (kind) => (canvas, ...a) => { drawn.push({ kind, args: a, o: a[a.length - 1] }); };
MD.charts = new Proxy({}, { get: (_, kind) => (kind === 'colors' ? () => ({ accent: 'accent', amber: 'amber', green: 'green', red: 'red' }) : draw(kind)) }); MD.setTopbar = () => {};
load(['js/predict/api.js', 'js/predict/analytics.js', 'js/predict/wallets.js', 'js/predict/resolution.js', 'js/cards.js', 'js/pages/predict.js']);
export const { predict: P, util: U } = MD;
P.live = async () => false; P.wallets.ownerOf = async () => null;

export const wallet = (c) => '0x' + String(c).padStart(2, '0').repeat(20);
export const ME = wallet('a1'), OTHER = wallet('b2'), MAKER = wallet('c3');
const wei = (x) => (BigInt(Math.round(x * 1e6)) * 1000000000000n).toString(), iso = (t) => new Date(t).toISOString();
/** A prediction as the API gives it, placed at t: verdict WON or LOST once decided (at, a few hours later), claimed or
 *  not; pc names its pick configuration, legs its questions (one by default, on the bettor's side) */
export const raw = (id, { t = NOW - 5 * DAY, stake = 100, cp = 100, verdict = null, at = t + 6 * 3600000, claimed = !!verdict, predictor = ME, counterparty = MAKER, pc = 'pc-' + id, cat = 'Crypto', legs = [{}] } = {}) => ({
  predictionId: id, predictor, counterparty, predictorCollateral: wei(stake), counterpartyCollateral: wei(cp), predictorToken: 'tp-' + pc, counterpartyToken: 'tc-' + pc, createdAt: iso(t), settled: !!verdict && claimed, result: verdict && claimed ? verdict : null, settledAt: verdict && claimed ? iso(at) : null,
  pickConfig: { pickConfigId: pc, resolved: !!verdict, result: verdict, picks: legs.map((k, i) => ({ conditionId: k.id || 'c-' + pc + '-' + i, predictedOutcome: k.yes === false ? 'NO' : 'YES', condition: Object.assign({ question: k.q || 'Question ' + id + '?', endTime: Math.floor((verdict ? at : NOW + 30 * DAY) / 1000), settled: !!verdict, settledAt: verdict ? Math.floor(at / 1000) : null, resolvedToYes: verdict ? (verdict === WON) !== (k.yes === false) : null, category: { name: cat, slug: cat.toLowerCase() } }, k.c) })) } });
export const pred = (id, o) => P.norm(raw(id, o));
export const json = (x) => JSON.parse(JSON.stringify(x));

// the reads settle in promises only: let them run, on the test's own clock
export const settle = async () => { for (let i = 0; i < 25; i++) await new Promise((r) => setImmediate(r)); };
/** The clock moves on by so many seconds, one at a time, and what waited for it runs */
export const seconds = async (n) => { for (let i = 0; i < n; i++) { mock.timers.tick(1000); await new Promise((r) => setImmediate(r)); } await settle(); };

/** What a reader finds in an element: its text, a tile by its label ({ el, v, cls, sub, title }), a table by one of its
 *  column heads ({ rows, col(label): the cells under it, cell(label, address): the one in that wallet's row }), and its
 *  buttons */
export const reader = (root) => ({
  root, text: () => root.textContent, titles: () => root.querySelectorAll('[title]').map((e) => e.title).join('\n'),
  tile: (label) => { const el = root.querySelectorAll('.stat').find((s) => s.querySelector('.k').textContent === label); if (!el) return null; const v = el.querySelector('.v'), sub = el.querySelector('.sub'); return { el, v: v.textContent, cls: v.className.split(' ').filter((c) => c && c !== 'v').join(' '), sub: sub ? sub.textContent : '', title: v.querySelectorAll('[title]').concat(sub ? sub.querySelectorAll('[title]') : []).map((e) => e.title)[0] || '' }; },
  table: (head) => {
    const el = root.querySelectorAll('table').find((t) => t.querySelectorAll('th').some((x) => x.textContent === head)); assert.ok(el, 'a table with a column "' + head + '"');
    const heads = el.querySelectorAll('th').map((x) => x.textContent), rows = el.querySelectorAll('tbody tr').filter((r) => !r.classList.contains('empty') && !r.classList.contains('group'));
    return { el, rows, col: (label) => rows.map((r) => r.children[heads.indexOf(label)]), cell: (label, address) => rows.find((r) => r.querySelectorAll('a.addr').some((a) => a.title === address)).children[heads.indexOf(label)], sort: (label) => el.querySelectorAll('th').find((x) => x.textContent === label).click() };
  },
  button: (label) => { const b = root.querySelectorAll('button').find((x) => x.textContent.startsWith(label)); assert.ok(b, 'a button "' + label + '"'); return b; },
  press(label) { this.button(label).click(); },
});
/** A Predict page, opened: the reader of it, and close() to leave it. An error it logged fails the test. */
export const open = async (path, params = {}) => {
  const root = tab.document.createElement('div'), left = new AbortController(), ends = [], said = [], err = console.error; tab.document.body.appendChild(root); drawn.length = 0;
  console.error = (e) => { said.push(e); };
  try { await MD.router.pages.predict.mount(root, { path, params }, { signal: left.signal, onCleanup: (f) => ends.push(f) }); await settle(); } finally { console.error = err; }
  if (said.length) throw said[0];
  return Object.assign(reader(root), { close() { left.abort(); ends.forEach((f) => f()); root.remove(); } });
};
export { fire };
