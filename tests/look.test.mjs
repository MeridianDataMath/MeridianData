// What the look rests on: the colours of a result, a tile's figure, a table wider than its card.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { load } from './_load.mjs';

load(['js/util.js']);
globalThis.Chart = class { constructor(canvas, config) { this.config = config; } destroy() {} }; globalThis.Chart.defaults = { font: {}, plugins: { legend: {} } };
globalThis.document = { documentElement: {} }; globalThis.getComputedStyle = () => ({ getPropertyValue: () => '' });
const C = load(['js/charts.js']).charts, css = readFileSync(new URL('../css/app.css', import.meta.url), 'utf8');
const ds = (points, o) => C.timeSeries({}, Object.assign({ points }, o)).config.data.datasets[0];
/** The colour stops of a line on a chart 200 px high whose value axis runs from lo to hi */
const stops = (d, lo, hi) => { const out = []; const chart = { chartArea: { top: 0, bottom: 200 }, scales: { y: { getPixelForValue: (v) => 200 * (hi - v) / (hi - lo) } }, ctx: { createLinearGradient: () => ({ addColorStop: (at, c) => out.push([at, c]) }) } }; const ink = d.borderColor({ chart }); return out.length ? out : ink; };

test('a line of money is green above zero and red below, wherever it ends', () => {
  const pts = [{ x: 1, y: 0 }, { x: 2, y: -400 }, { x: 3, y: 100 }], d = ds(pts, { signColors: true });
  const s = stops(d, -400, 100); assert.equal(s.length, 4); assert.equal(s[0][1], s[1][1]); assert.equal(s[2][1], s[3][1]); assert.notEqual(s[1][1], s[2][1]);
  assert.equal(s[1][0], s[2][0]); assert.ok(Math.abs(s[1][0] - 0.2) < 0.01, 'the change is where zero is: a fifth of the way down');
  assert.equal(typeof stops(d, 5, 100), 'string', 'never below zero: one colour'); assert.notEqual(stops(d, 5, 100), stops(d, -400, -5));
  assert.notEqual(d.fill.above, d.fill.below); assert.equal(d.pointBackgroundColor({ raw: pts[1] }), stops(d, -400, -5));
  assert.equal(typeof ds(pts, {}).borderColor, 'string', 'other lines keep their one colour');
});

test('every chart of a result says so: green and red by sign, a settled result as steps', () => {
  const src = (f) => readFileSync(new URL(`../js/pages/${f}.js`, import.meta.url), 'utf8');
  assert.match(src('predict'), /C\.timeSeries\(cPnl, [^\n]*signColors: true, stepped: 'before'/); assert.match(src('copysim'), /stepped: 'before'/); assert.match(src('account'), /C\.timeSeries\(c1, [^\n]*signColors: true/);
});

test('a tile\'s figure is sized by the room its tile has, not by its number of characters alone', () => {
  assert.match(css, /\.stats > \.stat \{ container-type: inline-size; \}/); assert.match(css, /\.stat \.v \{ font-size: clamp\(12px, calc\(100cqw \/ \(var\(--n, 8\) \* \.6\)\), 20px\)/); assert.doesNotMatch(css, /\.stat \.v\.x?long/);
});

test('where a browser does not know subgrid the trades\' tape keeps one line a trade: the grid is asked for only where it is known', () => {
  const plain = css.replace(/\/\*[\s\S]*?\*\//g, ''), at = [...plain.matchAll(/grid-template-columns: subgrid;/g)].map((m) => m.index); assert.ok(at.length);
  for (const i of at) { let depth = 0, inside = false; for (let k = i; k >= 0; k--) { if (plain[k] === '}') depth++; else if (plain[k] === '{') { if (depth) depth--; else if (/@supports \(grid-template-columns: subgrid\)\s*$/.test(plain.slice(0, k))) inside = true; } } assert.ok(inside, 'a subgrid outside of @supports'); }
});

test('a market\'s price line on a phone has one height whatever its digits: bid and ask stand on a line of their own', () => {
  assert.match(css.slice(css.indexOf('@media screen and (max-width: 720px) {')), /\n  \.mkt-head \.now > :last-child \{ flex: 1 0 100%; \}/);
  assert.match(readFileSync(new URL('../js/pages/market.js', import.meta.url), 'utf8'), /U\.replaceLive\(now, h\('span\.px'[^\n]*`bid [^\n]*\/ ask [^\n]*`\)\)/, 'the last part of the line is bid and ask');
});

test('the sentence that only a browser too old ever shows costs the others nothing: no font of the site is looked up for it', () => {
  assert.match(css, /\n\.late \{[^}]* font-family: sans-serif; \}/);
});

test('a table wider than its card shows it, and its name column stays', () => {
  assert.match(css, /\.tbl-wrap\.cut \{ [^}]*mask-image: linear-gradient/); assert.match(css, /\.tbl-wrap\.wide td\.ph-title, \.tbl-wrap\.wide th\.ph-name \{ position: sticky; left: 0;/);
});
