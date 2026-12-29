// The two steps between the assembled dist/ and the deploy that look at the site as it goes out: its scripts and
// stylesheets made smaller (scripts/minify.mjs) and every page opened in a browser (scripts/check-pages.mjs). No browser
// and no esbuild here: these are the parts that decide.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { SourceMap } from 'node:module';
import { root } from './_load.mjs';
import { main as minify, options, TARGET } from '../scripts/minify.mjs';
import { main as nameAssets } from '../scripts/version-assets.mjs';
import { TIMES, pagesOf, shown, rulesOf, serve, placeOf, faultOf, main as check } from '../scripts/check-pages.mjs';

const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'pages-test-')); test.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const put = (dir, files) => { for (const [f, body] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), typeof body === 'string' ? body : JSON.stringify(body)); } return dir; };
const list = (dir) => fs.readdirSync(dir, { recursive: true }).map((f) => String(f).replace(/\\/g, '/')).filter((f) => /\.\w+$/.test(f)).sort();
const read = (dir, f) => fs.readFileSync(path.join(dir, f), 'utf8'), h10 = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 10);
/** esbuild's part, played: the code without its first line (a comment), and a map that says so */
const VLQ0 = 'AACA';   // the first place of the output is line 2, column 1 of the source
const transform = async (code, o) => { if (code.includes('syntax error')) throw Object.assign(new Error('Transform failed'), { errors: [{ text: 'Unexpected ")"', location: { line: 7 } }] }); return { code: code.split('\n').slice(1).join('\n'), map: o.sourcemap ? JSON.stringify({ version: 3, sources: [o.sourcefile], sourcesContent: [code], names: [], mappings: VLQ0 }) : '', warnings: [] }; };

test('the site\'s scripts and stylesheets are made smaller, one by one, and nothing they share is renamed', async () => {
  const dir = put(tmp(), { 'js/app.js': '// about\napp();\n', 'js/pages/tax.js': '// about\ntax();\n', 'css/app.css': '/* about */\nbody{}\n', 'css/licence.txt': 'text', 'vendor/chart.umd.js': '// as it came\nchart();\n', 'index.html': '<p>' }), said = [];
  const asked = []; assert.equal(await minify(['--dist', dir], { transform: (code, o) => { asked.push(o); return transform(code, o); }, log: (s) => said.push(s) }), 0);
  assert.deepEqual(list(dir), ['css/app.css', 'css/licence.txt', 'index.html', 'js/app.js', 'js/app.js.map', 'js/pages/tax.js', 'js/pages/tax.js.map', 'vendor/chart.umd.js']);
  assert.equal(read(dir, 'js/pages/tax.js'), 'tax();\n'); assert.equal(read(dir, 'css/app.css'), 'body{}\n'); assert.match(read(dir, 'vendor/chart.umd.js'), /as it came/); assert.match(said.join(), /made smaller: 3 files/);
  // no format, no bundling, no names of properties: classic scripts that share window.MD go on doing so. Texts stay readable
  for (const o of asked) { assert.equal(o.minify, true); assert.equal(o.charset, 'utf8'); for (const k of ['format', 'bundle', 'mangleProps', 'globalName', 'drop', 'define', 'treeShaking']) assert.equal(o[k], undefined, k); }
  assert.equal(options('js/pages/home.js').sourcefile, 'home.js'); assert.equal(options('css/app.css').sourcemap, undefined); assert.ok(TARGET.includes('es2020'));
  // a file that cannot be read stops the deploy and says where
  put(dir, { 'js/pages/tax.js': 'syntax error' }); said.length = 0; assert.equal(await minify(['--dist', dir], { transform, log: (s) => said.push(s) }), 1); assert.deepEqual(said, ['::error file=js/pages/tax.js,line=7::js/pages/tax.js line 7: Unexpected ")"']);
});

test('esbuild is a build tool of the site itself, pinned to one version like the others', () => {
  const pkg = JSON.parse(read(root, 'package.json')), lock = JSON.parse(read(root, 'package-lock.json')).packages, v = pkg.devDependencies.esbuild;
  // (not "the one wrangler brings along": the monthly update moves both, seldom to the same)
  assert.match(v, /^\d+\.\d+\.\d+$/); assert.equal(lock['node_modules/esbuild'].version, v); assert.deepEqual(lock[''].devDependencies, pkg.devDependencies, 'the lock file is of this package.json');
});

test('a source map goes out under a name made of its content, and its script says which', async () => {
  const dir = put(tmp(), { 'js/app.js': '// about\napp();\n', 'css/app.css': '/* */\nbody{}\n', 'index.html': '<meta name="md-build" content="dev"><link rel="stylesheet" href="css/app.css"><script defer src="js/app.js"></script>' });
  await minify(['--dist', dir], { transform, log() {} }); const map = read(dir, 'js/app.js.map'), m = `js/app.${h10(map)}.js.map`, code = `app();\n//# sourceMappingURL=app.${h10(map)}.js.map\n`;
  const step = () => nameAssets(['--dist', dir], { env: {}, log() {}, now: 1000 }); assert.equal(await step(), 0);
  assert.deepEqual(list(dir), ['css/app.' + h10('body{}\n') + '.css', 'data/assets.json', 'index.html', `js/app.${h10(code)}.js`, m].sort()); assert.equal(read(dir, `js/app.${h10(code)}.js`), code); assert.equal(read(dir, m), map);
  // only scripts and stylesheets are kept for pages opened earlier: a map belongs to its release
  assert.deepEqual(Object.keys(JSON.parse(read(dir, 'data/assets.json')).files).sort(), ['css/app.' + h10('body{}\n') + '.css', `js/app.${h10(code)}.js`].sort());
  const before = list(dir); assert.equal(await step(), 0); assert.deepEqual(list(dir), before, 'a second run changes nothing');
  // an error's place reads as in the repository
  assert.equal(new SourceMap(JSON.parse(map)).findEntry(0, 0).originalLine, 1);
  assert.equal(placeOf(dir, `http://site.localhost:1/js/app.${h10(code)}.js`, 0, 0), 'js/app.js line 2'); assert.equal(placeOf(dir, 'http://site.localhost:1/js/none.0123456789.js', 4, 2), 'js/none.js line 5:3', 'without a map: its own line');
});

test('the check opens every page the site has', () => {
  const js = list(path.join(root, 'js')).map((f) => read(root, 'js/' + f)).join('\n'), dir = put(tmp(), {
    'data/leaderboard.json': { rows: [{ account: '0xaaaaaaaa01', sid: 's0', inactive: true }, { account: '0xaaaaaaaa02', sid: 's1' }] }, 'data/predict.json': { agg: { bettors: [{ address: '0xbbbbbbbb01' }] } }, 'data/slips/0a.json': { slips: { '0xcccccccc01': {} } }, 'data/levels.json': { markets: [{ id: 'a', ticker: 'XAU-USD' }] }, 'a/0xaaaaaaaa03/index.html': 'x', 's/0xcccccccc02.html': 'x' });
  const pages = pagesOf(dir), has = (p) => assert.ok(pages.includes(p), p);
  for (const [, name] of js.matchAll(/\brouter\.pages\.(\w+) =/g)) if (name !== 'notfound') has(name === 'home' ? '/' : '/' + name);
  for (const [, t] of /const TABS = \[(.*)\];/.exec(read(root, 'js/pages/account.js'))[1].matchAll(/\['(\w+)'/g)) has('/account?address=0xaaaaaaaa02' + (t === 'overview' ? '' : '&tab=' + t));
  for (const [, p] of /const SUB = \[(.*)\];/.exec(read(root, 'js/pages/predict.js'))[1].matchAll(/\['([^']+)'/g)) has(p);
  for (const p of ['/predict/bettor?address=0xbbbbbbbb01', '/predict/p/0xcccccccc01', '/market/xau-usd', '/market/no-such-market', '/copytrade/sim', '/a/0xaaaaaaaa03', '/s/0xcccccccc02.html', '/no-such-page', '/leaderboard/no-such-page']) has(p);
  // and a few old links: a page, one about somebody, a slip, and one to nothing
  for (const p of ['/#/leaderboard?interval=7d', '/#/account?address=0xaaaaaaaa02', '/#/predict/p/0xcccccccc01', '/#/no-such-page']) has(p);
  assert.ok(pagesOf(tmp()).length > 20 && pagesOf(tmp()).includes('/market/btc-usd'), 'without any data too'); assert.deepEqual(['/#/account?address=0xaaaaaaaa02&tab=live', '/a/0xaaaaaaaa03', '/copytrade/sim?address=0xaaaaaaaa02&sub=1'].map(shown), ['#/account?address=0xaaaaaa…&tab=live', '/a/0xaaaaaa…', '/copytrade/sim?address=0xaaaaaa…']);
});

test('dist/ is served as the host serves it: the rules of _headers, a page\'s file at its address, a real 404', async () => {
  const dir = put(tmp(), { 'index.html': 'the page', 'predict.html': 'predict', 'predict/questions.html': 'questions', 'predict/p.html': 'a slip', '404.html': 'no page', 'js/app.js': 'app()', 'assets/fonts/x.woff2': 'a font', 'a/0x1/index.html': 'a share page', '_headers': read(root, '_headers'), 'data/x.json': '{}' }), server = await serve(dir);
  const get = async (p, redirect) => { const r = await fetch(`http://127.0.0.1:${server.address().port}${p}`, { redirect }); return { s: r.status, h: r.headers, t: await r.text() }; };
  try {
    const page = await get('/'), policy = /^ +Content-Security-Policy: (.*)/m.exec(read(root, '_headers'))[1].trim(); assert.equal(page.t, 'the page'); assert.equal(page.h.get('content-security-policy'), policy); assert.match(page.h.get('content-type'), /^text\/html/);
    const js = await get('/js/app.js'); assert.equal(js.h.get('cache-control'), 'public, max-age=31536000, immutable'); assert.equal(js.h.get('x-content-type-options'), 'nosniff'); assert.match(js.h.get('content-type'), /javascript/); assert.equal((await get('/assets/fonts/x.woff2')).h.get('cache-control'), 'public, max-age=2592000');
    const gone = await get('/js/gone.js'); assert.equal(gone.s, 404); assert.match(gone.h.get('content-type'), /^text\/plain/); assert.equal((await get('/data/gone.json')).s, 404);
    assert.equal((await get('/a/0x1')).t, 'a share page'); const route = await get('/predict/questions?q=1'); assert.equal(route.t, 'questions'); assert.equal(route.s, 200); assert.equal(route.h.get('content-security-policy'), policy); assert.equal((await get('/predict')).t, 'predict');
    // one address for each page, as Cloudflare's own server answers (wrangler dev 4.173.1, 25 Dec 2026)
    for (const [p, to] of [['/index.html', '/'], ['/index', '/'], ['/predict/', '/predict'], ['/predict.html?x=1', '/predict?x=1'], ['/predict/questions/?x=1', '/predict/questions?x=1'], ['/a/0x1', '/a/0x1/']]) { const r = await get(p, 'manual'); assert.equal(r.s, 307, p); assert.equal(r.h.get('location'), to, p); }
    // no page has this address; one about somebody is the page's file without a file of its own (worker/site.js)
    for (const p of ['/nothing', '/predict/nothing', '/predict/p/0x12']) { const r = await get(p); assert.equal(r.s, 404, p); assert.equal(r.t, 'no page', p); assert.equal(r.h.get('content-security-policy'), policy); assert.match(r.h.get('content-type'), /^text\/html/); }
    const slip = await get('/predict/p/0x' + 'A'.repeat(64) + '?r=AB12'); assert.equal(slip.s, 200); assert.equal(slip.t, 'a slip'); assert.equal(slip.h.get('content-security-policy'), policy);
    assert.equal((await get('/../package.json')).s, 404); assert.equal((await get('/%2e%2e/%2e%2e/package.json')).s, 404, 'nothing outside dist/');
  } finally { server.close(); }
  assert.deepEqual(rulesOf('# note\n/*\n  A: b: c\n\n/js/*\n  X-Y: z\n  Q: 1\n'), [['/*', [['a', 'b: c']]], ['/js/*', [['x-y', 'z'], ['q', '1']]]]);
});

test('what stops the deploy: an uncaught error, an error in a page\'s code, the policy, a file of the site that does not load; not an answer that did not come', () => {
  const dir = put(tmp(), { 'js/app.js': '' }), own = 'http://site.localhost:1', asked = new Map([['1', own + '/js/pages/tax.0123456789.js'], ['2', 'https://api.meridian.xyz/v1/product'], ['3', own + '/data/home.json']]), f = (m, p) => faultOf(m, p, { dist: dir, own, asked });
  const frame = { url: own + '/js/pages/home.0123456789.js', lineNumber: 11, columnNumber: 4 }, err = (className, description) => ({ type: 'error', args: [{ type: 'object', subtype: 'error', className, description }], stackTrace: { callFrames: [frame] } });
  assert.equal(f('Runtime.exceptionThrown', { exceptionDetails: { text: 'Uncaught', url: own + '/js/app.js', lineNumber: 0, columnNumber: 9, exception: { description: 'SyntaxError: Unexpected token \')\'\n    at x' } } }), 'Uncaught: SyntaxError: Unexpected token \')\' in js/app.js line 1:10');
  assert.equal(f('Runtime.exceptionThrown', { exceptionDetails: { text: 'Uncaught (in promise)', exception: { value: 'no' }, stackTrace: { callFrames: [{ url: 'https://x.test/a.js', lineNumber: 1, columnNumber: 1 }, frame] } } }), 'Uncaught (in promise): no in js/pages/home.js line 12:5');
  // the router prints what a page threw while it was drawn; a request that failed is not the site's fault
  assert.equal(f('Runtime.consoleAPICalled', err('TypeError', 'TypeError: x is not a function\n    at y')), 'TypeError: x is not a function in js/pages/home.js line 12:5');
  // (its own stack says where it was thrown, not the router's line that prints it)
  assert.equal(f('Runtime.consoleAPICalled', err('TypeError', `TypeError: x is not a function\n    at Array.map (<anonymous>)\n    at async Object.mount (${own}/js/pages/status.0123456789.js:3:7)\n    at ${own}/js/router.0123456789.js:1:1`)), 'TypeError: x is not a function in js/pages/status.js line 3:7');
  for (const e of [err('Error', 'Error: Could not reach api.meridian.xyz'), err('TypeError', 'TypeError: Failed to fetch'), { type: 'error', args: [{ type: 'string', value: 'TypeError' }] }, Object.assign(err('TypeError', 'TypeError: x'), { type: 'warning' })]) assert.equal(f('Runtime.consoleAPICalled', e), null);
  assert.equal(f('Runtime.bindingCalled', { name: '__told', payload: JSON.stringify(['script-src-elem', 'inline', own + '/', 8, 1]) }), 'the Content-Security-Policy (_headers) stops a script or style written into the page (script-src-elem) in index.html line 8:1');
  assert.match(f('Runtime.bindingCalled', { name: '__told', payload: JSON.stringify(['connect-src', 'https://other.test', '', 0, 0]) }), /stops https:\/\/other\.test \(connect-src\)$/);
  assert.equal(f('Network.responseReceived', { response: { status: 404, url: own + '/js/pages/tax.0123456789.js' } }), 'js/pages/tax.0123456789.js is not there'); assert.equal(f('Network.responseReceived', { response: { status: 200, url: own + '/js/app.js' } }), null); assert.equal(f('Network.responseReceived', { response: { status: 404, url: own + '/data/home.json' } }), null, 'data a build left out');
  assert.equal(f('Network.loadingFailed', { requestId: '1', errorText: 'net::ERR_ABORTED' }), 'js/pages/tax.0123456789.js is not there'); for (const p of [{ requestId: '1', canceled: true }, { requestId: '2', errorText: 'net::ERR_NAME_NOT_RESOLVED' }, { requestId: '3', errorText: 'x' }]) assert.equal(f('Network.loadingFailed', p), null);
  // a stylesheet that is not there is a request Chrome "canceled": the page's own error event tells
  assert.equal(f('Runtime.bindingCalled', { name: '__told', payload: JSON.stringify(['error', own + '/css/app.0123456789.css']) }), 'css/app.0123456789.css is not there'); assert.equal(f('Runtime.bindingCalled', { name: '__told', payload: JSON.stringify(['error', own + '/js/app.js']) }), 'js/app.js did not load');
  assert.equal(f('Runtime.bindingCalled', { name: '__told', payload: JSON.stringify(['error', 'https://other.test/x.png']) }), null);
  assert.equal(f('Page.loadEventFired', {}), null);
});

/** A browser that only plays. does(page, n) → what the page does when it is opened for the n-th time: { text: how much there is to read, missing: a file, status: the page's own, old: the '#/' stays in its address, hangs, ends: the browser does, dies: the same while the page is read } */
const player = (does) => async () => {
  const hear = new Map(), now = new Map(), times = new Map(); let n = 0;
  return { on: (s, fn) => hear.set(s, fn), close: async () => {}, send: async (method, p, s) => {
    if (method === 'Target.createBrowserContext') return { browserContextId: String(++n) }; if (method === 'Target.createTarget') return { targetId: p.browserContextId }; if (method === 'Target.attachToTarget') return { sessionId: p.targetId };
    if (method === 'Page.navigate') { const own = new URL(p.url).origin, page = shown(p.url.slice(own.length)), k = (times.get(page) || 0) + 1, d = does(page, k) || {}; times.set(page, k); now.set(s, d); if (d.ends) throw new Error('Chrome closed'); if (d.missing) hear.get(s)('Network.responseReceived', { response: { status: 404, url: own + d.missing } }); if (d.status) hear.get(s)('Network.responseReceived', { type: 'Document', response: { status: page.includes('#') ? 200 : d.status, url: p.url } }); }
    if (method === 'Runtime.evaluate' && now.get(s).dies) throw new Error('Chrome closed');
    if (method === 'Runtime.evaluate') return now.get(s).hangs ? new Promise(() => {}) : { result: { value: [now.get(s).text ?? 500, false, !!now.get(s).old] } };
    return {};
  } };
};
test('a page that fails twice stops the deploy, and a cause many pages share is said once; a hiccup does not, nor a browser that ends on the way', async (t) => {
  const was = Object.assign({}, TIMES); t.after(() => Object.assign(TIMES, was)); Object.assign(TIMES, { empty: 150, quiet: 1, settle: 50 });
  const dir = put(tmp(), { _headers: '', 'index.html': '' }), run = async (does, only = '/predict') => { const said = []; return [await check(['--dist', dir, '--chrome', path.join(root, 'package.json'), '--only', only, '--jobs', '12'], { log: (s) => said.push(s), launch: player(does) }), said]; };
  let [code, said] = await run(() => null); assert.equal(code, 0); assert.match(said.join('\n'), /^pages: 11 opened in \S+ s, all in order$/);
  [code, said] = await run((page, n) => (page === '/predict/vig' && n === 1 ? { missing: '/js/a.js' } : null)); assert.equal(code, 0, said.join());
  [code, said] = await run((page) => (page === '/predict/vig' ? { missing: '/js/a.js' } : page === '/predict/makers' ? { text: 0 } : page === '/predict' ? { hangs: true } : null));
  assert.equal(code, 1); assert.deepEqual(said.slice(0, 3), ['::error title=A page is broken::/predict: it is busy without an end (no answer in 0.15 s)', '::error title=A page is broken::/predict/makers: nothing on it after 0.15 s', '::error title=A page is broken::/predict/vig: js/a.js is not there']); assert.match(said[3], /broken: 3$/);
  [code, said] = await run(() => ({ missing: '/js/a.js' })); assert.equal(code, 1); assert.match(said.join('\n'), /^::error title=A page is broken::\/predict, \/predict\/bettors, \/predict\/bettor and 8 more: js\/a\.js is not there\npages: 11 opened in \S+ s, broken: 11$/);
  // a browser that ends says nothing about the site; what it saw before still counts
  for (const how of [{ ends: true }, { dies: true }]) { [code, said] = await run(() => how); assert.equal(code, 0, said.join()); assert.match(said.join('\n'), /^::warning title=Pages not checked::11 of 11 pages were not opened: Chrome ended on the way\n/); }
  [code, said] = await run((page, n) => (page === '/predict/vig' ? { missing: '/js/a.js', ends: n === 2 } : null)); assert.equal(code, 1); assert.match(said.join('\n'), /\/predict\/vig: js\/a\.js is not there/);
  // the page comes from a file, not as the answer for an address without one; an old link becomes the page's address
  [code, said] = await run((page) => (page === '/predict/vig' ? { status: 404 } : page.startsWith('#/predict/p/') ? { old: true } : null)); assert.equal(code, 1); assert.deepEqual(said.slice(0, 2), ['::error title=A page is broken::/predict/vig: it comes with status 404, not 200', '::error title=A page is broken::#/predict/p/0x111111…: an old link stays at its #/ address']);
  [code, said] = await run(() => ({ status: 200 }), '/no-such-page'); assert.equal(code, 1); assert.deepEqual(said, ['::error title=A page is broken::/no-such-page, /leaderboard/no-such-page: it comes with status 200, not 404', said[1]]);
});

test('without a browser the check says so, leaves nothing behind, and the site goes out', async () => {
  const said = [], dist = put(tmp(), { _headers: '' }), place = tmp(), set = { PATH: '', CHROME_PATH: '', TMPDIR: place, TMP: place, TEMP: place, GITHUB_OUTPUT: path.join(dist, 'out.txt') }, was = Object.keys(set).map((k) => [k, process.env[k]]); Object.assign(process.env, set);
  try { assert.equal(os.tmpdir(), place); assert.equal(await check(['--dist', dist, '--chrome', path.join(root, 'package.json')], { log: (s) => said.push(s) }), 0); } finally { for (const [k, v] of was) if (v == null) delete process.env[k]; else process.env[k] = v; }
  assert.deepEqual(fs.readdirSync(place), [], 'the folder made for Chrome');
  assert.match(said.join('\n'), /::warning title=Pages not checked::Chrome did not start: the site goes out without its page check/);
  assert.equal(read(dist, 'out.txt'), 'unchecked=Chrome did not start\n', 'and the health job is told');
});
