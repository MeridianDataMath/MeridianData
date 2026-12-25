/**
 * The card artwork and share pages live in js/cards.js (a classic script, so the site draws the same card in the browser
 * for "Equity curve flex"); this loads it for Node (scripts/build-cards.mjs, tests/cards.test.mjs).
 */
import fs from 'node:fs';
import vm from 'node:vm';

globalThis.window = globalThis.window || globalThis;
vm.runInThisContext(fs.readFileSync(new URL('../js/cards.js', import.meta.url), 'utf8'), { filename: 'js/cards.js' });
const cards = globalThis.MD.cards;   // kept here, so a later loader replacing MD cannot lose it

export const { W, H, SITE, esc, siteCardVersion } = cards;
/** makeCards({ U, P, site }) → the builders (see js/cards.js). */
export const makeCards = (o) => cards.make(o);
/** Where a share page sends people on to: an account (kind a, its subaccount `sub`), a Predict wallet (p) or a slip (s). The
 *  deploy's pages have real addresses (scripts/build-pages.mjs); `local`: the site run locally keeps them behind the '#'. */
export const shareTarget = (kind, id, { sub, local } = {}) => (local ? '/#' : '') + (kind === 's' ? '/predict/p/' + id : (kind === 'a' ? '/account' : '/predict/bettor') + '?address=' + id + (sub ? '&sub=' + encodeURIComponent(sub) : ''));
