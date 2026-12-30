# Copy trading

[← README](../README.md)

## Leaders

(`/copytrade`, leaders) – every trading wallet scored for **copyability**, the
question a copier actually has: not "who made money" but "how much of a leader's result would
a follower keep, entering a minute later, at taker fees, against the day's order books, with a
position the size of the leader's median one but no more than $2,000?". The snapshot build
gives each account a copy profile (`row.copy`): closed / open positions, hold-time buckets and
median hold, median and 90th-percentile (nearest rank) entry notional, market mix (share of
positions, closed and open), result per position in bps (gross and net of fees),
largest-win concentration, profitable weeks among active weeks (Monday to Sunday, UTC, as on
Predict; one in which nothing but the fee of a withdrawal moved is not active), tenure and cadence, plus the frictions: slippage at the account's median size (one
way, `AN.oneWay`: the order walked through both sides of the book, 60 bps where one of them
cannot fill it), the share of its 90th-percentile size that the asks within 1% of the mid
absorb, taker fees, and the price drift exactly one and five
minutes after each of its most recent fills (up to 400; `AN.fillDrift`, the price at that
moment interpolated between one-minute oracle closes as the copy simulator prices a delay,
candles from the TradingView endpoint fetched in 3,000-bar windows and shared across
accounts). A fill more than 5% from the oracle at the time (a dust order that swept a parked
far quote) is left out: notional-weighted it would outweigh every other fill. The
per-position result is a mean over positions (a fixed-size copier gets each position in
equal measure). From 10 positions on there are two, the plain one (`netMeanBps`) and the one
with the most extreme 5% on each side (at least one position) winsorized (`netTrimBps`), and
`AN.copyKeep` takes the lower: one jackpot does not carry a leader, and a blow-up a copier
would have taken in full is not cut out of sight (on 28 Dec 2026, of the 42 leaders with 10
or more closed positions and a share shown, copying every closed position at one size had
lost money after costs with 11, while their cells said 12 to 93% kept). The t-statistic, the
standard error (`seBps`) and the worst position (`worst`) are over every position, uncut:
under t = 2 the label carries "could be luck", and the share is not green. Funding and mPerp
position fees count on both sides (a copier holding the same position receives or pays them too, `posFeeBps`). "Copier keeps" (`AN.copyKeep`) = the share
of that result left after a copier's own costs, in and out: the taker fees it pays beyond the
leader's trading fees (`feesBps`), slippage for a $2,000 position (`AN.COPY_SIZE`, or the
leader's median entry size when smaller) and the price move a minute after the leader's
fills. The slippage is the median of the last 24 hours: each build keeps what an order of
$500, $2,000, $5,000, $20,000 and $50,000 costs in every market (`AN.keepBooks`, in
`data/cache/perps-funding.json`) and reads the size in between off the line. One minute's books
had moved 24 of 98 shares by 10 points or more within half an hour, without a trade; the
breakdown shows what the books say now beside the median, since a lasting change needs about
12 hours to get into it. Nothing a copier cannot count on is credited: a leader who paid more
in fees, or a price that moved in the copier's favour after the leader's fills (a few bps on most leaders,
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
limits cap it, with the reason shown:

- not profitable → 30
- no trade for 30 days, a drawdown of 60% or more, or a quarter of positions liquidated → 50
- listed, never Copyable → 59: under $500 made all-time; nothing left for a copier after its
  own costs by `AN.copyKeep`; fewer than 10 closed positions (`AN.COPY.fullClosed`); nothing
  open and no trade for 14 days (`AN.COPY.quietDays`: of the leaders as quiet as this on
  11 Nov 2026, 2 of 12 traded again by 28 Dec, of those active in the week before 17 of 18);
  more than a quarter of the profit from fills over 1% better than the market at that moment;
  or half of the gains from positions another account held the other way round in the same
  minutes (`AN.mirrorShare`)

Not every hedge can be found, and nobody can see who is behind a wallet: somebody with several can show the one that
came out best. The page says so.

Fewer than 3 closed positions means no score. Verdicts: Copyable
(60+), Copy with care (45+), Hard to copy, Losing so far. Meridian's own accounts, its
market maker (0x2f46…56b2) and the eight automated quoters (left out at the user's request
10-23; thousands of orders a day, none from Meridian's app, following the price, measured on
every account's orders 16–23 Oct: 0x5eee 2–5% either side on every market, 0xfb2b, 0x6dc0,
0xce92, 0x5d47, 0x7d7b and 0xb056 small orders next to the price, 0x4716 a ladder 1–6% out on
every market) are no traders to copy, so the list leaves them out (`AN.KNOWN`, kind maker;
the Leaderboard keeps them, labelled "Quoting bot").

### Does the label work?

The order of the list has not been shown to predict results. Tested on the site's own
snapshots with the formula of December 2026 (rank correlation of the score with what each
account made afterwards on its money, 95% range in brackets):

| Score of | Results by | Accounts that traded on | Rank correlation |
|---|---|---|---|
| 24 Oct 2026 | 11 Nov | 93 | 0.05 (−0.16 to 0.25) |
| 11 Nov 2026 | 28 Dec | 110 | 0.15 (−0.04 to 0.33) |
| 24 Oct 2026 | 28 Dec | 121 | 0.02 (−0.16 to 0.20) |

Among the leaders in profit, a score of 45 or more did no better afterwards than one below
(7 of 20 against 4 of 11 made money, 13 of 26 against 5 of 15, 9 of 22 against 3 of 13).
Two things did tell something: "losing so far" (later in profit 21% against 44%, and 16%
against 34%) and a leader gone quiet. The weights stay as they are: a better fit to two
windows of the past would fit their noise.

So the page shows how its label would have done (`AN.pastLabels`, in every account's copy
profile as `past`). For 14, 30 and 45 days ago, 00:00 UTC, the build works out the label by
today's formula from what was known by then: the positions closed by that day (one open then
counts as open, whatever became of it), the balances and the PnL up to it, gains off the
market or from a hedge made by it, and the exchange's drawdown where its lowest point was
behind that day. Where it came later, the drawdown is measured at the days' ends only and
misses a fall within a day. Only what copying costs is today's, since the books and the price
drift of that day are not kept. Since then: every position the leader opened, at
$2,000 each, after a copier's costs in and out, one still open as if closed at the market
price. No history of scores is needed for it. It changes with the formula, and the formula of
December 2026 was made with some of these weeks in view: the test that counts is the record of
the labels really given (below). The totals over the listed traders are the snapshot's `track`
(`AN.track`); the sentence over the list is always the one of 30 days ago, however it turned
out. Accounts with more than 5,000 positions (the list is cut off there) and those whose
copying costs cannot be measured are left out.

Beside it stands the record of the labels really given, once they are two weeks old: a build
notes when it first calls an account Copyable, with its PnL and closed positions
(`row.since`, `AN.keepSince`), and never drops it (`AN.labelRecord`).

### The breakdown

Every row opens a breakdown with each part's value and reason, the score before caps (`raw`)
and the caps that applied, the per-position waterfall from the leader's result to the
copier's, hold-time strip, sizes, markets and track record. `js/dev/sim-leaders.mjs`
runs twenty synthetic traders of very different styles (steady swing trader, profitable
scalper, market maker, grid bot, whale, one-hit wonder, gambler, funding harvester, …)
through the same pipeline against today's real books and prints the ranking with what a careful
copier would say of each, so the formula can be judged against that rather than
against whoever is on the exchange this week. The two differ where a score that starts from
results must: a lucky gambler and an account after a deep fall read Copyable, and what sets
them apart is the page's "could be luck" and the drawdown beside it. Nothing on the page places orders; copying is
done by the copy agent below, a program on the user's own machine with a Meridian linked
signer.

## Copy simulator

(`/copytrade/sim?address=…&sub=…`, the Simulate button on every leader, which opens it with the
minute's delay the list itself counts with; on its own the page takes 30 seconds)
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
the leader's fills is copied at the oracle price `delay` seconds later (on a line between the
one-minute closes before and after that moment, never from the leader's own price; without a
delay the leader's own), sized and capped at the oracle price too, as the agent does at the
mark, moved against the copier by the slippage, at the market's taker fee; funding and position fees are the leader's scaled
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
day.

What the net took and rests on stands right under it. First that the leader was picked with
hindsight: the list ranks leaders by the very trades the page replays (on 28 Dec 2026 the default
90 days held every closed position of every Copyable leader). Then the money
(`S.held`, from the copier's own fills in the order of time): the most held at one moment, each
position's quantity at the price of its last fill, and the average over time. For one leader,
$2,000 a position meant up to $73,759 in eight positions at once. As margin, that is the same
sum at a leverage the reader picks, or at a market's highest where that is less; it changes no
result. Then the five best positions beside all the others together, and the median one. Once
the list has called a leader Copyable (`row.since`), that day is a line in the chart and the
net is split by it: positions opened before, on which the label was given, and after. The share
kept here counts positions by their size since the start date; "Copier keeps" in the list counts
every closed position once and takes the lower of two averages, so the two differ. The agent's
limit per market is the field "max" (a leader holds one position a market at a time); its limit
on open positions is not modelled, here or in the paper copy.

`sim-leaders.mjs --replay <style>` runs the engine on a synthetic leader and checks the
arithmetic against the style's known parameters (the leader's cash flows are conserved exactly).

## Paper copy

(the card under the simulator) – the same copier, live: a virtual account in
the browser's localStorage (`js/copy/paper.js`, `md.paper.<sid>`, version 4).
- **Source of truth:** the exchange's fill history (`/v1/order/fill`). An `OrderFill` stream
  message only schedules a sync `delay` seconds after the fill. Each fill is applied once,
  under its own id, with the leader's real quantity.
- **Pricing:** a fill applied on time is priced at the live mark of that moment (`Ticker`
  stream, which this page keeps while its tab is hidden, or the market price when the stream is
  quiet), so the delay cost is measured on the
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

## Leader alerts

(the bell on any leader row, breakdown or simulator; the card on the Copy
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

## Copy agent

(`#/copytrade/agent`, `agent/copy-agent.mjs`; on the site run locally only: the deploy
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
until resumed), minimum order size, denied markets, openings per leader; one leader per market. The three size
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
- **Openings per leader and day.** At most `maxOpensPerDay` (20) openings of one leader are copied within 24 hours. What
  counts is what the copier pays for: an order that filled and started a copy (a reversal's new side too), or built one up
  again that had been made smaller, whatever the leader's own trade was; an add to a copy that was only ever built up does
  not count, nor an order that bought nothing. Each costs fees and up to `slippageBps`, both ways, whatever the
  leader makes of it: one who goes in and out all day, or trades against a second account of their own that fills the
  copies, would take the daily loss in minutes. Beyond the limit an opening is listed under *Not copied* and pushed
  (once a day for one leader), until older ones are a day old; closes and reductions still follow. The count
  is in the state file, so a restart does not begin it afresh. Like the ceilings it is never off: left out it is 20, and
  0 is refused. An agent from before 28 Dec 2026 has no such limit and stops at the name in `config.json` (one from
  before 24 Dec passes it over): fetch `copy-agent.mjs` again with the config; the page says so when such an agent runs.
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
  `8b46797ae98d7c627515eebd3efe6270317007b7f912c9759bc7a00433089a3f` (`tests/agent.test.mjs` fails when this line is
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
  a stop's push. One that is told once a day and does not get through is tried again after ten
  minutes. A close priced from the book more than 2 % off a mark that stands still is told at once,
  with how much of it has filled, and again for each whole percent worse.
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

## Copy history

(the last card of the Copy agent page) – attribution of what the agent did.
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

## Predict ideas from winning bettors

(a card on the Copy trading page and, in a compact form, on the Predict overview: `P.ideasCard`).
Predict is copied by hand, one slip at a time.
- *Winning bettor:* at least 10 decided bets (`P.IDEAS.minDecided`), and those bets made at least
  $500 (`P.IDEAS.minPnl`) **at the full stake, held to the verdict** (`heldPnl` on every bettor row
  of the snapshot): what somebody would have made who had placed the same bets. The most first,
  as the large exchanges rank their lead traders.
  - *Why not the bettor's own PnL.* Whoever copies a slip pays all of its stake and holds it. A
    sponsor's part of a stake and the sale of position tokens are the bettor's alone. By their own
    PnL (the rule from 9 October to 29 December 2026) 17 bettors were listed on 28 December, and 5
    of them had lost at the full stake: 0xeab6…d33d stood at +$5,322 with $8,267 of its stakes paid
    by a sponsor, and its bets had lost $2,945. Four of the eight slips on offer were its.
  - By the full stake 12 were listed that day, with one open slip. So the card is often nearly
    empty; it then says so and names how many winning bettors there are.
  - The file says which rule it follows (`criteria.basis: 'held'`); the card shows one without it
    by the old rule and in its words. The ideas file only gains fields.
- *The card shows both:* **PnL**, the bettor's own, as Meridian's app counts it; **If copied**
  (`heldPnl`) and **ROI if copied** (`heldRoi`, on `heldStake`) beside it. A slip a sponsor paid
  part of says how much: whoever copies it pays the whole stake.
- *How far the list can be trusted*, in two sentences under the table, from the builder
  (`ideasCheck` in js/predict/analytics.js; `luck` and `since` in `predict-ideas.json`):
  - *Luck:* how many bettors would meet the bar if nobody had any skill (mean and 95 % range of
    1,000 runs with a fixed seed). Every question comes out once for everybody, at the source
    market's chance when the bet was placed. That chance describes these bets well: of the 10,680
    decided bets that have one, 4,000 won where it implied 3,974 (28 December 2026). A combo with
    legs on one match, and a bet without such a price, is one draw for the whole slip, at its
    locked odds × the share of the wins those odds implied that bets of its kind really had. On 28
    December: about 9 (4 to 14), and 12 were listed. So a place on the list is no proof of skill.
  - *Since:* what the decided bets have returned that were placed by a bettor who met the bar at
    that moment, against all others, at the full stake, with the range between bettors as on Vig &
    edge (from ten bettors on). On 28 December: −0.6 % (−17 % to +11 %) on 1,472 bets of 21
    bettors, all others −9.3 %. These are the odds the bettors locked: a copier gets a fresh quote.
  - Together they cost the builder about a second.
- *The record* (`rec` on every bettor row of the snapshot) is a second, separate question: has a
  bettor won more of its bets than its locked odds implied? Its figures:
  - bets, wins, and expected wins (the sum of the locked chances; a bet placed under its source market's price
    counts at that price, so that odds given away by a second wallet of the bettor's make no record);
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
- *The record shown* in the Record column and under each slip is the bettor's won / lost and win
  rate as Meridian's app counts them (`appWon` / `appLost` / `appWinRate` in
  `predict-ideas.json`, from the bettor's snapshot row: its Positions Won / Lost and Win Rate,
  every prediction on its own, each at its verdict unless its tokens were sold before; the
  owner's call, 2026-10-06). The record against the odds, which the chip and *By luck* rest on,
  is in their tooltips. The two can read very differently (0x59e7…: 134W / 424L, 24.01% in the
  app; 92 of 231 bets won where 79.8 were implied). An ideas file from before those fields shows
  the record against the odds, as before.
- *Why wins, not money, in the record:* a long shot's payout is so skewed that a money-weighted
  z-score read one 49× hit among nine losses as a "5-sigma" record. Counted in wins, that bettor
  won 1 where the odds implied 4.5. A long shot that hit still counts as one win, however much it
  paid, so a record of long shots can reach a tier on a few hits (0x7dbb…: 3 wins in 12 bets at
  4.5–18%), and the page does not claim otherwise.
- *The chip* is a badge on a listed bettor's record, not a condition of the list: *strong record*
  at luck 1 in 50 or rarer, *good record* at 1 in 10 (`P.IDEAS.strongLuck` / `goodLuck`), none
  below. These are plain thresholds: with some 170 bettors measured (`tested` in the file), luck
  alone gives up to a tenth of them a "1 in 10" record, so a chip ranks records and does not show
  skill.
- *An idea:* one of their predictions the site still offers to copy: undecided, every leg
  before the end time Meridian lists for it (a listed end, not a betting cutoff: Meridian has
  taken bets after it) and unsettled, and the bettor still holding at least half its tokens.
  The same picks placed again count once, with the count (×4). The page also leaves out a slip
  whose market has closed on Polymarket, or one on a game that has finished (Polymarket's game
  feed, `ended` on the market's event): its result is known, though Meridian may still take
  bets until the market resolves (on Oct 1 at 21:30 UTC, six of the seven slips listed were on
  Nations League games that had already finished; their listed end was 21:44).
- *Order:* newest first by default, or in the order of the list (*Top bettors*), or by the
  earliest listed end (*Ending soon*).
- *No referral wording:* the page never mentions the referral code; every link to Meridian just
  carries it.
- *Each idea shows:*
  - the bettor, its PnL, what its bets make a copier, and its record;
  - the legs and the time to the earliest listed end among them;
  - the bettor's odds and stake, and what a sponsor paid of it;
  - Polymarket's chance for the whole slip now, and how far it moved since the bet. That is
    measured against Polymarket's chance at the bet, not the locked odds, which include the
    maker's margin; `≈` marks legs on one match or asset. Until Polymarket answers (or if it
    fails) the figure is Meridian's estimate from the snapshot, dimmed and marked *(snapshot)*;
  - **Copy to Meridian** (Meridian's page for the prediction with the referral code; see
    Slips) and **Slip**.
- *Winning bettors* view: the list itself, with PnL, If copied, ROI if copied, record, luck,
  wagered, open slips and last bet.
- *On the Predict overview* the card is compact: the five newest slips, the two sentences, and
  the bettors and the rule behind folds of their own. The Bettors page links to it
  (`/predict?show=ideas`).
- *Snapshot:* it writes `predict-ideas.json` (bettors and ideas, a few KB), so Copy trading does
  not load the Predict snapshot.
- *Supply:* there are few ideas at any moment. Most winning bettors have not bet for weeks, so
  the card shows how many winning bettors there are when none has an open slip. A new slip
  appears with the first Predict snapshot built after it is placed (published every 30
  minutes), not within a set time.
