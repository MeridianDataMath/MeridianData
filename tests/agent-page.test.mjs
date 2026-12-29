// The copy agent's page: its settings form against the agent it writes config.json for (every limit the agent knows is
// offered, and nothing it writes stops the agent), and what the page says of the limits of an agent that runs.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { page, fire } from './_dom.mjs';
import { load, root as repo } from './_load.mjs';

const src = fs.readFileSync(path.join(repo, 'agent/copy-agent.mjs'), 'utf8');
const AGENT = vm.runInNewContext(src.slice(src.indexOf('// @pure-begin'), src.indexOf('// @pure-end')) + '\n;({ SETTINGS, LIMITS, checkConfig })', { Math, Number, String, parseFloat, Infinity, Date });
const example = JSON.parse(fs.readFileSync(path.join(repo, 'agent/config.example.json'), 'utf8'));

const tab = page(); mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: Date.UTC(2026, 11, 29, 12) }); console.warn = () => {}; Object.assign(location, { hostname: 'localhost' });
Object.assign(globalThis, { requestAnimationFrame: (f) => setTimeout(f, 16) });
const MD = load(['js/util.js', 'js/api.js', 'js/analytics.js', 'js/ui.js', 'js/router.js', 'js/copy/alerts.js', 'js/copy/sim.js', 'js/pages/copysim.js', 'js/pages/copyagent.js']); MD.setTopbar = () => {};
let running = null;   // the status a running agent answers with; null: none runs
globalThis.fetch = async (url) => { if (!/^http:\/\/127\.0\.0\.1:8790\/status/.test(String(url)) || !running) throw new TypeError('Failed to fetch'); const t = JSON.stringify(running); return { ok: true, status: 200, statusText: '', headers: { get: () => 'application/json' }, text: async () => t, json: async () => JSON.parse(t) }; };
const settle = async (s) => { for (let i = 0; i < s * 4; i++) { mock.timers.tick(250); for (let k = 0; k < 4; k++) await new Promise((r) => setImmediate(r)); } };
async function open(stored = {}) {
  tab.store.clear(); for (const [k, v] of Object.entries(stored)) tab.store.set(k, JSON.stringify(v));
  const root = tab.document.createElement('div'), left = new AbortController(); tab.document.body.appendChild(root);
  MD.copyagentPage.mount(root, { name: 'copytrade', params: {} }, { signal: left.signal, onCleanup() {} }); await settle(6);
  const field = root.querySelectorAll('.row').find((x) => x.textContent === 'openings per leader in 24 h max').querySelector('input');
  return { root, field, leave: () => left.abort(), written: () => JSON.parse(root.querySelectorAll('pre.code').find((x) => /^\{/.test(x.textContent)).textContent), type: (v) => { field.value = v; fire(field, 'input'); fire(field, 'change'); } };
}
const plain = (x) => JSON.parse(JSON.stringify(x));

test('every limit the agent knows is in the config.json the page writes, in the example too, and the agent starts with both', async () => {
  const p = await open(), cfg = p.written(); p.leave();
  for (const [what, c] of [['the page', cfg], ['the example', example]]) {
    for (const k of AGENT.SETTINGS.risk) assert.ok(k in c.risk, what + ' leaves out risk.' + k);
    for (const k of Object.keys(AGENT.LIMITS)) { const got = k in c.risk ? c.risk[k] : c.execution[k]; assert.equal(got, AGENT.LIMITS[k], what + ' starts from the agent\'s own ' + k); }
    assert.deepEqual(plain(AGENT.checkConfig(c)), [], what);
  }
});

test('the limit on openings: what is typed is written, never one the agent refuses, and what an older visit kept gets the default', async () => {
  const p = await open(); assert.equal(p.field.value, 20); assert.match(p.root.textContent, /It copies at most 20 openings of a leader within 24 hours/); assert.match(p.root.textContent, /The limit on openings counts for each leader by itself/);
  for (const [typed, want] of [['5', 5], ['0', 5], ['-3', 5], ['7.9', 7], ['', 20], ['1', 1]]) { p.type(typed); assert.equal(p.written().risk.maxOpensPerDay, want, 'typed ' + JSON.stringify(typed)); assert.deepEqual(plain(AGENT.checkConfig(p.written())), []); }
  // emptied it is 20, and still is after a reload (it was kept as 0, which a reload lifted to 1)
  p.type(''); const kept = JSON.parse(tab.store.get('md.agent.v1')); p.leave(); const back = await open({ 'md.agent.v1': kept }); assert.equal(back.field.value, ''); assert.equal(back.written().risk.maxOpensPerDay, 20); back.leave();
  const old = await open({ 'md.agent.v1': { port: 8790, token: 'x'.repeat(32), cfg: { risk: { maxOrderUsd: 300 } } } }); assert.deepEqual([old.written().risk.maxOrderUsd, old.written().risk.maxOpensPerDay], [300, 20]); old.leave();
});

test('a running agent: its limit is in its line, another one than the page\'s is said, and one too old to have it too', async () => {
  const risk = { ...example.risk, maxOpensPerDay: 5 }, seen = { 'md.agent.seen': true };
  running = { dry: true, ws: 'open', signer: '0x' + '1'.repeat(40), subaccountId: 's', leaders: [], orders: [], own: {}, risk, equity: 100, balance: 100, unsettled: 0, uptime: 1000, ownAt: Date.now(), missed: [{ at: Date.now(), leader: 'x', ticker: 'BTC-USD', kind: 'open', q: 1, why: 'more openings within 24 hours than risk.maxOpensPerDay' }] };
  let p = await open(seen); assert.match(p.root.textContent, /at most \$1,000 per order, \$5,000 per position, 5 openings per leader in 24 h/); assert.match(p.root.textContent, /still has other openings per leader: download config\.json and restart it/);
  assert.match(p.root.textContent, /beyond the openings you allow in 24 hours/); assert.doesNotMatch(p.root.textContent, /an older one/); p.type('5'); await settle(1); assert.doesNotMatch(p.root.textContent, /still has other/);
  running = { ...running, risk: { ...risk, maxOpensPerDay: 8 } }; await settle(4); assert.match(p.root.textContent, /per position, 8 openings per leader in 24 h/, 'started again with another limit while the page is open'); p.leave();
  running = { ...running, risk: { ...risk, maxOpensPerDay: undefined } };
  p = await open(seen); assert.match(p.root.textContent, /The running agent is an older one: it has no limit on openings and may not start with this config\.json\. Download copy-agent\.mjs again/); assert.match(p.root.textContent, /\$5,000 per position/); assert.doesNotMatch(p.root.textContent, /\$5,000 per position, /); p.leave(); running = null;
});
