// data/levels.json (levelsOf in scripts/build-snapshot.mjs): the maps and the markets' pages are drawn from it as from the
// exchange itself, though it keeps only what they go by (AN.slimExits). A wallet the site leaves out is not even asked for,
// and a file with holes is not made: the last one stays.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withClock } from './_load.mjs';
import { answer, accounts, wallet } from './_world.mjs';
import { levelsOf } from '../scripts/build-snapshot.mjs';

const { api: A, analytics: AN, util: U } = globalThis.MD; let asked = [], down = () => false;
globalThis.fetch = async (url, o) => {
  if (o && o.signal && o.signal.aborted) throw new DOMException('Aborted', 'AbortError'); asked.push(String(url)); const bad = down(String(url)), t = JSON.stringify(bad ? { message: 'down' } : answer(String(url)));
  return { ok: !bad, status: bad ? 503 : 200, statusText: '', headers: { get: () => null }, text: async () => t };
};
const ref = await A.ref(), prices = await A.marketPrices(ref.active.map((p) => p.id)), mark = (p) => prices[p.id].oraclePrice, json = (x) => JSON.parse(JSON.stringify(x));
const held = accounts.map((sa, i) => ({ sid: sa.id, account: sa.account, openCount: [3, 1, 1, 0, 0][i] })), levels = (sa, r) => AN.accountLevels(sa, r, { ref, mark });
const state = (r) => AN.accountState({ balances: r.balances, positions: r.positions, ref, prices }).positions.map(({ abs, long, entry, upnl, net, notional, liqPrice, trigPrice, distPct }) => ({ abs, long, entry, upnl, net, notional, liqPrice, trigPrice, distPct }));

test('drawn from the file every stop, target, liquidation price and position is what a read of the exchange gives', async () => {
  asked = []; const { file, asked: said } = await levelsOf(held, ref); assert.equal(asked.length, said); assert.equal(said, 3 * 4 + 1, 'four reads an account that holds something, none for the others, and the liquidator\'s pools');
  const rows = json(file).rows; assert.deepEqual(rows.map((r) => r.account), ['a1', 'b2', 'c3'].map(wallet)); let n = 0, liq = 0;
  for (const r of rows) { const live = await AN.readExits(r.sid), sa = { id: r.sid, account: r.account }, l = levels(sa, live); n += l.length; assert.deepEqual(levels(sa, r), l); assert.deepEqual(state(r), state(live)); liq += l.filter((x) => x.kind === 'LIQ' && x.bk > 0).length; }
  assert.ok(n >= 6 && liq >= 3, n + ' levels, ' + liq + ' liquidations'); assert.deepEqual(json(file).markets.slice(0, 3), [['BTC', 'Bitcoin'], ['ETH', 'Ethereum'], ['XAU', 'Gold']].map(([t, name]) => ({ id: ref.active.find((p) => p.baseTokenName === t).id, ticker: t + '-USD', name }))); assert.ok(!('ok' in rows[0]) && file.failed === 0 && file.pools);
});

test('of every kind of order as much is kept as the maps go by: partly filled, in a group, for a part, triggered by the last price, opening, and in a market the account is not in', async () => {
  const [btc, eth, xau] = ref.active, r = await AN.readExits(accounts[0].id), sa = { id: accounts[0].id, account: accounts[0].account }; let n = 0;
  const o = (p, x) => ({ id: 'order-' + ++n, clientOrderId: 'c', productId: p.id, side: 1, type: 'MARKET', quantity: '0', availableQuantity: '0', filled: '0', price: '0', stopPrice: '0', stopType: null, stopPriceType: 1, reduceOnly: true, close: false, status: 'PENDING', triggered: 'NOT_TRIGGERED', groupId: null, groupContingencyType: null, createdAt: 1, sender: '0x1', ...x });
  const pending = [o(btc, { stopPrice: '90000', stopType: 1, quantity: '0.05', groupId: 'g1', groupContingencyType: 1 }), o(btc, { stopPrice: '99000', stopType: 0, quantity: '0.05', groupId: 'g1', groupContingencyType: 1, stopPriceType: 0 }), o(eth, { side: 0, stopPrice: '3300.5', stopType: 1, close: true }), o(eth, { side: 1, reduceOnly: false, quantity: '2', price: '2950', stopPrice: '2960', stopType: 1 }), o(ref.active[3], { side: 0, reduceOnly: false, quantity: '4', stopPrice: '700', stopType: 1 })];
  const working = [o(btc, { status: 'FILLED_PARTIAL', type: 'LIMIT', quantity: '0.08', availableQuantity: '0.06', filled: '0.02', price: '101000' }), o(xau, { status: 'NEW', type: 'LIMIT', quantity: '0.4', availableQuantity: '0.4', price: '4300' }), o(btc, { status: 'NEW', type: 'LIMIT', side: 0, reduceOnly: false, quantity: '1', availableQuantity: '1', price: '80000' }), o(ref.active[3], { status: 'NEW', type: 'LIMIT', quantity: '3', availableQuantity: '3', price: '720' })];
  const all = { ...r, pending, working }, slim = json(AN.slimExits(all)), l = levels(sa, all); assert.deepEqual(levels(sa, slim), l); assert.deepEqual(l.filter((x) => x.kind !== 'LIQ').map((x) => x.kind + ' ' + x.price).sort(), ['ENTRY 2960', 'ENTRY 700', 'SL 3300.5', 'SL 90000', 'TP 101000', 'TP 4300', 'TP 99000']);
  assert.equal(slim.working.length, 2, 'a limit order that closes nothing is on no map'); assert.doesNotMatch(JSON.stringify(slim), /order-|0x1"|createdAt|clientOrderId/);
});

test('a wallet the site leaves out is not asked for and not in the file', async () => {
  const { isExcluded } = U; U.isExcluded = (a) => a === accounts[0].account; asked = [];
  try { const { file } = await levelsOf(held, ref); assert.equal(file.rows.length, 2); assert.ok(!asked.some((u) => u.includes(accounts[0].id))); assert.ok(!JSON.stringify(file).includes(accounts[0].account) && !JSON.stringify(file).includes(accounts[0].id)); } finally { U.isExcluded = isExcluded; }
});

test('somebody places stops by the thousand: the file stays one a visitor can load, his positions in it, and everybody else\'s stops', async () => {
  const { readExits } = AN, of = { [held[0].sid]: 1000, [held[1].sid]: 40000 };
  AN.readExits = async (sid, o) => { const r = await readExits(sid, o); return of[sid] ? { ...r, pending: Array.from({ length: of[sid] }, (_, i) => ({ id: 'o' + i, productId: r.positions[0].productId, side: 1, quantity: '0.001', stopPrice: String(90000 + i), stopType: 1, stopPriceType: 1, reduceOnly: true, status: 'PENDING' })) } : r; };
  try {
    const { file } = await levelsOf(held, ref), size = JSON.stringify(file).length; assert.ok(size < 3.2e6, size + ' bytes'); assert.equal(file.failed, 1); assert.deepEqual(file.rows.map((r) => [r.pending.length, r.ok]).slice(0, 2), [[1000, undefined], [0, false]]); assert.ok(file.rows[1].positions.length && file.rows[1].balances.length);
  } finally { AN.readExits = readExits; }
});

test('a market maker with hundreds of orders is read whole; forty accounts with orders by the thousand share sixty further pages, the largest positions first, and the rest counts as not read whole: they took all the time there is, and nobody had a file', async () => {
  const f = globalThis.fetch, own = { orders: JSON.parse(JSON.stringify(answer(A.BASE + '/v1/order?isWorking=true&subaccountId=' + held[0].sid))).data, positions: JSON.parse(JSON.stringify(answer(A.BASE + '/v1/position?open=true&subaccountId=' + held[0].sid))).data }, quote = (i) => ({ ...own.orders[0], id: 'q' + i, productId: ref.active[0].id, side: 0, type: 'LIMIT', status: 'NEW', quantity: '1', availableQuantity: '1', filled: '0', price: '80000', stopPrice: '0', reduceOnly: false, close: false }), of = new Map();   // of: subaccount -> its working orders
  globalThis.fetch = async (url, o) => { const u = new URL(url), sid = u.searchParams.get('subaccountId'); if (!of.has(sid)) return f(url, o); asked.push(String(url)); const from = +(u.searchParams.get('cursor') || 0), all = u.searchParams.get('isWorking') ? of.get(sid) : 0, n = Math.max(0, Math.min(200, all - from)), positions = own.positions.slice(0, 1), rows = u.pathname.endsWith('/order') ? Array.from({ length: n }, (_, i) => quote(from + i)) : u.pathname.endsWith('/position') ? positions : []; const t = JSON.stringify({ data: rows, hasNext: from + n < all, nextCursor: from + n < all ? String(from + n) : null }); return { ok: true, status: 200, statusText: '', headers: { get: () => null }, text: async () => t }; };
  try {
    of.set('maker', 369); asked = []; let r = await levelsOf([...held, { sid: 'maker', account: wallet('e1'), openCount: 1, notional: 5e6 }], ref); assert.deepEqual([r.file.failed, r.file.rows[3].sid, r.file.rows[3].ok], [0, 'maker', undefined]); assert.equal(r.asked, 4 * 4 + 1 + 1, 'one page more'); assert.equal(asked.length, r.asked);
    for (let i = 0; i < 40; i++) of.set('flood' + i, 40000); asked = []; r = await levelsOf([...held, ...Array.from({ length: 40 }, (_, i) => ({ sid: 'flood' + i, account: wallet('e' + (i % 10)), openCount: 1, notional: 50 })), { sid: 'maker', account: wallet('e1'), openCount: 1, notional: 5e6 }], ref);
    assert.equal(asked.length, r.asked); assert.ok(asked.length >= 44 * 4 + 1 + 60 && asked.length <= 44 * 4 + 1 + 60 + 4 * 4, asked.length + ' requests'); assert.deepEqual([r.file.failed, r.file.rows.length, r.file.rows[43].sid, r.file.rows[43].ok], [40, 44, 'maker', undefined], 'the market maker, last in the list, is read first'); assert.ok(r.file.rows[5].ok === false && r.file.rows[5].positions.length, 'what was read of the others is there');
  } finally { globalThis.fetch = f; }
});

test('five accounts in a row unread while one before them is still on its way: the same words, though that one is read in the end', async () => {
  const { readExits } = AN, none = { pending: [], positions: [], working: [], balances: [] }, many = Array.from({ length: 95 }, (_, i) => ({ sid: 's' + i, account: wallet('e1'), openCount: 1 }));
  AN.readExits = async (sid) => { const i = +sid.slice(1); if (i === 40) await new Promise((f) => setTimeout(f, 30)); return { ok: !(i > 40 && i < 50), ...none }; };   // (the three others at work pass on after five or six)
  try { await assert.rejects(levelsOf(many, ref), /^Error: [56] of 95 accounts could not be read$/); } finally { AN.readExits = readExits; }
});

test('no file with holes: nobody holds a position, five accounts in a row or one in ten unread, or no time left; one of many is said in it', () => withClock(async (pass) => {
  const many = Array.from({ length: 24 }, (_, i) => ({ sid: 's' + i, account: wallet('e' + (i % 10)), openCount: 1 })), of = (u) => +/subaccountId=s(\d+)/.exec(u)?.[1], made = async (rows, bad, o) => { down = bad; asked = []; let out; levelsOf(rows, ref, o).then((x) => { out = x; }, (e) => { out = e; }); for (let i = 0; i < 60 && !out; i++) await pass(1000); down = () => false; return out; };
  assert.match((await made(held.map((r) => ({ ...r, openCount: 0 })), () => false)).message, /no account holds a position/); assert.equal(asked.length, 0);
  assert.match((await made(many, () => true)).message, /^\d+ of 24 accounts could not be read$/); assert.ok(new Set(asked.map(of)).size <= 8, 'the others are not asked of an exchange that does not answer');
  assert.match((await made(many, (u) => of(u) % 8 === 1)).message, /^3 of 24 accounts could not be read$/);
  const one = await made(many, (u) => of(u) === 9 && /isPending/.test(u)); assert.equal(one.file.failed, 1); assert.deepEqual(one.file.rows.filter((r) => r.ok === false).map((r) => r.sid), ['s9']);
  const c = new AbortController(); c.abort(); assert.match(String((await made(many, () => false, { signal: c.signal })).message), /abort|time was up/i); assert.equal(asked.length, 0);
}));
