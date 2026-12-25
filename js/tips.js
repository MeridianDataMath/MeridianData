/* MeridianDataHub — explanations without a mouse. Most labels and figures carry theirs as a tooltip (title), which only a
   mouse resting on them shows. Here the same text opens in a small box: a finger taps what does nothing by itself and
   holds what does (a link, a button, a field, a row that opens), and the keyboard's focus shows it on arrival. The next
   tap, scrolling, Escape and a page change close it. A phone's rows have no header (css tblph): there a cell's label
   answers for it. onPage() lists the labels of a page with their texts, for the definitions dialog (js/app.js). */
(function () {
  const MD = window.MD; const U = MD.util; const UI = MD.ui; const h = U.h;
  const TP = (MD.tips = {});
  const HOLD_MS = 500, SLIP = 10, EDGE = 8;   // how long a finger stays, how many px it may slip meanwhile; the box's distance from the screen's edges and from what it explains
  // where a tap already does something (a box that is a stop of the keyboard only to be scrolled, UI.scrollStops, is no such place)
  TP.ACTS = 'a[href], button, input, select, textarea, summary, label, [role="button"], [role="tab"], [role="option"], [tabindex="0"]:not([role="region"]), .click, .clickable';
  const FIELD = 'input:not([type="checkbox"]):not([type="radio"]), textarea';
  const clean = (t) => String(t || '').trim();

  /** The header cell a phone's row stands without, for one of its cells (null where the header shows) */
  const headOf = (td) => {
    const table = td.closest('table'), head = table && table.querySelector('thead');
    if (!head || getComputedStyle(head).display !== 'none') return null;
    const ths = head.querySelectorAll('th'), tds = Array.from(td.parentNode.children);
    return ths.length === tds.length ? ths[tds.indexOf(td)] : null;
  };
  /** What is explained at a place: { el, text } of the nearest tooltip, in a phone's row the column's where the cell has
   *  none of its own there; null when there is none, or when it only repeats what the page shows in full */
  TP.of = (target) => {
    if (!target || !target.closest) return null;
    const own = target.closest('[title]'), td = target.closest('td');
    const th = td && !(own && td.contains(own)) ? headOf(td) : null;
    const el = th && clean(th.title) ? td : own, text = clean(el && (el === own ? own.title : th.title));
    return !text || (clean(el.textContent) === text && !(el.scrollWidth > el.clientWidth + 1)) ? null : { el, text };
  };

  /** Where a box of w × ht goes beside the rectangle r: above it, below when there is no room above, inside the screen */
  TP.place = (r, w, ht, vw, vh) => {
    const left = Math.max(EDGE, Math.min(vw - w - EDGE, (r.left + r.right) / 2 - w / 2));
    const top = r.top - EDGE - ht >= EDGE ? r.top - EDGE - ht : r.bottom + EDGE + ht <= vh - EDGE ? r.bottom + EDGE : Math.max(EDGE, vh - ht - EDGE);
    return { left, top };
  };
  let open = null;   // { el, text, by ('tap', 'hold' or 'focus'), at (the finger's place), box, said (its aria-describedby before), around (the boxes it scrolls in) }
  const put = () => {
    const { el, at, box } = open, e = el.getBoundingClientRect();
    // beside the finger, not beside a whole card or a row wider than the screen
    const r = at ? { left: at.x, right: at.x, top: Math.max(e.top, at.y - 18), bottom: Math.min(e.bottom, at.y + 18) } : e;
    const rail = U.$('#rail'), bar = rail && rail.getBoundingClientRect().top;   // a phone's bottom bar stays free
    const p = TP.place(r, box.offsetWidth, box.offsetHeight, window.innerWidth, bar > window.innerHeight / 2 ? bar : window.innerHeight);
    box.style.left = p.left + 'px'; box.style.top = p.top + 'px';
  };
  TP.show = (el, text, by, at) => {
    TP.close();
    const box = h('div.tip-box', { id: 'tip-box', role: 'tooltip' }, text), said = el.getAttribute('aria-describedby'), around = [];
    for (let n = el.parentNode; n; n = n.parentNode) around.push(n);
    open = { el, text, by, at: at && (at.x || at.y) ? at : null, box, said, around };
    document.body.appendChild(box); put();
    el.setAttribute('aria-describedby', (said ? said + ' ' : '') + 'tip-box');
    if (by !== 'focus') UI.say(text);   // (a focused element's description is read by itself)
  };
  TP.close = () => {
    if (!open) return;
    const { el, box, said } = open; open = null; box.remove();
    if (said) el.setAttribute('aria-describedby', said); else el.removeAttribute('aria-describedby');
  };
  TP.isOpen = () => !!open;

  // ---- a finger ----
  // A tap is answered as the finger lifts. The click a browser makes of it may come late, land on a link beside the finger, or
  // not come at all: Safari on an iPhone first looks for something that listens for one. The lift always comes, and the click
  // that follows it is no second tap
  let press = null;   // the finger that is down, or was last: { x, y, at (when), tip (what holding it shows), had (what its touch closed), box (it is on the open text), slipped, told (its lift was answered), spent (the click that may follow is none), up }
  let finger = false;
  const recent = () => !!press && !(press.up && Date.now() - press.up > 700);
  const hold = () => { press.spent = true; TP.show(press.tip.el, press.tip.text, 'hold', press); };
  const lift = () => { if (press) { clearTimeout(press.timer); press.up = Date.now(); } };
  // a page or a list in motion: the finger that stops it is no tap
  let roll = { at: 0, n: 0, el: null };
  const rolling = (el) => roll.n > 2 && Date.now() - roll.at < 100 && roll.el.contains(el);
  const up = (e) => {
    lift();
    if (!finger || !press || press.spent || press.slipped || press.up - press.at >= HOLD_MS) return;
    if (press.box) { press.spent = true; TP.close(); return; }
    const act = e.target.closest ? e.target.closest(TP.ACTS) : null;
    // (a button that is off does nothing: it says why. Chrome gives a tap right above the phone's bottom bar to the bar, which
    // does nothing either: what the finger is on counts then)
    if (!act || act.disabled) { press.told = true; tell(e, TP.of(e.target) || TP.of(document.elementFromPoint(e.clientX, e.clientY))); }
  };
  const down = (e) => {
    if (e.isPrimary === false) { if (press) { press.slipped = true; clearTimeout(press.timer); } return; }   // (a second finger)
    keyed = false; finger = e.pointerType ? e.pointerType !== 'mouse' : finger; lift();
    const box = !!open && open.box.contains(e.target);   // (a long text scrolls under the finger; a tap on it closes it)
    press = { x: e.clientX, y: e.clientY, at: Date.now(), tip: null, had: open, box, slipped: rolling(e.target), told: false, spent: false, up: 0 };
    if (box) return;
    TP.close();
    const act = finger && e.target.closest ? e.target.closest(TP.ACTS) : null, tip = act && !act.closest('[data-hold]') ? TP.of(e.target) : null;   // (data-hold: has a hold of its own)
    // a link whose tooltip is only its address or id keeps the browser's own menu (open in a new tab, copy the link)
    if (!tip || (act.tagName === 'A' && tip.el === act && !/\s/.test(tip.text))) return;
    press.tip = tip; press.timer = setTimeout(hold, HOLD_MS);
  };
  const move = (e) => { if (press && !press.spent && Math.hypot(e.clientX - press.x, e.clientY - press.y) > SLIP) { press.slipped = true; clearTimeout(press.timer); } };
  // no menu of the browser's over the text (Android asks for it at about the same moment); a field keeps its own, to paste
  const menu = (e) => {
    if (!finger || !press || press.up || !press.tip) return;
    if (!e.target.closest(FIELD)) e.preventDefault();
    if (!press.spent) { clearTimeout(press.timer); hold(); }
  };
  // the text this touch closed was this place's: the same element, or what a live page has drawn there since
  const again = (tip) => { const p = press && press.had; return !!p && (p.el === tip.el || (!p.el.isConnected && (p.text === tip.text || (!!p.at && Math.hypot(p.at.x - press.x, p.at.y - press.y) < 24)))); };
  const tell = (e, tip = TP.of(e.target)) => { if (tip && !again(tip)) TP.show(tip.el, tip.text, 'tap', { x: e.clientX, y: e.clientY }); };
  const tap = (e) => {
    if (recent() && press.spent) { press = null; e.preventDefault(); e.stopPropagation(); return; }
    const act = !!e.target.closest && !!e.target.closest(TP.ACTS);
    if (recent() && press.told) { if (act) TP.close(); return; }   // (the browser gave the tap to a link or a button beside the finger)
    if (open && open.box.contains(e.target)) { TP.close(); return; }
    if (finger && !act) tell(e);
  };

  // ---- the keyboard ----
  let keyed = false;   // a key is down: only a focus it moves shows the text (not one a re-render gives back)
  const key = (e) => {
    keyed = true; press = null;
    if (!open) return;
    if (e.key === 'Escape') { TP.close(); e.preventDefault(); e.stopPropagation(); }   // (the text only, not the dialog it is in)
    else if (open.by === 'focus' && !/^(Shift|Control|Alt|Meta)$/.test(e.key)) TP.close();
  };
  const focus = (e) => { const el = e.target; if (!keyed || !el.hasAttribute || !el.hasAttribute('title')) return; const tip = TP.of(el); if (tip) TP.show(el, tip.text, 'focus'); };
  // the focus scrolls its element into view, and the text goes with it
  const scrolled = (e) => {
    const t = Date.now(); roll = { at: t, n: roll.el === e.target && t - roll.at < 100 ? roll.n + 1 : 1, el: e.target };
    if (!open || !open.around.includes(e.target)) return;
    const r = open.el.getBoundingClientRect();
    if (open.by === 'focus' && open.el.isConnected && r.bottom > 0 && r.top < window.innerHeight) put(); else TP.close();
  };

  if (typeof document !== 'undefined') {
    finger = !!window.matchMedia && window.matchMedia('(hover: none)').matches;
    const on = (type, fn, o) => document.addEventListener(type, fn, o || true);
    on('pointerdown', down); on('pointermove', move); on('pointerup', up); on('pointercancel', lift); on('contextmenu', menu); on('click', tap);
    on('touchend', (e) => { if (recent() && press.spent && e.cancelable) e.preventDefault(); }, { capture: true, passive: false });
    on('keydown', key); on('keyup', () => { keyed = false; }); on('focusin', focus); on('focusout', () => { if (open && open.by === 'focus') TP.close(); });
    on('scroll', scrolled); window.addEventListener('resize', TP.close);
  }

  /** The labels and column headers under `root` that have an explanation, each once, by the card they stand in:
   *  [{ head, items: [[label, text], …] }, …]. A tile's label stands for a text that hangs on its figure or on the line under
   *  it, tiles with the same text share one entry, and a group of choices goes by its choices */
  TP.onPage = (root) => {
    const out = [], seen = new Set();
    for (const el of root ? root.querySelectorAll('th[title], .k[title], .k [title], .stat[title], .metric[title], .stat .v [title], .stat .sub [title], .seg[title], .field-lbl[title], h2[title], h3[title]') : []) {
      const tile = el.closest('.k') ? null : el.closest('.stat, .metric'), lbl = tile ? tile.querySelector('.k') : el;
      const label = el.matches('.seg') ? U.$$('button', el).map((b) => clean(b.textContent)).join(' · ') : clean(lbl && lbl.textContent), text = clean(el.title);
      if (!label || !text || seen.has(label + '\n' + text)) continue;
      seen.add(label + '\n' + text);
      const card = el.closest('.card'), h2 = card && card.querySelector('h2, h3'), head = h2 && h2 !== el ? clean(h2.textContent) : '';
      let g = out.find((x) => x.card === (head ? card : null)); if (!g) out.push(g = { card: head ? card : null, head, items: [] });
      const same = tile && g.items.find((x) => x[1] === text); if (same) same[0] += ', ' + label; else g.items.push([label, text]);
    }
    return out.map(({ head, items }) => ({ head, items }));
  };
})();
