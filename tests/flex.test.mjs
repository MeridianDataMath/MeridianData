// The Flex dialog (js/flex.js): the card, its file name and the post it drafts are those of the period that is chosen, also
// when the periods' figures come in another order than they were asked for.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { page } from './_dom.mjs';
import { load } from './_load.mjs';

const tab = page(); Object.assign(globalThis, { Image: class { set src(v) { queueMicrotask(() => this.onload && this.onload()); } }, fetch: async () => ({ ok: false, status: 404 }) });
const MD = load(['js/util.js', 'js/api.js', 'js/ui.js', 'js/cards.js', 'js/flex.js']), who = '0x' + 'ab'.repeat(20), PERIODS = [{ v: '24h', label: '24 hours' }, { v: 'all', label: 'All time' }];
const turn = async (n = 10) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); }, card = (pnl, period) => ({ kind: 'perps', address: who, period, pnl, roi: pnl / 100, curve: [[1, 0], [2, pnl]], periodRange: 'x', stats: [['Volume', '$1']], statsHidden: [['Style', 'x']], footRight: '' });
/** The dialog, and what its buttons do: go(period) lets that period's figures come, text(): the draft of "Post on X" */
function dialog() {
  const come = {}, asked = [], el = MD.flex.open({ address: who, what: 'account', periods: PERIODS, period: 'all', shareUrl: 'https://x.test/a/1', build: (v) => { asked.push(v); return new Promise((ok, no) => { come[v] = { ok, no }; }); } }).el;
  const button = (t) => el.querySelectorAll('button').find((b) => b.textContent.trim() === t); let url = null; globalThis.open = (u) => { url = u; };
  return { el, asked, come, button, text: () => { url = null; button('Post on X').click(); return url && decodeURIComponent(/text=([^&]*)/.exec(url)[1]); } };
}

test('the figures of another period that come late are not posted, shown or saved under the one that is chosen', async () => {
  const d = dialog(); await turn(); assert.deepEqual(d.asked, ['all']); assert.equal(d.button('Post on X').disabled, true, 'nothing to post yet');
  d.button('24 hours').click(); await turn(); d.come['24h'].ok(card(12, '24 hours')); await turn(); assert.match(d.text(), /\+\$12.*, 24 hours$/);
  d.come.all.ok(card(3400, 'All time')); await turn(); assert.match(d.text(), /\+\$12.*, 24 hours$/, 'the all-time figures came after it'); d.button('All time').click(); await turn(); assert.match(d.text(), /\+\$3,400.*, all time$/); assert.deepEqual(d.asked, ['all', '24h'], 'each period once');
});
