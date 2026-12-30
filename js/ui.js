/* MeridianDataHub — reusable UI widgets */
(function () {
  const MD = window.MD; const U = MD.util; const h = U.h;
  const UI = (MD.ui = {});
  // a caller's value that lands in h()'s second argument goes through U.kid: an object from an API would be read as attributes

  /**
   * table({cols:[{key,label,name,num,render(row),sortVal,title}], rows, empty, sort:{key,desc}, onSort(key), onRow(row), canRow(row)
   * (which rows onRow takes: the others look and act as plain rows), rowClass(row)}). A column with a sortVal can be sorted by:
   * a function gives the row's value (UI.sortRows); where the page sorts by a map of its own, any true value will do
   */
  /** Give the focus back to the control a re-render replaced (the same data-focus-key), when it had it: a sort or a page
   *  change re-renders the table, and the keyboard's place dropped to the page */
  const refocus = (el, act) => {
    const had = document.activeElement === el; const key = el.dataset.focusKey;
    act();
    if (!had || (el.isConnected && !el.disabled) || !key || !(window.CSS && CSS.escape)) return;
    const to = document.querySelector('[data-focus-key="' + CSS.escape(key) + '"]');
    if (to && to.disabled) { const alt = to.parentNode && to.parentNode.querySelector('button:not([disabled])'); if (alt) alt.focus({ preventScroll: true }); return; }
    if (to) to.focus({ preventScroll: true });
  };
  /** A row, or a line of a live list, that opens something at a click (not at one on a link or button in it): Tab reaches
   *  it, Enter opens it, and a screen reader says so, by its own title or by one hidden sentence for all of them */
  const opensHint = () => { if (!U.$('#opens-hint')) document.body.appendChild(h('span', { id: 'opens-hint', hidden: true }, 'Enter opens it')); return 'opens-hint'; };
  UI.opens = (el, open) => {
    el.tabIndex = 0; if (!el.title) el.setAttribute('aria-describedby', opensHint());
    U.hear(el, 'click', (e) => { if (!e.target.closest('a,button,.copy')) open(); });
    return U.hear(el, 'keydown', (e) => { if (e.key === 'Enter' && e.target === e.currentTarget) { e.preventDefault(); open(); } });
  };
  /** Which rows are ranked by the column `sort` names (a function of a row). A column may ask that something stands behind its
   *  figure, enough(row, desc): 500 % made on $2, or a 100 % win rate over one position, took the first places */
  UI.ranks = (cols, sort) => { const c = cols.find((x) => x.key === sort.key); return (r) => !c || !c.enough || (c.sortVal(r) != null && !!c.enough(r, sort.desc)); };
  /** The rows in the order of that column: by its sortVal(row), the value the cell shows (null: after the others). Rows without
   *  enough behind it come after those with, in the same order, whichever way it is sorted; UI.table puts the column's line
   *  (few: a text, or a function of desc) above the first of them */
  UI.sortRows = (rows, cols, sort) => {
    const c = cols.find((x) => x.key === sort.key); if (!c || !c.sortVal) return rows.slice();
    const all = U.sortBy(rows, c.sortVal, sort.desc), ok = UI.ranks(cols, sort); return c.enough ? all.filter(ok).concat(all.filter((r) => !ok(r))) : all;
  };
  UI.table = function (o) {
    const cols = o.cols; const sig = cols.map((c) => c.key).join(',');
    const thead = h('thead', h('tr', cols.map((c) => {
      const on = o.sort && o.sort.key === c.key;
      const th = h('th', { class: [c.num ? 'num' : '', c.sortVal ? 'sortable' : '', on ? 'sorted ' + (o.sort.desc ? '' : 'asc') : '', c.cls || ''].join(' ').trim(), title: c.title || null }, c.label || h('span.sr-only', c.name || 'Actions'));   // (a column without a heading is named for a screen reader: c.name, else it holds buttons)
      if (c.sortVal && o.onSort) {
        // reachable with Tab and sorted with Enter or Space too, its order announced (aria-sort)
        th.tabIndex = 0; th.setAttribute('aria-sort', on ? (o.sort.desc ? 'descending' : 'ascending') : 'none');
        th.dataset.focusKey = 'sort:' + sig + ':' + c.key;
        U.hear(th, 'click', (e) => refocus(e.currentTarget, () => o.onSort(c.key)));
        U.hear(th, 'keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); refocus(e.currentTarget, () => o.onSort(c.key)); } });
      }
      return th;
    })));
    const tbody = h('tbody');
    // Phone rows: in a narrow box (css .tbl-wrap.ph, under 560 px) a table of five or more columns lists its rows as
    // two-line items, as the Predict feeds do: its lead (a rank) and title column with an aside on the first line, the
    // other columns as label and value under them. o.phone: false keeps the table as it is; { lead, title, aside, hide, wide }
    // names those columns by key (hide: left out on a phone; wide: a value two thirds of the line wide, for a cell that does
    // not fit a third); without names, a leading '#' column is the lead and the next one the title. half: true for a table that
    // fits beside another card on a laptop (479 px), where it stays a table (css .half); 'slim': from 1120 px on (409 px).
    let ph = null;
    if (o.phone !== false && (o.phone || cols.length >= 5)) {
      const rankFirst = cols.length > 1 && (cols[0].label === '#' || cols[0].key === 'rank');
      ph = Object.assign({ lead: rankFirst ? cols[0].key : null, title: (rankFirst ? cols[1] : cols[0]).key, aside: null, hide: [], wide: [] }, typeof o.phone === 'object' ? o.phone : {});
    }
    const phRole = (c) => (!ph ? '' : c.key === ph.lead ? ' ph-lead' : c.key === ph.title ? ' ph-title' : c.key === ph.aside ? ' ph-aside' : ph.hide.includes(c.key) ? ' ph-hide' : ph.wide.includes(c.key) ? ' ph-wide' : '');
    if (ph) { const i = cols.findIndex((c) => c.key === ph.title); if (i >= 0) thead.firstChild.children[i].classList.add('ph-name'); }
    const phLabel = (c) => c.phLabel || (typeof c.label === 'string' ? c.label : (c.label && c.label.textContent) || '');
    // o.groups ([{ head, rows, empty }]): each group's rows under a full-width header row (head), a group without rows
    // saying so (empty); without groups, o.rows, those without enough behind the figure they are sorted by (UI.sortRows) under a line
    const rows = o.rows || [], by = o.sort && cols.find((c) => c.key === o.sort.key), ranked = by && by.few ? UI.ranks(cols, o.sort) : null, at = ranked ? rows.findIndex((r) => by.sortVal(r) != null && !ranked(r)) : -1;
    const groups = o.groups || (at < 0 ? [{ rows }] : [{ rows: rows.slice(0, at) }, { head: h('span.dim.small', typeof by.few === 'function' ? by.few(o.sort.desc) : by.few), rows: rows.slice(at) }]);
    if (!o.groups && !rows.length) tbody.appendChild(h('tr.empty', h('td', { colspan: cols.length }, o.empty || 'No data')));
    for (const g of groups) {
      if (g.head != null) tbody.appendChild(h('tr.group', h('td', { colspan: cols.length }, g.head)));
      if (o.groups && !g.rows.length && g.empty) tbody.appendChild(h('tr.empty', h('td', { colspan: cols.length }, g.empty)));
      for (const r of g.rows) tbody.appendChild(rowEl(r));
    }
    // phone rows hide the header, so a sort control stands in for it there (css .ph-sort: shown in the phone layout only).
    // On a phone no table could be sorted, while its card said "click a column to sort"
    let sorter = null;
    const sortable = ph && o.onSort ? cols.filter((c) => c.sortVal) : [];
    if (sortable.length) {
      const cur = o.sort && sortable.some((c) => c.key === o.sort.key) ? o.sort.key : null;
      const sel = h('select.input.sm', { 'aria-label': 'Sort by', dataset: { focusKey: 'phsort:' + sig }, onchange: (e) => refocus(e.target, () => o.onSort(e.target.value)) },
        cur ? null : h('option', { value: '', selected: true, disabled: true }, 'Default order'),
        sortable.map((c) => h('option', { value: c.key, selected: c.key === cur }, phLabel(c) || c.key)));
      const dir = cur ? h('button.btn.sm', { type: 'button', title: 'Reverse the order', 'aria-label': (o.sort.desc ? 'Descending' : 'Ascending') + ': reverse the order', dataset: { focusKey: 'phdir:' + sig }, onclick: (e) => refocus(e.currentTarget, () => o.onSort(cur)) }, o.sort.desc ? '↓' : '↑') : null;
      sorter = h('div.ph-sort', h('span.dim.xs', 'Sort by'), sel, dir);
    }
    return h('div.tbl-wrap', { class: ph ? 'ph' + (ph.half ? ' half' : '') + (ph.half === 'slim' ? ' slim' : '') : null }, sorter, h('table.tbl', thead, tbody));
    function rowEl(r) {
      const opens = !!o.onRow && (!o.canRow || o.canRow(r));
      const tr = h('tr', { class: [(opens ? 'clickable' : ''), o.rowClass ? o.rowClass(r) : ''].join(' ').trim() });
      if (o.rowKey) tr.dataset.focusKey = 'row:' + sig + ':' + o.rowKey(r);   // (the keyboard's place across re-renders and Back)
      for (const c of cols) {
        const role = phRole(c);
        const td = h('td', { class: ((c.num ? 'num ' : '') + (c.cls || '') + role).trim() || null });
        if (ph && (!role || role === ' ph-aside' || role === ' ph-wide')) td.dataset.l = phLabel(c);   // its label above the value on a phone
        const v = c.render ? c.render(r) : r[c.key];
        U.append(td, [v == null ? '—' : v]);
        tr.appendChild(td);
      }
      return opens ? UI.opens(tr, () => o.onRow(r)) : tr;
    }
  };

  /** An amount in full, compact in a phone row (UI.table phone, css .n2): "$23,720,633.03" reads "$23.72M" there. */
  UI.money2 = (x, o) => h('span.n2', h('span.n-full', U.fmtUsd(x, o)), h('span.n-compact', U.fmtUsd(x, Object.assign({}, o, { compact: true }))));

  /** A rank in a ranked list: 1st, 2nd and 3rd as gold, silver and bronze medals (podium false: the number alone). */
  UI.rank = (i, podium = true) => (podium && i >= 1 && i <= 3
    ? h('span.rank.medal', { class: 'r' + i, title: ['1st', '2nd', '3rd'][i - 1] + ' place' }, String(i))
    : h('span.rank', String(i)));

  /** numbered pager */
  UI.pager = function ({ page, pageSize, total, onPage }) {
    const pages = Math.max(1, Math.ceil(total / pageSize));
    const from = total ? (page - 1) * pageSize + 1 : 0, to = Math.min(total, page * pageSize);
    // (each keeps the focus across the page change; a button now disabled at an end passes it to the pager's next one)
    const b = (icon, disabled, target, title) => h('button.btn.sm.icon', { disabled, title, 'aria-label': title, dataset: { focusKey: 'pager:' + title }, onclick: (e) => refocus(e.currentTarget, () => onPage(target)) }, U.icon(icon));
    return h('div.pager', h('span', `${from}-${to} of ${total}`), h('span.grow'), h('span', `Page ${page} of ${pages}`), b('first', page <= 1, 1, 'First'), b('chevL', page <= 1, page - 1, 'Previous'), b('chevR', page >= pages, page + 1, 'Next'), b('last', page >= pages, pages, 'Last'));
  };
  /** cursor pager for server-side pages */
  UI.cursorPager = function ({ page, hasNext, count, onPrev, onNext, loading }) {
    // (its buttons keep the focus across the page change, as UI.pager's: dataset.focusKey, U.replace)
    return h('div.pager', h('span', loading ? h('span.loading', h('span.spinner'), 'Loading') : `${count} rows · page ${page}`), h('span.grow'), h('button.btn.sm.icon', { disabled: page <= 1 || loading, title: 'Previous', 'aria-label': 'Previous', dataset: { focusKey: 'pager:Previous' }, onclick: onPrev }, U.icon('chevL')), h('button.btn.sm.icon', { disabled: !hasNext || loading, title: 'Next', 'aria-label': 'Next', dataset: { focusKey: 'pager:Next' }, onclick: onNext }, U.icon('chevR')));
  };

  // (--n: the figure's characters, all 0.6 em wide: css .stat .v makes it as large as its tile holds, 20 px at most. Its
  // size went by the characters alone, so $3,040,460.49 stood at 15 px in a tile with room for twice that, beside others at 20)
  UI.stat = (k, v, sub, cls) => { v = U.kid(v); const text = String(typeof v === 'string' ? v : (v && v.textContent) || ''); return h('div.stat', h('div.k', U.kid(k)), h('div.v', { class: cls || '', style: '--n:' + Math.max(1, text.length), title: text.length > 12 ? text : null }, v), sub ? h('div.sub', U.kid(sub)) : null); };
  UI.card = (title, body, extra) => h('div.card.tight', h('div.card-head', h('h2', U.kid(title)), extra || null), body);
  /** A section whose body stays folded behind its header until opened, on every visit (past competitions, a page's
   *  tables behind its charts: there for whoever wants them). The body is built when first opened. A card of its own,
   *  or with card: false a section inside one. */
  UI.fold = function (title, note, build, o = {}) {
    const body = h('div', { style: { display: 'none' } }), el = h(o.card === false ? 'div.collapsible.sub-fold' : 'div.card.tight.collapsible');
    const head = h('button.card-head.toggle-head', { type: 'button', 'aria-expanded': 'false', onclick: () => {
      const open = !el.classList.contains('open');
      if (open && !body.firstChild) U.replace(body, build());
      el.classList.toggle('open', open); body.style.display = open ? '' : 'none'; head.setAttribute('aria-expanded', String(open));
    } }, h('span.chev', U.icon('chevR')), h('h2', U.kid(title)), note ? h('span.dim.small', U.kid(note)) : null, h('span.grow'), h('span.dim.small.toggle-hint'));
    U.append(el, [head, body]);
    return el;
  };
  /** A long explanation: there on a wide screen and on paper, behind one line on a phone, where the result comes first (css .ph-fold) */
  UI.explain = function (body, label) {
    const el = h('div.ph-fold'), btn = h('button.ph-fold-btn', { type: 'button', 'aria-expanded': 'false', onclick: () => { const on = !el.classList.contains('open'); el.classList.toggle('open', on); btn.setAttribute('aria-expanded', String(on)); } }, U.icon('chevR'), label || 'How this is worked out');
    U.append(el, [btn, h('div.ph-fold-body', U.kid(body))]);
    return el;
  };
  /** Said by a screen reader, politely, without showing anything (one region for the site, on the page before it speaks) */
  let sayEl, sayT;
  const sayBox = () => { if (!sayEl && document.body) { sayEl = h('div.sr-only', { role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true' }); document.body.appendChild(sayEl); } return sayEl; };
  if (typeof document !== 'undefined' && document.addEventListener) { if (document.body) sayBox(); else document.addEventListener('DOMContentLoaded', sayBox); }
  UI.say = (text) => {
    if (!sayBox()) return;
    clearTimeout(sayT); sayEl.textContent = '';   // (emptied first, so the same words are said again; and once they are said)
    sayT = setTimeout(() => { sayEl.textContent = text; sayT = setTimeout(() => { sayEl.textContent = ''; }, 10000); }, 60);
  };
  // What a page waits for is said once it takes a moment, and that it is there; one wait at a time, as a page fills a
  // dozen boxes at once. (An age that ticks, "updated 5s ago", is never said by itself: only after a Refresh pressed.)
  let wait = null;   // the loading note last said: { el, box, page }
  const later = (fn, ms) => { const t = setTimeout(fn, ms); if (t && t.unref) t.unref(); };   // (unref: a Node test run is not kept alive by it)
  const waited = () => {
    if (!wait) return;
    const { el, box, page } = wait;
    if (el.isConnected) { later(waited, 400); return; }
    wait = null;
    if (page && page.isConnected && !(box.isConnected && box.querySelector('.loading'))) UI.say('Loaded');   // (not once the page was left, nor where another wait took its place)
  };
  UI.loading = (text) => {
    const el = h('div.empty', h('span.loading', h('span.spinner'), text || 'Loading…'));
    later(() => {
      if (wait || !el.isConnected || el.offsetParent === null) return;   // (null: in a part that is folded away)
      wait = { el, box: el.parentNode, page: el.closest('.route, .modal') }; UI.say(text || 'Loading…'); waited();
    }, 800);
    return el;
  };
  // A failure is said at once (role alert). The same one drawn again beside or in place of the last, by a page's own
  // refresh, is not said a second time; after a Retry it is. `lead`: the words before the error's own
  let failure = null;   // the last one's words
  // (a mistake in the site's own code, not an answer that did not come: caught by its page and shown in a box, it was nowhere
  // else. With its place it goes to the console, where the check before each deploy sees it: scripts/check-pages.mjs)
  const mistake = (e) => e instanceof Error && !/^(?:|Abort|Timeout)Error$/.test(e.name) && !/Failed to fetch|NetworkError|Load failed/.test(e.message);
  UI.error = (err, retry, lead = '') => {
    const text = lead + String((err && err.message) || err || 'Error'), again = failure === text && U.$$('.error').some((e) => e.firstChild && e.firstChild.textContent === text);
    failure = text; wait = null; if (!again && mistake(err)) console.error(err);
    return h('div.error', { role: again ? null : 'alert' }, h('div', text), retry ? h('div', { style: { marginTop: '8px' } }, h('button.btn.sm', { onclick: (e) => { failure = null; retry(e); } }, 'Retry')) : null);
  };
  UI.empty = (text) => h('div.empty', U.kid(text));

  /** segmented control: seg([{v,label}], value, onChange) → el with .set(v) */
  UI.seg = function (options, value, onChange, cls) {
    const el = h('div.seg', { class: cls || '' });
    const set = (v) => { value = v; U.$$('button', el).forEach((b) => { const on = b.dataset.v === String(v); b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); }); };
    for (const o of options) el.appendChild(h('button', { type: 'button', dataset: { v: String(o.v) }, title: o.title || null, onclick: () => { set(o.v); onChange(o.v); } }, o.label));
    set(value); el.set = set; el.get = () => value;
    return el;
  };
  /** A bar of tabs: tabs({ items: [[v, label, more?], …] (null: a divider), value, onPick(v), label (the bar's name), panel (the
   *  element the chosen tab shows in) }) → el with .set(v). One stop for the Tab key, at the chosen tab; the arrow keys, Home
   *  and End move along the bar, and Enter or Space opens (a tab reads from the exchange: passing one opens nothing) */
  let tabsSeq = 0;
  UI.tabs = function ({ items, value, onPick, label, panel }) {
    const id = 'tabs-' + (++tabsSeq);
    const el = h('div.tabs', { role: 'tablist', 'aria-label': label }, items.map((x) => (x
      ? h('button', { type: 'button', role: 'tab', id: id + '-' + x[0], 'aria-controls': id + '-panel', dataset: { v: x[0], focusKey: 'tab:' + label + ':' + x[0] }, onclick: () => { el.set(x[0]); onPick(x[0]); } }, x[1], x[2])
      : h('span.tab-sep', { 'aria-hidden': 'true' }))));
    const btns = U.$$('button', el), stop = (b) => btns.forEach((x) => { x.tabIndex = x === b ? 0 : -1; }), chosen = () => btns.find((b) => b.dataset.v === String(value));
    panel.id = id + '-panel'; panel.setAttribute('role', 'tabpanel');
    el.set = (v) => { value = v; for (const b of btns) { const on = b === chosen(); b.classList.toggle('on', on); b.setAttribute('aria-selected', String(on)); } stop(chosen()); panel.setAttribute('aria-labelledby', id + '-' + v); };
    el.addEventListener('keydown', (e) => {
      const i = btns.indexOf(e.target), n = btns.length, to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: n - 1 }[e.key];
      if (i < 0 || to == null || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;   // (Alt + Left goes back)
      e.preventDefault(); const b = btns[(to + n) % n]; stop(b); b.focus();
    });
    el.addEventListener('focusout', (e) => { if (!el.contains(e.relatedTarget)) stop(chosen()); });   // (left without opening: Tab comes back to the chosen one)
    el.set(value);
    return el;
  };
  /** A select with a search box, for long lists: a button with the chosen option's label; clicking it opens the list
   *  under a filter field. Typing narrows it by the label and the option's keys (every word must be found, accents and
   *  case ignored; an exact word or a word's start ranks first), arrows and Enter choose, Escape, Tab or a click
   *  elsewhere closes. pick({ options: [{ v, label, keys?, note? }], value, onChange, label, title, placeholder }) */
  let pickSeq = 0;
  UI.pick = function ({ options, value, onChange, label, title, placeholder }) {
    const pid = 'pick-' + (++pickSeq);
    const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    const index = options.map((o, i) => { const hay = norm(o.label + ' ' + (o.keys || '') + ' ' + (o.note || '')); return { o, i, hay, toks: hay.split(/[\s,()·]+/).filter(Boolean) }; });
    const cur = options.find((o) => o.v === value) || null;
    const now = cur ? cur.label : String(value == null ? '' : value);
    const btn = h('button.input.sm.pick-btn', { type: 'button', title: title || label || null, 'aria-label': label ? label + ': ' + now : null, 'aria-haspopup': 'listbox', 'aria-expanded': 'false', dataset: { focusKey: 'pick:' + (label || '') } },
      h('span.pick-val', now), h('span.pick-caret', { 'aria-hidden': 'true' }, '▾'));
    // the search box drives the list (a combobox): the option the arrow keys are on is announced (aria-activedescendant)
    const search = h('input.input.sm', { type: 'search', placeholder: placeholder || 'Search…', autocomplete: 'off', spellcheck: false, 'aria-label': 'Search ' + (label || '').toLowerCase(), role: 'combobox', 'aria-autocomplete': 'list', 'aria-controls': pid + '-list', 'aria-expanded': 'true' });
    const list = h('div.pick-list', { role: 'listbox', id: pid + '-list', 'aria-label': label || null });
    const mark = () => search.setAttribute('aria-activedescendant', shown.length ? pid + '-' + active : '');
    const panel = h('div.pick-panel', search, list); panel.hidden = true;
    const wrap = h('span.pick', btn, panel);
    let shown = [], active = 0;
    const scrollTo = () => { const el = list.children[active]; if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' }); };
    const draw = () => {
      const words = norm(search.value).split(/\s+/).filter(Boolean);
      // every word somewhere; ranked by how many words are a whole word (2) or a word's start (1) of the option
      shown = !words.length ? index.slice() : index.filter((x) => words.every((w) => x.hay.includes(w)))
        .map((x) => Object.assign({ score: words.reduce((s, w) => s + (x.toks.includes(w) ? 2 : x.toks.some((t) => t.startsWith(w)) ? 1 : 0), 0) }, x))
        .sort((a, b) => b.score - a.score || a.i - b.i);
      if (active >= shown.length) active = Math.max(0, shown.length - 1);
      U.replace(list, shown.length ? shown.map((x, k) => h('div.pick-opt', { role: 'option', id: pid + '-' + k, 'aria-selected': String(x.o.v === value), class: (k === active ? 'on' : '') + (x.o.v === value ? ' sel' : ''),
        onmousedown: (e) => { e.preventDefault(); choose(x.o); }, onmousemove: () => { if (active !== k) { active = k; U.$$('.pick-opt', list).forEach((el, j) => el.classList.toggle('on', j === k)); } } },
      h('span', x.o.label), x.o.note ? h('span.note', x.o.note) : null)) : h('div.pick-empty', 'Nothing matches'));
      mark();
    };
    const outside = (e) => { if (!wrap.contains(e.target)) close(); };
    function open() {
      panel.hidden = false; btn.setAttribute('aria-expanded', 'true'); search.value = '';
      // under the button, moved left as far as it must to stay in the window (16 px from either edge)
      const r = btn.getBoundingClientRect(), w = Math.min(300, window.innerWidth - 32);
      panel.style.width = w + 'px'; panel.style.left = (Math.max(16, Math.min(r.left, window.innerWidth - 16 - w)) - r.left) + 'px';
      active = Math.max(0, index.findIndex((x) => x.o.v === value)); draw(); scrollTo(); search.focus();
      document.addEventListener('mousedown', outside, true);
    }
    function close() { panel.hidden = true; btn.setAttribute('aria-expanded', 'false'); document.removeEventListener('mousedown', outside, true); }
    function choose(o) { close(); btn.focus(); if (o && o.v !== value) onChange(o.v); }
    btn.addEventListener('click', () => (panel.hidden ? open() : close()));
    search.addEventListener('input', () => { active = 0; draw(); list.scrollTop = 0; });
    search.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (!shown.length) return; active = (active + (e.key === 'ArrowDown' ? 1 : shown.length - 1)) % shown.length; U.$$('.pick-opt', list).forEach((el, j) => el.classList.toggle('on', j === active)); scrollTo(); mark(); }
      else if (e.key === 'Enter') { e.preventDefault(); if (shown[active]) choose(shown[active].o); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); btn.focus(); }   // (the list only, not the dialog it is in)
      else if (e.key === 'Tab') close();
    });
    return wrap;
  };
  /** Thin progress bar along the bottom edge of the topbar. start() creeps towards 90 % on its own, set(0..1) pins a
   *  real value (bytes received etc.), done() completes and fades. Several loaders can overlap; the last done() hides it. */
  UI.progress = (() => {
    let bar, fill, timer, v = 0, active = 0, hideT;
    const el = () => { if (!bar) { fill = h('i'); bar = h('div.progress', fill); (U.$('.topbar') || document.body).appendChild(bar); } return bar; };
    const paint = () => { fill.style.width = (v * 100).toFixed(1) + '%'; };
    const creep = () => { if (v < 0.9) { v += (0.9 - v) * 0.08; paint(); } };
    return {
      start() { el(); clearTimeout(hideT); active++; bar.classList.add('on'); if (v === 0 || v >= 1) v = 0.06; paint(); if (!timer) timer = setInterval(creep, 250); },
      /** a page change: forget loaders of the page being left (their done() may never come) and start fresh */
      restart() { active = 0; v = 0; this.start(); },
      set(x) { if (!bar) return; v = Math.max(v, Math.min(0.95, x)); paint(); },
      done() { if (!bar) return; active = Math.max(0, active - 1); if (active) return; clearInterval(timer); timer = null; v = 1; paint(); hideT = setTimeout(() => { bar.classList.remove('on'); v = 0; paint(); }, 350); },
    };
  })();
  /** Tab bars that overflow (phones) get a fade on the right edge via CSS; `.fits` removes it when everything is visible
   *  or the bar is scrolled to its end. The open tab is brought into sight when it is first drawn and when another one
   *  opens, never against the reader's own scrolling. Checked after renders, on resize and on scroll. */
  const fitTabs = () => {
    for (const t of document.querySelectorAll('.tabs')) {
      const on = t.querySelector('.on');
      if (on && t.__open !== on && t.clientWidth) {
        t.__open = on; const o = on.getBoundingClientRect(), bar = t.getBoundingClientRect();
        if (o.left < bar.left || o.right > bar.right - 28) t.scrollLeft += o.left - bar.left - (bar.width - o.width) / 2;   // (28: the fade)
      }
      t.classList.toggle('fits', t.scrollWidth <= t.clientWidth + 1 || t.scrollLeft + t.clientWidth >= t.scrollWidth - 1);
    }
  };
  /** Phone cards whose reader has enlarged the text: where a title or its figure is wider than its place, both take a line
   *  of their own (css .big); a table's first rows tell. Measured with fitTabs, on phones only, by what is drawn (tooWide):
   *  a scroll width counts the area for a thumb around the copy button too, and at 360 px every row of the Leaderboard had it. */
  const cardRO = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => { clearTimeout(fitTabs._t); fitTabs._t = setTimeout(UI.fitTabs, 50); }) : null, carded = new WeakSet();
  const fitCards = () => {
    // a table kept as one beside another card (.half) that is wider than its box after all (enlarged text, larger amounts)
    // lists its rows like the others do
    for (const w of document.querySelectorAll('.tbl-wrap.half')) {
      if (cardRO && !carded.has(w)) { carded.add(w); cardRO.observe(w); }
      if (w.clientWidth && w.scrollWidth > w.clientWidth + 1) w.classList.remove('half');
    }
    if (window.innerWidth > 720) return;
    for (const w of document.querySelectorAll('.tbl-wrap.ph:not(.big)')) {
      if (cardRO && !carded.has(w)) { carded.add(w); cardRO.observe(w); }   // (text enlarged on the open page: only the table's own size tells)
      if (Array.from(w.querySelectorAll('td.ph-title, td.ph-aside')).slice(0, 24).some((c) => c.clientWidth && tooWide(c))) w.classList.add('big');
    }
  };
  UI.fitTabs = () => { fitTabs(); fitCards(); };
  window.addEventListener('resize', UI.fitTabs);
  document.addEventListener('scroll', (e) => { if (e.target && e.target.classList && e.target.classList.contains('tabs')) fitTabs(); }, true);
  /** Stat tiles fill their rows evenly: auto-fit put nine tiles seven to a row with two alone underneath; the same number
   *  of rows with the tiles spread over them (5 + 4) reads as one block. Phones keep their two columns (CSS). */
  const TILE_MIN = 150, TILE_GAP = 12;
  const balanceOne = (el) => {
    const n = el.children.length;
    if (window.innerWidth <= 720 || !n) { el.style.gridTemplateColumns = ''; return; }
    const max = Math.max(1, Math.floor((el.clientWidth + TILE_GAP) / (TILE_MIN + TILE_GAP)));
    const cols = Math.ceil(n / Math.ceil(n / max));
    const v = 'repeat(' + cols + ', minmax(0, 1fr))'; if (el.style.gridTemplateColumns !== v) el.style.gridTemplateColumns = v;
  };
  // each grid is watched for its own width (window resizes, the sidebar collapsing, a card changing size)
  const tileRO = typeof ResizeObserver !== 'undefined' ? new ResizeObserver((es) => { for (const e of es) { balanceOne(e.target); } }) : null;
  const watched = new WeakSet();
  /** Whether a phone row's name or figure is wider than its place (fitCards) */
  // (measured to the fraction of a pixel: scrollWidth and clientWidth are whole pixels, and a value a third of a pixel too
  // wide, "+$4,711.20" or "+$2,215.40" in a phone's half-width tile, passed and ended in "…". A Range spans the text as laid
  // out, the part cut off included)
  const rng = typeof document !== 'undefined' && document.createRange ? document.createRange() : null;
  const tooWide = (v) => {
    if (!rng) return v.scrollWidth > v.clientWidth;
    rng.selectNodeContents(v);
    const cs = getComputedStyle(v);
    const box = v.getBoundingClientRect().width - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0) - (parseFloat(cs.borderLeftWidth) || 0) - (parseFloat(cs.borderRightWidth) || 0);
    return rng.getBoundingClientRect().width > box + 0.01;
  };
  const balanceStats = () => { for (const el of document.querySelectorAll('.stats:not(.four)')) { if (tileRO && !watched.has(el)) { watched.add(el); tileRO.observe(el); } balanceOne(el); } };
  UI.balanceStats = balanceStats;
  /** A box that scrolls and holds nothing to Tab to (a tape of fills, a table wider than its card) is a stop of its own,
   *  named by its card's heading or its tab, so that the arrow keys scroll it. Checked after renders. */
  const cutEdge = (el) => el.classList.toggle('cut', el.classList.contains('wide') && el.scrollWidth - el.clientWidth - el.scrollLeft > 1);   // (css .tbl-wrap.cut: more columns behind the right edge)
  document.addEventListener('scroll', (e) => { if (e.target.classList && e.target.classList.contains('wide')) cutEdge(e.target); }, true);
  const scrollStops = () => {
    for (const el of document.querySelectorAll('.tbl-wrap, .feed, .scroll-y, .smap, .book')) {
      const s = getComputedStyle(el), scrolls = (a, over, has) => /auto|scroll/.test(a) && over > has + 1;
      if (el.classList.contains('tbl-wrap')) { el.classList.toggle('wide', scrolls(s.overflowX, el.scrollWidth, el.clientWidth)); cutEdge(el); }
      const need = (scrolls(s.overflowX, el.scrollWidth, el.clientWidth) || scrolls(s.overflowY, el.scrollHeight, el.clientHeight)) && !el.querySelector('a[href], button, input, select, [tabindex="0"]');
      if (need === !!el.__stop || (!need && document.activeElement === el)) continue;   // (it keeps the focus it has)
      el.__stop = need;
      const name = U.headOf(el), tab = el.closest('[role="tabpanel"]');
      for (const [k, v] of Object.entries({ tabindex: '0', role: 'region', 'aria-label': name || (tab ? null : 'List'), 'aria-labelledby': !name && tab ? tab.getAttribute('aria-labelledby') : null })) { if (need && v) el.setAttribute(k, v); else el.removeAttribute(k); }
    }
  };
  UI.scrollStops = scrollStops;
  window.addEventListener('resize', () => { clearTimeout(scrollStops._t); scrollStops._t = setTimeout(scrollStops, 60); });
  // (a live table's figures change where they stand, U.replaceLive: only one that got longer can need more room)
  new MutationObserver((changes) => {
    if (!changes.some((c) => c.type === 'childList' || c.target.data.length > c.oldValue.length)) return;
    clearTimeout(scrollStops._t); scrollStops._t = setTimeout(scrollStops, 60);
    clearTimeout(fitTabs._t); fitTabs._t = setTimeout(UI.fitTabs, 50);
    // tiles just put on the page stand in even rows before they are first seen: 50 ms later everything under them jumped
    if (tileRO && [...document.querySelectorAll('.stats:not(.four)')].some((el) => !watched.has(el))) balanceStats();
    clearTimeout(balanceStats._m); balanceStats._m = setTimeout(balanceStats, 50);
  }).observe(document.documentElement, { childList: true, subtree: true, characterData: true, characterDataOldValue: true });

  /** Inline warning when a published snapshot is older than it should be (the publishers run every 30 minutes). */
  UI.STALE_MS = 2 * 3600000;
  /** The moment a published snapshot's figures are of: how far its data goes (dataAt), which building it again makes no newer; for a
   *  file that does not say, when it was built */
  UI.asOf = (s) => (s && (s.dataAt || s.builtAt)) || null;
  // kept on the page while the snapshot is young, and shown once it is not: a page left open turns stale on time (checked
  // with the ages, every 30 s)
  UI.staleNote = (builtAt, hint) => {
    if (!builtAt) return null;
    const el = h('span.stale-note', { style: { color: 'var(--amber)' } }, ' · ', h('a', { href: '#/status', style: { color: 'inherit', textDecoration: 'underline' }, title: (hint ? hint + ' · ' : '') + 'refreshed every 30 minutes normally; click for the data status page' }, 'stale'));   // the age itself is printed just before
    el.__t = builtAt; el.hidden = !(U.now() - builtAt > UI.STALE_MS);
    return el;
  };
  if (typeof document !== 'undefined') setInterval(() => { for (const el of document.querySelectorAll('.stale-note')) el.hidden = !(U.now() - el.__t > UI.STALE_MS); }, 30000);
  /** modal({title, body}) → {close}; closes on the backdrop, the × button, Escape or an Android phone's Back. Dialogs stack (a prediction opened
   *  from a question's list): Escape closes the top one, and a page change closes them all (UI.closeModals from the
   *  router, and after a click on a link to the page already shown). The top dialog takes the focus, everything behind
   *  it is inert (no Tab or Enter reaches the page), and a dialog opened from the keyboard gives the focus back where it
   *  was when it closes. onClose: called where the reader closed it himself, not a page change or the code. */
  const modals = []; let dialogSeq = 0;
  // how the last dialog was opened: only a keyboard user gets the focus back on close (a mouse user's row, focused by
  // the click, would otherwise hold its live tape still under U.replaceLive's keyboard-focus rule)
  // (until a pointer goes down it is not one: a screen reader presses buttons without)
  let lastInput = 'keyboard';
  if (typeof document !== 'undefined') { document.addEventListener('keydown', () => { lastInput = 'keyboard'; }, true); document.addEventListener('pointerdown', () => { lastInput = 'pointer'; }, true); }
  const syncInert = () => { const app = document.querySelector('.app'); if (app) app.inert = modals.length > 0; modals.forEach((x, i) => { x.el.inert = i < modals.length - 1; }); };
  UI.modal = function ({ title, body, wide, onClose }) {
    let watch = null;   // (it hears Escape too)
    const onKey = (e) => { if (e.key === 'Escape' && !watch && modals[modals.length - 1] === m) shut(); };
    const back = document.activeElement, byKeyboard = lastInput === 'keyboard';
    // a live list may have replaced the element meanwhile: its successor carries the same data-focus-key
    const key = back && back.dataset ? back.dataset.focusKey : null;
    const close = () => {
      const i = modals.indexOf(m); if (i < 0) return;
      bg.remove(); document.removeEventListener('keydown', onKey); if (watch) watch.destroy(); modals.splice(i, 1); syncInert();
      const to = !byKeyboard ? null : back && back.isConnected ? back : key && window.CSS && CSS.escape ? document.querySelector('[data-focus-key="' + CSS.escape(key) + '"]') : null;
      if (to && typeof to.focus === 'function' && !to.closest('[inert]')) to.focus({ preventScroll: true });
      else if (modals.length) modals[modals.length - 1].scroller.focus({ preventScroll: true });   // the dialog underneath keeps the keyboard
    };
    const shut = () => { close(); if (onClose) onClose(); };
    // the focus goes to the scrolling body, so the arrow keys, Page Down and Space scroll the dialog; it is a stop of the Tab key
    // as well: with -1 there was no way back to it, and the rest of a long dialog was out of a keyboard's reach
    const scroller = h('div.modal-body', { tabindex: 0, style: { outline: 'none' }, onblur: () => { scroller.style.outline = ''; } }, U.kid(body));   // (no ring round it until the Tab key comes back to it: a question opened by its address had one)
    const titleId = 'dlg-' + (++dialogSeq);   // the dialog is named by its title (aria-labelledby)
    const dialog = h('div.modal', { class: wide ? 'wide' : '', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': titleId }, h('div.modal-head', h('h2', { id: titleId }, U.kid(title)), h('button.btn.sm.icon.ghost', { title: 'Close', 'aria-label': 'Close', onclick: shut }, U.icon('x'))), scroller);
    // (a click that also began on the backdrop: a drag selecting text, let go past the dialog's edge, closed it)
    let downOnBg = false;
    const bg = h('div.modal-bg', { onpointerdown: (e) => { downOnBg = e.target === bg; }, onclick: (e) => { if (e.target === bg && downOnBg) shut(); downOnBg = false; } }, dialog);
    // capture phase: links in a dialog often stop the click's propagation (a row behind them has its own action); the
    // dialogs close once the click has gone through, and only when it navigated here (not a new tab, not prevented)
    bg.addEventListener('click', (e) => {
      const a = e.target.closest && e.target.closest('a[href^="#/"]');
      if (!a || a.target || e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
      setTimeout(() => { if (!e.defaultPrevented) UI.closeModals(); });
    }, true);
    const m = { close, el: bg, scroller };
    modals.push(m); document.body.appendChild(bg); document.addEventListener('keydown', onKey); syncInert();
    // Back is how a phone's reader closes what lies over a page, and it left the page with it. Android's browsers tell the topmost
    // watcher instead of going back; on a computer it would stand for Escape alone, which is heard above
    if (window.CloseWatcher && /Android/.test(navigator.userAgent)) try { watch = new window.CloseWatcher(); watch.onclose = shut; } catch (_) { watch = null; }
    scroller.focus({ preventScroll: true });
    return m;
  };
  UI.closeModals = () => { while (modals.length) modals[modals.length - 1].close(); };
  UI.checkbox = (label, checked, onChange) => { const inp = h('input', { type: 'checkbox', checked, onchange: (e) => onChange(e.target.checked) }); return h('label.checkbox', inp, label); };

  /** The way to "Save a copy" on the Favorites page (js/backup.js), for the places where something is entered */
  UI.copyLink = () => h('a', { href: '#/favorites?at=copy' }, 'save a copy');

  /** list: where the star keeps it: U.favorites (a perps subaccount) or U.bettors (a Predict wallet) */
  UI.starBtn = function (fav, cls, list = U.favorites) {
    const id = fav.subaccountId || fav.address, has = list.has(id);
    const b = h('button.star-btn', { type: 'button', class: (has ? 'on ' : '') + (cls || ''), title: 'Favorite', 'aria-label': 'Favorite ' + U.shortAddr(fav.address || '', 4), 'aria-pressed': String(has), dataset: { focusKey: 'star:' + id } }, U.icon(has ? 'starFill' : 'star'));
    b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); const on = list.toggle(fav); if (on == null) { U.toast('This browser blocks the site\'s storage: favorites cannot be saved'); return; } b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); U.replace(b, U.icon(on ? 'starFill' : 'star')); U.toast(on ? 'Added to favorites' : 'Removed from favorites'); });
    return b;
  };

  /** Name a favorite wallet (U.favorites.setLabel): a small dialog with its address, the name, and a way to unfavorite it.
   *  The home page opens it from a favorite's right-click or long press, the Favorites page from a row's pencil. */
  UI.nameFavorite = function (sid) {
    const f = U.favorites.list().find((x) => x.subaccountId === sid); if (!f) return null;
    const input = h('input.input', { type: 'text', value: f.label || '', maxLength: U.FAV_LABEL_MAX, placeholder: 'A name for this wallet', autocomplete: 'off', 'aria-label': 'Name' });
    input.spellcheck = false;   // h() skips a false attribute
    let m = null;
    const save = (v) => { const name = String(v || '').replace(/\s+/g, ' ').trim(); U.favorites.setLabel(sid, name); if (m) m.close(); U.toast(name ? 'Saved as ' + name : 'Name removed'); };
    const form = h('form.fav-name', { onsubmit: (e) => { e.preventDefault(); save(input.value); } },
      h('div.small.dim.addr-full', f.address),
      input,
      h('div.row.wrap', { style: { gap: '8px' } },
        h('button.btn.sm.primary', { type: 'submit' }, 'Save'),
        f.label ? h('button.btn.sm', { type: 'button', onclick: () => save('') }, 'Remove the name') : null,
        h('span.grow'),
        h('button.btn.sm.ghost', { type: 'button', title: 'Remove this wallet from your favorites', onclick: () => { U.favorites.remove(sid); if (m) m.close(); U.toast('Removed from favorites'); } }, U.icon('trash'), 'Unfavorite')),
      h('div.xs.dim', 'Names stay in this browser, like your favorites.'));
    m = UI.modal({ title: 'Name this wallet', body: form });
    setTimeout(() => { input.focus(); input.select(); }, 30);
    return m;
  };

  /** A market's name as a link to its page. In a row that opens something else a click on the name goes there (UI.opens leaves
   *  links alone), a click anywhere else on the row does what it did */
  UI.marketLink = (ticker) => (ticker && ticker !== '—' ? h('a.mkt-link', { href: '#' + U.marketPath(ticker) }, ticker) : '—');
  UI.marketCell = (ticker, sub) => h('div.mkt-row', h('div.tick', U.kid(ticker)), sub ? h('div.sub', U.kid(sub)) : null);
  UI.chip = (text, cls) => h('span.chip', { class: cls || '' }, text);
  /** How near a liquidation price is to the mark, as a colour: red under 5%, amber under 15% */
  UI.liqTone = (dist) => (dist < 5 ? { class: 'neg' } : dist < 15 ? { style: { color: 'var(--amber)' } } : {});
  UI.pct = (v, opts) => (v == null || !Number.isFinite(v) ? h('span.dim', '—') : h('span', { class: 'num ' + U.pnlClass(v) }, U.fmtPct(v, Object.assign({ sign: true, dp: 1 }, opts))));
  UI.usd = (v, opts) => h('span.num', U.fmtUsd(v, opts));
})();
