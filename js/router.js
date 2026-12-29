/* MeridianDataHub — router: '#/path?query', on the published site '/path?query' (U.href in js/util.js) */
(function () {
  const MD = window.MD; const U = MD.util;
  const R = (MD.router = { current: null, pages: {}, ctx: null });

  /** A group of scripts kept out of the first load (index.html holds them as <template id="lazy-<name>">, in order: a
   *  template's scripts are not fetched, and the deploy versions their addresses like the rest), loaded on first need;
   *  resolves once every one has run. A failed load can be tried again. Without its template (a test page) it is taken
   *  as loaded. A file two groups hold (js/cards.js, js/flex.js: the account and the Predict pages) runs once. */
  const groups = {};
  // A page left open across a deploy names the old deploy's files. They stay served for two weeks (scripts/
  // version-assets.mjs), so its lazy groups still fit its core; but whoever opens another page of the site after a while
  // should get today's: the deploy's build id (index.html's <meta name="md-build">) is compared with the live one before
  // a group loads on a page open for more than ten minutes, and after one fails: a newer deploy reloads the page instead.
  // The live id is read again after 5 s (kept a minute, a deploy landing inside it was missed, and the re-check after a
  // failed load always got the old answer: Retry failed for the rest of the minute), and given 10 s: no answer is
  // "unknown", the group loads. Chart.js is not checked: a vendor file that cannot mix with the site's code, and loaded
  // with a page's first chart, often long after the page opened (it reloaded a Tax report or a simulation just as its
  // results came).
  const pageBuild = () => { const m = typeof document !== 'undefined' && document.querySelector ? document.querySelector('meta[name="md-build"]') : null; return m ? m.getAttribute('content') : null; };
  let liveP = null, liveAt = 0;
  const liveBuild = (fresh) => {
    if (liveP && !fresh && U.since(liveAt) < 5000) return liveP;
    liveAt = Date.now();
    const signal = typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(10000) : undefined;
    return (liveP = fetch('./', { cache: 'no-cache', signal }).then((r) => (r.ok ? r.text() : '')).then((t) => { const m = /<meta name="md-build" content="([^"]*)">/.exec(t); return m ? m[1] : null; }, () => null));
  };
  const outdated = async (fresh) => { const mine = pageBuild(); if (!mine || mine === 'dev' || typeof fetch !== 'function') return false; const live = await liveBuild(fresh); return !!live && live !== mine; };
  const CHECKED = (name) => name !== 'charts', FRESH_MS = 10 * 60000;
  const openFor = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Infinity);
  // Every file of a group is there before the first one runs (they build on each other), and one that does not come is
  // asked for twice more: for some seconds after a deploy a part of Cloudflare's network can be without a file the new page
  // names. The script tags then take them from the browser's cache.
  const here = new Set(), ran = new Map();   // by address: the files that are here, and what runs or has run
  const pause = (ms) => new Promise((r) => setTimeout(r, ms));
  const lost = (src) => new Error('Part of the site did not load (' + src + '): check the connection and try again');
  MD.asked = MD.asked || {};   // what index.html has asked for already: the group of the page in the address (and the Leaderboard's figures)
  const asking = new Map();   // the requests on their way: a page opened while one of its files is fetched ahead waits for that request
  const ask = (src, opts) => {
    if (!asking.has(src)) asking.set(src, (async () => {
      const early = MD.asked[src]; delete MD.asked[src];
      try { const r = await (early || fetch(src, opts)); if (r.ok && !/text\/html/i.test(r.headers.get('content-type') || '')) { await r.arrayBuffer(); here.add(src); } } catch (_) {}
      asking.delete(src);
    })());
    return asking.get(src);
  };
  const fetched = async (src) => {
    if (typeof location !== 'undefined' && location.protocol === 'file:') return;   // index.html opened from a folder: fetch() reads no file there, a script tag does
    for (const wait of [0, 1500, 5000]) { if (wait) await pause(wait); if (!here.has(src)) await ask(src); if (here.has(src)) return; }
    throw lost(src);
  };
  // the script tags run in the order they are added (async false), also those of two groups loading at the same time
  const run = (src, name) => {
    if (!ran.has(src)) ran.set(src, new Promise((resolve, reject) => {
      const s = document.createElement('script'); s.src = src; s.async = false; s.dataset.need = name;   // (data-need: index.html's own watch leaves them to this)
      s.onload = resolve; s.onerror = () => { ran.delete(src); here.delete(src); reject(lost(src)); };
      document.head.appendChild(s);
    }));
    return ran.get(src);
  };
  const filesOf = (tpl) => (tpl && tpl.content ? Array.from(tpl.content.querySelectorAll('script')).map((s) => s.getAttribute('src')) : []);
  const reload = () => { try { U.toast('A newer version of the site is out: loading it'); } catch (_) {} location.reload(); return new Promise(() => {}); };
  MD.need = (name) => groups[name] || (groups[name] = (async () => {
    const srcs = filesOf(typeof document !== 'undefined' && document.getElementById ? document.getElementById('lazy-' + name) : null);
    if (!srcs.length) return;
    // (files that are here already wait for that answer a moment only: going on to a page is to feel immediate)
    if (CHECKED(name) && openFor() > FRESH_MS && await Promise.race([outdated(), ...(srcs.every((src) => here.has(src)) ? [pause(300)] : [])])) return reload();
    await Promise.all(srcs.map(fetched));
    await Promise.all(srcs.map((src) => run(src, name)));
  })().catch(async (e) => { delete groups[name]; if (CHECKED(name) && await outdated(true)) return reload(); throw e; }));
  /** route name → the script group its page is in, loaded before it mounts. The group has the route's name: index.html asks
   *  for the one of the page in the address by it, together with the page's other files. */
  R.LAZY = { account: 'account', dashboard: 'dashboard', market: 'market', copytrade: 'copytrade', predict: 'predict', tax: 'tax' };
  /** The other groups' files, once the first page stands: into the browser's cache one after the other, while it has nothing
   *  better to do, so that going on to a page waits for nothing. They run when they are needed. Not where data is saved or
   *  the line is slow, and not on the site run locally, whose files are asked for again each time. A file that does not
   *  come is left to MD.need. */
  const frugal = () => { const c = typeof navigator !== 'undefined' && navigator.connection; return !!c && (!!c.saveData || /2g/.test(c.effectiveType || '')); };
  const idle = () => new Promise((r) => { if (window.requestIdleCallback) window.requestIdleCallback(r, { timeout: 10000 }); else setTimeout(r, 1000); });
  R.loadAhead = async () => {
    const build = pageBuild(); if (!build || build === 'dev') return;
    for (const src of new Set(Array.from(document.querySelectorAll('template[id^="lazy-"]')).flatMap(filesOf))) {
      await idle(); if (frugal()) return;
      if (!here.has(src)) await ask(src, { priority: 'low' });
    }
  };

  R.parse = function (hash) {
    const h = (hash || U.here()).replace(/^#/, '');
    const [pathPart, query] = h.split('?');
    const path = (pathPart || '/').replace(/\/+$/, '') || '/';
    const params = {};
    const dec = (s) => { try { return decodeURIComponent(s); } catch (_) { return s; } };   // a stray "%" in a pasted link is not worth a blank page
    if (query) for (const kv of query.split('&')) { const [k, v] = kv.split('='); if (k) params[dec(k)] = dec((v || '').replace(/\+/g, ' ')); }
    return { path, params, name: path === '/' ? 'home' : path.slice(1).split('/')[0] };
  };
  R.url = (path, params) => '#' + path + (params && Object.keys(params).length ? '?' + Object.entries(params).filter(([, v]) => v != null && v !== '').map(([k, v]) => encodeURIComponent(k) + '=' + encodeURIComponent(v)).join('&') : '');
  /** Go to a page, or put it in the place of the one shown (opts.replace), by its address as the code writes it. A new hash is
   *  told to the page by the browser, once the code that set it is through; a real address is not, so it is done here. */
  R.go = (u, opts = {}) => {
    if (!U.paged) { if (opts.replace) location.replace(u); else location.hash = u.slice(1); return; }
    const to = new URL(U.href(u), location.origin);
    if (to.pathname + to.search === location.pathname + location.search) return;   // (as the same hash again: nothing)
    history[opts.replace ? 'replaceState' : 'pushState'](null, '', to.pathname + to.search);
    setTimeout(() => R.dispatch());
  };
  R.navigate = (path, params, opts = {}) => { const u = R.url(path, params); if (opts.replace) { history.replaceState(null, '', U.href(u)); R.dispatch(); } else R.go(u); };
  /** update query params of the current route without a remount when `silent`, in an entry of its own when `push` too: Back then leads to
   *  the same page without them (over) */
  R.setParams = (patch, opts = {}) => {
    const r = R.parse();
    const params = Object.assign({}, r.params, patch);
    for (const k of Object.keys(params)) if (params[k] == null || params[k] === '') delete params[k];
    const u = R.url(r.path, params);
    if (opts.silent) { R.silent = true; if (opts.push) history.pushState({ i: (curEntry = ++entrySeq), over: true }, '', U.href(u)); else history.replaceState(history.state, '', U.href(u)); R.silent = false; if (R.current) R.current.params = params; headOf(R.parse()); }
    else R.go(u);
  };

  /** A dialog over a page (ctx: the page's) that has an address of its own: the parameter `name` holds what it shows. Where that parameter
   *  alone changes, by Back, Forward or a link, show(value) is told (no value: it is closed) and the page stays as it stands. open(value)
   *  shows it in an entry of its own; closed(), once the reader has closed it, takes it out of the address: one step back, or in
   *  its place where a link led straight to it */
  R.dialog = (ctx, name, show) => {
    ctx.dialog = { name, show };
    return {
      open: (value) => { R.setParams({ [name]: value }, { silent: true, push: true }); show(value); },
      closed: () => { if (ctx.signal.aborted || !R.parse().params[name]) return; if (history.state && history.state.over) history.back(); else R.setParams({ [name]: null }, { silent: true }); },
    };
  };

  // Where the reader was in each entry of the history, so Back returns there instead of to the top of the page. The scroll
  // positions are in the tab's own storage too: after a reload, or in a tab the phone had put away, every page began at the
  // top (the browser cannot help: #main scrolls, not the document).
  const scrollPos = new Map(), focusPos = new Map(), PLACES = 'md.places';
  try { for (const [i, y] of JSON.parse(sessionStorage.getItem(PLACES) || '[]')) scrollPos.set(i, y); } catch (_) {}   // (storage may be blocked)
  let byKeyboard = false;   // the last input was a key (Tab, Enter), not a pointer
  // seeking: the place a page is to go back to, while it is not tall enough for it; touched: the reader has done something since
  let seeking = 0, touched = false;
  const placeNow = () => (touched ? 0 : seeking) || R.root.scrollTop;
  const keepPlaces = () => { scrollPos.set(curEntry, placeNow()); try { sessionStorage.setItem(PLACES, JSON.stringify(Array.from(scrollPos).slice(-100))); } catch (_) {} };   // (a browser's history is no longer than that)
  if (typeof document !== 'undefined') {
    document.addEventListener('keydown', (e) => { if (!['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) byKeyboard = true; }, true);
    document.addEventListener('pointerdown', () => { byKeyboard = false; }, true);
    const touch = (e) => { if (e.type !== 'keydown' || !(e.ctrlKey || e.metaKey || /^(F\d+|Shift|Control|Alt|Meta)$/.test(e.key))) touched = true; };   // (F5 or Ctrl+R again, before the page had filled, is no reading)
    for (const t of ['wheel', 'touchstart', 'keydown', 'pointerdown']) document.addEventListener(t, touch, { capture: true, passive: true });
  }
  /** The keyboard to the page (the skip link, a keyboard route change): the main region, so Tab goes on into the page. */
  R.focusPage = () => { const m = R.root; if (!m) return; if (!m.hasAttribute('tabindex')) m.tabIndex = -1; m.focus({ preventScroll: true }); };
  // each history entry numbered (history.state.i, from this load's time up: unique across reloads): an entry seen before
  // is reached by Back or Forward, a new one (state null) by a link. Only those restore a scroll position (Chrome fires
  // popstate on every hash change, so a link to a page seen before came back scrolled down)
  let entrySeq = Date.now(), curEntry = null;
  // Pages fill in as their data comes, so the restore is tried until the page is tall enough (a position at the very end can
  // be up to two pixels past what the heights say, whole numbers both: 675.2 of 674 on a screen at 125 %), at most 20 s, and
  // once more whenever its height changes in the 5 s after (a list above grew by 600 px, and the browser kept to the row it
  // showed by then). Only until the reader does something: a page does not jump away from someone who has begun to read it.
  const restoreScroll = (ctx) => {
    const m = R.root, y = seeking = scrollPos.get(curEntry) || 0, t0 = Date.now(); let there = 0, high = -1; touched = false;
    const tick = () => {
      if (ctx.signal.aborted || R.ctx !== ctx || touched) return;
      const h = m.scrollHeight, fits = h - m.clientHeight >= y - 2;
      if (h !== high) { high = h; if (fits) { m.scrollTop = y; seeking = 0; there = there || Date.now(); } } else if (there && fits && Math.abs(m.scrollTop - y) > 2) return;   // (moved, with nothing heard of it: a scroll bar)
      if (Date.now() - (there || t0) < (there ? 5000 : 20000)) setTimeout(tick, 100); else seeking = 0;
    };
    if (y) tick();
  };
  // the element that had the focus when the page was left, by its key: retried for a moment, as the page draws late
  const restoreFocus = (ctx) => {
    const key = focusPos.get(curEntry); if (!key || !(window.CSS && CSS.escape)) return;
    const t0 = Date.now();
    const tick = () => { if (ctx.signal.aborted || R.ctx !== ctx) return; const el = R.root.querySelector('[data-focus-key="' + CSS.escape(key) + '"]'); if (el) { el.focus({ preventScroll: true }); return; } if (Date.now() - t0 < 2500) setTimeout(tick, 100); };
    tick();
  };
  const own = (o, k) => (Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined);   // (#/constructor is no page)

  // ---- the published site, whose pages have real addresses (U.paged) ----
  // an old link's '#/…', also typed into an open page, becomes the page's address in the same entry of the history
  const settle = () => { if (U.paged && /^#\//.test(location.hash)) history.replaceState(history.state, '', U.href(location.hash)); };
  /** The page of the site a link leads to, as the code writes its address; null: a file, a share page, another site */
  const pageOf = (a) => {
    if (a.origin !== location.origin || (a.hash && !/^#\//.test(a.hash))) return null;
    const u = a.hash || '#' + a.pathname + a.search, name = R.parse(u).name;
    return own(R.pages, name) || own(R.LAZY, name) ? u : null;
  };
  // A plain click on such a link goes there without loading the site again; with a key held, into a new tab or as a
  // download it is the browser's. Heard on its way down, as links in a row stop their click (the row has an action of its
  // own); decided after the link's own handlers, which may have prevented it; done once the click is through, and the
  // dialogs close then, also when the page is the one already open.
  const onClick = (e) => {
    const a = e.target.closest && e.target.closest('a[href], button, input, select, textarea, label, summary');
    if (!a || !a.href || a.target || a.hasAttribute('download') || e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    a.addEventListener('click', (ev) => {
      const u = ev === e && !e.defaultPrevented && pageOf(a); if (!u) return;
      e.preventDefault();
      setTimeout(() => { const UI = window.MD.ui; if (UI && UI.closeModals) UI.closeModals(); R.go(u); });
    }, { once: true });
  };
  // Each page's file names its own address, without parameters, for search engines (link rel="canonical"). A phone's Share
  // takes that one instead of the address bar's (Chrome on Android, Safari), and would lose the account or the filter: the
  // link leaves the page while another address is shown. Parameters that only count a link's readers (?utm_source=…, fbclid)
  // make no other address: there it stays. One wallet's or slip's page is no page for a search index; its preview card is at an
  // address of its own (/a/0x…), so where that one shows the same the page names it (R.shareAs), and Share sends the card.
  const canon = U.paged ? document.querySelector('link[rel="canonical"]') : null, noindex = canon && U.h('meta', { name: 'robots', content: 'noindex' }), HOME = canon && canon.href;
  let share = null;
  const headOf = (r) => {
    if (!canon) return;
    const card = share && share(r); canon.href = card || HOME;
    if (card || new URL(HOME).pathname === location.pathname && Object.keys(r.params).every((k) => /^(utm_\w+|\w*clk?id)$/i.test(k))) document.head.appendChild(canon); else canon.remove();
    if (r.params.address || r.params.sub || /\/0x/i.test(r.path)) document.head.appendChild(noindex); else noindex.remove();
  };
  /** fn(route) → the address of the card that shows what this page shows at that route, or null (ctx: the page's own) */
  R.shareAs = (ctx, fn) => { if (ctx === R.ctx) { share = fn; headOf(R.parse()); } };
  // the address the host has no page for (404.html says so in its head), also one like /leaderboard/x; the three
  // pages that take a name or an id in their address say themselves what is wrong with it (a slip's link cut short in a chat:
  // with a form for it; a market that is not listed: with those that are)
  let nowhere = null;

  // the same page drawn again, by a setting (a report's year, another subaccount) or a Retry: the keyboard stays on the
  // control that took the place of the one it was on, in the page or the top bar; without one it goes to the page
  const keepPlace = (was, place, ctx) => {
    const app = (R.root.closest && R.root.closest('.app')) || R.root, t0 = Date.now(), lost = () => document.activeElement === document.body;
    const tick = () => { if (ctx.signal.aborted || !(lost() || document.activeElement === was)) return; U.focusBack(app, place); if (Date.now() - t0 < 2500) setTimeout(tick, 100); else if (lost()) R.focusPage(); };
    tick();
  };
  R.start = function (rootEl, onRoute) {
    R.root = rootEl; R.onRoute = onRoute;
    window.addEventListener('hashchange', () => { settle(); R.dispatch(); });
    window.addEventListener('pagehide', keepPlaces); document.addEventListener('visibilitychange', () => { if (document.hidden) keepPlaces(); });   // (a phone ends a tab in the background without another word)
    if (U.paged) {
      settle(); const at = R.parse().path;
      if (document.querySelector('meta[name="md-page"][content="none"]') && !/^\/(account|market|predict\/p)\//.test(at)) nowhere = at;
      window.addEventListener('popstate', () => { settle(); R.dispatch(); }); document.addEventListener('click', onClick, true);
    }
    R.dispatch().catch(() => {}).then(() => pause(2000)).then(R.loadAhead);
  };
  R.dispatch = async function () {
    const route = R.parse(); if (route.path === nowhere) route.name = 'notfound';
    const prev = R.current;
    const hs = typeof history !== 'undefined' ? history : null;   // (none where the tests run the router)
    const was = hs && hs.state && typeof hs.state.i === 'number' ? hs.state.i : null;
    const fromHistory = was != null && was !== curEntry, left = curEntry;
    if (was == null) { try { if (hs) hs.replaceState(Object.assign({}, hs.state, { i: ++entrySeq }), ''); } catch (_) {} curEntry = entrySeq; } else curEntry = was;
    // same page + same params → nothing (another one: the card of the page left is not its card)
    const same = prev && prev.path === route.path && JSON.stringify(prev.params) === JSON.stringify(route.params);
    // only the dialog over the page is another one (R.dialog)
    const over = !same && prev && prev.path === route.path && R.ctx && R.ctx.dialog, rest = (x) => JSON.stringify(Object.assign({}, x.params, { [over.name]: undefined }));
    if (over && rest(prev) === rest(route)) { R.current = route; headOf(route); over.show(route.params[over.name]); return; }
    if (!same) share = null; headOf(route); if (same) return;
    // a dialog belongs to the page it was opened on (Back, Forward, a link or a notification leave it behind otherwise)
    if (window.MD.ui && window.MD.ui.closeModals) window.MD.ui.closeModals();
    if (prev) { scrollPos.set(left, placeNow()); seeking = 0; const a = document.activeElement; focusPos.set(left, a && a !== document.body && R.root.contains(a) && a.dataset && a.dataset.focusKey ? a.dataset.focusKey : null); }
    if (R.ctx) { const old = R.ctx; old.done = true; try { old.abort.abort(); } catch (_) {} for (const f of old.cleanup.splice(0)) { try { f(); } catch (_) {} } }   // one failing cleanup must not leave the others (timers, socket subscriptions) running
    const abort = new AbortController();
    // a cleanup registered once the page has been left (a timer or a subscription started after a slow read came back)
    // runs at once: the page's own cleanup has already been and gone
    const ctx = { abort, signal: abort.signal, cleanup: [], route, onCleanup(fn) { if (this.done) { try { fn(); } catch (_) {} } else this.cleanup.push(fn); } };
    R.ctx = ctx; R.current = route;
    R.root.scrollTop = 0;
    const at = document.activeElement, place = byKeyboard && !fromHistory && (!prev || prev.path === route.path) ? U.focusAt(document.body) : null;
    // Chart.js keeps every chart, and through it its canvas and the page around it, until destroy()
    if (window.MD.charts && window.MD.charts.destroyAll) window.MD.charts.destroyAll();
    U.clear(R.root);
    // each page renders into an element of its own: a page left while it loads finishes into that, off the screen,
    // instead of over the page that replaced it
    const host = U.h('div.route');
    R.root.appendChild(host);
    if (R.onRoute) R.onRoute(route);
    const progress = window.MD.ui && window.MD.ui.progress;   // the thin line under the topbar, for every page change
    if (progress) progress.restart();
    if (fromHistory) { restoreScroll(ctx); restoreFocus(ctx); }
    else if (byKeyboard && prev && prev.path !== route.path) R.focusPage();
    // a page in a group not loaded yet: its scripts first (a failed load says so, with a Retry)
    const lazy = own(R.LAZY, route.name);
    if (lazy && !own(R.pages, route.name)) {
      const UI = window.MD.ui;
      // (mostly the group is here already: "Loading…" is said only when it takes a moment, not flashed up)
      const soon = setTimeout(() => { if (R.ctx === ctx) U.replace(host, U.h('div.page', UI ? UI.loading('Loading…') : 'Loading…')); }, 150);
      try { await MD.need(lazy); }
      catch (e) { clearTimeout(soon); if (R.ctx === ctx) { U.replace(host, U.h('div.page', UI ? UI.error(e, () => R.reload()) : U.h('div.error', e.message))); if (progress) progress.done(); } return; }
      clearTimeout(soon); if (R.ctx !== ctx) return;
      U.clear(host);
    }
    const page = own(R.pages, route.name) || R.pages.notfound;
    if (place) keepPlace(at, place, ctx);
    try { await page.mount(host, route, ctx); }
    catch (e) {
      if (R.ctx !== ctx || (e && e.name === 'AbortError')) return;   // a page already left: its failure is nobody's business
      console.error(e);
      const UI = window.MD.ui, msg = 'Failed to render page: ' + ((e && e.message) || e);
      U.replace(host, U.h('div.page', UI ? UI.error(msg, () => R.reload()) : U.h('div.error', msg)));
    }
    finally { if (progress && R.ctx === ctx) progress.done(); }
  };
  /** Mount the current page again (a Retry button, a newer snapshot): dispatch ignores an unchanged route, so a Retry
   *  wired to dispatch did nothing. */
  R.reload = () => { R.current = null; return R.dispatch(); };
})();
