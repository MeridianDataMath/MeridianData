/** The site's Worker (worker/site.js): what has no file. Everything else never reaches it. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import worker from '../worker/site.js';
import { PAGES } from '../scripts/build-pages.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const ask = async (p, init) => {
  const asked = []; const env = { ASSETS: { fetch: async (r) => { asked.push(r); return new Response('<!doctype html>', { headers: { 'content-type': 'text/html' } }); } } };
  const res = await worker.fetch(new Request('https://meridian.thedatahub.xyz' + p, init), env); return { res, asked, text: await res.text() };
};

test('a missing file is a 404 that no browser and no cache keeps, whatever kind of file it is', async () => {
  for (const p of ['/js/app.0123456789.js', '/js/pages/nofile.js?v=1', '/css/old.css', '/vendor/chart.umd.js', '/data/bettors/0x' + 'a'.repeat(40) + '.json', '/data/nothing', '/cards/a/0x1.png', '/assets/fonts/x.woff2', '/sitemap.xml', '/.env', '/wp-login.php', '/favicon.ico']) {
    const { res, asked, text } = await ask(p);
    assert.equal(res.status, 404, p); assert.equal(text, 'Not found\n', p); assert.equal(asked.length, 0, p + ': the assets would answer with the page');
    assert.equal(res.headers.get('cache-control'), 'no-store', p); assert.match(res.headers.get('content-type'), /^text\/plain/, p); assert.equal(res.headers.get('x-content-type-options'), 'nosniff', p);
  }
});

test('an address about one account, wallet, slip or a market without a file is answered with the file of its page, under that page\'s own address and headers', async () => {
  const A = '0x' + 'B'.repeat(40), S = '0x' + 'c'.repeat(64);
  for (const [p, page] of [['/a/' + A, '/account'], ['/account/' + A, '/account'], ['/p/' + A.toLowerCase() + '/', '/predict/bettor'], ['/s/' + S + '?r=ABCD1234', '/predict/p'], ['/predict/p/' + S, '/predict/p'], ['/predict/p/' + S.toUpperCase().replace('0X', '0x') + '/', '/predict/p'], ['/market/new-usd', '/market'], ['/market/ETH', '/market'], ['/market/gold/', '/market'], ['/market/1000x.b_c-usd', '/market']]) {
    const { res, asked } = await ask(p, { headers: { 'if-none-match': '"x"' } });
    assert.equal(res.status, 200, p); assert.equal(asked.length, 1, p); assert.equal(asked[0].url, 'https://meridian.thedatahub.xyz' + page, p); assert.equal(asked[0].headers.get('if-none-match'), '"x"', p);
    assert.ok(PAGES.some((x) => x.path === page && x.of), page + ' has a file');
  }
  assert.equal((await ask('/s/' + S, { method: 'HEAD' })).asked[0].method, 'HEAD');
});

test('only the digits of an id may be in capitals: the site itself opens no page at /Account/0x… either, so that is no page with status 200', async () => {
  const A = '0x' + 'Ab'.repeat(20), S = '0x' + 'cD'.repeat(32);
  for (const p of ['/A/' + A, '/Account/' + A, '/P/' + A, '/S/' + S, '/Predict/P/' + S, '/predict/P/' + S, '/a/0X' + A.slice(2), '/predict/p/0X' + S.slice(2)]) {
    const { asked } = await ask(p); assert.equal(asked.length, 1, p); assert.equal(asked[0].url, 'https://meridian.thedatahub.xyz' + p, p + ': as it was asked for');
  }
});

test('any other address is no page: the assets answer it, with 404.html and status 404', async () => {
  for (const p of ['/nothing', '/Leaderboard', '/leaderboard/top10', '/copytrade/agent', '/account/me', '/a/0x12', '/s/0x' + 'c'.repeat(63), '/predict/p/0x' + 'c'.repeat(65), '/x/a/0x' + 'b'.repeat(40), '/market/', '/market/-', '/market/a/b', '/market/a%20b', '/Market/eth-usd', '/market/' + 'a'.repeat(31)]) {
    const { asked } = await ask(p); assert.equal(asked.length, 1, p); assert.equal(asked[0].url, 'https://meridian.thedatahub.xyz' + p, p + ': as it was asked for');
  }
});

test('nothing but reading: another method is refused', async () => {
  for (const method of ['POST', 'PUT', 'DELETE']) { const { res, asked } = await ask('/predict', { method }); assert.equal(res.status, 405); assert.equal(res.headers.get('allow'), 'GET, HEAD'); assert.equal(asked.length, 0); }
});

test('the settings: files first, this script for all of the rest, 404.html for what it passes on', () => {
  const cfg = JSON.parse(fs.readFileSync(path.join(root, 'wrangler.jsonc'), 'utf8').replace(/^\s*\/\/.*$/gm, ''));
  assert.equal(cfg.main, 'worker/site.js'); assert.equal(cfg.assets.binding, 'ASSETS'); assert.equal(cfg.assets.not_found_handling, '404-page'); assert.equal(cfg.assets.html_handling, 'auto-trailing-slash', '/leaderboard is leaderboard.html');
  assert.equal(cfg.assets.run_worker_first, undefined, 'files are served without the script (free, and still there when its daily requests are used up)');
  // from 2025-04-01 on a browser that opens an address without a file gets 404.html without the script, a slip's page too: this flag leaves that to the script
  assert.ok(cfg.compatibility_flags.includes('assets_navigation_has_no_effect'));
  assert.equal(cfg.workers_dev, false); assert.equal(cfg.preview_urls, false);
});
