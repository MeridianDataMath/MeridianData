// Shared interface pieces (js/ui.js) on a stand-in page (tests/_dom.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { page, fire } from './_dom.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { load, root } from './_load.mjs';

const { document } = page();
const MD = load(['js/util.js', 'js/ui.js']); const UI = MD.ui, U = MD.util;

test('a list with a search box: arrows and Enter choose, Escape closes the list and not the dialog it stands in', () => {
  let chosen = null; const pick = UI.pick({ options: [{ v: 'eur', label: 'Euro' }, { v: 'pln', label: 'Złoty' }, { v: 'usd', label: 'US dollar' }], value: 'eur', onChange: (v) => { chosen = v; }, label: 'Currency' });
  const dialog = UI.modal({ title: 'Settings', body: pick }); const btn = pick.querySelector('button'), box = pick.querySelector('input'), panel = pick.querySelector('.pick-panel'); const shown = () => document.body.contains(btn);
  btn.click(); assert.equal(panel.hidden, false); assert.equal(document.activeElement, box);
  fire(box, 'keydown', { key: 'Escape' }); assert.equal(panel.hidden, true, 'the list is closed'); assert.equal(shown(), true, 'the dialog is still there'); assert.equal(document.activeElement, btn, 'and the focus is back on the button');
  btn.click(); box.value = 'zlo'; fire(box, 'input'); fire(box, 'keydown', { key: 'Enter' }); assert.equal(chosen, null, '(a ł is a letter of its own)');
  box.value = 'dol'; fire(box, 'input'); fire(box, 'keydown', { key: 'Enter' }); assert.equal(chosen, 'usd'); assert.equal(panel.hidden, true);
  fire(btn, 'keydown', { key: 'Escape' }); assert.equal(shown(), false, 'Escape again closes the dialog'); dialog.close();
});

test('fields are 16px on an iPhone: below that its browser zooms the page into a tapped field and leaves it zoomed', () => {
  const css = fs.readFileSync(path.join(root, 'css/app.css'), 'utf8'), at = css.indexOf('@supports (-webkit-touch-callout: none)'); assert.ok(at > 0);
  const rule = /([^{}]*)\{ font-size: 16px; \}/.exec(css.slice(at)); for (const f of ['.input,', '.input.sm', '.search-mini input', '.subsel select']) assert.ok(rule[1].includes(f), f);
});

test('a table: rows open by click and Enter, a link inside one does not; an unknown cell is a dash', () => {
  const opened = [], rows = [{ id: 'a', v: 0 }, { id: 'b', v: null }];
  const t = UI.table({ cols: [{ key: 'id', label: 'Id', render: (r) => U.h('a', { href: '#/x' }, r.id) }, { key: 'v', label: 'Value', num: true, sortVal: 1 }], rows, onRow: (r) => opened.push(r.id), sort: { key: 'v', desc: true }, onSort: (k) => opened.push('sort ' + k) });
  document.body.appendChild(t); const tr = t.querySelectorAll('tbody tr'); assert.deepEqual(tr.map((r) => r.textContent), ['a0', 'b—']);
  tr[0].click(); fire(tr[1], 'keydown', { key: 'Enter' }); tr[0].querySelector('a').click(); assert.deepEqual(opened, ['a', 'b']);
  const th = t.querySelector('th.sortable'); assert.equal(th.getAttribute('aria-sort'), 'descending'); fire(th, 'keydown', { key: ' ' }); assert.equal(opened.pop(), 'sort v');
});

test('sorted by a rate, the rows with enough behind it come first and the others after them under a line of their own, in both directions', () => {
  const row = (id, roi, cap) => ({ id, roi, cap }), rows = [row('small', 500, 2), row('none', null, 900), row('big', 50, 5000), row('small down', -90, 10), row('big down', -30, 900)];
  const cols = [{ key: 'id', label: 'Id', sortVal: (r) => r.id }, { key: 'roi', label: 'ROI', num: true, sortVal: (r) => r.roi, enough: (r) => r.cap >= 100, few: 'Under $100' }, { key: 'side', label: 'Side', sortVal: (r) => r.roi, enough: (r, desc) => (r.roi > 0) === desc, few: (desc) => (desc ? 'Not above' : 'Not below') }];
  const ids = (key, desc) => UI.sortRows(rows, cols, { key, desc }).map((r) => r.id);
  assert.deepEqual(ids('roi', true), ['big', 'big down', 'small', 'small down', 'none'], 'a row without the figure is last, whatever is behind it');
  assert.deepEqual(ids('roi', false), ['big down', 'big', 'small down', 'small', 'none']);
  assert.deepEqual(ids('id', false), ['big', 'big down', 'none', 'small', 'small down'], 'any other column as it was');
  const shown = (key, desc, from = 0, to = 9) => UI.table({ cols, sort: { key, desc }, rows: UI.sortRows(rows, cols, { key, desc }).slice(from, to), empty: 'Nothing' }).querySelectorAll('tbody tr').map((r) => (r.children.length === 1 ? '[' + r.textContent + ']' : r.children[0].textContent));
  assert.deepEqual(shown('roi', true), ['big', 'big down', '[Under $100]', 'small', 'small down', 'none']);
  assert.deepEqual(shown('roi', true, 0, 2), ['big', 'big down'], 'a page before the line has none'); assert.deepEqual(shown('roi', true, 3), ['[Under $100]', 'small down', 'none'], 'a page after it says again what stands there'); assert.deepEqual(shown('roi', true, 4), ['none']);
  assert.deepEqual(shown('id', true).length, 5); assert.deepEqual(shown('roi', true, 9), ['[Nothing]']);
  assert.deepEqual(shown('side', true), ['small', 'big', '[Not above]', 'big down', 'small down', 'none']); assert.deepEqual(shown('side', false), ['small down', 'big down', '[Not below]', 'big', 'small', 'none']);
});
