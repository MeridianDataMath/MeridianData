# MeridianDataHub

**Live at <https://meridian.thedatahub.xyz/>.**

Account analytics, leaderboard and market dashboard for the **Meridian** perpetuals exchange
(Robinhood Chain), in the spirit of [ethereal.thehedgie.com](https://ethereal.thehedgie.com/).
Unofficial: not affiliated with Meridian, and the site says so under its name, in its header
and in every tab title. Google's Safe Browsing listed the site on 2026-11-25 as social
engineering (a Meridian lookalike asking for a wallet signature and offering a program to
download), so since 2026-11-26 it carries its own mark instead of Meridian's logo, the copy
agent's page and files are on the site run locally only, and the X bot's old preview page
(x-bot/, its cards headed "Meridian Predict" beside Meridian's logo) is gone.

Everything is a static site (plain HTML + JS, no framework, no backend). The files of the repository
run as they are; the deploy sends the same scripts and stylesheets made smaller. The browser talks
directly to Meridian's public APIs, which allow cross-origin requests:

| Source | Used for |
|---|---|
| `https://api.meridian.xyz` | products, prices, order book, subaccounts, balances, positions, orders, fills, transfers, points, liquidations, closure windows |
| `https://archive.meridian.xyz` | per-subaccount balance / unrealized-PnL / volume history (the charts and interval stats) |
| `wss://ws.meridian.xyz/v1/stream` | live tickers, order book, trade tape, per-account position/order/fill events |
| `https://tradingview.meridian.xyz` | 7-day oracle prices: the dashboard's sparklines, a market's chart |
| `https://api.predict.meridian.xyz/graphql` | Meridian Predict (Sapience): questions, predictions, positions, account stats, secondary-market trades |

## Run it

* **Double-click `Start-MeridianData.cmd`** — starts a tiny local web server on
  <http://localhost:8787/> and opens the browser. `Ctrl+C` in the window stops it.
  (`Start-MeridianData.ps1 -Port 9000 -NoBrowser` for options.) It serves only the site's own
  files (an allowlist: never `.git`, logs, scripts or anything in `agent/` beyond the copy agent's four
  files), answers only this machine, and sends the same headers as production, the
  Content-Security-Policy included, so a violation shows up locally first.
* Or just open `index.html` directly in a browser: from `file://` the pages with live figures work; Leaderboard, Copy
  trading, Predict and Home's lists read published files, which a browser does not give a page from the disk, so they need
  the local server.
* Or copy the folder to any static host (GitHub Pages, Cloudflare Pages, S3, nginx…).
  There is nothing to configure: such a copy keeps the addresses of its pages behind a `#` (`#/leaderboard`), so the
  host needs to know only `index.html`. The published site has real ones ([docs/publishing.md](docs/publishing.md),
  *An address for every page*).
* A fresh copy has no published files: `node scripts/keep-live.mjs --all` fetches them from the published site into `data/`
  (the leaderboard, the Predict snapshot, the exchange rates), and newer ones when run again.

## Publish it

Every push to `main` is tested and published by GitHub Actions; a timer publishes fresh data every 30 minutes.
How it works, what watches it and how to go back: [docs/publishing.md](docs/publishing.md).

## Documentation

| File | What it says |
|---|---|
| [docs/pages.md](docs/pages.md) | Home, account pages, Favorites, Leaderboard, Dashboard, a market's page, and what every page shares (sidebar, explanations by touch, phone, keyboard and screen reader) |
| [docs/copy-trading.md](docs/copy-trading.md) | leaders and their copyability, simulator, paper copy, alerts, the copy agent |
| [docs/predict.md](docs/predict.md) | the Predict pages: bettors, questions, market makers, vig, the snapshot behind them |
| [docs/tax.md](docs/tax.md) | the Tax center: methods, reports, exports, what it leaves out |
| [docs/metrics.md](docs/metrics.md) | how every figure is defined, and the known limits |
| [docs/sharing.md](docs/sharing.md) | cards and link previews |
| [docs/publishing.md](docs/publishing.md) | deploy, alarms, going back, security, privacy |
| [docs/tests.md](docs/tests.md) | what the tests cover |

## Layout

```
index.html              shell + script order; the pages for an account, the dashboard, a market, copy trading, its simulator and agent,
                        Predict and the Tax center, Chart.js and js/backup.js, in <template id="lazy-…"> groups: loaded on first need
                        (MD.need in js/router.js), or ahead of it once the first page stands
css/app.css             theme (Meridian palette, Geist font); css/fonts.css: the fonts, from assets/fonts
js/util.js              DOM/format/storage helpers (a figure that is not known prints "—", never $0.00), favorites, and
                        the exchange's clock (U.now): js/app.js measures the device's error at start (and again once the
                        device's clock has been set), an error over half a minute is corrected in the ages and in every
                        window the exchange or its archive judges by its own clock; the first such read waits for the
                        measurement, a second at most
js/api.js               REST + Archive + candles + WebSocket client; every GET has a 60 s limit and is tried again after
                        no answer, one that cannot be read, a 5xx or a 429 (after its Retry-After); a list without its
                        rows is a failure, never "none", as are rows without a field that figures are made of
                        (`FIELDS`: a renamed one would read as 0; a market's volume, fees and the like only by the
                        page that shows them, `A.ref`'s `needs`), and one that does not say how to go on counts as
                        cut short; readers of one address share one request, which is cancelled when the last of them
                        has left; a dropped WebSocket comes back after 0.5 s, doubling to 15 s (up to half as long
                        again at random) until it has stayed open for 30 s, and at once when the browser
                        is back online; one that no longer answers a ping is given up; a tab hidden for a minute
                        gives up prices and order books (not trades, fills and an account's events) until it is shown
js/analytics.js         series building, interval stats, position stats, margin state
js/charts.js            Chart.js wrappers
js/ui.js                tables, pagers, tiles, segmented controls, tabs, and what is said to a screen reader
js/tips.js              explanations without a mouse: a tooltip's text at a tap, a hold or the keyboard's focus
js/router.js            hash router; loads the groups of index.html (MD.need) and tells which page needs which (R.LAZY)
                        on the published site it goes by the real addresses, /leaderboard for what the code writes #/leaderboard
js/backup.js            the Favorites page's copy of what a visitor entered: saved to a file, checked, restored
js/home-summary.js      what Home shows, cut from the snapshots (data/home.json, written by scripts/build-home.mjs)
js/cards.js             the 1200 × 630 card of an account, a wallet or a slip and the pages behind a share link; js/flex.js draws
                        it in the browser (Flex), scripts/cards.mjs in Node, js/share.js sends a person on to the page itself
js/markets.js           what the Dashboard and a market's page share: the markets' figures kept current, the trade tape, the
                        liquidations, the stop map and the liquidation map (from data/levels.json, then the exchange)
js/pages/*.js           home, account, favorites, leaderboard, dashboard, market, tax, copytrade, copysim, copyagent, predict, status
js/tax/*.js             tax center modules (MD.tax): core (presets, currencies, CSV, the disclaimer), tz (local time),
                        periods, fx (exchange rates: sources, conventions, fallbacks, money formatting), ledger (the
                        archive cut at local boundaries), load (archive and per-fill reads, cached for the tab), fills
                        (fills to positions, the replay at average entry, disposals, day checks), funding (funding
                        settlements per position, mPerp position fees per fill), predict (a wallet's Predict record:
                        both roles, three date bases, the gross split, the decided-not-claimed tail, its USDe flows, the
                        Predict files), lots (the USDe lots: events, scopes, deposit readings, FIFO / LIFO / average /
                        UK pooling, the lots files), holdings (values at the period's start and end: perps per pool,
                        Predict at cost, the lots), summary (results by type, gains and losses by class, the summary
                        file), methodology (the report's record, import notes, methodology.txt / .json), zip (the ZIP
                        writer), exports (the registry of export files, the tax-tool rows, Form 8949), ui (downloads,
                        progress), view-perps (the perps cards), view-predict (the Predict card), view-lots (the USDe
                        lots card), view-holdings (the Holdings card); pure except load, fx.load, fx.usde, ui and view-*
scripts/build-snapshot.mjs  the snapshots every visitor reads: data/leaderboard.json and data/levels.json (stops and liquidations of the
                        accounts with a position; both at each deploy) and Predict's (on the snapshot
                        machine: its API refuses data centres), with the site's own scripts; scripts/burns.mjs reads for it when
                        position tokens were redeemed
scripts/build-cards.mjs the deploy: the card images and the pages behind share links (dist/cards, dist/a, dist/p, dist/s)
scripts/build-fx.mjs    deploy-time official exchange rates for the tax center (data/fx/: ECB, NBP, Bank of Canada) and
                        DefiLlama's USDe/USD price (the USDe lots' market valuation)
scripts/check-snapshot.mjs  the deploy's gate for the Predict snapshot: published names only, JSON, caps on files and size, whole
                        and no step back; a refused one is replaced by the last accepted one
scripts/keep-live.mjs   the deploy: what a build failed to write (the leaderboard, the levels, an exchange-rate source) from the live site
scripts/deploy-health.mjs  after the deploy: fails the run when the live site does not answer as it should, or its data or the timer
                        has stopped, or a source has changed (scripts/check-sources.mjs): when first seen, after six hours, then daily
scripts/minify.mjs      the deploy: the scripts and stylesheets of dist/ made smaller, a source map beside each script
scripts/build-pages.mjs the deploy: a file for every page (the list of them) and every market at its own address, 404.html, sitemap.xml, data/leaderboard-lite.json
scripts/check-pages.mjs the deploy: opens every page of the finished dist/ in Chrome; a broken one stops the run
scripts/version-assets.mjs  the deploy: every script and stylesheet named by its content (kept a year by browsers), the last two weeks' files kept
js/copy/sim.js          copy simulator engine: fills → position episodes → a copier's replay
js/copy/paper.js        paper copy: a virtual account mirroring a leader live, kept in localStorage
js/copy/alerts.js       leader alerts: followed accounts, WebSocket classification, toast / notification / ntfy
robots.txt              every page may be read (without it Cloudflare serves a text of its own there); the deploy adds the sitemap
cron/                   the timer: a Worker of its own that starts the workflow at :14 and :44 (worker.js, wrangler.jsonc)
worker/site.js          the site's Worker, asked only for what has no file: 404 for a file, its page for one account, wallet, slip or market
agent/copy-agent.mjs    the copy agent (runs on the user's machine): keygen, link, run [--dry], status
agent/package.json      its one dependency (ethers 6.18.0, pinned with package-lock.json); config.example.json documents every setting
js/dev/*                development only, not loaded by the site: sim-tax.js (a fake busy account for the tax center),
                        sim-leaders.mjs (twenty synthetic traders through the copyability score and the simulator)
js/predict/api.js       Predict (Sapience) GraphQL client; asks again after a 429, a network error, an HTTP 5xx or
                        the API's 8-second "Query timeout" (two more tries, 3 and 6 s apart); in the snapshot builder
                        (P.strict) an answer with errors beside its data is asked again the same way, then fails
js/predict/wallets.js   which Predict wallet (a smart account) belongs to an address, and which address to a wallet
js/predict/analytics.js Predict normalisation, aggregation, per-wallet slim records
js/predict/resolution.js Polymarket Gamma + UMA oracle resolution tracker
js/app.js               bootstrap, sidebar, global search
vendor/chart.umd.js     Chart.js 4 (MIT)
assets/                 the site's own mark (favicon.svg: three rising bars) and the fonts
Start-MeridianData.*    local static server
```
