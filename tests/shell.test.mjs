// The site's frame (js/app.js) around its real pages, on a stand-in page (tests/_dom.mjs) whose window can be as wide as a
// phone or a desktop: the name and the one heading of every page, a phone's bar and the search behind its magnifier, what a
// phone folds away behind one line, and an account's head; the tabs, the live trades and the charts for the keyboard and a
// screen reader. How it looks is not tested here (there is no layout).
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { page, fire } from './_dom.mjs';
import { load } from './_load.mjs';

const tab = page(), doc = tab.document; mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: Date.UTC(2026, 11, 24, 12) });
Object.assign(location, { hostname: 'localhost', href: 'http://localhost/', replace(u) { location.hash = u; } });
Object.assign(globalThis, { scrollTo() {}, requestAnimationFrame: (f) => setTimeout(f, 16), WebSocket: class { constructor() { this.readyState = 0; } send() {} close() {} } });
// who is told when an element changes its size (there is no layout here: a test says when one did)
const sized = new Map(); globalThis.ResizeObserver = class { constructor(fn) { this.fn = fn; } observe(el) { sized.set(el, this.fn); } unobserve() {} disconnect() {} };
// a window as wide as the test says (max-width queries only; no touch, no reduced motion)
let width = 1280; const lists = new Set();
globalThis.matchMedia = (q) => { const max = /max-width: (\d+)px/.exec(q), on = new Set(), m = { get matches() { return !!max && width <= Number(max[1]); }, addEventListener: (_, f) => on.add(f), removeEventListener: (_, f) => on.delete(f), on }; lists.add(m); return m; };
const wide = (w) => { const was = new Map([...lists].map((m) => [m, m.matches])); width = globalThis.innerWidth = w; for (const [m, x] of was) if (m.matches !== x) for (const f of [...m.on]) f({ matches: m.matches }); };
globalThis.getComputedStyle = (el) => ({ getPropertyValue: () => '', display: el && el.id === 'mini-search' && width <= 720 && !el.parentNode.classList.contains('finding') ? 'none' : 'flex' });   // (css: a phone's search field, away until it is asked for)

const MD = load([...readFileSync(new URL('../index.html', import.meta.url), 'utf8').matchAll(/<script(?: defer)? src="(js\/[^"?]+)"/g)].map((m) => m[1])), U = MD.util, UI = MD.ui, h = U.h;
const WALLET = '0x' + 'ab'.repeat(20), SID = '01a0b66f-1111-4222-8333-444455556666', ACCOUNT = `address=${WALLET}&sub=${SID}`;
// an exchange with one market and one account that is there and has nothing; the site's files are not there
const row = (x) => ({ data: [x], hasNext: false }), sub = { id: SID, account: WALLET, name: 'primary', createdAt: Date.UTC(2026, 9, 2, 8, 30), createdBlockNumber: 77 };
const CORE = { '/v1/product': row({ id: 'p1', ticker: 'BTCUSD', displayTicker: 'BTC-USD', status: 'ACTIVE', quoteTokenAddress: '0x1', tickSize: '0.1', lotSize: '0.001', maxLeverage: 10, volume24h: '1', openInterest: '1', takerFee: '0.0003', makerFee: '0', fundingRate1h: '0.00001' }), '/v1/token': row({ id: 'usd', address: '0x1', name: 'USD' }), '/v1/product/market-price': row({ productId: 'p1', oraclePrice: '100', bestBidPrice: '99', bestAskPrice: '101' }), '/v1/subaccount': row(sub), ['/v1/subaccount/' + SID]: sub, '/v1/subaccount/total-volume': { volumeUsd: '0' } };
globalThis.fetch = async (url) => {
  const path = /^https?:/.test(url) ? new URL(url).pathname.replace(/\/$/, '') : '', body = !path ? null : CORE[path] || (/graphql/.test(url) ? { data: {} } : { data: [], hasNext: false });
  return { ok: !!body, status: body ? 200 : 404, statusText: '', headers: { get: () => null }, text: async () => JSON.stringify(body || {}), json: async () => body || {}, arrayBuffer: async () => new ArrayBuffer(0) };
};
console.warn = () => {}; const err = console.error; console.error = (e) => { if (!(e instanceof MD.api.ApiError)) err(e); };

// index.html's frame, and the site started in it
const $ = (s) => doc.querySelector(s), rail = h('nav.rail#rail'), main = h('main.main#main', h('div#banner'), h('div.page.late', h('p', 'This page is taking long to start.'))), field = h('input', { type: 'text' });
field.select = () => {};
doc.body.appendChild(h('div.app', h('button.skip-link#skip-link'), rail, h('div.frame', h('header.topbar', h('a.brand', { href: '#/' }), h('div.grow#topbar-title'), h('form.search-mini#mini-search', field)), main)));
const settle = async (n = 6) => { for (let i = 0; i < n; i++) { mock.timers.tick(500); for (let k = 0; k < 4; k++) await new Promise((r) => setImmediate(r)); } };
const visit = async (hash) => { location.hash = hash; MD.router.dispatch(); await settle(); return main; };   // (not waited for: what a page waits for, the clock of the test brings)
fire(doc, 'DOMContentLoaded'); await settle();

const heads = () => doc.querySelectorAll('h1').map((x) => x.textContent), HEADS = {
  '#/': 'Explore Meridian account performance', '#/dashboard': 'Dashboard', '#/market': 'Markets', '#/market/btc-usd': 'Markets · BTC-USD', '#/market/none': 'Markets · NONE', '#/leaderboard': 'Leaderboard', '#/favorites': 'Favorites', '#/status': 'Is the data current?', '#/account': 'Account', '#/tax': 'Tax center', ['#/tax?' + ACCOUNT]: 'Tax center',
  '#/copytrade': 'Copy trading on Meridian', ['#/copytrade/sim?' + ACCOUNT]: 'Copy trading · Simulator', '#/copytrade/agent': /./, ['#/account?' + ACCOUNT]: /^Account 0xabab…abab$/, ['#/account?' + ACCOUNT + '&tab=live']: /^Account 0xabab…abab$/,
  '#/predict': 'Predict · Overview', '#/predict/bettors': 'Predict · Bettors', '#/predict/questions': 'Predict · Questions', '#/predict/makers': 'Predict · Market makers', '#/predict/vig': 'Predict · Vig & edge', ['#/predict/bettor?address=' + WALLET]: /^Predict bettor 0xabab…abab$/, ['#/predict/p/0x' + 'cd'.repeat(32)]: 'Predict · Slip', '#/notfound': 'Page not found' };

test('the sentence for a browser too old to read the scripts: shown by the stylesheet alone, also where less motion is asked for, and gone once they run', () => {
  assert.equal(main.querySelector('.late'), null); assert.ok(main.querySelector('.route'));
  assert.match(readFileSync(new URL('../css/app.css', import.meta.url), 'utf8'), /\n\.late \{ visibility: hidden; animation: late \d+s \d+s forwards !important; font-family: sans-serif; \}[^\n]*\s*@keyframes late \{ to \{ visibility: visible; \} \}/);
});

test('every page has one main heading, and it names the page: an account\'s and a bettor\'s with the wallet', async () => {
  wide(1280); const bad = [];
  for (const [hash, name] of Object.entries(HEADS)) { await visit(hash); const got = heads(); if (got.length !== 1 || !(name instanceof RegExp ? name.test(got[0]) : got[0] === name)) bad.push(hash.replace(ACCOUNT, '…') + ': ' + JSON.stringify(got)); }
  assert.deepEqual(bad, []);
  // on a phone the account's head stands in the page and the bar has the page's name: still one
  wide(390); try { for (const hash of ['#/account?' + ACCOUNT, '#/predict/bettor?address=' + WALLET]) { await visit(hash); assert.equal(heads().length, 1, hash); } } finally { wide(1280); }
});

test('a phone\'s top bar shows the page\'s name without the section it belongs to, which only a wide screen has room for', async () => {
  const title = $('#topbar-title'), short = () => { const c = title.querySelector('.title').cloneNode(true); c.querySelectorAll('.wide-only').forEach((x) => x.remove()); return c.textContent; };
  for (const [hash, name] of [['#/predict', 'Predict'], ['#/predict/vig', 'Vig & edge'], ['#/predict/makers', 'Market makers'], ['#/copytrade/sim?' + ACCOUNT, 'Simulator'], ['#/copytrade/agent', 'Copy agent'], ['#/tax', 'Tax center'], ['#/market/btc-usd', 'BTC-USD'], ['#/dashboard', 'Dashboard'], ['#/', 'Home']]) { await visit(hash); assert.equal(short(), name, hash); }
});

test('a page without an entry of its own in the sidebar marks the one it belongs to: a market\'s the Dashboard, the simulator Copy trading', async () => {
  for (const [hash, label] of [['#/dashboard', 'Dashboard'], ['#/market/btc-usd', 'Dashboard'], ['#/market', 'Dashboard'], ['#/leaderboard', 'Leaderboard'], ['#/copytrade/sim?' + ACCOUNT, 'Copy trading']]) { await visit(hash); assert.deepEqual(rail.querySelectorAll('a.nav').filter((a) => a.getAttribute('aria-current') === 'page').map((a) => a.dataset.label), [label], hash); }
});

test('a phone\'s bottom bar names its eight entries, each with a word of the name a screen reader says; More holds the others', async () => {
  await visit('#/'); const bar = rail.querySelectorAll('.bar-lbl').map((x) => [x.textContent, x.closest('a.nav, button').getAttribute('aria-label')]);
  assert.deepEqual(bar.map((x) => x[0]), ['Home', 'Dashboard', 'Leaderboard', 'Copy', 'Predict', 'Bettors', 'Questions', 'More']); for (const [word, said] of bar) assert.ok(said.includes(word), said + ' holds "' + word + '"');
  const more = $('#rail .more-btn'); more.click(); const menu = $('.more-menu'); assert.equal(more.getAttribute('aria-expanded'), 'true');
  const names = menu.querySelectorAll('.more-link').map((x) => x.textContent), inBar = new Set(rail.querySelectorAll('a.nav').filter((a) => a.querySelector('.bar-lbl')).map((a) => a.dataset.label));
  assert.deepEqual(rail.querySelectorAll('a.nav').map((a) => a.dataset.label).filter((l) => l && !inBar.has(l) && !names.includes(l)), [], 'every page is in the bar or in More'); assert.ok(names.includes('What the figures mean'));
  fire(menu, 'keydown', { key: 'Escape' }); assert.equal($('.more-menu'), null); assert.equal(doc.activeElement, more, 'the focus is back where it was');
});

test('the words of a phone\'s bottom bar, larger by the phone\'s own text size, are cut and push no entry off the screen; with room again they are whole', async () => {
  const words = rail.querySelectorAll('.bar-lbl'), tight = () => rail.classList.contains('tight'); let need = 360; assert.equal(words.length, 8); assert.ok([rail, ...words].every((w) => sized.has(w)), 'each is watched, and the bar for a phone that is turned');
  Object.defineProperty(rail, 'clientWidth', { configurable: true, get: () => 360 }); Object.defineProperty(rail, 'scrollWidth', { configurable: true, get: () => (tight() ? 360 : need) }); const now = async (n) => { need = n; sized.get(words[0])([]); await settle(1); };
  try { await now(360); assert.equal(tight(), false); await now(424); assert.equal(tight(), true); await now(424); assert.equal(tight(), true, 'asked again: still'); await now(360); assert.equal(tight(), false); } finally { delete rail.clientWidth; delete rail.scrollWidth; }
  const css = readFileSync(new URL('../css/app.css', import.meta.url), 'utf8'); assert.match(css, /\.rail\.tight \.more-btn \{ min-width: 0; \}/); assert.match(css, /\.rail\.tight \.bar-lbl \{ max-width: 100%; overflow: hidden; text-overflow: ellipsis;/);
});

test('the focus has a place when what it was on goes: after the definitions opened from More, past the end of that menu, and when the last favorite is removed', async () => {
  await visit('#/dashboard'); const more = $('#rail .more-btn'), open = () => { more.focus(); fire(more, 'keydown', { key: 'Enter' }); more.click(); return $('.more-menu'); };
  const entry = open().querySelectorAll('button').find((x) => x.textContent === 'What the figures mean'); entry.focus(); entry.click(); assert.ok($('.modal')); assert.equal($('.more-menu'), null); assert.ok($('.modal').contains(doc.activeElement));
  fire(doc.activeElement, 'keydown', { key: 'Escape' }); assert.equal($('.modal'), null); assert.equal(doc.activeElement, more, 'back on More');
  const links = open().querySelectorAll('.more-link'); fire(links[1], 'focusin'); assert.ok($('.more-menu'), 'moving within it'); fire(more, 'focusin'); assert.ok($('.more-menu'), 'and to its button'); fire($('#skip-link'), 'focusin'); assert.equal($('.more-menu'), null, 'left by way of the browser\'s bar'); assert.equal(more.getAttribute('aria-expanded'), 'false');
  for (const i of [1, 2]) U.favorites.add({ subaccountId: SID.slice(0, -1) + i, address: WALLET }); await visit('#/favorites'); const trash = () => main.querySelectorAll('button').filter((x) => /^Remove /.test(x.getAttribute('aria-label') || ''));
  const press = (b) => { b.focus(); b.click(); }; assert.equal(trash().length, 2); press(trash()[0]); assert.equal(doc.activeElement, trash()[0], 'the next one'); press(trash()[0]); assert.equal(trash().length, 0); assert.equal(doc.activeElement, main, 'no row left: the page');
});

test('a phone\'s search waits behind the magnifier: it opens over the bar with the focus in it, and the cross, Escape, a tap elsewhere, the focus going on and a page change put it away', async () => {
  wide(390); try {
    await visit('#/dashboard'); const bar = $('.topbar'), open = $('#find-open'), on = () => bar.classList.contains('finding') && open.getAttribute('aria-expanded') === 'true';
    assert.equal(on(), false); assert.match(open.getAttribute('aria-label'), /^Search by market, wallet address or subaccount ID$/);
    open.click(); assert.ok(on()); assert.equal(doc.activeElement, field); $('#find-close').click(); assert.equal(on(), false); assert.equal(doc.activeElement, open, 'the focus is back on the magnifier');
    open.click(); fire(field, 'keydown', { key: 'Escape' }); assert.equal(on(), false); assert.equal(doc.activeElement, open);
    open.click(); fire(main, 'pointerdown', { pointerType: 'touch' }); assert.equal(on(), false, 'a tap elsewhere'); open.click(); field.value = '0x12'; fire(main, 'pointerdown', { pointerType: 'touch' }); assert.ok(on(), 'not with something typed in');
    fire($('#find-close'), 'focusin'); assert.ok(on(), 'the focus moves within it'); fire(open, 'focusin'); assert.equal(on(), false, 'what lies under it has the focus and is seen'); assert.equal(field.value, '0x12', 'the words stay');
    field.value = ''; await visit('#/leaderboard'); assert.equal(on(), false, 'another page');
    fire(doc.body, 'keydown', { key: '/' }); assert.ok(on(), 'the "/" key of a keyboard at a narrow window'); assert.equal(doc.activeElement, field); $('#find-close').click();
    // a found account opens, and the bar is the page's again
    const find = MD.search; MD.search = async () => ({ ok: true }); try { open.click(); field.value = WALLET; fire($('#mini-search'), 'submit'); await settle(2); assert.equal(on(), false); assert.equal(field.value, ''); } finally { MD.search = find; }
    await visit('#/'); assert.equal(open.style.display, 'none', 'the home page has a search of its own');
  } finally { wide(1280); }
});

test('a long explanation stands behind one line on a phone: the line opens and closes it and says which, and nothing of it is left out', () => {
  const x = UI.explain([h('p', 'First.'), h('p', 'Second.')]), btn = x.querySelector('button'), body = x.querySelector('.ph-fold-body');
  assert.equal(btn.textContent, 'How this is worked out'); assert.equal(body.textContent, 'First.Second.'); assert.equal(btn.getAttribute('aria-expanded'), 'false'); assert.equal(x.classList.contains('open'), false);
  btn.click(); assert.ok(x.classList.contains('open')); assert.equal(btn.getAttribute('aria-expanded'), 'true'); btn.click(); assert.equal(x.classList.contains('open'), false); assert.equal(btn.getAttribute('aria-expanded'), 'false');
  assert.equal(UI.explain(h('p', 'x'), 'About').querySelector('button').textContent, 'About');
});

test('the pages whose explanations fold: the figures and what a reader must know stay outside', async () => {
  const folded = () => main.querySelectorAll('.ph-fold-body').map((x) => x.textContent).join('\n'), plain = () => { const c = main.cloneNode(true); c.querySelectorAll('.ph-fold-body').forEach((x) => x.remove()); return c.textContent; };
  await visit('#/copytrade'); assert.match(folded(), /Leaders are ranked the way the large exchanges rank/); assert.match(plain(), /Nothing on this page places orders/);
  await visit('#/tax'); assert.match(folded(), /Tax records for a Meridian wallet/); assert.match(plain(), /not advice/i);
  await visit('#/copytrade/sim?' + ACCOUNT); assert.match(folded(), /What a follower would have kept copying this account/); assert.match(plain(), /nothing here places orders/);
  await visit('#/status'); assert.match(folded(), /rebuilt by GitHub Actions every 30 minutes, the Predict one every 30 minutes on the site owner's computer/); assert.match(plain(), /Is the data current\?/);
});

test('an account on a phone: the figures come first and the refresh row after them, and since when it exists is among them', async () => {
  const order = () => ['Margin used', 'Auto-refresh', 'Cumulative'].map((t) => [main.textContent.indexOf(t), t]).sort((x, y) => x[0] - y[0]).map((x) => ({ 'Margin used': 'figures', 'Auto-refresh': 'refresh', Cumulative: 'chart' }[x[1]]));
  wide(390); try {
    await visit('#/account?' + ACCOUNT); assert.deepEqual(order(), ['figures', 'refresh', 'chart']);
    const k = main.querySelectorAll('.state-card .k.ph-only'); assert.deepEqual(k.map((x) => x.textContent), ['Account since']); assert.equal(k[0].nextSibling.textContent, 'Oct 2, 2026 UTC'); assert.match(k[0].title, /^Subaccount created 2026-10-02 08:30 UTC · created in Robinhood Chain block 77/);
    wide(1280); assert.deepEqual(order(), ['refresh', 'figures', 'chart'], 'the phone turned, or a window drawn wider'); wide(390); assert.deepEqual(order(), ['figures', 'refresh', 'chart']);
  } finally { wide(1280); }
});

test('a window that changes its size, as a phone\'s does when its keyboard opens, leaves the field typed in, and its focus, where they are', async () => {
  for (const [hash, w, find] of [['#/leaderboard', 390, '.lb-find input'], ['#/leaderboard', 1600, '.lb-find input'], ['#/account?' + ACCOUNT, 390, '.acct-head select'], ['#/account?' + ACCOUNT, 1280, '.acct-head select']]) {
    wide(w); try { await visit('#/'); await visit(hash); const el = $(find), at = hash.split('?')[0] + ' at ' + w; el.focus(); tab.resize(); assert.equal($(find), el, at); assert.equal(doc.activeElement, el, at); } finally { wide(1280); }
  }
});

test('an account\'s two bars of tabs: the arrow keys move along them, Enter opens the tab, and what it shows is named by it', async () => {
  await visit('#/account?' + ACCOUNT); const bars = main.querySelectorAll('[role="tablist"]'); assert.deepEqual(bars.map((b) => b.getAttribute('aria-label')), ['Account sections', 'Account tables']);
  for (const bar of bars) {
    const tabs = bar.querySelectorAll('[role="tab"]'), now = tabs.find((t) => t.getAttribute('aria-selected') === 'true'), panel = $('#' + now.getAttribute('aria-controls')); assert.equal(tabs.filter((t) => t.tabIndex === 0).length, 1); assert.equal(panel.getAttribute('role'), 'tabpanel'); assert.equal(panel.getAttribute('aria-labelledby'), now.id);
  }
  const tabs = bars[1].querySelectorAll('[role="tab"]'); tabs[0].focus(); fire(doc.activeElement, 'keydown', { key: 'ArrowRight' }); assert.equal(doc.activeElement, tabs[1]); tabs[1].click(); await settle(2); assert.equal(tabs[1].getAttribute('aria-selected'), 'true');
  const live = bars[0].querySelectorAll('[role="tab"]')[1]; live.click(); await settle(2); assert.equal(live.getAttribute('aria-selected'), 'true'); assert.match(location.hash, /tab=live/);
});

test('a trade on the Dashboard opens the account that took it from the keyboard too', async () => {
  const more = { '/v1/order/trade': { data: [{ id: 'tr1', createdAt: Date.now(), takerSide: 0, filled: '1', price: '100', takerOrderId: 'o1', makerOrderId: 'o2' }], hasNext: false }, '/v1/order/o1': { id: 'o1', subaccountId: SID }, '/v1/order/o2': { id: 'o2', subaccountId: 'maker' } };
  Object.assign(CORE, more); try {
    await visit('#/dashboard'); const row = main.querySelectorAll('.feed .it.click').find((x) => /BTC-USD/.test(x.textContent)); assert.ok(row); assert.equal(row.tabIndex, 0); assert.equal(row.dataset.focusKey, 'trade:tr1');
    fire(row.querySelector('a'), 'keydown', { key: 'Enter' }); assert.match(location.hash, /^#\/dashboard/, 'a link in it keeps its own key'); fire(row, 'keydown', { key: 'Enter' }); await settle(1); assert.match(location.hash, new RegExp('/account\\?.*sub=' + SID));
  } finally { for (const k of Object.keys(more)) delete CORE[k]; }
});

test('no page has a chart without a name', async () => {
  const bad = []; let n = 0;
  for (const hash of Object.keys(HEADS)) { await visit(hash); for (const c of main.querySelectorAll('canvas')) { n++; if (c.getAttribute('role') !== 'img' || !(c.getAttribute('aria-label') || '').trim()) bad.push(hash.replace(ACCOUNT, '…')); } }
  assert.deepEqual(bad, []); assert.ok(n >= 2, 'charts seen: ' + n);
});

test('a setting that draws the same page again, and a Retry, leave the keyboard on the control it was on; a control that is gone gives the focus to the page', async () => {
  await visit('#/tax?' + ACCOUNT); const year = () => main.querySelectorAll('select').find((s) => s.getAttribute('aria-label') === 'Fiscal year'), was = year(); assert.ok(was);
  was.focus(); fire(was, 'keydown', { key: 'ArrowDown' }); was.value = 'uk'; fire(was, 'change'); assert.match(location.hash, /fy=uk/); MD.router.dispatch(); await settle(2);
  assert.notEqual(year(), was); assert.equal(doc.activeElement, year(), 'the next arrow key goes on from here');
  // the same with the mouse: the page is drawn again and nothing is focused
  fire(year(), 'pointerdown', { pointerType: 'mouse' }); year().focus(); MD.router.setParams({ fy: 'au' }); MD.router.dispatch(); await settle(10); assert.equal(doc.activeElement, doc.body);
  const gone = h('button', 'Only here'); main.appendChild(gone); gone.focus(); fire(gone, 'keydown', { key: 'Enter' }); MD.router.reload(); await settle(1); assert.equal(doc.activeElement, doc.body); await settle(10); assert.equal(doc.activeElement, main);
});
