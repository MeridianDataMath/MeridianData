// The files the deploy makes of index.html, one for each page (scripts/build-pages.mjs): what search engines, link previews
// and readers without JavaScript find at an address, the page for an address that is none, and the sitemap. No network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { root } from './_load.mjs';
import { PAGES, fileOf, pageFile, main } from '../scripts/build-pages.mjs';
import { main as nameAssets } from '../scripts/version-assets.mjs';

const SITE = 'https://meridian.thedatahub.xyz', read = (f) => fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n'), INDEX = read(path.join(root, 'index.html')), APP = read(path.join(root, 'js/app.js'));
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'page-files-')); test.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const put = (dir, files) => { for (const [f, body] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), body); } return dir; };
const list = (dir) => fs.readdirSync(dir, { recursive: true }).map((f) => String(f).replace(/\\/g, '/')).filter((f) => /\.\w+$/.test(f)).sort();
// two markets of the day, one with a name, and one whose ticker makes no file name
const LEVELS = { 'data/levels.json': JSON.stringify({ v: 1, builtAt: 1, rows: [], markets: [{ id: 'a', ticker: 'XAU-USD', name: 'Gold' }, { id: 'b', ticker: 'ANT-USD' }, { id: 'c', ticker: '../x' }, { id: 'd' }, null] }) };
const make = (files) => { const dir = put(tmp(), Object.assign({ 'index.html': INDEX, 'robots.txt': read(path.join(root, 'robots.txt')) }, files)), said = []; assert.equal(main(['--dist', dir], { log: (s) => said.push(s) }), 0); return { dir, said, of: (f) => read(path.join(dir, f)) }; };
const one = (html, re) => { const all = Array.from(html.matchAll(new RegExp(re, 'g'))); assert.equal(all.length, 1, re); return all[0][1]; };
const plain = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');

test('every page has a file of its own: its title, description and address, and a sentence without JavaScript', () => {
  const { of } = make(), seen = new Set();
  for (const p of PAGES) {
    const html = of(fileOf(p.path)), meta = (k) => plain(one(html, `<meta ${k}" content="([^"]*)">`));
    const title = plain(one(html, '<title>([^<]*)</title>')), about = meta('name="description');
    if (p.path !== '/') {
      assert.equal(title, p.title + ' · MeridianDataHub (unofficial)', p.path); assert.equal(meta('property="og:title'), title); assert.equal(meta('name="twitter:title'), title);
      assert.ok(about.startsWith(p.about) && /not affiliated with Meridian\.$/.test(about), p.path); assert.equal(meta('property="og:description'), about); assert.equal(meta('name="twitter:description'), about);
    } else for (const k of ['name="description', 'property="og:title', 'property="og:description', 'name="twitter:title']) assert.equal(meta(k), plain(one(INDEX, `<meta ${k}" content="([^"]*)">`)), 'the home page keeps its own words');
    // the page's own address, without an account, a wallet or a slip; none asks to be left out by itself
    assert.equal(one(html, '<link rel="canonical" href="([^"]*)">'), SITE + p.path); assert.equal(meta('property="og:url'), SITE + p.path); assert.doesNotMatch(html, /name="robots"|name="md-page"/);
    assert.ok(about.length > 60 && about.length < 400 && !seen.has(about), p.path); seen.add(about);
    assert.match(html, /<main class="main" id="main">\s*<div id="banner"><\/div>\s*<noscript><div class="page"><p>[^<]+<\/p><\/div><\/noscript>\s*<div class="page late"><p>This page is taking long to start\. [^<]*too old[^<]*<\/p><\/div>\s*<\/main>/); assert.ok(plain(html).includes(`<p>${p.about} This page is drawn in your browser and needs JavaScript.</p>`));
    // real addresses are what the <base> says, before the first script asks; nothing leads behind the '#' any more
    assert.ok(html.indexOf('<base href="/">') > 0 && html.indexOf('<base href="/">') < html.indexOf('<script')); one(html, '(<base )'); assert.doesNotMatch(html, /href="#/);
    // the same scripts as index.html's: the policy names the written ones by their content (_headers)
    const code = (h) => Array.from(h.matchAll(/<script[^>]*>[^]*?<\/script>/g), (m) => m[0]); assert.deepEqual(code(html), code(INDEX)); assert.equal(code(html).length > 20, true);
  }
});

test('the files\' titles are those the page puts in its tab, and every page of the site is in the list', () => {
  const named = (name) => Object.fromEntries(Array.from(new RegExp(`const ${name} = \\{([^]*?)\\};`).exec(APP)[1].matchAll(/(?:'([^']+)'|(\w+)): '([^']+)'/g), (m) => [m[1] || m[2], m[3]])), titles = named('TITLES'), byPath = named('PATH_TITLES');
  assert.match(APP, /document\.title = \(tabTitle \? tabTitle \+ ' · ' : ''\) \+ 'MeridianDataHub \(unofficial\)';/); assert.ok(APP.includes(`route.path.startsWith('/predict/p/') ? '${PAGES.find((p) => p.path === '/predict/p').title}'`));
  for (const p of PAGES) if (p.path !== '/' && p.path !== '/predict/p') assert.equal(p.title, byPath[p.path] || titles[p.path.slice(1).split('/')[0]], p.path);
  for (const p of [...Object.keys(byPath), ...Object.keys(titles).filter((n) => n !== 'home').map((n) => '/' + n)]) assert.ok(PAGES.some((x) => x.path === p), p);
});

test('an address that is no page has a file that says so, for no search index', () => {
  const html = make().of('404.html');
  assert.equal(one(html, '<title>([^<]*)</title>'), 'Page not found · MeridianDataHub (unofficial)'); assert.equal(one(html, '<meta name="robots" content="([^"]*)">'), 'noindex');
  assert.equal(one(html, '<meta name="md-page" content="([^"]*)">'), 'none', 'what js/router.js goes by'); assert.doesNotMatch(html, /rel="canonical"|og:url/); assert.ok(html.includes('<p>There is no page at this address.</p>')); assert.ok(html.includes('<base href="/">'));
});

test('the sitemap names the pages that show something by themselves, and robots.txt names the sitemap', () => {
  const { dir, of, said } = make(), urls = Array.from(of('sitemap.xml').matchAll(/<loc>([^<]+)<\/loc>/g), (m) => m[1]);
  assert.deepEqual(urls, ['/', '/dashboard', '/leaderboard', '/favorites', '/copytrade', '/tax', '/predict', '/predict/bettors', '/predict/questions', '/predict/makers', '/predict/vig', '/status'].map((p) => SITE + p));
  assert.equal(of('robots.txt'), read(path.join(root, 'robots.txt')) + `Sitemap: ${SITE}/sitemap.xml\n`); assert.match(said.join(), /^17 pages with an address of their own \(0 of them a market's\), 12 in sitemap\.xml, and 404\.html$/);
  // the copy agent's page is one of the site run locally only
  assert.deepEqual(list(dir).filter((f) => /agent/.test(f)), []); assert.ok(!PAGES.some((p) => /agent/.test(p.path)));
  const before = Object.fromEntries(list(dir).map((f) => [f, of(f)])); assert.equal(main(['--dist', dir], { log() {} }), 0); assert.deepEqual(Object.fromEntries(list(dir).map((f) => [f, of(f)])), before, 'a second run changes nothing');
});

test('each market of the day has a file and a line in the sitemap, by its ticker in small letters; without data/levels.json only the page for all of them', () => {
  const { dir, of, said } = make(LEVELS), html = of('market/xau-usd.html'), meta = (h2, k) => plain(one(h2, `<meta ${k}" content="([^"]*)">`)), urls = Array.from(of('sitemap.xml').matchAll(/<loc>([^<]+)<\/loc>/g), (m) => m[1]);
  assert.deepEqual(list(dir).filter((f) => /^market/.test(f)), ['market.html', 'market/ant-usd.html', 'market/xau-usd.html']); assert.deepEqual(urls.slice(-2), [SITE + '/market/xau-usd', SITE + '/market/ant-usd']); assert.ok(!urls.includes(SITE + '/market')); assert.match(said.join(), /^19 pages .*\(2 of them a market's\), 14 in sitemap\.xml/);
  assert.equal(plain(one(html, '<title>([^<]*)</title>')), 'XAU-USD (Gold): price, funding, open interest · MeridianDataHub (unofficial)'); assert.match(meta(html, 'name="description'), /^Gold \(XAU-USD\) on the Meridian exchange, live: price, funding, open interest/); assert.equal(one(html, '<link rel="canonical" href="([^"]*)">'), SITE + '/market/xau-usd'); assert.equal(meta(html, 'property="og:url'), SITE + '/market/xau-usd');
  assert.equal(plain(one(of('market/ant-usd.html'), '<title>([^<]*)</title>')), 'ANT-USD: price, funding, open interest · MeridianDataHub (unofficial)'); assert.match(html, /<base href="\/">/);
});

test('an index.html without one of the tags stops the deploy: no page goes out under another one\'s name', () => {
  for (const tag of ['<meta charset="utf-8">', '<title>MeridianDataHub · unofficial Meridian analytics</title>', '<link rel="canonical" href="https://meridian.thedatahub.xyz/">', '<div id="banner"></div>', ...['name="description"', 'property="og:url"', 'property="og:title"', 'property="og:description"', 'name="twitter:title"', 'name="twitter:description"'].map((k) => new RegExp(`<meta ${k} [^>]*>`).exec(INDEX)[0])]) {
    assert.ok(INDEX.includes(tag), tag); assert.throws(() => pageFile(INDEX.replace(tag, ''), PAGES[2]), /^Error: index\.html has 0 times /, tag); assert.throws(() => pageFile(INDEX.replace(tag, tag + tag), PAGES[2]), /^Error: index\.html has 2 times /, tag);
  }
});

test('every page gets the names by content and the same build id: whichever is open is compared with the live one', async () => {
  const { dir, of } = make(Object.fromEntries(Array.from(INDEX.matchAll(/(?:src|href)="((?:js|css|vendor)\/[^"]+)"/g), (m) => [m[1], '/* ' + m[1] + ' */']).concat([['js/share.js', 'share'], ['a/0x1.html', '<script src="/js/share.js" defer></script>']])));
  assert.equal(await nameAssets(['--dist', dir], { env: {}, log() {}, now: 1000 }), 0);
  const refs = (h) => Array.from(h.matchAll(/(?:src|href)="((?:js|css|vendor)\/[^"]+)"/g), (m) => m[1]), id = one(of('index.html'), '<meta name="md-build" content="([0-9a-f]{12})">');
  for (const f of [...PAGES.map((p) => fileOf(p.path)), '404.html']) { assert.equal(one(of(f), '<meta name="md-build" content="([^"]*)">'), id, f); assert.deepEqual(refs(of(f)), refs(of('index.html')), f); }
  assert.ok(refs(of('index.html')).every((r) => /\.[0-9a-f]{10}\.(js|css)$/.test(r))); assert.match(of('a/0x1.html'), /^<script src="\/js\/share\.[0-9a-f]{10}\.js" defer><\/script>$/);
});

test('the leaderboard goes out a second time without what only the cards and Copy trading read, cut from the very file beside it', () => {
  const whole = { builtAt: 5, accounts: 3, carried: 1, control: { pnl: { of: 2, off: 0 } }, rows: [{ sid: 'a', account: '0x1', equity: 1.25, curve: [[1, 0], [2, 5]], copy: { n: 5, copy: 1 }, stats: { all: { pnl: 3 } } }, { sid: 'b', account: '0x2', carried: true, stats: {} }] };
  const { dir, of } = make({ 'data/leaderboard.json': JSON.stringify(whole) }), lite = () => JSON.parse(of('data/leaderboard-lite.json'));
  assert.deepEqual(lite(), { ...whole, rows: [{ sid: 'a', account: '0x1', equity: 1.25, stats: { all: { pnl: 3 } } }, whole.rows[1]] }); assert.equal(of('data/leaderboard.json'), JSON.stringify(whole), 'the whole one stays');
  // made again of a newer one: never of two builds
  put(dir, { 'data/leaderboard.json': JSON.stringify({ builtAt: 6, rows: [] }) }); main(['--dist', dir], { log() {} }); assert.deepEqual(lite(), { builtAt: 6, rows: [] });
  // none to cut, or one that is none: the deploy goes on without it, and the pages load the whole one
  assert.ok(!list(make().dir).some((f) => /lite/.test(f))); const half = make({ 'data/leaderboard.json': '{"builtAt":1,"rows":[{"si' }); assert.ok(!list(half.dir).some((f) => /lite/.test(f))); assert.match(half.said.join('\n'), /::warning::.*leaderboard-lite\.json/); assert.ok(half.of('leaderboard.html').length > 1000);
});
