// The check that opens every page before a deploy (scripts/check-pages.mjs) as a program: its exit code, and how it starts a Chrome, talks to it and
// leaves nothing of it behind. Chrome itself is a stand-in here (tests/_chrome.mjs); what the check makes of what it sees is in pages-check.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { plans, started } from './_chrome.mjs';
import { root } from './_load.mjs';
import { TIMES, main as check } from '../scripts/check-pages.mjs';

const VIG = { broken: '/predict/vig' }, LACKS = /::error title=A page is broken::\/predict\/vig: js\/a\.js is not there\n/;
/** A place of its own: a finished site without content, what the health job is told, the folder where Chrome's profile goes */
const place = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chrome-test-')), at = (f) => path.join(dir, f); for (const d of ['dist', 'temp']) fs.mkdirSync(at(d)); for (const f of ['_headers', 'index.html']) fs.writeFileSync(at('dist/' + f), ''); test.after(() => { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } catch (_) {} });
  return { args: ['--dist', at('dist'), '--chrome', path.join(root, 'package.json'), '--only', '/predict', '--jobs', '12'], env: { GITHUB_OUTPUT: at('out.txt'), TMPDIR: at('temp'), TMP: at('temp'), TEMP: at('temp') }, told: () => (fs.existsSync(at('out.txt')) ? fs.readFileSync(at('out.txt'), 'utf8') : ''), left: () => fs.readdirSync(at('temp')) };
};
/** main() with the real way to start a Chrome, and short waits */
const look = async (version, todo, times = {}) => {
  const p = place(), env = { ...p.env, NEW_VERSION: version }, before = Object.keys(env).map((k) => [k, process.env[k]]), was = { ...TIMES }, said = []; plans.splice(0, plans.length, ...todo); started.length = 0; Object.assign(process.env, env); Object.assign(TIMES, { ask: 5, quiet: 1 }, times);
  let code; try { code = await check(p.args, { log: (s) => said.push(s) }); } finally { Object.assign(TIMES, was); for (const [k, v] of before) if (v == null) delete process.env[k]; else process.env[k] = v; }
  assert.deepEqual(p.left(), [], 'its folder is gone'); assert.ok(started.every(({ child }) => child.exitCode !== null || child.signalCode !== null), 'its process has ended'); return { code, text: said.join('\n') + '\n', told: p.told(), chromes: started.length, args: started[0].args };
};

test('as the deploy starts it: the exit code stops it or lets it go on', async () => {
  const run = (version, todo) => new Promise((done) => { const p = place(); execFile(process.execPath, ['--import', pathToFileURL(path.join(root, 'tests/_chrome.mjs')).href, path.join(root, 'scripts/check-pages.mjs'), ...p.args], { cwd: root, env: { ...process.env, ...p.env, NEW_VERSION: version, CHROME_PLANS: JSON.stringify(todo) } }, (e, out, err) => done({ code: e ? e.code : 0, text: out + err, told: p.told(), left: p.left() })); });
  const LEFT = { on: ['Page.navigate', 4], then: 'exit' }, [good, bad, gone, wrong, left, twice] = await Promise.all([run('true', [{}]), run('false', [VIG]), run('true', [{ at: 'exit' }]), run('true', [{ on: ['Runtime.evaluate', 1], then: 'refuse' }, VIG]), run('true', [LEFT, LEFT]), run('false', [{ on: ['Runtime.evaluate', 1], then: 'twice' }])]);
  assert.equal(good.code, 0, good.text); assert.match(good.text, /pages: 11 opened in \S+ s, all in order\n/); assert.equal(good.told, '');
  assert.equal(bad.code, 1, bad.text); assert.match(bad.text, LACKS); assert.equal(bad.told, '');
  assert.equal(gone.code, 0, gone.text); assert.match(gone.text, /Chrome did not start: it ended with 1/); assert.equal(gone.told, 'unchecked=Chrome did not start\n');
  assert.equal(wrong.code, 0, 'an answer that did not come between two documents is no trouble: ' + wrong.text);
  assert.equal(left.code, 1, 'two Chromes that end with pages open: a new version waits. ' + JSON.stringify(left.text)); assert.match(left.text, /\n::error title=Pages not checked::Chrome ended on the way \(at \/predict, [^)]+\): a new version waits for the next run then, and the new data with it\./); assert.equal(left.told, '');
  assert.equal(twice.code, 0, 'an answer nobody waits for (any more) does not end the run: ' + JSON.stringify(twice.text)); assert.match(twice.text, /, all in order\n/);
  for (const r of [good, bad, gone, wrong, left, twice]) assert.deepEqual(r.left, []);
});

test('Chrome gets a profile of its own and reaches no server but the site\'s own', async () => {
  const r = await look('true', [{}]); assert.equal(r.code, 0, r.text); assert.equal(r.chromes, 1); assert.ok(r.args.includes('--host-resolver-rules=MAP site.localhost 127.0.0.1, MAP * ~NOTFOUND'), r.args.join(' ')); assert.ok(r.args.some((a) => /^--user-data-dir=.+temp.pages-/.test(a)), r.args.join(' '));
  const bad = await look('false', [VIG]); assert.equal(bad.code, 1); assert.match(bad.text, LACKS);
});

/** Trouble in every Chrome: a second one is tried, the trouble is told, and nothing of them stays */
const troubled = async (why, plan, times) => { const r = await look('false', [plan], times); assert.equal(r.code, 0, r.text); assert.equal(r.told.replace(/ \(at \/[^)]+\)/, ''), `unchecked=${why}\n`, r.text); assert.equal(r.chromes, 2); };

test('a Chrome that ends or refuses on the way', async () => {
  await troubled('Chrome ended on the way', { on: ['Page.navigate', 4], then: 'exit' }); await troubled('Chrome answered: No target with given id found', { on: ['Target.attachToTarget', 4], then: 'refuse' });
});

test('a Chrome that does not start: it ends at once, never says where it answers, or gives no answer there', async () => {
  for (const [at, start] of [['exit', TIMES.start], ['silent', 300], ['deaf', 1500]]) await troubled('Chrome did not start', { at }, { start });
});

test('a Chrome that hangs up, and one that does not close when it is asked to: both are ended, and the second one went on', async () => {
  const r = await look('false', [{ on: ['Page.navigate', 4], then: 'cut' }, { stays: true }]); assert.equal(r.code, 0, r.text); assert.match(r.text, /Chrome ended on the way \(at \/predict, [^)]+\): a second Chrome goes on\npages: 11 opened in \S+ s, all in order\n/); assert.equal(r.told, ''); assert.equal(r.chromes, 2);
});
