
// The live redraw (js/util.js, U.replaceLive): a table drawn again on every tick changes only where it differs. Its rows,
// links and buttons stay the same elements, whatever the pointer or the focus is doing, and act on the newest data; what
// the reader has in hand (a pressed row, a selected text) is not moved or rewritten; and a feed, whose rows move, holds
// still under the pointer and says from when it is. (A table stood still for as long as the mouse lay on it.)
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { page, fire } from './_dom.mjs';
import { load } from './_load.mjs';

const tab = page(), document = tab.document; mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: Date.UTC(2026, 11, 29, 14, 3, 22) });
const MD = load(['js/util.js', 'js/ui.js']), U = MD.util, UI = MD.ui, h = U.h, ms = (n) => mock.timers.tick(n);

// the reader: where the pointer is (one that can hover), and what text is selected
const E = Object.getPrototypeOf(document.createElement('div')); let sel = null;
globalThis.matchMedia = (q) => ({ matches: q === '(hover: hover)', addEventListener() {}, removeEventListener() {} }); document.getSelection = () => sel;
const pointer = (el) => { tab.pointer(el); ms(1); }, inOrder = (n) => [n].concat(...(n.childNodes || []).map(inOrder));
const range = (a, b) => ({ startContainer: a, endContainer: b, intersectsNode(n) { const all = inOrder(document.body), i = all.indexOf(n); return n.contains(a) || n.contains(b) || (i > all.indexOf(a) && i < all.indexOf(b)); } });
const select = (a, b = a) => { sel = a ? { isCollapsed: false, rangeCount: 1, getRangeAt: () => range(a, b) } : null; fire(document, 'selectionchange'); ms(1); };
const press = (el) => fire(el, 'pointerdown'), release = (el) => { fire(el, 'pointerup'); };

const box = (cls = '') => document.body.appendChild(h('div', { class: cls }));
const html = (n) => (n.nodeType === 3 ? n.data : `<${n.tagName}${n.attributes.map(({ name, value }) => ` ${name}="${value}"`).sort().join('')}>${n.childNodes.map(html).join('')}</>`);
const inside = (el) => el.childNodes.map(html).join('');
// a table as the pages build them: rows known by their market, a link and a button in a cell, a row that opens something
const opened = [];
const table = (rows, o = {}) => UI.table(Object.assign({ rowKey: (r) => r.id, rows, onRow: (r) => opened.push(r.id + ' at ' + r.px), cols: [
  { key: 'm', label: 'Market', render: (r) => h('div', h('a', { href: '#/m/' + r.id + '/' + r.px, onclick: (e) => { e.preventDefault(); opened.push('link ' + r.px); } }, r.id), r.chip ? UI.chip(r.chip) : null) },
  { key: 'px', label: 'Price', num: true, render: (r) => h('span', { title: 'at ' + r.px, style: { width: r.px + 'px' } }, String(r.px)) },
  { key: 'chg', label: '24h', num: true, render: (r) => h('span', { class: r.chg < 0 ? 'neg' : 'pos' }, r.chg + '%') },
  { key: 'do', label: '', render: (r) => h('button', { 'aria-label': 'Watch ' + r.id, onclick: () => opened.push('button ' + r.px) }, 'Watch') } ] }, o));
const data = (n, ids = ['BTC', 'ETH', 'XAU', 'SPY']) => ids.map((id, i) => ({ id, px: 100 * (i + 1) + n, chg: 1 + i }));
const row = (el, id) => el.querySelectorAll('tr').find((r) => r.textContent.startsWith(id));

test('a pointer resting on a live table: every price goes on under it, and so do the row, its tooltip and what a click on it does', () => {
  const el = box(); U.replaceLive(el, table(data(0))); const eth = row(el, 'ETH'), cell = eth.querySelectorAll('td')[1].firstChild; pointer(cell); assert.ok(el.matches(':hover'));
  const seen = []; for (let i = 1; i <= 5; i++) { ms(1500); U.replaceLive(el, table(data(i))); seen.push(el.querySelectorAll('tbody tr').map((r) => r.querySelectorAll('td')[1].textContent).join(' ')); }
  assert.deepEqual(seen, [1, 2, 3, 4, 5].map((i) => `${100 + i} ${200 + i} ${300 + i} ${400 + i}`));
  assert.ok(cell.isConnected && row(el, 'ETH') === eth, 'what lies under the pointer stays there'); assert.equal(cell.title, 'at 200', 'its tooltip, being read, does not close');
  opened.length = 0; press(cell); release(cell); cell.click(); assert.deepEqual(opened, ['ETH at 205']);
  pointer(null); U.replaceLive(el, table(data(6))); assert.equal(cell.title, 'at 206'); ms(60);
  // the same with the keyboard: the focus in a row holds nothing back and does not move
  tab.byKeys(true); eth.focus(); U.replaceLive(el, table(data(7))); assert.equal(document.activeElement, eth); assert.match(eth.textContent, /207/); eth.blur(); tab.byKeys(false); el.remove();
});

test('twenty ticks of a live table: the rows, links and buttons are the same elements, nothing is taken out or put in, and it reads as if drawn anew', () => {
  const el = box(), again = box(); U.replaceLive(el, table(data(0))); const were = el.querySelectorAll('tr, td, a, button, span');
  let moves = 0; const { insertBefore, removeChild } = E; Object.assign(E, { insertBefore(...a) { if (el.contains(this)) moves++; return insertBefore.apply(this, a); }, removeChild(...a) { if (el.contains(this)) moves++; return removeChild.apply(this, a); } });
  for (let i = 1; i <= 20; i++) { U.replaceLive(el, table(data(i))); U.replace(again, table(data(i))); assert.equal(inside(el), inside(again), 'tick ' + i); }
  Object.assign(E, { insertBefore, removeChild }); assert.equal(moves, 0);
  assert.deepEqual(el.querySelectorAll('tr, td, a, button, span').map((x, i) => x === were[i]), were.map(() => true));
  // a figure that changes its colour, a chip that comes and goes, rows that come, go and change places
  const rows = data(30); rows[1].chg = -2; rows[2].chip = 'closed'; const [btc, eth] = [row(el, 'BTC'), row(el, 'ETH')];
  for (const list of [rows, rows.slice(1), [rows[2], rows[1], { id: 'DOGE', px: 1, chg: 0 }, rows[3], rows[0]], rows, []]) { U.replaceLive(el, table(list)); U.replace(again, table(list)); assert.equal(inside(el), inside(again)); }
  U.replaceLive(el, table(rows)); assert.notEqual(row(el, 'BTC'), btc, 'a row that had gone is a new one'); assert.equal(eth.isConnected, false);
  el.remove(); again.remove();
});

test('a row that comes or goes moves no other; in another order all of them go in again', () => {
  // (the browser holds the view by a row that stays where it is in the page: with the others moved around it, a page scrolled into the table jumped after it)
  const el = box(); U.replaceLive(el, table(data(0))); const put = [], ids = () => put.splice(0).map((r) => r.textContent.slice(0, 3)).join(' '); const { insertBefore } = E;
  E.insertBefore = function (c, at) { if (this.tagName === 'TBODY' && el.contains(this)) put.push(c); return insertBefore.call(this, c, at); };
  try {
    U.replaceLive(el, table(data(1, ['BTC', 'NEW', 'XAU', 'SPY']))); assert.equal(ids(), 'NEW'); U.replaceLive(el, table(data(2, ['BTC', 'NEW', 'XAU']))); assert.equal(ids(), '');
    U.replaceLive(el, table(data(3, ['XAU', 'NEW', 'BTC']))); assert.equal(ids(), 'XAU NEW BTC'); U.replaceLive(el, table(data(4, ['BTC', 'SPY', 'XAU', 'NEW']))); assert.equal(ids(), 'BTC XAU NEW SPY');
  } finally { E.insertBefore = insertBefore; }
  assert.equal(el.querySelectorAll('td a').map((a) => a.textContent).join(' '), 'BTC SPY XAU NEW'); el.remove();
});

test('whatever a page draws, what stands there afterwards is what a full redraw gives', () => {
  let seed = 7; const r = (n) => { seed = (seed * 16807) % 2147483647; return seed % n; };
  const some = (depth) => Array.from({ length: r(5) }, () => { const k = r(6);
    if (k === 0) return ['', 'a', 'text ' + r(9)][r(3)]; if (k === 1) return null; if (k === 2) return UI.empty('Nothing ' + r(3)); if (k === 3) return UI.error('HTTP ' + r(2), r(2) ? () => {} : null);
    return h(['div', 'span', 'a', 'div.it', 'span.x'][r(5)], { class: ['', 'pos', 'neg big'][r(3)], title: r(2) ? 't' + r(4) : null, hidden: !r(4), tabindex: r(3) ? null : 0, style: r(2) ? { width: r(5) + 'px' } : null, dataset: r(3) ? {} : { focusKey: 'k' + r(6) }, onclick: r(2) ? () => {} : null }, depth ? some(depth - 1) : 'end ' + r(5)); });
  const el = box(), again = box();
  for (let i = 0; i < 400; i++) { const at = seed; U.replaceLive(el, some(3)); seed = at; const failed = document.querySelectorAll('.error'); U.replace(again, some(3)); const role = (s) => s.replace(/ role="alert"/g, ''); assert.equal(role(inside(el)), role(inside(again)), 'drawing ' + i + ', ' + failed.length); }
  el.remove(); again.remove();
});

test('a click on a row that stayed, on a link or a button in it, and Enter act on the newest figures; a row that opens nothing any more is a plain one', () => {
  const el = box(); U.replaceLive(el, table(data(0))); for (const n of [1, 2]) U.replaceLive(el, table(data(n))); opened.length = 0;
  const btc = row(el, 'BTC'); btc.querySelectorAll('td')[1].click(); btc.querySelector('a').click(); btc.querySelector('button').click(); fire(btc, 'keydown', { key: 'Enter' }); fire(btc.querySelector('a'), 'keydown', { key: 'Enter' });
  assert.deepEqual(opened, ['BTC at 102', 'link 102', 'button 102', 'BTC at 102'], 'each once, with the price it shows'); assert.equal(btc.querySelector('a').getAttribute('href'), '#/m/BTC/102');
  U.replaceLive(el, table(data(3), { canRow: (r) => r.id !== 'BTC' })); assert.equal(row(el, 'BTC'), btc); opened.length = 0; btc.querySelectorAll('td')[1].click(); row(el, 'ETH').querySelectorAll('td')[1].click(); assert.deepEqual(opened, ['ETH at 203']);
  U.replaceLive(el, table(data(4))); btc.querySelectorAll('td')[1].click(); assert.deepEqual(opened, ['ETH at 203', 'BTC at 104']);
  // two handlers for one event on one element both stay, once each, however often it is drawn again
  const both = () => { const b = h('button', { onclick: () => opened.push('one') }, 'x'); return U.hear(b, 'click', () => opened.push('two')); };
  opened.length = 0; for (let i = 0; i < 4; i++) U.replaceLive(el, both()); el.firstChild.click(); assert.deepEqual(opened, ['one', 'two']);
  // an age keeps running from the newest moment
  U.replaceLive(el, U.agoEl(Date.now() - 60000)); const age = el.firstChild, t = Date.now(); U.replaceLive(el, U.agoEl(t)); assert.equal(el.firstChild, age); assert.equal(age.__t, t); el.remove();
});

test('a button, a link or a field in a cell that has the focus or is pressed outlives the tick that changes its row', () => {
  const el = box(), field = (n) => h('div', h('b', String(n)), h('input', { 'aria-label': 'Size', value: 'from ' + n }), h('select', { 'aria-label': 'Side' }, ['buy', 'sell'].map((x) => h('option', { value: x }, x))));
  for (const what of ['button', 'a']) {
    U.replaceLive(el, table(data(0))); const c = row(el, 'ETH').querySelector(what); c.focus(); tab.byKeys(true);
    for (let i = 1; i < 6; i++) { const list = data(i); list[1].chg = i % 2 ? -1 : 1; U.replaceLive(el, table(list)); assert.equal(row(el, 'ETH').querySelector(what), c); assert.equal(document.activeElement, c, 'the focus stays'); assert.match(row(el, 'ETH').textContent, new RegExp(String(200 + i)), 'and the figures go on'); }
    // pressed as its own row, and another one, change: the click lands on it, with the newest figure
    opened.length = 0; press(c); const list = data(9); list[1].chip = 'closed'; U.replaceLive(el, table(list)); assert.ok(c.isConnected); assert.match(row(el, 'ETH').textContent, /209/); release(c); c.click(); assert.deepEqual(opened, [(what === 'a' ? 'link ' : 'button ') + 209]); ms(60);
    // its row changes places: the focus goes with it
    U.replaceLive(el, table(data(10, ['ETH', 'BTC']))); assert.equal(document.activeElement.textContent, c.textContent); assert.ok(row(el, 'ETH').contains(document.activeElement)); document.activeElement.blur(); tab.byKeys(false);
  }
  // what is being typed stays; a field left alone takes the new value
  U.replaceNow(el, field(1)); const [input] = el.querySelectorAll('input'); input.focus(); input.value = '12.5'; U.replaceLive(el, field(2)); assert.equal(el.querySelector('input'), input); assert.equal(input.value, '12.5'); assert.equal(el.querySelector('b').textContent, '2');
  input.blur(); U.replaceLive(el, field(3)); assert.equal(input.value, 'from 3'); el.remove();
});

test('rows change places only once the button is up and nothing in them is selected; their figures go on meanwhile', () => {
  const el = box(), ids = () => el.querySelectorAll('td a').map((a) => a.textContent).join(' '), px = (id) => row(el, id).querySelectorAll('td')[1].textContent; U.replaceLive(el, table(data(0)));
  const eth = row(el, 'ETH').querySelectorAll('td')[1]; press(eth); U.replaceLive(el, table(data(1, ['XAU', 'ETH', 'BTC']))); assert.equal(ids(), 'BTC ETH XAU SPY'); assert.equal(px('ETH'), '201'); assert.equal(px('BTC'), '301');
  opened.length = 0; release(eth); eth.click(); assert.deepEqual(opened, ['ETH at 201'], 'the click finds the row it was meant for'); assert.equal(ids(), 'BTC ETH XAU SPY'); ms(60); assert.equal(ids(), 'XAU ETH BTC', 'and then the order is the new one, without waiting for the next tick');
  // a press that became a scroll, and one of the other mouse button, hold nothing
  press(eth); fire(eth, 'pointercancel'); ms(60); U.replaceLive(el, table(data(2, ['ETH', 'XAU', 'BTC']))); assert.equal(ids(), 'ETH XAU BTC'); fire(eth, 'pointerdown', { button: 2 }); U.replaceLive(el, table(data(2))); assert.equal(ids(), 'BTC ETH XAU SPY');
  // a selected price is not rewritten under the reader; the others are, and once it is let go so is it
  const text = row(el, 'BTC').querySelectorAll('td')[1].firstChild.firstChild; select(text); U.replaceLive(el, table(data(5, ['SPY', 'BTC']))); assert.equal(text.data, '102'); assert.equal(ids(), 'BTC ETH XAU SPY'); assert.equal(px('SPY'), '105');
  U.replaceLive(el, table(data(6, ['SPY', 'BTC']))); assert.equal(text.data, '102'); assert.equal(px('SPY'), '106'); select(null); assert.equal(ids(), 'SPY BTC'); assert.equal(px('BTC'), '206'); assert.ok(text.isConnected);
  select(text); U.replaceLive(el, table(data(7, ['SPY', 'BTC']))); assert.equal(px('BTC'), '206'); assert.equal(px('SPY'), '107'); select(null); assert.equal(px('BTC'), '207', 'a figure alone waits the same way');
  // rows selected to be copied: all that is marked is of one moment, what lies between its ends too
  U.replaceLive(el, table(data(8))); const cells = () => el.querySelectorAll('td').map((c) => c.textContent).filter((t) => /^\d+$/.test(t)).join(' '), figure = (id) => row(el, id).querySelectorAll('td')[1].firstChild.firstChild;
  select(figure('BTC'), figure('XAU')); U.replaceLive(el, table(data(9))); assert.equal(cells(), '108 208 308 409'); select(null); assert.equal(cells(), '109 209 309 409');
  // the whole page selected (Ctrl+A) holds nothing
  select(document.body); U.replaceLive(el, table(data(8, ['SPY', 'BTC']))); assert.equal(ids(), 'SPY BTC'); select(null);
  // a button let go where the page does not hear it (outside the window): the next move of the mouse tells
  U.replaceNow(el, table(data(0))); press(row(el, 'ETH')); U.replaceLive(el, table(data(1, ['ETH', 'BTC']))); assert.equal(ids(), 'BTC ETH XAU SPY'); fire(row(el, 'XAU'), 'mouseleave', { buttons: 1 }); ms(1); assert.equal(ids(), 'BTC ETH XAU SPY', 'still down'); fire(row(el, 'XAU'), 'mouseleave', { buttons: 0 }); ms(1); assert.equal(ids(), 'ETH BTC'); el.remove();
});

const item = (n) => h('div.it', { dataset: { focusKey: 'trade:' + n }, tabindex: 0, onclick: () => opened.push('trade ' + n) }, 'trade ' + n);
const feed = (cls = 'feed pause-hover') => { const el = h('div', { class: cls }), head = h('div.card-head', h('h2', 'Trades')); const card = document.body.appendChild(h('div.card', head, h('div.feed-fill', el))); return { el, head, card, draw: (...n) => U.replaceLive(el, n.map(item)), text: () => el.children.map((x) => x.textContent).join(', ') }; };

test('a feed holds still under the pointer or the keyboard\'s focus, says since when, and catches up at once', () => {
  const f = feed(); f.draw(2, 1); const [two] = f.el.children; ms(5000);
  pointer(two); assert.equal(f.head.dataset.paused, undefined, 'nothing has come yet: what it shows is all there is');
  ms(5000); f.draw(3, 2, 1); assert.equal(f.text(), 'trade 2, trade 1'); const at = U.fmtTime(Date.now()); assert.match(at, /^\d\d:\d\d:\d\d$/); assert.equal(f.head.dataset.paused, 'paused, as of ' + at);
  ms(8000); f.draw(4, 3, 2, 1); assert.equal(f.head.dataset.paused, 'paused, as of ' + at, 'the time is that of the rows it shows');
  pointer(document.body); assert.equal(f.text(), 'trade 4, trade 3, trade 2, trade 1'); assert.equal(f.head.dataset.paused, undefined); assert.equal(f.el.children[2], two, 'the rows that stood there are the same');
  // by the keyboard: held while the focus is in it, not by a row that was clicked with the mouse
  two.focus(); f.draw(5, 4, 3, 2, 1); assert.match(f.text(), /^trade 5/); tab.byKeys(true); f.draw(6, 5, 4); assert.match(f.text(), /^trade 5/); assert.ok(f.head.dataset.paused); document.activeElement.blur(); fire(two, 'focusout'); ms(1); assert.equal(f.text(), 'trade 6, trade 5, trade 4'); assert.equal(f.head.dataset.paused, undefined); tab.byKeys(false);
  // where the pointer cannot hover (a phone keeps :hover after a tap) it goes on; and a feed that shows only a note waits for nothing
  const mq = globalThis.matchMedia; globalThis.matchMedia = () => ({ matches: false }); tab.pointer(f.el); f.draw(7, 6); assert.equal(f.text(), 'trade 7, trade 6'); globalThis.matchMedia = mq;
  for (const note of [UI.loading('Loading trades…'), UI.empty('No trades yet'), UI.error('HTTP 503', () => {})]) { U.replace(f.el, note); tab.pointer(note); f.draw(8); assert.equal(f.text(), 'trade 8'); }
  // a selected text in it holds its rows too, and it says so as well
  pointer(null); select(f.el.children[0].firstChild); f.draw(9, 8); assert.equal(f.text(), 'trade 8'); assert.ok(f.head.dataset.paused); select(null); assert.equal(f.text(), 'trade 9, trade 8'); assert.equal(f.head.dataset.paused, undefined); f.card.remove();
});

test('a browser that does not know :focus-visible: a feed with the focus in it holds still, and nothing stops with an error', () => {
  const f = feed(); f.draw(2, 1); const [two] = f.el.children, { matches } = two; two.matches = function (s) { if (/focus-visible/.test(s)) throw new SyntaxError(s); return matches.call(this, s); };
  two.focus(); f.draw(3, 2, 1); assert.equal(f.text(), 'trade 2, trade 1'); two.blur(); fire(two, 'focusout'); ms(1); assert.equal(f.text(), 'trade 3, trade 2, trade 1'); f.card.remove();
});

test('what the visitor chose shows at once; it, or another market\'s loading note, ends what waited; a page that was left is forgotten', () => {
  const f = feed(); f.draw(2, 1); pointer(f.el.children[0]); f.draw(3, 2, 1); assert.ok(f.head.dataset.paused);
  U.replaceNow(f.el, item(9)); assert.equal(f.text(), 'trade 9'); assert.equal(f.head.dataset.paused, undefined); pointer(null); assert.equal(f.text(), 'trade 9', 'the older rows do not come back');
  pointer(f.el.children[0]); f.draw(10, 9); assert.ok(f.head.dataset.paused); U.replace(f.el, UI.loading('Loading trades…')); assert.equal(f.head.dataset.paused, undefined); pointer(null); assert.match(f.text(), /Loading trades/);
  U.replaceNow(f.el, item(1)); pointer(f.el.children[0]); f.draw(2, 1); assert.equal(f.el.__late.length, 1); f.card.remove(); tab.pointer(document.body); pointer(null); assert.equal(f.text(), 'trade 1'); assert.deepEqual(f.el.__late, []);
  // a pressed row does not hold back a sort
  const el = box(); U.replaceNow(el, table(data(0))); press(row(el, 'ETH')); U.replaceNow(el, table(data(0, ['SPY', 'ETH']))); assert.match(el.querySelectorAll('td a').map((a) => a.textContent).join(' '), /^SPY ETH$/); release(row(el, 'ETH')); ms(60); el.remove();
});

test('left as they are: a scrolling box\'s marks, an open explanation\'s name, and the title under the pointer until it moves on', () => {
  const el = box(); U.replaceLive(el, table(data(0))); const wrap = el.querySelector('.tbl-wrap'), cell = row(el, 'BTC').querySelectorAll('td')[1].firstChild, tr = row(el, 'BTC');
  wrap.classList.add('wide'); wrap.setAttribute('role', 'region'); wrap.scrollLeft = 40; tr.setAttribute('aria-describedby', 'opens-hint tip-box'); tab.pointer(cell);
  U.replaceLive(el, table(data(1))); assert.ok(wrap.isConnected && wrap.classList.contains('wide')); assert.equal(wrap.getAttribute('role'), 'region'); assert.equal(wrap.scrollLeft, 40); assert.equal(tr.getAttribute('aria-describedby'), 'opens-hint tip-box');
  assert.equal(cell.textContent, '101'); assert.equal(cell.title, 'at 100', 'a tooltip being read does not close'); tab.pointer(null); U.replaceLive(el, table(data(2))); assert.equal(cell.title, 'at 102');
  // (where nothing can hover, a phone, the tapped cell's text for its next tap is the newest)
  const mq = globalThis.matchMedia; globalThis.matchMedia = () => ({ matches: false }); tab.pointer(cell); U.replaceLive(el, table(data(3))); assert.equal(cell.title, 'at 103'); globalThis.matchMedia = mq; tab.pointer(null);
  // a chart known by a key keeps its drawing and what was written on it; without one the canvas just made takes the place, for that is the one the page draws on
  const chart = (focusKey) => h('canvas.spark', { width: 110, 'aria-label': 'BTC, price', dataset: focusKey ? { focusKey } : {} }); U.replaceNow(el, chart('spark:BTC')); const cv = el.firstChild; cv.setAttribute('aria-label', 'BTC, price. Last 100'); U.replaceLive(el, chart('spark:BTC')); assert.equal(el.firstChild, cv); assert.equal(cv.getAttribute('aria-label'), 'BTC, price. Last 100');
  const next = chart(); U.replaceLive(el, next); assert.equal(el.firstChild, next); const last = chart(); U.replaceLive(el, last); assert.equal(el.firstChild, last); assert.equal(el.childNodes.length, 1); el.remove();
});

test('a failure read again every minute is said once, and once more after a Retry; it does not turn into a table, nor a loading note into one', () => {
  const el = box(), fail = () => UI.error('The trades could not be read: HTTP 503', () => {}), said = () => el.querySelectorAll('[role="alert"]').length; U.replaceLive(el, fail()); const first = el.firstChild; assert.equal(said(), 1);
  const were = []; for (let i = 0; i < 4; i++) { const was = el.firstChild; U.replaceLive(el, fail()); if (said() && el.firstChild !== was) were.push(i); } assert.deepEqual(were, [], 'no new alert'); assert.equal(el.querySelectorAll('.error').length, 1);
  el.querySelector('button').click(); const before = el.firstChild; U.replaceLive(el, fail()); assert.equal(said(), 1); assert.notEqual(el.firstChild, before, 'said again: the visitor asked'); void first;
  const note = UI.loading('Loading trades…'); U.replaceNow(el, note); U.replaceLive(el, table(data(0))); assert.equal(note.isConnected, false); assert.ok(el.querySelector('table')); el.remove();
});

test('the pager keeps the keyboard\'s place through a page that loads, and passes it on at the last one', () => {
  const el = box(); let page = 1, loading = false; tab.byKeys(true); const f = (k) => el.querySelectorAll('button').find((b) => b.title === k);
  const draw = () => U.replaceNow(el, table(data(page)), UI.pager({ page, pageSize: 10, total: 30, onPage: (p) => { page = p; draw(); } })); draw(); f('Next').focus(); f('Next').click(); assert.equal(document.activeElement, f('Next')); assert.match(el.textContent, /Page 2 of 3/);
  f('Next').click(); assert.match(el.textContent, /Page 3 of 3/); assert.ok(f('Next').disabled); assert.equal(document.activeElement, f('First'), 'the first one that still works');
  // a list read page by page: its button is off while the page loads and has the focus again afterwards (the browser takes it meanwhile)
  const slow = () => U.replaceNow(el, table(data(page)), UI.cursorPager({ page, hasNext: true, count: 10, loading, onPrev() {}, onNext() { loading = true; page++; slow(); } })); page = 1; slow(); f('Next').focus(); f('Next').click(); assert.ok(f('Next').disabled); document.body.focus(); loading = false; slow(); assert.equal(document.activeElement, f('Next')); tab.byKeys(false); el.remove();
});
