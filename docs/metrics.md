# Metric definitions

[← README](../README.md)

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
* What the site keeps, it keeps in this browser only: in `localStorage` what a visitor entered or chose (favorites, followed
  leaders and paper copies, the address and token of a copy agent on this computer, recent searches and the last account,
  preferences, the Tax center's currency and opening lots) and copies of published data, in `sessionStorage` the Tax center's
  answers from frankfurter.dev and DefiLlama.
