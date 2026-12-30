// The deploy's own scripts: the Predict snapshot gate (scripts/check-snapshot.mjs), the files a failed build takes from the
// live site (scripts/keep-live.mjs, against a fake fetch) and the versioned addresses of the scripts and stylesheets
// (scripts/version-assets.mjs), and what the workflow's steps hand each other. The health job after it has a file of its
// own (deploy-health.test.mjs). No network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { pipeline } from 'node:stream';
import { spec } from 'node:test/reporters';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
import { pick, problems, usage, excludedWallets, MAX_FILES, MAX_AGE, NEAR, NAME } from '../scripts/check-snapshot.mjs';
import { keepLeaderboard, keepLevels, keepFx } from '../scripts/keep-live.mjs';
import { versionPage, unversioned, buildId, stampBuild, nameFor, toKeep, KEEP_MAX, main as nameAssets } from '../scripts/version-assets.mjs';
import { PAGES } from '../scripts/build-pages.mjs';
import notes from './_notes.mjs';
import plain from './_spec.mjs';
import { tmp } from './_tmp.mjs';

const put = (dir, rel, text) => { const p = path.join(dir, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); };
const W = (n) => '0x' + String(n).repeat(40).slice(0, 40);
/** the processor time used so far, in ms (a computer that stands still for a while uses none) */
const used = () => process.cpuUsage().user / 1000;

test('the snapshot gate takes only published names, never a link, and drops a left-out wallet\'s file', () => {
  const d = tmp(); const ex = excludedWallets();
  assert.ok(ex.size >= 1, 'the site\'s list is read'); const out = Array.from(ex)[0];
  put(d, 'predict.json', '{}'); put(d, 'predict-status.json', '{}'); put(d, `bettors/${W(1)}.json`, '{}'); put(d, `bettors/${out}.json`, '{}');
  put(d, 'questions/0x' + 'a'.repeat(64) + '.json', '{}'); put(d, 'slips/0f.json', '{}');
  put(d, 'notes.txt', 'x'); put(d, 'bettors/readme.json', '{}'); put(d, 'bettors/0x' + 'A'.repeat(40) + '.json', '{}'); put(d, 'deep/predict.json', '{}'); put(d, '.git/predict.json', '{}');
  let linked = false; try { fs.symlinkSync(path.join(d, 'predict.json'), path.join(d, 'predict-ideas.json')); linked = true; } catch (_) {}   // Windows may refuse links without rights
  assert.deepEqual(pick(d, ex), ['bettors/' + W(1) + '.json', 'predict-status.json', 'predict.json', 'questions/0x' + 'a'.repeat(64) + '.json', 'slips/0f.json']);
  if (linked) assert.ok(!pick(d, ex).includes('predict-ideas.json'), 'a link is not copied');
  assert.ok(NAME.test('predict-ideas.json')); assert.ok(NAME.test('predict-questions.json'), 'the questions, written apart from predict.json');
});

test('the snapshot gate refuses what is not JSON, too big, too many, or without Predict data', () => {
  const ok = { name: 'predict.json', size: 50, text: JSON.stringify({ agg: {}, predictions: 3 }) };
  const st = { name: 'predict-status.json', size: 20, text: '{"builtAt":1792800000000}' };
  assert.deepEqual(problems([ok, st]), []);
  assert.match(problems([ok, { name: 'predict-status.json', size: 2, text: '{}' }]).join(), /no predict-status\.json with a build time/);
  assert.match(problems([ok]).join(), /no predict-status\.json with a build time/, 'the status file is required');
  // a snapshot built with an older wallet list: refused, without naming the wallet (the run's log is public)
  const left = '0x' + 'e'.repeat(40), ex = new Set([left]);
  const named = problems([ok, st, { name: 'slips/0a.json', size: 60, text: JSON.stringify({ slips: { x: { p: left.toUpperCase().replace('0X', '0x') } } }) }], ex).join();
  assert.match(named, /older wallet list than the site's: update the snapshot machine/); assert.ok(!named.includes(left) && !named.includes('slips'));
  assert.deepEqual(problems([ok, st, { name: 'bettors/' + left + '.json', size: 2, text: '{"address":"' + left + '"}' }], ex), [], 'its own file is dropped by pick, not refused');
  // a listed wallet's USDe transfer with a left-out one, named under "From / to": refused the same way
  const peerFile = (other) => ({ name: 'bettors/0x' + '1'.repeat(40) + '.json', size: 90, text: JSON.stringify({ cash: { xf: [[1792800000000, 25, other, '0xtx']] } }) });
  assert.match(problems([ok, st, peerFile(left)], ex).join(), /older wallet list than the site's/);
  assert.deepEqual(problems([ok, st, peerFile(null)], ex), [], 'blanked by the builder: fit');
  assert.match(problems([ok, st, { name: 'slips/00.json', size: 3, text: '{"x' }]).join(), /slips\/00\.json is not JSON/);
  assert.match(problems([ok, st, { name: 'questions/x.json', size: 26e6, text: '{}' }]).join(), /over 25 MB/);
  assert.match(problems([{ name: 'predict.json', size: 9, text: JSON.stringify({ error: 'Error: boom\n at x', builtAt: 1 }) }]).join(), /holds no Predict data \(its build failed: Error: boom\)/);
  assert.match(problems([{ name: 'predict-status.json', size: 2, text: '{}' }]).join(), /no predict\.json/);
  // a predict.json whose questions are in a file of their own comes with that file
  const split = { name: 'predict.json', size: 40, text: JSON.stringify({ agg: { bettors: [] }, predictions: 5, questionsFile: 'predict-questions.json' }) };
  assert.match(problems([split, st]).join(), /names predict-questions\.json, which the snapshot lacks/);
  assert.deepEqual(problems([split, st, { name: 'predict-questions.json', size: 25, text: '{"questionsWithOi":[]}' }]), []);
  const many = Array.from({ length: MAX_FILES + 1 }, (_, i) => ({ name: `bettors/${i}.json`, size: 2, text: '{}' }));
  assert.match(problems([ok].concat(many)).join(), new RegExp(`${MAX_FILES + 2} files, more than`));
  assert.match(problems([ok, { name: 'bettors/a.json', size: 140e6, text: '{}' }, { name: 'bettors/b.json', size: 20e6, text: '{}' }]).join(), /MB in all, more than/);
});

// a small but whole snapshot, as the builder writes one: two bettors, a maker, two questions, three predictions
const DAY = 86400000, C = (n) => '0x' + String(n).repeat(64).slice(0, 64), pid = (n) => '0x' + (n + 'f').repeat(64).slice(0, 64);
const snap = (builtAt, over = {}) => {
  const ids = [pid(1), pid(2), pid(3)], health = { complete: true, failed: [] }, o = {
    'predict.json': { builtAt, predictions: 300, questionsFile: 'predict-questions.json', health, agg: { bettors: [{ address: W(1) }, { address: W(2) }], makers: [{ address: W(3) }], tape: [{ id: ids[0] }], bigBets: [{ id: ids[1] }], bigWins: [] } },
    'predict-status.json': { builtAt, predictions: 300, health },
    'predict-questions.json': { builtAt, questionsWithOi: [{ id: C(7) }, { id: C(8) }] },
    'predict-ideas.json': { builtAt, ideas: [{ id: ids[2] }] },
  };
  for (const n of [1, 2, 3]) o[`bettors/${W(n)}.json`] = { address: W(n) };
  for (const n of [7, 8]) o[`questions/${C(n)}.json`] = { id: C(n) };
  for (const id of ids) { const f = `slips/${id.slice(2, 4)}.json`; (o[f] = o[f] || { slips: {} }).slips[id] = { t: 1 }; }
  for (const [k, v] of Object.entries(over)) { if (v === null) delete o[k]; else o[k] = Object.assign({}, o[k], v); }
  return o;
};
const files = (o) => Object.entries(o).map(([name, v]) => { const text = JSON.stringify(v); return { name, size: text.length, text }; });

test('the snapshot gate refuses one that is incomplete, old, from the future, in parts of different builds or lacking what it names', () => {
  const now = Date.UTC(2026, 11, 24, 12, 18), at = now - 9 * 60000, why = (o, opts) => problems(files(o), null, Object.assign({ now }, opts)).join(' | ');
  assert.equal(why(snap(at)), '', 'a whole one passes');
  assert.match(why(snap(at, { 'predict-status.json': { health: { complete: false, failed: [] } } })), /^it says it is incomplete/);
  assert.match(why(snap(at, { 'predict.json': { health: { complete: false } } })), /^it says it is incomplete/);
  // its age: a week at most, and no build time still to come
  assert.equal(why(snap(now - MAX_AGE + 60000)), ''); assert.match(why(snap(now - MAX_AGE - DAY)), /^built 8\.0 days ago: none over 7 days old is taken$/);
  assert.equal(why(snap(now + 8 * 60000)), '', 'a clock a little ahead'); assert.match(why(snap(Date.UTC(2031, 0, 1))), /^built 2031-01-01T00:00Z, which is still to come/);
  // parts of two builds
  assert.match(why(snap(at, { 'predict-questions.json': { builtAt: at - 1800000 } })), /^its parts were built at different times: predict\.json 2026-12-24T12:09Z.*predict-questions\.json 2026-12-24T11:39Z/);
  // what it names and does not hold, by number: no address goes into the log
  const lack = why(snap(at, { [`bettors/${W(2)}.json`]: null })); assert.equal(lack, 'it lacks 1 of the 3 wallet files it names'); assert.ok(!lack.includes('0x'));
  assert.equal(why(snap(at, { [`bettors/${W(3)}.json`]: null })), 'it lacks 1 of the 3 wallet files it names', 'a maker\'s too');
  assert.equal(why(snap(at, { [`questions/${C(8)}.json`]: null })), 'it lacks 1 of the 2 question files it names');
  assert.equal(why(snap(at, { [`slips/${pid(3).slice(2, 4)}.json`]: null })), 'it lacks 1 of the 3 slip files it names');
  assert.equal(why(snap(at, { [`slips/${pid(1).slice(2, 4)}.json`]: { slips: null } })), '', 'one prediction missing in its file stops no deploy');
  // odd values break nothing
  for (const odd of [{ builtAt: 1e99 }, { builtAt: 'x' }, { builtAt: at, agg: { bettors: 'x', makers: [null, 5], tape: {} } }]) assert.equal(typeof why(snap(at, { 'predict.json': odd })), 'string');
});

test('the snapshot gate compares with the last accepted one: no step back, no sharp drop, unless it is meant', () => {
  const now = Date.UTC(2026, 11, 24, 12, 18), at = now - 9 * 60000, last = { builtAt: at - 3600000, predictions: 300, bettors: 2 };
  const why = (o, opts) => problems(files(o), null, Object.assign({ now, last }, opts)).join(' | '), less = (n) => ({ 'predict.json': { predictions: n } });
  assert.equal(why(snap(at)), ''); assert.equal(why(snap(at, less(285))), '', '5% fewer: still taken');
  assert.match(why(snap(at, less(284))), /^284 predictions, where the last accepted one had 300 \(if that is meant, run the workflow once by hand with accept_drop ticked\)$/);
  assert.match(why(snap(at), { last: { builtAt: at, predictions: 300, bettors: 3 } }), /^2 bettors, where the last accepted one had 3/);
  assert.match(why(snap(at - 2 * 3600000)), /^built 2026-12-24T10:09Z, before the last accepted one \(2026-12-24T11:09Z\)/, 'an old copy pushed again');
  assert.equal(why(snap(at), { last: { builtAt: at, predictions: 300, bettors: 2 } }), '', 'the same one again (the machine missed a build)');
  assert.equal(why(snap(at - 2 * 3600000, less(100)), { acceptDrop: true }), '', 'meant: let through');
  assert.match(why(snap(at, { ...less(100), 'predict-status.json': { health: { complete: false } } }), { acceptDrop: true }), /incomplete/, 'which waives the comparison only');
});

test('the snapshot gate refuses a damaged shape: a part the last one had, a questions file without questions, files that hold nothing', () => {
  const now = Date.UTC(2026, 11, 24, 12, 18), at = now - 9 * 60000, last = { builtAt: at - 3600000, predictions: 300, bettors: 2, parts: ['bettors', 'makers', 'tape', 'daily'] };
  const why = (o, opts) => problems(files(o), null, Object.assign({ now, last }, opts)).join(' | '), agg = snap(at)['predict.json'].agg, whole = (over) => snap(at, { 'predict.json': { agg: { ...agg, daily: [], ...over } } });
  assert.equal(why(whole()), ''); assert.match(why(whole({ daily: null })), /^predict\.json has no daily, which the last accepted one had \(if that is meant/); assert.equal(why(whole({ daily: null }), { acceptDrop: true }), '');
  assert.equal(why(snap(at), { last: { builtAt: at - 1, predictions: 300, bettors: 2 } }), '', 'an accepted one that says nothing of its parts');
  const none = { ...whole(), 'predict-questions.json': { builtAt: at, questionsWithOi: [] } }; assert.match(why(none), /^its questions file lists no question/); assert.equal(why(none, { last: null }), '', 'nothing to compare with');
  const hollow = files(whole()).map((f) => (f.name === `bettors/${W(1)}.json` ? { ...f, size: 2, text: '{}' } : f)); assert.match(problems(hollow, null, { now, last }).join(' | '), /^1 of its wallet, question and slip files hold nothing$/);
});

const GATE = path.join(root, 'scripts/check-snapshot.mjs');
/** The gate as the workflow's step runs it: a checkout, data/ and the kept copy as folders → what it did */
const gate = (dir, checkout, { accept = '', args } = {}) => {
  const from = path.join(dir, '.snap-repo'), to = path.join(dir, 'data'), kept = path.join(to, 'cache/predict-accepted'), out = path.join(dir, 'output'); fs.rmSync(from, { recursive: true, force: true });
  if (checkout) fs.mkdirSync(from, { recursive: true }); for (const [k, v] of Object.entries(checkout || {})) put(from, k, typeof v === 'string' ? v : JSON.stringify(v)); fs.writeFileSync(out, '');
  const r = spawnSync(process.execPath, [GATE, '--from', from, '--to', to].concat(args || ['--accepted', kept]), { encoding: 'utf8', env: Object.assign({}, process.env, { GITHUB_OUTPUT: out, ACCEPT_DROP: accept }) });
  const read = (p) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (_) { return null; } };
  return { code: r.status, log: r.stdout + r.stderr, output: fs.readFileSync(out, 'utf8'), live: read(path.join(to, 'predict.json')), kept: read(path.join(kept, 'predict.json')), keptDir: kept, to };
};

test('a refused snapshot is replaced by the last accepted one, which is renewed about every hour; without one the run fails', () => {
  const dir = tmp(), t0 = Date.now() - 5 * 3600000, bad = (at) => snap(at, { [`bettors/${W(2)}.json`]: null });
  // no copy yet: a refusal stops the run, as before
  const first = gate(dir, bad(t0)); assert.equal(first.code, 1); assert.match(first.log, /::error::Predict snapshot refused: it lacks 1 of the 3 wallet files/); assert.match(first.log, /::error::and no earlier accepted Predict snapshot can go out instead \(none is kept\)/); assert.equal(first.live, null);
  // the first accepted one is kept, one half an hour newer is not, one about an hour newer is (a build comes a few minutes early or late)
  const a = gate(dir, snap(t0)); assert.equal(a.code, 0, a.log); assert.equal(a.output, 'keep=true\n'); assert.equal(a.kept.builtAt, t0); assert.match(a.log, /of its limits: 12 of 8000 files \(0 %\), 0\.0 of 150\.0 MB \(0 %\), 0\.0 of 25\.0 MB in one file \(0 %\)/); assert.ok(!/::warning::/.test(a.log), a.log);
  const b = gate(dir, snap(t0 + 1800000)); assert.equal(b.output, ''); assert.equal(b.kept.builtAt, t0); assert.equal(b.live.builtAt, t0 + 1800000);
  const h = gate(dir, snap(t0 + 55 * 60000)); assert.equal(h.output, 'keep=true\n'); assert.equal(h.kept.builtAt, t0 + 55 * 60000);
  const c = gate(dir, snap(t0 + 4 * 3600000)); assert.equal(c.output, 'keep=true\n'); assert.equal(c.kept.builtAt, t0 + 4 * 3600000);
  // refused: the kept one goes out, whole, in place of it, with the reason for the health job
  fs.rmSync(path.join(dir, 'data/predict.json')); const d = gate(dir, bad(t0 + 4.5 * 3600000)); assert.equal(d.code, 0, d.log); assert.equal(d.live.builtAt, t0 + 4 * 3600000);
  assert.ok(fs.existsSync(path.join(d.to, `bettors/${W(2)}.json`))); assert.match(d.log, /::warning::Predict snapshot refused: it lacks 1 of the 3 wallet files/); assert.ok(!/::error::/.test(d.log));
  assert.match(d.output, /^refused=it lacks 1 of the 3 wallet files it names \(the one published was built 20\S+Z, 1\.0 h ago\)\n$/); assert.equal(d.kept.builtAt, t0 + 4 * 3600000, 'the copy stays as it is');
  // a repository that could not be read (the workflow leaves no folder then), an empty one, a file that is not JSON: the same
  assert.match(gate(dir, null).output, /^refused=its repository, MeridianData-snapshots, could not be read: see on GitHub that it is still there and public; if it is, there is nothing to do \(the one published was built 20\S+Z, 1\.0 h ago\)\n$/);
  for (const checkout of [{}, { 'predict.json': '<!doctype html>' }]) { const r = gate(dir, checkout); assert.equal(r.code, 0, r.log); assert.match(r.output, /^refused=[^\n]+\n$/); }
  // a real drop, let through once by hand, becomes the new measure at once
  const small = (at) => snap(at, { 'predict.json': { predictions: 100 } }); assert.equal(gate(dir, small(t0 + 4.6 * 3600000)).live.builtAt, t0 + 4 * 3600000);
  const forced = gate(dir, small(t0 + 4.6 * 3600000), { accept: 'true' }); assert.equal(forced.live.predictions, 100); assert.equal(forced.output, 'keep=true\n'); assert.equal(gate(dir, small(t0 + 4.7 * 3600000)).live.predictions, 100);
  // a copy that came back in part is not published
  fs.rmSync(path.join(forced.keptDir, `bettors/${W(1)}.json`)); const e = gate(dir, {}); assert.equal(e.code, 1); assert.match(e.log, /can go out instead \(it lacks 1 of the 3 wallet files it names\): nothing is deployed/);
  // the old call, without a copy: as before
  const plain = gate(tmp(), snap(t0), { args: [] }); assert.equal(plain.code, 0); assert.equal(plain.output, ''); assert.equal(plain.kept, null);
});

test('a build whose read of the claims failed leaves their time out: accepted, while one without its list of makers is not', () => {
  const dir = tmp(), at = Date.now() - 3600000, agg = snap(at)['predict.json'].agg, one = (t, over) => snap(t, { 'predict.json': { agg: { ...agg, claimAt: t, claimOnChain: true, ...over } } });
  assert.equal(gate(dir, one(at)).kept.agg.claimOnChain, true); const later = gate(dir, one(at + 1800000, { claimAt: undefined, claimOnChain: undefined })); assert.equal(later.output, '', later.log); assert.equal(later.live.builtAt, at + 1800000);
  assert.match(gate(dir, one(at + 1800000, { makers: undefined })).output, /^refused=[^\n]*predict\.json has no makers, which the last accepted one had/);
});

test('what a refused snapshot says of itself stays on one line, in the log and in the step\'s outputs', () => {
  const dir = tmp(), at = Date.now() - 600000; gate(dir, snap(at));
  const r = gate(dir, { 'predict.json': { builtAt: at, error: 'Error: x\r::error::y', agg: null }, 'predict-status.json': { builtAt: at } });
  assert.equal(r.code, 0); assert.equal(r.output.split('\n').length, 2, JSON.stringify(r.output)); assert.ok(!/\r/.test(r.output) && !/(^|\r|\n)::error::y/.test(r.log), JSON.stringify(r.log));
});

test('the snapshot\'s limits are told from 70 percent on', () => {
  const list = (n, size) => Array.from({ length: n }, () => ({ size }));
  assert.deepEqual(usage(list(MAX_FILES * NEAR, 1)).map((u) => u.share >= NEAR), [true, false, false]);
  assert.deepEqual(usage(list(6, 18e6)).map((u) => u.share >= NEAR), [false, true, true]); assert.deepEqual(usage(list(2297, 16e3)).map((u) => u.share >= NEAR), [false, false, false], 'as it is today');
  const dir = tmp(), at = Date.now() - 600000, r = gate(dir, snap(at, { 'slips/00.json': { pad: 'x'.repeat(18e6) } })); assert.equal(r.code, 0, r.log.slice(0, 400));
  assert.match(r.log, /::warning::the Predict snapshot has reached 72 % of a limit \(18\.0 of 25\.0 MB in one file\)/);
});

const fakeSite = (files) => async (url) => {
  const rel = url.replace(/^https:\/\/site\.test\//, '');
  return rel in files ? { ok: true, status: 200, text: async () => (typeof files[rel] === 'string' ? files[rel] : JSON.stringify(files[rel])) } : { ok: false, status: 404, text: async () => '' };
};

test('a perps build that wrote nothing deploys the published leaderboard again; one that wrote a file keeps it', async () => {
  const d = tmp(); const site = 'https://site.test';
  const live = { builtAt: Date.UTC(2026, 9, 23, 22, 0), rows: [{ sid: 'a' }] };
  const said = await keepLeaderboard({ site, data: d, fetchImpl: fakeSite({ 'data/leaderboard.json': live }) });
  assert.match(said, /the published one \(built 2026-10-23T22:00:00\.000Z\) goes out again/);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(d, 'leaderboard.json'), 'utf8')), live);
  fs.writeFileSync(path.join(d, 'leaderboard.json'), '{"rows":[{"sid":"new"}]}');
  assert.equal(await keepLeaderboard({ site, data: d, fetchImpl: fakeSite({ 'data/leaderboard.json': live }) }), null);
  assert.equal(JSON.parse(fs.readFileSync(path.join(d, 'leaderboard.json'), 'utf8')).rows[0].sid, 'new', 'this run\'s file stays');
  const e = tmp(); assert.match(await keepLeaderboard({ site, data: e, fetchImpl: fakeSite({ 'data/leaderboard.json': { rows: [] } }) }), /not read \(it has no rows\)/);
  assert.equal(fs.existsSync(path.join(e, 'leaderboard.json')), false, 'an empty published file is not deployed');
  // a file cut short (a build stopped mid-write) is replaced by the published one
  const g = tmp(); fs.writeFileSync(path.join(g, 'leaderboard.json'), '{"builtAt":1,"rows":[{"sid":"a"},{"si');
  assert.match(await keepLeaderboard({ site, data: g, fetchImpl: fakeSite({ 'data/leaderboard.json': live }) }), /left a leaderboard.json that is not one: the published one/);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(g, 'leaderboard.json'), 'utf8')), live);
  // the live one unreadable too: the last one built here (the deploy's cache) goes out, rather than none
  const k = tmp(); fs.mkdirSync(path.join(k, 'cache'), { recursive: true });
  const kept = { builtAt: Date.UTC(2026, 9, 23, 21, 30), rows: [{ sid: 'k' }] };
  fs.writeFileSync(path.join(k, 'cache', 'leaderboard-last.json'), JSON.stringify(kept));
  assert.match(await keepLeaderboard({ site, data: k, fetchImpl: fakeSite({}) }), /not read \(HTTP 404\): the last one built here \(built 2026-10-23T21:30:00\.000Z\) goes out instead/);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(k, 'leaderboard.json'), 'utf8')), kept);
  // the published file is without the curves the accounts' cards are drawn from: the same build's own copy, which has them, goes
  // out in its place, and so does a newer one (its deploy failed); an older one does not
  for (const [min, words, sent] of [[0, /the published one \(built 2026-10-23T22:00:00\.000Z\) goes out again/, 'k'], [20, /the last one built here \(built 2026-10-23T22:20:00\.000Z\), newer than the published one, goes out/, 'k'], [-20, /the published one \(built 2026-10-23T22:00:00\.000Z\) goes out again/, 'a']]) {
    fs.rmSync(path.join(k, 'leaderboard.json')); fs.writeFileSync(path.join(k, 'cache', 'leaderboard-last.json'), JSON.stringify({ builtAt: live.builtAt + min * 60000, rows: [{ sid: 'k', curve: [[1, 0], [2, 5]] }] }));
    assert.match(await keepLeaderboard({ site, data: k, fetchImpl: fakeSite({ 'data/leaderboard.json': live }) }), words); assert.equal(JSON.parse(fs.readFileSync(path.join(k, 'leaderboard.json'), 'utf8')).rows[0].sid, sent);
  }
});

test('the levels this run did not write are the published ones again; a published file that is none stays out', async () => {
  const d = tmp(), site = 'https://site.test', f = path.join(d, 'levels.json'), live = { v: 1, builtAt: Date.UTC(2026, 11, 24, 12), markets: [{ id: 'p', ticker: 'BTC-USD' }], rows: [] }, keep = (file) => keepLevels({ site, data: d, fetchImpl: fakeSite(file ? { 'data/levels.json': file } : {}) });
  assert.match(await keep(live), /the published one \(built 2026-12-24T12:00:00\.000Z\) goes out again/); assert.deepEqual(JSON.parse(fs.readFileSync(f, 'utf8')), live);
  assert.equal(await keep({ ...live, builtAt: 1 }), null, 'this run\'s file stays'); assert.equal(JSON.parse(fs.readFileSync(f, 'utf8')).builtAt, live.builtAt);
  fs.writeFileSync(f, '{"v":1,"builtAt":5,"mark'); for (const file of [null, { ...live, markets: [] }, { rows: [] }, '<!doctype html>']) { assert.match(await keep(file), /the published one was not read/); assert.equal(fs.existsSync(f), false, 'no half file either'); }
});

test('an exchange-rate source this run did not write comes from the live site, with its index entry', async () => {
  const d = tmp(); const site = 'https://site.test';
  const entry = (id, file) => ({ file, from: '2026-06-01', to: '2026-10-23', count: 100 });
  const live = { 'data/fx/index.json': { v: 1, builtAt: 'live', floor: '2026-06-01', files: { ecb: entry('ecb', 'ecb.json'), nbp: entry('nbp', 'nbp-usd.json'), evil: entry('evil', '../../index.html') } }, 'data/fx/ecb.json': { dates: ['2026-10-23'] }, 'data/fx/nbp-usd.json': { dates: ['2026-10-23'], live: true } };
  // this run wrote ECB, NBP failed
  put(d, 'fx/ecb.json', JSON.stringify({ dates: ['2026-10-24'], fresh: true }));
  put(d, 'fx/index.json', JSON.stringify({ v: 1, builtAt: 'run', floor: '2026-06-01', files: { ecb: entry('ecb', 'ecb.json') }, failed: { nbp: 'HTTP 503' } }));
  const said = await keepFx({ site, data: d, fetchImpl: fakeSite(live) });
  assert.match(said, /nbp not built this run; the published file goes out again/);
  const idx = JSON.parse(fs.readFileSync(path.join(d, 'fx/index.json'), 'utf8'));
  assert.deepEqual(Object.keys(idx.files).sort(), ['ecb', 'nbp'], 'a file name that is not plain is never fetched');
  assert.equal(idx.builtAt, 'run'); assert.equal(idx.failed, undefined, 'the source is there again');
  assert.equal(JSON.parse(fs.readFileSync(path.join(d, 'fx/ecb.json'), 'utf8')).fresh, true, 'what this run wrote stays');
  assert.equal(JSON.parse(fs.readFileSync(path.join(d, 'fx/nbp-usd.json'), 'utf8')).live, true);
  // the FX step wrote nothing at all: every published source, under the published index's header
  const e = tmp(); assert.match(await keepFx({ site, data: e, fetchImpl: fakeSite(live) }), /ecb, nbp not built/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(e, 'fx/index.json'), 'utf8')).builtAt, 'live');
  // everything written this run: nothing to do
  assert.equal(await keepFx({ site, data: d, fetchImpl: fakeSite(live) }), null);
});

test('the deploy action is told the wrangler that npm ci installed (any other one it would install itself, with the token set)', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const want = String((pkg.devDependencies || {}).wrangler || (pkg.dependencies || {}).wrangler || '').replace(/^[~^]/, '');
  assert.ok(/^\d+\.\d+\.\d+$/.test(want), 'package.json pins wrangler exactly');
  const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8')); assert.equal(lock.packages['node_modules/wrangler'].version, want, 'package-lock.json installs that one');
  for (const f of ['.github/workflows/pages.yml', '.github/workflows/cron.yml']) {
    const text = fs.readFileSync(path.join(root, f), 'utf8'), at = (s) => text.indexOf(s);
    assert.equal(text.match(/uses: cloudflare\/wrangler-action@/g).length, 1, f); assert.equal(text.match(/wranglerVersion:.*/g).join('|').split('#')[0].trim(), 'wranglerVersion: ${{ steps.tools.outputs.wrangler }}', f);
    // that step installs from the lock and passes on the version package.json names, before the deploy step and without the token
    const step = text.slice(at('id: tools')).split(/\n {6}- /)[0]; assert.match(step, /npm ci --ignore-scripts/); assert.ok(at('id: tools') < at('uses: cloudflare/wrangler-action@'), f); assert.ok(!/secrets\./.test(step), f);
    const line = step.match(/echo "wrangler=\$\((node -p .*)\)" >> "\$GITHUB_OUTPUT"/); assert.ok(line, f + ' passes the version on'); assert.match(line[1], /require\('\.\/package\.json'\)\.devDependencies\.wrangler/);
  }
});

test('every page asks for the site\'s scripts and stylesheets by a name made of their content, or the deploy stops', () => {
  const H = { 'js/app.js': 'aaaaaaaaaa', 'css/app.css': 'bbbbbbbbbb', 'js/share.js': 'cccccccccc', 'vendor/chart.umd.js': 'dddddddddd' };
  const nameOf = (p) => (H[p] ? nameFor(p, H[p]) : /\.[0-9a-f]{10}\./.test(p) ? p : null);
  const page = '<link rel="stylesheet" href="css/app.css"><script defer src="js/app.js"></script><script src="/js/share.js?v=old"></script><template><script src="vendor/chart.umd.js"></script></template><a href="https://x.com/js/app.js">x</a><img src="assets/logo.svg">';
  const out = versionPage(page, nameOf);
  assert.equal(out, '<link rel="stylesheet" href="css/app.bbbbbbbbbb.css"><script defer src="js/app.aaaaaaaaaa.js"></script><script src="/js/share.cccccccccc.js"></script><template><script src="vendor/chart.umd.dddddddddd.js"></script></template><a href="https://x.com/js/app.js">x</a><img src="assets/logo.svg">');
  const there = Object.fromEntries(Object.entries(H).map(([p, h]) => [nameFor(p, h), h])), hashOf = (p) => there[p] || null;
  assert.deepEqual(unversioned(out, hashOf), []);
  assert.equal(versionPage(out, nameOf), out, 'a second run changes nothing');
  // the deploy's build id: from the names index.html loads, in its <meta name="md-build"> (the lazy loader compares it)
  const idx = '<meta name="md-build" content="dev">' + out, other = idx.replace('aaaaaaaaaa', '0000000000');
  const id = buildId(idx); assert.match(id, /^[0-9a-f]{12}$/);
  assert.equal(buildId(other), buildId(other.replace('defer ', '')), 'the same names, the same id');
  assert.notEqual(buildId(other), id, 'a file changed: another id');
  assert.match(stampBuild(idx, id), new RegExp('<meta name="md-build" content="' + id + '">'));
  assert.throws(() => stampBuild(out, id), /no <meta name="md-build">/);
  // a reference without its content in the name, with a leftover ?v=, to a file that is not there, or whose content is another
  assert.deepEqual(unversioned(page, (p) => H[p] || null), ['css/app.css (want css/app.bbbbbbbbbb.css)', 'js/app.js (want js/app.aaaaaaaaaa.js)', 'js/share.js?v=old (want js/share.cccccccccc.js)', 'vendor/chart.umd.js (want vendor/chart.umd.dddddddddd.js)']);
  assert.deepEqual(unversioned(out, (p) => (p.startsWith('js/app') ? 'eeeeeeeeee' : p.startsWith('css') ? null : hashOf(p))), ['css/app.bbbbbbbbbb.css (not there)', 'js/app.aaaaaaaaaa.js (its content is eeeeeeeeee)']);
  assert.throws(() => versionPage('<script src="js/gone.js"></script>', nameOf), /js\/gone\.js is referenced but not there/);
});

/** A host with these files: { path: body, or a function that answers }; everything else is a 404, or its page when `page` */
const host = (files, page) => { const asked = []; const f = async (url) => {
  const p = new URL(url).pathname.slice(1); asked.push(p); const x = files[p];
  if (typeof x === 'function') return x();
  if (x === undefined) return page ? new Response('<!doctype html>', { headers: { 'content-type': 'text/html; charset=utf-8' } }) : new Response('Not found', { status: 404 });
  return new Response(x, { headers: { 'content-type': p.endsWith('.json') ? 'application/json' : 'text/javascript' } });
}; f.asked = asked; return f; };
const h10 = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 10);
const site = (dir, app) => { put(dir, 'dist/js/app.js', app); put(dir, 'dist/js/pages/tax.js', 'tax'); put(dir, 'dist/js/share.js', 'share'); put(dir, 'dist/css/app.css', 'body{}'); put(dir, 'dist/css/licence.txt', 'text');
  put(dir, 'dist/index.html', '<meta name="md-build" content="dev"><link rel="stylesheet" href="css/app.css"><script defer src="js/app.js"></script><template id="lazy-tax"><script src="js/pages/tax.js"></script></template>'); put(dir, 'dist/a/0x1/index.html', '<script src="/js/share.js" defer></script>'); };
const list = (dir) => fs.readdirSync(path.join(dir, 'dist'), { recursive: true }).map((f) => String(f).replace(/\\/g, '/')).filter((f) => /\.(js|css|txt)$/.test(f)).sort();
const release = async (dir, fetchImpl, now) => { const said = []; const code = await nameAssets(['--dist', path.join(dir, 'dist'), '--site', 'https://x.test/'], { fetchImpl, now, env: {}, log: (s) => said.push(s), pause: 0 }); return { code, said: said.join('\n'), assets: JSON.parse(fs.readFileSync(path.join(dir, 'dist/data/assets.json'), 'utf8')) }; };

test('the first release with such names keeps the plain ones for pages opened before it; the next ones take over what earlier releases served', async () => {
  const T = Date.UTC(2026, 11, 24, 16), one = tmp(); site(one, 'app 1');
  const a = await release(one, host({}, true), T);   // a host that answers a missing file with its page, as this one did
  assert.equal(a.code, 0); assert.match(a.said, /no list of scripts yet: the 4 plain names stay/);
  const N1 = ['css/app.' + h10('body{}') + '.css', 'js/app.' + h10('app 1') + '.js', 'js/pages/tax.' + h10('tax') + '.js', 'js/share.' + h10('share') + '.js'], P = ['css/app.css', 'js/app.js', 'js/pages/tax.js', 'js/share.js'];
  assert.deepEqual(list(one), [...N1, ...P, 'css/licence.txt'].sort()); assert.deepEqual(Object.keys(a.assets.files).sort(), [...N1, ...P].sort()); assert.ok(Object.values(a.assets.files).every((t) => t === T));
  assert.ok(fs.readFileSync(path.join(one, 'dist/index.html'), 'utf8').includes(`<script defer src="${N1[1]}">`)); assert.ok(fs.readFileSync(path.join(one, 'dist/a/0x1/index.html'), 'utf8').includes(`src="/${N1[3]}"`));
  // half an hour later, js/app.js changed: its old name and the plain ones come from the live site, with their last use
  const live = (dir) => Object.fromEntries([...list(dir), 'data/assets.json'].map((f) => [f, fs.readFileSync(path.join(dir, 'dist', f), 'utf8')]));
  const two = tmp(); site(two, 'app 2'); const b = await release(two, host(live(one)), T + DAY / 48), N2 = 'js/app.' + h10('app 2') + '.js';
  assert.match(b.said, /5 files of the last 14 days' releases stay served/); assert.deepEqual(list(two), [...N1, N2, ...P, 'css/licence.txt'].sort());
  assert.equal(fs.readFileSync(path.join(two, 'dist', N1[1]), 'utf8'), 'app 1'); assert.equal(b.assets.files[N1[1]], T); assert.equal(b.assets.files[N2], T + DAY / 48); assert.equal(b.assets.files[N1[0]], T + DAY / 48, 'still in use');
  // two weeks on they are gone; what the release before used is not
  const three = tmp(); site(three, 'app 3'); const c = await release(three, host(live(two)), T + 14 * DAY + 60000);
  assert.deepEqual(list(three), [N2, 'js/app.' + h10('app 3') + '.js', N1[0], N1[2], N1[3], 'css/licence.txt'].sort()); assert.equal(c.assets.files['js/app.js'], undefined);
});

test('a file of an earlier release goes out only with the content its name says; none of it stops a deploy', async () => {
  const T = Date.UTC(2026, 11, 24, 16), good = 'js/app.' + h10('old') + '.js', bent = 'js/api.' + h10('other') + '.js', files = { [good]: T - DAY, [bent]: T - DAY, 'js/gone.0123456789.js': T - DAY, 'js/../../x.0123456789.js': T, '../x.js': T, 'data/x.js': T, 'js/late.0123456789.js': T - 15 * DAY, 'js/note.txt': T };
  const dir = tmp(); site(dir, 'app'); const f = host({ 'data/assets.json': JSON.stringify({ v: 1, files }), [good]: 'old', [bent]: 'changed on the way' });
  const r = await release(dir, f, T); assert.equal(r.code, 0); assert.match(r.said, /1 files of the last 14 days/); assert.match(r.said, /::warning::2 not taken over: /); assert.match(r.said, /not the content its name says/);
  assert.ok(list(dir).includes(good)); assert.ok(!list(dir).includes(bent)); assert.deepEqual(f.asked.filter((p) => !/^(data\/assets\.json|js\/(app|api|gone)\.[0-9a-f]{10}\.js)$/.test(p)), [], 'only plain paths under js, css and vendor are asked for');
  // the list itself cannot be read, three times: said, and the release goes out with its own files only (no plain names: the site may well have a list)
  let n = 0; const down = tmp(); site(down, 'app'); const d = await release(down, host({ 'data/assets.json': () => { n++; return new Response('x', { status: 503 }); } }), T);
  assert.equal(d.code, 0); assert.equal(n, 3); assert.match(d.said, /::warning::the live site's list of scripts was not read \(HTTP 503\)/); assert.equal(list(down).length, 5);
  assert.deepEqual(toKeep({ files: Object.fromEntries(Array.from({ length: 700 }, (_, i) => ['js/a' + i + '.js', T - i])) }, new Set(), T).length, 500, 'a list that grew out of hand is cut');
});

test('the version step hands the build id to the health job; without a place for it the deploy goes on', () => {
  const dir = tmp(), out = path.join(dir, 'output'); put(dir, 'dist/js/app.js', 'x'); put(dir, 'dist/index.html', '<meta name="md-build" content="dev"><script defer src="js/app.js"></script>');
  const step = (to) => spawnSync(process.execPath, [path.join(root, 'scripts/version-assets.mjs'), '--dist', path.join(dir, 'dist')], { encoding: 'utf8', env: Object.assign({}, process.env, { GITHUB_OUTPUT: to }) });
  assert.equal(step(out).status, 0); const id = /content="([0-9a-f]{12})"/.exec(fs.readFileSync(path.join(dir, 'dist/index.html'), 'utf8'))[1];
  assert.equal(fs.readFileSync(out, 'utf8'), `build=${id}\n`);
  const none = step(dir); assert.equal(none.status, 0, none.stderr); assert.match(none.stdout, /::warning::the build id was not passed on/);   // a folder: not writable as a file
  assert.equal(step('').status, 0);
});

/** What the deploy's tests are started with so that one that fails is a note on the run's page too (tests/_notes.mjs), and what it prints is none (tests/_spec.mjs) */
const NOTES = ['--test-reporter=./tests/_spec.mjs', '--test-reporter-destination=stdout', '--test-reporter=./tests/_notes.mjs', '--test-reporter-destination=stderr'];
test('a test that fails is a note on the run\'s page: where, and what was wrong, in one line without a wallet\'s address', () => {
  const dir = tmp(), files = { a: `import { test } from 'node:test'; import assert from 'node:assert/strict'; const same = (a, b) =>
  assert.equal(a, b, a + ' is not ' + b + ',\\n 100% sure of ${W('ab')}\\n::error::an alarm\\n\\t ::warning title=x::another');
test('good', () => {}); test('for later', { todo: true }, () => { throw new Error('not yet'); });
test('around it', async (t) => { await t.test('two figures', () => {
  same(11, 1); }); });`, b: "import './nowhere.mjs';", c: "import { test } from 'node:test';\nfor (const n of [1, 2, 3]) test('no. ' + n, () => { throw new Error('what ' + n); });" };
  for (const [f, text] of Object.entries(files)) put(dir, `${f}.test.mjs`, text); const env = { ...process.env }; delete env.NODE_TEST_CONTEXT; delete env.MD_SCRIPTS;
  const r = spawnSync(process.execPath, ['--test', '--test-force-exit', ...NOTES, ...Object.keys(files).map((f) => path.join(dir, `${f}.test.mjs`))], { cwd: root, encoding: 'utf8', env, timeout: 50000 }), said = r.stderr.split('\n'), note = '::warning title=A test failed::';
  // (as they are, at the start of a line in the log, these samples would be notes on the run's page themselves)
  assert.equal(r.status, 1, JSON.stringify(r.stdout + r.stderr)); assert.equal(said.length, 5, JSON.stringify(r.stderr)); assert.match(said[0], /^::warning title=A test failed::tests\/a\.test\.mjs line 2, 5\b[\d, ]*: two figures: 11 is not 1, 100%25 sure of 0x… ::error::an alarm ::warning title=x::another/);
  assert.match(said[1], /^::warning title=A test failed::tests\/b\.test\.mjs: it ended with 1: Error \[ERR_MODULE_NOT_FOUND\]: Cannot find module .*nowhere\.mjs/); assert.deepEqual(said.slice(2), [note + 'tests/c.test.mjs line 2: no. 1: what 1', note + 'and 2 more', '']);
  assert.match(r.stdout, /✖ two figures/, 'and the usual report as ever'); assert.match(r.stdout, /\n *: :error::an alarm\n[^\S\n]*: :warning title=x::another/, 'in which nothing is a command to GitHub'); assert.doesNotMatch(r.stdout, /^\s*::/m);
  const fine = spawnSync(process.execPath, ['--test', '--test-force-exit', '--test-name-pattern=good', ...NOTES, path.join(dir, 'a.test.mjs')], { cwd: root, encoding: 'utf8', env, timeout: 50000 }); assert.deepEqual([fine.status, fine.stderr], [0, ''], fine.stdout);
});

test('the report in the log is the usual one, as it comes and to the last word; what would be a command to GitHub in it is none, wherever a piece ends', async () => {
  const file = path.join(root, 'tests/a.test.mjs'), printed = (...all) => all.map((message) => ({ type: 'test:stdout', data: { file, message } })), at = (n, name) => ({ file, name, nesting: 0, testNumber: n, line: n, column: 1 });
  const through = async (reporter, events) => { let all = ''; for await (const s of reporter((async function* () { for (const e of events) { yield e; await new Promise((r) => setImmediate(r)); } })())) all += s; return all; };
  const events = [...printed('x'.repeat(10000) + '\n', 'one\rtwo:: three # [four]\n'), { type: 'test:pass', data: { ...at(1, 'good'), details: { duration_ms: 1 } } }, { type: 'test:fail', data: { ...at(2, 'bad'), details: { duration_ms: 1, error: new Error('1 is not 2') } } }, { type: 'test:diagnostic', data: { nesting: 0, message: 'tests 2' } }];
  const usual = await through((all) => pipeline(all, new spec(), () => {}), events); for (const part of ['x'.repeat(10000), 'good', 'bad', 'tests 2', 'failing tests', '1 is not 2']) assert.ok(usual.includes(part), part); assert.equal(await through(plain, events), usual);
  // GitHub's lines end at a lone CR too, it looks behind white space (U+0085 as well), and it finds the older form anywhere in one
  const commands = (text) => text.split(/\r\n|\r|\n/).filter((l) => /^[\s\x85]*::|##\[/.test(l)), words = (text) => text.replace(/[\s\x85]/g, '');
  for (const before of ['', 'a line\n', 'a line\r', ' \t', '\x85 ', '\xa0']) for (const command of ['::error title=x::y', '##[error]y', 'text ##[group]y ##[error]z']) for (let cut = 0, all = before + command + '\n'; cut < all.length; cut++) {
    assert.equal(commands(all).length, 1); const got = await through(plain, printed(all.slice(0, cut), all.slice(cut))); assert.deepEqual(commands(got), [], JSON.stringify([all, cut])); assert.equal(words(got), words(all));
  }
  // as it comes: where the step is cut off, the log goes that far; and a file that prints line ends by the thousand holds nobody up (5 seconds once)
  let next; const heard = new Promise((ok) => { next = ok; }), pieces = []; for await (const s of plain((async function* () { yield* printed('first\n'); await heard; yield* printed('second\n'); })())) { pieces.push(s); next(); } assert.deepEqual(pieces, ['first\n', 'second\n']);
  for (const end of ['\r', '\u2028']) { const ends = end.repeat(131072), before = used(); assert.equal(await through(plain, printed(ends)), ends); assert.ok(used() - before < 2000, JSON.stringify(end)); }
});

test('the note of an odd failure: it says what there is, and never ends the run', async () => {
  const file = path.join(root, 'tests/a.test.mjs'), was = process.env.MD_SCRIPTS, note = '::warning title=A test failed::tests/a.test.mjs', fails = (error, more = {}) => ({ type: 'test:fail', data: { file, name: 'a name', details: { error }, ...more } });
  const said = async (...events) => { let all = ''; for await (const s of notes((async function* () { yield* events; })())) all += s; return all; };
  try {
    delete process.env.MD_SCRIPTS;
    // a file that could not be started, or whose hook failed, ended with nothing: the reason is the runner's own
    assert.equal(await said(fails({ message: 'spawn node ENOENT' }, { name: file })), note + ': spawn node ENOENT\n'); assert.equal(await said(fails({ signal: 'SIGKILL', message: 'test failed' }, { name: file })), note + ': it ended with SIGKILL\n');
    // and what it printed last is what ended it, not an error it had expected
    const printed = (message) => ({ type: 'test:stderr', data: { file, message } }); assert.equal(await said(printed('TypeError: an expected one\n'), printed('RangeError: the last one\n'), fails({ exitCode: 4 }, { name: file })), note + ': it ended with 4: RangeError: the last one\n');
    // (an error after its tests comes from Node as a remark of its own)
    assert.equal(await said({ type: 'test:diagnostic', data: { file, message: 'Error: Test "x" generated asynchronous activity after the test ended.' } }, fails({ exitCode: 1 }, { name: file })), note + ': it ended with 1: Error: Test "x" generated asynchronous activity after the test ended.\n');
    assert.equal(await said(fails({ failureType: 'testTimeoutFailure', message: 'test timed out after 60000ms' })), note + ': a name: test timed out after 60000ms\n', 'the usual failure on a machine that stalls');
    assert.equal(await said(fails({ cause: { message: 'after broke', stack: `Error: after broke\n    at ${file}:3:7` } }, { name: file })), note + ' line 3: after broke\n', 'a hook of the whole file has its line');
    // what Node counts as no failure is none here
    assert.equal(await said(fails({ message: 'x' }, { todo: '' }), fails({ message: 'x' }, { skip: true })), '');
    // a reason that cannot be read costs its own note, not the report of all others
    assert.equal(await said(fails({ cause: { message: { toString: 1 } } }), fails({ message: 'the next one' })), '::warning title=A test failed::which one, says the log alone (its note could not be written)\n' + note + ': a name: the next one\n');
    // the longest names have 250 characters: there is room for the reason behind them
    const why = 'why '.repeat(80).trim(); assert.equal(await said(fails({ message: why }, { name: 'n'.repeat(250) })), `${note}: ${'n'.repeat(250)}: ${why}\n`);
    // a word without an end in a message holds nobody up (looked for places in it without care: four seconds)
    const long = 'w'.repeat(60000), before = used(); assert.equal(await said(fails({ cause: { message: long, stack: long } })), `${note}: a name: ${long}`.slice(0, note.length + 2 + 600) + '\n'); assert.ok(used() - before < 2000);
    process.env.MD_SCRIPTS = 'dist'; assert.equal(await said(fails({ message: 'why' })), note + ' (on the smaller files): a name: why\n');
  } finally { if (was == null) delete process.env.MD_SCRIPTS; else process.env.MD_SCRIPTS = was; }
});

test('the folder a test gets goes with it, passed or not; the one of a whole file when that ends, however it does, with what is left of the others', () => {
  const dir = tmp(), place = path.join(dir, 'temp'), env = { ...process.env, TMPDIR: place, TMP: place, TEMP: place }; delete env.NODE_TEST_CONTEXT; fs.mkdirSync(place);
  put(dir, 'a.test.mjs', `import { test } from 'node:test'; import fs from 'node:fs'; import path from 'node:path'; import { tmp, tmpOfFile } from '${pathToFileURL(path.join(root, 'tests/_tmp.mjs'))}';
    const get = () => { const d = tmp(); fs.writeFileSync(path.join(d, 'x'), 'x'); return d; }, all = tmpOfFile(); let one;
    test('passes', () => { one = get(); }); test('fails', () => { get(); throw new Error('meant'); }); test('the next one', () => { if (fs.existsSync(one) || !fs.existsSync(all)) throw new Error('too late, or too early'); });
    const real = fs.rmSync; test('cannot be cleared', () => { one = get(); fs.rmSync = () => { throw new Error('held'); }; }); test('the last one', () => { fs.rmSync = real; if (!fs.existsSync(one)) throw new Error('it was cleared'); });`);
  for (const [name, code] of [['b', 'throw new Error("at its top");'], ['c', 'test("ends", () => { tmp(); process.exit(3); });'], ['d', '']]) put(dir, name + '.test.mjs', `import { test } from 'node:test'; import { tmp, tmpOfFile } from '${pathToFileURL(path.join(root, 'tests/_tmp.mjs'))}'; tmpOfFile(); ${code}`);
  // (as tap: the usual report has colours where the tests are started in a terminal)
  const r = spawnSync(process.execPath, ['--test', '--test-force-exit', '--test-reporter=tap', ...['a', 'b', 'c', 'd'].map((n) => path.join(dir, n + '.test.mjs'))], { cwd: dir, encoding: 'utf8', env, timeout: 50000 }), said = JSON.stringify(r.stdout + r.stderr);
  assert.match(r.stdout, /\n# pass 5\n# fail 3\n/, said); assert.deepEqual(fs.readdirSync(place), [], said);
});

test('the workflow: what one step hands to another, and the way back', () => {
  const y = fs.readFileSync(path.join(root, '.github/workflows/pages.yml'), 'utf8').replace(/\r/g, '');
  const at = (name) => { const i = y.indexOf(`- name: ${name}`); assert.ok(i > 0, name); return i; }, step = (name) => { const s = y.slice(at(name)); return s.slice(0, s.slice(1).search(/\n {6}- |\n {2}\w+:/) + 1); };
  const [deploy, health] = [y.slice(y.indexOf('\n  deploy:'), y.indexOf('\n  health:')), y.slice(y.indexOf('\n  health:'), y.indexOf('\n  keepalive:'))];
  // the version that goes out: main, or the one DEPLOY_REF names; the health job's scripts always come from main
  assert.match(deploy, /uses: actions\/checkout@[0-9a-f]{40}[^\n]*\n\s+with:\n\s+ref: \$\{\{ vars\.DEPLOY_REF \|\| github\.ref \}\}/); assert.ok(!/^\s+ref:/m.test(health));
  // the outputs the health job reads, each from the step whose script writes it
  assert.match(deploy, /build: \$\{\{ steps\.assets\.outputs\.build \}\}\n\s+refused: \$\{\{ steps\.snapshot\.outputs\.refused \}\}\n\s+unchecked: \$\{\{ steps\.pages\.outputs\.unchecked \}\}\n\s+tests: \$\{\{ steps\.tests\.outcome == 'failure' && 'Tests' \|\| '' \}\}\n\s+attempt: \$\{\{ github\.run_attempt \}\}\n/); assert.match(step('Every page opens'), /id: pages\n +env:\n +NEW_VERSION: \$\{\{ steps\.tested\.outputs\.cache-hit != 'true' \}\}\n +run: /);
  assert.match(step('Scripts and stylesheets named by their content'), /id: assets\n\s+run: node scripts\/version-assets\.mjs --dist dist --site https:\/\/meridian\.thedatahub\.xyz\n/);
  const gateStep = step('Add the Predict snapshot (data/predict.json, bettors/, questions/, slips/)'); assert.match(gateStep, /id: snapshot\n/);
  for (const n of ['build', 'refused', 'unchecked', 'tests']) assert.ok(health.includes(`\${{ needs.deploy.outputs.${n} }}`), n);
  for (const [name, n] of [['SNAPSHOT_REFUSED', 'refused'], ['PAGES_UNCHECKED', 'unchecked'], ['TESTS_FAILED', 'tests']]) { assert.ok(health.includes(`\n          ${name}: \${{ needs.deploy.outputs.${n} }}\n`), name); assert.ok(fs.readFileSync(path.join(root, 'scripts/deploy-health.mjs'), 'utf8').includes(`env.${name}`), name); }
  // the health job runs whatever became of the deploy, and its own red is what gets mailed. "Re-run failed jobs" starts it alone,
  // days later perhaps, and GitHub hands it the old answers: how the deploy ended counts only in the attempt it ran in
  assert.match(health, /\n {4}needs: deploy\n {4}if: always\(\)\n/); assert.doesNotMatch(step('The site answers and its data is fresh'), /continue-on-error/);
  const [, ends] = /\n +DEPLOYED: \$\{\{ (.+) \}\}\n +run: node scripts\/deploy-health\.mjs --deploy "\$DEPLOYED" --build "\$BUILD" --state health\.json\n/.exec(health), deployed = new Function('needs', 'github', `return ${ends};`);
  for (const [attempt, now, result, says] of [['1', '1', 'success', 'success'], ['2', '2', 'success', 'success'], ['1', '2', 'success', ''], ['1', '1', 'failure', 'failure'], ['', '1', 'cancelled', 'cancelled']]) assert.equal(deployed({ deploy: { outputs: { attempt }, result } }, { run_attempt: now }), says, `${attempt} ${now} ${result}`);
  // a test that fails stops a version that has never passed them all, and only that: where an earlier run has left the entry
  // that this very version did, the tests let the job go on, and on the smaller files, the same ones again, they do not run.
  // Nothing else lets the job go on but what the deploy can do without, and the entry is written only by a run that comes
  // past both steps
  const has = (n, head) => assert.ok(step(n).startsWith(`- name: ${n}\n        ${head.join('\n        ')}\n        run: |\n`), n);
  has('Tests', ['id: tests', "continue-on-error: ${{ steps.tested.outputs.cache-hit == 'true' }}", 'env:', '  KNOWN: ${{ steps.tested.outputs.cache-hit }}']); has('Tests on the smaller files', ["if: steps.tested.outputs.cache-hit != 'true'"]); assert.doesNotMatch(step('Tests on the smaller files'), /continue-on-error/); const [asks, keeps] = ['Whether this version has passed its tests before', 'Keep that this version has passed its tests'].map(step), entry = /path: data\/cache\/version\n +key: tests-ok-\$\{\{ steps\.version\.outputs\.files \}\}\n/;
  assert.match(asks, /id: tested\n +uses: actions\/cache\/restore@/); assert.match(asks, entry); assert.ok(!/restore-keys/.test(asks), 'another version\'s entry says nothing of this one'); assert.match(keeps, entry); assert.match(keeps, /if: steps\.tested\.outputs\.cache-hit != 'true'\n/); assert.match(keeps, /uses: actions\/cache\/save@/);
  // its name comes from the step before (without that step's id it would be the same for every version), it is asked for ahead
  // of the tests and written once the version is live, and a cache in trouble holds nothing up
  assert.match(step('The version that goes out'), /^- name: [^\n]+\n +id: version\n/); const turns = ['The version that goes out', 'Whether this version has passed its tests before', 'Install the build tools', 'Tests\n', 'Tests on the smaller files', 'Deploy to Cloudflare', 'Keep that this version has passed its tests'].map(at); assert.ok(turns.every((x) => x > 0)); assert.deepEqual(turns, turns.slice().sort((a, b) => a - b));
  for (const s of [asks, keeps]) { assert.match(s, /\n +timeout-minutes: 1\n/); assert.match(s, /\n +continue-on-error: true\n/); }
  for (const n of ['Keep the perps cache', 'Keep the last leaderboard']) assert.match(step(n), /\n +timeout-minutes: 1\n +continue-on-error: true\n/, n);
  for (const n of [...deploy.matchAll(/- name: ([^\n]+)/g)].map((m) => m[1]).filter((x) => !/^(Restore|Keep|Whether|Build perps|Official|Home page|Link preview|Tests)/.test(x))) assert.doesNotMatch(step(n), /continue-on-error/, n);
  for (const n of ['Restore the perps cache', 'Restore the last leaderboard', 'Restore the last accepted Predict snapshot', 'Build perps snapshot', 'Official exchange rates', 'Keep the live files', 'Home page summary', 'Link preview cards', 'Keep the accepted Predict snapshot']) { assert.match(step(n), /\n +continue-on-error: true\n/, n); assert.match(step(n), /\n +timeout-minutes: \d+\n/, n); }
  // the site made smaller once its files are together and before they get their names, the tests once more on that, the
  // pages' files made of the finished index.html (the site card's version is in it) before the names, and every page opened
  // when nothing changes any more. A version without one of these scripts goes out all the same (DEPLOY_REF)
  const order = ['Assemble the site (dist/)', 'Scripts and stylesheets made smaller', 'Tests on the smaller files', 'Link preview cards', 'A file for every page', 'Scripts and stylesheets named by their content', 'Within Cloudflare\'s file limit', 'Every page opens', 'Deploy to Cloudflare'].map(at); assert.deepEqual(order, order.slice().sort((a, b) => a - b));
  for (const [n, f] of [['Scripts and stylesheets made smaller', 'minify'], ['A file for every page', 'build-pages'], ['Every page opens', 'check-pages']]) { assert.match(step(n), new RegExp(`if \\[ ! -f scripts/${f}\\.mjs \\]; then echo "[^"]+"; exit 0; fi\n +node scripts/${f}\\.mjs --dist dist\n +timeout-minutes: 3\n`)); assert.doesNotMatch(step(n), /continue-on-error/, n); }
  assert.match(step('Tests on the smaller files'), /if \[ ! -f scripts\/minify\.mjs \]; then echo "[^"]+"; exit 0; fi\n +if \[ -f tests\/_spec\.mjs \]; then notes="[^"]+"; fi\n +MD_SCRIPTS=dist node --test --test-timeout=60000 --test-force-exit \$notes "tests\/\*\.test\.mjs" && exit 0\n +echo "::warning::[^"]+"\n +MD_SCRIPTS=dist node --test --test-timeout=60000 --test-force-exit \$notes "tests\/\*\.test\.mjs"\n +timeout-minutes: 5\n/);
  assert.match(step('Tests'), /\n +run: \|\n +if \[ -f tests\/_spec\.mjs \]; then notes="[^"]+"; fi\n +node --test --test-timeout=60000 --test-force-exit \$notes "tests\/\*\.test\.mjs" && exit 0\n +if \[ "\$KNOWN" = true \]; then exit 1; fi\n +echo "::warning::[^"]+"\n +node --test --test-timeout=60000 --test-force-exit \$notes "tests\/\*\.test\.mjs"\n +timeout-minutes: 5\n/);
  // the time a test has: enough for a machine five times as slow as usual (the slowest one takes ten seconds), and a first run in
  // which three tests of one file hang, one after the other, leaves time for the second
  for (const n of ['Tests', 'Tests on the smaller files']) { const each = [...step(n).matchAll(/ --test-timeout=(\d+) --test-force-exit /g)].map((m) => +m[1]), limit = 60000 * /\n +timeout-minutes: (\d+)\n/.exec(step(n))[1]; assert.equal(each.length, 2, n); assert.ok(each.every((ms) => ms >= 60000) && 3 * each[0] + 60000 < limit, `${n}: ${each} of ${limit}`); }
  // tests that fail run once more, and only those that fail again fail the step; for a version that had passed them (KNOWN)
  // the next run is the second try: as GitHub runs the step (bash -e), with a node that fails so many times. What failed is said by a
  // reporter of our own, beside the usual one; an older version, which has none (DEPLOY_REF), is tested all the same
  if (spawnSync('bash', ['-c', 'true']).status === 0) for (const [n, KNOWN, plays] of [['Tests', '', [[0, 0, 1], [1, 0, 2], [2, 1, 2]]], ['Tests', 'true', [[0, 0, 1], [1, 1, 1]]], ['Tests on the smaller files', '', [[0, 0, 1], [1, 0, 2], [2, 1, 2]]]]) for (const [fails, status, runs] of plays) {
    const cmd = step(n).slice(step(n).indexOf('run: |\n') + 7).split('\n        timeout-minutes')[0], go = (cwd) => spawnSync('bash', ['-e', '-c', `k=0; node() { case "$*" in --test*) k=$((k+1)); echo "tests run $*"; [ $k -gt ${fails} ];; esac; }\n` + cmd], { encoding: 'utf8', cwd, env: { ...process.env, KNOWN } }), r = go(root), old = go(tmp());
    assert.equal(r.stdout.split(` ${NOTES.join(' ')} tests/*.test.mjs\n`).length - 1, runs, n + ': ' + r.stdout); assert.deepEqual([old.status, old.stdout.split('tests run').length - 1], n === 'Tests' ? [status, runs] : [0, 0], n); assert.ok(!old.stdout.includes('reporter'), old.stdout);
    assert.equal(r.status, status, `${n}, ${fails} failed: ${r.stdout}${r.stderr}`); assert.equal(r.stdout.split('tests run').length - 1, runs, n); assert.equal(/::warning::/.test(r.stdout), runs > 1, n);
  }
  // the version that goes out, for the entry above; and the snapshot repository: asked three times, and where it cannot be read
  // nothing is left that a clone cut off halfway began, so the gate finds none and takes the last accepted one
  if (spawnSync('bash', ['-c', 'true']).status === 0) {
    const sh = (n, before) => { const dir = tmp(), out = path.join(dir, 'out'); fs.writeFileSync(out, ''); const r = spawnSync('bash', ['-e', '-c', before + '\n' + step(n).slice(step(n).indexOf('run: |\n') + 7)], { encoding: 'utf8', cwd: dir, env: { ...process.env, GITHUB_OUTPUT: out, GITHUB_RUN_ID: '77', GITHUB_RUN_ATTEMPT: '2', DEPLOY_REF: '' } }); return { ...r, dir, out: fs.readFileSync(out, 'utf8'), has: (f) => fs.existsSync(path.join(dir, f)) }; };
    const v = sh('The version that goes out', 'git() { case "$1" in rev-parse) echo 0123abc;; *) echo "$1";; esac; }'); assert.equal(v.status, 0, v.stderr); assert.equal(v.out, 'files=0123abc\n'); assert.equal(fs.readFileSync(path.join(v.dir, 'data/cache/version'), 'utf8'), '0123abc\n');
    const lost = sh('The version that goes out', 'git() { return 128; }'); assert.equal(lost.status, 0, lost.stderr); assert.equal(lost.out, 'files=unknown-77-2\n', 'a name no earlier run can have left, nor an earlier attempt of this one');
    // with git itself: another change is another version, and one taken back (git revert, a commit of its own) the version from before
    const three = sh('The version that goes out', `export GIT_CONFIG_GLOBAL="$PWD/none" GIT_CONFIG_NOSYSTEM=1 GIT_AUTHOR_NAME=a GIT_AUTHOR_EMAIL=a@b GIT_COMMITTER_NAME=a GIT_COMMITTER_EMAIL=a@b; go() { ${step('The version that goes out').slice(step('The version that goes out').indexOf('run: |\n') + 7)}
      }; git init -q --object-format=sha1 .; echo 1 > a.txt; git add a.txt; git commit -q -m one; go; echo 2 > a.txt; git commit -q -a -m two; go; git revert --no-edit HEAD > /dev/null; go; git rev-list --count HEAD`), ids = [...three.out.matchAll(/^files=([0-9a-f]{40})$/gm)].map((m) => m[1]);
    assert.equal(three.status, 0, three.stderr); assert.match(three.stdout, /\n3\n/); assert.notEqual(ids[1], ids[0]); assert.equal(ids[2], ids[0]);
    for (const [fails, pauses] of [[0, []], [2, ['10', '20']], [3, ['10', '20']]]) {
      const c = sh('Fetch the Predict snapshot (MeridianData-snapshots, public)', `k=0; timeout() { shift; "$@"; }; sleep() { echo "pause $1"; }; git() { k=$((k+1)); mkdir -p .snap-repo; [ $k -gt ${fails} ] && echo '{}' > .snap-repo/predict.json; }`);
      assert.equal(c.status, 0, c.stderr); assert.deepEqual([...c.stdout.matchAll(/pause (\d+)/g)].map((m) => m[1]), pauses); assert.equal(c.has('.snap-repo/predict.json'), fails < 3); assert.equal(c.has('.snap-repo'), fails < 3); assert.equal(/::warning::MeridianData-snapshots could not be read/.test(c.stdout), fails === 3);
    }
  }
  // the site put together, as GitHub runs the step: also a version from before robots.txt (DEPLOY_REF), never with the copy agent
  if (spawnSync('bash', ['-c', 'true']).status === 0) for (const [what, extra, status] of [['as it is now', { 'robots.txt': 'User-agent: *' }, 0], ['a version without robots.txt', {}, 0], ['the copy agent left in', { 'js/pages/other.js': 'eth_requestAccounts' }, 1]]) {
    const dir = tmp(); for (const [f, t] of Object.entries({ 'index.html': '<i id="lazy-copyagent"></i>\n<b>x</b>\n', 'css/app.css': 'x', 'js/app.js': 'x', 'js/pages/copyagent.js': 'eth_requestAccounts', 'js/dev/t.js': 'x', 'vendor/v.js': 'x', 'assets/a.svg': 'x', _headers: 'x', _redirects: 'x', 'data/home.json': '{}', 'data/cache/c.json': '{}', ...extra })) put(dir, f, t);
    const cmd = step('Assemble the site (dist/)').slice(step('Assemble the site (dist/)').indexOf('run: |\n') + 7), r = spawnSync('bash', ['-e', '-c', cmd], { encoding: 'utf8', cwd: dir }); assert.equal(r.status, status, `${what}: ${r.stdout}${r.stderr}`);
    const got = fs.readdirSync(path.join(dir, 'dist'), { recursive: true }).map((f) => String(f).replace(/\\/g, '/')); assert.equal(got.includes('robots.txt'), 'robots.txt' in extra, what); for (const f of ['js/pages/copyagent.js', 'js/dev', 'data/cache']) assert.ok(!got.includes(f) || status, `${what}: ${f}`); if (!status) assert.ok(got.includes('data/home.json') && got.includes('_redirects'));
  }
  // the link preview cards leave room under the file limit for what the steps after them add: the pages, those of up to 50 markets, and scripts of earlier releases
  const cap = Number(/\nconst FILES_MAX = (\d+);/.exec(fs.readFileSync(path.join(root, 'scripts/build-cards.mjs'), 'utf8'))[1]), stop = Number(/"\$n" -gt (\d+) \]/.exec(step('Within Cloudflare\'s file limit'))[1]); assert.ok(cap + PAGES.length + 50 + 2 + KEEP_MAX <= stop, `${cap} and what comes after it, ${stop}`);
  // the accepted snapshot: one folder in all three places, restored before the gate and kept after the deploy, never published
  const kept = /--accepted (\S+)/.exec(gateStep)[1]; assert.match(kept, /^data\/cache\//); assert.ok(step('Assemble the site (dist/)').includes('rm -rf dist/data/cache'));
  for (const n of ['Restore the last accepted Predict snapshot', 'Keep the accepted Predict snapshot']) { assert.ok(step(n).includes(`path: ${kept}\n`), n); assert.match(step(n), /continue-on-error: true/); }
  assert.ok(at('Restore the last accepted Predict snapshot') < at('Add the Predict snapshot') && at('Deploy to Cloudflare') < at('Keep the accepted Predict snapshot')); assert.match(step('Keep the accepted Predict snapshot'), /if: steps\.snapshot\.outputs\.keep == 'true'/);
  // what a run keeps for the next is named by its attempt as well: an old run started again finds no copy of its own, days
  // old, but takes the newest. And what is kept is what is asked for
  const own = [...y.matchAll(/\n +key: ([^\n]*github\.run_id[^\n]*)/g)].map((m) => m[1]); assert.equal(own.length, 8); for (const k of own) { assert.match(k, /^[a-z-]+-\$\{\{ github\.run_id \}\}-\$\{\{ github\.run_attempt \}\}$/); assert.equal(own.filter((x) => x === k).length, 2, k); assert.ok(y.includes(`\n          restore-keys: ${k.split('$')[0]}\n`), k); }
  // and the timer that such a run installs is main's, too
  assert.match(fs.readFileSync(path.join(root, '.github/workflows/cron.yml'), 'utf8').replace(/\r/g, ''), /uses: actions\/checkout@[^\n]+\n +with:\n(?: +#[^\n]*\n)* +ref: \$\{\{ github\.ref \}\}\n/);
  // the health job's state: kept also when the check raised its alarm (its step fails then)
  const [file] = /health\.json/.exec(step('The site answers and its data is fresh')); for (const n of ['Restore what the last run found', 'Keep what this run found']) assert.ok(step(n).includes(`path: ${file}\n`), n); assert.match(step('Keep what this run found'), /if: always\(\)/);
  // every action by its commit, every script there, and nothing from outside pasted into a command
  for (const [, ref] of y.matchAll(/uses: [^@\s]+@(\S+)/g)) assert.match(ref, /^[0-9a-f]{40}$/); for (const [, f] of y.matchAll(/node (scripts\/[\w-]+\.mjs)/g)) assert.ok(fs.existsSync(path.join(root, f)), f);
  const runs = Array.from(y.matchAll(/^( +)run: (.*(?:\n\1 .*|\n *(?=\n))*)/gm), (m) => m[2]); assert.ok(runs.length >= 15 && runs.some((r) => /DEPLOY_REF is set/.test(r)), 'the commands, those of several lines included');
  for (const r of runs) assert.ok(!/\$\{\{ *(vars|inputs|secrets|github\.(event|ref|head)|needs\.\w+\.outputs|steps)/.test(r), r);
});
