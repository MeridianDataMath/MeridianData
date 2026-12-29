// A stand-in for the exchange, for tests/agent-run.test.mjs: the real copy agent runs against it in a process of its own. One
// market (SOL-USD), our account and a leader's; every order is filled at once where its limit reaches the book. The clock is
// its own too: it jumps from one timer to the next, so an hour passes in a moment and always in the same order.
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const realTimeout = globalThis.setTimeout, realImmediate = globalThis.setImmediate, RealDate = Date;
// (from the last noon UTC on, whatever the time is: an hour that crosses midnight UTC starts the agent's day over, and with it
// its loss of the day. A noon that has passed: a clock ahead of the files' own times would take a lock just written for an old one)
const H12 = 12 * 36e5; let now = Math.floor((RealDate.now() - H12) / 864e5) * 864e5 + H12, seq = 0; const timers = new Set();
const timer = (f, ms, every, args) => { const t = { n: ++seq, at: now + Math.max(0, Number(ms) || 0), every: every ? Math.max(1, Number(ms) || 0) : 0, f, args, ref: () => t, unref: () => t }; timers.add(t); return t; };
globalThis.setTimeout = (f, ms, ...a) => timer(f, ms, false, a); globalThis.setInterval = (f, ms, ...a) => timer(f, ms, true, a);
globalThis.clearTimeout = globalThis.clearInterval = (t) => { timers.delete(t); };
globalThis.Date = class extends RealDate { constructor(...a) { if (a.length) super(...a); else super(now); } static now() { return now; } };
const settle = async () => { for (let i = 0; i < 4; i++) await new Promise((r) => realImmediate(r)); };
/** let `ms` pass */
export const wait = async (ms) => {
  const until = now + ms;
  for (;;) {
    await settle(); let next = null; for (const t of timers) if (t.at <= until && (!next || t.at < next.at || (t.at === next.at && t.n < next.n))) next = t;
    if (!next) break;
    now = Math.max(now, next.at); if (next.every) { next.at = now + next.every; next.n = ++seq; } else timers.delete(next);
    next.f(...next.args);
  }
  now = until; await settle();
};
export const clock = () => now;

export const OWN = '11111111-1111-1111-1111-111111111111', LEADER = '22222222-2222-2222-2222-222222222222', SOL = 'p-sol';
/** The exchange's side of things, for a test to turn: the market, our account, the leader's positions; `down(path)`: this
 *  request gets no answer; `lag`: ms by which its positions run behind its fills; `pieces`: fills per order of ours;
 *  `lose`: our next order gets no answer and goes in that many ms later; `slow`: it is taken in at once and matched that
 *  many ms later; `after`: called once it is in; `still`: the mark does not move at all (its market is shut);
 *  `depth`: no order fills more than that; `ntfyDown`: no push gets through */
export const X = { mark: 100, bid: 99.99, ask: 100.01, balance: 1000, own: { size: 0, cost: 0 }, leader: { size: 0, at: 0, liquidated: false }, orders: [], pushes: [], sent: [], requests: 0, markets: 1, down: null, lag: 0, pieces: 1, lose: 0, slow: 0, after: null, still: false, refuse: false, depth: 0, ntfyDown: false };
const known = {}, before = []; let ids = 0; const socks = [];
const product = (i) => ({ id: i ? 'p-' + i : SOL, ticker: i ? 'M' + i + 'USD' : 'SOLUSD', displayTicker: i ? 'M' + i + '-USD' : 'SOL-USD', onchainId: 3 + i, status: 'ACTIVE', lotSize: '0.001', tickSize: '0.01', minQuantity: '0.1', maxQuantity: '2000', maxPositionNotionalUsd: '2000000', takerFee: '0.000175' });
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
export const emit = (m) => { for (const s of socks) if (s.readyState === 1 && s.onmessage) s.onmessage({ data: JSON.stringify(m) }); };
/** The leader trades `q` SOL (below 0 sells), as one fill of its order `oid` of `whole` SOL in all */
export const leaderTrades = (q, oid = 'L' + (++ids), whole = Math.abs(q)) => {
  before.push({ until: now, size: X.leader.size, at: X.leader.at }); X.leader = { size: +(X.leader.size + q).toFixed(9), at: now, liquidated: false };
  known[oid] = { id: oid, quantity: String(whole), filled: String(Math.abs(q)), status: 'FILLED', subaccountId: LEADER };
  emit({ e: 'OrderFill', data: { sid: LEADER, t: now, d: [{ id: 'f' + (++ids), s: 'SOLUSD', sd: q > 0 ? 0 : 1, sz: String(Math.abs(q)), px: String(X.mark), oid, t: now }] } });
};
/** An order the exchange knows from before */
export const know = (o) => { known[o.id] = o; };
/** Its positions are closed by the exchange: no fill, only the record */
export const leaderLiquidated = () => { X.leader = { size: 0, at: now, liquidated: true }; emit({ e: 'SubaccountLiquidation', data: { sid: LEADER } }); };
/** The owner trades by hand */
export const byHand = (q) => { X.own = { size: +(X.own.size + q).toFixed(9), cost: X.own.cost * (1 + q / X.own.size) }; };
/** The book `bps` below the mark (above: negative) */
export const book = (bps) => { const mid = X.mark * (1 - bps / 1e4); X.bid = +(mid - 0.01).toFixed(2); X.ask = +(mid + 0.01).toFixed(2); };
export const price = (p) => { X.mark = p; book(0); };
const order = (body) => {
  const d = body.data, buy = d.side === 0, want = d.close ? Math.abs(X.own.size) : Number(d.quantity), was = X.own.size;
  let f = d.type === 'MARKET' || (buy ? Number(d.price) >= X.ask : Number(d.price) <= X.bid) ? want : 0; if (d.reduceOnly) f = Math.min(f, Math.max(0, buy ? -was : was)); if (X.depth) f = Math.min(f, X.depth);
  const px = buy ? X.ask : X.bid, dq = buy ? f : -f, id = 'o' + (++ids);
  if (f) {
    const entry = was ? Math.abs(X.own.cost / was) : 0, size = +(was + dq).toFixed(9);
    if (was && Math.sign(dq) !== Math.sign(was)) { X.balance += f * (px - entry) * Math.sign(was); X.own = { size, cost: Math.abs(size) * entry }; } else X.own = { size, cost: X.own.cost + f * px };
    X.balance -= f * px * 0.000175;
    for (let i = 0; i < X.pieces; i++) emit({ e: 'OrderFill', data: { sid: OWN, d: [{ id: 'own' + (++ids), s: 'SOLUSD', sd: d.side, sz: String(f / X.pieces), px: String(px), fee: '0', oid: id, t: now }] } });
  }
  X.orders.push({ t: now, side: buy ? 'BUY' : 'SELL', q: want, filled: f, limit: d.price == null ? null : Number(d.price), px, reduceOnly: !!d.reduceOnly });
  known[id] = { id, clientOrderId: d.clientOrderId, subaccountId: OWN, status: f >= want ? 'FILLED' : 'CANCELED', filled: String(f), quantity: d.quantity }; return { id, result: 'Ok' };
};
globalThis.fetch = async (u, o = {}) => {
  const url = new URL(String(u)), p = url.pathname, q = url.searchParams, sub = q.get('subaccountId');
  if (url.hostname === 'ntfy.test') { if (X.ntfyDown) throw new Error('fetch failed'); X.pushes.push(o.headers.Title + ': ' + o.body); return json({}); }
  X.requests++; await new Promise((r) => setTimeout(r, 20));
  if (X.down && X.down(p)) throw new Error('network down');
  if (p === '/v1/time') return json({ time: now });
  if (p === '/v1/rpc/config') return json({ domain: { name: 'M', version: '1', chainId: 1, verifyingContract: '0x0' }, signatureTypes: { TradeOrder: 'address sender' } });
  if (p === '/v1/product') return json({ data: Array.from({ length: X.markets }, (_, i) => product(i)) });
  if (p === '/v1/product/market-price') return json({ data: [{ productId: SOL, oraclePrice: String(X.mark) }] });
  if (p.startsWith('/v1/linked-signer')) return json({ status: 'ACTIVE', expiresAt: now + 9e9 });
  if (p === '/v1/subaccount/balance') return json({ data: [{ amount: String(X.balance) }] });
  if (p.startsWith('/v1/subaccount/')) return json({ id: OWN, name: '0x00', account: '0x' + 'a'.repeat(40) });
  if (p === '/v1/token/transfer' || p === '/v1/order/fill') return json({ data: [] });
  if (p === '/v1/position') {
    if (sub === OWN) return json({ data: X.own.size ? [{ productId: SOL, size: String(X.own.size), cost: String(X.own.cost), fundingUsd: '0', positionFeeUsd: '0' }] : [] });
    if (sub !== LEADER) return json({ data: [] });
    const old = X.lag && before.find((b) => b.until > now - X.lag), s = old || X.leader; if (!s.at) return json({ data: [] });
    return json({ data: q.get('open') && !s.size ? [] : [{ productId: SOL, size: String(s.size), updatedAt: s.at, createdAt: 1, isLiquidated: !!s.liquidated }] });
  }
  if (p === '/v1/order' && o.method === 'POST') {
    const body = JSON.parse(o.body), then = X.after; X.after = null; if (then) setTimeout(then, 0);
    if (X.slow) {   // (its id answers from now on: NEW, then the order as it went in)
      const id = 's' + (++ids), wait = X.slow; X.slow = 0; known[id] = { id, clientOrderId: body.data.clientOrderId, subaccountId: OWN, status: 'NEW', filled: '0', quantity: body.data.quantity };
      setTimeout(() => { const got = known[order(body).id]; delete known[got.id]; known[id] = { ...got, id }; }, wait); return json({ id, result: 'Ok' });
    }
    if (!X.lose) return json(order(body));
    setTimeout(() => order(body), X.lose); X.lose = 0; throw new Error('socket hang up');
  }
  if (p === '/v1/order/dry-run') return json({ code: 'Ok', marginRequired: '1' });
  if (p === '/v1/order') return json({ data: Object.values(known).filter((x) => x.subaccountId === sub).reverse() });
  return known[p.slice(10)] ? json(known[p.slice(10)]) : json({ message: 'not found' }, 404);
};
globalThis.WebSocket = class {
  constructor() { this.readyState = 0; this.streams = 0; socks.push(this); setTimeout(() => { if (X.down && X.down('socket')) return this.close(); this.readyState = 1; if (this.onopen) this.onopen(); }, 5); }
  send(text) { X.sent.push(JSON.parse(text).data); const ok = ++this.streams <= 50 && !X.refuse; setTimeout(() => { if (this.onmessage) this.onmessage({ data: JSON.stringify(ok ? { ok: true } : { ok: false, code: 'SUBSCRIPTION_LIMIT_EXCEEDED' }) }); }, 5); }
  close() { this.readyState = 3; if (this.onclose) this.onclose(); }
};
let tock = 0; setInterval(() => { emit({ e: 'Ticker', data: { s: 'SOLUSD', markPx: String(X.still || ++tock % 2 ? X.mark : X.mark - 0.0001), bidPx: String(X.bid), askPx: String(X.ask) } }); }, 1000);
/** the live connection drops */
export const drop = () => { for (const s of socks) if (s.readyState === 1) s.close(); };

export const TOKEN = '0123456789abcdef0123';
/** A folder of the agent's own: the script as it is, a stand-in for ethers, a key and a config (`change` edits it) */
export const folder = async (dir, agent, change = () => {}) => {
  fs.mkdirSync(path.join(dir, 'node_modules', 'ethers'), { recursive: true }); fs.copyFileSync(agent, path.join(dir, 'copy-agent.mjs')); fs.writeFileSync(path.join(dir, 'signer.key'), '0x1');
  fs.writeFileSync(path.join(dir, 'node_modules', 'ethers', 'package.json'), '{"name":"ethers","type":"module","exports":"./index.js"}');
  fs.writeFileSync(path.join(dir, 'node_modules', 'ethers', 'index.js'), "export class Wallet { constructor() { this.address = '0x' + '5'.repeat(40); } async signTypedData() { return '0xsigned'; } }\nexport const ethers = { isAddress: () => true, getAddress: (x) => x };\n");
  // below the ports a system hands out by itself, and ten of its own for each case: two of them never draw the same one
  const free = (p) => new Promise((ok) => { const s = net.createServer().once('error', () => ok(free(p + 1))).listen(p, '127.0.0.1', () => s.close(() => ok(p))); });
  const port = await free(Number(process.env.AGENT_PORT));
  const cfg = { owner: '0x' + 'a'.repeat(40), subaccountId: OWN, leaders: [{ sid: LEADER, address: '0x' + 'b'.repeat(40), name: '' }], sizing: { mode: 'fixed', size: 200 }, risk: { maxOrderUsd: 1000, maxPositionUsd: 5000, maxNotionalPerMarket: 1000, maxLeverage: 3, dailyLossStop: 100, drawdownStopPct: 15, minOrderUsd: 10, onTrip: 'reduceOnly' }, status: { port, token: TOKEN }, ntfy: { server: 'https://ntfy.test', topic: 't' } };
  change(cfg); fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify(cfg)); return cfg;
};
/** Starts the agent in this process and waits until it is up */
export const start = async (dir, cfg, ...flags) => {
  process.argv = [process.argv[0], 'copy-agent.mjs', 'run', ...flags];
  const log = () => fs.readdirSync(path.join(dir, 'logs')).map((f) => fs.readFileSync(path.join(dir, 'logs', f), 'utf8')).join('');
  await import(pathToFileURL(path.join(dir, 'copy-agent.mjs')));
  for (const until = performance.now() + 30000; performance.now() < until && !/copy agent up/.test(log());) { await new Promise((r) => realTimeout(r, 2)); await wait(100); }
  await wait(3000);
  return { log, status: () => new Promise((ok, no) => http.get({ host: '127.0.0.1', port: cfg.status.port, path: '/status', agent: false, headers: { 'x-agent-token': TOKEN } }, (r) => { let s = ''; r.on('data', (c) => { s += c; }); r.on('end', () => ok(JSON.parse(s))); }).on('error', no)), state: (dry) => JSON.parse(fs.readFileSync(path.join(dir, `state-11111111${dry ? '.dry' : ''}.json`), 'utf8')) };
};
