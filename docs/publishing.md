# Publishing

How the site goes out, what watches it and how to go back. [← README](../README.md)

`.github/workflows/pages.yml` runs on every push, every 30 minutes and on demand. It builds the
perps snapshot (`data/leaderboard.json`, and `data/levels.json` for the maps and the markets' pages),
adds the Predict snapshot from the MeridianData-snapshots
repository, reads the Tax center's official exchange rates and the USDe/USD price (`data/fx/`, see
[tax.md](tax.md)), assembles `dist/` and deploys it. A builder that fails does not stop the
deploy: its file from the live site goes out again (`scripts/keep-live.mjs`: the leaderboard, the levels, each
exchange-rate source; a leaderboard file cut short counts as none, and a run that built no account
writes none, so the published file goes out with its own build time). The leaderboard comes from the build's
own copy in the Actions cache where that is no older: it has the curves the accounts' cards are drawn from,
which the published file is without ([sharing.md](sharing.md)). A health job after the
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
- the data in one of the two have stopped though it was built lately: its newest entry (`dataAt`) is over 24 hours old in the
  snapshot, over three hours in the leaderboard;
- the stops and liquidation prices (`data/levels.json`, as `home.json` sums it up) are over two hours old beside a current
  leaderboard: their part of the perps build fails, and the published file goes out again and again;
- an official exchange rate of the Tax center (`data/fx/index.json`) ends over a week ago;
- the Cloudflare timer has not dispatched a deploy for 75 minutes, or GitHub refuses to say;
- after a deploy: the site is not the one just deployed (`index.html` with this run's build id,
  `js/app.js` as JavaScript, `/leaderboard` with a page of its own, a wrong address as a 404, the
  data files as JSON, with a minute for Cloudflare's edge);
- in this run and the one before: the deploy did not take the newest Predict snapshot (below), could not open every page before it
  went out (below), or saw a test fail that this version had passed. One run alone had a slow machine, or GitHub was in trouble.

Each problem is told when it is first seen, again after six hours, then once a day while it lasts;
the runs between log a warning and stay green, as GitHub mails every red run and 48 mails a day would
be read by nobody. What was told when is kept between the runs in the Actions cache (`health.json`);
without it every problem counts as new. With a repository secret `NTFY_TOPIC` the same text is pushed
to ntfy, and one message more when a problem is over. Anybody who knows the topic can read it: nothing private goes there.

**What the site reads from others.** The same job asks now and then whether it is all still there (`scripts/check-sources.mjs`):
- every six hours each address of Meridian's API that the pages read, with the fields they use, and its live stream. A share
  or fund that has lost a third of its price since the last look was probably split: told once, as the number of its shares in
  `js/analytics.js`, from which the Dashboard has its market cap, is an old one then;
- once a day Polymarket, Kalshi, the exchange rates, the price of USDe, the market caps, the chains' nodes and ntfy (a recent
  answer with the fields the site uses), and whether the site's own Content-Security-Policy lets its pages ask each of them;
- once a day the words in which Meridian's app explains its Trade Stats, which the site shows under the same names. Other words
  than the day before are told once, as a hint to compare the definitions; a new release of the app alone is not, although it
  gives every file a new name;
- once a day how near the published Predict snapshot is to the gate's limits (below): from 70% on it is told, then weekly.

What stays wrong for two hours is told like any other problem; so is a part that could not be checked for a week. A service that
never let GitHub's machines in is left out. By hand: `node scripts/check-sources.mjs` (some 60 small requests, a second apart;
`exchange`, `services` or `app` for one part). When the pages start to read another address or field, or stop reading one, its
lists change with them: `tests/check-sources.test.mjs` says so.

Every scheduled run keeps the schedule on (`keepalive`). The perps build stops after 10 minutes whatever it waits on. A new run waits for the one in progress instead of
cancelling it. The timer itself (`cron/`) deploys from `.github/workflows/cron.yml` when it changes. With a secret
`NTFY_TOPIC` of its own it pushes when GitHub refuses a start, and from 14 days before that its GitHub token is about to end.
(Both settings of the type Secret, not Text: a deploy of the timer may print a text's value in its log, which anybody with a
GitHub account can read. One that was a Text until now needs a new value as well, as the log of an earlier deploy may
still show the old one: another topic, to which the phone has to be subscribed too, or a new token. The old token goes on
working until it is deleted on GitHub, under Settings → Developer settings → Personal access tokens.)

**What does not hold the data back.** The tests run before every deploy, also when only the data are new. A new version
has to pass them all, as written and once more on the smaller files (below). One that has, and is live, leaves an entry
in the Actions cache (`tests-ok-<tree>`, git's name for all its files together). From then on they run once per deploy,
as written, and one that fails only warns: what changed is the date, the machine or Node. The data go out, and the
health job tells it once the next run has seen it too (one slow machine of GitHub's is no reason for an alarm). Which
test it is mostly stands on the page of each such run, under “A test failed”, else in its log. So **while a test fails,
push or merge nothing but its repair**: any other change fails it too and holds the data back with it, until it is
reverted (a version taken back is the one from before, and its entry stays for a week). And look at what the test is
about: if it is figures, those on the site may be wrong until it is repaired.

Where the snapshot repository cannot be read, tried three times, the last accepted Predict snapshot goes out (below): the
one that was live, or one half an hour older.

**Smaller files.** `scripts/minify.mjs` takes comments, spaces and the long names inside functions out of the scripts and
stylesheets in `dist/` (esbuild; the scripts shrink to little more than half, and a visitor downloads a good third less).
Each file stays a file of its own, what the scripts share (`MD` and all that is on it) keeps its name, and the tests of
a new version run again over the result (`MD_SCRIPTS=dist`; the files of one that had passed are the same again). A source map
beside each script (`js/app.<hash>.js.map`, asked for by nothing but a browser's developer tools) shows the file there as it
is in the repository, and errors with its lines.

**Loaded when needed.** `index.html` loads what every page uses, with Home, Favorites, the Leaderboard and Data status. The
pages for an account, the dashboard, a market, copy trading, Predict and the Tax center come as groups of their own (`<template
id="lazy-…">`, `MD.need` in `js/router.js`), as do Chart.js and the Favorites page's copy (`js/backup.js`): the group of the page in the address right along with the
other scripts (the third inline script in `index.html`), the rest two seconds after the first page stands, one file after
the other, so the next page opens at once. A browser set to save data, or on a 2g line, loads a group only when it is needed.

**Every page is opened before it goes out.** `scripts/check-pages.mjs` serves the finished `dist/` the way the host does and
opens each page of the site at its address, with a few old links and a wrong address, in the Chrome of GitHub's runner,
about half a minute in all. An error nobody caught, one of the code's own that a page caught and printed (`UI.error` prints
those it shows), a script, stylesheet or font that does not load, something the Content-Security-Policy stops, a page that
stays empty or that a style takes off the screen (`display: none`), comes with the wrong status or does something without an
end while it is looked at (it is busy, sends messages, loads itself again at once) fails the run, with the page and the cause
in its message, and the live site stays as it is. A look ends once the page has been quiet for half a second, or five seconds
after its first words: what goes wrong later, on a narrow screen, while scrolling or at a click is not seen, nor is a part that
says “Loading…” for good. No other server is asked: Meridian's may be slow or down without holding up a deploy.

Where Chrome itself has trouble (it does not start, gives no answer, ends on the way) a second one goes on. For a version that
is live already, trouble in that one too, crashes all over it and pages that a slow machine left no time for are only a
warning. A new version waits for the next run then, as a page of it may be the cause, and the new data wait with it; it goes
out with a warning only where Chrome opens not even an empty window. If it waits again and again, take it back: the version
before goes out all the same. Locally: `node scripts/check-pages.mjs --dist <folder>` (`--only predict` for the pages with
that word in their address).

**An address for every page.** The published site has `/leaderboard`, `/predict/bettors` or `/account?address=0x…`, which
search engines and link previews can read. `scripts/build-pages.mjs` makes a file of `index.html` for each page, after the
cards: `dist/leaderboard.html` is what Cloudflare serves at `/leaderboard`, with that page's title, description and address
and a sentence for readers without JavaScript. (A browser too old to read the scripts says nothing by itself: a sentence in
`index.html` that the stylesheet shows after 8 seconds does; the router clears it away when it starts.) Its list (`PAGES`)
is where a new page is entered; the page check goes by it too. Each market of the day gets one as well (`/market/eth-usd`,
from the list in `data/levels.json`); a market listed since then has the page for all of them until the next deploy, from the
Worker (`worker/site.js`). The same step writes `404.html` (what is no page is answered with status 404 and *There is no page at this address*; for a mistyped id or name
the account's, the slip's or the market's page says what is wrong with it) and `sitemap.xml`, which `robots.txt` names.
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

**A light leaderboard.** The same step writes `data/leaderboard-lite.json`: `leaderboard.json` without what a row carries for its
copy score (`copy`) and its card (`curve`), 122 KB to load instead of 184. The Leaderboard and Favorites read that one
(`loadRemote(force, lite)` in `js/pages/leaderboard.js`); every other page, and these two where there is no light one, read the
whole file. It is cut from the file that goes out, after all else, so the two are always of one build. On `/leaderboard` the third
inline script in `index.html` asks for it before any other script has come: on a phone with 3G the first rows stand after
8.4 seconds, where it was 13.5 with one file that also had the curves.

**Names made of the content.** The deploy names every script and stylesheet by what is in it
(`js/app.js` → `js/app.<hash>.js`, `scripts/version-assets.mjs`, after the pages' files) and points every page to
those names; a page that asks for one otherwise fails the run. One name is one content for good, so `_headers`
lets browsers keep `js/`, `css/` and `vendor/` a year without asking again (the fonts and the icon in `assets/`, whose
names do not say what is in them, a month: a changed one needs a new name). For some seconds after a deploy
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
  account, wallet, slip or market without a file (`/predict/p/0x…`, a share link without a preview page) gets the file of its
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
  a deploy run that tests before it publishes; if it fails, nothing goes out, new data included, until it is
  reverted or repaired. The agent's package (ethers) handles the signing key and no test uses the real one: read what
  its release changed first.
- Nothing is checked out with stored credentials.
- From the snapshot repository, only regular JSON files in the published layout are copied
  (`scripts/check-snapshot.mjs`), at most 8,000 files and 150 MB in all (25 MB a file). The log
  says how near each limit is, with a warning from 70% on (for Cloudflare's 20,000 files too).
- The same gate refuses a Predict snapshot that is missing, empty or not whole: one that says it is
  incomplete (`health.complete`), was built over a week ago or in the future, lacks what its own
  lists name (the questions file, a wallet's, a question's or a slip file), or
  whose parts were built at different times, or a file of its own that holds nothing. It also
  refuses a step back from the accepted copy it keeps (renewed about every hour): one built
  before it, with over 5% fewer predictions or bettors, without a part that copy has, or with an
  empty list of questions.
  - The perps data and the code still go out: with the last accepted snapshot, a copy in the
    Actions cache renewed about every hour. The run warns, and the health job tells the reason once
    the next run says the same. So too when the snapshot repository cannot be read.
  - The run fails, and the previous deploy stays live, only without such a copy.
  - Where a step back is meant, run the workflow once by hand with *accept_drop* ticked (Actions →
    Snapshot & deploy → Run workflow).

The Predict snapshot is produced on a home connection, the Mac mini's kit (see
[predict.md](predict.md)), whichever host is used.
`_headers` sets cache and security headers on Cloudflare, including a Content-Security-Policy:
- Scripts may come only from the site itself, plus `index.html`'s three inline scripts (the other
  pages' files have the same), each allowed by its sha256. Recompute a hash when its script changes;
  `tests/cards.test.mjs` fails when they disagree.
- `connect-src` lists the APIs the site calls (the Tax center's rate and USDe price fallbacks, frankfurter.dev and
  DefiLlama's coins.llama.fi, included), and no other: `tests/cards.test.mjs` takes every host the scripts write, and each
  is allowed there or on the test's own list of those only links lead to. So a new API goes into `_headers` with the code
  that asks it, or the test fails. No bare `https:`, which would let an injected script send anything anywhere. So the
  page's own phone pushes go to ntfy.sh or a ntfy on the same machine (`AL.pageServerOk`); a self-hosted server works
  with the copy agent, which runs outside the browser. `Start-MeridianData.ps1` reads the same block from `_headers` when it starts.
- The share pages under `/a/` and `/p/` redirect through `js/share.js`. They avoid a meta refresh,
  because Facebook's crawler would follow it to the home page's card.
- User-supplied links (`href`/`src`) must be relative or http(s). `U.h` never writes raw HTML, and
  it turns objects in a text position into plain text.

## Going back

After a bad release, revert the commit and push (`git revert <commit>`): the tests
run and the site is the old one again in about six minutes, and stays so. Where that is not possible
quickly, the repository variable `DEPLOY_REF` (Settings → Secrets and variables → Actions →
Variables) names the version every run publishes until it is deleted: a full 40-character commit id
or a tag, not a short id.
- It holds back the site's pages and the deploy's own scripts, builders included. Data keeps updating.
- It does not hold back the workflow file and the health job (always main's), the timer (`cron/`),
  or the snapshot machine, which runs its own copy of the code: after a revert, run the kit's update
  script there too.
- While it is set nothing pushed goes live: every run says so in a warning.

A rollback in the Cloudflare dashboard lasts at most half an hour: the next run publishes main. Starting an
old run again (*Re-run all jobs*) is no way back: it publishes what main holds now. (GitHub offers that for 30 days. A run from
before 26 December 2026 may publish an old version or leave most pages out, until the next run; one of "Deploy the timer" from
before 30 December 2026 puts an old timer back, until that workflow is run anew.) *Re-run failed jobs*, where only the
health job is red, publishes nothing: that job alone looks at the live site again. (Under a run from 30 December 2026 or before
it raises a false alarm: it tells once more what that run had found, and takes the newer deploys since for a fault.) To stop every deploy, disable the workflow on its Actions page:
the timer leaves a workflow somebody switched off as it is.

## Data builds and the Data status page

The perps build has a time budget (`--budget` seconds, 9 minutes by default: four accounts are
built at a time and one takes two to three seconds from a PC, about half that on the Action's
runner; an active one with fills and candles takes more; the job has 15 minutes in all). Rows still being read
9.5 minutes after the build started (8 after the job did, where that is earlier) stop and are carried
over, as are the accounts not started by then, so the file is written before the step's 10-minute stop.
What a build keeps for the next is in `data/cache/perps-funding.json` (in GitHub's cache, never deployed;
the name is from when it held every account's funding charges): `books`, what an order of five sizes cost
in each market's books over the last 24 hours (the copy profiles count on the median), and `off`, what the
largest old winners gained off the market. Only an account's newest 400 fills are read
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
A few odd rows cost only their accounts. The build also stops when the exchange's archive has stood still for over
three hours (`archiveClock`): most of a row is made of the archive's answers, which look the same then, and old figures
would go out as built just now. `dataAt` in `leaderboard.json` and `home.json` (`lb`) says how far the archive went:
the exchange's figures of an account carry the time they were worked out (`asOf`: about every five minutes, for all
accounts at once), and its history has a row for every two hours up to the running ones. Of each, the newest over all
accounts counts; of the two, the one that ends first. The ages on the pages go by it (`UI.asOf`), not by the build. Every request has a 60 s
limit and is tried again on no answer, one that cannot be read, a 5xx or a 429 (after its Retry-After), the setup reads
once more after 20 s; an unreadable total volume counts as unknown, never as an inactive account;
a market whose book cannot be read is named (`booksMissing`); a candle window that fails is read
again next time instead of kept empty. Up to 5,000 positions are read per account (`posTrunc`
and a "+" on the count beyond that). The copy profile's leverage is the typical size ÷ the equity
the account traded with (its active days), none past the exchange's highest leverage, and its t
is left out when the results show no spread. It also holds what the label would have been 14, 30 and
45 days ago and what a copier made since (`past`; the totals are the snapshot's `track`), worked out
from the same answers: no request more, one or two seconds of processor time for all accounts. The Leaderboard, Copy
trading and Home say how many rows are carried or missing, and a carried row reads "older". `/status` (**Data status**, linked from the home page's footer and from every
"stale" note) shows both snapshots' age (the perps one's is that of its data; the Predict one's that of its build, with the
time of the newest prediction, its `dataAt`, beside it: hours can pass without a bet), builder, counts and build time, plus the exchange's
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

**The levels.** Once the leaderboard is written, the build reads the accounts that hold a position in it (95 of 554 on 28
December): their stops and targets, the orders that close a position, positions and balances, four accounts at a time.
`data/levels.json` (`levelsOf`, `AN.slimExits`) keeps of that what the Dashboard's two maps and the markets' pages are drawn
from, so that they stand at once, and the day's markets, for their addresses. It takes four requests an account and one for
the liquidator's pools, 377 that day, and has 70 KB (13 KB as sent). It gets two minutes at most and never more than the build
has left. Anybody can place stops by the thousand for nothing. So up to five pages of each kind of orders are read (200 each),
but no more than 60 pages past the first for all accounts together, the largest positions first (on 29 December one of 95
accounts had more than a page, a market maker), and over 3 MB the accounts with the most go in without theirs. What is left out
counts as not read whole. When five accounts in a row or one in ten cannot be read, or the time is up, the run only warns: the leaderboard
stands as it is, and the published levels go out again with their own age. Without the file, or with one over two hours old,
the Dashboard reads the accounts in the browser. `home.json` carries its age and size (`levels`), which Data status shows and
the health job watches.

## Privacy notes

* Fonts are self-hosted (`css/fonts.css`, `assets/fonts/`); no request goes to Google.
* The site sets no cookies and runs no analytics; favorites, paper accounts, alerts and preferences live in `localStorage`, which the browser is asked to keep (`U.keepStorage`: when something worth it is saved, once a week at most). A copy of them (*Save a copy*) is written on the visitor's own device. Leader alerts post to an ntfy topic only if one is entered.
* Visitors' browsers call Meridian's public APIs directly, so Meridian sees their IP addresses.
* An account's address in a page's address (`/account?address=0x…`) is part of the request to the site's host, Cloudflare,
  when the page is loaded; behind the `#` of the old links it stayed in the browser. No other site is told where a visitor
  comes from (`Referrer-Policy: no-referrer`).
* Snapshot commits are dated in UTC; the snapshot builder sends no identifying User-Agent.
* `js/api.js` contains the operator's Meridian referral code; remove it if the site should not be
  linkable to a Meridian account.
