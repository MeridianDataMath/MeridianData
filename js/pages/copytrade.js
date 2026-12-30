/* MeridianDataHub — Copy trading: leaders ranked by copyability, results first (PnL and ROI, as the large exchanges rank
   their lead traders), then risk and how much of it a follower would keep, with the full breakdown behind every score.
   Nothing here places orders; that is the copy agent (#/copytrade/agent), whose page only the site run locally carries:
   it asks for a wallet signature and its files are a program to run, which Google's Safe Browsing took for a phishing
   kit on 2026-11-25, so the public site leaves both out (index.html's lazy-copyagent template, .github/workflows/pages.yml). */
(function () {
  const MD = window.MD; const U = MD.util; const AN = MD.analytics; const UI = MD.ui; const AL = MD.alerts; const h = U.h;
  // the site run locally (Start-MeridianData.ps1, on this machine): the only one that carries the copy agent's page
  const LOCAL = typeof location !== 'undefined' && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);

  const VERDICT_CLS = { 'Copyable': 'green', 'Copy with care': 'amber', 'Hard to copy': 'red', 'Losing so far': 'red' };
  const PILLARS = [['results', 'Results', 'how much it made, and how efficiently'], ['risk', 'Risk', 'how deep it fell, how often it was liquidated, how steady its weeks are'], ['friction', 'Copy friction', 'how much of it survives being copied a minute later at this size']];
  // the PnL and ROI columns' window, as the exchanges offer it (the score itself reads all-time figures)
  const WINDOWS = [{ v: '7d', label: '7D' }, { v: '30d', label: '30D' }, { v: 'all', label: 'All' }];
  const WIN_TXT = { '7d': 'last 7 days', '30d': 'last 30 days', all: 'all-time' };
  const usd0 = (v) => U.fmtUsd(v || 0, { compact: true, dp: 0 });
  const simUrl = (address, sid) => `#/copytrade/sim?address=${address}&sub=${sid}&delay=60`;   // (the minute's delay "Copier keeps" counts with)
  const bps = (v, opts) => (v == null ? h('span.dim', '—') : h('span', { class: 'num ' + (opts && opts.cost ? (v > 0 ? 'neg' : '') : U.pnlClass(v)) }, (opts && opts.sign && v > 0 ? '+' : '') + U.fmtNum(v, 1) + ' bps'));

  /** Follow / unfollow for alerts. */
  // the button shows what a click did (in the leader dialog and the simulator nothing else redraws it, so a second click
  // quietly unfollowed), says so in a toast, and its state is announced (aria-pressed)
  MD.bellBtn = (l, cls) => {
    const bb = h('button.star-btn.bell', { class: cls || '', dataset: { focusKey: 'bell:' + l.sid } });
    const paint = () => { const on = AL.isFollowed(l.sid); bb.classList.toggle('on', on); bb.title = on ? 'Alerts on · click to stop following' : 'Alert me when this account trades'; bb.setAttribute('aria-label', on ? 'Stop alerts for ' + U.shortAddr(l.address, 4) : 'Alert me when ' + U.shortAddr(l.address, 4) + ' trades'); bb.setAttribute('aria-pressed', String(on)); U.replace(bb, U.icon(on ? 'bellFill' : 'bell')); };
    bb.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); const was = AL.isFollowed(l.sid); AL.toggle(l); const on = AL.isFollowed(l.sid); paint(); if (on !== was) U.toast(on ? 'Alerts on for ' + U.shortAddr(l.address, 4) + (AL.room() === 'none' ? ' until this tab closes: this browser does not store it' : '') : 'Alerts off for ' + U.shortAddr(l.address, 4)); });
    paint();
    return bb;
  };

  /** The alerts card: who is followed, what to be told about, how, and what happened. */
  function alertsCard(ctx) {
    const card = h('div.card#leader-alerts');
    // (from the keyboard, the focus goes on to the next leader's button, else the one before: the one pressed is gone)
    const unfollow = (sid, btn) => {
      const xs = () => Array.from(card.querySelectorAll('button.x')); const i = xs().indexOf(btn); const had = document.activeElement === btn;
      AL.unfollow(sid);
      if (had) { const left = xs(); const to = left[i] || left[i - 1]; if (to) to.focus({ preventScroll: true }); }
    };
    const render = () => {
      const ae = document.activeElement; if (ae && card.contains(ae) && /^(INPUT|SELECT)$/.test(ae.tagName) && ae.type !== 'checkbox') return;   // an alert arriving must not clobber a field being typed in
      // Android's browsers have the Notification API but cannot show one from a page (only a service worker, which the site
      // has not): said rather than "allowed" over notifications that never appear (AL.pageNotifications)
      const s = AL.state(); const has = AL.pageNotifications(); const perm = has ? Notification.permission : 'unsupported';
      const leaders = h('div.row.wrap', { style: { gap: '6px' } }, s.leaders.length ? s.leaders.map((l) => h('span.chip', { style: { gap: '6px', display: 'inline-flex', alignItems: 'center' } }, h('a', { href: U.accountUrl(l.address, l.sid) }, U.shortAddr(l.address, 4)), h('button.x', { title: 'Stop following', 'aria-label': 'Stop following ' + U.shortAddr(l.address, 4), onclick: (e) => unfollow(l.sid, e.currentTarget), style: { background: 'none', border: 0, padding: 0, cursor: 'pointer', color: 'inherit', display: 'inline-flex' } }, U.icon('x')))) : h('span.dim.small', 'No leader followed yet: press the bell on a row, in a leader\'s breakdown, or on the simulator.'));
      const ev = (k, label) => UI.checkbox(label, !!s.events[k], (v) => { AL.state().events[k] = v; AL.save(); });   // (AL.state() in every handler, not s: another tab may have written since this was drawn)
      const events = h('div.row.wrap', { style: { gap: '4px 14px' } }, ev('open', 'opens'), ev('add', 'adds'), ev('reduce', 'reduces'), ev('close', 'closes'), ev('reverse', 'reverses'), ev('liq', 'is liquidated'));
      const minIn = h('input.input.sm', { type: 'number', min: 0, step: 100, value: s.minNotional || '', placeholder: '0', style: { width: '100px' }, onchange: (e) => { AL.state().minNotional = Math.max(0, U.num(e.target.value)); AL.save(); } });
      const browserCb = UI.checkbox('Browser notification', !!s.browser && perm !== 'unsupported', (v) => { AL.state().browser = v; AL.save(); });
      if (perm === 'unsupported') browserCb.querySelector('input').disabled = true;
      const browserRow = h('div.row.wrap', { style: { gap: '8px' } }, browserCb,
        perm === 'granted' ? h('span.chip.green', 'allowed') : perm === 'denied' ? h('span.chip.red', { title: 'Blocked for this site in the browser settings' }, 'blocked') : perm === 'unsupported' ? h('span.chip', { title: 'This browser shows notifications only to an installed app or a service worker: the ntfy push below reaches the phone instead' }, 'not available here · use ntfy') : h('button.btn.sm', { onclick: async () => { const r = await AL.askPermission(); U.toast(r === 'granted' ? 'Notifications allowed' : 'Notifications not allowed'); render(); } }, 'Allow notifications'));
      // the topic is the only secret (anyone who knows it reads the alerts and can post to it): offer one nobody can guess
      const topicWarn = h('span.small.neg');
      const showTopicWarn = () => { const w = AL.topicWarning(AL.state().ntfy.topic); U.replace(topicWarn, w ? w + ': anyone who guesses it reads your alerts. Generate one instead.' : ''); };
      const topicIn = h('input.input.sm', { 'aria-label': 'ntfy topic', placeholder: 'ntfy topic (leave empty for none)', value: s.ntfy.topic || '', style: { width: '240px' }, spellcheck: false, oninput: (e) => { testBtn.disabled = !e.target.value.trim(); }, onchange: (e) => { AL.state().ntfy.topic = e.target.value.trim(); AL.save(); showTopicWarn(); } });
      const genBtn = h('button.btn.sm', { title: 'Fill in a long random topic nobody can guess; subscribe to the same name in the ntfy app', onclick: () => { topicIn.value = AL.newTopic(); topicIn.dispatchEvent(new Event('change')); } }, 'Generate');
      showTopicWarn();   // an existing weak topic is pointed out too
      const serverIn = h('input.input.sm', { 'aria-label': 'ntfy server', placeholder: 'https://ntfy.sh', value: s.ntfy.server || 'https://ntfy.sh', title: 'https://ntfy.sh, or a ntfy on this machine (http://localhost:…): the site may reach no other server', style: { width: '170px' }, spellcheck: false, onchange: (e) => { const v = e.target.value.trim() || 'https://ntfy.sh'; if (!AL.pageServerOk(v)) { U.toast(AL.PAGE_SERVER_MSG.replace(/^t/, 'T')); e.target.value = AL.state().ntfy.server || 'https://ntfy.sh'; return; } AL.state().ntfy.server = v; AL.save(); } });
      const ntfyErr = s.ntfy.lastError ? h('span.small.neg', { title: U.fmtDateTime(s.ntfy.lastError.t) }, 'last push failed: ' + s.ntfy.lastError.msg) : null;
      const testBtn = h('button.btn.sm', { disabled: !s.ntfy.topic, title: s.ntfy.topic ? null : 'Enter or generate a topic first', onclick: async () => { Object.assign(AL.state().ntfy, { topic: topicIn.value.trim(), server: serverIn.value.trim() || 'https://ntfy.sh' }); AL.save(); try { await AL.test(); U.toast('Test push sent'); } catch (e) { U.toast('Push failed: ' + e.message); } } }, 'Send a test');
      const waiting = AL.waiting ? AL.waiting() : 0;   // followed leaders whose subscription has not come up yet (retried)
      const status = h('span.dim.small', s.leaders.length ? (AL.isOwner() ? 'this tab is listening since ' + U.fmtTime(AL.since || U.now()) + ' ' + U.tzName() : 'another tab of this browser is listening') + ' · ' + s.leaders.length + ' followed' : 'not listening',
        waiting ? h('span', { style: { color: 'var(--amber)' } }, ` · ${waiting === s.leaders.length ? 'not connected yet' : waiting + ' not connected yet'}: retrying`) : null,
        s.leaders.length && AL.room() ? h('span', { style: { color: 'var(--amber)' } }, AL.room() === 'none' ? ' · not stored (this browser\'s storage for the site is full or blocked): followed until this tab closes' : ' · this browser\'s storage for the site is full: the log is cut short, and what happens while no tab is open is not told') : null);
      const hist = s.history.slice(0, 30);
      const feed = UI.table({ cols: [
        { key: 't', label: 'When', render: (a) => h('span.dim', U.fmtAgo(a.t)) },
        { key: 'w', label: 'Leader', render: (a) => h('a.addr', { href: U.accountUrl(a.address, a.sid) }, U.shortAddr(a.address, 4)) },
        { key: 'k', label: 'Event', render: (a) => { const c = UI.chip(a.kind === 'liq' ? 'liquidated' : a.kind, a.kind === 'liq' ? 'red' : a.kind === 'open' || a.kind === 'add' ? 'green' : a.kind === 'reverse' ? 'amber' : ''); return a.gap ? h('span', { title: 'Nothing was listening when it happened (offline, asleep, or no tab of the site open): found in the leader\'s positions afterwards. The time is the last trade in this market, or the end of the position that was closed or liquidated; the size is taken at that position\'s average price.' }, c, h('span.dim.xs', ' after a gap')) : c; } },
        { key: 'm', label: 'Market', render: (a) => (a.ticker ? UI.marketCell(a.ticker) : h('span.dim', '—')) },
        { key: 's', label: 'Side', render: (a) => (a.side ? U.sideEl(a.side === 'LONG', true) : h('span.dim', '—')) },
        { key: 'n', label: 'Size', num: true, render: (a) => (a.notional ? U.fmtUsd(a.notional, { compact: true, dp: 0 }) : h('span.dim', '—')) },
        { key: 'p', label: 'Price', num: true, render: (a) => (a.px ? U.fmtPrice(a.px, a.tick) : h('span.dim', '—')) },
        { key: 'go', label: '', render: (a) => h('a.btn.sm.ghost', { href: simUrl(a.address, a.sid) }, 'Simulate') },
      ], rows: hist, empty: s.leaders.length ? 'Nothing logged yet: no trade by a followed leader has matched the events and minimum size above since listening started or the log was last cleared' : 'Follow a leader to start' });
      U.replace(card,
        h('div.row.wrap', { style: { marginBottom: '8px', gap: '8px' } }, h('h2', 'Leader alerts'), s.leaders.length && AL.isOwner() ? UI.chip('live', 'blue') : null, status, h('span.grow'), hist.length ? h('button.btn.sm.ghost', { onclick: () => AL.clearHistory() }, 'Clear') : null),
        h('div.grid.cols-2',
          h('div.stack', { style: { gap: '10px' } },
            h('div', h('div.field-lbl', 'Following'), leaders),
            h('div', h('div.field-lbl', 'Tell me when a leader'), events),
            h('div.row.wrap', { style: { gap: '8px' } }, h('span.dim.small', 'Only orders of at least'), minIn, h('span.dim.small', 'USD notional (0 = everything; fills of one order are grouped)')),
            h('div.dim.xs', 'The leaders and these settings are in this browser only: ', UI.copyLink(), '.')),
          h('div.stack', { style: { gap: '10px' } },
            h('div', h('div.field-lbl', 'Deliver as'), h('div.stack', { style: { gap: '6px' } }, h('div.dim.small', 'A toast on this site, always. And:'), browserRow,
              h('div.row.wrap', { style: { gap: '8px' } }, h('span.dim.small', 'Phone push via ntfy'), topicIn, genBtn, serverIn, testBtn, ntfyErr, topicWarn),
              h('div.dim.xs', 'Install the ntfy app, subscribe to a topic name nobody would guess, and put it here; the tab posts each alert to it (the topic is the only secret, so treat it like one). Alerts flow while a tab of this site is open in this browser; one tab listens, the others just show the log. What changed while no tab was listening is told by the next one, within a day; a position opened and closed again in between is not. A tab left in the background may deliver up to a minute late, as browsers slow its timers.'))))),
        h('div.card.tight', { style: { marginTop: '12px' } }, h('div.card-head', h('h3', 'Recent'), h('span.dim.small', 'newest first' + (AL.room() === 'none' ? '' : ' · kept in this browser'))), feed));
    };
    render();
    ctx.onCleanup(U.on('alerts', render));
    return card;
  }

  /** An account's closed positions, "+" where its list was cut and the exchange gave no count */
  const closedOf = (r) => U.fmtNum(r.closedCount || 0, 0) + (r.posTrunc && r.basis !== 'net' ? '+' : '');
  /** What the label Copyable takes, for every place that says it */
  const TAKES = () => `a score of ${AN.COPY.copyableAt} or more, at least ${U.fmtUsd(AN.COPY.minPnl, { dp: 0 })} made all-time, ${AN.COPY.fullClosed} closed positions, something open or a trade in the last ${AN.COPY.quietDays} days, and, where it can be measured, something left for a copier after its own costs`;
  /** The figures in % of a position, from bps */
  const pc = (v) => U.fmtPct(v / 100, { dp: 2, sign: true }), pcAbs = (v) => pc(Math.abs(v)).replace('+', '');
  /** How sure a leader's average result per position is, a line per idea: its range (two standard errors) and its worst position.
   *  Nothing from a snapshot built before they were kept. */
  const sureLines = (c) => [
    c.seBps == null ? null : `The plain average is ${pc(c.netMeanBps)}, give or take ${pcAbs(2 * c.seBps)} (t = ${U.fmtNum(c.tStat, 1)})` + (Math.abs(c.tStat) < AN.COPY.sureT ? ': chance alone can give that.' : '.'),
    c.worst ? `Worst position: ${pc(c.worst.bps)}, ${c.worst.t}, ${U.fmtDate(c.worst.at)}.` : null,
  ].filter(Boolean);
  /** The score as a pill: number + verdict; "—" with the reason when there is none. Beside it, in two or three words each, what
   *  a label that recommends rests on: few closed positions, a result chance alone can give, an account gone quiet. */
  function scorePill(sc, c) {
    const K = AN.COPY;
    if (!sc) return h('span.dim.small', { title: `Fewer than ${K.minClosed} closed positions: nothing to score yet` }, c ? `${c.closed} closed · too few` : 'no profile');
    const good = /^Cop/.test(sc.verdict), quiet = Math.floor(AN.quietDays(c));
    const notes = [
      c.closed < K.fullClosed ? [c.closed + ' closed', `Scored on ${c.closed} closed positions only: a small sample, where one lucky or unlucky trade moves the score a lot`] : null,
      good && AN.couldBeLuck(c) ? ['could be luck', ['Its average result per position is not clearly above zero: that takes a t of ' + K.sureT + ' or more.', ...sureLines(c)].join('\n')] : null,
      good && quiet >= K.quietDays ? [`quiet ${quiet} days`, `Nothing open and no trade for ${quiet} days: it may have stopped, and a copier would wait for trades that never come.\nOf 12 leaders as quiet as this on 11 Nov 2026, 2 had traded again by 28 Dec.`] : null,
    ].filter(Boolean).map(([text, title]) => h('span.xs.caution', { title }, text));
    return h('div.row', { style: { gap: '4px 8px', flexWrap: 'wrap' }, title: sc.caps.length ? 'Capped: ' + sc.caps.map((x) => x.why).join(' · ') : `results ${sc.results} · risk ${sc.risk} · friction ${sc.friction}` }, h('span.row.row-tight', { style: { gap: '4px 8px' } }, h('span.score', { class: VERDICT_CLS[sc.verdict] || '' }, String(sc.total)), h('span.chip', { class: VERDICT_CLS[sc.verdict] || '' }, sc.verdict)), notes);
  }
  MD.scorePill = scorePill;   // (the simulator's head says the same of a leader, js/pages/copysim.js)

  /** The "Copier keeps" cell: the share of the leader's result per position left after a copier's costs (AN.copyKeep),
   *  the figures in % of a position in its tooltip */
  function keepCell(c, r) {
    const K = AN.copyKeep(c);
    if (!c) return h('span.dim', { title: 'No copy profile for this account in the snapshot' }, '—');
    if (!K) return h('span.dim', { title: 'Not measured yet: too few fills with one-minute candles after them, or no order-book data' }, 'not measured');
    // under the share, what it is a share of: the leader's average result per closed position (user 10-23: "none" beside
    // +$6,422 read as a fault; that account's five closed trades averaged +0.02%, its dollars came from one big, long-held
    // position and an open one)
    const n = c.nTrim != null ? c.nTrim : c.closed;
    const cell = (cls, text, title, sub) => h('div', { title, style: { lineHeight: '1.25' } }, h('span', { class: cls }, text), h('div.xs.dim', { style: { whiteSpace: 'normal' } }, sub || (K.kept == null ? '' : 'of\u00a0') + pc(K.lead) + ' a\u00a0trade'));
    // its closed trades lose on average (or make nothing): no edge to keep (user 10-23: a word, not "—")
    // (a line per idea; the lower of the plain average and the one without the extremes: AN.copyKeep)
    const sure = sureLines(c).concat(c.netMeanBps != null && c.netTrimBps < c.netMeanBps ? [`Without the most extreme 5% on each side it is ${pc(c.netTrimBps)}: the lower one counts.`] : [], n < 10 ? [`Only ${n} positions, so one can move it.`] : []);
    if (K.kept == null) return cell('dim', 'no edge', [`The leader's closed positions ${K.lead < 0 ? 'lose ' + pcAbs(K.lead) + ' each on average' : 'make nothing on average'} after fees and funding (${n} of them): nothing for a copier to keep.`, ...sure].join('\n'));
    const title = [`Per closed position, on average over ${n}: the leader makes ${pc(K.lead)} after its fees and funding.`,
      `A copier's costs take ${pcAbs(K.cost)} (extra fees ${U.fmtNum(K.fees, 1)} bps, slippage ${U.fmtNum(K.slip, 1)} bps, a minute's delay ${U.fmtNum(K.drift, 1)} bps, in and out), leaving ${pc(K.copier)}.`,
      ...sure, 'Each position counts once whatever its size, as for a copier copying every position at the same size; open positions are not in it.'].join('\n');
    // nothing left to keep: why, rather than "none" (user 10-23). Its profit is in its open positions; the minute's delay
    // costs more than it makes a trade; or its closed trades make less than a copier's costs
    if (K.kept <= 0) {
      const pnl = r && r.stats && r.stats.all ? U.num(r.stats.all.pnl) : 0, up = r ? U.num(r.upnl) : 0;
      if (pnl > 0 && up >= pnl / 2) return cell('caution', 'unrealized profit', `${usd0(up)} of its ${usd0(pnl)} all-time PnL is the unrealized result of its open positions, which this leaves out until they close. ${title}`, usd0(up) + ' in open positions');
      if (K.drift >= K.lead) return cell('caution', 'too fast to copy', `The price moves ${pc(K.drift / 2).replace('+', '')} against a copier in the minute after its fills, in and out: more than it makes a trade. ${title}`);
      return cell('caution', 'edge too thin', `Its closed trades make less than a copier's costs, so nothing would be left. ${title}`);
    }
    // green says "this can be counted on": never over a result chance alone can give (25 of the 38 green shares of 28 Dec 2026)
    return cell('num ' + (K.kept < 40 ? 'neg' : K.kept >= 80 && c.tStat >= AN.COPY.sureT ? 'pos' : ''), U.fmtPct(K.kept, { dp: 0 }), title);
  }

  const count = (n, one) => `${U.fmtNum(n, 0)} ${one}${n === 1 ? '' : 's'}`;
  /** Whether the label works, as far as it can be told: a sentence over the list on the leaders this page would have called
   *  Copyable 30 days ago and what a copier made with them since (the snapshot's track, AN.track; always the same 30 days,
   *  however they turned out), one on the labels it really gave once they are two weeks old, and the other days behind a line.
   *  Null for a snapshot without it. */
  function trackNote(data) {
    const T = data.track, days = (T && T.days) || [], x = days.find((y) => y.d === 30); if (!x) return null;
    const size = U.fmtUsd(T.size, { dp: 0 }), usd = (v) => U.pnlEl(v, { dp: 0 }), was = `leader${x.called === 1 ? '' : 's'} this page would have called Copyable 30 days ago`;
    const said = !x.called ? 'This page would have called no one Copyable 30 days ago.' : !x.traded ? `Of ${x.called} ${was}, none has opened a position since.`
      : [`Of ${x.called} ${was}, ${x.traded} traded on and ${x.up || 'none'} made money for a copier: `, usd(x.usd), ` over ${count(x.n, 'position')} of ${size}${x.open ? ` (${U.fmtNum(x.open, 0)} still open)` : ''}, after costs.`];
    const R = AN.labelRecord(AN.traders(data.rows), U.num(data.builtAt) - 14 * U.DAY);
    const real = !R ? null : [`Of ${count(R.called, 'leader')} it really called Copyable two weeks ago or longer, `, !R.traded ? 'none has closed a position since.' : [`${R.traded} ${R.traded === 1 ? 'has' : 'have'} closed a position since and ${R.up || 'none'} gained: median `, usd(R.median), ' at their own sizes.']];
    const it = (t, d) => h('div.it', h('div.t', t), h('div.d', d));
    return h('div.ct-track', h('p', said), real ? h('p', real) : null, UI.fold('How the label would have done', '14, 30 and 45 days back', () => h('div', UI.table({ phone: { title: 'd' }, rows: days, cols: [
      { key: 'd', label: 'Days ago', render: (y) => `${y.d} days ago` },
      { key: 'c', label: 'Called Copyable', num: true, render: (y) => String(y.called) },
      { key: 't', label: 'Traded on', num: true, title: 'Opened at least one position since', render: (y) => String(y.traded) },
      { key: 'u', label: 'In profit', num: true, title: 'Made money for a copier since', render: (y) => String(y.up) },
      { key: 'n', label: 'Positions since', num: true, render: (y) => U.fmtNum(y.n, 0) + (y.open ? ` (${U.fmtNum(y.open, 0)} open)` : '') },
      { key: 'r', label: 'A copier\'s result', num: true, title: `Every position since, ${size} each, after a copier's costs`, render: (y) => (y.n ? usd(y.usd) : h('span.dim', '—')) }] }),
    h('div.note-grid', it('The label of that day', 'Today\'s formula on what was known by then: the positions closed, the balances and the PnL up to that day, 00:00 UTC. Only what copying costs is today\'s.'),
      it('A copier\'s result', `Every position these leaders opened since, ${size} each, entered and left a minute later at taker fees. A position still open counts at the market price.`),
      it('What it does not say', 'A few accounts over a few weeks prove nothing about the next ones. The formula was last changed with these weeks in view, and the order of the list has not been shown to predict results.'),
      R ? it('The labels really given', `The first on ${U.fmtDate(R.from)}. A leader stays in that count for good, also without the label.`) : null)), { card: false }));
  }

  /** The full story behind one leader's score. */
  function openLeader(r, sc) {
    const c = r.copy; const s = (r.stats && r.stats.all) || {};
    const barRow = (label, v, note) => h('div.score-part', h('div.row', { style: { gap: '8px' } }, h('span', label), h('span.grow'), h('span.dim.small', v == null ? 'not measured' : U.fmtPct(v * 100, { dp: 0 }))), h('div.bar', h('i', { class: v == null ? '' : v < 0.34 ? 'bad' : v < 0.67 ? 'warn' : '', style: { width: (v == null ? 0 : v * 100) + '%' } })), h('div.dim.xs', note));
    const pillars = h('div.grid.cols-3', PILLARS.map(([key, label, sub]) => h('div.card.tight', { style: { padding: '12px 14px' } },
      h('div.row', h('h3', label), h('span.grow'), h('span.score.sm', { class: sc[key] >= 67 ? 'green' : sc[key] >= 34 ? 'amber' : 'red' }, String(sc[key]))),
      h('div.dim.xs', { style: { marginBottom: '8px' } }, sub),
      h('div.stack', { style: { gap: '8px' } }, sc.parts.filter((p) => p.pillar === key).map((p) => barRow(p.label, p.v, p.note))))));
    // what is left for a copier, per position, in bps of entry notional (a profile from an older snapshot may lack the parts)
    // (each row's mean is taken on its own, so the first row's parts are stated as averages, not as a sum to its value)
    const nMean = c.nTrim != null ? c.nTrim : c.closed;
    const after = [`their trading fees (${U.fmtNum(c.feesBps, 1)} bps on average)`].concat(c.posFeeBps ? [`mPerp position fees (${U.fmtNum(c.posFeeBps, 1)} bps)`] : [], c.fundPosBps ? [`funding (${U.fmtNum(Math.abs(c.fundPosBps), 1)} bps ${c.fundPosBps > 0 ? 'received' : 'paid'} on average)`] : []);
    // a copier's costs (AN.copyKeep): what it pays beyond the leader, never a gain where prices or fees favoured it
    const K = AN.copyKeep(c), fn1 = (x) => U.fmtNum(x, 1);
    const wf = K ? [
      ['Leader, per position', K.lead, `each position's result after ${after.length > 1 ? after.slice(0, -1).join(', ') + ' and ' + after[after.length - 1] : after[0]}, ` + (nMean >= 10 ? (c.netMeanBps == null ? 'an average' : `the lower of two averages over ${nMean} positions: the plain one (${pc(c.netMeanBps)}) and the one`) + ' with the most extreme 5% on each side (at least one position) cut back' + (c.netMeanBps == null ? '' : ` (${pc(c.netTrimBps)})`) + ', so neither a jackpot nor a blow-up out of sight carries it' : `a plain mean over ${nMean} positions, too few to winsorize, so one position can move it`)],
      ['− Copier fees beyond theirs', -K.fees, `a copier pays ${fn1(c.feeBps)} bps taker fees in and out, ${fn1(2 * c.feeBps)} bps a position; the leader paid ${fn1(c.feesBps)} bps` + (2 * c.feeBps < c.feesBps ? ', more, which is not counted as a gain' : '') + '. Position fees and funding stay in the leader\'s result: a copier holding the same position pays or receives them too'],
      ['− Slippage for a copier', -K.slip, `${fn1(c.slipBps)} bps to fill ${usd0(c.copySize)}, in and out: ` + (c.books > 1 ? `the median of 24 h (${c.books} books) · now ${fn1(c.slipNowBps)} bps` : 'against today\'s books') + (c.slipOwnBps != null && c.slipOwnBps > c.slipBps ? ` · ${fn1(c.slipOwnBps)} bps at their own ${usd0(c.notMed)}` : '')],
      ['− A minute\'s delay', -K.drift, (c.drift1 > 0 ? `the price moved ${fn1(c.drift1)} bps against a copier in the minute after their fills, in and out` : c.drift1 < 0 ? `the price moved ${fn1(-c.drift1)} bps in a copier's favour in the minute after their fills: not counted, as a copier cannot count on it` : 'no move in the minute after their fills') + ` · measured over their latest ${U.fmtNum(c.driftN, 0)} fills (${fn1(c.drift5)} bps after five minutes)`],
      ['= Copier, per position', K.copier, K.kept == null ? 'the leader\'s positions do not make money after fees and funding, so there is nothing to keep' : K.kept <= 0 ? 'nothing survives: a copier\'s costs are more than the leader makes' : `a copier keeps ${U.fmtPct(K.kept, { dp: 0 })} of the leader's result`],
    ] : null;
    const wfTbl = wf ? UI.table({ cols: [
      { key: 'k', label: 'Per position, on entry notional', render: (x) => h('span', { class: /^=/.test(x[0]) ? 'bold' : '' }, x[0]) },
      { key: 'v', label: 'bps', num: true, render: (x) => { const v = x[1] || 0; return h('span', { class: 'num ' + (/^=|Leader/.test(x[0]) ? U.pnlClass(v) : v < 0 ? 'neg' : '') }, (v > 0 ? '+' : '') + U.fmtNum(v, 1)); } },
      { key: 'n', label: '', name: 'What it means', render: (x) => h('div.dim.small.wf-note', { style: { whiteSpace: 'normal', lineHeight: '1.35' } }, x[2]) },   // the explanations wrap rather than scroll the table sideways
    ], rows: wf }) : h('div.empty', 'The frictions are measured from the leader\'s fills against one-minute oracle candles and the order books of the last day; this account has too few fills for that yet.');
    const holdTotal = c.closed || 1;
    const holdBar = h('div.hold-bar', [['scalp', 'under 1h'], ['intra', '1h – 1d'], ['swing', '1 – 7d'], ['long', 'over 7d']].map(([k, label]) => { const n = c.hold[k]; return n ? h('span', { class: k, style: { flex: String(n) }, title: `${n} position${n === 1 ? '' : 's'} held ${label}` }, n / holdTotal > 0.12 ? U.fmtPct((n / holdTotal) * 100, { dp: 0 }) : '') : null; }));
    const kv = (pairs) => h('div.kv', { style: { marginTop: '8px' } }, pairs.filter(Boolean).map(([k, v]) => [h('span.k', k), h('div', v)]));
    const facts = h('div.grid.cols-2',
      h('div.card.tight', { style: { padding: '12px 14px' } }, h('h3', 'How they trade'), kv([
        ['Hold times', h('div', holdBar, h('div.dim.xs', { style: { marginTop: '4px' } }, 'scalps · intraday · swing · long · median ' + (c.holdMed == null ? '—' : U.fmtDuration(c.holdMed))))],
        ['Typical size', h('span', usd0(c.notMed), h('span.dim.small', ` median · ${usd0(c.notP90)} at the 90th percentile` + (c.lev ? ` · ${U.fmtNum(c.lev, 1)}× equity` : '')))],
        ['Markets', h('div', h('div.row.wrap', { style: { gap: '4px' } }, c.markets.map((m) => UI.chip(`${m.t} ${U.fmtPct(m.share, { dp: 0 })}`, ''))), h('div.dim.xs', { style: { marginTop: '4px' } }, 'share of positions, closed and open' + (c.nMarkets > c.markets.length ? ` · top ${c.markets.length} of ${c.nMarkets} markets` : '')))],
        ['Positions', h('span', `${closedOf(r)} closed${r.posTrunc ? ` (the newest ${U.fmtNum(c.closed, 0)} read)` : ''} · ${c.open} open · ${c.closed30} closed in 30d` + (c.liq ? ` · ${c.liq} liquidated` : '') + (c.adl ? ` · ${c.adl} deleveraged` : ''))],
        ['Per position', h('span', bps(K ? K.lead : c.netTrimBps, { sign: true }), h('span.dim.small', ' after fees and funding · '), bps(c.grossMedBps, { sign: true }), h('span.dim.small', ' median gross'))],
        c.seBps == null ? null : ['Likely range', h('span', bps(c.netMeanBps - 2 * c.seBps, { sign: true }), h('span.dim.small', ' to '), bps(c.netMeanBps + 2 * c.seBps, { sign: true }), h('span', { class: AN.couldBeLuck(c) ? 'small caution' : 'dim small' }, ` · t = ${U.fmtNum(c.tStat, 1)}` + (!AN.couldBeLuck(c) ? '' : c.tStat > -AN.COPY.sureT ? `, under ${AN.COPY.sureT}: could be luck` : ', clearly below zero')))],
        c.worst ? ['Worst position', h('span', bps(c.worst.bps, { sign: true }), h('span.dim.small', ` · ${c.worst.t}, ${U.fmtDate(c.worst.at)}`))] : null])),
      h('div.card.tight', { style: { padding: '12px 14px' } }, h('h3', 'Track record'), kv([
        ['All-time PnL', h('span', { title: AN.pnlTitle(r, 'all') }, U.pnlEl(s.pnl, { dp: 0 }), h('span.dim.small', s.roi == null ? '' : ` · ROI ${U.fmtPct(s.roi, { dp: 1, sign: true })}`))],
        ['Win rate', h('span', r.winRate == null ? '—' : U.fmtPct(r.winRate, { dp: 0 }), h('span.dim.small', c.top == null ? '' : ` · largest win ${U.fmtPct(c.top, { dp: 0 })} of all wins`))],
        ['Consistency', h('span', c.weeksActive ? `${c.weeksPos} of ${c.weeksActive} active weeks profitable (weeks start Monday 00:00 UTC)` : '—')],
        ['Drawdown', h('span', { title: AN.rowNote(r) }, U.fmtDd(s.ddPct), h('span.dim.small', s.ddPct == null ? '' : ' · of the trading return, at hourly closes'))],
        // under a week old, perWeek is the plain count, not a weekly rate; of a cut list it is the newest positions' only, over the whole time
        ['Activity', h('span', (c.lastAt ? 'last trade ' + U.fmtAgo(c.lastAt) : '—') + (c.tenureD != null ? (c.tenureD < 1 ? ' · less than a day on the exchange' : ` · ${U.fmtNum(c.tenureD, 0)} day${Math.round(c.tenureD) === 1 ? '' : 's'} on the exchange`) : '') + (c.perWeek != null ? (c.tenureD < 7 ? ` · ${c.closed} closed in its first ${U.fmtDuration(U.now() - c.firstAt)}` : ((n) => ` · ${U.fmtNum(n, n >= 10 ? 0 : 1)} closed / week`)(r.posTrunc && r.basis === 'net' ? r.closedCount / (c.tenureD / 7) : c.perWeek)) : ''))]])));
    // what this page would have said of it on earlier days, and what a copier has made since (AN.pastLabels)
    const said = (c.past || []).map((x) => [`${x.d} days ago`, h('span', `${x.v} · ${x.score}`, x.n ? [h('span.dim.small', ` · since then ${count(x.n, 'position')}${x.open ? ` (${U.fmtNum(x.open, 0)} open)` : ''}: `), U.pnlEl(x.usd, { dp: 0 })] : h('span.dim.small', ' · no position opened since'))])
      .concat(r.since ? [['Really called', h('span', `Copyable since ${U.fmtDate(r.since.at)}`, h('span.dim.small', ' · its own PnL since: '), U.pnlEl(s.pnl - r.since.pnl, { dp: 0 }))]] : []);
    UI.modal({ wide: true,
      title: h('div.row.wrap', { style: { gap: '8px 10px' } }, UI.starBtn({ address: r.account, subaccountId: r.sid, name: r.name }), h('span', U.shortAddr(r.account, 6)), U.copyBtn(r.account), scorePill(sc, c), MD.router.pages.leaderboard ? MD.router.pages.leaderboard.carriedChip(r) : null, MD.bellBtn({ sid: r.sid, address: r.account, name: r.name }), h('span.grow'), h('a.btn.sm.primary', { href: simUrl(r.account, r.sid) }, 'Simulate'), h('a.btn.sm', { href: U.accountUrl(r.account, r.sid) }, 'Account page'), h('a.btn.sm.ghost', { href: '#/tax?address=' + r.account + '&sub=' + r.sid }, 'Tax')),
      body: h('div.stack',
        h('div.dim.small', `Copyability ${sc.total}. Before caps: 55% results (${sc.results}) + 25% risk (${sc.risk}) + 20% copy friction (${sc.friction}) = ${sc.raw}` + (sc.raw !== sc.total ? `, capped at ${sc.total} (reasons below)` : '') + `. Copyable takes ${TAKES()}. Parts that cannot be measured are left out of their pillar, not counted as zero.`),
        sc.caps.length ? h('div.small', { style: { color: 'var(--amber)' } }, 'Capped: ', sc.caps.map((x, i) => [i ? ' · ' : null, `${x.at} — ${x.why}`])) : null,
        pillars,
        UI.card('What is left for a copier', wfTbl, h('span.dim.small', `the same moves one minute later, at taker fees, with a ${usd0(c.copySize || AN.COPY_SIZE)} position; every closed position counts once`)),
        said.length ? UI.card('What this page would have said', h('div', { style: { padding: '4px 16px 14px' } }, kv(said)), h('span.dim.small', `and what a copier with ${U.fmtUsd(AN.COPY_SIZE, { dp: 0 })} a position made since, after its costs`)) : null,
        facts,
        h('div.footer-note', { style: { textAlign: 'left', paddingBottom: 0 } }, 'From the public Meridian API: this account\'s positions and fills, one-minute oracle candles after its most recent fills (up to 400), and the order books the snapshot builds of the last 24 hours read. Past results are not a promise of future returns. Copyability puts what an account made first, then the risk it took and how much of its result a copier could have kept; it does not say whether there will be a result.')) });
  }

  MD.router.pages.copytrade = {
    async mount(root, route, ctx) {
      // the simulator is its own script group (MD.need), loaded the first time it opens; the copy agent's page is another,
      // on the site run locally only (on the public site its address is a page that does not exist)
      const agent = route.path === '/copytrade/agent';
      if (agent && !LOCAL) return MD.router.pages.notfound.mount(root, route, ctx);
      if (route.path === '/copytrade/sim' || agent) {
        if (!MD.copysimPage || (agent && !MD.copyagentPage)) {
          U.replace(root, h('div.page', UI.loading('Loading…')));
          try { await MD.need('copytools'); if (agent) await MD.need('copyagent'); } catch (e) { U.replace(root, h('div.page', UI.error(e, () => MD.router.reload()))); return; }
          if (ctx.signal.aborted) return;
        }
        return agent ? MD.copyagentPage.mount(root, route, ctx) : MD.copysimPage.mount(root, route, ctx);
      }
      MD.setTopbar(h('span.title', 'Copy trading'));
      const LB = MD.router.pages.leaderboard;
      const tableWrap = h('div.tall-list');
      const summary = h('span.dim.small', h('span.soon', '120 of 540 traders · 120 scored · 10 copyable · snapshot 20m ago'));   // (its place, until it is there)
      // 25 leaders a page, as the Leaderboard: every row at once was some 9,000 elements, about 40,000 px of a phone before
      // the alerts card; the page is kept in the link, so Back returns to it
      const PAGE = 25;
      const SORTS = ['score', 'edge', 'pnl', 'roi', 'winRate', 'closed', 'hold', 'size', 'dd'];
      const sortP = /^([a-zA-Z]+)(:asc)?$/.exec(route.params.sort || '');
      const state = { filter: route.params.show || 'scored', win: WINDOWS.some((w) => w.v === route.params.window) ? route.params.window : 'all', sort: sortP && SORTS.includes(sortP[1]) ? { key: sortP[1], desc: !sortP[2] } : { key: 'score', desc: true }, page: Math.max(1, Math.floor(U.num(route.params.page)) || 1) };
      // Predict: open slips from winning bettors (js/pages/predict.js), under the perps leaders
      // (the Predict pages' scripts load for it: MD.need('predict'))
      const ideas = h('div');
      MD.need('predict').then(() => { if (!ctx.signal.aborted && MD.predict.ideasCard) { const c = MD.predict.ideasCard(ctx); if (c) U.replace(ideas, c); } }).catch(() => {});
      const hero = h('div.card.ct-hero',
        h('h1', 'Copy trading on Meridian'),
        h('p', LOCAL ? 'Nothing on this page places orders. Copying itself is done by the copy agent, a program you run on your own machine with a Meridian linked signer (a key that can trade and never withdraw); this site is its control room.' : 'Nothing on this page places orders: it ranks the leaders, simulates copying one and paper-copies it in your browser.'),
        UI.explain([h('p', `Leaders are ranked the way the large exchanges rank their lead traders: by what they made first (all-time PnL and ROI), then by the risk they took (drawdown, liquidations, steady weeks), then by how much of it a follower would keep, entering a minute later at taker fees against the order books of the last 24 hours with a position the size of the leader's median one but no more than $2,000.`),
          h('p', `Copyable takes ${TAKES()}. "Could be luck" beside a label: its average result per position is not clear of what chance can give.`),
          h('p', 'Nobody can see who is behind a wallet, and somebody with several can show the one that came out best. The site looks for wallets that trade against each other and cannot find all of them: a short record of a new wallet proves little, whatever its label.'),
          h('p', `Every wallet with at least ${AN.COPY.minClosed} closed positions is scored, and the numbers behind each score are one click away.`),
        h('p', `Predict is copied by hand, one slip at a time: further down are open slips of bettors at least ${U.fmtUsd(MD.predict && MD.predict.IDEAS ? MD.predict.IDEAS.minPnl : 500, { dp: 0 })} in profit, the biggest winners first; each opens on Meridian Predict, where Add To Slip adds its picks to your slip.`)]),
        h('div.row.wrap', { style: { gap: '8px', marginTop: '4px' } }, LOCAL ? h('a.btn.primary.sm', { href: '#/copytrade/agent' }, 'Set up the copy agent') : null, LOCAL ? h('span.dim.small', 'simulate and paper-copy a leader first') : null, h('span.grow'),
          h('button.btn.sm', { type: 'button', onclick: () => { const a = U.$('#leader-alerts'); if (a) U.scrollTo(a); } }, U.icon('bell'), 'Leader alerts'),
          h('button.btn.sm', { type: 'button', onclick: () => U.scrollTo(ideas) }, U.icon('target'), 'Predict ideas')));
      const filterSeg = UI.seg([{ v: 'all', label: 'All traders' }, { v: 'scored', label: 'Scored' }, { v: 'copyable', label: 'Copyable' }], state.filter, (v) => { state.filter = v; state.page = 1; MD.router.setParams({ show: v === 'scored' ? null : v }, { silent: true }); render(); }, 'sm');
      const winSeg = UI.seg(WINDOWS, state.win, (v) => { state.win = v; MD.router.setParams({ window: v === 'all' ? null : v }, { silent: true }); render(); }, 'sm');
      winSeg.title = 'The window of the PnL and ROI columns (the score reads all-time figures)';
      const leaders = h('div.card.tight', h('div.card-head', h('h2', 'Leaders by copyability'), summary, h('span.grow'), winSeg, filterSeg, MD.defsLink()), tableWrap);
      U.replace(root, h('div.page', h('div.stack', hero, leaders, ideas, alertsCard(ctx), h('div.footer-note', 'Scores come from the published snapshot (rebuilt every 30 minutes): the same positions and PnL as the Leaderboard, plus each account\'s fills, one-minute oracle candles after them, and the order books of the last 24 hours. Past performance is not a promise of future returns.'))));
      ctx.onCleanup(U.on('favorites', () => render()));
      ctx.onCleanup(U.on('alerts', () => render()));

      let data = null, loaded = false, track = null, trackOf = null;   // (built once a snapshot; its fold stays as the reader left it)
      U.replace(tableWrap, UI.loading('Loading the leaderboard snapshot…'));   // close to a megabyte: not a blank card
      try { data = LB ? await LB.loadRemote() : null; } catch (_) {}
      if (ctx.signal.aborted) return;
      loaded = true;
      const local = LB && LB.cache();
      if (!data && local) data = local;   // a browser-built leaderboard has no copy profiles, but it is better than nothing
      // a snapshot that did not load is offered again (one failed read said "No leaderboard snapshot yet" for as long as
      // the page stayed open)
      const retry = async () => { U.replace(tableWrap, UI.loading('Loading the leaderboard snapshot…')); data = (await LB.loadRemote(true)) || LB.cache(); if (!ctx.signal.aborted) render(); };

      function render() {
        if (!loaded) return;   // (a follow or an alert while the snapshot is still coming)
        if (!data || !data.rows) {
          if (LB && LB._remoteErr) { U.replace(tableWrap, UI.error(LB._remoteErr, retry)); U.replace(summary, ''); return; }
          U.replace(tableWrap, h('div.empty', h('div', { style: { marginBottom: '10px' } }, 'No leaderboard snapshot yet.'), h('a.btn.primary', { href: '#/leaderboard' }, 'Open the leaderboard')));
          U.replace(summary, ''); return;
        }
        // Meridian's own accounts and the market maker are no traders to copy (as on the home page; the Leaderboard keeps them, labelled)
        const traders = AN.traders(data.rows);
        const scored = traders.map((r) => ({ r, sc: AN.copyScore(r), c: r.copy }));
        let rows = scored;
        if (state.filter === 'scored') rows = rows.filter((x) => x.sc);
        if (state.filter === 'copyable') rows = rows.filter((x) => x.sc && x.sc.verdict === 'Copyable');
        // the PnL and ROI columns' window (a row without that window's figures counts as none)
        const win = (x) => x.r.stats[state.win] || null;
        // a leader with nothing to keep (no result per position) sorts under one whose result a copier's costs take in full
        const val = (x, k) => { const s = x.r.stats.all, c = x.c || {}; switch (k) { case 'score': return x.sc ? x.sc.total : null; case 'edge': { const K = AN.copyKeep(x.c); return !K ? null : K.kept == null ? -1 : K.kept; } case 'pnl': return win(x) ? win(x).pnl : null; case 'roi': return win(x) ? win(x).roi : null; case 'winRate': return x.r.winRate; case 'closed': return x.r.closedCount; case 'hold': return c.holdMed; case 'size': return c.notMed; case 'dd': return s.ddPct; default: return null; } };
        // sorted by a rate, the leaders with something behind it come first, as on the Leaderboard (AN.ranksBy): 145% on $42 led by ROI
        const rate = (k, key, iv, few) => ({ sortVal: (x) => val(x, k), enough: (x, desc) => AN.ranksBy(x.r, key, iv, desc), few }), SMALL = `Under $${AN.RANKED.capital} of capital`;
        const RATES = { roi: rate('roi', 'roi', state.win, SMALL + (state.win === 'all' ? '' : ' in this window')), winRate: rate('winRate', 'winRate', 'all', `Fewer than ${AN.RANKED.closed} closed positions`), dd: rate('dd', 'ddPct', 'all', SMALL) }, by = RATES[state.sort.key];
        rows = by ? UI.sortRows(rows, [Object.assign({ key: state.sort.key }, by)], state.sort) : U.sortBy(rows, (x) => val(x, state.sort.key), state.sort.desc);
        if (state.sort.key === 'score') rows = rows.slice().sort((a, b) => { const d = (b.sc ? b.sc.total : -1) - (a.sc ? a.sc.total : -1); return (state.sort.desc ? d : -d) || (b.r.stats.all.pnl - a.r.stats.all.pnl); });
        const onSort = (k) => { if (state.sort.key === k) state.sort.desc = !state.sort.desc; else state.sort = { key: k, desc: true }; state.page = 1; render(); };
        const pages = Math.max(1, Math.ceil(rows.length / PAGE)); if (state.page > pages) state.page = pages;
        const slice = rows.slice((state.page - 1) * PAGE, state.page * PAGE);
        MD.router.setParams({ page: state.page > 1 ? state.page : null, sort: state.sort.key === 'score' && state.sort.desc ? null : state.sort.key + (state.sort.desc ? '' : ':asc') }, { silent: true });
        const noProfiles = !traders.some((r) => r.copy); if (trackOf !== data) { const open = track && track.querySelector('.sub-fold.open'); trackOf = data; track = trackNote(data); if (open && track) track.querySelector('.toggle-head').click(); }
        U.keepFocus(tableWrap, () => U.replace(tableWrap,
          noProfiles ? h('div.small.muted', { style: { padding: '10px 14px', borderBottom: '1px solid var(--border-2)' } }, data.remote ? 'This snapshot predates copyability; the next one (within 30 minutes) will carry the profiles.' : 'A leaderboard built in the browser has no copy profiles; scores need the published snapshot.') : null,
          track,
          UI.table({
            rowKey: (x) => x.r.sid, sort: state.sort, onSort,
            cols: [
              { key: 'rank', label: '#', render: (x) => { const i = rows.indexOf(x) + 1; return UI.rank(i, !!(x.sc && x.sc.verdict === 'Copyable')); } },
              { key: 'w', label: 'Wallet', render: (x) => h('div.row.cell-chips', h('span.row', { style: { gap: '6px', flexWrap: 'nowrap' } }, UI.starBtn({ address: x.r.account, subaccountId: x.r.sid, name: x.r.name }), MD.bellBtn({ sid: x.r.sid, address: x.r.account, name: x.r.name }), U.addrLink(x.r.account, x.r.sid), U.copyBtn(x.r.account)), AN.known(x.r) ? h('span.chip.amber', { title: AN.known(x.r).title }, AN.known(x.r).label) : null, LB ? LB.carriedChip(x.r) : null) },
              { key: 'score', label: 'Copyability', sortVal: 1, title: `0–100: results (all-time PnL and ROI) 55%, risk 25%, copy friction 20%.\nCopyable takes ${TAKES()}.\nClick a row for the breakdown`, render: (x) => scorePill(x.sc, x.c) },
              { key: 'edge', label: 'Copier keeps', num: true, cls: 'cell-tight', sortVal: 1, title: `How much of the leader's average result per position a copier keeps after its own costs: the trading fees it pays beyond the leader's, slippage at the leader's median position size (at most $2K; the median of the last 24 hours' order books) and the price move in the minute after the leader's fills (their latest, up to 400), in and out.\nThe average is the lower of two, the plain one and the one without the extremes. A price move in the copier's favour is not counted, so it is never more than 100%.\nEvery closed position counts once. The simulator (Simulate, with the same minute's delay) counts them by size from its start date, so its share is another one.\nGreen: 80% or more of a result that is clear of chance (t of ${AN.COPY.sureT} or more).\nHover or hold a cell for the figures, click a row for the breakdown`, render: (x) => keepCell(x.c, x.r) },
              { key: 'pnl', label: state.win === 'all' ? 'All-time PnL' : `PnL ${WINDOWS.find((w) => w.v === state.win).label}`, num: true, sortVal: 1, title: `PnL over ${state.win === 'all' ? 'all time' : 'the ' + WIN_TXT[state.win]}, as Meridian's Trade Stats: unrealized PnL, funding and all fees included (those of withdrawals too), the money deposited or withdrawn left out`, render: (x) => (win(x) ? h('span', { title: AN.pnlTitle(x.r, state.win) }, U.pnlEl(win(x).pnl, { dp: 0 })) : h('span.dim', '—')) },
              { key: 'roi', label: state.win === 'all' ? 'ROI' : `ROI ${WINDOWS.find((w) => w.v === state.win).label}`, num: true, ...RATES.roi, title: `PnL over ${state.win === 'all' ? 'all time' : 'the ' + WIN_TXT[state.win]} ÷ (the equity at its start + the deposits since)`, render: (x) => (win(x) ? h('span', { title: AN.rowNote(x.r) }, UI.pct(win(x).roi, { dp: 1 })) : h('span.dim', '—')) },
              { key: 'winRate', label: 'Win rate', num: true, ...RATES.winRate, render: (x) => (x.r.winRate == null ? h('span.dim', '—') : U.fmtPct(x.r.winRate, { dp: 0 })) },
              { key: 'closed', label: 'Closed', num: true, sortVal: 1, title: 'Closed positions · last trade', render: (x) => h('div', { style: { lineHeight: '1.25' } }, closedOf(x.r), x.c && x.c.lastAt ? h('div.xs.dim', { style: { whiteSpace: 'nowrap' } }, U.fmtAgo(x.c.lastAt)) : null) },
              { key: 'hold', label: 'Median hold', num: true, sortVal: 1, render: (x) => (x.c && x.c.holdMed != null ? U.fmtDuration(x.c.holdMed) : h('span.dim', '—')) },
              { key: 'size', label: 'Typical size', num: true, sortVal: 1, title: 'Median entry notional per position', render: (x) => (x.c && x.c.notMed ? usd0(x.c.notMed) : h('span.dim', '—')) },
              // one line: the two main markets by share, the rest counted (chips stacked made every row three lines tall)
              { key: 'mk', label: 'Markets', cls: 'wide-col', title: 'Most-traded markets by number of positions (closed and open); hover or hold a cell for each market\'s share', render: (x) => (x.c && x.c.markets.length ? h('span', { title: 'Share of positions (closed and open): ' + x.c.markets.map((m) => `${m.t} ${U.fmtPct(m.share, { dp: 0 })}`).join(' · ') }, x.c.markets.slice(0, 2).map((m) => m.t.replace(/-USD$/, '')).join(' · '), x.c.nMarkets > 2 ? h('span.dim', ' +' + (x.c.nMarkets - 2)) : null) : h('span.dim', '—')) },
              { key: 'dd', label: 'Max DD', num: true, ...RATES.dd, title: 'As Meridian\'s Trade Stats: the largest fall of the trading return from an earlier peak since the account opened, measured at the end of each hour. Money withdrawn does not count as one, the fee of a withdrawal does', render: (x) => { const v = x.r.stats.all.ddPct; return v == null ? h('span.dim', '—') : h('span', { title: AN.rowNote(x.r) }, U.fmtDd(v)); } },
              { key: 'go', label: '', render: (x) => h('div.row', { style: { gap: '6px' } }, h('a.btn.sm', { href: simUrl(x.r.account, x.r.sid), onclick: (e) => e.stopPropagation(), title: 'Replay this account as a copier' }, 'Simulate'), h('a.btn.sm.ghost', { href: U.accountUrl(x.r.account, x.r.sid), onclick: (e) => e.stopPropagation(), title: 'Open the account page' }, 'Account')) },
            ],
            phone: { lead: 'rank', title: 'w', wide: ['score', 'go'] },   // a phone: the score badge and the buttons two thirds of their line
            rows: slice, empty: state.filter === 'copyable' ? `No wallet is Copyable now: that takes ${TAKES()}` : state.filter === 'scored' ? `No wallet has ${AN.COPY.minClosed} closed positions yet` : 'No traders in the snapshot',
            onRow: (x) => { if (x.sc) openLeader(x.r, x.sc); else MD.router.go(U.accountUrl(x.r.account, x.r.sid)); },
          }),
          rows.length > PAGE ? UI.pager({ page: state.page, pageSize: PAGE, total: rows.length, onPage: (p) => { state.page = p; render(); tableWrap.scrollIntoView({ block: 'start' }); } }) : null));
        const copyable = scored.filter((x) => x.sc && x.sc.verdict === 'Copyable').length, nScored = scored.filter((x) => x.sc).length;
        // as the Leaderboard says it: accounts missing from the snapshot, rows carried over from an earlier build, staleness
        U.replace(summary, `${rows.length} of ${traders.length} traders · ${nScored} scored · ${copyable} copyable · snapshot `, U.agoEl(UI.asOf(data)), LB ? LB.coverageNote(data) : null, UI.staleNote(UI.asOf(data), 'the publishing job may be down, or the exchange gives nothing newer'));
      }
      render();
      // keep the page current with the published snapshot
      ctx.onCleanup(U.every(60000, async () => { if (ctx.signal.aborted) return; const d = await LB.loadRemote(); if (ctx.signal.aborted) return; if (d && (!data || d.builtAt !== data.builtAt)) { data = d; render(); } }));   // (not while hidden)
    },
  };
})();
