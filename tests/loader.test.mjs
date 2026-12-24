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

// ---------------------------------------------------------------- index.html's own watch
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8').replace(/\r\n/g, '\n'), watch = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).find((s) => s.includes('md.again'));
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
