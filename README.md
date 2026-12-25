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
| `https://tradingview.meridian.xyz` | 7-day oracle price sparklines on the dashboard |
| `https://api.predict.meridian.xyz/graphql` | Meridian Predict (Sapience): questions, predictions, positions, account stats, secondary-market trades |

## Run it

* **Double-click `Start-MeridianData.cmd`** — starts a tiny local web server on
  <http://localhost:8787/> and opens the browser. `Ctrl+C` in the window stops it.
  (`Start-MeridianData.ps1 -Port 9000 -NoBrowser` for options.) It serves only the site's own
  files (an allowlist: never `.git`, logs, scripts or anything in `agent/` beyond the copy agent's four
  files), answers only this machine, and sends the same headers as production, the
  Content-Security-Policy included, so a violation shows up locally first.
* Or just open `index.html` directly in a browser — it works from `file://` too.
* Or copy the folder to any static host (GitHub Pages, Cloudflare Pages, S3, nginx…).
  There is nothing to configure: such a copy keeps the addresses of its pages behind a `#` (`#/leaderboard`), so the
  host needs to know only `index.html`. The published site has real ones (*An address for every page*, below).

## Publish it

`.github/workflows/pages.yml` runs on every push, every 30 minutes and on demand. It builds the
perps snapshot (`data/leaderboard.json`), adds the Predict snapshot from the MeridianData-snapshots
repository, reads the Tax center's official exchange rates and the USDe/USD price (`data/fx/`, see
the Tax center below), assembles `dist/` and deploys it. A builder that fails does not stop the
deploy: its file from the live site goes out again (`scripts/keep-live.mjs`: the leaderboard, each
exchange-rate source; a leaderboard file cut short counts as none, and a run that built no account
writes none, so the published file goes out with its own build time). A health job after the
deploy fails the run, which GitHub mails, when something is wrong with the live site
(`scripts/deploy-health.mjs`; each file is asked for three times, a few seconds apart):
- `predict-status.json` or `home.json` does not answer as JSON, gives no build time or one over ten
  minutes ahead, or `home.json` sums up no leaderboard;
- the Predict snapshot is over two hours old (when this run's deploy failed, the alarm says the
  deploys may be what stopped), or a part of its build (`health.failed`) has failed for six hours;
- the Predict build found a wallet whose PnL on the site is not Meridian's own (`health.check`): the
  alarm names it, as most wallets are compared by turns, every few days, and the problem is over when a
  week has shown no difference;
- the perps leaderboard (its summary in `home.json`) is over two hours old, or most of its rows have
  been carried from earlier builds for that long;
- the Cloudflare timer has not dispatched a deploy for 75 minutes;
- after a deploy: the site is not the one just deployed (`index.html` with this run's build id,
  `js/app.js` as JavaScript, `/leaderboard` with a page of its own, a wrong address as a 404, the
  data files as JSON, with a minute for Cloudflare's edge), or the deploy refused the newest Predict
  snapshot (below).

Each problem is told when it is first seen, again after six hours, then once a day while it lasts;
the runs between log a warning and stay green, as GitHub mails every red run and 48 mails a day would
be read by nobody. What was told when is kept between the runs in the Actions cache (`health.json`);
without it every problem counts as new. With a repository secret `NTFY_TOPIC` the same text is pushed
to ntfy, and one message more when a problem is over.

Every scheduled run keeps the schedule on (`keepalive`). The perps build stops after 10 minutes whatever it waits on. A new run waits for the one in progress instead of
cancelling it. The timer itself (`cron/`) deploys from `.github/workflows/cron.yml` when it changes.

**Smaller files.** `scripts/minify.mjs` takes comments, spaces and the long names inside functions out of the scripts and
stylesheets in `dist/` (esbuild; about 1,840 KB of scripts become 1,010 KB, and a visitor downloads a good third less).
Each file stays a file of its own, what the scripts share (`MD` and all that is on it) keeps its name, and the tests run
again over the result (`MD_SCRIPTS=dist`). A source map beside each script (`js/app.<hash>.js.map`, asked for by nothing
but a browser's developer tools) shows the file there as it is in the repository, and errors with its lines.

**Loaded when needed.** `index.html` loads what every page uses, with Home, Favorites, the Leaderboard and Data status. The
pages for an account, the dashboard, copy trading, Predict and the Tax center come as groups of their own (`<template
id="lazy-…">`, `MD.need` in `js/router.js`), as do Chart.js and the Favorites page's copy (`js/backup.js`): the group of the page in the address right along with the
other scripts (the third inline script in `index.html`), the rest two seconds after the first page stands, one file after
the other, so the next page opens at once. A browser set to save data, or on a 2g line, loads a group only when it is needed.

**Every page is opened before it goes out.** `scripts/check-pages.mjs` serves the finished `dist/` the way the host does and
opens each page of the site at its address, with a few old links and a wrong address, in the Chrome of GitHub's runner,
about half a minute in all. An error nobody caught, a script, stylesheet or font that does not load, something the
Content-Security-Policy stops, a page that stays empty or one that comes with the wrong status fails the run,
with the page and the cause in its message, and the live site stays as it is. No other server is asked: Meridian's may be
slow or down without holding up a deploy. A runner without Chrome only gets a warning. Locally:
`node scripts/check-pages.mjs --dist <folder>` (`--only predict` for the pages with that word in their address).

**An address for every page.** The published site has `/leaderboard`, `/predict/bettors` or `/account?address=0x…`, which
search engines and link previews can read. `scripts/build-pages.mjs` makes a file of `index.html` for each page, after the
cards: `dist/leaderboard.html` is what Cloudflare serves at `/leaderboard`, with that page's title, description and address
and a sentence for readers without JavaScript. Its list (`PAGES`) is where a new page is entered; the page check goes by it
too. The same step writes `404.html` (what is no page is answered with status 404 and *There is no page at this address*;
for a mistyped id the account's or the slip's page says what is wrong with it) and `sitemap.xml`, which `robots.txt` names.
* **One form in the code.** Links are written `#/path?query` everywhere. The published pages have a `<base href="/">`,
  and that is all the scripts go by: with it `U.href`, `U.here` and `U.link` (`js/util.js`) and the router
  (`MD.router.go`) use real addresses, and a plain click on a link changes the page without loading the site again.
  Without it, in a copy run locally, the `#/` stays.
* **Old links keep working.** `/#/leaderboard?interval=7d` becomes `/leaderboard?interval=7d` before anything is asked for
  (the first inline script in `index.html`), without a further request, also when it is typed into an open page.
* **An account, a wallet or a slip** is not for search engines: its page's file gives the address without it, and the router
  adds `noindex`. It also takes the canonical link out of the page while another address is shown, since a phone's *Share*
  sends that link instead of the address bar's and would lose the account.
* **Around a deploy.** For under a minute a part of Cloudflare's network still has the version before. One without these
  addresses answers them with its only page, which goes on to the same page behind the `#`; an older version put back with
  `DEPLOY_REF` does the same. A page left open keeps the addresses it came with until it is loaded again.

**Names made of the content.** The deploy names every script and stylesheet by what is in it
(`js/app.js` → `js/app.<hash>.js`, `scripts/version-assets.mjs`, after the pages' files) and points every page to
those names; a page that asks for one otherwise fails the run. One name is one content for good, so `_headers`
lets browsers keep `js/`, `css/` and `vendor/` a year without asking again. For some seconds after a deploy
one part of Cloudflare's network already has the new page while another still lacks its new files:
* a file that is not there is a 404 nobody keeps (`worker/site.js`), never the site's page in its place;
* the page watches its own files (the second inline script in `index.html`): when one does not come it loads itself
  again after 2, 5, 10 and 20 seconds, then says that a part did not load. A part loaded on demand (`MD.need` in
  `js/router.js`) is asked for twice more, and none of its scripts runs before all of them are there;
* what the releases of the last two weeks served stays served: `data/assets.json` on the live site lists those files
  with the last time a release used them, and each deploy takes them over from there, checking that the content is
  what the name says. So a page opened before a deploy finds its own files.

Every page also carries the deploy's build id (`<meta name="md-build">`): one open for more than ten
minutes compares it with the live one before it loads a part on demand, any page after such a load failed, and
reloads when they differ.

* **Cloudflare** (recommended; works from a **private** repo, free): a Worker with static assets
  named `meridiandatahub` (`wrangler.jsonc`). Its few lines of code (`worker/site.js`) run only for a
  request without a file: a missing script or data file is a 404 that nobody keeps, the address of one
  account, wallet or slip (`/predict/p/0x…`, a share link without a preview page) gets the file of its
  page, any other the 404 page. (The free plan has 100,000 such requests a day. Past them these few
  fail until the next day; pages, scripts and data have no limit.) Create it once in the dashboard (Workers & Pages →
  Create → *Upload assets*, upload the site folder without `.git` and `data/bettors`), create an
  API token, and add two repository secrets: `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`.
  The token needs no more than a custom token with *Account → Workers Scripts → Edit*, for this
  account only and no zone: both Workers (the site's assets and the timer with its Cron Trigger)
  deploy with it, since neither `wrangler.jsonc` names a route or domain (the custom domain is set
  once in the dashboard). The *Edit Cloudflare Workers* template grants far more (routes, KV, R2,
  every zone), all of it reachable by anything that gets the token. From the next run the workflow runs
  `wrangler deploy` with `dist/`. The `*.workers.dev` address and the per-version preview URLs are
  switched off in `wrangler.jsonc` (`workers_dev: false`, `preview_urls: false`): wrangler treats a
  missing setting as "on" and re-enabled both at every deploy, even after they were disabled in the
  dashboard. To use them again, set them to `true` there, not in the dashboard. The public address
  `meridian.thedatahub.xyz` is a custom domain on the Worker (Settings → Domains & Routes) on the
  zone `thedatahub.xyz`, registered through Cloudflare Registrar; Cloudflare issues and renews the
  certificate itself. Turn on *Always Use HTTPS* under the zone's SSL/TLS → Edge Certificates.
  The repository is public, and GitHub's standard runners cost a public repository nothing. A
  private one would not fit its 2,000 free minutes a month: a run takes about five minutes, 48 a day.
* Without those secrets the run fails rather than deploying anywhere else (the GitHub Pages
  fallback is gone: it only worked for public repos).

How the workflow keeps the Cloudflare token safe:
- Only the deploy step receives the token. The tests, builders, npm and git never do.
- Third-party actions are pinned to commit SHAs.
- The build tools (the card renderer, esbuild and wrangler) install from the root
  `package-lock.json` with `npm ci --ignore-scripts`, every package with its integrity hash.
- Once a month Dependabot proposes newer versions as pull requests (`.github/dependabot.yml`): the build
  tools, the Actions, and the copy agent's one package, none younger than two weeks. Merging one starts
  a deploy run that tests before it publishes; if it fails, the site stays as it is. The agent's package
  (ethers) handles the signing key and no test uses the real one: read what its release changed first.
- Nothing is checked out with stored credentials.
- From the snapshot repository, only regular JSON files in the published layout are copied
  (`scripts/check-snapshot.mjs`), at most 8,000 files and 150 MB in all (25 MB a file). The log
  says how near each limit is, with a warning from 70% on (for Cloudflare's 20,000 files too).
- The same gate refuses a Predict snapshot that is missing, empty or not whole: one that says it is
  incomplete (`health.complete`), was built over a week ago or in the future, lacks what its own
  lists name (the questions file, a wallet's, a question's or a slip file), or
  whose parts were built at different times. It also refuses a step back from the last snapshot it
  accepted: one built before it, or with over 5% fewer predictions or bettors.
  - The perps data and the code still go out: with the last accepted snapshot, a copy in the
    Actions cache renewed about every four hours. The run warns and the health job tells the reason.
  - The run fails, and the previous deploy stays live, only without such a copy, or when the
    snapshot repository cannot be read at all.
  - Where a step back is meant, run the workflow once by hand with *accept_drop* ticked (Actions →
    Snapshot & deploy → Run workflow).

The Predict snapshot is produced on a home connection, the Mac mini's kit (see the Predict
section below), whichever host is used.
`_headers` sets cache and security headers on Cloudflare, including a Content-Security-Policy:
- Scripts may come only from the site itself, plus `index.html`'s three inline scripts (the other
  pages' files have the same), each allowed by its sha256. Recompute a hash when its script changes;
  `tests/cards.test.mjs` fails when they disagree.
- `connect-src` lists the APIs the site calls (the Tax center's rate and USDe price fallbacks, frankfurter.dev and
  DefiLlama's coins.llama.fi, included; `tests/cards.test.mjs` checks every host `js/tax/fx.js` calls is named), and no
  other: no bare `https:`, which would let an injected script send anything anywhere. So the page's own phone pushes go
  to ntfy.sh or a ntfy on the same machine (`AL.pageServerOk`); a self-hosted server works with the copy agent, which
  runs outside the browser. `Start-MeridianData.ps1` reads the same block from `_headers` when it starts.
- The share pages under `/a/` and `/p/` redirect through `js/share.js`. They avoid a meta refresh,
  because Facebook's crawler would follow it to the home page's card.
- User-supplied links (`href`/`src`) must be relative or http(s). `U.h` never writes raw HTML, and
  it turns objects in a text position into plain text.

**Going back.** After a bad release, revert the commit and push (`git revert <commit>`): the tests
run and the site is the old one again in about six minutes, and stays so. Where that is not possible
quickly, the repository variable `DEPLOY_REF` (Settings → Secrets and variables → Actions →
Variables) names the version every run publishes until it is deleted: a full 40-character commit id
or a tag, not a short id.
- It holds back the site's pages and the deploy's own scripts, builders included. Data keeps updating.
- It does not hold back the workflow file and the health job (always main's), the timer (`cron/`),
  or the snapshot machine, which runs its own copy of the code: after a revert, run the kit's update
  script there too.
- While it is set nothing pushed goes live: every run says so in a warning.

A rollback in the Cloudflare dashboard, or an old run started again, lasts at most half an hour: the
next run publishes main. To stop every deploy, disable the workflow on its Actions page: the timer
leaves a workflow somebody switched off as it is.

**Tests.** `node --test "tests/*.test.mjs"` (Node 22+, no dependencies, no network, a few
seconds) runs before anything else in the workflow; a failure stops the job, so nothing is
deployed. (All of them run once more first: a test that a stalling machine failed passes then, with a warning in the run; a
real fault fails twice.) They load the site's own scripts the way the snapshot builder does and cover the money
math: the Predict secondary-market ledger with the cases checked against the exchange
(`predict-ledger`), the snapshot builder's reader of position-token burns against a fake RPC
that refuses wide ranges (`predict-burns`: the width the refusal names kept across runs, every
token read once to the head under each run's cap, a wallet's `rd` only once each position it held
at a paying verdict is accounted for), prediction semantics, result chips and a bettor page's headline figures
(`predict-analytics`), stakes a sponsor paid and a market maker's totals (`predict-sponsor`; on the wallet page, the
cards and in the tax report `predict-sponsor-views`), the makers' pages as drawn (`predict-makers-page`), the build's comparison with the exchange's account history
(`predict-exchange-check`), the Predict pages as drawn (with `tests/_predict.mjs`: `predict-vig-page`, what an
average vig rests on and when a return gets a colour; `predict-bettor-page`, a wallet's page from its file, live and
cut short; `predict-questions-page`, the tabs, filters and order, and the gap a failed request leaves;
`predict-snapshot-page`, where the data comes from and the Bettors table), the copy simulator's and paper copy's sizing, cap, reductions, funding
share, position records and cost basis (`copy-engines`), the copy agent's decisions (`agent`:
the lines between `@pure-begin` and `@pure-end` in `agent/copy-agent.mjs`, loaded on their own
since the agent needs ethers and a key), account analytics, the copy profile and the
copyability caps (`analytics`), the API client's time limit, retries, shared requests, answers it cannot
read, windows on the exchange's clock and the snapshot build's kept funding windows (`api`), the
WebSocket client against a stand-in server (`stream`: subscribing again after a drop, the growing wait
when a server accepts and closes, a connection whose other end is gone, closing for good), the leader alerts (`alerts`, `alerts-gap`: what
changed while nothing was listening), the clock's measurement and what the search box makes of its
input (`app`), the pages' addresses in both forms, with old links, clicks, Back and Forward (`addresses`), Home and Favorites on a stand-in page (`pages`, with `tests/_dom.mjs`: failed reads, the
minute's refresh, a star changed in another tab), the copy of what a visitor entered (`backup`: what is in the file and
what never is, each field refused, adding and replacing, a browser without room), every page of the site opened there with reads that fail in each
way or answer with nothing (`smoke`: no page throws, each says so, no figure stands where none was read, and the
Dashboard's minute figures say of when they are while only its stream goes on), the site's
frame around its pages, as wide as a desktop and as a phone (`shell`: each page's one heading, the bars, the search, what
folds, the keyboard's place when a page is drawn again or the window changes its size), the shared parts for a keyboard and a
screen reader (`a11y`: charts in words, what is said and what is not, tabs, rows, boxes that scroll, contrast, less motion), every member of the global `MD` that a script uses
against what the scripts define (`names`: a mistyped or half-renamed function stops the deploy, and so does the use of
a part loaded on demand where nothing has asked for it), the groups loaded on demand (`loader`), what keeps a page
still while it loads (`steady`), the explanations at a tap, a hold and the keyboard's focus (`tips`), the deploy's smaller files and its look at every page (`pages-check`), formatting and routing (`util`), the bar chart's value-axis
formatter (`charts`), the Tax center's time zones, periods and archive ledger (`tax-tz`,
`tax-periods`, `tax-ledger`: also each pool's level at the period's instants, the part of a split
day after the end left out), its exchange rates (`tax-fx`: each currency's source and
convention, the fallbacks, the session cache, the rate and rate date on every converted amount)
and the deploy-time rate builder (`fx-build`: parsers and checks on answers captured once from
the ECB, NBP, the Bank of Canada and DefiLlama's USDe price, in `tests/fixtures/fx/`), the
deploy's own scripts (`deploy`: the Predict snapshot gate and the accepted copy it falls back to,
the files kept from the live site when a build fails, what the workflow's steps hand each other;
`deploy-health`: what the health job counts as a problem and when it tells it; `page-files`: the
pages' files, the 404 page and the sitemap; `site-worker`: what an address without a file gets; `timer`: the
Cloudflare timer against a stand-in GitHub; `build-limits`: the time limits of the Predict build; `build-predict` and
`build-perps`: whole builds against a stand-in exchange that lists too few predictions, refuses parts or leaves out a
field; `bet-prices`: the source's price at a bet against stand-ins of Polymarket and Kalshi, and a lost price cache against a published snapshot), and its per-fill core
(`tax-fills`, `tax-funding`): fills to positions at a close/open tie, the replay at average entry
against the exchange's own per-fill realized PnL, every UTC day's disposals against the archive,
the liquidation fill as a disposal of its own, the holding period in calendar dates (and Form 8949's
Rev. Rul. 66-7 month-end reading), funding
received and paid per settlement with the per-day fallback, what is charged and not yet settled,
mPerp position fees split hour by hour and, between a position's fills of one day, by what was charged, both readings of funding and position fees, the
Disposals and Funding settlements files, and the event loader (reading to the end of the hour an India period
ends in, which the ledger counts whole; a position that went on after a past period read from its own fills only where
its replay is a guess or a day is off, no further than the period; `load.span` not reading again what another read of the tab covers, done
or still running, so the USDe lots' whole history after the period's trade detail asks only for the rest, while a
failed, cancelled or truncated read, or an open one for transfers, is read afresh; `load.detailSize`, the size above
which the trade detail waits to be asked for), on three real subaccounts captured
once with GET requests (`tests/fixtures/tax/`: a market maker with many partial closes, a
liquidated account, an XAU short with position fees). Its Predict record (`tax-predict`: both
roles, the three date bases, the gross split, the decided-not-claimed tail and, at a period
boundary, the booked-not-yet-claimed one by each basis's own booking, the record's statuses (a
traded prediction's from its tokens) and dates, a win dated by its payout and not while its tokens are held, in full
records, compact rows and older files alike, the claim basis's words without redemption
times, the itemised secondary market, the daily ledger's in-period cumulative, the tile's
words) and its exports (`tax-exports`: the registry, a report's methodology rows against a tool
file's bare header, the perps daily ledger from its first active day, blank converted cells,
a position's own fills told from others of the same millisecond, and the Predict files on four wallets' snapshot files kept in `tests/fixtures/tax/predict-*`,
where the record plus the secondary-market file give the Realized PnL tile under every basis,
period and zone, in USD and EUR; the Koinly and CoinTracking files' exact headers, tags, UTC times
and order, their sums against the ledger with the real transfers of 0x2f46… in
`tests/fixtures/tax/transfers-0x2f46.json`, the daily rows at 10:00 UTC, a deposit in the hour an India
period's end cuts (in the check, not the file), merged exact duplicates and
the Predict files against the tile; the Form 8949 statement's columns, MM/DD/YYYY dates, Part I and
II on and after the anniversary (28 Feb before a leap year Part I on 29 Feb), its label as one reading, totals that are the rows' sums and its check against the ledger;
the closed positions' report-currency columns at the close date and their whole-life note; the exports card's text; every
file's first row; the download toast). Its methodology, ZIP and summary (`tax-methodology`: the
record and a file's rows, the summary's parts gathered with the perps part (and its trade detail) before the holdings, methodology.txt and .json, the ZIP's central directory read back with
every CRC checked against zlib's, the classes' cash flows and totals on the three subaccounts,
Predict as a class under every basis, the summary file's Predict rows: every basis, the gross
split adding up to the realized row in USD and EUR, each basis's tail, the months' payouts), and the toast's live region
(`util`). Its USDe lots (`tax-lots`: FIFO, LIFO and the moving average,
the UK's same-day, 30-day and s104 matching on a worked example in London dates and with one pool
for everything only (a move out of a pool and a spend from it on one day never come up short), the
three scopes and both deposit readings (a conversion between pools a move of lots in each, never a
disposal), opening lots and what no lot covers, the events of a real account with position fees and
of the Predict wallets, their transfers as moves and the check against the recorded balance,
the USDe/USD price, the files with the Form 1040 fact line at their head and
in the summary file, and 50,000 events in well under a second per run; `tax-cards`: the card on a stand-in page
from a real account's rows, what it and its files say of a fill, a payout or a transfer that is missing, and the live read
of a wallet's payouts). Its holdings at an instant (`tax-holdings`: which archive bucket holds the
levels at a UTC midnight, a local midnight, a boundary inside an hour, a day the ledger kept whole
and now; cash per pool as the reconciliation has it, equity both ways, the funding and the position fees not settled per
position and pool, equity now as the account page has it, the change in equity identity, the
positions open at an instant from the replay against the positions list on a real subaccount,
Predict at an instant on a worked book and four real wallets, the rate of the local day before the
instant, the B20 tile line, the summary rows and the Holdings file). Its wording, print and phone
rules (`tax-print`: the results, costs and transfers lines on three real subaccounts, each typed as
a trading result, funding, a fee or a transfer and together the balance change, before and after
the trade detail; the printed identity line in full with the period's UTC instants; no page text,
comment or README line stating a treatment; the disclaimer in every card that prints on its own;
the print block's A4 rules and the phone block's wrapping tables, the class tables folding Proceeds and Costs;
every export button with its spinner and failure toast; the neutral *held > 1 yr* chip, left out of a UK report).

**Equity curve flex.** The **Flex** button on an account page and **Equity curve flex** on a
bettor page open the account's or wallet's PnL card: headline PnL and ROI, the equity curve,
win rate, drawdown, volume or record. It comes in 24 hours / 7 days / 30 days / all time for perps
(all time for Predict), optionally with the dollar amounts hidden (the return leads, no $ anywhere),
and can be downloaded as a 2400×1260 PNG, copied, sent to the phone's share sheet, or posted on X.
It is drawn in the browser from the page's own figures (`js/flex.js` rasterises the SVG from
`js/cards.js` on a canvas, with the Geist fonts embedded), so nothing is uploaded and it works for
any account, not only those in the snapshot. The perps figures are the Overview tab's for the
period; a Predict wallet's curve is the exchange's own history when the API is reachable, otherwise
its predictions counted the snapshot's way (decided at the verdict, traded positions through the
token ledger), so it ends at the headline figure. A wallet whose predictions are not all in its
file, and every market maker, gets the curve the snapshot built from every prediction (the file's `curve`, also on its
share card); a file built before carried one gets the card without a curve, saying why ("over 600
predictions"), rather than a partial one. That curve has one point per second (results
settled in the same second have no order between them), a market maker's one per UTC day like the exchange's account
history, and is thinned to 90 points that always
keep its high and low, so the card's *peak* tag is the real one.

**Share links with preview cards.** Link unfurlers (Discord, X, Telegram, Slack…) run no scripts, so a
pasted `/account?address=0x…` link shows them the same page for every account (and an old
`#/account?…` one the home page: they never see what is after a `#`). The deploy workflow therefore runs `scripts/build-cards.mjs` after
assembling `dist/`: for every perps account on the leaderboard and every Predict bettor and
market maker in the snapshot it renders a 1200×630 PNG card (headline PnL and ROI, the all-time
PnL line, record / win rate / volume and the like; artwork in `js/cards.js`, the same card as
Equity curve flex, loaded by `scripts/cards.mjs`; rendered with
`@resvg/resvg-js` and the Geist TrueType fonts in `scripts/fonts/`, SIL OFL) to
`cards/a|p/<address>.png`, plus a small page `a/<address>.html` / `p/<address>.html` that carries
the Open Graph and Twitter tags and sends people on to the page itself. Served at
`https://meridian.thedatahub.xyz/a/<address>` and `/p/<address>` (wrangler's auto-trailing-slash
drops the `.html`); the Share buttons on account and bettor pages copy these links. Predict slips
get the same at `/s/<prediction id>` (`cards/s/<id>.png`, `s/<id>.html`): the hero is the result
(net PnL once won, the bettor's own stake once lost, the payout while open; where the bettor sold or traded
its position tokens, its own result with the sale, as on the slip page, so a win sold for $25
on a $500 stake reads −$475 and the payout goes "to the token buyer") beside the legs with a mark
for each. The pill reads *Live* until a leg is past the end time Meridian lists (a listed end,
not a betting cutoff) and *Awaiting result* after, and the footer invites copying only before.
The link preview's title says the same (an open slip "pays" its payout if it wins; "to win" is
the dialog's word for the profit). Cards are made for every open slip, every slip decided in the
last 7 days, the wins of the last 30 days and every big win (net PnL over $500, the bettor's own
where it sold its tokens). The Share button on a slip opens a dialog
that draws the same card in the browser (download, copy or share the image, post on X, copy the
link). A wallet or slip without a preview page yet, or an address in mixed case, gets the site's own page
(`worker/site.js`), whose first script puts the address in order: `/a/0x…` becomes `/account?address=0x…`.
`cards/site.png` is the card of the
home page and of every other link. Rendering is deterministic and each image URL carries
`?v=<hash of the card>`, so an unchanged card is not uploaded again and an unfurler that cached
an old one fetches the new one. The leaderboard rows carry a compact all-time PnL curve
(`row.curve`, at most 60 points) for the account cards. The step is `continue-on-error`: if it
fails, the site deploys without cards and share links fall back to the site card. A card takes
about 0.1 s of one core and there are a couple of thousand, so the step runs one process per core
(`--jobs`) and starts no card after minute 11 of the job (`--deadline`), leaving the page check and the deploy room in
the 15-minute limit; slips come last, the oldest first. The cards also get only what the rest of
`dist/` leaves under 18,900 files (two files a card; Cloudflare takes 20,000 a version, and the steps
after them add up to 517), so a busier exchange leaves out the last cards instead of failing every
deploy at the file count. Locally: `npm ci`, then
`node scripts/build-cards.mjs --dist <folder with data/>` (`--only <address or prediction id>`
for one card, `--jobs 4` to use four cores).

The perps build has a time budget (`--budget` seconds, 9 minutes by default: four accounts are
built at a time and one takes two to three seconds from a PC, about half that on the Action's
runner; an active one with fills and candles takes more, and an older one more again, since its
funding charges are read three days at a time; the job has 15 minutes in all). Rows still being read
9.5 minutes after the build started stop and are carried over, so the file is written before the
step's 10-minute stop. The funding charges and the mPerp position fees already read are kept between
runs (`data/cache/perps-funding.json`, in GitHub's cache, never deployed): what is over 6 hours old
does not change, so a run reads only the newer windows, one or two requests an account instead of up
to 40 for the older funding and about 150 for a month of position fees (pruned to the accounts that
still exist only when the run's list is not refused). Only an account's newest 400 fills are read
for the drift (none for a market maker), and no answer is kept in memory for the whole build;
a row that fails is built once more after a pause, and an account still not built (or not reached)
keeps its newest row from an earlier snapshot no older than 7 days, marked `carried` with its own
`builtAt` (`mergeRows`); the snapshot is marked partial and counts `failed`, `skipped`, `retried`,
`carried` and `missing` (no row at all) rather than the deploy failing. Accounts are built
stalest first (`stalestFirst`: no row yet, then the oldest row), so when the budget runs out it is
the ones built last run that wait, never the same ones (the account list is newest first). A build
that would publish no rows, or 5% fewer accounts than a snapshot under 6 hours old, writes nothing
(`publishProblem`), and the deploy sends the published file out again. The same goes for an exchange that
leaves out or renames a field the figures rest on (`PERPS_FIELDS`: of a product, its price, a balance, a position):
read as 0, it would publish every account as empty, so the build stops and names the field in the run's log.
A few odd rows cost only their accounts. Every request has a 60 s
limit and is tried again on no answer, one that cannot be read, a 5xx or a 429 (after its Retry-After), the setup reads
once more after 20 s; an unreadable total volume counts as unknown, never as an inactive account;
a market whose book cannot be read is named (`booksMissing`); a candle window that fails is read
again next time instead of kept empty. Up to 5,000 positions are read per account (`posTrunc`
and a "+" on the count beyond that). The copy profile's leverage is the typical size ÷ the equity
the account traded with (its active days), none past the exchange's highest leverage, and its t
is left out when the results show no spread. The Leaderboard, Copy
trading and Home say how many rows are carried or missing, and a carried row reads "older". `/status` (**Data status**, linked from the home page's footer and from every
"stale" note) shows both snapshots' age, builder, counts and build time, plus the exchange's
round trip, maintenance flag and clock offset; the Predict builder writes a few hundred bytes to
`data/predict-status.json` for it so the page does not need the 1 MB snapshot. From its `health` the
page names the parts of the last Predict build that failed or were carried over, in words, with what
the pages go by instead (`PARTS`: every name the builder can report has an entry), says how many
predictions the exchange counts and the build has not read (`health.missing`), and how
the build's comparison with Meridian's own figures came out (`health.check`), once a snapshot carries one. Its **Exchange
configuration** card reads the exchange's own set-up: the signing domain from `/v1/rpc/config`
(the exchange contract deposits go to, Robinhood Chain 4663, the nine signed actions); the
tokens from `/v1/token` by the docs' kinds (`tokenKind`: concrete merUSD with its deposit
minimum and fees, withdrawal fee and LayerZero OFT adapter; the synthetic quote tokens, each an
mPerp's isolated margin pool backed by USD, their accounting address spelling the name; the
virtual base tokens, names only), each with the block it was added in; and the API rate limits:
this browser's budget on each host from the `RateLimit-*` headers of the last answer
(`A.rateLimits`, kept by `rawGet`; 20,000 points a window per address, Oct 21) and what each
route costs from `/v1/rate-limit/config` (`routeCost`: fixed, or a base plus a share a row).

### Privacy notes

* Fonts are self-hosted (`css/fonts.css`, `assets/fonts/`); no request goes to Google.
* The site sets no cookies and runs no analytics; favorites, paper accounts, alerts and preferences live in `localStorage`, which the browser is asked to keep (`U.keepStorage`: when something worth it is saved, once a week at most). A copy of them (*Save a copy*) is written on the visitor's own device. Leader alerts post to an ntfy topic only if one is entered.
* Visitors' browsers call Meridian's public APIs directly, so Meridian sees their IP addresses.
* An account's address in a page's address (`/account?address=0x…`) is part of the request to the site's host, Cloudflare,
  when the page is loaded; behind the `#` of the old links it stayed in the browser. No other site is told where a visitor
  comes from (`Referrer-Policy: no-referrer`).
* Snapshot commits are dated in UTC; the snapshot builder sends no identifying User-Agent.
* `js/api.js` contains the operator's Meridian referral code; remove it if the site should not be
  linkable to a Meridian account.

## Pages

Their addresses: `/`, `/dashboard`, `/account?address=0x…`, `/favorites`, `/leaderboard`, `/copytrade`, `/copytrade/sim`,
`/tax`, `/predict`, `/predict/bettors`, `/predict/bettor?address=0x…`, `/predict/questions`, `/predict/makers`,
`/predict/vig`, `/predict/p/<prediction id>` and `/status`. A copy run locally has the same ones behind a `#`
(`#/leaderboard`), and one more, the copy agent's (`#/copytrade/agent`).

* **Home** – search by wallet address (`0x…`) or subaccount UUID; ticker of the top accounts
  from the latest leaderboard snapshot; exchange stats, read again every minute (after a read that failed
  they say "as of" when, and the biggest positions how many books could not be read). Under the search: your first eight
  favorites in your own order (a mouse drags one along the line; a finger holds it, then drags;
  Shift+←/→ from the keyboard) under the names you give them (right-click or hold one: a small
  dialog, which can also unfavorite it), then up to three recent searches while there is room;
  the sections follow (Markets dashboard, Favorites, Leaderboard, …).
* **Account**
  * *Overview* – equity / balance / margin per pool (USD cross pool + one isolated pool per
    mPerp), estimated liquidation prices, chart of PnL · Volume · Balance · Equity · Funding ·
    Fees (cumulative or per bucket, 24h / 7d / 30d / all time), interval stats, and tables for
    open positions, orders & stops, fills, position history and deposits/withdrawals/conversions.
    PnL, volume, the PnL and equity charts, unrealized PnL with its P&L %, Closed PnL, TP / SL and
    the pool figures are Meridian's own (see Metric definitions), each with the site's figure in
    its tooltip. The Funding, Fees, drawdown and Sharpe tiles are the site's, on its rolling
    windows: they count funding when it is charged (open positions' unsettled funding included;
    "Funding settled" when the archive's funding history cannot be read), and their fees include
    mPerp position fees. Line charts plot each archive bucket at its end and end on the live
    figures (the PnL line, the app's running total, at the PnL tile's end); the all-time bars
    are UTC days. Auto-refresh reloads the archive series whenever a balance moves
    (a close, funding settlement, fee or transfer) and once an hour, since an account that only
    holds a position is charged funding without its balance moving. The chart, PnL and volume are
    drawn first; the Funding, drawdown and Sharpe tiles follow once the funding charges are read (a
    request per three days of the account's life, kept for the visit; only the newest are read again). The tables under it come in the order an
    account is read: what it holds now (*Open positions*, their stops in the TP / SL column), how
    its positions ended (*Positions history*), what it has waiting (*Orders & stops*); then each
    fill and each order; then funding and position fees; then the money in and out, the groups
    set apart by a thin divider and the two live tabs carrying their count. An account holding
    nothing opens on its Positions history. An *Order history* table lists every order,
    newest first (`/v1/order` unfiltered): its status, Meridian's reason for one that ended
    unfilled (`rejectedReason`, found on canceled orders too: immediate-or-cancel remainders,
    reduce-only orders that would add, not enough balance…; `reasonTxt` words the unambiguous
    ones), who placed it (`sender`: the wallet, or a linked signer by name and kind) and its
    last change; an open order's flags tooltip names the other active orders of its OCO / OTO
    group (`groupId`). The transfers table has where a withdrawal went (the wallet, or another
    chain across LayerZero: `lzDestinationEid`, `U.lzChainName`) and the blocks in the tx
    tooltip, with withdrawals still in flight above it (`/v1/token/withdraw?isActive=true`). A
    *Wallet USDe* table lists the wallet's USDe moves (`/v1/usde/transfer`): bridged in and out
    with the chains, addresses and both transactions (Ethereum ↔ Robinhood Chain so far), and
    transfers on Robinhood Chain, Meridian's exchange contract (from `/v1/rpc/config`) named.
    The "since" date's tooltip has the subaccount's created and registered blocks.
  * *Live* – WebSocket-driven positions, orders, fills and an L2 order book for any market, and a
    *Transfers & liquidations* feed: the last transfers, then the WebSocket's `TokenTransfer`
    (a deposit, withdrawal or conversion as its status changes) and `SubaccountLiquidation` (the
    positions a liquidation closed, at the mark) events.
  * *Performance* – win rate, profit factor, expectancy, Sharpe, max drawdown, trading style,
    per-market breakdown, cumulative and daily PnL charts (both end on the all-time total, live
    unrealized PnL included); funding includes the open positions' unsettled funding, fees the
    mPerp position fees.
  * *Rewards* – points per season (rank, tier, referral points and their share of its points,
    trading and referral points per epoch stacked), a *Referral program* card (Meridian's terms as
    announced: until 31 Dec 2026 a referrer gets 20% of its referees' perps fees in USDe, 20% of
    their points and USDe by their Predict weighted volume, then 10%; the days left; the address's
    referral points over every season), exchange-wide points, linked API signers. The USDe referral
    rewards are not public: the app reads `/v1/referral/summary` with the owner's wallet signature,
    so the card points the owner to Meridian's Referrals page. A *Last distribution* tile: what
    the most recent distribution added (`totalPoints` − `previousTotalPoints`, referral likewise).
    The signers table names each kind (the app's trading session, an API key), links the blocks
    they were linked and revoked in (`revokedAt`), and gives the account's quota
    (`/v1/linked-signer/quota`: 23 signers per 7 days, refreshable 336 hours before expiry, Oct 21).
    A signer's address searched, or opened as an account, is said to be one
    (`/v1/linked-signer/address/{address}`; the record does not say whose).
* **Favorites** – starred accounts with live equity, in the home page's order, with the names
  given there (a row's pencil names it too; stored in this browser only: `U.favorites`, label,
  reorder). The figures are read again every minute while the page is visible (40 accounts a minute,
  the longest unread first) and their age stands beside the title; an account whose read fails keeps its
  last figures, marked with their age. When the exchange refuses more for now or does not answer, the
  round ends there: the rest are marked too, and come first a minute later. A star set or removed in
  another tab shows at once.
  - **A copy of what a visitor entered** (`js/backup.js`): a browser may delete what the site keeps in it (Safari does
    after seven days without a visit). The card *Kept in this browser only* under the list counts what there is: favorites,
    followed leaders with the alert settings, paper copies and USDe opening lots. The lots form, the alerts card and the
    paper copy lead to it (`#/favorites?at=copy`, where it comes first).
  - *Save a copy* writes one JSON file with a version number and a line for each entry. The ntfy topic and the copy
    agent's access are never in it.
  - *Restore from a copy* checks every field (`B.fit`). An entry with one that is not what it must be is left out and named;
    a file that is no copy, is damaged or comes from a newer site is refused. Then a dialog shows for each part what the
    copy has, what is here and what would change, in one of two ways: *Add what is missing* leaves what is here as it
    is (the alert settings come from the copy only where nobody changed them); *Replace what is here* keeps what the
    copy holds and no more, but for the ntfy topic entered here. All of it is written, or nothing when the browser has no room.
  - A field added to the paper account goes into `B.PAPER` as well (a test compares the two), and one added to the
    file raises `B.VERSION` when an older page would misread it.
* **Leaderboard** – every subaccount on the exchange, ranked; sortable columns and filters for
  interval (24h/7d/30d/all; it opens on all time, by PnL: on 30d until 2026-11-10), equity,
  volume, PnL, ROI, win rate, Sharpe, max drawdown, trading
  style. PnL, volume and ROI follow the interval on Meridian's windows and are its figures (the
  site's in each cell's tooltip), Sharpe and drawdown on the site's rolling windows; equity,
  positions, win rate and trading style do not follow it. **#** is the account's rank on the whole leaderboard in the current
  sort, also while a search or filter hides other rows. A snapshot is published every 30 minutes
  by the deploy workflow; **Update** rebuilds one in your browser (some 50 API calls per account,
  five minutes or more), cached in `localStorage`; cancelling it drops the partial build and keeps
  the snapshot shown. The page starts such a build by itself only when there is no snapshot at all,
  never because the published one is old: its age shows.
  Subaccounts that never traded (the exchange's fee collector) are tagged *no trades*; the
  exchange's own subaccount 0x1598… (it took over a liquidated trader's position and is credited
  the mPerps position fees; `AN.EXCHANGE`) is tagged *exchange account*.
* **Dashboard** – all markets with live mark price, 24h change, bid/ask, funding, open interest
  (long + short, as Meridian reports it), 24h volume (traded quantity × current mark price),
  sparkline and mPerp closure windows; the volume and open-interest tiles are the column
  totals, and products and
  projected funding are re-read every minute (checked 2026-10-21 against Meridian's app at the
  same second, its market list and trade-page header: price, 24h change, 24h volume and open
  interest identical on all 13 markets, so the tiles equal the sums of its figures; its
  projected funding is the same `/v1/funding/projected-rate`, which it re-reads only every 5
  minutes (`refetchInterval`), so the two can differ in the last digit while the hour's samples
  move it; the columns' tooltips say so; a minute's read that brings nothing for 20 seconds while the
  stream goes on leaves the prices live, and open interest, funding and a volume the stream has not
  brought say *as of 12:34*, in the tiles and beside the tables' titles); a **stop map** (every account's take-profit,
  stop-loss and entry-stop orders per market as a ladder around the mark price, sized by
  notional, with the accounts behind each level; bands sum the stops within 1, 2 and 5 % of the
  mark that would sell or buy into the order book, each position once, at the exit the price
  reaches first (`AN.stopFires`, `AN.stopPressure`), and an order its position cannot reach
  is dimmed with the reason); a **liquidation map** from the same scan (every open position's
  liquidation price per market, apart from the stops: Meridian hands a liquidated position to
  its liquidator account at the bankruptcy price instead of the order book; bands of the longs
  and shorts liquidated within 1, 2 and 5 %; the liquidator's pool for each market, read from
  its balance, and the one-jump move that would cost it more than that pool, after which
  Meridian force-closes winning positions: `AN.bankruptcyPrice`, `AN.liquidatorDrain`); both
  cards stay closed until opened, and the account list is re-read on every scan. An account counts
  as checked only when its orders, positions and balances were all read (`AN.readExits`); one that
  could not be is counted in amber on both cards and keeps its levels from the scan before.
  Without a live connection (some networks block WebSockets) the prices are read over REST once a
  minute and the Markets card says from when they are. A trade shows in the tape once both its
  accounts are known, so that one of a left-out wallet never does; nothing is drawn while the tab
  is hidden.
  Since 2026-12-11 (user: "major improvements"; a ladder of one market's prices at a time showed
  neither where the money sits nor which market to look at) each card opens with tiles across
  the exchange (what would sell in a fall and buy in a rise, or the longs and shorts liquidated,
  within the map's range; the biggest level; the pool a jump drains first) and **the map**:
  every market a row on one axis, percent from its mark, a dot for the levels at each distance,
  its size their dollars (`AN.levelDots`: 80 bins across the axis; the largest dot on the map
  is 26 px). Stop map: red dots sell and green buy when the price gets there, a ring is a
  take-profit, and an order that cannot fire is left out; liquidation map: amber dots, dashed
  when a stop-loss closes the position first, and a red dashed line where a jump empties the
  liquidator's pool. Range ±5, 10, 20 or 50 % and a smallest size ($100, $1K, $10K) are the
  reader's, shared by both maps and kept while the site is open; arrows at a track's ends mean
  more beyond the range. A dot opens its accounts under its row; a market's name shows its
  totals within 1, 2 and 5 % and the ladder of all its levels beside the map (under it on a
  phone). The per-market table is folded under both (*Every market in numbers*, `UI.fold`),
  and the scan says how far it is ("210 of 522");
  live trade tape (taker/maker links to the accounts); liquidation feed; funding table (rate
  charged at the last hourly funding, projected next charge, cumulative funding per unit of
  the base asset), and under it the mPerps' *Position fees* (Meridian's docs: Position Fees):
  charged instead of funding while a market's reference market is closed (its mark-price gaps),
  every 15 minutes, longs and shorts alike, paid to the exchange. Per market: now (closed until /
  next closure), the next projected charge as the app shows it (`/v1/position-fee/projected-rate`,
  "0.0000% / 15m at 23:15"), the last weekend's applied charges added up (`/v1/position-fee`,
  as a share of a position's value and per $10K; Oct 17-19: QQQ 0.0045%, silver 0.0025%, SPY
  0.0006%, gold 0), and the product's `cumulativePositionFeeUsd` per unit; a paused funding
  cell names the next charge too. Also per mPerp: the *typical closure move*, the gap's
  `effectiveSigma` (one standard deviation of the price's return over the whole closure, the
  greater of `historicSigma` and the options-`impliedSigma`; the API says the fee is worked out
  with it; the last weekend's in its tooltip), and the initial margin open → closed
  (`openMarketInitialMargin`, `closedMarketInitialMargin`: gold 1 → 2 %, silver 2 → 4 %, SPY
  1 → 2 %, QQQ 1 → 4 %, as of Oct 21). A **Trading fees 24h** tile: each market's 24h volume ×
  its taker and maker fee (`fees24h`; the volume counts each trade once: a day's REST trades add
  up to it, and their `takerFeeUsd` to volume × 0.005 %, checked Oct 21). The Bid / Ask cell's
  tooltip has the quantity at the best bid and ask (the WebSocket Ticker's `bidAmt` / `askAmt`);
  a tape fill's notional has its fees in its tooltip (the REST history's `takerFeeUsd` /
  `makerFeeUsd`; a live fill's worked out from the rates, marked ≈). A collapsible **Market
  specs** card (closed until opened, remembered in the browser) lists every market's product
  data: max leverage, initial margin (open / closed), maintenance margin (1 ÷ 2× the product's
  `maxLeverage` field on every market, as the docs say), one side's open interest against
  `maxOpenInterestUsd` (a cap per side: `oiUse` halves `openInterest`), max position, order
  size, tick / lot, price limits, fees, funding impact size, Pyth feed id, and the listing date
  linked to its Robinhood Chain registration block with the on-chain id and engine type.
  Checked 2026-10-21 against the *Market Configuration* panel of Meridian's app (its chart's
  Details tab) for all 13 markets: leverage, initial and maintenance margins, tick, step and
  min order size agree, and the Funding table's base / clamp / max with its Base Funding,
  Funding Clamp and Max Funding. Two figures follow the app's own rules rather than the raw
  fields: the largest order is its *Max Order Size* (`AN.appMaxOrder`: 10 % of the max position's
  value, its config's `maxOrderNotionalRatio`, at the price now, to the step below, never above
  the exchange's per-order `maxQuantity`: BTC about 2.41 BTC, not 25), and the price limits run
  from the min price to one tick under the max price, which its order form does not accept
  (`AN.appPriceRange`). The
  max leverage, here and in the Markets table, is the one Meridian's app offers
  (`AN.productMargin`, as its getProductMargin, read in its code 2026-10-21): 1 ÷ the
  `openMarketInitialMargin`, rounded down (BTC 2 % → 50×, while the product's `maxLeverage` field
  says 100: the app falls back on that only without an initial margin, and an initial margin it
  cannot read makes it 1×), and for an isolated market whose `closedMarketInitialMargin` is
  higher, that one while the market is closed (QQQ 100× open, 25× closed). The account page's
  return on initial margin uses the same initial margin; the maintenance margin comes from the
  product's `maintenanceMargin`, which equals the old 1 ÷ (2 × `maxLeverage`) on every market.
* **Tax center** (`/tax?address=0x…`; the page is `js/pages/tax.js`, its parts `js/tax/*.js` under `MD.tax`) – tax
  records for one wallet: its Meridian perps subaccount and its Meridian Predict activity, for a fiscal year or any
  range of local dates, in the time zone and the reporting currency the reader picks. Everything is computed in the
  visitor's browser from the exchange's public data (GET requests only) and the published Predict snapshot. Records,
  not advice: no tax is computed, and where the rules are unsettled (funding inside a result or apart from it, the
  date a Predict result counts at, whether a deposit is a disposal, which Form 8949 box) every reading is computed
  and shown side by side, none marked as the one that applies. **MeridianDataHub is not a tax adviser**: the
  statement (`MD.tax.DISCLAIMER`, quoted under *Not a tax adviser* below) is on the page, in print and in every
  file's methodology.
  * *Using it* – an address in the picker (or **Tax** on an account page); a wallet with several subaccounts gets a
    select, and a report covers one subaccount plus the wallet's Predict wallet. Everything is in the link, so a
    shared link reproduces the report:

    | Link parameter | What it sets | Default |
    |---|---|---|
    | `address`, `sub` | wallet; subaccount when there are several | the last account viewed; its first subaccount (written into the link silently) |
    | `fy` | fiscal-year preset: `uk`, `au`, `nz`, `in`, `za`, `pk` | calendar year (left out of the link) |
    | `year` | the calendar year the fiscal year starts in | the newest year with activity (written into the link silently) |
    | `from`, `to` | a custom range of local dates, both included | none (the fiscal year) |
    | `tz` | IANA time zone | from the preset (below), written into the link silently |
    | `ccy`, `src` | report currency; `src=ecb` takes the ECB's rates for PLN or CAD | USD, or the last one chosen in this browser (the currency is written into the link silently, USD too) |
    | `pdate` | Predict date basis: `claimable`, `verdict` | claim (left out of the link) |
    | `lot`, `lscope`, `px`, `dep` | USDe lots: method, scope (`global` whenever `lot=uk`), `market` valuation, `disposal` deposit reading | none chosen (the lots are built on request) |

    The page, top to bottom: the controls (preset, year chips, custom from / to in local dates, time zone, report
    currency, rate source for PLN and CAD; every control named for screen readers by the text it shows); notices (a
    refused range, a year with no activity, a rate source stepped down); the perps card (period line in local time
    and UTC, tiles, the rate line, the trade detail's progress and checks, the balance reconciliation); *Results,
    costs and transfers*; *Gains and losses by class*; *Holdings at period start and end*; net result by month, the
    quarterly and monthly tables; *By market*; *Disposals*; *Closed positions*; *All transactions*; *Exports*;
    *Meridian Predict*; *USDe lots*; *What counts on Meridian* (notes, the disclaimer, the methodology on request);
    and a print-only *Report identity and methodology* block. A wallet with no perps subaccount gets the controls, a
    note saying so with the period and rate lines, the Predict card, the USDe lots, the holdings, an exports card
    (summary, classes, import notes, ZIP), the disclaimer and the methodology.
  * *Periods and time zones* (`tz.js`, `periods.js`) – every instant stays UTC; only its reading is local, from the
    browser's own zone data (no DST rule is hard-coded). The **Time zone** select offers UTC and every IANA zone the
    browser knows. Its default follows the preset: the browser's own zone when it belongs to that country (any
    `Australia/*` zone for Australia, Auckland or Chatham for New Zealand), else the country's zone (Europe/London,
    Australia/Sydney, Pacific/Auckland, Asia/Kolkata, Africa/Johannesburg, Asia/Karachi); the calendar year takes
    the browser's zone. A period runs from 00:00 local on its first day (the first instant of that day where a DST
    change skips midnight, as in America/Santiago) to 00:00 on the day after its last; a fiscal year still running
    ends now. Months and quarters are cut at local midnight too: a fiscal year's quarters run from its first day in
    three-month steps (UK: 6 Apr – 5 Jul, …), a custom range has calendar quarters. Years carry their country's name
    (2026/27 for the UK, Australia and India; 2027 for a year named by its end: South Africa, New Zealand,
    Pakistan), while `year=` stays the calendar year the period starts in, so old links keep working. The year list
    starts at the subaccount's creation or Meridian Predict's launch (29 Jun 2026), whichever is earlier. A `year=`
    with no activity shows the newest year with a note; a custom range that is not a real, ordered pair of days
    (2026-02-30, a start after the end) falls back to the fiscal year with a note. The period line reads like `6 Apr
    2026 00:00 Europe/London (2026-04-05 23:00 UTC) → …`.
  * *Dates and times* – fills, settlements, transfers, closes and Predict placements, claims and sales count by
    their exact instant against the local start and end, and their days and months are local dates. Event tables
    show local time (UTC in a tooltip); event files carry `Time (UTC)` and `Time (<zone>)` side by side (one column
    in UTC). The perps daily ledger keeps the exchange's UTC days. Form 8949 dates are local dates as MM/DD/YYYY.
    The tax-tool files are UTC only.
  * *Currency and rates* (`fx.js`, `scripts/build-fx.mjs`) – each amount converts at the rate of its own local date
    in the report's zone, never one rate for a period, from the source set for its currency:
    * **PLN**: NBP table A average (mid) rate of the last table published *before* the date (the convention of art.
      11a of the Polish PIT Act); the rate-date cell carries the table number (`2026-09-25 (187/A/NBP/2026)` for an
      event on Monday 28 Sep).
    * **CAD**: the Bank of Canada's daily rate (Valet `FXUSDCAD`) of that date, or of the closest preceding day it
      published one (CRA Folio S5-F4-C1 ¶1.4).
    * **Every other currency**: the ECB's euro reference rates crossed through the euro at full precision (USD→X = X
      per EUR ÷ USD per EUR; EUR = 1 ÷ USD per EUR), that date or the last ECB business day before it (weekends and
      TARGET closing days).
    * A **Rate source** select (`src=ecb`) appears for PLN and CAD only. 30 currencies: USD plus the 29 the ECB
      publishes (RON and ISK included; ISK, JPY, KRW and IDR show no decimals). PKR and EGP are not offered (no such
      rate): the page says to use the USD columns for those, and for any rule it does not implement (India's Rule
      115, the SBI telegraphic-transfer buying rate, for one).
    * **Where the rates come from.** Most central banks cannot be read from a visitor's browser (no CORS), so the
      deploy runs `node scripts/build-fx.mjs --out data/fx` (workflow step *Official exchange rates (data/fx)*,
      `continue-on-error`, so a central bank that is down never blocks a deploy): one GET of the ECB's SDMX API for
      every currency from 2026-06-01 (`EXR/D..EUR.SP00.A`, csvdata), NBP's table A for USD in pieces of at most 367
      days (with each table's number), the Bank of Canada's Valet series, and DefiLlama's daily USDe/USD price (the
      USDe lots' market valuation, not an exchange rate) in pieces of 365 days (it refuses more than 500 points; the
      page does the same when it reads DefiLlama itself); a 15 s timeout and two retries each, from fixed start
      dates so the URLs stay the same between runs. Each series is checked (real ascending dates, positive values,
      no gap over 10 days, no day-to-day move over 20 %) and a source that fails is left out with a warning while
      the others are written atomically; `data/fx/index.json` lists each file's range, URL and fetch time. `data/`
      is not committed and `/data/*` is served with `no-cache`.
    * **Fallbacks**, each named in a notice at the top: the NBP or Bank of Canada file missing, starting too late or
      older than the period needs → the ECB's rates; the ECB file missing or without the currency → frankfurter.dev
      (EUR base, the same cross); the ECB file older than the period or today needs → its newest days from
      frankfurter.dev; nothing readable → USD with a red note. The page counts a file only when it answers as JSON
      (a host may answer a missing path with a page). frankfurter answers are kept in `sessionStorage` as
      `{at, raw}`, and one that reaches today without today's rate is read again after 15 minutes with `cache:
      'no-cache'`. Locally (no `data/fx/`) the page uses frankfurter.dev, and the USDe price DefiLlama directly
      (kept for an hour). A date whose rate is not out yet (the ECB around 16:00 CET, NBP around noon in Warsaw, the
      Bank of Canada by 16:30 in Ottawa) takes the rate before until the next deploy.
    * **On the page and in the files**: the line under the tiles names the source, its rule and the zone, with the
      latest rate (the *last rate in period* for a period that has ended), and says that a change in USDe's own
      value in the report currency between receiving and spending it is not in these figures (the USDe lots compute
      it on request). Every converted CSV amount has `<name> <CCY>`, `USD→<CCY> rate` (twelve significant digits)
      and `Rate date (<source>)` beside it. Dated amounts convert at their own date (a fill, settlement or transfer
      at its own instant, a closed position at its close, never the notional at the open date; a Predict result at
      the date of the basis chosen); amounts of right now (claimable, unrealized now) at the latest rate, named in
      the tile; values at an instant (the holdings, the unrealized PnL at a past period's end) at the rate of the
      local day before it. Amounts show in cents in every currency (whole units for ISK, JPY, KRW, IDR); compact ones
      follow the USD format (B, M and K steps, whole units from 1,000).
    * **A disposal's parts at their own dates** (`fills.js` replay, as UK CG78310 and German §20 Abs. 4 S. 1 EStG
      read it, labelled a reading): its result, closing fee and notional legs convert at the disposal date (the rate
      column); its opening-fee share (each increase's fee at the date paid, shared by quantity like the USD one) and
      the funding and position fees carried into it (each settlement at its own date) at the dates they were paid;
      its nets, proceeds and cost are built from those parts (`openFeeC`, `fundingInC`, `posFeeInC`, `netC`,
      `netAllC`, `proceedsC`, `costC`), so proceeds − cost = net in both currencies. The Disposals file, the Form
      8949 report-currency columns and totals, the disposals and by-market tables and the by-class figures use them;
      the files say so in their methodology rows.
    * **Totals from the same events.** Until the trade detail is in, the perps ledger figures convert each UTC day (or
      part of a split day) whole at the rate of the local date holding its middle. Once it is in, every report-currency
      total (realized PnL, trading and position fees, funding received, paid and net, deposits, withdrawals and their
      fees; the tiles, by type, monthly, quarterly, the summary and the holdings' change in equity) is recast from the
      events, each fill, settlement and transfer at its own local date (`fills.js` `F.ledgerC`, `ledger.js`
      `L.recast`), so the figures of one file agree (the net result is the by-class total when every position opened
      and closed in the period; funding net = received − paid). A UTC day whose events of one kind do not add up to
      the exchange's ledger keeps that kind converted whole, and the Rate rule names it; the traded volume always
      converts whole; the daily ledger file gives each day's net both ways.
    * **Rates reach back to the wallet's first activity, never clamped.** The page loads rates from the wallet's
      first possible activity (the subaccount's creation or Meridian Predict's launch, whichever is first:
      `FX.fromKey`), whatever the period, since the USDe lots and the Predict record convert amounts dated before
      it. A date before the first published rate has none (`no rate (before the first published rate)`): the
      amount stays unconverted, its converted and rate cells are blank and the rate-date cell says so, the Rate notes
      name such dates, and the holdings at such an instant show "no rate" with the USD value; it never takes a later
      rate in its place. An opening USDe lot dated before it is the one exception the lots need a figure for: its
      cost's other currency is at the first published rate, and the lots card and their methodology name it.
  * *Perps ledger and reconciliation* (`ledger.js`) – the period totals come from the exchange's archive, kept per
    UTC day as running totals per margin pool. Whole UTC days come from its daily rows; each UTC day that a local
    boundary cuts (the period's start and end, local month and quarter starts: about 14 a year, none in UTC) is
    split hour by hour from its hourly rows, read from the hour before that day; a split day on which nothing moved
    is not read at all. An hour that a boundary cuts in its middle (a zone a half or quarter hour off UTC: India,
    Adelaide, Newfoundland) counts in the period it starts in, as the page says. The hours must add up to the day's
    own row, pool by pool; a day whose hours do not (or cannot be read) is kept whole on the side holding most of
    it, and named. The archive's `endTime` is inclusive, so rows at or after the end are dropped. mPerp position
    fees have no field in these rows: they are the balance change of an mPerp pool (a token that cannot be
    deposited and is some product's quote token) that no other entry explains, booked when the exchange settles them
    (at a fill of the position); the archive also lists each charge (`/v1/subaccount/position-fee`), but at most 5 hours
    to a request, so that list serves only for what is charged and not settled at a past instant (*Holdings* below); the USD pool's own residual stays a reconciliation difference instead, and an mPerp
    residual that is a credit or comes on a day without a fill is named. Opening and closing balances are the pools'
    levels at the period's instants, so the **balance reconciliation** (opening + deposits − withdrawals + result =
    closing) is exact unless the exchange changed a non-mPerp pool without an entry, which it names.
  * *Trade detail* (`load.js`) – loads on its own once the ledger figures are on screen when the period is of
    ordinary size (`load.detailSize`: at most 250 positions to replay, fills and funding charges reaching back at
    most 400 days from the period's end, a position list read whole; the largest account checked, 218 positions in
    2026, loads on its own in about 4 s). A bigger period waits: the perps card says why and offers **Load trade
    detail**, the parts that need it (the Holdings card's funding not settled at a past instant too) say it is not
    loaded yet, and an export that needs it (the summary, the ZIP, the per-fill files) starts it; the summary files
    build their holdings rows only once it is in. Once started it runs with a progress line
    (`Loading trade detail: fills n pages · positions i/N · funding j/M`, and the position fees where any are read) and **Cancel**, GET only and paced (pages
    one after another, everything else four at a time; a 429 is waited out): the positions (up to 100 pages); every
    order fill from the opening of the earliest position the period touches (opened before its end, open or changed
    since its start) to the end of the hour the period ends in (up to 500 pages, newest first: each position replays
    from its first fill, and the ledger's last hour is whole; with more fills than that, the page and every per-fill
    file name the date they reach back to, and that a shorter period can be read whole); the period's transfers and the hourly funding charges of the
    same range; `/v1/position/fill` four at a time for liquidated and deleveraged positions (their LIQUIDATION and
    DELEVERAGE fills are not order fills) and for any position whose replay does not give the exchange's totals. A
    position that went on after a past period has no totals of that moment, so it is read there too, oldest fill first and
    only as far as the period, where its replay is in doubt: the fill that opened it also closed one that does not replay,
    or a UTC day on which it has fills does not add up to the ledger (0x2f46…, 13–23 Oct 2026, 13 such positions: 4
    more requests on 428, for one of them, and 12 days that were off by $25.73 in all add up; ordinary accounts need
    none). Then the daily ledger before the period when an mPerp position opened before it, and the hourly ledger only of the UTC
    days on which two or more positions of one mPerp pool were filled. Last, for the holdings at the period's start and
    end, the position fees charged since the last fill of the mPerp positions open there, and before that those charged
    between two fills of an mPerp position on one UTC day. Kept for the tab (`MD.tax.cache`): a range
    whose last hour ended more than 5 minutes ago is reused, one still running is extended with what happened since.
    Every export that needs it waits on the same load, with its button's spinner. If it is cancelled or fails, the
    ledger figures stay, the parts that need it say so, funding falls back to each day's net, and **Load again**
    retries.
  * *Disposals* (`fills.js`) – every fill goes to its position: a sweep per market over the positions sorted by
    opening (positions on one market never overlap, except at the instant one closes and the next opens; there a
    fill closes the old one up to what it still holds and opens the new one with the rest, its fee split pro rata).
    The fills read from a position itself carry no id: each is matched to the order fill it repeats, by instant,
    market and side, the one of the same price and quantity first, and takes its id and maker flag.
    Each position is replayed from its first fill at **average entry**, the exchange's own method: an increase moves
    the average, a reduction books (exit − average) × quantity, sign flipped for a short. One **disposal** per
    reducing fill (a reduction, partial close, liquidation or auto-deleverage), on its own date: quantity, average
    entry, exit, gross (the exchange's own per-fill figure where read), the opening-fee share (the fees of the
    increases still open, shared by quantity closed) and the closing fee, net, the funding and position fees settled
    at that fill and those carried in (below), proceeds and cost (a labelled notional convention: a long's cost is
    its entry notional plus its opening-fee share, a short's proceeds its entry notional less it; proceeds − cost =
    net either way), the date acquired (the local date of the increases it is averaged over, or VARIOUS), held over
    a year, and partial, LIQ and ADL flags. **Gains** and **Losses** are the period's positive and negative gross;
    **Realized PnL** stays the ledger's figure, and the difference, if any, shows as *Realized PnL outside the
    disposals* (0.01 or more), with the UTC days that do not reconcile and what the hour a boundary cuts moves. *By
    market* comes from the disposals; *Closed positions* stays a whole-life summary per position fully closed in the
    period. FIFO or LIFO inside a position would split a result differently between periods: the page says it uses
    the exchange's average entry, and the fills file lists every fill, each result once (its column adds up to the
    disposals).
  * *Funding and position fees* (`funding.js`) – Meridian charges funding every hour and moves it into the balance
    at the position's next fill. Each hourly charge settles at the position's first fill at or after it (the close,
    when no loaded fill follows; an open position keeps its charges unsettled), so the charges between two fills
    settle as one amount, received or paid. **Received** and **paid** are the sums of those settlements, per
    position, never netted across positions or days (0x2f46…, Aug–Sep 2026: 233.89 received and 589.60 paid, where
    netting per UTC day gave 36.32 and 392.03). Each UTC day's settlements are checked against the archive's settled
    funding; a day that does not add up (unreadable or missing charges) falls back to its own net and the page says
    `n days netted per day: settlement detail unavailable`. Two lines for information, in no total: funding charged
    in the period, and the part of it settled after it (or not yet). mPerp **position fees**: each bucket's residual
    in an mPerp pool goes to that pool's fills in it. The days on which two positions of a pool were filled,
    and those the period's end, a month's start or the first position's opening cuts, are read hour by hour, so what was
    settled after the period is not in it. Where two positions still share an hour (a flip closes one and opens the next
    within seconds), the exchange's own total per position (`positionFeeAccruedUsd`) tells their parts apart, and without
    one the hour is the position's that was open when it began. Each position's sum is then that total (29 positions of 6
    accounts checked). On one day each fill settles what was charged since the position's fill before it: the exchange
    charges once a quarter hour, 0.07 to 1.5 s after it, so between two fills with a quarter hour between them, or up to
    a minute before the earlier one, the archive's list of charges is read (`load.dayFees`: 5 hours a request, at most
    120 requests, the newest days first; once more if it was read within five minutes of its end, as a charge is listed
    up to two minutes late), and the day's first fill settled the rest. The whole lives of 56 accounts with position
    fees take 166 requests, 97 of them one account's (0x2f46…, 32 days since September). Every fill of 15 of them,
    checked against all their charges, then has what it settled; shares by notional had $334 of $2,015 at the wrong fill
    (0x4dde…, 12 Dec 2026: 2.35, 1.17, 1.17 and 2.35 for 1.73, 0.55, 0 and 4.77). A day whose list was not read, or does
    not fit its fee, is shared by notional: the page says so, and the methodology on how many days. No total of the fees
    per position, day or period goes by it; the period's net *inside* does, by cents, where a position closed in parts
    crosses its edge. **Both readings, side by side**,
    neither marked as the one that applies: funding and position fees as separate items on their settlement dates (the
    tiles, the results table, the funding settlements file), or inside each disposal's result (those settled since the
    position opened, shared by quantity closed: the *Net, inside* columns).
  * *Results, costs and transfers* (`summary.js` `byType`) – each line with a **Type** that says what it is (trading
    result, funding, fee, transfer), never how it is taxed: trading gains and losses, realized PnL outside the
    disposals (only when there is any), funding received and paid, trading fees, position fees, withdrawal and
    deposit fees, deposits, withdrawals. With every amount known they add up to the balance change (deposits −
    withdrawals + net result). Below it, for information: funding charged in the period and its part settled later,
    and the opening fees on positions still open at the end (in the report currency each at the date it was paid).
  * *Gains and losses by class* (`summary.js`) – classes by the category the site files a market under
    (`AN.marketCategory`, as on the Dashboard): every cross-margin market is a crypto perp, a newly listed coin
    included; an mPerp is a commodity (XAU, XAG) or an equity-ETF one (SPY, QQQ) by its base asset; any other market
    `Other · <ticker>`.
    Per class: disposals (with a gain / with a loss), proceeds, costs, gains (the sum of the positive results),
    losses (of the negative ones) and net, in USD and the report currency (each disposal's parts at their own dates),
    and the perps total; one table per reading of funding and position fees. Each disposal counts on its own cash
    flows, not notional: credits are a positive result (and, inside, funding received), debits a negative result and
    its trading fees (and, inside, funding paid and position fees). Meridian Predict (each date basis) and the USDe
    lots (each deposit reading) are rows of their own, never summed with perps or with each other. Which box or line
    a class goes in is not said. 0x8ddb…, 2026, inside reading: commodity gains +$555.68 and losses −$180.05,
    equity-ETF −$104.60, net +$271.03.
  * *Holdings at period start and end* (`holdings.js`, card `view-holdings.js`) – what the wallet held at the
    period's start and its end (now, for a period still running), for rules that ask for values at a date. Values,
    not results: none is in Net result or any total, and the card says so.
    * **Which archive bucket**: the archive files a bucket's end level under the bucket's start and its `endTime` is
      inclusive. A UTC midnight reads the daily bucket of the day before; any other instant the hour it falls in,
      rounded up as the ledger rounds a boundary inside an hour (India's 18:30 UTC reads the bucket ending 19:00); a
      UTC day the ledger kept whole, its edge on the side the ledger put it; now, the newest hourly bucket. One
      small unrealized-PnL read per instant (`load.upnl`); a read that fails leaves that instant without equity,
      said so.
    * **Perps, per margin pool and in total**: the cash balance (the ledger's own levels at the instant, so the
      reconciliation's balances); the unrealized PnL, price only (the archive's figure); the funding charged and not
      settled (from the trade detail's charges; now, the exchange's own `fundingUsd`); the position fees accrued and
      not settled (each open mPerp position's charges since its last fill, which settled the earlier ones, read by the
      trade detail in windows of 5 hours: `load.heldFees`; now, the exchange's own `positionFeeUsd`; 0xa6b9…, 11 Oct 2026
      00:00 Berlin: $237.56 on an XAU short, what its pool settled at the next fill on 12 Oct); equity = cash +
      unrealized, and equity net of the unsettled funding and those fees (now, the account page's equity; a read that
      failed, or a position without a fill for more than 120 days, is named and the net equity there is before them); the positions open (held just before the
      instant), with size, average entry and opening date from the replay.
    * **Change in perps equity, deposits and withdrawals taken out**: equity at the end − equity at the start −
      deposits + withdrawals, price only and net of unsettled funding; in USD it equals the net result + the change
      in unrealized PnL + any balance change the ledger has no entry for (0x2f46…, 20–28 Sep 2026: −$7,507.96 =
      −$6,425.92 − $1,082.04).
    * **Meridian Predict at the instant**, at cost, from what happened before it: own predictions placed and not
      decided (stake or collateral), position tokens on undecided pick configurations at the ledger's average cost,
      results decided and not claimed (wins' payouts, voids' refunds, losses counted, tokens held to a verdict and
      not redeemed). What an open prediction is worth is not known here, and the card says so.
    * **USDe lots held**, once the lots are built: units and their cost under both deposit readings.
    * The *Open at period end* tile of a period that has ended takes the archive's unrealized PnL at the end ("price
      only, before unsettled funding and position fees · not included in Net result or Realized PnL").
    * Not here: country rate profiles, a 31 Dec 2025 step-up or prior-year value (Meridian started in 2026), marks
      per position from the oracle candles, mark-to-market worksheets.
  * *Meridian Predict* (`predict.js`, card `view-predict.js`) – the wallet's Predict wallet (the smart account the
    address owns), from the API where it answers this site, else the published snapshot (its file also brings the
    secondary market, the wallet's own redemptions, each leg's source-market resolution time and, for a big maker, a
    compact row for every prediction). Live, the claims the snapshot saw through another wallet's twin prediction,
    the source times and the payout dates are merged in from the file, so live and snapshot give the same claim-basis
    total; which winning tokens the wallet still holds comes from the API, and a payout the file does not date yet from
    the wallet's own transfers (`viewPredict.payouts`). What the record lacks is said wherever it counts, on the cards, in
    the methodology and in each file it touches, whose name then ends in `-INCOMPLETE` (`PR.gaps`): a record cut short, a
    snapshot from before the period's end, a Predict wallet that could not be looked up or whose record could not be read
    (the address's own predictions are shown then), an address with predictions of
    its own beside its Predict wallet's or one whose own record could not be read, payouts without a date of their own and results without a known claim (whatever
    goes by the claim; under the other bases that is the record and the list of what is not claimed) and transfers that
    were not read (the USDe lots).
    * **Both sides.** Every prediction the wallet is part of counts from its own side (a bet against itself is left
      out: it moves no money). As the bettor, its own stake against the maker's collateral; as the market maker, its
      collateral against the bettor's whole stake. Wagered is the wallet's own collateral, a bettor's with what a
      sponsor paid of it; tiles, tail and files are signed for its role.
    * **Sponsored stakes** (see *Sponsored stakes* in the Predict section): what a sponsor paid of a stake is no cost
      of the wallet's. Its cost, its lost stakes and its open stakes are its own part, and a win pays it the whole
      pool, so the sponsor's part of a won stake is in its winnings. A wallet that has any gets a tile (*Paid by a
      sponsor*), a column at the end of the record, two at the end of the daily ledger, two rows in the summary and one
      text (`PR.sponsorText`: on the card and in the methodology, which heads every report file) that ends by leaving
      the tax treatment to a tax adviser. Nothing changes in the report of any other wallet.
    * **Market makers.** A market maker's report adds up the predictions listed on this site and says so in the same two
      places (`PR.makerText`): its total is to be compared with the exchange's own account history before use.
    * **Date basis** (a select in the card, `pdate=`): *claim* (the default): a win or a void's refund when its payout
      arrives, a loss when its prediction is closed on-chain, as a rule by the counterparty's claim (a note says that
      this is the other side's transaction and moves none of this wallet's money). Anyone's transaction can settle a
      prediction, and the winner collects it with that one or later (on 24 Dec 2026, 107 of 285 wins were paid by a later
      one, 5 of them over a day later), so a win is dated by the transfer that paid it (`P.matchPayouts`: the protocol's
      contract pays the pots of all the wallet's predictions on a token at once, in the settling transaction or in the
      first one after it with that amount), and one whose winning tokens are still in the wallet is not collected: it
      stays out of the total, and the tile and its file say how many there are and how much there is to collect. Where
      no payout is known, as in a file from before the snapshot read them, the settling transaction's date stands in, and
      the report says for how many and how much (`PR.payoutNote`). The API does not call every prediction settled that it
      paid (0xe3a1…: two wins, 104.14 USDe): there the winner's payout dates the win and the other side's loss alike.
      Where none is known although the winning tokens are gone from the winner, who did not sell them, the result is not
      booked as claimed: the record reads *decided, claim not known*, nothing of it counts as to collect, and the report
      names it (`PR.goneNote`). Tokens held to the verdict count when this wallet redeems them
      (its own burn, from the snapshot's `rd`, and not while it still holds them; while its file has no `rd`, its own
      claim on that side, else the
      latest claim on that pick configuration by any wallet, which the card's line, its note and the methodology
      say);
      *claimable*: when Meridian settled the result (`P.decidedAt`, exact or estimated, flagged); *verdict*: when
      the source market resolved it (`P.sourceVerdictAt`, a leg without that time at its Meridian settlement,
      flagged). Sales and matched sets are booked on their own dates under every basis. A line gives the period's
      realized PnL under all three; none is marked as the one that applies. Words: *decided (settled on Meridian)*,
      *claimed (paid out)*, *source market resolved*; never a bare "settled".
    * **Tiles**: Realized PnL (with what it is made of: claimed predictions, secondary-market sales, matched sets,
      bought tokens redeemed), winnings (payout − own stake of won predictions), payouts, lost stakes, wagered,
      predictions placed and won · lost · void booked (one sold in full before the verdict is none of them), the results not claimed by the period's end with
      what there is to collect (under claim,
      those decided in the period, outside the total; under the other two, *Booked, not yet claimed*: those the
      basis books in the period, inside it, so a result resolved at the source just before the period and decided
      on Meridian in it is the previous period's under the verdict basis; each listed at its decision), the secondary
      market (sales, proceeds, purchases), and *Claimable now* / *In open positions* (live) or *Open stakes now* at
      cost (snapshot). Winnings − lost stakes + ledger gains + ledger losses = realized PnL, in USD and the report
      currency. A monthly table by local month follows. In 2026 on the claim basis: 0xc1ce… +$36.78 (19 Koinly rows,
      the record and the secondary-market file adding up to it); 0xba3b…, which only buys tokens (0 predictions, 81
      purchases), +$743.12, all of it in the secondary-market file and read as *bought position tokens redeemed*;
      0x79cb…, a maker with 5,690 predictions, +$14,465.09 from its compact rows.
    * **Big makers**: a wallet file keeps the newest 600 predictions (and older ones on pick configurations it
      traded, and every older one still open); its `rows` hold one compact row for every prediction, so the period
      figures stay whole, and only the per-prediction record is limited to the loaded predictions. Where one of the
      period is not among them (`PR.unlisted`: placed, decided, resolved or claimed in it, or open at its end; of several
      alike in second, side and stake the one whose dates no loaded one has) an amber note and that file say how many,
      and its name ends in `-INCOMPLETE`; a period whose predictions are all loaded has a whole record and no note.
      Without rows the figures are incomplete, said on the card and in every Predict file.
      Live, the second in which the API's newest 1,000 end is the file's too: that list can stop in the middle of it.
  * *USDe lots* (`lots.js`, card `view-lots.js`; on request, after the Predict card) – perps balances are
    MeridianUSD, which the exchange mints 1:1 when USDe is deposited and burns when it is withdrawn; Predict settles
    in USDe. If the reader's rules treat USDe as a cryptoasset rather than money, spending it can itself give a gain
    or loss in the report currency, and receiving it is an acquisition at its value. The card says so in those words
    (a reading, not a statement of the law) and computes that part, for Meridian activity and the opening lots
    entered only.
    * **Choices, none preselected**: a method (FIFO; LIFO; a moving average, holding periods counted first in, first
      out; UK pooling: same local day first (s105), then the next 30 days, earliest first (s106A), then the s104
      pool) and a scope (per pool: each margin pool, the Predict wallet and the wallet outside Meridian apart; per
      wallet: the subaccount's pools together; or one pool for everything this report sees; a wallet's other
      subaccounts have lots of their own in their own reports, which the card and the lots' methodology say); the card
      says the choice is the reader's and recommends none. UK pooling runs with one pool for everything only (`lots.scopesFor`): the page reads the
      s104 pool as one per person for each asset, not one per wallet or margin pool, so with it the other scopes are
      greyed out, a link asking for one of them gets one pool, and the card, the lots' methodology and the files say
      so. Valuation: at par (1 USDe = 1 USD, first) or at market (DefiLlama's daily USDe/USD price at 00:00 UTC of
      each local date), then in the report currency at the local date's rate.
    * **Events** (`lots.usdeEvents`): perps, in the pool of each market's quote token: the gross of every disposal
      fill, every fill's fee, each funding and position-fee settlement and transfer fee; deposits, withdrawals and
      conversions as moves. Predict (`predict.cash`), in the Predict wallet: every placement's stake or collateral
      out, a win's payout and a void's refund in when they arrive, token sales in and purchases out,
      tokens held to the verdict in when this wallet redeems them (as the claim basis dates them); a loss pays nothing, and what is
      decided and not claimed is not USDe yet. What was sent to the Predict wallet or out of it (`cash` in its file, as last
      read by the snapshot, without the payments of its token trades, which are in the trades: same transaction) moves
      units from and to the wallet outside Meridian; a transfer to someone else cannot be told from one to a wallet of
      the reader's own, which the card and the lots' methodology say. With them the flows are compared with the
      wallet's last recorded balance (`cash.bh`): more than 1 USDe apart is a gap, named like the others (a payout or a
      transfer the snapshot lacks, or money that the protocol's own contracts moved, a market maker's vault for example,
      which the API leaves out of the list). The exchange records a balance some time after it was one, so the flows agree
      with it when they stood there at any moment of the six hours before. Each perps pool's events must add up to the exchange's balance of it
      at the end of the last whole UTC day (a fill between two reads is no gap), which the card states. A pool that is
      off by a cent or more, a position whose fills do not reproduce the exchange's totals and anything not read are
      named on the card and in both files, whose names then end in `-INCOMPLETE`.
    * **Both readings of deposits and withdrawals**, side by side: as transfers (lots move in and out, no gain), or
      wrapping as a disposal plus an acquisition at its value. Conversions between pools move no token on chain (the
      pools are internal balances of the same MeridianUSD), and a transfer of the Predict wallet moves the same USDe, so the
      lots read both as moves under both readings and in every scope, never as disposals:
      their units keep their lots, acquisition dates and cost (in the per-pool scope
      they move to the other pool; elsewhere both pools share one set of lots). The card, the info card and the
      lots' methodology (`Conversions between pools`) state this as the page's reading.
    * **Opening lots**: USDe acquired before it reached Meridian (where held: outside Meridian or in the Predict
      wallet; date; units; total cost in the report currency or USD), entered in the card and kept in this browser
      only (`localStorage` `md.tax.lots.<address>`, never sent anywhere); the form says that a browser may delete them, and
      leads to *Save a copy* on the Favorites page. One entered as in the Predict wallet waits outside
      Meridian for the transfer that brings it in, where all of that wallet's transfers are known (it would count twice).
      What they do not cover enters at its value
      and is said so.
    * **Results**: the fact line `USDe disposed of in the period: yes/no (N fee payments, M other)` (deposits and
      withdrawals counted apart, conversions not at all), for the US Form 1040 digital-asset question and stated
      as a fact of Meridian activity, never as its answer: on the card, as a row right after the period in the
      lots' methodology rows that head both lots files (`lots.factRow`), and in the summary file before the USDe
      lots rows; the period's disposals, proceeds, cost, gains and losses under both readings; per fiscal year and
      scope; every disposal with the rule that matched it, the dates acquired and days held; what is held at the
      end. A disposal or move that finds fewer units in its scope's lots than its flows put there is costed at its
      value and named as a gap in the matching, not in the data (data that starts late is the 'not covered' note).
      With UK pooling the events are read to 30 days after the period, and until those days have passed a disposal
      its own day does not cover whole is marked provisional. The whole history is read once (`load.lifetime`, with
      the same progress, Cancel, pacing and cache); its fills and transfers go through `load.span`, which reuses
      what the period's trade detail read (done or still running) and reads only the months outside it, with the
      request cache on every closed part. The engine uses heaps and pointers only.
  * *Exports* (`exports.js`, one registry for the buttons, the ZIP and the exports card's text) – each file is one
    of the site's own **reports** (the report's methodology as key, value rows, a blank line, then its tables; with
    a byte-order mark, so a spreadsheet reads UTF-8) or a tax tool's **import file** (exactly the tool's header as
    its first row and nothing else, no byte-order mark; its methodology is in **Import notes (methodology.txt)** and
    the ZIP). A file that cannot be whole (truncated reads, unreadable charges, a position or UTC day that does not
    reconcile, a day as a daily total, an incomplete Predict file) ends in `-INCOMPLETE`; a report says why in its
    `Completeness` row, a tool file in the download's notice (about 6 s, a polite live region) and the import notes.
    In another currency, "+ CCY" below means each amount also as `<name> <CCY>` with `USD→<CCY> rate` and the rate
    date, at the row's own date. Files are named `meridian-<kind>-<wallet>[-sub-<subaccount>][-<CCY>]-<from>_<to>`
    (the subaccount, the last six characters of its id, when the wallet has several; the currency when not USD). The
    reports can be written with semicolons and decimal commas instead (the page's CSV select, kept in this browser),
    which Excel opens in columns where the list separator is a semicolon (Germany, Poland, France…); the tool files
    always use commas, as the tools read them.

    | File | Kind | One row per | Columns |
    |---|---|---|---|
    | Summary | report | period | the period (local and UTC); every perps total (net result, realized PnL, gains, losses, disposals, fees, position fees, transfer fees, funding received, paid and net, funding charged and settled later, deposits, withdrawals, volume, opening and closing balance, closed / winning / losing positions, liquidation and ADL disposals, held over a year, open positions, reconciliation difference); the holdings at both instants; Predict realized PnL under every basis, its gross split under the report's basis (winnings, payouts of won predictions, lost stakes, void refunds, ledger gains, ledger losses, wagered; winnings − lost stakes + ledger gains + ledger losses = its realized row) and, per basis, the results not claimed by the end (decided in the period under claim, booked in it under the others); the USDe lots' Form 1040 fact line (USDe disposed of in the period: yes/no, Meridian activity only, a fact and not an answer) and their totals under both readings (or "not computed"); then the classes, perps by month and by quarter, Predict by month (realized PnL, winnings, payouts, lost stakes, ledger gains and losses, wagered; USD + CCY) |
    | Gains and losses by class | report | class × reading | section, class, reading or date basis, disposals (with a gain / a loss), proceeds, costs, gains, losses, net (USD + CCY) |
    | Disposals | report | reducing fill | position, market, class, side, fill no., times, quantity, average entry, exit, entry and exit notional, gross, opening-fee share, closing fee, net (separate), funding and position fees settled at the fill and carried in, net (inside), proceeds and cost (notional convention), date acquired, held over a year, partial, liquidation, ADL, position ID (+ CCY: gross at the disposal date; the opening-fee share, closing fee and the funding and position fees carried in each at the date paid; nets, proceeds and cost built from those parts) |
    | Funding settlements | report | position × settlement | status (settled; netted per UTC day; charged, not settled by the period end), settled time, UTC day, market, side, position, charged from / to, hourly charges, received, paid (+ CCY) |
    | Form 8949 statement | report | disposal | for the reading that reports each perp disposal as a capital gain or loss on Form 8949 and Schedule D (the IRS has issued no guidance on perpetual futures, and other readings, a swap / notional principal contract or a trader's mark-to-market election, report them elsewhere): Part (I / II by the anniversary rule, with Rev. Rul. 66-7 at a month's end, from the last increase), the box if a digital asset (I, L) and if not (C, F) side by side, (a) to (h) with MM/DD/YYYY dates, funding and position fees inside and (h) under that reading, time sold (UTC) (+ CCY for (d), (e), (h), built from the parts at their own dates); then totals per Part under both readings (Schedule D lines 3 and 10), the Exception 2 summary rows (code M) and a check against the ledger |
    | Closed positions | report | position | closed and opened times, market, side, size, average entry and exit, entry and exit notional, realized PnL, trading and position fees, funding (net, received, paid), net, held hours, held more than a year, liquidated, deleveraged, ID (+ CCY at the close date); each row the position's whole-life result dated at the final close (PnL, fees and funding of earlier partial closes included, before the period too), which its own methodology row says: not the period's figure, which is in Disposals and Form 8949 |
    | Daily ledger | report | UTC day (a split day in parts) | date, part, realized PnL, trading fees, funding (net, received, paid, detail), net, position fees, deposits, withdrawals, transfer fees, volume, balance at end (+ CCY for the net at the rate of the day's middle, and the net as the totals have it, each event at its own local date); from the first day with a balance or any flow |
    | All transactions | report | event | times, type (fill, funding, position fee, transfer, close), what, cash effect, fee, notional, realized PnL (+ CCY for the cash effect), detail, tx, ID; oldest first; the cash effects add up to the balance change |
    | Fills (trades) | report | fill | times, market, side, order type, quantity, price, notional, fee, realized PnL, maker, reduce only, position, order and fill IDs (liquidation and ADL fills included; no CCY) |
    | Deposits, withdrawals & conversions | report | transfer | times, type, token, to token, amount, fee, status, initiated and finalized tx, ID (token units) |
    | Perps: Koinly universal CSV | tool | event | `Date, Sent Amount, Sent Currency, Received Amount, Received Currency, Fee Amount, Fee Currency, Net Worth Amount, Net Worth Currency, Tag, Description, TxHash` |
    | Perps: CoinTracking CSV | tool | event | `Type, Buy Amount, Buy Cur., Sell Amount, Sell Cur., Fee, Fee Cur., Exchange, Trade-Group, Comment, Date` |
    | Predict daily ledger | report | local day | date, basis, realized PnL, winnings, payouts, lost stakes, void refunds, ledger gains and losses, secondary market, cumulative in the period (the last row is the tile), wagered, placed, won / lost / void booked, token positions held to the verdict (+ CCY) |
    | Predict record (all statuses) | report | prediction | side, placed, decided (exact or estimated), source resolved (flag), claimed, by whom and by what it is dated (the payout, or the transaction that closed it on-chain), booked, basis, status at the period end (open, decided not claimed, decided claim not known, claimed, sold; a traded prediction's from its tokens, as its booked date: tokens redeemed, decided redemption not confirmed (dated by another wallet's claim), decided tokens not redeemed), picks, legs, category, own and counterparty collateral, odds, result, share held, payout, cost, net, where its PnL is booked, whether in the period's total, the net at each of the three dates (+ CCY each), prediction and pick configuration IDs, placement and claim tx |
    | Predict secondary market | report | trade, set or held position | times, kind (bought, sold, held to verdict, both sides held), dated by, prediction, side, counterparty, tokens, price, amount, average cost, realized PnL (+ CCY), IDs, tx; no total rows |
    | Predict decided, not claimed (*booked, not yet claimed* under the other bases: what the basis books in the period) | report | result | decided (exact or estimated), booked (the other bases), placed, picks, source, side, tokens, cost, claimable, result, PnL at the decision (+ CCY), claimed after the period, whether in the period's total, basis, ID |
    | Predict · Koinly universal CSV, Predict · CoinTracking CSV | tool | result, sale or set | the tools' headers as above |
    | Holdings at period start and end | report | value × instant | instant, times, item, detail, count, USD, CCY with the rate of the local day before, note; the positions open at each instant; the change in equity and what it is made of |
    | USDe disposals (lots) | report | disposal | times, scope, held at, kind, what, units, proceeds, cost, gain or loss (+ CCY), matched by, acquired, holding days, held over a year, units without a lot, provisional (UK), reading, ID, tx; the matched pieces; per fiscal year and scope under both readings; the pools at the end |
    | USDe flows | report | unit movement | times, in period, direction, held at, moved to, kind, what, units, USD per USDe, value (+ CCY), source, ID, tx; from the account's first event to the period end |

    * **The tax-tool files** are built from events, not daily totals: times in UTC as `YYYY-MM-DD HH:mm:ss` (import
      as UTC), oldest first, a deposit before results at the same instant, amounts in USDe. Perps Koinly: `realized
      gain` per disposal fill (Received for a gain, Sent for a loss, its closing fee as Fee Amount), `futures fee`
      for the fee of a fill that closes nothing and each position-fee settlement, `funding fee` per funding
      settlement, `other fee` for a transfer fee on its own; deposits (Received, net of the deposit fee, no TxHash:
      a deposit's finalized transaction is the exchange's relayer transaction, which Koinly would not match) and
      withdrawals (Sent, the fee as Fee Amount, the payout transaction as TxHash) untagged; conversions left out.
      Perps CoinTracking: `Derivatives / Futures Profit` or `Loss` per disposal fill with its fee, `Margin Fee` for
      other fill fees and position fees, funding as `Other Income` / `Other Fee` in Trade-Group `Funding Rate`,
      `Deposit`, `Withdrawal`, `Other Fee`. Each kind is checked UTC day by UTC day against the ledger; a day that
      does not add up (or every day without the trade detail) is that day's ledger total stamped 10:00 UTC (which
      keeps its date from UTC−10 to UTC+13), and the file says so. Rows a tool would skip as exact duplicates are
      merged, amounts added. Predict Koinly and CoinTracking: one row per result booked under the card's basis, sale
      and matched set (`realized gain`; `Derivatives / Futures Profit|Loss` in Trade-Group `Predict`), the wallet's
      payout transaction or the trade's as TxHash, adding up to the Realized PnL tile. The perps and Predict
      files are separate, so importing both counts nothing twice. Neither file has been test-imported into either
      tool: whether CoinTracking reads these column names and how either tool treats each type could not be checked
      without an account.
    * **Form 8949 statement**: built for one reading, labelled as such on its button and in its methodology row:
      each perp disposal reported as a capital gain or loss on Form 8949 and Schedule D. The IRS has issued no
      guidance on perpetual futures, and other readings (a swap / notional principal contract, a trader's
      mark-to-market election) report them elsewhere. Part II only when the last increase a disposal is averaged
      over is more than a year old (stricter than counting from the position's opening, and said in the file), the
      anniversary read with Rev. Rul. 66-7 at a month's end (below). (d) and (e) follow the notional convention with
      fees inside (there is no Form 1099), so (f) and (g) are blank; (b) is VARIOUS where the increases fall on different local dates; the check row sets
      Σ(h) against the ledger's realized PnL − trading fees, item by item (realized PnL outside the disposals, fees
      of fills in an hour a boundary cuts, fees of fills in no disposal, opening fees carried in and still open),
      and is 0 on every account checked. No code E or aggregated mode, no TurboTax file (its gains columns could not
      be confirmed), no Predict rows (their classification is unsettled), no loss limit.
    * **The exports card** says, from the registry, which files add the report currency beside each amount, which
      add only the net, which have none, and which are per event, per UTC day, per position or period totals.
  * *Methodology, import notes and the ZIP* (`methodology.js`, `zip.js`) – one record per report, as key, value
    rows: report, disclaimer, wallet, subaccount (its ID), the wallet's other subaccounts (their IDs: each has a report
    of its own, and Meridian Predict, which belongs to the wallet, is the same in all of them), Predict wallet, report link, period (local and the
    exact UTC instants), fiscal year, time zone, report currency, rate source, rate rule (with the holiday rule and
    the date convention), latest rate and rate notes, how times count, USDe valuation, perps disposals, perps fees,
    proceeds and costs, funding and position fees (both readings), holding period, Meridian Predict (the basis used
    and the others computed beside it) and its data (snapshot build time or live), USDe lots (method, scope,
    readings, opening lots, or not computed), the tax-tool files, data sources, completeness (truncations, failed
    checks, netted or daily days, an incomplete Predict file), generated (UTC) and site version. A file's own rows
    join it (the holdings' and the lots' describe rows, the classes' and Form 8949's notes: a new key before Data
    sources, except the lots' Form 1040 fact line, right after Time zone) and its `Completeness` row is its own. It is shown on screen (*Methodology of this report*, under the notes), printed, written first in
    every report file, and in the ZIP. **Import notes (methodology.txt)** (perps exports card and Predict card)
    holds the record, each tool file with what it misses, and the tools' notes (headers, tags, UTC, daily rows).
    **Download everything (ZIP)** (stored entries, UTF-8 names, CRC-32, no dependency) waits for the trade detail,
    the holdings' reads and the Predict data, and holds every file of the report (the summary and classes, every
    perps file the trade detail allows, the Predict files under the card's basis, the holdings, the USDe lots once
    built), each named as its own download, plus methodology.txt (the record, the files and what each misses, what
    was not included and why, the tool notes) and methodology.json (the same as data).
  * *Print and phone* – **Print / PDF** prints the whole report: the identity line at the top (the full wallet, the
    subaccount's ID, the Predict wallet, the period in its zone with the exact UTC instants, the time it
    was generated), the balance reconciliation open, every row of the disposals, closed-positions and transactions
    tables (above 2,000 disposals the per-position-per-local-day view, with a note; the USDe lots the newest 2,000),
    the Predict card with its addresses in full and the basis in force, *Not computed for this report* for lots not
    built, the disclaimer in every card that prints on its own, and the *Report identity and methodology* block.
    Tables print at 9px with text cells wrapping and amounts on one line, so every table fits an A4 page; controls,
    buttons and the definitions link are left out. On a phone (`max-width: 720px`, screens only) the results,
    reconciliation, quarterly, class and holdings tables wrap their text and keep amounts on one line; the class
    tables (*Gains and losses by class* and its *Other sections*) fold Proceeds and Costs into a line under the
    name, so Disposals, Gains, Losses and Net stay in view; wider tables scroll sideways. Every export button shows a
    spinner while its file is built and a toast (*Export failed: …*) if building it throws.
  * *Conventions* (each named in the methodology) – a disposal is a reducing fill, booked against the position's
    average entry (the exchange's method), its trading fees inside its result; each position is its own lot.
    Proceeds and costs follow the notional convention in the disposals and Form 8949, and cash flows in the classes.
    Held over a year: sold on or after the day after the acquisition's anniversary in local dates (29 Feb's
    anniversary is 28 Feb), from the last increase a disposal is averaged over. Form 8949's Part also follows the
    IRS's month-end ruling (Rev. Rul. 66-7: an asset acquired on the last day of a month is held more than six
    months only from the first day of the seventh month after; read here for one year, the 13th): an increase on
    28 Feb 2027 sold on 29 Feb 2028 is Part I there and held over a year elsewhere (`tz.heldOverYear(…, 'us')`).
    The flag on screen is a neutral *held > 1 yr* chip, left out of a UK report; the files keep the column in every
    report. Funding and position fees are
    computed both ways. Amounts are USDe at 1 USD unless the USDe lots value them at market; the report currency is
    the rate of each amount's local date; values at an instant use the local day before. Daily rows in tool files
    sit at 10:00 UTC. An hour that a boundary cuts in its middle belongs to the period it starts in, in the ledger;
    events count by their exact instant, and the page shows what that hour moves.
  * *Checks the page runs*, each said where it fails: the balance reconciliation per pool; each UTC day's disposals
    against the archive's realized PnL; each position's replay against the exchange's quantities, notional and
    realized PnL (re-read from its own fills when it fails); each UTC day's funding settlements against the
    archive's settled funding; each UTC day's position fees against the mPerp residual; the transactions' cash
    effects against the balance change; Form 8949's Σ(h) against the ledger, item by item; the tax-tool files per
    UTC day and kind; the hours of a split day against its daily row; each perps pool's USDe events against its
    balance; the Predict record plus the secondary market against the Realized PnL tile. The tests and the
    end-to-end check below also hold each closed position's settlements against the exchange's `fundingAccruedUsd`
    and its position fees against `positionFeeAccruedUsd`.
  * *Verified end to end* (3 Oct 2026, GET only, Predict from the published snapshot; the harnesses are not part of
    the repository) – perps: 0x8ddb… (mPerp position fees), 0x7c75…, 0x8003… (liquidated), 0x2f46… (market maker,
    funding) and 0x5853… (with Predict wallet 0x0fbf…), each in UTC, Europe/London, Australia/Sydney and
    Asia/Kolkata, for the fiscal year and for 15–27 Sep 2026, in USD, EUR, PLN (NBP and ECB) and CAD (Bank of Canada
    and ECB): 240 reports, 18,748 checks, all passing (reconciliation exact; disposals = the archive per UTC day;
    funding per settlement and per position; position fees per day and per position; every tile against its file;
    every file parsed back as a spreadsheet reads it; tool headers exact; every ZIP read back with zlib's CRC-32).
    Predict: 0xc1ce…, 0x79cb… (maker), 0xba3b… (buyer), 0x7ff8…, 0x0fbf… and 0x0dc6… in the same zones and
    currencies under all three bases (4,879 checks), and every snapshot wallet × preset × year × basis (742 wallets,
    20,034 runs): the record plus the secondary market = the tile (for a big maker, the loaded predictions' part),
    the Koinly file = the tile, the gross split identity. 0x0fbf…, UK 2026/27: 73 results (52 won, 20 lost, 1 sale)
    adding up to −76.407197 = the tile, in 72 Koinly rows (two exact duplicates merged). 0x7ff8…: five losses
    decided 30 Sep 2026 22:19 UTC and claimed by the counterparty on 1 Oct are Q3 under *claimable* and *verdict*,
    Q4 under *claim*, and listed in Q3's decided-not-claimed. 0x0dc6…: a $2 loss claimed 30 Jun 2026 19:51 UTC is in
    Sydney's and Karachi's 2026/27 (2027) year. USDe lots on seven wallets, every method, scope, reading and
    valuation: 3,970 checks, every perps pool's events = the exchange's balance. The largest account (0x2f46…: 1,979
    fills, 218 positions, 2,028 hourly charges in 2026) loads its trade detail in about 4 s with 28 GETs and
    progress at least every second, then 12 ms of work; 44,050 synthetic fills with 90,046 charges take 0.4 s, every
    perps file 1.2 s (26 M characters), four lot methods over 85,000 USDe events 2 s. The page renders without a
    script error. Fixed by this check: a period ending inside an hour (India) now reads its fills, charges and
    transfers to the end of that hour, so its last UTC day reconciles (and the tab keeps it open until that hour is
    over); the holdings at a period end inside a UTC day now take the pools' levels at that instant, not at the
    day's end; and `js/dev/sim-tax.js` now keeps one position per market at a time and answers for its own position
    fills and funding charges, so its report reconciles and nothing about it is sent to the exchange.
  * *Out of scope*, on purpose:
    * computing tax: tax due, rates, deductions, allowances or loss limits (the US capital-loss limit, the UK annual
      exempt amount, a gambling-loss cap and the like): the page gives gross gains, gross losses and counts;
    * choosing a treatment where the law is unsettled: how a perpetual is classified, funding inside or outside a
      result and at settlement or accrual, the regime and the date of a Predict result, deposits as disposals, USDe
      as money or a cryptoasset, which SA108 or Form 8949 box: every reading is computed and shown side by side,
      none marked as correct;
    * trader, business or professional status, and elections (mark-to-market, a lot method required per wallet): the
      page shows the facts and lets the reader pick a method, recommending none;
    * anything needing holdings or activity outside Meridian beyond the opening lots entered on the page: a pool
      over a whole holding (UK s104, Canada's ACB, Sweden's average, France's portfolio value), wash sales or
      straddles against positions elsewhere, total wealth; the USDe flows file serves tools that keep a whole
      portfolio;
    * residency, part-year residency, state conformity, connected persons, joint or household filing;
    * filing or submitting returns, signing forms or certifying figures;
    * classifying Meridian or Sapience (reporting provider, licensed venue, a foreign account for any return);
    * a counterparty's residence or the country of source of a result;
    * when a claimable win counts as received: the decided, claimable and claimed dates are given instead;
    * certifying a USDe price or an official rate where the law names none: the source and the rate date are on
      every row;
    * pending or future legislation.
  * *Not built*, deferred by the plan with its reasons:
    * specific identification of USDe lots: it needs an identification made at the time of each disposal, which a
      records page cannot make after the fact (offering it afterwards could give records that do not meet the rules
      that allow it); FIFO, LIFO, the moving average and UK pooling are built and the reader picks one;
    * the other official rate sources (the Bank of England's XUDLUSS, HMRC's monthly rates, the Riksbank, Norges
      Bank, Danmarks Nationalbank, the ESTV, the RBA, the RBNZ, the SARB, the SBP, India's Rule 115 SBI TT buying
      rate) and the monthly-average and year-end conventions: no rule checked requires them, SBI publishes no API,
      and each is a few lines in `scripts/build-fx.mjs` and `fx.SOURCES`; until then the USD columns serve;
    * an India Schedule VDA file: the Disposals file already has the acquisition and transfer dates, cost,
      consideration and gains and losses listed apart, and the form under the 2025 Act is unverified;
    * a Hong Kong fiscal-year preset: a custom range covers it;
    * an Australian 12-month CGT flag: *held over a year* (the disposals' column and the chip) covers the fact;
    * a TurboTax file: its column list could not be confirmed.
  * *Not a tax adviser* – `MD.tax.DISCLAIMER`, verbatim: "MeridianDataHub is not a tax adviser. These are records,
    not tax advice: the rules for perpetual futures, funding and prediction markets differ by country, and no tax is
    computed here. Use these records with a professional or a tax tool." It is in the notes card, on a wallet with
    no perps subaccount, in the USDe lots and Holdings cards (each prints on its own), in the printed methodology
    block, in every report file's methodology rows, in methodology.txt and methodology.json and in the import notes.
    The header chip reads *records · not advice*. Where a text speaks of a treatment it is a reading ("if your rules
    treat USDe as a cryptoasset …"), and a test scans the page, the tax modules, the definitions and this README for
    a treatment stated as fact.
  * *Code and tests* – `js/pages/tax.js` keeps the picker, the period and currency controls, the layout, the notes,
    the methodology on screen and in print, the summary files, the ZIP and the import notes; the cards are
    `view-perps.js`, `view-predict.js`, `view-holdings.js` and `view-lots.js`; every other module is pure (no DOM,
    no network) except `load.js`, `fx.load` / `fx.usde` and `ui.js`, so the tests load them in Node (see *Tests*
    above). `js/dev/sim-tax.js` (not loaded by the site) fakes a busy two-year account whose daily and hourly ledger
    is built from the same events, one position per market at a time, with its own position fills and no hourly
    funding charges (funding nets per UTC day), answering for its own account without calling the exchange:
    `MDSim.install()` in the console, then open `#/tax?address=<its address>`; the report reconciles, every UTC day
    and every position.
* **Predict section** (Meridian's prediction markets, powered by Sapience; separate sidebar group):
  * *Overview* – exchange-wide totals, wagered and count per UTC day, a live prediction tape,
    category and single-vs-combo breakdowns, market makers, secondary-market trades.
    A **Competitions** card (`snap.competitions`, from the API's `competitions` and each one's
    `competition(slug) { eligibleConditionIds leaderboard }`): Meridian's contests, the running ones
    and then the upcoming (a button for each when there are more), each with its window, prizes by
    place (NFL Week 4: 200 / 75 / 50, then 25 down to the 10th, USDe), its conditions as the app
    words them on the competition's page (*2+ legs · Stake ≥ $10 · Entered & settled in-window ·
    Held until settlement · Resolves as a win*: `minLegs`, `minStake`, `rankBy`,
    `disqualifyEarlySales`), the matches, groups and questions it names (none named: every
    question, the app's *All markets*, as in the *Monthly Combo Competition* of 30 October to
    1 December), its standings (place, bettor, legs, stake, multiplier, payout, the prize; the
    first 25; the legs from the snapshot's predictions, the standings do not carry them) and a link
    to its page on the app. A prediction not settled yet (the standing's `pending`) counts only if
    it wins: as in the app, it is left out of the standings and the entries, and a running
    competition lists such predictions under *Show pending*, marked *Pending* (the snapshot keeps
    the first 25 of all and the first 25 settled, `pe` on a pending one, `pending` their count).
    The ended competitions, the latest first, are in a *Past competitions* card under it that stays
    closed on every visit until opened (2026-10-30). When a build cannot read a competition's
    standings it keeps the last ones read, with when (`asOf`, shown in amber), or says the
    standings could not be read (`standingsUnread`), never "0 entries". An entry opens its
    prediction in the dialog the tape and the big wins open (from the snapshot's slip files,
    `findPrediction`). With them, Meridian's monthly *Predict Leaderboard*
    of July to September, which the app works out from the predictions rather than the API and
    still shows (its competitions page lists the last cycle as *Monthly Competition*, its
    `/predict/leaderboard?cycle=N` steps through all four): cycles from 1 July 16:00 UTC, three
    of three weeks (to 22 July, 12 August, 3 September), then to 30 September; a winning prediction
    of 2+ legs and a stake of 25 or more, placed and settled in the cycle (the API's own
    settlement, not one paid by a claim on its token), not on the app's blocklist of 13
    predictions, whose bettor sold none of its tokens before the settlement; each wallet's best
    multiplier, $5,000 for the first ten plus a token bonus (50,000 $cashcat, 150,000 PONS,
    25,000 $cashcat, 50 HOOD). The builder computes them (`legacyCompetitions`); checked on
    2026-10-21 against the app's four boards (37, 34, 44 and 37 entries; the first 25 of each,
    all the snapshot keeps, in the same places with the same legs, stakes and multipliers).
    Everything on it comes from one snapshot: a newer one published while the page is open is
    offered in the tape's header (*newer snapshot published · show it*) rather than mixed in,
    and the snapshot's age line keeps counting. Where the aggregate has no secondary-market
    trades (the browser build, a failed trades fetch), the tiles and notes that would count
    them say they are not counted.
    **Big wins** sits beside the tape (stacked when the page is narrower than about 1240 px). It
    lists every bettor win whose net PnL (payout − the bettor's own stake) is above $500 (`P.BIG_WIN`), counted
    at the verdict, claimed or not. For a bettor who traded its position tokens, the net PnL is
    its own result, sale included, so a win sold for little is not one.
    - *Row.* Each row shows the stake, the multiplier (payout ÷ stake) and the PnL (payout −
      its own stake). The payout itself is in the prediction's dialog.
    - *Sorting.* Latest settlement first by default, or by PnL or multiplier. A row's time is
      when the win was settled (decided), never when its payout was claimed, which can be weeks
      later: 0x4a72… settled Sep 13 and was claimed Sep 29. A win settled but not claimed yet is
      listed all the same, with no mark of its own. The
      tooltip has the verdict (*Decided*), the on-chain settle with whether the payout is claimed,
      and the placement time. The same rule holds across the site:
      a result is dated at its settlement.
    - *Settlement time.* When the win settled on Meridian: its last leg's `condition.settledAt`
      (`P.legVerdictAt`), stored as `da` on every decided record (see *Settled vs claimed*
      below).
      - Older records without leg times fall back to Polymarket's resolution time, which the
        builder looked up once for big wins and cached in the price cache (`resolved`), then to
        the listed end, never after the claim.
      - A leg's listed end can be a day late: a price question about Sep 28 is listed to end on
        the 29th.
    - *Sold positions.* A bettor who sold its position tokens before the verdict does not collect
      the payout.
      - A win it sold for less than $500 of its own result is left out. One partly sold is
        marked *x% sold*, and its PnL is the bettor's own result, the sale included (`h` and `lp`
        from its token ledger).
    - *Snapshot.* The snapshot carries the list as `agg.bigWins` (slim records with every leg's
      question id).
  * *Overview fact-checked 2026-10-20* (as the Vig & edge page). Every tile, day of the charts,
    table row, maker row, big win (the four cash-outs included) and secondary-market total was
    recomputed from Meridian's raw predictions and trades with separate code, and matched to the
    cent; all 245 trades came before both Polymarket's close and Meridian's verdict. The header
    states Meridian's mechanics from its docs (USDe collateral, RFQ auctions) and links Sapience's
    own repository ("the Robinhood (Meridian) deployment"); Kalshi questions are listed since
    2026-10-13 (87, each linked to kalshi.com in the API). Meridian's docs separate *settling*
    (anyone can send it once the verdict is in) from *redeeming* (the claim), and
    makers' wins are mostly settled by a bot that redeems later, so a big win's tooltip names the
    settle time as such (it was the claim for 62 of 63; one was claimed 6 h later). The app's Win
    Rate went by the settling then, by the verdict now (*Settled vs claimed* below). The unclaimed count matched the winners' token
    balances on-chain except for one wallet that the API still listed 40 tokens for (sold to the
    Vault in the transactions that placed its bets, the rest redeemed on 15 Sep), so the builder
    now reads each claimable position on-chain and keeps the lower balance (`claimReads`,
    `capClaims`, `agg.claimOnChain`). The makers table names 0x79cB…552D *Meridian Vault*, as
    Meridian's Contracts page lists it.
  * *Any prediction opens a dialog.* This covers the tape, big wins, a question's predictions and
    a bettor page's history and open positions. The dialog shows:
    - the result, stake (with the part a sponsor paid, where one did), payout, odds, PnL and vig;
    - the bettor and the market maker, and the placed, settled and claimed times;
    - every leg with its result: Meridian's own once it has settled the question, before that
      Polymarket's. Leg questions link to that question's dialog, and ⓘ opens the resolution
      details;
    - **Open bettor's account**;
    - **Copy slip to Meridian** while the site still offers the slip (see Slips), and **Slip**
      (the slip page).

    A loss dates from the first leg that went against the bettor: its other legs may run for
    weeks. Where the bettor sold its tokens, the dialog shows its own result and who collects
    (only a win has a payout for the token buyer). "Won" is never the payout: the sentence says
    what was paid on what stake, as the slip page does. Slim legs carry Meridian's result for a
    settled question as a 9th element (1 YES, 0 NO, 2 50/50).
    - An undecided prediction's status follows Meridian's app (`appPending`, the owner's call
      2026-10-06): only legs Meridian itself has settled count, so *lost · awaiting settlement*
      once a settled leg went against the bettor and *won · awaiting settlement* once every leg is
      settled its way. A result known only on Polymarket leaves it *open* (the slip page: *live*,
      with its payout), as in the app, and the Polymarket result goes in the chip's and the
      hero's tooltip (`sourceNote`). The dialog, the slip page, the question dialog and a bettor
      page's history all use it.
    - A lost prediction's Payout reads $0.00, as the app's Positions table shows it, with the
      missed payout (stake + the maker's collateral) in the tooltip.
    - A leg shows when Meridian settled it, or else the end time Meridian lists for it. That is a
      listed end, not a betting cutoff: Meridian has taken bets after it (566 legs in 335
      predictions by 2026-09-30, the latest on Sep 30).
    - A won prediction's leg Meridian has not settled reads *paid as won*, not *won* (only the
      $1 test against 0x3106…: paid ten minutes after the bet while its question runs to
      December). A settlement time is never dated from a listed end before the bet.
    - The self-matched prediction (one wallet on both sides) says so: *Wallet PnL* $0, no vig,
      and a note that it is left out of the Predict figures.
    - *Secondary market*: when only other wallets traded the tokens on these picks, it says this
      bettor sold none; where the bettor's own trading is unknown (a maker's page), a lost
      prediction claims no payout for a buyer.
  * *Dialogs.*
    - Dialogs stack, and Escape closes the top one.
    - Any page change closes them all: a link, Back or a notification.
    - The top dialog takes the keyboard focus, and the page behind it is inert. Focus returns
      where it was when the dialog closes.
    - Live tapes hold still while a row has the keyboard focus.
  * *Slips* (`/predict/p/<predictionId>`, Meridian's own path, so a link from the app works with the
    domain swapped). One prediction as a card like Meridian's shared-prediction page:
    - size, payout, max gain (or the result, with who collects when the bettor sold its tokens),
      and each leg with its live Polymarket chance and where it stands;
    - **Copy slip to Meridian Predict** opens Meridian's page for that prediction
      (`app.meridian.xyz/predict/p/<id>?ref=<code>`). Its **Add To Slip** adds the same picks to
      the visitor's bet slip, next to anything already there. No other site can fill Meridian's
      slip directly: it lives in the app's own storage.
    - The app keeps `?ref=` as its pending referral code (checked 2026-09-29), so a copied slip
      brings the visitor in under the site's code (`MD.api.REF`; every link to the app carries
      it).
    - The page stops offering to copy a slip once it is decided, or once any leg is past the end
      time Meridian lists for it, settled on Meridian, or its Polymarket market closed. The listed
      end is the site's own line, not Meridian's betting cutoff (Meridian has taken bets after
      it), so no text calls it one: such a slip reads *awaiting result*, and its card's pill says
      the same.
    - The chances are Polymarket's once it answers; until then (or if it fails) they are
      Meridian's estimates from the snapshot, and the labels say so (*Estimate (snapshot)*).
    - Locked odds below 1 never read 100% (99.9%, floored as the resolution tracker's prices),
      and a multiplier below 1.01× keeps four decimals (1.0001×).
    - **Share slip** copies the page's link. `/predict/p` without an id takes a pasted Meridian
      link.
    - The snapshot carries every prediction by id in `slips/<first two hex digits>.json`, about
      25 KB each today and growing with the count, so a slip link loads one small file. Where the
      bettor traded its tokens, records carry `h` and `lp`, as big wins do, and so do the records
      in the question and wallet files: a prediction opened from a question or from its maker's
      page shows the bettor's side as it stood (sold, the payout to the token buyer, its own PnL).
    - A slip file that cannot be read is reported as such (with a retry), not as a missing
      prediction.
  * *Snapshot compatibility.* Tape rows (`P.compact`) keep every field they always had and add
    the legs (`k`), so a page that has not reloaded still reads a new snapshot. `P.full` turns
    any stored row back into a full record. The snapshot is published before the page code
    deploys, so its format only ever gains fields: the bettor and maker rows' `vigN` (how many
    predictions their Avg vig covers) and `vigTo` (when the last of those was placed), `recentFrom` in `predict.json` and `predict-status.json`
    (how far back the Questions list's recently settled tail reaches), a wallet file's `newest`
    (how many of its predictions are the newest; in a truncated file the rest are older ones on
    traded positions), and in a truncated file and in every market maker's `curve` (the cumulative PnL from every prediction,
    `curveFromPredictions`) and `daily` (the stake per UTC day, `[day, USD]`), both for the role
    its page counts; and since December 2026 the sponsored stakes: `sp` on a prediction's record and in a big win's
    `gp`, `sponsored` on a bettor's row (each only where there is any) and `agg.totals.sponsored` (always there, 0
    with none: a snapshot without it is from before, and the pages then say nothing about sponsors). The same goes for
    what an average vig rests on (`agg.vig.coverage`'s `from`, `to`, `kalshi` and `d30`, a row's `vigTo`) and for a
    return's 95% range (`roiLo`, `roiHi`): without them the Vig & edge figures say less and are not coloured.
  * *Bettors* – every bettor ranked by net PnL with ROI, win rate, average odds, combo share,
    average vig paid, best win and last bet; click through to a bettor page. The count line
    says what is filtered (*364 of 733 bettors · 3+ predictions*; the page opens on every
    bettor, on those with 3+ predictions until 2026-11-10), `#` is the place on the
    filtered board, and a full address is found whatever the filters. Meridian's own PnL
    leaderboard ranks by the results of a wallet's own predictions at the verdict, claimed or not,
    without the secondary market: checked on 2026-10-21, that figure equals the site's sum of a
    bettor's own decided predictions for 763 of 764 bettors (the other, a launch-day tester,
    differs by its tests); Net PnL here also counts the position tokens a bettor traded, so it
    differs for those (0x3f6a…: +$1,695 against Meridian's +$79). A *Meridian rank* column, that
    leaderboard's place all time and over 30 days, was removed on 2026-10-30: it mostly repeated
    the Net PnL order (the same PnL for 688 of 768 bettors that day).
    - *Fact-checked 2026-10-20* (as the Overview): every column of all 764 rows was recomputed
      from the raw predictions and trades with separate code, with no difference; Meridian's own
      account stats (statsHistory from launch: the query without a date window returns only about
      90 days) give the same Net PnL, predictions and won / lost for every bettor but one with a bet
      against itself (left out here) and one that bet after the snapshot; *(k open)* equals
      Meridian's Open Positions on all 117 wallets with any. The footer now says the PnL is
      Meridian's own for a wallet that only bets.
    - *ROI* (`P.roiOf`): net PnL, the secondary market included, ÷ the bettor's own stakes of decided
      predictions (claimed or not) plus the sold share of open ones (a sale books its result before
      the verdict, so its stake joins the base); a dash where those are under half a cent (a sponsor paid
      them all). A bettor page counts it the same way, and a maker's
      page reads the maker's own row (ROI on its committed collateral, Avg odds = its bettors' odds).
    - *Best win*: the largest net result on one decided prediction; where the bettor traded the
      tokens, its own result with the sale (as the Overview's big wins count it).
    - *Top category*: the category with the most predictions; a tie goes to the larger stake, then
      the name (`P.topCategory`).
  * *Questions* – only the questions people have bet on through Meridian (those with money still
    on them, open predictions or decided ones not yet claimed, then the 1,000 questions of the most
    recently settled predictions, places of their own that open questions never take, about 1,500 in all;
    the footer says how far back that tail reaches, `recentFrom`; the exchange itself lists 85k):
    search, category, open / ended-unsettled / settled / all (Open by default), sortable columns
    (stake ever placed on Meridian first); probability, Meridian OI with the number of
    open bets and stake, *Vol 24h* / *Vol 7d* (the mirrored market's volume as Meridian's list
    cards show it, `similarMarketVolumeFiltered24h` / `7d`, formatted as the app does; the
    unfiltered and all-time volumes in the tooltip, and the last hour and 4 hours its Hot lists can
    sort by, `…Filtered1h` / `4h`), link to the mirrored source market. Under each question its
    match (`snap.matches`: the API's clusters of the questions on one event, by the group's
    `externalEventId`: *Colts vs. Commanders · Oct 4, 15:30*, the match's volume over 24 hours and
    7 days in the tooltip, every question of it: the API answers at most two `displayVolume`
    windows in one request; the app's cards count only a match's open questions between 1 and
    99 %, $25.78M against $30.66M for Philadelphia at New York on 2026-10-21)
    before its tags, and Meridian's most used tags (`snap.tags`, the API's `tags` by
    condition count) that the listed questions carry are filter buttons. A collapsible *Hot on
    Meridian's app* card (`snap.hot`) lists the first page (15) of the app's question list as it
    opens, for each window of its sort menu: *Breaking (1H)*, *Trending (4H)*, *Hot (24H)*, its
    default, and *Top (7D)*. The builder asks the way the app's code does (`readHot`): questions
    not resolved, every category but the three price ones, the *15 Minute Up/Down* tag left out,
    a price between 1 and 99 % (the app hides the others until asked), `clustered` (a match is one
    entry, its volume the API's `displayVolume` for the window under the same filter), sorted by
    the window's filtered volume; a group's questions added up, all of them (the API pages them
    25 at a time; the app asks again from the group's cursor), and the groups the app never lists
    (925, 926) left out; a list the API fails to answer is left out, its tab with it, and the
    others kept. Checked against the app's list on 2026-10-21: the same 15 entries and volumes.
    Each row has a link to its page on the app and the stake ever placed through
    Meridian on the question, the group or the match (`mw`: the builder adds each prediction
    once, however many of its legs are in the group, `stakeByGroup`; the questions keep their
    group id, `g`). *Probability* is
    Polymarket's YES price now (its first outcome, the one Meridian's YES mirrors), loaded for the
    rows on screen; until it has loaded, the `estimatedPrice` Meridian's API reported at the
    snapshot, which stops following the market once a game starts. A settled question shows its
    result instead, and the column sorts by what it shows. *Staked on Meridian* and Meridian OI
    count a combo in full on every question it includes, so they overlap across rows and add up
    to no total (the footer says so). Meridian OI is Meridian's own open interest (its app's
    *Open Interest* sort, its API's `openInterest`): the collateral still in escrow behind the
    predictions on the question, a combo in full on each of its questions. The builder reads it
    on-chain (`escrowOnChain`): per pick configuration, an undecided one's bettor-side token
    supply (each P + C pair is 1 USDe in escrow), a decided one's winning token supply (what is
    still to redeem). Fact-checked 2026-10-20: equal to the API's figure on 298 of 301 questions
    (the rest bet on between the reads). Until then the site summed the pools of the predictions
    not yet settled, which overstated questions where a market maker had bought a bet back and
    merged both sides (0x3f6a…'s two Fed singles, sold to 0xea41… on Oct 16: $3.5K each); the
    API gives unlisted questions 0, the chain their real figure. Drained decided pick
    configurations are cached (`oiDone`), so a run reads about 340 supplies. *n decided, unclaimed*
    follows the winners' token balances, as the Overview does (settling and claiming are separate
    steps on Meridian). Rows the builder takes from predictions get their source link and
    volumes from the API by condition id. *Vol 24h / 7d* per question are the figures Meridian's
    app adds up over a group's questions on its list cards (checked: "Fed Decision in October?"
    $1.55M = $731,752 + $817,386), its sort menu naming them *Hot (24H Volume)* and *Top (7D
    Volume)*; a question's page there shows the all-time volume. Self-matched
    predictions are left out of the list's counts, its stakes and its question files, as
    everywhere else. On an origin with live API access a link
    switches to the full explorer over every question. A **Resolution** column says when and
    how each question resolves: the Polymarket market's end (and the fixture time for sports,
    which moves when a game is postponed), Meridian's own listed end time when it is earlier (a
    listed end, not a betting cutoff: Meridian has taken bets after it), and
    the live position in Polymarket's UMA pipeline — *awaiting proposal*, *proposed X, challenge
    window ends 15:42*, *disputed*, *UMA vote*, *resolved on Polymarket, not settled on Meridian
    yet*. The ⓘ button opens the proposal / dispute details and the market's resolution rules.
    The same per-leg status sits on the open positions of every bettor page. Every question row
    opens a panel with the actual predictions on it: bettor, stake, odds, payout, maker, and every
    leg of the combo with its own state, since a combo pays only if all legs resolve for the bettor.
    On the Open and Ended tabs, an unsettled question none of whose open predictions can still win
    (each has a leg resolved against its bettor, or 50/50, on Polymarket, or was cashed out to a
    market maker) is left out and counted under the list; Settled and All list every question. The ended questions and every leg of their open
    predictions are loaded for this, again on each 30-second tick, so a question that passes its
    end while the page is open joins the tab and its count. A request that fails (40 questions each, `R.markets`)
    leaves only its own questions unread: they are asked for again after the pause the refusal names (`Retry-After`,
    where the browser may read it, else 15 seconds), the pause doubling, five times at most. One that never answers
    has failed after 20 seconds (`R.TIMEOUT_MS`), as has a price history or one of the oracle's addresses, after which
    the next address is asked. Until they are read the
    tab says *up to n*, and the line above the list how many Polymarket did not answer for: some of those may have
    nothing at stake any more. A refusal for asking too often (429) holds for every reader of these markets. The snapshot carries
    `questions/<conditionId>.json` per question for this.
    Three cases that looked stuck and are not what they seem (investigated 2026-09-23):
    - *Polymarket's end date can be wrong.* "Another GTA VI trailer released by September 30?" was
      listed with the Aug 31 market's end date (Sep 1), and Meridian copied it as its listed end time.
      The rules go by the question, so a still-trading market whose title states a later deadline
      ("by / before / through / until <Month> <Day>") runs to 11:59 PM ET that day
      (`R.titleDeadline`; a title without a year takes the year nearest the listed end, so
      "by December 31?" listed to end Jan 1 04:59 UTC is Dec 31 of the year before); the ⓘ panel
      shows both dates. An open market's line names its date for what it is (*Polymarket end
      date* or *Deadline in the question*), not as a resolution time: Polymarket resolves once
      the outcome is known under its rules, before or after that date. A market still taking
      orders past its listed end date with no outcome priced at 95 % or more reads *still trading*,
      not *awaiting proposal* (Karen Bass: listed Jun 3, runoff Nov 3).
    - *Postponed games.* A sports market's end date is a placeholder (for CPBL and NPB, the
      scheduled start + 7 days). If a game is postponed, the rules keep the market open until the
      make-up game is played. If it is cancelled with no make-up game, the market resolves 50-50,
      which Meridian settles as a loss for the bettor. The site shows *postponed* in three cases:
      1. Polymarket's game feed marks it postponed (event `period` `POST`). Example: La Liga
         Levante–Athletic, Sep 16, moved to Oct 21. `CAN` marks a cancelled match and reads
         *cancelled*. Example: WTA Monterrey Bartunkova–Potapova on Aug 26. Polymarket resolved it
         50-50, Meridian's resolver recorded it non-decisive, and all three combos on it settled
         COUNTERPARTY_WINS, although their other two legs had won.
      2. The fixture was re-dated past both the day in the market's slug and Meridian's listed end
         time.
         Example: MLS Seattle–Real Salt Lake, *postponed from Apr 12 · now Sep 24*.
      3. Some leagues' feeds never change: NPB and CPBL stay on `NS` whatever happens, and the
         original date stays listed. For these, a sports game `R.NO_RESULT_HOURS` (12) past its start
         with no result and no proposal gets its odds checked (`R.playedCheck`: hourly prices from
         Polymarket's Data API, `v2/prices-history`, CORS `*`; the CLOB's own `prices-history` answers 410
         since 2026-12-11).
         - A played game moves its odds: the winner reaches 99 % within hours, and a tie goes to
           50-50.
         - Median odds that stay within `R.MOVE` (10 points) of the pre-game level over the stretch
           checked (at most the first 3 days after the start; the payout a settled market's
           series ends with is left out) mean the game was most likely not played. Example: NPB
           Rakuten–SoftBank on Sep 21 (NPB: 中止, rained out) was 41 % before the start and a 38 %
           median over the next 2½ days, reading *Probably postponed · no sign it was played on
           Sep 21*. The Sep 20 game went from 38 % to 99.95 % in three hours.
         - Odds that moved without producing a winner read *no result · Nd* (an abandoned or
           unfinished game resolves 50-50).

      Weather markets also carry a `gameStartTime`, so this applies only to sports markets
      (`sportsMarketType`). The ⓘ panel shows the evidence, the current Polymarket odds and the
      league's official source for the make-up date. The CPBL game Rakuten–TSG on Jul 10 (typhoon,
      made up Sep 22) is still listed on Jul 10. Only Polymarket's whitelisted proposers (339
      addresses on the managed oracle) can propose, and stale listings like this one have waited
      weeks for one.
    - *Meridian's bot does not relay unlisted questions.* Meridian learns an outcome only when
      someone calls `requestResolution(conditionId)` on the Polygon reader
      `0x3E402e220fB36f4d849F8B3B3b139f68ddb69c98`, which pays a LayerZero fee (`quoteResolution`:
      2.9 POL on 2026-09-23, 0.111 POL on 2026-10-20; the builder quotes it each run as
      `relayFee`, and the explainer and the backlog note use that). That
      reader reads Polymarket's ConditionalTokens payout and sends it to the resolver
      `0xe42847ee…0475` on Robinhood Chain (4663). Meridian's bot wallet
      `0xe32b714fc552aeab6ac9144d70f2a61b26bebef2` sends these for listed questions, typically within
      minutes of Polymarket resolving. Its query (Sapience's `polymarket-keeper`) selects
      `public: true` and open interest above zero, so unlisted questions (`isPublic: false`) are
      skipped. Such questions still reach combos, and they then stay unsettled until someone sends
      the relay by hand, together with every prediction on them. As of 2026-09-23 that is 1,011
      bet-on questions and 26 blocked
      predictions ($1,587 locked): 5 predictions are owed to bettors, and 21 are losses the maker
      cannot collect. Anyone can send the relay, for example with a wallet on Polygon. Two unlisted legs
      unblocked that way on Sep 3 were claimed within hours. The snapshot now carries `pub` per
      question, so the Ended tab names this cause.
    - On Meridian a leg that resolves 50/50 does not refund: the prediction settles as
      COUNTERPARTY_WINS, so the tracker counts such a leg as lost.
  * *Settled vs claimed* – a prediction is **settled** (decided) when every leg has resolved on
    Meridian and the verdict is recorded (`pickConfig.resolved` / `result`); it is **claimed**
    (paid out) only when the winner collects, which most do late or never (roughly 1,000 of 1,300
    unclaimed predictions are settled). In the code, `n.decided` is the verdict and `n.settled` /
    `n.settledAt` the claim, as the API names them. A claim redeems the wallet's whole balance of
    a position token (one pick configuration and side, shared by every prediction on the same
    picks), but the API flags only the prediction the claim went through. So the wallet's other
    decided predictions on that token count as claimed at the same time (`P.markTokenClaims`, in
    the snapshot builder and on a live bettor page). Checked on-chain: on 2026-10-01 the bettors'
    251 such wins ($32.7K), on 2026-10-02 the makers' 726 (on 305 tokens), every token at 0. With
    them the snapshot's decided-but-unclaimed predictions fell from 1,120 to 143, and the bettors'
    unclaimed wins from 393 ($38.1K) to 142 ($5.5K) (the wallet files mark these twins `tk`).
    - *The record.* The won / lost records and win rates the pages show are Meridian's app's
      (Positions Won / Lost, Win Rate), which are the exchange's own counts (`statsHistory`): a
      prediction counts at its verdict, claimed or not, unless the wallet had sold its tokens
      before; of several bets on the same picks, which share one token, a sale takes the oldest
      first (`P.appRecord`, with `kept` of `P.ledger`). Checked on 2026-12-24 on 306 wallets
      (240 bettors with two different records, everyone who ever traded position tokens, the
      three market makers): the same won / lost on 301, the same pending count on 305. Until
      late October 2026 at least the exchange counted a prediction only once the API flagged it
      settled, and so did the site; that rule now gives 28 of the 306. The snapshot's rows
      carry these counts as `appWon` / `appLost` / `appWinRate`, with `appV` (`P.APP_V`) saying that they
      follow this rule: from a file without it, built by the former one, the pages show the count at the
      verdict and call it that (`P.rowRecord`). They stand beside the site's own `won` /
      `lost` / `winRate`, every decided prediction, sold before the verdict or not, which each
      figure's tooltip gives (`P.bettorFigures`: `vWon` / `vLost`); the breakdowns by category and
      number of legs keep the site's count, as the app has none.

    Results, PnL and the ex-post vig count from the
    settlement, and so does every date the site shows for a result (Big wins, slip pages and
    cards, curves, the Questions page's most recently settled predictions): claiming changes none
    of them. The tax center is the one exception: it books Predict results on the claim date by
    default (a loss at the counterparty's claim of the pool), and offers the decision on Meridian and
    the source market's resolution as the other date bases, with the period under all three side by side.
    - *Settlement time.* The API keeps none for a prediction, but each leg's condition carries
      Meridian's `settledAt`. `P.legVerdictAt` dates a win when its last leg settled and a loss
      when the first leg settled against the bettor. The snapshot builder stores that as `da` on
      every decided prediction, and the compact leg records keep the leg's time as a tenth field
      (unix seconds), which older readers ignore. Without leg times (older records) the builder's
      Polymarket resolution times for big wins, then an estimate from the listed ends, stand in,
      never after the claim. The user's example: 0x4a72… settled Sep 13 and was claimed Sep 29;
      it is dated Sep 13 everywhere. As of 2026-09-23 the API flagged 1,102 decided predictions as
    unclaimed: 389 bettor wins and 713 maker wins (most of them, it turned out, paid by a claim on
    the same token; see above). The Overview mentions the count only in its
    footnote. A bettor page shows an *Unclaimed winnings* tile (money that bettor can collect). Where the
    claimable balances were not read (no `claim`), the tile is grey and says that it is an estimate from the won
    predictions not marked as claimed; the Overview's footnote says it too. A
    maker page doesn't (a maker's wins left to collect change none of its figures). A wallet page
    also shows the wallet's cash as the snapshot last read it (`cash` in its file): *Cash in the
    wallet*, its USDe balance day by day (the API's `collateralBalanceHistory`, `intervalSeconds`
    86400) up to the balance it has now (`W.balanceOf`: the USDe contract on Robinhood Chain; live, the account's
    own), since that history can miss money that left (the last withdrawal of 8 of 272 wallets on 2026-12-22); where the
    balance now cannot be read, the heading names the day the history ends, and *Deposits & withdrawals* as Meridian's app lists them (`collateralTransfers` on
    chain 4663 with `excludeProtocol`: the bets and payouts are not in it, but a position token
    sold to or bought from a market maker is, as the maker's payment: matched to the wallet's
    trades by transaction, marked and kept out of the in / out totals). The other side is named
    where known: the zero address is the LayerZero bridge (minted in, burned out), `U.RELAY` is
    Relay's router on Robinhood Chain (api.relay.link/chains: Meridian's app deposits through
    Relay, its solvers deliver through the router), then Meridian's perps exchange contract and
    the wallet's owner (checked 2026-10-21 on 0x7f9b…: Relay deposits, payments for tokens sold
    to 0xea41…, a withdrawal to its owner). The
    builder keeps these in `data/cache/predict-cash.json` and reads, within 240 requests a build
    (`CASH_BUDGET`), the wallets never read (the most recently active first), then those active
    since their last read, then those unread for a week (`cashPlan`); a wallet waits for a later
    build until then. A wallet read before is read only back to its newest kept transfer (less a
    day) and its last kept day (less two), merged in (`mergeTransfers`, `mergeBalances`). Up to
    40 pages of transfers (1,000) are read; beyond them the file says so (`xfMore`, "1,000+ in
    all" on the page). Offline, a wallet page's
    *Cumulative PnL* chart is drawn from the verdicts too (`curveFromPredictions`). The old
    claim-based chart ended at +$508 for maker 0xdd9b…, whose PnL is +$1,500. When the file holds
    only the newest predictions (and older ones on traded positions), the chart and the *Daily
    volume* bars are the snapshot's, built from every prediction (the file's `curve` and `daily`):
    0x79cb…'s curve is negative through mid-August and ends at its all-time PnL, and its bars add
    up to its Volume tile. A wallet with predictions on one single day gets the days around it, not an axis of years. A file built before carried them gets no curve (it says why) and the
    bars of its newest predictions only, captioned, never a curve shifted to end at the headline.
    A combo lost on its first leg is settled while a later leg is still open. A result chip reads from the side of the page it is on (the maker's on a maker's page)
    and says *unclaimed* only where that side has something to collect: a decided loss is simply
    *lost*, whether or not the winner has claimed. Checked against the exchange: an account's
    `statsHistory` (at most 365 days an answer: `P.account` asks for a longer history in pieces of 364) books PnL and
    won / lost at the verdict (its cumulative PnL equals the sum of every decided prediction's result, claimed or not), so a
    bettor page takes both as the exchange reports them; from a snapshot file it counts them from
    the predictions. The page loads a wallet's newest 300 predictions (600 in a snapshot
    file); beyond that (every market maker, heavy bettors), and from a market maker's snapshot file whatever its size, the record, win rate, ROI, open count,
    open stake (less the open positions it sold out of, all of which the file holds) and unclaimed
    winnings come from the snapshot's aggregate for the wallet, which covers all of them; the
    status line says which predictions the tables show, and the *Open positions* header why rows
    are missing (sold on the secondary market, or older ones not loaded). Live, the exchange's
    figures count a self-match (both sides in its volume, pending until its verdict) and its daily
    volume counts the wallet's secondary-market trades: the page takes both out, so the bars add
    up to the Volume tile and Open counts the loaded predictions when they are all loaded.
    *Unresolved on Meridian* is the small separate set of questions Meridian's resolver has
    not resolved although Polymarket has (unlisted questions, see above); those are listed first on the Ended tab. The tax center
    dates results by the claim by default (see *Tax center*).
  * *Predict wallets* – the Meridian app does not place predictions from the address a trader
    signs in with. That address owns the perps subaccounts. Predictions come from a ZeroDev Kernel
    v3.1 smart account it controls on Robinhood Chain: an ERC-1967 proxy to
    `0xbac849bb…4b4d`, with the ECDSA validator `0x845adb2c…ce57` holding the owner. Its address
    follows from the owner as `KernelFactory(0xaac5d424…e419).getAddress(initialize(0x01‖validator,
    no hook, owner, "", []), 0)`.
    - The ECDSA validator's `ecdsaValidatorStorage(account)` returns the owner. Each account writes
      that record itself, so an owner counts only when the account sits at that owner's own derived
      address. The public RPC allows browser calls (CORS `*`) but answers bursts with 429.
    - Verified 2026-09-25 against every wallet that ever predicted: 712 of 718 are such accounts,
      and all 712 derive exactly from their owner. The other six are the market makers and four
      wallets that bet directly.
    - Of the 27 perps owners, none had a prediction under their own address, and 17 have them under
      their Predict wallet. Example: owner `0x1111…1111` → Predict wallet `0x4824…ccac`.
    - `js/predict/wallets.js` (`P.wallets`) batches the calls, retries 429s and keeps the answers in
      localStorage. A missing owner is kept for a day only.
    - The account Overview has a one-line summary above the account card: net PnL, predictions,
      record, open and unclaimed. It shows the same figures as the Predict tab (both use
      `P.walletHeadline`) and links to that tab. Accounts without Predict activity show nothing.
    - These use it: the account page's Predict tab, the tax center's Predict section, the account
      page for an address without perps, the bettor page (a Perps link and a "Predict wallet of"
      line to the owner; an owner address moves to its Predict wallet) and the global search (a
      Predict wallet opens its owner's Predict tab).
    - A wallet's record that could not be read is an error, not "no Predict activity" (`W.hasActivity` throws,
      `W.predictAddress` names it in `unread` and answers with the address it belongs to): the search says so and asks to
      try again, a page shows the error with a Retry. A file that is not there is an answer: no activity.
  * *Secondary market* – a position can be sold before the verdict. Position tokens belong to a
    pick configuration and a side (every prediction on the same picks shares them, so one trade
    can move many predictions' tokens); a token pays 1 USDe if its side wins. The snapshot builder
    fetches every trade and ties it to its pick configuration and side through the predictions'
    `predictorToken` / `counterpartyToken`, with the value per token once decided, and ships each
    wallet's trades in its file. `P.ledger` then follows the tokens: per pick configuration and
    side an average cost (own predictions add the pool at their collateral, a bettor's less what a sponsor paid of it, purchases what was
    paid); a sale books its price minus the cost of the tokens sold, at the sale; holding both
    sides books the matched amount (it pays for sure), at that moment; what is still held settles
    at the verdict. Only a sale lowers the share a prediction still holds (`held`): a matched set
    keeps its tokens (`hedged`), so a maker that bought back its bettor's side is not marked sold. Checked on 2026-09-22 against the exchange's own account PnL for every one of
    the 82 wallets that ever traded: 80 match to the cent, open positions included (the other two
    differ by $0.50 / $0.35 on predictions they never traded). Some wallets sell a bet's tokens
    seconds before its prediction is timestamped; such a sale is covered by the next acquisition.
    The aggregate (Overview, Bettors, Market makers) carries the adjustment; a bettor page marks
    sold predictions, shows their ledger result and a *Secondary market* card (price per token,
    outcome, the sale's result against its cost), and no longer lists a sold winner as the
    seller's unclaimed winnings; the tax center books a sale on its date and the share still held
    when its date basis books it (its redemption, by default), itemised in its secondary-market file.
  * *Sponsored stakes* – on some bets another address pays part of the stake, or all of it (the API's
    `sponsorship { sponsor collateral }`, an amount inside `predictorCollateral`; on 22 December 2026 2,294 bets of 91
    wallets, $31,161 paid by two sponsor contracts). The payout goes to the bettor whole all the same.
    - The bettor's side counts its own part of the stake, `P.ownStake` (stake − sponsored): a win is the pool less it,
      a loss minus it, a sale its price less it (before the verdict too), and ROI and every other "per stake"
      base is made of it. So does the exchange's account PnL.
    - The bet itself does not depend on who paid: odds, multiplier, pool, payout, vig, volume, wagered, the big-bet
      limit, records and hit rates stay on the whole stake.
    - The market maker plays against the whole stake. Its result (`P.makerPnl`) comes from that, never from the
      bettor's turned round: a bet's two results add up to what the sponsor paid.
    - Where a sponsor paid part of what a PnL or an ROI counts, the site says how much: under the figures of a wallet
      page and on its card, in the tooltip of a table's cell, at the stake in a prediction's dialog and on its slip.
    - A sponsored bet that ends void has never been, so who gets the sponsor's part back is not known: the bettor's
      result stays 0 as for any void, and the build says that there is one (`sponsored void` in `health.failed`).
    - Checked on 24 December 2026 against the exchange's account history: all 89 wallets with a sponsored stake decided
      or sold (four sold such positions), 585 others and every counterparty equal it to the cent.
  * *Market makers* – who takes the other side of the RFQ auctions: share of predictions,
    collateral committed, open collateral, PnL, win rate, average quoted vig (the Overview's
    makers table uses the same columns, `makerCols`). A counterparty counts as a market maker
    from its fifth prediction (`P.MAKER_MIN`). Anyone can take the other side once:
    0x3106…88d1 took a single $1 against $1 at 50 % on Sep 29, settled ten minutes later, which is
    a test, not a market. Such one-off counterparties are named under the table and left out of
    the lists, the counts and the chart; they still count in the tiles (collateral, PnL, win rate
    and vig). Their bettor page and share card call them that (*one-off counterparty*,
    *Counterparty PnL*), and a prediction's dialog names them *Counterparty* (`P.isMarketMaker`).
    A maker's page reads from its side: *Maker win rate* and *Maker PnL* in its category and
    singles-vs-combos tables, *Collateral committed* by category,
    and the bettors' odds labelled as such (*Avg bettor odds*, *Bettor odds*). Since Sep 30, 0xea41…5250 (a plain wallet, no contract, quoting priced odds on
    crypto, weather and sports questions) is a third market maker beside 0x79cb… and 0xdd9b….
    - *Totals.* A maker's own totals (predictions, collateral, PnL, record, win rate, ROI) and the makers' sums
      count every bet it took, as the exchange does, so they equal the exchange's account history
      (`statsHistory`) to the cent. Its page and its card take them from its row, with the curve and the stakes per
      day of its file (`roleHistory` in the builder), which end at them and add up to them.
    - The Maker PnL tile states its secondary-market part, and a note under the table says why it is not the
      Overview's bettor net result with the sign reversed: what sponsors paid of the stakes, results booked before
      the verdict (sales, and both sides held), what wallets that never bet made on the secondary market, and the
      makers' totals counting every bet they took.
    - *Fact-checked 2026-10-20* (as the other Predict pages): every column of the four
      counterparties' rows, the tiles and both vig averages were recomputed from the raw
      predictions with separate code, with no difference. Meridian's own account stats give the
      same PnL, predictions and won / lost for the Vault and 0xdd9b… (the Vault one prediction
      more: placed after the snapshot). *Open collateral* equals Meridian's own deployed
      collateral (statsHistory). The
      maker win-rate tile says *settled*, the open-collateral tooltip names Meridian's figure, and
      the intro links Meridian's page on the auction.
  * *Vig & edge* – the bettor's locked odds versus the mirrored market's price, Polymarket's or Kalshi's, **at
    the moment of the bet**, overall, per category, per odds bucket, singles vs combos, and per
    week. The Predict API only exposes a question's source probability as it is now, so the
    snapshot builder reads the price at bet time from the source (`attachPricesAtBet`) and keeps it per prediction in
    `data/cache/polymarket-prices.json`, each price with its leg's condition id, so a run only looks
    up new predictions. (The API has listed a combo's legs in different orders; prices kept by leg
    position alone landed on other legs, e.g. a fair price of 0.032 instead of 0.153; `P.norm` now sorts a combo's
    legs by condition id.)
    - *Polymarket* (`polymarketAt`): the YES token's midpoint in the price history of its Data API
      (`data-api.polymarket.com/v2/prices-history`; the CLOB's own, used until then, was removed on
      2026-12-11). A bet of the last six days gets the last observation at or before it. Older
      ones have samples every five minutes, for about two months: the one before the bet counts
      when the one after it is within 5 points, because in a game five minutes are long (of 281
      bets with a price from the minute before, one in 20 was 6 points off or more by the sample
      alone, 1.5 with this rule, which leaves one in eight without a price). Without a sample in
      the 6 hours before, the first of the 6 hours after. Older than that there is no price to be had
      any more: **the price cache and the published files made from it are the only copies of those
      before late October 2026, so keep it.**
    - *Kalshi* (`kalshiAt`), whose markets most questions mirror since 2026-10-13: the middle of the
      best bid and ask of YES at the end of the last one-minute candle that ended at or before the
      bet (its public candles, 100 markets a request, no key; hourly ones over the week before for
      a market that did not move in the last hour; its archive for one settled weeks ago). The
      question's source link names the market and its side (`op_market_ticker`,
      `op_order_side`). No price where a side of the book is empty or the two are over 10 cents
      apart (`KALSHI_SPREAD`): of 14,957 legs 99 in 100 were closer, and beyond that the vig grew
      with the book (7 points at 15 cents, 16 above 40), so it measured the book. At most three
      requests a second and 60 seconds a build, the newest bets first; the rest waits for the next
      builds. A market in neither of its lists (it says *market not found*) is an answer, not a
      refusal: it is asked for again until the bet is a week old and has no price after that.
    - A price once known stays, whatever a source answers later. A request that failed is asked
      again in the next build; what a source answered it does not have is not (a market Kalshi does
      not have, once the bet is a week old). The cache is written
      whole beside itself and swapped in (`writeAtomic`), so a crash never leaves half a file, and
      a lock beside it keeps a second build on the same machine from running at the same time. One
      that cannot be read, or that would lose prices, stays beside the new one, with the time in
      its name (`updateCache`).
    - *A lost cache* (a new machine, a broken file, an older copy) gets its prices back from the
      last published snapshot (`restorePrices`): `slips/` has every prediction's legs with their
      prices, to the cache's own four decimals (checked on 2026-12-25 on two whole snapshots: 14,727 and 15,335
      predictions, every fair price the same to the last digit; and with a whole build after the cache was deleted:
      14 minutes, all 42,092 prices back). Each build counts the predictions its cache has
      all prices of the way the snapshot counts its own (`vigCoverage` in `predict-status.json`: those placed before
      its build began, `builtAt` less `durationMs`, self-matches left out), so one lost price is enough to show;
      with fewer it reads the files of the predictions that lack one, puts in what the cache does not know, and says
      in the log how many. The published snapshot and this machine's copy of it in `data/` both count, the one with
      more prices first: a copy that was cut off while it was written gives what can be read of it,
      the other one the rest. If a published file cannot be read, or the published status while
      prices are missing, the build stops without a snapshot, because that would replace the only
      copy. So a price taken out of the cache by hand comes back while the published files show it.
      The rest of the cache is read again from its sources in the same build, the Kalshi markets of
      all questions too: a combo whose match is not known is in neither vig figure, so while only a
      part of them was looked up the average vig read 3.06 % for 3.33 %.

    Combos multiply the legs, so combos with legs on the same match or
    asset (correlated: the product understates fair for legs that go together and overstates it
    for a range) are shown separately and kept out of the headline. Polymarket files one match
    under several events: a game's More Markets, Exact Score and player-prop events are children
    of its main event (`parentEventId`), and not every child carries the game's `gameId`; an
    asset's "above ___ on <date>" and "price on <date>" events are separate events for one price
    at one time. So the builder gives each leg its match keys (the root event, the `gameId`, the
    asset and date), and two legs that share any key are on one match. Until 2026-10-02 legs were
    keyed by their own event, and 473 combos on one match counted as independent. A Kalshi leg's key is
    the event in its ticker without the series (`kalshiKey`: a game's winner, total and both-teams-to-score
    end alike), with it where the event is only a date or a year. The two sources name a match differently, so
    a combo with legs of both counts only where one leg is on a match and the other is not; it is left out where
    that is not known, as is any combo with a leg whose match is unknown. The page's
    second half is the ex-post view, *Quote-implied vs realized*: on settled bets, the locked
    odds against the realized hit rate and bettor ROI (each bet's result ÷ stake, as if held to
    the verdict, before secondary-market trades, the whole stake whoever paid it: the mirror of the maker's
    take), overall, by bet type, by odds bucket and by
    category; that needs no source price and already contains correlation and bettor skill.
    - *The 95% interval.* Bets on the same question win or lose together (41 singles rode on one
      Fed decision), so the interval is not that of independent coin flips: `P.aggregate`
      simulates 1,000 outcomes with every question resolved once for all its bets (YES with its
      price at bet), with a fixed seed, and the ± is 1.96 standard deviations of the
      simulated hit rate. It is 1.1 to 4.4 times the independent one; a gap is coloured only
      when the implied rate falls outside it. A return's range (`roiLo` to `roiHi`) is another matter: the
      bettors of its row are drawn again 4,000 times, each with all its bets, and the middle 95% of the returns
      that come out is the range (a fixed seed and the bettors in address order: a rebuild gives the same).
      Under 20 bettors there is none, and it is narrow rather than wide: a few large bettors make most of the money, and
      tried on random groups of real ones it held the true return for 63 to 70 in 100 groups of 3 to 8 bettors, 80 of
      20 to 30, 87 of 100. Figures built without the simulation (a single
      wallet's) use the Wilson interval, tested against its own bounds (it is not centred on the
      raw hit rate).
    - *What an average vig rests on.* A bet counts in it only with a price at the bet for every leg, so an
      average can be about older bets than the reader has in mind. Wherever one stands (the Overview's tile and
      category table, Bettors, Market makers, Vig & edge; a wallet's own page and the cards show none), its second line or
      tooltip says how many predictions it covers and from which days (`agg.vig.coverage`: `clean` of `total`, `from`,
      `to`, and `kalshi`, how many of them have a leg priced on Kalshi; a row's `vigN` and `vigTo`). It is grey, not
      red or green, when fewer than half of the predictions of the last 30 days (`coverage.d30`; the combos with legs on
      one match, `d30.sameEvent`, are no gap), or of the row's own, are in it, and Vig & edge says so in its text. Else the
      tile gives the 30 days' own average (`d30.avg`) too. A snapshot without the 30 days colours no average over everyone.
    - *The 95% range of a return* (`roiLo` to `roiHi` beside each Bettor ROI). One large bettor can make a return, and
      one bettor's bets are no independent trials, so the range is measured between bettors: how far the figure moves
      when the bettors behind it are drawn again at random. A return is red or green only where its range leaves out zero,
      in the tiles, the tables and the chart; a snapshot without ranges colours none.
    - *The generated note* ("How to read this if you bet") states only figures from the snapshot:
      the quoted vig's mean and median, the pooled realized return, the odds ranges with a clearly
      negative return (with ranges, only those with all of it below zero; with their wins against the wins their odds
      implied) and each bet type's pooled return. It names no positive odds range, because a pooled positive return can rest
      on a single wallet. Where the snapshot has it (`comboStake`, since 2026-10-20), a range's
      share of stakes on combos too: on Meridian the long odds are nearly all combos.
    - *Fact-checked 2026-10-20* (user: every figure must be what Meridian's data says, every
      general claim shown to hold on other markets). The figures were recomputed from all raw API
      predictions with separate code and match; the price at bet time matched a fresh CLOB lookup
      on 160 of 161 legs; Meridian's YES is Polymarket's first outcome (111 of 111 open markets).
      The text states Meridian's mechanics from its docs (linked: RFQ auction, odds, no trading
      fee, a 50/50 leg counts as a loss while Polymarket pays 50¢), names the Kalshi markets
      listed since 2026-10-13 (outside the quoted vig in a snapshot without prices of theirs, against Kalshi's own price
      in one with `coverage.kalshi`), the midpoint the
      price history holds, and the rare fallback to a sample after the bet. The negative-vig note
      gives what was measured (up to 2026-10-12, 92 of 97 with a sports leg were in-play, against
      about a third of all bets; from then to 2026-12-24, 91 of 120 were on "up or down" markets
      while their minutes ran). A last card, *The same patterns on other markets*, sources the general themes:
      makers vs takers and long shots on Kalshi (Bürgi, Deng & Whelan 2026), racing long shots
      (Snowberg & Wolfers 2010), Nevada's hold and parlay hold (UNLV), Polymarket's calibration
      and its weaker long-shot effect (Cardozo & Rivero-Wildemauwe 2026) and stale in-play prices
      (UK Gambling Commission).
    - *The charts* (2026-12-09; user: two charts and five tables read as lacking). *Vig per week*:
      the median beside the average as straight lines, over a strip of the week's predictions
      (`C.linesOverBars`: two panels on one canvas, one time axis). The average alone, as one
      smooth line, read as the vig doubling in November 2026, when a week held 17 to 91
      predictions against 300 to 760 before; the running week's tooltip says *so far*. *Average
      vig by category* (those with 100 predictions or more) *and by odds*: bars with their value
      at the end. *What bettors got back, by locked odds*: a dot per odds range at its
      return on stakes, the 95% range through it (grey bars in a snapshot without ranges; the money in the tooltip). *Wins for every 100 the odds implied* (`C.dotRange`), in
      place of implied and realized bars side by side on a 0 to 100% axis, where a gap of one to
      five points never showed: a dot per odds range, realized ÷ implied × 100, the 95% interval
      through it, a line at 100; red when 100 is outside the interval, grey when it could be
      luck (the tables' rule). The five tables are still there, folded behind *The numbers*
      under their charts (`foldCard`, as the past competitions are). All from figures the
      snapshot already held.
  * *Bettor page* – PnL curve, daily volume, open positions with locked odds vs the chance now,
    full prediction history, category and combo breakdown (also the **Predict** tab on every
    perps account page). The Tax center has a Predict card for the same wallet (both roles, three
    date bases, the gross split, its own report and tax-tool files: see *Tax center*).
    - *Prediction history* has a search box: *trump* lists every prediction with a leg about
      Trump. A prediction is found when every word of the search is in one of its legs'
      questions, categories or tags, its category or a wallet's address, case and accents
      ignored (`P.searchText`, *Mbappe* finds Mbappé); its matching legs come first and are marked,
      and the card's note sums up what was found (*13 of 120 found · $317 staked · 1 won · 12
      lost · PnL −$290*). Esc clears it; the words stay while the site is open, so the account's
      Predict tab and the bettor page share them. A wallet file the snapshot capped searches the
      predictions it holds.
    - *Chance now*: the legs multiplied (as independent), a leg Meridian has settled counting as
      won or lost (its estimatedPrice freezes before the settlement), an open one at Polymarket's
      price once loaded, else Meridian's estimate from the snapshot, marked. A Meridian-settled leg
      reads *Settled on Meridian* in the Resolution column, and a position with a leg settled
      against the bettor leaves the table like one lost on Polymarket.
    - *History*: an open row has no PnL yet (—); *sold* marks a sale, *hedged* a position whose
      other side the wallet also bought (the matched amount is booked when both are held).
    - A wallet that only trades tokens shows what it *Traded* on the secondary market instead of a
      $0 Volume, and has no share card of its own (its flex card links the site).
    - Where the Predict API answers but cannot give one wallet's history (on 2026-12-24 *Internal server error* for the
      largest market maker, after 9 seconds), the page shows the wallet's published file with its time
      and says so (`loadBettor`: `refused`), as where the API is out of reach. Without a file it
      shows the API's error.
  **How the Predict data gets there.** The Predict API refuses datacenter IPs (GitHub's
  runners get 403) and answers browsers only from an allowlist of origins (Meridian's and
  Sapience's domains, localhost), which this site is not on, so a Mac mini on a home connection
  builds the snapshot every 30 minutes (at :09 and :39), from a kit kept in a private repository:
  `scripts/build-snapshot.mjs --predict` reads the predictions, paced under the API's 200
  requests/minute: the open ones and those settled since the last build (`settled: false`,
  `settledAt`), the ones settled before from `data/cache/predict-raw.json` (a settled prediction's
  own fields do not change; `mergeRaw`; a cache written before the build asked for another field of them, `RAW_V`, is
  not used: one full read), and every one again once a day, in the first build from
  03:00 UTC (`fullRead`; also `--full`), which refreshes what the settled ones carry of their legs
  (a lost combo's other legs keep resolving). Nothing is lost to an indexer that lags or resyncs:
  a fresh copy that says open never replaces a settled one kept (a resyncing indexer shows settled
  predictions as open for a while); when fewer predictions come out than the API counts (beyond
  what the last complete full read lacked: one that settled while the indexer lagged by more than
  the hour `settledAt` is read back is in neither read), the build reads everything at once; a full
  read more than 10 short is made once more, what is missing then is counted (`health.missing`), and
  more than 10 are a part that failed (`predictions`); and
  the day's full read counts as done, and the cache is kept, only when the read is complete (one
  cut short by a resync otherwise kept every build refused until the next day). The kit force-pushes a single parentless commit to the
  snapshot's own repository, MeridianData-snapshots (`predict.json` + one slim file per wallet in
  `bettors/`, per question in `questions/` and per first two hex digits of a prediction id in
  `slips/`). Its token can write to that repository only, never the site's code, and git offers
  it to that repository alone. It pushes through a small repository of its own that keeps only
  the snapshot last published, so a push sends only the files that changed and nothing piles up.
  When nothing has been published for two hours it pushes that to a phone (as the deploy's health
  job does from GitHub, for a machine that is down).
  - **Code updated by hand:** the Mac runs the site's code as the kit's update script last brought
    it, never by itself.
    - A snapshot-format change reaches the live site with the next run, before the new page code
      is deployed.
    - So a format change only adds fields: the page code that is live must still read the new
      snapshot, and the new page code must read the old one.
  - **Checked before the push:** the snapshot must parse, the builder must have read at least 98% of
    the predictions the API counts (`health.complete`), the count must not fall more than 5% below the
    published one, and every wallet and question listed must have its file. Otherwise it logs
    "snapshot not published". `-Force` publishes a real drop once; the deploy's gate, which checks the
    same points again, then needs *accept_drop* once (see Publish it).
  - **Time limits:** a request gets a minute (20 seconds a try at Polymarket and Kalshi), and one of
    those two that let every try of a request run out is not asked again in that build: its parts are
    left out and named in `health.failed`. The build as a whole stops after 55 minutes
    (`--max-min <n>` for another limit; two hours without a price cache, when every question's market is
    looked up anew), so a source that hangs costs two snapshots at most.
  - **What the builder will not publish:** a list of trades shorter than the API's count (a sale
    missing books wrong PnL for everyone who traded), and any GraphQL answer that came back with
    errors beside its data (`P.strict`: asked twice more, then the build fails). What it can do
    without is left out or carried over and named in `health.failed` (the kit logs it, the Data status
    page says it, the health job alarms after six hours): prices at bet time (Polymarket's and Kalshi's apart), claimable positions, a competition's standings (the last ones read stand in),
    wallet cash and the like.
  - **Compared with the exchange at every build** (`exchangeCheck`): the PnL of every market maker, of the two bettors
    with the largest results, the two with the most sponsored stakes and four more by turns (in address order, the last
    one kept in the price cache as `checkedLast`, so every bettor comes up within a few days) against the exchange's
    own account history (`statsHistory`, daily buckets: at most 365 in a request, a maker's 40 days at a time and one
    request after another, since more of the largest one at once times out). It is over after 30 seconds at the latest, a wallet that does not
    answer (named in the log) waits for a later build, and nothing in it can stop or fail one.
    - The result is `health.check` in `predict-status.json` (and `predict.json`): `{ at, checked, off: [{ address,
      site, exchange }] }`, and `exchange check` in `health.failed` once a wallet is off by more than 5 cents. An
      incomplete read is not compared (no `check`).
    - Bets settle between the two reads, and the exchange books some a moment later. So a wallet is off only where the
      two also differ as they stood at the last two UTC midnights at least six hours before the read.
  - **No build time in the wallet, question and slip files:** the page takes the snapshot's
    (`predict-status.json`, `P.snapshotAt`), so a file whose content did not change is the same
    file at every build, and neither the push nor the deploy carries it again.
  - **The questions apart:** `predict-questions.json` holds the questions with money on them, their
    matches, Meridian's Hot lists and tags (more than half of what `predict.json` held); only the
    Questions page and a prediction's leg links read it (`P.loadQuestions`, which also takes a
    `predict.json` that still holds them). A truncated wallet file, and every market maker's, carries its own aggregate row
    (`aggRow`), so a big wallet's page no longer reads `predict.json` for it. The site reads a
    snapshot file once a minute at most, shared by every caller (`P.snapshotFile`), and the Predict
    Overview watches `predict-status.json` for a newer build instead of re-reading `predict.json`.
  - **Safe file names:** addresses and condition ids from the API become file names only when they
    are well-formed hex.
  - **Tax center fields** (additive; page code from before them ignores them, and the page reads
    files without them):
    - in `bettors/<address>.json`, each prediction's claim transaction (`stx`, the API's
      `settleTxHash`) and each decided leg's source-market resolution (leg element 11, `vt`,
      seconds: Polymarket's `umaEndDate`, else `closedTime` once closed, looked up for every
      decided leg at most about 150 Gamma requests a run and cached as `resolved` in the price
      cache); slips and question files carry neither;
    - `rd: {"<pick configuration>|<P|C>": ms}`, when the wallet redeemed the tokens its ledger
      held at a verdict that pays (`P.redemptionTimes` over its burns: Transfer holder → 0x0).
      `scripts/burns.mjs` reads them with `eth_getLogs` on Robinhood Chain one token at a time:
      the RPC spans at most 10M blocks for one address, 100,000 for several and 30,000 without
      one (read on 2026-10-03; the earlier whole-wallet read without an address was refused every
      run). Each token is read from the block of the first placement on its pick configuration
      (else Predict's launch block, 328,896) to the head, every holder's burns at once; a refused
      range takes the width the refusal names (else half) and keeps it, and the refusal is logged
      once a run. At most 10 calls a request and 300 a run (start blocks and block times
      included), paced. Each token's progress, width and burns are cached as `burnRead` in the
      price cache, so `--cache` scratch copies work and a run reads only new blocks; a token
      whose every holder has redeemed is not read again. A wallet's `rd` is written only once
      each position it held at a paying verdict is redeemed or read to the head.
      `P.ledger(norms, trades, addr, rd)` then dates held winnings by the wallet's own burn
      (else its earliest own claim, else not redeemed), and without `rd` keeps the older rule
      (its own claim on that side, else the latest claim on the pick configuration);
    - each win's `pa`: when its payout arrived, 1 with the transaction that settled it, else `[ms, tx]`; left out while
      none is known. The builder reads them from the transfers of the protocol's contract (`P.ESCROW`), which the API
      lists newest first (some 48,000 by 24 Dec 2026, the stakes among them): each build what is new since the last one,
      then the older ones from where the last build stopped, 150 pages in all (`PAYOUT_PAGES`, under a minute), so the
      first builds reach back to the launch bit by bit. They are kept in `data/cache/predict-payouts.json`
      (`readPayouts`), and matched to the wins by `P.matchPayouts`;
    - in a truncated file, `rows` with `rowsFmt: 1`: `[t, stakeW, pnlW, code, claimable s,
      verdict s, claim s, traded]` for every prediction of the wallet, either role (`P.taxRows`), `stakeW` and `pnlW` on
      its own money, with what a sponsor paid of the stake as a ninth element on a row that has any; a win's claim is
      its payout's (+32 in the code says so) and 0 while its tokens are still held (+64: the winner's tokens are gone and
      no claim is known);
    - trade rows carry `vt` where every leg's source time is known.
    Each new step runs in its own `try`/`catch`: a failure leaves its field out and never stops
    the snapshot.
  - **Complete history only:** an incomplete history (a time window hitting its page cap) writes
    no snapshot. The deploy workflow copies the snapshot repository into `data/` on each
  run, which is where the site reads it from; the Cloudflare timer (`cron/worker.js`) starts that workflow at :14
  and :44, a few minutes after each build, rather than waiting for GitHub's own schedule, which
  drops most of its runs. When GitHub refuses, it reads the workflow's state: one switched off by GitHub's rule for 60 days
  without a commit it switches on again, one switched off by hand it leaves off. Why a start was
  refused is in the Worker's logs (kept for some days in the Cloudflare dashboard) and, if the
  Worker has a secret `NTFY_TOPIC` (Settings → Variables and Secrets), pushed to that ntfy topic about
  twice a day while it lasts, with GitHub's status code at most. On the public domain every Predict page
  therefore renders from the snapshot; live
  queries (full-text question search, exchange-side account stats, 20-second tape) switch on
  automatically on an allowed origin such as localhost. Without any snapshot the browser
  builds the last 14 days itself.
  **Resolution data** does not depend on the Predict API at all: a Meridian question's
  `conditionId` is the Polymarket condition id, so the browser asks Polymarket's public Gamma
  API (`gamma-api.polymarket.com`, CORS-open) for the market and, for anything past its end or
  in resolution, reads the UMA CTF adapter (`getQuestion`) and the optimistic oracle
  (`getRequest`) on Polygon through a public RPC (`polygon-bor-rpc.publicnode.com`, fallback
  `1rpc.io`). That gives the proposer, the proposed outcome, the exact end of the challenge
  window and any disputer. Neg-risk (multi-outcome) markets use a different adapter
  (`0x69c47De9…`) that keys its request by Gamma's `negRiskRequestID` rather than `questionID`,
  so they are read through that id. Before the oracle has been read (or where it is never read,
  as on a slip page) a market Gamma marks *proposed* reads *Outcome proposed on UMA* with no time:
  Gamma's `updatedAt` is a batch-refresh stamp, not the proposal time.
* **Copy trading** (`/copytrade`, leaders) – every trading wallet scored for **copyability**, the
  question a copier actually has: not "who made money" but "how much of a leader's result would
  a follower keep, entering a minute later, at taker fees, against today's order books, with a
  position the size of the leader's median one but no more than $2,000?". The snapshot build
  gives each account a copy profile (`row.copy`): closed / open positions, hold-time buckets and
  median hold, median and 90th-percentile (nearest rank) entry notional, market mix (share of
  positions, closed and open), result per position in bps (gross and net of fees),
  largest-win concentration, profitable weeks among active weeks (Monday to Sunday, UTC, as on
  Predict), tenure and cadence, plus the frictions: slippage at the account's median size
  walked through today's books (`AN.bookSlippage`), the share of its 90th-percentile size that
  the asks within 1% of the mid absorb, taker fees, and the price drift exactly one and five
  minutes after each of its most recent fills (up to 400; `AN.fillDrift`, the price at that
  moment interpolated between one-minute oracle closes as the copy simulator prices a delay,
  candles from the TradingView endpoint fetched in 3,000-bar windows and shared across
  accounts). A fill more than 5% from the oracle at the time (a dust order that swept a parked
  far quote) is left out: notional-weighted it would outweigh every other fill. The
  per-position result is the plain mean over positions (a fixed-size copier gets each position
  in equal measure); from 10 positions on, the most extreme 5% on each side (at least one
  position) is winsorized so one jackpot or blow-up cannot carry it, below 10 it is the plain
  mean (the breakdown says which, from `nTrim`), with a t-statistic saying whether it is clear
  of the noise. Funding and mPerp position fees count on both sides (a copier holding the same
  position receives or pays them too, `posFeeBps`). "Copier keeps" (`AN.copyKeep`) = the share
  of that result left after a copier's own costs, in and out: the taker fees it pays beyond the
  leader's trading fees (`feesBps`), slippage for a $2,000 position (`AN.COPY_SIZE`, or the
  leader's median entry size when smaller) and the price move a minute after the leader's
  fills. Nothing a copier cannot count on is credited: a leader who paid more in fees, or a
  price that moved in the copier's favour after the leader's fills (a few bps on most leaders,
  mostly a resting order filled just before the price turned), counts as no cost, so it is
  never above 100% (until 2026-10-23 they counted as gains, and one leader making 1.7 bps a
  position read 877%). Where nothing would be left it says why instead of a share (user
  10-23: not "none"): *unrealized profit* when at least half the account's all-time PnL is in
  its open positions (with that amount under it), *too fast to copy* when the price's move in
  the minute after the leader's fills, in and out, is at least what the leader makes a trade,
  otherwise *edge too thin*; *no edge* when the leader's
  closed positions lose money on average, *not measured* where the fills or order books to
  measure it are missing. Under a share the cell says what it is a share of, the
  leader's average per closed position (*99% · of +2.47% a trade*): every position counts once
  whatever its size, as for a copier copying each at the same size, and open positions are
  not in it. The score (`AN.copyScore`, 0–100, computed on
  the site so the formula can change without a rebuild) puts results first, as the large
  exchanges rank their lead traders: 55% results (all-time PnL on a log scale, $10,000 or more
  for full marks, and ROI on deposits, 50% or more), 25% risk (drawdown, liquidations,
  profitable weeks, the largest win's share of all wins) and 20% copy friction (what a copier
  keeps 45%, hold times 25%, slippage 15%, depth for a 90th-percentile order 15%), each pillar
  a weighted mean of its measured parts (unmeasured parts are left out, not zeroed). Only hard
  limits cap it, with the reason shown: not profitable → 30; no trade for 30 days, a drawdown
  of 60% or more or a quarter of positions liquidated → 50; under $500 made all-time, or
  nothing left for a copier after its own costs by `AN.copyKeep` → 59 (listed, never Copyable); fewer than 3 closed positions means no score. Verdicts: Copyable
  (60+), Copy with care (45+), Hard to copy, Losing so far. Meridian's own accounts, its
  market maker (0x2f46…56b2) and the eight automated quoters (left out at the user's request
  10-23; thousands of orders a day, none from Meridian's app, following the price, measured on
  every account's orders 16–23 Oct: 0x5eee 2–5% either side on every market, 0xfb2b, 0x6dc0,
  0xce92, 0x5d47, 0x7d7b and 0xb056 small orders next to the price, 0x4716 a ladder 1–6% out on
  all 13 markets) are no traders to copy, so the list leaves them out (`AN.KNOWN`, kind maker;
  the Leaderboard keeps them, labelled "Quoting bot").
  Every row opens a breakdown with each part's value and reason, the score before caps (`raw`)
  and the caps that applied, the per-position waterfall from the leader's result to the
  copier's, hold-time strip, sizes, markets and track record. `js/dev/sim-leaders.mjs`
  runs twenty synthetic traders of very different styles (steady swing trader, profitable
  scalper, market maker, grid bot, whale, one-hit wonder, gambler, funding harvester, …)
  through the same pipeline against today's real books and prints the ranking with the
  expected verdict for each, so the formula is judged against what a copier wants rather than
  against whoever is on the exchange this week. Nothing on the page places orders; copying is
  done by the copy agent below, a program on the user's own machine with a Meridian linked
  signer.
* **Predict ideas from winning bettors** (a card on the Copy trading page, `P.ideasCard`).
  Predict is copied by hand, one slip at a time.
  - *Winning bettor:* at least 10 decided bets (`P.IDEAS.minDecided`), in profit, and more of
    them won than their locked odds implied.
  - *The record* (`rec` on every bettor row of the snapshot). Its figures:
    - bets, wins, and expected wins (the sum of the locked chances);
    - `luck`: the exact chance of that many wins or more if every bet had exactly the chance its
      odds priced (`P.luckOf`, the Poisson-binomial upper tail). It is stored unrounded, because
      the tiers compare it with their cutoffs (0.10017 rounded to 0.1 read as a good record).
    - The calculation is exact at any size: a bin that absorbs the tail keeps the work at bets ×
      wins.
  - *Bets, not predictions:* luck needs independent trials, but predictions that share a question
    share their fate.
    - Example: the same pick placed again; 0xec7a… had 11 predictions on 3 outcomes.
    - Predictions linked through shared questions (union-find over leg ids) are one bet. The link
      runs through chains: overlapping combos over a round of fixtures can make one bet of many
      predictions over several days (0x59e7…'s largest is 70 predictions on 148 questions), and
      the card's footer, the Record title and the record tooltip say so.
    - That bet is one real event: its largest-stake prediction, at that prediction's own odds and
      with its own result.
    - Averaging a group's odds while counting it won on most of its stake mixed a chance and an
      outcome that do not belong together. One big winning single could absorb the small losing
      combos around it.
    - Every decided prediction counts, sold or not: a copier holds a pick to the verdict. Leaving
      out what was sold dropped the losers bettors dumped mid-event.
    - Only an idea needs the bettor to still hold at least half its tokens.
    - Wallet files drop settled legs' ids, so a bettor page does not compute a record
      (`P.bettorSummary`); the snapshot's is the one.
  - *What the card shows:* the Record column and the bettor line under each slip show the
    bettor's won / lost and win rate as Meridian's app counts them (`appWon` / `appLost` /
    `appWinRate` in `predict-ideas.json`, from the bettor's snapshot row: its Positions Won / Lost
    and Win Rate, every prediction on its own, each at its verdict unless its tokens were sold before; the owner's call,
    2026-10-06). The record against the odds above, which the chip and *By luck* rest on, is in
    their tooltips. The two can read very differently (0x59e7…: 134W / 424L, 24.01% in the app;
    92 of 231 bets won where 79.8 were implied). An ideas file from before those fields shows the
    record against the odds, as before.
  - *Why wins, not money:* a long shot's payout is so skewed that a money-weighted z-score read
    one 49× hit among nine losses as a "5-sigma" record. Counted in wins, that bettor won 1
    where the odds implied 4.5, so it has no record at all. A long shot that hit still counts as
    one win, however much it paid, so a record of long shots can reach a tier on a few hits
    (0x7dbb…: 3 wins in 12 bets at 4.5–18%), and the page does not claim otherwise.
  - *Tiers:*
    - Strong at luck 1 in 50 or rarer and good at 1 in 10 (`P.IDEAS.strongLuck` / `goodLuck`).
    - When no winning bettor reaches good, the best record counts as good, so the list always has
      one to point at (the site owner's call, 2026-09-30).
    - Below good, the chip shows the figure ("luck 1 in 9").
    - These are plain thresholds: with some 140 bettors ranked by luck, luck alone gives about a
      tenth of them a "1 in 10" record. The card's footer says so with the snapshot's count
      (`tested` in `predict-ideas.json`): by luck alone, on average at most about tested × 0.1
      records at 1 in 10 and tested × 0.02 at 1 in 50, so a tier ranks records and does not show
      skill.
    - A stricter cut across all of them (Benjamini–Hochberg) left no one on 2026-09-30. The best
      was 17 of 24 bets won where 11.3 were implied, 1 in 105.
  - *An idea:* one of their predictions the site still offers to copy: undecided, every leg
    before the end time Meridian lists for it (a listed end, not a betting cutoff: Meridian has
    taken bets after it) and unsettled, and the bettor still holding at least half its tokens.
    The same picks placed again count once, with the count (×4). The page also leaves out a slip
    whose market has closed on Polymarket, or one on a game that has finished (Polymarket's game
    feed, `ended` on the market's event): its result is known, though Meridian may still take
    bets until the market resolves (on Oct 1 at 21:30 UTC, six of the seven slips listed were on
    Nations League games that had already finished; their listed end was 21:44).
  - *Ranking:* newest first by default, or by the bettor's record, or by the earliest listed end
    (*Ending soon*).
  - *No referral wording:* the page never mentions the referral code; every link to Meridian just
    carries it.
  - *Each idea shows:*
    - the bettor and its record;
    - the legs and the time to the earliest listed end among them;
    - the bettor's odds and stake;
    - Polymarket's chance for the whole slip now, and how far it moved since the bet. That is
      measured against Polymarket's chance at the bet, not the locked odds, which include the
      maker's margin; `≈` marks legs on one match or asset. Until Polymarket answers (or if it
      fails) the figure is Meridian's estimate from the snapshot, dimmed and marked *(snapshot)*;
    - **Copy to Meridian** (Meridian's page for the prediction with the referral code; see
      Slips) and **Slip**.
  - *Winning bettors* view: the list itself, with record, luck, PnL, ROI, wagered, open slips and
    last bet.
  - *Snapshot:* it writes `predict-ideas.json` (bettors and ideas, a few tens of KB), so the page
    does not load the Predict snapshot.
  - *Supply:* there are few ideas at any moment. Most winning bettors have not bet for weeks, so
    the card shows how many winning bettors there are when none has an open slip. A new slip
    appears with the first Predict snapshot built after it is placed (published every 30
    minutes), not within a set time.
* **Copy simulator** (`/copytrade/sim?address=…&sub=…`, the Simulate button on every leader)
  – replays a leader's positions as a follower with a chosen size (fixed dollars per position,
  or a percentage of the leader's quantity), delay (instant … 120 s), slippage (from today's
  books at your size, or a set number of bps) and market selection, since a chosen date.
  `js/copy/sim.js`: position episodes are rebuilt from the leader's public fills by signed net
  quantity per market (ordered by time, then by UUIDv7 id for fills in one millisecond), a fill
  that crosses zero being split into the close of one episode and the open of the next (this
  matched the exchange's own position list 44/44 and 31/31 on real accounts, reversals
  included); the exchange's position records anchor the reconstruction: at every recorded close
  the net quantity is forced to zero, so a liquidation (which leaves no fill) is closed at the
  position's average exit, and when the fill history (newest 3,000 fills) starts inside an older
  position the phantom is confined to that one episode instead of shifting every later one;
  episodes the window cannot have seen whole are flagged and left out, and the page's "Data
  limits" note says how many, together with positions lacking a record (funding unknown) and
  delayed fills without a candle. Sizing: fixed $ per position sizes on the leader's whole
  opening *order* (all of its fills, since real orders fill in pieces), adds then follow in
  proportion; fixed $ per fill sizes every entry fill; or a % of the leader's quantity. In the
  two fixed modes a position may grow to at most a maximum (the "max" field, five times the
  size by default, `S.MAX_SCALE`): a leader who opens small and scales in would otherwise make
  the copier's position any multiple of the size it asked for (a $923 position opened with an
  $8 order made a $226,804 "fixed $2,000" copy before the cap), and adds beyond it are skipped
  ("capped" on the position). In every mode a reduction cuts the copier's position by the same
  share as the leader's, so a capped position is still closed when the leader closes. Each of
  the leader's fills is copied at the one-minute
  oracle price `delay` seconds later (from the fill price to its minute's close inside the fill's
  minute, from the previous close to that minute's close afterwards), moved against the copier
  by the slippage, at the market's taker fee; funding and position fees are the leader's scaled
  by the copier's share of the leader's position size × time (they accrue with size held over
  time, so a leader who opens tiny and scales in does not inflate the copier's share), an open
  position's charged-but-unapplied funding (`fundingUsd`, `positionFeeUsd`) included; each
  episode takes the exchange's position record nearest its first fill (within 5 s, nearest
  pairs first, each record used once, so a fast flipper's episodes a second apart each get
  their own); open positions are marked at the current oracle price. The page shows the
  leader's P&L as Meridian's app shows it (the Leader P&L tile and column: Closed P&L without
  position fees, an open position gross at the mark; `T.leaderApp`, the site's net in the
  tooltip), and on the site's net basis, since the copier pays position fees too: copier vs
  leader net, the share kept (the copier's net against the leader's result scaled to the
  copier's size position by position, `T.leaderScaled`; the leader's curve is drawn the same
  way, while the Leader net tile stays in the leader's own dollars), per-position bps, costs
  split into fees / drift / slippage (drift signed as a cost everywhere: + = a worse price),
  funding, the copier's max drawdown, the cumulative curves of both, a latency-sensitivity
  table (the same copy at every delay, each delay counting its own fills without a candle)
  and every position with both sides' results, newest opened first. The start date is a UTC
  day. `sim-leaders.mjs --replay
  <style>` runs the engine on a synthetic leader and checks the arithmetic against the style's
  known parameters (the leader's cash flows are conserved exactly).
* **Paper copy** (the card under the simulator) – the same copier, live: a virtual account in
  the browser's localStorage (`js/copy/paper.js`, `md.paper.<sid>`, version 4).
  - **Source of truth:** the exchange's fill history (`/v1/order/fill`). An `OrderFill` stream
    message only schedules a sync `delay` seconds after the fill. Each fill is applied once,
    under its own id, with the leader's real quantity.
  - **Pricing:** a fill applied on time is priced at the live mark of that moment (`Ticker`
    stream, or the market price when the stream is quiet), so the delay cost is measured on the
    real tape. Fills found later (the tab was closed, the stream dropped; a 2-minute poll looks
    too) are priced at candle closes and marked "caught up". Catch-up resumes from the newest
    fill applied, not from the last visit.
  - **Sizing:** a fixed-size copy is sized on the leader's whole order (looked up by order id):
    what filled once the order is done, else what was asked. It is not sized on the first piece,
    and a reversal's new side is sized on the part of the order that opened it. It is capped per
    position like the simulator's. Fees and slippage are as set; funding accrues each minute at
    each market's latest hourly rate (the products re-read, cached 5 minutes) while a tab
    follows, counted once however many tabs are open.
  - **Settings:** exactly what the form shows when following starts, Run pressed or not: size,
    maximum, ratio, delay, slippage and the Markets filter. A fill in a market left out is
    marked seen and the leader's position there is kept as not the copy's (`pre`).
  - **Timing:** times are the exchange's clock (`/v1/time`), not the browser's. The history is
    read oldest first, so a page cap never drops the fills a later sync would need.
  - **Positions held before following:** following starts from the leader's open positions at
    that moment (`pre`). The copy does not hold them, so the leader cutting or closing one later
    is not a new position. A fill cuts the copy by the same share as the leader's whole position
    (the copied part plus `pre`), and only what goes past zero opens the other side. An add to one
    opens the copy at its share: `size` stands for the leader's whole position after it, in the agent
    too (an add of $12 to a position held for weeks used to open the full size).
    - The bug this fixed (reported 2026-09-25): following 0x7c75… while its ETH long was open,
      its closing sells became a $2,000 short that was later closed "at mark" for −$13.
  - **Reconciling:** after each sync the copy is lined up with the leader's actual open
    positions (`P.reconcile`), but not in a market with fills still to come or a leader fill in
    the last minute.
    - Leader flat, or on the other side: the copy is closed "at mark".
    - Leader smaller than its fills say: the copy is cut by the same share.
    - Leader larger: the extra is counted as the leader's own.
  - **Two tabs:** the newer copy of the account wins (a write counter plus the `storage` event).
  - **Rebuild:** recomputes the account from the fills since it started, at candle prices, from
    the leader's positions at that moment (rebuilt from its position records and fills).
    Accounts kept by an earlier version get a note offering it.
  - **The card:** realized (closed positions plus what the open ones already booked: partial
    closes, fees and funding), unrealized at the live mark against the cost of what is still
    held (`basis`, the exchange's average-cost convention: a reduction scales it down in
    proportion, so Avg entry stays the entry price), delay cost (+ = a cost; measured /
    modelled), fees and slippage, funding, open virtual positions and the mirrored-fill log
    (a reconcile cut that leaves the position open reads "cut at mark"). A position kept before
    the basis existed shows its result so far (partial closes, fees and funding included) under
    "Result so far" until Rebuild. Stop & discard removes the account.
* **Leader alerts** (the bell on any leader row, breakdown or simulator; the card on the Copy
  trading page) – follow up to 15 subaccounts and be told when one opens, adds to, reduces,
  closes or reverses a position, or is liquidated. `js/copy/alerts.js` subscribes to each
  followed account's `OrderFill` and `SubaccountLiquidation` streams (seeded from its open
  positions, resynced every ten minutes), groups the fills of one order for 2.5 s and classifies
  the order against the running position; a fill dated at or before the `updatedAt` of the
  position record last read is already inside that size and is not added again, so a resync
  landing mid-order cannot turn a close into a "reversed" alert. Until the positions have been
  read an order waits; a read that fails is tried again later like a stream that did not come up
  (the card says "not connected yet"), so nothing is told on a guess.
  What changed while nothing was listening is told as well, marked "seen after a gap": the sizes
  last known are kept in this browser (`md.alerts.book`), and every read after a reconnect, at a
  resync, by the tab that takes over or at the next visit within a day is compared with them and
  with the leader's position records of that time (`between`): a position that was closed or
  liquidated is told as that, whatever was opened after it (a second alert), and one opened and
  liquidated inside the gap is told too, without a size (its record does not say how much was left).
  Such an alert is dated at the market's last trade, or at the end of the position that was closed
  or liquidated, and sized at that position's own average price (no price is shown); a position
  opened and closed again inside the gap, or a size added and taken off again, is not told, and
  neither is anything the socket brought (a fill still on its way is waited for).
  The first read after following only sets the start. In a browser whose storage for the site is
  full the log is cut short and the sizes are dropped, so that a visit does not tell the same
  changes again; the card says so, and also when nothing could be stored at all. A liquidation's size is the
  position's (`sz` is signed, negative for a short: its sign gives the side, and the notional
  is never negative, so a minimum size does not drop a short's liquidation), dated at the
  event's time. Events and a minimum notional are configurable.
  Delivery: a toast on the site, a browser notification (permission asked on the page), and
  optionally an ntfy push to a phone (topic and server on the page, "Send a test"; the tab
  POSTs to the topic, which is the only secret: *Generate* fills in a random one, a guessable
  name is pointed out, and the server must be https, with plain http only on localhost). Alerts flow while a tab of the site is open in
  that browser; one tab is elected listener through a localStorage heartbeat so several tabs
  never double-send, the others mirror the log. History (last 200) is kept in localStorage.
* **Copy agent** (`#/copytrade/agent`, `agent/copy-agent.mjs`; on the site run locally only: the deploy
  leaves its page, `js/pages/copyagent.js` with index.html's `lazy-copyagent` template, and its four
  files out of the public site, and fails should a wallet signature request come back there; its
  address on the public site is a page that does not exist) – the copying itself, as a program
  the user runs on their own machine (Node 22+, one dependency: ethers). Non-custodial by
  construction: `keygen` makes a fresh key on that machine; `link` has it sign a Meridian
  `LinkSigner` message and prints the request; on the site the owner's wallet co-signs the same
  EIP-712 message (`eth_signTypedData_v4`) and the page POSTs both signatures to
  `/v1/linked-signer/link` (the API's CORS allows it). The exchange then treats the key as an
  API signer of that subaccount: submit and cancel orders only, never withdrawals, revocable
  from the same page. The site never sees a key. `run` follows the leaders in `config.json`
  over the exchange WebSocket (fills grouped per order, sized on the whole opening order), keeps
  a book per leader and market, and mirrors: open → sized order (fixed $ per position, counted
  on the quantity the leader ordered, or on its whole position when it already held one there, so
  an order cancelled after a partial fill gives a proportionally smaller copy where the simulator counts only what filled; fixed $ per leader
  order, per batch of its fills arriving within 1.2 s of each other, where the simulator's
  "$ per fill" sizes every entry fill; or a % of the leader's quantity, as in the simulator),
  add → in proportion, reduce → the same share of its own position (reduce-only), close → a
  close order (quantity 0, reduce-only), reverse → close then open, the new side sized on the
  rest of the leader's order (the part that closed the old position, added up over all of the
  order's groups of fills, is taken out, as paper copy does). A leader found flat on a re-read
  → close (or hold, by config); when the leader's last position record in that market is a
  liquidation (or a liquidation event prompted the re-read), the liquidation option applies
  instead, on every re-read, and a position held after a liquidation is no longer followed
  (an orphan). Every order is a limit IOC at the mark ± a slippage cap; market orders are not
  sent (an `execution.type` other than IOC stops the agent, as do `execution.slippageBps` over 500 and an
  `onTrip`, `onLeaderFlat`, `onLeaderLiquidation` or `onOrphan` value it does not know; market names in
  `risk.markets` match in any case), since in a book the market makers
  have left one fills at whatever is there. A close is a reduce-only IOC for what is held: at
  the slippage cap, then wider in steps (50, 100 bps) up to `execution.closeSlippageBps` (200 by
  default, at most 1000), each at the current mark. Where the mark has not moved for 5 minutes (an
  mPerp keeps the last oracle price while its underlying market is shut, and its book trades on)
  and the book's best price on the close's side lies beyond the cap, the close (a reduction too) is priced off that
  price instead, when it is within 10% of the mark, and its limit (that price less the step's cap)
  never goes past the mark ± 10%; a book further out is never followed, and the
  pending close's push says to close it by hand. What the widest leaves stays pending
  (`closing` in the state file): tried again from the refresh timer, 30 s doubling to 5 min,
  pushed once, with nothing else traded in that market meanwhile. Only dust below the market's
  minimum quantity (about $10) goes as the exchange's close order (quantity 0 + reduceOnly +
  close, a market order), the one order it takes for that size. Every order is
  EIP-712-signed with the domain and type strings from `/v1/rpc/config`, exactly as the
  official SDK does; the unfilled part of an opening or add is logged, never chased, and that
  of a reduction is tried again: within half a minute, then ever less often, each time up to the next
  cap of a close, with a push at the third miss (`cuts`; it used to wait for the leader's next reduction,
  so a cut of 90 % that missed left the copy at ten times its share). What the owner sells by hand
  meanwhile counts towards it (`owedAt`), as does an order that read as lost and went in late: one of
  those is only tried again after the last look for it, five and a half minutes on. Risk limits, checked before every new
  or larger position: max notional per market, max open positions, max leverage on equity,
  daily loss stop and drawdown stop (a trip makes the agent reduce-only, or close everything,
  until resumed), minimum order size, denied markets; one leader per market. The three size
  limits cut an order to what they allow rather than dropping it, so a leader scaling in is
  followed up to the cap; in the fixed modes a per-market cap of 0 is replaced by five times
  the size (logged at start), because proportional adds would otherwise make a position any
  multiple of the size. Pause blocks new and larger positions while closes and reductions keep
  following the leaders, as during a risk stop (to stop every order, stop the agent). A resume
  re-reads the account first, and a stop that would trip again at once counts afresh from then
  (today's loss from that equity, the drawdown peak at it). A local status
  port (127.0.0.1 only, origin-checked, token-guarded for pause / resume / close all) feeds
  the page's dashboard, which reads it only after **Connect to my agent** (or once an agent has
  answered in that browser: recent browsers ask before a site reaches the visitor's own computer)
  and slows to one read every 30 s while none answers; resume and close all from the page wait for `yes` typed in the agent's
  terminal, since the token sits in the site's browser storage (`status.siteControls`
  `direct` skips that, for an agent run without a terminal). The terminal is read only from the
  first such request on, so an agent started in the background (`&`, nohup) keeps running; one
  that should answer these requests runs in the foreground. Close all also pauses copying until it
  is resumed: a leader adding to a position just closed would otherwise open it afresh. The dashboard shows equity, day
  and peak change, leverage, own positions against the leaders', closes still pending, the
  latest 30 orders with their status and fill (the daily log files in `logs/`
  keep every one), the event log. `run --dry` sends every order
  to the exchange's dry-run endpoint instead (margin check, nothing placed) and keeps a virtual
  book, with what its closed trades won or lost and their fees in the equity its stops watch, so the whole loop can be
  watched before any money moves; `/simulate` on the status
  port feeds it a pretend leader fill. Each copy account has a state file of its own,
  `state-<first 8 characters of its id>.json`: with one for all, another subaccount in `config.json` took over the
  first one's loss baseline and pending closes, and sold positions over them. A dry run keeps its own too
  (`….dry.json`): sharing it, its virtual follows became the next live run's. An older agent's `state.json` is taken
  over at the first start when its last order is this account's. Logs in `agent/logs/`; ntfy push on rejected or lost
  orders, closes left pending, reductions that keep missing, risk stops, leader liquidations, a signer expiring or
  refused, five minutes without sight of the exchange (and when it is back), and an error that ends the agent. The page builds `config.json` from the followed leaders
  and the limits, lists and revokes signers, and shows the dashboard. The deploy publishes only
  `copy-agent.mjs`, `package.json`, `package-lock.json` and `config.example.json`. Keys, configs,
  link requests, state and logs are gitignored: everything in `agent/` except those four files.
  Hardening of the key-holding process:
  - **Pinned dependency.** ethers is pinned to 6.18.0 with its lockfile; install with
    `npm ci --ignore-scripts`.
  - **Key permissions.** `keygen` restricts `signer.key` to the current user (icacls on Windows,
    0600 elsewhere), and `run` warns if a key is still readable by others.
  - **Status port.** It needs its token on every request, `/status` included. The token comes from
    the page (random) or is generated into `control.token`; one shorter than 16 characters stops
    the agent. The port also checks the Host header (against DNS rebinding) and exact origins.
  - **Hard ceilings in every sizing mode.** Defaults are `maxOrderUsd` 1000 and `maxPositionUsd`
    5000; the start log warns when `sizing.size` is above the per-order ceiling. Sizes and limits
    are counted at the exchange's mark. A leader fill more than `maxPriceDeviationPct` (3%) off
    the mark, or older than `maxFillAgeMs` (15 s), opens nothing. Closes and reductions still
    follow.
  - **Strict arguments.** A typo that reaches the agent exits. `--dry`, `--dry-run`,
    `COPY_AGENT_DRY=1` or `npm run dry` / `npm start -- --dry` select the dry run, and the mode
    is printed unmistakably. A misspelt flag typed before npm's `--` (`npm start --dyr`) stays
    with npm and the agent starts live, so `npm run dry` is the safest way to a dry run.
  - **Strict settings.** A name in `config.json` the agent does not know stops it, with the one that was
    probably meant (`dailyLossstop` was passed over, and there was no loss stop); names starting with `$` or
    `_` are comments. With both loss stops at 0 the start says so.
  - **One agent per account.** A lock beside the state file (`….lock`) keeps a second one from starting, which would
    copy every order twice, and the dashboard's port is taken before anything is traded.
  - **Streams.** The exchange takes 50 on a connection: 16 leaders at most (three each), then as many markets' prices as
    fit, the rest read every 30 s; one that is refused is pushed. A message that makes no sense is passed over and the
    leaders are read again.
  - **Fails closed.** After a damaged state file the agent starts with its risk stop set (closes and reductions still
    follow the leaders), from the save before it when that one can be read, rather than clear a tripped stop.
  - **Clock.** The clock offset is measured again periodically and after a time rejection.
  - **ntfy.** A plain-http ntfy server other than localhost is refused.
  - **Linking.** The page's link step shows the signer it is about to authorise, and warns when it
    differs from the running agent's.
  - **Checksum.** The SHA-256 of `copy-agent.mjs` as published is
    `eb02104e27475521d02be2a04e3a01879bee8d8384e3057e09b8db7e84c8051f` (`tests/agent.test.mjs` fails when this line is
    stale). Check a download with `certutil -hashfile copy-agent.mjs SHA256` (Windows) or
    `shasum -a 256 copy-agent.mjs`; the page points here, a channel apart from the site that serves the file.
  - **Requests.** Each has a time limit (15 s for reads, 10 s for orders). Reads are tried again
    on no answer, a 5xx or a 429 (after its Retry-After, at most 30 s). An order is sent once:
    one whose submission got no answer or a 5xx is looked up by its clientOrderId among the
    account's newest orders before anything is concluded. Found, it is read back as usual; not
    found, it counts as placed only if the position moved (`unconfirmed`), else as rejected, and
    it is looked up again 30 s, 2 and 5 minutes later: one that went in late is owned as the copy
    it was meant to be. A final order's own `filled` counts over a positions read that lags behind it.
  - **Signer.** It is checked at start and hourly. Revoked, expired (past its `expiresAt` even
    while it still reads ACTIVE) or refused (401 / 403, or an order rejected for the signer or its
    expiry), it pauses the agent with one push; one expiring within three days is pushed daily. A
    key file ethers cannot read is reported without its content.
  - **Pushes.** Each gets 10 s and a refusal is logged; a rejected order (read back or refused at
    once) is pushed once per market every 10 minutes, so a burst cannot use up ntfy's limit before
    a stop's push.
  - **Markets.** Read again hourly: one listed after the start is copied from then on, and a fill
    in a market not known yet is listed as missed.
  - **Leader fills.** A fill whose side reads neither 0 / BUY nor 1 / SELL is not used; the
    leader's positions are read again instead. In fixed sizing, an opening whose leader order
    cannot be read is listed as missed rather than sized on its first piece.
  Facts the agent relies on, each checked against the exchange rather than assumed: a position's
  `size` is signed (long > 0) and its `fundingAccruedUsd` is positive when *paid* (the SDK's
  docstring says the opposite; the archive ledger, which reconciles to the cent, settles it:
  Σ positions = −Σ ledger on a closed account); the order submission response's `filled` is
  deprecated and always 0, so fills are read back from `GET /v1/order/{id}` until the status is
  final and the position is re-read until it reflects the order (status filled / partial /
  unfilled / rejected, with the exchange's `rejectedReason`); a close is quantity "0" +
  reduceOnly + close, and a reduce-only IOC on an existing position, both accepted by the
  dry-run endpoint; `GET /v1/order?subaccountId` lists a subaccount's orders newest first with
  their clientOrderId, which finds an order whose submission got no answer; `signedAt` must sit inside the exchange's clock tolerance, so the offset to
  `/v1/time` is measured and applied (this PC was 3 s off); a signer's `expiresAt` is in
  milliseconds and a revoked signer fails every order with `SignerRevoked`, on which the agent
  pauses. The agent cannot extend its signer itself (the exchange currently sets 90 days from
  linking): from 336 hours before the expiry the page's signer list offers Refresh
  (`RefreshLinkedSigner`, signed by the owner wallet, posted to `/v1/linked-signer/refresh`: same key, no
  restart), or a new key is made (`keygen --force`), linked on the page and the agent restarted. Link,
  Revoke and Refresh first switch the wallet to Robinhood Chain (wallets refuse typed data for another
  chain). Safety rules: one serial queue for every decision and order (two leader orders arriving
  together cannot both size against the same stale position); adds scale to what is actually
  held after partial fills; the state file (what is followed
  from whom, the leaders' sizes, stops, the order log) survives restarts. On start each leader's positions are compared with the
  sizes the last run saved, so a reduction made while the agent was down is mirrored and a close
  or a side change closes ours at once (a state file from an older agent, without those sizes,
  gets a warning for each followed market its leader traded since); open positions that a
  followed leader also holds are adopted, and the rest are flagged as orphans (left alone by
  every later opening, add or reversal there too, or closed with `onOrphan`); a leader whose
  positions could not be read is read before its next order is acted on. The leaders are
  re-read on every `PositionUpdate` hint (debounced per leader, so one leader's hint never
  cancels another's re-read) and liquidation hint, on every socket open (the first one too)
  and every five minutes (a socket silent for two minutes is closed, and one whose close never
  completes, as behind a stalled gateway, is replaced 10 s later), and a close, a reduction or
  a side change missed over a disconnect is mirrored (an opening is not chased); a re-read and the socket never count a fill twice: a position
  record's `updatedAt` is the time of its last fill, so a grouped fill dated at or before the
  record last read is already inside that size and only classifies the order, a record older than a fill already
  handled is not believed (the size known stays, and the leader is read again 3 s later: positions 8 s behind had the copy cut
  twice), and a re-read
  leaves markets alone whose fills are still being grouped (a resync landing mid-order used to
  be able to take a close for a reversal and open the other side); a reduction below the
  market's minimum quantity is carried and folded into the next reduction of that market, and an add below it is kept
  and bought with the leader's next pieces or adds there (`more`; an order filling in forty small pieces was never
  copied), with adds sized on what should be held and taken off a reduction still owed, so the copy stays
  the leader's share ("owed" and "to come" on the dashboard's positions; a close clears both); no order without a mark (only a dust close goes
  at market), no opening or add while the own-account read is more
  than two minutes stale or a leader's positions could not be read; the daily-loss and drawdown
  stops take deposits and withdrawals out (`/v1/token/transfer`, every page), counted from the
  day's first reading and from the time the drawdown peak was set, both kept in the state file
  across restarts (a state file from an older agent starts both afresh), so a transfer can
  neither trip nor mask them; while the transfers cannot be read the stops run on the last
  amounts read (kept there too), a withdrawal made since counting as a loss, and the
  dashboard says so; quantities are capped at the market's `maxQuantity` and rounded to its lot.
* **Copy history** (the last card of the Copy agent page) – attribution of what the agent did.
  Every mirrored order carries the leader's own fill price and time; the exchange's fills for
  the agent's orders attach to their order (from the `OrderFill` stream, backfilled from
  `/v1/order/fill` on start), and the page rebuilds the copy account's positions from those
  fills with the simulator's episode engine, each position attributed to the leader whose
  order opened it. Only what the agent opened counts (`CS.agentFills`): a reduction or close
  counts up to what the agent's own openings hold in that market, so closing a position it
  adopted at start, one traded by hand (Close all) or one whose opening order has left the
  1,000-order log adds no position. Per leader: closed and open positions, share profitable,
  P&L as Meridian's app shows it (`S.leaderResult`'s `app`: a closed position's Closed P&L,
  realized PnL less trading fees plus settled funding, without position fees; an open one's
  gross P&L at the mark, (mark − average entry) × size), the site's net in each cell's tooltip
  (the result less trading fees and mPerps position fees plus funding received: realized for
  closed positions, at the live mark for open ones; funding, position fees and liquidations
  from the exchange's position records), slippage of your fills against the leader's weighted
  by each fill's notional (positive = you paid more), average delay from the leader's fill to
  yours; a cumulative realized chart per leader; every position with its slippage and delay
  (the newest 40 listed). A close made after a resync has no leader price and is marked "at
  mark". Positions traded by hand on the same subaccount are not attributed.

The sidebar opens with labels on desktop and collapses to icons with the button at its bottom
(remembered per browser). Press `/` anywhere to jump to the search box. A thin progress line
under the top bar shows every page load; "How are these calculated?" (leaderboard, copy trading,
performance tab, tax center) opens the metric definitions below in a panel, and so does *What the figures mean* on
every page (the question mark in the top bar, on a phone an entry of More). The panel begins with *On this page*: the
labels, column headers and groups of choices of the page it was opened from with their explanations, each once, by card,
a tile's label also for a text on its figure (`MD.tips.onPage`).
Published snapshots
that are more than two hours old are flagged as stale wherever they are shown. Subaccounts that
never traded (the exchange's fee-collector account "earns" PnL from fees received) are tagged
*no trades* on the leaderboard, and the exchange's own subaccount 0x1598… (it took over a
liquidated trader's position and is credited the mPerps position fees) is tagged *exchange
account*; both are left out of the home ticker and the copy-trading leaders. The latter's row in
the snapshot carries `exchange: true` for the share cards, which call it an exchange account
rather than a trader of its style.

**Explanations without a mouse** (`js/tips.js`). The explanations are tooltips (`title`), which only a mouse finds. A finger
taps a label or a figure that does nothing by itself and reads the same text in a small box beside it (on a touch screen
such labels are dotted); where a tap does something (a link, a button, a field, a row that opens) it holds the place for half a
second instead, and the browser's own menu and text selection stay away then, but for a link whose tooltip is only its
address or id (open in a new tab, copy the link) and for a field to paste into. A button that is switched off says why at a tap. A
tap is answered as the finger lifts and needs no click, which a browser may not make of a tap on plain words. The
keyboard's focus shows the text of what it comes to. The next tap, scrolling, Escape and a page change close the box; a
screen reader is told its text. A phone's rows have no header, so a cell's label there answers with its column's text. A
new element needs nothing but a `title`; one with a hold of its own says so with `data-hold`.

**On a phone** (up to 720 px wide) the sidebar is a bar at the bottom with seven pages and *More*, each with a short name
under its icon (`bar` in `SECTIONS`, `js/app.js`; cut where the phone's own text size makes them too large), and the top bar holds the site's name over "unofficial", the page's name in
full and a magnifier that lays the search over it. `MD.setTopbar(text)` writes the page's name, which is its one `h1`: of
"Section · Page" a phone shows the page (`.wide-only` is for a wide screen, `.ph-only` for a phone); an account's or a bettor's head in the
bar takes the name as its second argument, for a screen reader, and a page with an `h1` of its own hands over an element.
The result comes first: a long explanation goes into `UI.explain(text, label)`, which shows it as it is on a wide screen and on
paper and behind one line on a phone ("How this is worked out"); what a reader must know (nothing here places orders, mostly older
bets) stays outside. An account's head takes two lines there, and since when it exists is among the Overview's first figures. A time axis too
narrow for all its dates has every second or third (`timeLabel` in `js/charts.js`), so that none touches the next. Controls answer
to a thumb over 40 px where there is room, small ones through an `::after` that reaches into the space around them.

**With a keyboard and a screen reader.** The shared parts do it, so a new page gets it by using them:

* A chart is a picture with a name made from its data (`js/charts.js`): what it shows (`opts.name`, else its card's heading,
  else `opts.label`), from when to when, the last, highest and lowest value; up to 12 bars one by one. It is written at every
  draw, also before Chart.js is there.
* `UI.error` is announced at once (`role="alert"`), the same failure drawn again only after a Retry; `UI.loading` after 0.8 s,
  and that it is there; an age that ticks never, but "updated" after a Refresh the reader pressed. `UI.say(text)` says anything else.
* `UI.tabs` is a bar of tabs: one stop for the Tab key, the arrow keys, Home and End move along it, Enter opens. A row or a line
  that opens something goes through `UI.opens` (`UI.table` does it for `onRow`): Tab reaches it, Enter opens it. A table's
  column without a heading gives its `name`. A box that scrolls and holds nothing to Tab to becomes a stop by itself.
* Dialogs keep the focus and give it back; a setting that draws the same page again leaves it on that setting (`js/router.js`),
  and so does a live re-render (`U.replace`, by `data-focus-key` or name). The focus ring shows on every control.
* Every page has one `h1`, and its headings go down in steps of one. Text is at least 4.5:1 on its ground (`--text-3` is the
  palest there is for words; red words on a red ground are `--red-ink`). Who asks their system for less motion gets none, scrolling
  to a place on the page included (`U.scrollTo`).

## Metric definitions

Where the site shows a figure under the same name as Meridian's app, it shows the app's figure,
computed the way the app computes it, and puts its own in that figure's tooltip with the
difference explained (the owner's call, 2026-10-06; the in-app definitions, `MD.DEFINITIONS` in
`js/app.js`, carry the full wording).

* **PnL** (interval), as shown = Meridian's Trade Stats (`AN.appStats`): the archive's running
  total of realized PnL + settled funding + trading fees (`appCum` per bucket in
  `AN.buildSeries`), plus the open positions' gross unrealized PnL (the live figure at the end).
  All-time is that figure now; 24h / 7d / 30d are its change since the end of the first archive
  bucket of the app's window (`AN.appWindow`: 24h hourly buckets from the start of the hour 24
  hours before the current one; 7d / 30d daily buckets from the UTC day holding the moment 7 or
  30 days before the current hour began). Funding counts when it settles, and mPerp position fees
  are not in it. **Volume** likewise: every bucket of the app's window, the first one whole;
  all-time the archive's total volume. The PnL chart plots the running total itself (not from 0
  at the window's start) and the daily bars its change per UTC day. Leaderboard rows built this
  way carry `basis: 'app'` and keep the site's figures in `sitePnl` / `siteVolume` / `siteRoi`; a
  row from an older build has the site's figure in `pnl` and says so in its tooltip.
* **Site's PnL** (interval, in the tooltips; drawdown and Sharpe use it) = realized PnL − trading
  fees − mPerp position fees + funding over the
  interval, plus the change in unrealized PnL from the start of the interval to now. Funding counts
  when the exchange charges it each hour, and mPerp position fees when it charges them, including
  what is charged to open positions and not yet settled into the balance; unrealized PnL is net of
  both at both ends: the archive's unrealized PnL is price-only, so each bucket is put on that
  basis from the archive's hourly funding history and its position-fee charges
  (`AN.netOfUnsettled`, `AN.netLive`; the position-fee charges are read from where they can matter,
  `AN.positionFeeFrom`, and where they cannot be read the fees owed now come off at the end only).
  Settled position fees are not in the exchange's daily ledger: they are the balance change it records no deposit,
  withdrawal, conversion, trade, fee or funding entry for (`posFee` in `AN.buildSeries`; the tax
  center books the same residual, from the mPerp pools only, in `js/tax/ledger.js`). An interval starts at the first
  archive bucket boundary at or after its nominal start (within 1 hour for 24h, 2 hours for 7d,
  8 hours for 30d); all-time starts at the subaccount's creation.
* **Equity** = Σ margin balances (all pools are USD-equivalent tokens) + net unrealized PnL
  (unrealized − unsettled funding − unsettled position fees): Meridian's Trade Equity. The equity
  chart is the app's (balance + gross unrealized PnL per bucket), the site's net value in its
  tooltip; a pool's figure is its balance, as the app's Balances table shows it.
* **Unrealized PnL**, as shown = Meridian's: (oracle − entry) × size, gross, with its P&L % the
  price move since the entry; the site's net figure (less unsettled funding and position fees)
  and its return on initial margin are in the tooltip.
* **Closed PnL** (positions history) = Meridian's Closed P&L: realized PnL − trading fees +
  settled funding, without position fees (`AN.closedPnl`); the site's net figure, which the win
  rate, profit factor and expectancy use, in the tooltip. **TP / SL** = the app's whole-position
  take-profit / stop-loss trigger prices, partial groups counted (`AN.appTpSl`); the site's
  nearest exit levels in the tooltip.
* **ROI** = PnL ÷ (equity at the start of the interval + deposits during it), on the app's
  window and figure as shown, on the site's in the tooltip.
* **Max drawdown** (on the site's PnL and its rolling windows) = largest peak-to-trough decline in the interval, as a percentage of a time-weighted
  return index (each bucket's gain on the capital it started with, plus that bucket's deposits, compounded), so
  deposits and withdrawals change nothing: losing $30 of $184 and then withdrawing the rest is a 16.6 % drawdown,
  not 100 %. Buckets are 1 hour for 24h, 2 hours for 7d, 8 hours for 30d and 1 day for all-time, on the
  leaderboard, the account page and the cards alike (`AN.resFor`); finer buckets catch swings inside a day, so a
  shorter interval can show a deeper drawdown than a longer one. The dollar figure (account page) is the loss
  since the high-water mark of the flow-adjusted PnL curve.
* **Sharpe** (on the site's PnL) = mean ÷ stdev of the drawdown's per-bucket returns (each bucket's gain
  on the equity it started with plus that bucket's deposits, so topping up or withdrawing and paying in
  again changes nothing), annualized, with the same buckets; shown only with at least 10 returns, at
  least 3 of them non-zero, that cover 5 days or more (`AN.SHARPE_DAYS`), so never for 24h. Its standard
  error is about √(365 ÷ days covered) (`AN.sharpeError`: 7 for a week, 3.5 for a month), and the
  leaderboard colours it only when it lies two of them from zero.
* **Win rate** = closed positions with positive net result (realized − trading fees − position
  fees + funding received − funding paid: the site's net figure) ÷ closed positions. On Predict,
  the won / lost records and win rates are the app's (the exchange's own counts, `P.appRecord` /
  `P.rowRecord`), the site's count at the verdict in the tooltip. **Trading style** is the average
  holding time of closed positions: Scalper < 1h, Intraday < 1d, Swing < 7d, otherwise Long-term.
* **Liquidation price** is an estimate from the app's pool maths: maintenance margin =
  notional × (1 / (2 × maxLeverage) + takerFee), solved per position with the equity left after
  the other positions' maintenance margin, the other positions held at their marks. The exchange itself
  liquidates at the maintenance margin without the fee (seen in 60 of 60 liquidations of December 2026),
  a touch later: the dashboard's liquidation map uses that price (`trigPrice`). "none" when
  even a fall to zero would not liquidate a long; a liquidation more than 500% from the mark is
  tagged ">500%".

## Notes / limits

* Funding sign: the position endpoints (`fundingUsd`, `fundingAccruedUsd`) and the archive's
  funding history (`fundingCharge`) report funding as positive when *paid*, the archive's
  `realizedFunding` as positive when *received*; the UI shows positive = received (green)
  everywhere.
* The leaderboard analyses the most recent 5,000 positions per account and the Archive API's
  1-hour, 2-hour, 8-hour and daily buckets for 24h / 7d / 30d / all-time, plus its hourly funding
  history (3-day windows) so funding counts when charged. With many hundreds of accounts a build
  takes a few minutes; the public rate limit is generous (20 000 points per window).
* Meridian's history API clamps ranges (e.g. 3 days at 1-hour resolution, 120 days at daily);
  the client chunks requests automatically.
* Nothing is written anywhere except `localStorage` (favorites, leaderboard snapshot, chart
  preference, the Tax center's report currency and the USDe opening lots entered there) and
  `sessionStorage` (the Tax center's frankfurter.dev and DefiLlama answers).

## Layout

```
index.html              shell + script order; the pages for an account, the dashboard, copy trading, its simulator and agent,
                        Predict and the Tax center, Chart.js and js/backup.js, in <template id="lazy-…"> groups: loaded on first need
                        (MD.need in js/router.js), or ahead of it once the first page stands
css/app.css             theme (Meridian palette, Geist font)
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
                        again at random) until data comes or it has stayed open for 30 s, and at once when the browser
                        is back online; one that no longer answers a ping is given up
js/analytics.js         series building, interval stats, position stats, margin state
js/charts.js            Chart.js wrappers
js/ui.js                tables, pagers, tiles, segmented controls, tabs, and what is said to a screen reader
js/tips.js              explanations without a mouse: a tooltip's text at a tap, a hold or the keyboard's focus
js/router.js            hash router; loads the groups of index.html (MD.need) and tells which page needs which (R.LAZY)
                        on the published site it goes by the real addresses, /leaderboard for what the code writes #/leaderboard
js/backup.js            the Favorites page's copy of what a visitor entered: saved to a file, checked, restored
js/pages/*.js           home, account, favorites, leaderboard, dashboard, tax, copytrade, copysim, copyagent, predict, status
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
scripts/build-fx.mjs    deploy-time official exchange rates for the tax center (data/fx/: ECB, NBP, Bank of Canada) and
                        DefiLlama's USDe/USD price (the USDe lots' market valuation)
scripts/check-snapshot.mjs  the deploy's gate for the Predict snapshot: published names only, JSON, caps on files and size, whole
                        and no step back; a refused one is replaced by the last accepted one
scripts/keep-live.mjs   the deploy: what a build failed to write (the leaderboard, an exchange-rate source) from the live site
scripts/deploy-health.mjs  after the deploy: fails the run when the live site does not answer as it should, or its data or the timer
                        has stopped: when first seen, after six hours, then daily
scripts/minify.mjs      the deploy: the scripts and stylesheets of dist/ made smaller, a source map beside each script
scripts/build-pages.mjs the deploy: a file for every page at its own address (the list of them), 404.html, sitemap.xml
scripts/check-pages.mjs the deploy: opens every page of the finished dist/ in Chrome; a broken one stops the run
scripts/version-assets.mjs  the deploy: every script and stylesheet named by its content (kept a year by browsers), the last two weeks' files kept
js/copy/sim.js          copy simulator engine: fills → position episodes → a copier's replay
js/copy/paper.js        paper copy: a virtual account mirroring a leader live, kept in localStorage
js/copy/alerts.js       leader alerts: followed accounts, WebSocket classification, toast / notification / ntfy
robots.txt              every page may be read (without it Cloudflare serves a text of its own there); the deploy adds the sitemap
worker/site.js          the site's Worker, asked only for what has no file: 404 for a file, its page for one account, wallet or slip
agent/copy-agent.mjs    the copy agent (runs on the user's machine): keygen, link, run [--dry], status
agent/package.json      its one dependency (ethers 6.18.0, pinned with package-lock.json); config.example.json documents every setting
js/dev/*                development only, not loaded by the site: sim-tax.js (a fake busy account for the tax center),
                        sim-leaders.mjs (twenty synthetic traders through the copyability score and the simulator)
js/predict/api.js       Predict (Sapience) GraphQL client; asks again after a 429, a network error, an HTTP 5xx or
                        the API's 8-second "Query timeout" (two more tries, 3 and 6 s apart); in the snapshot builder
                        (P.strict) an answer with errors beside its data is asked again the same way, then fails
js/predict/analytics.js Predict normalisation, aggregation, per-wallet slim records
js/predict/resolution.js Polymarket Gamma + UMA oracle resolution tracker
js/app.js               bootstrap, sidebar, global search
vendor/chart.umd.js     Chart.js 4 (MIT)
assets/                 the site's own mark (favicon.svg: three rising bars) and the fonts
Start-MeridianData.*    local static server
```
