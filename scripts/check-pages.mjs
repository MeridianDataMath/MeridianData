#!/usr/bin/env node
/**
 * Run by the deploy right before the site goes out (.github/workflows/pages.yml): opens every page of the finished dist/
 * in a real Chrome and fails the run when one would be broken for a visitor: an uncaught error, an error in the code that
 * draws a page, something the Content-Security-Policy stops, a script, stylesheet or font of the site that does not load,
 * or a page that stays empty. The tests before the build run the scripts one by one; this is the site as it goes out.
 *
 * Each page is opened at its own address (PAGES in scripts/build-pages.mjs), and a few as the old links have them, behind a
 * '#'. dist/ is served the way the host does it: the rules of _headers, leaderboard.html as /leaderboard, and for anything
 * without a file the site's own Worker (worker/site.js) and 404.html. It is called site.localhost: a browser takes that for
 * safe, as https, and the pages do not take it for the site run locally. Every other host does not
 * exist for this browser, so nothing here waits for Meridian's servers or fails with them: a page that says it could not
 * reach them is a page that works.
 *
 * Several pages at once, each in a window of its own with nothing stored. One that fails is opened a second time, and only
 * what is wrong then counts. A runner without a Chrome, or one where it does not start, does not hold the site back (its
 * data goes out with every deploy): that is said as a warning.
 *   node scripts/check-pages.mjs [--dist dist] [--only <part of an address>] [--jobs 4] [--chrome <path>]
 */
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { SourceMap } from 'node:module';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import worker from '../worker/site.js';
import { PAGES } from './build-pages.mjs';

const HOST = 'site.localhost';
/** how long is waited, in ms: for a page to say something, for no request to come any more, for the rest of a page that has something on it, for all pages together */
export const TIMES = { empty: 20000, quiet: 500, settle: 5000, all: 90000 };
const GONE = 'Chrome closed', sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** what a promise gives, or null when it takes longer than `ms` */
const within = (ms, pr) => { let t; return Promise.race([pr, new Promise((r) => { t = setTimeout(r, ms, null); })]).finally(() => clearTimeout(t)); };
const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript', css: 'text/css', json: 'application/json', map: 'application/json', svg: 'image/svg+xml', png: 'image/png', woff2: 'font/woff2', txt: 'text/plain', xml: 'application/xml' };

// ---------------------------------------------------------------- the pages
/** Every page of the site, as addresses; the ones about somebody also with the first account, bettor and slip dist/ has.
 *  Then an address that is no page, the share pages, and old links. */
const WRONG = '/no-such-page';
export function pagesOf(dist) {
  const json = (f) => { try { return JSON.parse(fs.readFileSync(path.join(dist, 'data', f), 'utf8')); } catch (_) { return null; } };
  const names = (d) => { try { return fs.readdirSync(path.join(dist, d)).sort(); } catch (_) { return []; } };
  const row = ((json('leaderboard.json') || {}).rows || []).find((r) => r.account && !r.inactive) || { account: '0x' + '1'.repeat(40), sid: '' };
  const bettor = (((json('predict.json') || {}).agg || {}).bettors || []).map((b) => b.address)[0] || row.account;
  const market = '/market/' + String((((json('levels.json') || {}).markets || [])[0] || { ticker: 'btc-usd' }).ticker).toLowerCase();
  const slip = Object.keys((json('slips/' + names('data/slips')[0]) || {}).slips || {})[0] || '0x' + '1'.repeat(64);
  const account = '/account?address=' + row.account, share = ['a', 'p', 's'].map((d) => names(d)[0] && `/${d}/${names(d)[0]}`).filter(Boolean);
  return [...PAGES.map((p) => p.path), account, ...['live', 'performance', 'rewards', 'predict'].map((t) => account + '&tab=' + t), `/copytrade/sim?address=${row.account}&sub=${row.sid}`, '/tax?address=' + row.account,
    '/predict/bettor?address=' + bettor, '/predict/questions?all=1', '/predict/p/' + slip, market, '/market/no-such-market', WRONG, '/leaderboard' + WRONG, ...share, '/#/leaderboard?interval=7d', '/#' + account, '/#/predict/p/' + slip, '/#' + WRONG];
}
/** An address as it is printed: wallets and slips by their first digits */
export const shown = (page) => page.replace(/^\/(?=#)/, '').replace(/(0x[0-9a-f]{6})[0-9a-f]+/gi, '$1…').replace(/&sub=[^&]*/, '');

// ---------------------------------------------------------------- the host
/** The rules of _headers: [[path, [[name, value], …]], …] */
export const rulesOf = (text) => text.split(/\r?\n/).filter((l) => /^\s*[^#\s]/.test(l)).reduce((out, l) => { const m = /^\s+([\w-]+):\s*(.*)$/.exec(l); if (m) out[out.length - 1][1].push([m[1].toLowerCase(), m[2]]); else out.push([l.trim(), []]); return out; }, []);
/** dist/ on a free port of this computer, answered as the host answers it → the server, once it listens */
export async function serve(dist) {
  const rules = rulesOf(fs.readFileSync(path.join(dist, '_headers'), 'utf8')), fileAt = (p) => { const f = path.join(dist, path.normalize(decodeURIComponent(p))); try { return fs.statSync(f).isFile() ? f : null; } catch (_) { return null; } };
  /** What the host has for an address: a file, or the way to the file's own one (html_handling in wrangler.jsonc: /x is x.html, /x/ and /x.html lead to it); null: nothing */
  const look = (p) => {
    const bare = p.replace(/\/$|\.html$/, '').replace(/\/index$/, ''), page = [[(bare || '/index') + '.html', bare || '/'], [bare + '/index.html', bare + '/']].find(([f]) => fileAt(f));
    return page ? (page[1] === p ? { file: fileAt(page[0]) } : { to: page[1] }) : fileAt(p) && { file: fileAt(p) };
  };
  const assets = (url) => {
    const at = look(url.pathname), headers = new Headers(), file = at ? at.file : fileAt('/404.html');
    for (const [rule, set] of rules) if (rule === url.pathname || (rule.endsWith('*') && url.pathname.startsWith(rule.slice(0, -1)))) for (const [k, v] of set) headers.set(k, v);
    headers.set(...(at && at.to ? ['location', at.to + url.search] : ['content-type', TYPES[path.extname(file || '').slice(1)] || 'application/octet-stream']));
    return new Response(file ? fs.readFileSync(file) : null, { status: !at ? 404 : at.to ? 307 : 200, headers });
  };
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host}`), r = look(url.pathname) ? assets(url) : await worker.fetch(new Request(url), { ASSETS: { fetch: async (q) => assets(new URL(q.url)) } });
    res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(Buffer.from(await r.arrayBuffer()));
  });
  await new Promise((ok, no) => server.on('error', no).listen(0, '127.0.0.1', ok));
  return server;
}

// ---------------------------------------------------------------- the browser
export const chromeOf = (given) => [given, process.env.CHROME_PATH, ...String(process.env.PATH || '').split(path.delimiter).flatMap((d) => ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser'].map((n) => path.join(d, n))),
  'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((f) => f && fs.existsSync(f)) || null;
/** Chrome with a profile of its own, and the line its developer tools use: { send(method, params, session), on(session, fn), close() } */
async function start(chrome) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pages-')), clear = async () => { for (let i = 0; i < 15; i++) try { fs.rmSync(home, { recursive: true, force: true }); return; } catch (_) { await sleep(300); } };
  let child; try { child = spawn(chrome, ['--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + home, '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-background-networking', '--disable-component-update', '--disable-sync', '--disable-gpu', '--mute-audio',
    `--host-resolver-rules=MAP ${HOST} 127.0.0.1, MAP * ~NOTFOUND`, ...(process.platform === 'linux' ? ['--no-sandbox'] : []), 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });   // (a runner may not let Chrome build its sandbox; it opens nothing but this site)
  } catch (e) { await clear(); throw e; }   // (a file that is no program: Windows says so at once, the others with an 'error')
  const gone = new Promise((r) => child.on('exit', r).on('error', r));
  // (a Chrome that is slow to end keeps nobody waiting: neither its process nor the folder it may still hold)
  const stop = async () => { await Promise.race([gone, sleep(3000)]); child.kill('SIGKILL'); await Promise.race([gone, sleep(2000)]); child.stderr.destroy(); child.unref(); await clear(); };
  try {
    let said = ''; const url = await new Promise((ok, no) => { child.on('error', no); child.stderr.on('data', (d) => { said += d; const m = /listening on (ws:\S+)/.exec(said); if (m) ok(m[1]); }); gone.then((c) => no(new Error(`it ended with ${c}: ${said.trim().slice(-300)}`))); setTimeout(() => no(new Error('no answer in 20 s')), 20000).unref(); });
    const ws = new WebSocket(url), waiting = new Map(), hear = new Map(); let id = 0, over = false; await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = () => no(new Error('its developer tools did not answer')); });
    ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id) { const w = waiting.get(m.id); waiting.delete(m.id); if (m.error) w[1](new Error(m.error.message)); else w[0](m.result); } else if (hear.has(m.sessionId)) hear.get(m.sessionId)(m.method, m.params); };
    ws.onclose = () => { over = true; for (const w of waiting.values()) w[1](new Error(GONE)); waiting.clear(); };
    const send = (method, params = {}, sessionId) => new Promise((ok, no) => { if (over) return no(new Error(GONE)); waiting.set(++id, [ok, no]); ws.send(JSON.stringify({ id, method, params, sessionId })); });
    return { send, on: (session, fn) => hear.set(session, fn), close: async () => { send('Browser.close').catch(() => {}); await stop(); } };
  } catch (e) { child.kill(); await stop(); throw e; }
}

// ---------------------------------------------------------------- one page
/** Where a place in one of dist/'s scripts comes from: "js/pages/home.js line 12" by its source map, else its own line */
export function placeOf(dist, url, line, column) {
  const file = decodeURIComponent(new URL(url).pathname).slice(1) || 'index.html', plain = file.replace(/\.[0-9a-f]{10}(?=\.\w+$)/, '');
  try {
    const map = /\/\/# sourceMappingURL=(\S+)\s*$/.exec(fs.readFileSync(path.join(dist, file), 'utf8'))[1];
    const at = new SourceMap(JSON.parse(fs.readFileSync(path.join(dist, path.dirname(file), map), 'utf8'))).findEntry(line, column);
    if (at.originalLine != null) return `${plain} line ${at.originalLine + 1}`;
  } catch (_) {}
  return `${plain} line ${line + 1}:${column + 1}`;
}
// an error the code did not expect, as opposed to an answer that did not come (which a page may well report and go on)
const UNEXPECTED = /^(?:Type|Reference|Range|Syntax|URI)Error$/, NO_ANSWER = /Failed to fetch|NetworkError|Load failed/;
/** What an event of the browser says about the page: a fault in words, or null. `own` is the address dist/ is served at,
 *  `asked` the addresses of the requests so far, by their id. */
export function faultOf(method, p, { dist, own, asked }) {
  // (where an error was thrown: the first line of its own stack that names a file of the site, else where the browser saw it)
  const place = (said, stack, d = {}) => {
    const f = String(said || '').split('\n').map((l) => /(http\S+):(\d+):(\d+)\)?$/.exec(l)).filter((m) => m && m[1].startsWith(own)).map((m) => ({ url: m[1], lineNumber: m[2] - 1, columnNumber: m[3] - 1 }))[0]
      || ((stack && stack.callFrames) || []).find((x) => x.url.startsWith(own)) || (d.url && d.url.startsWith(own) ? d : null);
    return f ? ' in ' + placeOf(dist, f.url, f.lineNumber, f.columnNumber) : '';
  };
  const first = (s) => String(s || '').split('\n')[0].slice(0, 300);
  const notHere = (u) => { const f = u && u.startsWith(own) ? decodeURIComponent(new URL(u).pathname).slice(1) : ''; return /^(?:js|css|vendor|assets)\//.test(f) ? f + (fs.existsSync(path.join(dist, f)) ? ' did not load' : ' is not there') : null; };
  if (method === 'Runtime.exceptionThrown') { const d = p.exceptionDetails, x = d.exception || {}; return `${d.text}${x.description || x.value ? ': ' + first(x.description || x.value) : ''}${place(x.description, d.stackTrace, d)}`; }
  // the router catches what a page throws while it is drawn and prints it: "Failed to render page"
  if (method === 'Runtime.consoleAPICalled' && p.type === 'error') { const e = p.args.find((a) => a.subtype === 'error'); return e && UNEXPECTED.test(e.className) && !NO_ANSWER.test(e.description) ? first(e.description) + place(e.description, p.stackTrace) : null; }
  if (method === 'Runtime.bindingCalled' && p.name === '__told') { const [rule, what, file, line, column] = JSON.parse(p.payload); return rule === 'error' ? notHere(what) : `the Content-Security-Policy (_headers) stops ${what === 'inline' ? 'a script or style written into the page' : what} (${rule})${file.startsWith(own) ? ' in ' + placeOf(dist, file, Math.max(0, line - 1), Math.max(0, column - 1)) : ''}`; }
  if (method === 'Network.responseReceived' && p.response.status >= 400) return notHere(p.response.url);
  if (method === 'Network.loadingFailed' && !p.canceled) return notHere(asked.get(p.requestId));
  if (method === 'Inspector.targetCrashed') return 'the page crashed';
  return null;
}
// said by the page itself: what the policy stops, and an element whose file did not come (Chrome calls a stylesheet that is
// not there "aborted", like a request the page gave up)
const TELL = `addEventListener('securitypolicyviolation', (e) => __told(JSON.stringify([e.effectiveDirective, e.blockedURI, e.sourceFile || '', e.lineNumber, e.columnNumber])), true);
addEventListener('error', (e) => { const u = e.target !== window && (e.target.src || e.target.href); if (u) __told(JSON.stringify(['error', u])); }, true);`;
// what a visitor can read, without the page's "Loading…" (nor the sentences for readers without JavaScript or with a browser
// too old, which are in #main too), whether some of it is still to come, and whether an old link's '#/' still stands in the address
const READ = `(() => { const m = document.querySelector('#main .route'); if (!m) return [0, true]; const c = m.cloneNode(true); for (const e of c.querySelectorAll('.loading')) e.remove(); return [c.textContent.trim().length, !!m.querySelector('.loading'), location.hash.startsWith('#/')]; })()`;
/** The exchange these pages read: the small one of the tests (tests/_world.mjs), an hour like this one. Without it every page about an
 *  account said only that it could not be read, and what draws its positions, orders and charts was never run in a browser */
const standIn = async () => { process.env.WORLD_NOW = String(Math.floor(Date.now() / 3600000) * 3600000 - 1800000); return import('../tests/_world.mjs').catch(() => null); };
const OPEN = [['access-control-allow-origin', '*'], ['access-control-allow-headers', '*'], ['content-type', 'application/json']].map(([name, value]) => ({ name, value }));
/** Opens one page until it says something and has come to rest → what is wrong with it, in words (empty: nothing) */
async function open(chrome, page, { dist, own, world }) {
  const { browserContextId } = await chrome.send('Target.createBrowserContext'), faults = new Set(), asked = new Map(), open = new Set(), wants = page.endsWith(WRONG) && !page.includes('#') ? 404 : 200; let last = Date.now();
  try {
    const { targetId } = await chrome.send('Target.createTarget', { url: 'about:blank', browserContextId, newWindow: true, width: 1280, height: 900 }), { sessionId } = await chrome.send('Target.attachToTarget', { targetId, flatten: true });
    const send = (method, params) => chrome.send(method, params, sessionId);
    chrome.on(sessionId, (method, p) => {
      if (method === 'Fetch.requestPaused') {
        last = Date.now(); let b = null; try { b = p.request.method === 'OPTIONS' ? {} : world.answer(p.request.url, { body: p.request.postData }); } catch (e) { faults.add('the stand-in exchange (tests/_world.mjs) failed at ' + new URL(p.request.url).pathname + ': ' + e.message); }
        send(...(b == null ? ['Fetch.failRequest', { requestId: p.requestId, errorReason: 'NameNotResolved' }] : ['Fetch.fulfillRequest', { requestId: p.requestId, responseCode: 200, responseHeaders: OPEN, body: Buffer.from(JSON.stringify(b)).toString('base64') }])).catch(() => {}); return;
      }
      if (method === 'Network.requestWillBeSent' && p.request.url.startsWith(own)) { asked.set(p.requestId, p.request.url); open.add(p.requestId); last = Date.now(); }
      if ((method === 'Network.loadingFinished' || method === 'Network.loadingFailed') && open.delete(p.requestId)) last = Date.now();
      const f = faultOf(method, p, { dist, own, asked }); if (f) faults.add(f);
      if (method === 'Network.responseReceived' && p.type === 'Document' && p.response.status !== wants) faults.add(`it comes with status ${p.response.status}, not ${wants}`);
    });
    await Promise.all([send('Page.enable'), send('Runtime.enable'), send('Network.enable'), send('Inspector.enable'), send('Runtime.addBinding', { name: '__told' }), send('Page.addScriptToEvaluateOnNewDocument', { source: TELL }), ...(world ? [send('Fetch.enable', { patterns: [{ urlPattern: 'https://*' }] })] : [])]);
    await send('Page.navigate', { url: own + page });
    const from = Date.now(); let there = 0;
    while (!faults.size) {
      await sleep(100);
      const said = await within(TIMES.empty, send('Runtime.evaluate', { expression: READ, returnByValue: true }).then((r) => r.result.value || [0, true], (e) => { if (e.message === GONE) throw e; return [0, true]; }));   // (between two documents there is nothing to ask)
      if (!said) { faults.add(`it is busy without an end (no answer in ${TIMES.empty / 1000} s)`); break; }
      const [text, coming, old] = said;
      if (text >= 20 && !there) there = Date.now();
      if (there && old) faults.add('an old link stays at its #/ address');
      if (there ? (!coming && !open.size && Date.now() - last > TIMES.quiet && Date.now() - there > TIMES.quiet) || Date.now() - there > TIMES.settle : Date.now() - from > TIMES.empty) break;
    }
    if (faults.size) await sleep(TIMES.quiet);   // (what else is wrong, said in one go)
    else if (!there) faults.add(`nothing on it after ${TIMES.empty / 1000} s`);
  } finally { await chrome.send('Target.disposeBrowserContext', { browserContextId }).catch(() => {}); }
  return [...faults];
}

export async function main(argv, { log = console.log, launch = start } = {}) {
  const at = (n, d) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : d), dist = path.resolve(at('--dist', 'dist')), only = at('--only', ''), t0 = Date.now();
  const file = chromeOf(at('--chrome')); let chrome = null;
  if (file) try { chrome = await launch(file); } catch (e) { log(`Chrome did not start: ${e.message}`); }
  if (!chrome) {   // the data still goes out; the health job tells it (the step's output `unchecked`), a green run would hide it
    const why = file ? 'Chrome did not start' : 'no Chrome here'; if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `unchecked=${why}\n`);
    log(`::warning title=Pages not checked::${why}: the site goes out without its page check (scripts/check-pages.mjs)`); return 0;
  }
  const server = await serve(dist), own = `http://${HOST}:${server.address().port}`, world = await standIn(), who = world && world.accounts[0], mine = who ? ['', '&tab=live', '&tab=performance', '&tab=rewards'].map((t) => `/account?address=${who.account}&sub=${who.id}${t}`).concat(`/tax?address=${who.account}&sub=${who.id}`, `/copytrade/sim?address=${who.account}&sub=${who.id}`) : [], pages = pagesOf(dist).concat(mine).filter((p) => p.includes(only)), found = new Map(); let ended = false;
  const pass = async (list, jobs) => { let next = 0; await Promise.all(Array.from({ length: jobs }, async () => { while (next < list.length && Date.now() - t0 < TIMES.all) { const p = list[next++]; found.set(p, await open(chrome, p, { dist, own, world })); } })); };
  try {
    const jobs = Number(at('--jobs', 4)); await pass(pages, jobs);
    const again = pages.filter((p) => (found.get(p) || []).length); await pass(again, again.length > 8 ? jobs : 1);   // (one at a time, unless something they share is broken)
  } catch (e) { if (e.message !== GONE) throw e; ended = true;   // (its end is not the site's fault: what was seen until then counts)
  } finally { await chrome.close(); server.close(); server.closeAllConnections(); }
  // the same fault on several pages is said once
  const by = new Map(); for (const p of pages) for (const f of found.get(p) || []) by.set(f, [...(by.get(f) || []), shown(p)]);
  for (const [f, on] of by) log(`::error title=A page is broken::${on.slice(0, 3).join(', ')}${on.length > 3 ? ` and ${on.length - 3} more` : ''}: ${f}`);
  const late = pages.length - found.size; if (late) log(`::warning title=Pages not checked::${late} of ${pages.length} pages were not opened: ${ended ? 'Chrome ended on the way' : `no more time after ${TIMES.all / 1000} s`}`);
  log(`pages: ${found.size} opened in ${((Date.now() - t0) / 1000).toFixed(1)} s, ${by.size ? 'broken: ' + new Set([...by.values()].flat()).size : 'all in order'}`);
  return by.size ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
