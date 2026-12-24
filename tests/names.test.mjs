// The site's scripts share one global, MD, and nothing checks at build time that a name one of them uses exists: a typo
// (U.fmtUds, A.balance) or a function renamed in one place only shows when a visitor opens the page that calls it. Here
// every script is loaded in the page's own order, and each chain that starts at MD or at a file's short name for a part
// of it (const U = MD.util) is followed through the real objects.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { page } from './_dom.mjs';
import { load, root } from './_load.mjs';

page();
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8'), srcs = (s) => [...s.matchAll(/<script(?: defer)? src="(js\/[^"?]+)"/g)].map((m) => m[1]);
const files = [...new Set(srcs(html))];   // (a file that two groups hold is there once)
const MD = load(files);
// comments out (a "//" inside an address stays), and "a?.b" as "a.b"
const code = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1').replace(/\?\.(?=[a-z_$])/gi, '.');

/** What the sources use and set on MD: uses [[file, as written, from MD on], …], sets { from MD on: [file, …] } */
function chains(sources) {
  const uses = [], sets = new Map();
  for (const [file, text] of Object.entries(sources)) {
    const s = code(text), short = new Map([['MD', '']]);   // this file's short names: U → .util, LB → .router.pages.leaderboard
    const full = (chain) => { const [head, ...rest] = chain.replace(/^window\./, '').split('.'); return short.has(head) ? [short.get(head), ...rest].join('.') : null; };
    const other = new Set();   // names the file also gives to something else: left alone
    for (const [, name, chain] of s.matchAll(/(?:\b(?:const|let|var)|,) ([A-Z]\w*) = (?:\(?((?:window\.)?[A-Z]\w*(?:\.\w+)+)(?= *[;,)=\n]| \|\|))?/g)) {
      const at = chain ? full(chain) : null; if (at == null || (short.has(name) && short.get(name) !== at)) { if (name !== 'MD') other.add(name); } else short.set(name, at);
    }
    for (const name of other) short.delete(name);
    for (const m of s.matchAll(/(?<![\w$.'"/#-])((?:window\.)?[A-Z]\w*(?:\.[\w$]+)+)( *=(?![=>]))?/g)) {
      const at = full(m[1]); if (at == null) continue;
      if (m[2]) sets.set(at, [...(sets.get(at) || []), file]); uses.push([file, m[1], at]);
    }
  }
  return { uses, sets };
}
/** What the sources use of MD and no source defines: ["js/x.js: U.fmtUds", …] */
function unknown(sources) {
  const { uses, sets: assigned } = chains(sources), out = new Set();
  for (const [file, chain, at] of uses) {
    let o = MD, p = '';
    for (const k of at.split('.').slice(1)) {
      if (o == null) break;   // (filled in while the page runs: what it holds is not known here)
      p += '.' + k;
      if (!(k in Object(o)) && !assigned.has(p)) { out.add(file + ': ' + chain); break; }
      o = Object(o)[k];
    }
  }
  return [...out].sort();
}
// (the builders in scripts/ use the same parts in Node, and set a switch or two on them)
const sources = Object.fromEntries([...files, ...fs.readdirSync(path.join(root, 'scripts')).filter((f) => f.endsWith('.mjs')).map((f) => 'scripts/' + f)].map((f) => [f, fs.readFileSync(path.join(root, f), 'utf8')]));

test('every script uses only what some script defines on MD', () => {
  assert.ok(files.length > 30, 'the scripts of index.html, the ones loaded on demand too'); assert.ok(MD.tax && MD.predict && MD.copysim, 'loaded');
  assert.deepEqual(unknown(sources), [], 'used, but defined nowhere');
});

/** The uses of what only a group loaded on demand sets, by a script it is not sure to be there for: ["js/x.js: MD.cards.y"].
 *  It is there inside the group, after the script's own MD.need('group'), and for a group no address opens when every
 *  script that asks for it is of that one or asks for both (Copy trading's simulator and the copy agent's page). */
const groups = Object.fromEntries([...html.matchAll(/<template id="lazy-(\w+)">([\s\S]*?)<\/template>/g)].map((m) => [m[1], srcs(m[2])]));
function early(sources) {
  const { uses, sets } = chains(sources), late = new Set(Object.values(groups).flat()), out = new Set(), asks = (f, g) => sources[f].includes(`MD.need('${g}')`);
  for (const [file, chain, at] of uses) {
    let by = null; for (let c = at; c && !by; c = c.slice(0, c.lastIndexOf('.'))) by = sets.get(c) || null;   // the nearest part that some script sets
    if (!by || by.some((f) => !late.has(f)) || file.startsWith('scripts/')) continue;
    const mine = Object.keys(groups).filter((g) => groups[g].includes(file)), ok = (g) => asks(file, g) || (mine.length > 0 && mine.every((m) => !MD.router.LAZY[m] && files.filter((f) => asks(f, m)).every((f) => groups[g].includes(f) || asks(f, g))));
    const inEvery = mine.length > 0 && mine.every((g) => by.some((f) => groups[g].includes(f)));
    if (!inEvery && !Object.keys(groups).some((g) => by.some((f) => groups[g].includes(f)) && ok(g))) out.add(file + ': ' + chain);
  }
  return [...out].sort();
}
test('what a group loaded on demand sets is used only where that group is sure to be there', () => {
  assert.ok(groups.account.includes('js/cards.js') && groups.predict.includes('js/cards.js')); assert.deepEqual(early(sources), []);
  const plant = (file, line) => early(Object.assign({}, sources, { [file]: sources[file].replace(/\}\)\(\);\s*$/, (end) => line + '\n' + end) })).join();
  assert.equal(plant('js/pages/leaderboard.js', "MD.cards.sharePage({});"), 'js/pages/leaderboard.js: MD.cards.sharePage', 'a page of the first load');
  assert.equal(plant('js/pages/dashboard.js', "MD.flex.open({});"), 'js/pages/dashboard.js: MD.flex.open', 'another group');
  assert.equal(plant('js/cards.js', "MD.router.pages.account.mount();"), 'js/cards.js: MD.router.pages.account.mount', 'a file of two groups, by what one of them sets');
  assert.equal(plant('js/pages/leaderboard.js', "MD.need('account').then(() => MD.cards.sharePage({}));"), '', 'after asking for it');
});

test('the check finds a name mistyped or renamed in one place, in each kind of chain', () => {
  const plant = (file, line) => unknown(Object.assign({}, sources, { [file]: sources[file].replace(/\}\)\(\);\s*$/, (end) => line + '\n' + end) + (file.endsWith('.mjs') ? line : '') })).join();
  assert.equal(plant('js/pages/home.js', "U.fmtUds(1);"), 'js/pages/home.js: U.fmtUds');
  assert.equal(plant('js/pages/home.js', "U.favorites.lst().length;"), 'js/pages/home.js: U.favorites.lst');
  assert.equal(plant('js/pages/favorites.js', "const x = await (A?.balance(1));"), 'js/pages/favorites.js: A.balance');
  assert.equal(plant('js/pages/tax.js', "MD.tax.load.upnll(1);"), 'js/pages/tax.js: MD.tax.load.upnll');
  assert.equal(plant('js/tax/lots.js', "T.fils.rows(1);"), 'js/tax/lots.js: T.fils.rows');
  assert.equal(plant('js/pages/predict.js', "P.snapshotFil('x');"), 'js/pages/predict.js: P.snapshotFil');
  assert.equal(plant('js/app.js', "MD.homeSumary.build();"), 'js/app.js: MD.homeSumary.build');
  assert.equal(plant('scripts/build-snapshot.mjs', "AN.leaderboardRw(1);"), 'scripts/build-snapshot.mjs: AN.leaderboardRw');
  assert.equal(plant('js/pages/home.js', "MD.madeHere = {}; MD.madeHere.now = 1; MD.madeHere.now;\n// U.inAComment(1)\n/* A.andHere */ const s = 'https://x/U.notCode';"), '', 'what a file sets itself, a comment, an address');
});
