// Loads the site's classic scripts (they attach to window.MD) into this Node process, the way the snapshot builder does.
// Only DOM-free modules: util, api, analytics, the copy engines and the Predict analytics. node --test runs every test
// file in its own process, so each file gets a fresh MD.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { mock } from 'node:test';
import { fileURLToPath } from 'node:url';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// MD_SCRIPTS=dist runs the tests on the scripts of that folder: the deploy of a new version does, once it has made them smaller. Two kinds
// of file do not go out and come from here all the same (js/dev/, the copy agent's page)
const out = process.env.MD_SCRIPTS ? path.resolve(root, process.env.MD_SCRIPTS) : root;
const from = (f) => path.join(/^js\/(?:dev\/|pages\/copyagent\.js$)/.test(f) ? root : out, f);

// No test asks the network, this machine's own servers apart: what stands in for the exchange is in the test. (One asked the
// live exchange for a position's fills: with that not answering, no deploy would have gone out.)
const net = globalThis.fetch;
globalThis.fetch = async (url, o) => { if (/^https?:\/\/(127\.0\.0\.1|localhost)[:/]/.test(String((url && url.url) || url))) return net(url, o); throw new TypeError('a test asked the network for ' + ((url && url.url) || url)); };

export function load(files) {
  globalThis.window = globalThis;
  globalThis.localStorage = globalThis.localStorage || { getItem: () => null, setItem() {}, removeItem() {} };
  if (!globalThis.window.addEventListener) globalThis.window.addEventListener = () => {};
  for (const f of files) vm.runInThisContext(fs.readFileSync(from(f), 'utf8'), { filename: f });
  return globalThis.MD;
}

// How long something takes is never measured in seconds of the wall clock, nor waited for: a busy machine takes longer
/** Runs f(pass) on a clock of its own: `pass(ms)` moves it on by that much, every timer due in its turn, with what waits on it */
export async function withClock(f) {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: Date.now() });
  const turn = () => new Promise((r) => setImmediate(r)), pass = async (ms) => { const step = Math.max(1, Math.ceil(ms / 1000)); await turn(); for (let t = 0; t < ms; t += step) { mock.timers.tick(Math.min(step, ms - t)); await turn(); } };
  try { return await f(pass); } finally { mock.timers.reset(); }
}
/** The processor time f takes, in ms */
export function cpu(f) { const c = process.cpuUsage(); f(); const d = process.cpuUsage(c); return (d.user + d.system) / 1000; }

/** assert two numbers agree to `eps` (money: a hundredth of a cent by default) */
export function near(assert, actual, expected, eps = 1e-6, msg) {
  assert.ok(Number.isFinite(actual), `${msg || 'value'} is not a number: ${actual}`);
  assert.ok(Math.abs(actual - expected) <= eps, `${msg || 'value'}: expected ${expected}, got ${actual}`);
}
