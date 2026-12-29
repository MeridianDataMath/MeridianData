# Predict section

(Meridian's prediction markets, powered by Sapience; separate sidebar group):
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
  - **Copy slip to Meridian** while the site still offers the slip (see *Slips*), and **Slip**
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
  - So does a bet only a private wallet took, one that takes bets from fewer than 20 bettors (a second wallet of the
    same person could take it at any odds): it counts on its bettor's own page, whose head names the number, and is left
    out of the totals, the boards and the ideas. Data status names both counts. On 28 December 2026: one bet, of $1.
  - *Secondary market*: when only other wallets traded the tokens on these picks, it says this
    bettor sold none; where the bettor's own trading is unknown (a maker's page), a lost
    prediction claims no payout for a buyer.
* *Dialogs.*
  - Dialogs stack, and Escape closes the top one.
  - Any page change closes them all: a link, Back or a notification.
  - The top dialog takes the keyboard focus, and the page behind it is inert. Focus returns
    where it was when the dialog closes.
  - Live tapes hold still under the pointer or while a row has the keyboard focus, and say since when.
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
  - The snapshot carries every prediction by id in `slips/<first two hex digits>.json`, some
    50 KB each in December 2026 and growing with the count, so a slip link loads one small file. Where the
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
  Since 29 December 2026 a bettor's row also has `heldPnl`, `heldStake` and `heldRoi`: what its decided bets, void
  ones left out, make at the full stake when held to the verdict, whoever paid the stake and whatever was sold (what
  whoever placed the same bets would have made: the ideas' rule, see [copy-trading.md](copy-trading.md)), a sponsored one
  `fullRoi`: the ROI it would have, had nobody paid a part of its stakes, its token sales counted; and `agg.vig`
  the price of a bet as a share of its stake (`cost`, `costLo`, `costHi` in each of its groups, `singles` and `combos`
  in a week, `d30`, `same`: *Vig & edge*). A snapshot without them has the points alone: the pages then show those,
  under their name. A record has `pv` where only a private wallet took the bet (`P.publicTakers`, `totals.privateBets`).
* *Bettors* – every bettor ranked by net PnL with ROI, win rate, bets won against the number its odds implied,
  average odds, combo share, average vig paid, best win and last bet; click through to a bettor page. The count line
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
    page reads the maker's own row (ROI on its committed collateral, Avg odds = its bettors' odds). On this board
    only, a bettor with a sponsored stake shows the return on its full stakes, as if nobody had paid a part of them
    (`fullRoi`), and its own money's in the tooltip: by its own the board was led by +3,379%, made on $4 of a
    bettor's money by bets that had lost 53% of $299 (28 December 2026). Token sales count in it as in every other row:
    without them a bettor up $7,474 stood at −1%, for $50 a sponsor had paid of $53,702.
  - *Sorted by ROI or win rate*, bettors with under 10 decided bets (`P.IDEAS.minDecided`, counted as `rec` counts them)
    come after the others whichever way the column is sorted: greyed, without a medal, under a line that says why.
    Nobody leaves the board and no figure changes. By ROI, 19 of the first 25 had had fewer than 5 decided
    bets. Any table does it whose column has `enough` and `few` (`UI.sortRows`, `UI.ranks`).
  - *Won / expected* (`rec`): decided bets won and the number the locked odds implied (*106 / 91.9*; a bet placed under its
    source market's price counts at that price), as the ideas'
    record counts them (predictions linked by a shared question are one bet); the tooltip says how often luck alone
    gives a record this good. Sorted by the difference: by the ratio one long shot that hit (*1 / 0.1*) came first.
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
  leg of the combo with its own state, since a combo pays only if all legs resolve for the bettor. It
  begins with the chance of YES, where that is from and when it was read, asked again every minute while the
  panel is open (a settled question has its result there). An opened question is in the address
  (`/predict/questions?question=<condition id>`; *Copy link*): sent, reloaded or gone back to, it opens over
  the list again, and Back closes it. An id that is not in the snapshot says so.
  On the Open and Ended tabs, an unsettled question none of whose open predictions can still win
  (each has a leg resolved against its bettor, or 50/50, on Polymarket, or was cashed out to a
  market maker) is left out and counted under the list; Settled and All list every question. What is open is one rule
  (`P.questionOpen`), and every other place counts by it: Home's *Open questions*, counted by each deploy from the
  questions' file, and the list's line on Data status (`questionsOpen` in the status file). Home had shown `questionsLive`,
  the questions of every bet still open or not claimed yet, settled ones included, as live ones with money on them: 505 on
  28 December 2026, when 121 were open. The ended questions and every leg of their open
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
       since 2026-12-11, and until 2026-12-29 the site's own Content-Security-Policy did not name the new
       host, so no browser could ask it).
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
  since their last read, then those unread for a day (`cashPlan`); a wallet waits for a later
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
  the predictions. The exchange's answers carry no price at the bet: live, the history's *Vig* and a dialog's *Source
  at bet* come from the wallet's snapshot file, loaded for its token trades anyway (`P.fillFromFile`), and a bet newer
  than that file has a dash which says so. The page loads a wallet's newest 300 predictions (600 in a snapshot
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
  dates results by the claim by default (see [tax.md](tax.md)).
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
  - *The price of a bet* is a share of its stake (since 29 December 2026): Σ stake × vig ÷ locked odds, ÷ Σ stake. In
    percentage points, which came first here until then, the dearest bets look like the cheapest: 2 points are 20% of
    the stake at 10% odds and 4% at 50%. On 28 December 2026 a single cost 4.9% (95% range 3.9 to 6.0; +2.8 pp), a combo
    with every leg on a different match 19.3% (17.1 to 24.4; +4.0 pp), a bet under 10% odds 36.3% (+1.6 pp, the
    shortest bar in points) and one at 90% or more 1.4% (+2.0 pp). Every dollar counts alike: a percentage of its own
    for every bet, averaged, would hang on the smallest long shots, whose fair price is the source's coarsest. `P.aggregate`
    writes it for every group of `agg.vig` (`cost`, and `costLo` to `costHi`, the range between bettors below), for the
    last 30 days (`d30`) and for the singles and the combos of each week; it adds about 0.4 s to a build. The points are in
    the tooltips and in *The numbers*. The makers' tile and column *Avg vig quoted* and the Bettors' *Avg vig paid* stay in
    points and say so (*pp*).
  - *Priced in and really lost* (`same`): what the odds had priced in on the decided bets with a source price, beside what
    the same bets have lost since, in one unit: 11.0% (8.4 to 13.7) and 11.1% (5.2 to 20.4) of $531,607 on that day;
    singles 4.9% and 7.0%, combos 19.2% and 16.7%. The two used to stand in different units over different bets, with
    the sentence that they do not compare directly.
  - *What an average vig rests on.* A bet counts in it only with a price at the bet for every leg, so an
    average can be about older bets than the reader has in mind. Wherever one stands (the Overview's tile and
    category table, Bettors, Market makers, Vig & edge; a wallet's own page and the cards show none), its second line or
    tooltip says how many predictions it covers and from which days (`agg.vig.coverage`: `clean` of `total`, `from`,
    `to`, and `kalshi`, how many of them have a leg priced on Kalshi; a row's `vigN` and `vigTo`). It is grey, not
    red or green, when fewer than half of the predictions of the last 30 days (`coverage.d30`; the combos with legs on
    one match, `d30.sameEvent`, are no gap), or of the row's own, are in it, and Vig & edge says so in its text. Else the
    tile gives the 30 days' own figure too (in points `d30.avg`; a price where 20 or more bettors are behind it). A
    snapshot without the 30 days colours no average over everyone.
  - *The 95% range of a return* (`roiLo` to `roiHi` beside each Bettor ROI). One large bettor can make a return, and
    one bettor's bets are no independent trials, so the range is measured between bettors: how far the figure moves
    when the bettors behind it are drawn again at random. A return is red or green only where its range leaves out zero,
    in the tiles, the tables and the chart; a snapshot without ranges colours none.
  - *The generated note* ("How to read this if you bet") states only figures from the snapshot:
    what was priced in and what was lost (or, from a snapshot with the points alone, the quoted vig's mean and median), the
    pooled realized return, the odds ranges with a clearly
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
    two straight lines over a strip of the week's predictions (`C.linesOverBars`: two panels on one canvas, one time
    axis); the running week's tooltip says *so far*. As a share of the stake they are the singles and the combos: one line
    over both would follow which of the two were bet, not their price (in the week of 7 December 2026, 561 of 615 bets
    were combos and the middle bet cost 40% of its stake; two weeks later 8%). In points, from an older snapshot, they are
    the median and the average (the average alone read as the vig doubling in November 2026, when a week held 17 to 91
    predictions against 300 to 760 before). *Vig by category* (those with 100 predictions or more) *and by odds*: bars with
    their value at the end. *What bettors got back, by locked odds*: a dot per odds range at its
    return on stakes, the 95% range through it (grey bars in a snapshot without ranges; the money in the tooltip). *Wins for every 100 the odds implied* (`C.dotRange`), in
    place of implied and realized bars side by side on a 0 to 100% axis, where a gap of one to
    five points never showed: a dot per odds range, realized ÷ implied × 100, the 95% interval
    through it, a line at 100; red when 100 is outside the interval, grey when it could be
    luck (the tables' rule). The five tables are still there, folded behind *The numbers*
    under their charts (`foldCard`, as the past competitions are). All from figures the
    snapshot already held.
* *Bettor page* – a star that puts the bettor on the Favorites page (docs/pages.md), PnL curve,
  daily volume, open positions with locked odds vs the chance now, full prediction history, category and combo breakdown (also the **Predict** tab on every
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
  same points again, then needs *accept_drop* once (see [publishing.md](publishing.md)).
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
Worker has a secret `NTFY_TOPIC` (Settings → Variables and Secrets, type Secret), pushed to that ntfy topic about
twice a day while it lasts, with GitHub's status code at most. The same topic hears 14 and 7 days before, then daily from the
third, that the timer's GitHub token ends. On the public domain every Predict page
therefore renders from the snapshot; live
queries (full-text question search, exchange-side account stats, 20-second tape) switch on
automatically on an allowed origin such as localhost. Without any snapshot the browser
builds the last 14 days itself.
**Resolution data** does not depend on the Predict API at all: a Meridian question's
`conditionId` is the Polymarket condition id, so the browser asks Polymarket's public Gamma
API (`gamma-api.polymarket.com/markets/keyset`, CORS-open) for the market and, for anything past its end or
in resolution, reads the UMA CTF adapter (`getQuestion`) and the optimistic oracle
(`getRequest`) on Polygon through a public RPC (`polygon-bor-rpc.publicnode.com`, fallback
`1rpc.io`). That gives the proposer, the proposed outcome, the exact end of the challenge
window and any disputer. Neg-risk (multi-outcome) markets use a different adapter
(`0x69c47De9…`) that keys its request by Gamma's `negRiskRequestID` rather than `questionID`,
so they are read through that id. Before the oracle has been read (or where it is never read,
as on a slip page) a market Gamma marks *proposed* reads *Outcome proposed on UMA* with no time:
Gamma's `updatedAt` is a batch-refresh stamp, not the proposal time.

A market of Polymarket's *Protocol V2* (`version: "v2"` in Gamma's record, every new one since December 2026) has none of
Gamma's `uma…` fields and no request on those contracts. What is proposed on it comes from Polymarket's Data API
(`data-api.polymarket.com/v2/resolutions?condition=…`, 20 questions a request, `R.resolutions`): the proposal, the end of its
challenge window, a dispute and which round it is, a review past the window's end, the result. How long the window is,
only a proposal says (15 minutes, 30 minutes or 2 hours in 99 of them), so before one no length is stated. Where that API
says nothing (an *Up or Down* market, which Chainlink's prices resolve without a proposal; a request that failed; a slip
page, which does not ask), and for a version this code does not know, the lines speak of the result and not of a
proposal. Before that the missing fields read *nobody has proposed an outcome yet*: of 100 ended V2 markets on
28 December 2026, 21 had an open proposal.

[← README](../README.md)
