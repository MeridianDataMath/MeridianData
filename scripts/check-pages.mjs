#!/usr/bin/env node
/**
 * Run by the deploy right before the site goes out (.github/workflows/pages.yml): opens every page of the finished dist/
 * in a real Chrome and fails the run when one would be broken for a visitor: an uncaught error, an error in the code that
 * draws a page (which prints it), something the Content-Security-Policy stops, a script, stylesheet or font of the site that does
 * not load, a page that stays empty or that a style takes off the screen (display: none), comes with the wrong status or keeps an
 * old link's address, or one that does something without an end while it is looked at (it is busy, sends messages, loads itself
 * again at once). The tests before the build run the scripts one by one; this is the site as it goes out. A look ends once the
 * page has been quiet for half a second, or five seconds after its first words: what goes wrong later, on a narrow screen, while
 * scrolling or at a click is not seen, nor is a part that says "Loading…" for good.
 *
 * Each page is opened at its own address (PAGES in scripts/build-pages.mjs), and a few as the old links have them, behind a
 * '#'. dist/ is served the way the host does it: the rules of _headers, leaderboard.html as /leaderboard, and for anything
 * without a file the site's own Worker (worker/site.js) and 404.html. It is called site.localhost: a browser takes that for
 * safe, as https, and the pages do not take it for the site run locally. The exchange is the small one of the tests
 * (tests/_world.mjs). Every other host does not exist for this browser, so nothing here waits for Meridian's servers or fails
 * with them: a page that says it could not reach them is a page that works.
 *
 * Several pages at once, each in a window of its own with nothing stored. One that fails is opened a second time, and only
 * what is wrong then counts. Where Chrome itself has trouble (it does not start, gives no answer, ends on the way) a second
 * one goes on where it stopped. What holds the site back, and with it the data that every deploy carries:
 *   - a page that two looks found broken; in a version that is live already (NEW_VERSION=false in the environment) nothing else;
 *   - in a new one (NEW_VERSION=true) also a mistake in this check, pages that a slow machine left no time for, a fault seen
 *     once where there was no second look (not an empty page, no answer or a crash, which a slow machine or a faulty Chrome
 *     bring about as well), and Chrome's trouble where the second one had it too, or came too late: once a window has opened, a
 *     page may be the cause (one that keeps Chrome itself busy). It waits for the next run.
 * With no Chrome here, or none that opens as much as an empty window, the site goes out with a warning; a version that is live
 * already also with any other trouble two of them had, or crashes all over it. The health job tells it once the next run says the
 * same (the step's output `unchecked`). Run by hand (no NEW_VERSION) a fault counts as in a new version, Chrome's trouble as in a
 * live one.
 * Every wait in here ends, and the whole ahead of the step's 3 minutes: cut off there, the run would hold the data back without a
 * word.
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
/** how long is waited, in ms: for Chrome to start, between two questions to a page, for a page to say something, for no request to
 *  come any more, for the rest of a page that has something on it (and for what Chrome itself can answer at once), for all pages
 *  together (those opened a second time have a third of that at least), for anything at all */
export const TIMES = { start: 20000, ask: 100, empty: 20000, quiet: 500, settle: 5000, all: 90000, last: 140000 };
/** the messages of one page that are no end any more (a file of the site is about seven of them, a request to the exchange five, a line it
 *  prints one): the busiest page sends 700 (30 Dec 2026). Chrome's answers for all others wait behind them */
export const MANY = 5000;
const UNSTARTED = 'Chrome did not start', GONE = 'Chrome ended on the way', CRASHED = 'the page crashed', BUSY = 'it is busy without an end', ENDLESS = 'it sends messages without an end (it asks for something or prints, again and again)', sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const WAITS = ': a new version waits for the next run then, and the new data with it. If the next runs say the same, take it back (docs/publishing.md)';
/** trouble with Chrome itself, which says nothing about the site */
const trouble = (what) => Object.assign(new Error(what), { chrome: true });
/** a fault that a slow machine or a faulty Chrome brings about as well */
const unsure = (f) => f === CRASHED || f.startsWith(BUSY) || f.startsWith('nothing on it after');
/** what a promise gives, or null when it takes longer than `ms` */
const within = (ms, pr) => { let t; return Promise.race([pr, new Promise((r) => { t = setTimeout(r, Math.max(1, ms), null); })]).finally(() => clearTimeout(t)); };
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
  const rules = rulesOf(fs.readFileSync(path.join(dist, '_headers'), 'utf8')), fileAt = (p) => { try { const f = path.join(dist, path.normalize(decodeURIComponent(p))); return fs.statSync(f).isFile() ? f : null; } catch (_) { return null; } };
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
  const answer = async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host}`), r = look(url.pathname) ? assets(url) : await worker.fetch(new Request(url), { ASSETS: { fetch: async (q) => assets(new URL(q.url)) } });
    res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(Buffer.from(await r.arrayBuffer()));
  };
  const server = http.createServer((req, res) => { answer(req, res).catch(() => { if (!res.headersSent) res.writeHead(400); res.end(); }); });   // (an address like //, which would end the whole run)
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
    let said = ''; const url = await new Promise((ok, no) => { child.on('error', no); child.stderr.on('data', (d) => { said += d; const m = /listening on (ws:\S+)/.exec(said); if (m) ok(m[1]); }); gone.then((c) => no(new Error(`it ended with ${c}: ${said.trim().slice(-300)}`))); setTimeout(() => no(new Error(`no answer in ${TIMES.start / 1000} s`)), TIMES.start).unref(); });
    const ws = new WebSocket(url), waiting = new Map(), hear = new Map(); let id = 0, over = false; await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = () => no(new Error('its developer tools did not answer')); setTimeout(ws.onerror, TIMES.start).unref(); });
    ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id) { const w = waiting.get(m.id); if (!w) return; waiting.delete(m.id); if (m.error) w[1](trouble('Chrome answered: ' + m.error.message)); else w[0](m.result); } else if (hear.has(m.sessionId)) hear.get(m.sessionId)(m.method, m.params); };
    ws.onclose = () => { over = true; for (const w of waiting.values()) w[1](trouble(GONE)); waiting.clear(); };
    const send = (method, params = {}, sessionId) => new Promise((ok, no) => { if (over) return no(trouble(GONE)); waiting.set(++id, [ok, no]); ws.send(JSON.stringify({ id, method, params, sessionId })); });
    return { send, on: (session, fn) => hear.set(session, fn), close: async () => { send('Browser.close').catch(() => {}); await stop(); } };
  } catch (e) { child.kill(); await stop(); throw e; }
}

// ---------------------------------------------------------------- one page
const maps = new Map();   // (each read once: a page may fail in a thousand places, and Chrome's answers for the others wait behind them)
/** The file an address of the site means; one that cannot be read (a stray %) as it stands */
const fileOf = (url) => { const p = new URL(url).pathname.slice(1); try { return decodeURIComponent(p); } catch (_) { return p; } };
/** Where a place in one of dist/'s scripts comes from: "js/pages/home.js line 12" by its source map, else its own line */
export function placeOf(dist, url, line, column) {
  const file = fileOf(url) || 'index.html', plain = file.replace(/\.[0-9a-f]{10}(?=\.\w+$)/, ''), full = path.join(dist, file);
  if (!maps.has(full)) {
    let map = null; try { map = new SourceMap(JSON.parse(fs.readFileSync(path.join(path.dirname(full), /\/\/# sourceMappingURL=(\S+)\s*$/.exec(fs.readFileSync(full, 'utf8'))[1]), 'utf8'))); } catch (_) {} maps.set(full, map);
  }
  const at = maps.get(full) ? maps.get(full).findEntry(line, column) : {}; return at.originalLine != null ? `${plain} line ${at.originalLine + 1}` : `${plain} line ${line + 1}:${column + 1}`;
}
// an error the code did not expect, as opposed to an answer that did not come (which a page may well report and go on). One of the
// browser's own functions (a selector or a name it does not take) is a "DOMException", a request that was given up as well
const UNEXPECTED = /^(?:(?:Type|Reference|Range|Syntax|URI)Error|DOMException)$/, NO_ANSWER = /Failed to fetch|NetworkError|Load failed|^(?:Abort|Timeout)Error/;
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
  const notHere = (u) => { const f = u && u.startsWith(own) ? fileOf(u) : ''; return /^(?:js|css|vendor|assets)\//.test(f) ? f + (fs.existsSync(path.join(dist, f)) ? ' did not load' : ' is not there') : null; };
  if (method === 'Runtime.exceptionThrown') { const d = p.exceptionDetails, x = d.exception || {}; return `${d.text}${x.description || x.value ? ': ' + first(x.description || x.value) : ''}${place(x.description, d.stackTrace, d)}`; }
  // the router catches what a page throws while it is drawn and prints it: "Failed to render page"
  if (method === 'Runtime.consoleAPICalled' && p.type === 'error') { const e = p.args.find((a) => a.subtype === 'error'); return e && UNEXPECTED.test(e.className) && !NO_ANSWER.test(e.description) ? first(e.description) + place(e.description, p.stackTrace) : null; }
  if (method === 'Runtime.bindingCalled' && p.name === '__told') { const [rule, what, file, line, column] = JSON.parse(p.payload); return rule === 'error' ? notHere(what) : `the Content-Security-Policy (_headers) stops ${what === 'inline' ? 'a script or style written into the page' : what} (${rule})${file.startsWith(own) ? ' in ' + placeOf(dist, file, Math.max(0, line - 1), Math.max(0, column - 1)) : ''}`; }
  if (method === 'Network.responseReceived' && p.response.status >= 400) return notHere(p.response.url);
  if (method === 'Network.loadingFailed' && !p.canceled) return notHere(asked.get(p.requestId));
  if (method === 'Inspector.targetCrashed') return CRASHED;
  return null;
}
// said by the page itself: what the policy stops, and an element whose file did not come (Chrome calls a stylesheet that is
// not there "aborted", like a request the page gave up)
const TELL = `addEventListener('securitypolicyviolation', (e) => __told(JSON.stringify([e.effectiveDirective, e.blockedURI, e.sourceFile || '', e.lineNumber, e.columnNumber])), true);
addEventListener('error', (e) => { const u = e.target !== window && (e.target.src || e.target.href); if (typeof u === 'string') __told(JSON.stringify(['error', u])); }, true);`;
// how much there is to read, without the page's "Loading…" (nor the sentences for readers without JavaScript or with a browser too
// old, which are in #main too; nothing where the page has no box), whether some of it is still to come, and whether an old link's
// '#/' still stands in the address
export const READ = `(() => { const m = document.querySelector('#main .route'); if (!m || !m.getClientRects().length) return [0, true]; const c = m.cloneNode(true); for (const e of c.querySelectorAll('.loading')) e.remove(); return [c.textContent.trim().length, !!m.querySelector('.loading'), location.hash.startsWith('#/')]; })()`;
/** The exchange these pages read: the small one of the tests (tests/_world.mjs), an hour like this one. Without it every page about an
 *  account said only that it could not be read, and what draws its positions, orders and charts was never run in a browser */
const standIn = async () => { process.env.WORLD_NOW = String(Math.floor(Date.now() / 3600000) * 3600000 - 1800000); return import('../tests/_world.mjs').catch(() => null); };
const OPEN = [['access-control-allow-origin', '*'], ['access-control-allow-headers', '*'], ['content-type', 'application/json']].map(([name, value]) => ({ name, value }));
/** Opens one page until it says something and has come to rest; `faults` gets what is wrong with it, in words, and `open` once its window is */
async function open(chrome, page, faults, site) {
  const { dist, own, world } = site; let heard = 0, loads = 0; const asked = new Map(), open = new Set(), wants = page.endsWith(WRONG) && !page.includes('#') ? 404 : 200; let last = Date.now(), context = null, crash, fail; const dead = new Promise((ok, no) => { crash = ok; fail = no; });   // (a page that crashed answers nothing more)
  const careful = (hear) => (method, p) => { try { hear(method, p); } catch (e) { fail(e); } };   // (else an event of a form nobody expected ends the whole run)
  const blank = async () => {
    context = (await chrome.send('Target.createBrowserContext')).browserContextId;
    const { targetId } = await chrome.send('Target.createTarget', { url: 'about:blank', browserContextId: context, newWindow: true, width: 1280, height: 900 }), { sessionId } = await chrome.send('Target.attachToTarget', { targetId, flatten: true });
    const send = (method, params) => chrome.send(method, params, sessionId);
    chrome.on(sessionId, careful((method, p) => {
      if (++heard > MANY) { if (heard === MANY + 1) { faults.add(ENDLESS); crash(null); } return; }
      if (method === 'Fetch.requestPaused') {
        last = Date.now(); let b = null; try { b = p.request.method === 'OPTIONS' ? {} : world.answer(p.request.url, { body: p.request.postData }); } catch (e) { throw new Error('the stand-in exchange (tests/_world.mjs) failed at ' + new URL(p.request.url).pathname + ': ' + e.message); }
        send(...(b == null ? ['Fetch.failRequest', { requestId: p.requestId, errorReason: 'NameNotResolved' }] : ['Fetch.fulfillRequest', { requestId: p.requestId, responseCode: 200, responseHeaders: OPEN, body: Buffer.from(JSON.stringify(b)).toString('base64') }])).catch(() => {}); return;
      }
      if (method === 'Network.requestWillBeSent' && p.request.url.startsWith(own)) { asked.set(p.requestId, p.request.url); open.add(p.requestId); last = Date.now(); }
      if ((method === 'Network.loadingFinished' || method === 'Network.loadingFailed') && open.delete(p.requestId)) last = Date.now();
      const f = faultOf(method, p, { dist, own, asked }); if (f) faults.add(f); if (f === CRASHED) crash(null);
      if (method !== 'Network.responseReceived' || p.type !== 'Document') return;
      if (p.response.status !== wants) faults.add(`it comes with status ${p.response.status}, not ${wants}`); if (++loads > 3) faults.add('it loads itself again and again');   // (a page is one document without frames, a shared link two: it goes on to its page)
    }));
    await Promise.all([send('Page.enable'), send('Runtime.enable'), send('Network.enable'), send('Inspector.enable'), send('Runtime.addBinding', { name: '__told' }), send('Page.addScriptToEvaluateOnNewDocument', { source: TELL }), ...(world ? [send('Fetch.enable', { patterns: [{ urlPattern: 'https://*' }] })] : [])]);
    return send;
  };
  try {
    // nothing of the site is in the window yet: where no answer comes, or its process has died, it is Chrome that does not work
    const send = await within(TIMES.empty, Promise.race([dead, blank()])); if (!send) { faults.clear(); throw trouble('a window of Chrome did not open'); } site.opened = faults.open = true;
    const sent = await within(TIMES.empty, Promise.race([dead, send('Page.navigate', { url: own + page })]));
    const from = Date.now(); let there = 0, first = 0;   // (since when it has had words without a break, and when the first ones came)
    while (!faults.size) {
      await sleep(TIMES.ask);
      const said = await within(TIMES.empty, Promise.race([dead, send('Runtime.evaluate', { expression: READ, returnByValue: true }).then((r) => r.result.value || [0, true], (e) => { if (e.message === GONE) throw e; return [0, true]; })]));   // (between two documents there is nothing to ask)
      if (!said) {
        if (faults.has(CRASHED) || faults.has(ENDLESS)) break; faults.add(`${BUSY}, or waits at a dialog (no answer in ${TIMES.empty / 1000} s)`);
        if (await within(TIMES.settle, chrome.send('Browser.getVersion')) === null) throw trouble('Chrome gave no answer'); break;   // (or it is not the page. Soon: a second Chrome needs time for it)
      }
      const [text, coming, old] = said;
      there = text < 20 ? 0 : there || Date.now(); first = first || there;   // (one that goes empty again is empty; one that draws itself anew with a gap now and then is not)
      if (there && old) faults.add('an old link stays at its #/ address');
      if (there ? Date.now() - there > TIMES.quiet && ((!coming && !open.size && Date.now() - last > TIMES.quiet) || Date.now() - first > TIMES.settle) : Date.now() - from > TIMES.empty) break;
    }
    if (faults.size) await sleep(TIMES.quiet);   // (what else is wrong, said in one go)
    else if (!there) faults.add(`nothing on it after ${TIMES.empty / 1000} s (${sent && sent.errorText ? 'Chrome: ' + sent.errorText : 'or fewer than 20 characters'})`);
    // a page may crash because Chrome is about to end or to hang: with no other page open nobody else notices
    if (faults.has(CRASHED) && await within(TIMES.settle, chrome.send('Browser.getVersion')) === null) throw trouble('Chrome gave no answer');
  } finally { if (context) await within(TIMES.settle, chrome.send('Target.disposeBrowserContext', { browserContextId: context }).catch(() => {})); }
}

/** Opens every page of a finished dist/, in a second Chrome where the first one has trouble → the exit code */
export async function main(argv, { log = console.log, launch = start } = {}) {
  const at = (n, d) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : d), dist = path.resolve(at('--dist', 'dist')), only = at('--only', ''), many = Number(at('--jobs', 4)), live = process.env.NEW_VERSION === 'false', began = Date.now(), left = () => began + TIMES.last - Date.now();
  // the data still goes out; the health job tells it (the step's output `unchecked`), a green run would hide it
  const line = (said) => said.replace(/\s+/g, ' ').slice(0, 300), unseen = (said) => { const why = line(said); if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `unchecked=${why}\n`); log(`::warning title=Pages not checked::${why}: the site goes out without its whole page check (scripts/check-pages.mjs)`); return 0; };
  const file = chromeOf(at('--chrome')); if (!file) return unseen('no Chrome here');
  /** what the last look at each page found, the pages that have had one look, or two, those that ever crashed, those that did in one of these looks */
  const found = new Map(), once = new Set(), twice = new Set(), crashed = new Set(), fell = new Set(); let pages = [], server = null, site = null, wrong = '';
  const saw = (p, faults, whole = true) => { if (whole) (once.has(p) ? twice : once).add(p); if (faults.has(CRASHED)) { crashed.add(p); if (whole) fell.add(p); } found.set(p, [...faults]); };
  /** One Chrome's part: a second look at what the one before it found wrong, the pages nobody has opened, their second looks */
  const turn = async (chrome) => {
    const on = new Map(); let over = false;
    const pass = async (list, jobs, end) => { let next = 0; await Promise.all(Array.from({ length: jobs }, async () => { while (!over && next < list.length && Date.now() < end) {
      const p = list[next++], faults = new Set(); on.set(p, faults); await open(chrome, p, faults, site); if (over) return; on.delete(p); saw(p, faults);
    } })); };
    // one at a time, unless something they share is broken; and in time of their own: without it a slow machine held the data back
    // over a page that only took too long
    const again = async () => { const list = pages.filter((p) => !twice.has(p) && (found.get(p) || []).length); await pass(list, list.length > 8 ? many : 1, Math.max(began + TIMES.all, Date.now() + TIMES.all / 3)); };
    const all = async () => { await again(); await within(left() - TIMES.all / 3, pass(pages.filter((p) => !found.has(p)), many, began + TIMES.all)); await again(); };
    try { await within(left(), all()); } catch (e) { const there = [...on].filter(([, f]) => f.open).map(([p]) => shown(p)); if (e.chrome && there.length) e.message += ` (open then: ${there.slice(0, 4).join(', ')}${there.length > 4 ? ` and ${there.length - 4} more` : ''})`; throw e; } finally {
      // (what a page had shown by then is its first look; what it says while Chrome is being closed is nothing. Where that is only what a
      // faulty Chrome brings about as well, the next one opens it first, but it has its two looks still to come)
      over = true; for (const [p, faults] of on) if (faults.size && !once.has(p)) saw(p, faults, ![...faults].every(unsure)); await chrome.close();
    }
  };
  try {
    const world = await standIn(), who = world && world.accounts[0], mine = who ? ['', '&tab=live', '&tab=performance', '&tab=rewards'].map((t) => `/account?address=${who.account}&sub=${who.id}${t}`).concat(`/tax?address=${who.account}&sub=${who.id}`, `/copytrade/sim?address=${who.account}&sub=${who.id}`) : []; pages = pagesOf(dist).concat(mine).filter((p) => p.includes(only)); if (!pages.length) throw new Error('no page to open' + (only ? `: none has "${only}" in its address` : '')); server = await serve(dist); site = { dist, own: `http://${HOST}:${server.address().port}`, world, opened: false };
    for (let nth = 1; ; nth++) {
      let chrome = null; const before = wrong; wrong = ''; try { chrome = await launch(file); } catch (e) { log(`${UNSTARTED}: ${e.message}`); wrong = before && before !== UNSTARTED ? before + ', and the second one did not start' : UNSTARTED; }
      if (chrome) try { await turn(chrome); } catch (e) { if (!e.chrome) throw e; wrong = e.message; }
      if (!wrong || nth === 2 || Date.now() - began > TIMES.all) break; log(`${wrong}: a second Chrome goes on`);   // (begun later, it would not be done ahead of the step's limit)
    }
  } catch (e) { wrong = 'the page check itself failed: ' + e.message; if (!live) { log(`::error title=Pages not checked::${line(wrong)}${process.env.NEW_VERSION === 'true' ? WAITS : ''}`); throw e; } log(e.stack); } finally { if (server) { server.close(); server.closeAllConnections(); } }

  // a fault that one look alone has seen: in a version that is live already none counts, in another one not what a slow machine or a
  // faulty Chrome brings about as well. Such a page is one that was not opened
  for (const [p, f] of found) if (f.length && !twice.has(p) && (live || f.every(unsure))) { found.delete(p); log(`${shown(p)}: ${f.join('; ')} (no two looks at it came to their end)`); }
  // crashes all over a version that is live already, or some that were gone at the second look, are Chrome's own. One page that always
  // crashes is the site's; and in a new version all of them may be, over a script they share. (That a page went down with its Chrome
  // excuses nothing: it has had two looks since)
  const bad = [...found].filter(([, f]) => f.length);
  if (live && bad.length && bad.every(([p, f]) => fell.has(p) && f.every(unsure)) && (crashed.size > 8 || [...crashed].some((p) => found.has(p) && !found.get(p).length))) { wrong = `Chrome crashed on ${crashed.size} of ${pages.length} pages`; for (const [p] of bad) found.delete(p); }

  // the same fault on several pages is said once
  const by = new Map(); for (const p of pages) for (const f of found.get(p) || []) by.set(f, [...(by.get(f) || []), shown(p)]);
  for (const [f, on] of by) log(`::error title=A page is broken::${on.slice(0, 3).join(', ')}${on.length > 3 ? ` and ${on.length - 3} more` : ''}: ${f}`);
  const broken = new Set([...by.values()].flat()).size, missing = pages.length - found.size, why = wrong || (missing ? `${missing} of ${pages.length} pages were not opened in time` : '');
  log(`pages: ${found.size} opened in ${((Date.now() - began) / 1000).toFixed(1)} s${broken ? `, broken: ${broken}` : found.size ? ', all in order' : ''}${missing ? `, not opened: ${missing}` : ''}`);
  if (broken) { if (why) log(`::warning title=Pages not checked::${why}`); return 1; }
  if (!why || process.env.NEW_VERSION !== 'true' || !site.opened) return why ? unseen(why) : 0;
  log(`::error title=Pages not checked::${why}${WAITS}`); return 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) { process.exitCode = await main(process.argv.slice(2)); setTimeout(() => process.exit(), 5000).unref(); }   // (whatever of Chrome is still there keeps the step no longer)
