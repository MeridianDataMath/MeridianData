// The two steps between the assembled dist/ and the deploy that look at the site as it goes out: its scripts and
// stylesheets made smaller (scripts/minify.mjs) and every page opened in a browser (scripts/check-pages.mjs). No browser
// and no esbuild here: these are the parts that decide.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { SourceMap } from 'node:module';
import { root } from './_load.mjs';
import { tmp } from './_tmp.mjs';
import { main as minify, options, TARGET } from '../scripts/minify.mjs';
import { main as nameAssets } from '../scripts/version-assets.mjs';
import { TIMES, MANY, READ, pagesOf, shown, rulesOf, serve, placeOf, faultOf, main as check } from '../scripts/check-pages.mjs';

const warned = []; process.on('warning', (w) => warned.push(w.name));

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
  // each map is read once: a page may fail in a thousand places
  for (const f of list(dir).filter((x) => x.endsWith('.map'))) fs.rmSync(path.join(dir, f)); assert.equal(placeOf(dir, `http://site.localhost:1/js/app.${h10(code)}.js`, 0, 0), 'js/app.js line 2');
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
    // an address nobody can read is answered as well: unanswered, one of them ended the whole run
    for (const p of ['/%', '/assets/50%.png', '/data/%zz.json', '/market/%E0%A4%A', '//']) assert.ok([400, 404].includes((await get(p)).s), p); assert.equal((await get('/')).t, 'the page');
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
  // (one of the browser's own functions that refuses is a mistake in the code as well; a request that was given up is none)
  assert.equal(f('Runtime.consoleAPICalled', err('DOMException', 'InvalidCharacterError: The tag name is not valid\n    at y')), 'InvalidCharacterError: The tag name is not valid in js/pages/home.js line 12:5');
  for (const e of [err('Error', 'Error: Could not reach api.meridian.xyz'), err('TypeError', 'TypeError: Failed to fetch'), err('DOMException', 'AbortError: Aborted'), err('DOMException', 'TimeoutError: signal timed out'), { type: 'error', args: [{ type: 'string', value: 'TypeError' }] }, Object.assign(err('TypeError', 'TypeError: x'), { type: 'warning' })]) assert.equal(f('Runtime.consoleAPICalled', e), null);
  assert.equal(f('Runtime.bindingCalled', { name: '__told', payload: JSON.stringify(['script-src-elem', 'inline', own + '/', 8, 1]) }), 'the Content-Security-Policy (_headers) stops a script or style written into the page (script-src-elem) in index.html line 8:1');
  assert.match(f('Runtime.bindingCalled', { name: '__told', payload: JSON.stringify(['connect-src', 'https://other.test', '', 0, 0]) }), /stops https:\/\/other\.test \(connect-src\)$/);
  assert.equal(f('Network.responseReceived', { response: { status: 404, url: own + '/js/pages/tax.0123456789.js' } }), 'js/pages/tax.0123456789.js is not there'); assert.equal(f('Network.responseReceived', { response: { status: 200, url: own + '/js/app.js' } }), null); assert.equal(f('Network.responseReceived', { response: { status: 404, url: own + '/data/home.json' } }), null, 'data a build left out'); assert.equal(f('Network.responseReceived', { response: { status: 400, url: own + '/assets/50%.png' } }), 'assets/50%.png is not there', 'an address nobody can read');
  assert.equal(f('Network.loadingFailed', { requestId: '1', errorText: 'net::ERR_ABORTED' }), 'js/pages/tax.0123456789.js is not there'); for (const p of [{ requestId: '1', canceled: true }, { requestId: '2', errorText: 'net::ERR_NAME_NOT_RESOLVED' }, { requestId: '3', errorText: 'x' }]) assert.equal(f('Network.loadingFailed', p), null);
  // a stylesheet that is not there is a request Chrome "canceled": the page's own error event tells
  assert.equal(f('Runtime.bindingCalled', { name: '__told', payload: JSON.stringify(['error', own + '/css/app.0123456789.css']) }), 'css/app.0123456789.css is not there'); assert.equal(f('Runtime.bindingCalled', { name: '__told', payload: JSON.stringify(['error', own + '/js/app.js']) }), 'js/app.js did not load');
  assert.equal(f('Runtime.bindingCalled', { name: '__told', payload: JSON.stringify(['error', 'https://other.test/x.png']) }), null);
  assert.equal(f('Page.loadEventFired', {}), null);
});

test('what there is to read on a page: its words without "Loading…", and none where it is not shown', () => {
  const at = (route, hash = '') => new Function('document', 'location', 'return ' + READ)({ querySelector: (s) => { assert.equal(s, '#main .route'); return route; } }, { hash });
  const route = (words, loading, boxes = 1) => ({ getClientRects: () => ({ length: boxes }), querySelector: () => (loading ? {} : null), cloneNode: () => { const copy = { textContent: words + loading, querySelectorAll: () => (loading ? [{ remove() { copy.textContent = words; } }] : []) }; return copy; } });
  assert.deepEqual(at(null), [0, true]); assert.deepEqual(at(route('  some words ', '')), [10, false, false]); assert.deepEqual(at(route('words', 'Loading…'), '#/old'), [5, true, true]);
  assert.deepEqual(at(route('words', '', 0)), [0, true], 'a rule of the stylesheet hides it');
});

/** A browser that only plays. does(page, n, b) → what the page does when it is opened for the nth time in the bth browser: { text: how much there
 *  is to read (a list: at the first question, the second, …), coming: some of it still is, way: a request is under way (for so many ms), missing: a file, late: a file by the third question, cough: a file so many ms after the page was opened,
 *  status: the page's own, refused: what Chrome says why it did not open it, quits: Chrome ends so many ms after the page was opened, stalls: it answers nothing more from then on,
 *  loads: so many documents by the first question, old: the '#/' stays in its address (a list as well), silent: nobody says that it is on its way, hangs, crashes, falls: the same before it is on its way, strange: a
 *  message of another form, ends: the browser does (a text: what it says to that), dies: the same while the page is read (from so many ms on), freezes: the browser answers nothing more,
 *  floods: so many messages that say nothing, once it is asked something }.
 *  does.blank(k, b) → what the kth window does before a page is in it: 'stuck' (it does not open), 'mute' (no answer), 'dead' (its process is), 'refused';
 *  'bug': the check itself is wrong. does.start(b): the bth does not start. does.clings: its windows do not close. does.closing: a browser that is being
 *  closed takes its time, and pages lose files over it. does.asked hears every question */
const ended = (what = 'Chrome ended on the way') => Object.assign(new Error(what), { chrome: true }), pause = (ms) => new Promise((r) => setTimeout(r, ms));
const player = (does, count) => async () => {
  const hear = new Map(), now = new Map(), times = new Map(), out = [], b = ++count.started; let n = 0, shut = false, frozen = false; if (does.start && does.start(b)) { count.closed++; throw new Error('it ended with 1'); }
  const never = () => new Promise((ok, no) => out.push(no)), blank = (k) => (does.blank && does.blank(+k, b)) || '', dies = (s) => setTimeout(hear.get(s), 5, 'Inspector.targetCrashed', {}), lost = (s, f) => hear.get(s)('Network.responseReceived', { response: { status: 404, url: now.get(s).own + f } });
  return { on: (s, fn) => hear.set(s, fn), close: async () => { count.closed++; shut = !does.closing; if (does.closing) { await pause(20); for (const s of now.keys()) lost(s, '/js/closing.js'); await pause(300); shut = true; } for (const no of out) no(ended()); }, send: async (method, p, s) => {
    if (does.asked) does.asked(method, p, b); if (shut) throw ended(); if (frozen) return never();
    if (method === 'Target.createBrowserContext') return { browserContextId: String(++n) };
    if (method === 'Target.createTarget') return blank(p.browserContextId) === 'stuck' ? never() : { targetId: p.browserContextId };
    if (method === 'Target.attachToTarget') { const w = blank(p.targetId); if (w === 'refused') throw ended('Chrome answered: No target with given id found'); if (w === 'bug') throw new TypeError('x is not a function'); return { sessionId: p.targetId }; }
    if (method === 'Page.enable' && /mute|dead/.test(blank(s))) { if (blank(s) === 'dead') dies(s); return never(); }
    if (method === 'Page.navigate') {
      const own = new URL(p.url).origin, page = shown(p.url.slice(own.length)), k = (times.get(page) || 0) + 1, d = Object.assign({ own, from: Date.now() }, does(page, k, b)), say = hear.get(s); times.set(page, k); now.set(s, d); if (d.ends) throw ended(d.ends === true ? undefined : d.ends); if (d.missing) lost(s, d.missing); if (d.strange) setTimeout(say, 1, ...d.strange); frozen = !!d.freezes;
      if (d.quits) setTimeout(() => { shut = true; for (const no of out) no(ended()); }, d.quits); if (d.stalls) setTimeout(() => { frozen = true; }, d.stalls); if (d.cough) setTimeout(lost, d.cough, s, '/js/late.js');
      if (d.way) say('Network.requestWillBeSent', { requestId: 'r9', request: { url: own + '/data/home.json' } }); if (d.way > 1) setTimeout(say, d.way, 'Network.loadingFinished', { requestId: 'r9' }); if (d.status) say('Network.responseReceived', { type: 'Document', response: { status: page.includes('#') ? 200 : d.status, url: p.url } }); if (d.falls) dies(s); if (d.silent || d.falls) return never(); if (d.refused) return { errorText: d.refused };
    }
    if (method === 'Runtime.evaluate' && now.get(s).dies && !(Date.now() - now.get(s).from < now.get(s).dies)) throw ended();
    if (method === 'Runtime.evaluate' && now.get(s).late && (now.get(s).asked = (now.get(s).asked || 0) + 1) === 3) lost(s, now.get(s).late);
    if (method === 'Runtime.evaluate' && now.get(s).crashes) dies(s);
    if (method === 'Runtime.evaluate' && !now.get(s).said) { const d = now.get(s), say = hear.get(s); d.said = true; for (let i = 0; i < (d.floods || 0); i++) say('Runtime.consoleAPICalled', { type: 'log', args: [] }); for (let i = 0; i < (d.loads || 0); i++) say('Network.responseReceived', { type: 'Document', response: { status: 200, url: d.own + '/' } }); }
    if (method === 'Runtime.evaluate') { const d = now.get(s), at = (x) => (Array.isArray(x) ? x[Math.min(d.nth, x.length) - 1] : x); d.nth = (d.nth || 0) + 1; return d.hangs || d.crashes ? never() : { result: { value: [at(d.text ?? 500), !!d.coming, !!at(d.old)] } }; }
    if (method === 'Target.disposeBrowserContext' && does.clings) return never();
    return {};
  } };
};
/** The check of the eleven Predict pages with that browser. version: what the workflow says in NEW_VERSION ('true', 'false'; null: by hand). played: the time is no real one; it stands
 *  until the browser is there and goes on by a millisecond whenever nothing is left to do: a machine that stalls for a second takes none of it → the exit code, what was said, what the
 *  health job is told, how long it took (in that time) and how many browsers */
const look = async (version, does, { only = '/predict', jobs = '12', times = {}, files = { _headers: '', 'index.html': '' }, played = false, said = [] } = {}) => {
  const was = Object.assign({}, TIMES), env = { NEW_VERSION: version, GITHUB_OUTPUT: path.join(tmp(), 'out.txt') }, before = Object.keys(env).map((k) => [k, process.env[k]]), set = (all) => { for (const [k, v] of all) if (v == null) delete process.env[k]; else process.env[k] = v; }, count = { started: 0, closed: 0 }, real = performance.now(); let over = !played;
  Object.assign(TIMES, { ask: 5, empty: 60, quiet: 1, settle: 50 }, times); set(Object.entries(env)); if (played) mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
  const time = () => (played ? Date.now() : performance.now()), began = time();
  try {
    const going = check(['--dist', put(tmp(), files), '--chrome', path.join(root, 'package.json'), '--only', only, '--jobs', jobs], { log: (s) => said.push(s), launch: player(does, count) }); if (played) going.then(() => { over = true; }, () => { over = true; });
    while (!over) { if (performance.now() - real > 30000) throw new Error('the check does not come to an end'); if (count.started) mock.timers.tick(1); await new Promise((r) => setImmediate(r)); }
    const code = await going; return { code, said, text: said.join('\n'), told: fs.existsSync(env.GITHUB_OUTPUT) ? fs.readFileSync(env.GITHUB_OUTPUT, 'utf8') : '', took: time() - began, browsers: count.started };
  } finally { if (played) mock.timers.reset(); Object.assign(TIMES, was); set(before); if (over) assert.equal(count.closed, count.started, 'every Chrome is closed again'); }
};
const VIG = '/predict/vig', MAKERS = '/predict/makers', MISS = { missing: '/js/a.js' }, ORDER = /(?:^|\n)pages: 11 opened in \S+ s, all in order$/, ALL = ['true', 'false', null];
const fine = (r, note = '') => { assert.equal(r.code, 0, note + JSON.stringify(r.text)); assert.equal(r.told, '', note); assert.match(r.text, ORDER, note); };   // (at the start of a line in the log its notes would be GitHub's)
const stops = (r, says, note = '') => { assert.equal(r.code, 1, note + JSON.stringify(r.text)); assert.equal(r.told, '', note); assert.match(r.text, says, note); };
/** Chrome's trouble without the pages that were open then, which it names */
const bare = (s) => s.replace(/ \(open then: [^)]*\)/g, '');
const goesOut = (r, why, note = '') => { assert.equal(r.code, 0, note + JSON.stringify(r.text)); assert.equal(bare(r.told), `unchecked=${why}\n`, note); assert.equal(bare(r.said.at(-1)), `::warning title=Pages not checked::${why}: the site goes out without its whole page check (scripts/check-pages.mjs)`, note); assert.ok(!r.text.includes('::error'), note + JSON.stringify(r.text)); };
const THEN = ': a new version waits for the next run then, and the new data with it. If the next runs say the same, take it back (docs/publishing.md)', NO_END = 'it sends messages without an end (it asks for something or prints, again and again)';
const waits = (r, why, note = '') => { assert.equal(r.code, 1, note + JSON.stringify(r.text)); assert.equal(r.told, '', note); assert.equal(bare(r.said.at(-1)), `::error title=Pages not checked::${why}${THEN}`, note); };
const VIG_MISSES = /(?:^|\n)::error title=A page is broken::\/predict\/vig: js\/a\.js is not there\n/;

test('a page that fails twice stops the deploy, and a cause many pages share is said once; a hiccup does not', async () => {
  for (const version of ALL) {
    let r = await look(version, () => null); fine(r); assert.equal(r.said.length, 1); assert.equal(r.browsers, 1);
    r = await look(version, (page, n) => (page === VIG && n === 1 ? MISS : null)); fine(r); assert.equal(r.said.length, 1);
    r = await look(version, (page) => (page === VIG ? MISS : page === MAKERS ? { text: 0 } : page === '/predict' ? { hangs: true } : null)); stops(r, /broken: 3$/); assert.equal(r.browsers, 1);
    assert.deepEqual(r.said.slice(0, 3), ['::error title=A page is broken::/predict: it is busy without an end, or waits at a dialog (no answer in 0.06 s)', '::error title=A page is broken::/predict/makers: nothing on it after 0.06 s (or fewer than 20 characters)', '::error title=A page is broken::/predict/vig: js/a.js is not there']);
    stops(await look(version, () => MISS), /^::error title=A page is broken::\/predict, \/predict\/bettors, \/predict\/bettor and 8 more: js\/a\.js is not there\npages: 11 opened in \S+ s, broken: 11$/);
  }
  // (with Chrome's own words, where it says why there is nothing)
  for (const version of ALL) stops(await look(version, (page) => (page === VIG ? { text: 0, refused: 'net::ERR_ABORTED' } : null)), /^::error title=A page is broken::\/predict\/vig: nothing on it after 0\.06 s \(Chrome: net::ERR_ABORTED\)\n/);
  // the page comes from a file, not as the answer for an address without one; an old link becomes the page's address
  let r = await look(null, (page) => (page === VIG ? { status: 404 } : page.startsWith('#/predict/p/') ? { old: true } : null)); assert.equal(r.code, 1); assert.deepEqual(r.said.slice(0, 2), ['::error title=A page is broken::/predict/vig: it comes with status 404, not 200', '::error title=A page is broken::#/predict/p/0x111111…: an old link stays at its #/ address']);
  fine(await look(null, (page) => (page.startsWith('#/predict/p/') ? { text: [0, 500], old: [true, false] } : null), { played: true, times: { empty: 500, quiet: 20 } }), 'nothing on it yet, and its address not changed yet: ');
  r = await look(null, () => ({ status: 200 }), { only: '/no-such-page' }); assert.equal(r.code, 1); assert.deepEqual(r.said, ['::error title=A page is broken::/no-such-page, /leaderboard/no-such-page: it comes with status 200, not 404', r.said[1]]);
  // a page that never comes to rest is read all the same; what is still loading is waited for
  r = await look('false', () => ({ coming: true })); fine(r); assert.ok(r.took < 15000, r.took);
  for (const busy of [{ coming: true }, { way: true }]) stops(await look('true', (page) => (page === VIG ? { ...busy, late: '/js/a.js' } : null), { times: { settle: 20000 } }), VIG_MISSES);
  // for as long from its first words on, however late they came; and one that has come to rest until no request has ended for a while: what the last answer brings about counts
  const LATE = /(?:^|\n)::error title=A page is broken::\/predict\/vig: js\/late\.js is not there\n/;
  for (const version of ALL) stops(await look(version, (page) => (page === VIG ? { text: [...Array(12).fill(0), 500], way: true, cough: 100 } : null), { played: true, times: { empty: 500, quiet: 20 } }), LATE, 'its first words after 65 ms: ');
  for (const version of ALL) stops(await look(version, (page) => (page === VIG ? { way: 35, cough: 55 } : null), { played: true, times: { quiet: 40 } }), LATE, '20 ms after the last answer: ');
});

test('the pages stand at site.localhost, those of the stand-in account are among them, and its exchange answers', async () => {
  const at = [], sent = [], does = Object.assign((page) => (page === VIG ? { strange: ['Fetch.requestPaused', { requestId: 'r1', request: { method: 'OPTIONS', url: 'https://x.test/a' } }] } : null), { asked: (m, p) => { if (m === 'Page.navigate') at.push(p.url); if (/^Fetch\.(?!enable)/.test(m)) sent.push([m, p.requestId]); } });
  await look('true', does); assert.ok(at.length === 11 && at.every((u) => new URL(u).hostname === 'site.localhost'), at.join()); assert.deepEqual(sent, [['Fetch.fulfillRequest', 'r1']]);
  at.length = 0; await look('true', does, { only: '' }); const { accounts: [who] } = await import('./_world.mjs'), all = at.map((u) => u.slice(new URL(u).origin.length));
  for (const p of ['/account', '/tax', '/copytrade/sim']) { assert.ok(all.includes(`${p}?address=${who.account}&sub=${who.id}`), p); assert.ok(all.some((q) => q.startsWith(p + '?address=0x') && !q.includes(who.account)), p); }
});

test('the check listens before a page is on its way, and to all that can be wrong with it', async () => {
  const all = []; await look('true', Object.assign(() => null, { asked: (m, p) => all.push([m, p]) }), { only: VIG }); const asked = all.slice(0, all.findIndex(([m]) => m === 'Page.navigate')), of = (m) => asked.filter((x) => x[0] === m).map((x) => x[1]);
  for (const m of ['Page.enable', 'Runtime.enable', 'Network.enable', 'Inspector.enable', 'Fetch.enable']) assert.equal(of(m).length, 1, m + ': without it every page would be in order');
  // what a page tells by itself: the script that goes into each document, and the function that it calls
  const [{ name }] = of('Runtime.addBinding'), [{ source }] = of('Page.addScriptToEvaluateOnNewDocument'), hear = {}, told = [], window = {}, own = 'http://site.localhost:1';
  new Function('addEventListener', name, 'window', source)((type, fn, all) => { assert.equal(all, true, 'an error of a file comes to the window like this only'); hear[type] = fn; }, (s) => told.push(s), window);
  hear.securitypolicyviolation({ effectiveDirective: 'script-src-elem', blockedURI: 'inline', sourceFile: own + '/', lineNumber: 8, columnNumber: 1 }); hear.error({ target: { href: own + '/css/app.css' } }); hear.error({ target: window }); hear.error({ target: { href: { baseVal: own + '/x.png' } } });
  assert.deepEqual(told.map((payload) => faultOf('Runtime.bindingCalled', { name, payload }, { dist: tmp(), own, asked: new Map() })), ['the Content-Security-Policy (_headers) stops a script or style written into the page (script-src-elem) in index.html line 8:1', 'css/app.css is not there']);
});

test('a page that goes empty again after its first words is empty; one that says something once more, or draws itself anew with a gap now and then, is not', async () => {
  const eight = Array(8).fill(500), often = (row) => Array(40).fill(row).flat(), way = true;   // (a page that never comes to rest)
  for (const version of ALL) for (const [text, ok, more] of [[[500, 0], false], [[0, 500, 0], false], [[500, 0, 500], true], [[0, 0, 500], true], [[0, 0, 0, 0, 0, 0, 500, 0], false], [often([...eight, 0]), true, { way }], [[...eight, 0], false, { way }], [often([500, 500, 0, 0]), false, { way }]]) {
    const r = await look(version, (page) => (page === VIG ? { text, ...more } : null), { played: true, times: { empty: 500, quiet: 20 } }), note = text.slice(0, 10) + ': '; if (ok) fine(r, note); else stops(r, /::error title=A page is broken::\/predict\/vig: nothing on it after 0\.5 s \(or fewer than 20 characters\)\n/, note);
  }
});

test('a page that loads itself again and again is broken, however it looks in between; a shared link that goes on to its page is not', async () => {
  for (const version of ALL) for (const [loads, ok] of [[1, true], [3, true], [4, false], [15, false]]) {
    const r = await look(version, (page) => (page === VIG ? { loads } : null)); if (ok) fine(r, loads + ': '); else { stops(r, /::error title=A page is broken::\/predict\/vig: it loads itself again and again\n/); assert.equal(r.said.length, 2); }
  }
});

/** Trouble with Chrome itself: what the browser does then, what is told, and whether a page was in a window already */
const blank = (how, which = () => true) => Object.assign(() => null, { blank: (k, b) => (which(k, b) ? how : '') }), SHUT = 'a window of Chrome did not open';
const TROUBLE = [[Object.assign(() => null, { start: () => true }), 'Chrome did not start'], [() => ({ ends: true }), 'Chrome ended on the way', true], [() => ({ dies: true }), 'Chrome ended on the way', true], [() => ({ freezes: true }), 'Chrome gave no answer', true], [blank('stuck'), SHUT], [blank('mute'), SHUT], [blank('dead'), SHUT], [blank('refused'), 'Chrome answered: No target with given id found']];
test('trouble with Chrome itself, in a second one as well, is told; it holds back a new version alone, and that only once a page may be the cause', async () => {
  for (const [does, why, open] of TROUBLE) for (const version of ALL) { const r = await look(version, does, { jobs: '1' }), note = `${why}, ${version}: `; if (open && version === 'true') waits(r, why, note); else goesOut(r, why, note); assert.equal(r.browsers, 2); }
  // which pages were open then: one of them may be the cause. Where no window has opened none is
  const at = async (does, how) => (await look('true', does, how)).said.at(-1).slice('::error title=Pages not checked::'.length);
  assert.equal(await at((page) => (page === VIG ? { freezes: true } : null), { jobs: '3' }), 'Chrome gave no answer (open then: /predict/vig)' + THEN, 'the second Chrome opens a page that was busy first, and by itself');
  assert.equal(await at(() => ({ ends: true })), 'Chrome ended on the way (open then: /predict, /predict/bettors, /predict/bettor, /predict/questions and 7 more)' + THEN);
  assert.equal(await at(() => ({ ends: true }), { only: '#/predict/p/0x' }), 'Chrome ended on the way (open then: #/predict/p/0x111111…)' + THEN); assert.ok(!(await look('true', blank('stuck'))).text.includes('open then'));
  // (nor is a page whose own window did not open)
  assert.equal(await at(Object.assign(() => ({ hangs: true }), { blank: (k) => (k === 3 ? 'stuck' : '') }), { jobs: '3' }), SHUT + ' (open then: /predict, /predict/bettors)' + THEN); assert.equal(await at(Object.assign((page, n, b) => (b === 1 ? { ends: true } : null), { blank: (k, b) => (b === 2 ? 'stuck' : '') })), SHUT + THEN);
  const LONG = 'Chrome answered: ' + 'a long story '.repeat(8) + 'whole'; assert.match((await look('false', () => ({ ends: LONG }), { only: '/account?address=0x1111' })).told, new RegExp(`^unchecked=${LONG} \\(open then: (?:/account\\?address=0x111111…[^,)]*(?:, )?){4} and 2 more\\)\\n$`), 'the longest names arrive whole');
  // a window that opened in one of the two is enough: with the other one nothing says that Chrome is at fault
  for (const b of [1, 2]) for (const version of ALL) { const r = await look(version, Object.assign(() => ({ ends: true }), { start: (nth) => nth === b })), why = b === 2 ? 'Chrome ended on the way, and the second one did not start' : 'Chrome ended on the way'; if (version === 'true') waits(r, why); else goesOut(r, why); assert.equal(r.browsers, 2); }
});

test('a page that sends messages without an end is named, and Chrome\'s answers behind them are not waited for', async () => {
  const flood = (n, last = 9) => (page, k) => (page === VIG && k <= last ? { floods: n, hangs: n > MANY } : null);
  assert.ok(MANY > 5 * 700 && MANY < 6700, 'the busiest sound page sends 700 (30 December 2026), one that asks for one thing after the other without an end 6,700 while it is looked at');
  for (const version of ALL) {
    fine(await look(version, flood(MANY)), 'as many as that are none too many: ');
    let r = await look(version, flood(MANY + 1), { times: { empty: 20000 } }); stops(r, /./); assert.equal(r.said[0], '::error title=A page is broken::/predict/vig: ' + NO_END); assert.equal(r.said.length, 2, 'nothing else is wrong with it: ' + r.text); assert.match(r.said.at(-1), /^pages: 11 opened in \S+ s, broken: 1$/); assert.equal(r.browsers, 1); assert.ok(r.took < 15000, r.took);
    r = await look(version, flood(MANY + 1, 1), { times: { empty: 20000 } }); fine(r, 'gone at the second look: '); assert.ok(r.took < 15000, r.took);
  }
});

test('where one Chrome has trouble a second one goes on', async () => {
  for (const [does, why] of TROUBLE) {
    const first = Object.assign((page, n, b) => (b === 1 ? does(page, n, b) : null), { blank: (k, b) => (b === 1 && does.blank ? does.blank(k, b) : ''), start: (b) => b === 1 && !!does.start });
    for (const version of ALL) { const r = await look(version, first); fine(r, why); assert.ok(r.said.map(bare).includes(`${why}: a second Chrome goes on`), r.text); assert.equal(r.browsers, 2); }
  }
  // it goes on where the first one stopped, and what it finds counts
  const seen = []; let r = await look('true', (page, n, b) => { seen.push([page, b]); return b === 1 && page === MAKERS ? { ends: true } : null; }, { jobs: '1' }); fine(r); const [one, two] = [1, 2].map((b) => seen.filter((x) => x[1] === b).map((x) => x[0]));
  assert.equal(one.at(-1), MAKERS); assert.ok(one.length > 1, one.join()); assert.equal(two[0], MAKERS); assert.equal(new Set([...one, ...two]).size, 11); assert.equal(one.length + two.length, 12);
  for (const version of ALL) stops(await look(version, (page, n, b) => (b === 1 && page === MAKERS ? { ends: true } : page === VIG && b === 2 ? MISS : null), { jobs: '1' }), VIG_MISSES, version);
  // one window of many is enough. Where its process has died nothing is waited for; a window that does not close, or a page that is there though nobody said that it is on its way, is no trouble
  fine(await look('true', blank('mute', (k, b) => k === 7 && b === 1))); r = await look('false', blank('dead'), { times: { empty: 20000 } }); assert.ok(r.took < 20000, r.took);
  for (const does of [Object.assign(() => null, { clings: true }), () => ({ silent: true })]) { r = await look('false', does); fine(r); assert.equal(r.browsers, 1); }
  // one that gives no answer is asked itself, and not for long: the second one needs the time
  r = await look('false', Object.assign((page, n, b) => (b === 1 ? { freezes: true } : null), { asked: (m) => { if (m === 'Runtime.evaluate') TIMES.empty = 20000; } }), { jobs: '1' }); fine(r); assert.equal(r.said[0], 'Chrome gave no answer (open then: /predict): a second Chrome goes on'); assert.ok(r.took < 15000, r.took);
  assert.ok(3 * TIMES.empty + 2 * TIMES.settle + 10000 < TIMES.all, 'a window, its page and the first question without an answer, Chrome itself, and 10 s to close it');
  // what a page says while Chrome is being closed (over a window that did not open) does not count
  r = await look('false', Object.assign((page, n, b) => (b === 2 ? null : n === 1 ? MISS : { text: 0 }), { blank: (k, b) => (k === 12 && b === 1 ? 'refused' : ''), closing: true }), { times: { empty: 5000 } }); fine(r); assert.equal(r.browsers, 2); assert.ok(!r.text.includes('closing.js'), r.text);
});

test('a mistake in the check itself fails a new version, and holds none back that is live already', async () => {
  const cases = [[Object.assign(() => null, { blank: () => 'bug' }), /x is not a function/], [() => null, /ENOENT[^\n]*_headers/, { files: { 'index.html': '' } }], [() => ({ strange: ['Runtime.exceptionThrown', {}] }), /Cannot read properties of undefined/],
    [() => ({ strange: ['Fetch.requestPaused', { request: { method: 'POST', url: 'https://x.test/a', get postData() { throw new Error('no\n  body'); } } }] }), /the stand-in exchange \(tests\/_world\.mjs\) failed at \/a: no\s+body/]];
  for (const [does, says, how] of cases) {
    for (const version of ['true', null]) { const said = []; await assert.rejects(look(version, does, { ...how, said }), says); assert.match(said.at(-1), /^::error title=Pages not checked::the page check itself failed: [^\n]+$/); assert.match(said.at(-1), says); assert.equal(said.at(-1).endsWith(THEN), version === 'true'); }
    const r = await look('false', does, how); assert.equal(r.code, 0, r.text); assert.match(r.told, /^unchecked=the page check itself failed: [^\n]+\n$/); assert.match(r.told, says); assert.match(r.text, /\n +at /, 'and where: ' + r.text); assert.ok(r.browsers < 2);
  }
  await assert.rejects(look(null, () => null, { only: '/nowhere' }), /no page to open: none has "\/nowhere" in its address/, 'no page at all is none in order');
});

// one page fails when it is first opened, and Chrome ends at its second look
const END = { ends: true }, once = (fault, then) => (page, n, b) => (page !== VIG ? null : b === 2 ? then : n === 1 ? fault : END), unsure = [{ text: 0 }, { text: 0, refused: 'net::ERR_ABORTED' }, { hangs: true }, { crashes: true }];
test('the second look at a page may take place in the second Chrome', async () => {
  for (const fault of [MISS, ...unsure]) for (const version of ALL) { stops(await look(version, once(fault, fault)), /\n::error title=A page is broken::\/predict\/vig: /, JSON.stringify(fault)); fine(await look(version, once(fault, null)), JSON.stringify(fault)); }
  // what a page had shown when the trouble came was its first look: the second Chrome opens it before anything else can go wrong
  for (const version of ALL) stops(await look(version, Object.assign((page) => (page === VIG ? MISS : null), { blank: (k) => (k === 3 ? 'mute' : '') }), { times: { quiet: 300 } }), VIG_MISSES, version);
  // two looks that found a page broken count, whatever becomes of Chrome after them; and a Chrome that hangs at the second look is not the page's fault
  for (const version of ALL) { const r = await look(version, (page, n, b) => (b === 2 ? null : page === MAKERS ? MISS : page === VIG ? (n > 1 ? END : MISS) : null)); stops(r, /::error title=A page is broken::\/predict\/makers: js\/a\.js is not there\n/, version); assert.equal(r.browsers, 2); }
  for (const version of ALL) { const r = await look(version, (page, n, b) => (page !== VIG || b === 2 ? null : n === 1 ? { crashes: true } : { freezes: true })); fine(r, version); assert.equal(r.browsers, 2); }
});

test('a page that gave no answer when Chrome itself gave none has both its looks still to come: that was no look at the page', async () => {
  const hung = (then) => (page, n, b) => (page !== VIG ? null : b === 1 ? { freezes: true } : then(n)), how = { times: { empty: 20, settle: 20 } };
  for (const version of ['true', 'false']) for (const slow of [{ text: 0 }, { hangs: true }]) {
    const r = await look(version, hung((n) => (n === 1 ? slow : null)), how); fine(r, 'slow once: ' + JSON.stringify(slow)); assert.equal(r.browsers, 2); stops(await look(version, hung(() => slow), how), /::error title=A page is broken::\/predict\/vig: /, 'and for good: ');
  }
  // no more was a crash just before Chrome ended; but it tells whose the next ones are
  const fell = (then) => (page, n, b) => (b > 1 ? then(page, n) : page === MAKERS ? { falls: true } : page === '/predict' ? { dies: true } : null), quiet = { played: true, times: { empty: 500, quiet: 300 } };
  fine(await look('false', fell((page, n) => (page === MAKERS && n === 1 ? { text: 0 } : null)), quiet), 'then slow once: '); stops(await look('false', fell((page) => (page === MAKERS ? { text: 0 } : null)), quiet), /::error title=A page is broken::\/predict\/makers: nothing on it after/, 'and for good: ');
  goesOut(await look('false', fell((page) => (page === VIG ? { crashes: true } : null)), quiet), 'Chrome crashed on 2 of 11 pages');
  // and it excuses nothing: two went down with that Chrome, one of them is well in the next, the other one has nothing on it there at two looks
  for (const version of ALL) stops(await look(version, (page, n, b) => (b === 1 && page === '/predict/bettors' ? { falls: true } : fell((p) => (p === MAKERS ? { text: 0 } : null))(page, n, b)), quiet), /::error title=A page is broken::\/predict\/makers: nothing on it after/, version);
  // the same where no other page is open that would notice it: Chrome is asked
  for (const more of [{ quits: 15 }, { stalls: 15 }]) for (const version of ALL) { const r = await look(version, (page, n, b) => (page !== MAKERS ? null : b === 1 ? { falls: true, ...more } : n === 1 ? { text: 0 } : null), { ...quiet, jobs: '1' }); fine(r, JSON.stringify(more)); assert.equal(r.browsers, 2); }
  // nor one that had found nothing on its page and was cut off with its window still open; nor is a second look the second one when it was cut off
  for (const version of ALL) {
    fine(await look(version, Object.assign((page, n, b) => (page === VIG ? (n === 1 ? { text: 0 } : null) : page === MAKERS && b === 1 ? { way: true, dies: 450 } : null), { clings: true }), { played: true, times: { empty: 500, quiet: 20, settle: 600 } }), 'empty, then slow once: ');
    const r = await look(version, (page, n, b) => (b === 2 ? null : n === 2 && page === VIG ? END : MISS), quiet); fine(r, 'cut off at their second look: '); assert.equal(r.browsers, 2);
  }
  // a real fault beside the missing answer makes it a look at the page. And of a page that has had none yet it counts as well when the second Chrome is in trouble too
  const real = { freezes: true, strange: ['Runtime.exceptionThrown', { exceptionDetails: { text: 'Uncaught' } }] }; for (const version of ALL) stops(await look(version, (page, n, b) => (page !== VIG ? null : b === 1 ? real : n === 1 ? MISS : null), how), VIG_MISSES, version);
  const both = (page, n, b) => (b === 1 ? { freezes: true } : page === VIG ? MISS : page === MAKERS ? { dies: true } : null), late = { played: true, times: { empty: 20, settle: 60, quiet: 300 } };
  for (const version of ['true', null]) stops(await look(version, both, late), VIG_MISSES, version); const r = await look('false', both, late); goesOut(r, 'Chrome ended on the way'); assert.match(r.text, /\n\/predict\/vig: js\/a\.js is not there \(no two looks at it came to their end\)\n/);
});

test('what one look alone has seen holds nothing back that is live already; in another version a real fault counts, not what a slow machine or a faulty Chrome brings about as well', async () => {
  for (const fault of [MISS, ...unsure]) { const r = await look('false', once(fault, END)); goesOut(r, 'Chrome ended on the way', JSON.stringify(fault)); assert.match(r.text, /\n\/predict\/vig: [^\n]+ \(no two looks at it came to their end\)\n/); }
  for (const version of ['true', null]) {
    for (const [fault, says] of [[MISS, 'js/a.js is not there'], [{ ...MISS, falls: true }, 'js/a.js is not there'], [{ floods: MANY + 1, hangs: true }, NO_END]]) { const r = await look(version, once(fault, END)); stops(r, /./); assert.ok(r.said.includes(`::error title=A page is broken::/predict/vig: ${says}`), r.said.map((s) => JSON.stringify(s)).join()); assert.equal(r.said.at(-1), '::warning title=Pages not checked::Chrome ended on the way (open then: /predict/vig)'); }
    // (what is in doubt is no broken page; but a new version whose page two Chromes ended at waits all the same)
    for (const fault of unsure) { const r = await look(version, once(fault, END)); assert.ok(!r.text.includes('A page is broken')); if (version) waits(r, 'Chrome ended on the way'); else goesOut(r, 'Chrome ended on the way'); }
  }
});

test('crashes all over a version that is live already are Chrome\'s, one page that always crashes is the site\'s', async () => {
  const crash = (which) => (page) => (which.test(page) ? { crashes: true } : null); let k = 0;
  goesOut(await look('false', crash(/./)), 'Chrome crashed on 11 of 11 pages', 'every page: '); goesOut(await look('false', () => (++k > 2 ? { crashes: true } : null)), 'Chrome crashed on 9 of 11 pages', 'from the third on: ');
  goesOut(await look('false', (page, n) => (page === VIG || (page === MAKERS && n === 1) ? { crashes: true } : null)), 'Chrome crashed on 2 of 11 pages', 'they come and go: ');
  for (const nth of [2, 1]) goesOut(await look('false', (page, n) => (page === VIG && n === nth ? { text: 0 } : { crashes: true })), 'Chrome crashed on 11 of 11 pages', 'and one of them is empty at one look: ');
  // (that alone is said, not also that it gives no answer, and no answer is waited for)
  for (const [version, does] of [['true', crash(/vig/)], ['false', crash(/vig/)], [null, crash(/vig/)], ['false', (page) => (page === VIG ? { falls: true } : null)]]) { const r = await look(version, does, { times: { empty: 20000 } }); assert.ok(r.took < 20000, r.took); stops(r, /^::error title=A page is broken::\/predict\/vig: the page crashed\npages: 11 opened in \S+ s, broken: 1$/); }
  // eight that always crash are the site's too. In a new version, or looked at by hand, all of them may be: a script they share
  const few = new Set(); stops(await look('false', (page) => { if (few.size < 8) few.add(page); return few.has(page) ? { crashes: true } : null; }), /broken: 8$/);
  for (const version of ['true', null]) stops(await look(version, crash(/./)), /^::error title=A page is broken::\/predict, \/predict\/bettors, \/predict\/bettor and 8 more: the page crashed\n/);
  // a crash that was gone at the second look excuses no other fault, of another page or of one that crashes as well
  for (const [fault, says] of [[{ hangs: true }, /vig: it is busy without an end/], [MISS, VIG_MISSES], [{ ...MISS, falls: true }, VIG_MISSES]]) stops(await look('false', (page, n) => (page === VIG ? fault : page === MAKERS && n === 1 ? { crashes: true } : null)), says);
  stops(await look('false', () => ({ ...MISS, falls: true })), /and 8 more: js\/a\.js is not there\n/);
});

test('a slow machine: a page is opened again all the same, those there was no time for hold back a new version alone, and every wait ends', async (t) => {
  const clock = Date.now.bind(Date); let ahead = 0; t.mock.method(Date, 'now', () => clock() + ahead);
  // the time for all pages is up while they are opened: without a second look the data would stand still over a page that only took too long
  for (const version of ['true', 'false']) fine(await look(version, (page, n) => { if (page !== VIG || n > 1) return null; ahead += TIMES.all; return MISS; }));
  const late = (r, n) => waits(r, `${n} of 11 pages were not opened in time`);
  for (const version of ALL) { let first = true; const r = await look(version, () => { if (first) ahead += TIMES.all; first = false; return null; }, { jobs: '4' }); if (version === 'true') late(r, 7); else goesOut(r, '7 of 11 pages were not opened in time', version); assert.match(r.text, /^pages: 4 opened in \S+ s, all in order, not opened: 7\n/); }
  // two pages that failed, and no time to open the second of them again. One that only took too long was not opened then, a real fault counts in a new version
  const two = (fault, again) => (page, n) => { if (page !== VIG && page !== MAKERS) return null; if (n > 1) ahead += TIMES.all; return n > 1 && !again ? null : fault; }, one = '1 of 11 pages were not opened in time';
  for (const fault of [{ text: 0 }, { hangs: true }]) { late(await look('true', two(fault)), 1); goesOut(await look('false', two(fault)), one, 'slow: '); }
  goesOut(await look('false', two(MISS)), one, 'a fault seen once: '); stops(await look('true', two(MISS)), VIG_MISSES);
  for (const version of ['true', 'false']) stops(await look(version, two({ text: 0 }, true)), /::error title=A page is broken::\/predict\/makers: nothing on it after/);
  let r = await look('false', (page, n) => { if (page === MAKERS && n > 1) ahead += TIMES.all; return page === MAKERS || page === VIG ? { crashes: true } : null; }); stops(r, /::error title=A page is broken::\/predict\/makers: the page crashed/, 'one that was not opened again excuses none: ');
  // a page that takes too long at its first look (cut off after a second here) leaves the others the time for their second one
  r = await look('false', (page) => (page === VIG ? MISS : page === MAKERS ? { text: 0 } : null), { played: true, times: { empty: 40000, all: 57000, last: 20000 } }); stops(r, VIG_MISSES); assert.match(r.text, /not opened: 1\n/); assert.ok(r.took < 15000, r.took);
  r = await look('false', (page, n) => (page !== VIG ? null : n === 1 ? MISS : { text: 0 }), { played: true, times: { empty: 20000, all: 900, last: 1500 } }); goesOut(r, one, 'and a second look has an end as well: '); assert.ok(r.took < 15000, r.took);
  // the whole ends ahead of the step's own limit (with 35 s to close Chrome and to end), whatever is still out
  const limit = 60000 * /name: Every page opens\n[\s\S]*?\n +timeout-minutes: (\d+)\n/.exec(fs.readFileSync(path.join(root, '.github/workflows/pages.yml'), 'utf8').replace(/\r\n/g, '\n'))[1]; assert.ok(TIMES.last + 35000 <= limit && TIMES.last > TIMES.all + TIMES.all / 3, `${TIMES.last} of ${limit}`);
  for (const version of ['true', 'false']) { r = await look(version, () => ({ text: 0 }), { jobs: '1', times: { empty: 20000, last: 300 } }); assert.ok(r.took < 15000, r.took); if (version === 'true') late(r, 11); else goesOut(r, '11 of 11 pages were not opened in time', 'cut off: '); }
  // with no window open by then nothing of the version was in it: that is Chrome's, or the machine's
  for (const version of ALL) goesOut(await look(version, blank('stuck'), { times: { empty: 20000, all: 60, last: 200 } }), '11 of 11 pages were not opened in time', 'no window: ');
  // the second Chrome has only what the first one left, and is not begun when that is too little
  r = await look('true', (page, n, b) => { if (b > 1) return { text: 0 }; ahead += TIMES.last - 300; return { ends: true }; }, { jobs: '1', times: { empty: 40000, all: 40000, last: 20000 } }); assert.ok(r.took < 15000, r.took); assert.equal(r.browsers, 2); late(r, 11);
  for (const version of ALL) { r = await look(version, () => { ahead += TIMES.all; return { ends: true }; }); (version === 'true' ? waits : goesOut)(r, 'Chrome ended on the way', 'too late: '); assert.equal(r.browsers, 1); }
  assert.ok(!warned.includes('TimeoutNegativeWarning'), 'Node\'s warnings would stand in the log: ' + warned);
});

test('with no Chrome here the check says so, and the site goes out', async (t) => {
  const dist = put(tmp(), { _headers: '' }), was = process.env.GITHUB_OUTPUT, said = [], there = t.mock.method(fs, 'existsSync', () => false); process.env.GITHUB_OUTPUT = path.join(dist, 'out.txt');
  let code; try { code = await check(['--dist', dist], { log: (s) => said.push(s) }); } finally { there.mock.restore(); if (was == null) delete process.env.GITHUB_OUTPUT; else process.env.GITHUB_OUTPUT = was; }
  assert.equal(code, 0); assert.equal(read(dist, 'out.txt'), 'unchecked=no Chrome here\n'); assert.match(said.join(), /^::warning title=Pages not checked::no Chrome here: the site goes out/);
});

test('without a browser the check says so, leaves nothing behind, and the site goes out', async () => {
  const said = [], dist = put(tmp(), { _headers: '' }), place = tmp(), set = { PATH: '', CHROME_PATH: '', TMPDIR: place, TMP: place, TEMP: place, GITHUB_OUTPUT: path.join(dist, 'out.txt') }, was = Object.keys(set).map((k) => [k, process.env[k]]); Object.assign(process.env, set);
  try { assert.equal(os.tmpdir(), place); assert.equal(await check(['--dist', dist, '--chrome', path.join(root, 'package.json')], { log: (s) => said.push(s) }), 0); } finally { for (const [k, v] of was) if (v == null) delete process.env[k]; else process.env[k] = v; }
  assert.deepEqual(fs.readdirSync(place), [], 'the folder made for Chrome');
  assert.match(said.join('\n'), /::warning title=Pages not checked::Chrome did not start: the site goes out without its whole page check/);
  assert.equal(read(dist, 'out.txt'), 'unchecked=Chrome did not start\n', 'and the health job is told');
});
