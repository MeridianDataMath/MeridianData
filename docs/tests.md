# Tests

[← README](../README.md)

**After a change that visitors are meant to see**, run `GOLDEN=write node --test tests/golden.test.mjs` and read the diff of
`tests/golden/` before committing. These files hold every word, figure, tooltip and link of 23 pages, drawn from a small
invented exchange (`tests/_world.mjs`): the diff is the list of everything the commit changes for a visitor, on every page.
A change nobody meant shows there first. When a page needs a new address of the exchange, or a rare state broke once, add it
to `tests/_world.mjs`. The same exchange stands behind the browser check before each deploy (`scripts/check-pages.mjs`), which
opens an account, its tax page and its simulator with data on them. `tests/scope.test.mjs` lets the TypeScript compiler look
for names that do not exist (only that, no types); it needs `npm ci` and is skipped without.
The last test of `golden` names the pages that load the light leaderboard, and some that need the whole one.

`node --test --test-timeout=60000 --test-force-exit "tests/*.test.mjs"` (Node 22+, no dependencies, no network, about
half a minute) runs in the workflow before any data is built; a failure stops the job, so nothing is
deployed, unless this very version has passed them all and gone live in an earlier run ([publishing.md](publishing.md)).
(Those of a new version run once more first: a test that a stalling machine failed passes then, with a warning in the run;
a real fault fails twice.) The first three that failed are notes on the run's page at GitHub, with their place and the reason
(`tests/_notes.mjs`, a reporter beside the usual one): the log opens only for those who are signed in there. Of more only the
number is said, and of one that hung until the step was cut off nothing. What a failing test prints is no note: the usual report
goes through `tests/_spec.mjs`, in which GitHub finds no commands.
A test that writes files gets its folder from `tests/_tmp.mjs`, which removes it when the test is through, passed or not
(`tmp()`), or when the file is (`tmpOfFile()`, asked for at its top): what stays behind on the computer of whoever runs them
adds up, some of these files have 18 MB.
The tests load the site's own scripts the way the snapshot builder does and cover the money
math: the Predict secondary-market ledger with the cases checked against the exchange
(`predict-ledger`), the snapshot builder's reader of position-token burns against a fake RPC
that refuses wide ranges (`predict-burns`: the width the refusal names kept across runs, every
token read once to the head under each run's cap, a wallet's `rd` only once each position it held
at a paying verdict is accounted for), prediction semantics, result chips and a bettor page's headline figures
(`predict-analytics`), stakes a sponsor paid and a market maker's totals (`predict-sponsor`; on the wallet page, the
cards and in the tax report `predict-sponsor-views`), the makers' pages as drawn (`predict-makers-page`), the build's comparison with the exchange's account history
(`predict-exchange-check`), the Predict pages as drawn (with `tests/_predict.mjs`: `predict-vig-page`, the price of a
bet, what an average vig rests on and when a return gets a colour; `predict-ideas-page`, the card of ideas from winning
bettors; `predict-bettor-page`, a wallet's page from its file, live and
cut short, and the starred bettors; `predict-questions-page`, the tabs, filters and order, a question's own address, and the gap a failed request leaves;
`predict-snapshot-page`, where the data comes from and the Bettors table), the copy simulator's and paper copy's sizing, cap, reductions, funding
share, position records, cost basis and the money held at once (`copy-engines`), what their pages say about it
(`copytrade`: the doubts beside a label, what a share rests on, how the label would have done; `copysim`: the money behind a result,
the hindsight, the day the label was given), the copy agent's decisions (`agent`:
the lines between `@pure-begin` and `@pure-end` in `agent/copy-agent.mjs`, loaded on their own
since the agent needs ethers and a key) and its page's form against them (`agent-page`: every limit the agent knows is offered,
and nothing the page writes stops the agent), account analytics, the copy profile and the
copyability caps (`analytics`), the API client's time limit, retries, shared requests, answers it cannot
read, windows on the exchange's clock and the account page's kept funding windows (`api`), the
WebSocket client against a stand-in server (`stream`: subscribing again after a drop, the growing wait
when a server accepts and closes, a connection whose other end is gone, closing for good, what a hidden tab gives up), the leader alerts (`alerts`, `alerts-gap`: what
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
still while it loads (`steady`), live tables that go on under a resting pointer, a click and a selection (`redraw`, and as pages `live`), the stops and liquidation prices the build publishes (`levels`: the same as a visitor's own reading
gives, whose they are, and when no file is written), the maps drawn from them and a market's page (`markets`: before the
exchange has answered for one account, then no account read that holds nothing; without the file; every name of a market, and
one no file of the site has), the explanations at a tap, a hold and the keyboard's focus (`tips`), the deploy's smaller files and its look at every page (`pages-check`; `pages-chrome`: the same as a program, with a stand-in for Chrome, `tests/_chrome.mjs`), formatting and routing (`util`), the bar chart's value-axis
formatter (`charts`), the Tax center's time zones, periods and archive ledger (`tax-tz`,
`tax-periods`: also which year a report without one opens on, to the minute it changes, for each country's calendar;
`tax-ledger`: also each pool's level at the period's instants, the part of a split
day after the end left out), its exchange rates (`tax-fx`: each currency's source and
convention, the fallbacks, the session cache, the rate and rate date on every converted amount)
and the deploy-time rate builder (`fx-build`: parsers and checks on answers captured once from
the ECB, NBP, the Bank of Canada and DefiLlama's USDe price, in `tests/fixtures/fx/`), the
deploy's own scripts (`deploy`: the Predict snapshot gate and the accepted copy it falls back to,
the files kept from the live site when a build fails, what the workflow's steps hand each other;
`deploy-health`: what the health job counts as a problem and when it tells it; `check-sources`: what counts as a
change at the services the site reads, against a stand-in for all of them (`tests/_sources.mjs`), and that its lists name
what `js/` reads; `page-files`: the files of the pages and of the markets, the 404 page and the sitemap; `site-worker`:
what an address without a file gets; `timer`: the
Cloudflare timer against a stand-in GitHub; `build-limits`: the time limits of the Predict build; `build-predict` and
`build-perps`: whole builds against a stand-in exchange that lists too few predictions, refuses parts, leaves out a
field or stands still; `bet-prices`: the source's price at a bet against stand-ins of Polymarket and Kalshi, and a lost price cache against a published snapshot), and its per-fill core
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
every export button with its spinner and failure toast; the neutral *held > 1 yr* chip, left out of a UK report). The page
as it opens, with the invented exchange's clock moved (`tax-page`: the year it shows when the link names none and why, on New
Year's Eve in two zones, on 5 January, in July, for a wallet opened in the new year and for one with only Predict, and
that this year is in the files' links and not in the address; the way from the head to the files, which stay in view
while the tables above them fill in; the names of the isolated markets from the product list, one listed today too, in the
report, its files and on the account page; every file of the ZIP and of its own button with market names and questions that
would run as formulas, in both CSV styles).
