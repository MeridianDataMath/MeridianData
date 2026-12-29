// The site's addresses in their two forms (U.href and U.here in js/util.js, js/router.js): real ones, /path?query, on the
// published site, whose pages the deploy gives a <base>, and '#/path?query' in a copy run locally. Each test opens the
// site in a tab of its own: a page of tests/_dom.mjs with the browser's history, whose entries go as a browser's do.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { load } from './_load.mjs';
import { page } from './_dom.mjs';

const SITE = 'https://site.test', A1 = '0x' + 'a1'.repeat(20), ID = '0x' + '5d'.repeat(32);
/** What the page put off to a later task, one after the other until nothing is left (its longer waits are not these tests') */
let tasks = []; const turn = async () => { do { if (tasks.length) tasks.shift()(); await new Promise((r) => setImmediate(r)); } while (tasks.length); };

/** The site at an address, in a new tab. local: a copy without real addresses; wrong: the host's page for an address without
 *  one; again: a tab opened before, whose page is loaded once more (its history and its own storage are still there) */
function open(at, { local = false, wrong = false, again = null } = {}) {
  const { document } = page(); tasks = []; const waits = []; globalThis.setTimeout = (f, ms) => { if (!ms) tasks.push(f); else waits.push(f); };
  const win = {}, down = [], heard = {}, entries = again ? again.entries : [{ url: new URL(at, SITE), state: null }], mounted = []; let n = again ? again.n() : 0;
  const store = again ? again.store : {}; Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, get() { if (store.blocked) throw new Error('SecurityError'); return { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } }; } });
  const url = () => entries[n].url, say = (type) => (win[type] || []).forEach((f) => f({ type }));
  // a new entry or another one: told to the page in a task of its own; the hash's own event only when the hash is another
  const moved = (from) => setTimeout(() => { say('popstate'); if (from.hash !== url().hash) say('hashchange'); });
  const to = (u) => { u = new URL(u, local ? url() : SITE); if (u.origin !== SITE) throw new Error('SecurityError: ' + u); return u; };
  globalThis.addEventListener = (t, f) => { (win[t] = win[t] || []).push(f); };
  globalThis.location = { get href() { return url().href; }, get origin() { return SITE; }, get pathname() { return url().pathname; }, get search() { return url().search; },
    get hash() { return url().hash; }, set hash(v) { const from = url(), u = new URL(from); u.hash = v; if (u.href !== from.href) { entries.splice(++n, 99, { url: u, state: null }); moved(from); } },
    replace(u) { const from = url(); entries[n] = { url: to(u), state: null }; moved(from); } };
  globalThis.history = { get state() { return entries[n].state; }, pushState(state, _, u) { entries.splice(n + 1, 99, { url: to(u), state }); n++; },
    replaceState(state, _, u) { entries[n] = { url: u == null ? url() : to(u), state }; }, back() { const from = url(); n--; moved(from); }, forward() { const from = url(); n++; moved(from); } };
  const add = (tag, attrs, into) => { const el = document.createElement(tag); for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v); return into.appendChild(el); };
  document.head = add('head', {}, document.documentElement); const main = add('main', {}, document.body);
  if (!local) { add('base', { href: '/' }, document.head); add(...(wrong ? ['meta', { name: 'md-page', content: 'none' }] : ['link', { rel: 'canonical', href: SITE + new URL(at, SITE).pathname }]), document.head); }
  // what a browser makes of a link's address, and a click: down to it from the document, then up again
  const E = Object.getPrototypeOf(main), of = (k) => ({ configurable: true, get() { return this.attrs.href == null ? '' : new URL(this.attrs.href, local ? url() : SITE)[k]; } });
  Object.defineProperties(E, { origin: of('origin'), pathname: of('pathname'), search: of('search'), hash: of('hash'), target: { configurable: true, get() { return this.attrs.target || ''; }, set(v) { this.attrs.target = v; } } });
  document.addEventListener = (t, f, capture) => { if (t === 'click' && capture) down.push(f); else (heard[t] = heard[t] || []).push(f); };
  const click = (el, o) => { const e = Object.assign({ type: 'click', target: el, button: 0, defaultPrevented: false, preventDefault() { e.defaultPrevented = true; }, stopPropagation() { e.stopped = true; } }, o); for (const f of down) f(e); for (let x = el; x && !e.stopped; x = x.parentNode) for (const f of [...((x.on && x.on.click) || [])]) { e.currentTarget = x; f(e); } return e; };
  delete globalThis.MD; const MD = load(['js/util.js', 'js/router.js']), U = MD.util, R = MD.router;
  for (const name of ['home', 'leaderboard', 'status', 'notfound', 'account', 'predict', 'tax']) R.pages[name] = { mount: (root, route) => { mounted.push(name + ' ' + route.path + (Object.keys(route.params).length ? ' ' + JSON.stringify(route.params) : '')); } };
  R.loadAhead = async () => {};
  return { MD, U, R, main, mounted, click, document, entries, store, n: () => n, leave: () => say('pagehide'), later: () => { for (const f of waits.splice(0)) f(); },
    input: (type, o) => { for (const f of heard[type] || []) f({ type, target: main, key: 'x', ...o }); }, hide(on) { document.hidden = on; this.input('visibilitychange'); }, start: async () => { R.start(main, () => {}); await turn(); return mounted.splice(0); }, seen: async () => { await turn(); return mounted.splice(0); },
    at: () => url().href.replace(SITE, ''), link: (href, o, ...kids) => main.appendChild(U.h('a', Object.assign({ href }, o), ...kids)), meta: (q) => document.head.querySelector(q) };
}

test('the code writes one address, the site at hand has it in its own form', () => {
  const s = open('/leaderboard?q=x#main'), l = open('/#/leaderboard?q=x', { local: true });
  for (const [u, real] of [['#/', '/'], ['#/leaderboard?interval=7d&page=2', '/leaderboard?interval=7d&page=2'], ['#/predict/p/' + ID, '/predict/p/' + ID], ['https://x.com/a#/b', 'https://x.com/a#/b'], ['/go/predict', '/go/predict'], ['#', '#'], ['#main', '#main'], ['?x', '?x']]) {
    assert.equal(s.U.href(u), real, u); assert.equal(l.U.href(u), u, 'a local copy: ' + u);
  }
  // an address made of a pasted link never leads to another host ('//host/…' would, and '/\host' too)
  for (const u of ['#//evil.test/x', '#/\\evil.test/x', '#///evil.test']) assert.equal(new URL(s.U.href(u), SITE).origin, SITE, u);
  assert.equal(s.U.h('a', { href: s.U.accountUrl(A1, 'sub-1') }).getAttribute('href'), '/account?address=' + A1 + '&sub=sub-1'); assert.equal(l.U.h('a', { href: l.U.accountUrl(A1) }).getAttribute('href'), '#/account?address=' + A1);
});

test('where the reader is, and a whole address for a message, in both forms', () => {
  const s = open('/predict/bettors?sort=roi#main'); assert.equal(s.U.here(), '#/predict/bettors?sort=roi'); assert.deepEqual(s.R.parse(), { path: '/predict/bettors', params: { sort: 'roi' }, name: 'predict' });
  assert.equal(s.U.link(s.U.accountUrl(A1)), SITE + '/account?address=' + A1); assert.equal(s.U.link('#/copytrade'), SITE + '/copytrade');
  const home = open('/'); assert.equal(home.U.here(), '#/'); assert.equal(home.R.parse().name, 'home');
  const l = open('/MeridianData/index.html#/tax?year=2026', { local: true }); assert.equal(l.U.here(), '#/tax?year=2026'); assert.equal(l.U.link('#/copytrade'), SITE + '/MeridianData/index.html#/copytrade');
  assert.equal(open('/', { local: true }).U.here(), '#/');
});

test('only js/util.js and the router know the form of an address: every other script goes through them', () => {
  const root = new URL('../js/', import.meta.url), wrong = [];
  for (const f of fs.readdirSync(root, { recursive: true }).map((x) => x.replaceAll('\\', '/')).filter((x) => x.endsWith('.js') && !/^(util|router|share)\.js$|^dev\//.test(x))) fs.readFileSync(new URL(f, root), 'utf8').split('\n').forEach((line, i) => {
    // MD.router.go goes to a page and U.here says which one is shown (location.href, the address as the reader sees it, may stand in a message)
    if (/\blocation\.(hash|pathname|search|assign|replace)\b|\blocation(\.href)?\s*=[^=]/.test(line)) wrong.push('js/' + f + ':' + (i + 1) + ' location');
    // U.h puts the address it is given in the site's form; one set on a link later needs U.href
    if (/\.href\s*=(?!=|\s*U\.href\()|setAttribute\(\s*['"]href/.test(line)) wrong.push('js/' + f + ':' + (i + 1) + ' href');
  });
  assert.deepEqual(wrong, []);
});

test('going to a page, in both forms: a new entry of the history, drawn once the code that asked is through', async () => {
  for (const local of [false, true]) {
    const s = open(local ? '/#/leaderboard' : '/leaderboard', { local }), form = (p) => (local ? '/#' : '') + p; assert.deepEqual(await s.start(), ['leaderboard /leaderboard']);
    s.R.go(s.U.accountUrl(A1)); assert.equal(s.at(), form('/account?address=' + A1)); assert.equal(s.mounted.length, 0, 'the recent search is saved first, as before'); assert.deepEqual(await s.seen(), [`account /account {"address":"${A1}"}`]); assert.equal(s.entries.length, 2);
    s.R.go(s.U.accountUrl(A1)); assert.deepEqual(await s.seen(), []); assert.equal(s.entries.length, 2, 'the same address again is nothing');
    s.R.navigate('/predict', { q: 'a b', none: null }); assert.deepEqual(await s.seen(), ['predict /predict {"q":"a b"}']); assert.equal(s.at(), form('/predict?q=a%20b'));
    s.R.setParams({ q: "it's", page: 2 }); assert.deepEqual(await s.seen(), ['predict /predict {"q":"it\'s","page":"2"}']); assert.equal(s.entries.length, 4);
    s.R.setParams({ q: "it's" }); await s.seen(); assert.equal(s.entries.length, 4, 'the address as the browser writes it');
    // a change without a new page keeps the entry, its number and the page
    const i = s.entries[3].state.i; assert.ok(i > 0); s.R.setParams({ q: null, page: null, sort: 'end' }, { silent: true }); assert.equal(s.at(), form('/predict?sort=end')); assert.equal(s.entries.length, 4); assert.equal(s.entries[3].state.i, i); assert.deepEqual(await s.seen(), []); assert.deepEqual(s.R.current.params, { sort: 'end' });
    // in the place of the page shown: at once, and by its address alone
    s.R.navigate('/tax', {}, { replace: true }); assert.deepEqual(s.mounted.splice(0), ['tax /tax']); s.R.go('#/status', { replace: true }); assert.deepEqual(await s.seen(), ['status /status']); assert.equal(s.at(), form('/status')); assert.equal(s.entries.length, 4);
    history.back(); await s.seen(); assert.equal(s.at(), form('/predict?q=a%20b')); history.back(); assert.deepEqual(await s.seen(), [`account /account {"address":"${A1}"}`]); history.forward(); assert.deepEqual(await s.seen(), ['predict /predict {"q":"a b"}']);
  }
});

test('Back returns to where the reader was on the page, a link to a page seen before starts at its top, in both forms', async () => {
  for (const local of [false, true]) {
    const s = open(local ? '/#/leaderboard' : '/leaderboard', { local }); s.main.scrollHeight = 5000; s.main.clientHeight = 500; await s.start();
    s.R.setParams({ page: '3' }, { silent: true }); s.main.scrollTop = 700; s.R.go('#/tax'); await s.seen(); assert.equal(s.main.scrollTop, 0);
    history.back(); assert.deepEqual(await s.seen(), ['leaderboard /leaderboard {"page":"3"}']); assert.equal(s.main.scrollTop, 700, local ? 'local' : 'published');
    s.R.go('#/tax'); await s.seen(); s.R.go('#/leaderboard?page=3'); await s.seen(); assert.equal(s.main.scrollTop, 0);
    // at the very end of the page the position has a fraction, which the heights leave out, each of them rounded (441.07 of 441; 675.2 of 674 at 125 %)
    for (const [end, y] of [[441, 441.07], [674, 675.2]]) { s.main.scrollHeight = 500 + end; s.main.scrollTop = y; s.R.go('#/tax'); await s.seen(); history.back(); await s.seen(); assert.equal(s.main.scrollTop, y); }
  }
});

test('a dialog over a page has an address of its own: Back closes it and Forward opens it again while the page stays as it stands, in both forms', async () => {
  for (const local of [false, true]) {
    const form = (p) => (local ? '/#' : '') + p, s = open(form('/predict/questions?status=all'), { local }), shown = []; let ctx, dialog, drawn = 0;
    s.R.pages.predict = { mount: (root, route, c) => { ctx = c; drawn++; dialog = s.R.dialog(c, 'question', (id) => shown.push(id)); if (route.params.question) shown.push(route.params.question); } };
    await s.start(); s.main.scrollTop = 300;
    dialog.open('0xa1'); assert.equal(s.at(), form('/predict/questions?status=all&question=0xa1')); assert.deepEqual(shown.splice(0), ['0xa1']); assert.equal(s.entries.length, 2); assert.deepEqual(s.R.current.params, { status: 'all', question: '0xa1' });
    s.R.setParams({ page: null, col: null }, { silent: true }); assert.equal(s.at(), form('/predict/questions?status=all&question=0xa1'), 'the page behind it writes its own view and leaves the dialog\'s parameter alone');
    history.back(); await s.seen(); assert.deepEqual(shown.splice(0), [undefined], 'closed'); assert.equal(s.at(), form('/predict/questions?status=all')); history.forward(); await s.seen(); assert.deepEqual(shown.splice(0), ['0xa1']);
    // closed by the reader: a step back, not one entry more to go back through
    dialog.closed(); await s.seen(); assert.equal(s.at(), form('/predict/questions?status=all')); assert.deepEqual(shown.splice(0), [undefined]); dialog.closed(); await s.seen(); assert.equal(s.at(), form('/predict/questions?status=all'), 'closed already: nothing');
    assert.equal(drawn, 1, 'the page was never drawn again'); assert.equal(s.main.scrollTop, 300);
    // a link to it, from another page: closing it leaves the reader on the page, and Back where he came from
    s.R.go('#/tax'); await s.seen(); s.R.go('#/predict/questions?question=0xb2'); await s.seen(); assert.deepEqual(shown.splice(0), ['0xb2']); assert.equal(drawn, 2); dialog.closed(); await s.seen(); assert.equal(s.at(), form('/predict/questions')); assert.deepEqual(shown, []);
    // on the page itself a link to another one is that one's; a change of anything else draws the page
    s.R.go('#/predict/questions?question=0xc3'); await s.seen(); assert.deepEqual(shown.splice(0), ['0xc3']); assert.equal(drawn, 2); s.R.go('#/predict/questions?question=0xc3&page=2'); await s.seen(); assert.equal(drawn, 3); shown.length = 0;
    // from the dialog to another page and back: it is open again, where the reader was
    s.main.scrollHeight = 5000; s.main.clientHeight = 500; s.main.scrollTop = 420; s.R.go('#/tax'); await s.seen(); const left = ctx; history.back(); await s.seen(); assert.deepEqual(shown.splice(0), ['0xc3']); assert.equal(s.main.scrollTop, 420); assert.notEqual(ctx, left);
  }
});

test('after a reload, or in a tab the phone had put away, the reader is back where they were, until they do something; a new link starts at the top', async () => {
  for (const local of [false, true]) {
    const tall = (s, h = 5000) => { s.main.scrollHeight = h; s.main.clientHeight = 500; }, load = (s) => open(null, { local, again: s });
    const s = open(local ? '/#/leaderboard' : '/leaderboard', { local }); tall(s); await s.start(); s.main.scrollTop = 700; s.R.go('#/predict'); await s.seen(); s.main.scrollTop = 2254; s.leave();
    // the page is as empty as a new one until its data is there
    let t = load(s); tall(t, 500); assert.deepEqual(await t.start(), ['predict /predict']); t.later(); assert.equal(t.main.scrollTop, 0); tall(t); t.later(); assert.equal(t.main.scrollTop, 2254);
    // a list above grows late, and the browser moves the view along with what it shows: back to the place. Moved at the same height, it was the reader
    t.main.scrollTop = 2886; tall(t, 5632); t.later(); assert.equal(t.main.scrollTop, 2254); tall(t, 900); t.main.scrollTop = 400; t.later(); tall(t); t.later(); assert.equal(t.main.scrollTop, 2254); t.main.scrollTop = 1000; t.later(); tall(t, 5700); t.later(); assert.equal(t.main.scrollTop, 1000); t.main.scrollTop = 2254;
    // the page before it as well; and a tab that goes to the background may be ended without another word
    history.back(); await t.seen(); assert.equal(t.main.scrollTop, 700); history.forward(); await t.seen(); assert.equal(t.main.scrollTop, 2254); t.input('wheel'); t.main.scrollTop = 1900; t.hide(true);
    // put away again before it had filled, or reloaded a second time: the place is not lost
    t = load(t); tall(t, 500); await t.start(); t.hide(true); t.leave(); t = load(t); tall(t); await t.start(); assert.equal(t.main.scrollTop, 1900);
    for (const again of [{ key: 'F5' }, { key: 'Control', ctrlKey: true }, { key: 'r', metaKey: true }]) { t = load(t); tall(t, 500); await t.start(); t.input('keydown', again); t.leave(); } t = load(t); tall(t); await t.start(); assert.equal(t.main.scrollTop, 1900);
    // someone who has begun to read is not moved, whatever they did it with; and where they are now is what counts
    for (const input of ['wheel', 'touchstart', 'keydown', 'pointerdown']) { t = load(t); tall(t, 500); await t.start(); t.later(); t.input(input); tall(t); t.later(); assert.equal(t.main.scrollTop, 0, input); t.main.scrollTop = 1900; t.leave(); }
    // nor is anyone after 20 s without the page having filled, or for what comes above 5 s after it had
    const clock = Date.now, later = (ms) => { Date.now = () => clock() + ms; t.later(); Date.now = clock; };
    t = load(t); tall(t, 500); await t.start(); later(19000); later(21000); tall(t); t.later(); assert.equal(t.main.scrollTop, 0); t.main.scrollTop = 1900; t.leave();
    t = load(t); tall(t); await t.start(); later(6000); t.main.scrollTop = 2500; tall(t, 5600); t.later(); assert.equal(t.main.scrollTop, 2500); t.main.scrollTop = 1900; t.leave();
    t = load(t); tall(t); await t.start(); assert.equal(t.main.scrollTop, 1900); t.R.go('#/leaderboard'); await t.seen(); assert.equal(t.main.scrollTop, 0); t.later(); assert.equal(t.main.scrollTop, 0);
    // an address typed into the tab is an entry of its own; without the tab's storage, or with something else in it, a page starts at the top
    t.main.scrollTop = 300; t.leave(); t.entries[t.n()].state = null; t = load(t); tall(t); await t.start(); assert.equal(t.main.scrollTop, 0);
    for (const bad of ['{"x":1}', 'x', '[1,2]', null]) { t.main.scrollTop = 300; t.leave(); if (bad) t.store['md.places'] = bad; else t.store.blocked = true; t = load(t); tall(t); assert.deepEqual(await t.start(), ['leaderboard /leaderboard']); assert.equal(t.main.scrollTop, 0, String(bad)); t.leave(); }
  }
});

test('an old #/ link becomes the real address, also typed into an open page; an anchor in the page stays one', async () => {
  // (index.html's first script has done it before the page's scripts run; without it the router does)
  let s = open('/#/predict/questions?status=all&q=0x1'); assert.deepEqual(await s.start(), ['predict /predict/questions {"status":"all","q":"0x1"}']); assert.equal(s.at(), '/predict/questions?status=all&q=0x1'); assert.equal(s.entries.length, 1);
  location.hash = '#/tax?year=2025'; assert.deepEqual(await s.seen(), ['tax /tax {"year":"2025"}'], 'drawn once'); assert.equal(s.at(), '/tax?year=2025'); assert.equal(s.entries.length, 2);
  history.back(); assert.deepEqual(await s.seen(), ['predict /predict/questions {"status":"all","q":"0x1"}']); history.forward(); await s.seen(); assert.equal(s.at(), '/tax?year=2025');
  location.hash = '#main'; assert.deepEqual(await s.seen(), []); assert.equal(s.at(), '/tax?year=2025#main'); s.R.go('#/tax?year=2025'); await s.seen(); assert.equal(s.entries.length, 3);
  location.hash = '#//evil.test/x'; assert.deepEqual(await s.seen(), ['notfound /evil.test/x']); assert.equal(s.at(), '/evil.test/x');
  // run locally the '#/' is the address
  s = open('/#/predict', { local: true }); await s.start(); location.hash = '#/tax'; assert.deepEqual(await s.seen(), ['tax /tax']); assert.equal(s.at(), '/#/tax');
});

test('a plain click on a link to a page of the site goes there without loading the site again; every other one is the browser\'s', async () => {
  const s = open('/leaderboard'); await s.start(); let closed = 0; s.MD.ui = { closeModals: () => closed++ };
  const a = s.link('#/tax?year=2026'), e = s.click(a); assert.ok(e.defaultPrevented); assert.equal(s.at(), '/leaderboard', 'once the click is through'); assert.deepEqual(await s.seen(), ['tax /tax {"year":"2026"}']); assert.equal(s.at(), '/tax?year=2026'); assert.equal(s.entries.length, 2);
  // the page already open: no new entry, but an open dialog closes, as for any link that is followed
  closed = 0; assert.ok(s.click(a).defaultPrevented); await s.seen(); assert.equal(closed, 1); assert.equal(s.entries.length, 2);
  for (const o of [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 }]) assert.ok(!s.click(s.link('#/status'), o).defaultPrevented, JSON.stringify(o));
  assert.ok(!s.click(s.link('#/status', { target: '_blank' })).defaultPrevented); assert.ok(!s.click(s.link('#/status', { download: 'x' })).defaultPrevented);
  // a share page, a file, the way out to Meridian's app, an address that is no page, another site, an anchor in the page
  for (const u of ['/a/' + A1, '/p/' + A1, '/s/' + ID, '/cards/site.png', '/data/predict.json', '/robots.txt', '/go/predict', '/nothing', '/constructor', 'https://app.meridian.xyz/predict', '/leaderboard#main']) assert.ok(!s.click(s.link(u)).defaultPrevented, u);
  assert.deepEqual(await s.seen(), []); assert.equal(s.at(), '/tax?year=2026');
  // a link that nobody put into the site's own form, and one with something inside
  assert.ok(s.click(s.main.appendChild(Object.assign(document.createElement('a'), { href: '/#/status' }))).defaultPrevented); assert.deepEqual(await s.seen(), ['status /status']); assert.equal(s.at(), '/status');
  assert.ok(s.click(s.link('#/', {}, s.U.h('span', 'Home')).firstChild).defaultPrevented); assert.deepEqual(await s.seen(), ['home /']); assert.equal(s.at(), '/');
});

test('a link\'s own handler comes first: one that stops its click is still followed, one that prevents it is not', async () => {
  const s = open('/leaderboard'); await s.start(); const rows = []; s.main.addEventListener('click', () => rows.push(1));
  const stops = s.link('#/account?address=' + A1, { onclick: (e) => e.stopPropagation() }); assert.ok(s.click(stops).defaultPrevented); assert.deepEqual(await s.seen(), [`account /account {"address":"${A1}"}`]); assert.deepEqual(rows, [], 'the row behind it does nothing');
  let own = 0; const does = s.link('#/predict/questions', { onclick: (e) => { e.preventDefault(); own++; } }); s.click(does); assert.deepEqual(await s.seen(), []); assert.equal(own, 1);
  // a button inside a link that stops its click is not the link; and the click after it goes there once
  const chip = s.link('#/tax', {}, s.U.h('button', { onclick: (e) => e.stopPropagation() })); assert.ok(!s.click(chip.firstChild).defaultPrevented); await s.seen();
  const row = s.link('#/status', {}, s.U.h('span', { onclick: (e) => { if (!own++) return; } })); own = 0; s.click(row.firstChild); s.click(row); assert.deepEqual(await s.seen(), ['status /status']); assert.equal(s.entries.length, 3);
  assert.ok(!s.click(s.link('#/tax', {}, s.U.h('button', 'x')).firstChild).defaultPrevented, 'a button in a link is a button');
  // in a copy with the '#/' the browser follows its links itself
  const l = open('/#/leaderboard', { local: true }); await l.start(); assert.ok(!l.click(l.link('#/tax')).defaultPrevented);
});

test('an address without a page says so whatever its first part names, and the pages reached from there are drawn', async () => {
  const s = open('/leaderboard/top10/', { wrong: true }); assert.deepEqual(await s.start(), ['notfound /leaderboard/top10']); s.click(s.link('#/leaderboard')); assert.deepEqual(await s.seen(), ['leaderboard /leaderboard']); history.back(); assert.deepEqual(await s.seen(), ['notfound /leaderboard/top10']);
  assert.deepEqual(await open('/constructor', { wrong: true }).start(), ['notfound /constructor']); assert.deepEqual(await open('/#/nothing').start(), ['notfound /nothing']);
  // an id cut short in a chat, or typed wrong: its page says what is wrong with it, opened directly and reloaded as from a link in the site
  for (const u of ['/predict/p/0x5d5d…', '/predict/p/' + ID + 'ff', '/account/me']) { const p = decodeURI(new URL(u, SITE).pathname), name = u.split('/')[1]; assert.deepEqual((await open(u, { wrong: true }).start()).map(decodeURI), [name + ' ' + p]); assert.deepEqual((await open('/#' + u).start()).map(decodeURI), [name + ' ' + p]); }
  for (const u of ['/predict/nope', '/predict/pp/0x12', '/accounts/me', '/copytrade/agent']) assert.deepEqual(await open(u, { wrong: true }).start(), ['notfound ' + u]);
});

test('a phone\'s Share takes the address shown, not the file\'s; one wallet\'s or slip\'s page is not for a search index', async () => {
  const s = open('/leaderboard'), canon = () => (s.meta('link[rel="canonical"]') || {}).href, index = () => !s.meta('meta[name="robots"]'); await s.start(); assert.equal(canon(), SITE + '/leaderboard'); assert.ok(index());
  s.R.setParams({ interval: '7d' }, { silent: true }); assert.equal(canon(), undefined, 'the filter would be lost'); assert.ok(index(), 'the page itself is'); s.R.setParams({ interval: null }, { silent: true }); assert.equal(canon(), SITE + '/leaderboard');
  s.R.go('#/tax'); await s.seen(); assert.equal(canon(), undefined, 'another page than the file'); assert.ok(index());
  for (const u of [s.U.accountUrl(A1), '#/account?address=&sub=x', '#/tax?address=' + A1, '#/predict/bettor?address=' + A1, '#/predict/p/' + ID]) { s.R.go(u); await s.seen(); assert.equal(canon(), undefined); assert.ok(!index(), u); }
  s.R.go('#/predict/questions?q=' + ID); await s.seen(); assert.ok(index()); s.R.go('#/leaderboard'); await s.seen(); assert.equal(canon(), SITE + '/leaderboard');
  const own = open('/account?address=' + A1); await own.start(); assert.equal(own.meta('link[rel="canonical"]'), null); assert.ok(own.meta('meta[name="robots"]'));
  // a page that names its card's address: Share sends that one while the card shows the same, and the next page does not inherit it
  const card = SITE + '/a/' + A1, link = () => (own.meta('link[rel="canonical"]') || {}).href; own.R.shareAs(own.R.ctx, (r) => (r.params.address === A1 && !r.params.tab ? card : null)); assert.equal(link(), card); assert.ok(own.meta('meta[name="robots"]'), 'still no page for a search index');
  own.R.setParams({ tab: 'live' }, { silent: true }); assert.equal(link(), undefined, 'the tab would be lost'); own.R.setParams({ tab: null }, { silent: true }); assert.equal(link(), card);
  const left = own.R.ctx; own.R.go('#/predict/bettor?address=' + A1); await own.seen(); assert.equal(link(), undefined, 'the next page has not said'); own.R.shareAs(left, () => card); assert.equal(link(), undefined, 'a page left while it loaded says nothing any more');
  // parameters that only count a link's readers make no other address; the page's own beside them do
  for (const [q, same] of [['utm_source=x&utm_medium=social', true], ['fbclid=Iw&gclid=1&msclkid=2', true], ['utm_source=x&interval=7d', false], ['ref=x', false], ['id=1', false]]) { const t = open('/leaderboard?' + q); await t.start(); assert.equal(!!t.meta('link[rel="canonical"]'), same, q); }
});
