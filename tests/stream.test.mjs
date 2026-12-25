// The site's socket client (A.ws in js/api.js), which the dashboard, the account's Live tab and the leader alerts share:
// what it subscribes to, what it does when the server drops it, and when it stops. Against a stand-in server and clock.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { load } from './_load.mjs';

const A = load(['js/util.js', 'js/api.js']).api;
const page = {}, on = (o) => (type, fn) => { o[type] = fn; };
globalThis.document = { visibilityState: 'visible', addEventListener: on(page) }; globalThis.addEventListener = on(page);

/** mode: 'accept' (opens and stays), 'drop' (opens, then closes at once), 'refuse' (never opens) */
const server = { mode: 'accept', socks: [] };
globalThis.WebSocket = class {
  constructor(url) {
    this.url = url; this.readyState = 0; this.sent = []; this.at = Date.now(); server.socks.push(this);
    setTimeout(() => {
      if (this.readyState !== 0) return;
      if (server.mode === 'refuse') return this.drop();
      this.readyState = 1; this.onopen(); if (server.mode === 'drop') setTimeout(() => this.drop(), 5);
    }, 20);
  }
  send(s) { this.sent.push(JSON.parse(s)); }
  say(m) { this.onmessage({ data: typeof m === 'string' ? m : JSON.stringify(m) }); }
  drop() { this.readyState = 3; this.onclose(); }
  close() { if (this.readyState < 2) { this.readyState = 2; setTimeout(() => this.drop(), 5); } }
};
const last = () => server.socks[server.socks.length - 1], asked = (s, event = 'subscribe') => s.sent.filter((m) => m.event === event).map((m) => m.data.type + ' ' + (m.data.symbol || m.data.subaccountId));

/** a fresh client on a stand-in clock (Date and the timers; chance is fixed at none unless given) */
function stream(fn, chance = 0) {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1e12 }); const rnd = Math.random; Math.random = () => chance;
  Object.assign(server, { mode: 'accept', socks: [] }); const ws = Object.assign(Object.create(null), A.ws, { sock: null, status: 'closed', subs: new Map(), handlers: new Map(), statusFns: new Set(), retry: 0, idleT: null, watchT: null });
  // in small steps: a timer set by another one must fall due at its own time, not at the end of the tick
  try { fn(ws, (ms) => { for (let left = ms; left > 0; left -= 5) mock.timers.tick(Math.min(5, left)); }); } finally { mock.timers.reset(); Math.random = rnd; }
}

test('one subscription per stream, whatever the readers; a message reaches its readers only; the last one out unsubscribes', () => stream((ws, tick) => {
  const got = []; const off1 = ws.subscribe('Ticker', 'BTCUSD', (m) => got.push('a' + m.data.x)), off2 = ws.subscribe('Ticker', 'BTCUSD', (m) => got.push('b' + m.data.x)); ws.subscribe('OrderFill', 'sid-1', () => got.push('fill'));
  assert.equal(server.socks.length, 1); assert.deepEqual(last().sent, [], 'nothing is sent before the socket is open');
  tick(20); assert.equal(ws.status, 'open'); assert.deepEqual(asked(last()), ['Ticker BTCUSD', 'OrderFill sid-1']);
  last().say({ e: 'Ticker', data: { s: 'BTCUSD', x: 1 } }); last().say({ e: 'Ticker', data: { s: 'ETHUSD', x: 2 } }); last().say({ e: 'OrderFill', data: { sid: 'sid-2' } }); last().say('not json');
  assert.deepEqual(got, ['a1', 'b1']);
  off1(); last().say({ e: 'Ticker', data: { s: 'BTCUSD', x: 3 } }); assert.deepEqual(got, ['a1', 'b1', 'b3']); assert.deepEqual(asked(last(), 'unsubscribe'), []);
  off2(); assert.deepEqual(asked(last(), 'unsubscribe'), ['Ticker BTCUSD']);
}));

test('after a drop every stream is asked for again, and a late word from the old socket changes nothing', () => stream((ws, tick) => {
  const said = []; ws.onStatus((s) => said.push(s)); let n = 0; ws.subscribe('Ticker', 'BTCUSD', () => n++); ws.subscribe('OrderFill', 'sid-1', () => {});
  tick(20); const old = last(); old.say({ e: 'Ticker', data: { s: 'BTCUSD' } }); old.drop(); assert.equal(ws.status, 'closed');
  tick(520); assert.equal(server.socks.length, 2); assert.equal(ws.status, 'open'); assert.deepEqual(asked(last()), ['Ticker BTCUSD', 'OrderFill sid-1']);
  old.say({ e: 'Ticker', data: { s: 'BTCUSD' } }); old.onclose(); assert.equal(n, 1); assert.equal(ws.status, 'open');
  assert.deepEqual(said, ['closed', 'connecting', 'open', 'closed', 'connecting', 'open']);
}));

test('a server that accepts and then closes is asked no more often than one that refuses, and the wait grows to 15 s', () => {
  const connects = (mode, chance) => { let at; stream((ws, tick) => { server.mode = mode; ws.subscribe('Ticker', 'BTCUSD', () => {}); tick(600000); at = server.socks.map((s) => s.at); }, chance); return at; };
  const drop = connects('drop'), refuse = connects('refuse');
  assert.ok(drop.length <= 45 && refuse.length <= 45, drop.length + ' and ' + refuse.length + ' connections in ten minutes');
  const waits = drop.slice(1).map((x, i) => x - drop[i]); assert.ok(waits[0] < 600 && waits[5] > 15000 && waits[waits.length - 1] < 15100, waits.join(' '));
  assert.ok(connects('drop', 0.99).length < drop.length, 'chance makes a wait longer, never shorter');
});

test('the short wait returns after 30 s open, not after a first message: a server that sends one and closes was asked every second, for good', () => {
  const waitAfter = (life) => { let w; stream((ws, tick) => { ws.subscribe('Ticker', 'BTCUSD', () => {}); ws.retry = 5; tick(20); life(last(), tick); const n = server.socks.length, t0 = Date.now(); last().drop(); while (server.socks.length === n) tick(5); w = Date.now() - t0; }); return w; };
  assert.ok(waitAfter((s, tick) => tick(1000)) >= 15000); assert.ok(waitAfter((s) => s.say({ e: 'pong' })) >= 15000);
  assert.ok(waitAfter((s) => s.say({ e: 'Ticker', data: { s: 'BTCUSD' } })) >= 15000);
  assert.ok(waitAfter((s, tick) => { for (let i = 0; i < 7; i++) { tick(5000); s.say({ e: 'pong' }); } }) <= 600);
});

test('nobody reads any more: the socket closes after 20 s and stays closed, also when the last reader left while it was waiting to return', () => {
  stream((ws, tick) => {
    const off = ws.subscribe('Ticker', 'BTCUSD', () => {}); tick(20); off(); tick(19000); assert.equal(ws.status, 'open', 'a page change keeps it'); tick(1100); assert.equal(ws.status, 'closed');
    tick(120000); assert.equal(server.socks.length, 1);
    ws.subscribe('Ticker', 'ETHUSD', () => {}); tick(20); assert.equal(ws.status, 'open'); assert.deepEqual(asked(last()), ['Ticker ETHUSD']);
  });
  stream((ws, tick) => { const off = ws.subscribe('Ticker', 'BTCUSD', () => {}); tick(20); last().drop(); off(); tick(120000); assert.equal(server.socks.length, 1); });
});

test('a refused stream is said in the console, and the others go on', () => stream((ws, tick) => {
  const w0 = console.warn, said = []; console.warn = (s) => said.push(s);
  try { let n = 0; ws.subscribe('Ticker', 'BTCUSD', () => n++); ws.subscribe('Ticker', 'NOPE', () => {}); tick(20); last().say({ ok: false, code: 'UNKNOWN_PRODUCT' }); last().say({ e: 'Ticker', data: { s: 'BTCUSD' } }); assert.equal(n, 1); assert.equal(said.length, 1); assert.match(said[0], /UNKNOWN_PRODUCT/); } finally { console.warn = w0; }
}));

/** the other end is gone without a word (a laptop that slept, a dropped network): nothing comes any more, and the browser
 *  reports the close of such a socket only when it has waited long enough for an answer (measured in Chrome: 60 s) */
const gone = (s) => { s.send = () => {}; s.close = () => { s.readyState = 2; }; };

test('a socket whose other end is gone is given up and replaced within half a minute: after an hour asleep, on a dropped network, when the tab is looked at again', () => {
  stream((ws, tick) => {
    let n = 0; ws.subscribe('Ticker', 'BTCUSD', () => n++); tick(20); last().say({ e: 'Ticker', data: { s: 'BTCUSD' } });
    gone(last()); mock.timers.setTime(Date.now() + 3600000);   // (asleep: the clock went on, no timer fired)
    tick(30000); assert.equal(server.socks.length, 2); assert.equal(ws.status, 'open'); assert.deepEqual(asked(last()), ['Ticker BTCUSD']); last().say({ e: 'Ticker', data: { s: 'BTCUSD' } }); assert.equal(n, 2);
  });
  stream((ws, tick) => { ws.subscribe('Ticker', 'BTCUSD', () => {}); tick(20); gone(last()); tick(10000); page.online(); assert.equal(ws.status, 'closed', 'said at once'); tick(1000); assert.equal(server.socks.length, 2); assert.equal(ws.status, 'open'); });
  stream((ws, tick) => { ws.subscribe('Ticker', 'BTCUSD', () => {}); tick(20); gone(last()); tick(12000); page.visibilitychange(); tick(6000); assert.equal(server.socks.length, 2); assert.equal(ws.status, 'open'); });
});

test('back online: a stream that is waiting to return does so at once', () => stream((ws, tick) => {
  server.mode = 'refuse'; ws.subscribe('Ticker', 'BTCUSD', () => {}); tick(60000); const n = server.socks.length; server.mode = 'accept'; assert.equal(ws.status, 'closed');
  page.online(); tick(20); assert.equal(server.socks.length, n + 1); assert.equal(ws.status, 'open'); tick(16000); assert.equal(server.socks.length, n + 1, 'the wait that was under way starts no second one');
}));

test('pages opened during an outage do not multiply the attempts', () => stream((ws, tick) => {
  server.mode = 'refuse'; ws.subscribe('Ticker', 'BTCUSD', () => {});
  for (let i = 0; i < 20; i++) { tick(7000); ws.subscribe('OrderFill', 'sid-' + i, () => {})(); }   // (a page subscribes, and is left)
  const n = server.socks.length; tick(600000); assert.ok(server.socks.length - n <= 41, server.socks.length - n + ' attempts in ten minutes');
}));
