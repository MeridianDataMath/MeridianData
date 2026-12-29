// The copy agent as it runs: the whole of agent/copy-agent.mjs in a process of its own, against a stand-in for the exchange
// (tests/_exchange.mjs). No network, no key, no order leaves this machine. What must hold: the copy stays the leader's share
// whatever fills late, partly or not at all, one account's state is never used for another, and what stops it is said.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url)), AGENT = process.env.AGENT_FILE || path.join(HERE, '..', 'agent', 'copy-agent.mjs');
const RUN = process.env.AGENT_SCENARIO ? process.env.AGENT_SCENARIO.split('|') : null, scenarios = {};
const work = RUN ? null : fs.mkdtempSync(path.join(os.tmpdir(), 'agent-test-'));
// a range of ports for this run alone, ten to a case: a listener on its first port holds it for as long as the run lasts, so
// a second run on the same machine takes another one (two that had drawn the same found their ports taken now and then)
const range = RUN ? 0 : await (async () => { for (let i = 0; i < 25; i++) { const p = 20000 + ((process.pid + i) % 25) * 400, s = net.createServer(); if (await new Promise((ok) => s.once('error', () => ok(false)).listen(p, '127.0.0.1', () => ok(true)))) { s.unref(); return p; } } throw new Error('no range of ports is free'); })();
let cases = 0;
if (work) process.on('exit', () => { try { fs.rmSync(work, { recursive: true, force: true }); } catch (_) {} });
/** One case. Each step is a process of its own in the same folder (a restart): it gets the stand-in exchange and the
 *  folder, and its assertions run there */
const agent = (title, ...steps) => {
  if (RUN) { scenarios[title] = steps; return; }
  const port = range + 10 * ++cases;
  test(title, { concurrency: true }, async () => {
    const dir = fs.mkdtempSync(path.join(work, 'a-'));
    for (let i = 0; i < steps.length; i++) {
      const env = { ...process.env, AGENT_SCENARIO: i + '|' + title, AGENT_DIR: dir, AGENT_PORT: String(port) }; delete env.NODE_TEST_CONTEXT;
      const r = await new Promise((done) => execFile(process.execPath, ['--disable-warning=ExperimentalWarning', fileURLToPath(import.meta.url)], { env, timeout: 60000, maxBuffer: 1 << 26 }, (e, out, err) => done({ code: e ? e.code : 0, out, err })));
      assert.ok(r.code === 0 && /@@done/.test(r.out), `step ${i + 1}: ${r.err.slice(0, 1500) || 'ended early'}\n${r.out.slice(-2500)}`);
    }
  });
};
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ''} ${a} is not ${b} ± ${tol}`);
const dir = process.env.AGENT_DIR;

agent('a leader\'s open, add, cut and close are copied in proportion', async (E) => {
  const { X } = E, A = await E.start(dir, await E.folder(dir, AGENT));
  E.leaderTrades(10); await E.wait(5000); near(X.own.size, 2, 1e-9, '$200 at 100');
  E.leaderTrades(5); await E.wait(5000); near(X.own.size, 3, 1e-9);
  E.leaderTrades(-7.5); await E.wait(5000); near(X.own.size, 1.5, 1e-9);
  E.leaderTrades(-7.5); await E.wait(5000); assert.equal(X.own.size, 0); assert.equal(X.orders.length, 4); assert.deepEqual(X.pushes, []);
  const s = await A.status(); assert.equal(s.tripped, null); assert.equal(s.errors, 0);
});

agent('a cut that misses its price is tried again within minutes, up to the cap of a close, and said when it keeps missing', async (E) => {
  const { X } = E; await E.start(dir, await E.folder(dir, AGENT));
  E.leaderTrades(10); await E.wait(5000); E.book(30); E.leaderTrades(-9); await E.wait(5000); assert.equal(X.own.size, 2, 'the best bid is 30 bps under the mark: missed');
  await E.wait(40000); near(X.own.size, 0.2, 1e-9, 'the next try, up to 50 bps'); assert.deepEqual(X.pushes, []); assert.ok(X.orders.every((o) => o.side === 'BUY' || o.reduceOnly));
  E.leaderTrades(9); await E.wait(5000); E.book(0); E.leaderTrades(9); await E.wait(5000); const held = X.own.size;
  E.book(400); E.leaderTrades(-(X.leader.size / 2)); await E.wait(10 * 60000); assert.equal(X.own.size, held, 'the book is 4 % away'); assert.equal(X.pushes.length, 1); assert.match(X.pushes[0], /could not reduce: SOL-USD/);
  E.book(0); await E.wait(6 * 60000); near(X.own.size, held / 2, 0.002); assert.match(X.pushes[1], /reduced: SOL-USD/); assert.equal(X.pushes.length, 2);
});

agent('a cut done by hand, or by an order that seemed lost and went in late, is not done again', async (E) => {
  const { X } = E, A = await E.start(dir, await E.folder(dir, AGENT)), owed = async () => Object.keys((await A.status()).carry).length;
  E.leaderTrades(10); await E.wait(5000); E.book(400); E.leaderTrades(-9); await E.wait(6 * 60000); assert.match(X.pushes.join('|'), /could not reduce: SOL-USD: 1\.8 more/);
  E.byHand(-1.8); await E.wait(60000); E.book(0); await E.wait(10 * 60000); near(X.own.size, 0.2, 1e-9, 'sold by hand'); assert.match(X.pushes.join('|'), /Copy agent reduced/); assert.equal(await owed(), 0); assert.equal(X.pushes.length, 2);
  for (const late of [12000, 45000, 200000]) {   // before the first refresh, and between the looks for it
    E.leaderTrades(10 - X.leader.size); await E.wait(60000); const held = X.own.size; X.lose = late; E.leaderTrades(-5); await E.wait(12 * 60000);
    near(X.own.size, held / 2, 0.002, 'late by ' + late); assert.equal(await owed(), 0);
  }
  E.leaderTrades(5); await E.wait(60000); const held = X.own.size; X.lose = 1e9; E.leaderTrades(-5); await E.wait(5 * 60000); near(X.own.size, held, 1e-9, 'not tried again while it may go in'); await E.wait(60000); near(X.own.size, held / 2, 0.002, 'really lost: done after that');
});

agent('an opening matched late, or followed by reads that fail, belongs to its leader all the same', async (E) => {
  const { X } = E, A = await E.start(dir, await E.folder(dir, AGENT)), flat = async (what) => { E.leaderTrades(-X.leader.size); await E.wait(5 * 60000); near(X.own.size, 0, 1e-9, what + ': closed with the leader'); };
  for (const slow of [20000, 100000]) { X.slow = slow; E.leaderTrades(10); await E.wait(4 * 60000); near(X.own.size, 2, 1e-9, 'matched ' + slow + ' ms late'); assert.equal(Object.keys((await A.status()).marketOwner).length, 1); await flat('matched late'); }
  X.after = () => { X.down = (p) => p !== 'socket'; setTimeout(() => { X.down = null; }, 100000); }; E.leaderTrades(10); await E.wait(8 * 60000); near(X.own.size, 2, 1e-9, 'nothing could be read'); await flat('blind after the order');
  // a cut taken in and matched late is made once, and what the leader sold while an opening was on its way comes off it
  E.leaderTrades(10); await E.wait(60000); X.slow = 45000; E.leaderTrades(-5); await E.wait(12 * 60000); near(X.own.size, 1, 0.002, 'the cut matched late'); await flat('cut late');
  X.lose = 45000; E.leaderTrades(10); await E.wait(10000); E.leaderTrades(-8); await E.wait(12 * 60000); near(X.own.size, 0.4, 0.002, 'the leader sold meanwhile'); await flat('sold meanwhile');
});

agent('killed right after a cut went in, before it was saved: the next start does not cut again', async (E) => {
  const { X } = E; await E.start(dir, await E.folder(dir, AGENT)); E.leaderTrades(10); await E.wait(60000); near(X.own.size, 2, 1e-9);
  X.after = () => { fs.writeFileSync(path.join(dir, 'exchange.json'), JSON.stringify({ own: X.own, leader: X.leader, balance: X.balance })); fs.writeSync(1, '@@done'); process.reallyExit(0); };   // (no handler of the agent runs)
  E.leaderTrades(-5); await E.wait(60000); assert.fail('still running');
}, async (E) => {
  const { X } = E; Object.assign(X, JSON.parse(fs.readFileSync(path.join(dir, 'exchange.json'), 'utf8'))); X.leader.at = E.clock() - 60000; near(X.own.size, 1, 1e-9, 'as the exchange has it');
  for (const f of fs.readdirSync(dir)) if (f.endsWith('.lock')) fs.unlinkSync(path.join(dir, f));
  await E.start(dir, JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8'))); await E.wait(10 * 60000); near(X.own.size, 1, 0.002, 'half of the leader\'s, once'); E.leaderTrades(-X.leader.size); await E.wait(5 * 60000); near(X.own.size, 0, 1e-9);
});

agent('adds too small to copy count for their own leader only', async (E) => {
  const { X } = E, B = '44444444-0000-0000-0000-000000000000'; await E.start(dir, await E.folder(dir, AGENT, (c) => { c.leaders.push({ sid: B, address: '0x' + 'd'.repeat(40), name: '' }); }));
  E.leaderTrades(1, 'small', 40); await E.wait(5000); assert.equal(X.orders.length, 0, '$5 of its $200');
  E.know({ id: 'b1', quantity: '1', subaccountId: B }); E.emit({ e: 'OrderFill', data: { sid: B, t: E.clock(), d: [{ id: 'bf', s: 'SOLUSD', sd: 0, sz: '1', px: '100', oid: 'b1', t: E.clock() }] } }); await E.wait(5000);
  near(X.own.size, 2, 1e-9, 'the second leader\'s own $200, without the first one\'s $5');
});

agent('an add while a cut is still owed is taken off it, not bought on top', async (E) => {
  const { X } = E, A = await E.start(dir, await E.folder(dir, AGENT));
  E.leaderTrades(10); await E.wait(5000); E.book(30); E.leaderTrades(-5); await E.wait(3000); assert.equal(X.own.size, 2);
  E.leaderTrades(2); await E.wait(3000); assert.equal(X.own.size, 2, 'nothing bought'); near((await A.status()).carry[E.SOL], 0.6, 1e-9, 'should hold 1.4');
  E.book(0); await E.wait(60000); near(X.own.size, 1.4, 1e-9);
});

agent('a frozen mark with its book elsewhere: a cut is priced off the book, like a close', async (E) => {
  const { X } = E; X.still = true; await E.start(dir, await E.folder(dir, AGENT));
  E.leaderTrades(10); await E.wait(6 * 60000); E.book(100); await E.wait(3000);   // the mark has stood still for six minutes, its book trades 1 % lower
  E.leaderTrades(-5); await E.wait(5000); near(X.own.size, 1, 1e-9); assert.ok(!X.pushes.some((p) => /under a mark/.test(p)), 'one percent is nothing to be called for');
  E.book(500); await E.wait(3000); E.leaderTrades(-5); await E.wait(5000); near(X.own.size, 0, 1e-9); assert.equal(X.pushes.filter((p) => /SOL-USD: 1 sold about 5\.0% under a mark that has not moved for \d+ minutes/.test(p)).length, 1, 'closed 5 % under the mark: said on the phone, once: ' + X.pushes.join(' | '));
});

agent('a close off a mark that stands still goes out in parts: a part at a price a percent worse is said too, with how much there was to close', async (E) => {
  const { X } = E; X.still = true; await E.start(dir, await E.folder(dir, AGENT));
  E.leaderTrades(10); await E.wait(6 * 60000); X.depth = 0.5; E.book(210); await E.wait(3000); X.after = () => E.book(900); E.leaderTrades(-10); await E.wait(60000); near(X.own.size, 0, 1e-9);
  const said = X.pushes.filter((p) => /under a mark/.test(p)); assert.equal(said.length, 2, said.join(' | ')); assert.match(said[0], /: 0\.5 of 2 sold about 2\.1% under/); assert.match(said[1], /: 0\.5 of 1\.5 sold about 9\.0% under/);
});

agent('what is said once a day comes later when ntfy cannot be reached at that moment', async (E) => {
  const { X } = E; await E.start(dir, await E.folder(dir, AGENT)); X.ntfyDown = true; const often = () => X.pushes.filter((p) => /opens too often/.test(p)).length;
  for (let i = 0; i < 60; i++) { E.leaderTrades(0.12); await E.wait(5000); E.leaderTrades(-X.leader.size); await E.wait(55000); if (i === 30) X.ntfyDown = false; }
  assert.equal(often(), 1, 'once ntfy answers again, and once only');
});

agent('an order that fills in forty small pieces is copied, and cut in proportion', async (E) => {
  const { X } = E; await E.start(dir, await E.folder(dir, AGENT));
  for (let i = 0; i < 40; i++) { E.leaderTrades(1, 'slow', 40); await E.wait(2000); }   // $5 for us each: below the exchange's minimum
  near(X.own.size, 2, 0.11, 'the whole order is $200'); assert.ok(X.orders.length <= 21);
  E.leaderTrades(-20); await E.wait(5000); near(X.own.size, 1, 0.06);
});

agent('a small add to a position the leader held before does not open a copy of the full size', async (E) => {
  const { X } = E; X.leader = { size: 1000, at: E.clock() - 1e6 }; await E.start(dir, await E.folder(dir, AGENT));
  E.leaderTrades(1); await E.wait(5000); assert.equal(X.orders.length, 0, 'its share is $0.20');
  E.leaderTrades(1000); await E.wait(5000); near(X.own.size, 1, 0.01, 'as much again as it held: half the size');
});

agent('positions that run behind the fills: no second cut, no close of what was just opened; a liquidation still closes', async (E) => {
  const { X } = E; await E.start(dir, await E.folder(dir, AGENT)); const hint = () => E.emit({ e: 'PositionUpdate', data: { sid: E.LEADER } });
  X.lag = 8000; E.leaderTrades(10); hint(); await E.wait(30000); near(X.own.size, 2, 1e-9); assert.equal(X.orders.length, 1);
  E.leaderTrades(-5); hint(); await E.wait(20000); hint(); await E.wait(30000); near(X.own.size, 1, 1e-9); assert.equal(X.orders.length, 2);
  X.lag = 0; E.leaderLiquidated(); await E.wait(10000); assert.equal(X.own.size, 0); assert.ok(X.pushes.some((p) => /Leader liquidated/.test(p)));
});

agent('an own order in thirty pieces does not hold up the leader\'s next one', async (E) => {
  const { X } = E; X.pieces = 30; await E.start(dir, await E.folder(dir, AGENT));
  E.leaderTrades(10); await E.wait(2500); const n = X.requests; E.leaderTrades(5); await E.wait(4000); near(X.own.size, 3, 1e-9); assert.ok(X.requests - n < 40, X.requests - n + ' requests');
});

agent('out of sight for an hour: said once, and once when it is over; the stop acts on the first reading', async (E) => {
  const { X } = E, A = await E.start(dir, await E.folder(dir, AGENT));
  E.leaderTrades(10); await E.wait(5000); X.down = () => true; E.drop(); E.price(40); await E.wait(3600000);
  assert.equal(X.pushes.length, 1); assert.match(X.pushes[0], /cannot see the exchange/); X.down = null; await E.wait(3 * 60000);
  assert.ok(X.pushes.some((p) => /sees the exchange again/.test(p))); assert.ok(X.pushes.some((p) => /Copy agent stopped: today's loss/.test(p))); assert.equal(X.pushes.length, 3); assert.ok((await A.status()).tripped);
});

agent('a dry run counts what its closed trades lost, its stop acts on it, and a restart keeps both', async (E) => {
  const { X } = E, A = await E.start(dir, await E.folder(dir, AGENT, (c) => { c.risk.dailyLossStop = 15; }), '--dry');
  E.leaderTrades(10); await E.wait(5000); E.price(95); E.leaderTrades(-10); await E.wait(40000);
  const s = await A.status(); near(s.equity, 1000 - 2 * 5.3 - 0.07, 0.15, 'bought at 100.15, sold at 94.85'); near(s.dayPnl, s.equity - 1000, 1e-9); assert.equal(s.tripped, null); assert.equal(X.orders.length, 0, 'nothing was placed');
  E.leaderTrades(10); await E.wait(5000); E.price(90); await E.wait(40000); assert.match((await A.status()).tripped.why, /today's loss/); near(A.state(true).virtual[E.SOL].size, 200 / 95, 0.01);
}, async (E) => {
  E.price(90); E.X.leader = { size: 10, at: E.clock() - 60000 }; const A = await E.start(dir, JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8')), '--dry');
  const s = await A.status(); near(s.equity, 1000 - 10.7 - 11, 1); near(s.own[E.SOL].size, 200 / 95, 0.01); assert.ok(s.tripped);
});

agent('a message that makes no sense is passed over, and copying goes on', async (E) => {
  const { X } = E, A = await E.start(dir, await E.folder(dir, AGENT));
  E.emit({ e: 'OrderFill', data: { sid: E.LEADER, d: [null] } }); await E.wait(5000); assert.match(A.log(), /could not be used/);
  E.leaderTrades(10); await E.wait(5000); near(X.own.size, 2, 1e-9);
});

agent('an error nobody caught: the phone hears that the copies are on their own, the state is on the disk', async (E) => {
  const { X } = E; await E.start(dir, await E.folder(dir, AGENT)); E.leaderTrades(10); await E.wait(5000);
  const exit = process.exit; let code = null; process.exit = (c) => { code = c; }; process.emit('uncaughtException', new Error('odd')); await E.wait(1000); process.exit = exit;
  assert.equal(code, 1); assert.match(X.pushes[0], /Copy agent ended: an error ended it \(odd\)/);
});

agent('each account has a state of its own: another account\'s is left alone, an older agent\'s is taken over once', async (E) => {
  const { X } = E; X.balance = 500; X.own = { size: 2, cost: 200 }; const cfg = await E.folder(dir, AGENT);
  // an older agent's file, of a richer account: read as this one's, it was a loss of 9,500 USD, and a pending close sold the position
  fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ mode: 'live', equityDayStart: 10000, dayKey: new Date(E.clock()).toISOString().slice(0, 10), dayBaseAt: E.clock() - 1000, equityPeak: 10000, peakSince: E.clock() - 1000, equityNet: true, closing: { [E.SOL]: { why: 'leader closed', since: 1, tries: 1, next: 1 } }, marketOwner: { [E.SOL]: E.LEADER }, orders: [{ id: 'theirs' }] }));
  E.know({ id: 'theirs', subaccountId: '99999999-0000-0000-0000-000000000000' });
  const A = await E.start(dir, cfg); await E.wait(90000); assert.equal(X.own.size, 2); assert.equal(X.orders.length, 0); const s = await A.status(); assert.equal(s.tripped, null); near(s.equity, 700 - 200, 1); assert.deepEqual(X.pushes, []);
  assert.ok(fs.existsSync(path.join(dir, 'state.json')), 'left where it is'); assert.equal(A.state().subaccountId, E.OWN); assert.match(A.log(), /belongs to another account/);
}, async (E) => {
  const d2 = path.join(dir, 'own'), cfg = await E.folder(d2, AGENT); E.know({ id: 'ours', subaccountId: E.OWN });
  fs.writeFileSync(path.join(d2, 'state.json'), JSON.stringify({ mode: 'live', paused: true, orders: [{ id: 'ours' }] }));
  const A = await E.start(d2, cfg); assert.equal((await A.status()).paused, true, 'its pause goes on'); assert.ok(!fs.existsSync(path.join(d2, 'state.json')));
});

agent('a second agent for the same account, or on a port that is taken, does not start', async (E) => {
  const cfg = await E.folder(dir, AGENT); await E.start(dir, cfg);
  const run = (file) => new Promise((done) => execFile(process.execPath, [fileURLToPath(import.meta.url)], { env: { ...process.env, AGENT_SCENARIO: '0|second', AGENT_CONFIG: file }, timeout: 20000 }, (e, out, err) => done({ code: e ? e.code : 0, out: out + err })));
  const same = await run('config.json'); assert.equal(same.code, 1); assert.match(same.out, /port \d+ cannot be used \(another agent/);
  fs.writeFileSync(path.join(dir, 'b.json'), JSON.stringify({ ...cfg, status: { ...cfg.status, port: cfg.status.port + 1 } }));
  const other = await run('b.json'); assert.equal(other.code, 1); assert.match(other.out, /already runs for this account/);
});

agent('sixteen leaders fit on one connection, every one of them heard; a refused stream is said', async (E) => {
  const { X } = E; X.markets = 20; const A = await E.start(dir, await E.folder(dir, AGENT, (c) => { for (let i = 1; i < 16; i++) c.leaders.push({ sid: '33333333-0000-0000-0000-0000000000' + (10 + i), address: '0x' + 'c'.repeat(40), name: '' }); }));
  assert.equal(X.sent.length, 50); assert.equal(X.sent.filter((s) => s.type === 'OrderFill').length, 17); assert.equal(X.sent.filter((s) => s.type === 'Ticker').length, 1); assert.deepEqual(X.pushes, []); assert.match(A.log(), /19 markets are priced from the read/);
  E.leaderTrades(10); await E.wait(5000); near(X.own.size, 2, 1e-9);
  X.refuse = true; E.drop(); await E.wait(10000); assert.equal(X.pushes.length, 1); assert.match(X.pushes[0], /a stream was refused/);
});

agent('a leader who goes in and out all the time costs his copier twenty openings a day, not the whole daily loss', async (E) => {
  const { X } = E, A = await E.start(dir, await E.folder(dir, AGENT)); X.bid = 99.86; X.ask = 100.14;   // 14 bps either side of the mark
  const t0 = E.clock(), b0 = X.balance; let trips = 0;
  while (E.clock() - t0 < 36e5) { E.leaderTrades(0.12); await E.wait(5000); E.leaderTrades(-X.leader.size); await E.wait(5000); trips++; if ((await A.status()).tripped) break; }
  const s = await A.status(); assert.ok(trips > 300, trips + ' round trips'); assert.ok(!s.tripped, 'the daily stop was reached: ' + JSON.stringify(s.tripped));
  assert.equal(X.orders.filter((o) => o.side === 'BUY' && o.filled > 0).length, 20, 'openings copied'); assert.ok(b0 - X.balance < 20, 'lost ' + (b0 - X.balance).toFixed(2)); near(X.own.size, 0, 1e-9, 'every one of them closed again');
  assert.ok(X.pushes.some((p) => /openings|a day/i.test(p)), 'it is said: ' + X.pushes.join(' | ')); assert.equal(X.pushes.length, 1, 'and once: ' + X.pushes.length + ' pushes within the hour');
});

agent('opening with next to nothing and adding the rest is no way around that limit', async (E) => {
  const { X } = E, A = await E.start(dir, await E.folder(dir, AGENT)); X.bid = 99.86; X.ask = 100.14; const b0 = X.balance;
  for (let i = 0; i < 40; i++) { E.leaderTrades(0.001); await E.wait(5000); E.leaderTrades(0.12); await E.wait(5000); E.leaderTrades(-X.leader.size); await E.wait(5000); }
  // (a copy of the full size each time: the opening's $200, then the add up to the market's $1,000)
  assert.equal(X.orders.filter((o) => o.side === 'SELL' && o.filled > 0).length, 20, 'round trips copied'); assert.equal((await A.status()).tripped, null, 'lost ' + (b0 - X.balance).toFixed(2)); near(X.own.size, 0, 1e-9);
  assert.ok(X.pushes.some((p) => /opens too often/.test(p)), 'it is said: ' + X.pushes.join(' | '));
});

agent('nor is cutting nearly all of a position and buying it again; one that is only built up goes on', async (E) => {
  const { X } = E, A = await E.start(dir, await E.folder(dir, AGENT, (c) => { c.sizing = { mode: 'ratio', ratio: 10 }; })); X.bid = 99.86; X.ask = 100.14;
  E.leaderTrades(20); await E.wait(5000); for (let i = 0; i < 30; i++) { E.leaderTrades(1); await E.wait(5000); }
  near(X.own.size, 5, 0.11, 'thirty adds, all of them followed'); assert.equal((await A.status()).missed.length, 0);
  const buys = () => X.orders.filter((o) => o.side === 'BUY' && o.filled > 0).length, had = buys();
  for (let i = 0; i < 40; i++) { E.leaderTrades(-45); await E.wait(5000); E.leaderTrades(45); await E.wait(5000); }
  assert.equal(buys() - had, 19, 'bought again after a cut, with the opening twenty'); assert.ok(X.own.size >= 0 && X.own.size < 0.6, 'the cuts are followed to the end: ' + X.own.size); assert.ok((await A.status()).missed.length > 0);
});

agent('an opening that bought nothing is not one of the twenty, nor is one from a clock that was ahead', async (E) => {
  const { X } = E, A = await E.start(dir, await E.folder(dir, AGENT)); X.bid = 99.4; X.ask = 100.6;   // out of reach of 15 bps
  for (let i = 0; i < 22; i++) { E.leaderTrades(1); await E.wait(5000); E.leaderTrades(-1); await E.wait(5000); }
  assert.equal(X.orders.filter((o) => o.filled > 0).length, 0); X.bid = 99.99; X.ask = 100.01; await E.wait(3000);
  E.leaderTrades(1); await E.wait(8000); near(X.own.size, 2, 1e-9, 'the first one that can be bought'); E.leaderTrades(-1); await E.wait(8000); near(X.own.size, 0, 1e-9);
  const f = path.join(dir, 'state-11111111.json'); fs.writeFileSync(path.join(dir, 'kept.json'), fs.readFileSync(f));
}, async (E) => {
  const { X } = E, f = path.join(dir, 'state-11111111.json'), s = JSON.parse(fs.readFileSync(path.join(dir, 'kept.json'), 'utf8')); assert.equal(s.opens[E.LEADER].length, 1);
  s.opens[E.LEADER] = Array.from({ length: 20 }, (_, i) => E.clock() + 30 * 864e5 + i * 1000); fs.writeFileSync(f, JSON.stringify(s));   // the computer's clock was a month ahead
  await E.start(dir, await E.folder(dir, AGENT)); E.leaderTrades(1); await E.wait(8000); near(X.own.size, 2, 1e-9);
});

agent('an opening that is found on the exchange later counts as well', async (E) => {
  const { X } = E, A = await E.start(dir, await E.folder(dir, AGENT)); X.lose = 12000; E.leaderTrades(1); await E.wait(400000); near(X.own.size, 2, 1e-9);
  assert.equal(((await A.status()).opens || {})[E.LEADER].length, 1);
});

agent('a price that stands still beside a single far bid is not sold to', async (E) => {
  const { X } = E, A = await E.start(dir, await E.folder(dir, AGENT, (c) => { c.sizing.size = 1000; }));
  X.still = true; E.leaderTrades(10); await E.wait(6 * 60000); near(X.own.size, 10, 1e-9);
  X.bid = 90.1; X.ask = 100.01; E.leaderTrades(-10); await E.wait(60000);
  near(X.own.size, 10, 1e-9, 'sold at 90.1 with the mark at 100'); assert.ok((await A.status()).equity > 990); assert.ok(X.pushes.some((p) => /clos/i.test(p)), 'it is said: ' + X.pushes.join(' | '));
  assert.ok(X.pushes.some((p) => /two sides|other side/.test(p) && !/further than a close is ever priced/.test(p)), 'and why: ' + X.pushes.join(' | '));
  X.still = false; X.bid = 99.98; X.ask = 100.02; await E.wait(5 * 60000); near(X.own.size, 0, 1e-9, 'closed once the book is back');
});

if (RUN) {
  scenarios.second = [(E) => E.start(dir, null, '--config', process.env.AGENT_CONFIG)];   // (it ends by itself, or the case above fails)
  const E = await import('./_exchange.mjs'), [step, title] = RUN;
  try { await scenarios[title][Number(step)](E); process.stdout.write('\n@@done\n', () => process.exit(0)); } catch (e) { process.stderr.write(String((e && e.stack) || e), () => process.exit(1)); }
}
