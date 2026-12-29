#!/usr/bin/env node
/**
 * Run by the deploy after the link preview cards (.github/workflows/pages.yml): gives each page of the site a file, and with
 * it an address of its own that search engines and link previews can read: dist/leaderboard.html is what the host serves at
 * /leaderboard. Each is index.html with the page's own title, description and address, and a sentence for readers without
 * JavaScript. All of them, index.html too, get a <base href="/">: it is what tells the site's scripts that addresses are
 * real (U.paged in js/util.js), and lets js/app.js be found from /predict/bettors as well. A copy opened from a folder or
 * run locally has none of this and keeps its '#/' addresses.
 *
 * Each market of the day has a file too, /market/eth-usd (data/levels.json names them). One listed after the deploy is
 * answered with /market's (worker/site.js), and its page gives it a title.
 *
 * Written besides: 404.html, the site's "There is no page at this address", which the host sends with status 404, and
 * sitemap.xml, named in robots.txt. A tag this looks for in index.html and does not find stops the deploy: the page would
 * go out under the home page's name.
 * And data/leaderboard-lite.json, cut from data/leaderboard.json: what /leaderboard loads (liteOf).
 *   node scripts/build-pages.mjs --dist dist
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Every page of the site: its address, its title (as js/app.js sets it in the tab) and what is on it, in a sentence.
 * of: it is about one account, wallet or prediction, named in the rest of its address. Such a page tells search engines the
 * address without it, so that they do not list every wallet, and is not in the sitemap. scripts/check-pages.mjs opens them
 * all before a deploy. (/copytrade/agent is a page of the site run locally only.)
 */
export const PAGES = [
  { path: '/', about: 'Every account, market and prediction on the Meridian exchange.' },
  { path: '/dashboard', title: 'Dashboard', about: 'Every market of the Meridian exchange, live: price, bid and ask, funding, open interest, volume and the latest trades, with maps of the stop orders and liquidation prices.' },
  { path: '/market', title: 'Markets', about: 'A market of the Meridian exchange, live: price, funding, open interest, volume, the largest positions, stop orders, liquidation prices and the latest trades.', of: true },
  { path: '/leaderboard', title: 'Leaderboard', about: 'Every perps account on the Meridian exchange, ranked by PnL, ROI or volume over 24 hours, 7 days, 30 days or all time.' },
  { path: '/favorites', title: 'Favorites', about: 'The Meridian accounts you have starred, with their equity now. The list is kept in your browser only.' },
  { path: '/account', title: 'Account', about: 'A Meridian account by its wallet address: equity, open positions, orders, fills, funding, fees and PnL over time.', of: true },
  { path: '/copytrade', title: 'Copy trading', about: 'Meridian\'s perps traders, scored by how much of their result a follower would keep who enters a minute later and pays taker fees, with a simulator and alerts.' },
  { path: '/copytrade/sim', title: 'Copy trading', about: 'The positions of a trader on Meridian replayed as a follower, with a size, delay and slippage of your own.', of: true },
  { path: '/tax', title: 'Tax center', about: 'Tax records for a Meridian wallet: a year\'s results, funding and fees in your time zone and currency, with files for tax tools. Records, not advice.' },
  { path: '/predict', title: 'Predict · Overview', about: 'Meridian Predict in figures: what is wagered, the latest predictions, big wins, competitions, categories and market makers.' },
  { path: '/predict/bettors', title: 'Predict · Bettors', about: 'Every bettor on Meridian Predict, ranked by net PnL, with ROI, win rate, average odds and best win.' },
  { path: '/predict/bettor', title: 'Predict · Bettor', about: 'A wallet on Meridian Predict: its PnL over time, open positions and every prediction it has made.', of: true },
  { path: '/predict/questions', title: 'Predict · Questions', about: 'The questions people bet on through Meridian Predict, with their chance now, the money on them and how they ended.' },
  { path: '/predict/makers', title: 'Predict · Market makers', about: 'Who takes the other side of the bets on Meridian Predict: each market maker\'s share, collateral, PnL, win rate and vig.' },
  { path: '/predict/vig', title: 'Predict · Vig & edge', about: 'What a bet on Meridian Predict costs: its odds against the price on Polymarket or Kalshi at that moment.' },
  { path: '/predict/p', title: 'Predict · Slip', about: 'A prediction on Meridian Predict: its legs with their chance now, the stake, the payout and the result.', of: true },
  { path: '/status', title: 'Data status', about: 'How old the site\'s data is, whether the Meridian exchange answers, and how the exchange is set up.' },
];
/** A market's page, from its ticker and its name if it has one (data/levels.json); null for a ticker that makes no file name.
 *  The title is the one js/pages/market.js gives the tab */
export const marketPage = ({ ticker, name }) => (typeof ticker === 'string' && /^[a-z0-9][a-z0-9._-]{0,29}$/i.test(ticker) ? { path: '/market/' + ticker.toLowerCase(), title: `${ticker}${name ? ` (${name})` : ''}: price, funding, open interest`,
  about: `${name ? `${name} (${ticker})` : ticker} on the Meridian exchange, live: price, funding, open interest and volume, the largest long and short positions, the stop orders and liquidation prices around the price, and the latest trades.` } : null);
/** The file in dist/ a page's address is served from */
export const fileOf = (p) => (p === '/' ? 'index' : p.slice(1)) + '.html';

const BASE = '<base href="/">', NAME = 'MeridianDataHub (unofficial)', esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** html with `to` in the place of what `re` finds in it, which has to be there once */
const put = (html, re, to) => { const n = (html.match(new RegExp(re.source, 'g')) || []).length; if (n !== 1) throw new Error(`index.html has ${n} times ${re.source}, not once`); return html.replace(re, () => to); };
const CANONICAL = /<link rel="canonical" href="([^"]*)">/, OG_URL = /<meta property="og:url" content="[^"]*">/;
/** The address of the site, as index.html names it: https://… without a slash at its end */
export const siteOf = (html) => (CANONICAL.exec(html) || ['', ''])[1].replace(/\/$/, '');
/** data/leaderboard.json (its text) without what a row carries for its card (curve) and its copy score (copy): what the pages
 *  load that only rank the accounts or look one up (loadRemote in js/pages/leaderboard.js), 122 KB instead of 184. Cut here,
 *  after everything else, from the very file that goes out beside it, built by this run or put back: the two are always of one build */
export const liteOf = (text) => { const lb = JSON.parse(text); return JSON.stringify({ ...lb, rows: lb.rows.map(({ curve, copy, ...row }) => row) }); };

/** index.html as the file of `page`; null: as the page for an address that is none. A file made before is a start as good. */
export function pageFile(html, page) {
  const nojs = page ? `${page.about} This page is drawn in your browser and needs JavaScript.` : 'There is no page at this address.';
  if (!html.includes(BASE)) html = put(html, /<meta charset="utf-8">/, `<meta charset="utf-8">\n  ${BASE}`);
  html = put(html.replace(/href="#\//g, 'href="/'), /<div id="banner"><\/div>(?:\s*<noscript>[^]*?<\/noscript>)?/, `<div id="banner"></div>\n        <noscript><div class="page"><p>${esc(nojs)}</p></div></noscript>`);
  if (page && !page.title) return html;   // (the home page: index.html's own words)
  const title = esc(`${page ? page.title : 'Page not found'} · ${NAME}`), about = esc(page ? `${page.about} Unofficial, not affiliated with Meridian.` : nojs);
  html = put(html, /<title>[^<]*<\/title>/, `<title>${title}</title>`);
  html = put(html, /<meta name="description" content="[^"]*">/, `<meta name="description" content="${about}">`);
  for (const k of ['property="og', 'name="twitter']) for (const [what, v] of [['title', title], ['description', about]]) html = put(html, new RegExp(`<meta ${k}:${what}" content="[^"]*">`), `<meta ${k}:${what}" content="${v}">`);
  if (!page) return put(put(html, CANONICAL, '<meta name="robots" content="noindex">'), OG_URL, '<meta name="md-page" content="none">');   // (js/router.js goes by the second)
  const url = esc(siteOf(html) + page.path);
  return put(put(html, OG_URL, `<meta property="og:url" content="${url}">`), CANONICAL, `<link rel="canonical" href="${url}">`);
}
export const sitemap = (site, pages = PAGES) => `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${pages.filter((p) => !p.of).map((p) => `  <url><loc>${site}${p.path}</loc></url>\n`).join('')}</urlset>\n`;

export function main(argv, { log = console.log } = {}) {
  const dist = path.resolve(argv.includes('--dist') ? argv[argv.indexOf('--dist') + 1] : 'dist'), at = (f) => path.join(dist, f);
  const html = fs.readFileSync(at('index.html'), 'utf8').replace(/\r\n/g, '\n'), site = siteOf(html);
  let levels = null; try { levels = JSON.parse(fs.readFileSync(at('data/levels.json'), 'utf8')); } catch (_) {}   // (none: the markets are answered with /market's file)
  const markets = (levels && Array.isArray(levels.markets) ? levels.markets : []).map((m) => marketPage(m || {})).filter(Boolean), pages = PAGES.concat(markets);
  const files = new Map(pages.map((p) => [fileOf(p.path), pageFile(html, p)])); files.set('404.html', pageFile(html, null)); files.set('sitemap.xml', sitemap(site, pages));
  const robots = fs.existsSync(at('robots.txt')) ? fs.readFileSync(at('robots.txt'), 'utf8') : 'User-agent: *\nAllow: /\n';
  if (!/^Sitemap:/im.test(robots)) files.set('robots.txt', `${robots.trimEnd()}\nSitemap: ${site}/sitemap.xml\n`);
  const lb = at('data/leaderboard.json');   // (without the light one the pages load the whole one: no reason to stop the deploy)
  if (fs.existsSync(lb)) try { files.set('data/leaderboard-lite.json', liteOf(fs.readFileSync(lb, 'utf8'))); } catch (e) { log(`::warning::no data/leaderboard-lite.json, the Leaderboard loads the whole file: ${e.message}`); }
  for (const [f, body] of files) { fs.mkdirSync(path.dirname(at(f)), { recursive: true }); fs.writeFileSync(at(f), body); }
  log(`${pages.length} pages with an address of their own (${markets.length} of them a market's), ${pages.filter((p) => !p.of).length} in sitemap.xml, and 404.html`);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
