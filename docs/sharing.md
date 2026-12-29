# Cards and shared links

[← README](../README.md)

## Equity curve flex

The **Flex** button on an account page and **Equity curve flex** on a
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

## Share links with preview cards

Link unfurlers (Discord, X, Telegram, Slack…) run no scripts, so a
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
an old one fetches the new one. The perps build gives each leaderboard row a compact all-time PnL curve
(`row.curve`, at most 60 points) for the account cards. Nothing else reads it, so once the cards are made the
step takes it out of the `leaderboard.json` that goes out (`lightenLeaderboard`: 184 KB to load instead of
308); the build's own copy, `data/cache/leaderboard-last.json`, keeps it for the next one. A card made of the
published file says *The curve is on the account's page*. The step is `continue-on-error`: if it
fails, the site deploys without cards and share links fall back to the site card. A card takes
about 0.1 s of one core and there are a couple of thousand, so the step runs one process per core
(`--jobs`) and starts no card after minute 11 of the job (`--deadline`), leaving the page check and the deploy room in
the 15-minute limit; slips come last, the oldest first. The cards also get only what the rest of
`dist/` leaves under 18,900 files (two files a card; Cloudflare takes 20,000 a version, and the steps
after them add up to 517), so a busier exchange leaves out the last cards instead of failing every
deploy at the file count. Locally: `npm ci`, then
`node scripts/build-cards.mjs --dist <folder with data/>` (`--only <address or prediction id>`
for one card, `--jobs 4` to use four cores).
