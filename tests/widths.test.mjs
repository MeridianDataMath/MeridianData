// What has to agree about a window's width: the leaderboard's filters, which the stylesheet folds and the script moves, and
// the bar of tabs, which shows the open one wherever it stands. How wide the tables are was measured in a browser: from
// 1366 px on none is wider than its card (the Tax center's list of all transactions from 1440 px on).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { page } from './_dom.mjs';
import { load } from './_load.mjs';

const read = (f) => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const tab = page(), doc = tab.document, MD = load(['js/util.js', 'js/ui.js']), h = MD.util.h, UI = MD.ui;

test('the leaderboard\'s filters are folded by the stylesheet and moved by the script at the same width', () => {
  const css = /@media \(max-width: (\d+)px\) \{\s*\.lb \{ grid-template-columns: minmax\(0, 1fr\); \}/.exec(read('css/app.css')), js = /const narrow = window\.matchMedia\('\(max-width: (\d+)px\)'\)/.exec(read('js/pages/leaderboard.js'));
  assert.ok(css && js, 'both rules are there'); assert.equal(js[1], css[1]);
  assert.ok(Number(css[1]) >= 1663, 'beside the filters the eleven columns need a window of 1663 px');
});

test('the open tab of a bar that scrolls is brought into sight, and the reader\'s own scrolling is left alone', () => {
  // five tabs of 100 px in a bar of 300: what lies where follows from how far the bar is scrolled
  const bar = h('nav.tabs', [0, 1, 2, 3, 4].map((i) => h('a', { href: '#/' + i }, 'Tab ' + i))), tabs = bar.children, at = (el, left, width) => { el.getBoundingClientRect = () => ({ left: left(), right: left() + width, width }); };
  Object.assign(bar, { clientWidth: 300, scrollWidth: 500, scrollLeft: 0 }); at(bar, () => 40, 300); tabs.forEach((t, i) => at(t, () => 40 + i * 100 - bar.scrollLeft, 100));
  const open = (i) => { tabs.forEach((t, j) => t.classList.toggle('on', i === j)); UI.fitTabs(); return bar.scrollLeft; };
  doc.body.appendChild(bar);
  assert.equal(open(1), 0, 'in sight: nothing moves'); assert.equal(open(3), 200, 'in the middle of the bar');
  bar.scrollLeft = 0; UI.fitTabs(); assert.equal(bar.scrollLeft, 0, 'the reader scrolled back: the same tab does not pull the bar again');
  assert.equal(open(2), 100, 'under the fade at the edge: out of sight as well'); assert.equal(bar.classList.contains('fits'), false);
  bar.scrollLeft = 200; UI.fitTabs(); assert.equal(bar.classList.contains('fits'), true, 'at its end: no fade');
});
