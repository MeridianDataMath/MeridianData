// A copy of what a visitor entered (js/backup.js, the card on the Favorites page): what goes into the file and what does
// not, what restoring adds or replaces and says before it does, and that a file which is no copy, or a browser without
// room, changes nothing. All of the site's scripts, on a stand-in page (tests/_dom.mjs).
process.env.TZ = 'UTC';
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { page, fire } from './_dom.mjs';
import { load } from './_load.mjs';

const tab = page(), doc = tab.document, NOW = Date.UTC(2026, 11, 24, 12), DAY = 86400000; mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: NOW });
Object.assign(location, { hostname: 'localhost', href: 'http://localhost/', replace(u) { location.hash = u; } });
Object.assign(globalThis, { scrollTo() {}, requestAnimationFrame: (f) => setTimeout(f, 16), WebSocket: class { constructor() { this.readyState = 0; } send() {} close() {} } });
const MD = load([...readFileSync(new URL('../index.html', import.meta.url), 'utf8').matchAll(/<script(?: defer)? src="(js\/[^"?]+)"/g)].map((m) => m[1])), U = MD.util, B = MD.backup, AL = MD.alerts, PP = MD.paper;
// an exchange with one market, on which every account is there, bought and sold once the day before, and has nothing now
const row = (x) => ({ data: [x], hasNext: false }), W = (i) => '0x' + ('a' + i).repeat(20), S = (i) => '01a0b66f-1111-4222-8333-44445555666' + i;
const CORE = { '/v1/product': row({ id: 'p1', ticker: 'BTCUSD', displayTicker: 'BTC-USD', status: 'ACTIVE', quoteTokenAddress: '0x1', tickSize: '0.1', lotSize: '0.001', maxLeverage: 10, volume24h: '1', openInterest: '1', takerFee: '0.0003', makerFee: '0', fundingRate1h: '0.00001' }), '/v1/token': row({ id: 'usd', address: '0x1', name: 'USD' }), '/v1/product/market-price': row({ productId: 'p1', oraclePrice: '100', bestBidPrice: '99', bestAskPrice: '101' }), '/v1/subaccount/total-volume': { volumeUsd: '0' },
  '/v1/order/fill': { data: [1, 0].map((side) => ({ id: 'f' + side, orderId: 'o' + side, subaccountId: S(1), productId: 'p1', side, price: String(90 + side), filled: '1', feeUsd: '0.03', type: 0, isMaker: false, reduceOnly: !!side, createdAt: NOW - DAY + side * 3600000 })), hasNext: false } };
globalThis.fetch = async (url) => {
  const path = /^https?:/.test(url) ? new URL(url).pathname.replace(/\/$/, '') : '', q = path && new URL(url).searchParams, body = !path ? null : path === '/v1/subaccount' ? row({ id: S(1), account: q.get('sender') || W(1), name: 'primary', createdAt: NOW - 90 * DAY }) : CORE[path] || { data: [], hasNext: false };
  return { ok: !!body, status: body ? 200 : 404, statusText: '', headers: { get: () => null }, text: async () => JSON.stringify(body || {}), json: async () => body || {}, arrayBuffer: async () => new ArrayBuffer(0) };
};
console.warn = () => {}; const err = console.error; console.error = (e) => { if (!(e instanceof MD.api.ApiError)) err(e); };
const main = doc.createElement('main'); doc.body.appendChild(main); MD.router.root = main;
const settle = async (n = 6) => { for (let i = 0; i < n; i++) { mock.timers.tick(500); for (let k = 0; k < 4; k++) await new Promise((r) => setImmediate(r)); } };
const visit = async (hash) => { location.hash = hash; MD.router.current = null; MD.router.dispatch(); await settle(); return main; };
// (5 seconds, and 1,000 turns of the loop at least: a computer that stands still uses up the seconds alone)
const until = async (is, what) => { const t = performance.now(); for (let n = 0; !is(); n++) { assert.ok(n < 1000 || performance.now() - t < 5000, what); await new Promise((r) => setImmediate(r)); } };

// ---- a browser: what it keeps, put there by the site's own functions ----
const json = (x) => JSON.parse(JSON.stringify(x)), KEPT = /^md\.(favorites|bettors|alerts\.v1$|paper\.|tax\.lots\.)/;
const kept = () => Object.fromEntries([...tab.store].filter(([k]) => KEPT.test(k)).sort().map(([k, v]) => [k, JSON.parse(v)]));
const browser = (stored = {}) => { tab.store.clear(); for (const [k, v] of Object.entries(stored)) tab.store.set(k, JSON.stringify(v)); tab.otherTab('md.alerts.v1', stored['md.alerts.v1']); };
const star = (i, label) => { U.favorites.add({ subaccountId: S(i), address: W(i), name: 'primary' }); if (label) U.favorites.setLabel(S(i), label); };
const bettor = (i) => U.bettors.toggle({ address: W(i) });
const leader = (i) => AL.follow({ sid: S(i), address: W(i), name: 'primary' });
const lots = (i, ...l) => MD.tax.viewLots.saveOpening(W(i), l.map(([date, units, cost, ccy = 'USD', at = 'out']) => ({ at, date, units, cost, ccy })));
/** a paper copy that has seen everything the engine writes down: an entry, an add, a cap, a cut without a fill, closes, a
 *  market it does not follow, funding */
const paper = (i) => {
  const t = NOW - 5 * DAY, st = PP.start(S(i), W(i), { mode: 'fixed', size: 1000, maxPos: 1500, ratio: 0.1, delay: 5, slipBps: { p1: 1.5 }, feeRate: { p1: 0.0003 }, markets: ['p1', 'p2'] }, { p2: 3 }, t); let n = 0;
  const go = (pid, side, qty, px, live = true) => { n++; PP.apply(st, { id: 'fill-' + n, oid: 'order-' + n, t: t + n * 60000, pid, ticker: pid === 'p1' ? 'BTC-USD' : 'ETH-USD', side, qty, px, orderQty: qty }, { px: px * 1.001, live, at: t + n * 60000 + 5000 }); };
  go('p1', 'BUY', 1, 100); go('p1', 'SELL', 1, 110); go('p3', 'BUY', 2, 5); go('p2', 'SELL', 1, 10, false); go('p2', 'BUY', 4, 10); PP.closeAt(st, 'p2', 11, t + 9 * 60000, 'the leader is flat here'); go('p1', 'SELL', 2, 100); go('p1', 'SELL', 6, 101); PP.cutAt(st, 'p1', 0.25, 99, t + 10 * 60000, 'smaller than its fills say');
  PP.accrueFunding(st, { byId: { p1: { fundingRate1h: '0.0001' } } }, { p1: 100 }, 5); st.fundingAt = t + 3600000; PP.save(st); return st;
};
/** The browser of somebody who uses all of it, an ntfy topic and the copy agent included */
const full = () => {
  browser(); star(1, 'Big whale'); star(2); star(3, 'Funding farmer'); bettor(7); bettor(8); leader(2); leader(4);
  const s = AL.state(); s.events.add = true; s.minNotional = 500; s.ntfy.topic = 'secret-topic-77'; s.history = [{ id: 'h1', t: NOW, msg: 'said before' }]; AL.save();
  paper(4); lots(1, ['2026-07-01', 5000, 4990], ['2026-08-15', 2000, 1720.5, 'EUR'], ['2026-08-15', 2000, 1720.5, 'EUR']); lots(2, ['2026-09-09', 10, 10, 'USD', 'predict']);
  tab.store.set('md.agent.token', '"agent-secret"'); return kept();
};
const copyOf = () => B.text(B.here()), told = (mode, copy) => Object.fromEntries(B.plan(B.here(), copy, mode).rows.map((r) => [r.part, [`${r.copy}, ${r.here} → ${r.after}`, ...r.notes.map((x) => (x.lost ? '! ' : '') + x.text)]]));

test('a copy holds what was entered and restores it in another browser just so; nothing secret is in it, and a person can read it', () => {
  const was = full(), text = copyOf(), x = JSON.parse(text);
  assert.doesNotMatch(text, /secret-topic|agent-secret|said before|md\.(agent|alerts)/); assert.equal(x.app, 'MeridianDataHub'); assert.equal(x.version, 1); assert.equal(x.saved, new Date().toISOString()); assert.match(x.about, /Favorites page/);
  assert.deepEqual(x.favorites[0], { wallet: W(3), subaccount: S(3), subaccountName: 'primary', name: 'Funding farmer', added: x.favorites[0].added }); assert.deepEqual(x.favoriteBettors, [8, 7].map((i) => ({ wallet: W(i), added: x.saved }))); assert.deepEqual(x.openingLots[1], { wallet: W(1), held: 'outside Meridian', acquired: '2026-08-15', units: 2000, cost: 1720.5, currency: 'EUR' });
  assert.deepEqual(x.alertSettings, { tellWhenALeader: { opens: true, adds: true, reduces: false, closes: true, reverses: true, isLiquidated: true }, smallestOrderUsd: 500, browserNotification: true, ntfyServer: 'https://ntfy.sh' });
  assert.equal(text.split('\n').filter((l) => /^ {4}\{/.test(l)).length, 3 + 2 + 2 + 1 + 4, 'a line for each entry');
  for (const mode of ['add', 'replace']) {
    browser(); const copy = B.read(text); assert.deepEqual(copy.left, []); assert.equal(new Date(copy.saved).toISOString(), x.saved); assert.equal(B.write(B.plan(B.here(), copy, mode).after), true);
    const now = kept(), key = 'md.paper.' + S(4); assert.equal(now[key].rev, was[key].rev + 1, 'newer than any tab has it'); now[key].rev--;
    const expect = json(was); Object.assign(expect['md.alerts.v1'], { history: [] }); expect['md.alerts.v1'].ntfy.topic = ''; assert.deepEqual(now, expect, mode);
  }
});

test('the copy knows every field of a paper copy the engine keeps, and none it does not', () => {
  browser(); const st = json(paper(4)); assert.equal(B.PAPER_V, PP.V); assert.deepEqual(B.fit(B.PAPER, st), st);
  // each field the shape names is one this account has (by the names on the way: an ID or a place in a list is a *)
  const named = (s, at) => (typeof s === 'string' ? [at] : Array.isArray(s) ? named(s[0], at) : s.each || s.list ? named(s.each || s.list, at + '.*') : Object.entries(s).flatMap(([k, v]) => named(v, at + '.' + k.replace('?', ''))));
  const has = (x, path) => (!path.length ? x !== undefined : x != null && (path[0] === '*' ? Object.values(x).some((y) => has(y, path.slice(1))) : has(x[path[0]], path.slice(1))));
  assert.deepEqual(named(B.PAPER, '').filter((p) => !has(st, p.split('.').slice(1))), []);
});

test('a file that is no copy, is damaged or comes from a newer site is refused in words, and changes nothing', () => {
  const was = full(), text = copyOf(), no = (t, why) => { assert.throws(() => B.read(t), why); assert.deepEqual(kept(), was); };
  for (const t of ['', 'favorites', text.slice(0, -40), '[]', 'null', '{"favorites":[]}', text.replace('"app": "MeridianDataHub"', '"app": "Another"'), text.replace('"version": 1', '"version": "1"')]) no(t, /is no copy saved by MeridianDataHub, or it is damaged/);
  no(text.replace('"version": 1', '"version": 2'), /newer version of the site: reload/);
  for (const k of ['favorites', 'favoriteBettors', 'followedLeaders', 'paperCopies', 'openingLots']) { if (k !== 'favoriteBettors') no(JSON.stringify(Object.assign(JSON.parse(text), { [k]: undefined })), new RegExp(`"${k}" is missing`)); no(JSON.stringify(Object.assign(JSON.parse(text), { [k]: { 0: 1 } })), new RegExp(`"${k}" is missing`)); }
  assert.equal(B.read('\uFEFF' + text).left.length, 0, 'as an editor on Windows saves it');
});

test('every field is checked: an entry with one that is not what it must be is left out and named, the others are used', () => {
  full(); const text = copyOf(), count = (m) => m.favorites.length + m.bettors.length + m.leaders.length + m.paper.length + U.sum(m.lots, (x) => x.list.length) + (m.alerts ? 1 : 0), all = count(B.read(text));
  const change = (path, v) => { const x = JSON.parse(text); let o = x; for (const k of path.slice(0, -1)) o = o[k]; o[path[path.length - 1]] = v; return B.read(JSON.stringify(x)); };
  const said = { 'Favorite 1: "wallet" is not a wallet address': ['favorites', 0, 'wallet', '0x12'], 'Favorite 2: "subaccount" is not a subaccount ID': ['favorites', 1, 'subaccount', 'primary'], 'Favorite 1: "added" is not a date with its time': ['favorites', 0, 'added', 'yesterday'], 'Favorite 1: "name" is not a short text': ['favorites', 0, 'name', 'x'.repeat(301)], 'Favorite 3: it is not a set of fields': ['favorites', 2, null],
    'Favorite bettor 1: "wallet" is not a wallet address': ['favoriteBettors', 0, 'wallet', 'x'], 'Favorite bettor 2: "added" is not a date with its time': ['favoriteBettors', 1, 'added', null], 'Followed leader 2: "followed" is not a date with its time': ['followedLeaders', 1, 'followed', '2031-01-01T00:00:00Z'], 'Alert settings: "tellWhenALeader.adds" is not true or false': ['alertSettings', 'tellWhenALeader', 'adds', 'yes'], 'Alert settings: "smallestOrderUsd" is not a number of 0 or more': ['alertSettings', 'smallestOrderUsd', -1], 'Alert settings: "ntfyServer" is not one the site can use': ['alertSettings', 'ntfyServer', 'https://ntfy.sh/theirs?'],
    'Paper copy 1: "settings.mode" is not one of: fixed, ratio, perfill': ['paperCopies', 0, 'settings', 'mode', 'all'], 'Paper copy 1: "settings.delay" is not a delay in seconds, an hour at most': ['paperCopies', 0, 'settings', 'delay', 3e6], 'Paper copy 1: "log.1.qty" is not a number': ['paperCopies', 0, 'log', 0, 'qty', '1'], 'Paper copy 1: it was kept by a newer version of the site': ['paperCopies', 0, 'v', PP.V + 1],
    'Opening lot 1: "acquired" is not a day like 2026-12-31': ['openingLots', 0, 'acquired', '2026-02-30'], 'Opening lot 1: "units" is 0': ['openingLots', 0, 'units', 0], 'Opening lot 4: "held" is not one of: outside Meridian, Predict wallet': ['openingLots', 3, 'held', 'a bank'] };
  for (const [why, path] of Object.entries(said)) { const r = change(path.slice(0, -1), path[path.length - 1]); assert.deepEqual(r.left, [why]); assert.equal(count(r), all - 1, why); }
  assert.match(change(['openingLots', 0, 'currency'], 'DOGE').left[0], /^Opening lot 1: "currency" is not one of: USD, /); assert.match(change(['alertSettings', 'ntfyServer'], 'https://ntfy.example').left[0], /ntfyServer/);
  // and all of them, one by one: whatever is not of its kind takes its entry out
  const leaves = (x, at) => (x && typeof x === 'object' && Object.keys(x).length ? Object.entries(x).flatMap(([k, v]) => leaves(v, at.concat(k))) : [at]), whole = JSON.parse(text), every = ['favorites', 'favoriteBettors', 'followedLeaders', 'alertSettings', 'paperCopies', 'openingLots'].flatMap((k) => leaves(whole[k], [k]));
  assert.ok(every.length > 200); for (const path of every) for (const v of [{ x: 'y' }, '<b>']) { if (v === '<b>' && /^(name|subaccountName|ticker|why)$/.test(path[path.length - 1])) continue; const r = change(path, v); assert.equal(r.left.length, 1, path.join('.') + ' = ' + JSON.stringify(v)); assert.equal(count(r), all - 1); }
  // what the site shows nowhere is not taken in, and an account that is there twice counts once
  const { isExcluded } = U; U.isExcluded = (a) => a === W(1) || a === W(4) || a === W(8); try { const r = B.read(text); assert.deepEqual(r.left, ['Favorite 3', 'Favorite bettor 1', 'Followed leader 1', 'Paper copy 1', 'Opening lot 1', 'Opening lot 2', 'Opening lot 3'].map((x) => x + ': this account is not shown on this site')); assert.equal(count(r), all - 7); } finally { U.isExcluded = isExcluded; }
  const twice = JSON.parse(text); twice.favorites.push(twice.favorites[0]); twice.favoriteBettors.push(twice.favoriteBettors[0]); assert.equal(B.read(JSON.stringify(twice)).favorites.length, 3); assert.equal(B.read(JSON.stringify(twice)).bettors.length, 2);
});

test('a copy saved before bettors could be starred restores as it did, and one with them brings each back with its date', () => {
  browser(); star(1); const old = JSON.parse(copyOf()); delete old.favoriteBettors; const at = NOW - 9 * DAY;
  browser({ 'md.bettors.v1': [{ address: W(7), addedAt: at }] }); const text = copyOf(), was = B.read(JSON.stringify(old)); assert.deepEqual([was.left, was.bettors], [[], []]);
  assert.equal(B.write(B.plan(B.here(), was, 'add').after), true); assert.deepEqual(U.bettors.list(), [{ address: W(7), addedAt: at }], 'what is here stays'); assert.deepEqual(B.words(B.here()), ['1 favorite', '1 favorite bettor']);
  browser(); assert.equal(B.write(B.plan(B.here(), was, 'replace').after), true); assert.equal(tab.store.has('md.bettors.v1'), false);
  for (const mode of ['add', 'replace']) { browser(); assert.equal(B.write(B.plan(B.here(), B.read(text), mode).after), true); assert.deepEqual(U.bettors.list(), [{ address: W(7), addedAt: at }], mode); }
});

test('an opening lot is taken from a copy exactly as the form takes it', () => {
  full(); const x = JSON.parse(copyOf()), one = (l) => B.read(JSON.stringify(Object.assign({}, x, { openingLots: [Object.assign({ wallet: W(1), held: 'outside Meridian', acquired: '2026-07-01', units: 1, cost: 1, currency: 'USD' }, l)] })));
  for (const [l, form] of [[{}, {}], [{ held: 'Predict wallet' }, { at: 'predict' }], [{ cost: 0 }, { cost: 0 }], [{ units: 0 }, { units: 0 }], [{ units: -1 }, { units: -1 }], [{ cost: -1 }, { cost: -1 }], [{ acquired: '2026-9-1' }, { date: '2026-9-1' }], [{ acquired: '2026-02-29' }, { date: '2026-02-29' }], [{ acquired: '2024-02-29' }, { date: '2024-02-29' }], [{ acquired: '1999-12-31' }, { date: '1999-12-31' }], [{ currency: 'EUR' }, { ccy: 'EUR' }]]) {
    const want = MD.tax.lots.cleanLot(Object.assign({ at: 'out', date: '2026-07-01', units: 1, cost: 1, ccy: 'USD' }, form)), got = one(l); assert.deepEqual(got.lots, want ? [{ address: W(1), list: [want] }] : [], JSON.stringify(l)); assert.equal(got.left.length, want ? 0 : 1);
  }
});

test('adding leaves what is here as it is and names what comes in; replacing names what goes', () => {
  full(); const copy = B.read(copyOf()), a = 'alert settings of the copy: tells when a leader adds; orders of at least $500 (here $0)';
  browser(); star(2); star(1, 'My whale'); star(5, 'Only here'); bettor(7); bettor(9); leader(6); lots(1, ['2026-08-15', 2000, 1720.5, 'EUR'], ['2026-10-10', 1, 1]);   // (one of the copy's two equal lots)
  assert.deepEqual(told('add', copy), { Favorites: ['3, 3 → 4', '1 added: Funding farmer'], 'Favorite bettors': ['2, 2 → 3', '1 added: 0xa8a8…a8a8'], 'Followed leaders': ['2, 1 → 3', '2 added: 0xa4a4…a4a4, 0xa2a2…a2a2', a], 'Paper copies': ['1, 0 → 1', '1 added: 0xa4a4…a4a4 since 2026-12-19'], 'USDe opening lots': ['4, 2 → 5', '3 added: 5,000 USDe of 2026-07-01, 2,000 USDe of 2026-08-15, 10 USDe of 2026-09-09'] });
  assert.deepEqual(told('replace', copy), { Favorites: ['3, 3 → 3', '1 added: Funding farmer', '! 1 renamed: My whale → Big whale', '! 1 removed: Only here'], 'Favorite bettors': ['2, 2 → 2', '1 added: 0xa8a8…a8a8', '! 1 removed: 0xa9a9…a9a9'], 'Followed leaders': ['2, 1 → 2', '2 added: 0xa4a4…a4a4, 0xa2a2…a2a2', '! 1 removed: 0xa6a6…a6a6', a], 'Paper copies': ['1, 0 → 1', '1 added: 0xa4a4…a4a4 since 2026-12-19'], 'USDe opening lots': ['4, 2 → 4', '3 added: 5,000 USDe of 2026-07-01, 2,000 USDe of 2026-08-15, 10 USDe of 2026-09-09', '! 1 removed: 1 USDe of 2026-10-10'] });
  assert.equal(B.write(B.plan(B.here(), copy, 'add').after), true); assert.deepEqual(U.favorites.list().map((f) => f.label || ''), ['Only here', 'My whale', '', 'Funding farmer']); assert.deepEqual(U.bettors.list().map((b) => b.address), [W(9), W(7), W(8)]); assert.deepEqual(AL.state().leaders.map((l) => l.sid), [S(6), S(4), S(2)]);
  assert.deepEqual(told('add', copy), { Favorites: ['3, 4 → 4'], 'Favorite bettors': ['2, 3 → 3'], 'Followed leaders': ['2, 3 → 3'], 'Paper copies': ['1, 1 → 1'], 'USDe opening lots': ['4, 5 → 5'] }, 'a second time there is nothing to add');

  // a name that is missing here comes in; settings somebody changed here stay, unless they are replaced; a paper copy that went on here stays, or goes back
  U.favorites.setLabel(S(1), ''); AL.state().minNotional = 50; AL.state().ntfy.topic = 'mine'; AL.save(); const st = PP.load(S(4)); st.totals.realized = 1; PP.save(st);
  assert.deepEqual(told('add', copy).Favorites, ['3, 4 → 4', '1 renamed: 0xa1a1…a1a1 → Big whale']); assert.deepEqual(told('add', copy)['Followed leaders'], ['2, 3 → 3']); assert.deepEqual(told('add', copy)['Paper copies'], ['1, 1 → 1']);
  assert.deepEqual(told('replace', copy)['Followed leaders'].pop(), '! alert settings of the copy: orders of at least $500 (here $50)'); assert.deepEqual(told('replace', copy)['Paper copies'], ['1, 1 → 1', '! 1 back to its state in the copy: 0xa4a4…a4a4 since 2026-12-19']);
  assert.equal(B.write(B.plan(B.here(), copy, 'replace').after), true); assert.deepEqual(B.words(B.here()), ['3 favorites', '2 favorite bettors', '2 followed leaders', '1 paper copy', '4 USDe opening lots', 'your alert settings']); assert.equal(AL.state().ntfy.topic, 'mine', 'the topic entered here stays'); assert.ok(PP.load(S(4)).rev > st.rev); assert.notEqual(PP.load(S(4)).totals.realized, 1);
  assert.deepEqual(Object.values(told('replace', copy)).flat().filter((x) => !/→/.test(x)), [], 'and then nothing is left to replace');

  // no more leaders than the site can follow
  browser(); for (let i = 0; i < AL.MAX_LEADERS - 1; i++) AL.follow({ sid: S(1).slice(0, -2) + String(10 + i), address: W(7) }); assert.deepEqual(told('add', copy)['Followed leaders'], ['2, 14 → 15', '1 added: 0xa4a4…a4a4', '! 1 left out (at most 15 can be followed): 0xa2a2…a2a2', a]);
});

test('a browser without room, or one that stores nothing: nothing is changed, and nobody new is followed', () => {
  full(); const copy = B.read(copyOf()); browser(); star(5, 'Only here'); leader(6); lots(1, ['2026-10-10', 1, 1]); const was = kept(), { setItem } = localStorage, size = () => [...tab.store].reduce((n, [k, v]) => n + k.length + v.length, 0);
  const refusing = (no) => { localStorage.setItem = (k, v) => { if (no(k, v)) throw new Error('QuotaExceededError'); setItem(k, v); }; try { for (const mode of ['add', 'replace']) { assert.equal(B.write(B.plan(B.here(), copy, mode).after), false); assert.deepEqual(kept(), was, mode); assert.deepEqual(AL.state().leaders.map((l) => l.sid), [S(6)]); } } finally { localStorage.setItem = setItem; } };
  const room = size() + 600; refusing((k, v) => size() - (tab.store.get(k) || '').length + String(v).length > room); refusing((k, v) => k === 'md.alerts.v1' && v.includes(S(4))); refusing((k) => /paper/.test(k));
});

test('the Favorites page saves the copy, shows what one would change before it does, and restores it', async () => {
  const card = () => main.querySelectorAll('.card').find((x) => /Kept in this browser only/.test(x.textContent)), press = (el, label) => { const b = el.querySelectorAll('button').find((x) => x.textContent === label); assert.ok(b, 'a button "' + label + '"'); b.click(); return b; };
  browser(); await visit('#/favorites'); assert.match(card().textContent, /In this browser now: nothing yet/); assert.equal(card().querySelectorAll('button')[0].disabled, true); assert.equal(main.querySelectorAll('.card').indexOf(card()), 1, 'after the list');
  full(); U.emit('favorites'); assert.match(card().textContent, /In this browser now: 3 favorites · 2 favorite bettors · 2 followed leaders · 1 paper copy · 4 USDe opening lots · your alert settings/);
  // saved: a file with a name that says what it is
  let blob = null, saved = ''; const { createObjectURL } = URL; URL.createObjectURL = (b) => { blob = b; return 'blob:x'; }; const click = (e) => { if (e.target.download || e.target.getAttribute('download')) saved = e.target.getAttribute('download') || e.target.download; }; doc.body.addEventListener('click', click);
  try { press(card(), 'Save a copy'); } finally { URL.createObjectURL = createObjectURL; doc.body.removeEventListener('click', click); }
  assert.equal(saved, 'meridiandatahub-copy-2026-12-24.json'); const text = await blob.text(); assert.equal(text, copyOf());

  // restored in another browser, from the link other pages have: the card first; choosing a file shows what would change
  browser({ 'md.favorites.v1': [{ subaccountId: S(5), address: W(5), label: 'Only here', addedAt: NOW }] }); await visit('#/favorites?at=copy'); assert.equal(main.querySelectorAll('.card').indexOf(card()), 0);
  const was = kept(), input = card().querySelector('input'), dialog = () => doc.querySelector('.modal'), choose = async (t) => { input.files = [new Blob([t])]; fire(input, 'change'); await until(() => dialog() || card().querySelector('.error'), 'an answer'); };
  await choose('{"some":"file"}'); assert.match(card().querySelector('.error').textContent, /is no copy saved by MeridianDataHub, or it is damaged\. Nothing was changed\./); assert.equal(dialog(), null);
  input.files = [{ size: 11e6, text: async () => text }]; fire(input, 'change'); await until(() => /too large/.test(card().textContent), 'refused for its size'); assert.equal(dialog(), null);
  const other = JSON.parse(text); other.favorites[1].wallet = 'x'; await choose(JSON.stringify(other)); assert.equal(card().querySelector('.error'), null); assert.match(dialog().textContent, /Saved on Dec 24, 2026/); assert.match(dialog().textContent, /1 entry of the copy cannot be used and is left out:Favorite 2: "wallet" is not a wallet address/);
  const rows = () => dialog().querySelectorAll('tbody tr').map((r) => r.textContent.replace(/\u2060/g, '')); assert.equal(rows()[0], 'Favorites2132 added: Funding farmer, Big whale'); press(dialog(), 'Replace what is here'); assert.equal(rows()[0], 'Favorites2122 added: Funding farmer, Big whale1 removed: Only here'); assert.ok(dialog().querySelector('.caution'));
  press(dialog(), 'Cancel'); assert.equal(dialog(), null); assert.deepEqual(kept(), was, 'until Restore is pressed nothing changes');
  await choose(text); press(dialog(), 'Restore'); assert.equal(dialog(), null); await settle(); assert.match(doc.querySelector('.toast').textContent, /Restored from the copy\. In this browser now: 4 favorites, 2 favorite bettors, 2 followed leaders, 1 paper copy, 4 USDe opening lots/);
  assert.match(main.textContent, /Big whale/); assert.match(card().textContent, /now: 4 favorites/); assert.equal(PP.load(S(4)).settings.size, 1000);
  await choose(text); assert.equal(press(dialog(), 'Restore').disabled, true, 'a copy that changes nothing'); MD.ui.closeModals();
  // no room: said in the dialog, which stays
  browser(); await visit('#/favorites'); const { setItem } = localStorage, again = card().querySelector('input'); again.files = [new Blob([text])]; fire(again, 'change'); await until(dialog, 'the dialog'); localStorage.setItem = () => { throw new Error('full'); };
  try { press(dialog(), 'Restore'); assert.match(dialog().querySelector('.error').textContent, /no room for it, or it blocks the site's storage: nothing was changed/); assert.deepEqual(kept(), {}); } finally { localStorage.setItem = setItem; MD.ui.closeModals(); }
});

test('a paper copy restored, or removed, while another tab follows the same leader: that tab does not save its own over it before it hears of it, and one the browser cleared is kept again', async () => {
  const key = PP.key(S(1)), card = () => main.querySelectorAll('.card').find((x) => /^Paper copy/.test(x.textContent)).textContent, kept = () => (PP.load(S(1)) || {}).startedAt, start = async () => { main.querySelectorAll('button').find((x) => /^Start/.test(x.textContent)).click(); await settle(); };
  const { load } = PP; let looks = 0; PP.load = (sid) => { looks++; return load(sid); };   // (this tab looks into the storage when it saves, once a minute at least)
  const saves = async (n = 1) => { for (; n; n--) { looks = 0; for (let i = 0; i < 125 && !looks; i++) { mock.timers.tick(500); for (let k = 0; k < 4; k++) await new Promise((r) => setImmediate(r)); } assert.ok(looks, 'the page saves'); } };
  try {
    browser(); await visit('#/copytrade/sim?address=' + W(1) + '&sub=' + S(1)); await start(); await saves(2); const own = kept(), since = NOW - 5 * DAY; assert.ok(own >= NOW); assert.match(card(), /since 2026-12-24/);
    paper(1); assert.equal(kept(), since); await saves(); assert.equal(kept(), since, 'restored by another tab, no word of it here yet: it stays'); const { rev } = load(S(1)); tab.otherTab(key, load(S(1))); assert.match(card(), /since 2026-12-19/);
    const next = Object.assign(load(S(1)), { startedAt: since - DAY }); tab.store.set(key, JSON.stringify(next)); await saves(); assert.equal(kept(), since - DAY, 'another one right after'); tab.otherTab(key, next); assert.match(card(), /since 2026-12-18/); await saves(2); assert.equal(kept(), since - DAY, 'followed on from there'); assert.ok(load(S(1)).rev > rev);
    tab.store.delete(key); await saves(); assert.equal(kept(), undefined, 'removed there'); tab.otherTab(key); assert.match(card(), /Start following/); await settle(20); assert.equal(kept(), undefined, 'and it stays away');
    await start(); await saves(2); const again = kept(); tab.store.delete(key); await saves(); await settle(); assert.equal(kept(), again, 'no word at all: nobody removed it');
  } finally { PP.load = load; }
});

test('a paper copy has the live prices while its tab is hidden too: it goes on following there', async () => {
  const { ws } = MD.api, { subscribe } = ws, prices = []; ws.subscribe = function (type, id, f, o) { if (type === 'Ticker') prices.push(!!o && o.unseen); return subscribe.call(this, type, id, f, o); };
  try { browser(); await visit('#/copytrade/sim?address=' + W(1) + '&sub=' + S(1)); main.querySelectorAll('button').find((x) => /^Start/.test(x.textContent)).click(); await settle(); assert.ok(prices.length); assert.ok(prices.every((unseen) => unseen === true)); } finally { ws.subscribe = subscribe; }
});

test('the browser is asked to keep the storage when something of worth goes into it, once a week at most, and never by opening a page', async () => {
  let asked = 0, granted = false; Object.defineProperty(globalThis.navigator, 'storage', { configurable: true, value: { persisted: async () => granted, persist: async () => { asked++; return granted; } } });
  const does = async (what, f) => { tab.store.delete('md.keep'); asked = 0; await f(); await settle(1); assert.equal(asked, 1, what); };
  try {
    browser(); for (const hash of ['#/', '#/favorites', '#/copytrade', '#/copytrade/sim?address=' + W(1) + '&sub=' + S(1)]) await visit(hash); assert.equal(asked, 0, 'pages opened');
    const start = main.querySelectorAll('button').find((x) => /^Start/.test(x.textContent)); assert.ok(start, 'the button that starts a paper copy');
    await does('a paper copy started', async () => { start.click(); await settle(); }); assert.ok(PP.load(S(1)));
    await does('a favorite', () => star(1)); await does('a followed leader', () => leader(2));
    star(3); await settle(1); assert.equal(asked, 1, 'again within the week: not asked'); tab.store.set('md.keep', JSON.stringify(Date.now() - 8 * DAY)); star(4); await settle(1); assert.equal(asked, 2, 'a week later it is'); granted = true; tab.store.delete('md.keep'); star(5); await settle(1); assert.equal(asked, 2, 'kept already');
  } finally { delete globalThis.navigator.storage; }
  browser(); star(1); await settle(1); assert.equal(U.favorites.list().length, 1, 'a browser that knows no such thing');
});

test('where something is entered the page says that this browser alone has it, and leads to the copy', async () => {
  browser(); leader(2); const link = () => main.querySelectorAll('a[href="#/favorites?at=copy"]').map((a) => a.parentNode.textContent);
  await visit('#/copytrade'); assert.equal(link().length, 1); assert.match(link()[0], /are in this browser only: save a copy\./);
  await visit('#/copytrade/sim?address=' + W(1) + '&sub=' + S(1)); assert.equal(link().length, 1); assert.match(link()[0], /The browser may delete it \(Safari does after seven days without a visit\): save a copy\./);
  main.querySelectorAll('button').find((x) => /^Start/.test(x.textContent)).click(); await settle(); assert.equal(link().length, 1); assert.match(link()[0], /in this browser only: save a copy\./);
});
