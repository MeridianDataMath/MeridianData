// Link-preview cards: the SVG artwork and the share pages behind /a/<address>, /p/<address> and /s/<prediction id>
// (scripts/cards.mjs).
// The PNG rendering itself (resvg) is left to the deploy workflow; these check what goes into it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { load, root } from './_load.mjs';
import { makeCards, esc, siteCardVersion, shareTarget } from '../scripts/cards.mjs';

const MD = load(['js/util.js', 'js/api.js', 'js/predict/api.js', 'js/predict/analytics.js']);
const K = makeCards({ U: MD.util, P: MD.predict, site: 'https://example.test' });
const A1 = '0x7c7565ad321ad3df118738fb16ea3bfd416334de', ME = '0x00000000000000000000000000000000000000b1', MAKER = '0x00000000000000000000000000000000000000a1';
const clean = (svg) => { assert.doesNotMatch(svg, /undefined|NaN|Infinity|\[object/); assert.match(svg, /^<svg [^>]*width="1200" height="630"/); };

test('text is escaped for XML and HTML', () => {
  assert.equal(esc('a & b < c > "d" \'e\''), 'a &amp; b &lt; c &gt; &quot;d&quot; &#39;e&#39;');
});

test('an account card: headline in the account\'s colour, its curve, no stray values', () => {
  const row = { account: A1, sid: 's1', createdAt: Date.UTC(2026, 8, 18), equity: 8038.39, volumeAll: 122036.09, winRate: 100, style: 'Swing', openCount: 1, positionsCount: 2, closedCount: 1, liquidated: 0,
    stats: { all: { pnl: 2044.19, roi: 34.1, ddPct: 19.38 } }, curve: [[1789689600, 0], [1789776000, 38.4], [1789862400, 1600], [1790121600, 2044.19]] };
  const svg = K.accountSvg(row); clean(svg);
  assert.match(svg, />\+\$2,044\.19</); assert.match(svg, /#34d487/, 'green for a gain');
  assert.match(svg, /0x7c75…34de/); assert.match(svg, /Swing trader · since Sep 18, 2026/); assert.match(svg, />Equity curve · All time</);
  assert.match(svg, /<path d="M[^"]+" fill="none" stroke="url\(#ink\)"/, 'the PnL line');
  // green above zero, red below: a curve that has been under water shows it, whatever it ended at
  const ink = (s) => Array.from(/<linearGradient id="ink"[^>]*>(.*?)<\/linearGradient>/.exec(s)[1].matchAll(/offset="([\d.]+)" stop-color="(#\w+)"/g), (m) => [+m[1], m[2]]);
  assert.deepEqual([...new Set(ink(svg).map((x) => x[1]))], ['#34d487'], 'never below zero: one colour');
  const dip = ink(K.accountSvg(Object.assign({}, row, { curve: [[1789689600, 0], [1789776000, -900], [1789862400, 1600], [1790121600, 2044.19]] })));
  assert.deepEqual(dip.map((x) => x[1]), ['#34d487', '#34d487', '#ef454a', '#ef454a']); assert.equal(dip[1][0], dip[2][0]); assert.ok(dip[1][0] > 0.5 && dip[1][0] < 1, 'the change is at the zero line');
  const loss = K.accountSvg(Object.assign({}, row, { stats: { all: { pnl: -2300.87, roi: -0.2, ddPct: 0.17 } }, curve: null }));
  clean(loss); assert.match(loss, />-\$2,300\.87</); assert.match(loss, /#ef454a/); assert.match(loss, /Not enough history for a curve yet/, 'no curve: said so');
  // a row of the published leaderboard, which goes out without the curves: the account may well have a history
  const { curve, ...published } = row, flat = K.accountSvg(published); clean(flat); assert.match(flat, />The curve is on the account&#39;s page</); assert.doesNotMatch(flat, /Not enough history|Equity curve/); assert.match(K.accountSvg({ ...published, inactive: true }), /Not enough history for a curve yet/);
  const t = K.accountText(row); assert.match(t.title, /^0x7c75…34de on Meridian: \+\$2,044\.19 all-time PnL$/);
  // drawdown reads as on the leaderboard and the account page (U.fmtDd): two decimals, '<0.01%' for a sliver, '—' for none
  assert.match(svg, />19\.38%</); assert.match(t.description, / · 19\.38% max drawdown · /);
  const tiny = Object.assign({}, row, { stats: { all: { pnl: 0.5, roi: 0.5, ddPct: 0.00469 } } });
  assert.match(K.accountSvg(tiny), />&lt;0\.01%</); assert.match(K.accountText(tiny).description, / · <0\.01% max drawdown · /);
  // its list of positions is cut at 5,000: the exchange's own count is the whole one, without it (or in a file from before) there are more
  for (const [r, said] of [[{ basis: 'net', positionsCount: 9034, posTrunc: true }, '9,034'], [{ basis: 'own', positionsCount: 5000, posTrunc: true }, '5,000+'], [{ positionsCount: 5000, posTrunc: true }, '5,000+'], [{ basis: 'net', positionsCount: 12 }, '12']])
    for (const hide of [false, true]) assert.ok(K.flexSvg(Object.assign(K.accountInput(Object.assign({}, row, r)), { hide })).includes('>' + said + '<'), said);
  const none = Object.assign({}, row, { stats: { all: { pnl: 10, roi: 1, ddPct: 0 } } });
  assert.doesNotMatch(K.accountText(none).description, /max drawdown/);
});

test('with dollar amounts hidden the card leads with the return and shows no dollar figure', () => {
  const row = { account: A1, createdAt: Date.UTC(2026, 8, 18), equity: 8038.39, volumeAll: 122036.09, winRate: 100, style: 'Swing', positionsCount: 2,
    stats: { all: { pnl: 2044.19, roi: 34.1, ddPct: 19.38 } }, curve: [[1789689600, 0], [1789862400, 1600], [1790121600, 2044.19]] };
  const svg = K.flexSvg(Object.assign(K.accountInput(row), { hideAmounts: true })); clean(svg);
  assert.match(svg, />\+34%</, 'the return is the headline'); assert.match(svg, />RETURN · ALL TIME</);
  assert.doesNotMatch(svg, /\$/, 'no dollar amount anywhere');
  assert.match(svg, />Sep 18 – Sep 23, 2026</, 'the period instead of the ROI pill');
  const loss = K.flexSvg(Object.assign({}, K.accountInput(Object.assign({}, row, { stats: { all: { pnl: -50, roi: -5.2 } } })), { hideAmounts: true }));
  assert.match(loss, />-5\.2%</); assert.match(loss, /#ef454a/);
});

test('the exchange\'s own account is called that, not a trader of its style', () => {
  const row = { account: '0x15982b91cfbcb0ef69d8d4c4c98c0003881917f7', sid: '01a047c4-2be2-774c-ae58-1e45d2f2a99d', exchange: true, createdAt: Date.UTC(2026, 7, 28, 9, 47), equity: 10224.6, volumeAll: 6022.37,
    winRate: 100, style: 'Scalper', positionsCount: 1, stats: { all: { pnl: 145.99, roi: 1.21, ddPct: 0 } }, curve: null };
  assert.equal(K.accountInput(row).footRight, 'Exchange account · since Aug 28, 2026');
  const svg = K.accountSvg(row); clean(svg);
  assert.match(svg, /Exchange account · since Aug 28, 2026/); assert.doesNotMatch(svg, /Scalper trader/);
  assert.doesNotMatch(K.accountText(row).description, /trader/);
  // the same row without the flag keeps the style
  assert.match(K.accountInput(Object.assign({}, row, { exchange: undefined })).footRight, /^Scalper trader · since /);
});

test('big figures switch to compact and shrink to fit', () => {
  assert.equal(K.money(123456.78, true), '+$123.5K');
  assert.equal(K.money(-99999.5, true), '-$99,999.50');
  const svg = K.accountSvg({ account: A1, equity: 1e6, volumeAll: 3.5e6, stats: { all: { pnl: 1234567.89, roi: 12 } } }); clean(svg);
  assert.match(svg, />\+\$1\.23M</);
});

const wei = (x) => (BigInt(Math.round(x * 1e6)) * 1000000000000n).toString();
const pred = (id, stake, cp, verdict, t) => MD.predict.slim(MD.predict.norm({ predictionId: id, predictor: ME, counterparty: MAKER, predictorCollateral: wei(stake), counterpartyCollateral: wei(cp), settled: false, result: null,
  createdAt: new Date(t).toISOString(), settledAt: null, pickConfig: { pickConfigId: 'pc-' + id, resolved: !!verdict, result: verdict, picks: [{ conditionId: 'c' + id, predictedOutcome: 'YES', condition: { question: 'Q', endTime: Math.floor((t + 3600000) / 1000) } }] } }));

test('a wallet\'s curve adds its decided results in time and ends at its PnL; a truncated file\'s is the snapshot\'s', () => {
  const T = Date.UTC(2026, 7, 1), D = 86400000;
  const file = { address: ME, truncated: false, trades: [], predictions: [pred('w', 10, 30, 'PREDICTOR_WINS', T), pred('l', 5, 8, 'COUNTERPARTY_WINS', T + D), pred('o', 3, 4, null, T + 2 * D)] };
  const c = K.walletCurve(file, ME);
  assert.equal(c[c.length - 1][1], 30 - 5); assert.equal(c[0][1], 0); assert.ok(c.every((p, i) => !i || p[0] >= c[i - 1][0]), 'in time order');
  const maker = K.walletCurve(file, MAKER); assert.equal(maker[maker.length - 1][1], -(30 - 5), 'the maker\'s side is the mirror');
  // a truncated file holds only its newest predictions: never a curve from them, the snapshot's from every prediction when it has one
  assert.equal(K.walletCurve(Object.assign({}, file, { truncated: true }), ME), null);
  const full = [[1785000000, 0], [1785500000, -3360], [1786000000, 13368.5]];
  assert.deepEqual(K.walletCurve(Object.assign({}, file, { truncated: true, curve: full }), ME), full);
  const svg = K.walletSvg({ address: ME, n: 3, won: 1, lost: 1, pnl: 25, roi: 166.7, wagered: 18, winRate: 50, avgOdds: 0.3, first: T, topCat: 'Sports' }, file, false); clean(svg);
  assert.match(svg, /BETTOR · MERIDIAN PREDICT/); assert.match(svg, />1W \/ 1L</); assert.match(svg, /Top category Sports/, 'a plurality, not "mostly"');
  const row = { address: MAKER, n: 5565, won: 4049, lost: 1426, pnl: 13368.5, roi: 1, wagered: 1550834, winRate: 74, first: T };
  const noCurve = K.walletSvg(row, Object.assign({}, file, { truncated: true }), true); clean(noCurve);
  assert.match(noCurve, /Curve not drawn: over 600 predictions/, 'the reason, not "not enough history"'); assert.doesNotMatch(noCurve, /Not enough history/);
  assert.doesNotMatch(K.walletSvg(row, Object.assign({}, file, { truncated: true, curve: full }), true), /Curve not drawn/);
});

test('a one-off counterparty (under P.MAKER_MIN predictions) is not called a market maker (0x3106…: one $1 test)', () => {
  const T = Date.UTC(2026, 8, 29);
  const one = { address: MAKER, n: 1, won: 0, lost: 1, pnl: -1, roi: -100, wagered: 1, winRate: 0, first: T };
  const svg = K.walletSvg(one, null, true); clean(svg);
  assert.match(svg, /COUNTERPARTY · MERIDIAN PREDICT/); assert.match(svg, /COUNTERPARTY PNL · ALL TIME/); assert.match(svg, /One-off counterparty since Sep 29, 2026/);
  assert.doesNotMatch(svg, /MARKET MAKER|Market maker/);
  const t = K.walletText(one, true);
  assert.match(t.description, /^1 prediction taken · /); assert.match(t.title, / counterparty PnL$/);
  const mm = Object.assign({}, one, { n: 16 });
  assert.match(K.walletSvg(mm, null, true), /MARKET MAKER · MERIDIAN PREDICT/); assert.match(K.walletSvg(mm, null, true), /Market maker since/);
  assert.match(K.walletText(mm, true).title, / maker PnL$/); assert.match(K.walletText(mm, true).description, /^16 predictions taken/);
  assert.match(K.walletText({ address: ME, n: 1, won: 1, lost: 0, pnl: 25, wagered: 25, topCat: 'Sports' }, false).description, /^1 prediction · .* · top category Sports\./);
});

test('a wallet card\'s record and win rate are Meridian\'s app\'s, the rate to two decimals (0xdd9b…: 1,158 / 1,954, 37.21 %)', () => {
  const T = Date.UTC(2026, 8, 1);
  // a snapshot row carries both counts: won / lost at the verdict (the site's), appWon / appLost as the app counts them
  const row = { address: MAKER, n: 4095, won: 1781, lost: 2233, winRate: 44.37, appWon: 1158, appLost: 1954, appWinRate: (1158 / 3112) * 100, appV: MD.predict.APP_V, pnl: 1000, roi: 1, wagered: 1e6, first: T };
  const svg = K.walletSvg(row, null, true); clean(svg);
  assert.match(svg, />1,158W \/ 1,954L</); assert.match(svg, />37\.21%</); assert.doesNotMatch(svg, /1,781W/);
  assert.match(K.walletText(row, true).description, / · 1,158W \/ 1,954L · /);
  // a row from a snapshot built before the app's counts: its own
  const old = K.walletSvg({ address: ME, n: 16, won: 5, lost: 11, winRate: 31.25, pnl: -6.2, wagered: 50, first: T }, null, false); clean(old);
  assert.match(old, />5W \/ 11L</); assert.match(old, />31\.25%</);
  // and one whose app's counts follow the exchange's former rule (claimed predictions only: no appV)
  assert.match(K.walletSvg(Object.assign({}, row, { appV: undefined }), null, true), />1,781W \/ 2,233L</);
});

test('a long curve is thinned to 90 points and keeps its real high and low; one point per second', () => {
  const T = Date.UTC(2026, 7, 1), H1 = 3600000;
  // 200 results an hour apart swinging between $0 and $1, with a $51 high at the 60th and a −$40 low at the 150th
  // (both fell between the evenly spaced samples, so the card's peak read $1), ending at $7
  const v = Array.from({ length: 201 }, (_, j) => (j === 60 ? 51 : j === 150 ? -40 : j === 200 ? 7 : j % 2));
  const preds = v.slice(1).map((y, i) => { const d = y - v[i]; return d > 0 ? pred('p' + i, 1, d, 'PREDICTOR_WINS', T + i * H1) : pred('p' + i, -d, 1, 'COUNTERPARTY_WINS', T + i * H1); });
  const c = K.walletCurve({ address: ME, truncated: false, trades: [], predictions: preds }, ME);
  assert.ok(c.length <= 90, String(c.length));
  assert.equal(Math.max(...c.map((p) => p[1])), 51); assert.equal(Math.min(...c.map((p) => p[1])), -40);
  assert.equal(c[c.length - 1][1], 7, 'ends at the total'); assert.equal(c[0][1], 0);
  assert.ok(c.every((p, i) => !i || p[0] > c[i - 1][0]), 'in time order, one point per moment');
  assert.match(K.walletSvg({ address: ME, n: 200, won: 100, lost: 100, pnl: 7, roi: 1, wagered: 200, winRate: 50, avgOdds: 0.5, first: T }, { truncated: false, trades: [], predictions: preds }, false), />peak \+\$51\.00</);
  // two results settled in the same second have no order between them: one point, after both
  const same = K.walletCurve({ address: ME, truncated: false, trades: [], predictions: [pred('s1', 10, 30, 'PREDICTOR_WINS', T), pred('s2', 5, 8, 'COUNTERPARTY_WINS', T)] }, ME);
  assert.deepEqual(same.map((p) => p[1]), [0, 25]);
});

test('the share page carries the card for unfurlers and sends people on to the page', () => {
  const html = K.sharePage({ kind: 'a', address: A1, title: 'Tom & "Jerry"', description: 'a < b', image: 'cards/a/' + A1 + '.png?v=abc', target: '/#/account?address=' + A1 + '&sub=s1' });
  assert.match(html, /<meta property="og:image" content="https:\/\/example\.test\/cards\/a\/0x7c75[0-9a-f]+\.png\?v=abc">/);
  assert.match(html, /<meta name="twitter:card" content="summary_large_image">/);
  assert.match(html, /<meta property="og:url" content="https:\/\/example\.test\/a\/0x7c7565ad321ad3df118738fb16ea3bfd416334de">/);
  assert.match(html, /content="Tom &amp; &quot;Jerry&quot;"/, 'attributes escaped');
  assert.match(html, /<a id="go" href="\/#\/account\?address=0x7c75[0-9a-f]+&amp;sub=s1">/, 'the target, for js/share.js');
  assert.match(html, /<script src="\/js\/share\.js" defer><\/script>/);
  assert.doesNotMatch(html, /http-equiv="refresh"/, 'no meta refresh: Facebook\'s crawler would follow it to the home page\'s card');
  assert.doesNotMatch(html, /<script>|<script [^>]*>[^<]|<style|\sstyle=|\son[a-z]+=/i, 'no inline code: the site\'s CSP would block it');
  assert.throws(() => K.sharePage({ kind: 'a', address: 'x"><script>', title: 't', description: 'd', image: 'i', target: '/' }));
});

test('a share page sends people to the real address of the page; made for the site run locally, behind the #', () => {
  for (const [kind, id, sub, to] of [['a', A1, 's 1', '/account?address=' + A1 + '&sub=s%201'], ['a', A1, undefined, '/account?address=' + A1], ['p', A1, undefined, '/predict/bettor?address=' + A1], ['s', '0x' + 'c'.repeat(64), undefined, '/predict/p/0x' + 'c'.repeat(64)]]) {
    assert.equal(shareTarget(kind, id, { sub }), to); assert.equal(shareTarget(kind, id, { sub, local: true }), '/#' + to);
  }
  const src = fs.readFileSync(path.join(root, 'scripts/build-cards.mjs'), 'utf8'); assert.equal((src.match(/target: shareTarget\(/g) || []).length, 3); assert.equal((src.match(/target: /g) || []).length, 3, 'each of the three kinds of share page');
});

test('the CSP in _headers allows index.html\'s inline scripts by their hashes, and nothing else inline', () => {
  const lines = fs.readFileSync(path.join(root, '_headers'), 'utf8').split(/\r?\n/);
  const block = lines.slice(lines.indexOf('/*') + 1); const end = block.findIndex((l) => /^\S/.test(l) && !l.startsWith('#'));
  const csp = block.slice(0, end < 0 ? undefined : end).map((l) => /^\s+Content-Security-Policy:\s*(.+)$/.exec(l)).filter(Boolean).map((m) => m[1]);
  assert.equal(csp.length, 1, 'one policy for /*');
  const dir = Object.fromEntries(csp[0].split(';').map((d) => d.trim().split(/\s+/)).map(([k, ...v]) => [k, v]));
  const index = fs.readFileSync(path.join(root, 'index.html'), 'utf8').replace(/\r\n/g, '\n');   // (a browser reads every line end as \n, also in a Windows checkout)
  const inline = [...index.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => `'sha256-${crypto.createHash('sha256').update(m[1], 'utf8').digest('base64')}'`);
  assert.equal(inline.length, 3, 'the page\'s address, the reload when a file of the page did not come, and the early request for the opened page\'s own scripts');
  assert.deepEqual(dir['script-src'], ["'self'", ...inline], 'script-src carries the hashes of the inline scripts as they are now');
  assert.deepEqual(dir['style-src'], ["'self'"]);
  assert.doesNotMatch(csp[0], /unsafe-inline|unsafe-eval/);
  assert.doesNotMatch(index, /\sstyle=|\son[a-z]+=/i, 'no inline style or handler in index.html');
  assert.deepEqual(dir['object-src'], ["'none'"]); assert.deepEqual(dir['base-uri'], ["'self'"]);   // (the published pages' <base href="/">, scripts/build-pages.mjs)
  // No bare 'https:' (Start-MeridianData.ps1 reads this same /* block from _headers when it starts, so the local copy sends it
  // too): every host a script of the page asks is named. Each host the scripts write is taken, whatever holds it, and it is
  // either allowed or one of these, which only links lead to. (Looked for by the names of the constants, one that was called
  // PRICES was missed: the browser refused every request to it, and a game that was called off read "no result yet".)
  assert.ok(!dir['connect-src'].includes('https:'), 'no bare https: in connect-src');
  const LINKS = ['app.meridian.xyz', 'docs.meridian.xyz', 'meridian.thedatahub.xyz', 'x.com', 'github.com', 'polymarket.com', 'docs.polymarket.com', 'kalshi.com', 'arxiv.org', 'www.gamblingcommission.gov.uk', 'www.ifo.de', 'www.library.unlv.edu', 'www.nber.org',
    'etherscan.io', 'arbiscan.io', 'basescan.org', 'bscscan.com', 'optimistic.etherscan.io', 'polygonscan.com', 'robinhoodchain.blockscout.com'].map((x) => 'https://' + x);
  const walk = (d) => fs.readdirSync(path.join(root, d), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(d + '/' + e.name) : e.name.endsWith('.js') ? [d + '/' + e.name] : []));
  const all = walk('js').filter((f) => !f.startsWith('js/dev/')).map((f) => fs.readFileSync(path.join(root, f), 'utf8')).join('\n'), hosts = (re) => [...new Set([...all.matchAll(re)].map((m) => m[1]))].sort();
  const written = hosts(/((?:https|wss):\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)+)/g), allowed = dir['connect-src'].filter((x) => /^(?:https|wss):\/\//.test(x));
  assert.deepEqual(written.filter((x) => !allowed.includes(x)), LINKS.sort(), 'a host the scripts write: one they ask belongs in connect-src of _headers, one that is only linked to in the list above'); assert.deepEqual(allowed.filter((x) => !written.includes(x)), [], 'allowed, and nothing asks it');
  // and a link stays a link: neither written into a request nor held by a constant that is given to one
  const held = [...all.matchAll(/\b([A-Z][A-Z_]+)\s*=\s*\[?\s*['"`](https:\/\/[a-z0-9.-]+)/g)].filter((m) => LINKS.includes(m[2])).map((m) => m[1]); assert.ok(held.includes('APP_URL') && held.includes('POLYGONSCAN'), held.join(' '));
  for (const m of all.matchAll(/(?:\bfetch|\bA\.get|new WebSocket)\(([^,)]*)/g)) { const to = /https:\/\/[a-z0-9.-]+/.exec(m[1]); assert.ok(!to || !LINKS.includes(to[0]), m[0]); assert.ok(!held.some((x) => new RegExp('\\b' + x + '\\b').test(m[1])), m[0]); }
  assert.match(fs.readFileSync(path.join(root, 'Start-MeridianData.ps1'), 'utf8'), /\$headersFile = Join-Path \$root '_headers'/);
});

test('_redirects: the X bot\'s short links forward to the Meridian app with the site\'s code, and the deploy ships the file', () => {
  const ref = /A\.REF = '([A-Za-z0-9]+)'/.exec(fs.readFileSync(path.join(root, 'js/api.js'), 'utf8'))[1];
  const rules = fs.readFileSync(path.join(root, '_redirects'), 'utf8').split(/\r?\n/).filter((l) => l.trim() && !l.startsWith('#')).map((l) => l.trim().split(/\s+/));
  assert.deepEqual(rules, [
    ['/go/predict', `https://app.meridian.xyz/predict?ref=${ref}`, '302'],
    ['/go/p/:id', `https://app.meridian.xyz/predict/p/:id?ref=${ref}`, '302'],
    ['/go/c/:slug', `https://app.meridian.xyz/predict/competitions/:slug?ref=${ref}`, '302'],
    ['/go/t/:market', `https://app.meridian.xyz/:market?ref=${ref}`, '302'],
  ]);
  assert.match(fs.readFileSync(path.join(root, '.github/workflows/pages.yml'), 'utf8'), /cp -r [^\n]*\s_redirects\s[^\n]*dist\//, 'the deploy copies _redirects into dist/');
});

test('the home page\'s link preview points at the site card by its version, so an unfurler fetches new figures', () => {
  const index = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const v1 = siteCardVersion(index, 'abc123');
  assert.match(v1, /<meta property="og:image" content="https:\/\/meridian\.thedatahub\.xyz\/cards\/site\.png\?v=abc123">/);
  assert.match(v1, /<meta name="twitter:image" content="https:\/\/meridian\.thedatahub\.xyz\/cards\/site\.png\?v=abc123">/);
  const v2 = siteCardVersion(v1, 'def456');
  assert.equal((v2.match(/site\.png\?v=def456"/g) || []).length, 2, 'a later build replaces the version');
  assert.doesNotMatch(v2, /abc123/);
  const scripts = (h) => [...h.matchAll(/<script>[\s\S]*?<\/script>/g)].map((m) => m[0]);
  assert.deepEqual(scripts(v2), scripts(index), 'the inline script (pinned by its hash in the CSP) is untouched');
  assert.equal(v2.replace(/\?v=def456/g, ''), index, 'nothing else changes');
});

// a prediction as the slip files carry it (P.slim), legs [question, YES?] each
const ID = '0x' + 'ab'.repeat(32);
const slip = (stake, cp, verdict, t, legs) => MD.predict.full(MD.predict.slim(MD.predict.norm({ predictionId: ID, predictor: ME, counterparty: MAKER, predictorCollateral: wei(stake), counterpartyCollateral: wei(cp), settled: false, result: null,
  createdAt: new Date(t).toISOString(), settledAt: null, pickConfig: { pickConfigId: 'pc', resolved: !!verdict, result: verdict,
    picks: legs.map(([q, yes], i) => ({ conditionId: 'c' + i, predictedOutcome: yes ? 'YES' : 'NO', condition: { question: q, endTime: Math.floor((t + 86400000) / 1000) } })) } })));

test('a slip card leads with the result: net PnL once won, the stake once lost, the payout while open', () => {
  const T = Date.UTC(2026, 8, 27);
  const won = slip(25, 943.5, 'PREDICTOR_WINS', T, [['Will France win on 2026-09-28?', true], ['Uruguay covers -1.5 spread vs Korea Republic?', true], ['Will Armenia vs Montenegro total be over 3.5?', true]]);
  let svg = K.slipSvg(won); clean(svg);
  assert.match(svg, />\+\$944</, 'whole dollars from $100 up'); assert.match(svg, />Won · 3-leg combo</); assert.match(svg, /#34d487/);
  assert.match(svg, />\$969 paid on a \$25\.00 stake</); assert.match(svg, />38\.74×</); assert.match(svg, />SETTLED</);
  assert.match(svg, />Uruguay covers -1\.5 spread vs Korea</, 'a long question wraps'); assert.match(svg, />Republic\?</);
  assert.match(K.slipText(won).title, /^Won \+\$944 on a \$25\.00 3-leg combo \(38\.74×\) · Meridian Predict$/);

  const lost = slip(25, 1249, 'COUNTERPARTY_WINS', T, [['A?', true], ['B?', false], ['C?', true]]);
  svg = K.slipSvg(lost); clean(svg);
  assert.match(svg, />-\$25\.00</); assert.match(svg, /#ef454a/); assert.match(svg, /would have paid \$1,274/);

  const open = slip(5, 2.78, null, Date.now(), [['Will the price of Bitcoin be between $82,000 and $84,000 on September 30?', true]]);
  svg = K.slipSvg(open); clean(svg);
  assert.match(svg, />PAYS</); assert.match(svg, />\$7\.78</); assert.match(svg, />Live · Single</); assert.match(svg, /on a \$5\.00 stake, if it wins/);
  // Meridian's end time is a listed end, not a betting cutoff: Meridian has taken bets after it
  assert.match(svg, />LISTED END</); assert.doesNotMatch(svg, /BETS CLOS/); assert.match(svg, />Copy this slip on MeridianDataHub</); assert.doesNotMatch(svg, /one click/);
  assert.match(K.slipText(open).description, /^YES Will the price of Bitcoin.*Copy it on MeridianDataHub\.$/);
  assert.match(K.slipText(open).description, /September 30\? Placed /, 'no "?." after a question'); assert.doesNotMatch(K.slipText(open).description, /\?\./);
  // "pays" the payout: the dialog's "To win" is the profit, so the preview does not say "to win" for the payout
  assert.equal(K.slipText(open).title, '$5.00 single at 1.56×: pays $7.78 if it wins · Meridian Predict');

  const shut = slip(5, 2.78, null, Date.now() - 2 * 86400000, [['A?', true], ['B?', true]]);   // a leg past its listed end, not decided yet
  svg = K.slipSvg(shut); clean(svg);
  assert.match(svg, />LISTED END</); assert.doesNotMatch(svg, /BETS CLOS/); assert.match(svg, />Awaiting result · 2-leg combo</); assert.doesNotMatch(svg, />Live · /);
  assert.doesNotMatch(svg, /Copy this slip/); assert.doesNotMatch(K.slipText(shut).description, /Copy it/);

  // a leg has settled against the bettor on Meridian, the slip itself has not (0xbdac…da6b, 28 Dec): it pays nothing any more
  const legs = [['A?', true], ['B?', true]], gone = slip(130, 540, null, Date.now(), legs), done = slip(130, 540, null, Date.now(), legs);
  Object.assign(gone.picks[1], { settled: true, resolvedToYes: false }); for (const k of done.picks) Object.assign(k, { settled: true, resolvedToYes: true });
  svg = K.slipSvg(gone); clean(svg); assert.match(svg, />LOST</); assert.match(svg, />-\$130</); assert.match(svg, />Lost · awaiting settlement</); assert.match(svg.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '), /a leg went against the bettor · would have paid \$670/); assert.doesNotMatch(svg, />PAYS<|Copy this slip/);
  assert.equal(K.slipText(gone).title, '$130 2-leg combo at 5.15×: lost, awaiting settlement · Meridian Predict'); assert.doesNotMatch(K.slipText(gone).description, /Copy it/);
  svg = K.slipSvg(done); clean(svg); assert.match(svg, />PAYS</); assert.match(svg, />Won · awaiting settlement</); assert.doesNotMatch(svg, /Copy this slip|if every leg wins/);
  assert.equal(K.slipText(done).title, '$130 2-leg combo at 5.15×: every leg won, pays $670 once it is settled · Meridian Predict');
  // one leg of two has settled the bettor's way: nothing is decided, and its page offers no copy any more
  const half = slip(130, 540, null, Date.now(), legs); Object.assign(half.picks[0], { settled: true, resolvedToYes: true });
  svg = K.slipSvg(half); clean(svg); assert.match(svg, />PAYS</); assert.match(svg, />Awaiting result · 2-leg combo</); assert.doesNotMatch(svg, /Copy this slip/); assert.doesNotMatch(K.slipText(half).description, /Copy it/);

  const many = slip(4, 4.72, 'PREDICTOR_WINS', T,Array.from({ length: 9 }, (_, i) => ['Question number ' + i + '?', i % 2 === 0]));
  svg = K.slipSvg(many); clean(svg);
  assert.match(svg, />\+ 5 more legs</, 'four legs shown, the rest counted'); assert.equal((svg.match(/>Question number \d\?</g) || []).length, 4);
  assert.match(K.slipText(many).description, / · \+5 more\. Placed /, 'the full stop stays after the count');
});

test('a bettor who sold its tokens: the card and its link preview show its own result, as the slip page does', () => {
  const T = Date.UTC(2026, 7, 3);
  // 0xd3cccb0f…: $500 at 1.12×, all 561.98 tokens sold for $25 before the verdict, so the bettor made −$475 and the
  // buyer collected the payout (the card said "Won +$61.98")
  const won = Object.assign(slip(500, 61.9835, 'PREDICTOR_WINS', T, [['Strait of Hormuz traffic returns to normal by August 31?', false]]), { held: 0, tradedPnl: -475 });
  let svg = K.slipSvg(won); clean(svg);
  assert.match(svg, />-\$475</); assert.doesNotMatch(svg, />\+\$61\.98</);
  assert.match(svg, />WON · BETTOR PNL INCL\. TOKEN SALE</); assert.match(svg, />\$562 paid on a \$500 stake to the token buyer</);
  assert.match(svg, /<text [^>]*font-weight="700" font-size="\d+" fill="#ef454a">-\$475</, 'its own loss in red, though the slip won');
  assert.match(K.slipText(won).title, /^\$500 single \(1\.12×\) won; the bettor sold its tokens: bettor PnL -\$475 · Meridian Predict$/);
  // 0x31952f74…: lost, 96% of the tokens sold first, +$1.45 for the bettor
  const lost = Object.assign(slip(9.4, 31.4, 'COUNTERPARTY_WINS', T, [['A?', true]]), { held: 0.0435, tradedPnl: 1.4501 });
  svg = K.slipSvg(lost); clean(svg);
  assert.match(svg, />\+\$1\.45</); assert.match(svg, />LOST · BETTOR PNL INCL\. TOKEN SALE</); assert.match(svg, /96% of its tokens</);
  assert.doesNotMatch(svg, /token buyer/, 'a lost slip pays no buyer');
  assert.match(K.slipText(lost).title, /: lost; the bettor sold 96% of its tokens: bettor PnL \+\$1\.45 · Meridian Predict$/);
});

test('a near-certain slip never reads 100% or 1.00×; a win Meridian has not settled the leg of is "paid as won"', () => {
  // 0x5e598788…: $300 against $0.0228, odds 0.99992
  const sure = slip(300, 0.0228, null, Date.now(), [['Q?', true]]);
  const svg = K.slipSvg(sure); clean(svg);
  assert.match(svg, />99\.9%</); assert.doesNotMatch(svg, />100%</); assert.match(svg, />1\.0001×</);
  assert.match(K.slipText(sure).title, / at 1\.0001×: /);
  // 0x73f05a88…: the $1 test against 0x3106…, paid as won while its question (Flamengo's title) is still open
  const paid = slip(1, 1, 'PREDICTOR_WINS', Date.UTC(2026, 8, 29), [['Will Flamengo win Brazil Série A?', true]]);
  assert.match(K.slipSvg(paid), />paid as won · Other</);
  paid.picks[0].settled = true; paid.picks[0].resolvedToYes = true;
  assert.match(K.slipSvg(paid), />won · Other</); assert.doesNotMatch(K.slipSvg(paid), /paid as won/);
});

test('the deploy makes cards for the slips people share', () => {
  const now = Date.UTC(2026, 8, 30), D = 864e5;
  const W = (o) => K.slipCardWanted(Object.assign({ decided: true, won: false, pnl: 0 }, o), now);
  assert.equal(W({ decided: false }), true, 'open');
  assert.equal(W({ decidedAt: now - 3 * D }), true, 'a loss of this week');
  assert.equal(W({ decidedAt: now - 10 * D }), false, 'an older loss');
  assert.equal(W({ won: true, pnl: 20, decidedAt: now - 20 * D }), true, 'a win of the last 30 days');
  assert.equal(W({ won: true, pnl: 20, decidedAt: now - 40 * D }), false);
  assert.equal(W({ won: true, pnl: 800, decidedAt: now - 90 * D }), true, 'a big win, however old');
  // P.BIG_WIN is net PnL, a bettor's token sale included
  assert.equal(W({ won: true, pnl: 20, tradedPnl: 600, decidedAt: now - 90 * D }), true, 'a big win of the bettor\'s own');
  assert.equal(W({ won: true, pnl: 600, tradedPnl: 20, decidedAt: now - 90 * D }), false, 'payout − stake over $500, but the bettor sold first');
  // its week is counted on the exchange's clock, not on a device that is a day behind
  const U = MD.util, skew = U.clockSkew, lost = { decided: true, won: false, pnl: 0, decidedAt: Date.now() - 6.5 * D }; try { assert.equal(K.slipCardWanted(lost), true); U.clockSkew = D; assert.equal(K.slipCardWanted(lost), false); } finally { U.clockSkew = skew; }
});

test('a slip\'s share page lives at /s/<prediction id> and opens the slip page', () => {
  const html = K.sharePage({ kind: 's', id: ID, title: 'Won +$944', description: 'd', image: 'cards/s/' + ID + '.png?v=abc', target: '/#/predict/p/' + ID });
  assert.match(html, new RegExp(`<meta property="og:url" content="https://example\\.test/s/${ID}">`));
  assert.match(html, /<meta property="og:type" content="article">/);
  assert.match(html, new RegExp(`<a id="go" href="/#/predict/p/${ID}">`));
  assert.throws(() => K.sharePage({ kind: 's', id: '0x12', title: 't', description: 'd', image: 'i', target: '/' }));
  assert.throws(() => K.sharePage({ kind: 's', id: ID.toUpperCase().replace('0X', '0x') + '"', title: 't', description: 'd', image: 'i', target: '/' }));
});

// index.html's first script. base: with real addresses, as the deploy publishes the page; what it does then is no request more
const firstScript = (base) => {
  const code = /<script>([\s\S]*?)<\/script>/.exec(fs.readFileSync(path.join(root, 'index.html'), 'utf8'))[1];
  return (pathname, search = '', protocol = 'https:', hash = '') => {
    let to = null; const no = () => { throw new Error(base ? 'a request more' : 'an address the server does not know'); };
    new Function('location', 'document', 'history', code)({ pathname, search, protocol, hash, replace: base ? no : (u) => { to = u; } }, { querySelector: (q) => (q === 'base' && base ? {} : null) }, { state: { i: 7 }, replaceState: base ? (s, _, u) => { assert.deepEqual(s, { i: 7 }); to = u; } : no });
    return to;
  };
};

test('index.html sends /a/, /p/, /s/ and /predict/p/ paths on to their hash routes, and any other path to its page', () => {
  const go = firstScript(false);
  assert.equal(go('/a/' + A1.toUpperCase().replace('0X', '0x')), '/#/account?address=' + A1);
  assert.equal(go('/p/' + A1), '/#/predict/bettor?address=' + A1);
  assert.equal(go('/s/' + ID), '/#/predict/p/' + ID);
  assert.equal(go('/predict/p/' + ID + '/'), '/#/predict/p/' + ID);
  assert.equal(go('/'), null); assert.equal(go('/index.html'), null);
  // opened from a folder (README, "Run it"): its path is no page's name, and "/" is the disk
  assert.equal(go('/C:/MeridianData/index.html', '', 'file:'), null);
  // a nested path loaded index.html with its relative js/ and css/ resolving under it: a blank page; now it is the page
  // of that name (the router's not-found page for one that does not exist)
  assert.equal(go('/predict/questions'), '/#/predict/questions'); assert.equal(go('/leaderboard/'), '/#/leaderboard');
  assert.equal(go('/leaderboard', '?interval=7d'), '/#/leaderboard?interval=7d'); assert.equal(go('/s/0x12'), '/#/s/0x12');
  // a slip link shared with its sharer's referral code passes the code on (letters and digits only), nothing else
  assert.equal(go('/s/' + ID, '?r=K7Q2LMNP9RTA'), '/#/predict/p/' + ID + '?r=K7Q2LMNP9RTA');
  assert.equal(go('/predict/p/' + ID, '?x=1&r=AB12'), '/#/predict/p/' + ID + '?r=AB12');
  assert.equal(go('/s/' + ID, '?r=%22%3E%3Cscript'), '/#/predict/p/' + ID); assert.equal(go('/s/' + ID, '?r=ab'), '/#/predict/p/' + ID);
});

test('on the published site index.html makes the real address of an old #/ link and of a share link without a page, with no request more', () => {
  const go = firstScript(true), old = (hash, pathname = '/') => go(pathname, '', 'https:', hash);
  assert.equal(old('#/leaderboard?interval=7d&page=2'), '/leaderboard?interval=7d&page=2'); assert.equal(old('#/'), '/'); assert.equal(old('#/account?address=' + A1 + '&sub=s1', '/index.html'), '/account?address=' + A1 + '&sub=s1');
  assert.equal(old('#/predict/p/' + ID), '/predict/p/' + ID); assert.equal(old('#/tax', '/leaderboard'), '/tax', 'also behind another page\'s address');
  for (const x of ['#//evil.test/a', '#/\\evil.test/a', '#///evil.test/a']) assert.equal(old(x), '/evil.test/a', 'never another host: ' + x);
  assert.equal(go('/a/' + A1.toUpperCase().replace('0X', '0x')), '/account?address=' + A1); assert.equal(go('/p/' + A1 + '/'), '/predict/bettor?address=' + A1);
  assert.equal(go('/s/' + ID, '?r=K7Q2LMNP9RTA'), '/predict/p/' + ID + '?r=K7Q2LMNP9RTA'); assert.equal(go('/s/' + ID, '?r=%22%3E%3Cscript'), '/predict/p/' + ID); assert.equal(go('/predict/p/' + ID.toUpperCase().replace('0X', '0x') + '/', '?x=1&r=AB12'), '/predict/p/' + ID + '?r=AB12');
  // a page at its own address stays there, with what is behind it; so does an anchor in the page
  for (const p of ['/', '/leaderboard', '/predict/questions', '/nothing/here', '/s/0x12']) { assert.equal(go(p), null, p); assert.equal(go(p, '?interval=7d'), null, p); assert.equal(old('#main', p), null, p); }
});

test('the share page (js/share.js) sends people on, a slip with its sharer\'s referral code', () => {
  const code = fs.readFileSync(path.join(root, 'js/share.js'), 'utf8');
  const go = (href, search = '') => { let to = null; new Function('document', 'location', code)({ getElementById: () => ({ getAttribute: () => href }) }, { search, replace: (u) => { to = u; } }); return to; };
  assert.equal(go('/#/predict/p/' + ID), '/#/predict/p/' + ID);
  assert.equal(go('/#/predict/p/' + ID, '?r=K7Q2LMNP9RTA'), '/#/predict/p/' + ID + '?r=K7Q2LMNP9RTA');
  assert.equal(go('/#/predict/p/' + ID, '?r=bad!code'), '/#/predict/p/' + ID, 'only letters and digits');
  assert.equal(go('/#/account?address=' + A1 + '&sub=s1', '?r=K7Q2LMNP9RTA'), '/#/account?address=' + A1 + '&sub=s1', 'an account link keeps no code');
  assert.equal(go('/predict/p/' + ID, '?r=K7Q2LMNP9RTA'), '/predict/p/' + ID + '?r=K7Q2LMNP9RTA'); assert.equal(go('/account?address=' + A1, '?r=K7Q2LMNP9RTA'), '/account?address=' + A1);
  assert.equal(go(null), null);
});

test('the site card counts accounts and Predict activity', () => {
  const svg = K.siteSvg({ lb: { rows: [{ volumeAll: 1000 }, { volumeAll: 2500 }] }, pr: { agg: { totals: { bettors: 711, wagered: 350000 } } } }); clean(svg);
  // exchange volume: each fill is in its maker's and its taker's account volume, so the sum of the rows is halved
  assert.match(svg, />2</); assert.match(svg, />\$1,750</); assert.doesNotMatch(svg, /\$3,500/); assert.match(svg, />711</); assert.match(svg, />\$350\.0K</);
});

test('a slip that only a private wallet took says so on its card and in its link preview, and a wallet\'s card says how many of its bets were', () => {
  const T = Date.UTC(2026, 6, 9), bet = (pv) => { const s = MD.predict.slim(MD.predict.norm({ predictionId: ID, predictor: ME, counterparty: '0x' + '9'.repeat(40), predictorCollateral: wei(1), counterpartyCollateral: wei(9999), settled: true, result: 'PREDICTOR_WINS',
    createdAt: new Date(T).toISOString(), settledAt: new Date(T + 86400000).toISOString(), pickConfig: { pickConfigId: 'pc', resolved: true, result: 'PREDICTOR_WINS', picks: [{ conditionId: 'c0', predictedOutcome: 'YES', condition: { question: 'Spain beats Belgium?', endTime: Math.floor((T + 86400000) / 1000) } }] } })); if (pv) s.pv = 1; return MD.predict.full(s); };
  const words = (svg) => { clean(svg); return svg.replace(/<\/text><text[^>]*>/g, ' '); };
  assert.match(words(K.slipSvg(bet(true))), /stake · taken only by a private wallet/); assert.match(K.slipText(bet(true)).title, /^Won \+\$9,999 on a \$1\.00 single .* · taken only by a private wallet · Meridian Predict$/);
  assert.doesNotMatch(words(K.slipSvg(bet(false))) + JSON.stringify(K.slipText(bet(false))), /private/);
  const row = { address: ME, n: 16, won: 15, lost: 1, pnl: 149985, roi: 749900, wagered: 20, avgOdds: 0.4, first: T, topCat: 'Sports' };
  assert.match(K.walletSvg(Object.assign({ privateBets: 16 }, row), null, false), />16 taken only by a private wallet · since Jul 9, 2026</); assert.doesNotMatch(K.walletSvg(row, null, false), /private/);
});

test('a self-matched slip (one wallet on both sides) says so on its card and in its link preview', () => {
  const T = Date.UTC(2026, 6, 9);
  const n = MD.predict.full(MD.predict.slim(MD.predict.norm({ predictionId: ID, predictor: ME, counterparty: ME, predictorCollateral: wei(0.5), counterpartyCollateral: wei(0.5), settled: false, result: null,
    createdAt: new Date(T).toISOString(), settledAt: null, pickConfig: { pickConfigId: 'pc', resolved: true, result: 'PREDICTOR_WINS',
      picks: [{ conditionId: 'c0', predictedOutcome: 'YES', condition: { question: 'Spain beats Belgium?', endTime: Math.floor((T + 86400000) / 1000) } }] } })));
  const svg = K.slipSvg(n); clean(svg);
  assert.match(svg, />WON · BETTOR SIDE</); assert.match(svg.replace(/<\/text><text[^>]*>/g, ' '), /self-matched: one wallet on both sides/, 'the sub-line (wrapped over two lines)');
  assert.match(K.slipText(n).title, /self-matched \(one wallet on both sides\)$/);
});