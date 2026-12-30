# Metric definitions

[← README](../README.md)

Where the site shows a figure under the same name as Meridian's app, it shows the app's figure (the
owner's call, 2026-10-06; the in-app definitions, `MD.DEFINITIONS` in `js/app.js`, carry the full
wording).

* **PnL, trading return, max drawdown, win rate** (interval) = the exchange's own, read from
  `/v1/subaccount/performance` (`A.performance`), which its app's Trade Stats show since
  24 December 2026. PnL = equity now − equity at the start − deposits + withdrawals, equity being
  balance + unrealized PnL, so funding and every fee are in it, each when it settles, the $1 the
  exchange takes of a withdrawal too (`withdrawFee` of `/v1/token`): an account that only withdrew is
  below zero by a dollar for each, and the tooltip says so (`AN.onlyWithdrew`); the Fees figures of the
  account page have it as well. The funding and position fees charged to open positions and not settled
  yet are not in it (`row.owed`, in the tooltip).
  The trading return compounds each hour's return on the money then in the account; the drawdown is its
  largest fall from an earlier peak at hourly closes; the win rate is over the positions closed in the
  interval, breakeven a win. 24h / 7d / 30d count back from the start of the current hour, all time
  (and an account younger than the interval) from the hour the subaccount was created in
  (`AN.startFor`).
* **Their history** comes from `/v1/subaccount/performance-history` (`A.performanceHistory`): equity,
  transfers, PnL and trading return per bucket of 1 hour (24h), 2 hours (7d), 8 hours (30d) or 1 day
  (all), in one request a range up to 120 days. The archive's PnL and return run on from the first
  bucket of a request; the reader turns them into what each bucket made, so requests join without a
  seam. In the first minutes of an hour the exchange's figures are still those of the hour before,
  so the rows are asked for from there on (`readAt`).
  `AN.periodStats` puts the two together: the curve starts at 0 and ends at the PnL, the bucket in
  progress takes what is left between the last whole bucket and now, and a first bucket that began
  before the interval counts from the interval's start. It is the one place where the account page,
  the cards and the leaderboard's rows get these figures.
* **Between two answers.** The exchange works its figures out anew about every five minutes
  (`asOf`). On an account's page `AN.upToNow` moves PnL, trading return and equity on by what the
  equity has moved since that moment, so the tiles, the chart's end and the card go with the state
  card beside them; not where the ledger is behind the balances or has a transfer in a bucket
  reaching past that moment, since a transfer is no gain, unless the exchange's own deposits and
  withdrawals of the interval are the ledger's: then the transfer was before its answer. An answer older than 15 minutes counts as
  none. The published leaderboard has the figures as the exchange gave them.
* **Without the exchange's figures** (it answers 503 until it has worked an account out, or a read
  fails) the same function works them out from the history, and without the history from the daily
  ledger (`AN.ledgerRows` of `AN.loadSeries`), by the same definition; the tooltip says so, and a
  leaderboard row carries `basis: 'own'`. The drawdown is then read at the buckets' ends, up to a day
  apart: a floor, and the account page writes "or larger" beside it (`ddFloor`). From the ledger
  alone the trading return of a bucket with a transfer is an estimate, and is called one (`exact`).
* **The control**: a build of the leaderboard also counts each account's all-time PnL by itself
  (the equity its figures are from − deposits + withdrawals of the ledger's running totals) and the
  closed positions and wins of its position list; how many accounts differ, and by how much at most,
  is on Data status (`AN.controlOf`, `control` in `leaderboard.json`). Where the exchange says 0
  for most of the accounts that made or lost money, no leaderboard is written and the last one stays.
* **Volume** = the traded notional of the app's window (`AN.appWindow`): 24h from the start of the
  hour 24 hours before the current one, 7d / 30d from the start of the UTC day holding the moment 7
  or 30 days before the current hour began; all time the archive's total.
* **Equity** = Σ margin balances (all pools are USD-equivalent tokens) + net unrealized PnL
  (unrealized − unsettled funding − unsettled position fees): Meridian's Trade Equity. The equity
  chart is the app's (balance + gross unrealized PnL per bucket); a pool's figure is its balance, as
  the app's Balances table shows it.
* **Unrealized PnL**, as shown = Meridian's: (oracle − entry) × size, gross, with its P&L % the
  price move since the entry; the site's net figure (less unsettled funding and position fees)
  and its return on initial margin are in the tooltip.
* **Closed PnL** (positions history) = Meridian's Closed P&L: realized PnL − trading fees +
  settled funding, without position fees (`AN.closedPnl`); the site's net figure, which the win
  rate, profit factor and expectancy use, in the tooltip. **TP / SL** = the app's whole-position
  take-profit / stop-loss trigger prices, partial groups counted (`AN.appTpSl`); the site's
  nearest exit levels in the tooltip.
* **ROI** = PnL ÷ (equity at the start of the interval + deposits during it).
* **Below the drawdown** the account page has the dollars of it for 24h (the largest fall of the PnL
  curve between its hours); for the longer ranges, whose curves have wider steps, from when to when the
  account fell, as the exchange gives it (`peakTime`, `troughTime`).
* **Sharpe** = the site's own: mean ÷ stdev of the returns of the history's buckets (each bucket's PnL
  on the equity it started with plus that bucket's deposits, so topping up or withdrawing and paying in
  again changes nothing), annualized; shown only with at least 10 returns that cover 5 days or more, so
  never for 24h, at least 3 of them made by trading (`AN.SHARPE`; a bucket moved by nothing but the fee of
  a withdrawal is none: `AN.feesAlone`, which Copy trading's record of weeks goes by as well). Its standard
  error is about √(365 ÷ days covered) (`AN.sharpeError`: 7 for a week, 3.5 for a month), and the
  leaderboard colours it only when it lies two of them from zero.
* **Ranked by a rate** (`AN.ranksBy`, `UI.sortRows`): sorted by ROI, max drawdown, win rate or Sharpe, the leaderboard lists
  the accounts with enough behind the figure first and the others after them, both in the order chosen, best or
  worst first; a line says where the others begin, they take no medal, nobody leaves and no figure changes. A return
  needs $100 of capital in the interval (`AN.capitalOf`), a drawdown the $100 and more than the fees of withdrawals
  (`AN.onlyWithdrew`), a win rate 10 closed positions, a Sharpe the $100 and two standard errors on the side looked
  at. Why these (554 accounts, 28 December 2026): four or five of the first ten by ROI had under $100, in every
  interval, while deposits that try the exchange out are $10 to $30; 69 % of the accounts with fewer than five closed
  positions had a win rate of 100 % or 0 %, 4 % of those with ten or more; and were a Sharpe clear of zero on either
  side enough, the 42 clear losers of all time would stand right behind its 14 clear winners.
* **On Predict** the won / lost records and win rates are the app's (the exchange's own counts, `P.appRecord` /
  `P.rowRecord`), the site's count at the verdict in the tooltip. **Trading style** is the average
  holding time of closed positions: Scalper < 1h, Intraday < 1d, Swing < 7d, otherwise Long-term.
* **Liquidation price** is an estimate from the app's pool maths: maintenance margin =
  notional × (the market's `maintenanceMargin` + takerFee; 1 / (2 × maxLeverage), what it is on every market so
  far, stands in where the product list gives none), solved per position with the equity left after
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
* The isolated markets (mPerps) are those whose `marginMode` is ISOLATED in the exchange's product list, and the
  only ones that charge position fees. New ones are listed without notice: a text that names them takes the names
  from that list (`AN.mperpText`), none is written into the code.
* The leaderboard analyses the most recent 5,000 positions per account and the Archive API's
  1-hour, 2-hour, 8-hour and daily buckets for 24h / 7d / 30d / all-time. With many hundreds of
  accounts a build takes a few minutes; the public rate limit is generous (20 000 points per window).
* Meridian's history API limits ranges (3 days at 1-hour resolution, 7 at 2 hours, 30 at 8 hours,
  120 at daily); the client chunks requests automatically (`A.history`).
* What the site keeps, it keeps in this browser only: in `localStorage` what a visitor entered or chose (favorites, followed
  leaders and paper copies, the address and token of a copy agent on this computer, recent searches and the last account,
  preferences, the Tax center's currency and opening lots) and copies of published data, in `sessionStorage` the Tax center's
  answers from frankfurter.dev and DefiLlama, how far down each page of the tab was read, the code that came with a shared
  slip's link (for that slip's own buttons), and how often the page has reloaded itself because a script did not load.
