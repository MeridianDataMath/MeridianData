// An account's page that stays open, on the invented exchange (tests/_world.mjs): when its history is read again (every hour,
// and when a balance moved), whose history is drawn when answers come late, and what is said of what could not be read.
process.env.TZ = 'UTC';
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { page } from './_dom.mjs';
import { load, root as repo } from './_load.mjs';
import { NOW, answer, accounts } from './_world.mjs';

const tab = page(); mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: NOW }); console.warn = () => {};
Object.assign(location, { hostname: 'localhost', href: 'http://localhost/' });
Object.assign(globalThis, { scrollTo() {}, requestAnimationFrame: (f) => setTimeout(f, 16), WebSocket: class { constructor() { this.readyState = 0; } send() {} close() {} } });
const MD = load([...fs.readFileSync(path.join(repo, 'index.html'), 'utf8').matchAll(/<script(?: defer)? src="(js\/[^"?]+)"/g)].map((m) => m[1])), { api: A, router: R } = MD, [sa] = accounts, all = `address=${sa.account}&sub=${sa.id}`;
let asked = [], change = null;   // change(URL, its answer) → another answer, 'down', or a promise of either
globalThis.fetch = async (url, o) => {
  const u = new URL(String(url), 'http://localhost/'), had = u.host === 'localhost' ? undefined : answer(String(url), o); asked.push(u); let b = change ? await change(u, had) : undefined; if (b === undefined) b = had; const down = b === 'down', t = JSON.stringify(down ? { message: 'down' } : b === undefined ? null : b);
  return { ok: !down && b != null, status: down ? 500 : b == null ? 404 : 200, statusText: '', headers: { get: (k) => (/content-type/i.test(k) ? 'application/json' : null) }, text: async () => t, json: async () => JSON.parse(t) };
};
const turn = async (n = 20) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); }, pass = async (s, step = 250) => { for (let i = 0; i < (s * 1000) / step; i++) { mock.timers.tick(step); await turn(3); } await turn(); };
const root = tab.document.createElement('div'), top = tab.document.createElement('div'); top.id = 'topbar-title'; tab.document.body.appendChild(top); tab.document.body.appendChild(root); R.root = root;
const open = async (q, at = NOW) => { asked = []; A.clearCache(''); mock.timers.setTime(at); location.hash = '#/account?' + q; R.current = null; R.dispatch(); await turn(); await pass(6); };
const reads = (res) => asked.filter((u) => u.pathname.endsWith('/performance-history') && u.searchParams.get('resolution') === res).length, press = async (text) => { root.querySelectorAll('.seg button, .tabs button').find((b) => b.textContent.trim() === text).click(); await turn(); };
/** The input of the Flex card for a period, as its button on the page asks for it */
const flex = async (v) => { const real = MD.flex.open; let o, card; MD.flex.open = (x) => { o = x; }; try { tab.document.querySelector('[aria-label="Flex"]').click(); } finally { MD.flex.open = real; } o.build(v).then((x) => { card = x; }); await pass(3); return card; };
const chart = () => root.querySelectorAll('canvas').map((c) => c.getAttribute('aria-label')).filter(Boolean).join('\n');

test('the address names the subaccount on show, so that a link leads to the same one', async () => {
  await open('address=' + sa.account); assert.match(location.hash, new RegExp('sub=' + sa.id));
});

test('the history is read again five minutes past the hour, and at the next refresh after a balance moved; otherwise not', async () => {
  await open(all); assert.equal(reads('day1'), 1); await pass(10 * 60, 2500); assert.equal(reads('day1'), 1, 'at 12:40: nothing moved');
  change = (u, b) => (u.host.startsWith('api') && u.pathname === '/v1/subaccount/balance' && u.searchParams.get('subaccountId') === sa.id ? { ...b, data: b.data.map((x, i) => (i ? x : { ...x, amount: String(+x.amount + 5) })) } : undefined);
  try { await pass(65, 2500); assert.equal(reads('day1'), 2, 'a balance moved'); } finally { change = null; }
  await pass(5 * 60, 2500); const now = reads('day1'); assert.ok(now >= 3 && now <= 5, now + ': it moved back, and the archive trails: tried again, a few times at most'); await pass(12 * 60, 2500); assert.equal(reads('day1'), now, 'before 13:05'); await pass(8 * 60, 2500); assert.ok(reads('day1') > now, 'after it');
});

test('a history that comes after another range was picked is not drawn under that range', async () => {
  await open(all); await press('30d'); await pass(3); const month = chart(); let go; const held = new Promise((r) => { go = r; });
  change = (u, b) => (u.pathname === '/v1/subaccount/balance' && u.host.startsWith('api') ? { ...b, data: b.data.map((x, i) => (i ? x : { ...x, amount: String(+x.amount + 5) })) } : u.pathname.endsWith('/performance-history') && u.searchParams.get('resolution') === 'hour8' ? held.then(() => undefined) : undefined);
  try { await pass(35); await press('24h'); await pass(3); const day = chart(); assert.notEqual(day, month); go(); await pass(3); assert.equal(chart(), day); } finally { change = null; }
});

test('stop orders that could not be read are said to be unknown, not none; a drawdown read a day apart is said to be a lower bound, on the Flex card too', async () => {
  change = (u) => (u.pathname === '/v1/order' && u.searchParams.get('isPending') ? 'down' : /\/subaccount\/performance(-history)?$/.test(u.pathname) ? 'down' : undefined);
  try {
    await open(all); const cell = root.querySelectorAll('td .dim').filter((x) => x.textContent === '?'); assert.ok(cell.length); assert.match(cell[0].getAttribute('title'), /could not be read/);
    const card = await flex('all'); assert.deepEqual([card.kind, card.period, card.stats.map((x) => x[0]).join()], ['perps', 'All time', 'Win rate,Max drawdown,Volume,Positions']); assert.match(card.stats[1][1], /^≥ \d/);
  } finally { change = null; }
});

test('the Flex card has the exchange\'s figures of the period, and the positions open now with those closed in it', async () => {
  await open(all); const given = answer('https://archive.meridian.xyz/v1/subaccount/performance?subaccountId=' + sa.id).periods, held = answer('https://api.meridian.xyz/v1/position?open=true&subaccountId=' + sa.id).data.length;
  for (const [v, name] of [['24h', '24h'], ['7d', '7D'], ['30d', '30D'], ['all', 'all']]) { const p = given.find((x) => x.period === name), card = await flex(v), { fmtDd, fmtPct } = MD.util; assert.ok(Math.abs(card.pnl - p.pnlUsd) < 0.01, v + ': ' + card.pnl); assert.deepEqual(card.stats.filter((x) => x[0] !== 'Volume'), [['Win rate', p.winRate == null ? '—' : fmtPct(p.winRate * 100, { dp: 0 })], ['Max drawdown', fmtDd(p.maxDrawdown * 100)], ['Positions', String(p.closedPositions + held)]], v); }
});

test('one failed read of the positions fails one card of the Flex dialog, not every one until it is closed', async () => {
  await open(all); const real = MD.flex.open; let o, said, card; MD.flex.open = (x) => { o = x; }; try { tab.document.querySelector('[aria-label="Flex"]').click(); } finally { MD.flex.open = real; }
  change = (u) => (u.pathname === '/v1/position' && !u.searchParams.get('open') ? 'down' : undefined); try { o.build('7d').catch((e) => { said = e; }); await pass(12); } finally { change = null; } assert.ok(said, 'the first one fails');
  o.build('7d').then((x) => { card = x; }, () => {}); await pass(3); assert.equal(card && card.period, '7 days', 'the next try');
});

test('an account with more positions than the site reads has the exchange\'s count of them, and the number read with a "+" where that is not known; the Flex card says the same number as the tab', async () => {
  const real = A.positions, shown = () => root.querySelectorAll('.fig').find((x) => x.querySelector('.k').textContent.startsWith('Positions')).querySelector('.v').textContent;
  const p = answer('https://archive.meridian.xyz/v1/subaccount/performance?subaccountId=' + sa.id).periods.find((x) => x.period === 'all'), open_ = answer('https://api.meridian.xyz/v1/position?open=true&subaccountId=' + sa.id).data.length;
  const card = async () => (await flex('all')).stats.find((x) => x[0] === 'Positions')[1];
  // one was closed since the exchange's answer: it is in the list, not in its count
  change = (u, had) => (/\/subaccount\/performance$/.test(u.pathname) ? { ...had, periods: had.periods.map((x) => ({ ...x, closedPositions: x.closedPositions - 1 })) } : undefined);
  try { await open(all + '&tab=performance'); await pass(3); assert.equal(shown(), String(p.closedPositions + open_)); assert.equal(await card(), shown()); } finally { change = null; }
  A.positions = async (...a) => Object.assign((await real(...a)).slice(0, 4), { truncated: true });
  try {
    await open(all + '&tab=performance'); await pass(3); assert.equal(shown(), String(p.closedPositions + open_)); assert.equal(await card(), shown());
    change = (u) => (/\/subaccount\/performance$/.test(u.pathname) ? 'down' : undefined); await open(all + '&tab=performance'); await pass(6); assert.equal(shown(), '4+'); assert.equal(await card(), '4+');
  } finally { A.positions = real; change = null; }
});

test('the Volume chart ends at its tile, also in the first minutes of an hour and of a UTC day, when the window read is still the one before', async () => {
  const C = MD.charts, draw = C.timeSeries, { HOUR, DAY, fmtUsd } = MD.util; let points; C.timeSeries = (el, o) => { points = o.points; return draw(el, o); };
  const tile = () => root.querySelectorAll('.stat').find((x) => /^Volume/.test(x.textContent)).textContent.replace('Volume', '');
  try {
    for (const [range, step] of [['24h', HOUR], ['7d', DAY], ['30d', DAY]]) for (let i = 1; i <= 4; i++) { await open(all + '&metric=volume&range=' + range, (Math.floor(NOW / step) + i) * step + 60000); assert.equal(fmtUsd(points[points.length - 1].y), tile(), range + ', ' + i); }
  } finally { C.timeSeries = draw; }
});

test('whoever asks for figures up to now says which interval its ledger covers: else a deposit of this morning would hold them still all day', async () => {
  const { analytics: AN } = MD, up = AN.upToNow; let of = []; AN.upToNow = (o) => { of.push(o.iv); return up(o); }; const seen = async (f) => { of = []; await f(); return [...new Set(of)].join(); };
  try {
    for (const range of ['24h', '7d', '30d', 'all']) assert.equal(await seen(() => open(all + '&range=' + range)), range);
    assert.equal(await seen(() => flex('30d')), '24h'); assert.equal(await seen(async () => { await open(all + '&tab=performance'); await pass(3); }), 'all');
  } finally { AN.upToNow = up; }
});

test('the page names the address with the share card while it shows what the card shows; which of the lower tables is open is no part of that', async () => {
  const one = accounts.find((x) => accounts.filter((y) => y.account === x.account).length === 1), real = R.shareAs; let named; R.shareAs = (ctx, f) => { named = f; }; try { await open('address=' + one.account); } finally { R.shareAs = real; }
  const as = (params, name = 'account') => named({ name, params: { address: one.account, ...params } }), card = A.shareUrl('a', one.account); assert.ok(card);
  for (const same of [{}, { sub: one.id, tab: 'overview', range: 'all', metric: 'pnl' }, { table: 'history' }, { sub: one.id, table: 'positions' }]) assert.equal(as(same), card, JSON.stringify(same));
  for (const other of [{ tab: 'performance' }, { range: '7d' }, { metric: 'volume' }, { table: 'history', range: '24h' }]) assert.equal(as(other), null, JSON.stringify(other)); assert.equal(as({}, 'tax'), null);
});

test('the months under the daily PnL: the newest is called "This month" only while it is this month, which it is not yet in the first minutes of the next one', async () => {
  const months = () => root.querySelector('.months').textContent, d = new Date(NOW), name = d.toLocaleDateString('en-US', { month: 'long', timeZone: 'UTC' }); await open(all + '&tab=performance'); await pass(3); assert.match(months(), /^This month/);
  // (the exchange's answer is from 23:57, and the balance has moved since: the figures stand for that moment)
  const next = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1); change = (u, had) => (/\/subaccount\/performance$/.test(u.pathname) ? { ...had, asOf: next - 3 * 60000 } : u.host.startsWith('api') && u.pathname === '/v1/subaccount/balance' ? { ...had, data: had.data.map((b) => ({ ...b, amount: String(+b.amount + 5) })) } : undefined);
  try { A.clearCache(''); mock.timers.setTime(next + 60000); R.current = null; R.dispatch(); await turn(); await pass(9); assert.match(months(), new RegExp('^' + name)); assert.doesNotMatch(months(), /This month/); } finally { change = null; }
});
