// Predict → Questions: what is listed under each tab, search, category and tag, in which order; and what the page says of
// the ended questions while Polymarket's answer about some of them is missing (it is asked again after the pause it wants,
// with an end, and until then a count is no fact).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MD, P, U, json, open, fire, pred, seconds, settle, ME, NOW, DAY } from './_predict.mjs';

const UI = MD.ui, R = P.res, H = 3600000, id = (i) => '0x' + i.toString(16).padStart(64, '0');
/** A question with one open bet of $10 on YES, unless said otherwise */
const question = (i, o = {}) => Object.assign({ id: id(i), q: 'Question ' + i + '?', cat: 'Crypto', slug: 'crypto', tags: [], ep: 0.5, oi: 20, end: NOW + 10 * DAY, created: NOW - 30 * DAY, settled: false, yes: false, nd: false, pub: true, src: 'https://polymarket.com/event/q' + i, n: 1, b: 1, s: 10, sw: 10, l: NOW - DAY, op: [{ id: 'p' + i, s: 10, p: ME, k: [[id(i), 1]] }] }, o);
// Polymarket, as the page asks it: 40 questions a request; refuse(ids): a refusal, or nothing
const GAMMA = new Map(); let refuse = () => null, asked = [];
const market = (i, o) => GAMMA.set(id(i), Object.assign({ conditionId: id(i), question: 'Question ' + i + '?', outcomes: '["Yes","No"]', outcomePrices: '["0.5","0.5"]', closed: false, acceptingOrders: true, endDate: new Date(NOW - H).toISOString(), umaResolutionStatuses: '[]' }, o));
const LOST = { closed: true, acceptingOrders: false, outcomePrices: '["0","1"]', umaResolutionStatus: 'resolved', closedTime: new Date(NOW - H).toISOString() };
globalThis.fetch = async (url) => {
  if (!String(url).startsWith(R.GAMMA)) throw new TypeError('no network in a test');
  const ids = Array.from(String(url).matchAll(/condition_ids=([^&]+)/g), (m) => m[1]), closed = /closed=true/.test(url); if (!closed) asked.push(ids); const no = refuse(ids);
  if (no && no.hangs) return new Promise(() => {}); if (no && no.body) return { ok: true, status: 200, headers: { get: () => null }, json: async () => no.body };
  if (no) return { ok: false, status: no.status, headers: { get: (k) => (/retry-after/i.test(k) && no.after ? String(no.after) : null) }, json: async () => ({}) };
  return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ markets: ids.map((x) => GAMMA.get(x)).filter((m) => m && m.closed === closed) }) };
};
const rounds = () => asked.filter((x) => x.length > 30);   // (the page's own question: the rows on screen are at most 25)
const visit = async (list, params, fn) => {
  asked = []; P.loadSnapshot = async () => (P._snap = { remote: true, builtAt: NOW, agg: {}, questionsWithOi: json(list), tags: ['BTC', 'NBA', 'Nobody'] });
  const p = await open('/predict/questions', params); p.names = () => p.table('Question').rows.map((r) => r.children[0].textContent.replace(/\?.*/, '')); p.tab = () => p.button('Ended').textContent; p.note = () => p.root.querySelectorAll('span.dim.small').map((x) => x.textContent).find((t) => /ended, not settled|with Meridian bets$|with Meridian bets ·/.test(t));
  try { await fn(p); } finally { p.close(); refuse = () => null; P._snap = null; }
};

test('a refused request leaves the other questions unread only until its pause is over, and no count is a fact before', async () => {
  // 200 questions past their end; on every second one the only bet has lost already: nothing is at stake there
  const list = Array.from({ length: 200 }, (_, i) => question(1000 + i, { end: NOW - 2 * DAY })); list.forEach((q, i) => market(1000 + i, i % 2 ? LOST : {}));
  let n = 0; refuse = (ids) => (ids.length > 30 && ++n === 2 ? { status: 429, after: 20 } : null);
  await visit(list, { status: 'ended' }, async (p) => {
    assert.equal(rounds().length, 2, 'asked too often: the round ends there'); assert.match(p.tab(), /\(up to \d+\)$/); assert.match(p.note(), /Polymarket did not answer for 1\d\d of them yet \(asked again shortly\): some of these may have nothing at stake any more/);
    const n0 = asked.length; await seconds(18); assert.equal(asked.length, n0, 'nobody asks before the pause it wants is over, the rows on screen included');
    // (which requests go out before the refusal is read hangs on the order of the answers, so not their number but what is asked)
    const left = list.map((q) => q.id).filter((x) => !R.get(x).loaded); await seconds(4); assert.deepEqual(asked.slice(n0).flat().sort(), left.sort(), 'then what is missing, each question once');
    assert.equal(p.tab(), 'Ended · unsettled (100)'); assert.match(p.note(), /^100 ended, not settled yet · 100 more not listed: nothing is at stake on them any more/); assert.doesNotMatch(p.note(), /did not answer/);
  });
});

test('one request that fails takes nothing from the others, and asking again has an end', async () => {
  const some = (from) => { const list = Array.from({ length: 200 }, (_, i) => question(from + i, { end: NOW - 2 * DAY })); list.forEach((q, i) => market(from + i)); return list; };
  refuse = (ids) => (ids.includes(id(2050)) ? { status: 502 } : null);
  await visit(some(2000), { status: 'ended' }, async (p) => { assert.equal(rounds().length, 5, 'the second of five failed, all five were asked'); assert.match(p.note(), /^200 ended, not settled yet · Polymarket did not answer for \d+ of them yet/); });
  // nothing gets through at all
  refuse = () => { throw new TypeError('Failed to fetch'); };
  await visit(some(4000), { status: 'ended' }, async (p) => {
    assert.equal(rounds().length, 1); assert.match(p.note(), /did not answer for any of them yet \(asked again shortly\)/); await seconds(16); assert.equal(rounds().length, 2); await seconds(28); assert.equal(rounds().length, 2, 'twice as long before the third'); await seconds(2); assert.equal(rounds().length, 3);
    await seconds(560); assert.equal(rounds().length, 6, 'five tries after the first, then no more'); assert.match(p.note(), /did not answer for any of them \(reload the page to ask again\)/); assert.equal(p.tab(), 'Ended · unsettled (up to 200)');
  });
});

test('an answer that never comes has failed after twenty seconds, one in another form at once; meanwhile the count is none yet', async () => {
  const some = (from) => { const list = Array.from({ length: 60 }, (_, i) => question(from + i, { end: NOW - 2 * DAY })); list.forEach((q, i) => market(from + i)); return list; };
  refuse = () => ({ hangs: true });
  await visit(some(6000), { status: 'ended' }, async (p) => {
    assert.match(p.note(), /^60 ended, not settled yet · checking them with Polymarket…$/); assert.equal(p.tab(), 'Ended · unsettled (up to 60)'); await seconds(19); assert.match(p.note(), /checking them/);
    await seconds(2); assert.match(p.note(), /Polymarket did not answer for any of them yet \(asked again shortly\)/); refuse = () => null; await seconds(16); assert.equal(p.tab(), 'Ended · unsettled (60)'); assert.equal(p.note(), '60 ended, not settled yet');
  });
  refuse = () => ({ body: { error: 'busy' } }); await visit(some(7000), { status: 'ended' }, async (p) => { assert.match(p.note(), /did not answer for any of them yet/); assert.doesNotMatch(p.text(), /no Polymarket record/); });
});

test('the Open tab says it too: a combo\'s ended leg nobody could read may have lost the bet already', async () => {
  market(5001); market(5002, LOST); market(5003); const combo = (i, legs) => ({ id: 'combo' + i, s: 10, p: ME, k: legs.map((x) => [id(x), 1]) });
  const list = [question(5001, { end: NOW - DAY, op: [combo(1, [5001, 5003])] }), question(5002, { end: NOW - DAY, op: [combo(2, [5002, 5004])] }), question(5003, { op: [combo(1, [5001, 5003])] }), question(5004, { op: [combo(2, [5002, 5004])] }), question(5005)]; market(5004); market(5005);
  let down = true; refuse = (ids) => (down && (ids.includes(id(5001)) || ids.includes(id(5002))) ? { status: 503 } : null);
  await visit(list, {}, async (p) => {
    assert.deepEqual(p.names().sort(), ['Question 5003', 'Question 5004', 'Question 5005']); assert.match(p.note(), /^3 questions with Meridian bets · Polymarket did not answer for 2 of them yet \(asked again shortly\): some of these may have nothing at stake any more$/);
    p.press('Ended'); assert.match(p.table('Question').rows[0].textContent, /Ended 1d ago.*what Polymarket says of it is not read yet.*ended/s, 'not "open"'); p.press('Open');
    down = false; await seconds(16); assert.deepEqual(p.names().sort(), ['Question 5003', 'Question 5005']); assert.match(p.note(), /^2 questions with Meridian bets · 1 more not listed/);
  });
});

// a market of each kind: two running, one settled, one nobody has money on any more, and five past their end
const kinds = () => {
  market(1); market(2); market(4, { endDate: new Date(NOW + 5 * DAY).toISOString() }); market(5, { umaResolutionStatus: 'proposed', acceptingOrders: false }); market(7, LOST);
  market(6, { closed: true, acceptingOrders: false, outcomePrices: '["1","0"]', umaResolutionStatus: 'resolved', umaEndDate: new Date(NOW - 12 * DAY).toISOString(), closedTime: new Date(NOW - 12 * DAY).toISOString() });
  return [question(1, { q: 'Bitcoin above 100k?', tags: ['BTC'], oi: 100, sw: 500, b: 2, n: 4 }), question(2, { q: 'Lakers win?', cat: 'Sports', slug: 'sports', tags: ['NBA'], oi: 50, sw: 900, end: NOW + DAY }), question(3, { q: 'Alcaraz wins?', cat: 'Sports', slug: 'sports', settled: true, yes: true, oi: 0, b: 0, sw: 300, n: 2, end: NOW - 5 * DAY, op: [] }),
    question(4, { q: 'Still trading?', end: NOW - 2 * DAY, sw: 100 }), question(5, { q: 'Proposed?', end: NOW - DAY, sw: 50 }), question(6, { q: 'Waiting for Meridian?', end: NOW - 13 * DAY, sw: 40 }), question(7, { q: 'Lost already?', end: NOW - 3 * DAY, sw: 70 }), question(8, { q: 'Nobody left?', oi: 0, b: 0, sw: 20, n: 1, op: [] })];
};
const row = (p, head) => { p.table('Question').sort(head); return p.names(); };

test('Questions: each tab, its search, category and tag; sorted by a column, up or down', async () => {
  await visit(kinds(), {}, async (p) => {
    assert.deepEqual(p.names(), ['Lakers win', 'Bitcoin above 100k'], 'open: money on it and not past its end; the most staked first'); assert.equal(p.note(), '2 questions with Meridian bets');
    assert.deepEqual(row(p, 'Meridian OI'), ['Bitcoin above 100k', 'Lakers win']); assert.deepEqual(row(p, 'Meridian OI'), ['Lakers win', 'Bitcoin above 100k'], 'and back'); assert.deepEqual(row(p, 'Question'), ['Bitcoin above 100k', 'Lakers win'], 'names start at A');
    p.press('Settled'); assert.deepEqual(p.names(), ['Alcaraz wins']); p.press('All'); assert.equal(p.names().length, 8);
    const box = p.root.querySelector('input.input'); const type = async (s) => { box.value = s; fire(box, 'input'); await seconds(1); }; await type('BITCOIN'); assert.deepEqual(p.names(), ['Bitcoin above 100k']); await type('nba'); assert.deepEqual(p.names(), ['Lakers win'], 'a tag is found too'); await type('');
    const cat = p.root.querySelector('select'); cat.value = 'sports'; fire(cat, 'change'); assert.deepEqual(p.names().sort(), ['Alcaraz wins', 'Lakers win']); cat.value = ''; fire(cat, 'change');
    p.press('BTC'); assert.deepEqual(p.names(), ['Bitcoin above 100k']); assert.ok(!p.root.querySelectorAll('button').some((b) => b.textContent === 'Nobody'), 'no button for a tag none of them has');
  });
  await visit(kinds(), { q: 'win', cat: 'nonsense', status: 'all', tag: 'nonsense' }, (p) => assert.deepEqual(p.names().sort(), ['Alcaraz wins', 'Lakers win'], 'a link\'s unknown category or tag is none'));
});

test('Home and Data status count the open questions by the rule of the Open tab; only the page knows what Polymarket has settled since', async () => {
  market(9); market(10, LOST); const sold = { id: 'p9', s: 10, p: ME, k: [[id(9), 1]], x: 1 };
  const list = kinds().concat(question(9, { q: 'Everybody sold?', op: [sold] }), question(10, { q: 'Lost on Polymarket?', end: NOW + DAY })), counted = () => list.filter((q) => P.questionOpen(q, NOW)).map((q) => q.q.replace('?', '')).sort();
  await visit(list, {}, async (p) => { assert.deepEqual(counted(), ['Bitcoin above 100k', 'Lakers win', 'Lost on Polymarket']); assert.deepEqual(p.names().sort(), ['Bitcoin above 100k', 'Lakers win']); assert.match(p.note(), /^2 questions with Meridian bets · 2 more not listed: nothing is at stake on them any more/); });
});

test('Questions, ended: the furthest along first, the payout Meridian owes before all, and none with nothing at stake', async () => {
  await visit(kinds(), { status: 'ended' }, async (p) => {
    assert.deepEqual(p.names(), ['Waiting for Meridian', 'Proposed', 'Still trading']); assert.equal(p.tab(), 'Ended · unsettled (3)'); assert.match(p.note(), /^3 ended, not settled yet · 1 more not listed: nothing is at stake on it any more/);
    assert.match(p.text(), /1 prediction whose legs have all resolved in the bettor's favour on Polymarket, .*oldest 12 days/); assert.deepEqual(row(p, 'Staked on Meridian'), ['Still trading', 'Proposed', 'Waiting for Meridian'], 'a chosen column goes before the pipeline');
  });
});

test('a question opens over the page, from its row and by its address: its chance now with its age and source first, then who bet on it', async () => {
  const bets = [json(P.slim(pred(id(0xd1), { stake: 40, cp: 60, legs: [{ id: id(101), q: 'Bitcoin above 100k?' }] }), { ids: true }))], get = globalThis.fetch, asked = [], dialogs = () => document.querySelectorAll('.modal'), box = () => dialogs().pop(); let mid = '0.373';
  globalThis.fetch = async (url, o) => { const u = String(url); if (/data\/questions\//.test(u)) return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({ id: id(101), total: 1, predictions: bets }) }; if (/midpoints/.test(u)) { asked.push(u); return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ 77: mid }) }; } return get(url, o); };
  // (four questions no other test has asked Polymarket for: what it said is kept for five minutes, and the clock here stands still)
  const list = [question(101, { q: 'Bitcoin above 100k?', sw: 500 }), question(102, { q: 'Lakers win?', sw: 900, end: NOW + DAY }), question(103, { q: 'Alcaraz wins?', settled: true, yes: true, oi: 0, b: 0, op: [] }), question(104, { q: 'Nobody left?', oi: 0, b: 0, op: [] })];
  market(101, { clobTokenIds: '["77","78"]', endDate: new Date(NOW + 10 * DAY).toISOString() }); market(102, { outcomePrices: '["0.61","0.39"]', endDate: new Date(NOW + DAY).toISOString() });
  try {
    await visit(list, {}, async (p) => {
      p.table('Question').rows[1].click(); await settle(); assert.equal(dialogs().length, 1); assert.match(box().textContent, /^Bitcoin above 100k\?37%Chance of YESthe middle of Polymarket's order book, read 0s ago/, box().textContent.slice(0, 200)); assert.match(box().textContent, /1 prediction on this question.*Copy link.*\$40\.00/s);
      assert.match(box().querySelector('.ph-wide').textContent, /^YES Bitcoin above 100k\? /, 'on a phone the legs have two thirds of a line: in one third a question took six lines');
      mid = '0.52'; const n = asked.length; await seconds(95); assert.ok(asked.length > n, 'asked again while it is open'); assert.match(box().textContent, /^Bitcoin above 100k\?52%Chance of YES/); UI.closeModals(); const m = asked.length; await seconds(29); assert.equal(asked.length - m <= 1, true, 'the list alone asks on');
      p.table('Question').rows[0].click(); await settle(); assert.match(box().textContent, /^Lakers win\?61%Chance of YESPolymarket's last price, read \d+[sm] ago/); UI.closeModals();
    });
    // by its address: also one that Polymarket has not answered for, a settled one (its result, no chance), and one that is not here
    await visit(list, { question: id(104) }, async () => { assert.match(box().textContent, /^Nobody left\?50%Chance of YESMeridian's estimate in the snapshot, which can lag, read \d+[smh] ago/); UI.closeModals(); });
    await visit(list, { question: id(103).toUpperCase().replace('0X', '0x') }, async () => { assert.match(box().textContent, /^Alcaraz wins\?YESSettled on Meridian/); assert.doesNotMatch(box().textContent, /Chance of YES/); UI.closeModals(); });
    for (const [what, says] of [[id(0xeee), /No such question here.*nobody has bet on it through Meridian, or its bets were settled earlier\.Meridian Predict/], ['0x12', /No such question here.*That is not a question's id/]]) await visit(list, { question: what }, async (p) => { assert.match(box().textContent, says); assert.equal(p.names().length, 2, 'over the list'); UI.closeModals(); });
  } finally { globalThis.fetch = get; UI.closeModals(); }
});

test('a chance that is nearly nothing or nearly certain is not said to be either', async () => {
  const of = [[0, '0%'], [0.0004, '<1%'], [0.003, '<1%'], [0.005, '1%'], [0.42, '42%'], [0.994, '99%'], [0.9951, '>99%'], [0.9999, '>99%'], [1, '100%']], list = of.map(([ep], i) => question(300 + i, { ep, sw: 100 - i, src: null }));
  await visit(list, {}, async (p) => {
    const bars = p.table('Question').rows.map((r) => r.querySelector('.prob')); assert.deepEqual(bars.map((b) => b.textContent), of.map(([, t]) => t)); assert.deepEqual([1, 2, 7].map((i) => bars[i].getAttribute('title').replace(/^.*: /, '')), ['0.04%', '0.3%', '99.99%']);
  });
});

test('an ended question of Polymarket\'s Protocol V2 with a proposal: named in its row, and the details say by whom and until when', async () => {
  const get = globalThis.fetch, now = Date.now(), iso = (t) => new Date(t).toISOString(), list = [question(201, { q: 'Rain in Porto?', end: now - 2 * H })]; market(201, { version: 'v2', outcomePrices: '["0.01","0.99"]', endDate: iso(now - 2 * H), resolvedBy: '0x' + '0a'.repeat(20) });
  globalThis.fetch = async (url, o) => (String(url).startsWith(R.RESOLUTIONS) ? { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ data: [{ condition_id: id(201), status: 'active', extended_review: false, uma: { state: 'proposed', cycle: 1, requested_at: iso(now - 30 * H), proposal: { proposer: '0x' + 'd9'.repeat(20), price: '0', proposed_at: iso(now - 6 * 60000), expires_at: iso(now + 24 * 60000) } } }] }) } : get(url, o));
  try {
    await visit(list, { status: 'ended' }, async (p) => {
      const row = p.table('Question').rows[0]; assert.match(row.textContent, /No proposed 6m ago/); assert.match(row.textContent, /challenge window ends .* \(in 24m\)/); assert.match(row.textContent, /proposed: No/);
      row.querySelector('.res-info').click(); await settle(); const said = document.querySelectorAll('.modal').pop().textContent; assert.match(said, /Oracle requestopened /); assert.match(said, /ProposalNo by 0xd9d9d9…d9d9d9 · challenge window ends /, said.slice(0, 900)); assert.match(said, /Challenge window30 min(?! ·)/); assert.doesNotMatch(said, /NaN|1970|undefined/); UI.closeModals();
    });
  } finally { globalThis.fetch = get; UI.closeModals(); }
});

test('a slip is offered for copying until the first leg\'s listed end, by the exchange\'s clock', async () => {
  const now = Date.now(), pid = id(0xabc), n = json(P.slim(pred(pid, { legs: [{ q: 'Ends in an hour?' }] }))); n.k[0][3] = now + H;
  const get = globalThis.fetch, skew = U.clockSkew; P._snap = null; globalThis.fetch = async (url) => (/slips\//.test(url) ? { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ builtAt: now, slips: { [pid]: n } }) } : get(url));
  try {
    for (const [ahead, offered] of [[0, true], [2 * H, false]]) { U.clockSkew = ahead; const p = await open('/predict/p/' + pid); assert.equal(/Copy slip to Meridian Predict/.test(p.text()), offered, p.text().slice(0, 300)); if (!offered) assert.match(p.text(), /1 of its 1 leg has passed Meridian's listed end time/); p.close(); }
  } finally { globalThis.fetch = get; U.clockSkew = skew; }
});

test('whether a question has ended is the exchange\'s clock, not this device\'s', async () => {
  const now = Date.now(), list = [question(3001, { q: 'Ends in an hour?', end: now + H }), question(3002, { q: 'Ended an hour ago?', end: now - H })]; market(3001, { endDate: new Date(now + H).toISOString() }); market(3002);
  const skew = U.clockSkew;
  try {
    for (const [ahead, open_, ended] of [[0, ['Ends in an hour'], '(1)'], [2 * H, [], '(2)'], [-2 * H, ['Ends in an hour', 'Ended an hour ago'], '']]) { U.clockSkew = ahead; await visit(list, {}, (p) => { assert.deepEqual(open_.length ? p.names().sort() : [], open_.slice().sort()); assert.equal(p.tab(), ('Ended · unsettled ' + ended).trim()); }); }
  } finally { U.clockSkew = skew; }
});
