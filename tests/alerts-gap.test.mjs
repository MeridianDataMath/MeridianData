// Leader alerts across gaps in the listening (js/copy/alerts.js): a dropped connection, a read that fails, a tab that
// closes, the next visit. What changed meanwhile is told once, marked as seen after a gap, and nothing is told on a guess.
// Against a stand-in exchange (its position records, its socket and their delays), a stand-in clock and several tabs.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { load } from './_load.mjs';

const U = load(['js/util.js']).util, MIN = 60000, HOUR = 60 * MIN;
globalThis.location = { origin: 'https://x', pathname: '/', hash: '' }; globalThis.document = { addEventListener() {} };
U.toast = () => {};
const PRODUCTS = { BTCUSD: { id: 'p-btc', ticker: 'BTCUSD', displayTicker: 'BTC', tickSize: '1' }, ETHUSD: { id: 'p-eth', ticker: 'ETHUSD', displayTicker: 'ETH', tickSize: '0.1' }, NEWUSD: { id: 'p-new', ticker: 'NEWUSD', displayTicker: 'NEW', tickSize: '0.1' } };
const L = { sid: 'leader-1', address: '0x' + 'ab'.repeat(20) };

/** Runs fn in a world of its own: w.tab() opens a tab of the site, w.trade() lets the leader trade, w.pass(ms) lets time go by */
async function world(fn) {
  const ctx = new AsyncLocalStorage(), tabs = [], store = new Map(), records = [], here = () => ctx.getStore();
  const w = { rest: 40, sock: 15, connect: 60, failing: false, reads: 0, seq: 0, tabs, store, records, unlisted: new Set(), quota: Infinity, notes: [] };
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: Date.UTC(2026, 11, 1) });
  // a timer belongs to the tab that set it, and dies with it
  const g = globalThis, real = {}; for (const k of ['setTimeout', 'setInterval']) { const f = real[k] = g[k]; g[k] = (cb, ms, ...a) => { const t = here(); return f(() => { if (t && t.held) t.held.push(() => ctx.run(t, () => cb(...a))); else if (!t || !t.dead) ctx.run(t, () => cb(...a)); }, ms); }; }
  g.addEventListener = (type, cb) => { const l = here().on; (l[type] || (l[type] = [])).push(cb); };
  const fire = (t, type, e) => ctx.run(t, () => { for (const cb of t.on[type] || []) cb(e); });
  const tell = (key, newValue) => { const from = here(); setTimeout(() => { for (const t of tabs) if (t !== from && !t.dead) fire(t, 'storage', { key, newValue }); }, 2); };
  g.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => { if (w.used() - (store.get(k) || '').length + String(v).length > w.quota) throw new Error('QuotaExceededError'); store.set(k, String(v)); tell(k, String(v)); }, removeItem: (k) => { store.delete(k); tell(k, null); } };
  w.used = () => [...store.values()].reduce((n, v) => n + v.length, 0);
  // every single telling, with the tab it came from (the notifications of the browser)
  g.Notification = class { static permission = 'granted'; constructor(title, o) { w.notes.push('tab ' + tabs.indexOf(here()) + ': ' + o.body.replace(/^\S+ /, '')); } };
  const later = (ms, v) => new Promise((r) => setTimeout(() => r(v), ms));
  // a read: on its way for half the delay, answered from the records of that moment, and back
  const read = async (rows) => { w.reads++; await later(w.rest / 2); if (w.failing) { await later(w.rest / 2); throw new Error('offline'); } const r = JSON.parse(JSON.stringify(rows())); return later(w.rest / 2, r); };
  globalThis.MD.api = {
    // (the markets are kept for five minutes, as in the site's client)
    BASE: 'b', ref: async () => { await later(5); if (!w.ref || Date.now() - w.ref.at > 5 * MIN) { const p = Object.values(PRODUCTS).filter((x) => !w.unlisted.has(x.ticker)); w.ref = { at: Date.now(), byTicker: Object.fromEntries(p.map((x) => [x.ticker, x])), byId: Object.fromEntries(p.map((x) => [x.id, x])) }; } return w.ref; },
    openPositions: () => read(() => records.filter((r) => Number(r.size) !== 0)), page: () => read(() => records.slice().sort((a, b) => b.createdAt - a.createdAt).slice(0, 50)),
    ws: {
      get status() { return here().now; },
      subscribe(type, id, cb) { const t = here(), s = t.subs[type] || (t.subs[type] = new Set()); s.add(cb); if (t.now === 'never') { t.say('connecting'); setTimeout(() => t.back(), w.connect); } return () => { s.delete(cb); }; },
      onStatus(cb) { const t = here(); t.status.push(cb); cb(t.now === 'never' ? 'closed' : t.now); return () => {}; },
    },
  };
  // a frozen tab (a laptop asleep, a tab the browser put to rest): its timers and its socket's messages wait for it
  w.freeze = (t) => { t.held = []; }; w.thaw = (t, first) => { const q = t.held; t.held = null; for (const f of first ? q.slice().sort((a, b) => !!b.msg - !!a.msg) : q) f(); };
  const bring = (type, m) => { for (const t of tabs) if (t.up && !t.dead) { const run = Object.assign(() => ctx.run(t, () => { for (const cb of t.subs[type] || []) cb(m); }), { msg: true }); t.due = Math.max(t.due || 0, Date.now() + w.sock); real.setTimeout(() => { if (t.held) t.held.push(run); else if (t.up && !t.dead) run(); }, t.due - Date.now()); } };
  w.tab = (o = {}) => {
    const t = { on: {}, subs: {}, status: [], now: 'never', up: false, dead: false }; tabs.push(t);
    t.say = (s) => { t.now = s; ctx.run(t, () => { for (const cb of t.status) cb(s); }); }; t.drop = () => { t.up = false; t.say('closed'); }; t.back = () => { t.up = true; t.say('open'); };
    t.close = () => { fire(t, 'pagehide', {}); t.dead = true; };
    t.do = (f) => ctx.run(t, () => f(t.AL)); ctx.run(t, () => { load(['js/copy/alerts.js']); t.AL = globalThis.MD.alerts; if (!o.asSite || t.AL.state().leaders.length) t.AL.start(); }); return t;   // (asSite: js/app.js starts them only when somebody is followed)
  };
  /** The leader trades (q signed); pieces: how many fills the order comes in. The socket's time is 1 ms before the record's, as on Meridian */
  w.trade = (ticker, q, px = 100, { pieces = 1, liquidated = false } = {}) => {
    const productId = PRODUCTS[ticker].id, now = U.now(), oid = 'o' + ++w.seq;
    for (let i = 0; i < pieces; i++) {
      let left = q / pieces; const t = now + i;
      setTimeout(() => {
        const add = (r, side, n) => { r['total' + side + 'Quantity'] = String(Number(r['total' + side + 'Quantity'] || 0) + n); r['total' + side + 'Notional'] = String(Number(r['total' + side + 'Notional'] || 0) + n * px); r.updatedAt = t + 1; };
        const r = records.find((x) => x.productId === productId && Number(x.size) !== 0), size = r ? Number(r.size) : 0;
        if (r && Math.sign(size) !== Math.sign(left)) { const n = Math.min(Math.abs(size), Math.abs(left)); r.size = String(Math.round((size + Math.sign(left) * n) * 1e6) / 1e6); add(r, 'Decrease', n); if (liquidated) r.isLiquidated = true; left = Math.round((left - Math.sign(left) * n) * 1e6) / 1e6; }
        else if (r) { r.size = String(Math.round((size + left) * 1e6) / 1e6); add(r, 'Increase', Math.abs(left)); left = 0; }
        if (left) { const n = { id: 'r' + ++w.seq, productId, side: left < 0 ? 1 : 0, size: String(left), createdAt: t + 1, updatedAt: t + 1 }; add(n, 'Increase', Math.abs(left)); records.push(n); }
        const m = { e: 'OrderFill', data: { t, d: [{ id: 'f' + ++w.seq, oid, s: ticker, sid: L.sid, sd: q > 0 ? 0 : 1, sz: String(Math.abs(q / pieces)), px: String(px), t }] } };
        bring('OrderFill', m);
      }, i);
    }
  };
  w.liquidation = (ticker, sz, px) => { const m = { e: 'SubaccountLiquidation', data: { t: Date.now(), d: [{ s: ticker, sz: String(sz), px: String(px) }] } }; for (const tab of tabs) if (tab.up && !tab.dead) ctx.run(tab, () => { for (const cb of tab.subs.SubaccountLiquidation || []) cb(m); }); };
  /** The leader is liquidated: the whole position goes, its record says so, and the event comes by the socket (no order fill does) */
  w.liquidate = (ticker, px = 100) => { const r = records.find((x) => x.productId === PRODUCTS[ticker].id && Number(x.size) !== 0); if (!r) return; const size = Number(r.size), n = Math.abs(size), t = Date.now(); Object.assign(r, { size: '0', isLiquidated: true, updatedAt: t + 1, totalDecreaseQuantity: String(Number(r.totalDecreaseQuantity || 0) + n), totalDecreaseNotional: String(Number(r.totalDecreaseNotional || 0) + n * px) }); bring('SubaccountLiquidation', { e: 'SubaccountLiquidation', data: { t, d: [{ s: ticker, sz: String(size), px: String(px) }] } }); };
  // (in fine steps while things happen, in coarse ones through a long wait)
  w.pass = async (ms) => { for (let t = 0; t < ms;) { const step = Math.min(ms - t, ms > 5 * MIN ? 1000 : t < 6000 ? 5 : 50); mock.timers.tick(step); t += step; await new Promise((r) => setImmediate(r)); } };
  w.size = (ticker) => { const r = records.find((x) => x.productId === PRODUCTS[ticker].id && Number(x.size) !== 0); return r ? Number(r.size) : 0; };
  /** what was told so far, oldest first */
  w.told = () => ((JSON.parse(store.get('md.alerts.v1') || '{}').history) || []).slice().reverse();
  w.lines = () => w.told().map((a) => a.msg.replace(/^\S+ /, ''));
  w.all = (t) => t.do((AL) => { Object.assign(AL.state().events, { add: true, reduce: true }); AL.save(); });
  try { return await fn(w); } finally { mock.timers.reset(); Object.assign(g, { setTimeout, setInterval }); delete globalThis.MD.alerts; delete g.Notification; }
}

test('the first read of the positions fails: a close is not told as "opened a SHORT", and the leader is tried again', () => world(async (w) => {
  w.trade('BTCUSD', 10); await w.pass(1000);
  const t = w.tab(); w.failing = true; t.do((AL) => AL.follow(L)); await w.pass(1000);
  assert.equal(t.do((AL) => AL.waiting()), 1, 'the card says it is not connected yet');
  w.trade('BTCUSD', -10); await w.pass(4000); assert.deepEqual(w.lines(), []);
  w.failing = false; await w.pass(20000); assert.equal(t.do((AL) => AL.waiting()), 0);
  w.trade('BTCUSD', 5); await w.pass(4000); assert.deepEqual(w.lines(), ['opened a LONG on BTC · $500 @ 100']);
}));

test('the first read after following is where it starts from: nothing of it is told', () => world(async (w) => {
  w.trade('BTCUSD', 10); w.trade('ETHUSD', -3); await w.pass(1000);
  const t = w.tab(); t.do((AL) => AL.follow(L)); await w.pass(5000); assert.deepEqual(w.lines(), []);
  w.trade('BTCUSD', -10, 120); await w.pass(4000); assert.deepEqual(w.lines(), ['closed a LONG on BTC · $1,200 @ 120']);
}));

test('what a leader did while the connection was down is told once, marked as seen after a gap', () => world(async (w) => {
  w.trade('BTCUSD', 10, 100); w.trade('ETHUSD', 4, 50); await w.pass(1000);
  const t = w.tab(); t.do((AL) => AL.follow(L)); await w.pass(5000);
  t.drop(); await w.pass(10000); w.trade('BTCUSD', -10, 90); await w.pass(5000); const at = Date.now(); w.trade('ETHUSD', -10, 60); await w.pass(60000); t.back(); await w.pass(10000);
  assert.deepEqual(w.lines(), ['closed a LONG on BTC · $900 · seen after a gap', 'reversed into a SHORT on ETH · $600 · seen after a gap']);
  const [a, b] = w.told(); assert.ok(a.gap && b.gap && !a.px); assert.equal(b.t, at + 1, 'dated at the trade, not at the return');
  // and the book is right again: the next order is classified against it, and is an ordinary alert
  w.trade('ETHUSD', 6, 60); await w.pass(4000); assert.equal(w.lines()[2], 'closed a SHORT on ETH · $360 @ 60.0'); assert.equal(w.told()[2].gap, undefined);
  t.drop(); await w.pass(1000); t.back(); await w.pass(21 * MIN); assert.equal(w.told().length, 3, 'a gap without a trade, and the resyncs, say nothing');
}));

test('a liquidation in the gap is told as one, and one heard live is not told again', () => world(async (w) => {
  w.trade('BTCUSD', 10, 100); w.trade('ETHUSD', -4, 50); await w.pass(1000);
  const t = w.tab(); t.do((AL) => AL.follow(L)); await w.pass(5000);
  t.drop(); w.trade('BTCUSD', -10, 80, { liquidated: true }); await w.pass(1000); t.back(); await w.pass(10000);
  assert.deepEqual(w.lines(), ['was liquidated on BTC · $800 · seen after a gap']); assert.equal(w.told()[0].side, 'LONG');
  t.up = false; w.trade('ETHUSD', 4, 70, { liquidated: true }); await w.pass(5); t.up = true; w.liquidation('ETHUSD', -4, 70); await w.pass(11 * MIN);   // (the record changes, the event comes, no fill does)
  assert.deepEqual(w.lines().slice(1), ['was liquidated on ETH · $280']);
}));

const gapLines = (list) => list.map((x) => x + ' · seen after a gap');

test('a gap is told by the positions themselves: one closed or liquidated in it is said, whatever was opened since', async () => {
  const liq = { liquidated: true };
  for (const [what, trades, want] of [
    ['closed, then a larger one', [[-10, 110], [12, 120]], ['closed a LONG on BTC · $1,100', 'opened a LONG on BTC · $1,440']],
    ['closed, then one of the same size', [[-10, 110], [10, 120]], ['closed a LONG on BTC · $1,100', 'opened a LONG on BTC · $1,200']],
    ['liquidated, then a smaller one', [[-10, 80, liq], [3, 82]], ['was liquidated on BTC · $800', 'opened a LONG on BTC · $246']],
    ['liquidated, then the other way', [[-10, 80, liq], [-3, 82]], ['was liquidated on BTC · $800', 'opened a SHORT on BTC · $246']],
    ['liquidated, then one opened and closed', [[-10, 80, liq], [-3, 82], [3, 81]], ['was liquidated on BTC · $800']],
    ['closed, and only the next one liquidated', [[-10, 130], [-3, 130], [3, 150, liq]], ['closed a LONG on BTC · $1,300', 'was liquidated on BTC']],
    ['turned round in one order', [[-15, 110]], ['reversed into a SHORT on BTC · $1,650']],
    ['added to and reduced again', [[5, 110], [-5, 110]], []],
  ]) await world(async (w) => {
    w.trade('BTCUSD', 10, 100); await w.pass(1000); const t = w.tab(); t.do((AL) => AL.follow(L)); w.all(t); await w.pass(5000);
    t.drop(); for (const [q, px, o] of trades) { await w.pass(MIN); w.trade('BTCUSD', q, px, o); } await w.pass(MIN); t.back(); await w.pass(10000);
    assert.deepEqual(w.lines(), gapLines(want), what); await w.pass(21 * MIN); assert.equal(w.told().length, want.length, what + ': and once');
  });
  await world(async (w) => {   // nothing held before
    const t = w.tab(); t.do((AL) => AL.follow(L)); await w.pass(5000); t.drop(); await w.pass(MIN); w.trade('BTCUSD', 5, 100); await w.pass(MIN); w.trade('BTCUSD', -5, 80, liq); await w.pass(MIN); t.back(); await w.pass(10000);
    assert.deepEqual(w.lines(), gapLines(['was liquidated on BTC'])); assert.equal(w.told()[0].side, 'LONG');
  });
});

test('a liquidation is told once and as one, also beside an order still being gathered, while the positions are read, and before a gap', async () => {
  const held = async (w) => { w.trade('BTCUSD', 10, 100); await w.pass(1000); const t = w.tab(); t.do((AL) => AL.follow(L)); w.all(t); await w.pass(5000); return t; };
  await world(async (w) => { await held(w); w.trade('BTCUSD', 5, 90); await w.pass(1000); w.liquidate('BTCUSD', 80); await w.pass(12 * MIN); assert.deepEqual(w.lines(), ['added to a LONG on BTC · $450 @ 90', 'was liquidated on BTC · $1,200']); });
  await world(async (w) => { const t = await held(w); t.drop(); await w.pass(5000); w.rest = 2500; t.back(); await w.pass(200); w.trade('BTCUSD', 5, 90); await w.pass(500); w.liquidate('BTCUSD', 80); await w.pass(12 * MIN); assert.deepEqual(w.lines(), ['was liquidated on BTC · $1,200']); });
  await world(async (w) => { const t = await held(w); w.liquidate('BTCUSD', 80); await w.pass(5000); t.drop(); await w.pass(5000); w.trade('BTCUSD', 5, 81); await w.pass(5000); t.back(); await w.pass(12 * MIN); assert.deepEqual(w.lines(), ['was liquidated on BTC · $800', 'opened a LONG on BTC · $405 · seen after a gap']); });
  // one tab slept, another took over and told it: the first wakes up with the event still in its socket
  await world(async (w) => { const a = await held(w); w.tab(); await w.pass(5000); w.freeze(a); await w.pass(3 * MIN); w.liquidate('BTCUSD', 80); await w.pass(3000); w.thaw(a, 'the socket first'); await w.pass(20000); assert.deepEqual(w.notes, ['tab 1: was liquidated on BTC · $800']); });
});

test('orders of one market are told in the order they began, also when they waited for a read', () => world(async (w) => {
  const t = w.tab(); t.do((AL) => AL.follow(L)); w.all(t); await w.pass(5000); t.drop(); await w.pass(5000); w.rest = 4200; t.back(); await w.pass(100);
  w.trade('BTCUSD', 6, 100, { pieces: 3 }); await w.pass(1300); w.trade('BTCUSD', -6, 101); await w.pass(15000);
  assert.deepEqual(w.lines(), ['opened a LONG on BTC · $600 @ 100', 'closed a LONG on BTC · $606 @ 101']);
}));

test('a position older than the fifty newest: an order that closes it at the return is one close', () => world(async (w) => {
  w.trade('BTCUSD', 10, 100); await w.pass(1000); w.records[0].createdAt -= 30 * 24 * HOUR; for (let i = 0; i < 60; i++) w.records.push({ id: 'z' + i, productId: 'p-eth', side: 0, size: '0', createdAt: Date.now() - i - 1, updatedAt: Date.now() - i - 1 });
  const t = w.tab(); t.do((AL) => AL.follow(L)); await w.pass(5000); t.drop(); await w.pass(5000); w.rest = 1500; t.back(); await w.pass(100); w.trade('BTCUSD', -10, 90); await w.pass(12 * MIN);
  assert.deepEqual(w.lines(), ['closed a LONG on BTC · $900 @ 90']);
}));

test('a market listed a moment ago: a position opened there in a gap is told once its name is known', () => world(async (w) => {
  w.unlisted.add('NEWUSD'); const t = w.tab(); t.do((AL) => AL.follow(L)); await w.pass(5000); t.drop(); await w.pass(MIN);
  w.unlisted.clear(); w.trade('NEWUSD', 5, 10); await w.pass(2000); t.back(); await w.pass(25 * MIN); assert.deepEqual(w.lines(), ['opened a LONG on NEW · $50 · seen after a gap']);
}));

test('a tab opened before anybody was followed: it takes over when the other one closes, and does not wipe its list', () => world(async (w) => {
  w.trade('BTCUSD', 10, 100); await w.pass(1000); const a = w.tab({ asSite: true }), b = w.tab({ asSite: true }); await w.pass(100);
  b.do((AL) => AL.follow(L)); await w.pass(5000); a.do((AL) => AL.follow({ sid: 'leader-2', address: '0x' + 'cd'.repeat(20) })); await w.pass(1000);
  assert.deepEqual(JSON.parse(w.store.get('md.alerts.v1')).leaders.map((l) => l.sid).sort(), ['leader-1', 'leader-2']);
  b.close(); await w.pass(5000); assert.equal(a.do((AL) => AL.isOwner()), true); w.trade('BTCUSD', -10, 90); await w.pass(5000); assert.ok(w.notes.includes('tab 0: closed a LONG on BTC · $900 @ 90'), w.notes.join('\n'));
}));

test('a claim dated ahead (the clock was fast, and has been set right) does not keep the others silent', () => world(async (w) => {
  w.trade('BTCUSD', 10, 100); await w.pass(1000); const a = w.tab(); a.do((AL) => AL.follow(L)); const b = w.tab(); await w.pass(5000);
  a.dead = true; w.store.set('md.alerts.owner', JSON.stringify({ id: 'gone', t: Date.now() + 2 * HOUR })); await w.pass(20000);
  assert.equal(b.do((AL) => AL.isOwner()), true); w.trade('BTCUSD', -10, 90); await w.pass(5000); assert.deepEqual(w.lines(), ['closed a LONG on BTC · $900 @ 90']);
}));

test('no room left in the browser\'s storage: nothing is told twice, and one tab listens', async () => {
  await world(async (w) => {   // full after the start: the changes told do not come again at every visit
    let t = w.tab(); t.do((AL) => AL.follow(L)); await w.pass(5000);
    w.quota = w.used(); w.trade('ETHUSD', 7, 50); await w.pass(5000); assert.equal(t.do((AL) => AL.isFollowed(L.sid)), true);
    for (let i = 0; i < 2; i++) { t.close(); await w.pass(HOUR); t = w.tab(); await w.pass(20000); assert.equal(t.do((AL) => AL.isFollowed(L.sid)), true); }
    assert.deepEqual(w.notes, ['tab 0: opened a LONG on ETH · $350 @ 50.0']);
  });
  await world(async (w) => {   // no room for a tab's claim to be the one that listens
    w.trade('BTCUSD', 10, 100); await w.pass(1000); const a = w.tab(); a.do((AL) => AL.follow(L)); await w.pass(5000); a.close(); await w.pass(1000);
    w.quota = w.used(); w.tab(); w.tab(); await w.pass(20000); w.trade('BTCUSD', -10, 90); await w.pass(5000); assert.deepEqual(w.notes, ['tab 1: closed a LONG on BTC · $900 @ 90']);
  });
  await world(async (w) => { w.quota = 0; const t = w.tab(); t.do((AL) => AL.follow(L)); await w.pass(5000); w.trade('BTCUSD', 5, 100); await w.pass(5000); assert.deepEqual(w.notes, ['tab 0: opened a LONG on BTC · $500 @ 100'], 'told all the same'); });   // blocked
});

test('what the browser could store is known to the page: everything, a log cut short, nothing', async () => {
  await world(async (w) => {
    const t = w.tab(), room = () => t.do((AL) => AL.room()); t.do((AL) => AL.follow(L)); await w.pass(5000); assert.equal(room(), '');
    w.quota = w.used(); w.trade('ETHUSD', 7, 50); await w.pass(5000); assert.equal(room(), 'short'); w.quota = Infinity; w.trade('ETHUSD', -7, 50); await w.pass(5000); assert.equal(room(), '');
  });
  await world(async (w) => { w.quota = 0; const t = w.tab(); t.do((AL) => AL.follow(L)); await w.pass(5000); assert.equal(t.do((AL) => AL.room()), 'none'); });
});

test('a trade in the very moment of the return is told once, whichever way it arrives, and an order in pieces stays one', async () => {
  for (const rest of [20, 400, 3000]) for (const sock of [2, 300]) for (const wait of [0, 10, 25, 35, 1500]) for (const pieces of [1, 4]) await world(async (w) => {
    w.trade('BTCUSD', 8, 100); await w.pass(100); const t = w.tab(); t.do((AL) => AL.follow(L)); await w.pass(1000); Object.assign(w, { rest, sock });
    t.drop(); await w.pass(1000); t.back(); if (wait) await w.pass(wait); w.trade('BTCUSD', -8, 100, { pieces }); await w.pass(25000);
    const told = w.told(), how = `read ${rest} ms, socket ${sock} ms, ${wait} ms after the return, ${pieces} fills: ${w.lines().join(' | ')}`;
    assert.equal(U.sum(told, (a) => a.qty), 8, how); assert.ok(told.length === 1 && told[0].kind === 'close', how);
  });
});

test('another tab takes over: it tells what happened in between, and nothing the first one told already', () => world(async (w) => {
  w.trade('BTCUSD', 10, 100); await w.pass(1000);
  const a = w.tab(); a.do((AL) => AL.follow(L)); await w.pass(3000); const b = w.tab(); await w.pass(3000);
  assert.deepEqual([a.do((AL) => AL.isOwner()), b.do((AL) => AL.isOwner())], [true, false]);
  w.trade('ETHUSD', 2, 50); await w.pass(5000); assert.equal(w.lines().length, 1);
  w.trade('BTCUSD', -10, 100); await w.pass(200); a.close(); await w.pass(15000);   // (heard by the first tab, but not told yet)
  assert.equal(b.do((AL) => AL.isOwner()), true); assert.deepEqual(w.lines(), ['opened a LONG on ETH · $100 @ 50.0', 'closed a LONG on BTC · $1,000 · seen after a gap']);
  w.trade('ETHUSD', -2, 55); await w.pass(5000); assert.equal(w.lines()[2], 'closed a LONG on ETH · $110 @ 55.0');
}));

test('the other open tabs show an alert too, also on a device whose clock is hours off', () => world(async (w) => {
  const said = [], toast = U.toast; U.toast = (m) => said.push(m); U.clockSkew = -3 * HOUR;
  try {
    const a = w.tab(); w.tab(); await w.pass(500); a.do((AL) => AL.follow(L)); await w.pass(3000);
    w.trade('BTCUSD', 5); await w.pass(4000); assert.equal(said.length, 2, 'one in each tab'); assert.equal(said[0], said[1]);
  } finally { U.toast = toast; U.clockSkew = 0; }
}));

test('two tabs that open at the same moment tell a gap once', () => world(async (w) => {
  w.trade('BTCUSD', 10, 100); await w.pass(1000); const a = w.tab(); a.do((AL) => AL.follow(L)); await w.pass(5000); a.close();
  w.trade('BTCUSD', -10, 100); await w.pass(HOUR); const get = localStorage.getItem; localStorage.getItem = (k) => (k === 'md.alerts.owner' ? null : get(k));   // (neither sees the other's claim yet)
  w.tab(); w.tab(); localStorage.getItem = get; await w.pass(20000);
  assert.deepEqual(w.lines(), ['closed a LONG on BTC · $1,000 · seen after a gap']); assert.equal(w.tabs.filter((t) => !t.dead && t.do((AL) => AL.isOwner())).length, 1);
}));

test('the next visit within a day tells what changed since the last one; a later one starts afresh; so does following anew', () => world(async (w) => {
  w.trade('BTCUSD', 10, 100); await w.pass(1000); let t = w.tab(); t.do((AL) => AL.follow(L)); await w.pass(5000);
  t.close(); w.trade('BTCUSD', -10, 100); await w.pass(8 * HOUR); t = w.tab(); await w.pass(10000); assert.deepEqual(w.lines(), ['closed a LONG on BTC · $1,000 · seen after a gap']);
  t.close(); w.trade('BTCUSD', 3, 100); await w.pass(25 * HOUR); t = w.tab(); await w.pass(10000); assert.equal(w.lines().length, 1);
  t.do((AL) => AL.unfollow(L.sid)); await w.pass(1000); w.trade('BTCUSD', 3, 100); await w.pass(1000); t.do((AL) => AL.follow(L)); await w.pass(10000); assert.equal(w.lines().length, 1);
  w.trade('BTCUSD', -6, 100); await w.pass(5000); assert.equal(w.lines()[1], 'closed a LONG on BTC · $600 @ 100');
}));

test('a read that fails after a reconnect: the leader waits for a retry, and the gap is told when it succeeds', () => world(async (w) => {
  w.trade('BTCUSD', 10, 100); await w.pass(1000); const t = w.tab(); t.do((AL) => AL.follow(L)); await w.pass(5000);
  t.drop(); w.trade('BTCUSD', -10, 100); await w.pass(2000); w.failing = true; t.back(); await w.pass(1000);
  assert.equal(t.do((AL) => AL.waiting()), 1); w.trade('BTCUSD', -2, 100); await w.pass(4000); assert.deepEqual(w.lines(), [], 'no guess against the book before the gap');
  w.failing = false; await w.pass(30000); assert.equal(t.do((AL) => AL.waiting()), 0); assert.deepEqual(w.lines(), ['reversed into a SHORT on BTC · $1,200 · seen after a gap']);
}));

test('a resync that fails changes nothing: the live fills go on being told', () => world(async (w) => {
  w.trade('BTCUSD', 10, 100); await w.pass(1000); const t = w.tab(); t.do((AL) => AL.follow(L)); await w.pass(5000);
  w.failing = true; await w.pass(10 * MIN); assert.equal(t.do((AL) => AL.waiting()), 0); w.trade('BTCUSD', -10, 100); await w.pass(4000); assert.deepEqual(w.lines(), ['closed a LONG on BTC · $1,000 @ 100']);
}));

test('whatever happens, the changes told add up to the position held, each of them once', async () => {
  for (let seed = 1; seed <= 60; seed++) await world(async (w) => {   // (the last twenty with liquidations)
    let s = seed * 7919; const rnd = () => { s = (s + 0x6d2b79f5) | 0; let x = Math.imul(s ^ (s >>> 15), 1 | s); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; }, pick = (a) => a[Math.floor(rnd() * a.length)];
    w.trade('BTCUSD', pick([-6, 6, 9])); await w.pass(100); const start = { BTC: w.size('BTCUSD'), ETH: 0 }; let t = w.tab(); w.all(t); t.do((AL) => AL.follow(L)); await w.pass(5000);
    for (let i = 0; i < 30; i++) {
      Object.assign(w, { rest: pick([20, 60, 300, 2000]), sock: pick([2, 15, 120]), connect: pick([30, 200, 5000]) }); const x = rnd();
      if (seed > 40 && x < 0.1) { w.liquidate(pick(['BTCUSD', 'ETHUSD'])); await w.pass(20); } else if (x < 0.55) w.trade(pick(['BTCUSD', 'ETHUSD']), pick([-6, -3, -1.5, 1.5, 3, 6]) / pick([1, 10]), 100, { pieces: pick([1, 1, 3]) });
      else if (x < 0.7) { if (t.up) t.drop(); } else if (x < 0.88) { if (!t.up) t.back(); } else if (x < 0.94) w.failing = !w.failing; else { t.close(); await w.pass(pick([10, 3000])); t = w.tab(); }
      await w.pass(pick([0, 5, 20, 100, 1200, 4000]));
    }
    w.failing = false; if (!t.up) t.back(); await w.pass((seed > 40 ? 11 : 6) * MIN);
    const told = w.told(), at = { ...start }; assert.equal(told.filter((a) => a.kind === 'liq').length, w.records.filter((r) => r.isLiquidated).length, `run ${seed}: every liquidation once\n` + w.lines().join('\n'));
    // (one heard live while the positions were being read is told at once, before what the gap held: such a market is not added up)
    for (const m of ['BTC', 'ETH']) if (told.some((a, i) => a.gap && a.ticker === m && told.slice(0, i).some((q) => q.kind === 'liq' && !q.gap && q.ticker === m && q.t >= a.t - 1))) delete at[m];
    for (const a of told) {
      if (!(a.ticker in at) || (a.kind === 'liq' && !a.notional)) continue;   // (opened and liquidated within the gap: it changes nothing held)
      const prev = at[a.ticker], next = a.kind === 'liq' ? 0 : Math.round((prev + a.qty * (a.side === 'LONG' ? 1 : -1) * (a.kind === 'close' || a.kind === 'reduce' ? -1 : 1)) * 1e6) / 1e6 || 0; at[a.ticker] = next; if (a.kind === 'liq') continue;
      const kind = !prev ? 'open' : !next ? 'close' : prev * next < 0 ? 'reverse' : Math.abs(next) > Math.abs(prev) ? 'add' : 'reduce'; assert.equal(a.kind, kind, `run ${seed}: ${prev} to ${next} was told as ${a.kind}\n` + w.lines().join('\n'));
    }
    assert.deepEqual(at, Object.fromEntries(Object.keys(at).map((m) => [m, w.size(m + 'USD')])), `run ${seed}\n` + w.lines().join('\n'));
  });
});

test('"Only orders of at least": a smaller one is not told, a larger one is', () => world(async (w) => {
  const t = w.tab(); t.do((AL) => { AL.follow(L); AL.state().minNotional = 500; AL.save(); }); await w.pass(5000);
  w.trade('BTCUSD', 4); await w.pass(4000); assert.deepEqual(w.lines(), []); w.trade('ETHUSD', 6); await w.pass(4000); assert.deepEqual(w.lines(), ['opened a LONG on ETH · $600 @ 100.0']);
}));

test('a tab that has been silent for a minute still does the listening: its timers may run once a minute; after two another takes over', () => world(async (w) => {
  const a = w.tab(); a.do((AL) => AL.follow(L)); await w.pass(5000); const b = w.tab(); await w.pass(1000); assert.deepEqual([a, b].map((t) => t.do((AL) => AL.isOwner())), [true, false]);
  w.freeze(a); await w.pass(MIN); assert.equal(b.do((AL) => AL.isOwner()), false, 'a minute'); await w.pass(MIN); assert.equal(b.do((AL) => AL.isOwner()), true, 'two');
}));
