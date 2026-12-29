# Tax center

(`/tax?address=0x…`; the page is `js/pages/tax.js`, its parts `js/tax/*.js` under `MD.tax`) – tax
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
  shared link reproduces the report; only a year the page chose itself is not (*The year it opens on*, below):

  | Link parameter | What it sets | Default |
  |---|---|---|
  | `address`, `sub` | wallet; subaccount when there are several | the last account viewed; its first subaccount (both written into the link silently) |
  | `fy` | fiscal-year preset: `uk`, `au`, `nz`, `in`, `za`, `pk` | calendar year (left out of the link) |
  | `year` | the calendar year the fiscal year starts in | the last finished year, or the running one (below); not written into the link before the reader chose it |
  | `from`, `to` | a custom range of local dates, both included | none (the fiscal year) |
  | `tz` | IANA time zone | from the preset (below), written into the link silently |
  | `ccy`, `src` | report currency; `src=ecb` takes the ECB's rates for PLN or CAD | USD, or the last one chosen in this browser (the currency is written into the link silently, USD too) |
  | `pdate` | Predict date basis: `claimable`, `verdict` | claim (left out of the link) |
  | `lot`, `lscope`, `px`, `dep` | USDe lots: method, scope (`global` whenever `lot=uk`), `market` valuation, `disposal` deposit reading | none chosen (the lots are built on request) |

  The page, top to bottom: the head (**Files (CSV, ZIP)** leads to the files at the end of the report, with the
  keyboard on the ZIP of everything; **Print / PDF**) and the controls (preset, year chips, custom from / to in
  local dates, time zone, report currency, rate source for PLN and CAD; every control named for screen readers by
  the text it shows); notices (a refused range, a year with no activity, a rate source stepped down, which year the
  page chose); the perps card (period line in local time and UTC, tiles, the rate line, the trade detail's progress
  and checks, the balance reconciliation); *Results, costs and transfers*; *Gains and losses by class*; *Holdings at
  period start and end*; net result by month, the quarterly and monthly tables; *By market*; *Disposals*; *Closed
  positions*; *All transactions*; *Files (CSV, ZIP)*; *Meridian Predict*; *USDe lots*; *What counts on Meridian*
  (notes, the disclaimer, the methodology on request); and a print-only *Report identity and methodology* block. The
  files stay where the head's button has put them while what is above them fills in, until the reader scrolls, taps
  or types (js/pages/tax.js; Safari holds nothing in place by itself). A wallet with no perps subaccount gets
  the controls, a note saying so with the period and rate lines, the Predict card, the USDe lots, the holdings, a
  files card (ZIP, summary, classes, import notes), the disclaimer and the methodology.
* *The year it opens on* (`PER.resolve`) – with no `year=` and no range in the link: the last finished fiscal year
  while the running one is less than six months old, then the running one. A year's records are needed once it is
  over; on 1 January the page used to open on a year a few hours long, and its files said so in their names only. A
  wallet whose perps subaccount was opened in the running year gets that one (the finished one would be empty); one
  that has only Meridian Predict, or a subaccount of unknown age, gets the finished one. Each preset's own calendar
  and zone count: the United Kingdom's year before is shown from 6 April to 5 October. One line above the report
  says which year is shown and why, with a link to the other; a year in the link always wins, and then there is no
  line. The chosen year is not written into the link: a link without one asks for the report that is due when it is
  opened, so a bookmark made in January 2027 opens 2027's in January 2028 and says so, where a year written silently
  would pass for the reader's own choice and open the wrong one without a word. A press on a year chip, the lit one
  too, writes `year=`, for a link that shall stay on that year. A file is about one year for good: its `Report link`
  always names it.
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
  with no activity, or a custom range that is not a real, ordered pair of days (2026-02-30, a start after the end),
  is said in a note, and the page shows the year it would have opened on. The period line reads like `6 Apr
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
    Bank of Canada by 16:30 in Ottawa) takes the rate before until the next deploy; where that is the last day of a
    period that has ended (a year is over in Auckland and Sydney hours before Frankfurt publishes), a notice and the
    files' rate notes say so.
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
  included; an mPerp (`marginMode` ISOLATED in the exchange's product list) is by its base asset a commodity, an
  equity-ETF or a stock one, and one the site has no other category for is a stock; a currency or a pre-IPO company
  goes by its ticker, `Other · <ticker>` (none is listed). Files made before site version 2026-12-29.1 have each
  stock under its ticker; the `Classes` row says so. Which markets a class holds today, and which charge position
  fees, the texts take from the product list (`AN.mperpText`): never write their names into a text.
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
  * **Sponsored stakes** (see *Sponsored stakes* in [predict.md](predict.md)): what a sponsor paid of a stake is no cost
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
    the reader's own, which the card and the lots' methodology say. A competition prize is such a transfer
    too (Meridian pays it in USDe straight to the Predict wallet): it is in no result, which the Predict card, the
    methodology and the lots card say. With them the flows are compared with the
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
* *Files* (`exports.js`, one registry for the buttons, the ZIP and the files card's text) – each file is one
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
  * **The files card** says, from the registry, which files add the report currency beside each amount, which
    add only the net, which have none, and which are per event, per UTC day, per position or period totals.
* *Methodology, import notes and the ZIP* (`methodology.js`, `zip.js`) – one record per report, as key, value
  rows: report, disclaimer, wallet, subaccount (its ID), the wallet's other subaccounts (their IDs: each has a report
  of its own, and Meridian Predict, which belongs to the wallet, is the same in all of them), Predict wallet, report link (with its year,
  also where the page chose it), period (local and the exact UTC instants), fiscal year, time zone, report currency, rate source, rate rule (with the holiday rule and
  the date convention), latest rate and rate notes, how times count, USDe valuation, perps disposals, perps fees,
  proceeds and costs, funding and position fees (both readings), holding period, Meridian Predict (the basis used
  and the others computed beside it) and its data (snapshot build time or live), USDe lots (method, scope,
  readings, opening lots, or not computed), the tax-tool files, data sources, completeness (truncations, failed
  checks, netted or daily days, an incomplete Predict file), generated (UTC) and site version. A file's own rows
  join it (the holdings' and the lots' describe rows, the classes' and Form 8949's notes: a new key before Data
  sources, except the lots' Form 1040 fact line, right after Time zone) and its `Completeness` row is its own. It is shown on screen (*Methodology of this report*, under the notes), printed, written first in
  every report file, and in the ZIP. **Import notes (methodology.txt)** (files card and Predict card)
  holds the record, each tool file with what it misses, and the tools' notes (headers, tags, UTC, daily rows).
  **Download everything (ZIP)**, first in the files card (stored entries, UTF-8 names, CRC-32, no dependency), waits for the trade detail,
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
  buttons, the line about the year shown and the definitions link are left out. On a phone (`max-width: 720px`, screens only) the results,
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
  balance; the Predict record plus the secondary market against the Realized PnL tile. The tests
  ([tests.md](tests.md)) and the end-to-end check below also hold each closed position's settlements against the exchange's `fundingAccruedUsd`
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
  no network) except `load.js`, `fx.load` / `fx.usde` and `ui.js`, so the tests load them in Node (see
  [tests.md](tests.md)). `js/dev/sim-tax.js` (not loaded by the site) fakes a busy two-year account whose daily and hourly ledger
  is built from the same events, one position per market at a time, with its own position fills and no hourly
  funding charges (funding nets per UTC day), answering for its own account without calling the exchange:
  `MDSim.install()` in the console, then open `#/tax?address=<its address>`; the report reconciles, every UTC day
  and every position.

[← README](../README.md)
