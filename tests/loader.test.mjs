// How the site's scripts arrive: a group loaded on demand (MD.need, js/router.js) and the page's own files (the watch in
// index.html). For some seconds after a deploy a part of the host's network can be without a file the new page names.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { load, root } from './_load.mjs';

// ---------------------------------------------------------------- MD.need
// (util.js first: with a page there it keeps a timer that would hold this process open)
const MD = load(['js/util.js']); MD.util.toast = () => {};
const added = [], reloads = [], asked = []; let answer = () => 200, build = 'aaa', live = 'aaa';
const group = { predict: ['js/a.1111111111.js', 'js/b.2222222222.js'], charts: ['vendor/c.3333333333.js'], broken: ['js/x.4444444444.js'] };
globalThis.document = {
  querySelector: (q) => (q === 'meta[name="md-build"]' ? { getAttribute: () => build } : null), addEventListener() {},
  getElementById: (id) => { const g = group[id.replace('lazy-', '')]; return g ? { content: { querySelectorAll: () => g.map((src) => ({ getAttribute: () => src })) } } : null; },
  createElement: () => ({ dataset: {} }), head: { appendChild(s) { added.push(s.src); assert.equal(s.async, false); assert.ok(s.dataset.need, 'marked: the page\'s own watch leaves it alone'); queueMicrotask(() => s.onload()); } },
};
globalThis.location = { hash: '', reload: () => reloads.push(1) };
load(['js/router.js']);
globalThis.fetch = async (u) => { asked.push(u); if (u === './') return new Response(`<meta name="md-build" content="${live}">`); const s = answer(u); return new Response(s === 200 ? 'x' : 'no', { status: s === 'page' ? 200 : s, headers: { 'content-type': s === 'page' ? 'text/html' : 'text/javascript' } }); };
let waits = [], open = 1000; const st = globalThis.setTimeout; globalThis.setTimeout = (f, ms, ...a) => { if (ms >= 1000) { waits.push(ms); return st(f, 0, ...a); } return st(f, ms, ...a); };
Object.defineProperty(globalThis.performance, 'now', { value: () => open, configurable: true });
const clear = () => { added.length = reloads.length = asked.length = 0; waits = []; };

test('a group runs only once all of its files are there; one that does not come yet is asked for again', async () => {
  let n = 0; answer = (u) => (u.startsWith('js/b') && n++ < 2 ? (n === 1 ? 404 : 'page') : 200);   // missing, then a page in its place (an older host), then there
  await MD.need('predict');
  assert.deepEqual(added, group.predict, 'in the order given'); assert.equal(asked.filter((u) => u.startsWith('js/b')).length, 3); assert.deepEqual(waits, [1500, 5000]);
  assert.ok(!asked.includes('./'), 'a page just opened does not ask which release is live'); clear();
  await MD.need('predict'); assert.equal(added.length + asked.length, 0, 'loaded once');
});

test('a file that never comes: none of the group runs, the page can try again, and a page of an older release reloads', async () => {
  answer = () => 404;
  await assert.rejects(MD.need('broken'), /Part of the site did not load \(js\/x\.4444444444\.js\)/); assert.equal(added.length, 0); assert.equal(asked.filter((u) => u !== './').length, 3); assert.equal(reloads.length, 0); clear();
  live = 'bbb'; MD.need('broken'); for (let i = 0; i < 200 && !reloads.length; i++) await new Promise((r) => st(r, 5)); assert.equal(reloads.length, 1, 'a newer release is out'); live = 'aaa'; clear();
});

test('a page open for more than ten minutes asks first which release is live; Chart.js never does', async () => {
  open = 11 * 60000; answer = () => 200; live = 'ccc'; group.tax = ['js/t.5555555555.js'];
  MD.need('tax'); for (let i = 0; i < 200 && !reloads.length; i++) await new Promise((r) => st(r, 5)); assert.equal(reloads.length, 1); assert.equal(added.length, 0); clear();
  await MD.need('charts'); assert.deepEqual(added, group.charts); assert.equal(reloads.length, 0); clear(); open = 1000; live = 'aaa';
});

test('a file that two groups hold runs once, also when both load at the same time; a page open for long waits for the newest release\'s answer only until its files are here', async () => {
  group.account = ['js/cards.6666666666.js', 'js/account.7777777777.js']; group.slip = ['js/cards.6666666666.js', 'js/slip.8888888888.js']; answer = () => 200;
  await Promise.all([MD.need('account'), MD.need('slip')]); assert.deepEqual(added.slice().sort(), ['js/account.7777777777.js', 'js/cards.6666666666.js', 'js/slip.8888888888.js']); assert.ok(added.indexOf('js/cards.6666666666.js') < added.indexOf('js/slip.8888888888.js')); clear();
  // fetched ahead while the browser was idle (R.loadAhead below), then opened after a while, with a host that does not answer
  group.later = ['js/later.9999999999.js']; const list = document.querySelectorAll; document.querySelectorAll = () => [document.getElementById('lazy-later')];
  await MD.router.loadAhead(); document.querySelectorAll = list; assert.deepEqual(asked, group.later); assert.equal(added.length, 0, 'here, not run'); clear();
  const real = globalThis.fetch, clock = Date.now; let gone = 0; globalThis.fetch = (u) => (u === './' ? (gone++, new Promise(() => {})) : real(u)); open = 11 * 60000; Date.now = () => clock() + 60000;   // (the answer of the test above is an old one by now)
  await MD.need('later'); assert.equal(gone, 1, 'asked'); assert.deepEqual(asked, [], 'not fetched again'); assert.deepEqual(added, group.later); globalThis.fetch = real; Date.now = clock; open = 1000; clear();
});

test('the other groups are fetched one after the other once the first page stands, never run; not where data is saved, the line is slow or the site runs locally', async () => {
  const list = document.querySelectorAll, tpl = (n) => document.getElementById('lazy-' + n); Object.assign(group, { one: ['js/1.aaaaaaaaaa.js', 'js/2.aaaaaaaaaa.js'], two: ['js/2.aaaaaaaaaa.js', 'js/3.aaaaaaaaaa.js'] });
  document.querySelectorAll = (q) => (q === 'template[id^="lazy-"]' ? [tpl('one'), tpl('two')] : []); let busy = 0, most = 0, told = null; const real = globalThis.fetch;
  globalThis.fetch = async (u, o) => { told = o; most = Math.max(most, ++busy); await new Promise((r) => st(r, 5)); busy--; return real(u); };
  const line = (c) => Object.defineProperty(globalThis.navigator, 'connection', { value: c, configurable: true });
  for (const c of [{ saveData: true }, { effectiveType: '2g' }, { effectiveType: 'slow-2g' }]) { line(c); await MD.router.loadAhead(); assert.deepEqual(asked, [], JSON.stringify(c)); }
  line({ effectiveType: '4g', saveData: false }); build = 'dev'; await MD.router.loadAhead(); assert.deepEqual(asked, [], 'the local copy asks for every file each time'); build = 'aaa';
  answer = (u) => (u.startsWith('js/1') ? 404 : 200); await MD.router.loadAhead(); assert.deepEqual(asked, ['js/1.aaaaaaaaaa.js', 'js/2.aaaaaaaaaa.js', 'js/3.aaaaaaaaaa.js'], 'each once, in the page\'s order'); assert.equal(most, 1); assert.equal(told.priority, 'low'); assert.equal(added.length, 0);
  // the one that did not come is asked for again when its page opens, the others are not
  clear(); answer = () => 200; await MD.need('one'); assert.deepEqual(asked, ['js/1.aaaaaaaaaa.js']); assert.deepEqual(added, group.one);
  // a page opened while its file is on the way waits for that request
  clear(); group.two[1] = 'js/4.aaaaaaaaaa.js'; const ahead = MD.router.loadAhead(); while (!asked.length && !busy) await new Promise((r) => st(r, 1)); await MD.need('two'); await ahead; assert.deepEqual(asked, ['js/4.aaaaaaaaaa.js']); assert.deepEqual(added, ['js/4.aaaaaaaaaa.js'], 'the other file has run already');
  clear(); globalThis.fetch = real; delete globalThis.navigator.connection; document.querySelectorAll = list;
});

// ---------------------------------------------------------------- index.html
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8').replace(/\r\n/g, '\n'), watch = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).find((s) => s.includes('md.again'));
test('the group of the page in the address is asked for with the page\'s own files, once, and MD.need takes it from there', async () => {
  const early = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).find((s) => s.includes('asked')); assert.ok(html.indexOf(early) < html.indexOf('<link rel="stylesheet"'), 'a script after a stylesheet would wait for it');
  const templates = Object.fromEntries([...html.matchAll(/<template id="(lazy-\w+)">([\s\S]*?)<\/template>/g)].map((m) => [m[1], [...m[2].matchAll(/src="([^"]+)"/g)].map((x) => x[1])]));
  const load1 = (hash, protocol = 'https:', states = ['interactive', 'complete'], pathname = '/') => { let on = null; const got = [], ctx = { location: { hash, protocol, pathname }, fetch: (u) => { got.push(u); return 'the answer for ' + u; }, document: { readyState: 'loading', addEventListener: (k, f) => { assert.equal(k, 'readystatechange'); on = f; }, getElementById: (id) => (templates[id] ? { content: { querySelectorAll: () => templates[id].map((src) => ({ getAttribute: () => src })) } } : null) } };
    ctx.window = ctx; vm.runInNewContext(early, ctx); for (const s of states) { ctx.document.readyState = s; on(); } return { got, MD: ctx.MD }; };
  // every page with a group of its own, by the name the router knows it under
  assert.deepEqual(Object.keys(MD.router.LAZY).sort(), ['account', 'copytrade', 'dashboard', 'market', 'predict', 'tax']);
  for (const [name, g] of Object.entries(MD.router.LAZY)) { assert.equal(g, name); for (const hash of ['#/' + name, `#/${name}?address=0x1`, `#/${name}/x`]) { const r = load1(hash); assert.ok(r.got.length && r.got.length === templates['lazy-' + name].length, hash); assert.deepEqual(r.got, templates['lazy-' + name]); assert.equal(r.MD.asked[r.got[0]], 'the answer for ' + r.got[0]); } }
  for (const hash of ['', '#/', '#/leaderboard', '#/constructor', '#/accounts']) assert.deepEqual(load1(hash).got, [], hash); assert.deepEqual(load1('#/tax', 'file:').got, [], 'fetch() reads no files');
  // by its real address on the published site (index.html's first script has made it of an old #/ link by then)
  for (const name of Object.keys(MD.router.LAZY)) for (const p of ['/' + name, `/${name}/x`]) assert.deepEqual(load1('', 'https:', undefined, p).got, templates['lazy-' + name], p);
  for (const p of ['/', '/index.html', '/constructor', '/accounts', '/a/0x1', '/F:/tax/index.html', '/leaderboards', '/leaderboard/x', '/F:/leaderboard/index.html']) assert.deepEqual(load1('', 'https:', undefined, p).got, [], p); assert.deepEqual(load1('', 'file:', undefined, '/tax/index.html').got, []);
  // the Leaderboard has no group of its own, but its figures: they are asked for at once, not when the page has been read (js/pages/leaderboard.js takes them over)
  for (const states of [[], ['interactive', 'complete']]) assert.deepEqual(load1('', 'https:', states, '/leaderboard').got, ['data/leaderboard-lite.json']); assert.deepEqual(Object.keys(load1('', 'https:', undefined, '/leaderboard').MD.asked), ['data/leaderboard-lite.json']);
  // handed over: that request's answer is used, once
  group.first = ['js/f.bbbbbbbbbb.js', 'js/g.bbbbbbbbbb.js']; MD.asked['js/f.bbbbbbbbbb.js'] = Promise.resolve(new Response('x', { headers: { 'content-type': 'text/javascript' } })); MD.asked['js/g.bbbbbbbbbb.js'] = Promise.resolve(new Response('no', { status: 404 }));
  await MD.need('first'); assert.deepEqual(asked, ['js/g.bbbbbbbbbb.js'], 'only the one that did not come is asked for again'); assert.deepEqual(added, group.first); clear();
  // opened from a folder: the script tags alone
  globalThis.location.protocol = 'file:'; group.disk = ['js/d.js']; await MD.need('disk'); assert.deepEqual(asked, []); assert.deepEqual(added, group.disk); delete globalThis.location.protocol; clear();
});

/** One load of the page: `store` is the tab's session storage (null: blocked) */
function open1(store) {
  const on = {}, timers = [], banner = { textContent: '' }; let reloaded = 0;
  const ctx = { addEventListener: (k, f) => { (on[k] = on[k] || []).push(f); }, setTimeout: (f, ms) => timers.push([ms, f]), location: { origin: 'https://m.test', reload: () => reloaded++ },
    document: { getElementById: (id) => (id === 'banner' ? banner : null), addEventListener() {} }, String, Number };
  Object.defineProperty(ctx, 'sessionStorage', { get() { if (!store) throw new Error('blocked'); return { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } }; } });
  vm.runInNewContext(watch, ctx);
  const el = (tagName, o = {}) => Object.assign({ tagName, hasAttribute: (a) => a === 'data-need' && !!o.need }, o);
  return { timers, banner, fail: (tag, o) => on.error.forEach((f) => f({ target: el(tag, o) })), done: () => on.load.forEach((f) => f()), reloads: () => reloaded };
}

test('a page whose script or stylesheet does not come loads itself again, four times at most, then says so', () => {
  assert.ok(html.indexOf('md.again') < html.indexOf('<link rel="stylesheet"'), 'it watches before the first file is asked for');
  const store = {}, waited = [];
  for (let i = 0; i < 4; i++) { const p = open1(store); p.fail('SCRIPT', { src: 'https://m.test/js/app.1.js' }); p.fail('LINK', { href: 'https://m.test/css/app.1.css' }); assert.equal(p.timers.length, 1, 'once per load'); assert.match(p.banner.textContent, /trying again/); waited.push(p.timers[0][0]); p.timers[0][1](); assert.equal(p.reloads(), 1); p.done(); }
  assert.deepEqual(waited, [2000, 5000, 10000, 20000]);
  const last = open1(store); last.fail('SCRIPT', { src: 'https://m.test/js/app.1.js' }); assert.equal(last.timers.length, 0); assert.match(last.banner.textContent, /did not load\. Check the connection, then reload/);
  // the next load that has everything starts the count anew
  open1(store).done(); assert.deepEqual(store, {});
});

test('it leaves alone what is not the page\'s own file, and never loops where the browser keeps nothing', () => {
  const p = open1({}); p.fail('IMG', { src: 'https://m.test/cards/a.png' }); p.fail('SCRIPT', { src: 'https://m.test/js/tax.1.js', need: 1 }); p.fail('SCRIPT', { src: 'https://other.test/x.js' }); p.fail('SCRIPT', {});
  assert.equal(p.timers.length, 0); assert.equal(p.banner.textContent, '');
  const q = open1(null); q.fail('SCRIPT', { src: 'https://m.test/js/app.1.js' }); q.done(); assert.equal(q.timers.length, 0); assert.match(q.banner.textContent, /did not load/);
});
