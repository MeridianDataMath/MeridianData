// The Tax center as it opens, on the invented exchange of tests/_world.mjs with its clock moved: the year it shows when the
// link names none and what it says about it, what is written into the link and into the files, the way to the files at the
// end of the report, the names of the isolated markets, which come from the exchange's product list everywhere, and the text
// of every file with an exchange whose names would run in a spreadsheet.
process.env.TZ = 'UTC';
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { page, fire } from './_dom.mjs';
import { load, root as repo } from './_load.mjs';

const tab = page(); mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: Date.UTC(2026, 11, 24) }); console.warn = () => {};
const timers = new Set(); for (const k of ['setTimeout', 'setInterval']) { const f = globalThis[k]; globalThis[k] = (...a) => { const t = f(...a); timers.add(t); return t; }; }
Object.assign(location, { hostname: 'localhost' });
const sized = new Map(); globalThis.ResizeObserver = class { constructor(fn) { this.fn = fn; } observe(el) { sized.set(el, this.fn); } unobserve(el) { sized.delete(el); } disconnect() { for (const [el, fn] of sized) if (fn === this.fn) sized.delete(el); } };   // (the page has no layout here: a test says that a box has grown)
Object.assign(globalThis, { scrollTo() {}, requestAnimationFrame: (f) => setTimeout(f, 16), WebSocket: class { constructor() { this.readyState = 0; } send() {} close() {} } });
const MD = load([...fs.readFileSync(path.join(repo, 'index.html'), 'utf8').matchAll(/<script(?: defer)? src="(js\/[^"?]+)"/g)].map((m) => m[1])), T = MD.tax, U = MD.util;
let world = null, change = null, gate = null;   // change: what the exchange answers, rewritten; gate: {of, open} holds answers back
const bettor = (who) => { const P = MD.predict, mine = world.predictions.map((p) => P.norm(p)).filter((x) => x.predictor === who || x.counterparty === who); return { address: who, total: mine.length, truncated: false, newest: mine.length, predictions: mine.map((x) => P.slim(x, { stx: true, vt: true })), claim: [], cash: null, builtAt: world.NOW }; };
globalThis.fetch = async (url, init) => {
  url = String(url); const own = /^data\/bettors\/(0x[0-9a-f]{40})\.json/.exec(url), b = own ? bettor(own[1]) : /^https?:/.test(url) ? world.answer(url, init) : null; if (b == null) throw new TypeError('Failed to fetch');
  if (gate && gate.of.test(url)) await gate.open;
  let t = JSON.stringify(b); if (change) t = change(t);
  return { ok: true, status: 200, statusText: '', headers: { get: (k) => (/content-type/i.test(k) ? 'application/json' : null) }, text: async () => t, json: async () => JSON.parse(t) };
};
const turn = async (n) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); }, pass = async (s) => { for (let i = 0; i < s * 4; i++) { mock.timers.tick(250); await turn(2); } };
const root = tab.document.createElement('div'); tab.document.body.appendChild(root); MD.router.root = root;
/** The page at `hash` with the exchange's clock and the browser's at `at`; stored: what this browser remembers */
async function visit(at, hash, stored = {}) {
  // the page before is left with all its timers (an interval would run for every second the clock is set forward)
  location.hash = '#/notfound'; MD.router.dispatch(); await turn(4); for (const t of timers) clearTimeout(t); timers.clear();
  const now = Date.parse(at); process.env.WORLD_NOW = String(now); world = await import('./_world.mjs?at=' + now); mock.timers.setTime(now);
 
  tab.store.clear(); for (const [k, v] of Object.entries(stored)) tab.store.set(k, JSON.stringify(v)); MD.api.clearCache('');
  location.hash = hash; MD.router.current = null; MD.router.dispatch(); await turn(10); await pass(8);
}
const by = (sel, re, el = root) => el.querySelectorAll(sel).find((x) => re.test(x.textContent)), heading = () => (by('h2', /^Tax year/) || { textContent: null }).textContent;
const line = () => by('p', /^Showing tax year/), inLink = () => MD.router.parse(location.hash).params, WHO = (c) => '0x' + c.repeat(20), OLD = '#/tax?address=' + WHO('a1');
/** What the files say: the ZIP's entries, and each single file as its own button saves it, {name: text} */
async function files() {
  const keep = [T.ui.download, T.zip.build], zip = {}, one = {}; T.zip.build = (x) => { for (const f of x) zip[f.name] = f.data.replace(/^\ufeff/, ''); return new Uint8Array(1); }; T.ui.download = (name, data) => { if (typeof data === 'string') one[name] = data; };
  try { for (const b of root.querySelectorAll('.ex-btn')) { b.click(); await pass(1); } } finally { [T.ui.download, T.zip.build] = keep; }
  return { zip, one };
}
const meth = () => Object.fromEntries(root.querySelectorAll('.tax-meth').pop().children.reduce((out, x, i, all) => (x.tagName === 'DT' ? out.concat([[x.textContent, all[i + 1].textContent]]) : out), []));

test('in January the page opens on the year that has ended, says so, and leaves the choice open in the link', async () => {
  await visit('2027-01-05T12:00Z', OLD);
  assert.equal(heading(), 'Tax year 2026'); assert.equal(root.querySelectorAll('.seg button').find((b) => b.classList.contains('on')).textContent, '2026');
  assert.equal(line().textContent, 'Showing tax year 2026, the last one that has ended. See 2027 so far');
  assert.deepEqual(inLink(), { address: WHO('a1'), tz: 'UTC', ccy: 'USD', sub: world.accounts[0].id }, 'no year in the link before the reader chose one');
  // the file is about 2026 for good: its link says so, and opens it again when the page would choose another
  const link = meth()['Report link']; assert.match(link, /^https:\/\/x\.test\/#\/tax\?address=0xa1/); assert.equal(MD.router.parse(link.slice(link.indexOf('#'))).params.year, '2026');
  await visit('2027-08-05T12:00Z', link.slice(link.indexOf('#'))); assert.equal(heading(), 'Tax year 2026'); assert.equal(line(), undefined, 'a year in the link is the reader\'s own choice');
});

test('the way to the other year goes there with what the cards have written into the link since', async () => {
  await visit('2027-01-05T12:00Z', OLD); const a = line().querySelector('a'); assert.equal(MD.router.parse(a.href).params.year, '2027');
  MD.router.setParams({ pdate: 'verdict' }, { silent: true }); a.click(); assert.deepEqual(MD.router.parse(a.href).params, Object.assign(inLink(), { year: '2027' })); assert.equal(MD.router.parse(a.href).params.pdate, 'verdict');
  await visit('2027-01-05T12:00Z', a.href); assert.equal(heading(), 'Tax year 2027'); assert.equal(line(), undefined); assert.equal(inLink().year, '2027');
  // the lit chip pressed: the year shown is chosen now, for a link that stays on it
  let to = null; const go = MD.router.go; MD.router.go = (u) => { to = u; }; try { await visit('2027-01-05T12:00Z', OLD); by('.seg button', /^2026$/).click(); } finally { MD.router.go = go; } assert.equal(MD.router.parse(to).params.year, '2026');
});

test('where the new year has not begun, or half of it is over, or the account is newer than it', async () => {
  // 23:30 UTC on New Year's Eve: 2027 in Berlin, 2026 in New York, where it is the only year there is
  await visit('2026-12-31T23:30Z', OLD + '&tz=Europe%2FBerlin'); assert.equal(heading(), 'Tax year 2026'); assert.match(line().textContent, /^Showing tax year 2026, the last one that has ended\. See 2027 so far$/);
  await visit('2026-12-31T23:30Z', OLD + '&tz=America%2FNew_York'); assert.equal(heading(), 'Tax year 2026'); assert.equal(line(), undefined);
  await visit('2027-07-01T00:30Z', OLD); assert.equal(heading(), 'Tax year 2027'); assert.equal(line().textContent, 'Showing tax year 2027 so far: half of it is over. See 2026, the last one that has ended');
  // opened 5.5 days ago, on 5 January
  await visit('2027-01-10T12:00Z', '#/tax?address=' + WHO('97')); assert.equal(heading(), 'Tax year 2027');
  assert.equal(line().textContent, 'Showing tax year 2027 so far: this perps subaccount was opened in it, on 5 Jan 2027. Meridian Predict activity can be older. See 2026');
  // the United Kingdom's year is past its half in January, and the one before ended before anything was here
  await visit('2027-01-05T12:00Z', OLD + '&fy=uk'); assert.equal(heading(), 'Tax year 2026/27'); assert.equal(line(), undefined); assert.equal(inLink().year, undefined);
});

test('a wallet that has only Predict gets the year that has ended too; a year nobody can have stays in the link, with a note', async () => {
  await visit('2027-01-05T12:00Z', '#/tax?address=' + WHO('f6')); assert.match(root.textContent, /has no Meridian perps subaccount/);
  assert.match(line().textContent, /^Showing tax year 2026, the last one/); assert.match(root.textContent, /Period 2026-01-01 00:00 UTC → 2027-01-01 00:00 UTC/); assert.equal(MD.router.parse(meth()['Report link'].replace(/^[^#]*/, '')).params.year, '2026');
  await visit('2027-01-05T12:00Z', OLD + '&year=2031'); assert.equal(heading(), 'Tax year 2026'); assert.match(root.textContent, /No Meridian activity in Tax year 2031 .*; showing Tax year 2026\./); assert.ok(line()); assert.equal(inLink().year, '2031');
});

test('opened without a wallet, the page takes the last one viewed and writes it into the link, and so into the files', async () => {
  await visit('2027-01-05T12:00Z', '#/tax', { 'md.lastAccount': { address: WHO('a1') } }); assert.equal(heading(), 'Tax year 2026');
  assert.equal(inLink().address, WHO('a1')); assert.equal(MD.router.parse(meth()['Report link'].replace(/^[^#]*/, '')).params.address, WHO('a1'));
});

test('the head of the page leads to the files, the ZIP of everything first; there they stay while what is above them fills in, until the reader moves on; who only reads is left alone', async () => {
  const way = () => by('button', /^Files \(CSV, ZIP\)$/), card = () => by('h3', /^Files \(CSV, ZIP\)$/).closest('.card'), ZIP = 'Download everything (ZIP)';
  await visit('2027-01-05T12:00Z', '#/tax'); assert.equal(way(), undefined, 'no wallet, no files');
  // the ledger is in, the fills are not (wallets the page has not read yet: it keeps what it read)
  for (const [who, pressed, moved, scroll] of [['b2', true, null, 13000], ['c3', true, 'wheel', 9000], ['d4', false, null, 9000]]) {
    let open = null; gate = { of: /order\/fill/, open: new Promise((r) => { open = r; }) };
    try {
      await visit('2027-01-05T12:00Z', '#/tax?address=' + WHO(who)); assert.doesNotMatch(root.textContent, /Trade detail: /); assert.ok(!way().disabled);
      const c = card(), rows = () => by('h2', /^Disposals/).closest('.card').querySelectorAll('tr').length, was = rows(); let went = 0; c.scrollIntoView = () => { went++; }; root.scrollTop = 9000;
      c.getBoundingClientRect = () => ({ top: 73 + (rows() > was ? 4000 : 0) + 9000 - root.scrollTop }); const grown = () => sized.get(c.parentNode)();
      if (pressed) { way().click(); assert.equal(went, 1); assert.equal(document.activeElement.textContent, ZIP); assert.ok(c.contains(document.activeElement)); assert.equal(c.querySelector('button').textContent, ZIP); } if (moved) fire(root, moved);
      grown(); assert.equal(root.scrollTop, 9000, 'nothing has grown yet'); open(); await pass(8); assert.match(root.textContent, /Trade detail: /); assert.ok(rows() > was); grown(); grown(); assert.equal(root.scrollTop, scroll, who);
      if (pressed) { assert.ok(c.contains(document.activeElement)); assert.equal(document.activeElement.textContent, ZIP, 'the keyboard too, though the list was drawn again'); }
    } finally { gate = null; open(); }
  }
  await visit('2027-01-05T12:00Z', '#/tax?address=' + WHO('f6')); way().click(); assert.ok(card().contains(document.activeElement)); assert.equal(document.activeElement.textContent, ZIP);
});

test('the isolated markets are named from the exchange\'s product list, one listed today too: in the report, its files and the account page', async () => {
  // a stock is listed in the place of the euro; and the pools of the isolated markets take no deposits, as on the real exchange (what tells their position fees)
  change = (t) => t.replaceAll('EUR', 'NEWCO').replace(/("name":"(?:XAU|SPY)USD","depositEnabled":)true/g, '$1false');
  try {
    await visit('2027-01-05T12:00Z', OLD);
    assert.match(root.textContent, /Position fees on the mPerp markets \(XAU, SPY, NEWCO\)/); assert.match(root.textContent, /Position fees \(mPerps\)charged on positions in the isolated markets \(XAU, SPY, NEWCO\); booked when settled/);
    const stocks = root.querySelectorAll('tr').filter((r) => /^Stock mPerps/.test(r.textContent)); assert.equal(stocks.length, 2, 'a class of its own, under both readings'); assert.match(stocks[0].textContent, /\$25\.00/); assert.doesNotMatch(root.textContent, /Other · /);
    const text = Object.entries((await files()).zip).find(([n]) => /by-class/.test(n))[1]; assert.match(text, /commodity mPerps \(XAU\), equity-ETF mPerps \(SPY\), stock mPerps \(NEWCO\)/); assert.match(text, /^Meridian perps,Stock mPerps,/m);
    await visit('2027-01-05T12:00Z', '#/account?address=' + WHO('a1')); const said = () => root.querySelectorAll('[title]').map((x) => x.title).concat(root.textContent).filter((x) => /the isolated markets/.test(x));
    assert.ok(said().length); for (const x of said()) assert.match(x, /the isolated markets \(XAU, SPY, NEWCO\) charge them/);
    by('.tabs button', /^Position fees/).click(); await pass(4); assert.match(root.textContent, /the isolated markets \(XAU, SPY, NEWCO\) charge them; crypto perps do not/);
  } finally { change = null; }
});

test('no file of the report runs a formula in a spreadsheet, whatever the exchange calls its markets and questions, in either CSV style', async () => {
  change = (t) => t.replaceAll('EUR-USD', '=1+1;=2+2').replace(/"Question /g, '"@SUM(1);=3+3\\r\\n=4+4 Question ');
  try {
    for (const sep of [',', ';']) {
      await visit('2027-01-05T12:00Z', OLD + '&lot=fifo&lscope=wallet', { 'md.tax.csv': sep }); await pass(6); const { zip, one } = await files();
      for (const id of ['summary', 'by-class', 'disposals', 'funding', 'closed', 'daily', 'transactions', 'fills', 'transfers', 'koinly', 'cointracking', 'predict', 'holdings', 'lots']) assert.ok(Object.keys(zip).some((n) => n.includes(id)), 'no file ' + id + ' in ' + Object.keys(zip).join(', '));
      let seen = 0; const made = (x) => String(x).replace(/^Generated.*$/m, '');   // (built a moment apart)
      for (const [name, text] of Object.entries(zip).filter(([n]) => /\.csv$/.test(n))) {
        assert.equal(made(one[name]), made(text), name + ' is the same from its own button');
        const sp = /koinly|cointracking/.test(name) ? ',' : sep, num = sp === ';' ? /^[+-]\d+(,\d+)?(e[+-]\d+)?$/ : /^[+-]\d+(\.\d+)?(e[+-]\d+)?$/;   // (the tax tools read commas only)
        for (const [, c] of text.matchAll(new RegExp(`(?:^|[${sp}\\n])"?((?<=")(?:[^"]|"")*|[^${sp}"\\r\\n]*)`, 'g'))) { if (/=1\+1|SUM\(1\)/.test(c)) seen++; assert.ok(!/^[=+\-@\t]/.test(c) || num.test(c), name + ': ' + c.slice(0, 80)); }
        // a comma file opened by an Excel that splits at semicolons (Germany, France, Poland…)
        if (sp === ',') for (const c of text.split(/[;\r\n]/)) assert.ok(!/^"?[=+\-@\t]/.test(c), name + ' split at semicolons: ' + c.slice(0, 80));
      }
      assert.ok(seen > 20, 'the names are in the files: ' + seen);
    }
  } finally { change = null; }
});
