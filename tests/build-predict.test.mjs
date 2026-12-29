// A whole Predict build (scripts/build-snapshot.mjs --predict) against a stand-in exchange that lists the predictions and
// refuses everything else (Polymarket knows every other question, and refuses its prices): what is missing is counted and
// named, the status file is written when nothing more can be added to it, and the question list keeps its places for
// settled ones. No network; the pauses between tries are cut short.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { load } from './_load.mjs';

const builder = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../scripts/build-snapshot.mjs');
const MD = load(['js/util.js', 'js/router.js', 'js/api.js', 'js/predict/api.js', 'js/predict/analytics.js', 'js/pages/status.js']), S = MD.router.pages.status, P = MD.predict;
const hex = (n, len) => '0x' + n.toString(16).padStart(len, '0'), NOW = Math.floor(Date.now() / 1000), WEI = '000000000000000000';
/** Prediction i as the exchange lists it, on a question of its own: placed `ago` seconds ago, open or lost; c: what else is known of the question */
const node = (i, ago, settled, c = {}) => {
  const result = settled ? 'COUNTERPARTY_WINS' : 'UNRESOLVED', at = (s) => new Date((NOW - s) * 1000).toISOString(), id = hex(i + 70000, 64);
  return { predictionId: hex(i + 1, 64), createdAt: at(ago), settledAt: settled ? at(ago - 600) : null, settled, result, predictor: hex(4096 + (i % 7), 40), counterparty: hex(8192, 40), predictorCollateral: '1' + WEI, counterpartyCollateral: '1' + WEI,
    pickConfig: { pickConfigId: hex(i + 9, 64), resolved: settled, result, endsAt: null, picks: [{ conditionId: id, predictedOutcome: 'YES', condition: Object.assign({ conditionId: id, question: 'Question ' + i, endTime: NOW + 86400, settled, resolvedToYes: false, estimatedPrice: 0.5, category: { name: 'Sports', slug: 'sports' }, tags: [] }, c) }] } };
};
/** The build over these predictions, of which the exchange counts `extra` more than it lists; site: the published files
 *  (none: a first build), code: how the build is to end, cache: the price cache it finds (text), kalshi: every question is
 *  one of Kalshi's, as the exchange's list says. What lies in the project's own data/ is not there for it: on GitHub the
 *  tests of a new version run a second time with today's snapshot beside them, and at home with whatever was built last */
function build(nodes, extra, { site = {}, code = 0, cache = null, kalshi = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'md-predict-')), at = (f) => path.join(dir, f), json = (f) => JSON.parse(fs.readFileSync(at(f), 'utf8'));
  fs.writeFileSync(at('world.json'), JSON.stringify({ nodes, total: nodes.length + extra, site, kalshi })); if (cache) { fs.mkdirSync(at('cache')); fs.writeFileSync(at('cache/prices.json'), cache); }
  fs.writeFileSync(at('stub.mjs'), `import fs from 'node:fs';
    const own = ${JSON.stringify(path.resolve(path.dirname(builder), '../data') + path.sep)}, read = fs.readFileSync;
    fs.readFileSync = (f, ...more) => { if (String(f).startsWith(own)) throw Object.assign(new Error('ENOENT: ' + f), { code: 'ENOENT' }); return read(f, ...more); };
    const w = JSON.parse(fs.readFileSync(${JSON.stringify(at('world.json'))}, 'utf8')), wait = globalThis.setTimeout, asked = {}, windows = new Set(), none = { totalCount: 0, pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] };
    globalThis.setTimeout = (f, ms, ...a) => wait(f, ms > 300000 ? ms : 0, ...a);   // (the build's own end stays)
    const say = (data) => new Response(JSON.stringify({ data }), { headers: { 'content-type': 'application/json' } });
    globalThis.fetch = async (url, opts) => {
      const { query = '', variables: v = {} } = opts && typeof opts.body === 'string' ? JSON.parse(opts.body) : {}, kind = (query.match(/^query (\\w+)/) || [0, new URL(url).host])[1]; asked[kind] = (asked[kind] || 0) + 1;
      if (kind === 'meridian.thedatahub.xyz') { const f = w.site[new URL(url).pathname.slice(6)]; return new Response(JSON.stringify(f || ''), { status: f === 503 ? 503 : f ? 200 : 404 }); }
      if (kind === 'C') return say({ predictions: { totalCount: v.filter ? 0 : w.total } });
      if (kind === 'Preds') { const c = v.filter.createdAt; windows.add(c.gte); const nodes = w.nodes.filter((n) => { const t = Date.parse(n.createdAt) / 1000; return t >= c.gte && t <= c.lte; }); return say({ predictions: Object.assign({}, none, { totalCount: nodes.length, nodes }) }); }
      if (kind.startsWith('gamma')) return new Response(JSON.stringify({ markets: new URL(url).searchParams.getAll('condition_ids').filter((id) => !w.kalshi && parseInt(id.slice(-4), 16) % 2).map((conditionId) => ({ conditionId, clobTokenIds: '["7"]' })) }));
      if (w.kalshi && v.filter && v.filter.conditionIds) return say({ conditions: Object.assign({}, none, { nodes: v.filter.conditionIds.map((id) => ({ conditionId: id, similarMarket: { markets: ['https://kalshi.example/x?op_market_ticker=kxa-26sep25aa' + id.slice(-5) + '-x&op_order_side=yes'] } })) }) });
      const list = query.match(/\\b(trades|secondaryTrades)\\(/); if (list) return say({ [list[1]]: none });
      return new Response('{"errors":[{"message":"refused"}]}', { status: 400 });
    };
    process.on('exit', () => fs.writeFileSync(${JSON.stringify(at('asked.json'))}, JSON.stringify(Object.assign(asked, { windows: windows.size }))));`);
  const r = spawnSync(process.execPath, ['--import', pathToFileURL(at('stub.mjs')).href, builder, '--predict', '--out', at('out'), '--cache', at('cache/prices.json')], { encoding: 'utf8', timeout: 60000 });
  assert.equal(r.status, code, r.stdout + r.stderr);
  const got = { asked: json('asked.json'), status: json('out/predict-status.json'), snapshot: json('out/predict.json'), list: code ? null : json('out/predict-questions.json').questionsWithOi, slips: code ? null : json('out/slips/00.json'), cache: fs.existsSync(at('cache/prices.json')) ? fs.readFileSync(at('cache/prices.json'), 'utf8') : null };
  fs.rmSync(dir, { recursive: true, force: true }); return got;
}

test('predictions the exchange counts and the build has not read: read once more, then counted and named; the status file names every part that failed, the last one too', () => {
  // 1,210 questions with open bets (7 of them past their listed end, 5 settled while the bet is not yet), 1,020 whose bets settled within the last ten days
  const open = Array.from({ length: 1210 }, (_, i) => node(i, 20 * 86400 + i * 60, false, i < 7 ? { endTime: NOW - 3600 } : i < 12 ? { settled: true, resolvedToYes: true } : {})), settled = Array.from({ length: 1020 }, (_, i) => node(2000 + i, 7200 + i * 600, true));
  const { asked, status, snapshot, list } = build(open.concat(settled), 15), h = status.health;
  assert.equal(h.missing, 15); assert.ok(asked.windows >= 24, 'a window a week since launch'); assert.equal(asked.Preds, 2 * asked.windows, 'everything was read twice'); assert.equal(h.complete, true, 'too few to hold the snapshot back');
  for (const p of ['predictions', 'prices', 'kalshi-prices', 'claims', 'questions', 'cash']) assert.ok(h.failed.includes(p), p + ' is named');
  for (const p of h.failed) assert.ok(S.PARTS.has(p), p + ' has words on the Data status page');
  assert.match(S.failedParts(h)[0], /^15 predictions the exchange counts: missing from every figure/);
  assert.deepEqual(snapshot.health, h, 'the snapshot says the same'); assert.equal(snapshot.builtAt, status.builtAt); assert.equal(status.dataAt, (NOW - 7200) * 1000, 'when the newest prediction was placed');
  // the question list: every question with money on it, and 1,000 of the settled ones, the newest settled first
  assert.equal(status.questionsLive, 1210); assert.equal(list.length, 2210); assert.equal(status.questions, 2210);
  assert.equal(status.questionsOpen, 1198, 'the open ones, by the rule of the Questions page'); assert.equal(list.filter((q) => P.questionOpen(q, status.builtAt)).length, 1198);
  assert.deepEqual(list.slice(1210).map((q) => q.q), settled.slice(0, 1000).map((n) => n.pickConfig.picks[0].condition.question)); assert.equal(status.recentFrom, Date.parse(settled[999].settledAt), 'how far back they reach');
});

test('a build without its price cache takes the prices from the published snapshot, and publishes nothing when it cannot read them there', () => {
  const nodes = [node(1, 90 * 86400, true), node(2, 90 * 86400, true)], k = (i, p) => ({ k: [['Question ' + i, 1, 0.5, null, 'Sports', null, p]] });
  const site = { 'predict-status.json': { builtAt: Date.now() - 600000, vigCoverage: 1 }, 'slips/00.json': { slips: { [nodes[0].predictionId]: k(1, 0.42), [nodes[1].predictionId]: k(2) } } };
  const first = build(nodes, 0, { site }); assert.equal(first.status.vigCoverage, 1);
  // the next build, with what the first left and published: the same price, and the site is asked for its status only
  const next = build(nodes, 0, { site: { 'predict-status.json': first.status, 'slips/00.json': first.slips }, cache: first.cache }); assert.deepEqual([next.status.vigCoverage, next.asked['meridian.thedatahub.xyz']], [1, 1]); assert.equal(next.slips.slips[nodes[0].predictionId].k[0][6], 0.42);
  assert.match(build(nodes, 0, { site: Object.assign({}, site, { 'slips/00.json': 503 }), code: 1 }).status.error, /would replace their only copy/);
});

test('with the prices of a lost cache come the Kalshi markets of all their questions, not of some a build', () => {
  const nodes = Array.from({ length: 1100 }, (_, i) => node(i, 90 * 86400 + i * 60, true)), slips = Object.fromEntries(nodes.map((n, i) => [n.predictionId, { k: [['Question ' + i, 1, 0.5, null, 'Sports', null, 0.42]] }]));
  const { coverage } = build(nodes, 0, { kalshi: true, site: { 'predict-status.json': { builtAt: Date.now() - 600000, vigCoverage: 1100 }, 'slips/00.json': { slips } } }).snapshot.agg.vig;
  assert.deepEqual([coverage.withAtBet, coverage.kalshi], [1100, 1100]);
});

test('a few predictions short (some arrive while it reads): counted, but no part that failed, and nothing read again', () => {
  const { asked, status } = build(Array.from({ length: 30 }, (_, i) => node(i, 7200 + i * 600, i > 9)), 10);
  assert.equal(status.health.missing, 10); assert.ok(!status.health.failed.includes('predictions')); assert.equal(asked.Preds, asked.windows);
  assert.equal(build(Array.from({ length: 3 }, (_, i) => node(i, 7200, true)), 0).status.health.missing, 0);
});

test('a bet only a private wallet took: the status file counts it beside the self-matched ones, and its record says so', () => {
  const nodes = Array.from({ length: 24 }, (_, i) => Object.assign(node(i, 7200 + i * 600, true), { predictor: hex(5000 + i, 40) })); nodes[3].counterparty = hex(9000, 40); nodes[5].counterparty = nodes[5].predictor;
  const { status, slips } = build(nodes, 0); assert.deepEqual([status.predictions, status.selfMatched, status.privateBets, status.bettors], [24, 1, 1, 22]);
  assert.deepEqual(Object.values(slips.slips).filter((x) => x.pv).map((x) => x.id), [nodes[3].predictionId]);
});
