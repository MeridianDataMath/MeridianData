/* MeridianDataHub — a copy of what a visitor entered. Favorites, followed leaders with the alert settings, paper copies and
   the USDe opening lots typed into the Tax center are kept in the browser only, and a browser may clear them. "Save a
   copy" on the Favorites page writes them into one file a person can read (JSON); "Restore from a copy" checks every field
   of such a file, shows what it would change, and adds what is missing or replaces what is here, as the visitor chooses. A
   file that is no copy changes nothing, nor does one the browser has no room for. Nothing secret goes into it (the ntfy
   topic, the copy agent's access). Comes with the Favorites page (index.html: lazy-favorites). */
(function () {
  const MD = window.MD; const U = MD.util; const UI = MD.ui; const AL = MD.alerts; const h = U.h;
  const B = (MD.backup = {});
  B.VERSION = 1;   // the file's: raised when a page from before would misread it
  const APP = 'MeridianDataHub', PAPER = 'md.paper.', LOTS = 'md.tax.lots.', MAX_BYTES = 10e6;   // (the keys of js/copy/paper.js and js/tax/view-lots.js; a browser gives a site about 5 MB to keep)
  const ABOUT = 'What you entered on MeridianDataHub, kept in one browser: favorites, followed leaders and alert settings, paper copies, USDe opening lots. To use it, open the Favorites page there and choose Restore from a copy. Nothing secret is in it: an ntfy topic has to be entered again.';

  // ---- what each field must be ----
  const real = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : undefined);
  const when = (t) => (t > Date.UTC(2024, 0, 1) && t < Date.now() + U.DAY ? t : undefined);
  const str = (x, ok, out = x) => (typeof x === 'string' && ok(x) ? out : undefined);
  /** kind → [what it is, in words; the value as the site keeps it, undefined when it is not one] */
  const KIND = {
    wallet: ['a wallet address', (x) => str(x, U.isAddress, String(x).trim().toLowerCase())],
    account: ['a subaccount ID', (x) => str(x, U.isUuid, String(x).trim().toLowerCase())],
    id: ['an ID', (x) => str(x, (s) => /^[0-9a-z][\w:.-]{0,99}$/i.test(s))],
    date: ['a date with its time', (x) => (typeof x === 'string' ? when(Date.parse(x)) : undefined)],
    time: ['a time', (x) => when(real(x))],
    day: ['a day like 2026-12-31', (x) => str(x, (s) => { const t = /^\d{4}-\d{2}-\d{2}$/.test(s) ? Date.parse(s + 'T00:00:00Z') : NaN; return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === s; })],
    number: ['a number', real],
    amount: ['a number of 0 or more', (x) => (real(x) >= 0 ? x : undefined)],
    wait: ['a delay in seconds, an hour at most', (x) => (real(x) >= 0 && x <= 3600 ? x : undefined)],   // (the simulator offers up to 120: one of weeks, more than a timer holds, had its page ask the exchange without a pause)
    count: ['a whole number', (x) => (Number.isInteger(x) && x >= 0 ? x : undefined)],
    yes: ['true or false', (x) => (typeof x === 'boolean' ? x : undefined)],
    text: ['a short text', (x) => str(x, (s) => s.length <= 300)],
  };
  /** x in this shape, with only the fields it names; throws an Error that says which field is not what it must be. A shape
   *  is a KIND's name, words to choose from ("fixed|ratio"), [one shape, or another], { list: shape, max },
   *  { each: shape, max } (values by an ID), or { field: shape, … }, where "field?" may be missing */
  B.fit = (shape, x, at = '') => {
    const no = (what) => { throw new Error((at ? `"${at}"` : 'it') + ' is not ' + what); }, sub = (k) => (at ? at + '.' : '') + k;
    if (typeof shape === 'string') {
      if (shape.includes('|')) return shape.split('|').includes(x) ? x : no('one of: ' + shape.split('|').join(', '));
      const v = KIND[shape][1](x); return v === undefined ? no(KIND[shape][0]) : v;
    }
    if (Array.isArray(shape)) { for (const s of shape.slice(0, -1)) try { return B.fit(s, x, at); } catch (_) {} return B.fit(shape[shape.length - 1], x, at); }
    if (shape.list) return Array.isArray(x) && x.length <= shape.max ? x.map((y, i) => B.fit(shape.list, y, sub(i + 1))) : no('a list of at most ' + shape.max);
    if (!x || typeof x !== 'object' || Array.isArray(x)) no('a set of fields');
    if (shape.each) { const all = Object.entries(x); if (all.length > shape.max) no('a list of at most ' + shape.max); return Object.fromEntries(all.map(([k, v]) => [B.fit('id', k, sub(k.slice(0, 40))), B.fit(shape.each, v, sub(k))])); }
    const out = {};
    for (const f of Object.keys(shape)) { const k = f.replace('?', ''); if (x[k] == null && f !== k) { if (x[k] === null) out[k] = null; } else out[k] = B.fit(shape[f], x[k], sub(k)); }
    return out;
  };

  /** A paper copy as js/copy/paper.js keeps it (its version V), which goes into the file as it is. What an account of an
   *  earlier version may lack has a "?". A field added there belongs here too, or a copy loses it (tests/backup.test.mjs
   *  compares the two) */
  const BY_ID = { each: 'number', max: 50000 }, EPISODE = { ticker: 'text', pid: 'id', openedAt: 'time', closedAt: 'time', entryNotional: 'number', gross: 'number', fees: 'number', funding: 'number', drift: 'number', slip: 'number', net: 'number', fills: 'count', long: 'yes', 'why?': 'text' };
  B.PAPER_V = 4;
  B.PAPER = {
    'v?': 'count', sid: 'account', address: 'wallet', startedAt: 'time', lastSeen: 'time', 'fillT?': 'time', 'fundingAt?': 'time', 'rev?': 'count',
    settings: { mode: 'fixed|ratio|perfill', size: 'amount', 'maxPos?': 'amount', ratio: 'amount', delay: 'wait', slipBps: [BY_ID, 'number'], feeRate: BY_ID, 'markets?': { list: 'id', max: 1000 } },
    'pre?': BY_ID, 'pre0?': BY_ID, 'oc?': BY_ID, seen: BY_ID,
    open: { each: { pid: 'id', ticker: 'text', k: 'number', qty: 'number', 'leaderQty?': 'number', cash: 'number', fees: 'number', slip: 'number', drift: 'number', funding: 'number', openedAt: 'time', fills: 'count', entryNotional: 'number', 'basis?': 'number', 'leaderPx0?': 'number', 'side?': 'number', 'capped?': 'yes' }, max: 1000 },
    closed: { list: EPISODE, max: 500 },
    log: { list: { t: 'time', leaderT: 'time', ticker: 'text', side: 'BUY|SELL', qty: 'number', leaderQty: 'number', leaderPx: 'number', px: 'number', fee: 'number', drift: 'number', live: 'yes', 'why?': 'text', 'closed?': EPISODE }, max: 200 },
    totals: { realized: 'number', fees: 'number', slip: 'number', driftLive: 'number', driftModeled: 'number', funding: 'number', liveFills: 'count', caughtUp: 'count' },
  };

  // ---- the file's words for what the site keeps, and back ----
  const iso = (t) => new Date(U.num(t) || Date.now()).toISOString();
  const short = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  const notShown = (address) => { if (U.isExcluded(address)) throw new Error('this account is not shown on this site'); };
  const HELD = { out: 'outside Meridian', predict: 'Predict wallet' };   // MD.tax.lots' two places
  const FAVORITE = {
    out: (f) => ({ wallet: f.address, subaccount: f.subaccountId, subaccountName: f.name, name: f.label, added: iso(f.addedAt) }),
    in(x) {
      const f = B.fit({ wallet: 'wallet', subaccount: 'account', 'subaccountName?': 'text', 'name?': 'text', added: 'date' }, x), label = short(f.name).slice(0, U.FAV_LABEL_MAX); notShown(f.wallet);
      return Object.assign({ subaccountId: f.subaccount, address: f.wallet, addedAt: f.added }, f.subaccountName ? { name: short(f.subaccountName) } : null, label ? { label } : null);
    },
  };
  const BETTOR = {
    out: (b) => ({ wallet: b.address, added: iso(b.addedAt) }),
    in(x) { const b = B.fit({ wallet: 'wallet', added: 'date' }, x); notShown(b.wallet); return { address: b.wallet, addedAt: b.added }; },
  };
  const LEADER = {
    out: (l) => ({ wallet: l.address, subaccount: l.sid, subaccountName: l.name || undefined, followed: iso(l.addedAt) }),
    in(x) { const l = B.fit({ wallet: 'wallet', subaccount: 'account', 'subaccountName?': 'text', followed: 'date' }, x); notShown(l.wallet); return { sid: l.subaccount, address: l.wallet, name: short(l.subaccountName), addedAt: l.followed }; },
  };
  const ALERTS = {
    out: (a) => ({ tellWhenALeader: { opens: a.events.open, adds: a.events.add, reduces: a.events.reduce, closes: a.events.close, reverses: a.events.reverse, isLiquidated: a.events.liq }, smallestOrderUsd: a.minNotional, browserNotification: a.browser, ntfyServer: a.server }),
    in(x) {
      const a = B.fit({ tellWhenALeader: { opens: 'yes', adds: 'yes', reduces: 'yes', closes: 'yes', reverses: 'yes', isLiquidated: 'yes' }, smallestOrderUsd: 'amount', browserNotification: 'yes', ntfyServer: 'text' }, x), e = a.tellWhenALeader;
      // (an address and nothing behind it: "https://ntfy.sh/theirs?" would send the alerts to somebody else's topic)
      if (!AL.pageServerOk(a.ntfyServer) || new URL(a.ntfyServer).origin !== a.ntfyServer.replace(/\/+$/, '')) throw new Error('"ntfyServer" is not one the site can use');
      return { events: { open: e.opens, add: e.adds, reduce: e.reduces, close: e.closes, reverse: e.reverses, liq: e.isLiquidated }, minNotional: a.smallestOrderUsd, browser: a.browserNotification, server: a.ntfyServer };
    },
  };
  const PAPERCOPY = {
    out: (p) => p,
    in(x) { const p = B.fit(B.PAPER, x); if ((p.v || 0) > B.PAPER_V) throw new Error('it was kept by a newer version of the site'); notShown(p.address); return p; },
  };
  const LOT = {
    out: (l) => ({ held: HELD[l.at] || HELD.out, acquired: l.date, units: U.num(l.units), cost: U.num(l.cost), currency: l.ccy || 'USD' }),
    in(x) {   // (as the form takes one: MD.tax.lots.cleanLot)
      const l = B.fit({ held: Object.values(HELD).join('|'), acquired: 'day', units: 'amount', cost: 'amount', currency: MD.tax.CCY.join('|') }, x); if (!l.units) throw new Error('"units" is 0');
      return { at: l.held === HELD.predict ? 'predict' : 'out', date: l.acquired, units: l.units, cost: l.cost, ccy: l.currency };
    },
  };

  // ---- this browser ----
  /** What it keeps now: { favorites, bettors, leaders, alerts (the settings), paper, lots: [{ address, list }] } */
  B.here = () => {
    const s = AL.state(), mine = (x) => !!x && U.isAddress(x.address) && !U.isExcluded(x.address);
    return {
      favorites: U.favorites.list().filter(mine), bettors: U.bettors.list(), leaders: s.leaders.filter(mine),
      alerts: { events: Object.assign(AL.DEF().events, s.events), minNotional: U.num(s.minNotional), browser: !!s.browser, server: s.ntfy.server },
      paper: U.storage.keys(PAPER).map((k) => U.storage.get(k, null)).filter(mine),
      lots: U.storage.keys(LOTS).map((k) => ({ address: k.slice(LOTS.length), list: U.storage.get(k, null) })).filter((x) => mine(x) && Array.isArray(x.list) && x.list.length),
    };
  };
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const standard = (a) => { const d = AL.DEF(); return same([a.events, a.minNotional, a.browser, a.server], [d.events, d.minNotional, d.browser, d.ntfy.server]); };
  /** What that is, in words: ['3 favorites', '1 paper copy', …] */
  B.words = (m) => [[m.favorites.length, 'favorite'], [m.bettors.length, 'favorite bettor'], [m.leaders.length, 'followed leader'], [m.paper.length, 'paper copy', 'paper copies'], [U.sum(m.lots, (x) => x.list.length), 'USDe opening lot']]
    .filter(([n]) => n).map(([n, one, more]) => `${U.fmtNum(n, 0)} ${n === 1 ? one : more || one + 's'}`).concat(!m.alerts || standard(m.alerts) ? [] : ['your alert settings']);

  // ---- the file ----
  /** The file's text: a line for each entry, so that a person can read it */
  B.text = (m) => {
    const rows = (list) => (list.length ? '[\n    ' + list.map((x) => JSON.stringify(x)).join(',\n    ') + '\n  ]' : '[]');
    return '{\n  ' + [
      ['app', JSON.stringify(APP)], ['about', JSON.stringify(ABOUT)], ['version', B.VERSION], ['saved', JSON.stringify(iso())],
      ['favorites', rows(m.favorites.map(FAVORITE.out))], ['favoriteBettors', rows(m.bettors.map(BETTOR.out))], ['followedLeaders', rows(m.leaders.map(LEADER.out))], ['alertSettings', JSON.stringify(ALERTS.out(m.alerts))],
      ['paperCopies', rows(m.paper.map(PAPERCOPY.out))], ['openingLots', rows(m.lots.flatMap((w) => w.list.map((l) => Object.assign({ wallet: w.address }, LOT.out(l)))))],
    ].map(([k, v]) => `"${k}": ${v}`).join(',\n  ') + '\n}\n';
  };
  /** A file's text → { saved (when), left (['Favorite 3: "wallet" is not a wallet address', …]: what cannot be used), and
   *  the rest as B.here() has it }. An Error, in words for the visitor, when it is no copy at all. */
  B.read = (text) => {
    let x = null; try { x = JSON.parse(String(text).replace(/^\uFEFF/, '')); } catch (_) {}
    if (!x || typeof x !== 'object' || x.app !== APP || !(Number.isInteger(x.version) && x.version > 0)) throw new Error('This file is no copy saved by MeridianDataHub, or it is damaged.');
    if (x.version > B.VERSION) throw new Error('This copy was saved by a newer version of the site: reload the page, then try again.');
    const left = [], out = { saved: KIND.date[1](x.saved) || null, left };
    const entry = (what, y, kind) => { try { return kind.in(y); } catch (e) { left.push(what + ': ' + e.message); return null; } };
    const list = (field, what, kind, idOf) => {
      if (!Array.isArray(x[field]) || x[field].length > 5000) throw new Error(`This copy is damaged: its list "${field}" is missing or cannot be read.`);
      const ids = new Set(); return x[field].map((y, i) => entry(what + ' ' + (i + 1), y, kind)).filter((y) => y && (!idOf || (!ids.has(idOf(y)) && ids.add(idOf(y)))));   // (one entry for an account)
    };
    if (x.favoriteBettors === undefined) x.favoriteBettors = [];   // (a copy from before 29 December 2026)
    out.favorites = list('favorites', 'Favorite', FAVORITE, (f) => f.subaccountId); out.bettors = list('favoriteBettors', 'Favorite bettor', BETTOR, (b) => b.address); out.leaders = list('followedLeaders', 'Followed leader', LEADER, (l) => l.sid);
    out.alerts = entry('Alert settings', x.alertSettings, ALERTS); out.paper = list('paperCopies', 'Paper copy', PAPERCOPY, (p) => p.sid);
    const byWallet = new Map(), lot = { in: (y) => { const w = B.fit({ wallet: 'wallet' }, y).wallet; notShown(w); return [w, LOT.in(y)]; } };
    for (const [w, l] of list('openingLots', 'Opening lot', lot)) byWallet.set(w, (byWallet.get(w) || []).concat([l]));
    out.lots = [...byWallet].map(([address, l]) => ({ address, list: l }));
    return out;
  };

  // ---- what restoring does ----
  const EVENTS = { open: 'opens', add: 'adds', reduce: 'reduces', close: 'closes', reverse: 'reverses', liq: 'is liquidated' };   // (the alerts card's words)
  /** b's entries that a does not have, each as often as it is there (two equal lots are two lots) */
  const lacks = (a, b) => { const left = a.map((x) => JSON.stringify(x)); return b.filter((x) => { const i = left.indexOf(JSON.stringify(x)); if (i >= 0) left.splice(i, 1); return i < 0; }); };
  const lot = (x) => ({ at: x.at === 'predict' ? 'predict' : 'out', date: x.date, units: U.num(x.units), cost: U.num(x.cost), ccy: x.ccy || 'USD' });
  /** mode 'add': what is here stays, and what only the copy has is added; 'replace': afterwards the browser keeps what the
   *  copy holds, no more. → { after (as B.here), rows: [{ part, copy, here, after (how many), notes: [{ text, lost }] }] } */
  B.plan = (here, copy, mode) => {
    const add = mode !== 'replace', after = {}, rows = [];
    const wallet = (x) => U.shortAddr(x.address, 4), some = (list) => list.slice(0, 5).join(', ') + (list.length > 5 ? ` and ${list.length - 5} more` : '');
    const note = (list, word, lost) => (list.length ? [{ text: `${list.length} ${word}: ${some(list)}`, lost: !!lost }] : []);
    const row = (part, count, ...notes) => rows.push({ part, copy: count(copy), here: count(here), after: count(after), notes: notes.flat() });
    const without = (a, b, id) => { const ids = new Set(b.map(id)); return a.filter((x) => !ids.has(id(x))); };   // a's that b has not

    const fid = (f) => f.subaccountId, named = new Map(copy.favorites.map((f) => [fid(f), f.label])), had = new Map(here.favorites.map((f) => [fid(f), f.label || ''])), fname = (f) => f.label || wallet(f);
    after.favorites = add ? here.favorites.map((f) => (!f.label && named.get(fid(f)) ? Object.assign({}, f, { label: named.get(fid(f)) }) : f)).concat(without(copy.favorites, here.favorites, fid)) : copy.favorites;
    row('Favorites', (m) => m.favorites.length, note(without(after.favorites, here.favorites, fid).map(fname), 'added'),
      note(after.favorites.filter((f) => had.has(fid(f)) && had.get(fid(f)) !== (f.label || '')).map((f) => `${had.get(fid(f)) || wallet(f)} → ${fname(f)}`), 'renamed', !add), note(without(here.favorites, after.favorites, fid).map(fname), 'removed', true));

    const bid = (b) => b.address;
    after.bettors = add ? here.bettors.concat(without(copy.bettors, here.bettors, bid)) : copy.bettors;
    row('Favorite bettors', (m) => m.bettors.length, note(without(after.bettors, here.bettors, bid).map(wallet), 'added'), note(without(here.bettors, after.bettors, bid).map(wallet), 'removed', true));

    const lid = (l) => l.sid, more = add ? without(copy.leaders, here.leaders, lid) : copy.leaders, room = AL.MAX_LEADERS - (add ? here.leaders.length : 0);
    after.leaders = (add ? here.leaders : []).concat(more.slice(0, Math.max(0, room)));
    // the settings are one choice: added only where nobody has changed them yet
    const a = copy.alerts && (!add || standard(here.alerts)) ? copy.alerts : here.alerts, told = (on) => Object.keys(EVENTS).filter((k) => a.events[k] !== here.alerts.events[k] && a.events[k] === on).map((k) => EVENTS[k]);
    after.alerts = a;
    const set = [told(true).length ? 'tells when a leader ' + told(true).join(', ') : '', told(false).length ? 'no longer when it ' + told(false).join(', ') : '', a.minNotional !== here.alerts.minNotional ? `orders of at least ${U.fmtUsd(a.minNotional, { dp: 0 })} (here ${U.fmtUsd(here.alerts.minNotional, { dp: 0 })})` : '',
      a.browser !== here.alerts.browser ? 'browser notifications ' + (a.browser ? 'on' : 'off') : '', a.server !== here.alerts.server ? 'ntfy server ' + a.server : ''].filter(Boolean).join('; ');
    row('Followed leaders', (m) => m.leaders.length, note(without(after.leaders, here.leaders, lid).map(wallet), 'added'), note(without(here.leaders, after.leaders, lid).map(wallet), 'removed', true),
      note(more.slice(Math.max(0, room)).map(wallet), `left out (at most ${AL.MAX_LEADERS} can be followed)`, true), set ? [{ text: 'alert settings of the copy: ' + set, lost: !standard(here.alerts) }] : []);

    const pid = (p) => p.sid, since = (p) => `${wallet(p)} since ${U.fmtUTC(p.startedAt).slice(0, 10)}`, now = new Map(here.paper.map((p) => [pid(p), p])), state = (p) => same(Object.assign({}, p, { rev: 0 }), Object.assign({}, now.get(pid(p)), { rev: 0 }));
    after.paper = add ? here.paper.concat(without(copy.paper, here.paper, pid)) : copy.paper;
    row('Paper copies', (m) => m.paper.length, note(without(after.paper, here.paper, pid).map(since), 'added'), note(add ? [] : after.paper.filter((p) => now.has(pid(p)) && !state(p)).map(since), 'back to its state in the copy', true), note(without(here.paper, after.paper, pid).map(since), 'removed', true));

    const listOf = (m, w) => ((m.lots.find((x) => x.address === w) || {}).list || []).map(lot), wallets = Array.from(new Set(here.lots.concat(copy.lots).map((x) => x.address))), byDay = (x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : 0);
    after.lots = wallets.map((w) => ({ address: w, list: add ? listOf(here, w).concat(lacks(listOf(here, w), listOf(copy, w))).sort(byDay) : listOf(copy, w) })).filter((x) => x.list.length);
    const lots = (from, to) => wallets.flatMap((w) => lacks(listOf(from, w), listOf(to, w)).map((x) => `${U.fmtNum(x.units, 0)} USDe of ${x.date}`));
    row('USDe opening lots', (m) => U.sum(m.lots, (x) => x.list.length), note(lots(here, after), 'added'), note(lots(after, here), 'removed', true));
    return { after, rows };
  };

  /** Puts what plan() worked out into the browser: all of it, or nothing (false: no room, or the site's storage is blocked) */
  B.write = (after) => {
    const here = B.here(), want = new Map([[U.favorites.KEY, after.favorites], [U.bettors.KEY, after.bettors.length ? after.bettors : null]]);
    for (const p of here.paper) want.set(PAPER + p.sid, null);
    for (const x of here.lots) want.set(LOTS + x.address, null);
    for (const p of after.paper) { const cur = here.paper.find((x) => x.sid === p.sid); want.set(PAPER + p.sid, cur && same(cur, p) ? cur : Object.assign({}, p, { rev: Math.max(U.num(p.rev), cur ? U.num(cur.rev) : 0) + 1 })); }   // (a tab that has it open takes the higher one)
    for (const x of after.lots) want.set(LOTS + x.address, x.list);
    const get = (k) => { try { return localStorage.getItem(k); } catch (_) { return null; } }, put = (k, v) => { try { if (v == null) localStorage.removeItem(k); else if (get(k) !== v) localStorage.setItem(k, v); return true; } catch (_) { return false; } };
    const was = new Map([...want.keys()].map((k) => [k, get(k)])), all = (m) => [...m].sort((x, y) => (x[1] != null) - (y[1] != null)).every(([k, v]) => put(k, v));   // (what goes makes room first)
    const alerts = (m) => same([m.leaders, m.alerts], [AL.state().leaders, B.here().alerts]) || AL.take(Object.assign({ leaders: m.leaders }, m.alerts));
    const ok = all(new Map([...want].map(([k, v]) => [k, v == null ? null : JSON.stringify(v)]))) && alerts(after);
    if (!ok) { all(new Map([...want.keys()].map((k) => [k, null]))); all(was); alerts(here); }
    U.emit('favorites');
    return ok;
  };

  // ---- the card on the Favorites page, and the dialog that shows what a copy would change ----
  const save = () => {
    const m = B.here(), name = `meridiandatahub-copy-${iso().slice(0, 10)}.json`, url = URL.createObjectURL(new Blob([B.text(m)], { type: 'application/json' }));
    const a = h('a', { href: url, download: name }); document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 3000);
    U.toast(`Downloaded ${name}: ${B.words(m).join(', ')}`, 5000);
  };
  const ask = (copy) => {
    const box = h('div'); let mode = 'add', m = null;
    const LINE = { add: 'What is here stays as it is; what only the copy has is added.', replace: 'Afterwards this browser keeps what the copy holds, no more: what is only here is removed.' };
    const seg = UI.seg([{ v: 'add', label: 'Add what is missing' }, { v: 'replace', label: 'Replace what is here' }], mode, (v) => { mode = v; draw(); });
    const failed = h('div'), go = h('button.btn.primary', { type: 'button', onclick: () => {
      if (B.write(B.plan(B.here(), copy, mode).after)) { m.close(); U.toast('Restored from the copy. In this browser now: ' + (B.words(B.here()).join(', ') || 'nothing'), 5000); U.keepStorage(); }
      else U.replace(failed, UI.error('This browser has no room for it, or it blocks the site\'s storage: nothing was changed.'));
    } }, 'Restore');
    const draw = () => {
      const { rows } = B.plan(B.here(), copy, mode), n = (k, label) => ({ key: k, label, num: true }), any = rows.some((r) => r.notes.length);
      go.disabled = !any; go.title = any ? '' : 'Nothing would change'; U.replace(failed);
      U.replace(box, h('p.small.dim', { style: { margin: '8px 0 12px' } }, LINE[mode]), UI.table({ rows, cols: [{ key: 'part', label: 'What' }, n('copy', 'In the copy'), n('here', 'Here now'), n('after', 'Afterwards'),
        { key: 'notes', label: 'What changes', cls: 'ph-line', render: (r) => (r.notes.length ? h('div', { style: { whiteSpace: 'normal' } }, r.notes.map((x) => h('div', { class: x.lost ? 'caution' : '' }, x.text.replace(/…/g, '\u2060…\u2060')))) : h('span.dim', 'nothing')) }] }));   // (an address in one piece)
    };
    draw();
    m = UI.modal({ title: 'Restore from a copy', wide: true, body: h('div', h('p.small', { style: { margin: '0 0 12px' } }, copy.saved ? 'Saved on ' + U.fmtDateTime(copy.saved) + '. ' : '', 'Nothing changes until you press Restore.'), seg, box,
      copy.left.length ? h('div.small.caution', { style: { margin: '12px 0' } }, `${copy.left.length} ${copy.left.length === 1 ? 'entry' : 'entries'} of the copy cannot be used and ${copy.left.length === 1 ? 'is' : 'are'} left out:`, h('ul', { style: { margin: '4px 0 0', paddingLeft: '18px' } }, copy.left.slice(0, 5).map((x) => h('li', x)), copy.left.length > 5 ? h('li', `and ${copy.left.length - 5} more`) : null)) : null,
      h('p.xs.dim', { style: { margin: '12px 0' } }, 'An ntfy topic is a secret and is in no copy: the one entered here stays.'), failed,
      h('div.row', { style: { gap: '8px' } }, go, h('button.btn', { type: 'button', onclick: () => m.close() }, 'Cancel'))) });
  };
  /** Draws the card into el, for as long as the page is open (ctx) */
  B.card = (el, ctx) => {
    const now = h('span'), failed = h('div'), saveBtn = h('button.btn.primary', { type: 'button', onclick: save }, U.icon('download'), 'Save a copy');
    const pick = h('input', { type: 'file', accept: '.json,application/json', hidden: true, 'aria-label': 'The copy to restore', onchange: async () => {
      const f = pick.files && pick.files[0]; pick.value = ''; U.replace(failed); if (!f) return;   // (emptied, so the same file can be chosen again)
      try { if (f.size > MAX_BYTES) throw new Error('This file is no copy saved by MeridianDataHub: it is too large.'); const copy = B.read(await f.text()); if (!ctx.signal.aborted) ask(copy); }
      catch (e) { U.replace(failed, h('div', { style: { marginTop: '10px' } }, UI.error(e.message + ' Nothing was changed.'))); }
    } });
    const draw = () => { const w = B.words(B.here()); now.textContent = w.join(' · ') || 'nothing yet'; saveBtn.disabled = !w.length; saveBtn.title = w.length ? '' : 'Nothing to save yet'; };
    draw(); ctx.onCleanup(U.on('favorites', draw)); ctx.onCleanup(U.on('alerts', draw));
    U.replace(el, h('div.card', h('h2', 'Kept in this browser only'),
      h('p.muted', { style: { margin: '6px 0 10px', maxWidth: '900px' } }, 'Your favorites, the leaders you follow with your alert settings, your paper copies and the USDe opening lots you typed in are in this browser and nowhere else. It may delete them (Safari does after seven days without a visit), and your other devices do not have them. Save them as a file, and restore it here or there.'),
      h('div.small', { style: { marginBottom: '12px' } }, h('span.dim', 'In this browser now: '), now),
      h('div.row.wrap', { style: { gap: '8px' } }, saveBtn, h('button.btn', { type: 'button', onclick: () => pick.click() }, U.icon('upload'), 'Restore from a copy'), pick), failed,
      h('p.xs.dim', { style: { margin: '10px 0 0' } }, 'The file is written on your device and sent nowhere. Your ntfy topic is a secret and is not in it.')));
  };
})();
