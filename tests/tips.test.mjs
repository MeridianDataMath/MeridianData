// Explanations without a mouse (js/tips.js): a finger's tap and hold, the keyboard's focus, a phone's rows without a header,
// and the list of a page's labels in the definitions dialog.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { page, fire } from './_dom.mjs';
import { load, root } from './_load.mjs';

// one clock for the whole file, moved on by the tests alone: a timer of one test (what is said to a screen reader waits for
// one) cannot run into the next
const { document } = page(); mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: Date.UTC(2026, 11, 24, 12) });
const withClock = (f) => f(async (ms) => { for (let t = 0; t < ms; t += 20) { mock.timers.tick(20); await new Promise((r) => setImmediate(r)); } });
const MD = load(['js/util.js', 'js/ui.js', 'js/tips.js']), UI = MD.ui, U = MD.util, h = U.h;
const main = h('main#main'); document.body.appendChild(main);
const put = (...kids) => { MD.tips.close(); U.replace(main, h('div.route', kids)); return main.firstChild; };
const said = () => { const b = document.querySelectorAll('.tip-box'); assert.ok(b.length < 2, 'one at a time'); return b[0] ? b[0].textContent : null; };
const FINGER = { pointerType: 'touch', clientX: 100, clientY: 300 };
/** A finger on an element for ms (a tap by default), then the click the browser sends when it lifts */
const touch = async (el, pass, ms = 60) => { fire(el, 'pointerdown', FINGER); if (pass) await pass(ms); const e = fire(el, 'pointerup', FINGER); if (!el.disabled) return fire(el, 'click', FINGER); return e; };

test('a tap on a label shows its explanation beside it; the next tap, scrolling, Escape and leaving the page close it', () => {
  const page = put(h('div.stat', h('div.k', h('span.lbl', { title: 'All pools together\nin USD' }, 'Equity')), h('div.v', '$5'))), lbl = page.querySelector('.lbl');
  touch(lbl); assert.equal(said(), 'All pools together\nin USD', 'line breaks kept'); const box = document.querySelector('.tip-box');
  assert.equal(box.getAttribute('role'), 'tooltip'); assert.equal(lbl.getAttribute('aria-describedby'), box.id, 'what it explains is described by it while it is open');
  touch(lbl); assert.equal(said(), null, 'the tap on the same label closes it and does not open it again'); assert.equal(lbl.hasAttribute('aria-describedby'), false);
  touch(lbl); touch(page.querySelector('.v')); assert.equal(said(), null, 'a tap elsewhere');
  touch(lbl); fire(main, 'scroll'); assert.equal(said(), null, 'scrolling'); touch(lbl); fire(h('div'), 'scroll'); assert.ok(said(), 'not the scrolling of something else (a tape)');
  fire(document.body, 'keydown', { key: 'Escape' }); assert.equal(said(), null, 'Escape'); touch(lbl); MD.tips.close(); assert.equal(said(), null, 'a page change (js/app.js onRoute)');
  fire(lbl, 'pointerdown', { pointerType: 'mouse' }); fire(lbl, 'click'); assert.equal(said(), null, 'a mouse has the tooltip itself');
});

/** A finger that taps, as far as the browser tells it for certain: the click is another matter */
const tapAt = (el, o) => { fire(el, 'pointerdown', { ...FINGER, ...o }); fire(el, 'pointerup', { ...FINGER, ...o }); };

test('the text opens as the finger lifts, whether or not the browser makes a click of the tap (an iPhone may not), and the click that follows is no second tap', () => withClock(async (pass) => {
  const did = [], page = put(h('span.lbl', { title: 'All pools' }, 'Equity'), h('button', { title: 'Copy it', onclick: () => did.push('button') }, 'x')), lbl = page.querySelector('.lbl'), btn = page.querySelector('button'), box = () => document.querySelector('.tip-box');
  tapAt(lbl); assert.equal(said(), 'All pools', 'no click came'); const first = box(); fire(lbl, 'click'); assert.equal(box(), first, 'the click of the same tap neither closes it nor opens it again');
  tapAt(lbl); assert.equal(said(), null, 'the next tap closes it'); fire(lbl, 'click'); assert.equal(said(), null);
  tapAt(lbl); assert.ok(said()); fire(btn, 'click', FINGER); assert.equal(said(), null, 'a browser gives a tap beside a button to the button: the text goes'); assert.deepEqual(did, ['button'], 'and the button acts');
  await pass(800); fire(lbl, 'click'); assert.equal(said(), 'All pools', 'a screen reader presses without a finger');
}));

test('a tap the browser gives to something beside the label that does nothing itself (the phone\'s bottom bar) shows the text under the finger', () => {
  const page = put(h('span.lbl', { title: 'All pools' }, 'Equity'), h('nav.rail', h('a', { href: '#/', title: 'Home page' }, 'Home'))), bar = page.querySelector('.rail'), was = document.elementFromPoint, asked = [];
  document.elementFromPoint = (x, y) => { asked.push([x, y]); return page.querySelector('.lbl'); };
  try { tapAt(bar); assert.equal(said(), 'All pools'); assert.deepEqual(asked, [[100, 300]]); tapAt(bar); assert.equal(said(), null, 'the next one closes it'); tapAt(page.querySelector('a')); assert.equal(said(), null, 'a link keeps its tap'); } finally { document.elementFromPoint = was; }
});

test('a finger that moves, rests on the words to select them, zooms with a second one or stops a page in motion is no tap', () => withClock(async (pass) => {
  const lbl = put(h('span.lbl', { title: 'All pools' }, 'Equity')).querySelector('.lbl'), none = (why) => assert.equal(said(), null, why), down = () => fire(lbl, 'pointerdown', FINGER), up = (o) => fire(lbl, 'pointerup', { ...FINGER, ...o });
  down(); fire(lbl, 'pointermove', { ...FINGER, clientY: 330 }); up({ clientY: 330 }); none('it moved'); down(); await pass(600); up(); none('a long press');
  down(); fire(main, 'pointerdown', { ...FINGER, isPrimary: false }); fire(main, 'pointerup', { ...FINGER, isPrimary: false }); up(); none('two fingers'); down(); fire(lbl, 'pointercancel', FINGER); none('the page scrolls');
  for (let i = 0; i < 6; i++) { fire(main, 'scroll'); await pass(20); } down(); up(); none('it stopped the page'); await pass(200); down(); up(); assert.equal(said(), 'All pools');
}));

test('a tap on the open text closes it, also when a hold opened it, and reaches nothing that lies beneath', () => withClock(async (pass) => {
  const did = [], page = put(h('span.lbl', { title: 'All pools' }, 'Equity'), h('button', { title: 'Copy it', onclick: () => did.push('button') }, 'x')), btn = page.querySelector('button'), box = () => document.querySelector('.tip-box');
  tapAt(page.querySelector('.lbl')); await pass(1000); tapAt(box()); assert.equal(said(), null); fire(btn, 'click', FINGER); assert.deepEqual(did, [], 'the click falls where the text was');
  await pass(800); fire(btn, 'pointerdown', FINGER); await pass(600); fire(btn, 'pointerup', FINGER); assert.equal(said(), 'Copy it'); await pass(1000); await touch(box()); assert.equal(said(), null, 'after a hold');
}));

test('a figure drawn again by the live data keeps its text open, and the next tap on it closes it; the same label in another row opens there', () => {
  const page = put(h('div.live', h('b.fig', { title: 'net $4.90' }, '$5')), h('i.one', { title: 'the limit' }, 'Price'), h('i.two', { title: 'the limit' }, 'Price')), live = page.querySelector('.live'), at = () => document.querySelector('[aria-describedby]');
  tapAt(live.querySelector('.fig')); U.replace(live, h('b.fig', { title: 'net $4.95' }, '$5')); assert.equal(said(), 'net $4.90'); tapAt(live.querySelector('.fig')); assert.equal(said(), null, 'closed, not opened with the next figure');
  tapAt(live.querySelector('.fig')); assert.equal(said(), 'net $4.95'); tapAt(page.querySelector('.one')); assert.equal(at(), page.querySelector('.one')); tapAt(page.querySelector('.two')); assert.equal(at(), page.querySelector('.two'), 'another row\'s label');
});

test('it is said to a screen reader, and a text the page shows in full is not repeated', () => withClock(async (pass) => {
  const page = put(h('b', { title: 'the whole name' }, 'the whole name'), h('i', { title: 'why' }, 'x')); touch(page.querySelector('b')); assert.equal(said(), null);
  touch(page.querySelector('i')); await pass(100); assert.equal(document.querySelector('.sr-only').textContent, 'why'); assert.equal(document.querySelector('.sr-only').getAttribute('role'), 'status');
}));

test('a tap on a link, a button, a field or a row that opens does what it does; holding it half a second shows the text instead', () => withClock(async (pass) => {
  const did = []; const page = put(h('a', { href: '#/x', title: 'Replay this account as a copier', onclick: () => did.push('a') }, 'Simulate'), h('button', { title: 'Favorite', onclick: () => did.push('button') }, '*'), h('input', { title: 'The most one position may grow to' }),
    UI.table({ cols: [{ key: 'v', label: 'V', render: (r) => h('span.fig', { title: 'The site\'s net figure' }, r.v) }], rows: [{ v: '1' }], onRow: () => did.push('row') }));
  for (const [sel, name, text] of [['a', 'a', 'Replay this account as a copier'], ['button', 'button', 'Favorite'], ['.fig', 'row', 'The site\'s net figure']]) {
    const el = page.querySelector(sel); did.length = 0; await touch(el, pass); assert.deepEqual(did, [name], sel + ' tapped'); assert.equal(said(), null);
    did.length = 0; const click = await touch(el, pass, 600); assert.equal(said(), text, sel + ' held'); assert.deepEqual(did, [], 'and the click that follows does nothing'); assert.equal(click.defaultPrevented, true); await pass(800);
    await touch(el, pass); assert.deepEqual(did, [name], 'the next tap works again, and closes the text'); assert.equal(said(), null); await pass(800);
  }
  await touch(page.querySelector('input'), pass, 600); assert.equal(said(), 'The most one position may grow to'); MD.tips.close(); await pass(800);
  // a finger that moves on scrolls the page
  const a = page.querySelector('a'); fire(a, 'pointerdown', FINGER); fire(a, 'pointermove', { ...FINGER, clientY: 330 }); await pass(600); assert.equal(said(), null); fire(a, 'pointercancel', FINGER);
  // Enter on a button right after a hold is no part of it
  did.length = 0; fire(a, 'pointerdown', FINGER); await pass(600); fire(a, 'pointerup', FINGER); fire(page.querySelector('button'), 'keydown', { key: 'Enter' }); page.querySelector('button').click(); assert.deepEqual(did, ['button']);
}));

test('the browser\'s own menu stays away while a text shows, and stays for an address, an id and a field to paste into', () => withClock(async (pass) => {
  const page = put(h('a.why', { href: '#/x', title: 'Opens the slip' }, 'x'), h('a.addr', { href: '#/y', title: '0x' + 'ab'.repeat(20) }, '0xabab…abab'), h('input', { title: 'An address or a link' }), h('a.own', { href: '#/z', title: 'Hold it to name it', dataset: { hold: 'names it' } }, 'mine'));
  const menuAt = async (sel) => { const el = page.querySelector(sel); fire(el, 'pointerdown', FINGER); await pass(400); const e = fire(el, 'contextmenu', FINGER), shown = said(); await pass(300); fire(el, 'pointerup', FINGER); const later = said(); MD.tips.close(); await pass(800); return [!!e.defaultPrevented, shown, later]; };
  assert.deepEqual(await menuAt('.why'), [true, 'Opens the slip', 'Opens the slip'], 'Android asks a little earlier: the text shows then');
  assert.deepEqual(await menuAt('.addr'), [false, null, null], 'open in a new tab, copy the link'); assert.deepEqual(await menuAt('input'), [false, 'An address or a link', 'An address or a link']);
  assert.deepEqual(await menuAt('.own'), [false, null, null], 'an element with a hold of its own (a favorite on the home page) keeps it');
  const e = fire(page.querySelector('.why'), 'contextmenu', { pointerType: 'mouse' }); assert.equal(!!e.defaultPrevented, false, 'a right click');
}));

test('in a box that is a stop of the keyboard only because it scrolls (the open positions of Live, a long table), a tap shows the text too', () => {
  const page = put(h('div.scroll-y', h('span.lbl', { title: 'Size at the entry price' }, 'Size'))), box = page.querySelector('.scroll-y');
  box.scrollHeight = 900; box.clientHeight = 100; const wide = globalThis.getComputedStyle; globalThis.getComputedStyle = () => ({ overflowX: 'auto', overflowY: 'auto', getPropertyValue: () => '' });
  try { UI.scrollStops(); } finally { globalThis.getComputedStyle = wide; }
  assert.equal(box.getAttribute('tabindex'), '0', 'a stop of the keyboard'); touch(page.querySelector('.lbl')); assert.equal(said(), 'Size at the entry price');
  const row = h('div.it', { tabindex: 0 }, h('b', { title: 'Opens the slip' }, 'x')); box.appendChild(row); touch(row.querySelector('b')); assert.equal(said(), null, 'what the keyboard reaches to press it keeps its tap');
});

test('a button that is off says why at a tap', () => { const b = h('button', { disabled: true, title: 'Enter or generate a topic first' }, 'Send a test'); put(b); touch(b); assert.equal(said(), 'Enter or generate a topic first'); });

test('a phone\'s row has no header: a cell\'s label shows the column\'s text, a figure its own', () => {
  const cols = ['Market', 'Size', 'Price', 'PnL', 'Fees'].map((label, i) => ({ key: 'c' + i, label, title: i ? label + ' explained' : null, render: () => (i === 3 ? h('span.fig', { title: 'net of fees' }, '+$1') : 'v' + i) }));
  const page = put(UI.table({ cols, rows: [{}], groups: [{ head: 'Crypto', rows: [{}] }] })), td = page.querySelectorAll('td[data-l]'), wide = globalThis.getComputedStyle;
  touch(td[1]); assert.equal(said(), null, 'with its header the table has the text there');
  try {
    globalThis.getComputedStyle = (el) => ({ display: el.tagName === 'THEAD' ? 'none' : '', getPropertyValue: () => '' });
    touch(td[0]); assert.equal(said(), 'Size explained'); touch(td[2]); assert.equal(said(), 'PnL explained'); touch(page.querySelector('.fig')); assert.equal(said(), 'net of fees');
    touch(page.querySelector('tr.group td')); assert.equal(said(), null, 'a heading across the columns is none of them');
  } finally { globalThis.getComputedStyle = wide; }
});

test('the keyboard\'s focus shows it, not a focus a re-render gives back; Escape closes the text and leaves the dialog open', () => {
  const page = put(h('button.one', { title: 'Reverse the order' }, '↓'), h('button.two', { title: 'Copy' }, 'x')), one = page.querySelector('.one'), two = page.querySelector('.two');
  const tab = (el) => { fire(document.activeElement, 'keydown', { key: 'Tab' }); fire(document.activeElement, 'focusout'); el.focus(); fire(el, 'focusin'); fire(el, 'keyup', { key: 'Tab' }); };
  tab(one); assert.equal(said(), 'Reverse the order'); tab(two); assert.equal(said(), 'Copy', 'the next one'); fire(two, 'keydown', { key: 'Enter' }); assert.equal(said(), null, 'any key closes it'); fire(two, 'keyup', {});
  fire(one, 'focusin'); assert.equal(said(), null, 'given back by the page');
  const m = UI.modal({ title: 'Dialog', body: h('button.three', { title: 'Why' }, 'y') }), three = document.querySelector('.three'); tab(three); assert.equal(said(), 'Why');
  fire(three, 'keydown', { key: 'Escape' }); assert.equal(said(), null); assert.ok(document.body.contains(three), 'the dialog stays'); fire(three, 'keydown', { key: 'Escape' }); assert.equal(document.body.contains(three), false, 'the next Escape closes it'); m.close();
});

test('the box stays inside a phone\'s screen, above what it explains or below it, whatever its length', () => {
  const inside = (r, w, ht) => { const p = MD.tips.place(r, w, ht, 320, 512); assert.ok(p.left >= 8 && p.left + w <= 312 && p.top >= 8 && p.top + ht <= 504, JSON.stringify([r, w, ht, p])); return p; };
  assert.deepEqual(inside({ left: 280, right: 310, top: 200, bottom: 216 }, 200, 60), { left: 112, top: 132 }, 'above'); assert.equal(inside({ left: 4, right: 40, top: 20, bottom: 36 }, 304, 90).top, 44, 'no room above: below');
  inside({ left: 4, right: 40, top: 20, bottom: 36 }, 304, 480); inside({ left: 0, right: 320, top: -900, bottom: 2000 }, 304, 300);
});

test('the definitions list the labels and the column headers of the page, each once, by card', () => {
  const card = (name, ...cols) => h('div.card', h('h2', name), UI.table({ cols: cols.map(([label, title], i) => ({ key: 'k' + i, label, title })), rows: [] }));
  put(UI.stat(h('span', { title: 'summed over markets' }, '24h volume'), '$5'), h('div.stat', { title: 'since launch' }, h('div.k', 'Fees'), h('div.v', { title: '$1,234,567.89' }, '$1,234,567.89')), card('Positions', ['Size', 'at the oracle price'], ['Side', null], ['Size', 'at the oracle price']), card('Orders', ['Size', 'at the oracle price'], ['Price', 'the limit']));
  assert.deepEqual(MD.tips.onPage(main), [{ head: '', items: [['24h volume', 'summed over markets'], ['Fees', 'since launch']] }, { head: 'Positions', items: [['Size', 'at the oracle price']] }, { head: 'Orders', items: [['Price', 'the limit']] }]);
  // a tile whose text hangs on its figure or on the line under it, tiles with one text, and a group of choices; a figure's own full amount explains nothing
  const seg = UI.seg([{ v: 1, label: '7D' }, { v: 2, label: 'All' }], 1, () => {}); seg.title = 'The window of the PnL'; const vig = (k) => UI.stat(k, h('span', { title: 'locked odds minus the price' }, '+3 pp'), h('span', { title: 'locked odds minus the price' }, 'of 9 bets'));
  put(seg, vig('Average'), vig('Median'), UI.stat('Open', '3', h('span', { title: 'tokens still held' }, 'held')), UI.stat('Volume', '$1,234,567.89'));
  assert.deepEqual(MD.tips.onPage(main), [{ head: '', items: [['7D · All', 'The window of the PnL'], ['Average, Median', 'locked odds minus the price'], ['Open', 'tokens still held']] }]);
  assert.match(fs.readFileSync(path.join(root, 'css/app.css'), 'utf8'), /\.kv:has\(> \.def\) \{ grid-template-columns: fit-content\(\d+px\) minmax\(0, 1fr\); \}/, 'a label made of several leaves the text its room');
  put(UI.stat(h('span', { title: 'summed over markets' }, '24h volume'), '$5'), card('Positions', ['Size', 'at the oracle price'], ['Side', null]), card('Orders', ['Price', 'the limit']));
  MD.router = { pages: {} }; load(['js/api.js', 'js/analytics.js', 'js/app.js']); MD.openDefinitions(); const dlg = document.querySelector('.modal'), text = dlg.textContent;
  assert.match(text, /On this page.*24h volume.*summed over markets.*Positions.*Orders.*Price.*the limit.*On the whole site.*PnL \(interval\)/s); assert.equal(text.split('at the oracle price').length - 1 - MD.DEFINITIONS.filter(([, t]) => t.includes('at the oracle price')).length, 1);
  UI.closeModals(); put('nothing explained here'); MD.openDefinitions(); assert.doesNotMatch(document.querySelector('.modal').textContent, /On this page/); UI.closeModals();
});

test('no text on the site asks for a mouse alone', () => {
  const files = ['js', 'js/pages', 'js/copy', 'js/predict', 'js/tax'].flatMap((d) => fs.readdirSync(path.join(root, d)).filter((f) => f.endsWith('.js')).map((f) => d + '/' + f));
  const bad = files.flatMap((f) => [...fs.readFileSync(path.join(root, f), 'utf8').replace(/(^|\s)\/\/.*$/gm, '$1').matchAll(/.{20}\bhover (?:over )?(?:a|an|the|it|its|for)\b.{20}/gi)].map((m) => f + ': ' + m[0])); assert.deepEqual(bad, []);
});
