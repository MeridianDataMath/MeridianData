// Predict resolution tracker: where a question stands between Polymarket, the UMA oracle and Meridian. Real cases from
// 2026-09-23: the GTA VI "by September 30" market listed with a copied Sep 1 end date, the CPBL game postponed by a
// typhoon and still listed on its original date, unlisted questions Meridian's settlement bot never relays, 50/50 legs.
process.env.TZ = 'UTC';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load } from './_load.mjs';

const MD = load(['js/util.js', 'js/api.js', 'js/predict/api.js', 'js/predict/analytics.js', 'js/predict/resolution.js']);
const R = MD.predict.res;

// Gamma records served by a stubbed fetch, keyed by condition id; price histories (Polymarket's Data API: the CLOB's own
// address answers 410 to everyone since 11 December 2026) keyed by token id, paid: the payout a settled one ends with
const GAMMA = {}, PRICES = {}; let bare = false;
globalThis.fetch = async (url) => {
  if (/prices-history/.test(url)) {
    if (!String(url).startsWith('https://data-api.polymarket.com/v2/prices-history?')) return { ok: false, status: 410, json: async () => ({}) };
    const p = new URL(url).searchParams, all = PRICES[p.get('token_id')] || []; return { ok: true, json: async () => ({ data: all.filter((x) => x.t >= Number(p.get('start')) && x.t < Number(p.get('end'))).map((x) => ({ timestamp: x.t, price: x.p, resolution_seconds: x.paid ? 0 : 3600 })) }) };
  }
  // Polymarket's markets come from the address that stays, in its wrapper; the old one's bare list is no answer any more
  assert.ok(String(url).startsWith('https://gamma-api.polymarket.com/markets/keyset?'), url); const ids = Array.from(String(url).matchAll(/condition_ids=([^&]+)/g)).map((x) => x[1]); if (bare) return { ok: true, json: async () => ids.map((id) => GAMMA[id]).filter(Boolean) };
  const closedPass = /closed=true/.test(url);
  return { ok: true, json: async () => ({ markets: ids.map((id) => GAMMA[id]).filter((m) => m && !!m.closed === closedPass) }) };
};
const market = (id, o) => (GAMMA[id] = Object.assign({ conditionId: id, question: 'Q', outcomes: '["Yes", "No"]', outcomePrices: '["0.5", "0.5"]', closed: false, acceptingOrders: true, umaResolutionStatuses: '[]' }, o));

test('a deadline stated in the question: 11:59 PM US Eastern that day', () => {
  const sep1 = Date.parse('2026-09-01T03:59:00Z');
  assert.equal(R.titleDeadline('Another GTA VI trailer released by September 30?', sep1), Date.parse('2026-10-01T03:59:00Z'), 'EDT');
  assert.equal(R.titleDeadline('US ceasefire against Iran continues through Sept 30?', sep1), Date.parse('2026-10-01T03:59:00Z'));
  assert.equal(R.titleDeadline('Will X happen by December 31?', Date.parse('2026-12-01T00:00:00Z')), Date.parse('2027-01-01T04:59:00Z'), 'EST');
  assert.equal(R.titleDeadline('Released by January 15?', Date.parse('2026-12-20T00:00:00Z')), Date.parse('2027-01-16T04:59:00Z'), 'next year when the date has passed');
  assert.equal(R.titleDeadline('Launch before March 3, 2027?', sep1), Date.parse('2027-03-04T04:59:00Z'), 'explicit year');
  assert.equal(R.titleDeadline('Fed rate cut by October 2026 meeting?', sep1), null, 'a month without a day is no deadline');
  assert.equal(R.titleDeadline('Will the price of Bitcoin be above $60,000 on August 12?', sep1), null, '"on" dates are the market\'s own schedule');
  assert.equal(R.titleDeadline('Will Karen Bass win the 2026 Los Angeles mayoral election?', sep1), null);
  // listed to end at 11:59 PM ET on Dec 31, 2026: the nearest Dec 31 is that one, not 2027's
  const hormuz = Date.parse('2027-01-01T04:59:00Z');
  assert.equal(R.titleDeadline('Strait of Hormuz traffic returns to normal by December 31?', hormuz), hormuz, 'the year nearest the listing');
});

test('Polymarket\'s markets: a list outside its wrapper is a failed read, asked again, never "no such question"', async () => {
  const id = '0x' + 'ab12'.repeat(16); market(id, { question: 'Wrapped?' });
  bare = true; try { assert.deepEqual((await R.markets([id])).failed, [id]); } finally { bare = false; }
  assert.deepEqual((await R.markets([id])).failed, []);
});

test('neg-risk markets are read through negRiskRequestID; a proposal without the oracle states no time', async () => {
  const id = '0xnegrisk', plain = '0xplainq';
  market(id, { question: 'Will Germany win on 2026-10-01?', negRisk: true, questionID: '0xq', negRiskRequestID: '0xr', resolvedBy: '0x69c47de9', umaResolutionStatus: 'proposed', updatedAt: '2026-10-01T21:25:23.480605Z', endDate: '2026-10-01T20:00:00Z' });
  market(plain, { questionID: '0xq2', negRiskRequestID: '0xr2' });
  await R.load([id, plain], { deep: false });
  assert.equal(R.get(id).m.questionId, '0xr');
  assert.equal(R.get(plain).m.questionId, '0xq2', 'a standard market keeps its questionID');
  const s = R.state({ end: Date.parse('2026-10-01T20:00:00Z'), settled: false }, id, Date.parse('2026-10-01T21:30:00Z'));
  assert.equal(s.code, 'proposed'); assert.equal(s.main, 'Outcome proposed on UMA'); assert.equal(s.at, null);
  assert.equal(s.sub, 'challenge window 2 h from the proposal');
});

test('past its listed end but still trading with no outcome priced in: open, not "awaiting proposal"', async () => {
  const id = '0xbass', ended = '0xended';
  market(id, { question: 'Will Karen Bass win the 2026 Los Angeles mayoral election?', endDate: '2026-06-03T03:59:00Z', outcomePrices: '["0.395", "0.605"]', umaBond: '500' });
  market(ended, { question: 'Q', endDate: '2026-09-01T03:59:00Z', acceptingOrders: false });
  await R.load([id, ended], { deep: false });
  const now = Date.parse('2026-10-01T00:00:00Z');
  const s = R.state({ end: Date.parse('2026-06-03T03:59:00Z'), settled: false }, id, now);
  assert.equal(s.code, 'trading'); assert.equal(s.chip[0], 'open');
  assert.match(s.main, /^Still trading on Polymarket · its listed end date \(Jun [23], 2026\) has passed$/);
  assert.match(s.sub, /^no outcome priced in yet \(Yes 40% · No 60%\) · resolves as its rules state$/);
  // halted with no bond on record: no amount is invented
  const e = R.state({ end: Date.parse('2026-09-01T03:59:00Z'), settled: false }, ended, now);
  assert.equal(e.code, 'awaiting'); assert.match(e.sub, /a proposal opens a 2 h challenge window/); assert.doesNotMatch(e.sub, /\$/);
  assert.doesNotMatch(R.explainer(), /\$750/);
});

test('an open market names its date for what it is, not as a resolution time', async () => {
  const id = '0xfed';
  market(id, { question: 'Fed rate cut by October 2026 meeting?', endDate: '2027-01-29T04:59:00Z', outcomePrices: '["0.6", "0.4"]' });
  await R.load([id], { deep: false });
  const s = R.state({ end: Date.parse('2027-01-29T04:59:00Z'), settled: false }, id, Date.parse('2026-10-01T00:00:00Z'));
  assert.equal(s.code, 'trading'); assert.match(s.main, /^Polymarket end date Jan 2[89], 2027 /);
  assert.match(s.sub, /Polymarket resolves it once the outcome is known under its rules, which can be before or after this date · see rules$/);
});

test('GTA VI by September 30: listed as ending Sep 1, still trading → open until the deadline, not "awaiting proposal"', async () => {
  const id = '0xgta';
  market(id, { question: 'Another GTA VI trailer released by September 30?', endDate: '2026-09-01T03:59:00Z', outcomePrices: '["0.045", "0.955"]' });
  await R.load([id], { deep: false });
  const now = Date.parse('2026-09-23T00:00:00Z');
  const s = R.state({ end: Date.parse('2026-09-02T03:59:00Z'), settled: false }, id, now);
  assert.equal(s.code, 'trading');
  assert.equal(s.m.endAt, Date.parse('2026-10-01T03:59:00Z'));
  assert.equal(s.m.listedEnd, Date.parse('2026-09-01T03:59:00Z'));
  // Meridian's end time is a listed end, not a betting cutoff (Meridian has taken bets after it)
  assert.match(s.sub, /Meridian end time /); assert.doesNotMatch(s.sub, /bets close/);
  assert.match(s.sub, /earlier than the deadline in the question/);
  // past the real deadline with nothing proposed it is awaiting a proposal again
  assert.equal(R.state({ end: Date.parse('2026-09-02T03:59:00Z'), settled: false }, id, Date.parse('2026-10-02T00:00:00Z')).code, 'awaiting');
});

test('a game long past its scheduled start with nothing proposed is flagged, not "market ended 67d ago"', async () => {
  const id = '0xrakuten';
  market(id, { question: 'Rakuten Monkeys vs. TSG Hawks', outcomes: '["Rakuten Monkeys", "TSG Hawks"]', sportsMarketType: 'moneyline', gameStartTime: '2026-07-10 10:35:00+00', endDate: '2026-07-17T10:35:00Z' });
  await R.load([id], { deep: false });
  const q = { end: Date.parse('2026-07-10T13:35:00Z'), settled: false };
  assert.equal(R.state(q, id, Date.parse('2026-07-09T00:00:00Z')).code, 'trading', 'before the game');
  const during = R.state(q, id, Date.parse('2026-07-10T12:00:00Z'));
  assert.equal(during.code, 'inplay'); assert.equal(during.chip[0], 'in play'); assert.match(during.main, /^Game started/);
  assert.equal(R.state(q, id, Date.parse('2026-07-10T15:00:00Z')).code, 'awaiting', 'four and a half hours in, with no feed: waiting');
  const late = R.state(q, id, Date.parse('2026-09-23T00:00:00Z'));
  assert.equal(late.code, 'noresult', 'without price history it is not called postponed');
  assert.equal(late.chip[0], 'no result · 74d');
  // without rules text, the market's rules decide (and say so); with Polymarket's usual clause, it waits for the make-up game
  assert.match(late.sub, /if it was postponed, the market's rules \(ⓘ\) say how long it waits for a make-up game/);
});

// hourly prices of the first outcome: `pre` until the start, then `post` values in turn
const series = (gameAt, pre, post) => {
  const out = []; const g = Date.parse(gameAt) / 1000;
  for (let i = 12; i >= 0; i--) out.push({ t: g - i * 3600, p: pre });
  post.forEach((p, i) => out.push({ t: g + (i + 1) * 3600, p }));
  return out;
};

test('NPB Rakuten–SoftBank, Sep 21: rained out, still listed on its date, odds never moved → postponed', async () => {
  const id = '0xnpb';
  market(id, { question: 'Tohoku Rakuten Golden Eagles vs. Fukuoka SoftBank Hawks', outcomes: '["Tohoku Rakuten Golden Eagles", "Fukuoka SoftBank Hawks"]', outcomePrices: '["0.27", "0.73"]', bestBid: '0.02', bestAsk: '0.52',
    sportsMarketType: 'moneyline', gameStartTime: '2026-09-21 04:00:00+00', endDate: '2026-09-28T04:00:00Z', slug: 'npb-toh-fuk-2026-09-21', clobTokenIds: '["tokNpb", "tokNpb2"]',
    description: 'If the game is postponed, this market will remain open until the game has been completed. If the game is canceled entirely, with no make-up game, this market will resolve 50-50.',
    events: [{ slug: 'npb-toh-fuk-2026-09-21', period: 'NS', resolutionSource: 'https://npb.jp/' }] });
  // what the CLOB actually served: 40.5 % before the start, 24–52 % on a thin book over the next two and a half days
  PRICES.tokNpb = series('2026-09-21T04:00:00Z', 0.405, [0.41, 0.39, 0.4, 0.41, 0.395, 0.315, 0.41, 0.415, 0.41, 0.385, 0.38, 0.38, 0.24, 0.395, 0.425, 0.515, 0.51, 0.475, 0.505, 0.465, 0.315, 0.295, 0.28, 0.405, 0.38, 0.37, 0.395, 0.405, 0.46, 0.285, 0.27, 0.27]);
  const q = { end: Date.parse('2026-09-21T07:00:00Z'), settled: false, pub: true };
  await R.load([id], { deep: true, now: Date.parse('2026-09-23T20:00:00Z') });
  const early = R.state(q, id, Date.parse('2026-09-21T09:00:00Z'));
  assert.equal(early.code, 'awaiting', 'five hours in: just waiting');
  const s = R.state(q, id, Date.parse('2026-09-23T20:00:00Z'));
  assert.equal(s.code, 'postponed'); assert.equal(s.chip[0], 'postponed');
  assert.equal(s.main, 'Probably postponed · no sign it was played on Sep 21');
  // the window R.history asked for: from the start to "now", 2 days 16 hours later
  assert.match(s.sub, /in the first 2d 16h after it the median odds stayed within 10 points of the pre-game level \(41% before, 40% after\)/);
  assert.match(s.sub, /the market stays open until the make-up game has been played; if it is cancelled instead, it resolves 50-50, which Meridian settles as a loss for the bettor/);
  assert.equal(s.m.source, 'https://npb.jp/');
  assert.equal(R.oddsText(s.m), 'Tohoku Rakuten Golden Eagles 27% · Fukuoka SoftBank Hawks 73%');
});

test('the payout a settled market\'s price history ends with is no price', async () => {
  const id = '0xpaid', g = '2026-09-21T04:00:00Z'; market(id, { sportsMarketType: 'moneyline', gameStartTime: '2026-09-21 04:00:00+00', clobTokenIds: '["tokPaid", "x"]', slug: 'npb-a-b-2026-09-21' });
  PRICES.tokPaid = series(g, 0.4, [0.4, 0.41, 0.4, 0.4, 0.4]).concat([{ t: Date.parse(g) / 1000 + 6 * 3600, p: 1, paid: true }]);
  await R.load([id], { deep: true, now: Date.parse('2026-09-22T04:00:00Z') }); const hv = R.get(id).hv; assert.equal(hv.n, 4, 'the samples from two hours after the start on'); assert.equal(hv.moved, false);
});

test('"now" is the exchange\'s clock for the tracker: what has ended, and how long a payout is owed', async () => {
  const U = MD.util, H = 3600000, now = Date.now(), open = '0xclock1', won = '0xclock2'; market(open, { endDate: new Date(now + H).toISOString() });
  market(won, { closed: true, acceptingOrders: false, outcomePrices: '["1", "0"]', umaResolutionStatus: 'resolved', umaEndDate: new Date(now - 6.5 * 24 * H).toISOString() }); await R.load([open, won], { deep: false });
  const q = { end: now + H, settled: false }, owed = { op: [{ id: 'p', s: 5, k: [[won, 1]] }] };
  try {
    assert.doesNotMatch(R.state(q, open).main, /has passed/); assert.equal(R.owed(owed).stuck, 0);
    U.clockSkew = 24 * H; assert.match(R.state(q, open).main, /has passed/, 'this device is a day behind'); assert.equal(R.owed(owed).stuck, 1, 'seven days ago, not six');
  } finally { U.clockSkew = 0; }
});

test('a played game: the odds go to 99 % → the leader is shown, and odds that moved without a winner → "no result"', async () => {
  const played = '0xplayed', abandoned = '0xcricket';
  market(played, { outcomes: '["Tohoku Rakuten Golden Eagles", "Fukuoka SoftBank Hawks"]', outcomePrices: '["0.998", "0.002"]', sportsMarketType: 'moneyline', gameStartTime: '2026-09-20 05:00:00+00', clobTokenIds: '["tokPlayed", "x"]' });
  market(abandoned, { outcomes: '["Nigeria", "Sierra Leone"]', outcomePrices: '["0.685", "0.315"]', sportsMarketType: 'moneyline', gameStartTime: '2026-09-23 09:00:00+00', clobTokenIds: '["tokCricket", "x"]', slug: 'crint-nga-sle-2026-09-23' });
  PRICES.tokCricket = series('2026-09-23T09:00:00Z', 0.905, [0.915, 0.735, 0.7, 0.615, 0.58, 0.555, 0.6, 0.605, 0.59, 0.58, 0.745, 0.635]);
  const now = Date.parse('2026-09-23T21:30:00Z');
  await R.load([played, abandoned], { deep: true, now });
  const p = R.state({ end: Date.parse('2026-09-20T08:00:00Z') }, played, now);
  assert.equal(p.code, 'awaiting'); assert.match(p.main, /^Game started .+ · Polymarket prices Tohoku Rakuten Golden Eagles at 99\.8%$/);
  const c = R.state({ end: Date.parse('2026-09-23T17:07:00Z') }, abandoned, now);
  assert.equal(c.code, 'noresult'); assert.equal(c.chip[0], 'no result · 12h');
  assert.match(c.sub, /the odds moved after the start, but no winner is priced in \(Nigeria 69% · Sierra Leone 31%\)/);
});

test('re-dated fixtures and Polymarket\'s own "postponed" read as postponed, with the new date', async () => {
  const rsl = '0xrsl', levante = '0xlev', getafe = '0xget';
  market(rsl, { question: 'Will Real Salt Lake win on 2026-04-12?', sportsMarketType: 'moneyline', gameStartTime: '2026-09-24 01:30:00+00', endDate: '2026-09-24T01:30:00Z', slug: 'mls-sea-rsl-2026-04-12-rsl',
    events: [{ slug: 'mls-sea-rsl-2026-04-12', eventDate: '2026-09-23' }] });
  market(levante, { question: 'Will Athletic Club win on 2026-09-16?', sportsMarketType: 'moneyline', gameStartTime: '2026-10-21 18:00:00+00', endDate: '2026-10-21T18:00:00Z', slug: 'lal-lev-bil-2026-09-16-bil',
    events: [{ slug: 'lal-lev-bil-2026-09-16', period: 'POST', resolutionSource: 'javascript:alert(1)' }] });
  market(getafe, { question: 'Will Getafe win on 2026-09-20?', sportsMarketType: 'moneyline', gameStartTime: '2026-09-20 16:00:00+00', endDate: '2026-09-20T16:00:00Z', slug: 'lal-get-ala-2026-09-20-get', events: [{ slug: 'lal-get-ala-2026-09-20', period: 'POST' }] });
  await R.load([rsl, levante, getafe], { deep: false });
  const now = Date.parse('2026-09-23T20:00:00Z');
  const a = R.state({ end: Date.parse('2026-04-12T23:59:00Z') }, rsl, now);
  assert.equal(a.code, 'postponed'); assert.match(a.main, /^Postponed from Apr 12 · now Sep 2[34], /);
  assert.equal(a.orig, Date.UTC(2026, 3, 12, 12));
  const b = R.state({ end: Date.parse('2026-09-16T22:30:00Z') }, levante, now);
  assert.equal(b.code, 'postponed'); assert.equal(b.feed, 'postponed'); assert.match(b.main, /^Postponed from Sep 16 · now Oct 21, /);
  assert.equal(b.m.source, null, 'only http(s) sources become links');
  // the make-up game itself, once under way
  const later = R.state({ end: Date.parse('2026-04-12T23:59:00Z') }, rsl, Date.parse('2026-09-24T02:30:00Z'));
  assert.equal(later.code, 'inplay'); assert.match(later.main, /^Make-up game started .* \(postponed from Apr 12\)$/);
  // the listing's day is that day for every reader, also where noon in London is the next one already (New Zealand, Tonga, Kiribati)
  try {
    for (const zone of ['Pacific/Auckland', 'Pacific/Tongatapu', 'Pacific/Kiritimati', 'Asia/Tokyo', 'America/Los_Angeles', 'Pacific/Pago_Pago']) {
      process.env.TZ = zone; const s = R.state({ end: Date.parse('2026-04-12T23:59:00Z') }, rsl, now);
      assert.match(s.main, /^Postponed from Apr 12 · now Sep 2[34], /, zone); assert.equal(MD.util.fmtDate(s.orig), 'Apr 12, 2026', zone);
      assert.match(R.state({ end: Date.parse('2026-09-16T22:30:00Z') }, levante, now).main, /^Postponed from Sep 16 · now Oct 2[12], /, zone);
      assert.equal(R.state({ end: Date.parse('2026-09-20T20:30:00Z') }, getafe, now).main, 'Postponed · not played on Sep 20', zone);
    }
  } finally { process.env.TZ = 'UTC'; }
  // a fixture that is simply later than its listing day but matches Meridian's cutoff is not a postponement
  assert.equal(R.state({ end: Date.parse('2026-09-24T04:30:00Z') }, rsl, now).code, 'trading');
});

test('Polymarket\'s feed codes: POST = postponed, CAN = cancelled (resolves 50-50, a loss for the bettor on Meridian)', async () => {
  assert.equal(R.feedStatus('POST'), 'postponed'); assert.equal(R.feedStatus('CAN'), 'cancelled'); assert.equal(R.feedStatus('Canceled'), 'cancelled');
  assert.equal(R.feedStatus('NS'), null); assert.equal(R.feedStatus('VFT'), null); assert.equal(R.feedStatus('3/3'), null);
  // WTA Monterrey, Aug 26: the match was never played; before Polymarket resolved it 50-50 the question read "cancelled"
  const id = '0xwta';
  market(id, { question: 'Monterrey Open: Nikola Bartunkova vs Anastasia Potapova', outcomes: '["Nikola Bartunkova", "Anastasia Potapova"]', sportsMarketType: 'moneyline', gameStartTime: '2026-08-26 03:30:00+00', slug: 'wta-bartunk-potapov-2026-08-26', events: [{ slug: 'wta-bartunk-potapov-2026-08-26', period: 'CAN', score: '0-0' }] });
  await R.load([id], { deep: false });
  const s = R.state({ end: Date.parse('2026-09-10T03:59:00Z') }, id, Date.parse('2026-08-26T12:00:00Z'));
  assert.equal(s.code, 'postponed'); assert.equal(s.chip[0], 'cancelled'); assert.match(s.sub, /50-50, which Meridian settles as a loss for the bettor/);
});

test('the played check: median odds before vs after the start', () => {
  const g = Date.parse('2026-09-20T05:00:00Z');
  assert.equal(R.playedCheck(series('2026-09-20T05:00:00Z', 0.375, [0.38, 0.605, 0.9995, 0.9955, 0.9955]), g).moved, true, 'went to 99 %');
  assert.equal(R.playedCheck(series('2026-09-20T05:00:00Z', 0.375, [0.38, 0.5, 0.5, 0.5, 0.5]), g).moved, true, 'a tie: 50-50');
  assert.equal(R.playedCheck(series('2026-09-20T05:00:00Z', 0.47, [0.55, 0.3, 0.62, 0.5, 0.5, 0.5]), g).moved, true, 'a tie from even odds still swung during the game');
  assert.equal(R.playedCheck(series('2026-09-20T05:00:00Z', 0.47, [0.46, 0.48, 0.47, 0.5, 0.45, 0.47]), g).moved, false, 'flat: not played');
  assert.equal(R.playedCheck(series('2026-09-20T05:00:00Z', 0.375, [0.38, 0.37]), g), null, 'too little trading to tell');
  assert.equal(R.playedCheck([], g), null);
  // the CLOB appends its latest price even when the window asked for ended long before: it is not counted
  const pts = series('2026-09-20T05:00:00Z', 0.47, [0.46, 0.48, 0.47, 0.5, 0.45, 0.47]);
  const end = g + 6 * 3600000;
  const hv = R.playedCheck(pts.concat({ t: g / 1000 + 30 * 86400, p: 0.2 }), g, end);
  assert.equal(hv.n, 5); assert.equal(hv.to, end); assert.equal(hv.moved, false);
  assert.equal(R.playedCheck(pts.concat({ t: g / 1000 + 30 * 86400, p: 0.2 }), g).n, 6, 'without an end every point counts');
});

/** Two questions of one match, both resolved YES on Polymarket and never settled on Meridian, read by the tracker */
const spain = async () => {
  const id = '0xspain', other = '0xexact', closed = { closed: true, closedTime: '2026-07-02 21:38:00+00', umaEndDate: '2026-07-02T21:38:00Z', outcomePrices: '["1", "0"]' };
  market(id, { question: 'Spain vs. Austria: Spain O/U 1.5', outcomes: '["Over", "Under"]', ...closed }); market(other, { question: 'Exact Score: Spain 3 - 0 Austria?', ...closed });
  await R.load([id, other], { deep: false }); return { id, other };
};

test('an unlisted question resolved on Polymarket but never relayed to Meridian says why it is stuck', async () => {
  const { id, other } = await spain();
  const now = Date.parse('2026-09-23T00:00:00Z');
  const op = [{ id: '0x75e3', s: 5, k: [[other, 1], [id, 1]] }];
  const s = R.state({ end: Date.parse('2026-07-02T21:59:00Z'), settled: false, pub: false, op }, id, now);
  assert.equal(s.code, 'resolved'); assert.equal(s.stuck, true); assert.equal(s.unlisted, true);
  // the chip carries no age (the main line dates the question, the sub-line the won prediction)
  assert.equal(s.chip[0], 'resolved · stuck');
  assert.match(s.sub, /^1 won prediction \(\$5(\.00)?\) waiting for settlement · the oldest has been fully won on Polymarket for 82 days/);
  assert.match(s.sub, /unlisted question/);
  const listed = R.state({ end: Date.parse('2026-07-02T21:59:00Z'), settled: false, pub: true, op }, id, now);
  assert.doesNotMatch(listed.sub, /unlisted/);
});

test('a won prediction its bettor sold to the makers before Meridian settled is nobody\'s payout: not stuck, not on the Ended tab', async () => {
  // the same Spain question: its one open prediction was in fact sold to a market maker on 2026-07-02 (x: 1)
  const { id, other } = await spain();
  const now = Date.parse('2026-09-23T00:00:00Z'), end = Date.parse('2026-07-02T21:59:00Z');
  const sold = { id: '0x75e3', s: 5, k: [[other, 1], [id, 1]], x: 1 };
  const q = { end, settled: false, pub: false, op: [sold] };
  assert.deepEqual(R.owed(q, now), { won: 0, stake: 0, stuck: 0, stuckStake: 0, oldestD: 0, cashed: 1, cashedWon: 1, cashedLost: 0, lost: 0 });
  const s = R.state(q, id, now);
  assert.equal(s.code, 'resolved'); assert.equal(s.stuck, false); assert.equal(s.paidOut, true);
  assert.equal(s.chip[0], 'resolved · cashed out');
  assert.match(s.sub, /^1 winning bet cashed out: sold to a market maker before Meridian settled, so nobody is waiting for the payout · unlisted on Meridian: its settlement bot does not relay these, so it may stay unsettled$/);
  assert.equal(R.questionDead(q), true, 'only the makers are waiting: left out of the Ended tab');
  // one still owed beside it: stuck, the owed one counted, the cash-out named apart
  const mixed = { end, settled: false, pub: false, op: [sold, { id: '0x9999', s: 20, k: [[id, 1]] }] };
  const m = R.state(mixed, id, now);
  assert.equal(m.stuck, true); assert.equal(m.paidOut, false);
  assert.match(m.sub, /^1 won prediction \(\$20(\.00)?\) waiting for settlement .* · 1 more cashed out to a market maker/);
  assert.equal(R.questionDead(mixed), false);
});

test('a bet cashed out before its picks lost, or bets that simply lost: nothing owed, never "settling" (FaZe vs Nemiga)', async () => {
  // 2026-10-11: a 2-leg combo ($130) on FaZe beating Nemiga, the match and Map 1. The match settled NO on Meridian; the
  // Map 1 question is unlisted, resolved on Polymarket and never relayed. Its bettor had sold every token to a market
  // maker (x: 1). The question read "resolved · settling" though nobody waits for anything.
  const match = '0xfazematch', map1 = '0xfazemap1', map2 = '0xfazemap2';
  market(match, { question: 'FaZe beats Nemiga? (Counter-Strike, Stake Ranked Episode 4 Playoffs)', closed: true, closedTime: '2026-10-11 18:00:00+00', umaEndDate: '2026-10-11T18:00:00Z', outcomePrices: '["0", "1"]' });
  market(map1, { question: 'FaZe beats Nemiga? (Counter-Strike, Map 1 Winner)', closed: true, closedTime: '2026-10-11 16:30:00+00', umaEndDate: '2026-10-11T16:30:00Z', outcomePrices: '["0", "1"]' });
  market(map2, { question: 'FaZe beats Nemiga? (Counter-Strike, Map 2 Winner)' });
  await R.load([match, map1, map2], { deep: false });
  const now = Date.parse('2026-10-12T18:00:00Z'), end = Date.parse('2026-10-11T16:30:00Z');
  const combo = { id: '0xbdac', s: 130, k: [[match, 1], [map1, 1]], x: 1 };
  const q = { end, settled: false, pub: false, op: [combo] };
  assert.deepEqual(R.owed(q, now), { won: 0, stake: 0, stuck: 0, stuckStake: 0, oldestD: 0, cashed: 1, cashedWon: 0, cashedLost: 1, lost: 0 });
  const s = R.state(q, map1, now);
  assert.equal(s.code, 'resolved'); assert.equal(s.stuck, false); assert.equal(s.paidOut, true);
  assert.equal(s.chip[0], 'resolved · cashed out');
  assert.match(s.sub, /^1 bet cashed out before its picks lost: sold to a market maker, so nobody is waiting for a payout · unlisted on Meridian: its settlement bot does not relay these/);
  assert.equal(R.questionDead(q), true, 'left out of the Ended tab as before');
  // the same bet never sold: it simply lost, so nothing is owed either (listed: no unlisted note)
  const plain = { end, settled: false, pub: true, op: [Object.assign({}, combo, { x: undefined })] };
  const p = R.state(plain, map1, now);
  assert.equal(p.noneOwed, true); assert.deepEqual(p.chip, ['resolved · nothing owed', '']);
  assert.match(p.sub, /^1 bet on it lost on Polymarket: nothing is owed, only Meridian's settlement is pending$/);
  // beside a lost one, a sold one that is still open on another leg: cashed out, the lost one named
  const both = { end, settled: false, pub: true, op: [Object.assign({}, combo, { x: undefined }), { id: '0x2', s: 10, k: [[map1, 0], [map2, 1]], x: 1 }] };
  const b = R.state(both, map1, now);
  assert.equal(b.chip[0], 'resolved · cashed out');
  assert.match(b.sub, /^1 bet cashed out \(1 still open on other legs\): sold to a market maker, so nobody is waiting for a payout · 1 other bet lost$/);
  // a combo that won this leg and is still open on another (not sold): money still rides on it, settling as before
  const riding = { end, settled: false, pub: true, op: [{ id: '0x1', s: 10, k: [[map1, 0], [map2, 1]] }] };
  assert.deepEqual(R.state(riding, map1, now).chip, ['resolved · settling', 'blue']);
});

test('a leg resolved 50/50 loses the prediction on Meridian (no refund outcome)', async () => {
  const tie = '0xtie', won = '0xwon';
  market(tie, { closed: true, closedTime: '2026-08-01 00:00:00+00', outcomePrices: '["0.5", "0.5"]' });
  market(won, { closed: true, closedTime: '2026-08-01 00:00:00+00', outcomePrices: '["1", "0"]' });
  await R.load([tie, won], { deep: false });
  assert.deepEqual(R.predictionState([[won, true], [tie, true]]), { code: 'lost', void: true });
  assert.equal(R.predictionState([[won, true]]).code, 'won');
  assert.equal(R.pickLost({ yes: true }, tie), true);
  assert.equal(R.pickLost({ yes: false }, tie), true);
  assert.equal(R.state({ settled: true, nd: true }, tie).chip[0], '50/50');
});

test('a finished game is marked from Polymarket\'s game feed, while its market still trades (Greece–Netherlands, Oct 1)', async () => {
  // Gamma's event said ended (VFT, 2-2) at 20:42 UTC; the market stayed open, accepting orders, until 22:52
  const greece = '0xgreece', live = '0xsteelers', plain = '0xplain';
  market(greece, { question: 'Will Greece win on 2026-10-01?', events: [{ slug: 'uefa-nl-gre-ned-2026-10-01', gameId: 1, ended: true, period: 'VFT' }], outcomePrices: '["0.0005", "0.9995"]' });
  market(live, { question: 'Steelers beats Browns?', events: [{ slug: 'nfl-pit-cle-2026-10-01', gameId: 2, ended: false, period: 'Q2' }] });
  market(plain, { question: 'Will Renan Santos win?', events: [{ slug: 'brazil-election' }] });
  await R.load([greece, live, plain], { deep: false });
  assert.equal(R.get(greece).m.ended, true);
  assert.equal(R.get(greece).m.closed, false, 'still trading on Polymarket');
  assert.equal(R.get(live).m.ended, false, 'a game in progress');
  assert.equal(R.get(plain).m.ended, false, 'not a game: no such field');
});

test('a sports market\'s own rules decide what a postponed or unfinished game does (2026-10-20: most wait for the make-up game, some soccer markets 14 days; most soccer markets settle an abandoned game on the official score)', () => {
  const open = { rules: 'If the game is postponed, this market will remain open until the game has been completed. If the game is canceled entirely, with no make-up game, this market will resolve 50–50. If the game is started but not completed, this market will resolve according to the official final score published on uefa.com.' };
  const deadline = { rules: 'If the match is postponed, it must be rescheduled to a start time on or before November 2, 2026 at 11:59 PM ET (14 calendar days after the originally scheduled start of October 19, 2026 at 8:00 AM ET). If, by that deadline, the match has not been played, this market will resolve 50-50.' };
  const split = { rules: 'If the match is abandoned or otherwise is completed without a winner, the market resolves 50-50.' };
  assert.deepEqual(R.postponeRule(open), { open: true });
  assert.deepEqual(R.postponeRule(deadline), { by: 'November 2, 2026 at 11:59 PM ET', days: 14 });
  assert.equal(R.postponeRule({ rules: 'This market resolves to the winner.' }), null);
  assert.equal(R.postponeRule(null), null);
  assert.deepEqual(R.unfinishedRule(open), { score: 'uefa.com' });
  assert.deepEqual(R.unfinishedRule(split), { split: true });
  assert.equal(R.unfinishedRule(deadline), null);
});

test('the explainer quotes the relay fee the snapshot read, and says a small fee without one', () => {
  R.relayFee = null;
  assert.match(R.explainer(), /for a small fee in POL/);
  R.relayFee = 0.111;
  assert.match(R.explainer(), /for a fee of about 0\.111 POL/);
  assert.match(R.explainer(), /4–6 days in all, per Polymarket's docs/);
  R.relayFee = null;
});

test('an address that never answers counts as failed: the oracle is read at the next one, a game whose prices never come is left unread, and the page goes on', async () => {
  const at = '2026-09-21T04:00:00Z', uma = '0x' + '12'.repeat(32); market('0xhangs', { negRisk: true, questionID: '0xq', negRiskRequestID: uma, resolvedBy: '0x' + '34'.repeat(20), endDate: at });
  market('0xgame', { sportsMarketType: 'moneyline', gameStartTime: '2026-09-21 04:00:00+00', endDate: '2026-09-28T04:00:00Z', clobTokenIds: '["tokHang", "tokHang2"]' });
  const get = globalThis.fetch, ms = R.TIMEOUT_MS, asked = []; R.TIMEOUT_MS = 30;
  globalThis.fetch = (url, o) => {
    if (/prices-history/.test(url)) return new Promise(() => {});
    if (!R.RPCS.includes(url)) return get(url, o); asked.push(url); return url === R.RPCS[0] ? new Promise(() => {}) : Promise.resolve({ ok: true, json: async () => [] });
  };
  let cap; try { await Promise.race([R.load(['0xhangs', '0xgame'], { now: Date.parse('2026-09-23T20:00:00Z') }), new Promise((_, no) => { cap = setTimeout(() => no(new Error('still waiting for an address that hangs')), 5000); })]); } finally { clearTimeout(cap); globalThis.fetch = get; R.TIMEOUT_MS = ms; }
  assert.deepEqual(asked, R.RPCS); assert.equal(R.get('0xhangs').loaded, true); assert.equal(R.get('0xhangs').o, null, 'the second address had no such question'); assert.equal(R.get('0xgame').hv, undefined, 'no prices, so nothing said about whether it was played');
});

// Protocol V2, which every new market of Polymarket's is since December 2026: Gamma's record has none of the uma fields, and what
// became of the request is in the Data API's (its records of 28 December 2026: FC Porto vs. CD Nacional, goals in the first half)
test('a market of Polymarket\'s Protocol V2: what is proposed and until when it can be challenged are in its Data API; where that says nothing, neither does the site', async () => {
  const U = MD.util, T = (s) => Date.parse('2026-12-28T' + s + 'Z'), now = T('21:36:40'), get = globalThis.fetch, RECORD = new Map(), asked = []; let down = false;
  const bet = (id, uma, row = {}, gamma = {}) => {
    market(id, Object.assign({ version: 'v2', resolutionStatus: 'active', resolvedBy: '0x' + '0a'.repeat(20), outcomes: '["Over", "Under"]', outcomePrices: '["0.001", "0.999"]', endDate: '2026-12-28T20:45:00Z' }, gamma));
    RECORD.set(id, Object.assign({ condition_id: id, status: 'active', extended_review: false, was_disputed: false }, uma ? { uma: Object.assign({ cycle: 1, requested_at: '2026-12-21T10:01:05Z', proposal_count: 0, dispute_count: 0 }, uma) } : {}, row)); return id;
  };
  const proposal = { proposer: '0x' + 'd9'.repeat(20), price: '0', proposed_at: '2026-12-28T21:34:04Z', expires_at: '2026-12-28T22:04:04Z' }, dispute = { disputer: '0x' + 'e8'.repeat(20), disputed_at: '2026-12-28T21:50:00Z' };
  globalThis.fetch = async (url, o) => {
    if (!String(url).startsWith('https://data-api.polymarket.com/v2/resolutions?condition=')) { assert.ok(!R.RPCS.includes(url), 'not asked of the older markets\' contracts'); return get(url, o); }
    const ids = String(url).split('=')[1].split(','); asked.push(ids); if (down) return { ok: false, status: 503, json: async () => ({}) }; return { ok: true, json: async () => ({ data: ids.map((id) => RECORD.get(id)).filter(Boolean) }) };
  };
  const say = (id, at = now) => { const s = R.state({ end: T('20:45:00'), settled: false }, id, at); return [s.code, s.chip[0], s.main, s.sub].join(' | '); };
  try {
    const open = bet('0xv2open', { state: 'proposed', proposal }), wait = bet('0xv2wait', { state: 'requested' }), again = bet('0xv2again', { state: 'requested', cycle: 2, dispute_count: 1 }), second = bet('0xv2second', { state: 'proposed', cycle: 2, proposal: Object.assign({}, proposal, { price: '1000000000000000000' }) });
    const vote = bet('0xv2vote', { state: 'disputed', cycle: 2, proposal, dispute }), done = bet('0xv2done', { state: 'settled', proposal, settled_price: '0' }), paid = bet('0xv2paid', null, { status: 'resolved', payouts: [1000000, 0], resolved_at: '2026-12-28T21:30:19Z' }), fair = bet('0xv2fair', { state: 'settled', settled_price: '420000000000000000' }, {}, { outcomePrices: '["0.42", "0.58"]' }), court = bet('0xv2court', { state: 'requested' }, { status: 'arbitration' });
    const candle = bet('0xv2candle', null, {}, { outcomes: '["Up", "Down"]' }), odd = bet('0xv2odd', { state: 'withdrawn' }), none = bet('0xv2none'); RECORD.delete(none); const soon = bet('0xv2soon', { state: 'proposed', proposal }, {}, { endDate: '2027-01-01T17:00:00Z', outcomes: '["Yes", "No"]' }), far = bet('0xv2far', { state: 'requested' }, {}, { endDate: '2027-01-01T17:00:00Z', outcomePrices: '["0.4", "0.6"]' });
    const next = bet('0xv3', { state: 'proposed', proposal }, {}, { version: 'v3', umaResolutionStatus: 'proposed' }), game = bet('0xv3game', null, {}, { version: 'v3', sportsMarketType: 'totals', gameStartTime: '2026-12-28 20:45:00+00', outcomePrices: '["0.4", "0.6"]' });
    await R.load([open, wait, again, second, vote, done, paid, fair, court, candle, odd, none, soon, far, next, game], { now }); assert.deepEqual(asked, [[open, wait, again, second, vote, done, paid, fair, court, candle, odd, none, soon]], 'one request; not for one that trades openly before its end, nor for a version this code does not know');
    assert.match(say(open), /^proposed \| proposed: Under \| Under proposed .*\| challenge window ends .* \(in 27m\)$/); assert.equal(R.state({ end: T('20:45:00') }, open, now).at, T('22:04:04')); assert.match(say(soon), /^proposed \| proposed: No \|/, 'before its listed end too');
    assert.match(say(open, T('22:10:00')), /^settling \| proposed: Under \| Under proposed · window closed .*\| no dispute · Polymarket finalizes next, then Meridian settles$/); RECORD.get(second).extended_review = true;
    assert.equal(say(wait), 'awaiting | awaiting proposal | Market ended ' + U.fmtAgo(T('20:45:00')) + ' | Polymarket prices Under at 99.9% · nobody has proposed it yet · a proposal opens a challenge window', 'how long its window will be, nothing says before');
    assert.equal(say(again), 'disputed | disputed | First proposal disputed | waiting for a new proposal · then another challenge window'); assert.match(say(second), /^proposed \| proposed: Over \|.* \(in 27m\) · 2nd proposal$/); assert.match(say(vote), /^vote \| UMA vote \| Proposal disputed twice → UMA vote \|/);
    assert.match(say(done), /^resolved \| resolved · settling \| Resolved Under \|/); assert.equal(R.state({ end: T('20:45:00') }, paid, now).at, T('21:30:19')); assert.match(say(fair), /Resolved a fair price \(\$0\.42\)/); assert.equal(say(court), 'paused | arbitration | In arbitration on Polymarket | no timeline');
    for (const id of [candle, odd, none, next]) { assert.match(say(id), /^awaiting \| awaiting result \| Market ended .* · Polymarket resolves it next, then Meridian settles$/, id); assert.doesNotMatch(say(id), /propos/); }
    assert.match(say(game), /^inplay \| in play \|.* \| being played · Polymarket resolves it once the final result is in$/);
    // read again after a minute; a review past the window's end is told
    const now0 = Date.now; Date.now = () => now0() + R.TTL_ORACLE + 1000; try { await R.load([second], { now }); } finally { Date.now = now0; } assert.equal(asked.length, 2); assert.match(say(second, T('22:30:00')), /^settling \| proposed: Over \|.*\| no dispute · the proposal is in an extended review, then Polymarket finalizes and Meridian settles$/);
    // twenty questions a request, and one that fails leaves the lines without a word about proposals
    const many = Array.from({ length: 45 }, (_, i) => bet('0xv2n' + i, { state: 'requested' })); asked.length = 0; await R.load(many, { now }); assert.deepEqual(asked.map((x) => x.length), [20, 20, 5]);
    down = true; const lost = bet('0xv2lost', { state: 'proposed', proposal }), play = bet('0xv2play', { state: 'proposed', proposal }, {}, { sportsMarketType: 'totals', gameStartTime: '2026-12-28 20:45:00+00' }); await R.load([lost, play], { now }); assert.match(say(lost), /^awaiting \| awaiting result \|/); assert.doesNotMatch(say(lost) + say(play), /propos/);
    // resolved, and its prices do not show it yet: by what a share pays (millionths of a dollar)
    down = false; const pays = (id, a, b) => bet(id, null, { status: 'resolved', payouts: [a, b], resolved_at: '2026-12-28T21:30:19Z' }, { outcomePrices: '["0.6", "0.4"]' }), won = pays('0xv2over1', 1000000, 0), lostIt = pays('0xv2under1', 0, 1000000), both = pays('0xv2both', 500000, 500000), part = pays('0xv2part', 420000, 580000);
    await R.load([won, lostIt, both, part], { now }); assert.deepEqual([won, lostIt, both, part].map((id) => /Resolved (.*?) \S+ ago/.exec(say(id))[1]), ['Over', 'Under', '50/50', 'a fair price ($0.42)']);
    // settled on Meridian: a resolved V2 market's time is when it closed
    const over = bet('0xv2over', null, {}, { closed: true, acceptingOrders: false, closedTime: '2026-12-23 23:45:31.776594+00', outcomePrices: '["0", "1"]' }); await R.load([over], { now }); assert.equal(R.state({ settled: true, yes: false }, over, now).sub, 'Polymarket resolved ' + U.fmtDateTime(Date.parse('2026-12-23T23:45:31.776Z')));
  } finally { globalThis.fetch = get; }
});

// (last in this file: the pause a refusal asks for is kept to by whatever comes after it)
test('questions whose request failed: named, with the pause before asking again; the others are read all the same', async () => {
  const id = (i) => '0xgap' + i, ids = Array.from({ length: 100 }, (_, i) => id(i)); ids.forEach((x) => market(x)); const get = globalThis.fetch, now0 = Date.now; let asked = 0, down = null, late = 0;
  const refusal = (status, after) => ({ ok: false, status, headers: { get: (k) => (/retry-after/i.test(k) && after ? String(after) : null) }, json: async () => ({}) });
  Date.now = () => now0() + late; globalThis.fetch = async (url) => { asked++; const no = down(String(url)); if (no instanceof Error) throw no; return no || get(url); };
  try {
    down = (u) => (u.includes(id(50) + '&') ? refusal(502) : null); let x = await R.load(ids, { deep: false }); assert.deepEqual(x, { failed: ids.slice(40, 80), wait: R.RETRY_MS }); assert.equal(asked, 3); assert.equal(R.get(id(99)).loaded, true); assert.equal(R.get(id(50)).loaded, false, 'not read, which is not "Polymarket has no such market"');
    // only the missing ones are asked again, and a refusal for asking too often is kept to by everyone
    asked = 0; down = () => refusal(429, 40); x = await R.load(ids, { deep: false }); assert.equal(asked, 1); assert.deepEqual(x, { failed: ids.slice(40, 80), wait: 40000 }); down = () => null;
    late = 30000; asked = 0; x = await R.load(ids, { deep: false }); assert.equal(asked, 0); assert.ok(x.wait > 9000 && x.wait <= 10000); assert.equal(x.failed.length, 40);
    late = 41000; x = await R.load(ids, { deep: false }); assert.equal(asked, 1); assert.deepEqual(x, { failed: [], wait: 0 }); assert.equal(R.get(id(50)).loaded, true);
    // no connection: the round ends; an answer that is too old stays the answer (it is asked again next time)
    late += R.TTL_MARKET + 1000; asked = 0; down = () => new TypeError('Failed to fetch'); x = await R.load(ids.concat('0xgapnew'), { deep: false }); assert.equal(asked, 1); assert.deepEqual(x, { failed: ['0xgapnew'], wait: R.RETRY_MS });
    down = () => refusal(429, 86400); assert.equal((await R.load(ids, { deep: false })).wait, 300000, 'five minutes at most');
  } finally { globalThis.fetch = get; late = 0; Date.now = now0; }
});
