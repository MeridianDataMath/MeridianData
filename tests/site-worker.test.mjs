/** The site's Worker (worker/site.js): what has no file. Everything else never reaches it. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import worker from '../worker/site.js';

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

test('the address of a page is answered with the site\'s page, asked for as "/" so that it carries the page\'s own headers', async () => {
  for (const p of ['/predict/questions', '/leaderboard', '/a/0x' + 'B'.repeat(40), '/p/0x' + 'b'.repeat(40) + '/', '/s/0x' + 'c'.repeat(64) + '?r=ABCD1234', '/predict/p/0x' + 'c'.repeat(64)]) {
    const { res, asked } = await ask(p, { headers: { 'if-none-match': '"x"' } });
    assert.equal(res.status, 200, p); assert.equal(asked.length, 1, p); assert.equal(asked[0].url, 'https://meridian.thedatahub.xyz/', p); assert.equal(asked[0].headers.get('if-none-match'), '"x"', p);
  }
  assert.equal((await ask('/predict', { method: 'HEAD' })).asked[0].method, 'HEAD');
});

test('nothing but reading: another method is refused', async () => {
  for (const method of ['POST', 'PUT', 'DELETE']) { const { res, asked } = await ask('/predict', { method }); assert.equal(res.status, 405); assert.equal(res.headers.get('allow'), 'GET, HEAD'); assert.equal(asked.length, 0); }
});

test('the settings: files first, this script only for the rest, a page for a browser that opens an address', () => {
  const cfg = JSON.parse(fs.readFileSync(path.join(root, 'wrangler.jsonc'), 'utf8').replace(/^\s*\/\/.*$/gm, ''));
  assert.equal(cfg.main, 'worker/site.js'); assert.equal(cfg.assets.binding, 'ASSETS'); assert.equal(cfg.assets.not_found_handling, 'single-page-application');
  assert.equal(cfg.assets.run_worker_first, undefined, 'files are served without the script (free, and still there when its daily requests are used up)');
  assert.ok(cfg.compatibility_date >= '2025-04-01', 'from this date on a navigation gets index.html without the script');
  assert.equal(cfg.workers_dev, false); assert.equal(cfg.preview_urls, false);
});
