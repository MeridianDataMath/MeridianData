# Home, accounts, leaderboard, dashboard and markets

[← README](../README.md)

The addresses of all pages: `/`, `/dashboard`, `/market/<ticker>` (`/market/eth-usd`; `/market` lists them),
`/account?address=0x…`, `/favorites`, `/leaderboard`, `/copytrade`, `/copytrade/sim`, `/tax`,
`/predict`, `/predict/bettors`, `/predict/bettor?address=0x…`, `/predict/questions`, `/predict/makers`,
`/predict/vig`, `/predict/p/<prediction id>` and `/status`. A copy run locally has the same ones behind a `#`
(`#/leaderboard`), and one more, the copy agent's (`#/copytrade/agent`). A dialog can have an address too
(`MD.router.dialog`, so far a question's): one parameter of its page opens it, and a change of that one alone, by Back, Forward or a
link, leaves the page as it stands.

## On every page

The sidebar opens with labels on desktop and collapses to icons with the button at its bottom
(remembered per browser). Press `/` anywhere to jump to the search box. It opens a market by its ticker, its asset or the
asset's name in any case (`eth`, `ETH-USD`, `gold`: `AN.marketOf`), an account by its wallet address or subaccount ID, a slip
by its id, and what a link to one of them leads to; Home's search does the same. A thin progress line
under the top bar shows every page load; "How are these calculated?" (leaderboard, copy trading,
performance tab, tax center) opens the [metric definitions](metrics.md) in a panel, and so does *What the figures mean* on
every page (the question mark in the top bar, on a phone an entry of More). The panel begins with *On this page*: the
labels, column headers and groups of choices of the page it was opened from with their explanations, each once, by card,
a tile's label also for a text on its figure (`MD.tips.onPage`).
Published snapshots
that are more than two hours old (the perps one by its data, the Predict one by its build) are flagged as stale wherever they are shown. Subaccounts that
never traded and yet have a PnL are tagged *no trades* on the leaderboard (those below zero are so by the
fees of their withdrawals), or *inactive* where they are empty as well. The exchange's own two carry their names there: its fee collector, which "earns" PnL from
the fees it receives, and its liquidator account 0x1598… (it takes over liquidated traders' positions
and is credited the mPerps position fees). All of them are left out of Home's top wallets and the
copy-trading leaders. The rows of the exchange's two in the snapshot carry `exchange: true` for the share cards, which
name them (or say exchange account) instead of a trading style.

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
bets) stays outside. On a laptop two cards side by side leave each table 479 to 560 px: one that fits there says `phone: { half: true }`
and stays a table (the others become phone rows under 560 px), and a cell that may take a second line has the class `cell-wrap` (`cell-tight`: only in a table narrower than 1,060 px), so
that from 1280 px on no table is wider than its card. An account's head takes two lines there, and since when it exists is among the Overview's first figures. A time axis too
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

**Live tables and feeds.** A page draws a live part whole at every tick and hands it to `U.replaceLive` (`js/util.js`), which
changes only what differs. A row under the pointer, with the focus or with its tooltip open stays the same element and shows the
newest figures, and a click on it acts on the newest data. A new live part keeps to four rules:

* its rows have a key (`rowKey` of `UI.table`; `data-focus-key` on a row of a feed);
* its handlers come from `U.h` or `U.hear`, never from `addEventListener`, and find their element as `e.currentTarget`;
* it is made anew at every draw: an element kept to write to later has no place in it;
* a feed, whose rows slide away under a click, has the class `pause-hover`: it holds still under the pointer or the keyboard's
focus, and the title over it says so ("paused, as of 14:03:22"). A row that came in says when (`newAt`) and flashes once (`U.justIn`).

Rows change places only while no button is pressed on them and no text in them is selected. The account page's order book draws at
most twice a second.

**The reader's place.** Back, Forward, a reload and a tab that a phone had put away show a page where it was left, a new link shows
its top (`js/router.js`, by the entry of the tab's history). Pages fill in as their data comes, so the place is looked for up to 20
seconds, but only until the reader does something.

## Home

The search, large; a card of the top wallets (traders, by all-time PnL)
from the latest leaderboard snapshot; exchange stats, read again every minute (after a read that failed
they say "as of" when, and the biggest positions how many books could not be read). Under the search: your first eight
favorites in your own order (a mouse drags one along the line; a finger holds it, then drags;
Shift+←/→ from the keyboard) under the names you give them (right-click or hold one: a small
dialog, which can also unfavorite it), then up to three recent searches while there is room;
the sections follow (Markets dashboard, Favorites, Leaderboard, …).

## Account

* *Overview* – equity / balance / margin per pool (USD cross pool + one isolated pool per
  mPerp), estimated liquidation prices, chart of PnL · Volume · Balance · Equity · Funding ·
  Fees (cumulative or per bucket, 24h / 7d / 30d / all time), interval stats, and tables for
  open positions, orders & stops, fills, position history and deposits/withdrawals/conversions.
  PnL, trading return, win rate, drawdown and volume, the PnL and equity charts, unrealized PnL
  with its P&L %, Closed PnL, TP / SL and the pool figures are Meridian's own (see
  [metrics.md](metrics.md)); the line over the tiles says since when they count, and up to when where
  that is more than ten minutes ago. The tiles are read again with every auto-refresh, and go on
  with the equity between two answers of the exchange; the state card never waits for them. The Funding tile counts funding when it is charged (what the open
  positions owe included; "Funding settled" when the hourly charges cannot be read: they are read
  only where there can be any, and for all time only for the Funding chart), Fees include the mPerp
  position fees and the fees of withdrawals, Sharpe is the site's. Line charts plot each archive bucket at its end and end on the
  live figures; the all-time bars are UTC days. Auto-refresh reloads the history whenever a balance
  moves (a close, funding settlement, fee or transfer) and once an hour. The tables under it come in the order an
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
* *Performance* – PnL, ROI, trading return, win rate, profit factor, expectancy, max drawdown,
  Sharpe, trading style, per-market breakdown, cumulative and daily PnL charts (the line ends on the
  all-time total and the days add up to it, live unrealized PnL included); funding includes the open positions' unsettled funding, fees the
  mPerp position fees and the fees of withdrawals.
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

## Favorites

Starred accounts with live equity, in the home page's order, with the names
given there (a row's pencil names it too; stored in this browser only: `U.favorites`, label,
reorder). The figures are read again every minute while the page is visible (40 accounts a minute,
the longest unread first) and their age stands beside the title; an account whose read fails keeps its
last figures, marked with their age. When the exchange refuses more for now or does not answer, the
round ends there: the rest are marked too, and come first a minute later. A star set or removed in
another tab shows at once.
- **Bettors**: the star on a wallet's Predict page (`U.bettors`, a list of its own: every other page takes a favorite for a
  perps subaccount). The card under the accounts (`P.starred` in `js/pages/predict.js`, loaded only where somebody is starred)
  reads each one's `data/bettors/<address>.json` and shows its open positions as the app counts them, their stakes, how many
  of its predictions were decided since it was starred and what its PnL gained since (`P.datedResults`), then the newest ten
  positions all of them hold. Nothing is asked of the exchange, so it is as old as the Predict snapshot, and says so.
- **A copy of what a visitor entered** (`js/backup.js`): a browser may delete what the site keeps in it (Safari does
  after seven days without a visit). The card *Kept in this browser only* under the list counts what there is: favorites, starred bettors,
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

## Leaderboard

Every subaccount on the exchange, ranked; sortable columns and filters for
interval (24h/7d/30d/all; it opens on all time, by PnL: on 30d until 2026-11-10), equity,
volume, PnL, ROI, win rate, Sharpe, max drawdown, trading
style. Every figure but equity, positions and trading style follows the interval; all but ROI and
Sharpe are Meridian's own (see [metrics.md](metrics.md)). **#** is the account's rank on the whole leaderboard in the current
sort, also while a search or filter hides other rows. A snapshot is published every 30 minutes
by the deploy workflow; **Update** rebuilds one in your browser (about ten API calls per account,
a few minutes), cached in `localStorage`; cancelling it drops the partial build and keeps
the snapshot shown. The page never starts such a build by itself: a published snapshot that is old shows its age,
and where there is none at all, as in a fresh copy of the site, the page says so and offers the build with a button.
Such a copy gets the published data with `node scripts/keep-live.mjs --all`, about a dozen files from the published site.
Subaccounts that never traded and yet have a PnL are tagged *no trades*, empty ones *inactive*; the exchange's own two,
its fee collector and its liquidator account 0x1598…, carry their names (`AN.KNOWN`).

Sorted by a rate, the accounts with too little behind it (small capital, few closed positions, a drawdown of
withdrawal fees alone, a Sharpe within chance) come after the others, under a line that says so
([metrics.md](metrics.md), *Ranked by a rate*). Coming back to the page shows the snapshot read before at once, and a
newer one as soon as it is here.

## Dashboard

All markets with live mark price, 24h change, bid/ask, funding, open interest
(long + short, as Meridian reports it), 24h volume (traded quantity × current mark price),
sparkline and mPerp closure windows, sorted within each category by the column clicked (as the
Funding table; both orders are in the address, `sort` and `fsort`); the volume and open-interest tiles are the column
totals, and products and
projected funding are re-read every minute (checked 2026-10-21 against Meridian's app at the
same second, its market list and trade-page header: price, 24h change, 24h volume and open
interest identical on all 13 markets, so the tiles equal the sums of its figures; its
projected funding is the same `/v1/funding/projected-rate`, which it re-reads only every 5
minutes (`refetchInterval`), so the two can differ in the last digit while the hour's samples
move it; the columns' tooltips say so; a minute's read that brings nothing for 20 seconds while the
stream goes on leaves the prices live, and open interest, funding and a volume the stream has not
brought say *as of 12:34*, in the tiles and beside the tables' titles); a **stop map** (take-profit,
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
cards stay closed until opened. Over each stands whose levels it shows and of when: at once those of the accounts with an
open position from `data/levels.json`, which the snapshot build writes every half hour ([publishing.md](publishing.md));
then those accounts and every one seen trading since are read again, up to four requests each, and so every two minutes while
a map is open and on the screen. *Rescan* reads every account (over a thousand requests, more than a minute): it also finds
a position another account has opened since and the entry stops of accounts without a position. Without the file, or with one
over two hours old, a map reads every account as well: those with a position in the leaderboard's snapshot first, drawn before
the others are read.
An account counts as checked only when its orders, positions and balances were all read (`AN.readExits`); one that
could not be is counted in amber on both cards and keeps its levels from the reading before.
Without a live connection (some networks block WebSockets) the prices are read over REST once a
minute and the Markets card says from when they are. A trade shows in the tape once both its
accounts are known; nothing is drawn while the tab is hidden, and after a minute there the prices
and order books, nearly all that the connection carries (about 12 MB an hour), are given up. They are
asked for again as soon as the tab is shown (a price comes about once a second). Trades, fills and an
account's events go on (the leader alerts tell of them), and so do the prices of a paper copy.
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

**Market cap** (`AN.marketSize`): both tables start in its order, the largest asset of each category first. A coin's is
CoinGecko's, kept 12 hours. At the mark price, and marked ≈, are the gold, silver or platinum above ground, the shares of an
index fund and those of a company, all its classes together. The number of a company's shares (`STOCK_SHARES` in
`js/analytics.js`) is from its own reports, which bring a new one every quarter: it moves by a few percent a year, but a
stock split multiplies it: on a day a share has lost a third of its price there is no figure, and the health job says that the
number has to follow ([publishing.md](publishing.md)). Any other market has a dash, and its place by a usual size
(`SIZE_HINT`). So has a company Meridian lists anew, until its number of shares, and its name (`MARKET_NAMES`), are added there.

## A market

`/market/eth-usd` says what is happening in one market now. First its price, the change in 24 hours, bid and ask, and whether
it is open (a closed one: since when, and when it reopens), then funding (the projected next charge and what that rate comes to
in a year; while the market is closed the position fee charged instead), open interest with its share of the cap, the volume, how
many accounts are long and how many short, what was liquidated in 7 days, and the price's range. Under them the last 7 days of
the price and of funding (`/v1/funding`, with what a long paid or received), the largest longs and shorts with their liquidation
prices, the stop map and the liquidation map of this market alone, its latest trades and liquidations, and the other markets.
On a phone four buttons under the price lead to the positions, to either map and to the trades.

* **The parts are the Dashboard's**, for one market: `js/markets.js` has the figures and keeps them current (`M.feed`), the tape
  (`M.tape`), the liquidations (`M.liqTable`) and both maps (`M.maps`). The holders and the levels come from `data/levels.json`;
  a page left open takes the next file, and accounts are read only when *Read again* is pressed: those with a position or a stop
  in this market. So the page asks for less than the Dashboard does (25 requests against 49 in the first two minutes, with the
  tests' five markets).
* **Every market has it**, also one listed a minute ago: any name of it leads to its address (`/market/ETH`, `/market/gold`). Those
  known at a deploy get a file of their own with title, description and a line in the sitemap ([publishing.md](publishing.md)). A name
  that is no market, and a market that is not open for trading, show the list of those that are, as `/market` does.
* **Links to it**: every market's name in the Dashboard's tables and in the account page's positions (`UI.marketLink`). A click
  elsewhere on such a row does what the row does.
* An asset's name (*Gold* for XAU) stands in `MARKET_NAMES` (`js/analytics.js`); a market without one there shows its ticker alone.
